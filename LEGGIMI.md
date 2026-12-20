# Sorare Coach

Consigli di formazione per **Sorare Arcade** (la modalità gratuita), calcio e NBA: per ogni giornata sceglie
le 5 carte con la probabilità più alta di superare l'obiettivo della tappa del tabellone.

## Come è fatto

| Cartella | Cosa c'è |
|---|---|
| `pipeline/aggiorna.py` | Scarica da Sorare (API pubblica) carte, tabellone Arcade, regole della tappa, partite delle prossime giornate e forma dei giocatori; scrive `app/data.json` |
| `pipeline/modello.py` | Stima per ogni giocatore: probabilità di giocare, punti se gioca, variabilità |
| `pipeline/config.json` | Nome utente Sorare, sport, quante giornate scaricare |
| `app/` | L'app per iPhone (web app installabile): `index.html`, `app.js`, `optimizer.js`, `style.css` |
| `test/` | Test dell'ottimizzatore: `node --test test/*.mjs` |
| `cache/` | Carte già scaricate (edizione e giocatore non cambiano) |

## Aggiornare i dati

```
python pipeline/aggiorna.py            # completo: forma e infortuni di tutti i giocatori (~8 minuti)
python pipeline/aggiorna.py --rapido   # solo carte nuove, giocatori nuovi e partite (~3 minuti)
```

Senza chiave l'API di Sorare accetta 20 richieste al minuto, quindi un aggiornamento dura alcuni minuti.
Su GitHub (`.github/workflows/aggiorna.yml`) parte da solo: completo alle ~8:15, 12:15, 17:15, 22:15 e
rapido alle ~10:45, 14:45, 19:45, 0:45 (ora italiana, d'inverno). Circa 45 minuti di GitHub Actions al giorno.

### Tasto ↻ nell'app

Dopo aver aperto dei pacchetti, il tasto ↻ in alto fa partire l'aggiornamento rapido su GitHub, ne mostra
l'avanzamento e ricarica i dati quando ha finito. La prima volta chiede un token GitHub *fine-grained* con
accesso al solo repository `sorare-coach` e il solo permesso **Actions: Read and write**; resta salvato
nel telefono (localStorage) e si può rimuovere dalla stessa schermata.
Una chiave API (gratuita, da sorare.com/settings/developer) messa nel secret `SORARE_APIKEY` lo rende molto più veloce.

## Regole usate

Lette dall'API di Sorare per la tappa in corso (`setBoard` → `displayedTypedRules`, `engineConfiguration`):
obiettivo della tappa, bonus capitano (calcio: +50%), tetto di stelle (NBA: 16), bonus delle edizioni delle carte,
competizioni ammesse. Le partite di ogni giornata vengono da `cardSet.currentSet.competitionGames`.

Non verificato: il formato della formazione nel calcio (POR, DIF, CEN, ATT + un extra di movimento) è quello classico
di Sorare; l'API non lo espone per Arcade. Nell'NBA si assume nessun vincolo di ruolo.
Il bonus capitano si somma al bonus della carta (non verificato).

## Come sceglie

- Probabilità di giocare: quota delle ultime 10 partite della squadra in cui ha giocato (le recenti pesano di più),
  azzerata se infortunato o squalificato, dimezzata se in dubbio.
- Punti se gioca: media pesata dei punteggi recenti (pesi 0,85^n), variabilità dai punteggi recenti.
- Punteggio della carta = punti × (1 + bonus edizione [+ bonus capitano]).
- Tra le formazioni valide (posti per ruolo, tetto di stelle, un giocatore una volta sola) sceglie quella con la
  probabilità più alta che la somma superi l'obiettivo (approssimazione normale); a parità, più punti attesi.

Nell'app si può escludere un giocatore (es. dato in panchina) o tenerlo fisso.
