import {
  HomeCatalogClient,
  type HomeModeCounts,
} from "@/components/catalog/HomeCatalogClient";
import { AppShell } from "@/components/navigation/AppShell";
import { filterSpellingItems } from "@/lib/lessons";
import {
  getAggregatedSpellingItems,
  getCatalog,
  getLessonById,
} from "@/lib/lessons.server";

export default async function HomePage() {
  const [catalog, allSpellingItems] = await Promise.all([
    getCatalog(),
    getAggregatedSpellingItems(),
  ]);

  const lessons = await Promise.all(
    catalog.lessons.map((entry) => getLessonById(entry.id))
  );

  let segmentsTotal = 0;
  let segmentsWithoutIntro = 0;
  let answers = 0;

  for (const lesson of lessons) {
    if (!lesson) continue;
    segmentsTotal += lesson.segments.length;
    segmentsWithoutIntro += lesson.segments.filter(
      (seg) => !seg.isInstruction
    ).length;
    answers += lesson.answerItems.length;
  }

  const spelling = filterSpellingItems(allSpellingItems, {
    mode: "spelling",
    category: "all",
  }).length;

  const numbers = filterSpellingItems(allSpellingItems, {
    mode: "numbers",
    category: "all",
    includePostcodes: false,
  }).length;

  const counts: HomeModeCounts = {
    lessons: catalog.lessons.length,
    segmentsTotal,
    segmentsWithoutIntro,
    answers,
    spelling,
    numbers,
  };

  return (
    <AppShell>
      <HomeCatalogClient counts={counts} />
    </AppShell>
  );
}
