#!/usr/bin/env python3
"""
fetch_availability.py — build public/availability.json, a compact daily snapshot
of bed availability for every bookable hut, split by room type.

Room types across huts are messy (Matratzenlager, Mehrbettzimmer, Zweierzimmer,
Dormitory, Double room, …), so we normalise every category into three buckets:
  index 0 = dormitory   (Matratzenlager / mass sleeping)
  index 1 = shared room (Mehrbettzimmer / multi-bed rooms)
  index 2 = private     (double / single / family rooms)

The classification happens here, once, from each hut's hr_bed_categories in
huts.json — the app just reads the numbers.

Run from the project root:  python3 scripts/fetch_availability.py

Format (2, packed to keep the file small: Elly, 21 Dec):
  { "generated": "...Z", "window_days": 120, "format": 2, "from": "2026-09-01",
    "huts": { "491": { "cap": 89, "caps": [50,16,6],
                       "days": [[15,4,2], 0, [12,4,0], ...] } } }
  days is one entry a night from "from" (the day the bot ran): [dorm, shared,
  private] free beds on an open night, 0 for a closed one, up to the hut's last
  open night. caps is the same three buckets' total capacity. src/avail.js
  unpack turns days back into { "2026-09-01": [15,4,2], ... } (absent = closed)
  when the file is read, and also takes the older shape, which is already that.

Some huts also take online bookings on nights without a host, when only the
winter room is open (hut-reservation.org: hutStatus "UNSERVICED"). Those
nights go in "wr": { "2026-11-21": 28, ... }, the free beds that night, and
"wrcap" is the most beds the winter room has shown. A hut whose winter room
never has a bed free gets neither: it can't be booked that way. Nor does a hut
set to "winter_room_online": false in data/overrides.json, checked by hand
because what the booking system sells on those nights isn't a place to sleep
(Freschenhaus: an emergency shelter with cots, its winter room is booked by
email).
src/avail.js reads both for the app and the pages.

Some serviced nights offer no beds online: hut-reservation.org lists them as
"SERVICED" with totalSleepingPlaces 0 (its calendar says "CLOSED", or "FULL"
with no places). Bookings not open yet (Adamekhütte, 11 June to 23 September
2027), a weekly rest day, a blocked week. They are neither full nor closed, so
they go in "offline": [[from, to], ...], both nights included, and never in
"days" (Elly, 21 Dec: whole summers showed as "Full"). src/avail.js notOnline
reads them: "not online" on the hut pages, "Not bookable online for these
dates" in the lists.

Past the window, the summer nights hut-reservation.org already shows are kept
too (1 May to 30 October, as in src/season.js: the calendars offer no others),
and "until" is the last of them, e.g. "2027-09-30". A hut's nights up to its
"until" are known (absent = closed); past it they aren't published yet, and the
pages say so rather than guess a date (Elly, 20 Dec: Hofpürglhütte took
bookings from 27 May while the planner said "published on 29 Jan").

A hut with no free bed in the window gets "later": its first night after the
window with free beds ("2027-06-12"), and "later_beds", that night's [dorm,
shared, private], when the calendar feed already shows one (hut-reservation.org
opens some huts' summer early). The pages then say "Available from 12.06.2027"
instead of "No open dates in the next months". Closures checked by hand apply
to it too. Such a hut's nights around that date (from the start of its month
or week to six weeks on, full ones as [0,0,0], absent = closed) go in
public/availability_later.json, which only the hut pages' build reads, so the
hut page can show its calendar from then (Elly, 19 Dec). The app never loads
it, so availability.json stays small.

The booking form's own word on each hut, read for its next open night (or
tomorrow when nothing is open) from hutStatus, the call the form makes once
you pick dates:
  - "note": the hut's message there, per language ({"de": ..., "en": ...}),
    e.g. "Winterpause 2026/27" or what its winter room has. The pop-ups and
    hut pages show it as "Note from the hut".
    Our translations into the site's other languages are added from
    data/hut_note_translations.json, matched on the exact text they were made
    from (SHA-256 of the hut's German), and listed in "note_ours". A note the
    hut changes shows in its own words until it is translated again:
    scripts/untranslated_notes.py lists those (Elly, 20 Dec).
  - A hut the booking system says is "not open to reservations" (locked) gets
    no free nights at all, whatever the calendar feed says.

Nights inside a closure checked by hand are dropped too: a hut's "closed"
ranges in data/overrides.json and the "closed" gaps in its seasons, each
[from, to] with both nights included, and a hut's "closed_days": weekdays
("mon".."sun") it takes no overnight guests, whatever the calendar says.
"""

import hashlib
import http.cookiejar
import json
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HUTS = ROOT / "public" / "huts.json"
OUT = ROOT / "public" / "availability.json"
OUT_LATER = ROOT / "public" / "availability_later.json"
# How far past a hut's first free night after the window to keep its nights (public/availability_later.json).
LATER_SPAN_DAYS = 42
BASE = "https://www.hut-reservation.org/api/v1/reservation/getHutAvailability"
API = "https://www.hut-reservation.org/api/v1"
HEADERS = {"User-Agent": "hutfinder/0.1 (mountain-hut finder)", "Accept": "application/json"}
WINDOW_DAYS = 120
# The summer nights the calendars offer (src/season.js SUMMER): the only nights kept past the window.
SUMMER = ("05-01", "10-30")
in_summer = lambda ds: SUMMER[0] <= ds[5:10] <= SUMMER[1]
# Only the coming summer: the feed reaches into the summer after it too (Adamekhütte: October 2028), which no
# calendar offers yet.
def last_summer_night(today):
    y = today.year if today.isoformat()[5:10] <= SUMMER[1] else today.year + 1
    return f"{y}-{SUMMER[1]}"
PAUSE = 0.4
# If more than this share of huts fail, the run is broken (hut-reservation.org
# down, its certificate expired, the API changed): keep the last good file and
# fail the job so GitHub sends an email. A few single failures are normal and
# those huts just show no availability until the next run.
MAX_FAIL_SHARE = 0.10

DORM, SHARED, PRIV = 0, 1, 2


def bucket_of(label):
    """Map a room-category label to a bucket index."""
    s = (label or "").lower()
    if any(k in s for k in ("dorm", "matratzen", "lager", "mattress", "camp")):
        return DORM
    if any(
        k in s
        for k in (
            "doppel", "double", "zweier", "zweibett", "2er", "2-bett", "twin",
            "einzel", "single", "family", "familien", "privat", "private",
        )
    ):
        return PRIV
    return SHARED  # Mehrbettzimmer / generic Zimmer / room / unknown


def packed(days, start):
    """A hut's open nights as a list from `start` (format 2): [dorm, shared, private], or 0 for a closed night."""
    if not days:
        return []
    o = start.toordinal()
    out = [0] * (date.fromisoformat(max(days)).toordinal() - o + 1)
    for ds, v in days.items():
        out[date.fromisoformat(ds).toordinal() - o] = v
    return out


def ranges_of(nights):
    """Nights as [from, to] runs of consecutive nights, both included."""
    out = []
    for ds in sorted(nights):
        if out and date.fromisoformat(out[-1][1]).toordinal() + 1 == date.fromisoformat(ds).toordinal():
            out[-1][1] = ds
        else:
            out.append([ds, ds])
    return out


def fetch(hid):
    req = urllib.request.Request(f"{BASE}?hutId={hid}&step=WIZARD", headers=HEADERS)
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


class BookingForm:
    """hutStatus, as the booking form calls it: a POST with a CSRF token
    from /csrf and the session cookie that comes with it."""

    def __init__(self):
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        with self.opener.open(urllib.request.Request(f"{API}/csrf", headers=HEADERS), timeout=30) as r:
            self.token = json.load(r)["token"]

    def status(self, hid, night):
        """(answer, error id): the answer's JSON whether it was accepted or
        refused, and the refusal's messageId (113 = not open to reservations)."""
        d = date.fromisoformat(night)
        dmy = lambda x: x.strftime("%d.%m.%Y")
        body = json.dumps({"arrivalDate": dmy(d), "departureDate": dmy(date.fromordinal(d.toordinal() + 1))}).encode()
        req = urllib.request.Request(
            f"{API}/reservation/hutStatus/{hid}", data=body, method="POST",
            headers={**HEADERS, "Content-Type": "application/json", "X-XSRF-TOKEN": self.token},
        )
        try:
            with self.opener.open(req, timeout=30) as r:
                return json.load(r), None
        except urllib.error.HTTPError as e:
            if e.code != 400:
                raise
            j = json.load(e)
            return j, j.get("messageId")


LANG = {"DE_DE": "de", "EN": "en", "FR": "fr", "IT": "it"}


def note_of(answer):
    """The hut's message in the booking form, per language, as plain text."""
    out = {}
    for k, v in ((answer or {}).get("messages") or {}).items():
        text = re.sub(r"<[^>]+>", " ", v or "")
        text = re.sub(r"[ \t]+", " ", re.sub(r"\n{3,}", "\n\n", text)).strip()
        if text and k in LANG:
            out[LANG[k]] = text
    return out


def closures_of(h):
    """A hut's closures checked by hand: its own and its seasons' gaps."""
    ranges = list(h.get("closed") or [])
    for s in h.get("seasons") or []:
        ranges += s.get("closed") or []
    return [(a, b) for a, b in ranges]


WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


def no_nights_on(h):
    """Weekdays a hut takes no overnight guests (hut-level "closed_days")."""
    return {WEEKDAYS.index(d) for d in h.get("closed_days") or [] if d in WEEKDAYS}


NOTE_TR = ROOT / "data" / "hut_note_translations.json"
SITE_LANGS = ("en", "de", "fr", "nl", "cs")


def note_key(note):
    """The text a note's translations are made from: its German, else its first language."""
    src = note.get("de") or next(iter(note.values()))
    return hashlib.sha256(src.encode("utf-8")).hexdigest()


def with_translations(note, tr):
    """The note plus our translations into the languages the hut didn't write, and which those are."""
    t = tr.get(note_key(note)) or {}
    ours = [c for c in SITE_LANGS if c not in note and t.get(c)]
    return {**note, **{c: t[c] for c in ours}}, ours


def main():
    note_tr = json.loads(NOTE_TR.read_text(encoding="utf-8")) if NOTE_TR.exists() else {}
    huts = json.loads(HUTS.read_text(encoding="utf-8"))

    # per-hut: category-id -> bucket index, and bucket capacities
    catmap, capmap = {}, {}
    for h in huts:
        hid = h.get("hr_hut_id")
        if not hid:
            continue
        cm, cp = {}, [0, 0, 0]
        for c in h.get("hr_bed_categories") or []:
            idx = bucket_of(c.get("label"))
            cm[str(c.get("id"))] = idx
            cp[idx] += c.get("places") or 0
        catmap[hid] = cm
        capmap[hid] = cp

    ids = sorted(catmap)
    print(f"{len(ids)} bookable huts")
    no_wr = {h["hr_hut_id"] for h in huts if h.get("hr_hut_id") and h.get("winter_room_online") is False}
    closures = {h["hr_hut_id"]: closures_of(h) for h in huts if h.get("hr_hut_id") and closures_of(h)}
    rest_days = {h["hr_hut_id"]: no_nights_on(h) for h in huts if h.get("hr_hut_id") and no_nights_on(h)}
    try:
        form = BookingForm()
    except Exception as e:  # the notes are a bonus: free beds still go out without them
        print(f"  ! booking form not reachable, no notes this run: {e}", file=sys.stderr)
        form = None
    notes = locked = 0

    today = date.today()
    cutoff = today.toordinal() + WINDOW_DAYS
    cutoff_iso = date.fromordinal(cutoff).isoformat()
    summer_end = last_summer_night(today)
    out = {}
    out_later = {}  # huts with nothing free in the window: their nights after it
    ok = fail = 0

    for hid in ids:
        try:
            data = fetch(hid)
        except Exception as e:
            print(f"  x {hid}: {e}", file=sys.stderr)
            fail += 1
            time.sleep(PAUSE)
            continue

        cm = catmap.get(hid, {})
        days, cap, wr, wrcap = {}, None, {}, 0
        offline = set()  # serviced nights with no beds offered online
        beyond = {}  # serviced nights after the window, full ones included
        for d in data if isinstance(data, list) else []:
            status = d.get("hutStatus")
            if status not in ("SERVICED", "UNSERVICED"):
                continue
            ds = (d.get("date") or "")[:10]
            try:
                dd = date.fromisoformat(ds)
            except ValueError:
                continue
            if status == "UNSERVICED":
                # The winter room: one number, whatever category the hut files it under.
                free = sum(v or 0 for v in (d.get("freeBedsPerCategory") or {}).values())
                wrcap = max(wrcap, free)
                if today <= dd and (dd.toordinal() <= cutoff or (in_summer(ds) and ds <= summer_end)):
                    wr[ds] = free
                continue
            if dd < today:
                continue
            if not d.get("totalSleepingPlaces"):
                # Serviced, but no beds offered online: not full (see above).
                if dd.toordinal() <= cutoff or (in_summer(ds) and ds <= summer_end):
                    offline.add(ds)
                continue
            buckets = [0, 0, 0]
            for cid, free in (d.get("freeBedsPerCategory") or {}).items():
                idx = cm.get(str(cid), SHARED)  # unknown category -> shared
                buckets[idx] += free or 0
            if dd.toordinal() > cutoff:
                beyond[ds] = buckets
                if not in_summer(ds) or ds > summer_end:
                    continue
            days[ds] = buckets
            cap = cap or d.get("totalSleepingPlaces")

        if not (wrcap > 0 and hid not in no_wr):
            wr = {}
        # Closures checked by hand win over the calendar.
        shut, rest = closures.get(hid, []), rest_days.get(hid, set())
        inside = lambda d: any(a <= d <= b for a, b in shut) or date.fromisoformat(d).weekday() in rest
        days = {d: v for d, v in days.items() if not inside(d)}
        wr = {d: v for d, v in wr.items() if not inside(d)}
        offline = {d for d in offline if not inside(d)}
        beyond = {d: v for d, v in beyond.items() if not inside(d)}
        later = {d: v for d, v in beyond.items() if sum(v) > 0}

        # The booking form's word for the next open night, or tomorrow.
        note = {}
        if form:
            nights = sorted(set(days) | set(wr))
            try:
                answer, refused = form.status(hid, nights[0] if nights else date.fromordinal(today.toordinal() + 1).isoformat())
                note = note_of(answer)
                if refused == 113:  # "The hut is not open to reservations"
                    days, wr, later, beyond, offline = {}, {}, {}, {}, set()
                    locked += 1
                    print(f"  - {hid}: not open to reservations")
            except Exception as e:
                print(f"  ! {hid}: booking form: {e}", file=sys.stderr)
            time.sleep(PAUSE)

        out[str(hid)] = {"cap": cap, "caps": capmap.get(hid, [0, 0, 0]), "days": days}
        if wr:
            out[str(hid)].update(wr=wr, wrcap=wrcap)
        if offline:
            out[str(hid)]["offline"] = ranges_of(offline)
        # How far its published nights go, when that's past the window: the last summer night it shows.
        past = [d for d in (*days, *wr, *offline) if d > cutoff_iso]
        if past:
            out[str(hid)]["until"] = max(past)
        # Nothing free in the window but the winter room: the first free night after it, if the feed shows
        # one. The lists don't count the winter room (src/avail.js servicedOnly; Elly, 20 Dec), so a hut with
        # only winter-room nights free still says when its season starts ("Available from 12.06.2027").
        if later and not any(sum(v) > 0 for d, v in days.items() if d <= cutoff_iso):
            first = min(later)
            out[str(hid)].update(later=first, later_beds=later[first])
            # Its nights around then, for the hut page's calendar: from the start of that month (or
            # week, if earlier) to six weeks on. Nights still inside the window are in "days".
            f = date.fromisoformat(first)
            lo = min(f.replace(day=1), f - timedelta(days=f.weekday())).isoformat()
            hi = (f + timedelta(days=LATER_SPAN_DAYS)).isoformat()
            out_later[str(hid)] = {"days": {d: v for d, v in sorted(beyond.items()) if lo <= d <= hi}}
        if note:
            note, ours = with_translations(note, note_tr)
            out[str(hid)]["note"] = note
            if ours:
                out[str(hid)]["note_ours"] = ours
            notes += 1
        ok += 1
        print(f"  ✓ {hid}: {len(days)} open days" + (f", {len(wr)} winter-room nights" if wr else "") + (" + note" if note else ""))
        time.sleep(PAUSE)

    if fail > len(ids) * MAX_FAIL_SHARE:
        sys.exit(
            f"\n{fail} of {len(ids)} huts failed. Keeping the existing {OUT.name} "
            "and stopping, so the site keeps its last good data."
        )

    for rec in out.values():
        rec["days"] = packed(rec["days"], today)
    snap = {
        "generated": datetime.now(timezone.utc).isoformat(timespec="minutes"),
        "window_days": WINDOW_DAYS,
        "format": 2,
        "from": today.isoformat(),
        "huts": out,
    }
    OUT.write_text(json.dumps(snap, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    OUT_LATER.write_text(json.dumps({"generated": snap["generated"], "span_days": LATER_SPAN_DAYS, "huts": out_later}, ensure_ascii=False), encoding="utf-8")
    print(f"\nfetched {ok}, failed {fail}; {notes} notes from the huts, {locked} not open to reservations. Wrote {OUT} ({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
