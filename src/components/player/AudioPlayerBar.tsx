"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Pause,
  Play,
  Repeat1,
  RotateCcw,
  SkipBack,
  SkipForward,
} from "lucide-react";
import type { AudioClip, AudioPlaybackStatus } from "@/engine/audio";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { formatTime } from "./formatTime";
import { type AudioController, useAudioSelector } from "./useAudioController";
import { type WaveformMarker, WaveformScrubber } from "./WaveformScrubber";

export interface AudioPlayerBarProps {
  controller: AudioController;
  clip: AudioClip | null;
  peaks?: readonly number[];
  durationSec?: number;
  markers?: readonly WaveformMarker[];
  showSkipInstructions?: boolean;
  skipInstructions?: boolean;
  onToggleSkipInstructions?: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  canPrev?: boolean;
  canNext?: boolean;
  onEnsureSource?: () => void;
}

const SPEED_OPTIONS = [
  { value: "0.75", label: "0.75x" },
  { value: "0.85", label: "0.85x" },
  { value: "1", label: "1.0x" },
  { value: "1.15", label: "1.15x" },
] as const;

export function AudioPlayerBar({
  controller,
  clip,
  peaks,
  durationSec,
  markers,
  showSkipInstructions = false,
  skipInstructions = false,
  onToggleSkipInstructions,
  onPrev,
  onNext,
  canPrev = false,
  canNext = false,
  onEnsureSource,
}: AudioPlayerBarProps) {
  const status = useAudioSelector(controller, (s) => s.status);
  const activeClipId = useAudioSelector(controller, (s) => s.activeClipId);
  const currentTime = useAudioSelector(controller, (s) => s.currentTime);
  const playbackRate = useAudioSelector(controller, (s) => s.playbackRate);
  const error = useAudioSelector(controller, (s) => s.error);
  const playerDuration = useAudioSelector(controller, (s) => s.duration);

  const [loop, setLoop] = useState(false);
  const manualPauseRef = useRef(false);
  const prevStatusRef = useRef<AudioPlaybackStatus>(status);

  useEffect(() => {
    const prevStatus = prevStatusRef.current;
    prevStatusRef.current = status;

    if (status === "playing") {
      manualPauseRef.current = false;
      return;
    }

    if (
      loop &&
      clip !== null &&
      prevStatus === "playing" &&
      status === "paused" &&
      activeClipId === clip.id &&
      !manualPauseRef.current &&
      currentTime >= clip.end - 0.1
    ) {
      void controller.playClip(clip);
    }
  }, [loop, clip, status, activeClipId, currentTime, controller]);

  const isPlayingActiveClip =
    clip !== null && status === "playing" && activeClipId === clip.id;

  const isSeekingActiveClip =
    clip !== null && status === "seeking" && activeClipId === clip.id;

  const clipDuration = clip ? Math.max(0, clip.end - clip.start) : 0;
  const displayCurrentTime =
    clip !== null && activeClipId === clip.id ? currentTime : clip?.start ?? 0;
  const elapsedInClip =
    clip !== null && activeClipId === clip.id
      ? Math.min(clipDuration, Math.max(0, currentTime - clip.start))
      : 0;

  const effectiveDurationSec =
    durationSec !== undefined
      ? durationSec
      : playerDuration > 0
        ? playerDuration
        : undefined;

  const handlePlayPause = (): void => {
    if (!clip) {
      return;
    }

    if (status === "playing" && activeClipId === clip.id) {
      manualPauseRef.current = true;
      controller.pause();
      return;
    }

    manualPauseRef.current = false;
    onEnsureSource?.();

    const shouldPlayFromStart =
      status === "idle" ||
      status === "error" ||
      status === "loading" ||
      activeClipId !== clip.id ||
      currentTime < clip.start ||
      currentTime >= clip.end - 0.03;

    if (shouldPlayFromStart) {
      void controller.playClip(clip);
    } else {
      void controller.resume();
    }
  };

  const handleReplay = (): void => {
    if (!clip) {
      return;
    }
    manualPauseRef.current = false;
    onEnsureSource?.();
    void controller.playClip(clip);
  };

  const handleScrubSeek = (targetTime: number): void => {
    if (!clip) {
      return;
    }
    manualPauseRef.current = false;
    onEnsureSource?.();
    void controller.playClip({
      ...clip,
      start: targetTime,
    });
  };

  const handleRetryAudio = (): void => {
    manualPauseRef.current = false;
    onEnsureSource?.();
    const currentSrc = controller.getSnapshot().src;
    if (currentSrc) {
      controller.loadSource(currentSrc);
    }
    if (clip) {
      void controller.playClip(clip);
    }
  };

  const handleSpeedChange = (value: string): void => {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      controller.setPlaybackRate(parsed);
    }
  };

  const rateValue = SPEED_OPTIONS.some((opt) => opt.value === String(playbackRate))
    ? String(playbackRate)
    : "1";

  return (
    <div className="rounded-xl border border-border bg-card p-3 sm:p-4 shadow-xs">
      <div className="flex flex-col gap-3">
        {/* Primary transport + waveform */}
        <div className="flex items-center gap-2.5 sm:gap-3">
          <Button
            type="button"
            size="icon-lg"
            disabled={!clip}
            onClick={handlePlayPause}
            aria-label={isPlayingActiveClip ? "Pause clip" : "Play clip"}
            className="size-10 shrink-0 rounded-full bg-primary text-primary-foreground shadow-xs hover:bg-primary/90"
          >
            {isPlayingActiveClip ? (
              <Pause className="size-4 fill-current" />
            ) : (
              <Play className="size-4 translate-x-px fill-current" />
            )}
          </Button>

          <div className="min-w-0 flex-1">
            <WaveformScrubber
              peaks={peaks}
              durationSec={effectiveDurationSec}
              clipStart={clip?.start ?? 0}
              clipEnd={clip?.end ?? 0}
              currentTime={displayCurrentTime}
              onSeek={handleScrubSeek}
              markers={markers}
              disabled={!clip}
            />
          </div>

          <div
            aria-live="off"
            className="hidden shrink-0 text-[13px] font-medium tabular-nums text-muted-foreground sm:block"
          >
            {formatTime(elapsedInClip)} / {formatTime(clipDuration)}
          </div>
        </div>

        {/* Secondary controls row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onPrev}
              disabled={!canPrev || !onPrev}
              aria-label="Previous clip"
            >
              <SkipBack className="size-4" />
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleReplay}
              disabled={!clip || isSeekingActiveClip}
              aria-label="Replay clip"
            >
              <RotateCcw className="size-3.5" />
              <span>Replay</span>
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onNext}
              disabled={!canNext || !onNext}
              aria-label="Next clip"
            >
              <SkipForward className="size-4" />
            </Button>

            <Button
              type="button"
              variant={loop ? "secondary" : "ghost"}
              size="icon-sm"
              onClick={() => setLoop((prev) => !prev)}
              aria-pressed={loop}
              aria-label={loop ? "Disable loop" : "Enable loop"}
              className={cn(
                loop && "border border-primary/30 bg-accent text-accent-foreground"
              )}
            >
              <Repeat1 className="size-4" />
            </Button>

            <span className="ml-1 text-[13px] tabular-nums text-muted-foreground sm:hidden">
              {formatTime(elapsedInClip)} / {formatTime(clipDuration)}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {showSkipInstructions && onToggleSkipInstructions && (
              <Button
                type="button"
                variant={skipInstructions ? "secondary" : "outline"}
                size="sm"
                onClick={onToggleSkipInstructions}
                aria-pressed={skipInstructions}
                className={cn(
                  "text-xs",
                  skipInstructions &&
                    "border-primary/30 bg-accent text-accent-foreground"
                )}
              >
                Skip Intro
              </Button>
            )}

            <Select value={rateValue} onValueChange={handleSpeedChange}>
              <SelectTrigger
                size="sm"
                aria-label="Playback speed"
                className="w-[82px] text-[13px] tabular-nums"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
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

        {/* Calm inline audio error fallback */}
        {status === "error" && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
          >
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle className="size-4 shrink-0 text-amber-700" />
              <span className="truncate">
                {error?.message ?? "Unable to load audio. You can still type and check answers."}
              </span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={handleRetryAudio}
              className="shrink-0 border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
            >
              Retry Audio
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
