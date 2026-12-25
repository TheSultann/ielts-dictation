"""Real IELTS Spelling & Numbers extractor (names, postcodes, phones, dates, times, prices)."""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Any

from align.types import AlignedSegment
from extract.segments import is_instruction_text

_HYPHEN_SPELL_RE = re.compile(
    r"\b(?P<seq>(?:[A-Za-z]-){2,}[A-Za-z])\b"
)
_SPACE_SPELL_RE = re.compile(
    r"\b(?P<seq>(?:[A-Za-z]\s+){3,}[A-Za-z])\b"
)
_POSTCODE_RE = re.compile(r"\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b")
_POSTCODE_CONTEXT_RE = re.compile(r"\b(?:postcode|post\s*code|zip\s*code)\b", re.IGNORECASE)
_PHONE_CONTEXT_RE = re.compile(
    r"\b(?:phone|telephone|mobile|cell|fax|contact\s+number|call\s+me\s+on)\b",
    re.IGNORECASE,
)
_PHONE_DIGITS_RE = re.compile(r"(?:(?<![\w+])\+|(?<![\w+])\b)\d[\d\s-]{5,}\d\b")
_PRICE_RE = re.compile(r"([£$€]\s*\d+(?:,\d{3})*(?:\.\d{1,2})?)")
_MONTHS = (
    "January|February|March|April|May|June|July|August|"
    "September|October|November|December"
)
_DATE_DM_RE = re.compile(rf"\b(\d{{1,2}}(?:st|nd|rd|th)?\s+(?:{_MONTHS}))\b", re.IGNORECASE)
_DATE_MD_RE = re.compile(rf"\b((?:{_MONTHS})\s+\d{{1,2}}(?:st|nd|rd|th)?)\b", re.IGNORECASE)
_TIME_COLON_RE = re.compile(
    r"\b((?:[01]?\d|2[0-3])[:.]\d{2}(?:\s*(?:a\.?m\.?|p\.?m\.?))?)\b",
    re.IGNORECASE,
)
_TIME_MERIDIEM_RE = re.compile(
    r"(?<![:.\d])\b((?:1[0-2]|[1-9])\s*(?:a\.?m\.?|p\.?m\.?))\b",
    re.IGNORECASE,
)
_CODE_CONTEXT_RE = re.compile(
    r"\b(?:code|reference|ref|booking|flight|room|membership|id|pass)\b",
    re.IGNORECASE,
)
_CODE_RE = re.compile(r"\b([A-Z]{1,4}-?\d{2,5}[A-Z]?|\d{2,4}-[A-Z]{1,3})\b")
_NUMBER_RE = re.compile(r"\b(\d{2,}(?:,\d{3})*(?:\.\d+)?)\b")


def _infer_name_prompt(text: str) -> str:
    low = text.lower()
    if any(k in low for k in ("surname", "last name", "family name")):
        return "Surname"
    if "first name" in low:
        return "First name"
    if any(k in low for k in ("street", "road", "avenue", "lane", "address")):
        return "Street name"
    return "Name"


def _reconstruct_spelled_name(seq: str, full_text: str) -> str:
    letters = re.sub(r"[^A-Za-z]", "", seq)
    if not letters:
        return ""
    candidate = letters.capitalize()
    # If full word already appears in the same segment (e.g. "Caulfield, C-A-U-L-F-I-E-L-D"),
    # preserve its canonical casing (e.g. McAllister, OConnor).
    for word in re.findall(r"[A-Za-z']+", full_text):
        if word.replace("'", "").lower() == candidate.lower() and len(word) >= 3:
            return word
    return candidate


def _expand_date_variants(date_str: str) -> list[str]:
    cleaned = " ".join(date_str.split())
    variants = [cleaned]
    invalid_th_days = {"1", "2", "3", "21", "22", "23", "31"}
    dm = re.fullmatch(r"(\d{1,2})(st|nd|rd|th)?\s+([A-Za-z]+)", cleaned, re.IGNORECASE)
    if dm:
        day, _, month = dm.groups()
        month_cap = month.capitalize()
        for v in (f"{day} {month_cap}", f"{month_cap} {day}", f"{day}th {month_cap}"):
            skip_bad_ord = v.endswith(f"{day}th {month_cap}") and day in invalid_th_days
            if v not in variants and not skip_bad_ord:
                variants.append(v)
    md = re.fullmatch(r"([A-Za-z]+)\s+(\d{1,2})(st|nd|rd|th)?", cleaned, re.IGNORECASE)
    if md:
        month, day, _ = md.groups()
        month_cap = month.capitalize()
        for v in (f"{month_cap} {day}", f"{day} {month_cap}"):
            if v not in variants:
                variants.append(v)
    return variants


def _span_for_match(
    seg: AlignedSegment,
    match_text: str,
    duration_sec: float | None,
) -> tuple[float, float]:
    norm_target = re.sub(r"[^\w]", "", match_text.lower())
    matched_tokens = [
        tok
        for tok in seg.tokens
        if (tok_norm := re.sub(r"[^\w]", "", tok.text.lower()))
        and norm_target
        and (
            tok_norm == norm_target
            or norm_target in tok_norm
            or (len(tok_norm) >= 2 and tok_norm in norm_target)
        )
    ]
    if matched_tokens:
        start = max(0.0, round(min(seg.start, matched_tokens[0].start - 0.5), 3))
        end = round(max(seg.end, matched_tokens[-1].end + 0.5), 3)
    else:
        start = round(max(0.0, seg.start), 3)
        end = round(seg.end, 3)

    if duration_sec is not None:
        end = min(duration_sec, end)
        if start >= end:
            start = max(0.0, round(end - 0.15, 3))
    end = max(end, round(start + 0.15, 3))
    return start, end


def _overlaps_claimed(span: tuple[int, int], claimed_spans: Sequence[tuple[int, int]]) -> bool:
    return any(span[0] < end and span[1] > start for start, end in claimed_spans)


def extract_spelling_items(
    segments: Sequence[AlignedSegment],
    duration_sec: float | None = None,
    include_standalone_numbers: bool = True,
) -> list[dict[str, Any]]:
    """Detect real IELTS Part 1/factual spelling, code, date, time, price, and number items."""
    items: list[dict[str, Any]] = []
    seen_keys: set[tuple[str, str, int]] = set()

    def _add_item(
        seg: AlignedSegment,
        kind: str,
        prompt: str,
        answer: str,
        accepted: list[str],
    ) -> None:
        clean_ans = " ".join(answer.split()).strip()
        if not clean_ans:
            return
        dedup_key = (kind, clean_ans.lower(), int(round(seg.start)))
        if dedup_key in seen_keys:
            return
        seen_keys.add(dedup_key)

        unique_accepted: list[str] = []
        for cand in [clean_ans, *accepted]:
            c = " ".join(cand.split()).strip()
            if c and "(" not in c and ")" not in c and c not in unique_accepted:
                unique_accepted.append(c)

        start, end = _span_for_match(seg, clean_ans, duration_sec)
        items.append(
            {
                "id": f"sp-{len(items) + 1}",
                "kind": kind,
                "start": start,
                "end": end,
                "prompt": prompt,
                "answer": clean_ans,
                "acceptedAnswers": unique_accepted,
            }
        )

    for seg in segments:
        if seg.is_instruction or is_instruction_text(seg.display_text, seg.speaker):
            continue

        text = seg.display_text
        claimed_spans: list[tuple[int, int]] = []

        # 1. Spelled names (C-A-U-L-F-I-E-L-D or C A U L F I E L D)
        for pattern in (_HYPHEN_SPELL_RE, _SPACE_SPELL_RE):
            for match in pattern.finditer(text):
                seq = match.group("seq")
                name = _reconstruct_spelled_name(seq, text)
                if len(name) >= 3:
                    claimed_spans.append(match.span("seq"))
                    _add_item(seg, "name", _infer_name_prompt(text), name, [name])

        # 2. Postcodes
        has_postcode_cue = bool(_POSTCODE_CONTEXT_RE.search(text))
        postcode_pattern = (
            re.compile(_POSTCODE_RE.pattern, re.IGNORECASE) if has_postcode_cue else _POSTCODE_RE
        )
        for match in postcode_pattern.finditer(text):
            raw_pc = match.group(1).upper()
            compact = re.sub(r"\s+", "", raw_pc)
            if len(compact) >= 5:
                canonical = f"{compact[:-3]} {compact[-3:]}"
                claimed_spans.append(match.span(1))
                _add_item(seg, "postcode", "Postcode", canonical, [canonical, compact])

        # 3. Phone numbers
        has_phone_cue = bool(_PHONE_CONTEXT_RE.search(text))
        for match in _PHONE_DIGITS_RE.finditer(text):
            raw_ph = match.group(0).strip()
            digits_only = re.sub(r"\D", "", raw_ph)
            compact = re.sub(r"[\s-]+", "", raw_ph)
            if len(digits_only) >= 7 and (has_phone_cue or raw_ph.startswith(("0", "+"))):
                claimed_spans.append(match.span(0))
                _add_item(seg, "phone", "Phone number", raw_ph, [raw_ph, compact, digits_only])

        # 4. Prices
        for match in _PRICE_RE.finditer(text):
            raw_price = re.sub(r"\s+", "", match.group(1))
            bare = raw_price[1:]
            claimed_spans.append(match.span(1))
            _add_item(seg, "price", "Price", raw_price, [raw_price, bare])

        # 5. Dates
        for pattern in (_DATE_DM_RE, _DATE_MD_RE):
            for match in pattern.finditer(text):
                raw_date = match.group(1)
                claimed_spans.append(match.span(1))
                _add_item(seg, "date", "Date", raw_date, _expand_date_variants(raw_date))

        # 6. Times
        for pattern in (_TIME_COLON_RE, _TIME_MERIDIEM_RE):
            for match in pattern.finditer(text):
                if _overlaps_claimed(match.span(1), claimed_spans):
                    continue
                raw_time = " ".join(match.group(1).split())
                claimed_spans.append(match.span(1))
                canonical = raw_time.replace(".", ":")
                _add_item(seg, "time", "Time", canonical, [canonical, raw_time])

        # 7. Reference codes
        if _CODE_CONTEXT_RE.search(text):
            for match in _CODE_RE.finditer(text):
                if _overlaps_claimed(match.span(1), claimed_spans):
                    continue
                code = match.group(1).upper()
                claimed_spans.append(match.span(1))
                _add_item(seg, "code", "Reference code", code, [code, code.replace("-", "")])

        # 8. Standalone factual numbers
        if include_standalone_numbers:
            for match in _NUMBER_RE.finditer(text):
                if _overlaps_claimed(match.span(1), claimed_spans):
                    continue
                num_str = match.group(1)
                _add_item(
                    seg,
                    "number",
                    "Number",
                    num_str,
                    [num_str, num_str.replace(",", "")],
                )

    return items
