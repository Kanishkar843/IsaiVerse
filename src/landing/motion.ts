import mp4Url from './tabla-motion.mp4?url&no-inline'
import webmUrl from './tabla-motion.webm?url&no-inline'

const video = document.querySelector<HTMLVideoElement>('#hero-video')!
const toggle = document.querySelector<HTMLButtonElement>('#video-toggle')!
const clipUrl = video.canPlayType('video/webm; codecs="vp9"') ? webmUrl : mp4Url
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection

function autoplayAllowed() {
  return !reducedMotion.matches && !connection?.saveData
}

let wantsMotion = autoplayAllowed()
video.muted = true
toggle.hidden = false

function updateLabel() {
  toggle.textContent = video.paused ? 'Play background video' : 'Pause background video'
}

function updatePlayback() {
  if (!wantsMotion || document.hidden) {
    video.pause()
    return
  }
  if (!video.hasAttribute('src')) video.src = clipUrl
  void video.play().catch(updateLabel)
}

toggle.addEventListener('click', () => {
  wantsMotion = video.paused
  updatePlayback()
})
video.addEventListener('play', updateLabel)
video.addEventListener('pause', updateLabel)
video.addEventListener('error', () => {
  toggle.hidden = true
  wantsMotion = false
  video.removeAttribute('src')
  video.load()
})
reducedMotion.addEventListener('change', () => {
  wantsMotion = autoplayAllowed()
  updatePlayback()
})
document.addEventListener('visibilitychange', updatePlayback)
updateLabel()
updatePlayback()
