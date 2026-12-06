// Host phone: manage people & photos, lock, run the reveal, drive the Wrapped finale.
// The host view never contains anyone's predictions or the unrevealed draw.
/* global SS, avatar, esc, act, toast, Wrapped, plural */
'use strict';

const app = document.getElementById('app');
let pin = localStorage.getItem('ss-host-pin') || '';
let authed = false;
let needGiver = false; // answer key doesn't know the current recipient's Santa
let correcting = null; // recipient id being corrected
let photoFor = null;

function login(p) {
  SS.socket.emit('hello', { role: 'host', pin: p }, (res) => {
    if (res && res.ok) {
      authed = true;
      pin = p;
      localStorage.setItem('ss-host-pin', p);
    } else {
      authed = false;
      if (p) toast(res && /Too many/.test(res.error) ? res.error : 'Wrong PIN. It is printed in the server window.', true);
      renderLogin();
    }
  });
}
SS.socket.on('connect', () => login(pin));
SS.onState(SS.notWhileTyping(app, (s) => { if (authed && s && s.host) render(s); }));

function renderLogin() {
  app.innerHTML = `<div class="wrap-host login">
    <div class="display" style="font-size:2.4rem">Host controls</div>
    <p class="muted">Enter the host PIN shown in the server window.</p>
    <input id="pin" type="text" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="64" value="">
    <button class="btn gold big" id="go" style="max-width:240px">Unlock</button>
  </div>`;
  const go = () => login(document.getElementById('pin').value.trim());
  document.getElementById('go').onclick = go;
  document.getElementById('pin').onkeydown = (e) => e.key === 'Enter' && go();
}

// Keep typed text and focus across re-renders.
function preserve(fn) {
  const vals = {};
  app.querySelectorAll('[data-keep]').forEach((i) => (vals[i.dataset.keep] = i.value));
  const focused = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.keep;
  const y = scrollY;
  fn();
  app.querySelectorAll('[data-keep]').forEach((i) => { if (vals[i.dataset.keep] !== undefined) i.value = vals[i.dataset.keep]; });
  if (focused) { const el = app.querySelector(`[data-keep="${focused}"]`); if (el) el.focus(); }
  scrollTo(0, y);
}

const PHASES = [['lobby', 'Predict'], ['locked', 'Locked'], ['reveal', 'Reveal'], ['finale', 'Wrapped']];

function render(s) {
  preserve(() => {
    const idx = PHASES.findIndex(([k]) => k === s.phase);
    let body = '';
    if (s.phase === 'lobby') body = lobby(s);
    else if (s.phase === 'locked') body = locked(s);
    else if (s.phase === 'reveal') body = reveal(s);
    else body = finale(s);
    app.innerHTML = `<div class="wrap-host">
      <div class="topbar"><span class="tag">HOST</span><h1>${esc(s.eventName)}</h1><a class="btn small ghost" href="/tv" target="_blank">TV ↗</a></div>
      <div class="phase">${PHASES.map(([k, l], i) => `<span class="${i === idx ? 'on' : i < idx ? 'done' : ''}">${i < idx ? '✓ ' : ''}${l}</span>`).join('')}</div>
      ${body}
      ${footer(s)}
    </div>`;
    bind(s);
  });
}

// ---------- lobby ----------
function keyHealth(s) {
  const k = s.host.keyHealth;
  if (k.conflicts) return `<div class="errbox">⚠️ ${plural(k.conflicts, 'person has', 'people have')} been claimed as a recipient by two players. Someone tapped the wrong name in "Who did you draw?". Ask everyone to double-check theirs. (No names shown, so you stay unspoiled.)</div>`;
  if (k.known === k.total) return `<div class="okbox">✅ Answer key complete: all ${k.total} pairings are known. You'll just press Reveal.</div>`;
  return `<div class="warnbox">🔑 Answer key: ${k.known}/${k.total} pairings known (${plural(k.reported, "person", "people")} said who they drew). Any missing ones you'll enter live during the reveal.</div>`;
}

function lobby(s) {
  const people = s.participants
    .map((p) => `<div class="person">
      <div data-photo="${p.id}" title="Tap to set photo">${avatar(p, 56)}</div>
      <div class="meta"><b>${esc(p.name)}${p.isHost ? ' <span class="chip">host</span>' : ''}</b>
        <div class="chips">
          <span class="chip ${p.joined ? 'ok' : ''}">${p.joined ? 'joined' : 'not joined'}</span>
          ${p.joined ? `<span class="chip ${p.reported ? 'ok' : 'warn'}">${p.reported ? 'drew ✓' : 'draw ?'}</span>` : ''}
          ${p.joined ? `<span class="chip ${p.submitted ? 'ok' : ''}">${p.submitted ? 'submitted' : 'guessing…'}</span>` : ''}
        </div></div>
      <select data-menu="${p.id}">
        <option value="">⋯</option>
        <option value="photo">Set photo</option>
        ${p.photo ? '<option value="nophoto">Remove photo</option>' : ''}
        <option value="rename">Rename</option>
        <option value="host">${p.isHost ? 'Unmark as host' : 'Mark as host (me)'}</option>
        ${p.joined ? '<option value="release">Release phone login</option>' : ''}
        <option value="remove">Remove from game</option>
      </select>
    </div>`)
    .join('');
  const c = s.counts;
  return `
    <div class="stats">
      <div class="stat"><b>${c.joined}/${c.total}</b><span>joined</span></div>
      <div class="stat"><b>${s.participants.filter((p) => p.reported).length}</b><span>said who they drew</span></div>
      <div class="stat"><b>${c.submitted}</b><span>submitted</span></div>
    </div>
    <div style="margin-top:12px">${keyHealth(s)}</div>
    <div class="sec">Anonymous clues on the TV · ${s.hints.length}</div>
    ${s.hints.length
      ? s.hints.map((h) => `<div class="person"><div>${avatar(h.recipient, 36)}</div><div class="meta"><b>${esc(SS.name(h.recipient))}'s Santa says:</b><span class="muted">“${esc(h.text)}”</span></div><button class="btn small danger" data-hint="${h.id}">Remove</button></div>`).join('')
      : '<p class="muted" style="font-size:.85rem">Players post one clue about themselves after saying who they drew. Remove anything that gives too much away.</p>'}
    <div class="sec">Superlatives (one per line, max 6)</div>
    <textarea data-keep="sups" id="sups" rows="4" class="ta">${esc(s.superlatives.map((x) => x.text).join('\n'))}</textarea>
    <button class="btn small" id="save-sups" style="margin-top:8px">Save superlatives</button>
    <div class="sec">Join link (also on the TV)</div>
    <div class="card" style="word-break:break-all;font-weight:700">${esc(s.joinUrl)}</div>
    <div class="sec">Players (${s.participants.length}) · tap a face to add a photo</div>
    ${people || '<div class="warnbox">👋 No players yet. Add everyone below, including yourself if you\'re playing. Separate names with commas to add several at once.</div>'}
    <div class="row" style="margin-top:10px"><input type="text" data-keep="newname" id="newname" placeholder="Add people, e.g. Alex, Sam, Priya"><button class="btn small" id="add">Add</button></div>
    <div class="sec">Event name</div>
    <div class="row"><input type="text" data-keep="evname" id="evname" placeholder="${esc(s.eventName)}"><button class="btn small" id="rename-ev">Save</button></div>
    <div class="sec">When everyone's in</div>
    <button class="btn red big" id="lock">🔒 Lock predictions (${c.submitted} submitted)</button>
    <p class="muted" style="font-size:.85rem">After locking, only submitted predictions count and nobody can edit.</p>`;
}

// ---------- locked ----------
function locked(s) {
  return `
    <div class="stats"><div class="stat"><b>${s.counts.submitted}</b><span>players competing</span></div><div class="stat"><b>${s.host.keyHealth.known}/${s.host.keyHealth.total}</b><span>pairs in key</span></div><div class="stat"><b>${s.counts.total - s.counts.submitted}</b><span>spectating</span></div></div>
    <div style="margin-top:12px">${keyHealth(s)}</div>
    <div class="sec">Next</div>
    <button class="btn mint big" id="start-reveal">🎁 Start the reveal</button>
    <button class="btn ghost big" id="unlock" style="margin-top:10px">Oops, reopen predictions</button>`;
}

// ---------- reveal ----------
function reveal(s) {
  const cur = s.current;
  let now = '';
  if (!cur) {
    now = `<div class="now"><div class="display">Pick who's next 👇</div><p class="muted">The TV will ask "Who is ___'s Santa?" and show how the group voted.</p></div>`;
  } else if (cur.stage === 'question' || cur.stage === 'closed') {
    const unknown = s.host.currentGiverKnown === false || needGiver;
    const open = cur.stage === 'question';
    const revealUi = unknown
      ? `<div class="warnbox" style="text-align:left">The answer key doesn't know this one. When the gift is opened, tap the real Santa:</div>
         <div class="grid4" style="margin-top:12px">${s.participants.filter((p) => p.id !== cur.recipient && !s.revealed.some((r) => r.giver === p.id)).map((p) => `<button class="tile" data-giver="${p.id}">${avatar(p, 48)}${esc(p.name)}</button>`).join('')}</div>`
      : `<button class="btn ${open ? 'ghost' : 'gold'} big" id="reveal-btn" style="margin-top:10px">${open ? 'Skip the vote and reveal' : '🥁 Reveal!'}</button>`;
    now = `<div class="now">${avatar(cur.recipient, 84)}<div class="display">Who is ${esc(SS.name(cur.recipient))}'s Santa?</div>
      ${open
        ? `<p style="font-weight:800">🎁 ${esc(SS.name(cur.recipient))} opens the gift now. Everyone casts a final answer on their phone (+1 right, −1 wrong).</p>
           <div class="stats"><div class="stat"><b>${cur.finalCast}/${cur.finalEligible}</b><span>final answers in</span></div></div>
           <button class="btn mint big" id="close-votes" style="margin-top:12px">🗳️ Close voting & show on TV</button>`
        : `<p style="font-weight:800">🗳️ Voting closed: ${cur.finalCast} final answers are on the TV.</p>
           <button class="btn ghost small" id="reopen-votes">Reopen voting</button>`}
      ${open && unknown ? '' : revealUi}
    </div>`;
  } else {
    now = `<div class="now"><div class="row" style="justify-content:center">${avatar(cur.giver, 72)}<div class="display">→</div>${avatar(cur.recipient, 72)}</div>
      <div class="display">${esc(SS.name(cur.giver))} → ${esc(SS.name(cur.recipient))}</div>
      <p class="muted">${cur.correctCount} of ${cur.eligibleVoters} guessed it${cur.finalCast ? ` · final answers: ${cur.finalCorrect} of ${cur.finalCast} right` : ''}.</p>
      <button class="btn ghost big" data-snap="${cur.recipient}">📸 Snap ${esc(SS.name(cur.recipient))} opening it</button></div>`;
  }
  const unrevealed = s.host.unrevealed;
  const tiles = s.participants
    .map((p) => `<button class="tile ${cur && cur.recipient === p.id ? 'on' : ''}" data-next="${p.id}" ${unrevealed.includes(p.id) ? '' : 'disabled'}>${avatar(p, 48)}${esc(p.name)}</button>`)
    .join('');
  const revealedList = s.revealed
    .map((r) => `<div class="person">${avatar(r.giver, 40)}<div class="meta"><b>${esc(SS.name(r.giver))} → ${esc(SS.name(r.recipient))}</b>${ratingNote(s, r.recipient)}</div><button class="btn small ghost" data-correct="${r.recipient}">Correct</button></div>
      ${correcting === r.recipient ? `<div class="card" style="margin-bottom:10px"><b>Who actually gifted ${esc(SS.name(r.recipient))}?</b><div class="grid4" style="margin-top:10px">${s.participants.filter((p) => p.id !== r.recipient).map((p) => `<button class="tile" data-fix="${p.id}">${avatar(p, 40)}${esc(p.name)}</button>`).join('')}</div><button class="btn ghost small" id="cancel-fix" style="margin-top:10px">Cancel</button> <button class="btn danger small" data-unreveal="${r.recipient}">Un-reveal</button></div>` : ''}`)
    .join('');
  const all = unrevealed.length === 0;
  return `
    ${now}
    <div class="sec">Up next · ${unrevealed.length} left</div>
    ${unrevealed.length ? `<button class="btn violet big" id="random" style="margin-bottom:10px">🎲 Random next person</button>` : ''}
    <div class="grid4">${tiles}</div>
    <div class="sec">TV shows</div>
    <div class="row"><button class="btn grow ${s.tvMode === 'auto' ? 'gold' : 'ghost'}" data-tv="auto">Reveal</button><button class="btn grow ${s.tvMode === 'leaderboard' ? 'gold' : 'ghost'}" data-tv="leaderboard">Leaderboard</button><button class="btn grow ${s.tvMode === 'ratings' ? 'gold' : 'ghost'}" data-tv="ratings">⭐ Gifts</button></div>
    <div class="sec">Grand finale</div>
    <button class="btn ${all ? 'mint' : 'ghost'} big" id="finale">✨ Start Secret Santa Wrapped${all ? '' : ` (${unrevealed.length} unrevealed)`}</button>
    ${revealedList ? `<div class="sec">Revealed (tap Correct if the real gift says otherwise)</div>${revealedList}` : ''}
    ${photoWall(s)}`;
}

function ratingNote(s, recipient) {
  const g = (s.ratings || []).find((x) => x.recipient === recipient);
  return `<span class="muted">${g ? `⭐ ${g.avg.toFixed(1)}/10 · ${g.count} rating${g.count === 1 ? '' : 's'}` : 'No ratings yet'}</span>`;
}

// Gift-opening photos everyone has sent; the host can take any down.
function photoWall(s) {
  const list = s.openings || [];
  return `<div class="sec">📸 Gift photos · ${list.length}</div>
    ${list.length
      ? `<div class="photo-wall">${list.map((o) => `<div class="pw"><img src="${esc(o.url)}" alt=""><div class="pw-n">${esc(SS.name(o.recipient))}${o.by ? ` · by ${esc(SS.name(o.by))}` : ''}</div><button class="btn danger small" data-unsnap="${o.id}">Remove</button></div>`).join('')}</div>`
      : '<p class="muted">After each reveal, anyone can snap the gift being opened from their phone. Photos pop up on the TV and end up in the finale collage.</p>'}`;
}

// ---------- finale ----------
function finale(s) {
  const slides = Wrapped.buildSlides(s);
  const i = Math.min(s.finaleSlide, slides.length - 1);
  return `
    <div class="now"><div class="muted" style="font-weight:800">Slide ${i + 1} of ${slides.length}</div><div class="display">${esc(slides[i] ? slides[i].title : '')}</div>
      <div class="row"><button class="btn ghost big grow" id="prev" ${i <= 0 ? 'disabled' : ''}>◀ Back</button><button class="btn gold big grow" id="next" ${i >= slides.length - 1 ? 'disabled' : ''}>Next ▶</button></div></div>
    <div class="sec">Jump to</div>
    <div class="slides-list">${slides.map((sl, k) => `<button class="${k === i ? 'on' : ''}" data-slide="${k}"><b>${k + 1}</b>${esc(sl.title)}</button>`).join('')}</div>
    <div class="sec">Options</div>
    <label class="row card" style="cursor:pointer"><input type="checkbox" id="elf" ${s.settings.showElf ? 'checked' : ''} style="width:22px;height:22px"><span class="grow">Show the (good-natured) Delusional Elf award</span></label>
    <button class="btn ghost big" id="back-reveal" style="margin-top:10px">◀ Back to reveal</button>
    ${exportCard(s)}
    ${photoWall(s)}`;
}

// The server saves every photo + rendered Wrapped slide into one folder when the finale starts.
function exportCard(s) {
  const e = s.host.export || {};
  let msg;
  if (e.running) msg = `<div class="warnbox">💾 Saving… ${esc(e.note || '')}</div>`;
  else if (e.error) msg = `<div class="errbox">Saving failed: ${esc(e.error)}</div>`;
  else if (e.at) msg = `<div class="okbox">✅ Saved ${e.files} files at ${new Date(e.at).toLocaleTimeString()}${e.note ? `<br>${esc(e.note)}` : ''}</div>`;
  else msg = '<div class="warnbox">💾 Everything gets saved automatically a few seconds after the finale starts.</div>';
  return `
    <div class="sec">Saved to the laptop</div>
    ${msg}
    ${e.dir ? `<div class="card" style="word-break:break-all;font-size:.85rem;margin-top:8px">📁 ${esc(e.dir)}</div>` : ''}
    <p class="muted" style="font-size:.85rem">Gift photos, profile pics, every Wrapped slide, each person's phone story and scorecard, and a results CSV.</p>
    <button class="btn ghost big" id="export" ${e.running ? 'disabled' : ''}>💾 Save everything again</button>`;
}

function footer(s) {
  return `
    <div class="sec" style="margin-top:34px">Backup & admin</div>
    ${s.phase === 'finale' ? `<a class="btn ghost big" href="/export.csv?pin=${encodeURIComponent(pin)}" download>⬇️ Export CSV (predictions, clues, results)</a>` : '<p class="muted" style="font-size:.85rem">CSV export unlocks in the Wrapped finale, so it can never spoil an unrevealed pairing for you.</p>'}
    <details><summary>Activity log</summary><div class="audit">${s.host.audit.map((a) => `<div>${new Date(a.t).toLocaleTimeString()} · ${esc(a.detail || a.action)}</div>`).join('') || 'Nothing yet.'}</div></details>
    <details><summary style="color:#ff8a9c">Danger zone</summary>
      <p class="muted">Reset wipes draws, predictions and reveals but keeps names & photos (a backup file is saved). Good for a test run before the party.</p>
      <button class="btn danger" id="reset">Reset game…</button>
      <p class="muted" style="margin-top:14px">New group removes everyone and starts an empty game. The old game and its photos are archived in <b>data/archive</b>, not deleted. The PIN stays the same.</p>
      <button class="btn danger" id="new-group">Start fresh with a new group…</button>
    </details>`;
}

// ---------- events ----------
function bind(s) {
  const $ = (id) => document.getElementById(id);
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };

  app.querySelectorAll('[data-photo]').forEach((el) => (el.onclick = () => pickPhoto(el.dataset.photo)));
  app.querySelectorAll('[data-menu]').forEach((sel) =>
    (sel.onchange = async () => {
      const id = sel.dataset.menu;
      const p = SS.person(id);
      const v = sel.value;
      sel.value = '';
      if (v === 'photo') pickPhoto(id);
      if (v === 'nophoto') act('host:photo', { id, dataUrl: null });
      if (v === 'host') act('host:participant:host', { id });
      if (v === 'rename') { const n = prompt('New name', p.name); if (n) act('host:participant:rename', { id, name: n }); }
      if (v === 'release' && confirm(`Log ${p.name} out so they can rejoin on another phone? Their answers are kept.`)) act('host:participant:release', { id });
      if (v === 'remove' && confirm(`Remove ${p.name} from the game entirely?`)) act('host:participant:remove', { id });
    })
  );
  const addPeople = async () => { const i = $('newname'); if (!i.value.trim()) return; const r = await act('host:participant:add', { name: i.value }); if (r.ok || /^Added/.test(r.error || '')) i.value = ''; };
  on('add', addPeople);
  if ($('newname')) $('newname').onkeydown = (e) => e.key === 'Enter' && addPeople();
  on('rename-ev', async () => { const i = $('evname'); const r = await act('host:event', { name: i.value }); if (r.ok) i.value = ''; });
  app.querySelectorAll('[data-hint]').forEach((b) => (b.onclick = () => { if (confirm('Remove this clue from the TV?')) act('host:hint:remove', { id: b.dataset.hint }); }));
  on('save-sups', async () => { const r = await act('host:superlatives', { lines: $('sups').value }); if (r.ok) toast('Superlatives saved'); });
  on('lock', () => {
    const notIn = s.participants.filter((p) => !p.submitted).map((p) => p.name);
    if (confirm(notIn.length ? `Lock now? Not submitted yet: ${notIn.join(', ')}. They'll spectate.` : 'Everyone submitted. Lock predictions?')) act('host:lock');
  });
  on('unlock', () => act('host:unlock'));
  on('start-reveal', () => act('host:startReveal'));
  on('random', () => { needGiver = false; act('host:next', { random: true }); });
  app.querySelectorAll('[data-next]').forEach((b) => (b.onclick = () => { needGiver = false; act('host:next', { recipientId: b.dataset.next }); }));
  on('close-votes', () => act('host:closeVotes'));
  on('reopen-votes', () => act('host:reopenVotes'));
  on('reveal-btn', async () => {
    const r = await act('host:reveal', {});
    if (r.error === 'NEED_GIVER') { needGiver = true; render(SS.state); }
  });
  app.querySelectorAll('[data-giver]').forEach((b) =>
    (b.onclick = async () => {
      if (!confirm(`${SS.name(b.dataset.giver)} is ${SS.name(s.current.recipient)}'s Santa? This reveals it on the TV.`)) return;
      const r = await act('host:reveal', { giverId: b.dataset.giver });
      if (r.ok) needGiver = false;
    })
  );
  app.querySelectorAll('[data-tv]').forEach((b) => (b.onclick = () => act('host:tv', { mode: b.dataset.tv })));
  on('finale', () => {
    if (s.host.unrevealed.length && !confirm(`${s.host.unrevealed.length} people aren't revealed yet. Stats will only use revealed pairs. Continue?`)) return;
    act('host:finale');
  });
  app.querySelectorAll('[data-correct]').forEach((b) => (b.onclick = () => { correcting = correcting === b.dataset.correct ? null : b.dataset.correct; render(SS.state); }));
  app.querySelectorAll('[data-fix]').forEach((b) =>
    (b.onclick = async () => {
      const r = await act('host:correct', { recipientId: correcting, giverId: b.dataset.fix });
      if (r.ok) { toast('Corrected. Scores recalculated.'); correcting = null; render(SS.state); }
    })
  );
  app.querySelectorAll('[data-unreveal]').forEach((b) => (b.onclick = async () => { if (confirm('Hide this pairing again?')) { await act('host:unreveal', { recipientId: b.dataset.unreveal }); correcting = null; } }));
  on('cancel-fix', () => { correcting = null; render(SS.state); });
  on('prev', () => act('host:slide', { index: s.finaleSlide - 1 }));
  on('next', () => act('host:slide', { index: s.finaleSlide + 1 }));
  app.querySelectorAll('[data-slide]').forEach((b) => (b.onclick = () => act('host:slide', { index: Number(b.dataset.slide) })));
  const elf = $('elf');
  if (elf) elf.onchange = () => act('host:setting', { showElf: elf.checked });
  on('back-reveal', () => act('host:backToReveal'));
  app.querySelectorAll('[data-snap]').forEach((b) => (b.onclick = () => snapOpening(b.dataset.snap)));
  app.querySelectorAll('[data-unsnap]').forEach((b) => (b.onclick = () => { if (confirm('Take this photo off the TV and the finale?')) act('host:opening:remove', { id: b.dataset.unsnap }); }));
  on('reset', () => { const t = prompt('Type RESET to wipe the game (names & photos are kept):'); if (t) act('host:reset', { confirm: t }); });
  on('new-group', () => { const t = prompt('Type RESET to remove everyone and start an empty game (the old one is archived):'); if (t) act('host:reset', { confirm: t, newGroup: true }); });
  on('export', () => act('host:export'));
}

// ---------- photos: center-crop to a 512px square JPEG in the browser ----------
const photoInput = document.getElementById('photo-input');
function pickPhoto(id) { photoFor = id; photoInput.value = ''; photoInput.click(); }
photoInput.onchange = () => {
  const f = photoInput.files[0];
  if (!f || !photoFor) return;
  const img = new Image();
  img.onload = async () => {
    const S = 512;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const side = Math.min(img.width, img.height);
    c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 3, side, side, 0, 0, S, S);
    const r = await act('host:photo', { id: photoFor, dataUrl: c.toDataURL('image/jpeg', 0.86) });
    if (r.ok) toast(`Photo saved for ${SS.name(photoFor)} 📸`);
    URL.revokeObjectURL(img.src);
  };
  img.onerror = () => toast("Couldn't read that image. Try a JPG or PNG.", true);
  img.src = URL.createObjectURL(f);
};

if (!pin) renderLogin();
