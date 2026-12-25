-- Initial PostgreSQL 17 schema and RLS policies for AWS Amplify Gen 3
-- Ref: docs/specs/auth-and-stats.md

create table if not exists public.user_profiles (
  user_id text primary key default auth.uid(),
  display_name text,
  target_band numeric(2,1) not null default 7.5,
  strict_spelling boolean not null default false,
  skip_instructions boolean not null default true,
  current_streak integer not null default 0,
  longest_streak integer not null default 0,
  last_active_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_profiles enable row level security;

create policy "user_profiles_own_select" on public.user_profiles
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "user_profiles_own_insert" on public.user_profiles
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "user_profiles_own_update" on public.user_profiles
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create table if not exists public.part_progress (
  id bigint generated always as identity primary key,
  user_id text not null default auth.uid(),
  lesson_id text not null,
  mode text not null check (mode in ('dictation', 'spelling', 'answer_only', 'distractor')),
  completed_items integer not null default 0,
  total_items integer not null default 0,
  accuracy_pct numeric(5,2) not null default 0,
  best_accuracy_pct numeric(5,2) not null default 0,
  attempts_count integer not null default 1,
  updated_at timestamptz not null default now(),
  unique (user_id, lesson_id, mode)
);

create index if not exists part_progress_user_idx on public.part_progress (user_id);

alter table public.part_progress enable row level security;

create policy "part_progress_own_select" on public.part_progress
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "part_progress_own_insert" on public.part_progress
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "part_progress_own_update" on public.part_progress
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create table if not exists public.mistake_cards (
  id bigint generated always as identity primary key,
  user_id text not null default auth.uid(),
  lesson_id text not null,
  mode text not null check (mode in ('dictation', 'spelling', 'answer_only', 'distractor')),
  item_key text not null,
  expected_answer text not null,
  last_user_input text not null,
  mistake_type text not null check (mistake_type in ('spelling', 'number', 'grammar', 'distractor', 'word_limit')),
  wrong_count integer not null default 1,
  resolved boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (user_id, lesson_id, mode, item_key)
);

create index if not exists mistake_cards_user_resolved_idx
  on public.mistake_cards (user_id, resolved);

alter table public.mistake_cards enable row level security;

create policy "mistake_cards_own_select" on public.mistake_cards
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "mistake_cards_own_insert" on public.mistake_cards
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "mistake_cards_own_update" on public.mistake_cards
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create table if not exists public.daily_stats (
  user_id text not null default auth.uid(),
  stat_date date not null,
  minutes_practiced integer not null default 0,
  items_solved integer not null default 0,
  accuracy_sum numeric(8,2) not null default 0,
  accuracy_count integer not null default 0,
  primary key (user_id, stat_date)
);

alter table public.daily_stats enable row level security;

create policy "daily_stats_own_select" on public.daily_stats
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "daily_stats_own_insert" on public.daily_stats
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "daily_stats_own_update" on public.daily_stats
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
