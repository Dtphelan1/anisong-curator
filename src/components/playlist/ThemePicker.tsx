import { useMemo, useState } from 'react';
import type { Show, Theme, ThemeLookup } from '../../types';
import { displayTitle } from '../../lib/anilist';
import { normalize } from '../../lib/matcher';
import { themeKey } from '../../lib/matching';
import type { LinkHit } from '../../lib/playlistLibrary';
import { themeLabel } from '../../lib/themeLabel';

/** A theme to link to: show + theme, for the picker and ghost rows. */
export interface ThemeEntry { show: Show; theme: Theme; key: string }

/** Every looked-up OP/ED of the list's shows (not PLANNING). */
export function themeEntries(shows: Show[], lookups: Map<number, ThemeLookup>): ThemeEntry[] {
  const out: ThemeEntry[] = [];
  for (const s of shows) {
    if (s.status === 'PLANNING') continue;
    for (const t of lookups.get(s.anilistId)?.themes ?? []) out.push({ show: s, theme: t, key: themeKey(t) });
  }
  return out;
}

/**
 * "Pick the song": type to filter every OP/ED of the AniList list, then Link.
 * With an empty query it lists `focusShow`'s songs (e.g. the nearest guess's
 * show) first. Used by "Your playlist" and the linking step.
 */
export function ThemePicker({ allThemes, focusShow = null, autoFocus = false, onPick, title = 'Or pick the song' }: {
  allThemes: ThemeEntry[];
  focusShow?: number | null;
  autoFocus?: boolean;
  onPick: (hit: LinkHit) => void;
  title?: string;
}) {
  const [q, setQ] = useState('');
  const results = useMemo(() => {
    const nq = normalize(q);
    const pool = !nq && focusShow != null ? allThemes.filter((e) => e.show.anilistId === focusShow) : allThemes;
    if (!nq) return pool.slice(0, 8);
    return pool.filter((e) => normalize(`${displayTitle(e.show)} ${e.theme.songTitle ?? ''} ${e.theme.artists.join(' ')}`).includes(nq)).slice(0, 30);
  }, [q, allThemes, focusShow]);

  return (
    <div className="pl-picker">
      <b className="small">{title}</b>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Show, song or artist" aria-label="Find the song to link" autoFocus={autoFocus} />
      <ul>
        {results.map((e) => (
          <li key={`${e.show.anilistId}:${e.theme.slug}`}>
            <span>
              {displayTitle(e.show)} · {themeLabel(e.theme)}
              <span className="pl-sub">{e.theme.songTitle ?? 'Unknown title'} · {e.theme.artists.join(', ')}</span>
            </span>
            <button className="btn-line btn-sm" onClick={() => onPick({ themeKey: e.key, anilistId: e.show.anilistId, slug: e.theme.slug })}>Link</button>
          </li>
        ))}
        {!results.length && <li className="muted">Nothing matches. Songs of shows whose openings and endings aren't looked up yet can't be picked.</li>}
      </ul>
      <span className="muted small">Searches every show on your AniList list, including ones you haven't finished.</span>
    </div>
  );
}
