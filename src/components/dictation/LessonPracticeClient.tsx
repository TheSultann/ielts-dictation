"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useAudioController } from "@/components/player/useAudioController";
import { useStorage } from "@/components/storage/StorageProvider";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getAudioUrl } from "@/lib/config";
import type { IeltsListeningLesson } from "@/lib/types";
import { AnswerDictationWorkspace } from "./AnswerDictationWorkspace";
import { DictationWorkspace } from "./DictationWorkspace";
import { FullTranscriptScreen } from "./FullTranscriptScreen";

export interface LessonPracticeClientProps {
  lesson: IeltsListeningLesson;
}

type LessonModeTab = "dictation" | "answer_only";
type FullDictationSubTab = "dictation" | "transcript";

export function LessonPracticeClient({ lesson }: LessonPracticeClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { preferences } = useStorage();

  const audioSrc = useMemo(
    () => getAudioUrl(lesson.audioPath),
    [lesson.audioPath]
  );
  const controller = useAudioController(audioSrc, { initialRate: 1 });

  const activeMode: LessonModeTab =
    searchParams.get("mode") === "answer_only" ||
    searchParams.get("mode") === "distractor"
      ? "answer_only"
      : "dictation";
  const rawItemParam = searchParams.get("item");

  const activeSegments = useMemo(
    () => lesson.segments.filter((seg) => !seg.isInstruction),
    [lesson.segments]
  );

  const [subTab, setSubTab] = useState<FullDictationSubTab>(() =>
    searchParams.get("view") === "transcript" ? "transcript" : "dictation"
  );
  const [sharedSegmentIndex, setSharedSegmentIndex] = useState<number>(
    () => activeSegments[0]?.index ?? 0
  );
  const [sessionRevealedSegments, setSessionRevealedSegments] = useState<
    Set<number>
  >(() => new Set());

  const markSegmentRevealed = (segIndex: number) => {
    setSessionRevealedSegments((prev) => {
      if (prev.has(segIndex)) return prev;
      const next = new Set(prev);
      next.add(segIndex);
      return next;
    });
  };

  const backHref =
    activeMode === "answer_only" ? "/answer-dictation" : "/books";
  const backLabel =
    activeMode === "answer_only" ? "Back to Answer Dictation" : "Back to Books";

  const handleModeChange = (nextValue: string) => {
    const nextMode = nextValue as LessonModeTab;
    if (nextMode === activeMode) {
      return;
    }
    controller.pause();
    if (nextMode === "answer_only") {
      router.replace(`/practice/${lesson.id}?mode=answer_only`, {
        scroll: false,
      });
    } else {
      router.replace(`/practice/${lesson.id}`, { scroll: false });
    }
  };

  const handleSubTabChange = (nextValue: string) => {
    const nextSub = nextValue as FullDictationSubTab;
    setSubTab(nextSub);
    controller.pause();
    const params = new URLSearchParams(searchParams.toString());
    if (nextSub === "transcript") {
      params.set("view", "transcript");
    } else {
      params.delete("view");
    }
    const qs = params.toString();
    router.replace(qs ? `/practice/${lesson.id}?${qs}` : `/practice/${lesson.id}`, {
      scroll: false,
    });
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Compact Practice Header */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href={backHref}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            <span>{backLabel}</span>
          </Link>
        </div>

        <h1 className="font-heading text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          Test {lesson.testNumber} · Part {lesson.partNumber}: {lesson.title}
        </h1>

        {/* Top mode switcher */}
        <Tabs value={activeMode} onValueChange={handleModeChange}>
          <TabsList className="h-auto w-full flex-wrap justify-start gap-1 sm:w-fit">
            <TabsTrigger value="dictation" className="px-3 py-1.5">
              Full Dictation
            </TabsTrigger>
            <TabsTrigger value="answer_only" className="px-3 py-1.5">
              Answer Dictation
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {/* Active Workspace */}
      {activeMode === "answer_only" ? (
        <AnswerDictationWorkspace
          lesson={lesson}
          initialItemKey={rawItemParam}
          controller={controller}
        />
      ) : (
        <div className="flex flex-col">
          {/* Classic folder-style sub-tabs attached to top border of card */}
          <div
            role="tablist"
            aria-label="Full Dictation view"
            className="relative z-10 -mb-px flex items-end gap-1 pl-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subTab === "dictation"}
              onClick={() => handleSubTabChange("dictation")}
              className={
                subTab === "dictation"
                  ? "cursor-pointer rounded-t-lg border border-border border-b-card bg-card px-4 py-2 text-[14px] font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  : "cursor-pointer rounded-t-lg border border-transparent border-b-border bg-secondary/75 px-4 py-2 text-[14px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              }
            >
              Dictation
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === "transcript"}
              onClick={() => handleSubTabChange("transcript")}
              className={
                subTab === "transcript"
                  ? "cursor-pointer rounded-t-lg border border-border border-b-card bg-card px-4 py-2 text-[14px] font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  : "cursor-pointer rounded-t-lg border border-transparent border-b-border bg-secondary/75 px-4 py-2 text-[14px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              }
            >
              Full transcript
            </button>
          </div>

          <div className="[&>div>div:first-child]:rounded-tl-none [&>div]:rounded-tl-none">
            {subTab === "transcript" ? (
              <FullTranscriptScreen
                lesson={lesson}
                controller={controller}
                skipInstructions={preferences.skipInstructions}
                activeSegmentIndex={sharedSegmentIndex}
                onActiveSegmentIndexChange={setSharedSegmentIndex}
                revealedSegmentIndices={sessionRevealedSegments}
              />
            ) : (
              <DictationWorkspace
                lesson={lesson}
                initialItemKey={
                  rawItemParam ? rawItemParam : String(sharedSegmentIndex)
                }
                controller={controller}
                onActiveSegmentIndexChange={setSharedSegmentIndex}
                onSegmentRevealed={markSegmentRevealed}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
