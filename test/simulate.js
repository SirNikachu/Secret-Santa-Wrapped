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

  assert.ok((await call(host, 'host:lock')).ok);
  assert.strictEqual((await call(phones[p0], 'player:predict', { recipientId: ids[3], giverId: ids[4] })).ok, false, 'edits blocked after lock');
  if (STOP === 'locked') return process.exit(0);

  assert.ok((await call(host, 'host:startReveal')).ok);
  const order = [...allIds].sort(() => Math.random() - 0.5);
  for (const r of order) {
    assert.ok((await call(host, 'host:next', { recipientId: r })).ok);
    assert.ok((await call(host, 'host:reveal')).ok);
  }
  // Correction flow: swap is rejected when giver is already revealed elsewhere.
  const bad = await call(host, 'host:correct', { recipientId: order[0], giverId: Object.entries(draw).find(([, rr]) => rr === order[1])[0] });
  assert.strictEqual(bad.ok, false, 'duplicate giver on correction rejected');
  if (STOP === 'reveal') { await call(host, 'host:tv', { mode: 'leaderboard' }); return process.exit(0); }

  const fin = last(host);
  assert.ok((await call(host, 'host:finale')).ok);
  state = await fin;
  const w = state.wrapped;
  console.log('Finale: accuracy', Math.round(w.accuracy * 100) + '%', 'loops', w.loops.length, 'max', w.maxScore);
  console.log('Board:', w.board.map((r) => `#${r.rank} ${people.find((p) => p.id === r.id).name} ${r.correct}/${r.eligible}`).join(' | '));
  assert.ok(w.board.every((r) => r.eligible === allIds.length - 1), 'eligible = N-1 for every player');
  assert.strictEqual(w.nonSubmitters.length, 1);
  await wait(200);
  process.exit(0);
})().catch((e) => { console.error('SIM FAILED:', e.message); process.exit(1); });
