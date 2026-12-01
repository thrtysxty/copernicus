import { test as base, _electron as electron, expect } from '@playwright/test'
import path from 'path'
import fs from 'fs'
import os from 'os'

const APP_MAIN = path.join(__dirname, '../dist-electron/main.js')
const MARIO_ROOT = '/Users/dadmin/Projects/mario-mimic'
const SHOT_DIR = path.join(MARIO_ROOT, 'tests/e2e/screenshots')

base.describe('Copernicus Story 103 Fix & UI Verification', () => {
  base('Copernicus WorkflowEngine fixes Mario tsc errors until npm run build passes + captures Splash & Workflow UI', async () => {
    base.setTimeout(300_000)
    fs.mkdirSync(SHOT_DIR, { recursive: true })

    const e2eHome = path.join(os.tmpdir(), `copernicus-fix103-${Date.now()}`)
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

      // Capture the new animated ASCII heliocentric solar system splash if still visible
      const splash = win.getByTestId('copernicus-splash')
      if (await splash.count() > 0) {
        await win.waitForTimeout(600)
        await win.screenshot({ path: path.join(SHOT_DIR, 'copernicus-00-splash-solar.png'), fullPage: true })
      }

      // Sync Story 103 and run Copernicus WorkflowEngine on it
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.webContents.send('layout:set-view', 'planner')
      })
      await win.waitForSelector('[data-testid="column-planning"]', { timeout: 20_000 })
      const storyId = process.env.COPERNICUS_STORY_ID || 'story_103'
      const storyTitle = process.env.COPERNICUS_STORY_TITLE || 'Fix TypeScript Compile Errors & Pass Vite Build'
      await win.evaluate(async (sid: string) => {
        await (window as any).ipcRenderer.invoke('stories:sync')
        await (window as any).ipcRenderer.invoke('stories:update', sid, 'IN_PROGRESS')
        await (window as any).ipcRenderer.invoke('workflow:reset')
      }, storyId)

      const wfRes = await win.evaluate(async ({ sid, title }: { sid: string; title: string }) => {
        return await (window as any).ipcRenderer.invoke('workflow:run', {
          templateId: 'story-pipeline',
          context: {
            storyId: sid,
            storyTitle: title,
            __cardProvider: 'groq',
            __cardModel: 'openai/gpt-oss-120b',
          },
        })
      }, { sid: storyId, title: storyTitle })
      console.log(`Workflow ${storyId} result:`, JSON.stringify(wfRes))
      expect(wfRes).toMatchObject({ ok: true })

      await win.evaluate(async (sid: string) => {
        await (window as any).ipcRenderer.invoke('stories:update', sid, 'DONE')
        await (window as any).ipcRenderer.invoke('stories:sync')
      }, storyId)

      const eventsRes = await win.evaluate(async () => {
        return await (window as any).ipcRenderer.invoke('db:get-events', 50)
      }) as { ok: boolean; data?: Array<{ type: string; content: string }> }
      const eventTypes = (eventsRes.data || []).map((e) => e.type)
      console.log('Copernicus Story 103 StateLedger telemetry:', {
        total: eventTypes.length,
        agentCalls: eventTypes.filter((t) => t === 'WORKFLOW_AGENT_CALL').length,
        toolCalls: eventTypes.filter((t) => t === 'WORKFLOW_TOOL_CALL').length,
        modelSwitches: eventTypes.filter((t) => t === 'WORKFLOW_MODEL_SWITCH').length,
      })

      await win.waitForTimeout(500)
      await win.screenshot({ path: path.join(SHOT_DIR, 'copernicus-uat-03-done.png'), fullPage: true })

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
    } finally {
      app.process().kill('SIGKILL')
      await app.close().catch(() => {})
      fs.rmSync(e2eHome, { recursive: true, force: true })
    }
  })
})
