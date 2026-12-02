import { describe, expect, it } from 'vitest'
import { findSongCommand, SONGS } from './songbook'
import scores from './songbook.json'

describe('bundled songbook', () => {
  it('keeps every imported note in one of 30 teachable scores', () => {
    expect(SONGS).toHaveLength(30)
    expect(new Set(SONGS.map((song) => song.id)).size).toBe(30)
    for (const [index, song] of SONGS.entries()) {
      const phrases = song.phrases ?? []
      expect(phrases.flatMap((phrase) => phrase.notes)).toHaveLength(scores[index].notes.length)
      for (const phrase of phrases) {
        expect(phrase.notes[0].start).toBe(0)
        for (const [noteIndex, note] of phrase.notes.entries()) {
          expect(note.end).toBeGreaterThan(note.start)
          expect(note.end).toBeLessThanOrEqual(phrase.duration)
          if (noteIndex > 0) expect(note.start + 1e-4).toBeGreaterThanOrEqual(phrase.notes[noteIndex - 1].end)
        }
      }
    }
  })

  it('recognizes a titled practice request without matching unrelated requests', () => {
    expect(findSongCommand('Teach me Frere Jacques')?.title).toBe('Frère Jacques')
    expect(findSongCommand('What does Greensleeves mean?')).toBeUndefined()
  })
})
