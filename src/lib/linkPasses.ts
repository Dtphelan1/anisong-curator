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
import { linkingState, type PlaylistLibrary } from './playlistStore';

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
  onProgress: (p: PassProgress) => void;
}

export interface LinkPass {
  id: string;
  label: string;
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
  detail: 'Openings and endings from AnimeThemes · no Apple Music lookups',
  optional: false,
  run: ({ lib, scope, onProgress }) => withLinkProgress(onProgress, () => lib.link({ scope })),
};

/** Also ask MyAnimeList for shows AnimeThemes lacks: one request per such show. */
export const malPass: LinkPass = {
  id: 'mal',
  label: 'Also check MyAnimeList',
  detail: 'For shows AnimeThemes doesn’t have · one request per show, and MyAnimeList is sometimes down',
  optional: true,
  run: ({ lib, onProgress }) => withLinkProgress(onProgress, () => lib.link({ scope: 'unlinked', jikan: true })),
};

export const DEFAULT_PASSES: LinkPass[] = [themesPass, malPass];
