"use client";

import { useMemo } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Award,
  CheckCircle2,
  Flame,
  Play,
} from "lucide-react";
import { useStorage } from "@/components/storage/StorageProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { LessonLookupEntry } from "@/lib/lessons";
import type {
  CatalogLessonEntry,
  IeltsCatalogIndex,
  MistakeType,
  TrainingMode,
} from "@/lib/types";
import { DailyActivityChart } from "./DailyActivityChart";
import { MistakeNotebook } from "./MistakeNotebook";

export interface ProgressDashboardClientProps {
  catalog: IeltsCatalogIndex;
  lookup: Record<string, LessonLookupEntry>;
  initialFocus?: "progress" | "mistakes";
}

interface ModeBreakdownRow {
  mode: TrainingMode;
  label: string;
  totalFallback: number;
}

const MISTAKE_TYPE_LABELS: Record<MistakeType, string> = {
  number: "Numbers",
  spelling: "Spelling",
  grammar: "Grammar",
  distractor: "Distractor",
  word_limit: "Word limit",
};

function getLessonModes(lesson: CatalogLessonEntry): ModeBreakdownRow[] {
  const rows: ModeBreakdownRow[] = [
    {
      mode: "dictation",
      label: "Full Dictation",
      totalFallback: lesson.counts.segments,
    },
    {
      mode: "answer_only",
      label: "Answer Dictation",
      totalFallback: lesson.counts.answers,
    },
  ];

  if (lesson.counts.spelling > 0) {
    rows.push({
      mode: "spelling",
      label: "Spelling & Numbers",
      totalFallback: lesson.counts.spelling,
    });
  }

  return rows;
}

export function ProgressDashboardClient({
  catalog,
  lookup,
  initialFocus = "progress",
}: ProgressDashboardClientProps) {
  const {
    summary,
    getDailyStats,
    getPartProgress,
    getMistakeCards,
  } = useStorage();

  const dailyStats = getDailyStats(30);
  const allMistakes = getMistakeCards({ unresolvedOnly: true });

  // Single-source accuracy base from dailyStats
  const accuracyStats = useMemo(() => {
    let attempts = 0;
    let sum = 0;
    let solved = 0;
    for (const day of dailyStats) {
      attempts += day.accuracyCount;
      sum += day.accuracySum;
      solved += day.itemsSolved;
    }
    const pct = attempts > 0 ? Math.round(sum / attempts) : Math.round(summary.averageAccuracyPct);
    return {
      attempts,
      pct,
      solved: solved > 0 ? solved : summary.totalItemsSolved,
    };
  }, [dailyStats, summary]);

  // Most recently practiced lesson for Continue CTA
  const continueTarget = useMemo(() => {
    let best: { lesson: CatalogLessonEntry; updatedAt: string; mode: TrainingMode } | null = null;
    for (const lesson of catalog.lessons) {
      for (const mode of ["dictation", "answer_only", "spelling"] as TrainingMode[]) {
        const p = getPartProgress(lesson.id, mode);
        if (p && (!best || p.updatedAt > best.updatedAt)) {
          best = { lesson, updatedAt: p.updatedAt, mode };
        }
      }
    }
    if (best) {
      return {
        href:
          best.mode === "answer_only"
            ? `/practice/${best.lesson.id}?mode=answer_only`
            : `/practice/${best.lesson.id}`,
        label: `Part ${best.lesson.partNumber}: ${best.lesson.title}`,
      };
    }
    const first = catalog.lessons[0];
    if (!first) return null;
    return {
      href: `/practice/${first.id}`,
      label: `Part ${first.partNumber}: ${first.title}`,
    };
  }, [catalog.lessons, getPartProgress]);

  // Accuracy grouped by IELTS Part 1–4
  const partAccuracy = useMemo(() => {
    return ([1, 2, 3, 4] as const).map((partNum) => {
      const partLessons = catalog.lessons.filter((l) => l.partNumber === partNum);
      let accSum = 0;
      let accCount = 0;
      let bestPct = 0;
      for (const lesson of partLessons) {
        const p = getPartProgress(lesson.id, "dictation");
        if (p && p.attemptsCount > 0) {
          accSum += p.accuracyPct;
          accCount += 1;
          bestPct = Math.max(bestPct, p.bestAccuracyPct);
        }
      }
      return {
        partNum,
        hasData: accCount > 0,
        avgPct: accCount > 0 ? Math.round(accSum / accCount) : 0,
        bestPct: Math.round(bestPct),
      };
    });
  }, [catalog.lessons, getPartProgress]);

  // Weak mistake types sorted worst-first
  const weakTypes = useMemo(() => {
    const counts = new Map<MistakeType, number>();
    for (const card of allMistakes) {
      counts.set(card.mistakeType, (counts.get(card.mistakeType) ?? 0) + card.wrongCount);
    }
    return Array.from(counts.entries())
      .map(([type, count]) => ({
        type,
        label: MISTAKE_TYPE_LABELS[type] ?? type,
        count,
      }))
      .sort((a, b) => b.count - a.count);
  }, [allMistakes]);

  const summaryCardsSection = (
    <section
      aria-label="Study summary"
      className="grid grid-cols-1 gap-3 sm:grid-cols-3"
    >
      <div className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-4">
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          <span>Study Streak</span>
          <Flame className="size-4 text-warning" />
        </div>
        <p className="font-heading text-2xl font-bold text-foreground tabular-nums">
          {summary.currentStreak}{" "}
          <span className="text-sm font-medium text-muted-foreground">
            {summary.currentStreak === 1 ? "day" : "days"}
          </span>
        </p>
        <p className="text-[13px] tabular-nums text-muted-foreground">
          Best: {summary.longestStreak}d
        </p>
      </div>

      <div className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-4">
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          <span>Completed Parts</span>
          <CheckCircle2 className="size-4 text-success" />
        </div>
        <p className="font-heading text-2xl font-bold text-foreground tabular-nums">
          {summary.completedLessonsCount}{" "}
          <span className="text-sm font-medium text-muted-foreground">
            of {catalog.lessons.length} parts
          </span>
        </p>
        <p className="text-[13px] tabular-nums text-muted-foreground">
          {accuracyStats.solved} items solved
        </p>
      </div>

      <div className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-4">
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          <span>Average Accuracy</span>
          <Award className="size-4 text-primary" />
        </div>
        <p className="font-heading text-2xl font-bold text-foreground tabular-nums">
          {accuracyStats.pct}%
        </p>
        <p className="text-[13px] tabular-nums text-muted-foreground">
          {accuracyStats.attempts > 0
            ? `${accuracyStats.attempts} graded sessions`
            : "No attempts yet"}
        </p>
      </div>
    </section>
  );

  const insightsRow = (
    <section
      aria-label="Part accuracy and weak areas"
      className="grid grid-cols-1 gap-4 md:grid-cols-2"
    >
      {/* Accuracy by Part 1–4 */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:p-5">
        <h2 className="font-heading text-base font-bold text-foreground">
          Accuracy by Part
        </h2>
        <div className="grid grid-cols-2 gap-2.5">
          {partAccuracy.map((row) => (
            <div
              key={row.partNum}
              className="flex flex-col gap-1 rounded-lg border border-border bg-background/50 p-3"
            >
              <span className="text-[13px] font-medium text-muted-foreground">
                Part {row.partNum}
              </span>
              <span className="text-lg font-bold tabular-nums text-foreground">
                {row.hasData ? `${row.avgPct}%` : "—"}
              </span>
              <span className="text-[12px] tabular-nums text-muted-foreground">
                {row.hasData ? `Best: ${row.bestPct}%` : "Not started"}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Weak types sorted worst-first */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-heading text-base font-bold text-foreground">
            Weak Areas
          </h2>
          {weakTypes.length > 0 ? (
            <AlertTriangle className="size-4 text-warning" />
          ) : null}
        </div>
        {weakTypes.length === 0 ? (
          <p className="py-4 text-[13px] text-muted-foreground">
            No unresolved mistakes recorded yet.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {weakTypes.map((item) => (
              <div
                key={item.type}
                className="flex items-center justify-between rounded-lg border border-border bg-background/50 px-3 py-2 text-[14px]"
              >
                <span className="font-medium text-foreground">{item.label}</span>
                <span className="tabular-nums text-muted-foreground">
                  {item.count} {item.count === 1 ? "error" : "errors"}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );

  const lessonBreakdownSection = (
    <section
      aria-labelledby="lesson-breakdown-heading"
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2
            id="lesson-breakdown-heading"
            className="font-heading text-base font-bold text-foreground"
          >
            Lesson Progress Breakdown
          </h2>
          <p className="text-xs text-muted-foreground">
            Completion % (bar) and Best accuracy shown separately
          </p>
        </div>

        <Link
          href="/books"
          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          <span>Browse all books</span>
          <ArrowRight className="size-3" />
        </Link>
      </div>

      <div className="flex flex-col gap-3">
        {catalog.lessons.map((lesson) => {
          const modes = getLessonModes(lesson);

          return (
            <div
              key={lesson.id}
              className="flex flex-col gap-3 rounded-xl border border-border bg-background/50 p-3.5 sm:p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Badge
                    variant="secondary"
                    className="bg-accent text-accent-foreground text-[13px] tabular-nums"
                  >
                    Part {lesson.partNumber}
                  </Badge>
                  <Link
                    href={`/practice/${lesson.id}`}
                    className="truncate font-heading text-sm font-bold text-foreground hover:text-primary"
                  >
                    {lesson.title}
                  </Link>
                </div>

                <Link
                  href={`/practice/${lesson.id}`}
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  <span>Continue</span>
                  <ArrowRight className="size-3" />
                </Link>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {modes.map((row) => {
                  const progress = getPartProgress(lesson.id, row.mode);
                  const totalItems =
                    progress && progress.totalItems > 0
                      ? progress.totalItems
                      : row.totalFallback;
                  const completedItems = progress
                    ? Math.min(totalItems, progress.completedItems)
                    : 0;
                  const completionPct =
                    totalItems > 0
                      ? Math.round((completedItems / totalItems) * 100)
                      : 0;

                  return (
                    <Link
                      key={row.mode}
                      href={
                        row.mode === "spelling"
                          ? "/spelling"
                          : row.mode === "answer_only"
                            ? `/practice/${lesson.id}?mode=answer_only`
                            : `/practice/${lesson.id}`
                      }
                      className="flex flex-col gap-1.5 rounded-lg border border-border/80 bg-card px-3 py-2.5 transition-colors hover:border-primary/40"
                    >
                      <div className="flex items-center justify-between gap-2 text-[13px]">
                        <span className="font-medium text-foreground">
                          {row.label}
                        </span>
                        <span className="tabular-nums text-muted-foreground">
                          {completedItems}/{totalItems} ({completionPct}%)
                        </span>
                      </div>
                      <Progress
                        value={completionPct}
                        aria-label={`${lesson.title} ${row.label} completion`}
                        className="h-1.5"
                      />
                      <span className="text-[12px] tabular-nums text-muted-foreground">
                        {progress && progress.attemptsCount > 0
                          ? `Best accuracy: ${Math.round(progress.bestAccuracyPct)}%`
                          : "No attempts yet"}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );

  return (
    <div className="flex flex-col gap-6">
      {/* Compact Header */}
      {initialFocus === "mistakes" ? (
        <header className="flex flex-wrap items-center gap-2.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            Mistake Notebook
          </h1>
          <Badge variant="secondary" className="text-[14px] tabular-nums">
            {summary.unresolvedMistakesCount}
          </Badge>
        </header>
      ) : (
        <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-1">
            <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              Study Progress
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {continueTarget ? (
              <Button asChild size="sm" className="gap-1.5">
                <Link href={continueTarget.href}>
                  <Play className="size-3.5 fill-current" />
                  <span>Continue</span>
                </Link>
              </Button>
            ) : null}
          </div>
        </header>
      )}

      {initialFocus === "mistakes" ? (
        <MistakeNotebook lookup={lookup} hideTitle />
      ) : (
        <>
          {summaryCardsSection}
          {insightsRow}
          <DailyActivityChart stats={dailyStats} />
          {lessonBreakdownSection}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3.5 sm:px-5">
            <div className="flex items-center gap-2 text-sm">
              <span className="font-medium text-foreground">
                Unresolved mistakes:
              </span>
              <Badge variant="secondary" className="tabular-nums">
                {summary.unresolvedMistakesCount}
              </Badge>
            </div>
            <Link
              href="/mistakes"
              className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
            >
              <span>Open Mistakes</span>
              <ArrowRight className="size-3.5" />
            </Link>
          </div>
        </>
      )}

    </div>
  );
}
