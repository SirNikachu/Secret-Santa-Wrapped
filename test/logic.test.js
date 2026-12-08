// Quick self-check of the scoring rules: node test/logic.test.js
'use strict';
const assert = require('assert');
const L = require('../logic');

const people = ['A', 'B', 'C', 'D', 'E'].map((id) => ({ id, name: id }));
// Real draw: two loops. A->B->A and C->D->E->C   (giver -> recipient)
const draw = { A: 'B', B: 'A', C: 'D', D: 'E', E: 'C' };
const state = {
  participants: people,
  reports: { ...draw },
  predictions: {},
  submitted: {},
  overrides: {},
  revealed: [],
};

// Each prediction is recipient -> suspected giver.
const perfect = Object.fromEntries(Object.entries(draw).map(([g, r]) => [r, g]));
state.predictions.A = { ...perfect }; // all right
state.predictions.B = { A: 'B', B: 'C', C: 'D', D: 'E', E: 'A' }; // own (A<-B) right, rest wrong
state.predictions.C = { A: 'B', B: 'A', C: 'D', D: 'C', E: 'E' }; // invalid: E<-E self
for (const p of ['A', 'B']) state.submitted[p] = 'x';

assert.strictEqual(L.validatePredictions(state, 'A', state.predictions.A, true), null);
assert.strictEqual(L.validatePredictions(state, 'B', state.predictions.B, true), null);
assert.ok(L.validatePredictions(state, 'C', state.predictions.C, true));
assert.ok(L.validatePredictions(state, 'A', { B: 'A', A: 'C', C: 'C' }, false), 'self gift rejected');
assert.ok(L.validatePredictions(state, 'A', { B: 'A', C: 'D', D: 'D' }, false));
assert.ok(L.validatePredictions(state, 'A', { B: 'A', C: 'D', E: 'D' }, false), 'duplicate giver rejected');
assert.ok(L.validatePredictions(state, 'A', { B: 'C' }, false), 'own pair must be self');

const key = L.answerKey(state);
assert.deepStrictEqual(key.giverOf, perfect);
assert.strictEqual(key.conflicts.length, 0);

state.revealed = ['A', 'B', 'C', 'D', 'E'];
const board = L.scoreboard(state, state.revealed, key.giverOf);
const a = board.find((r) => r.id === 'A');
const b = board.find((r) => r.id === 'B');
assert.strictEqual(a.correct, 4, 'own pair excluded -> max N-1');
assert.strictEqual(a.eligible, 4);
assert.strictEqual(b.correct, 0, 'own pair never scores');
assert.strictEqual(a.rank, 1);

// Pair stats exclude the actual giver's vote.
const ps = L.pairStats(state, 'B', key.giverOf); // giver of B is A; A's vote excluded
assert.strictEqual(ps.eligibleVoters, 1);
assert.strictEqual(ps.correctCount, 0);

const w = L.wrapped(state);
assert.strictEqual(w.loops.length, 2);
assert.strictEqual(w.accuracy, 4 / 8);
assert.deepStrictEqual(w.masterDetective.map((r) => r.id), ['A']);

// Ties share a rank.
const tied = L.rankRows([{ id: 1, s: 3 }, { id: 2, s: 3 }, { id: 3, s: 1 }], 's');
assert.deepStrictEqual(tied.map((r) => r.rank), [1, 1, 3]);

// Conflict: two players claim the same recipient -> unknown; deduction fills a single gap.
const s2 = { participants: people, reports: { A: 'B', B: 'A', C: 'D', D: 'E' }, overrides: {}, revealed: [] };
const k2 = L.answerKey(s2);
assert.strictEqual(k2.giverOf.C, 'E', 'last pair deduced');
s2.reports.E = 'D';
const k3 = L.answerKey(s2);
assert.strictEqual(k3.giverOf.D, null);
assert.strictEqual(k3.conflicts.length, 1);
// Host override wins and frees the giver elsewhere.
s2.overrides.D = 'C';
assert.strictEqual(L.answerKey(s2).giverOf.D, 'C');

// Lock of the night: +1 bonus when right, -1 when wrong; leaderboard sorts by points.
state.locks = { A: 'C', B: 'D' }; // A right (C<-E), B wrong (D<-C, B guessed E)
const b2 = L.scoreboard(state, state.revealed, key.giverOf);
assert.strictEqual(b2.find((r) => r.id === 'A').points, 5);
assert.strictEqual(b2.find((r) => r.id === 'B').points, -1);
assert.strictEqual(b2.find((r) => r.id === 'A').lock, 'win');
assert.strictEqual(b2.find((r) => r.id === 'B').lock, 'loss');

// Streaks skip your own gift without breaking the run.
const st = L.streaks(state, ['A', 'B', 'C', 'D', 'E'], key.giverOf);
assert.strictEqual(st.best.A, 4);
assert.strictEqual(st.best.B, 0);

// Callouts after the last reveal mention lock results.
const co = L.callouts(state, key.giverOf);
assert.ok(Array.isArray(co));

// Personalities + superlatives.
state.superlatives = [{ id: 's1', text: 'Most likely to regift' }, { id: 's2', text: 'Nobody votes here' }];
state.supVotes = { A: { s1: 'C' }, B: { s1: 'C' }, C: { s1: 'A' } };
const w2 = L.wrapped(state);
assert.strictEqual(w2.personalities.A.key, 'profiler');
assert.strictEqual(w2.superlatives.length, 1, 'prompts without votes dropped');
assert.deepStrictEqual(w2.superlatives[0].winners.map((x) => x.id), ['C']);
assert.strictEqual(w2.locks.wins.length, 1);
const me = L.personal(state, 'A');
assert.strictEqual(me.points, 5);
assert.strictEqual(me.lock.result, 'win');

// Gift ratings: the Santa's own score is ignored, averages rank, ties share a rank.
// Real gifts: A->B, B->A, C->D, D->E, E->C (recipient B's Santa is A, etc.)
state.ratings = {
  B: { B: 10, C: 8, A: 1 }, // A rating their own gift is ignored -> avg 9
  A: { A: 9, D: 9 }, // avg 9 (tie with B's gift)
  D: { D: 4 }, // avg 4
  C: { C: 11 }, // out of range -> ignored, gift unrated
};
const gr = L.giftRatings(state, key.giverOf);
assert.deepStrictEqual(gr.map((x) => [x.recipient, x.giver, x.avg, x.count, x.rank]), [
  ['A', 'B', 9, 2, 1],
  ['B', 'A', 9, 2, 1],
  ['D', 'C', 4, 1, 3],
]);
const w3 = L.wrapped(state);
assert.strictEqual(w3.bestGift.length, 2, 'tied best gifts');
const meA = L.personal(state, 'A');
assert.deepStrictEqual(meA.myGiftRating, { recipient: 'B', avg: 9, count: 2, rank: 1, of: 3 });
assert.deepStrictEqual(meA.receivedRating, { giver: 'B', avg: 9, count: 2 });
assert.strictEqual(L.personal(state, 'E').myGiftRating, null, 'unrated gift');

// Final answers (re-vote while the gift is opened): +1 right, -1 wrong, the Santa's own vote ignored.
// Recipient B's Santa is A. Competitors are A and B (only they submitted).
const before = L.scoreboard(state, state.revealed, key.giverOf);
state.finals = { B: { A: 'C', B: 'A' }, D: { B: 'E' } }; // A is B's Santa (ignored); B: right on B, wrong on D
const after = L.scoreboard(state, state.revealed, key.giverOf);
const bA = after.find((r) => r.id === 'A');
const bB = after.find((r) => r.id === 'B');
assert.strictEqual(bA.finalRight + bA.finalWrong, 0, "Santa's own final answer ignored");
assert.strictEqual(bB.finalRight, 1);
assert.strictEqual(bB.finalWrong, 1);
assert.strictEqual(bB.points, before.find((r) => r.id === 'B').points, '+1 and -1 cancel');
const fsB = L.finalStats(state, 'B', key.giverOf);
assert.deepStrictEqual([fsB.cast, fsB.correctCount, fsB.changed], [1, 1, 1], 'B first guessed C, switched to A and was right');
assert.strictEqual(L.wrapped(state).finals.cast, 2);
state.finals = {};

// Extra awards. B's first guess for B was C; switching to A (the real Santa) is a Best Switch.
state.finals = { B: { B: 'A' } };
const aw = L.wrapped(state).awards;
assert.deepStrictEqual(aw.bestSwitch.map((x) => x.id), ['B'], 'best switch');
assert.strictEqual(aw.talkedOut.length, 0);
assert.strictEqual(aw.swaps.length, 1, 'A and B were each other\'s Santa');
assert.strictEqual(aw.speed, null, 'speed needs 3+ submitters');
assert.strictEqual(aw.reactions, null, 'no reactions counted');
state.reactCounts = { A: { '🔥': 4 }, B: { '😂': 2 } };
assert.deepStrictEqual([L.wrapped(state).awards.reactions.emoji, L.wrapped(state).awards.reactions.top[0].id], ['🔥', 'A']);
// Personal extras only in the finale (they show other players' guesses).
assert.strictEqual(L.personal(state, 'A').nemesis, null, 'hidden before the finale');
state.phase = 'finale';
const pA = L.personal(state, 'A');
assert.deepStrictEqual(pA.nemesis, { id: 'B', gap: pA.points - L.personal(state, 'B').points, ahead: false, tied: false }, 'winner gets the runner-up');
assert.deepStrictEqual(pA.suspects, [{ id: 'B', recipient: 'E', right: false }], 'B guessed A gave E\'s gift');
assert.strictEqual(pA.twin, null, 'A and B never agreed');
assert.strictEqual(typeof pA.suspectedBy, 'number', 'old suspected count untouched');
state.finals = {};
state.reactCounts = {};
delete state.phase;

console.log('logic tests passed ✔');
