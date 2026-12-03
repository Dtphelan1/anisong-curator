import { useMemo, useState } from 'react';
import type { Show, Theme, ThemeLookup } from '../../types';
import { displayTitle } from '../../lib/anilist';
import { normalize } from '../../lib/matcher';
import { themeKey } from '../../lib/matching';
import type { LinkHit } from '../../lib/playlistLibrary';
import { themeLabel } from '../../lib/themeLabel';
import { offListOf, searchCatalog, type CatalogHit } from '../../lib/catalogSearch';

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

  // "Search all of AnimeThemes": for songs from shows not on the list.
  const [catalog, setCatalog] = useState<{ q: string; hits: CatalogHit[] | null; error: string | null } | null>(null);
  const listed = useMemo(() => new Map(allThemes.map((e) => [e.show.anilistId, e.show])), [allThemes]);
  const searchAll = async () => {
    const query = q.trim();
    setCatalog({ q: query, hits: null, error: null });
    try {
      const [byTitle, byArtist] = await Promise.all([searchCatalog('title', query), searchCatalog('artist', query)]);
      const seen = new Set(results.map((e) => `${e.show.anilistId}:${e.theme.slug}`));
      const hits = [...new Map([...byTitle, ...byArtist].map((h) => [`${h.show.anilistId}:${h.theme.slug}`, h])).values()]
        .filter((h) => !seen.has(`${h.show.anilistId}:${h.theme.slug}`)).slice(0, 30);
      setCatalog({ q: query, hits, error: null });
    } catch (e) {
      setCatalog({ q: query, hits: [], error: (e as Error).message });
    }
  };
  const shownCatalog = catalog && catalog.q === q.trim() ? catalog : null;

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
        {!results.length && !shownCatalog?.hits?.length && <li className="muted">Nothing on your list matches.</li>}
        {shownCatalog?.hits?.map((h) => {
          const offList = offListOf(h.show, h.theme, listed);
          return (
            <li key={`cat:${h.show.anilistId}:${h.theme.slug}`}>
              <span>
                {h.show.title} · {themeLabel(h.theme)}{offList && <span className="muted"> · not on your AniList list</span>}
                <span className="pl-sub">{h.theme.songTitle ?? 'Unknown title'} · {h.theme.artists.join(', ')}</span>
              </span>
              <button className="btn-line btn-sm" onClick={() => onPick({ themeKey: themeKey(h.theme), anilistId: h.show.anilistId, slug: h.theme.slug, ...(offList ? { offList } : {}) })}>Link</button>
            </li>
          );
        })}
        {shownCatalog && shownCatalog.hits === null && <li className="muted">Searching all of AnimeThemes…</li>}
        {shownCatalog?.hits?.length === 0 && <li className="muted">{shownCatalog.error ? `AnimeThemes didn't answer: ${shownCatalog.error}` : 'AnimeThemes has nothing like that either.'}</li>}
      </ul>
      <span className="muted small">
        Searches every show on your AniList list, including ones you haven't finished.
        {q.trim().length >= 2 && !shownCatalog && <> <button className="link" onClick={() => void searchAll()}>Search all of AnimeThemes for “{q.trim()}”</button></>}
      </span>
    </div>
  );
}
