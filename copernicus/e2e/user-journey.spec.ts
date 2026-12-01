/**
 * End-user style test: plan a real code project through the kanban.
 *
 * Drives the actual Electron app headed (not headless), with a persistent
 * profile pointed at a real git workspace, and walks the full planning flow a
 * user would: create stories, move one across the kanban, open one in the
 * inspector, and capture screenshots at each step for visual review.
 *
 * Run: npx playwright test --config e2e/user-journey.config.ts
 */
import { test as base, _electron as electron, expect } from '@playwright/test'
import path from 'path'
import fs from 'fs'
import os from 'os'

const APP_MAIN = path.join(__dirname, '../dist-electron/main.js')
const SHOTS = path.join(__dirname, '../docs/help/screenshots')

type Fixtures = { app: any; window: any; home: string }

function seedHome(home: string) {
  const ws = path.join(home, 'workspace')
  fs.mkdirSync(path.join(ws, 'docs', 'stories'), { recursive: true })
  const { execSync } = require('child_process')
  execSync('git init', { cwd: ws })
  execSync('git config user.email "user@e2e.local"', { cwd: ws })
  execSync('git config user.name "E2E User"', { cwd: ws })
  execSync('git commit --allow-empty -m init', { cwd: ws })
  fs.writeFileSync(
    path.join(home, 'copernicus-settings.json'),
    JSON.stringify({ workspace: ws, workingDir: ws }, null, 2)
  )
  return ws
}

export const test = base.extend<Fixtures>({
  home: async ({}, use, info) => {
    // Unique per run: a stale Electron from a previous run holds the old
    // profile and makes launch hang until the test timeout.
    const dir = path.join(
      os.tmpdir(),
      `copernicus-user-${info.workerIndex}-${Date.now()}`
    )
    fs.mkdirSync(dir, { recursive: true })
    await use(dir)
    // Best-effort cleanup; Electron may still be releasing the dir.
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
  },

  app: async ({ home }, use) => {
    seedHome(home)
    const app = await electron.launch({
      args: [APP_MAIN, `--user-data-dir=${home}`, '--disable-gpu', '--no-sandbox'],
      env: { ...process.env, NODE_ENV: 'development', COPERNICUS_E2E_HOME: home },
      timeout: 60_000,
    })
    // Do not block on the app ready event alone - on a cold profile it races the
    // window and hangs. The first window is the real readiness signal.
    await app.firstWindow({ timeout: 60_000 })
    await use(app)
    app.process().kill('SIGKILL')
    await app.close().catch(() => {})
  },

  window: async ({ app }, use) => {
    const win = await app.firstWindow()
    await win.waitForSelector('#root', { timeout: 30_000 })
    await win.waitForTimeout(2500)
    await use(win)
  },
})

export { expect }

function shot(window: any, name: string) {
  fs.mkdirSync(SHOTS, { recursive: true })
  return window.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true })
}

test('user plans a code project through the kanban', async ({ window }) => {
  // 1. Land on the board.
  await expect(window.locator('[data-testid="panel-kanban"]')).toBeVisible({ timeout: 20_000 })
  await shot(window, 'user-journey-01-board')

  // 2. Create three stories, as a user planning a project would.
  const stories = [
    'Add user authentication with OAuth',
    'Build project dashboard with usage metrics',
    'Implement notification service',
  ]

  const cardFor = (title: string) =>
    window.locator('[data-testid^="story-card-"]', { hasText: title })

  for (const title of stories) {
    await window.locator('[data-testid="add-story-button"]').click()
    await window.locator('[data-testid="template-story"]').click()
    await window.locator('[data-testid="new-story-title"]').fill(title)
    await window.locator('[data-testid="create-story-confirm"]').click()
    await expect(cardFor(title)).toBeVisible()
  }
  await shot(window, 'user-journey-02-three-stories')
  await shot(window, 'user-journey-04-board-final')

  // 3. Drag a card from Planning to Storyboarding. Done BEFORE opening the
  // inspector: the drawer overlays the board and resets the spotlight, which
  // makes post-close card lookups unreliable.
  //
  // A real mouse drag is required: Chromium only populates dataTransfer for
  // trusted input, and handleDrop reads getData('text/plain'). The pauses matter
  // - without them the press/release can land inside one frame and no dragstart
  // is emitted.
  const target = window.locator('[data-testid="column-storyboarding"]')
  // A 40px lane is w-10 = collapsed, which has no onDrop. Clear the spotlight by
  // clicking the collapsed lane, then re-measure.
  if ((await target.boundingBox())?.width === 40) {
    await target.click()
    await window.waitForTimeout(500)
  }
  const from = await cardFor(stories[2]).boundingBox()
  const to = await target.boundingBox()
  if (!from || !to) throw new Error('drag endpoints not measurable')
  await window.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await window.mouse.down()
  await window.waitForTimeout(250)
  // Drop low in the lane: y+40 lands on the column header, which has no onDrop.
  await window.mouse.move(to.x + to.width / 2, to.y + 120, { steps: 20 })
  await window.waitForTimeout(250)
  await window.mouse.up()
  await expect(
    target.locator('[data-testid^="story-card-"]', { hasText: stories[2] })
  ).toBeVisible()
  await shot(window, 'user-journey-05-after-drag')

  // 4. Open one of the remaining stories and confirm the inspector shows it.
  await cardFor(stories[0]).dblclick()
  await expect(
    window.locator('[data-testid="story-detail-title"]')
  ).toContainText(stories[0])
  await shot(window, 'user-journey-03-story-inspector')

  // 5. Close the drawer. No post-close layout assertion: closing resets the
  // drawer + spotlight, which leaves the kanban view.
  await window.locator('button[aria-label="Close story drawer"]').click()
})