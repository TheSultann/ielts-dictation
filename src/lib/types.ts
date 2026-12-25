export type CefrLevel = "B1" | "B2" | "C1" | "C2";

export type TrainingMode = "dictation" | "spelling" | "answer_only" | "distractor";

export type SpellingKind =
  | "name"
  | "postcode"
  | "phone"
  | "date"
  | "time"
  | "price"
  | "code"
  | "number";

export type QuestionType =
  | "form_completion"
  | "note_completion"
  | "table_completion"
  | "flow_chart_completion"
  | "summary_completion"
  | "sentence_completion"
  | "short_answer"
  | "map_label"
  | "multiple_choice"
  | "matching";

export type DistractorPattern =
  | "self_correction"
  | "cross_speaker_correction"
  | "negation"
  | "time_shift";

export type MistakeType = "spelling" | "number" | "grammar" | "distractor" | "word_limit";

export interface WordToken {
  text: string;
  start: number;
  end: number;
  alternates?: string[];
}

export interface DictationSegment {
  index: number;
  speaker: string;
  isInstruction: boolean;
  start: number;
  end: number;
  displayText: string;
  tokens: WordToken[];
}

export interface SpellingItem {
  id: string;
  kind: SpellingKind;
  start: number;
  end: number;
  prompt: string;
  answer: string;
  acceptedAnswers: string[];
}

export interface DistractorInfo {
  trapText: string;
  trapTime: number;
  answerTime: number;
  pattern: DistractorPattern;
  speakerId?: string;
  explanation?: string;
}

export interface WordLimit {
  maxWords: number;
  allowNumber: boolean;
  label: string;
}

export interface AnswerItem {
  questionNumber: number;
  questionType: QuestionType;
  wordLimit?: WordLimit;
  promptWithBlank: string;
  options?: string[];
  windowStart: number;
  windowEnd: number;
  acceptedAnswers: string[];
  distractor?: DistractorInfo;
}

export interface IeltsListeningLesson {
  schemaVersion: 1;
  id: string;
  book: string;
  testNumber: number;
  partNumber: 1 | 2 | 3 | 4;
  title: string;
  level: CefrLevel;
  audioPath: string;
  durationSec: number;
  peaks: number[];
  segments: DictationSegment[];
  spellingItems: SpellingItem[];
  answerItems: AnswerItem[];
}

export interface CatalogLessonEntry {
  id: string;
  slug: string;
  book: string;
  testNumber: number;
  partNumber: 1 | 2 | 3 | 4;
  title: string;
  level: CefrLevel;
  durationSec: number;
  dataPath: string;
  counts: {
    segments: number;
    spelling: number;
    answers: number;
    distractors: number;
  };
}

export interface IeltsCatalogIndex {
  schemaVersion: 1;
  updatedAt: string;
  lessons: CatalogLessonEntry[];
}

export interface UserProfileRow {
  user_id: string;
  display_name: string | null;
  target_band: number;
  strict_spelling: boolean;
  skip_instructions: boolean;
  current_streak: number;
  longest_streak: number;
  last_active_date: string | null;
}

export interface PartProgressRow {
  user_id: string;
  lesson_id: string;
  mode: TrainingMode;
  completed_items: number;
  total_items: number;
  accuracy_pct: number;
  best_accuracy_pct: number;
  attempts_count: number;
  updated_at: string;
}

export interface MistakeCardRow {
  user_id: string;
  lesson_id: string;
  mode: TrainingMode;
  item_key: string;
  expected_answer: string;
  last_user_input: string;
  mistake_type: MistakeType;
  wrong_count: number;
  resolved: boolean;
  updated_at: string;
}

export interface DailyStatRow {
  user_id: string;
  stat_date: string;
  minutes_practiced: number;
  items_solved: number;
  accuracy_sum: number;
  accuracy_count: number;
}
