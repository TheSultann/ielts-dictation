"""CLI entrypoint for offline IELTS lesson audio preparation, alignment, extraction, and export."""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

_PIPELINE_SRC = Path(__file__).resolve().parents[1] / "src"
if str(_PIPELINE_SRC) not in sys.path:
    sys.path.insert(0, str(_PIPELINE_SRC))

from align import (  # noqa: E402
    DEFAULT_TARGET_CHUNK_SEC,
    AsrBackend,
    EnergyVadChunker,
    FasterWhisperAsrBackend,
    ForcedAlignerBackend,
    QaReport,
    Qwen3ForcedAlignerBackend,
    SileroVadChunker,
    TranscriptTurn,
    UniformAlignerBackend,
    VadChunker,
    align_lesson_audio,
)
from audio import (  # noqa: E402
    DEFAULT_PEAKS,
    TranscodeConfig,
    prepare_lesson_audio,
)
from export import (  # noqa: E402
    DEFAULT_HF_DATASET_REPO,
    LessonModel,
    find_repo_root,
    scan_and_build_catalog,
    upload_to_hf_dataset,
    upload_to_r2,
    write_lesson_json,
)
from extract import (  # noqa: E402
    build_dictation_segments,
    extract_answer_items,
    extract_spelling_items,
)


def _load_transcript(
    transcript_path: Path | None,
) -> tuple[str | None, list[TranscriptTurn] | None]:
    if transcript_path is None:
        return None, None
    raw = transcript_path.read_text(encoding="utf-8")
    if transcript_path.suffix.lower() == ".json":
        data = json.loads(raw)
        if not isinstance(data, list):
            raise ValueError("JSON transcript must be a list of turn objects.")
        turns = [
            TranscriptTurn(
                speaker=str(item.get("speaker", "A")),
                display_text=str(item["displayText"]),
                is_instruction=item.get("isInstruction"),
            )
            for item in data
        ]
        return None, turns
    return raw, None


def _load_questions(questions_path: Path | None) -> list[dict[str, Any]]:
    if questions_path is None:
        return []
    data = json.loads(questions_path.read_text(encoding="utf-8"))
    if not isinstance(data, list):
        raise ValueError("Questions JSON must be a list of question objects.")
    return data


def _build_vad(vad_name: str) -> VadChunker:
    if vad_name == "silero":
        return SileroVadChunker()
    if vad_name == "energy":
        return EnergyVadChunker()
    raise ValueError(f"Unsupported VAD backend: {vad_name}")


def _build_asr(asr_name: str, model_size: str, device: str) -> AsrBackend | None:
    if asr_name == "none":
        return None
    if asr_name == "faster-whisper":
        return FasterWhisperAsrBackend(model_size_or_path=model_size, device=device)
    raise ValueError(f"Unsupported ASR backend: {asr_name}")


def _build_aligner(aligner_name: str, device: str) -> ForcedAlignerBackend | None:
    if aligner_name == "qwen3":
        return Qwen3ForcedAlignerBackend(device_map=device)
    if aligner_name == "uniform":
        return UniformAlignerBackend()
    raise ValueError(f"Unsupported aligner backend: {aligner_name}")


def run_prepare_lesson(
    *,
    input_audio: Path,
    lesson_id: str,
    book: str,
    test_number: int,
    part_number: int,
    title: str,
    level: str,
    audio_path: str,
    m4a_out: Path,
    json_out: Path,
    work_dir: Path,
    transcript_path: Path | None = None,
    questions_path: Path | None = None,
    transcode_config: TranscodeConfig | None = None,
    skip_m4a: bool = False,
    asr_backend: AsrBackend | None = None,
    aligner_backend: ForcedAlignerBackend | None = None,
    vad_chunker: VadChunker | None = None,
    max_chunk_sec: float = DEFAULT_TARGET_CHUNK_SEC,
    contracts_dir: Path | None = None,
    catalog_out: Path | None = None,
    lessons_root: Path | None = None,
    public_root: Path | None = None,
) -> tuple[LessonModel, QaReport]:
    """Run full lesson preparation: audio -> align -> extract -> validate -> JSON."""
    work_dir.mkdir(parents=True, exist_ok=True)
    wav_16k_path = work_dir / f"{lesson_id}-16k.wav"

    prep = prepare_lesson_audio(
        input_path=input_audio,
        m4a_out_path=m4a_out,
        wav_16k_out_path=wav_16k_path,
        config=transcode_config,
        skip_m4a=skip_m4a,
    )

    transcript_text, transcript_turns = _load_transcript(transcript_path)
    aligned_segments, qa_report = align_lesson_audio(
        wav_16k_path=prep.wav_16k_path,
        work_dir=work_dir,
        transcript_text=transcript_text,
        transcript_turns=transcript_turns,
        asr_backend=asr_backend,
        aligner_backend=aligner_backend,
        vad_chunker=vad_chunker,
        max_chunk_sec=max_chunk_sec,
    )

    dictation_segments = build_dictation_segments(aligned_segments)
    spelling_items = extract_spelling_items(aligned_segments, duration_sec=prep.duration_sec)
    raw_questions = _load_questions(questions_path)
    answer_items = extract_answer_items(
        raw_questions,
        aligned_segments,
        duration_sec=prep.duration_sec,
    )

    lesson_payload = {
        "schemaVersion": 1,
        "id": lesson_id,
        "book": book,
        "testNumber": test_number,
        "partNumber": part_number,
        "title": title,
        "level": level,
        "audioPath": audio_path.replace("\\", "/").lstrip("/"),
        "durationSec": prep.duration_sec,
        "peaks": prep.peaks,
        "segments": dictation_segments,
        "spellingItems": spelling_items,
        "answerItems": answer_items,
    }

    write_lesson_json(lesson_payload, json_out, contracts_dir=contracts_dir)
    lesson_model = LessonModel.model_validate(lesson_payload)

    if catalog_out is not None:
        scan_root = lessons_root or json_out.parent.parent
        scan_and_build_catalog(
            lessons_root=scan_root,
            public_root=public_root,
            out_path=catalog_out,
            contracts_dir=contracts_dir,
        )

    return lesson_model, qa_report


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Prepare an IELTS Listening lesson (.m4a, peaks[], aligned JSON)."
    )
    parser.add_argument("--input-audio", type=Path, required=True, help="Source audio file.")
    parser.add_argument("--id", required=True, help="Lesson ID matching ^[a-z0-9-]+$.")
    parser.add_argument("--book", required=True, help="Book title, e.g. 'Cambridge IELTS 19'.")
    parser.add_argument("--test-number", type=int, required=True, help="Test number (>= 1).")
    parser.add_argument("--part-number", type=int, required=True, choices=[1, 2, 3, 4])
    parser.add_argument("--title", required=True, help="Lesson title.")
    parser.add_argument("--level", default="B2", choices=["B1", "B2", "C1", "C2"])
    parser.add_argument(
        "--audio-path",
        required=True,
        help="Relative .m4a path appended to AUDIO_BASE_URL, e.g. ielts/cam19/test1-part1.m4a",
    )
    parser.add_argument("--m4a-out", type=Path, required=True, help="Output .m4a path.")
    parser.add_argument("--json-out", type=Path, required=True, help="Output lesson JSON path.")
    parser.add_argument(
        "--work-dir",
        type=Path,
        default=Path("data/work"),
        help="Working directory for 16 kHz WAV and VAD chunks.",
    )
    parser.add_argument("--transcript", type=Path, default=None, help="Optional .txt/.json script.")
    parser.add_argument("--questions", type=Path, default=None, help="Optional questions JSON.")
    parser.add_argument("--bitrate", type=int, default=96, help="AAC bitrate kbps (80..96).")
    parser.add_argument("--channels", type=int, default=1, choices=[1, 2])
    parser.add_argument("--peaks", type=int, default=DEFAULT_PEAKS, help="Waveform peak count.")
    parser.add_argument("--skip-m4a", action="store_true", help="Reuse existing .m4a output.")
    parser.add_argument(
        "--vad-backend",
        default="energy",
        choices=["energy", "silero"],
        help="VAD chunker backend.",
    )
    parser.add_argument(
        "--asr-backend",
        default="faster-whisper",
        choices=["faster-whisper", "none"],
        help="Verbatim ASR backend (use 'none' with --transcript for lightweight assembly).",
    )
    parser.add_argument(
        "--align-backend",
        default="qwen3",
        choices=["qwen3", "uniform"],
        help="Forced aligner backend (qwen3 for Colab/GPU, uniform for local fallback).",
    )
    parser.add_argument("--model-size", default="small", help="faster-whisper model size.")
    parser.add_argument("--device", default="auto", help="Compute device (auto, cpu, cuda).")
    parser.add_argument("--max-chunk-sec", type=float, default=DEFAULT_TARGET_CHUNK_SEC)
    parser.add_argument("--contracts-dir", type=Path, default=None)
    parser.add_argument("--catalog-out", type=Path, default=None)
    parser.add_argument("--lessons-root", type=Path, default=None)
    parser.add_argument("--public-root", type=Path, default=None)
    parser.add_argument("--upload-hf", action="store_true", help="Upload .m4a to Hugging Face.")
    parser.add_argument("--hf-repo", default=DEFAULT_HF_DATASET_REPO)
    parser.add_argument("--upload-r2", action="store_true", help="Upload .m4a to Cloudflare R2.")
    parser.add_argument("--r2-bucket", default=None)
    parser.add_argument("--r2-endpoint", default=None)
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)

    contracts_dir = args.contracts_dir or (find_repo_root() / "contracts")
    transcode_cfg = TranscodeConfig(
        bitrate_kbps=args.bitrate,
        channels=args.channels,
        num_peaks=args.peaks,
    )
    vad = _build_vad(args.vad_backend)
    asr = _build_asr(args.asr_backend, model_size=args.model_size, device=args.device)
    aligner = _build_aligner(args.align_backend, device=args.device)

    lesson, qa_report = run_prepare_lesson(
        input_audio=args.input_audio,
        lesson_id=args.id,
        book=args.book,
        test_number=args.test_number,
        part_number=args.part_number,
        title=args.title,
        level=args.level,
        audio_path=args.audio_path,
        m4a_out=args.m4a_out,
        json_out=args.json_out,
        work_dir=args.work_dir,
        transcript_path=args.transcript,
        questions_path=args.questions,
        transcode_config=transcode_cfg,
        skip_m4a=args.skip_m4a,
        asr_backend=asr,
        aligner_backend=aligner,
        vad_chunker=vad,
        max_chunk_sec=args.max_chunk_sec,
        contracts_dir=contracts_dir,
        catalog_out=args.catalog_out,
        lessons_root=args.lessons_root,
        public_root=args.public_root,
    )

    if args.upload_hf:
        url = upload_to_hf_dataset(args.m4a_out, lesson.audioPath, repo_id=args.hf_repo)
        print(f"Uploaded to Hugging Face: {url}")

    if args.upload_r2:
        if not args.r2_bucket or not args.r2_endpoint:
            parser.error("--upload-r2 requires --r2-bucket and --r2-endpoint")
        url = upload_to_r2(
            args.m4a_out,
            object_key=lesson.audioPath,
            bucket=args.r2_bucket,
            endpoint_url=args.r2_endpoint,
        )
        print(f"Uploaded to R2: {url}")

    print(
        f"Prepared lesson '{lesson.id}': {len(lesson.segments)} segments, "
        f"{len(lesson.spellingItems)} spelling items, {len(lesson.answerItems)} answers "
        f"(QA fixes: inverted={qa_report.fixed_inverted}, "
        f"zero={qa_report.fixed_zero_duration}, split={qa_report.split_long_segments})."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
