import { PROGRESS_KEY, selectProgressData, useProgressStore } from './progressStore';
import { safeStorage } from './safeStorage';
import {
  APP_ID,
  exportFileSchema,
  MAX_IMPORT_BYTES,
  SCHEMA_VERSION,
  type ExportFile,
} from './schema';
import { SETTINGS_KEY, selectSettingsData, useSettingsStore } from './settingsStore';
import { SIM_KEY, useSimStore } from './simStore';

export type ImportResult = { ok: true; data: ExportFile } | { ok: false; error: string };

export function buildExport(now: Date = new Date()): ExportFile {
  return {
    app: APP_ID,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    settings: selectSettingsData(useSettingsStore.getState()),
    progress: selectProgressData(useProgressStore.getState()),
    sim: { world: useSimStore.getState().world },
  };
}

export function exportFileName(now: Date = new Date()): string {
  const d = now.toISOString().slice(0, 10).replace(/-/g, '');
  return `pulsegrid-ops-arena-${d}.json`;
}

/** Triggers a browser download of the export JSON (R4.3). */
export function downloadExport(): void {
  const json = JSON.stringify(buildExport(), null, 2);
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = exportFileName();
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Parses and validates import text without touching any store (R4.4). */
export function parseImport(text: string): ImportResult {
  if (text.length > MAX_IMPORT_BYTES) return { ok: false, error: 'File is larger than 2 MB.' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'File is not valid JSON.' };
  }
  const result = exportFileSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.join('.') || '(root)';
    return {
      ok: false,
      error: `Invalid export file at "${path}": ${issue?.message ?? 'unknown error'}`,
    };
  }
  return { ok: true, data: result.data };
}

/** Applies already-validated data to every store at once. */
export function applyImport(data: ExportFile): void {
  useSettingsStore.getState().replace(data.settings);
  useProgressStore.getState().replace(data.progress);
  const { sim: snapshot } = data;
  if (snapshot) {
    const sim = useSimStore.getState();
    sim.stop();
    sim.setWorld(snapshot.world);
  }
}

function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsText(file);
  });
}

/** Reads, validates, and applies a file. On failure, state is unchanged (R4.5). */
export async function importFromFile(file: File): Promise<ImportResult> {
  if (file.size > MAX_IMPORT_BYTES) return { ok: false, error: 'File is larger than 2 MB.' };
  let text: string;
  try {
    text = await readFileText(file);
  } catch {
    return { ok: false, error: 'Could not read the file.' };
  }
  const result = parseImport(text);
  if (result.ok) applyImport(result.data);
  return result;
}

/** Clears every persisted store (R4.6). The simulator returns to a healthy baseline. */
export function resetAll(): void {
  useSettingsStore.getState().reset();
  useProgressStore.getState().reset();
  useSimStore.getState().reset();
  safeStorage.removeItem(SETTINGS_KEY);
  safeStorage.removeItem(PROGRESS_KEY);
  safeStorage.removeItem(SIM_KEY);
}
