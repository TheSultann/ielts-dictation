import fs from "node:fs";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import { getAudioUrl } from "@/lib/config";
import type { IeltsCatalogIndex, IeltsListeningLesson } from "@/lib/types";

const rootDir = path.resolve(__dirname, "../..");

function loadJson(relativePath: string): unknown {
  const fullPath = path.join(rootDir, relativePath);
  return JSON.parse(fs.readFileSync(fullPath, "utf8"));
}

describe("contracts and core configuration", () => {
  it("validates a canonical lesson payload against lesson.schema.json", () => {
    const ajv = new Ajv2020({ allErrors: true });
    addFormats(ajv);
    const schema = loadJson("contracts/lesson.schema.json") as Record<string, unknown>;
    const validate = ajv.compile(schema);

    const sampleLesson: IeltsListeningLesson = {
      schemaVersion: 1,
      id: "cam19-t1-p1",
      book: "Cambridge IELTS 19",
      testNumber: 1,
      partNumber: 1,
      title: "Park Educational Visits Overview",
      level: "B2",
      audioPath: "ielts/cam19/test1-part1.m4a",
      durationSec: 384.2,
      peaks: Array.from({ length: 100 }, () => 0.25),
      segments: [
        {
          index: 1,
          speaker: "A",
          isInstruction: false,
          start: 18.42,
          end: 21.85,
          displayText: "Altogether the park covers 170 acres.",
          tokens: [
            { text: "Altogether", start: 18.5, end: 19.05 },
            { text: "170", start: 19.9, end: 20.55, alternates: ["one hundred seventy"] },
          ],
        },
      ],
      spellingItems: [
        {
          id: "sp-1",
          kind: "name",
          start: 44.1,
          end: 49.3,
          prompt: "Surname",
          answer: "Caulfield",
          acceptedAnswers: ["Caulfield"],
        },
      ],
      answerItems: [
        {
          questionNumber: 1,
          questionType: "note_completion",
          wordLimit: {
            maxWords: 1,
            allowNumber: true,
            label: "ONE WORD AND/OR A NUMBER",
          },
          promptWithBlank: "Cost per child: £____",
          windowStart: 82.0,
          windowEnd: 98.5,
          acceptedAnswers: ["4.95"],
          distractor: {
            trapText: "5.50",
            trapTime: 86.4,
            answerTime: 93.2,
            pattern: "self_correction",
          },
        },
      ],
    };

    const valid = validate(sampleLesson);
    expect(validate.errors).toBeNull();
    expect(valid).toBe(true);
  });

  it("validates a catalog index against catalog.schema.json", () => {
    const ajv = new Ajv2020({ allErrors: true });
    addFormats(ajv);
    const schema = loadJson("contracts/catalog.schema.json") as Record<string, unknown>;
    const validate = ajv.compile(schema);

    const sampleCatalog: IeltsCatalogIndex = {
      schemaVersion: 1,
      updatedAt: "2026-12-25T00:00:00Z",
      lessons: [
        {
          id: "cam19-t1-p1",
          slug: "cam19-test-1-part-1",
          book: "Cambridge IELTS 19",
          testNumber: 1,
          partNumber: 1,
          title: "Park Educational Visits Overview",
          level: "B2",
          durationSec: 384.2,
          dataPath: "data/ielts/cam19/test1-part1.json",
          counts: {
            segments: 67,
            spelling: 2,
            answers: 10,
            distractors: 4,
          },
        },
      ],
    };

    const valid = validate(sampleCatalog);
    expect(validate.errors).toBeNull();
    expect(valid).toBe(true);
  });

  it("resolves audio paths cleanly without double slashes", () => {
    expect(getAudioUrl("/ielts/cam19/test1-part1.m4a")).toBe(
      "https://huggingface.co/datasets/S7ltan/ielts-audio/resolve/main/ielts/cam19/test1-part1.m4a"
    );
    expect(() => getAudioUrl("/")).toThrow();
  });

  it("keeps amplify.jsonc valid strict JSON without trailing commas", () => {
    const raw = fs.readFileSync(path.join(rootDir, "amplify.jsonc"), "utf8");
    expect(() => JSON.parse(raw)).not.toThrow();
  });
});
