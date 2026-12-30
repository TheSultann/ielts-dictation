"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  DICTATION_PREFS_EVENT,
  readTranslationLang,
  translateEnglishText,
} from "./dictationPrefs";

const IPA_CACHE_KEY = "ielts-dictation:ipa-cache-v1";
const POPUP_WIDTH = 264;
const POPUP_EST_HEIGHT = 148;
const VIEWPORT_PADDING = 12;

interface IpaEntry {
  us: string | null;
  uk: string | null;
}

type IpaCacheMap = Record<string, IpaEntry>;

function readIpaCache(): IpaCacheMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(IPA_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as IpaCacheMap;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

function writeIpaCache(word: string, entry: IpaEntry): void {
  if (typeof window === "undefined") return;
  try {
    const cache = readIpaCache();
    cache[word] = entry;
    window.localStorage.setItem(IPA_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage errors
  }
}

interface DictionaryApiPhonetic {
  text?: string;
  audio?: string;
}

interface DictionaryApiEntry {
  phonetic?: string;
  phonetics?: DictionaryApiPhonetic[];
}

function extractUsUkIpa(entries: DictionaryApiEntry[]): IpaEntry {
  let us: string | null = null;
  let uk: string | null = null;
  let fallback: string | null = null;

  for (const entry of entries) {
    if (!fallback && entry.phonetic?.trim()) {
      fallback = entry.phonetic.trim();
    }
    for (const p of entry.phonetics ?? []) {
      const text = p.text?.trim();
      if (!text) continue;
      const audio = (p.audio ?? "").toLowerCase();
      if (!us && audio.includes("-us")) {
        us = text;
      } else if (!uk && audio.includes("-uk")) {
        uk = text;
      } else if (!fallback) {
        fallback = text;
      }
    }
  }

  return {
    us: us ?? fallback,
    uk: uk ?? fallback,
  };
}

function speakWord(word: string, accent: "en-US" | "en-GB"): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(word);
    utterance.lang = accent;
    utterance.rate = 0.92;

    const voices = window.speechSynthesis.getVoices();
    const exactMatch = voices.find(
      (v) => v.lang.toLowerCase() === accent.toLowerCase()
    );
    const prefixMatch = voices.find((v) =>
      v.lang.toLowerCase().startsWith(accent.slice(0, 2).toLowerCase())
    );
    const chosen = exactMatch ?? prefixMatch;
    if (chosen) {
      utterance.voice = chosen;
    }

    window.speechSynthesis.speak(utterance);
  } catch {
    // ignore speech synthesis errors on unsupported browsers
  }
}

function cleanWordForLookup(raw: string): string {
  return raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").trim();
}

interface PopupPosition {
  left: number;
  top: number;
  placement: "bottom" | "top";
}

function computePopupPosition(anchorRect: DOMRect): PopupPosition {
  const spaceBelow = window.innerHeight - anchorRect.bottom;
  const openAbove =
    spaceBelow < POPUP_EST_HEIGHT + VIEWPORT_PADDING &&
    anchorRect.top > POPUP_EST_HEIGHT + VIEWPORT_PADDING;

  const rawLeft = anchorRect.left + anchorRect.width / 2 - POPUP_WIDTH / 2;
  const maxLeft = Math.max(
    VIEWPORT_PADDING,
    window.innerWidth - POPUP_WIDTH - VIEWPORT_PADDING
  );
  const left = Math.min(maxLeft, Math.max(VIEWPORT_PADDING, rawLeft));

  if (openAbove) {
    return {
      left,
      top: anchorRect.top - 8,
      placement: "top",
    };
  }

  return {
    left,
    top: anchorRect.bottom + 8,
    placement: "bottom",
  };
}

export interface PronunciationPanelProps {
  sentenceText: string | null;
  unlocked: boolean;
  className?: string;
}

export function PronunciationPanel({
  sentenceText,
  unlocked,
  className,
}: PronunciationPanelProps) {
  const words = useMemo(() => {
    if (!sentenceText) return [];
    return sentenceText
      .trim()
      .split(/\s+/)
      .map((raw) => ({
        raw,
        clean: cleanWordForLookup(raw),
      }))
      .filter((w) => w.clean.length > 0);
  }, [sentenceText]);

  const [selectedWord, setSelectedWord] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [popupPos, setPopupPos] = useState<PopupPosition | null>(null);
  const [ipa, setIpa] = useState<IpaEntry | null>(null);
  const [wordTranslation, setWordTranslation] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [translationLang, setTranslationLang] = useState<string>(() =>
    readTranslationLang()
  );

  const popupRef = useRef<HTMLDivElement | null>(null);
  const anchorElRef = useRef<HTMLButtonElement | null>(null);
  const wordsWrapRef = useRef<HTMLParagraphElement | null>(null);

  useEffect(() => {
    const sync = () => setTranslationLang(readTranslationLang());
    window.addEventListener(DICTATION_PREFS_EVENT, sync);
    return () => window.removeEventListener(DICTATION_PREFS_EVENT, sync);
  }, []);

  const closePopup = useCallback(() => {
    setSelectedWord(null);
    setSelectedKey(null);
    setPopupPos(null);
    anchorElRef.current = null;
  }, []);

  const activeWord =
    selectedWord &&
    words.some((w) => w.clean.toLowerCase() === selectedWord.toLowerCase())
      ? selectedWord
      : null;

  // Keep popup anchored on scroll / resize
  useEffect(() => {
    if (!activeWord) return;

    const updatePos = () => {
      if (anchorElRef.current) {
        setPopupPos(computePopupPosition(anchorElRef.current.getBoundingClientRect()));
      }
    };

    window.addEventListener("scroll", updatePos, true);
    window.addEventListener("resize", updatePos);
    return () => {
      window.removeEventListener("scroll", updatePos, true);
      window.removeEventListener("resize", updatePos);
    };
  }, [activeWord]);

  // Close when clicking outside popup and outside word buttons, or on Escape
  useEffect(() => {
    if (!activeWord) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popupRef.current?.contains(target)) return;
      if (wordsWrapRef.current?.contains(target)) return;
      closePopup();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closePopup();
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeWord, closePopup]);

  // Fetch cached IPA & word translation
  useEffect(() => {
    if (!activeWord) return;

    const key = activeWord.toLowerCase();
    let cancelled = false;
    let resolved = false;

    const cachedIpa = readIpaCache()[key];
    const startTimer = window.setTimeout(() => {
      if (!cancelled && !resolved) {
        setLoading(!cachedIpa);
        setIpa(cachedIpa ?? null);
        setWordTranslation(null);
      }
    }, 0);

    const ipaPromise = cachedIpa
      ? Promise.resolve(cachedIpa)
      : fetch(
          `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(key)}`
        )
          .then(async (res) => {
            if (!res.ok) return { us: null, uk: null } as IpaEntry;
            const data = (await res.json()) as DictionaryApiEntry[];
            return extractUsUkIpa(Array.isArray(data) ? data : []);
          })
          .catch(() => ({ us: null, uk: null }) as IpaEntry)
          .then((entry) => {
            writeIpaCache(key, entry);
            return entry;
          });

    const translationPromise = translateEnglishText(activeWord, translationLang);

    void Promise.all([ipaPromise, translationPromise]).then(
      ([entry, translated]) => {
        resolved = true;
        window.clearTimeout(startTimer);
        if (!cancelled) {
          setIpa(entry);
          setWordTranslation(translated);
          setLoading(false);
        }
      }
    );

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
    };
  }, [activeWord, translationLang]);

  if (!unlocked || !sentenceText || words.length === 0) {
    return null;
  }

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <span className="text-[13px] font-medium text-muted-foreground">
        Pronunciation
      </span>
      <p
        ref={wordsWrapRef}
        className="text-[15px] leading-relaxed text-foreground"
      >
        {words.map((word, idx) => {
          const itemKey = `${word.clean}-${idx}`;
          const isSelected = selectedKey === itemKey && activeWord !== null;
          return (
            <span key={itemKey}>
              <button
                type="button"
                onClick={(e) => {
                  const el = e.currentTarget;
                  anchorElRef.current = el;
                  setSelectedWord(word.clean);
                  setSelectedKey(itemKey);
                  setPopupPos(computePopupPosition(el.getBoundingClientRect()));
                  speakWord(word.clean, "en-US");
                }}
                className={cn(
                  "cursor-pointer rounded-xs underline decoration-dotted underline-offset-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isSelected
                    ? "bg-accent font-medium text-accent-foreground decoration-primary"
                    : "text-foreground decoration-muted-foreground/70 hover:bg-secondary hover:decoration-primary"
                )}
              >
                {word.raw}
              </button>
              {idx < words.length - 1 ? " " : null}
            </span>
          );
        })}
      </p>

      {/* Lightweight anchored floating popover — no backdrop, no blur */}
      {activeWord && popupPos && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={popupRef}
              role="dialog"
              aria-label={`Pronunciation for ${activeWord}`}
              style={{
                width: POPUP_WIDTH,
                left: popupPos.left,
                top: popupPos.top,
                transform:
                  popupPos.placement === "top" ? "translateY(-100%)" : undefined,
              }}
              className="fixed z-50 flex flex-col gap-2.5 rounded-xl border border-border bg-card p-3 shadow-lg"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[16px] font-semibold text-foreground">
                  {activeWord}
                </span>
                {loading ? (
                  <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
                ) : null}
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => speakWord(activeWord, "en-US")}
                  className="h-8 flex-1 gap-1.5 text-[13px]"
                >
                  <Volume2 className="size-3.5" strokeWidth={1.75} />
                  <span>US</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => speakWord(activeWord, "en-GB")}
                  className="h-8 flex-1 gap-1.5 text-[13px]"
                >
                  <Volume2 className="size-3.5" strokeWidth={1.75} />
                  <span>UK</span>
                </Button>
              </div>

              {!loading && ipa && (ipa.us || ipa.uk) ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-muted-foreground">
                  {ipa.us ? (
                    <span>
                      US <span className="text-foreground">{ipa.us}</span>
                    </span>
                  ) : null}
                  {ipa.uk ? (
                    <span>
                      UK <span className="text-foreground">{ipa.uk}</span>
                    </span>
                  ) : null}
                </div>
              ) : null}

              {!loading && wordTranslation ? (
                <p className="border-t border-border pt-2 text-[14px] text-foreground">
                  {wordTranslation}
                </p>
              ) : null}
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
