import { useEffect, useRef, useState } from 'react'
import { analyzeAttemptReport, analyzeTrace, calibrateTonic, slicePhrase, tracePoint, type NoteFeedback } from './audio/analysis'
import { AudioEngine } from './audio/engine'
import { LESSONS } from './lessons'
import { MAX_SHRUTI_HZ, MIN_SHRUTI_HZ, type Finding, type Lesson, type Phase, type Phrase, type PitchFrame, type TracePoint } from './model'
import { readPreferences, savePreferences, type SpeechLocale } from './preferences'
import { findSongCommand } from './songbook'
import Studio from './ui/Studio'
import { isSpeechRecognitionAvailable, parseIntent, recognizeCommand, speakGuru } from './voice'

type Playback = ReturnType<AudioEngine['playPhrase']>

const DEFAULT_TONIC = 130.81
const DRILL_SPEED = 0.68
const HELP = {
  shruti: 'Shruti is your reference pitch. Hum a comfortable Sa, then hold it steady while the drone starts.',
  swara: 'A swara is a musical note. In this exercise, each swara has a target pitch relative to your Sa.',
  gamaka: 'Gamaka is an intentional movement around or between notes. Try Thannane to hear and trace a short slide.',
  raga: 'Mayamalavagowla is the raga used for this Sarali exercise. Listen to the small step from Sa to Ri, then the wider step to Ga.',
  pitch: 'Use the pitch graph to see whether your note sits above, on, or below the reference line.',
  rhythm: 'Listen to the count-in. Start after the second click and give each swara one full beat.',
  pronunciation: 'For the Tamil phrase, read தன்னானே தானே, Thannānē thānē. Listen for how long each vowel is held.',
  sarali: 'Sarali Varisai is a set of foundational swara exercises. This first drill climbs from Sa to Pa.',
  feedback: 'Sing the phrase once so I can point to a specific note or transition.',
}

function abortError() {
  return new DOMException('Practice stopped.', 'AbortError')
}

function isAbort(error: unknown) {
  return error instanceof DOMException && error.name === 'AbortError'
}

function sleep(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError())
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError())
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, milliseconds)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function practiceError(error: unknown) {
  if (error instanceof DOMException && ['NotAllowedError', 'PermissionDeniedError'].includes(error.name)) {
    return 'Microphone access was blocked. Allow it in your browser settings, then try again.'
  }
  if (error instanceof DOMException && ['NotFoundError', 'NotReadableError'].includes(error.name)) {
    return 'The microphone is unavailable. Connect a mic or close other apps using it, then try again.'
  }
  return error instanceof Error ? error.message : 'Practice was interrupted. Please try again.'
}

export default function App() {
  const [preferences] = useState(readPreferences)
  const [lesson, setLesson] = useState(() => {
    const lessonId = new URLSearchParams(window.location.search).get('lesson')
    return LESSONS.find((entry) => entry.id === lessonId)
      ?? LESSONS.find((entry) => entry.id === preferences.lessonId)
      ?? LESSONS[0]
  })
  const [phase, setPhase] = useState<Phase>('ready')
  const [tonic, setTonic] = useState(preferences.tonic ?? DEFAULT_TONIC)
  const [calibrated, setCalibrated] = useState(preferences.tonic !== null)
  const [drone, setDrone] = useState(preferences.drone)
  const [phraseIndex, setPhraseIndex] = useState(0)
  const [reference, setReference] = useState(lesson.phrase)
  const [trace, setTrace] = useState<TracePoint[]>([])
  const [playhead, setPlayhead] = useState<number | null>(null)
  const [finding, setFinding] = useState<Finding | null>(null)
  const [noteFeedback, setNoteFeedback] = useState<NoteFeedback[]>([])
  const [message, setMessage] = useState('Choose a lesson or tell the guru what you’d like to practice.')
  const [error, setError] = useState<string | null>(null)
  const [transcript, setTranscript] = useState('')
  const [voiceRecording, setVoiceRecording] = useState(false)
  const [voiceLocale, setVoiceLocale] = useState<SpeechLocale>(preferences.voiceLocale)
  const [speechCloudAllowed, setSpeechCloudAllowed] = useState(false)
  const currentPhrase = lesson.phrases?.[phraseIndex] ?? lesson.phrase

  const audio = useRef<AudioEngine | null>(null)
  const operation = useRef<AbortController | null>(null)
  const command = useRef<AbortController | null>(null)
  const endAttempt = useRef<(() => void) | null>(null)
  const drill = useRef<{ phrase: Phrase; slowed: boolean } | null>(null)
  const tonicValue = useRef(tonic)
  const droneEnabled = useRef(drone)

  useEffect(() => {
    savePreferences({ lessonId: lesson.id, tonic: calibrated ? tonic : null, drone, voiceLocale })
  }, [lesson.id, calibrated, tonic, drone, voiceLocale])

  useEffect(() => {
    function pauseOnExit() {
      const wasActive = Boolean(operation.current || command.current)
      operation.current?.abort()
      command.current?.abort()
      operation.current = null
      endAttempt.current = null
      audio.current?.dispose()
      audio.current = null
      if (wasActive) {
        setPhase('ready')
        setPlayhead(null)
        setMessage('Practice paused when you left the studio. Start again when you’re ready.')
      }
    }
    function pauseWhenHidden() {
      if (document.hidden) pauseOnExit()
    }
    document.addEventListener('visibilitychange', pauseWhenHidden)
    window.addEventListener('pagehide', pauseOnExit)
    return () => {
      document.removeEventListener('visibilitychange', pauseWhenHidden)
      window.removeEventListener('pagehide', pauseOnExit)
      operation.current?.abort()
      command.current?.abort()
      operation.current = null
      audio.current?.dispose()
      audio.current = null
    }
  }, [])

  function engine() {
    audio.current ??= new AudioEngine()
    return audio.current
  }

  async function say(text: string, signal: AbortSignal) {
    if (signal.aborted) throw abortError()
    setMessage(text)
    await speakGuru(text, { locale: 'en-IN', signal, audioContext: audio.current?.audioContext })
    if (signal.aborted) throw abortError()
  }

  function updateDrone(volume?: number) {
    audio.current?.setDrone(droneEnabled.current ? tonicValue.current : null, volume)
  }

  function runOperation(task: (signal: AbortSignal) => Promise<void>) {
    if (operation.current || command.current) return
    const owner = new AbortController()
    operation.current = owner
    setError(null)
    void (async () => {
      try {
        await task(owner.signal)
      } catch (failure) {
        if (operation.current === owner && !isAbort(failure)) {
          audio.current?.setDrone(null)
          setError(practiceError(failure))
          setMessage('You can try this step again when you’re ready.')
          setPhase('ready')
        }
      } finally {
        if (operation.current === owner) {
          audio.current?.stopCapture()
          endAttempt.current = null
          setPlayhead(null)
          operation.current = null
        }
      }
    })()
  }

  function run(task: (audioEngine: AudioEngine, signal: AbortSignal) => Promise<void>) {
    runOperation(async (signal) => {
      const audioEngine = engine()
      await audioEngine.unlock()
      if (signal.aborted) throw abortError()
      await task(audioEngine, signal)
    })
  }

  function stop() {
    const current = operation.current
    operation.current = null
    current?.abort()
    command.current?.abort()
    audio.current?.stopCapture()
    audio.current?.setDrone(null)
    endAttempt.current = null
    setPlayhead(null)
    setPhase('ready')
    setMessage('Practice paused. Start again whenever you’re ready.')
  }

  async function waitForPlayback(playback: Playback, audioEngine: AudioEngine, signal: AbortSignal, speed?: number, origin = 0) {
    let animation = 0
    const update = () => {
      setPlayhead(origin + Math.max(0, (audioEngine.currentTime - playback.startAt) * (speed ?? 1)))
      animation = requestAnimationFrame(update)
    }
    const cancel = () => playback.cancel()
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    if (speed !== undefined) update()
    try {
      await playback.finished
      if (signal.aborted) throw abortError()
    } finally {
      signal.removeEventListener('abort', cancel)
      cancelAnimationFrame(animation)
      if (speed !== undefined) setPlayhead(null)
    }
  }

  async function calibrate(audioEngine: AudioEngine, signal: AbortSignal) {
    setPhase('calibrating')
    audioEngine.setDrone(null)
    await say('Take an easy breath, then hum a comfortable Sa and hold it for two seconds.', signal)
    setMessage('Hum steadily when you see the microphone activate.')
    const frames: PitchFrame[] = []
    let captureError: unknown
    await audioEngine.startCapture({ onFrame: (frame) => frames.push(frame), onError: (failure) => { captureError = failure } })
    if (signal.aborted) throw abortError()
    const start = audioEngine.currentTime
    setMessage('Listening for your Sa. Hold your hum steady.')
    for (let elapsed = 0; elapsed < 6500; elapsed += 150) {
      if (captureError) throw captureError
      const recent = frames.filter((frame) => frame.time > audioEngine.currentTime - 2.2)
      const first = recent.find((frame) => frame.hz !== null)
      const accepted = audioEngine.currentTime - start > 1.4 && first && recent.at(-1)!.time - first.time > 1.3
        ? calibrateTonic(recent)
        : null
      if (accepted !== null) {
        audioEngine.stopCapture()
        tonicValue.current = accepted
        setTonic(accepted)
        setCalibrated(true)
        updateDrone()
        setMessage(`Your Sa is set to ${accepted.toFixed(1)} Hz.`)
        return true
      }
      await sleep(150, signal)
    }
    audioEngine.stopCapture()
    await say('I couldn’t find a steady Sa. Try humming again or set your Shruti with the tonic control.', signal)
    return false
  }

  async function practice(phrase: Phrase, audioEngine: AudioEngine, signal: AbortSignal, slowed = false) {
    setReference(phrase)
    setTrace([])
    setFinding(null)
    setNoteFeedback([])
    setPhase('listen')
    updateDrone()
    await say('Listen to the phrase, then sing it back after the count-in.', signal)
    const model = audioEngine.playPhrase(phrase, tonicValue.current)
    await waitForPlayback(model, audioEngine, signal, 1)

    setPhase('count-in')
    setMessage('Get ready. Sing on the beat after the second click.')
    audioEngine.setDrone(null)
    const frames: PitchFrame[] = []
    let captureError: unknown
    let attemptStart = Infinity
    let finish = () => {}
    let started = false
    let lastAnalysis = -Infinity
    await audioEngine.startCapture({
      onFrame: (frame) => {
        const time = frame.time - attemptStart
        if (time < 0 || time > phrase.duration + 0.3 || signal.aborted) return
        if (!started) {
          started = true
          setPhase('recording')
          setMessage('Your turn. Sing the phrase at the same pace.')
        }
        const relative = { ...frame, time }
        frames.push(relative)
        if (time - lastAnalysis >= 0.12) {
          lastAnalysis = time
          setTrace(analyzeTrace(frames, phrase, tonicValue.current))
        } else {
          setTrace((previous) => [...previous, tracePoint(relative, phrase, tonicValue.current)])
        }
        setPlayhead(time)
      },
      onError: (failure) => { captureError = failure; finish() },
    })
    if (signal.aborted) throw abortError()
    const interval = phrase.beatInterval ?? phrase.beats[1] ?? phrase.notes[0]?.end ?? 0.75
    const countIn = audioEngine.playCountIn(2, interval)
    attemptStart = countIn.startAt + 2 * interval
    await waitForPlayback(countIn, audioEngine, signal)
    const remaining = Math.max(0, attemptStart + phrase.duration + 0.42 - audioEngine.currentTime)
    await new Promise<void>((resolve, reject) => {
      const done = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', canceled)
        resolve()
      }
      const canceled = () => {
        clearTimeout(timer)
        reject(abortError())
      }
      const timer = setTimeout(done, 1000 * remaining)
      finish = done
      endAttempt.current = done
      signal.addEventListener('abort', canceled, { once: true })
      if (signal.aborted) canceled()
      else if (captureError) done()
    })
    endAttempt.current = null
    audioEngine.stopCapture()
    if (captureError) throw captureError
    setPlayhead(null)
    const { finding: result, notes } = analyzeAttemptReport(frames, phrase, tonicValue.current)
    setTrace(analyzeTrace(frames, phrase, tonicValue.current))
    setFinding(result)
    setNoteFeedback(notes)
    const needsCorrection = result.kind !== 'good' && result.kind !== 'insufficient'
    drill.current = null
    if (needsCorrection) {
      const segment = slicePhrase(phrase, result.start, result.end)
      drill.current = {
        phrase: { ...segment, title: segment.notes.map((note) => note.swara).join(' · ') },
        slowed,
      }
    }
    updateDrone()
    setPhase(needsCorrection ? 'correction' : 'feedback')
    await say(result.message, signal)
    if (drill.current) {
      const speed = slowed ? 1 : DRILL_SPEED
      const correction = audioEngine.playPhrase(drill.current.phrase, tonicValue.current, { speed })
      await waitForPlayback(correction, audioEngine, signal, speed, result.start)
      setPhase('feedback')
      setMessage('Try that slower segment when you’re ready.')
    }
  }

  function selectLesson(next: Lesson) {
    setLesson(next)
    setPhraseIndex(0)
    setReference(next.phrase)
    setTrace([])
    setFinding(null)
    setNoteFeedback([])
    setError(null)
    drill.current = null
    setPhase('ready')
    setMessage(`${next.title} is ready. Listen first or start a guided attempt.`)
  }

  function selectPhrase(index: number) {
    const phrase = lesson.phrases?.[index]
    if (operation.current || command.current || !phrase) return
    setPhraseIndex(index)
    setReference(phrase)
    setTrace([])
    setFinding(null)
    setNoteFeedback([])
    setError(null)
    drill.current = null
    setPhase('ready')
    setMessage(`${lesson.title}, ${phrase.title.toLowerCase()}. Listen first or start an attempt.`)
  }

  function start(next = lesson, index = phraseIndex) {
    run(async (audioEngine, signal) => {
      drill.current = null
      setPhase('speaking')
      if (!calibrated) {
        await say(`Vanakkam! Let’s start with ${next.title} and find a comfortable Shruti for you.`, signal)
        if (!await calibrate(audioEngine, signal)) {
          setPhase('ready')
          return
        }
      }
      await practice(next.phrases?.[index] ?? next.phrase, audioEngine, signal)
    })
  }

  function replay(slower = false) {
    const target = slower ? drill.current : null
    const phrase = target?.phrase ?? currentPhrase
    run(async (audioEngine, signal) => {
      setPhase('listen')
      updateDrone()
      setReference(phrase)
      setTrace([])
      setFinding(null)
      setNoteFeedback([])
      setMessage(slower ? 'Listen to the phrase at a slower tempo.' : 'Listen to the guru’s reference, then try it yourself.')
      const speed = slower && !target?.slowed ? DRILL_SPEED : 1
      await waitForPlayback(audioEngine.playPhrase(phrase, tonicValue.current, { speed }), audioEngine, signal, speed)
      setPhase('ready')
    })
  }

  function retry() {
    const target = drill.current
    if (!target) {
      start()
      return
    }
    const phrase = target.phrase
    const slowed = (time: number) => target.slowed ? time : time / DRILL_SPEED
    run((audioEngine, signal) => practice({
      ...phrase,
      duration: slowed(phrase.duration),
      notes: phrase.notes.map((note) => ({ ...note, start: slowed(note.start), end: slowed(note.end) })),
      curve: phrase.curve.map((point) => ({ ...point, time: slowed(point.time) })),
      beats: phrase.beats.map(slowed),
      beatInterval: phrase.beatInterval === undefined ? undefined : slowed(phrase.beatInterval),
    }, audioEngine, signal, true))
  }

  function calibrateOnly() {
    run(async (audioEngine, signal) => {
      await calibrate(audioEngine, signal)
      setPhase('ready')
    })
  }

  function respond(text: string) {
    runOperation(async (signal) => {
      setPhase('speaking')
      await say(text, signal)
      setPhase(finding ? 'feedback' : 'ready')
    })
  }

  function dispatch(text: string) {
    const intent = parseIntent(text, { lessonId: lesson.id, phase })
    if (intent.type === 'stop') {
      stop()
      return
    }
    if (operation.current) return
    const song = findSongCommand(text)
    if (song && (intent.type === 'start' || intent.type === 'clarify')) {
      selectLesson(song)
      start(song, 0)
      return
    }
    switch (intent.type) {
      case 'start': {
        const next = LESSONS.find((entry) => entry.id === intent.lessonId) ?? lesson
        if (next !== lesson) selectLesson(next)
        start(next, next === lesson ? phraseIndex : 0)
        break
      }
      case 'calibrate': calibrateOnly(); break
      case 'repeat': drill.current ? retry() : replay(); break
      case 'slower': replay(true); break
      case 'select-lesson': {
        const next = LESSONS.find((entry) => entry.id === intent.lessonId)
        if (next) {
          selectLesson(next)
          start(next, 0)
        }
        break
      }
      case 'ask': respond(intent.topic === 'feedback' && finding ? finding.message : HELP[intent.topic]); break
      case 'lyrics': {
        const requestedLesson = /thann[aā]n[eē]|தன்னானே|tamil|folk/i.test(text) ? LESSONS[1] : lesson
        respond(requestedLesson.id === 'tamil-folk'
          ? HELP.pronunciation
          : `The swaras in this phrase are ${(requestedLesson === lesson ? currentPhrase : requestedLesson.phrase).notes.map((note) => note.swara).join(', ')}.`)
        break
      }
      case 'clarify': respond(intent.message); break
    }
  }

  async function voice() {
    if (command.current) {
      command.current.abort()
      return
    }
    if (operation.current) return
    const owner = new AbortController()
    command.current = owner
    setVoiceRecording(true)
    setError(null)
    audio.current?.setDrone(null)
    setMessage('Listening for your spoken command.')
    try {
      // The tap can also unlock guided playback if the transcript starts a lesson.
      if (typeof AudioContext !== 'undefined') void engine().unlock().catch(() => undefined)
      const text = await recognizeCommand({ locale: voiceLocale, allowOnline: speechCloudAllowed, signal: owner.signal })
      command.current = null
      setVoiceRecording(false)
      setTranscript(text)
      dispatch(text)
    } catch (failure) {
      if (!isAbort(failure)) {
        setError(practiceError(failure))
        setMessage('You can dictate into the command field or type a request.')
      }
    } finally {
      if (command.current === owner) command.current = null
      setVoiceRecording(false)
    }
  }

  return <Studio
    lessons={LESSONS} lesson={lesson} phraseIndex={phraseIndex} phase={phase} tonic={tonic} calibrated={calibrated} drone={drone}
    reference={reference} trace={trace} playhead={playhead} finding={finding} noteFeedback={noteFeedback} message={message} error={error}
    transcript={transcript} voiceAvailable={isSpeechRecognitionAvailable()}
    voiceLabel="You can type a command or dictate into this field with Wispr Flow."
    voiceRecording={voiceRecording} speechCloudAllowed={speechCloudAllowed} voiceLocale={voiceLocale}
    onSelectLesson={(id) => {
      const next = LESSONS.find((entry) => entry.id === id)
      if (next && !operation.current && !command.current) selectLesson(next)
    }}
    onStart={() => start()} onReplay={() => replay()} onFinish={() => endAttempt.current?.()}
    onSelectPhrase={selectPhrase}
    onRetry={retry} onCalibrate={calibrateOnly} onStop={stop}
    onTonicChange={(hz) => {
      if (operation.current || command.current || !Number.isFinite(hz) || hz < MIN_SHRUTI_HZ || hz > MAX_SHRUTI_HZ) return
      tonicValue.current = hz
      setTonic(hz)
      setCalibrated(true)
      setTrace([])
      setFinding(null)
      setNoteFeedback([])
      drill.current = null
      updateDrone()
    }}
    onDroneToggle={() => {
      droneEnabled.current = !droneEnabled.current
      setDrone(droneEnabled.current)
      if (phase !== 'calibrating' && phase !== 'recording' && phase !== 'count-in' && !command.current) {
        if (operation.current) updateDrone()
        else run(async () => { updateDrone() })
      }
    }}
    onTranscriptChange={setTranscript} onSubmitCommand={() => dispatch(transcript)} onVoice={() => { void voice() }}
    onSpeechCloudChange={setSpeechCloudAllowed} onVoiceLocaleChange={setVoiceLocale}
  />
}
