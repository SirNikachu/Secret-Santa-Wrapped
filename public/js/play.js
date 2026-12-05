// Player phone: pick your name -> say who you drew -> guess everyone's Santa -> watch -> personal Wrapped.
/* global SS, avatar, esc, act, toast, shapes, confetti, plural, Wrapped */
'use strict';

const app = document.getElementById('app');
let token = localStorage.getItem('ss-token');
let myId = null;
let sheetFor = null; // recipient id whose picker is open
let editingDraw = false;
let storyIdx = 0;
let storyTimer = null;
let lastRevealKey = null;
let sheetShown = null; // so the sheet only slides up once

function hello() {
  SS.socket.emit('hello', { role: 'player', token }, (res) => {
    myId = res && res.playerId;
    if (!myId && token) { token = null; localStorage.removeItem('ss-token'); }
  });
}
SS.socket.on('connect', hello);

SS.onState(render);

function render(s) {
  const me = s.me && s.me.id === myId ? s.me : null;
  if (!me) return renderPickName(s);
  if (s.phase === 'lobby') {
    if (!me.report || editingDraw) return renderDraw(s, me);
    return renderPredict(s, me);
  }
  if (s.phase === 'locked') return renderLocked(s, me);
  if (s.phase === 'reveal') return renderLive(s, me);
  if (s.phase === 'finale') {
    // Don't restart the story (and its animations) every time someone else's screen changes.
    if (app.querySelector('.story')) return;
    return renderStory(s, me);
  }
}

function hero(color, fg, inner, seed) {
  return `<div class="hero" style="background:${color};color:${fg}">${shapes(seed || 1, ['rgba(255,255,255,0.25)', 'rgba(0,0,0,0.12)'], 3)}<div class="layer">${inner}</div></div>`;
}

// ---------- 1. who are you ----------
function renderPickName(s) {
  stopStory();
  const locked = s.phase !== 'lobby';
  app.innerHTML = `<div class="screen">
    ${hero('var(--red)', '#fff', `<div class="step">${esc(s.eventName)}</div><div class="display">Who are you?</div><p>${locked ? 'Predictions are locked. If you got logged out, ask the host to release your name.' : 'Tap your name to join. This phone becomes yours for the game.'}</p>`, 2)}
    <div class="pick-grid">
      ${s.participants.map((p) => `<button class="pick" data-id="${p.id}" ${p.joined || locked ? 'disabled' : ''}>${avatar(p, 64)}<span>${esc(p.name)}</span>${p.joined ? '<small>playing</small>' : ''}</button>`).join('')}
    </div>
  </div>`;
  app.querySelectorAll('.pick').forEach((b) =>
    b.addEventListener('click', async () => {
      const p = SS.person(b.dataset.id);
      if (!confirm(`Join as ${p.name}?`)) return;
      const res = await act('player:claim', { participantId: p.id });
      if (res.ok) {
        token = res.token;
        myId = res.playerId;
        localStorage.setItem('ss-token', token);
        hello();
      }
    })
  );
}

// ---------- 2. who did you draw ----------
function renderDraw(s, me) {
  const others = s.participants.filter((p) => p.id !== me.id);
  app.innerHTML = `<div class="screen">
    ${hero('var(--violet)', '#fff', `<div class="step">Step 1 of 2 · Top secret 🤫</div><div class="display">Who did <em>you</em> draw?</div><p>Only the game sees this. It's the answer key, and your own gift never counts toward your score.</p>`, 3)}
    <div class="pick-grid">
      ${others.map((p) => `<button class="pick ${me.report === p.id ? 'on' : ''}" data-id="${p.id}">${avatar(p, 64)}<span>${esc(p.name)}</span></button>`).join('')}
    </div>
    ${editingDraw ? '<div class="dock"><div class="inner"><button class="btn ghost big" id="cancel">Keep my current answer</button></div></div>' : ''}
  </div>`;
  app.querySelectorAll('.pick').forEach((b) =>
    b.addEventListener('click', async () => {
      const res = await act('player:report', { recipientId: b.dataset.id });
      if (res.ok) { editingDraw = false; toast(`Locked in: you're ${SS.name(b.dataset.id)}'s Santa 🤫`); }
    })
  );
  const c = document.getElementById('cancel');
  if (c) c.onclick = () => { editingDraw = false; render(SS.state); };
}

// ---------- 3. predictions ----------
function renderPredict(s, me) {
  const preds = me.predictions || {};
  const ordered = [...s.participants].sort((a, b) => (a.id === me.id ? -1 : b.id === me.id ? 1 : 0));
  const total = s.participants.length;
  const filled = s.participants.filter((p) => preds[p.id]).length;
  const complete = filled === total;
  const slots = ordered
    .map((p) => {
      const fixed = p.id === me.report;
      const g = preds[p.id];
      const label = p.id === me.id ? "Who's <u>your</u> Secret Santa?" : fixed ? 'Your recipient 🎁' : `${esc(p.name)}'s Santa is…`;
      return `<button class="slot ${g ? 'filled' : ''} ${fixed ? 'fixed' : ''} ${p.id === me.id ? 'me' : ''}" data-r="${p.id}" ${fixed ? 'disabled' : ''}>
        ${avatar(p, 54)}
        <div class="who"><b>${p.id === me.id ? 'You' : esc(p.name)}</b><span>${label}</span></div>
        <div class="guess">${g ? avatar(g, 52) + `<span>${g === me.id ? 'You' : esc(SS.name(g))}</span>` : '<div class="empty">?</div>'}</div>
      </button>`;
    })
    .join('');

  app.innerHTML = `<div class="screen">
    ${hero('var(--mint)', 'var(--ink)', `<div class="step">Step 2 of 2</div><div class="display">Who's gifting whom?</div><p>Guess everyone's Secret Santa. Each person can be one Santa only. Edit as much as you like until the host locks it.</p>`, 4)}
    <div class="progress"><div class="row" style="justify-content:space-between;font-weight:800;margin-bottom:8px"><span>${filled} / ${total} filled</span>${me.submitted ? '<span class="chip ok">Submitted ✓</span>' : '<span class="chip warn">Not submitted</span>'}</div><div class="bar"><span style="width:${(filled / total) * 100}%"></span></div></div>
    ${slots}
    <button class="btn ghost small" id="redraw" style="margin-top:8px">Change who I drew</button>
    <div class="dock"><div class="inner">
      <button class="btn big ${me.submitted ? 'ghost' : 'red'}" id="submit" ${complete ? '' : 'disabled'}>
        ${me.submitted ? 'Submitted ✓ (edits auto-save)' : complete ? 'Submit my predictions 🎁' : `${total - filled} left to fill`}
      </button>
    </div></div>
    ${sheetFor ? sheetHtml(s, me, preds) : ''}
  </div>`;

  app.querySelectorAll('.slot:not([disabled])').forEach((b) => b.addEventListener('click', () => { sheetFor = b.dataset.r; render(SS.state); }));
  document.getElementById('redraw').onclick = () => { editingDraw = true; render(SS.state); };
  document.getElementById('submit').onclick = async () => {
    if (me.submitted) return toast('Already in! Changes save automatically while you stay complete.');
    const res = await act('player:submit');
    if (res.ok) { toast("You're in! 🎄 You can still edit until the host locks."); confetti(120); }
  };
  if (sheetFor) bindSheet(me);
}

function sheetHtml(s, me, preds) {
  const r = sheetFor;
  const where = {};
  for (const [rr, g] of Object.entries(preds)) where[g] = rr;
  const options = s.participants.filter((p) => p.id !== r && p.id !== me.id);
  const still = sheetShown === r ? 'still' : '';
  sheetShown = r;
  return `<div class="sheet-bg ${still}" id="sheet-bg"></div>
  <div class="sheet ${still}"><div class="inner">
    <div class="row" style="margin-bottom:6px">${avatar(r, 44)}<h3 class="grow">${r === me.id ? 'Who is your Santa?' : `Who is ${esc(SS.name(r))}'s Santa?`}</h3></div>
    <div class="pick-grid">
      ${options.map((p) => {
        const on = preds[r] === p.id;
        const elsewhere = where[p.id] && where[p.id] !== r;
        return `<button class="pick ${on ? 'on' : ''}" data-g="${p.id}">${avatar(p, 58)}<span>${esc(p.name)}</span>${elsewhere ? `<small>now on ${esc(where[p.id] === me.id ? 'you' : SS.name(where[p.id]))}</small>` : ''}</button>`;
      }).join('')}
    </div>
    <div class="row" style="margin-top:16px">
      ${preds[r] ? '<button class="btn ghost grow" id="clear">Clear</button>' : ''}
      <button class="btn grow" id="close">Done</button>
    </div>
    <p class="muted" style="font-size:.85rem;margin-bottom:0">Picking someone who's already on another person moves them here.</p>
  </div></div>`;
}

function bindSheet(me) {
  const close = () => { sheetFor = null; sheetShown = null; render(SS.state); };
  document.getElementById('sheet-bg').onclick = close;
  document.getElementById('close').onclick = close;
  const clr = document.getElementById('clear');
  if (clr) clr.onclick = async () => { await act('player:predict', { recipientId: sheetFor, giverId: null }); };
  app.querySelectorAll('.sheet .pick').forEach((b) =>
    b.addEventListener('click', async () => {
      const r = sheetFor;
      const res = await act('player:predict', { recipientId: r, giverId: b.dataset.g });
      if (res.ok) {
        // Jump to the next empty slot to keep things quick.
        const st = SS.state;
        const preds = (st.me && st.me.predictions) || {};
        const next = st.participants.find((p) => !preds[p.id] && p.id !== st.me.report);
        sheetFor = next ? next.id : null;
        render(st);
      }
    })
  );
}

// ---------- 4. locked ----------
function renderLocked(s, me) {
  stopStory();
  app.innerHTML = `<div class="screen">
    ${hero('var(--gold)', 'var(--ink)', `<div class="display">Locked in 🔒</div><p>${me.submitted ? 'Your predictions are sealed. Eyes on the TV!' : "You didn't submit in time, so you're spectating this round. Still watch the TV!"}</p>`, 5)}
    <div class="card center"><div class="display" style="font-size:2.4rem">${s.counts.submitted}</div><div class="muted" style="font-weight:700">players are in the running</div></div>
  </div>`;
}

// ---------- 5. live reveal ----------
function renderLive(s, me) {
  stopStory();
  const cur = s.current;
  const preds = me.predictions || {};
  let live = '';
  if (cur) {
    const r = cur.recipient;
    const myGuess = preds[r];
    const own = me.report === r;
    if (cur.stage === 'question') {
      live = `<div class="live" style="background:var(--violet);color:#fff">${shapes(7, ['rgba(255,255,255,.18)'], 3)}<div class="layer">
        ${avatar(r, 96, 'pop')}<div class="display" style="margin-top:14px">Who is ${esc(r === me.id ? 'YOUR' : SS.name(r) + "'s")} Santa?</div>
        <p style="font-weight:700">${own ? "You know this one. Act natural. 😇" : myGuess ? `You guessed <b>${esc(myGuess === me.id ? 'yourself' : SS.name(myGuess))}</b>` : "You didn't guess this one."}</p></div></div>`;
    } else {
      const right = cur.giver === myGuess;
      const key = r + cur.giver;
      if (lastRevealKey !== key) { lastRevealKey = key; if (right && !own && me.submitted) setTimeout(() => confetti(140), 300); }
      const bg = own ? 'var(--gold)' : right ? 'var(--mint)' : 'var(--red)';
      live = `<div class="live" style="background:${bg};color:var(--ink)">${shapes(8, ['rgba(255,255,255,.25)'], 3)}<div class="layer">
        <div class="row" style="justify-content:center">${avatar(cur.giver, 84, 'pop')}<div class="display" style="font-size:2rem">→</div>${avatar(r, 84)}</div>
        <div class="verdict">${own ? 'Your gift! 🎁' : !me.submitted ? 'Revealed!' : right ? 'Called it! ✓' : 'Nope ✗'}</div>
        <p style="font-weight:700">${esc(SS.name(cur.giver))} is ${esc(r === me.id ? 'your' : SS.name(r) + "'s")} Santa${!own && myGuess && !right ? ` · you said ${esc(myGuess === me.id ? 'you' : SS.name(myGuess))}` : ''}</p></div></div>`;
    }
  } else {
    live = `<div class="live" style="background:var(--night-2)"><div class="display">Reveal time 🎄</div><p class="muted" style="font-weight:700">Watch the TV.</p></div>`;
  }
  const lb = s.leaderboard;
  const mine = lb && lb.rows.find((r) => r.id === me.id);
  const mini = lb
    ? `<div class="card mini-lb" style="margin-top:16px"><div class="row" style="justify-content:space-between;margin-bottom:6px"><b>Live leaderboard</b><span class="muted">${lb.revealedCount}/${s.participants.length} revealed</span></div>
      ${lb.rows.slice(0, 12).map((r) => `<div class="r ${r.id === me.id ? 'me' : ''}"><span class="n">${r.rank}</span>${avatar(r.id, 32)}<span class="grow">${esc(SS.name(r.id))}</span><span>${r.correct}/${r.eligible}</span></div>`).join('')}</div>`
    : '';
  app.innerHTML = `<div class="screen">
    ${mine ? `<div class="row" style="justify-content:space-between;margin-bottom:12px;font-weight:800"><span>You: ${mine.correct} correct</span><span class="chip ok">#${mine.rank}</span></div>` : ''}
    ${live}${mini}
  </div>`;
}

// ---------- 6. personal Wrapped stories ----------
function stopStory() { clearTimeout(storyTimer); storyTimer = null; }

function storyCards(s, me) {
  const P = me.personal;
  const T = Wrapped.THEMES;
  const cards = [];
  const name = SS.name(me.id);
  cards.push({ t: T[0], html: `<div class="kick">${esc(s.eventName)}</div><div class="display">${esc(name)},<br>your Secret Santa Wrapped is here.</div>` });
  if (P.submitted) {
    cards.push({ t: T[2], html: `<div class="kick">Your detective score</div><div class="display giant">${P.correct}</div><div class="text">correct out of ${P.eligible} guesses.<br>That's ${Math.round((P.eligible ? P.correct / P.eligible : 0) * 100)}% accuracy.</div>` });
    const tied = s.wrapped.board.filter((r) => r.rank === P.rank).length > 1;
    const flavour = P.rank === 1 ? 'Top of the class. 🏆' : P.rank <= 3 ? 'Podium finish. 🥉' : P.rank > P.players / 2 ? "Santa's secrets were safe with you." : 'Solidly suspicious.';
    cards.push({ t: T[3], html: `<div class="kick">Your rank</div><div class="display giant">#${P.rank}</div><div class="text">of ${P.players} players${tied ? ' (tied)' : ''}. ${flavour}</div>` });
  } else {
    cards.push({ t: T[2], html: `<div class="kick">This year</div><div class="display">You sat out the guessing.</div><div class="text">No score, no pressure. Next year, detective.</div>` });
  }
  if (P.mySanta) {
    cards.push({ t: T[1], html: `<div class="kick">Your Secret Santa was…</div>${avatar(P.mySanta, 180, 'pop')}<div class="display">${esc(SS.name(P.mySanta))}</div><div class="text">${P.submitted ? (P.guessedMySanta ? 'And you knew it. ✓' : 'You did not see that coming. ✗') : ''} ${P.mySantaCaughtBy} of ${P.mySantaOf} others figured it out.</div>` });
  }
  const sq = P.suspectedBy === 0 ? 'Nobody suspected you once. Suspiciously innocent.' : P.suspectedBy >= 4 ? 'People clearly think you are up to something.' : 'Under mild suspicion.';
  cards.push({ t: T[4], html: `<div class="kick">You were suspected</div><div class="display giant">${P.suspectedBy}×</div><div class="text">${sq}</div>` });
  if (P.submitted) {
    const rows = P.guesses
      .map((g) => `<div class="sc-row">${avatar(g.recipient, 30)}<span class="nm">${esc(g.recipient === me.id ? 'You' : SS.name(g.recipient))}</span>${g.guess ? avatar(g.guess, 30) : '<span style="width:30px"></span>'}<span class="mark">${g.own ? '🎁' : g.correct ? '✅' : '❌'}</span></div>`)
      .join('');
    cards.push({ t: T[5], html: `<div class="row">${avatar(me.id, 64)}<div><div class="kick">Scorecard</div><div class="display" style="font-size:2.2rem">${esc(name)}</div></div></div><div class="display" style="font-size:3rem">${P.correct}/${P.eligible} · #${P.rank}</div><div class="scorecard">${rows}</div><div class="text" style="font-size:.9rem;opacity:.7">🎁 = your own gift (doesn't count) · screenshot me!</div>`, stay: true });
  }
  return cards;
}

function renderStory(s, me) {
  const cards = storyCards(s, me);
  if (storyIdx >= cards.length) storyIdx = cards.length - 1;
  const c = cards[storyIdx];
  app.innerHTML = `<div class="story" style="background:${c.t.bg};color:${c.t.fg}">
    ${shapes(storyIdx + 11, c.t.sh.filter((x) => x.toLowerCase() !== c.t.fg.toLowerCase()), c.stay ? 1 : 4)}
    <div class="bars">${cards.map((_, i) => `<span class="${i < storyIdx ? 'done' : i === storyIdx ? 'now' : ''}"></span>`).join('')}</div>
    <div class="card-body rise">${c.html}</div>
    <div class="tapzones"><div id="tz-prev"></div><div id="tz-next"></div></div>
    <div class="hint">${storyIdx < cards.length - 1 ? 'tap to continue' : 'tap left to go back'}</div>
  </div>`;
  const go = (d) => { stopStory(); storyIdx = Math.max(0, Math.min(cards.length - 1, storyIdx + d)); renderStory(SS.state, SS.state.me); };
  document.getElementById('tz-prev').onclick = () => go(-1);
  document.getElementById('tz-next').onclick = () => go(1);
  stopStory();
  if (storyIdx < cards.length - 1) storyTimer = setTimeout(() => go(1), 6000);
}
