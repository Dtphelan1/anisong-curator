import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { Show, Theme } from '../types';
import { japanNames, lookUpStoreNames, lookupMinutes, pickTrack } from './appleLookup';
import { CuratorDB, saveShows } from './db';
import { findDuplicate, indexRows } from './dedupe';
import { ThrottledError, type ItunesTrack } from './itunes';
import { applePass } from './linkPasses';
import { itemsAsRows, LINKER_VERSION, linkItem, storeNameRows, type PlaylistItem } from './playlistLibrary';
import { playlistStore } from './playlistStore';
import { buildThemeIndex } from './tailInference';

/* All data below is synthetic: made-up songs, artists, shows and ids. */

const track = (trackId: number, trackName: string, artistName: string, trackTimeMillis = 240_000, country = 'us'): ItunesTrack => ({
  trackId, trackName, artistName, collectionName: `${trackName} - Single`, collectionId: trackId + 1, trackTimeMillis,
  previewUrl: null, trackViewUrl: '', artworkUrl100: null, isStreamable: true, country, trackNumber: 1, trackCount: 1, releaseDate: null,
});
const item = (id: string, title: string, artist: string, extra: Partial<PlaylistItem> = {}): PlaylistItem => ({
  id, title, artist, album: `${title} - Single`, durationMs: 240_000, position: 0, origin: 'import', firstSeenAt: 0,
  trackId: null, addedBatch: null, addedAt: null, anilistIds: [],
  link: { state: 'unlinked', nearest: null, at: 0, v: LINKER_VERSION }, ...extra,
});
const show: Show = {
  anilistId: 7001, idMal: null, title: { romaji: 'Synthetic Lantern Tales', english: null, native: null }, format: 'TV', season: null,
  seasonYear: 2024, airingStatus: 'FINISHED', coverImage: null, status: 'COMPLETED', score: 0, progress: 0, repeat: 0,
  completedAt: { year: 2024, month: 3, day: 1 }, startedAt: { year: 2024, month: 1, day: 1 }, updatedAt: 0, createdAt: 0,
};
// AnimeThemes knows it in romaji and Japanese; the US store calls it "Lantern of Blue".
const theme: Theme = {
  slug: 'OP1', anilistId: 7001, kind: 'OP', sequence: 1, songId: 8001, songTitle: 'Aoi Tomoshibi', songTitleNative: '青い灯',
  artists: ['Mira Hoshi'], artistsNative: ['星ミラ'], episodes: '1-12', appleMusicUrl: null, source: 'animethemes',
};

describe('pickTrack: the search result that is this playlist song', () => {
  const song = { title: 'Lantern of Blue', artist: 'Mira Hoshi', durationMs: 241_000 };
  it('wants the same title, artist and length', () => {
    const results = [
      track(1, 'Lantern of Blue', 'Cover Singers', 241_000),
      track(2, 'Lantern of Blue (Instrumental)', 'Mira Hoshi', 241_000),
      track(3, 'Lantern of Blue', 'Mira Hoshi', 330_000),
      track(4, 'Lantern of Blue', 'Mira Hoshi', 242_500),
    ];
    expect(pickTrack(song, results)?.trackId).toBe(4);
  });
  it('accepts a featured credit, and a missing length on either side', () => {
    expect(pickTrack({ ...song, durationMs: null }, [track(5, 'Lantern of Blue', 'Mira Hoshi & Guest', 999_000)])?.trackId).toBe(5);
  });
  it('returns null when nothing is the same song', () => {
    expect(pickTrack(song, [track(6, 'Lanterns', 'Mira Hoshi'), track(7, 'Lantern of Blue', 'Someone Else')])).toBeNull();
  });
});

describe('japanNames', () => {
  it('keeps names that differ, drops ones that don’t', () => {
    expect(japanNames({ title: 'Lantern of Blue', artist: 'Mira Hoshi', durationMs: null }, track(1, '青い灯', '星ミラ', 1, 'jp'))).toEqual({ title: '青い灯', artist: '星ミラ' });
    expect(japanNames({ title: 'Galaxy Rail', artist: 'Mira Hoshi', durationMs: null }, track(1, 'Galaxy Rail', 'Mira Hoshi', 1, 'jp'))).toBeNull();
    expect(japanNames({ title: 'X', artist: 'Y', durationMs: null }, undefined)).toBeNull();
  });
});

describe('lookUpStoreNames', () => {
  it('searches each song once, looks the found ones up in the Japan store in one call, and leaves failures to retry', async () => {
    const searches: string[] = [];
    const lookups: number[][] = [];
    const search = async (term: string) => {
      searches.push(term);
      if (term.startsWith('Broken')) throw new Error('HTTP 503');
      if (term.startsWith('Lantern')) return [track(11, 'Lantern of Blue', 'Mira Hoshi')];
      if (term.startsWith('Galaxy')) return [track(12, 'Galaxy Rail', 'Mira Hoshi')];
      return [];
    };
    const lookup = async (ids: number[]) => { lookups.push(ids); return [track(11, '青い灯', '星ミラ', 240_000, 'jp'), track(12, 'Galaxy Rail', 'Mira Hoshi', 240_000, 'jp')]; };
    const items = [item('a', 'Lantern of Blue', 'Mira Hoshi'), item('b', 'Galaxy Rail', 'Mira Hoshi'), item('c', 'Unknown Song', 'Nobody'), item('d', 'Broken Search', 'X')];
    const out = await lookUpStoreNames(items, 'us', { search, lookup, now: () => 5 });
    expect(searches).toHaveLength(4);
    expect(lookups).toEqual([[11, 12]]);
    expect(out.get('a')).toEqual({ at: 5, trackId: 11, jp: { title: '青い灯', artist: '星ミラ' } });
    expect(out.get('b')).toEqual({ at: 5, trackId: 12, jp: null });
    expect(out.get('c')).toEqual({ at: 5, trackId: null, jp: null });
    expect(out.has('d')).toBe(false);
  });
  it('waits out Apple’s pause and retries; a throttled song is never recorded as "not found"', async () => {
    let calls = 0;
    let waits = 0;
    const search = async (term: string) => {
      calls++;
      if (term.startsWith('Lantern') && calls === 1) throw new ThrottledError(Date.now() + 30_000);
      if (term.startsWith('Always')) throw new ThrottledError(Date.now() + 30_000);
      return term.startsWith('Lantern') ? [track(11, 'Lantern of Blue', 'Mira Hoshi')] : [];
    };
    const lookup = async () => [track(11, '青い灯', '星ミラ', 240_000, 'jp')];
    const out = await lookUpStoreNames([item('a', 'Lantern of Blue', 'Mira Hoshi'), item('b', 'Always Throttled', 'X')], 'us', {
      search, lookup, waitForPause: async () => { waits++; },
    });
    expect(out.get('a')?.jp).toEqual({ title: '青い灯', artist: '星ミラ' }); // retried after the pause
    expect(out.has('b')).toBe(false); // gave up after 3 tries: left for the next run, not "not found"
    expect(waits).toBe(3); // 1 for a, 2 for b
  });
  it('estimates a minute per 20 songs', () => {
    expect(lookupMinutes(1)).toBe(1);
    expect(lookupMinutes(41)).toBe(3);
  });
});

describe('linking and duplicate checks with Japan-store names', () => {
  const index = buildThemeIndex([show], () => [theme]);
  const english = item('e', 'Lantern of Blue', 'Mira Hoshi', { storeNames: { at: 1, trackId: 11, jp: { title: '青い灯', artist: '星ミラ' } } });

  it('links by the Japanese name when the English one matches nothing', () => {
    expect(linkItem({ ...english, storeNames: undefined }, index, new Map()).link?.state).toBe('unlinked');
    const linked = linkItem(english, index, new Map());
    expect(linked.link).toMatchObject({ state: 'linked', hits: [{ anilistId: 7001, slug: 'OP1' }] });
    expect(linked.title).toBe('Lantern of Blue'); // the playlist's own name is kept
  });

  it('tries the playlist artist first, then the Japanese one', () => {
    expect(storeNameRows(english).map((r) => [r.title, r.artist])).toEqual([['青い灯', 'Mira Hoshi'], ['青い灯', '星ミラ']]);
    expect(storeNameRows(item('n', 'X', 'Y'))).toEqual([]);
  });

  it('finds the playlist row by its Japanese name in the duplicate check', () => {
    const idx = indexRows(itemsAsRows([english]));
    const hit = findDuplicate(idx, { title: '青い灯', artist: '星ミラ', durationMs: 240_000 });
    expect(hit?.row.title).toBe('Lantern of Blue');
    expect(hit?.tier).toBe('duplicate');
  });
});

describe('the Apple Music lookup pass (library)', () => {
  it('looks unlinked songs up once, saves the names, and links again', async () => {
    const database = new CuratorDB(`test-apple-${Math.random().toString(36).slice(2)}`);
    await saveShows([show], 'someone', database);
    await database.themeLookups.put({ anilistId: 7001, status: 'found', themes: [theme], source: 'animethemes', fetchedAt: Date.now() });
    await database.playlistItems.bulkPut([item('e', 'Lantern of Blue', 'Mira Hoshi'), item('f', 'Unrelated Tune', 'Nobody', { position: 1 })]);
    const lib = playlistStore(database);
    let searches = 0;
    const deps = {
      search: async (term: string) => { searches++; return term.startsWith('Lantern') ? [track(11, 'Lantern of Blue', 'Mira Hoshi')] : []; },
      lookup: async () => [track(11, '青い灯', '星ミラ', 240_000, 'jp')],
    };
    const emptyCatalogue = (async () => new Response(JSON.stringify({ data: { animethemePagination: { data: [] }, artistPagination: { data: [] } } }), { status: 200 })) as unknown as typeof fetch;
    const labels = new Set<string>();

    expect(applePass.estimate!({ items: await lib.items(), focus: null })).toBe('~2 songs · about 1 min');
    const r = await lib.appleLookup({ deps, fetchImpl: emptyCatalogue, onProgress: (_d, _t, label) => labels.add(label) });
    expect(r).toEqual({ looked: 2, renamed: 1, linked: 1 });
    const [e, f] = await lib.items();
    expect(e!.storeNames?.jp).toEqual({ title: '青い灯', artist: '星ミラ' });
    expect(e!.link).toMatchObject({ state: 'linked', hits: [{ anilistId: 7001 }] });
    expect(f!.storeNames).toEqual(expect.objectContaining({ trackId: null, jp: null }));
    expect(labels).toContain('Looking songs up on Apple Music');

    // Looked up once: a second run asks nothing.
    await lib.appleLookup({ deps, fetchImpl: emptyCatalogue });
    expect(searches).toBe(2);
    expect(applePass.estimate!({ items: await lib.items(), focus: null })).toBeNull();
    database.close();
  });
});
