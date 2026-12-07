/**
 * The bar across the top of a triage view: back, a short summary, the
 * decided / matched progress bar, Apple Music's throttle notice, and the
 * view's own buttons; plus the phase bar under it.
 */
import { useEffect, useState, type ReactNode } from 'react';

export interface Progress {
  done: number;
  /** Searched or otherwise ready; omit when there's nothing to wait for. */
  matched?: number;
  total: number;
}

export function TriageHeader({ onBack, backTitle, sub, progress, barClass = '', throttleUntil = 0, onRetryNow, children }: {
  onBack?: () => void;
  backTitle?: string;
  sub: ReactNode;
  progress: Progress | null;
  barClass?: string;
  throttleUntil?: number;
  onRetryNow?: () => void;
  children?: ReactNode;
}) {
  return (
    <header className="rv-header">
      {onBack && <button className="back-btn" onClick={onBack} title={backTitle} aria-label={backTitle}>←</button>}
      <span className="rv-sub">{sub}</span>
      {progress ? <ProgressBar progress={progress} barClass={barClass} /> : <span className="spacer" />}
      {onRetryNow && <ThrottleNotice until={throttleUntil} onRetry={onRetryNow} />}
      {children}
    </header>
  );
}

/** Two layers in one bar: searched (lighter) under decided; "3 of 12 · 9 matched". */
export function ProgressBar({ progress: pr, barClass = '' }: { progress: Progress; barClass?: string }) {
  const pct = (n: number) => (pr.total ? (n / pr.total) * 100 : 0);
  const matched = pr.matched ?? pr.total;
  const waiting = pr.total - matched;
  return (
    <div className="rv-progress" role="img"
      aria-label={`${pr.done} of ${pr.total} decided${waiting ? `, ${matched} of ${pr.total} matched` : ''}`}
      title={waiting ? `Matching ${waiting} more on Apple Music` : undefined}>
      <div className={`bar ${barClass}`}>
        <span className="bar-matched" style={{ width: `${pct(matched)}%` }} />
        <span className="bar-decided" style={{ width: `${pct(pr.done)}%` }} />
      </div>
      <span className="rv-count"><b>{pr.done}</b> of {pr.total}{waiting > 0 && <span className="muted"> · {matched} matched</span>}</span>
    </div>
  );
}

/** "Apple Music is slowing requests · retrying in 23 s · Retry now", while a throttle pause lasts. */
export function ThrottleNotice({ until, onRetry, verb = 'retrying' }: { until: number; onRetry: () => void; verb?: string }) {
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
      Apple Music is slowing requests · {verb} in {left} s
      <button className="btn-line btn-sm" onClick={onRetry}>Retry now</button>
    </span>
  );
}

export interface PhaseTab {
  id: string;
  /** "1 ·" is added from `number` unless finished (✓). */
  number: number;
  label: string;
  count?: number;
  finished: boolean;
}

/** "0 · Align playlist · 5", "1 · Review · 34", …, with ✓ on finished phases. Each is clickable. */
export function PhaseTabs({ tabs, current, onPick }: { tabs: PhaseTab[]; current: string; onPick: (id: string) => void }) {
  return (
    <nav className="phasebar" aria-label="Session phases">
      {tabs.map((t) => (
        <button key={t.id} className={`phase ${t.id === current ? 'on' : ''} ${t.finished ? 'finished' : ''} phase-${t.id}`}
          aria-current={t.id === current ? 'step' : undefined} onClick={() => onPick(t.id)}>
          {t.finished ? '✓' : `${t.number} ·`} {t.label}{t.count !== undefined && ` · ${t.count}`}
        </button>
      ))}
    </nav>
  );
}
