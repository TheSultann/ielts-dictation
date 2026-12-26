"""Commercial-safe verbatim ASR backends (faster-whisper MIT)."""

from __future__ import annotations

import wave
from pathlib import Path
from typing import Any, Protocol

import numpy as np

from align.types import AlignedWord, AsrSegment


def _load_wav_float32(wav_path: Path) -> np.ndarray | str:
    """Decode 16 kHz mono PCM WAV directly via wave+numpy to avoid PyAV compatibility issues."""
    try:
        with wave.open(str(wav_path), "rb") as wf:
            if wf.getnchannels() == 1 and wf.getsampwidth() == 2 and wf.getframerate() == 16000:
                pcm = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16)
                return pcm.astype(np.float32) / 32768.0
    except (wave.Error, OSError):
        pass
    return str(wav_path)


class AsrBackend(Protocol):
    """Protocol for verbatim ASR transcription on audio chunks."""

    def transcribe_chunk(
        self,
        wav_path: Path,
        offset_sec: float = 0.0,
        language: str = "en",
    ) -> list[AsrSegment]:
        """Transcribe a single <= 240s chunk and shift timestamps by offset_sec."""
        ...


class FasterWhisperAsrBackend:
    """MIT-licensed faster-whisper backend for verbatim IELTS speech transcription.

    Never uses CrisperWhisper weights (non-commercial license).
    """

    def __init__(
        self,
        model_size_or_path: str = "small",
        device: str = "auto",
        compute_type: str = "default",
        beam_size: int = 5,
    ) -> None:
        lowered = model_size_or_path.lower()
        if "crisper" in lowered or "nyrahealth" in lowered:
            raise ValueError(
                "CrisperWhisper weights are forbidden due to non-commercial licensing."
            )
        self.model_size_or_path = model_size_or_path
        self.device = device
        self.compute_type = compute_type
        self.beam_size = beam_size
        self._model: object | None = None

    def _get_model(self) -> object:
        if self._model is None:
            try:
                from faster_whisper import WhisperModel
            except ImportError as err:
                raise RuntimeError(
                    "faster-whisper is not installed. Run `pip install faster-whisper`."
                ) from err
            self._model = WhisperModel(
                self.model_size_or_path,
                device=self.device,
                compute_type=self.compute_type,
            )
        return self._model

    def transcribe_chunk(
        self,
        wav_path: Path,
        offset_sec: float = 0.0,
        language: str = "en",
    ) -> list[AsrSegment]:
        model = self._get_model()
        audio_input: Any = _load_wav_float32(wav_path)
        segments_iter, _ = model.transcribe(  # type: ignore[attr-defined]
            audio_input,
            language=language,
            beam_size=self.beam_size,
            word_timestamps=True,
            vad_filter=False,
            condition_on_previous_text=True,
        )

        results: list[AsrSegment] = []
        for seg in segments_iter:
            text = (getattr(seg, "text", "") or "").strip()
            if not text:
                continue
            words: list[AlignedWord] = []
            for w in getattr(seg, "words", None) or []:
                w_text = (getattr(w, "word", "") or "").strip()
                if not w_text:
                    continue
                w_start = round(float(w.start) + offset_sec, 3)
                w_end = round(float(w.end) + offset_sec, 3)
                words.append(AlignedWord(text=w_text, start=w_start, end=w_end))

            results.append(
                AsrSegment(
                    start=round(float(seg.start) + offset_sec, 3),
                    end=round(float(seg.end) + offset_sec, 3),
                    text=text,
                    words=words,
                )
            )
        return results
