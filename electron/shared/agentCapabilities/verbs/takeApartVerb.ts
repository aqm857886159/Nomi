import { TAKE_APART_VIDEO_CAPABILITY, takeApartVideoInputSchema } from "../takeApartVideo";
import type { VerbDeclaration } from "../verbDeclaration";

/** 和看素材、看对白同组。分组只是目录，每条说明一直都在模型面前，他一说「照这个拍」就能直接用。 */
export function takeApartVerbs(): VerbDeclaration[] {
  return [{
    name: TAKE_APART_VIDEO_CAPABILITY.aliases.pi, contractId: TAKE_APART_VIDEO_CAPABILITY.id,
    profiles: ["internal"], profileReason: "headlessHost", effect: "reversible_local", nextAction: "none", internalGroup: "media",
    describe: {
      does: "Take a film on the canvas apart into a shot table: each shot's length, picture, speech and on-screen text.",
      useWhen: "To make something like an existing film, or study its shots or script. Do it yourself.",
      notWhen: "Table already on canvas: look_at_canvas. One clip's speech: read_transcript.",
      params: "Long films quote the user first. Shots still being read: call again.",
    },
    schema: takeApartVideoInputSchema,
    examples: [{ when: "User dropped a film in:", arguments: { nodeId: "video-1" } }],
  }];
}
