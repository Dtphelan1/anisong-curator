// Synthetic titles only (CLAUDE.md): made-up songs shaped like real
// kanji-vs-romaji misses.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Show, Theme } from '../types';
import table from './kanji-readings.json';
import { hasKanji, loadKanjiReadings, readingSimilarity, setKanjiReadings } from './kanji';
import { buildThemeIndex, mapRow } from './tailInference';

describe('the readings table', () => {
  it('covers the Jōyō kanji with on and kun readings', () => {
    expect(Object.keys(table).length).toBeGreaterThan(2100);
    expect((table as Record<string, string>)['旅']).toBe('ryo|tabi');
  });
});

describe('readingSimilarity', () => {
  beforeAll(loadKanjiReadings);
  afterAll(() => setKanjiReadings(null));

  it('finds compound voicing (旅 + 人 → tabi-bito)', () => {
    expect(readingSimilarity('雪人の歌', 'Yukibito no Uta')).toBe(1);
  });
  it('reads a kun stem before okurigana (見る → mi + ru)', () => {
    expect(readingSimilarity('夢見る道', 'Yumemiru Michi')).toBe(1);
  });
  it('keeps unrelated titles low', () => {
    expect(readingSimilarity('雪人の歌', 'Hoshi no Michi')).toBeLessThan(0.5);
    expect(readingSimilarity('夢見る道', 'Kaze no Oto')).toBeLessThan(0.5);
  });
  it('is 0 without kanji, or before the table loads', () => {
    expect(hasKanji('ゆめ')).toBe(false);
    expect(readingSimilarity('ゆめ', 'Yume')).toBe(0);
    setKanjiReadings(null);
    expect(readingSimilarity('雪人の歌', 'Yukibito no Uta')).toBe(0);
  });
});

describe('the Japanese-script rule with kanji readings', () => {
  beforeAll(loadKanjiReadings);
  afterAll(() => setKanjiReadings(null));

  let songId = 100;
  const show = (anilistId: number, romaji: string): Show => ({
    anilistId, idMal: null, title: { romaji, english: null, native: null }, format: 'TV', season: null, seasonYear: 2020,
    airingStatus: 'FINISHED', coverImage: null, status: 'COMPLETED', score: 0, progress: 0, repeat: 0,
    completedAt: { year: 2020, month: 1, day: 1 }, startedAt: { year: 2020, month: 1, day: 1 }, updatedAt: 0, createdAt: 0,
  });
  const theme = (anilistId: number, slug: string, songTitle: string, id = songId++): Theme => ({
    slug, anilistId, kind: slug.startsWith('OP') ? 'OP' : 'ED', sequence: 1, songId: id, songTitle, songTitleNative: null,
    artists: ['Hana Mizuno'], artistsNative: [], episodes: null, appleMusicUrl: null, source: 'animethemes',
  });
  const a = show(31, 'Synthetic Snow Road');
  const b = show(32, 'Synthetic Snow Road Part 2');
  const themes = new Map<number, Theme[]>([
    [31, [theme(31, 'OP1', 'Yukibito no Uta'), theme(31, 'ED1', 'Hoshi no Michi'), theme(31, 'OP2', 'Yumemiru Michi')]],
    // The same OP reused by the next part, as a separate song entry with the same title.
    [32, [theme(32, 'OP1', 'Yumemiru Michi'), theme(32, 'ED1', 'Kaze no Oto')]],
  ]);
  const index = buildThemeIndex([a, b], (s) => themes.get(s.anilistId) ?? []);
  const row = (title: string) => ({ position: 1, title, artist: 'Hana Mizuno', album: '', durationMs: null });

  it('links a kanji title to the artist’s romaji-only song, as check-me', () => {
    const m = mapRow(row('雪人の歌'), index);
    expect(m.hits.map((h) => `${h.show.anilistId}:${h.theme.slug}`)).toEqual(['31:OP1']);
    expect(m.hits[0]!.confidence).toBeLessThan(0.8);
  });
  it('a reused song under two entries isn’t its own rival: both are linked', () => {
    const m = mapRow(row('夢見る道'), index);
    expect(m.hits.map((h) => `${h.show.anilistId}:${h.theme.slug}`).sort()).toEqual(['31:OP2', '32:OP1']);
  });
});
