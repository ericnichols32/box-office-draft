import type { Movie, PredictionBonus } from '../types';
import { MovieRow } from './MovieRow';
import { sortMovies, profitOf, type SortKey, type SortDir } from '../utils/sortMovies';

type Owner = 'eric' | 'evan';
type OwnedMovie = Movie & { owner: Owner };

interface Props {
  ericMovies: Movie[];
  evanMovies: Movie[];
  bonuses: PredictionBonus[];
  ericTotal: number;
  evanTotal: number;
  sortKey: SortKey;
  sortDir: SortDir;
  onBudgetChange: (id: string, val: number | null) => void;
  onGrossChange: (id: string, val: number | null) => void;
  onPosterChange: (id: string, dataUrl: string) => void;
}

function fmt(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(2)}B`;
  return `${sign}$${abs.toFixed(1)}M`;
}

/**
 * Both players' picks in one ranked list. Useful for seeing who actually holds
 * the year's biggest films, which two side-by-side columns make hard to read.
 */
export const CombinedList: React.FC<Props> = ({
  ericMovies,
  evanMovies,
  ericTotal,
  evanTotal,
  sortKey,
  sortDir,
  onBudgetChange,
  onGrossChange,
  onPosterChange,
}) => {
  const all: OwnedMovie[] = [
    ...ericMovies.map((m) => ({ ...m, owner: 'eric' as Owner })),
    ...evanMovies.map((m) => ({ ...m, owner: 'evan' as Owner })),
  ];
  const ordered = sortMovies(all, sortKey, sortDir) as OwnedMovie[];

  const budgetTotal = all.reduce((sum, m) => sum + (m.budget ?? 0), 0);
  const grossTotal = all.reduce((sum, m) => sum + (m.gross ?? 0), 0);
  const profitTotal = all.reduce((sum, m) => sum + (profitOf(m) ?? 0), 0);

  const ericLeads = ericTotal > evanTotal;

  return (
    <div className="combined-list">
      <div className="combined-header">
        <div className={`combined-player ${ericLeads ? 'leading' : ''}`}>
          <span className="combined-player-name">Eric {ericLeads && '👑'}</span>
          <span className="combined-player-total">{fmt(ericTotal)}</span>
        </div>
        <div className={`combined-player ${!ericLeads && evanTotal > ericTotal ? 'leading' : ''}`}>
          <span className="combined-player-name">Evan {evanTotal > ericTotal && '👑'}</span>
          <span className="combined-player-total">{fmt(evanTotal)}</span>
        </div>
      </div>

      <div className="movies-list">
        {ordered.map((movie) => (
          <MovieRow
            key={`${movie.owner}-${movie.id}`}
            movie={movie}
            owner={movie.owner}
            onBudgetChange={onBudgetChange}
            onGrossChange={onGrossChange}
            onPosterChange={onPosterChange}
          />
        ))}
      </div>

      <div className="column-totals">
        <span className="column-totals-label">Totals — both players</span>
        <div className="movie-figures">
          <div className="movie-stat">
            <span className="stat-label">Budget</span>
            <span className="stat-value">{fmt(budgetTotal)}</span>
          </div>
          <div className="movie-stat">
            <span className="stat-label">Gross</span>
            <span className="stat-value">{fmt(grossTotal)}</span>
          </div>
          <div className="movie-stat">
            <span className="stat-label">Profit</span>
            <span className={`stat-value ${profitTotal >= 0 ? 'profit-positive' : 'profit-negative'}`}>
              {fmt(profitTotal)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
