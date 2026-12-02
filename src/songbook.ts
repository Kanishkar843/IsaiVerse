import type { Lesson, Note, Phrase } from './model'
import scores from './songbook.json'

const SWARAS = ['Sa', 'Ri₁', 'Ri₂', 'Ga₂', 'Ga₃', 'Ma₁', 'Ma₂', 'Pa', 'Dha₁', 'Dha₂', 'Ni₂', 'Ni₃']
const VOWELS = ['a', 'i', 'i', 'a', 'a', 'a', 'a', 'a', 'a', 'a', 'i', 'i']
const SOURCE = 'https://dataverse.lib.virginia.edu/api/access/datafile/'

function normalize(text: string) {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function makeNote([begin, beats, semitone]: number[], origin: number, interval: number): Note {
  const degree = (semitone + 120) % 12
  const octave = Math.floor(semitone / 12)
  const swara = SWARAS[degree] + (octave < 0 ? '↓' : octave > 0 ? '′' : '')
  return { swara, cents: semitone * 100, start: (begin - origin) * interval,
    end: (begin - origin + beats) * interval, vowel: VOWELS[degree], syllable: SWARAS[degree].replace(/[₁₂₃]/gu, '') }
}

function makePhrases(score: (typeof scores)[number], id: string, bpm: number): Phrase[] {
  const groups: number[][][] = []
  let group: number[][] = []
  for (const note of score.notes) {
    const [begin, duration] = note
    const previous = group.at(-1)
    if (previous && (group.length >= 10 || begin + duration - group[0][0] > 8.001 || begin - previous[0] - previous[1] > 2)) {
      groups.push(group)
      group = []
    }
    group.push(note)
  }
  if (group.length) groups.push(group)

  const beatInterval = 60 / bpm
  return groups.map((steps, index) => {
    const notes = steps.map((step) => makeNote(step, steps[0][0], beatInterval))
    const duration = notes[notes.length - 1].end
    const curve = notes.flatMap(({ start, end, cents }) => [
      { time: start, cents }, { time: Math.max(start, end - 0.008), cents },
    ])
    curve.push({ time: duration, cents: notes[notes.length - 1].cents })
    const beats = Array.from({ length: Math.ceil(duration / beatInterval - 1e-5) }, (_, beat) => beat * beatInterval)
    return { id: `${id}-${index + 1}`, title: `Phrase ${index + 1}`, duration, notes, curve, beats, beatInterval }
  })
}

export const SONGS: Lesson[] = scores.map((score) => {
  const id = normalize(score.title).replaceAll(' ', '-')
  const bpm = score.notes.some(([, duration]) => duration < 0.46) ? 68 : 80
  const phrases = makePhrases(score, id, bpm)
  return {
    id, title: score.title, subtitle: score.origin, bpm, category: 'Song',
    description: 'Learn the melody in swaras, one short phrase at a time.',
    phrase: phrases[0], phrases,
    source: { label: `Public Domain Song Anthology${score.composer ? ` · ${score.composer}` : ''}`, url: `${SOURCE}${score.fileId}` },
  }
})

export function findSongCommand(text: string) {
  const command = normalize(text.slice(0, 180))
  const teaching = /\b(?:teach|sing|start|play|learn|practice|sikhao|solli kudu)\b/u.test(command)
  return SONGS.find((song) => {
    const title = normalize(song.title)
    return command === title || (teaching && ` ${command} `.includes(` ${title} `))
  })
}
