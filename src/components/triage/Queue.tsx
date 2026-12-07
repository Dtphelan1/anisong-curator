/**
 * The left pane of a triage view: position and ←/→, optional tools, filter
 * chips with counts, the rows (grouped or not) and a footer. Plain props: the
 * review and the playlist alignment each map their own items onto it.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import type { Show } from '../../types';
import { ShowCover } from './common';

export interface QueueFilter {
  id: string;
  label: string;
  count: number;
  /** Extra class, e.g. 'tone-warn'. */
  tone?: string;
}

/** "Queue · 3 of 12" and the ←/→ buttons. */
export function QueueTop({ label, pos, total, extra, onStep }: {
  label: ReactNode; pos: number; total: number; extra?: ReactNode; onStep: (dir: 1 | -1) => void;
}) {
  return (
    <div className="queue-top">
      <span className="eyebrow">
        {label} <span className="queue-pos">· {pos >= 0 ? pos + 1 : '–'} of {total}{extra}</span>
      </span>
      <div className="queue-arrows">
        <button className="icon-btn" onClick={() => onStep(-1)} disabled={pos <= 0} aria-label="Previous song" title="Previous (K or ←)">←</button>
        <button className="icon-btn" onClick={() => onStep(1)} disabled={pos < 0 || pos >= total - 1} aria-label="Next song" title="Next (J or →)">→</button>
      </div>
    </div>
  );
}

/** Radio-style filter chips with counts; empty ones are disabled unless selected (the first, "All", never is). */
export function FilterChips({ filters, value, onChange }: { filters: QueueFilter[]; value: string; onChange: (id: string) => void }) {
  return (
    <div className="filters" role="radiogroup" aria-label="Filter">
      {filters.map((f, i) => (
        <button key={f.id} role="radio" aria-checked={value === f.id} className={`filter ${f.tone ?? ''}`}
          onClick={() => onChange(f.id)} disabled={!f.count && value !== f.id && i !== 0}>
          {f.label} <span className="filter-n">{f.count}</span>
        </button>
      ))}
    </div>
  );
}

/** A show's heading row in a grouped queue: cover, title, decided / total. */
export function GroupHead({ show, title, done, total }: { show?: Pick<Show, 'anilistId' | 'coverImage'>; title: string; done: number; total: number }) {
  return (
    <div className="group-head">
      {show && <ShowCover show={show} size="sm" />}
      <span className="group-title">{title}</span>
      <span className="group-n" title={`${done} of ${total} decided`}>{done} / {total}</span>
    </div>
  );
}

export interface Mark { glyph: string; title: string; cls: string }

/** Keeps the current row in view as you move through the list. */
export function useRowRefs(currentKey: string | null) {
  const rowEls = useRef(new Map<string, HTMLElement>());
  useEffect(() => { if (currentKey) rowEls.current.get(currentKey)?.scrollIntoView({ block: 'nearest' }); }, [currentKey]);
  return (key: string) => (el: HTMLElement | null) => { if (el) rowEls.current.set(key, el); else rowEls.current.delete(key); };
}

/** One row: decision mark, an optional slug, the title (and show), and a status dot or score at the end. */
export function QueueRow({ rowRef, current, className = '', onPick, mark, slug, title, end }: {
  rowRef: (el: HTMLElement | null) => void;
  current: boolean;
  className?: string;
  onPick: () => void;
  mark: Mark;
  slug?: ReactNode;
  title: ReactNode;
  end?: ReactNode;
}) {
  return (
    <button ref={rowRef} className={`qrow ${className} ${current ? 'current' : ''}`.replace(/\s+/g, ' ').replace(/ $/, '')}
      onClick={onPick} aria-current={current ? 'true' : undefined}>
      <span className={`qmark ${mark.cls}`} title={mark.title} role="img" aria-label={mark.title}>{mark.glyph}</span>
      {slug !== undefined && <span className="qslug">{slug}</span>}
      {title}
      {end}
    </button>
  );
}

/** The pane: tools on top, the scrolling list, a footer. */
export function QueuePane({ className = '', label, tools, children, foot }: {
  className?: string; label: string; tools: ReactNode; children: ReactNode; foot?: ReactNode;
}) {
  return (
    <nav className={`queue${className ? ` ${className}` : ''}`} aria-label={label}>
      <div className="queue-tools">{tools}</div>
      <div className="queue-list">{children}</div>
      {foot}
    </nav>
  );
}
