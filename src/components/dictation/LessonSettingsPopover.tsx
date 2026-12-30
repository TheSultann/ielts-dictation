"use client";

import { useEffect, useRef, useState } from "react";
import { Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DICTATION_PREFS_EVENT,
  REPLAY_KEY_OPTIONS,
  STORAGE_KEY_AUTO_NEXT,
  STORAGE_KEY_AUTO_PLAY_AUDIO,
  STORAGE_KEY_REPLAY_KEY,
  TRANSLATION_LANGUAGES,
  readDictationUiPrefs,
  writeBooleanPref,
  writeStringPref,
  writeTranslationLang,
  type DictationUiPrefs,
} from "./dictationPrefs";

/**
 * Compact 4-item lesson settings panel opened from the gear icon next to speed select.
 * Persists to localStorage and broadcasts live updates.
 */
export function LessonSettingsPopover() {
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState<DictationUiPrefs>(() =>
    readDictationUiPrefs()
  );
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sync = () => setPrefs(readDictationUiPrefs());
    window.addEventListener(DICTATION_PREFS_EVENT, sync);
    return () => window.removeEventListener(DICTATION_PREFS_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if ((target as Element).closest?.('[data-slot="select-content"]')) {
        return;
      }
      if (containerRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-flex">
      <Button
        type="button"
        variant={open ? "secondary" : "ghost"}
        size="icon-sm"
        aria-label="Lesson settings"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <Settings className="size-4" strokeWidth={1.75} />
      </Button>

      {open ? (
        <div
          role="dialog"
          aria-label="Lesson settings"
          className="absolute top-full right-0 z-40 mt-2 flex w-[280px] flex-col gap-3 rounded-xl border border-border bg-card p-3.5 shadow-lg"
        >
          {/* 1. Replay Key */}
          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] text-foreground">Replay Key</span>
            <Select
              value={prefs.replayKey}
              onValueChange={(v) => writeStringPref(STORAGE_KEY_REPLAY_KEY, v)}
            >
              <SelectTrigger size="sm" className="w-[100px] text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" side="bottom" align="end">
                {REPLAY_KEY_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* 2. Auto-play audio */}
          <label className="inline-flex cursor-pointer items-center justify-between gap-2 text-[13px] select-none">
            <span className="text-foreground">Auto-play audio</span>
            <input
              type="checkbox"
              checked={prefs.autoPlayAudio}
              onChange={() =>
                writeBooleanPref(
                  STORAGE_KEY_AUTO_PLAY_AUDIO,
                  !prefs.autoPlayAudio
                )
              }
              className="size-4 rounded border-input accent-primary"
            />
          </label>

          {/* 3. Auto next */}
          <label className="inline-flex cursor-pointer items-center justify-between gap-2 text-[13px] select-none">
            <span className="text-foreground">Auto next</span>
            <input
              type="checkbox"
              checked={prefs.autoNext}
              onChange={() =>
                writeBooleanPref(STORAGE_KEY_AUTO_NEXT, !prefs.autoNext)
              }
              className="size-4 rounded border-input accent-primary"
            />
          </label>

          {/* 4. Translation language (opens downward with scroll) */}
          <div className="flex flex-col gap-1.5 border-t border-border pt-2.5">
            <span className="text-[13px] text-foreground">
              Translation language
            </span>
            <Select
              value={prefs.translationLang}
              onValueChange={(lang) => writeTranslationLang(lang)}
            >
              <SelectTrigger size="sm" className="w-full text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent
                position="popper"
                side="bottom"
                align="end"
                className="max-h-[200px] overflow-y-auto"
              >
                {TRANSLATION_LANGUAGES.map((lang) => (
                  <SelectItem key={lang.code} value={lang.code}>
                    {lang.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      ) : null}
    </div>
  );
}
