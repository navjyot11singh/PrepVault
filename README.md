# PrepVault

A local-first web app for logging coding interview questions and drilling them with
spaced-repetition flashcards. Built for one human prepping for FAANG-style interviews
over 3–5 months: log everything you solve, then periodically re-test whether you can
still produce an approach in under 5–7 minutes.

Single user. Runs entirely on your machine. No account, no cloud, no internet needed.

## Quickstart

```bash
cd prepvault
python3.14 -m venv .venv        # or any Python 3.10+
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn main:app --reload
```

Open **http://localhost:8000**.

Everything (the UI and the API) is served by the one uvicorn process. Your data lives in
`prepvault.db` in this folder — a single SQLite file.

> ⚠️ **If you ever put this in a git repo:** `prepvault.db` is already in `.gitignore`.
> It will contain proprietary company interview questions. Do not commit or sync it
> anywhere. Use **Export** (top-right) for backups instead.

The app ships seeded with 7 example questions (a couple with review history) so all three
views are populated on first run. Delete them in the Library, or wipe and re-seed:

```bash
.venv/bin/python seed_examples.py --force   # wipes all data, restores examples
```

(Or just delete `prepvault.db` and restart for a completely empty vault.)

## Running over your wifi network / deploying to another computer

The whole app is one uvicorn process serving both the UI and the API, so "deploying" is just
copying this folder. It listens on `localhost` by default; to reach it from other devices on
your network, bind to all interfaces:

```bash
.venv/bin/uvicorn main:app --host 0.0.0.0 --port 8000
```

Then open **http://\<this machine's IP\>:8000** from any device on the same wifi
(`ipconfig getifaddr en0` on macOS, `hostname -I` on Linux).

### On a Linux laptop

1. **Copy the folder** to the laptop (USB stick, file transfer, ...).
2. **Python 3.10+** is the only prerequisite:
   ```bash
   sudo apt install python3 python3-venv   # Debian/Ubuntu; most distros already have it
   ```
   (`python3 --version` to check; anything ≥ 3.10 works.)
3. **Run one command** in the folder:
   ```bash
   ./start.sh
   ```
   It creates the venv, installs the two dependencies, starts the server on port 8000,
   and prints the URL to use from your other devices.
4. If the firewall blocks it, allow port 8000: `sudo ufw allow 8000/tcp`.
5. From this machine (and your phone/tablet), open **http://\<laptop's IP\>:8000**.

**Data:** each machine keeps its own `prepvault.db`. A fresh copy starts empty — use
**Export** here, then **Import** on the laptop (merge) to move your vault; box levels and
review history survive the trip. Stop the server with **Ctrl+C** when you're done. There is
no auth, so only run it on a trusted home network.

## The three views

### Library
Add and browse your questions. Each entry keeps: title, company, difficulty, topic tags,
source URL (optional), the **full question text** (required when there's no URL — this is
the whole point for custom company-asked questions), your approach in your own words, the
optimal approach, complexities, code, and notes/gotchas.

Filter by company, difficulty, topic, status (due / never reviewed / reviewed / mastered)
and last rating; search across title, question text, notes and tags; sort by newest,
least-recently-reviewed, weakest (box level), due-soonest, or title. Click any row for the
full detail, its review history, and to edit, delete, or review it immediately.

### Review (the important one)
“Start Review Session” picks a card weighted toward what is **due** (Leitner below),
falling back to fully random. The card shows only title, company, difficulty and tags;
a 7-minute countdown (configurable 1–60) starts immediately.

- **Show Question** reveals the problem text (and unlocks rating).
- **Reveal My Answer** shows your logged approach, the optimal approach, code and notes.
- Rate honestly: **Nailed it / Shaky / Blanked**, and whether you got it within the window.
- Then chain through the session; it ends with a summary (cards, rating breakdown, avg time).

Be honest with the rating. The temptation is to click “Nailed it” because you *remember*
the answer after reading it — the whole point is whether you'd have gotten there **cold**,
in the window.

### Dashboard
Total / due / mastered counts, a 30-day review-activity chart (are you actually drilling
consistently?), difficulty mix, Leitner box distribution, confidence breakdown,
**weakest topics** (highest % blanked — glance at this weekly; it *is* your study plan),
and **company coverage** (fewest questions first — the gaps to close before a specific onsite).

### Company-Specific Prep Mode
Pick a company in the top bar and the **entire app** scopes to it — library, dashboard and
review sessions. A few days before an onsite, switch to that company and drill.

## Spaced repetition (Leitner)

Five boxes with review intervals: **1d → 3d → 7d → 14d → 30d**.

| Rating | Effect |
|---|---|
| Nailed it | move up one box (stays at 5) |
| Shaky | stay in the same box |
| Blanked | drop back to box 1 |

`next_review_due = reviewed_at + interval of the new box`. A question is *due* if it has
never been reviewed or `next_review_due ≤ now`. Every review also lands in `review_log`
with the time you actually took, which feeds the dashboard.

## Import / export

- **Export** (top-right) — full JSON backup: all questions *and* all review history.
- **Import** (top-right) — restore from that JSON: *merge* (adds new, skips duplicates)
  or *replace* (wipes and restores exactly). Box levels and review history survive the trip,
  so moving machines doesn't reset your spaced-repetition state.
- **CSV** (Library) — spreadsheet-friendly export of the library.

## Project layout

```
prepvault/
├── main.py            # FastAPI app: all /api endpoints + serves static/
├── database.py        # schema, SQLite helpers, Leitner rules
├── seed_examples.py   # optional demo data
├── prepvault.db       # your data (created on first run — gitignored)
├── requirements.txt
└── static/
    ├── index.html
    ├── app.js         # Library / Review / Dashboard views, vanilla JS
    └── styles.css     # dark theme, no external assets
```

### API

| Endpoint | Purpose |
|---|---|
| `GET /api/questions` | list, with `company`, `difficulty`, `tag`, `status`, `confidence`, `search`, `sort` filters |
| `POST /api/questions` | create (question text required if no URL) |
| `GET /api/questions/{id}?include_log=1` | full detail + recent review history |
| `PUT /api/questions/{id}` | update content fields (review stats untouched) |
| `DELETE /api/questions/{id}` | delete (+ cascades its review log) |
| `GET /api/review/next?company=` | next flashcard face, due-weighted (answers hidden) |
| `POST /api/reviews` | submit a rating → updates box level, counts, next due; writes review_log |
| `GET /api/stats?company=` | dashboard numbers, 30-day activity, weakest topics, coverage |
| `GET /api/meta` | distinct companies / tags for the filter dropdowns |
| `GET /api/export` · `POST /api/import?mode=merge\|replace` · `GET /api/export/csv` | backup / restore / spreadsheet |

There is no auth by design (localhost only). The seam for later: everything is JSON and
stateless per request, so an auth middleware in front of `/api` is a one-day job if you
ever host this.

## Notes from the original brief

- Log the **full question text** for anything company-specific — those aren't on LeetCode
  and you'll forget the exact phrasing fast.
- Be honest in the confidence rating.
- Weekly, glance at the Dashboard's weakest topics — that's your actual study plan.
- Onsite scheduled? Switch to Company-Specific Prep Mode a few days out.
