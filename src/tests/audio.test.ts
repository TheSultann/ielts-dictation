import { describe, expect, it, vi } from "vitest";
import {
  buildLessonClips,
  clampPlaybackRate,
  computeEffectiveClipEnd,
  getNextSpeedPreset,
  HeadlessAudioPlayer,
} from "@/engine/audio";
import type {
  AudioElementErrorLike,
  AudioElementLike,
  FrameScheduler,
} from "@/engine/audio";
import type { IeltsListeningLesson } from "@/lib/types";

class MockAudioElement implements AudioElementLike {
  src = "";
  preload = "";
  duration = 120;
  playbackRate = 1.0;
  paused = true;
  readyState = 4;
  error: AudioElementErrorLike | null = null;
  playCalls = 0;
  pauseCalls = 0;
  operations: string[] = [];
  playRejectWith: unknown = null;
  autoEmitSeeked = true;

  private _currentTime = 0;
  private readonly listeners = new Map<string, Set<() => void>>();

  get currentTime(): number {
    return this._currentTime;
  }

  set currentTime(value: number) {
    this.operations.push(`seek:${value}`);
    this._currentTime = value;
    if (this.autoEmitSeeked) {
      queueMicrotask(() => {
        this.emit("seeked");
      });
    }
  }

  advanceTime(sec: number): void {
    this._currentTime = sec;
  }

  play(): Promise<void> {
    this.playCalls += 1;
    this.operations.push(`play@${this.playbackRate}`);
    if (this.playRejectWith !== null) {
      return Promise.reject(this.playRejectWith);
    }
    this.paused = false;
    return Promise.resolve();
  }

  pause(): void {
    this.pauseCalls += 1;
    this.operations.push("pause");
    this.paused = true;
  }

  load(): void {
    this.operations.push("load");
  }

  addEventListener(type: string, listener: () => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string): void {
    const set = this.listeners.get(type);
    if (!set) {
      return;
    }
    for (const listener of Array.from(set)) {
      listener();
    }
  }
}

class FakeScheduler implements FrameScheduler {
  private nextFrameId = 1;
  private nextTimerId = 1;
  readonly frameQueue = new Map<number, () => void>();
  readonly timers = new Map<number, { callback: () => void; ms: number }>();

  requestFrame(callback: () => void): number {
    const id = this.nextFrameId++;
    this.frameQueue.set(id, callback);
    return id;
  }

  cancelFrame(id: number): void {
    this.frameQueue.delete(id);
  }

  setTimeout(callback: () => void, ms: number): ReturnType<typeof setTimeout> {
    const id = this.nextTimerId++;
    this.timers.set(id, { callback, ms });
    return id as unknown as ReturnType<typeof setTimeout>;
  }

  clearTimeout(handle: ReturnType<typeof setTimeout>): void {
    this.timers.delete(handle as unknown as number);
  }

  flushFrame(): void {
    const entries = Array.from(this.frameQueue.entries());
    this.frameQueue.clear();
    for (const [, cb] of entries) {
      cb();
    }
  }

  flushTimers(): void {
    const entries = Array.from(this.timers.entries());
    this.timers.clear();
    for (const [, entry] of entries) {
      entry.callback();
    }
  }
}

const sampleLesson: IeltsListeningLesson = {
  schemaVersion: 1,
  id: "cam19-t1-p1",
  book: "Cambridge IELTS 19",
  testNumber: 1,
  partNumber: 1,
  title: "Park Visits",
  level: "B2",
  audioPath: "ielts/cam19/test1-part1.m4a",
  durationSec: 384.2,
  peaks: Array.from({ length: 100 }, () => 0.25),
  segments: [
    {
      index: 1,
      speaker: "Narrator",
      isInstruction: true,
      start: 0,
      end: 10,
      displayText: "You will hear a conversation.",
      tokens: [{ text: "You", start: 0.1, end: 0.5 }],
    },
    {
      index: 2,
      speaker: "A",
      isInstruction: false,
      start: 18.42,
      end: 21.85,
      displayText: "Altogether the park covers 170 acres.",
      tokens: [{ text: "Altogether", start: 18.5, end: 19.0 }],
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
      promptWithBlank: "Cost: £____",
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
    {
      questionNumber: 2,
      questionType: "note_completion",
      promptWithBlank: "Day: ____",
      windowStart: 100.0,
      windowEnd: 112.0,
      acceptedAnswers: ["Tuesday"],
    },
  ],
};

describe("buildLessonClips and speed helpers", () => {
  it("builds clips for every mode and skips instructions when configured", () => {
    expect(buildLessonClips(sampleLesson, "dictation")).toHaveLength(2);
    const skipped = buildLessonClips(sampleLesson, "dictation", {
      skipInstructions: true,
    });
    expect(skipped).toHaveLength(1);
    expect(skipped[0]?.id).toBe("seg-2");

    expect(buildLessonClips(sampleLesson, "spelling")).toHaveLength(1);
    expect(buildLessonClips(sampleLesson, "answer_only")).toHaveLength(2);
    const distractors = buildLessonClips(sampleLesson, "distractor");
    expect(distractors).toHaveLength(1);
    expect(distractors[0]?.id).toBe("q-1");
  });

  it("clamps and cycles speed presets cleanly", () => {
    expect(clampPlaybackRate(0.2)).toBe(0.7);
    expect(clampPlaybackRate(2.5)).toBe(1.25);
    expect(getNextSpeedPreset(0.75)).toBe(0.85);
    expect(getNextSpeedPreset(1.15)).toBe(0.75);
    expect(computeEffectiveClipEnd(10.0, 10.02, 0.015)).toBeCloseTo(10.015, 5);
  });
});

describe("HeadlessAudioPlayer", () => {
  it("follows the iOS Safari safe seek sequence and stops 15ms before clip end", async () => {
    const audio = new MockAudioElement();
    const scheduler = new FakeScheduler();
    const player = new HeadlessAudioPlayer(audio, scheduler);

    player.loadSource("https://cdn.example/test.m4a");
    player.setPlaybackRate(0.85);

    await player.playClip({ id: "seg-2", start: 18.42, end: 21.85 });

    expect(audio.operations).toEqual([
      "pause",
      "load",
      "pause",
      "seek:18.42",
      "play@0.85",
    ]);
    expect(player.getState().status).toBe("playing");
    expect(player.getState().activeClipId).toBe("seg-2");

    // Advance mid-clip -> still playing
    audio.advanceTime(20.0);
    scheduler.flushFrame();
    expect(player.getState().status).toBe("playing");
    expect(player.getState().currentTime).toBe(20.0);

    // Advance within 15ms of end (21.85 - 0.015 = 21.835) -> pauses cleanly
    audio.advanceTime(21.836);
    scheduler.flushFrame();
    expect(player.getState().status).toBe("paused");
    expect(audio.paused).toBe(true);

    player.destroy();
  });

  it("falls back cleanly via timeout if seeked does not fire", async () => {
    const audio = new MockAudioElement();
    audio.autoEmitSeeked = false;
    const scheduler = new FakeScheduler();
    const player = new HeadlessAudioPlayer(audio, scheduler, { seekTimeoutMs: 200 });

    player.loadSource("https://cdn.example/test.m4a");
    const playPromise = player.playClip({ id: "sp-1", start: 44.1, end: 49.3 });

    // Trigger fallback seek timeout
    scheduler.flushTimers();
    await playPromise;

    expect(player.getState().status).toBe("playing");
    expect(audio.playCalls).toBe(1);
    player.destroy();
  });

  it("cancels superseded in-flight seeks on rapid replay", async () => {
    const audio = new MockAudioElement();
    audio.autoEmitSeeked = false;
    const scheduler = new FakeScheduler();
    const player = new HeadlessAudioPlayer(audio, scheduler);

    player.loadSource("https://cdn.example/test.m4a");

    const first = player.playClip({ id: "seg-1", start: 10, end: 12 });
    const second = player.playClip({ id: "seg-2", start: 20, end: 22 });

    // Emit seeked once for the second seek; first must remain cancelled.
    audio.emit("seeked");
    await Promise.all([first, second]);

    expect(audio.playCalls).toBe(1);
    expect(player.getState().activeClipId).toBe("seg-2");
    expect(player.getState().clipStart).toBe(20);
    player.destroy();
  });

  it("waits for loadedmetadata when readyState is 0", async () => {
    const audio = new MockAudioElement();
    audio.readyState = 0;
    const scheduler = new FakeScheduler();
    const player = new HeadlessAudioPlayer(audio, scheduler);

    player.loadSource("https://cdn.example/test.m4a");
    expect(player.getState().status).toBe("loading");

    const playPromise = player.playClip({ id: "seg-1", start: 5, end: 8 });
    audio.readyState = 4;
    audio.emit("loadedmetadata");
    await playPromise;

    expect(player.getState().status).toBe("playing");
    player.destroy();
  });

  it("handles play rejection, invalid clips, resume-at-end, and cleanup", async () => {
    const audio = new MockAudioElement();
    const scheduler = new FakeScheduler();
    const player = new HeadlessAudioPlayer(audio, scheduler);
    const listener = vi.fn();
    const unsubscribe = player.subscribe(listener);

    player.loadSource("https://cdn.example/test.m4a");
    await player.playClip({ id: "bad", start: 10, end: 10 });
    expect(player.getState().status).toBe("error");
    expect(player.getState().error?.code).toBe("INVALID_CLIP");

    audio.playRejectWith = new Error("NotAllowedError");
    await player.playClip({ id: "seg-1", start: 1, end: 3 });
    expect(player.getState().status).toBe("error");
    expect(player.getState().error?.code).toBe("PLAY_FAILED");

    audio.playRejectWith = null;
    await player.playClip({ id: "seg-1", start: 1, end: 3 });
    expect(player.cyclePlaybackRate()).toBe(1.15);
    audio.advanceTime(2.99);
    scheduler.flushFrame();
    expect(player.getState().status).toBe("paused");

    // Resuming after reaching clip end replays from clipStart.
    await player.resume();
    expect(player.getState().status).toBe("playing");
    expect(audio.currentTime).toBe(1);

    unsubscribe();
    const callsBeforeDestroy = listener.mock.calls.length;
    player.destroy();
    player.pause();
    expect(listener.mock.calls.length).toBe(callsBeforeDestroy);
  });

  it("stops playback on empty loadSource, rejects out-of-range clips, and restarts on resume while seeking", async () => {
    const audio = new MockAudioElement();
    audio.duration = 50;
    const scheduler = new FakeScheduler();
    const player = new HeadlessAudioPlayer(audio, scheduler);

    player.loadSource("https://cdn.example/test.m4a");
    await player.playClip({ id: "seg-1", start: 5, end: 8 });
    expect(player.getState().status).toBe("playing");

    // Empty loadSource stops active playback and resets clip state.
    player.loadSource("   ");
    expect(player.getState().status).toBe("error");
    expect(audio.paused).toBe(true);

    // Clip starting at or beyond duration is rejected cleanly.
    player.loadSource("https://cdn.example/test.m4a");
    await player.playClip({ id: "past-eof", start: 50, end: 55 });
    expect(player.getState().status).toBe("error");
    expect(player.getState().error?.code).toBe("INVALID_CLIP");

    // Calling resume() mid-seek re-runs the safe seek instead of calling play() early.
    audio.autoEmitSeeked = false;
    const initialPlay = player.playClip({ id: "seg-2", start: 12, end: 15 });
    expect(player.getState().status).toBe("seeking");
    const resumed = player.resume();
    audio.emit("seeked");
    await Promise.all([initialPlay, resumed]);

    expect(player.getState().status).toBe("playing");
    expect(audio.currentTime).toBe(12);
    expect(audio.playCalls).toBe(2);

    player.destroy();
  });
});
