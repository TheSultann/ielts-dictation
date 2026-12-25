"""Asymmetric segment padding (-80ms start / +120ms end) clamped to adjacent speech."""

from __future__ import annotations

from collections.abc import Sequence

from align.types import AlignedSegment


def apply_asymmetric_padding(
    segments: Sequence[AlignedSegment],
    audio_duration_sec: float,
    pad_start_sec: float = 0.08,
    pad_end_sec: float = 0.12,
) -> list[AlignedSegment]:
    """Pad each segment by -80ms/+120ms without crossing neighboring speech boundaries."""
    if audio_duration_sec <= 0:
        raise ValueError(f"audio_duration_sec must be > 0, got {audio_duration_sec}")
    if pad_start_sec < 0 or pad_end_sec < 0:
        raise ValueError("Padding values must be non-negative.")

    raw_bounds = [(seg.start, seg.end) for seg in segments]
    padded: list[AlignedSegment] = []

    for idx, seg in enumerate(segments):
        prev_speech_end = raw_bounds[idx - 1][1] if idx > 0 else 0.0
        next_speech_start = (
            raw_bounds[idx + 1][0] if idx + 1 < len(raw_bounds) else audio_duration_sec
        )

        # Clamp strictly against neighboring unpadded speech so leading/trailing consonants
        # get breathing room without bleeding into adjacent utterances.
        new_start = max(0.0, prev_speech_end, seg.start - pad_start_sec)
        new_end = min(audio_duration_sec, next_speech_start, seg.end + pad_end_sec)

        # Guarantee token containment and positive span even if raw neighbors touched.
        if seg.tokens:
            new_start = min(new_start, seg.tokens[0].start)
            new_end = max(new_end, seg.tokens[-1].end)
        new_start = max(0.0, new_start)
        new_end = min(audio_duration_sec, max(new_end, new_start + 0.01))

        padded.append(
            AlignedSegment(
                index=seg.index,
                speaker=seg.speaker,
                is_instruction=seg.is_instruction,
                start=round(new_start, 3),
                end=round(new_end, 3),
                display_text=seg.display_text,
                tokens=seg.tokens,
                spoken_text=seg.spoken_text,
            )
        )

    return padded
