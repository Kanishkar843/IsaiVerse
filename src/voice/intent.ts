import { musicVocabulary } from './vocabulary';

type LessonId = 'sarali' | 'tamil-folk';
type Topic = 'shruti' | 'swara' | 'gamaka' | 'raga' | 'pitch' | 'rhythm' | 'pronunciation' | 'sarali' | 'feedback';

export type IntentContext = { lessonId?: LessonId; phase?: string };

export type Intent =
  | { type: 'start'; lessonId?: LessonId }
  | { type: 'repeat' | 'slower' | 'calibrate' | 'stop' }
  | { type: 'select-lesson'; lessonId: LessonId }
  | { type: 'lyrics'; text?: string }
  | { type: 'ask'; topic: Topic }
  | { type: 'clarify'; message: string };

function normalize(text: string): string {
  return text.normalize('NFKD').toLowerCase()
    .replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, '$1')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

function phoneticKey(text: string): string {
  return text.replace(/\s/g, '')
    .replace(/sh|ṣ/g, 's').replace(/([tdkgbp])h/g, '$1')
    .replace(/w/g, 'v').replace(/q/g, 'k')
    .replace(/(\w)\1+/g, '$1');
}

function editDistance(source: string, target: string): number {
  let previous = Array.from({ length: target.length + 1 }, (_, index) => index);
  for (let row = 1; row <= source.length; row += 1) {
    const current = [row];
    for (let col = 1; col <= target.length; col += 1) {
      const substitute = previous[col - 1] + Number(source[row - 1] !== target[col - 1]);
      current[col] = Math.min(current[col - 1] + 1, previous[col] + 1, substitute);
    }
    previous = current;
  }
  return previous[target.length];
}

function containsPhrase(text: string, expected: string): boolean {
  return (` ${text} `).includes(` ${expected} `);
}

const dictionary = Object.entries(musicVocabulary).map(([term, variants]) => ({
  term,
  aliases: [term, ...variants].map(normalize),
  phonetics: [...new Set([term, ...variants].map(normalize)
    .filter((alias) => /^[a-z ]+$/.test(alias)).map(phoneticKey))],
}));

function musicTerms(text: string): Set<string> {
  const words = text.split(' ');
  const candidates = new Set<string>();
  for (let start = 0; start < words.length; start += 1) {
    for (let end = start + 1; end <= Math.min(start + 4, words.length); end += 1) {
      const group = words.slice(start, end).join(' ');
      if (/^[a-z ]+$/.test(group)) candidates.add(phoneticKey(group));
    }
  }
  const found = new Set<string>();
  for (const { term, aliases, phonetics } of dictionary) {
    const exact = aliases.some((alias) => containsPhrase(text, alias));
    const fuzzy = [...candidates].some((candidate) => phonetics.some((alias) => {
      const edits = alias.length >= 10 ? 2 : alias.length >= 6 ? 1 : 0;
      return Math.abs(alias.length - candidate.length) <= edits
        && editDistance(alias, candidate) <= edits;
    }));
    if (exact || fuzzy) found.add(term);
  }
  return found;
}

const secondaryTopic: { topic: Topic; cues: string[] }[] = [
  { topic: 'pitch', cues: ['pitch', 'flat', 'sharp', 'off key', 'पिच', 'பிட்ச்'] },
  { topic: 'rhythm', cues: ['rhythm', 'beat', 'timing', 'taal', 'tala', 'lay', 'लय', 'ताल', 'தாளம்'] },
  { topic: 'pronunciation', cues: ['pronunciation', 'pronounce', 'uchcharan', 'उच्चारण', 'உச்சரிப்பு'] },
];

export function parseIntent(input: string, context: IntentContext = {}): Intent {
  const text = normalize(input.slice(0, 500));
  const has = (...cues: string[]) => cues.some((cue) => containsPhrase(text, normalize(cue)));
  const terms = musicTerms(text);
  const explanation = has('what', 'how', 'why', 'meaning', 'explain', 'tell me about',
    'kya hai', 'kaise', 'kyun', 'kya hota hai', 'enna', 'na enna', 'eppadi', 'என்ன', 'எப்படி', 'क्या है', 'कैसे');
  const question = explanation || /\?\s*$/.test(input);
  const sarali = terms.has('Sarali Varisai') || has('sarali');
  const folk = has('tamil folk', 'folk song', 'folk phrase', 'tamil devotional', 'tamil song',
    'tamil paatu', 'tamil pattu', 'தமிழ் பாடல்', 'நாட்டுப்புற பாடல்', 'तमिल लोक गीत', 'tamil lok geet', 'thannane', 'தன்னானே');

  if (!text) return { type: 'clarify', message: 'Say or type a practice request.' };
  if (has('do not', 'don t', 'dont', 'no need', 'வேண்டாம்', 'मत करो')) {
    return { type: 'clarify', message: 'What would you like to practise next?' };
  }
  if (has('stop', 'cancel', 'pause', 'niruthu', 'band karo', 'ruk jao', 'நிறுத்து', 'रुको', 'बंद करो')
    && !/^(what|how|why) /.test(text)) return { type: 'stop' };
  if (has('lyrics', 'lyric', 'words to', 'paatu varigal', 'song words', 'பாடல் வரிகள்', 'गीत के बोल', 'gaane ke bol')) {
    const supplied = input.match(/[:：]\s*(.+)$/s)?.[1]?.trim();
    return supplied ? { type: 'lyrics', text: supplied.slice(0, 500) } : { type: 'lyrics' };
  }
  if (question) {
    if (terms.has('Shruti')) return { type: 'ask', topic: 'shruti' };
    if (terms.has('Swara')) return { type: 'ask', topic: 'swara' };
    if (terms.has('Gamaka')) return { type: 'ask', topic: 'gamaka' };
    if (terms.has('Mayamalavagowla') || has('raga', 'ragam', 'raag', 'राग', 'ராகம்')) return { type: 'ask', topic: 'raga' };
    if (sarali && !folk && explanation) return { type: 'ask', topic: 'sarali' };
    const matchedTopic = secondaryTopic.find(({ cues }) => has(...cues));
    if (matchedTopic) return { type: 'ask', topic: matchedTopic.topic };
    if (has('mistake', 'wrong', 'feedback', 'how did i do', 'enna thappu', 'kya galti')) return { type: 'ask', topic: 'feedback' };
  }
  if (has('slower', 'slowly', 'slow down', 'medhuva', 'methuva', 'mella', 'dheere', 'dhire', 'மெதுவாக', 'धीरे')) return { type: 'slower' };
  if (has('repeat', 'retry', 'try again', 'once more', 'one more time', 'again', 'innoru vaati', 'marubadi', 'meendum',
    'phir se', 'dobara', 'மீண்டும்', 'மறுபடியும்', 'फिर से', 'दोबारा')) return { type: 'repeat' };
  if (has('calibrate', 'set my sa', 'find my sa', 'set sa', 'set tonic', 'find my tonic')
    || (terms.has('Shruti') && has('set', 'find', 'adjust', 'change', 'choose', 'podu', 'maathu', 'lagao', 'बदल', 'அமை'))) {
    return { type: 'calibrate' };
  }
  if (sarali && folk) return { type: 'clarify', message: 'Which lesson shall we start, Sarali Varisai or Tamil Folk?' };
  if (sarali || folk) return { type: 'select-lesson', lessonId: sarali ? 'sarali' : 'tamil-folk' };
  if (has('start', 'begin', 'beginning', 'teach me', 'learn carnatic', 'beginner', 'from basics', 'from scratch',
    'solli kudu', 'kathukanum', 'aarambikkalam', 'shuru', 'sikhao', 'seekhna hai', 'सिखाओ', 'शुरू', 'கற்றுக்கொடு', 'ஆரம்பி')) {
    if (context.lessonId === 'tamil-folk' && has('carnatic', 'karnatak', 'கர்நாடக', 'कर्नाटक')) {
      return { type: 'start', lessonId: 'sarali' };
    }
    return { type: 'start' };
  }
  if (terms.has('Mayamalavagowla')) return { type: 'ask', topic: 'raga' };
  if (context.lessonId && has('this one', 'same one', 'this phrase', 'idhu', 'yehi')) {
    return { type: context.phase === 'ready' || context.phase === 'idle' ? 'start' : 'repeat' };
  }
  return { type: 'clarify', message: 'Try “Start Sarali Varisai”, “Find my Shruti”, or “Repeat it slower”.' };
}
