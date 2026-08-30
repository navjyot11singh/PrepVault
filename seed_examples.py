"""Seed PrepVault with a handful of example questions so the app is demoable
out of the box (populated library, review mode with due cards, live dashboard).

    python seed_examples.py            # seeds only if the library is empty
    python seed_examples.py --force    # wipes all data, then seeds

Review histories in the seed are replayed through the same Leitner rules the
app uses, so box levels and next-review dates are all consistent.
"""
from __future__ import annotations

import json
import sys
from datetime import timedelta

from database import (
    DB_PATH,
    box_after_review,
    due_datetime_for,
    get_db,
    init_db,
    now_utc,
    to_iso,
)


def days_ago(n: float) -> str:
    return to_iso(now_utc() - timedelta(days=n))


QUESTIONS = [
    {
        "title": "Two Sum",
        "source_url": "https://leetcode.com/problems/two-sum/",
        "company": "Custom/Unknown",
        "difficulty": "Easy",
        "topic_tags": ["Array", "Hash Table"],
        "question_text": (
            "Given an array of integers nums and an integer target, return indices of the two "
            "numbers such that they add up to target. You may assume that each input has exactly "
            "one solution, and you may not use the same element twice. You may return the answer "
            "in any order."
        ),
        "my_approach": (
            "One pass with a hash map of value -> index. For each x, check whether target - x is "
            "already in the map; if so, return [map[target - x], i]."
        ),
        "optimal_approach": (
            "Same idea — O(n) time, O(n) space. The map is filled as you go, which also handles "
            "duplicate values like [3, 3] with target 6 correctly."
        ),
        "time_complexity": "O(n)",
        "space_complexity": "O(n)",
        "my_code": (
            "def two_sum(nums, target):\n"
            "    seen = {}\n"
            "    for i, x in enumerate(nums):\n"
            "        need = target - x\n"
            "        if need in seen:\n"
            "            return [seen[need], i]\n"
            "        seen[x] = i"
        ),
        "notes": "Don't reach for the O(n²) double loop first — that's the trap. Watch the duplicate-values case.",
        "added_days_ago": 26,
        "reviews": [
            # (days_ago, confidence, seconds, solved_in_time) — chronological
            (10, "Blanked", 190, False),
            (2, "Nailed it", 205, True),
        ],
    },
    {
        "title": "Valid Parentheses",
        "source_url": "https://leetcode.com/problems/valid-parentheses/",
        "company": "Custom/Unknown",
        "difficulty": "Easy",
        "topic_tags": ["Stack", "String"],
        "question_text": (
            "Given a string s containing just the characters '(', ')', '{', '}', '[' and ']', "
            "determine if the input string is valid. An input string is valid if: opened brackets "
            "are closed by the same type, opened brackets are closed in the correct order, and "
            "every closed bracket has a corresponding open bracket of the same type."
        ),
        "my_approach": (
            "Stack. Push on an opener; on a closer, pop and check it matches the expected opener; "
            "at the end the stack must be empty."
        ),
        "optimal_approach": "Same — O(n) time, O(n) space. Map each closer to its opener to avoid if-chains.",
        "time_complexity": "O(n)",
        "space_complexity": "O(n)",
        "my_code": (
            "def is_valid(s):\n"
            "    stack = []\n"
            "    pairs = {')': '(', ']': '[', '}': '{'}\n"
            "    for ch in s:\n"
            "        if ch in pairs:\n"
            "            if not stack or stack.pop() != pairs[ch]:\n"
            "                return False\n"
            "        else:\n"
            "            stack.append(ch)\n"
            "    return not stack"
        ),
        "notes": "Classic miss: forgetting the empty-stack check before popping on a closer.",
        "added_days_ago": 24,
        "reviews": [],
    },
    {
        "title": "LRU Cache",
        "source_url": "https://leetcode.com/problems/lru-cache/",
        "company": "Meta",
        "difficulty": "Medium",
        "topic_tags": ["Design", "Hash Table", "Linked List"],
        "question_text": (
            "Design a class LRUCache with get(key) and put(key, value), both O(1) average time. "
            "The cache holds a fixed capacity; when it is full and a new key is inserted, evict "
            "the least recently used item."
        ),
        "my_approach": (
            "Dict for O(1) lookup plus a doubly linked list for recency order. On get, move the "
            "node to the front; on evict, drop the back."
        ),
        "optimal_approach": (
            "Hand-rolled DLL + dict is the expected answer. In Python, OrderedDict "
            "(move_to_end + popitem(last=False)) is a legitimate shortcut — but be ready to draw "
            "the DLL if they push back."
        ),
        "time_complexity": "O(1)",
        "space_complexity": "O(capacity)",
        "my_code": (
            "from collections import OrderedDict\n\n"
            "class LRUCache:\n"
            "    def __init__(self, capacity):\n"
            "        self.cap = capacity\n"
            "        self.d = OrderedDict()\n\n"
            "    def get(self, key):\n"
            "        if key not in self.d:\n"
            "            return -1\n"
            "        self.d.move_to_end(key)\n"
            "        return self.d[key]\n\n"
            "    def put(self, key, value):\n"
            "        if key in self.d:\n"
            "            self.d.move_to_end(key)\n"
            "        self.d[key] = value\n"
            "        if len(self.d) > self.cap:\n"
            "            self.d.popitem(last=False)"
        ),
        "notes": "get() also counts as a use — it updates recency. That's where most candidates lose points.",
        "added_days_ago": 21,
        "reviews": [
            (4, "Shaky", 340, False),
            (1, "Nailed it", 260, True),
        ],
    },
    {
        "title": "Trapping Rain Water",
        "source_url": "https://leetcode.com/problems/trapping-rain-water/",
        "company": "Google",
        "difficulty": "Hard",
        "topic_tags": ["Array", "Two Pointers"],
        "question_text": (
            "Given n non-negative integers representing an elevation map where the width of each "
            "bar is 1, compute how much water it can trap after raining."
        ),
        "my_approach": (
            "Two pointers from both ends; always advance the shorter side while tracking "
            "max_left / max_right. Water at that bar = min(max_left, max_right) - height."
        ),
        "optimal_approach": (
            "Same — O(n) time, O(1) space. The key insight to say out loud: the water level at a "
            "bar is bounded by the smaller of the two maxima, so you never need both prefix arrays."
        ),
        "time_complexity": "O(n)",
        "space_complexity": "O(1)",
        "my_code": (
            "def trap(height):\n"
            "    l, r = 0, len(height) - 1\n"
            "    max_l = max_r = 0\n"
            "    water = 0\n"
            "    while l < r:\n"
            "        if height[l] < height[r]:\n"
            "            max_l = max(max_l, height[l])\n"
            "            water += max_l - height[l]\n"
            "            l += 1\n"
            "        else:\n"
            "            max_r = max(max_r, height[r])\n"
            "            water += max_r - height[r]\n"
            "            r -= 1\n"
            "    return water"
        ),
        "notes": "If you freeze, the two-prefix-max-arrays version is a safe fallback — state it and then optimize to O(1).",
        "added_days_ago": 19,
        "reviews": [
            (5, "Shaky", 390, False),
            (1, "Shaky", 350, False),
        ],
    },
    {
        "title": "Serialize and Deserialize a Binary Tree",
        "source_url": "https://leetcode.com/problems/serialize-and-deserialize-binary-tree/",
        "company": "Amazon",
        "difficulty": "Hard",
        "topic_tags": ["Tree", "Design", "Recursion"],
        "question_text": (
            "Serialize a binary tree into a string, and then deserialize that string back into the "
            "original tree. The solution must round-trip any binary tree (round-trip serialization: "
            "serialize followed by deserialize must yield a tree with the same structure)."
        ),
        "my_approach": (
            "Preorder with explicit nulls. Serialize: emit the node value, then recurse left, then "
            "right, writing '#' for null. Deserialize: read a token; '#' -> None, otherwise build "
            "the node and recurse for left then right."
        ),
        "optimal_approach": (
            "Same — O(n) time and space. The explicit nulls are what make it invertible; level-"
            "order without nulls can't round-trip. Say this out loud, it's the whole conceptual crux."
        ),
        "time_complexity": "O(n)",
        "space_complexity": "O(n)",
        "my_code": (
            "class Codec:\n"
            "    def serialize(self, root):\n"
            "        out = []\n"
            "        def go(node):\n"
            "            if not node:\n"
            "                out.append('#')\n"
            "                return\n"
            "            out.append(str(node.val))\n"
            "            go(node.left); go(node.right)\n"
            "        go(root)\n"
            "        return ' '.join(out)\n\n"
            "    def deserialize(self, data):\n"
            "        it = iter(data.split())\n"
            "        def go():\n"
            "            tok = next(it)\n"
            "            if tok == '#':\n"
            "                return None\n"
            "            node = TreeNode(int(tok))\n"
            "            node.left = go(); node.right = go()\n"
            "            return node\n"
            "        return go()"
        ),
        "notes": "Explicit nulls are what make it invertible — a level-order dump without nulls can't round-trip.",
        "added_days_ago": 18,
        "reviews": [
            (6, "Nailed it", 310, True),
        ],
    },
    {
        "title": "Sort a 1 TB Log File",
        "source_url": None,
        "company": "Google",
        "difficulty": "Hard",
        "topic_tags": ["Sort", "External Memory", "System Design"],
        "question_text": (
            "You have a 1 TB file containing billions of unsorted 8-byte integers (no duplicates) "
            "and a machine with 1 GB of RAM. Describe how you sort the file. Follow-up: how would "
            "you count how many times each value appears?"
        ),
        "my_approach": (
            "External merge sort: cut the file into sorted runs that fit in RAM (~100 MB each -> "
            "~10,000 runs), then k-way merge: keep one block open per run in memory, drive a "
            "min-heap of size 10,000, write the output stream, refill blocks as they drain. "
            "Single read + single write pass."
        ),
        "optimal_approach": (
            "Same external merge sort. Follow-up count: partition the file into buckets by "
            "hash(value) mod 1024, then stream each bucket once with a dict. The no-duplicates "
            "assumption in the prompt is the signal that each bucket fits in RAM — check that, "
            "it's the question they're actually asking."
        ),
        "time_complexity": "O(N log K) comparisons",
        "space_complexity": "1x file + working set",
        "my_code": None,
        "notes": "Always sanity-check whether a bucket fits in memory. If duplicates were allowed, partition by hash twice (coarse then fine).",
        "added_days_ago": 15,
        "reviews": [
            (3, "Blanked", 240, False),
        ],
    },
    {
        "title": "Maximum Subarray",
        "source_url": "https://leetcode.com/problems/maximum-subarray/",
        "company": "Custom/Unknown",
        "difficulty": "Medium",
        "topic_tags": ["Dynamic Programming", "Array"],
        "question_text": (
            "Given an integer array nums, find the subarray with the largest sum, and return its sum."
        ),
        "my_approach": (
            "Kadane: keep best_ending_here = max(x, best_ending_here + x) and track the global max."
        ),
        "optimal_approach": "One pass — O(n) time, O(1) space.",
        "time_complexity": "O(n)",
        "space_complexity": "O(1)",
        "my_code": (
            "def max_subarray(nums):\n"
            "    best_ending = best = nums[0]\n"
            "    for x in nums[1:]:\n"
            "        best_ending = max(x, best_ending + x)\n"
            "        best = max(best, best_ending)\n"
            "    return best"
        ),
        "notes": "If they ask for the subarray itself, track start indices. All-negative input is the edge case that breaks a naive max() baseline.",
        "added_days_ago": 22,
        "reviews": [
            (25, "Nailed it", 150, True),
            (24, "Nailed it", 120, True),
            (2, "Nailed it", 135, True),
        ],
    },
]


def derive_state(reviews: list[tuple]):
    """Replay review history through the Leitner rules (as the app would)."""
    box, count, last, next_due, confidence = 1, 0, None, None, None
    for days, conf, _secs, _solved in reviews:
        at = now_utc() - timedelta(days=days)
        box = box_after_review(box, conf)
        count += 1
        last = at
        next_due = due_datetime_for(box, at)
        confidence = conf
    return box, count, last, next_due, confidence


def seed(force: bool = False) -> None:
    init_db()
    db = get_db()
    existing = db.execute("SELECT COUNT(*) FROM questions").fetchone()[0]
    if existing and not force:
        print(
            f"prepvault.db already has {existing} question(s) — leaving it alone.\n"
            "Use --force to wipe and re-seed."
        )
        return
    if existing:
        db.execute("DELETE FROM review_log")
        db.execute("DELETE FROM questions")
        print(f"Cleared {existing} question(s).")

    for spec in QUESTIONS:
        box, count, last, next_due, confidence = derive_state(spec.get("reviews", []))
        db.execute(
            """INSERT INTO questions
               (title, source_url, company, difficulty, topic_tags, question_text,
                my_approach, optimal_approach, time_complexity, space_complexity,
                my_code, notes, date_added, last_reviewed_at, review_count,
                box_level, next_review_due, confidence)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                spec["title"], spec["source_url"], spec["company"], spec["difficulty"],
                json.dumps(spec["topic_tags"]), spec["question_text"],
                spec["my_approach"], spec["optimal_approach"], spec["time_complexity"],
                spec["space_complexity"], spec["my_code"], spec["notes"],
                days_ago(spec["added_days_ago"]), to_iso(last), count, box,
                to_iso(next_due), confidence,
            ),
        )
        qid = db.execute("SELECT last_insert_rowid()").fetchone()[0]
        for days, conf, secs, solved in spec.get("reviews", []):
            db.execute(
                """INSERT INTO review_log
                   (question_id, reviewed_at, time_taken_seconds, confidence, solved_in_time)
                   VALUES (?,?,?,?,?)""",
                (qid, days_ago(days), secs, conf, int(solved)),
            )
    db.commit()
    total = db.execute("SELECT COUNT(*) FROM questions").fetchone()[0]
    logs = db.execute("SELECT COUNT(*) FROM review_log").fetchone()[0]
    db.close()
    print(f"Seeded {total} questions and {logs} reviews into {DB_PATH}")


if __name__ == "__main__":
    seed(force="--force" in sys.argv)
