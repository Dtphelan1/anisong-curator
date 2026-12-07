import { PHASE_LABEL, PHASES, type Phase, type SessionPhase } from '../../lib/session';
import { PhaseTabs, TriageHeader } from '../triage/Header';

interface HeaderProps {
  phase: SessionPhase;
  showCount: number;
  songCount: number;
  /** This pass: decided, searched (matched or not), and total songs. */
  progress: { done: number; matched: number; total: number } | null;
  /** Apple Music's throttle pause (epoch ms; 0 = none), and "Retry now". */
  throttleUntil: number;
  onRetryNow: () => void;
  haveCount: number;
  haveUndecided: number;
  onNext: () => void;
  /** Every song of the current pass is decided: the Next button becomes the primary one. */
  passDone: boolean;
  onSkipRest: () => void;
  onBack: () => void;
}

/** Session summary, progress, "Saved", and the button to the next phase. Settings live in the app header's ⚙. */
export function ReviewHeader(p: HeaderProps) {
  const next = p.phase === 'align' ? 'Next: Review →'
    : p.phase === 'review'
    ? p.haveCount > 0 ? `Next: Already have (${p.haveCount}) →` : 'Next: Add to playlist →'
    : p.phase === 'have' ? 'Next: Add to playlist →' : null;
  return (
    <TriageHeader onBack={p.onBack} backTitle="Back to songs" sub={<>{p.showCount} show{p.showCount === 1 ? '' : 's'} · {p.songCount} songs</>}
      progress={p.progress} barClass={p.phase === 'have' ? 'bar-have' : ''} throttleUntil={p.throttleUntil} onRetryNow={p.onRetryNow}>
      <span className="saved" title="Decisions and your place are saved in this browser">● Saved</span>
      {p.phase === 'have' && p.haveUndecided > 0 && <button className="btn-line" onClick={p.onSkipRest}>Skip the rest ({p.haveUndecided})</button>}
      {next && <button className={p.passDone || p.phase === 'align' ? 'btn-accent' : 'btn-line'} onClick={p.onNext}>{next}</button>}
    </TriageHeader>
  );
}

/**
 * "1 · Review · 34", "2 · Already have · 4", "3 · Add to playlist", with ✓ on
 * finished phases. Each is clickable. `align` adds "0 · Align playlist · N"
 * in front, while playlist songs are waiting for a call.
 */
export function PhaseBar({ phase, counts, finished, onPhase, align }: {
  phase: SessionPhase; counts: Partial<Record<Phase, number>>; finished: Record<Phase, boolean>; onPhase: (p: SessionPhase) => void;
  align?: { count: number; finished: boolean } | null;
}) {
  const tabs = [
    ...(align ? [{ id: 'align', number: 0, label: 'Align playlist', count: align.count, finished: align.finished }] : []),
    ...PHASES.map((ph, i) => ({ id: ph, number: i + 1, label: PHASE_LABEL[ph], count: counts[ph], finished: finished[ph] })),
  ];
  return <PhaseTabs tabs={tabs} current={phase} onPick={(id) => onPhase(id as SessionPhase)} />;
}
