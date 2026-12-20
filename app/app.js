import { candidati, ottimizza, sigla, momenti } from "./optimizer.js";
import * as agg from "./aggiorna.js";

const $ = s => document.querySelector(s);
const view = $("#view");
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const num = (x, d = 0) => x == null ? "–" : Number(x).toLocaleString("it-IT", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = x => x == null ? "–" : (x >= 0.995 ? ">99" : x < 0.005 ? "<1" : num(x * 100)) + "%";

let DATI = null;
const stato = JSON.parse(localStorage.getItem("sc-stato") || "{}");
stato.sport ||= "FOOTBALL";
stato.tab ||= "form";
stato.g ||= {};          // giornata scelta per sport
stato.tappa ||= {};      // tappa scelta per sport (livello)
stato.escludi ||= {};    // { sport: [slug giocatore] }
stato.forza ||= {};
const salva = () => localStorage.setItem("sc-stato", JSON.stringify(stato));
const setOf = (k) => new Set(stato[k][stato.sport] || []);

const EDIZIONI = { standard: "Standard", shiny: "Shiny", holo: "Holo", full_art: "Full Art" };
function nomeEdizione(ed) {
  if (!ed) return "";
  const s = ed.replace(/^[a-z]+_/, "");
  for (const [k, v] of Object.entries(EDIZIONI)) if (s.startsWith(k)) return v + (s.includes("variant") ? " " + s.split("_").pop() : "");
  return s;
}
const fusoRoma = { timeZone: "Europe/Rome" };
const ora = iso => new Date(iso).toLocaleTimeString("it-IT", { ...fusoRoma, hour: "2-digit", minute: "2-digit" });
const giorno = iso => new Date(iso).toLocaleDateString("it-IT", { ...fusoRoma, weekday: "short", day: "numeric", month: "numeric" });
function etichettaGiornata(d, oggi) {
  if (d === oggi) return "Oggi";
  const t = new Date(oggi + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + 1);
  if (d === t.toISOString().slice(0, 10)) return "Domani";
  return new Date(d + "T12:00:00Z").toLocaleDateString("it-IT", { weekday: "short", day: "numeric", month: "numeric", timeZone: "UTC" });
}

function nomeClub(sp, slug) {
  for (const g of Object.values(sp.giocatori)) if (g.club === slug && g.clubN) return g.clubN;
  return slug.split("-").slice(0, 2).map(w => w[0].toUpperCase() + w.slice(1)).join(" ");
}

async function carica(forzaRete = false) {
  try {
    const r = await fetch("data.json", { cache: forzaRete ? "reload" : "no-cache" });
    DATI = await r.json();
  } catch (e) {
    view.innerHTML = `<div class="vuoto">Dati non disponibili. Riprova quando sei online.</div>`;
    return;
  }
  render();
}

function sportCorrente() {
  return DATI?.sport?.[stato.sport];
}

function calcola(sp) {
  const gi = Math.min(stato.g[stato.sport] ?? 0, sp.giornate.length - 1);
  const giornata = sp.giornate[gi];
  const tappe = sp.tabellone.tappe;
  const livello = stato.tappa[stato.sport] ?? sp.tabellone.attuale;
  const tappa = tappe.find(t => t.livello === livello) || tappe[0];
  if (!giornata) return { gi, giornata, tappa, cands: [], ris: null };
  const cands = candidati(sp, giornata, setOf("escludi"), Date.now());
  const iniziate = Object.values(giornata.squadre).filter(x => Date.parse(x.ora) <= Date.now()).length / 2;
  const ris = ottimizza(cands, sp.formato, sp.regole, tappa?.obiettivo, setOf("forza"));
  return { gi, giornata, tappa, cands, ris, iniziate };
}

function render() {
  document.querySelectorAll(".seg button").forEach(b => b.classList.toggle("on", b.dataset.sport === stato.sport));
  document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === stato.tab));
  const sp = sportCorrente();
  if (!sp) {
    view.innerHTML = `<div class="vuoto">Nessun dato per questo sport.${DATI?.errori?.[stato.sport] ? "<br><small>" + esc(DATI.errori[stato.sport]) + "</small>" : ""}</div>`;
    return;
  }
  if (stato.tab === "form") renderFormazione(sp);
  else if (stato.tab === "carte") renderCarte(sp);
  else renderInfo(sp);
}

function tabellone(sp, tappa) {
  return `<div class="board">${sp.tabellone.tappe.map(t => {
    const cls = [t.livello === tappa?.livello ? "sel" : "", t.stato === "CLAIMED" ? "fatta" : "", t.livello === sp.tabellone.attuale ? "att" : ""].join(" ");
    return `<button class="step ${cls}" data-tappa="${t.livello}"><span>Tappa ${t.livello + 1}</span><b>${t.obiettivo}</b></button>`;
  }).join("")}</div>`;
}

function giornate(sp, gi) {
  return `<div class="chips">${sp.giornate.map((g, i) => {
    const n = Object.keys(g.squadre).length / 2;
    return `<button class="chip ${i === gi ? "on" : ""}" data-g="${i}">${etichettaGiornata(g.data, sp.set.oggi)}<small>${n} partite</small></button>`;
  }).join("")}</div>`;
}

function riga(sp, c, ris, slotNome) {
  const cap = ris.capitano === c;
  const [m] = momenti(c, cap ? sp.regole.capitano : 0);
  const pt = c.partita;
  const avv = `${pt.casa ? "vs" : "@"} ${esc(nomeClub(sp, pt.avv))} · ${giorno(pt.ora)} ${ora(pt.ora)}`;
  const forzato = setOf("forza").has(c.gs);
  return `<li class="carta" data-gs="${esc(c.gs)}">
    <div class="slot">${esc(slotNome)}</div>
    <div class="who">
      <div class="nome">${esc(c.nome)}${cap ? ' <span class="badge cap">C</span>' : ""}${forzato ? ' <span class="badge">fisso</span>' : ""}</div>
      <div class="sub">${esc(c.g.clubN || "")} ${avv}</div>
      <div class="sub">${"★".repeat(Math.round(c.stelle))} ${c.bonus ? `<span class="ed">${esc(nomeEdizione(c.ed))} +${num(c.bonus * 100)}%</span>` : ""}
        ${c.nota ? `<span class="warn">${esc(c.nota)}</span>` : ""}${c.p < 0.6 && !c.nota ? `<span class="warn">gioca poco (${pct(c.p)})</span>` : ""}</div>
    </div>
    <div class="pts"><b>${num(m, 0)}</b><small>gioca ${pct(c.p)}</small></div>
  </li>`;
}

function assegnaSlot(sp, ris) {
  // ordina le carte scelte nei posti del formato (POR, DIF, CEN, ATT, EXTRA)
  const slot = sp.formato.slot, nomi = sp.formato.nomi;
  const rest = [...ris.carte], out = [];
  slot.forEach((s, i) => {
    const k = rest.findIndex(c => s.includes("*") || c.pos.some(p => s.includes(p)));
    if (k >= 0) { const c = rest.splice(k, 1)[0]; out.push([c, nomi[i] || c.pos.map(sigla).join("/")]); }
  });
  rest.forEach(c => out.push([c, ""]));
  return out;
}

function renderFormazione(sp) {
  const { gi, giornata, tappa, cands, ris, iniziate } = calcola(sp);
  let html = tabellone(sp, tappa) + giornate(sp, gi);
  if (iniziate) html += `<p class="nota">${num(iniziate)} partite di questa giornata sono già iniziate: i loro giocatori non sono considerati.</p>`;
  if (!giornata) {
    html += `<div class="vuoto">Nessuna giornata nei prossimi giorni.</div>`;
  } else if (!ris) {
    html += `<div class="vuoto">Non ci sono abbastanza carte di giocatori che giocano in questa giornata (${cands.length} disponibili).</div>`;
  } else {
    const tetto = sp.regole.tettoStelle;
    html += `<section class="esito">
      <div class="big"><span>Probabilità di superare ${tappa.obiettivo}</span><b>${pct(ris.prob)}</b></div>
      <div class="stats">
        <div><span>Punti attesi</span><b>${num(ris.media)}</b><small>± ${num(ris.sd)}</small></div>
        <div><span>Stelle</span><b>${num(ris.stelle, ris.stelle % 1 ? 1 : 0)}</b><small>${tetto ? "su " + tetto : "nessun tetto"}</small></div>
        <div><span>Capitano</span><b>${sp.regole.capitano ? "+" + num(sp.regole.capitano * 100) + "%" : "–"}</b><small>${ris.capitano ? esc(ris.capitano.nome.split(" ").pop()) : "non previsto"}</small></div>
      </div>
    </section>
    <ul class="lista">${assegnaSlot(sp, ris).map(([c, n]) => riga(sp, c, ris, n)).join("")}</ul>`;
    if (tetto && ris.stelle === tetto) html += `<p class="nota">La formazione usa esattamente ${tetto} stelle: il blog di Sorare dice "16 o meno", il testo della regola nell'API dice "sotto 16". Se Sorare la rifiuta, dimmelo.</p>`;
    if (!sp.formato.verificato) html += `<p class="nota">Formato della formazione (POR, DIF, CEN, ATT + extra) presunto: l'API di Sorare non lo indica per Arcade. Se nell'app Sorare è diverso, dimmelo.</p>`;
    const esc_ = setOf("escludi");
    if (esc_.size) html += `<p class="nota">Esclusi da te: ${[...esc_].map(gs => esc(sp.giocatori[gs]?.n || gs)).join(", ")} · <button class="link" data-azzera="escludi">rimetti tutti</button></p>`;
    html += `<p class="nota">Tocca un giocatore per escluderlo o tenerlo fisso. Stime: probabilità di giocare e punti dalle ultime partite; si aggiornano più volte al giorno.</p>`;
  }
  view.innerHTML = html;
}

function renderCarte(sp) {
  const { gi, giornata, cands, ris } = calcola(sp);
  const scelti = new Set((ris?.carte || []).map(c => c.gs));
  const filtro = stato.filtro || "";
  const posizioni = [...new Set(cands.flatMap(c => c.pos))];
  let html = giornate(sp, gi);
  html += `<div class="chips small"><button class="chip ${!filtro ? "on" : ""}" data-filtro="">Tutti</button>${posizioni.map(p => `<button class="chip ${filtro === p ? "on" : ""}" data-filtro="${esc(p)}">${esc(sigla(p))}</button>`).join("")}</div>`;
  const lista = cands.filter(c => !filtro || c.pos.includes(filtro)).slice(0, 80);
  html += `<p class="nota">${cands.length} tuoi giocatori giocano in questa giornata${giornata ? "" : ""}. Ordinati per punti attesi (bonus carta compreso).</p>`;
  html += `<ul class="lista compatta">${lista.map(c => `<li class="carta ${scelti.has(c.gs) ? "scelto" : ""}" data-gs="${esc(c.gs)}">
      <div class="slot">${esc(c.pos.map(sigla).join("/"))}</div>
      <div class="who"><div class="nome">${esc(c.nome)}</div>
        <div class="sub">${"★".repeat(Math.round(c.stelle))} · ${esc(c.g.clubN || "")} ${c.bonus ? `· <span class="ed">+${num(c.bonus * 100)}%</span>` : ""} ${c.nota ? `<span class="warn">${esc(c.nota)}</span>` : ""}</div></div>
      <div class="pts"><b>${num(c.m)}</b><small>gioca ${pct(c.p)}</small></div></li>`).join("")}</ul>`;
  const esclusi = [...setOf("escludi")];
  if (esclusi.length) html += `<p class="nota">Esclusi: ${esclusi.map(gs => esc(sp.giocatori[gs]?.n || gs)).join(", ")} · <button class="link" data-azzera="escludi">rimetti tutti</button></p>`;
  view.innerHTML = html;
}

function renderInfo(sp) {
  const fine = new Date(sp.set.fine);
  const giorni = Math.ceil((fine - Date.now()) / 864e5);
  let html = `<section class="box"><h2>Set ${esc(sp.set.nome)}</h2>
    <p>Finisce il ${fine.toLocaleDateString("it-IT", fusoRoma)} (${giorni > 0 ? "tra " + giorni + " giorni" : "terminato"}).</p>
    <p>Tue carte del set: <b>${sp.carte.length}</b> · giocatori: <b>${Object.keys(sp.giocatori).length}</b></p></section>`;
  html += `<section class="box"><h2>Regole della tappa ${sp.tabellone.attuale + 1}</h2><p class="nota">Lette dall'API di Sorare.</p>
    ${sp.regole.testi.map(t => `<h3>${esc(t.titolo)}</h3><ul>${t.voci.map(v => `<li>${esc(v)}</li>`).join("")}</ul>`).join("")}
    <h3>Bonus delle edizioni</h3><ul>${Object.entries(sp.bonus).filter(([k]) => k.startsWith(sp.set.nome.toLowerCase())).sort((a, b) => a[1] - b[1])
      .map(([k, v]) => `<li>${esc(nomeEdizione(k))}: +${num(v * 100)}%</li>`).join("")}</ul>
    <h3>Formazione</h3><p>${sp.formato.nomi.length} carte${sp.formato.verificato ? "" : " (POR, DIF, CEN, ATT + extra: formato presunto, non indicato dall'API)"}${sp.regole.tettoStelle ? `, al massimo ${sp.regole.tettoStelle} stelle in tutto` : ""}.</p></section>`;
  html += `<section class="box"><h2>Come sceglie</h2>
    <p>Per ogni tuo giocatore che gioca nella giornata stima la probabilità che scenda in campo (quante partite recenti ha giocato, infortuni e squalifiche) e i punti che fa se gioca (media delle ultime partite, le più recenti contano di più). Moltiplica per il bonus della carta e, nel calcio, aggiunge il bonus capitano alla carta migliore.</p>
    <p>Tra le formazioni valide sceglie quella con la probabilità più alta di superare l'obiettivo della tappa selezionata; a parità, quella con più punti attesi.</p>
    <p class="nota">Limiti: non conosce le formazioni ufficiali del giorno né l'avversario; un titolare dato in panchina va escluso a mano.</p></section>`;
  const aggData = new Date(DATI.aggiornato);
  const compl = DATI.completo ? new Date(DATI.completo).toLocaleString("it-IT", fusoRoma) : "–";
  html += `<section class="box"><h2>Dati</h2><p>Utente Sorare: <b>${esc(DATI.utente)}</b></p>
    <p>Carte aggiornate: ${aggData.toLocaleString("it-IT", fusoRoma)}${DATI.modo === "rapido" ? " (rapido)" : ""}</p>
    <p>Forma e infortuni aggiornati: ${compl}</p>
    <p class="nota">Automatico: completo 4 volte al giorno (circa 8:15, 12:15, 17:15, 22:15) e rapido 4 volte (circa 10:45, 14:45, 19:45, 0:45). Dopo aver aperto dei pacchetti usa il tasto ↻ in alto.</p>
    ${Object.entries(DATI.errori || {}).map(([k, v]) => `<p class="warn">Ultimo aggiornamento ${esc(k)} non riuscito: ${esc(v)}</p>`).join("")}
    <button class="btn" id="agg2">Aggiorna le carte ora</button> <button class="btn ghost" id="ricarica">Ricarica dati</button></section>`;
  view.innerHTML = html;
}

function apriScheda(gs) {
  const sp = sportCorrente();
  const g = sp.giocatori[gs];
  if (!g) return;
  const esclusi = setOf("escludi"), fissi = setOf("forza");
  const ultimi = (g.ultimi || []).map(x => x == null ? "–" : num(x)).join(" · ");
  const body = $("#sheet .sheet-body");
  body.innerHTML = `<h2>${esc(g.n)}</h2>
    <p class="sub">${esc(g.clubN || "")} · ${esc(g.pos.map(sigla).join("/"))} · ${"★".repeat(Math.round(g.stelle || 0))}</p>
    <div class="stats">
      <div><span>L10</span><b>${num(g.l10)}</b></div><div><span>L15</span><b>${num(g.l15)}</b></div>
      <div><span>Se gioca</span><b>${num(g.mu)}</b><small>± ${num(g.sd)}</small></div><div><span>Gioca</span><b>${pct(g.p)}</b></div>
    </div>
    <p class="sub">Ultime 5 (la prima è la più recente): ${ultimi}</p>
    <div class="azioni">
      <button class="btn ${fissi.has(gs) ? "on" : ""}" data-az="forza">${fissi.has(gs) ? "Non più fisso" : "Tienilo fisso"}</button>
      <button class="btn ${esclusi.has(gs) ? "on" : ""}" data-az="escludi">${esclusi.has(gs) ? "Rimetti" : "Escludi"}</button>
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
    $("#sheet").classList.add("hidden");
  };
  $("#sheet").classList.remove("hidden");
}

document.addEventListener("click", e => {
  const t = e.target;
  const b = t.closest("button, li.carta");
  if (!b) { if (t.id === "sheet") $("#sheet").classList.add("hidden"); return; }
  if (b.dataset.sport) { stato.sport = b.dataset.sport; salva(); render(); }
  else if (b.dataset.tab) { stato.tab = b.dataset.tab; salva(); render(); window.scrollTo(0, 0); }
  else if (b.dataset.g != null) { stato.g[stato.sport] = +b.dataset.g; salva(); render(); }
  else if (b.dataset.tappa != null) { stato.tappa[stato.sport] = +b.dataset.tappa; salva(); render(); }
  else if (b.dataset.filtro != null) { stato.filtro = b.dataset.filtro; salva(); render(); }
  else if (b.dataset.azzera) { stato[b.dataset.azzera][stato.sport] = []; salva(); render(); }
  else if (b.id === "ricarica") carica(true);
  else if (b.matches("li.carta")) apriScheda(b.dataset.gs);
});


// ---- Aggiornamento dal telefono (tasto ↻) ----
const banner = $("#banner");
function mostraBanner(testo, tipo = "") {
  banner.className = "banner " + tipo;
  banner.innerHTML = testo;
}
const nascondiBanner = () => banner.className = "banner hidden";
let timer = null;

function apriAggiorna() {
  const repo = agg.repoApp(DATI?.repo);
  const body = $("#sheet .sheet-body");
  const t = agg.token();
  const quando = DATI ? new Date(DATI.aggiornato).toLocaleString("it-IT", { ...fusoRoma, dateStyle: "short", timeStyle: "short" }) : "–";
  const link = `https://github.com/settings/personal-access-tokens/new?name=${encodeURIComponent("Sorare Coach")}&description=${encodeURIComponent("Tasto Aggiorna dell'app")}&target_name=${encodeURIComponent(repo.split("/")[0] || "")}&expires_in=none&actions=write`;
  body.innerHTML = `<h2>Aggiorna le carte</h2>
    <p class="sub">Ultimo aggiornamento: ${quando}. Scarica le carte nuove dei pacchetti (calcio e NBA) e i loro giocatori: circa 3 minuti.</p>
    ${t ? `<div class="azioni"><button class="btn" data-a="via">Aggiorna ora</button><button class="btn ghost" data-a="chiudi">Chiudi</button></div>
      <p class="nota">Token GitHub salvato su questo telefono · <button class="link" data-a="toglitoken">rimuovi</button></p>`
    : `<p>Per farlo partire da qui serve, una volta sola, un token GitHub:</p>
      <ol class="passi">
        <li><a href="${link}" target="_blank" rel="noopener">Apri la pagina per creare il token</a> (accedi a GitHub se serve).</li>
        <li>Resource owner: <b>${esc(repo.split("/")[0] || "il tuo account")}</b>. Repository access: <b>Only select repositories</b> → <b>${esc(repo.split("/")[1] || "sorare-coach")}</b>.</li>
        <li>Permissions → Repository permissions → <b>Actions: Read and write</b> (nient'altro). Scadenza: quella che preferisci.</li>
        <li>Generate token, copialo e incollalo qui sotto.</li>
      </ol>
      <input class="campo" id="tok" type="password" autocomplete="off" placeholder="github_pat_…">
      <div class="azioni"><button class="btn" data-a="salva">Salva e aggiorna</button><button class="btn ghost" data-a="chiudi">Chiudi</button></div>
      <p class="nota">Il token resta solo su questo telefono e permette soltanto di avviare gli aggiornamenti di questa app.</p>`}`;
  body.onclick = async e => {
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (!a) return;
    if (a === "chiudi") return $("#sheet").classList.add("hidden");
    if (a === "toglitoken") { agg.salvaToken(""); return apriAggiorna(); }
    if (a === "salva") {
      const v = $("#tok").value.trim();
      if (!v) return;
      agg.salvaToken(v);
    }
    $("#sheet").classList.add("hidden");
    try {
      if (!repo) throw new Error("Non so quale repository aggiornare.");
      mostraBanner("Avvio l'aggiornamento su GitHub…");
      await agg.avvia(repo);
      segui();
    } catch (err) {
      mostraBanner(esc(err.message), "err");
    }
  };
  $("#sheet").classList.remove("hidden");
}

async function segui() {
  clearTimeout(timer);
  if (!agg.inCorso()) { $("#agg").classList.remove("gira"); return; }
  $("#agg").classList.add("gira");
  let r;
  try { r = await agg.controlla(); } catch (err) { r = { stato: "errore", msg: err.message }; agg.dimentica(); }
  if (!r) { $("#agg").classList.remove("gira"); return; }
  if (r.stato === "attesa" || r.stato === "in corso") {
    mostraBanner(`Aggiornamento ${r.stato === "attesa" ? "in coda" : "in corso"}${r.minuti ? ` da ${r.minuti} min` : ""} (di solito 3–4 minuti)…`);
    timer = setTimeout(segui, 15000);
    return;
  }
  $("#agg").classList.remove("gira");
  if (r.stato === "fatto") {
    const prima = DATI?.aggiornato;
    await carica(true);
    mostraBanner(DATI?.aggiornato !== prima ? "Carte aggiornate ✓" : "Aggiornamento finito: i dati nuovi arrivano entro un paio di minuti, poi in Regole tocca «Ricarica dati».", "ok");
    setTimeout(nascondiBanner, 8000);
  } else {
    mostraBanner(`${esc(r.msg || "Aggiornamento non riuscito.")}${r.url ? ` <a href="${r.url}" target="_blank" rel="noopener">Dettagli</a>` : ""}`, "err");
  }
}

$("#agg").addEventListener("click", () => agg.inCorso() ? segui() : apriAggiorna());
document.addEventListener("click", e => { if (e.target.id === "agg2") apriAggiorna(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden && agg.inCorso()) segui(); });

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
carica().then(segui);
