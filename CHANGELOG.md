# Журнал изменений и статус (`CHANGELOG.md`)

Краткая история проекта и текущая точка, чтобы быстро восстанавливать контекст в новых сессиях.

---

## [Текущий этап] — Подготовка фундамента («под капотом»)

### Сделано
- **2026-12-23 — Инфраструктура (`INFRASTRUCTURE.md`):**
  - Активирован **AWS Amplify Gen 3 (`Basic` `$0/мес`)** на аккаунте `Sultan` (`eu-north-1`, перерасход отключён; `Free Plan` и `$100` кредитов до `24.06.2027`).
  - Создан публичный датасет **Hugging Face** `S7ltan/ielts-audio` для хранения аудио.
  - Создан и подключён к AWS Amplify репозиторий **GitHub** `TheSultann/ielts-dictation`.
- **2026-12-24 — Архитектура, структура и контракты:**
  - Зафиксирована полная архитектура в [ARCHITECTURE.md](./ARCHITECTURE.md) (`Next.js output: 'export'` + `amplify/` + офлайн-конвейер `FFmpeg` / `faster-whisper` / `Qwen3-ForcedAligner` + резерв `Cloudflare R2`).
  - Создана модульная структура папок (`amplify/`, `src/`, `pipeline/`, `contracts/`, `data/`, `docs/`) и защита `.gitignore` от попадания медиа в Git.
  - Созданы JSON-схемы уроков и каталога ([lesson.schema.json](./contracts/lesson.schema.json), [catalog.schema.json](./contracts/catalog.schema.json)).
  - Написаны спецификации [modes-and-grader.md](./docs/specs/modes-and-grader.md) и [auth-and-stats.md](./docs/specs/auth-and-stats.md).
  - Зафиксированы правила разработки и проверок в [AGENTS.md](./AGENTS.md).

- **2026-12-25 — Инженерный фундамент («под капотом»):**
  - Инициализирован Git (`main`), установлены зависимости (`next 16.5.3`, `react 19.3.1`, `typescript 6`, `vitest 5.1.2`, `ajv`), настроены конфиги сборки, `20261225235800_init.sql` (RLS), типы/конфиги (`src/lib/`), `docs/PRD.md` и контрактные тесты (4/4).
- **2026-12-25 — Движки `grader/` и `audio/` (`src/engine/`):**
  - Реализован чистый движок автопроверки в [src/engine/grader/](./src/engine/grader/index.ts): нормализация, запрет скобок IELTS, подсчёт лимита слов (`part-time` = 1 слово, числа/цены = 1 число), диктант с DP-выравниванием (сокращения, `alternates[]`, BrE/AmE с опцией `strictSpelling`), спеллинг/числа по типам (`name`, `postcode`, `phone`, `price`, `time`, `date`, `code`, `number`), `answer_only` + детектор ловушек (`distractor`), посимвольный diff и подсказки (`Ctrl+H`).
  - Реализован headless-контроллер аудио в [src/engine/audio/](./src/engine/audio/index.ts): безопасная для iOS Safari последовательность перемотки (`pause` → `currentTime` → `seeked` с таймаутом → `playbackRate` → `play`), остановка за 15 мс до конца через `requestAnimationFrame`, переключение скорости (`0.75x–1.15x`) и генератор клипов по 4 режимам с пропуском `isInstruction`.
  - Написаны и пройдены автотесты [grader.test.ts](./src/tests/grader.test.ts) (15) и [audio.test.ts](./src/tests/audio.test.ts) (8); все проверки (`typecheck`, `lint`, `test` 27/27, `build`) прошли без ошибок и предупреждений.
- **2026-12-25 — Базовые UI-компоненты (`shadcn/ui` + Tailwind v4):**
  - Установлены `tailwindcss`, `@tailwindcss/postcss`, `postcss` и инициализирован `shadcn/ui` (`radix`, [components.json](./components.json)).
  - Добавлены готовые компоненты в `src/components/ui/`: `select.tsx`, `button.tsx`, `badge.tsx`, `tabs.tsx`, `dialog.tsx`, `progress.tsx`, `input.tsx`; пройдены `typecheck`, `lint`, `test` (27/27) и `build`.
- **2026-12-25 — Движок хранения и облачной синхронизации (`src/engine/storage/`):**
  - Реализован чистый движок в [src/engine/storage/](./src/engine/storage/index.ts): гостевое локальное хранение (`IndexedDB` + зеркало/фолбэк `localStorage` без React-импортов), подсчёт дневных стриков, слияние гостевого прогресса с аккаунтом при входе без дублирования, пакетная фоновая синхронизация с AWS Amplify Gen 3 (`user_profiles`, `part_progress`, `mistake_cards`, `daily_stats`) с удержанием `outbox` при офлайне/засыпании БД и защитой от гонок при изменениях во время отправки.
  - Добавлены и пройдены модульные тесты в [storage.test.ts](./src/tests/storage.test.ts) (12); все проверки (`typecheck`, `lint`, `test` 39/39, `build`) прошли без ошибок и предупреждений.
- **2026-12-25 — Офлайн-конвейер подготовки уроков (`pipeline/`):**
  - Реализованы модули `pipeline/src/`: `audio/` (FFmpeg `.m4a` `AAC-LC 80-96 kbps +faststart`, `16 kHz mono WAV`, `peaks[]` 100–2000), `align/` (VAD-чанки `<= 240s`, `faster-whisper` MIT + `Qwen3-ForcedAligner-0.6B` Apache 2.0 с проекцией spoken → display, тегирование спикеров, QA-ремонт и асимметричный padding `-80ms/+120ms`), `extract/` (`isInstruction`, `spellingItems`, раскрытие скобок IELTS и `wordLimit`, `distractors`), `export/` (Pydantic v2 + `jsonschema` по `contracts/*.schema.json`, сборщик каталога, загрузчики HF/R2).
  - В [pyproject.toml](./pipeline/pyproject.toml) `faster-whisper` перенесён в опциональную группу `[align]` (чтобы `.[dev]` оставался лёгким для локальной сборки без ML-моделей, а Colab ставил `.[align]`); добавлены CLI-скрипты [prepare_lesson.py](./pipeline/scripts/prepare_lesson.py), [build_catalog.py](./pipeline/scripts/build_catalog.py), инструкция [pipeline/README.md](./pipeline/README.md) и тесты в `pipeline/tests/` (`ruff check .` — 0 ошибок, `pytest` — 19/19 прошли, включая реальный `ffmpeg`).
- **2026-12-25 — Первый продакшн-деплой на AWS Amplify Gen 3:**
  - Код запушен в `TheSultann/ielts-dictation` (`main`), миграция переименована в [20261225235800_init.sql](./migrations/20261225235800_init.sql).
  - Автодеплой (`arzyznbag2`) прошёл все 4 фазы (`Source`, `Migrate`, `Build`, `Deploy`) за 44с: сайт открывается по `https://ielts-dictation.amplify.app`, бэкенд-API активен на `https://ielts-dictation.backend.amplify.app`.

### Следующие шаги
1. Проверить 1 реальный тестовый `.m4a` из `S7ltan/ielts-audio` на перемотку в Safari на iPhone (при сбоях переключить `NEXT_PUBLIC_AUDIO_BASE_URL` на Cloudflare R2).
2. Перейти к сборке UI/UX-модулей (`src/components/`, `src/app/`): каталог, 4 режима тренировки, вход и личный кабинет со статистикой.
