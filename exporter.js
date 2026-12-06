// Saves everything from a finished game into one folder:
//   1 Gift openings / 2 Profile pics / 3 Wrapped slides (TV) / 4 Personal Wrapped (phones) / 5 Scorecards / results.csv
// Slides and phone stories are rendered by a headless Chrome or Edge already installed on this laptop,
// talking to it over the DevTools protocol (no extra npm packages). Rendering never moves the real TV:
// the TV page takes ?slide=N&render=1 and shows that slide locally.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const safe = (s) => String(s).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim() || 'untitled';
const pad = (n) => String(n).padStart(2, '0');

function findBrowser() {
  const env = process.env.CHROME_PATH;
  const pf = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const candidates = [
    env,
    ...pf.map((d) => path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')),
    ...pf.map((d) => path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
  ].filter(Boolean);
  return candidates.find((c) => { try { return fs.statSync(c).isFile(); } catch { return false; } }) || null;
}

// ---------- minimal DevTools protocol client ----------
function cdpConnect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) p.rej(new Error(m.error.message || JSON.stringify(m.error)));
        else p.res(m.result);
      }
    };
    ws.onerror = () => reject(new Error('DevTools connection failed'));
    ws.onopen = () => resolve({
      send: (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); }),
      close: () => { try { ws.close(); } catch { /* already closed */ } },
    });
  });
}

async function launchBrowser(exe, profileDir) {
  const port = 9400 + Math.floor(Math.random() * 400);
  const proc = spawn(exe, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`,
    '--hide-scrollbars', '--mute-audio', '--no-first-run', '--no-default-browser-check', 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  for (let i = 0; i < 75; i++) {
    try {
      const ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      return { proc, port, ver };
    } catch { await sleep(200); }
  }
  proc.kill();
  throw new Error('The headless browser did not start.');
}

async function openPage(port, { width, height, scale, mobile }) {
  const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const c = await cdpConnect(t.webSocketDebuggerUrl);
  await c.send('Page.enable');
  await c.send('Runtime.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
  c.eval = async (expr) => {
    const r = await c.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    return r.result ? r.result.value : undefined;
  };
  c.go = async (url, settle = 2500) => { await c.send('Page.navigate', { url }); await sleep(settle); };
  c.shot = async (file) => fs.writeFileSync(file, Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  c.waitFor = async (expr, ms = 8000) => { for (let t = 0; t < ms; t += 250) { if (await c.eval(expr)) return true; await sleep(250); } return false; };
  return c;
}

/**
 * @param {object} o
 * @param {() => object} o.getState    current game state (read only)
 * @param {() => string} o.localUrl    e.g. http://127.0.0.1:3000
 * @param {string} o.photoDir
 * @param {string} o.outRoot           folder that holds one sub-folder per game
 * @param {object} o.logic             logic.js
 * @param {() => string} o.csv         results CSV text
 * @param {(status) => void} o.onStatus
 */
function createExporter(o) {
  const status = { running: false, dir: null, files: 0, at: null, error: null, note: null };
  let again = false;
  const set = (patch) => { Object.assign(status, patch); o.onStatus({ ...status }); };

  const folderFor = (state) => {
    const d = state.finaleAt ? new Date(state.finaleAt) : new Date();
    const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return path.join(o.outRoot, safe(`${state.eventName} (${day})`));
  };

  async function runOnce() {
    const state = JSON.parse(JSON.stringify(o.getState()));
    const out = folderFor(state);
    const nameOf = (id) => (state.participants.find((p) => p.id === id) || {}).name || '?';
    const giverOf = o.logic.answerKey(state).giverOf;
    let files = 0;
    const fresh = (sub) => { const d = path.join(out, sub); fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); return d; };
    const copy = (url, dst) => {
      const src = path.join(o.photoDir, path.basename(url || ''));
      if (url && fs.existsSync(src)) { fs.copyFileSync(src, dst); files++; }
    };
    set({ running: true, dir: out, error: null, note: 'Copying photos…' });
    fs.mkdirSync(out, { recursive: true });

    // 1 + 2: photos with readable names, in reveal order.
    const og = fresh('1 Gift openings');
    state.revealed.forEach((rid, i) => {
      const shots = state.openings.filter((x) => x.recipient === rid);
      shots.forEach((x, k) => {
        const from = giverOf[rid] ? ` (gift from ${nameOf(giverOf[rid])})` : '';
        copy(x.url, path.join(og, safe(`${pad(i + 1)} ${nameOf(rid)} opening${from}${shots.length > 1 ? ` - ${k + 1}` : ''}`) + path.extname(x.url)));
      });
    });
    const pp = fresh('2 Profile pics');
    for (const p of state.participants) if (p.photo) copy(p.photo, path.join(pp, safe(p.name) + path.extname(p.photo)));
    fs.writeFileSync(path.join(out, 'results.csv'), o.csv());
    files++;

    // 3-5: rendered images.
    const exe = typeof WebSocket === 'function' ? findBrowser() : null;
    if (!exe) {
      set({ note: typeof WebSocket === 'function' ? 'Photos saved. Install Google Chrome or Microsoft Edge to also save the Wrapped slides.' : 'Photos saved. Update Node.js to version 22+ to also save the Wrapped slides.' });
      return files;
    }
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ssw-render-'));
    const browser = await launchBrowser(exe, profile);
    try {
      const base = o.localUrl();
      const slidesDir = fresh('3 Wrapped slides (TV)');
      const tv = await openPage(browser.port, { width: 1920, height: 1080, scale: 1, mobile: false });
      await tv.go(`${base}/tv?render=1&slide=0`);
      await tv.waitFor("window.SS && SS.state && SS.state.phase === 'finale'");
      const keys = (await tv.eval('Wrapped.buildSlides(SS.state).map((s) => s.key)')) || [];
      for (let i = 0; i < keys.length; i++) {
        set({ note: `Rendering slide ${i + 1} of ${keys.length}…` });
        if (i) await tv.go(`${base}/tv?render=1&slide=${i}`, 1200);
        await tv.waitFor("window.SS && SS.state && document.querySelector('.slide')");
        await sleep(5200); // let the entrance animations finish
        await tv.shot(path.join(slidesDir, `${pad(i + 1)} ${keys[i]}.png`));
        files++;
      }
      tv.close();

      const storiesDir = fresh('4 Personal Wrapped (phones)');
      const cardsDir = fresh('5 Scorecards');
      const ctl = await cdpConnect(browser.ver.webSocketDebuggerUrl);
      await ctl.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: cardsDir });
      const players = state.participants.filter((p) => p.token);
      for (const [n, p] of players.entries()) {
        set({ note: `Rendering ${p.name}'s Wrapped (${n + 1} of ${players.length})…` });
        const pg = await openPage(browser.port, { width: 430, height: 932, scale: 2, mobile: true });
        await pg.go(`${base}/play?render=1`, 600);
        await pg.eval(`localStorage.setItem('ss-token', ${JSON.stringify(p.token)}); localStorage.setItem('ss-clue-seen', ${JSON.stringify(p.token)}); true`);
        await pg.go(`${base}/play?render=1`, 800);
        await pg.waitFor("document.querySelectorAll('.story .bars span').length > 0");
        const count = await pg.eval("document.querySelectorAll('.story .bars span').length");
        if (!count) { pg.close(); continue; }
        const dir = path.join(storiesDir, safe(p.name));
        fs.mkdirSync(dir, { recursive: true });
        let saved = false;
        for (let i = 0; i < count; i++) {
          await sleep(i === 0 ? 1800 : 2600);
          await pg.shot(path.join(dir, `${pad(i + 1)}.png`));
          files++;
          if (!saved && (await pg.eval("!!document.getElementById('save-img')"))) {
            await pg.eval("navigator.canShare = () => false; document.getElementById('save-img').click(); true");
            await sleep(2500);
            saved = true;
            files++;
          }
          await pg.eval("document.getElementById('tz-next') && document.getElementById('tz-next').click(); true");
        }
        pg.close();
      }
      await sleep(800);
      ctl.close();
    } finally {
      browser.proc.kill();
      setTimeout(() => fs.rm(profile, { recursive: true, force: true }, () => {}), 2000);
    }
    return files;
  }

  async function run() {
    if (status.running) { again = true; return; }
    do {
      again = false;
      try {
        const files = await runOnce();
        set({ running: false, files, at: new Date().toISOString(), note: status.note && status.note.startsWith('Photos saved') ? status.note : null });
        console.log(`  💾 Saved ${files} files to ${status.dir}`);
      } catch (e) {
        console.error('Export failed:', e);
        set({ running: false, error: e.message, note: null });
      }
    } while (again);
  }

  return { run, status: () => ({ ...status }) };
}

module.exports = { createExporter, findBrowser };
