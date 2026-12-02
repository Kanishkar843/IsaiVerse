import { expect, test, type Page } from '@playwright/test'

const TWINKLE = 'Twinkle, Twinkle, Little Star'

async function openTwinkle(page: Page) {
  await page.getByRole('searchbox', { name: 'Search lessons' }).fill('twinkle little star')
  await page.getByRole('button', { name: new RegExp(TWINKLE) }).click()
  await expect(page.getByRole('heading', { name: TWINKLE, exact: true })).toBeVisible()
}

async function useTwinkleMicrophone(page: Page) {
  // A generated PCM waveform replaces the physical microphone input only.
  await page.addInitScript(() => {
    const beat = 0.75
    let followCountIn: ((clock: BaseAudioContext, when: number) => void) | undefined
    const startClick = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (when = 0) {
      startClick.call(this, when)
      if (this.frequency.value !== 990) return
      // Use the second audible click so cold worklet downloads do not shift the take.
      followCountIn?.(this.context, when + beat)
      followCountIn = undefined
    }
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async () => {
        const context = new AudioContext()
        await context.resume()
        const sampleRate = context.sampleRate
        const buffer = context.createBuffer(1, 8 * sampleRate, sampleRate)
        const samples = buffer.getChannelData(0)
        const tonic = 130.81 * 2 ** (1 / 12)
        const centsByBeat = [0, 0, 610, 610, 900, 900, 700, 700]
        let phase = 0
        for (let index = 0; index < samples.length; index++) {
          const time = index / sampleRate
          const pitch = centsByBeat[Math.floor(time / beat)]
          if (pitch === undefined) break
          const frequency = tonic * 2 ** (pitch / 1200)
          phase += 2 * Math.PI * frequency / sampleRate
          const envelope = Math.min(1, time / 0.02, (centsByBeat.length * beat - time) / 0.02)
          samples[index] = envelope * (0.22 * Math.sin(phase) + 0.05 * Math.sin(2 * phase))
        }

        const output = context.createMediaStreamDestination()
        const source = context.createBufferSource()
        source.buffer = buffer
        source.connect(output)
        followCountIn = (clock, downbeat) => source.start(context.currentTime + Math.max(0, downbeat - clock.currentTime))
        const track = output.stream.getAudioTracks()[0]
        const stop = track.stop.bind(track)
        track.stop = () => {
          stop()
          void context.close()
        }
        return output.stream
      },
    })
  })
}

test('browses 30 unique scores and two warm-ups and selects a song phrase', async ({ page }) => {
  await page.goto('/studio/')
  const library = page.getByRole('region', { name: 'Lesson library' })
  const filter = library.getByRole('combobox', { name: 'Filter lessons' })
  const search = library.getByRole('searchbox', { name: 'Search lessons' })
  await expect(library).toContainText('32 available')

  await filter.selectOption('exercises')
  await expect(library).toContainText('Showing 1–2 of 2 warm-ups')
  await expect(library.getByRole('button', { name: /Sarali Varisai/ })).toBeVisible()
  await expect(library.getByRole('button', { name: /Thannane/ })).toBeVisible()

  await filter.selectOption('songs')
  const nextPage = library.getByRole('button', { name: 'Next page' })
  const scoreTitles = new Set<string>()
  for (let index = 0; index < 5; index++) {
    await expect(library).toContainText(`Showing ${index * 6 + 1}–${(index + 1) * 6} of 30 songs`)
    const scores = library.getByRole('listitem')
    await expect(scores).toHaveCount(6)
    for (const title of await scores.allTextContents()) scoreTitles.add(title)
    if (index < 4) await nextPage.click()
  }
  expect(scoreTitles.size).toBe(30)
  await expect(nextPage).toBeDisabled()

  await search.fill('frere jacques')
  await expect(library.getByRole('button', { name: /Frère Jacques/ })).toBeVisible()
  await search.fill('no such song')
  await expect(library).toContainText('No lessons match your search.')
  await openTwinkle(page)

  const phrases = page.getByRole('combobox', { name: 'Practice phrase' })
  const previous = page.getByRole('button', { name: 'Previous phrase' })
  await expect(phrases).toHaveValue('0')
  await expect(previous).toBeDisabled()
  await page.getByRole('button', { name: 'Next phrase' }).click()
  await expect(phrases).toHaveValue('1')
  await expect(previous).toBeEnabled()
  await phrases.selectOption('0')
  await expect(previous).toBeDisabled()
})

test('coaches an imported song from live audio without uploading or keeping the take', async ({ page, baseURL }) => {
  const practiceRequests: { url: string; method: string; data: string | null }[] = []
  page.on('request', (request) => {
    practiceRequests.push({ url: request.url(), method: request.method(), data: request.postData() })
  })
  await useTwinkleMicrophone(page)
  await page.goto('/studio/')
  await openTwinkle(page)
  await page.getByRole('button', { name: 'Raise tonic one semitone' }).click()
  const voiceResponses: { type: string | undefined; body: Buffer }[] = []
  page.on('response', async (response) => {
    if (response.ok() && new URL(response.url()).pathname === '/api/tts'
      && response.request().postData()?.includes('cents flat')) {
      voiceResponses.push({ type: response.headers()['content-type'], body: await response.body() })
    }
  })
  await page.getByRole('button', { name: 'Start lesson' }).click()
  await expect(page.getByRole('button', { name: 'Finish singing' })).toBeVisible({ timeout: 32_000 })

  const graph = page.getByTestId('pitch-canvas')
  await expect.poll(async () => Number(await graph.getAttribute('data-voiced-frames'))).toBeGreaterThan(12)
  await expect(page.getByTestId('guru-feedback')).toContainText(/Pa was about (?:8\d|9\d) cents flat/, { timeout: 14_000 })
  const review = page.getByText('Review each note', { exact: true })
  await expect(review).toBeVisible()
  await review.click()
  const notes = review.locator('..').getByRole('listitem')
  await expect(notes).toHaveCount(7)
  await expect(notes.nth(2)).toContainText(/Pa.*Flat/)
  await expect(notes.nth(3)).toContainText(/Pa.*Flat/)
  // The pitch fixture verifies Dha₂ is in tune. MediaStream routing can add timing jitter.
  await expect(notes.nth(4)).toContainText('Dha₂')
  await expect(notes.nth(4)).not.toContainText(/flat|sharp/i)

  await expect(page.getByRole('button', { name: 'Retry drill' })).toBeEnabled({ timeout: 28_000 })
  if (process.env.ISAI_E2E_ORIGIN) {
    await expect.poll(() => voiceResponses.length).toBeGreaterThan(0)
    expect(voiceResponses[0].type).toBe('audio/wav')
    expect(voiceResponses[0].body.subarray(0, 4).toString()).toBe('RIFF')
    expect(voiceResponses[0].body.length).toBeGreaterThan(1000)
  }
  await page.reload()
  await expect(graph).toHaveAttribute('data-voiced-frames', '0')
  await expect(review).toHaveCount(0)

  // Requests may load assets and ask the same-origin local voice service to read text.
  for (const request of practiceRequests) {
    const url = new URL(request.url)
    expect(url.origin).toBe(new URL(baseURL!).origin)
    if (request.method === 'GET') expect(request.data).toBeNull()
    else {
      expect(request.method).toBe('POST')
      expect(url.pathname).toBe('/api/tts')
      expect(JSON.parse(request.data ?? 'null')).toEqual({ text: expect.any(String) })
    }
  }
  const stored = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }))
  expect(stored.session).toEqual({})
  expect(Object.keys(stored.local)).toEqual(['isaiverse.preferences.v1'])
  expect(JSON.parse(stored.local['isaiverse.preferences.v1'])).toEqual({
    lessonId: expect.any(String), tonic: expect.any(Number), drone: expect.any(Boolean), voiceLocale: expect.any(String),
  })
})
