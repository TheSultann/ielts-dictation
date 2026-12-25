import {
  clampPlaybackRate,
  computeEffectiveClipEnd,
  DEFAULT_SPEED_PRESETS,
  getNextSpeedPreset,
} from "./clips";
import type {
  AudioClip,
  AudioElementLike,
  AudioPlayerConfig,
  AudioPlayerState,
  FrameScheduler,
} from "./types";

const DEFAULT_END_EARLY_MARGIN_SEC = 0.015;
const DEFAULT_SEEK_TIMEOUT_MS = 250;
const DEFAULT_METADATA_TIMEOUT_MS = 8000;
const DEFAULT_MIN_RATE = 0.7;
const DEFAULT_MAX_RATE = 1.25;

type StateListener = (state: AudioPlayerState) => void;

export class HeadlessAudioPlayer {
  private readonly audio: AudioElementLike;
  private readonly scheduler: FrameScheduler;
  private readonly endEarlyMarginSec: number;
  private readonly seekTimeoutMs: number;
  private readonly metadataTimeoutMs: number;
  private readonly speedPresets: readonly number[];
  private readonly minPlaybackRate: number;
  private readonly maxPlaybackRate: number;

  private readonly listeners = new Set<StateListener>();
  private state: AudioPlayerState;
  private activeClip: AudioClip | null = null;
  private rafId: number | null = null;
  private operationId = 0;
  private cancelPendingWait: (() => void) | null = null;
  private destroyed = false;

  private readonly handleLoadedMetadata = (): void => {
    if (this.destroyed) {
      return;
    }
    const duration = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
    if (duration !== this.state.duration) {
      this.updateState({ duration });
    }
  };

  private readonly handleEnded = (): void => {
    if (this.destroyed) {
      return;
    }
    this.stopFrameLoop();
    if (this.state.status === "playing") {
      this.updateState({
        status: "paused",
        currentTime: this.audio.currentTime,
      });
    }
  };

  private readonly handleError = (): void => {
    if (this.destroyed) {
      return;
    }
    this.operationId += 1;
    this.cancelWait();
    this.stopFrameLoop();
    this.updateState({
      status: "error",
      error: {
        code: "LOAD_FAILED",
        message: this.audio.error?.message ?? "Failed to load audio source.",
        cause: this.audio.error ?? undefined,
      },
    });
  };

  constructor(
    audio: AudioElementLike,
    scheduler: FrameScheduler,
    config: AudioPlayerConfig = {}
  ) {
    this.audio = audio;
    this.scheduler = scheduler;
    this.endEarlyMarginSec = config.endEarlyMarginSec ?? DEFAULT_END_EARLY_MARGIN_SEC;
    this.seekTimeoutMs = config.seekTimeoutMs ?? DEFAULT_SEEK_TIMEOUT_MS;
    this.metadataTimeoutMs = config.metadataTimeoutMs ?? DEFAULT_METADATA_TIMEOUT_MS;
    this.speedPresets = config.speedPresets ?? DEFAULT_SPEED_PRESETS;
    this.minPlaybackRate = config.minPlaybackRate ?? DEFAULT_MIN_RATE;
    this.maxPlaybackRate = config.maxPlaybackRate ?? DEFAULT_MAX_RATE;

    const initialRate = clampPlaybackRate(
      config.initialPlaybackRate ?? 1.0,
      this.minPlaybackRate,
      this.maxPlaybackRate
    );

    this.state = {
      status: "idle",
      src: null,
      activeClipId: null,
      currentTime: 0,
      clipStart: 0,
      clipEnd: 0,
      playbackRate: initialRate,
      duration: 0,
      error: null,
    };

    this.audio.addEventListener("loadedmetadata", this.handleLoadedMetadata);
    this.audio.addEventListener("ended", this.handleEnded);
    this.audio.addEventListener("error", this.handleError);
  }

  getState = (): AudioPlayerState => {
    return this.state;
  };

  subscribe = (listener: StateListener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  loadSource(src: string): void {
    if (this.destroyed) {
      return;
    }
    const trimmed = src.trim();
    if (!trimmed) {
      this.operationId += 1;
      this.cancelWait();
      this.stopFrameLoop();
      this.audio.pause();
      this.activeClip = null;
      this.updateState({
        status: "error",
        activeClipId: null,
        clipStart: 0,
        clipEnd: 0,
        error: {
          code: "LOAD_FAILED",
          message: "Audio source URL must not be empty.",
        },
      });
      return;
    }

    if (this.state.src === trimmed && this.state.status !== "error") {
      return;
    }

    this.operationId += 1;
    this.cancelWait();
    this.stopFrameLoop();
    this.audio.pause();

    this.activeClip = null;
    this.audio.preload = "auto";
    this.audio.src = trimmed;
    this.audio.load();

    const duration = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
    this.updateState({
      status: this.audio.readyState >= 1 ? "idle" : "loading",
      src: trimmed,
      activeClipId: null,
      currentTime: 0,
      clipStart: 0,
      clipEnd: 0,
      duration,
      error: null,
    });
  }

  async playClip(clip: AudioClip): Promise<void> {
    if (this.destroyed) {
      return;
    }

    if (!this.audio.src && this.state.src === null) {
      this.updateState({
        status: "error",
        error: {
          code: "LOAD_FAILED",
          message: "No audio source loaded.",
        },
      });
      return;
    }

    if (!Number.isFinite(clip.start) || !Number.isFinite(clip.end) || clip.start < 0 || clip.end <= clip.start) {
      this.updateState({
        status: "error",
        error: {
          code: "INVALID_CLIP",
          message: `Invalid clip bounds: [${clip.start}, ${clip.end}].`,
        },
      });
      return;
    }

    const opId = ++this.operationId;
    this.cancelWait();
    this.stopFrameLoop();
    this.activeClip = clip;

    // Step 1 (iOS Safari safe seek): pause before modifying currentTime.
    this.audio.pause();

    this.updateState({
      status: "seeking",
      activeClipId: clip.id,
      clipStart: clip.start,
      clipEnd: clip.end,
      error: null,
    });

    // Ensure metadata is available before seeking (Safari throws/ignores seek at readyState 0).
    if (this.audio.readyState === 0) {
      const metadataReady = await this.waitForEventOrTimeout(
        "loadedmetadata",
        this.metadataTimeoutMs
      );
      if (this.isStale(opId)) {
        return;
      }
      if (!metadataReady && this.audio.readyState === 0) {
        this.updateState({
          status: "error",
          error: {
            code: "LOAD_FAILED",
            message: "Timed out waiting for audio metadata before seeking.",
          },
        });
        return;
      }
    }

    const duration = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
    if (duration > 0 && clip.start >= duration) {
      this.updateState({
        status: "error",
        error: {
          code: "INVALID_CLIP",
          message: `Clip start (${clip.start}s) is at or beyond audio duration (${duration}s).`,
        },
      });
      return;
    }
    const targetStart =
      duration > 0 ? Math.min(Math.max(0, clip.start), duration) : Math.max(0, clip.start);

    // Step 2 & 3: set currentTime with listener attached beforehand, await seeked (with fallback timeout).
    const alreadyAtTarget =
      Math.abs(this.audio.currentTime - targetStart) < 0.005 && this.audio.readyState >= 2;
    const seekWaitMs = alreadyAtTarget ? Math.min(20, this.seekTimeoutMs) : this.seekTimeoutMs;

    const seekOk = await this.seekTo(targetStart, seekWaitMs);
    if (this.isStale(opId)) {
      return;
    }
    if (!seekOk) {
      this.updateState({
        status: "error",
        error: {
          code: "SEEK_FAILED",
          message: `Failed to seek audio to ${targetStart}s.`,
        },
      });
      return;
    }

    // Step 4: apply playbackRate after seek completes.
    this.audio.playbackRate = this.state.playbackRate;

    // Step 5: start playback and rAF slicing loop.
    try {
      await Promise.resolve(this.audio.play());
    } catch (err) {
      if (this.isStale(opId)) {
        return;
      }
      if (isAbortError(err)) {
        this.updateState({ status: "paused" });
        return;
      }
      this.updateState({
        status: "error",
        error: {
          code: "PLAY_FAILED",
          message: err instanceof Error ? err.message : "Audio playback was blocked or failed.",
          cause: err,
        },
      });
      return;
    }

    if (this.isStale(opId)) {
      this.audio.pause();
      return;
    }

    this.updateState({
      status: "playing",
      currentTime: this.audio.currentTime,
      duration: Number.isFinite(this.audio.duration) ? this.audio.duration : this.state.duration,
      error: null,
    });
    this.startFrameLoop(opId, clip);
  }

  pause(): void {
    if (this.destroyed) {
      return;
    }
    this.operationId += 1;
    this.cancelWait();
    this.stopFrameLoop();
    this.audio.pause();

    if (this.state.status === "playing" || this.state.status === "seeking") {
      this.updateState({
        status: "paused",
        currentTime: this.audio.currentTime,
      });
    }
  }

  async resume(): Promise<void> {
    if (this.destroyed || this.activeClip === null) {
      return;
    }
    if (this.state.status === "playing") {
      return;
    }
    const clip = this.activeClip;
    const effectiveEnd = computeEffectiveClipEnd(
      clip.start,
      clip.end,
      this.endEarlyMarginSec
    );

    if (
      this.state.status !== "paused" ||
      this.audio.currentTime < clip.start - 0.05 ||
      this.audio.currentTime >= effectiveEnd
    ) {
      await this.playClip(clip);
      return;
    }

    const opId = ++this.operationId;
    this.cancelWait();
    this.stopFrameLoop();
    this.audio.playbackRate = this.state.playbackRate;

    try {
      await Promise.resolve(this.audio.play());
    } catch (err) {
      if (this.isStale(opId)) {
        return;
      }
      if (isAbortError(err)) {
        this.updateState({ status: "paused" });
        return;
      }
      this.updateState({
        status: "error",
        error: {
          code: "PLAY_FAILED",
          message: err instanceof Error ? err.message : "Audio playback failed on resume.",
          cause: err,
        },
      });
      return;
    }

    if (this.isStale(opId)) {
      this.audio.pause();
      return;
    }

    this.updateState({
      status: "playing",
      currentTime: this.audio.currentTime,
      error: null,
    });
    this.startFrameLoop(opId, clip);
  }

  async replay(): Promise<void> {
    if (this.destroyed || this.activeClip === null) {
      return;
    }
    await this.playClip(this.activeClip);
  }

  stop(): void {
    if (this.destroyed) {
      return;
    }
    this.operationId += 1;
    this.cancelWait();
    this.stopFrameLoop();
    this.audio.pause();
    this.activeClip = null;
    this.updateState({
      status: "idle",
      activeClipId: null,
      clipStart: 0,
      clipEnd: 0,
      currentTime: 0,
      error: null,
    });
  }

  setPlaybackRate(rate: number): number {
    if (this.destroyed) {
      return this.state.playbackRate;
    }
    const clamped = clampPlaybackRate(rate, this.minPlaybackRate, this.maxPlaybackRate);
    this.audio.playbackRate = clamped;
    if (clamped !== this.state.playbackRate) {
      this.updateState({ playbackRate: clamped });
    }
    return clamped;
  }

  cyclePlaybackRate(): number {
    const next = getNextSpeedPreset(this.state.playbackRate, this.speedPresets);
    return this.setPlaybackRate(next);
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.operationId += 1;
    this.cancelWait();
    this.stopFrameLoop();
    this.audio.pause();
    this.audio.removeEventListener("loadedmetadata", this.handleLoadedMetadata);
    this.audio.removeEventListener("ended", this.handleEnded);
    this.audio.removeEventListener("error", this.handleError);
    this.listeners.clear();
  }

  private isStale(opId: number): boolean {
    return this.destroyed || opId !== this.operationId;
  }

  private cancelWait(): void {
    if (this.cancelPendingWait !== null) {
      const cancel = this.cancelPendingWait;
      this.cancelPendingWait = null;
      cancel();
    }
  }

  private waitForEventOrTimeout(
    eventName: string,
    timeoutMs: number
  ): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;

      const cleanup = (): void => {
        this.audio.removeEventListener(eventName, onEvent);
        this.audio.removeEventListener("error", onError);
        this.scheduler.clearTimeout(timerId);
        if (this.cancelPendingWait === cancel) {
          this.cancelPendingWait = null;
        }
      };

      const finish = (result: boolean): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(result);
      };

      const onEvent = (): void => {
        finish(true);
      };

      const onError = (): void => {
        finish(false);
      };

      const cancel = (): void => {
        finish(false);
      };

      this.cancelPendingWait = cancel;
      this.audio.addEventListener(eventName, onEvent);
      this.audio.addEventListener("error", onError);

      const timerId = this.scheduler.setTimeout(() => {
        finish(false);
      }, timeoutMs);
    });
  }

  private seekTo(targetStart: number, timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;

      const cleanup = (): void => {
        this.audio.removeEventListener("seeked", onSeeked);
        this.audio.removeEventListener("error", onError);
        this.scheduler.clearTimeout(timerId);
        if (this.cancelPendingWait === cancel) {
          this.cancelPendingWait = null;
        }
      };

      const finish = (ok: boolean): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(ok);
      };

      const onSeeked = (): void => {
        finish(true);
      };

      const onError = (): void => {
        finish(false);
      };

      const cancel = (): void => {
        finish(false);
      };

      this.cancelPendingWait = cancel;
      // Attach listener before setting currentTime in case a runtime fires seeked synchronously.
      this.audio.addEventListener("seeked", onSeeked);
      this.audio.addEventListener("error", onError);

      const timerId = this.scheduler.setTimeout(() => {
        finish(true);
      }, timeoutMs);

      try {
        this.audio.currentTime = targetStart;
      } catch {
        finish(false);
      }
    });
  }

  private startFrameLoop(opId: number, clip: AudioClip): void {
    this.stopFrameLoop();
    const effectiveEnd = computeEffectiveClipEnd(
      clip.start,
      clip.end,
      this.endEarlyMarginSec
    );

    const tick = (): void => {
      this.rafId = null;
      if (this.isStale(opId) || this.state.status !== "playing") {
        return;
      }

      const now = this.audio.currentTime;
      if (now >= effectiveEnd) {
        this.audio.pause();
        this.updateState({
          status: "paused",
          currentTime: now,
        });
        return;
      }

      if (now !== this.state.currentTime) {
        this.updateState({ currentTime: now });
      }

      this.rafId = this.scheduler.requestFrame(tick);
    };

    this.rafId = this.scheduler.requestFrame(tick);
  }

  private stopFrameLoop(): void {
    if (this.rafId !== null) {
      this.scheduler.cancelFrame(this.rafId);
      this.rafId = null;
    }
  }

  private updateState(patch: Partial<AudioPlayerState>): void {
    this.state = {
      ...this.state,
      ...patch,
    };
    for (const listener of Array.from(this.listeners)) {
      listener(this.state);
    }
  }
}

function isAbortError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "name" in err &&
    (err as { name?: unknown }).name === "AbortError"
  );
}
