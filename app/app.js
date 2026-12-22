import { candidati, ottimizza, sigla, momenti, probPicker as pPicker, prob100 } from "./optimizer.js";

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
if (!["club", "scalata", "picker", "info"].includes(stato.tab)) stato.tab = "club";
stato.g ||= {};          // giorno scelto: { "SPORT|modo": "AAAA-MM-GG" }
delete stato.tappa; delete stato.filtroCarte;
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
  // mezze stelle comprese (es. 3,5): piene, poi una mezza, poi vuote fino a 5
  const v = Math.round((n || 0) * 2) / 2, piene = Math.floor(v), mezza = v % 1 !== 0;
  let h = "";
  for (let i = 0; i < Math.max(Math.ceil(v), max); i++)
    h += i < piene ? icona("star") : i === piene && mezza ? `<span class="mezza">${icona("star", "vuota")}${icona("star")}</span>` : icona("star", "vuota");
  const testo = num(v, mezza ? 1 : 0);
  return `<span class="stelle" role="img" aria-label="${testo} stelle">${h}<small>${testo}</small></span>`;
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

// Giorni validi per ciascuna modalità. Club: la giornata in corso (o la prossima, se oggi le partite
// sono tutte iniziate). Scalata: i giorni che Sorare accetta per la tappa in corso.
const partiteDaGiocare = (g, adesso = Date.now()) => Object.values(g.squadre).filter(x => Date.parse(x.ora) > adesso).length / 2;
function giorniModo(sp, modo) {
  const conFlag = sp.giornate.some(g => "club" in g);
  let gg = sp.giornate.filter(g => !conFlag || g[modo]);
  gg = gg.filter(g => partiteDaGiocare(g) > 0);
  return modo === "club" ? gg.slice(0, 1) : gg;
}
function obiettivoScalata(sp) {
  return sp.scalata?.obiettivo ?? sp.tabellone.tappe.find(t => t.livello === sp.tabellone.attuale)?.obiettivo;
}

// calcolo di una formazione, memorizzato (cambiare sezione non ricalcola).
// giornate: una (club) o più (scalata: si possono mescolare partite di giorni diversi;
// per ogni giocatore si tiene la sua partita con più punti attesi).
const memo = new Map();
function calcola(sp, giornate, obiettivo) {
  const minuto = Math.floor(Date.now() / 60000);
  const chiave = [stato.sport, giornate.map(g => g.data).join(), obiettivo, (stato.escludi[stato.sport] || []).join(), (stato.forza[stato.sport] || []).join(), minuto].join("|");
  if (memo.has(chiave)) return memo.get(chiave);
  const adesso = Date.now();
  const migliori = new Map();
  for (const g of giornate)
    for (const c of candidati(sp, g, setOf("escludi"), adesso))
      if (!migliori.has(c.gs) || c.m > migliori.get(c.gs).m) migliori.set(c.gs, c);
  const cands = [...migliori.values()].sort((a, b) => b.m - a.m);
  const iniziate = giornate.length === 1 ? Object.values(giornate[0].squadre).filter(x => Date.parse(x.ora) <= adesso).length / 2 : 0;
  const ris = ottimizza(cands, sp.formato, sp.regole, obiettivo, setOf("forza"));
  const out = { giornate, cands, ris, iniziate };
  if (memo.size > 60) memo.clear();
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
  const scena = [stato.sport, stato.tab, stato.g[stato.sport + "|" + stato.tab] ?? ""].join("|");
  view.classList.toggle("entra", scena !== ultimaScena);
  ultimaScena = scena;
  if (stato.tab === "club") renderClub(sp);
  else if (stato.tab === "scalata") renderScalata(sp);
  else if (stato.tab === "picker") renderPicker(sp);
  else renderInfo(sp);
}

function tabellone(sp) {
  const tappe = sp.tabellone.tappe;
  const att = tappe.findIndex(t => t.livello === sp.tabellone.attuale);
  const fatto = tappe.length > 1 ? Math.max(0, att) / (tappe.length - 1) * 100 : 0;
  return `<div class="board" style="--fatto:${fatto}%" role="img" aria-label="Tappa ${att + 1} di ${tappe.length}">${tappe.map(t => {
    const fatta = t.stato === "CLAIMED", attuale = t.livello === sp.tabellone.attuale;
    const ic = fatta ? "check" : attuale ? "star" : "lock";
    return `<div class="step ${fatta ? "fatta" : ""} ${attuale ? "att sel" : ""}"><span class="nodo">${icona(ic)}</span><span class="obj">${t.obiettivo}</span><span class="liv">Tappa ${t.livello + 1}</span></div>`;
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
function verdetto(p) {
  if (p == null) return "";
  if (p >= 0.8) return "Le stelle sono con te";
  if (p >= 0.5) return "Buone probabilità";
  if (p >= 0.25) return "Serve una serata buona";
  if (p >= 0.05) return "Impresa difficile";
  return "Per ora fuori portata";
}

// Info: i fattori della partita e la prova fatta sulle partite passate
function infoFattori(sp) {
  const f = sp.fattori;
  const voci = {
    avv: "<b>Avversario</b>: quanti punti concede la squadra avversaria ai giocatori del suo ruolo",
    casa: "<b>Casa o trasferta</b>: in generale e per il singolo giocatore",
    h2h: "<b>Precedenti</b>: come è andato il giocatore contro quella squadra",
    riposo: sp === DATI.sport.NBA ? "<b>Riposo</b>: partite il giorno dopo un'altra (back-to-back), sui punti e sul rischio che i più forti stiano fuori" : "<b>Riposo</b>: turni ravvicinati, sui punti e sul rischio di turnover dei più forti",
    compagni: "<b>Compagni assenti</b>: se mancano titolari, chi gioca prende più spazio",
  };
  if (!f || !f.partite) return `<p>Fattori della partita (avversario, casa/trasferta, precedenti, riposo, compagni assenti): archivio delle partite in preparazione.</p>`;
  const dal = f.dal ? new Date(f.dal).toLocaleDateString("it-IT", { month: "long", year: "numeric" }) : "";
  const attivi = new Set(f.attivi || []);
  if (f.p_riposo && Object.values(f.p_riposo).some(v => v)) attivi.add("riposo"); // almeno sul rischio di stare fuori
  const comp = f.compagni || {};
  if (comp["1"] != null) voci.compagni += ` (misurato: +${comp["1"]}% se manca poco, +${comp["2"] ?? "?"}% se manca un titolare importante, +${comp["3"] ?? "?"}% se ne mancano tanti)`;
  const pr = f.p_riposo && Object.entries(f.p_riposo).find(([, v]) => v < 0);
  if (pr) voci.riposo += ` (misurato: ${pr[1]}% di probabilità di giocare)`;
  const lista = Object.entries(voci).map(([k, t]) => `<li>${t}${attivi.has(k) ? "" : f.singoli_pct ? ` <span class="spento">(spento: nella prova non migliorava)</span>` : ""}</li>`).join("");
  const prova = f.errore_senza ? `<p class="nota"><span>Prova onesta: fattori calcolati sulle partite fino al ${new Date(f.dal_prova || f.dal).toLocaleDateString("it-IT")} e usati per prevedere le ${num(f.prestazioni_prova)} prestazioni successive. Errore medio da <b class="num">${num(f.errore_senza, 1)}</b> a <b class="num">${num(f.errore_con, 1)}</b> punti (${f.miglioramento_pct >= 0 ? "−" : "+"}${num(Math.abs(f.miglioramento_pct), 1)}%). Restano accesi solo i fattori che migliorano la previsione.</span></p>`
    : `<p class="nota"><span>${esc(f.nota || "")}: i fattori si accendono quando l'archivio basta per provarli.</span></p>`;
  return `<p>I punti attesi mescolano la forma recente (30%) con la media delle ultime 40 partite (70%): nella prova sulle partite passate sbaglia meno della sola forma.</p>
    <p>Poi li corregge per la partita, con l'archivio di <b class="num">${num(f.partite)}</b> partite da ${esc(dal)} (le più vecchie contano meno):</p><ul>${lista}</ul>${prova}`;
}

// fattori della partita in breve: "avversario +8% · riposo −4%"
const NOMI_FX = { avv: "avversario", casa: "in casa", trasf: "in trasferta", h2h: "precedenti", riposo: "riposo", compagni: "compagni assenti", gioca: "rischio riposo" };
function fattoriTesto(c) {
  if (!c.fx || !c.fx.length) return "";
  return `<div class="sub fx">${c.fx.slice(0, 3).map(([k, v]) => `<span class="${v > 0 ? "su" : "giu"}">${NOMI_FX[k] || k} ${v > 0 ? "+" : "−"}${Math.abs(v)}%</span>`).join("")}</div>`;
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
      ${fattoriTesto(c)}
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
  if (slot.every(s => s.includes("*"))) out.sort((a, b) => b[0].m - a[0].m);
  return out;
}

// giocatori disponibili nelle partite considerate, in una lista che si apre
function disponibili(sp, cands, ris) {
  const scelti = new Set((ris?.carte || []).map(c => c.gs));
  const righe = cands.slice(0, 60).map(c => {
    const ed = edizione(c.ed);
    return `<li class="carta ${scelti.has(c.gs) ? "scelto" : ""}" data-gs="${esc(c.gs)}" tabindex="0" role="button" aria-label="${esc(c.nome)}: dettagli">
      <div class="slot">${esc(c.pos.map(sigla).join("/"))}</div>
      <div class="who"><div class="nome">${esc(c.nome)}</div>
        <div class="sub">${stelle(c.stelle)}${ed ? `<span class="ed ${ed.cls}">+${num(c.bonus * 100)}%</span>` : ""}<span>${esc(c.g.clubN || "")}</span>${c.nota ? `<span class="warn">${icona("alert")}${esc(c.nota)}</span>` : ""}</div></div>
      <div class="pts"><b>${num(c.m)}</b><small>gioca ${pct(c.p)}</small></div></li>`;
  }).join("");
  const esclusi = [...setOf("escludi")];
  return `<details class="disp">
    <summary><span>I tuoi giocatori in queste partite</span><b class="num">${cands.length}</b></summary>
    <p class="nota"><span>${cands.length > 60 ? "I 60 migliori, o" : "O"}rdinati per punti attesi (bonus carta compreso). Bordo viola = in formazione. Tocca per escludere o tenere fisso.</span></p>
    <ul class="lista compatta">${righe}</ul>
  </details>
  ${esclusi.length ? `<p class="nota"><span>Esclusi da te: ${esclusi.map(gs => esc(sp.giocatori[gs]?.n || gs)).join(", ")} · <button class="link" data-azzera="escludi">rimetti tutti</button></span></p>` : ""}`;
}

function lista(sp, ris) {
  return `<ul class="lista">${assegnaSlot(sp, ris).map(([c, n], i) => riga(sp, c, ris, n, i)).join("")}</ul>`;
}
function budget(sp, ris) {
  const tetto = sp.regole.tettoStelle;
  if (!tetto) return "";
  const usate = Math.round(ris.stelle);
  const agg = new Date(DATI.aggiornato).toLocaleString("it-IT", { ...fusoRoma, weekday: "short", hour: "2-digit", minute: "2-digit" });
  return `<div class="budget" role="img" aria-label="${num(ris.stelle, 1)} stelle su ${tetto}">${Array.from({ length: tetto }, (_, i) => icona("star", i < usate ? "on" : "")).join("")}<span><b class="num">${num(ris.stelle, ris.stelle % 1 ? 1 : 0)}</b>/${tetto} stelle</span></div>
    <p class="stelle-agg">Stelle lette da Sorare ${agg}: cambiano dopo ogni partita, controlla il totale in Sorare prima di confermare.</p>`;
}
function capitanoTxt(sp, ris) {
  return ris.capitano ? `<span>capitano <b>${esc(ris.capitano.nome.split(" ").pop())}</b> +${num(sp.regole.capitano * 100)}%</span>` : "";
}
function partiteTxt(g, iniziate) {
  const n = partiteDaGiocare(g);
  return `${etichettaGiornata(g.data, sportCorrente().set.oggi)}: ${n} ${n === 1 ? "partita" : "partite"} da giocare${iniziate ? ` (${iniziate} già ${iniziate === 1 ? "iniziata" : "iniziate"}, esclusa)` : ""}`;
}

// ---------- CLUB: solo le partite del giorno, il massimo dei punti
function renderClub(sp) {
  const [g] = giorniModo(sp, "club");
  let html = `<div class="intesta"><h2>Club${sp.club ? ` <span>${esc(sp.club.nome)}</span>` : ""}</h2>
    <p>Formazione per la partita di oggi del club: conta solo il giorno, vince chi fa più punti.</p></div>`;
  if (!g) { view.innerHTML = html + `<div class="vuoto">${icona("star")}Nessuna partita da giocare oggi o domani.</div>`; return; }
  const { cands, ris, iniziate } = calcola(sp, [g], null);
  html += `<p class="quando">${icona("star")}<span>${partiteTxt(g, iniziate)}</span></p>`;
  if (!ris) { view.innerHTML = html + `<div class="vuoto">${icona("star")}Non hai abbastanza giocatori in campo (${cands.length}).</div>` + disponibili(sp, cands, ris); return; }
  html += `<section class="oracolo punti" aria-label="Punti attesi">
      <div class="verdetto"><span class="pct">${num(ris.media)}</span><div class="di">punti attesi <b>± ${num(ris.sd)}</b></div></div>
      <div class="riepilogo">${capitanoTxt(sp, ris)}${!sp.regole.tettoStelle ? `<span><b>${num(ris.stelle)}</b> stelle</span>` : ""}</div>
      ${budget(sp, ris)}
    </section>` + lista(sp, ris) + disponibili(sp, cands, ris);
  view.innerHTML = html;
}

// ---------- SCALATA: obiettivo della tappa, partite di tutti i giorni ammessi mescolate
function renderScalata(sp) {
  const obiettivo = obiettivoScalata(sp);
  const giorni = giorniModo(sp, "scalata");
  const t = sp.scalata || {};
  let html = `<div class="intesta"><h2>Scalata <span>obiettivo ${obiettivo ?? "–"}</span></h2>
    <p>Formazione con la probabilità più alta di superare l'obiettivo, mescolando partite di giorni diversi${t.tentativi != null ? ` · <b>${t.tentativi}</b> ${t.tentativi === 1 ? "tentativo rimasto" : "tentativi rimasti"} su ${t.tentativiMax}` : ""}.</p></div>`;
  html += tabellone(sp);
  if (!giorni.length || obiettivo == null) { view.innerHTML = html + `<div class="vuoto">${icona("star")}Nessun giorno disponibile per la scalata.</div>`; return; }
  const { cands, ris: r } = calcola(sp, giorni, obiettivo);
  const nPartite = giorni.reduce((n, g) => n + partiteDaGiocare(g), 0);
  const dal = etichettaGiornata(giorni[0].data, sp.set.oggi), al = etichettaGiornata(giorni.at(-1).data, sp.set.oggi);
  html += `<p class="quando">${icona("star")}<span>Partite da ${dal.toLowerCase()} a ${al.toLowerCase()}: ${nPartite} da giocare</span></p>`;
  html += `<p class="nota"><span>Se hai già una formazione in gara non serve cambiarla: questa è per il prossimo tentativo.</span></p>`;
  if (!r) { view.innerHTML = html + `<div class="vuoto">${icona("star")}Non hai abbastanza giocatori in campo (${cands.length}).</div>` + disponibili(sp, cands, r); return; }
  html += `<section class="oracolo" aria-label="Probabilità della formazione">
      ${luna(r.prob ?? 0)}
      <div class="verdetto">
        <span class="pct">${pct(r.prob).replace("%", "<small>%</small>")}</span>
        <div class="di">di superare <b>${obiettivo}</b> punti</div>
        <div class="msg">${esc(verdetto(r.prob))}</div>
      </div>
      <div class="riepilogo"><span><b>${num(r.media)}</b> punti attesi ± ${num(r.sd)}</span>${capitanoTxt(sp, r)}</div>
      ${budget(sp, r)}
    </section>` + lista(sp, r);
  html += disponibili(sp, cands, r);
  view.innerHTML = html;
  animaLuna(r.prob ?? 0);
}

// ---------- PICKER: un solo giocatore, sfida giornaliera
// NBA "Daily Picker": deve superare il suo L10 di 7 punti e fare almeno 20 punti.
// Calcio "Picker giocatore decisivo": deve fare almeno un'azione decisiva.
const PICKER = {
  NBA: { titolo: "Daily Picker", regola: "Un giocatore che superi il suo L10 di 7 punti e faccia almeno 20 punti." },
  FOOTBALL: { titolo: "giocatore decisivo", regola: "Un giocatore che faccia un'azione decisiva: gol, assist, rigore procurato, salvataggio sulla linea, intervento da ultimo uomo o rigore parato." },
};
function probPicker(sp, c) {
  const r = pPicker(stato.sport, c);
  if (!r) return null;
  return { p: r.p, info: stato.sport === "NBA" ? `deve fare ${num(r.soglia)}+ punti (L10 ${num(c.g.l10)})` : `${num(r.azioni)} azioni decisive in ${r.giocate} partite giocate` };
}
// Calcio: un giocatore che fa 100 punti vale un pacchetto argento
function sfida100(sp, cands) {
  const top = cands.map(c => ({ c, p: prob100(c) })).sort((a, b) => b.p - a.p).slice(0, 5);
  return `<h3 class="sotto">Sfida 100 punti <span>pacchetto argento</span></h3>
    <ul class="lista compatta">${top.map(({ c, p }, i) => `<li class="carta" data-gs="${esc(c.gs)}" style="--i:${i}" tabindex="0" role="button" aria-label="${esc(c.nome)}: dettagli">
      <div class="slot">${i + 1}</div>
      <div class="who"><div class="nome">${esc(c.nome)}</div><div class="sub">${esc(c.g.clubN || "")} · media ${num(c.mu)} se gioca · ${ora(c.partita.ora)}</div></div>
      <div class="pts"><b>${pct(p)}</b><small>di fare 100</small></div></li>`).join("")}</ul>
    <p class="nota"><span>100 punti sono rarissimi: sono le probabilità dei tuoi giocatori più adatti oggi.</span></p>`;
}

function renderPicker(sp) {
  const P = PICKER[stato.sport];
  const [g] = giorniModo(sp, "club");
  let html = `<div class="intesta"><h2>Picker <span>${esc(P.titolo)}</span></h2><p>${esc(P.regola)}</p></div>`;
  if (!g) { view.innerHTML = html + `<div class="vuoto">${icona("star")}Nessuna partita da giocare oggi o domani.</div>`; return; }
  const { cands, iniziate } = calcola(sp, [g], null);
  html += `<p class="quando">${icona("star")}<span>${partiteTxt(g, iniziate)}</span></p>`;
  const lista_ = cands.map(c => ({ c, r: probPicker(sp, c) })).filter(x => x.r).sort((a, b) => b.r.p - a.r.p).slice(0, 10);
  if (!lista_.length) { view.innerHTML = html + `<div class="vuoto">${icona("star")}Nessun dato per il picker oggi: arriva con il prossimo aggiornamento.</div>`; return; }
  const [primo] = lista_;
  html += `<section class="oracolo" aria-label="Probabilità del giocatore consigliato">
      ${luna(primo.r.p)}
      <div class="verdetto"><span class="pct">${pct(primo.r.p).replace("%", "<small>%</small>")}</span>
        <div class="di">consigliato: <b>${esc(primo.c.nome)}</b></div><div class="msg">${esc(verdetto(primo.r.p))}</div></div>
    </section>
    <ul class="lista">${lista_.map(({ c, r }, i) => {
      const pt = c.partita;
      return `<li class="carta${i === 0 ? " cap" : ""}" data-gs="${esc(c.gs)}" style="--i:${i}" tabindex="0" role="button" aria-label="${esc(c.nome)}: dettagli">
        <div class="slot">${i + 1}</div>
        <div class="who"><div class="nome">${esc(c.nome)}</div>
          <div class="sub">${pt.casa ? "vs" : "@"} ${esc(nomeClub(sp, pt.avv))} · ${ora(pt.ora)}</div>
          <div class="sub"><span>${esc(r.info)}</span>${c.nota ? `<span class="warn">${icona("alert")}${esc(c.nota)}</span>` : ""}</div></div>
        <div class="pts"><b>${pct(r.p)}</b><small>gioca ${pct(c.p)}</small></div></li>`;
    }).join("")}</ul>
    ${stato.sport === "FOOTBALL" ? sfida100(sp, cands) : ""}
    <p class="nota"><span>${stato.sport === "NBA" ? "Stima dai punteggi recenti: probabilità che giochi e superi la soglia." : "Stima dalle azioni decisive delle ultime 15 partite (solo attaccanti e centrocampisti più in forma)."} Se Sorare chiede anche altro nella sfida, dimmelo.</span></p>`;
  view.innerHTML = html;
  animaLuna(primo.r.p);
}

function renderInfo(sp) {
  const fine = new Date(sp.set.fine);
  const giorni = Math.ceil((fine - Date.now()) / 864e5);
  let html = `<section class="box"><h2>Le due formazioni</h2>
    <p><b>Club</b>: la partita giornaliera con il tuo club${sp.club ? ` (${esc(sp.club.nome)}, ${sp.club.membri} membri)` : ""}. Contano solo le partite del giorno e i punti di tutti si sommano: l'app sceglie la formazione con più punti attesi.</p>
    <p><b>Scalata</b>: il tuo percorso personale a tappe. Puoi mescolare giocatori di partite di giorni diversi: l'app considera le partite dei prossimi 7 giorni ammessi da Sorare e, per ogni giocatore, la sua partita migliore.</p>
    <p>Le regole della formazione (ruoli, stelle, capitano, bonus) sono le stesse.</p>
    <p><b>Picker</b>: la sfida giornaliera con un solo giocatore. L'app mette in ordine i tuoi giocatori in campo oggi per probabilità di riuscita.</p></section>`;
  html += `<section class="box"><h2>Regole lette da Sorare</h2>
    ${sp.regole.testi.map(t => `<h3>${esc(t.titolo)}</h3><ul>${t.voci.map(v => `<li>${esc(v)}</li>`).join("")}</ul>`).join("")}
    <h3>Formazione</h3><p>${sp.formato.nomi.some(Boolean) ? "Portiere, difensore, centrocampista, attaccante + un extra di movimento" : sp.formato.nomi.length + " giocatori di qualsiasi ruolo"}${sp.regole.tettoStelle ? `, al massimo ${sp.regole.tettoStelle} stelle in tutto` : ""}.</p>
    <h3>Bonus delle edizioni</h3><ul>${Object.entries(sp.bonus).filter(([k]) => k.startsWith(sp.set.nome.toLowerCase())).sort((a, b) => a[1] - b[1])
      .map(([k, v]) => { const e = edizione(k); return e ? `<li><span class="ed ${e.cls}">${esc(e.nome)}</span> +${num(v * 100)}%</li>` : ""; }).join("")}</ul>
    <p>Set ${esc(sp.set.nome)}: finisce il ${fine.toLocaleDateString("it-IT", fusoRoma)} (${giorni > 0 ? "tra " + giorni + " giorni" : "terminato"}).</p></section>`;
  html += `<section class="box"><h2>Come sceglie</h2>
    <p>Per ogni tuo giocatore stima la probabilità che giochi (partite recenti, infortuni, squalifiche) e i punti che fa se gioca (media delle ultime partite, le più recenti contano di più), poi moltiplica per il bonus della carta.</p>
    ${infoFattori(sp)}
    <p class="nota"><span>Non conosce le formazioni ufficiali del giorno: un titolare dato in panchina va escluso a mano.</span></p></section>`;
  const agg = new Date(DATI.aggiornato);
  const compl = DATI.completo ? new Date(DATI.completo).toLocaleString("it-IT", fusoRoma) : "–";
  html += `<section class="box"><h2>Dati</h2><p>Utente Sorare: <b>${esc(DATI.utente)}</b> · carte del set: <b class="num">${sp.carte.length}</b></p>
    <p>Carte aggiornate: ${agg.toLocaleString("it-IT", fusoRoma)}<br>Forma e infortuni: ${compl}</p>
    <p class="nota"><span>Si aggiorna da solo 8 volte al giorno: le carte nuove dei pacchetti compaiono entro 2–3 ore.</span></p>
    ${Object.entries(DATI.errori || {}).map(([k, v]) => `<p class="warn">${icona("alert")}Ultimo aggiornamento ${esc(k)} non riuscito: ${esc(v)}</p>`).join("")}
    <button class="btn" id="ricarica">Ricarica dati</button></section>
    <section class="box"><h2>Notifiche</h2>
    <p>Arrivano con l'app gratuita <b>ntfy</b>, sullo stesso canale di Dunk Coach: <b>dunkcoach-uggm72ix7xq6sz</b>. Se lo usi già, non devi fare niente.</p>
    <p>Ogni mattina verso le 8: club, picker e scalata di calcio e NBA. Inoltre un avviso quando superi una tappa della scalata, quando la scalata riparte e quando il tuo club sale di tappa.</p></section>`;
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
  else if (b.dataset.g != null) { stato.g[stato.sport + "|" + stato.tab] = b.dataset.g; salva(); render(); }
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
