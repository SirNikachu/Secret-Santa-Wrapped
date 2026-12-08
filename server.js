// Secret Santa Wrapped: one Node server for the player phones, the host phone and the TV.
// Run: npm start   (then open the printed URLs)

'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const L = require('./logic');
const { createExporter, findBrowser } = require('./exporter');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const PHOTO_DIR = path.join(DATA_DIR, 'photos');
const STATE_FILE = path.join(DATA_DIR, 'game.json');
fs.mkdirSync(PHOTO_DIR, { recursive: true });

const DEFAULT_SUPERLATIVES = [
  'Most likely to regift',
  'Worst at keeping a secret',
  'Most likely to show up late to the gift exchange',
  'Most likely to spend over the limit',
  'Best gift wrapper',
  'Most competitive about this game',
];
const REACTIONS = ['😱', '🎯', '🤡', '🔥', '😂', '👀', '🎉', '💀'];
const MAX_PLAYERS = 40;

const newId = () => crypto.randomBytes(5).toString('hex');
const newToken = () => crypto.randomBytes(18).toString('hex');
const defaultEventName = () => `Secret Santa Wrapped ${new Date().getFullYear()}`;

function freshGame(participants) {
  return {
    version: 1,
    eventName: defaultEventName(),
    hostPin: process.env.HOST_PIN || String(crypto.randomInt(1000, 10000)),
    phase: 'lobby', // lobby -> locked -> reveal -> finale
    participants: participants || [], // the host adds everyone from the host page
    finaleAt: null, // when the Wrapped finale first started (names the export folder)
    reports: {}, // playerId -> recipientId  ("who I drew"; private)
    predictions: {}, // playerId -> { recipientId: suspectedGiverId }  (private until reveal)
    submitted: {}, // playerId -> ISO time
    overrides: {}, // recipientId -> giverId  (host-entered / corrected real pairs)
    revealed: [], // recipientIds in reveal order
    current: null, // { recipientId, stage: 'question' (final answers open) | 'closed' | 'revealed' }
    tvMode: 'auto', // auto | leaderboard
    finaleSlide: 0,
    settings: { showElf: true },
    audit: [],
    hints: {}, // giverId -> { id, text }   anonymous clue, shown as "<recipient>'s Santa says…"
    locks: {}, // playerId -> recipientId   "lock of the night" (+1 bonus if right, -1 if wrong)
    superlatives: DEFAULT_SUPERLATIVES.map((text) => ({ id: newId(), text })),
    supVotes: {}, // playerId -> { promptId: personId }
    ratings: {}, // recipientId -> { raterId: 1..10 }  gift stars; only averages are ever shown
    finals: {}, // recipientId -> { playerId: suspectedGiverId }  final answers cast while that gift is opened (+1 / -1)
    reactCounts: {}, // playerId -> { emoji: count }  live reactions, for the Wrapped party stats
    openings: [], // [{ id, recipient, by, url, at }]  gift-opening photos, public once that gift is revealed
  };
}

let state;
try {
  state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
} catch {
  state = freshGame();
}
if (process.env.HOST_PIN) state.hostPin = process.env.HOST_PIN;
// Older saved games: add fields introduced later.
state.hints ||= {};
state.locks ||= {};
state.supVotes ||= {};
state.openings ||= [];
state.ratings ||= {};
state.finals ||= {};
state.reactCounts ||= {};
state.superlatives ||= DEFAULT_SUPERLATIVES.map((text) => ({ id: newId(), text }));

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = STATE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, STATE_FILE);
  }, 150);
}

function audit(action, detail) {
  state.audit.push({ t: new Date().toISOString(), action, detail: detail || '', version: state.version + 1 });
  if (state.audit.length > 500) state.audit.splice(0, state.audit.length - 500);
}

// ---------- network / QR ----------
function lanAddress() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const [name, list] of Object.entries(nets)) {
    for (const n of list || []) {
      if (n.family !== 'IPv4' || n.internal) continue;
      const virtual = /vethernet|virtual|vmware|vbox|hyper-v|wsl|docker|loopback|tailscale|zerotier/i.test(name);
      const score = (virtual ? 0 : 10) + (/^192\.168\./.test(n.address) ? 3 : /^10\./.test(n.address) ? 2 : /^172\./.test(n.address) ? 1 : 0) + (/wi-?fi|wlan|wireless/i.test(name) ? 2 : 0);
      candidates.push({ address: n.address, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] ? candidates[0].address : 'localhost';
}
let BASE_URL = '';
let JOIN_URL = '';
let JOIN_QR = '';
function setBaseUrl(url) {
  BASE_URL = url.replace(/\/$/, '');
  JOIN_URL = `${BASE_URL}/play`;
  const want = JOIN_URL;
  QRCode.toDataURL(want, { margin: 1, width: 480, color: { dark: '#14072bff', light: '#ffffffff' } }).then((q) => {
    if (want !== JOIN_URL) return; // a newer URL arrived meanwhile
    JOIN_QR = q;
    if (typeof broadcast === 'function') broadcast();
  });
}
setBaseUrl(process.env.PUBLIC_URL || `http://${lanAddress()}:${PORT}`);

// ---------- optional internet access: Cloudflare quick tunnel ----------
// `npm run party` (or TUNNEL=1) starts cloudflared, which gives this laptop a temporary
// https://<random>.trycloudflare.com address that works from any network, mobile data included.
const TUNNEL = process.argv.includes('--tunnel') || process.env.TUNNEL === '1';
function findCloudflared() {
  const candidates = [
    process.env.CLOUDFLARED,
    path.join(__dirname, 'bin', process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'),
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe'),
  ].filter(Boolean);
  return candidates.find((c) => fs.existsSync(c)) || 'cloudflared'; // last resort: whatever is on PATH
}
let tunnelProc = null;
function startTunnel() {
  const { spawn } = require('child_process');
  const exe = findCloudflared();
  console.log(`  🌐 Starting internet link (${exe === 'cloudflared' ? 'cloudflared from PATH' : exe})…`);
  tunnelProc = spawn(exe, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let found = false;
  const scan = (chunk) => {
    const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(String(chunk));
    if (m && !found) {
      found = true;
      setBaseUrl(m[0]);
      const line = '-'.repeat(58);
      console.log(`\n${line}\n  🌐 Internet link is live (works on Wi-Fi AND mobile data)\n${line}`);
      console.log(`  Players join:       ${JOIN_URL}`);
      console.log(`  Host phone:         ${BASE_URL}/host`);
      console.log(`  TV (this laptop):   http://localhost:${PORT}/tv   (its QR now shows the internet link)`);
      if (String(state.hostPin).length < 6) console.log(`  ⚠️  Host PIN ${state.hostPin} is short for a public link. Restart with a longer one:  $env:HOST_PIN="something-longer"; npm run party`);
      console.log(`  The link changes every time you restart. Give it ~10 seconds to start working.\n${line}\n`);
    }
  };
  tunnelProc.stdout.on('data', scan);
  tunnelProc.stderr.on('data', scan);
  tunnelProc.on('error', (e) => {
    console.log(`\n  ⚠️  Couldn't start cloudflared (${e.code || e.message}). Install it with:\n       winget install --id Cloudflare.cloudflared\n     The game still works on the local Wi-Fi link above.\n`);
  });
  tunnelProc.on('exit', (code) => {
    tunnelProc = null;
    if (found) {
      console.log(`\n  ⚠️  The internet link stopped (code ${code}). Switching the QR back to the Wi-Fi link. Restart the server for a new internet link.\n`);
      setBaseUrl(process.env.PUBLIC_URL || `http://${lanAddress()}:${PORT}`);
    }
  });
}
const stopTunnel = () => { if (tunnelProc) { tunnelProc.kill(); tunnelProc = null; } };
process.on('exit', stopTunnel);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { stopTunnel(); process.exit(0); });

// ---------- views (what each kind of screen may see) ----------
function publicView() {
  const key = L.answerKey(state);
  const showResults = state.phase === 'reveal' || state.phase === 'finale';
  const view = {
    version: state.version,
    eventName: state.eventName,
    phase: state.phase,
    joinUrl: JOIN_URL,
    qr: JOIN_QR,
    participants: state.participants.map((p) => ({
      id: p.id,
      name: p.name,
      photo: p.photo,
      isHost: !!p.isHost,
      joined: !!p.token,
      reported: !!state.reports[p.id],
      submitted: !!state.submitted[p.id],
    })),
    counts: {
      total: state.participants.length,
      joined: state.participants.filter((p) => p.token).length,
      submitted: Object.keys(state.submitted).length,
    },
    tvMode: state.tvMode,
    finaleSlide: state.finaleSlide,
    hints: publicHints(),
    superlatives: state.superlatives.map((sp) => ({ id: sp.id, text: sp.text })),
    reactions: REACTIONS,
    openings: showResults ? publicOpenings() : [],
    settings: state.settings,
    revealed: [],
    ratings: [],
    current: null,
    leaderboard: null,
    wrapped: null,
  };
  if (showResults) {
    view.revealed = state.revealed.map((r) => ({ recipient: r, giver: key.giverOf[r] }));
    const revealedKey = Object.fromEntries(state.revealed.map((r) => [r, key.giverOf[r]]));
    view.ratings = L.giftRatings(state, revealedKey);
    view.leaderboard = {
      // lockOn (which pair someone locked) stays private until the finale.
      rows: L.scoreboard(state, state.revealed, revealedKey).map(({ lockOn, ...r }) => r),
      nonSubmitters: state.participants.map((p) => p.id).filter((id) => !L.competitors(state).includes(id)),
      revealedCount: state.revealed.length,
    };
  }
  if (state.phase === 'reveal' && state.current) {
    const r = state.current.recipientId;
    const isRevealed = state.current.stage === 'revealed';
    const ps = L.pairStats(state, r, key.giverOf);
    const revealedKey = Object.fromEntries(state.revealed.map((x) => [x, key.giverOf[x]]));
    view.current = {
      recipient: r,
      stage: state.current.stage,
      lockCount: L.competitors(state).filter((p) => p !== ps.giver && state.locks[p] === r).length,
      callouts: isRevealed && state.revealed[state.revealed.length - 1] === r ? L.callouts(state, revealedKey) : [],
      votes: ps.votes,
      eligibleVoters: ps.eligibleVoters,
      giver: isRevealed ? ps.giver : null,
      correctCount: isRevealed ? ps.correctCount : null,
      correctVoters: isRevealed ? ps.voters[ps.giver] || [] : null,
    };
    // Final answers: only a count while voting is open, so nobody can copy the crowd.
    const fs2 = L.finalStats(state, r, key.giverOf);
    Object.assign(view.current, {
      finalCast: fs2.cast,
      finalEligible: fs2.eligible,
      finalVotes: state.current.stage === 'question' ? null : fs2.votes,
      finalChanged: state.current.stage === 'question' ? null : fs2.changed,
      finalCorrect: isRevealed ? fs2.correctCount : null,
    });
  }
  if (state.phase === 'finale') view.wrapped = L.wrapped(state);
  return view;
}

// Photos of revealed gifts only (if a gift is un-revealed, its photos hide again).
function publicOpenings() {
  return state.openings.filter((o) => state.revealed.includes(o.recipient)).map(({ id, recipient, by, url }) => ({ id, recipient, by, url }));
}

function publicHints() {
  const order = state.participants.map((p) => p.id);
  return Object.entries(state.hints)
    .filter(([g, h]) => h && h.text && state.reports[g])
    .map(([g, h]) => ({ id: h.id, recipient: state.reports[g], text: h.text }))
    .sort((a, b) => order.indexOf(a.recipient) - order.indexOf(b.recipient));
}

function hostView() {
  const view = publicView();
  const key = L.answerKey(state);
  view.host = {
    // Spoiler-free answer-key health: counts only, never names or pairs.
    keyHealth: { reported: key.reported, total: key.total, known: key.known, conflicts: key.conflicts.length },
    unrevealed: state.participants.map((p) => p.id).filter((id) => !state.revealed.includes(id)),
    currentGiverKnown: state.current ? !!key.giverOf[state.current.recipientId] : null,
    audit: state.audit.slice(-40).reverse(),
    pinHint: true,
    export: exportStatus,
  };
  return view;
}

function playerView(playerId) {
  const view = publicView();
  const me = state.participants.find((p) => p.id === playerId);
  if (!me) return view;
  view.me = {
    id: me.id,
    report: state.reports[me.id] || null,
    predictions: state.predictions[me.id] || {},
    submitted: state.submitted[me.id] || null,
    hint: state.hints[me.id] ? state.hints[me.id].text : '',
    lock: state.locks[me.id] || null,
    supVotes: state.supVotes[me.id] || {},
    ratings: Object.fromEntries(Object.entries(state.ratings).filter(([, v]) => v[me.id]).map(([r, v]) => [r, v[me.id]])),
    finals: Object.fromEntries(Object.entries(state.finals).filter(([, v]) => v[me.id]).map(([r, v]) => [r, v[me.id]])),
    // Whether my vote is allowed on the gift being opened right now (false for its Santa).
    canFinal: !!(state.current && state.current.stage === 'question' && L.competitors(state).includes(me.id) && L.answerKey(state).giverOf[state.current.recipientId] !== me.id && state.reports[me.id] !== state.current.recipientId),
    personal: state.phase === 'finale' || state.phase === 'reveal' ? L.personal(state, me.id) : null,
  };
  return view;
}

/** Decode a data: URL image into the photos folder. Returns { url } or { error }. */
function savePhoto(dataUrl, prefix) {
  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(String(dataUrl || ''));
  if (!m) return { error: 'Photo must be a JPEG, PNG or WebP image.' };
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 5e6) return { error: 'Photo is too large.' };
  const file = `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
  fs.writeFileSync(path.join(PHOTO_DIR, file), buf);
  return { url: `/photos/${file}` };
}

const MAX_OPENINGS_PER_GIFT = 4;

/** Move the current game (state file + photos) into data/archive/<time>/ so a new group starts clean. */
function archiveGame() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = path.join(DATA_DIR, 'archive', `${stamp} ${state.eventName}`.replace(/[<>:"/\\|?*]/g, ''));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'game.json'), JSON.stringify(state, null, 2));
  fs.renameSync(PHOTO_DIR, path.join(dir, 'photos'));
  fs.mkdirSync(PHOTO_DIR, { recursive: true });
  return dir;
}

// ---------- "save everything" export (photos + rendered Wrapped slides) ----------
const NO_AUTO_EXPORT = process.env.AUTO_EXPORT === '0';
const EXPORT_DIR =process.env.EXPORT_DIR ? path.resolve(process.env.EXPORT_DIR) : path.join(__dirname, 'exports');
let exportStatus = { running: false, dir: null, files: 0, at: null, error: null, note: null };
const exporter = createExporter({
  getState: () => state,
  localUrl: () => `http://127.0.0.1:${PORT}`,
  photoDir: PHOTO_DIR,
  outRoot: EXPORT_DIR,
  logic: L,
  csv: () => resultsCsv(),
  onStatus: (st) => {
    exportStatus = st;
    for (const s of io.sockets.sockets.values()) if (s.data.role === 'host') emitTo(s);
  },
});

// Host PIN brute-force guard (matters once the game is reachable from the internet).
const pinFails = new Map(); // client address -> { n, until }
function clientAddr(headers, fallback) {
  return String(headers['cf-connecting-ip'] || (headers['x-forwarded-for'] || '').split(',')[0] || fallback || '?').trim();
}
function pinCheck(addr, pin) {
  const now = Date.now();
  const f = pinFails.get(addr) || { n: 0, until: 0 };
  if (f.until > now) return `Too many wrong PINs. Try again in ${Math.ceil((f.until - now) / 60000)} min.`;
  if (String(pin) === String(state.hostPin)) { pinFails.delete(addr); return null; }
  f.n++;
  if (f.n >= 5) { f.n = 0; f.until = now + 5 * 60000; }
  pinFails.set(addr, f);
  return 'Wrong host PIN.';
}

// ---------- realtime ----------
const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 6e6 });

function emitTo(socket) {
  const role = socket.data.role;
  if (role === 'host') socket.emit('state', hostView());
  else if (role === 'player' && socket.data.playerId) socket.emit('state', playerView(socket.data.playerId));
  else socket.emit('state', publicView());
}
function broadcast() {
  for (const s of io.sockets.sockets.values()) emitTo(s);
}
function commit(action, detail) {
  if (action) audit(action, detail);
  state.version++;
  save();
  broadcast();
}

const nameOf = (id) => (state.participants.find((p) => p.id === id) || {}).name || '?';
const participantByToken = (token) => (token ? state.participants.find((p) => p.token === token) : null);

io.on('connection', (socket) => {
  socket.data.role = 'tv';

  const reply = (cb, err, extra) => typeof cb === 'function' && cb(err ? { ok: false, error: err } : { ok: true, ...(extra || {}) });
  const isHost = () => socket.data.role === 'host';

  socket.on('hello', (msg, cb) => {
    msg = msg || {};
    if (msg.role === 'host') {
      const err = pinCheck(clientAddr(socket.handshake.headers, socket.handshake.address), msg.pin);
      if (err) return reply(cb, err);
      socket.data.role = 'host';
    } else if (msg.role === 'player') {
      socket.data.role = 'player';
      const p = participantByToken(msg.token);
      socket.data.playerId = p ? p.id : null;
      reply(cb, null, { playerId: socket.data.playerId });
      return emitTo(socket);
    } else {
      socket.data.role = 'tv';
      socket.join('tv');
    }
    reply(cb);
    emitTo(socket);
  });

  // ----- player actions -----
  const player = () => (socket.data.role === 'player' ? state.participants.find((p) => p.id === socket.data.playerId) : null);

  socket.on('player:claim', ({ participantId } = {}, cb) => {
    if (socket.data.role !== 'player') return reply(cb, 'Not a player screen.');
    const p = state.participants.find((x) => x.id === participantId);
    if (!p) return reply(cb, 'Unknown name.');
    if (p.token) return reply(cb, `${p.name} is already playing on another phone. Ask the host to release it.`);
    if (state.phase !== 'lobby') return reply(cb, 'Predictions are locked. Ask the host to release your name if you got logged out.');
    p.token = newToken();
    socket.data.playerId = p.id;
    reply(cb, null, { token: p.token, playerId: p.id });
    commit('join', `${p.name} joined`);
  });

  socket.on('player:report', ({ recipientId } = {}, cb) => {
    const me = player();
    if (!me) return reply(cb, 'Pick your name first.');
    if (state.phase !== 'lobby') return reply(cb, 'Predictions are locked.');
    const err = L.validateReport(state, me.id, recipientId);
    if (err) return reply(cb, err);
    const preds = (state.predictions[me.id] ||= {});
    // Remove yourself from wherever you were placed and put yourself on your real recipient.
    for (const r of Object.keys(preds)) if (preds[r] === me.id) delete preds[r];
    preds[recipientId] = me.id;
    state.reports[me.id] = recipientId;
    if (state.locks[me.id] === recipientId) delete state.locks[me.id];
    if (L.validatePredictions(state, me.id, preds, true)) delete state.submitted[me.id];
    reply(cb);
    commit(null);
  });

  socket.on('player:predict', ({ recipientId, giverId } = {}, cb) => {
    const me = player();
    if (!me) return reply(cb, 'Pick your name first.');
    if (state.phase !== 'lobby') return reply(cb, 'Predictions are locked.');
    const preds = { ...(state.predictions[me.id] || {}) };
    if (giverId) {
      // "Move" semantics: if this suspect is already on another recipient, take them off it.
      for (const r of Object.keys(preds)) if (preds[r] === giverId && r !== recipientId) delete preds[r];
      preds[recipientId] = giverId;
    } else {
      delete preds[recipientId];
    }
    const err = L.validatePredictions(state, me.id, preds, false);
    if (err) return reply(cb, err);
    state.predictions[me.id] = preds;
    if (L.validatePredictions(state, me.id, preds, true)) delete state.submitted[me.id];
    reply(cb);
    commit(null);
  });

  socket.on('player:submit', (_m, cb) => {
    const me = player();
    if (!me) return reply(cb, 'Pick your name first.');
    if (state.phase !== 'lobby') return reply(cb, 'Predictions are locked.');
    const err = L.validatePredictions(state, me.id, state.predictions[me.id] || {}, true);
    if (err) return reply(cb, err);
    state.submitted[me.id] = new Date().toISOString();
    reply(cb);
    commit('submit', `${me.name} submitted predictions`);
  });

  socket.on('player:hint', ({ text } = {}, cb) => {
    const me = player();
    if (!me) return reply(cb, 'Pick your name first.');
    if (state.phase !== 'lobby') return reply(cb, 'Clues are locked.');
    if (!state.reports[me.id]) return reply(cb, 'Tell us who you drew first.');
    const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!clean) delete state.hints[me.id];
    else state.hints[me.id] = { id: (state.hints[me.id] && state.hints[me.id].id) || newId(), text: clean };
    reply(cb);
    commit(null);
  });

  socket.on('player:lock', ({ recipientId } = {}, cb) => {
    const me = player();
    if (!me) return reply(cb, 'Pick your name first.');
    if (state.phase !== 'lobby') return reply(cb, 'Predictions are locked.');
    if (!recipientId) delete state.locks[me.id];
    else {
      if (!state.participants.some((p) => p.id === recipientId)) return reply(cb, 'Unknown person.');
      if (state.reports[me.id] === recipientId) return reply(cb, "That's your own gift. Lock one of your real guesses!");
      state.locks[me.id] = recipientId;
    }
    reply(cb);
    commit(null);
  });

  socket.on('player:supVote', ({ promptId, personId } = {}, cb) => {
    const me = player();
    if (!me) return reply(cb, 'Pick your name first.');
    if (state.phase !== 'lobby') return reply(cb, 'Voting is closed.');
    if (!state.superlatives.some((sp) => sp.id === promptId)) return reply(cb, 'Unknown question.');
    const votes = (state.supVotes[me.id] ||= {});
    if (!personId) delete votes[promptId];
    else {
      if (!state.participants.some((p) => p.id === personId)) return reply(cb, 'Unknown person.');
      if (personId === me.id) return reply(cb, 'No voting for yourself!');
      votes[promptId] = personId;
    }
    reply(cb);
    commit(null);
  });

  // Live reactions: relayed straight to the TV, never stored. Rate-limited per phone.
  socket.on('player:react', ({ e } = {}) => {
    const me = player();
    if (!me || !REACTIONS.includes(e) || !['reveal', 'finale'].includes(state.phase)) return;
    const now = Date.now();
    socket.data.reacts = (socket.data.reacts || []).filter((t) => now - t < 3000);
    if (socket.data.reacts.length >= 6) return;
    socket.data.reacts.push(now);
    const rc = (state.reactCounts[me.id] ||= {});
    rc[e] = (rc[e] || 0) + 1;
    save(); // counted quietly (no broadcast), shown in the Wrapped party stats
    io.to('tv').emit('react', { e, id: me.id });
  });

  // Rate a revealed gift 1-10 stars (0 clears). The gift's own Santa can't rate it.
  socket.on('player:rate', ({ recipientId, stars } = {}, cb) => {
    const me = player();
    if (!me) return reply(cb, 'Pick your name first.');
    if (state.phase !== 'reveal') return reply(cb, 'Rating is open during the reveal.');
    if (!state.revealed.includes(recipientId)) return reply(cb, "That gift hasn't been revealed yet.");
    if (L.answerKey(state).giverOf[recipientId] === me.id) return reply(cb, "Nice try! You can't rate your own gift. 😄");
    const n = Number(stars);
    if (!Number.isInteger(n) || n < 0 || n > 10) return reply(cb, 'Pick 1 to 10 stars.');
    const forGift = (state.ratings[recipientId] ||= {});
    if (n === 0) delete forGift[me.id];
    else forGift[me.id] = n;
    reply(cb);
    commit(null);
  });

  // Final answer for the gift being opened right now: +1 if right, -1 if wrong, null skips (0).
  socket.on('player:final', ({ recipientId, giverId } = {}, cb) => {
    const me = player();
    if (!me) return reply(cb, 'Pick your name first.');
    const cur = state.current;
    if (state.phase !== 'reveal' || !cur || cur.recipientId !== recipientId) return reply(cb, "That gift isn't being opened right now.");
    if (cur.stage !== 'question') return reply(cb, 'Voting is closed for this gift.');
    if (!L.competitors(state).includes(me.id)) return reply(cb, "Only players who submitted guesses can vote. You're spectating this time.");
    if (L.answerKey(state).giverOf[recipientId] === me.id || state.reports[me.id] === recipientId) return reply(cb, "It's your gift! No voting on this one. 😇");
    const forGift = (state.finals[recipientId] ||= {});
    if (!giverId) {
      delete forGift[me.id];
    } else {
      if (!state.participants.some((p) => p.id === giverId)) return reply(cb, 'Unknown person.');
      if (giverId === recipientId) return reply(cb, "Nobody is their own Santa.");
      if (giverId === me.id) return reply(cb, "If it were you, you'd know! Pick someone else.");
      forGift[me.id] = giverId;
    }
    reply(cb);
    commit(null);
  });

  // Gift-opening photo: any player or the host can snap a revealed gift being opened.
  socket.on('photo:opening', ({ recipientId, dataUrl } = {}, cb) => {
    const me = player();
    if (!me && !isHost()) return reply(cb, 'Pick your name first.');
    if (!['reveal', 'finale'].includes(state.phase)) return reply(cb, 'Photos open once the reveal starts.');
    if (!state.revealed.includes(recipientId)) return reply(cb, "That gift hasn't been revealed yet.");
    const now = Date.now();
    if (socket.data.lastPhoto && now - socket.data.lastPhoto < 4000) return reply(cb, 'One sec, still sending your last photo.');
    if (state.openings.filter((o) => o.recipient === recipientId).length >= MAX_OPENINGS_PER_GIFT)
      return reply(cb, `${nameOf(recipientId)}'s gift already has ${MAX_OPENINGS_PER_GIFT} photos. The host can remove one.`);
    const saved = savePhoto(dataUrl, 'opening-' + recipientId);
    if (saved.error) return reply(cb, saved.error);
    socket.data.lastPhoto = now;
    const o = { id: newId(), recipient: recipientId, by: me ? me.id : null, url: saved.url, at: new Date().toISOString() };
    state.openings.push(o);
    reply(cb);
    io.to('tv').emit('opening', { id: o.id, recipient: o.recipient, by: o.by, url: o.url });
    commit('opening', `${me ? me.name : 'Host'} added a photo of ${nameOf(recipientId)}'s gift`);
  });

  // ----- host actions -----
  const hostOnly = (name, fn) =>
    socket.on(name, (msg, cb) => {
      if (!isHost()) return reply(cb, 'Host only.');
      try {
        const err = fn(msg || {});
        if (err) return reply(cb, err);
        reply(cb);
      } catch (e) {
        console.error(e);
        reply(cb, 'Server error: ' + e.message);
      }
    });

  hostOnly('host:event', ({ name }) => {
    if (!name || !String(name).trim()) return 'Event name required.';
    state.eventName = String(name).trim().slice(0, 60);
    commit('event', `Renamed event to ${state.eventName}`);
  });

  // One name, or several separated by commas / new lines ("Alex, Sam, Priya").
  hostOnly('host:participant:add', ({ name }) => {
    if (state.phase !== 'lobby') return 'Can only add people before predictions lock.';
    const names = String(name || '').split(/[,\n]/).map((n) => n.trim().slice(0, 30)).filter(Boolean);
    if (!names.length) return 'Name required.';
    const added = [];
    const skipped = [];
    for (const n of names) {
      const taken = state.participants.some((p) => p.name.toLowerCase() === n.toLowerCase());
      if (taken || state.participants.length >= MAX_PLAYERS) { skipped.push(n); continue; }
      state.participants.push({ id: newId(), name: n, photo: null, isHost: false, token: null });
      added.push(n);
    }
    if (!added.length) return names.length === 1 ? 'That name is already in the game.' : `Already in the game: ${skipped.join(', ')}`;
    commit('add', `Added ${added.join(', ')}`);
    if (skipped.length) return `Added ${added.length}. Skipped (already in the game or full): ${skipped.join(', ')}`;
  });

  // Mark who is running the host phone (just a label; they still play normally).
  hostOnly('host:participant:host', ({ id }) => {
    const p = state.participants.find((x) => x.id === id);
    if (!p) return 'Unknown person.';
    const on = !p.isHost;
    for (const x of state.participants) x.isHost = false;
    p.isHost = on;
    commit('host-label', on ? `${p.name} is the host` : `${p.name} is no longer marked as host`);
  });

  hostOnly('host:participant:rename', ({ id, name }) => {
    const p = state.participants.find((x) => x.id === id);
    name = String(name || '').trim().slice(0, 30);
    if (!p || !name) return 'Bad rename.';
    const old = p.name;
    p.name = name;
    commit('rename', `${old} -> ${name}`);
  });

  hostOnly('host:participant:remove', ({ id }) => {
    if (state.phase !== 'lobby') return 'Can only remove people before predictions lock.';
    const p = state.participants.find((x) => x.id === id);
    if (!p) return 'Unknown person.';
    state.participants = state.participants.filter((x) => x.id !== id);
    delete state.reports[id];
    delete state.predictions[id];
    delete state.submitted[id];
    delete state.hints[id];
    delete state.locks[id];
    delete state.supVotes[id];
    for (const [g, r] of Object.entries(state.reports)) if (r === id) delete state.reports[g];
    for (const [pl, r] of Object.entries(state.locks)) if (r === id) delete state.locks[pl];
    for (const v of Object.values(state.supVotes)) for (const [k, t] of Object.entries(v)) if (t === id) delete v[k];
    for (const preds of Object.values(state.predictions)) {
      for (const [r, g] of Object.entries(preds)) if (r === id || g === id) delete preds[r];
    }
    for (const pid of Object.keys(state.submitted)) {
      if (L.validatePredictions(state, pid, state.predictions[pid] || {}, true)) delete state.submitted[pid];
    }
    commit('remove', `Removed ${p.name}`);
  });

  hostOnly('host:participant:release', ({ id }) => {
    const p = state.participants.find((x) => x.id === id);
    if (!p) return 'Unknown person.';
    p.token = null;
    for (const s of io.sockets.sockets.values()) if (s.data.playerId === id) s.data.playerId = null;
    commit('release', `Released ${p.name}'s phone login`);
  });

  hostOnly('host:photo', ({ id, dataUrl }) => {
    const p = state.participants.find((x) => x.id === id);
    if (!p) return 'Unknown person.';
    if (dataUrl === null) {
      p.photo = null;
      commit('photo', `Removed ${p.name}'s photo`);
      return;
    }
    const saved = savePhoto(dataUrl, p.id);
    if (saved.error) return saved.error;
    p.photo = saved.url;
    commit('photo', `Updated ${p.name}'s photo`);
  });

  hostOnly('host:opening:remove', ({ id }) => {
    const o = state.openings.find((x) => x.id === id);
    if (!o) return 'Photo not found.';
    state.openings = state.openings.filter((x) => x.id !== id);
    commit('opening-remove', `Removed a photo of ${nameOf(o.recipient)}'s gift`);
  });

  hostOnly('host:hint:remove', ({ id }) => {
    const entry = Object.entries(state.hints).find(([, h]) => h && h.id === id);
    if (!entry) return 'Clue not found.';
    delete state.hints[entry[0]];
    commit('hint-remove', 'Host removed a clue');
  });

  hostOnly('host:superlatives', ({ lines }) => {
    if (state.phase !== 'lobby') return 'Superlatives can only change before predictions lock.';
    const texts = String(lines || '').split('\n').map((t) => t.trim().slice(0, 80)).filter(Boolean).slice(0, 6);
    const old = state.superlatives;
    // Keep ids (and votes) for prompts whose text didn't change.
    state.superlatives = texts.map((text) => old.find((sp) => sp.text === text) || { id: newId(), text });
    const live = new Set(state.superlatives.map((sp) => sp.id));
    for (const v of Object.values(state.supVotes)) for (const k of Object.keys(v)) if (!live.has(k)) delete v[k];
    commit('superlatives', `Superlatives: ${texts.join(' | ') || '(none)'}`);
  });

  hostOnly('host:lock', () => {
    if (state.phase !== 'lobby') return 'Already locked.';
    if (state.participants.length < 3) return 'Add at least 3 people first.';
    state.phase = 'locked';
    // Drop incomplete drafts: only submitted predictions compete.
    for (const pid of Object.keys(state.predictions)) if (!state.submitted[pid]) delete state.predictions[pid];
    commit('lock', `Predictions locked (${Object.keys(state.submitted).length} submitted)`);
  });

  hostOnly('host:unlock', () => {
    if (state.phase !== 'locked') return 'Can only reopen before the reveal starts.';
    state.phase = 'lobby';
    commit('unlock', 'Predictions reopened');
  });

  hostOnly('host:startReveal', () => {
    if (state.phase !== 'locked') return 'Lock predictions first.';
    state.phase = 'reveal';
    state.current = null;
    state.tvMode = 'auto';
    commit('reveal-start', 'Reveal started');
  });

  hostOnly('host:next', ({ recipientId, random }) => {
    if (state.phase !== 'reveal') return 'Start the reveal first.';
    const remaining = state.participants.map((p) => p.id).filter((id) => !state.revealed.includes(id));
    if (!remaining.length) return 'Everyone has been revealed!';
    if (random) recipientId = remaining[Math.floor(Math.random() * remaining.length)];
    if (!remaining.includes(recipientId)) return 'That person was already revealed.';
    state.current = { recipientId, stage: 'question' };
    state.tvMode = 'auto';
    commit('next', `Up next: who is ${nameOf(recipientId)}'s Santa?`);
  });

  // Validate a host-entered real pair against what is already known.
  function checkPair(recipientId, giverId) {
    if (!state.participants.some((p) => p.id === recipientId) || !state.participants.some((p) => p.id === giverId)) return 'Unknown person.';
    if (recipientId === giverId) return "Nobody is their own Secret Santa.";
    for (const [r, g] of Object.entries(state.overrides)) if (g === giverId && r !== recipientId) return `${nameOf(giverId)} is already entered as ${nameOf(r)}'s Santa.`;
    const key = L.answerKey(state);
    for (const r of state.revealed) if (r !== recipientId && key.giverOf[r] === giverId) return `${nameOf(giverId)} was already revealed as ${nameOf(r)}'s Santa.`;
    return null;
  }

  // Close the final-answer vote and show the results on the TV (right before the reveal).
  hostOnly('host:closeVotes', () => {
    if (state.phase !== 'reveal' || !state.current) return 'Pick who to reveal first.';
    if (state.current.stage !== 'question') return 'Voting is already closed.';
    state.current.stage = 'closed';
    const n = Object.keys(state.finals[state.current.recipientId] || {}).length;
    commit('close-votes', `Final answers closed for ${nameOf(state.current.recipientId)} (${n} in)`);
  });

  hostOnly('host:reopenVotes', () => {
    if (state.phase !== 'reveal' || !state.current || state.current.stage !== 'closed') return 'Nothing to reopen.';
    state.current.stage = 'question';
    commit('reopen-votes', `Final answers reopened for ${nameOf(state.current.recipientId)}`);
  });

  hostOnly('host:reveal', ({ giverId }) => {
    if (state.phase !== 'reveal' || !state.current) return 'Pick who to reveal first.';
    const r = state.current.recipientId;
    const key = L.answerKey(state);
    if (giverId) {
      const err = checkPair(r, giverId);
      if (err) return err;
      if (key.giverOf[r] !== giverId) {
        state.overrides[r] = giverId;
        audit('enter-pair', `Host entered ${nameOf(giverId)} -> ${nameOf(r)}`);
      }
    } else if (!key.giverOf[r]) {
      return 'NEED_GIVER';
    }
    state.current.stage = 'revealed';
    if (!state.revealed.includes(r)) state.revealed.push(r);
    commit('reveal', `Revealed ${nameOf(r)}'s Santa`);
  });

  hostOnly('host:correct', ({ recipientId, giverId }) => {
    if (!state.revealed.includes(recipientId)) return 'Only revealed pairs can be corrected.';
    const err = checkPair(recipientId, giverId);
    if (err) return err;
    const before = L.answerKey(state).giverOf[recipientId];
    state.overrides[recipientId] = giverId;
    commit('correct', `Corrected ${nameOf(recipientId)}'s Santa: ${nameOf(before)} -> ${nameOf(giverId)} (scores recalculated)`);
  });

  hostOnly('host:unreveal', ({ recipientId }) => {
    if (!state.revealed.includes(recipientId)) return 'Not revealed.';
    state.revealed = state.revealed.filter((r) => r !== recipientId);
    if (state.current && state.current.recipientId === recipientId) state.current = null;
    commit('unreveal', `Un-revealed ${nameOf(recipientId)}`);
  });

  hostOnly('host:tv', ({ mode }) => {
    if (!['auto', 'leaderboard', 'ratings'].includes(mode)) return 'Bad mode.';
    state.tvMode = mode;
    commit(null);
  });

  hostOnly('host:finale', () => {
    if (state.phase !== 'reveal') return 'Start the reveal first.';
    state.phase = 'finale';
    state.finaleSlide = 0;
    state.current = null;
    state.finaleAt ||= new Date().toISOString();
    commit('finale', 'Wrapped finale started');
    // Save everything to the exports folder automatically (runs in the background).
    if (!NO_AUTO_EXPORT) setTimeout(() => exporter.run(), 3000);
  });

  // Re-save on demand (e.g. after removing a photo or renaming someone).
  hostOnly('host:export', () => {
    if (state.phase !== 'finale') return 'Saving unlocks in the Wrapped finale, so it can never spoil anything.';
    exporter.run();
  });

  hostOnly('host:backToReveal', () => {
    if (state.phase !== 'finale') return 'Not in the finale.';
    state.phase = 'reveal';
    commit('finale-exit', 'Back to reveal');
  });

  hostOnly('host:slide', ({ index }) => {
    state.finaleSlide = Math.max(0, Number(index) || 0);
    commit(null);
  });

  hostOnly('host:setting', ({ showElf }) => {
    if (typeof showElf === 'boolean') state.settings.showElf = showElf;
    commit('setting', `Delusional Elf award ${state.settings.showElf ? 'on' : 'off'}`);
  });

  hostOnly('host:reset', ({ confirm, newGroup }) => {
    if (confirm !== 'RESET') return 'Type RESET to confirm.';
    if (newGroup) {
      // Brand-new group: archive this whole game (state + photos) and start with nobody.
      const dir = archiveGame();
      const pin = state.hostPin;
      const v = state.version;
      state = freshGame();
      state.hostPin = pin;
      state.version = v + 1;
      audit('reset', `New group started (old game archived in ${path.relative(DATA_DIR, dir)})`);
      for (const s of io.sockets.sockets.values()) s.data.playerId = null;
      commit(null);
      return;
    }
    const people = state.participants.map((p) => ({ ...p, token: null }));
    const pin = state.hostPin;
    const name = state.eventName;
    const prompts = state.superlatives;
    // Keep answers preloaded for absent players (they never joined from a phone).
    const preloaded = Object.fromEntries(
      Object.entries(state.reports).filter(([g]) => {
        const p = state.participants.find((x) => x.id === g);
        return p && !p.token && !state.submitted[g];
      })
    );
    const backup = path.join(DATA_DIR, `game-backup-${Date.now()}.json`);
    fs.writeFileSync(backup, JSON.stringify(state, null, 2));
    const v = state.version;
    state = freshGame(people);
    state.hostPin = pin;
    state.eventName = name;
    state.superlatives = prompts;
    state.reports = preloaded;
    state.version = v + 1;
    audit('reset', `Game reset (backup: ${path.basename(backup)})`);
    commit(null);
  });
});

// ---------- HTTP ----------
app.use('/photos', express.static(PHOTO_DIR, { maxAge: '1d' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

app.get('/export.csv', (req, res) => {
  const pinErr = pinCheck(clientAddr(req.headers, req.socket.remoteAddress), req.query.pin);
  if (pinErr) return res.status(403).send(pinErr);
  if (state.phase !== 'finale') return res.status(400).send('Export unlocks in the Wrapped finale, so it can never spoil an unrevealed pairing.');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="secret-santa-results.csv"');
  res.send(resultsCsv());
});

function resultsCsv() {
  const key = L.answerKey(state);
  const lines = [];
  lines.push('section,predictor,recipient,suspected_giver,actual_giver,revealed,correct,eligible,lock');
  for (const pid of Object.keys(state.predictions)) {
    for (const p of state.participants) {
      const r = p.id;
      const g = state.predictions[pid][r];
      const actual = key.giverOf[r];
      const rev = state.revealed.includes(r);
      lines.push(
        ['prediction', nameOf(pid), nameOf(r), g ? nameOf(g) : '', rev && actual ? nameOf(actual) : '', rev, rev && actual ? g === actual : '', rev && actual ? actual !== pid : '', state.locks[pid] === r]
          .map(csvCell)
          .join(',')
      );
    }
  }
  for (const r of state.revealed) {
    lines.push(['actual_pair', '', nameOf(r), '', nameOf(key.giverOf[r]), true, '', ''].map(csvCell).join(','));
  }
  const revealedKey = Object.fromEntries(state.revealed.map((r) => [r, key.giverOf[r]]));
  for (const row of L.scoreboard(state, state.revealed, revealedKey)) {
    lines.push(['score', nameOf(row.id), `${row.points} points`, '', '', '', row.correct, row.eligible, row.lock || ''].map(csvCell).join(','));
  }
  for (const [g, h] of Object.entries(state.hints)) {
    if (h && h.text) lines.push(['clue', nameOf(g), nameOf(state.reports[g]), h.text, '', '', '', '', ''].map(csvCell).join(','));
  }
  for (const g of L.giftRatings(state, revealedKey)) {
    lines.push(['gift_rating', nameOf(g.giver), nameOf(g.recipient), `#${g.rank}`, `${g.avg} / 10`, '', g.count, '', ''].map(csvCell).join(','));
  }
  // Final answers (re-votes while the gift was opened): +1 right, -1 wrong.
  for (const r of state.revealed) {
    for (const [pid, g] of Object.entries(state.finals[r] || {})) {
      const actual = key.giverOf[r];
      if (!L.competitors(state).includes(pid) || pid === actual) continue;
      lines.push(['final_answer', nameOf(pid), nameOf(r), nameOf(g), nameOf(actual), true, g === actual, true, g === actual ? '+1' : '-1'].map(csvCell).join(','));
    }
  }
  for (const sp of L.superlativeResults(state)) {
    lines.push(['superlative', '', sp.text, sp.winners.map((w) => nameOf(w.id)).join(' & '), `${sp.winners[0].count} of ${sp.total} votes`, '', '', '', ''].map(csvCell).join(','));
  }
  for (const a of state.audit) lines.push(['audit', a.t, a.action, a.detail, '', '', '', '', ''].map(csvCell).join(','));
  return lines.join('\n');
}

server.listen(PORT, '0.0.0.0', () => {
  const line = '-'.repeat(58);
  console.log(`\n${line}\n  🎁  Secret Santa Wrapped is running\n${line}`);
  console.log(`  TV (this laptop):   http://localhost:${PORT}/tv`);
  console.log(`  Players join:       ${JOIN_URL}`);
  console.log(`  Host phone:         ${BASE_URL}/host`);
  console.log(`  Host PIN:           ${state.hostPin}`);
  console.log(`  Wrapped saves to:   ${EXPORT_DIR}${findBrowser() ? '' : '  (photos only: install Chrome or Edge for slides)'}`);
  if (!state.participants.length) console.log('  No players yet: add everyone from the host page.');
  console.log(
    TUNNEL
      ? `${line}\n  Wi-Fi link above works now; the internet link prints below in a few seconds.\n${line}\n`
      : `${line}\n  Phones must be on the same Wi-Fi as this laptop.\n  If Windows asks about the firewall, allow Private networks.\n  Guests not on the Wi-Fi? Run  npm run party  instead.\n${line}\n`
  );
  if (TUNNEL) startTunnel();
});
