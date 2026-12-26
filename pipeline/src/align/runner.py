"""End-to-end alignment orchestrator (VAD <=240s -> ASR -> Aligner -> Projection -> QA -> Pad)."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path

from align.aligner import ForcedAlignerBackend, UniformAlignerBackend
from align.asr import AsrBackend
from align.diarize import SpeakerDiarizer, tag_speakers
from align.padding import apply_asymmetric_padding
from align.projection import (
    parse_transcript_lines,
    project_spoken_to_display,
    split_into_sentences,
)
from align.qa import QaRepairConfig, QaReport, repair_segments
from align.types import AlignedSegment, AlignedWord, AsrSegment, AudioChunk, TranscriptTurn
from align.vad import DEFAULT_TARGET_CHUNK_SEC, VadChunker, chunk_wav_for_alignment
from audio.transcode import get_wav_duration


def _distribute_words_in_span(
    words: Sequence[str],
    span_start: float,
    span_end: float,
) -> list[AlignedWord]:
    if not words:
        return []
    safe_start = max(0.0, span_start)
    safe_end = max(safe_start + 0.04 * len(words), span_end)
    total_chars = sum(max(1, len(w)) for w in words)
    dur = safe_end - safe_start
    cursor = safe_start
    out: list[AlignedWord] = []
    for i, w in enumerate(words):
        share = dur * (max(1, len(w)) / float(total_chars))
        end_t = safe_end if i == len(words) - 1 else min(safe_end, cursor + share)
        out.append(AlignedWord(text=w, start=round(cursor, 3), end=round(end_t, 3)))
        cursor = end_t
    return out


def _group_asr_into_sentences(
    asr_segments: Sequence[AsrSegment],
    spoken_words: Sequence[AlignedWord] = (),
) -> list[AlignedSegment]:
    """Build sentence-level AlignedSegments from ASR text using aligner timestamps when present."""
    aligned_segments: list[AlignedSegment] = []
    idx = 1
    spoken_cursor = 0
    for asr_seg in asr_segments:
        sentences = split_into_sentences(asr_seg.text)
        if not sentences:
            continue

        all_sent_words = [w for sent in sentences for w in sent.split()]
        if not all_sent_words:
            continue

        chunk_spoken: list[AlignedWord] = []
        if spoken_words:
            while (
                spoken_cursor < len(spoken_words)
                and spoken_words[spoken_cursor].end < asr_seg.start - 0.5
            ):
                spoken_cursor += 1
            scan = spoken_cursor
            while scan < len(spoken_words) and spoken_words[scan].start <= asr_seg.end + 0.8:
                chunk_spoken.append(spoken_words[scan])
                scan += 1
            if chunk_spoken:
                spoken_cursor = scan

        source_words = (
            chunk_spoken
            or asr_seg.words
            or _distribute_words_in_span(all_sent_words, asr_seg.start, asr_seg.end)
        )
        projected_all = project_spoken_to_display(
            all_sent_words,
            source_words,
            asr_seg.start,
            asr_seg.end,
        )

        word_cursor = 0
        for sent in sentences:
            sent_words = sent.split()
            if not sent_words:
                continue
            seg_tokens = projected_all[word_cursor : word_cursor + len(sent_words)]
            word_cursor += len(sent_words)
            if not seg_tokens:
                continue
            aligned_segments.append(
                AlignedSegment(
                    index=idx,
                    speaker="UNKNOWN",
                    is_instruction=False,
                    start=seg_tokens[0].start,
                    end=seg_tokens[-1].end,
                    display_text=sent,
                    tokens=seg_tokens,
                    spoken_text=sent,
                )
            )
            idx += 1
    return aligned_segments


def _align_transcript_turns(
    turns: Sequence[TranscriptTurn],
    spoken_words: Sequence[AlignedWord],
    audio_duration_sec: float,
) -> list[AlignedSegment]:
    """Align ordered TranscriptTurns against global spoken-form AlignedWords."""
    if not turns:
        return []

    full_display_words: list[str] = []
    turn_slices: list[tuple[TranscriptTurn, int, int]] = []
    for turn in turns:
        words = turn.display_text.split()
        if not words:
            continue
        start_i = len(full_display_words)
        full_display_words.extend(words)
        turn_slices.append((turn, start_i, len(full_display_words)))

    if not full_display_words:
        return []

    projected_all = project_spoken_to_display(
        full_display_words,
        spoken_words,
        segment_start=0.0,
        segment_end=audio_duration_sec,
    )

    segments: list[AlignedSegment] = []
    for idx, (turn, lo, hi) in enumerate(turn_slices, start=1):
        seg_tokens = projected_all[lo:hi]
        if not seg_tokens:
            continue
        segments.append(
            AlignedSegment(
                index=idx,
                speaker=turn.speaker,
                is_instruction=bool(turn.is_instruction),
                start=seg_tokens[0].start,
                end=seg_tokens[-1].end,
                display_text=turn.display_text,
                tokens=seg_tokens,
                spoken_text=" ".join(t.text for t in seg_tokens),
            )
        )
    return segments


def _collect_spoken_words_from_chunks(
    chunks: Sequence[AudioChunk],
    asr_backend: AsrBackend | None,
    aligner_backend: ForcedAlignerBackend | None,
    transcript_turns: Sequence[TranscriptTurn],
    language: str,
) -> tuple[list[AlignedWord], list[AsrSegment]]:
    all_asr_segments: list[AsrSegment] = []
    all_spoken_words: list[AlignedWord] = []

    if asr_backend is not None:
        for chunk in chunks:
            asr_segs = asr_backend.transcribe_chunk(
                chunk.wav_path,
                offset_sec=chunk.start_sec,
                language=language,
            )
            all_asr_segments.extend(asr_segs)
            spoken_text = " ".join(s.text for s in asr_segs).strip()
            if aligner_backend is not None and spoken_text:
                aligned = aligner_backend.align_chunk(
                    chunk.wav_path,
                    spoken_text=spoken_text,
                    offset_sec=chunk.start_sec,
                )
                all_spoken_words.extend(aligned)
            else:
                for seg in asr_segs:
                    if seg.words:
                        all_spoken_words.extend(seg.words)
                    else:
                        all_spoken_words.extend(
                            _distribute_words_in_span(seg.text.split(), seg.start, seg.end)
                        )
        return all_spoken_words, all_asr_segments

    # No ASR backend: align transcript text directly across chunks proportionally.
    full_text = " ".join(t.display_text for t in transcript_turns).strip()
    if not full_text:
        return [], []

    total_dur = sum(c.duration_sec for c in chunks) or 1.0
    words = full_text.split()
    cum_dur = 0.0
    prev_idx = 0
    for idx, chunk in enumerate(chunks):
        cum_dur += chunk.duration_sec
        next_idx = (
            len(words)
            if idx == len(chunks) - 1
            else int(round(len(words) * (cum_dur / total_dur)))
        )
        next_idx = max(prev_idx, min(len(words), next_idx))
        chunk_words = words[prev_idx:next_idx]
        prev_idx = next_idx
        chunk_text = " ".join(chunk_words).strip()
        if not chunk_text:
            continue
        if aligner_backend is not None:
            all_spoken_words.extend(
                aligner_backend.align_chunk(
                    chunk.wav_path,
                    spoken_text=chunk_text,
                    offset_sec=chunk.start_sec,
                )
            )
        else:
            all_spoken_words.extend(
                UniformAlignerBackend().align_chunk(
                    chunk.wav_path,
                    spoken_text=chunk_text,
                    offset_sec=chunk.start_sec,
                )
            )
    return all_spoken_words, all_asr_segments


def align_lesson_audio(
    wav_16k_path: str | Path,
    work_dir: str | Path,
    transcript_text: str | None = None,
    transcript_turns: Sequence[TranscriptTurn] | None = None,
    asr_backend: AsrBackend | None = None,
    aligner_backend: ForcedAlignerBackend | None = None,
    vad_chunker: VadChunker | None = None,
    diarizer: SpeakerDiarizer | None = None,
    max_chunk_sec: float = DEFAULT_TARGET_CHUNK_SEC,
    language: str = "en",
    qa_config: QaRepairConfig | None = None,
) -> tuple[list[AlignedSegment], QaReport]:
    """Run VAD chunking (<=240s), ASR, alignment, projection, QA repair, and padding."""
    wav_path = Path(wav_16k_path)
    duration_sec = get_wav_duration(wav_path)

    turns: list[TranscriptTurn] = list(transcript_turns or [])
    if not turns and transcript_text:
        turns = parse_transcript_lines(transcript_text)

    if asr_backend is None and not turns:
        raise ValueError("Provide either an asr_backend or a reference transcript.")

    chunks = chunk_wav_for_alignment(
        wav_path=wav_path,
        work_dir=Path(work_dir) / "chunks",
        chunker=vad_chunker,
        max_chunk_sec=max_chunk_sec,
    )

    spoken_words, asr_segments = _collect_spoken_words_from_chunks(
        chunks=chunks,
        asr_backend=asr_backend,
        aligner_backend=aligner_backend,
        transcript_turns=turns,
        language=language,
    )

    if turns:
        raw_segments = _align_transcript_turns(turns, spoken_words, duration_sec)
    else:
        raw_segments = _group_asr_into_sentences(asr_segments, spoken_words=spoken_words)

    diarization_turns = diarizer.diarize(wav_path) if diarizer is not None else None
    tagged = tag_speakers(raw_segments, diarization_turns=diarization_turns)
    repaired, qa_report = repair_segments(tagged, duration_sec, config=qa_config)
    padded = apply_asymmetric_padding(repaired, duration_sec)
    return padded, qa_report
