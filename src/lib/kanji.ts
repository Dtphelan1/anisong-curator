/**
 * Kanji readings, to compare a Japanese title with a romaji one
 * (旅人の唄 ~ "Tabibito no Uta") when a song's two names are in different
 * scripts and nothing else bridges them.
 *
 * The table (kanji-readings.json, built by scripts/kanji-readings.py) holds
 * the on and kun readings of the 2,136 Jōyō kanji from the Unicode Han
 * Database (Unihan, kJapaneseOn / kJapaneseKun; © Unicode, Inc., Unicode
 * License V3; the full notice is in THIRD_PARTY_NOTICES.md). It's ~23 KB
 * gzipped and loaded on demand, only when linking.
 *
 * A dictionary would pick one reading per word, and song titles love unusual
 * ones (来れ read "kitare"). Here every reading is a candidate: the target is
 * one of a handful of romaji titles (an artist's songs), so the question is
 * only whether SOME reading of the title matches one of them. A beam search
 * builds readings left to right, guided by the target, with compound voicing
 * (旅 + 人 → tabi-bito) and okurigana stems (行く → i + ku).
 */
import { dice } from './matcher';
import { kanaToRomaji, romajiKey } from './romaji';

let table: Record<string, string> | null = null;

/** Load the readings table (once). Linking awaits this before it runs. */
export async function loadKanjiReadings(): Promise<void> {
  if (!table) table = (await import('./kanji-readings.json')).default as Record<string, string>;
}

/** For tests: use this table instead. */
export function setKanjiReadings(t: Record<string, string> | null): void {
  table = t;
}

export const kanjiReadingsLoaded = () => table !== null;

const KANJI = /[㐀-鿿々]/;
const KANA = /[ぁ-ゖァ-ヺー]/;
export const hasKanji = (s: string) => KANJI.test(s);

/** Rendaku: the first consonant of a non-initial compound part may voice (hito → bito). */
const VOICED: [RegExp, string[]][] = [
  [/^k/, ['g']], [/^sh/, ['j']], [/^s/, ['z']], [/^ch/, ['j']], [/^ts/, ['z']], [/^t/, ['d']], [/^h/, ['b', 'p']], [/^f/, ['b', 'p']],
];
function voiced(r: string): string[] {
  for (const [re, subs] of VOICED) if (re.test(r)) return subs.map((s) => r.replace(re, s));
  return [];
}

/** A kun reading without its last mora, for okurigana written in kana after it (iku → i, kitaru → kita). */
function stem(r: string): string | null {
  const m = r.match(/^(.+?)(?:[^aeiou]*[aeiou]|n)$/);
  return m && m[1]!.length >= 1 ? m[1]! : null;
}

/** Reading options for one kanji, in context. */
function options(ch: string, compoundPart: boolean, okurigana: boolean): string[] {
  if (ch === '々') return [];
  const entry = table?.[ch];
  if (!entry) return [ch];
  const [on = '', kun = ''] = entry.split('|');
  const ons = on.split(' ').filter(Boolean);
  const kuns = kun.split(' ').filter(Boolean);
  const out = new Set<string>([...kuns, ...ons]);
  if (okurigana) for (const k of kuns) { const s = stem(k); if (s) out.add(s); }
  if (compoundPart) for (const r of [...out]) for (const v of voiced(r)) out.add(v);
  return [...out];
}

type Piece = string[];

/** The title as a sequence of pieces: fixed romaji for kana and other text, reading options for each kanji. */
function pieces(title: string): Piece[] {
  const s = title.normalize('NFKC');
  const out: Piece[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (KANJI.test(c)) {
      const prevKanji = i > 0 && KANJI.test(s[i - 1]!);
      const nextKana = i + 1 < s.length && KANA.test(s[i + 1]!);
      // 々 repeats the previous kanji's options.
      if (c === '々') out.push(out[out.length - 1] ?? ['']);
      else out.push(options(c, prevKanji, nextKana));
      i++;
      continue;
    }
    let j = i;
    while (j < s.length && !KANJI.test(s[j]!)) j++;
    const run = s.slice(i, j);
    out.push([KANA.test(run) ? kanaToRomaji(run) : run]);
    i = j;
  }
  return out;
}

/**
 * The best similarity (0–1) between some reading of `title` and `target`
 * (a romaji title), as dice() on folded romaji. 0 when the table isn't
 * loaded or the title has no kanji.
 */
export function readingSimilarity(title: string, target: string, beam = 48): number {
  if (!table || !hasKanji(title)) return 0;
  const goal = romajiKey(target);
  if (!goal) return 0;
  let partial = [''];
  for (const piece of pieces(title)) {
    const next = new Set<string>();
    for (const p of partial) for (const o of piece) next.add(p + o);
    // Keep the partial readings closest to the target's start of the same length.
    partial = [...next]
      .map((p) => { const k = romajiKey(p); return { p, s: k ? dice(k, goal.slice(0, Math.max(k.length, 2))) : 0 }; })
      .sort((a, b) => b.s - a.s)
      .slice(0, beam)
      .map((x) => x.p);
  }
  return Math.max(0, ...partial.map((p) => dice(romajiKey(p), goal)));
}
