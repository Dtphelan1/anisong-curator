import type { RefObject } from 'react';
import type { Show, Theme } from '../../types';
import type { AlignEntry, AlignStatus, Evidence } from '../../lib/alignModel';
import type { LinkHit, PlaylistItem } from '../../lib/playlistLibrary';
import { slugLabel } from '../../lib/usePlaylistLibrary';
import { animeThemesUrl } from '../../lib/themes';
import { CardHead, mmss, ShowCover } from '../triage/common';
import { CompareCard, CompareText } from '../triage/Compare';
import { DecideButton, DecisionBar } from '../triage/Layout';
import { Player } from '../triage/Player';
import { ThemePicker, type ThemeEntry } from '../playlist/ThemePicker';

interface Props {
  entry: AlignEntry;
  item: PlaylistItem;
  status: AlignStatus;
  /** The show it's linked or guessed to, when it's on the AniList list. */
  show?: Show;
  showName: string | null;
  theme?: Theme;
  evidence: Evidence[];
  allThemes: ThemeEntry[];
  picking: boolean;
  onPicking: () => void;
  onLink: (hit?: LinkHit) => void;
  onReject: () => void;
  onLater: () => void;
  onUndo: () => void;
  audioRef: RefObject<HTMLAudioElement>;
  preview: { url: string | null; state: 'idle' | 'loading' | 'none' | 'ready' | 'error' };
  onLoadPreview: () => void;
  autoplay: boolean;
  onAutoplay: (on: boolean) => void;
}

/** One playlist song: your playlist's copy next to the OP/ED it's linked or guessed to, the evidence, a preview, and the decision. */
export function AlignCard(p: Props) {
  const { entry: e, item: it, theme, show } = p;
  const hit = e.hit;
  const off = hit?.offList;
  const pct = e.confidence !== null ? ` · ${Math.round(e.confidence * 100)}%` : '';
  const rejectLabel = e.kind === 'unlinked' ? 'Leave unlinked' : 'Not it';
  /** Your own call this session, with Undo next to it. */
  const note = p.status === 'linked' ? 'Linked' : p.status === 'later' ? 'Later' : p.status === 'rejected' ? (e.kind === 'unlinked' ? 'Left unlinked' : 'Not it') : null;
  const pill = p.status === 'linked' ? <span className="pill tone-ok">Linked</span>
    : p.status === 'rejected' ? <span className="pill tone-neutral">{rejectLabel}</span>
    : p.status === 'resolved' ? <span className="pill tone-neutral">Linked meanwhile</span>
    : e.kind === 'guess' ? <span className="pill tone-warn">Guess{pct}</span>
    : e.kind === 'weak' ? <span className="pill tone-have">Weak link{pct}</span>
    : <span className="pill tone-wait">Not linked</span>;

  const songTitle = theme?.songTitle ?? off?.song ?? null;
  const artists = theme ? [...theme.artists] : off?.artists ?? [];
  const where = off ? (off.planned ? 'Planning on your list' : 'Not on your AniList list') : null;
  const right = hit ? (
    <CompareText eyebrow={e.kind === 'guess' ? 'Best guess' : 'Linked to'} title={songTitle ?? 'Unknown title'} native={theme?.songTitleNative}
      artist={artists.join(', ') || <span className="muted">Artist unknown</span>}
      meta={[p.showName, slugLabel(hit.slug), theme?.episodes ? `eps ${theme.episodes}` : null, where].filter(Boolean).join(' · ')} />
  ) : (
    <CompareText eyebrow="No guess" title={<span className="muted">Nothing close on your list</span>} artist={<span className="muted">Pick the song below, or leave it unlinked.</span>} />
  );

  const watchUrl = !hit ? null
    : theme ? animeThemesUrl(theme, p.showName ?? '')
    : `https://animethemes.moe/search?q=${encodeURIComponent(songTitle ?? it.title)}`;
  const ytQuery = [it.title, it.artist, p.showName, hit?.slug].filter(Boolean).join(' ');
  const ytUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(ytQuery)}`;
  const kind = hit?.slug?.startsWith('ED') ? 'ED' : hit?.slug?.startsWith('OP') ? 'OP' : 'song';

  return (
    <>
      <CardHead
        cover={<ShowCover show={show ?? { anilistId: hit?.anilistId ?? 0, coverImage: null }} size="lg" />}
        over={hit ? <>{p.showName ?? 'A show'}{where && <span className="muted"> · {where}</span>}</> : `Your playlist · #${it.position + 1}`}
        heading={hit ? slugLabel(hit.slug) || 'Song' : it.title}
        pill={pill} />
      <CompareCard tone={p.status === 'linked' ? 'ok' : e.kind === 'unlinked' ? 'wait' : 'warn'} label="Playlist song and its OP/ED"
        left={<CompareText eyebrow={`From your playlist · #${it.position + 1}`} title={it.title} artist={it.artist || <span className="muted">Artist unknown</span>}
          meta={[it.album, mmss(it.durationMs)].filter(Boolean).join(' · ')} />}
        right={right} reasons={p.evidence} />
      <Player audioRef={p.audioRef} url={p.preview.url} autoplay={p.autoplay} onAutoplay={p.onAutoplay} onLoad={p.onLoadPreview}
        emptyText={p.preview.state === 'loading' ? 'Finding the preview…' : p.preview.state === 'none' ? 'No preview on Apple Music'
          : p.preview.state === 'error' ? 'Couldn’t load the preview · ▶ to retry' : 'Your playlist’s song · ▶ to hear it'} />

      <DecisionBar>
        <DecideButton className="btn-big btn-primary" pressed={p.status === 'linked'} disabled={!hit} onClick={() => p.onLink()} keyHint="1"
          title={hit ? 'Link this song to that OP/ED' : 'Nothing to link to: pick the song (C)'}>
          Link
        </DecideButton>
        <DecideButton className="btn-big btn-line" pressed={p.status === 'rejected'} onClick={p.onReject} keyHint="2"
          title={e.kind === 'unlinked' ? 'Leave it unlinked (fine for songs that aren’t an OP/ED)' : 'Not this OP/ED: leave the song unlinked'}>
          {rejectLabel}
        </DecideButton>
        <span className="decide-sep narrow-hide" aria-hidden="true" />
        <DecideButton className="btn-quiet" pressed={p.status === 'later'} onClick={p.onLater} keyHint="3">Later</DecideButton>
        <DecideButton className="btn-quiet narrow-hide" pressed={p.picking} onClick={p.onPicking} keyHint="C">Pick another…</DecideButton>
        {note && <span className="decided muted narrow-hide">{note} · <button className="link" onClick={p.onUndo}>Undo</button></span>}
      </DecisionBar>

      <section className="notit" aria-label="Check or change the link">
        <div className="notit-line">
          <button className="notit-toggle" onClick={p.onPicking} aria-expanded={p.picking} title="Pick another song (C)">
            <span className="caret" aria-hidden="true">{p.picking ? '▾' : '▸'}</span> Pick another song <kbd>C</kbd>
          </button>
          {watchUrl && (
            <a className="btn-chip" href={watchUrl} target="_blank" rel="noopener noreferrer"
              title={theme?.animeSlug ? `Watch the ${kind} on AnimeThemes` : `Search AnimeThemes for ${songTitle ?? it.title}`}>
              Watch the {kind} ↗
            </a>
          )}
          <a className="btn-chip" href={ytUrl} target="_blank" rel="noopener noreferrer" title={`Search YouTube for: ${ytQuery}`}>YouTube ↗</a>
        </div>
        {p.picking && (
          <ThemePicker allThemes={p.allThemes} focusShow={hit?.anilistId ?? null} autoFocus title="Pick the song it is" onPick={(h) => p.onLink(h)} />
        )}
      </section>
    </>
  );
}
