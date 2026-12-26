"""Colab GPU alignment runner: faster-whisper (medium) + Qwen3-ForcedAligner-0.6B."""

from __future__ import annotations

import ctypes
import json
import site
import subprocess
import sys
import zipfile
from pathlib import Path

import torch


def _ensure_cuda12_libs() -> None:
    """Ensure libcublas.so.12 / libcudnn are preloaded for ctranslate2 on CUDA 13 runtimes."""
    if not torch.cuda.is_available():
        return
    try:
        ctypes.CDLL("libcublas.so.12", mode=ctypes.RTLD_GLOBAL)
        return
    except OSError:
        pass

    def _find_lib_dirs() -> list[Path]:
        dirs: list[Path] = []
        for sp in site.getsitepackages():
            nv = Path(sp) / "nvidia"
            if nv.is_dir():
                for sub in ("cublas/lib", "cudnn/lib"):
                    cand = nv / sub
                    if cand.is_dir():
                        dirs.append(cand)
        return dirs

    lib_dirs = _find_lib_dirs()
    if not any((d / "libcublas.so.12").exists() for d in lib_dirs):
        print("Installing nvidia-cublas-cu12 and nvidia-cudnn-cu12 for faster-whisper...")
        subprocess.run(
            [
                sys.executable,
                "-m",
                "pip",
                "-q",
                "install",
                "nvidia-cublas-cu12",
                "nvidia-cudnn-cu12",
            ],
            check=True,
        )
        lib_dirs = _find_lib_dirs()

    for lib_dir in lib_dirs:
        for pattern in ("libcublasLt.so.12*", "libcublas.so.12*", "libcudnn*.so.*"):
            for so_file in sorted(lib_dir.glob(pattern)):
                if so_file.is_file() and not so_file.name.endswith(".py"):
                    try:
                        ctypes.CDLL(str(so_file), mode=ctypes.RTLD_GLOBAL)
                    except OSError:
                        pass


_THIS_FILE = Path(__file__).resolve()
_JOB_ROOT = Path("/content/ielts_job")
_REPO_ROOT = _THIS_FILE.parents[2]
_SRC_DIR = (
    _JOB_ROOT / "pipeline_src"
    if (_JOB_ROOT / "pipeline_src").exists()
    else _REPO_ROOT / "pipeline" / "src"
)
_CONTRACTS_DIR = (
    _JOB_ROOT / "contracts"
    if (_JOB_ROOT / "contracts").exists()
    else _REPO_ROOT / "contracts"
)

if str(_SRC_DIR) not in sys.path:
    sys.path.insert(0, str(_SRC_DIR))

from align import (  # noqa: E402
    EnergyVadChunker,
    FasterWhisperAsrBackend,
    Qwen3ForcedAlignerBackend,
    align_lesson_audio,
)
from export import LessonModel, scan_and_build_catalog, write_lesson_json  # noqa: E402
from extract import (  # noqa: E402
    build_dictation_segments,
    extract_answer_items,
    extract_spelling_items,
)


def main() -> int:
    _ensure_cuda12_libs()
    job_root = _JOB_ROOT if (_JOB_ROOT / "parts_audio_meta.json").exists() else _REPO_ROOT
    meta_path = job_root / "parts_audio_meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))

    out_public = job_root / "out_public"
    out_lessons = out_public / "data" / "lessons" / "practice-t1"
    out_lessons.mkdir(parents=True, exist_ok=True)

    device = "cuda" if torch.cuda.is_available() else "cpu"
    compute_type = "float16" if device == "cuda" else "int8"
    print(f"Using device={device}, compute_type={compute_type}")

    asr = FasterWhisperAsrBackend(
        model_size_or_path="medium",
        device=device,
        compute_type=compute_type,
    )
    aligner = Qwen3ForcedAlignerBackend(device_map="cuda:0" if device == "cuda" else "cpu")
    vad = EnergyVadChunker()

    for item in meta:
        lid = str(item["lesson_id"])
        part_num = int(item["part_number"])
        wav_path = job_root / "audio" / f"{lid}-16k.wav"
        q_path = job_root / "questions" / f"{lid}-questions.json"
        part_work = job_root / "work" / lid
        print(f"=== Aligning {lid} ({item['duration_sec']}s) ===")

        aligned_segments, qa_report = align_lesson_audio(
            wav_16k_path=wav_path,
            work_dir=part_work,
            asr_backend=asr,
            aligner_backend=aligner,
            vad_chunker=vad,
        )
        raw_questions = json.loads(q_path.read_text(encoding="utf-8"))
        dur = float(item["duration_sec"])
        payload = {
            "schemaVersion": 1,
            "id": lid,
            "book": "IELTS Practice Test 1",
            "testNumber": 1,
            "partNumber": part_num,
            "title": str(item["title"]),
            "level": "B2",
            "audioPath": f"ielts/practice/test1-part{part_num}.m4a",
            "durationSec": dur,
            "peaks": item["peaks"],
            "segments": build_dictation_segments(aligned_segments),
            "spellingItems": extract_spelling_items(aligned_segments, duration_sec=dur),
            "answerItems": extract_answer_items(raw_questions, aligned_segments, duration_sec=dur),
        }
        out_file = out_lessons / f"{lid}.json"
        write_lesson_json(payload, out_file, contracts_dir=_CONTRACTS_DIR)
        LessonModel.model_validate(payload)
        print(
            f"Done {lid}: segments={len(payload['segments'])}, "
            f"spelling={len(payload['spellingItems'])}, "
            f"answers={len(payload['answerItems'])}, "
            f"qa=({qa_report.fixed_inverted}, "
            f"{qa_report.fixed_zero_duration}, "
            f"{qa_report.split_long_segments})"
        )

    catalog_path = out_public / "data" / "catalog.json"
    scan_and_build_catalog(
        lessons_root=out_public / "data" / "lessons",
        public_root=out_public,
        out_path=catalog_path,
        contracts_dir=_CONTRACTS_DIR,
    )

    zip_out = Path("/content/lessons_output.zip")
    with zipfile.ZipFile(zip_out, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in out_public.rglob("*.json"):
            zf.write(file_path, file_path.relative_to(out_public))
    print(f"Saved: {zip_out} ({zip_out.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
