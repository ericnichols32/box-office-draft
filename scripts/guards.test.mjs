import { grossDecision, budgetDecision, confirmRepeat } from './update-box-office.mjs';
import assert from 'node:assert/strict';

const cases = [];
const t = (name, fn) => { try { fn(); cases.push(['PASS', name]); } catch (e) { cases.push(['FAIL', name + ' — ' + e.message]); } };

// ── The Masters of the Universe scenario: a flop reported as "no data" ──
t('a flop reported as null never wipes a real gross', () => {
  assert.equal(grossDecision(113.8, null, 1).accept, false);
});
t('first real value for an unreleased film is accepted', () => {
  assert.equal(grossDecision(null, 113.8, 1).accept, true);
});

// ── Rule 2: gross never decreases ──
t('a lower gross is rejected (domestic mistaken for worldwide)', () => {
  const d = grossDecision(2333.0, 891.5, 1);
  assert.equal(d.accept, false);
  assert.equal(d.reason, 'gross-decreased');
});
t('normal daily growth is accepted', () => {
  assert.equal(grossDecision(500, 530, 1).accept, true);
});
t('growth after a long gap is accepted', () => {
  assert.equal(grossDecision(500, 1200, 7).accept, true); // 700 over 7d = 100/d
});

t('infobox rounding is absorbed silently, not flagged', () => {
  assert.equal(grossDecision(1136.4, 1136, 1).reason, 'rounding');
  assert.equal(grossDecision(231.5, 231.4, 1).reason, 'rounding');
});
t('a real drop is still caught despite the tolerance', () => {
  assert.equal(grossDecision(2333, 891.5, 1).reason, 'gross-decreased');
});

// ── Implausible jumps are held, not written ──
t('an absurd one-day jump is rejected', () => {
  const d = grossDecision(200, 1500, 1);
  assert.equal(d.accept, false);
  assert.equal(d.reason, 'gross-jump');
});
t('a previews figure may grow into a real total (Resident Evil 8.8 -> 197.2)', () => {
  assert.equal(grossDecision(8.8, 197.2, 1).accept, true);
});
t('a small stored value still cannot make an absurd absolute leap', () => {
  assert.equal(grossDecision(8.8, 900, 1).reason, 'gross-jump');
});
t('an established total keeps its multiplier ceiling', () => {
  assert.equal(grossDecision(100, 300, 5).reason, 'gross-jump');
});
t('below the floor the multiplier ceiling does not apply', () => {
  // 10 -> 120 is 12x, but a $10M stored value is an opening figure, not a
  // settled total, so this growth is real and must be allowed through.
  assert.equal(grossDecision(10, 120, 30).accept, true);
});

// ── A sustained lower reading is a correction, not a glitch ──
t('a single lower reading is held, not taken', () => {
  const c = confirmRepeat(undefined, 1805, 3);
  assert.equal(c.accept, false);
  assert.equal(c.pending.runs, 1);
});
t('the same lower figure three runs running is accepted', () => {
  let p;
  ({ pending: p } = confirmRepeat(p, 1805, 3));
  ({ pending: p } = confirmRepeat(p, 1805, 3));
  assert.equal(confirmRepeat(p, 1805, 3).accept, true);
});
t('a different lower figure each run restarts the count', () => {
  let p;
  ({ pending: p } = confirmRepeat(p, 1805, 3));
  ({ pending: p } = confirmRepeat(p, 900, 3));
  assert.equal(p.runs, 1);
});
t('a rising gross clears any pending correction', () => {
  // handled by the caller deleting pendingLower on accept; guard the decision
  assert.equal(grossDecision(1805.3, 1812, 1).accept, true);
});

// ── A held jump must resolve too, or an opening figure stays stuck ──
t("an opening weekend above the floor is still held at first", () => {
  // Hunger Games opened to $76M; $427.3M is 5.6x and above the $50M floor.
  assert.equal(grossDecision(76, 427.3, 1).reason, 'gross-jump');
});
t('the same jumped figure twice running is accepted', () => {
  let p;
  ({ pending: p } = confirmRepeat(p, 427.3, 2));
  assert.equal(confirmRepeat(p, 427.3, 2).accept, true);
});
t('a jump that reads differently each run keeps being held', () => {
  let p;
  ({ pending: p } = confirmRepeat(p, 427.3, 2));
  const c = confirmRepeat(p, 1900, 2);
  assert.equal(c.accept, false);
  assert.equal(c.pending.runs, 1);
});

// ── Budgets ──
t('a small budget revision is accepted', () => {
  assert.equal(budgetDecision(200, 210).accept, true);
});
t('a large budget swing is held for review', () => {
  const d = budgetDecision(160, 200); // the Michael case: +25%
  assert.equal(d.accept, false);
  assert.equal(d.reason, 'budget-swing');
});
t('an 18% swing is held (the Spider-Man correction)', () => {
  assert.equal(budgetDecision(275, 225).reason, 'budget-swing');
});
t('a first budget for a film with none is accepted', () => {
  assert.equal(budgetDecision(null, 45).accept, true);
});
t('null budget never overwrites a known one', () => {
  assert.equal(budgetDecision(170, null).accept, false);
});

for (const [status, name] of cases) console.log(`${status === 'PASS' ? '✓' : '✗'} ${name}`);
const failed = cases.filter(([s]) => s === 'FAIL').length;
console.log(`\n${cases.length - failed}/${cases.length} passed`);
process.exit(failed ? 1 : 0);
