import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Show } from '../../types';
import { displayTitle } from '../../lib/anilist';
import {
  alignCandidates, alignCounts, alignEvidence, alignOrder, entryStatus, inFilter, isPending, liveAlignOrder, mergeSeen, nextOpenId,
  NO_GUESS, themeOfHit, type AlignDecision, type AlignEntry, type AlignFilter,
} from '../../lib/alignModel';
import { DEFAULT_PASSES, type LinkPass } from '../../lib/linkPasses';
import { linkSummary } from '../../lib/linkReview';
import type { ItemLink, LinkHit, LinkScope } from '../../lib/playlistLibrary';
import { knownPreview, previewOf } from '../../lib/playlistPreview';
import { stopSample } from '../../lib/sampler';
import { slugLabel, usePlaylistLibrary, useThemeLookups } from '../../lib/usePlaylistLibrary';
import { useItunesThrottle } from '../../lib/useMatching';
import { isTyping } from '../triage/common';
import { KeyLegendButton, KeyOverlay, LiveRegion, UndoToast, useAnnouncer, useUndoStack, type KeySection } from '../triage/Feedback';
import { TriageHeader } from '../triage/Header';
import { TriageSplit } from '../triage/Layout';
import { themeEntries } from '../playlist/ThemePicker';
import { AlignCard } from './AlignCard';
import { AlignQueue } from './AlignQueue';
import { PassStrip, usePasses } from './PassStrip';
import '../playlist/playlist.css';
import './align.css';

export interface AlignViewProps {
  /** setup: first-time setup's step; settings: after a re-sync, or "Link songs…"; session: phase 0 of a review. */
  variant: 'setup' | 'settings' | 'session';
  /** The AniList list: linking needs it, and it names the shows. */
  shows: Show[];
  /** Only these songs (a re-sync's new ones); null: the whole playlist. */
  focus?: string[] | null;
  /** 'new' links what isn't linked yet; 'unlinked' retries the unlinked too (Link songs…). */
  scope?: LinkScope;
  passes?: LinkPass[];
  /** The Apple Music store: previews and the Apple Music lookup. */
  country: string;
  autoplay: boolean;
  onAutoplay: (on: boolean) => void;
  /** Continue (setup), Done (settings), or on to the review (session). */
  onDone: () => void;
  onBack?: () => void;
  /** Setup: "Skip for now". */
  onSkip?: () => void;
  /** Above the header: setup's step dots. */
  top?: ReactNode;
}

const GROUP_KEY = 'anisong-curator.align.groupByShow';
const readGroup = () => { try { return localStorage.getItem(GROUP_KEY) !== '0'; } catch { return true; } };

interface AlignUndo { id: number; verb: string; title: string; itemId: string; prevLink: ItemLink | null; prevDecision?: AlignDecision; wrote: boolean }

const KEYS: KeySection[] = [
  { title: 'Decide', rows: [[['1'], 'Link to the OP/ED shown'], [['2'], 'Not it (leave the song unlinked)'], [['3'], 'Later'], [['C'], 'Pick another song']] },
  { title: 'Move and check', rows: [
    [['J', '↓'], 'Next song'], [['K', '↑'], 'Previous song'], [['Space'], 'Play / pause your playlist’s song'],
    [['U'], 'Undo the last decision (again for the one before)'], [['?'], 'Show or hide this list'], [['Esc'], 'Close'],
  ] },
];

/**
 * "Align your playlist": the playlist songs that need a call, in the same
 * split view as the review. Your playlist's copy next to the OP/ED it's
 * linked or guessed to, why, a preview, and Link / Not it / Later / Pick
 * another. The linking passes run in a strip above. Decisions are manual
 * links, so they're never asked again; undo puts the old link back.
 */
export function AlignView(p: AlignViewProps) {
  const { variant, shows, focus = null, scope = 'new', passes = DEFAULT_PASSES, country } = p;
  const embedded = variant === 'session';
  const { items, lib } = usePlaylistLibrary();
  const lookups = useThemeLookups();
  const showsById = useMemo(() => new Map(shows.map((s) => [s.anilistId, s])), [shows]);
  const allThemes = useMemo(() => themeEntries(shows, lookups), [shows, lookups]);
  const focusSet = useMemo(() => (focus ? new Set(focus) : null), [focus]);
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const pass = usePasses({ passes, lib, items, focus: focusSet, scope, country, ready: shows.length > 0 });
  const throttle = useItunesThrottle();

  // ---- Entries: what's live now, plus everything seen this visit (so decided songs stay put) ----
  const liveList = useMemo(() => alignCandidates(items, focusSet), [items, focusSet]);
  const live = useMemo(() => new Map(liveList.map((e) => [e.id, e])), [liveList]);
  const seenRef = useRef(new Map<string, AlignEntry>());
  const seen = useMemo(() => (seenRef.current = mergeSeen(seenRef.current, liveList)), [liveList]);
  const entries = useMemo(() => [...seen.values()], [seen]);
  const [decided, setDecided] = useState<Map<string, AlignDecision>>(new Map());
  const statusOf = useCallback((e: AlignEntry) => entryStatus(e, decided, live), [decided, live]);
  const counts = useMemo(() => alignCounts(entries, statusOf), [entries, statusOf]);
  const summary = useMemo(() => linkSummary(items, focusSet), [items, focusSet]);

  const showOf = useCallback((e: AlignEntry) => (e.hit?.anilistId != null ? showsById.get(e.hit.anilistId) : undefined), [showsById]);
  const showName = useCallback((e: AlignEntry): string | null => {
    if (!e.hit) return null;
    const s = showOf(e);
    return s ? displayTitle(s) : e.hit.offList?.title ?? null;
  }, [showOf]);
  const groupOf = useCallback((e: AlignEntry) => showName(e) ?? NO_GUESS, [showName]);

  // ---- Queue view: filter, group, and an order that holds still once you start ----
  const [filter, setFilterState] = useState<AlignFilter>('needs');
  const [group, setGroupState] = useState(readGroup);
  const [frozen, setFrozen] = useState<string[]>([]);
  /** Until you decide or move, the order follows the passes as songs arrive. */
  const touched = useRef(false);
  const visible = useMemo(() => entries.filter((e) => inFilter(e, statusOf(e), filter)), [entries, statusOf, filter]);
  const fresh = useMemo(() => alignOrder(visible, { group, groupOf }), [visible, group, groupOf]);
  useEffect(() => { if (!touched.current) setFrozen(fresh); }, [fresh]);
  const setFilter = (f: AlignFilter) => { setFilterState(f); setFrozen(alignOrder(entries.filter((e) => inFilter(e, statusOf(e), f)), { group, groupOf })); };
  const setGroup = (on: boolean) => {
    setGroupState(on);
    try { localStorage.setItem(GROUP_KEY, on ? '1' : '0'); } catch { /* private mode */ }
    setFrozen(alignOrder(visible, { group: on, groupOf }));
  };

  const [cur, setCur] = useState<string | null>(null);
  const order = useMemo(() => liveAlignOrder(frozen, cur, new Set([...frozen, ...visible.map((e) => e.id)]), fresh), [frozen, cur, visible, fresh]);
  const isOpen = useCallback((id: string) => { const e = seen.get(id); return !!e && isPending(statusOf(e)) && decided.get(id) !== 'later'; }, [seen, statusOf, decided]);
  const currentId = cur && order.includes(cur) ? cur : order.find(isOpen) ?? order[0] ?? null;
  const entry = currentId ? seen.get(currentId) : undefined;
  const item = currentId ? itemById.get(currentId) : undefined;
  const status = entry ? statusOf(entry) : 'open';

  // ---- Moving around ----
  const mainRef = useRef<HTMLElement>(null);
  const [picking, setPicking] = useState<{ id: string; open: boolean } | null>(null);
  const pickOpen = picking && picking.id === currentId ? picking.open : entry?.kind === 'unlinked';
  const go = useCallback((id: string | null) => {
    if (!id) return;
    touched.current = true;
    setCur(id);
    setPicking(null);
    mainRef.current?.scrollTo({ top: 0 });
  }, []);
  const step = useCallback((dir: 1 | -1) => {
    const i = currentId ? order.indexOf(currentId) : -1;
    go(order[Math.min(order.length - 1, Math.max(0, i + dir))] ?? null);
  }, [order, currentId, go]);

  // ---- Preview of your playlist's song (one Apple Music lookup, on demand or with Autoplay) ----
  const audio = useRef<HTMLAudioElement>(null);
  const [previews, setPreviews] = useState<Record<string, { url: string | null; state: 'idle' | 'loading' | 'none' | 'ready' | 'error' }>>({});
  const previewFor = (id: string) => {
    const known = knownPreview(id);
    return previews[id] ?? (known === undefined ? { url: null, state: 'idle' as const } : { url: known, state: known ? 'ready' as const : 'none' as const });
  };
  const loadPreview = useCallback(async (id: string) => {
    const it = itemById.get(id);
    if (!it) return;
    setPreviews((m) => ({ ...m, [id]: { url: null, state: 'loading' } }));
    try {
      const url = await previewOf(it, country);
      setPreviews((m) => ({ ...m, [id]: { url, state: url ? 'ready' : 'none' } }));
    } catch {
      setPreviews((m) => ({ ...m, [id]: { url: null, state: 'error' } }));
    }
  }, [itemById, country]);
  useEffect(() => {
    stopSample();
    if (p.autoplay && currentId && knownPreview(currentId) === undefined && !previews[currentId]) void loadPreview(currentId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId]);

  // ---- Screen readers and undo ----
  const { text: announce, say } = useAnnouncer();
  const undo = useUndoStack<AlignUndo>();
  const describe = useCallback((id: string | null) => {
    const e = id ? seen.get(id) : undefined;
    const it = id ? itemById.get(id) : undefined;
    if (!e || !it) return null;
    const name = showName(e);
    return e.hit && name ? `${it.title}, ${e.kind === 'guess' ? 'guessed as' : 'linked to'} ${name} ${slugLabel(e.hit.slug)}` : `${it.title}, no guess`;
  }, [seen, itemById, showName]);
  const focusCard = useCallback(() => {
    setTimeout(() => mainRef.current?.querySelector<HTMLElement>('.song-label')?.focus({ preventScroll: true }), 0);
  }, []);

  // ---- Decisions: Link (1), Not it (2), Later (3), or a picked song ----
  const decide = useCallback(async (d: AlignDecision, hit?: LinkHit) => {
    if (!entry || !item) return;
    const target = hit ?? entry.hit;
    if (d === 'linked' && !target) return;
    const verb = d === 'linked' ? 'Linked' : d === 'rejected' ? (entry.kind === 'unlinked' ? 'Left unlinked' : 'Not it:') : 'Later:';
    undo.push({ id: undo.nextId(), verb, title: item.title, itemId: entry.id, prevLink: item.link, prevDecision: decided.get(entry.id), wrote: d !== 'later' });
    setDecided((m) => new Map(m).set(entry.id, d));
    touched.current = true;
    const next = nextOpenId(order, entry.id, isOpen);
    go(next ?? entry.id);
    say(`${verb} ${item.title}.${next ? ` Next: ${describe(next)}` : ' Nothing else needs your call.'}`);
    focusCard();
    if (d === 'linked') await lib.setLink(entry.id, target!);
    else if (d === 'rejected') await lib.setLink(entry.id, null);
  }, [entry, item, undo, decided, order, isOpen, go, say, describe, focusCard, lib]);

  const undoLast = useCallback(async () => {
    const u = undo.top;
    if (!u) return;
    undo.pop();
    if (u.wrote) await lib.restoreLink(u.itemId, u.prevLink);
    setDecided((m) => { const n = new Map(m); if (u.prevDecision) n.set(u.itemId, u.prevDecision); else n.delete(u.itemId); return n; });
    setCur(u.itemId);
    undo.showUndone(u);
    say(`Undone: ${u.verb} ${u.title}. Back on ${describe(u.itemId) ?? 'the song'}.`);
    focusCard();
  }, [undo, lib, say, describe, focusCard]);

  // ---- Keys ----
  const [keysOpen, setKeysOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (keysOpen) {
        if (e.key === 'Escape' || e.key === '?') { setKeysOpen(false); e.preventDefault(); }
        return;
      }
      if (e.key === '?') { setKeysOpen(true); e.preventDefault(); return; }
      const k = e.key.toLowerCase();
      const digit = /^(?:Digit|Numpad)([123])$/.exec(e.code)?.[1];
      if (digit && !e.shiftKey) {
        if (digit === '1') void decide('linked');
        else if (digit === '2') void decide('rejected');
        else void decide('later');
      } else if (k === 'j' || e.key === 'ArrowDown' || e.key === 'ArrowRight') step(1);
      else if (k === 'k' || e.key === 'ArrowUp' || e.key === 'ArrowLeft') step(-1);
      else if (k === 'c' && currentId) setPicking({ id: currentId, open: !pickOpen });
      else if (k === 'u' && !e.shiftKey) void undoLast();
      else if (k === ' ') mainRef.current?.querySelector<HTMLButtonElement>('.player .play')?.click();
      else if (e.key === 'Escape' && pickOpen && currentId) setPicking({ id: currentId, open: false });
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keysOpen, decide, step, currentId, pickOpen, undoLast]);

  // ---- Numbers ----
  const callable = entries.filter((e) => e.kind !== 'unlinked');
  const progress = { done: callable.filter((e) => !isPending(statusOf(e))).length, total: callable.length };
  const scopeLabel = focusSet ? `the ${summary.total} new song${summary.total === 1 ? '' : 's'}` : `${summary.total} songs`;
  const summaryText = (
    <>
      <b>{summary.linked}</b> of {scopeLabel} linked · <b>{counts.needs}</b> need{counts.needs === 1 ? 's' : ''} your call
      {summary.pending > 0 && <span className="muted"> · {summary.pending} still linking</span>}
    </>
  );
  const finishLabel = `${counts.needs ? 'Leave the rest unlinked · ' : ''}${variant === 'setup' ? 'Continue →' : variant === 'settings' ? 'Done' : 'Next: Review →'}`;
  const theme = entry ? themeOfHit(entry.hit, lookups) : undefined;

  const body = (
    <>
      <div className="align-bar">
        {embedded && <span className="rv-sub" role="status">{summaryText}</span>}
        <PassStrip passes={passes} state={pass.state} running={pass.running} onRun={(x) => void pass.run(x)} items={items} focus={focusSet} disabled={!shows.length} />
      </div>
      {!shows.length && <p className="warn small align-note">Load your AniList list first: linking matches songs to the shows on it.</p>}
      <TriageSplit mainRef={mainRef} mainLabel="Playlist song" queue={(
        <AlignQueue order={order} byId={seen} items={itemById} current={currentId} onPick={go} onStep={step} statusOf={statusOf} counts={counts}
          filter={filter} onFilter={setFilter} group={group} onGroup={setGroup} groupOf={groupOf} showOf={showOf} showName={showName} />
      )}>
        {entry && item ? (
          <AlignCard key={entry.id} entry={entry} item={item} status={status} show={showOf(entry)} showName={showName(entry)} theme={theme}
            evidence={alignEvidence(item, entry, theme)} allThemes={allThemes}
            picking={!!pickOpen} onPicking={() => currentId && setPicking({ id: currentId, open: !pickOpen })}
            onLink={(h) => void decide('linked', h)} onReject={() => void decide('rejected')} onLater={() => void decide('later')}
            onUndo={() => void undoLast()}
            audioRef={audio} preview={previewFor(entry.id)} onLoadPreview={() => void loadPreview(entry.id)} autoplay={p.autoplay} onAutoplay={p.onAutoplay} />
        ) : (
          <div className="rv-empty">
            <h2>{pass.running ? 'Linking your playlist…' : 'Nothing needs your call'}</h2>
            <p className="muted">{pass.running ? 'Songs that need a call show up here as the passes find them.' : 'Every song is linked, or has no OP/ED to link to.'}</p>
            {!pass.running && <button className="btn-accent" onClick={p.onDone}>{finishLabel.replace('Leave the rest unlinked · ', '')}</button>}
          </div>
        )}
        <KeyLegendButton onOpen={() => setKeysOpen(true)} />
      </TriageSplit>
      {keysOpen && <KeyOverlay sections={KEYS} onClose={() => setKeysOpen(false)} />}
      <LiveRegion text={announce} />
      <UndoToast toast={undo.toast} canUndo={undo.canUndo} onUndo={() => void undoLast()} onClose={undo.close} />
    </>
  );

  if (embedded) return <div className="align-embedded">{body}</div>;
  return (
    <div className="rv align-view">
      {p.top}
      <TriageHeader onBack={p.onBack} backTitle="Back" sub={summaryText} progress={progress.total ? progress : null}
        throttleUntil={throttle.until} onRetryNow={throttle.retryNow}>
        {pass.running && <span className="muted small">Linking carries on if you move on.</span>}
        {variant === 'setup' && p.onSkip && <button className="btn-line" onClick={p.onSkip}>Skip for now</button>}
        <button className={counts.needs ? 'btn-line' : 'btn-accent'} onClick={p.onDone}>{finishLabel}</button>
      </TriageHeader>
      {body}
    </div>
  );
}
