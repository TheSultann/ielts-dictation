"""VAD speech detection and <= 240s WAV chunking for Qwen3-ForcedAligner-0.6B."""

from __future__ import annotations

import wave
from collections.abc import Sequence
from pathlib import Path
from typing import Protocol

import numpy as np

from align.types import AudioChunk, SpeechSpan
from audio.peaks import read_wav_pcm16
from audio.transcode import get_wav_duration

MAX_ALIGNER_CHUNK_SEC = 240.0
DEFAULT_TARGET_CHUNK_SEC = 210.0


class VadChunker(Protocol):
    """Interface for speech-activity detectors."""

    def detect_speech(self, wav_path: Path) -> list[SpeechSpan]:
        """Return chronological speech intervals [start_sec, end_sec] in a 16 kHz mono WAV."""
        ...


class EnergyVadChunker:
    """Pure-NumPy energy VAD for lightweight local runs and deterministic tests."""

    def __init__(
        self,
        frame_ms: float = 30.0,
        min_silence_sec: float = 0.45,
        min_speech_sec: float = 0.15,
        energy_ratio: float = 0.2,
        min_rms_floor: float = 0.005,
    ) -> None:
        self.frame_ms = frame_ms
        self.min_silence_sec = min_silence_sec
        self.min_speech_sec = min_speech_sec
        self.energy_ratio = energy_ratio
        self.min_rms_floor = min_rms_floor

    def detect_speech(self, wav_path: Path) -> list[SpeechSpan]:
        samples, sample_rate = read_wav_pcm16(wav_path)
        if samples.size == 0 or sample_rate <= 0:
            return []

        frame_len = max(1, int(round(sample_rate * self.frame_ms / 1000.0)))
        n_frames = samples.size // frame_len
        if n_frames == 0:
            rms = float(np.sqrt(np.mean(samples**2)))
            if rms >= self.min_rms_floor:
                return [SpeechSpan(0.0, round(samples.size / float(sample_rate), 3))]
            return []

        trimmed = samples[: n_frames * frame_len].reshape(n_frames, frame_len)
        frame_rms = np.sqrt(np.mean(trimmed**2, axis=1))
        peak_rms = float(np.percentile(frame_rms, 95))
        threshold = max(self.min_rms_floor, peak_rms * self.energy_ratio)
        active = frame_rms >= threshold

        frame_sec = frame_len / float(sample_rate)
        raw_spans: list[SpeechSpan] = []
        in_speech = False
        start_idx = 0

        for idx, is_active in enumerate(active):
            if is_active and not in_speech:
                in_speech = True
                start_idx = idx
            elif not is_active and in_speech:
                in_speech = False
                raw_spans.append(SpeechSpan(start_idx * frame_sec, idx * frame_sec))

        if in_speech:
            raw_spans.append(SpeechSpan(start_idx * frame_sec, n_frames * frame_sec))

        if not raw_spans:
            return []

        merged: list[SpeechSpan] = [raw_spans[0]]
        for span in raw_spans[1:]:
            prev = merged[-1]
            if (span.start_sec - prev.end_sec) <= self.min_silence_sec:
                merged[-1] = SpeechSpan(prev.start_sec, span.end_sec)
            else:
                merged.append(span)

        return [
            SpeechSpan(round(s.start_sec, 3), round(s.end_sec, 3))
            for s in merged
            if s.duration_sec >= self.min_speech_sec
        ]


class SileroVadChunker:
    """Silero VAD wrapper (lazy-imports torch & silero_vad from [align] extras)."""

    def __init__(self, sampling_rate: int = 16000, min_silence_duration_ms: int = 450) -> None:
        if sampling_rate != 16000:
            raise ValueError("SileroVadChunker requires 16000 Hz audio.")
        self.sampling_rate = sampling_rate
        self.min_silence_duration_ms = min_silence_duration_ms
        self._model: object | None = None

    def _get_model(self) -> tuple[object, object, object]:
        try:
            from silero_vad import get_speech_timestamps, load_silero_vad, read_audio
        except ImportError as err:
            raise RuntimeError(
                "silero-vad is not installed. Install pipeline[align] to use SileroVadChunker."
            ) from err

        if self._model is None:
            self._model = load_silero_vad()
        return self._model, get_speech_timestamps, read_audio

    def detect_speech(self, wav_path: Path) -> list[SpeechSpan]:
        model, get_speech_timestamps, read_audio = self._get_model()
        wav = read_audio(str(wav_path), sampling_rate=self.sampling_rate)
        timestamps = get_speech_timestamps(
            wav,
            model,
            sampling_rate=self.sampling_rate,
            min_silence_duration_ms=self.min_silence_duration_ms,
            return_seconds=True,
        )
        return [
            SpeechSpan(round(float(item["start"]), 3), round(float(item["end"]), 3))
            for item in timestamps
            if float(item["end"]) > float(item["start"])
        ]


def _split_oversized_span(span: SpeechSpan, max_chunk_sec: float) -> list[SpeechSpan]:
    if span.duration_sec <= max_chunk_sec:
        return [span]
    parts: list[SpeechSpan] = []
    cursor = span.start_sec
    while cursor < span.end_sec:
        next_end = min(span.end_sec, cursor + max_chunk_sec)
        if next_end > cursor:
            parts.append(SpeechSpan(round(cursor, 3), round(next_end, 3)))
        cursor = next_end
    return parts


def pack_speech_spans_to_chunks(
    spans: Sequence[SpeechSpan],
    total_duration_sec: float,
    max_chunk_sec: float = DEFAULT_TARGET_CHUNK_SEC,
) -> list[SpeechSpan]:
    """Pack speech spans into contiguous audio chunks strictly <= max_chunk_sec (<= 240s)."""
    if total_duration_sec <= 0:
        raise ValueError(f"total_duration_sec must be > 0, got {total_duration_sec}")
    if not (0.0 < max_chunk_sec <= MAX_ALIGNER_CHUNK_SEC):
        raise ValueError(
            f"max_chunk_sec must be in (0, {MAX_ALIGNER_CHUNK_SEC}], got {max_chunk_sec}"
        )

    if not spans:
        return _split_oversized_span(SpeechSpan(0.0, round(total_duration_sec, 3)), max_chunk_sec)

    normalized_spans: list[SpeechSpan] = []
    for span in sorted(spans, key=lambda s: (s.start_sec, s.end_sec)):
        start = max(0.0, min(total_duration_sec, span.start_sec))
        end = max(start, min(total_duration_sec, span.end_sec))
        if end > start:
            normalized_spans.extend(_split_oversized_span(SpeechSpan(start, end), max_chunk_sec))

    if not normalized_spans:
        return _split_oversized_span(SpeechSpan(0.0, round(total_duration_sec, 3)), max_chunk_sec)

    # Expand slightly into surrounding silence (up to 0.25s) without exceeding max_chunk_sec.
    chunks: list[SpeechSpan] = []
    cur_start = max(0.0, normalized_spans[0].start_sec - 0.25)
    cur_end = min(
        total_duration_sec,
        cur_start + max_chunk_sec,
        normalized_spans[0].end_sec + 0.25,
    )

    for span in normalized_spans[1:]:
        candidate_end = min(total_duration_sec, span.end_sec + 0.25)
        if (candidate_end - cur_start) <= max_chunk_sec:
            cur_end = max(cur_end, candidate_end)
        else:
            # Split cleanly at midpoint of silence between previous and next speech.
            midpoint = (cur_end + span.start_sec) / 2.0
            split_end = min(cur_start + max_chunk_sec, max(cur_end, midpoint))
            chunks.append(SpeechSpan(round(cur_start, 3), round(split_end, 3)))
            cur_start = max(split_end, span.start_sec - 0.25)
            cur_end = min(total_duration_sec, cur_start + max_chunk_sec, span.end_sec + 0.25)
            if cur_end <= cur_start:
                cur_start = span.start_sec
                cur_end = min(total_duration_sec, cur_start + max_chunk_sec, span.end_sec)

    final_end = min(cur_end, cur_start + max_chunk_sec)
    chunks.append(SpeechSpan(round(cur_start, 3), round(final_end, 3)))
    return chunks


def slice_wav_chunk(
    wav_path: str | Path,
    out_path: str | Path,
    start_sec: float,
    end_sec: float,
) -> Path:
    """Losslessly slice [start_sec, end_sec] from a PCM WAV file using stdlib wave."""
    src = Path(wav_path)
    dst = Path(out_path)
    if end_sec <= start_sec:
        raise ValueError(f"Chunk end_sec ({end_sec}) must exceed start_sec ({start_sec})")

    with wave.open(str(src), "rb") as wf:
        params = wf.getparams()
        rate = wf.getframerate()
        n_frames = wf.getnframes()
        max_start = max(0, n_frames - 1)
        start_frame = max(0, min(max_start, int(round(start_sec * rate))))
        end_frame = max(start_frame + 1, min(n_frames, int(round(end_sec * rate))))
        wf.setpos(start_frame)
        frames = wf.readframes(end_frame - start_frame)

    dst.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(dst), "wb") as out_wf:
        out_wf.setparams(params)
        out_wf.writeframes(frames)
    return dst


def chunk_wav_for_alignment(
    wav_path: str | Path,
    work_dir: str | Path,
    chunker: VadChunker | None = None,
    max_chunk_sec: float = DEFAULT_TARGET_CHUNK_SEC,
) -> list[AudioChunk]:
    """Split a 16 kHz mono WAV into <= max_chunk_sec (<= 240s) chunk WAVs."""
    src = Path(wav_path)
    out_dir = Path(work_dir)
    duration_sec = get_wav_duration(src)
    vad = chunker or EnergyVadChunker()
    spans = vad.detect_speech(src)
    packed = pack_speech_spans_to_chunks(
        spans,
        total_duration_sec=duration_sec,
        max_chunk_sec=max_chunk_sec,
    )

    result: list[AudioChunk] = []
    for idx, span in enumerate(packed, start=1):
        chunk_file = out_dir / f"chunk_{idx:04d}.wav"
        slice_wav_chunk(src, chunk_file, span.start_sec, span.end_sec)
        result.append(
            AudioChunk(
                index=idx,
                wav_path=chunk_file,
                start_sec=span.start_sec,
                end_sec=span.end_sec,
            )
        )
    return result
