#!/usr/bin/env python3
"""
untranslated_notes.py — the huts' booking-form notes ("Note from the hut") that
still show in the hut's own words in one of the site's languages, because
data/hut_note_translations.json has no translation of their current text.

fetch_availability.py adds our translations to public/availability.json on
every run, matched on the SHA-256 of the hut's German (or first) text. When a
hut changes its note, the old translation no longer matches and the note shows
as the hut wrote it until a new one is added here. Notes under three words are
left out: the site doesn't show them.

    python3 scripts/untranslated_notes.py

To add one: an entry keyed by the "key" printed below, with "src_lang",
"src_start" (the first 60 characters, for people reading the file) and the
missing languages. The next availability run picks it up.
"""

import json
from pathlib import Path

from fetch_availability import NOTE_TR, SITE_LANGS, note_key

ROOT = Path(__file__).resolve().parent.parent
AVAIL = ROOT / "public" / "availability.json"
HUTS = ROOT / "public" / "huts.json"


def main():
    avail = json.loads(AVAIL.read_text(encoding="utf-8"))["huts"]
    tr = json.loads(NOTE_TR.read_text(encoding="utf-8")) if NOTE_TR.exists() else {}
    names = {str(h.get("hr_hut_id")): h["name"] for h in json.loads(HUTS.read_text(encoding="utf-8")) if h.get("hr_hut_id")}
    todo = {}
    for hid, rec in avail.items():
        note = {c: v for c, v in (rec.get("note") or {}).items() if c not in (rec.get("note_ours") or [])}
        if not note:
            continue
        src = note.get("de") or next(iter(note.values()))
        if len(src.split()) < 3:
            continue
        have = set(note) | {c for c in SITE_LANGS if (tr.get(note_key(note)) or {}).get(c)}
        missing = [c for c in SITE_LANGS if c not in have]
        if missing:
            todo.setdefault(note_key(note), (src, missing, []))[2].append(names.get(hid, hid))
    if not todo:
        print("Every note shows in every language.")
        return
    for key, (src, missing, huts) in todo.items():
        print(f"{', '.join(huts)} — missing {', '.join(missing)}\n  key {key}\n  {src}\n")
    print(f"{len(todo)} notes to translate")


if __name__ == "__main__":
    main()
