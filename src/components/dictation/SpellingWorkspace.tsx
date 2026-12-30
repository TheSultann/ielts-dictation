"use client";

import {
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
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Gauge,
  Keyboard,
  Lightbulb,
  Loader2,
  Pause,
  Play,
  Repeat1,
  RotateCcw,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { formatTime } from "@/components/player/formatTime";
import {
  useAudioController,
  useAudioSelector,
  type AudioController,
} from "@/components/player/useAudioController";
import { useStorage } from "@/components/storage/StorageProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { AudioClip } from "@/engine/audio";
import {
  getAnswerHint,
  gradeSpelling,
  type SpellingGradeResult,
} from "@/engine/grader";
import { getAudioUrl } from "@/lib/config";
import type { AggregatedSpellingItem } from "@/lib/lessons";
import type { DictationSegment, SpellingItem, SpellingKind } from "@/lib/types";
import { cn } from "@/lib/utils";
import { CharDiffView } from "./DictationDiffView";
import {
  clampIndex,
  findInitialItemIndex,
  flushGroupedSession,
  formatSpellingKindLabel,
  getCompositeItemKey,
  getSpellingItemKey,
  readResumeState,
  shouldRecordMistake,
  writeResumeState,
  type GroupedSessionState,
} from "./uiHelpers";

const STORAGE_KEY_SPELLING_ANSWERS = "ielts-dictation:spelling-answers-v1";

function readSpellingAnswers(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_SPELLING_ANSWERS);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

function writeSpellingAnswer(compositeKey: string, text: string): void {
  if (typeof window === "undefined") return;
  try {
    const map = readSpellingAnswers();
    map[compositeKey] = text;
    window.localStorage.setItem(
      STORAGE_KEY_SPELLING_ANSWERS,
      JSON.stringify(map)
    );
  } catch {
    // ignore storage errors
  }
}

const SPELLING_FORMAT_HINTS: Partial<Record<SpellingKind, string>> = {
  number: "Format: digits (e.g., 42 or 1,250)",
  phone: "Format: digits with optional spaces (e.g., 07700 900123)",
  date: "Format: day and month (e.g., 14 May or 14/05)",
  time: "Format: hours and minutes (e.g., 9:30 or 14:15)",
  price: "Format: currency and amount (e.g., £25 or 12.50)",
  postcode: "Format: letters and digits (e.g., SW1A 1AA)",
  code: "Format: exact letters and digits",
};

function findSpellingContextSentence(
  segments: readonly DictationSegment[] | undefined,
  item: SpellingItem
): string | null {
  if (!segments || segments.length === 0) return null;
  const mid = (item.start + item.end) / 2;
  const seg =
    segments.find((s) => s.start <= mid && mid <= s.end) ??
    segments.find((s) => s.end >= item.start && s.start <= item.end);
  if (!seg) return null;

  const candidates = [item.answer, ...item.acceptedAnswers].filter(
    (c) => c.trim().length > 0
  );
  const lowerText = seg.displayText.toLowerCase();
  for (const cand of candidates) {
    const idx = lowerText.indexOf(cand.trim().toLowerCase());
    if (idx !== -1) {
      return `${seg.displayText.slice(0, idx)}______${seg.displayText.slice(idx + cand.trim().length)}`;
    }
  }
  return null;
}

const SPEED_OPTIONS = [
  { value: "0.75", label: "0.75x" },
  { value: "0.85", label: "0.85x" },
  { value: "1", label: "1.0x" },
  { value: "1.15", label: "1.15x" },
  { value: "1.25", label: "1.25x" },
  { value: "1.5", label: "1.5x" },
] as const;

interface InlineSpellingPlayerProps {
  controller: AudioController;
  clip: AudioClip | null;
  onEnsureSource: () => void;
  onPrev: () => void;
  onNext: () => void;
  canPrev: boolean;
  canNext: boolean;
}

function InlineSpellingPlayer({
  controller,
  clip,
  onEnsureSource,
  onPrev,
  onNext,
  canPrev,
  canNext,
}: InlineSpellingPlayerProps) {
  const [loop, setLoop] = useState(false);

  const currentTime = useAudioSelector(controller, (s) => s.currentTime);
  const status = useAudioSelector(controller, (s) => s.status);
  const activeClipId = useAudioSelector(controller, (s) => s.activeClipId);

  const clipStart = clip?.start ?? 0;
  const clipEnd = clip?.end ?? 0;
  const clipDuration = Math.max(0.01, clipEnd - clipStart);

  const isSameClip = clip !== null && activeClipId === clip.id;
  const isPlayingActive = status === "playing" && isSameClip;
  const isBufferingActive =
    (status === "loading" || status === "seeking") && isSameClip;

  const elapsedInClip = isSameClip
    ? Math.max(0, Math.min(clipDuration, currentTime - clipStart))
    : 0;
  const progressPct = Math.max(
    0,
    Math.min(100, (elapsedInClip / clipDuration) * 100)
  );

  useEffect(() => {
    if (!loop || !clip || !isSameClip) return;
    if (status === "paused" && currentTime >= clip.end - 0.08) {
      onEnsureSource();
      void controller.playClip(clip);
    }
  }, [loop, clip, isSameClip, status, currentTime, controller, onEnsureSource]);

  const handleTogglePlay = () => {
    if (!clip) return;
    if (isPlayingActive) {
      controller.pause();
      return;
    }
    onEnsureSource();
    const shouldPlayFromStart =
      status === "idle" ||
      status === "error" ||
      status === "loading" ||
      !isSameClip ||
      currentTime < clip.start ||
      currentTime >= clip.end - 0.03;

    if (shouldPlayFromStart) {
      void controller.playClip(clip);
    } else {
      void controller.resume();
    }
  };

  const handleReplay = () => {
    if (!clip) return;
    onEnsureSource();
    void controller.playClip(clip);
  };

  const handleSeekBar = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!clip) return;
    onEnsureSource();
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(
      0,
      Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))
    );
    void controller.playClip({
      ...clip,
      start: clip.start + ratio * clipDuration,
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        type="button"
        size="icon-lg"
        onClick={handleTogglePlay}
        disabled={!clip}
        aria-label={isPlayingActive ? "Pause clip" : "Play clip"}
        className="size-10 shrink-0 rounded-full"
      >
        {isBufferingActive ? (
          <Loader2 className="size-4 animate-spin" />
        ) : isPlayingActive ? (
          <Pause className="size-4 fill-current" />
        ) : (
          <Play className="ml-0.5 size-4 fill-current" />
        )}
      </Button>

      <span className="shrink-0 text-[13px] font-medium tabular-nums text-muted-foreground">
        {formatTime(elapsedInClip)} / {formatTime(clipDuration)}
      </span>

      <div
        role="slider"
        tabIndex={clip ? 0 : -1}
        aria-label="Clip playback position"
        aria-valuemin={0}
        aria-valuemax={Math.round(clipDuration)}
        aria-valuenow={Math.round(elapsedInClip)}
        onClick={handleSeekBar}
        onKeyDown={(e) => {
          if (!clip) return;
          if (e.key === "ArrowRight") {
            e.preventDefault();
            onEnsureSource();
            void controller.playClip({
              ...clip,
              start: Math.min(clip.end, currentTime + 1),
            });
          } else if (e.key === "ArrowLeft") {
            e.preventDefault();
            onEnsureSource();
            void controller.playClip({
              ...clip,
              start: Math.max(clip.start, currentTime - 1),
            });
          }
        }}
        className="relative flex h-5 min-w-[120px] flex-1 cursor-pointer items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-75"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onPrev}
          disabled={!canPrev}
          aria-label="Previous item"
        >
          <SkipBack className="size-4" strokeWidth={1.75} />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={handleReplay}
          disabled={!clip || isBufferingActive}
          aria-label="Replay clip"
        >
          <RotateCcw className="size-4" strokeWidth={1.75} />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onNext}
          disabled={!canNext}
          aria-label="Next item"
        >
          <SkipForward className="size-4" strokeWidth={1.75} />
        </Button>

        <Button
          type="button"
          variant={loop ? "secondary" : "ghost"}
          size="icon-sm"
          onClick={() => setLoop((prev) => !prev)}
          aria-pressed={loop}
          aria-label={loop ? "Disable loop" : "Enable loop"}
          className={cn(loop && "bg-accent text-accent-foreground")}
        >
          <Repeat1 className="size-4" strokeWidth={1.75} />
        </Button>
      </div>
    </div>
  );
}

export interface SpellingWorkspaceProps {
  items: readonly AggregatedSpellingItem[];
  initialItemKey?: string | null;
  controller?: AudioController;
  title?: string;
  subtitle?: string;
  showLessonBadge?: boolean;
  emptyMessage?: string;
  peaksByLesson?: Record<string, readonly number[]>;
  totalItemsByLesson?: Record<string, number>;
  lessonSegments?: readonly DictationSegment[];
}

export function SpellingWorkspace({
  items,
  initialItemKey = null,
  controller,
  title,
  subtitle,
  showLessonBadge = false,
  emptyMessage = "No spelling items match your current filter.",
  peaksByLesson,
  totalItemsByLesson,
  lessonSegments,
}: SpellingWorkspaceProps) {
  const {
    preferences,
    recordMistake,
    resolveMistake,
    recordLessonCompletion,
  } = useStorage();

  const firstAudioSrc = items[0] ? getAudioUrl(items[0].audioPath) : null;
  const fallbackController = useAudioController(
    controller ? null : firstAudioSrc,
    { initialRate: 1 }
  );
  const activeController = controller ?? fallbackController;
  const playbackRate = useAudioSelector(
    activeController,
    (s) => s.playbackRate
  );

  const [currentIndex, setCurrentIndex] = useState<number>(() =>
    findInitialItemIndex(
      items,
      initialItemKey,
      (entry) => getSpellingItemKey(entry.item),
      0
    )
  );
  const [solvedCompositeKeys, setSolvedCompositeKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [userInput, setUserInput] = useState("");
  const [result, setResult] = useState<SpellingGradeResult | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [hintNotice, setHintNotice] = useState<string | null>(null);
  const [sessionAttemptedCount, setSessionAttemptedCount] = useState(0);
  const [sessionSaved, setSessionSaved] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemsRef = useRef(items);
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
    for (const entry of items) {
      counts[entry.lessonId] = (counts[entry.lessonId] ?? 0) + 1;
    }
    if (totalItemsByLesson) {
      for (const [lessonId, total] of Object.entries(totalItemsByLesson)) {
        counts[lessonId] = Math.max(counts[lessonId] ?? 0, total);
      }
    }
    return counts;
  }, [items, totalItemsByLesson]);

  useEffect(() => {
    itemsRef.current = items;
    sessionRef.current.totalsByLesson = computedTotalsByLesson;
    sessionRef.current.recordLessonCompletion = recordLessonCompletion;
  }, [items, computedTotalsByLesson, recordLessonCompletion]);

  const itemsIdentityKey = useMemo(
    () =>
      items
        .map((entry) =>
          getCompositeItemKey(
            entry.lessonId,
            "spelling",
            getSpellingItemKey(entry.item)
          )
        )
        .join("|"),
    [items]
  );

  // Restore resume state for single-lesson or cross-lesson lists without SSR mismatch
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
        const resume = readResumeState(lessonId, "spelling");
        if (resume) {
          for (const rawKey of resume.solvedKeys) {
            restoredComposite.add(
              getCompositeItemKey(lessonId, "spelling", rawKey)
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
      setRevealed(false);
      setHintNotice(null);

      let fallbackIdx = 0;
      if (!initialItemKey && uniqueLessonIds.length === 1 && uniqueLessonIds[0]) {
        const singleResume = readResumeState(uniqueLessonIds[0], "spelling");
        if (singleResume) {
          fallbackIdx = singleResume.currentIndex;
        }
      }

      const nextIdx = findInitialItemIndex(
        currentItems,
        initialItemKey,
        (entry) => getSpellingItemKey(entry.item),
        fallbackIdx
      );
      setCurrentIndex(nextIdx);
      const restoredEntry = currentItems[nextIdx];
      if (restoredEntry) {
        const key = getCompositeItemKey(
          restoredEntry.lessonId,
          "spelling",
          getSpellingItemKey(restoredEntry.item)
        );
        const savedText = readSpellingAnswers()[key];
        if (restoredComposite.has(key) && savedText) {
          setUserInput(savedText);
          setResult(
            gradeSpelling(restoredEntry.item, savedText, {
              strictSpelling: false,
            })
          );
        }
      }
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

  const safeIndex = clampIndex(currentIndex, items.length);
  const activeEntry = items[safeIndex] ?? null;
  const activeItem = activeEntry?.item ?? null;
  const activeItemKey = activeItem ? getSpellingItemKey(activeItem) : null;
  const activeCompositeKey =
    activeEntry && activeItemKey
      ? getCompositeItemKey(activeEntry.lessonId, "spelling", activeItemKey)
      : null;

  const activeClip = useMemo<AudioClip | null>(() => {
    if (!activeEntry || !activeItem || !activeCompositeKey) {
      return null;
    }
    return {
      id: activeCompositeKey,
      start: activeItem.start,
      end: activeItem.end,
    };
  }, [activeCompositeKey, activeEntry, activeItem]);

  const ensureAudioSource = useCallback(
    (entry: AggregatedSpellingItem | null) => {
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
    (entry: AggregatedSpellingItem, indexInList: number, solvedSet: ReadonlySet<string>) => {
      const lessonSolved: string[] = [];
      for (const compositeKey of solvedSet) {
        const prefix = `${entry.lessonId}::spelling::`;
        if (compositeKey.startsWith(prefix)) {
          lessonSolved.push(compositeKey.slice(prefix.length));
        }
      }
      writeResumeState(entry.lessonId, "spelling", {
        currentIndex: indexInList,
        solvedKeys: lessonSolved,
      });
    },
    []
  );

  const navigateToIndex = useCallback(
    (nextIdx: number, autoPlay: boolean) => {
      if (items.length === 0) {
        return;
      }
      const clamped = clampIndex(nextIdx, items.length);
      const nextEntry = items[clamped];
      setCurrentIndex(clamped);
      if (nextEntry) {
        const nextCompositeKey = getCompositeItemKey(
          nextEntry.lessonId,
          "spelling",
          getSpellingItemKey(nextEntry.item)
        );
        const savedText = readSpellingAnswers()[nextCompositeKey];
        if (
          sessionRef.current.solvedCompositeKeys.has(nextCompositeKey) &&
          savedText
        ) {
          setUserInput(savedText);
          setResult(
            gradeSpelling(nextEntry.item, savedText, {
              strictSpelling: preferences.strictSpelling,
            })
          );
        } else {
          setUserInput("");
          setResult(null);
        }
      } else {
        setUserInput("");
        setResult(null);
      }
      setRevealed(false);
      setHintNotice(null);

      if (nextEntry) {
        persistLessonResume(nextEntry, clamped, sessionRef.current.solvedCompositeKeys);
        ensureAudioSource(nextEntry);
        if (autoPlay) {
          void activeController.playClip({
            id: getCompositeItemKey(
              nextEntry.lessonId,
              "spelling",
              getSpellingItemKey(nextEntry.item)
            ),
            start: nextEntry.item.start,
            end: nextEntry.item.end,
          });
        }
      }

      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    },
    [activeController, ensureAudioSource, items, persistLessonResume, preferences.strictSpelling]
  );

  const handleHint = useCallback(() => {
    if (!activeItem) {
      return;
    }
    const candidates = [activeItem.answer, ...activeItem.acceptedAnswers];
    const hint = getAnswerHint(candidates, userInput, "char");
    setUserInput(hint.suggestedInput);
    setResult(null);
    setHintNotice(
      hint.hasHint
        ? `Next character: "${hint.nextUnit}"`
        : "All characters of a valid answer are entered."
    );
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, [activeItem, userInput]);

  const handleCheck = useCallback(() => {
    if (!activeEntry || !activeItem || !activeItemKey || !activeCompositeKey) {
      return;
    }
    const graded = gradeSpelling(activeItem, userInput, {
      strictSpelling: preferences.strictSpelling,
    });
    setResult(graded);
    setHintNotice(null);

    if (!shouldRecordMistake(graded.errorCode)) {
      return;
    }

    const session = sessionRef.current;
    session.attempts.set(activeCompositeKey, {
      lessonId: activeEntry.lessonId,
      mode: "spelling",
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
        mode: "spelling",
        itemKey: activeItemKey,
        expectedAnswer: graded.expectedAnswer,
        lastUserInput: userInput.trim(),
        mistakeType: graded.mistakeType ?? "spelling",
      });
      persistLessonResume(activeEntry, safeIndex, session.solvedCompositeKeys);
      return;
    }

    const nextSolved = new Set(session.solvedCompositeKeys);
    writeSpellingAnswer(activeCompositeKey, userInput);
    nextSolved.add(activeCompositeKey);
    session.solvedCompositeKeys = nextSolved;
    setSolvedCompositeKeys(nextSolved);
    persistLessonResume(activeEntry, safeIndex, nextSolved);

    void resolveMistake({
      lessonId: activeEntry.lessonId,
      mode: "spelling",
      itemKey: activeItemKey,
      resolved: true,
    });

    const allItemsSolved =
      items.length > 0 &&
      items.every((entry) =>
        nextSolved.has(
          getCompositeItemKey(
            entry.lessonId,
            "spelling",
            getSpellingItemKey(entry.item)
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
    flushSession,
    items,
    persistLessonResume,
    preferences.strictSpelling,
    recordMistake,
    resolveMistake,
    safeIndex,
    userInput,
  ]);

  const canAdvance = result !== null && (result.isCorrect || revealed);
  const hasNext = safeIndex < items.length - 1;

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

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Shared hotkeys across all modes — NEVER hijack Tab or Shift+Tab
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

  const solvedCount = useMemo(
    () =>
      items.filter((entry) =>
        solvedCompositeKeys.has(
          getCompositeItemKey(
            entry.lessonId,
            "spelling",
            getSpellingItemKey(entry.item)
          )
        )
      ).length,
    [items, solvedCompositeKeys]
  );

  const progressPct =
    items.length > 0 ? Math.round((solvedCount / items.length) * 100) : 0;

  if (!activeEntry || !activeItem) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
        {emptyMessage}
      </div>
    );
  }

  const isCurrentSolved =
    activeCompositeKey !== null && solvedCompositeKeys.has(activeCompositeKey);

  const handleSpeedChange = (val: string) => {
    const parsed = Number(val);
    if (!Number.isNaN(parsed)) {
      activeController.setPlaybackRate(parsed);
    }
  };

  const rateValue =
    SPEED_OPTIONS.find((opt) => Math.abs(Number(opt.value) - playbackRate) < 0.01)
      ?.value ?? "1";

  return (
    <div className="flex flex-col gap-4 pb-20 md:pb-4">
      {(title || subtitle) && (
        <div className="flex flex-col gap-1">
          {title ? (
            <h2 className="font-heading text-lg font-bold text-foreground">
              {title}
            </h2>
          ) : null}
          {subtitle ? (
            <p className="text-sm text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>
      )}

      {/* Unified Spelling / Numbers Card */}
      <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-6">
        {/* Row 1: Navigation bar + solved progress + keyboard tooltip + speed */}
        <div className="flex flex-col gap-3 border-b border-border pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => navigateToIndex(safeIndex - 1, false)}
                disabled={safeIndex <= 0}
                aria-label="Previous item"
              >
                <ChevronLeft className="size-4" strokeWidth={1.75} />
              </Button>
              <span className="min-w-[54px] text-center text-sm font-semibold tabular-nums text-foreground">
                {safeIndex + 1} / {items.length}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => navigateToIndex(safeIndex + 1, false)}
                disabled={!hasNext}
                aria-label="Next item"
              >
                <ChevronRight className="size-4" strokeWidth={1.75} />
              </Button>

              <Badge variant="secondary" className="ml-1 font-medium">
                {formatSpellingKindLabel(activeItem.kind)}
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
              <span className="hidden text-[13px] tabular-nums text-muted-foreground sm:inline">
                {solvedCount}/{items.length} solved
              </span>

              <span className="group relative hidden items-center md:inline-flex">
                <button
                  type="button"
                  aria-label="Keyboard shortcuts: Ctrl+Space to replay, Ctrl+H for hint, Enter to check"
                  className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Keyboard className="size-4" strokeWidth={1.75} />
                </button>
                <span
                  role="tooltip"
                  className="pointer-events-none absolute top-full right-0 z-20 mt-1.5 hidden w-max rounded-lg border border-border bg-popover px-3 py-2 text-[13px] text-popover-foreground shadow-md group-hover:block group-focus-within:block"
                >
                  Ctrl+Space: Replay · Ctrl+H: Hint · Enter: Check
                </span>
              </span>

              <Select value={rateValue} onValueChange={handleSpeedChange}>
                <SelectTrigger
                  size="sm"
                  aria-label="Playback speed"
                  className="w-[78px] text-[13px] tabular-nums"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" align="end">
                  {SPEED_OPTIONS.map((opt) => (
                    <SelectItem
                      key={opt.value}
                      value={opt.value}
                      className="text-[13px] tabular-nums"
                    >
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <Progress value={progressPct} aria-label="Solved items progress" />
        </div>

        {/* Single short instruction */}
        <p className="text-[13px] text-muted-foreground">
          Listen and type the exact spelling or value you hear.
        </p>

        {/* Row 2: Inline player bar (no waveform peaks) */}
        <InlineSpellingPlayer
          controller={activeController}
          clip={activeClip}
          onEnsureSource={() => ensureAudioSource(activeEntry)}
          onPrev={() => navigateToIndex(safeIndex - 1, false)}
          onNext={() => navigateToIndex(safeIndex + 1, false)}
          canPrev={safeIndex > 0}
          canNext={hasNext}
        />

        {(() => {
          const contextSentence = findSpellingContextSentence(
            lessonSegments,
            activeItem
          );
          if (!contextSentence) return null;
          return (
            <p className="rounded-lg border border-border bg-secondary/40 px-3.5 py-2.5 text-[15px] leading-relaxed text-foreground">
              {contextSentence}
            </p>
          );
        })()}

        <Input
          ref={inputRef}
          type="text"
          value={userInput}
          onChange={handleInputChange}
          onKeyDown={handleInputKeyDown}
          placeholder="Type what you hear..."
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          className="h-11 font-mono text-base sm:text-sm"
        />

        {SPELLING_FORMAT_HINTS[activeItem.kind] ? (
          <p className="text-[13px] text-muted-foreground">
            {SPELLING_FORMAT_HINTS[activeItem.kind]}
          </p>
        ) : null}

        {hintNotice ? (
          <div className="flex items-center gap-2 rounded-lg border border-primary/20 bg-accent/60 px-3 py-2 text-xs text-accent-foreground">
            <Lightbulb className="size-3.5 shrink-0 text-primary" />
            <span>{hintNotice}</span>
          </div>
        ) : null}

        {result !== null && !shouldRecordMistake(result.errorCode) ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning-bg/70 px-3 py-2 text-xs font-medium text-warning-ink"
          >
            <AlertCircle className="size-4 shrink-0 text-warning" />
            <span>{result.feedbackMessage}</span>
          </div>
        ) : null}

        {result !== null && shouldRecordMistake(result.errorCode) ? (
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
                  Correct: {result.matchedAnswer ?? result.expectedAnswer}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-error">
                  <AlertCircle className="size-4" />
                  Check character differences
                </span>
              )}
            </div>

            {!result.isCorrect ? (
              <CharDiffView spans={result.charDiff} revealed={revealed} />
            ) : null}
          </div>
        ) : null}

        {revealed ? (
          <div className="rounded-lg border border-border bg-secondary/60 px-3 py-2.5 text-sm">
            <span className="mb-1 block text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              Expected Answer
            </span>
            <p className="font-semibold text-foreground">
              {activeItem.answer}
            </p>
          </div>
        ) : null}

        {/* Desktop actions */}
        <div className="hidden flex-wrap items-center justify-between gap-2 pt-1 md:flex">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleHint}
              className="gap-1.5"
            >
              <Lightbulb className="size-3.5" />
              Hint
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setRevealed((prev) => !prev)}
              className="gap-1.5"
            >
              {revealed ? (
                <>
                  <EyeOff className="size-3.5" />
                  Hide Answer
                </>
              ) : (
                <>
                  <Eye className="size-3.5" />
                  Show Answer
                </>
              )}
            </Button>
          </div>

          <Button
            type="button"
            size="default"
            onClick={() => handleCheckOrNext(true)}
            disabled={!canAdvance && userInput.trim().length === 0}
            className="min-w-[120px] gap-1.5"
          >
            {canAdvance ? (
              <>
                <span>{hasNext ? "Next Item" : "Finish Session"}</span>
                <ArrowRight className="size-4" />
              </>
            ) : (
              <span>Check</span>
            )}
          </Button>
        </div>

        {/* Mobile Show Answer */}
        <div className="flex items-center justify-between md:hidden">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setRevealed((prev) => !prev)}
            className="gap-1.5 px-2 text-xs"
          >
            {revealed ? (
              <>
                <EyeOff className="size-3.5" />
                Hide Answer
              </>
            ) : (
              <>
                <Eye className="size-3.5" />
                Show Answer
              </>
            )}
          </Button>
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
            className="h-10 gap-1 px-2 text-xs"
          >
            <Lightbulb className="size-3.5" />
            <span>Hint</span>
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={() => handleCheckOrNext(true)}
            disabled={!canAdvance && userInput.trim().length === 0}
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
