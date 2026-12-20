import { test } from "node:test";
import assert from "node:assert/strict";
import { candidati, ottimizza, valuta, Phi, probabilita } from "../app/optimizer.js";

const gioc = (n, pos, stelle, mu, p = 1, club = "a") => ({ n, pos, club, stelle, p, mu, sd: 10 });

test("Phi", () => {
  assert.ok(Math.abs(Phi(0) - 0.5) < 1e-6);
  assert.ok(Math.abs(Phi(1.96) - 0.975) < 1e-3);
  assert.ok(Math.abs(probabilita(100, 100, 110) - (1 - Phi(1))) < 1e-9);
});

test("NBA: rispetta il tetto di 16 stelle e una carta per giocatore", () => {
  const giocatori = {};
  const carte = [];
  for (let i = 0; i < 12; i++) {
    const stelle = 1 + (i % 5);
    giocatori["g" + i] = gioc("G" + i, ["basketball_guard"], stelle, 10 + stelle * 8 + i);
    carte.push(["c" + i, "g" + i, "divination_standard_base"]);
  }
  carte.push(["c0bis", "g0", "divination_holo_base"]);
  const sp = { carte, giocatori, bonus: { divination_holo_base: 0.1 } };
  const giornata = { squadre: { a: { ora: "x" } }, disp: {} };
  const cands = candidati(sp, giornata);
  assert.equal(cands.filter(c => c.gs === "g0").length, 1);
  assert.equal(cands.find(c => c.gs === "g0").slug, "c0bis");
  const r = ottimizza(cands, { slot: [["*"], ["*"], ["*"], ["*"], ["*"]] }, { tettoStelle: 16 }, 150);
  assert.equal(r.carte.length, 5);
  assert.ok(r.stelle <= 16);
  assert.equal(new Set(r.carte.map(c => c.gs)).size, 5);
  // controllo a forza bruta: nessuna formazione valida ha più punti attesi a parità di probabilità ~1/0
  let max = 0;
  const L = cands;
  for (let a = 0; a < L.length; a++) for (let b = a + 1; b < L.length; b++) for (let c = b + 1; c < L.length; c++)
    for (let d = c + 1; d < L.length; d++) for (let e = d + 1; e < L.length; e++) {
      const x = [L[a], L[b], L[c], L[d], L[e]];
      if (x.reduce((s, y) => s + y.stelle, 0) > 16) continue;
      max = Math.max(max, valuta(x).media);
    }
  assert.ok(r.media <= max + 1e-9);
});

test("Calcio: un portiere, posti per ruolo, capitano +50% sulla carta migliore", () => {
  const giocatori = {
    p1: gioc("Por", ["Goalkeeper"], 3, 50), p2: gioc("Por2", ["Goalkeeper"], 3, 70),
    d1: gioc("Dif", ["Defender"], 3, 40), d2: gioc("Dif2", ["Defender"], 3, 55),
    m1: gioc("Cen", ["Midfielder"], 3, 60), f1: gioc("Att", ["Forward"], 3, 80),
    f2: gioc("Att2", ["Forward"], 3, 30, 0.2), x: gioc("Altro club", ["Forward"], 3, 99, 1, "b"),
  };
  const carte = Object.keys(giocatori).map(k => ["c" + k, k, "std"]);
  const sp = { carte, giocatori, bonus: {} };
  const cands = candidati(sp, { squadre: { a: {} }, disp: { d2: [0, "infortunato"] } });
  assert.ok(!cands.some(c => c.gs === "x"), "il club che non gioca è escluso");
  const formato = { slot: [["Goalkeeper"], ["Defender"], ["Midfielder"], ["Forward"], ["Defender", "Midfielder", "Forward"]] };
  const r = ottimizza(cands, formato, { capitano: 0.5 }, 300);
  const nomi = r.carte.map(c => c.gs);
  assert.equal(nomi.filter(n => n.startsWith("p")).length, 1);
  assert.ok(nomi.includes("p2"));
  assert.ok(!nomi.includes("d2"), "infortunato non scelto");
  assert.equal(r.capitano.gs, "f1");
  // 70 + 40 + 60 + 80*1.5 + 0.2*30 (d2 è fuori, l'extra è f2)
  assert.ok(Math.abs(r.media - (70 + 40 + 60 + 120 + 6)) < 1e-9);
});

test("forza un giocatore", () => {
  const giocatori = {};
  const carte = [];
  for (let i = 0; i < 8; i++) {
    giocatori["g" + i] = gioc("G" + i, ["basketball_center"], 2, 50 - i * 5);
    carte.push(["c" + i, "g" + i, "s"]);
  }
  const cands = candidati({ carte, giocatori, bonus: {} }, { squadre: { a: {} }, disp: {} });
  const r = ottimizza(cands, { slot: Array(5).fill(["*"]) }, { tettoStelle: 16 }, 100, new Set(["g7"]));
  assert.ok(r.carte.some(c => c.gs === "g7"));
});
