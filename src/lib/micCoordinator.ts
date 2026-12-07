import type { ActiveTurn, Room } from '../types/caption';

/**
 * Tracks single-speaker floor ownership so only one speaker phone mic is
 * active at a time and disconnected leases expire cleanly.
 */
export class TurnCoordinator {
  private currentTurn: ActiveTurn | null = null;

  public syncFromRoom(room: Room | null, now = Date.now()): ActiveTurn | null {
    if (!room || !room.active_speaker_id || !room.active_speaker_name) {
      this.currentTurn = null;
      return null;
    }
    const expiresAtMs = room.turn_expires_at
      ? Date.parse(room.turn_expires_at)
      : null;

    if (expiresAtMs !== null && Number.isFinite(expiresAtMs) && expiresAtMs <= now) {
      this.currentTurn = null;
      return null;
    }

    this.currentTurn = {
      speakerId: room.active_speaker_id,
      speakerName: room.active_speaker_name,
      expiresAtMs: expiresAtMs !== null && Number.isFinite(expiresAtMs) ? expiresAtMs : null,
    };
    return this.currentTurn;
  }

  public setTurn(
    speakerId: string,
    speakerName: string,
    expiresAtIso: string | null
  ): ActiveTurn {
    const parsed = expiresAtIso ? Date.parse(expiresAtIso) : null;
    this.currentTurn = {
      speakerId,
      speakerName,
      expiresAtMs: parsed !== null && Number.isFinite(parsed) ? parsed : null,
    };
    return this.currentTurn;
  }

  public clearTurn(): void {
    this.currentTurn = null;
  }

  public getActiveTurn(now = Date.now()): ActiveTurn | null {
    if (!this.currentTurn) return null;
    if (
      this.currentTurn.expiresAtMs !== null &&
      this.currentTurn.expiresAtMs <= now
    ) {
      this.currentTurn = null;
      return null;
    }
    return this.currentTurn;
  }

  public canUserSpeak(userId: string, now = Date.now()): boolean {
    const active = this.getActiveTurn(now);
    return !active || active.speakerId === userId;
  }
}
