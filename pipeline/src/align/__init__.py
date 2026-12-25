"""VAD chunking, commercial-safe ASR/alignment, QA repair, and asymmetric padding."""

from align.aligner import (
    ForcedAlignerBackend,
    Qwen3ForcedAlignerBackend,
    UniformAlignerBackend,
)
from align.asr import AsrBackend, FasterWhisperAsrBackend
from align.diarize import PyannoteDiarizer, SpeakerDiarizer, tag_speakers
from align.padding import apply_asymmetric_padding
from align.projection import (
    infer_word_alternates,
    number_to_spoken_forms,
    parse_transcript_lines,
    project_spoken_to_display,
)
from align.qa import QaRepairConfig, QaReport, repair_segments
from align.runner import align_lesson_audio
from align.types import (
    AlignedSegment,
    AlignedWord,
    AsrSegment,
    AudioChunk,
    SpeechSpan,
    TranscriptTurn,
)
from align.vad import (
    DEFAULT_TARGET_CHUNK_SEC,
    MAX_ALIGNER_CHUNK_SEC,
    EnergyVadChunker,
    SileroVadChunker,
    VadChunker,
    chunk_wav_for_alignment,
    pack_speech_spans_to_chunks,
    slice_wav_chunk,
)

__all__ = [
    "DEFAULT_TARGET_CHUNK_SEC",
    "MAX_ALIGNER_CHUNK_SEC",
    "AlignedSegment",
    "AlignedWord",
    "AsrBackend",
    "AsrSegment",
    "AudioChunk",
    "EnergyVadChunker",
    "FasterWhisperAsrBackend",
    "ForcedAlignerBackend",
    "PyannoteDiarizer",
    "QaRepairConfig",
    "QaReport",
    "Qwen3ForcedAlignerBackend",
    "SileroVadChunker",
    "SpeakerDiarizer",
    "SpeechSpan",
    "TranscriptTurn",
    "UniformAlignerBackend",
    "VadChunker",
    "align_lesson_audio",
    "apply_asymmetric_padding",
    "chunk_wav_for_alignment",
    "infer_word_alternates",
    "number_to_spoken_forms",
    "pack_speech_spans_to_chunks",
    "parse_transcript_lines",
    "project_spoken_to_display",
    "repair_segments",
    "slice_wav_chunk",
    "tag_speakers",
]
