// Builds the "Secret Santa Wrapped" finale slides from the server's wrapped stats.
// Used by the TV (renders them) and the host phone (titles for navigation).
/* global SS, avatar, esc, shapes, pct, plural, namesList */
'use strict';

const THEMES = [
  { bg: '#ff2e4d', fg: '#14072b', sh: ['#ffcc33', '#ff7ac6', '#14072b'] },
  { bg: '#3dffc5', fg: '#14072b', sh: ['#6b2bff', '#47c8ff', '#fff4e3'] },
  { bg: '#6b2bff', fg: '#fff4e3', sh: ['#ff7ac6', '#3dffc5', '#ffcc33'] },
  { bg: '#ffcc33', fg: '#14072b', sh: ['#ff2e4d', '#ff7a2e', '#fff4e3'] },
  { bg: '#ff7ac6', fg: '#14072b', sh: ['#6b2bff', '#ffcc33', '#fff4e3'] },
  { bg: '#14072b', fg: '#fff4e3', sh: ['#ff2e4d', '#3dffc5', '#6b2bff'] },
  { bg: '#47c8ff', fg: '#14072b', sh: ['#ff2e4d', '#fff4e3', '#6b2bff'] },
  { bg: '#ff7a2e', fg: '#14072b', sh: ['#ffcc33', '#6b2bff', '#ff2e4d'] },
];

function frame(i, inner, extraClass) {
  const t = THEMES[i % THEMES.length];
  return `<section class="slide ${extraClass || ''}" style="--bg:${t.bg};--fg:${t.fg};background:${t.bg};color:${t.fg}">
    ${shapes(i + 3, t.sh.filter((c) => c.toLowerCase() !== t.fg.toLowerCase()), extraClass === 'wide' ? 2 : 6)}
    <div class="slide-inner layer">${inner}</div>
  </section>`;
}

const kicker = (txt, d) => `<div class="kicker rise" style="--d:${d || 0}s">${txt}</div>`;
const big = (txt, d, cls) => `<div class="display huge rise ${cls || ''}" style="--d:${d || 0}s">${txt}</div>`;
const line = (txt, d, cls) => `<div class="line rise ${cls || ''}" style="--d:${d || 0}s">${txt}</div>`;
const faces = (ids, size, d) =>
  `<div class="faces">${ids.map((id, i) => `<div class="face pop" style="--d:${(d || 0) + i * 0.15}s">${avatar(id, size)}<div class="face-name">${esc(SS.name(id))}</div></div>`).join('')}</div>`;

// The extra awards (an older saved game may not have them).
const A = (w) => w.awards || {};

// One award inside a grid: title, faces (max 4, then "+n"), and a short line.
function awardCard(title, ids, sub, d, size) {
  const shown = ids.slice(0, 4);
  const more = ids.length - shown.length;
  return `<div class="award rise" style="--d:${d}s"><div class="aw-t">${title}</div>${faces(shown, ids.length > 2 ? 58 : size || 84, d + 0.2)}${more > 0 ? `<div class="aw-more">+${more} more</div>` : ''}<div class="aw-sub">${sub}</div></div>`;
}

function pairArt(giver, recipient, size, d) {
  return `<div class="pair pop" style="--d:${d || 0}s">
    <div class="face">${avatar(giver, size)}<div class="face-name">${esc(SS.name(giver))}</div></div>
    <div class="arrow display">→🎁→</div>
    <div class="face">${avatar(recipient, size)}<div class="face-name">${esc(SS.name(recipient))}</div></div>
  </div>`;
}

function heatmap(w) {
  const people = SS.state.participants.map((p) => p.id);
  let max = 1;
  for (const r of Object.keys(w.heat)) for (const c of Object.values(w.heat[r])) max = Math.max(max, c);
  const head = `<tr><th class="corner">gifted by →<br>↓ for</th>${people.map((g) => `<th>${avatar(g, 40)}</th>`).join('')}</tr>`;
  const rows = people
    .filter((r) => w.heat[r])
    .map((r, ri) => {
      const cells = people
        .map((g) => {
          const c = (w.heat[r] || {})[g] || 0;
          const actual = w.giverOf[r] === g;
          const a = c ? 0.15 + 0.85 * (c / max) : 0;
          return `<td class="${actual ? 'actual' : ''}" style="--a:${a}">${c || ''}</td>`;
        })
        .join('');
      return `<tr class="rise" style="--d:${0.3 + ri * 0.05}s"><th class="rowhead">${avatar(r, 36)}<span>${esc(SS.name(r))}</span></th>${cells}</tr>`;
    })
    .join('');
  return `<table class="heat">${head}${rows}</table>`;
}

function network(w) {
  const loops = w.loops || [];
  const W = 1600, H = 720, R = 46;
  const GAP = R * 2 + 90; // room for node circles + names between loops
  const sizes = loops.map((l) => Math.max(110, l.members.length * 44));
  const totalW = sizes.reduce((s, r) => s + r * 2, 0) + (loops.length - 1) * GAP;
  const scale = Math.min(1, (W - 2 * R - 80) / totalW, (H - 2 * R - 90) / (Math.max(...sizes, 1) * 2));
  let x = (W - totalW * scale) / 2;
  const nodes = {};
  const centers = [];
  loops.forEach((l, li) => {
    const r = sizes[li] * scale;
    const cx = x + r, cy = H / 2 - 10;
    centers.push({ cx, cy, r, n: l.members.length });
    l.members.forEach((id, i) => {
      const ang = -Math.PI / 2 + (i / l.members.length) * Math.PI * 2;
      nodes[id] = { x: cx + r * Math.cos(ang), y: cy + r * Math.sin(ang) };
    });
    x += r * 2 + GAP * scale;
  });
  let defs = `<marker id="ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="currentColor"/></marker>`;
  let edges = '';
  let verts = '';
  let k = 0;
  loops.forEach((l) => {
    l.members.forEach((g, i) => {
      const r = l.members[(i + 1) % l.members.length];
      if (!l.closed && i === l.members.length - 1) return;
      const a = nodes[g], b = nodes[r];
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len;
      const bend = Math.max(40, len * 0.25);
      const mx = (a.x + b.x) / 2 - uy * bend, my = (a.y + b.y) / 2 + ux * bend;
      const sx = a.x + ux * (R + 6), sy = a.y + uy * (R + 6);
      const ex = b.x - ux * (R + 14), ey = b.y - uy * (R + 14);
      edges += `<path class="edge" style="--d:${0.3 + k++ * 0.12}s" d="M${sx},${sy} Q${mx},${my} ${ex},${ey}" marker-end="url(#ah)"/>`;
    });
  });
  Object.entries(nodes).forEach(([id, n], i) => {
    const p = SS.person(id);
    defs += `<clipPath id="nc${i}"><circle cx="${n.x}" cy="${n.y}" r="${R}"/></clipPath>`;
    const img = p && p.photo
      ? `<image href="${esc(p.photo)}" x="${n.x - R}" y="${n.y - R}" width="${R * 2}" height="${R * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#nc${i})"/>`
      : `<text x="${n.x}" y="${n.y + 14}" text-anchor="middle" class="ini">${esc((p ? p.name : '?').charAt(0))}</text>`;
    verts += `<g class="node pop" style="--d:${i * 0.06}s"><circle cx="${n.x}" cy="${n.y}" r="${R + 5}" class="node-ring"/>${img}<text x="${n.x}" y="${n.y + R + 34}" text-anchor="middle" class="nname">${esc(p ? p.name : '?')}</text></g>`;
  });
  return `<svg class="network" viewBox="0 0 ${W} ${H}" role="img" aria-label="Gift network"><defs>${defs}</defs>${edges}${verts}</svg>`;
}

function leaderboardHtml(rows, nonSubmitters, eligibleLabel) {
  const max = Math.max(1, ...rows.map((r) => r.eligible + 1));
  const lockIcon = (r) => (r.lock === 'win' ? ' <span class="lk win">🔒✓</span>' : r.lock === 'loss' ? ' <span class="lk loss">🔒✗</span>' : '');
  const list = rows
    .map(
      (r, i) => `<div class="lb-row rise" data-id="${r.id}" style="--d:${0.15 + i * 0.07}s">
        <div class="lb-rank display">${r.rank}</div>
        ${avatar(r.id, 56)}
        <div class="lb-name">${esc(SS.name(r.id))}${rows.filter((x) => x.rank === r.rank).length > 1 ? ' <span class="tie">tie</span>' : ''}${lockIcon(r)}</div>
        <div class="lb-bar"><span style="width:${(Math.max(0, r.points) / max) * 100}%"></span></div>
        <div class="lb-sub">${r.correct}/${r.eligible} ✓${r.finalRight || r.finalWrong ? ` · 🗳️${r.finalRight - r.finalWrong >= 0 ? '+' : '−'}${Math.abs(r.finalRight - r.finalWrong)}` : ''}</div>
        <div class="lb-score display">${r.points}<small> pts</small></div>
      </div>`
    )
    .join('');
  const ns = nonSubmitters && nonSubmitters.length ? `<div class="lb-ns rise" style="--d:1s">Sat this one out: ${esc(namesList(nonSubmitters))}</div>` : '';
  return `<div class="lb ${rows.length > 9 ? 'dense' : ''}">${list}</div>${ns}${eligibleLabel ? `<div class="lb-foot">${eligibleLabel}</div>` : ''}`;
}

/** Santas ranked by the average star rating of the gift they gave. */
function ratingsBoardHtml(rows, foot) {
  const list = rows
    .map(
      (r, i) => `<div class="lb-row rise" data-id="${r.giver}" style="--d:${0.15 + i * 0.07}s">
        <div class="lb-rank display">${r.rank}</div>
        ${avatar(r.giver, 56)}
        <div class="lb-name">${esc(SS.name(r.giver))} <span class="rb-to">→ ${esc(SS.name(r.recipient))}</span>${rows.filter((x) => x.rank === r.rank).length > 1 ? ' <span class="tie">tie</span>' : ''}</div>
        <div class="lb-bar rb-bar"><span style="width:${r.avg * 10}%"></span></div>
        <div class="lb-sub">${r.count} rating${r.count === 1 ? '' : 's'}</div>
        <div class="lb-score display">${r.avg.toFixed(1)}<small> ⭐</small></div>
      </div>`
    )
    .join('');
  return `<div class="lb ${rows.length > 9 ? 'dense' : ''}">${list || '<div class="line">No gifts rated yet. Grab your phones! ⭐</div>'}</div>${foot ? `<div class="lb-foot">${foot}</div>` : ''}`;
}

/** Up to 12 photos for the collage: everyone's first photo, then extras, in reveal order. */
function pickCollage(openings) {
  const seen = new Set();
  const firsts = [];
  const extras = [];
  for (const o of openings) (seen.has(o.recipient) ? extras : (seen.add(o.recipient), firsts)).push(o);
  return firsts.concat(extras).slice(0, 12);
}

/** Returns [{ key, title, html }] for the current state. */
function buildSlides(view) {
  const w = view.wrapped;
  if (!w) return [];
  const N = w.total;
  const slides = [];
  let i = 0;
  const add = (key, title, inner, cls) => slides.push({ key, title, html: frame(i++, inner, cls) });

  add('intro', 'Intro', `
    ${kicker('Your year in gifting', 0.1)}
    ${big('Secret Santa<br>Wrapped', 0.3, 'mega')}
    ${line(`${N} friends · ${N} gifts · ${w.totEligible} guesses`, 0.9)}`);

  add('guesses', 'Guess count', `
    ${kicker('Together, you made', 0.1)}
    ${big(`${w.totEligible}`, 0.3, 'giga')}
    ${line('real guesses about who was gifting whom.', 0.6)}
    ${line(`<span class="hl">${w.totCorrect}</span> of them were right.`, 1.2, 'line-big')}`);

  const acc = w.accuracy;
  const quip = acc < 0.15 ? "Santa's secrets were very, very safe." : acc < 0.3 ? 'Respectable sleuthing. Mostly vibes.' : acc < 0.5 ? 'Some of you clearly snooped.' : 'This group knows far too much.';
  add('accuracy', 'Group accuracy', `
    ${kicker('Group prediction accuracy', 0.1)}
    ${big(pct(acc), 0.3, 'giga')}
    ${line(quip, 0.8, 'line-big')}
    ${line(`${w.totCorrect} correct of ${w.totEligible} eligible guesses · nobody's own gift counted`, 1.2, 'fine')}`);

  if (A(w).speed) {
    const sp = A(w).speed;
    add('speed', 'Speed Demon', `
      ${kicker('⏱️ Who wasted no time?', 0.1)}
      <div class="awards two">
        ${awardCard('⚡ Speed Demon', [sp.first], 'First to lock in their guesses.', 0.4, 170)}
        ${awardCard('🐢 Last-Minute Larry', [sp.last], `Submitted last${sp.gapMin >= 1 ? `, ${sp.gapMin} min after the first` : ''}.`, 0.9, 170)}
      </div>`);
  }

  if (w.locks && w.locks.total) {
    add('locks', 'Locks of the night', `
      ${kicker('🔒 Locks of the night', 0.1)}
      ${big(`${w.locks.wins.length}<small> of ${w.locks.total}</small>`, 0.3, 'mid')}
      ${line(w.locks.wins.length === 0 ? 'locks hit. Not a single one. Humbling.' : w.locks.wins.length === w.locks.total ? 'locks hit. Every. Single. One.' : 'locks hit. Confidence is a funny thing.', 0.6)}
      <div class="lock-groups">
        ${w.locks.wins.length ? `<div class="lg rise" style="--d:.9s"><div class="lg-t">🎯 Sharpshooters +2</div>${faces(w.locks.wins, 96, 1)}</div>` : ''}
        ${w.locks.losses.length ? `<div class="lg rise" style="--d:1.2s"><div class="lg-t">💥 Busted −1</div>${faces(w.locks.losses, 96, 1.3)}</div>` : ''}
      </div>`);
  }

  if (w.finals) {
    const f = w.finals;
    const pct = Math.round(f.accuracy * 100);
    add('finals', 'Final answers', `
      ${kicker('🗳️ Final answers', 0.1)}
      ${big(`${pct}<small>%</small>`, 0.3, 'mid')}
      ${line(`of ${f.cast} final answers were right, after watching the gift get opened.`, 0.6)}
      ${line(`${f.changed} changed their mind from their first guess${f.saves ? ` · ${f.saves} of those switches paid off` : ''}.`, 0.9, 'fine')}
      ${f.closers.length ? `<div class="lock-groups"><div class="lg rise" style="--d:1.2s"><div class="lg-t">🎯 Best closer${f.closers.length > 1 ? 's' : ''} · +${f.closers[0].net} from final answers</div>${faces(f.closers.map((r) => r.id), 96, 1.4)}</div></div>` : ''}`);
  }

  {
    const a = A(w);
    const cards = [];
    if (a.flipFlopper && a.flipFlopper.length) cards.push(awardCard('🔄 Flip-Flopper', a.flipFlopper.map((r) => r.id), `Changed ${a.flipFlopper[0].changed} final answers from their first guess.`, 0.3 + cards.length * 0.35));
    if (a.ironWill && a.ironWill.length) cards.push(awardCard('🗿 Iron Will', a.ironWill.map((r) => r.id), 'Never once changed their mind.', 0.3 + cards.length * 0.35));
    if (a.talkedOut && a.talkedOut.length) cards.push(awardCard('🤦 Talked Yourself Out Of It', a.talkedOut.map((r) => r.id), `Had it right, then switched ${plural(a.talkedOut[0].talkedOut, 'time')}.`, 0.3 + cards.length * 0.35));
    if (a.bestSwitch && a.bestSwitch.length) cards.push(awardCard('🧠 Best Switch', a.bestSwitch.map((r) => r.id), `Switched to the right answer ${plural(a.bestSwitch[0].goodSwitch, 'time')}.`, 0.3 + cards.length * 0.35));
    if (cards.length) {
      add('mind', 'Mind games', `
        ${kicker('🧠 Mind games: the final answers', 0.1)}
        <div class="awards ${['', 'two', 'two', 'three', 'four'][cards.length]}">${cards.join('')}</div>`);
    }
  }

  if (w.masterDetective.length) {
    const top = w.masterDetective;
    add('detective', 'Master Detective', `
      ${kicker('🔎 Master Detective', 0.1)}
      ${faces(top.map((r) => r.id), top.length > 3 ? 150 : 230, 0.4)}
      ${big(`${top[0].correct}<small>/${top[0].eligible}</small>`, 0.9, 'mid')}
      ${line(top.length > 1 ? `A ${top.length}-way tie for the sharpest eyes in the room.` : `${esc(SS.name(top[0].id))} cracked the most cases.`, 1.2)}`);
  }

  if (w.hottestStreak && w.hottestStreak.length && w.hottestStreak[0].best >= 3) {
    const hs = w.hottestStreak.slice(0, 4);
    add('streak', 'Hottest streak', `
      ${kicker('🔥 Hottest streak', 0.1)}
      ${faces(hs.map((r) => r.id), hs.length > 2 ? 150 : 220, 0.4)}
      ${big(`${hs[0].best} in a row`, 0.9, 'mid')}
      ${line(hs.length > 1 ? 'Nobody could cool them down.' : 'Correct, correct, correct… unstoppable.', 1.2)}`);
  }

  if (A(w).comeback && A(w).comeback.length) {
    const cb = A(w).comeback.slice(0, 4);
    add('comeback', 'Comeback Kid', `
      ${kicker('📈 Comeback Kid', 0.1)}
      ${faces(cb.map((r) => r.id), cb.length > 2 ? 150 : 220, 0.4)}
      ${big(`#${cb[0].from} → #${cb[0].to}`, 0.9, 'mid')}
      ${line(`Climbed ${plural(cb[0].climb, 'place')} up the leaderboard during the reveal. Never count them out.`, 1.2)}`);
  }

  if (w.usualSuspect.length) {
    const s = w.usualSuspect.slice(0, 4);
    add('suspect', 'The Usual Suspect', `
      ${kicker('🕵️ The Usual Suspect', 0.1)}
      ${faces(s.map((r) => r.id), s.length > 2 ? 170 : 240, 0.4)}
      ${big(`${s[0].count}×`, 0.9, 'mid')}
      ${line(`Suspected ${plural(s[0].count, 'time')}. ${s.length > 1 ? 'Equally shady.' : 'Everyone thought they were up to something.'}`, 1.2)}`);
  }

  if (w.hiveMind.length) {
    const hm = w.hiveMind.slice(0, 3);
    add('hive', 'Christmas Hive Mind', `
      ${kicker('🐝 Christmas Hive Mind', 0.1)}
      <div class="pairs">${hm.map((p, k) => pairArt(p.giver, p.recipient, hm.length > 1 ? 130 : 200, 0.4 + k * 0.2)).join('')}</div>
      ${big(`${hm[0].correctCount} of ${hm[0].eligibleVoters}`, 1, 'mid')}
      ${line(hm.length > 1 ? 'saw these coming. The worst-kept secrets of the year.' : 'saw this one coming. The worst-kept secret of the year.', 1.3)}`);
  }

  if (w.secretAgent.length) {
    const sa = w.secretAgent;
    const shown = sa.slice(0, 4);
    add('agent', 'Secret Agent', `
      ${kicker('🕶️ Secret Agent', 0.1)}
      ${faces(shown.map((p) => p.giver), shown.length > 2 ? 150 : 220, 0.4)}
      ${big(`${pct(sa[0].share)}`, 0.9, 'mid')}
      ${line(sa.length === 1
        ? `Only ${sa[0].correctCount} of ${sa[0].eligibleVoters} figured out ${esc(SS.name(sa[0].giver))} was gifting ${esc(SS.name(sa[0].recipient))}.`
        : `${sa.length} Santas tied for least detected. Nobody saw them coming.`, 1.2)}`);
  }

  const twist = w.plotTwist[0];
  if (twist) {
    add('twist', 'Plot Twist', `
      ${kicker('🌀 Plot Twist', 0.1)}
      ${line(`${twist.count} of ${twist.of} people were sure <b>${esc(SS.name(twist.suspect))}</b> was ${esc(SS.name(twist.recipient))}'s Santa…`, 0.3, 'line-big')}
      <div class="twist">
        <div class="face wrong pop" style="--d:1s">${avatar(twist.suspect, 180)}<div class="face-name">${esc(SS.name(twist.suspect))}</div></div>
        <div class="display twist-it rise" style="--d:1.6s">It was</div>
        <div class="face right pop" style="--d:2.1s">${avatar(twist.actual, 230)}<div class="face-name">${esc(SS.name(twist.actual))}</div></div>
      </div>`);
  }

  const mw = w.mostWrong[0];
  if (mw && !(twist && twist.recipient === mw.recipient && twist.suspect === mw.suspect)) {
    add('wrong', 'Most common wrong guess', `
      ${kicker('❌ Most common wrong guess', 0.1)}
      ${pairArt(mw.suspect, mw.recipient, 190, 0.4)}
      ${big(`${mw.count} votes`, 0.9, 'mid')}
      ${line(`Zero gifts. It was actually ${esc(SS.name(mw.actual))}.`, 1.2)}`);
  }

  if (A(w).clues) {
    const { giveaway: gv, herring: hr } = A(w).clues;
    const clueCard = (title, c, sub, d) => `<div class="award clue-card rise" style="--d:${d}s"><div class="aw-t">${title}</div><div class="clue-q">“${esc(c.text)}”</div>${pairArt(c.giver, c.recipient, 70, d + 0.3)}<div class="aw-sub">${sub}</div></div>`;
    add('clues', 'Clues', `
      ${kicker('💬 The anonymous clues', 0.1)}
      <div class="awards two">
        ${clueCard('🎯 Dead Giveaway', gv, `${gv.right} of ${gv.of} figured it out.`, 0.4)}
        ${clueCard('🐟 Red Herring', hr, `Only ${hr.right} of ${hr.of} saw through it.`, 1)}
      </div>`);
  }

  if (view.settings.showElf && w.delusionalElf.length && w.board.length > 1 && w.delusionalElf.length < w.board.length) {
    const e = w.delusionalElf.slice(0, 4);
    add('elf', 'Delusional Elf', `
      ${kicker('🧝 The Delusional Elf', 0.1)}
      ${faces(e.map((r) => r.id), e.length > 2 ? 150 : 220, 0.4)}
      ${big(`${e[0].correct}<small>/${e[0].eligible}</small>`, 0.9, 'mid')}
      ${line(e[0].correct === 0 ? 'A perfectly clean sheet. Bold strategy. Respect.' : 'Trusting their gut, against all evidence.', 1.2)}`);
  }

  if (w.superlatives && w.superlatives.length) {
    add('supers', 'Superlatives', `
      ${kicker('🏆 The group has voted', 0.1)}
      <div class="sups${w.superlatives.length > 4 ? ' dense' : ''}">${w.superlatives.slice(0, 6).map((sp, k) => `<div class="sup-row rise" style="--d:${0.4 + k * 0.5}s">
        <div class="sup-q">${esc(sp.text)}</div>
        <div class="sup-w">${sp.winners.slice(0, 3).map((x) => `<div class="face">${avatar(x.id, 84)}<div class="face-name">${esc(SS.name(x.id))}</div></div>`).join('')}</div>
        <div class="sup-n">${sp.winners[0].count}<small>/${sp.total}</small></div></div>`).join('')}</div>`, 'wide');
  }

  const personas = Object.entries(w.personalities || {});
  if (personas.length) {
    add('personas', 'Detective personalities', `
      ${kicker('🧠 Detective personalities', 0.1)}
      <div class="personas">${personas.map(([id, p], k) => `<div class="persona pop" style="--d:${0.3 + k * 0.12}s">${avatar(id, 92)}<div class="p-e">${p.emoji}</div><div class="p-n">${esc(SS.name(id))}</div><div class="p-t">${esc(p.name)}</div></div>`).join('')}</div>`, 'wide');
  }

  if (Object.keys(w.heat).length) {
    add('heat', 'Prediction heatmap', `
      ${kicker('🔥 Who suspected whom', 0.1)}
      ${heatmap(w)}
      <div class="fine rise" style="--d:1.2s">Numbers = eligible guesses · ★ outlined = the real Santa</div>`, 'wide');
  }

  if (w.loops) {
    add('network', 'Gift network', `
      ${kicker(`🎄 The real draw: ${plural(w.loops.length, 'gift loop')}`, 0.1)}
      ${network(w)}`, 'wide');
  }

  if (A(w).swaps && A(w).swaps.length) {
    const sw = A(w).swaps.slice(0, 3);
    add('swap', 'Gift Swap', `
      ${kicker('🤝 Gift Swap', 0.1)}
      <div class="pairs">${sw.map((x, k) => `<div class="pair pop" style="--d:${0.4 + k * 0.2}s"><div class="face">${avatar(x.a, sw.length > 1 ? 130 : 200)}<div class="face-name">${esc(SS.name(x.a))}</div></div><div class="arrow display">⇄🎁</div><div class="face">${avatar(x.b, sw.length > 1 ? 130 : 200)}<div class="face-name">${esc(SS.name(x.b))}</div></div></div>`).join('')}</div>
      ${line(sw.length > 1 ? `${sw.length} pairs drew each other. What are the odds?` : `${esc(SS.name(sw[0].a))} and ${esc(SS.name(sw[0].b))} were each other's Secret Santa. What are the odds?`, 1.1, 'line-big')}`);
  }

  if (w.bestGift && w.bestGift.length) {
    const bg = w.bestGift.slice(0, 3);
    add('bestgift', 'Gift of the Year', `
      ${kicker('🎁 Gift of the Year', 0.1)}
      <div class="pairs">${bg.map((g, k) => pairArt(g.giver, g.recipient, bg.length > 1 ? 130 : 200, 0.4 + k * 0.2)).join('')}</div>
      ${big(`${bg[0].avg.toFixed(1)}<small>/10 ⭐</small>`, 1, 'mid')}
      ${line(bg.length > 1 ? 'A tie for the best gift of the night. Santas of the year!' : `${esc(SS.name(bg[0].giver))} gave the best-rated gift of the night (${bg[0].count} ratings). Santa of the year!`, 1.3)}`);
  }

  if (w.ratings && w.ratings.length > 1) {
    add('ratings', 'Gift ratings', `
      ${kicker('⭐ Best gifts, as rated by the room', 0.1)}
      ${ratingsBoardHtml(w.ratings, "Average stars (1–10) from everyone's phones · Santas can't rate their own gift")}`, 'wide');
  }

  add('board', 'Final leaderboard', `
    ${kicker('🏆 Final leaderboard', 0.1)}
    ${leaderboardHtml(w.board, w.nonSubmitters, `Points = correct guesses (max ${w.maxScore}, your own gift never counts) + 1 for a lock that hit, −1 for a lock that missed, ±1 for each final answer (🗳️)`)}`, 'wide');

  {
    const a = A(w);
    const cards = [];
    if (a.paparazzi && a.paparazzi.length) cards.push(awardCard('📸 Paparazzi', a.paparazzi.map((r) => r.id), `Snapped ${plural(a.paparazzi[0].n, 'gift photo')}.`, 0.3 + cards.length * 0.4, 130));
    if (a.reactions) {
      cards.push(awardCard('🔊 Most Hyped', a.reactions.top.map((r) => r.id), `Sent ${plural(a.reactions.top[0].n, 'reaction')} to the TV.`, 0.3 + cards.length * 0.4, 130));
      cards.push(`<div class="award rise" style="--d:${0.3 + cards.length * 0.4}s"><div class="aw-t">Reaction of the night</div><div class="aw-emoji pop" style="--d:${0.6 + cards.length * 0.4}s">${esc(a.reactions.emoji)}</div><div class="aw-sub">${a.reactions.emojiCount} of ${a.reactions.total} reactions</div></div>`);
    }
    if (cards.length) {
      add('party', 'Party stats', `
        ${kicker('🎉 Party stats', 0.1)}
        <div class="awards ${cards.length === 3 ? 'three' : 'two'}">${cards.join('')}</div>`);
    }
  }

  const pics = pickCollage(view.openings || []);
  if (pics.length) {
    const size = pics.length <= 2 ? 30 : pics.length <= 4 ? 22 : pics.length <= 6 ? 18 : pics.length <= 8 ? 15.5 : 12.5;
    add('photos', 'The unwrapping', `
      ${kicker('📸 The unwrapping', 0.1)}
      <div class="collage" style="--pw:${size}vw">${pics.map((o, k) => `<div class="pop" style="--d:${0.3 + k * 0.25}s"><figure class="polaroid" style="--r:${((k * 37) % 11) - 5}deg"><img src="${esc(o.url)}" alt=""><figcaption>${esc(SS.name(o.recipient))}</figcaption></figure></div>`).join('')}</div>`, 'wide');
  }

  add('outro', 'Outro', `
    ${big('Merry<br>Christmas!', 0.2, 'mega')}
    ${line('📱 Check your phone for your personal Wrapped.', 0.8, 'line-big')}`);

  return slides;
}

window.Wrapped = { buildSlides, leaderboardHtml, ratingsBoardHtml, THEMES, frame };
