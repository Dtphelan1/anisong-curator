import { useState } from 'react';
import type { PlaylistItem } from '../../lib/playlistLibrary';
import { knownPreview, previewOf } from '../../lib/playlistPreview';
import { toggleSample, usePlayingSample } from '../../lib/sampler';

/**
 * ▶ on a row of "Your playlist": hear the song without leaving the app.
 * Nothing is requested until it's pressed; it plays through the shared
 * sampler, so it stops any other preview.
 */
export function RowPreview({ item, country = 'us' }: { item: PlaylistItem; country?: string }) {
  const playing = usePlayingSample();
  const [state, setState] = useState<'idle' | 'loading' | 'none' | 'error'>(() => (knownPreview(item.id) === null ? 'none' : 'idle'));
  const url = knownPreview(item.id) ?? null;
  const on = !!url && playing === url;

  async function press() {
    if (url) { toggleSample(url); return; }
    setState('loading');
    try {
      const u = await previewOf(item, country);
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
