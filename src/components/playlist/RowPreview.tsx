import { useState } from 'react';
import { pickTrack } from '../../lib/appleLookup';
import { lookup, searchSongs } from '../../lib/itunes';
import type { PlaylistItem } from '../../lib/playlistLibrary';
import { toggleSample, usePlayingSample } from '../../lib/sampler';

/** Preview URLs found this session, by item (one iTunes request per song, on demand). */
const found = new Map<string, string | null>();

/** Find a playlist song's preview: by its track id when known, else one search for the same track. */
async function previewOf(it: PlaylistItem, country: string): Promise<string | null> {
  const id = it.trackId ?? it.storeNames?.trackId ?? null;
  const track = id !== null
    ? (await lookup([id], country))[0]
    : pickTrack(it, await searchSongs(`${it.title} ${it.artist}`.trim(), country, 10));
  return track?.previewUrl ?? null;
}

/**
 * ▶ on a row of "Your playlist": hear the song without leaving the app.
 * Nothing is requested until it's pressed; it plays through the shared
 * sampler, so it stops any other preview.
 */
export function RowPreview({ item, country = 'us' }: { item: PlaylistItem; country?: string }) {
  const playing = usePlayingSample();
  const [state, setState] = useState<'idle' | 'loading' | 'none' | 'error'>(() => (found.get(item.id) === null ? 'none' : 'idle'));
  const url = found.get(item.id) ?? null;
  const on = !!url && playing === url;

  async function press() {
    if (url) { toggleSample(url); return; }
    setState('loading');
    try {
      const u = await previewOf(item, country);
      found.set(item.id, u);
      setState(u ? 'idle' : 'none');
      if (u) toggleSample(u);
    } catch {
      setState('error');
    }
  }

  if (state === 'none') return <span className="muted small">No preview on Apple Music</span>;
  return (
    <button className="btn-line" onClick={() => void press()} disabled={state === 'loading'} aria-pressed={on}
      title="Play the Apple Music preview (one lookup the first time)">
      {state === 'loading' ? 'Finding…' : on ? '■ Stop' : state === 'error' ? '▶ Try again' : '▶ Preview'}
    </button>
  );
}
