import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { UserGuideSheet } from '../UserGuideSheet';

describe('UserGuideSheet', () => {
  it('renders nothing when closed', () => {
    render(<UserGuideSheet open={false} onClose={vi.fn()} />);
    expect(
      screen.queryByRole('dialog', { name: /User guide/i })
    ).not.toBeInTheDocument();
  });

  it('renders all 8 plain-language guide steps when open and closes on Got it or Escape', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<UserGuideSheet open={true} onClose={onClose} />);

    expect(
      screen.getByRole('dialog', { name: /User guide/i })
    ).toBeInTheDocument();
    expect(screen.getByText('How to use TalkText')).toBeInTheDocument();

    const titles = [
      'Start reading speech',
      'Reply without speaking',
      'Fix a wrong word',
      'Delete one line or clear all',
      'Know when someone says your name',
      "Connect a friend's phone",
      'Make text easier to read',
      'Your privacy',
    ];
    for (const title of titles) {
      expect(screen.getByText(title)).toBeInTheDocument();
    }

    await user.click(screen.getByRole('button', { name: /^Got it$/i }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
