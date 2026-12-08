// TV display: lobby -> locked -> live reveals + leaderboard -> Wrapped finale. No controls needed.
/* global SS, avatar, esc, shapes, confetti, startSnow, Wrapped, namesList */
'use strict';

const stage = document.getElementById('stage');
let sceneKey = null;
let joinedBefore = new Set();
// /tv?render=1&slide=N is used by the server's "save everything" export: it shows finale
// slide N on this page only, so saving never moves the real TV.
const params = new URLSearchParams(location.search);
const RENDER = params.get('render') === '1';
const FORCED_SLIDE = params.has('slide') ? Math.max(0, Number(params.get('slide')) || 0) : null;

SS.socket.on('connect', () => SS.socket.emit('hello', { role: 'tv' }));
SS.onState(render);
startSnow(document.body);

const REVEAL_BGS = ['#3dffc5', '#ffcc33', '#ff7ac6', '#47c8ff', '#ff7a2e'];

function render(s) {
  if (s.phase === 'lobby') return lobby(s);
  if (s.phase === 'locked') return show('locked', () => lockedScene(s));
  if (s.phase === 'reveal') {
    if (s.tvMode === 'ratings') return ratingsBoard(s);
    if (s.tvMode === 'leaderboard' || !s.current) return leaderboard(s);
    const c = s.current;
    if (c.stage === 'question') return show(`q:${c.recipient}`, () => questionScene(s), () => SS.sound.drumroll(2.4), () => updateFinalLive(s));
    if (c.stage === 'closed') return show(`c:${c.recipient}`, () => closedScene(s), () => SS.sound.chime());
    return show(`a:${c.recipient}:${c.giver}`, () => answerScene(s), () => {
      SS.sound.chime();
      setTimeout(() => confetti(260), 1000);
    }, () => { updateStrip(s); updateRating(s); });
  }
  if (s.phase === 'finale') return finale(s);
}

/** Replace the scene only when its key changes (so animations play once). */
function show(key, build, onEnter, onUpdate) {
  if (key === sceneKey) { if (onUpdate) onUpdate(); return; }
  sceneKey = key;
  stage.innerHTML = build();
  if (onEnter) onEnter();
}

// ---------- lobby ----------
function lobbyGrid(s) {
  const html = s.participants
    .map((p) => {
      const fresh = p.joined && !joinedBefore.has(p.id);
      const st = !p.joined ? ['', 'waiting'] : p.submitted ? ['ok', 'ready ✓'] : p.reported ? ['mid', 'guessing…'] : ['mid', 'joined'];
      return `<div class="lp ${p.joined ? '' : 'waiting'} ${fresh ? 'pop' : ''}">${avatar(p, 160)}<div class="nm">${esc(p.name)}</div><div class="st ${st[0]}">${st[1]}</div></div>`;
    })
    .join('');
  joinedBefore = new Set(s.participants.filter((p) => p.joined).map((p) => p.id));
  return html;
}
function lobby(s) {
  if (sceneKey !== 'lobby') {
    sceneKey = 'lobby';
    joinedBefore = new Set(s.participants.filter((p) => p.joined).map((p) => p.id));
    stage.innerHTML = `<div class="scene lobby">
      <div class="lobby-top layer">
        <div class="lobby-title">
          <div class="kicker rise" id="ev-name">${esc(s.eventName)}</div>
          <div class="display rise" style="--d:.15s">Who's your<br><span>Secret Santa?</span></div>
          <p class="rise" style="--d:.3s">Scan to join, tell us who you drew (shh), then guess everyone else's Santa.</p>
        </div>
        <div class="qr pop" style="--d:.4s">${s.qr ? `<img src="${s.qr}" alt="Join QR code">` : ''}<div id="join-url">${esc(s.joinUrl.replace(/^https?:\/\//, ''))}</div></div>
      </div>
      <div class="lobby-grid layer" id="lgrid"></div>
      <div class="ticker layer" id="ticker"></div>
      <div class="lobby-foot layer" id="lfoot"></div>
    </div>`;
  }
  document.getElementById('lgrid').innerHTML = lobbyGrid(s);
  document.getElementById('ev-name').textContent = s.eventName;
  const q = stage.querySelector('.qr');
  // The QR can change while the TV is open (e.g. the internet link comes up a few seconds after start).
  const qi = q.querySelector('img');
  if (s.qr && !qi) q.insertAdjacentHTML('afterbegin', `<img src="${s.qr}" alt="Join QR code">`);
  else if (s.qr && qi.getAttribute('src') !== s.qr) qi.setAttribute('src', s.qr);
  const ju = s.joinUrl.replace(/^https?:\/\//, '');
  if (document.getElementById('join-url').textContent !== ju) document.getElementById('join-url').textContent = ju;
  const c = s.counts;
  if (!document.getElementById('ticker').dataset.on) { document.getElementById('ticker').dataset.on = '1'; tickClue(); }
  document.getElementById('lfoot').innerHTML = `<span><b>${c.joined}</b> / ${c.total} joined</span><span><b>${c.submitted}</b> predictions in</span>`;
}

// Rotating anonymous clues in the lobby.
let clueIdx = 0;
let clueTimer = null;
function tickClue() {
  clearTimeout(clueTimer);
  const el = document.getElementById('ticker');
  if (!el) return;
  const hints = (SS.state && SS.state.hints) || [];
  if (!hints.length) {
    el.innerHTML = '<span class="muted">🕵️ Post an anonymous clue about yourself from your phone. It shows up here!</span>';
  } else {
    const h = hints[clueIdx % hints.length];
    clueIdx++;
    el.innerHTML = `<div class="clue-line rise">${avatar(h.recipient, 56)}<span><b>${esc(SS.name(h.recipient))}'s Santa says:</b> “${esc(h.text)}”</span></div>`;
  }
  clueTimer = setTimeout(tickClue, 6000);
}

// ---------- locked ----------
function lockedScene(s) {
  const comps = s.participants.filter((p) => p.submitted);
  return `<div class="scene locked-scene">${shapes(4, ['#ff2e4d', '#fff4e3', '#ff7a2e'], 6)}
    <div class="layer" style="display:flex;flex-direction:column;align-items:center;gap:3vh">
      <div class="kicker rise">Predictions are</div>
      <div class="display huge rise" style="--d:.2s">Locked 🔒</div>
      <div class="faces">${comps.map((p, i) => `<div class="face pop" style="--d:${0.5 + i * 0.07}s">${avatar(p, 110)}</div>`).join('')}</div>
      <div class="line rise" style="--d:1s">${comps.length} detectives in the running. Time to open some gifts.</div>
    </div></div>`;
}

// ---------- reveal ----------
function voteBars(s, highlight, votes) {
  const c = s.current;
  votes = votes || c.votes;
  const entries = Object.entries(votes).sort((a, b) => b[1] - a[1]);
  if (highlight && !votes[highlight]) entries.push([highlight, 0]);
  const max = Math.max(1, ...entries.map((e) => e[1]));
  if (!entries.length) return '<div class="line">No guesses on record for this one.</div>';
  return entries
    .slice(0, 7)
    .map(([g, n], i) => `<div class="vote rise ${highlight ? (g === highlight ? 'actual' : 'dim') : ''}" style="--d:${0.4 + i * 0.12}s">${avatar(g, 60)}<div class="vb"><span style="width:${(n / max) * 100}%;--d:${0.6 + i * 0.12}s"></span></div><div class="vn">${n}</div></div>`)
    .join('');
}

function giftHtml(cls) {
  return `<div class="gift ${cls}"><div class="bow">🎀</div><div class="lid"></div><div class="rib-v"></div><div class="box"></div></div>`;
}

function strip(s) {
  const rows = (s.leaderboard && s.leaderboard.rows) || [];
  if (!rows.length) return '';
  return rows.slice(0, 6).map((r) => `<div class="s">#${r.rank} ${avatar(r.id, 40)} ${esc(SS.name(r.id))} · ${r.points}</div>`).join('');
}
function updateStrip(s) {
  const el = document.getElementById('strip');
  if (el) el.innerHTML = strip(s);
}

// Live star rating for the gift on screen.
function ratingHtml(s) {
  const g = s.current && (s.ratings || []).find((x) => x.recipient === s.current.recipient);
  if (!g) return '<span class="rl-empty">⭐ Rate this gift on your phone, 1 to 10 stars</span>';
  const full = Math.round(g.avg);
  return `<span class="rl-stars">${'★'.repeat(full)}<span class="rl-off">${'★'.repeat(10 - full)}</span></span><b>${g.avg.toFixed(1)}</b><small>/10 · ${g.count} rating${g.count === 1 ? '' : 's'}</small>`;
}
function updateRating(s) {
  const el = document.getElementById('rate-live');
  if (!el) return;
  const html = ratingHtml(s);
  if (el.innerHTML === html) return;
  el.innerHTML = html;
  el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
}

function questionScene(s) {
  const c = s.current;
  const n = s.revealed.length + 1;
  return `<div class="scene reveal-q">${shapes(n * 7, ['#ff7ac6', '#3dffc5', '#ffcc33'], 5)}
    <div class="rv">
      <div class="rv-left">
        <div class="kicker rise">Gift ${n} of ${s.participants.length}</div>
        ${`<div class="pop" style="--d:.2s">${avatar(c.recipient, 300)}</div>`}
        <div class="display rise" style="--d:.4s">Who is ${esc(SS.name(c.recipient))}'s<br>Secret Santa?</div>
        ${(s.hints || []).filter((h) => h.recipient === c.recipient).map((h) => `<div class="q-clue rise" style="--d:.7s">💬 Their Santa's clue: “${esc(h.text)}”</div>`).join('')}
        ${giftHtml('shake')}
      </div>
      <div class="votes">
        <h3 class="rise" style="--d:.3s">The group's guesses</h3>
        ${c.lockCount ? `<div class="lock-chip pop" style="--d:1.6s">🔒 ${c.lockCount} ${c.lockCount === 1 ? 'person' : 'people'} bet their lock on this one</div>` : ''}
        ${voteBars(s)}
        <div class="fine rise" style="--d:1.4s">${c.eligibleVoters} eligible guesses · the real Santa's own vote doesn't count</div>
        <div class="final-live rise" id="final-live" style="--d:1.8s">${finalLiveHtml(s)}</div>
      </div>
    </div>
    <div class="strip" id="strip">${strip(s)}</div>
  </div>`;
}

// While the gift is opened, phones cast a final answer (+1 right / −1 wrong). Only the count shows.
function finalLiveHtml(s) {
  const c = s.current;
  return `<b>🎁 ${esc(SS.name(c.recipient))} is opening the gift…</b><br>🗳️ Final answers on your phones: <span class="fl-n">${c.finalCast || 0}/${c.finalEligible || 0}</span> in<div class="fl-rule">+1 if right · −1 if wrong · skip for 0</div>`;
}
function updateFinalLive(s) {
  const el = document.getElementById('final-live');
  if (el) el.innerHTML = finalLiveHtml(s);
}

// Voting closed: final answers next to the first guesses, right before the reveal.
function closedScene(s) {
  const c = s.current;
  const n = s.revealed.length + 1;
  const changed = c.finalChanged || 0;
  return `<div class="scene reveal-q">${shapes(n * 7 + 3, ['#ff7ac6', '#3dffc5', '#ffcc33'], 5)}
    <div class="rv">
      <div class="rv-left">
        <div class="kicker rise">Gift ${n} of ${s.participants.length} · voting closed</div>
        <div class="pop" style="--d:.2s">${avatar(c.recipient, 300)}</div>
        <div class="display rise" style="--d:.4s">Final answers are in!</div>
        ${giftHtml('shake')}
      </div>
      <div class="votes">
        <h3 class="rise" style="--d:.3s">🗳️ Final answers · ${c.finalCast || 0} votes</h3>
        ${c.finalCast ? voteBars(s, null, c.finalVotes) : '<div class="line">Nobody risked a final answer on this one. 😅</div>'}
        <div class="fine rise" style="--d:1.2s">${changed ? `${changed} ${changed === 1 ? 'person' : 'people'} changed their mind after the gift was opened · ` : ''}+1 if right · −1 if wrong</div>
        <h3 class="rise first-h" style="--d:1.4s">First guesses</h3>
        <div class="first-mini rise" style="--d:1.5s">${firstMini(s)}</div>
      </div>
    </div>
    <div class="strip" id="strip">${strip(s)}</div>
  </div>`;
}
function firstMini(s) {
  const e = Object.entries(s.current.votes).sort((a, b) => b[1] - a[1]).slice(0, 6);
  return e.length ? e.map(([g, n]) => `<span class="fm">${avatar(g, 44)}<b>${n}</b></span>`).join('') : '<span class="muted">none</span>';
}

function answerScene(s) {
  const c = s.current;
  const bg = REVEAL_BGS[(s.revealed.length - 1) % REVEAL_BGS.length];
  const right = c.correctVoters || [];
  const verdict = c.eligibleVoters === 0 ? '' : right.length === 0 ? 'Nobody saw that coming! 😱' : right.length === c.eligibleVoters ? 'Everyone called it. 🙄' : `${right.length} of ${c.eligibleVoters} called it`;
  return `<div class="scene reveal-a" style="background:${bg}">${shapes(s.revealed.length * 5, ['#fff4e3', '#ff2e4d'], 4)}
    <div class="rv">
      <div class="rv-left answer" style="position:relative">
        <div class="kicker rise">${esc(SS.name(c.recipient))}'s Secret Santa is…</div>
        <div style="position:relative">
          <div class="pop" style="--d:1s">${avatar(c.giver, 340)}</div>
          <div style="position:absolute;inset:0;display:grid;place-items:center" class="vanish">${giftHtml('open')}</div>
        </div>
        <div class="display rise-late">${esc(SS.name(c.giver))}!</div>
        <div class="rate-live rise" id="rate-live" style="--d:2.4s">${ratingHtml(s)}</div>
      </div>
      <div class="votes">
        <div class="display rise" style="--d:1.4s;font-size:4.2vw">${verdict}</div>
        ${right.length ? `<div class="right-voters rise" style="--d:1.7s">${right.map((id) => avatar(id, 60)).join('')}</div>` : ''}
        ${c.finalCast ? `<div class="final-res rise" style="--d:1.9s">🗳️ Final answers: <b>${c.finalCorrect} of ${c.finalCast}</b> got it right</div>` : ''}
        ${calloutsHtml(c.callouts || [])}
        <div style="height:2vh"></div>
        ${voteBars(s, c.giver, c.finalCast ? c.finalVotes : null)}
      </div>
    </div>
    <div class="strip" id="strip">${strip(s)}</div>
  </div>`;
}

function calloutsHtml(list) {
  if (!list.length) return '';
  const txt = (c) => {
    const n = esc(SS.name(c.id));
    if (c.type === 'lockwin') return `🔒 ${n}'s lock hits! <b>+2</b>`;
    if (c.type === 'lockloss') return `💥 ${n}'s lock is busted. <b>−1</b>`;
    if (c.type === 'streak') return `🔥 ${n} is on fire: <b>${c.n} in a row</b>`;
    if (c.type === 'snap') return `🧊 ${n}'s ${c.n}-streak is over`;
    if (c.type === 'climb') return `📈 ${n} climbs ${c.climb} spots to <b>#${c.rank}</b>`;
    return '';
  };
  const shown = list.slice(0, 4);
  const more = list.length - shown.length;
  return `<div class="callouts">${shown.map((c, i) => `<div class="callout ${c.type} pop" style="--d:${2 + i * 0.35}s">${avatar(c.id, 44)}<span>${txt(c)}</span></div>`).join('')}${more > 0 ? `<div class="callout more pop" style="--d:${2 + shown.length * 0.35}s">+${more} more</div>` : ''}</div>`;
}

// ---------- live reactions from phones ----------
SS.socket.on('react', ({ e, id }) => {
  const el = document.createElement('div');
  el.className = 'float-react';
  el.style.left = `${4 + Math.random() * 88}%`;
  el.style.setProperty('--dx', `${(Math.random() - 0.5) * 12}vw`);
  el.innerHTML = `<span class="fr-e">${esc(e)}</span>${avatar(id, 34)}`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3600);
});

// ---------- gift-opening photos pop up as polaroids ----------
const photoQueue = [];
let photoShowing = false;
SS.socket.on('opening', (o) => {
  if (RENDER) return;
  photoQueue.push(o);
  if (!photoShowing) nextPhoto();
});
function nextPhoto() {
  const o = photoQueue.shift();
  if (!o) { photoShowing = false; return; }
  photoShowing = true;
  const img = new Image();
  const done = () => {
    const el = document.createElement('div');
    el.className = 'photo-pop';
    el.innerHTML = `<div class="polaroid"><img src="${esc(o.url)}" alt=""><div class="cap">📸 ${esc(SS.name(o.recipient))} opens the gift${o.by ? `<small>snapped by ${esc(SS.name(o.by))}</small>` : ''}</div></div>`;
    document.body.appendChild(el);
    SS.sound.chime();
    setTimeout(() => el.classList.add('out'), 6500);
    setTimeout(() => { el.remove(); nextPhoto(); }, 7200);
  };
  img.onload = done;
  img.onerror = () => nextPhoto();
  img.src = o.url;
}

function leaderboard(s) {
  const lb = s.leaderboard || { rows: [], nonSubmitters: [], revealedCount: 0 };
  flipBoard('lb', `<div class="kicker" style="color:var(--gold)">${lb.revealedCount} of ${s.participants.length} revealed</div><h2>Live leaderboard</h2>${Wrapped.leaderboardHtml(lb.rows, lb.nonSubmitters)}`);
}

function ratingsBoard(s) {
  const rows = s.ratings || [];
  flipBoard('rb', `<div class="kicker" style="color:var(--gold)">${rows.length} of ${s.revealed.length} revealed gifts rated</div><h2>⭐ Best gifts so far</h2>${Wrapped.ratingsBoardHtml(rows)}`);
}

/** Show a ranked list; when it's already up, animate rows to their new positions (FLIP). */
function flipBoard(key, html) {
  if (sceneKey !== key) {
    sceneKey = key;
    stage.innerHTML = `<div class="scene lb-scene"><div class="layer" id="lbwrap">${html}</div></div>`;
    return;
  }
  // FLIP: animate rows to their new positions.
  const wrap = document.getElementById('lbwrap');
  const before = {};
  wrap.querySelectorAll('.lb-row').forEach((r) => (before[r.dataset.id] = r.getBoundingClientRect().top));
  wrap.innerHTML = html;
  wrap.querySelectorAll('.lb-row').forEach((r) => {
    r.classList.remove('rise');
    const old = before[r.dataset.id];
    if (old === undefined) return;
    const dy = old - r.getBoundingClientRect().top;
    if (!dy) return;
    r.style.transition = 'none';
    r.style.transform = `translateY(${dy}px)`;
    requestAnimationFrame(() => requestAnimationFrame(() => { r.style.transition = ''; r.style.transform = ''; r.classList.add('bump'); }));
  });
}

// ---------- finale ----------
function finale(s) {
  const slides = Wrapped.buildSlides(s);
  if (!slides.length) return;
  const i = Math.max(0, Math.min(FORCED_SLIDE === null ? s.finaleSlide : FORCED_SLIDE, slides.length - 1));
  const key = `f:${i}:${slides.map((x) => x.key).join(',')}`;
  show(key, () => {
    const dots = `<div class="progress-dots" style="color:${Wrapped.THEMES[i % Wrapped.THEMES.length].fg}">${slides.map((_, k) => `<span class="${k <= i ? 'on' : ''}"></span>`).join('')}</div>`;
    return slides[i].html.replace('<section class="slide', `${dots}<section class="slide`);
  }, () => {
    if (['detective', 'hive', 'outro', 'board', 'photos', 'comeback', 'swap', 'party'].includes(slides[i].key)) setTimeout(() => confetti(240), 900);
    if (['twist', 'agent'].includes(slides[i].key)) SS.sound.drumroll(1.6);
  });
}

// ---------- small TV controls (auto-hide) ----------
let idleT;
addEventListener('mousemove', () => {
  document.body.classList.remove('idle');
  clearTimeout(idleT);
  idleT = setTimeout(() => document.body.classList.add('idle'), 2500);
});
document.body.classList.add('idle');
const fsBtn = document.getElementById('fs');
fsBtn.onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
const sndBtn = document.getElementById('snd');
const motBtn = document.getElementById('mot');
function labels() {
  sndBtn.textContent = SS.sound.on ? '🔊 Sound on' : '🔇 Sound off';
  motBtn.textContent = SS.reduceMotion ? '🧊 Reduced motion' : '✨ Motion on';
}
sndBtn.onclick = () => {
  SS.sound.on = !SS.sound.on;
  localStorage.setItem('ss-sound', SS.sound.on ? '1' : '0');
  if (SS.sound.on) { SS.sound.ensure().resume(); SS.sound.chime(); }
  labels();
};
motBtn.onclick = () => {
  localStorage.setItem('ss-reduce', SS.reduceMotion ? '0' : '1');
  location.reload();
};
labels();
