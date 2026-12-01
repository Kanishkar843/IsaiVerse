import { expect, test, type Page } from '@playwright/test'

// The virtual microphone substitutes only the hardware input. Chromium still
// resamples the track and runs the production AudioWorklet and DSP worker.
async function useVirtualMicrophone(page: Page, mode: 'flat-ga' | 'silent' | 'denied', trackLifecycle = false) {
  await page.addInitScript(({ mode, trackLifecycle }) => {
    let requests = 0
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async () => {
        if (mode === 'denied') throw new DOMException('Permission denied', 'NotAllowedError')

        const capture = ++requests
        const context = new AudioContext()
        await context.resume()
        const length = 7
        const buffer = context.createBuffer(1, length * context.sampleRate, context.sampleRate)
        const signal = buffer.getChannelData(0)
        const isHum = capture === 1 && mode === 'flat-ga'
        const onset = isHum ? 0.15 : 1.55
        const beat = 0.75
        const cents = isHum ? [0, 0, 0, 0, 0] : [0, 100, 310, 500, 700]
        let phase = 0

        if (mode !== 'silent') {
          for (let i = Math.ceil(onset * context.sampleRate); i < signal.length; i++) {
            const time = i / context.sampleRate - onset
            const note = Math.floor(time / beat)
            if (note >= cents.length) break
            const frequency = 150 * 2 ** (cents[note] / 1200)
            phase += 2 * Math.PI * frequency / context.sampleRate
            const amplitude = Math.min(1, time / 0.02, (cents.length * beat - time) / 0.02)
            signal[i] = amplitude * (0.22 * Math.sin(phase) + 0.05 * Math.sin(2 * phase))
          }
        }

        const destination = context.createMediaStreamDestination()
        const source = context.createBufferSource()
        source.buffer = buffer
        source.connect(destination)
        source.start()
        const track = destination.stream.getAudioTracks()[0]
        const stop = track.stop.bind(track)
        if (trackLifecycle) document.documentElement.dataset.testMic = 'open'
        track.stop = () => {
          stop()
          if (trackLifecycle) document.documentElement.dataset.testMic = track.readyState
          void context.close()
        }
        return destination.stream
      },
    })
  }, { mode, trackLifecycle })
}

test('calibrates Sa, draws the live input, and delivers a targeted slower drill', async ({ page }) => {
  await useVirtualMicrophone(page, 'flat-ga')
  const document = await page.goto('/studio/')
  expect(await document?.headerValue('permissions-policy')).toContain('microphone=(self)')
  expect(await document?.headerValue('content-security-policy')).toContain("worker-src 'self'")
  const feedback = page.getByTestId('guru-feedback')
  const graph = page.getByTestId('pitch-canvas')

  await page.getByRole('textbox', { name: 'Guru command or transcript' }).fill('Teach me Carnatic music from the beginning')
  await page.getByRole('button', { name: 'Send command' }).click()
  await expect(page.getByText('Your Sa', { exact: true })).toBeVisible({ timeout: 45_000 })
  await expect(page.getByRole('slider', { name: 'Shruti tonic frequency in hertz' })).toHaveValue('150')
  await expect(page.getByRole('button', { name: 'Finish singing' })).toBeVisible({ timeout: 28_000 })
  await expect.poll(async () => Number(await graph.getAttribute('data-voiced-frames'))).toBeGreaterThan(12)
  await expect(feedback).toContainText(/Ga was about (?:8\d|9\d|100) cents flat/, { timeout: 12_000 })
  await expect(page.getByText('Slow demonstration', { exact: true })).toBeVisible()

  const retry = page.getByRole('button', { name: 'Retry drill' })
  await expect(retry).toBeVisible({ timeout: 25_000 })
  await retry.click()
  await expect(page.getByText('Listen to the guru', { exact: true })).toBeVisible()
  await expect(graph).toHaveAttribute('data-voiced-frames', '0')
  await page.getByRole('button', { name: 'Stop practice' }).click()
  await expect(feedback).toContainText('Practice paused')
})

test('reports inadequate evidence for a silent mic', async ({ page }) => {
  await useVirtualMicrophone(page, 'silent')
  await page.goto('/studio/')
  await page.getByRole('button', { name: 'Raise tonic one semitone' }).click()
  await page.getByRole('button', { name: 'Start lesson' }).click()
  await expect(page.getByRole('button', { name: 'Finish singing' })).toBeVisible({ timeout: 28_000 })
  await page.getByRole('button', { name: 'Finish singing' }).click()
  await expect(page.getByTestId('guru-feedback')).toContainText('too little steady singing')
  await expect(page.getByTestId('pitch-canvas')).toHaveAttribute('data-voiced-frames', '0')
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
})

test('releases the microphone when the studio page is left', async ({ page }) => {
  await useVirtualMicrophone(page, 'silent', true)
  await page.goto('/studio/')
  await page.getByRole('button', { name: 'Calibrate with a hum' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-test-mic', 'open', { timeout: 20_000 })
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')))
  await expect(page.locator('html')).toHaveAttribute('data-test-mic', 'ended')
  await expect(page.getByTestId('guru-feedback')).toContainText('paused when you left the studio')
  await expect(page.getByRole('button', { name: 'Start lesson' })).toBeEnabled()
})

test('remembers practice settings while resetting the command and cloud consent', async ({ page }) => {
  await page.goto('/studio/')
  await page.getByRole('button', { name: 'Thannane' }).click()
  await page.getByRole('button', { name: 'Raise tonic one semitone' }).click()
  await page.getByRole('switch', { name: 'Tanpura drone' }).click()
  await page.getByRole('combobox', { name: 'Speech language' }).selectOption('ta-IN')
  await page.getByRole('checkbox', { name: 'Cloud dictation' }).check()
  const textbox = page.getByRole('textbox', { name: 'Guru command or transcript' })
  await textbox.fill('My temporary command')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Thannane' })).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Shruti tonic frequency in hertz' })).toHaveValue('139')
  await expect(page.getByRole('switch', { name: 'Tanpura drone' })).not.toBeChecked()
  await expect(page.getByRole('combobox', { name: 'Speech language' })).toHaveValue('ta-IN')
  await expect(page.getByRole('checkbox', { name: 'Cloud dictation' })).not.toBeChecked()
  await expect(textbox).toBeEmpty()
})

test('recovers from denied microphone permission in a narrow layout', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await useVirtualMicrophone(page, 'denied')
  await page.goto('/studio/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  await page.getByRole('button', { name: 'Calibrate with a hum' }).click()
  await expect(page.getByRole('alert')).toContainText('Microphone access was blocked', { timeout: 25_000 })
  await page.getByRole('button', { name: 'Thannane' }).click()
  await expect(page.getByRole('heading', { name: 'Thannane' })).toBeVisible()
  await expect(page.getByText(/தன்னானே தானே/)).toBeVisible()
})

test('passes a local browser speech result to the mixed-language command parser', async ({ page }) => {
  // Stub only the browser's speech recognizer, whose audio service is platform-specific.
  await page.addInitScript(() => {
    class LocalSpeechRecognition {
      static async available() { return 'available' }
      lang = ''
      processLocally = false
      onresult: ((event: unknown) => void) | null = null
      onend: (() => void) | null = null

      start() {
        document.body.dataset.recognition = `${this.lang}:${this.processLocally}`
        const result = Object.assign([{ transcript: 'Shruti enna?' }], { isFinal: true })
        queueMicrotask(() => {
          this.onresult?.({ results: [result] })
          this.onend?.()
        })
      }

      abort() {}
    }

    Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: LocalSpeechRecognition })
  })

  await page.goto('/studio/')
  await expect(page.getByRole('checkbox', { name: 'Cloud dictation' })).not.toBeChecked()
  await page.getByRole('combobox', { name: 'Speech language' }).selectOption('ta-IN')
  await page.getByRole('button', { name: 'Record voice command' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-recognition', 'ta-IN:true')
  await expect(page.getByRole('textbox', { name: 'Guru command or transcript' })).toHaveValue('Shruti enna?')
  await expect(page.getByTestId('guru-feedback')).toContainText('Shruti is your reference pitch')
})
