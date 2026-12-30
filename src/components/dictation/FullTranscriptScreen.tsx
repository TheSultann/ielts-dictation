"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Pause,
  Play,
} from "lucide-react";
import { formatTime } from "@/components/player/formatTime";
import {
  useAudioSelector,
  type AudioController,
} from "@/components/player/useAudioController";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { IeltsListeningLesson } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  DICTATION_PREFS_EVENT,
  TRANSLATION_LANGUAGES,
  readTranslationLang,
  translateEnglishText,
  writeTranslationLang,
} from "./dictationPrefs";

export interface FullTranscriptScreenProps {
  lesson: IeltsListeningLesson;
  controller: AudioController;
  skipInstructions: boolean;
  activeSegmentIndex: number;
  onActiveSegmentIndexChange: (segmentIndex: number) => void;
  revealedSegmentIndices?: ReadonlySet<number>;
}

export function FullTranscriptScreen({
  lesson,
  controller,
  activeSegmentIndex,
  onActiveSegmentIndexChange,
  revealedSegmentIndices,
}: FullTranscriptScreenProps) {
  const segments = useMemo(
    () => lesson.segments.filter((s) => !s.isInstruction),
    [lesson.segments]
  );

  const safeIdx = useMemo(() => {
    if (segments.length === 0) return 0;
    const exact = segments.findIndex((s) => s.index === activeSegmentIndex);
    return exact >= 0 ? exact : 0;
  }, [activeSegmentIndex, segments]);

  const activeSegment = segments[safeIdx] ?? null;

  const [translationLang, setTranslationLang] = useState<string>(() =>
    readTranslationLang()
  );
  const [repeat, setRepeat] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [translation, setTranslation] = useState<string | null>(null);
  const [translating, setTranslating] = useState(false);

  const currentTime = useAudioSelector(controller, (s) => s.currentTime);
  const status = useAudioSelector(controller, (s) => s.status);
  const activeClipId = useAudioSelector(controller, (s) => s.activeClipId);

  const activeItemRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sync = () => setTranslationLang(readTranslationLang());
    window.addEventListener(DICTATION_PREFS_EVENT, sync);
    return () => window.removeEventListener(DICTATION_PREFS_EVENT, sync);
  }, []);

  // Auto-scroll right list to current segment when enabled
  useEffect(() => {
    if (!autoScroll) return;
    activeItemRef.current?.scrollIntoView({
      block: "nearest",
      behavior: "smooth",
    });
  }, [autoScroll, safeIdx]);

  // Translate current segment sentence (cached in localStorage)
  useEffect(() => {
    if (!activeSegment) return;
    let cancelled = false;
    let resolved = false;
    const startTimer = window.setTimeout(() => {
      if (!cancelled && !resolved) {
        setTranslating(true);
        setTranslation(null);
      }
    }, 0);

    void translateEnglishText(activeSegment.displayText, translationLang).then(
      (res) => {
        resolved = true;
        window.clearTimeout(startTimer);
        if (!cancelled) {
          setTranslation(res);
          setTranslating(false);
        }
      }
    );

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
    };
  }, [activeSegment, translationLang]);

  // Repeat current segment if checkbox is enabled
  useEffect(() => {
    if (!repeat || !activeSegment) return;
    const clipId = `transcript:${lesson.id}:${activeSegment.index}`;
    if (
      activeClipId === clipId &&
      status === "paused" &&
      currentTime >= activeSegment.end - 0.08
    ) {
      void controller.playClip({
        id: clipId,
        start: activeSegment.start,
        end: activeSegment.end,
      });
    }
  }, [repeat, activeSegment, activeClipId, status, currentTime, lesson.id, controller]);

  const playSegment = useCallback(
    (idx: number) => {
      const seg = segments[idx];
      if (!seg) return;
      onActiveSegmentIndexChange(seg.index);
      void controller.playClip({
        id: `transcript:${lesson.id}:${seg.index}`,
        start: seg.start,
        end: seg.end,
      });
    },
    [controller, lesson.id, onActiveSegmentIndexChange, segments]
  );

  const togglePlayCurrent = useCallback(() => {
    if (!activeSegment) return;
    const clipId = `transcript:${lesson.id}:${activeSegment.index}`;
    if (status === "playing" && activeClipId === clipId) {
      controller.pause();
      return;
    }
    const resumeCurrent =
      activeClipId === clipId &&
      status === "paused" &&
      currentTime >= activeSegment.start &&
      currentTime < activeSegment.end - 0.05;

    if (resumeCurrent) {
      void controller.resume();
    } else {
      void controller.playClip({
        id: clipId,
        start: activeSegment.start,
        end: activeSegment.end,
      });
    }
  }, [activeClipId, activeSegment, controller, currentTime, lesson.id, status]);

  const goPrev = useCallback(() => {
    if (safeIdx > 0) {
      const prev = segments[safeIdx - 1];
      if (prev) onActiveSegmentIndexChange(prev.index);
    }
  }, [onActiveSegmentIndexChange, safeIdx, segments]);

  const goNext = useCallback(() => {
    if (safeIdx < segments.length - 1) {
      const next = segments[safeIdx + 1];
      if (next) onActiveSegmentIndexChange(next.index);
    }
  }, [onActiveSegmentIndexChange, safeIdx, segments]);

  // Keyboard shortcuts: Space = play/pause, ArrowLeft / ArrowRight = prev/next
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") {
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        togglePlayCurrent();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goNext();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [goNext, goPrev, togglePlayCurrent]);

  if (!activeSegment) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
        No transcript segments available for this lesson.
      </div>
    );
  }

  const totalDuration = Math.max(0.01, lesson.durationSec);
  const progressPct = Math.max(
    0,
    Math.min(100, (currentTime / totalDuration) * 100)
  );
  const isPlayingCurrent =
    status === "playing" &&
    activeClipId === `transcript:${lesson.id}:${activeSegment.index}`;

  const handleSeekFullAudio = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(
      0,
      Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))
    );
    const targetSec = ratio * totalDuration;
    const matchIdx = segments.findIndex(
      (s) => s.start <= targetSec && targetSec <= s.end
    );
    if (matchIdx >= 0 && segments[matchIdx]) {
      onActiveSegmentIndexChange(segments[matchIdx].index);
      void controller.playClip({
        id: `transcript:${lesson.id}:${segments[matchIdx].index}`,
        start: targetSec,
        end: segments[matchIdx].end,
      });
    } else {
      void controller.playClip({
        id: `transcript:${lesson.id}:full`,
        start: targetSec,
        end: totalDuration,
      });
    }
  };

  const isSegmentRevealed = (segIndex: number) =>
    revealedSegmentIndices ? revealedSegmentIndices.has(segIndex) : false;

  const isActiveRevealed = isSegmentRevealed(activeSegment.index);

  return (
    <div className="rounded-xl border border-border bg-card p-4 sm:p-6">
      {/* Top bar: language selector + Repeat checkbox */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <span className="text-[13px] text-muted-foreground">Translation:</span>
          <Select
            value={translationLang}
            onValueChange={(lang) => {
              setTranslationLang(lang);
              writeTranslationLang(lang);
            }}
          >
            <SelectTrigger
              size="sm"
              aria-label="Translation language"
              className="w-[180px] text-[13px]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {TRANSLATION_LANGUAGES.map((lang) => (
                <SelectItem key={lang.code} value={lang.code}>
                  {lang.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-foreground select-none">
          <input
            type="checkbox"
            checked={repeat}
            onChange={(e) => setRepeat(e.target.checked)}
            className="size-4 rounded border-input accent-primary"
          />
          <span>Repeat</span>
        </label>
      </div>

      {/* Two columns on desktop, single column on mobile */}
      <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[1fr_1fr] lg:items-stretch">
        {/* Left column: full-audio player + big centered current sentence + bottom nav */}
        <div className="flex flex-col justify-between gap-6 rounded-xl border border-border bg-background/50 p-4 sm:p-5">
          {/* Full audio player */}
          <div className="flex items-center gap-3">
            <Button
              type="button"
              size="icon-lg"
              onClick={togglePlayCurrent}
              aria-label={isPlayingCurrent ? "Pause" : "Play"}
              className="size-10 shrink-0 rounded-full"
            >
              {status === "loading" || status === "seeking" ? (
                <Loader2 className="size-4 animate-spin" />
              ) : isPlayingCurrent ? (
                <Pause className="size-4 fill-current" />
              ) : (
                <Play className="ml-0.5 size-4 fill-current" />
              )}
            </Button>

            <span className="shrink-0 text-[13px] font-medium tabular-nums text-muted-foreground">
              {formatTime(currentTime)} / {formatTime(totalDuration)}
            </span>

            <div
              role="slider"
              tabIndex={0}
              aria-label="Full audio progress"
              aria-valuemin={0}
              aria-valuemax={Math.round(totalDuration)}
              aria-valuenow={Math.round(currentTime)}
              onClick={handleSeekFullAudio}
              className="relative flex h-5 flex-1 cursor-pointer items-center"
            >
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-75"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          </div>

          {/* Large centered active sentence */}
          <div className="flex min-h-[160px] flex-col items-center justify-center gap-3 px-2 text-center">
            {isActiveRevealed ? (
              <>
                <p className="text-[20px] font-medium leading-relaxed text-foreground sm:text-[22px]">
                  {activeSegment.displayText}
                </p>
                {translating ? (
                  <span className="text-[13px] text-muted-foreground">
                    Translating…
                  </span>
                ) : translation ? (
                  <p className="text-[14px] leading-relaxed text-muted-foreground">
                    {translation}
                  </p>
                ) : null}
              </>
            ) : (
              <p className="text-[15px] text-muted-foreground">
                Complete this segment in Dictation to reveal the text.
              </p>
            )}
          </div>

          {/* Bottom nav */}
          <div className="flex items-center justify-center gap-2 border-t border-border pt-3">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={goPrev}
              disabled={safeIdx <= 0}
              aria-label="Previous sentence"
            >
              <ChevronLeft className="size-4" strokeWidth={1.75} />
            </Button>
            <span className="min-w-[64px] text-center text-sm font-semibold tabular-nums text-foreground">
              {safeIdx + 1} / {segments.length}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={goNext}
              disabled={safeIdx >= segments.length - 1}
              aria-label="Next sentence"
            >
              <ChevronRight className="size-4" strokeWidth={1.75} />
            </Button>
          </div>
        </div>

        {/* Right column: scrollable list of all sentences + bottom Auto scroll */}
        <div className="flex flex-col gap-3">
          <div
            className="flex max-h-[380px] flex-col gap-1.5 overflow-y-auto pr-1"
            aria-label="Transcript sentences"
          >
            {segments.map((seg, idx) => {
              const isActive = idx === safeIdx;
              const isPlayingThis =
                status === "playing" &&
                activeClipId === `transcript:${lesson.id}:${seg.index}`;

              return (
                <div
                  key={seg.index}
                  ref={isActive ? activeItemRef : null}
                  onClick={() => onActiveSegmentIndexChange(seg.index)}
                  className={cn(
                    "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors",
                    isActive
                      ? "border-primary/50 bg-accent/60"
                      : "border-transparent bg-background/60 hover:bg-secondary/60"
                  )}
                >
                  <button
                    type="button"
                    aria-label={`Play sentence ${idx + 1}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isPlayingThis) {
                        controller.pause();
                      } else {
                        playSegment(idx);
                      }
                    }}
                    className={cn(
                      "mt-0.5 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isPlayingThis
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card text-primary hover:border-primary/50 hover:bg-accent"
                    )}
                  >
                    {isPlayingThis ? (
                      <Pause className="size-3 fill-current" />
                    ) : (
                      <Play className="ml-0.5 size-3 fill-current" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <span className="mr-1.5 text-[12px] font-medium tabular-nums text-muted-foreground">
                      {idx + 1}.
                    </span>
                    {isSegmentRevealed(seg.index) ? (
                      <span className="text-[14px] leading-relaxed text-foreground">
                        {seg.displayText}
                      </span>
                    ) : (
                      <span className="text-[13px] text-muted-foreground/80">
                        Complete to reveal
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex justify-end">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-muted-foreground select-none hover:text-foreground">
              <input
                type="checkbox"
                checked={autoScroll}
                onChange={(e) => setAutoScroll(e.target.checked)}
                className="size-4 rounded border-input accent-primary"
              />
              <span>Auto scroll</span>
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
