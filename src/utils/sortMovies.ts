import type { Movie } from '../types';
import { releaseTime } from './release';

export type SortKey = 'release' | 'budget' | 'gross' | 'profit';
export type SortDir = 'asc' | 'desc';

export const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'release', label: 'Release Date' },
  { key: 'budget', label: 'Budget' },
  { key: 'gross', label: 'Gross' },
  { key: 'profit', label: 'Profit' },
];

/** Release order ascending reads naturally; money reads best biggest-first. */
export function defaultDirFor(key: SortKey): SortDir {
  return key === 'release' ? 'asc' : 'desc';
}

export function profitOf(m: Movie): number | null {
  if (m.gross === null || m.budget === null) return null;
  return m.gross - 2.5 * m.budget;
}

function valueFor(m: Movie, key: SortKey): number | null {
  switch (key) {
    case 'release':
      return releaseTime(m.releaseDate);
    case 'budget':
      return m.budget;
    case 'gross':
      return m.gross;
    case 'profit':
      return profitOf(m);
  }
}

/**
 * Sorts a copy, leaving the caller's array alone. Films with no figure for the
 * chosen column always sink to the bottom whichever way the sort runs — an
 * unreleased film is not the biggest earner, and it is not the smallest either.
 */
export function sortMovies(movies: Movie[], key: SortKey, dir: SortDir): Movie[] {
  return [...movies].sort((a, b) => {
    const av = valueFor(a, key);
    const bv = valueFor(b, key);

    const aMissing = av === null || !Number.isFinite(av);
    const bMissing = bv === null || !Number.isFinite(bv);
    if (aMissing && bMissing) return releaseTime(a.releaseDate) - releaseTime(b.releaseDate);
    if (aMissing) return 1;
    if (bMissing) return -1;

    const diff = (av as number) - (bv as number);
    if (diff !== 0) return dir === 'asc' ? diff : -diff;
    return releaseTime(a.releaseDate) - releaseTime(b.releaseDate);
  });
}
