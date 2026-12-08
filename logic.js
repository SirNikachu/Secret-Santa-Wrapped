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
    let lock = null;
    const lockR = state.locks ? state.locks[p] : null;
    let finalRight = 0;
    let finalWrong = 0;
    for (const r of recipients) {
      const g = giverOf[r];
      if (!g || g === p) continue;
      eligible++;
      const hit = state.predictions[p][r] === g;
      if (hit) correct++;
      if (r === lockR) lock = hit ? 'win' : 'loss';
      // Final answer (re-vote while the gift is opened): right = +1, wrong = -1, skipped = 0.
      const fin = state.finals && state.finals[r] ? state.finals[r][p] : null;
      if (fin) { if (fin === g) finalRight++; else finalWrong++; }
    }
    // Lock of the night: right = +1 bonus (2 points total), wrong = -1.
    const points = correct + (lock === 'win' ? 1 : 0) - (lock === 'loss' ? 1 : 0) + finalRight - finalWrong;
    return { id: p, correct, eligible, points, finalRight, finalWrong, lock: lockR ? lock || 'pending' : null, lockOn: lockR || null };
  });
  return rankRows(rows, 'points');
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

/**
 * Final answers for one recipient (cast while the gift is being opened).
 * Only competitors count, and the actual giver's vote (if any) is ignored.
 * Also reports how many changed their mind from their starting guess.
 */
function finalStats(state, r, giverOf) {
  const g = giverOf[r];
  const votes = {};
  let cast = 0;
  let changed = 0;
  const comps = competitors(state).filter((p) => p !== g);
  const fin = (state.finals && state.finals[r]) || {};
  for (const p of comps) {
    const v = fin[p];
    if (!v) continue;
    cast++;
    votes[v] = (votes[v] || 0) + 1;
    if (state.predictions[p] && state.predictions[p][r] !== v) changed++;
  }
  return { recipient: r, votes, cast, eligible: comps.length, changed, correctCount: g ? votes[g] || 0 : 0 };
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

/**
 * Extra finale awards. Each is null (or an empty list) when there isn't enough to say,
 * so its slide is skipped. All based on revealed pairs and competitors only.
 */
function extraAwards(state, revealed, giverOf, board) {
  const comps = competitors(state);
  const finals = state.finals || {};
  const preds = state.predictions || {};
  const out = {};

  // Mind games: final answers compared with first guesses.
  const mind = comps.map((p) => {
    let cast = 0, changed = 0, talkedOut = 0, goodSwitch = 0;
    for (const r of revealed) {
      const g = giverOf[r];
      const v = finals[r] ? finals[r][p] : null;
      if (!v || g === p) continue;
      cast++;
      const first = preds[p] ? preds[p][r] : null;
      if (first !== v) {
        changed++;
        if (first === g && v !== g) talkedOut++;
        if (first !== g && v === g) goodSwitch++;
      }
    }
    return { id: p, cast, changed, talkedOut, goodSwitch };
  });
  const voted = mind.filter((m) => m.cast > 0);
  out.flipFlopper = pickMax(voted, 'changed').filter((m) => m.changed >= 2);
  out.ironWill = voted.filter((m) => m.cast >= 3 && m.changed === 0);
  out.talkedOut = pickMax(voted, 'talkedOut').filter((m) => m.talkedOut >= 1);
  out.bestSwitch = pickMax(voted, 'goodSwitch').filter((m) => m.goodSwitch >= 1);

  // Comeback Kid: biggest climb from their lowest rank (after 2+ reveals) to the final rank.
  if (revealed.length >= 4 && board.length >= 3) {
    const finalRank = Object.fromEntries(board.map((r) => [r.id, r.rank]));
    const worst = {};
    for (let k = 2; k < revealed.length; k++) {
      for (const r of scoreboard(state, revealed.slice(0, k), giverOf)) worst[r.id] = Math.max(worst[r.id] || 0, r.rank);
    }
    const climbs = board.map((r) => ({ id: r.id, from: worst[r.id] || r.rank, to: finalRank[r.id], climb: (worst[r.id] || r.rank) - finalRank[r.id] }));
    out.comeback = pickMax(climbs, 'climb').filter((c) => c.climb >= 2);
  } else out.comeback = [];

  // Speed Demon / Last-Minute: first and last to submit guesses.
  const subs = comps.filter((p) => state.submitted && state.submitted[p]).map((p) => ({ id: p, t: Date.parse(state.submitted[p]) })).filter((x) => !isNaN(x.t));
  if (subs.length >= 3) {
    subs.sort((a, b) => a.t - b.t);
    out.speed = { first: subs[0].id, last: subs[subs.length - 1].id, gapMin: Math.round((subs[subs.length - 1].t - subs[0].t) / 60000) };
  } else out.speed = null;

  // Clues: which anonymous clue gave it away, and which fooled the room.
  const clueRows = [];
  for (const r of revealed) {
    const g = giverOf[r];
    const h = state.hints && state.hints[g];
    if (!h || !h.text) continue;
    const ps = pairStats(state, r, giverOf);
    if (!ps.eligibleVoters) continue;
    clueRows.push({ giver: g, recipient: r, text: h.text, right: ps.correctCount, of: ps.eligibleVoters, share: ps.correctCount / ps.eligibleVoters });
  }
  if (clueRows.length >= 2) {
    const give = pickMax(clueRows, 'share')[0];
    const herring = pickMin(clueRows, 'share')[0];
    out.clues = give.share > herring.share ? { giveaway: give, herring } : null;
  } else out.clues = null;

  // Paparazzi: most gift-opening photos taken.
  const shots = {};
  for (const o of state.openings || []) if (o.by && state.participants.some((p) => p.id === o.by)) shots[o.by] = (shots[o.by] || 0) + 1;
  const shotRows = Object.entries(shots).map(([id, n]) => ({ id, n }));
  // Needs 3+ photos in all and a top snapper with 2+, so a pile of one-photo ties never wins.
  const shotTop = pickMax(shotRows, 'n');
  out.paparazzi = shotRows.reduce((s, x) => s + x.n, 0) >= 3 && shotTop.length && shotTop[0].n >= 2 ? shotTop : [];

  // Reactions: the most hyped-up person and the favourite emoji.
  const rc = state.reactCounts || {};
  const perPerson = Object.entries(rc).map(([id, m]) => ({ id, n: Object.values(m).reduce((a, b) => a + b, 0) })).filter((x) => state.participants.some((p) => p.id === x.id));
  const total = perPerson.reduce((s, x) => s + x.n, 0);
  if (total >= 5) {
    const byEmoji = {};
    for (const m of Object.values(rc)) for (const [e, n] of Object.entries(m)) byEmoji[e] = (byEmoji[e] || 0) + n;
    const fav = Object.entries(byEmoji).sort((a, b) => b[1] - a[1])[0];
    out.reactions = { total, top: pickMax(perPerson, 'n'), emoji: fav[0], emojiCount: fav[1] };
  } else out.reactions = null;

  // Gift Swap: two people who were each other's Santa.
  const swaps = [];
  for (const r of revealed) {
    const g = giverOf[r];
    if (g && giverOf[g] === r && r < g) swaps.push({ a: g, b: r });
  }
  out.swaps = swaps;
  return out;
}

/** Personal extras: detective twin, nemesis, and who suspected you most. */
function personalExtras(state, p, giverOf) {
  const comps = competitors(state);
  const preds = state.predictions || {};
  const mine = preds[p] || {};
  let twin = null;
  if (comps.includes(p)) {
    for (const o of comps) {
      if (o === p) continue;
      const theirs = preds[o] || {};
      let same = 0, both = 0;
      for (const r of Object.keys(mine)) {
        if (r === p || r === o || !theirs[r]) continue;
        both++;
        if (theirs[r] === mine[r]) same++;
      }
      if (both && same >= 2 && (!twin || same > twin.same)) twin = { id: o, same, of: both };
    }
  }
  // Nemesis: your closest rival on the final leaderboard (just ahead of you; if you won, the runner-up).
  let nemesis = null;
  const board = scoreboard(state, Object.keys(giverOf), giverOf);
  const me = board.find((r) => r.id === p);
  if (me && board.length >= 2) {
    const ahead = board.filter((r) => r.id !== p && r.points >= me.points).sort((a, b) => a.points - b.points)[0];
    const behind = board.filter((r) => r.id !== p && r.points <= me.points).sort((a, b) => b.points - a.points)[0];
    const pick = me.rank === 1 ? behind : ahead;
    if (pick) nemesis = { id: pick.id, gap: Math.abs(pick.points - me.points), ahead: pick.points > me.points, tied: pick.points === me.points };
  }
  // Suspects: everyone who named me as a Santa, and for whom (one guess each, by the rules).
  const suspects = [];
  for (const o of comps) {
    if (o === p) continue;
    for (const [r, g] of Object.entries(preds[o] || {})) if (g === p && r !== o && r in giverOf) suspects.push({ id: o, recipient: r, right: giverOf[r] === p });
  }
  return { twin, nemesis, suspects };
}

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

  // Locks of the night.
  const lockRows = board.filter((r) => r.lock === 'win' || r.lock === 'loss');
  const locks = {
    total: lockRows.length,
    wins: lockRows.filter((r) => r.lock === 'win').map((r) => r.id),
    losses: lockRows.filter((r) => r.lock === 'loss').map((r) => r.id),
  };

  // Hottest streak across the reveal order.
  const st = streaks(state, revealed, giverOf);
  const hottestStreak = pickMax(Object.entries(st.best).map(([id, best]) => ({ id, best })), 'best').filter((r) => r.best >= 2);

  // Detective personalities.
  const topGuess = {};
  for (const ps of pairs) {
    const m = Math.max(0, ...Object.values(ps.votes));
    topGuess[ps.recipient] = new Set(Object.entries(ps.votes).filter(([, c]) => m > 0 && c === m).map(([g]) => g));
  }
  const personalities = {};
  for (const row of board) personalities[row.id] = personality(state, row, giverOf, topGuess, st.best[row.id] || 0);

  // Gift ratings (stars from phones after each reveal).
  const ratings = giftRatings(state, giverOf);

  // Final answers (re-votes while each gift was opened).
  const finRows = board.map((r) => ({ id: r.id, net: r.finalRight - r.finalWrong, right: r.finalRight, cast: r.finalRight + r.finalWrong }));
  const finCast = finRows.reduce((s, r) => s + r.cast, 0);
  const finRight = finRows.reduce((s, r) => s + r.right, 0);
  let finChanged = 0;
  let finSaves = 0; // changed their mind AND the final answer was right
  for (const r of revealed) {
    const fs = finalStats(state, r, giverOf);
    finChanged += fs.changed;
    for (const p of competitors(state)) {
      const v = state.finals && state.finals[r] ? state.finals[r][p] : null;
      if (v && p !== giverOf[r] && v === giverOf[r] && state.predictions[p][r] !== v) finSaves++;
    }
  }
  const finals = finCast
    ? { cast: finCast, right: finRight, accuracy: finRight / finCast, changed: finChanged, saves: finSaves, closers: pickMax(finRows.filter((r) => r.cast), 'net').filter((r) => r.net > 0) }
    : null;

  return {
    finals,
    awards: extraAwards(state, revealed, giverOf, board),
    revealedCount: revealed.length,
    total: state.participants.length,
    maxScore: Math.max(0, revealed.length - 1),
    accuracy: totEligible ? totCorrect / totEligible : 0,
    totCorrect,
    totEligible,
    board,
    nonSubmitters,
    masterDetective: pickMax(board, 'correct').filter((r) => r.correct > 0),
    locks,
    hottestStreak,
    personalities,
    superlatives: superlativeResults(state),
    ratings,
    bestGift: ratings.filter((x) => x.rank === 1),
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
  for (const g of guesses) g.locked = !!row && row.lockOn === g.recipient;
  const gave = w.ratings.find((x) => x.giver === p);
  const got = w.ratings.find((x) => x.recipient === p);
  return {
    myGiftRating: gave ? { recipient: gave.recipient, avg: gave.avg, count: gave.count, rank: gave.rank, of: w.ratings.length } : null,
    receivedRating: got ? { giver: got.giver, avg: got.avg, count: got.count } : null,
    id: p,
    submitted: !!row,
    points: row ? row.points : 0,
    lock: row && row.lockOn ? { recipient: row.lockOn, guess: preds[row.lockOn] || null, result: row.lock } : null,
    personality: w.personalities[p] || null,
    superlativesWon: w.superlatives.filter((s) => s.winners.some((x) => x.id === p)).map((s) => s.text),
    correct: row ? row.correct : 0,
    eligible: row ? row.eligible : 0,
    finalRight: row ? row.finalRight : 0,
    finalWrong: row ? row.finalWrong : 0,
    rank: row ? row.rank : null,
    players: w.board.length,
    guesses,
    suspectedBy,
    mySanta,
    guessedMySanta: mySanta ? preds[p] === mySanta : false,
    mySantaCaughtBy: mySantaPair ? mySantaPair.correctCount : 0,
    mySantaOf: mySantaPair ? mySantaPair.eligibleVoters : 0,
    // Twin, nemesis and suspects show other players' guesses, so they wait for the finale.
    ...(state.phase === 'finale' ? personalExtras(state, p, w.giverOf) : { twin: null, nemesis: null, suspects: [] }),
  };
}

/** Current and best run of consecutive correct eligible guesses, following the reveal order. */
function streaks(state, order, giverOf) {
  const current = {};
  const best = {};
  for (const p of competitors(state)) {
    let c = 0;
    let b = 0;
    for (const r of order) {
      const g = giverOf[r];
      if (!g || g === p) continue; // your own gift neither extends nor breaks a streak
      if (state.predictions[p][r] === g) b = Math.max(b, ++c);
      else c = 0;
    }
    current[p] = c;
    best[p] = b;
  }
  return { current, best };
}

/**
 * TV callouts for the reveal that just happened: hot streaks, broken streaks,
 * big leaderboard climbs and lock results. giverOf must only hold revealed pairs.
 */
function callouts(state, giverOf) {
  const order = state.revealed || [];
  if (!order.length) return [];
  const last = order[order.length - 1];
  const g = giverOf[last];
  const prev = streaks(state, order.slice(0, -1), giverOf);
  const now = streaks(state, order, giverOf);
  const out = [];
  for (const p of competitors(state)) {
    if (p === g) continue;
    const hit = state.predictions[p][last] === g;
    if (state.locks && state.locks[p] === last) out.push({ type: hit ? 'lockwin' : 'lockloss', id: p });
    if (hit && now.current[p] >= 3) out.push({ type: 'streak', id: p, n: now.current[p] });
    if (!hit && prev.current[p] >= 3) out.push({ type: 'snap', id: p, n: prev.current[p] });
  }
  if (order.length > 2) {
    const before = Object.fromEntries(scoreboard(state, order.slice(0, -1), giverOf).map((r) => [r.id, r.rank]));
    for (const r of scoreboard(state, order, giverOf)) {
      const climb = before[r.id] - r.rank;
      if (climb >= 3) out.push({ type: 'climb', id: r.id, rank: r.rank, climb });
    }
  }
  const prio = { lockwin: 0, lockloss: 1, streak: 2, snap: 3, climb: 4 };
  return out.sort((a, b) => prio[a.type] - prio[b.type] || (b.n || 0) - (a.n || 0));
}

const PERSONAS = {
  profiler: { emoji: '🔎', name: 'The Profiler', line: 'You read this group like an open book.' },
  sharpshooter: { emoji: '🎯', name: 'The Sharpshooter', line: 'Called your shot, and hit it.' },
  hothand: { emoji: '🔥', name: 'The Hot Hand', line: 'Once you got going, you could not miss.' },
  drone: { emoji: '🐝', name: 'The Hive Mind', line: 'You thought exactly what everyone else thought.' },
  conspiracy: { emoji: '🧶', name: 'The Conspiracy Theorist', line: 'You saw connections nobody else did.' },
  gambler: { emoji: '🎲', name: 'The Gambler', line: 'Bet big. Lost bigger.' },
  trusting: { emoji: '😇', name: 'The Trusting Soul', line: 'You see the best in people. It shows.' },
  wildcard: { emoji: '🃏', name: 'The Wildcard', line: 'Unpredictable. Just like your guesses.' },
};

/** Pick a "detective personality" from a player's stats (first rule that matches wins). */
function personality(state, row, giverOf, topGuess, bestStreak) {
  const acc = row.eligible ? row.correct / row.eligible : 0;
  let n = 0;
  let withCrowd = 0;
  for (const r of Object.keys(giverOf)) {
    if (giverOf[r] === row.id) continue;
    const g = state.predictions[row.id][r];
    if (!g) continue;
    n++;
    if (topGuess[r] && topGuess[r].has(g)) withCrowd++;
  }
  const crowd = n ? withCrowd / n : 0;
  let key = 'wildcard';
  if (acc >= 0.6 && row.eligible >= 3) key = 'profiler';
  else if (row.lock === 'win') key = 'sharpshooter';
  else if (bestStreak >= 3) key = 'hothand';
  else if (crowd >= 0.55 && n >= 3) key = 'drone';
  else if (crowd <= 0.15 && n >= 3) key = 'conspiracy';
  else if (row.lock === 'loss') key = 'gambler';
  else if (row.correct === 0) key = 'trusting';
  return { key, ...PERSONAS[key], accuracy: acc, crowd };
}

/**
 * Gift ratings (1-10 stars) for the given pairs (normally: revealed ones).
 * A Santa's own rating of their gift never counts. Only averages and counts are
 * returned, never who gave which score. Ranked by average; ties share a rank.
 */
function giftRatings(state, giverOf) {
  const rows = [];
  for (const [r, g] of Object.entries(giverOf)) {
    if (!g) continue;
    const vals = Object.entries((state.ratings || {})[r] || {})
      .filter(([rater, v]) => rater !== g && Number.isInteger(v) && v >= 1 && v <= 10)
      .map(([, v]) => v);
    if (!vals.length) continue;
    const avg = Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
    rows.push({ recipient: r, giver: g, avg, count: vals.length });
  }
  rows.sort((a, b) => b.avg - a.avg || b.count - a.count);
  return rankRows(rows, 'avg');
}

/** Lobby superlative votes -> winners (ties shared). Prompts nobody voted on are dropped. */
function superlativeResults(state) {
  const all = ids(state);
  return (state.superlatives || [])
    .map((sp) => {
      const votes = {};
      let total = 0;
      for (const v of Object.values(state.supVotes || {})) {
        const t = v && v[sp.id];
        if (t && all.includes(t)) {
          votes[t] = (votes[t] || 0) + 1;
          total++;
        }
      }
      const rows = Object.entries(votes).map(([id, count]) => ({ id, count }));
      return { id: sp.id, text: sp.text, total, winners: pickMax(rows, 'count') };
    })
    .filter((s) => s.total > 0);
}

module.exports = {
  streaks,
  callouts,
  personality,
  superlativeResults,
  giftRatings,
  PERSONAS,
  answerKey,
  outgoingOf,
  validateReport,
  validatePredictions,
  competitors,
  scoreboard,
  pairStats,
  finalStats,
  extraAwards,
  personalExtras,
  cycles,
  wrapped,
  personal,
  rankRows,
  byId,
};
