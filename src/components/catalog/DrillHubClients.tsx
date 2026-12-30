"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronDown, ExternalLink, Layers } from "lucide-react";
import { AnswerOnlyWorkspace } from "@/components/dictation/AnswerOnlyWorkspace";
import { SpellingWorkspace } from "@/components/dictation/SpellingWorkspace";
import {
  getCompositeItemKey,
  getSpellingItemKey,
  isChoiceQuestion,
  readResumeState,
} from "@/components/dictation/uiHelpers";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  filterSpellingItems,
  type AggregatedAnswerItem,
  type AggregatedSpellingItem,
  type LessonLookupEntry,
  type SpellingCategoryFilter,
} from "@/lib/lessons";
import { cn } from "@/lib/utils";

const BLOCK_SIZE = 50;

function chunkIntoBlocks<T>(items: readonly T[], size: number): T[][] {
  if (items.length === 0) return [];
  const blocks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    blocks.push(items.slice(i, i + size));
  }
  return blocks;
}

function buildTotalsByLesson(
  lookup: Record<string, LessonLookupEntry>,
  field: "spelling" | "answers" | "distractors"
): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const [lessonId, entry] of Object.entries(lookup)) {
    totals[lessonId] = entry.counts[field];
  }
  return totals;
}

function useSolvedSpellingKeys(
  items: readonly AggregatedSpellingItem[]
): Set<string> {
  const [solvedKeys, setSolvedKeys] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const lessonIds = Array.from(new Set(items.map((entry) => entry.lessonId)));
    const restored = new Set<string>();
    for (const lessonId of lessonIds) {
      const resume = readResumeState(lessonId, "spelling");
      if (resume) {
        for (const rawKey of resume.solvedKeys) {
          restored.add(getCompositeItemKey(lessonId, "spelling", rawKey));
        }
      }
    }
    const timer = window.setTimeout(() => setSolvedKeys(restored), 0);
    return () => window.clearTimeout(timer);
  }, [items]);

  return solvedKeys;
}

/* -------------------------------------------------------------------------- */
/* 1. Spelling Block Accordion                                                */
/* -------------------------------------------------------------------------- */

type SpellingTabCategory = Extract<
  SpellingCategoryFilter,
  "all" | "names" | "postcodes"
>;

export interface SpellingHubClientProps {
  items: readonly AggregatedSpellingItem[];
  lookup: Record<string, LessonLookupEntry>;
}

function SpellingBlockSection({
  blockIndex,
  blockItems,
  solvedKeys,
  totalItemsByLesson,
  defaultExpanded,
}: {
  blockIndex: number;
  blockItems: readonly AggregatedSpellingItem[];
  solvedKeys: ReadonlySet<string>;
  totalItemsByLesson: Record<string, number>;
  defaultExpanded: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [category, setCategory] = useState<SpellingTabCategory>("all");

  const filteredItems = useMemo(
    () =>
      filterSpellingItems(blockItems, {
        mode: "spelling",
        category,
      }),
    [blockItems, category]
  );

  const solvedInBlock = useMemo(
    () =>
      blockItems.filter((entry) =>
        solvedKeys.has(
          getCompositeItemKey(
            entry.lessonId,
            "spelling",
            getSpellingItemKey(entry.item)
          )
        )
      ).length,
    [blockItems, solvedKeys]
  );

  const progressPct =
    blockItems.length > 0
      ? Math.round((solvedInBlock / blockItems.length) * 100)
      : 0;

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-5"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
            <Layers className="size-4" strokeWidth={1.75} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-heading text-base font-semibold text-foreground">
                Block {blockIndex + 1}
              </h2>
              <span className="text-[13px] tabular-nums text-muted-foreground">
                {solvedInBlock} / {blockItems.length} solved
              </span>
            </div>
            <div className="mt-1.5 flex items-center">
              <Progress
                value={progressPct}
                aria-label={`Block ${blockIndex + 1} progress`}
                className="h-1.5 flex-1"
              />
            </div>
          </div>
        </div>

        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform duration-150",
            expanded ? "rotate-180" : "rotate-0"
          )}
        />
      </button>

      {expanded ? (
        <div className="flex flex-col gap-4 border-t border-border bg-background/40 p-3 sm:p-4">
          <Tabs
            value={category}
            onValueChange={(value) => setCategory(value as SpellingTabCategory)}
          >
            <TabsList className="h-auto flex-wrap justify-start">
              <TabsTrigger value="all" className="px-3 py-1">
                All
              </TabsTrigger>
              <TabsTrigger value="names" className="px-3 py-1">
                Names
              </TabsTrigger>
              <TabsTrigger value="postcodes" className="px-3 py-1">
                Postcodes &amp; Codes
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <SpellingWorkspace
            items={filteredItems}
            totalItemsByLesson={totalItemsByLesson}
            emptyMessage="No spelling items in this block match the selected filter."
          />
        </div>
      ) : null}
    </section>
  );
}

export function SpellingHubClient({ items, lookup }: SpellingHubClientProps) {
  const allSpellingItems = useMemo(
    () =>
      filterSpellingItems(items, {
        mode: "spelling",
        category: "all",
      }),
    [items]
  );

  const blocks = useMemo(
    () => chunkIntoBlocks(allSpellingItems, BLOCK_SIZE),
    [allSpellingItems]
  );

  const solvedKeys = useSolvedSpellingKeys(allSpellingItems);

  const totalItemsByLesson = useMemo(
    () => buildTotalsByLesson(lookup, "spelling"),
    [lookup]
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <Link
          href="/"
          className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          <span>Back to Lessons</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground">
            Spelling
          </h1>
          <Badge variant="secondary" className="text-[13px] tabular-nums">
            {allSpellingItems.length} items
          </Badge>
        </div>

        <p className="text-sm text-muted-foreground">
          Names, postcodes and codes from real IELTS recordings.
        </p>
      </div>

      {blocks.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
          No spelling items available yet.
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {blocks.map((blockItems, idx) => (
            <SpellingBlockSection
              key={idx}
              blockIndex={idx}
              blockItems={blockItems}
              solvedKeys={solvedKeys}
              totalItemsByLesson={totalItemsByLesson}
              defaultExpanded={idx === 0}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Numbers, Dates & Prices Block Accordion                                 */
/* -------------------------------------------------------------------------- */

type NumbersTabCategory = Extract<
  SpellingCategoryFilter,
  "all" | "number" | "date" | "time" | "price"
>;

export interface NumbersHubClientProps {
  items: readonly AggregatedSpellingItem[];
  lookup: Record<string, LessonLookupEntry>;
}

function NumbersBlockSection({
  blockIndex,
  blockItems,
  solvedKeys,
  totalItemsByLesson,
  defaultExpanded,
}: {
  blockIndex: number;
  blockItems: readonly AggregatedSpellingItem[];
  solvedKeys: ReadonlySet<string>;
  totalItemsByLesson: Record<string, number>;
  defaultExpanded: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [category, setCategory] = useState<NumbersTabCategory>("all");

  const filteredItems = useMemo(
    () =>
      filterSpellingItems(blockItems, {
        mode: "numbers",
        category,
        includePostcodes: false,
      }),
    [blockItems, category]
  );

  const solvedInBlock = useMemo(
    () =>
      blockItems.filter((entry) =>
        solvedKeys.has(
          getCompositeItemKey(
            entry.lessonId,
            "spelling",
            getSpellingItemKey(entry.item)
          )
        )
      ).length,
    [blockItems, solvedKeys]
  );

  const progressPct =
    blockItems.length > 0
      ? Math.round((solvedInBlock / blockItems.length) * 100)
      : 0;

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-5"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
            <Layers className="size-4" strokeWidth={1.75} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-heading text-base font-semibold text-foreground">
                Block {blockIndex + 1}
              </h2>
              <span className="text-[13px] tabular-nums text-muted-foreground">
                {solvedInBlock} / {blockItems.length} solved
              </span>
            </div>
            <div className="mt-1.5 flex items-center">
              <Progress
                value={progressPct}
                aria-label={`Block ${blockIndex + 1} progress`}
                className="h-1.5 flex-1"
              />
            </div>
          </div>
        </div>

        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform duration-150",
            expanded ? "rotate-180" : "rotate-0"
          )}
        />
      </button>

      {expanded ? (
        <div className="flex flex-col gap-4 border-t border-border bg-background/40 p-3 sm:p-4">
          <Tabs
            value={category}
            onValueChange={(value) => setCategory(value as NumbersTabCategory)}
          >
            <TabsList className="h-auto flex-wrap justify-start">
              <TabsTrigger value="all" className="px-3 py-1">
                All
              </TabsTrigger>
              <TabsTrigger value="number" className="px-3 py-1">
                Numbers
              </TabsTrigger>
              <TabsTrigger value="date" className="px-3 py-1">
                Dates
              </TabsTrigger>
              <TabsTrigger value="time" className="px-3 py-1">
                Times
              </TabsTrigger>
              <TabsTrigger value="price" className="px-3 py-1">
                Prices
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <SpellingWorkspace
            items={filteredItems}
            totalItemsByLesson={totalItemsByLesson}
            emptyMessage="No number, date, time, or price items in this block match the selected filter."
          />
        </div>
      ) : null}
    </section>
  );
}

export function NumbersHubClient({ items, lookup }: NumbersHubClientProps) {
  const allNumberItems = useMemo(
    () =>
      filterSpellingItems(items, {
        mode: "numbers",
        category: "all",
        includePostcodes: false,
      }),
    [items]
  );

  const blocks = useMemo(
    () => chunkIntoBlocks(allNumberItems, BLOCK_SIZE),
    [allNumberItems]
  );

  const solvedKeys = useSolvedSpellingKeys(allNumberItems);

  const totalItemsByLesson = useMemo(
    () => buildTotalsByLesson(lookup, "spelling"),
    [lookup]
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <Link
          href="/"
          className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          <span>Back to Lessons</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground">
            Numbers, Dates &amp; Prices
          </h1>
          <Badge variant="secondary" className="text-[13px] tabular-nums">
            {allNumberItems.length} items
          </Badge>
        </div>

        <p className="text-sm text-muted-foreground">
          Figures, dates, times, prices and phone numbers from real IELTS
          recordings.
        </p>
      </div>

      {blocks.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
          No number, date, time, or price items available yet.
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {blocks.map((blockItems, idx) => (
            <NumbersBlockSection
              key={idx}
              blockIndex={idx}
              blockItems={blockItems}
              solvedKeys={solvedKeys}
              totalItemsByLesson={totalItemsByLesson}
              defaultExpanded={idx === 0}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Legacy Answer-Only Hub (kept for /answer-only compatibility)            */
/* -------------------------------------------------------------------------- */

type PartSelectValue = "all" | "1" | "2" | "3" | "4";
type AnswerTypeFilter = "all" | "completion" | "choice";

export interface AnswerOnlyHubClientProps {
  items: readonly AggregatedAnswerItem[];
  lookup: Record<string, LessonLookupEntry>;
}

export function AnswerOnlyHubClient({
  items,
  lookup,
}: AnswerOnlyHubClientProps) {
  const [partFilter, setPartFilter] = useState<PartSelectValue>("all");
  const [typeFilter, setTypeFilter] = useState<AnswerTypeFilter>("all");
  const [lessonId, setLessonId] = useState<string>("all");

  const itemsByPartAndType = useMemo(() => {
    return items.filter((entry) => {
      if (partFilter !== "all" && String(entry.partNumber) !== partFilter) {
        return false;
      }
      const isChoice = isChoiceQuestion(entry.item);
      if (typeFilter === "choice" && !isChoice) {
        return false;
      }
      if (typeFilter === "completion" && isChoice) {
        return false;
      }
      return true;
    });
  }, [items, partFilter, typeFilter]);

  const lessonOptions = useMemo(() => {
    const seen = new Set<string>();
    const options: { id: string; label: string }[] = [];
    for (const entry of itemsByPartAndType) {
      if (seen.has(entry.lessonId)) continue;
      seen.add(entry.lessonId);
      const meta = lookup[entry.lessonId];
      options.push({
        id: entry.lessonId,
        label: meta
          ? `Test ${meta.testNumber} · Part ${meta.partNumber} — ${meta.title}`
          : `Part ${entry.partNumber} — ${entry.lessonTitle}`,
      });
    }
    return options;
  }, [itemsByPartAndType, lookup]);

  const effectiveLessonId = lessonOptions.some((opt) => opt.id === lessonId)
    ? lessonId
    : "all";

  const filteredItems = useMemo(() => {
    if (effectiveLessonId === "all") return itemsByPartAndType;
    return itemsByPartAndType.filter(
      (entry) => entry.lessonId === effectiveLessonId
    );
  }, [effectiveLessonId, itemsByPartAndType]);

  const totalItemsByLesson = useMemo(
    () => buildTotalsByLesson(lookup, "answers"),
    [lookup]
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href="/"
            className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            <span>Back to Lessons</span>
          </Link>
          <Link
            href="/answer-dictation"
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            <span>Open Answer Dictation</span>
            <ExternalLink className="size-3.5" />
          </Link>
        </div>

        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground">
          Answer-Only
        </h1>
      </div>

      <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-border bg-card p-3 sm:grid-cols-3">
        <Select
          value={partFilter}
          onValueChange={(value) => setPartFilter(value as PartSelectValue)}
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
          value={typeFilter}
          onValueChange={(value) => setTypeFilter(value as AnswerTypeFilter)}
        >
          <SelectTrigger aria-label="Filter by question type" className="w-full">
            <SelectValue placeholder="All types" />
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            <SelectItem value="all">All types</SelectItem>
            <SelectItem value="completion">Completion</SelectItem>
            <SelectItem value="choice">Multiple choice</SelectItem>
          </SelectContent>
        </Select>

        <Select value={effectiveLessonId} onValueChange={setLessonId}>
          <SelectTrigger aria-label="Filter by lesson" className="w-full">
            <SelectValue placeholder="All lessons" />
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            <SelectItem value="all">All lessons</SelectItem>
            {lessonOptions.map((opt) => (
              <SelectItem key={opt.id} value={opt.id}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <AnswerOnlyWorkspace
        items={filteredItems}
        showLessonBadge
        totalItemsByLesson={totalItemsByLesson}
        emptyMessage="No answer-only questions match your selected part, type, and lesson."
      />
    </div>
  );
}
