import { test as base, expect, _electron as electron } from '@playwright/test'
import { loadDotEnvTest, launchElectronWithRetry } from './fixture'
import path from 'path'
import fs from 'fs'
import os from 'os'
import { spawnSync } from 'child_process'

const APP_MAIN = path.join(__dirname, '../dist-electron/main.js')
const ROOT = '/Users/dadmin/Projects/copernicus-resale'
const SHOT_DIR = path.join(ROOT, 'tests/e2e/screenshots')

// Three-card dependency chain: core model -> platform adapters -> CLI + tests.
// Each card is a separate real WorkflowEngine run on openrouter/free and builds
// on the files the previous card wrote. This proves Copernicus decomposes a
// project across cards, not just a single-file toy.

const CARD_1 = `---
title: Core Fee & Profit Model
status: READY
type: Feature
priority: P0
assigned_to: openrouter:openrouter/free
date: '2026-12-01'
flagged: false
blocked_by: []
blocks: []
---

# Story 301: Core Fee & Profit Model

## Acceptance Criteria
Use your \`write_file\` tool to create \`src/model.ts\` (strict TypeScript, zero deps):
- Export \`interface SaleInputs { salePrice: number; costBasis: number; shippingCharged: number; shippingCost: number; } \`
- Export \`interface FeeBreakdown { platformFee: number; paymentFee: number; totalFees: number; netProceeds: number; profit: number; marginPct: number; } \`
- Export \`function computeProfit(inputs: SaleInputs, fees: FeeBreakdown): FeeBreakdown\` that fills netProceeds = salePrice + shippingCharged - totalFees - shippingCost, profit = netProceeds - costBasis, marginPct = profit / salePrice * 100 (0 if salePrice is 0), rounded to 2 decimals.
- Export \`function round2(n: number): number\`.
Then run \`npx tsc --noEmit\` with run_command and fix until exit 0.`

const CARD_2 = `---
title: Platform Fee Adapters (eBay + Etsy)
status: READY
type: Feature
priority: P0
assigned_to: openrouter:openrouter/free
date: '2026-12-01'
flagged: false
blocked_by: []
blocks: []
---

# Story 302: Platform Fee Adapters (eBay + Etsy)

## Acceptance Criteria
First \`read_file\` \`src/model.ts\`. Then \`write_file\` \`src/platforms.ts\` (strict, zero deps):
- Export \`type Platform = 'ebay' | 'etsy'\`
- Export \`interface PlatformFeeResult { platformFee: number; paymentFee: number; totalFees: number }\`
- Export \`function computePlatformFees(platform: Platform, salePrice: number): PlatformFeeResult\`:
  - ebay: finalValueFee = 13.6% of salePrice + $0.30 per order; paymentFee = 0.
  - etsy: transactionFee = 6.5% of salePrice; paymentFee = 3% of salePrice + $0.25; totalFees = sum.
  - Round each to 2 decimals using round2 from './model.js'.
Then run \`npx tsc --noEmit\` and fix until exit 0.`

const CARD_3 = `---
title: CLI + Node Tests
status: READY
type: Feature
priority: P0
assigned_to: openrouter:openrouter/free
date: '2026-12-01'
flagged: false
blocked_by: []
blocks: []
---

# Story 303: CLI + Node Tests

## Acceptance Criteria
First \`read_file\` \`src/model.ts\` and \`src/platforms.ts\`. Then:
1. \`write_file\` \`src/cli.ts\`: a tiny CLI that reads a JSON object from argv[2] like \`{"platform":"ebay","salePrice":50,"costBasis":20,"shippingCharged":5,"shippingCost":4}\`, computes platform fees then computeProfit, and prints the resulting FeeBreakdown as JSON. Export \`function main(argv: string[]): void\` AND call it at the bottom of the file (\`main(process.argv)\`) so the file runs as a program.
2. \`write_file\` \`test/model.test.ts\` using node:test + node:assert: at least 3 assertions covering computeProfit math, round2, and computePlatformFees for both ebay and etsy.
Then run \`npx tsc --noEmit\` and fix until exit 0, then run \`npx tsc\` (emit) and \`node --test dist/test/model.test.js\` and fix until the tests pass.`

base.describe('Copernicus OpenRouter Dogfood v2: 3-card resale profit analyzer', () => {
  base('Plan 3 cards -> Delegate each through story-pipeline on openrouter/free -> Review build+tests', async () => {
    base.setTimeout(600_000)
    fs.mkdirSync(SHOT_DIR, { recursive: true })

    // Clean src/test so Copernicus builds genuinely from scratch
    for (const d of ['src', 'test']) {
      const dir = path.join(ROOT, d)
      fs.mkdirSync(dir, { recursive: true })
      for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f))
    }
    const storiesDir = path.join(ROOT, 'docs', 'stories')
    fs.mkdirSync(storiesDir, { recursive: true })
    for (const f of fs.readdirSync(storiesDir)) {
      if (f.endsWith('.md')) fs.unlinkSync(path.join(storiesDir, f))
    }
    fs.writeFileSync(path.join(storiesDir, 'story_301.md'), CARD_1, 'utf8')
    fs.writeFileSync(path.join(storiesDir, 'story_302.md'), CARD_2, 'utf8')
    fs.writeFileSync(path.join(storiesDir, 'story_303.md'), CARD_3, 'utf8')

    const e2eHome = path.join(os.tmpdir(), `copernicus-resale-${Date.now()}`)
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

      // PLAN: open Kanban, sync all three cards
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.webContents.send('layout:set-view', 'planner')
      })
      await win.waitForSelector('[data-testid="column-planning"]', { timeout: 20_000 })
      await win.evaluate(async () => {
        await (window as any).ipcRenderer.invoke('stories:sync')
      })
      await win.waitForTimeout(1200)
      for (const sid of ['story_301', 'story_302', 'story_303']) {
        await expect(win.getByTestId(`story-card-${sid}`).first()).toBeVisible({ timeout: 10_000 })
      }
      await win.screenshot({ path: path.join(SHOT_DIR, 'resale-01-plan-3cards.png'), fullPage: true })

      // DELEGATE: run each card through the real WorkflowEngine, in dependency order
      const cards = [
        { sid: 'story_301', title: 'Core Fee & Profit Model' },
        { sid: 'story_302', title: 'Platform Fee Adapters (eBay + Etsy)' },
        { sid: 'story_303', title: 'CLI + Node Tests' },
      ]
      for (const c of cards) {
        await win.evaluate(async (sid) => {
          await (window as any).ipcRenderer.invoke('stories:update', sid, 'IN_PROGRESS')
          await (window as any).ipcRenderer.invoke('workflow:reset')
        }, c.sid)

        const res = await win.evaluate(async (card) => {
          return await (window as any).ipcRenderer.invoke('workflow:run', {
            templateId: 'story-pipeline',
            context: {
              storyId: card.sid,
              storyTitle: card.title,
              __cardProvider: 'openrouter',
              __cardModel: 'openrouter/free',
            },
          })
        }, c)
        console.log(`Workflow ${c.sid} result:`, JSON.stringify(res))
        expect(res).toMatchObject({ ok: true })

        await win.evaluate(async (sid) => {
          await (window as any).ipcRenderer.invoke('stories:update', sid, 'DONE')
          await (window as any).ipcRenderer.invoke('stories:sync')
        }, c.sid)
      }

      // REVIEW: telemetry
      const eventsRes = await win.evaluate(async () => {
        return await (window as any).ipcRenderer.invoke('db:get-events', 200)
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

      await win.keyboard.press('Escape')
      await win.waitForTimeout(500)
      await win.screenshot({ path: path.join(SHOT_DIR, 'resale-02-done.png'), fullPage: true })

      // REVIEW: hard proof — all files exist, the project builds, the generated
      // tests PASS, and the CLI actually produces output when run.
      for (const rel of ['src/model.ts', 'src/platforms.ts', 'src/cli.ts', 'test/model.test.ts']) {
        expect(fs.existsSync(path.join(ROOT, rel))).toBe(true)
      }

      const build = spawnSync('npx', ['tsc'], { cwd: ROOT, encoding: 'utf8', timeout: 120_000 })
      expect(build.status, `tsc failed:\n${build.stdout}\n${build.stderr}`).toBe(0)

      const testRun = spawnSync(process.execPath, ['--test', 'dist/test/model.test.js'], {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: 60_000,
      })
      console.log('Copernicus-generated test run:\n' + (testRun.stdout || '').split('\n').slice(-12).join('\n'))
      expect(testRun.status, `generated tests failed:\n${testRun.stdout}\n${testRun.stderr}`).toBe(0)
      expect(testRun.stdout).toMatch(/# fail 0/)

      // The CLI must run as a program, not merely export a function.
      const cliRun = spawnSync(process.execPath, ['dist/src/cli.js', JSON.stringify({
        platform: 'ebay', salePrice: 50, costBasis: 20, shippingCharged: 5, shippingCost: 4,
      })], { cwd: ROOT, encoding: 'utf8', timeout: 60_000 })
      const cliOut = (cliRun.stdout || '').trim()
      console.log('Copernicus-generated CLI output:', cliOut)
      expect(cliRun.status, `CLI failed:\n${cliRun.stdout}\n${cliRun.stderr}`).toBe(0)
      expect(cliOut).not.toBe('')
      const parsed = JSON.parse(cliOut)
      expect(parsed.platformFee).toBeCloseTo(7.1, 2)
      expect(parsed.totalFees).toBeCloseTo(7.1, 2)
      expect(parsed.netProceeds).toBeCloseTo(43.9, 2)
      expect(parsed.profit).toBeCloseTo(23.9, 2)
      expect(parsed.marginPct).toBeCloseTo(47.8, 2)
    } finally {
      const logPath = path.join(e2eHome, 'logs', 'copernicus.log')
      if (fs.existsSync(logPath)) {
        const tail = fs.readFileSync(logPath, 'utf8').split('\n').slice(-60).join('\n')
        console.log('DOGFOOD_MAIN_LOG_TAIL\n' + tail)
      }
      app.process().kill('SIGKILL')
      await app.close().catch(() => {})
      // Keep e2eHome on failure so the main-process log can be inspected.
      if (!process.env.COPERNICUS_KEEP_E2E_HOME) fs.rmSync(e2eHome, { recursive: true, force: true })
    }
  })
})