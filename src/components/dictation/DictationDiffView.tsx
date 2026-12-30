"use client";

import type { CharDiffSpan, DictationGradeResult } from "@/engine/grader";
import { cn } from "@/lib/utils";

export interface CharDiffViewProps {
  spans: readonly CharDiffSpan[];
  revealed?: boolean;
  className?: string;
}

export function CharDiffView({
  spans,
  revealed = false,
  className,
}: CharDiffViewProps) {
  if (spans.length === 0) {
    return null;
  }

  return (
    <span
      className={cn(
        "inline-flex flex-wrap items-baseline text-sm tracking-tight",
        className
      )}
    >
      {spans.map((span, idx) => {
        if (span.type === "equal") {
          return (
            <span
              key={idx}
              className="rounded-xs bg-success-bg/50 px-0.5 text-success"
            >
              {span.text}
            </span>
          );
        }

        if (span.type === "added") {
          return (
            <span
              key={idx}
              className="rounded-xs bg-error-bg/70 px-0.5 text-error line-through"
              title="Extra or wrong character"
            >
              {span.text}
            </span>
          );
        }

        return (
          <span
            key={idx}
            className="rounded-xs bg-warning-bg/70 px-0.5 font-semibold text-warning-ink"
            title={revealed ? "Missing expected character" : "Missing character"}
          >
            {revealed
              ? span.text
              : "•".repeat(Math.min(4, Math.max(1, span.text.length)))}
          </span>
        );
      })}
    </span>
  );
}

export interface DictationDiffViewProps {
  result: DictationGradeResult;
  revealed: boolean;
  className?: string;
}

export function DictationDiffView({
  result,
  revealed,
  className,
}: DictationDiffViewProps) {
  if (result.tokens.length === 0) {
    return null;
  }

  return (
    <div
      className={cn(
        "flex flex-wrap items-baseline gap-x-1.5 gap-y-2 rounded-lg border border-border bg-secondary/40 p-3 text-sm leading-relaxed",
        className
      )}
      aria-label="Dictation feedback"
    >
      {result.tokens.map((token, idx) => {
        if (token.status === "correct") {
          return (
            <span
              key={idx}
              className="rounded px-1.5 py-0.5 text-success bg-success-bg/50"
            >
              {token.actual ?? token.expected}
            </span>
          );
        }

        if (token.status === "substituted") {
          return (
            <span
              key={idx}
              className="inline-flex flex-wrap items-baseline gap-1 rounded px-1.5 py-0.5 text-error bg-error-bg/70 underline decoration-error"
            >
              {token.charDiff && token.charDiff.length > 0 ? (
                <CharDiffView spans={token.charDiff} revealed={revealed} />
              ) : (
                <span>{token.actual}</span>
              )}
              {revealed && token.expected ? (
                <span className="no-underline rounded bg-success-bg px-1 py-0.5 text-xs font-semibold text-success-ink">
                  {token.expected}
                </span>
              ) : null}
            </span>
          );
        }

        if (token.status === "missing") {
          return (
            <span
              key={idx}
              className="rounded px-1.5 py-0.5 text-warning bg-warning-bg/70"
            >
              {revealed && token.expected ? token.expected : "[...]"}
            </span>
          );
        }

        return (
          <span
            key={idx}
            className="rounded px-1.5 py-0.5 text-error bg-error-bg/40 line-through"
          >
            {token.actual}
          </span>
        );
      })}
    </div>
  );
}

export interface ProgressiveHintViewProps {
  displayText: string;
  result: DictationGradeResult;
  showFullAnswer: boolean;
  className?: string;
}

function maskWordLetters(word: string): string {
  return word.replace(/[\p{L}\p{N}]/gu, "*");
}

export function ProgressiveHintView({
  displayText,
  result,
  showFullAnswer,
  className,
}: ProgressiveHintViewProps) {
  const words = displayText.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return null;
  }

  if (showFullAnswer) {
    return (
      <div
        className={cn(
          "rounded-lg border border-border bg-secondary/40 px-3.5 py-2.5 text-[15px] leading-relaxed text-foreground",
          className
        )}
        aria-label="Full answer"
      >
        {displayText}
      </div>
    );
  }

  let matchedPrefixLen = 0;
  for (const token of result.tokens) {
    if (token.status === "correct") {
      matchedPrefixLen += 1;
    } else {
      break;
    }
  }

  return (
    <div
      className={cn(
        "rounded-lg border border-border bg-secondary/40 px-3.5 py-2.5 text-[15px] leading-relaxed",
        className
      )}
      aria-label="Progressive dictation hint"
    >
      {words.map((word, idx) => {
        const suffix = idx < words.length - 1 ? " " : "";
        if (idx < matchedPrefixLen) {
          return (
            <span key={idx} className="text-foreground">
              {word}
              {suffix}
            </span>
          );
        }
        if (idx === matchedPrefixLen) {
          return (
            <span key={idx} className="font-semibold text-success">
              {word}
              {suffix}
            </span>
          );
        }
        return (
          <span key={idx} className="tracking-wider text-muted-foreground">
            {maskWordLetters(word)}
            {suffix}
          </span>
        );
      })}
    </div>
  );
}
