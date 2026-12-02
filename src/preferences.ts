import { MAX_SHRUTI_HZ, MIN_SHRUTI_HZ, type Lesson } from './model'

export type SpeechLocale = 'en-IN' | 'ta-IN' | 'hi-IN'

export interface Preferences {
  lessonId: Lesson['id']
  tonic: number | null
  drone: boolean
  voiceLocale: SpeechLocale
}

const STORAGE_KEY = 'isaiverse.preferences.v1'
const defaults: Preferences = { lessonId: 'sarali', tonic: null, drone: true, voiceLocale: 'en-IN' }

export function readPreferences(): Preferences {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (!saved || typeof saved !== 'object') return defaults

    const record = saved as Record<string, unknown>
    return {
      lessonId: typeof record.lessonId === 'string' && /^[a-z0-9-]{1,80}$/u.test(record.lessonId) ? record.lessonId : defaults.lessonId,
      tonic: typeof record.tonic === 'number' && record.tonic >= MIN_SHRUTI_HZ && record.tonic <= MAX_SHRUTI_HZ ? record.tonic : null,
      drone: typeof record.drone === 'boolean' ? record.drone : defaults.drone,
      voiceLocale: record.voiceLocale === 'ta-IN' || record.voiceLocale === 'hi-IN' ? record.voiceLocale : defaults.voiceLocale,
    }
  } catch {
    return defaults
  }
}

export function savePreferences({ lessonId, tonic, drone, voiceLocale }: Preferences) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ lessonId, tonic, drone, voiceLocale }))
  } catch {
    // Private browsing and disabled storage still allow the lesson to run.
  }
}
