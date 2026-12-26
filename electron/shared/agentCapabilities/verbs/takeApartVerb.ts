import { TAKE_APART_VIDEO_CAPABILITY, takeApartVideoInputSchema } from "../takeApartVideo";
import type { VerbDeclaration } from "../verbDeclaration";

/** 和看素材、看对白同组。分组只是目录，每条说明一直都在模型面前，他一说「照这个拍」就能直接用。 */
export function takeApartVerbs(): VerbDeclaration[] {
  return [{
    name: TAKE_APART_VIDEO_CAPABILITY.aliases.pi, contractId: TAKE_APART_VIDEO_CAPABILITY.id,
    profiles: ["internal"], profileReason: "headlessHost", effect: "reversible_local", nextAction: "none", internalGroup: "media",
    describe: {
      does: "Take a finished film on the canvas apart into a shot table: each shot's length, picture, spoken words and on-screen text.",
      useWhen: "To make something like an existing film, or to study its shots, rhythm or script. Do it yourself.",
      notWhen: "A finished table is on the canvas: look_at_canvas. One clip's speech: read_transcript.",
      params: "Long films show the user a quote first. While shots are still being read, call again.",
    },
    schema: takeApartVideoInputSchema,
    examples: [{ when: "Study the film the user dropped in:", arguments: { nodeId: "node-video-1" } }],
  }];
}
