export { createBrowserAudioPlayer, createBrowserScheduler } from "./browserAdapter";
export {
  buildLessonClips,
  clampPlaybackRate,
  computeEffectiveClipEnd,
  DEFAULT_SPEED_PRESETS,
  getNextSpeedPreset,
} from "./clips";
export type { BuildLessonClipsOptions } from "./clips";
export { HeadlessAudioPlayer } from "./player";
export type {
  AudioClip,
  AudioElementErrorLike,
  AudioElementLike,
  AudioPlaybackStatus,
  AudioPlayerConfig,
  AudioPlayerError,
  AudioPlayerErrorCode,
  AudioPlayerState,
  FrameScheduler,
} from "./types";
