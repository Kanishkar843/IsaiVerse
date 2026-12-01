import { devices, expect, test } from '@playwright/test'

test.use({ ...devices['iPhone 13'], launchOptions: {} })

test('keeps text guidance available on mobile WebKit without Web Audio', async ({ page }) => {
  const pageErrors: Error[] = []
  page.on('pageerror', (error) => pageErrors.push(error))
  await page.addInitScript(() => {
    Object.defineProperty(window, 'AudioContext', { value: undefined })
    if (!navigator.mediaDevices) return
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: () => {
        document.documentElement.dataset.testMic = 'requested'
        return Promise.reject(new Error('Text guidance must be independent of microphone capture'))
      },
    })
  })
  await page.goto('/studio/')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.getByRole('textbox', { name: 'Guru command or transcript' }).fill('Gamaka kya hai?')
  await page.getByRole('button', { name: 'Send command' }).tap()
  await expect(page.getByTestId('guru-feedback')).toContainText('Gamaka is an intentional movement')
  const replay = page.getByRole('button', { name: 'Hear reference' })
  await expect(replay).toBeEnabled({ timeout: 25_000 })
  await replay.tap()
  await expect(page.getByRole('alert')).toContainText('This browser does not support Web Audio')
  await expect(page.locator('html')).not.toHaveAttribute('data-test-mic', 'requested')
  expect(pageErrors).toEqual([])
})
