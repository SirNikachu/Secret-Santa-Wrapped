// Player phone: pick your name -> say who you drew (+ leave a clue) -> guess everyone's Santa,
// pick a lock, vote superlatives -> react live during reveals -> personal Wrapped.
/* global SS, avatar, avatarColor, esc, act, toast, shapes, confetti, plural, Wrapped */
'use strict';

const app = document.getElementById('app');
let token = localStorage.getItem('ss-token');
let myId = null;
let sheetFor = null; // recipient id whose guess picker is open
let sheetSup = null; // superlative prompt id whose picker is open
let sheetShown = null; // so the sheet only slides up once
let editingDraw = false;
let storyIdx = 0;
let storyTimer = null;
let lastRevealKey = null;

function hello() {
  SS.socket.emit('hello', { role: 'player', token }, (res) => {
    myId = res && res.playerId;
    if (!myId && token) { token = null; localStorage.removeItem('ss-token'); }
  });
}
SS.socket.on('connect', hello);

SS.onState(SS.notWhileTyping(app, render));

// Keep typed text, focus and scroll across re-renders (other people's actions re-render this screen).
function preserve(fn) {
  const vals = {};
  app.querySelectorAll('[data-keep]').forEach((i) => (vals[i.dataset.keep] = i.value));
  const a = document.activeElement;
  const focused = a && a.dataset && a.dataset.keep;
  const sel = focused ? [a.selectionStart, a.selectionEnd] : null;
  const y = scrollY;
  fn();
  app.querySelectorAll('[data-keep]').forEach((i) => { if (vals[i.dataset.keep] !== undefined) i.value = vals[i.dataset.keep]; });
  if (focused) {
    const el = app.querySelector(`[data-keep="${focused}"]`);
    if (el) { el.focus(); try { el.setSelectionRange(sel[0], sel[1]); } catch { /* not a text field */ } }
  }
  scrollTo(0, y);
}

function render(s) {
  const me = s.me && s.me.id === myId ? s.me : null;
  if (!me) return renderPickName(s);
  if (s.phase === 'lobby') {
    if (!me.report || editingDraw) return renderDraw(s, me);
    // Everyone sees the clue screen once, right after saying who they drew.
    if (!me.hint && localStorage.getItem('ss-clue-seen') !== token) return preserve(() => renderClueStep(s, me));
    return preserve(() => renderPredict(s, me));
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
const nm = (id, me) => (id === me.id ? 'You' : esc(SS.name(id)));
const hintsFor = (s, r) => (s.hints || []).filter((h) => h.recipient === r);

// ---------- 1. who are you ----------
function renderPickName(s) {
  stopStory();
  const locked = s.phase !== 'lobby';
  app.innerHTML = `<div class="screen">
    ${hero('var(--red)', '#fff', `<div class="step">${esc(s.eventName)}</div><div class="display">Who are you?</div><p>${locked ? 'Predictions are locked. If you got logged out, ask the host to release your name.' : 'Tap your name to join. This phone becomes yours for the game.'}</p>`, 2)}
    <div class="pick-grid">
      ${s.participants.map((p) => `<button class="pick" data-id="${p.id}" ${p.joined || locked ? 'disabled' : ''}>${avatar(p, 64)}<span>${esc(p.name)}</span>${p.joined ? '<small>playing</small>' : ''}</button>`).join('')}
    </div>
    ${s.participants.length ? '' : '<p class="muted" style="text-align:center;padding:20px">No names yet. The host is still adding everyone. This page updates by itself. 🎄</p>'}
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
    ${hero('var(--violet)', '#fff', `<div class="step">Step 1 of 3 · Top secret 🤫</div><div class="display">Who did <em>you</em> draw?</div><p>Only the game sees this. It's the answer key, and your own gift never counts toward your score.</p>`, 3)}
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

// ---------- 2b. anonymous clue (its own screen, shown once) ----------
const CLUE_IDEAS = ['I have been to Japan', 'I own a cat', "I'm the tallest one here", 'I hate pineapple on pizza', 'My birthday is in summer'];
const CLUE_CHIPS = ['I own a pet 🐾', "I've been abroad this year ✈️", "I'm a morning person ☀️", 'I play an instrument 🎸', 'I drive to work 🚗', 'I love spicy food 🌶️'];

function renderClueStep(s, me) {
  const r = SS.name(me.report);
  app.innerHTML = `<div class="screen" style="padding-bottom:190px">
    ${hero('var(--gold)', 'var(--ink)', `<div class="step">Step 2 of 3 · Anonymous 🕵️</div><div class="display">Leave a clue</div><p>Give the detectives one hint about <b>you</b>. It shows on the TV as <b>"${esc(r)}'s Santa says…"</b>. Nobody sees it's from you.</p>`, 6)}
    <div class="card">
      <input type="text" data-keep="clue1" id="clue1" maxlength="100" placeholder="${esc(CLUE_IDEAS[(s.participants.findIndex((p) => p.id === me.id) + 5) % CLUE_IDEAS.length])}…" style="font-size:1.1rem;padding:16px">
      <div class="muted" style="font-weight:700;font-size:.85rem;margin:14px 0 8px">Stuck? Tap one to start from it:</div>
      <div class="chips">${CLUE_CHIPS.map((c) => `<button class="idea" data-idea="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <p class="muted" style="font-size:.85rem;margin:14px 0 0">Make it true, but don't make it too easy. You can change or remove it later.</p>
    </div>
    <div class="dock"><div class="inner">
      <button class="btn big red" id="post-clue1">Post clue & keep going 🕵️</button>
      <button class="btn big ghost" id="skip-clue1" style="margin-top:8px">Skip, no clue</button>
    </div></div>
  </div>`;
  const input = document.getElementById('clue1');
  const done = () => { localStorage.setItem('ss-clue-seen', token); scrollTo(0, 0); render(SS.state); };
  app.querySelectorAll('.idea').forEach((b) => (b.onclick = () => { input.value = b.dataset.idea; input.focus(); }));
  const post = async () => {
    if (!input.value.trim()) return toast('Type a clue, or tap "Skip, no clue".', true);
    const res = await act('player:hint', { text: input.value });
    if (res.ok) { toast('Clue posted to the TV 🕵️'); done(); }
  };
  document.getElementById('post-clue1').onclick = post;
  input.onkeydown = (e) => e.key === 'Enter' && post();
  document.getElementById('skip-clue1').onclick = () => { localStorage.setItem('ss-clue-skip', token); done(); };
}

// ---------- 3. predictions, lock, clue, superlatives ----------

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
      const locked = me.lock === p.id;
      const label = p.id === me.id ? "Who's <u>your</u> Secret Santa?" : fixed ? 'Your recipient 🎁' : `${esc(p.name)}'s Santa is…`;
      const clues = fixed ? [] : hintsFor(s, p.id);
      return `<button class="slot ${g ? 'filled' : ''} ${fixed ? 'fixed' : ''} ${p.id === me.id ? 'me' : ''} ${locked ? 'locked' : ''}" data-r="${p.id}" ${fixed ? 'disabled' : ''}>
        ${avatar(p, 54)}
        <div class="who"><b>${p.id === me.id ? 'You' : esc(p.name)}${locked ? ' <span class="lockpill">🔒 LOCK</span>' : ''}</b><span>${label}</span>
          ${clues.map((h) => `<em class="clue">💬 “${esc(h.text)}”</em>`).join('')}</div>
        <div class="guess">${g ? avatar(g, 52) + `<span>${g === me.id ? 'You' : esc(SS.name(g))}</span>` : '<div class="empty">?</div>'}</div>
      </button>`;
    })
    .join('');

  const myRecipient = SS.name(me.report);
  const skipped = !me.hint && localStorage.getItem('ss-clue-skip') === token;
  const clueCard = skipped
    ? `<div class="card clue-card skipped"><span class="muted" style="font-weight:700">🕵️ No clue posted (skipped).</span> <button class="linkbtn" id="unskip-clue">Add one</button></div>`
    : `<div class="card clue-card">
    <div class="row" style="justify-content:space-between"><div class="step" style="color:var(--gold);margin:0">🕵️ Your anonymous clue <span class="muted">· optional</span></div>${me.hint ? '' : '<button class="linkbtn" id="skip-clue">Skip, no clue</button>'}</div>
    <p class="muted" style="margin:4px 0 10px;font-weight:600">Shown on the TV as <b>"${esc(myRecipient)}'s Santa says…"</b>. Make it a real hint about you, but don't make it too easy.</p>
    <div class="row"><input type="text" data-keep="clue" id="clue" maxlength="100" placeholder="${esc(CLUE_IDEAS[(s.participants.findIndex((p) => p.id === me.id) + 5) % CLUE_IDEAS.length])}…"><button class="btn small ${me.hint ? 'ghost' : 'gold'}" id="save-clue">${me.hint ? 'Update' : 'Post'}</button></div>
    ${me.hint ? `<div class="saved">Posted: “${esc(me.hint)}” <button class="linkbtn" id="del-clue">remove</button></div>` : ''}
  </div>`;

  const lockCard = `<div class="card lock-card">
    <div class="step" style="color:var(--mint)">🔒 Lock of the night</div>
    ${me.lock
      ? `<p style="margin:6px 0 0;font-weight:700">You locked <b>${me.lock === me.id ? 'your own Santa' : esc(SS.name(me.lock)) + "'s Santa"}</b>${preds[me.lock] ? ` = ${nm(preds[me.lock], me)}` : ''}. Right: <b>+2</b>. Wrong: <b>−1</b>.</p>`
      : `<p class="muted" style="margin:6px 0 0;font-weight:600">Pick the one guess you're surest about. Right = <b>2 points</b>, wrong = <b>−1</b>. Open any guess and tap "Make this my lock".</p>`}
  </div>`;

  const sups = s.superlatives || [];
  const supCard = sups.length
    ? `<div class="sec-title">🏆 Bonus: superlatives <span class="muted">(revealed in the finale)</span></div>
      ${sups.map((sp) => {
        const v = me.supVotes[sp.id];
        return `<button class="slot sup ${v ? 'filled' : ''}" data-sup="${sp.id}"><div class="who"><b>${esc(sp.text)}</b><span>${v ? 'Your vote' : 'Tap to vote'}</span></div><div class="guess">${v ? avatar(v, 46) + `<span>${esc(SS.name(v))}</span>` : '<div class="empty small">?</div>'}</div></button>`;
      }).join('')}`
    : '';

  app.innerHTML = `<div class="screen">
    ${hero('var(--mint)', 'var(--ink)', `<div class="step">Step 3 of 3</div><div class="display">Who's gifting whom?</div><p>Guess everyone's Secret Santa. Each person can be one Santa only. Edit as much as you like until the host locks it.</p>`, 4)}
    ${clueCard}
    <div class="progress"><div class="row" style="justify-content:space-between;font-weight:800;margin-bottom:8px"><span>${filled} / ${total} filled${me.lock ? ' · 🔒 set' : ''}</span>${me.submitted ? '<span class="chip ok">Submitted ✓</span>' : '<span class="chip warn">Not submitted</span>'}</div><div class="bar"><span style="width:${(filled / total) * 100}%"></span></div></div>
    ${lockCard}
    ${slots}
    ${supCard}
    <button class="btn ghost small" id="redraw" style="margin-top:14px">Change who I drew</button>
    <div class="dock"><div class="inner">
      <button class="btn big ${me.submitted ? 'ghost' : 'red'}" id="submit" ${complete ? '' : 'disabled'}>
        ${me.submitted ? 'Submitted ✓ (edits auto-save)' : complete ? 'Submit my predictions 🎁' : `${total - filled} left to fill`}
      </button>
    </div></div>
    ${sheetFor ? guessSheet(s, me, preds) : sheetSup ? supSheet(s, me) : ''}
  </div>`;

  app.querySelectorAll('.slot[data-r]:not([disabled])').forEach((b) => b.addEventListener('click', () => { sheetFor = b.dataset.r; sheetSup = null; render(SS.state); }));
  app.querySelectorAll('.slot[data-sup]').forEach((b) => b.addEventListener('click', () => { sheetSup = b.dataset.sup; sheetFor = null; render(SS.state); }));
  document.getElementById('redraw').onclick = () => { editingDraw = true; render(SS.state); };
  const skipBtn = document.getElementById('skip-clue');
  if (skipBtn) skipBtn.onclick = () => { localStorage.setItem('ss-clue-skip', token); render(SS.state); };
  const unskip = document.getElementById('unskip-clue');
  if (unskip) unskip.onclick = () => { localStorage.removeItem('ss-clue-skip'); render(SS.state); };
  const clue = document.getElementById('clue');
  if (clue) {
    const postClue = async () => {
      if (!clue.value.trim()) return toast('Type a clue first, or tap "Skip, no clue".', true);
      const r = await act('player:hint', { text: clue.value });
      if (r.ok) { clue.value = ''; toast('Clue posted to the TV 🕵️'); }
    };
    document.getElementById('save-clue').onclick = postClue;
    clue.onkeydown = (e) => e.key === 'Enter' && postClue();
  }
  const del = document.getElementById('del-clue');
  if (del) del.onclick = () => act('player:hint', { text: '' });
  document.getElementById('submit').onclick = async () => {
    if (me.submitted) return toast('Already in! Changes save automatically while you stay complete.');
    if (!me.lock && !confirm("You haven't picked a lock of the night (+2 if right). Submit anyway?")) return;
    const res = await act('player:submit');
    if (res.ok) { toast("You're in! 🎄 You can still edit until the host locks."); confetti(120); }
  };
  if (sheetFor || sheetSup) bindSheet(me);
}

function sheetShell(key, title, body) {
  const still = sheetShown === key ? 'still' : '';
  sheetShown = key;
  return `<div class="sheet-bg ${still}" id="sheet-bg"></div>
  <div class="sheet ${still}"><div class="inner">${title}${body}</div></div>`;
}

function guessSheet(s, me, preds) {
  const r = sheetFor;
  const where = {};
  for (const [rr, g] of Object.entries(preds)) where[g] = rr;
  const options = s.participants.filter((p) => p.id !== r && p.id !== me.id);
  const clues = hintsFor(s, r);
  const isLock = me.lock === r;
  return sheetShell(
    'g' + r,
    `<div class="row" style="margin-bottom:6px">${avatar(r, 44)}<h3 class="grow">${r === me.id ? 'Who is your Santa?' : `Who is ${esc(SS.name(r))}'s Santa?`}</h3></div>
     ${clues.map((h) => `<div class="clue-box">💬 Their Santa says: “${esc(h.text)}”</div>`).join('')}`,
    `<div class="pick-grid">
      ${options.map((p) => {
        const on = preds[r] === p.id;
        const elsewhere = where[p.id] && where[p.id] !== r;
        return `<button class="pick ${on ? 'on' : ''}" data-g="${p.id}">${avatar(p, 58)}<span>${esc(p.name)}</span>${elsewhere ? `<small>now on ${esc(where[p.id] === me.id ? 'you' : SS.name(where[p.id]))}</small>` : ''}</button>`;
      }).join('')}
    </div>
    <button class="btn big ${isLock ? 'mint' : 'ghost'}" id="lock-this" style="margin-top:14px">${isLock ? '🔒 This is my lock of the night (tap to unlock)' : '🔒 Make this my lock of the night'}</button>
    <div class="row" style="margin-top:10px">
      ${preds[r] ? '<button class="btn ghost grow" id="clear">Clear</button>' : ''}
      <button class="btn grow" id="close">Done</button>
    </div>
    <p class="muted" style="font-size:.85rem;margin-bottom:0">Picking someone who's already on another person moves them here.</p>`
  );
}

function supSheet(s, me) {
  const sp = s.superlatives.find((x) => x.id === sheetSup);
  if (!sp) { sheetSup = null; return ''; }
  const v = me.supVotes[sp.id];
  return sheetShell(
    's' + sp.id,
    `<h3>🏆 ${esc(sp.text)}</h3>`,
    `<div class="pick-grid">${s.participants.filter((p) => p.id !== me.id).map((p) => `<button class="pick ${v === p.id ? 'on' : ''}" data-v="${p.id}">${avatar(p, 58)}<span>${esc(p.name)}</span></button>`).join('')}</div>
     <div class="row" style="margin-top:16px">${v ? '<button class="btn ghost grow" id="clear">Clear vote</button>' : ''}<button class="btn grow" id="close">Done</button></div>
     <p class="muted" style="font-size:.85rem;margin-bottom:0">Votes are anonymous. Winners are announced in the Wrapped finale.</p>`
  );
}

function bindSheet(me) {
  const close = () => { sheetFor = null; sheetSup = null; sheetShown = null; render(SS.state); };
  document.getElementById('sheet-bg').onclick = close;
  document.getElementById('close').onclick = close;
  const clr = document.getElementById('clear');
  if (sheetSup) {
    const pid = sheetSup;
    if (clr) clr.onclick = () => act('player:supVote', { promptId: pid, personId: null });
    app.querySelectorAll('.sheet [data-v]').forEach((b) =>
      (b.onclick = async () => {
        const r = await act('player:supVote', { promptId: pid, personId: b.dataset.v });
        if (r.ok) {
          const next = SS.state.superlatives.find((sp) => !SS.state.me.supVotes[sp.id]);
          sheetSup = next ? next.id : null;
          render(SS.state);
        }
      })
    );
    return;
  }
  if (clr) clr.onclick = async () => { await act('player:predict', { recipientId: sheetFor, giverId: null }); };
  document.getElementById('lock-this').onclick = async () => {
    const r = sheetFor;
    const res = await act('player:lock', { recipientId: me.lock === r ? null : r });
    if (res.ok) toast(me.lock === r ? 'Lock removed.' : `🔒 Locked in on ${r === me.id ? 'your own Santa' : SS.name(r) + "'s Santa"}!`);
  };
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
function reactionBar(s) {
  return `<div class="react-dock"><div class="react-bar">${(s.reactions || []).map((e) => `<button class="react" data-e="${e}">${e}</button>`).join('')}</div></div>`;
}

let snapMoreOpen = false;

/** 1-10 star picker for a revealed gift (tap a star to rate, tap it again to clear). */
function starPicker(r, mine, label) {
  const btns = Array.from({ length: 10 }, (_, k) => k + 1)
    .map((n) => `<button class="star ${mine && n <= mine ? 'on' : ''}" data-rate="${n}" data-r="${r}" aria-label="${n} star${n === 1 ? '' : 's'}">★</button>`)
    .join('');
  return `<div class="rate">${label ? `<div class="rate-l">${label}</div>` : ''}<div class="stars">${btns}</div><div class="rate-v">${mine ? `Your rating: <b>${mine}/10</b>` : 'Tap to rate 1–10'}</div></div>`;
}

const photoCount = (s, r) => (s.openings || []).filter((o) => o.recipient === r).length;

// Final answer while the gift is being opened: tap a face (tap again to skip). +1 right / −1 wrong.
function finalPicker(s, me, r) {
  if (!me.canFinal) return '';
  const fin = (me.finals || {})[r] || null;
  const first = (me.predictions || {})[r] || null;
  const opts = s.participants.filter((p) => p.id !== r && p.id !== me.id);
  return `<div class="final-box">
    <div class="fb-h">🗳️ Final answer: who is ${esc(r === me.id ? 'your' : SS.name(r) + "'s")} Santa?</div>
    <div class="fb-sub">${fin ? `Locked in: <b>${esc(SS.name(fin))}</b>. Tap again to skip.` : 'Watch them open it, then pick. <b>+1</b> if right, <b>−1</b> if wrong. Skip = 0.'}</div>
    <div class="fb-grid">${opts.map((p) => `<button class="fb-pick ${fin === p.id ? 'on' : ''}" data-final="${p.id}">${avatar(p, 44)}<span>${esc(p.name)}</span>${first === p.id ? '<small>first guess</small>' : ''}</button>`).join('')}</div>
  </div>`;
}

function renderLive(s, me) {
  stopStory();
  const cur = s.current;
  const preds = me.predictions || {};
  let live = '';
  if (cur) {
    const r = cur.recipient;
    const myGuess = preds[r];
    const own = me.report === r;
    const myLock = me.lock === r;
    if (cur.stage === 'question') {
      live = `<div class="live" style="background:var(--violet);color:#fff">${shapes(7, ['rgba(255,255,255,.18)'], 3)}<div class="layer">
        ${avatar(r, 96, 'pop')}<div class="display" style="margin-top:14px">Who is ${esc(r === me.id ? 'YOUR' : SS.name(r) + "'s")} Santa?</div>
        <p style="font-weight:700">${own ? 'You know this one. Act natural. 😇' : myGuess ? `You guessed <b>${esc(myGuess === me.id ? 'yourself' : SS.name(myGuess))}</b>` : "You didn't guess this one."}</p>
        ${myLock ? '<div class="lockpill big">🔒 This is your lock. +2 or −1!</div>' : ''}
        ${finalPicker(s, me, r)}</div></div>`;
    } else if (cur.stage === 'closed') {
      const fin = (me.finals || {})[r];
      live = `<div class="live" style="background:var(--violet);color:#fff">${shapes(9, ['rgba(255,255,255,.18)'], 3)}<div class="layer">
        ${avatar(r, 96)}<div class="display" style="margin-top:14px">Voting closed 🗳️</div>
        <p style="font-weight:700">${own ? 'Your gift. Keep that poker face. 😇' : fin ? `Your final answer: <b>${esc(SS.name(fin))}</b> (+1 or −1)` : 'No final answer from you on this one (0 points).'}</p>
        <p class="muted" style="font-weight:700;color:#fff">Look at the TV. The reveal is next!</p></div></div>`;
    } else {
      const right = cur.giver === myGuess;
      const key = r + cur.giver;
      if (lastRevealKey !== key) { lastRevealKey = key; if (right && !own && me.submitted) setTimeout(() => confetti(myLock ? 260 : 140), 300); }
      const bg = own ? 'var(--gold)' : right ? 'var(--mint)' : 'var(--red)';
      const verdict = own ? 'Your gift! 🎁' : !me.submitted ? 'Revealed!' : myLock ? (right ? 'LOCK HIT! +2 🔒' : 'Lock busted −1 💥') : right ? 'Called it! ✓' : 'Nope ✗';
      live = `<div class="live" style="background:${bg};color:var(--ink)">${shapes(8, ['rgba(255,255,255,.25)'], 3)}<div class="layer">
        <div class="row" style="justify-content:center">${avatar(cur.giver, 84, 'pop')}<div class="display" style="font-size:2rem">→</div>${avatar(r, 84)}</div>
        <div class="verdict">${verdict}</div>
        <p style="font-weight:700">${esc(SS.name(cur.giver))} is ${esc(r === me.id ? 'your' : SS.name(r) + "'s")} Santa${!own && myGuess && !right ? ` · you said ${esc(myGuess === me.id ? 'you' : SS.name(myGuess))}` : ''}</p>
        ${!own && (me.finals || {})[r] ? `<div class="final-verdict ${(me.finals || {})[r] === cur.giver ? 'ok' : 'bad'}">🗳️ Final answer ${esc(SS.name((me.finals || {})[r]))}: ${(me.finals || {})[r] === cur.giver ? '✅ +1' : '❌ −1'}</div>` : ''}
        ${own ? '<div class="rate-v">Everyone else is rating your gift now… 😬</div>' : starPicker(r, (me.ratings || {})[r], r === me.id ? 'Rate your gift' : `Rate ${esc(SS.name(cur.giver))}'s gift to ${esc(SS.name(r))}`)}
        ${r === me.id ? '' : `<button class="btn big snap-btn" data-snap="${r}">📸 Snap ${esc(SS.name(r))} opening it</button>`}
        ${photoCount(s, r) ? `<div class="snap-count">${photoCount(s, r)} photo${photoCount(s, r) === 1 ? '' : 's'} on the TV</div>` : ''}</div></div>`;
    }
  } else {
    live = `<div class="live" style="background:var(--night-2)"><div class="display">Reveal time 🎄</div><p class="muted" style="font-weight:700">Watch the TV.</p></div>`;
  }
  const lb = s.leaderboard;
  const mine = lb && lb.rows.find((r) => r.id === me.id);
  const mini = lb
    ? `<div class="card mini-lb" style="margin-top:16px"><div class="row" style="justify-content:space-between;margin-bottom:6px"><b>Live leaderboard</b><span class="muted">${lb.revealedCount}/${s.participants.length} revealed</span></div>
      ${lb.rows.slice(0, 12).map((r) => `<div class="r ${r.id === me.id ? 'me' : ''}"><span class="n">${r.rank}</span>${avatar(r.id, 32)}<span class="grow">${esc(SS.name(r.id))}${r.lock === 'win' ? ' 🔒✓' : r.lock === 'loss' ? ' 🔒✗' : ''}</span><span>${r.points} pts</span></div>`).join('')}</div>`
    : '';
  // Catch up on earlier gifts: rate them and add late photos.
  const others = s.revealed.filter((x) => !(cur && cur.stage === 'revealed' && cur.recipient === x.recipient)).reverse();
  const unrated = others.filter((x) => x.giver !== me.id && !(me.ratings || {})[x.recipient]).length;
  const snapMore = others.length
    ? `<details class="card snap-more" style="margin-top:16px" ${snapMoreOpen ? 'open' : ''}><summary><b>🎁 Earlier gifts: rate &amp; add photos</b>${unrated ? ` <span class="chip">${unrated} to rate</span>` : ''}</summary>
      ${others.map((x) => `<div class="gift-row">
        <div class="row gr-top">${avatar(x.giver, 36)}<span class="gr-arrow">→</span>${avatar(x.recipient, 36)}<span class="grow gr-n">${esc(SS.name(x.giver))} → ${esc(x.recipient === me.id ? 'you' : SS.name(x.recipient))}</span>
          ${x.recipient === me.id ? '' : `<button class="btn small ghost" data-snap="${x.recipient}">📸</button>`}</div>
        ${x.giver === me.id ? '<div class="rate-v">Your gift. No rating your own! 😄</div>' : starPicker(x.recipient, (me.ratings || {})[x.recipient])}
      </div>`).join('')}</details>`
    : '';
  app.innerHTML = `<div class="screen" style="padding-bottom:110px">
    ${mine ? `<div class="row" style="justify-content:space-between;margin-bottom:12px;font-weight:800"><span>You: ${mine.points} pts · ${mine.correct} correct</span><span class="chip ok">#${mine.rank}</span></div>` : ''}
    ${live}${mini}${snapMore}
    ${reactionBar(s)}
  </div>`;
  app.querySelectorAll('[data-snap]').forEach((b) => (b.onclick = () => snapOpening(b.dataset.snap)));
  app.querySelectorAll('[data-final]').forEach((b) =>
    (b.onclick = () => {
      const r = s.current.recipient;
      const cur = (me.finals || {})[r];
      act('player:final', { recipientId: r, giverId: cur === b.dataset.final ? null : b.dataset.final });
      if (navigator.vibrate) navigator.vibrate(12);
    })
  );
  app.querySelectorAll('[data-rate]').forEach((b) =>
    (b.onclick = () => {
      const n = Number(b.dataset.rate);
      const cur = (me.ratings || {})[b.dataset.r];
      act('player:rate', { recipientId: b.dataset.r, stars: cur === n ? 0 : n });
      if (navigator.vibrate) navigator.vibrate(10);
    })
  );
  const sm = app.querySelector('.snap-more');
  if (sm) sm.ontoggle = () => (snapMoreOpen = sm.open);
  app.querySelectorAll('.react').forEach((b) =>
    (b.onclick = () => {
      SS.socket.emit('player:react', { e: b.dataset.e });
      b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
      if (navigator.vibrate) navigator.vibrate(15);
    })
  );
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
    cards.push({ t: T[2], html: `<div class="kick">Your detective score</div><div class="display giant">${P.points}</div><div class="text">points. ${P.correct} of ${P.eligible} guesses right${P.lock && P.lock.result !== 'pending' ? `, ${P.lock.result === 'win' ? 'plus your lock bonus' : 'minus your busted lock'}` : ''}${P.finalRight || P.finalWrong ? `, and ${P.finalRight - P.finalWrong >= 0 ? '+' : '−'}${Math.abs(P.finalRight - P.finalWrong)} from final answers` : ''}.</div>` });
    if (P.finalRight || P.finalWrong) {
      const net = P.finalRight - P.finalWrong;
      cards.push({ t: net > 0 ? T[1] : T[7], html: `<div class="kick">🗳️ Your final answers</div><div class="display giant">${net >= 0 ? '+' : '−'}${Math.abs(net)}</div><div class="text">${P.finalRight} right, ${P.finalWrong} wrong after watching the gifts get opened. ${net > 0 ? 'Cool under pressure. 😎' : net < 0 ? 'Second-guessing yourself was a choice. 😅' : 'Perfectly balanced.'}</div>` });
    }
    const tied = s.wrapped.board.filter((r) => r.rank === P.rank).length > 1;
    const flavour = P.rank === 1 ? 'Top of the class. 🏆' : P.rank <= 3 ? `Podium finish. ${P.rank === 2 ? '🥈' : '🥉'}` : P.rank > P.players / 2 ? "Santa's secrets were safe with you." : 'Solidly suspicious.';
    cards.push({ t: T[3], html: `<div class="kick">Your rank</div><div class="display giant">#${P.rank}</div><div class="text">of ${P.players} players${tied ? ' (tied)' : ''}. ${flavour}</div>` });
    if (P.nemesis) {
      const n = P.nemesis;
      const txt = n.tied ? `You finished level on points. Settle it next year.` : n.ahead ? `beat you by ${n.gap} point${n.gap === 1 ? '' : 's'}. So close.` : `was right behind you, just ${n.gap} point${n.gap === 1 ? '' : 's'} off.`;
      cards.push({ t: T[7], html: `<div class="kick">😤 Your nemesis</div>${avatar(n.id, 150, 'pop')}<div class="display">${esc(SS.name(n.id))}</div><div class="text">${n.tied ? '' : esc(SS.name(n.id)) + ' '}${txt}</div>` });
    }
    if (P.twin) {
      cards.push({ t: T[1], html: `<div class="kick">👯 Your detective twin</div>${avatar(P.twin.id, 150, 'pop')}<div class="display">${esc(SS.name(P.twin.id))}</div><div class="text">You made ${P.twin.same} of the same guesses (out of ${P.twin.of}). Great minds… or copycats?</div>` });
    }
    if (P.lock && P.lock.result !== 'pending') {
      const win = P.lock.result === 'win';
      cards.push({ t: win ? T[1] : T[7], html: `<div class="kick">🔒 Your lock of the night</div><div class="text">You bet it all that ${P.lock.recipient === me.id ? 'your' : esc(SS.name(P.lock.recipient)) + "'s"} Santa was…</div>${P.lock.guess ? avatar(P.lock.guess, 150, 'pop') : ''}<div class="display">${P.lock.guess ? esc(SS.name(P.lock.guess)) : '?'}</div><div class="display" style="font-size:2.6rem">${win ? 'NAILED IT. +2' : 'Nope. −1 💥'}</div>` });
    }
    if (P.personality) {
      cards.push({ t: T[6], html: `<div class="kick">Your detective personality</div><div class="persona-emoji pop">${P.personality.emoji}</div><div class="display">${esc(P.personality.name)}</div><div class="text">${esc(P.personality.line)}</div>` });
    }
  } else {
    cards.push({ t: T[2], html: `<div class="kick">This year</div><div class="display">You sat out the guessing.</div><div class="text">No score, no pressure. Next year, detective.</div>` });
  }
  if (P.mySanta) {
    cards.push({ t: T[1], html: `<div class="kick">Your Secret Santa was…</div>${avatar(P.mySanta, 180, 'pop')}<div class="display">${esc(SS.name(P.mySanta))}</div><div class="text">${P.submitted ? (P.guessedMySanta ? 'And you knew it. ✓' : 'You did not see that coming. ✗') : ''} ${P.mySantaCaughtBy} of ${P.mySantaOf} others figured it out.</div>` });
  }
  if (P.myGiftRating) {
    const g = P.myGiftRating;
    const top = g.rank === 1 ? 'The best-rated gift of the night! 🏆' : g.rank <= 3 ? 'A podium gift. 🥉' : g.avg >= 7 ? 'The room loved it.' : 'It is the thought that counts. 💝';
    cards.push({ t: T[3], html: `<div class="kick">⭐ Your gift to ${esc(SS.name(g.recipient))}</div><div class="display giant">${g.avg.toFixed(1)}</div><div class="text">out of 10 from ${g.count} rating${g.count === 1 ? '' : 's'}. #${g.rank} of ${g.of} gifts. ${top}</div>` });
  }
  if (P.receivedRating) {
    const g = P.receivedRating;
    cards.push({ t: T[6], html: `<div class="kick">🎁 The gift you got</div>${avatar(g.giver, 120, 'pop')}<div class="text">The room rated ${esc(SS.name(g.giver))}'s gift to you</div><div class="display giant">${g.avg.toFixed(1)}<span style="font-size:.4em">/10</span></div>` });
  }
  const myPhoto = (s.openings || []).find((o) => o.recipient === me.id);
  if (myPhoto) {
    cards.push({ t: T[7], html: `<div class="kick">📸 Caught on camera</div><img class="story-photo pop" src="${esc(myPhoto.url)}" alt="You opening your gift"><div class="text">You, opening ${P.mySanta ? esc(SS.name(P.mySanta)) + "'s" : 'your'} gift.</div>` });
  }
  const sq = P.suspectedBy === 0 ? 'Nobody suspected you once. Suspiciously innocent.' : P.suspectedBy >= 4 ? 'People clearly think you are up to something.' : 'Under mild suspicion.';
  // Who suspected you: everyone who guessed you were a Santa, and for whose gift.
  if (P.suspects && P.suspects.length) {
    // Right guesses first, so the ones who caught you are always on screen.
    const sb = [...P.suspects].sort((a, b) => b.right - a.right).slice(0, 6);
    const caught = P.suspects.filter((x) => x.right).length;
    cards.push({ t: T[4], html: `<div class="kick">🙈 Who suspected you</div><div class="display">${P.suspects.length === 1 ? '1 person' : P.suspects.length + ' people'} thought you were a Santa</div>
      <div class="sus-list">${sb.map((x) => `<div class="sus-row">${avatar(x.id, 40)}<span>${esc(SS.name(x.id))} said you gave <b>${esc(x.recipient === me.id ? 'yourself' : SS.name(x.recipient))}</b>'s gift ${x.right ? '✅' : '❌'}</span></div>`).join('')}${P.suspects.length > sb.length ? `<div class="sus-more">+${P.suspects.length - sb.length} more</div>` : ''}</div>
      <div class="text">${caught ? `${caught} of them caught you red-handed.` : 'And every one of them was wrong. 😇'}</div>` });
  }
  if (!(P.suspects && P.suspects.length)) cards.push({ t: T[4], html: `<div class="kick">You were suspected</div><div class="display giant">${P.suspectedBy}×</div><div class="text">${sq}</div>` });
  if (P.superlativesWon.length) {
    cards.push({ t: T[3], html: `<div class="kick">🏆 The group has spoken</div><div class="text">You were voted</div>${P.superlativesWon.map((t) => `<div class="display" style="font-size:2.4rem">${esc(t)}</div>`).join('')}` });
  }
  if (P.submitted) {
    const rows = P.guesses
      .map((g) => `<div class="sc-row">${avatar(g.recipient, 30)}<span class="nm">${esc(g.recipient === me.id ? 'You' : SS.name(g.recipient))}${g.locked ? ' 🔒' : ''}</span>${g.guess ? avatar(g.guess, 30) : '<span style="width:30px"></span>'}<span class="mark">${g.own ? '🎁' : g.correct ? '✅' : '❌'}</span></div>`)
      .join('');
    cards.push({
      t: T[5],
      stay: true,
      html: `<div class="row">${avatar(me.id, 64)}<div><div class="kick">Scorecard</div><div class="display" style="font-size:2.2rem">${esc(name)}</div></div></div>
        <div class="display" style="font-size:2.8rem">${P.points} pts · #${P.rank}</div>
        ${P.personality ? `<div class="text" style="font-size:1rem">${P.personality.emoji} ${esc(P.personality.name)}</div>` : ''}
        <div class="scorecard">${rows}</div>
        <button class="btn gold big save-img" id="save-img">📸 Save as image</button>`,
    });
  }
  return cards;
}

function renderStory(s, me) {
  const cards = storyCards(s, me);
  if (storyIdx >= cards.length) storyIdx = cards.length - 1;
  const c = cards[storyIdx];
  app.innerHTML = `<div class="story" style="background:${c.t.bg};color:${c.t.fg}">
    ${shapes(storyIdx + 11, c.t.sh.filter((x) => x.toLowerCase() !== c.t.fg.toLowerCase()), c.stay ? 0 : 4)}
    <div class="bars">${cards.map((_, i) => `<span class="${i < storyIdx ? 'done' : i === storyIdx ? 'now' : ''}"></span>`).join('')}</div>
    <div class="card-body rise ${c.stay ? 'stay' : ''}">${c.html}</div>
    <div class="tapzones"><div id="tz-prev"></div><div id="tz-next"></div></div>
    <div class="hint">${storyIdx < cards.length - 1 ? 'tap to continue' : 'tap left to go back'}</div>
  </div>`;
  const go = (d) => { stopStory(); storyIdx = Math.max(0, Math.min(cards.length - 1, storyIdx + d)); renderStory(SS.state, SS.state.me); };
  document.getElementById('tz-prev').onclick = () => go(-1);
  document.getElementById('tz-next').onclick = () => go(1);
  const save = document.getElementById('save-img');
  if (save) save.onclick = async (e) => {
    e.stopPropagation();
    save.disabled = true;
    save.textContent = 'Making your image…';
    try { await saveScorecard(SS.state, SS.state.me); } catch (err) { toast("Couldn't make the image. Take a screenshot instead!", true); }
    save.disabled = false;
    save.textContent = '📸 Save as image';
  };
  stopStory();
  if (storyIdx < cards.length - 1) storyTimer = setTimeout(() => go(1), 6000);
}

// ---------- 7. scorecard image (1080x1920, story-sized) ----------
const loadImg = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });

async function drawAvatar(ctx, id, x, y, size) {
  const p = SS.person(id);
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  const img = p && p.photo ? await loadImg(p.photo) : null;
  if (img) {
    const side = Math.min(img.width, img.height);
    ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, x, y, size, size);
  } else {
    const col = avatarColor(p ? p.name : '?');
    ctx.fillStyle = col;
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = ['#6b2bff', '#ff2e4d'].includes(col) ? '#fff' : '#14072b';
    ctx.font = `900 ${size * 0.45}px "Segoe UI Black","Arial Black",system-ui,sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((p ? p.name : '?').charAt(0).toUpperCase(), x + size / 2, y + size / 2 + size * 0.03);
  }
  ctx.restore();
}

async function saveScorecard(s, me) {
  const P = me.personal;
  const W = 1080, H = 1920;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const font = (w, px) => `${w} ${px}px "Segoe UI Black","Arial Black",system-ui,sans-serif`;
  x.fillStyle = '#14072b'; x.fillRect(0, 0, W, H);
  const blob = (cx, cy, r, col) => { x.fillStyle = col; x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill(); };
  blob(1010, 120, 230, '#ff2e4d'); blob(40, 1830, 260, '#6b2bff'); blob(1040, 1760, 130, '#3dffc5');
  x.textBaseline = 'alphabetic';
  x.textAlign = 'left';
  x.fillStyle = '#fff4e3'; x.font = font(900, 34); x.fillText('SECRET SANTA WRAPPED', 80, 120);
  x.fillStyle = 'rgba(255,244,227,.6)'; x.font = font(700, 30); x.fillText(s.eventName, 80, 165);
  await drawAvatar(x, me.id, 80, 210, 200);
  x.fillStyle = '#fff4e3'; x.font = font(900, 92); x.fillText(SS.name(me.id), 310, 320);
  if (P.personality) { x.fillStyle = '#ffcc33'; x.font = font(800, 40); x.fillText(`${P.personality.emoji} ${P.personality.name}`, 312, 385); }
  x.fillStyle = '#fff4e3'; x.font = font(900, 150); x.fillText(`${P.points} pts`, 80, 580);
  x.fillStyle = '#3dffc5'; x.font = font(900, 64); x.fillText(`#${P.rank} of ${P.players}`, 80, 660);
  x.fillStyle = 'rgba(255,244,227,.7)'; x.font = font(700, 34); x.fillText(`${P.correct}/${P.eligible} correct${P.lock && P.lock.result !== 'pending' ? (P.lock.result === 'win' ? ' · 🔒 lock hit' : ' · 🔒 lock busted') : ''}`, 80, 715);
  let y = 780;
  const rowH = Math.min(86, (1780 - y) / Math.max(1, P.guesses.length));
  const av = rowH * 0.74;
  for (const g of P.guesses) {
    x.fillStyle = 'rgba(255,255,255,0.06)';
    x.beginPath(); x.roundRect ? x.roundRect(70, y, 940, rowH - 10, 24) : x.rect(70, y, 940, rowH - 10); x.fill();
    await drawAvatar(x, g.recipient, 90, y + (rowH - 10 - av) / 2, av);
    x.fillStyle = '#fff4e3'; x.font = font(800, av * 0.48); x.textBaseline = 'middle';
    x.fillText(`${g.recipient === me.id ? 'You' : SS.name(g.recipient)}${g.locked ? ' 🔒' : ''}`, 110 + av, y + (rowH - 10) / 2);
    x.fillStyle = 'rgba(255,244,227,.5)'; x.fillText('→', 600, y + (rowH - 10) / 2);
    if (g.guess) await drawAvatar(x, g.guess, 680, y + (rowH - 10 - av) / 2, av);
    x.fillStyle = '#fff4e3'; x.font = font(700, av * 0.6); x.fillText(g.own ? '🎁' : g.correct ? '✅' : '❌', 900, y + (rowH - 10) / 2);
    x.textBaseline = 'alphabetic';
    y += rowH;
  }
  x.fillStyle = 'rgba(255,244,227,.55)'; x.font = font(700, 28); x.fillText('🎁 = my own gift (doesn’t count)   🔒 = lock of the night', 80, 1860);

  const blobOut = await new Promise((res) => c.toBlob(res, 'image/png'));
  const file = new File([blobOut], `secret-santa-wrapped-${SS.name(me.id).toLowerCase()}.png`, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'My Secret Santa Wrapped' }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Saved! Check your downloads 📸');
}
