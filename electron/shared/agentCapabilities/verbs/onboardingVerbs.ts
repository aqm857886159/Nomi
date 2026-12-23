// 接模型的五个动词（方案 §4.2）。**只投对外 profile**。
//
// 为什么不进内部面：内部 lane 跑在 headless 宿主里，它既没有贴 key 页可开，也没有一个人在旁边
// 把密钥粘进去——密钥永远由用户在 Nomi 自己的安全页输入。内部面上「接模型」这件事的形状是
// `start_model_setup`（把设置页打开，让用户自己接），那一条仍然在，且是它自己的动词。
// 这里这五条是**对外宿主**（Claude Code / Codex）驱动的那条路：它能读文档、能交卡，但它交的
// 一切都是**未签名的数据**——所以地址与鉴权放法一个字都不在入参里（§6.1）。
import { flattenDiscriminatedUnion } from "../flatModelInput";
import { MODEL_SETUP_ACTION_FIELDS, modelRemoveInputSchema, modelTryInputSchema } from "../modelOnboarding";
import type { VerbDeclaration } from "../verbDeclaration";

// 五条动词的 schema **不在这里重写**：模型要填的那一部分与契约的语义输入是同一件事，
// 定义在 `../modelOnboarding.ts` 的 `MODEL_SETUP_ACTION_FIELDS`（带描述），两边都从它派生。
// 以前这里各写一遍同样的字段与约束（Ponytail 2026-09-18）——其中一份改了约束另一份不会红，
// 而模型读的是前者、运行时判的是后者。

export function onboardingVerbs(): VerbDeclaration[] {
  const connectProvider: VerbDeclaration = {
    name: "connect_model_provider",
    profiles: ["mcp"],
    profileReason: "headlessHost",
    contractId: "model.onboarding.setup",
    effect: "reversible_local",
    nextAction: "user_sees_panel",
    aliasBoundInput: { action: "connect_provider" },
    describe: {
      does: "Open provider key setup.",
      useWhen: "The user asks to connect a provider or a model that Nomi does not have yet.",
      notWhen: "It never accepts, asks for or stores an API key, and it cannot decide where a key is sent: the address is confirmed by the user on that page. Once the key is saved, describe the provider's API with submit_model_declaration. To hide or show models that are already connected use show_provider_models; to delete one use remove_model_provider.",
      params: "name is the provider's display name. docs is the API documentation: either the text itself or one http(s) URL per line. suggestedBaseUrl is only pre-filled on the page for the user to confirm. Pass vendorKey instead of name to adjust a connection that already exists; only its name, its proxy switch and reissuing the key can change there.",
    },
    schema: MODEL_SETUP_ACTION_FIELDS.connect_provider,
    examples: [
      // 示例用中性的假供应商：真实品牌配一个错地址是这张工具面上最危险的组合——AI 照抄，
      // 错地址预填进贴 key 页，用户一按保存就把密钥绑到了错的 origin（2026-09-21 K9，
      // 当时写的两个 Higgsfield URL 一个 404、一个 405，真实 API host 根本不是那个）。
      { when: "Open the credential page for a provider the user has an account with:", arguments: { name: "Example Relay", docs: "https://docs.example-relay.com/api", suggestedBaseUrl: "https://api.example-relay.com" } },
      { when: "The user says the key stopped working:", arguments: { vendorKey: "example-relay", reissueKey: true } },
    ],
    // 通道③：进外部宿主读到的那段说明。一条 schema-valid 的调用示例写在这里，而不是另起一份
    // 文案（`check:model-schema` 的 missing-example 认的就是描述里那段 JSON）。
    promptGuidelines: [
      'Start with {"action":"connect_provider","name":"Example","docs":"https://example.com/api","suggestedBaseUrl":"https://example.com"}. Use submit_declaration with declaration as JSON text.',
      "Free. Only the user confirms the key destination in Nomi.",
    ],
  };

  const submitDeclaration: VerbDeclaration = {
    name: "submit_model_declaration",
    profiles: ["mcp"],
    profileReason: "headlessHost",
    contractId: "model.onboarding.setup",
    effect: "reversible_local",
    nextAction: "none",
    aliasBoundInput: { action: "submit_declaration" },
    describe: {
      does: "Register provider and models from a full card.",
      useWhen: "You have read the provider's API documentation. You do not need an API key or a handle first: the card is checked, and registered, without either.",
      notWhen: "It never proves a model can produce anything: the reply keeps that claim in its unverified list until one real generation has run, which is what try_model is for. It does not delete anything; use remove_model_provider for that.",
      params: "declaration is the whole card as JSON text, provider block included; ask nomi_read for the onboarding kit and it returns the exact schema plus worked examples. Submitting is a full overwrite of the models it names, never a patch. vendorKey targets a connection that already exists; otherwise the connection id is derived from the declared base URL, and name is its display name.",
    },
    schema: MODEL_SETUP_ACTION_FIELDS.submit_declaration,
    examples: [
      { when: "Register a provider and its models in one call, before any key exists:", arguments: { name: "Example Relay", declaration: '{"provider":{"baseUrl":"https://api.example-relay.com","authType":"bearer","authHeader":"Authorization"},"sources":[{"url":"https://docs.example-relay.com/api","evidence":"POST /v1/images/generations returns data[0].url"}],"assetIngestion":{"strategy":"none","sourceUrl":"https://docs.example-relay.com/api"},"models":[{"modelKey":"demo-image","labelZh":"Demo Image","kind":"image","modes":[{"taskKind":"text_to_image","delivery":"synchronous","create":{"method":"POST","path":"/v1/images/generations","body":{"prompt":"{{request.prompt}}"},"response_mapping":{"image_url":"data.0.url"}},"sourceUrls":["https://docs.example-relay.com/api"]}]}]}' } },
    ],
    promptGuidelines: [
      "Check provider docs, then nomi_read target=onboarding_kit for schema, rules and examples.",
      "Correct rejected fields per source docs and resend the whole card.",
    ],
  };

  const showModels: VerbDeclaration = {
    name: "show_provider_models",
    profiles: ["mcp"],
    profileReason: "headlessHost",
    contractId: "model.onboarding.setup",
    effect: "reversible_local",
    nextAction: "none",
    aliasBoundInput: { action: "show_models" },
    describe: {
      does: "Set picker visibility.",
      useWhen: "The user asks to tidy up the model list, or to bring a hidden model back.",
      notWhen: "Hiding is not deleting and frees nothing: to remove a model or a whole connection use remove_model_provider. To add new models use submit_model_declaration.",
      params: "Use management.vendorKey and management.modelKey from nomi_read target=models. visible=false hides them.",
    },
    schema: MODEL_SETUP_ACTION_FIELDS.show_models,
    examples: [
      { when: "Hide two models the user never picks:", arguments: { vendorKey: "apimart", modelKeys: ["imagen-4", "imagen-4-fast"], visible: false } },
    ],
  };

  const cancelSetup: VerbDeclaration = {
    name: "cancel_model_setup",
    profiles: ["mcp"],
    profileReason: "headlessHost",
    contractId: "model.onboarding.setup",
    effect: "reversible_local",
    nextAction: "none",
    aliasBoundInput: { action: "cancel" },
    describe: {
      does: "Cancel pending setup.",
      useWhen: "The user changes their mind before the declaration is accepted.",
      notWhen: "It leaves an already-saved key and an already-connected provider untouched; to delete those use remove_model_provider. To carry on instead, use submit_model_declaration.",
      params: "setupId comes from connect_model_provider.",
    },
    schema: MODEL_SETUP_ACTION_FIELDS.cancel,
    examples: [{ when: "Drop the setup:", arguments: { setupId: "setup-1" } }],
  };

  const setProviderKey: VerbDeclaration = {
    name: "set_provider_key",
    profiles: ["mcp"],
    profileReason: "headlessHost",
    contractId: "model.onboarding.setup",
    effect: "reversible_local",
    nextAction: "none",
    aliasBoundInput: { action: "set_key" },
    describe: {
      does: "Save a user-provided key.",
      useWhen: "The user has explicitly given you the key and asked you to put it in, instead of pasting it themselves.",
      notWhen: "Never ask the user for a key they have not offered, never read one out of a file or an environment variable, never print it back and never put it in a message. If the user would rather paste it themselves, use connect_model_provider, which opens Nomi's own page. This call cannot decide where the key is sent: the address comes from the connection, and changing it needs the user on that page.",
      params: "vendorKey is the connection id. apiKey is the key exactly as the provider issued it.",
    },
    schema: MODEL_SETUP_ACTION_FIELDS.set_key,
    examples: [
      { when: "The user pasted their key to you and asked you to save it:", arguments: { vendorKey: "example-relay", apiKey: "<the key the user gave you>" } },
    ],
    promptGuidelines: [
      "Keys are never returned. Check presence via nomi_read target=models.",
    ],
  };

  const tryModelVerb: VerbDeclaration = {
    name: "try_model",
    profiles: ["mcp"],
    profileReason: "headlessHost",
    contractId: "model.onboarding.try",
    effect: "spend",
    nextAction: "user_sees_spend_card",
    describe: {
      does: "Run or observe a trial and get its durable ID and provider reply.",
      useWhen: "A card is registered and a key is saved, and you need to know whether this model actually produces something.",
      notWhen: "This spends the user's provider credit: Nomi asks the user to confirm the charge in its own window, and nothing is sent until they do. It is not a way to generate content for a project, and it is not how you register a model — that is submit_model_declaration. Do not tell the user a model is connected until this call has returned an artifact.",
      params: "vendorKey and modelKey identify the trial. Repeated calls observe the original order, even if prompt, taskKind or params change. Only set newAttemptOf to the current attemptId after the user requests a NEW order; Nomi always asks them to confirm that new order.",
    },
    schema: modelTryInputSchema,
    examples: [
      { when: "Prove the model you just registered really works:", arguments: { vendorKey: "example-relay", modelKey: "demo-image", prompt: "a red apple on a white table" } },
    ],
    promptGuidelines: [
      "Use the redacted provider reply to identify invalid card fields.",
    ],
  };

  const removeProvider: VerbDeclaration = {
    name: "remove_model_provider",
    profiles: ["mcp"],
    profileReason: "headlessHost",
    contractId: "model.onboarding.remove",
    effect: "irreversible",
    nextAction: "user_sees_confirm_card",
    describe: {
      does: "Propose deletion in Nomi.",
      useWhen: "The user wants to delete specific models or an entire connection.",
      notWhen: "To tidy the picker, hide models with show_provider_models.",
      params: 'Use management.vendorKey and management.modelKey from nomi_read target=models. Copy fingerprint to ifUnchanged. target="models" requires nonempty modelKeys and keeps the connection and key. target="connection" deletes the entire connection, all models and any saved key. Nothing is deleted if Nomi is closed or the user cancels or declines.',
    },
    schema: flattenDiscriminatedUnion(modelRemoveInputSchema, { name: "remove_model_provider", mergeEnumFields: ["target"], discriminatorDescription: "Scope." }),
    examples: [
      { when: "Keep the connection and key:", arguments: { target: "models", vendorKey: "relay", modelKeys: ["demo"], ifUnchanged: "models-7f3a" } },
      { when: "Delete the entire connection and saved key:", arguments: { target: "connection", vendorKey: "relay", ifUnchanged: "models-7f3a" } },
    ],
    promptGuidelines: [
      "Use nomi_read target=models. target=models needs nonempty modelKeys. target=connection deletes all models and key.",
      "Nomi asks in-app. No deletion if closed, cancelled or declined.",
    ],
  };

  return [connectProvider, submitDeclaration, setProviderKey, showModels, cancelSetup, tryModelVerb, removeProvider];
}
