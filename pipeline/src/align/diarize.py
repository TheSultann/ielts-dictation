"""Speaker diarization and speaker-tag assignment for aligned segments."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Protocol

from align.types import AlignedSegment


class SpeakerDiarizer(Protocol):
    """Interface for speaker diarization backends."""

    def diarize(self, wav_path: Path) -> list[tuple[float, float, str]]:
        """Return list of (start_sec, end_sec, speaker_label) turns."""
        ...


class PyannoteDiarizer:
    """Optional pyannote.audio diarizer (lazy-imported when explicitly enabled)."""

    def __init__(
        self,
        model_id: str = "pyannote/speaker-diarization-3.1",
        hf_token: str | None = None,
    ) -> None:
        self.model_id = model_id
        self.hf_token = hf_token
        self._pipeline: object | None = None

    def _get_pipeline(self) -> object:
        if self._pipeline is None:
            try:
                from pyannote.audio import Pipeline
            except ImportError as err:
                raise RuntimeError(
                    "pyannote.audio is not installed. Provide script speaker labels or install "
                    "pyannote.audio separately."
                ) from err
            self._pipeline = Pipeline.from_pretrained(self.model_id, use_auth_token=self.hf_token)
        return self._pipeline

    def diarize(self, wav_path: Path) -> list[tuple[float, float, str]]:
        pipeline = self._get_pipeline()
        diarization = pipeline(str(wav_path))  # type: ignore[operator]
        turns: list[tuple[float, float, str]] = []
        for turn, _, speaker in diarization.itertracks(yield_label=True):
            turns.append((round(float(turn.start), 3), round(float(turn.end), 3), str(speaker)))
        return turns


def _normalize_diarization_labels(
    turns: Sequence[tuple[float, float, str]],
) -> list[tuple[float, float, str]]:
    """Map arbitrary diarizer IDs (SPEAKER_00, ...) deterministically to A, B, C..."""
    mapping: dict[str, str] = {}
    letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    normalized: list[tuple[float, float, str]] = []
    for start, end, raw_label in turns:
        if raw_label not in mapping:
            idx = len(mapping)
            mapping[raw_label] = letters[idx] if idx < len(letters) else f"S{idx + 1}"
        normalized.append((start, end, mapping[raw_label]))
    return normalized


def tag_speakers(
    segments: Sequence[AlignedSegment],
    diarization_turns: Sequence[tuple[float, float, str]] | None = None,
    pause_switch_sec: float = 0.85,
) -> list[AlignedSegment]:
    """Ensure every segment has a clean speaker label.

    Preserves explicit transcript speaker tags; fills missing/UNKNOWN speakers from
    diarization overlap or turn pauses.
    """
    norm_turns = _normalize_diarization_labels(diarization_turns) if diarization_turns else []
    tagged: list[AlignedSegment] = []
    fallback_speaker = "A"
    prev_end: float | None = None

    for seg in segments:
        speaker = seg.speaker.strip()
        if speaker and speaker.upper() != "UNKNOWN":
            tagged.append(seg)
            prev_end = seg.end
            if speaker in {"A", "B", "C", "D"}:
                fallback_speaker = speaker
            continue

        assigned = ""
        if seg.is_instruction:
            assigned = "Narrator"
        elif norm_turns:
            overlap_by_speaker: dict[str, float] = {}
            for t_start, t_end, t_spk in norm_turns:
                ov = max(0.0, min(seg.end, t_end) - max(seg.start, t_start))
                if ov > 0:
                    overlap_by_speaker[t_spk] = overlap_by_speaker.get(t_spk, 0.0) + ov
            if overlap_by_speaker:
                assigned = max(overlap_by_speaker.items(), key=lambda kv: kv[1])[0]

        if not assigned:
            if prev_end is not None and (seg.start - prev_end) >= pause_switch_sec:
                fallback_speaker = "B" if fallback_speaker == "A" else "A"
            assigned = fallback_speaker

        tagged.append(
            AlignedSegment(
                index=seg.index,
                speaker=assigned,
                is_instruction=seg.is_instruction,
                start=seg.start,
                end=seg.end,
                display_text=seg.display_text,
                tokens=seg.tokens,
                spoken_text=seg.spoken_text,
            )
        )
        prev_end = seg.end

    return tagged
