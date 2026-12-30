"use client";

import { useEffect, useState } from "react";
import { Languages, Loader2 } from "lucide-react";
import {
  DICTATION_PREFS_EVENT,
  TRANSLATION_LANGUAGES,
  readCachedTranslation,
  readTranslationLang,
  translateEnglishText,
} from "./dictationPrefs";
import { PronunciationPanel } from "./PronunciationPanel";

export interface LessonSidePanelProps {
  sentenceText: string | null;
  unlocked: boolean;
}

/**
 * Right analysis region inside the unified lesson card (no separate border/background):
 * - Translation and Pronunciation stacked vertically, full 60% column width.
 * - Stays empty until the student finishes the segment in the current attempt.
 */
export function LessonSidePanel({
  sentenceText,
  unlocked,
}: LessonSidePanelProps) {
  const [translationLang, setTranslationLang] = useState<string>(() =>
    readTranslationLang()
  );
  const [translation, setTranslation] = useState<string | null>(null);
  const [translating, setTranslating] = useState(false);

  useEffect(() => {
    const sync = () => setTranslationLang(readTranslationLang());
    window.addEventListener(DICTATION_PREFS_EVENT, sync);
    return () => window.removeEventListener(DICTATION_PREFS_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!unlocked || !sentenceText) {
      return;
    }

    let cancelled = false;
    const cached = readCachedTranslation(sentenceText, translationLang);
    if (cached) {
      const cacheTimer = window.setTimeout(() => {
        if (!cancelled) {
          setTranslation(cached);
          setTranslating(false);
        }
      }, 0);
      return () => {
        cancelled = true;
        window.clearTimeout(cacheTimer);
      };
    }

    let resolved = false;
    const startTimer = window.setTimeout(() => {
      if (!cancelled && !resolved) {
        setTranslating(true);
        setTranslation(null);
      }
    }, 0);

    void translateEnglishText(sentenceText, translationLang).then((result) => {
      resolved = true;
      window.clearTimeout(startTimer);
      if (!cancelled) {
        setTranslation(result);
        setTranslating(false);
      }
    });

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
    };
  }, [unlocked, sentenceText, translationLang]);

  const langLabel =
    TRANSLATION_LANGUAGES.find((l) => l.code === translationLang)?.label ??
    translationLang;

  return (
    <div aria-label="Sentence analysis" className="min-w-0 lg:pt-1">
      {unlocked && sentenceText ? (
        <div className="flex flex-col gap-5">
          {/* 1. Translation */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Languages className="size-3.5 text-primary" strokeWidth={1.75} />
                <span>Translation</span>
              </span>
              <span className="text-[12px] opacity-75">
                ({langLabel.split(" ")[0]})
              </span>
            </div>
            {translating ? (
              <div className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                <span>Translating…</span>
              </div>
            ) : translation ? (
              <p className="text-[16px] leading-relaxed text-foreground">
                {translation}
              </p>
            ) : (
              <p className="text-[13px] text-muted-foreground">
                Translation unavailable right now.
              </p>
            )}
          </div>

          {/* 2. Pronunciation (inline dotted clickable words) */}
          <div className="border-t border-border/70 pt-4">
            <PronunciationPanel sentenceText={sentenceText} unlocked />
          </div>
        </div>
      ) : null}
    </div>
  );
}
