"""IELTS Answer-Only extractor: bracket expansion, wordLimit parsing, and context windows."""

from __future__ import annotations

import itertools
import re
from collections.abc import Sequence
from typing import Any

from align.types import AlignedSegment
from extract.distractors import detect_distractor_in_window

_WORD_COUNT_MAP = {
    "one": 1,
    "a": 1,
    "an": 1,
    "1": 1,
    "two": 2,
    "2": 2,
    "three": 3,
    "3": 3,
    "four": 4,
    "4": 4,
    "five": 5,
    "5": 5,
}
_SLASH_SPLIT_RE = re.compile(r"\s+/\s+|(?<=[A-Za-z)])/(?=[A-Za-z(])")
_SLASH_KEEP_UNITS = frozenset({"km/h", "m/s", "a/c"})
_MAX_BRACKET_GROUPS = 6


def _expand_single_branch(branch: str) -> list[str]:
    if "(" not in branch and ")" not in branch:
        cleaned = " ".join(branch.split()).strip()
        return [cleaned] if cleaned else []

    # Verify parentheses are balanced and non-nested.
    depth = 0
    for ch in branch:
        if ch == "(":
            depth += 1
            if depth > 1:
                raise ValueError(f"Nested brackets are not supported in answer key: {branch!r}")
        elif ch == ")":
            depth -= 1
            if depth < 0:
                raise ValueError(f"Unbalanced ')' in answer key: {branch!r}")
    if depth != 0:
        raise ValueError(f"Unbalanced '(' in answer key: {branch!r}")

    parts: list[list[str]] = []
    pos = 0
    group_count = 0
    for match in re.finditer(r"\(([^()]+)\)", branch):
        group_count += 1
        if group_count > _MAX_BRACKET_GROUPS:
            raise ValueError(f"Too many optional bracket groups in key: {branch!r}")
        if match.start() > pos:
            parts.append([branch[pos : match.start()]])
        inner = match.group(1)
        parts.append(["", inner])
        pos = match.end()

    if pos < len(branch):
        parts.append([branch[pos:]])

    results: list[str] = []
    for combo in itertools.product(*parts):
        joined = " ".join("".join(combo).split()).strip()
        if joined and joined not in results:
            results.append(joined)
    return results


def expand_ielts_brackets(raw_key: str) -> list[str]:
    """Expand official IELTS bracket/slash keys (e.g. 'detail(s)', '(the) library')."""
    text = " ".join(raw_key.strip().split())
    if not text:
        raise ValueError("Answer key cannot be empty.")

    if text.lower() in _SLASH_KEEP_UNITS:
        branches = [text]
    else:
        branches = [b.strip() for b in _SLASH_SPLIT_RE.split(text) if b.strip()]
    expanded: list[str] = []
    for branch in branches:
        for item in _expand_single_branch(branch):
            if item not in expanded:
                expanded.append(item)

    if not expanded:
        raise ValueError(f"Answer key produced no valid options: {raw_key!r}")
    for ans in expanded:
        if "(" in ans or ")" in ans:
            raise ValueError(f"Expanded answer still contains brackets: {ans!r}")
    return expanded


def parse_word_limit(label: str) -> dict[str, Any]:
    """Parse an IELTS rubric string into {maxWords, allowNumber, label}."""
    cleaned = " ".join(label.strip().split())
    if not cleaned:
        raise ValueError("wordLimit label cannot be empty.")

    low = cleaned.lower()
    allow_number = ("number" in low) or ("numbers" in low)

    max_words: int | None = None
    m_words = re.search(
        r"\b(?:no\s+more\s+than\s+)?(a|an|one|two|three|four|five|1|2|3|4|5)\s+words?\b",
        low,
    )
    if m_words:
        max_words = _WORD_COUNT_MAP[m_words.group(1)]
    else:
        m_nums = re.search(
            r"\b(?:no\s+more\s+than\s+)?(a|an|one|two|three|four|five|1|2|3|4|5)\s+numbers?\b",
            low,
        )
        if m_nums:
            max_words = _WORD_COUNT_MAP[m_nums.group(1)]
            allow_number = True

    if max_words is None:
        raise ValueError(f"Could not parse IELTS word limit from label: {label!r}")

    return {
        "maxWords": max_words,
        "allowNumber": allow_number,
        "label": cleaned,
    }


def _normalize_match_text(value: str) -> str:
    cleaned = value.lower().replace("\u2019", "'")
    cleaned = re.sub(r"[^\w£$€.]+", " ", cleaned)
    cleaned = re.sub(r"(?<!\d)\.|\.(?!\d)", " ", cleaned)
    return " ".join(cleaned.split()).strip()


def locate_answer_window(
    accepted_answers: Sequence[str],
    segments: Sequence[AlignedSegment],
    duration_sec: float,
    hint_time: float | None = None,
    trap_time: float | None = None,
    min_window_sec: float = 10.0,
    max_window_sec: float = 25.0,
) -> tuple[float, float, float]:
    """Find answer timestamp and build a 10-25s context window around answer/trap."""
    answer_time: float | None = hint_time
    matched_seg: AlignedSegment | None = None

    if answer_time is None and segments:
        norm_answers = [_normalize_match_text(a) for a in accepted_answers if a.strip()]
        for seg in segments:
            if seg.is_instruction:
                continue
            seg_norm = f" {_normalize_match_text(seg.display_text)} "
            seg_norm_bare = re.sub(r"[£$€]", "", seg_norm)
            for ans_norm in norm_answers:
                if not ans_norm:
                    continue
                if f" {ans_norm} " in seg_norm or (
                    ans_norm[0] not in "£$€" and f" {ans_norm} " in seg_norm_bare
                ):
                    matched_seg = seg
                    answer_time = round((seg.start + seg.end) / 2.0, 3)
                    first_word = ans_norm.split()[0]
                    for tok in seg.tokens:
                        tok_norm = _normalize_match_text(tok.text)
                        if tok_norm and (
                            tok_norm == first_word or tok_norm.lstrip("£$€") == first_word
                        ):
                            answer_time = round(tok.start, 3)
                            break
                    break
            if matched_seg is not None:
                break

    if answer_time is None:
        if segments:
            mid_seg = segments[len(segments) // 2]
            answer_time = round((mid_seg.start + mid_seg.end) / 2.0, 3)
        else:
            answer_time = round(duration_sec / 2.0, 3)

    anchor_lo = min(answer_time, trap_time) if trap_time is not None else answer_time
    anchor_hi = max(answer_time, trap_time) if trap_time is not None else answer_time

    win_start = max(0.0, anchor_lo - 6.0)
    win_end = min(duration_sec, anchor_hi + 4.0)

    if matched_seg is not None:
        win_start = min(win_start, max(0.0, matched_seg.start - 4.0))
        win_end = max(win_end, min(duration_sec, matched_seg.end + 2.0))

    span = win_end - win_start
    if span < min_window_sec and duration_sec > 0.0:
        needed = min_window_sec - span
        win_start = max(0.0, win_start - needed * 0.7)
        win_end = min(duration_sec, win_start + min_window_sec)
        if (win_end - win_start) < min_window_sec:
            win_start = max(0.0, win_end - min_window_sec)
    elif span > max_window_sec:
        # Center around answer_time while keeping trap_time if possible.
        win_start = max(0.0, anchor_hi - max_window_sec + 3.0)
        win_end = min(duration_sec, win_start + max_window_sec)
        if answer_time < win_start or answer_time > win_end:
            win_start = max(0.0, answer_time - max_window_sec * 0.6)
            win_end = min(duration_sec, win_start + max_window_sec)

    win_start = round(max(0.0, min(win_start, max(0.0, duration_sec - 0.1))), 3)
    win_end = round(min(duration_sec, max(win_end, win_start + 0.1)), 3)
    return win_start, win_end, round(answer_time, 3)


def extract_answer_items(
    raw_questions: Sequence[dict[str, Any]],
    segments: Sequence[AlignedSegment],
    duration_sec: float,
    auto_detect_distractors: bool = True,
) -> list[dict[str, Any]]:
    """Build schema-valid AnswerItem dicts from raw question definitions."""
    items: list[dict[str, Any]] = []
    for raw in raw_questions:
        q_num = int(raw["questionNumber"])
        q_type = str(raw["questionType"])
        prompt = str(raw["promptWithBlank"]).strip()

        raw_accepted = raw.get("acceptedAnswers")
        if raw_accepted is None:
            raw_key = str(raw["answer"])
            accepted = expand_ielts_brackets(raw_key)
        else:
            accepted = []
            for entry in raw_accepted:
                for exp in expand_ielts_brackets(str(entry)):
                    if exp not in accepted:
                        accepted.append(exp)

        word_limit_obj: dict[str, Any] | None = None
        if "wordLimit" in raw and raw["wordLimit"] is not None:
            wl = raw["wordLimit"]
            if isinstance(wl, str):
                word_limit_obj = parse_word_limit(wl)
            elif isinstance(wl, dict):
                word_limit_obj = {
                    "maxWords": int(wl["maxWords"]),
                    "allowNumber": bool(wl["allowNumber"]),
                    "label": str(wl["label"]),
                }
        elif "wordLimitLabel" in raw and raw["wordLimitLabel"]:
            word_limit_obj = parse_word_limit(str(raw["wordLimitLabel"]))

        explicit_distractor = raw.get("distractor")
        hint_trap_time = (
            float(explicit_distractor["trapTime"])
            if isinstance(explicit_distractor, dict) and "trapTime" in explicit_distractor
            else None
        )
        hint_answer_time = (
            float(explicit_distractor["answerTime"])
            if isinstance(explicit_distractor, dict) and "answerTime" in explicit_distractor
            else raw.get("answerTime")
        )
        if hint_answer_time is not None:
            hint_answer_time = float(hint_answer_time)

        if "windowStart" in raw and "windowEnd" in raw:
            if duration_sec <= 0:
                raise ValueError(f"duration_sec must be > 0, got {duration_sec}")
            raw_start = float(raw["windowStart"])
            raw_end = float(raw["windowEnd"])
            win_start = round(max(0.0, min(raw_start, max(0.0, duration_sec - 0.1))), 3)
            win_end = round(min(duration_sec, max(raw_end, win_start + 0.1)), 3)
            answer_time = hint_answer_time if hint_answer_time is not None else win_end
        else:
            win_start, win_end, answer_time = locate_answer_window(
                accepted,
                segments,
                duration_sec=duration_sec,
                hint_time=hint_answer_time,
                trap_time=hint_trap_time,
            )

        distractor = explicit_distractor
        if distractor is None and auto_detect_distractors and segments:
            distractor = detect_distractor_in_window(
                segments=segments,
                accepted_answers=accepted,
                window_start=win_start,
                window_end=win_end,
                answer_time=answer_time,
                question_type=q_type,
            )

        entry_out: dict[str, Any] = {
            "questionNumber": q_num,
            "questionType": q_type,
            "promptWithBlank": prompt,
            "windowStart": win_start,
            "windowEnd": win_end,
            "acceptedAnswers": accepted,
        }
        if word_limit_obj is not None:
            entry_out["wordLimit"] = word_limit_obj
        if raw.get("options"):
            entry_out["options"] = [str(o).strip() for o in raw["options"] if str(o).strip()]
        if distractor is not None:
            entry_out["distractor"] = distractor

        items.append(entry_out)

    return items
