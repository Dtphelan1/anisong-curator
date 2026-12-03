import { useEffect, useMemo, useRef, useState } from 'react';
import type { Show } from '../../types';
import { DEFAULT_PASSES, type LinkPass, type PassProgress } from '../../lib/linkPasses';
import { attentionItems, linkSummary, type AttentionItem } from '../../lib/linkReview';
import type { LinkHit, LinkScope } from '../../lib/playlistLibrary';
import { hitLabel, usePlaylistLibrary, useThemeLookups } from '../../lib/usePlaylistLibrary';
import { isTyping } from '../review/common';
import { ThemePicker, themeEntries } from './ThemePicker';
import './playlist.css';

interface Props {
  /** setup: first-time setup's "Link your playlist"; settings: after a re-sync, or Relink. */
  variant: 'setup' | 'settings';
  /** The AniList list: linking needs it, and it names the shows. */
  shows: Show[];
  /** Only these songs (a re-sync's new ones); null or absent: the whole playlist. */
  focus?: string[] | null;
  /** 'new' links what isn't linked yet; 'unlinked' retries the unlinked too (Relink). */
  scope?: LinkScope;
  /** Passes to run, in order. Required ones start by themselves; optional ones wait for Run. */
  passes?: LinkPass[];
  /** The Apple Music store the playlist came from, for the Apple Music lookup. */
  country?: string;
  onDone: () => void;
  /** Setup only: "Skip for now". */
  onSkip?: () => void;
}

type PassState = { status: 'idle' | 'running' | 'done' | 'error'; progress: PassProgress | null; error?: string };

/**
 * "Link your playlist": run the linking passes with their progress, then go
 * through the songs that need a call (a nearest guess, or a weak name match)
 * one key at a time. Everything else stays as linked or unlinked; unlinked is
 * fine for songs from shows that aren't on the AniList list.
 */
export function PlaylistLinkStep({ variant, shows, focus = null, scope = 'new', passes = DEFAULT_PASSES, country, onDone, onSkip }: Props) {
  const { items, lib } = usePlaylistLibrary();
  const lookups = useThemeLookups();
  const showsById = useMemo(() => new Map(shows.map((s) => [s.anilistId, s])), [shows]);
  const allThemes = useMemo(() => themeEntries(shows, lookups), [shows, lookups]);
  const focusSet = useMemo(() => (focus ? new Set(focus) : null), [focus]);
  const [state, setState] = useState<Record<string, PassState>>(() => Object.fromEntries(passes.map((p) => [p.id, { status: 'idle', progress: null }])));
  const [decided, setDecided] = useState({ linked: 0, rejected: 0 });
  const [curId, setCurId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const attention = useMemo(() => attentionItems(items, focusSet), [items, focusSet]);
  const summary = useMemo(() => linkSummary(items, focusSet), [items, focusSet]);
  const curIndex = Math.max(0, attention.findIndex((a) => a.item.id === curId));
  const current: AttentionItem | undefined = attention[curIndex];
  const running = passes.some((p) => state[p.id]?.status === 'running');

  async function runPass(p: LinkPass) {
    setState((s) => ({ ...s, [p.id]: { status: 'running', progress: null } }));
    try {
      await p.run({
        lib, items: itemsRef.current, focus: focusSet, scope, country,
        onProgress: (progress) => setState((s) => ({ ...s, [p.id]: { status: 'running', progress } })),
      });
      setState((s) => ({ ...s, [p.id]: { status: 'done', progress: null } }));
    } catch (e) {
      setState((s) => ({ ...s, [p.id]: { status: 'error', progress: null, error: (e as Error).message } }));
    }
  }

  // Required passes run once, in order, when the step opens.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !shows.length) return;
    started.current = true;
    void (async () => { for (const p of passes.filter((x) => !x.optional)) await runPass(p); })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shows.length]);

  const move = (d: number) => {
    if (!attention.length) return;
    const next = attention[Math.min(attention.length - 1, Math.max(0, curIndex + d))];
    if (next) { setCurId(next.item.id); setPicking(false); }
  };
  /** After a decision the item leaves the list; stay on the same position. */
  const afterDecision = () => {
    const next = attention[curIndex + 1] ?? attention[curIndex - 1];
    setCurId(next ? next.item.id : null);
    setPicking(false);
  };
  const accept = (a: AttentionItem, hit: LinkHit = a.hit) => {
    afterDecision();
    setDecided((d) => ({ ...d, linked: d.linked + 1 }));
    void lib.setLink(a.item.id, hit);
  };
  const reject = (a: AttentionItem) => {
    afterDecision();
    setDecided((d) => ({ ...d, rejected: d.rejected + 1 }));
    void lib.setLink(a.item.id, null);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown') { e.preventDefault(); move(1); }
      else if (e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      else if (e.key === '1' && current) { e.preventDefault(); accept(current); }
      else if (e.key === '2' && current) { e.preventDefault(); reject(current); }
      else if ((e.key === 'c' || e.key === 'C') && current) { e.preventDefault(); setPicking((v) => !v); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const scopeLabel = focusSet ? `the ${summary.total} new song${summary.total === 1 ? '' : 's'}` : `${summary.total} songs`;

  return (
    <div className="pl-linkstep">
      <ol className="pl-passes" aria-label="Linking passes">
        {passes.map((p) => {
          const st = state[p.id] ?? { status: 'idle', progress: null };
          const est = p.optional && st.status === 'idle' ? p.estimate?.({ items, focus: focusSet }) : null;
          const pct = st.progress && st.progress.total ? Math.round((st.progress.done / st.progress.total) * 100) : 0;
          return (
            <li key={p.id} className={`pl-pass is-${st.status}`}>
              <span className="pl-pass-mark" aria-hidden="true">{st.status === 'done' ? '✓' : st.status === 'running' ? '…' : st.status === 'error' ? '!' : p.optional ? '+' : '·'}</span>
              <div className="pl-pass-body">
                <div className="pl-pass-head">
                  <b>{p.label}</b>
                  {p.optional && st.status !== 'running' && (
                    <button className="btn-line btn-sm" disabled={running || !shows.length} onClick={() => void runPass(p)}>
                      {st.status === 'done' ? 'Run again' : 'Run'}{est ? ` · ${est}` : ''}
                    </button>
                  )}
                </div>
                <span className="muted small">{st.status === 'error' ? <span className="bad">{st.error}</span> : st.status === 'running' && st.progress ? st.progress.label : p.detail}</span>
                {st.status === 'running' && (
                  <div className="pl-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${pct}%` }} /></div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {!shows.length && <p className="warn small">Load your AniList list first: linking matches songs to the shows on it.</p>}

      <p className="pl-first" role="status">
        <b>{summary.linked}</b> of {scopeLabel} linked to <b>{summary.shows}</b> show{summary.shows === 1 ? '' : 's'}
        {summary.unlinked > 0 && <> · {summary.unlinked} unlinked</>}
        {summary.pending > 0 && <span className="muted"> · {summary.pending} still to go</span>}
        {(decided.linked > 0 || decided.rejected > 0) && <span className="muted"> · you linked {decided.linked}, turned down {decided.rejected}</span>}
      </p>

      <section className="pl-attention" aria-label="Songs that need your call">
        <div className="pl-attention-head">
          <span className="eyebrow">Needs your call · {attention.length}</span>
          {attention.length > 0 && <span className="muted small">J/K move · <kbd>1</kbd> link · <kbd>2</kbd> not it · <kbd>C</kbd> pick another</span>}
        </div>
        {attention.length === 0 ? (
          <p className="muted small">{running ? 'Songs show up here as they’re linked.' : 'Nothing needs your call.'}</p>
        ) : (
          <ul className="pl-attn-list">
            {attention.map((a, i) => {
              const on = i === curIndex;
              return (
                <li key={a.item.id} className={`pl-attn${on ? ' is-current' : ''}`} onClick={() => { if (!on) { setCurId(a.item.id); setPicking(false); } }}>
                  <div className="pl-attn-row">
                    <span className="pl-name"><b>{a.item.title}</b> <span className="muted">· {a.item.artist}</span></span>
                    <span className="pl-attn-guess" title={hitLabel(a.hit, showsById)}>
                      <span className={`pill ${a.kind === 'weak' ? 'tone-have' : 'tone-neutral'}`}>{a.kind === 'weak' ? 'weak link' : 'guess'} · {Math.round(a.confidence * 100)}%</span>
                      {' '}→ {hitLabel(a.hit, showsById)}
                    </span>
                    <span className="pl-attn-actions">
                      <button className="btn-line btn-sm" onClick={(e) => { e.stopPropagation(); accept(a); }} title="Link to this (1)">{a.kind === 'weak' ? 'Keep' : 'Link'} {on && <kbd>1</kbd>}</button>
                      <button className="btn-line btn-sm" onClick={(e) => { e.stopPropagation(); reject(a); }} title="Not this song (2)">Not it {on && <kbd>2</kbd>}</button>
                      <button className="link" onClick={(e) => { e.stopPropagation(); setCurId(a.item.id); setPicking(!(on && picking)); }}>Pick another…</button>
                    </span>
                  </div>
                  {on && picking && (
                    <ThemePicker allThemes={allThemes} focusShow={a.hit.anilistId} autoFocus title="Pick the song" onPick={(h) => accept(a, h)} />
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p className="muted small">
          Unlinked is fine: insert songs, film songs and songs that aren't from an anime have no OP/ED to link to, and the duplicate check still finds them by name.
          You can link any song later from <b>Your playlist</b>.
        </p>
      </section>

      <div className="pl-actions">
        <button className="btn-accent" onClick={onDone}>
          {`${attention.length ? 'Leave the rest unlinked · ' : ''}${variant === 'setup' ? 'Continue' : 'Done'}`}
        </button>
        {variant === 'setup' && onSkip && <button className="btn-line" onClick={onSkip}>Skip for now</button>}
        {running && <span className="muted small">Linking carries on in the background if you move on.</span>}
      </div>
    </div>
  );
}
