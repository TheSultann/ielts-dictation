"""Static catalog index builder and atomic JSON writers."""

from __future__ import annotations

import json
import re
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from export.models import (
    CatalogCountsModel,
    CatalogIndexModel,
    CatalogLessonEntryModel,
    LessonModel,
)
from export.validate import ContractValidationError, validate_catalog, validate_lesson


def default_lesson_slug(lesson: LessonModel) -> str:
    """Build a deterministic URL slug such as 'cam19-test-1-part-1'."""
    prefix = re.sub(r"-t\d+-p\d+$", "", lesson.id).strip("-")
    if not prefix:
        prefix = re.sub(r"[^a-z0-9]+", "-", lesson.book.lower()).strip("-") or "ielts"
    return f"{prefix}-test-{lesson.testNumber}-part-{lesson.partNumber}"


def build_catalog_entry(
    lesson: LessonModel | dict[str, Any],
    data_path: str,
    slug: str | None = None,
) -> CatalogLessonEntryModel:
    """Create a CatalogLessonEntryModel from a validated LessonModel or dict."""
    model = lesson if isinstance(lesson, LessonModel) else LessonModel.model_validate(lesson)
    clean_data_path = data_path.replace("\\", "/").lstrip("/")
    distractor_count = sum(1 for item in model.answerItems if item.distractor is not None)

    return CatalogLessonEntryModel(
        id=model.id,
        slug=slug or default_lesson_slug(model),
        book=model.book,
        testNumber=model.testNumber,
        partNumber=model.partNumber,
        title=model.title,
        level=model.level,
        durationSec=model.durationSec,
        dataPath=clean_data_path,
        counts=CatalogCountsModel(
            segments=len(model.segments),
            spelling=len(model.spellingItems),
            answers=len(model.answerItems),
            distractors=distractor_count,
        ),
    )


def build_catalog_index(
    lessons: Sequence[tuple[LessonModel | dict[str, Any], str]],
    updated_at: str | None = None,
    contracts_dir: Path | None = None,
) -> CatalogIndexModel:
    """Build and schema-validate an IeltsCatalogIndex from (lesson, dataPath) pairs."""
    entries = [build_catalog_entry(lesson, data_path) for lesson, data_path in lessons]
    seen_ids: set[str] = set()
    for entry in entries:
        if entry.id in seen_ids:
            raise ContractValidationError(f"Duplicate lesson id in catalog: {entry.id!r}")
        seen_ids.add(entry.id)
    entries.sort(key=lambda e: (e.book.lower(), e.testNumber, e.partNumber, e.id))

    ts = updated_at or datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    catalog = CatalogIndexModel(schemaVersion=1, updatedAt=ts, lessons=entries)
    return validate_catalog(catalog, contracts_dir=contracts_dir)


def write_lesson_json(
    lesson: LessonModel | dict[str, Any],
    out_path: str | Path,
    contracts_dir: Path | None = None,
) -> Path:
    """Validate a lesson against contracts/lesson.schema.json and write formatted JSON."""
    model = validate_lesson(lesson, contracts_dir=contracts_dir)
    dst = Path(out_path)
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(
        json.dumps(model.to_json_dict(), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return dst


def scan_and_build_catalog(
    lessons_root: str | Path,
    public_root: str | Path | None = None,
    out_path: str | Path | None = None,
    updated_at: str | None = None,
    contracts_dir: Path | None = None,
) -> CatalogIndexModel:
    """Scan lesson JSON files under lessons_root, validate each, and optionally write catalog."""
    root = Path(lessons_root)
    rel_base = Path(public_root) if public_root is not None else root.parent.parent
    if not root.is_dir():
        raise FileNotFoundError(f"Lessons directory not found: {root}")

    resolved_out = Path(out_path).resolve() if out_path is not None else None
    collected: list[tuple[LessonModel, str]] = []

    for json_file in sorted(root.rglob("*.json")):
        if json_file.name == "catalog.json":
            continue
        if resolved_out is not None and json_file.resolve() == resolved_out:
            continue
        raw = json.loads(json_file.read_text(encoding="utf-8"))
        lesson = validate_lesson(raw, contracts_dir=contracts_dir)
        try:
            data_path = json_file.relative_to(rel_base).as_posix()
        except ValueError:
            data_path = json_file.relative_to(root).as_posix()
        collected.append((lesson, data_path))

    catalog = build_catalog_index(
        collected,
        updated_at=updated_at,
        contracts_dir=contracts_dir,
    )

    if out_path is not None:
        dst = Path(out_path)
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_text(
            json.dumps(catalog.to_json_dict(), ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
    return catalog
