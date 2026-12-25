export type AudioPlaybackStatus =
  | "idle"
  | "loading"
  | "seeking"
  | "playing"
  | "paused"
  | "error";

export type AudioPlayerErrorCode =
  | "LOAD_FAILED"
  | "SEEK_FAILED"
  | "PLAY_FAILED"
  | "INVALID_CLIP";

export interface AudioPlayerError {
  code: AudioPlayerErrorCode;
  message: string;
  cause?: unknown;
}

export interface AudioClip {
  id: string;
  start: number;
  end: number;
  isInstruction?: boolean;
  label?: string;
}

export interface AudioPlayerState {
  status: AudioPlaybackStatus;
  src: string | null;
  activeClipId: string | null;
  currentTime: number;
  clipStart: number;
  clipEnd: number;
  playbackRate: number;
  duration: number;
  error: AudioPlayerError | null;
}

export interface AudioElementErrorLike {
  readonly code?: number;
  readonly message?: string;
}

/**
 * Minimal HTMLAudioElement-compatible contract so the headless engine
 * stays framework-free and deterministic in Node tests.
 */
export interface AudioElementLike {
  src: string;
  preload: string;
  currentTime: number;
  readonly duration: number;
  playbackRate: number;
  readonly paused: boolean;
  readonly readyState: number;
  readonly error: AudioElementErrorLike | null;
  play(): Promise<void> | void;
  pause(): void;
  load(): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface FrameScheduler {
  requestFrame(callback: () => void): number;
  cancelFrame(id: number): void;
  setTimeout(callback: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(id: ReturnType<typeof setTimeout>): void;
}

export interface AudioPlayerConfig {
  /**
   * Stops playback this many seconds before `clip.end` during rAF slicing.
   * Defaults to 0.015 (15 ms).
   */
  endEarlyMarginSec?: number;
  /**
   * Fallback timeout (ms) when `seeked` does not fire (e.g. already at target time).
   * Defaults to 250 ms.
   */
  seekTimeoutMs?: number;
  /**
   * Timeout (ms) while waiting for `loadedmetadata` if `readyState === 0`.
   * Defaults to 8000 ms.
   */
  metadataTimeoutMs?: number;
  /**
   * Speed presets cycled by `cyclePlaybackRate()` (Shift+Tab).
   * Defaults to [0.75, 0.85, 1.0, 1.15].
   */
  speedPresets?: readonly number[];
  initialPlaybackRate?: number;
  minPlaybackRate?: number;
  maxPlaybackRate?: number;
}
