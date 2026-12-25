import type { BackendClient } from "@/lib/backend";
import type {
  DailyStatRow,
  MistakeCardRow,
  MistakeType,
  PartProgressRow,
  TrainingMode,
  UserProfileRow,
} from "@/lib/types";
import {
  clampAccuracyPct,
  clampAccuracySum,
  clampTargetBand,
  isValidDateString,
  normalizeIsoTimestamp,
  toNonNegativeInt,
  toPositiveInt,
} from "./merge";
import type {
  CloudSessionUser,
  CloudSyncAdapter,
  CloudSyncBatch,
  CloudUserSnapshot,
} from "./types";

export type CloudSyncErrorCode =
  | "AUTH_SESSION_FAILED"
  | "CLOUD_FETCH_FAILED"
  | "CLOUD_PUSH_FAILED";

export class CloudSyncError extends Error {
  readonly code: CloudSyncErrorCode;
  readonly causeError?: unknown;

  constructor(code: CloudSyncErrorCode, message: string, causeError?: unknown) {
    super(message);
    this.name = "CloudSyncError";
    this.code = code;
    this.causeError = causeError;
  }
}

function extractErrorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  if (isRecord(error)) {
    const parts: string[] = [];
    if (typeof error.message === "string") parts.push(error.message);
    if (typeof error.details === "string") parts.push(error.details);
    if (typeof error.code === "string") parts.push(error.code);
    return parts.join(" ");
  }
  return "";
}

export function isLikelyOfflineError(error: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  const message = extractErrorText(error);
  const causeMessage =
    error instanceof CloudSyncError && error.causeError !== undefined
      ? extractErrorText(error.causeError)
      : "";
  return /network|failed to fetch|offline|timeout|timed out|aborted|502|503|504|econn/i.test(
    `${message} ${causeMessage}`
  );
}

const VALID_MODES = new Set<string>([
  "dictation",
  "spelling",
  "answer_only",
  "distractor",
]);
const VALID_MISTAKES = new Set<string>([
  "spelling",
  "number",
  "grammar",
  "distractor",
  "word_limit",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseUserProfileRow(raw: unknown, fallbackUserId: string): UserProfileRow | null {
  if (!isRecord(raw)) {
    return null;
  }
  const currentStreak = toNonNegativeInt(raw.current_streak, 0);
  const longestStreak = Math.max(
    currentStreak,
    toNonNegativeInt(raw.longest_streak, 0)
  );
  const rawDate = raw.last_active_date;
  const lastActiveDate =
    typeof rawDate === "string" && isValidDateString(rawDate) ? rawDate : null;

  return {
    user_id: typeof raw.user_id === "string" ? raw.user_id : fallbackUserId,
    display_name: typeof raw.display_name === "string" ? raw.display_name : null,
    target_band: clampTargetBand(raw.target_band, 7.5),
    strict_spelling: Boolean(raw.strict_spelling),
    skip_instructions:
      raw.skip_instructions === undefined ? true : Boolean(raw.skip_instructions),
    current_streak: currentStreak,
    longest_streak: longestStreak,
    last_active_date: lastActiveDate,
  };
}

function parsePartProgressRows(rawList: unknown, fallbackUserId: string): PartProgressRow[] {
  if (!Array.isArray(rawList)) {
    return [];
  }
  const rows: PartProgressRow[] = [];
  const fallbackIso = new Date(0).toISOString();
  for (const raw of rawList) {
    if (!isRecord(raw)) continue;
    if (typeof raw.lesson_id !== "string" || raw.lesson_id.length === 0) continue;
    if (typeof raw.mode !== "string" || !VALID_MODES.has(raw.mode)) continue;
    const accuracyPct = clampAccuracyPct(raw.accuracy_pct, 0);
    const bestAccuracyPct = Math.max(
      accuracyPct,
      clampAccuracyPct(raw.best_accuracy_pct, 0)
    );
    rows.push({
      user_id: typeof raw.user_id === "string" ? raw.user_id : fallbackUserId,
      lesson_id: raw.lesson_id,
      mode: raw.mode as TrainingMode,
      completed_items: toNonNegativeInt(raw.completed_items, 0),
      total_items: toNonNegativeInt(raw.total_items, 0),
      accuracy_pct: accuracyPct,
      best_accuracy_pct: bestAccuracyPct,
      attempts_count: toPositiveInt(raw.attempts_count, 1),
      updated_at: normalizeIsoTimestamp(raw.updated_at, fallbackIso),
    });
  }
  return rows;
}

function parseMistakeCardRows(rawList: unknown, fallbackUserId: string): MistakeCardRow[] {
  if (!Array.isArray(rawList)) {
    return [];
  }
  const rows: MistakeCardRow[] = [];
  const fallbackIso = new Date(0).toISOString();
  for (const raw of rawList) {
    if (!isRecord(raw)) continue;
    if (typeof raw.lesson_id !== "string" || raw.lesson_id.length === 0) continue;
    if (typeof raw.item_key !== "string" || raw.item_key.length === 0) continue;
    if (typeof raw.mode !== "string" || !VALID_MODES.has(raw.mode)) continue;
    const mistakeType =
      typeof raw.mistake_type === "string" && VALID_MISTAKES.has(raw.mistake_type)
        ? (raw.mistake_type as MistakeType)
        : "spelling";
    rows.push({
      user_id: typeof raw.user_id === "string" ? raw.user_id : fallbackUserId,
      lesson_id: raw.lesson_id,
      mode: raw.mode as TrainingMode,
      item_key: raw.item_key,
      expected_answer:
        typeof raw.expected_answer === "string" ? raw.expected_answer : "",
      last_user_input:
        typeof raw.last_user_input === "string" ? raw.last_user_input : "",
      mistake_type: mistakeType,
      wrong_count: toPositiveInt(raw.wrong_count, 1),
      resolved: Boolean(raw.resolved),
      updated_at: normalizeIsoTimestamp(raw.updated_at, fallbackIso),
    });
  }
  return rows;
}

function parseDailyStatRows(rawList: unknown, fallbackUserId: string): DailyStatRow[] {
  if (!Array.isArray(rawList)) {
    return [];
  }
  const rows: DailyStatRow[] = [];
  for (const raw of rawList) {
    if (!isRecord(raw)) continue;
    if (typeof raw.stat_date !== "string" || !isValidDateString(raw.stat_date)) {
      continue;
    }
    rows.push({
      user_id: typeof raw.user_id === "string" ? raw.user_id : fallbackUserId,
      stat_date: raw.stat_date,
      minutes_practiced: toNonNegativeInt(raw.minutes_practiced, 0),
      items_solved: toNonNegativeInt(raw.items_solved, 0),
      accuracy_sum: clampAccuracySum(raw.accuracy_sum, 0),
      accuracy_count: toNonNegativeInt(raw.accuracy_count, 0),
    });
  }
  return rows;
}

export function createAmplifyCloudAdapter(client: BackendClient): CloudSyncAdapter {
  return {
    async getSessionUser(): Promise<CloudSessionUser | null> {
      const { data, error } = await client.auth.getSession();
      if (error) {
        throw new CloudSyncError("AUTH_SESSION_FAILED", error.message, error);
      }
      const user = data?.session?.user;
      if (!user) {
        return null;
      }
      return {
        id: user.id,
        email: user.email ?? null,
        name: user.name ?? null,
      };
    },

    async fetchUserSnapshot(userId: string): Promise<CloudUserSnapshot> {
      const [profilesRes, progressRes, mistakesRes, dailyRes] = await Promise.all([
        client.from("user_profiles").select("*").eq("user_id", userId),
        client.from("part_progress").select("*").eq("user_id", userId),
        client.from("mistake_cards").select("*").eq("user_id", userId),
        client.from("daily_stats").select("*").eq("user_id", userId),
      ]);

      const firstError =
        profilesRes.error ??
        progressRes.error ??
        mistakesRes.error ??
        dailyRes.error;
      if (firstError) {
        throw new CloudSyncError(
          "CLOUD_FETCH_FAILED",
          firstError.message,
          firstError
        );
      }

      const profileList = Array.isArray(profilesRes.data) ? profilesRes.data : [];
      const firstProfile = profileList.length > 0 ? profileList[0] : null;

      return {
        profile: parseUserProfileRow(firstProfile, userId),
        partProgress: parsePartProgressRows(progressRes.data, userId),
        mistakeCards: parseMistakeCardRows(mistakesRes.data, userId),
        dailyStats: parseDailyStatRows(dailyRes.data, userId),
      };
    },

    async pushBatch(userId: string, batch: CloudSyncBatch): Promise<void> {
      const operations: PromiseLike<{ error: { message: string } | null }>[] = [];
      const nowIso = new Date().toISOString();

      if (batch.profile) {
        const profilePayload = {
          ...batch.profile,
          user_id: userId,
          updated_at: nowIso,
        };
        operations.push(
          client
            .from("user_profiles")
            .upsert(profilePayload, { onConflict: "user_id" })
        );
      }

      if (batch.partProgress.length > 0) {
        const progressPayload = batch.partProgress.map((row) => ({
          ...row,
          user_id: userId,
        }));
        operations.push(
          client
            .from("part_progress")
            .upsert(progressPayload, { onConflict: "user_id,lesson_id,mode" })
        );
      }

      if (batch.mistakeCards.length > 0) {
        const mistakesPayload = batch.mistakeCards.map((row) => ({
          ...row,
          user_id: userId,
        }));
        operations.push(
          client
            .from("mistake_cards")
            .upsert(mistakesPayload, { onConflict: "user_id,lesson_id,mode,item_key" })
        );
      }

      if (batch.dailyStats.length > 0) {
        const dailyPayload = batch.dailyStats.map((row) => ({
          ...row,
          user_id: userId,
        }));
        operations.push(
          client
            .from("daily_stats")
            .upsert(dailyPayload, { onConflict: "user_id,stat_date" })
        );
      }

      if (operations.length === 0) {
        return;
      }

      const results = await Promise.all(operations);
      for (const res of results) {
        if (res.error) {
          throw new CloudSyncError("CLOUD_PUSH_FAILED", res.error.message, res.error);
        }
      }
    },
  };
}
