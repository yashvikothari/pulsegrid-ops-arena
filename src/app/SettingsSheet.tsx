import { Download, RotateCcw, Upload } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import { Button } from '../components/ui/Button';
import { Sheet } from '../components/ui/Modal';
import { Toggle } from '../components/ui/Toggle';
import { cn } from '../lib/cn';
import { downloadExport, importFromFile, resetAll } from '../store/persistence';
import { isUsingMemoryStorage } from '../store/safeStorage';
import type { Difficulty } from '../store/schema';
import { useSettingsStore } from '../store/settingsStore';
import { toast } from '../store/toastStore';

const DIFFICULTIES: { id: Difficulty; label: string; description: string }[] = [
  {
    id: 'practice',
    label: 'Practice',
    description: 'Command cheat-sheet, command chips, and all three hint levels.',
  },
  {
    id: 'hardcore',
    label: 'Hardcore',
    description:
      'No cheat-sheet or chips. Level 3 exact-step hints are off, so you rely on diagnostics.',
  },
];

export function SettingsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const difficulty = useSettingsStore((s) => s.difficulty);
  const setDifficulty = useSettingsStore((s) => s.setDifficulty);
  const reducedMotion = useSettingsStore((s) => s.reducedMotion);
  const setReducedMotion = useSettingsStore((s) => s.setReducedMotion);
  const fileRef = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const result = await importFromFile(file);
    if (result.ok) {
      setImportError(null);
      toast('Progress imported.', 'success');
    } else {
      setImportError(result.error);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Settings">
      <div className="space-y-6">
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-slate-100">Difficulty</legend>
          <div className="space-y-2">
            {DIFFICULTIES.map((d) => (
              <label
                key={d.id}
                className={cn(
                  'flex min-h-11 cursor-pointer items-start gap-3 rounded-lg p-3 ring-1 ring-inset',
                  difficulty === d.id
                    ? 'bg-cyan-950/40 ring-cyan-700'
                    : 'ring-slate-700 hover:bg-slate-800',
                )}
              >
                <input
                  type="radio"
                  name="difficulty"
                  value={d.id}
                  checked={difficulty === d.id}
                  onChange={() => setDifficulty(d.id)}
                  className="mt-1 h-4 w-4 accent-cyan-500"
                />
                <span>
                  <span className="block text-sm font-medium text-slate-100">{d.label}</span>
                  <span className="block text-xs text-slate-400">{d.description}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <Toggle
          label="Reduce motion"
          description="Turns off packet and traffic animations."
          checked={reducedMotion}
          onChange={setReducedMotion}
        />

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-slate-100">Your data</h3>
          <p className="text-xs text-slate-400">
            Progress is saved in this browser only. Export it to move to another device.
          </p>
          {isUsingMemoryStorage() && (
            <p
              role="status"
              className="rounded-lg bg-amber-950/50 p-2 text-xs text-amber-200 ring-1 ring-amber-800"
            >
              Browser storage is unavailable, so progress lasts only until you close this tab. Use
              Export to keep it.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={downloadExport}>
              <Download size={16} aria-hidden /> Export JSON
            </Button>
            <Button onClick={() => fileRef.current?.click()}>
              <Upload size={16} aria-hidden /> Import JSON
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              aria-label="Import progress file"
              tabIndex={-1}
              onChange={onFile}
            />
          </div>
          {importError && (
            <p role="alert" className="text-xs text-rose-300">
              Import failed. Nothing was changed. {importError}
            </p>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-slate-100">Reset</h3>
          {confirmReset ? (
            <div className="space-y-2 rounded-lg bg-rose-950/40 p-3 ring-1 ring-rose-800">
              <p className="text-sm text-rose-100">
                Delete all progress, mission ranks, and settings in this browser?
              </p>
              <div className="flex gap-2">
                <Button
                  variant="danger"
                  onClick={() => {
                    resetAll();
                    setConfirmReset(false);
                    toast('All progress was reset.', 'info');
                  }}
                >
                  Yes, reset everything
                </Button>
                <Button variant="ghost" onClick={() => setConfirmReset(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="ghost" onClick={() => setConfirmReset(true)}>
              <RotateCcw size={16} aria-hidden /> Reset all progress
            </Button>
          )}
        </section>
      </div>
    </Sheet>
  );
}
