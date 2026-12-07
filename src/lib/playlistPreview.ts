/**
 * A playlist song's Apple Music preview, found on demand: by its track id
 * when the app knows it, else one search for the same track. One iTunes
 * request per song per session, through the shared limiter and throttle.
 */
import { pickTrack } from './appleLookup';
import { lookup, searchSongs } from './itunes';
import type { PlaylistItem } from './playlistLibrary';

/** Preview URLs found this session, by item id (null: none on Apple Music). */
const found = new Map<string, string | null>();

export const knownPreview = (id: string): string | null | undefined => found.get(id);

export async function previewOf(it: Pick<PlaylistItem, 'id' | 'title' | 'artist' | 'durationMs' | 'trackId' | 'storeNames'>, country: string): Promise<string | null> {
  if (found.has(it.id)) return found.get(it.id)!;
  const id = it.trackId ?? it.storeNames?.trackId ?? null;
  const track = id !== null
    ? (await lookup([id], country))[0]
    : pickTrack(it, await searchSongs(`${it.title} ${it.artist}`.trim(), country, 10));
  const url = track?.previewUrl ?? null;
  found.set(it.id, url);
  return url;
}
