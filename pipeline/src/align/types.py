"""Shared dataclasses for VAD chunking, ASR, forced alignment, and QA repair."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path


@dataclass(frozen=True, slots=True)
class SpeechSpan:
    """Detected contiguous speech interval in seconds."""

    start_sec: float
    end_sec: float

    @property
    def duration_sec(self) -> float:
        return max(0.0, self.end_sec - self.start_sec)


@dataclass(frozen=True, slots=True)
class AudioChunk:
    """A 16 kHz mono WAV chunk bounded to <= 240s for Qwen3-ForcedAligner-0.6B."""

    index: int
    wav_path: Path
    start_sec: float
    end_sec: float

    @property
    def duration_sec(self) -> float:
        return max(0.0, self.end_sec - self.start_sec)


@dataclass(slots=True)
class AlignedWord:
    """Word-level timestamp aligned to audio."""

    text: str
    start: float
    end: float
    alternates: list[str] = field(default_factory=list)


@dataclass(slots=True)
class AsrSegment:
    """Verbatim ASR output segment with optional word-level timestamps."""

    start: float
    end: float
    text: str
    words: list[AlignedWord] = field(default_factory=list)


@dataclass(slots=True)
class TranscriptTurn:
    """A parsed turn or sentence from a reference transcript."""

    speaker: str
    display_text: str
    is_instruction: bool | None = None


@dataclass(slots=True)
class AlignedSegment:
    """Sentence/clause-level aligned segment ready for QA, padding, and extraction."""

    index: int
    speaker: str
    is_instruction: bool
    start: float
    end: float
    display_text: str
    tokens: list[AlignedWord]
    spoken_text: str = ""
