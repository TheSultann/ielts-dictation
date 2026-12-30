import fs from "node:fs";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import { filterSpellingItems } from "@/lib/lessons";
import {
  getAggregatedAnswerItems,
  getAggregatedSpellingItems,
  getCatalog,
  getLessonById,
  getLessonLookupMap,
  resolveLessonDataPath,
} from "@/lib/lessons.server";
import type { IeltsCatalogIndex, IeltsListeningLesson } from "@/lib/types";

const rootDir = path.resolve(__dirname, "../..");

function loadJson(relativePath: string): unknown {
  const fullPath = path.join(rootDir, relativePath);
  return JSON.parse(fs.readFileSync(fullPath, "utf8")) as unknown;
}

describe("real catalog and lesson data contracts", () => {
  const ajv = new Ajv2020({ allErrors: true });
  addFormats(ajv);

  const catalogSchema = loadJson("contracts/catalog.schema.json") as Record<string, unknown>;
  const lessonSchema = loadJson("contracts/lesson.schema.json") as Record<string, unknown>;
  const validateCatalog = ajv.compile(catalogSchema);
  const validateLesson = ajv.compile(lessonSchema);

  it("validates public/data/catalog.json against catalog.schema.json", () => {
    const catalog = loadJson("public/data/catalog.json");
    const valid = validateCatalog(catalog);

    expect(validateCatalog.errors).toBeNull();
    expect(valid).toBe(true);
  });

  it("validates every real lesson in catalog.json against lesson.schema.json and verifies counts", () => {
    const catalog = loadJson("public/data/catalog.json") as IeltsCatalogIndex;
    expect(catalog.lessons.length).toBeGreaterThanOrEqual(4);

    for (const entry of catalog.lessons) {
      const lessonRaw = loadJson(path.join("public", entry.dataPath));
      const valid = validateLesson(lessonRaw);

      expect(validateLesson.errors).toBeNull();
      expect(valid).toBe(true);

      const lesson = lessonRaw as IeltsListeningLesson;
      expect(lesson.id).toBe(entry.id);
      expect(lesson.book).toBe(entry.book);
      expect(lesson.testNumber).toBe(entry.testNumber);
      expect(lesson.partNumber).toBe(entry.partNumber);
      expect(lesson.title).toBe(entry.title);
      expect(lesson.level).toBe(entry.level);
      expect(lesson.durationSec).toBe(entry.durationSec);

      expect(entry.counts.segments).toBe(lesson.segments.length);
      expect(entry.counts.spelling).toBe(lesson.spellingItems.length);
      expect(entry.counts.answers).toBe(lesson.answerItems.length);
      expect(entry.counts.distractors).toBe(
        lesson.answerItems.filter((item) => item.distractor !== undefined).length
      );
    }
  });
});

describe("server lesson loaders and path safety", () => {
  it("loads the catalog via getCatalog()", async () => {
    const catalog = await getCatalog();
    expect(catalog.schemaVersion).toBe(1);
    expect(catalog.lessons.map((lesson) => lesson.id)).toEqual([
      "practice-t1-p1",
      "practice-t1-p2",
      "practice-t1-p3",
      "practice-t1-p4",
    ]);
  });

  it("loads lessons by id and slug, and returns null for unknown ids", async () => {
    const byId = await getLessonById("practice-t1-p1");
    expect(byId).not.toBeNull();
    expect(byId?.id).toBe("practice-t1-p1");
    expect(byId?.title).toBe("Winsham Farm Residential Centre");

    const bySlug = await getLessonById("practice-test-1-part-1");
    expect(bySlug).not.toBeNull();
    expect(bySlug?.id).toBe("practice-t1-p1");
    expect(bySlug?.title).toBe(byId?.title);

    const missing = await getLessonById("non-existent");
    expect(missing).toBeNull();
  });

  it("rejects path traversal and absolute paths in resolveLessonDataPath()", () => {
    expect(() => resolveLessonDataPath("../secrets.json")).toThrow(/traversal/i);
    expect(() => resolveLessonDataPath("data/../../secrets.json")).toThrow(/traversal/i);
    expect(() => resolveLessonDataPath(path.resolve(rootDir, "secrets.json"))).toThrow(
      /invalid lesson datapath/i
    );
    expect(() => resolveLessonDataPath("/etc/passwd")).toThrow(/invalid lesson datapath/i);

    const validPath = resolveLessonDataPath("data/lessons/practice-t1/practice-t1-p1.json");
    expect(validPath).toBe(
      path.resolve(rootDir, "public", "data", "lessons", "practice-t1", "practice-t1-p1.json")
    );
  });
});

describe("cross-lesson aggregations, lookup map, and spelling/number filtering", () => {
  it("aggregates spelling items, answer items, distractors, and builds lesson lookup map", async () => {
    const catalog = await getCatalog();
    const expectedSpellingTotal = catalog.lessons.reduce(
      (sum, lesson) => sum + lesson.counts.spelling,
      0
    );
    const expectedAnswersTotal = catalog.lessons.reduce(
      (sum, lesson) => sum + lesson.counts.answers,
      0
    );
    const expectedDistractorsTotal = catalog.lessons.reduce(
      (sum, lesson) => sum + lesson.counts.distractors,
      0
    );

    const allSpelling = await getAggregatedSpellingItems();
    expect(allSpelling).toHaveLength(expectedSpellingTotal);
    expect(allSpelling[0]?.audioPath).toMatch(/\.m4a$/);

    const allAnswers = await getAggregatedAnswerItems();
    expect(allAnswers).toHaveLength(expectedAnswersTotal);

    const distractorsOnly = await getAggregatedAnswerItems({ distractorsOnly: true });
    expect(distractorsOnly).toHaveLength(expectedDistractorsTotal);
    expect(distractorsOnly.every((entry) => entry.item.distractor !== undefined)).toBe(true);

    const lookupMap = await getLessonLookupMap();
    expect(Object.keys(lookupMap)).toEqual(catalog.lessons.map((lesson) => lesson.id));
    for (const entry of catalog.lessons) {
      const lookup = lookupMap[entry.id];
      expect(lookup).toBeDefined();
      expect(lookup?.slug).toBe(entry.slug);
      expect(lookup?.dataPath).toBe(entry.dataPath);
      expect(lookup?.audioPath).toMatch(/\.m4a$/);
      expect(lookup?.counts).toEqual(entry.counts);
    }
  });

  it("filters spelling items accurately for /spelling and /numbers modes", async () => {
    const allSpelling = await getAggregatedSpellingItems();

    const spellingModeItems = filterSpellingItems(allSpelling, { mode: "spelling" });
    expect(
      spellingModeItems.every((entry) =>
        ["name", "postcode", "code"].includes(entry.item.kind)
      )
    ).toBe(true);
    expect(spellingModeItems.map((entry) => entry.item.answer)).toEqual(
      expect.arrayContaining(["Cotehele", "SH12 1LQ"])
    );

    const numbersWithoutPostcodes = filterSpellingItems(allSpelling, {
      mode: "numbers",
      includePostcodes: false,
    });
    expect(
      numbersWithoutPostcodes.every((entry) =>
        ["number", "date", "time", "price", "phone"].includes(entry.item.kind)
      )
    ).toBe(true);
    expect(numbersWithoutPostcodes.some((entry) => entry.item.kind === "postcode")).toBe(false);

    const numbersWithPostcodes = filterSpellingItems(allSpelling, {
      mode: "numbers",
      includePostcodes: true,
    });
    expect(numbersWithPostcodes).toHaveLength(numbersWithoutPostcodes.length + 1);
    expect(numbersWithPostcodes.some((entry) => entry.item.kind === "postcode")).toBe(true);
    expect(numbersWithPostcodes.map((entry) => entry.item.answer)).toContain("SH12 1LQ");
  });
});
