import { useMemo } from 'react';
import type { Show } from '../../types';
import type { Decision } from '../../lib/db';
import type { DupHit } from '../../lib/dedupe';
import {
  counts as filterCounts, FILTERS, queueRows, SORT_LABEL, type QueueEntry, type SortField, type ViewOptions,
} from '../../lib/queueView';
import type { ReviewItem } from '../../lib/useMatching';
import { FilterChips, GroupHead, QueuePane, QueueRow, QueueTop, useRowRefs } from '../triage/Queue';
import { decisionMark, STATE_TEXT, STATE_TONE } from './common';

interface Props {
  items: Map<string, ReviewItem>;
  /** This pass's songs. */
  entries: QueueEntry[];
  /** Every song, for rows the order holds beyond this pass (the current song after it moved on). */
  allEntries: QueueEntry[];
  order: string[];
  currentKey: string | null;
  onPick: (key: string) => void;
  onStep: (dir: 1 | -1) => void;
  decisions: Map<string, Decision>;
  hits: Map<string, DupHit>;
  view: ViewOptions;
  onView: (v: ViewOptions) => void;
  stale: boolean;
  onRefresh: () => void;
  /** Songs in the already-have pass. */
  haveCount: number;
  /** A playlist snapshot or add log exists to check against. */
  canCheck: boolean;
  onSync: () => void;
}

const FILTER_TONE: Partial<Record<string, string>> = { check: 'tone-warn', 'no-match': 'tone-bad' };

/** The review queue (phase 1): position and ←/→, sort, By show, filters, and the rows. */
export function QueuePanel({ items, entries, allEntries, order, currentKey, onPick, onStep, decisions, hits, view, onView, stale, onRefresh, haveCount, canCheck, onSync }: Props) {
  const entryByKey = useMemo(() => new Map(allEntries.map((e) => [e.key, e])), [allEntries]);
  const showByAnime = useMemo(() => {
    const m = new Map<string, Show>();
    for (const e of entries) { const it = items.get(e.key); if (it && !m.has(e.anime)) m.set(e.anime, it.show); }
    return m;
  }, [entries, items]);
  const n = useMemo(() => filterCounts(entries), [entries]);
  const rows = useMemo(() => queueRows(order, entries, view.groupByAnime, allEntries), [order, entries, view.groupByAnime, allEntries]);
  const pos = currentKey ? order.indexOf(currentKey) : -1;
  const rowRef = useRowRefs(currentKey);

  const tools = (
    <>
      <QueueTop label="Queue" pos={pos} total={order.length} onStep={onStep}
        extra={view.filter !== 'all' && <> · {entries.length} in all</>} />
      <div className="queue-sort">
        <label>
          <span className="sr-only">Sort</span>
          <select value={view.sort} onChange={(e) => onView({ ...view, sort: e.target.value as SortField, desc: e.target.value === 'status' })}>
            {(Object.keys(SORT_LABEL) as SortField[]).map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
          </select>
        </label>
        <button className="tool-btn" onClick={() => onView({ ...view, desc: !view.desc })} aria-label="Reverse order"
          title={view.sort === 'status' ? (view.desc ? 'Confident first' : 'No match first') : view.desc ? 'Reversed' : 'In order'}>
          {view.desc ? '↑' : '↓'}
        </button>
        <button className="tool-btn" aria-pressed={view.groupByAnime} onClick={() => onView({ ...view, groupByAnime: !view.groupByAnime })}>By show</button>
        {stale && <button className="stale-pill" onClick={onRefresh} title="Statuses changed since this order was set; the list stays put until you refresh">Order changed · refresh</button>}
      </div>
      <FilterChips value={view.filter} onChange={(id) => onView({ ...view, filter: id as ViewOptions['filter'] })}
        filters={FILTERS.map((f) => ({ id: f.id, label: f.label, count: n[f.id], tone: FILTER_TONE[f.id] }))} />
    </>
  );
  const foot = (
    <div className="queue-foot">
      {haveCount > 0
        ? <><span className="dot tone-have" aria-hidden="true" /><span><b>{haveCount}</b> already in your playlist · their own pass next</span></>
        : canCheck
          ? <span className="muted">None of these are in your playlist so far.</span>
          : <span className="muted">Playlist not synced: <button className="link" onClick={onSync}>sync it</button> to set aside songs you already have.</span>}
    </div>
  );

  return (
    <QueuePane label="Queue" tools={tools} foot={foot}>
      {rows.map((r, i) => {
        if (r.kind === 'group') {
          const show = showByAnime.get(r.anime);
          return <GroupHead key={`g:${r.anime}:${i}`} show={show} title={r.anime} done={r.done} total={r.total} />;
        }
        const it = items.get(r.key);
        const e = entryByKey.get(r.key);
        if (!it) return null;
        const state = e?.match ?? 'pending';
        return (
          <QueueRow key={r.key} rowRef={rowRef(r.key)} current={r.key === currentKey} className={view.groupByAnime ? 'grouped' : ''}
            onPick={() => onPick(r.key)} mark={decisionMark(decisions.get(r.key), hits.get(r.key))} slug={it.theme.slug}
            title={(
              <span className="qtitle">
                {it.theme.songTitle ?? 'Unknown title'}
                {!view.groupByAnime && <span className="qshow"> · {e?.anime}</span>}
              </span>
            )}
            end={<span className={`dot tone-${STATE_TONE[state]}`} title={STATE_TEXT[state]} role="img" aria-label={STATE_TEXT[state]} />} />
        );
      })}
      {!order.length && <p className="muted queue-empty">Nothing matches this filter.</p>}
    </QueuePane>
  );
}
