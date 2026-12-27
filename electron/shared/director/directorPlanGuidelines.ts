/**
 * 导演计划**写法指导**的唯一 owner（方案 §3「计划写法指导」）：`stage_shot` 的 `promptGuidelines` 直接用它，
 * 评测规划器应拼同一份文本（规划器归 S1 线，接入请求已记在 3b 报告里）。
 *
 * 只写「怎么想」，不复述 schema 已经说清的合法值（景别 / 运镜 / 关系的枚举都在字段描述里），
 * 范例不取评测题库里的任何一道题。英文：进系统提示词的指导文字按 A3 只收英文。
 */
export const DIRECTOR_PLAN_MODEL_GUIDELINES = Object.freeze([
  "Director plans state intent only (who, where, actions, framing, camera moves); never write coordinates or distances.",
  "Copy named subjects/places verbatim into actors[].desc, scene.tags or scene.setPieces[].kind with readable ASCII ids, and reuse those ids in blocking, shots[].subject and placement refs.",
  "Template anchors: street = s1-street-ground, s1-street-road-left, s1-street-road-right, s1-street-building-left, s1-street-building-right; room = s1-room-floor, s1-room-back, s1-room-left; courtyard = s1-courtyard-ground, s1-courtyard-wall-north, s1-courtyard-wall-east, s1-courtyard-gate, s1-courtyard-tree; product_stage = s1-product-ground, s1-product-backdrop, s1-product-pedestal.",
  "Order shots by second-based windows without gaps; use transitionIn continuous only to carry camera motion; keep one side of the axis for two-person coverage.",
  "Patch existing plans by name (/shots/<name>/size, /actors/<name>/placement); if unchanged, say so. Report measured cuts, reorderedOverrides (undoable), and changedEntities (kept).",
]);
