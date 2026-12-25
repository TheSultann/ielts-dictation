"""Tests for Pydantic + JSON Schema contract validation, catalog building, upload, and CLI."""

from __future__ import annotations

import builtins
import json
import subprocess
import sys
import wave
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from export import (
    ContractValidationError,
    build_catalog_index,
    find_repo_root,
    scan_and_build_catalog,
    upload_to_hf_dataset,
    upload_to_r2,
    validate_catalog,
    validate_lesson,
    write_lesson_json,
)
from export.validate import _iter_fallback_schema_errors, _load_schema

_SCRIPTS_DIR = Path(__file__).resolve().parents[1] / "scripts"
if str(_SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(_SCRIPTS_DIR))

import build_catalog as build_catalog_cli  # noqa: E402
import prepare_lesson as prepare_lesson_cli  # noqa: E402


def _sample_lesson_dict(lesson_id: str = "cam19-t1-p1") -> dict[str, object]:
    return {
        "schemaVersion": 1,
        "id": lesson_id,
        "book": "Cambridge IELTS 19",
        "testNumber": 1,
        "partNumber": 1,
        "title": "Park Educational Visits Overview",
        "level": "B2",
        "audioPath": "ielts/cam19/test1-part1.m4a",
        "durationSec": 120.5,
        "peaks": [0.25] * 100,
        "segments": [
            {
                "index": 1,
                "speaker": "A",
                "isInstruction": False,
                "start": 10.0,
                "end": 13.5,
                "displayText": "Altogether the park covers 170 acres.",
                "tokens": [
                    {"text": "Altogether", "start": 10.1, "end": 10.6, "alternates": []},
                    {
                        "text": "170",
                        "start": 12.1,
                        "end": 12.8,
                        "alternates": ["one hundred seventy"],
                    },
                ],
            }
        ],
        "spellingItems": [
            {
                "id": "sp-1",
                "kind": "name",
                "start": 20.0,
                "end": 25.0,
                "prompt": "Surname",
                "answer": "Caulfield",
                "acceptedAnswers": ["Caulfield"],
            }
        ],
        "answerItems": [
            {
                "questionNumber": 1,
                "questionType": "note_completion",
                "wordLimit": {
                    "maxWords": 1,
                    "allowNumber": True,
                    "label": "ONE WORD AND/OR A NUMBER",
                },
                "promptWithBlank": "Cost per child: £____",
                "windowStart": 40.0,
                "windowEnd": 55.0,
                "acceptedAnswers": ["4.95"],
                "distractor": {
                    "trapText": "5.50",
                    "trapTime": 44.0,
                    "answerTime": 50.0,
                    "pattern": "self_correction",
                },
            }
        ],
    }


def test_validate_lesson_and_reject_invalid_payloads() -> None:
    contracts_dir = find_repo_root() / "contracts"
    valid = _sample_lesson_dict()
    model = validate_lesson(valid, contracts_dir=contracts_dir)
    assert model.id == "cam19-t1-p1"

    # Brackets inside acceptedAnswers must fail validation
    bad_brackets = _sample_lesson_dict()
    bad_brackets["answerItems"][0]["acceptedAnswers"] = ["detail(s)"]  # type: ignore[index]
    with pytest.raises(ContractValidationError):
        validate_lesson(bad_brackets, contracts_dir=contracts_dir)

    # Fewer than 100 peaks must fail
    bad_peaks = _sample_lesson_dict()
    bad_peaks["peaks"] = [0.2] * 20
    with pytest.raises(ContractValidationError):
        validate_lesson(bad_peaks, contracts_dir=contracts_dir)

    # Non-m4a audioPath must fail
    bad_audio = _sample_lesson_dict()
    bad_audio["audioPath"] = "ielts/cam19/test1-part1.mp3"
    with pytest.raises(ContractValidationError):
        validate_lesson(bad_audio, contracts_dir=contracts_dir)

    # Unknown keys (root and nested) must fail
    unknown_root = _sample_lesson_dict()
    unknown_root["unexpectedField"] = "nope"
    with pytest.raises(ContractValidationError):
        validate_lesson(unknown_root, contracts_dir=contracts_dir)

    unknown_nested = _sample_lesson_dict()
    unknown_nested["answerItems"][0]["extraFlag"] = True  # type: ignore[index]
    with pytest.raises(ContractValidationError):
        validate_lesson(unknown_nested, contracts_dir=contracts_dir)

    # Bad CEFR level and bad id must fail
    bad_level = _sample_lesson_dict()
    bad_level["level"] = "A1"
    with pytest.raises(ContractValidationError):
        validate_lesson(bad_level, contracts_dir=contracts_dir)

    bad_id = _sample_lesson_dict()
    bad_id["id"] = "Cam19_T1_P1"
    with pytest.raises(ContractValidationError):
        validate_lesson(bad_id, contracts_dir=contracts_dir)


def test_validate_fallback_when_jsonschema_unavailable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    contracts_dir = find_repo_root() / "contracts"
    real_import = builtins.__import__

    def fake_import(name: str, *args: Any, **kwargs: Any) -> Any:
        if name == "jsonschema" or name.startswith("jsonschema."):
            raise ImportError("DLL load failed while importing rpds")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", fake_import)

    valid_lesson = _sample_lesson_dict()
    assert validate_lesson(valid_lesson, contracts_dir=contracts_dir).id == "cam19-t1-p1"

    bad_audio = _sample_lesson_dict()
    bad_audio["audioPath"] = "ielts/cam19/test1-part1.mp3"
    with pytest.raises(ContractValidationError):
        validate_lesson(bad_audio, contracts_dir=contracts_dir)

    bad_unknown = _sample_lesson_dict()
    bad_unknown["unexpectedKey"] = 123
    with pytest.raises(ContractValidationError):
        validate_lesson(bad_unknown, contracts_dir=contracts_dir)

    bad_level = _sample_lesson_dict()
    bad_level["level"] = "A2"
    with pytest.raises(ContractValidationError):
        validate_lesson(bad_level, contracts_dir=contracts_dir)

    catalog_payload: dict[str, Any] = {
        "schemaVersion": 1,
        "updatedAt": "2026-12-25T00:00:00Z",
        "lessons": [
            {
                "id": "cam19-t1-p1",
                "slug": "cam19-test-1-part-1",
                "book": "Cambridge IELTS 19",
                "testNumber": 1,
                "partNumber": 1,
                "title": "Park Educational Visits Overview",
                "level": "B2",
                "durationSec": 120.5,
                "dataPath": "data/ielts/cam19/test1-part1.json",
                "counts": {"segments": 1, "spelling": 1, "answers": 1, "distractors": 1},
            }
        ],
    }
    assert len(validate_catalog(catalog_payload, contracts_dir=contracts_dir).lessons) == 1

    dup_catalog = json.loads(json.dumps(catalog_payload))
    dup_catalog["lessons"].append(dict(dup_catalog["lessons"][0]))
    with pytest.raises(ContractValidationError, match="Duplicate lesson id"):
        validate_catalog(dup_catalog, contracts_dir=contracts_dir)

    bad_catalog_path = json.loads(json.dumps(catalog_payload))
    bad_catalog_path["lessons"][0]["dataPath"] = "data/ielts/cam19/test1-part1.txt"
    with pytest.raises(ContractValidationError):
        validate_catalog(bad_catalog_path, contracts_dir=contracts_dir)

    # Pure-Python structural validator also enforces required/additionalProperties/types directly
    lesson_schema = _load_schema("lesson.schema.json", contracts_dir=contracts_dir)
    missing_req = _sample_lesson_dict()
    missing_req.pop("schemaVersion")
    errs = _iter_fallback_schema_errors(missing_req, lesson_schema, root_schema=lesson_schema)
    assert any("schemaVersion" in e for e in errs)

    bad_nested_extra = _sample_lesson_dict()
    bad_nested_extra["answerItems"][0]["unexpectedNested"] = "x"  # type: ignore[index]
    nested_errs = _iter_fallback_schema_errors(
        bad_nested_extra, lesson_schema, root_schema=lesson_schema
    )
    assert any("unexpectedNested" in e for e in nested_errs)


def test_scan_and_build_catalog_against_real_schema(tmp_path: Path) -> None:
    contracts_dir = find_repo_root() / "contracts"
    public_dir = tmp_path / "public"
    lessons_dir = public_dir / "data" / "ielts"

    l1 = _sample_lesson_dict("cam19-t1-p1")
    l2 = _sample_lesson_dict("cam19-t1-p2")
    l2["partNumber"] = 2
    l2["title"] = "Museum Orientation"
    l2["answerItems"] = []

    write_lesson_json(l1, lessons_dir / "cam19" / "test1-part1.json", contracts_dir=contracts_dir)
    write_lesson_json(l2, lessons_dir / "cam19" / "test1-part2.json", contracts_dir=contracts_dir)

    catalog_path = lessons_dir / "catalog.json"
    catalog = scan_and_build_catalog(
        lessons_root=lessons_dir,
        public_root=public_dir,
        out_path=catalog_path,
        contracts_dir=contracts_dir,
    )
    assert catalog_path.is_file()
    assert len(catalog.lessons) == 2
    assert catalog.lessons[0].dataPath == "data/ielts/cam19/test1-part1.json"
    assert catalog.lessons[0].counts.distractors == 1
    assert catalog.lessons[1].counts.distractors == 0

    validated = validate_catalog(
        json.loads(catalog_path.read_text(encoding="utf-8")),
        contracts_dir=contracts_dir,
    )
    assert len(validated.lessons) == 2

    with pytest.raises(ContractValidationError, match="Duplicate lesson id"):
        build_catalog_index(
            [(l1, "data/ielts/a.json"), (l1, "data/ielts/b.json")],
            contracts_dir=contracts_dir,
        )


def test_upload_helpers_with_mock_clients(tmp_path: Path) -> None:
    m4a_file = tmp_path / "test1-part1.m4a"
    m4a_file.write_bytes(b"fake-m4a")

    class FakeHfApi:
        def __init__(self) -> None:
            self.calls: list[dict[str, object]] = []

        def upload_file(self, **kwargs: object) -> None:
            self.calls.append(kwargs)

    hf_client = FakeHfApi()
    hf_url = upload_to_hf_dataset(
        m4a_file,
        path_in_repo="/ielts/cam19/test1-part1.m4a",
        api_client=hf_client,
    )
    assert hf_url.endswith("/ielts/cam19/test1-part1.m4a")
    assert hf_client.calls[0]["repo_type"] == "dataset"

    class FakeS3Client:
        def __init__(self) -> None:
            self.calls: list[tuple[object, ...]] = []

        def upload_file(
            self,
            filename: str,
            bucket: str,
            key: str,
            ExtraArgs: dict[str, str],
        ) -> None:
            self.calls.append((filename, bucket, key, ExtraArgs))

    s3 = FakeS3Client()
    r2_url = upload_to_r2(
        m4a_file,
        object_key="ielts/cam19/test1-part1.m4a",
        bucket="ielts-audio",
        endpoint_url="https://example.r2.cloudflarestorage.com",
        s3_client=s3,
    )
    assert (
        r2_url
        == "https://example.r2.cloudflarestorage.com/ielts-audio/ielts/cam19/test1-part1.m4a"
    )
    assert s3.calls[0][3]["ContentType"] == "audio/mp4"


def test_cli_prepare_lesson_and_build_catalog_end_to_end(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    contracts_dir = find_repo_root() / "contracts"

    # Build a synthetic 16 kHz mono WAV source so test runs offline without ML weights
    raw_wav = tmp_path / "raw.wav"
    pcm = (np.sin(np.linspace(0.0, 200.0, 16000 * 14)) * 12000.0).astype(np.int16)
    with wave.open(str(raw_wav), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        wf.writeframes(pcm.tobytes())

    transcript_file = tmp_path / "transcript.txt"
    transcript_file.write_text(
        "Narrator: You will hear a telephone conversation.\n"
        "A: My surname is Caulfield, C-A-U-L-F-I-E-L-D.\n"
        "B: The cost is £5.50, sorry, actually it is £4.95.\n",
        encoding="utf-8",
    )
    questions_file = tmp_path / "questions.json"
    questions_file.write_text(
        json.dumps(
            [
                {
                    "questionNumber": 1,
                    "questionType": "note_completion",
                    "wordLimit": "ONE WORD AND/OR A NUMBER",
                    "promptWithBlank": "Cost per child: £____",
                    "answer": "4.95 / £4.95",
                }
            ]
        ),
        encoding="utf-8",
    )

    # Stub FFmpeg subprocess so CLI test succeeds regardless of local FFmpeg install
    def fake_ffmpeg_run(
        cmd: list[str],
        capture_output: bool,
        text: bool,
        check: bool,
    ) -> subprocess.CompletedProcess[str]:
        del capture_output, text, check
        out_path = Path(cmd[-1])
        out_path.parent.mkdir(parents=True, exist_ok=True)
        if out_path.suffix == ".wav":
            out_path.write_bytes(raw_wav.read_bytes())
        else:
            out_path.write_bytes(b"stub-m4a")
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    monkeypatch.setattr("audio.transcode.shutil.which", lambda name: name)
    monkeypatch.setattr("audio.transcode.subprocess.run", fake_ffmpeg_run)

    public_dir = tmp_path / "public"
    json_out = public_dir / "data" / "ielts" / "cam19" / "test1-part1.json"
    m4a_out = tmp_path / "staged" / "ielts" / "cam19" / "test1-part1.m4a"
    catalog_out = public_dir / "data" / "ielts" / "catalog.json"

    exit_code = prepare_lesson_cli.main(
        [
            "--input-audio",
            str(raw_wav),
            "--id",
            "cam19-t1-p1",
            "--book",
            "Cambridge IELTS 19",
            "--test-number",
            "1",
            "--part-number",
            "1",
            "--title",
            "Park Educational Visits Overview",
            "--level",
            "B2",
            "--audio-path",
            "ielts/cam19/test1-part1.m4a",
            "--m4a-out",
            str(m4a_out),
            "--json-out",
            str(json_out),
            "--work-dir",
            str(tmp_path / "work"),
            "--transcript",
            str(transcript_file),
            "--questions",
            str(questions_file),
            "--asr-backend",
            "none",
            "--align-backend",
            "uniform",
            "--contracts-dir",
            str(contracts_dir),
        ]
    )
    assert exit_code == 0
    assert json_out.is_file()
    assert m4a_out.is_file()

    cat_exit = build_catalog_cli.main(
        [
            "--lessons-dir",
            str(public_dir / "data" / "ielts"),
            "--public-root",
            str(public_dir),
            "--out",
            str(catalog_out),
            "--contracts-dir",
            str(contracts_dir),
        ]
    )
    assert cat_exit == 0
    assert catalog_out.is_file()
    catalog_data = json.loads(catalog_out.read_text(encoding="utf-8"))
    assert len(catalog_data["lessons"]) == 1
    assert catalog_data["lessons"][0]["counts"]["spelling"] >= 1
    assert catalog_data["lessons"][0]["counts"]["answers"] == 1
    assert catalog_data["lessons"][0]["counts"]["distractors"] == 1
