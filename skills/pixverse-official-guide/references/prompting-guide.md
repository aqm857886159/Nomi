# Prompting Guide

Follow the [prompt editing contract](../references/prompt-contract.md). This is an advisory capability: identify meaningful weaknesses, propose a revision, and explain the change. Advice alongside a generation request does not delay generation with the original wording.

## Checks

| Signal | Useful suggestion |
|---|---|
| Repetition or buried main action | Put subject, action, and setting first; trim repeated description. There is no universal word limit. |
| Vague style or quality adjectives | Name a concrete visual treatment when the user supplied one; otherwise offer a style choice without inventing it. |
| Conflicting camera instructions | Clarify genuinely incompatible directions. Preserve intentional coordinated moves. |
| Long lists of defects to avoid | Prefer a short positive description of the desired result where it preserves meaning. |
| Too many actions for the intended clip | Clarify the main beat or propose ordered shots; preserve explicitly requested speed and timing. |
| I2V prompt repeats the entire reference | Focus on requested motion and camera, retaining identity or appearance constraints needed for this task. |

Flag only meaningful issues, once; if no change is needed, proceed with the original. Model-specific rewriting is routed from the entry skill.
