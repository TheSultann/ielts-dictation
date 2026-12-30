import type { Metadata } from "next";
import { AnswerOnlyHubClient } from "@/components/catalog/DrillHubClients";
import { AppShell } from "@/components/navigation/AppShell";
import {
  getAggregatedAnswerItems,
  getLessonLookupMap,
} from "@/lib/lessons.server";

export const metadata: Metadata = {
  title: "Answer-Only Hub — Cadence",
  description:
    "Train IELTS Listening completion gaps and multiple choice with word-limit validation.",
};

export default async function AnswerOnlyPage() {
  const [items, lookup] = await Promise.all([
    getAggregatedAnswerItems(),
    getLessonLookupMap(),
  ]);

  return (
    <AppShell>
      <AnswerOnlyHubClient items={items} lookup={lookup} />
    </AppShell>
  );
}
