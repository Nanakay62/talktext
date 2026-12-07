import { describe, expect, it } from 'vitest';
import type { Room } from '../../types/caption';
import { TurnCoordinator } from '../micCoordinator';

function makeRoom(overrides: Partial<Room> = {}): Room {
  return {
    id: 'room-1',
    code: '123456',
    reader_id: 'reader-1',
    created_at: new Date().toISOString(),
    ended_at: null,
    active_speaker_id: null,
    active_speaker_name: null,
    turn_started_at: null,
    turn_expires_at: null,
    ...overrides,
  };
}

describe('TurnCoordinator (atomic single-speaker floor control)', () => {
  it('blocks other speakers while an active turn is held and unblocks when cleared', () => {
    const coord = new TurnCoordinator();
    const futureIso = new Date(10_000 + 15_000).toISOString();

    coord.syncFromRoom(
      makeRoom({
        active_speaker_id: 'speaker-1',
        active_speaker_name: 'Ama',
        turn_expires_at: futureIso,
      }),
      10_000
    );

    expect(coord.getActiveTurn(12_000)?.speakerName).toBe('Ama');
    expect(coord.canUserSpeak('speaker-1', 12_000)).toBe(true);
    expect(coord.canUserSpeak('speaker-2', 12_000)).toBe(false);

    // Reader ends turn
    coord.clearTurn();
    expect(coord.getActiveTurn(12_000)).toBeNull();
    expect(coord.canUserSpeak('speaker-2', 12_000)).toBe(true);
  });

  it('automatically expires a turn if the active speaker disconnects past turn_expires_at', () => {
    const coord = new TurnCoordinator();
    const expiresIso = new Date(20_000).toISOString();

    coord.setTurn('speaker-1', 'Kwame', expiresIso);
    expect(coord.getActiveTurn(19_999)?.speakerName).toBe('Kwame');
    expect(coord.canUserSpeak('speaker-2', 19_999)).toBe(false);

    expect(coord.getActiveTurn(20_001)).toBeNull();
    expect(coord.canUserSpeak('speaker-2', 20_001)).toBe(true);
  });
});
