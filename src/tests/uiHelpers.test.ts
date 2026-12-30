import { describe, expect, it } from "vitest";
import {
  clampIndex,
  extractOptionChoiceValue,
  findInitialItemIndex,
  getAnswerItemKey,
  getCompositeItemKey,
  getDictationItemKey,
  getSpellingItemKey,
  groupSessionCompletions,
  isChoiceQuestion,
  mapDictationMistakeType,
  parseLessonModeParam,
  parseOptionChoiceDisplay,
  shouldRecordMistake,
  type SessionAttemptRecord,
} from "@/components/dictation/uiHelpers";
import {
  computeScrubTargetTime,
  downsamplePeaks,
  formatTime,
} from "@/components/player/formatTime";
import type { DictationGradeResult } from "@/engine/grader";
import type { AnswerItem, DictationSegment, SpellingItem } from "@/lib/types";

describe("canonical itemKey and composite key helpers", () => {
  it("builds canonical item keys for dictation, spelling, and answer items", () => {
    const segment: DictationSegment = {
      index: 12,
      speaker: "A",
      isInstruction: false,
      start: 10,
      end: 14,
      displayText: "Welcome to Winsham Farm.",
      tokens: [{ text: "Welcome", start: 10.1, end: 10.6 }],
    };
    const spellingItem: SpellingItem = {
      id: "sp-1",
      kind: "name",
      start: 20,
      end: 25,
      prompt: "Road name",
      answer: "Cotehele",
      acceptedAnswers: ["Cotehele"],
    };
    const answerItem: AnswerItem = {
      questionNumber: 9,
      questionType: "note_completion",
      promptWithBlank: "Address: ____ Rd",
      windowStart: 422.5,
      windowEnd: 434.0,
      acceptedAnswers: ["COTEHELE"],
    };

    expect(getDictationItemKey(segment)).toBe("12");
    expect(getSpellingItemKey(spellingItem)).toBe("sp-1");
    expect(getAnswerItemKey(answerItem)).toBe("9");
  });

  it("produces distinct composite keys when two lessons reuse the same item id", () => {
    const keyP1 = getCompositeItemKey("practice-t1-p1", "spelling", "sp-1");
    const keyP3 = getCompositeItemKey("practice-t1-p3", "spelling", "sp-1");
    const keyDictation = getCompositeItemKey("practice-t1-p1", "dictation", "sp-1");

    expect(keyP1).toBe("practice-t1-p1::spelling::sp-1");
    expect(keyP3).toBe("practice-t1-p3::spelling::sp-1");
    expect(keyP1).not.toBe(keyP3);
    expect(keyP1).not.toBe(keyDictation);
  });
});

describe("mistake recording guard and dictation mistake mapping", () => {
  it("skips recording mistakes for EMPTY_INPUT and BRACKETS_FORBIDDEN", () => {
    expect(shouldRecordMistake("EMPTY_INPUT")).toBe(false);
    expect(shouldRecordMistake("BRACKETS_FORBIDDEN")).toBe(false);

    expect(shouldRecordMistake("WORD_LIMIT_EXCEEDED")).toBe(true);
    expect(shouldRecordMistake("NUMBERS_NOT_ALLOWED")).toBe(true);
    expect(shouldRecordMistake("TOO_MANY_NUMBERS")).toBe(true);
    expect(shouldRecordMistake(undefined)).toBe(true);
  });

  it("maps dictation failures to grammar when no token is substituted, else spelling", () => {
    const baseResult: Omit<DictationGradeResult, "tokens"> = {
      mode: "dictation",
      isCorrect: false,
      accuracyPct: 75,
      matchedCount: 3,
      totalExpectedCount: 4,
      expectedText: "It is out of use.",
      normalizedUserInput: "it is out use",
    };

    expect(
      mapDictationMistakeType({
        ...baseResult,
        tokens: [
          { status: "correct", expected: "It", actual: "it" },
          { status: "missing", expected: "of" },
          { status: "extra", actual: "now" },
        ],
      })
    ).toBe("grammar");

    expect(
      mapDictationMistakeType({
        ...baseResult,
        tokens: [
          { status: "correct", expected: "It", actual: "it" },
          { status: "substituted", expected: "use", actual: "yuse" },
        ],
      })
    ).toBe("spelling");
  });
});

describe("choice question detection and option parsing", () => {
  it("identifies multiple_choice and matching questions with non-empty options", () => {
    const mcItem: AnswerItem = {
      questionNumber: 1,
      questionType: "multiple_choice",
      promptWithBlank: "Capacity ____",
      options: ["A 18 people.", "B 20 people.", "C 38 people."],
      windowStart: 80,
      windowEnd: 95,
      acceptedAnswers: ["C"],
    };
    const matchingItem: AnswerItem = {
      ...mcItem,
      questionType: "matching",
    };
    const emptyOptionsMc: AnswerItem = {
      ...mcItem,
      options: [],
    };
    const completionItem: AnswerItem = {
      ...mcItem,
      questionType: "note_completion",
    };

    expect(isChoiceQuestion(mcItem)).toBe(true);
    expect(isChoiceQuestion(matchingItem)).toBe(true);
    expect(isChoiceQuestion(emptyOptionsMc)).toBe(false);
    expect(isChoiceQuestion(completionItem)).toBe(false);
  });

  it("parses option choice badges, labels, and values cleanly", () => {
    expect(parseOptionChoiceDisplay("A 18 people.")).toEqual({
      choiceValue: "A",
      badge: "A",
      label: "18 people.",
    });
    expect(parseOptionChoiceDisplay("B. Museum")).toEqual({
      choiceValue: "B",
      badge: "B",
      label: "Museum",
    });
    expect(parseOptionChoiceDisplay("C) Library")).toEqual({
      choiceValue: "C",
      badge: "C",
      label: "Library",
    });
    expect(parseOptionChoiceDisplay("d: Gallery")).toEqual({
      choiceValue: "D",
      badge: "D",
      label: "Gallery",
    });
    expect(parseOptionChoiceDisplay("C")).toEqual({
      choiceValue: "C",
      badge: "C",
      label: "C",
    });
    expect(parseOptionChoiceDisplay("Full option text")).toEqual({
      choiceValue: "Full option text",
      badge: null,
      label: "Full option text",
    });
    expect(parseOptionChoiceDisplay("   ")).toEqual({
      choiceValue: "   ",
      badge: null,
      label: "   ",
    });

    expect(extractOptionChoiceValue("A 18 people.")).toBe("A");
    expect(extractOptionChoiceValue("B. Museum")).toBe("B");
    expect(extractOptionChoiceValue("C")).toBe("C");
  });
});

describe("parseLessonModeParam", () => {
  it("resolves available modes and falls back to dictation when invalid or disabled", () => {
    expect(parseLessonModeParam("dictation", { spelling: false, distractors: false })).toBe(
      "dictation"
    );
    expect(parseLessonModeParam("answer_only", { spelling: false, distractors: false })).toBe(
      "answer_only"
    );
    expect(parseLessonModeParam("spelling", { spelling: true, distractors: false })).toBe(
      "spelling"
    );
    expect(parseLessonModeParam("spelling", { spelling: false, distractors: true })).toBe(
      "dictation"
    );
    expect(parseLessonModeParam("distractor", { spelling: false, distractors: true })).toBe(
      "distractor"
    );
    expect(parseLessonModeParam("distractor", { spelling: true, distractors: false })).toBe(
      "dictation"
    );
    expect(parseLessonModeParam("unknown", { spelling: true, distractors: true })).toBe(
      "dictation"
    );
    expect(parseLessonModeParam("", { spelling: true, distractors: true })).toBe("dictation");
    expect(parseLessonModeParam(null, { spelling: true, distractors: true })).toBe("dictation");
  });
});

describe("groupSessionCompletions", () => {
  it("groups multi-lesson attempts by lessonId::mode, caps solved items, and averages accuracy", () => {
    const attempts = new Map<string, SessionAttemptRecord>([
      [
        "practice-t1-p1::spelling::sp-11",
        {
          lessonId: "practice-t1-p1",
          mode: "spelling",
          itemKey: "sp-11",
          isCorrect: true,
          accuracyPct: 100,
        },
      ],
      [
        "practice-t1-p1::spelling::spell-sh121lq",
        {
          lessonId: "practice-t1-p1",
          mode: "spelling",
          itemKey: "spell-sh121lq",
          isCorrect: false,
          accuracyPct: 50,
        },
      ],
      [
        "practice-t1-p3::spelling::sp-1",
        {
          lessonId: "practice-t1-p3",
          mode: "spelling",
          itemKey: "sp-1",
          isCorrect: true,
          accuracyPct: 100,
        },
      ],
    ]);

    const completions = groupSessionCompletions(
      attempts,
      {
        "practice-t1-p1::spelling": 13,
        "practice-t1-p3::spelling": 2,
      },
      {
        // Include 1 prior solved item + duplicate sp-11 for p1, and overflow test for p3
        "practice-t1-p1::spelling": new Set(["sp-1", "sp-11"]),
        "practice-t1-p3::spelling": ["sp-1", "sp-2", "sp-3"],
      }
    );

    expect(completions).toHaveLength(2);

    const p1 = completions.find((item) => item.lessonId === "practice-t1-p1");
    expect(p1).toEqual({
      lessonId: "practice-t1-p1",
      mode: "spelling",
      completedItems: 2,
      totalItems: 13,
      accuracyPct: 75,
      attemptedCount: 2,
    });

    const p3 = completions.find((item) => item.lessonId === "practice-t1-p3");
    expect(p3).toEqual({
      lessonId: "practice-t1-p3",
      mode: "spelling",
      completedItems: 2,
      totalItems: 2,
      accuracyPct: 100,
      attemptedCount: 1,
    });
  });

  it("forces 100% completion when forceFullCompletionByLesson is set (skipInstructions)", () => {
    const attempts: Record<string, SessionAttemptRecord> = {
      "practice-t1-p1::dictation::5": {
        lessonId: "practice-t1-p1",
        mode: "dictation",
        itemKey: "5",
        isCorrect: true,
        accuracyPct: 92,
      },
    };

    const completions = groupSessionCompletions(
      attempts,
      new Map([["practice-t1-p1::dictation", 103]]),
      new Map([["practice-t1-p1::dictation", new Set(["5", "6"])]]),
      new Set(["practice-t1-p1::dictation"])
    );

    expect(completions).toEqual([
      {
        lessonId: "practice-t1-p1",
        mode: "dictation",
        completedItems: 103,
        totalItems: 103,
        accuracyPct: 92,
        attemptedCount: 1,
      },
    ]);
  });
});

describe("player time formatting, waveform downsampling, and scrub target math", () => {
  it("formats durations safely as mm:ss", () => {
    expect(formatTime(0)).toBe("00:00");
    expect(formatTime(-12)).toBe("00:00");
    expect(formatTime(Number.NaN)).toBe("00:00");
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe("00:00");
    expect(formatTime(59.9)).toBe("00:59");
    expect(formatTime(65)).toBe("01:05");
    expect(formatTime(453.3)).toBe("07:33");
  });

  it("downsamples peaks into [0, 1] buckets and provides deterministic fallback for empty peaks", () => {
    expect(downsamplePeaks([0.2, 0.8], 0)).toEqual([]);
    expect(downsamplePeaks([0.2, 0.8], Number.NaN)).toEqual([]);

    const fallback = downsamplePeaks([], 12);
    expect(fallback).toHaveLength(12);
    expect(fallback).toEqual(downsamplePeaks([], 12));
    expect(fallback.every((v) => v >= 0 && v <= 1)).toBe(true);

    const nanFallback = downsamplePeaks([Number.NaN, Number.POSITIVE_INFINITY], 6);
    expect(nanFallback).toHaveLength(6);
    expect(nanFallback.every((v) => v >= 0 && v <= 1)).toBe(true);

    expect(downsamplePeaks([0.2, 0.8, 0.1, 0.6], 2)).toEqual([0.8, 0.6]);
    expect(downsamplePeaks([-2, 4, 1, 0], 2)).toEqual([1, 0.25]);
  });

  it("clamps scrub target time within [clipStart, max(clipStart, clipEnd - 0.05)]", () => {
    expect(computeScrubTargetTime(0, 10, 20)).toBe(10);
    expect(computeScrubTargetTime(-0.5, 10, 20)).toBe(10);
    expect(computeScrubTargetTime(Number.NaN, 10, 20)).toBe(10);
    expect(computeScrubTargetTime(1, 10, 20)).toBeCloseTo(19.95, 5);
    expect(computeScrubTargetTime(1.5, 10, 20)).toBeCloseTo(19.95, 5);
    expect(computeScrubTargetTime(0.5, 10, 20.05)).toBeCloseTo(15, 5);
    expect(computeScrubTargetTime(0.8, 10, 10.02)).toBe(10);
  });
});

describe("clampIndex and findInitialItemIndex", () => {
  it("clamps indices safely across edge bounds", () => {
    expect(clampIndex(2, 5)).toBe(2);
    expect(clampIndex(2.9, 5)).toBe(2);
    expect(clampIndex(-4, 5)).toBe(0);
    expect(clampIndex(12, 5)).toBe(4);
    expect(clampIndex(Number.NaN, 5)).toBe(0);
    expect(clampIndex(3, 0)).toBe(0);
  });

  it("finds initial item index by key or falls back safely", () => {
    const items = [{ id: "sp-1" }, { id: "sp-2" }, { id: "sp-3" }];
    const getKey = (item: { id: string }) => item.id;

    expect(findInitialItemIndex([], "sp-1", getKey, 2)).toBe(0);
    expect(findInitialItemIndex(items, " sp-2 ", getKey, 0)).toBe(1);
    expect(findInitialItemIndex(items, "missing", getKey, 2)).toBe(2);
    expect(findInitialItemIndex(items, null, getKey, 99)).toBe(2);
    expect(findInitialItemIndex(items, undefined, getKey, -1)).toBe(0);
  });
});
