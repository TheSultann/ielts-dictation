"""IELTS distractor trap detector (self-correction, cross-speaker, negation, time shift)."""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Any

from align.types import AlignedSegment

_SELF_CORRECTION_RE = re.compile(
    r"\b(?:sorry|actually|i mean|no,?\s+wait|wait|hang on|oh no|rather|instead|or\s+no)\b",
    re.IGNORECASE,
)
_CROSS_CORRECTION_RE = re.compile(
    r"\b(?:actually|no|wait|i thought|didn't it|used to be|changed to|not quite)\b",
    re.IGNORECASE,
)
_TIME_SHIFT_RE = re.compile(
    r"\b(?:used to|last year|previously|originally|earlier|before|until|formerly)\b",
    re.IGNORECASE,
)
_NEGATION_RE = re.compile(
    r"\b(?:not|won't|isn't|aren't|doesn't|didn't|cancelled|closed|no longer|except)\b",
    re.IGNORECASE,
)

_PRICE_CAND_RE = re.compile(r"[£$€]\s*\d+(?:,\d{3})*(?:\.\d{1,2})?")
_TIME_CAND_RE = re.compile(
    r"\b(?:[01]?\d|2[0-3])[:.]\d{2}(?:\s*(?:a\.?m\.?|p\.?m\.?))?\b"
    r"|\b(?:1[0-2]|[1-9])\s*(?:a\.?m\.?|p\.?m\.?)\b",
    re.IGNORECASE,
)
_WEEKDAY_CAND_RE = re.compile(
    r"\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b",
    re.IGNORECASE,
)
_MONTHS = (
    "January|February|March|April|May|June|July|August|"
    "September|October|November|December"
)
_DATE_CAND_RE = re.compile(
    rf"\b\d{{1,2}}(?:st|nd|rd|th)?(?:\s+of)?\s+(?:{_MONTHS})\b"
    rf"|\b(?:{_MONTHS})\s+\d{{1,2}}(?:st|nd|rd|th)?\b",
    re.IGNORECASE,
)
_MONTH_CAND_RE = re.compile(rf"\b({_MONTHS})\b", re.IGNORECASE)
_DATE_DM_PARSE_RE = re.compile(
    rf"^\s*(\d{{1,2}})(?:st|nd|rd|th)?(?:\s+of)?\s+({_MONTHS})\s*$",
    re.IGNORECASE,
)
_DATE_MD_PARSE_RE = re.compile(
    rf"^\s*({_MONTHS})\s+(\d{{1,2}})(?:st|nd|rd|th)?\s*$",
    re.IGNORECASE,
)
_NUMBER_CAND_RE = re.compile(r"\b\d+(?:,\d{3})*(?:\.\d+)?\b")


def _norm(text: str) -> str:
    return re.sub(r"[^\w.]+", "", text.lower())


def _date_key(text: str) -> tuple[str, int] | None:
    dm = _DATE_DM_PARSE_RE.match(text)
    if dm:
        return (dm.group(2).lower(), int(dm.group(1)))
    md = _DATE_MD_PARSE_RE.match(text)
    if md:
        return (md.group(1).lower(), int(md.group(2)))
    return None


def _extract_compatible_candidates(text: str, accepted_answers: Sequence[str]) -> list[str]:
    joined_ans = " ".join(accepted_answers)
    if re.search(r"[£$€]", joined_ans) or re.fullmatch(r"\d+\.\d{2}", accepted_answers[0]):
        prices = [m.group(0).replace(" ", "") for m in _PRICE_CAND_RE.finditer(text)]
        if prices:
            return prices
        return [m.group(0) for m in _NUMBER_CAND_RE.finditer(text)]

    if any(_TIME_CAND_RE.search(a) for a in accepted_answers):
        return [m.group(0) for m in _TIME_CAND_RE.finditer(text)]

    if any(_WEEKDAY_CAND_RE.search(a) for a in accepted_answers):
        return [m.group(0) for m in _WEEKDAY_CAND_RE.finditer(text)]

    if any(_DATE_CAND_RE.search(a) for a in accepted_answers):
        date_matches = list(_DATE_CAND_RE.finditer(text))
        dates = [m.group(0) for m in date_matches]
        date_spans = [m.span() for m in date_matches]
        ans_months = {
            m.group(1).lower()
            for a in accepted_answers
            for m in _MONTH_CAND_RE.finditer(a)
        }
        other_months = [
            m.group(0)
            for m in _MONTH_CAND_RE.finditer(text)
            if m.group(1).lower() not in ans_months
            and not any(s <= m.start() and m.end() <= e for s, e in date_spans)
        ]
        return [*dates, *other_months]

    if any(_MONTH_CAND_RE.search(a) for a in accepted_answers):
        return [m.group(0) for m in _MONTH_CAND_RE.finditer(text)]

    if any(re.fullmatch(r"\d+(?:,\d{3})*(?:\.\d+)?", a.strip()) for a in accepted_answers):
        return [m.group(0) for m in _NUMBER_CAND_RE.finditer(text)]

    return []


def _find_trap_time(seg: AlignedSegment, trap_text: str) -> float:
    trap_norm = _norm(trap_text)
    if not trap_norm:
        return round(seg.start, 3)

    boundary_re = re.compile(rf"^{re.escape(trap_norm)}(?:\.|$)")
    for tok_idx in range(len(seg.tokens)):
        joined = ""
        for j in range(tok_idx, min(len(seg.tokens), tok_idx + 4)):
            joined += _norm(seg.tokens[j].text)
            if boundary_re.match(joined):
                return round(seg.tokens[tok_idx].start, 3)

    for tok in seg.tokens:
        tok_norm = _norm(tok.text)
        if tok_norm.startswith(trap_norm) or trap_norm in tok_norm:
            return round(tok.start, 3)

    return round(seg.start, 3)


def detect_distractor_in_window(
    segments: Sequence[AlignedSegment],
    accepted_answers: Sequence[str],
    window_start: float,
    window_end: float,
    answer_time: float,
    question_type: str = "note_completion",
) -> dict[str, Any] | None:
    """Detect a spoken distractor trap preceding the true answer in [window_start, window_end]."""
    del question_type
    norm_answers = {_norm(a) for a in accepted_answers if _norm(a)}
    if not norm_answers:
        return None
    ans_date_keys = {k for a in accepted_answers if (k := _date_key(a)) is not None}

    in_window = [
        seg
        for seg in segments
        if not seg.is_instruction and seg.end >= window_start and seg.start <= window_end
    ]
    if not in_window:
        return None

    # Locate the segment that delivers the true answer.
    ans_seg_idx: int | None = None
    for idx, seg in enumerate(in_window):
        if seg.start <= answer_time <= seg.end:
            ans_seg_idx = idx
            break
    if ans_seg_idx is None:
        for idx, seg in enumerate(in_window):
            seg_norm = _norm(seg.display_text)
            if any(a in seg_norm for a in norm_answers) or (
                ans_date_keys
                and any(
                    _date_key(m.group(0)) in ans_date_keys
                    for m in _DATE_CAND_RE.finditer(seg.display_text)
                )
            ):
                ans_seg_idx = idx
                break
    if ans_seg_idx is None:
        return None

    ans_seg = in_window[ans_seg_idx]
    preceding = in_window[: ans_seg_idx + 1]

    for seg_idx, seg in enumerate(preceding):
        candidates = _extract_compatible_candidates(seg.display_text, accepted_answers)
        trap_candidates = [
            c
            for c in candidates
            if _norm(c) not in norm_answers
            and ((dk := _date_key(c)) is None or dk not in ans_date_keys)
        ]
        if not trap_candidates:
            continue

        trap_text = trap_candidates[0]
        trap_time = _find_trap_time(seg, trap_text)

        if trap_time > answer_time:
            continue

        combined_context = " ".join(s.display_text for s in preceding[seg_idx:])
        pattern: str | None = None
        if seg.speaker != ans_seg.speaker and (
            _CROSS_CORRECTION_RE.search(ans_seg.display_text)
            or _SELF_CORRECTION_RE.search(ans_seg.display_text)
        ):
            pattern = "cross_speaker_correction"
        elif _SELF_CORRECTION_RE.search(combined_context):
            pattern = "self_correction"
        elif _TIME_SHIFT_RE.search(combined_context):
            pattern = "time_shift"
        elif _NEGATION_RE.search(seg.display_text):
            pattern = "negation"

        if pattern is None:
            continue

        return {
            "trapText": trap_text,
            "trapTime": trap_time,
            "answerTime": round(answer_time, 3),
            "pattern": pattern,
            "speakerId": ans_seg.speaker,
            "explanation": (
                f"Distractor '{trap_text}' mentioned at {trap_time:.1f}s, "
                f"corrected to '{accepted_answers[0]}' at {answer_time:.1f}s ({pattern})."
            ),
        }

    return None


def extract_distractors(answer_items: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Return a clean list of distractor training cards extracted from answerItems."""
    cards: list[dict[str, Any]] = []
    for item in answer_items:
        distractor = item.get("distractor")
        if not isinstance(distractor, dict):
            continue
        cards.append(
            {
                "questionNumber": item["questionNumber"],
                "promptWithBlank": item["promptWithBlank"],
                "windowStart": item["windowStart"],
                "windowEnd": item["windowEnd"],
                "acceptedAnswers": list(item["acceptedAnswers"]),
                "distractor": dict(distractor),
            }
        )
    return cards
