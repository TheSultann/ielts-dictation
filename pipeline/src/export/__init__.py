"""Lesson JSON assembly, contract validation, catalog building, and optional media upload."""

from export.catalog import (
    build_catalog_entry,
    build_catalog_index,
    default_lesson_slug,
    scan_and_build_catalog,
    write_lesson_json,
)
from export.models import (
    AnswerItemModel,
    CatalogCountsModel,
    CatalogIndexModel,
    CatalogLessonEntryModel,
    DictationSegmentModel,
    DistractorInfoModel,
    LessonModel,
    SpellingItemModel,
    WordLimitModel,
    WordTokenModel,
)
from export.upload import DEFAULT_HF_DATASET_REPO, UploadError, upload_to_hf_dataset, upload_to_r2
from export.validate import (
    ContractValidationError,
    find_repo_root,
    validate_catalog,
    validate_lesson,
)

__all__ = [
    "DEFAULT_HF_DATASET_REPO",
    "AnswerItemModel",
    "CatalogCountsModel",
    "CatalogIndexModel",
    "CatalogLessonEntryModel",
    "ContractValidationError",
    "DictationSegmentModel",
    "DistractorInfoModel",
    "LessonModel",
    "SpellingItemModel",
    "UploadError",
    "WordLimitModel",
    "WordTokenModel",
    "build_catalog_entry",
    "build_catalog_index",
    "default_lesson_slug",
    "find_repo_root",
    "scan_and_build_catalog",
    "upload_to_hf_dataset",
    "upload_to_r2",
    "validate_catalog",
    "validate_lesson",
    "write_lesson_json",
]
