// Sceglie la formazione Arcade che ha la probabilità più alta di superare l'obiettivo della tappa
// (scalata) oppure, senza obiettivo, quella con più punti attesi (club).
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
    // fattori della partita (avversario, casa/trasferta, precedenti, riposo, compagni assenti)
    const [fm, fp, fx] = (giornata.fx && giornata.fx[gs]) || [1, 1, []];
    migliori.set(gs, {
      slug, gs, ed, nome: g.n, pos: g.pos, stelle: g.stelle ?? 0, bonus,
      p: g.p * fatt * fp, mu: g.mu * fm, sd: g.sd * fm, partita, nota, g, fx,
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
  const conTetto = Number.isFinite(tetto);

  // Insieme ridotto di candidati per ogni posto: i migliori per punti attesi; con un tetto di stelle anche
  // i migliori di ogni fascia di stelle (un 2 stelle forte può valere più di un 4 stelle medio); più i forzati.
  const perSlot = slot.map(s => {
    const ok = cands.filter(c => ammessa(c, s));
    const scelti = new Set(ok.slice(0, tuttiUguali ? 20 : 9));
    if (conTetto) {
      const fasce = new Map();
      for (const c of ok) {
        const f = Math.round(c.stelle * 2), n = fasce.get(f) || 0;
        if (n < (tuttiUguali ? 9 : 4)) { scelti.add(c); fasce.set(f, n + 1); }
      }
    }
    ok.filter(c => forza.has(c.gs)).forEach(c => scelti.add(c));
    return [...scelti].sort((a, b) => b.m - a.m);
  });
  const mom = new Map(cands.map(c => [c, momenti(c)]));
  const minStelle = perSlot.map(l => l.reduce((m, c) => Math.min(m, c.stelle), Infinity));
  const resto = minStelle.map((_, i) => minStelle.slice(i).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0));
  resto.push(0);
  const nForza = forza.size;

  // Limite superiore per tagliare i rami (posti tutti uguali, lista ordinata per punti attesi):
  // con k carte ancora da scegliere dopo la posizione j, la media può crescere al massimo della somma
  // delle k successive e la varianza al massimo di k volte la varianza più alta.
  const pool = tuttiUguali ? perSlot[0] : null;
  const posPool = pool ? new Map(pool.map((c, j) => [c, j])) : null;
  const vMax = pool ? pool.reduce((a, c) => Math.max(a, mom.get(c)[1]), 0) : 0;
  const sommaDopo = (j, k) => { let t = 0; for (let x = j + 1; x <= j + k && x < pool.length; x++) t += mom.get(pool[x])[0]; return t; };
  const potaVia = (j, k, media, varianza) => {
    if (!pool || k === 0) return false;
    const mu = media + sommaDopo(j, k);
    if (obiettivo == null) return mu <= bestM; // senza obiettivo conta solo il massimo dei punti attesi
    // sotto l'obiettivo la probabilità cresce con la varianza (si prende la massima possibile),
    // sopra cala (si prende la minima, cioè quella attuale)
    const vv = mu < obiettivo ? varianza + k * vMax : varianza;
    const pk = Math.round(probabilita(mu, vv, obiettivo) * 1000);
    return pk < bestP || (pk === bestP && mu <= bestM);
  };

  let best = null, bestP = -1, bestM = -1;
  const scelta = [];
  const usati = new Set();

  const visita = (i, stelle, media, varianza, ultimo, forzati) => {
    if (i === slot.length) {
      if (forzati < nForza) return;
      if (regole.capitano) { // il capitano cambia i conti: valutazione completa (solo calcio, pochi casi)
        const r = valuta(scelta, { capitano: regole.capitano, obiettivo });
        if (!best || meglio(r, best)) best = { ...r, carte: [...scelta] };
        return;
      }
      const p = probabilita(media, varianza, obiettivo);
      const pk = p == null ? 0 : Math.round(p * 1000);
      if (pk > bestP || (pk === bestP && media > bestM)) {
        bestP = pk; bestM = media;
        best = { carte: [...scelta], capitano: null, media, sd: Math.sqrt(varianza), stelle, prob: p };
      }
      return;
    }
    for (const c of perSlot[i]) {
      if (usati.has(c.gs)) continue;
      if (tuttiUguali && posPool.get(c) <= ultimo) continue; // evita le permutazioni
      const s = stelle + c.stelle;
      if (s + resto[i + 1] > tetto + 1e-9) continue;
      const [m, v] = mom.get(c);
      usati.add(c.gs); scelta.push(c);
      const j = tuttiUguali ? posPool.get(c) : -1;
      if (!regole.capitano && potaVia(j, slot.length - i - 1, media + m, varianza + v)) { scelta.pop(); usati.delete(c.gs); continue; }
      visita(i + 1, s, media + m, varianza + v, j, forzati + (forza.has(c.gs) ? 1 : 0));
      scelta.pop(); usati.delete(c.gs);
    }
  };
  visita(0, 0, 0, 0, -1, 0);
  return best;
}

// ---------- Picker (un solo giocatore)
// NBA "Daily Picker": deve superare il suo L10 di 7 punti e fare almeno 20 punti.
// Calcio "Picker giocatore decisivo": almeno un'azione decisiva (stima: media per partita, eventi di Poisson).
export function probPicker(sport, c) {
  if (sport === "NBA") {
    const soglia = Math.max((c.g.l10 ?? c.mu) + 7, 20);
    return { p: c.p * (1 - Phi((soglia - c.mu) / c.sd)), soglia };
  }
  const dec = c.g.dec;
  if (!dec) return null;
  return { p: c.p * (1 - Math.exp(-dec[0])), azioni: dec[1], giocate: dec[2] };
}
// Calcio: un giocatore che fa 100 punti vale un pacchetto argento
export const prob100 = c => c.p * (1 - Phi((100 - c.mu) / c.sd));
