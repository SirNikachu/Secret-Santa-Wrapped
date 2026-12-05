// Pure game logic: answer key, validation, scoring and Wrapped statistics.
// Nothing in here touches sockets or disk, so it can be tested on its own.

'use strict';

const ids = (state) => state.participants.map((p) => p.id);
const byId = (state) => Object.fromEntries(state.participants.map((p) => [p.id, p]));

/**
 * Build the real draw (recipient -> giver).
 * Sources, strongest first:
 *   1. host overrides (entered or corrected at the party, audited)
 *   2. each player's private "who I drew" report, when exactly one player claims that recipient
 *   3. deduction: if exactly one recipient and one giver are left over, they must pair up
 * Recipients with no source, or with two players claiming them, stay null (host enters them live).
 */
function answerKey(state) {
  const all = ids(state);
  const giverOf = {};
  const claims = {};
  for (const [giver, recipient] of Object.entries(state.reports || {})) {
    if (!all.includes(giver) || !all.includes(recipient)) continue;
    (claims[recipient] ||= []).push(giver);
  }
  const conflicts = [];
  for (const r of all) {
    if (state.overrides && state.overrides[r]) {
      giverOf[r] = state.overrides[r];
    } else if (claims[r] && claims[r].length === 1) {
      giverOf[r] = claims[r][0];
    } else {
      giverOf[r] = null;
      if (claims[r] && claims[r].length > 1) conflicts.push(r);
    }
  }
  // A giver that an override "took" from someone else's report can't give twice:
  // drop report-based pairs whose giver is already used by an override.
  const overrideGivers = new Set(Object.values(state.overrides || {}));
  for (const r of all) {
    if (state.overrides && state.overrides[r]) continue;
    if (giverOf[r] && overrideGivers.has(giverOf[r])) giverOf[r] = null;
  }
  // Deduce the last pair.
  const unknownR = all.filter((r) => !giverOf[r]);
  const usedG = new Set(Object.values(giverOf).filter(Boolean));
  const unusedG = all.filter((g) => !usedG.has(g));
  let deduced = false;
  if (unknownR.length === 1 && unusedG.length === 1 && unknownR[0] !== unusedG[0] && conflicts.length === 0) {
    giverOf[unknownR[0]] = unusedG[0];
    deduced = true;
  }
  const known = Object.values(giverOf).filter(Boolean).length;
  return { giverOf, conflicts, known, total: all.length, reported: Object.keys(state.reports || {}).length, deduced };
}

/** Who did player p actually give to (per the answer key)? */
function outgoingOf(giverOf, p) {
  for (const [r, g] of Object.entries(giverOf)) if (g === p) return r;
  return null;
}

/** Validate a "who I drew" report. */
function validateReport(state, playerId, recipientId) {
  const all = ids(state);
  if (!all.includes(playerId)) return 'Unknown player.';
  if (!all.includes(recipientId)) return 'Pick someone from the list.';
  if (playerId === recipientId) return "You can't be your own Secret Santa.";
  return null;
}

/**
 * Validate a prediction map { recipientId: suspectedGiverId } for a player.
 * Rules: no self-gifts, a suspected giver used at most once, the player's own
 * drawn recipient is fixed to the player, and the player can't be guessed for anyone else.
 */
function validatePredictions(state, playerId, preds, requireComplete) {
  const all = ids(state);
  const mine = state.reports ? state.reports[playerId] : null;
  if (!mine) return 'Tell us who you drew first.';
  if (typeof preds !== 'object' || preds === null) return 'Bad prediction data.';
  const seen = new Map();
  for (const [r, g] of Object.entries(preds)) {
    if (!g) continue;
    if (!all.includes(r) || !all.includes(g)) return 'Unknown person in predictions.';
    if (r === g) return 'Nobody can be their own Secret Santa.';
    if (r === mine && g !== playerId) return 'You already know who is gifting your recipient: you!';
    if (g === playerId && r !== mine) return "You know you're not gifting them.";
    if (seen.has(g)) return 'Each person can only be guessed as one Santa.';
    seen.set(g, r);
  }
  if (requireComplete) {
    for (const r of all) if (!preds[r]) return 'Fill in every Santa before submitting.';
  }
  return null;
}

/** Players who count competitively: submitted a complete prediction set. */
function competitors(state) {
  return ids(state).filter((p) => state.submitted && state.submitted[p] && state.predictions && state.predictions[p]);
}

/** Competition ranking: 1, 2, 2, 4 ... (ties share a rank) */
function rankRows(rows, key) {
  const sorted = [...rows].sort((a, b) => b[key] - a[key]);
  let lastVal = null;
  let lastRank = 0;
  sorted.forEach((row, i) => {
    if (row[key] !== lastVal) {
      lastRank = i + 1;
      lastVal = row[key];
    }
    row.rank = lastRank;
  });
  return sorted;
}

/**
 * Scoreboard over a set of recipients (normally: revealed ones).
 * A player's own outgoing pair is never eligible for them.
 */
function scoreboard(state, recipients, giverOf) {
  const comps = competitors(state);
  const rows = comps.map((p) => {
    let correct = 0;
    let eligible = 0;
    for (const r of recipients) {
      const g = giverOf[r];
      if (!g || g === p) continue;
      eligible++;
      if (state.predictions[p][r] === g) correct++;
    }
    return { id: p, correct, eligible };
  });
  return rankRows(rows, 'correct');
}

/**
 * Vote breakdown for one recipient. Votes from the actual giver are excluded
 * (they knew the answer), so this is safe to show before the reveal too.
 */
function pairStats(state, r, giverOf) {
  const g = giverOf[r];
  const votes = {};
  const voters = {};
  let eligibleVoters = 0;
  for (const p of competitors(state)) {
    if (p === g) continue;
    const guess = state.predictions[p][r];
    if (!guess) continue;
    eligibleVoters++;
    votes[guess] = (votes[guess] || 0) + 1;
    (voters[guess] ||= []).push(p);
  }
  const correctCount = g ? votes[g] || 0 : 0;
  return { recipient: r, giver: g, votes, voters, eligibleVoters, correctCount, share: eligibleVoters ? correctCount / eligibleVoters : 0 };
}

/** Split a complete giver->recipient mapping into gift loops. */
function cycles(giverOf) {
  const next = {}; // giver -> recipient
  for (const [r, g] of Object.entries(giverOf)) if (g) next[g] = r;
  const seen = new Set();
  const loops = [];
  for (const start of Object.keys(next)) {
    if (seen.has(start)) continue;
    const loop = [];
    let cur = start;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      loop.push(cur);
      cur = next[cur];
    }
    loops.push({ members: loop, closed: cur === start });
  }
  return loops;
}

const pickMax = (rows, key) => {
  if (!rows.length) return [];
  const best = Math.max(...rows.map((r) => r[key]));
  return rows.filter((r) => r[key] === best);
};
const pickMin = (rows, key) => {
  if (!rows.length) return [];
  const worst = Math.min(...rows.map((r) => r[key]));
  return rows.filter((r) => r[key] === worst);
};

/** Everything the Wrapped finale needs, computed over revealed pairs only. */
function wrapped(state) {
  const { giverOf: fullKey } = answerKey(state);
  const revealed = (state.revealed || []).filter((r) => fullKey[r]);
  const giverOf = Object.fromEntries(revealed.map((r) => [r, fullKey[r]]));
  const comps = competitors(state);
  const board = scoreboard(state, revealed, giverOf);
  const pairs = revealed.map((r) => pairStats(state, r, giverOf));

  // Group accuracy: total correct eligible guesses / total eligible guesses.
  const totCorrect = board.reduce((s, r) => s + r.correct, 0);
  const totEligible = board.reduce((s, r) => s + r.eligible, 0);

  // Usual suspect: most suspected giver across eligible guesses (revealed pairs).
  const suspicion = {};
  for (const ps of pairs) for (const [g, c] of Object.entries(ps.votes)) suspicion[g] = (suspicion[g] || 0) + c;
  const suspRows = Object.entries(suspicion).map(([id, count]) => ({ id, count }));

  // Most common incorrect prediction (recipient, wrong giver).
  const wrongRows = [];
  for (const ps of pairs) {
    for (const [g, c] of Object.entries(ps.votes)) {
      if (g !== ps.giver) wrongRows.push({ recipient: ps.recipient, suspect: g, actual: ps.giver, count: c, of: ps.eligibleVoters });
    }
  }

  const pairRows = pairs.filter((p) => p.eligibleVoters > 0).map((p) => ({ ...p, pct: p.share }));
  const hiveMind = pickMax(pairRows, 'pct').filter((p) => p.correctCount > 0);
  const secretAgent = pickMin(pairRows, 'pct');

  // Plot twist: the revealed pair where the group's favourite guess was wrong by the
  // biggest margin over the truth. Distinct from Secret Agent (lowest share), it
  // celebrates a confident group consensus that turned out wrong.
  const twistRows = pairs
    .map((ps) => {
      const entries = Object.entries(ps.votes).filter(([g]) => g !== ps.giver);
      if (!entries.length) return null;
      entries.sort((a, b) => b[1] - a[1]);
      const [suspect, count] = entries[0];
      return { recipient: ps.recipient, actual: ps.giver, suspect, count, correctCount: ps.correctCount, of: ps.eligibleVoters, margin: count - ps.correctCount };
    })
    .filter((x) => x && x.margin > 0);
  const plotTwist = pickMax(twistRows, 'margin');
  const mostWrong = pickMax(wrongRows, 'count');

  const nonSubmitters = ids(state).filter((p) => !comps.includes(p));

  // Heatmap: recipients x suspected givers (eligible votes only).
  const heat = {};
  for (const ps of pairs) heat[ps.recipient] = ps.votes;

  return {
    revealedCount: revealed.length,
    total: state.participants.length,
    maxScore: Math.max(0, revealed.length - 1),
    accuracy: totEligible ? totCorrect / totEligible : 0,
    totCorrect,
    totEligible,
    board,
    nonSubmitters,
    masterDetective: board.length ? board.filter((r) => r.rank === 1 && r.correct > 0) : [],
    delusionalElf: board.length > 1 ? pickMin(board, 'correct') : [],
    usualSuspect: pickMax(suspRows, 'count'),
    hiveMind,
    secretAgent,
    plotTwist,
    mostWrong,
    heat,
    giverOf,
    pairs,
    loops: revealed.length === state.participants.length ? cycles(giverOf) : null,
  };
}

/** Personal Wrapped card for one player. */
function personal(state, p) {
  const w = wrapped(state);
  const row = w.board.find((r) => r.id === p) || null;
  const preds = (state.predictions && state.predictions[p]) || {};
  const guesses = Object.keys(w.giverOf).map((r) => ({
    recipient: r,
    guess: preds[r] || null,
    actual: w.giverOf[r],
    own: w.giverOf[r] === p,
    correct: preds[r] === w.giverOf[r],
  }));
  // How many people suspected this player (eligible votes)?
  let suspectedBy = 0;
  for (const ps of w.pairs) suspectedBy += ps.votes[p] || 0;
  const mySanta = w.giverOf[p] || null;
  const mySantaPair = w.pairs.find((ps) => ps.recipient === p) || null;
  return {
    id: p,
    submitted: !!row,
    correct: row ? row.correct : 0,
    eligible: row ? row.eligible : 0,
    rank: row ? row.rank : null,
    players: w.board.length,
    guesses,
    suspectedBy,
    mySanta,
    guessedMySanta: mySanta ? preds[p] === mySanta : false,
    mySantaCaughtBy: mySantaPair ? mySantaPair.correctCount : 0,
    mySantaOf: mySantaPair ? mySantaPair.eligibleVoters : 0,
  };
}

module.exports = {
  answerKey,
  outgoingOf,
  validateReport,
  validatePredictions,
  competitors,
  scoreboard,
  pairStats,
  cycles,
  wrapped,
  personal,
  rankRows,
  byId,
};
