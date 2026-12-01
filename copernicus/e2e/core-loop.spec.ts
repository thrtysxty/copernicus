import { test, expect } from '@playwright/test';

test.describe('Core Loop E2E Suite (Plan → Delegate → Review)', () => {
  const baseURL = process.env.BASE_URL ?? 'http://localhost:3000';

  test.beforeEach(async ({ page }) => {
    await page.goto(baseURL);
    // Ensure the main dashboard is loaded
    await expect(page.locator('[data-test-id="dashboard"]')).toBeVisible();
  });

  test('Plan phase creates a story card and validates acceptance criteria', async ({ page }) => {
    // Open the "New Story" dialog
    await page.click('[data-test-id="new-story-button"]');
    await expect(page.locator('[data-test-id="story-dialog"]')).toBeVisible();

    // Fill in story details
    const storyTitle = 'E2E Test Story';
    const acceptanceCriteria = [
      'User can log in',
      'User can create a project',
      'User can delete a project',
    ];

    await page.fill('[data-test-id="story-title-input"]', storyTitle);
    for (let i = 0; i < acceptanceCriteria.length; i++) {
      await page.fill(`[data-test-id="acceptance-criteria-input-${i}"]`, acceptanceCriteria[i]);
    }

    // Save the story
    await page.click('[data-test-id="save-story-button"]');

    // Verify the story appears on the board with correct criteria
    const storyCard = page.locator(`[data-test-id="story-card"][data-title="${storyTitle}"]`);
    await expect(storyCard).toBeVisible();

    for (const criterion of acceptanceCriteria) {
      await expect(storyCard.locator(`text=${criterion}`)).toBeVisible();
    }
  });

  test('Delegate phase dispatches an agent run and tracks live status', async ({ page }) => {
    const storyTitle = 'E2E Test Story';

    // Locate the previously created story card
    const storyCard = page.locator(`[data-test-id="story-card"][data-title="${storyTitle}"]`);
    await expect(storyCard).toBeVisible();

    // Open delegation modal
    await storyCard.hover();
    await storyCard.locator('[data-test-id="delegate-button"]').click();
    await expect(page.locator('[data-test-id="delegate-modal"]')).toBeVisible();

    // Select an agent from the dropdown
    await page.selectOption('[data-test-id="agent-select"]', { label: 'Default Agent' });

    // Start the run
    await page.click('[data-test-id="start-run-button"]');

    // Verify live status updates to "Running"
    const statusBadge = storyCard.locator('[data-test-id="run-status"]');
    await expect(statusBadge).toHaveText('Running');

    // Wait for the run to complete (status changes to "Completed")
    await expect(statusBadge).toHaveText('Completed', { timeout: 30_000 });
  });

  test('Review phase inspects diff, runs gate check, and captures verified state', async ({ page }) => {
    const storyTitle = 'E2E Test Story';

    // Locate the story card whose run has completed
    const storyCard = page.locator(`[data-test-id="story-card"][data-title="${storyTitle}"]`);
    await expect(storyCard).toBeVisible();

    // Open the review panel
    await storyCard.hover();
    await storyCard.locator('[data-test-id="review-button"]').click();
    await expect(page.locator('[data-test-id="review-panel"]')).toBeVisible();

    // Ensure diff view is present
    const diffView = page.locator('[data-test-id="diff-view"]');
    await expect(diffView).toBeVisible();
    await expect(diffView.locator('pre')).not.toBeEmpty();

    // Run gate check
    await page.click('[data-test-id="gate-check-button"]');

    // Verify gate check result is "Verified"
    const gateResult = page.locator('[data-test-id="gate-result"]');
    await expect(gateResult).toHaveText('Verified');

    // Capture verified state screenshot for audit
    await page.screenshot({ path: 'e2e-verified-state.png', fullPage: true });
  });
});
