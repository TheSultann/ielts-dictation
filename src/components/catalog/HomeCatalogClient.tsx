"use client";

import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  Calculator,
  Headphones,
  MessageSquareText,
  SpellCheck,
} from "lucide-react";

export interface HomeModeCounts {
  lessons: number;
  segmentsTotal: number;
  segmentsWithoutIntro: number;
  answers: number;
  spelling: number;
  numbers: number;
}

export interface HomeCatalogClientProps {
  counts: HomeModeCounts;
}

export function HomeCatalogClient({ counts }: HomeCatalogClientProps) {
  const visibleSegments = counts.segmentsWithoutIntro;

  return (
    <div className="flex flex-col gap-8">
      {/* Calm study-first header */}
      <header className="flex flex-col gap-1.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          IELTS Listening Practice
        </h1>
        <p className="text-sm text-muted-foreground sm:text-base">
          Train full dictation, answer dictation, spelling, and numbers using
          real IELTS recordings.
        </p>
      </header>

      {/* 4 Practice Modes Grid */}
      <section aria-labelledby="practice-modes-heading" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2
            id="practice-modes-heading"
            className="font-heading text-sm font-semibold tracking-wide text-muted-foreground uppercase"
          >
            Practice Modes
          </h2>
          <span className="text-[13px] tabular-nums text-muted-foreground">
            {counts.lessons} {counts.lessons === 1 ? "part" : "parts"} available
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {/* 1. Full Dictation */}
          <Link
            href="/books"
            className="group flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-4 transition-colors duration-120 hover:border-primary/40 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                  <Headphones className="size-5" strokeWidth={1.75} />
                </span>
                <div className="flex flex-col gap-2">
                  <h3 className="font-heading text-[17px] font-semibold leading-snug text-foreground">
                    Full Dictation
                  </h3>
                  <p className="text-sm leading-normal text-slate-500">
                    Transcribe full recordings segment by segment.
                  </p>
                </div>
              </div>

              <ArrowRight className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform duration-120 group-hover:translate-x-0.5 group-hover:text-primary" />
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[13px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <BookOpen className="size-3.5 text-primary" />
                {counts.lessons} test parts
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {visibleSegments} segments
              </span>
            </div>
          </Link>

          {/* 2. Answer Dictation */}
          <Link
            href="/answer-dictation"
            className="group flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-4 transition-colors duration-120 hover:border-primary/40 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                  <MessageSquareText className="size-5" strokeWidth={1.75} />
                </span>
                <div className="flex flex-col gap-2">
                  <h3 className="font-heading text-[17px] font-semibold leading-snug text-foreground">
                    Answer Dictation
                  </h3>
                  <p className="text-sm leading-normal text-slate-500">
                    Dictate the sentence with the answer, then choose the answer.
                  </p>
                </div>
              </div>

              <ArrowRight className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform duration-120 group-hover:translate-x-0.5 group-hover:text-primary" />
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[13px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <BookOpen className="size-3.5 text-primary" />
                {counts.lessons} test parts
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {counts.answers} questions
              </span>
            </div>
          </Link>

          {/* 3. Spelling */}
          <Link
            href="/spelling"
            className="group flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-4 transition-colors duration-120 hover:border-primary/40 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                  <SpellCheck className="size-5" strokeWidth={1.75} />
                </span>
                <div className="flex flex-col gap-2">
                  <h3 className="font-heading text-[17px] font-semibold leading-snug text-foreground">
                    Spelling
                  </h3>
                  <p className="text-sm leading-normal text-slate-500">
                    Names, postcodes and codes from real IELTS recordings.
                  </p>
                </div>
              </div>

              <ArrowRight className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform duration-120 group-hover:translate-x-0.5 group-hover:text-primary" />
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[13px] text-muted-foreground">
              <span className="tabular-nums">
                {counts.spelling} {counts.spelling === 1 ? "item" : "items"}
              </span>
            </div>
          </Link>

          {/* 4. Numbers, Dates & Prices */}
          <Link
            href="/numbers"
            className="group flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-4 transition-colors duration-120 hover:border-primary/40 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                  <Calculator className="size-5" strokeWidth={1.75} />
                </span>
                <div className="flex flex-col gap-2">
                  <h3 className="font-heading text-[17px] font-semibold leading-snug text-foreground">
                    Numbers, Dates &amp; Prices
                  </h3>
                  <p className="text-sm leading-normal text-slate-500">
                    Figures, dates, times, prices and phone numbers from real
                    IELTS recordings.
                  </p>
                </div>
              </div>

              <ArrowRight className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform duration-120 group-hover:translate-x-0.5 group-hover:text-primary" />
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[13px] text-muted-foreground">
              <span className="tabular-nums">
                {counts.numbers} {counts.numbers === 1 ? "item" : "items"}
              </span>
            </div>
          </Link>
        </div>
      </section>
    </div>
  );
}
