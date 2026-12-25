"""Transcript parsing, spoken-form expansion, and display-text projection."""

from __future__ import annotations

import re
from collections.abc import Sequence

from align.types import AlignedWord, TranscriptTurn

_SPEAKER_COLON_RE = re.compile(
    r"^(?:\[(?P<tag>[^\]]+)\]\s*)?(?P<speaker>[A-Za-z][A-Za-z0-9 _-]{0,24}):\s+(?P<body>.+)$"
)
_SPEAKER_BRACKET_RE = re.compile(
    r"^\[(?P<speaker>[A-Za-z][A-Za-z0-9 _-]{0,24})\]\s+(?P<body>.+)$"
)
_EDGE_PUNCT_RE = re.compile(r"^[^\w£$€]+|[^\w%]+$")
_SENTENCE_SPLIT_RE = re.compile(
    r"(?<!\bMr)(?<!\bMrs)(?<!\bMs)(?<!\bDr)(?<!\bSt)(?<!\ba\.m)(?<!\bp\.m)(?<!\d)[.!?]+\s+"
)

_ONES = (
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
    "thirteen",
    "fourteen",
    "fifteen",
    "sixteen",
    "seventeen",
    "eighteen",
    "nineteen",
)
_TENS = ("", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety")
_ORDINALS = {
    1: "first",
    2: "second",
    3: "third",
    4: "fourth",
    5: "fifth",
    6: "sixth",
    7: "seventh",
    8: "eighth",
    9: "ninth",
    10: "tenth",
    11: "eleventh",
    12: "twelfth",
    13: "thirteenth",
    14: "fourteenth",
    15: "fifteenth",
    16: "sixteenth",
    17: "seventeenth",
    18: "eighteenth",
    19: "nineteenth",
    20: "twentieth",
    21: "twenty-first",
    22: "twenty-second",
    23: "twenty-third",
    24: "twenty-fourth",
    25: "twenty-fifth",
    26: "twenty-sixth",
    27: "twenty-seventh",
    28: "twenty-eighth",
    29: "twenty-ninth",
    30: "thirtieth",
    31: "thirty-first",
}


def _clean_word_norm(word: str) -> str:
    cleaned = word.strip().lower().replace("\u2019", "'")
    return _EDGE_PUNCT_RE.sub("", cleaned)


def _int_to_words(n: int, use_and: bool = False) -> str:
    if n < 0:
        return f"minus {_int_to_words(-n, use_and=use_and)}"
    if n < 20:
        return _ONES[n]
    if n < 100:
        tens, rem = divmod(n, 10)
        return _TENS[tens] if rem == 0 else f"{_TENS[tens]} {_ONES[rem]}"
    if n < 1000:
        hundreds, rem = divmod(n, 100)
        if rem == 0:
            return f"{_ONES[hundreds]} hundred"
        joiner = " and " if use_and else " "
        return f"{_ONES[hundreds]} hundred{joiner}{_int_to_words(rem, use_and=use_and)}"
    if n < 1_000_000:
        thousands, rem = divmod(n, 1000)
        prefix = f"{_int_to_words(thousands, use_and=use_and)} thousand"
        if rem == 0:
            return prefix
        joiner = " and " if (use_and and rem < 100) else " "
        return f"{prefix}{joiner}{_int_to_words(rem, use_and=use_and)}"
    return str(n)


def number_to_spoken_forms(token: str) -> list[str]:
    """Generate natural IELTS spoken equivalents for numbers, years, prices, and ordinals."""
    cleaned = _clean_word_norm(token).replace(",", "")
    if not cleaned:
        return []

    forms: list[str] = []

    def _add(val: str) -> None:
        v = " ".join(val.split())
        if v and v not in forms and v != cleaned:
            forms.append(v)

    ord_match = re.fullmatch(r"(\d{1,2})(?:st|nd|rd|th)", cleaned)
    if ord_match:
        num = int(ord_match.group(1))
        if num in _ORDINALS:
            _add(_ORDINALS[num])
            _add(_ORDINALS[num].replace("-", " "))
        return forms

    price_match = re.fullmatch(r"([£$€])(\d+)(?:\.(\d{1,2}))?", cleaned)
    if price_match:
        sym, whole_s, frac_s = price_match.groups()
        whole = int(whole_s)
        unit = {"£": "pound", "$": "dollar", "€": "euro"}[sym]
        unit_pl = f"{unit}s" if whole != 1 else unit
        if frac_s is None:
            _add(f"{_int_to_words(whole)} {unit_pl}")
        else:
            frac = int(frac_s.ljust(2, "0"))
            _add(f"{_int_to_words(whole)} {unit_pl} {_int_to_words(frac)}")
            _add(f"{_int_to_words(whole)} {_int_to_words(frac)}")
        return forms

    if re.fullmatch(r"0\d{2,}", cleaned):
        digits_oh = " ".join("oh" if d == "0" else _ONES[int(d)] for d in cleaned)
        digits_zero = " ".join(_ONES[int(d)] for d in cleaned)
        _add(digits_oh)
        _add(digits_zero)
        return forms

    if re.fullmatch(r"\d+", cleaned):
        num = int(cleaned)
        if 0 <= num < 1_000_000:
            _add(_int_to_words(num, use_and=False))
            _add(_int_to_words(num, use_and=True))
        if 1900 <= num <= 2099:
            hi, lo = divmod(num, 100)
            if lo == 0:
                _add(f"{_int_to_words(hi)} hundred")
            elif lo < 10 and num >= 2000:
                _add(f"{_int_to_words(hi)} oh {_ONES[lo]}")
            else:
                _add(f"{_int_to_words(hi)} {_int_to_words(lo)}")
        return forms

    dec_match = re.fullmatch(r"(\d+)\.(\d+)", cleaned)
    if dec_match:
        left_s, right_s = dec_match.groups()
        left_w = _int_to_words(int(left_s))
        right_digits = " ".join(_ONES[int(d)] for d in right_s)
        _add(f"{left_w} point {right_digits}")
        return forms

    return forms


def infer_word_alternates(
    display_token: str,
    matched_spoken: Sequence[str] | None = None,
) -> list[str]:
    """Build safe grader alternates for numeric/time/currency display tokens."""
    alternates = number_to_spoken_forms(display_token)
    cleaned = _clean_word_norm(display_token)

    # Only absorb matched spoken phrase when the display token contains digits
    # (so spelled-out surnames like C-A-U-L-F-I-E-L-D do not become alternates).
    if matched_spoken and re.search(r"\d", cleaned):
        spoken_phrase = " ".join(
            _clean_word_norm(w) for w in matched_spoken if _clean_word_norm(w)
        )
        if spoken_phrase and spoken_phrase != cleaned and spoken_phrase not in alternates:
            alternates.append(spoken_phrase)
    return alternates


def _normalize_speaker_label(raw: str) -> str:
    cleaned = raw.strip()
    lower = cleaned.lower()
    if lower in {"narrator", "announcer", "examiner"}:
        return "Narrator"
    if lower.startswith("speaker "):
        suffix = cleaned[8:].strip()
        if suffix:
            return suffix.upper() if len(suffix) <= 2 else suffix.title()
    return cleaned.upper() if len(cleaned) == 1 else cleaned


def split_into_sentences(text: str) -> list[str]:
    """Split a turn into sentences while preserving decimals, times, and abbreviations."""
    normalized = " ".join(text.strip().split())
    if not normalized:
        return []
    parts = [p.strip() for p in _SENTENCE_SPLIT_RE.split(normalized) if p.strip()]
    return parts or [normalized]


def parse_transcript_lines(raw_text: str) -> list[TranscriptTurn]:
    """Parse raw transcript text with optional speaker labels into sentence turns."""
    turns: list[TranscriptTurn] = []
    current_speaker = "A"

    for raw_line in raw_text.splitlines():
        line = raw_line.strip()
        if not line:
            continue

        is_instruction: bool | None = None
        if line.upper().startswith("[INSTRUCTION]"):
            is_instruction = True
            line = line[len("[INSTRUCTION]") :].strip()
            if not line:
                continue

        speaker = current_speaker
        body = line

        m_colon = _SPEAKER_COLON_RE.match(line)
        if m_colon:
            if m_colon.group("tag") and m_colon.group("tag").strip().upper() == "INSTRUCTION":
                is_instruction = True
            speaker = _normalize_speaker_label(m_colon.group("speaker"))
            body = m_colon.group("body").strip()
            current_speaker = speaker
        else:
            m_bracket = _SPEAKER_BRACKET_RE.match(line)
            if m_bracket:
                tag = m_bracket.group("speaker").strip()
                if tag.upper() == "INSTRUCTION":
                    is_instruction = True
                else:
                    speaker = _normalize_speaker_label(tag)
                    current_speaker = speaker
                body = m_bracket.group("body").strip()

        if speaker == "Narrator" and is_instruction is None:
            is_instruction = True

        for sentence in split_into_sentences(body):
            turns.append(
                TranscriptTurn(
                    speaker=speaker,
                    display_text=sentence,
                    is_instruction=is_instruction,
                )
            )
    return turns


def _lcs_matches(left: Sequence[str], right: Sequence[str]) -> list[tuple[int, int]]:
    """Return strictly increasing matched index pairs via Longest Common Subsequence."""
    n = len(left)
    m = len(right)
    if n == 0 or m == 0:
        return []

    dp = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        li = left[i]
        row = dp[i]
        next_row = dp[i + 1]
        for j in range(m - 1, -1, -1):
            if li == right[j] and li != "":
                row[j] = 1 + next_row[j + 1]
            else:
                row[j] = next_row[j] if next_row[j] >= row[j + 1] else row[j + 1]

    matches: list[tuple[int, int]] = []
    i = 0
    j = 0
    while i < n and j < m:
        if left[i] == right[j] and left[i] != "":
            matches.append((i, j))
            i += 1
            j += 1
        elif dp[i + 1][j] >= dp[i][j + 1]:
            i += 1
        else:
            j += 1
    return matches


def _distribute_span(
    display_words: Sequence[str],
    span_start: float,
    span_end: float,
    matched_spoken: Sequence[AlignedWord],
) -> list[AlignedWord]:
    """Allocate [span_start, span_end] across unmatched display words cleanly."""
    count = len(display_words)
    if count == 0:
        return []

    safe_start = max(0.0, span_start)
    safe_end = max(safe_start + 0.04 * count, span_end)

    if count == 1:
        word_text = display_words[0]
        spoken_texts = [w.text for w in matched_spoken]
        return [
            AlignedWord(
                text=word_text,
                start=round(safe_start, 3),
                end=round(safe_end, 3),
                alternates=infer_word_alternates(word_text, spoken_texts),
            )
        ]

    weights = [max(1, len(_clean_word_norm(w)) or len(w)) for w in display_words]
    total_w = float(sum(weights))
    total_dur = safe_end - safe_start

    out: list[AlignedWord] = []
    cursor = safe_start
    for idx, word_text in enumerate(display_words):
        dur = total_dur * (weights[idx] / total_w)
        end_t = safe_end if idx == count - 1 else min(safe_end, cursor + dur)
        out.append(
            AlignedWord(
                text=word_text,
                start=round(cursor, 3),
                end=round(end_t, 3),
                alternates=infer_word_alternates(word_text),
            )
        )
        cursor = end_t
    return out


def project_spoken_to_display(
    display_words: Sequence[str],
    spoken_words: Sequence[AlignedWord],
    segment_start: float,
    segment_end: float,
) -> list[AlignedWord]:
    """Project spoken-form forced-aligner timestamps back onto clean display tokens."""
    clean_display = [w for w in display_words if w.strip()]
    if not clean_display:
        return []

    if not spoken_words:
        return _distribute_span(clean_display, segment_start, segment_end, [])

    d_norms = [_clean_word_norm(w) for w in clean_display]
    s_norms = [_clean_word_norm(w.text) for w in spoken_words]
    anchors = _lcs_matches(d_norms, s_norms)

    projected: list[AlignedWord] = []
    d_cursor = 0
    s_cursor = 0
    time_cursor = max(0.0, min(segment_start, spoken_words[0].start))

    sentinel_anchors = [*anchors, (len(clean_display), len(spoken_words))]
    for d_idx, s_idx in sentinel_anchors:
        gap_display = clean_display[d_cursor:d_idx]
        gap_spoken = spoken_words[s_cursor:s_idx]

        if gap_display:
            if gap_spoken:
                gap_start = max(time_cursor, gap_spoken[0].start)
                gap_end = max(gap_start + 0.04 * len(gap_display), gap_spoken[-1].end)
            else:
                next_time = (
                    spoken_words[s_idx].start
                    if s_idx < len(spoken_words)
                    else min(
                        max(segment_end, time_cursor),
                        time_cursor + 0.35 * len(gap_display),
                    )
                )
                gap_start = time_cursor
                gap_end = max(gap_start + 0.04 * len(gap_display), next_time)

            allocated = _distribute_span(gap_display, gap_start, gap_end, gap_spoken)
            projected.extend(allocated)
            time_cursor = allocated[-1].end

        if d_idx < len(clean_display) and s_idx < len(spoken_words):
            sw = spoken_words[s_idx]
            w_start = max(time_cursor, sw.start)
            w_end = max(w_start + 0.04, sw.end)
            dw = clean_display[d_idx]
            projected.append(
                AlignedWord(
                    text=dw,
                    start=round(w_start, 3),
                    end=round(w_end, 3),
                    alternates=infer_word_alternates(dw, [sw.text]),
                )
            )
            time_cursor = w_end

        d_cursor = d_idx + 1
        s_cursor = s_idx + 1

    return projected
