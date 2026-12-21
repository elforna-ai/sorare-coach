// Sorare Coach - formazioni consigliate in testo, per le notifiche (usa lo stesso ottimizzatore dell'app).
// Uso: node pipeline/riepilogo.mjs [percorso data.json]  ->  JSON su stdout
import { readFileSync } from "node:fs";
import { candidati, ottimizza, probPicker, prob100 } from "../app/optimizer.js";

const DATI = JSON.parse(readFileSync(process.argv[2] || new URL("../app/data.json", import.meta.url), "utf8"));
const adesso = Date.now();
const daGiocare = g => Object.values(g.squadre).some(x => Date.parse(x.ora) > adesso);
const cognome = c => c.nome.split(" ").slice(-1)[0];

function giorni(sp, modo) {
  const conFlag = sp.giornate.some(g => "club" in g);
  const gg = sp.giornate.filter(g => (!conFlag || g[modo]) && daGiocare(g));
  return modo === "club" ? gg.slice(0, 1) : gg;
}
function migliori(sp, gg) {
  const m = new Map();
  for (const g of gg) for (const c of candidati(sp, g, new Set(), adesso)) if (!m.has(c.gs) || c.m > m.get(c.gs).m) m.set(c.gs, c);
  return [...m.values()].sort((a, b) => b.m - a.m);
}

const out = {};
for (const [sport, sp] of Object.entries(DATI.sport || {})) {
  const r = { club: null, scalata: null, picker: null, cento: null };
  const [oggi] = giorni(sp, "club");
  if (oggi) {
    const cands = migliori(sp, [oggi]);
    const f = ottimizza(cands, sp.formato, sp.regole, null);
    if (f) r.club = { data: oggi.data, punti: Math.round(f.media), giocatori: f.carte.map(c => cognome(c) + (f.capitano === c ? " (C)" : "")) };
    const pk = cands.map(c => ({ c, r: probPicker(sport, c) })).filter(x => x.r).sort((a, b) => b.r.p - a.r.p)[0];
    if (pk) r.picker = { nome: pk.c.nome, p: pk.r.p };
    if (sport === "FOOTBALL") {
      const t = cands.map(c => ({ c, p: prob100(c) })).sort((a, b) => b.p - a.p)[0];
      if (t) r.cento = { nome: t.c.nome, p: t.p };
    }
  }
  const obiettivo = sp.scalata?.obiettivo;
  const gs = giorni(sp, "scalata");
  if (obiettivo && gs.length) {
    const f = ottimizza(migliori(sp, gs), sp.formato, sp.regole, obiettivo);
    if (f) r.scalata = { obiettivo, p: f.prob, giocatori: f.carte.map(c => cognome(c)) };
  }
  out[sport] = r;
}
console.log(JSON.stringify(out));
