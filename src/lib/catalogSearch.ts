/**
 * Searching all of AnimeThemes, not just the shows on the AniList list.
 *
 * Playlists hold songs heard anywhere, not only from shows on the watch
 * list. After the watch-list linker, the "Search all of AnimeThemes" pass
 * looks each still-unlinked song up in the whole catalogue:
 *
 * 1. by title (`animethemePagination(search:)`, which tolerates spelling
 *    differences: "Kitare Koi Itare Ai" finds "Kore Koi Itare Ai");
 * 2. if nothing is accepted, by artist (`artistPagination(search:)`, then
 *    that artist's songs), which also catches Japanese-script titles whose
 *    theme has only a romaji title.
 *
 * The search only proposes candidates. Every result is judged by the
 * watch-list linker's own rules (mapRow over a small index of the results),
 * so acceptance thresholds and the check-me caps are identical. The title
 * search matches titles only ("Comedy Gen Hoshino" returns unrelated "Love
 * Comedy" songs), which those rules reject.
 */
import type { Show, Theme } from '../types';
import { db as defaultDb, type CuratorDB } from './db';
import { normalize, splitArtists } from './matcher';
import { themeKey } from './matching';
import type { PlaylistRow } from './playlistImport';
import type { ItemLink, LinkHit, OffListShow } from './playlistLibrary';
import { LINKER_VERSION } from './playlistLibrary';
import { limitedFetch, limiters } from './rateLimit';
import { buildThemeIndex, mapRow, type ThemeHit } from './tailInference';
import { ANIMETHEMES_GRAPHQL, themeFromAt, type AtGqlTheme } from './themes';

/* ------------------------------------------------------------------ */
/* Results                                                             */
/* ------------------------------------------------------------------ */

/** A show as AnimeThemes names it (the AniList list may not have it). */
export interface CatalogShow {
  anilistId: number;
  title: string;
  format: string | null;
  year: number | null;
}

export interface CatalogHit {
  show: CatalogShow;
  theme: Theme;
}

export interface CatalogCacheEntry {
  /** "title:<normalized query>" or "artist:<normalized query>". */
  q: string;
  at: number;
  results: CatalogHit[];
}

/** Searches are reused for this long. */
export const CATALOG_TTL = 30 * 24 * 3600 * 1000;

const THEME_FIELDS = /* GraphQL */ `
  slug type sequence
  song {
    id
    title { romaji native }
    performances { as artist { ... on Artist { name { main native } } } }
    resources { nodes { site link } }
  }
  animethemeentries { episodes version }`;
const ANIME_FIELDS = /* GraphQL */ `title { romaji } format year resources { nodes { site externalId } }`;

export const TITLE_QUERY = /* GraphQL */ `
  query ($s: String!, $n: Int) {
    animethemePagination(search: $s, first: $n) { data { ${THEME_FIELDS} anime { ${ANIME_FIELDS} } } }
  }
`;

export const ARTIST_QUERY = /* GraphQL */ `
  query ($s: String!) {
    artistPagination(search: $s, first: 2) {
      data {
        name { main native }
        performances {
          song {
            id
            title { romaji native }
            performances { as artist { ... on Artist { name { main native } } } }
            resources { nodes { site link } }
            animethemes { slug type sequence animethemeentries { episodes version } anime { ${ANIME_FIELDS} } }
          }
        }
      }
    }
  }
`;

interface GqlAnime {
  title: { romaji: string | null } | null;
  format: string | null;
  year: number | null;
  resources: { nodes: { site: string; externalId: number | null }[] };
}
type GqlTheme = AtGqlTheme & { anime: GqlAnime | null };
export interface TitleSearchResponse {
  data?: { animethemePagination?: { data: GqlTheme[] } | null };
  errors?: { message: string }[];
}
type GqlSong = NonNullable<AtGqlTheme['song']> & {
  animethemes: (Omit<AtGqlTheme, 'song'> & { anime: GqlAnime | null })[];
};
export interface ArtistSearchResponse {
  data?: { artistPagination?: { data: { performances: { song: GqlSong | null }[] }[] } | null };
  errors?: { message: string }[];
}

function toHit(t: AtGqlTheme, anime: GqlAnime | null): CatalogHit | null {
  const anilistId = anime?.resources.nodes.find((r) => r.site === 'ANILIST' && r.externalId !== null)?.externalId;
  if (!anime || !anilistId) return null; // can't key or label it
  return {
    show: { anilistId, title: anime.title?.romaji ?? 'Unknown show', format: anime.format ?? null, year: anime.year ?? null },
    theme: themeFromAt(t, anilistId),
  };
}

const uniq = (hits: CatalogHit[]) => [...new Map(hits.map((h) => [`${h.show.anilistId}:${h.theme.slug}`, h])).values()];

export function mapTitleSearch(body: TitleSearchResponse): CatalogHit[] {
  return uniq((body.data?.animethemePagination?.data ?? []).map((t) => toHit(t, t.anime)).filter((h): h is CatalogHit => !!h));
}

export function mapArtistSearch(body: ArtistSearchResponse): CatalogHit[] {
  const out: CatalogHit[] = [];
  for (const a of body.data?.artistPagination?.data ?? []) {
    for (const p of a.performances ?? []) {
      const song = p.song;
      if (!song) continue;
      const { animethemes, ...songOnly } = song;
      for (const t of animethemes ?? []) {
        const h = toHit({ ...t, song: songOnly } as AtGqlTheme, t.anime);
        if (h) out.push(h);
      }
    }
  }
  return uniq(out);
}

/* ------------------------------------------------------------------ */
/* Queries                                                             */
/* ------------------------------------------------------------------ */

/** The part of a title worth searching: no "(TV Size)", "- Movie Ver.", "feat." or bracketed notes. */
export function searchTitle(title: string): string {
  return title
    .normalize('NFKC')
    .replace(/[([【「『][^)\]】」』]*[)\]】」』]/g, ' ')
    .replace(/\s+[-–—]\s+.*\b(?:ver(?:sion)?|size|edit|mix|remix|movie|instrumental|acoustic)\b.*$/i, ' ')
    .replace(/\s*(?:\bfeat\.?|\bft\.?|\bfeaturing\b)\s.*$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The artist worth searching: the first credit, or the voice actor in "(CV: …)". */
export function searchArtist(artist: string): string {
  const s = artist.normalize('NFKC');
  const cv = s.match(/[(（]\s*cv\s*[.:：]?\s*([^)）,、&]+)/i)?.[1];
  const first = splitArtists(s.replace(/[(（][^)）]*[)）]/g, ' '))[0] ?? '';
  return (first || cv || '').trim();
}

export type CatalogKind = 'title' | 'artist';

export interface CatalogDeps {
  fetchImpl?: typeof fetch;
  database?: CuratorDB | null;
  now?: () => number;
}

/** One catalogue search, cached in IndexedDB by normalized query. */
export async function searchCatalog(kind: CatalogKind, query: string, { fetchImpl = fetch, database = defaultDb, now = Date.now }: CatalogDeps = {}): Promise<CatalogHit[]> {
  const q = `${kind}:${normalize(query)}`;
  if (q.length <= kind.length + 2) return [];
  const cached = database ? await database.catalogQueries.get(q) : undefined;
  if (cached && now() - cached.at < CATALOG_TTL) return cached.results;
  const res = await limitedFetch(
    limiters.animethemes,
    ANIMETHEMES_GRAPHQL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(kind === 'title' ? { query: TITLE_QUERY, variables: { s: query, n: 10 } } : { query: ARTIST_QUERY, variables: { s: query } }),
    },
    { fetchImpl, timeoutMs: 20_000 },
  );
  const body = (await res.json()) as TitleSearchResponse & ArtistSearchResponse;
  if (body.errors?.length) throw new Error(`AnimeThemes: ${body.errors.map((e) => e.message).join('; ')}`);
  const results = kind === 'title' ? mapTitleSearch(body) : mapArtistSearch(body);
  if (database) await database.catalogQueries.put({ q, at: now(), results });
  return results;
}

/* ------------------------------------------------------------------ */
/* Linking a row against catalogue results                             */
/* ------------------------------------------------------------------ */

/** A catalogue show in the Show shape the index needs. */
export function catalogShowAsShow(s: CatalogShow): Show {
  return {
    anilistId: s.anilistId, idMal: null, title: { romaji: s.title, english: null, native: null },
    format: s.format, season: null, seasonYear: s.year, airingStatus: null, coverImage: null,
    status: 'COMPLETED', score: 0, progress: 0, repeat: 0,
    completedAt: { year: null, month: null, day: null }, startedAt: { year: null, month: null, day: null },
    updatedAt: 0, createdAt: 0,
  };
}

/** The off-list label of a catalogue show, or undefined when it's on the watch list. */
export function offListOf(s: CatalogShow, theme: Theme, list: Map<number, Show>): OffListShow | undefined {
  const listed = list.get(s.anilistId);
  if (listed && listed.status !== 'PLANNING') return undefined;
  return {
    title: s.title, format: s.format, year: s.year,
    ...(listed ? { planned: true } : {}),
    song: theme.songTitle, artists: theme.artists,
  };
}

export interface CatalogMapping {
  /** Accepted hits, judged by the watch-list linker's rules. */
  hits: (LinkHit & { confidence: number })[];
  nearest: (LinkHit & { confidence: number }) | null;
}

/** Judge a row against catalogue results with mapRow (same acceptance rules and caps as the watch list). */
export function mapRowToCatalog(row: PlaylistRow, results: CatalogHit[], list: Map<number, Show>): CatalogMapping {
  if (!results.length) return { hits: [], nearest: null };
  const shows = new Map<number, CatalogShow>();
  const themes = new Map<number, Theme[]>();
  for (const r of results) {
    shows.set(r.show.anilistId, r.show);
    themes.set(r.show.anilistId, [...(themes.get(r.show.anilistId) ?? []), r.theme]);
  }
  const index = buildThemeIndex([...shows.values()].map(catalogShowAsShow), (s) => themes.get(s.anilistId) ?? []);
  const m = mapRow(row, index);
  const asHit = (h: ThemeHit): LinkHit & { confidence: number } => {
    const show = shows.get(h.show.anilistId)!;
    const offList = offListOf(show, h.theme, list);
    return { themeKey: themeKey(h.theme), anilistId: h.show.anilistId, slug: h.theme.slug, ...(offList ? { offList } : {}), confidence: Math.round(h.confidence * 1000) / 1000 };
  };
  return {
    hits: [...new Map(m.hits.map((h) => [`${h.show.anilistId}:${h.theme.slug}`, asHit(h)])).values()],
    nearest: m.nearest ? asHit(m.nearest) : null,
  };
}

/** Title first; the artist search only when the title search accepted nothing. At most two requests (fewer when cached). */
export async function catalogLookup(row: PlaylistRow, list: Map<number, Show>, deps: CatalogDeps = {}): Promise<CatalogMapping> {
  const title = searchTitle(row.title);
  const byTitle = title ? mapRowToCatalog(row, await searchCatalog('title', title, deps), list) : { hits: [], nearest: null };
  if (byTitle.hits.length) return byTitle;
  const artist = searchArtist(row.artist);
  const byArtist = artist ? mapRowToCatalog(row, await searchCatalog('artist', artist, deps), list) : { hits: [], nearest: null };
  if (byArtist.hits.length) return byArtist;
  const nearest = [byTitle.nearest, byArtist.nearest].filter((n): n is NonNullable<typeof n> => !!n).sort((a, b) => b.confidence - a.confidence)[0] ?? null;
  return { hits: [], nearest };
}

/**
 * The link a catalogue lookup gives an unlinked item, or null to leave it as
 * is. A catalogue guess replaces the watch-list guess only when it's better,
 * and never for a show off the list: measured on a real playlist, those were
 * almost all same-title songs by other artists ("Paradise", "Sunny",
 * "Sparkle"), noise in "needs your call".
 */
export function catalogLink(prev: ItemLink | null, m: CatalogMapping, now = Date.now()): ItemLink | null {
  if (m.hits.length) {
    const confidence = Math.max(...m.hits.map((h) => h.confidence));
    const hits = m.hits.filter((h) => h.confidence >= confidence - 1e-9).map(({ confidence: _c, ...h }) => h);
    return { state: 'linked', via: 'catalog', hits, confidence, at: now, v: LINKER_VERSION };
  }
  const prevNearest = prev?.state === 'unlinked' ? prev.nearest : null;
  if (m.nearest && !m.nearest.offList && (!prevNearest || m.nearest.confidence > prevNearest.confidence)) {
    return { state: 'unlinked', nearest: m.nearest, at: now, v: LINKER_VERSION };
  }
  return null;
}
