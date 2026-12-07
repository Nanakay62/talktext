import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyWordFixes,
  clearAllPhoneData,
  containsAlertName,
  loadAlertNamesText,
  loadNameAlertEnabled,
  loadSavedPhrases,
  loadWordFixes,
  parseAlertNames,
  parseWordFixesText,
  saveAlertNamesText,
  saveNameAlertEnabled,
  saveSavedPhrases,
  saveWordFixes,
  serializeWordFixes,
  STORAGE_CAPTION_HISTORY_KEY,
} from '../localData';

describe('localData helpers', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('matches alert names case-insensitively on whole words only', () => {
    const names = parseAlertNames('Adei, Adjoa\nAba');
    expect(names).toEqual(['Adei', 'Adjoa', 'Aba']);

    expect(containsAlertName('Hello adei, can you hear me?', names)).toBe('Adei');
    expect(containsAlertName('ADJOA! Look here.', names)).toBe('Adjoa');
    expect(containsAlertName('We visited Madeira yesterday.', names)).toBeNull();
    expect(containsAlertName('Abandon the plan', names)).toBeNull();
  });

  it('applies word fixes case-insensitively on whole words and respects longer phrases first', () => {
    const fixes = [
      { id: '1', wrong: 'a day', correct: 'Adei' },
      { id: '2', wrong: 'day', correct: 'morning' },
      { id: '3', wrong: 'macaroni', correct: 'Makola' },
    ];

    const output = applyWordFixes(
      'Good DAY, A Day went to MACARONI market on Monday.',
      fixes
    );
    expect(output).toBe(
      'Good morning, Adei went to Makola market on Monday.'
    );
  });

  it('serializes and parses word fixes text files cleanly', () => {
    const serialized = serializeWordFixes([
      { id: '1', wrong: 'a day', correct: 'Adei' },
      { id: '2', wrong: 'macaroni', correct: 'Makola' },
    ]);
    expect(serialized).toBe('a day -> Adei\nmacaroni -> Makola');

    const parsed = parseWordFixesText(
      `# Comment\n\n${serialized}\nsome = thing\n`
    );
    expect(parsed).toEqual([
      { wrong: 'a day', correct: 'Adei' },
      { wrong: 'macaroni', correct: 'Makola' },
      { wrong: 'some', correct: 'thing' },
    ]);
  });

  it('clears all phone data including saved phrases, word fixes, name list, and history', () => {
    saveSavedPhrases([{ id: 'p1', text: 'Wait a minute' }]);
    saveWordFixes([{ id: 'f1', wrong: 'foo', correct: 'bar' }]);
    saveNameAlertEnabled(true);
    saveAlertNamesText('Adei');
    localStorage.setItem(STORAGE_CAPTION_HISTORY_KEY, '[]');

    clearAllPhoneData();

    expect(loadSavedPhrases()).toEqual([]);
    expect(loadWordFixes()).toEqual([]);
    expect(loadAlertNamesText()).toBe('');
    expect(loadNameAlertEnabled()).toBe(true);
    expect(localStorage.getItem(STORAGE_CAPTION_HISTORY_KEY)).toBeNull();
  });
});
