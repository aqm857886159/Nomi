import { z } from 'zod';
import type { ProjectBinding } from '../projectBinding';
import type { DesktopLocale } from '../../desktopLocale';

export interface LegacyImportLabels { summaryPrefix: string; unverifiedToolResult: string }
export interface LegacyArchiveProtection<Identity, Bytes> {
  directory(path: string): Promise<void>;
  file(path: string, expected: Identity | undefined): Promise<Identity | undefined>;
  stage(path: string, bytes: Bytes, check: () => void): Promise<Identity>;
}
export interface LegacyMigrationOptions {
  projectDir: string; userDataDir: string; binding: ProjectBinding;
  locale: DesktopLocale; labels: (locale: DesktopLocale) => LegacyImportLabels;
  /** Fault injection/observation; never carries user content. */
  checkpoint?: (stage: string) => Promise<void>;
}
export const legacyMigrationCountsSchema = z.strictObject({ projects: z.int().nonnegative(),
  sourceFiles: z.int().nonnegative(), conversations: z.int().nonnegative(),
  sourceItems: z.int().nonnegative(), parts: z.int().nonnegative(),
  archivedOnlyConversations: z.int().nonnegative() });
export type LegacyMigrationCounts = z.infer<typeof legacyMigrationCountsSchema>;
export type MigrateLaneLegacy = (options: LegacyMigrationOptions) => Promise<LegacyMigrationCounts>;
