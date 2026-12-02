import { expect, test } from '@playwright/test'

test('plays a muted background video and lets visitors pause it', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Find your Sa.')
  const video = page.locator('video')
  await expect.poll(() => video.evaluate((element) => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(0)
  expect(await video.evaluate((element) => {
    const { muted, loop, playsInline } = element as HTMLVideoElement
    return muted && loop && playsInline
  })).toBe(true)
  await page.getByRole('button', { name: 'Pause background video' }).click()
  await expect(page.getByRole('button', { name: 'Play background video' })).toBeVisible()
  expect(await video.evaluate((element) => (element as HTMLVideoElement).paused)).toBe(true)
  await page.getByRole('link', { name: 'Start practicing' }).click()
  await expect(page).toHaveURL(/\/studio\/$/)
  await expect(page.getByRole('button', { name: 'Start lesson' })).toBeVisible()
})

test('uses the poster on reduced motion and opens the selected lesson on mobile', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const video = page.locator('video')
  await expect(page.getByRole('button', { name: 'Play background video' })).toBeVisible()
  expect(await video.getAttribute('src')).toBeNull()
  const poster = await video.getAttribute('poster')
  expect(poster).toBeTruthy()
  expect((await page.request.get(poster!)).ok()).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.getByRole('link', { name: /Thannane/ }).click()
  await expect(page.getByRole('heading', { name: 'Thannane' })).toBeVisible()
  await page.getByRole('link', { name: 'IsaiVerse AI home' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Find your Sa.')
})

test('plays video on the studio entry and pauses it during practice', async ({ page }) => {
  await page.goto('/studio/')
  const video = page.locator('#studio-hero-video')
  await expect.poll(() => video.evaluate((element) => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(0)
  const pause = page.getByRole('button', { name: 'Pause background video' })
  await pause.click()
  await expect(page.getByRole('button', { name: 'Play background video' })).toBeVisible()
  await page.getByRole('button', { name: 'Play background video' }).click()
  await expect(pause).toBeEnabled()
  await page.getByRole('button', { name: 'Hear reference' }).click()
  await expect(page.getByRole('button', { name: 'Play background video' })).toBeDisabled()
  expect(await video.evaluate((element) => (element as HTMLVideoElement).paused)).toBe(true)
})
