import { useEffect, useRef } from 'react';
import type { Phase } from '../../lib/session';

type Row = [keys: string[], what: string];

const MOVE: Row[] = [
  [['J', '→'], 'Next song'],
  [['K', '←'], 'Previous song'],
  [['Space'], 'Play / pause the preview'],
  [['C'], 'Not it? Other candidates'],
  [['/'], 'Search Apple Music or paste a link'],
  [['U'], 'Undo the last decision (again for the one before)'],
  [['?'], 'Show or hide this list'],
  [['Esc'], 'Close'],
];
const REVIEW: Row[] = [
  [['1'], 'Keep (Hold back, for a song you already have)'],
  [['⇧1'], 'Add anyway: a song you already have'],
  [['2'], 'Skip'],
  [['3'], 'Later'],
  [['⇧3'], 'Later: the whole show'],
];
const HAVE: Row[] = [
  [['1'], 'Add anyway'],
  [['2'], 'Skip (the default)'],
];

/** The keyboard shortcuts, on `?` (replacing the inline legend). */
export function KeyHelp({ phase, onClose }: { phase: Phase; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => { before?.focus?.(); };
  }, []);
  const decide = phase === 'have' ? HAVE : REVIEW;
  return (
    <div className="keyhelp-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="keyhelp" role="dialog" aria-modal="true" aria-labelledby="keyhelp-title">
        <div className="keyhelp-top">
          <h2 id="keyhelp-title">Keyboard shortcuts</h2>
          <button ref={close} className="icon-btn" onClick={onClose} aria-label="Close shortcuts" title="Close (Esc)">✕</button>
        </div>
        <div className="keyhelp-cols">
          <KeyTable title={phase === 'have' ? 'Already have' : 'Decide'} rows={decide} />
          <KeyTable title="Move and check" rows={MOVE} />
        </div>
      </div>
    </div>
  );
}

function KeyTable({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <section>
      <h3 className="eyebrow">{title}</h3>
      <dl className="keyhelp-list">
        {rows.map(([ks, what]) => (
          <div key={what} className="keyhelp-row">
            <dt>{ks.map((k, i) => <span key={k}>{i > 0 && <span className="muted"> / </span>}<kbd>{k}</kbd></span>)}</dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
