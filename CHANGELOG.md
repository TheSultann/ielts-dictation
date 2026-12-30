# Журнал изменений и статус (`CHANGELOG.md`)

Краткая история проекта и текущая точка, чтобы быстро восстанавливать контекст в новых сессиях (держим компактно `< 120` строк).

---

## Прошлые этапы (сжато, 2026-12-23 – 2026-12-25)
- **Инфраструктура (`INFRASTRUCTURE.md`):** AWS Amplify Gen 3 (`Basic` `$0/мес`, аккаунт `Sultan`, `Free Plan` и `$100` кредитов до `24.06.2027`), публичный датасет Hugging Face `S7ltan/ielts-audio`, GitHub `TheSultann/ielts-dictation` с автодеплоем (`https://ielts-dictation.amplify.app`).
- **Архитектура и контракты (`ARCHITECTURE.md`, `docs/PRD.md`, `docs/specs/`):** Next.js 16 `output: 'export'`, PostgreSQL миграция [20261225235800_init.sql](./migrations/20261225235800_init.sql) с RLS, JSON-схемы [lesson.schema.json](./contracts/lesson.schema.json) и [catalog.schema.json](./contracts/catalog.schema.json).
- **Чистые движки (`src/engine/`, 39 тестов) и UI-примитивы (`src/components/ui/`):** движки `grader/`, `audio/` (iOS Safari safe) и `storage/` (гостевой `IndexedDB`/`localStorage` + облачная синхронизация), плюс компоненты `shadcn/ui` (Tailwind v4).
- **Офлайн-конвейер (`pipeline/`, 19 тестов + `ruff`):** модули `audio/` (`FFmpeg` `.m4a` `96 kbps` + `16k WAV` + `peaks[]`), `align/` (`faster-whisper` + `Qwen3-ForcedAligner-0.6B`), `extract/` и `export/`.

---

## [Текущий этап] — Контент Test 1 и первая версия UI (готовится к полировке фронта)

### Сделано (2026-12-26 – 2026-12-27)
- **Первый реальный тест `IELTS Practice Test 1` (запушен в Git `07924ff` и Hugging Face `494ceb1`):**
  - Исходное 30-минутное аудио нарезано на 4 `.m4a` (`test1-part1.m4a`..`part4.m4a`) и загружено в `S7ltan/ielts-audio/ielts/practice/`.
  - Подготовлен Colab GPU-пайплайн ([align_ielts_lesson.ipynb](./pipeline/colab/align_ielts_lesson.ipynb), [run_alignment.py](./pipeline/colab/run_alignment.py) с обходом PyAV и подгрузкой CUDA 12 / `ForcedAlignResult.items`).
  - Собраны и провалидированы [catalog.json](./public/data/catalog.json) и [practice-t1](./public/data/lessons/practice-t1) (`327` фраз диктанта, `40` ответов, `25` spelling/чисел/индексов, `6` ловушек).
- **Первая версия фронтенда Next.js (локально, пока НЕ закоммичена в Git):**
  - По референсу Google Stitch (`IELTS Dictation Focus Web App`) собраны 14 статических страниц в [src/app/](./src/app) (`/`, `/books`, `/spelling`, `/numbers`, `/answer-only`, `/distractors`, `/progress`, `/mistakes`, `/practice/practice-t1-p1..p4`).
  - Реализованы компоненты в [src/components/](./src/components): оболочка (`AppShell`, `TopBar`, `SettingsDialog`), изолированный плеер (`AudioPlayerBar`, `WaveformScrubber`, `useAudioController`), 5 рабочих экранов тренажёров, дашборд прогресса/ошибок и `StorageProvider`.
  - В [next.config.ts](./next.config.ts) добавлен `devIndicators: false`; пройдены `typecheck`, `lint`, `vitest` (`60/60` в 6 файлах) и `next build` (`14/14` HTML-страниц в `out/`).

### Следующие шаги
1. Привести в порядок UI/UX фронтенда по замечаниям пользователя (проверка на локальной чистовой сборке `out/`).
2. Проверить и при необходимости доразметить ловушки (`distractors`) в Part 2 / Part 4 и мелкие опечатки расшифровки.
3. После приёмки фронтенда — закоммитить/запушить в `origin/main` и проверить перемотку `.m4a` на iPhone Safari на живом `https://ielts-dictation.amplify.app`.
