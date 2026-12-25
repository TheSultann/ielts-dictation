# ielts-dictation

Бесплатный тренажёр **IELTS Listening** (пофразовый диктант, реальные `Spelling & Numbers` из Part 1, режим «Только ответ» и разбор ловушек) с фокусом на SEO и работу без обязательной регистрации.

## Документация проекта
- [ARCHITECTURE.md](./ARCHITECTURE.md) — архитектура сайта, аудио-конвейер (`FFmpeg` + `faster-whisper` + `Qwen3-ForcedAligner`), правила проверки IELTS и план запуска.
- [INFRASTRUCTURE.md](./INFRASTRUCTURE.md) — облака, лимиты `$0/мес` (AWS Amplify Gen 3, Hugging Face `S7ltan/ielts-audio`, GitHub) и календарь продления.

## Структура папок

```text
ielts-dictation/
├── amplify.jsonc          # Конфигурация AWS Amplify Gen 3 (вход, статика out/, окружения)
├── migrations/            # SQL-миграции PostgreSQL 17 и RLS-политики (таблицы статистики)
├── amplify/               # Дополнительные функции/расширения Amplify (при необходимости)
├── docs/                  # Заметки по решениям (adr/) и ТЗ по режимам (specs/)
├── contracts/             # Общие JSON-схемы между Python-конвейером и сайтом
├── pipeline/              # Офлайн-подготовка аудио и JSON-уроков (Python)
│   ├── src/
│   │   ├── audio/         # FFmpeg: .m4a (faststart), 16kHz WAV, peaks[]
│   │   ├── align/         # Silero VAD, faster-whisper, Qwen3-ForcedAligner, QA
│   │   ├── extract/       # Извлечение spelling/numbers, answer-only, distractors
│   │   └── export/        # Сборка JSON-урока и выгрузка аудио на HF / R2
│   ├── scripts/           # CLI-скрипты запуска обработки
│   └── tests/             # Тесты нарезки, чистки чисел/скобок и QA
├── data/                  # Локальные аудио и черновики (в .gitignore, в Git не идут)
│   ├── raw/               # Исходные записи и транскрипты
│   ├── work/              # Временные 16kHz WAV и чанки <= 4 мин
│   └── staged/            # Готовые .m4a и JSON перед проверкой и публикацией
├── public/
│   └── data/ielts/        # Финальные статические JSON-файлы уроков для сайта
└── src/                   # Веб-приложение Next.js (output: 'export')
    ├── app/               # Страницы и маршруты App Router
    ├── components/        # UI-компоненты (player/, dictation/, navigation/, ui/)
    ├── engine/            # Чистая логика без React (audio/, grader/, storage/)
    ├── lib/               # Конфиг AUDIO_BASE_URL, типы, загрузчик JSON
    └── tests/             # Unit-тесты движка проверки и плеера
```
