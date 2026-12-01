# Copernicus IDE — Codebase Breakdown & Review

**Date:** 2026-11-30
**Scope:** Full-stack breakdown and code/project review of `/Users/dadmin/Projects/copernicus`

---

## 1. What Copernicus Is

An **agentic development environment** where LLM agents work as peers on your engineering team.

- **Not** a chat wrapper. **Not** a code-completion plugin.
- A **full IDE** with Monaco editor, integrated terminal, Kanban project management, semantic codebase search, financial telemetry, and workflow automation.

> "You write stories. Agents implement them. Copernicus tracks cost, quality, and velocity."

Built with AI: Claude (architecture, orchestration, code review), Gemini (planning, architecture, orchestration), Jules (implementation across 30+ merged PRs), Devstral Small (code review).

---

## 2. Architecture — Layered Breakdown

### 2.1 Electron Main (`copernicus/electron/`)
- `agents/` — PTY session management
- `db/` — `StateLedger` (model_calls, stories, project_memory, …) + migrations/queries
- `ipc/` — 13+ modular handler files (app, auth, browser, capex, chat, daemon, db-mcp, debug, deps, diag, extension, file, genesis, git, hub, intel, jules, kb, llm, local-model, log, lsp, memory, mlx, model, notebooklm, openrouter, provider, project, replay, retro, search, security, stitch, story, telemetry-skills, terminal, test, wizard, workflow, worktree)
- `lsp/` — LSP manager (JSON-RPC 2.0, symbol caching, diagnostics)
- `models/` — `ModelRegistry` (7 providers, cost tables, Ollama discovery)
- `security/` — SecurityManager, PatternDetector, GitGuard, SandboxManager, PTY auditor, SecurityScorer, env-sanitizer
- `workflow/` — WorkflowEngine, SnapshotManager, 5 node types, templates
- `codebase-indexer.ts` — sqlite-vec, 768-dim embeddings, LSP-symbol chunking
- `config.ts` — centralized service config with env overrides
- Plus: genesis, github, intelligence, jules, kb, llm, local-model, memory, mlx, retro, skills, socket-manager, splash-preload, stories, telemetry, test-runner, touch-bar, utils, worktree, devtime-manager, extensions, backend-manager, browser-session, auth-manager

### 2.2 Renderer (`copernicus/src/renderer/`)
- Components: browser, capex, chat, command, common, database, debug, Editor, effects, extensions, FileTree, genesis, git, github, hub, intelligence, kanban, kb, layout, memory, orchestrator, output, planning, project, providers, review, runtime, search, security, settings, skills, source-control, telemetry, Terminal, testing, wizard, workflow + `CapexModal/Sidebar/Status`, `CommandDeck`, `ErrorBoundary`
- Store: zustand (`command`, `kanban`, `layout`, `orchestrator`, `queue`, `session`, `telemetry`, `worktree`, …)
- Hooks: `useIpcError`, `useIpcCache`, `useAppIpcListeners`, `useAppBoot`, `useMemoryRecall`, `useWizardFlow`, etc.
- Services: `llm.ts`, `doc-factory.ts`
- Templates: story/API/component templates (feature, bug, refactor, security, foundation, epic, regression, dependency-update, story-doc, api-doc)

### 2.3 Backend (Flask/Python — port 5001)
- `app.py` — app factory, CORS (`ALLOWED_ORIGINS`), rate limit, error handlers, blueprint registration
- `api/` — stories, agents, settings, health, llm, orchestration, docs, registry
- `routes/` — webhook (GitHub)
- `socket_manager.py`, `limiter.py`, `mcp/lsp_diagnostics_tool.py`, `middleware/auth.py`, `providers/*`, `utils/*`, `schemas/*`, `db` logic

### 2.4 Agentic Core (`src/agentic/`)
- `dispatch.py`, `telemetry.py`, `compaction.py`, tests

### 2.5 Cross-cutting systems
- Workflow engine, context manager (RAG, truncation, compaction), memory (episodic + project), CapEx/telemetry, Hub/governance, local-model inference (MLX/Ollama/aibox), security, extensions.

---

## 3. Backend API Surface (Flask)

Blueprints registered in `backend/app.py`:

| Blueprint | Prefix | Endpoints |
|---|---|---|
| health | `/api` | `GET /api/health/health` |
| stories | `/api/stories` | `GET /`, `POST /`, `GET /<id>`, `PUT /<id>`, `DELETE /<id>` |
| agents | `/api/agents` | `GET /context/status`, `POST /context/pin`, `POST /context/relevance`, `POST /research`, `POST /context/reset`, `POST /context/handoff` |
| settings | `/api/settings` | `GET /`, `PUT /` |
| llm | `/api/llm` | `POST /chat` |
| orchestration | `/api/orchestration` | `POST /confirm-model-switch`, `GET /pending-confirmations`, `POST /resolve-confirmation` |
| docs | `/api/docs` | `POST /generate`, `POST /visual-audit` |
| registry | `/api/registry` | `GET /models`, `GET /models/<id>`, `GET /personas`, `GET /personas/<alias>`, `POST /reload` |
| webhook | `/api/webhook` | `POST /github` |

**Notable drift:** `backend/tests/test_api.py:85` skips with:
> "routes /agents/status, /agents/dispatch, /agents/123/stop do not exist — tests a stale API design"

---

## 4. Key Systems Deep-Dive

### 4.1 Core Loop — Plan → Delegate → Review
- Architect writes acceptance criteria → implementer executes → reviewer verifies diff, runs tests/lint, approves/requests rework — all inside IDE.
- Dispatch: Claude in-process (streaming); CCR (Python/shell/multi-file) via isolated git worktrees; Jules async via GitHub, daemon polls, runs review vs. story ACs, auto-merges only on explicit APPROVE.

### 4.2 Workflow Engine
- Visual SVG canvas; node types: `agent`, `tool`, `decision`, `trigger`, `flow`.
- Context vars: `{{__storyId}}`, `{{__storyTitle}}`, `{{__lastExitCode}}`, `{{__lastOutput}}` (+ custom).
- **Time-travel orchestration**: `SnapshotManager` captures git SHA + workflow state after each node; rewind any completed node resets downstream.

### 4.3 Agent Review Panel
- Monaco diff editor (side-by-side/unified; out-of-scope changes flagged).
- Inline `tsc` streaming (`npx tsc --noEmit`) pass/fail inline.
- One-click: Approve & Close, Request Rework, View PR.

### 4.4 Ghost Implementation
- Proposed changes as low-opacity Monaco decorations before landing on disk; accept/reject blocks or all.

### 4.5 Context Manager / Memory / CapEx
- Context: RAG injection, budget-aware truncation, hybrid retrieval (semantic + LSP), compaction hierarchy, sessions, relevance, pinning, handoff, reset.
- Memory: episodic (`episodes`) + project memory (importance-weighted, recency-decayed; importance-9 persists indefinitely; retrieval injects as system context at session start).
- CapEx: `model_calls` SQLite; 5 tabs (Financial, Quality, LLM, Velocity, Heatmap); status bar live telemetry/session timer/total CapEx.

### 4.6 Security
- Layers: Electron sandbox, env-sanitizer, path guard, HMAC verify, replay cache, rate limit, SQL safety, validation, pattern detection, GitGuard, SandboxManager, PTY auditor, SecurityScorer.
- Backend: CORS via `ALLOWED_ORIGINS` (env-configurable; no wildcards in prod); keys via Electron `safeStorage`; Ollama reachability-as-auth; Docker Ollama `127.0.0.1` only; GitGuard pre-commit secrets scan.

### 4.7 Models / BYO
- 7 providers: Anthropic, OpenAI, Google, Ollama, DeepSeek, OpenRouter, local MLX.
- BYO small/focused/dynamic inference via `ccb-route :9001` (local MLX, Ollama, aibox, frontier fallback).
- Hot-swap mid-conversation with context handoff; vision routing via `supportsVision`.

---

## 5. Code Health & Truth Status

- **TypeScript:** `make tsc` gate — fixed all errors for OSS release (commit `21beee9`, "resolve all TypeScript errors"); OSS audit claims ✅ Proven (zero-error build).
- **Backend:** `backend/venv` missing at baseline; `pytest` must be bootstrapped; backend tests live in `backend/tests/` (19 files).
- **Vitest:** v8 HTML coverage generation failing; 2 DB errors; 3 integration tests skipped (needs better isolation); suite ~46 passing, 2 skipped.
- **Screenshots:** 43 tests passed — all ViewRouter views now have screenshots.
- **Dirty working tree:** modified `.claude/project-context.md` + `copernicus/coverage/.tmp/*.json` (PRD flagged cleanup).

---

## 6. Test Surface

- **Backend pytest:** `backend/tests/` — test_api, context_manager, cors, db, docs, errors, health, hmac_verify, llm_router, path_guard, providers, rate_limit, registry, replay_cache, security, sql_safety, validation, webhook (18 files).
- **Agentic:** `src/agentic/tests/` (compaction, …).
- **Frontend/electron:** vitest (`src/renderer`, `src/tests`, `electron/**/*.test.ts`), Playwright E2E (`copernicus/e2e/`).
- **Gates:** `make tsc`, `make lint`, `make test`, `make test-e2e`, `scripts/e2e-gate.mjs`, `scripts/ipc-lint.sh`, `scripts/story-validator.sh`.

---

## 7. Delivery / Release

- `Makefile`: setup, dev, dev-backend, dev-frontend, dev-ollama, tsc, lint, test, test-e2e, clean, reset.
- OSS release audit (`OSS_RELEASE_AUDIT.md`, `docs/audit/release_readiness_audit_20260518.md`): **CONDITIONALLY READY** — strong security/architecture; gaps in coverage, CI execution, code quality.
- CHANGELOG 0.1.0 (2026-05-18); ROADMAP Phase 6 shipped (Configurable Agent Hub), Phase 7 Delight & Depth; 670+ stories shipped.
- Build: Electron (`com.copernicus.ide`, COPERNICUS; mac dmg, win nsis, linux AppImage/deb) with extraResources (install-daemon, backend binary, knowledge).

---

## 8. Strengths

- Strong governance/audit story (Hub ledger, token scopes, Constitutional safety, attribution ledger, retro → memory).
- Truth-first discipline (PRD reset, claims-vs-proof, gates).
- BYO model flexibility + local inference + cost telemetry.
- Deep feature set (workflow time-travel, ghost implementation, context, memory, security, extensions, browser automation, terminal agent).

## 9. Weaknesses / Review Findings

- Stale-API drift (skipped tests referencing removed routes).
- Coverage gaps (frontend ~15-20%, backend ~35-40%; no CI test execution at baseline).
- Known hygiene issues (dirty tree, venv missing, vitest coverage failure, empty catch blocks / `as any` flagged in earlier audit).

## 10. Verdict

Sophisticated, governance-heavy agentic IDE with a credible Plan→Delegate→Review loop; strong security and truth-first posture; remaining work is mostly around proof/completeness (E2E core loop, coverage, CI) rather than core capability.

---

**Report written to:** `/Users/dadmin/Projects/copernicus/docs/codebase_breakdown_and_review.md`
