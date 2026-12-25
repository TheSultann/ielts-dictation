import { describe, expect, it, vi } from "vitest";
import type { BackendClient } from "@/lib/backend";
import {
  applyPracticeDateToStreak,
  BrowserPersistenceDriver,
  CloudSyncError,
  createAmplifyCloudAdapter,
  getEffectiveCurrentStreak,
  InMemoryPersistenceDriver,
  isValidDateString,
  mergeProfiles,
  sanitizeScopeData,
  StorageManager,
} from "@/engine/storage";
import type {
  CloudSessionUser,
  CloudSyncAdapter,
  CloudSyncBatch,
  CloudUserSnapshot,
} from "@/engine/storage";

function createMemoryWebStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

interface FakeIdbRequest<T> {
  result: T;
  error: DOMException | null;
  onsuccess: ((ev: Event) => void) | null;
  onerror: ((ev: Event) => void) | null;
  onupgradeneeded: ((ev: Event) => void) | null;
  onblocked: ((ev: Event) => void) | null;
}

function createDeferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeIdbFactory(initial?: Record<string, unknown>, failMode?: "open" | "put"): IDBFactory {
  const storeData = new Map<string, unknown>(Object.entries(initial ?? {}));
  let storeCreated = initial !== undefined;

  const makeRequest = <T>(
    executor: (req: FakeIdbRequest<T>) => void
  ): FakeIdbRequest<T> => {
    const req: FakeIdbRequest<T> = {
      result: undefined as unknown as T,
      error: null,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
      onblocked: null,
    };

    queueMicrotask(() => {
      try {
        executor(req);
        if (req.error) {
          req.onerror?.({} as Event);
        } else {
          req.onsuccess?.({} as Event);
        }
      } catch (err) {
        req.error = err as DOMException;
        req.onerror?.({} as Event);
      }
    });

    return req;
  };

  return {
    open() {
      const fakeDb = {
        objectStoreNames: {
          contains: () => storeCreated,
        },
        createObjectStore: () => {
          storeCreated = true;
          return {};
        },
        close: () => undefined,
        onversionchange: null as (() => void) | null,
        onclose: null as (() => void) | null,
        transaction() {
          return {
            objectStore() {
              return {
                get(key: string) {
                  return makeRequest<unknown>((req) => {
                    req.result = storeData.get(key) ?? undefined;
                  });
                },
                put(value: unknown, key: string) {
                  return makeRequest<IDBValidKey>((req) => {
                    if (failMode === "put") {
                      req.error = new Error("IDB put failed") as unknown as DOMException;
                      return;
                    }
                    storeData.set(key, value);
                    req.result = key;
                  });
                },
                delete(key: string) {
                  return makeRequest<undefined>((req) => {
                    storeData.delete(key);
                    req.result = undefined;
                  });
                },
              };
            },
          };
        },
      };

      const openReq = makeRequest<IDBDatabase>((req) => {
        if (failMode === "open") {
          req.error = new Error("IDB open failed") as unknown as DOMException;
          return;
        }
        req.result = fakeDb as unknown as IDBDatabase;
        req.onupgradeneeded?.({ target: req } as unknown as Event);
      });
      return openReq as unknown as IDBOpenDBRequest;
    },
    cmp: () => 0,
    databases: async () => [],
    deleteDatabase() {
      throw new Error("Not implemented");
    },
  } as unknown as IDBFactory;
}

class MockCloudAdapter implements CloudSyncAdapter {
  sessionUser: CloudSessionUser | null = null;
  snapshot: CloudUserSnapshot = {
    profile: null,
    partProgress: [],
    mistakeCards: [],
    dailyStats: [],
  };
  fetchError: Error | null = null;
  pushError: Error | null = null;
  pushedBatches: CloudSyncBatch[] = [];
  customPushHandler: ((userId: string, batch: CloudSyncBatch) => Promise<void>) | null =
    null;

  async getSessionUser(): Promise<CloudSessionUser | null> {
    return this.sessionUser;
  }

  async fetchUserSnapshot(): Promise<CloudUserSnapshot> {
    if (this.fetchError) {
      throw this.fetchError;
    }
    return {
      profile: this.snapshot.profile ? { ...this.snapshot.profile } : null,
      partProgress: this.snapshot.partProgress.map((r) => ({ ...r })),
      mistakeCards: this.snapshot.mistakeCards.map((r) => ({ ...r })),
      dailyStats: this.snapshot.dailyStats.map((r) => ({ ...r })),
    };
  }

  async pushBatch(userId: string, batch: CloudSyncBatch): Promise<void> {
    if (this.customPushHandler) {
      await this.customPushHandler(userId, batch);
      return;
    }
    if (this.pushError) {
      throw this.pushError;
    }
    this.pushedBatches.push(batch);
  }
}

describe("calendar dates, streak engine, and profile merges", () => {
  it("validates strict YYYY-MM-DD calendar dates", () => {
    expect(isValidDateString("2026-12-25")).toBe(true);
    expect(isValidDateString("2024-02-29")).toBe(true);
    expect(isValidDateString("2026-02-29")).toBe(false);
    expect(isValidDateString("2026-13-01")).toBe(false);
    expect(isValidDateString("25-12-2026")).toBe(false);
  });

  it("updates daily streaks across same-day, consecutive, broken, and backfilled dates", () => {
    const base = {
      displayName: null,
      targetBand: 7.5,
      strictSpelling: false,
      skipInstructions: true,
      currentStreak: 0,
      longestStreak: 0,
      lastActiveDate: null,
    };

    const day1 = applyPracticeDateToStreak(base, "2026-12-23");
    expect(day1).toMatchObject({
      currentStreak: 1,
      longestStreak: 1,
      lastActiveDate: "2026-12-23",
    });

    const sameDay = applyPracticeDateToStreak(day1, "2026-12-23");
    expect(sameDay.currentStreak).toBe(1);

    const day2 = applyPracticeDateToStreak(sameDay, "2026-12-24");
    expect(day2).toMatchObject({
      currentStreak: 2,
      longestStreak: 2,
      lastActiveDate: "2026-12-24",
    });

    const backfilled = applyPracticeDateToStreak(day2, "2026-12-20");
    expect(backfilled).toMatchObject({
      currentStreak: 2,
      longestStreak: 2,
      lastActiveDate: "2026-12-24",
    });

    const afterGap = applyPracticeDateToStreak(day2, "2026-12-26");
    expect(afterGap).toMatchObject({
      currentStreak: 1,
      longestStreak: 2,
      lastActiveDate: "2026-12-26",
    });

    expect(getEffectiveCurrentStreak(day2, "2026-12-25")).toBe(2);
    expect(getEffectiveCurrentStreak(day2, "2026-12-26")).toBe(0);
  });

  it("merges overlapping vs non-overlapping streaks accurately", () => {
    const cloud = {
      displayName: "Sultan",
      targetBand: 7.5,
      strictSpelling: false,
      skipInstructions: true,
      currentStreak: 3, // Dec 21..23
      longestStreak: 4,
      lastActiveDate: "2026-12-23",
    };

    const contiguousGuest = {
      ...cloud,
      displayName: null,
      targetBand: 8.5,
      currentStreak: 2, // Dec 24..25
      longestStreak: 2,
      lastActiveDate: "2026-12-25",
    };
    const mergedContiguous = mergeProfiles(cloud, contiguousGuest, "guest_into_cloud");
    expect(mergedContiguous.currentStreak).toBe(5);
    expect(mergedContiguous.longestStreak).toBe(5);
    expect(mergedContiguous.targetBand).toBe(7.5);
    expect(mergedContiguous.displayName).toBe("Sultan");

    const gappedGuest = {
      ...contiguousGuest,
      currentStreak: 1, // Dec 25 only (missed Dec 24)
      lastActiveDate: "2026-12-25",
    };
    const mergedGapped = mergeProfiles(cloud, gappedGuest, "guest_into_cloud");
    expect(mergedGapped.currentStreak).toBe(1);
    expect(mergedGapped.longestStreak).toBe(4);
  });
});

describe("StorageManager guest-first and cloud sync lifecycle", () => {
  it("runs in guest mode with zero cloud requests and tracks progress, mistakes, and stats", async () => {
    const persistence = new InMemoryPersistenceDriver();
    const manager = new StorageManager(persistence, null, {
      now: () => new Date("2026-12-25T12:00:00.000Z"),
    });
    const listener = vi.fn();
    const unsubscribe = manager.subscribe(listener);

    await manager.init();
    expect(manager.getSnapshot().mode).toBe("guest");

    await manager.updatePreferences({
      targetBand: 8.24,
      strictSpelling: true,
      skipInstructions: false,
    });
    expect(manager.getPreferences()).toMatchObject({
      targetBand: 8.2,
      strictSpelling: true,
      skipInstructions: false,
    });

    await manager.recordLessonCompletion({
      lessonId: "cam19-t1-p1",
      mode: "dictation",
      completedItems: 8,
      totalItems: 10,
      accuracyPct: 87.556,
      minutesPracticed: 6.4,
      date: "2026-12-25",
      nowIso: "2026-12-25T12:05:00.000Z",
      mistakes: [
        {
          lessonId: "cam19-t1-p1",
          mode: "dictation",
          itemKey: "seg-4",
          expectedAnswer: "170 acres",
          lastUserInput: "117 acres",
          mistakeType: "number",
        },
      ],
    });

    await manager.recordMistake({
      lessonId: "cam19-t1-p1",
      mode: "dictation",
      itemKey: "seg-4",
      expectedAnswer: "170 acres",
      lastUserInput: "70 acres",
      mistakeType: "number",
      nowIso: "2026-12-25T12:06:00.000Z",
    });

    expect(manager.getPartProgress("cam19-t1-p1", "dictation")).toMatchObject({
      completedItems: 8,
      totalItems: 10,
      accuracyPct: 87.56,
      bestAccuracyPct: 87.56,
      attemptsCount: 1,
    });

    expect(manager.getMistakeCards({ unresolvedOnly: true })).toHaveLength(1);
    expect(manager.getMistakeCards()[0]?.wrongCount).toBe(2);

    await manager.resolveMistake({
      lessonId: "cam19-t1-p1",
      mode: "dictation",
      itemKey: "seg-4",
      nowIso: "2026-12-25T12:07:00.000Z",
    });

    const summary = manager.getStatsSummary("2026-12-25");
    expect(summary).toEqual({
      currentStreak: 1,
      longestStreak: 1,
      totalMinutes: 6,
      totalItemsSolved: 8,
      averageAccuracyPct: 87.56,
      completedLessonsCount: 0,
      inProgressLessonsCount: 1,
      unresolvedMistakesCount: 0,
    });

    unsubscribe();
    expect(listener).toHaveBeenCalled();
  });

  it("merges guest progress into existing cloud account on sign-in without double-counting on re-login", async () => {
    const persistence = new InMemoryPersistenceDriver();
    const cloud = new MockCloudAdapter();
    cloud.snapshot = {
      profile: {
        user_id: "user-1",
        display_name: "Amina",
        target_band: 7.5,
        strict_spelling: false,
        skip_instructions: true,
        current_streak: 2,
        longest_streak: 3,
        last_active_date: "2026-12-24",
      },
      partProgress: [
        {
          user_id: "user-1",
          lesson_id: "cam19-t1-p1",
          mode: "dictation",
          completed_items: 6,
          total_items: 10,
          accuracy_pct: 95,
          best_accuracy_pct: 95,
          attempts_count: 1,
          updated_at: "2026-12-24T10:00:00+00:00",
        },
      ],
      mistakeCards: [
        {
          user_id: "user-1",
          lesson_id: "cam19-t1-p1",
          mode: "spelling",
          item_key: "sp-1",
          expected_answer: "Caulfield",
          last_user_input: "Colfield",
          mistake_type: "spelling",
          wrong_count: 1,
          resolved: false,
          updated_at: "2026-12-24T10:00:00+00:00",
        },
      ],
      dailyStats: [
        {
          user_id: "user-1",
          stat_date: "2026-12-25",
          minutes_practiced: 5,
          items_solved: 4,
          accuracy_sum: 90,
          accuracy_count: 1,
        },
      ],
    };

    const manager = new StorageManager(persistence, cloud, {
      now: () => new Date("2026-12-25T15:00:00.000Z"),
    });
    await manager.init();

    // Practice as guest first
    await manager.recordLessonCompletion({
      lessonId: "cam19-t1-p1",
      mode: "dictation",
      completedItems: 10,
      totalItems: 10,
      accuracyPct: 88,
      minutesPracticed: 8,
      date: "2026-12-25",
      nowIso: "2026-12-25T14:00:00.000Z",
      mistakes: [
        {
          lessonId: "cam19-t1-p1",
          mode: "spelling",
          itemKey: "sp-1",
          expectedAnswer: "Caulfield",
          lastUserInput: "Caulfeild",
          mistakeType: "spelling",
        },
      ],
    });

    await manager.resolveMistake({
      lessonId: "cam19-t1-p1",
      mode: "spelling",
      itemKey: "sp-1",
      nowIso: "2026-12-25T14:05:00.000Z",
    });

    // Sign in -> merges guest into cloud and pushes diff in background
    const signedIn = await manager.onUserSignedIn({ id: "user-1", name: "Amina" });
    await manager.waitForIdleSync();

    expect(signedIn.mode).toBe("authenticated");
    expect(manager.getSnapshot().syncState).toBe("synced");
    expect(manager.getSnapshot().hasPendingSync).toBe(false);

    // Merged progress & stats
    expect(manager.getPartProgress("cam19-t1-p1", "dictation")).toMatchObject({
      completedItems: 10,
      totalItems: 10,
      accuracyPct: 88,
      bestAccuracyPct: 95,
      attemptsCount: 2,
    });
    expect(manager.getMistakeCards()[0]).toMatchObject({
      wrongCount: 2,
      resolved: true,
    });
    expect(manager.getDailyStats(1)[0]).toEqual({
      statDate: "2026-12-25",
      minutesPracticed: 13,
      itemsSolved: 14,
      accuracySum: 178,
      accuracyCount: 2,
    });
    expect(manager.getPreferences().currentStreak).toBe(3);

    // Guest store must be cleared after merge
    expect(await persistence.readScope("guest")).toBeNull();
    expect(cloud.pushedBatches).toHaveLength(1);

    // Sign out and back in: must not double-count anything
    await manager.onUserSignedOut();
    expect(manager.getSnapshot().mode).toBe("guest");
    expect(manager.listPartProgress()).toHaveLength(0);

    // Simulate cloud holding the merged data
    const pushed = cloud.pushedBatches[0];
    expect(pushed).toBeDefined();
    if (!pushed) {
      throw new Error("Expected a pushed batch");
    }
    cloud.snapshot = {
      profile: pushed.profile ?? cloud.snapshot.profile,
      partProgress: pushed.partProgress,
      mistakeCards: pushed.mistakeCards,
      dailyStats: pushed.dailyStats,
    };

    await manager.onUserSignedIn({ id: "user-1" });
    await manager.waitForIdleSync();
    expect(cloud.pushedBatches).toHaveLength(1);
    expect(manager.getPartProgress("cam19-t1-p1", "dictation")?.attemptsCount).toBe(2);
  });

  it("retains outbox on sleeping DB/offline error and handles mid-flight mutations safely", async () => {
    const persistence = new InMemoryPersistenceDriver();
    const cloud = new MockCloudAdapter();
    cloud.sessionUser = { id: "user-2", name: "Test" };
    cloud.snapshot.profile = {
      user_id: "user-2",
      display_name: "Test",
      target_band: 7.5,
      strict_spelling: false,
      skip_instructions: true,
      current_streak: 0,
      longest_streak: 0,
      last_active_date: null,
    };
    cloud.pushError = new Error("503 Service Unavailable - DB waking up");

    const onSyncError = vi.fn();
    const manager = new StorageManager(persistence, cloud, {
      onSyncError,
      now: () => new Date("2026-12-25T16:00:00.000Z"),
    });

    await manager.init();
    await manager.waitForIdleSync();

    // First completion while DB is waking up (503) -> does not block or throw
    await manager.recordLessonCompletion({
      lessonId: "cam19-t1-p2",
      mode: "answer_only",
      completedItems: 10,
      totalItems: 10,
      accuracyPct: 90,
      minutesPracticed: 5,
      date: "2026-12-25",
      nowIso: "2026-12-25T16:01:00.000Z",
      mistakes: [
        {
          lessonId: "cam19-t1-p2",
          mode: "answer_only",
          itemKey: "q-11",
          expectedAnswer: "Museum",
          lastUserInput: "Main Hall",
          mistakeType: "distractor",
        },
      ],
    });
    await manager.waitForIdleSync();

    expect(onSyncError).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot().syncState).toBe("offline");
    expect(manager.getSnapshot().hasPendingSync).toBe(true);

    // Now test mid-flight mutation during slow pushBatch
    cloud.pushError = null;
    const firstPushStarted = createDeferred();
    const firstPushRelease = createDeferred();
    let callCount = 0;
    const batches: CloudSyncBatch[] = [];

    cloud.customPushHandler = async (_uid, batch) => {
      callCount += 1;
      batches.push(batch);
      if (callCount === 1) {
        firstPushStarted.resolve();
        await firstPushRelease.promise;
      }
    };

    const flushPromise = manager.flushPendingSync();
    await firstPushStarted.promise;

    // Mutate while pass 1 is still in flight
    await manager.resolveMistake({
      lessonId: "cam19-t1-p2",
      mode: "answer_only",
      itemKey: "q-11",
      nowIso: "2026-12-25T16:02:00.000Z",
    });

    firstPushRelease.resolve();
    const ok = await flushPromise;

    expect(ok).toBe(true);
    expect(callCount).toBe(2);
    expect(batches[0]?.mistakeCards[0]?.resolved).toBe(false);
    expect(batches[1]?.mistakeCards[0]?.resolved).toBe(true);
    expect(manager.getSnapshot().syncState).toBe("synced");
    expect(manager.getSnapshot().hasPendingSync).toBe(false);
  });

  it("preserves guest data in user outbox when login happens offline", async () => {
    const persistence = new InMemoryPersistenceDriver();
    const cloud = new MockCloudAdapter();
    cloud.fetchError = new Error("Failed to fetch");

    const manager = new StorageManager(persistence, cloud, {
      autoSync: false,
      now: () => new Date("2026-12-25T18:00:00.000Z"),
    });
    await manager.init();

    await manager.recordLessonCompletion({
      lessonId: "cam19-t1-p3",
      mode: "distractor",
      completedItems: 4,
      totalItems: 4,
      accuracyPct: 100,
      minutesPracticed: 4,
      date: "2026-12-25",
    });

    const snap = await manager.onUserSignedIn({ id: "user-offline" });
    expect(snap.mode).toBe("authenticated");
    expect(snap.syncState).toBe("offline");
    expect(snap.hasPendingSync).toBe(true);
    expect(snap.data.outbox.partProgressKeys).toContain("cam19-t1-p3::distractor");
    expect(await persistence.readScope("guest")).toBeNull();
  });

  it("preserves guest preferences on first-ever sign-up when cloud profile does not exist yet", async () => {
    const persistence = new InMemoryPersistenceDriver();
    const cloud = new MockCloudAdapter();
    cloud.snapshot = {
      profile: null,
      partProgress: [],
      mistakeCards: [],
      dailyStats: [],
    };

    const manager = new StorageManager(persistence, cloud, {
      now: () => new Date("2026-12-25T18:00:00.000Z"),
    });
    await manager.init();

    await manager.updatePreferences({
      targetBand: 8.5,
      strictSpelling: true,
      skipInstructions: false,
    });

    await manager.onUserSignedIn({ id: "new-user-1", name: "Sultan" });
    await manager.waitForIdleSync();

    expect(manager.getPreferences()).toMatchObject({
      displayName: "Sultan",
      targetBand: 8.5,
      strictSpelling: true,
      skipInstructions: false,
    });
    expect(cloud.pushedBatches[0]?.profile).toMatchObject({
      user_id: "new-user-1",
      target_band: 8.5,
      strict_spelling: true,
      skip_instructions: false,
    });
  });

  it("reconciles with existing cloud data before pushing after an offline login", async () => {
    const persistence = new InMemoryPersistenceDriver();
    const cloud = new MockCloudAdapter();
    cloud.fetchError = new Error("Failed to fetch");

    const manager = new StorageManager(persistence, cloud, {
      now: () => new Date("2026-12-25T18:00:00.000Z"),
    });
    await manager.init();

    await manager.recordLessonCompletion({
      lessonId: "cam19-t1-p1",
      mode: "dictation",
      completedItems: 3,
      totalItems: 10,
      accuracyPct: 70,
      minutesPracticed: 3,
      date: "2026-12-25",
    });

    const offlineSnap = await manager.onUserSignedIn({ id: "user-existing" });
    expect(offlineSnap.syncState).toBe("offline");
    expect(cloud.pushedBatches).toHaveLength(0);

    // Network returns; cloud actually had stronger progress (attemptsCount: 5, best: 95)
    cloud.fetchError = null;
    cloud.snapshot = {
      profile: {
        user_id: "user-existing",
        display_name: "Existing",
        target_band: 8.0,
        strict_spelling: true,
        skip_instructions: true,
        current_streak: 6,
        longest_streak: 9,
        last_active_date: "2026-12-25",
      },
      partProgress: [
        {
          user_id: "user-existing",
          lesson_id: "cam19-t1-p1",
          mode: "dictation",
          completed_items: 10,
          total_items: 10,
          accuracy_pct: 95,
          best_accuracy_pct: 95,
          attempts_count: 5,
          updated_at: "2026-12-25T12:00:00.000Z",
        },
      ],
      mistakeCards: [],
      dailyStats: [],
    };

    const synced = await manager.flushPendingSync();
    expect(synced).toBe(true);
    expect(manager.getPartProgress("cam19-t1-p1", "dictation")).toMatchObject({
      completedItems: 10,
      bestAccuracyPct: 95,
      attemptsCount: 5,
    });
    expect(manager.getPreferences()).toMatchObject({
      displayName: "Existing",
      targetBand: 8.0,
      strictSpelling: true,
      currentStreak: 6,
    });
  });

  it("serializes pullFromCloud with active pushBatch and cancels stale sign-in on sign-out", async () => {
    const persistence = new InMemoryPersistenceDriver();
    const cloud = new MockCloudAdapter();
    cloud.sessionUser = { id: "user-race" };
    cloud.snapshot.profile = {
      user_id: "user-race",
      display_name: null,
      target_band: 7.5,
      strict_spelling: false,
      skip_instructions: true,
      current_streak: 0,
      longest_streak: 0,
      last_active_date: null,
    };

    const pushStarted = createDeferred();
    const pushRelease = createDeferred();
    cloud.customPushHandler = async (_uid, batch) => {
      pushStarted.resolve();
      await pushRelease.promise;
      cloud.snapshot = {
        profile: batch.profile ?? cloud.snapshot.profile,
        partProgress: batch.partProgress,
        mistakeCards: batch.mistakeCards,
        dailyStats: batch.dailyStats,
      };
    };

    const manager = new StorageManager(persistence, cloud, {
      now: () => new Date("2026-12-25T19:00:00.000Z"),
    });
    await manager.init();

    await manager.recordLessonCompletion({
      lessonId: "cam19-t1-p4",
      mode: "dictation",
      completedItems: 10,
      totalItems: 10,
      accuracyPct: 92,
      minutesPracticed: 7,
      date: "2026-12-25",
    });

    // pullFromCloud starts while pushBatch is still in-flight; must wait for pushBatch
    await pushStarted.promise;
    const pullPromise = manager.pullFromCloud();
    pushRelease.resolve();

    const pulled = await pullPromise;
    expect(pulled.hasPendingSync).toBe(false);
    expect(pulled.data.partProgress["cam19-t1-p4::dictation"]?.completedItems).toBe(10);

    // Sign out while a slow onUserSignedIn fetch is in-flight -> must stay guest
    const fetchStarted = createDeferred();
    const fetchRelease = createDeferred();
    const slowCloud: CloudSyncAdapter = {
      async getSessionUser() {
        return null;
      },
      async fetchUserSnapshot() {
        fetchStarted.resolve();
        await fetchRelease.promise;
        return cloud.snapshot;
      },
      async pushBatch() {
        return;
      },
    };
    const raceManager = new StorageManager(new InMemoryPersistenceDriver(), slowCloud);
    await raceManager.init();
    const signInPromise = raceManager.onUserSignedIn({ id: "user-slow" });
    await fetchStarted.promise;
    await raceManager.onUserSignedOut();
    fetchRelease.resolve();
    await signInPromise;

    expect(raceManager.getSnapshot().mode).toBe("guest");
  });
});

describe("BrowserPersistenceDriver and AmplifyCloudAdapter", () => {
  it("persists to IndexedDB, mirrors profile to localStorage, and falls back cleanly when IDB fails", async () => {
    const webStorage = createMemoryWebStorage();
    const workingDriver = new BrowserPersistenceDriver({
      idbFactory: createFakeIdbFactory(),
      localStorage: webStorage,
    });

    const sample = sanitizeScopeData({
      profile: { targetBand: 8.0, currentStreak: 3, longestStreak: 3, lastActiveDate: "2026-12-25" },
      partProgress: {
        "cam19-t1-p1::dictation": {
          lessonId: "cam19-t1-p1",
          mode: "dictation",
          completedItems: 5,
          totalItems: 10,
          accuracyPct: 80,
          bestAccuracyPct: 80,
          attemptsCount: 1,
          updatedAt: "2026-12-25T10:00:00.000Z",
        },
      },
    });

    await workingDriver.writeScope("guest", sample);
    expect(webStorage.getItem("ielts_dictation:profile:guest")).toContain("8");
    expect(webStorage.getItem("ielts_dictation:fallback:guest")).toBeNull();
    const loaded = await workingDriver.readScope("guest");
    expect(loaded?.profile.targetBand).toBe(8);
    expect(loaded?.partProgress["cam19-t1-p1::dictation"]?.completedItems).toBe(5);

    // Simulate IDB write failure -> fallback stores newer data and takes precedence over stale IDB
    const failingIdbDriver = new BrowserPersistenceDriver({
      idbFactory: createFakeIdbFactory({ guest: sample }, "put"),
      localStorage: webStorage,
    });
    const updated = sanitizeScopeData({
      ...sample,
      profile: { ...sample.profile, targetBand: 8.5 },
    });
    await failingIdbDriver.writeScope("guest", updated);
    expect(webStorage.getItem("ielts_dictation:fallback:guest")).not.toBeNull();
    const fromFallback = await failingIdbDriver.readScope("guest");
    expect(fromFallback?.profile.targetBand).toBe(8.5);

    // Simulate BOTH IDB put and localStorage setItem failing -> dirty memory must take precedence over stale IDB
    const readOnlyStorage: Storage = {
      get length() {
        return webStorage.length;
      },
      clear: () => webStorage.clear(),
      getItem: (k: string) => webStorage.getItem(k),
      key: (i: number) => webStorage.key(i),
      removeItem: (k: string) => webStorage.removeItem(k),
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    const doubleFailDriver = new BrowserPersistenceDriver({
      idbFactory: createFakeIdbFactory({ guest: sample }, "put"),
      localStorage: readOnlyStorage,
    });
    readOnlyStorage.removeItem("ielts_dictation:fallback:guest");
    const memOnly = sanitizeScopeData({
      ...sample,
      profile: { ...sample.profile, targetBand: 9.0 },
    });
    await doubleFailDriver.writeScope("guest", memOnly);
    const fromDirtyMem = await doubleFailDriver.readScope("guest");
    expect(fromDirtyMem?.profile.targetBand).toBe(9.0);

    // Simulate IDB open failure -> falls back cleanly to localStorage
    const openFailStorage = createMemoryWebStorage();
    const openFailDriver = new BrowserPersistenceDriver({
      idbFactory: createFakeIdbFactory(undefined, "open"),
      localStorage: openFailStorage,
    });
    await openFailDriver.writeScope("guest", updated);
    expect(openFailStorage.getItem("ielts_dictation:fallback:guest")).not.toBeNull();
    const fromOpenFail = await openFailDriver.readScope("guest");
    expect(fromOpenFail?.profile.targetBand).toBe(8.5);
  });

  it("maps Amplify BackendClient queries, numeric strings, and onConflict keys accurately", async () => {
    const upsertCalls: Array<{ table: string; onConflict?: string; payload: unknown }> = [];

    const mockBackend = {
      auth: {
        async getSession() {
          return {
            data: {
              session: {
                user: { id: "u-99", email: "test@example.com", name: "Sultan" },
              },
            },
            error: null,
          };
        },
      },
      from(table: string) {
        return {
          select() {
            return {
              async eq() {
                if (table === "user_profiles") {
                  return {
                    data: [
                      {
                        user_id: "u-99",
                        display_name: "Sultan",
                        target_band: "8.0",
                        strict_spelling: false,
                        skip_instructions: true,
                        current_streak: 4,
                        longest_streak: 7,
                        last_active_date: "2026-12-25",
                      },
                    ],
                    error: null,
                  };
                }
                if (table === "part_progress") {
                  return {
                    data: [
                      {
                        user_id: "u-99",
                        lesson_id: "cam19-t1-p1",
                        mode: "dictation",
                        completed_items: 10,
                        total_items: 10,
                        accuracy_pct: "91.25",
                        best_accuracy_pct: "95.00",
                        attempts_count: 2,
                        updated_at: "2026-12-25T10:00:00+00:00",
                      },
                    ],
                    error: null,
                  };
                }
                if (table === "daily_stats") {
                  return {
                    data: [
                      {
                        user_id: "u-99",
                        stat_date: "2026-12-25",
                        minutes_practiced: 12,
                        items_solved: 10,
                        accuracy_sum: "91.25",
                        accuracy_count: 1,
                      },
                    ],
                    error: null,
                  };
                }
                return { data: [], error: null };
              },
            };
          },
          async upsert(payload: unknown, options?: { onConflict?: string }) {
            upsertCalls.push({ table, onConflict: options?.onConflict, payload });
            return { data: null, error: null };
          },
        };
      },
    };

    const adapter = createAmplifyCloudAdapter(mockBackend as unknown as BackendClient);
    const user = await adapter.getSessionUser();
    expect(user).toEqual({ id: "u-99", email: "test@example.com", name: "Sultan" });

    const snap = await adapter.fetchUserSnapshot("u-99");
    expect(snap.profile?.target_band).toBe(8.0);
    expect(snap.partProgress[0]?.accuracy_pct).toBe(91.25);
    expect(snap.dailyStats[0]?.accuracy_sum).toBe(91.25);

    expect(snap.profile).not.toBeNull();
    if (!snap.profile) {
      throw new Error("Expected profile row");
    }
    await adapter.pushBatch("u-99", {
      profile: snap.profile,
      partProgress: snap.partProgress,
      mistakeCards: [],
      dailyStats: snap.dailyStats,
    });

    // Empty mistakeCards table must not trigger an upsert request
    expect(upsertCalls.map((c) => [c.table, c.onConflict])).toEqual([
      ["user_profiles", "user_id"],
      ["part_progress", "user_id,lesson_id,mode"],
      ["daily_stats", "user_id,stat_date"],
    ]);

    // Verify CloudSyncError is thrown on PostgREST error
    const failingBackend = {
      ...mockBackend,
      from() {
        return {
          select() {
            return {
              async eq() {
                return { data: null, error: { message: "RLS denied" } };
              },
            };
          },
        };
      },
    };
    const failingAdapter = createAmplifyCloudAdapter(
      failingBackend as unknown as BackendClient
    );
    await expect(failingAdapter.fetchUserSnapshot("u-99")).rejects.toThrow(
      CloudSyncError
    );
  });
});
