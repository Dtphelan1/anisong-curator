/**
 * Small pieces shared by the triage views (the review and the playlist
 * alignment): covers, reason chips, pills, time formatting and the typing
 * guard for keyboard shortcuts.
 */
import { useState, type CSSProperties } from 'react';
import type { Show } from '../../types';

export const mmss = (ms: number | null | undefined) => (ms ? `${Math.floor(ms / 60000)}:${String(Math.round(ms / 1000) % 60).padStart(2, '0')}` : '');

/** Keys never fire while typing. */
export const isTyping = (e: KeyboardEvent) =>
  e.target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable);

export type Tone = 'ok' | 'warn' | 'bad' | 'wait' | 'have' | 'neutral';

/** One chip under a comparison: what agrees, what differs. */
export interface Chip {
  label: string;
  tone: 'ok' | 'warn' | 'bad' | 'neutral' | 'have';
  title?: string;
}

/** A show's AniList cover, or a placeholder tinted from its id. */
export function ShowCover({ show, size = 'sm' }: { show: Pick<Show, 'anilistId' | 'coverImage'>; size?: 'sm' | 'lg' }) {
  const [failed, setFailed] = useState(false);
  const style = { '--hue': (show.anilistId * 47) % 360 } as CSSProperties;
  return show.coverImage && !failed
    ? <img className={`cover cover-${size}`} src={show.coverImage} alt="" loading="lazy" style={style} onError={() => setFailed(true)} />
    : <span className={`cover cover-${size} cover-ph`} style={style} aria-hidden="true" />;
}

export function ReasonChips({ reasons }: { reasons: Chip[] }) {
  if (!reasons.length) return null;
  return (
    <ul className="reasons" aria-label="Why">
      {reasons.map((r) => <li key={r.label} className={`chip-reason tone-${r.tone}`} title={r.title}>{r.label}</li>)}
    </ul>
  );
}

/** Cover, a small line above (the show), the heading ("Opening 3"), and a pill on the right. */
export function CardHead({ cover, over, heading, pill }: { cover: React.ReactNode; over: React.ReactNode; heading: React.ReactNode; pill?: React.ReactNode }) {
  return (
    <div className="song-head">
      {cover}
      <div className="song-head-text">
        <span className="song-show">{over}</span>
        {/* Focused after a decision (tabIndex -1: programmatic only), so a screen reader starts at the new item. */}
        <h2 className="song-label" tabIndex={-1}>{heading}</h2>
      </div>
      {pill}
    </div>
  );
}
