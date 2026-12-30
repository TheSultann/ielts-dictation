import type { Metadata } from "next";
import { AppShell } from "@/components/navigation/AppShell";
import { ProgressDashboardClient } from "@/components/progress/ProgressDashboardClient";
import { getCatalog, getLessonLookupMap } from "@/lib/lessons.server";

export const metadata: Metadata = {
  title: "Mistake Notebook — Cadence",
  description:
    "Review unresolved IELTS Listening mistakes, replay audio clips, and retry inline.",
};

export default async function MistakesPage() {
  const [catalog, lookup] = await Promise.all([
    getCatalog(),
    getLessonLookupMap(),
  ]);

  return (
    <AppShell>
      <ProgressDashboardClient
        catalog={catalog}
        lookup={lookup}
        initialFocus="mistakes"
      />
    </AppShell>
  );
}
