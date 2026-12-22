// Robot del Simulador Europa.
// 1) Lee ESPN y The Odds API (con la clave del dueño) usando el mismo código que la web (bloque WF de web/index.html).
// 2) Si algo cambió, abre la web en un Chrome sin pantalla en «modo robot» y calcula todas las simulaciones
//    (cada equipo de cada competición y la página de plazas extra).
// 3) Sube a Bunny Storage datos/sim-*.json y después datos/feed.json (la web lee feed.json y, con su versión, las simulaciones).
import vm from 'node:vm';
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runNacional, LEAGUES, CUPS } from './nacional.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML_FILE = process.env.LOCAL_HTML || path.join(ROOT, 'web', 'index.html');
const ZONE = process.env.BUNNY_ZONE || 'simulador-europa';
const HOST = process.env.BUNNY_HOST || 'storage.bunnycdn.com';
const SKEY = process.env.BUNNY_STORAGE_KEY || '';
const OKEY = (process.env.ODDS_API_KEY || '').trim();
const OUT_DIR = process.env.OUT_DIR;                      // pruebas: escribir aquí en vez de subir
const LOOP_MIN = +(process.env.LOOP_MIN || 0);            // con partidos en juego, repetir durante estos minutos
const CYCLE_S = +(process.env.CYCLE_S || 90);             // segundos mínimos entre vueltas en directo
const CHROME = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(f => fs.existsSync(f)) || '/usr/bin/google-chrome';
const FORCE = process.env.FORCE_SIMS === '1';
const SKIP_SIMS = process.env.SKIP_SIMS === '1';

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
// resumen visible en GitHub (anotaciones de la ejecución)
const note = (...a) => { log(...a); if (process.env.GITHUB_ACTIONS) console.log('::notice::' + a.join(' ').replace(/\r?\n/g, ' ')); };
if (!OUT_DIR && !SKEY) { console.log('::error::Falta el secreto BUNNY_STORAGE_KEY'); process.exit(1); }
const stor = p => `https://${HOST}/${ZONE}/${p}`;
async function getPrev() {
  if (OUT_DIR) { const f = path.join(OUT_DIR, 'feed.json'); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; }
  if (!SKEY) return null;
  const r = await fetch(stor('datos/feed.json'), { headers: { AccessKey: SKEY } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('Bunny GET ' + r.status);
  return r.json();
}
async function getData(name) {           // un JSON ya publicado en datos/ (null si no existe)
  try {
    if (OUT_DIR) { const f = path.join(OUT_DIR, name); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; }
    if (!SKEY) return null;
    const r = await fetch(stor('datos/' + name), { headers: { AccessKey: SKEY } });
    return r.ok ? await r.json() : null;
  } catch (e) { return null; }
}
async function put(name, body) {
  if (OUT_DIR) { fs.mkdirSync(OUT_DIR, { recursive: true }); fs.writeFileSync(path.join(OUT_DIR, name), body); return; }
  for (let k = 0; k < 3; k++) {
    const r = await fetch(stor('datos/' + name), { method: 'PUT', headers: { AccessKey: SKEY, 'Content-Type': 'application/json' }, body });
    if (r.ok) return;
    if (k === 2) throw new Error('Bunny PUT ' + name + ' ' + r.status + ' ' + (await r.text()).slice(0, 200));
    await new Promise(z => setTimeout(z, 2000));
  }
}

// ---- créditos de The Odds API: consulta gratuita (/v4/sports no gasta) y reparto prudente
async function creditGuard() {
  if (!OKEY) return { key: '', liveMin: 15, note: 'sin clave' };
  let rem = NaN, used = NaN;
  try {
    const r = await fetch('https://api.the-odds-api.com/v4/sports/?apiKey=' + encodeURIComponent(OKEY));
    rem = +r.headers.get('x-requests-remaining'); used = +r.headers.get('x-requests-used');
    if (r.status === 401) return { key: '', liveMin: 15, note: 'clave no válida', rem, used };
  } catch (e) { return { key: OKEY, liveMin: 30, note: 'no pude leer los créditos: ' + e.message }; }
  // quedan muchos: cada 15 min en directo; pocos: cada 30; muy pocos: solo antes de la jornada; casi nada: parar hasta el mes siguiente
  if (!(rem >= 0)) return { key: OKEY, liveMin: 30, note: 'créditos desconocidos', rem, used };
  if (rem <= 20) return { key: '', liveMin: 15, note: 'reserva: sin consultas hasta que se renueven', rem, used };
  if (rem <= 60) return { key: OKEY, liveMin: 1e6, note: 'pocos créditos: solo cuotas previas', rem, used };
  if (rem <= 120) return { key: OKEY, liveMin: 30, note: 'créditos justos: cada 30 min en directo', rem, used };
  return { key: OKEY, liveMin: 15, note: 'normal', rem, used };
}

// ---- 1) datos: el bloque WF de la web, ejecutado aquí
function wfSource(html) {
  const cfgLine = html.split('\n').find(l => l.startsWith('const COMPS=') && l.includes('FCFG='));
  const a = html.indexOf('const WF=WEB?(()=>{'), b = html.indexOf('})():null;', a);
  if (!cfgLine || a < 0 || b < 0) throw new Error('No encuentro COMPS/FCFG o el bloque WF en index.html');
  return { cfgLine, wf: html.slice(a, b + '})():null;'.length) };
}
async function buildFeed(html, prev, guard) {
  let { cfgLine, wf } = wfSource(html);
  const sub = (a, b) => { if (!wf.includes(a)) throw new Error('WF cambió: no encuentro ' + a); wf = wf.replace(a, b); };
  sub('S.lo+(live?300e3:', `S.lo+(live?${guard.liveMin * 60e3}:`);
  sub('if(await server())return;', '');
  sub('await shared();', '');
  const mem = new Map();
  if (prev) { const { sch, robot, ...F } = prev; mem.set('simfase-feed', JSON.stringify(F)); if (sch) mem.set('simfase-feedsch', JSON.stringify(sch)); }
  if (guard.key) mem.set('simfase-oddskey', guard.key);
  const localStorage = { getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  const nfetch = (u, o = {}) => { const { cache, ...rest } = o; return fetch(u, rest); };
  const ctx = { console, localStorage, URLSearchParams, Response, setTimeout, setInterval: () => 0, window: { fetch: nfetch }, ROBOT: true };
  vm.createContext(ctx);
  vm.runInContext(cfgLine + '\n' + wf + '\nglobalThis.__WF=WF;', ctx, { filename: 'index.html#WF' });
  await ctx.__WF.ready;
  const F = JSON.parse(mem.get('simfase-feed')), sch = JSON.parse(mem.get('simfase-feedsch') || '{}');
  if (guard.rem >= 0) F.credits = { ...(F.credits || {}), remaining: String(guard.rem), used: String(guard.used), ts: new Date().toISOString().replace(/\.\d+Z$/, 'Z') };
  return { F, sch };
}
// lo que mueve las simulaciones (mismos campos que feedSig de la web) + la versión de la web
function simSig(F, html) {
  const parts = [crypto.createHash('sha1').update(html).digest('hex').slice(0, 12)];
  for (const c of Object.keys(F.comps || {}).sort()) {
    const M = F.comps[c].matches || {};
    for (const k of Object.keys(M).sort()) { const m = M[k], mk = m.mk || {};
      parts.push([c, k, m.state, m.hg, m.ag, Math.floor((m.min || 0) / 3), ...['pre', 'close', 'live'].map(x => mk[x] ? mk[x].p.map(v => v.toFixed(3)).join('/') : '')].join(':')); }
  }
  return crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 16);
}
const isLive = F => Object.values(F.comps || {}).some(x => x.live_window);

// ---- 2) simulaciones: la web en modo robot dentro de Chrome
async function sims(html, feedBody, comps) {
  const { default: pp } = await import('puppeteer-core');
  const srv = http.createServer((q, r) => {
    const u = q.url.split('?')[0];
    if (u === '/' || u === '/index.html') { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return r.end(html); }
    if (u === '/datos/feed.json') { r.writeHead(200, { 'Content-Type': 'application/json' }); return r.end(feedBody); }
    r.writeHead(404); r.end('{}');
  });
  await new Promise(z => srv.listen(0, '127.0.0.1', z));
  const base = `http://127.0.0.1:${srv.address().port}/`;
  const browser = await pp.launch({ executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
  try {
    const one = async c => {
      const p = await browser.newPage(); const errs = [];
      p.on('pageerror', e => errs.push(e.message));
      await p.setRequestInterception(true);
      p.on('request', q => q.url().startsWith(base) || q.url().startsWith('data:') ? q.continue() : q.abort());
      await p.goto(base + '?robot=1#' + c, { waitUntil: 'domcontentloaded' });
      await p.waitForFunction('window.__ROBOT_READY===true', { timeout: 60000 });
      const t0 = Date.now();
      const out = await p.evaluate(`window.__ROBOT_${c}()`);
      if (errs.length) log(c, 'errores en la página:', errs.slice(0, 3).join(' | '));
      await p.close();
      log(`${c}: ${((Date.now() - t0) / 1000).toFixed(0)} s`);
      return [c, out];
    };
    return Object.fromEntries(await Promise.all(comps.map(one)));
  } finally { await browser.close(); srv.close(); }
}

// ---- una vuelta
async function cycle(html) {
  const prev = await getPrev();
  const guard = await creditGuard();
  const { F, sch } = await buildFeed(html, prev, guard);
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const sig = simSig(F, html), prevSig = prev && prev.robot && prev.robot.simsig;
  F.robot = { ts: now, v: 2, simsig: prevSig || '', credits: guard.note };
  for (const c of Object.keys(F.comps)) { const x = F.comps[c], o = x.odds || {}, e = x.espn || {};
    log(`${c}: ESPN ${e.ok ? 'ok ' + e.events : 'ERROR ' + (e.err || '')} · Odds ${o.ok ? o.ts + ' (' + o.events + ')' : o.err ? 'ERROR ' + o.err : '—'}`); }
  note(`Créditos de The Odds API: ${guard.rem ?? '?'} (${guard.note})`);
  if (Object.values(F.unmatched || {}).some(v => v.length)) log('Equipos sin reconocer:', JSON.stringify(F.unmatched));
  if (!SKIP_SIMS && (FORCE || sig !== prevSig)) {
    const body = JSON.stringify(F);
    const comps = [...Object.keys(F.comps), 'eps'];
    const res = await sims(html, body, comps);
    for (const [c, out] of Object.entries(res)) { const b = JSON.stringify(out); await put(`sim-${c}.json`, b); note(`sim-${c}.json ${(b.length / 1024).toFixed(0)} KB, ${out.secs} s`); }
    Object.defineProperty(F, '__eps', { value: res.eps, enumerable: false });
    F.robot.simsig = sig;
  } else log('Simulaciones sin cambios');
  await put('feed.json', JSON.stringify({ ...F, sch }));
  note(`Publicado datos/feed.json · ${Object.entries(F.comps).map(([c, x]) => c + ': ESPN ' + (x.espn && x.espn.ok ? 'ok' : 'ERROR') + ', cuotas ' + (x.odds && x.odds.ok ? 'ok' : x.odds && x.odds.err ? 'ERROR ' + x.odds.err : '—')).join(' · ')}`);
  return F;
}

// ---- ligas y copas nacionales (cinco ligas y sus copas): sin Chrome, el motor corre en Node
let nacT = 0, nacLive = false, nacPrev = null;
async function nacional(epsOut) {
  const gap = nacLive ? 90e3 : 10 * 60e3;
  if (nacT && Date.now() - nacT < gap && !FORCE) return;
  nacT = Date.now();
  try {
    if (!nacPrev) { nacPrev = {}; for (const k of [...Object.keys(LEAGUES), ...Object.keys(CUPS)]) nacPrev[k] = await getData(`nac-${k}.json`); }
    const eps = epsOut || await getData('sim-eps.json'), pEps = {};
    for (const x of (eps && eps.stA) || []) if (x.top != null && x.code) pEps[x.code] = x.top;   // por código de país (ESP, ENG…)
    const o = await runNacional({ prev: nacPrev, pEps, force: FORCE, log });
    for (const k of Object.keys(o)) if (o[k] && (!nacPrev[k] || o[k].sig !== nacPrev[k].sig || o[k].full !== nacPrev[k].full)) { await put(`nac-${k}.json`, JSON.stringify(o[k])); note(`nac-${k}.json publicado (${o[k].eloSrc === 'ClubElo' ? 'Elo ClubElo' : 'Elo propio'})`); }
    nacPrev = o;
    nacLive = Object.keys(LEAGUES).some(k => o[k] && o[k].live) || Object.keys(CUPS).some(k => o[k] && o[k].rounds.some(r => r.ties.some(t => t.legs.some(e => e.st === 'in'))));
  } catch (e) { console.log('::warning::Ligas nacionales: ' + e.message); }
}

const html = fs.readFileSync(HTML_FILE, 'utf8');
const start = Date.now();
for (;;) {
  const t0 = Date.now();
  const F = await cycle(html);
  await nacional(F.__eps);
  if (!LOOP_MIN || !(isLive(F) || nacLive) || Date.now() - start > LOOP_MIN * 60e3) break;
  const wait = CYCLE_S * 1e3 - (Date.now() - t0); if (wait > 0) await new Promise(z => setTimeout(z, wait));
}
