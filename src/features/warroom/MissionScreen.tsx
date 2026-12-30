import { Flag, Pause, Play } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { getMission, type Mission } from '../../data/missions';
import { useSimLoop } from '../../hooks/useSimLoop';
import { elapsedSec } from '../../sim/mission/runtime';
import { buildPostmortem, formatClock } from '../../sim/mission/scoring';
import { useProgressStore } from '../../store/progressStore';
import { useSimStore } from '../../store/simStore';
import { useWorkbenchStore } from '../../store/workbenchStore';
import { LiveLayout } from '../live/LiveLayout';
import { Briefing } from './Briefing';
import { Checkpoint } from './Checkpoint';
import { ObjectivesPanel } from './ObjectivesPanel';
import { PostmortemCard } from './PostmortemCard';

function MissionClock() {
  const sec = useSimStore((s) => elapsedSec(s.world));
  return (
    <p className="font-mono text-lg text-slate-100" aria-label={`Elapsed ${formatClock(sec)}`}>
      {formatClock(sec)}
    </p>
  );
}

function MissionRun({ def }: { def: Mission }) {
  const navigate = useNavigate();
  const runtime = useSimStore((s) => s.world.mission);
  const world = useSimStore((s) => s.world);
  const dispatch = useSimStore((s) => s.dispatch);
  const running = useSimStore((s) => s.running);
  const startMission = useSimStore((s) => s.startMission);
  const recordMission = useProgressStore((s) => s.recordMission);
  const [paused, setPaused] = useState(false);
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  const [checkpointDone, setCheckpointDone] = useState(false);
  const recorded = useRef<string | null>(null);

  const ours = runtime?.id === def.id;
  const status = ours ? runtime.status : undefined;

  // Start a fresh incident unless this mission is already in progress.
  useEffect(() => {
    useWorkbenchStore.getState().enterScope(`mission:${def.id}`);
    const m = useSimStore.getState().world.mission;
    if (m?.id !== def.id || m.status === 'abandoned') startMission(def.id);
  }, [def.id, startMission]);

  useSimLoop(status === 'active' && !paused);

  const postmortem = useMemo(
    () => (ours && status === 'complete' ? buildPostmortem(def, world) : null),
    [ours, status, def, world],
  );

  // Save the best rank and MTTR once per completed run (R20.4).
  useEffect(() => {
    if (!postmortem || !runtime) return;
    const key = `${def.id}:${runtime.startTick ?? 0}:${runtime.metAtTick ?? 0}`;
    if (recorded.current === key) return;
    recorded.current = key;
    recordMission(def.id, postmortem.rank, postmortem.mttrSec);
  }, [postmortem, runtime, def.id, recordMission]);

  if (!ours || !status)
    return <p className="py-8 text-sm text-slate-400">Preparing the incident…</p>;

  const abandon = () => {
    dispatch({ type: 'mission/abandon' });
    setConfirmAbandon(false);
    navigate('/missions');
  };

  const showCheckpoint = status === 'checkpoint' || (status === 'complete' && !checkpointDone);

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-rose-300">
            Mission {def.number}
          </p>
          <h1 className="truncate text-xl font-bold text-slate-50 sm:text-2xl">{def.title}</h1>
        </div>
        {status !== 'complete' && <MissionClock />}
        {status === 'active' && (
          <Button onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
            {paused || !running ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />}{' '}
            {paused ? 'Resume' : 'Pause'}
          </Button>
        )}
        {(status === 'active' || status === 'briefing') && (
          <Button variant="ghost" onClick={() => setConfirmAbandon(true)}>
            <Flag size={16} aria-hidden /> Abandon
          </Button>
        )}
      </header>

      {status === 'complete' && postmortem && checkpointDone && (
        <PostmortemCard
          pm={postmortem}
          onRetry={() => {
            setCheckpointDone(false);
            startMission(def.id);
          }}
        />
      )}

      <LiveLayout
        side={{ id: 'objectives', label: 'Objectives', content: <ObjectivesPanel def={def} /> }}
      />

      {status === 'briefing' && (
        <Briefing
          def={def}
          onStart={() => dispatch({ type: 'mission/begin' })}
          onClose={() => navigate('/missions')}
        />
      )}
      {showCheckpoint && <Checkpoint def={def} onContinue={() => setCheckpointDone(true)} />}
      <Modal
        open={confirmAbandon}
        onClose={() => setConfirmAbandon(false)}
        title="Abandon this incident?"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirmAbandon(false)}>
              Keep going
            </Button>
            <Button variant="danger" onClick={abandon}>
              Abandon (no rank)
            </Button>
          </div>
        }
      >
        <p className="text-sm text-slate-300">
          The incident ends without a rank. Your best result so far is kept.
        </p>
      </Modal>
    </div>
  );
}

/** War-Room mission screen (task 14.3). */
export default function MissionScreen() {
  const { missionId = '' } = useParams();
  const def = getMission(missionId);
  if (!def) {
    return (
      <div className="space-y-3 py-6">
        <h1 className="text-2xl font-bold text-slate-50">Mission not found</h1>
        <p className="text-sm text-slate-300">There is no mission called “{missionId}”.</p>
        <Link
          to="/missions"
          className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm text-cyan-300 ring-1 ring-inset ring-slate-700"
        >
          Back to missions
        </Link>
      </div>
    );
  }
  return <MissionRun key={def.id} def={def} />;
}
