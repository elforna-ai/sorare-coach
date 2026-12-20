// Tasto "Aggiorna": fa partire su GitHub l'aggiornamento rapido (workflow aggiorna.yml con rapido=true),
// ne segue l'avanzamento e, quando ha finito, ricarica i dati.
// Serve un token GitHub (fine-grained) con permesso "Actions: Read and write" sul solo repository
// dell'app: resta salvato solo su questo telefono (localStorage).

const API = "https://api.github.com";
const WORKFLOW = "aggiorna.yml";
const K_TOKEN = "sc-token", K_RUN = "sc-run";

export function repoApp(predef) {
  // su GitHub Pages l'indirizzo è <proprietario>.github.io/<repository>/
  if (location.hostname.endsWith(".github.io")) {
    const owner = location.hostname.split(".")[0];
    const repo = location.pathname.split("/").filter(Boolean)[0];
    if (repo) return `${owner}/${repo}`;
  }
  return predef || "";
}

export const token = () => localStorage.getItem(K_TOKEN) || "";
export const salvaToken = t => t ? localStorage.setItem(K_TOKEN, t.trim()) : localStorage.removeItem(K_TOKEN);

async function gh(repo, percorso, opzioni = {}) {
  const r = await fetch(`${API}/repos/${repo}${percorso}`, {
    ...opzioni,
    headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token()}`,
      "X-GitHub-Api-Version": "2022-11-28", ...(opzioni.body ? { "Content-Type": "application/json" } : {}) },
  });
  if (r.status === 401) throw new Error("Token non valido o scaduto: creane uno nuovo.");
  if (r.status === 403 || r.status === 404) throw new Error("Il token non ha il permesso \"Actions: Read and write\" su questo repository.");
  if (!r.ok) throw new Error(`GitHub ha risposto ${r.status}.`);
  return r.status === 204 ? null : r.json();
}

export function inCorso() {
  try { return JSON.parse(localStorage.getItem(K_RUN) || "null"); } catch { return null; }
}

export async function avvia(repo) {
  const inizio = new Date().toISOString();
  await gh(repo, `/actions/workflows/${WORKFLOW}/dispatches`, {
    method: "POST", body: JSON.stringify({ ref: "main", inputs: { rapido: true } }),
  });
  const run = { repo, inizio, id: null };
  localStorage.setItem(K_RUN, JSON.stringify(run));
  return run;
}

// Ritorna { stato: "attesa" | "in corso" | "fatto" | "errore", minuti, url }.
export async function controlla() {
  const run = inCorso();
  if (!run) return null;
  if (!run.id) {
    const d = await gh(run.repo, `/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=5`);
    const trovato = (d.workflow_runs || []).find(w => Date.parse(w.created_at) >= Date.parse(run.inizio) - 60000);
    if (!trovato) {
      if (Date.now() - Date.parse(run.inizio) > 5 * 60000) { localStorage.removeItem(K_RUN); return { stato: "errore", msg: "GitHub non ha avviato l'aggiornamento." }; }
      return { stato: "attesa", minuti: 0 };
    }
    run.id = trovato.id;
    localStorage.setItem(K_RUN, JSON.stringify(run));
  }
  const w = await gh(run.repo, `/actions/runs/${run.id}`);
  const minuti = Math.max(0, Math.round((Date.now() - Date.parse(run.inizio)) / 60000));
  if (w.status !== "completed") return { stato: w.status === "queued" ? "attesa" : "in corso", minuti, url: w.html_url };
  localStorage.removeItem(K_RUN);
  return w.conclusion === "success" ? { stato: "fatto", minuti, url: w.html_url }
    : { stato: "errore", minuti, url: w.html_url, msg: `Aggiornamento non riuscito (${w.conclusion}).` };
}

export function dimentica() { localStorage.removeItem(K_RUN); }
