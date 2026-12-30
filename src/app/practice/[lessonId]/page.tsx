import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LessonPracticeClient } from "@/components/dictation/LessonPracticeClient";
import { AppShell } from "@/components/navigation/AppShell";
import { getCatalog, getLessonById } from "@/lib/lessons.server";

export const dynamicParams = false;

export async function generateStaticParams(): Promise<
  Array<{ lessonId: string }>
> {
  const catalog = await getCatalog();
  return catalog.lessons.map((lesson) => ({
    lessonId: lesson.id,
  }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ lessonId: string }>;
}): Promise<Metadata> {
  const { lessonId } = await params;
  const lesson = await getLessonById(lessonId);

  if (!lesson) {
    return {
      title: "Lesson Not Found — Cadence",
    };
  }

  return {
    title: `Test ${lesson.testNumber} · Part ${lesson.partNumber}: ${lesson.title} — Cadence`,
    description: `Practice IELTS Listening dictation, answer-only, and distractors for ${lesson.title}.`,
  };
}

export default async function PracticeLessonPage({
  params,
}: {
  params: Promise<{ lessonId: string }>;
}) {
  const { lessonId } = await params;
  const lesson = await getLessonById(lessonId);

  if (!lesson) {
    notFound();
  }

  return (
    <AppShell wide>
      <Suspense
        fallback={
          <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
            Loading practice workspace...
          </div>
        }
      >
        <LessonPracticeClient lesson={lesson} />
      </Suspense>
    </AppShell>
  );
}
