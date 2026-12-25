import type { DictationSegment } from "@/lib/types";
import {
  buildRefTokens,
  matchesTwoRefTokensAsContraction,
  wordsSequenceMatches,
} from "./dictation";
import { findClosestAnswer } from "./diff";
import {
  normalizeBaseText,
  stripDiacritics,
  stripEdgePunctuation,
  tokenizeDictationWords,
  unifyTypographicChars,
} from "./normalize";
import type { GraderOptions, HintResult } from "./types";

const STANDALONE_PUNCTUATION_RE = /^[.,!?;:"'-]+$/;

function extractDisplayWordsPreservingCase(input: string): string[] {
  const trimmed = unifyTypographicChars(input).replace(/\s+/g, " ").trim();
  if (!trimmed) {
    return [];
  }
  const result: string[] = [];
  for (const raw of trimmed.split(" ")) {
    const cleaned = stripEdgePunctuation(raw);
    if (cleaned.length > 0 && !STANDALONE_PUNCTUATION_RE.test(cleaned)) {
      result.push(raw);
    }
  }
  return result;
}

/**
 * Reveals the next missing or incorrect word for Classic Dictation (`Ctrl+H`).
 */
export function getDictationHint(
  segment: DictationSegment,
  currentInput: string,
  options: GraderOptions = {}
): HintResult {
  const strictSpelling = options.strictSpelling ?? false;
  const refTokens = buildRefTokens(segment);

  if (refTokens.length === 0) {
    return {
      hasHint: false,
      nextUnit: "",
      suggestedInput: currentInput,
      isComplete: true,
    };
  }

  const userWords = tokenizeDictationWords(currentInput);
  const displayUserWords = extractDisplayWordsPreservingCase(currentInput);

  let r = 0;
  let u = 0;

  while (r < refTokens.length && u < userWords.length) {
    const refToken = refTokens[r];
    if (refToken === undefined) {
      break;
    }

    if (wordsSequenceMatches(refToken.primaryWords, userWords, u, strictSpelling)) {
      r += 1;
      u += refToken.primaryWords.length;
      continue;
    }

    const sortedAlts = [...refToken.alternateSequences].sort(
      (a, b) => b.length - a.length
    );
    const matchedAlt = sortedAlts.find((altSeq) =>
      wordsSequenceMatches(altSeq, userWords, u, strictSpelling)
    );
    if (matchedAlt !== undefined) {
      r += 1;
      u += matchedAlt.length;
      continue;
    }

    const nextRefToken = r + 1 < refTokens.length ? refTokens[r + 1] : undefined;
    const userWord = userWords[u];
    if (
      nextRefToken !== undefined &&
      userWord !== undefined &&
      matchesTwoRefTokensAsContraction(refToken, nextRefToken, userWord, strictSpelling)
    ) {
      r += 2;
      u += 1;
      continue;
    }

    break;
  }

  if (r >= refTokens.length) {
    return {
      hasHint: false,
      nextUnit: "",
      suggestedInput:
        displayUserWords.length > 0
          ? displayUserWords.slice(0, u).join(" ")
          : segment.displayText,
      isComplete: true,
    };
  }

  const nextToken = refTokens[r];
  const nextWord = nextToken?.displayText ?? "";
  const prefix = displayUserWords.slice(0, u);
  const suggestedParts = nextWord.length > 0 ? [...prefix, nextWord] : prefix;

  return {
    hasHint: true,
    nextUnit: nextWord,
    suggestedInput: suggestedParts.join(" "),
    isComplete: r + 1 >= refTokens.length,
  };
}

function normalizeHintChar(ch: string): string {
  return stripDiacritics(unifyTypographicChars(ch)).toLowerCase();
}

/**
 * Reveals the next character (or word) for Spelling & Answer-Only modes (`Ctrl+H`).
 */
export function getAnswerHint(
  acceptedAnswers: readonly string[],
  currentInput: string,
  unit: "char" | "word" = "char"
): HintResult {
  if (acceptedAnswers.length === 0) {
    return {
      hasHint: false,
      nextUnit: "",
      suggestedInput: currentInput,
      isComplete: true,
    };
  }

  const trimmedCurrent = currentInput.trim();
  const normCurrent = normalizeBaseText(trimmedCurrent);
  const prefixCandidates =
    normCurrent.length > 0
      ? acceptedAnswers.filter((ans) =>
          normalizeBaseText(ans).startsWith(normCurrent)
        )
      : [];
  const candidatePool =
    prefixCandidates.length > 0 ? prefixCandidates : acceptedAnswers;
  const target = findClosestAnswer(currentInput, candidatePool);

  if (unit === "word") {
    const targetWords = target.trim().split(/\s+/);
    const userWords = trimmedCurrent.length > 0 ? trimmedCurrent.split(/\s+/) : [];
    let prefix = 0;
    while (prefix < targetWords.length && prefix < userWords.length) {
      const tw = targetWords[prefix];
      const uw = userWords[prefix];
      if (tw === undefined || uw === undefined) {
        break;
      }
      if (normalizeBaseText(tw) === normalizeBaseText(uw)) {
        prefix += 1;
      } else {
        break;
      }
    }
    if (prefix >= targetWords.length) {
      return {
        hasHint: false,
        nextUnit: "",
        suggestedInput: target,
        isComplete: true,
      };
    }
    const nextWord = targetWords[prefix] ?? "";
    const suggested = targetWords.slice(0, prefix + 1).join(" ");
    return {
      hasHint: true,
      nextUnit: nextWord,
      suggestedInput: suggested,
      isComplete: prefix + 1 >= targetWords.length,
    };
  }

  const targetChars = Array.from(target);
  const userChars = Array.from(trimmedCurrent);
  let prefixLen = 0;
  while (prefixLen < targetChars.length && prefixLen < userChars.length) {
    const tc = targetChars[prefixLen];
    const uc = userChars[prefixLen];
    if (tc === undefined || uc === undefined) {
      break;
    }
    if (normalizeHintChar(tc) === normalizeHintChar(uc)) {
      prefixLen += 1;
    } else {
      break;
    }
  }

  if (prefixLen >= targetChars.length) {
    return {
      hasHint: false,
      nextUnit: "",
      suggestedInput: target,
      isComplete: true,
    };
  }

  const nextChar = targetChars[prefixLen] ?? "";
  const suggested = targetChars.slice(0, prefixLen + 1).join("");
  return {
    hasHint: true,
    nextUnit: nextChar,
    suggestedInput: suggested,
    isComplete: prefixLen + 1 >= targetChars.length,
  };
}
