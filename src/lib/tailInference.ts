/**
 * V2 (docs/SPEC.md, "inferring the lower bound"): map the playlist tail onto shows and suggest the bound.
 * (The duplicate check, §9.4, lives in dedupe.ts.)
 *
 * Name-to-name matching only: playlist rows (title, artist, album) are scored
 * against every theme of every listed show with the catalog matcher's
 * scoreTrack(). No iTunes queries. Cached catalog matches give exact hits.
 */
import type { Show, Theme } from '../types';
import { displayTitle } from './anilist';
import type { ItunesTrack } from './itunes';
import { coreTitle, dice, normalize, scoreTrack, splitArtists, THRESHOLD, trackFlags, type ThemeContext } from './matcher';
import { themeKey, type MatchResult } from './matching';
import type { OrderedShow } from './ordering';
import type { PlaylistRow } from './playlistImport';
import { hasJapanese, kanaToRomaji, romajiKey, skeleton } from './romaji';
import { readingSimilarity } from './kanji';

/* ------------------------------------------------------------------ */
/* Tunables                                                            */
/* ------------------------------------------------------------------ */

export const TAIL_DEFAULT = 30;
/** Minimum confidence for a row → theme mapping. */
export const ACCEPT = 0.6;
/** Added when the row's title or album names the show ("… Opening Theme"). */
export const MENTION_BONUS = 0.1;
/** Below this title similarity scoreTrack halves the score, so no theme can pass ACCEPT. */
const MIN_TITLE_SIM = 0.5;

/*
 * "Check me" rules: links the plain rule rejects but that are probably right.
 * They stay below LINK_TRUSTED (0.8, playlistLibrary.ts), so they go to the
 * "Link your playlist" step for confirmation and don't count for duplicate
 * checks until confirmed.
 */
/** Ceiling for every check-me link. */
export const CHECK_ME = 0.78;
/** Artist names that agree after folding romanization and (CV: …) credits. */
export const ALIAS_ARTIST = 0.9;
/** "Near-exact" title for the title-only rule. */
export const TITLE_ONLY = 0.95;
/** Compact length a title-only link needs: theme without artists / crediting someone else / a one-word title. */
export const TITLE_ONLY_MIN = { noArtist: 5, otherArtist: 8, singleWord: 10 };
/** Too common to link on the title alone, however unique on the list (compact, normalized). */
export const GENERIC_TITLES = new Set([
  'again', 'hikari', 'blue', 'trigger', 'dream', 'dreams', 'wish', 'hero', 'home', 'smile', 'start', 'sora', 'yume',
  'light', 'kizuna', 'answer', 'sign', 'promise', 'memories', 'future', 'brave', 'shine', 'believe', 'destiny', 'world',
  'colors', 'stay', 'only', 'friends', 'paradise', 'tomorrow', 'forever', 'galaxy', 'secret', 'sunny', 'rain',
]);
/** Script-mismatch rule: reading similarity to link, its lead over the artist's next song, and the floor for a guess. */
export const SCRIPT_MATCH = { min: 0.5, lead: 0.15, guess: 0.25 };

/*
 * The floor for a "nearest" guess on an unlinked row. A guess is shown only
 * with real evidence: the artist agrees, or the title is strong and no
 * artist contradicts it, or the title is exact. Shared letters alone ("way
 * out" ~ "Cry out", "color" by yama ~ "COLORS" by FLOW) are noise. Chosen on
 * a real 392-song playlist: this kept all 13 right guesses and dropped all 28
 * wrong ones.
 */
export const GUESS = {
  /** Artist agreement that makes any prefiltered title worth a guess. */
  artist: 0.6,
  /** Title similarity when the artist is unknown or neutral (≥ 0.5, the "no artist on record" score). */
  neutralTitle: 0.75,
  /** Title similarity that's enough even when the credited artist differs (a character, the group's other name). */
  title: 0.95,
};

/** Is this rejected candidate worth showing as a guess? (Script-rule guesses have their own floor.) */
export function worthGuessing(h: Pick<ThemeHit, 'titleSim' | 'artistSim' | 'mentionsShow'>): boolean {
  return h.mentionsShow || h.artistSim >= GUESS.artist || (h.artistSim >= 0.5 && h.titleSim >= GUESS.neutralTitle) || h.titleSim >= GUESS.title;
}

/* ------------------------------------------------------------------ */
/* Show titles                                                         */
/* ------------------------------------------------------------------ */

const SEASON_SUFFIX =
  /\s*(?:season\s*\d+|\d+(?:st|nd|rd|th)\s+season|(?:part|cour)\s*\d+|final\s+season|第\s*[\d一二三四五六七八九十]+\s*(?:期|シーズン|クール)|\b(?:ii|iii|iv|v|vi)\b|\d+)\s*$/i;
const CJK = /[぀-ヿ㐀-鿿가-힯]/;

/**
 * Titles a track name or album might mention: the AniList titles plus their
 * stems without season markers or subtitles, normalized. "Hell's Paradise
 * Season 2" → "hell s paradise season 2", "hell s paradise".
 */
export function titleStems(show: Pick<Show, 'title'>): string[] {
  const raw = [show.title.english, show.title.romaji, show.title.native, displayTitle(show)].filter((x): x is string => !!x);
  const out = new Set<string>();
  for (const t of raw) {
    const clean = t.replace(/[【】[\]「」『』]/g, ' ').trim();
    const forms = [clean, clean.replace(SEASON_SUFFIX, ''), clean.split(/\s*[:：]\s*|\s+[-–—]\s+/)[0] ?? ''];
    for (const f of forms) {
      let n = normalize(f);
      // Peel repeated suffixes: "x 2nd season part 2".
      for (let i = 0; i < 3; i++) { const m = n.replace(SEASON_SUFFIX, '').trim(); if (m === n) break; n = m; }
      const compactLen = n.replace(/\s+/g, '').length;
      if (n && (CJK.test(n) ? compactLen >= 2 : compactLen >= 4)) out.add(n);
    }
  }
  return [...out];
}

function mentions(haystack: string, stems: string[]): boolean {
  if (!haystack) return false;
  const padded = ` ${haystack} `;
  return stems.some((s) => (CJK.test(s) ? haystack.includes(s) : padded.includes(` ${s} `)));
}

/* ------------------------------------------------------------------ */
/* Theme index                                                         */
/* ------------------------------------------------------------------ */

interface Entry {
  show: Show;
  theme: Theme;
  ctx: ThemeContext;
  stems: string[];
  key: string;
}

interface Variant {
  entry: number;
  compact: string;
  len: number;
}

export interface ThemeIndex {
  entries: Entry[];
  variants: Variant[];
  /** bigram → [variant, count] postings: the prefilter. */
  grams: Map<string, [number, number][]>;
  byKey: Map<string, number[]>;
}

/** Same bigrams as matcher.dice(): whitespace removed; one-char strings are one gram. */
function gramCounts(compact: string): Map<string, number> {
  const m = new Map<string, number>();
  if (compact.length < 2) { if (compact) m.set(compact, 1); return m; }
  for (let i = 0; i < compact.length - 1; i++) { const g = compact.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); }
  return m;
}
const compactTitle = (s: string) => coreTitle(s).replace(/\s+/g, '');

/** Index every theme of every show (IN themes included: some are in playlists too). */
export function buildThemeIndex(shows: Show[], themesFor: (s: Show) => Theme[]): ThemeIndex {
  const entries: Entry[] = [];
  const variants: Variant[] = [];
  const grams = new Map<string, [number, number][]>();
  const byKey = new Map<string, number[]>();
  for (const show of shows) {
    const stems = titleStems(show);
    for (const theme of themesFor(show)) {
      const e = entries.length;
      const key = themeKey(theme);
      entries.push({ show, theme, ctx: { theme, animeTitles: stems }, stems, key });
      byKey.set(key, [...(byKey.get(key) ?? []), e]);
      const titles = new Set([theme.songTitle, theme.songTitleNative].filter((x): x is string => !!x).map(compactTitle).filter(Boolean));
      for (const compact of titles) {
        const v = variants.length;
        const counts = gramCounts(compact);
        let len = 0;
        for (const [g, c] of counts) { len += c; const p = grams.get(g); p ? p.push([v, c]) : grams.set(g, [[v, c]]); }
        variants.push({ entry: e, compact, len });
      }
    }
  }
  return { entries, variants, grams, byKey };
}

/** Entries whose title could reach MIN_TITLE_SIM: exact multiset Dice via the postings. */
function prefilter(index: ThemeIndex, title: string): number[] {
  const compact = compactTitle(title);
  if (!compact) return [];
  const counts = gramCounts(compact);
  let len = 0;
  const hits = new Map<number, number>();
  for (const [g, c] of counts) {
    len += c;
    for (const [v, vc] of index.grams.get(g) ?? []) hits.set(v, (hits.get(v) ?? 0) + Math.min(c, vc));
  }
  const out = new Set<number>();
  for (const [v, h] of hits) {
    const variant = index.variants[v]!;
    const sim = variant.compact === compact ? 1 : (2 * h) / (len + variant.len);
    if (sim >= MIN_TITLE_SIM - 1e-9) out.add(variant.entry);
  }
  return [...out];
}

/* ------------------------------------------------------------------ */
/* Row mapping                                                         */
/* ------------------------------------------------------------------ */

const FEAT_IN_TITLE = /[([]\s*(?:feat\.?|ft\.?|featuring|with)\s+([^)\]]+)[)\]]/gi;

/** A playlist row in the shape scoreTrack expects. Featured artists named in the title count as artists. */
export function rowAsTrack(row: PlaylistRow): ItunesTrack {
  const featured = [...row.title.matchAll(FEAT_IN_TITLE)].map((m) => m[1]!.trim());
  return {
    trackId: -row.position,
    trackName: row.title,
    artistName: [row.artist, ...featured].filter(Boolean).join(', '),
    collectionName: row.album,
    collectionId: 0,
    trackTimeMillis: row.durationMs,
    previewUrl: null,
    trackViewUrl: '',
    artworkUrl100: null,
    isStreamable: null,
    country: '',
    trackNumber: null,
    trackCount: null,
    releaseDate: null,
  };
}

const nameKey = (title: string, artist: string) => `${normalize(title)}|${normalize(artist)}`;

/** normalized "title|artist" of each cached match's chosen track → theme keys. */
export function exactKeys(matches: Iterable<MatchResult>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const m of matches) {
    const t = m.candidates.find((c) => c.track.trackId === m.chosenId)?.track;
    if (!t) continue;
    const k = nameKey(t.trackName, t.artistName);
    out.set(k, [...new Set([...(out.get(k) ?? []), m.key])]);
  }
  return out;
}

export interface ThemeHit {
  show: Show;
  theme: Theme;
  confidence: number;
  method: 'exact' | 'fuzzy';
  titleSim: number;
  artistSim: number;
  mentionsShow: boolean;
  /** Which check-me rule produced it, when one did. */
  rule?: 'alias-artist' | 'title-only' | 'script';
}

export interface RowMapping {
  row: PlaylistRow;
  /** Accepted hits tied for best (usually one; a song shared by several shows gives more). */
  hits: ThemeHit[];
  /** Best rejected candidate, for display ("closest: …"). */
  nearest: ThemeHit | null;
}

/** Map one row: exact via cached matches, else fuzzy over the prefiltered themes. */
export function mapRow(row: PlaylistRow, index: ThemeIndex, exact: Map<string, string[]> = new Map()): RowMapping {
  const exactThemes = (exact.get(nameKey(row.title, row.artist)) ?? []).flatMap((k) => index.byKey.get(k) ?? []);
  if (exactThemes.length) {
    const hits = [...new Set(exactThemes)].map((e) => {
      const { show, theme } = index.entries[e]!;
      return { show, theme, confidence: 1, method: 'exact' as const, titleSim: 1, artistSim: 1, mentionsShow: false };
    });
    return { row, hits, nearest: null };
  }

  const track = rowAsTrack(row);
  const hay = `${normalize(row.title)} ${normalize(row.album)}`.trim();
  const scored: ThemeHit[] = prefilter(index, row.title).map((e) => {
    const { show, theme, ctx, stems } = index.entries[e]!;
    const s = scoreTrack(ctx, track);
    const mentionsShow = mentions(hay, stems);
    const confidence = Math.min(1, s.score + (mentionsShow ? MENTION_BONUS : 0));
    return { show, theme, confidence, method: 'fuzzy', titleSim: s.titleSim, artistSim: s.artistSim, mentionsShow };
  });
  scored.sort((a, b) => b.confidence - a.confidence);
  // A title-only match ("Personal" by someone else) is not evidence: need the
  // artist, or the show named in the title/album.
  const accepted = scored.filter((h) => h.confidence >= ACCEPT && (h.artistSim >= 0.6 || h.mentionsShow));
  if (accepted.length) return { row, hits: ties(accepted), nearest: null };

  // Check-me rules, strongest first. Their links stay below LINK_TRUSTED.
  const checkMe = aliasArtistHits(row, scored) ?? titleOnlyHits(row, scored);
  if (checkMe) return { row, hits: checkMe, nearest: null };
  const script = scriptHits(row, index);
  if (script?.hits.length) return { row, hits: script.hits, nearest: null };
  const guess = scored.find(worthGuessing);
  const nearest = [guess, script?.nearest].filter((h): h is ThemeHit => !!h).sort((a, b) => b.confidence - a.confidence)[0] ?? null;
  return { row, hits: [], nearest };
}

const ties = (hits: ThemeHit[]) => hits.filter((h) => h.confidence >= hits[0]!.confidence - 1e-9);

/* ------------------------------------------------------------------ */
/* Check-me rules                                                      */
/* ------------------------------------------------------------------ */

const CV = /[(（]\s*cv\s*[.:：]?\s*([^)）]*)[)）]/gi;

/**
 * Folded artist names: each credited artist, plus the voice actor inside
 * "(CV: …)", with romanization folded (Toono/Tono, Oohara/Ohara,
 * Rentarou/Rentaro), "feat." credits split off and a leading "the" dropped.
 */
export function artistKeys(names: string[]): string[] {
  const out = new Set<string>();
  for (const p of artistParts(names)) {
    const k = romajiKey(p);
    if (k.length >= 2) out.add(k);
  }
  return [...out];
}

/** Each credited artist, and the voice actor inside "(CV: …)", before folding. */
function artistParts(names: string[]): string[] {
  return names.flatMap((raw) => {
    const s = raw.normalize('NFKC');
    const voiced = [...s.matchAll(CV)].flatMap((m) => splitArtists(m[1] ?? ''));
    const credited = splitArtists(s.replace(CV, ' ').replace(/[(（][^)）]*[)）]/g, ' '));
    return [...voiced, ...credited].map((p) => p.replace(/^the\s+/i, '').trim());
  });
}

/**
 * Two-word romanized names in the other order: Japanese names are written
 * family-name-first or last ("Nagi Yanagi" ~ "yanaginagi", "Ohara Yuiko" ~
 * "Yuiko Ohara"). A last resort only, see artistAgreement.
 */
export function swappedArtistKeys(names: string[]): string[] {
  const out = new Set<string>();
  for (const p of artistParts(names)) {
    const words = p.split(/\s+/);
    if (words.length !== 2 || !words.every((w) => /^[\p{Script=Latin}'’.-]+$/u.test(w))) continue;
    const k = romajiKey(`${words[1]} ${words[0]}`);
    if (k.length >= 4) out.add(k);
  }
  return [...out];
}

/** Best agreement between two sets of folded artist names (0–1). */
export function aliasArtistSim(a: string[], b: string[]): number {
  let best = 0;
  for (const x of a) for (const y of b) best = Math.max(best, x === y ? 1 : dice(x, y));
  return best;
}

export interface ArtistKeys { keys: string[]; swapped: string[] }
const themeArtistKeys = new WeakMap<Theme, ArtistKeys>();
function keysOfTheme(t: Theme): ArtistKeys {
  let k = themeArtistKeys.get(t);
  if (!k) {
    const names = [...t.artists, ...t.artistsNative];
    themeArtistKeys.set(t, (k = { keys: artistKeys(names), swapped: swappedArtistKeys(names) }));
  }
  return k;
}
const rowArtistKeys = (row: PlaylistRow): ArtistKeys => {
  const names = [row.artist, ...[...row.title.matchAll(FEAT_IN_TITLE)].map((m) => m[1]!)];
  return { keys: artistKeys(names), swapped: swappedArtistKeys(names) };
};

/**
 * Folded artist agreement; only if that falls short, the same names with a
 * two-word name in the other order. The swap is the last resort: it can't
 * lower a score, and it's never tried when the names already agree.
 */
export function artistAgreement(a: ArtistKeys, b: ArtistKeys): number {
  const plain = aliasArtistSim(a.keys, b.keys);
  if (plain >= ALIAS_ARTIST) return plain;
  return Math.max(plain, aliasArtistSim(a.swapped, b.keys), aliasArtistSim(a.keys, b.swapped));
}

/** Same title, and the artists agree once romanization and (CV: …) are folded. */
function aliasArtistHits(row: PlaylistRow, scored: ThemeHit[]): ThemeHit[] | null {
  const mine = rowArtistKeys(row);
  const hits: ThemeHit[] = [];
  for (const h of scored) {
    if (h.artistSim >= 0.6) continue;
    const alias = artistAgreement(mine, keysOfTheme(h.theme));
    if (alias < ALIAS_ARTIST) continue;
    // Re-score with the folded artist in place of the raw one (artist weight 0.3).
    const confidence = Math.min(CHECK_ME, h.confidence + 0.3 * (alias - h.artistSim));
    if (confidence >= ACCEPT) hits.push({ ...h, confidence, artistSim: alias, rule: 'alias-artist' });
  }
  hits.sort((a, b) => b.confidence - a.confidence);
  return hits.length ? ties(hits) : null;
}

/**
 * A near-exact, distinctive title that only one song on the list has, when
 * the artist can't confirm it: the theme has no artist on record, or credits
 * someone else (a character, a producer, a group's other name).
 */
function titleOnlyHits(row: PlaylistRow, scored: ThemeHit[]): ThemeHit[] | null {
  const core = coreTitle(row.title);
  const compact = core.replace(/\s+/g, '');
  if (GENERIC_TITLES.has(compact)) return null;
  // One English word ("Personal", "Inferno") is too easily someone
  // else's song; those stay guesses. Covers and karaoke never qualify.
  if (!/\s/.test(core) && compact.length < TITLE_ONLY_MIN.singleWord) return null;
  if (trackFlags(rowAsTrack(row)).some((f) => f === 'cover' || f === 'karaoke' || f === 'instrumental')) return null;
  // Unique on the list: one song, or one show's variants of it (OP1 / OP1-BD).
  const close = scored.filter((h) => h.titleSim >= 0.9);
  if (!close.length) return null;
  if (new Set(close.map((h) => themeKey(h.theme))).size > 1 && new Set(close.map((h) => h.show.anilistId)).size > 1) return null;
  const hits = close
    .filter((h) => h.titleSim >= TITLE_ONLY)
    .flatMap((h): ThemeHit[] => {
      const noArtist = !h.theme.artists.length && !h.theme.artistsNative.length;
      if (compact.length < (noArtist ? TITLE_ONLY_MIN.noArtist : TITLE_ONLY_MIN.otherArtist)) return [];
      return [{ ...h, confidence: noArtist ? 0.7 : 0.65, rule: 'title-only' }];
    });
  return hits.length ? ties(hits) : null;
}

/**
 * The row's title is in Japanese script and the theme only has romaji, so
 * their bigrams never meet. Anchor on the artist (folded as above), then
 * compare a kana → romaji reading of the row's title with each of that
 * artist's themes; katakana loanwords also get a consonant-skeleton
 * comparison ("ムーンリアライズ" ~ "Moon Realize"). Kanji stay as they are,
 * so a kanji-heavy title usually ends up as a guess, not a link.
 */
function scriptHits(row: PlaylistRow, index: ThemeIndex): { hits: ThemeHit[]; nearest: ThemeHit | null } | null {
  const core = coreTitle(row.title);
  if (!hasJapanese(core)) return null;
  const mine = rowArtistKeys(row);
  if (!mine.keys.length) return null;
  const romaji = kanaToRomaji(core);
  const reading = romajiKey(romaji);
  const sk = skeleton(romaji);
  type Cand = ThemeHit & { sim: number };
  const cands: Cand[] = [];
  const seen = new Set<string>();
  for (const e of index.entries) {
    const t = e.theme;
    if (!t.songTitle || (t.songTitleNative && hasJapanese(t.songTitleNative))) continue;
    const alias = artistAgreement(mine, keysOfTheme(t));
    if (alias < ALIAS_ARTIST) continue;
    const key = `${e.show.anilistId}:${t.slug}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const tsk = skeleton(t.songTitle);
    // Kanji: the best of their possible readings (0 until the readings table is loaded).
    const sim = Math.max(dice(reading, romajiKey(t.songTitle)), sk.length >= 3 && tsk.length >= 3 ? 0.9 * dice(sk, tsk) : 0, readingSimilarity(core, t.songTitle));
    cands.push({ show: e.show, theme: t, confidence: 0, method: 'fuzzy', titleSim: sim, artistSim: alias, mentionsShow: false, rule: 'script', sim });
  }
  if (!cands.length) return null;
  cands.sort((a, b) => b.sim - a.sim);
  const top = cands[0]!;
  const strip = ({ sim: _sim, ...h }: Cand): ThemeHit => h;
  // Several shows can share the song, sometimes as separate song entries
  // with the same title (a season's OP reused as the next one's): the lead
  // is measured against differently titled songs, and the link goes to each.
  const sameSong = (c: Cand) => themeKey(c.theme) === themeKey(top.theme) || romajiKey(c.theme.songTitle ?? '') === romajiKey(top.theme.songTitle ?? '');
  const rival = cands.find((c) => !sameSong(c));
  if (top.sim >= SCRIPT_MATCH.min && (!rival || top.sim - rival.sim >= SCRIPT_MATCH.lead)) {
    const same = cands.filter(sameSong);
    return { hits: same.map((c) => strip({ ...c, confidence: 0.65 })), nearest: null };
  }
  // Not clearly ahead: offer it as a guess when plausible, or when it's the artist's only song.
  const plausible = top.sim >= SCRIPT_MATCH.guess || !rival;
  return { hits: [], nearest: plausible ? strip({ ...top, confidence: Math.round((0.3 + 0.25 * top.sim) * 1000) / 1000 }) : null };
}

/* ------------------------------------------------------------------ */
/* Bound suggestion                                                    */
/* ------------------------------------------------------------------ */

export interface TailRow extends RowMapping {
  /** The hit used for the bound: among ties, the earliest in the current order (conservative). */
  pick: ThemeHit | null;
  /** Index of pick.show in `ordered`, or null if the show is filtered out (e.g. dropped hidden). */
  orderIndex: number | null;
}

export interface BoundSuggestion {
  show: Show;
  hit: ThemeHit;
  orderIndex: number;
  /** Playlist position of the row that set it. */
  rowPosition: number;
  /** Tail rows mapped to this show. */
  support: number;
  /** One row only, below the "confident" threshold: double-check it. */
  weak: boolean;
}

export interface TailInference {
  tail: TailRow[];
  suggestion: BoundSuggestion | null;
  mapped: number;
  unmatched: number;
  /** Mapped to a show that the current filters exclude from the order. */
  excluded: number;
}

export interface InferOptions {
  rows: PlaylistRow[];
  index: ThemeIndex;
  /** orderShows() output: the current sort order. */
  ordered: OrderedShow[];
  direction: 'asc' | 'desc';
  matches?: Iterable<MatchResult>;
  n?: number;
}

/**
 * Map the last `n` rows and suggest the mapped show that is most recent in
 * the current sort order. Not simply the show of the last row: playlist
 * order and watch order disagree whenever songs were added out of order.
 */
export function inferTail({ rows, index, ordered, direction, matches = [], n = TAIL_DEFAULT }: InferOptions): TailInference {
  const exact = exactKeys(matches);
  const pos = new Map(ordered.map((o, i) => [o.show.anilistId, i]));
  const recency = (i: number) => (direction === 'asc' ? i : ordered.length - 1 - i);

  const tail: TailRow[] = rows.slice(-Math.max(1, n)).map((row) => {
    const mapped = mapRow(row, index, exact);
    // A check-me link (unconfirmed) is no evidence for the bound: treat it as unmapped.
    const m: RowMapping = mapped.hits.some((h) => h.rule) ? { row, hits: [], nearest: mapped.hits[0] ?? null } : mapped;
    const inOrder = m.hits.filter((h) => pos.has(h.show.anilistId));
    const pick = inOrder.length
      ? inOrder.reduce((a, b) => (recency(pos.get(b.show.anilistId)!) < recency(pos.get(a.show.anilistId)!) ? b : a))
      : m.hits[0] ?? null;
    return { ...m, pick, orderIndex: pick && pos.has(pick.show.anilistId) ? pos.get(pick.show.anilistId)! : null };
  });

  let best: TailRow | null = null;
  for (const r of tail) {
    if (!r.pick || r.orderIndex === null) continue;
    if (!best || recency(r.orderIndex) > recency(best.orderIndex!) ||
      (r.orderIndex === best.orderIndex && r.pick.confidence > best.pick!.confidence)) best = r;
  }
  const support = best ? tail.filter((r) => r.pick?.show.anilistId === best!.pick!.show.anilistId).length : 0;
  const suggestion: BoundSuggestion | null = best && best.pick && best.orderIndex !== null
    ? { show: best.pick.show, hit: best.pick, orderIndex: best.orderIndex, rowPosition: best.row.position, support, weak: support === 1 && best.pick.confidence < THRESHOLD.auto }
    : null;

  return {
    tail,
    suggestion,
    mapped: tail.filter((r) => r.pick).length,
    unmatched: tail.filter((r) => !r.pick).length,
    excluded: tail.filter((r) => r.pick && r.orderIndex === null).length,
  };
}

/** The chosen track of a match, if any. */
export function chosenTrack(m: MatchResult | undefined): ItunesTrack | undefined {
  return m?.candidates.find((c) => c.track.trackId === m.chosenId)?.track;
}
