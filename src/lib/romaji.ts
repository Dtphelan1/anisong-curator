/**
 * Dependency-free kana → romaji (Hepburn-ish), for comparing a Japanese-script
 * playlist title with a romaji-only theme title. Kanji pass through untouched,
 * so kanji-heavy titles only get partial similarity; that's intended (the
 * caller treats a weak result as a guess, not a link).
 */

const BASE: Record<string, string> = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o',
  か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko', が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so', ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to', だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
  は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho', ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
  ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo',
  や: 'ya', ゆ: 'yu', よ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
  わ: 'wa', ゐ: 'i', ゑ: 'e', を: 'o', ん: 'n', ゔ: 'vu',
  ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o',
};

/** Two-kana combinations (small ya/yu/yo and katakana loanword vowels). */
const DIGRAPH: Record<string, string> = {
  きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo', ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
  しゃ: 'sha', しゅ: 'shu', しょ: 'sho', じゃ: 'ja', じゅ: 'ju', じょ: 'jo', しぇ: 'she', じぇ: 'je',
  ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho', ちぇ: 'che',
  にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo', ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo',
  びゃ: 'bya', びゅ: 'byu', びょ: 'byo', ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo',
  みゃ: 'mya', みゅ: 'myu', みょ: 'myo', りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo',
  ふぁ: 'fa', ふぃ: 'fi', ふぇ: 'fe', ふぉ: 'fo', てぃ: 'ti', でぃ: 'di', とぅ: 'tu', どぅ: 'du',
  うぃ: 'wi', うぇ: 'we', うぉ: 'wo', ゔぁ: 'va', ゔぃ: 'vi', ゔぇ: 've', ゔぉ: 'vo', つぁ: 'tsa',
};

/** Katakana → hiragana (same table), leaving everything else as is. */
function toHiragana(s: string): string {
  return s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/** "オンリー" → "onrii", "旅人の唄" → "旅人no唄". Kanji and Latin pass through. */
export function kanaToRomaji(input: string): string {
  const s = toHiragana(input.normalize('NFKC'));
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    const pair = s.slice(i, i + 2);
    if (DIGRAPH[pair]) { out += DIGRAPH[pair]; i++; continue; }
    if (c === 'っ') {
      // Small tsu doubles the next consonant ("kitto").
      const next = DIGRAPH[s.slice(i + 1, i + 3)] ?? BASE[s[i + 1] ?? ''];
      out += next ? next[0] === 'c' ? 't' : next[0] : '';
      continue;
    }
    if (c === 'ー') { out += out.slice(-1).match(/[aeiou]/) ? out.slice(-1) : ''; continue; }
    out += BASE[c] ?? c;
  }
  return out;
}

const KANA = /[ぁ-ゖァ-ヺ]/;
export const hasKana = (s: string) => KANA.test(s);
const JAPANESE = /[ぁ-ゖァ-ヺ㐀-鿿]/;
export const hasJapanese = (s: string) => JAPANESE.test(s);

/**
 * A spelling-tolerant key for romaji: long vowels folded (ou/oo/ō → o,
 * uu/ū → u, ei kept), particles を/は spelled o/wa either way, punctuation
 * and spaces dropped. "Tabibito no Uta" and "tabibitonouta" agree.
 */
export function romajiKey(s: string): string {
  return s
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ぁ-ヿ㐀-鿿]+/g, '')
    .replace(/ou|oo/g, 'o')
    .replace(/uu/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/ii/g, 'i')
    .replace(/ee/g, 'e');
}

/**
 * Consonant skeleton for katakana loanwords vs their English spelling
 * ("ムーンリアライズ" muunriaraizu ↔ "Moon Realize"): vowels and y/h/w
 * dropped, l → r, v → b, doubled letters folded.
 */
export function skeleton(s: string): string {
  return romajiKey(s)
    .replace(/[^a-z]/g, '')
    .replace(/l/g, 'r')
    .replace(/v/g, 'b')
    .replace(/[aeiouyhw]/g, '')
    .replace(/(.)\1+/g, '$1');
}
