// Shared helpers for every screen: socket, avatars, toasts, snow, confetti, optional sound.
/* global io */
'use strict';

const SS = (window.SS = {
  socket: io({ transports: ['websocket', 'polling'] }),
  state: null,
  listeners: [],
  onState(fn) { this.listeners.push(fn); if (this.state) fn(this.state); },
  emit(event, payload) {
    return new Promise((resolve) => this.socket.emit(event, payload || {}, (res) => resolve(res || { ok: true })));
  },
  person(id) { return this.state && this.state.participants.find((p) => p.id === id); },
  name(id) { const p = SS.person(id); return p ? p.name : '?'; },
  reduceMotion: matchMedia('(prefers-reduced-motion: reduce)').matches || localStorage.getItem('ss-reduce') === '1',
});

SS.socket.on('state', (s) => {
  SS.state = s;
  for (const fn of SS.listeners) fn(s);
});

/**
 * Wrap a render function so it waits while someone is typing in a text box inside `root`.
 * Re-rendering replaces the box, which on phones closes the keyboard and drops letters still
 * being composed (autocorrect), so typing a clue became impossible while others were active.
 * The latest state is drawn ~0.3s after the box loses focus (after any button tap has run).
 */
SS.notWhileTyping = function (root, render) {
  let waiting = false;
  const typing = () => {
    const a = document.activeElement;
    if (!a || !root.contains(a)) return false;
    return a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && /^(text|search|email|tel|url|)$/i.test(a.type || ''));
  };
  root.addEventListener('focusout', () => setTimeout(() => {
    if (waiting && !typing()) { waiting = false; render(SS.state); }
  }, 300));
  return (s) => {
    if (typing()) { waiting = true; return; }
    waiting = false;
    render(s);
  };
};

// Connection pill
(function () {
  const pill = document.createElement('div');
  pill.id = 'conn';
  pill.textContent = 'Reconnecting…';
  pill.className = 'hidden';
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(pill));
  SS.socket.on('disconnect', () => pill.classList.remove('hidden'));
  SS.socket.on('connect', () => pill.classList.add('hidden'));
})();

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
window.esc = esc;

const AV_COLORS = ['#ff2e4d', '#ff7ac6', '#3dffc5', '#ffcc33', '#6b2bff', '#47c8ff', '#ff7a2e'];
function hashColor(str) {
  let h = 0;
  for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AV_COLORS[h % AV_COLORS.length];
}
window.avatarColor = hashColor;
/** Avatar HTML for a participant id (or object). size in px. */
window.avatar = function (idOrP, size, cls) {
  const p = typeof idOrP === 'string' ? SS.person(idOrP) : idOrP;
  const s = size || 48;
  if (!p) return `<div class="av ${cls || ''}" style="--s:${s}px">?</div>`;
  const inner = p.photo
    ? `<img src="${esc(p.photo)}" alt="${esc(p.name)}" loading="lazy">`
    : esc(p.name.trim().charAt(0).toUpperCase());
  const bg = p.photo ? '' : `background:${hashColor(p.name)};${['#6b2bff', '#ff2e4d'].includes(hashColor(p.name)) ? 'color:#fff;' : ''}`;
  return `<div class="av ${cls || ''}" style="--s:${s}px;${bg}" title="${esc(p.name)}">${inner}</div>`;
};

window.toast = function (msg, isErr) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg;
  t.className = 'show' + (isErr ? ' err' : '');
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.className = isErr ? 'err' : ''), 3200);
};

/** Emit and toast any error. Resolves to the server reply. */
window.act = async function (event, payload) {
  const res = await SS.emit(event, payload);
  if (!res.ok && res.error !== 'NEED_GIVER') toast(res.error, true);
  return res;
};

// ---------- decorative Wrapped shapes ----------
window.shapes = function (seed, colors, count) {
  let x = seed * 9301 + 49297;
  const rnd = () => ((x = (x * 9301 + 49297) % 233280) / 233280);
  const kinds = ['', 'ring', 'sq', 'star'];
  let html = '<div class="shapes" aria-hidden="true">';
  for (let i = 0; i < (count || 5); i++) {
    const size = 12 + rnd() * 34;
    const kind = kinds[Math.floor(rnd() * kinds.length)];
    const color = colors[i % colors.length];
    const style = [
      `width:${size}vmin`, `height:${size}vmin`,
      `left:${-10 + rnd() * 100}%`, `top:${-10 + rnd() * 100}%`,
      kind === 'ring' ? `color:${color};border-width:${2 + rnd() * 3}vmin` : `background:${color}`,
      `animation-delay:${-rnd() * 14}s`, `animation-duration:${10 + rnd() * 10}s`, `opacity:${0.85}`,
    ].join(';');
    html += `<div class="shape ${kind}" style="${style}"></div>`;
  }
  return html + '</div>';
};

// ---------- snow ----------
window.startSnow = function (parent) {
  if (SS.reduceMotion) return;
  const c = document.createElement('canvas');
  c.className = 'fx snow';
  (parent || document.body).prepend(c);
  const ctx = c.getContext('2d');
  let flakes = [];
  function size() {
    c.width = innerWidth * devicePixelRatio;
    c.height = innerHeight * devicePixelRatio;
    const n = Math.min(160, Math.floor(innerWidth / 10));
    flakes = Array.from({ length: n }, () => ({ x: Math.random() * c.width, y: Math.random() * c.height, r: (1 + Math.random() * 3) * devicePixelRatio, v: 0.3 + Math.random() * 1.1, w: Math.random() * 6 }));
  }
  size();
  addEventListener('resize', size);
  (function tick(t) {
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    for (const f of flakes) {
      f.y += f.v * devicePixelRatio;
      f.x += Math.sin(t / 1400 + f.w) * 0.4 * devicePixelRatio;
      if (f.y > c.height) { f.y = -5; f.x = Math.random() * c.width; }
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 7); ctx.fill();
    }
    if (!SS.reduceMotion) requestAnimationFrame(tick);
    else ctx.clearRect(0, 0, c.width, c.height);
  })(0);
};

// ---------- confetti ----------
window.confetti = function (amount) {
  if (SS.reduceMotion) return;
  const c = document.createElement('canvas');
  c.className = 'fx';
  document.body.appendChild(c);
  c.width = innerWidth * devicePixelRatio;
  c.height = innerHeight * devicePixelRatio;
  const ctx = c.getContext('2d');
  const cols = ['#ff2e4d', '#ff7ac6', '#3dffc5', '#ffcc33', '#6b2bff', '#47c8ff', '#fff4e3'];
  const W = c.width, H = c.height;
  const parts = Array.from({ length: amount || 220 }, (_, i) => {
    const fromLeft = i % 2 === 0;
    return {
      x: fromLeft ? 0 : W, y: H * 0.75,
      vx: (fromLeft ? 1 : -1) * (6 + Math.random() * 14) * devicePixelRatio,
      vy: -(14 + Math.random() * 16) * devicePixelRatio,
      s: (6 + Math.random() * 8) * devicePixelRatio, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
      col: cols[i % cols.length],
    };
  });
  const start = performance.now();
  (function tick(t) {
    ctx.clearRect(0, 0, W, H);
    for (const p of parts) {
      p.vy += 0.45 * devicePixelRatio; p.vx *= 0.985; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.col;
      ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore();
    }
    if (t - start < 4200) requestAnimationFrame(tick); else c.remove();
  })(start);
};

// ---------- optional sound (synthesised, off by default) ----------
SS.sound = {
  on: localStorage.getItem('ss-sound') === '1',
  ctx: null,
  ensure() { if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)(); return this.ctx; },
  drumroll(seconds) {
    if (!this.on) return;
    const ctx = this.ensure();
    const len = seconds || 2.2;
    const buf = ctx.createBuffer(1, ctx.sampleRate * 0.05, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (d.length / 5));
    const now = ctx.currentTime;
    for (let t = 0; t < len; t += 0.055 - (t / len) * 0.02) {
      const src = ctx.createBufferSource(); src.buffer = buf;
      const g = ctx.createGain(); g.gain.value = 0.25 + (t / len) * 0.5;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900;
      src.connect(f).connect(g).connect(ctx.destination); src.start(now + t);
    }
  },
  chime() {
    if (!this.on) return;
    const ctx = this.ensure();
    const now = ctx.currentTime;
    [784, 988, 1175, 1568].forEach((hz, i) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = 'triangle'; o.frequency.value = hz;
      g.gain.setValueAtTime(0.0001, now + i * 0.09);
      g.gain.exponentialRampToValueAtTime(0.25, now + i * 0.09 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.09 + 1.2);
      o.connect(g).connect(ctx.destination); o.start(now + i * 0.09); o.stop(now + i * 0.09 + 1.3);
    });
  },
};

window.pct = (x) => `${Math.round((x || 0) * 100)}%`;
window.plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
/** "A", "A & B", "A, B & C" */
window.namesList = (ids) => {
  const n = ids.map((i) => SS.name(i));
  return n.length <= 1 ? n.join('') : n.slice(0, -1).join(', ') + ' & ' + n[n.length - 1];
};

/** Shrink a photo file to a JPEG data URL whose longest side is at most `max` px (keeps uploads small on mobile data). */
window.shrinkPhoto = (file, max) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => reject(new Error("Couldn't read that image. Try a JPG or PNG."));
    img.src = URL.createObjectURL(file);
  });

/** Upload a gift-opening photo for a revealed recipient. Shared by player and host phones. */
let openingInput = null;
window.snapOpening = (recipientId) => {
  if (!openingInput) {
    openingInput = document.createElement('input');
    openingInput.type = 'file';
    openingInput.accept = 'image/*';
    openingInput.className = 'hidden';
    document.body.appendChild(openingInput); // lives outside #app so re-renders can't remove it mid-camera
  }
  openingInput.value = '';
  openingInput.onchange = async () => {
    const f = openingInput.files[0];
    if (!f) return;
    toast('Sending photo… 📸');
    try {
      const r = await act('photo:opening', { recipientId, dataUrl: await shrinkPhoto(f, 1280) });
      if (r.ok) toast(`Photo of ${SS.name(recipientId)}'s gift is on the TV! 🎉`);
    } catch (e) {
      toast(e.message, true);
    }
  };
  openingInput.click();
};

if (SS.reduceMotion) document.documentElement.classList.add('reduce-motion');
