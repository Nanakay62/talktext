import { describe, expect, it } from 'vitest';
import { formatCaptionSentence } from '../sentenceFormatter';

describe('formatCaptionSentence', () => {
  it('adds a question mark to spoken WH questions', () => {
    expect(formatCaptionSentence('What are you saying')).toBe('What are you saying?');
    expect(formatCaptionSentence('where is the meeting')).toBe('Where is the meeting?');
    expect(formatCaptionSentence('how did you get here')).toBe('How did you get here?');
  });

  it('adds a question mark to auxiliary-inverted questions and tag questions', () => {
    expect(formatCaptionSentence('can you hear me')).toBe('Can you hear me?');
    expect(formatCaptionSentence('have you eaten')).toBe('Have you eaten?');
    expect(formatCaptionSentence("don't you remember")).toBe("Don't you remember?");
    expect(formatCaptionSentence('you are coming abi')).toBe('You are coming abi?');
    expect(formatCaptionSentence('we are starting now, right')).toBe('We are starting now, right?');
  });

  it('keeps imperatives and exclamations as statements ending with a period', () => {
    expect(formatCaptionSentence('have a safe trip')).toBe('Have a safe trip.');
    expect(formatCaptionSentence("don't worry about it")).toBe("Don't worry about it.");
    expect(formatCaptionSentence('do your best')).toBe('Do your best.');
    expect(formatCaptionSentence('what a lovely dress')).toBe('What a lovely dress.');
  });

  it('capitalizes standalone I contractions and handles multi-sentence utterances', () => {
    expect(formatCaptionSentence("i think i'm ready. shall we go")).toBe(
      "I think I'm ready. Shall we go?",
    );
    expect(formatCaptionSentence('  i will call you later  ')).toBe('I will call you later.');
  });

  it('preserves existing terminal punctuation and handles empty input', () => {
    expect(formatCaptionSentence('')).toBe('');
    expect(formatCaptionSentence('   ')).toBe('');
    expect(formatCaptionSentence('hello there!')).toBe('Hello there!');
    expect(formatCaptionSentence('really?')).toBe('Really?');
  });
});
