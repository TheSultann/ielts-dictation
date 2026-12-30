"use client";

import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookOpenCheck,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  Volume2,
} from "lucide-react";
import {
  CharDiffView,
  DictationDiffView,
} from "@/components/dictation/DictationDiffView";
import {
  getAnswerItemKey,
  getCompositeItemKey,
  getDictationItemKey,
  getSpellingItemKey,
  isChoiceQuestion,
  parseOptionChoiceDisplay,
  shouldRecordMistake,
} from "@/components/dictation/uiHelpers";
import { AudioPlayerBar } from "@/components/player/AudioPlayerBar";
import { useAudioController } from "@/components/player/useAudioController";
import { useStorage } from "@/components/storage/StorageProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { AudioClip } from "@/engine/audio";
import {
  canonicalizePhrase,
  gradeAnswerOnly,
  gradeDictation,
  gradeSpelling,
  type AnswerOnlyGradeResult,
  type DictationGradeResult,
  type SpellingGradeResult,
} from "@/engine/grader";
import type { LocalMistakeCard } from "@/engine/storage";
import { getAudioUrl } from "@/lib/config";
import { fetchLessonByDataPath, type LessonLookupEntry } from "@/lib/lessons";
import type {
  AnswerItem,
  DictationSegment,
  IeltsListeningLesson,
  SpellingItem,
  TrainingMode,
} from "@/lib/types";
import { cn } from "@/lib/utils";

export interface MistakeNotebookProps {
  lookup: Record<string, LessonLookupEntry>;
  compact?: boolean;
  hideTitle?: boolean;
}

type ModeFilterValue =
  | "all"
  | "dictation"
  | "answer_only"
  | "spelling"
  | "numbers";

type RetryGradeResult =
  | { kind: "dictation"; result: DictationGradeResult }
  | { kind: "spelling"; result: SpellingGradeResult }
  | { kind: "answer"; result: AnswerOnlyGradeResult };

const PAGE_SIZE = 10;

const MODE_LABELS: Record<TrainingMode, string> = {
  dictation: "Full Dictation",
  spelling: "Spelling",
  answer_only: "Answer Dictation",
  distractor: "Answer Dictation",
};

function getHumanMistakeLabel(card: LocalMistakeCard): string {
  // Single-letter choice answer (A/B/C) is Listening, never Spelling
  const isChoiceLetter = /^[A-Za-z]$/.test(card.expectedAnswer.trim());
  if (isChoiceLetter && (card.mode === "answer_only" || card.mode === "distractor")) {
    return "Listening";
  }
  // Incomplete dictation (typed prefix of expected sentence) is Listening, not Grammar
  if (card.mode === "dictation") {
    const norm = (s: string) =>
      s
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, "")
        .replace(/\s+/g, " ")
        .trim();
    const userNorm = norm(card.lastUserInput);
    const expNorm = norm(card.expectedAnswer);
    if (userNorm.length > 0 && userNorm.length < expNorm.length && expNorm.startsWith(userNorm)) {
      return "Listening";
    }
  }
  switch (card.mistakeType) {
    case "number":
      return "Numbers";
    case "spelling":
      return "Spelling";
    case "grammar":
    case "word_limit":
      return "Grammar";
    case "distractor":
      return "Listening";
    default:
      return "Grammar";
  }
}

function formatMistakeDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatItemKeyLabel(card: LocalMistakeCard): string {
  switch (card.mode) {
    case "dictation":
      return `Segment ${card.itemKey}`;
    case "answer_only":
    case "distractor":
      return `Question ${card.itemKey}`;
    case "spelling":
      return "Spelling item";
  }
}

function locateTargetInLesson(
  lesson: IeltsListeningLesson,
  card: LocalMistakeCard
):
  | { kind: "dictation"; segment: DictationSegment }
  | { kind: "spelling"; item: SpellingItem }
  | { kind: "answer"; item: AnswerItem }
  | null {
  if (card.mode === "dictation") {
    const segment = lesson.segments.find(
      (seg) => getDictationItemKey(seg) === card.itemKey
    );
    return segment ? { kind: "dictation", segment } : null;
  }

  if (card.mode === "spelling") {
    const item = lesson.spellingItems.find(
      (sp) => getSpellingItemKey(sp) === card.itemKey
    );
    return item ? { kind: "spelling", item } : null;
  }

  const answerItem = lesson.answerItems.find(
    (ans) => getAnswerItemKey(ans) === card.itemKey
  );
  return answerItem ? { kind: "answer", item: answerItem } : null;
}

export function MistakeNotebook({
  lookup,
  compact = false,
  hideTitle = false,
}: MistakeNotebookProps) {
  const { getMistakeCards, preferences, resolveMistake } = useStorage();
  const audioController = useAudioController(null, { initialRate: 1 });

  const [modeFilter, setModeFilter] = useState<ModeFilterValue>("all");
  const [unresolvedOnly, setUnresolvedOnly] = useState(true);
  const [unresolvedLimit, setUnresolvedLimit] = useState(PAGE_SIZE);
  const [resolvedLimit, setResolvedLimit] = useState(PAGE_SIZE);
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(
    () => new Set()
  );

  // Shared inline retry state (one active card at a time)
  const [activeRetryKey, setActiveRetryKey] = useState<string | null>(null);
  const [retryInput, setRetryInput] = useState("");
  const [retryLoading, setRetryLoading] = useState(false);
  const [retryOfflineFallback, setRetryOfflineFallback] = useState(false);
  const [loadedLesson, setLoadedLesson] =
    useState<IeltsListeningLesson | null>(null);
  const [retryResult, setRetryResult] = useState<RetryGradeResult | null>(null);
  const [resolvedNotice, setResolvedNotice] = useState<string | null>(null);

  const activeRetryKeyRef = useRef<string | null>(null);
  const resolvedHeadingRef = useRef<HTMLDivElement | null>(null);

  const handleToggleUnresolvedOnly = () => {
    const turningOff = unresolvedOnly;
    setUnresolvedOnly((prev) => !prev);
    if (turningOff) {
      requestAnimationFrame(() => {
        resolvedHeadingRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      });
    }
  };

  const allCards = getMistakeCards({
    unresolvedOnly: false,
  });

  // Merge duplicate cards for the same task (e.g. answer_only + distractor for same questionNumber)
  // Sort: unresolved first, resolved second; newest first within each group
  const mergedCards = useMemo(() => {
    const map = new Map<string, LocalMistakeCard>();
    for (const card of allCards) {
      const normalizedMode =
        card.mode === "distractor" ? "answer_only" : card.mode;
      const key = `${card.lessonId}::${normalizedMode}::${card.itemKey}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, { ...card });
      } else {
        const isNewer = card.updatedAt >= existing.updatedAt;
        map.set(key, {
          ...(isNewer ? card : existing),
          wrongCount: existing.wrongCount + card.wrongCount,
          resolved: existing.resolved && card.resolved,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.resolved !== b.resolved) {
        return a.resolved ? 1 : -1;
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [allCards]);

  const modeFilteredCards = useMemo(() => {
    if (modeFilter === "all") return mergedCards;
    if (modeFilter === "dictation") {
      return mergedCards.filter((c) => c.mode === "dictation");
    }
    if (modeFilter === "answer_only") {
      return mergedCards.filter(
        (c) => c.mode === "answer_only" || c.mode === "distractor"
      );
    }
    if (modeFilter === "numbers") {
      return mergedCards.filter(
        (c) => c.mode === "spelling" && c.mistakeType === "number"
      );
    }
    return mergedCards.filter(
      (c) => c.mode === "spelling" && c.mistakeType !== "number"
    );
  }, [mergedCards, modeFilter]);

  const unresolvedCards = useMemo(
    () => modeFilteredCards.filter((c) => !c.resolved),
    [modeFilteredCards]
  );

  const resolvedCards = useMemo(
    () => modeFilteredCards.filter((c) => c.resolved),
    [modeFilteredCards]
  );

  const cards = useMemo(
    () => (unresolvedOnly ? unresolvedCards : modeFilteredCards),
    [unresolvedOnly, unresolvedCards, modeFilteredCards]
  );

  const visibleUnresolvedCards = useMemo(
    () =>
      compact
        ? unresolvedCards.slice(0, 6)
        : unresolvedCards.slice(0, unresolvedLimit),
    [unresolvedCards, compact, unresolvedLimit]
  );

  const visibleResolvedCards = useMemo(
    () =>
      unresolvedOnly
        ? []
        : compact
          ? resolvedCards.slice(
              0,
              Math.max(0, 6 - visibleUnresolvedCards.length)
            )
          : resolvedCards.slice(0, resolvedLimit),
    [
      unresolvedOnly,
      resolvedCards,
      compact,
      visibleUnresolvedCards.length,
      resolvedLimit,
    ]
  );

  const remainingUnresolved =
    unresolvedCards.length - visibleUnresolvedCards.length;
  const remainingResolved = resolvedCards.length - visibleResolvedCards.length;
  const shownCount =
    visibleUnresolvedCards.length + visibleResolvedCards.length;

  const toggleRevealAnswer = (compositeKey: string) => {
    setRevealedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(compositeKey)) {
        next.delete(compositeKey);
      } else {
        next.add(compositeKey);
      }
      return next;
    });
  };

  const closeRetry = () => {
    audioController.pause();
    activeRetryKeyRef.current = null;
    setActiveRetryKey(null);
    setRetryInput("");
    setRetryLoading(false);
    setRetryOfflineFallback(false);
    setLoadedLesson(null);
    setRetryResult(null);
  };

  const openRetryForCard = (card: LocalMistakeCard) => {
    const compositeKey = getCompositeItemKey(
      card.lessonId,
      card.mode,
      card.itemKey
    );

    if (activeRetryKey === compositeKey) {
      closeRetry();
      return;
    }

    audioController.pause();
    activeRetryKeyRef.current = compositeKey;
    setActiveRetryKey(compositeKey);
    setRetryInput("");
    setRetryResult(null);
    setResolvedNotice(null);
    setRetryOfflineFallback(false);
    setLoadedLesson(null);

    const meta = lookup[card.lessonId];
    if (!meta) {
      setRetryLoading(false);
      setRetryOfflineFallback(true);
      return;
    }

    setRetryLoading(true);
    void fetchLessonByDataPath(meta.dataPath)
      .then((lesson) => {
        if (activeRetryKeyRef.current !== compositeKey) {
          return;
        }
        setLoadedLesson(lesson);
        setRetryLoading(false);
        audioController.loadSource(getAudioUrl(lesson.audioPath));
      })
      .catch(() => {
        if (activeRetryKeyRef.current !== compositeKey) {
          return;
        }
        setRetryLoading(false);
        setRetryOfflineFallback(true);
      });
  };

  const handleCheckRetry = async (card: LocalMistakeCard) => {
    const target =
      loadedLesson !== null ? locateTargetInLesson(loadedLesson, card) : null;

    let graded: RetryGradeResult;
    let isCorrect = false;
    let shouldGuardSkip = false;

    if (target?.kind === "dictation") {
      const res = gradeDictation(target.segment, retryInput, {
        strictSpelling: preferences.strictSpelling,
      });
      graded = { kind: "dictation", result: res };
      isCorrect = res.isCorrect;
      shouldGuardSkip = !shouldRecordMistake(res.errorCode);
    } else if (target?.kind === "spelling") {
      const res = gradeSpelling(target.item, retryInput, {
        strictSpelling: preferences.strictSpelling,
      });
      graded = { kind: "spelling", result: res };
      isCorrect = res.isCorrect;
      shouldGuardSkip = !shouldRecordMistake(res.errorCode);
    } else if (target?.kind === "answer") {
      const mode = card.mode === "distractor" ? "distractor" : "answer_only";
      const res = gradeAnswerOnly(target.item, retryInput, {
        strictSpelling: preferences.strictSpelling,
        mode,
      });
      graded = { kind: "answer", result: res };
      isCorrect = res.isCorrect;
      shouldGuardSkip = !shouldRecordMistake(res.errorCode);
    } else {
      // Graceful offline/unavailable fallback using gradeSpelling + canonicalizePhrase
      const fallbackItem: SpellingItem = {
        id: card.itemKey,
        kind: card.mistakeType === "number" ? "number" : "name",
        start: 0,
        end: 0,
        prompt: "",
        answer: card.expectedAnswer,
        acceptedAnswers: [card.expectedAnswer],
      };
      const res = gradeSpelling(fallbackItem, retryInput, {
        strictSpelling: preferences.strictSpelling,
      });
      const canonicalMatched =
        res.isCorrect ||
        (shouldRecordMistake(res.errorCode) &&
          canonicalizePhrase(retryInput, preferences.strictSpelling) ===
            canonicalizePhrase(card.expectedAnswer, preferences.strictSpelling));

      const finalRes: SpellingGradeResult = canonicalMatched
        ? {
            ...res,
            isCorrect: true,
            matchedAnswer: card.expectedAnswer,
          }
        : res;

      graded = { kind: "spelling", result: finalRes };
      isCorrect = finalRes.isCorrect;
      shouldGuardSkip = !shouldRecordMistake(finalRes.errorCode);
    }

    setRetryResult(graded);

    if (shouldGuardSkip || !isCorrect) {
      return;
    }

    await resolveMistake({
      lessonId: card.lessonId,
      mode: card.mode,
      itemKey: card.itemKey,
      resolved: true,
    });

    const lessonMeta = lookup[card.lessonId];
    setResolvedNotice(
      `Resolved "${card.expectedAnswer}" (${lessonMeta?.title ?? card.lessonId}).`
    );
    if (unresolvedOnly) {
      closeRetry();
    }
  };

  return (
    <section
      aria-labelledby="mistake-notebook-heading"
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      {/* Header & Filter Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {hideTitle ? (
          <p className="text-[13px] text-muted-foreground">
            Review wrong answers, listen again, and resolve them inline.
          </p>
        ) : (
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-lg bg-warning-bg/70 text-warning">
              <BookOpenCheck className="size-4" />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h2
                  id="mistake-notebook-heading"
                  className="font-heading text-base font-bold text-foreground"
                >
                  Mistake Notebook
                </h2>
                <Badge
                  variant="secondary"
                  className="text-[13px] tabular-nums"
                >
                  {cards.length}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                Review wrong answers, listen again, and resolve them inline.
              </p>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={modeFilter}
            onValueChange={(value) => setModeFilter(value as ModeFilterValue)}
          >
            <SelectTrigger
              size="sm"
              aria-label="Filter mistakes by mode"
              className="w-[140px]"
            >
              <SelectValue placeholder="All Modes" />
            </SelectTrigger>
            <SelectContent position="popper" align="end">
              <SelectItem value="all">All Modes</SelectItem>
              <SelectItem value="dictation">Full Dictation</SelectItem>
              <SelectItem value="answer_only">Answer Dictation</SelectItem>
              <SelectItem value="spelling">Spelling</SelectItem>
              <SelectItem value="numbers">Numbers</SelectItem>
            </SelectContent>
          </Select>

          <button
            type="button"
            role="switch"
            aria-checked={unresolvedOnly}
            onClick={handleToggleUnresolvedOnly}
            className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 text-[13px] font-medium text-foreground transition-colors hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span
              aria-hidden="true"
              className={cn(
                "relative inline-flex h-4.5 w-8 shrink-0 items-center rounded-full transition-colors",
                unresolvedOnly ? "bg-primary" : "bg-muted-foreground/30"
              )}
            >
              <span
                className={cn(
                  "inline-block size-3.5 rounded-full bg-white shadow-xs transition-transform",
                  unresolvedOnly ? "translate-x-4" : "translate-x-0.5"
                )}
              />
            </span>
            <span>Unresolved only</span>
          </button>
        </div>
      </div>

      {resolvedNotice ? (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg border border-success/30 bg-success-bg/60 px-3 py-2 text-xs font-medium text-success-ink"
        >
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="size-3.5 shrink-0 text-success" />
            {resolvedNotice}
          </span>
          <button
            type="button"
            onClick={() => setResolvedNotice(null)}
            className="text-xs underline hover:no-underline"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <p className="text-[13px] font-medium text-muted-foreground tabular-nums">
        Showing {shownCount} of {cards.length}{" "}
        {cards.length === 1 ? "mistake" : "mistakes"}
      </p>

      {shownCount === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-secondary/30 p-6 text-center">
          <p className="text-sm font-medium text-foreground">
            {unresolvedOnly
              ? "No unresolved mistakes in this view."
              : "No saved mistakes yet."}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Incorrect checks during practice appear here for targeted review.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {visibleUnresolvedCards.map((card) => renderCard(card))}

          {!compact && remainingUnresolved > 0 ? (
            <div className="flex justify-center pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setUnresolvedLimit((prev) => prev + PAGE_SIZE)
                }
                className="tabular-nums"
              >
                Show more ({remainingUnresolved} left)
              </Button>
            </div>
          ) : null}

          {!unresolvedOnly && visibleResolvedCards.length > 0 ? (
            <>
              <div
                ref={resolvedHeadingRef}
                className="flex scroll-mt-20 items-center gap-2.5 pt-2"
              >
                <h3 className="text-[13px] font-semibold text-foreground">
                  Resolved
                </h3>
                <span className="h-px flex-1 bg-border" />
              </div>

              {visibleResolvedCards.map((card) => renderCard(card))}

              {!compact && remainingResolved > 0 ? (
                <div className="flex justify-center pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setResolvedLimit((prev) => prev + PAGE_SIZE)
                    }
                    className="tabular-nums"
                  >
                    Show more ({remainingResolved} left)
                  </Button>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      )}

      {compact && cards.length > shownCount ? (
        <div className="flex justify-end">
          <Link
            href="/mistakes"
            className="text-xs font-medium text-primary hover:underline"
          >
            View all {cards.length} mistakes →
          </Link>
        </div>
      ) : null}
    </section>
  );

  function renderCard(card: LocalMistakeCard) {
            const compositeKey = getCompositeItemKey(
              card.lessonId,
              card.mode,
              card.itemKey
            );
            const meta = lookup[card.lessonId];
            const isRevealed = revealedKeys.has(compositeKey);
            const isRetrying = activeRetryKey === compositeKey;
            const target =
              isRetrying && loadedLesson !== null
                ? locateTargetInLesson(loadedLesson, card)
                : null;

            const retryClip: AudioClip | null =
              isRetrying && target !== null
                ? target.kind === "dictation"
                  ? {
                      id: compositeKey,
                      start: target.segment.start,
                      end: target.segment.end,
                    }
                  : target.kind === "spelling"
                    ? {
                        id: compositeKey,
                        start: target.item.start,
                        end: target.item.end,
                      }
                    : {
                        id: compositeKey,
                        start: target.item.windowStart,
                        end: target.item.windowEnd,
                      }
                : null;

            const isChoiceRetry =
              target?.kind === "answer" && isChoiceQuestion(target.item);

            return (
                <article
                  key={compositeKey}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-background/50 p-3.5 sm:p-4"
                >
                {/* Card top metadata */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge
                      variant="outline"
                      className="border-warning/40 bg-warning-bg/70 text-warning-ink"
                    >
                      {getHumanMistakeLabel(card)}
                    </Badge>
                    <Badge variant="secondary">{MODE_LABELS[card.mode]}</Badge>
                    {meta ? (
                      <Badge
                        variant="outline"
                        className="text-[13px] tabular-nums"
                      >
                        Part {meta.partNumber}
                      </Badge>
                    ) : null}
                    <span className="truncate text-xs font-medium text-foreground">
                      {meta?.title ?? "Lesson"}
                    </span>
                    <span className="text-[13px] text-muted-foreground tabular-nums">
                      · {formatItemKeyLabel(card)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {formatMistakeDate(card.updatedAt) ? (
                      <span className="text-[12px] tabular-nums text-muted-foreground">
                        {formatMistakeDate(card.updatedAt)}
                      </span>
                    ) : null}
                    <Badge
                      variant="outline"
                      className="text-[13px] tabular-nums text-muted-foreground"
                    >
                      {card.wrongCount}x
                    </Badge>
                    {card.resolved ? (
                      <Badge
                        variant="secondary"
                        className="gap-1 bg-success-bg text-success-ink"
                      >
                        <CheckCircle2 className="size-3" />
                        Resolved
                      </Badge>
                    ) : null}
                  </div>
                </div>

                {/* Side-by-side previous answer & expected answer when revealed */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      Your answer:
                    </span>
                    <span className="rounded bg-error-bg/70 px-2 py-0.5 text-[13px] font-medium text-error line-through decoration-error/60">
                      {card.lastUserInput || "(empty)"}
                    </span>
                  </div>

                  {isRevealed ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        Correct:
                      </span>
                      <span className="rounded bg-success-bg/70 px-2 py-0.5 text-[13px] font-semibold text-success-ink">
                        {card.expectedAnswer}
                      </span>
                    </div>
                  ) : null}
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant={isRetrying ? "secondary" : "default"}
                      size="xs"
                      onClick={() => openRetryForCard(card)}
                      className="gap-1"
                    >
                      <RotateCcw className="size-3" />
                      {isRetrying ? "Close Retry" : "Retry Inline"}
                    </Button>

                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => toggleRevealAnswer(compositeKey)}
                      className="gap-1"
                    >
                      {isRevealed ? (
                        <>
                          <EyeOff className="size-3" />
                          Hide Answer
                        </>
                      ) : (
                        <>
                          <Eye className="size-3" />
                          Show Answer
                        </>
                      )}
                    </Button>
                  </div>

                  <Link
                    href={`/practice/${card.lessonId}?mode=${card.mode}&item=${encodeURIComponent(card.itemKey)}`}
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    <span>Open in Practice</span>
                    <ExternalLink className="size-3" />
                  </Link>
                </div>

                {/* Inline Retry Panel */}
                {isRetrying ? (
                  <div className="mt-1 flex flex-col gap-3 rounded-lg border border-border bg-card p-3 sm:p-4">
                    {retryLoading ? (
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Loader2 className="size-3.5 animate-spin text-primary" />
                        <span>Loading lesson audio and exact grader...</span>
                      </div>
                    ) : null}

                    {!retryLoading && retryClip && loadedLesson ? (
                      <AudioPlayerBar
                        controller={audioController}
                        clip={retryClip}
                        peaks={loadedLesson.peaks}
                        durationSec={loadedLesson.durationSec}
                        onEnsureSource={() => {
                          audioController.loadSource(
                            getAudioUrl(loadedLesson.audioPath)
                          );
                        }}
                      />
                    ) : null}

                    {!retryLoading && retryOfflineFallback ? (
                      <div className="flex items-center gap-2 rounded-md border border-border bg-secondary/50 px-3 py-2 text-xs text-muted-foreground">
                        <Volume2 className="size-3.5 shrink-0" />
                        <span>
                          Offline text retry active — audio clip unavailable
                          without lesson data.
                        </span>
                      </div>
                    ) : null}

                    {target?.kind === "spelling" ? (
                      <p className="text-xs font-medium text-muted-foreground">
                        {target.item.prompt}
                      </p>
                    ) : null}

                    {target?.kind === "answer" ? (
                      <p className="text-sm font-medium text-foreground">
                        {target.item.promptWithBlank}
                      </p>
                    ) : null}

                    {isChoiceRetry &&
                    target?.kind === "answer" &&
                    target.item.options ? (
                      <div
                        role="radiogroup"
                        aria-label={`Retry question ${target.item.questionNumber}`}
                        className="flex flex-col gap-1.5"
                      >
                        {target.item.options.map((option) => {
                          const parsed = parseOptionChoiceDisplay(option);
                          const selected =
                            retryInput.trim().toUpperCase() ===
                            parsed.choiceValue.toUpperCase();

                          return (
                            <button
                              key={option}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              onClick={() => {
                                setRetryInput(parsed.choiceValue);
                                setRetryResult(null);
                              }}
                              className={cn(
                                "flex w-full cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-xs transition-colors",
                                selected
                                  ? "border-primary bg-accent/70 text-accent-foreground"
                                  : "border-border bg-background hover:bg-secondary/50"
                              )}
                            >
                              {parsed.badge ? (
                                <span
                                  className={cn(
                                    "inline-flex size-5 shrink-0 items-center justify-center rounded text-[13px] font-semibold",
                                    selected
                                      ? "bg-primary text-primary-foreground"
                                      : "bg-secondary text-foreground"
                                  )}
                                >
                                  {parsed.badge}
                                </span>
                              ) : null}
                              <span>{parsed.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <Input
                        type="text"
                        value={retryInput}
                        onChange={(e) => {
                          setRetryInput(e.target.value);
                          if (retryResult !== null) {
                            setRetryResult(null);
                          }
                        }}
                        onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void handleCheckRetry(card);
                          }
                        }}
                        placeholder="Type your retry answer..."
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        className="text-sm"
                      />
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => void handleCheckRetry(card)}
                      >
                        Check Retry
                      </Button>
                    </div>

                    {/* Retry Grade Feedback */}
                    {retryResult !== null ? (
                      retryResult.kind === "dictation" ? (
                        !shouldRecordMistake(retryResult.result.errorCode) ? (
                          <div
                            role="alert"
                            className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning-bg/70 px-3 py-2 text-xs font-medium text-warning-ink"
                          >
                            <AlertCircle className="size-4 shrink-0 text-warning" />
                            <span>{retryResult.result.feedbackMessage}</span>
                          </div>
                        ) : retryResult.result.isCorrect ? (
                          <div className="flex items-center gap-2 rounded-lg border border-success/30 bg-success-bg/60 px-3 py-2 text-xs font-semibold text-success">
                            <CheckCircle2 className="size-4 shrink-0" />
                            <span>
                              Correct! Mistake resolved.
                            </span>
                          </div>
                        ) : (
                          <div className="flex flex-col gap-2">
                            <DictationDiffView
                              result={retryResult.result}
                              revealed={isRevealed}
                            />
                          </div>
                        )
                      ) : !shouldRecordMistake(retryResult.result.errorCode) ? (
                        <div
                          role="alert"
                          className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning-bg/70 px-3 py-2 text-xs font-medium text-warning-ink"
                        >
                          <AlertCircle className="size-4 shrink-0 text-warning" />
                          <span>{retryResult.result.feedbackMessage}</span>
                        </div>
                      ) : retryResult.result.isCorrect ? (
                        <div className="flex items-center gap-2 rounded-lg border border-success/30 bg-success-bg/60 px-3 py-2 text-xs font-semibold text-success">
                          <CheckCircle2 className="size-4 shrink-0" />
                          <span>
                            Correct (
                            {retryResult.result.matchedAnswer ??
                              retryResult.result.expectedAnswer}
                            )! Mistake resolved.
                          </span>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-1.5 rounded-lg border border-error/30 bg-error-bg/40 p-2.5 text-xs">
                          <span className="font-semibold text-error">
                            {retryResult.result.feedbackMessage ??
                              "Not quite — check character differences:"}
                          </span>
                          <CharDiffView
                            spans={retryResult.result.charDiff}
                            revealed={isRevealed}
                          />
                        </div>
                      )
                    ) : null}
                  </div>
                ) : null}
                </article>
            );
  }
}
