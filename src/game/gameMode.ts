/**
 * Two rule sets share one simulation:
 *  - career:  single-player, money/reputation matter, hitting people is fined.
 *  - sandbox: multiplayer, free physics play, no economy and no penalties.
 *
 * Keep every "does this mode do X" decision here so physics and the UI stay
 * mode-agnostic and a new mode is one entry, not scattered `if`s.
 */
export type GameMode = 'career' | 'sandbox';

export interface ModeRules {
  /** Missions, wages and the repair bill. */
  economy: boolean;
  /** Hitting a pedestrian costs money and reputation. */
  pedestrianPenalty: boolean;
  /** The WebSocket room. Career money lives on the client, so it stays offline. */
  multiplayer: boolean;
}

export const MODE_RULES: Record<GameMode, ModeRules> = {
  career: { economy: true, pedestrianPenalty: true, multiplayer: false },
  sandbox: { economy: false, pedestrianPenalty: false, multiplayer: true },
};

export const MODE_LABELS: Record<GameMode, { title: string; blurb: string }> = {
  career: { title: 'Карьера', blurb: 'Работа, деньги, репутация. Один игрок.' },
  sandbox: { title: 'Песочница', blurb: 'Свободная езда и физика. Мультиплеер.' },
};

export const MAX_REPUTATION = 100;
export const START_REPUTATION = 50;

export interface PedestrianHitPenalty {
  fine: number;
  reputation: number;
}

/**
 * A faster hit is a worse mistake. Fine is rounded to 50 so the toast reads
 * cleanly and the number is the same for every client.
 */
export function pedestrianHitPenalty(impactSpeed: number): PedestrianHitPenalty {
  const speed = Math.min(Math.abs(impactSpeed), 20);
  return {
    fine: Math.round((1000 + speed * 250) / 50) * 50,
    reputation: Math.round(3 + speed * 0.5),
  };
}

export function isGameMode(value: unknown): value is GameMode {
  return value === 'career' || value === 'sandbox';
}
