import mp4Url from './tabla-motion.mp4?url&no-inline'
import webmUrl from './tabla-motion.webm?url&no-inline'

export function mountBackgroundVideo(video: HTMLVideoElement, toggle: HTMLButtonElement) {
  const clipUrl = video.canPlayType('video/webm; codecs="vp9"') ? webmUrl : mp4Url
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  const autoplayAllowed = () => !reducedMotion.matches && !connection?.saveData
  let wantsMotion = autoplayAllowed()
  let enabled = true
  let visible = true

  function updateLabel() {
    toggle.textContent = video.paused ? 'Play background video' : 'Pause background video'
  }

  function updatePlayback() {
    if (!enabled || !wantsMotion || !visible || document.hidden) {
      video.pause()
      return
    }
    if (!video.hasAttribute('src')) video.src = clipUrl
    void video.play().catch(updateLabel)
  }

  function togglePlayback() {
    wantsMotion = video.paused
    updatePlayback()
  }

  function updatePreference() {
    wantsMotion = autoplayAllowed()
    updatePlayback()
  }

  function showPoster() {
    toggle.hidden = true
    wantsMotion = false
    video.removeAttribute('src')
    video.load()
  }

  const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    updatePlayback()
  })
  if (observer) {
    const bounds = video.getBoundingClientRect()
    visible = bounds.bottom > 0 && bounds.top < window.innerHeight
    observer.observe(video)
  }

  video.muted = true
  toggle.hidden = false
  toggle.addEventListener('click', togglePlayback)
  video.addEventListener('play', updateLabel)
  video.addEventListener('pause', updateLabel)
  video.addEventListener('error', showPoster)
  reducedMotion.addEventListener('change', updatePreference)
  document.addEventListener('visibilitychange', updatePlayback)
  updateLabel()
  updatePlayback()

  return {
    setEnabled(value: boolean) {
      enabled = value
      updatePlayback()
    },
    dispose() {
      observer?.disconnect()
      toggle.removeEventListener('click', togglePlayback)
      video.removeEventListener('play', updateLabel)
      video.removeEventListener('pause', updateLabel)
      video.removeEventListener('error', showPoster)
      reducedMotion.removeEventListener('change', updatePreference)
      document.removeEventListener('visibilitychange', updatePlayback)
      video.pause()
    },
  }
}
