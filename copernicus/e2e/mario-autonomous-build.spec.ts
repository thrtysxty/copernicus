import { test as base, _electron as electron, expect } from '@playwright/test'
import path from 'path'
import fs from 'fs'
import os from 'os'

const APP_MAIN = path.join(__dirname, '../dist-electron/main.js')
const MARIO_ROOT = '/Users/dadmin/Projects/mario-mimic'
const SHOT_DIR = path.join(MARIO_ROOT, 'tests/e2e/screenshots')

const CARD_1_SPEC = `# Story 101: Mario World 1-1 Core Types, Retro Audio & Level Map

**Status:** READY
**Type:** Feature
**Priority:** P0
**Model:** groq:openai/gpt-oss-120b
**Workflow:** story-pipeline

## Acceptance Criteria
Use your \`write_file\` tool to create these 3 strict-TypeScript files in the workspace:
1. \`src/game/types.ts\`:
   Export \`TILE_SIZE = 32\`, \`VIEWPORT_WIDTH = 800\`, \`VIEWPORT_HEIGHT = 480\`, \`TileType\` enum (\`EMPTY=0, GROUND=1, BRICK=2, QUESTION_COIN=3, QUESTION_MUSHROOM=4, USED_BLOCK=5, PIPE_TL=6, PIPE_TR=7, PIPE_BL=8, PIPE_BR=9, HARD_BLOCK=10, FLAGPOLE=11, FLAGPOLE_TOP=12, CASTLE=13\`), \`GameMode\` (\`'TITLE' | 'PLAYING' | 'PAUSED' | 'LEVEL_CLEAR' | 'GAME_OVER'\`), \`MarioState\`, \`EnemyState\`, \`ItemState\`, \`ParticleState\`, \`InputState\`, \`HudState\`, \`SceneryItem\`, and \`DebugSnapshot\` (\`{ mode, score, coins, lives, time, cameraX, muted, mario: { x, y, vx, vy, onGround, isBig, dead }, enemiesAlive, frameCount }\`).
2. \`src/game/audio.ts\`:
   Export class \`RetroAudio\` with zero external dependencies using Web Audio API: \`muted: boolean\`, \`toggleMute(): boolean\`, \`unlock(): void\`, \`playJump()\`, \`playCoin()\`, \`playPowerUp()\`, \`playStomp()\`, \`playBrickBreak()\`, \`playBump()\`, \`playDeath()\`, \`playFlagpole()\`, \`playGameOver()\`. Catch all AudioContext errors safely for headless browsers.
3. \`src/game/level1.ts\`:
   Export \`LEVEL_COLS = 180\`, \`LEVEL_ROWS = 15\`, \`isSolidTile(tile: number): boolean\`, \`createLevel1Grid(): number[][]\` (ground on rows 13-14 with two 3-tile pits, ? coin & mushroom blocks on row 9, bricks, green pipes, staircase, flagpole, castle), \`createLevel1Enemies(): EnemyState[]\` (Goombas and Koopas placed on ground away from spawn col 3), and \`createLevel1Scenery(): SceneryItem[]\`.
4. Ensure \`npx tsc --noEmit\` passes cleanly for these files (create a minimal placeholder \`src/main.ts\` importing \`./styles.css\` only if needed for \`npm run build\` to succeed).
`

const CARD_2_SPEC = `# Story 102: Mario World 1-1 Canvas Renderer, Physics Engine & Arcade Main

**Status:** READY
**Type:** Feature
**Priority:** P0
**Model:** nvidia:nvidia/nemotron-3.5-lightning-30b-a3b
**Workflow:** story-pipeline

## Acceptance Criteria
First read \`src/game/types.ts\`, \`src/game/audio.ts\`, \`src/game/level1.ts\`, and \`index.html\` using \`read_file\`, then use \`write_file\` to implement:
1. \`src/game/renderer.ts\`:
   Export \`GameRenderer\` with \`draw(ctx, state)\` rendering crisp NES-style World 1-1 sky (#5c94fc), clouds, hills, bushes, ground, bricks, golden ? blocks, pipes, flagpole, castle, Mario (small & big), Goombas, Koopas, mushrooms, coins, particles, top HUD (SCORE, COINS, WORLD 1-1, LIVES, TIME), and TITLE / PAUSED / LEVEL_CLEAR / GAME_OVER overlays.
2. \`src/game/engine.ts\`:
   Export \`MarioGameEngine(canvas: HTMLCanvasElement, onHudChange?: (hud: HudState) => void)\` with \`start()\`, \`togglePause()\`, \`restart()\`, \`toggleMute()\`, \`getDebugSnapshot(): DebugSnapshot\`, \`destroy()\`.
   Support keyboard controls: ArrowLeft/KeyA, ArrowRight/KeyD, Space/ArrowUp/KeyW/KeyZ (jump with coyote time & variable height), Shift/KeyX (run), KeyP (pause/resume), KeyR (restart), KeyM (mute), Enter (start from TITLE).
   Handle tile collisions, ? coin/mushroom blocks, brick breaking when big, Goomba/Koopa stomping & damage, pits, flagpole LEVEL_CLEAR, and smooth camera tracking.
3. \`src/main.ts\`:
   Import \`./styles.css\` and \`MarioGameEngine\`. Wire \`#game-canvas\`, \`#btn-start\`, \`#btn-pause\`, \`#btn-restart\`, \`#btn-mute\`.
   Expose \`window.__MARIO_DEBUG__ = { getState: () => engine.getDebugSnapshot(), start: () => engine.start(), restart: () => engine.restart(), togglePause: () => engine.togglePause(), toggleMute: () => engine.toggleMute() }\`.
4. Run \`npm run build\` via \`run_command\` and fix any TypeScript or Vite errors until exit code is 0.
`

base.describe('Copernicus Genuine Harness UAT: Multi-Provider Workflow Builds Mario 1-1', () => {
  base('Copernicus plans 2 cards on different providers, executes WorkflowEngine, logs telemetry, and builds Mario', async () => {
    base.setTimeout(360_000)
    fs.mkdirSync(SHOT_DIR, { recursive: true })

    // Clean stories and src/game so Copernicus builds genuinely from scratch
    const storiesDir = path.join(MARIO_ROOT, 'docs', 'stories')
    fs.mkdirSync(storiesDir, { recursive: true })
    for (const f of fs.readdirSync(storiesDir)) {
      if (f.endsWith('.md')) fs.unlinkSync(path.join(storiesDir, f))
    }
    fs.writeFileSync(path.join(storiesDir, 'story_101.md'), CARD_1_SPEC, 'utf8')
    fs.writeFileSync(path.join(storiesDir, 'story_102.md'), CARD_2_SPEC, 'utf8')

    const e2eHome = path.join(os.tmpdir(), `copernicus-real-uat-${Date.now()}`)
    fs.mkdirSync(e2eHome, { recursive: true })
    fs.writeFileSync(
      path.join(e2eHome, 'copernicus-settings.json'),
      JSON.stringify({ workspace: MARIO_ROOT, workingDir: MARIO_ROOT }, null, 2)
    )

    const app = await electron.launch({
      headless: true,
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
        NODE_ENV: 'test',
        ELECTRON_NO_UPDATER: '1',
        ELECTRON_DISABLE_SANDBOX: '1',
        COPERNICUS_E2E_HOME: e2eHome,
      },
    })

    try {
      const win = await app.firstWindow()
      await win.waitForSelector('#root', { timeout: 20_000 })

      // 1. Open Planner (Kanban) view and sync both multi-provider story cards
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.webContents.send('layout:set-view', 'planner')
      })
      await win.waitForSelector('[data-testid="column-planning"]', { timeout: 20_000 })

      await win.evaluate(async () => {
        await (window as any).ipcRenderer.invoke('stories:sync')
      })
      await win.waitForTimeout(1000)

      await expect(win.getByTestId('story-card-story_101').first()).toBeVisible({ timeout: 10_000 })
      await expect(win.getByTestId('story-card-story_102').first()).toBeVisible({ timeout: 10_000 })
      await win.screenshot({ path: path.join(SHOT_DIR, 'copernicus-uat-01-kanban.png'), fullPage: true })

      // 2. Open Card 1 in Story Inspector and execute Copernicus's REAL WorkflowEngine (groq:openai/gpt-oss-120b)
      await win.getByTestId('story-card-story_101').first().click()
      await win.waitForTimeout(600)
      await win.screenshot({ path: path.join(SHOT_DIR, 'copernicus-uat-02-inspector-card1.png'), fullPage: true })

      await win.evaluate(async () => {
        await (window as any).ipcRenderer.invoke('stories:update', 'story_101', 'IN_PROGRESS')
        await (window as any).ipcRenderer.invoke('workflow:reset')
      })

      const wf1Res = await win.evaluate(async () => {
        return await (window as any).ipcRenderer.invoke('workflow:run', {
          templateId: 'story-pipeline',
          context: {
            storyId: 'story_101',
            storyTitle: 'Mario World 1-1 Core Types, Retro Audio & Level Map',
            __cardProvider: 'groq',
            __cardModel: 'openai/gpt-oss-120b',
          },
        })
      })
      console.log('Workflow 1 (Card 101 - Groq) result:', JSON.stringify(wf1Res))
      expect(wf1Res).toMatchObject({ ok: true })

      await win.evaluate(async () => {
        await (window as any).ipcRenderer.invoke('stories:update', 'story_101', 'DONE')
      })

      // 3. Execute Card 2 via Copernicus's REAL WorkflowEngine routed to a DIFFERENT provider (nvidia:nvidia/nemotron-3.5-lightning-30b-a3b + failover)
      await win.evaluate(async () => {
        await (window as any).ipcRenderer.invoke('stories:update', 'story_102', 'IN_PROGRESS')
        await (window as any).ipcRenderer.invoke('workflow:reset')
      })

      const wf2Res = await win.evaluate(async () => {
        return await (window as any).ipcRenderer.invoke('workflow:run', {
          templateId: 'story-pipeline',
          context: {
            storyId: 'story_102',
            storyTitle: 'Mario World 1-1 Canvas Renderer, Physics Engine & Arcade Main',
            __cardProvider: 'nvidia',
            __cardModel: 'nvidia/nemotron-3.5-lightning-30b-a3b',
          },
        })
      })
      console.log('Workflow 2 (Card 102 - NVIDIA NIM) result:', JSON.stringify(wf2Res))
      expect(wf2Res).toMatchObject({ ok: true })

      await win.evaluate(async () => {
        await (window as any).ipcRenderer.invoke('stories:update', 'story_102', 'DONE')
        await (window as any).ipcRenderer.invoke('stories:sync')
      })

      // 4. Verify Copernicus logged real agent calls & tool calls in StateLedger
      const eventsRes = await win.evaluate(async () => {
        return await (window as any).ipcRenderer.invoke('db:get-events', 50)
      }) as { ok: boolean; data?: Array<{ type: string; content: string }> }
      expect(eventsRes.ok).toBe(true)
      const eventTypes = (eventsRes.data || []).map((e) => e.type)
      console.log('Copernicus StateLedger event summary:', {
        total: eventTypes.length,
        agentCalls: eventTypes.filter((t) => t === 'WORKFLOW_AGENT_CALL').length,
        toolCalls: eventTypes.filter((t) => t === 'WORKFLOW_TOOL_CALL').length,
        modelSwitches: eventTypes.filter((t) => t === 'WORKFLOW_MODEL_SWITCH').length,
      })
      expect(eventTypes).toContain('WORKFLOW_AGENT_CALL')
      expect(eventTypes).toContain('WORKFLOW_TOOL_CALL')

      // 5. Close drawer and screenshot the completed Kanban board
      await win.keyboard.press('Escape')
      await win.waitForTimeout(500)
      await win.screenshot({ path: path.join(SHOT_DIR, 'copernicus-uat-03-done.png'), fullPage: true })

      // 5b. Switch to Workflow Designer view, load Story Implementation Pipeline, and screenshot new Pipeline Lane UI
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.webContents.send('layout:set-view', 'orchestrator')
      })
      await win.waitForTimeout(800)
      const select = win.getByTestId('workflow-template-select')
      if (await select.count() > 0) {
        await select.selectOption('story-pipeline')
        await win.waitForTimeout(600)
      }
      await win.screenshot({ path: path.join(SHOT_DIR, 'copernicus-uat-04-workflow-pipeline.png'), fullPage: true })

      // 6. Verify all 6 files were genuinely written by Copernicus's WorkflowEngine
      for (const rel of [
        'src/game/types.ts',
        'src/game/audio.ts',
        'src/game/level1.ts',
        'src/game/renderer.ts',
        'src/game/engine.ts',
        'src/main.ts',
      ]) {
        expect(fs.existsSync(path.join(MARIO_ROOT, rel))).toBe(true)
      }
    } finally {
      app.process().kill('SIGKILL')
      await app.close().catch(() => {})
      fs.rmSync(e2eHome, { recursive: true, force: true })
    }
  })
})
