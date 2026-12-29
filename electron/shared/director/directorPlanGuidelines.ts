/**
 * 导演计划**写法指导**的唯一 owner（方案 §3「计划写法指导」）：`stage_shot` 自己的说明直接用它，
 * 评测规划器应拼同一份文本（规划器归 S1 线，接入请求已记在 3b 报告里）。
 *
 * 只写「怎么想」，不复述 schema 已经说清的合法值（景别 / 运镜 / 关系的枚举、哪个字段照抄原词、补丁路径怎么写，都在字段描述里），
 * 范例不取评测题库里的任何一道题。英文：工具说明按 A3 只收英文。
 */
export const DIRECTOR_PLAN_MODEL_GUIDELINES = [
  "State intent only (who, where, actions, framing, moves); never coordinates/distances.",
  "Copy brief nouns verbatim; reuse ids in blocking, shots[].subject and placement refs.",
  "Template anchors: street: s1-street-ground/-road-left/-road-right/-building-left/-building-right; room: s1-room-floor/-back/-left; courtyard: s1-courtyard-ground/-wall-north/-wall-east/-gate/-tree; product_stage: s1-product-ground/-backdrop/-pedestal.",
  "Contiguous second windows; transitionIn continuous only carries camera motion; keep 180-deg axis for pairs.",
  "Report cuts, reorderedOverrides, changedEntities.",
].join(" ");
