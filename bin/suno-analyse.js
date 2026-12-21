#!/usr/bin/env node
/* KlangTresor · Copyright (c) 2026 Caspar_D · MIT, siehe LICENSE */
/**
 * Sunos eigene Analyse je Lied holen: Tonart, Tempo, Taktart, Klangbeschreibung - dazu die eingestellte Stimme.
 *
 *   node bin/suno-analyse.js                 alle eigenen Titel ohne Eintrag, neueste zuerst
 *   node bin/suno-analyse.js <id> [<id>…]    nur diese (auch neu holen)
 *   node bin/suno-analyse.js --bis-minuten 10
 *   node bin/suno-analyse.js --still
 *
 * Ergebnis: library/suno-analyse.json
 *   { stand, songs: { id: { key, bpm, takt, labels, terms, stimme, status, fassung, stand } } }
 *   labels  [[„vocal:breathy“, 0.91], …] - Sunos Hör-Modell, mit Wahrscheinlichkeit; terms dieselben als Wörter
 *   stimme  metadata.vocal_gender aus /v0/audio/{id} („female“, „male“), nur wenn bei Suno eingestellt
 * Klangbeschreibung und Stimme werden vorerst nur gespeichert, nicht angezeigt (Caspar_D, 21.12.2026).
 *
 * WARUM SUNO UND NICHT NUR toene.js (Messung 21.12.2026, 10 neueste Titel): Der Grundton aus dem Bass auf der
 * Eins stimmte 6-mal mit Suno überein, dreimal lag er genau eine Quinte darüber (die Dominante). Basic Pitch auf
 * dem Gesang gab bei den strittigen dreimal Suno recht. Sunos Angabe kommt darum vorn, die eigene bleibt daneben.
 *
 * Braucht den Zugang aus bin/suno-zugang.js (im Morgenlauf-Fenster „Mit Suno verbinden“). Ohne ihn passiert
 * nichts. Suno rechnet die Analyse beim ersten Abruf, höchstens fünf Lieder zugleich; bis dahin heißt es
 * „processing“. Abruf und Rechnung kosten laut Suno nichts.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Z = require('./suno-zugang.js');
const K = require('./katalog.js');

const ZIEL = path.join(__dirname, '..', 'library', 'suno-analyse.json');
const args = process.argv.slice(2);
const still = args.includes('--still');
const nur = args.filter(a => /^[0-9a-f-]{36}$/i.test(a));
const bisMin = (() => { const i = args.indexOf('--bis-minuten'); return i >= 0 ? +args[i + 1] : 0; })();
const GLEICHZEITIG = 5, WARTE_MS = 5000, HOECHSTENS_MS = 4 * 60000;
const sag = (...x) => { if (!still) console.log(...x); };

/* Die Adresse steht in Sunos Beschreibung nicht; erprobt wird sie beim ersten Lauf. */
const ADRESSE = (id) => `/v0/audio/${id}/analysis`;
/* Fassung 2 (21.12.2026): mit Klangbeschreibung und Stimme. Ältere Einträge werden einmal nachgeholt. */
const FASSUNG = 2;

function lesen() { try { return JSON.parse(fs.readFileSync(ZIEL, 'utf8')); } catch (e) { return { songs: {} }; } }
function schreiben(d) { d.stand = new Date().toISOString(); const t = ZIEL + '.tmp'; fs.writeFileSync(t, JSON.stringify(d)); fs.renameSync(t, ZIEL); }

(async () => {
  if (!Z.stand().verbunden) { console.log('– nicht mit Suno verbunden, übersprungen'); return; }
  const kat = K.lesen(); if (!kat) { sag('  Suno-Analyse: noch kein Katalog.'); return; }
  const d = lesen(); d.songs = d.songs || {};
  let liste = Object.values(kat.songs || {}).filter(s => !s.fremd)
    .sort((a, b) => String(b.erstellt || '').localeCompare(String(a.erstellt || '')));
  if (nur.length) liste = liste.filter(s => nur.includes(s.id));
  /* „unavailable“ heißt bei Suno: kein Lauf mehr. Erst nach einer Woche wieder fragen. */
  else liste = liste.filter(s => { const e = d.songs[s.id];
    return !e || (e.fassung || 1) < FASSUNG || (e.status === 'unavailable' && Date.now() - Date.parse(e.stand) > 7 * 864e5); });
  if (!liste.length) { console.log('✓ nichts Neues'); return; }
  sag(`  Suno-Analyse: ${liste.length} Lied(er)`);
  const ende = bisMin ? Date.now() + bisMin * 60000 : Infinity;

  let fertig = 0, ohne = 0, fehler = 0, i = 0;
  async function eins(s) {
    const t0 = Date.now();
    for (;;) {
      const r = await Z.holen(ADRESSE(s.id));
      if (r.status !== 200 || !r.daten) {
        fehler++; sag(`  ${s.titel}: HTTP ${r.status}`);
        if (r.status === 404 && !nur.length && fehler >= 3 && fertig === 0) throw new Error('Adresse gibt es nicht (404) - Abbruch');
        return;
      }
      const a = r.daten;
      if (a.status === 'processing' && Date.now() - t0 < HOECHSTENS_MS) { await new Promise(z => setTimeout(z, WARTE_MS)); continue; }
      if (a.status === 'processing') { sag(`  ${s.titel}: rechnet noch - beim nächsten Lauf`); return; }
      /* Die eingestellte Stimme steht nicht in der Analyse, sondern in den Liedangaben - ein zweiter, ebenso
         kostenloser Abruf. Schlägt er fehl, bleibt sie leer; die Analyse gilt trotzdem. */
      let stimme = null;
      try { const m = await Z.holen(`/v0/audio/${s.id}`); stimme = (m.status === 200 && m.daten && m.daten.metadata && m.daten.metadata.vocal_gender) || null; } catch (e) {}
      const labels = Array.isArray(a.labels) ? a.labels.filter(l => l && l.label).map(l => [l.label, Math.round((+l.probability || 0) * 100) / 100]) : [];
      d.songs[s.id] = { key: a.key || null, bpm: a.bpm || null, takt: a.time_signature || null,
        labels, terms: Array.isArray(a.terms) ? a.terms : [], stimme,
        status: a.status, fassung: FASSUNG, stand: new Date().toISOString() };
      schreiben(d);
      if (a.key) fertig++; else ohne++;
      sag(`  [${fertig + ohne}/${liste.length}] ${s.titel}  ${a.key || '(keine Tonart)'}  ${a.bpm || ''}`);
      return;
    }
  }
  const arbeiter = Array.from({ length: GLEICHZEITIG }, async () => {
    while (i < liste.length && Date.now() < ende) await eins(liste[i++]);
  });
  await Promise.all(arbeiter);
  console.log(`${fehler ? '✗' : '✓'} ${fertig} Titel mit Tonart${ohne ? `, ${ohne} ohne` : ''}${fehler ? `, ${fehler} Fehler` : ''}${i < liste.length ? `, ${liste.length - i} folgen morgen` : ''}`);
})().catch(e => { console.error('  Suno-Analyse:', e.message); process.exit(1); });
