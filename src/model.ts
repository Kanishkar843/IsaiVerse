export const MIN_SHRUTI_HZ = 65
export const MAX_SHRUTI_HZ = 440

export interface PitchPoint {
  time: number
  cents: number
}

export interface Note {
  swara: string
  cents: number
  start: number
  end: number
  vowel?: string
  syllable?: string
}

export interface Phrase {
  id: string
  title: string
  duration: number
  notes: Note[]
  curve: PitchPoint[]
  beats: number[]
  beatInterval?: number
}

export interface PitchFrame {
  time: number
  hz: number | null
  clarity: number
  rms: number
}

export interface TracePoint {
  time: number
  cents: number | null
  status: 'good' | 'near' | 'off' | 'uncertain'
}

export interface Finding {
  kind: 'flat' | 'sharp' | 'early' | 'late' | 'unstable' | 'missing' | 'short' | 'good' | 'insufficient'
  message: string
  start: number
  end: number
  swara?: string
  cents?: number
  seconds?: number
}

export interface Lesson {
  id: string
  title: string
  subtitle: string
  description: string
  script?: string
  bpm: number
  phrase: Phrase
  phrases?: readonly Phrase[]
  category?: 'Song' | 'Warm-up'
  aliases?: readonly string[]
  source?: { label: string; url?: string }
}

export type Phase = 'ready' | 'speaking' | 'calibrating' | 'listen' | 'count-in' | 'recording' | 'feedback' | 'correction'
