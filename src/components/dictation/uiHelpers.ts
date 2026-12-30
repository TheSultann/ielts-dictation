import type {
  DictationGradeResult,
  GraderErrorCode,
} from "@/engine/grader";
import type { RecordLessonCompletionInput } from "@/engine/storage";
import type {
  AnswerItem,
  DictationSegment,
  DistractorPattern,
  MistakeType,
  QuestionType,
  SpellingItem,
  SpellingKind,
  TrainingMode,
} from "@/lib/types";

export const RESUME_STORAGE_KEY = "ielts_dictation_resume_v1";

export interface LessonResumeState {
  currentIndex: number;
  solvedKeys: string[];
}

export interface SessionAttemptRecord {
  lessonId: string;
  mode: TrainingMode;
  itemKey: string;
  isCorrect: boolean;
  accuracyPct: number;
}

export interface GroupedLessonCompletion {
  lessonId: string;
  mode: TrainingMode;
  completedItems: number;
  totalItems: number;
  accuracyPct: number;
  attemptedCount: number;
}

export function getDictationItemKey(segment: DictationSegment): string {
  return String(segment.index);
}

export function getSpellingItemKey(item: SpellingItem): string {
  return item.id;
}

export function getAnswerItemKey(item: AnswerItem): string {
  return String(item.questionNumber);
}

export function getCompositeItemKey(
  lessonId: string,
  mode: TrainingMode,
  itemKey: string
): string {
  return `${lessonId}::${mode}::${itemKey}`;
}

export function shouldRecordMistake(errorCode?: GraderErrorCode): boolean {
  return errorCode !== "EMPTY_INPUT" && errorCode !== "BRACKETS_FORBIDDEN";
}

export function mapDictationMistakeType(
  result: DictationGradeResult
): MistakeType {
  return result.tokens.every((token) => token.status !== "substituted")
    ? "grammar"
    : "spelling";
}

const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  form_completion: "Form completion",
  note_completion: "Note completion",
  table_completion: "Table completion",
  flow_chart_completion: "Flow chart completion",
  summary_completion: "Summary completion",
  sentence_completion: "Sentence completion",
  short_answer: "Short answer",
  map_label: "Map label",
  multiple_choice: "Multiple choice",
  matching: "Matching",
};

export function formatQuestionTypeLabel(type: QuestionType): string {
  return QUESTION_TYPE_LABELS[type] ?? type;
}

const DISTRACTOR_PATTERN_LABELS: Record<DistractorPattern, string> = {
  negation: "Negation",
  self_correction: "Self-correction",
  time_shift: "Time shift",
  cross_speaker_correction: "Cross-speaker correction",
};

export function formatDistractorPatternLabel(
  pattern: DistractorPattern
): string {
  return DISTRACTOR_PATTERN_LABELS[pattern] ?? pattern;
}

const SPELLING_KIND_LABELS: Record<SpellingKind, string> = {
  name: "Name",
  postcode: "Postcode",
  code: "Code",
  number: "Number",
  date: "Date",
  time: "Time",
  price: "Price",
  phone: "Phone",
};

export function formatSpellingKindLabel(kind: SpellingKind): string {
  return SPELLING_KIND_LABELS[kind] ?? kind;
}

export function isChoiceQuestion(item: AnswerItem): boolean {
  return (
    (item.questionType === "multiple_choice" ||
      item.questionType === "matching") &&
    Array.isArray(item.options) &&
    item.options.length > 0
  );
}

export function parseOptionChoiceDisplay(option: string): {
  choiceValue: string;
  badge: string | null;
  label: string;
} {
  const trimmed = option.trim();
  if (!trimmed) {
    return { choiceValue: option, badge: null, label: option };
  }

  const strictMatch = /^([A-Za-z0-9]{1,3})[.):]\s+(.+)$/.exec(trimmed);
  if (strictMatch?.[1] !== undefined && strictMatch[2] !== undefined) {
    return {
      choiceValue: strictMatch[1].toUpperCase(),
      badge: strictMatch[1].toUpperCase(),
      label: strictMatch[2].trim(),
    };
  }

  const spaceMatch = /^([A-Z]|\d{1,2})\s+(.+)$/.exec(trimmed);
  if (spaceMatch?.[1] !== undefined && spaceMatch[2] !== undefined) {
    return {
      choiceValue: spaceMatch[1].toUpperCase(),
      badge: spaceMatch[1].toUpperCase(),
      label: spaceMatch[2].trim(),
    };
  }

  const singleKeyMatch = /^([A-Z]|\d{1,2})$/.exec(trimmed);
  if (singleKeyMatch?.[1] !== undefined) {
    return {
      choiceValue: singleKeyMatch[1].toUpperCase(),
      badge: singleKeyMatch[1].toUpperCase(),
      label: trimmed,
    };
  }

  return {
    choiceValue: option,
    badge: null,
    label: trimmed,
  };
}

export function extractOptionChoiceValue(option: string): string {
  return parseOptionChoiceDisplay(option).choiceValue;
}

function getResumeMapKey(lessonId: string, mode: TrainingMode): string {
  return `${lessonId}::${mode}`;
}

function readAllResumeStates(): Record<string, LessonResumeState> {
  if (typeof window === "undefined") {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(RESUME_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, LessonResumeState> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "object" && value !== null && !Array.isArray(value)) {
        const record = value as Record<string, unknown>;
        const currentIndex =
          typeof record.currentIndex === "number" &&
          Number.isFinite(record.currentIndex) &&
          record.currentIndex >= 0
            ? Math.floor(record.currentIndex)
            : 0;
        const solvedKeys = Array.isArray(record.solvedKeys)
          ? Array.from(
              new Set(
                record.solvedKeys.filter(
                  (item): item is string =>
                    typeof item === "string" && item.length > 0
                )
              )
            )
          : [];
        result[key] = { currentIndex, solvedKeys };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function readResumeState(
  lessonId: string,
  mode: TrainingMode
): LessonResumeState | null {
  if (!lessonId.trim()) {
    return null;
  }
  const all = readAllResumeStates();
  return all[getResumeMapKey(lessonId, mode)] ?? null;
}

export function writeResumeState(
  lessonId: string,
  mode: TrainingMode,
  state: LessonResumeState
): void {
  if (typeof window === "undefined" || !lessonId.trim()) {
    return;
  }
  try {
    const all = readAllResumeStates();
    const safeIndex =
      Number.isFinite(state.currentIndex) && state.currentIndex >= 0
        ? Math.floor(state.currentIndex)
        : 0;
    const safeSolved = Array.from(
      new Set(state.solvedKeys.filter((k) => k.length > 0))
    );
    all[getResumeMapKey(lessonId, mode)] = {
      currentIndex: safeIndex,
      solvedKeys: safeSolved,
    };
    window.localStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Ignore quota or storage restriction errors cleanly.
  }
}

function readLookupNumber(
  source: ReadonlyMap<string, number> | Record<string, number> | undefined,
  key: string
): number | undefined {
  if (!source) {
    return undefined;
  }
  if (source instanceof Map) {
    return source.get(key);
  }
  return (source as Record<string, number | undefined>)[key];
}

function readLookupSet(
  source:
    | ReadonlyMap<string, ReadonlySet<string>>
    | Record<string, readonly string[] | ReadonlySet<string>>
    | undefined,
  key: string
): ReadonlySet<string> | undefined {
  if (!source) {
    return undefined;
  }
  const raw =
    source instanceof Map
      ? source.get(key)
      : (source as Record<string, readonly string[] | ReadonlySet<string> | undefined>)[key];
  if (!raw) {
    return undefined;
  }
  return raw instanceof Set ? raw : new Set(raw);
}

function readLookupBoolean(
  source: ReadonlySet<string> | Record<string, boolean> | undefined,
  key: string
): boolean {
  if (!source) {
    return false;
  }
  if (source instanceof Set) {
    return source.has(key);
  }
  return Boolean((source as Record<string, boolean | undefined>)[key]);
}

export function groupSessionCompletions(
  attemptsByCompositeKey:
    | ReadonlyMap<string, SessionAttemptRecord>
    | Record<string, SessionAttemptRecord>,
  totalItemsByLesson?: ReadonlyMap<string, number> | Record<string, number>,
  solvedKeysByLesson?:
    | ReadonlyMap<string, ReadonlySet<string>>
    | Record<string, readonly string[] | ReadonlySet<string>>,
  forceFullCompletionByLesson?: ReadonlySet<string> | Record<string, boolean>
): GroupedLessonCompletion[] {
  const entries: SessionAttemptRecord[] =
    attemptsByCompositeKey instanceof Map
      ? Array.from(attemptsByCompositeKey.values())
      : Object.values(attemptsByCompositeKey);

  const grouped = new Map<
    string,
    {
      lessonId: string;
      mode: TrainingMode;
      attemptedCount: number;
      accuracySum: number;
      solvedItemKeys: Set<string>;
    }
  >();

  for (const entry of entries) {
    if (!entry.lessonId.trim()) {
      continue;
    }
    const groupKey = getResumeMapKey(entry.lessonId, entry.mode);
    let bucket = grouped.get(groupKey);
    if (!bucket) {
      bucket = {
        lessonId: entry.lessonId,
        mode: entry.mode,
        attemptedCount: 0,
        accuracySum: 0,
        solvedItemKeys: new Set<string>(),
      };
      grouped.set(groupKey, bucket);
    }

    bucket.attemptedCount += 1;
    bucket.accuracySum += Number.isFinite(entry.accuracyPct)
      ? Math.max(0, Math.min(100, entry.accuracyPct))
      : entry.isCorrect
        ? 100
        : 0;
    if (entry.isCorrect) {
      bucket.solvedItemKeys.add(entry.itemKey);
    }
  }

  const completions: GroupedLessonCompletion[] = [];
  for (const [groupKey, bucket] of grouped.entries()) {
    if (bucket.attemptedCount === 0) {
      continue;
    }

    const extraSolved =
      readLookupSet(solvedKeysByLesson, groupKey) ??
      readLookupSet(solvedKeysByLesson, bucket.lessonId);
    if (extraSolved) {
      for (const key of extraSolved) {
        bucket.solvedItemKeys.add(key);
      }
    }

    const totalFromMap =
      readLookupNumber(totalItemsByLesson, groupKey) ??
      readLookupNumber(totalItemsByLesson, bucket.lessonId);
    const solvedCount = bucket.solvedItemKeys.size;
    const totalItems =
      totalFromMap !== undefined && totalFromMap > 0
        ? Math.floor(totalFromMap)
        : Math.max(solvedCount, bucket.attemptedCount);

    const forceFull =
      readLookupBoolean(forceFullCompletionByLesson, groupKey) ||
      readLookupBoolean(forceFullCompletionByLesson, bucket.lessonId);

    const completedItems = forceFull
      ? totalItems
      : Math.min(totalItems, solvedCount);

    completions.push({
      lessonId: bucket.lessonId,
      mode: bucket.mode,
      completedItems,
      totalItems,
      accuracyPct: Math.round(bucket.accuracySum / bucket.attemptedCount),
      attemptedCount: bucket.attemptedCount,
    });
  }

  return completions;
}

export interface GroupedSessionState {
  attempts: Map<string, SessionAttemptRecord>;
  solvedCompositeKeys: Set<string>;
  totalsByLesson: Record<string, number>;
  flushed: boolean;
  startMs: number;
  recordLessonCompletion: (
    input: RecordLessonCompletionInput
  ) => Promise<unknown>;
}

export function flushGroupedSession(session: GroupedSessionState): boolean {
  if (session.flushed || session.attempts.size === 0) {
    return false;
  }
  session.flushed = true;

  const solvedByLesson = new Map<string, Set<string>>();
  for (const compositeKey of session.solvedCompositeKeys) {
    const parts = compositeKey.split("::");
    const lessonId = parts[0];
    const itemKey = parts[2];
    if (lessonId && itemKey) {
      let set = solvedByLesson.get(lessonId);
      if (!set) {
        set = new Set<string>();
        solvedByLesson.set(lessonId, set);
      }
      set.add(itemKey);
    }
  }

  const grouped = groupSessionCompletions(
    session.attempts,
    session.totalsByLesson,
    solvedByLesson
  );

  const elapsedMinutes =
    session.startMs > 0
      ? Math.max(1, Math.round((Date.now() - session.startMs) / 60000))
      : 1;
  const perLessonMinutes = Math.max(
    1,
    Math.round(elapsedMinutes / Math.max(1, grouped.length))
  );

  for (const summary of grouped) {
    void session.recordLessonCompletion({
      lessonId: summary.lessonId,
      mode: summary.mode,
      completedItems: summary.completedItems,
      totalItems: summary.totalItems,
      accuracyPct: summary.accuracyPct,
      minutesPracticed: perLessonMinutes,
    });
  }

  return true;
}

export function parseLessonModeParam(
  raw: string | null,
  availability: { spelling: boolean; distractors: boolean }
): TrainingMode {
  switch (raw) {
    case "dictation":
      return "dictation";
    case "answer_only":
      return "answer_only";
    case "spelling":
      return availability.spelling ? "spelling" : "dictation";
    case "distractor":
      return availability.distractors ? "distractor" : "dictation";
    default:
      return "dictation";
  }
}

export function clampIndex(index: number, length: number): number {
  if (length <= 0 || !Number.isFinite(index)) {
    return 0;
  }
  return Math.max(0, Math.min(length - 1, Math.floor(index)));
}

export function findInitialItemIndex<T>(
  items: readonly T[],
  initialItemKey: string | null | undefined,
  getKey: (item: T) => string,
  fallbackIndex = 0
): number {
  if (items.length === 0) {
    return 0;
  }
  if (initialItemKey && initialItemKey.trim().length > 0) {
    const target = initialItemKey.trim();
    const foundIndex = items.findIndex((item) => getKey(item) === target);
    if (foundIndex >= 0) {
      return foundIndex;
    }
  }
  return clampIndex(fallbackIndex, items.length);
}
