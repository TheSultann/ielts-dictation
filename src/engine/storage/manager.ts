import { createDefaultPersistenceDriver } from "./browserPersistence";
import { isLikelyOfflineError } from "./cloudAdapter";
import {
  applyPracticeDateToStreak,
  clampAccuracyPct,
  clampAccuracySum,
  clampTargetBand,
  cloneScopeData,
  cloudSnapshotToScopeData,
  createEmptyScopeData,
  getEffectiveCurrentStreak,
  hasMeaningfulActivity,
  hasPendingOutboxItems,
  isValidDateString,
  mergeScopeData,
  mistakeCardKey,
  normalizeIsoTimestamp,
  partProgressKey,
  profileToRow,
  partProgressToRow,
  mistakeCardToRow,
  dailyStatToRow,
  roundToDecimals,
  sanitizeScopeData,
  toLocalDateString,
  toNonNegativeInt,
} from "./merge";
import type {
  CloudSessionUser,
  CloudSyncAdapter,
  CloudSyncBatch,
  LocalDailyStat,
  LocalMistakeCard,
  LocalPartProgress,
  LocalPersistenceDriver,
  LocalProfile,
  LocalScopeData,
  MistakeFilter,
  PendingSyncOutbox,
  RecordLessonCompletionInput,
  RecordMistakeInput,
  ResolveMistakeInput,
  StatsSummary,
  StorageManagerOptions,
  StorageSnapshot,
  SyncState,
  UpdatePreferencesInput,
} from "./types";

const GUEST_SCOPE_KEY = "guest";

function userScopeKey(userId: string): string {
  return `user:${userId}`;
}

function addUniqueKey(list: string[], key: string): void {
  if (!list.includes(key)) {
    list.push(key);
  }
}

function profilesMatch(a: LocalProfile, b: LocalProfile): boolean {
  return (
    a.displayName === b.displayName &&
    a.targetBand === b.targetBand &&
    a.strictSpelling === b.strictSpelling &&
    a.skipInstructions === b.skipInstructions &&
    a.currentStreak === b.currentStreak &&
    a.longestStreak === b.longestStreak &&
    a.lastActiveDate === b.lastActiveDate
  );
}

function partProgressMatch(a: LocalPartProgress, b: LocalPartProgress): boolean {
  return (
    a.completedItems === b.completedItems &&
    a.totalItems === b.totalItems &&
    a.accuracyPct === b.accuracyPct &&
    a.bestAccuracyPct === b.bestAccuracyPct &&
    a.attemptsCount === b.attemptsCount &&
    a.updatedAt === b.updatedAt
  );
}

function mistakeCardsMatch(a: LocalMistakeCard, b: LocalMistakeCard): boolean {
  return (
    a.expectedAnswer === b.expectedAnswer &&
    a.lastUserInput === b.lastUserInput &&
    a.mistakeType === b.mistakeType &&
    a.wrongCount === b.wrongCount &&
    a.resolved === b.resolved &&
    a.updatedAt === b.updatedAt
  );
}

function dailyStatsMatch(a: LocalDailyStat, b: LocalDailyStat): boolean {
  return (
    a.minutesPracticed === b.minutesPracticed &&
    a.itemsSolved === b.itemsSolved &&
    a.accuracySum === b.accuracySum &&
    a.accuracyCount === b.accuracyCount
  );
}

interface SentBatchSignature {
  profile: LocalProfile | null;
  partProgress: Map<string, LocalPartProgress>;
  mistakeCards: Map<string, LocalMistakeCard>;
  dailyStats: Map<string, LocalDailyStat>;
}

type SnapshotListener = (snapshot: StorageSnapshot) => void;

export class StorageManager {
  private readonly persistence: LocalPersistenceDriver;
  private readonly cloud: CloudSyncAdapter | null;
  private readonly autoSync: boolean;
  private readonly now: () => Date;
  private readonly onSyncError?: (error: unknown) => void;

  private readonly listeners = new Set<SnapshotListener>();
  private userId: string | null = null;
  private syncState: SyncState = "idle";
  private lastSyncError: string | null = null;
  private lastSyncedAt: string | null = null;
  private data: LocalScopeData = createEmptyScopeData();

  private initialized = false;
  private localLoaded = false;
  private authEpoch = 0;
  private initPromise: Promise<StorageSnapshot> | null = null;
  private localQueue: Promise<void> = Promise.resolve();
  private cloudQueue: Promise<void> = Promise.resolve();
  private activeSyncPromise: Promise<boolean> | null = null;
  private syncGeneration = 0;
  private syncLoopAcceptingRequests = false;
  private syncRequestedAgain = false;
  private readonly pendingReconcileUsers = new Set<string>();

  constructor(
    persistence: LocalPersistenceDriver = createDefaultPersistenceDriver(),
    cloud: CloudSyncAdapter | null = null,
    options: StorageManagerOptions = {}
  ) {
    this.persistence = persistence;
    this.cloud = cloud;
    this.autoSync = options.autoSync ?? true;
    this.now = options.now ?? (() => new Date());
    this.onSyncError = options.onSyncError;
  }

  private currentScopeKey(): string {
    return this.userId ? userScopeKey(this.userId) : GUEST_SCOPE_KEY;
  }

  private enqueueLocal<T>(task: () => Promise<T>): Promise<T> {
    const run = this.localQueue.then(task, task);
    this.localQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private enqueueCloud<T>(task: () => Promise<T>): Promise<T> {
    const run = this.cloudQueue.then(task, task);
    this.cloudQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private async ensureLocalLoaded(): Promise<void> {
    if (this.localLoaded) {
      return;
    }
    const guest = await this.persistence.readScope(GUEST_SCOPE_KEY);
    this.data = guest ? sanitizeScopeData(guest) : createEmptyScopeData();
    this.localLoaded = true;
  }

  private emit(): void {
    const snapshot = this.getSnapshot();
    for (const listener of Array.from(this.listeners)) {
      listener(snapshot);
    }
  }

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): StorageSnapshot {
    return {
      mode: this.userId ? "authenticated" : "guest",
      userId: this.userId,
      syncState: this.syncState,
      lastSyncError: this.lastSyncError,
      lastSyncedAt: this.lastSyncedAt,
      hasPendingSync:
        this.userId !== null && hasPendingOutboxItems(this.data.outbox),
      data: cloneScopeData(this.data),
    };
  }

  async init(): Promise<StorageSnapshot> {
    if (this.initialized) {
      return this.getSnapshot();
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      const initEpoch = this.authEpoch;
      await this.enqueueLocal(async () => {
        if (this.authEpoch !== initEpoch) {
          return;
        }
        const guest = await this.persistence.readScope(GUEST_SCOPE_KEY);
        this.userId = null;
        this.data = guest ? sanitizeScopeData(guest) : createEmptyScopeData();
        this.localLoaded = true;
        this.syncState = "idle";
        this.lastSyncError = null;
        this.emit();
      });

      if (this.cloud && this.authEpoch === initEpoch) {
        try {
          const user = await this.cloud.getSessionUser();
          if (user && this.authEpoch === initEpoch && this.userId === null) {
            await this.onUserSignedIn(user);
          }
        } catch (err) {
          this.onSyncError?.(err);
        }
      }

      this.initialized = true;
      return this.getSnapshot();
    })().finally(() => {
      this.initPromise = null;
    });

    return this.initPromise;
  }

  getPreferences(): LocalProfile {
    return { ...this.data.profile };
  }

  getPartProgress(lessonId: string, mode: LocalPartProgress["mode"]): LocalPartProgress | null {
    const entry = this.data.partProgress[partProgressKey(lessonId, mode)];
    return entry ? { ...entry } : null;
  }

  listPartProgress(lessonId?: string): LocalPartProgress[] {
    const items = Object.values(this.data.partProgress);
    const filtered = lessonId
      ? items.filter((item) => item.lessonId === lessonId)
      : items;
    return filtered
      .map((item) => ({ ...item }))
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  }

  getMistakeCards(filter: MistakeFilter = {}): LocalMistakeCard[] {
    const items = Object.values(this.data.mistakeCards);
    return items
      .filter((card) => {
        if (filter.lessonId && card.lessonId !== filter.lessonId) return false;
        if (filter.mode && card.mode !== filter.mode) return false;
        if (filter.unresolvedOnly && card.resolved) return false;
        return true;
      })
      .map((card) => ({ ...card }))
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  }

  getDailyStats(limitDays?: number): LocalDailyStat[] {
    const sorted = Object.values(this.data.dailyStats)
      .map((stat) => ({ ...stat }))
      .sort((a, b) => (a.statDate < b.statDate ? 1 : a.statDate > b.statDate ? -1 : 0));
    if (limitDays !== undefined && limitDays >= 0) {
      return sorted.slice(0, limitDays);
    }
    return sorted;
  }

  getStatsSummary(todayDate?: string): StatsSummary {
    const today = todayDate && isValidDateString(todayDate)
      ? todayDate
      : toLocalDateString(this.now());

    let totalMinutes = 0;
    let totalItemsSolved = 0;
    let accuracySum = 0;
    let accuracyCount = 0;
    for (const stat of Object.values(this.data.dailyStats)) {
      totalMinutes += stat.minutesPracticed;
      totalItemsSolved += stat.itemsSolved;
      accuracySum += stat.accuracySum;
      accuracyCount += stat.accuracyCount;
    }

    let completedLessonsCount = 0;
    let inProgressLessonsCount = 0;
    for (const item of Object.values(this.data.partProgress)) {
      if (item.totalItems > 0 && item.completedItems >= item.totalItems) {
        completedLessonsCount += 1;
      } else if (item.completedItems > 0) {
        inProgressLessonsCount += 1;
      }
    }

    let unresolvedMistakesCount = 0;
    for (const card of Object.values(this.data.mistakeCards)) {
      if (!card.resolved) {
        unresolvedMistakesCount += 1;
      }
    }

    return {
      currentStreak: getEffectiveCurrentStreak(this.data.profile, today),
      longestStreak: this.data.profile.longestStreak,
      totalMinutes,
      totalItemsSolved,
      averageAccuracyPct:
        accuracyCount > 0 ? roundToDecimals(accuracySum / accuracyCount, 2) : 0,
      completedLessonsCount,
      inProgressLessonsCount,
      unresolvedMistakesCount,
    };
  }

  async updatePreferences(input: UpdatePreferencesInput): Promise<LocalProfile> {
    const updated = await this.enqueueLocal(async () => {
      await this.ensureLocalLoaded();
      const next = cloneScopeData(this.data);
      if (input.displayName !== undefined) {
        next.profile.displayName =
          input.displayName === null
            ? null
            : input.displayName.trim() || null;
      }
      if (input.targetBand !== undefined) {
        next.profile.targetBand = clampTargetBand(
          input.targetBand,
          next.profile.targetBand
        );
      }
      if (input.strictSpelling !== undefined) {
        next.profile.strictSpelling = Boolean(input.strictSpelling);
      }
      if (input.skipInstructions !== undefined) {
        next.profile.skipInstructions = Boolean(input.skipInstructions);
      }

      if (this.userId !== null) {
        next.outbox.profileDirty = true;
        next.outbox.settingsDirty = true;
      }

      await this.persistence.writeScope(this.currentScopeKey(), next);
      this.data = next;
      this.emit();
      return { ...next.profile };
    });

    if (this.autoSync && this.userId !== null && this.cloud !== null) {
      this.scheduleBackgroundSync();
    }

    return updated;
  }

  async recordLessonCompletion(
    input: RecordLessonCompletionInput
  ): Promise<StorageSnapshot> {
    const lessonId = input.lessonId.trim();
    if (!lessonId) {
      throw new Error("lessonId must not be empty");
    }
    if (!Number.isFinite(input.accuracyPct)) {
      throw new Error("accuracyPct must be a finite number");
    }

    const practiceDate = input.date ?? toLocalDateString(this.now());
    if (!isValidDateString(practiceDate)) {
      throw new Error(`Invalid practice date: "${practiceDate}"`);
    }
    const nowIso = normalizeIsoTimestamp(
      input.nowIso,
      this.now().toISOString()
    );

    const totalItems = toNonNegativeInt(input.totalItems, 0);
    const rawCompleted = toNonNegativeInt(input.completedItems, 0);
    const completedItems =
      totalItems > 0 ? Math.min(rawCompleted, totalItems) : rawCompleted;
    const accuracyPct = clampAccuracyPct(input.accuracyPct, 0);
    const minutesPracticed = toNonNegativeInt(input.minutesPracticed ?? 0, 0);

    const snapshot = await this.enqueueLocal(async () => {
      await this.ensureLocalLoaded();
      const next = cloneScopeData(this.data);
      const pKey = partProgressKey(lessonId, input.mode);
      const prevProgress = next.partProgress[pKey];

      const mergedTotal = prevProgress
        ? Math.max(prevProgress.totalItems, totalItems)
        : totalItems;
      const maxCompleted = prevProgress
        ? Math.max(prevProgress.completedItems, completedItems)
        : completedItems;

      next.partProgress[pKey] = {
        lessonId,
        mode: input.mode,
        completedItems:
          mergedTotal > 0 ? Math.min(maxCompleted, mergedTotal) : maxCompleted,
        totalItems: mergedTotal,
        accuracyPct,
        bestAccuracyPct: prevProgress
          ? Math.max(prevProgress.bestAccuracyPct, accuracyPct)
          : accuracyPct,
        attemptsCount: prevProgress ? prevProgress.attemptsCount + 1 : 1,
        updatedAt: nowIso,
      };

      const prevDaily = next.dailyStats[practiceDate];
      next.dailyStats[practiceDate] = {
        statDate: practiceDate,
        minutesPracticed:
          (prevDaily?.minutesPracticed ?? 0) + minutesPracticed,
        itemsSolved: (prevDaily?.itemsSolved ?? 0) + completedItems,
        accuracySum: clampAccuracySum(
          (prevDaily?.accuracySum ?? 0) + accuracyPct
        ),
        accuracyCount: (prevDaily?.accuracyCount ?? 0) + 1,
      };

      next.profile = applyPracticeDateToStreak(next.profile, practiceDate);

      if (this.userId !== null) {
        next.outbox.profileDirty = true;
        addUniqueKey(next.outbox.partProgressKeys, pKey);
        addUniqueKey(next.outbox.dailyStatDates, practiceDate);
      }

      if (input.mistakes) {
        for (const mistake of input.mistakes) {
          this.applyMistakeMutation(next, {
            ...mistake,
            nowIso: mistake.nowIso ?? nowIso,
          });
        }
      }

      await this.persistence.writeScope(this.currentScopeKey(), next);
      this.data = next;
      this.emit();
      return this.getSnapshot();
    });

    if (this.autoSync && this.userId !== null && this.cloud !== null) {
      this.scheduleBackgroundSync();
    }

    return snapshot;
  }

  private applyMistakeMutation(
    target: LocalScopeData,
    input: RecordMistakeInput
  ): LocalMistakeCard {
    const lessonId = input.lessonId.trim();
    const itemKey = input.itemKey.trim();
    if (!lessonId || !itemKey) {
      throw new Error("lessonId and itemKey must not be empty");
    }

    const nowIso = normalizeIsoTimestamp(
      input.nowIso,
      this.now().toISOString()
    );
    const key = mistakeCardKey(lessonId, input.mode, itemKey);
    const prev = target.mistakeCards[key];

    const updated: LocalMistakeCard = {
      lessonId,
      mode: input.mode,
      itemKey,
      expectedAnswer: input.expectedAnswer,
      lastUserInput: input.lastUserInput,
      mistakeType: input.mistakeType,
      wrongCount: prev ? prev.wrongCount + 1 : 1,
      resolved: false,
      updatedAt: nowIso,
    };

    target.mistakeCards[key] = updated;
    if (this.userId !== null) {
      addUniqueKey(target.outbox.mistakeCardKeys, key);
    }
    return updated;
  }

  async recordMistake(input: RecordMistakeInput): Promise<LocalMistakeCard> {
    const card = await this.enqueueLocal(async () => {
      await this.ensureLocalLoaded();
      const next = cloneScopeData(this.data);
      const updated = this.applyMistakeMutation(next, input);
      await this.persistence.writeScope(this.currentScopeKey(), next);
      this.data = next;
      this.emit();
      return { ...updated };
    });

    if (this.autoSync && this.userId !== null && this.cloud !== null) {
      this.scheduleBackgroundSync();
    }

    return card;
  }

  async resolveMistake(input: ResolveMistakeInput): Promise<LocalMistakeCard | null> {
    const lessonId = input.lessonId.trim();
    const itemKey = input.itemKey.trim();
    if (!lessonId || !itemKey) {
      throw new Error("lessonId and itemKey must not be empty");
    }

    const nowIso = normalizeIsoTimestamp(
      input.nowIso,
      this.now().toISOString()
    );
    const resolvedValue = input.resolved ?? true;

    const card = await this.enqueueLocal(async () => {
      await this.ensureLocalLoaded();
      const key = mistakeCardKey(lessonId, input.mode, itemKey);
      const existing = this.data.mistakeCards[key];
      if (!existing) {
        return null;
      }

      const next = cloneScopeData(this.data);
      const updated: LocalMistakeCard = {
        ...existing,
        resolved: resolvedValue,
        updatedAt: nowIso,
      };
      next.mistakeCards[key] = updated;
      if (this.userId !== null) {
        addUniqueKey(next.outbox.mistakeCardKeys, key);
      }

      await this.persistence.writeScope(this.currentScopeKey(), next);
      this.data = next;
      this.emit();
      return { ...updated };
    });

    if (card !== null && this.autoSync && this.userId !== null && this.cloud !== null) {
      this.scheduleBackgroundSync();
    }

    return card;
  }

  async onUserSignedIn(user: CloudSessionUser): Promise<StorageSnapshot> {
    const userId = user.id.trim();
    if (!userId) {
      throw new Error("Signed-in user id must not be empty");
    }

    const signInEpoch = ++this.authEpoch;

    let cloudSnapshot: Awaited<ReturnType<CloudSyncAdapter["fetchUserSnapshot"]>> | null =
      null;
    let fetchError: unknown = null;

    if (this.cloud) {
      const cloud = this.cloud;
      await this.enqueueCloud(async () => {
        if (this.authEpoch !== signInEpoch) {
          return;
        }
        try {
          cloudSnapshot = await cloud.fetchUserSnapshot(userId);
        } catch (err) {
          fetchError = err;
          this.onSyncError?.(err);
        }
      });
    }

    if (this.authEpoch !== signInEpoch) {
      return this.getSnapshot();
    }

    const snapshot = await this.enqueueLocal(async () => {
      if (this.authEpoch !== signInEpoch) {
        return this.getSnapshot();
      }
      await this.ensureLocalLoaded();

      const guestRaw = await this.persistence.readScope(GUEST_SCOPE_KEY);
      const guestData = guestRaw
        ? sanitizeScopeData(guestRaw)
        : this.userId === null
          ? cloneScopeData(this.data)
          : createEmptyScopeData();

      const cachedRaw = await this.persistence.readScope(userScopeKey(userId));
      const cachedData = cachedRaw ? sanitizeScopeData(cachedRaw) : createEmptyScopeData();

      let mergedUserData: LocalScopeData;
      if (cloudSnapshot !== null) {
        this.pendingReconcileUsers.delete(userId);
        const cloudScope = cloudSnapshotToScopeData(cloudSnapshot);
        const cloudProfileExists = cloudSnapshot.profile !== null;
        const reconciled = mergeScopeData(
          cloudScope,
          cachedData,
          "reconcile_offline",
          cloudProfileExists
        );

        if (hasMeaningfulActivity(guestData)) {
          mergedUserData = mergeScopeData(
            reconciled,
            guestData,
            "guest_into_cloud",
            cloudProfileExists || cachedData.outbox.profileDirty
          );
        } else {
          mergedUserData = reconciled;
        }
      } else {
        // Offline / sleeping backend at login: merge guest into local user cache
        // and mark all merged entries dirty so nothing is lost; flag reconcile
        // so cloud state is fetched & merged before any pushBatch runs.
        if (this.cloud !== null) {
          this.pendingReconcileUsers.add(userId);
        }
        mergedUserData = hasMeaningfulActivity(guestData)
          ? mergeScopeData(cachedData, guestData, "guest_into_cloud", false)
          : cachedData;
        if (hasMeaningfulActivity(mergedUserData)) {
          mergedUserData.outbox = {
            profileDirty: true,
            partProgressKeys: Object.keys(mergedUserData.partProgress),
            mistakeCardKeys: Object.keys(mergedUserData.mistakeCards),
            dailyStatDates: Object.keys(mergedUserData.dailyStats),
          };
        }
      }

      if (
        mergedUserData.profile.displayName === null &&
        typeof user.name === "string" &&
        user.name.trim().length > 0
      ) {
        mergedUserData.profile.displayName = user.name.trim();
        mergedUserData.outbox.profileDirty = true;
      }

      // Persist merged user scope BEFORE clearing guest scope so guest progress is never lost.
      await this.persistence.writeScope(userScopeKey(userId), mergedUserData);
      if (hasMeaningfulActivity(guestData)) {
        await this.persistence.deleteScope(GUEST_SCOPE_KEY);
      }

      this.userId = userId;
      this.data = mergedUserData;
      this.localLoaded = true;
      this.initialized = true;

      if (fetchError !== null) {
        this.syncState = isLikelyOfflineError(fetchError) ? "offline" : "error";
        this.lastSyncError =
          fetchError instanceof Error ? fetchError.message : "Cloud fetch failed";
      } else if (hasPendingOutboxItems(mergedUserData.outbox)) {
        this.syncState = this.autoSync && this.cloud !== null ? "syncing" : "idle";
        this.lastSyncError = null;
      } else {
        this.syncState = "synced";
        this.lastSyncedAt = this.now().toISOString();
        this.lastSyncError = null;
      }

      this.emit();
      return this.getSnapshot();
    });

    if (
      fetchError === null &&
      this.autoSync &&
      this.cloud !== null &&
      this.authEpoch === signInEpoch &&
      this.userId === userId &&
      hasPendingOutboxItems(snapshot.data.outbox)
    ) {
      this.scheduleBackgroundSync();
    }

    return snapshot;
  }

  async onUserSignedOut(): Promise<StorageSnapshot> {
    const signOutEpoch = ++this.authEpoch;
    return this.enqueueLocal(async () => {
      if (this.authEpoch !== signOutEpoch) {
        return this.getSnapshot();
      }
      const guestRaw = await this.persistence.readScope(GUEST_SCOPE_KEY);
      this.userId = null;
      this.data = guestRaw ? sanitizeScopeData(guestRaw) : createEmptyScopeData();
      this.localLoaded = true;
      this.syncState = "idle";
      this.lastSyncError = null;
      this.initialized = true;
      this.emit();
      return this.getSnapshot();
    });
  }

  async pullFromCloud(): Promise<StorageSnapshot> {
    const activeUserId = this.userId;
    if (!activeUserId || !this.cloud) {
      return this.getSnapshot();
    }

    const pullEpoch = this.authEpoch;
    const cloud = this.cloud;

    const snapshot = await this.enqueueCloud(async () => {
      if (this.userId !== activeUserId || this.authEpoch !== pullEpoch) {
        return this.getSnapshot();
      }

      const cloudSnapshot = await cloud.fetchUserSnapshot(activeUserId);

      return this.enqueueLocal(async () => {
        if (this.authEpoch !== pullEpoch || this.userId !== activeUserId) {
          return this.getSnapshot();
        }
        const scopeKey = userScopeKey(activeUserId);
        const currentRaw =
          this.userId === activeUserId
            ? this.data
            : sanitizeScopeData(await this.persistence.readScope(scopeKey));

        this.pendingReconcileUsers.delete(activeUserId);
        const cloudScope = cloudSnapshotToScopeData(cloudSnapshot);
        const reconciled = mergeScopeData(
          cloudScope,
          currentRaw,
          "reconcile_offline",
          cloudSnapshot.profile !== null
        );

        await this.persistence.writeScope(scopeKey, reconciled);
        if (this.userId === activeUserId) {
          this.data = reconciled;
          this.syncState = hasPendingOutboxItems(reconciled.outbox)
            ? "idle"
            : "synced";
          if (!hasPendingOutboxItems(reconciled.outbox)) {
            this.lastSyncedAt = this.now().toISOString();
          }
          this.lastSyncError = null;
          this.emit();
        }
        return this.getSnapshot();
      });
    });

    if (
      this.autoSync &&
      this.userId === activeUserId &&
      this.authEpoch === pullEpoch &&
      hasPendingOutboxItems(snapshot.data.outbox)
    ) {
      this.scheduleBackgroundSync();
    }

    return snapshot;
  }

  scheduleBackgroundSync(): void {
    void this.flushPendingSync();
  }

  async waitForIdleSync(): Promise<void> {
    while (this.activeSyncPromise) {
      await this.activeSyncPromise;
    }
  }

  async flushPendingSync(): Promise<boolean> {
    if (!this.cloud || !this.userId) {
      return false;
    }
    if (this.activeSyncPromise && this.syncLoopAcceptingRequests) {
      this.syncRequestedAgain = true;
      return this.activeSyncPromise;
    }

    const generation = ++this.syncGeneration;
    this.syncLoopAcceptingRequests = true;
    const syncPromise = this.enqueueCloud(async () => {
      let overallSuccess = true;
      try {
        do {
          this.syncRequestedAgain = false;
          const targetUserId = this.userId;
          if (!targetUserId) {
            break;
          }
          const ok = await this.runSingleSyncPass(targetUserId);
          if (!ok) {
            overallSuccess = false;
            break;
          }
        } while (this.syncRequestedAgain && this.userId !== null);
      } finally {
        if (this.syncGeneration === generation) {
          this.syncLoopAcceptingRequests = false;
        }
      }

      return overallSuccess;
    }).finally(() => {
      if (this.syncGeneration === generation) {
        this.activeSyncPromise = null;
      }
    });

    this.activeSyncPromise = syncPromise;
    return syncPromise;
  }

  private async runSingleSyncPass(targetUserId: string): Promise<boolean> {
    if (!this.cloud) {
      return false;
    }

    if (this.pendingReconcileUsers.has(targetUserId)) {
      try {
        const cloudSnapshot = await this.cloud.fetchUserSnapshot(targetUserId);
        await this.enqueueLocal(async () => {
          const scopeKey = userScopeKey(targetUserId);
          const current =
            this.userId === targetUserId
              ? this.data
              : sanitizeScopeData(await this.persistence.readScope(scopeKey));

          const cloudScope = cloudSnapshotToScopeData(cloudSnapshot);
          const reconciled = mergeScopeData(
            cloudScope,
            current,
            "reconcile_offline",
            cloudSnapshot.profile !== null
          );

          this.pendingReconcileUsers.delete(targetUserId);
          await this.persistence.writeScope(scopeKey, reconciled);
          if (this.userId === targetUserId) {
            this.data = reconciled;
            this.emit();
          }
        });
      } catch (err) {
        this.onSyncError?.(err);
        await this.enqueueLocal(async () => {
          if (this.userId === targetUserId) {
            this.syncState = isLikelyOfflineError(err) ? "offline" : "error";
            this.lastSyncError =
              err instanceof Error ? err.message : "Failed to reconcile cloud state";
            this.emit();
          }
        });
        return false;
      }
    }

    const prepared = await this.enqueueLocal(async () => {
      const scope =
        this.userId === targetUserId
          ? this.data
          : sanitizeScopeData(
              await this.persistence.readScope(userScopeKey(targetUserId))
            );

      if (!hasPendingOutboxItems(scope.outbox)) {
        if (this.userId === targetUserId && this.syncState !== "synced") {
          this.syncState = "synced";
          this.lastSyncError = null;
          this.emit();
        }
        return null;
      }

      const signature: SentBatchSignature = {
        profile: scope.outbox.profileDirty ? { ...scope.profile } : null,
        partProgress: new Map(),
        mistakeCards: new Map(),
        dailyStats: new Map(),
      };

      const batch: CloudSyncBatch = {
        partProgress: [],
        mistakeCards: [],
        dailyStats: [],
      };

      if (scope.outbox.profileDirty) {
        batch.profile = profileToRow(targetUserId, scope.profile);
      }

      for (const key of scope.outbox.partProgressKeys) {
        const item = scope.partProgress[key];
        if (item) {
          signature.partProgress.set(key, { ...item });
          batch.partProgress.push(partProgressToRow(targetUserId, item));
        }
      }

      for (const key of scope.outbox.mistakeCardKeys) {
        const card = scope.mistakeCards[key];
        if (card) {
          signature.mistakeCards.set(key, { ...card });
          batch.mistakeCards.push(mistakeCardToRow(targetUserId, card));
        }
      }

      for (const date of scope.outbox.dailyStatDates) {
        const stat = scope.dailyStats[date];
        if (stat) {
          signature.dailyStats.set(date, { ...stat });
          batch.dailyStats.push(dailyStatToRow(targetUserId, stat));
        }
      }

      if (
        !batch.profile &&
        batch.partProgress.length === 0 &&
        batch.mistakeCards.length === 0 &&
        batch.dailyStats.length === 0
      ) {
        const cleaned = cloneScopeData(scope);
        cleaned.outbox = {
          profileDirty: false,
          partProgressKeys: [],
          mistakeCardKeys: [],
          dailyStatDates: [],
        };
        await this.persistence.writeScope(userScopeKey(targetUserId), cleaned);
        if (this.userId === targetUserId) {
          this.data = cleaned;
          this.syncState = "synced";
          this.lastSyncError = null;
          this.emit();
        }
        return null;
      }

      if (this.userId === targetUserId) {
        this.syncState = "syncing";
        this.lastSyncError = null;
        this.emit();
      }

      return { batch, signature };
    });

    if (!prepared) {
      return true;
    }

    try {
      await this.cloud.pushBatch(targetUserId, prepared.batch);
    } catch (err) {
      this.onSyncError?.(err);
      await this.enqueueLocal(async () => {
        if (this.userId === targetUserId) {
          this.syncState = isLikelyOfflineError(err) ? "offline" : "error";
          this.lastSyncError =
            err instanceof Error ? err.message : "Failed to sync progress";
          this.emit();
        }
      });
      return false;
    }

    await this.enqueueLocal(async () => {
      const scopeKey = userScopeKey(targetUserId);
      const current =
        this.userId === targetUserId
          ? cloneScopeData(this.data)
          : sanitizeScopeData(await this.persistence.readScope(scopeKey));

      const nextProfileDirty =
        current.outbox.profileDirty &&
        (prepared.signature.profile === null ||
          !profilesMatch(prepared.signature.profile, current.profile));

      const nextOutbox: PendingSyncOutbox = {
        profileDirty: nextProfileDirty,
        ...(nextProfileDirty && current.outbox.settingsDirty
          ? { settingsDirty: true }
          : {}),
        partProgressKeys: current.outbox.partProgressKeys.filter((key) => {
          const sent = prepared.signature.partProgress.get(key);
          const nowItem = current.partProgress[key];
          if (!sent || !nowItem) return !sent && Boolean(nowItem);
          return !partProgressMatch(sent, nowItem);
        }),
        mistakeCardKeys: current.outbox.mistakeCardKeys.filter((key) => {
          const sent = prepared.signature.mistakeCards.get(key);
          const nowCard = current.mistakeCards[key];
          if (!sent || !nowCard) return !sent && Boolean(nowCard);
          return !mistakeCardsMatch(sent, nowCard);
        }),
        dailyStatDates: current.outbox.dailyStatDates.filter((date) => {
          const sent = prepared.signature.dailyStats.get(date);
          const nowStat = current.dailyStats[date];
          if (!sent || !nowStat) return !sent && Boolean(nowStat);
          return !dailyStatsMatch(sent, nowStat);
        }),
      };

      current.outbox = nextOutbox;
      await this.persistence.writeScope(scopeKey, current);

      if (this.userId === targetUserId) {
        this.data = current;
        const remaining = hasPendingOutboxItems(nextOutbox);
        if (remaining) {
          this.syncRequestedAgain = true;
          this.syncState = "syncing";
        } else {
          this.syncState = "synced";
          this.lastSyncedAt = this.now().toISOString();
        }
        this.lastSyncError = null;
        this.emit();
      }
    });

    return true;
  }
}
