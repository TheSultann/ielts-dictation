# Спецификация авторизации, хранения прогресса и статистики (`auth-and-stats`)

Документ задаёт гибридную модель работы (`Guest-First + Cloud Sync`) в первой версии (v1) для `src/engine/storage/` и `amplify/`.

---

## 1. Принцип работы для пользователя

1. **Без барьера на входе:** гость сразу открывает любой урок Part 1–4 и начинает тренировку. Прогресс, дневной стрик и ошибки сохраняются локально в браузере (`IndexedDB` + `localStorage`).
2. **Вход и личный кабинет (обязательно в v1):**
   - Поддерживается вход через Email / пароль и Google (через управляемый **Better Auth** в `amplify/auth/`).
   - При первом входе/регистрации локальный прогресс гостя из `IndexedDB` **автоматически объединяется** с аккаунтом в облаке (без потери уже пройденных уроков).
3. **Экономия бесплатного лимита (`1 GB` Postgres, `100 BCU-Hr`, засыпание за 5 мин):**
   - Чтение уроков, работа плеера и проверка каждого слова **не обращаются к базе данных** (0 запросов).
   - Обращения к API Amplify происходят только при:
     - Входе / выходе пользователя;
     - Открытии личного кабинета / загрузки истории прогресса при старте сессии;
     - Завершении урока или обновлении дневника ошибок (1 пакетный запрос в фоне, без блокировки экрана, если база просыпается после 5-минутной паузы).

---

## 2. Таблицы PostgreSQL (`amplify/data/`, с жёстким RLS `auth.uid() = user_id`)

1. **`user_profiles`**
   - `user_id` (PK, UUID пользователя из Better Auth)
   - `display_name`, `target_band` (например, `7.5`), `strict_spelling` (флаг строгого BrE/AmE), `skip_instructions` (флаг пропуска вводных фраз)
   - `current_streak`, `longest_streak`, `last_active_date`
2. **`part_progress`**
   - `id`, `user_id`, `lesson_id` (`cam19-t1-p1`), `mode` (`dictation` | `spelling` | `answer_only` | `distractor`)
   - `completed_items`, `total_items`, `accuracy_pct`, `best_accuracy_pct`, `attempts_count`, `updated_at`
   - Уникальный индекс `(user_id, lesson_id, mode)` для быстрой перезаписи (`upsert`) без дублей.
3. **`mistake_cards`**
   - `id`, `user_id`, `lesson_id`, `mode`, `item_key` (индекс сегмента / ID спеллинга / номер вопроса)
   - `expected_answer`, `last_user_input`, `mistake_type` (`spelling` | `number` | `grammar` | `distractor` | `word_limit`)
   - `wrong_count`, `resolved` (boolean — снимается, когда ученик верно прошёл карточку в Дневнике ошибок), `updated_at`
4. **`daily_stats`**
   - `user_id`, `stat_date` (DATE), `minutes_practiced`, `items_solved`, `accuracy_sum`, `accuracy_count`
   - Уникальный индекс `(user_id, stat_date)` — даёт график активности и динамику точности в личном кабинете за 1 лёгкий запрос.
