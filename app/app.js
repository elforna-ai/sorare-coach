import { candidati, ottimizza, sigla, momenti } from "./optimizer.js";

const $ = s => document.querySelector(s);
const view = $("#view");
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const num = (x, d = 0) => x == null ? "–" : Number(x).toLocaleString("it-IT", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = x => x == null ? "–" : (x >= 0.995 ? ">99" : x < 0.005 ? "<1" : num(x * 100)) + "%";
const icona = (id, cls = "") => `<svg class="${cls}" aria-hidden="true"><use href="#i-${id}"/></svg>`;
const ridotto = matchMedia("(prefers-reduced-motion: reduce)");

let DATI = null;
const stato = JSON.parse(localStorage.getItem("sc-stato") || "{}");
stato.sport ||= "FOOTBALL";
stato.tab ||= "form";
stato.g ||= {};          // giornata scelta per sport
stato.tappa ||= {};      // tappa scelta per sport (livello)
stato.escludi ||= {};    // { sport: [slug giocatore] }
stato.forza ||= {};
delete stato.filtro;
const salva = () => localStorage.setItem("sc-stato", JSON.stringify(stato));
const setOf = k => new Set(stato[k][stato.sport] || []);

// ---------- formati
function edizione(ed) {
  if (!ed) return null;
  const s = ed.replace(/^[a-z]+_/, "");
  const variante = s.match(/variant_(\d)/)?.[1];
  if (s.startsWith("full_art")) return { nome: "Full Art", cls: "ed-full" };
  if (s.startsWith("holo")) return { nome: "Holo" + (variante ? " " + variante : ""), cls: "ed-holo" };
  if (s.startsWith("shiny")) return { nome: "Shiny" + (variante ? " " + variante : ""), cls: "ed-shiny" };
  return null;
}
const fusoRoma = { timeZone: "Europe/Rome" };
const ora = iso => new Date(iso).toLocaleTimeString("it-IT", { ...fusoRoma, hour: "2-digit", minute: "2-digit" });
const giorno = iso => new Date(iso).toLocaleDateString("it-IT", { ...fusoRoma, weekday: "short", day: "numeric" });
function etichettaGiornata(d, oggi) {
  if (d === oggi) return "Oggi";
  const t = new Date(oggi + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + 1);
  if (d === t.toISOString().slice(0, 10)) return "Domani";
  return new Date(d + "T12:00:00Z").toLocaleDateString("it-IT", { weekday: "short", day: "numeric", timeZone: "UTC" });
}
function stelle(n, max = 5) {
  const k = Math.round(n || 0);
  let h = "";
  for (let i = 0; i < Math.max(k, Math.min(max, 5)); i++) h += icona("star", i < k ? "" : "vuota");
  return `<span class="stelle" role="img" aria-label="${k} stelle">${h}</span>`;
}

// nomi dei club per slug (costruiti una volta per sport)
const club = new WeakMap();
function nomeClub(sp, slug) {
  if (!club.has(sp)) {
    const m = new Map();
    for (const g of Object.values(sp.giocatori)) if (g.club && g.clubN) m.set(g.club, g.clubN);
    club.set(sp, m);
  }
  return club.get(sp).get(slug) || slug.split("-").slice(0, 2).map(w => w[0].toUpperCase() + w.slice(1)).join(" ");
}

// ---------- dati
async function carica(forzaRete = false) {
  try {
    const r = await fetch("data.json", { cache: forzaRete ? "reload" : "no-cache" });
    DATI = await r.json();
    memo.clear();
  } catch (e) {
    view.innerHTML = `<div class="vuoto">${icona("star")}Dati non disponibili. Riprova quando sei online.</div>`;
    return;
  }
  render();
}
const sportCorrente = () => DATI?.sport?.[stato.sport];

// calcolo della formazione, memorizzato: cambiare scheda non ricalcola
const memo = new Map();
function calcola(sp) {
  const gi = Math.min(stato.g[stato.sport] ?? 0, sp.giornate.length - 1);
  const giornata = sp.giornate[gi];
  const tappe = sp.tabellone.tappe;
  const livello = stato.tappa[stato.sport] ?? sp.tabellone.attuale;
  const tappa = tappe.find(t => t.livello === livello) || tappe[0];
  const minuto = Math.floor(Date.now() / 60000);
  const chiave = [stato.sport, gi, tappa?.livello, (stato.escludi[stato.sport] || []).join(), (stato.forza[stato.sport] || []).join(), minuto].join("|");
  if (memo.has(chiave)) return memo.get(chiave);
  let out;
  if (!giornata) out = { gi, giornata, tappa, cands: [], ris: null, iniziate: 0 };
  else {
    const adesso = Date.now();
    const cands = candidati(sp, giornata, setOf("escludi"), adesso);
    const iniziate = Object.values(giornata.squadre).filter(x => Date.parse(x.ora) <= adesso).length / 2;
    const ris = ottimizza(cands, sp.formato, sp.regole, tappa?.obiettivo, setOf("forza"));
    out = { gi, giornata, tappa, cands, ris, iniziate };
  }
  if (memo.size > 40) memo.clear();
  memo.set(chiave, out);
  return out;
}

// ---------- disegno
let ultimaScena = "";
let lunaPrima = 0;
function render() {
  document.querySelectorAll(".seg button").forEach(b => b.classList.toggle("on", b.dataset.sport === stato.sport));
  $(".seg").dataset.on = stato.sport;
  document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === stato.tab));
  const sp = sportCorrente();
  if (!sp) {
    view.innerHTML = `<div class="vuoto">${icona("star")}Nessun dato per questo sport.${DATI?.errori?.[stato.sport] ? "<br><small>" + esc(DATI.errori[stato.sport]) + "</small>" : ""}</div>`;
    return;
  }
  // l'entrata animata solo quando cambia la scena (sport, scheda, giorno, tappa), non a ogni tocco
  const scena = [stato.sport, stato.tab, stato.g[stato.sport] ?? 0, stato.tappa[stato.sport] ?? ""].join("|");
  view.classList.toggle("entra", scena !== ultimaScena);
  ultimaScena = scena;
  if (stato.tab === "form") renderFormazione(sp);
  else if (stato.tab === "carte") renderCarte(sp);
  else renderInfo(sp);
}

function tabellone(sp, tappa) {
  const tappe = sp.tabellone.tappe;
  const att = tappe.findIndex(t => t.livello === sp.tabellone.attuale);
  const fatto = tappe.length > 1 ? Math.max(0, att) / (tappe.length - 1) * 100 : 0;
  return `<div class="board" style="--fatto:${fatto}%" role="group" aria-label="Tappe del tabellone">${tappe.map(t => {
    const fatta = t.stato === "CLAIMED";
    const cls = [t.livello === tappa?.livello ? "sel" : "", fatta ? "fatta" : "", t.livello === sp.tabellone.attuale ? "att" : ""].join(" ");
    const ic = fatta ? "check" : t.stato === "LOCKED" ? "lock" : "star";
    return `<button class="step ${cls}" data-tappa="${t.livello}" aria-pressed="${t.livello === tappa?.livello}" aria-label="Tappa ${t.livello + 1}, obiettivo ${t.obiettivo}${fatta ? ", completata" : ""}">
      <span class="nodo">${icona(ic)}</span><span class="obj">${t.obiettivo}</span><span class="liv">Tappa ${t.livello + 1}</span></button>`;
  }).join("")}</div>`;
}

function giornate(sp, gi) {
  return `<div class="chips" role="group" aria-label="Giornata">${sp.giornate.map((g, i) => {
    const n = Object.keys(g.squadre).length / 2;
    return `<button class="chip ${i === gi ? "on" : ""}" data-g="${i}" aria-pressed="${i === gi}">${etichettaGiornata(g.data, sp.set.oggi)}<small>${n} ${n === 1 ? "partita" : "partite"}</small></button>`;
  }).join("")}</div>`;
}

// luna: la parte illuminata è la probabilità (da luna nuova a luna piena)
function percorsoLuna(f, cx = 52, cy = 52, r = 40) {
  f = Math.min(1, Math.max(0, f));
  const rx = Math.abs(1 - 2 * f) * r;
  return `M${cx},${cy - r}A${r},${r} 0 0 1 ${cx},${cy + r}A${rx},${r} 0 0 ${f < 0.5 ? 0 : 1} ${cx},${cy - r}Z`;
}
function luna(f) {
  return `<svg class="luna${f >= 0.5 ? " piena" : ""}" viewBox="0 0 104 104" role="img" aria-label="Probabilità ${pct(f)}">
    <defs><radialGradient id="oro" cx="35%" cy="30%" r="80%"><stop offset="0" stop-color="#fff2c2"/><stop offset=".55" stop-color="#f2c14e"/><stop offset="1" stop-color="#b9861f"/></radialGradient>
      <clipPath id="disco"><circle cx="52" cy="52" r="40"/></clipPath></defs>
    <circle class="alone" cx="52" cy="52" r="49"/>
    <circle class="disco" cx="52" cy="52" r="40"/>
    <g clip-path="url(#disco)"><path class="luce" d="${percorsoLuna(lunaPrima)}"/>
      <circle class="crateri" cx="64" cy="40" r="6"/><circle class="crateri" cx="44" cy="66" r="8"/><circle class="crateri" cx="70" cy="68" r="4"/></g>
  </svg>`;
}
function animaLuna(verso) {
  const p = view.querySelector(".luna .luce");
  if (!p) return;
  const da = lunaPrima;
  lunaPrima = verso;
  if (ridotto.matches || Math.abs(verso - da) < 0.005) { p.setAttribute("d", percorsoLuna(verso)); return; }
  const t0 = performance.now(), durata = 650;
  const passo = t => {
    const k = Math.min(1, (t - t0) / durata), e = 1 - Math.pow(1 - k, 4);
    p.setAttribute("d", percorsoLuna(da + (verso - da) * e));
    if (k < 1 && p.isConnected) requestAnimationFrame(passo);
  };
  requestAnimationFrame(passo);
}
function verdetto(p, tappa) {
  if (tappa?.stato === "CLAIMED") return "Tappa già completata";
  if (p == null) return "";
  if (p >= 0.8) return "Le stelle sono con te";
  if (p >= 0.5) return "Buone probabilità";
  if (p >= 0.25) return "Serve una serata buona";
  if (p >= 0.05) return "Impresa difficile";
  return "Fuori portata oggi";
}

function riga(sp, c, ris, slotNome, i) {
  const cap = ris.capitano === c;
  const [m] = momenti(c, cap ? sp.regole.capitano : 0);
  const pt = c.partita;
  const ed = edizione(c.ed);
  const forzato = setOf("forza").has(c.gs);
  const avviso = c.nota ? c.nota : c.p < 0.6 ? `gioca poco (${pct(c.p)})` : "";
  return `<li class="carta${cap ? " cap" : ""}" data-gs="${esc(c.gs)}" style="--i:${i}" tabindex="0" role="button" aria-label="${esc(c.nome)}: dettagli">
    <div class="slot">${esc(slotNome)}</div>
    <div class="who">
      <div class="nome">${esc(c.nome)}${cap ? '<span class="cap-badge" title="Capitano">C</span>' : ""}${forzato ? `<span class="tag">${icona("pin")}fisso</span>` : ""}</div>
      <div class="sub">${pt.casa ? "vs" : "@"} ${esc(nomeClub(sp, pt.avv))} · ${giorno(pt.ora)} ${ora(pt.ora)}</div>
      <div class="sub">${stelle(c.stelle)}${ed ? `<span class="ed ${ed.cls}">${esc(ed.nome)} +${num(c.bonus * 100)}%</span>` : ""}${avviso ? `<span class="warn">${icona("alert")}${esc(avviso)}</span>` : ""}</div>
    </div>
    <div class="pts"><b>${num(m)}</b><small>gioca ${pct(c.p)}</small></div>
  </li>`;
}

function assegnaSlot(sp, ris) {
  // mette le carte scelte nei posti del formato (POR, DIF, CEN, ATT, EXTRA)
  const slot = sp.formato.slot, nomi = sp.formato.nomi;
  const rest = [...ris.carte], out = [];
  slot.forEach((s, i) => {
    const k = rest.findIndex(c => s.includes("*") || c.pos.some(p => s.includes(p)));
    if (k >= 0) { const c = rest.splice(k, 1)[0]; out.push([c, nomi[i] || c.pos.map(sigla).join("/")]); }
  });
  rest.forEach(c => out.push([c, ""]));
  // nell'NBA (posti tutti uguali) dal migliore al meno forte
  if (slot.every(s => s.includes("*"))) out.sort((a, b) => b[0].m - a[0].m);
  return out;
}

function renderFormazione(sp) {
  const { gi, giornata, tappa, cands, ris, iniziate } = calcola(sp);
  let html = tabellone(sp, tappa) + giornate(sp, gi);
  if (iniziate) html += `<p class="nota">${icona("alert")}<span>${num(iniziate)} ${iniziate === 1 ? "partita è già iniziata" : "partite sono già iniziate"}: i loro giocatori non sono considerati.</span></p>`;
  if (!giornata) {
    html += `<div class="vuoto">${icona("star")}Nessuna giornata nei prossimi giorni.</div>`;
  } else if (!ris) {
    html += `<div class="vuoto">${icona("star")}Non ci sono abbastanza tuoi giocatori in campo in questa giornata (${cands.length} disponibili).</div>`;
  } else {
    const tetto = sp.regole.tettoStelle;
    let budget = "";
    if (tetto) {
      const usate = Math.round(ris.stelle);
      budget = `<div class="budget" role="img" aria-label="${usate} stelle su ${tetto}">${Array.from({ length: tetto }, (_, i) => icona("star", i < usate ? "on" : "")).join("")}<span><b class="num">${num(ris.stelle)}</b>/${tetto} stelle</span></div>`;
    }
    html += `<section class="oracolo" aria-label="Probabilità della formazione">
      ${luna(ris.prob ?? 0)}
      <div class="verdetto">
        <span class="pct">${pct(ris.prob).replace("%", "<small>%</small>")}</span>
        <div class="di">di superare <b>${tappa.obiettivo}</b> punti</div>
        <div class="msg">${esc(verdetto(ris.prob, tappa))}</div>
      </div>
      <div class="riepilogo"><span><b>${num(ris.media)}</b> punti attesi ± ${num(ris.sd)}</span>
        ${ris.capitano ? `<span>capitano <b>${esc(ris.capitano.nome.split(" ").pop())}</b> +${num(sp.regole.capitano * 100)}%</span>` : ""}
        ${!tetto ? `<span><b>${num(ris.stelle)}</b> stelle, nessun tetto</span>` : ""}</div>
      ${budget}
    </section>
    <ul class="lista">${assegnaSlot(sp, ris).map(([c, n], i) => riga(sp, c, ris, n, i)).join("")}</ul>`;
    if (tetto && ris.stelle === tetto) html += `<p class="nota">${icona("alert")}<span>La formazione usa esattamente ${tetto} stelle: il blog di Sorare dice "16 o meno", la regola nell'API "sotto 16". Se Sorare la rifiuta, dimmelo.</span></p>`;
    if (!sp.formato.verificato) html += `<p class="nota">${icona("alert")}<span>Formato (POR, DIF, CEN, ATT + extra) presunto: l'API di Sorare non lo indica per Arcade.</span></p>`;
    const esc_ = setOf("escludi");
    if (esc_.size) html += `<p class="nota"><span>Esclusi da te: ${[...esc_].map(gs => esc(sp.giocatori[gs]?.n || gs)).join(", ")} · <button class="link" data-azzera="escludi">rimetti tutti</button></span></p>`;
    html += `<p class="nota"><span>Tocca un giocatore per escluderlo o tenerlo fisso.</span></p>`;
  }
  view.innerHTML = html;
  if (ris) animaLuna(ris.prob ?? 0);
}

function renderCarte(sp) {
  const { gi, cands, ris } = calcola(sp);
  const scelti = new Set((ris?.carte || []).map(c => c.gs));
  const filtro = stato.filtroCarte?.[stato.sport] || "";
  const posizioni = [...new Set(cands.flatMap(c => c.pos))];
  let html = giornate(sp, gi);
  html += `<div class="chips small" role="group" aria-label="Ruolo"><button class="chip ${!filtro ? "on" : ""}" data-filtro="">Tutti</button>${posizioni.map(p => `<button class="chip ${filtro === p ? "on" : ""}" data-filtro="${esc(p)}">${esc(sigla(p))}</button>`).join("")}</div>`;
  const lista = cands.filter(c => !filtro || c.pos.includes(filtro)).slice(0, 80);
  html += `<p class="nota"><span>${cands.length} tuoi giocatori in campo in questa giornata, per punti attesi (bonus carta compreso). Bordo viola = in formazione.</span></p>`;
  html += `<ul class="lista compatta">${lista.map((c, i) => {
    const ed = edizione(c.ed);
    return `<li class="carta ${scelti.has(c.gs) ? "scelto" : ""}" data-gs="${esc(c.gs)}" style="--i:${Math.min(i, 10)}" tabindex="0" role="button" aria-label="${esc(c.nome)}: dettagli">
      <div class="slot">${esc(c.pos.map(sigla).join("/"))}</div>
      <div class="who"><div class="nome">${esc(c.nome)}</div>
        <div class="sub">${stelle(c.stelle)}${ed ? `<span class="ed ${ed.cls}">+${num(c.bonus * 100)}%</span>` : ""}<span>${esc(c.g.clubN || "")}</span>${c.nota ? `<span class="warn">${icona("alert")}${esc(c.nota)}</span>` : ""}</div></div>
      <div class="pts"><b>${num(c.m)}</b><small>gioca ${pct(c.p)}</small></div></li>`;
  }).join("")}</ul>`;
  const esclusi = [...setOf("escludi")];
  if (esclusi.length) html += `<p class="nota"><span>Esclusi: ${esclusi.map(gs => esc(sp.giocatori[gs]?.n || gs)).join(", ")} · <button class="link" data-azzera="escludi">rimetti tutti</button></span></p>`;
  view.innerHTML = html;
}

function renderInfo(sp) {
  const fine = new Date(sp.set.fine);
  const giorni = Math.ceil((fine - Date.now()) / 864e5);
  let html = `<section class="box"><h2>Set ${esc(sp.set.nome)}</h2>
    <p>Finisce il ${fine.toLocaleDateString("it-IT", fusoRoma)} (${giorni > 0 ? "tra " + giorni + " giorni" : "terminato"}).</p>
    <p>Tue carte del set: <b class="num">${sp.carte.length}</b> · giocatori: <b class="num">${Object.keys(sp.giocatori).length}</b></p></section>`;
  html += `<section class="box"><h2>Regole della tappa ${sp.tabellone.attuale + 1}</h2><p class="nota"><span>Lette dall'API di Sorare.</span></p>
    ${sp.regole.testi.map(t => `<h3>${esc(t.titolo)}</h3><ul>${t.voci.map(v => `<li>${esc(v)}</li>`).join("")}</ul>`).join("")}
    <h3>Bonus delle edizioni</h3><ul>${Object.entries(sp.bonus).filter(([k]) => k.startsWith(sp.set.nome.toLowerCase())).sort((a, b) => a[1] - b[1])
      .map(([k, v]) => { const e = edizione(k); return e ? `<li><span class="ed ${e.cls}">${esc(e.nome)}</span> +${num(v * 100)}%</li>` : ""; }).join("")}</ul>
    <h3>Formazione</h3><p>${sp.formato.nomi.length} carte${sp.formato.verificato ? "" : " (POR, DIF, CEN, ATT + extra: formato presunto, non indicato dall'API)"}${sp.regole.tettoStelle ? `, al massimo ${sp.regole.tettoStelle} stelle in tutto` : ""}.</p></section>`;
  html += `<section class="box"><h2>Come sceglie</h2>
    <p>Per ogni tuo giocatore in campo nella giornata stima la probabilità che giochi (partite recenti, infortuni, squalifiche) e i punti che fa se gioca (media delle ultime partite, le più recenti contano di più). Moltiplica per il bonus della carta e, nel calcio, aggiunge il bonus capitano alla carta migliore.</p>
    <p>Tra tutte le formazioni valide sceglie quella con la probabilità più alta di superare l'obiettivo della tappa; a parità, quella con più punti attesi. La luna mostra quella probabilità: piena vuol dire quasi certo.</p>
    <p class="nota"><span>Limiti: non conosce le formazioni ufficiali del giorno né l'avversario; un titolare dato in panchina va escluso a mano.</span></p></section>`;
  const agg = new Date(DATI.aggiornato);
  const compl = DATI.completo ? new Date(DATI.completo).toLocaleString("it-IT", fusoRoma) : "–";
  html += `<section class="box"><h2>Dati</h2><p>Utente Sorare: <b>${esc(DATI.utente)}</b></p>
    <p>Carte aggiornate: ${agg.toLocaleString("it-IT", fusoRoma)}</p>
    <p>Forma e infortuni aggiornati: ${compl}</p>
    <p class="nota"><span>Si aggiorna da solo 8 volte al giorno: le carte nuove dei pacchetti compaiono entro 2–3 ore.</span></p>
    ${Object.entries(DATI.errori || {}).map(([k, v]) => `<p class="warn">${icona("alert")}Ultimo aggiornamento ${esc(k)} non riuscito: ${esc(v)}</p>`).join("")}
    <button class="btn" id="ricarica">Ricarica dati</button></section>`;
  view.innerHTML = html;
}

function apriScheda(gs) {
  const sp = sportCorrente();
  const g = sp.giocatori[gs];
  if (!g) return;
  const esclusi = setOf("escludi"), fissi = setOf("forza");
  const ultimi = [...(g.ultimi || [])].reverse(); // dalla più vecchia alla più recente
  const barre = ultimi.map((x, i) => x == null
    ? `<div><em>–</em><i class="dnp" title="Non ha giocato"></i></div>`
    : `<div><em>${num(x)}</em><i style="height:${Math.max(4, Math.min(100, x))}%;--i:${i}"></i></div>`).join("");
  const body = $("#sheet .sheet-body");
  body.innerHTML = `<h2>${esc(g.n)}</h2>
    <p class="sub">${esc(g.clubN || "")} · ${esc(g.pos.map(sigla).join("/"))} · ${stelle(g.stelle)}</p>
    <div class="mini">
      <div><span>L10</span><b>${num(g.l10)}</b></div><div><span>L15</span><b>${num(g.l15)}</b></div>
      <div><span>Se gioca</span><b>${num(g.mu)}</b><small>± ${num(g.sd)}</small></div><div><span>Gioca</span><b>${pct(g.p)}</b></div>
    </div>
    ${ultimi.length ? `<div class="barre" role="img" aria-label="Ultimi punteggi: ${ultimi.map(x => x == null ? "non ha giocato" : num(x)).join(", ")}">${barre}</div>
    <p class="didascalia">Ultime ${ultimi.length} partite della squadra, la più recente a destra (tratteggio = non ha giocato).</p>` : ""}
    <div class="azioni">
      <button class="btn ${fissi.has(gs) ? "on" : ""}" data-az="forza">${fissi.has(gs) ? "Non più fisso" : "Tienilo fisso"}</button>
      <button class="btn ghost ${esclusi.has(gs) ? "on" : ""}" data-az="escludi">${esclusi.has(gs) ? "Rimetti" : "Escludi"}</button>
      <button class="btn ghost" data-az="chiudi">Chiudi</button>
    </div>`;
  body.onclick = e => {
    const az = e.target.closest("[data-az]")?.dataset.az;
    if (!az) return;
    if (az !== "chiudi") {
      const altro = az === "forza" ? "escludi" : "forza";
      const s = setOf(az), a = setOf(altro);
      s.has(gs) ? s.delete(gs) : (s.add(gs), a.delete(gs));
      stato[az][stato.sport] = [...s]; stato[altro][stato.sport] = [...a];
      salva(); render();
    }
    chiudiScheda();
  };
  $("#sheet").classList.remove("hidden");
  body.querySelector("[data-az=chiudi]").focus({ preventScroll: true });
}
const chiudiScheda = () => $("#sheet").classList.add("hidden");

document.addEventListener("click", e => {
  const t = e.target;
  const b = t.closest("button, li.carta");
  if (!b) { if (t.id === "sheet") chiudiScheda(); return; }
  if (b.closest(".sheet-body")) return;
  if (b.dataset.sport) { if (stato.sport !== b.dataset.sport) { stato.sport = b.dataset.sport; salva(); render(); } }
  else if (b.dataset.tab) { stato.tab = b.dataset.tab; salva(); render(); window.scrollTo(0, 0); }
  else if (b.dataset.g != null) { stato.g[stato.sport] = +b.dataset.g; salva(); render(); }
  else if (b.dataset.tappa != null) { stato.tappa[stato.sport] = +b.dataset.tappa; salva(); render(); }
  else if (b.dataset.filtro != null) { (stato.filtroCarte ||= {})[stato.sport] = b.dataset.filtro; salva(); render(); }
  else if (b.dataset.azzera) { stato[b.dataset.azzera][stato.sport] = []; salva(); render(); }
  else if (b.id === "ricarica") carica(true);
  else if (b.matches("li.carta")) apriScheda(b.dataset.gs);
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape") chiudiScheda();
  if ((e.key === "Enter" || e.key === " ") && e.target.matches?.("li.carta")) { e.preventDefault(); apriScheda(e.target.dataset.gs); }
});

// ---------- apertura: resta almeno il tempo dell'animazione, poi sfuma
const inizio = performance.now();
function chiudiSplash() {
  const s = $("#splash");
  if (!s || s.classList.contains("out")) return;
  const minimo = ridotto.matches ? 300 : 1150;
  setTimeout(() => { s.classList.add("out"); setTimeout(() => s.remove(), 320); }, Math.max(0, minimo - (performance.now() - inizio)));
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
carica().finally(chiudiSplash);
