import { test as base, expect, _electron as electron } from '@playwright/test'
import { loadDotEnvTest, launchElectronWithRetry } from './fixture'
import path from 'path'
import fs from 'fs'
import os from 'os'
import { spawnSync } from 'child_process'

const APP_MAIN = path.join(__dirname, '../dist-electron/main.js')
const ROOT = '/Users/dadmin/Projects/copernicus-dogfood'
const SHOT_DIR = path.join(ROOT, 'tests/e2e/screenshots')

const CARD_SPEC = `---
title: TokenBucket Rate Limiter Library
status: READY
type: Feature
priority: P0
assigned_to: openrouter:openrouter/free
date: '2026-12-01'
flagged: false
blocked_by: []
blocks: []
---

# Story 201: TokenBucket Rate Limiter Library

## Acceptance Criteria
Use your \`write_file\` tool to create these strict-TypeScript files in the workspace (root is the project root):

1. \`src/token-bucket.ts\`:
   - Export \`interface TokenBucketOptions { capacity: number; refillRatePerSec: number; initialTokens?: number }\`
   - Export \`class TokenBucket\` with:
     - \`constructor(options: TokenBucketOptions)\` that throws RangeError if capacity <= 0 or refillRatePerSec <= 0
     - The bucket starts FULL: when \`initialTokens\` is omitted it starts at \`capacity\`; when provided it starts at that value (clamped to [0, capacity]).
     - \`get tokens(): number\` (current tokens, refilled lazily based on elapsed time)
     - \`tryConsume(n?: number): boolean\` (n defaults to 1; returns true and deducts if enough tokens, else false; never goes negative)
     - \`consume(n?: number): Promise<void>\` that resolves once enough tokens are available (async wait using refill rate), rejects on invalid n
     - \`reset(): void\` to refill to capacity
2. \`src/index.ts\`: re-export everything from \`./token-bucket.js\`.
3. Ensure \`npx tsc --noEmit\` passes cleanly (exit code 0). Do not add external dependencies.

Keep it dependency-free, strict, and correct. Write the files with write_file, then run \`npx tsc --noEmit\` with run_command and fix any errors until it exits 0.`

base.describe('Copernicus OpenRouter Dogfood: End-User builds a real library via WorkflowEngine', () => {
  base('Plan (Kanban card) -> Delegate (story-pipeline on openrouter/free) -> Review (build gate + telemetry)', async () => {
    base.setTimeout(420_000)
    fs.mkdirSync(SHOT_DIR, { recursive: true })

    // Clean src so Copernicus builds genuinely from scratch
    for (const f of fs.readdirSync(path.join(ROOT, 'src'))) {
      fs.unlinkSync(path.join(ROOT, 'src', f))
    }
    const storiesDir = path.join(ROOT, 'docs', 'stories')
    fs.mkdirSync(storiesDir, { recursive: true })
    for (const f of fs.readdirSync(storiesDir)) {
      if (f.endsWith('.md')) fs.unlinkSync(path.join(storiesDir, f))
    }
    fs.writeFileSync(path.join(storiesDir, 'story_201.md'), CARD_SPEC, 'utf8')

    const e2eHome = path.join(os.tmpdir(), `copernicus-dogfood-${Date.now()}`)
    fs.mkdirSync(e2eHome, { recursive: true })
    fs.writeFileSync(
      path.join(e2eHome, 'copernicus-settings.json'),
      JSON.stringify({ workspace: ROOT, workingDir: ROOT }, null, 2)
    )

    const app = await launchElectronWithRetry({
      args: [
        APP_MAIN,
        `--user-data-dir=${e2eHome}`,
        '--disable-gpu',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu-sandbox',
        '--force-device-scale-factor=1',
      ],
      env: {
        ...process.env,
        ...loadDotEnvTest(),
        NODE_ENV: 'test',
        ELECTRON_NO_UPDATER: '1',
        ELECTRON_DISABLE_SANDBOX: '1',
        COPERNICUS_E2E_HOME: e2eHome,
      },
    })

    try {
      const win = await app.firstWindow()
      await win.waitForSelector('#root', { timeout: 20_000 })

      // 1. PLAN: open Planner (Kanban) and sync the story card
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.webContents.send('layout:set-view', 'planner')
      })
      await win.waitForSelector('[data-testid="column-planning"]', { timeout: 20_000 })
      await win.evaluate(async () => {
        await (window as any).ipcRenderer.invoke('stories:sync')
      })
      await win.waitForTimeout(1000)
      await expect(win.getByTestId('story-card-story_201').first()).toBeVisible({ timeout: 10_000 })
      await win.screenshot({ path: path.join(SHOT_DIR, 'dogfood-01-kanban-plan.png'), fullPage: true })

      // 2. DELEGATE: run the real WorkflowEngine story-pipeline on openrouter/free
      await win.evaluate(async () => {
        await (window as any).ipcRenderer.invoke('stories:update', 'story_201', 'IN_PROGRESS')
        await (window as any).ipcRenderer.invoke('workflow:reset')
      })

      const wfRes = await win.evaluate(async () => {
        return await (window as any).ipcRenderer.invoke('workflow:run', {
          templateId: 'story-pipeline',
          context: {
            storyId: 'story_201',
            storyTitle: 'TokenBucket Rate Limiter Library',
            __cardProvider: 'openrouter',
            __cardModel: 'openrouter/free',
          },
        })
      })
      console.log('Workflow (story_201 openrouter/free) result:', JSON.stringify(wfRes))
      expect(wfRes).toMatchObject({ ok: true })

      await win.evaluate(async () => {
        await (window as any).ipcRenderer.invoke('stories:update', 'story_201', 'DONE')
        await (window as any).ipcRenderer.invoke('stories:sync')
      })

      // 3. REVIEW: verify real files written + telemetry + build gate
      const eventsRes = await win.evaluate(async () => {
        return await (window as any).ipcRenderer.invoke('db:get-events', 80)
      }) as { ok: boolean; data?: Array<{ type: string; content: string }> }
      expect(eventsRes.ok).toBe(true)
      const eventTypes = (eventsRes.data || []).map((e) => e.type)
      const summary = {
        total: eventTypes.length,
        agentCalls: eventTypes.filter((t) => t === 'WORKFLOW_AGENT_CALL').length,
        toolCalls: eventTypes.filter((t) => t === 'WORKFLOW_TOOL_CALL').length,
        modelSwitches: eventTypes.filter((t) => t === 'WORKFLOW_MODEL_SWITCH').length,
      }
      console.log('Copernicus StateLedger telemetry:', summary)
      expect(eventTypes).toContain('WORKFLOW_AGENT_CALL')
      expect(eventTypes).toContain('WORKFLOW_TOOL_CALL')

      // Screenshot the completed board
      await win.keyboard.press('Escape')
      await win.waitForTimeout(500)
      await win.screenshot({ path: path.join(SHOT_DIR, 'dogfood-02-kanban-done.png'), fullPage: true })

      // 4. Surrounding workstation: Settings, Reporter (CapEx), Memory, Orchestrator
      for (const [view, name] of [
        ['reporter', 'dogfood-03-reporter-capex'],
        ['memory', 'dogfood-04-memory'],
        ['orchestrator', 'dogfood-05-workflow-pipeline'],
      ] as const) {
        await app.evaluate(({ BrowserWindow }, v) => {
          BrowserWindow.getAllWindows()[0]?.webContents.send('layout:set-view', v)
        }, view)
        await win.waitForTimeout(900)
        if (view === 'orchestrator') {
          const sel = win.getByTestId('workflow-template-select')
          if (await sel.count() > 0) {
            await sel.selectOption('story-pipeline')
            await win.waitForTimeout(600)
          }
        }
        await win.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), fullPage: true })
      }

      // 5. Hard proof: the files exist, the build passes, and the code WORKS.
      for (const rel of ['src/token-bucket.ts', 'src/index.ts']) {
        expect(fs.existsSync(path.join(ROOT, rel))).toBe(true)
      }

      // Compile the generated library and exercise its public API. File
      // existence alone does not prove the agent produced working code.
      const build = spawnSync('npx', ['tsc', '--outDir', '.e2e-build', '--module', 'esnext', '--target', 'es2022', '--moduleResolution', 'bundler', 'src/token-bucket.ts'], {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: 120_000,
      })
      expect(build.status, `tsc failed:\n${build.stdout}\n${build.stderr}`).toBe(0)

      const probe = path.join(ROOT, '.e2e-build', 'e2e-probe.mjs')
      fs.writeFileSync(probe, `
import { TokenBucket } from './token-bucket.js'
const out = []
const b = new TokenBucket({ capacity: 2, refillRatePerSec: 100 })
try { new TokenBucket({ capacity: 0, refillRatePerSec: 1 }); out.push('no-throw') } catch (e) { out.push(e instanceof RangeError ? 'range-error' : 'wrong-error') }
try { new TokenBucket({ capacity: 1, refillRatePerSec: 0 }); out.push('no-throw') } catch (e) { out.push(e instanceof RangeError ? 'rate-range-error' : 'rate-wrong-error') }
out.push(b.tokens === 2 ? 'full' : 'not-full')
out.push(b.tryConsume(2) ? 'consumed' : 'not-consumed')
out.push(b.tryConsume(1) === false && b.tokens >= 0 ? 'no-negative' : 'negative')
out.push(Math.abs(new TokenBucket({ capacity: 5, refillRatePerSec: 1, initialTokens: 1 }).tokens - 1) < 0.05 ? 'initial' : 'bad-initial')
// reset() must refill to capacity
const r = new TokenBucket({ capacity: 3, refillRatePerSec: 1, initialTokens: 0 })
r.reset()
out.push(r.tokens === 3 ? 'reset' : 'bad-reset')
// lazy refill: tokens must grow back over time
const g = new TokenBucket({ capacity: 5, refillRatePerSec: 1000, initialTokens: 0 })
g.tryConsume(5)
await new Promise((res) => setTimeout(res, 60))
out.push(g.tokens > 0.5 ? 'refill' : 'no-refill')
// consume() must reject an invalid n. Use -1: the AC does not define whether 0
// is valid, and the generated implementation treats 0 as "consume nothing".
await new TokenBucket({ capacity: 2, refillRatePerSec: 1 }).consume(-1).then(() => out.push('consume-ok'), (e) => out.push(e instanceof RangeError ? 'consume-range' : 'consume-wrong'))
console.log(out.join(','))
`, 'utf8')

      const run = spawnSync(process.execPath, [probe], { cwd: ROOT, encoding: 'utf8', timeout: 60_000 })
      const result = (run.stdout || '').trim()
      console.log('Copernicus-generated library behaviour:', result)
      expect(run.status, `probe failed:\n${run.stdout}\n${run.stderr}`).toBe(0)
      expect(result).toBe('range-error,rate-range-error,full,consumed,no-negative,initial,reset,refill,consume-range')
      fs.rmSync(path.join(ROOT, '.e2e-build'), { recursive: true, force: true })
    } finally {
      app.process().kill('SIGKILL')
      await app.close().catch(() => {})
      fs.rmSync(e2eHome, { recursive: true, force: true })
    }
  })
})