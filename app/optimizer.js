// Sceglie la formazione Arcade che ha la probabilità più alta di superare l'obiettivo della tappa.
//
// Ogni carta ha: p (probabilità che il giocatore giochi), mu e sd (punteggio se gioca) e un bonus
// (edizione della carta; il capitano aggiunge il suo bonus). Il punteggio di una carta è
// (1 + bonus) × punteggio del giocatore, 0 se non gioca. La somma delle 5 carte si approssima con una
// normale: P(totale ≥ obiettivo) = 1 − Φ((obiettivo − media) / sd).

const POS_CALCIO = { Goalkeeper: "POR", Defender: "DIF", Midfielder: "CEN", Forward: "ATT" };
export const sigla = p => POS_CALCIO[p] || { basketball_guard: "G", basketball_forward: "F", basketball_center: "C" }[p] || p;

// Carte utilizzabili in una giornata: il club del giocatore gioca quel giorno; una carta per giocatore
// (quella col bonus più alto).
export function candidati(sp, giornata, escludi = new Set(), dopo = 0) {
  const migliori = new Map();
  for (const [slug, gs, ed] of sp.carte) {
    const g = sp.giocatori[gs];
    if (!g || escludi.has(gs)) continue;
    const partita = giornata.squadre[g.club];
    if (!partita || (dopo && Date.parse(partita.ora) <= dopo)) continue; // partita già iniziata
    const bonus = sp.bonus[ed] || 0;
    const prima = migliori.get(gs);
    if (prima && prima.bonus >= bonus) continue;
    const [fatt, nota] = giornata.disp[gs] || [1, ""];
    migliori.set(gs, {
      slug, gs, ed, nome: g.n, pos: g.pos, stelle: g.stelle ?? 0, bonus,
      p: g.p * fatt, mu: g.mu, sd: g.sd, partita, nota, g,
    });
  }
  const out = [...migliori.values()];
  for (const c of out) c.m = c.p * c.mu * (1 + c.bonus);
  return out.sort((a, b) => b.m - a.m);
}

export function momenti(c, extra = 0) {
  const B = 1 + c.bonus + extra;
  const media = B * c.p * c.mu;
  const varianza = B * B * c.p * (c.sd * c.sd + c.mu * c.mu) - media * media;
  return [media, Math.max(varianza, 0)];
}

// Funzione di ripartizione della normale standard (approssimazione di Abramowitz-Stegun, errore < 1e-7).
export function Phi(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp(-z * z / 2);
  const q = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - q : q;
}

export function probabilita(media, varianza, obiettivo) {
  if (!obiettivo) return null;
  if (varianza <= 0) return media >= obiettivo ? 1 : 0;
  return 1 - Phi((obiettivo - media) / Math.sqrt(varianza));
}

const ammessa = (c, slot) => slot.includes("*") || c.pos.some(p => slot.includes(p));

// Valuta una formazione: sceglie il capitano (la carta che aggiunge più punti attesi) e calcola i totali.
export function valuta(carte, { capitano = null, obiettivo = null } = {}) {
  let capo = null;
  if (capitano) {
    let best = -1;
    for (const c of carte) { const m = c.p * c.mu; if (m > best) { best = m; capo = c; } }
  }
  let media = 0, varianza = 0, stelle = 0;
  for (const c of carte) {
    const [m, v] = momenti(c, c === capo ? capitano : 0);
    media += m; varianza += v; stelle += c.stelle;
  }
  return { carte, capitano: capo, media, sd: Math.sqrt(varianza), stelle, prob: probabilita(media, varianza, obiettivo) };
}

const meglio = (a, b) => {
  // prima la probabilità (a passi di 0,1 punti percentuali), poi i punti attesi
  if (a.prob != null && b.prob != null) {
    const d = Math.round(a.prob * 1000) - Math.round(b.prob * 1000);
    if (d) return d > 0;
  }
  return a.media > b.media;
};

// formato: { slot: [["Goalkeeper"], ..., ["*"]] }; regole: { capitano, tettoStelle }; obiettivo: punti tappa.
// forza: giocatori (slug) da mettere per forza.
export function ottimizza(cands, formato, regole, obiettivo, forza = new Set()) {
  const slot = formato.slot;
  const tetto = regole.tettoStelle ?? Infinity;
  const tuttiUguali = slot.every(s => s.includes("*"));

  // Insieme ridotto di candidati per ogni posto: i migliori per punti attesi, più alcuni "a buon mercato"
  // (punti per stella) quando c'è un tetto di stelle, più quelli forzati.
  const K = tuttiUguali ? 24 : 9;
  const perSlot = slot.map(s => {
    const ok = cands.filter(c => ammessa(c, s));
    const scelti = new Set(ok.slice(0, K));
    if (Number.isFinite(tetto)) {
      [...ok].sort((a, b) => b.m / Math.max(a.stelle, 0.5) - a.m / Math.max(b.stelle, 0.5))
        .slice(0, tuttiUguali ? 10 : 4).forEach(c => scelti.add(c));
    }
    ok.filter(c => forza.has(c.gs)).forEach(c => scelti.add(c));
    return [...scelti];
  });
  const indice = new Map(cands.map((c, i) => [c, i]));

  let best = null;
  const scelta = [];
  const usati = new Set();
  const minStelle = perSlot.map(l => Math.min(...l.map(c => c.stelle), Infinity));
  const resto = minStelle.map((_, i) => minStelle.slice(i).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0));

  const visita = (i, stelle, ultimo) => {
    if (i === slot.length) {
      if ([...forza].some(gs => !usati.has(gs))) return;
      const r = valuta(scelta, { capitano: regole.capitano, obiettivo });
      if (!best || meglio(r, best)) best = { ...r, carte: [...scelta] };
      return;
    }
    for (const c of perSlot[i]) {
      if (usati.has(c.gs)) continue;
      if (tuttiUguali && indice.get(c) <= ultimo) continue; // evita le permutazioni
      const s = stelle + c.stelle;
      if (s + (resto[i + 1] || 0) > tetto) continue;
      usati.add(c.gs); scelta.push(c);
      visita(i + 1, s, indice.get(c));
      scelta.pop(); usati.delete(c.gs);
    }
  };
  visita(0, 0, -1);
  return best;
}
