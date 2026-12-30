"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import {
  createBrowserAudioPlayer,
  type AudioClip,
  type AudioPlayerState,
  type HeadlessAudioPlayer,
} from "@/engine/audio";

export interface AudioController {
  loadSource(src: string): void;
  playClip(clip: AudioClip): Promise<void>;
  pause(): void;
  resume(): Promise<void>;
  replay(): Promise<void>;
  stop(): void;
  setPlaybackRate(rate: number): number;
  cyclePlaybackRate(): number;
  subscribe(listener: () => void): () => void;
  getSnapshot(): AudioPlayerState;
}

const IDLE_SNAPSHOT: AudioPlayerState = Object.freeze({
  status: "idle",
  src: null,
  activeClipId: null,
  currentTime: 0,
  clipStart: 0,
  clipEnd: 0,
  playbackRate: 1.0,
  duration: 0,
  error: null,
});

export function useAudioController(
  audioSrc: string | null,
  options?: { initialRate?: number }
): AudioController {
  const playerRef = useRef<HeadlessAudioPlayer | null>(null);
  const listenersRef = useRef<Set<() => void> | null>(null);
  const initialRateRef = useRef<number | undefined>(options?.initialRate);

  useEffect(() => {
    if (listenersRef.current === null) {
      listenersRef.current = new Set<() => void>();
    }

    const player = createBrowserAudioPlayer({
      initialPlaybackRate: initialRateRef.current,
    });
    playerRef.current = player;

    const notifyAll = (): void => {
      const listeners = listenersRef.current;
      if (!listeners) {
        return;
      }
      for (const listener of Array.from(listeners)) {
        listener();
      }
    };

    const unsubscribePlayer = player.subscribe(() => {
      notifyAll();
    });

    notifyAll();

    return () => {
      unsubscribePlayer();
      player.destroy();
      playerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) {
      return;
    }

    if (audioSrc && audioSrc.trim().length > 0) {
      player.loadSource(audioSrc);
    } else if (player.getState().src !== null) {
      player.stop();
    }
  }, [audioSrc]);

  const loadSource = useCallback((src: string): void => {
    playerRef.current?.loadSource(src);
  }, []);

  const playClip = useCallback((clip: AudioClip): Promise<void> => {
    const player = playerRef.current;
    if (!player) {
      return Promise.resolve();
    }
    return player.playClip(clip);
  }, []);

  const pause = useCallback((): void => {
    playerRef.current?.pause();
  }, []);

  const resume = useCallback((): Promise<void> => {
    const player = playerRef.current;
    if (!player) {
      return Promise.resolve();
    }
    return player.resume();
  }, []);

  const replay = useCallback((): Promise<void> => {
    const player = playerRef.current;
    if (!player) {
      return Promise.resolve();
    }
    return player.replay();
  }, []);

  const stop = useCallback((): void => {
    playerRef.current?.stop();
  }, []);

  const setPlaybackRate = useCallback((rate: number): number => {
    const player = playerRef.current;
    if (!player) {
      return 1.0;
    }
    return player.setPlaybackRate(rate);
  }, []);

  const cyclePlaybackRate = useCallback((): number => {
    const player = playerRef.current;
    if (!player) {
      return 1.0;
    }
    return player.cyclePlaybackRate();
  }, []);

  const subscribe = useCallback((listener: () => void): (() => void) => {
    if (listenersRef.current === null) {
      listenersRef.current = new Set<() => void>();
    }
    const listeners = listenersRef.current;
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const getSnapshot = useCallback((): AudioPlayerState => {
    const player = playerRef.current;
    return player ? player.getState() : IDLE_SNAPSHOT;
  }, []);

  return useMemo<AudioController>(
    () => ({
      loadSource,
      playClip,
      pause,
      resume,
      replay,
      stop,
      setPlaybackRate,
      cyclePlaybackRate,
      subscribe,
      getSnapshot,
    }),
    [
      loadSource,
      playClip,
      pause,
      resume,
      replay,
      stop,
      setPlaybackRate,
      cyclePlaybackRate,
      subscribe,
      getSnapshot,
    ]
  );
}

function createAudioSliceReader<T>(
  controller: AudioController,
  selector: (state: AudioPlayerState) => T
): () => T {
  let cached: { state: AudioPlayerState; slice: T } | null = null;
  return () => {
    const nextState = controller.getSnapshot();
    if (cached !== null && Object.is(cached.state, nextState)) {
      return cached.slice;
    }
    const nextSlice = selector(nextState);
    if (cached !== null && Object.is(cached.slice, nextSlice)) {
      cached = { state: nextState, slice: cached.slice };
      return cached.slice;
    }
    cached = { state: nextState, slice: nextSlice };
    return nextSlice;
  };
}

export function useAudioSelector<T>(
  controller: AudioController,
  selector: (state: AudioPlayerState) => T
): T {
  const getSnapshot = useMemo(
    () => createAudioSliceReader(controller, selector),
    [controller, selector]
  );

  const getServerSnapshot = useMemo(() => {
    const initialSlice = selector(IDLE_SNAPSHOT);
    return (): T => initialSlice;
  }, [selector]);

  return useSyncExternalStore(controller.subscribe, getSnapshot, getServerSnapshot);
}
