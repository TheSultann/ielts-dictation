"""Forced alignment backends: Qwen3-ForcedAligner-0.6B (Apache 2.0) and fallback."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any, Protocol

from align.types import AlignedWord, AsrSegment
from align.vad import MAX_ALIGNER_CHUNK_SEC
from audio.transcode import get_wav_duration


class ForcedAlignerBackend(Protocol):
    """Protocol for word-level forced alignment on <= 240s 16 kHz audio chunks."""

    def align_chunk(
        self,
        wav_path: Path,
        spoken_text: str,
        offset_sec: float = 0.0,
        language: str = "English",
    ) -> list[AlignedWord]:
        """Align spoken_text to wav_path and return global word timestamps."""
        ...


class Qwen3ForcedAlignerBackend:
    """Apache 2.0 Qwen/Qwen3-ForcedAligner-0.6B forced aligner wrapper.

    Enforces <= 240s chunk duration (well under the model's 300s hard cap).
    Supports an optional injectable `model_loader` for Colab/custom runtimes and tests.
    """

    DEFAULT_MODEL_ID = "Qwen/Qwen3-ForcedAligner-0.6B"

    def __init__(
        self,
        model_id: str = DEFAULT_MODEL_ID,
        device_map: str = "auto",
        model_loader: Callable[[], Any] | None = None,
    ) -> None:
        self.model_id = model_id
        self.device_map = device_map
        self._model_loader = model_loader
        self._model: Any | None = None

    def _get_model(self) -> Any:
        if self._model is not None:
            return self._model
        if self._model_loader is not None:
            self._model = self._model_loader()
            return self._model

        try:
            import torch
            from qwen_asr import Qwen3ForcedAligner
        except ImportError as err:
            raise RuntimeError(
                "Qwen3ForcedAligner requires `qwen-asr` and `torch` (recommended in Google Colab "
                "with GPU). Install them or pass --align-backend whisper-fallback locally."
            ) from err

        dtype = torch.bfloat16 if torch.cuda.is_available() else torch.float32
        self._model = Qwen3ForcedAligner.from_pretrained(
            self.model_id,
            dtype=dtype,
            device_map=self.device_map,
        )
        return self._model

    @staticmethod
    def _extract_items(raw_result: Any) -> list[Any]:
        if raw_result is None:
            return []
        if hasattr(raw_result, "items") and not isinstance(raw_result, dict):
            items_attr = raw_result.items
            return list(items_attr() if callable(items_attr) else items_attr)
        if isinstance(raw_result, list):
            if not raw_result:
                return []
            first = raw_result[0]
            if isinstance(first, list):
                return list(first)
            if hasattr(first, "items") and not isinstance(first, dict):
                items_attr = first.items
                return list(items_attr() if callable(items_attr) else items_attr)
            return raw_result
        return list(raw_result)

    def align_chunk(
        self,
        wav_path: Path,
        spoken_text: str,
        offset_sec: float = 0.0,
        language: str = "English",
    ) -> list[AlignedWord]:
        clean_text = spoken_text.strip()
        if not clean_text:
            return []

        chunk_dur = get_wav_duration(wav_path)
        if chunk_dur > MAX_ALIGNER_CHUNK_SEC:
            raise ValueError(
                f"Chunk {wav_path} duration ({chunk_dur:.2f}s) exceeds max "
                f"{MAX_ALIGNER_CHUNK_SEC:.0f}s limit for Qwen3-ForcedAligner-0.6B."
            )

        model = self._get_model()
        raw = model.align(audio=str(wav_path), text=clean_text, language=language)
        items = self._extract_items(raw)

        words: list[AlignedWord] = []
        for item in items:
            if isinstance(item, dict):
                w_text = str(item.get("text", "")).strip()
                start_val = float(item["start_time"])
                end_val = float(item["end_time"])
            elif isinstance(item, tuple) and len(item) >= 3:
                w_text = str(item[0]).strip()
                start_val = float(item[1])
                end_val = float(item[2])
            else:
                w_text = str(getattr(item, "text", "")).strip()
                start_val = float(item.start_time)
                end_val = float(item.end_time)

            if not w_text:
                continue
            words.append(
                AlignedWord(
                    text=w_text,
                    start=round(start_val + offset_sec, 3),
                    end=round(end_val + offset_sec, 3),
                )
            )
        return words


class UniformAlignerBackend:
    """Lightweight CPU fallback that distributes words proportionally across chunk duration."""

    def __init__(self, asr_segments: list[AsrSegment] | None = None) -> None:
        self.asr_segments = asr_segments or []

    def align_chunk(
        self,
        wav_path: Path,
        spoken_text: str,
        offset_sec: float = 0.0,
        language: str = "English",
    ) -> list[AlignedWord]:
        del language
        words_raw = [w for w in spoken_text.strip().split() if w]
        if not words_raw:
            return []

        chunk_dur = get_wav_duration(wav_path)
        chunk_end = offset_sec + chunk_dur

        # Prefer matching ASR word timestamps in this chunk window when available.
        asr_words = [
            w
            for seg in self.asr_segments
            for w in seg.words
            if offset_sec - 0.5 <= w.start <= chunk_end + 0.5
        ]
        if len(asr_words) == len(words_raw):
            return [
                AlignedWord(text=txt, start=aw.start, end=aw.end)
                for txt, aw in zip(words_raw, asr_words, strict=True)
            ]

        total_chars = sum(max(1, len(w)) for w in words_raw)
        cursor = offset_sec
        aligned: list[AlignedWord] = []
        for w in words_raw:
            share = (max(1, len(w)) / float(total_chars)) * chunk_dur
            end_t = min(chunk_end, cursor + share)
            aligned.append(AlignedWord(text=w, start=round(cursor, 3), end=round(end_t, 3)))
            cursor = end_t
        return aligned
