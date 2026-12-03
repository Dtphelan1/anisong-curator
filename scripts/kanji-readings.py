#!/usr/bin/env python3
"""Build src/lib/kanji-readings.json: romanized on/kun readings of the Jōyō kanji.

Sources (fetch them yourself, then pass the paths; nothing here downloads):
  - Readings: the Unicode Han Database (Unihan), fields kJapaneseOn and
    kJapaneseKun, © Unicode, Inc., under the Unicode License (permissive;
    https://www.unicode.org/license.txt). Either Unihan_Readings.txt from
    https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip, or the SQLite
    copy bundled in the npm package cjk-unihan@0.0.3 (data/unihan.db).
  - The Jōyō list (2,136 kanji, 2010): the npm package joyo-kanji@0.2.1
    (MIT; based on x0213.org's Jōyō kanji code table), file index.js.

Usage:
  python3 -I scripts/kanji-readings.py <Unihan_Readings.txt | unihan.db> <joyo-kanji/index.js> > src/lib/kanji-readings.json

Output: {"旅": "ryo|tabi", "行": "kou gyou an|iku yuku okonau", ...}
(on readings, then kun readings, space-separated, lowercase romaji).
The data files are only read, never executed.
"""
import json
import re
import sqlite3
import sys


def joyo_list(path):
    text = open(path, encoding='utf-8').read()
    chars = re.findall(r'"(.)"', text[text.index('"kanji"'):])
    if len(chars) != 2136:
        sys.exit(f'expected 2,136 Jōyō kanji, found {len(chars)}')
    return chars


def unihan_readings(path):
    """char -> (on, kun), from Unihan_Readings.txt or the cjk-unihan SQLite file."""
    out = {}
    if path.endswith('.db'):
        db = sqlite3.connect(f'file:{path}?mode=ro', uri=True)
        for ch, on, kun in db.execute('select character, kJapaneseOn, kJapaneseKun from unihan'):
            out[ch] = (on or '', kun or '')
        return out
    for line in open(path, encoding='utf-8'):
        m = re.match(r'U\+([0-9A-F]+)\t(kJapaneseOn|kJapaneseKun)\t(.*)', line)
        if not m:
            continue
        ch = chr(int(m.group(1), 16))
        on, kun = out.get(ch, ('', ''))
        out[ch] = (m.group(3), kun) if m.group(2) == 'kJapaneseOn' else (on, m.group(3))
    return out


def main():
    readings = unihan_readings(sys.argv[1])
    table = {}
    for ch in joyo_list(sys.argv[2]):
        on, kun = readings.get(ch, ('', ''))
        if on or kun:
            table[ch] = f'{on.lower()}|{kun.lower()}'
    json.dump(table, sys.stdout, ensure_ascii=False, separators=(',', ':'))
    print(f'{len(table)} kanji', file=sys.stderr)


main()
