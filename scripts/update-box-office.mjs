#!/usr/bin/env node
/**
 * Refreshes box-office figures from Wikipedia and writes src/data/figures.json.
 *
 * No API key, no account, no credits — the scoreboard must keep working
 * without anyone maintaining billing for it.
 *
 * Three rules, each learned the hard way in this project:
 *
 *  1. Every drafted film is looked up INDIVIDUALLY from its own article. The
 *     ranked top-grossing table is used ONLY to discover films nobody drafted,
 *     never to read a drafted film's gross — a top-N table cannot contain a
 *     flop, so bombs vanish from it and every total comes out inflated.
 *  2. A gross may never decrease. Box office is cumulative, so a lower number
 *     means a bad parse or the wrong article, not a real change.
 *  3. A pinned field is a human decision and is never overwritten. Michael's
 *     budget is $200M (production plus the estate-funded reshoots) even though
 *     the infobox cites $155M.
 *
 * Usage: node scripts/update-box-office.mjs [--dry-run]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { fetchFigures, fetchTopGrossing } from './wikipedia-figures.mjs';
import { fetchNumbersChart } from './numbers-chart.mjs';
import { fetchPosterUrl } from './wikipedia-poster.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIGURES_PATH = resolve(HERE, '../src/data/figures.json');
const DRY_RUN = process.argv.includes('--dry-run');
const SEASON = 2026;

const MAX_DAILY_GROSS_JUMP_M = 400;
const MAX_GROSS_MULTIPLIER = 2.5;
// Below this, a stored gross is probably an opening/previews figure rather than
// a settled total, so the multiplier ceiling does not apply to it.
const MULTIPLIER_FLOOR_M = 50;
// How far down the deeper gross chart to look, and how many unseen titles may
// cost a Wikipedia lookup in one run. The rest are picked up on later runs.
const DEEP_CHART_ROWS = 60;
// A source occasionally revises a gross DOWN when an earlier figure was wrong.
// Refusing that forever locks in the bad number, so a lower reading repeated
// this many runs is treated as a correction rather than a glitch.
const LOWER_CONFIRM_RUNS = 3;
// A held jump must also be able to resolve itself. An opening figure growing
// into a cumulative total is a legitimate multi-fold rise, and the release-year
// guard already blocks the wrong-film matches this ceiling used to catch.
const JUMP_CONFIRM_RUNS = 2;
const MAX_NEW_LOOKUPS_PER_RUN = 12;
const BUDGET_CHANGE_FLAG_PCT = 0.15;

/** Cumulative gross can only rise, and not absurdly fast. */
export function grossDecision(prev, next, elapsedDays) {
  if (typeof next !== 'number' || !Number.isFinite(next)) return { accept: false, reason: 'not-a-number' };
  if (prev === null || prev === undefined) return { accept: true, reason: 'first-value' };
  if (next === prev) return { accept: false, reason: 'unchanged' };
  if (next < prev) {
    // Infoboxes round ($1,136 million against our 1136.4). Keep the finer
    // value silently; only a real drop is worth a human's attention.
    const tolerance = Math.max(1, prev * 0.005);
    return prev - next <= tolerance
      ? { accept: false, reason: 'rounding' }
      : { accept: false, reason: 'gross-decreased' };
  }
  if (next - prev > MAX_DAILY_GROSS_JUMP_M * elapsedDays) return { accept: false, reason: 'gross-jump' };
  // The multiplier ceiling only makes sense once the stored value is a real
  // cumulative total. A film's opening days legitimately multiply many times
  // over: Resident Evil's infobox showed an $8.8M previews figure, and the
  // jump to $197.2M was rejected as 22x every day for twelve days. Below the
  // floor, the absolute daily cap above is the protection that matters.
  if (prev >= MULTIPLIER_FLOOR_M && next / prev > MAX_GROSS_MULTIPLIER) {
    return { accept: false, reason: 'gross-jump' };
  }
  return { accept: true, reason: 'ok' };
}

/**
 * Tracks a repeated reading the guards declined. One is noise; the same figure
 * several runs running is the source being right and the stored value wrong,
 * and must eventually be taken — in either direction.
 * @param {{value:number,runs:number}|undefined} pending
 */
export function confirmRepeat(pending, next, runsNeeded) {
  const sameReading = pending && Math.abs(pending.value - next) <= Math.max(1, pending.value * 0.01);
  const updated = sameReading ? { value: next, runs: pending.runs + 1 } : { value: next, runs: 1 };
  return updated.runs >= runsNeeded ? { accept: true, pending: null } : { accept: false, pending: updated };
}

/** Budgets rarely move once a film is out; a real swing waits for a human. */
export function budgetDecision(prev, next) {
  if (typeof next !== 'number' || !Number.isFinite(next) || next <= 0) return { accept: false, reason: 'not-a-number' };
  if (prev === null || prev === undefined) return { accept: true, reason: 'first-value' };
  if (next === prev) return { accept: false, reason: 'unchanged' };
  if (Math.abs(next - prev) / prev > BUDGET_CHANGE_FLAG_PCT) return { accept: false, reason: 'budget-swing' };
  return { accept: true, reason: 'ok' };
}

/** Drops disambiguators so "The Odyssey (2026 Nolan)" matches "The Odyssey". */
export function normalizeTitle(s) {
  return (s ?? '')
    .replace(/\([^)]*\)/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function daysSince(iso) {
  return Math.max(1, (Date.now() - new Date(iso).getTime()) / 86_400_000);
}

async function main() {
  const figures = JSON.parse(readFileSync(FIGURES_PATH, 'utf8'));
  const elapsedDays = daysSince(figures.updatedAt);
  const flags = [];
  let changed = 0;

  // ── 1. Drafted films, one article at a time ──────────────────────────────
  const ids = Object.keys(figures.drafted);
  console.log(`Looking up ${ids.length} drafted films individually...`);

  for (const id of ids) {
    const entry = figures.drafted[id];
    const pinned = new Set(entry.pinned ?? []);
    const found = await fetchFigures(entry.searchTitle, SEASON);

    if (!found.article || found.wrongYear) {
      // Not yet released, or the only match is a different film in the series.
      continue;
    }

    if (!pinned.has('gross')) {
      const d = grossDecision(entry.gross, found.gross, elapsedDays);
      if (d.accept) {
        entry.gross = found.gross;
        delete entry.pendingLower;
        delete entry.pendingJump;
        changed++;
      } else if (d.reason === 'gross-decreased') {
        const c = confirmRepeat(entry.pendingLower, found.gross, LOWER_CONFIRM_RUNS);
        if (c.accept) {
          flags.push({ id, kind: 'gross-corrected-down', detail: `${entry.gross} -> ${found.gross} (same lower figure ${LOWER_CONFIRM_RUNS} runs running)` });
          entry.gross = found.gross;
          delete entry.pendingLower;
          changed++;
        } else {
          entry.pendingLower = c.pending;
          flags.push({ id, kind: 'gross-decreased', detail: `${entry.gross} -> ${found.gross}; kept ${entry.gross} (${c.pending.runs}/${LOWER_CONFIRM_RUNS})` });
        }
      } else if (d.reason === 'gross-jump') {
        const c = confirmRepeat(entry.pendingJump, found.gross, JUMP_CONFIRM_RUNS);
        if (c.accept) {
          flags.push({ id, kind: 'gross-jump-confirmed', detail: `${entry.gross} -> ${found.gross} (same figure ${JUMP_CONFIRM_RUNS} runs running)` });
          entry.gross = found.gross;
          delete entry.pendingJump;
          changed++;
        } else {
          entry.pendingJump = c.pending;
          flags.push({ id, kind: 'gross-jump', detail: `${entry.gross} -> ${found.gross}; kept ${entry.gross} (${c.pending.runs}/${JUMP_CONFIRM_RUNS})` });
        }
      }
    }

    if (!pinned.has('budget')) {
      const d = budgetDecision(entry.budget, found.budget);
      if (d.accept) {
        entry.budget = found.budget;
        changed++;
      } else if (d.reason === 'budget-swing') {
        flags.push({ id, kind: 'budget-swing', detail: `${entry.budget} -> ${found.budget}; kept ${entry.budget}` });
      }
    }
  }

  // ── 2. Discover films nobody drafted ─────────────────────────────────────
  console.log('Checking the highest-grossing table for films neither player drafted...');
  const draftedNorm = new Set(ids.map((id) => normalizeTitle(figures.drafted[id].searchTitle)));

  /**
   * The chart cuts long titles off mid-word with no marker at all: "The Hunger
   * Games: Sunrise on the Reaping" arrives as "The Hunger Games: Sunrise on",
   * which failed an exact drafted check and offered Evan's own pick back as a
   * film neither player drafted. Compare by prefix too, long enough that two
   * different films cannot collide.
   */
  const MIN_PREFIX = 12;
  const isDrafted = (key) =>
    draftedNorm.has(key) ||
    (key.length >= MIN_PREFIX &&
      [...draftedNorm].some((d) => d.startsWith(key) || key.startsWith(d)));
  const table = await fetchTopGrossing(SEASON);

  // Candidates: anything in the ranked table that is not drafted, plus every
  // film already on the missed list, so a verified entry is never silently
  // dropped just because the table only runs ten deep.
  const candidates = new Map();
  for (const m of figures.missed ?? []) candidates.set(m.id, { ...m });
  for (const row of table) {
    if (isDrafted(normalizeTitle(row.title))) continue;
    const id = normalizeTitle(row.title).slice(0, 40) || row.title.toLowerCase();
    const existing = [...candidates.values()].find((c) => normalizeTitle(c.title) === normalizeTitle(row.title));
    if (existing) {
      existing.gross = Math.max(existing.gross ?? 0, row.gross);
      continue;
    }
    candidates.set(id, { id, title: row.title, releaseDate: '', budget: null, gross: row.gross });
  }

  // The Wikipedia table is only ten deep and every row of it is already either
  // drafted or listed, so on its own it discovers nothing. Scan a far deeper
  // gross chart as well: ranked by profit, a cheap film outside the gross top
  // ten can belong near the top of this list.
  //
  // Budgets are cached per title so each run only spends Wikipedia lookups on
  // titles never seen before, and only a few of those per run.
  figures.candidateBudgets ??= {};
  try {
    const deep = await fetchNumbersChart(SEASON);
    let lookups = 0;
    for (const row of deep.slice(0, DEEP_CHART_ROWS)) {
      const key = normalizeTitle(row.title);
      if (!key || isDrafted(key)) continue;
      // A film in BOTH tables arrives from the ten-deep one with no budget, and
      // skipping it here left that null in place — so Avengers: Doomsday was
      // dropped as "no published budget" while this chart knew its $400M and a
      // +$171M profit. Fill the gap instead of skipping.
      const already = [...candidates.values()].find((c) => normalizeTitle(c.title) === key);
      if (already) {
        if (already.budget == null) {
          if (!(key in figures.candidateBudgets) && lookups < MAX_NEW_LOOKUPS_PER_RUN) {
            lookups++;
            figures.candidateBudgets[key] = (await fetchFigures(`${row.title} ${SEASON} film`, SEASON)).budget;
          }
          const cached = figures.candidateBudgets[key];
          if (cached != null) already.budget = cached;
        }
        already.gross = Math.max(already.gross ?? 0, row.gross);
        continue;
      }

      if (!(key in figures.candidateBudgets)) {
        if (lookups >= MAX_NEW_LOOKUPS_PER_RUN) continue; // picked up on a later run
        lookups++;
        const found = await fetchFigures(`${row.title} ${SEASON} film`, SEASON);
        figures.candidateBudgets[key] = found.budget;
      }

      const budget = figures.candidateBudgets[key];
      if (budget === null || budget === undefined) continue; // no published budget, no profit
      if (row.gross - 2.5 * budget <= 0) continue; // not profitable, nothing to add

      const id = key.slice(0, 40);
      candidates.set(id, { id, title: row.title, releaseDate: '', budget, gross: row.gross });
    }
  } catch (err) {
    flags.push({ kind: 'deep-chart-unavailable', detail: err.message });
  }

  // Refresh each candidate from its own article, then rank.
  for (const c of candidates.values()) {
    const found = await fetchFigures(`${c.title} ${SEASON} film`, SEASON);
    const d = grossDecision(c.gross, found.gross, elapsedDays);
    if (d.accept) c.gross = found.gross;
    if (c.budget === null && found.budget !== null) c.budget = found.budget;
    // A discovered film starts with no date; fill it so the row is not blank.
    if (!c.releaseDate && found.releaseDate) c.releaseDate = found.releaseDate;
    if (!c.posterUrl) {
      const { posterUrl } = await fetchPosterUrl(`${c.title} ${SEASON} film`);
      c.posterUrl = posterUrl;
      if (!posterUrl) flags.push({ id: c.id, kind: 'no-poster', detail: c.title });
    }
  }

  // Ranked by profit, matching how the draft is actually scored. A film with
  // no published budget has no computable profit and is left out rather than
  // shown with a blank column.
  const profit = (m) =>
    typeof m.gross === 'number' && typeof m.budget === 'number' ? m.gross - 2.5 * m.budget : null;

  for (const c of candidates.values()) {
    if (profit(c) === null) {
      flags.push({ id: c.id, kind: 'no-budget', detail: `${c.title} has no published budget; excluded` });
    }
  }

  // Only films that actually made money. Fewer than ten is a valid answer —
  // it means fewer than ten undrafted films turned a profit.
  const ranked = [...candidates.values()]
    .filter((c) => profit(c) !== null && profit(c) > 0)
    .sort((a, b) => profit(b) - profit(a))
    .slice(0, 10);

  // Report only what actually joined or left the list — a film that qualifies
  // but ranks below the cut is not news, and flagging it would fire daily.
  const previousIds = new Set((figures.missed ?? []).map((m) => m.id));
  const rankedIds = new Set(ranked.map((m) => m.id));
  for (const m of ranked) {
    if (!previousIds.has(m.id)) {
      flags.push({ id: m.id, kind: 'new-missed-film', detail: `${m.title} joined at +$${profit(m).toFixed(1)}M` });
    }
  }
  for (const m of figures.missed ?? []) {
    if (!rankedIds.has(m.id)) {
      flags.push({ id: m.id, kind: 'dropped-missed-film', detail: `${m.title} fell off the list` });
    }
  }

  if (ranked.length > 0) {
    const before = JSON.stringify(figures.missed ?? []);
    figures.missed = ranked;
    if (JSON.stringify(ranked) !== before) changed++;
  } else {
    flags.push({ kind: 'missed-empty', detail: 'no profitable undrafted films found; kept previous list' });
  }

  if (changed > 0) figures.updatedAt = new Date().toISOString();
  figures.flags = flags;

  console.log(`\n${changed} field(s) changed. ${flags.length} flag(s).`);
  for (const f of flags) console.log(`  ! ${f.kind} ${f.id ?? ''} — ${f.detail}`);

  if (DRY_RUN) {
    console.log('\n--dry-run: nothing written.');
    return;
  }
  if (changed === 0 && flags.length === 0) {
    console.log('\nNothing moved; leaving the file untouched.');
    return;
  }
  writeFileSync(FIGURES_PATH, JSON.stringify(figures, null, 2) + '\n');
  console.log(`\nWrote ${FIGURES_PATH}`);
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main().catch((err) => {
    console.error(`\nUpdate failed: ${err.message}\nNothing was written — the existing figures are untouched.\n`);
    if (process.env.RUNNER_DEBUG) console.error(err);
    process.exit(1);
  });
}
