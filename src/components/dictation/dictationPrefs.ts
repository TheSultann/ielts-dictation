"use client";

export const STORAGE_KEY_SHOW_IMMEDIATELY =
  "ielts-dictation:show-answer-immediately";
export const STORAGE_KEY_SHOW_FULL = "ielts-dictation:show-full-answer";
export const STORAGE_KEY_TRANSLATION_LANG =
  "ielts-dictation:translation-lang";
export const TRANSLATION_CACHE_KEY = "ielts-dictation:translation-cache-v1";
export const DICTATION_PREFS_EVENT = "ielts-dictation:prefs-changed";

export interface TranslationLanguageOption {
  code: string;
  label: string;
}

export const TRANSLATION_LANGUAGES: readonly TranslationLanguageOption[] = [
  { code: "ru", label: "Русский (Russian)" },
  { code: "uk", label: "Українська (Ukrainian)" },
  { code: "kk", label: "Қазақша (Kazakh)" },
  { code: "uz", label: "O'zbekcha (Uzbek)" },
  { code: "tr", label: "Türkçe (Turkish)" },
  { code: "es", label: "Español (Spanish)" },
  { code: "fr", label: "Français (French)" },
  { code: "de", label: "Deutsch (German)" },
  { code: "ar", label: "العربية (Arabic)" },
  { code: "zh-CN", label: "中文 (Chinese)" },
  { code: "ja", label: "日本語 (Japanese)" },
  { code: "ko", label: "한국어 (Korean)" },
  { code: "vi", label: "Tiếng Việt (Vietnamese)" },
  { code: "hi", label: "हिन्दी (Hindi)" },
  { code: "pt", label: "Português (Portuguese)" },
];

export const DICTATION_SPEED_OPTIONS = [
  { value: "0.5", label: "0.5x" },
  { value: "0.6", label: "0.6x" },
  { value: "0.7", label: "0.7x" },
  { value: "0.8", label: "0.8x" },
  { value: "0.9", label: "0.9x" },
  { value: "1", label: "1.0x" },
  { value: "1.1", label: "1.1x" },
  { value: "1.2", label: "1.2x" },
  { value: "1.3", label: "1.3x" },
] as const;

export function readBooleanPref(key: string, fallback: boolean): boolean {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export function writeBooleanPref(key: string, value: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, String(value));
    window.dispatchEvent(new Event(DICTATION_PREFS_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function readTranslationLang(): string {
  if (typeof window === "undefined") return "ru";
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_TRANSLATION_LANG);
    if (raw && TRANSLATION_LANGUAGES.some((l) => l.code === raw)) {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return "ru";
}

export function writeTranslationLang(lang: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY_TRANSLATION_LANG, lang);
    window.dispatchEvent(new Event(DICTATION_PREFS_EVENT));
  } catch {
    // ignore storage errors
  }
}

export interface DictationUiPrefs {
  showAnswerImmediately: boolean;
  showFullAnswer: boolean;
  translationLang: string;
  replayKey: string;
  playPauseKey: string;
  autoReplay: boolean;
  replayDelaySec: number;
  wordSuggestions: boolean;
  showShortcutTips: boolean;
  autoPlayAudio: boolean;
  autoNext: boolean;
}

export const STORAGE_KEY_REPLAY_KEY = "ielts-dictation:replay-key";
export const STORAGE_KEY_PLAY_PAUSE_KEY = "ielts-dictation:play-pause-key";
export const STORAGE_KEY_AUTO_REPLAY = "ielts-dictation:auto-replay";
export const STORAGE_KEY_REPLAY_DELAY = "ielts-dictation:replay-delay-sec";
export const STORAGE_KEY_WORD_SUGGESTIONS = "ielts-dictation:word-suggestions";
export const STORAGE_KEY_SHOW_SHORTCUT_TIPS = "ielts-dictation:show-shortcut-tips";
export const STORAGE_KEY_AUTO_PLAY_AUDIO = "ielts-dictation:auto-play-audio";
export const STORAGE_KEY_AUTO_NEXT = "ielts-dictation:auto-next";

export const REPLAY_KEY_OPTIONS = [
  { value: "Control", label: "Ctrl" },
  { value: "Alt", label: "Alt" },
  { value: "Shift", label: "Shift" },
] as const;

export const PLAY_PAUSE_KEY_OPTIONS = [
  { value: "`", label: "` (backtick)" },
  { value: "F8", label: "F8" },
  { value: "F9", label: "F9" },
] as const;

export const REPLAY_DELAY_OPTIONS = [
  { value: "0.5", label: "0.5s" },
  { value: "1", label: "1.0s" },
  { value: "1.5", label: "1.5s" },
  { value: "2", label: "2.0s" },
  { value: "3", label: "3.0s" },
] as const;

export function readStringPref(key: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) return raw;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export function writeStringPref(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
    window.dispatchEvent(new Event(DICTATION_PREFS_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function readDictationUiPrefs(): DictationUiPrefs {
  const rawDelay = Number(readStringPref(STORAGE_KEY_REPLAY_DELAY, "0.5"));
  return {
    showAnswerImmediately: readBooleanPref(STORAGE_KEY_SHOW_IMMEDIATELY, true),
    showFullAnswer: readBooleanPref(STORAGE_KEY_SHOW_FULL, false),
    translationLang: readTranslationLang(),
    replayKey: readStringPref(STORAGE_KEY_REPLAY_KEY, "Control"),
    playPauseKey: readStringPref(STORAGE_KEY_PLAY_PAUSE_KEY, "`"),
    autoReplay: readBooleanPref(STORAGE_KEY_AUTO_REPLAY, false),
    replayDelaySec: Number.isFinite(rawDelay) && rawDelay > 0 ? rawDelay : 0.5,
    wordSuggestions: readBooleanPref(STORAGE_KEY_WORD_SUGGESTIONS, false),
    showShortcutTips: readBooleanPref(STORAGE_KEY_SHOW_SHORTCUT_TIPS, true),
    autoPlayAudio: readBooleanPref(STORAGE_KEY_AUTO_PLAY_AUDIO, true),
    autoNext: readBooleanPref(STORAGE_KEY_AUTO_NEXT, true),
  };
}

function readTranslationCache(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(TRANSLATION_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

function writeTranslationCache(cacheKey: string, translated: string): void {
  if (typeof window === "undefined") return;
  try {
    const cache = readTranslationCache();
    cache[cacheKey] = translated;
    window.localStorage.setItem(TRANSLATION_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage errors
  }
}

export function readCachedTranslation(
  text: string,
  targetLang: string
): string | null {
  const cleaned = text.trim();
  if (!cleaned) return null;
  const cacheKey = `${targetLang}::${cleaned.toLowerCase()}`;
  return readTranslationCache()[cacheKey] ?? null;
}

function decodeHtmlEntities(value: string): string {
  if (typeof document !== "undefined") {
    const el = document.createElement("textarea");
    el.innerHTML = value;
    return el.value;
  }
  return value
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

/**
 * Translates English text using free MyMemory API with localStorage caching.
 * Returns null gracefully when offline, timed out (5s), or rate-limited.
 */
export async function translateEnglishText(
  text: string,
  targetLang: string
): Promise<string | null> {
  const cleaned = text.trim();
  if (!cleaned) return null;

  const cacheKey = `${targetLang}::${cleaned.toLowerCase()}`;
  const cached = readTranslationCache()[cacheKey];
  if (cached) {
    return cached;
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 5000);

  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
      cleaned
    )}&langpair=en|${encodeURIComponent(targetLang)}`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      responseData?: { translatedText?: string };
      responseStatus?: number;
    };
    const raw = data.responseData?.translatedText?.trim();
    if (!raw || raw.toUpperCase().includes("MYMEMORY WARNING")) {
      return null;
    }
    const translated = decodeHtmlEntities(raw);
    writeTranslationCache(cacheKey, translated);
    return translated;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeoutId);
  }
}
