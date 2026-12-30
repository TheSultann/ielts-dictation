"use client";

import { useEffect, useMemo, useRef } from "react";
import { cn } from "@/lib/utils";
import {
  computeScrubTargetTime,
  downsamplePeaks,
  formatTime,
} from "./formatTime";

export interface WaveformMarker {
  time: number;
  label: string;
  variant: "trap" | "answer";
}

export interface WaveformScrubberProps {
  peaks?: readonly number[];
  durationSec?: number;
  clipStart: number;
  clipEnd: number;
  currentTime: number;
  onSeek?: (targetTime: number) => void;
  markers?: readonly WaveformMarker[];
  disabled?: boolean;
  className?: string;
}

const BAR_COUNT = 56;
const CANVAS_HEIGHT = 44;

function interpolatePeaks(samples: readonly number[], targetCount: number): number[] {
  if (samples.length === 0 || targetCount <= 0) {
    return downsamplePeaks([], targetCount);
  }
  if (samples.length === 1) {
    const single = Math.min(1, Math.max(0, Math.abs(samples[0] ?? 0)));
    return Array.from({ length: targetCount }, () => single);
  }

  let maxRaw = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const val = samples[i];
    if (val !== undefined && Number.isFinite(val)) {
      maxRaw = Math.max(maxRaw, Math.abs(val));
    }
  }
  const scale = maxRaw > 1 ? 1 / maxRaw : 1;

  const result: number[] = [];
  for (let i = 0; i < targetCount; i += 1) {
    const pos = (i / Math.max(1, targetCount - 1)) * (samples.length - 1);
    const low = Math.floor(pos);
    const high = Math.min(samples.length - 1, low + 1);
    const frac = pos - low;
    const lowVal = Math.min(1, Math.max(0, Math.abs(samples[low] ?? 0) * scale));
    const highVal = Math.min(1, Math.max(0, Math.abs(samples[high] ?? 0) * scale));
    result.push(lowVal + (highVal - lowVal) * frac);
  }
  return result;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fill();
}

export function WaveformScrubber({
  peaks,
  durationSec,
  clipStart,
  clipEnd,
  currentTime,
  onSeek,
  markers,
  disabled = false,
  className,
}: WaveformScrubberProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const hasValidClip =
    Number.isFinite(clipStart) &&
    Number.isFinite(clipEnd) &&
    clipEnd > clipStart;

  const clipDuration = hasValidClip ? clipEnd - clipStart : 0;

  const bars = useMemo(() => {
    if (!peaks || peaks.length === 0) {
      return downsamplePeaks([], BAR_COUNT);
    }

    if (
      durationSec !== undefined &&
      Number.isFinite(durationSec) &&
      durationSec > 0 &&
      hasValidClip
    ) {
      const startIdx = Math.max(
        0,
        Math.floor((clipStart / durationSec) * peaks.length)
      );
      const endIdx = Math.min(
        peaks.length,
        Math.max(startIdx + 1, Math.ceil((clipEnd / durationSec) * peaks.length))
      );
      const slice = peaks.slice(startIdx, endIdx);
      if (slice.length >= 8) {
        return downsamplePeaks(slice, BAR_COUNT);
      }
      return interpolatePeaks(slice, BAR_COUNT);
    }

    return downsamplePeaks(peaks, BAR_COUNT);
  }, [peaks, durationSec, hasValidClip, clipStart, clipEnd]);

  const progressRatio = useMemo(() => {
    if (!hasValidClip || clipDuration <= 0) {
      return 0;
    }
    const raw = (currentTime - clipStart) / clipDuration;
    if (!Number.isFinite(raw)) {
      return 0;
    }
    return Math.min(1, Math.max(0, raw));
  }, [hasValidClip, clipDuration, currentTime, clipStart]);

  const visibleMarkers = useMemo(() => {
    if (!markers || markers.length === 0 || !hasValidClip) {
      return [];
    }
    if (durationSec !== undefined && (!Number.isFinite(durationSec) || durationSec <= 0)) {
      return [];
    }
    return markers
      .filter(
        (m) =>
          Number.isFinite(m.time) &&
          m.time >= clipStart - 0.5 &&
          m.time <= clipEnd + 0.5
      )
      .map((m) => ({
        ...m,
        ratio: Math.min(1, Math.max(0, (m.time - clipStart) / clipDuration)),
      }));
  }, [markers, hasValidClip, durationSec, clipStart, clipEnd, clipDuration]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) {
      return;
    }

    const drawCanvas = (): void => {
      const width = Math.floor(container.getBoundingClientRect().width);
      if (width <= 0) {
        return;
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return;
      }

      const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
      const height = CANVAS_HEIGHT;

      if (
        canvas.width !== Math.floor(width * dpr) ||
        canvas.height !== Math.floor(height * dpr)
      ) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      if (hasValidClip) {
        ctx.fillStyle = "rgba(79, 70, 229, 0.06)";
        drawRoundedRect(ctx, 0, 2, width, height - 4, 6);
      }

      const count = bars.length;
      if (count > 0) {
        const horizontalPadding = 6;
        const usableWidth = Math.max(10, width - horizontalPadding * 2);
        const step = usableWidth / count;
        const barWidth = Math.max(2, Math.min(5, step * 0.58));
        const maxBarHeight = height - 14;
        const minBarHeight = 4;
        const centerY = height / 2;
        const playheadX = horizontalPadding + progressRatio * usableWidth;

        for (let i = 0; i < count; i += 1) {
          const amp = bars[i] ?? 0;
          const barHeight = Math.max(minBarHeight, amp * maxBarHeight);
          const x = horizontalPadding + i * step + (step - barWidth) / 2;
          const y = centerY - barHeight / 2;

          const isPlayed =
            hasValidClip && x + barWidth / 2 <= playheadX && progressRatio > 0;
          ctx.fillStyle = disabled
            ? "#E2E8F0"
            : isPlayed
              ? "#4F46E5"
              : "#CBD5E1";

          drawRoundedRect(ctx, x, y, barWidth, barHeight, barWidth / 2);
        }

        if (hasValidClip && progressRatio > 0) {
          ctx.fillStyle = "#312E81";
          drawRoundedRect(ctx, Math.max(0, playheadX - 1), 4, 2, height - 8, 1);
        }

        for (let i = 0; i < visibleMarkers.length; i += 1) {
          const marker = visibleMarkers[i];
          if (!marker) {
            continue;
          }
          const markerX = horizontalPadding + marker.ratio * usableWidth;
          const color = marker.variant === "trap" ? "#B91C1C" : "#15803D";

          ctx.strokeStyle = color;
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(markerX, 6);
          ctx.lineTo(markerX, height - 6);
          ctx.stroke();

          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(markerX, 8, 4, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = "#FFFFFF";
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
    };

    drawCanvas();

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(() => {
      drawCanvas();
    });
    observer.observe(container);

    return () => {
      observer.disconnect();
    };
  }, [bars, disabled, hasValidClip, progressRatio, visibleMarkers]);

  const handleClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (disabled || !hasValidClip || !onSeek) {
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }

    const ratio = (event.clientX - rect.left) / rect.width;
    const targetTime = computeScrubTargetTime(ratio, clipStart, clipEnd);
    onSeek(targetTime);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (disabled || !hasValidClip || !onSeek) {
      return;
    }

    const stepSec = Math.max(0.5, Math.min(2, clipDuration * 0.1));
    const currentPos = Math.min(clipEnd, Math.max(clipStart, currentTime));
    const maxSeek = Math.max(clipStart, clipEnd - 0.05);

    let nextTime: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      nextTime = Math.min(maxSeek, currentPos + stepSec);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      nextTime = Math.max(clipStart, currentPos - stepSec);
    } else if (event.key === "Home") {
      nextTime = clipStart;
    } else if (event.key === "End") {
      nextTime = maxSeek;
    }

    if (nextTime !== null) {
      event.preventDefault();
      onSeek(nextTime);
    }
  };

  const clampedValueNow = hasValidClip
    ? Math.min(clipEnd, Math.max(clipStart, currentTime))
    : 0;
  const elapsedInClip = hasValidClip
    ? Math.max(0, clampedValueNow - clipStart)
    : 0;

  return (
    <div
      ref={containerRef}
      role="slider"
      tabIndex={disabled || !hasValidClip ? -1 : 0}
      aria-label="Audio clip waveform scrubber"
      aria-valuemin={hasValidClip ? Math.round(clipStart * 100) / 100 : 0}
      aria-valuemax={hasValidClip ? Math.round(clipEnd * 100) / 100 : 0}
      aria-valuenow={Math.round(clampedValueNow * 100) / 100}
      aria-valuetext={`${formatTime(elapsedInClip)} of ${formatTime(clipDuration)}`}
      aria-disabled={disabled || !hasValidClip}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      className={cn(
        "relative flex h-11 w-full items-center rounded-lg border border-border/70 bg-muted/40 transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
        disabled || !hasValidClip ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:border-border",
        className
      )}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="block h-[44px] w-full"
      />
    </div>
  );
}
