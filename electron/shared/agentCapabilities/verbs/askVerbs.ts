// 提问动词（一条）。形状与契约都住 `../askUser.ts`——这个文件**只写说明书**，一个字段都不新造。
//
// 为什么它常驻（没有 `internalGroup`）：能问一句话必须在每一轮都够得着。把它放进延迟披露组，
// 就等于「只有先猜对该问什么、才能问」——那正是 2026-09-21 实测 0/16 的形状换一个说法。
import { AGENT_ASK_CAPABILITY, ASK_USER_OPTION_RANGE, ASK_USER_QUESTION_RANGE, askUserInputSchema } from "../askUser";
import type { VerbDeclaration } from "../verbDeclaration";

export function askVerbs(): readonly VerbDeclaration[] {
  const askUser: VerbDeclaration = {
    name: "ask_user",
    profiles: ["internal"],
    // 外部宿主有它自己问人的办法（MCP `elicitation/create`），而这条 lane 在那边没有窗口。
    profileReason: "headlessHost",
    contractId: AGENT_ASK_CAPABILITY.id,
    effect: "read",
    nextAction: "user_sees_question_card",
    describe: {
      does: "Ask 1-3 related questions on one card and wait for answers.",
      useWhen: "Call when: >1 candidate matches after reading; an unreadable fact changes the result; next step spends credit on unspecified scope or is irreversible; or distinct approaches/conflicting asks need user choice.",
      notWhen: "Not when a default works, not for readable facts (look_at_canvas, read_script, list_models), and not to confirm reversible edits or generate price (ask ambiguous scope, not price). Never end a turn with prose questions.",
      params: `1-${ASK_USER_QUESTION_RANGE.max} direct-choice questions in the user's language; ${ASK_USER_OPTION_RANGE.min}-${ASK_USER_OPTION_RANGE.max} short labels (<=12 chars, no internal names or cancel/skip/other) or omit for free text.`,
    },
    schema: askUserInputSchema,
    examples: [
      {
        when: "He said \"delete that one\" and three shots could be it:",
        arguments: {
          questions: [{
            question: "要删哪一个？",
            options: [
              { label: "镜 2 · 推门", description: "画布中间那张，还没出过图" },
              { label: "镜 3 · 走廊", description: "最右边那张静帧" },
              { label: "文稿最后一段", description: "文字，不在画布上" },
            ],
          }],
        },
      },
      {
        when: "Two things you need are both missing, so ask them together instead of twice:",
        arguments: {
          questions: [
            {
              question: "这支片子想给谁看？",
              note: "同一段文案给家长和给同事读，剪法完全不同。",
            },
            {
              question: "多长合适？",
              options: [
                { label: "15 秒", description: "发朋友圈那种长度" },
                { label: "30 秒", description: "够讲清一件事", recommended: true },
                { label: "1 分钟", description: "能放进两三个转折" },
              ],
            },
          ],
        },
      },
    ],
    promptGuidelines: [
      "When asking with ask_user: combine related questions into one call; name the choice directly with 2-4 non-overlapping user-facing options (never cancel/skip/other, never internal ids or snake_case names).",
    ],
  };

  return Object.freeze([askUser]);
}
