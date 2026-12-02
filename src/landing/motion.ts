import { mountBackgroundVideo } from './background-video'

const video = document.querySelector<HTMLVideoElement>('#hero-video')
const toggle = document.querySelector<HTMLButtonElement>('#video-toggle')

if (video && toggle) mountBackgroundVideo(video, toggle)
