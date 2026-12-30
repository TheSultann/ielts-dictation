import type {
  AnswerItem,
  CatalogLessonEntry,
  CefrLevel,
  IeltsListeningLesson,
  SpellingItem,
  SpellingKind,
} from "@/lib/types";

export interface AggregatedSpellingItem {
  lessonId: string;
  lessonTitle: string;
  book: string;
  testNumber: number;
  partNumber: 1 | 2 | 3 | 4;
  audioPath: string;
  item: SpellingItem;
}

export interface AggregatedAnswerItem {
  lessonId: string;
  lessonTitle: string;
  book: string;
  testNumber: number;
  partNumber: 1 | 2 | 3 | 4;
  audioPath: string;
  item: AnswerItem;
}

export interface LessonLookupEntry {
  id: string;
  slug: string;
  book: string;
  testNumber: number;
  partNumber: 1 | 2 | 3 | 4;
  title: string;
  level: CefrLevel;
  durationSec: number;
  dataPath: string;
  audioPath: string;
  counts: CatalogLessonEntry["counts"];
}

export const SPELLING_NAME_KINDS = ["name", "postcode", "code"] as const satisfies readonly SpellingKind[];

export const NUMBER_DATE_PRICE_KINDS = [
  "number",
  "date",
  "time",
  "price",
  "phone",
] as const satisfies readonly SpellingKind[];

export type SpellingCategoryFilter =
  | "all"
  | "names"
  | "postcodes"
  | "number"
  | "date"
  | "time"
  | "price"
  | "phone"
  | "postcode";

export interface FilterSpellingItemsOptions {
  mode?: "spelling" | "numbers";
  category?: SpellingCategoryFilter;
  includePostcodes?: boolean;
  lessonId?: string;
}

const SPELLING_NAME_KIND_SET = new Set<SpellingKind>(SPELLING_NAME_KINDS);
const NUMBER_DATE_PRICE_KIND_SET = new Set<SpellingKind>(NUMBER_DATE_PRICE_KINDS);
const NUMBER_CATEGORY_SET = new Set<SpellingCategoryFilter>([
  "number",
  "date",
  "time",
  "price",
  "phone",
  "postcode",
]);

export function filterSpellingItems(
  items: readonly AggregatedSpellingItem[],
  options: FilterSpellingItemsOptions = {}
): AggregatedSpellingItem[] {
  const {
    mode,
    category = "all",
    includePostcodes,
    lessonId,
  } = options;

  const isNumbersMode =
    mode === "numbers" ||
    (mode === undefined &&
      (includePostcodes !== undefined || NUMBER_CATEGORY_SET.has(category)));

  return items.filter((entry) => {
    if (lessonId && lessonId !== "all" && entry.lessonId !== lessonId) {
      return false;
    }

    const kind = entry.item.kind;

    if (isNumbersMode) {
      const allowPostcodes = Boolean(includePostcodes);
      const isAllowedKind =
        NUMBER_DATE_PRICE_KIND_SET.has(kind) ||
        (allowPostcodes && kind === "postcode");

      if (!isAllowedKind) {
        return false;
      }

      if (category !== "all") {
        return kind === category;
      }

      return true;
    }

    // Spelling & Names mode (/spelling)
    if (!SPELLING_NAME_KIND_SET.has(kind)) {
      return false;
    }

    if (category === "names") {
      return kind === "name";
    }

    if (category === "postcodes") {
      return kind === "postcode" || kind === "code";
    }

    return true;
  });
}

const lessonFetchCache = new Map<string, Promise<IeltsListeningLesson>>();

export function fetchLessonByDataPath(
  dataPath: string
): Promise<IeltsListeningLesson> {
  const trimmed = dataPath.trim().replace(/^\/+/, "");
  if (!trimmed) {
    return Promise.reject(new Error("Lesson dataPath must not be empty"));
  }

  const normalizedUrl = `/${trimmed}`;
  const cached = lessonFetchCache.get(normalizedUrl);
  if (cached) {
    return cached;
  }

  const request = fetch(normalizedUrl)
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(
          `Failed to load lesson data from ${normalizedUrl}: ${response.status} ${response.statusText}`.trim()
        );
      }
      return (await response.json()) as IeltsListeningLesson;
    })
    .catch((err) => {
      lessonFetchCache.delete(normalizedUrl);
      throw err;
    });

  lessonFetchCache.set(normalizedUrl, request);
  return request;
}
