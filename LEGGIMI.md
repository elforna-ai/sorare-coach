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
- Punti se gioca: 30% forma recente (media pesata delle ultime partite, pesi 0,85^n) + 70% media delle ultime
  40 partite dall'archivio (nella prova sulle partite passate sbaglia meno della sola forma).
- Fattori della partita (`pipeline/fattori.py`), dall'archivio delle partite della stagione in corso e della
  precedente (`pipeline/storico.py`, le partite vecchie pesano la metà ogni 150 giorni): avversario per ruolo,
  casa/trasferta, precedenti contro quella squadra, riposo (back-to-back, turni ravvicinati: punti e probabilità
  che i più forti giochino), compagni titolari assenti (chi gioca prende più spazio).
  Ogni aggiornamento fa una prova: fattori stimati sulle partite fino a 4 settimane fa, usati per prevedere le
  successive; resta acceso solo ciò che riduce l'errore. I numeri della prova sono nella schermata Info.
  L'archivio si riempie un po' a ogni aggiornamento (60 richieste); la base iniziale è in `pipeline/storico_base/`.
- Punteggio della carta = punti × (1 + bonus edizione [+ bonus capitano]).
- Tra le formazioni valide (posti per ruolo, tetto di stelle, un giocatore una volta sola) sceglie quella con la
  probabilità più alta che la somma superi l'obiettivo (approssimazione normale); a parità, più punti attesi.

Nell'app si può escludere un giocatore (es. dato in panchina) o tenerlo fisso.

## Picker

- NBA "Daily Picker": un giocatore che superi il suo L10 di 7 punti e faccia almeno 20 punti
  (regola dallo screenshot dell'app Sorare). Probabilità = gioca × P(punti ≥ max(L10+7, 20)).
- Calcio "Picker giocatore decisivo": almeno un'azione decisiva positiva (gol, assist, rigore procurato,
  salvataggio sulla linea, ultimo uomo, rigore parato: `positiveDecisiveStats`). Media per partita giocata
  nelle ultime 15 (`playerGameScores`, 4 giocatori per richiesta: solo i 48 attaccanti/centrocampisti più forti in
  campo nella giornata del club, cache 20 ore), P = gioca × (1 − e^(−media)).
- Calcio, sfida 100 punti (pacchetto argento): P(punteggio ≥ 100) con la stessa stima dei punti.

## Notifiche

`pipeline/notifiche.py` gira dopo ogni aggiornamento e manda con ntfy (canale in `pipeline/notifiche.json`, lo stesso
di Dunk Coach; il secret `NTFY_TOPIC` ha la precedenza): il riepilogo del mattino (una volta al giorno, dalle 8),
tappa della scalata superata o ripartita (cambia l'obiettivo), club che sale di tappa. Lo stato è in
`cache/notifiche.json`. Il riepilogo usa `pipeline/riepilogo.mjs`, con lo stesso ottimizzatore dell'app.
Prova: `python pipeline/notifiche.py --prova`; messaggio di prova: `python pipeline/notifiche.py --messaggio "ciao"`.
