"use client";

import { useEffect, useRef } from "react";
import { EyeOff } from "lucide-react";
import type { DictationSegment } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface FullTranscriptPanelProps {
  segments: readonly DictationSegment[];
  activeSegmentIndex: number;
  revealedIndices: ReadonlySet<number>;
  onSelectSegment?: (segmentIndex: number) => void;
  className?: string;
}

export function FullTranscriptPanel({
  segments,
  activeSegmentIndex,
  revealedIndices,
  onSelectSegment,
  className,
}: FullTranscriptPanelProps) {
  const activeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({
      block: "nearest",
      behavior: "smooth",
    });
  }, [activeSegmentIndex]);

  if (segments.length === 0) {
    return (
      <div
        className={cn(
          "rounded-lg border border-dashed border-border bg-background/60 px-3.5 py-5 text-center text-[13px] text-muted-foreground",
          className
        )}
      >
        No transcript segments available.
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex max-h-[420px] flex-col gap-1.5 overflow-y-auto pr-1",
        className
      )}
      aria-label="Full transcript"
    >
      {segments.map((seg, idx) => {
        const isActive = seg.index === activeSegmentIndex;
        const isRevealed = revealedIndices.has(seg.index);
        const canClick = typeof onSelectSegment === "function";

        return (
          <button
            key={seg.index}
            ref={isActive ? activeRef : null}
            type="button"
            disabled={!canClick}
            onClick={() => onSelectSegment?.(seg.index)}
            className={cn(
              "flex w-full flex-col gap-0.5 rounded-lg border px-3 py-2 text-left text-[13px] leading-relaxed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              canClick ? "cursor-pointer" : "cursor-default",
              isActive
                ? "border-primary/50 bg-accent/60 text-foreground"
                : "border-transparent bg-background/60 text-muted-foreground hover:bg-secondary/60"
            )}
          >
            <span className="text-[12px] font-medium tabular-nums text-muted-foreground">
              #{idx + 1}
            </span>
            {isRevealed ? (
              <span className="text-[14px] text-foreground">
                {seg.displayText}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground/80">
                <EyeOff className="size-3 shrink-0" />
                <span>Complete to reveal</span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
