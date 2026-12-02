import { useEffect, useRef, type FormEvent } from 'react';
import {
  AudioLines, BookOpen, Headphones, Mic, Minus, Music2, Play, Plus,
  RotateCcw, Send, Settings2, Sparkles, Square, Timer, Volume2, Waves,
} from 'lucide-react';
import { MAX_SHRUTI_HZ, MIN_SHRUTI_HZ, type Finding, type Lesson, type Phase, type Phrase, type TracePoint } from '../model';
import type { SpeechLocale } from '../preferences';
import type { NoteFeedback as NoteResult } from '../audio/analysis';
import { LessonCatalog } from './LessonCatalog';
import { NoteFeedback } from './NoteFeedback';
import { PitchGraph } from './PitchGraph';
import { mountBackgroundVideo } from '../landing/background-video';
import studioPoster from '../landing/tabla-poster.webp';
import './studio.css';

export interface StudioProps {
  lessons: readonly Lesson[];
  lesson: Lesson;
  phraseIndex: number;
  phase: Phase;
  tonic: number;
  calibrated: boolean;
  drone: boolean;
  reference: Phrase;
  trace: readonly TracePoint[];
  playhead: number | null;
  finding: Finding | null;
  noteFeedback?: readonly NoteResult[];
  message: string;
  error: string | null;
  transcript: string;
  voiceAvailable: boolean;
  voiceLabel: string;
  voiceRecording: boolean;
  voiceLocale: SpeechLocale;
  speechCloudAllowed: boolean;
  onSelectLesson: (id: string) => void;
  onSelectPhrase: (index: number) => void;
  onStart: () => void;
  onReplay: () => void;
  onFinish: () => void;
  onRetry: () => void;
  onStop: () => void;
  onCalibrate: () => void;
  onTonicChange: (hz: number) => void;
  onDroneToggle: () => void;
  onTranscriptChange: (text: string) => void;
  onSubmitCommand: () => void;
  onVoice: () => void;
  onVoiceLocaleChange: (locale: SpeechLocale) => void;
  onSpeechCloudChange: (allowed: boolean) => void;
}

const PHASE_LABEL: Record<Phase, string> = {
  ready: 'Ready to practice',
  speaking: 'Guru speaking',
  calibrating: 'Listening to your Sa',
  listen: 'Listen to the guru',
  'count-in': 'Get ready to sing',
  recording: 'Listening to you',
  feedback: 'Attempt complete',
  correction: 'Slow demonstration',
};

function StudioHero({ motionAllowed }: { motionAllowed: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const motion = useRef<ReturnType<typeof mountBackgroundVideo> | null>(null);

  useEffect(() => {
    if (!video.current || !toggle.current) return;
    const controller = mountBackgroundVideo(video.current, toggle.current);
    motion.current = controller;
    return () => { controller.dispose(); motion.current = null; };
  }, []);

  useEffect(() => {
    motion.current?.setEnabled(motionAllowed);
  }, [motionAllowed]);

  return (
    <div className="studio-hero">
      <video ref={video} id="studio-hero-video" className="studio-hero-video" poster={studioPoster} muted loop playsInline preload="none" aria-hidden="true" tabIndex={-1} />
      <div className="studio-hero-copy">
        <span className="hero-kicker"><AudioLines size={16} aria-hidden="true" /> Voice practice studio</span>
        <h1>Practice with your AI guru</h1>
        <p>Listen to a phrase, sing it back, and see where each note lands.</p>
      </div>
      <button ref={toggle} type="button" className="studio-video-toggle" aria-controls="studio-hero-video" disabled={!motionAllowed} hidden>Play background video</button>
    </div>
  );
}

function CommandCard({ props, busy }: { props: StudioProps; busy: boolean }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (props.transcript.trim() && !busy && !props.voiceRecording) props.onSubmitCommand();
  }

  return (
    <section className="studio-card card-padding command-card" aria-labelledby="command-heading">
      <div className="card-icon-title">
        <Mic size={19} aria-hidden="true" />
        <h2 className="card-title" id="command-heading">Talk to your guru</h2>
      </div>
      <p className="card-copy">Ask for a lesson, lyric prompt, or a slower example.</p>
      <form className="command-form" onSubmit={submit}>
        <label htmlFor="guru-transcript" className="sr-only">Guru command or transcript</label>
        <input
          id="guru-transcript"
          value={props.transcript}
          onChange={(event) => props.onTranscriptChange(event.target.value)}
          placeholder="Teach me Carnatic music"
          autoComplete="off"
        />
        <button
          type="button"
          className="studio-button icon-button secondary"
          aria-label={props.voiceRecording ? 'Stop voice command' : 'Record voice command'}
          title={props.voiceRecording ? 'Stop voice command' : 'Record voice command'}
          data-recording={props.voiceRecording}
          disabled={!props.voiceRecording && (!props.voiceAvailable || busy)}
          onClick={props.onVoice}
        >
          {props.voiceRecording ? <Square size={16} aria-hidden="true" /> : <Mic size={17} aria-hidden="true" />}
        </button>
        <button
          type="submit"
          className="studio-button primary icon-button"
          aria-label="Send command"
          title="Send command"
          disabled={!props.transcript.trim() || busy || props.voiceRecording}
        >
          <Send size={16} aria-hidden="true" />
        </button>
      </form>
      <div className="command-settings">
        <label className="command-language">
          <span className="sr-only">Speech language</span>
          <select value={props.voiceLocale} onChange={(event) => props.onVoiceLocaleChange(event.target.value as SpeechLocale)} disabled={props.voiceRecording}>
            <option value="en-IN">English (India)</option>
            <option value="ta-IN">தமிழ்</option>
            <option value="hi-IN">हिन्दी</option>
          </select>
        </label>
        <label className="cloud-choice">
          <input type="checkbox" aria-describedby="dictation-privacy" checked={props.speechCloudAllowed} onChange={(event) => props.onSpeechCloudChange(event.target.checked)} disabled={props.voiceRecording} />
          Cloud dictation
        </label>
      </div>
      <p className="command-notice" role="status">{props.voiceLabel}</p>
      <p className="command-notice privacy-notice" id="dictation-privacy">
        Cloud dictation can send spoken commands to a speech service. Singing is processed on this device.
      </p>
    </section>
  );
}

function TuningCard({ props, busy }: { props: StudioProps; busy: boolean }) {
  const tuningLocked = busy || props.voiceRecording;
  const changeSteps = (steps: number) => props.onTonicChange(Math.min(MAX_SHRUTI_HZ, Math.max(MIN_SHRUTI_HZ, props.tonic * 2 ** (steps / 12))));
  const calibrating = props.phase === 'calibrating';

  return (
    <section className="studio-card card-padding tuning-card" aria-labelledby="tuning-heading">
      <div className="card-icon-title">
        <Settings2 size={19} aria-hidden="true" />
        <h2 className="card-title" id="tuning-heading">Shruti and tanpura</h2>
      </div>
      <div className="tuning-value">
        <span><strong>{Math.round(props.tonic)}</strong> <small>Hz</small></span>
        <span className="tuning-tag">{props.calibrated ? 'Your Sa' : 'Starting Sa'}</span>
      </div>
      <div className="tuning-controls">
        <button type="button" className="studio-button ghost icon-button" aria-label="Lower tonic one semitone" disabled={tuningLocked || props.tonic <= MIN_SHRUTI_HZ} onClick={() => changeSteps(-1)}>
          <Minus size={17} aria-hidden="true" />
        </button>
        <label htmlFor="tonic-range" className="sr-only">Shruti tonic frequency in hertz</label>
        <input id="tonic-range" type="range" min={MIN_SHRUTI_HZ} max={MAX_SHRUTI_HZ} value={Math.round(props.tonic)} disabled={tuningLocked} onChange={(event) => props.onTonicChange(event.target.valueAsNumber)} />
        <button type="button" className="studio-button ghost icon-button" aria-label="Raise tonic one semitone" disabled={tuningLocked || props.tonic >= MAX_SHRUTI_HZ} onClick={() => changeSteps(1)}>
          <Plus size={17} aria-hidden="true" />
        </button>
      </div>
      <button
        type="button"
        className="studio-button secondary calibrate-button"
        disabled={tuningLocked && !calibrating}
        onClick={calibrating ? props.onStop : props.onCalibrate}
      >
        {calibrating ? <Square size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
        {calibrating ? 'Stop calibration' : 'Calibrate with a hum'}
      </button>
      <div className="drone-row">
        <span className="drone-title"><Waves size={17} aria-hidden="true" /> Tanpura drone</span>
        <button type="button" className="toggle-switch" role="switch" aria-label="Tanpura drone" aria-checked={props.drone} onClick={props.onDroneToggle} disabled={calibrating || props.voiceRecording} />
      </div>
    </section>
  );
}

function PracticeCard({ props }: { props: StudioProps }) {
  const ready = props.phase === 'ready' || props.phase === 'feedback';
  const recording = props.phase === 'recording';
  const replayDisabled = !ready || props.voiceRecording;
  const activeLive = recording || props.phase === 'calibrating';
  const hasDrill = Boolean(props.finding && !['good', 'insufficient'].includes(props.finding.kind));
  const beat = props.reference.beatInterval ?? props.reference.beats[1] ?? props.reference.notes[0]?.end;
  const bpm = beat ? Math.round(60 / beat) : props.lesson.bpm;
  const parts = props.lesson.phrases ?? [props.lesson.phrase];
  const scriptLanguage = props.lesson.id === 'tamil-folk' ? 'ta' : undefined;
  const song = props.lesson.category === 'Song';
  const noteFeedback = props.noteFeedback ?? [];

  return (
    <section className="studio-card card-padding practice-card" aria-labelledby="practice-heading">
      <div className="card-head">
        <div>
          <h2 className="card-title practice-heading" id="practice-heading" tabIndex={-1}>{props.lesson.title}</h2>
          {song && <p className="lesson-origin">{props.lesson.subtitle}</p>}
          <div className="practice-meta">
            <span><Timer size={14} aria-hidden="true" /> {bpm} BPM</span>
            <span><Music2 size={14} aria-hidden="true" /> {props.reference.title}</span>
          </div>
        </div>
        <span className="phase-pill" role="status" data-live={activeLive}>{PHASE_LABEL[props.phase]}</span>
      </div>
      <p className="card-copy">{props.lesson.description}</p>
      {props.lesson.script && <p className="lesson-script" lang={scriptLanguage}>{props.lesson.script}</p>}
      {song && (
        <p className="lesson-script swara-script">
          <span className="sr-only">Swaras in this phrase </span>
          {props.reference.notes.map((note) => note.swara).join(' · ')}
        </p>
      )}
      {parts.length > 1 && (
        <nav className="phrase-navigation" aria-label="Song phrases">
          <label className="catalog-filter phrase-picker">
            <span className="sr-only">Practice phrase</span>
            <select value={props.phraseIndex} disabled={replayDisabled} onChange={(event) => props.onSelectPhrase(Number(event.target.value))}>
              {parts.map((part, index) => <option value={index} key={part.id}>{part.title} of {parts.length}</option>)}
            </select>
          </label>
          <button type="button" className="studio-button ghost" onClick={() => props.onSelectPhrase(props.phraseIndex - 1)} disabled={replayDisabled || props.phraseIndex === 0}>Previous phrase</button>
          <button type="button" className="studio-button ghost" onClick={() => props.onSelectPhrase(props.phraseIndex + 1)} disabled={replayDisabled || props.phraseIndex >= parts.length - 1}>Next phrase</button>
        </nav>
      )}
      <div className="practice-actions">
        {recording ? (
          <button type="button" className="studio-button primary" data-recording="true" onClick={props.onFinish}>
            <Square size={16} aria-hidden="true" /> Finish singing
          </button>
        ) : ready ? (
          <button type="button" className="studio-button primary" onClick={props.phase === 'feedback' ? props.onRetry : props.onStart} disabled={props.voiceRecording}>
            {props.phase === 'feedback' ? <RotateCcw size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
            {props.phase === 'feedback' ? (hasDrill ? 'Retry drill' : 'Try again') : 'Start lesson'}
          </button>
        ) : (
          <button type="button" className="studio-button primary" onClick={props.onStop}>
            <Square size={16} aria-hidden="true" /> Stop practice
          </button>
        )}
        <button type="button" className="studio-button ghost" onClick={props.onReplay} disabled={replayDisabled}>
          <Volume2 size={17} aria-hidden="true" /> Hear reference
        </button>
      </div>
      <div className="pitch-panel">
        <PitchGraph reference={props.reference} trace={props.trace} playhead={props.playhead} />
      </div>
      <div className="guru-note" role="status" aria-atomic="true" data-testid="guru-feedback">
        <Sparkles size={18} aria-hidden="true" />
        <div>
          <p className="feedback-label">{props.finding ? 'Guru feedback' : 'From your guru'}</p>
          <p>{props.message || props.finding?.message || 'Listen to the phrase, then follow the count-in and sing it back.'}</p>
          {props.finding && props.finding.message !== props.message && props.message && <p>{props.finding.message}</p>}
        </div>
      </div>
      {noteFeedback.length > 0 && <NoteFeedback notes={noteFeedback} />}
      {props.lesson.source && (
        <p className="lesson-source">
          {props.lesson.source.url
            ? <a href={props.lesson.source.url} target="_blank" rel="noreferrer">{props.lesson.source.label}</a>
            : props.lesson.source.label}
        </p>
      )}
    </section>
  );
}

export default function Studio(props: StudioProps) {
  const busy = props.phase !== 'ready' && props.phase !== 'feedback';
  const practice = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (window.location.hash === '#lesson-library') {
      const library = document.getElementById('lesson-library');
      document.getElementById('lesson-heading')?.focus({ preventScroll: true });
      library?.scrollIntoView({ block: 'start' });
    }
  }, []);

  useEffect(() => {
    if (props.phase === 'listen' && window.matchMedia('(max-width: 849px)').matches) {
      practice.current?.scrollIntoView({ block: 'start' });
    }
  }, [props.phase]);

  function openLesson(id: string) {
    props.onSelectLesson(id);
    requestAnimationFrame(() => {
      const heading = document.getElementById('practice-heading');
      heading?.focus({ preventScroll: true });
      if (window.matchMedia('(max-width: 849px)').matches) practice.current?.scrollIntoView({ block: 'start' });
      else heading?.scrollIntoView({ block: 'nearest' });
    });
  }

  return (
    <>
      <header className="studio-header">
        <div className="studio-header-inner">
          <a href="/" className="studio-brand" aria-label="IsaiVerse AI home">
            <span className="studio-mark"><AudioLines size={22} aria-hidden="true" /></span>
            <span>IsaiVerse <strong>AI</strong></span>
          </a>
          <div className="studio-header-actions">
            <a href="#lesson-library" className="library-link" onClick={() => document.getElementById('lesson-heading')?.focus({ preventScroll: true })}><BookOpen size={16} aria-hidden="true" /> Browse lessons</a>
            <span className="studio-status"><Headphones size={17} aria-hidden="true" /> <span>Headphones help</span></span>
          </div>
        </div>
      </header>
      <main className="studio-shell">
        <StudioHero motionAllowed={!busy && !props.voiceRecording} />
        <div className="studio-grid">
          <CommandCard props={props} busy={busy} />
          <div className="studio-main" ref={practice}>
            {props.error && <p className="error-note" role="alert">{props.error}</p>}
            <PracticeCard props={props} />
          </div>
          <TuningCard props={props} busy={busy} />
          <LessonCatalog lessons={props.lessons} lessonId={props.lesson.id} locked={busy || props.voiceRecording} onSelect={openLesson} />
        </div>
      </main>
    </>
  );
}
