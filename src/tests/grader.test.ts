import { describe, expect, it } from "vitest";
import {
  checkWordLimit,
  countIeltsWords,
  diffChars,
  getAnswerHint,
  getDictationHint,
  gradeAnswerOnly,
  gradeDictation,
  gradeSpelling,
} from "@/engine/grader";
import type { AnswerItem, DictationSegment, SpellingItem } from "@/lib/types";

const sampleSegment: DictationSegment = {
  index: 1,
  speaker: "A",
  isInstruction: false,
  start: 18.42,
  end: 21.85,
  displayText: "Altogether the park covers 170 acres.",
  tokens: [
    { text: "Altogether", start: 18.5, end: 19.05 },
    { text: "the", start: 19.06, end: 19.2 },
    { text: "park", start: 19.21, end: 19.5 },
    { text: "covers", start: 19.51, end: 19.89 },
    {
      text: "170",
      start: 19.9,
      end: 20.55,
      alternates: ["one hundred seventy", "one hundred and seventy"],
    },
    { text: "acres.", start: 20.56, end: 21.1 },
  ],
};

describe("IELTS normalization and word limits", () => {
  it("counts hyphenated words as 1 word and numbers/prices as 1 number", () => {
    expect(countIeltsWords("part-time")).toEqual({
      wordCount: 1,
      numberCount: 0,
      totalCount: 1,
    });
    expect(countIeltsWords("£4.95")).toEqual({
      wordCount: 0,
      numberCount: 1,
      totalCount: 1,
    });
    expect(countIeltsWords("14 May")).toEqual({
      wordCount: 1,
      numberCount: 1,
      totalCount: 2,
    });
    expect(countIeltsWords("1,200")).toEqual({
      wordCount: 0,
      numberCount: 1,
      totalCount: 1,
    });
    expect(countIeltsWords("£ 4.95")).toEqual({
      wordCount: 0,
      numberCount: 1,
      totalCount: 1,
    });
    expect(countIeltsWords("1990s")).toEqual({
      wordCount: 0,
      numberCount: 1,
      totalCount: 1,
    });
    expect(countIeltsWords("50kg")).toEqual({
      wordCount: 0,
      numberCount: 1,
      totalCount: 1,
    });
  });

  it("enforces ONE WORD ONLY vs ONE WORD AND/OR A NUMBER", () => {
    const oneWordOnly = { maxWords: 1, allowNumber: false, label: "ONE WORD ONLY" };
    expect(checkWordLimit("", oneWordOnly)).toMatchObject({
      valid: false,
      violation: "EMPTY_INPUT",
    });
    expect(checkWordLimit("...", oneWordOnly)).toMatchObject({
      valid: false,
      violation: "EMPTY_INPUT",
    });
    expect(checkWordLimit("part-time", oneWordOnly).valid).toBe(true);
    expect(checkWordLimit("170", oneWordOnly)).toMatchObject({
      valid: false,
      violation: "NUMBERS_NOT_ALLOWED",
    });
    expect(checkWordLimit("50kg", oneWordOnly)).toMatchObject({
      valid: false,
      violation: "NUMBERS_NOT_ALLOWED",
    });
    expect(checkWordLimit("green park", oneWordOnly)).toMatchObject({
      valid: false,
      violation: "WORD_LIMIT_EXCEEDED",
    });

    const oneWordAndOrNumber = {
      maxWords: 1,
      allowNumber: true,
      label: "ONE WORD AND/OR A NUMBER",
    };
    expect(checkWordLimit("14 May", oneWordAndOrNumber).valid).toBe(true);
    expect(checkWordLimit("4.95", oneWordAndOrNumber).valid).toBe(true);
    expect(checkWordLimit("14 15", oneWordAndOrNumber)).toMatchObject({
      valid: false,
      violation: "TOO_MANY_NUMBERS",
    });
  });
});

describe("gradeDictation", () => {
  it("accepts exact matches ignoring punctuation, case, and smart quotes", () => {
    const res = gradeDictation(
      sampleSegment,
      "  altogether the park covers 170 acres  "
    );
    expect(res.isCorrect).toBe(true);
    expect(res.accuracyPct).toBe(100);
    expect(res.matchedCount).toBe(6);
  });

  it("accepts multi-word token alternates such as number-to-words", () => {
    const res = gradeDictation(
      sampleSegment,
      "Altogether the park covers one hundred and seventy acres"
    );
    expect(res.isCorrect).toBe(true);
    expect(res.accuracyPct).toBe(100);
    expect(res.tokens.some((t) => t.matchedAlternate)).toBe(true);
  });

  it("handles contractions in both directions", () => {
    const segWithContraction: DictationSegment = {
      index: 2,
      speaker: "B",
      isInstruction: false,
      start: 22,
      end: 25,
      displayText: "I'm sure it is ready.",
      tokens: [
        { text: "I'm", start: 22.1, end: 22.4 },
        { text: "sure", start: 22.5, end: 22.8 },
        { text: "it", start: 22.9, end: 23.1 },
        { text: "is", start: 23.2, end: 23.4 },
        { text: "ready.", start: 23.5, end: 24.0 },
      ],
    };

    const res = gradeDictation(segWithContraction, "I am sure it’s ready");
    expect(res.isCorrect).toBe(true);
    expect(res.accuracyPct).toBe(100);

    const cannotSeg: DictationSegment = {
      index: 3,
      speaker: "A",
      isInstruction: false,
      start: 26,
      end: 28,
      displayText: "We cannot wait.",
      tokens: [
        { text: "We", start: 26.1, end: 26.3 },
        { text: "cannot", start: 26.4, end: 26.9 },
        { text: "wait.", start: 27.0, end: 27.4 },
      ],
    };
    expect(gradeDictation(cannotSeg, "We can't wait").isCorrect).toBe(true);
  });

  it("rejects mismatched currency symbols in dictation and punctuation-only input", () => {
    const priceSeg: DictationSegment = {
      index: 4,
      speaker: "A",
      isInstruction: false,
      start: 1,
      end: 3,
      displayText: "Tickets cost £4.95.",
      tokens: [
        { text: "Tickets", start: 1.0, end: 1.4 },
        { text: "cost", start: 1.5, end: 1.8 },
        { text: "£4.95.", start: 1.9, end: 2.5 },
      ],
    };
    expect(gradeDictation(priceSeg, "Tickets cost 4.95").isCorrect).toBe(true);
    expect(gradeDictation(priceSeg, "Tickets cost $4.95").isCorrect).toBe(false);
    expect(gradeDictation(priceSeg, "...").errorCode).toBe("EMPTY_INPUT");
  });

  it("respects British/American spelling unless strictSpelling is enabled", () => {
    const seg: DictationSegment = {
      index: 3,
      speaker: "A",
      isInstruction: false,
      start: 1,
      end: 3,
      displayText: "The colour centre.",
      tokens: [
        { text: "The", start: 1.1, end: 1.3 },
        { text: "colour", start: 1.4, end: 1.8 },
        { text: "centre.", start: 1.9, end: 2.3 },
      ],
    };

    expect(gradeDictation(seg, "The color center").isCorrect).toBe(true);
    const strictRes = gradeDictation(seg, "The color center", {
      strictSpelling: true,
    });
    expect(strictRes.isCorrect).toBe(false);
    expect(strictRes.matchedCount).toBe(1);
  });

  it("rejects brackets in user input and reports substitutions/missing/extra words", () => {
    const bracketRes = gradeDictation(
      sampleSegment,
      "Altogether the park(s) covers 170 acres"
    );
    expect(bracketRes.isCorrect).toBe(false);
    expect(bracketRes.errorCode).toBe("BRACKETS_FORBIDDEN");

    const typoRes = gradeDictation(
      sampleSegment,
      "Altogether the pork covers 170 extra"
    );
    expect(typoRes.isCorrect).toBe(false);
    expect(typoRes.tokens.some((t) => t.status === "substituted")).toBe(true);
    const sub = typoRes.tokens.find((t) => t.status === "substituted");
    expect(sub?.charDiff?.length).toBeGreaterThan(0);
  });
});

describe("gradeSpelling", () => {
  it("grades surnames with diacritics/apostrophes and rejects brackets", () => {
    const surname: SpellingItem = {
      id: "sp-1",
      kind: "name",
      start: 44.1,
      end: 49.3,
      prompt: "Surname",
      answer: "O'Connor",
      acceptedAnswers: ["O'Connor"],
    };

    expect(gradeSpelling(surname, "o’connor").isCorrect).toBe(true);
    expect(gradeSpelling(surname, "O'Connor(s)").errorCode).toBe(
      "BRACKETS_FORBIDDEN"
    );

    const typo = gradeSpelling(surname, "O'Conor");
    expect(typo.isCorrect).toBe(false);
    expect(typo.mistakeType).toBe("spelling");
    expect(typo.charDiff.some((s) => s.type === "removed")).toBe(true);
  });

  it("normalizes postcodes, phone numbers, prices, and times by kind", () => {
    const postcode: SpellingItem = {
      id: "sp-2",
      kind: "postcode",
      start: 10,
      end: 13,
      prompt: "Postcode",
      answer: "SW1A 1AA",
      acceptedAnswers: ["SW1A 1AA"],
    };
    expect(gradeSpelling(postcode, "sw1a1aa").isCorrect).toBe(true);

    const phone: SpellingItem = {
      id: "sp-3",
      kind: "phone",
      start: 15,
      end: 20,
      prompt: "Phone",
      answer: "07741 290184",
      acceptedAnswers: ["07741 290184"],
    };
    expect(gradeSpelling(phone, "07741-290184").isCorrect).toBe(true);
    expect(gradeSpelling(phone, "07741290184").isCorrect).toBe(true);

    const price: SpellingItem = {
      id: "sp-4",
      kind: "price",
      start: 22,
      end: 24,
      prompt: "Ticket price",
      answer: "£4.95",
      acceptedAnswers: ["£4.95"],
    };
    expect(gradeSpelling(price, "4.95").isCorrect).toBe(true);
    expect(gradeSpelling(price, "£ 4.95").isCorrect).toBe(true);
    expect(gradeSpelling(price, "$4.95").isCorrect).toBe(false);

    const time: SpellingItem = {
      id: "sp-5",
      kind: "time",
      start: 25,
      end: 27,
      prompt: "Opening time",
      answer: "9:30",
      acceptedAnswers: ["9:30"],
    };
    expect(gradeSpelling(time, "09.30").isCorrect).toBe(true);

    const timeWithPeriod: SpellingItem = {
      id: "sp-6",
      kind: "time",
      start: 28,
      end: 30,
      prompt: "Departure time",
      answer: "9:30 am",
      acceptedAnswers: ["9:30 am"],
    };
    expect(gradeSpelling(timeWithPeriod, "9:30am").isCorrect).toBe(true);
    expect(gradeSpelling(timeWithPeriod, "09.30 a.m.").isCorrect).toBe(true);
  });
});

describe("gradeAnswerOnly and distractor detection", () => {
  const completionItem: AnswerItem = {
    questionNumber: 1,
    questionType: "note_completion",
    wordLimit: {
      maxWords: 1,
      allowNumber: true,
      label: "ONE WORD AND/OR A NUMBER",
    },
    promptWithBlank: "Cost per child: £____",
    windowStart: 82.0,
    windowEnd: 98.5,
    acceptedAnswers: ["4.95"],
    distractor: {
      trapText: "5.50",
      trapTime: 86.4,
      answerTime: 93.2,
      pattern: "self_correction",
    },
  };

  it("rejects brackets immediately before matching", () => {
    const res = gradeAnswerOnly(completionItem, "4.95(0)");
    expect(res.isCorrect).toBe(false);
    expect(res.errorCode).toBe("BRACKETS_FORBIDDEN");
  });

  it("enforces word limit and detects distractor traps", () => {
    const limitErr = gradeAnswerOnly(completionItem, "five pounds fifty");
    expect(limitErr.isCorrect).toBe(false);
    expect(limitErr.errorCode).toBe("WORD_LIMIT_EXCEEDED");
    expect(limitErr.mistakeType).toBe("word_limit");

    const trap = gradeAnswerOnly(completionItem, "£5.50");
    expect(trap.isCorrect).toBe(false);
    expect(trap.isDistractorTrap).toBe(true);
    expect(trap.mistakeType).toBe("distractor");
    expect(trap.distractor?.trapTime).toBe(86.4);
    expect(trap.feedbackMessage).toContain("01:26");

    const ok = gradeAnswerOnly(completionItem, "4.95");
    expect(ok.isCorrect).toBe(true);
    expect(ok.isDistractorTrap).toBe(false);
  });

  it("grades multiple_choice and catches MCQ distractors", () => {
    const mcqItem: AnswerItem = {
      questionNumber: 12,
      questionType: "multiple_choice",
      promptWithBlank: "Which room is closed?",
      options: ["A. Main Hall", "B. Museum", "C. Cafe"],
      windowStart: 120,
      windowEnd: 145,
      acceptedAnswers: ["B"],
      distractor: {
        trapText: "A",
        trapTime: 126,
        answerTime: 138,
        pattern: "cross_speaker_correction",
      },
    };

    expect(gradeAnswerOnly(mcqItem, "B. Museum").isCorrect).toBe(true);
    expect(gradeAnswerOnly(mcqItem, "Museum").isCorrect).toBe(true);
    const trap = gradeAnswerOnly(mcqItem, "A. Main Hall");
    expect(trap.isCorrect).toBe(false);
    expect(trap.isDistractorTrap).toBe(true);
    expect(trap.mistakeType).toBe("distractor");

    const articleOptionMcq: AnswerItem = {
      questionNumber: 13,
      questionType: "multiple_choice",
      promptWithBlank: "Preferred pet?",
      options: ["A. A cat", "B. A dog"],
      windowStart: 150,
      windowEnd: 165,
      acceptedAnswers: ["B"],
      distractor: {
        trapText: "A",
        trapTime: 154,
        answerTime: 160,
        pattern: "self_correction",
      },
    };
    const bodyMatch = gradeAnswerOnly(articleOptionMcq, "A dog");
    expect(bodyMatch.isCorrect).toBe(true);
    expect(bodyMatch.isDistractorTrap).toBe(false);
  });
});

describe("diffChars and hints", () => {
  it("computes minimal character diff spans", () => {
    const spans = diffChars("colour", "colr");
    expect(spans).toEqual([
      { type: "equal", text: "col" },
      { type: "removed", text: "ou" },
      { type: "equal", text: "r" },
    ]);
  });

  it("provides incremental word and letter hints", () => {
    const hint1 = getDictationHint(sampleSegment, "Altogether");
    expect(hint1).toEqual({
      hasHint: true,
      nextUnit: "the",
      suggestedInput: "Altogether the",
      isComplete: false,
    });

    const charHint = getAnswerHint(["Caulfield"], "Cau", "char");
    expect(charHint).toEqual({
      hasHint: true,
      nextUnit: "l",
      suggestedInput: "Caul",
      isComplete: false,
    });

    const contractionSeg: DictationSegment = {
      index: 5,
      speaker: "B",
      isInstruction: false,
      start: 22,
      end: 25,
      displayText: "I'm sure it is ready.",
      tokens: [
        { text: "I'm", start: 22.1, end: 22.4 },
        { text: "sure", start: 22.5, end: 22.8 },
        { text: "it", start: 22.9, end: 23.1 },
        { text: "is", start: 23.2, end: 23.4 },
        { text: "ready.", start: 23.5, end: 24.0 },
      ],
    };
    expect(getDictationHint(contractionSeg, "I am sure")).toEqual({
      hasHint: true,
      nextUnit: "it",
      suggestedInput: "I am sure it",
      isComplete: false,
    });

    expect(
      getDictationHint(sampleSegment, "Altogether the park covers one hundred and seventy")
    ).toEqual({
      hasHint: true,
      nextUnit: "acres.",
      suggestedInput: "Altogether the park covers one hundred and seventy acres.",
      isComplete: true,
    });

    expect(getAnswerHint(["O'Connor"], "O’Con", "char")).toEqual({
      hasHint: true,
      nextUnit: "n",
      suggestedInput: "O'Conn",
      isComplete: false,
    });
    expect(getAnswerHint(["four", "4"], "f", "char")).toEqual({
      hasHint: true,
      nextUnit: "o",
      suggestedInput: "fo",
      isComplete: false,
    });
  });
});
