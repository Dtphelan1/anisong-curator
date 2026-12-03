import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { Show } from '../types';
import {
  catalogLink, catalogLookup, mapArtistSearch, mapRowToCatalog, mapTitleSearch, searchArtist, searchTitle,
  type ArtistSearchResponse, type CatalogHit, type TitleSearchResponse,
} from './catalogSearch';
import { CuratorDB } from './db';
import { attentionItems, linkSummary } from './linkReview';
import {
  coverage, itemsAsRows, LINK_TRUSTED, LINKER_VERSION, needsLink, suggestLastShow, trustedKeys,
  type ItemLink, type LinkHit, type PlaylistItem,
} from './playlistLibrary';
import { hitLabel } from './usePlaylistLibrary';

/* All data below is synthetic: made-up shows, ids and songs in AnimeThemes' response shape. */

const anime = (id: number | null, title: string) => ({
  title: { romaji: title }, format: 'TV', year: 2020,
  resources: { nodes: id === null ? [] : [{ site: 'ANILIST', externalId: id }] },
});
const song = (id: number, romaji: string, artists: string[], native: string | null = null) => ({
  id, title: { romaji, native },
  performances: artists.map((a) => ({ as: null, artist: { name: { main: a, native: null } } })),
  resources: { nodes: [] },
});
const theme = (slug: string, s: ReturnType<typeof song>, a: ReturnType<typeof anime> | null) => ({
  slug, type: slug.slice(0, 2), sequence: Number(slug.slice(2)) || 1, song: s,
  animethemeentries: [{ episodes: '1-12', version: 1 }], anime: a,
});
const titleBody = (...themes: ReturnType<typeof theme>[]): TitleSearchResponse => ({ data: { animethemePagination: { data: themes } } } as TitleSearchResponse);
const artistBody = (songs: (ReturnType<typeof song> & { animethemes: Omit<ReturnType<typeof theme>, 'song'>[] })[]): ArtistSearchResponse =>
  ({ data: { artistPagination: { data: [{ performances: songs.map((s) => ({ song: s })) }] } } } as ArtistSearchResponse);

const SKY = song(9001, 'Skyline Crossing', ['Mira Hoshi']);
const SKY_SHOW = anime(5001, 'Synthetic Sky Online');
const row = (title: string, artist: string, album = '') => ({ position: 1, title, artist, album, durationMs: 240_000 });
const listShow = (id: number, status: Show['status'] = 'COMPLETED'): Show => ({
  anilistId: id, idMal: null, title: { romaji: `Listed ${id}`, english: null, native: null }, format: 'TV', season: null, seasonYear: 2020,
  airingStatus: 'FINISHED', coverImage: null, status, score: 0, progress: 0, repeat: 0,
  completedAt: { year: 2024, month: 1, day: 1 }, startedAt: { year: null, month: null, day: null }, updatedAt: 0, createdAt: 0,
});

describe('catalogue responses', () => {
  it('maps title-search themes, keyed by AniList id; skips anime AniList doesn’t know', () => {
    const hits = mapTitleSearch(titleBody(theme('OP1', SKY, SKY_SHOW), theme('ED1', SKY, anime(null, 'No AniList'))));
    expect(hits).toHaveLength(1);
    expect(hits[0]!.show).toEqual({ anilistId: 5001, title: 'Synthetic Sky Online', format: 'TV', year: 2020 });
    expect(hits[0]!.theme).toMatchObject({ slug: 'OP1', kind: 'OP', songId: 9001, songTitle: 'Skyline Crossing', artists: ['Mira Hoshi'], anilistId: 5001 });
  });

  it('flattens an artist’s songs into their themes', () => {
    const { animethemes: _, ...s } = { ...song(9002, 'Tabibito no Uta', ['Yui Oohara']), animethemes: [] };
    const hits = mapArtistSearch(artistBody([{ ...s, animethemes: [{ slug: 'OP1', type: 'OP', sequence: 1, animethemeentries: [], anime: anime(5002, 'Synthetic Journey') }] }]));
    expect(hits.map((h) => [h.show.anilistId, h.theme.slug, h.theme.songTitle])).toEqual([[5002, 'OP1', 'Tabibito no Uta']]);
  });

  it('searches the core title and the first credited artist', () => {
    expect(searchTitle('Skyline Crossing (TV Size)')).toBe('Skyline Crossing');
    expect(searchTitle('Sparkle - Movie Ver.')).toBe('Sparkle');
    expect(searchTitle('Love Trap (feat. Someone)')).toBe('Love Trap');
    expect(searchArtist('Mira Hoshi & Other Singer')).toBe('Mira Hoshi');
    expect(searchArtist('Some Character (CV: Real Person)')).toBe('Some Character');
  });
});

describe('judging a row against catalogue results (the watch-list rules)', () => {
  const results: CatalogHit[] = mapTitleSearch(titleBody(theme('OP1', SKY, SKY_SHOW)));

  it('accepts a title + artist match, marked off-list when the show isn’t on the list', () => {
    const m = mapRowToCatalog(row('Skyline Crossing', 'Mira Hoshi'), results, new Map());
    expect(m.hits).toHaveLength(1);
    expect(m.hits[0]).toMatchObject({ themeKey: 'song:9001', anilistId: 5001, slug: 'OP1', offList: { title: 'Synthetic Sky Online', song: 'Skyline Crossing' } });
    expect(m.hits[0]!.confidence).toBeGreaterThanOrEqual(LINK_TRUSTED);
  });

  it('is not off-list when the show is on the list; Planning is noted', () => {
    expect(mapRowToCatalog(row('Skyline Crossing', 'Mira Hoshi'), results, new Map([[5001, listShow(5001)]])).hits[0]!.offList).toBeUndefined();
    expect(mapRowToCatalog(row('Skyline Crossing', 'Mira Hoshi'), results, new Map([[5001, listShow(5001, 'PLANNING')]])).hits[0]!.offList?.planned).toBe(true);
  });

  it('rejects title-only junk: the title search matches words, not artists', () => {
    const junk = mapTitleSearch(titleBody(
      theme('ED1', song(9003, 'Strategic Love Comedy Ending', ['Other Singer']), anime(5003, 'Synthetic Romcom')),
      theme('OP1', song(9004, 'Comedy of Errors Overture', ['Another Band']), anime(5004, 'Synthetic Farce')),
    ));
    expect(mapRowToCatalog(row('Comedy', 'Real Artist'), junk, new Map()).hits).toEqual([]);
  });
});

describe('catalogLookup: title, then artist, cached', () => {
  it('falls back to the artist search, and caches both queries', async () => {
    const database = new CuratorDB(`test-cat-${Math.random().toString(36).slice(2)}`);
    const calls: string[] = [];
    const fetchImpl = (async (_u: string, init?: RequestInit) => {
      const { query, variables } = JSON.parse(String(init?.body));
      calls.push(`${query.includes('artistPagination') ? 'artist' : 'title'}:${variables.s}`);
      const body = query.includes('artistPagination')
        ? artistBody([{ ...song(9005, 'Kaze no Michi', ['Yui Oohara']), animethemes: [{ slug: 'ED1', type: 'ED', sequence: 1, animethemeentries: [], anime: anime(5005, 'Synthetic Road') }] }])
        : titleBody(theme('OP1', song(9006, 'Kaze no Uta', ['Somebody Else']), anime(5006, 'Synthetic Wind')));
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    const r = row('Kaze no Michi', 'Yui Ohara');
    const m = await catalogLookup(r, new Map(), { fetchImpl, database });
    expect(calls).toEqual(['title:Kaze no Michi', 'artist:Yui Ohara']);
    expect(m.hits[0]).toMatchObject({ anilistId: 5005, slug: 'ED1', offList: { title: 'Synthetic Road' } });
    await catalogLookup(r, new Map(), { fetchImpl, database });
    expect(calls).toHaveLength(2); // both answered from the cache
    database.close();
  });
});

/* ---------------- the library with off-list links ---------------- */

const offHit: LinkHit = { themeKey: 'song:9001', anilistId: 5001, slug: 'OP1', offList: { title: 'Synthetic Sky Online', format: 'TV', year: 2020, song: 'Skyline Crossing', artists: ['Mira Hoshi'] } };
const onHit: LinkHit = { themeKey: 'song:42', anilistId: 7, slug: 'ED1' };
const item = (id: string, position: number, link: ItemLink | null): PlaylistItem => ({
  id, title: id, artist: 'A', album: '', durationMs: null, position, origin: 'import', firstSeenAt: 0,
  trackId: null, addedBatch: null, addedAt: null, link,
  anilistIds: link?.state === 'linked' ? link.hits.map((h) => h.anilistId!) : [],
});
const viaCatalog = (h: LinkHit, confidence = 0.92): ItemLink => ({ state: 'linked', via: 'catalog', hits: [h], confidence, at: 0, v: LINKER_VERSION });

describe('off-list links in the library', () => {
  const off = item('off', 1, viaCatalog(offHit));
  const on = item('on', 0, { state: 'linked', via: 'fuzzy', hits: [onHit], confidence: 0.9, at: 0, v: LINKER_VERSION });

  it('count for duplicate checks', () => {
    expect(trustedKeys(off)).toEqual(['song:9001']);
    expect(itemsAsRows([on, off])[1]!.themeKeys).toEqual(['song:9001']);
  });

  it('don’t count for coverage or "suggest last show"', () => {
    expect(coverage([on, off], new Map([[7, 2]])).has(5001)).toBe(false);
    const shows = [listShow(7), { ...listShow(5001), completedAt: { year: 2030, month: 1, day: 1 } }];
    // Even if the off-list show is newer in the list's terms, the suggestion comes from the on-list link.
    expect(suggestLastShow([on, off], shows)?.anilistId).toBe(7);
  });

  it('survive the watch-list linker except a full relink', () => {
    expect(needsLink(off, 'new')).toBe(false);
    expect(needsLink(off, 'unlinked')).toBe(false);
    expect(needsLink({ ...off, link: { ...viaCatalog(offHit), v: 0 } }, 'new')).toBe(false);
    expect(needsLink(off, 'all')).toBe(true);
  });

  it('say the show isn’t on your list; a show added since reads like any other', () => {
    expect(hitLabel(offHit, new Map())).toBe('Synthetic Sky Online · Opening 1 · not on your AniList list');
    expect(hitLabel(offHit, new Map([[5001, listShow(5001, 'PLANNING')]]))).toBe('Synthetic Sky Online · Opening 1 · on your Planning list');
    expect(hitLabel(offHit, new Map([[5001, listShow(5001)]]))).toBe('Listed 5001 · Opening 1');
  });

  it('a weak catalogue link asks for a call, and isn’t trusted yet', () => {
    const weak = item('weak', 2, viaCatalog(offHit, 0.7));
    expect(attentionItems([weak]).map((a) => a.kind)).toEqual(['weak']);
    expect(linkSummary([weak]).trusted).toBe(0);
    expect(linkSummary([off]).trusted).toBe(1);
  });
});

describe('catalogLink', () => {
  const nearest = (c: number) => ({ ...onHit, confidence: c });
  it('links via the catalogue', () => {
    const l = catalogLink(null, { hits: [{ ...offHit, confidence: 0.92 }], nearest: null }, 5);
    expect(l).toEqual({ state: 'linked', via: 'catalog', hits: [offHit], confidence: 0.92, at: 5, v: LINKER_VERSION });
  });
  it('replaces the guess only with a better one, else leaves the item alone', () => {
    const prev: ItemLink = { state: 'unlinked', nearest: nearest(0.5), at: 0, v: LINKER_VERSION };
    expect(catalogLink(prev, { hits: [], nearest: nearest(0.4) })).toBeNull();
    expect(catalogLink(prev, { hits: [], nearest: nearest(0.55) }, 1)).toMatchObject({ state: 'unlinked', nearest: { confidence: 0.55 } });
    expect(catalogLink(prev, { hits: [], nearest: null })).toBeNull();
  });
  it('never stores a guess at a show off the list (same-title songs by other artists)', () => {
    expect(catalogLink(null, { hits: [], nearest: { ...offHit, confidence: 0.77 } })).toBeNull();
  });
});
