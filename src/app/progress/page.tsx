import type { Metadata } from "next";
import { AppShell } from "@/components/navigation/AppShell";
import { ProgressDashboardClient } from "@/components/progress/ProgressDashboardClient";
import { getCatalog, getLessonLookupMap } from "@/lib/lessons.server";

export const metadata: Metadata = {
  title: "Study Progress — Cadence",
  description:
    "Track your IELTS Listening streak, 7-day activity, part completion, and mistake notebook.",
};

export default async function ProgressPage() {
  const [catalog, lookup] = await Promise.all([
    getCatalog(),
    getLessonLookupMap(),
  ]);

  return (
    <AppShell>
      <ProgressDashboardClient
        catalog={catalog}
        lookup={lookup}
        initialFocus="progress"
      />
    </AppShell>
  );
}
