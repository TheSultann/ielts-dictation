# Project Map & Engineering Rules (`AGENTS.md`)

Read `docs/PRD.md`, `CHANGELOG.md`, `ARCHITECTURE.md`, and `INFRASTRUCTURE.md` at the start of a new session before making product, architectural, or deployment changes.

## Directory Boundaries
- `amplify.jsonc` & `migrations/` — AWS Amplify Gen 3 configuration (Better Auth, static `out/` deploy settings) and PostgreSQL 17 SQL migrations with RLS policies (`migrations/20261225235800_init.sql`, using Amplify's required `<14-digit-timestamp>_<name>.sql` naming). Accessed from static `src/` via `@aws-amplifygen3/backend-client-js`.
- `amplify/` — Optional directory for custom AWS Amplify serverless functions/extensions if needed beyond managed Auth and PostgREST.
- `src/engine/` — Pure TypeScript domain logic (`audio/`, `grader/`, `storage/`). **Must have zero React/DOM-framework imports** so it stays independently testable.
- `src/components/` — React UI grouped by feature (`player/`, `dictation/`, `navigation/`, `ui/`). Keep player state isolated from typing input state.
- `src/lib/` — Environment configuration (`AUDIO_BASE_URL`), shared TypeScript types matching `contracts/`, and static JSON loaders.
- `public/data/` — Static `catalog.json` and versioned lesson JSONs (`lessons/<test-id>/<lesson-id>.json`) served statically by Next.js `output: 'export'`.
- `pipeline/` — Offline Python audio/transcript processing (`src/`, `scripts/`, `inputs/`, and GPU Colab notebook `colab/align_ielts_lesson.ipynb`). Never import or bundle from `src/`.
- `data/raw/`, `data/work/`, `data/staged/` — Local media staging only (gitignored; audio files live in `S7ltan/ielts-audio` or Cloudflare R2, never Git).
- `contracts/` — Canonical JSON schema shared between `pipeline/` and `src/`.
- `docs/adr/` & `docs/specs/` — Architecture Decision Records and feature specs.

## Hard Constraints
1. **Static Export Only (`output: 'export'`)**: No runtime SSR or per-request Postgres queries on AWS Amplify Basic (`5 vCPU-hrs/mo` shared build+compute cap).
2. **Audio Format & Base URL**: Standardize web audio on `AAC-LC .m4a` (`80-96 kbps`, `-movflags +faststart`) referenced solely via `AUDIO_BASE_URL`.
3. **Commercial-Safe Models Only**: Never use `CrisperWhisper` weights (non-commercial license). Use `faster-whisper` (MIT) + `Qwen3-ForcedAligner-0.6B` (Apache 2.0) on `<= 240s` Silero VAD chunks at `16 kHz`.
4. **IELTS Grading Rules**: Expand key brackets (`detail(s)`) offline into `acceptedAnswers[]`, but reject user input containing brackets at runtime.
5. **Amplify Config Safety**: Keep `amplify.jsonc` free of trailing commas (`aws amplifygen3 local run` rejects them).
6. **UI Primitives (`shadcn/ui`)**: Always use `src/components/ui/*` (`Select`, `Button`, `Dialog`, `Tabs`, `Badge`, `Progress`, `Input`) instead of raw native browser `<select>` or ad-hoc modals.

## Quality & Workflow Gates
**Engineering Bar (Production-Grade, Not an MVP):** Treat every task as a long-lived production system, never a throwaway prototype. Approach every layer (architecture, backend/SQL, domain engines, pipeline, UI/UX, edge cases, error handling, and tests) with principal full-stack engineering discipline: clean boundaries, zero duplicated logic, zero hacks/shortcuts, deterministic tests, and frugal token/time usage.
1. **No Secrets or Media in Git**: Never commit `.env` secrets or `.m4a`/`.mp3`/`.wav` files; keep all media references relative to `AUDIO_BASE_URL`.
2. **Contract First**: Any change to lesson or catalog JSON structure must update `contracts/*.schema.json`, `src/lib/types.ts`, and `pipeline/` validation together.
3. **Smart Test & Check Scope (Save Time & Tokens)**:
   - **During incremental edits:** run **only the affected test file(s)** (`npx vitest run src/tests/<file>.test.ts` or `pytest tests/<test_file>.py`) and targeted lint/typecheck. Do **not** re-run the entire test suite or full `next build` on every small edit.
   - **At milestone completion / before `git push`:** run the **full** suite (`typecheck`, `lint`, `vitest run`, `next build` for web; `ruff check .` and `pytest` for pipeline).
4. **Frugal Context Reading**: Locate target symbols first and read only relevant line ranges instead of dumping whole large files or unaffected modules.
5. **Keep `CHANGELOG.md` Compact & Current**: Record completed milestones and next steps in `CHANGELOG.md` at the end of each stage. To save tokens, keep `CHANGELOG.md` under ~120 lines: detail only the current/last stage, and compress older stages into 1–2 summary lines (or move them to `docs/changelog-archive.md`).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
