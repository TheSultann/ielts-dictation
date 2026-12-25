export { gradeAnswerOnly } from "./answerOnly";
export type { AnswerOnlyGraderOptions } from "./answerOnly";
export { gradeDictation } from "./dictation";
export { diffChars, findClosestAnswer, levenshteinDistance } from "./diff";
export { getAnswerHint, getDictationHint } from "./hints";
export {
  answersMatchFlexibly,
  canonicalizePhrase,
  canonicalizeWord,
  checkWordLimit,
  countIeltsWords,
  hasForbiddenBrackets,
  normalizeBaseText,
  stripDiacritics,
  tokenizeDictationWords,
  unifyTypographicChars,
} from "./normalize";
export { gradeSpelling } from "./spelling";
export type {
  AnswerOnlyGradeResult,
  CharDiffSpan,
  DictationGradeResult,
  DictationTokenFeedback,
  GraderErrorCode,
  GraderOptions,
  HintResult,
  SpellingGradeResult,
  WordLimitCheckResult,
  WordTokenCounts,
} from "./types";
