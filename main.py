"""PrepVault — a local-first interview prep tracker.

Run:   .venv/bin/uvicorn main:app --reload
Open:  http://localhost:8000

Data lives in prepvault.db next to this file. Gitignore it — it may contain
proprietary company interview questions.
"""
from __future__ import annotations

import csv
import io
import json
import random
from collections import Counter
from contextlib import asynccontextmanager
from datetime import timedelta
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, model_validator

from database import (
    CONFIDENCES,
    DIFFICULTIES,
    DEFAULT_COMPANY,
    box_after_review,
    card_to_dict,
    due_datetime_for,
    get_db,
    init_db,
    is_due,
    now_utc,
    parse_tags,
    question_to_dict,
    review_to_dict,
    to_iso,
)

STATIC_DIR = Path(__file__).resolve().parent / "static"

# review_log confidence -> short key used in tag stats
CONF_SHORT = {"Nailed it": "nailed", "Shaky": "shaky", "Blanked": "blanked"}


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


app = FastAPI(title="PrepVault", version="1.0", lifespan=lifespan)


# ---------------- request models ----------------

class QuestionIn(BaseModel):
    title: str
    source_url: str | None = None
    company: str = DEFAULT_COMPANY
    difficulty: Literal["Easy", "Medium", "Hard"] = "Medium"
    topic_tags: list[str] = Field(default_factory=list)
    question_text: str = ""
    my_approach: str = ""
    optimal_approach: str = ""
    time_complexity: str = ""
    space_complexity: str = ""
    my_code: str | None = None
    notes: str | None = None

    @model_validator(mode="after")
    def _clean(self) -> "QuestionIn":
        self.title = (self.title or "").strip()
        if not self.title:
            raise ValueError("title is required")
        self.company = (self.company or "").strip() or DEFAULT_COMPANY
        self.source_url = (self.source_url or "").strip() or None
        self.question_text = self.question_text or ""
        if not self.source_url and not self.question_text.strip():
            raise ValueError("question_text is required when there is no source URL")
        self.topic_tags = [t.strip() for t in self.topic_tags if t and t.strip()]
        for f in ("my_approach", "optimal_approach", "time_complexity", "space_complexity"):
            setattr(self, f, (getattr(self, f) or "").strip())
        self.my_code = self.my_code.strip() if self.my_code and self.my_code.strip() else None
        self.notes = self.notes.strip() if self.notes and self.notes.strip() else None
        return self


class ReviewIn(BaseModel):
    question_id: int
    confidence: Literal["Nailed it", "Shaky", "Blanked"]
    time_taken_seconds: int | None = Field(default=None, ge=0)
    solved_in_time: bool = True


def _get_question_row_or_404(qid: int) -> Any:
    row = get_db().execute("SELECT * FROM questions WHERE id = ?", (qid,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="question not found")
    return row


QUESTION_COLUMNS = (
    "title", "source_url", "company", "difficulty", "topic_tags", "question_text",
    "my_approach", "optimal_approach", "time_complexity", "space_complexity",
    "my_code", "notes",
)


def _values(body: QuestionIn) -> list[Any]:
    return [
        body.title, body.source_url, body.company, body.difficulty,
        json.dumps(body.topic_tags), body.question_text, body.my_approach,
        body.optimal_approach, body.time_complexity, body.space_complexity,
        body.my_code, body.notes,
    ]


# ---------------- questions CRUD ----------------

@app.post("/api/questions", status_code=201)
def create_question(body: QuestionIn):
    db = get_db()
    cur = db.execute(
        "INSERT INTO questions ({}, date_added, box_level, review_count) VALUES ({}, ?, 1, 0)".format(
            ", ".join(QUESTION_COLUMNS), ", ".join("?" * len(QUESTION_COLUMNS))
        ),
        [*_values(body), to_iso(now_utc())],
    )
    db.commit()
    row = db.execute("SELECT * FROM questions WHERE id = ?", (cur.lastrowid,)).fetchone()
    db.close()
    return question_to_dict(row)


@app.get("/api/questions")
def list_questions(
    company: str | None = Query(default=None),
    difficulty: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    status: Literal["all", "due", "never", "reviewed", "mastered"] | None = Query(default=None),
    confidence: str | None = Query(default=None),
    search: str | None = Query(default=None),
    sort: Literal["recent", "stale", "weakest", "due", "title"] = Query(default="recent"),
):
    now = now_utc()
    db = get_db()
    rows = [question_to_dict(r, now) for r in db.execute("SELECT * FROM questions")]
    db.close()

    if company and company != "all":
        rows = [q for q in rows if q["company"] == company]
    if difficulty and difficulty != "all":
        rows = [q for q in rows if q["difficulty"] == difficulty]
    if tag and tag != "all":
        rows = [q for q in rows if tag.lower() in [t.lower() for t in q["topic_tags"]]]
    if status == "never":
        rows = [q for q in rows if q["review_count"] == 0]
    elif status == "reviewed":
        rows = [q for q in rows if q["review_count"] > 0]
    elif status == "due":
        rows = [q for q in rows if q["is_due"]]
    elif status == "mastered":
        rows = [q for q in rows if q["box_level"] == 5]
    if confidence and confidence != "all":
        rows = [q for q in rows if q["confidence"] == confidence]
    if search:
        s = search.lower()
        rows = [
            q for q in rows
            if s in q["title"].lower()
            or s in q["question_text"].lower()
            or s in (q["notes"] or "").lower()
            or any(s in t.lower() for t in q["topic_tags"])
        ]

    def key(q: dict) -> Any:
        if sort == "recent":
            return q["date_added"] or ""
        if sort == "stale":
            return q["last_reviewed_at"] or ""  # never-reviewed first
        if sort == "weakest":
            return (q["box_level"], -q["review_count"], q["title"].lower())
        if sort == "due":
            return q["next_review_due"] or ""  # never-reviewed first
        return q["title"].lower()

    reverse = sort == "recent"
    rows.sort(key=key, reverse=reverse)
    return rows


@app.get("/api/questions/{qid}")
def get_question(qid: int, include_log: bool = False):
    row = _get_question_row_or_404(qid)
    d = question_to_dict(row)
    if include_log:
        db = get_db()
        d["review_history"] = [
            review_to_dict(r)
            for r in db.execute(
                "SELECT * FROM review_log WHERE question_id = ? ORDER BY reviewed_at DESC, id DESC LIMIT 10",
                (qid,),
            )
        ]
        db.close()
    return d


@app.put("/api/questions/{qid}")
def update_question(qid: int, body: QuestionIn):
    _get_question_row_or_404(qid)
    db = get_db()
    db.execute(
        f"UPDATE questions SET {', '.join(c + ' = ?' for c in QUESTION_COLUMNS)} WHERE id = ?",
        [*_values(body), qid],
    )
    db.commit()
    row = db.execute("SELECT * FROM questions WHERE id = ?", (qid,)).fetchone()
    db.close()
    return question_to_dict(row)


@app.delete("/api/questions/{qid}")
def delete_question(qid: int):
    _get_question_row_or_404(qid)
    db = get_db()
    db.execute("DELETE FROM questions WHERE id = ?", (qid,))  # cascades to review_log
    db.commit()
    db.close()
    return {"ok": True}


# ---------------- flashcard / reviews ----------------

@app.post("/api/reviews")
def submit_review(body: ReviewIn):
    db = get_db()
    row = db.execute("SELECT * FROM questions WHERE id = ?", (body.question_id,)).fetchone()
    if row is None:
        db.close()
        raise HTTPException(status_code=404, detail="question not found")
    now = now_utc()
    new_box = box_after_review(row["box_level"], body.confidence)
    next_due = due_datetime_for(new_box, now)
    db.execute(
        """UPDATE questions
           SET box_level = ?, review_count = review_count + 1,
               last_reviewed_at = ?, next_review_due = ?, confidence = ?
           WHERE id = ?""",
        (new_box, to_iso(now), to_iso(next_due), body.confidence, body.question_id),
    )
    db.execute(
        """INSERT INTO review_log
           (question_id, reviewed_at, time_taken_seconds, confidence, solved_in_time)
           VALUES (?, ?, ?, ?, ?)""",
        (body.question_id, to_iso(now), body.time_taken_seconds, body.confidence,
         int(body.solved_in_time)),
    )
    db.commit()
    db.close()
    return {
        "ok": True,
        "box_level": new_box,
        "review_count": row["review_count"] + 1,
        "next_review_due": to_iso(next_due),
        "confidence": body.confidence,
    }


@app.get("/api/review/next")
def next_review_card(company: str | None = None):
    """Pick the next flashcard: random among *due* questions, falling back to
    fully random when nothing is due (Leitner-friendly weighting)."""
    db = get_db()
    sql = "SELECT * FROM questions"
    args: tuple = ()
    if company and company != "all":
        sql += " WHERE company = ?"
        args = (company,)
    rows = db.execute(sql, args).fetchall()
    db.close()
    if not rows:
        raise HTTPException(status_code=404, detail="No questions in scope yet — add one first.")
    now = now_utc()
    due = [r for r in rows if is_due(r, now)]
    pool = due if due else rows
    chosen = random.choice(pool)
    return {**card_to_dict(chosen, now), "from_due": bool(due), "due_count": len(due),
            "pool_size": len(rows)}


# ---------------- stats / dashboard ----------------

@app.get("/api/stats")
def stats(company: str | None = None):
    scoped = bool(company and company != "all")
    c = company if scoped else None
    db = get_db()
    now = now_utc()
    where = " WHERE company = ?" if scoped else ""
    questions = [question_to_dict(r, now) for r in db.execute(f"SELECT * FROM questions{where}", (c,) if c else ())]
    logs = [review_to_dict(r) for r in db.execute(
        f"SELECT rl.* FROM review_log rl JOIN questions q ON q.id = rl.question_id"
        f" WHERE 1=1{' AND q.company = ?' if c else ''} ORDER BY rl.reviewed_at, rl.id",
        (c,) if c else (),
    )]
    db.close()

    by_difficulty = {d: 0 for d in DIFFICULTIES}
    by_company: Counter = Counter()
    box_distribution = [0] * 5
    due_now = 0
    q_by_id = {}
    for q in questions:
        by_difficulty[q["difficulty"]] += 1
        by_company[q["company"]] += 1
        box_distribution[q["box_level"] - 1] += 1
        if q["is_due"]:
            due_now += 1
        q_by_id[q["id"]] = q

    confidence_breakdown = {c2: 0 for c2 in CONFIDENCES}
    tag_stats: dict[str, dict[str, int]] = {}
    tag_question_counts: Counter = Counter()
    for q in questions:
        for t in q["topic_tags"]:
            tag_question_counts[t] += 1
    per_day: Counter = Counter()
    for l in logs:
        confidence_breakdown[l["confidence"]] = confidence_breakdown.get(l["confidence"], 0) + 1
        per_day[l["reviewed_at"][:10]] += 1
        q = q_by_id.get(l["question_id"])
        if not q:
            continue
        for t in q["topic_tags"]:
            s = tag_stats.setdefault(t, {"nailed": 0, "shaky": 0, "blanked": 0})
            s[CONF_SHORT[l["confidence"]]] += 1

    # Last 30 days of review activity, zero-filled (UTC days).
    today = now.date()
    series = []
    for i in range(29, -1, -1):
        d = (today - timedelta(days=i)).isoformat()
        series.append({"date": d, "count": per_day.get(d, 0)})

    weakest_topics = []
    for t, s in tag_stats.items():
        total = s["nailed"] + s["shaky"] + s["blanked"]
        weakest_topics.append({
            "tag": t,
            "question_count": tag_question_counts.get(t, 0),
            "reviews": total,
            "nailed": s["nailed"],
            "shaky": s["shaky"],
            "blanked": s["blanked"],
            "blanked_rate": round(s["blanked"] / total, 4) if total else 0.0,
        })
    weakest_topics.sort(key=lambda x: (-x["blanked_rate"], -x["reviews"], x["tag"]))

    companies_desc = [{"company": co, "count": n} for co, n in by_company.most_common()]
    return {
        "company": c,
        "total_questions": len(questions),
        "by_difficulty": by_difficulty,
        "by_company": companies_desc,
        "company_coverage": sorted(companies_desc, key=lambda x: (x["count"], x["company"])),
        "box_distribution": box_distribution,
        "due_now": due_now,
        "mastered": box_distribution[4],
        "reviews_total": len(logs),
        "confidence_breakdown": confidence_breakdown,
        "reviews_by_day": series,
        "weakest_topics": weakest_topics[:8],
    }


@app.get("/api/meta")
def meta():
    db = get_db()
    companies: set[str] = set()
    tags: set[str] = set()
    for r in db.execute("SELECT company, topic_tags FROM questions"):
        companies.add(r["company"])
        tags.update(parse_tags(r["topic_tags"]))
    db.close()
    return {
        "companies": sorted(companies),
        "tags": sorted(tags),
        "difficulties": list(DIFFICULTIES),
        "confidences": list(CONFIDENCES),
    }


# ---------------- import / export ----------------

@app.get("/api/export")
def export_all():
    db = get_db()
    payload = {
        "app": "prepvault",
        "version": 1,
        "exported_at": to_iso(now_utc()),
        "questions": [question_to_dict(r) for r in db.execute("SELECT * FROM questions ORDER BY id")],
        "review_log": [review_to_dict(r) for r in db.execute("SELECT * FROM review_log ORDER BY id")],
    }
    db.close()
    return payload


@app.post("/api/import")
def import_all(payload: dict, mode: Literal["merge", "replace"] = "merge"):
    if not isinstance(payload, dict) or not isinstance(payload.get("questions"), list):
        raise HTTPException(status_code=400, detail="Expected a PrepVault export (JSON with a 'questions' list).")
    now_iso = to_iso(now_utc())

    cleaned: list[dict] = []
    for q in payload["questions"]:
        if not isinstance(q, dict) or not str(q.get("title") or "").strip():
            continue
        raw_tags = q.get("topic_tags")
        if isinstance(raw_tags, str):
            raw_tags = [t.strip() for t in raw_tags.split(",")]
        cleaned.append({
            "id": q.get("id"),
            "title": str(q["title"]).strip(),
            "source_url": q.get("source_url") or None,
            "company": str(q.get("company") or "").strip() or DEFAULT_COMPANY,
            "difficulty": q.get("difficulty") if q.get("difficulty") in DIFFICULTIES else "Medium",
            "topic_tags": [str(t).strip() for t in (raw_tags or []) if str(t).strip()],
            "question_text": q.get("question_text") or "",
            "my_approach": q.get("my_approach") or "",
            "optimal_approach": q.get("optimal_approach") or "",
            "time_complexity": q.get("time_complexity") or "",
            "space_complexity": q.get("space_complexity") or "",
            "my_code": q.get("my_code"),
            "notes": q.get("notes"),
            "date_added": q.get("date_added") or now_iso,
            "last_reviewed_at": q.get("last_reviewed_at"),
            "review_count": max(0, int(q.get("review_count") or 0)),
            "box_level": max(1, min(5, int(q.get("box_level") or 1))),
            "next_review_due": q.get("next_review_due"),
            "confidence": q.get("confidence") if q.get("confidence") in CONFIDENCES else None,
        })

    db = get_db()
    if mode == "replace":
        db.execute("DELETE FROM review_log")
        db.execute("DELETE FROM questions")
    existing: dict[tuple[str, str], int] = {}
    if mode == "merge":
        existing = {
            (r["title"].lower(), r["company"].lower()): r["id"]
            for r in db.execute("SELECT id, title, company FROM questions")
        }
    id_map: dict[int, int] = {}
    imported = skipped = 0
    for q in cleaned:
        key = (q["title"].lower(), q["company"].lower())
        if mode == "merge" and key in existing:
            skipped += 1
            continue
        cur = db.execute(
            "INSERT INTO questions (title, source_url, company, difficulty, topic_tags,"
            " question_text, my_approach, optimal_approach, time_complexity, space_complexity,"
            " my_code, notes, date_added, last_reviewed_at, review_count, box_level,"
            " next_review_due, confidence) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [q["title"], q["source_url"], q["company"], q["difficulty"],
             json.dumps(q["topic_tags"]), q["question_text"], q["my_approach"],
             q["optimal_approach"], q["time_complexity"], q["space_complexity"],
             q["my_code"], q["notes"], q["date_added"], q["last_reviewed_at"],
             q["review_count"], q["box_level"], q["next_review_due"], q["confidence"]],
        )
        if q["id"] is not None:
            try:
                id_map[int(q["id"])] = cur.lastrowid
            except (TypeError, ValueError):
                pass
        existing[key] = cur.lastrowid
        imported += 1

    reviews_imported = 0
    for l in payload.get("review_log") or []:
        if not isinstance(l, dict):
            continue
        new_qid = id_map.get(l.get("question_id"))
        if new_qid is None:
            continue
        if l.get("confidence") not in CONFIDENCES:
            continue
        db.execute(
            "INSERT INTO review_log (question_id, reviewed_at, time_taken_seconds,"
            " confidence, solved_in_time) VALUES (?,?,?,?,?)",
            (new_qid, l.get("reviewed_at") or now_iso, l.get("time_taken_seconds"),
             l["confidence"], int(bool(l.get("solved_in_time", False)))),
        )
        reviews_imported += 1
    db.commit()
    db.close()
    return {
        "questions_imported": imported,
        "questions_skipped": skipped,
        "reviews_imported": reviews_imported,
    }


@app.get("/api/export/csv")
def export_csv():
    db = get_db()
    rows = [question_to_dict(r) for r in db.execute("SELECT * FROM questions ORDER BY date_added, id")]
    db.close()
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow([
        "title", "company", "difficulty", "topic_tags", "time_complexity", "space_complexity",
        "box_level", "review_count", "last_confidence", "last_reviewed_at", "next_review_due",
        "date_added", "source_url",
    ])
    for q in rows:
        w.writerow([
            q["title"], q["company"], q["difficulty"], "; ".join(q["topic_tags"]),
            q["time_complexity"], q["space_complexity"], q["box_level"], q["review_count"],
            q["confidence"] or "", q["last_reviewed_at"] or "", q["next_review_due"] or "",
            q["date_added"], q["source_url"] or "",
        ])
    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="prepvault-library.csv"'},
    )


# ---------------- frontend ----------------

@app.get("/", include_in_schema=False)
def index():
    return FileResponse(STATIC_DIR / "index.html")


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
