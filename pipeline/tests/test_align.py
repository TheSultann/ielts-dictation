"""Tests for VAD <= 240s chunking, commercial-safe alignment, projection, QA, and padding."""

from __future__ import annotations

import math
import wave
from pathlib import Path

import numpy as np
import pytest

from align import (
    MAX_ALIGNER_CHUNK_SEC,
    AlignedSegment,
    AlignedWord,
    AsrSegment,
    EnergyVadChunker,
    FasterWhisperAsrBackend,
    QaRepairConfig,
    Qwen3ForcedAlignerBackend,
    SpeechSpan,
    align_lesson_audio,
    apply_asymmetric_padding,
    chunk_wav_for_alignment,
    pack_speech_spans_to_chunks,
    parse_transcript_lines,
    project_spoken_to_display,
    repair_segments,
)


def _write_16k_wav(path: Path, samples: np.ndarray) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    pcm = (np.clip(samples, -1.0, 1.0) * 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        wf.writeframes(pcm.tobytes())
    return path


def test_pack_speech_spans_enforces_240s_limit() -> None:
    spans = [
        SpeechSpan(1.0, 95.0),
        SpeechSpan(98.0, 195.0),
        SpeechSpan(200.0, 360.0),
        SpeechSpan(365.0, 620.0),  # single >240s span
    ]
    chunks = pack_speech_spans_to_chunks(spans, total_duration_sec=625.0, max_chunk_sec=210.0)
    assert len(chunks) >= 3
    assert all(c.duration_sec <= 210.0 for c in chunks)
    assert all(c.duration_sec <= MAX_ALIGNER_CHUNK_SEC for c in chunks)

    # Expanding +-0.25s around a near-cap 239.8s span must still stay <= 240.0s
    near_cap = pack_speech_spans_to_chunks(
        [SpeechSpan(10.0, 249.8)],
        total_duration_sec=300.0,
        max_chunk_sec=240.0,
    )
    assert len(near_cap) == 1
    assert near_cap[0].duration_sec <= MAX_ALIGNER_CHUNK_SEC

    with pytest.raises(ValueError, match="max_chunk_sec"):
        pack_speech_spans_to_chunks(spans, total_duration_sec=625.0, max_chunk_sec=300.0)


def test_energy_vad_and_chunk_slicing(tmp_path: Path) -> None:
    sr = 16000
    t_speech = np.linspace(0.0, 1.0, sr, endpoint=False)
    tone = 0.5 * np.sin(2.0 * math.pi * 300.0 * t_speech)
    silence = np.zeros(sr, dtype=np.float32)
    full = np.concatenate([silence, tone, silence, tone, silence])
    wav = _write_16k_wav(tmp_path / "dialog.wav", full)

    spans = EnergyVadChunker().detect_speech(wav)
    assert len(spans) == 2
    assert spans[0].start_sec == pytest.approx(1.0, abs=0.15)
    assert spans[1].start_sec == pytest.approx(3.0, abs=0.15)

    chunks = chunk_wav_for_alignment(wav, tmp_path / "chunks", max_chunk_sec=2.5)
    assert len(chunks) == 2
    assert all(c.duration_sec <= 2.5 for c in chunks)
    assert all(c.wav_path.is_file() for c in chunks)


def test_crisper_whisper_is_forbidden_and_qwen3_rejects_oversized_chunk(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="CrisperWhisper"):
        FasterWhisperAsrBackend(model_size_or_path="nyrahealth/CrisperWhisper")

    class FakeQwenModel:
        def align(self, audio: str, text: str, language: str) -> list[dict[str, object]]:
            del audio, language
            words = text.split()
            return [
                {"text": w, "start_time": i * 0.4, "end_time": (i + 1) * 0.4}
                for i, w in enumerate(words)
            ]

    short_wav = _write_16k_wav(tmp_path / "short.wav", np.zeros(16000 * 3, dtype=np.float32))
    backend = Qwen3ForcedAlignerBackend(model_loader=FakeQwenModel)
    aligned = backend.align_chunk(short_wav, "Hello world", offset_sec=10.0)
    assert [(w.text, w.start, w.end) for w in aligned] == [
        ("Hello", 10.0, 10.4),
        ("world", 10.4, 10.8),
    ]

    # 241s WAV must be rejected before calling Qwen3-ForcedAligner-0.6B
    long_wav = _write_16k_wav(tmp_path / "too_long.wav", np.zeros(16000 * 241, dtype=np.float32))
    with pytest.raises(ValueError, match="240s"):
        backend.align_chunk(long_wav, "Hello world")


def test_project_spoken_to_display_handles_numbers_and_spelled_names() -> None:
    display_words = ["Altogether", "the", "park", "covers", "170", "acres."]
    spoken_words = [
        AlignedWord("Altogether", 18.50, 19.05),
        AlignedWord("the", 19.06, 19.20),
        AlignedWord("park", 19.21, 19.50),
        AlignedWord("covers", 19.51, 19.89),
        AlignedWord("one", 19.90, 20.05),
        AlignedWord("hundred", 20.05, 20.25),
        AlignedWord("and", 20.25, 20.35),
        AlignedWord("seventy", 20.35, 20.55),
        AlignedWord("acres", 20.56, 21.10),
    ]
    projected = project_spoken_to_display(display_words, spoken_words, 18.4, 21.2)
    assert len(projected) == 6
    num_tok = projected[4]
    assert num_tok.text == "170"
    assert num_tok.start == pytest.approx(19.90, abs=0.01)
    assert num_tok.end == pytest.approx(20.55, abs=0.01)
    assert "one hundred seventy" in num_tok.alternates
    assert "one hundred and seventy" in num_tok.alternates

    # Spelled-out surname should get full C-A-U-L-F-I-E-L-D span without adding spaced letters
    name_display = ["My", "surname", "is", "Caulfield."]
    name_spoken = [
        AlignedWord("My", 1.0, 1.2),
        AlignedWord("surname", 1.2, 1.6),
        AlignedWord("is", 1.6, 1.8),
        AlignedWord("C", 1.9, 2.2),
        AlignedWord("A", 2.2, 2.5),
        AlignedWord("U", 2.5, 2.8),
        AlignedWord("L", 2.8, 3.1),
        AlignedWord("F", 3.1, 3.4),
        AlignedWord("I", 3.4, 3.7),
        AlignedWord("E", 3.7, 4.0),
        AlignedWord("L", 4.0, 4.3),
        AlignedWord("D", 4.3, 4.6),
    ]
    proj_name = project_spoken_to_display(name_display, name_spoken, 1.0, 4.7)
    assert proj_name[-1].text == "Caulfield."
    assert proj_name[-1].start == pytest.approx(1.9, abs=0.01)
    assert proj_name[-1].end == pytest.approx(4.6, abs=0.01)
    assert proj_name[-1].alternates == []


def test_qa_repair_and_asymmetric_padding() -> None:
    long_tokens = [
        AlignedWord(f"word{i}.", float(i), float(i) + 0.8) for i in range(20)
    ]
    broken = [
        AlignedSegment(
            index=1,
            speaker="A",
            is_instruction=False,
            start=5.0,
            end=3.0,  # inverted!
            display_text="Zero and inverted test",
            tokens=[
                AlignedWord("Zero", 4.0, 4.0),  # zero-duration
                AlignedWord("and", 4.2, 4.15),  # inverted
                AlignedWord("test", 4.2, 4.21),  # too short (<0.04s)
            ],
        ),
        AlignedSegment(
            index=2,
            speaker="B",
            is_instruction=False,
            start=0.0,
            end=19.8,  # > 15s!
            display_text=" ".join(t.text for t in long_tokens),
            tokens=long_tokens,
        ),
    ]

    repaired, report = repair_segments(
        broken,
        audio_duration_sec=25.0,
        config=QaRepairConfig(max_segment_sec=15.0),
    )
    assert report.fixed_inverted >= 2
    assert report.fixed_zero_duration >= 1
    assert report.split_long_segments >= 1
    assert len(repaired) >= 3
    for idx, seg in enumerate(repaired, start=1):
        assert seg.index == idx
        assert 0.0 <= seg.start < seg.end <= 25.0
        assert (seg.end - seg.start) <= 15.0
        for tok in seg.tokens:
            assert 0.0 <= tok.start < tok.end <= 25.0

    # Padding should apply -80ms/+120ms without crossing neighbor speech
    tight = [
        AlignedSegment(
            index=1,
            speaker="A",
            is_instruction=False,
            start=1.0,
            end=2.0,
            display_text="First.",
            tokens=[AlignedWord("First.", 1.0, 2.0)],
        ),
        AlignedSegment(
            index=2,
            speaker="B",
            is_instruction=False,
            start=2.05,  # only 50ms gap after seg 1
            end=3.0,
            display_text="Second.",
            tokens=[AlignedWord("Second.", 2.05, 3.0)],
        ),
    ]
    padded = apply_asymmetric_padding(tight, audio_duration_sec=5.0)
    assert padded[0].start == pytest.approx(0.92, abs=0.001)
    assert padded[0].end == pytest.approx(2.05, abs=0.001)  # clamped to seg 2 start
    assert padded[1].start == pytest.approx(2.0, abs=0.001)  # clamped to seg 1 end
    assert padded[1].end == pytest.approx(3.12, abs=0.001)

    # Near-EOF and out-of-bounds tokens must remain strictly monotonic within [0, duration]
    eof_seg = [
        AlignedSegment(
            index=1,
            speaker="A",
            is_instruction=False,
            start=12.0,
            end=13.0,
            display_text="one two three four",
            tokens=[
                AlignedWord("one", 9.95, 9.99),
                AlignedWord("two", 9.99, 10.03),
                AlignedWord("three", 10.03, 10.07),
                AlignedWord("four", 10.07, 10.12),
            ],
        )
    ]
    eof_repaired, _ = repair_segments(eof_seg, audio_duration_sec=10.0)
    toks = eof_repaired[0].tokens
    assert len(toks) == 4
    for i, tok in enumerate(toks):
        assert 0.0 <= tok.start < tok.end <= 10.0
        if i > 0:
            assert toks[i - 1].end <= tok.start


def test_parse_transcript_and_end_to_end_alignment(tmp_path: Path) -> None:
    transcript = (
        "Narrator: You will hear a telephone conversation about a park.\n"
        "A: Altogether the park covers 170 acres.\n"
        "B: Tickets cost £4.95.\n"
    )
    turns = parse_transcript_lines(transcript)
    assert len(turns) == 3
    assert turns[0].speaker == "Narrator"
    assert turns[0].is_instruction is True

    wav = _write_16k_wav(tmp_path / "lesson16k.wav", np.ones(16000 * 12, dtype=np.float32) * 0.1)

    class FakeAsr:
        def transcribe_chunk(
            self,
            wav_path: Path,
            offset_sec: float = 0.0,
            language: str = "en",
        ) -> list[AsrSegment]:
            del wav_path, language
            return [
                AsrSegment(
                    start=offset_sec + 0.5,
                    end=offset_sec + 3.5,
                    text="You will hear a telephone conversation about a park",
                ),
                AsrSegment(
                    start=offset_sec + 4.0,
                    end=offset_sec + 7.5,
                    text="Altogether the park covers one hundred seventy acres",
                ),
                AsrSegment(
                    start=offset_sec + 8.0,
                    end=offset_sec + 11.0,
                    text="Tickets cost four pounds ninety five",
                ),
            ]

    class FakeAligner:
        def align_chunk(
            self,
            wav_path: Path,
            spoken_text: str,
            offset_sec: float = 0.0,
            language: str = "English",
        ) -> list[AlignedWord]:
            del wav_path, language
            words = spoken_text.split()
            step = 10.5 / max(1, len(words))
            return [
                AlignedWord(
                    text=w,
                    start=round(offset_sec + 0.5 + i * step, 3),
                    end=round(offset_sec + 0.5 + (i + 1) * step, 3),
                )
                for i, w in enumerate(words)
            ]

    segments, report = align_lesson_audio(
        wav_16k_path=wav,
        work_dir=tmp_path / "work",
        transcript_text=transcript,
        asr_backend=FakeAsr(),
        aligner_backend=FakeAligner(),
    )
    assert len(segments) == 3
    assert report.dropped_empty == 0
    assert segments[0].is_instruction is True
    assert segments[1].tokens[4].text == "170"
    assert "one hundred seventy" in segments[1].tokens[4].alternates

    # ASR-only mode (no script, no aligner, empty word list) must stay within ASR segment bounds
    class WordlessAsr:
        def transcribe_chunk(
            self,
            wav_path: Path,
            offset_sec: float = 0.0,
            language: str = "en",
        ) -> list[AsrSegment]:
            del wav_path, language
            return [
                AsrSegment(
                    start=offset_sec + 1.0,
                    end=offset_sec + 3.0,
                    text="First sentence here. Second sentence.",
                    words=[],
                )
            ]

    asr_only_segs, _ = align_lesson_audio(
        wav_16k_path=wav,
        work_dir=tmp_path / "work_asr_only",
        asr_backend=WordlessAsr(),
        aligner_backend=None,
    )
    assert len(asr_only_segs) == 2
    assert asr_only_segs[0].start >= 0.9
    assert asr_only_segs[-1].end <= 3.2
