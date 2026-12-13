// Records de points en EuroLeague Women et en EuroCup Women (encarts « Record EuroLeague » / « Record EuroCup »).
//
// Saisons passées : la fiche FIBA de la joueuse (fiba.basketball/en/players/<numéro>-<nom>) liste ses compétitions
// avec le club de chaque saison ; la page de la joueuse dans chaque compétition passée donne ses points match par
// match (pages publiques, une par saison jouée). Saison en cours : nos propres feuilles de match.
//
// Une ligne est un record si ses points sont au moins égaux au maximum de tous les matchs joués AVANT elle dans la
// même compétition. Égalité : « égale son record ». Premier match dans la compétition, ou moins de 10 points : rien.
//
// data/records.json garde les maxima des saisons passées (lus une fois par joueuse).
import fs from 'node:fs';
import { fetchText } from './http.mjs';
import { flight } from './fiba.mjs';

const FILE = 'data/records.json';
const FIBA = 'https://www.fiba.basketball/en';
const MIN_PTS = 10;
const COMP = { 'euroleague-women': 'ELW', 'eurocup-women': 'ECW' };

const personSlug = (p) => Object.values(p.fiba_pages ?? {})[0]?.split('/').pop() ?? null;   // « 226199-zoe-wadoux »

// Matchs de la joueuse sur une page de compétition : [{ pts, opp }]
function eventGames(t) {
  return [...t.matchAll(/"versusTeamName":"((?:[^"\\]|\\.)*)"[^{}]*?"points":(\d+)/g)].map((m) => ({ opp: JSON.parse(`"${m[1]}"`), pts: Number(m[2]) }));
}
const best = (rs) => rs.reduce((a, r) => (!a || r.pts > a.pts ? r : a), null);

/** Ajoute l.record = { comp, flag, prev } aux lignes. `current` = slugs des compétitions de la saison (exclues). */
export async function addRecords(games, players, current) {
  const errors = [];
  const store = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { players: {} };
  for (const p of players) {
    const slug = personSlug(p);
    const mine = games.filter((g) => g.lines?.[p.id]?.stats).sort((a, b) => (a.tipoff_utc ?? a.date).localeCompare(b.tipoff_utc ?? b.date));
    if (!slug || !mine.length) continue;
    let rec = store.players[p.id];
    if (rec?.fiba !== slug) {
      try {
        const t = flight(await fetchText(`${FIBA}/players/${slug}`, { ttl: 0 }));
        const events = [...new Set([...t.matchAll(/\/events\/((euroleague-women|eurocup-women)-[a-z0-9-]+)\/teams\/([a-z0-9-]+)/g)].map((m) => `${m[1]}|${m[3]}`))]
          .filter((e) => !current.includes(e.split('|')[0]));
        const past = { ELW: [], ECW: [] };
        const seen = [];
        for (const e of events) {
          const [ev, team] = e.split('|');
          const comp = COMP[Object.keys(COMP).find((k) => ev.startsWith(k))];
          const page = flight(await fetchText(`${FIBA}/events/${ev}/teams/${team}/${slug}`, { ttl: 0 }));
          const gs = eventGames(page);
          seen.push(`${ev} (${gs.length})`);
          past[comp].push(...gs.map((g) => ({ ...g, event: ev })));
        }
        rec = { fiba: slug, events: seen, ELW: best(past.ELW), ECW: best(past.ECW) };
        store.players[p.id] = rec;
      } catch (e) {
        errors.push(`Records ${p.id} : ${e.message}`);
        continue;   // fiche jamais lue : pas de record affiché
      }
    }
    for (const g of mine) {
      const l = g.lines[p.id];
      const t = g.tipoff_utc ?? g.date;
      const before = mine.filter((o) => o.competition === g.competition && (o.tipoff_utc ?? o.date) < t)
        .map((o) => ({ pts: o.lines[p.id].stats.pts, opp: (o.home.name === l.team ? o.away : o.home).name, event: 'saison 2026-27' }));
      const prev = best([rec[g.competition], ...before].filter(Boolean));
      const flag = !prev || l.stats.pts < MIN_PTS ? null : l.stats.pts > prev.pts ? 'new' : l.stats.pts === prev.pts ? 'equal' : null;
      if (flag) l.record = { comp: g.competition, flag, prev };
      else delete l.record;
    }
  }
  fs.writeFileSync(FILE, JSON.stringify(store, null, 1) + '\n');
  return errors;
}
