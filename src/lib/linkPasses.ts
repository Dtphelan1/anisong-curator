/**
 * Linking passes: the steps the "Link your playlist" step runs, in order.
 *
 * Required passes run by themselves when the step opens; optional ones are
 * listed with their cost and run only when asked. A new pass (e.g. looking
 * unlinked songs up on Apple Music to get their Japanese names) is one more
 * entry in the list handed to the step: it reads items, writes links through
 * the library, and reports progress.
 */
import type { LinkScope, PlaylistItem } from './playlistLibrary';
import { lookupMinutes } from './appleLookup';
import { catalogTarget, linkingState, type PlaylistLibrary } from './playlistStore';

export interface PassProgress {
  done: number;
  total: number;
  /** What it's doing now, e.g. "Linking songs". */
  label: string;
}

export interface PassContext {
  lib: PlaylistLibrary;
  /** The library as the step sees it (live). */
  items: PlaylistItem[];
  /** Items the step is about (a re-sync's new songs), or null for all. */
  focus: ReadonlySet<string> | null;
  /** 'new': link what isn't linked yet; 'unlinked': retry the unlinked too (Relink). */
  scope: LinkScope;
  /** The Apple Music store the playlist came from (Settings › Preferences). */
  country?: string;
  onProgress: (p: PassProgress) => void;
}

export interface LinkPass {
  id: string;
  label: string;
  /** The compact strip's words: before / while running, and once done ("Matched by name ✓"). */
  short: string;
  doneLabel: string;
  /** One line under the label: what it uses, what it costs. */
  detail: string;
  /** Optional passes wait for "Run"; required ones run when the step opens. */
  optional: boolean;
  /** e.g. "about 2 min for 41 songs"; null hides it. */
  estimate?: (ctx: Pick<PassContext, 'items' | 'focus'>) => string | null;
  run: (ctx: PassContext) => Promise<void>;
}

/** Forward the library's linking progress while `work` runs. */
async function withLinkProgress(onProgress: PassContext['onProgress'], work: () => Promise<void>): Promise<void> {
  const forward = () => {
    const p = linkingState.get();
    if (p) onProgress({ done: p.done, total: p.total, label: p.phase === 'themes' ? 'Looking up the openings and endings of your shows' : 'Linking songs' });
  };
  const unsub = linkingState.subscribe(forward);
  forward();
  try { await work(); } finally { unsub(); }
}

/** Name matching against every OP/ED of the AniList list (AnimeThemes). Free: no Apple Music lookups. */
export const themesPass: LinkPass = {
  id: 'themes',
  label: 'Match songs to your shows by name',
  short: 'Matching by name',
  doneLabel: 'Matched by name',
  detail: 'Openings and endings from AnimeThemes · no Apple Music lookups',
  optional: false,
  run: ({ lib, scope, onProgress }) => withLinkProgress(onProgress, () => lib.link({ scope })),
};

/** Also ask MyAnimeList for shows AnimeThemes lacks: one request per such show. */
export const malPass: LinkPass = {
  id: 'mal',
  label: 'Also check MyAnimeList',
  short: 'MyAnimeList',
  doneLabel: 'Checked MyAnimeList',
  detail: 'For shows AnimeThemes doesn’t have · one request per show, and MyAnimeList is sometimes down',
  optional: true,
  run: ({ lib, onProgress }) => withLinkProgress(onProgress, () => lib.link({ scope: 'unlinked', jikan: true })),
};

/** Seconds per AnimeThemes request at its rate budget (80/min), times ~1.5 requests per song. */
const CATALOG_SECONDS_PER_SONG = 1.2;

const catalogTargets = (items: PlaylistItem[], focus: ReadonlySet<string> | null) =>
  items.filter((it) => catalogTarget(it) && (!focus || focus.has(it.id)));

/**
 * Songs aren't only from shows on the watch list: search all of AnimeThemes
 * for what's still unlinked (title, then artist), judged by the same rules.
 * Links to shows not on the list say so.
 */
export const catalogPass: LinkPass = {
  id: 'catalog',
  label: 'Search all of AnimeThemes',
  short: 'Searching AnimeThemes',
  doneLabel: 'Searched AnimeThemes',
  detail: 'For songs from shows that aren’t on your AniList list · 1–2 AnimeThemes requests per song, remembered for next time',
  optional: false,
  estimate: ({ items, focus }) => {
    const n = catalogTargets(items, focus).length;
    if (!n) return null;
    const s = Math.round(n * CATALOG_SECONDS_PER_SONG);
    return `about ${s < 90 ? `${Math.max(s, 5)} s` : `${Math.round(s / 60)} min`} for ${n} song${n === 1 ? '' : 's'}`;
  },
  run: async ({ lib, focus, onProgress }) => {
    await lib.catalogLink({ only: focus, onProgress: (done, total) => onProgress({ done, total, label: 'Searching all of AnimeThemes' }) });
  },
};

const appleTargets = (items: PlaylistItem[], focus: ReadonlySet<string> | null) =>
  catalogTargets(items, focus).filter((it) => !it.storeNames);

/**
 * English titles ("Where Our Blue Is") don't match romaji or Japanese ones
 * ("Ao no Sumika", 青のすみか). Look each unlinked song up on Apple Music, get
 * its name in the Japan store, and match again. Opt-in: it spends the iTunes
 * budget (20 a minute). Songs looked up once aren't asked again.
 */
export const applePass: LinkPass = {
  id: 'apple',
  label: 'Look up English titles on Apple Music',
  short: 'Apple Music lookup',
  doneLabel: 'Looked up on Apple Music',
  detail: 'Gets each unlinked song’s Japanese name from the Japan store and matches again · one Apple Music search per song (20 a minute), remembered',
  optional: true,
  estimate: ({ items, focus }) => {
    const n = appleTargets(items, focus).length;
    return n ? `~${n} song${n === 1 ? '' : 's'} · about ${lookupMinutes(n)} min` : null;
  },
  run: async ({ lib, focus, country, onProgress }) => {
    await lib.appleLookup({ only: focus, country, onProgress: (done, total, label) => onProgress({ done, total, label }) });
  },
};

export const DEFAULT_PASSES: LinkPass[] = [themesPass, catalogPass, applePass, malPass];
