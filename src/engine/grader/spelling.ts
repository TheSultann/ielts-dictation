import type { SpellingItem, SpellingKind } from "@/lib/types";
import { diffChars, findClosestAnswer } from "./diff";
import {
  answersMatchFlexibly,
  canonicalizePhrase,
  hasForbiddenBrackets,
  normalizeBaseText,
  stripThousandsCommas,
} from "./normalize";
import type { GraderOptions, SpellingGradeResult } from "./types";

function normalizeTimeExpression(value: string): string {
  return value
    .replace(/\b(\d{1,2})\.(\d{2})\b/g, "$1:$2")
    .replace(/\b0(\d:\d{2})\b/g, "$1")
    .replace(/\ba\.?\s*m\.?\b/gi, "am")
    .replace(/\bp\.?\s*m\.?\b/gi, "pm")
    .replace(/(\d)\s+(am|pm)\b/gi, "$1$2");
}

function normalizeBySpellingKind(
  value: string,
  kind: SpellingKind,
  strictSpelling: boolean
): string {
  const base = canonicalizePhrase(value, strictSpelling);
  switch (kind) {
    case "postcode":
    case "code":
      return base.replace(/\s+/g, "");
    case "phone":
      return base.replace(/[\s.-]+/g, "");
    case "time":
      return normalizeTimeExpression(base);
    case "price":
    case "number":
      return stripThousandsCommas(base);
    case "date":
    case "name":
      return base;
  }
}

function matchesSpellingCandidate(
  userInput: string,
  candidate: string,
  kind: SpellingKind,
  strictSpelling: boolean
): boolean {
  if (answersMatchFlexibly(userInput, candidate, strictSpelling)) {
    return true;
  }

  const normUser = normalizeBySpellingKind(userInput, kind, strictSpelling);
  const normCandidate = normalizeBySpellingKind(candidate, kind, strictSpelling);
  if (normUser.length > 0 && normUser === normCandidate) {
    return true;
  }

  return false;
}

export function gradeSpelling(
  item: SpellingItem,
  userInput: string,
  options: GraderOptions = {}
): SpellingGradeResult {
  const strictSpelling = options.strictSpelling ?? false;
  const trimmed = normalizeBaseText(userInput);
  const candidates = Array.from(new Set([item.answer, ...item.acceptedAnswers]));

  if (trimmed.length === 0) {
    return {
      mode: "spelling",
      isCorrect: false,
      errorCode: "EMPTY_INPUT",
      feedbackMessage: "Enter your answer before checking.",
      expectedAnswer: item.answer,
      charDiff: diffChars(item.answer, ""),
    };
  }

  if (hasForbiddenBrackets(userInput)) {
    return {
      mode: "spelling",
      isCorrect: false,
      errorCode: "BRACKETS_FORBIDDEN",
      feedbackMessage:
        "Brackets '(' or ')' are not allowed in IELTS answers. Write one exact option.",
      expectedAnswer: item.answer,
      mistakeType: "spelling",
      charDiff: diffChars(item.answer, userInput.trim()),
    };
  }

  const matched = candidates.find((candidate) =>
    matchesSpellingCandidate(userInput, candidate, item.kind, strictSpelling)
  );

  if (matched !== undefined) {
    return {
      mode: "spelling",
      isCorrect: true,
      expectedAnswer: item.answer,
      matchedAnswer: matched,
      charDiff: [{ type: "equal", text: matched }],
    };
  }

  const closest = findClosestAnswer(userInput, candidates);
  const isNumericKind =
    item.kind === "phone" ||
    item.kind === "price" ||
    item.kind === "time" ||
    item.kind === "date" ||
    item.kind === "number";

  return {
    mode: "spelling",
    isCorrect: false,
    expectedAnswer: item.answer,
    mistakeType: isNumericKind ? "number" : "spelling",
    charDiff: diffChars(closest, userInput.trim()),
  };
}
