import { z } from 'zod';

const jobId = z.string().trim().min(1).max(160);
export const taskReferenceSchema = z.discriminatedUnion('domain', [
  z.strictObject({ domain: z.literal('generation'), jobId }),
  z.strictObject({ domain: z.literal('export'), jobId }),
]);
export type TaskReference = z.infer<typeof taskReferenceSchema>;
export const taskDomainSchema = z.enum(['generation', 'export']);

export function generationTaskReference(operationId: string): TaskReference {
  return { domain: 'generation', jobId: operationId };
}
