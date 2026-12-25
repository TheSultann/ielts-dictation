"""Pydantic v2 models matching contracts/lesson.schema.json and contracts/catalog.schema.json."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

NonEmptyStr = Annotated[str, Field(min_length=1)]
PeakFloat = Annotated[float, Field(ge=0.0, le=1.0)]

CefrLevel = Literal["B1", "B2", "C1", "C2"]
SpellingKind = Literal["name", "postcode", "phone", "date", "time", "price", "code", "number"]
DistractorPattern = Literal[
    "self_correction",
    "cross_speaker_correction",
    "negation",
    "time_shift",
]
QuestionType = Literal[
    "form_completion",
    "note_completion",
    "table_completion",
    "flow_chart_completion",
    "summary_completion",
    "sentence_completion",
    "short_answer",
    "map_label",
    "multiple_choice",
    "matching",
]


class WordTokenModel(BaseModel):
    """Word-level timestamp entry inside a DictationSegment."""

    model_config = ConfigDict(extra="forbid")

    text: NonEmptyStr
    start: float = Field(ge=0.0)
    end: float = Field(gt=0.0)
    alternates: list[NonEmptyStr] = Field(default_factory=list)

    @model_validator(mode="after")
    def _validate_span(self) -> WordTokenModel:
        if self.end <= self.start:
            raise ValueError(f"WordToken end ({self.end}) must be > start ({self.start})")
        return self


class DictationSegmentModel(BaseModel):
    """Single dictation sentence/phrase segment."""

    model_config = ConfigDict(extra="forbid")

    index: int = Field(ge=1)
    speaker: NonEmptyStr
    isInstruction: bool
    start: float = Field(ge=0.0)
    end: float = Field(gt=0.0)
    displayText: NonEmptyStr
    tokens: list[WordTokenModel] = Field(min_length=1)

    @model_validator(mode="after")
    def _validate_span(self) -> DictationSegmentModel:
        if self.end <= self.start:
            raise ValueError(f"Segment end ({self.end}) must be > start ({self.start})")
        return self


class SpellingItemModel(BaseModel):
    """Real IELTS Spelling & Numbers drill item."""

    model_config = ConfigDict(extra="forbid")

    id: NonEmptyStr
    kind: SpellingKind
    start: float = Field(ge=0.0)
    end: float = Field(gt=0.0)
    prompt: NonEmptyStr
    answer: NonEmptyStr
    acceptedAnswers: list[NonEmptyStr] = Field(min_length=1)

    @model_validator(mode="after")
    def _validate_item(self) -> SpellingItemModel:
        if self.end <= self.start:
            raise ValueError(f"SpellingItem end ({self.end}) must be > start ({self.start})")
        for ans in self.acceptedAnswers:
            if "(" in ans or ")" in ans:
                raise ValueError(f"acceptedAnswers must not contain brackets: {ans!r}")
        return self


class DistractorInfoModel(BaseModel):
    """Distractor trap metadata attached to an AnswerItem."""

    model_config = ConfigDict(extra="forbid")

    trapText: NonEmptyStr
    trapTime: float = Field(ge=0.0)
    answerTime: float = Field(ge=0.0)
    pattern: DistractorPattern
    speakerId: str | None = None
    explanation: str | None = None


class WordLimitModel(BaseModel):
    """IELTS word/number limit rubric."""

    model_config = ConfigDict(extra="forbid")

    maxWords: int = Field(ge=1, le=5)
    allowNumber: bool
    label: NonEmptyStr


class AnswerItemModel(BaseModel):
    """Answer-Only and Distractor training question item."""

    model_config = ConfigDict(extra="forbid")

    questionNumber: int = Field(ge=1, le=40)
    questionType: QuestionType
    wordLimit: WordLimitModel | None = None
    promptWithBlank: NonEmptyStr
    options: list[NonEmptyStr] | None = None
    windowStart: float = Field(ge=0.0)
    windowEnd: float = Field(gt=0.0)
    acceptedAnswers: list[NonEmptyStr] = Field(min_length=1)
    distractor: DistractorInfoModel | None = None

    @model_validator(mode="after")
    def _validate_item(self) -> AnswerItemModel:
        if self.windowEnd <= self.windowStart:
            raise ValueError(
                f"AnswerItem windowEnd ({self.windowEnd}) must be > "
                f"windowStart ({self.windowStart})"
            )
        for ans in self.acceptedAnswers:
            if "(" in ans or ")" in ans:
                raise ValueError(f"acceptedAnswers must not contain brackets: {ans!r}")
        return self


class LessonModel(BaseModel):
    """Canonical IELTS Listening Part lesson payload."""

    model_config = ConfigDict(extra="forbid")

    schemaVersion: Literal[1] = 1
    id: str = Field(pattern=r"^[a-z0-9-]+$")
    book: NonEmptyStr
    testNumber: int = Field(ge=1)
    partNumber: int = Field(ge=1, le=4)
    title: NonEmptyStr
    level: CefrLevel
    audioPath: str = Field(pattern=r"\.m4a$")
    durationSec: float = Field(gt=0.0)
    peaks: list[PeakFloat] = Field(min_length=100, max_length=2000)
    segments: list[DictationSegmentModel] = Field(min_length=1)
    spellingItems: list[SpellingItemModel] = Field(default_factory=list)
    answerItems: list[AnswerItemModel] = Field(default_factory=list)

    def to_json_dict(self) -> dict[str, Any]:
        """Serialize cleanly without None fields (schemas forbid null values)."""
        return self.model_dump(mode="json", exclude_none=True)


class CatalogCountsModel(BaseModel):
    """Summary counts per mode for catalog cards."""

    model_config = ConfigDict(extra="forbid")

    segments: int = Field(ge=0)
    spelling: int = Field(ge=0)
    answers: int = Field(ge=0)
    distractors: int = Field(ge=0)


class CatalogLessonEntryModel(BaseModel):
    """Single lesson entry in catalog index."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(pattern=r"^[a-z0-9-]+$")
    slug: NonEmptyStr
    book: NonEmptyStr
    testNumber: int = Field(ge=1)
    partNumber: int = Field(ge=1, le=4)
    title: NonEmptyStr
    level: CefrLevel
    durationSec: float = Field(gt=0.0)
    dataPath: str = Field(pattern=r"\.json$")
    counts: CatalogCountsModel


class CatalogIndexModel(BaseModel):
    """Canonical static catalog index."""

    model_config = ConfigDict(extra="forbid")

    schemaVersion: Literal[1] = 1
    updatedAt: str
    lessons: list[CatalogLessonEntryModel]

    @field_validator("updatedAt")
    @classmethod
    def _validate_iso_datetime(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("updatedAt must not be empty")
        parsed = datetime.fromisoformat(normalized.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=UTC)
        return parsed.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")

    def to_json_dict(self) -> dict[str, Any]:
        """Serialize cleanly for static catalog output."""
        return self.model_dump(mode="json", exclude_none=True)
