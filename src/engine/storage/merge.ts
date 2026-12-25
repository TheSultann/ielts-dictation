import type {
  DailyStatRow,
  MistakeCardRow,
  MistakeType,
  PartProgressRow,
  TrainingMode,
  UserProfileRow,
} from "@/lib/types";
import type {
  CloudUserSnapshot,
  LocalDailyStat,
  LocalMistakeCard,
  LocalPartProgress,
  LocalProfile,
  LocalScopeData,
  MergeStrategy,
  PendingSyncOutbox,
} from "./types";

const MS_PER_DAY = 86_400_000;
const VALID_TRAINING_MODES: ReadonlySet<string> = new Set<TrainingMode>([
  "dictation",
  "spelling",
  "answer_only",
  "distractor",
]);
const VALID_MISTAKE_TYPES: ReadonlySet<string> = new Set<MistakeType>([
  "spelling",
  "number",
  "grammar",
  "distractor",
  "word_limit",
]);

export function partProgressKey(lessonId: string, mode: TrainingMode): string {
  return `${lessonId}::${mode}`;
}

export function mistakeCardKey(
  lessonId: string,
  mode: TrainingMode,
  itemKey: string
): string {
  return `${lessonId}::${mode}::${itemKey}`;
}

export function toLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isValidDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parts = value.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

function dateStringToUtcMs(dateStr: string): number {
  const parts = dateStr.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  return Date.UTC(year, month - 1, day);
}

export function diffCalendarDays(earlierDate: string, laterDate: string): number {
  if (!isValidDateString(earlierDate) || !isValidDateString(laterDate)) {
    throw new Error(`Invalid calendar date: "${earlierDate}" vs "${laterDate}"`);
  }
  return Math.round(
    (dateStringToUtcMs(laterDate) - dateStringToUtcMs(earlierDate)) / MS_PER_DAY
  );
}

export function toFiniteNumber(value: unknown, fallback: number): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

export function toNonNegativeInt(value: unknown, fallback = 0): number {
  const num = toFiniteNumber(value, fallback);
  return Math.max(0, Math.round(num));
}

export function toPositiveInt(value: unknown, fallback = 1): number {
  const num = toFiniteNumber(value, fallback);
  return Math.max(1, Math.round(num));
}

export function roundToDecimals(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function clampTargetBand(value: unknown, fallback = 7.5): number {
  const num = toFiniteNumber(value, fallback);
  const clamped = Math.min(9.0, Math.max(0, num));
  return roundToDecimals(clamped, 1);
}

export function clampAccuracyPct(value: unknown, fallback = 0): number {
  const num = toFiniteNumber(value, fallback);
  const clamped = Math.min(100, Math.max(0, num));
  return roundToDecimals(clamped, 2);
}

export function clampAccuracySum(value: unknown, fallback = 0): number {
  const num = toFiniteNumber(value, fallback);
  const clamped = Math.min(999_999.99, Math.max(0, num));
  return roundToDecimals(clamped, 2);
}

export function normalizeIsoTimestamp(value: unknown, fallbackIso: string): string {
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return fallbackIso;
}

export function compareIsoTimestamps(a: string, b: string): number {
  const msA = Date.parse(a);
  const msB = Date.parse(b);
  if (Number.isFinite(msA) && Number.isFinite(msB)) {
    if (msA < msB) return -1;
    if (msA > msB) return 1;
    return 0;
  }
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function maxIsoTimestamp(a: string, b: string): string {
  return compareIsoTimestamps(a, b) >= 0 ? a : b;
}

export function createDefaultProfile(): LocalProfile {
  return {
    displayName: null,
    targetBand: 7.5,
    strictSpelling: false,
    skipInstructions: true,
    currentStreak: 0,
    longestStreak: 0,
    lastActiveDate: null,
  };
}

export function createEmptyOutbox(): PendingSyncOutbox {
  return {
    profileDirty: false,
    partProgressKeys: [],
    mistakeCardKeys: [],
    dailyStatDates: [],
  };
}

export function createEmptyScopeData(): LocalScopeData {
  return {
    schemaVersion: 1,
    profile: createDefaultProfile(),
    partProgress: {},
    mistakeCards: {},
    dailyStats: {},
    outbox: createEmptyOutbox(),
  };
}

export function cloneScopeData(data: LocalScopeData): LocalScopeData {
  return {
    schemaVersion: 1,
    profile: { ...data.profile },
    partProgress: Object.fromEntries(
      Object.entries(data.partProgress).map(([key, value]) => [key, { ...value }])
    ),
    mistakeCards: Object.fromEntries(
      Object.entries(data.mistakeCards).map(([key, value]) => [key, { ...value }])
    ),
    dailyStats: Object.fromEntries(
      Object.entries(data.dailyStats).map(([key, value]) => [key, { ...value }])
    ),
    outbox: {
      profileDirty: data.outbox.profileDirty,
      ...(data.outbox.settingsDirty ? { settingsDirty: true } : {}),
      partProgressKeys: [...data.outbox.partProgressKeys],
      mistakeCardKeys: [...data.outbox.mistakeCardKeys],
      dailyStatDates: [...data.outbox.dailyStatDates],
    },
  };
}

export function hasPendingOutboxItems(outbox: PendingSyncOutbox): boolean {
  return (
    outbox.profileDirty ||
    outbox.partProgressKeys.length > 0 ||
    outbox.mistakeCardKeys.length > 0 ||
    outbox.dailyStatDates.length > 0
  );
}

export function hasMeaningfulActivity(scope: LocalScopeData): boolean {
  if (Object.keys(scope.partProgress).length > 0) {
    return true;
  }
  if (Object.keys(scope.mistakeCards).length > 0) {
    return true;
  }
  if (Object.keys(scope.dailyStats).length > 0) {
    return true;
  }
  const p = scope.profile;
  return (
    p.currentStreak > 0 ||
    p.longestStreak > 0 ||
    p.lastActiveDate !== null ||
    p.displayName !== null ||
    p.targetBand !== 7.5 ||
    p.strictSpelling !== false ||
    p.skipInstructions !== true
  );
}

export function applyPracticeDateToStreak(
  profile: LocalProfile,
  practiceDate: string
): LocalProfile {
  if (!isValidDateString(practiceDate)) {
    throw new Error(`Invalid practice date: "${practiceDate}"`);
  }

  const prevLastActive =
    profile.lastActiveDate && isValidDateString(profile.lastActiveDate)
      ? profile.lastActiveDate
      : null;

  if (prevLastActive === null) {
    return {
      ...profile,
      currentStreak: 1,
      longestStreak: Math.max(profile.longestStreak, 1),
      lastActiveDate: practiceDate,
    };
  }

  const gap = diffCalendarDays(prevLastActive, practiceDate);
  if (gap < 0) {
    // Past backfilled date: keep newer lastActiveDate and existing streak intact.
    return {
      ...profile,
      longestStreak: Math.max(profile.longestStreak, profile.currentStreak),
    };
  }
  if (gap === 0) {
    const current = Math.max(1, profile.currentStreak);
    return {
      ...profile,
      currentStreak: current,
      longestStreak: Math.max(profile.longestStreak, current),
      lastActiveDate: prevLastActive,
    };
  }
  if (gap === 1) {
    const current = Math.max(0, profile.currentStreak) + 1;
    return {
      ...profile,
      currentStreak: current,
      longestStreak: Math.max(profile.longestStreak, current),
      lastActiveDate: practiceDate,
    };
  }

  return {
    ...profile,
    currentStreak: 1,
    longestStreak: Math.max(profile.longestStreak, 1),
    lastActiveDate: practiceDate,
  };
}

export function getEffectiveCurrentStreak(
  profile: LocalProfile,
  todayDate: string = toLocalDateString()
): number {
  if (!profile.lastActiveDate || !isValidDateString(profile.lastActiveDate)) {
    return 0;
  }
  if (!isValidDateString(todayDate)) {
    return Math.max(0, profile.currentStreak);
  }
  const gap = diffCalendarDays(profile.lastActiveDate, todayDate);
  return gap <= 1 ? Math.max(0, profile.currentStreak) : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTrainingMode(value: unknown): value is TrainingMode {
  return typeof value === "string" && VALID_TRAINING_MODES.has(value);
}

function isMistakeType(value: unknown): value is MistakeType {
  return typeof value === "string" && VALID_MISTAKE_TYPES.has(value);
}

function dedupeStrings(values: unknown): string[] {
  if (!Array.isArray(values)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of values) {
    if (typeof item === "string" && item.length > 0 && !seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }
  return result;
}

export function sanitizeProfile(raw: unknown): LocalProfile {
  const defaults = createDefaultProfile();
  if (!isRecord(raw)) {
    return defaults;
  }
  const lastActiveRaw = raw.lastActiveDate;
  const lastActiveDate =
    typeof lastActiveRaw === "string" && isValidDateString(lastActiveRaw)
      ? lastActiveRaw
      : null;

  const currentStreak = toNonNegativeInt(raw.currentStreak, 0);
  const longestStreak = Math.max(currentStreak, toNonNegativeInt(raw.longestStreak, 0));

  return {
    displayName: typeof raw.displayName === "string" ? raw.displayName : null,
    targetBand: clampTargetBand(raw.targetBand, defaults.targetBand),
    strictSpelling:
      typeof raw.strictSpelling === "boolean"
        ? raw.strictSpelling
        : defaults.strictSpelling,
    skipInstructions:
      typeof raw.skipInstructions === "boolean"
        ? raw.skipInstructions
        : defaults.skipInstructions,
    currentStreak,
    longestStreak,
    lastActiveDate,
  };
}

export function sanitizeScopeData(raw: unknown): LocalScopeData {
  if (!isRecord(raw)) {
    return createEmptyScopeData();
  }

  const fallbackIso = new Date(0).toISOString();
  const profile = sanitizeProfile(raw.profile);

  const partProgress: Record<string, LocalPartProgress> = {};
  if (isRecord(raw.partProgress)) {
    for (const entry of Object.values(raw.partProgress)) {
      if (!isRecord(entry)) continue;
      if (typeof entry.lessonId !== "string" || entry.lessonId.length === 0) continue;
      if (!isTrainingMode(entry.mode)) continue;
      const key = partProgressKey(entry.lessonId, entry.mode);
      const totalItems = toNonNegativeInt(entry.totalItems, 0);
      const rawCompleted = toNonNegativeInt(entry.completedItems, 0);
      const completedItems =
        totalItems > 0 ? Math.min(rawCompleted, totalItems) : rawCompleted;
      const accuracyPct = clampAccuracyPct(entry.accuracyPct, 0);
      const bestAccuracyPct = Math.max(
        accuracyPct,
        clampAccuracyPct(entry.bestAccuracyPct, 0)
      );
      partProgress[key] = {
        lessonId: entry.lessonId,
        mode: entry.mode,
        completedItems,
        totalItems,
        accuracyPct,
        bestAccuracyPct,
        attemptsCount: toPositiveInt(entry.attemptsCount, 1),
        updatedAt: normalizeIsoTimestamp(entry.updatedAt, fallbackIso),
      };
    }
  }

  const mistakeCards: Record<string, LocalMistakeCard> = {};
  if (isRecord(raw.mistakeCards)) {
    for (const entry of Object.values(raw.mistakeCards)) {
      if (!isRecord(entry)) continue;
      if (typeof entry.lessonId !== "string" || entry.lessonId.length === 0) continue;
      if (typeof entry.itemKey !== "string" || entry.itemKey.length === 0) continue;
      if (!isTrainingMode(entry.mode)) continue;
      const key = mistakeCardKey(entry.lessonId, entry.mode, entry.itemKey);
      mistakeCards[key] = {
        lessonId: entry.lessonId,
        mode: entry.mode,
        itemKey: entry.itemKey,
        expectedAnswer:
          typeof entry.expectedAnswer === "string" ? entry.expectedAnswer : "",
        lastUserInput:
          typeof entry.lastUserInput === "string" ? entry.lastUserInput : "",
        mistakeType: isMistakeType(entry.mistakeType) ? entry.mistakeType : "spelling",
        wrongCount: toPositiveInt(entry.wrongCount, 1),
        resolved: typeof entry.resolved === "boolean" ? entry.resolved : false,
        updatedAt: normalizeIsoTimestamp(entry.updatedAt, fallbackIso),
      };
    }
  }

  const dailyStats: Record<string, LocalDailyStat> = {};
  if (isRecord(raw.dailyStats)) {
    for (const entry of Object.values(raw.dailyStats)) {
      if (!isRecord(entry)) continue;
      if (typeof entry.statDate !== "string" || !isValidDateString(entry.statDate)) {
        continue;
      }
      dailyStats[entry.statDate] = {
        statDate: entry.statDate,
        minutesPracticed: toNonNegativeInt(entry.minutesPracticed, 0),
        itemsSolved: toNonNegativeInt(entry.itemsSolved, 0),
        accuracySum: clampAccuracySum(entry.accuracySum, 0),
        accuracyCount: toNonNegativeInt(entry.accuracyCount, 0),
      };
    }
  }

  const rawOutbox = isRecord(raw.outbox) ? raw.outbox : null;
  const profileDirty =
    rawOutbox !== null && typeof rawOutbox.profileDirty === "boolean"
      ? rawOutbox.profileDirty
      : false;
  const outbox: PendingSyncOutbox = {
    profileDirty,
    ...(profileDirty && rawOutbox !== null && rawOutbox.settingsDirty === true
      ? { settingsDirty: true }
      : {}),
    partProgressKeys: dedupeStrings(rawOutbox?.partProgressKeys).filter(
      (k) => partProgress[k] !== undefined
    ),
    mistakeCardKeys: dedupeStrings(rawOutbox?.mistakeCardKeys).filter(
      (k) => mistakeCards[k] !== undefined
    ),
    dailyStatDates: dedupeStrings(rawOutbox?.dailyStatDates).filter(
      (d) => dailyStats[d] !== undefined
    ),
  };

  return {
    schemaVersion: 1,
    profile,
    partProgress,
    mistakeCards,
    dailyStats,
    outbox,
  };
}

export function profileToRow(userId: string, profile: LocalProfile): UserProfileRow {
  return {
    user_id: userId,
    display_name: profile.displayName,
    target_band: clampTargetBand(profile.targetBand),
    strict_spelling: profile.strictSpelling,
    skip_instructions: profile.skipInstructions,
    current_streak: toNonNegativeInt(profile.currentStreak, 0),
    longest_streak: Math.max(
      toNonNegativeInt(profile.currentStreak, 0),
      toNonNegativeInt(profile.longestStreak, 0)
    ),
    last_active_date:
      profile.lastActiveDate && isValidDateString(profile.lastActiveDate)
        ? profile.lastActiveDate
        : null,
  };
}

export function rowToProfile(row: UserProfileRow): LocalProfile {
  const currentStreak = toNonNegativeInt(row.current_streak, 0);
  const longestStreak = Math.max(
    currentStreak,
    toNonNegativeInt(row.longest_streak, 0)
  );
  const lastActiveDate =
    typeof row.last_active_date === "string" && isValidDateString(row.last_active_date)
      ? row.last_active_date
      : null;

  return {
    displayName: row.display_name ?? null,
    targetBand: clampTargetBand(row.target_band, 7.5),
    strictSpelling: Boolean(row.strict_spelling),
    skipInstructions: Boolean(row.skip_instructions),
    currentStreak,
    longestStreak,
    lastActiveDate,
  };
}

export function partProgressToRow(
  userId: string,
  item: LocalPartProgress
): PartProgressRow {
  return {
    user_id: userId,
    lesson_id: item.lessonId,
    mode: item.mode,
    completed_items: toNonNegativeInt(item.completedItems, 0),
    total_items: toNonNegativeInt(item.totalItems, 0),
    accuracy_pct: clampAccuracyPct(item.accuracyPct, 0),
    best_accuracy_pct: Math.max(
      clampAccuracyPct(item.accuracyPct, 0),
      clampAccuracyPct(item.bestAccuracyPct, 0)
    ),
    attempts_count: toPositiveInt(item.attemptsCount, 1),
    updated_at: item.updatedAt,
  };
}

export function rowToPartProgress(row: PartProgressRow): LocalPartProgress {
  const accuracyPct = clampAccuracyPct(row.accuracy_pct, 0);
  const bestAccuracyPct = Math.max(
    accuracyPct,
    clampAccuracyPct(row.best_accuracy_pct, 0)
  );
  return {
    lessonId: row.lesson_id,
    mode: row.mode,
    completedItems: toNonNegativeInt(row.completed_items, 0),
    totalItems: toNonNegativeInt(row.total_items, 0),
    accuracyPct,
    bestAccuracyPct,
    attemptsCount: toPositiveInt(row.attempts_count, 1),
    updatedAt: normalizeIsoTimestamp(row.updated_at, new Date(0).toISOString()),
  };
}

export function mistakeCardToRow(
  userId: string,
  card: LocalMistakeCard
): MistakeCardRow {
  return {
    user_id: userId,
    lesson_id: card.lessonId,
    mode: card.mode,
    item_key: card.itemKey,
    expected_answer: card.expectedAnswer,
    last_user_input: card.lastUserInput,
    mistake_type: card.mistakeType,
    wrong_count: toPositiveInt(card.wrongCount, 1),
    resolved: Boolean(card.resolved),
    updated_at: card.updatedAt,
  };
}

export function rowToMistakeCard(row: MistakeCardRow): LocalMistakeCard {
  return {
    lessonId: row.lesson_id,
    mode: row.mode,
    itemKey: row.item_key,
    expectedAnswer: row.expected_answer,
    lastUserInput: row.last_user_input,
    mistakeType: row.mistake_type,
    wrongCount: toPositiveInt(row.wrong_count, 1),
    resolved: Boolean(row.resolved),
    updatedAt: normalizeIsoTimestamp(row.updated_at, new Date(0).toISOString()),
  };
}

export function dailyStatToRow(userId: string, stat: LocalDailyStat): DailyStatRow {
  return {
    user_id: userId,
    stat_date: stat.statDate,
    minutes_practiced: toNonNegativeInt(stat.minutesPracticed, 0),
    items_solved: toNonNegativeInt(stat.itemsSolved, 0),
    accuracy_sum: clampAccuracySum(stat.accuracySum, 0),
    accuracy_count: toNonNegativeInt(stat.accuracyCount, 0),
  };
}

export function rowToDailyStat(row: DailyStatRow): LocalDailyStat {
  return {
    statDate: row.stat_date,
    minutesPracticed: toNonNegativeInt(row.minutes_practiced, 0),
    itemsSolved: toNonNegativeInt(row.items_solved, 0),
    accuracySum: clampAccuracySum(row.accuracy_sum, 0),
    accuracyCount: toNonNegativeInt(row.accuracy_count, 0),
  };
}

export function cloudSnapshotToScopeData(snapshot: CloudUserSnapshot): LocalScopeData {
  const data = createEmptyScopeData();
  if (snapshot.profile) {
    data.profile = rowToProfile(snapshot.profile);
  }
  for (const row of snapshot.partProgress) {
    if (!isTrainingMode(row.mode) || !row.lesson_id) continue;
    const item = rowToPartProgress(row);
    data.partProgress[partProgressKey(item.lessonId, item.mode)] = item;
  }
  for (const row of snapshot.mistakeCards) {
    if (!isTrainingMode(row.mode) || !row.lesson_id || !row.item_key) continue;
    const card = rowToMistakeCard(row);
    data.mistakeCards[mistakeCardKey(card.lessonId, card.mode, card.itemKey)] = card;
  }
  for (const row of snapshot.dailyStats) {
    if (!isValidDateString(row.stat_date)) continue;
    const stat = rowToDailyStat(row);
    data.dailyStats[stat.statDate] = stat;
  }
  return data;
}

function mergeStreaks(
  a: LocalProfile,
  b: LocalProfile
): Pick<LocalProfile, "currentStreak" | "longestStreak" | "lastActiveDate"> {
  const dateA =
    a.lastActiveDate && isValidDateString(a.lastActiveDate) ? a.lastActiveDate : null;
  const dateB =
    b.lastActiveDate && isValidDateString(b.lastActiveDate) ? b.lastActiveDate : null;
  const baseLongest = Math.max(a.longestStreak, b.longestStreak);

  if (dateA === null && dateB === null) {
    return {
      currentStreak: 0,
      longestStreak: baseLongest,
      lastActiveDate: null,
    };
  }
  if (dateA === null) {
    return {
      currentStreak: b.currentStreak,
      longestStreak: Math.max(baseLongest, b.currentStreak),
      lastActiveDate: dateB,
    };
  }
  if (dateB === null) {
    return {
      currentStreak: a.currentStreak,
      longestStreak: Math.max(baseLongest, a.currentStreak),
      lastActiveDate: dateA,
    };
  }

  const gapAB = diffCalendarDays(dateA, dateB);
  if (gapAB === 0) {
    const current = Math.max(a.currentStreak, b.currentStreak);
    return {
      currentStreak: current,
      longestStreak: Math.max(baseLongest, current),
      lastActiveDate: dateA,
    };
  }

  const newer = gapAB > 0 ? b : a;
  const older = gapAB > 0 ? a : b;
  const newerDate = gapAB > 0 ? dateB : dateA;
  const gap = Math.abs(gapAB);

  const current =
    gap <= newer.currentStreak
      ? Math.max(newer.currentStreak, older.currentStreak + gap)
      : newer.currentStreak;

  return {
    currentStreak: current,
    longestStreak: Math.max(baseLongest, current),
    lastActiveDate: newerDate,
  };
}

export function mergeProfiles(
  cloud: LocalProfile | null,
  local: LocalProfile,
  strategy: MergeStrategy,
  preferLocalSettings = false
): LocalProfile {
  if (cloud === null) {
    return { ...local };
  }

  const streak = mergeStreaks(cloud, local);
  if (strategy === "reconcile_offline" && preferLocalSettings) {
    return {
      displayName: local.displayName ?? cloud.displayName,
      targetBand: local.targetBand,
      strictSpelling: local.strictSpelling,
      skipInstructions: local.skipInstructions,
      ...streak,
    };
  }

  return {
    displayName: cloud.displayName ?? local.displayName,
    targetBand: cloud.targetBand,
    strictSpelling: cloud.strictSpelling,
    skipInstructions: cloud.skipInstructions,
    ...streak,
  };
}

export function mergePartProgressRecord(
  cloud: LocalPartProgress,
  local: LocalPartProgress,
  strategy: MergeStrategy
): LocalPartProgress {
  const localIsNewerOrEqual = compareIsoTimestamps(local.updatedAt, cloud.updatedAt) >= 0;
  const totalItems = Math.max(cloud.totalItems, local.totalItems);
  const rawCompleted = Math.max(cloud.completedItems, local.completedItems);
  const completedItems =
    totalItems > 0 ? Math.min(rawCompleted, totalItems) : rawCompleted;

  return {
    lessonId: cloud.lessonId,
    mode: cloud.mode,
    completedItems,
    totalItems,
    accuracyPct: localIsNewerOrEqual ? local.accuracyPct : cloud.accuracyPct,
    bestAccuracyPct: Math.max(cloud.bestAccuracyPct, local.bestAccuracyPct),
    attemptsCount:
      strategy === "guest_into_cloud"
        ? cloud.attemptsCount + local.attemptsCount
        : Math.max(cloud.attemptsCount, local.attemptsCount),
    updatedAt: maxIsoTimestamp(cloud.updatedAt, local.updatedAt),
  };
}

export function mergeMistakeCardRecord(
  cloud: LocalMistakeCard,
  local: LocalMistakeCard,
  strategy: MergeStrategy
): LocalMistakeCard {
  const localIsNewerOrEqual = compareIsoTimestamps(local.updatedAt, cloud.updatedAt) >= 0;
  const latest = localIsNewerOrEqual ? local : cloud;

  return {
    lessonId: cloud.lessonId,
    mode: cloud.mode,
    itemKey: cloud.itemKey,
    expectedAnswer: latest.expectedAnswer,
    lastUserInput: latest.lastUserInput,
    mistakeType: latest.mistakeType,
    wrongCount:
      strategy === "guest_into_cloud"
        ? cloud.wrongCount + local.wrongCount
        : Math.max(cloud.wrongCount, local.wrongCount),
    resolved: latest.resolved,
    updatedAt: maxIsoTimestamp(cloud.updatedAt, local.updatedAt),
  };
}

export function mergeDailyStatRecord(
  cloud: LocalDailyStat,
  local: LocalDailyStat,
  strategy: MergeStrategy
): LocalDailyStat {
  if (strategy === "guest_into_cloud") {
    return {
      statDate: cloud.statDate,
      minutesPracticed: cloud.minutesPracticed + local.minutesPracticed,
      itemsSolved: cloud.itemsSolved + local.itemsSolved,
      accuracySum: clampAccuracySum(cloud.accuracySum + local.accuracySum),
      accuracyCount: cloud.accuracyCount + local.accuracyCount,
    };
  }

  return {
    statDate: cloud.statDate,
    minutesPracticed: Math.max(cloud.minutesPracticed, local.minutesPracticed),
    itemsSolved: Math.max(cloud.itemsSolved, local.itemsSolved),
    accuracySum: Math.max(cloud.accuracySum, local.accuracySum),
    accuracyCount: Math.max(cloud.accuracyCount, local.accuracyCount),
  };
}

function profilesEqual(a: LocalProfile, b: LocalProfile): boolean {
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

function partProgressEqual(a: LocalPartProgress, b: LocalPartProgress): boolean {
  return (
    a.lessonId === b.lessonId &&
    a.mode === b.mode &&
    a.completedItems === b.completedItems &&
    a.totalItems === b.totalItems &&
    a.accuracyPct === b.accuracyPct &&
    a.bestAccuracyPct === b.bestAccuracyPct &&
    a.attemptsCount === b.attemptsCount &&
    compareIsoTimestamps(a.updatedAt, b.updatedAt) === 0
  );
}

function mistakeCardsEqual(a: LocalMistakeCard, b: LocalMistakeCard): boolean {
  return (
    a.lessonId === b.lessonId &&
    a.mode === b.mode &&
    a.itemKey === b.itemKey &&
    a.expectedAnswer === b.expectedAnswer &&
    a.lastUserInput === b.lastUserInput &&
    a.mistakeType === b.mistakeType &&
    a.wrongCount === b.wrongCount &&
    a.resolved === b.resolved &&
    compareIsoTimestamps(a.updatedAt, b.updatedAt) === 0
  );
}

function dailyStatsEqual(a: LocalDailyStat, b: LocalDailyStat): boolean {
  return (
    a.statDate === b.statDate &&
    a.minutesPracticed === b.minutesPracticed &&
    a.itemsSolved === b.itemsSolved &&
    a.accuracySum === b.accuracySum &&
    a.accuracyCount === b.accuracyCount
  );
}

export function mergeScopeData(
  cloudData: LocalScopeData,
  localData: LocalScopeData,
  strategy: MergeStrategy,
  cloudProfileExists: boolean
): LocalScopeData {
  const dirtyProgress = new Set(localData.outbox.partProgressKeys);
  const dirtyMistakes = new Set(localData.outbox.mistakeCardKeys);
  const dirtyDaily = new Set(localData.outbox.dailyStatDates);

  const mergedProfile = mergeProfiles(
    cloudProfileExists ? cloudData.profile : null,
    localData.profile,
    strategy,
    Boolean(localData.outbox.settingsDirty)
  );

  const partProgress: Record<string, LocalPartProgress> = {};
  const allProgressKeys = new Set([
    ...Object.keys(cloudData.partProgress),
    ...Object.keys(localData.partProgress),
  ]);
  for (const key of allProgressKeys) {
    const c = cloudData.partProgress[key];
    const l = localData.partProgress[key];
    if (c && l) {
      if (strategy === "guest_into_cloud" || dirtyProgress.has(key)) {
        partProgress[key] = mergePartProgressRecord(c, l, strategy);
      } else {
        partProgress[key] = { ...c };
      }
    } else if (c) {
      partProgress[key] = { ...c };
    } else if (l && (strategy === "guest_into_cloud" || dirtyProgress.has(key))) {
      partProgress[key] = { ...l };
    }
  }

  const mistakeCards: Record<string, LocalMistakeCard> = {};
  const allMistakeKeys = new Set([
    ...Object.keys(cloudData.mistakeCards),
    ...Object.keys(localData.mistakeCards),
  ]);
  for (const key of allMistakeKeys) {
    const c = cloudData.mistakeCards[key];
    const l = localData.mistakeCards[key];
    if (c && l) {
      if (strategy === "guest_into_cloud" || dirtyMistakes.has(key)) {
        mistakeCards[key] = mergeMistakeCardRecord(c, l, strategy);
      } else {
        mistakeCards[key] = { ...c };
      }
    } else if (c) {
      mistakeCards[key] = { ...c };
    } else if (l && (strategy === "guest_into_cloud" || dirtyMistakes.has(key))) {
      mistakeCards[key] = { ...l };
    }
  }

  const dailyStats: Record<string, LocalDailyStat> = {};
  const allDates = new Set([
    ...Object.keys(cloudData.dailyStats),
    ...Object.keys(localData.dailyStats),
  ]);
  for (const date of allDates) {
    const c = cloudData.dailyStats[date];
    const l = localData.dailyStats[date];
    if (c && l) {
      if (strategy === "guest_into_cloud" || dirtyDaily.has(date)) {
        dailyStats[date] = mergeDailyStatRecord(c, l, strategy);
      } else {
        dailyStats[date] = { ...c };
      }
    } else if (c) {
      dailyStats[date] = { ...c };
    } else if (l && (strategy === "guest_into_cloud" || dirtyDaily.has(date))) {
      dailyStats[date] = { ...l };
    }
  }

  const priorProgressDirty = new Set(cloudData.outbox.partProgressKeys);
  const priorMistakesDirty = new Set(cloudData.outbox.mistakeCardKeys);
  const priorDailyDirty = new Set(cloudData.outbox.dailyStatDates);

  const profileDirty =
    cloudData.outbox.profileDirty ||
    !cloudProfileExists ||
    !profilesEqual(cloudData.profile, mergedProfile);
  const settingsDirty =
    profileDirty &&
    (Boolean(cloudData.outbox.settingsDirty) ||
      (strategy === "reconcile_offline" && Boolean(localData.outbox.settingsDirty)));

  const outbox: PendingSyncOutbox = {
    profileDirty,
    ...(settingsDirty ? { settingsDirty: true } : {}),
    partProgressKeys: Object.keys(partProgress).filter((key) => {
      if (priorProgressDirty.has(key)) return true;
      const mergedItem = partProgress[key];
      const cloudItem = cloudData.partProgress[key];
      return (
        mergedItem !== undefined &&
        (!cloudItem || !partProgressEqual(cloudItem, mergedItem))
      );
    }),
    mistakeCardKeys: Object.keys(mistakeCards).filter((key) => {
      if (priorMistakesDirty.has(key)) return true;
      const mergedCard = mistakeCards[key];
      const cloudCard = cloudData.mistakeCards[key];
      return (
        mergedCard !== undefined &&
        (!cloudCard || !mistakeCardsEqual(cloudCard, mergedCard))
      );
    }),
    dailyStatDates: Object.keys(dailyStats).filter((date) => {
      if (priorDailyDirty.has(date)) return true;
      const mergedStat = dailyStats[date];
      const cloudStat = cloudData.dailyStats[date];
      return (
        mergedStat !== undefined &&
        (!cloudStat || !dailyStatsEqual(cloudStat, mergedStat))
      );
    }),
  };

  return {
    schemaVersion: 1,
    profile: mergedProfile,
    partProgress,
    mistakeCards,
    dailyStats,
    outbox,
  };
}
