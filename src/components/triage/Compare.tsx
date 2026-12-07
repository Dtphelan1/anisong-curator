/**
 * The comparison at the heart of a triage card: two columns side by side
 * (what you're checking | what it was matched to) and the reason chips
 * below. The columns are plain content; CompareCol gives the usual stack.
 */
import type { ReactNode } from 'react';
import { ReasonChips, type Chip } from './common';

export function CompareCard({ tone, label, left, right, rightClass = '', reasons }: {
  tone: string;
  label: string;
  left: ReactNode;
  right: ReactNode;
  /** Extra class on the right column (the review's Apple Music column has artwork). */
  rightClass?: string;
  reasons: Chip[];
}) {
  return (
    <section className={`compare compare-${tone}`} aria-label={label}>
      <div className="compare-col">{left}</div>
      <div className={`compare-col${rightClass ? ` ${rightClass}` : ''}`}>{right}</div>
      {reasons.length > 0 && <div className="compare-reasons"><ReasonChips reasons={reasons} /></div>}
    </section>
  );
}

/** Eyebrow, title (with an optional native title), artist, and a meta line. */
export function CompareText({ eyebrow, eyebrowClass = '', title, native, artist, meta }: {
  eyebrow: ReactNode; eyebrowClass?: string; title: ReactNode; native?: string | null; artist: ReactNode; meta?: ReactNode;
}) {
  return (
    <>
      <span className={`eyebrow${eyebrowClass ? ` ${eyebrowClass}` : ''}`}>{eyebrow}</span>
      <span className="compare-title">
        {title}
        {native && <span className="compare-native"> {native}</span>}
      </span>
      <span className="compare-artist">{artist}</span>
      {meta !== undefined && <span className="compare-meta">{meta}</span>}
    </>
  );
}
