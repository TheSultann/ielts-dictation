import type { DictationSegment, WordToken } from "@/lib/types";
import { diffChars, levenshteinDistance } from "./diff";
import {
  canonicalizeWord,
  extractCurrencySymbol,
  getContractionExpansions,
  hasForbiddenBrackets,
  normalizeBaseText,
  stripCurrencyPrefix,
  stripThousandsCommas,
  tokenizeDictationWords,
} from "./normalize";
import type {
  DictationGradeResult,
  DictationTokenFeedback,
  GraderOptions,
} from "./types";

export interface NormalizedRefToken {
  displayText: string;
  primaryWords: string[];
  /**
   * Acceptable word sequences for this single WordToken (excluding primaryWords).
   * Includes token.alternates[], contraction expansions, and hyphen splits.
   */
  alternateSequences: string[][];
}

interface AlignmentStep {
  cost: number;
  refStep: number;
  userStep: number;
  kind: "exact" | "alternate" | "substituted" | "missing" | "extra";
}

function wordsMatchFlexibly(
  targetWord: string,
  userWord: string,
  strictSpelling: boolean
): boolean {
  const normTarget = stripThousandsCommas(canonicalizeWord(targetWord, strictSpelling));
  const normUser = stripThousandsCommas(canonicalizeWord(userWord, strictSpelling));
  if (normTarget.length === 0 || normUser.length === 0) {
    return false;
  }
  if (normTarget === normUser) {
    return true;
  }

  const targetCurrency = extractCurrencySymbol(normTarget);
  const userCurrency = extractCurrencySymbol(normUser);
  if (
    targetCurrency === null ||
    userCurrency === null ||
    targetCurrency === userCurrency
  ) {
    const bareTarget = stripCurrencyPrefix(normTarget);
    const bareUser = stripCurrencyPrefix(normUser);
    return bareTarget.length > 0 && bareTarget === bareUser;
  }

  return false;
}

export function wordsSequenceMatches(
  targetSeq: readonly string[],
  userWords: readonly string[],
  startIndex: number,
  strictSpelling: boolean
): boolean {
  if (targetSeq.length === 0 || startIndex + targetSeq.length > userWords.length) {
    return false;
  }
  for (let offset = 0; offset < targetSeq.length; offset += 1) {
    const targetWord = targetSeq[offset];
    const userWord = userWords[startIndex + offset];
    if (targetWord === undefined || userWord === undefined) {
      return false;
    }
    if (!wordsMatchFlexibly(targetWord, userWord, strictSpelling)) {
      return false;
    }
  }
  return true;
}

export function buildRefTokens(segment: DictationSegment): NormalizedRefToken[] {
  const sourceTokens: readonly WordToken[] =
    segment.tokens.length > 0
      ? segment.tokens
      : tokenizeDictationWords(segment.displayText).map((word) => ({
          text: word,
          start: segment.start,
          end: segment.end,
        }));

  return sourceTokens.map((token) => {
    const primaryWords = tokenizeDictationWords(token.text);
    const alternateSequences: string[][] = [];

    for (const alt of token.alternates ?? []) {
      const words = tokenizeDictationWords(alt);
      if (words.length > 0) {
        alternateSequences.push(words);
      }
    }

    if (primaryWords.length === 1) {
      const single = primaryWords[0];
      if (single !== undefined) {
        for (const exp of getContractionExpansions(single)) {
          alternateSequences.push([...exp]);
        }
        if (single.includes("-")) {
          const splitHyphen = single.split("-").filter((part) => part.length > 0);
          if (splitHyphen.length > 1) {
            alternateSequences.push(splitHyphen);
          }
        }
      }
    }

    return {
      displayText: token.text,
      primaryWords: primaryWords.length > 0 ? primaryWords : [normalizeBaseText(token.text)],
      alternateSequences,
    };
  });
}

export function matchesTwoRefTokensAsContraction(
  firstRef: NormalizedRefToken,
  secondRef: NormalizedRefToken,
  userWord: string,
  strictSpelling: boolean
): boolean {
  if (firstRef.primaryWords.length !== 1 || secondRef.primaryWords.length !== 1) {
    return false;
  }
  const w1 = firstRef.primaryWords[0];
  const w2 = secondRef.primaryWords[0];
  if (w1 === undefined || w2 === undefined) {
    return false;
  }
  const expansions = getContractionExpansions(userWord);
  for (const exp of expansions) {
    if (
      exp.length === 2 &&
      exp[0] !== undefined &&
      exp[1] !== undefined &&
      canonicalizeWord(exp[0], strictSpelling) === canonicalizeWord(w1, strictSpelling) &&
      canonicalizeWord(exp[1], strictSpelling) === canonicalizeWord(w2, strictSpelling)
    ) {
      return true;
    }
  }
  return false;
}

function getStep(matrix: (AlignmentStep | undefined)[][], r: number, u: number): AlignmentStep {
  const row = matrix[r];
  const cell = row?.[u];
  if (cell !== undefined) {
    return cell;
  }
  return {
    cost: Number.POSITIVE_INFINITY,
    refStep: 0,
    userStep: 0,
    kind: "missing",
  };
}

function setStep(
  matrix: (AlignmentStep | undefined)[][],
  r: number,
  u: number,
  step: AlignmentStep
): void {
  const row = matrix[r];
  if (row !== undefined) {
    row[u] = step;
  }
}

export function gradeDictation(
  segment: DictationSegment,
  userInput: string,
  options: GraderOptions = {}
): DictationGradeResult {
  const strictSpelling = options.strictSpelling ?? false;
  const normalizedUserInput = normalizeBaseText(userInput);
  const refTokens = buildRefTokens(segment);

  if (normalizedUserInput.length === 0) {
    return {
      mode: "dictation",
      isCorrect: false,
      errorCode: "EMPTY_INPUT",
      feedbackMessage: "Type what you hear before checking.",
      accuracyPct: 0,
      matchedCount: 0,
      totalExpectedCount: refTokens.length,
      tokens: refTokens.map((rt) => ({
        status: "missing",
        expected: rt.displayText,
      })),
      expectedText: segment.displayText,
      normalizedUserInput,
    };
  }

  if (!hasForbiddenBrackets(segment.displayText) && hasForbiddenBrackets(userInput)) {
    return {
      mode: "dictation",
      isCorrect: false,
      errorCode: "BRACKETS_FORBIDDEN",
      feedbackMessage:
        "Brackets '(' or ')' are not allowed in IELTS answers. Write one exact form.",
      accuracyPct: 0,
      matchedCount: 0,
      totalExpectedCount: refTokens.length,
      tokens: refTokens.map((rt) => ({
        status: "missing",
        expected: rt.displayText,
      })),
      expectedText: segment.displayText,
      normalizedUserInput,
    };
  }

  const userWords = tokenizeDictationWords(userInput);
  if (userWords.length === 0) {
    return {
      mode: "dictation",
      isCorrect: false,
      errorCode: "EMPTY_INPUT",
      feedbackMessage: "Type what you hear before checking.",
      accuracyPct: 0,
      matchedCount: 0,
      totalExpectedCount: refTokens.length,
      tokens: refTokens.map((rt) => ({
        status: "missing",
        expected: rt.displayText,
      })),
      expectedText: segment.displayText,
      normalizedUserInput,
    };
  }

  const R = refTokens.length;
  const U = userWords.length;

  const dp: (AlignmentStep | undefined)[][] = Array.from({ length: R + 1 }, () =>
    Array.from({ length: U + 1 }, () => undefined)
  );
  setStep(dp, R, U, { cost: 0, refStep: 0, userStep: 0, kind: "exact" });

  for (let r = R; r >= 0; r -= 1) {
    for (let u = U; u >= 0; u -= 1) {
      if (r === R && u === U) {
        continue;
      }

      let best: AlignmentStep = {
        cost: Number.POSITIVE_INFINITY,
        refStep: 0,
        userStep: 0,
        kind: "missing",
      };

      const consider = (candidate: AlignmentStep): void => {
        if (candidate.cost < best.cost) {
          best = candidate;
        }
      };

      const refToken = r < R ? refTokens[r] : undefined;
      const nextRefToken = r + 1 < R ? refTokens[r + 1] : undefined;
      const userWord = u < U ? userWords[u] : undefined;

      if (refToken !== undefined) {
        // 1. Primary sequence match (1 refToken -> primaryWords.length userWords)
        if (wordsSequenceMatches(refToken.primaryWords, userWords, u, strictSpelling)) {
          const next = getStep(dp, r + 1, u + refToken.primaryWords.length);
          consider({
            cost: next.cost,
            refStep: 1,
            userStep: refToken.primaryWords.length,
            kind: "exact",
          });
        }

        // 2. Alternate sequence match (e.g. "170" <-> "one hundred seventy", "I'm" <-> "I am")
        for (const altSeq of refToken.alternateSequences) {
          if (wordsSequenceMatches(altSeq, userWords, u, strictSpelling)) {
            const next = getStep(dp, r + 1, u + altSeq.length);
            consider({
              cost: next.cost,
              refStep: 1,
              userStep: altSeq.length,
              kind: "alternate",
            });
          }
        }

        // 3. Two ref tokens compressed into one user contraction (e.g. "I" + "am" <-> "I'm")
        if (
          nextRefToken !== undefined &&
          userWord !== undefined &&
          matchesTwoRefTokensAsContraction(refToken, nextRefToken, userWord, strictSpelling)
        ) {
          const next = getStep(dp, r + 2, u + 1);
          consider({
            cost: next.cost,
            refStep: 2,
            userStep: 1,
            kind: "alternate",
          });
        }

        // 4. Substitution (1 refToken <-> 1 userWord)
        if (userWord !== undefined) {
          const expectedJoined = refToken.primaryWords.join(" ");
          const dist = levenshteinDistance(expectedJoined, userWord);
          const maxLen = Math.max(expectedJoined.length, userWord.length, 1);
          const penalty = 1.1 + (dist / maxLen) * 0.4;
          const next = getStep(dp, r + 1, u + 1);
          consider({
            cost: next.cost + penalty,
            refStep: 1,
            userStep: 1,
            kind: "substituted",
          });
        }

        // 5. Missing refToken
        {
          const next = getStep(dp, r + 1, u);
          consider({
            cost: next.cost + 1,
            refStep: 1,
            userStep: 0,
            kind: "missing",
          });
        }
      }

      // 6. Extra userWord
      if (userWord !== undefined) {
        const next = getStep(dp, r, u + 1);
        consider({
          cost: next.cost + 1,
          refStep: 0,
          userStep: 1,
          kind: "extra",
        });
      }

      setStep(dp, r, u, best);
    }
  }

  const tokenFeedback: DictationTokenFeedback[] = [];
  let r = 0;
  let u = 0;
  let matchedCount = 0;
  let extraCount = 0;
  let substitutedCount = 0;

  while (r < R || u < U) {
    const step = getStep(dp, r, u);
    if (step.refStep === 0 && step.userStep === 0) {
      break;
    }

    const refChunk = refTokens.slice(r, r + step.refStep);
    const userChunk = userWords.slice(u, u + step.userStep);
    const expectedJoined = refChunk.map((rt) => rt.displayText).join(" ");
    const actualJoined = userChunk.join(" ");

    if (step.kind === "exact" || step.kind === "alternate") {
      matchedCount += step.refStep;
      tokenFeedback.push({
        status: "correct",
        expected: expectedJoined,
        actual: actualJoined,
        matchedAlternate: step.kind === "alternate",
      });
    } else if (step.kind === "substituted") {
      substitutedCount += 1;
      const expectedForDiff = refChunk
        .map((rt) => rt.primaryWords.join(" "))
        .join(" ");
      tokenFeedback.push({
        status: "substituted",
        expected: expectedJoined,
        actual: actualJoined,
        charDiff: diffChars(expectedForDiff, actualJoined),
      });
    } else if (step.kind === "missing") {
      tokenFeedback.push({
        status: "missing",
        expected: expectedJoined,
      });
    } else {
      extraCount += step.userStep;
      tokenFeedback.push({
        status: "extra",
        actual: actualJoined,
      });
    }

    r += step.refStep;
    u += step.userStep;
  }

  const totalExpectedCount = R;
  const isCorrect =
    matchedCount === totalExpectedCount && substitutedCount === 0 && extraCount === 0;
  const denominator = totalExpectedCount + extraCount;
  const accuracyPct =
    denominator === 0 ? 100 : Math.round((matchedCount / denominator) * 100);

  return {
    mode: "dictation",
    isCorrect,
    accuracyPct,
    matchedCount,
    totalExpectedCount,
    tokens: tokenFeedback,
    expectedText: segment.displayText,
    normalizedUserInput,
  };
}
