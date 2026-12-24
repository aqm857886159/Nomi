import { assertProjectAgentBinding, type ProjectBinding } from '../shared/projectBinding.js';
import { legacyRecord, type LegacySource } from './laneLegacySources.js';

function fail(): never { throw new Error('legacy-source-integrity-or-binding-failed'); }

/** All source admission is pure: failures expose no content and never mutate a source. */
export function validateLegacySource(source: LegacySource, binding: ProjectBinding): LegacySource {
  try {
    assertProjectAgentBinding(binding);
    if (source.status !== 'decoded' || !legacyRecord(source.raw)) fail();
    return source;
  } catch {
    return fail();
  }
}
