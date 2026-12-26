import { TAKE_APART_VIDEO_CAPABILITY, takeApartVideoInputSchema } from "../takeApartVideo";
import type { VerbDeclaration } from "../verbDeclaration";

/** 常驻（没有 `internalGroup`）：他把片子拖进来说「照这个拍」时，这是第一步，不能先等模型去翻工具组。 */
export function takeApartVerbs(): VerbDeclaration[] {
  return [{
    name: TAKE_APART_VIDEO_CAPABILITY.aliases.pi, contractId: TAKE_APART_VIDEO_CAPABILITY.id,
    profiles: ["internal"], profileReason: "headlessHost", effect: "reversible_local", nextAction: "none",
    describe: {
      does: "Take a finished film on the canvas apart into a shot table: every shot's length, picture, spoken words and on-screen text.",
      useWhen: "The user wants something made like an existing film, or asks for its shots, rhythm or script. Do it yourself; never ask him to press the button.",
      notWhen: "If the canvas already shows a finished table for this film, read that with look_at_canvas. For one clip's speech use read_transcript.",
      params: "A short film starts at once. For a long one Nomi shows the user a quote first and this call waits for his answer. While it reports that shots are still being read, call it again with the same nodeId.",
    },
    schema: takeApartVideoInputSchema,
    examples: [{ when: "Study the film the user dropped in:", arguments: { nodeId: "node-video-1" } }],
  }];
}
