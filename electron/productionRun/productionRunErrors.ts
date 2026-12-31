/** Only domain owners mint absence after project and storage validation. */
export class ProductionRunNotFoundError extends Error {
  readonly code = 'production_run_not_found';
  constructor() { super('Production run not found'); }
}

export class GenerationOperationNotFoundError extends Error {
  readonly code = 'generation_operation_not_found';
  constructor() { super('Generation operation not found'); }
}

export function productionTaskAbsenceCode(error: unknown): string | undefined {
  return error instanceof ProductionRunNotFoundError || error instanceof GenerationOperationNotFoundError ? error.code : undefined;
}

/** Only a missing entry can be treated as absent at paid admission. */
export function readOptionalRunData<T>(read: () => T): T | null {
  try { return read(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    // Never turn permissions, I/O failure or an inaccessible path into trusted absence.
    throw Object.assign(new Error("Production run storage read failed"), { cause: error });
  }
}
