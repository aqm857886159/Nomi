// 应用内改时间轴的工具，一行一个：说什么、填什么、转成操作表里的哪几步。声明、转换、来源、面板名单都从这张表推。
// 这里只换写法，不带规则：落在哪、行不行、为什么不行，都归内核（`timelineOperationRules.ts`）。
import { z } from "zod";
import { inAppTimelineEditPlanModelSchema } from "../agentCapabilities/timelineRead";
import type { VerbDescription } from "../agentCapabilities/verbDeclaration";
import type { VerbFieldProvenance } from "../agentCapabilities/verbs/verbFieldProvenance";
import type { TIMELINE_OPERATIONS } from "./timelineOperations";

type Rows = typeof TIMELINE_OPERATIONS;
export type TimelineToolName = Rows[keyof Rows]["tools"][number];
/** 操作表里归这个工具的那几种。 */
type OperationOf<T> = { [K in keyof Rows]: T extends Rows[K]["tools"][number] ? z.infer<Rows[K]["forms"][number]> : never }[keyof Rows];
/** 一步操作，和它是参数里哪一处写的（拒绝时那句话的开头；它的 items 各从哪来，接在后面写）。 */
type Step<O> = Readonly<{ operation: O; from: string[] }>;
type Row<T, S extends z.ZodTypeAny> = Readonly<{
  describe: VerbDescription;
  schema: S;
  example?: Readonly<{ when: string; arguments: z.input<S> & Record<string, unknown> }>;
  /** 每个字段的值从哪来。 */
  source: Readonly<Record<keyof z.input<S>, readonly VerbFieldProvenance[]>>;
  toOperations(args: z.output<S>, step: (operation: OperationOf<T>, ...from: [string, ...string[]]) => Step<OperationOf<T>>): Step<OperationOf<T>>[];
}>;
const tool = <T extends TimelineToolName, S extends z.ZodTypeAny>(name: T, { toOperations, ...row }: Row<T, S>) => ({
  name, ...row, stepsOf: (args: unknown) => toOperations(row.schema.parse(args), (operation, ...from) => ({ operation, from })),
});

export const TIMELINE_TOOLS = {
  edit_timeline: tool("edit_timeline", {
    describe: {
      does: "Edit the timeline in one batch, applied whole or not at all.",
      useWhen: "Put shots on the timeline, cut, reframe, mix audio, edit text or add transitions.",
      notWhen: "Not for shot content (draft_shots). To revert use undo.",
      params: "Send 1-128 operations. place adds shots or assets in play order: pictures at the end, sound at frame 0, or where beforeClipId or startFrame says. replace swaps what a clip shows and keeps its position and length. move takes one of those two. Later clips shift by themselves; captions, stills and audio follow their shot. trim cuts one end and leaves a gap; with ripple:true the later shots follow. text edit takes only the fields that change.",
    },
    schema: inAppTimelineEditPlanModelSchema.pick({ operations: true }),
    example: { when: "Put the first 3 seconds of a shot at the end:", arguments: { operations: [{ kind: "place", items: [{ sourceId: "node-4", sourceEndFrame: 90 }] }] } },
    source: { operations: ["model-authored", "from-read:read_timeline.pictures"] },
    toOperations: ({ operations }, step) => (operations as OperationOf<"edit_timeline">[]).map((operation, index) => step(operation, `operations[${index}]`,
      ...operation.kind === "place" ? operation.items.map((_, item) => `operations[${index}].items[${item}]`) : [])),
  }),
} satisfies { [T in TimelineToolName]: { name: T } };

export const isTimelineTool = (name: string): name is TimelineToolName => Object.prototype.hasOwnProperty.call(TIMELINE_TOOLS, name);
/** 一次调用做哪几步，每一步是参数里哪一处写的；别的工具没有。 */
export function timelineEditOf(name: string, args: unknown) {
  const steps = isTimelineTool(name) ? TIMELINE_TOOLS[name].stepsOf(args) : undefined;
  return steps && { operations: steps.map(({ operation }) => operation), from: steps.map(({ from }) => from) };
}
