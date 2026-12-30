import { z } from 'zod';
import { worldSchema } from '../sim/world/schema';

/** Persisted and exported data shapes (R4). Bump SCHEMA_VERSION on breaking changes. */
export const SCHEMA_VERSION = 1;
export const APP_ID = 'pulsegrid-ops-arena';

export const difficultySchema = z.enum(['practice', 'hardcore']);
export type Difficulty = z.infer<typeof difficultySchema>;

export const settingsDataSchema = z.object({
  difficulty: difficultySchema,
  reducedMotion: z.boolean(),
  lastRoute: z.string().max(200).regex(/^\//, 'must start with /'),
});
export type SettingsData = z.infer<typeof settingsDataSchema>;

const idKey = z.string().min(1).max(120);
const timestamp = z.number().int().nonnegative();
export const hintTierSchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export type RevealedTier = z.infer<typeof hintTierSchema>;
export const rankSchema = z.enum(['S', 'A', 'B']);
export type Rank = z.infer<typeof rankSchema>;

export const progressDataSchema = z.object({
  conceptResults: z.record(
    idKey,
    z.object({ correct: z.boolean(), optionId: z.string().max(60), at: timestamp }),
  ),
  drillResults: z.record(
    idKey,
    z.object({ correct: z.boolean(), mistakes: z.number().int().min(0).max(999), at: timestamp }),
  ),
  hintUsage: z.record(idKey, hintTierSchema),
  missionBests: z.record(
    idKey,
    z.object({ rank: rankSchema, mttrSec: z.number().nonnegative(), completedAt: timestamp }),
  ),
  terminalHistory: z.array(z.string().max(500)).max(100),
});
export type ProgressData = z.infer<typeof progressDataSchema>;

export const exportFileSchema = z.object({
  app: z.literal(APP_ID),
  schemaVersion: z.literal(SCHEMA_VERSION),
  exportedAt: z.string().datetime(),
  settings: settingsDataSchema,
  progress: progressDataSchema,
  /** Simulator snapshot. Optional so files exported before the simulator existed still import. */
  sim: z.object({ world: worldSchema }).optional(),
});
export type ExportFile = z.infer<typeof exportFileSchema>;

export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
