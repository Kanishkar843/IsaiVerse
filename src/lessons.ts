import type { Lesson, Note, Phrase, PitchPoint } from './model'
import { SONGS } from './songbook'

const swaras = {
  Sa: [0, 'a'], Ri: [100, 'i'], Ga: [400, 'a'], Ma: [500, 'a'],
  Pa: [700, 'a'], Dha: [800, 'a'], Ni: [1100, 'i'], 'Sa′': [1200, 'a'],
} as const

type Swara = keyof typeof swaras
type Step = [Swara, beats: number, vowel?: string, syllable?: string]

function createPhrase(
  id: string,
  title: string,
  bpm: number,
  steps: Step[],
  ornaments: Partial<Record<number, [fraction: number, centsFromNote: number][]>> = {},
): Phrase {
  const secondsPerBeat = 60 / bpm
  let duration = 0
  const notes: Note[] = []
  const curve: PitchPoint[] = []

  for (const [index, [swara, beats, vowel, syllable]] of steps.entries()) {
    const [cents, swaraVowel] = swaras[swara]
    const length = beats * secondsPerBeat
    const note = { swara, cents, start: duration, end: duration + length, vowel: vowel ?? swaraVowel, syllable }
    const motion = ornaments[index] ?? []
    notes.push(note)
    curve.push({ time: note.start, cents })
    for (const [fraction, offset] of motion) {
      curve.push({ time: note.start + length * fraction, cents: cents + offset })
    }
    curve.push({ time: note.end - 0.008, cents })
    duration = note.end
  }
  curve.push({ time: duration, cents: notes[notes.length - 1].cents })

  return {
    id, title, duration, notes, curve,
    beats: Array.from({ length: Math.round(duration / secondsPerBeat) }, (_, index) => index * secondsPerBeat),
  }
}

export const LESSONS: Lesson[] = [
  {
    id: 'sarali',
    category: 'Warm-up',
    title: 'Sarali Varisai',
    subtitle: 'Carnatic foundations',
    description: 'Sing Sa, Ri, Ga, Ma and Pa in Mayamalavagowla, with one swara per beat.',
    script: 'Sa · Ri · Ga · Ma · Pa',
    bpm: 80,
    phrase: createPhrase('sarali-ascending', 'Sa to Pa', 80, [
      ['Sa', 1], ['Ri', 1], ['Ga', 1], ['Ma', 1], ['Pa', 1],
    ]),
  },
  {
    id: 'tamil-folk',
    category: 'Warm-up',
    title: 'Thannane',
    subtitle: 'Tamil folk-style phrase',
    description: 'Try a short Tamil folk-style refrain with a gentle slide into Ga and a return to Sa.',
    script: 'தன்னானே தானே · Thannānē thānē',
    bpm: 72,
    phrase: createPhrase('thannane', 'Thannane thane', 72, [
      ['Sa', 1, 'a', 'Than'], ['Ga', 1, 'a', 'Naa'], ['Pa', 1, 'e', 'Ne'], ['Ga', 1, 'a', 'Thaa'], ['Sa', 1, 'e', 'Ne'],
    ], { 1: [[0.03, -120], [0.14, -115], [0.34, 35], [0.52, 0]], 3: [[0.04, 105], [0.30, 0]] }),
  },
  ...SONGS,
]
