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
  useAudioSelector,
  type AudioController,
} from "@/components/player/useAudioController";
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
  gradeAnswerOnly,
  gradeDictation,
  type AnswerOnlyGradeResult,
  type DictationGradeResult,
} from "@/engine/grader";
import type {
  AnswerItem,
  DictationSegment,
  IeltsListeningLesson,
} from "@/lib/types";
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
  formatDistractorPatternLabel,
  getAnswerItemKey,
  isChoiceQuestion,
  shouldRecordMistake,
} from "./uiHelpers";

function parseOptionEntry(option: string): { key: string; body: string } {
  const trimmed = option.trim();
  const match = /^([A-Za-z0-9]{1,3})[.):]\s+(.+)$/.exec(trimmed);
  if (match?.[1] && match[2]) {
    return { key: match[1].toUpperCase(), body: match[2] };
  }
  return { key: trimmed.slice(0, 1).toUpperCase(), body: trimmed };
}

export interface AnswerDictationWorkspaceProps {
  lesson: IeltsListeningLesson;
  initialItemKey?: string | null;
  controller: AudioController;
}

const STORAGE_KEY_ANSWER_DICTATION_STATE =
  "ielts-dictation:answer-dictation-state-v1";

interface SavedAnswerDictationItem {
  dictationText: string;
  answerText: string;
  dictationDone: boolean;
  answerCorrect: boolean;
}

type SavedAnswerDictationMap = Record<string, SavedAnswerDictationItem>;

function readSavedStateMap(): SavedAnswerDictationMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_ANSWER_DICTATION_STATE);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as SavedAnswerDictationMap;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

function writeSavedStateItem(
  compositeKey: string,
  value: SavedAnswerDictationItem
): void {
  if (typeof window === "undefined") return;
  try {
    const current = readSavedStateMap();
    current[compositeKey] = value;
    window.localStorage.setItem(
      STORAGE_KEY_ANSWER_DICTATION_STATE,
      JSON.stringify(current)
    );
  } catch {
    // ignore storage errors
  }
}

const SPEED_OPTIONS = DICTATION_SPEED_OPTIONS;

interface MatchingSentence {
  segment: DictationSegment;
  displayText: string;
  start: number;
  end: number;
  tokens: DictationSegment["tokens"];
}

/**
 * Finds the shortest spoken segment(s) covering the answer window so the learner
 * dictates the exact sentence where the answer (and optional trap) is heard.
 */
function findMatchingSentence(
  lesson: IeltsListeningLesson,
  item: AnswerItem
): MatchingSentence {
  const nonInstruction = lesson.segments.filter((s) => !s.isInstruction);
  const pool = nonInstruction.length > 0 ? nonInstruction : lesson.segments;

  const anchorTime = item.distractor?.answerTime ?? (item.windowStart + item.windowEnd) / 2;

  // Prefer segment whose span contains the anchor time
  let best = pool.find((s) => s.start <= anchorTime && anchorTime <= s.end);

  if (!best) {
    // Fallback to maximum overlap with [windowStart, windowEnd]
    let bestOverlap = -1;
    for (const seg of pool) {
      const overlap =
        Math.min(seg.end, item.windowEnd) - Math.max(seg.start, item.windowStart);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        best = seg;
      }
    }
  }

  if (!best) {
    const fallbackText = item.acceptedAnswers[0] ?? "";
    const fallbackSeg: DictationSegment = {
      index: 0,
      speaker: "A",
      isInstruction: false,
      start: item.windowStart,
      end: item.windowEnd,
      displayText: fallbackText,
      tokens: [],
    };
    return {
      segment: fallbackSeg,
      displayText: fallbackText,
      start: item.windowStart,
      end: item.windowEnd,
      tokens: [],
    };
  }

  return {
    segment: best,
    displayText: best.displayText,
    start: best.start,
    end: best.end,
    tokens: best.tokens,
  };
}

/**
 * Highlights distractor trap text inside a sentence transcript without regex injection.
 */
function HighlightedTrapSentence({
  sentence,
  trapText,
}: {
  sentence: string;
  trapText: string;
}) {
  const trimmedTrap = trapText.trim();
  if (!trimmedTrap) {
    return <span className="text-foreground">{sentence}</span>;
  }

  const lowerSentence = sentence.toLowerCase();
  const lowerTrap = trimmedTrap.toLowerCase();
  const idx = lowerSentence.indexOf(lowerTrap);

  if (idx === -1) {
    return <span className="text-foreground">{sentence}</span>;
  }

  const before = sentence.slice(0, idx);
  const match = sentence.slice(idx, idx + trimmedTrap.length);
  const after = sentence.slice(idx + trimmedTrap.length);

  return (
    <span className="text-foreground">
      {before}
      <mark className="rounded bg-warning-bg px-1 py-0.5 font-medium text-warning-ink underline decoration-warning decoration-2">
        {match}
      </mark>
      {after}
    </span>
  );
}

interface InlineClipPlayerProps {
  controller: AudioController;
  clip: AudioClip | null;
  onPrev: () => void;
  onNext: () => void;
  canPrev: boolean;
  canNext: boolean;
}

function InlineClipPlayer({
  controller,
  clip,
  onPrev,
  onNext,
  canPrev,
  canNext,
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
          aria-label="Previous question"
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
          aria-label="Next question"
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

export function AnswerDictationWorkspace({
  lesson,
  initialItemKey = null,
  controller,
}: AnswerDictationWorkspaceProps) {
  const { preferences, recordMistake, resolveMistake, recordLessonCompletion } =
    useStorage();
  const playbackRate = useAudioSelector(controller, (s) => s.playbackRate);

  const items = lesson.answerItems;

  const initialIdx = useMemo(() => {
    if (!initialItemKey) return 0;
    const found = items.findIndex(
      (item) => getAnswerItemKey(item) === initialItemKey
    );
    return found >= 0 ? found : 0;
  }, [initialItemKey, items]);

  const [currentIndex, setCurrentIndex] = useState(initialIdx);
  const safeIndex = clampIndex(currentIndex, items.length);
  const activeItem = items[safeIndex] ?? null;

  const [dictationInput, setDictationInput] = useState("");
  const [dictationResult, setDictationResult] =
    useState<DictationGradeResult | null>(null);
  const [dictationRevealed, setDictationRevealed] = useState(false);
  const [dictationHint, setDictationHint] = useState<string | null>(null);

  const [answerInput, setAnswerInput] = useState("");
  const [answerResult, setAnswerResult] =
    useState<AnswerOnlyGradeResult | null>(null);
  const [answerRevealed, setAnswerRevealed] = useState(false);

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

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const answerInputRef = useRef<HTMLInputElement | null>(null);
  const sessionStartRef = useRef<number>(0);

  const sentence = useMemo(
    () => (activeItem ? findMatchingSentence(lesson, activeItem) : null),
    [lesson, activeItem]
  );

  const activeClip = useMemo<AudioClip | null>(() => {
    if (!activeItem || !sentence) return null;
    return {
      id: `answer-dictation:${lesson.id}:${activeItem.questionNumber}`,
      start: sentence.start,
      end: sentence.end,
    };
  }, [activeItem, lesson.id, sentence]);

  const compositeKey = activeItem
    ? `${lesson.id}::answer_only::${getAnswerItemKey(activeItem)}`
    : null;

  // Start every question fresh so saved answers never spoil the current attempt
  useEffect(() => {
    if (sessionStartRef.current === 0) {
      sessionStartRef.current = Date.now();
    }
    const timer = window.setTimeout(() => {
      setDictationInput("");
      setDictationResult(null);
      setDictationRevealed(false);
      setDictationHint(null);
      setAnswerInput("");
      setAnswerResult(null);
      setAnswerRevealed(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [compositeKey]);

  const isChoice = activeItem ? isChoiceQuestion(activeItem) : false;
  const isDictationDone =
    (dictationResult !== null && dictationResult.isCorrect) || dictationRevealed;
  const isAnswerDone =
    (answerResult !== null && answerResult.isCorrect) || answerRevealed;
  const hasNext = safeIndex < items.length - 1;

  const navigateToIndex = useCallback(
    (nextIdx: number, autoPlay: boolean) => {
      const clamped = clampIndex(nextIdx, items.length);
      setCurrentIndex(clamped);
      const targetItem = items[clamped];
      if (autoPlay && targetItem) {
        const targetSentence = findMatchingSentence(lesson, targetItem);
        void controller.playClip({
          id: `answer-dictation:${lesson.id}:${targetItem.questionNumber}`,
          start: targetSentence.start,
          end: targetSentence.end,
        });
      }
    },
    [controller, items, lesson]
  );

  const handleCheckDictation = useCallback(() => {
    if (!activeItem || !sentence || !compositeKey) return;
    if (dictationInput.trim().length === 0) return;

    const graded = gradeDictation(sentence.segment, dictationInput, {
      strictSpelling: preferences.strictSpelling,
    });
    setDictationResult(graded);
    setDictationHint(null);

    const saved = readSavedStateMap()[compositeKey];
    writeSavedStateItem(compositeKey, {
      dictationText: dictationInput,
      answerText: saved?.answerText ?? answerInput,
      dictationDone: graded.isCorrect,
      answerCorrect: saved?.answerCorrect ?? false,
    });

    if (graded.isCorrect) {
      window.setTimeout(() => answerInputRef.current?.focus(), 60);
    }
  }, [
    activeItem,
    answerInput,
    compositeKey,
    dictationInput,
    preferences.strictSpelling,
    sentence,
  ]);

  const handleCheckAnswer = useCallback(() => {
    if (!activeItem || !compositeKey) return;
    if (answerInput.trim().length === 0) return;

    const graded = gradeAnswerOnly(activeItem, answerInput, {
      strictSpelling: preferences.strictSpelling,
      mode: activeItem.distractor ? "distractor" : "answer_only",
    });
    setAnswerResult(graded);

    const itemKey = getAnswerItemKey(activeItem);
    const saved = readSavedStateMap()[compositeKey];
    writeSavedStateItem(compositeKey, {
      dictationText: dictationInput || saved?.dictationText || "",
      answerText: answerInput,
      dictationDone: true,
      answerCorrect: graded.isCorrect,
    });

    if (!graded.isCorrect && shouldRecordMistake(graded.errorCode)) {
      void recordMistake({
        lessonId: lesson.id,
        mode: activeItem.distractor ? "distractor" : "answer_only",
        itemKey,
        expectedAnswer: activeItem.acceptedAnswers[0] ?? "",
        lastUserInput: answerInput.trim(),
        mistakeType: activeItem.distractor ? "distractor" : "word_limit",
      });
    } else if (graded.isCorrect) {
      void resolveMistake({
        lessonId: lesson.id,
        mode: activeItem.distractor ? "distractor" : "answer_only",
        itemKey,
        resolved: true,
      });

      const allMap = readSavedStateMap();
      const solvedTotal = items.filter(
        (it) =>
          allMap[`${lesson.id}::answer_only::${getAnswerItemKey(it)}`]
            ?.answerCorrect
      ).length;
      const elapsedMinutes =
        sessionStartRef.current > 0
          ? Math.max(1, Math.round((Date.now() - sessionStartRef.current) / 60000))
          : 1;
      void recordLessonCompletion({
        lessonId: lesson.id,
        mode: "answer_only",
        completedItems: solvedTotal,
        totalItems: items.length,
        accuracyPct:
          items.length > 0 ? Math.round((solvedTotal / items.length) * 100) : 0,
        minutesPracticed: elapsedMinutes,
      });
    }
  }, [
    activeItem,
    answerInput,
    compositeKey,
    dictationInput,
    items,
    lesson.id,
    preferences.strictSpelling,
    recordLessonCompletion,
    recordMistake,
    resolveMistake,
  ]);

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

  const handleGlobalKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === playPauseKey) {
      e.preventDefault();
      if (!activeClip) return;
      const snap = controller.getSnapshot();
      if (snap.status === "playing" && snap.activeClipId === activeClip.id) {
        controller.pause();
      } else {
        void controller.playClip(activeClip);
      }
    }
  };

  const handleTextareaKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    handleGlobalKeyDown(e);
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!isDictationDone) {
        handleCheckDictation();
      }
    }
  };

  const handleAnswerKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    handleGlobalKeyDown(e);
    if (e.key === "Enter") {
      e.preventDefault();
      if (isAnswerDone && hasNext) {
        navigateToIndex(safeIndex + 1, autoPlayAudio);
      } else {
        handleCheckAnswer();
      }
    }
  };

  const handleSpeedChange = (val: string) => {
    const parsed = Number(val);
    if (!Number.isNaN(parsed)) {
      controller.setPlaybackRate(parsed);
    }
  };

  const rateValue =
    SPEED_OPTIONS.find((opt) => Math.abs(Number(opt.value) - playbackRate) < 0.01)
      ?.value ?? "1";

  const nonInstructionSegments = useMemo(
    () => lesson.segments.filter((s) => !s.isInstruction),
    [lesson.segments]
  );

  const revealedSegmentIndices = useMemo(() => {
    const set = new Set<number>();
    if (isDictationDone && sentence) {
      set.add(sentence.segment.index);
    }
    return set;
  }, [isDictationDone, sentence]);

  if (!activeItem || !sentence) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
        No answer dictation questions available for this lesson.
      </div>
    );
  }

  const checkDictationDisabled =
    !isDictationDone && dictationInput.trim().length === 0;
  const checkAnswerDisabled =
    !isAnswerDone && answerInput.trim().length === 0;

  return (
    <div className="pb-16 md:pb-4">
      {/* Single unified Answer Dictation card: top 50/50 row + full-width analysis below */}
      <div className="flex flex-col gap-6 rounded-xl border border-border bg-card p-4 sm:p-6">
        <div className="flex flex-col gap-6 lg:grid lg:grid-cols-2 lg:items-start lg:gap-8">
          <div className="flex min-w-0 flex-col gap-4">
        {/* Row 1: Navigation bar + playback speed */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => navigateToIndex(safeIndex - 1, false)}
              disabled={safeIndex <= 0}
              aria-label="Previous question"
            >
              <ChevronLeft className="size-4" strokeWidth={1.75} />
            </Button>
            <span className="min-w-[58px] text-center text-sm font-semibold tabular-nums text-foreground">
              {safeIndex + 1} / {items.length}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => navigateToIndex(safeIndex + 1, false)}
              disabled={!hasNext}
              aria-label="Next question"
            >
              <ChevronRight className="size-4" strokeWidth={1.75} />
            </Button>

            {isAnswerDone ? (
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

        {/* Short one-line instruction */}
        <p className="text-[13px] text-muted-foreground">
          Listen, transcribe the sentence with the answer, then answer Question{" "}
          {activeItem.questionNumber}.
        </p>

        {/* Row 2: Inline player bar */}
        <InlineClipPlayer
          controller={controller}
          clip={activeClip}
          onPrev={() => navigateToIndex(safeIndex - 1, false)}
          onNext={() => navigateToIndex(safeIndex + 1, false)}
          canPrev={safeIndex > 0}
          canNext={hasNext}
        />

        {/* Step 1: Sentence dictation */}
        <div className="flex flex-col gap-3">
          <textarea
            ref={textareaRef}
            id="answer-dictation-textarea"
            rows={3}
            aria-label="Type the full sentence containing the answer"
            value={dictationInput}
            onChange={(e: ChangeEvent<HTMLTextAreaElement>) => {
              setDictationInput(e.target.value);
              if (dictationResult !== null) {
                setDictationResult(null);
              }
              if (dictationHint !== null) {
                setDictationHint(null);
              }
            }}
            onKeyDown={handleTextareaKeyDown}
            placeholder="Type what you hear..."
            autoComplete={wordSuggestions ? "on" : "off"}
            autoCorrect={wordSuggestions ? "on" : "off"}
            autoCapitalize={wordSuggestions ? "sentences" : "off"}
            spellCheck={wordSuggestions}
            className="w-full resize-y rounded-lg border border-input bg-background px-4 py-3 text-[18px] leading-relaxed text-foreground placeholder:text-subtle-ink transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />

          {dictationResult !== null &&
          shouldRecordMistake(dictationResult.errorCode) ? (
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 font-semibold",
                    dictationResult.isCorrect
                      ? "text-success"
                      : "text-warning-ink"
                  )}
                >
                  {dictationResult.isCorrect ? (
                    <>
                      <CheckCircle2 className="size-4 text-success" />
                      Correct
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="size-4 text-warning" />
                      Incorrect
                    </>
                  )}
                </span>
                <span className="tabular-nums text-muted-foreground">
                  {dictationResult.matchedCount}/
                  {dictationResult.totalExpectedCount} words ·{" "}
                  {dictationResult.accuracyPct}%
                </span>
              </div>

              {!dictationResult.isCorrect &&
              (showFullAnswer || showAnswerImmediately) ? (
                <ProgressiveHintView
                  displayText={sentence.displayText}
                  result={dictationResult}
                  showFullAnswer={showFullAnswer}
                />
              ) : null}

              {!dictationResult.isCorrect ? (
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

          {/* Step 1 Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setDictationRevealed((prev) => !prev)}
                className="gap-1.5"
              >
                {dictationRevealed ? (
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

            {!isDictationDone ? (
              <Button
                type="button"
                size="default"
                onClick={handleCheckDictation}
                disabled={checkDictationDisabled}
                className="min-w-[120px]"
              >
                Check
              </Button>
            ) : null}
          </div>
        </div>
        </div>

        {/* Right 50%: Step 2 question & options (unlocked after dictation) */}
        <div className="flex min-w-0 flex-col gap-3">
        {isDictationDone ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[15px] font-semibold text-foreground">
                Q{activeItem.questionNumber}. {activeItem.promptWithBlank}
              </h3>
              {activeItem.wordLimit ? (
                <Badge variant="outline" className="text-[13px] font-normal">
                  {activeItem.wordLimit.label}
                </Badge>
              ) : null}
            </div>

            {isChoice && activeItem.options && activeItem.options.length > 0 ? (
              <div className="grid grid-cols-1 gap-2" role="radiogroup">
                {activeItem.options.map((opt) => {
                  const parsed = parseOptionEntry(opt);
                  const selected =
                    answerInput.trim().toLowerCase() ===
                      parsed.key.toLowerCase() ||
                    answerInput.trim().toLowerCase() === opt.trim().toLowerCase();

                  return (
                    <button
                      key={opt}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => {
                        setAnswerInput(parsed.key);
                        if (answerResult !== null) {
                          setAnswerResult(null);
                        }
                      }}
                      className={cn(
                        "flex cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-left text-[15px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selected
                          ? "border-primary bg-accent/60 text-accent-foreground"
                          : "border-border bg-background text-foreground hover:border-primary/40 hover:bg-secondary/40"
                      )}
                    >
                      <span
                        className={cn(
                          "flex size-6 shrink-0 items-center justify-center rounded-md text-[13px] font-semibold",
                          selected
                            ? "bg-primary text-primary-foreground"
                            : "bg-secondary text-muted-foreground"
                        )}
                      >
                        {parsed.key}
                      </span>
                      <span>{parsed.body}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <Input
                ref={answerInputRef}
                type="text"
                value={answerInput}
                onChange={(e) => {
                  setAnswerInput(e.target.value);
                  if (answerResult !== null) {
                    setAnswerResult(null);
                  }
                }}
                onKeyDown={handleAnswerKeyDown}
                placeholder="Type your final exam answer..."
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                className="h-11 text-[16px]"
              />
            )}

            {answerResult !== null &&
            !shouldRecordMistake(answerResult.errorCode) ? (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning-bg/70 px-3 py-2 text-[13px] font-medium text-warning-ink"
              >
                <AlertCircle className="size-4 shrink-0 text-warning" />
                <span>{answerResult.feedbackMessage}</span>
              </div>
            ) : null}

            {answerResult !== null &&
            shouldRecordMistake(answerResult.errorCode) ? (
              <div className="flex flex-col gap-2">
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 text-[13px] font-semibold",
                    answerResult.isCorrect ? "text-success" : "text-warning-ink"
                  )}
                >
                  {answerResult.isCorrect ? (
                    <>
                      <CheckCircle2 className="size-4 text-success" />
                      Correct: {answerResult.matchedAnswer ?? answerResult.expectedAnswer}
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="size-4 text-warning" />
                      Incorrect — try again
                    </>
                  )}
                </span>

                {/* Distractor highlight + one-line explanation */}
                {activeItem.distractor ? (
                  <div className="flex flex-col gap-1.5 rounded-lg border border-warning/30 bg-warning-bg/40 px-3.5 py-2.5 text-[14px]">
                    <div className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-warning-ink">
                      <AlertTriangle className="size-3.5 text-warning" />
                      <span>
                        Trap ({formatDistractorPatternLabel(activeItem.distractor.pattern)})
                      </span>
                    </div>
                    <p className="leading-relaxed">
                      <HighlightedTrapSentence
                        sentence={sentence.displayText}
                        trapText={activeItem.distractor.trapText}
                      />
                    </p>
                    {activeItem.distractor.explanation ? (
                      <p className="text-[13px] text-muted-foreground">
                        {activeItem.distractor.explanation}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            {answerRevealed && !answerResult?.isCorrect ? (
              <div className="rounded-lg border border-border bg-secondary/60 px-3.5 py-2 text-[14px] font-medium text-foreground">
                Answer: {activeItem.acceptedAnswers[0]}
              </div>
            ) : null}

            {/* Step 2 Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setAnswerRevealed((prev) => !prev)}
                className="gap-1.5"
              >
                {answerRevealed ? (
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

              <Button
                type="button"
                size="default"
                onClick={() => {
                  if (isAnswerDone) {
                    if (hasNext) {
                      navigateToIndex(safeIndex + 1, true);
                    }
                  } else {
                    handleCheckAnswer();
                  }
                }}
                disabled={checkAnswerDisabled}
                className="min-w-[120px] gap-1.5"
              >
                {isAnswerDone ? (
                  <>
                    <span>{hasNext ? "Next" : "Done"}</span>
                    <ArrowRight className="size-4" />
                  </>
                ) : (
                  <span>Check{showShortcutTips ? " (Enter)" : ""}</span>
                )}
              </Button>
            </div>
          </div>
        ) : null}
        </div>
        </div>

        {/* Full-width bottom row: Translation + Pronunciation after dictation */}
        {isDictationDone ? (
          <div className="border-t border-border pt-5">
            <LessonSidePanel
              sentenceText={sentence.displayText}
              unlocked={isDictationDone}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
