# IsaiVerse AI

A voice-first Carnatic practice studio with 30 built-in song melodies and two warm-ups. Find a comfortable Sa, listen to a short sung phrase, and sing it back while the studio plots your pitch. The guru explains the clearest measured issue, demonstrates the relevant segment more slowly, and lets you review each note.

## Run with Docker

Use Docker Desktop with Linux containers, or Docker Engine with the Compose plugin. From the repository root, run:

```sh
docker compose up --build -d --wait
```

Open `http://127.0.0.1:8080` and choose **Browse lessons**. The first build downloads the pinned [Indian-English Piper voice](https://huggingface.co/navgurukul-ai-labs/text-to-speech-en-IN-piper) from Hugging Face. The model is about 64 MB, runs on CPU, and needs neither an API key nor a GPU. The finished services run locally, and the app works without Hugging Face at runtime. The container serves the web app on localhost. To use it on another device, put the web service behind HTTPS so the microphone is available.

If port 8080 is occupied, set `ISAI_PORT` before starting Compose and open the corresponding localhost URL. For example, PowerShell uses `$env:ISAI_PORT = '5198'`.

```sh
docker compose ps
python server/smoke_test.py http://127.0.0.1:8080
docker compose down
```

Verba TTS is a promising lightweight option. The creator offers a hosted demo. An official self-hosted release and license would be needed to package Verba in this project. See [voice implementation and model credits](server/VOICE.md) and the [Verba project](https://suryatk.in/work/verba-tts).

## Run locally

Use Node.js 22.12 or newer on the 22.x line, or Node.js 24 LTS. From the checkout, run:

```sh
npm ci
npm run dev
```

Open the localhost URL printed by Vite, then choose **Start practicing** on the landing page. You can also open the studio directly at `/studio/`. Allow microphone access when prompted. On a phone, serve the built app over HTTPS so the browser can open the microphone.

```sh
npm run build
npm run preview
```

## Host the static build

Run `npm ci` and `npm run build`, then publish the contents of `dist/` on an HTTPS static host. For Cloudflare Pages, use the repository root, `npm run build` as the build command, and `dist` as the output directory. Use Node.js 24 for the build. [Vite deployment guide](https://vite.dev/guide/static-deploy.html) · [Cloudflare Pages headers](https://developers.cloudflare.com/pages/configuration/headers/)

The build includes a `_headers` file for compatible hosts. Other hosts can apply the same directives in their routing configuration. The policy allows microphone access from the studio origin and static scripts and workers from the same origin. It blocks framing and reserves long-lived caching for fingerprinted assets. Playwright runs against a local preview with the same security headers.

The static build uses installed browser voices for speech when available. The Docker build also runs the bundled Piper voice service. The GitHub Actions **Release checks** workflow tests the static build and exercises the Docker song correction path. A passing run publishes the tested static files as `isaiverse-dist`. [Workflow runs](https://github.com/Kanishkar843/IsaiVerse/actions/workflows/checks.yml)

Before making the site public, open the deployment directly on iOS Safari and Android Chrome. Grant microphone access, calibrate Sa, sing one phrase, and listen to the correction and replay. Also test leaving and returning to the tab during capture. The browser tests use a virtual audio stream, so the physical microphone, speaker bleed, and available local speech voices need this device check.

## Deploy on Vercel

The Container preset builds the final Docker stage. It serves the landing page, studio, and same-origin Piper speech API from one container. Run the following from the linked Vercel project directory:

```sh
npx vercel deploy --prod --env PORT=8080
```

After deployment, check both pages and video playback. Run the speech smoke test against the HTTPS deployment URL to verify the voice service. [Vercel container deployment guide](https://vercel.com/kb/guide/does-vercel-support-docker-deployments)

## Take a lesson

1. Search **Lesson library** or filter it to **Songs**. Select any of the 30 public-domain melodies and use **Next phrase** to work through it. **Sarali Varisai** and **Thannane** are available under **Warm-ups**. You can also type a song command such as `Teach me Frère Jacques`.
2. Press **Start lesson** or enter a command such as `Teach me Carnatic music from the beginning`. Hold a comfortable hum to set Sa. The Shruti control also supports manual adjustment.
3. Listen to the sung reference and tanpura. Start singing on the beat after the second count-in click. The tanpura pauses while the mic is open to reduce bleed.
4. Read the overlaid pitch curves and listen to the guru. A clear take can get specific feedback about pitch, timing, missed notes, short holds, and the authored glides in the warm-ups. Expand **Review each note** for the breakdown. **Retry drill** isolates the highlighted segment at a slower tempo. **Hear reference** plays the selected phrase without opening the microphone.

The 30 songs use monophonic melody lines downloaded as CC0 MusicXML from the [Public Domain Song Anthology](https://dataverse.lib.virginia.edu/dataset.xhtml?persistentId=doi%3A10.18130%2FV3%2FC4RD06). The app keeps the pitched notes, durations and rests, splits the written melody into short phrases, and generates each reference at the learner's Shruti. These are swara arrangements of international melodies, with assessment focused on melody and rhythm. Run `python scripts/import-songs.py` to refresh the bundled score data from the documented source files.

Green is within 25 cents of the reference, amber is within 55 cents, and red marks larger deviations or measured timing and glide errors. The graph leaves gaps for low-confidence audio. Keyboard-operable controls and text feedback are available alongside the graph. Guru speech uses an English on-device voice when the browser provides one.

## Speak a command

- The microphone button listens for a single command. Select English (India), Tamil, or Hindi. Local browser speech requires an installed language pack. **Cloud dictation** is off by default. Enabling it allows the browser speech service to receive command audio.
- To use **Wispr Flow desktop dictation**, open Flow’s Dictionary and add `Mayamalavagowla`, `Sarali Varisai`, `Shruti`, `Swara`, `Gamaka`, and `Thannane`. Focus the app’s command field, dictate with your Flow shortcut, review the transcript, and submit it. The same field accepts keyboard input.
- Try `Sarali varisai solli kudu`, `Shruti set karo`, `Gamaka kya hai?`, or `Show the Tamil folk lyrics`. The parser normalizes native scripts and romanized variants, then uses the lesson context for short requests. Commands and pronunciation help are scoped to the two starter lessons. The practice engine measures pitch and timing against the authored model. It provides lyric prompts and models syllables through synthesis.

The in-app Wispr Voice Interface API needs an official endpoint and access contract. `CommandRecognizer` in `src/voice/recognition.ts` is the adapter boundary. Once the official contract is available, wire a server-side transcription adapter and keep its credentials in a git-ignored local environment file. The checkout has no credential requirement. [Wispr dictionary setup](https://docs.wisprflow.ai/articles/4052411709-teach-flow-your-words-with-the-dictionary) · [Wispr language setup](https://docs.wisprflow.ai/articles/3191899797-Use-Flow-with-multiple-languages)

The browser remembers the selected lesson, Shruti, speech language, and tanpura preference on this device. A reload starts with an empty transcript and cloud dictation off. Clear the site's data in your browser to reset saved preferences.

The landing page and studio use a shortened, silent version of Arijit Dey’s tabla footage and display a still when autoplay is disabled, reduced motion is preferred, or the browser reports reduced data use. The studio pauses the video during practice. [Original clip](https://www.pexels.com/video/close-up-of-tabla-playing-in-traditional-indian-music-31616861/) · [Pexels license](https://www.pexels.com/license/)

## Implementation

| Area | Location |
| --- | --- |
| Practice state and corrective loop | `src/App.tsx` |
| Browser audio, pitch estimation, and comparison | `src/audio/` |
| Warm-up contours and bundled song arrangements | `src/lessons.ts`, `src/songbook.ts` |
| Voice recognition, vocabulary, and intent routing | `src/voice/` |
| Mobile-first studio and live canvas | `src/ui/` |
| Docker web gateway and private CPU voice service | `docker/`, `server/`, `compose.yaml` |

The microphone AudioWorklet timestamps PCM samples with the Web Audio clock and transfers them to a DSP worker. Pitchy estimates a monophonic fundamental and clarity. The comparison uses cents relative to calibrated Sa, note coverage, stable-entry timing, and deviation from authored glide contours. The same reference data drives the synthesizer, graph, and correction playback. Singing audio stays in the browser and is discarded as the worker processes it. Pitch and timing results are held in memory for the current session. In Docker, the short written feedback sent to the same-origin voice service is used only to generate the spoken reply.

## Verify

```sh
npm test
npx playwright install chromium webkit
npm run test:e2e
```

Vitest feeds synthetic waveforms through the production DSP at 44.1 and 48 kHz, including flat and sharp Ga, early Pa, altered gamaka, and weak or absent input. Playwright feeds a deterministic MediaStream into Chromium at the mic boundary so the real AudioWorklet and pitch worker run in the browser. The tests exercise calibration, live plotted frames, corrective replay, retry, and permission recovery at a narrow viewport. An emulated iPhone WebKit test checks that text guidance works when Web Audio is unavailable.

Microphone hardware and room acoustics affect voiced confidence. Match the count-in and sing one note at a time. The timing model tolerates small input delays, and its gamaka feedback covers the specific contours taught by the demo.
