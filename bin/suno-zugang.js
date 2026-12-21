/* KlangTresor · Copyright (c) 2026 Caspar_D · MIT, siehe LICENSE */
/**
 * Eigener, nur lesender Zugang des KlangTresors zu Sunos Entwickler-Schnittstelle (api.suno.com/v0).
 *
 * WARUM (Caspar_D, 21.12.2026, Weg „B“): Suno rechnet je Lied eine Tonart aus („audio-analysis“), die an der
 * Stichprobe der 10 neuesten Titel besser war als unsere eigene aus den Stems. Über das Lesezeichen ist sie nicht
 * zu holen: Die Web-App kennt die Adresse nicht (studio-api: 404), und api.suno.com lässt Abrufe von suno.com
 * aus nicht durch (CORS). Vom Node-Server aus gibt es keine CORS-Sperre - dafür braucht er einen eigenen Zugang.
 *
 * WIE: OAuth mit PKCE, ohne Geheimnis. Der Tresor meldet sich bei Suno als eigenes Programm an (dynamische
 * Anmeldung), der Mensch stimmt einmal im Browser zu, Suno schickt einen Code zurück, daraus werden ein Zugang
 * (rund 15 Minuten) und ein Erneuerungsschlüssel. Die Rechte sind nur „api:v0 library:read“: lesen, nichts
 * erzeugen, nichts ändern, keine Credits.
 *
 * DER ERNEUERUNGSSCHLÜSSEL ROTIERT: Jede Erneuerung liefert einen neuen und macht den alten ungültig. Darum
 * erneuert genau EINER - bin/suno-analyse.js. Der Server schreibt die Datei nur beim Verbinden und Trennen.
 * Zwei Erneuerer mit demselben Schlüssel hätten den Zugang verloren (so ist es der KlangFeder passiert). Der
 * Tresor hat seine eigene Programmanmeldung und damit seinen eigenen Schlüssel; den der KlangFeder sieht er nie.
 *
 * ABLAGE: library/suno-zugang.json, nur für den Besitzer lesbar. library/ liegt nicht in git, und der Export
 * lässt die Datei aus (bin/export.js) - ein Archiv auf dem Stick trägt keinen Schlüssel zu Sunos Konto.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DATEI = path.join(__dirname, '..', 'library', 'suno-zugang.json');
const AUSWEIS = 'https://api.suno.com/.well-known/oauth-protected-resource/mcp';
const RESSOURCE = 'https://api.suno.com/mcp';
/* profile:read verlangt Suno für JEDE v0-Adresse, auch für die Analyse (erprobt 21.12.2026: sonst 403
   „insufficient_scope“). Es bleibt beim Lesen. */
const RECHTE = 'api:v0 library:read profile:read';
const API = 'https://api.suno.com';

function lesen() { try { return JSON.parse(fs.readFileSync(DATEI, 'utf8')) || {}; } catch (e) { return {}; } }
function schreiben(d) {
  const tmp = DATEI + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(d, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, DATEI);
}

let _angaben = null;
async function angaben() {
  if (_angaben) return _angaben;
  const a = await (await fetch(AUSWEIS)).json();
  const as = (a.authorization_servers || [])[0];
  if (!as) throw new Error('Suno nennt keinen Anmeldedienst');
  const m = await (await fetch(as.replace(/\/$/, '') + '/.well-known/oauth-authorization-server')).json();
  if (!m.authorization_endpoint || !m.token_endpoint) throw new Error('Suno nennt keine Anmeldeadressen');
  return (_angaben = m);
}

/* Eine Programmanmeldung je Rücksprungadresse und Rechtesatz: Suno bindet beides an die Anmeldung. */
async function kennungFuer(rueck) {
  const d = lesen(); d.programme = d.programme || {};
  const platz = rueck + '#' + RECHTE;
  if (d.programme[platz]) return d.programme[platz];
  const m = await angaben();
  if (!m.registration_endpoint) throw new Error('Suno erlaubt keine Programmanmeldung');
  const r = await fetch(m.registration_endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'KlangTresor', redirect_uris: [rueck], grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'], token_endpoint_auth_method: 'none', scope: RECHTE }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.client_id) throw new Error('Programmanmeldung abgelehnt (HTTP ' + r.status + ')');
  const neu = lesen(); neu.programme = neu.programme || {}; neu.programme[platz] = j.client_id; schreiben(neu);
  return j.client_id;
}

const OFFEN = new Map();   // Marke -> { pruef, rueck, kennung, zeit }; verfällt nach 20 Minuten
const b64u = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/* Schritt 1: die Adresse von Sunos Zustimmungsseite. */
async function starten(rueck) {
  for (const [k, v] of OFFEN) if (Date.now() - v.zeit > 20 * 60000) OFFEN.delete(k);
  const kennung = await kennungFuer(rueck), m = await angaben();
  const pruef = b64u(crypto.randomBytes(32)), marke = b64u(crypto.randomBytes(16));
  OFFEN.set(marke, { pruef, rueck, kennung, zeit: Date.now() });
  const u = new URL(m.authorization_endpoint);
  for (const [k, v] of Object.entries({ response_type: 'code', client_id: kennung, redirect_uri: rueck, scope: RECHTE, state: marke,
    code_challenge: b64u(crypto.createHash('sha256').update(pruef).digest()), code_challenge_method: 'S256', resource: RESSOURCE }))
    u.searchParams.set(k, v);
  return u.toString();
}

/* Schritt 2: Sunos Rücksprung mit dem Code. */
async function rueckruf(code, marke) {
  const o = OFFEN.get(marke); OFFEN.delete(marke);
  if (!o) return { ok: false, grund: 'Die Anmeldung ist abgelaufen oder kam nicht von hier. Bitte noch einmal verbinden.' };
  const m = await angaben();
  const r = await fetch(m.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: o.rueck, client_id: o.kennung, code_verifier: o.pruef, resource: RESSOURCE }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token || !j.refresh_token) return { ok: false, grund: 'Suno hat keinen Zugang ausgestellt (HTTP ' + r.status + ').' };
  const d = lesen();
  Object.assign(d, { kennung: o.kennung, erneuerung: j.refresh_token, rechte: String(j.scope || RECHTE), verbundenAm: new Date().toISOString() });
  delete d.fehler;
  schreiben(d);
  return { ok: true };
}

function stand() {
  const d = lesen();
  return { verbunden: !!d.erneuerung, verbundenAm: d.verbundenAm || null, rechte: d.rechte || null, fehler: d.fehler || null };
}

async function trennen() {
  const d = lesen();
  if (d.erneuerung && d.kennung) {
    try { const m = await angaben(); if (m.revocation_endpoint) await fetch(m.revocation_endpoint, { method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: d.erneuerung, token_type_hint: 'refresh_token', client_id: d.kennung }) }); } catch (e) {}
  }
  delete d.erneuerung; delete d.kennung; delete d.verbundenAm; delete d.rechte; delete d.fehler;
  schreiben(d);
}

/* NUR FÜR bin/suno-analyse.js - der einzige, der erneuert (siehe oben). */
let ZUGANG = null;
async function zugang() {
  if (ZUGANG && Date.now() < ZUGANG.bis) return ZUGANG.token;
  const d = lesen();
  if (!d.erneuerung || !d.kennung) return null;
  const m = await angaben();
  const r = await fetch(m.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: d.erneuerung, client_id: d.kennung, resource: RESSOURCE }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    /* Abgelehnt heißt: der Schlüssel gilt nicht mehr. Nicht still weitermachen - der Stand zeigt es an. */
    if (r.status === 400 || r.status === 401) { const n = lesen(); delete n.erneuerung; n.fehler = 'Suno hat den Zugang beendet (HTTP ' + r.status + '). Bitte neu verbinden.'; schreiben(n); }
    throw new Error('Erneuerung abgelehnt (HTTP ' + r.status + ')');
  }
  if (j.refresh_token) { const n = lesen(); n.erneuerung = j.refresh_token; schreiben(n); }
  ZUGANG = { token: j.access_token, bis: Date.now() + Math.max(60, (+j.expires_in || 900) - 60) * 1000 };
  return ZUGANG.token;
}

async function holen(pfad) {
  const t = await zugang();
  if (!t) return { status: 0, daten: null };
  const r = await fetch(API + pfad, { headers: { Authorization: 'Bearer ' + t } });
  let daten = null; try { daten = await r.json(); } catch (e) {}
  return { status: r.status, daten };
}

module.exports = { starten, rueckruf, stand, trennen, zugang, holen, DATEI };
