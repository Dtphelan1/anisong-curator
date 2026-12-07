/**
 * The playlist alignment view's model: which playlist songs need a call, how
 * the queue filters, groups and orders them, what each one's status is, and
 * the evidence chips on its card. Pure; the view applies decisions through
 * the library (setLink / restoreLink).
 */
import type { Theme, ThemeLookup } from '../types';
import { attentionItems } from './linkReview';
import { coreTitle, dice, normalize } from './matcher';
import { themeKey } from './matching';
import { isManual, type ItemLink, type LinkHit, type PlaylistItem } from './playlistLibrary';
import { hasJapanese } from './romaji';
import { aliasArtistSim, artistAgreement, artistKeys, swappedArtistKeys, type ArtistKeys } from './tailInference';

/**
 * guess: unlinked, with a guess the linker didn't accept.
 * weak: linked by name below the trusted level.
 * unlinked: no link and no guess (often fine: not an OP/ED, or not on the list).
 */
export type AlignKind = 'guess' | 'weak' | 'unlinked';

export interface AlignEntry {
  id: string;
  kind: AlignKind;
  /** What Link (1) links it to; null for an unlinked song without a guess. */
  hit: LinkHit | null;
  confidence: number | null;
  /** The song's link when it entered the queue, for undo and the card. */
  link: ItemLink | null;
  /** Playlist position when it entered the queue (order key). */
  position: number;
}

/** What happened to an entry in this session (or since: a pass may link it meanwhile). */
export type AlignStatus = 'open' | 'later' | 'linked' | 'rejected' | 'resolved';

export type AlignFilter = 'needs' | 'guess' | 'weak' | 'offlist' | 'unlinked' | 'done';

export const ALIGN_FILTERS: { id: AlignFilter; label: string; tone?: string }[] = [
  { id: 'needs', label: 'Needs your call' },
  { id: 'guess', label: 'Guesses' },
  { id: 'weak', label: 'Weak links', tone: 'tone-have' },
  { id: 'offlist', label: 'Off-list' },
  { id: 'unlinked', label: 'Unlinked' },
  { id: 'done', label: 'Done' },
];

/** Songs the step is about: the attention list (guesses, weak links) and the unlinked without a guess. `only` limits it (a re-sync's new songs). */
export function alignCandidates(items: PlaylistItem[], only: ReadonlySet<string> | null = null): AlignEntry[] {
  const out: AlignEntry[] = attentionItems(items, only).map((a) => ({
    id: a.item.id, kind: a.kind, hit: a.hit, confidence: a.confidence, link: a.item.link, position: a.item.position,
  }));
  const taken = new Set(out.map((e) => e.id));
  for (const it of items) {
    if (taken.has(it.id) || (only && !only.has(it.id))) continue;
    const l = it.link;
    if (l && l.state === 'unlinked' && !l.nearest && !isManual(l)) {
      out.push({ id: it.id, kind: 'unlinked', hit: null, confidence: null, link: l, position: it.position });
    }
  }
  return out;
}

/** Entries seen so far, by id: the first sighting is kept, so a decision doesn't reshuffle or relabel the queue. */
export function mergeSeen(seen: ReadonlyMap<string, AlignEntry>, fresh: AlignEntry[]): Map<string, AlignEntry> {
  const out = new Map(seen);
  for (const e of fresh) if (!out.has(e.id)) out.set(e.id, e);
  return out;
}

export type AlignDecision = 'linked' | 'rejected' | 'later';

/**
 * linked / rejected / later: what you decided this session.
 * resolved: no longer needs a call (a pass linked it, or it was decided elsewhere).
 */
export function entryStatus(e: AlignEntry, decided: ReadonlyMap<string, AlignDecision>, live: ReadonlyMap<string, AlignEntry>): AlignStatus {
  const d = decided.get(e.id);
  if (d === 'linked' || d === 'rejected') return d;
  if (!live.has(e.id)) return 'resolved';
  return d === 'later' ? 'later' : 'open';
}

export const isOffList = (e: AlignEntry) => !!e.hit?.offList;
/** Open or left for later: still needs a call. */
export const isPending = (s: AlignStatus) => s === 'open' || s === 'later';

export function inFilter(e: AlignEntry, status: AlignStatus, f: AlignFilter): boolean {
  switch (f) {
    case 'needs': return (e.kind === 'guess' || e.kind === 'weak') && isPending(status);
    case 'guess': return e.kind === 'guess';
    case 'weak': return e.kind === 'weak';
    case 'offlist': return isOffList(e);
    case 'unlinked': return e.kind === 'unlinked';
    case 'done': return !isPending(status);
  }
}

export function alignCounts(entries: AlignEntry[], statusOf: (e: AlignEntry) => AlignStatus): Record<AlignFilter, number> {
  const n: Record<AlignFilter, number> = { needs: 0, guess: 0, weak: 0, offlist: 0, unlinked: 0, done: 0 };
  for (const e of entries) for (const f of ALIGN_FILTERS) if (inFilter(e, statusOf(e), f.id)) n[f.id]++;
  return n;
}

/** The group an entry sits in when grouped by show: the show it would link to, or "No guess". */
export type GroupOf = (e: AlignEntry) => string;
export const NO_GUESS = 'No guess';

/**
 * The queue order: playlist order, or by show (groups ordered by their first
 * song in the playlist, "No guess" last). Computed when the view changes and
 * then frozen, like the review's queue; songs arriving later are appended.
 */
export function alignOrder(entries: AlignEntry[], { group, groupOf }: { group: boolean; groupOf: GroupOf }): string[] {
  const byPos = [...entries].sort((a, b) => a.position - b.position);
  if (!group) return byPos.map((e) => e.id);
  const first = new Map<string, number>();
  for (const e of byPos) { const g = groupOf(e); if (!first.has(g)) first.set(g, e.position); }
  const rank = (g: string) => (g === NO_GUESS ? Infinity : first.get(g)!);
  return byPos.sort((a, b) => rank(groupOf(a)) - rank(groupOf(b)) || groupOf(a).localeCompare(groupOf(b)) || a.position - b.position).map((e) => e.id);
}

/** Keep the frozen order, drop what left the filter unless it's the current one, and append newcomers in order. */
export function liveAlignOrder(frozen: string[], current: string | null, visible: Set<string>, newcomers: string[]): string[] {
  const kept = frozen.filter((id) => visible.has(id) || id === current);
  const have = new Set(kept);
  return [...kept, ...newcomers.filter((id) => !have.has(id) && visible.has(id))];
}

export type AlignRow =
  | { kind: 'group'; title: string; done: number; total: number }
  | { kind: 'entry'; id: string };

/** Rows for the queue: group heads (with decided / total) before each show's songs when grouped. */
export function alignRows(order: string[], byId: ReadonlyMap<string, AlignEntry>, group: boolean, groupOf: GroupOf, isDone: (id: string) => boolean): AlignRow[] {
  if (!group) return order.map((id) => ({ kind: 'entry', id }));
  const rows: AlignRow[] = [];
  let last: string | null = null;
  for (let i = 0; i < order.length; i++) {
    const e = byId.get(order[i]!);
    if (!e) continue;
    const g = groupOf(e);
    if (g !== last) {
      const members = order.slice(i).filter((id) => { const x = byId.get(id); return !!x && groupOf(x) === g; });
      rows.push({ kind: 'group', title: g, done: members.filter(isDone).length, total: members.length });
      last = g;
    }
    rows.push({ kind: 'entry', id: e.id });
  }
  return rows;
}

/** The next open entry after `current` in the order (wrapping), else null. */
export function nextOpenId(order: string[], current: string | null, isOpen: (id: string) => boolean): string | null {
  const i = current ? order.indexOf(current) : -1;
  for (let k = 1; k <= order.length; k++) {
    const id = order[(i + k + order.length) % order.length]!;
    if (id !== current && isOpen(id)) return id;
  }
  return null;
}

/** The OP/ED a hit points to, from the cached lookups (on-list shows). Off-list hits carry their own labels. */
export function themeOfHit(hit: LinkHit | null, lookups: ReadonlyMap<number, ThemeLookup>): Theme | undefined {
  if (!hit || hit.anilistId === null) return undefined;
  const themes = lookups.get(hit.anilistId)?.themes ?? [];
  return themes.find((t) => themeKey(t) === hit.themeKey) ?? (hit.slug ? themes.find((t) => t.slug === hit.slug) : undefined);
}

/** One chip of evidence on the card. */
export interface Evidence { label: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' | 'have'; title?: string }

const CV = /[(（]\s*cv\s*[.:：]?/i;
const keysOf = (names: string[]): ArtistKeys => ({ keys: artistKeys(names), swapped: swappedArtistKeys(names) });

/**
 * Why a song was linked (or guessed) the way it was, recomputed from the
 * names: title agreement (directly, via its Japan-store name, or read from
 * Japanese script), how the artists compare, and where the show stands.
 */
export function alignEvidence(it: Pick<PlaylistItem, 'title' | 'artist' | 'storeNames'>, e: AlignEntry, theme: Pick<Theme, 'songTitle' | 'songTitleNative' | 'artists' | 'artistsNative'> | undefined): Evidence[] {
  const out: Evidence[] = [];
  if (!e.hit) return out;
  const off = e.hit.offList;
  const titles = [theme?.songTitle, theme?.songTitleNative, off?.song].filter((x): x is string => !!x);
  const themeArtists = theme ? [...theme.artists, ...theme.artistsNative] : off?.artists ?? [];

  // Title: directly, or through the song's name in the Japan store.
  const sim = (a: string) => Math.max(0, ...titles.map((t) => dice(coreTitle(t), coreTitle(a))));
  const direct = sim(it.title);
  const jp = it.storeNames?.jp ?? null;
  const viaJp = jp ? sim(jp.title) : 0;
  if (jp && viaJp > direct && viaJp >= 0.75) {
    out.push({ label: `Found via Apple Music: ${jp.title}`, tone: 'ok', title: `In the Japan store this song is "${jp.title}" by ${jp.artist}` });
  } else if (direct >= 0.95) out.push({ label: 'Title matches', tone: 'ok' });
  else if (hasJapanese(it.title) && !theme?.songTitleNative) {
    out.push({ label: 'Read from Japanese', tone: 'neutral', title: 'Your playlist has the Japanese title; AnimeThemes only has the romaji, so the title was compared by its reading' });
  } else if (direct >= 0.6) out.push({ label: `Similar title · ${Math.round(direct * 100)}%`, tone: 'warn' });
  else if (titles.length) out.push({ label: 'Title differs', tone: 'bad' });

  // Artist: same name, same artist credited differently, or someone else.
  if (!themeArtists.length) {
    out.push({ label: 'No artist on record', tone: 'warn', title: 'AnimeThemes lists no artist for this song: only the title could be compared' });
  } else {
    const mine = keysOf([it.artist, ...(jp ? [jp.artist] : [])]);
    const theirs = keysOf(themeArtists);
    const plain = Math.max(0, ...themeArtists.map((a) => dice(normalize(a), normalize(it.artist))));
    const folded = aliasArtistSim(mine.keys, theirs.keys);
    const agreed = artistAgreement(mine, theirs);
    const shown = themeArtists.join(', ');
    if (plain >= 0.97) out.push({ label: 'Artist matches', tone: 'ok' });
    else if (folded >= 0.9 && (CV.test(it.artist) || themeArtists.some((a) => CV.test(a)))) {
      out.push({ label: 'Artist credited via the voice actor', tone: 'ok', title: `"${it.artist}" and "${shown}": a character credit with its voice actor (CV)` });
    } else if (folded >= 0.9) out.push({ label: 'Artist spelled differently', tone: 'ok', title: `"${it.artist}" and "${shown}": the same name, romanized differently` });
    else if (agreed >= 0.9) out.push({ label: 'Artist name order swapped', tone: 'ok', title: `"${it.artist}" and "${shown}": family name first in one, last in the other` });
    else out.push({ label: 'Different artist credited', tone: 'warn', title: `Your playlist says "${it.artist}"; AnimeThemes credits ${shown}` });
  }

  // Where the show stands.
  if (off?.planned) out.push({ label: 'On your list as Planning', tone: 'neutral' });
  else if (off) out.push({ label: 'Not on your AniList list', tone: 'neutral', title: 'Found by searching all of AnimeThemes' });
  else if (e.link?.state === 'linked' && e.link.via === 'catalog') out.push({ label: 'Found by searching all of AnimeThemes', tone: 'neutral' });
  return out;
}
