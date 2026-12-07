import type { Show } from '../../types';
import { ALIGN_FILTERS, alignRows, type AlignEntry, type AlignFilter, type AlignStatus, type GroupOf } from '../../lib/alignModel';
import type { PlaylistItem } from '../../lib/playlistLibrary';
import { FilterChips, GroupHead, QueuePane, QueueRow, QueueTop, useRowRefs, type Mark } from '../triage/Queue';

export function statusMark(e: AlignEntry, s: AlignStatus): Mark {
  switch (s) {
    case 'linked': return { glyph: '✓', title: 'Linked', cls: 'ok' };
    case 'rejected': return { glyph: '✕', title: e.kind === 'unlinked' ? 'Left unlinked' : 'Not it', cls: 'muted' };
    case 'later': return { glyph: '…', title: 'Later', cls: 'muted' };
    case 'resolved': return { glyph: '✓', title: 'Linked meanwhile', cls: 'muted' };
    default: return { glyph: '', title: 'Needs your call', cls: '' };
  }
}

/** The alignment queue: playlist songs that need a call, filtered and (by default) grouped by show. */
export function AlignQueue({ order, byId, items, current, onPick, onStep, statusOf, counts, filter, onFilter, group, onGroup, groupOf, showOf, showName }: {
  order: string[];
  byId: ReadonlyMap<string, AlignEntry>;
  items: ReadonlyMap<string, PlaylistItem>;
  current: string | null;
  onPick: (id: string) => void;
  onStep: (dir: 1 | -1) => void;
  statusOf: (e: AlignEntry) => AlignStatus;
  counts: Record<AlignFilter, number>;
  filter: AlignFilter;
  onFilter: (f: AlignFilter) => void;
  group: boolean;
  onGroup: (on: boolean) => void;
  groupOf: GroupOf;
  /** The AniList show behind a group's title, for its cover. */
  showOf: (e: AlignEntry) => Show | undefined;
  showName: (e: AlignEntry) => string | null;
}) {
  const pos = current ? order.indexOf(current) : -1;
  const rowRef = useRowRefs(current);
  const isDone = (id: string) => { const e = byId.get(id); return !!e && !['open', 'later'].includes(statusOf(e)); };
  const rows = alignRows(order, byId, group, groupOf, isDone);
  const firstOfGroup = new Map<string, AlignEntry>();
  for (const id of order) { const e = byId.get(id); if (e && !firstOfGroup.has(groupOf(e))) firstOfGroup.set(groupOf(e), e); }

  const tools = (
    <>
      <QueueTop label="Songs" pos={pos} total={order.length} onStep={onStep} />
      <div className="queue-sort">
        <span className="muted small">Playlist order</span>
        <button className="tool-btn" aria-pressed={group} onClick={() => onGroup(!group)}>By show</button>
      </div>
      <FilterChips value={filter} onChange={(id) => onFilter(id as AlignFilter)}
        filters={ALIGN_FILTERS.map((f) => ({ id: f.id, label: f.label, count: counts[f.id], tone: f.tone }))} />
    </>
  );
  return (
    <QueuePane className="queue-align" label="Playlist songs to align" tools={tools}
      foot={<div className="queue-foot small"><span>Unlinked is fine: insert songs, film songs and songs that aren't from an anime have no OP/ED to link to.</span></div>}>
      {rows.map((r, i) => {
        if (r.kind === 'group') {
          const first = firstOfGroup.get(r.title);
          return <GroupHead key={`g:${r.title}:${i}`} show={first ? showOf(first) : undefined} title={r.title} done={r.done} total={r.total} />;
        }
        const e = byId.get(r.id);
        const it = items.get(r.id);
        if (!e || !it) return null;
        const name = showName(e);
        return (
          <QueueRow key={r.id} rowRef={rowRef(r.id)} current={r.id === current} className={`qrow-align${group ? ' grouped' : ''}`}
            onPick={() => onPick(r.id)} mark={statusMark(e, statusOf(e))}
            title={(
              <span className="qtitle qtitle-2">
                <span>{it.title}</span>
                <span className="qshow">{it.artist}{!group && name && <> · → {name}</>}</span>
              </span>
            )}
            end={e.confidence !== null
              ? <span className={`qscore${e.kind === 'guess' ? ' qscore-guess' : ''}`} title={e.kind === 'guess' ? 'Guess' : 'Weak link'}>{Math.round(e.confidence * 100)}%</span>
              : <span className="dot tone-wait" title="No guess" role="img" aria-label="No guess" />} />
        );
      })}
      {!order.length && <p className="muted queue-empty">Nothing here with this filter.</p>}
    </QueuePane>
  );
}
