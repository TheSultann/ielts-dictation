"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Clock,
  RotateCcw,
  Search,
} from "lucide-react";
import { formatTime } from "@/components/player/formatTime";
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
import type { CatalogLessonEntry, IeltsCatalogIndex } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface BooksAccordionClientProps {
  catalog: IeltsCatalogIndex;
  mode?: "dictation" | "answer_only";
  realSegmentCounts?: Record<string, number>;
}

type PartFilter = "all" | "1" | "2" | "3" | "4";
type StatusFilter = "all" | "not_started" | "in_progress" | "completed";

export function BooksAccordionClient({
  catalog,
  mode = "dictation",
  realSegmentCounts,
}: BooksAccordionClientProps) {
  const { getPartProgress } = useStorage();
  const isAnswerMode = mode === "answer_only";
  const pageTitle = isAnswerMode ? "Answer Dictation" : "Full Dictation";
  const pageSubtitle = isAnswerMode
    ? "Dictate the sentence with the answer, then choose the answer."
    : "Browse recordings grouped by test book and resume any part from your last segment.";
  const unitLabel = isAnswerMode ? "questions" : "segments";
  const [searchQuery, setSearchQuery] = useState("");
  const [partFilter, setPartFilter] = useState<PartFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [collapsedBooks, setCollapsedBooks] = useState<Set<string>>(
    () => new Set()
  );

  const bookTotals = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of catalog.lessons) {
      counts.set(entry.book, (counts.get(entry.book) ?? 0) + 1);
    }
    return counts;
  }, [catalog.lessons]);

  const lessonsWithProgress = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return catalog.lessons
      .map((entry) => {
        const progress = getPartProgress(entry.id, mode);
        const rawCount = isAnswerMode
          ? entry.counts.answers
          : (realSegmentCounts?.[entry.id] ?? entry.counts.segments);
        const totalItems =
          progress && progress.totalItems > 0
            ? progress.totalItems
            : rawCount;
        const completedItems = progress
          ? Math.min(totalItems, progress.completedItems)
          : 0;
        const isCompleted = totalItems > 0 && completedItems >= totalItems;
        const isInProgress = completedItems > 0 && !isCompleted;
        const isNotStarted = completedItems === 0;
        const progressPct =
          totalItems > 0
            ? Math.round((completedItems / totalItems) * 100)
            : 0;

        return {
          entry,
          totalItems,
          completedItems,
          isCompleted,
          isInProgress,
          isNotStarted,
          progressPct,
        };
      })
      .filter(({ entry, isCompleted, isInProgress, isNotStarted }) => {
        if (query.length > 0) {
          const matchesTitle = entry.title.toLowerCase().includes(query);
          const matchesBook = entry.book.toLowerCase().includes(query);
          const matchesPart = `part ${entry.partNumber}`.includes(query);
          if (!matchesTitle && !matchesBook && !matchesPart) {
            return false;
          }
        }

        if (partFilter !== "all" && String(entry.partNumber) !== partFilter) {
          return false;
        }

        if (statusFilter === "completed" && !isCompleted) {
          return false;
        }
        if (statusFilter === "in_progress" && !isInProgress) {
          return false;
        }
        if (statusFilter === "not_started" && !isNotStarted) {
          return false;
        }

        return true;
      });
  }, [catalog.lessons, getPartProgress, isAnswerMode, mode, partFilter, realSegmentCounts, searchQuery, statusFilter]);

  const bookGroups = useMemo(() => {
    const map = new Map<
      string,
      Array<{
        entry: CatalogLessonEntry;
        totalItems: number;
        completedItems: number;
        isCompleted: boolean;
        isInProgress: boolean;
        progressPct: number;
      }>
    >();

    for (const item of lessonsWithProgress) {
      const existing = map.get(item.entry.book);
      if (existing) {
        existing.push(item);
      } else {
        map.set(item.entry.book, [item]);
      }
    }

    return Array.from(map.entries()).map(([book, items]) => ({
      book,
      items,
      completedCount: items.filter((item) => item.isCompleted).length,
    }));
  }, [lessonsWithProgress]);

  const toggleBook = (book: string) => {
    setCollapsedBooks((prev) => {
      const next = new Set(prev);
      if (next.has(book)) {
        next.delete(book);
      } else {
        next.add(book);
      }
      return next;
    });
  };

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    partFilter !== "all" ||
    statusFilter !== "all";

  const resetFilters = () => {
    setSearchQuery("");
    setPartFilter("all");
    setStatusFilter("all");
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <Link
          href="/"
          className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          <span>Back to Lessons</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            {pageTitle}
          </h1>
          <Badge variant="secondary" className="bg-accent text-accent-foreground">
            IELTS Part 1–4
          </Badge>
        </div>

        <p className="text-sm text-muted-foreground">
          {pageSubtitle}
        </p>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-border bg-card p-3 sm:grid-cols-[1fr_150px_150px]">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by title or book..."
            aria-label="Search dictation lessons"
            className="pl-8"
          />
        </div>

        <Select
          value={partFilter}
          onValueChange={(value) => setPartFilter(value as PartFilter)}
        >
          <SelectTrigger aria-label="Filter by IELTS part" className="w-full">
            <SelectValue placeholder="All parts" />
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            <SelectItem value="all">All parts</SelectItem>
            <SelectItem value="1">Part 1</SelectItem>
            <SelectItem value="2">Part 2</SelectItem>
            <SelectItem value="3">Part 3</SelectItem>
            <SelectItem value="4">Part 4</SelectItem>
          </SelectContent>
        </Select>

        <Select
          value={statusFilter}
          onValueChange={(value) => setStatusFilter(value as StatusFilter)}
        >
          <SelectTrigger aria-label="Filter by completion status" className="w-full">
            <SelectValue placeholder="All status" />
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            <SelectItem value="all">All</SelectItem>
            <SelectItem value="not_started">Not started</SelectItem>
            <SelectItem value="in_progress">In progress</SelectItem>
            <SelectItem value="completed">Completed</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Accordion Book Sections */}
      {bookGroups.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-8 text-center">
          <p className="text-sm font-medium text-foreground">
            No dictation lessons match your filters.
          </p>
          <p className="text-xs text-muted-foreground">
            Try clearing your search query or switching part and status filters.
          </p>
          {hasActiveFilters ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={resetFilters}
              className="gap-1.5"
            >
              <RotateCcw className="size-3.5" />
              Reset filters
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {bookGroups.map(({ book, items, completedCount }) => {
            const isExpanded = hasActiveFilters || !collapsedBooks.has(book);
            const totalInBook = bookTotals.get(book) ?? items.length;
            const partCountLabel =
              hasActiveFilters && items.length < totalInBook
                ? `${items.length} of ${totalInBook} parts`
                : `${items.length} ${items.length === 1 ? "part" : "parts"}`;

            return (
              <section
                key={book}
                className="overflow-hidden rounded-xl border border-border bg-card"
              >
                <button
                  type="button"
                  onClick={() => toggleBook(book)}
                  aria-expanded={isExpanded}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
                      <BookOpen className="size-4" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate font-heading text-base font-bold text-foreground">
                        {book}
                      </h2>
                      <p className="text-[13px] tabular-nums text-muted-foreground">
                        {partCountLabel} · {completedCount} completed
                      </p>
                    </div>
                  </div>

                  <ChevronDown
                    className={cn(
                      "size-4 shrink-0 text-muted-foreground transition-transform duration-150",
                      isExpanded ? "rotate-180" : "rotate-0"
                    )}
                  />
                </button>

                {isExpanded ? (
                  <div className="border-t border-border bg-background/40 p-3 sm:p-4">
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                      {items.map(
                        ({
                          entry,
                          totalItems,
                          completedItems,
                          isCompleted,
                          isInProgress,
                          progressPct,
                        }) => (
                          <Link
                            key={entry.id}
                            href={
                              isAnswerMode
                                ? `/practice/${entry.id}?mode=answer_only`
                                : `/practice/${entry.id}`
                            }
                            className="group flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-3.5 transition-colors duration-120 hover:border-primary/40 hover:bg-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <div className="flex flex-col gap-2">
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span className="text-[13px] font-semibold text-primary tabular-nums">
                                  Test {entry.testNumber} · Part {entry.partNumber}
                                </span>
                              </div>

                              <h3 className="line-clamp-2 font-heading text-sm font-bold text-foreground group-hover:text-primary">
                                {entry.title}
                              </h3>

                              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                                <span className="tabular-nums">
                                  {isAnswerMode
                                    ? entry.counts.answers
                                    : (realSegmentCounts?.[entry.id] ??
                                        entry.counts.segments)}{" "}
                                  {unitLabel}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 tabular-nums">
                                  <Clock className="size-3" />
                                  {formatTime(entry.durationSec)}
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-col gap-1.5 pt-1">
                              <Progress
                                value={progressPct}
                                aria-label={`${entry.title} progress`}
                                className="h-1.5"
                              />
                              <div className="flex items-center justify-between text-[11px]">
                                {isCompleted ? (
                                  <span className="inline-flex items-center gap-1 font-medium text-success">
                                    <CheckCircle2 className="size-3" />
                                    Completed
                                  </span>
                                ) : isInProgress ? (
                                  <span className="font-medium text-primary">
                                    In progress
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground">
                                    Not started
                                  </span>
                                )}
                                <span className="tabular-nums text-muted-foreground">
                                  {completedItems}/{totalItems}
                                </span>
                              </div>
                            </div>
                          </Link>
                        )
                      )}
                    </div>
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
