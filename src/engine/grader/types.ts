import type { DistractorInfo, MistakeType } from "@/lib/types";

export interface GraderOptions {
  /**
   * When true, disables automatic British/American spelling equivalence (e.g. colour <-> color).
   * Matches `UserProfileRow.strict_spelling`. Defaults to false.
   */
  strictSpelling?: boolean;
}

export type GraderErrorCode =
  | "EMPTY_INPUT"
  | "BRACKETS_FORBIDDEN"
  | "WORD_LIMIT_EXCEEDED"
  | "NUMBERS_NOT_ALLOWED"
  | "TOO_MANY_NUMBERS";

export interface WordTokenCounts {
  wordCount: number;
  numberCount: number;
  totalCount: number;
}

export interface WordLimitCheckResult extends WordTokenCounts {
  valid: boolean;
  violation?: Exclude<GraderErrorCode, "BRACKETS_FORBIDDEN">;
  message?: string;
}

export interface CharDiffSpan {
  type: "equal" | "added" | "removed";
  text: string;
}

export interface DictationTokenFeedback {
  status: "correct" | "substituted" | "missing" | "extra";
  expected?: string;
  actual?: string;
  matchedAlternate?: boolean;
  charDiff?: CharDiffSpan[];
}

export interface DictationGradeResult {
  mode: "dictation";
  isCorrect: boolean;
  errorCode?: GraderErrorCode;
  feedbackMessage?: string;
  accuracyPct: number;
  matchedCount: number;
  totalExpectedCount: number;
  tokens: DictationTokenFeedback[];
  expectedText: string;
  normalizedUserInput: string;
}

export interface SpellingGradeResult {
  mode: "spelling";
  isCorrect: boolean;
  errorCode?: GraderErrorCode;
  feedbackMessage?: string;
  expectedAnswer: string;
  matchedAnswer?: string;
  mistakeType?: MistakeType;
  charDiff: CharDiffSpan[];
}

export interface AnswerOnlyGradeResult {
  mode: "answer_only" | "distractor";
  isCorrect: boolean;
  errorCode?: GraderErrorCode;
  feedbackMessage?: string;
  expectedAnswer: string;
  matchedAnswer?: string;
  wordLimitCheck?: WordLimitCheckResult;
  isDistractorTrap: boolean;
  distractor?: DistractorInfo;
  mistakeType?: MistakeType;
  charDiff: CharDiffSpan[];
}

export interface HintResult {
  hasHint: boolean;
  nextUnit: string;
  suggestedInput: string;
  isComplete: boolean;
}
