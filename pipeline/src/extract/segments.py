"""Dictation segment extraction and IELTS narrator instruction detection."""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Any

from align.types import AlignedSegment

_INSTRUCTION_SPEAKERS = frozenset({"narrator", "announcer", "examiner"})

_INSTRUCTION_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"\byou will hear\b", re.IGNORECASE),
    re.compile(r"\bfirst,?\s+you have some time to look at questions\b", re.IGNORECASE),
    re.compile(r"\bnow listen carefully and answer questions\b", re.IGNORECASE),
    re.compile(r"\bbefore you hear the rest of\b", re.IGNORECASE),
    re.compile(r"\bnow listen and answer questions\b", re.IGNORECASE),
    re.compile(r"\bthat is the end of (?:part|section)\b", re.IGNORECASE),
    re.compile(
        r"\byou now have (?:half a minute|thirty seconds|30 seconds) to check\b",
        re.IGNORECASE,
    ),
    re.compile(r"\bnow turn to (?:part|section)\b", re.IGNORECASE),
    re.compile(r"\bin the exam,?\s+you will hear\b", re.IGNORECASE),
)


def is_instruction_text(text: str, speaker: str = "") -> bool:
    """Return True if a segment is an IELTS narrator instruction rather than dialogue."""
    if speaker.strip().lower() in _INSTRUCTION_SPEAKERS:
        return True
    cleaned = " ".join(text.split())
    if not cleaned:
        return False
    return any(pattern.search(cleaned) for pattern in _INSTRUCTION_PATTERNS)


def build_dictation_segments(segments: Sequence[AlignedSegment]) -> list[dict[str, Any]]:
    """Convert aligned segments into lesson.schema.json DictationSegment dicts."""
    output: list[dict[str, Any]] = []
    for idx, seg in enumerate(segments, start=1):
        is_instr = seg.is_instruction or is_instruction_text(seg.display_text, seg.speaker)
        tokens_payload = [
            {
                "text": tok.text,
                "start": round(float(tok.start), 3),
                "end": round(float(tok.end), 3),
                "alternates": list(tok.alternates),
            }
            for tok in seg.tokens
        ]
        output.append(
            {
                "index": idx,
                "speaker": seg.speaker.strip() or ("Narrator" if is_instr else "A"),
                "isInstruction": is_instr,
                "start": round(float(seg.start), 3),
                "end": round(float(seg.end), 3),
                "displayText": seg.display_text.strip(),
                "tokens": tokens_payload,
            }
        )
    return output
