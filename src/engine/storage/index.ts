import { getBackendClient } from "@/lib/backend";
import {
  BrowserPersistenceDriver,
  createDefaultPersistenceDriver,
  InMemoryPersistenceDriver,
} from "./browserPersistence";
import type { BrowserPersistenceOptions } from "./browserPersistence";
import {
  CloudSyncError,
  createAmplifyCloudAdapter,
  isLikelyOfflineError,
} from "./cloudAdapter";
import type { CloudSyncErrorCode } from "./cloudAdapter";
import { StorageManager } from "./manager";
import {
  applyPracticeDateToStreak,
  clampAccuracyPct,
  clampTargetBand,
  cloudSnapshotToScopeData,
  createDefaultProfile,
  createEmptyOutbox,
  createEmptyScopeData,
  dailyStatToRow,
  diffCalendarDays,
  getEffectiveCurrentStreak,
  hasMeaningfulActivity,
  hasPendingOutboxItems,
  isValidDateString,
  mergeDailyStatRecord,
  mergeMistakeCardRecord,
  mergePartProgressRecord,
  mergeProfiles,
  mergeScopeData,
  mistakeCardKey,
  mistakeCardToRow,
  partProgressKey,
  partProgressToRow,
  profileToRow,
  rowToDailyStat,
  rowToMistakeCard,
  rowToPartProgress,
  rowToProfile,
  sanitizeProfile,
  sanitizeScopeData,
  toLocalDateString,
} from "./merge";
import type { StorageManagerOptions } from "./types";

export {
  applyPracticeDateToStreak,
  BrowserPersistenceDriver,
  clampAccuracyPct,
  clampTargetBand,
  cloudSnapshotToScopeData,
  CloudSyncError,
  createAmplifyCloudAdapter,
  createDefaultPersistenceDriver,
  createDefaultProfile,
  createEmptyOutbox,
  createEmptyScopeData,
  dailyStatToRow,
  diffCalendarDays,
  getEffectiveCurrentStreak,
  hasMeaningfulActivity,
  hasPendingOutboxItems,
  InMemoryPersistenceDriver,
  isLikelyOfflineError,
  isValidDateString,
  mergeDailyStatRecord,
  mergeMistakeCardRecord,
  mergePartProgressRecord,
  mergeProfiles,
  mergeScopeData,
  mistakeCardKey,
  mistakeCardToRow,
  partProgressKey,
  partProgressToRow,
  profileToRow,
  rowToDailyStat,
  rowToMistakeCard,
  rowToPartProgress,
  rowToProfile,
  sanitizeProfile,
  sanitizeScopeData,
  StorageManager,
  toLocalDateString,
};

export type { BrowserPersistenceOptions, CloudSyncErrorCode };

export type {
  CloudSessionUser,
  CloudSyncAdapter,
  CloudSyncBatch,
  CloudUserSnapshot,
  LocalDailyStat,
  LocalMistakeCard,
  LocalPartProgress,
  LocalPersistenceDriver,
  LocalProfile,
  LocalScopeData,
  MergeStrategy,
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

/**
 * Creates a StorageManager configured with IndexedDB/localStorage persistence
 * and AWS Amplify Gen 3 cloud sync when backend environment variables are set.
 */
export function createStorageManager(
  options: StorageManagerOptions = {}
): StorageManager {
  const client = getBackendClient();
  const cloud = client ? createAmplifyCloudAdapter(client) : null;
  return new StorageManager(createDefaultPersistenceDriver(), cloud, options);
}
