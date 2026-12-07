import type { SavedPhrase, WordFix } from '../types/caption';

export const DEFAULT_QUICK_REPLIES = [
  'Say that again',
  'Slower, please',
  'Can you write it?',
  'Yes',
  'No',
  'Thank you',
] as const;

export const STORAGE_SAVED_PHRASES_KEY = 'talktext_saved_phrases';
export const STORAGE_WORD_FIXES_KEY = 'talktext_word_fixes';
export const STORAGE_NAME_ALERT_ENABLED_KEY = 'talktext_name_alert_enabled';
export const STORAGE_NAME_ALERT_NAMES_KEY = 'talktext_name_alert_names';
export const STORAGE_CAPTION_HISTORY_KEY = 'talktext_caption_history';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function makeLocalId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function loadSavedPhrases(): SavedPhrase[] {
  try {
    const raw = localStorage.getItem(STORAGE_SAVED_PHRASES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedPhrase =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.text === 'string' &&
        item.text.trim().length > 0
    );
  } catch {
    return [];
  }
}

export function saveSavedPhrases(phrases: SavedPhrase[]): void {
  try {
    localStorage.setItem(STORAGE_SAVED_PHRASES_KEY, JSON.stringify(phrases));
  } catch {
    // Ignore storage errors
  }
}

export function loadWordFixes(): WordFix[] {
  try {
    const raw = localStorage.getItem(STORAGE_WORD_FIXES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is WordFix =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.wrong === 'string' &&
        typeof item.correct === 'string' &&
        item.wrong.trim().length > 0 &&
        item.correct.trim().length > 0
    );
  } catch {
    return [];
  }
}

export function saveWordFixes(fixes: WordFix[]): void {
  try {
    localStorage.setItem(STORAGE_WORD_FIXES_KEY, JSON.stringify(fixes));
  } catch {
    // Ignore storage errors
  }
}

export function loadNameAlertEnabled(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_NAME_ALERT_ENABLED_KEY);
    if (raw === 'false') return false;
    if (raw === 'true') return true;
  } catch {
    // Ignore storage errors
  }
  return true;
}

export function saveNameAlertEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_NAME_ALERT_ENABLED_KEY, String(enabled));
  } catch {
    // Ignore storage errors
  }
}

export function loadAlertNamesText(): string {
  try {
    return localStorage.getItem(STORAGE_NAME_ALERT_NAMES_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveAlertNamesText(raw: string): void {
  try {
    localStorage.setItem(STORAGE_NAME_ALERT_NAMES_KEY, raw);
  } catch {
    // Ignore storage errors
  }
}

export function parseAlertNames(raw: string): string[] {
  return raw
    .split(/[,\n]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function containsAlertName(text: string, names: string[]): string | null {
  if (!text.trim() || names.length === 0) return null;

  for (const name of names) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    const pattern = new RegExp(
      `(?:^|[^\\p{L}\\p{N}_])(${escapeRegExp(trimmed)})(?=$|[^\\p{L}\\p{N}_])`,
      'iu'
    );
    if (pattern.test(text)) {
      return trimmed;
    }
  }
  return null;
}

export function applyWordFixes(text: string, fixes: WordFix[]): string {
  if (!text || fixes.length === 0) return text;

  const sorted = [...fixes]
    .filter((f) => f.wrong.trim().length > 0 && f.correct.trim().length > 0)
    .sort((a, b) => b.wrong.trim().length - a.wrong.trim().length);

  let next = text;
  for (const fix of sorted) {
    const wrong = fix.wrong.trim();
    const correct = fix.correct.trim();
    const pattern = new RegExp(
      `(^|[^\\p{L}\\p{N}_])(${escapeRegExp(wrong)})(?=$|[^\\p{L}\\p{N}_])`,
      'giu'
    );
    next = next.replace(pattern, (_match, prefix: string) => `${prefix}${correct}`);
  }
  return next;
}

export function serializeWordFixes(fixes: WordFix[]): string {
  return fixes
    .filter((f) => f.wrong.trim() && f.correct.trim())
    .map((f) => `${f.wrong.trim()} -> ${f.correct.trim()}`)
    .join('\n');
}

export function parseWordFixesText(
  raw: string
): Array<{ wrong: string; correct: string }> {
  const results: Array<{ wrong: string; correct: string }> = [];
  const lines = raw.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    let wrong = '';
    let correct = '';
    if (trimmed.includes('->')) {
      const idx = trimmed.indexOf('->');
      wrong = trimmed.slice(0, idx).trim();
      correct = trimmed.slice(idx + 2).trim();
    } else if (trimmed.includes('=')) {
      const idx = trimmed.indexOf('=');
      wrong = trimmed.slice(0, idx).trim();
      correct = trimmed.slice(idx + 1).trim();
    } else if (trimmed.includes('\t')) {
      const idx = trimmed.indexOf('\t');
      wrong = trimmed.slice(0, idx).trim();
      correct = trimmed.slice(idx + 1).trim();
    }

    if (wrong && correct) {
      results.push({ wrong, correct });
    }
  }
  return results;
}

export function clearCaptionHistoryStorage(): void {
  try {
    localStorage.removeItem(STORAGE_CAPTION_HISTORY_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function clearAllPhoneData(): void {
  try {
    localStorage.removeItem(STORAGE_SAVED_PHRASES_KEY);
    localStorage.removeItem(STORAGE_WORD_FIXES_KEY);
    localStorage.removeItem(STORAGE_NAME_ALERT_ENABLED_KEY);
    localStorage.removeItem(STORAGE_NAME_ALERT_NAMES_KEY);
    localStorage.removeItem(STORAGE_CAPTION_HISTORY_KEY);
  } catch {
    // Ignore storage errors
  }
}
