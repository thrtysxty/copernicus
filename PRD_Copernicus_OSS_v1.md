# Copernicus OSS v1.0 — Truth-First Product Requirements Document (PRD)

**Status:** Truth-First Reset (Supersedes unverified "COMPLETE" claims in `ROADMAP.md`)  
**Org & Role:** `thrtysxty` Open-Source Flagship (`copernicus/`) — the verifiable, BYO-model agentic governance harness that **Atlas** (ByteReactr commercial Swift/macOS IDE) builds upon.  
**Governing Standards:** `Contract.md` (Evidence over summaries), `code.md` (Story atomicity, contract-first, gate-before-wire, test integrity), and `design.md` (Layer separation, progressive disclosure).

---

## 1. Core Intent & Problem Statement

Mainstream "vibe-coding" generators produce opaque, untrustable code because they optimize for **appearing** to finish rather than **proving** correctness. Copernicus exists as an open-source, full-stack **agentic governance harness** that gives both non-technical builders and compliance-minded engineers a trustworthy path from idea to verified software:

1. **Idea-to-Stack Kanban Chat:** A non-technical user with a great idea chats directly inside the **Kanban view** to explore tradeoffs, choose the right tech stack, and automatically generate atomic, contract-first **story cards**.
2. **Visual Canvas Loop Automation:** Users wire those Kanban cards into custom **automated execution loops on a visual canvas** (`Plan -> Delegate -> Build -> Verify -> Review`), visually inspecting every handoff and gate.
3. **Zero Vendor Lock-In (BYO Small, Focused, Dynamic Inference):** Route any local or cloud model (`ccb-route :9001`, Apple Silicon MLX, Ollama, `aibox` local GPU, or frontier fallback) dynamically per canvas node or role—never locked to one provider.
4. **Evidence-Gated Core Loop:** An agent cannot move a Kanban card to `DONE` without observable, un-skipped compiler, test, and runtime proof.
5. **Full Transparency, Memory & Auditability:** Every Hub token mint, scope check, `PreToolUse`/`PostToolUse` trim diff (`ccb-route :9001` `GovernanceEvent`), and episodic/project memory trace is logged in an immutable attribution ledger.
6. **Working OSS Experiment (Zero Slop):** Copernicus must run untouched end-to-end (`make dev`, `make tsc`, `make test`, Kanban chat -> cards -> Visual Canvas loop generating and verifying real code) before public OSS release or Atlas porting.

---

## 2. Truth-First Baseline Audit (No Trusting Old Statuses)

All `ROADMAP.md` "COMPLETE" badges are treated as **unverified** until proven on `main`:
* **TypeScript (`npx tsc --noEmit`):** Currently fails with 2 `TS6133` unused-import errors (`electron/fs-manager.test.ts`, `electron/memory/memoryService.test.ts`).
* **Python Backend (`backend/venv`):** `backend/venv` is missing; `pytest` must be bootstrapped and run cleanly against `backend/tests/` with zero skipped/faked tests.
* **Vitest & Coverage (`IDE-03` / `story_706`):** Fix vitest v8 HTML coverage generation, resolve the 2 DB errors, and eliminate or fix any skipped integration tests—never weaken assertions (`code.md` Test Integrity).
* **Dirty Working Tree (`IDE-05`):** Clean up tracked/dirty `copernicus/coverage/.tmp/*` and `.claude/project-context.md` noise and keep `.gitignore` clean.

---

## 3. Custom Workstation UI & Splash Screen Rewrite

Copernicus must **never** ship a generic default UI, nested 1px box grids, or hardcoded mock data.

### 3.1 Intentional Workstation Design (4 Core Workflows)
| Workflow | Layout & Purpose | Core Controls |
| :--- | :--- | :--- |
| **1. Kanban & Stack Chat** | Kanban board + integrated **Idea & Tech-Stack Chat** drawer | Chat to evaluate tech stack options, lock architecture decisions, and generate atomic story cards with explicit acceptance criteria. |
| **2. Visual Loop Canvas** | Node-based **Visual Workflow Canvas** + live run inspector | Drag/connect Kanban cards into automated loops (`Plan -> Build -> Test -> Review`), assign BYO models per node, and watch live diff/gate results. |
| **3. Memory & Telemetry** | Episodic trace explorer + `ccb-route` (:9001) `GovernanceEvent` stream | Inspect active persona graph walks, raw-vs-trimmed token savings, and importance × recency project memory hits. |
| **4. Hub Governance & Models** | Role contracts, token scope ledger & BYO model router (`:9001`) | Configure local MLX / Ollama / `aibox` / cloud routes, token scope boundaries, and audit every mint/revocation. |

### 3.2 Splash Screen Rewrite (`SplashScreen.tsx`)
* **Remove Wonky Baked Bitmap:** Delete the `1.6 MB` AI-generated `splash.png` (which contains a cropped Gemini sparkle watermark, hardcoded `v1.0.0` bitmap text, and `sepia/hue-rotate` CSS filters).
* **Crisp Vector/Canvas Boot Sequence:** Render a sharp, deterministic vector/ASCII Copernicus portrait on `#050505` with clean phosphor telemetry (`--phosphor`), live backend/Hub readiness checks, and zero `object-cover` cropping or fake status timers.

### 3.3 Settings vs. In-View Controls Audit
* **App Settings (`Preferences`):** `ccb-route` endpoint (`:9001`), model provider keys (`~/.secrets` / env), default worktree directory, Hub constitutional safety rules, and telemetry retention.
* **In-View Controls:** Kanban Tech-Stack Chat, story card editor, Visual Canvas loop nodes/connections, per-node model override, `Run Loop` / `Abort`, live diff & test log inspector, and memory search/pinning.

---

## 4. Phased Execution Plan (Leveraging Obsidian Vault Patterns)

1. **Phase 1 — Clean Baseline & Repo Hygiene (`IDE-07`, `IDE-05`, `IDE-03`):**
   * Clean dirty `coverage/.tmp/*` files, bootstrap `backend/venv`, fix the 2 `tsc` errors, fix vitest v8 coverage & 2 DB errors, and audit/un-skip all tests so `make tsc`, `pytest`, and `vitest` pass honestly.
2. **Phase 2 — Verified Core Loop (`IDE-04`):**
   * Wire and verify the flagship **Core Loop E2E test (`Plan -> Delegate -> Verify/Review`)** executing in an isolated worktree, generating real code, running real tests, and blocking card closure if any gate fails.
3. **Phase 3 — Kanban Stack Chat, Visual Loop Canvas, Telemetry & UI/Splash Rewrite (`IDE-08`):**
   * Replace `splash.png` and rewrite the UI around the 4 clean workstation workflows (Kanban + Tech-Stack Chat driving card creation, Visual Canvas loop builder automating those cards, Memory & Telemetry subscribing to `ccb-route :9001` `GovernanceEvent` stream, and Hub Governance & BYO Models).
4. **Phase 4 — OSS Release Audit & Vault Distillation:**
   * Complete `OSS_RELEASE_AUDIT.md` (zero hardcoded endpoints, clean `make setup && make dev && make test` on a fresh clone, updated `README.md` / `USER_GUIDE.md`), and distill all verified memory/loop/harness/governance findings into the Obsidian Vault as final internal engineering notes before porting proven patterns to **Atlas** (`IDE-01`, `IDE-06`, `IDE-09`).
