import type {
  DailyStatRow,
  MistakeCardRow,
  MistakeType,
  PartProgressRow,
  TrainingMode,
  UserProfileRow,
} from "@/lib/types";

export interface LocalProfile {
  displayName: string | null;
  targetBand: number;
  strictSpelling: boolean;
  skipInstructions: boolean;
  currentStreak: number;
  longestStreak: number;
  lastActiveDate: string | null;
}

export interface LocalPartProgress {
  lessonId: string;
  mode: TrainingMode;
  completedItems: number;
  totalItems: number;
  accuracyPct: number;
  bestAccuracyPct: number;
  attemptsCount: number;
  updatedAt: string;
}

export interface LocalMistakeCard {
  lessonId: string;
  mode: TrainingMode;
  itemKey: string;
  expectedAnswer: string;
  lastUserInput: string;
  mistakeType: MistakeType;
  wrongCount: number;
  resolved: boolean;
  updatedAt: string;
}

export interface LocalDailyStat {
  statDate: string;
  minutesPracticed: number;
  itemsSolved: number;
  accuracySum: number;
  accuracyCount: number;
}

export interface PendingSyncOutbox {
  profileDirty: boolean;
  settingsDirty?: boolean;
  partProgressKeys: string[];
  mistakeCardKeys: string[];
  dailyStatDates: string[];
}

export interface LocalScopeData {
  schemaVersion: 1;
  profile: LocalProfile;
  partProgress: Record<string, LocalPartProgress>;
  mistakeCards: Record<string, LocalMistakeCard>;
  dailyStats: Record<string, LocalDailyStat>;
  outbox: PendingSyncOutbox;
}

export interface RecordMistakeInput {
  lessonId: string;
  mode: TrainingMode;
  itemKey: string;
  expectedAnswer: string;
  lastUserInput: string;
  mistakeType: MistakeType;
  nowIso?: string;
}

export interface ResolveMistakeInput {
  lessonId: string;
  mode: TrainingMode;
  itemKey: string;
  resolved?: boolean;
  nowIso?: string;
}

export interface RecordLessonCompletionInput {
  lessonId: string;
  mode: TrainingMode;
  completedItems: number;
  totalItems: number;
  accuracyPct: number;
  minutesPracticed?: number;
  mistakes?: readonly RecordMistakeInput[];
  /** Calendar date in YYYY-MM-DD format. Defaults to current local date. */
  date?: string;
  /** ISO-8601 timestamp for deterministic tests. Defaults to current timestamp. */
  nowIso?: string;
}

export interface UpdatePreferencesInput {
  displayName?: string | null;
  targetBand?: number;
  strictSpelling?: boolean;
  skipInstructions?: boolean;
}

export interface MistakeFilter {
  lessonId?: string;
  mode?: TrainingMode;
  unresolvedOnly?: boolean;
}

export interface StatsSummary {
  currentStreak: number;
  longestStreak: number;
  totalMinutes: number;
  totalItemsSolved: number;
  averageAccuracyPct: number;
  completedLessonsCount: number;
  inProgressLessonsCount: number;
  unresolvedMistakesCount: number;
}

export interface CloudSessionUser {
  id: string;
  email?: string | null;
  name?: string | null;
}

export interface CloudUserSnapshot {
  profile: UserProfileRow | null;
  partProgress: PartProgressRow[];
  mistakeCards: MistakeCardRow[];
  dailyStats: DailyStatRow[];
}

export interface CloudSyncBatch {
  profile?: UserProfileRow;
  partProgress: PartProgressRow[];
  mistakeCards: MistakeCardRow[];
  dailyStats: DailyStatRow[];
}

export interface CloudSyncAdapter {
  getSessionUser(): Promise<CloudSessionUser | null>;
  fetchUserSnapshot(userId: string): Promise<CloudUserSnapshot>;
  pushBatch(userId: string, batch: CloudSyncBatch): Promise<void>;
}

export interface LocalPersistenceDriver {
  readScope(scopeKey: string): Promise<LocalScopeData | null>;
  writeScope(scopeKey: string, data: LocalScopeData): Promise<void>;
  deleteScope(scopeKey: string): Promise<void>;
}

export type SyncState = "idle" | "syncing" | "synced" | "offline" | "error";

export interface StorageSnapshot {
  mode: "guest" | "authenticated";
  userId: string | null;
  syncState: SyncState;
  lastSyncError: string | null;
  lastSyncedAt: string | null;
  hasPendingSync: boolean;
  data: LocalScopeData;
}

export type MergeStrategy = "guest_into_cloud" | "reconcile_offline";

export interface StorageManagerOptions {
  /** Automatically attempt background sync after mutations when signed in. Defaults to true. */
  autoSync?: boolean;
  /** Optional clock provider returning Date for deterministic testing. */
  now?: () => Date;
  /** Optional error hook for telemetry without throwing into UI interactions. */
  onSyncError?: (error: unknown) => void;
}
