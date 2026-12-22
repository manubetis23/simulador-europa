// Ligas y copas nacionales: LaLiga, Premier, Serie A, Bundesliga y Ligue 1, y sus copas.
// Lee ESPN (calendario, resultados, directo y cuotas de DraftKings) y ClubElo (Elo de cada equipo),
// simula con web/nac/motor.js (el mismo código que usa la web) y devuelve datos/nac-<liga>.json y datos/nac-<copa>.json.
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
  premier: { G: 2.9, slug: 'eng.1', name: 'Premier League', country: 'ENG', second: 'eng.2', lower: ['eng.3', 'eng.4', 'eng.5'], rules: { ucl: 4, uel: 1, uecl: 1, rel: 3, po: 0, tb: 'gd', cupUel: true }, cup: 'facup',
    aviso: 'El Manchester City está condenado por incumplir las normas financieras y ha recurrido. La sanción no se conoce, puede ser una resta de puntos muy grande y estas probabilidades no la incluyen.' },
  seriea: { G: 2.6, slug: 'ita.1', name: 'Serie A', country: 'ITA', second: 'ita.2', rules: { ucl: 4, uel: 1, uecl: 1, rel: 3, po: 0, tb: 'h2h', decider: true, cupUel: true }, cup: 'coppa' },
  bundesliga: { G: 3.2, slug: 'ger.1', name: 'Bundesliga', country: 'GER', second: 'ger.2', rules: { ucl: 4, uel: 1, uecl: 1, rel: 2, po: 1, tb: 'gd', cupUel: true }, cup: 'pokal' },
  ligue1: { G: 2.85, slug: 'fra.1', name: 'Ligue 1', country: 'FRA', second: 'fra.2', rules: { ucl: 4, uel: 1, uecl: 1, rel: 2, po: 1, tb: 'gdh2h', cupUel: true }, cup: 'cdf' },
};
// Copas: rondas desde la primera que se sigue, con una ventana de fechas (UTC) por partido; los partidos se leen de ESPN día a día.
// home = regla de campo en las rondas por sortear (ver simCup); et = false: empate, penaltis sin prórroga.
// fixed = cuadro fijo: [local, visitante] con el id de ESPN, {w: id} = ganador del cruce de la ronda anterior en el que juega ese equipo,
// o {t: i} = ganador del cruce i de la ronda anterior. tiers = nombre de cada categoría (la última es «el resto»); base = Elo de «el resto».
const W = (a, b) => [a, b];
export const CUPS = {
  copa: { slug: 'esp.copa_del_rey', name: 'Copa del Rey', country: 'ESP', league: 'laliga', home: { gap: 1 },
    desc: 'Las rondas sin sortear se sortean en cada simulación, con la regla de la Copa: juega en casa el de categoría inferior.',
    fmt: 'A partido único hasta cuartos, con prórroga y penaltis; semifinales a ida y vuelta; final en La Cartuja.',
    tiers: ['Primera', 'Segunda', 'RFEF'], short: ['', '2.ª', 'RFEF'],
    rounds: [
      { name: 'Octavos', legs: 1, win: [W('2027-01-04', '2027-01-09')] },
      { name: 'Cuartos', legs: 1, win: [W('2027-01-11', '2027-01-16')] },
      { name: 'Semifinales', legs: 2, win: [W('2027-02-08', '2027-02-13'), W('2027-03-01', '2027-03-06')] },
      { name: 'Final', legs: 1, neutral: true, win: [W('2027-04-22', '2027-04-26')] },
    ] },
  facup: { slug: 'eng.fa', name: 'FA Cup', country: 'ENG', league: 'premier', home: { gap: 99 },
    desc: 'Las rondas sin sortear se sortean en cada simulación, como en la FA Cup: sorteo libre y juega en casa el primero que sale.',
    fmt: 'Todo a partido único y sin repetición: prórroga y penaltis. Semifinales y final en Wembley.',
    tiers: ['Premier', 'Championship', 'League One', 'League Two', 'National League', 'Inferior'], short: ['', 'Champ.', 'L1', 'L2', 'NL', 'Inf.'], base: 1140,
    rounds: [
      { name: 'Tercera ronda', legs: 1, win: [W('2027-01-05', '2027-01-27')] },
      { name: 'Cuarta ronda', legs: 1, win: [W('2027-01-28', '2027-02-27')] },
      { name: 'Octavos', legs: 1, win: [W('2027-02-28', '2027-03-21')] },
      { name: 'Cuartos', legs: 1, win: [W('2027-03-22', '2027-04-17')] },
      { name: 'Semifinales', legs: 1, neutral: true, win: [W('2027-04-18', '2027-05-08')] },
      { name: 'Final', legs: 1, neutral: true, win: [W('2027-05-09', '2027-05-31')] },
    ] },
  coppa: { slug: 'ita.coppa_italia', name: 'Coppa Italia', country: 'ITA', league: 'seriea',
    desc: 'Cuadro fijo desde octavos: ya se sabe quién se cruza con quién hasta la final.',
    fmt: 'Octavos y cuartos a partido único (empate a los 90: penaltis); semifinales a ida y vuelta; final en el Olímpico de Roma, con prórroga.',
    tiers: ['Serie A', 'Serie B', 'Serie C'], short: ['', 'B', 'C'],
    rounds: [
      { name: 'Octavos', legs: 1, et: false, win: [W('2026-11-25', '2027-01-31')] },
      // cuadro oficial: Inter-Bologna; Milan/Monza-Cremonese; Roma/Verona-Juventus; Atalanta/Udinese-Fiorentina; semis 1.º con 2.º y 3.º con 4.º
      { name: 'Cuartos', legs: 1, et: false, win: [W('2027-02-01', '2027-02-25')], fixed: [['110', '107'], [{ w: '103' }, '4050'], [{ w: '104' }, '111'], [{ w: '105' }, { w: '109' }]] },
      { name: 'Semifinales', legs: 2, et: false, win: [W('2027-02-26', '2027-03-31'), W('2027-04-01', '2027-05-05')], fixed: [[{ t: 0 }, { t: 1 }], [{ t: 2 }, { t: 3 }]] },
      { name: 'Final', legs: 1, neutral: true, win: [W('2027-05-06', '2027-05-31')], fixed: [[{ t: 0 }, { t: 1 }]] },
    ] },
  pokal: { slug: 'ger.dfb_pokal', name: 'DFB-Pokal', country: 'GER', league: 'bundesliga', home: { gap: 1, min: 3 },
    desc: 'Las rondas sin sortear se sortean en cada simulación: juega en casa el primero que sale, salvo que el otro sea de 3. Liga o inferior.',
    fmt: 'Todo a partido único, con prórroga y penaltis. Final en Berlín.',
    tiers: ['Bundesliga', '2. Bundesliga', '3. Liga o inferior'], short: ['', '2. BL', '3. Liga'],
    rounds: [
      { name: 'Cuartos', legs: 1, win: [W('2027-01-25', '2027-03-10')] },
      { name: 'Semifinales', legs: 1, win: [W('2027-03-11', '2027-05-10')] },
      { name: 'Final', legs: 1, neutral: true, win: [W('2027-05-11', '2027-06-10')] },
    ] },
  cdf: { slug: 'fra.coupe_de_france', name: 'Coupe de France', country: 'FRA', league: 'ligue1', home: { gap: 2 },
    desc: 'Las rondas sin sortear se sortean en cada simulación: juega en casa el primero que sale, salvo que el otro esté dos categorías o más por debajo.',
    fmt: 'Todo a partido único. Empate a los 90: penaltis, sin prórroga (solo la final la tiene). Final en el Stade de France.',
    tiers: ['Ligue 1', 'Ligue 2', 'National o inferior'], short: ['', 'L2', 'Nat.'], base: 1320,
    rounds: [
      { name: 'Treintaidosavos', legs: 1, et: false, win: [W('2026-12-15', '2026-12-23')] },
      { name: 'Dieciseisavos', legs: 1, et: false, win: [W('2027-01-05', '2027-01-25')] },
      { name: 'Octavos', legs: 1, et: false, win: [W('2027-01-26', '2027-02-20')] },
      { name: 'Cuartos', legs: 1, et: false, win: [W('2027-02-21', '2027-03-20')] },
      { name: 'Semifinales', legs: 1, et: false, win: [W('2027-03-21', '2027-04-30')] },
      { name: 'Final', legs: 1, neutral: true, win: [W('2027-05-01', '2027-05-31')] },
    ] },
};
export const CFG = CUPS;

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
  'FC Augsburg': 'Augsburgo', 'Eintracht Frankfurt': 'Eintracht', 'SV Darmstadt 98': 'Darmstadt', 'Queens Park Rangers': 'QPR', 'Milton Keynes Dons': 'MK Dons', 'West Bromwich Albion': 'West Brom',
  'Sheffield United': 'Sheffield Utd', 'Stade de Reims': 'Reims', 'Racing Besancon': 'Besançon', 'Nimes': 'Nîmes', 'Hellas Verona': 'Verona', 'US Marseille Endoume': 'Marseille Endoume', 'Paris Saint-Germain': 'PSG', 'Marseille': 'Marsella', 'AS Monaco': 'Mónaco', 'Stade Rennais': 'Rennes',
  'AJ Auxerre': 'Auxerre', 'Le Havre AC': 'Le Havre', 'Nice': 'Niza', 'Strasbourg': 'Estrasburgo', 'Toulouse': 'Toulouse' };
// Elo de cada equipo al empezar la temporada (robot/elo-base.mjs lo calcula una vez al año)
const BASE = JSON.parse(fs.readFileSync(new URL('./elo-base.json', import.meta.url), 'utf8')), BASE_T = Object.entries(BASE).filter(([k]) => k[0] === 't').map(([k, v]) => [k.slice(1), v]);
const ELO_BASE = Object.fromEntries(BASE_T.map(([id, v]) => [id, v[0]]));
const FD_NAMES = Object.fromEntries(BASE_T.filter(([, v]) => v[2]).map(([id, v]) => [v[2], id]));   // nombre en football-data -> id de ESPN
const BASE_TIER = { 1: 1640, 2: 1490, 3: 1380, 4: 1290, 5: 1210, 6: 1140 };   // equipos que no están en ese fichero, por categoría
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

// ---- una copa: partidos de ESPN de las ventanas de cada ronda. Todos los días de las ventanas cada 6 h (prev.ev guarda lo leído);
// entre medias, solo ayer, hoy, la semana siguiente y lo que se quedó en juego.
const isTBD = n => /^TBD\b/i.test(String(n || ''));
function tieWinner(legs, two) {
  const e = legs[0], last = legs[legs.length - 1];
  if (!two && e.st === 'post') return e.hw ? e.h : e.aw ? e.a : e.hg > e.ag ? e.h : e.hg < e.ag ? e.a : (e.pen ? (e.pen[0] > e.pen[1] ? e.h : e.a) : null);
  if (two && legs.length === 2 && last.st === 'post') { const A = e.hg + last.ag, B = e.ag + last.hg; return last.aw ? e.h : last.hw ? e.a : A > B ? e.h : A < B ? e.a : (last.pen ? (last.pen[0] > last.pen[1] ? e.a : e.h) : null); }
  return null;
}
async function cupData(cfg, now, prev) {
  const evs = new Map(), days = new Set();
  let full = prev && prev.mv === MODEL_V && prev.full && now - Date.parse(prev.full) < 6 * 3600e3 && prev.ev ? prev.full : null;
  if (full) for (const v of prev.ev) evs.set(v.id, v);
  else { full = new Date(now).toISOString(); for (const rd of cfg.rounds) for (const [a, b] of rd.win) for (let t = Date.parse(a); t <= Date.parse(b); t += 864e5) days.add(ymd(t)); }
  for (let k = -1; k <= 7; k++) days.add(ymd(now + k * 864e5));
  for (const v of evs.values()) if (v.st === 'in' || (v.st === 'pre' && Date.parse(v.date) < now)) days.add(ymd(Date.parse(v.date)));
  const dl = [...days];
  for (let i = 0; i < dl.length; i += 15) await Promise.all(dl.slice(i, i + 15).map(async d => { try { for (const v of await scoreboard(cfg.slug, d)) evs.set(v.id, v); } catch (e) { } }));
  const inW = (v, [a, b]) => v.date >= a && v.date <= b + 'T23:59';
  const ev = [...evs.values()].filter(v => cfg.rounds.some(rd => rd.win.some(w => inW(v, w))));
  const rounds = [];
  cfg.rounds.forEach((rd, k) => {
    const legs = rd.win.map(w => ev.filter(v => inW(v, w)).sort((x, y) => x.date.localeCompare(y.date) || String(x.id).localeCompare(String(y.id))));   // orden fijo: si no, cambia la firma en cada vuelta
    const prevR = rounds[k - 1], two = rd.legs === 2;
    const sideOf = sp => {
      if (typeof sp === 'string') return { id: sp };
      const i = sp.t != null ? sp.t : prevR ? prevR.ties.findIndex(t => t.h === sp.w || t.a === sp.w) : -1;
      const pt = prevR && prevR.ties[i];
      return { id: pt && pt.winner ? pt.winner : null, f: i };
    };
    const ties = [];
    if (rd.fixed) {
      for (const [H, A] of rd.fixed) {
        const h = sideOf(H), a = sideOf(A), t = { h: h.id, a: a.id, hf: h.id ? undefined : h.f, af: a.id ? undefined : a.f, legs: [] };
        const ids = [t.h, t.a].filter(Boolean), fits = v => { const k2 = [v.h, v.a].filter((x, j) => !isTBD(j ? v.an : v.hn)); return k2.length && k2.every(x => ids.includes(x)); };
        const e0 = (legs[0] || []).find(fits);
        if (e0) { if (!isTBD(e0.hn) && !isTBD(e0.an)) { if (e0.h !== t.h) { [t.hf, t.af] = [t.af, t.hf]; } t.h = e0.h; t.a = e0.a; } t.legs.push(e0); }
        if (two && e0) { const e1 = (legs[1] || []).find(v => fits(v) && v.h !== e0.h); if (e1) t.legs.push(e1); }
        if (t.h && t.a && t.legs.length && t.legs.every(e => !isTBD(e.hn) && !isTBD(e.an))) t.winner = tieWinner(t.legs, two);
        else t.legs = t.h && t.a ? t.legs : [];
        ties.push(t);
      }
    } else {
      let first = legs[0] || [];
      // un hueco «TBD» y un solo ganador de la ronda anterior sin cruce: es él (ESPN a veces tarda en ponerlo)
      const tb = first.filter(v => isTBD(v.hn) || isTBD(v.an));
      if (tb.length && prevR) {
        const seen = new Set(first.flatMap(v => [isTBD(v.hn) ? null : v.h, isTBD(v.an) ? null : v.a]));
        const left = prevR.ties.map(t => t.winner).filter(w => w && !seen.has(w));
        if (tb.length === 1 && left.length === 1 && !(isTBD(tb[0].hn) && isTBD(tb[0].an))) {
          const v = tb[0], pt = prevR.ties.find(t => t.winner === left[0]), e = pt.legs[pt.legs.length - 1], nm = e.h === left[0] ? e.hn : e.an, lg = e.logos && e.logos[left[0]];
          const nv = isTBD(v.hn) ? { ...v, h: left[0], hn: nm, logos: { ...v.logos, [left[0]]: lg } } : { ...v, a: left[0], an: nm, logos: { ...v.logos, [left[0]]: lg } };
          first = first.map(x => x === v ? nv : x);
        } else first = first.filter(v => !tb.includes(v));
      } else first = first.filter(v => !tb.includes(v));
      for (const e of first) {
        const t = { h: e.h, a: e.a, legs: [e] };
        if (two) { const back = (legs[1] || []).find(v => v.h === e.a && v.a === e.h); if (back) t.legs.push(back); }
        t.winner = tieWinner(t.legs, two);
        ties.push(t);
      }
    }
    rounds.push({ name: rd.name, legs: rd.legs, neutral: !!rd.neutral, et: rd.et !== false, ties });
  });
  return { rounds, full, ev };
}

const MODEL_V = 4;                                       // subir al cambiar el modelo: obliga a recalcular lo publicado
const sha = o => crypto.createHash('sha1').update(JSON.stringify(o)).digest('hex').slice(0, 16);
const r4 = x => Math.round(x * 1e4) / 1e4;
const madridDay = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date(t));

// prev = { laliga, premier, …, copa, facup, … } (lo último publicado) para conservar el historial y no recalcular si nada cambió
// pEps = { ESP: prob, ENG: prob, … } de ganar la plaza extra de Champions (de sim-eps.json)
export async function runNacional({ prev = {}, pEps = {}, N = 40000, force = false, log = console.log, only = null } = {}) {
  const now = Date.now(), out = {};
  const keys = Object.keys(LEAGUES).filter(k => !only || only.includes(k));
  const ckeys = Object.keys(CUPS).filter(c => keys.includes(CUPS[c].league));
  const LD = {}, SEG = {}, CD = {};
  await Promise.all(keys.map(async k => { try { LD[k] = await leagueData(LEAGUES[k], now, prev[k], log); } catch (e) { log(`${LEAGUES[k].name}: ESPN falló (${e.message})`); } }));
  // categorías inferiores de cada país (para la regla de campo y el Elo de partida en las copas)
  await Promise.all(keys.map(async k => { const L = LEAGUES[k]; SEG[k] = await Promise.all([L.second, ...(L.lower || [])].map(sl => standings(sl).catch(() => []))); }));
  await Promise.all(ckeys.map(async c => { try { CD[c] = await cupData(CUPS[c], now, prev[c]); } catch (e) { log(`${CUPS[c].name}: ESPN falló (${e.message})`); } }));
  const tierOf = {}, slugOf = {};
  for (const k of keys) {
    const L = LEAGUES[k], sl = [L.second, ...(L.lower || [])];
    (SEG[k] || []).forEach((st, j) => { for (const t of st) { tierOf[t.id] = j + 2; slugOf[t.id] = sl[j]; } });
    for (const t of ((LD[k] || {}).st || [])) { tierOf[t.id] = 1; slugOf[t.id] = L.slug; }
  }
  const nLev = c => 2 + [LEAGUES[CUPS[c].league].second, ...(LEAGUES[CUPS[c].league].lower || [])].length;   // categoría de «el resto»
  const cupTeams = {}, cupOf = {};
  for (const c of ckeys) {
    const m = cupTeams[c] = new Map(), cty = CUPS[c].country;
    for (const rd of (CD[c] || { rounds: [] }).rounds) for (const t of rd.ties) for (const e of t.legs) for (const [id, nm] of [[e.h, e.hn], [e.a, e.an]]) if (id && !isTBD(nm) && (id === t.h || id === t.a)) { m.set(id, { id, name: nm, logo: e.logos[id], country: cty }); cupOf[id] = c; }
  }
  const tier = id => tierOf[id] || (cupOf[id] ? nLev(cupOf[id]) : 3);
  const baseOf = id => ELO_BASE[id] ?? (tierOf[id] || !cupOf[id] || CUPS[cupOf[id]].base == null ? BASE_TIER[Math.min(6, tier(id))] : CUPS[cupOf[id]].base);
  const all = new Map();
  for (const c of ckeys) for (const [id, t] of cupTeams[c]) all.set(id, t);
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
    const games = [], start = Object.fromEntries([...all.keys()].map(id => [id, baseOf(id)]));
    for (const k of keys) for (const v of ((LD[k] || {}).evs || [])) if (v.st === 'post') games.push({ h: v.h, a: v.a, hg: v.hg, ag: v.ag, date: v.date, p: v.oc });
    // los de categorías inferiores que siguen en alguna copa: sus partidos de liga de esta temporada (se releen con el calendario de la copa, cada 6 h)
    for (const c of ckeys) {
      const cd = CD[c]; if (!cd) continue;
      let eg = prev[c] && prev[c].mv === MODEL_V && prev[c].full === cd.full && prev[c].eg;
      if (!eg) {
        const seen = new Map(), bySlug = {};
        await Promise.all([...cupTeams[c].keys()].filter(id => tierOf[id] > 1).map(async id => {
          const j = await getJ(`${ESPN}${slugOf[id]}/teams/${id}/schedule`).catch(() => ({}));
          for (const v of (j.events || []).map(evOf)) if (v.st === 'post' && !seen.has(v.id)) { seen.set(v.id, v); (bySlug[slugOf[id]] ??= []).push(v); }
        }));
        for (const [sl, vs] of Object.entries(bySlug)) await addClosing(sl, vs, log);
        eg = [...seen.values()].map(v => [v.h, v.a, v.hg, v.ag, v.date, v.oc ? v.oc.map(r4) : null]);
      }
      CD[c].eg = eg;
      for (const [h, a, hg, ag, date, p] of eg) { for (const x of [h, a]) start[x] ??= baseOf(x); games.push({ h, a, hg, ag, date, p: p || undefined }); }
      for (const rd of cd.rounds) for (const t of rd.ties) for (const e of t.legs) if (e.st === 'post' && t.h && t.a) games.push({ h: e.h, a: e.a, hg: e.hg, ag: e.ag, date: e.date, neutral: rd.neutral });
    }
    const own = ownElo(start, games);
    for (const id of all.keys()) elo[id] = Math.round(own[id]);
  }
  if (eloMiss.length) log('Sin Elo en ClubElo (uso la base de su categoría): ' + eloMiss.join(', '));
  // corrección por el mercado: cuotas de los partidos pendientes de liga y copa
  const mkt = [];
  for (const k of keys) for (const v of ((LD[k] || {}).evs || [])) if (v.st === 'pre' && v.odds) mkt.push({ h: v.h, a: v.a, p: v.odds.p });   // las de los ya jugados cuentan en el Elo propio
  for (const c of ckeys) for (const rd of (CD[c] || { rounds: [] }).rounds) rd.ties.forEach(t => t.h && t.a && t.legs.forEach(e => { if (e.st === 'pre' && e.odds) mkt.push({ h: e.h, a: e.a, p: e.odds.p, neutral: rd.neutral }); }));
  const elo0 = { ...elo }, M = marketElo(elo0, mkt);
  Object.assign(elo, M.elo);
  const nMkt = ids => mkt.filter(g => ids.has(g.h) || ids.has(g.a)).length;   // cuántas cuotas tocan a estos equipos
  if (M.n) log(`Elo corregido con las cuotas de ${M.n} partidos`);

  // ---- copas
  for (const c of ckeys) {
    const C = CUPS[c], cd = CD[c]; if (!cd) { out[c] = prev[c] || null; continue; }
    const rounds = cd.rounds, eloMktC = nMkt(new Set(cupTeams[c].keys()));
    const cTeams = [...cupTeams[c].values()].map(t => ({ code: t.id, name: es(t.name), elo: elo[t.id], elo0: elo0[t.id], tier: tier(t.id), logo: t.logo }));
    const Cin = { teams: cTeams, home: C.home, rounds: rounds.map(rd => ({ ...rd, ties: rd.ties.map(t => ({ h: t.h, a: t.a, hf: t.hf, af: t.af, winner: t.winner || null, legs: t.legs.map(e => ({ st: e.st, hg: e.hg, ag: e.ag, min: e.min, pen: e.pen, date: e.date, odds: e.odds && e.odds.p })) })) })) };
    const cSig = sha({ Cin, eloSrc, eloMkt: eloMktC, mv: MODEL_V });
    let cp = prev[c];
    if (cTeams.length && (force || !cp || cp.sig !== cSig)) {
      const S = simCup(Cin, { N });
      cp = { v: 1, mv: MODEL_V, key: c, sig: cSig, ts: new Date(now).toISOString(), name: C.name, country: C.country, league: C.league, desc: C.desc, fmt: C.fmt, tiers: C.tiers, short: C.short,
        eloSrc, eloDate, eloMkt: eloMktC, N: S.N, teams: cTeams.map((t, i) => ({ ...t, reach: S.teams[i].reach.map(r4) })),
        rounds: rounds.map((rd, k) => ({ name: rd.name, legs: rd.legs, neutral: rd.neutral, et: rd.et, ties: rd.ties.map((t, i) => ({ h: t.h, a: t.a, hf: t.hf, af: t.af, winner: t.winner || null,
          ph: r4((S.ties.find(x => x.round === k && x.i === i) || { ph: t.winner ? +(t.winner === t.h) : NaN }).ph),
          legs: t.legs.map(e => ({ id: e.id, date: e.date, st: e.st, hg: e.hg, ag: e.ag, min: e.min, pen: e.pen, note: e.note, odds: e.odds })) })) })),
        r1: S.r1, champ: Object.fromEntries(Object.entries(S.champ).map(([k, v]) => [k, r4(v)])) };
      log(`${C.name}: ${S.N} simulaciones · favorito ${(() => { const b = cp.teams.slice().sort((a, b) => b.reach.at(-1) - a.reach.at(-1))[0]; return b ? b.name + ' ' + (b.reach.at(-1) * 100).toFixed(1) + '%' : '-'; })()}`);
    }
    // lo leído de ESPN se guarda aunque no cambie nada, para no releer todas las fechas en cada vuelta
    if (cp) cp = { ...cp, full: cd.full, ev: cd.ev, eg: cd.eg || null };
    out[c] = cp;
  }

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
    const cupP = L.cup && out[L.cup] && out[L.cup].champ ? out[L.cup].champ : null;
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
        cup: cupP, cupKey: L.cup || null, cupName: L.cup ? CUPS[L.cup].name : null,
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
  const prev = Object.fromEntries([...Object.keys(LEAGUES), ...Object.keys(CUPS)].map(k => [k, rd(`nac-${k}.json`)]));
  const o = await runNacional({ prev, pEps: process.env.P_EPS ? JSON.parse(process.env.P_EPS) : {}, N: +(process.env.N || 40000), force: true });
  for (const [k, v] of Object.entries(o)) if (v) fs.writeFileSync(path.join(dir, `nac-${k}.json`), JSON.stringify(v));
  console.log('Escrito en', dir);
}
