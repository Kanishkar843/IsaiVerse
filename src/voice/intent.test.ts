import { describe, expect, it } from 'vitest';
import { parseIntent } from './intent';

describe('guru speech intents', () => {
  it.each([
    ['Teach me Carnatic music from the beginning.', { type: 'start' }],
    ['Can you show me sara lee very sigh?', { type: 'select-lesson', lessonId: 'sarali' }],
    ['Start sarali varese please', { type: 'select-lesson', lessonId: 'sarali' }],
    ['சரளி வரிசை ஆரம்பி', { type: 'select-lesson', lessonId: 'sarali' }],
    ['Tamil paatu solli kudu', { type: 'select-lesson', lessonId: 'tamil-folk' }],
    ['मुझे तमिल लोक गीत सिखाओ', { type: 'select-lesson', lessonId: 'tamil-folk' }],
    ['Shruthi set pannunga', { type: 'calibrate' }],
    ['Guru, shrew tea lagao', { type: 'calibrate' }],
    ['Shruti enna?', { type: 'ask', topic: 'shruti' }],
    ['What does ஸ்வரம் mean?', { type: 'ask', topic: 'swara' }],
    ['Ga maka kya hota hai?', { type: 'ask', topic: 'gamaka' }],
    ['Explain maya malava gola', { type: 'ask', topic: 'raga' }],
    ['मायामालवगौला क्या है?', { type: 'ask', topic: 'raga' }],
    ['பாடல் வரிகள்: மழை வரும் நேரம்', { type: 'lyrics', text: 'மழை வரும் நேரம்' }],
    ['Lyrics please', { type: 'lyrics' }],
    ['Phir se dheere gaa', { type: 'slower' }],
    ['மீண்டும் please', { type: 'repeat' }],
    ['Please stop?', { type: 'stop' }],
    ['Why was my Ga flat?', { type: 'ask', topic: 'pitch' }],
    ['What did I get wrong?', { type: 'ask', topic: 'feedback' }],
  ])('handles %s', (utterance, expected) => {
    expect(parseIntent(utterance)).toEqual(expected);
  });

  it('does not turn ambiguous, negated, or unsupported input into an action', () => {
    expect(parseIntent('Sarali Varisai or Tamil folk?').type).toBe('clarify');
    expect(parseIntent("Don't stop").type).toBe('clarify');
    expect(parseIntent('What vegetables do you like?').type).toBe('clarify');
    expect(parseIntent('Getting started with food').type).toBe('clarify');
    expect(parseIntent('').type).toBe('clarify');
  });

  it('uses lesson context for a reference to the current phrase', () => {
    expect(parseIntent('this one', { lessonId: 'sarali', phase: 'idle' })).toEqual({ type: 'start' });
    expect(parseIntent('yehi', { lessonId: 'tamil-folk', phase: 'feedback' })).toEqual({ type: 'repeat' });
  });
});
