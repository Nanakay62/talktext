import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { JoinSpeakerPage } from '../JoinSpeakerPage';

describe('JoinSpeakerPage', () => {
  it('pre-fills the 6-digit code from ?code=123456', () => {
    render(
      <MemoryRouter initialEntries={['/join?code=123456']}>
        <JoinSpeakerPage />
      </MemoryRouter>
    );

    const codeInput = screen.getByPlaceholderText('000000') as HTMLInputElement;
    expect(codeInput.value).toBe('123456');
  });

  it('renders an empty manual code field when no query param is given', () => {
    render(
      <MemoryRouter initialEntries={['/join']}>
        <JoinSpeakerPage />
      </MemoryRouter>
    );

    const codeInput = screen.getByPlaceholderText('000000') as HTMLInputElement;
    expect(codeInput.value).toBe('');
  });
});
