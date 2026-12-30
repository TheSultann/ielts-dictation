import type { Metadata } from "next";
import { NumbersHubClient } from "@/components/catalog/DrillHubClients";
import { AppShell } from "@/components/navigation/AppShell";
import {
  getAggregatedSpellingItems,
  getLessonLookupMap,
} from "@/lib/lessons.server";

export const metadata: Metadata = {
  title: "Numbers, Dates & Prices — Cadence",
  description:
    "Focused IELTS Listening drills for numbers, dates, times, prices, and phone digits.",
};

export default async function NumbersPage() {
  const [items, lookup] = await Promise.all([
    getAggregatedSpellingItems(),
    getLessonLookupMap(),
  ]);

  return (
    <AppShell>
      <NumbersHubClient items={items} lookup={lookup} />
    </AppShell>
  );
}
