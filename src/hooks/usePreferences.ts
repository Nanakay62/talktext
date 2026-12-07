import { useEffect, useState } from 'react';
import type {
  SpeechEnginePreference,
  SpeechLang,
  ThemePreference,
} from '../types/caption';

export const MIN_CAPTION_SIZE = 28;
export const MAX_CAPTION_SIZE = 56;
export const STEP_CAPTION_SIZE = 4;

const STORAGE_SIZE_KEY = 'talktext_caption_size';
const STORAGE_LANG_KEY = 'talktext_speech_lang';
const STORAGE_ENGINE_KEY = 'talktext_speech_engine';
const STORAGE_THEME_KEY = 'talktext_theme';
const STORAGE_REDUCE_TRANSPARENCY_KEY = 'talktext_reduce_transparency';

function readInitialFontSize(): number {
  try {
    const raw = Number(localStorage.getItem(STORAGE_SIZE_KEY));
    if (
      Number.isFinite(raw) &&
      raw >= MIN_CAPTION_SIZE &&
      raw <= MAX_CAPTION_SIZE
    ) {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 32;
}

function readInitialLang(): SpeechLang {
  try {
    const raw = localStorage.getItem(STORAGE_LANG_KEY);
    if (raw === 'en-GH' || raw === 'en-US' || raw === 'en-GB') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 'en-GH';
}

function readInitialSpeechEngine(): SpeechEnginePreference {
  try {
    const raw = localStorage.getItem(STORAGE_ENGINE_KEY);
    if (raw === 'auto' || raw === 'browser') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 'auto';
}

function readInitialTheme(): ThemePreference {
  try {
    const raw = localStorage.getItem(STORAGE_THEME_KEY);
    if (raw === 'system' || raw === 'light' || raw === 'dark') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 'system';
}

function readInitialReduceTransparency(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_REDUCE_TRANSPARENCY_KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  } catch {
    // Ignore storage errors
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-reduced-transparency: reduce)').matches;
  }
  return false;
}

function resolveSystemTheme(): 'light' | 'dark' {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches
      ? 'light'
      : 'dark';
  }
  return 'dark';
}

export function usePreferences() {
  const [fontSize, setFontSize] = useState<number>(readInitialFontSize);
  const [lang, setLang] = useState<SpeechLang>(readInitialLang);
  const [speechEngine, setSpeechEngine] = useState<SpeechEnginePreference>(
    readInitialSpeechEngine
  );
  const [theme, setTheme] = useState<ThemePreference>(readInitialTheme);
  const [reduceTransparency, setReduceTransparency] = useState<boolean>(
    readInitialReduceTransparency
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SIZE_KEY, String(fontSize));
    } catch {
      // Ignore storage errors
    }
  }, [fontSize]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_LANG_KEY, lang);
    } catch {
      // Ignore storage errors
    }
  }, [lang]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_ENGINE_KEY, speechEngine);
    } catch {
      // Ignore storage errors
    }
  }, [speechEngine]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_THEME_KEY, theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_REDUCE_TRANSPARENCY_KEY,
        String(reduceTransparency)
      );
    } catch {
      // Ignore storage errors
    }
  }, [reduceTransparency]);

  useEffect(() => {
    const apply = () => {
      const resolved = theme === 'system' ? resolveSystemTheme() : theme;
      document.documentElement.setAttribute('data-theme', resolved);
      document.documentElement.setAttribute(
        'data-reduce-transparency',
        String(reduceTransparency)
      );
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta && !document.getElementById('adei-loader')) {
        themeMeta.setAttribute(
          'content',
          resolved === 'light' ? '#EDF2F8' : '#090E19'
        );
      }
    };

    apply();
    window.addEventListener('adei-loader-finished', apply);

    if (
      theme === 'system' &&
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function'
    ) {
      const mql = window.matchMedia('(prefers-color-scheme: light)');
      mql.addEventListener('change', apply);
      return () => {
        mql.removeEventListener('change', apply);
        window.removeEventListener('adei-loader-finished', apply);
      };
    }

    return () => {
      window.removeEventListener('adei-loader-finished', apply);
    };
  }, [reduceTransparency, theme]);

  return {
    fontSize,
    setFontSize,
    lang,
    setLang,
    speechEngine,
    setSpeechEngine,
    theme,
    setTheme,
    reduceTransparency,
    setReduceTransparency,
  };
}
