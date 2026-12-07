import { describe, expect, it } from 'vitest';
import {
  alignCandidates, alignCounts, alignEvidence, alignOrder, alignRows, entryStatus, inFilter, liveAlignOrder, mergeSeen, nextOpenId,
  NO_GUESS, type AlignDecision, type AlignEntry,
} from './alignModel';
import { LINKER_VERSION, setManualLink, type ItemLink, type LinkHit, type PlaylistItem } from './playlistLibrary';

// Synthetic playlist songs and links.
const hit = (id: number, slug = 'OP1', offList?: LinkHit['offList']): LinkHit => ({ themeKey: `${id}:${slug}`, anilistId: id, slug, ...(offList ? { offList } : {}) });
const item = (id: string, position: number, link: ItemLink | null, extra: Partial<PlaylistItem> = {}): PlaylistItem => ({
  id, title: id, artist: 'A', album: '', durationMs: null, position, origin: 'import', firstSeenAt: 0,
  trackId: null, addedBatch: null, addedAt: null, link, anilistIds: [], ...extra,
});
const weak = (h: LinkHit, confidence = 0.7, via: 'fuzzy' | 'catalog' = 'fuzzy'): ItemLink => ({ state: 'linked', via, hits: [h], confidence, at: 0, v: LINKER_VERSION });
const guess = (h: LinkHit, confidence = 0.45): ItemLink => ({ state: 'unlinked', nearest: { ...h, confidence }, at: 0, v: LINKER_VERSION });
const none: ItemLink = { state: 'unlinked', nearest: null, at: 0, v: LINKER_VERSION };

const items = [
  item('g1', 0, guess(hit(1))),
  item('w1', 1, weak(hit(2))),
  item('off', 2, weak(hit(3, 'ED1', { title: 'Off Show', format: 'TV', year: 2020 }), 0.65, 'catalog')),
  item('n1', 3, none),
  item('g2', 4, guess(hit(1, 'ED1'))),
  item('ok', 5, weak(hit(4), 0.95)),
];
const groupOf = (e: AlignEntry) => (e.hit ? String(e.hit.anilistId) : NO_GUESS);

describe('alignCandidates', () => {
  it('takes guesses and weak links (the attention list) plus unlinked songs without a guess', () => {
    const c = alignCandidates(items);
    expect(c.map((e) => [e.id, e.kind])).toEqual([['g1', 'guess'], ['w1', 'weak'], ['off', 'weak'], ['g2', 'guess'], ['n1', 'unlinked']]);
  });
  it('can be limited to a re-sync’s new songs, and never asks about your own calls', () => {
    const mine = setManualLink(item('m', 7, guess(hit(9))), null);
    expect(alignCandidates([...items, mine], new Set(['g2', 'n1', 'm'])).map((e) => e.id)).toEqual(['g2', 'n1']);
  });
});

describe('filters and statuses', () => {
  const entries = alignCandidates(items);
  const live = new Map(entries.map((e) => [e.id, e]));
  it('counts each filter; "Needs your call" is open guesses and weak links', () => {
    const n = alignCounts(entries, (e) => entryStatus(e, new Map(), live));
    expect(n).toEqual({ needs: 4, guess: 2, weak: 2, offlist: 1, unlinked: 1, done: 0 });
  });
  it('a decision moves an entry from "Needs your call" to "Done"; later keeps it pending', () => {
    const decided = new Map<string, AlignDecision>([['g1', 'linked'], ['w1', 'rejected'], ['g2', 'later']]);
    const st = (e: AlignEntry) => entryStatus(e, decided, live);
    expect(entries.map((e) => [e.id, st(e)])).toEqual([['g1', 'linked'], ['w1', 'rejected'], ['off', 'open'], ['g2', 'later'], ['n1', 'open']]);
    expect(alignCounts(entries, st)).toMatchObject({ needs: 2, done: 2 });
    expect(inFilter(entries[3]!, 'later', 'needs')).toBe(true);
  });
  it('undo is just forgetting the decision: the entry is open again', () => {
    const decided = new Map<string, AlignDecision>([['g1', 'linked']]);
    decided.delete('g1');
    expect(entryStatus(entries[0]!, decided, live)).toBe('open');
  });
  it('an entry a pass resolved meanwhile (gone from the live list) counts as done', () => {
    const liveNow = new Map(live);
    liveNow.delete('off');
    expect(entryStatus(entries[2]!, new Map(), liveNow)).toBe('resolved');
  });
  it('mergeSeen keeps the first sighting, so a decision doesn’t relabel the queue', () => {
    const seen = mergeSeen(new Map(), entries);
    const again = mergeSeen(seen, [{ ...entries[0]!, kind: 'weak' }, { id: 'new', kind: 'guess', hit: hit(5), confidence: 0.4, link: null, position: 9 }]);
    expect(again.get('g1')!.kind).toBe('guess');
    expect(again.has('new')).toBe(true);
  });
});

describe('order, rows and moving on', () => {
  const entries = alignCandidates(items);
  const byId = new Map(entries.map((e) => [e.id, e]));
  it('playlist order, or by show with groups in playlist order and "No guess" last', () => {
    expect(alignOrder(entries, { group: false, groupOf })).toEqual(['g1', 'w1', 'off', 'n1', 'g2']);
    expect(alignOrder(entries, { group: true, groupOf })).toEqual(['g1', 'g2', 'w1', 'off', 'n1']);
  });
  it('rows carry group heads with decided / total', () => {
    const order = alignOrder(entries, { group: true, groupOf });
    const rows = alignRows(order, byId, true, groupOf, (id) => id === 'g2');
    expect(rows.slice(0, 3)).toEqual([{ kind: 'group', title: '1', done: 1, total: 2 }, { kind: 'entry', id: 'g1' }, { kind: 'entry', id: 'g2' }]);
    expect(rows.filter((r) => r.kind === 'group').map((r) => (r as { title: string }).title)).toEqual(['1', '2', '3', NO_GUESS]);
  });
  it('the order stays frozen: the current entry stays put, newcomers are appended', () => {
    expect(liveAlignOrder(['a', 'b', 'c'], 'b', new Set(['a', 'c', 'd']), ['d', 'a'])).toEqual(['a', 'b', 'c', 'd']);
  });
  it('after a decision, the next open entry (wrapping), skipping the current one', () => {
    const open = new Set(['g1', 'off']);
    expect(nextOpenId(['g1', 'w1', 'off', 'n1'], 'off', (id) => open.has(id))).toBe('g1');
    expect(nextOpenId(['g1'], 'g1', () => true)).toBeNull();
  });
});

describe('alignEvidence', () => {
  const e = (h: LinkHit, link: ItemLink | null = null): AlignEntry => ({ id: 'x', kind: 'weak', hit: h, confidence: 0.7, link, position: 0 });
  const theme = (songTitle: string, artists: string[], songTitleNative: string | null = null) => ({ songTitle, songTitleNative, artists, artistsNative: [] });
  it('same title, artist romanized differently', () => {
    const ev = alignEvidence({ title: 'Kitare Koi Itare Ai', artist: 'Rentaro Family' }, e(hit(1)), theme('Kore Koi Itare Ai', ['Rentarou Family']));
    expect(ev.map((x) => x.label)).toEqual(['Similar title · 79%', 'Artist spelled differently']);
  });
  it('a voice-actor credit, and a swapped name order', () => {
    expect(alignEvidence({ title: 'LOVE 2000', artist: 'Anna Yanami (CV: Hikaru Tono)' }, e(hit(1)), theme('LOVE 2000', ['Hikaru Toono'])).map((x) => x.label))
      .toEqual(['Title matches', 'Artist credited via the voice actor']);
    expect(alignEvidence({ title: 'Harumodoki', artist: 'yanaginagi' }, e(hit(1)), theme('Harumodoki', ['Nagi Yanagi'])).map((x) => x.label))
      .toEqual(['Title matches', 'Artist name order swapped']);
  });
  it('title only, read from Japanese, and found via Apple Music', () => {
    expect(alignEvidence({ title: 'Trigger', artist: 'Yuuki Ozaki' }, e(hit(1)), theme('trIGgER', [])).map((x) => x.label)).toEqual(['Title matches', 'No artist on record']);
    expect(alignEvidence({ title: '旅人の唄', artist: 'Yuiko Ohara' }, e(hit(1)), theme('Tabibito no Uta', ['Yuiko Oohara'])).map((x) => x.label))
      .toEqual(['Read from Japanese', 'Artist spelled differently']);
    const viaJp = alignEvidence({ title: 'Where Our Blue Is', artist: 'Tatsuya Kitani', storeNames: { at: 0, trackId: 1, jp: { title: '青のすみか', artist: 'キタニタツヤ' } } },
      e(hit(1)), theme('Ao no Sumika', ['Tatsuya Kitani'], '青のすみか'));
    expect(viaJp[0]!.label).toBe('Found via Apple Music: 青のすみか');
  });
  it('another artist credited, and a show off the AniList list', () => {
    const off = hit(3, 'OP1', { title: 'Needy Show', format: 'TV', year: 2025, song: 'INTERNET ANGEL', artists: ['Chou Ten-chan'] });
    expect(alignEvidence({ title: 'INTERNET ANGEL', artist: 'Aiobahn +81' }, e(off), undefined).map((x) => x.label))
      .toEqual(['Title matches', 'Different artist credited', 'Not on your AniList list']);
  });
});
