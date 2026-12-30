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
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Gauge,
  Loader2,
  Pause,
  Play,
  Repeat1,
  RotateCcw,
} from "lucide-react";
import { formatTime } from "@/components/player/formatTime";
import {
  useAudioSelector,
  type AudioController,
} from "@/components/player/useAudioController";
import { useStorage } from "@/components/storage/StorageProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { AudioClip } from "@/engine/audio";
import {
  gradeDictation,
  type DictationGradeResult,
} from "@/engine/grader";
import type { RecordLessonCompletionInput } from "@/engine/storage";
import type { IeltsListeningLesson } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ProgressiveHintView } from "./DictationDiffView";
import {
  DICTATION_PREFS_EVENT,
  DICTATION_SPEED_OPTIONS,
  STORAGE_KEY_SHOW_FULL,
  STORAGE_KEY_SHOW_IMMEDIATELY,
  readDictationUiPrefs,
  writeBooleanPref,
} from "./dictationPrefs";
import { LessonSettingsPopover } from "./LessonSettingsPopover";
import { LessonSidePanel } from "./LessonSidePanel";
import {
  clampIndex,
  findInitialItemIndex,
  getCompositeItemKey,
  getDictationItemKey,
  mapDictationMistakeType,
  readResumeState,
  shouldRecordMistake,
  writeResumeState,
  type SessionAttemptRecord,
} from "./uiHelpers";

export interface DictationWorkspaceProps {
  lesson: IeltsListeningLesson;
  initialItemKey?: string | null;
  controller: AudioController;
  onActiveSegmentIndexChange?: (segmentIndex: number) => void;
  onSegmentRevealed?: (segmentIndex: number) => void;
}

interface DictationSessionState {
  lessonId: string;
  totalSegmentsCount: number;
  activeSegmentKeys: string[];
  attempts: Map<string, SessionAttemptRecord>;
  solvedKeys: Set<string>;
  flushed: boolean;
  startMs: number;
  recordLessonCompletion: (
    input: RecordLessonCompletionInput
  ) => Promise<unknown>;
}

function flushDictationSession(session: DictationSessionState): boolean {
  if (session.flushed || session.attempts.size === 0) {
    return false;
  }
  session.flushed = true;

  const attempts = Array.from(session.attempts.values());
  const accuracySum = attempts.reduce((sum, item) => sum + item.accuracyPct, 0);
  const avgAccuracyPct = Math.round(accuracySum / attempts.length);

  const allActiveSolved =
    session.activeSegmentKeys.length > 0 &&
    session.activeSegmentKeys.every((key) => session.solvedKeys.has(key));

  const totalItems = session.totalSegmentsCount;
  const completedItems = allActiveSolved
    ? totalItems
    : Math.min(totalItems, session.solvedKeys.size);

  const elapsedMinutes =
    session.startMs > 0
      ? Math.max(1, Math.round((Date.now() - session.startMs) / 60000))
      : 1;

  void session.recordLessonCompletion({
    lessonId: session.lessonId,
    mode: "dictation",
    completedItems,
    totalItems,
    accuracyPct: avgAccuracyPct,
    minutesPracticed: elapsedMinutes,
  });

  return true;
}

const STORAGE_KEY_DICTATION_ANSWERS = "ielts-dictation:full-dictation-answers-v1";

function readDictationAnswers(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_DICTATION_ANSWERS);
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

function writeDictationAnswer(compositeKey: string, text: string): void {
  if (typeof window === "undefined") return;
  try {
    const map = readDictationAnswers();
    map[compositeKey] = text;
    window.localStorage.setItem(
      STORAGE_KEY_DICTATION_ANSWERS,
      JSON.stringify(map)
    );
  } catch {
    // ignore storage errors
  }
}

const SPEED_OPTIONS = DICTATION_SPEED_OPTIONS;

interface InlineClipPlayerProps {
  controller: AudioController;
  clip: AudioClip | null;
}

/**
 * Isolated player row that subscribes to high-frequency currentTime ticks
 * so the dictation textarea and grading state never re-render during playback.
 */
function InlineClipPlayer({
  controller,
  clip,
}: InlineClipPlayerProps) {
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

  // Handle looping when clip finishes
  useEffect(() => {
    if (!loop || !clip || !isSameClip) return;
    if (status === "paused" && currentTime >= clip.end - 0.08) {
      void controller.playClip(clip);
    }
  }, [loop, clip, isSameClip, status, currentTime, controller]);

  const handleTogglePlay = () => {
    if (!clip) return;
    if (isPlayingActive) {
      controller.pause();
      return;
    }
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
    void controller.playClip(clip);
  };

  const handleSeekBar = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!clip) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(
      0,
      Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))
    );
    const targetTime = clip.start + ratio * clipDuration;
    void controller.playClip({ ...clip, start: targetTime });
  };

  return (
    <div className="flex flex-col gap-2">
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

        {/* Thin scrubbable clip progress bar (replaces waveform peaks) */}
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
              void controller.playClip({
                ...clip,
                start: Math.min(clip.end, currentTime + 1),
              });
            } else if (e.key === "ArrowLeft") {
              e.preventDefault();
              void controller.playClip({
                ...clip,
                start: Math.max(clip.start, currentTime - 1),
              });
            }
          }}
          className="group relative flex h-5 min-w-[120px] flex-1 cursor-pointer items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-75"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Small icon controls (no duplicate prev/next arrows — nav row owns them) */}
        <div className="flex shrink-0 items-center gap-0.5">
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
            variant={loop ? "secondary" : "ghost"}
            size="icon-sm"
            onClick={() => setLoop((prev) => !prev)}
            aria-pressed={loop}
            aria-label={loop ? "Disable loop" : "Enable loop"}
            className={cn(
              loop && "bg-accent text-accent-foreground"
            )}
          >
            <Repeat1 className="size-4" strokeWidth={1.75} />
          </Button>
        </div>
      </div>

      {status === "error" ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900"
        >
          <span>Unable to play audio clip. Check your connection and retry.</span>
          {clip ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={handleReplay}
            >
              Retry
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function DictationWorkspace({
  lesson,
  initialItemKey = null,
  controller,
  onActiveSegmentIndexChange,
  onSegmentRevealed,
}: DictationWorkspaceProps) {
  const {
    preferences,
    updatePreferences,
    recordMistake,
    resolveMistake,
    recordLessonCompletion,
  } = useStorage();

  const playbackRate = useAudioSelector(controller, (s) => s.playbackRate);

  const activeSegments = useMemo(
    () => lesson.segments.filter((seg) => !seg.isInstruction),
    [lesson.segments]
  );

  const [selectedSegmentNumber, setSelectedSegmentNumber] = useState<number>(
    () => {
      const idx = findInitialItemIndex(
        activeSegments,
        initialItemKey,
        getDictationItemKey,
        0
      );
      return activeSegments[idx]?.index ?? 0;
    }
  );
  const [solvedKeys, setSolvedKeys] = useState<Set<string>>(() => new Set());
  const [userInput, setUserInput] = useState("");
  const [result, setResult] = useState<DictationGradeResult | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [segmentGridOpen, setSegmentGridOpen] = useState(false);
  const [uiPrefs, setUiPrefs] = useState(() => readDictationUiPrefs());

  useEffect(() => {
    const sync = () => setUiPrefs(readDictationUiPrefs());
    window.addEventListener(DICTATION_PREFS_EVENT, sync);
    return () => window.removeEventListener(DICTATION_PREFS_EVENT, sync);
  }, []);

  const showAnswerImmediately = uiPrefs.showAnswerImmediately;
  const showFullAnswer = uiPrefs.showFullAnswer;
  const replayKey = uiPrefs.replayKey;
  const playPauseKey = uiPrefs.playPauseKey;
  const wordSuggestions = uiPrefs.wordSuggestions;
  const showShortcutTips = uiPrefs.showShortcutTips;
  const autoPlayAudio = uiPrefs.autoPlayAudio;
  const autoNext = uiPrefs.autoNext;
  const [hintNotice, setHintNotice] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const activeSegmentsRef = useRef(activeSegments);
  const sessionRef = useRef<DictationSessionState>({
    lessonId: lesson.id,
    totalSegmentsCount: lesson.segments.length,
    activeSegmentKeys: [],
    attempts: new Map(),
    solvedKeys: new Set(),
    flushed: false,
    startMs: 0,
    recordLessonCompletion,
  });

  useEffect(() => {
    activeSegmentsRef.current = activeSegments;
    const session = sessionRef.current;
    session.totalSegmentsCount = lesson.segments.length;
    session.activeSegmentKeys = activeSegments.map(getDictationItemKey);
    session.recordLessonCompletion = recordLessonCompletion;
  }, [activeSegments, lesson.segments.length, recordLessonCompletion]);

  // Reset session state cleanly when switching lessons or deep-link targets;
  // flush previous lesson in cleanup before resetting for the next one.
  useEffect(() => {
    const session = sessionRef.current;
    session.lessonId = lesson.id;
    session.startMs = Date.now();
    session.attempts = new Map();
    session.flushed = false;

    const timer = window.setTimeout(() => {
      const resume = readResumeState(lesson.id, "dictation");
      const restoredSolved = new Set(resume?.solvedKeys ?? []);
      session.solvedKeys = restoredSolved;
      setSolvedKeys(restoredSolved);
      setUserInput("");
      setResult(null);
      setRevealed(false);
      setSkipped(false);
      setHintNotice(null);

      const segmentsNow = activeSegmentsRef.current;
      const nextIdx = findInitialItemIndex(
        segmentsNow,
        initialItemKey,
        getDictationItemKey,
        resume?.currentIndex ?? 0
      );
      const restoredSeg = segmentsNow[nextIdx];
      setSelectedSegmentNumber(restoredSeg?.index ?? 0);
      if (restoredSeg) {
        onActiveSegmentIndexChange?.(restoredSeg.index);
      }
      setUserInput("");
      setResult(null);
      setRevealed(false);
      setSkipped(false);
      setHintNotice(null);
    }, 0);

    return () => {
      window.clearTimeout(timer);
      flushDictationSession(session);
    };
  }, [lesson.id, initialItemKey]);

  useEffect(() => {
    const session = sessionRef.current;
    const handlePageHide = () => {
      flushDictationSession(session);
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      flushDictationSession(session);
    };
  }, []);

  const safeIndex = useMemo(() => {
    if (activeSegments.length === 0) {
      return 0;
    }
    const exactIdx = activeSegments.findIndex(
      (seg) => seg.index === selectedSegmentNumber
    );
    if (exactIdx >= 0) {
      return exactIdx;
    }
    const followingIdx = activeSegments.findIndex(
      (seg) => seg.index > selectedSegmentNumber
    );
    return followingIdx >= 0 ? followingIdx : activeSegments.length - 1;
  }, [activeSegments, selectedSegmentNumber]);

  const activeSegment = activeSegments[safeIndex] ?? null;
  const activeItemKey = activeSegment
    ? getDictationItemKey(activeSegment)
    : null;

  const activeClip = useMemo<AudioClip | null>(() => {
    if (!activeSegment) {
      return null;
    }
    return {
      id: getCompositeItemKey(
        lesson.id,
        "dictation",
        getDictationItemKey(activeSegment)
      ),
      start: activeSegment.start,
      end: activeSegment.end,
    };
  }, [activeSegment, lesson.id]);

  const flushSession = useCallback(() => {
    flushDictationSession(sessionRef.current);
  }, []);

  const persistCursor = useCallback(
    (nextIdx: number, nextSolved: ReadonlySet<string>) => {
      writeResumeState(lesson.id, "dictation", {
        currentIndex: nextIdx,
        solvedKeys: Array.from(nextSolved),
      });
    },
    [lesson.id]
  );

  const navigateToIndex = useCallback(
    (nextIdx: number, autoPlay: boolean) => {
      if (activeSegments.length === 0) {
        return;
      }
      const clamped = clampIndex(nextIdx, activeSegments.length);
      const nextSeg = activeSegments[clamped];
      if (!nextSeg) {
        return;
      }
      setSelectedSegmentNumber(nextSeg.index);
      onActiveSegmentIndexChange?.(nextSeg.index);
      setUserInput("");
      setResult(null);
      setRevealed(false);
      setSkipped(false);
      setHintNotice(null);
      persistCursor(clamped, sessionRef.current.solvedKeys);

      if (autoPlay) {
        void controller.playClip({
          id: getCompositeItemKey(
            lesson.id,
            "dictation",
            getDictationItemKey(nextSeg)
          ),
          start: nextSeg.start,
          end: nextSeg.end,
        });
      }

      window.requestAnimationFrame(() => {
        textareaRef.current?.focus();
      });
    },
    [activeSegments, controller, lesson.id, persistCursor, preferences.strictSpelling]
  );

  const onToggleSkip = useCallback(() => {
    const nextSkip = !preferences.skipInstructions;
    const currentSeg = activeSegment;
    const nextSegments = lesson.segments.filter(
      (seg) => !(nextSkip && seg.isInstruction)
    );

    let nextIndex = 0;
    if (currentSeg && nextSegments.length > 0) {
      const exactIdx = nextSegments.findIndex(
        (seg) => seg.index === currentSeg.index
      );
      if (exactIdx >= 0) {
        nextIndex = exactIdx;
      } else {
        const followingIdx = nextSegments.findIndex(
          (seg) => seg.index > currentSeg.index
        );
        nextIndex =
          followingIdx >= 0 ? followingIdx : Math.max(0, nextSegments.length - 1);
      }
    }

    const nextSeg = nextSegments[nextIndex];
    const segmentChanged =
      nextSeg !== undefined &&
      currentSeg !== null &&
      nextSeg.index !== currentSeg.index;

    if (nextSeg) {
      setSelectedSegmentNumber(nextSeg.index);
      onActiveSegmentIndexChange?.(nextSeg.index);
    }

    if (segmentChanged) {
      setUserInput("");
      setResult(null);
      setRevealed(false);
      setSkipped(false);
      setHintNotice(null);
      controller.pause();
    }

    persistCursor(nextIndex, sessionRef.current.solvedKeys);
    void updatePreferences({ skipInstructions: nextSkip });
  }, [
    activeSegment,
    controller,
    lesson.segments,
    persistCursor,
    preferences.skipInstructions,
    updatePreferences,
  ]);

  const handleCheck = useCallback(() => {
    if (!activeSegment) {
      return;
    }
    const graded = gradeDictation(activeSegment, userInput, {
      strictSpelling: preferences.strictSpelling,
    });
    setResult(graded);
    setHintNotice(null);

    if (!shouldRecordMistake(graded.errorCode)) {
      return;
    }

    const itemKey = getDictationItemKey(activeSegment);
    const compositeKey = getCompositeItemKey(lesson.id, "dictation", itemKey);
    const session = sessionRef.current;

    session.attempts.set(compositeKey, {
      lessonId: lesson.id,
      mode: "dictation",
      itemKey,
      isCorrect: graded.isCorrect,
      accuracyPct: graded.accuracyPct,
    });
    session.flushed = false;

    if (!graded.isCorrect) {
      void recordMistake({
        lessonId: lesson.id,
        mode: "dictation",
        itemKey,
        expectedAnswer: activeSegment.displayText,
        lastUserInput: userInput.trim(),
        mistakeType: mapDictationMistakeType(graded),
      });
      persistCursor(safeIndex, session.solvedKeys);
      return;
    }

    writeDictationAnswer(compositeKey, userInput);
    onSegmentRevealed?.(activeSegment.index);
    const nextSolved = new Set(session.solvedKeys);
    nextSolved.add(itemKey);
    session.solvedKeys = nextSolved;
    setSolvedKeys(nextSolved);
    persistCursor(safeIndex, nextSolved);

    void resolveMistake({
      lessonId: lesson.id,
      mode: "dictation",
      itemKey,
      resolved: true,
    });

    const allActiveSolved =
      activeSegments.length > 0 &&
      activeSegments.every((seg) => nextSolved.has(getDictationItemKey(seg)));
    if (allActiveSolved) {
      flushSession();
    }
  }, [
    activeSegment,
    activeSegments,
    flushSession,
    lesson.id,
    persistCursor,
    preferences.strictSpelling,
    recordMistake,
    resolveMistake,
    safeIndex,
    userInput,
  ]);

  const canAdvance =
    skipped || (result !== null && (result.isCorrect || revealed));
  const isCompletedState = skipped || Boolean(result?.isCorrect);
  const hasNext = safeIndex < activeSegments.length - 1;

  const handleSkip = useCallback(() => {
    if (!activeSegment) return;
    setSkipped(true);
    setRevealed(true);
    onSegmentRevealed?.(activeSegment.index);
    setHintNotice(null);
    setUserInput(activeSegment.displayText);
    setResult(
      gradeDictation(activeSegment, activeSegment.displayText, {
        strictSpelling: preferences.strictSpelling,
      })
    );
  }, [activeSegment, preferences.strictSpelling]);

  const handleRetrySegment = useCallback(() => {
    setSkipped(false);
    setRevealed(false);
    setResult(null);
    setHintNotice(null);
    setUserInput("");
    window.requestAnimationFrame(() => textareaRef.current?.focus());
  }, []);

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

  const handleInputChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    setUserInput(e.target.value);
    if (result !== null) {
      setResult(null);
    }
    if (hintNotice !== null) {
      setHintNotice(null);
    }
  };

  const handleTextareaKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape" && isCompletedState) {
      e.preventDefault();
      handleRetrySegment();
      return;
    }

    if (e.key === playPauseKey) {
      e.preventDefault();
      if (!activeClip) return;
      const snap = controller.getSnapshot();
      if (snap.status === "playing" && snap.activeClipId === activeClip.id) {
        controller.pause();
      } else {
        void controller.playClip(activeClip);
      }
      return;
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleCheckOrNext(autoPlayAudio);
    }
  };

  // Solo Replay modifier key (default: Ctrl tapped alone, never breaks Ctrl+C/V)
  useEffect(() => {
    let modifierDownAlone = false;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === replayKey && !e.repeat) {
        modifierDownAlone = true;
      } else if (e.key !== replayKey) {
        modifierDownAlone = false;
      }
    };
    const onKeyUp = (e: globalThis.KeyboardEvent) => {
      if (e.key === replayKey && modifierDownAlone) {
        modifierDownAlone = false;
        if (activeClip) {
          void controller.playClip(activeClip);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [activeClip, controller, replayKey]);

  // Auto-next after a short pause when answer is correct
  useEffect(() => {
    if (!autoNext || !result?.isCorrect || skipped || !hasNext) return;
    const timer = window.setTimeout(() => {
      navigateToIndex(safeIndex + 1, autoPlayAudio);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [autoNext, autoPlayAudio, hasNext, navigateToIndex, result?.isCorrect, safeIndex, skipped]);

  const revealedSegmentIndices = useMemo(() => {
    const set = new Set<number>();
    for (const seg of activeSegments) {
      if (solvedKeys.has(getDictationItemKey(seg))) {
        set.add(seg.index);
      }
    }
    if (
      activeSegment &&
      (revealed ||
        skipped ||
        result?.isCorrect ||
        (result !== null && !result.isCorrect && (showFullAnswer || showAnswerImmediately)))
    ) {
      set.add(activeSegment.index);
    }
    return set;
  }, [
    activeSegment,
    activeSegments,
    result,
    revealed,
    showAnswerImmediately,
    showFullAnswer,
    skipped,
    solvedKeys,
  ]);

  if (!activeSegment) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
        No dictation segments available for the current filter.
      </div>
    );
  }

  const isCurrentSolved =
    activeItemKey !== null && solvedKeys.has(activeItemKey);

  const handleSpeedChange = (val: string) => {
    const parsed = Number(val);
    if (!Number.isNaN(parsed)) {
      controller.setPlaybackRate(parsed);
    }
  };

  const rateValue =
    SPEED_OPTIONS.find((opt) => Math.abs(Number(opt.value) - playbackRate) < 0.01)
      ?.value ?? "1";

  return (
    <div className="pb-20 md:pb-4">
      {/* Single unified lesson card: 45% workspace left, 55% analysis right */}
      <div className="flex flex-col gap-6 rounded-xl border border-border bg-card p-4 sm:p-6 lg:grid lg:grid-cols-[9fr_11fr] lg:items-start lg:gap-8">
        {/* Left column (~45%): nav + player + textarea + actions */}
        <div className="flex min-w-0 flex-col gap-4">
        {/* Row 1: Navigation bar + playback speed */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => navigateToIndex(safeIndex - 1, autoPlayAudio)}
              disabled={safeIndex <= 0}
              aria-label="Previous segment"
            >
              <ChevronLeft className="size-4" strokeWidth={1.75} />
            </Button>
            <button
              type="button"
              onClick={() => setSegmentGridOpen(true)}
              aria-label="Open segment selector grid"
              className="min-w-[58px] cursor-pointer rounded-md px-2 py-1 text-center text-sm font-semibold tabular-nums text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {safeIndex + 1} / {activeSegments.length}
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => navigateToIndex(safeIndex + 1, autoPlayAudio)}
              disabled={!hasNext}
              aria-label="Next segment"
            >
              <ChevronRight className="size-4" strokeWidth={1.75} />
            </Button>

            {isCurrentSolved ? (
              <Badge
                variant="secondary"
                className="ml-1 gap-1 bg-success-bg text-success-ink"
              >
                <CheckCircle2 className="size-3" />
                Solved
              </Badge>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <LessonSettingsPopover />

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

        {/* Row 2: Inline player bar (isolated currentTime subscription) */}
        <InlineClipPlayer
          controller={controller}
          clip={activeClip}
        />

        {/* Row 3: Full-width typing area */}
        <textarea
          ref={textareaRef}
          id="dictation-textarea"
          rows={3}
          aria-label="Type what you hear"
          value={userInput}
          onChange={handleInputChange}
          onKeyDown={handleTextareaKeyDown}
          placeholder="Type what you hear..."
          autoComplete={wordSuggestions ? "on" : "off"}
          autoCorrect={wordSuggestions ? "on" : "off"}
          autoCapitalize={wordSuggestions ? "sentences" : "off"}
          spellCheck={wordSuggestions}
          className="w-full resize-y rounded-lg border border-input bg-background px-4 py-3 text-[18px] leading-relaxed text-foreground placeholder:text-subtle-ink transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        />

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
          <div className="flex max-h-[140px] flex-col gap-2 overflow-y-auto pr-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 font-semibold",
                  result.isCorrect ? "text-success" : "text-warning-ink"
                )}
              >
                {result.isCorrect ? (
                  <>
                    <CheckCircle2 className="size-4 text-success" />
                    {skipped ? "Skipped" : "Correct"}
                  </>
                ) : (
                  <>
                    <AlertTriangle className="size-4 text-warning" />
                    Incorrect
                  </>
                )}
              </span>
              <span className="tabular-nums text-muted-foreground">
                {result.matchedCount}/{result.totalExpectedCount} words ·{" "}
                {result.accuracyPct}%
              </span>
            </div>

            {!result.isCorrect && (showFullAnswer || showAnswerImmediately) ? (
              <ProgressiveHintView
                displayText={activeSegment.displayText}
                result={result}
                showFullAnswer={showFullAnswer}
              />
            ) : null}

            {!result.isCorrect ? (
              <div className="flex flex-wrap items-center gap-4 pt-0.5 text-[13px] text-muted-foreground">
                <label className="inline-flex cursor-pointer items-center gap-2 select-none hover:text-foreground">
                  <input
                    type="checkbox"
                    checked={showAnswerImmediately}
                    onChange={() =>
                      writeBooleanPref(
                        STORAGE_KEY_SHOW_IMMEDIATELY,
                        !showAnswerImmediately
                      )
                    }
                    className="size-4 rounded border-input accent-primary"
                  />
                  <span>Show answer immediately</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2 select-none hover:text-foreground">
                  <input
                    type="checkbox"
                    checked={showFullAnswer}
                    onChange={() =>
                      writeBooleanPref(STORAGE_KEY_SHOW_FULL, !showFullAnswer)
                    }
                    className="size-4 rounded border-input accent-primary"
                  />
                  <span>Show full answer</span>
                </label>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Desktop actions */}
        <div className="hidden items-center justify-between gap-2 pt-1 md:flex md:flex-nowrap">
          <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
            {!isCompletedState ? (
              <>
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
              </>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleRetrySegment}
                className="gap-1.5 text-muted-foreground"
              >
                <RotateCcw className="size-3.5" />
                Retry{showShortcutTips ? " (Esc)" : ""}
              </Button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
            {!isCompletedState ? (
              <Button
                type="button"
                variant="outline"
                size="default"
                onClick={handleSkip}
              >
                Skip
              </Button>
            ) : null}

            <Button
              type="button"
              size="default"
              onClick={() => handleCheckOrNext(true)}
              disabled={!canAdvance && userInput.trim().length === 0}
              className="min-w-[96px] gap-1.5"
            >
              {canAdvance ? (
                <>
                  <span>{hasNext ? "Next" : "Finish Session"}</span>
                  {showShortcutTips && hasNext ? (
                    <span className="text-[11px] opacity-80">Enter</span>
                  ) : null}
                  <ArrowRight className="size-4" />
                </>
              ) : (
                <span>Check{showShortcutTips ? " (Enter)" : ""}</span>
              )}
            </Button>
          </div>
        </div>

        {/* Mobile secondary row for Show Answer */}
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

        {/* Right column (~60%): Translation + Pronunciation inside the same card */}
        <LessonSidePanel
          sentenceText={activeSegment.displayText}
          unlocked={revealed || skipped || Boolean(result?.isCorrect)}
        />
      </div>

      {/* Segment selector grid dialog */}
      <Dialog open={segmentGridOpen} onOpenChange={setSegmentGridOpen}>
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle>Jump to segment</DialogTitle>
          </DialogHeader>
          <div className="grid max-h-[340px] grid-cols-6 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-8">
            {activeSegments.map((seg, idx) => {
              const isActive = idx === safeIndex;
              const isSolved = solvedKeys.has(getDictationItemKey(seg));
              return (
                <button
                  key={seg.index}
                  type="button"
                  onClick={() => {
                    navigateToIndex(idx, autoPlayAudio);
                    setSegmentGridOpen(false);
                  }}
                  className={cn(
                    "flex h-9 cursor-pointer items-center justify-center rounded-md border text-[13px] font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isActive
                      ? "border-primary bg-primary text-primary-foreground"
                      : isSolved
                        ? "border-success/40 bg-success-bg/70 text-success-ink hover:bg-success-bg"
                        : "border-border bg-background text-foreground hover:border-primary/40 hover:bg-secondary"
                  )}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>

      {/* Mobile sticky action bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 px-3 py-2 backdrop-blur md:hidden">
        <div className="mx-auto grid max-w-[820px] grid-cols-3 gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              if (activeClip) {
                void controller.playClip(activeClip);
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
            onClick={() => controller.cyclePlaybackRate()}
            className="h-10 gap-1 px-2 text-[13px] tabular-nums"
          >
            <Gauge className="size-3.5" />
            <span>{playbackRate}x</span>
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
