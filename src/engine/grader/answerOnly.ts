import type { AnswerItem, MistakeType } from "@/lib/types";
import { diffChars, findClosestAnswer } from "./diff";
import {
  answersMatchFlexibly,
  checkWordLimit,
  hasForbiddenBrackets,
  isIeltsNumberToken,
  normalizeBaseText,
  stripEdgePunctuation,
} from "./normalize";
import type { AnswerOnlyGradeResult, GraderOptions } from "./types";

export interface AnswerOnlyGraderOptions extends GraderOptions {
  mode?: "answer_only" | "distractor";
}

function isChoiceQuestion(item: AnswerItem): boolean {
  return item.questionType === "multiple_choice" || item.questionType === "matching";
}

function extractOptionKey(value: string, allowLooseSpace: boolean): string | null {
  const normalized = normalizeBaseText(value);
  const pattern = allowLooseSpace
    ? /^([a-z0-9]{1,3})(?:[.):\s]|$)/
    : /^([a-z0-9]{1,3})(?:[.):](?:\s|$)|$)/;
  const match = pattern.exec(normalized);
  return match?.[1] ?? null;
}

function parseOptionEntry(option: string): { key: string | null; body: string } {
  const trimmed = option.trim();
  const strictMatch = /^([a-z0-9]{1,3})[.):]\s+(.+)$/i.exec(trimmed);
  if (strictMatch?.[1] !== undefined && strictMatch[2] !== undefined) {
    return { key: normalizeBaseText(strictMatch[1]), body: strictMatch[2] };
  }
  const spaceMatch = /^([a-z0-9]{1,3})\s+(.+)$/i.exec(trimmed);
  if (spaceMatch?.[1] !== undefined && spaceMatch[2] !== undefined) {
    return { key: normalizeBaseText(spaceMatch[1]), body: spaceMatch[2] };
  }
  return { key: null, body: trimmed };
}

function matchesChoiceAnswer(
  item: AnswerItem,
  userInput: string,
  target: string,
  strictSpelling: boolean
): boolean {
  if (answersMatchFlexibly(userInput, target, strictSpelling)) {
    return true;
  }

  const targetKey = extractOptionKey(target, true);

  if (item.options !== undefined && item.options.length > 0) {
    const matchedOption = item.options.find((opt) => {
      if (answersMatchFlexibly(userInput, opt, strictSpelling)) {
        return true;
      }
      const parsed = parseOptionEntry(opt);
      return answersMatchFlexibly(userInput, parsed.body, strictSpelling);
    });

    if (matchedOption !== undefined) {
      if (answersMatchFlexibly(matchedOption, target, strictSpelling)) {
        return true;
      }
      const parsed = parseOptionEntry(matchedOption);
      if (answersMatchFlexibly(parsed.body, target, strictSpelling)) {
        return true;
      }
      return parsed.key !== null && targetKey !== null && parsed.key === targetKey;
    }
  }

  const userKey = extractOptionKey(userInput, false);
  if (userKey !== null && targetKey !== null && userKey === targetKey) {
    const normUser = normalizeBaseText(userInput);
    const normTarget = normalizeBaseText(target);
    if (
      normUser === userKey ||
      normTarget === targetKey ||
      (item.options !== undefined && item.options.length > 0)
    ) {
      return true;
    }
  }

  return false;
}

function inferMistakeType(acceptedAnswers: readonly string[]): MistakeType {
  const first = acceptedAnswers[0] ?? "";
  const cleaned = stripEdgePunctuation(normalizeBaseText(first));
  if (cleaned.length > 0 && isIeltsNumberToken(cleaned)) {
    return "number";
  }
  return "spelling";
}

function formatSeconds(sec: number): string {
  const whole = Math.max(0, Math.floor(sec));
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function gradeAnswerOnly(
  item: AnswerItem,
  userInput: string,
  options: AnswerOnlyGraderOptions = {}
): AnswerOnlyGradeResult {
  const strictSpelling = options.strictSpelling ?? false;
  const mode = options.mode ?? (item.distractor ? "distractor" : "answer_only");
  const primaryExpected = item.acceptedAnswers[0] ?? "";
  const trimmed = normalizeBaseText(userInput);

  if (trimmed.length === 0) {
    return {
      mode,
      isCorrect: false,
      errorCode: "EMPTY_INPUT",
      feedbackMessage: "Enter your answer before checking.",
      expectedAnswer: primaryExpected,
      isDistractorTrap: false,
      charDiff: diffChars(primaryExpected, ""),
    };
  }

  if (hasForbiddenBrackets(userInput)) {
    return {
      mode,
      isCorrect: false,
      errorCode: "BRACKETS_FORBIDDEN",
      feedbackMessage:
        "Brackets '(' or ')' are not allowed in IELTS answers. Choose one exact form.",
      expectedAnswer: primaryExpected,
      isDistractorTrap: false,
      mistakeType: "spelling",
      charDiff: diffChars(primaryExpected, userInput.trim()),
    };
  }

  if (isChoiceQuestion(item)) {
    const matched = item.acceptedAnswers.find((ans) =>
      matchesChoiceAnswer(item, userInput, ans, strictSpelling)
    );
    if (matched !== undefined) {
      return {
        mode,
        isCorrect: true,
        expectedAnswer: primaryExpected,
        matchedAnswer: matched,
        isDistractorTrap: false,
        charDiff: [{ type: "equal", text: matched }],
      };
    }

    const isTrap =
      item.distractor !== undefined &&
      matchesChoiceAnswer(item, userInput, item.distractor.trapText, strictSpelling);

    return {
      mode,
      isCorrect: false,
      expectedAnswer: primaryExpected,
      isDistractorTrap: isTrap,
      distractor: isTrap ? item.distractor : undefined,
      mistakeType: isTrap ? "distractor" : "spelling",
      feedbackMessage:
        isTrap && item.distractor !== undefined
          ? item.distractor.explanation ??
            `Distractor trap: mentioned at ${formatSeconds(item.distractor.trapTime)}, corrected at ${formatSeconds(item.distractor.answerTime)}.`
          : undefined,
      charDiff: diffChars(primaryExpected, userInput.trim()),
    };
  }

  const matchedDirect = item.acceptedAnswers.find((ans) =>
    answersMatchFlexibly(userInput, ans, strictSpelling)
  );

  const wordLimitCheck =
    item.wordLimit !== undefined ? checkWordLimit(userInput, item.wordLimit) : undefined;

  if (wordLimitCheck !== undefined && !wordLimitCheck.valid) {
    // Allow pre-validated multi-group numbers (e.g. spaced phone numbers) only if explicitly listed in acceptedAnswers
    // and the only complaint was TOO_MANY_NUMBERS.
    const bypassTooManyNumbers =
      wordLimitCheck.violation === "TOO_MANY_NUMBERS" && matchedDirect !== undefined;

    if (!bypassTooManyNumbers) {
      return {
        mode,
        isCorrect: false,
        errorCode: wordLimitCheck.violation,
        feedbackMessage: wordLimitCheck.message,
        expectedAnswer: primaryExpected,
        wordLimitCheck,
        isDistractorTrap: false,
        mistakeType: "word_limit",
        charDiff: diffChars(primaryExpected, userInput.trim()),
      };
    }
  }

  if (matchedDirect !== undefined) {
    return {
      mode,
      isCorrect: true,
      expectedAnswer: primaryExpected,
      matchedAnswer: matchedDirect,
      wordLimitCheck,
      isDistractorTrap: false,
      charDiff: [{ type: "equal", text: matchedDirect }],
    };
  }

  const isTrap =
    item.distractor !== undefined &&
    answersMatchFlexibly(userInput, item.distractor.trapText, strictSpelling);

  const closest = findClosestAnswer(userInput, item.acceptedAnswers);

  return {
    mode,
    isCorrect: false,
    expectedAnswer: primaryExpected,
    wordLimitCheck,
    isDistractorTrap: isTrap,
    distractor: isTrap ? item.distractor : undefined,
    mistakeType: isTrap ? "distractor" : inferMistakeType(item.acceptedAnswers),
    feedbackMessage:
      isTrap && item.distractor !== undefined
        ? item.distractor.explanation ??
          `Distractor trap: mentioned at ${formatSeconds(item.distractor.trapTime)}, corrected at ${formatSeconds(item.distractor.answerTime)}.`
        : undefined,
    charDiff: diffChars(closest, userInput.trim()),
  };
}
