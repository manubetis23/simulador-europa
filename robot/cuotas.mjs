// Cuotas de cierre de los partidos ya jugados (media de muchas casas), de football-data.co.uk: gratis, un CSV por liga y temporada.
import { devig } from '../web/nac/motor.js';

const URL_FD = 'https://football-data.co.uk/mmz4281/';
export const FD = { 'esp.1': 'SP1', 'esp.2': 'SP2', 'eng.1': 'E0', 'eng.2': 'E1', 'eng.3': 'E2', 'eng.4': 'E3', 'eng.5': 'EC', 'ita.1': 'I1', 'ita.2': 'I2', 'ger.1': 'D1', 'ger.2': 'D2', 'fra.1': 'F1', 'fra.2': 'F2' };

// partidos de una liga (slug de ESPN) y temporada (año de inicio): [{ day, h, a, hg, ag, p }], con los nombres de football-data
export async function closingOdds(slug, year) {
  const yy = y => String(y % 100).padStart(2, '0');
  const r = await fetch(`${URL_FD}${yy(year)}${yy(year + 1)}/${FD[slug]}.csv`, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`football-data ${r.status}`);
  const rows = (await r.text()).replace(/^[^A-Za-z]+/, '').trim().split(/\r?\n/).map(l => l.split(',')), col = Object.fromEntries(rows[0].map((n, i) => [n.trim(), i]));
  if (col.HomeTeam == null || col.FTHG == null) throw new Error('football-data: CSV sin las columnas esperadas');
  const out = [];
  for (const x of rows.slice(1)) {
    const g = n => +x[col[n]]; if (!x[col.HomeTeam] || x[col.FTHG] === '' || !(g('FTHG') >= 0)) continue;
    const [d, m, y] = x[col.Date].split('/'), odds = b => devig([g(b + 'H'), g(b + 'D'), g(b + 'A')]);
    out.push({ day: Date.UTC(+y < 100 ? 2000 + +y : +y, m - 1, +d), h: x[col.HomeTeam], a: x[col.AwayTeam], hg: g('FTHG'), ag: g('FTAG'), p: odds('AvgC') || odds('Avg') || odds('B365') });
  }
  return out.filter(x => x.p);
}

// une los nombres de football-data con los id de ESPN por sus resultados (mismo día, campo y marcador), sin listas de alias.
// games: [{ h, a, hg, ag, date }] de ESPN; known: { nombre: id } ya conocidos
export function matchTeams(rows, games, known = {}) {
  const map = { ...known }, by = new Map(), votes = {};
  for (const g of games) { const k = g.hg + '-' + g.ag; if (!by.has(k)) by.set(k, []); by.get(k).push(g); }
  for (const r of rows) for (const g of by.get(r.hg + '-' + r.ag) || []) if (Math.abs(Date.parse(g.date) - r.day - 432e5) < 1.6 * 864e5) for (const [n, id] of [[r.h, g.h], [r.a, g.a]]) { const v = votes[n] ??= {}; v[id] = (v[id] || 0) + 1; }
  for (const n in votes) if (!map[n]) { const s = Object.entries(votes[n]).sort((x, y) => y[1] - x[1]); if (s[0][1] >= 3 && s[0][1] >= 1.5 * (s[1] ? s[1][1] : 0)) map[n] = s[0][0]; }
  return map;
}

// { 'local|visitante': probabilidades 1X2 de cierre } con los id de ESPN
export const oddsByPair = (rows, map) => new Map(rows.filter(r => map[r.h] && map[r.a]).map(r => [map[r.h] + '|' + map[r.a], r.p]));
