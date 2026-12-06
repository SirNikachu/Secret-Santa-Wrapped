// End-to-end rehearsal: 12 bot phones + host against a running server.
// Usage: node test/simulate.js [url] [pin] [stopAt] [yourName]
//   stopAt = lobby | locked | reveal | finale (default finale)
//   yourName = seats to leave free for real phones, comma-separated (e.g. Nik,Sai,Ben)
'use strict';
const { io } = require('socket.io-client');
const assert = require('assert');

const URL = process.argv[2] || 'http://localhost:3000';
const PIN = process.argv[3] || '1234';
const STOP = process.argv[4] || 'finale';
const HUMANS = (process.argv[5] || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);

const connect = () => new Promise((res) => { const s = io(URL, { transports: ['websocket'] }); s.on('connect', () => res(s)); });
const call = (s, ev, msg) => new Promise((res) => s.emit(ev, msg || {}, res));
const last = (s) => new Promise((res) => s.once('state', res));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// A small coloured PNG (stand-in for a gift-opening photo), no image library needed.
function testPhoto(hue) {
  const zlib = require('zlib');
  const W = 320, H = 240;
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = y * (W * 3 + 1) + 1 + x * 3, t = (x + y) / (W + H);
    raw[o] = (hue * 97 + 255 * t) % 256; raw[o + 1] = (hue * 53 + 120) % 256; raw[o + 2] = 255 - 200 * t;
  }
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  return 'data:image/png;base64,' + png.toString('base64');
}

function derangement(ids) {
  for (;;) {
    const p = [...ids].sort(() => Math.random() - 0.5);
    if (p.every((x, i) => x !== ids[i])) return Object.fromEntries(ids.map((g, i) => [g, p[i]]));
  }
}

(async () => {
  const host = await connect();
  const hs = last(host);
  assert.ok((await call(host, 'hello', { role: 'host', pin: PIN })).ok, 'host login');
  let state = await hs;
  const fresh = async () => { const p = last(host); await call(host, 'hello', { role: 'host', pin: PIN }); return p; };
  if (state.participants.length < 3) {
    // New games start empty: the host adds everyone (several names at once).
    assert.strictEqual((await call(host, 'host:lock')).ok, false, 'cannot lock with no players');
    const r = await call(host, 'host:participant:add', { name: 'Alex, Sam, Priya, Jordan, Taylor, Morgan, Casey, Riley, Jamie, Avery, Quinn, Drew' });
    assert.ok(r.ok, r.error);
    assert.strictEqual((await call(host, 'host:participant:add', { name: 'alex' })).ok, false, 'duplicate name rejected');
    state = await fresh();
    assert.strictEqual(state.participants.length, 12, 'bulk add');
    assert.ok((await call(host, 'host:participant:host', { id: state.participants[0].id })).ok);
    state = await fresh();
    assert.ok(state.participants[0].isHost && !state.participants[1].isHost, 'host label');
    console.log('✔ roster: bulk add, duplicate rejected, host label');
  }
  const people = state.participants;
  const allIds = people.map((p) => p.id);
  const humans = people.filter((p) => HUMANS.includes(p.name.toLowerCase()));
  const ids = allIds.filter((id) => !humans.some((h) => h.id === id)); // bot seats
  const draw = derangement(allIds); // giver -> recipient
  console.log('Draw:', Object.entries(draw).map(([g, r]) => `${people.find((p) => p.id === g).name}->${people.find((p) => p.id === r).name}`).join(', '));

  const phones = {};
  for (const p of people.filter((x) => ids.includes(x.id))) {
    const s = await connect();
    await call(s, 'hello', { role: 'player' });
    const c = await call(s, 'player:claim', { participantId: p.id });
    assert.ok(c.ok, c.error);
    phones[p.id] = s;
  }
  // Second claim of the same name must fail.
  const intruder = await connect();
  await call(intruder, 'hello', { role: 'player' });
  assert.strictEqual((await call(intruder, 'player:claim', { participantId: ids[0] })).ok, false, 'double claim blocked');

  // Validation checks.
  const p0 = ids[0];
  assert.strictEqual((await call(phones[p0], 'player:report', { recipientId: p0 })).ok, false, 'self draw rejected');

  let i = 0;
  for (const pid of ids) {
    const s = phones[pid];
    assert.ok((await call(s, 'player:report', { recipientId: draw[pid] })).ok);
    // Guess: the bot knows the truth for some recipients (skill varies), random otherwise.
    const skill = i++ / ids.length;
    const recips = allIds.filter((r) => r !== draw[pid]);
    const pool = allIds.filter((g) => g !== pid);
    const truthOf = Object.fromEntries(Object.entries(draw).map(([g, r]) => [r, g]));
    const guess = {};
    const used = new Set();
    for (const r of recips) {
      if (Math.random() < skill && truthOf[r] !== pid && !used.has(truthOf[r])) { guess[r] = truthOf[r]; used.add(truthOf[r]); }
    }
    // Fill the rest with a valid random assignment (retry until no self-gifts).
    for (let tries = 0; tries < 500; tries++) {
      const left = recips.filter((r) => !guess[r]);
      const free = pool.filter((g) => !used.has(g)).sort(() => Math.random() - 0.5);
      if (left.every((r, k) => free[k] !== r)) { left.forEach((r, k) => (guess[r] = free[k])); break; }
    }
    for (const [r, g] of Object.entries(guess)) {
      const res = await call(s, 'player:predict', { recipientId: r, giverId: g });
      assert.ok(res.ok, `predict ${res.error}`);
    }
    // Most bots leave a clue, pick a lock, and vote on superlatives.
    const CLUES = ['I have a dog', 'I was late today', 'I love spicy food', 'I play guitar', 'I hate the cold', 'I have been to Paris', 'I own too many hoodies', 'I am left-handed', 'I never finish my coffee', 'I can juggle', 'I collect mugs'];
    if (Math.random() < 0.8) assert.ok((await call(s, 'player:hint', { text: CLUES[i % CLUES.length] })).ok);
    if (Math.random() < 0.85) {
      const lr = recips[Math.floor(Math.random() * recips.length)];
      assert.ok((await call(s, 'player:lock', { recipientId: lr })).ok);
    }
    assert.strictEqual((await call(s, 'player:lock', { recipientId: draw[pid] })).ok, false, 'cannot lock own gift');
    for (const sp of state.superlatives) {
      const others = allIds.filter((x) => x !== pid);
      assert.ok((await call(s, 'player:supVote', { promptId: sp.id, personId: others[Math.floor(Math.random() * others.length)] })).ok);
    }
    // Last player doesn't submit (spectator test).
    if (pid !== ids[ids.length - 1]) {
      const sub = await call(s, 'player:submit');
      assert.ok(sub.ok, `submit ${sub.error}`);
    }
  }
  // Duplicate-suspect via predict should "move", never duplicate; invalid self-guess should fail.
  assert.strictEqual((await call(phones[p0], 'player:predict', { recipientId: ids[1], giverId: ids[1] })).ok, false, 'self-gift guess rejected');

  // Privacy: another player's view must not contain anyone else's predictions or reports.
  const peek = last(phones[ids[2]]);
  await call(phones[ids[2]], 'player:predict', { recipientId: draw[ids[2]], giverId: ids[2] });
  const v = await peek;
  const raw = JSON.stringify(v);
  assert.ok(!raw.includes('"reports"') && !raw.includes('"token"'), 'no reports/tokens leak');
  const others = JSON.stringify({ ...v, me: null });
  assert.ok(!others.includes('"locks"') && !others.includes('"supVotes"') && !others.includes('"lockOn"') && !others.includes('"predictions"'), 'no other players locks/votes/guesses leak');
  assert.ok(v.hints.length > 0 && v.hints.every((h) => Object.keys(h).sort().join() === 'id,recipient,text'), 'clues carry no giver');
  assert.strictEqual(v.leaderboard, null);
  assert.strictEqual(v.me.id, ids[2]);
  const hv = last(host);
  await call(host, 'host:tv', { mode: 'auto' });
  const h = await hv;
  assert.ok(!JSON.stringify(h).includes('"predictions"'), 'host sees no predictions');
  if (humans.length <= 1) assert.strictEqual(h.host.keyHealth.known, allIds.length, 'answer key complete from reports');
  console.log('Lobby OK: joined', h.counts.joined, 'submitted', h.counts.submitted);
  for (const hu of humans) console.log(`>>> ${hu.name} drew ${people.find((p) => p.id === draw[hu.id]).name}`);
  if (STOP === 'lobby') return process.exit(0);

  const csvEarly = await fetch(`${URL}/export.csv?pin=${PIN}`);
  assert.strictEqual(csvEarly.status, 400, 'CSV blocked before finale');
  assert.ok((await call(host, 'host:lock')).ok);
  assert.strictEqual((await call(phones[p0], 'player:predict', { recipientId: ids[3], giverId: ids[4] })).ok, false, 'edits blocked after lock');
  if (STOP === 'locked') return process.exit(0);

  assert.ok((await call(host, 'host:startReveal')).ok);
  const order = [...allIds].sort(() => Math.random() - 0.5);
  const tv = await connect();
  await call(tv, 'hello', { role: 'tv' });
  let reacts = 0;
  tv.on('react', () => reacts++);
  let calloutCount = 0;
  let photosOnTv = 0;
  tv.on('opening', () => photosOnTv++);
  assert.strictEqual((await call(phones[ids[1]], 'photo:opening', { recipientId: order[0], dataUrl: testPhoto(0) })).ok, false, 'no photo before the gift is revealed');
  let photoNo = 0;
  const giverOfR = Object.fromEntries(Object.entries(draw).map(([g, rr]) => [rr, g]));
  const finalTally = {}; // botId -> expected net points from final answers
  let finalCastTotal = 0;
  for (const r of order) {
    assert.ok((await call(host, 'host:next', { recipientId: r })).ok);
    if (r === order[0]) assert.strictEqual((await call(phones[ids[0] === giverOfR[r] ? ids[1] : ids[0]], 'player:rate', { recipientId: r, stars: 7 })).ok, false, 'no rating before the reveal');
    // Final answers while the gift is opened: bots vote right ~55%, wrong ~25%, skip ~20%.
    const realG = giverOfR[r];
    for (const id of ids) {
      if (id === realG) {
        assert.strictEqual((await call(phones[id], 'player:final', { recipientId: r, giverId: ids.find((x) => x !== r && x !== id) })).ok, false, 'Santa cannot vote on own gift');
        continue;
      }
      const roll = Math.random();
      if (roll < 0.2) continue;
      const wrongs = allIds.filter((x) => x !== r && x !== id && x !== realG);
      const pick = roll < 0.75 || !wrongs.length ? realG : wrongs[Math.floor(Math.random() * wrongs.length)];
      if (pick === id) continue;
      const res = await call(phones[id], 'player:final', { recipientId: r, giverId: pick });
      if (!res.ok) { assert.ok(/spectating/.test(res.error), res.error); continue; }
      finalTally[id] = (finalTally[id] || 0) + (pick === realG ? 1 : -1);
      finalCastTotal++;
    }
    const someone = ids.find((x) => x !== realG && x !== r);
    assert.strictEqual((await call(phones[someone], 'player:final', { recipientId: r, giverId: someone })).ok, false, 'cannot vote for yourself');
    assert.strictEqual((await call(phones[someone], 'player:final', { recipientId: r, giverId: r })).ok, false, 'nobody is their own Santa');
    const openView = await new Promise((res) => { tv.once('state', res); tv.emit('hello', { role: 'tv' }, () => {}); });
    assert.strictEqual(openView.current.finalVotes, null, 'final votes hidden while voting is open');
    assert.ok(openView.current.finalCast >= 0 && openView.current.finalEligible > 0);
    const closedP = last(tv);
    assert.ok((await call(host, 'host:closeVotes')).ok, 'close votes');
    const closedView = await closedP;
    assert.strictEqual(closedView.current.stage, 'closed');
    assert.strictEqual(Object.values(closedView.current.finalVotes).reduce((a, b) => a + b, 0), closedView.current.finalCast, 'final votes shown once closed');
    assert.strictEqual(closedView.current.giver, null, 'giver still hidden when voting closes');
    assert.strictEqual((await call(phones[someone], 'player:final', { recipientId: r, giverId: realG })).ok, false, 'no voting after close');
    const tvState = last(tv);
    assert.ok((await call(host, 'host:reveal')).ok);
    const ts = await tvState;
    assert.strictEqual(typeof ts.current.finalCorrect, 'number', 'final answers scored at reveal');
    calloutCount += (ts.current.callouts || []).length;
    assert.ok(ts.leaderboard.rows.every((row) => !('lockOn' in row)), 'locks private during reveal');
    phones[ids[0]].emit('player:react', { e: '🔥' });
    // Everyone rates the gift 1-10 (bots are generous); the Santa can't rate their own.
    for (const id of ids) {
      const res = await call(phones[id], 'player:rate', { recipientId: r, stars: 3 + Math.floor(Math.random() * 8) });
      if (id === giverOfR[r]) assert.strictEqual(res.ok, false, 'Santa cannot rate own gift');
      else assert.ok(res.ok, 'rate ' + res.error);
    }
    assert.strictEqual((await call(phones[ids.find((id) => id !== giverOfR[r])], 'player:rate', { recipientId: r, stars: 11 })).ok, false, 'max 10 stars');
    // Someone (never the recipient) snaps most gifts being opened.
    if (photoNo < 9) {
      const snapper = ids.find((id) => id !== r && !phones[id].data_snapped) || ids.find((id) => id !== r);
      phones[snapper].data_snapped = true;
      const pr = await call(phones[snapper], 'photo:opening', { recipientId: r, dataUrl: testPhoto(photoNo++) });
      assert.ok(pr.ok, 'photo ' + pr.error);
    }
  }
  // Per-gift cap: 4 photos max.
  const capR = order[0];
  for (let k = 0, sent = 0; sent < 3; k++) {
    const ph = phones[ids[(k + 3) % ids.length]];
    if (ids[(k + 3) % ids.length] === capR) continue;
    await wait(10);
    const rr = await call(ph, 'photo:opening', { recipientId: capR, dataUrl: testPhoto(20 + k) });
    if (rr.ok) sent++;
    else assert.ok(/still sending/.test(rr.error), rr.error);
    if (!rr.ok) await wait(400); // that phone sent one a moment ago; try the next
    if (k > 60) throw new Error('could not reach photo cap');
  }
  const over = await call(host, 'photo:opening', { recipientId: capR, dataUrl: testPhoto(30) });
  assert.strictEqual(over.ok, false, 'max 4 photos per gift');
  // Host can take one down.
  const hsP = last(host);
  await call(host, 'host:tv', { mode: 'auto' });
  const withPhotos = await hsP;
  assert.ok(withPhotos.openings.length >= 10, 'openings listed');
  assert.ok((await call(host, 'host:opening:remove', { id: withPhotos.openings.find((o) => o.recipient === capR).id })).ok);
  assert.ok((await call(host, 'photo:opening', { recipientId: capR, dataUrl: testPhoto(31) })).ok, 'host can add after a removal');
  await wait(150);
  assert.ok(reacts > 0, 'reactions reach the TV');
  const rv = last(phones[ids[2]]);
  await call(phones[ids[2]], 'player:rate', { recipientId: order[0], stars: 0 });
  const rview = await rv;
  assert.ok(rview.ratings.length === allIds.length && rview.ratings.every((g) => Object.keys(g).sort().join() === 'avg,count,giver,rank,recipient'), 'ratings are averages only');
  assert.ok(!(order[0] in rview.me.ratings), 'cleared rating');
  console.log('Reveal OK: callouts shown', calloutCount, '· reactions relayed', reacts, '· photos popped on TV', photosOnTv);
  assert.ok(photosOnTv >= 10, 'photos reach the TV');
  // Correction flow: swap is rejected when giver is already revealed elsewhere.
  const bad = await call(host, 'host:correct', { recipientId: order[0], giverId: Object.entries(draw).find(([, rr]) => rr === order[1])[0] });
  assert.strictEqual(bad.ok, false, 'duplicate giver on correction rejected');
  if (STOP === 'reveal') { await call(host, 'host:tv', { mode: 'leaderboard' }); return process.exit(0); }

  const fin = last(host);
  assert.ok((await call(host, 'host:finale')).ok);
  state = await fin;
  const w = state.wrapped;
  console.log('Finale: accuracy', Math.round(w.accuracy * 100) + '%', 'loops', w.loops.length, 'max', w.maxScore);
  console.log('Board:', w.board.map((r) => `#${r.rank} ${people.find((p) => p.id === r.id).name} ${r.points}pts ${r.correct}/${r.eligible}${r.lock === 'win' ? '🔒✓' : r.lock === 'loss' ? '🔒✗' : ''}`).join(' | '));
  assert.ok(w.board.every((r) => r.eligible === allIds.length - 1), 'eligible = N-1 for every player');
  if (!humans.length) assert.strictEqual(w.nonSubmitters.length, 1);
  console.log('Locks:', w.locks.wins.length, 'hit of', w.locks.total, '· superlatives', w.superlatives.length, '· personalities', Object.values(w.personalities).map((p) => p.key).join(','));
  const csv = await fetch(`${URL}/export.csv?pin=${PIN}`);
  assert.strictEqual(csv.status, 200, 'CSV works in finale');
  const csvText = await csv.text();
  assert.ok(csvText.includes('clue,'), 'CSV includes clues');
  assert.ok(csvText.includes('gift_rating,'), 'CSV includes gift ratings');
  assert.strictEqual(w.ratings.length, allIds.length, 'every gift rated');
  // Final answers: +1 / -1 each, on top of the normal points.
  for (const row of w.board) {
    const lockPts = row.lock === 'win' ? 1 : row.lock === 'loss' ? -1 : 0;
    assert.strictEqual(row.finalRight - row.finalWrong, finalTally[row.id] || 0, 'final answer points for ' + row.id);
    assert.strictEqual(row.points, row.correct + lockPts + row.finalRight - row.finalWrong, 'points add up');
  }
  assert.ok(w.finals && w.finals.cast === finalCastTotal, 'wrapped final-answer summary');
  assert.ok(csvText.includes('final_answer,'), 'CSV includes final answers');
  console.log(`Final answers OK: ${finalCastTotal} cast, ${Math.round(w.finals.accuracy * 100)}% right, ${w.finals.changed} changed their mind`);
  assert.ok(w.bestGift.length >= 1);
  const best = w.bestGift[0];
  console.log('Best gift:', people.find((p) => p.id === best.giver).name, '->', people.find((p) => p.id === best.recipient).name, best.avg + '/10 from', best.count);
  const finP = last(phones[ids[0]]);
  await call(host, 'host:slide', { index: 0 });
  const pv = await finP;
  assert.ok(pv.me.personal.myGiftRating && pv.me.personal.receivedRating, 'personal rating cards');
  assert.strictEqual((await call(phones[ids[1]], 'player:rate', { recipientId: order[0], stars: 5 })).ok, false, 'ratings close at the finale');
  assert.ok(state.openings.length >= 10 && state.openings.every((o) => o.url.startsWith('/photos/')), 'photos in finale state');
  const img = await fetch(URL + state.openings[0].url);
  assert.strictEqual(img.status, 200, 'photo is served');
  // Wrong host PINs: the 6th try from the same address is refused even with the right PIN.
  if (process.argv.includes('--pin-lockout')) {
    const bad = await connect();
    for (let k = 0; k < 5; k++) assert.strictEqual((await call(bad, 'hello', { role: 'host', pin: 'nope' + k })).ok, false);
    const locked = await call(bad, 'hello', { role: 'host', pin: PIN });
    assert.ok(!locked.ok && /Too many/.test(locked.error), 'PIN lockout after 5 wrong tries');
    console.log('PIN lockout OK');
  }
  // Auto-export: the server saves photos + rendered slides a few seconds into the finale.
  if (process.argv.includes('--export')) {
    const fs = require('fs');
    const path = require('path');
    let ex = {};
    for (let t = 0; t < 600 && !(ex.at || ex.error); t++) { await wait(1000); ex = (await fresh()).host.export || {}; }
    assert.ok(ex.at && !ex.error, 'export finished: ' + (ex.error || 'timed out'));
    const after0 = await fresh();
    const count = (d) => (fs.existsSync(path.join(ex.dir, d)) ? fs.readdirSync(path.join(ex.dir, d)).length : 0);
    assert.ok(count('1 Gift openings') >= 10, 'opening photos exported');
    assert.ok(count('3 Wrapped slides (TV)') >= 10, 'slides rendered');
    assert.strictEqual(count('4 Personal Wrapped (phones)'), ids.length, 'one story folder per bot');
    const spectators = (after0.leaderboard.nonSubmitters || []).filter((id) => ids.includes(id)).length;
    assert.strictEqual(count('5 Scorecards'), ids.length - spectators, 'one scorecard per competing bot');
    const after = await fresh();
    assert.strictEqual(after.finaleSlide, 0, 'export never moved the real TV');
    console.log(`Export OK: ${ex.files} files in ${ex.dir}`);
  }
  // New group: everyone removed, old game archived.
  if (process.argv.includes('--new-group')) {
    assert.ok((await call(host, 'host:reset', { confirm: 'RESET', newGroup: true })).ok);
    const s3 = await fresh();
    assert.strictEqual(s3.participants.length, 0, 'new group starts empty');
    assert.strictEqual(s3.phase, 'lobby');
    console.log('New group OK');
  }
  await wait(200);
  process.exit(0);
})().catch((e) => { console.error('SIM FAILED:', e.message); process.exit(1); });
