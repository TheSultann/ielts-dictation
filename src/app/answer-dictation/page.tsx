import { BooksAccordionClient } from "@/components/catalog/BooksAccordionClient";
import { AppShell } from "@/components/navigation/AppShell";
import { getCatalog } from "@/lib/lessons.server";

export default async function AnswerDictationCatalogPage() {
  const catalog = await getCatalog();

  return (
    <AppShell>
      <BooksAccordionClient catalog={catalog} mode="answer_only" />
    </AppShell>
  );
}
