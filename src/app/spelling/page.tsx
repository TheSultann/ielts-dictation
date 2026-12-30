import type { Metadata } from "next";
import { SpellingHubClient } from "@/components/catalog/DrillHubClients";
import { AppShell } from "@/components/navigation/AppShell";
import {
  getAggregatedSpellingItems,
  getLessonLookupMap,
} from "@/lib/lessons.server";

export const metadata: Metadata = {
  title: "Spelling & Names — Cadence",
  description:
    "Practice dictated IELTS surnames, street names, and UK postcodes.",
};

export default async function SpellingPage() {
  const [items, lookup] = await Promise.all([
    getAggregatedSpellingItems(),
    getLessonLookupMap(),
  ]);

  return (
    <AppShell>
      <SpellingHubClient items={items} lookup={lookup} />
    </AppShell>
  );
}
