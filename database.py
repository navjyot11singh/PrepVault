"""PrepVault persistence layer: one SQLite file, zero configuration.

All datetimes are stored as UTC ISO-8601 strings
(e.g. "2026-08-26T13:04:00+00:00"). Because they share a single offset,
string comparison is chronological comparison, and JavaScript can hand
them straight to `new Date()`.
"""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

DB_PATH = Path(__file__).resolve().parent / "prepvault.db"

DIFFICULTIES = ("Easy", "Medium", "Hard")
CONFIDENCES = ("Nailed it", "Shaky", "Blanked")
DEFAULT_COMPANY = "Custom/Unknown"

# Leitner boxes 1-5 -> days until the next review.
LEITNER_INTERVAL_DAYS = {1: 1, 2: 3, 3: 7, 4: 14, 5: 30}

SCHEMA = """
CREATE TABLE IF NOT EXISTS questions (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    title             TEXT NOT NULL,
    source_url        TEXT,
    company           TEXT NOT NULL DEFAULT 'Custom/Unknown',
    difficulty        TEXT NOT NULL DEFAULT 'Medium'
                      CHECK (difficulty IN ('Easy', 'Medium', 'Hard')),
    topic_tags        TEXT NOT NULL DEFAULT '[]',   -- JSON array of strings
    question_text     TEXT NOT NULL DEFAULT '',
    my_approach       TEXT NOT NULL DEFAULT '',
    optimal_approach  TEXT NOT NULL DEFAULT '',
    time_complexity   TEXT NOT NULL DEFAULT '',
    space_complexity  TEXT NOT NULL DEFAULT '',
    my_code           TEXT,
    notes             TEXT,
    date_added        TEXT NOT NULL,
    last_reviewed_at  TEXT,
    review_count      INTEGER NOT NULL DEFAULT 0,
    box_level         INTEGER NOT NULL DEFAULT 1 CHECK (box_level BETWEEN 1 AND 5),
    next_review_due   TEXT,
    confidence        TEXT CHECK (confidence IS NULL OR
                      confidence IN ('Nailed it', 'Shaky', 'Blanked'))
);

CREATE TABLE IF NOT EXISTS review_log (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    question_id        INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    reviewed_at        TEXT NOT NULL,
    time_taken_seconds INTEGER,
    confidence         TEXT NOT NULL
                       CHECK (confidence IN ('Nailed it', 'Shaky', 'Blanked')),
    solved_in_time     INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_questions_due ON questions(next_review_due);
CREATE INDEX IF NOT EXISTS idx_review_log_question ON review_log(question_id);
CREATE INDEX IF NOT EXISTS idx_review_log_at ON review_log(reviewed_at);
"""


def get_db() -> sqlite3.Connection:
    """Fresh connection per call; cheap enough for a single local user."""
    db = sqlite3.connect(DB_PATH)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def init_db() -> None:
    db = get_db()
    db.executescript(SCHEMA)
    db.commit()
    db.close()


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def to_iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")


def from_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    dt = datetime.fromisoformat(value)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def parse_tags(raw: str | None) -> list[str]:
    try:
        tags = json.loads(raw or "[]")
    except (TypeError, ValueError):
        return []
    if not isinstance(tags, list):
        return []
    return [t for t in (str(x).strip() for x in tags) if t]


def box_after_review(current_box: int, confidence: str) -> int:
    """Leitner rules: Nailed it -> up one (cap at 5), Shaky -> stay, Blanked -> box 1."""
    if confidence == "Nailed it":
        return min(current_box + 1, 5)
    if confidence == "Blanked":
        return 1
    return current_box


def due_datetime_for(box_level: int, from_dt: datetime | None = None) -> datetime:
    base = from_dt or now_utc()
    days = LEITNER_INTERVAL_DAYS.get(box_level, 1)
    return base + timedelta(days=days)


def is_due(row: sqlite3.Row, now: datetime | None = None) -> bool:
    """Due = never reviewed, or next_review_due <= now."""
    due = row["next_review_due"]
    if not due:
        return True
    return from_iso(due) <= (now or now_utc())


def question_to_dict(row: sqlite3.Row, now: datetime | None = None) -> dict[str, Any]:
    d = dict(row)
    d["topic_tags"] = parse_tags(d.pop("topic_tags"))
    d["is_due"] = is_due(row, now)
    return d


def card_to_dict(row: sqlite3.Row, now: datetime | None = None) -> dict[str, Any]:
    """The flashcard face: identity only.

    Answer fields (question text, approaches, code, notes) are deliberately
    excluded so the client can't be tempted to peek; it fetches the full
    question from /api/questions/{id} only when the user clicks a reveal.
    """
    return {
        "id": row["id"],
        "title": row["title"],
        "company": row["company"],
        "difficulty": row["difficulty"],
        "topic_tags": parse_tags(row["topic_tags"]),
        "box_level": row["box_level"],
        "review_count": row["review_count"],
        "next_review_due": row["next_review_due"],
        "is_due": is_due(row, now),
    }


def review_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    d = dict(row)
    d["solved_in_time"] = bool(d["solved_in_time"])
    return d
