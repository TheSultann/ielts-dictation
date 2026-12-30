import type { Metadata } from "next";
import { BooksAccordionClient } from "@/components/catalog/BooksAccordionClient";
import { AppShell } from "@/components/navigation/AppShell";
import { getCatalog, getLessonById } from "@/lib/lessons.server";

export const metadata: Metadata = {
  title: "Full Dictation Books — Cadence",
  description:
    "Browse IELTS Listening Part 1–4 recordings grouped by test book for full dictation practice.",
};

export default async function BooksPage() {
  const catalog = await getCatalog();
  const lessons = await Promise.all(
    catalog.lessons.map((entry) => getLessonById(entry.id))
  );

  const realSegmentCounts: Record<string, number> = {};
  for (const lesson of lessons) {
    if (!lesson) continue;
    realSegmentCounts[lesson.id] = lesson.segments.filter(
      (seg) => !seg.isInstruction
    ).length;
  }

  return (
    <AppShell>
      <BooksAccordionClient
        catalog={catalog}
        realSegmentCounts={realSegmentCounts}
      />
    </AppShell>
  );
}
