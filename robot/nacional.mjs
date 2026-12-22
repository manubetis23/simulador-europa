// Ligas y copas nacionales: LaLiga y Copa del Rey.
// Lee ESPN (calendario, resultados, directo y cuotas de DraftKings) y ClubElo (Elo de cada equipo),
// simula con web/nac/motor.js (el mismo código que usa la web) y devuelve datos/nac-laliga.json y datos/nac-copa.json.
import crypto from 'node:crypto';
import { closingOdds, matchTeams, oddsByPair } from './cuotas.mjs';
import fs from 'node:fs';
import { simLeague, simCup, likelyTable, schedule, matchProbs, decisive, devig, ownElo, tableNow, marketElo, } from '../web/nac/motor.js';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer/';
const ESPN2 = 'https://site.api.espn.com/apis/v2/sports/soccer/';
// ClubElo solo sirve por http (no tiene https): desde GitHub Actions funciona
const CLUBELO = process.env.CLUBELO_URL || 'http://api.clubelo.com/';

// Reglas de cada liga. Plazas europeas aproximadas para 2027-28 (lista de acceso de la UEFA según el ranking de países):
// ucl = plazas de Champions por la liga (sin la plaza extra), uel = de Europa League por la liga, cupUel = el campeón de copa va a la UEL
// (si ya va a Europa por la liga, su plaza pasa al siguiente), uecl = Conference, rel = descensos directos, po = promoción de descenso.
// tb: orden de desempate (ver rankTable en el motor); decider = desempate en el campo por el título y el descenso (Serie A).
// G = goles por partido de la liga (media de las últimas temporadas). aviso = algo que el modelo no puede tener en cuenta.
export const LEAGUES = {
  laliga: { G: 2.65, slug: 'esp.1', name: 'LaLiga', country: 'ESP', second: 'esp.2', rules: { ucl: 4, uel: 1, uecl: 1, rel: 3, po: 0, tb: 'h2h', cupUel: true }, cup: 'copa' },
  premier: { G: 2.9, slug: 'eng.1', name: 'Premier League', country: 'ENG', second: 'eng.2', rules: { ucl: 4, uel: 1, uecl: 1, rel: 3, po: 0, tb: 'gd', cupUel: true },
    aviso: 'El Manchester City está condenado por incumplir las normas financieras y ha recurrido. La sanción no se conoce, puede ser una resta de puntos muy grande y estas probabilidades no la incluyen.' },
  seriea: { G: 2.6, slug: 'ita.1', name: 'Serie A', country: 'ITA', second: 'ita.2', rules: { ucl: 4, uel: 1, uecl: 1, rel: 3, po: 0, tb: 'h2h', decider: true, cupUel: true } },
  bundesliga: { G: 3.2, slug: 'ger.1', name: 'Bundesliga', country: 'GER', second: 'ger.2', rules: { ucl: 4, uel: 1, uecl: 1, rel: 2, po: 1, tb: 'gd', cupUel: true } },
  ligue1: { G: 2.85, slug: 'fra.1', name: 'Ligue 1', country: 'FRA', second: 'fra.2', rules: { ucl: 4, uel: 1, uecl: 1, rel: 2, po: 1, tb: 'gdh2h', cupUel: true } },
};
export const CFG = {
  copa: { slug: 'esp.copa_del_rey', name: 'Copa del Rey', country: 'ESP', league: 'laliga',
    // rondas desde octavos; ventanas de fechas (UTC) de cada partido
    rounds: [
      { name: 'Octavos', legs: 1, win: [['2027-01-04', '2027-01-09']] },
      { name: 'Cuartos', legs: 1, win: [['2027-01-11', '2027-01-16']] },
      { name: 'Semifinales', legs: 2, win: [['2027-02-08', '2027-02-13'], ['2027-03-01', '2027-03-06']] },
      { name: 'Final', legs: 1, neutral: true, win: [['2027-04-22', '2027-04-26']] },
    ] },
};

// nombres de ClubElo para los equipos españoles cuyo nombre en ESPN no se parece
const ELO_ALIAS = { 'athletic club': 'bilbao', 'atletico madrid': 'atletico', 'real sociedad': 'sociedad', 'deportivo': 'depor', 'deportivo la coruna': 'depor',
  'celta vigo': 'celta', 'real betis': 'betis', 'racing santander': 'racing santander', 'sporting gijon': 'gijon', 'real oviedo': 'oviedo', 'real valladolid': 'valladolid',
  'real zaragoza': 'zaragoza', 'fc andorra': 'andorra', 'rayo vallecano': 'rayo vallecano', 'ud almeria': 'almeria', 'cd leganes': 'leganes', 'cd castellon': 'castellon',
  'racing de ferrol': 'ferrol', 'cultural leonesa': 'leonesa', 'burgos cf': 'burgos', 'cd mirandes': 'mirandes', 'malaga': 'malaga', 'las palmas': 'las palmas', 'ud las palmas': 'las palmas' };
const ELO_ALT = { depor: ['la coruna', 'deportivo'], gijon: ['sporting gijon', 'sporting'], 'racing santander': ['santander', 'racing'], bilbao: ['athletic'], sociedad: ['real sociedad'] };

// nombres en español para la web (ESPN los da en inglés)
const NAME_ES = { 'Real Betis': 'Betis', 'Celta Vigo': 'Celta', 'Atlético Madrid': 'Atlético', 'Racing Santander': 'Racing', 'Athletic Club': 'Athletic', 'Sporting Gijón': 'Sporting',
  'Antequera CF': 'Antequera', 'Real Sociedad': 'Real Sociedad', 'Deportivo': 'Deportivo', 'Rayo Majadahonda': 'Rayo Majadahonda', 'CE Europa': 'CE Europa',
  'Manchester City': 'Man City', 'Manchester United': 'Man Utd', 'Brighton & Hove Albion': 'Brighton', 'Tottenham Hotspur': 'Tottenham', 'Newcastle United': 'Newcastle',
  'Wolverhampton Wanderers': 'Wolves', 'West Ham United': 'West Ham', 'AFC Bournemouth': 'Bournemouth', 'Leeds United': 'Leeds', 'Coventry City': 'Coventry', 'Ipswich Town': 'Ipswich',
  'Hull City': 'Hull', 'Leicester City': 'Leicester', 'Internazionale': 'Inter', 'AC Milan': 'Milan', 'AS Roma': 'Roma', 'Bayern Munich': 'Bayern', 'Bayer Leverkusen': 'Leverkusen',
  'Borussia Dortmund': 'Dortmund', 'Borussia Mönchengladbach': 'Mönchengladbach', 'RB Leipzig': 'Leipzig', 'VfB Stuttgart': 'Stuttgart', 'SC Freiburg': 'Friburgo',
  'TSG Hoffenheim': 'Hoffenheim', 'VfL Wolfsburg': 'Wolfsburgo', 'FC Cologne': 'Colonia', 'Hamburg SV': 'Hamburgo', '1. FC Union Berlin': 'Union Berlin', 'SC Paderborn 07': 'Paderborn',
  'FC Augsburg': 'Augsburgo', 'Eintracht Frankfurt': 'Eintracht', 'Paris Saint-Germain': 'PSG', 'Marseille': 'Marsella', 'AS Monaco': 'Mónaco', 'Stade Rennais': 'Rennes',
  'AJ Auxerre': 'Auxerre', 'Le Havre AC': 'Le Havre', 'Nice': 'Niza', 'Strasbourg': 'Estrasburgo', 'Toulouse': 'Toulouse' };
// Elo de cada equipo al empezar la temporada (robot/elo-base.mjs lo calcula una vez al año)
const BASE = JSON.parse(fs.readFileSync(new URL('./elo-base.json', import.meta.url), 'utf8')), BASE_T = Object.entries(BASE).filter(([k]) => k[0] === 't').map(([k, v]) => [k.slice(1), v]);
const ELO_BASE = Object.fromEntries(BASE_T.map(([id, v]) => [id, v[0]]));
const FD_NAMES = Object.fromEntries(BASE_T.filter(([, v]) => v[2]).map(([id, v]) => [v[2], id]));   // nombre en football-data -> id de ESPN
const BASE_TIER = { 1: 1640, 2: 1490, 3: 1380 };         // equipos que no están en ese fichero
const es = n => NAME_ES[n] || n;
const norm = s => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set(['real', 'club', 'cf', 'fc', 'cd', 'ud', 'sd', 'rcd', 'ad', 'de', 'la', 'el', 'sad', 'cp', 'ce', 'rc', 'ca', 'atletico', 'deportivo', 'sporting', 'racing']);
const ymd = t => new Date(t).toISOString().slice(0, 10).replace(/-/g, '');
const iso = d => d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8);

async function getJ(url, tries = 3) {
  for (let k = 0; ; k++) {
    try { const r = await fetch(url, { headers: { 'Accept-Encoding': 'gzip' } }); if (!r.ok) throw new Error(r.status + ' ' + url); return await r.json(); }
    catch (e) { if (k >= tries - 1) throw e; await new Promise(z => setTimeout(z, 1500)); }
  }
}
const american = s => { const v = parseFloat(String(s).replace('+', '').trim()); if (!v) return null; return v > 0 ? 1 + v / 100 : 1 + 100 / Math.abs(v); };
function espnOdds(c) {
  const o = (c.odds || [])[0]; if (!o) return null; const m = o.moneyline || {};
  const v = ['home', 'draw', 'away'].map(sd => { const x = ((m[sd] || {}).close || {}).odds; return x == null || x === 'OFF' ? null : american(x); });
  if (v[1] == null && o.drawOdds && o.drawOdds.moneyLine != null) v[1] = american(o.drawOdds.moneyLine);
  return v.every(Boolean) ? { dec: v.map(x => Math.round(x * 100) / 100), p: devig(v), prov: (o.provider || {}).name || 'ESPN' } : null;
}
const NOT_PLAYED = new Set(['STATUS_POSTPONED', 'STATUS_CANCELED', 'STATUS_ABANDONED', 'STATUS_SUSPENDED']);
const scoreOf = x => x == null ? null : typeof x === 'object' ? (x.displayValue ?? x.value) : x;
function evOf(e) {
  const c = e.competitions[0], st = c.status || e.status || {}, ty = st.type || {};
  const H = c.competitors.find(x => x.homeAway === 'home'), A = c.competitors.find(x => x.homeAway === 'away');
  const state = ty.state || (ty.completed ? 'post' : 'pre');
  const pen = H && A && H.shootoutScore != null && A.shootoutScore != null ? [+H.shootoutScore, +A.shootoutScore] : null;
  return { id: e.id, date: e.date, h: H.team.id, a: A.team.id, hn: H.team.displayName, an: A.team.displayName,
    st: NOT_PLAYED.has(ty.name) ? 'pre' : state, stn: ty.name,
    hg: state === 'pre' ? null : +scoreOf(H.score) || 0, ag: state === 'pre' ? null : +scoreOf(A.score) || 0,
    min: state === 'in' ? parseInt(st.displayClock) || 0 : null, hw: !!H.winner, aw: !!A.winner, pen,
    note: (c.notes || []).map(n => n.headline).filter(Boolean).join(' · '), odds: espnOdds(c),
    logos: { [H.team.id]: H.team.logo || (H.team.logos || [{}])[0].href, [A.team.id]: A.team.logo || (A.team.logos || [{}])[0].href } };
}
async function scoreboard(slug, d) { const j = await getJ(`${ESPN}${slug}/scoreboard?dates=${d}`); return (j.events || []).map(evOf); }
async function standings(slug) {
  const j = await getJ(`${ESPN2}${slug}/standings`), es = j.children[0].standings.entries;
  return es.map(e => { const s = Object.fromEntries(e.stats.map(x => [x.name, x.value])); return { id: e.team.id, name: e.team.displayName, short: e.team.shortDisplayName || e.team.displayName, abbr: e.team.abbreviation, logo: (e.team.logos || [{}])[0].href, pj: s.gamesPlayed, pts: s.points, gd: s.pointDifferential }; });
}

// ---- Elo: ClubElo del día; si no responde, Elo propio desde los resultados
// Prueba fetch y, si falla, curl (algunos servidores viejos cortan a Node); el error dice la causa real
async function clubEloText(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'Mozilla/5.0 (simulador-europa robot)' } });
    if (!r.ok) throw new Error('HTTP ' + r.status); return await r.text();
  } catch (e) {
    const why = e.cause ? (e.cause.code || e.cause.message) : e.message;
    try { const { execFileSync } = await import('node:child_process'); return execFileSync('curl', ['-sSfL', '--max-time', '25', url], { encoding: 'utf8', maxBuffer: 2e7 }); }
    catch (e2) { throw new Error(`fetch: ${why} · curl: ${String(e2.stderr || e2.message).trim().slice(0, 160)}`); }
  }
}
async function clubElo(dateStr) {
  const t = await clubEloText(CLUBELO + dateStr), rows = t.trim().split('\n').slice(1).map(l => l.split(','));
  if (rows.length < 100) throw new Error('ClubElo vacío');
  return rows.map(x => ({ club: x[1], country: x[2], level: +x[3], elo: +x[4] }));
}
export function matchElo(name, list) {
  const n = norm(name), al = ELO_ALIAS[n], cands = [al, ...(ELO_ALT[al] || []), n].filter(Boolean);
  for (const c of cands) { const x = list.find(r => norm(r.club) === c); if (x) return x; }
  const tk = n.split(' ').filter(w => !STOP.has(w) && w.length > 2);
  let best = null, bs = 0;
  // vale si todas las palabras de un nombre están en el otro (evita Rayo Majadahonda -> Rayo Vallecano)
  for (const r of list) { const rt = norm(r.club).split(' ').filter(w => !STOP.has(w) && w.length > 2); const s = tk.filter(w => rt.includes(w)).length; if (s && (s === tk.length || s === rt.length) && s > bs) { bs = s; best = r; } }
  return bs ? best : null;
}

// ---- la temporada de LaLiga: calendario completo (por equipo) + directo y cuotas (por día)
// prevLg: lo último publicado de esa liga. El calendario completo (2 consultas por equipo) se relee cada 6 h;
// entre medias basta con el marcador de los días cercanos.
const evFromFix = f => ({ id: f.id, date: f.date, h: f.h, a: f.a, st: f.st, hg: f.hg, ag: f.ag, min: f.min, odds: f.odds ? { p: f.odds, dec: f.dec } : null, oc: f.oc });
async function addClosing(slug, evs, log) {         // pone en cada partido jugado (oc) la cuota de cierre de football-data; si falla, se queda lo que hubiera
  try {
    const rows = await closingOdds(slug, BASE.season), odds = oddsByPair(rows, matchTeams(rows, evs, FD_NAMES)); let n = 0;
    for (const v of evs) { const p = odds.get(v.h + '|' + v.a); if (p) { v.oc = p.map(r4); n++; } }
    log(`${slug}: cuotas de cierre de ${n} de ${evs.length} partidos`);
  } catch (e) { log(`${slug}: sin cuotas de cierre (${e.message})`); }
}
async function leagueData(cfg, now, prevLg, log) {
  const st = await standings(cfg.slug);
  const evs = new Map(); let fresh = false;
  let full = prevLg && prevLg.mv === MODEL_V && prevLg.full && now - Date.parse(prevLg.full) < 6 * 3600e3 && prevLg.fixtures && prevLg.fixtures.length ? prevLg.full : null;
  if (full) for (const f of prevLg.fixtures) evs.set(f.id, evFromFix(f));
  else {
    full = new Date(now).toISOString(); fresh = true;
    for (let i = 0; i < st.length; i += 5) await Promise.all(st.slice(i, i + 5).map(async t => {
      for (const q of ['', '?fixture=true']) {
        try { const j = await getJ(`${ESPN}${cfg.slug}/teams/${t.id}/schedule${q}`); for (const e of j.events || []) { const v = evOf(e); if (!evs.has(v.id) || v.st !== 'pre') evs.set(v.id, { ...evs.get(v.id), ...v }); } } catch (e) { /* un equipo sin calendario no para todo */ }
      }
    }));
  }
  // en vivo y cuotas: ayer, hoy y los 7 días siguientes; también lo que se quedó «en juego» de antes
  const days = new Set(); for (let k = -1; k <= 7; k++) days.add(ymd(now + k * 864e5));
  for (const v of evs.values()) if (v.st === 'in' || (v.st === 'pre' && Date.parse(v.date) < now)) days.add(ymd(Date.parse(v.date)));
  await Promise.all([...days].map(async d => { try { for (const v of await scoreboard(cfg.slug, d)) evs.set(v.id, { ...evs.get(v.id), ...v }); } catch (e) { } }));
  // oc: última cuota vista antes de empezar; ESPN la borra al acabar el partido, así que se conserva de lo ya publicado
  const old = new Map(((prevLg && prevLg.fixtures) || []).map(f => [f.id, f.odds || f.oc]));
  for (const v of evs.values()) v.oc = v.st === 'pre' ? null : old.get(v.id) || v.oc || (v.odds && v.odds.p) || null;
  if (fresh) await addClosing(cfg.slug, [...evs.values()].filter(v => v.st === 'post'), log);   // y las de cierre de muchas casas, que son mejores
  return { st, evs: [...evs.values()], full };
}

async function cupData(cfg) {
  const evs = new Map();
  const dates = new Set();
  for (const rd of cfg.rounds) for (const [a, b] of rd.win) { for (let t = Date.parse(a); t <= Date.parse(b); t += 864e5) dates.add(ymd(t)); }
  await Promise.all([...dates].map(async d => { try { for (const v of await scoreboard(cfg.slug, d)) evs.set(v.id, v); } catch (e) { } }));
  const rounds = cfg.rounds.map((rd, k) => {
    const legs = rd.win.map(([a, b]) => [...evs.values()].filter(v => v.date >= a && v.date <= b + 'T23:59').sort((x, y) => x.date.localeCompare(y.date) || String(x.id).localeCompare(String(y.id))));   // orden fijo: si no, cambia la firma en cada vuelta
    const ties = [];
    for (const e of legs[0] || []) {
      const t = { h: e.h, a: e.a, legs: [e] };
      if (rd.legs === 2) { const back = (legs[1] || []).find(v => v.h === e.a && v.a === e.h); if (back) t.legs.push(back); }
      const last = t.legs[t.legs.length - 1];
      if (rd.legs === 1 && e.st === 'post') t.winner = e.hw ? e.h : e.aw ? e.a : e.hg > e.ag ? e.h : e.hg < e.ag ? e.a : (e.pen ? (e.pen[0] > e.pen[1] ? e.h : e.a) : null);
      if (rd.legs === 2 && t.legs.length === 2 && last.st === 'post') { const A = e.hg + last.ag, B = e.ag + last.hg; t.winner = last.aw ? e.h : last.hw ? e.a : A > B ? e.h : A < B ? e.a : (last.pen ? (last.pen[0] > last.pen[1] ? e.a : e.h) : null); }
      ties.push(t);
    }
    return { name: rd.name, legs: rd.legs, neutral: !!rd.neutral, ties };
  });
  return rounds;
}

const MODEL_V = 3;                                       // subir al cambiar el modelo: obliga a recalcular lo publicado
const sha = o => crypto.createHash('sha1').update(JSON.stringify(o)).digest('hex').slice(0, 16);
const r4 = x => Math.round(x * 1e4) / 1e4;
const madridDay = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date(t));

// prev = { laliga, premier, …, copa } (lo último publicado) para conservar el historial y no recalcular si nada cambió
// pEps = { ESP: prob, ENG: prob, … } de ganar la plaza extra de Champions (de sim-eps.json)
export async function runNacional({ prev = {}, pEps = {}, N = 40000, force = false, log = console.log, only = null } = {}) {
  const now = Date.now(), C = CFG.copa, out = {};
  const keys = Object.keys(LEAGUES).filter(k => !only || only.includes(k));
  const LD = {}, SEG = {};
  await Promise.all(keys.map(async k => { try { LD[k] = await leagueData(LEAGUES[k], now, prev[k], log); } catch (e) { log(`${LEAGUES[k].name}: ESPN falló (${e.message})`); } }));
  await Promise.all(keys.map(async k => { SEG[k] = await standings(LEAGUES[k].second).catch(() => []); }));
  const rounds = await cupData(C);
  const tierOf = {};
  for (const k of keys) { for (const t of (SEG[k] || [])) tierOf[t.id] = 2; for (const t of ((LD[k] || {}).st || [])) tierOf[t.id] = 1; }
  const tier = id => tierOf[id] || 3;
  const cupTeams = new Map();
  for (const rd of rounds) for (const t of rd.ties) for (const e of t.legs) { cupTeams.set(e.h, { id: e.h, name: e.hn, logo: e.logos[e.h], country: 'ESP' }); cupTeams.set(e.a, { id: e.a, name: e.an, logo: e.logos[e.a], country: 'ESP' }); }
  const all = new Map(cupTeams);
  for (const k of keys) for (const t of ((LD[k] || {}).st || [])) all.set(t.id, { id: t.id, name: t.name, country: LEAGUES[k].country });

  // ---- Elo: ClubElo (todos los países de una vez) o propio
  let eloSrc = 'ClubElo', eloDate = madridDay(now), eloList = null;
  try { eloList = await clubElo(eloDate); } catch (e) { log('ClubElo no responde: ' + e.message + ' · uso Elo propio'); eloSrc = 'propio'; }
  const elo = {}, eloMiss = [];
  if (eloList) {
    for (const [id, t] of all) {
      const lst = eloList.filter(r => r.country === t.country), lv2 = lst.filter(r => r.level === 2).map(r => r.elo), low = lv2.length ? Math.min(...lv2) - 100 : 1350;
      const m = matchElo(t.name, lst); if (m) elo[id] = Math.round(m.elo); else { elo[id] = Math.round(low); eloMiss.push(t.name); }
    }
  } else {
    const games = [], start = Object.fromEntries([...all.keys()].map(id => [id, ELO_BASE[id] ?? BASE_TIER[tier(id)]]));
    for (const k of keys) for (const v of ((LD[k] || {}).evs || [])) if (v.st === 'post') games.push({ h: v.h, a: v.a, hg: v.hg, ag: v.ag, date: v.date, p: v.oc });
    // los de Segunda que siguen en la Copa: sus partidos de liga de esta temporada
    const seen = new Map();
    await Promise.all([...cupTeams.keys()].filter(id => tier(id) === 2).map(async id => {
      const j = await getJ(`${ESPN}${LEAGUES.laliga.second}/teams/${id}/schedule`).catch(() => ({}));
      for (const v of (j.events || []).map(evOf)) if (v.st === 'post' && !seen.has(v.id)) { seen.set(v.id, v); for (const x of [v.h, v.a]) start[x] ??= ELO_BASE[x] ?? BASE_TIER[2]; }
    }));
    if (seen.size) await addClosing(LEAGUES.laliga.second, [...seen.values()], log);
    for (const v of seen.values()) games.push({ h: v.h, a: v.a, hg: v.hg, ag: v.ag, date: v.date, p: v.oc });
    for (const rd of rounds) for (const t of rd.ties) for (const e of t.legs) if (e.st === 'post') games.push({ h: e.h, a: e.a, hg: e.hg, ag: e.ag, date: e.date, neutral: rd.neutral });
    const own = ownElo(start, games);
    for (const id of all.keys()) elo[id] = Math.round(own[id]);
  }
  if (eloMiss.length) log('Sin Elo en ClubElo (uso la base de su categoría): ' + eloMiss.join(', '));
  // corrección por el mercado: cuotas de los partidos pendientes de liga y copa
  const mkt = [];
  for (const k of keys) for (const v of ((LD[k] || {}).evs || [])) if (v.st === 'pre' && v.odds) mkt.push({ h: v.h, a: v.a, p: v.odds.p });   // las de los ya jugados cuentan en el Elo propio
  rounds.forEach(rd => rd.ties.forEach(t => t.legs.forEach(e => { if (e.st === 'pre' && e.odds) mkt.push({ h: e.h, a: e.a, p: e.odds.p, neutral: rd.neutral }); })));
  const elo0 = { ...elo }, M = marketElo(elo0, mkt);
  Object.assign(elo, M.elo);
  const nMkt = ids => mkt.filter(g => ids.has(g.h) || ids.has(g.a)).length;   // cuántas cuotas tocan a estos equipos
  if (M.n) log(`Elo corregido con las cuotas de ${M.n} partidos`);

  // ---- Copa del Rey
  const eloMktC = nMkt(new Set(cupTeams.keys()));
  const cTeams = [...cupTeams.values()].map(t => ({ code: t.id, name: es(t.name), elo: elo[t.id], elo0: elo0[t.id], tier: tier(t.id), logo: t.logo }));
  const Cin = { teams: cTeams, rounds: rounds.map(rd => ({ ...rd, ties: rd.ties.map(t => ({ h: t.h, a: t.a, winner: t.winner || null, legs: t.legs.map(e => ({ st: e.st, hg: e.hg, ag: e.ag, min: e.min, pen: e.pen, date: e.date, odds: e.odds && e.odds.p })) })) })) };
  const cSig = sha({ Cin, eloSrc, eloMkt: eloMktC, mv: MODEL_V });
  let copa = prev.copa;
  if (cTeams.length && (force || !copa || copa.sig !== cSig)) {
    const S = simCup(Cin, { N });
    copa = { v: 1, sig: cSig, ts: new Date(now).toISOString(), name: C.name, eloSrc, eloDate, eloMkt: eloMktC, N: S.N, teams: cTeams.map((t, i) => ({ ...t, reach: S.teams[i].reach.map(r4) })),
      rounds: rounds.map(rd => ({ name: rd.name, legs: rd.legs, neutral: rd.neutral, ties: rd.ties.map(t => ({ h: t.h, a: t.a, winner: t.winner || null, ph: r4((S.ties.find(x => x.h === t.h && x.a === t.a) || { ph: t.winner ? +(t.winner === t.h) : NaN }).ph),
        legs: t.legs.map(e => ({ id: e.id, date: e.date, st: e.st, hg: e.hg, ag: e.ag, min: e.min, pen: e.pen, note: e.note, odds: e.odds })) })) })),
      r1: S.r1, champ: Object.fromEntries(Object.entries(S.champ).map(([k, v]) => [k, r4(v)])) };
    log(`Copa del Rey: ${S.N} simulaciones · favorito ${(() => { const b = copa.teams.slice().sort((a, b) => b.reach[4] - a.reach[4])[0]; return b ? b.name + ' ' + (b.reach[4] * 100).toFixed(1) + '%' : '-'; })()}`);
  }
  out.copa = copa;

  // ---- ligas
  for (const key of keys) {
    const L = LEAGUES[key], ld = LD[key]; if (!ld) { out[key] = prev[key] || null; continue; }
    const played = {}; for (const v of ld.evs) if (v.st === 'post') for (const [t, x, y] of [[v.h, v.hg, v.ag], [v.a, v.ag, v.hg]]) { const q = played[t] ??= { pj: 0, pts: 0 }; q.pj++; q.pts += x > y ? 3 : x === y ? 1 : 0; }
    // sanción de puntos: lo que falta en la clasificación oficial con los mismos partidos jugados
    const anyLive = ld.evs.some(v => v.st === 'in'), old = Object.fromEntries(((prev[key] || {}).teams || []).map(t => [t.code, t.ded || 0]));
    const ded = t => { const q = played[t.id] || { pj: 0, pts: 0 }; return !anyLive && q.pj === t.pj ? Math.max(0, q.pts - t.pts) : old[t.id] || 0; };
    const teams = ld.st.map(t => ({ ded: ded(t), code: t.id, name: es(t.name), short: t.short, abbr: t.abbr, logo: t.logo, elo: elo[t.id], elo0: elo0[t.id] }));
    const fixtures = ld.evs.filter(v => teams.some(t => t.code === v.h) && teams.some(t => t.code === v.a))
      .map(v => ({ id: v.id, date: v.date, h: v.h, a: v.a, st: v.st, hg: v.hg, ag: v.ag, min: v.min, odds: v.odds && v.st !== 'post' ? v.odds.p : null, dec: v.odds && v.st !== 'post' ? v.odds.dec : null, oc: v.oc || undefined }))
      .sort((x, y) => x.date.localeCompare(y.date));
    const Lg = { teams, fixtures, rules: L.rules, prm: { G: L.G } }, eloMkt = nMkt(new Set(teams.map(t => t.code)));
    const cupP = L.cup === 'copa' && copa && copa.champ ? copa.champ : null;
    const pe = pEps && pEps[L.country] != null ? pEps[L.country] : (prev[key] && prev[key].pEps) || 0;
    const extra = { pEps: pe, cup: cupP };
    const lSig = sha({ fixtures: fixtures.map(f => [f.id, f.st, f.hg, f.ag, f.min && Math.floor(f.min / 5), f.odds && f.odds.map(x => x.toFixed(2))]), elo: teams.map(t => [t.elo, t.ded]), extra, r: L.rules, G: L.G, aviso: L.aviso, mv: MODEL_V });
    let lg = prev[key];
    if (force || !lg || lg.sig !== lSig) {
      const t0 = Date.now(), S = simLeague(Lg, extra, { N }, { watch: 12 });
      const lt = likelyTable(Lg), sc = schedule(Lg), mp = matchProbs(Lg);
      const dec = ['champ', 'ucl', 'eur', 'rel'].map((k, g) => decisive(S, g).slice(0, 3).map(d => ({ h: d.h, a: d.a, date: d.date, swing: r4(d.swing), who: d.who >= 0 ? teams[d.who].code : null })));
      const live = fixtures.some(f => f.st === 'in');
      // historial diario; empieza de cero al cambiar el modelo, para no pintar un salto que no viene de los resultados (una foto por día de Madrid, la última del día gana) para la evolución
      const day = madridDay(now), hist = ((lg && lg.mv === MODEL_V && lg.hist) || []).filter(h => h.d !== day);
      hist.push({ d: day, t: Object.fromEntries(S.teams.map(t => [t.code, [r4(t.champ), r4(t.ucl), r4(t.eur), r4(t.rel), Math.round(t.xp * 10) / 10]])) });
      while (hist.length > 400) hist.shift();
      lg = { v: 1, mv: MODEL_V, key, sig: lSig, ts: new Date(now).toISOString(), full: ld.full, name: L.name, country: L.country, rules: L.rules, prm: Lg.prm, aviso: L.aviso || null, eloSrc, eloDate, eloMkt, N: S.N, secs: (Date.now() - t0) / 1000, live, pEps: pe,
        cup: cupP,
        teams: teams.map((t, i) => { const s = S.teams[i], c = sc[i]; return { ...t, xp: Math.round(s.xp * 10) / 10, xgd: Math.round(s.xgd * 10) / 10, pos: s.pos.map(r4), best: s.best,
          champ: r4(s.champ), ucl: r4(s.ucl), uel: r4(s.uel), uecl: r4(s.uecl), eur: r4(s.eur), rel: r4(s.rel), po: r4(s.po), left: c.left, opp: Math.round(c.opp), xpLeft: Math.round(c.xpLeft * 10) / 10 }; }),
        fixtures, mp: mp.map(m => ({ h: m.h, a: m.a, p: m.p.map(r4), src: m.src })),
        thr: S.thr, watch: S.watch.map(w => ({ h: w.h, a: w.a, date: w.date, n: w.n.map(r4), by: w.by.map(b => b && b.map(x => x.map(r4))) })), dec,
        likely: lt.table.map(r => ({ t: teams[r.t].code, pts: r.pts, gf: r.gf, ga: r.ga })), hist };
      log(`${L.name}: ${S.N} simulaciones en ${lg.secs.toFixed(1)} s · Elo ${eloSrc} · líder ${tableNow(Lg)[0] ? teams[tableNow(Lg)[0].t].name : '-'}`);
    }
    out[key] = lg;
  }
  return out;
}

// prueba local: node robot/nacional.mjs  (escribe en OUT_DIR, por defecto web/datos)
if (import.meta.url === `file://${process.argv[1]}`) {
  const fs = await import('node:fs'), path = await import('node:path');
  const dir = process.env.OUT_DIR || 'web/datos'; fs.mkdirSync(dir, { recursive: true });
  const rd = f => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { return null; } };
  const prev = Object.fromEntries([...Object.keys(LEAGUES), 'copa'].map(k => [k, rd(`nac-${k}.json`)]));
  const o = await runNacional({ prev, pEps: process.env.P_EPS ? JSON.parse(process.env.P_EPS) : {}, N: +(process.env.N || 40000), force: true });
  for (const [k, v] of Object.entries(o)) if (v) fs.writeFileSync(path.join(dir, `nac-${k}.json`), JSON.stringify(v));
  console.log('Escrito en', dir);
}
