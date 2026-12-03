import { useEffect, useState } from 'react';
import { PHASE_LABEL, PHASES, type Phase } from '../../lib/session';

interface HeaderProps {
  phase: Phase;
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
  const next = p.phase === 'review'
    ? p.haveCount > 0 ? `Next: Already have (${p.haveCount}) →` : 'Next: Add to playlist →'
    : p.phase === 'have' ? 'Next: Add to playlist →' : null;
  const pr = p.progress;
  const pct = (n: number) => (pr && pr.total ? (n / pr.total) * 100 : 0);
  const matching = pr ? pr.total - pr.matched : 0;
  return (
    <header className="rv-header">
      <button className="back-btn" onClick={p.onBack} title="Back to the songs" aria-label="Back to songs">←</button>
      <span className="rv-sub">{p.showCount} show{p.showCount === 1 ? '' : 's'} · {p.songCount} songs</span>
      {pr ? (
        <div className="rv-progress" role="img"
          aria-label={`${pr.done} of ${pr.total} decided${matching ? `, ${pr.matched} of ${pr.total} matched` : ''}`}
          title={matching ? `Matching ${matching} more on Apple Music` : undefined}>
          <div className={`bar ${p.phase === 'have' ? 'bar-have' : ''}`}>
            <span className="bar-matched" style={{ width: `${pct(pr.matched)}%` }} />
            <span className="bar-decided" style={{ width: `${pct(pr.done)}%` }} />
          </div>
          <span className="rv-count"><b>{pr.done}</b> of {pr.total}{matching > 0 && <span className="muted"> · {pr.matched} matched</span>}</span>
        </div>
      ) : <span className="spacer" />}
      <ThrottleNotice until={p.throttleUntil} onRetry={p.onRetryNow} />
      <span className="saved" title="Decisions and your place are saved in this browser">● Saved</span>
      {p.phase === 'have' && p.haveUndecided > 0 && <button className="btn-line" onClick={p.onSkipRest}>Skip the rest ({p.haveUndecided})</button>}
      {next && <button className={p.passDone ? 'btn-accent' : 'btn-line'} onClick={p.onNext}>{next}</button>}
    </header>
  );
}

/** "Apple Music is slowing requests · retrying in 23 s · Retry now", while a throttle pause lasts. */
function ThrottleNotice({ until, onRetry }: { until: number; onRetry: () => void }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (until <= Date.now()) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  const left = Math.ceil((until - now) / 1000);
  if (left <= 0) return null;
  return (
    <span className="throttle" role="status">
      Apple Music is slowing requests · retrying in {left} s
      <button className="btn-line btn-sm" onClick={onRetry}>Retry now</button>
    </span>
  );
}

/** "1 · Review · 34", "2 · Already have · 4", "3 · Add to playlist", with ✓ on finished phases. Each is clickable. */
export function PhaseBar({ phase, counts, finished, onPhase }: {
  phase: Phase; counts: Partial<Record<Phase, number>>; finished: Record<Phase, boolean>; onPhase: (p: Phase) => void;
}) {
  return (
    <nav className="phasebar" aria-label="Session phases">
      {PHASES.map((ph, i) => (
        <button key={ph} className={`phase ${ph === phase ? 'on' : ''} ${finished[ph] ? 'finished' : ''} phase-${ph}`}
          aria-current={ph === phase ? 'step' : undefined} onClick={() => onPhase(ph)}>
          {finished[ph] ? '✓' : `${i + 1} ·`} {PHASE_LABEL[ph]}{counts[ph] !== undefined && ` · ${counts[ph]}`}
        </button>
      ))}
    </nav>
  );
}
