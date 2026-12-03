// Synthetic shows, themes and playlist rows only (CLAUDE.md): the titles are
// made up, shaped like the real misses the check-me rules are for.
import { describe, expect, it } from 'vitest';
import type { Show, Theme } from '../types';
import { LINK_TRUSTED } from './playlistLibrary';
import type { PlaylistRow } from './playlistImport';
import { DEFAULT_ORDER, orderShows } from './ordering';
import { aliasArtistSim, artistAgreement, artistKeys, buildThemeIndex, CHECK_ME, inferTail, mapRow, swappedArtistKeys, worthGuessing } from './tailInference';
import { kanaToRomaji, romajiKey, skeleton } from './romaji';

let songId = 1;
const show = (anilistId: number, romaji: string): Show => ({
  anilistId, idMal: null, title: { romaji, english: null, native: null }, format: 'TV', season: null, seasonYear: 2024,
  airingStatus: 'FINISHED', coverImage: null, status: 'COMPLETED', score: 0, progress: 12, repeat: 0,
  completedAt: { year: 2024, month: 1, day: anilistId % 28 + 1 }, startedAt: { year: 2023, month: 10, day: 1 }, updatedAt: anilistId, createdAt: 0,
});
const theme = (anilistId: number, slug: string, songTitle: string, artists: string[] = [], native: string | null = null, sameSongAs?: number): Theme => ({
  slug, anilistId, kind: slug.startsWith('ED') ? 'ED' : 'OP', sequence: 1, songId: sameSongAs ?? songId++, songTitle, songTitleNative: native,
  artists, artistsNative: [], episodes: null, appleMusicUrl: null, source: 'animethemes',
});
const row = (title: string, artist: string, album = ''): PlaylistRow => ({ position: 1, title, artist, album, durationMs: null });

const SHOWS = [show(1, 'Lantern Club'), show(2, 'Moonlit School'), show(3, 'Halo Online'), show(4, 'Kite Story'), show(5, 'Kite Story Movie'),
  show(6, 'Wandering Isekai'), show(7, 'Stray Gods'), show(8, 'Generic Heroes'), show(9, 'Sea Story')];
const THEMES: Record<number, Theme[]> = {
  1: [theme(1, 'OP1', 'Blue Lantern Parade'), theme(1, 'ED1', 'Again')],
  2: [theme(2, 'ED1', 'Moonlit Window', ['Hikaru Toono'])],
  3: [theme(3, 'OP1', 'INTERNET HALO', ['Character-chan']), theme(3, 'OP1-BD', 'INTERNET HALO', ['Character-chan'])],
  4: [theme(4, 'OP1', 'Paper Kite Garden', ['Band A'])],
  5: [theme(5, 'ED1', 'Paper Kite Garden', ['Band B'])],
  6: [theme(6, 'OP1', 'Tabibito no Uta', ['Yuuka Oohara']), theme(6, 'ED1', 'Mamoritai Mono', ['Yuuka Oohara']), theme(6, 'ED2', 'Kaze to Yuku Michi', ['Yuuka Oohara'])],
  7: [theme(7, 'ED1', 'Moon Realize', ['Tiara']), theme(7, 'ED2', 'Savanna', ['Tiara'])],
  8: [theme(8, 'OP1', 'Lanterns')],
  9: [theme(9, 'ED1', 'Koi no Yukue')],
};
const index = buildThemeIndex(SHOWS, (s) => THEMES[s.anilistId] ?? []);
const linked = (r: PlaylistRow) => mapRow(r, index).hits.map((h) => `${h.show.anilistId}:${h.theme.slug}`);

describe('romaji helpers', () => {
  it('reads kana as romaji; kanji pass through', () => {
    expect(kanaToRomaji('オンリー')).toBe('onrii');
    expect(kanaToRomaji('ムーンリアライズ')).toBe('muunriaraizu');
    expect(kanaToRomaji('きっと')).toBe('kitto');
    expect(kanaToRomaji('まっちゃ')).toBe('matcha');
    expect(kanaToRomaji('旅人の唄')).toBe('旅人no唄');
  });
  it('folds long vowels and loanword spellings', () => {
    expect(romajiKey('Yuuka Oohara')).toBe(romajiKey('Yuuka Ohara'));
    expect(romajiKey('Rentarou Family')).toBe(romajiKey('Rentaro Family'));
    expect(skeleton('muunriaraizu')).toBe(skeleton('Moon Realize'));
  });
  it('compares artists through (CV: …) credits and romanization', () => {
    expect(artistKeys(['Anna Yanami (CV: Hikaru Tono)']).sort()).toEqual(['annayanami', 'hikarutono']);
    expect(aliasArtistSim(artistKeys(['Anna Yanami (CV: Hikaru Tono)']), artistKeys(['Hikaru Toono']))).toBe(1);
    expect(aliasArtistSim(artistKeys(['Someone Else']), artistKeys(['Hikaru Toono']))).toBeLessThan(0.5);
  });
});

describe('check-me rules', () => {
  it('the same title by the same artist under another romanization or a (CV: …) credit', () => {
    const m = mapRow(row('Moonlit Window', 'Anna Yanami (CV: Hikaru Tono)'), index);
    expect(m.hits.map((h) => `${h.show.anilistId}:${h.theme.slug}`)).toEqual(['2:ED1']);
    expect(m.hits[0]).toMatchObject({ rule: 'alias-artist' });
    expect(m.hits[0]!.confidence).toBeLessThanOrEqual(CHECK_ME);
    expect(m.hits[0]!.confidence).toBeLessThan(LINK_TRUSTED);
  });

  it('a distinctive title when the theme has no artist on record', () => {
    const m = mapRow(row('Blue Lantern Parade', 'Some Singer'), index);
    expect(m.hits.map((h) => h.rule)).toEqual(['title-only']);
    expect(m.hits[0]!.confidence).toBeLessThan(LINK_TRUSTED);
    expect(linked(row('Koi no Yukue', 'Akari Somebody'))).toEqual(['9:ED1']);
  });

  it('a long title credited to someone else (a character, a producer), with one show’s variants counted once', () => {
    expect(linked(row('INTERNET HALO', 'Producer +81'))).toEqual(['3:OP1', '3:OP1-BD']);
  });

  it('never links generic or one-word titles, ambiguous titles, or covers on the title alone', () => {
    for (const r of [
      row('Again', 'Someone'), // generic
      row('Lanterns', 'Some Band'), // one English word: a guess, not a link
      row('Paper Kite Garden', 'Orchestra Zed'), // two different songs on the list
      row('Blue Lantern Parade (from "Lantern Club")', 'Cover Singer'), // cover
      row('Blue Lantern Parade (Karaoke Version)', 'Karaoke Co'),
    ]) {
      const m = mapRow(r, index);
      expect(m.hits, r.title).toEqual([]);
    }
    expect(mapRow(row('Lanterns', 'Some Band'), index).nearest).toMatchObject({ show: { anilistId: 8 } });
  });

  it('a Japanese-script title against romaji-only themes, anchored on the artist', () => {
    const m = mapRow(row('守りたいもの', 'Yuuka Ohara'), index);
    expect(m.hits.map((h) => `${h.show.anilistId}:${h.theme.slug}`)).toEqual(['6:ED1']);
    expect(m.hits[0]).toMatchObject({ rule: 'script' });
    expect(m.hits[0]!.confidence).toBeLessThan(LINK_TRUSTED);
    expect(linked(row('ムーンリアライズ', 'Tiara'))).toEqual(['7:ED1']);
    expect(linked(row('サバンナ', 'Tiara'))).toEqual(['7:ED2']);
  });

  it('a kanji-heavy title stays unlinked: the reading can’t tell the artist’s songs apart', () => {
    expect(linked(row('旅人の唄', 'Yuuka Ohara'))).toEqual([]);
    // Another artist with the same script: no anchor, no link.
    expect(linked(row('守りたいもの', 'Somebody Else'))).toEqual([]);
  });

  it('check-me links are no evidence for the last-show suggestion', () => {
    const ordered = orderShows(SHOWS, { ...DEFAULT_ORDER, direction: 'asc' });
    const r = inferTail({ rows: [row('Blue Lantern Parade', 'Some Singer')], index, ordered, direction: 'asc' });
    expect(r.suggestion).toBeNull();
    expect(r.unmatched).toBe(1);
  });
});

describe('artist name order (last resort)', () => {
  const keys = (n: string) => ({ keys: artistKeys([n]), swapped: swappedArtistKeys([n]) });
  it('swaps two-word romanized names only', () => {
    expect(swappedArtistKeys(['Nagi Yanagi'])).toEqual(['yanaginagi']);
    expect(swappedArtistKeys(['yanaginagi', 'Official HIGE DANdism', 'キタニタツヤ'])).toEqual([]);
  });
  it('lifts family-name-first credits over the agreement bar', () => {
    for (const [a, b] of [['yanaginagi', 'Nagi Yanagi'], ['Ohara Yuiko', 'Yuiko Oohara'], ['Aoi Eir', 'Eir Aoi']] as const) {
      expect(aliasArtistSim(artistKeys([a]), artistKeys([b]))).toBeLessThan(0.9);
      expect(artistAgreement(keys(a), keys(b))).toBe(1);
    }
  });
  it('is not tried when the names already agree, and never helps unrelated names', () => {
    expect(artistAgreement(keys('Tatsuya Kitani'), keys('Kitani Tatsuya'))).toBeCloseTo(aliasArtistSim(artistKeys(['Tatsuya Kitani']), artistKeys(['Kitani Tatsuya'])));
    expect(artistAgreement(keys('Mika Nakashima'), keys('Nana Mizuki'))).toBeLessThan(0.5);
  });
});

describe('the floor for "nearest" guesses', () => {
  const h = (titleSim: number, artistSim: number, mentionsShow = false) => ({ titleSim, artistSim, mentionsShow });
  it('keeps guesses with evidence', () => {
    expect(worthGuessing(h(0.53, 0.95))).toBe(true); // a longer variant title, artists agree
    expect(worthGuessing(h(0.5, 0.74))).toBe(true); // a translated title, artist close
    expect(worthGuessing(h(0.77, 0.5))).toBe(true); // a romanization variant, no artist on record
    expect(worthGuessing(h(1, 0))).toBe(true); // exact title, artist credited under another name
    expect(worthGuessing(h(0.5, 0, true))).toBe(true); // the show is named in the title or album
  });
  it('drops letter overlap without evidence', () => {
    expect(worthGuessing(h(0.6, 0.5))).toBe(false);
    expect(worthGuessing(h(0.71, 0.5))).toBe(false);
    expect(worthGuessing(h(0.89, 0))).toBe(false); // near title, a different artist
    expect(worthGuessing(h(0.71, 0.12))).toBe(false);
  });
  it('mapRow shows no guess for a title that only shares letters', () => {
    const s = show(901, 'Synthetic Floor Show');
    const idx = buildThemeIndex([s], () => [theme(901, 'OP1', 'Shout Away', ['Some Band']), theme(901, 'ED1', 'Shougeki Kaze', [])]);
    expect(mapRow(row('Pout Away', 'Other Singer'), idx).nearest).toBeNull();
    expect(mapRow(row('Shogeki Kaze', 'Someone'), idx).nearest?.theme.songTitle).toBe('Shougeki Kaze');
  });
});
