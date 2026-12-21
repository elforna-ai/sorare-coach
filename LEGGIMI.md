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

## Regole usate

Lette dall'API di Sorare per la tappa in corso (`setBoard` → `displayedTypedRules`, `engineConfiguration`):
obiettivo della tappa, bonus capitano (calcio: +50%), tetto di stelle (NBA: 16), bonus delle edizioni delle carte,
competizioni ammesse. Le partite di ogni giornata vengono da `cardSet.currentSet.competitionGames`.

Formato della formazione (verificato il 21/12/2026 da `user.setLiveTasksTrackStep` → `So5AppearancesRule.appearances`):
calcio POR, DIF, CEN, ATT + un extra di movimento; NBA 5 giocatori di qualsiasi ruolo.

Due formazioni per sport:
- **Club** (squad): solo le partite della giornata in corso; i punti dei membri si sommano (blog Sorare NBA "Divination"),
  quindi l'app massimizza i punti attesi. L'obiettivo della tappa del club non è leggibile senza login.
- **Scalata** (tabellone "Hot Streaks"): i giorni ammessi e i tentativi rimasti vengono da
  `setLiveTasksTrackStep { pickableDays remainingLineupsCount maxLineupsCount }`. Nella scalata si possono mescolare
  giocatori di partite di giorni diversi (detto dall'utente): l'app usa i primi 7 giorni ammessi e, per ogni giocatore,
  la sua partita con più punti attesi.
- **Player Pick**: non ancora presente; le sue regole (`DecisivePlayerPickerTask`) si leggono solo da utente collegato.
Il bonus capitano si somma al bonus della carta (non verificato).

## Come sceglie

- Probabilità di giocare: quota delle ultime 10 partite della squadra in cui ha giocato (le recenti pesano di più),
  azzerata se infortunato o squalificato, dimezzata se in dubbio.
- Punti se gioca: media pesata dei punteggi recenti (pesi 0,85^n), variabilità dai punteggi recenti.
- Punteggio della carta = punti × (1 + bonus edizione [+ bonus capitano]).
- Tra le formazioni valide (posti per ruolo, tetto di stelle, un giocatore una volta sola) sceglie quella con la
  probabilità più alta che la somma superi l'obiettivo (approssimazione normale); a parità, più punti attesi.

Nell'app si può escludere un giocatore (es. dato in panchina) o tenerlo fisso.
