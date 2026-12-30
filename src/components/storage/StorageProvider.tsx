"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  createStorageManager,
  getEffectiveCurrentStreak,
  partProgressKey,
  toLocalDateString,
  type LocalDailyStat,
  type LocalMistakeCard,
  type LocalPartProgress,
  type LocalProfile,
  type MistakeFilter,
  type RecordLessonCompletionInput,
  type RecordMistakeInput,
  type ResolveMistakeInput,
  type StatsSummary,
  type StorageManager,
  type StorageSnapshot,
  type UpdatePreferencesInput,
} from "@/engine/storage";
import {
  AUTH_NOT_CONFIGURED_MESSAGE,
  GOOGLE_NOT_CONFIGURED_MESSAGE,
  formatAuthError,
  type AuthUserProfile,
} from "@/lib/auth";
import { getBackendClient } from "@/lib/backend";
import type { TrainingMode } from "@/lib/types";

export interface AuthActionResult {
  error: string | null;
}

export interface StorageContextValue {
  snapshot: StorageSnapshot;
  manager: StorageManager;
  preferences: LocalProfile;
  summary: StatsSummary;
  isInitialized: boolean;
  authUser: AuthUserProfile | null;
  signInWithEmail: (
    email: string,
    password: string
  ) => Promise<AuthActionResult>;
  signUpWithEmail: (
    email: string,
    password: string,
    name?: string
  ) => Promise<AuthActionResult>;
  signInWithGoogle: () => Promise<AuthActionResult>;
  signOut: () => Promise<void>;
  updatePreferences: (input: UpdatePreferencesInput) => Promise<LocalProfile>;
  recordLessonCompletion: (
    input: RecordLessonCompletionInput
  ) => Promise<StorageSnapshot>;
  recordMistake: (input: RecordMistakeInput) => Promise<LocalMistakeCard>;
  resolveMistake: (
    input: ResolveMistakeInput
  ) => Promise<LocalMistakeCard | null>;
  getMistakeCards: (filter?: MistakeFilter) => LocalMistakeCard[];
  getPartProgress: (
    lessonId: string,
    mode: TrainingMode
  ) => LocalPartProgress | null;
  listPartProgress: (lessonId?: string) => LocalPartProgress[];
  getDailyStats: (limitDays?: number) => LocalDailyStat[];
}

const StorageContext = createContext<StorageContextValue | null>(null);

export function StorageProvider({ children }: { children: ReactNode }) {
  const [manager] = useState<StorageManager>(() => createStorageManager());
  const [snapshot, setSnapshot] = useState<StorageSnapshot>(() =>
    manager.getSnapshot()
  );
  const [isInitialized, setIsInitialized] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUserProfile | null>(null);

  useEffect(() => {
    let active = true;
    const unsubscribe = manager.subscribe((next) => {
      if (active) {
        setSnapshot(next);
      }
    });

    void manager.init().then(async (initialSnapshot) => {
      if (!active) return;
      setSnapshot(initialSnapshot);

      const client = getBackendClient();
      if (client) {
        try {
          const { data } = await client.auth.getSession();
          const user = data?.session?.user;
          if (active && user) {
            setAuthUser({
              id: user.id,
              email: user.email ?? null,
              name: user.name ?? null,
              image: user.image ?? null,
            });
          }
        } catch {
          // Stay in guest mode silently when session read fails on boot
        }
      }

      if (active) {
        setIsInitialized(true);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [manager]);

  const signInWithEmail = useCallback(
    async (email: string, password: string): Promise<AuthActionResult> => {
      const client = getBackendClient();
      if (!client) {
        return { error: AUTH_NOT_CONFIGURED_MESSAGE };
      }
      try {
        const { data, error } = await client.auth.signIn.email({
          email: email.trim(),
          password,
        });
        if (error) {
          return { error: formatAuthError(error) };
        }
        const user = data?.user ?? data?.session?.user;
        if (!user) {
          return { error: "Could not start your session. Please try again." };
        }
        const profile: AuthUserProfile = {
          id: user.id,
          email: user.email ?? null,
          name: user.name ?? null,
          image: user.image ?? null,
        };
        setAuthUser(profile);
        await manager.onUserSignedIn({
          id: profile.id,
          email: profile.email,
          name: profile.name,
        });
        return { error: null };
      } catch (err) {
        return { error: formatAuthError(err) };
      }
    },
    [manager]
  );

  const signUpWithEmail = useCallback(
    async (
      email: string,
      password: string,
      name?: string
    ): Promise<AuthActionResult> => {
      const client = getBackendClient();
      if (!client) {
        return { error: AUTH_NOT_CONFIGURED_MESSAGE };
      }
      try {
        const trimmedEmail = email.trim();
        const displayName = name?.trim() || trimmedEmail.split("@")[0] || "Learner";
        const { data, error } = await client.auth.signUp.email({
          email: trimmedEmail,
          password,
          name: displayName,
        });
        if (error) {
          return { error: formatAuthError(error) };
        }
        const user = data?.user ?? data?.session?.user;
        if (user && data?.session) {
          const profile: AuthUserProfile = {
            id: user.id,
            email: user.email ?? null,
            name: user.name ?? null,
            image: user.image ?? null,
          };
          setAuthUser(profile);
          await manager.onUserSignedIn({
            id: profile.id,
            email: profile.email,
            name: profile.name,
          });
        }
        return { error: null };
      } catch (err) {
        return { error: formatAuthError(err) };
      }
    },
    [manager]
  );

  const signInWithGoogle = useCallback(async (): Promise<AuthActionResult> => {
    const client = getBackendClient();
    if (!client) {
      return { error: GOOGLE_NOT_CONFIGURED_MESSAGE };
    }
    try {
      const callbackURL =
        typeof window !== "undefined" ? `${window.location.origin}/` : "/";
      const { data, error } = await client.auth.signIn.social({
        provider: "google",
        callbackURL,
      });
      if (error) {
        return { error: formatAuthError(error) };
      }
      if (data?.url && typeof window !== "undefined") {
        window.location.assign(data.url);
        return { error: null };
      }
      // If provider completed without redirect, read session and migrate guest progress
      const sessionRes = await client.auth.getSession();
      const user = sessionRes.data?.session?.user;
      if (user) {
        const profile: AuthUserProfile = {
          id: user.id,
          email: user.email ?? null,
          name: user.name ?? null,
          image: user.image ?? null,
        };
        setAuthUser(profile);
        await manager.onUserSignedIn({
          id: profile.id,
          email: profile.email,
          name: profile.name,
        });
        return { error: null };
      }
      return {
        error: "Google sign-in could not be started. Please try again.",
      };
    } catch (err) {
      return { error: formatAuthError(err) };
    }
  }, [manager]);

  const signOut = useCallback(async (): Promise<void> => {
    const client = getBackendClient();
    if (client) {
      try {
        await client.auth.signOut();
      } catch {
        // Always clear local auth state even if network sign-out fails
      }
    }
    setAuthUser(null);
    await manager.onUserSignedOut();
  }, [manager]);

  const preferences = useMemo<LocalProfile>(
    () => ({ ...snapshot.data.profile }),
    [snapshot.data.profile]
  );

  const summary = useMemo<StatsSummary>(() => {
    const today = toLocalDateString(new Date());
    let totalMinutes = 0;
    let totalItemsSolved = 0;
    let accuracySum = 0;
    let accuracyCount = 0;

    for (const stat of Object.values(snapshot.data.dailyStats)) {
      totalMinutes += stat.minutesPracticed;
      totalItemsSolved += stat.itemsSolved;
      accuracySum += stat.accuracySum;
      accuracyCount += stat.accuracyCount;
    }

    let completedLessonsCount = 0;
    let inProgressLessonsCount = 0;
    for (const item of Object.values(snapshot.data.partProgress)) {
      if (item.totalItems > 0 && item.completedItems >= item.totalItems) {
        completedLessonsCount += 1;
      } else if (item.completedItems > 0) {
        inProgressLessonsCount += 1;
      }
    }

    let unresolvedMistakesCount = 0;
    for (const card of Object.values(snapshot.data.mistakeCards)) {
      if (!card.resolved) {
        unresolvedMistakesCount += 1;
      }
    }

    return {
      currentStreak: getEffectiveCurrentStreak(snapshot.data.profile, today),
      longestStreak: snapshot.data.profile.longestStreak,
      totalMinutes,
      totalItemsSolved,
      averageAccuracyPct:
        accuracyCount > 0
          ? Math.round((accuracySum / accuracyCount) * 100) / 100
          : 0,
      completedLessonsCount,
      inProgressLessonsCount,
      unresolvedMistakesCount,
    };
  }, [snapshot.data]);

  const updatePreferences = useCallback(
    (input: UpdatePreferencesInput) => manager.updatePreferences(input),
    [manager]
  );

  const recordLessonCompletion = useCallback(
    (input: RecordLessonCompletionInput) =>
      manager.recordLessonCompletion(input),
    [manager]
  );

  const recordMistake = useCallback(
    (input: RecordMistakeInput) => manager.recordMistake(input),
    [manager]
  );

  const resolveMistake = useCallback(
    (input: ResolveMistakeInput) => manager.resolveMistake(input),
    [manager]
  );

  const getMistakeCards = useCallback(
    (filter: MistakeFilter = {}): LocalMistakeCard[] => {
      return Object.values(snapshot.data.mistakeCards)
        .filter((card) => {
          if (filter.lessonId && card.lessonId !== filter.lessonId) return false;
          if (filter.mode && card.mode !== filter.mode) return false;
          if (filter.unresolvedOnly && card.resolved) return false;
          return true;
        })
        .map((card) => ({ ...card }))
        .sort((a, b) =>
          a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0
        );
    },
    [snapshot.data.mistakeCards]
  );

  const getPartProgress = useCallback(
    (lessonId: string, mode: TrainingMode): LocalPartProgress | null => {
      const entry =
        snapshot.data.partProgress[partProgressKey(lessonId, mode)];
      return entry ? { ...entry } : null;
    },
    [snapshot.data.partProgress]
  );

  const listPartProgress = useCallback(
    (lessonId?: string): LocalPartProgress[] => {
      const items = Object.values(snapshot.data.partProgress);
      const filtered = lessonId
        ? items.filter((item) => item.lessonId === lessonId)
        : items;
      return filtered
        .map((item) => ({ ...item }))
        .sort((a, b) =>
          a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0
        );
    },
    [snapshot.data.partProgress]
  );

  const getDailyStats = useCallback(
    (limitDays?: number): LocalDailyStat[] => {
      const sorted = Object.values(snapshot.data.dailyStats)
        .map((stat) => ({ ...stat }))
        .sort((a, b) =>
          a.statDate < b.statDate ? 1 : a.statDate > b.statDate ? -1 : 0
        );
      if (limitDays !== undefined && limitDays >= 0) {
        return sorted.slice(0, limitDays);
      }
      return sorted;
    },
    [snapshot.data.dailyStats]
  );

  const value = useMemo<StorageContextValue>(
    () => ({
      snapshot,
      manager,
      preferences,
      summary,
      isInitialized,
      authUser,
      signInWithEmail,
      signUpWithEmail,
      signInWithGoogle,
      signOut,
      updatePreferences,
      recordLessonCompletion,
      recordMistake,
      resolveMistake,
      getMistakeCards,
      getPartProgress,
      listPartProgress,
      getDailyStats,
    }),
    [
      snapshot,
      manager,
      preferences,
      summary,
      isInitialized,
      authUser,
      signInWithEmail,
      signUpWithEmail,
      signInWithGoogle,
      signOut,
      updatePreferences,
      recordLessonCompletion,
      recordMistake,
      resolveMistake,
      getMistakeCards,
      getPartProgress,
      listPartProgress,
      getDailyStats,
    ]
  );

  return (
    <StorageContext.Provider value={value}>{children}</StorageContext.Provider>
  );
}

export function useStorage(): StorageContextValue {
  const ctx = useContext(StorageContext);
  if (!ctx) {
    throw new Error("useStorage must be used within a StorageProvider");
  }
  return ctx;
}
