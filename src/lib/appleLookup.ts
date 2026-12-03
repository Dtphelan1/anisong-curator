/**
 * The Apple Music lookup pass: a playlist song's names in the Japan store.
 *
 * A playlist exported from a US library names some songs in English ("Where
 * Our Blue Is"), while AnimeThemes knows them in romaji or Japanese
 * ("Ao no Sumika", 青のすみか), so no title comparison links them. Apple's
 * catalog is the translator: track ids are the same in every store, so the
 * song is searched in the playlist's own store (exact names: it's the very
 * track), then the id is looked up in the Japan store, whose names are the
 * native ones. Those names are kept on the item and tried when its own
 * names link nothing.
 *
 * Cost: one search per song at the iTunes budget (20 a minute, shared with
 * matching), plus one lookup per 100 found tracks.
 */
import { coreTitle, dice, normalize, splitArtists, trackFlags } from './matcher';
import { lookup as itunesLookup, searchSongs, ThrottledError, waitForThrottle, type ItunesTrack } from './itunes';
import type { PlaylistItem, StoreNames } from './playlistLibrary';

/** How alike a search result must be to be this playlist song: title, artist, and length (ms). */
export const SAME_TRACK = { title: 0.9, artist: 0.6, durationMs: 3000 };

/** iTunes requests per minute (the shared budget). */
export const APPLE_PER_MINUTE = 20;

type Song = Pick<PlaylistItem, 'title' | 'artist' | 'durationMs'>;

function artistSim(a: string, b: string): number {
  const na = normalize(a), nb = normalize(b);
  if (!na || !nb) return 0;
  if (na === nb || na.includes(nb) || nb.includes(na)) return 1;
  let best = dice(na, nb);
  for (const x of splitArtists(a)) for (const y of splitArtists(b)) best = Math.max(best, dice(normalize(x), normalize(y)));
  return best;
}

/** Version markers in a track name ("(Instrumental)", "TV size", "Remix"…), as a comparable key. */
const versionOf = (name: string) => trackFlags({ trackName: name, collectionName: '' }).sort().join(',');

/** The search result that is this playlist song (same title, version, artist and length), or null. */
export function pickTrack(song: Song, results: ItunesTrack[]): ItunesTrack | null {
  const title = coreTitle(song.title);
  const version = versionOf(song.title);
  let best: { t: ItunesTrack; score: number } | null = null;
  for (const t of results) {
    // coreTitle drops "(Instrumental)" and the like: the version has to match on its own.
    if (versionOf(t.trackName) !== version) continue;
    const ts = dice(title, coreTitle(t.trackName));
    const as = artistSim(song.artist, t.artistName);
    const sameLength = song.durationMs === null || !t.trackTimeMillis || Math.abs(song.durationMs - t.trackTimeMillis) <= SAME_TRACK.durationMs;
    if (ts < SAME_TRACK.title || as < SAME_TRACK.artist || !sameLength) continue;
    const score = ts + as + (song.durationMs !== null && t.trackTimeMillis ? 0.5 : 0);
    if (!best || score > best.score) best = { t, score };
  }
  return best?.t ?? null;
}

/** The Japan-store names, when they say something the playlist's names don't. */
export function japanNames(song: Song, jp: ItunesTrack | undefined): StoreNames['jp'] {
  if (!jp) return null;
  const sameTitle = normalize(coreTitle(jp.trackName)) === normalize(coreTitle(song.title));
  const sameArtist = normalize(jp.artistName) === normalize(song.artist);
  return sameTitle && sameArtist ? null : { title: jp.trackName, artist: jp.artistName };
}

export interface AppleLookupDeps {
  search?: typeof searchSongs;
  lookup?: typeof itunesLookup;
  now?: () => number;
  onProgress?: (done: number, total: number) => void;
  /** Wait out Apple's pause before retrying (the shared iTunes throttle). Injected for tests. */
  waitForPause?: () => Promise<void>;
}

/** Tries per request when Apple pauses us ("slowing requests"): a pause is not "not found". */
const THROTTLED_TRIES = 3;

/** Run `request`, waiting out Apple's pause and retrying when it's throttled. Other errors propagate. */
async function patiently<T>(request: () => Promise<T>, waitForPause: () => Promise<void>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await request();
    } catch (err) {
      if (!(err instanceof ThrottledError) || attempt >= THROTTLED_TRIES) throw err;
      await waitForPause();
    }
  }
}

/**
 * Look songs up: one search each in `country` (the store the playlist came
 * from), then the found ids in the Japan store. Songs whose search failed
 * are left out of the result, so a later run retries them; songs not found,
 * or found with the same names, are recorded with `jp: null`.
 */
export async function lookUpStoreNames(
  items: PlaylistItem[],
  country: string,
  { search = searchSongs, lookup = itunesLookup, now = Date.now, onProgress, waitForPause = () => waitForThrottle() }: AppleLookupDeps = {},
): Promise<Map<string, StoreNames>> {
  const out = new Map<string, StoreNames>();
  const found: { it: PlaylistItem; trackId: number }[] = [];
  const total = items.length + 1;
  onProgress?.(0, total);
  for (const [i, it] of items.entries()) {
    try {
      const t = pickTrack(it, await patiently(() => search(`${it.title} ${it.artist}`.trim(), country, 10), waitForPause));
      if (t) found.push({ it, trackId: t.trackId });
      else out.set(it.id, { at: now(), trackId: null, jp: null });
    } catch {
      // A network error, or still throttled after waiting: leave it
      // unrecorded (not "not found"), so the next run retries it.
    }
    onProgress?.(i + 1, total);
  }
  if (found.length) {
    try {
      const jp = new Map((await patiently(() => lookup(found.map((f) => f.trackId), 'jp'), waitForPause)).map((t) => [t.trackId, t]));
      for (const { it, trackId } of found) out.set(it.id, { at: now(), trackId, jp: japanNames(it, jp.get(trackId)) });
    } catch {
      // Leave the found songs unrecorded: the next run repeats them.
    }
  }
  onProgress?.(total, total);
  return out;
}

/** Minutes the lookup takes for `n` songs at the shared iTunes budget. */
export function lookupMinutes(n: number): number {
  return Math.max(1, Math.ceil((n + Math.ceil(n / 100)) / APPLE_PER_MINUTE));
}
