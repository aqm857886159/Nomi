import { TAKE_APART_VIDEO_CAPABILITY, takeApartVideoInputSchema } from "../takeApartVideo";
import type { VerbDeclaration } from "../verbDeclaration";

/** 和看素材、看对白同组。分组只是目录，每条说明一直都在模型面前，他一说「照这个拍」就能直接用。 */
export function takeApartVerbs(): VerbDeclaration[] {
  return [{
    name: TAKE_APART_VIDEO_CAPABILITY.aliases.pi, contractId: TAKE_APART_VIDEO_CAPABILITY.id,
    profiles: ["internal"], profileReason: "headlessHost", effect: "reversible_local", nextAction: "none", internalGroup: "media",
    describe: {
      does: "Take a canvas film apart into a shot table (length, picture, speech, text).",
      useWhen: "Remaking or studying a film's shots/script. Do it yourself.",
      notWhen: "Table exists: look_at_canvas. One clip's speech: read_transcript.",
      params: "Long films quote first. Still reading: call again.",
    },
    schema: takeApartVideoInputSchema,
    examples: [{ when: "Film dropped in:", arguments: { nodeId: "video-1" } }],
  }];
}
