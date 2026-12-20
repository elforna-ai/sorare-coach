"""Client minimo per l'API GraphQL pubblica di Sorare (https://api.sorare.com/graphql).

Senza chiave l'API accetta 20 richieste al minuto e una complessità massima di 500 per richiesta:
le richieste sono distanziate di almeno INTERVALLO secondi e i gruppi (batch) sono piccoli.
Se è impostata la variabile SORARE_APIKEY la si usa (limiti più alti) e l'attesa si accorcia.
"""
import json
import os
import time
import urllib.error
import urllib.request

URL = "https://api.sorare.com/graphql"
APIKEY = os.environ.get("SORARE_APIKEY", "").strip()
INTERVALLO = 0.35 if APIKEY else 3.5  # secondi tra due richieste
_ultima = 0.0
chiamate = 0


class ErroreAPI(Exception):
    pass


def query(testo, variabili=None, tentativi=5):
    global _ultima, chiamate
    corpo = json.dumps({"query": testo, "variables": variabili or {}}).encode()
    intestazioni = {"content-type": "application/json", "user-agent": "sorare-coach"}
    if APIKEY:
        intestazioni["APIKEY"] = APIKEY
    for n in range(tentativi):
        attesa = INTERVALLO - (time.monotonic() - _ultima)
        if attesa > 0:
            time.sleep(attesa)
        _ultima = time.monotonic()
        chiamate += 1
        try:
            req = urllib.request.Request(URL, corpo, intestazioni)
            with urllib.request.urlopen(req, timeout=60) as r:
                dati = json.load(r)
        except urllib.error.HTTPError as e:
            # 403 di CloudFront = blocco temporaneo per troppe richieste: si aspetta di più
            if e.code in (403, 429, 502, 503, 504) and n < tentativi - 1:
                attesa = 60 * (n + 1) if e.code in (403, 429) else 20 * (n + 1)
                print(f"    HTTP {e.code}, riprovo tra {attesa}s", flush=True)
                time.sleep(attesa)
                continue
            raise ErroreAPI(f"HTTP {e.code}: {e.read()[:300]!r}")
        except (urllib.error.URLError, TimeoutError) as e:
            if n < tentativi - 1:
                time.sleep(10 * (n + 1))
                continue
            raise ErroreAPI(str(e))
        if dati.get("errors"):
            msg = json.dumps(dati["errors"])[:500]
            if "rate" in msg.lower() and n < tentativi - 1:
                time.sleep(20 * (n + 1))
                continue
            raise ErroreAPI(msg)
        return dati["data"]
    raise ErroreAPI("troppi tentativi")


def a_gruppi(lista, n):
    for i in range(0, len(lista), n):
        yield lista[i:i + n]
