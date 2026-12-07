import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { usePreferences } from '../usePreferences';

describe('usePreferences theme-color splash handoff', () => {
  afterEach(() => {
    localStorage.clear();
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('keeps theme-color #4608AD while #adei-loader is mounted and updates after adei-loader-finished', () => {
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.content = '#4608AD';
    document.head.appendChild(meta);

    const loader = document.createElement('div');
    loader.id = 'adei-loader';
    document.body.appendChild(loader);

    const { result } = renderHook(() => usePreferences());
    act(() => {
      result.current.setTheme('light');
    });

    // While splash is visible, theme-color must stay #4608AD
    expect(meta.getAttribute('content')).toBe('#4608AD');

    // Once splash removes itself and fires adei-loader-finished, theme-color updates
    act(() => {
      loader.remove();
      window.dispatchEvent(new CustomEvent('adei-loader-finished'));
    });

    expect(meta.getAttribute('content')).toBe('#EDF2F8');
  });
});
