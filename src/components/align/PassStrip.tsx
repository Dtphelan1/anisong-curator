import { useEffect, useRef, useState } from 'react';
import type { LinkPass, PassProgress } from '../../lib/linkPasses';
import type { LinkScope, PlaylistItem } from '../../lib/playlistLibrary';
import type { PlaylistLibrary } from '../../lib/playlistStore';

export type PassState = { status: 'idle' | 'running' | 'done' | 'error'; progress: PassProgress | null; error?: string };

/**
 * Runs the linking passes: required ones once, in order, as soon as the
 * AniList list is there; optional ones when asked (Run).
 */
export function usePasses({ passes, lib, items, focus, scope, country, ready }: {
  passes: LinkPass[]; lib: PlaylistLibrary; items: PlaylistItem[]; focus: ReadonlySet<string> | null; scope: LinkScope; country?: string; ready: boolean;
}) {
  const [state, setState] = useState<Record<string, PassState>>(() => Object.fromEntries(passes.map((p) => [p.id, { status: 'idle', progress: null }])));
  const itemsRef = useRef(items);
  itemsRef.current = items;

  async function run(p: LinkPass) {
    setState((s) => ({ ...s, [p.id]: { status: 'running', progress: null } }));
    try {
      await p.run({
        lib, items: itemsRef.current, focus, scope, country,
        onProgress: (progress) => setState((s) => ({ ...s, [p.id]: { status: 'running', progress } })),
      });
      setState((s) => ({ ...s, [p.id]: { status: 'done', progress: null } }));
    } catch (e) {
      setState((s) => ({ ...s, [p.id]: { status: 'error', progress: null, error: (e as Error).message } }));
    }
  }

  const started = useRef(false);
  useEffect(() => {
    if (started.current || !ready) return;
    started.current = true;
    void (async () => { for (const p of passes.filter((x) => !x.optional)) await run(p); })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const running = passes.some((p) => state[p.id]?.status === 'running');
  return { state, run, running };
}

/**
 * The passes in one compact line: "Matched by name ✓ · Searched AnimeThemes ✓
 * · Apple Music lookup [Run · ~63 songs · about 4 min] · MyAnimeList [Run]",
 * with inline progress while one runs. The full description is the tooltip.
 */
export function PassStrip({ passes, state, running, onRun, items, focus, disabled }: {
  passes: LinkPass[]; state: Record<string, PassState>; running: boolean; onRun: (p: LinkPass) => void;
  items: PlaylistItem[]; focus: ReadonlySet<string> | null; disabled: boolean;
}) {
  return (
    <ol className="align-strip" aria-label="Linking passes">
      {passes.map((p) => {
        const st = state[p.id] ?? { status: 'idle', progress: null };
        const est = p.optional && st.status !== 'running' ? p.estimate?.({ items, focus }) : null;
        const pct = st.progress && st.progress.total ? Math.round((st.progress.done / st.progress.total) * 100) : 0;
        const tip = `${p.label}: ${p.detail}`;
        return (
          <li key={p.id} className={`align-pass is-${st.status}${p.optional ? ' is-optional' : ''}`} title={tip}>
            {st.status === 'done' && <><span className="align-pass-name">{p.doneLabel}</span><span className="align-pass-mark ok" aria-label="done">✓</span></>}
            {st.status === 'running' && (
              <>
                <span className="align-pass-name">{st.progress?.label ?? p.short}</span>
                {st.progress && st.progress.total > 0 && <span className="muted align-pass-n">{st.progress.done} / {st.progress.total}</span>}
                <span className="align-pass-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={p.short}><span style={{ width: `${pct}%` }} /></span>
              </>
            )}
            {st.status === 'error' && <><span className="align-pass-name">{p.short}</span><span className="bad small">{st.error}</span></>}
            {st.status === 'idle' && <span className={`align-pass-name${p.optional ? '' : ' muted'}`}>{p.optional ? p.short : `${p.short}…`}</span>}
            {p.optional && st.status !== 'running' && (
              <button className="btn-line btn-sm" disabled={running || disabled} onClick={() => onRun(p)} aria-label={`${st.status === 'done' ? 'Run again' : 'Run'}: ${p.label}`}>
                {st.status === 'done' ? 'Run again' : 'Run'}{est ? ` · ${est}` : ''}
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}
