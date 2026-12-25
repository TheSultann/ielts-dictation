import type { IeltsListeningLesson, TrainingMode } from "@/lib/types";
import type { AudioClip } from "./types";

export const DEFAULT_SPEED_PRESETS: readonly number[] = [0.75, 0.85, 1.0, 1.15];

export interface BuildLessonClipsOptions {
  /**
   * When true, omits segments marked `isInstruction: true` in dictation mode.
   * Matches `UserProfileRow.skip_instructions`. Defaults to false.
   */
  skipInstructions?: boolean;
}

export function buildLessonClips(
  lesson: IeltsListeningLesson,
  mode: TrainingMode,
  options: BuildLessonClipsOptions = {}
): AudioClip[] {
  const skipInstructions = options.skipInstructions ?? false;

  switch (mode) {
    case "dictation":
      return lesson.segments
        .filter((seg) => !(skipInstructions && seg.isInstruction))
        .map((seg) => ({
          id: `seg-${seg.index}`,
          start: seg.start,
          end: seg.end,
          isInstruction: seg.isInstruction,
          label: seg.displayText,
        }));

    case "spelling":
      return lesson.spellingItems.map((item) => ({
        id: item.id,
        start: item.start,
        end: item.end,
        label: item.prompt,
      }));

    case "answer_only":
      return lesson.answerItems.map((item) => ({
        id: `q-${item.questionNumber}`,
        start: item.windowStart,
        end: item.windowEnd,
        label: item.promptWithBlank,
      }));

    case "distractor":
      return lesson.answerItems
        .filter((item) => item.distractor !== undefined)
        .map((item) => ({
          id: `q-${item.questionNumber}`,
          start: item.windowStart,
          end: item.windowEnd,
          label: item.promptWithBlank,
        }));
  }
}

export function clampPlaybackRate(
  rate: number,
  min = 0.7,
  max = 1.25
): number {
  if (!Number.isFinite(rate)) {
    return 1.0;
  }
  const clamped = Math.min(max, Math.max(min, rate));
  return Math.round(clamped * 100) / 100;
}

export function getNextSpeedPreset(
  currentRate: number,
  presets: readonly number[] = DEFAULT_SPEED_PRESETS
): number {
  if (presets.length === 0) {
    return 1.0;
  }

  const exactIndex = presets.findIndex((preset) => Math.abs(preset - currentRate) < 0.01);
  if (exactIndex !== -1) {
    return presets[(exactIndex + 1) % presets.length] ?? 1.0;
  }

  const nextHigher = presets.find((preset) => preset > currentRate);
  if (nextHigher !== undefined) {
    return nextHigher;
  }

  return presets[0] ?? 1.0;
}

export function computeEffectiveClipEnd(
  clipStart: number,
  clipEnd: number,
  endEarlyMarginSec: number
): number {
  if (clipEnd <= clipStart) {
    return clipEnd;
  }
  const duration = clipEnd - clipStart;
  const safeMargin = Math.min(Math.max(0, endEarlyMarginSec), duration * 0.25);
  return clipEnd - safeMargin;
}
