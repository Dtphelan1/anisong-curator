import { describe, expect, it } from 'vitest';
import { attentionItems, linkSummary } from './linkReview';
import { LINKER_VERSION, type ItemLink, type PlaylistItem } from './playlistLibrary';

const hit = (id: number, slug = 'OP1') => ({ themeKey: `${id}:${slug}`, anilistId: id, slug });
const item = (id: string, position: number, link: ItemLink | null, anilistIds: number[] = []): PlaylistItem => ({
  id, title: id, artist: 'A', album: '', durationMs: null, position, origin: 'import', firstSeenAt: 0,
  trackId: null, addedBatch: null, addedAt: null, link, anilistIds,
});
const linked = (via: 'fuzzy' | 'exact' | 'manual' | 'add-log', confidence: number, h = hit(1)): ItemLink =>
  ({ state: 'linked', via, hits: [h], confidence, at: 0, v: LINKER_VERSION });
const unlinked = (nearest: number | null, manual = false): ItemLink =>
  ({ state: 'unlinked', nearest: nearest === null ? null : { ...hit(2), confidence: nearest }, at: 0, v: LINKER_VERSION, ...(manual ? { manual } : {}) });

const items = [
  item('weak', 3, linked('fuzzy', 0.7), [1]),
  item('trusted', 1, linked('fuzzy', 0.9), [1]),
  item('exact', 2, linked('exact', 1, hit(3)), [3]),
  item('guess', 0, unlinked(0.45)),
  item('none', 4, unlinked(null)),
  item('mine', 5, unlinked(0.5, true)),
  item('pending', 6, null),
];

describe('attentionItems', () => {
  it('asks about nearest guesses and weak name links, in playlist order, never about your own calls', () => {
    const a = attentionItems(items);
    expect(a.map((x) => [x.item.id, x.kind])).toEqual([['guess', 'guess'], ['weak', 'weak']]);
    expect(a[0]!.hit).toEqual(hit(2));
    expect(a[0]!.confidence).toBe(0.45);
  });
  it('can be limited to some items (a re-sync’s new songs)', () => {
    expect(attentionItems(items, new Set(['weak', 'exact'])).map((x) => x.item.id)).toEqual(['weak']);
  });
});

describe('linkSummary', () => {
  it('counts linked, trusted, unlinked, pending and shows', () => {
    expect(linkSummary(items)).toEqual({ total: 7, linked: 3, trusted: 2, unlinked: 3, pending: 1, shows: 2 });
    expect(linkSummary(items, new Set(['guess', 'pending']))).toMatchObject({ total: 2, linked: 0, unlinked: 1, pending: 1 });
  });
});
