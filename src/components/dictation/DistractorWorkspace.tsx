"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Gauge,
  Lightbulb,
  Play,
  RotateCcw,
  Save,
  Split,
} from "lucide-react";
import { AudioPlayerBar } from "@/components/player/AudioPlayerBar";
import { formatTime } from "@/components/player/formatTime";
import {
  useAudioController,
  useAudioSelector,
  type AudioController,
} from "@/components/player/useAudioController";
import type { WaveformMarker } from "@/components/player/WaveformScrubber";
import { useStorage } from "@/components/storage/StorageProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import type { AudioClip } from "@/engine/audio";
import {
  checkWordLimit,
  countIeltsWords,
  getAnswerHint,
  gradeAnswerOnly,
  type AnswerOnlyGradeResult,
} from "@/engine/grader";
import { getAudioUrl } from "@/lib/config";
import type { AggregatedAnswerItem } from "@/lib/lessons";
import { cn } from "@/lib/utils";
import { CharDiffView } from "./DictationDiffView";
import {
  clampIndex,
  findInitialItemIndex,
  flushGroupedSession,
  formatDistractorPatternLabel,
  formatQuestionTypeLabel,
  getAnswerItemKey,
  getCompositeItemKey,
  isChoiceQuestion,
  parseOptionChoiceDisplay,
  readResumeState,
  shouldRecordMistake,
  writeResumeState,
  type GroupedSessionState,
} from "./uiHelpers";

export interface DistractorWorkspaceProps {
  items: readonly AggregatedAnswerItem[];
  initialItemKey?: string | null;
  controller?: AudioController;
  showLessonBadge?: boolean;
  emptyMessage?: string;
  peaksByLesson?: Record<string, readonly number[]>;
  totalItemsByLesson?: Record<string, number>;
}

function PromptWithBlank({
  prompt,
  userValue,
}: {
  prompt: string;
  userValue: string;
}) {
  const parts = prompt.split(/(_{2,})/g);
  return (
    <p className="text-base leading-relaxed font-medium text-foreground">
      {parts.map((part, idx) => {
        if (/^_{2,}$/.test(part)) {
          return (
            <span
              key={idx}
              className="mx-1 inline-flex min-w-16 items-center justify-center rounded-md border border-dashed border-primary/50 bg-accent/60 px-2 py-0.5 text-sm font-semibold text-accent-foreground"
            >
              {userValue.trim() || "____"}
            </span>
          );
        }
        return <Fragment key={idx}>{part}</Fragment>;
      })}
    </p>
  );
}

export function DistractorWorkspace({
  items,
  initialItemKey = null,
  controller,
  showLessonBadge = false,
  emptyMessage = "No distractor items match your current filter.",
  peaksByLesson,
  totalItemsByLesson,
}: DistractorWorkspaceProps) {
  const {
    preferences,
    recordMistake,
    resolveMistake,
    recordLessonCompletion,
  } = useStorage();

  const distractorItems = useMemo(
    () => items.filter((entry) => entry.item.distractor !== undefined),
    [items]
  );

  const firstAudioSrc = distractorItems[0]
    ? getAudioUrl(distractorItems[0].audioPath)
    : null;
  const fallbackController = useAudioController(
    controller ? null : firstAudioSrc,
    { initialRate: 1 }
  );
  const activeController = controller ?? fallbackController;
  const playbackRate = useAudioSelector(
    activeController,
    (s) => s.playbackRate
  );
  const playerDuration = useAudioSelector(activeController, (s) => s.duration);

  const [currentIndex, setCurrentIndex] = useState<number>(() =>
    findInitialItemIndex(
      distractorItems,
      initialItemKey,
      (entry) => getAnswerItemKey(entry.item),
      0
    )
  );
  const [solvedCompositeKeys, setSolvedCompositeKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [userInput, setUserInput] = useState("");
  const [result, setResult] = useState<AnswerOnlyGradeResult | null>(null);
  const [trapRevealed, setTrapRevealed] = useState(false);
  const [hintNotice, setHintNotice] = useState<string | null>(null);
  const [sessionAttemptedCount, setSessionAttemptedCount] = useState(0);
  const [sessionSaved, setSessionSaved] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const radioGroupRef = useRef<HTMLDivElement | null>(null);
  const itemsRef = useRef(distractorItems);
  const sessionRef = useRef<GroupedSessionState>({
    attempts: new Map(),
    solvedCompositeKeys: new Set(),
    totalsByLesson: {},
    flushed: false,
    startMs: 0,
    recordLessonCompletion,
  });

  const computedTotalsByLesson = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const entry of distractorItems) {
      counts[entry.lessonId] = (counts[entry.lessonId] ?? 0) + 1;
    }
    if (totalItemsByLesson) {
      for (const [lessonId, total] of Object.entries(totalItemsByLesson)) {
        counts[lessonId] = Math.max(counts[lessonId] ?? 0, total);
      }
    }
    return counts;
  }, [distractorItems, totalItemsByLesson]);

  useEffect(() => {
    itemsRef.current = distractorItems;
    sessionRef.current.totalsByLesson = computedTotalsByLesson;
    sessionRef.current.recordLessonCompletion = recordLessonCompletion;
  }, [distractorItems, computedTotalsByLesson, recordLessonCompletion]);

  const itemsIdentityKey = useMemo(
    () =>
      distractorItems
        .map((entry) =>
          getCompositeItemKey(
            entry.lessonId,
            "distractor",
            getAnswerItemKey(entry.item)
          )
        )
        .join("|"),
    [distractorItems]
  );

  useEffect(() => {
    const session = sessionRef.current;
    session.startMs = Date.now();
    session.attempts = new Map();
    session.flushed = false;

    const timer = window.setTimeout(() => {
      const currentItems = itemsRef.current;
      const uniqueLessonIds = Array.from(
        new Set(currentItems.map((entry) => entry.lessonId))
      );

      const restoredComposite = new Set<string>();
      for (const lessonId of uniqueLessonIds) {
        const resume = readResumeState(lessonId, "distractor");
        if (resume) {
          for (const rawKey of resume.solvedKeys) {
            restoredComposite.add(
              getCompositeItemKey(lessonId, "distractor", rawKey)
            );
          }
        }
      }

      session.solvedCompositeKeys = restoredComposite;
      setSolvedCompositeKeys(restoredComposite);
      setSessionAttemptedCount(0);
      setSessionSaved(false);
      setUserInput("");
      setResult(null);
      setTrapRevealed(false);
      setHintNotice(null);

      let fallbackIdx = 0;
      if (!initialItemKey && uniqueLessonIds.length === 1 && uniqueLessonIds[0]) {
        const singleResume = readResumeState(uniqueLessonIds[0], "distractor");
        if (singleResume) {
          fallbackIdx = singleResume.currentIndex;
        }
      }

      setCurrentIndex(
        findInitialItemIndex(
          currentItems,
          initialItemKey,
          (entry) => getAnswerItemKey(entry.item),
          fallbackIdx
        )
      );
    }, 0);

    return () => {
      window.clearTimeout(timer);
      flushGroupedSession(session);
    };
  }, [itemsIdentityKey, initialItemKey]);

  useEffect(() => {
    const session = sessionRef.current;
    const handlePageHide = () => {
      flushGroupedSession(session);
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      flushGroupedSession(session);
    };
  }, []);

  const safeIndex = clampIndex(currentIndex, distractorItems.length);
  const activeEntry = distractorItems[safeIndex] ?? null;
  const activeItem = activeEntry?.item ?? null;
  const activeDistractor = activeItem?.distractor ?? null;
  const activeItemKey = activeItem ? getAnswerItemKey(activeItem) : null;
  const activeCompositeKey =
    activeEntry && activeItemKey
      ? getCompositeItemKey(activeEntry.lessonId, "distractor", activeItemKey)
      : null;

  const isChoice = activeItem ? isChoiceQuestion(activeItem) : false;

  const activeClip = useMemo<AudioClip | null>(() => {
    if (!activeEntry || !activeItem || !activeCompositeKey) {
      return null;
    }
    return {
      id: activeCompositeKey,
      start: activeItem.windowStart,
      end: activeItem.windowEnd,
    };
  }, [activeCompositeKey, activeEntry, activeItem]);

  const waveformMarkers = useMemo<WaveformMarker[]>(() => {
    if (!activeDistractor) {
      return [];
    }
    return [
      { time: activeDistractor.trapTime, label: "Trap", variant: "trap" },
      {
        time: activeDistractor.answerTime,
        label: "Answer",
        variant: "answer",
      },
    ];
  }, [activeDistractor]);

  const ensureAudioSource = useCallback(
    (entry: AggregatedAnswerItem | null) => {
      if (!entry) {
        return;
      }
      const targetSrc = getAudioUrl(entry.audioPath);
      if (activeController.getSnapshot().src !== targetSrc) {
        activeController.loadSource(targetSrc);
      }
    },
    [activeController]
  );

  const flushSession = useCallback(() => {
    if (flushGroupedSession(sessionRef.current)) {
      setSessionSaved(true);
    }
  }, []);

  const persistLessonResume = useCallback(
    (
      entry: AggregatedAnswerItem,
      indexInList: number,
      solvedSet: ReadonlySet<string>
    ) => {
      const lessonSolved: string[] = [];
      for (const compositeKey of solvedSet) {
        const prefix = `${entry.lessonId}::distractor::`;
        if (compositeKey.startsWith(prefix)) {
          lessonSolved.push(compositeKey.slice(prefix.length));
        }
      }
      writeResumeState(entry.lessonId, "distractor", {
        currentIndex: indexInList,
        solvedKeys: lessonSolved,
      });
    },
    []
  );

  const navigateToIndex = useCallback(
    (nextIdx: number, autoPlay: boolean) => {
      if (distractorItems.length === 0) {
        return;
      }
      const clamped = clampIndex(nextIdx, distractorItems.length);
      const nextEntry = distractorItems[clamped];
      setCurrentIndex(clamped);
      setUserInput("");
      setResult(null);
      setTrapRevealed(false);
      setHintNotice(null);

      if (nextEntry) {
        persistLessonResume(nextEntry, clamped, sessionRef.current.solvedCompositeKeys);
        ensureAudioSource(nextEntry);
        if (autoPlay) {
          void activeController.playClip({
            id: getCompositeItemKey(
              nextEntry.lessonId,
              "distractor",
              getAnswerItemKey(nextEntry.item)
            ),
            start: nextEntry.item.windowStart,
            end: nextEntry.item.windowEnd,
          });
        }
      }

      window.requestAnimationFrame(() => {
        if (nextEntry && isChoiceQuestion(nextEntry.item)) {
          radioGroupRef.current?.focus();
        } else {
          inputRef.current?.focus();
        }
      });
    },
    [activeController, distractorItems, ensureAudioSource, persistLessonResume]
  );

  const handleHint = useCallback(() => {
    if (!activeItem || isChoiceQuestion(activeItem)) {
      return;
    }
    const hint = getAnswerHint(activeItem.acceptedAnswers, userInput, "word");
    setUserInput(hint.suggestedInput);
    setResult(null);
    setHintNotice(
      hint.hasHint
        ? `Hint revealed: "${hint.nextUnit}"`
        : "Full answer words are already entered."
    );
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, [activeItem, userInput]);

  const handleCheck = useCallback(() => {
    if (!activeEntry || !activeItem || !activeItemKey || !activeCompositeKey) {
      return;
    }
    const graded = gradeAnswerOnly(activeItem, userInput, {
      strictSpelling: preferences.strictSpelling,
      mode: "distractor",
    });
    setResult(graded);
    setHintNotice(null);

    if (!shouldRecordMistake(graded.errorCode)) {
      return;
    }

    const session = sessionRef.current;
    session.attempts.set(activeCompositeKey, {
      lessonId: activeEntry.lessonId,
      mode: "distractor",
      itemKey: activeItemKey,
      isCorrect: graded.isCorrect,
      accuracyPct: graded.isCorrect ? 100 : 0,
    });
    session.flushed = false;
    setSessionSaved(false);
    setSessionAttemptedCount(session.attempts.size);

    if (!graded.isCorrect) {
      void recordMistake({
        lessonId: activeEntry.lessonId,
        mode: "distractor",
        itemKey: activeItemKey,
        expectedAnswer: graded.expectedAnswer,
        lastUserInput: userInput.trim(),
        mistakeType: graded.mistakeType ?? "distractor",
      });
      persistLessonResume(activeEntry, safeIndex, session.solvedCompositeKeys);
      return;
    }

    const nextSolved = new Set(session.solvedCompositeKeys);
    nextSolved.add(activeCompositeKey);
    session.solvedCompositeKeys = nextSolved;
    setSolvedCompositeKeys(nextSolved);
    persistLessonResume(activeEntry, safeIndex, nextSolved);

    void resolveMistake({
      lessonId: activeEntry.lessonId,
      mode: "distractor",
      itemKey: activeItemKey,
      resolved: true,
    });

    const allItemsSolved =
      distractorItems.length > 0 &&
      distractorItems.every((entry) =>
        nextSolved.has(
          getCompositeItemKey(
            entry.lessonId,
            "distractor",
            getAnswerItemKey(entry.item)
          )
        )
      );
    if (allItemsSolved) {
      flushSession();
    }
  }, [
    activeCompositeKey,
    activeEntry,
    activeItem,
    activeItemKey,
    distractorItems,
    flushSession,
    persistLessonResume,
    preferences.strictSpelling,
    recordMistake,
    resolveMistake,
    safeIndex,
    userInput,
  ]);

  const canAdvance = result !== null && (result.isCorrect || trapRevealed);
  const hasNext = safeIndex < distractorItems.length - 1;

  const handleCheckOrNext = useCallback(
    (autoPlayNext: boolean) => {
      if (canAdvance) {
        if (hasNext) {
          navigateToIndex(safeIndex + 1, autoPlayNext);
        } else {
          flushSession();
        }
        return;
      }
      handleCheck();
    },
    [canAdvance, flushSession, handleCheck, hasNext, navigateToIndex, safeIndex]
  );

  const handleInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    setUserInput(e.target.value);
    if (result !== null) {
      setResult(null);
    }
    if (hintNotice !== null) {
      setHintNotice(null);
    }
  };

  const handleSelectOption = (choiceValue: string) => {
    setUserInput(choiceValue);
    if (result !== null) {
      setResult(null);
    }
    if (hintNotice !== null) {
      setHintNotice(null);
    }
  };

  const handleCompletionKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Tab" && e.shiftKey) {
      e.preventDefault();
      activeController.cyclePlaybackRate();
      return;
    }

    if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      if (activeClip) {
        ensureAudioSource(activeEntry);
        void activeController.playClip(activeClip);
      }
      return;
    }

    if (e.ctrlKey && e.code === "Space") {
      e.preventDefault();
      if (activeClip) {
        ensureAudioSource(activeEntry);
        void activeController.playClip(activeClip);
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "h") {
      e.preventDefault();
      handleHint();
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      handleCheckOrNext(true);
    }
  };

  const handleChoiceWorkspaceKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!activeItem || !isChoiceQuestion(activeItem) || !activeItem.options) {
      return;
    }

    // Never hijack plain Tab focus navigation on choice cards
    if (e.key === "Tab" && e.shiftKey) {
      e.preventDefault();
      activeController.cyclePlaybackRate();
      return;
    }

    if (e.ctrlKey && e.code === "Space") {
      e.preventDefault();
      if (activeClip) {
        ensureAudioSource(activeEntry);
        void activeController.playClip(activeClip);
      }
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      handleCheckOrNext(true);
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) {
      return;
    }

    const key = e.key;
    if (/^[1-9]$/.test(key)) {
      const idx = Number(key) - 1;
      const option = activeItem.options[idx];
      if (option !== undefined) {
        e.preventDefault();
        handleSelectOption(parseOptionChoiceDisplay(option).choiceValue);
      }
      return;
    }

    if (/^[a-zA-Z]$/.test(key)) {
      const upper = key.toUpperCase();
      const matched = activeItem.options.find(
        (opt) => parseOptionChoiceDisplay(opt).choiceValue.toUpperCase() === upper
      );
      if (matched !== undefined) {
        e.preventDefault();
        handleSelectOption(parseOptionChoiceDisplay(matched).choiceValue);
      }
    }
  };

  const liveWordCounts = useMemo(
    () => (isChoice ? null : countIeltsWords(userInput)),
    [isChoice, userInput]
  );

  const liveWordLimitCheck = useMemo(() => {
    if (isChoice || !activeItem?.wordLimit || userInput.trim().length === 0) {
      return null;
    }
    return checkWordLimit(userInput, activeItem.wordLimit);
  }, [activeItem, isChoice, userInput]);

  const hasWordLimitWarning =
    result?.isCorrect === true
      ? false
      : (liveWordLimitCheck !== null && !liveWordLimitCheck.valid) ||
        (result?.wordLimitCheck !== undefined && !result.wordLimitCheck.valid);

  const solvedCount = useMemo(
    () =>
      distractorItems.filter((entry) =>
        solvedCompositeKeys.has(
          getCompositeItemKey(
            entry.lessonId,
            "distractor",
            getAnswerItemKey(entry.item)
          )
        )
      ).length,
    [distractorItems, solvedCompositeKeys]
  );

  const progressPct =
    distractorItems.length > 0
      ? Math.round((solvedCount / distractorItems.length) * 100)
      : 0;

  if (!activeEntry || !activeItem || !activeDistractor) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
        {emptyMessage}
      </div>
    );
  }

  const isCurrentSolved =
    activeCompositeKey !== null && solvedCompositeKeys.has(activeCompositeKey);

  const showTimelineCard = result !== null || trapRevealed;

  const primaryAnswer = activeItem.acceptedAnswers[0] ?? "";
  const matchingOptionLabel =
    isChoice && activeItem.options
      ? activeItem.options.find(
          (opt) =>
            parseOptionChoiceDisplay(opt).choiceValue.toUpperCase() ===
            primaryAnswer.trim().toUpperCase()
        )
      : undefined;
  const displayFinalAnswer = matchingOptionLabel ?? primaryAnswer;

  return (
    <div className="flex flex-col gap-4 pb-20 md:pb-4">
      {/* Header & progress */}
      <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold tabular-nums text-foreground">
              Question {activeItem.questionNumber}
            </span>
            <Badge variant="secondary">
              {formatQuestionTypeLabel(activeItem.questionType)}
            </Badge>
            <Badge
              variant="outline"
              className="border-warning/40 bg-warning-bg/60 text-warning-ink"
            >
              {formatDistractorPatternLabel(activeDistractor.pattern)}
            </Badge>
            {showLessonBadge ? (
              <Badge
                variant="outline"
                className="max-w-[240px] truncate text-muted-foreground"
              >
                Part {activeEntry.partNumber} · {activeEntry.lessonTitle}
              </Badge>
            ) : null}
            {isCurrentSolved ? (
              <Badge
                variant="secondary"
                className="gap-1 bg-success-bg text-success-ink"
              >
                <CheckCircle2 className="size-3" />
                Solved
              </Badge>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[13px] tabular-nums text-muted-foreground">
              {safeIndex + 1}/{distractorItems.length} · {solvedCount} solved
            </span>
            {sessionAttemptedCount > 0 ? (
              <Button
                type="button"
                variant={sessionSaved ? "secondary" : "outline"}
                size="xs"
                onClick={flushSession}
                disabled={sessionSaved}
                className="gap-1"
              >
                <Save className="size-3" />
                {sessionSaved ? "Saved" : "Save & Finish"}
              </Button>
            ) : null}
          </div>
        </div>

        <Progress value={progressPct} aria-label="Distractor drill progress" />
      </div>

      {/* Audio Player Bar with Trap/Answer markers when duration known */}
      <AudioPlayerBar
        controller={activeController}
        clip={activeClip}
        peaks={peaksByLesson?.[activeEntry.lessonId]}
        durationSec={playerDuration > 0 ? playerDuration : undefined}
        markers={playerDuration > 0 ? waveformMarkers : undefined}
        onEnsureSource={() => ensureAudioSource(activeEntry)}
        onPrev={() => navigateToIndex(safeIndex - 1, false)}
        onNext={() => navigateToIndex(safeIndex + 1, false)}
        canPrev={safeIndex > 0}
        canNext={hasNext}
      />

      {/* Question Card */}
      <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        {activeItem.wordLimit ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge
              variant="outline"
              className={cn(
                "h-auto whitespace-normal py-1 text-xs font-semibold",
                hasWordLimitWarning
                  ? "border-warning/50 bg-warning-bg text-warning-ink"
                  : "border-primary/30 bg-accent/60 text-accent-foreground"
              )}
            >
              {activeItem.wordLimit.label}
            </Badge>

            {liveWordCounts !== null ? (
              <span
                className={cn(
                  "rounded-full border px-2.5 py-0.5 text-[13px] font-medium tabular-nums",
                  hasWordLimitWarning
                    ? "border-warning/40 bg-warning-bg text-warning-ink"
                    : "border-border bg-secondary text-muted-foreground"
                )}
              >
                {liveWordCounts.wordCount}{" "}
                {liveWordCounts.wordCount === 1 ? "word" : "words"}
                {liveWordCounts.numberCount > 0
                  ? `, ${liveWordCounts.numberCount} ${
                      liveWordCounts.numberCount === 1 ? "number" : "numbers"
                    }`
                  : ""}
              </span>
            ) : null}
          </div>
        ) : null}

        <PromptWithBlank
          prompt={activeItem.promptWithBlank}
          userValue={userInput}
        />

        {isChoice && activeItem.options ? (
          <div className="flex flex-col gap-2">
            <div
              ref={radioGroupRef}
              role="radiogroup"
              tabIndex={0}
              aria-label={`Question ${activeItem.questionNumber} options`}
              onKeyDown={handleChoiceWorkspaceKeyDown}
              className="flex flex-col gap-2 outline-none"
            >
              {activeItem.options.map((option) => {
                const parsed = parseOptionChoiceDisplay(option);
                const selected =
                  userInput.trim().toUpperCase() ===
                  parsed.choiceValue.toUpperCase();
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => handleSelectOption(parsed.choiceValue)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-lg border px-3.5 py-2.5 text-left text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
                      selected
                        ? "border-primary bg-accent/70 text-accent-foreground"
                        : "border-border bg-background text-foreground hover:bg-secondary/60"
                    )}
                  >
                    {parsed.badge ? (
                      <span
                        className={cn(
                          "flex size-6 shrink-0 items-center justify-center rounded-md text-[13px] font-bold",
                          selected
                            ? "bg-primary text-primary-foreground"
                            : "bg-secondary text-muted-foreground"
                        )}
                      >
                        {parsed.badge}
                      </span>
                    ) : null}
                    <span className="flex-1">{parsed.label}</span>
                  </button>
                );
              })}
            </div>
            <span className="hidden text-[13px] text-muted-foreground md:inline">
              A/B/C or 1/2/3: Select · Ctrl+Space: Replay · Shift+Tab: Speed · Enter: Check
            </span>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <Input
              ref={inputRef}
              type="text"
              value={userInput}
              onChange={handleInputChange}
              onKeyDown={handleCompletionKeyDown}
              placeholder="Listen past the trap and type the final answer..."
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-invalid={
                result?.errorCode === "BRACKETS_FORBIDDEN" || hasWordLimitWarning
              }
              className="h-11 text-base sm:text-sm"
            />
            <span className="hidden text-[13px] text-muted-foreground md:inline">
              Tab / Ctrl+Space: Replay · Shift+Tab: Speed · Ctrl+H: Word Hint · Enter: Check
            </span>
          </div>
        )}

        {hintNotice ? (
          <div className="flex items-center gap-2 rounded-lg border border-primary/20 bg-accent/60 px-3 py-2 text-xs text-accent-foreground">
            <Lightbulb className="size-3.5 shrink-0 text-primary" />
            <span>{hintNotice}</span>
          </div>
        ) : null}

        {result !== null && result.errorCode !== undefined ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning-bg/80 px-3 py-2 text-xs font-medium text-warning-ink"
          >
            <AlertCircle className="size-4 shrink-0 text-warning" />
            <span>{result.feedbackMessage}</span>
          </div>
        ) : null}

        {result !== null &&
        shouldRecordMistake(result.errorCode) &&
        result.errorCode === undefined ? (
          <div
            className={cn(
              "flex flex-col gap-2 rounded-lg border p-3 text-sm",
              result.isCorrect
                ? "border-success/30 bg-success-bg/50"
                : "border-error/30 bg-error-bg/40"
            )}
          >
            <div className="flex items-center gap-2 text-xs font-semibold">
              {result.isCorrect ? (
                <span className="inline-flex items-center gap-1.5 text-success">
                  <CheckCircle2 className="size-4" />
                  Correct — you avoided the distractor!
                </span>
              ) : result.isDistractorTrap ? (
                <span className="inline-flex items-center gap-1.5 text-warning-ink">
                  <AlertTriangle className="size-4 text-warning" />
                  You picked the speaker trap! Check the timeline below.
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-error">
                  <AlertCircle className="size-4" />
                  Incorrect — compare the trap vs. final answer below.
                </span>
              )}
            </div>

            {!result.isCorrect && !isChoice ? (
              <CharDiffView spans={result.charDiff} revealed={trapRevealed} />
            ) : null}
          </div>
        ) : null}

        {/* Speaker Trap Timeline Card */}
        {showTimelineCard ? (
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-secondary/40 p-3.5 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-foreground uppercase">
                <Split className="size-3.5 text-primary" />
                Speaker Trap Timeline
              </span>
              <Badge
                variant="outline"
                className="border-warning/40 bg-warning-bg text-warning-ink"
              >
                {formatDistractorPatternLabel(activeDistractor.pattern)}
              </Badge>
            </div>

            {/* Trap Row */}
            <div className="flex flex-col gap-2 rounded-lg border border-error/30 bg-error-bg/50 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-error uppercase">
                  <span>Initial Trap</span>
                  <span className="tabular-nums">
                    {formatTime(activeDistractor.trapTime)}
                  </span>
                </div>
                <p className="mt-0.5 text-sm text-error-ink line-through">
                  {activeDistractor.trapText}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => {
                  ensureAudioSource(activeEntry);
                  void activeController.playClip({
                    id: `${activeCompositeKey}-trap`,
                    start: Math.max(0, activeDistractor.trapTime - 1),
                    end: Math.min(
                      activeItem.windowEnd,
                      activeDistractor.trapTime + 4
                    ),
                  });
                }}
                className="shrink-0 gap-1 border-error/30 bg-card text-error hover:bg-error-bg"
              >
                <Play className="size-3" />
                Play Trap
              </Button>
            </div>

            {/* Final Answer Row */}
            <div className="flex flex-col gap-2 rounded-lg border border-success/30 bg-success-bg/50 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-success uppercase">
                  <span>Final Answer</span>
                  <span className="tabular-nums">
                    {formatTime(activeDistractor.answerTime)}
                  </span>
                </div>
                <p className="mt-0.5 text-sm font-semibold text-success-ink">
                  {displayFinalAnswer}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => {
                  ensureAudioSource(activeEntry);
                  void activeController.playClip({
                    id: `${activeCompositeKey}-ans`,
                    start: Math.max(0, activeDistractor.answerTime - 1),
                    end: activeItem.windowEnd,
                  });
                }}
                className="shrink-0 gap-1 border-success/30 bg-card text-success hover:bg-success-bg"
              >
                <Play className="size-3" />
                Play Answer
              </Button>
            </div>

            {activeDistractor.explanation ? (
              <p className="text-xs leading-relaxed text-muted-foreground">
                {activeDistractor.explanation}
              </p>
            ) : null}
          </div>
        ) : null}

        {/* Desktop actions */}
        <div className="hidden flex-wrap items-center justify-between gap-2 pt-1 md:flex">
          <div className="flex items-center gap-2">
            {!isChoice ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleHint}
                className="gap-1.5"
              >
                <Lightbulb className="size-3.5" />
                Hint (Ctrl+H)
              </Button>
            ) : null}

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setTrapRevealed((prev) => !prev)}
              className="gap-1.5"
            >
              {trapRevealed ? (
                <>
                  <EyeOff className="size-3.5" />
                  Hide Trap
                </>
              ) : (
                <>
                  <Eye className="size-3.5" />
                  Reveal Trap
                </>
              )}
            </Button>
          </div>

          <Button
            type="button"
            size="default"
            onClick={() => handleCheckOrNext(true)}
            className="min-w-[120px] gap-1.5"
          >
            {canAdvance ? (
              <>
                <span>{hasNext ? "Next Question" : "Finish Session"}</span>
                <ArrowRight className="size-4" />
              </>
            ) : (
              <span>Check</span>
            )}
          </Button>
        </div>

        {/* Mobile Reveal Trap */}
        <div className="flex items-center justify-between md:hidden">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setTrapRevealed((prev) => !prev)}
            className="gap-1.5 px-2 text-xs"
          >
            {trapRevealed ? (
              <>
                <EyeOff className="size-3.5" />
                Hide Trap
              </>
            ) : (
              <>
                <Eye className="size-3.5" />
                Reveal Trap
              </>
            )}
          </Button>

          {sessionAttemptedCount > 0 && !sessionSaved ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={flushSession}
              className="gap-1"
            >
              <Save className="size-3" />
              Save Session
            </Button>
          ) : null}
        </div>
      </div>

      {/* Mobile sticky action bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 px-3 py-2 backdrop-blur md:hidden">
        <div className="mx-auto grid max-w-[820px] grid-cols-4 gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              if (activeClip) {
                ensureAudioSource(activeEntry);
                void activeController.playClip(activeClip);
              }
            }}
            disabled={!activeClip}
            className="h-10 gap-1 px-2 text-xs"
          >
            <RotateCcw className="size-3.5" />
            <span>Replay</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => activeController.cyclePlaybackRate()}
            className="h-10 gap-1 px-2 text-[13px] tabular-nums"
          >
            <Gauge className="size-3.5" />
            <span>{playbackRate}x</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleHint}
            disabled={isChoice}
            className="h-10 gap-1 px-2 text-xs"
          >
            <Lightbulb className="size-3.5" />
            <span>Hint</span>
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={() => handleCheckOrNext(true)}
            className="h-10 gap-1 px-2 text-xs font-semibold"
          >
            <span>{canAdvance ? (hasNext ? "Next" : "Save") : "Check"}</span>
            {canAdvance ? <ArrowRight className="size-3.5" /> : null}
          </Button>
        </div>
      </div>
    </div>
  );
}
