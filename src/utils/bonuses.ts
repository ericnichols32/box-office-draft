import type { PredictionBonus } from '../types';

export type Player = 'eric' | 'evan';

/**
 * Who a bonus currently pays, if anyone.
 *
 * This lived in two places — App and PlayerColumn each had their own copy — and
 * they disagreed the moment one grew a rule the other lacked: a bonus held
 * pending still paid $100M in the column header while the rest of the page
 * showed it undecided. One definition now serves both.
 */
export function effectiveWinner(b: PredictionBonus): Player | 'both' | 'pending' {
  // Figures are in, but the race is not over.
  if (b.holdPending) return 'pending';

  if (b.ericPickGross != null && b.evanPickGross != null) {
    if (b.ericPickGross > b.evanPickGross) return 'eric';
    if (b.evanPickGross > b.ericPickGross) return 'evan';
    return 'both';
  }
  return b.winner;
}

/** What the bonuses are worth to one player right now. */
export function bonusTotalFor(bonuses: PredictionBonus[], player: Player): number {
  return bonuses.reduce((sum, b) => {
    const w = effectiveWinner(b);
    return w === player || w === 'both' ? sum + b.value : sum;
  }, 0);
}
