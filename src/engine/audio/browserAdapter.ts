import { HeadlessAudioPlayer } from "./player";
import type { AudioElementLike, AudioPlayerConfig, FrameScheduler } from "./types";

export function createBrowserScheduler(): FrameScheduler {
  if (typeof window === "undefined") {
    throw new Error("createBrowserScheduler requires a browser window environment.");
  }
  return {
    requestFrame: (callback) => window.requestAnimationFrame(callback),
    cancelFrame: (id) => window.cancelAnimationFrame(id),
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: (id) => clearTimeout(id),
  };
}

export function createBrowserAudioPlayer(
  config: AudioPlayerConfig = {}
): HeadlessAudioPlayer {
  if (typeof window === "undefined" || typeof Audio === "undefined") {
    throw new Error("createBrowserAudioPlayer requires a browser audio environment.");
  }
  const audio = new Audio() as unknown as AudioElementLike;
  return new HeadlessAudioPlayer(audio, createBrowserScheduler(), config);
}
