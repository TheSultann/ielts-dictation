import { readFile } from "node:fs/promises";
import path from "node:path";
import type { IeltsCatalogIndex, IeltsListeningLesson } from "@/lib/types";
import type {
  AggregatedAnswerItem,
  AggregatedSpellingItem,
  LessonLookupEntry,
} from "@/lib/lessons";

const PUBLIC_DIR = path.resolve(process.cwd(), "public");
const CATALOG_PATH = path.join(PUBLIC_DIR, "data", "catalog.json");

export function resolveLessonDataPath(dataPath: string): string {
  const trimmed = dataPath.trim();
  if (!trimmed || path.isAbsolute(trimmed)) {
    throw new Error(`Invalid lesson dataPath: "${dataPath}"`);
  }

  const resolved = path.resolve(PUBLIC_DIR, trimmed);
  const publicPrefix = PUBLIC_DIR.endsWith(path.sep)
    ? PUBLIC_DIR
    : `${PUBLIC_DIR}${path.sep}`;

  if (!resolved.startsWith(publicPrefix)) {
    throw new Error(`Path traversal rejected for dataPath: "${dataPath}"`);
  }

  return resolved;
}

async function readJsonFile<T>(filePath: string): Promise<T> {
  const raw = await readFile(filePath, "utf8");
  return JSON.parse(raw) as T;
}

export async function getCatalog(): Promise<IeltsCatalogIndex> {
  return readJsonFile<IeltsCatalogIndex>(CATALOG_PATH);
}

export async function getLessonById(
  lessonId: string
): Promise<IeltsListeningLesson | null> {
  const normalizedId = lessonId.trim();
  if (!normalizedId) {
    return null;
  }

  const catalog = await getCatalog();
  const entry = catalog.lessons.find(
    (lesson) => lesson.id === normalizedId || lesson.slug === normalizedId
  );

  if (!entry) {
    return null;
  }

  const resolvedPath = resolveLessonDataPath(entry.dataPath);
  return readJsonFile<IeltsListeningLesson>(resolvedPath);
}

export async function getAggregatedSpellingItems(): Promise<
  AggregatedSpellingItem[]
> {
  const catalog = await getCatalog();
  const lessons = await Promise.all(
    catalog.lessons.map(async (entry) => {
      const resolvedPath = resolveLessonDataPath(entry.dataPath);
      return readJsonFile<IeltsListeningLesson>(resolvedPath);
    })
  );

  const items: AggregatedSpellingItem[] = [];
  for (const lesson of lessons) {
    for (const item of lesson.spellingItems) {
      items.push({
        lessonId: lesson.id,
        lessonTitle: lesson.title,
        book: lesson.book,
        testNumber: lesson.testNumber,
        partNumber: lesson.partNumber,
        audioPath: lesson.audioPath,
        item,
      });
    }
  }

  return items;
}

export async function getAggregatedAnswerItems(options?: {
  distractorsOnly?: boolean;
}): Promise<AggregatedAnswerItem[]> {
  const distractorsOnly = options?.distractorsOnly ?? false;
  const catalog = await getCatalog();
  const lessons = await Promise.all(
    catalog.lessons.map(async (entry) => {
      const resolvedPath = resolveLessonDataPath(entry.dataPath);
      return readJsonFile<IeltsListeningLesson>(resolvedPath);
    })
  );

  const items: AggregatedAnswerItem[] = [];
  for (const lesson of lessons) {
    for (const item of lesson.answerItems) {
      if (distractorsOnly && item.distractor === undefined) {
        continue;
      }
      items.push({
        lessonId: lesson.id,
        lessonTitle: lesson.title,
        book: lesson.book,
        testNumber: lesson.testNumber,
        partNumber: lesson.partNumber,
        audioPath: lesson.audioPath,
        item,
      });
    }
  }

  return items;
}

export async function getLessonLookupMap(): Promise<
  Record<string, LessonLookupEntry>
> {
  const catalog = await getCatalog();
  const entries = await Promise.all(
    catalog.lessons.map(async (entry) => {
      const resolvedPath = resolveLessonDataPath(entry.dataPath);
      const lesson = await readJsonFile<IeltsListeningLesson>(resolvedPath);
      const lookupEntry: LessonLookupEntry = {
        id: entry.id,
        slug: entry.slug,
        book: entry.book,
        testNumber: entry.testNumber,
        partNumber: entry.partNumber,
        title: entry.title,
        level: entry.level,
        durationSec: entry.durationSec,
        dataPath: entry.dataPath,
        audioPath: lesson.audioPath,
        counts: entry.counts,
      };
      return [entry.id, lookupEntry] as const;
    })
  );

  return Object.fromEntries(entries);
}
