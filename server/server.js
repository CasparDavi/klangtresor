/* KlangTresor · Copyright (c) 2026 Caspar_D · MIT, siehe LICENSE */
/* ============================================================
   Suno-Archiv · Server
   ------------------------------------------------------------
   Serviert das Archiv als Website im Heimnetz.

   Start:  node server/server.js
   Mac:    http://localhost:8788
   iPhone: http://<IP-des-Macs>:8788

   Ohne Zusatzpakete - nur Node-Bordmittel.
   ============================================================ */

const http = require('node:http');
const fs   = require('node:fs');
const path = require('node:path');
const os   = require('node:os');
const K    = require('../bin/katalog.js');
const { Behaelter, INDEX: BEHAELTER_INDEX } = require('../bin/behaelter.js');
const { standHolen: fassungStand } = require('../bin/aktualisieren.js');
/* Konsolentexte in der Sprache des Systems (bin/sprache.js, Uebersetzungen in bin/texte/server.json). Die Zeile
   "KlangTresor auf http://..." bleibt woertlich deutsch: die Startskripte auf dem Stick lesen sie. */
const { T: TK } = require('../bin/sprache.js');

/* Argumente (Caspar_D, 09.09.2026): fuer den Archiv-Export auf den
   USB-Stick. Die Startskripte dort rufen
       node Programm/server/server.js --eingefroren --port 8788
   und lesen die Zeile "KlangTresor auf http://localhost:PORT" aus der
   Ausgabe, um den Browser zu oeffnen. Ohne Argumente laeuft alles wie
   bisher - Port 8788, belegt heisst Abbruch mit Hinweis.

   --eingefroren   nur lesen: alles ausser GET/HEAD bekommt 405, keine
                   Selbst-Neustart-Wache, keine Migration beim Start.
                   Auch als Umgebung: KLANGTRESOR_EINGEFROREN=1.
   --port N        Wunschport. Ist er belegt, wird der naechste freie
                   genommen - auf einem fremden Rechner weiss niemand,
                   was dort schon lauscht, und der Stick soll trotzdem
                   aufgehen. */
const ARGUMENTE = process.argv.slice(2);
const EINGEFROREN = ARGUMENTE.includes('--eingefroren') || process.env.KLANGTRESOR_EINGEFROREN === '1';
const PORTWUNSCH = (() => {
  const i = ARGUMENTE.indexOf('--port');
  const n = i >= 0 ? parseInt(ARGUMENTE[i + 1], 10) : NaN;
  return n > 0 && n < 65536 ? n : null;
})();
let PORT = PORTWUNSCH || 8788;
const WURZEL = path.join(__dirname, '..');
const signatur = require('../bin/suno-signatur.js');
const WEB    = path.join(WURZEL, 'web');
const LIB    = path.join(WURZEL, 'library');
const SONGS  = path.join(LIB, 'songs');
const PLAYLISTBILDER = path.join(LIB, 'playlistbilder');
const ANALYSE = path.join(LIB, 'analyse');

/* ------------------------------------------------------------
   Der Behaelter: Ton, Bilder, Analyse-Ablage und Liker-Listen auf dem Stick
   ------------------------------------------------------------
   Auf dem Stick liegen die vielen kleinen Dateien nicht einzeln, sondern
   in wenigen grossen tar-Stuecken (bin/behaelter.js - Caspar_D,
   09.09.2026: "dann arbeiten wir mit Containern"). Der eingefrorene
   Server muss sie dort finden. DIE REGEL: echte Datei zuerst, dann der
   Behaelter, sonst 404 wie bisher. Zu Hause gibt es keinen Behaelter,
   dort bleibt alles beim Alten - Behaelter.gibtEs() sind zwei stat,
   und die fallen nur an, wo eine echte Datei fehlt.

   Der Behaelter wird einmal geoeffnet und im Speicher gehalten; das
   Verzeichnis (bestand-index.ndjson) wird neu gelesen, wenn sich seine
   Aenderungszeit bewegt - ein statSync je Frage, billig. */
let _behaelter = null, _behaelterStand = null;
function behaelterHolen() {
  if (!Behaelter.gibtEs(LIB)) { _behaelter = null; _behaelterStand = null; return null; }
  let m = 0; try { m = fs.statSync(path.join(LIB, BEHAELTER_INDEX)).mtimeMs; } catch (e) { m = 0; }
  if (!_behaelter || m !== _behaelterStand) {
    try { _behaelter = Behaelter.oeffnen(LIB, false); } catch (e) { _behaelter = null; }
    _behaelterStand = m;
  }
  return _behaelter;
}
/* Der Name einer Datei im Behaelter: relativ zu library/, mit
   Vorwaertsschraegstrichen. null, wenn sie nicht unter library/ liegt. */
function behaelterName(datei) {
  const rel = path.relative(LIB, datei);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}
/* Gibt es die Datei - echt oder im Behaelter? */
function echtOderBehaelter(datei) {
  if (fs.existsSync(datei)) return true;
  const rel = behaelterName(datei), b = rel && behaelterHolen();
  return !!(b && b.hat(rel));
}

/* ------------------------------------------------------------
   Katalog im Speicher halten
   ------------------------------------------------------------
   Der Katalog ist eine gepackte Datei von wenigen hundert KB.
   Ihn einmal zu entpacken und im Speicher zu halten ist deutlich
   schneller, als ihn bei jeder Anfrage von der Platte zu lesen.
   Ändert sich die Datei (nach einem Sync), laden wir neu.
------------------------------------------------------------ */
let katalog = null, stand = 0, schlankeListe = null;
let analyseIndex = null, analyseIndexStand = 0;
function analyseIndexHolen() {
  const f = path.join(WURZEL, 'library', 'analyse-index.json');
  let m = 0;
  try { m = fs.statSync(f).mtimeMs; } catch (e) { return null; }
  if (!analyseIndex || m !== analyseIndexStand) {
    try { analyseIndex = JSON.parse(fs.readFileSync(f, 'utf8')).songs; analyseIndexStand = m; }
    catch (e) { analyseIndex = null; }
  }
  return analyseIndex;
}

/* Eingefroren: welche Titel eine MP3 haben - je 30 s neu gezaehlt. */
let _vorhanden = null, _vorhandenZeit = 0;
function eingefrorenVorhanden() {
  if (_vorhanden && Date.now() - _vorhandenZeit < 30000) return _vorhanden;
  const da = new Set();
  /* ... als Datei oder im Behaelter (auf dem Stick liegt der Ton dort) */
  const b = behaelterHolen();
  for (const s of (schlankeListe || [])) { try { if (fs.existsSync(path.join(SONGS, s.id, 'audio.mp3')) || (b && b.hat(`songs/${s.id}/audio.mp3`))) da.add(s.id); } catch (e) {} }
  _vorhanden = da; _vorhandenZeit = Date.now();
  return da;
}
/* Abgelegte Titel (POST /api/ablegen) blendet der Server beim Laden aus - den grossen Katalog deswegen neu zu
   schreiben, hiess 52 MB packen: 20 s, in denen der Server stand, auch fuer Musik auf dem Handy (gemessen 26.10.2026).
   Der naechste Lauf von bin/aufbereiten.js laesst sie dann ohnehin weg. */
/* ABLAGE ALS MERKMAL (Caspar_D, 27.10.2026: „ich folge deiner Merkmalsvergabe mit der Moeglichkeit im Profil,
   Listenmitglieder komplett zu loeschen“). library/abgelegt.json: ausgeblendet, Dateien bleiben in songs/<id>/;
   library/geloescht.json: endgueltig geloescht, kommt nie wieder. Beide blendet der Server hier aus. */
const ABGELEGT = path.join(WURZEL, 'library', 'abgelegt.json');
const GELOESCHT = path.join(WURZEL, 'library', 'geloescht.json');
const listeLesen = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) || {}; } catch (e) { return {}; } };
const listeSchreiben = (f, l) => fs.writeFileSync(f, JSON.stringify(l, null, 1));
const mtimeOder0 = (f) => { try { return fs.statSync(f).mtimeMs; } catch (e) { return 0; } };
let abgelegtStand = 0;
function katalogHolen() {
  let m = 0;
  try { m = fs.statSync(K.KATALOG).mtimeMs; } catch (e) { return null; }
  const ma = mtimeOder0(ABGELEGT) + mtimeOder0(GELOESCHT);
  if (!katalog || m !== stand || ma !== abgelegtStand) {
    katalog = K.lesen();
    stand   = m; abgelegtStand = ma;
    if (katalog) for (const id of [...Object.keys(listeLesen(ABGELEGT)), ...Object.keys(listeLesen(GELOESCHT))]) delete katalog.songs[id];
    const personaNamen = katalog ? K.personaNamen(katalog.songs) : {};
    schlankeListe = katalog
      ? Object.values(katalog.songs)
          .map(s => K.schlank(s, personaNamen))      // nicht .map(K.schlank): map reicht den Index als zweites Argument
          .sort((a, b) => (b.erstellt || '').localeCompare(a.erstellt || ''))
      : null;
    console.log('  ' + TK('Katalog geladen: {n} Songs', { n: schlankeListe ? schlankeListe.length : 0 }));
  }
  return katalog;
}

function jsonAntwort(res, daten, status) {
  const text = JSON.stringify(daten);
  res.writeHead(status || 200, {
    'Content-Type':   'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control':  'no-cache',
  });
  res.end(text);
}

let zonenSpeicher = null;   /* library/notenzonen.json, einmal gelesen */
let lyrikSpeicher = null;   /* library/lyrik.json, einmal gelesen */
/* Eine JSON-Datei aus library/, gemerkt bis sie sich aendert (klang.json hat 3,5 MB - nicht je Abfrage lesen). */
const _gemerkt = new Map();
function jsonGemerkt(name) {
  const f = path.join(WURZEL, 'library', name);
  const m = mtimeOder0(f);
  if (!m) return null;
  const g = _gemerkt.get(name);
  if (g && g.m === m) return g.daten;
  let daten = null; try { daten = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) {}
  _gemerkt.set(name, { m, daten });
  return daten;
}
let textanalyseSpeicher = null, textanalyseStand = -1;   /* library/textanalyse.json.gz, neu gelesen bei neuem Stand */
let whisperSpeicher = null; /* library/whisper.ndjson, einmal geparst */
const TYPEN = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8',   '.json':'application/json; charset=utf-8',
  // wav fehlte ebenso: Es ging als application/octet-stream hinaus, und
  // ein Blob mit diesem Typ spielt im <audio> nicht zuverlässig ab -
  // sichtbar geworden beim Analyzer, der den Ton über einen Blob nimmt.
  '.mp3':'audio/mpeg', '.wav':'audio/wav', '.flac':'audio/flac', '.mp4':'video/mp4', '.jpg':'image/jpeg',
  '.jpeg':'image/jpeg', '.png':'image/png', '.txt':'text/plain; charset=utf-8',
  // webp fehlte: Sunos Profilbilder kommen in diesem Format, und ohne
  // Eintrag gingen sie als application/octet-stream hinaus.
  '.webp':'image/webp', '.gif':'image/gif',
  // woff2 fehlte (Nacht 25.09.2026): die Paketschriften der Texteffekte (web/fonts) gingen als
  // application/octet-stream hinaus - Chrome nahm sie trotzdem, sauber ist der Schrifttyp.
  '.woff2':'font/woff2', '.woff':'font/woff',
};

/**
 * Datei ausliefern - mit Unterstützung für Bereichsanfragen.
 *
 * Das ist der wichtigste Teil für iPhone und iPad: Safari lädt
 * Audio und Video grundsätzlich in Bereichen ("schick mir Byte
 * 500000 bis 600000"). Antwortet der Server darauf nicht mit
 * Status 206, kann man im Song nicht springen - teilweise startet
 * die Wiedergabe gar nicht erst.
 */
/* ---- BILDSTUFEN ------------------------------------------------------
   DIE EINE LEITER DES HAUSES (Caspar_D, 26.11.2026: "doppelte
   infrastruktur will ich nirgends haben"). Eine Anfrage auf cover@128.jpg
   oder /avatar/<kennung>@128.jpg gibt es als DATEI nicht: der Server
   rechnet sie mit ffmpeg aus dem Original und behaelt sie im Speicher.
   Das @ trennt die Stufe vom Namen: eigen-2.jpg ist ein echtes, nummeriertes
   eigenes Bild - mit einem Bindestrich waere eigen-64.jpg zweideutig.
   Jede Ansicht - Raster, Playlist, Hitparade, Stern, Buehne, Klangschaum,
   Bilderschau, Plakat-Vorschau - fragt diese Adressen; im Browser wird
   nichts mehr verkleinert.

   WARUM AUF DEM SERVER: Er rechnet einmal fuer alle Geraete. Im Browser
   muesste jedes Geraet zuerst das Original holen (cover.jpg im Mittel
   1,1 MB, alle 350 zusammen 374 MB) und selbst verkleinern - auf dem
   Handy im WLAN (der Server lauscht auf 0.0.0.0) waere das der volle
   Download. So bekommt jedes Geraet nur, was es zeigt. Bis zum 26.11.2026
   verkleinerte der Klangschaum im Browser und merkte es in IndexedDB
   ('bilder', hoechstens 3000); das ist mit dieser Leiter geloescht.

   WARUM NICHT ALS DATEI: Ein Block ist auf der Arbeitsplatte 1 MB (das
   sagt statfs, bin/kacheln.js warnt am Ende selbst davor). Die volle
   Leiter waeren Tausende Dateien - wenige MB echte Daten, aber Gigabytes
   belegter Platz. Im Speicher sind alle 350 Cover auf Stufe 128
   zusammen etwa 2 MB. Nach einem Neustart rechnet der Server neu; die
   Geraete haben ihre Stufen dann noch im eigenen Cache (immutable).

   WARUM UEBERHAUPT: Der Browser haelt zu jedem Bild das VOLLE Bitmap,
   gleich wie klein es gezeigt wird - vier Byte je Bildpunkt. Gemessen am
   26.11.2026 in Joergs Tab: der Klangraum hielt 350 Cover = 1 728 MB.

   DIE STUFE IST DIE KUERZERE SEITE: cover@128.jpg hat an der kuerzeren
   Seite 128 Bildpunkte. Ein Bild, das ein Feld randvoll deckt, braucht an
   der kuerzeren Seite hoechstens die laengere Feldseite - so passt eine
   Regel fuer jedes Feld, ob quadratisch, 3:4 oder frei.

   NIE HOCHRECHNEN: min(<stufe>, Quelle) laesst kleine Quellen in Ruhe -
   eine Stufe groesser als das Original waere nur weicher. Fehlt ffmpeg
   oder misslingt der Lauf, antwortet der Server 404; die Oberflaeche
   faellt dann auf das Original zurueck, und das Bild erscheint trotzdem.

   DIE CACHE-REGEL ERBT DIE STUFE VOM ORIGINAL: ist das Original wandelbar
   (kachel.jpg, eigen.jpg - siehe liefere()), fragt der Browser nach
   (no-cache, Last-Modified = Zeit des Originals); sonst gilt dieselbe
   Frist wie fuer das Original. Im Speicher steht die Zeit des Originals
   im Schluessel - ein ersetztes Bild wird neu gerechnet.

   SCHONEN: hoechstens drei ffmpeg-Laeufe zugleich; der Rest wartet. Ein
   frischer Klangraum bestellt 350 Stufen auf einmal. */
const STUFEN = [64, 128, 256, 512];
const STUFEN_DECKEL = 64 * 1024 * 1024;
const STUFEN_ZUGLEICH = 3;
const stufenVorrat = new Map();        /* Schluessel -> Buffer, Reihenfolge = Alter */
const stufenLaufend = new Map();       /* Schluessel -> Promise, damit zwei Anfragen nur einmal rechnen */
const stufenWarten = [];               /* wartende Laeufe, wenn drei schon rechnen */
let stufenBytes = 0, stufenAktiv = 0;

/* Aus einem Pfad wie .../cover@128.jpg die Quelle und die Stufe lesen. */
function stufeAus(pfad) {
  const m = /^(.*)@(\d+)\.jpg$/i.exec(pfad);
  if (!m || !STUFEN.includes(+m[2])) return null;
  const basis = m[1] + '.jpg';
  return fs.existsSync(basis) ? { basis, stufe: +m[2] } : null;
}

function stufeRechnen(basis, stufe, zeit) {
  const schluessel = basis + '|' + stufe + '|' + zeit;
  if (stufenLaufend.has(schluessel)) return stufenLaufend.get(schluessel);
  const lauf = new Promise((fertig) => {
    const los = () => {
      stufenAktiv++;
      /* die kuerzere Seite auf die Stufe, die laengere folgt dem Seitenverhaeltnis */
      const k = `min(${stufe},min(iw,ih))`;
      require('node:child_process').execFile('ffmpeg', ['-v', 'error', '-i', basis,
        '-vf', `scale='if(lte(iw,ih),${k},-1)':'if(lte(iw,ih),-1,${k})'`, '-frames:v', '1', '-q:v', '4', '-f', 'mjpeg', '-'],
        { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024, timeout: 20000 },
        (fehler, aus) => {
          stufenAktiv--; const naechster = stufenWarten.shift(); if (naechster) naechster();
          fertig(fehler || !aus || !aus.length ? null : aus);
        });
    };
    if (stufenAktiv < STUFEN_ZUGLEICH) los(); else stufenWarten.push(los);
  }).then((b) => { stufenLaufend.delete(schluessel); return b; });
  stufenLaufend.set(schluessel, lauf);
  return lauf;
}

/* frist: 'jahr' (wie cover.jpg), 'woche' (wie die Avatare) oder 'wandelbar' (wie kachel.jpg, eigen.jpg) */
function stufeLiefern(req, res, basis, stufe, frist) {
  let zeit; try { zeit = fs.statSync(basis).mtime; } catch (e) { res.writeHead(404); return res.end(); }
  const schluessel = basis + '|' + stufe + '|' + zeit.getTime(), stempel = zeit.toUTCString();
  if (frist === 'wandelbar' && req.headers['if-modified-since'] === stempel) {
    res.writeHead(304, { 'Cache-Control': 'no-cache', 'Last-Modified': stempel }); return res.end();
  }
  const senden = (b) => {
    if (!b) { res.writeHead(404); return res.end('nichts hier'); }
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': b.length,
      ...(frist === 'wandelbar' ? { 'Cache-Control': 'no-cache', 'Last-Modified': stempel }
        : { 'Cache-Control': frist === 'woche' ? 'max-age=604800' : 'public, max-age=31536000' }) });
    res.end(req.method === 'HEAD' ? undefined : b);
  };
  const da = stufenVorrat.get(schluessel);
  if (da) { stufenVorrat.delete(schluessel); stufenVorrat.set(schluessel, da); return senden(da); }
  stufeRechnen(basis, stufe, zeit.getTime()).then((b) => {
    if (b && !stufenVorrat.has(schluessel)) {
      stufenVorrat.set(schluessel, b); stufenBytes += b.length;
      /* Deckel: das am laengsten unbenutzte fliegt. */
      while (stufenBytes > STUFEN_DECKEL && stufenVorrat.size > 1) {
        const [alt, altB] = stufenVorrat.entries().next().value;
        stufenVorrat.delete(alt); stufenBytes -= altB.length;
      }
    }
    senden(b);
  });
}

function liefere(req, res, datei) {
  let stat, imBehaelter = null;   /* imBehaelter: { b, rel }, wenn die Datei nur dort liegt */
  try { stat = fs.statSync(datei); } catch (e) {
    /* Keine echte Datei - dann der Behaelter (Stick). Sein Eintrag traegt
       Laenge und Aenderungszeit; daraus wird ein stat, und alles Weitere
       (Kopfzeilen, Bereiche, Cache-Regeln) laeuft denselben Weg wie bei
       einer echten Datei. */
    const rel = behaelterName(datei), b = rel && behaelterHolen();
    const eintrag = b ? b.eintrag(rel) : null;
    if (!eintrag) {
      res.writeHead(404, {'Content-Type':'text/plain; charset=utf-8'});
      return res.end('Nicht gefunden');
    }
    imBehaelter = { b, rel };
    stat = { size: eintrag.l, mtime: new Date(eintrag.m || 0), isFile: () => true };
  }
  if (!stat.isFile()) { res.writeHead(404); return res.end(); }
  /* Der Lesestrom: aus der Datei oder aus dem Stueck des Behaelters -
     von/bis sind Byte-Versaetze innerhalb der Datei, inklusive. */
  const strom = (von, bis) => imBehaelter
    ? imBehaelter.b.stream(imBehaelter.rel, von, bis)
    : fs.createReadStream(datei, von != null ? { start: von, end: bis } : undefined);

  const typ    = TYPEN[path.extname(datei).toLowerCase()] || 'application/octet-stream';
  const laenge = stat.size;
  const range  = req.headers.range;

  /* Programmdateien dürfen nicht ein Jahr im Cache liegen.

     Bis zum 18.08.2026 galt max-age=31536000 für alles außer HTML. Für
     die Visualizer-Bibliotheken ist das richtig - die ändern sich nie.
     Für web/fremd/analyzer.js, das gerade entsteht, war es eine Falle:
     Man sieht seine eigene Änderung nicht und jagt Fehler, die längst
     behoben sind. Genau das ist passiert.

     Deshalb für .js und .html: no-cache heißt NICHT "nicht speichern",
     sondern "vor der Benutzung nachfragen". Mit Last-Modified antwortet
     der Server dann meist mit 304 und schickt keine Daten - die 1,9 MB
     Butterchurn wandern also weiterhin nur einmal über die Leitung.
     Medien behalten das Jahr; ein audio.wav ändert sich nie unter
     derselben Adresse.

     DIE ANALYSEN NICHT (26.08.2026). Für library/analyse/ galt dieselbe
     Regel — und dort ist sie falsch: Jeder Lauf von bin/vorrechnen.js
     überschreibt .bin und die vier Bilder unter derselben Adresse. Der
     Browser hielt sie ein Jahr fest und zeigte weiter die alten Werte.
     Gefunden, als eine frisch gerechnete Ablage im Browser noch das
     `schimmer`-Feld trug, das im Rechenkern längst gelöscht war; die
     Höhenkanten-Karte blieb leer, weil ihr Feld in der alten Fassung
     nicht existierte. Ohne diese Kur wäre der nächste Neulauf über alle
     321 Songs unsichtbar geblieben.

     Sie bekommen deshalb dieselbe Behandlung wie Programmdateien:
     no-cache heißt NICHT „nicht speichern", sondern „vor der Benutzung
     nachfragen". Mit Last-Modified antwortet der Server meist mit 304
     und schickt keine Daten — die 5 MB je Bild wandern also weiterhin
     nur einmal über die Leitung, aber nach einem Neulauf eben noch
     einmal. */
  const analyse  = datei.startsWith(ANALYSE);
  /* WANDELBARE DATEIEN muessen revalidiert werden, unwandelbare nicht.
     audio.mp3 kommt von Suno und aendert sich nie - die darf ein Jahr im
     Browser liegen (cover.jpg seit dem 13.12.2026 nicht mehr, siehe unten). artwork.mp4 seit dem 26.11.2026
     NICHT mehr: bin/laden.js folgt jetzt Suno und tauscht es aus, wenn
     Suno ein anderes Video zeigt (SUNO IST DER STAND, dort); mit einem
     Jahr im Vorrat saehe der Browser das neue nicht. Die abgeloesten
     artwork.<Datum>.mp4 aendern sich nie. kachel.jpg wird
     dagegen von bin/kacheln.js ERZEUGT und kann neu gerechnet werden.

     Caspar_D, 07.09.2026, nachdem 123 Kacheln neu gerechnet waren und er
     weiter die alten sah: „es sind immer noch ziemlich viele, die sich
     nicht in die Rahmen einfügen". Die Dateien auf der Platte waren
     richtig - der Browser zeigte seinen Vorrat von vor drei Wochen, denn
     bei max-age=31536000 ohne Last-Modified fragt er nie wieder nach. */
  /* eigen*.mp4/jpg/mp3/wav und das Rezept sind ebenso wandelbar: sie werden ersetzt, geloest und
     unter derselben Nummer neu vergeben (nach Loeschen der hoechsten kehrt sie wieder).

     UND DIE TIEFENKARTEN (17.09.2026). Seit die Karte an der QUELLE haengt statt am Titel, gibt es
     mehrere je Titel: tiefe.png zum Titelbild, eigen<n>.tiefe.png zu einem eigenen Standbild,
     artwork.tiefe.mp4 und eigen<n>.tiefe.mp4 als Tiefenspur eines Bewegtbilds. Jede ist ABGELEITET —
     sie entsteht neu, wenn ihr Quellbild ersetzt wird oder ein anderes Modell rechnet. Ohne diese
     Zeile liefert der Server sie ein Jahr lang als unwandelbar aus, und wer sein eigenes Titelbild
     austauscht, bekommt die Tiefe des alten dazu: derselbe Fall wie am 07.09.2026, nur schlechter zu
     erkennen — eine falsche Tiefenkarte sieht nicht nach einem alten Bild aus, sondern nach einem
     Effekt, der grundlos danebensitzt. Trockentest der Regel (17.09.2026): die sieben Tiefenformen
     werden wandelbar; cover.jpg, titelbild.jpg, artwork.mp4, audio.mp3, meintiefe.png und
     tiefe.png.bak bleiben fest. */
  /* (^|[\\/]): unter Windows trennt path.join mit Backslash - mit nur "/" traf die Regel dort nie, und eine ersetzte
     eigene Tonfassung spielte bei Casto ein Jahr lang aus dem Browservorrat weiter (Gegenlesen 1.0.45, 07.10.2026). */
  /* cover.jpg und titelbild.jpg (13.12.2026): bin/laden.js tauscht cover.jpg seither aus, wenn Suno ein anderes zeigt
     (DIE COVERS FOLGEN SUNO, dort) - mit einem Jahr im Vorrat saehe der Browser das neue nie. Die abgeloesten
     cover.<Datum>.jpg aendern sich nie und bleiben fest. */
  /* feder.png (08.10.2026, bin/feder.js): die Federzeichnung fuers Plakat „Skizzenbuch" ist abgeleitet wie die
     Tiefenkarte - neu, sobald das Quellbild ersetzt wird oder die Nachbearbeitung eine neue Fassung bekommt. */
  const abgeleitet = /(^|[\\/])(kachel\.jpg|cover\.jpg|titelbild\.jpg|artwork\.mp4|eigen(-\d+)?\.(mp4|jpg|mp3|wav)|eigen-effekt\.json|artwork\.mp4\.eigen\.json|[a-z0-9-]+\.sprung\.mp4|(tiefe|eigen(-\d+)?\.tiefe)\.png|feder\.png|(artwork|eigen(-\d+)?)\.tiefe\.mp4)$/.test(datei);
  /* text/css gehoert seit dem 27.09.2026 zu "programm": das Effektclip-Studio ist jetzt web/tbs.css und
     web/tbs-modul.js; mit dem Jahres-Cache hielte der Browser nach jeder Aenderung ein altes Stylesheet,
     waehrend das Skript schon neu waere - dieselbe Regel wie fuer .js, mit 304 statt max-age. */
  const programm = typ.startsWith('text/html') || typ.startsWith('text/javascript') || typ.startsWith('text/css') || analyse;
  const wandelbar = programm || abgeleitet;
  const stempel  = stat.mtime.toUTCString();

  /* BEREICHE NACH DERSELBEN REGEL (07.10.2026). Der 206-Zweig stand frueher
     vor der Wandelbar-Pruefung und gab jedem Bereich das Jahr - auch eigen.wav
     und eigen-2.mp4, die der Player ausschliesslich in Bereichen holt. Wer
     seine eigene Tonfassung ersetzte, hoerte weiter die alte aus dem Vorrat. */
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      let von = m[1] ? parseInt(m[1], 10) : 0;
      let bis = m[2] ? parseInt(m[2], 10) : laenge - 1;
      if (bis >= laenge) bis = laenge - 1;

      if (von > bis || von >= laenge) {                 // unsinniger Bereich
        res.writeHead(416, {'Content-Range': `bytes */${laenge}`});
        return res.end();
      }
      res.writeHead(206, {
        'Content-Type':   typ,
        'Content-Range':  `bytes ${von}-${bis}/${laenge}`,
        'Accept-Ranges':  'bytes',
        'Content-Length': bis - von + 1,
        'Cache-Control':  wandelbar ? 'no-cache' : 'public, max-age=31536000',
        ...(wandelbar ? { 'Last-Modified': stempel } : {}),
      });
      return strom(von, bis).pipe(res);
    }
  }

  if (wandelbar && req.headers['if-modified-since'] === stempel) {
    res.writeHead(304, { 'Cache-Control': 'no-cache', 'Last-Modified': stempel });
    return res.end();
  }

  res.writeHead(200, {
    'Content-Type':   typ,
    'Content-Length': laenge,
    'Accept-Ranges':  'bytes',
    'Cache-Control':  wandelbar ? 'no-cache' : 'public, max-age=31536000',
    ...(wandelbar ? { 'Last-Modified': stempel } : {}),
  });
  strom().pipe(res);
}

/** Verhindert, dass jemand über ../ aus dem Archiv ausbricht. */
function sicherer(basis, teil) {
  const ziel = path.resolve(basis, teil);
  return ziel.startsWith(path.resolve(basis)) ? ziel : null;
}

/* ------------------------------------------------------------
   Vorgerechnete Analysen
   ------------------------------------------------------------
   Der Analyzer rechnet je Song rund 8,6 s und zeichnet weitere
   8,3 s. Beides ist speicherbar: die Meßreihen als rohe Bytes
   (typisierte Reihen sind nur Sichten auf einen Puffer, das
   Zurückdeuten kostet 0 ms), die beiden Spektrogramme als WebP.
   Zusammen rund 6,6 MB je Song.

   HIER STEHT DER EINZIGE SCHREIBWEG DES SERVERS. Er ist deshalb
   eng geführt:
   - nur PUT, nur unter /analyse/
   - der Name muß eine Song-UUID mit erlaubter Endung sein
   - höchstens 32 MB je Datei
   - geschrieben wird erst in eine Datei mit .teil, dann umbenannt;
     ein abgebrochener Upload hinterläßt so keine halbe Datei, die
     beim nächsten Start als fertig gälte
------------------------------------------------------------ */
/* Beide Bildformate: Der Browser schreibt WebP (canvas.toBlob), Node
   schreibt PNG - das ffmpeg hier hat keinen WebP-Encoder. Vollstaendig
   heisst deshalb: die Reihen plus JE EIN Bild beider Sorten. */
const ANALYSE_ENDUNGEN = ['bin', 'spektro.webp', 'stereo.webp',
                          'spektro.png', 'stereo.png',
                          /* rechter Kanal und Summe, seit 25.08.2026 */
                          'rechts.webp', 'summe.webp',
                          'rechts.png', 'summe.png'];
const ANALYSE_MAX = 32 * 1024 * 1024;

function analyseName(rest) {
  const m = /^([0-9a-f-]{36})\.(bin|(?:spektro|stereo|rechts|summe)\.(?:webp|png))$/.exec(rest);
  return m ? { id: m[1], endung: m[2] } : null;
}

function analyseSchreiben(req, res, rest) {
  const n = analyseName(rest);
  if (!n) { res.writeHead(400); return res.end('Kein gültiger Name'); }
  fs.mkdirSync(ANALYSE, { recursive: true });

  const ziel = path.join(ANALYSE, `${n.id}.${n.endung}`);
  const teil = ziel + '.teil';
  const strom = fs.createWriteStream(teil);
  let menge = 0, abgebrochen = false;

  req.on('data', (stueck) => {
    menge += stueck.length;
    if (menge > ANALYSE_MAX && !abgebrochen) {
      abgebrochen = true;
      strom.destroy(); fs.rmSync(teil, { force: true });
      res.writeHead(413); res.end('Zu groß');
      req.destroy();
    }
  });
  req.pipe(strom);
  strom.on('finish', () => {
    if (abgebrochen) return;
    fs.renameSync(teil, ziel);
    jsonAntwort(res, { gespeichert: rest, bytes: menge });
  });
  strom.on('error', () => {
    if (abgebrochen) return;
    fs.rmSync(teil, { force: true });
    res.writeHead(500); res.end('Schreibfehler');
  });
}

/** Welche Songs sind schon durchgerechnet? Vollständig heißt: alle drei
    Dateien liegen da. Eine halbe Analyse ist keine. */
function analyseListe() {
  let dateien = [];
  try { dateien = fs.readdirSync(ANALYSE); } catch (e) { dateien = []; }
  /* ... dazu, was im Behaelter liegt (Stick): dort heissen sie analyse/<name> */
  const b = behaelterHolen();
  if (b) for (const rel of b.liste('analyse/')) dateien.push(rel.slice('analyse/'.length));
  if (!dateien.length) return [];
  const teile = new Map();
  for (const d of dateien) {
    const n = analyseName(d);
    if (!n) continue;
    if (!teile.has(n.id)) teile.set(n.id, new Set());
    teile.get(n.id).add(n.endung);
  }
  const hat = (s, art) => s.has(art + '.webp') || s.has(art + '.png');
  /* Eine Messung aus dem MP3 gilt nur, bis die WAV da ist (bin/ablage-quelle.js, 23.10.2026) - dann
     nicht als fertig melden, damit der Browser aus der WAV neu rechnet und die Ablage ersetzt. */
  const { veraltet } = require('../bin/ablage-quelle.js');
  return [...teile].filter(([id, s]) => s.has('bin') && hat(s,'spektro') && hat(s,'stereo') && !veraltet(ANALYSE, SONGS, id))
                   .map(([id]) => id);
}

/* ------------------------------------------------------------------
   Zugriff von suno.com erlauben
   ------------------------------------------------------------------
   Der Morgenknopf sitzt als Lesezeichen auf einer suno.com-Seite und
   nicht in KlangTresor. Das ist keine Bequemlichkeit, sondern die einzige
   Möglichkeit: Der Clerk-Token gehört der Herkunft suno.com. Eine Seite
   auf 127.0.0.1 kann ihn nicht benutzen - Cookies sind pro Herkunft
   gebunden, und Suno schickt uns keine CORS-Freigabe. Deshalb steht
   schon im WAV-PROTOKOLL "Chrome auf suno.com öffnen, Konsole".

   Umgekehrt geht es: WIR erlauben suno.com, uns zu erreichen. Nur
   dieser eine Ursprung, und nur die Wege, die der Knopf braucht.
   Der Server hört ohnehin nur im Heimnetz.
------------------------------------------------------------------ */
const MORGEN_HERKUNFT = 'https://suno.com';

/* ZWEI STUFEN, WEIL DAZWISCHEN JEMAND HINSEHEN SOLL.

   Erst SAMMELN: Es holt die Songliste über die Profil-Schnittstelle -
   ohne Anmeldung, deshalb kann der Server das selbst - und vergleicht
   sie mit dem Katalog. Geschrieben wird dabei nur die Rohdatei; der
   Katalog bleibt, wie er war.

   Dann, auf Bestätigung, der REST: Katalog bauen, Medien holen,
   Analysen rechnen. Ab hier ändert sich der Bestand.

   Was nur mit Anmeldung geht - WAV, Wort-Zeitmarken, Playlists - kann
   der Server nicht; das bleibt beim Lesezeichen auf suno.com. */
/* Kommt die Anfrage vom Rechner, auf dem KlangTresor laeuft? (Ordnerfenster, Holen, Update) */
const SEITEN = new Set();   /* offene Seiten, siehe /api/seite/draht */
const vomRechnerSelbst = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(String(req.socket.remoteAddress || ''));
/* Hier stand bis 28.10.2026 MORGEN_SAMMELN - nie benutzt; /api/morgen/sammeln ruft bin/sammeln.js selbst. */

/* Wie alt ist die juengste Profil-Ernte des Lesezeichens? Ist sie
   juenger als zwei Stunden, verwertet der rote Knopf SIE, statt Suno
   dasselbe noch einmal zu fragen - die Ernte ist die Obermenge
   (Caspar_D, 20.08.2026). Rueckgabe: { datei, vom, minuten } oder null. */
const ERNTE_FRISCH_MIN = 120;
function juengsteProfilErnte() {
  let beste = null;
  for (const o of [path.join(WURZEL, 'library', 'roh')]) {   // Verarbeitetes ist geloescht

    try {
      for (const f of fs.readdirSync(o))
        if (/^profil-.*\.json$/.test(f) && !f.startsWith('._'))
          if (!beste || f > path.basename(beste.datei)) beste = { datei: path.join(o, f) };
    } catch (e) {}
  }
  if (!beste) return null;
  try {
    const j = JSON.parse(fs.readFileSync(beste.datei, 'utf8'));
    beste.vom = j.geholtAm || j.abgerufenAm || null;
  } catch (e) {}
  if (!beste.vom) beste.vom = new Date(fs.statSync(beste.datei).mtimeMs).toISOString();
  beste.minuten = Math.round((Date.now() - new Date(beste.vom).getTime()) / 60000);
  return beste;
}
/* 'einheiten' sagt, woran der Schritt skaliert: Die Analyse haengt an
   der Zahl der Songs ohne Ablage - heute 89, morgen vielleicht einer.
   Eine Dauer je Schritt zu merken waere da sinnlos; gemerkt wird die
   Dauer JE EINHEIT, und geschaetzt aus der aktuellen Zahl. */
/* Die Namen erscheinen im Morgenfenster - Klartext, kein Jargon
   (Caspar_D, 20.08.2026: "die Statusmeldungen sind zu kryptisch"). */
/* Jeder Schritt traegt einen SCHLUESSEL - die Auswahlliste vor dem
   roten Knopf (Caspar_D, 21.08.2026) kann Schritte abwaehlen; 'katalog'
   ist Pflicht. 'kaffee' haelt den Mac wach (caffeinate -i) - der
   Whisper-Nachtlauf stand von 2 bis 9 Uhr, weil der Mac schlief.

   Dazu seit dem 08.09.2026 eine ID je Schritt. Die Lernkurve
   (morgen-dauern.json) merkte sich die Dauer unter dem NAMEN - und
   jede Umbenennung liess sie vergessen, was sie wusste; der Schluessel
   taugt nicht, weil vier Schritte 'analyse' teilen. Die ID aendert sich
   nicht, der Name darf es.

   Die NAMEN und die Beschreibung ('was') stehen in
   docs/handbuch/MORGENSCHRITTE.json - in Caspar_Ds Redaktion, dort
   redigiert, hier woertlich uebernommen. Die Datei ist die Wahrheit
   fuer den Ton; der Katalog hier traegt dieselben Namen, damit Anzeige
   und Datei uebereinstimmen. Weicht ein Name ab, sagt der Start es. */
const MORGEN_TEXTE = (() => {
  const m = {};
  try {
    for (const e of JSON.parse(fs.readFileSync(path.join(WURZEL, 'docs', 'handbuch', 'MORGENSCHRITTE.json'), 'utf8')))
      m[e.name] = { was: e.was || '', muster: e.kurzergebnis_muster || '' };
  } catch (e) { console.warn('MORGENSCHRITTE.json nicht lesbar: ' + e.message); }
  return m;
})();
/* DIE MORGENSCHRITTE IN DER SPRACHE DES FENSTERS (Caspar_D, 27.10.2026: "pass den server an, keine kopfstaende").
   Das Deutsch bleibt MORGENSCHRITTE.json; Englisch und Russisch stehen daneben in MORGENSCHRITTE-uebersetzt.json,
   nach der ID des Schritts (die ID aendert sich nie, der Name darf es). Uebersetzt wird beim Ausliefern
   (/api/morgen/stand?spr=en), nicht im Laufzustand - der bleibt deutsch wie das Protokoll. Fehlt eine Uebersetzung,
   steht der deutsche Satz. Die Kurzergebnisse der Schritte kommen aus den Skripten und bleiben vorerst deutsch. */
const MORGEN_UEBERSETZT = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(WURZEL, 'docs', 'handbuch', 'MORGENSCHRITTE-uebersetzt.json'), 'utf8')); }
  catch (e) { console.warn('MORGENSCHRITTE-uebersetzt.json nicht lesbar: ' + e.message); return {}; }
})();
function morgenUebersetzt(a, spr) {
  const u = a && (MORGEN_UEBERSETZT[a.id] || {})[spr];
  return u ? { ...a, name: u.name || a.name, was: u.was || a.was } : a;
}
/* PFLICHT: bricht der Schritt ab, bricht der Lauf ab - wie die
   Auswahlliste (MORGEN_KREUZE in web/index.html) es traegt: 'katalog'
   ist die Grundlage fuer alles andere. Alle anderen werden bei einem
   Abbruch rot, und der Lauf geht weiter (Caspar_D, 08.09.2026:
   "pflicht-Schritte brechen ab, andere werden rot"). */
/* Wie lange Whisper je Morgenlauf rechnen darf, in Minuten - siehe den Schritt whisper-zeitmarken. */
const WHISPER_MINUTEN_JE_MORGEN = 30;
/* Wie lange die Instrumentspuren je Morgenlauf rechnen duerfen, in Minuten - siehe den Schritt stems-trennen. */
const STEMS_MINUTEN_JE_MORGEN = 30;
/* DIE KLANGRAEUME ZEICHNET DER LAUF IMMER (Caspar_D, 22.12.2026, Entwurf des Morgenfensters): Zeichnen ist eine
   Rechnung auf diesem Rechner, kein Holen und kein Ermitteln. Beide Schritte tragen darum den Schluessel 'klangraum',
   fuer den es keinen Haken gibt; ohne neue Daten melden sie „nichts zu tun“. Vorher hingen sie an „Musikstil“ und an
   der Suno-API - wer dort abwaehlte, bekam einen veralteten Raum. */
const MORGEN_SCHRITTE = [
  /* ZUERST DIE VERBINDUNGEN. Caspar_D, 29.08.2026: "Es darf nicht
     passieren, dass unbemerkt Links sterben und still Daten deswegen
     nicht aktualisiert werden." bin/gesundheit.js fragt jede Adresse,
     von der die Routine holt, nach ihrem Statuscode und meldet
     AENDERUNGEN gegenueber dem letzten Lauf laut. Bricht nie ab -
     die Lautstaerke ist das Protokoll. */
  { id: 'gesundheit', schluessel: 'gesundheit', name: 'Verbindungen prüfen — antworten die Suno-Adressen?', befehl: ['bin/gesundheit.js'] },
  { id: 'katalog', schluessel: 'katalog', pflicht: true, name: 'KlangTresor-Katalog neu bauen — alle Datentransfers zusammenführen, Verlauf von Abrufen, Herzen und Kommentaren fortschreiben', befehl: ['bin/aufbereiten.js'] },
  /* Direkt hinter den Katalog: reaktionen.js liest die Kommentarzahl
     von dort und fragt nur die Songs ab, die welche haben. Vorher waere
     die Zahl vom Vortag. */
  { id: 'kommentare', schluessel: 'kommentare', name: 'Neue Kommentare von Suno sichern', befehl: ['bin/reaktionen.js'] },
  /* Heruntergeladene Audiodateien einsammeln. Seit dem 03.09.2026 gibt
     Suno Audio nur noch ueber "Unlock & Download" heraus - den Klick
     macht der Mensch, das Einsortieren die Ernte. Caspar_D, 07.09.2026:
     "selbst dort schaue ich nicht hin, wenn ich die Ernte mache. Die
     Ernte muss es finden." Steht NACH dem Katalogbau, weil die Zuordnung
     ueber die Signatur den Katalog braucht. */
  { id: 'medien-uebernehmen', schluessel: 'medien', name: 'Heruntergeladene Audiodateien übernehmen', befehl: ['bin/uebernehmen.js', '--tun'] },
  /* Die Kette dahinter: laden.js, kacheln.js, tiefenkarten.js, farben.js. Die Tiefenkarte
     steht HINTER den Kacheln, weil sie zu titelbild.jpg gehoert - dem Cover ohne Rand, das
     dort erst entsteht (14.09.2026). */
  /* Neue Kennung (22.12.2026): die gemerkte Dauer von 'medien-laden' enthielt die Bildrechnung und gilt nicht mehr. */
  { id: 'medien-holen', schluessel: 'medien', name: 'Medien laden (MP3, Titelbilder, Bewegtbilder, Avatare)', befehl: ['bin/wiederherstellen.js', '--nur-medien', '--teil', 'laden'] },
  /* BILDMERKMALE ALS EIGENER SCHRITT (Caspar_D, 22.12.2026: „Tiefenkarten gehoeren zur Datenanalyse und nicht zum
     Holen“). Bis heute rechnete „Medien laden“ Kacheln, Tiefenkarten, Gesichter und Farben mit. Jetzt holt jener
     Schritt nur, und dieser rechnet auf diesem Rechner - mit eigenem Haken. Steht direkt dahinter, weil er die eben
     geholten Bilder und Avatare braucht. */
  { id: 'bildmerkmale', schluessel: 'bild', name: 'Bildmerkmale ermitteln — Kacheln, Tiefenkarten, Gesichter, Schrift, Farben', befehl: ['bin/wiederherstellen.js', '--nur-medien', '--teil', 'bild'] },
  { id: 'analyse-rechnen', schluessel: 'analyse', name: 'Klanganalyse für neue Titel rechnen', befehl: ['bin/vorrechnen.js'],
    einheiten: () => {
      const k = katalogHolen(); if (!k) return 0;
      const fertig = new Set(analyseListe());
      return Object.values(k.songs || {}).filter(s => !s.fremd && !fertig.has(s.id)).length;
    } },
  /* INSTRUMENTSPUREN IM MORGENLAUF (Caspar_D, 27.10.2026: "waere fehlerhaft, wenn man es anstossen muss").
     Bis 1.0.124 stand bin/stems.js in keinem Schritt - das Modell holte die Einrichtung, das Trennen musste
     man per Befehl starten, und Tonart und Stimmumfang (bin/toene.js, braucht die Spuren) fehlten damit
     ueberall. Wie Whisper mit Zeitgrenze, neueste Titel zuerst; rund vier Minuten je Titel auf einer CPU.
     VOR dem Index, damit Sortieren und Filtern die Tonart gleich kennen. */
  { id: 'stems-trennen', schluessel: 'stems', kaffee: true, name: 'Instrumentspuren trennen — sechs Spuren je neuem Titel',
    befehl: ['bin/stems.js', '--still', '--bis-minuten', String(STEMS_MINUTEN_JE_MORGEN)],
    obergrenzeMs: (STEMS_MINUTEN_JE_MORGEN + 10) * 60000,
    einheiten: () => {
      const k = katalogHolen(); if (!k) return 0;
      return Object.values(k.songs || {}).filter(s => !s.fremd
        && fs.existsSync(path.join(WURZEL, 'library', 'songs', s.id, 'audio.wav'))
        && !fs.existsSync(path.join(WURZEL, 'library', 'songs', s.id, 'stems', 'piano.flac'))).length;
    } },
  { id: 'stems-toene', schluessel: 'stems', name: 'Tonart und Stimmumfang aus den Instrumentspuren', befehl: ['bin/toene.js', '--still'] },
  /* SUNOS TONART UND TEMPO (bin/suno-analyse.js, 21.12.2026) - VOR dem Index, damit Sortieren und Filtern sie
     gleich kennen. Braucht den eigenen Suno-Zugang (Morgenlauf-Fenster, „Mit Suno verbinden"); ohne ihn meldet
     der Schritt das und tut nichts. Beim ersten Lauf ueber den ganzen Bestand rund zehn Minuten, danach nur
     neue Titel. */
  { id: 'suno-analyse', schluessel: 'sunoanalyse', name: 'Tonart und Tempo von Suno holen', befehl: ['bin/suno-analyse.js', '--still', '--bis-minuten', '15'],
    obergrenzeMs: 20 * 60000 },
  { id: 'analyse-index', schluessel: 'analyse', name: 'Messwerte für Sortieren und Filtern zusammenfassen', befehl: ['bin/analyse-index.js'] },
  /* Klangprofil + Lautheitshistogramm je Song (fuer Tonstudio-Decke,
     Presets und die Kennlinien-Gebirge) - rechnet nur Fehlendes nach. */
  { id: 'analyse-eqprofil', schluessel: 'analyse', name: 'Klangprofil und Lautheitsverteilung nachziehen', befehl: ['bin/eq-profil.js'] },
  /* Stehende Toene (Stoerfrequenzen) fuer die Kerbe im Glockenstuhl - nur
     Songs ohne Eintrag, ~5-10 s je Song (bin/stoerfrequenz.js, 23.08.2026). */
  { id: 'analyse-stoerfrequenz', schluessel: 'analyse', name: 'Störfrequenzen suchen — stehende Töne für den Kerbfilter im Tonstudio', befehl: ['bin/stoerfrequenz.js'],
    einheiten: () => {
      const k = katalogHolen(); if (!k) return 0;
      let fertig = {};
      try { fertig = JSON.parse(fs.readFileSync(path.join(WURZEL, 'library', 'stoerfrequenzen.json'), 'utf8')).songs || {}; } catch (e) {}
      return Object.values(k.songs || {}).filter(s => !s.fremd && !fertig[s.id]
        && fs.existsSync(path.join(WURZEL, 'library', 'songs', s.id, 'audio.mp3'))).length;   /* wie der Detektor selbst */
    } },
  /* Whisper fuer JEDEN neuen Titel mit Text - auch fuer die, die Sunos
     eigene Zeitmarken tragen. Bis zum 08.09.2026 lief hier der enge
     Modus (ohne --alle), der nur Titel ohne Suno-Zeitmarken nahm; die
     261 fertigen Eintraege in whisper.ndjson stammten aus einem Handlauf
     vom 19.-25.08., und drei neue Titel mit Suno-Zeitmarken blieben
     danach ohne Whisper und ohne bereinigte Lyrik. Caspar_D, 08.09.2026:
     "Whisper analysiert alles, ausser Instrumentals, einfach weil Suno
     auch Fehler macht und Whisper die zuverlaessigere Zeitzuordnung
     macht." Instrumentals und die Fokus-Wanderung schliesst whisper.js
     selbst aus; --alle ueberspringt, was in whisper.ndjson schon steht. */
  /* HOECHSTENS WHISPER_MINUTEN_JE_MORGEN je Lauf (Lutz, 23.10.2026: rund 900 offene Titel auf einer CPU
     blockierten den Morgen tagelang). whisper.js faengt danach keinen neuen Titel mehr an; der Rest folgt
     am naechsten Morgen. obergrenzeMs deckelt die Schaetzung im Morgenfenster mit derselben Grenze. */
  /* Hier stand vom 27.10. bis 28.10.2026 der Schritt „Whisper bereitstellen": er holte Programm und Modell (3,1 GB)
     still nach. Seit der Regel „alles in der Einrichtung, nichts hinterher" (Caspar_D) holt sie nur die Einrichtung
     oder der Tab „System" im Profil, sichtbar und mit Balken; fehlt Whisper, wird der naechste Schritt rot. */
  { id: 'whisper-zeitmarken', schluessel: 'whisper', kaffee: true, name: 'Mitlaufender Text: Wort-Zeitmarken mit Whisper für neue Titel',
    befehl: ['bin/whisper.js', '--still', '--alle', '--bis-minuten', String(WHISPER_MINUTEN_JE_MORGEN)],
    obergrenzeMs: (WHISPER_MINUTEN_JE_MORGEN + 10) * 60000,
    einheiten: () => {
      const k = katalogHolen(); if (!k) return 0;
      const fertig = new Set();
      try { for (const z of fs.readFileSync(path.join(WURZEL, 'library', 'whisper.ndjson'), 'utf8').split('\n'))
              if (z.trim()) { try { fertig.add(JSON.parse(z).id); } catch (e) {} } } catch (e) {}
      return Object.values(k.songs || {}).filter(s => !s.fremd && s.lyrics && s.lyrics.trim() && !fertig.has(s.id)
        && !/\s(I|II|III|IV)$/.test(s.titel || '')).length;
    } },
  /* Die bereinigte Lyrik direkt hinter Whisper: bin/lyrik.js gleicht den
     Liedtext gegen die Whisper-Marken ab (Needleman-Wunsch) und streicht,
     was nicht gesungen wird. Bis zum 08.09.2026 stand der Schritt in
     keinem Lauf - library/lyrik.json war ein Handstart vom 07.09., und
     jeder Titel seither blieb ohne. Zwei Sekunden fuer den ganzen
     Bestand; rechnet immer alles neu, weil Whisper-Eintraege und Texte
     sich aendern koennen. */
  { id: 'whisper-lyrik', schluessel: 'whisper', name: 'Bereinigte Lyrik — Liedtext gegen die Whisper-Marken abgleichen', befehl: ['bin/lyrik.js', '--tun'] },
  /* DIE NEUEN ZEITMARKEN NOCH HEUTE IN DEN KATALOG (24.10.2026). Whisper laeuft nach dem Katalogbau - neue Wort-Zeitmarken
     kamen deshalb erst beim naechsten Morgenlauf an, bis dahin blieb Karaoke grau (so am 20.10. bei „KlangTresor").
     aufbereiten.js laeuft beliebig oft und laesst ohne neue Rohdaten alles stehen (geprueft: 340 Titel, 827
     Verlaufspunkte, 275 mit Zeitmarken - vorher wie nachher); rund 30 Sekunden. */
  { id: 'whisper-katalog', schluessel: 'whisper', name: 'Neue Zeitmarken in den Katalog übernehmen', befehl: ['bin/aufbereiten.js'] },
  /* Musikstil (Discogs-EffNet, lokal per onnxruntime-node): Embedding,
     Stil, Genre, Stimmung, Instrumente je Song - Grundlage der Karte.
     VOR Whisper waere schneller (6 s je Song), aber hinter Whisper ist
     ehrlicher: bricht Whisper ab, fehlt nicht auch noch die Karte. */
  { id: 'musikstil-vermessen', schluessel: 'musikstil', kaffee: true, name: 'Musikstil vermessen — Klang, Genre, Stimmung', befehl: ['bin/klang.js', '--still'],
    einheiten: () => {
      const k = katalogHolen(); if (!k) return 0;
      let fertig = {};
      try { fertig = JSON.parse(fs.readFileSync(path.join(WURZEL, 'library', 'klang.json'), 'utf8')).songs || {}; } catch (e) {}
      return Object.values(k.songs || {}).filter(s => !s.fremd && !fertig[s.id]).length;
    } },
  /* Die Karte ist in Sekunden gerechnet - immer, wenn der Musikstil
     lief, damit neue Songs ihren Platz am Himmel bekommen. */
  { id: 'musikstil-klangraum', schluessel: 'klangraum', name: 'Klangraum neu zeichnen', befehl: ['bin/karte.js'] },
  /* SUNOS KLANG-RAUM (21.12.2026) aus Sunos Etiketten - haengt am Suno-Kreuz, nicht am Musikstil: er braucht nur, was
     „Tonart und Tempo von Suno“ geholt hat, und ist in Sekunden gerechnet. Ohne Etiketten sagt der Schritt es und endet. */
  { id: 'suno-klangraum', schluessel: 'klangraum', name: 'Sunos Klang-Raum neu zeichnen', befehl: ['bin/karte.js', '--raum', 'suno'] },
  /* DER GESCHICHTEN-RAUM, falls er offen ist. Vier Schritte: Vektoren
     fuer neue Texte, Wortvektoren fuer die Ortsbegriffe, die Karte, die
     Text-Achsen. bin/karte.js zeichnet den Raum nur, wenn
     library/karte-geschichten.json da ist - ein beiseitegelegter Raum
     (library/entwurf/) bleibt zu; der Lauf pflegt, was der Autor
     aufgemacht hat, und macht nichts von selbst auf. */
  { id: 'geschichten-textabdruck', schluessel: 'geschichten', name: 'Geschichten-Raum: Textabdruck für neue Titel', befehl: ['bin/geschichten.js'] },
  { id: 'geschichten-wortschatz', schluessel: 'geschichten', name: 'Geschichten-Raum: Wortschatz für die Namen der Gegenden', befehl: ['bin/ortsbegriffe.js'] },
  { id: 'geschichten-zeichnen', schluessel: 'geschichten', name: 'Geschichten-Raum neu zeichnen (nur wenn offen)', befehl: ['bin/karte.js', '--raum', 'geschichten'] },
  { id: 'geschichten-einordnung', schluessel: 'geschichten', name: 'Geschichten-Raum: Einordnung nach Stoff, Haltung und Ton', befehl: ['bin/geschichten-achsen.js'] },
  /* Liedtexte vermessen (bin/textanalyse.js, 08.11.2026): nur neue und geaenderte Texte, ein paar Sekunden.
     Kein eigenes Kreuz im Morgenfenster - zu kurz, um es abzuwaehlen. */
  { id: 'textanalyse', schluessel: 'textanalyse', name: 'Liedtexte vermessen — Silben, Hebungen, Reime für neue und geänderte Texte', befehl: ['bin/textanalyse.js'] },
  /* DIE NACHBARSCHAFT GANZ ZUM SCHLUSS (Caspar_D, 26.08.2026). Zwei
     Schritte, gemeinsamer Schluessel - denn hirsch liest die Datei, die
     profile schreibt; einzeln abgewaehlt ergaebe der zweite keinen Sinn.

     WARUM ANS ENDE. Die Frische braeuchte es nicht: reaktionen.js hat
     zwei Schritte vorher schon geliefert, woraus die Handles kommen.
     Aber hier haengt als einziges ein FREMDER Server in der Kette. Am
     Ende blockiert ein Netzhaenger nichts mehr, und wenn Suno gerade
     bremst, ist der Morgen trotzdem gelaufen.

     OHNE --neu, also nur, wer seit gestern dazugekommen ist: an
     normalen Tagen eine Handvoll Profile, deutlich unter einer Minute.
     Das grosse Auffrischen (rund 800 Anfragen) bleibt der Knopf im
     Panel, mit Rueckfrage - "bewusste Entscheidung statt Nebenwirkung",
     haus/HAUSREGELN.md.

     KEIN einheiten() hier: Die Zahl der fehlenden Handles auszurechnen
     hiesse, die beiden Zeilenformen von reaktionen.ndjson ein zweites
     Mal auszuwerten - genau die Doppelung, die am 26.08. den
     Komma-Schluessel-Fehler ergeben hat. Die Dauer schaetzt ohnehin
     morgen-dauern.json aus den letzten Laeufen.

     BEIDE ENDEN IMMER MIT EXIT 0, auch wenn Suno bremst (429/503) oder
     zehn Fehler kamen. Das ist hier Absicht und kein Versehen: Sunos
     Laune darf den Morgen nicht abbrechen - der Rest holt sich beim
     naechsten Lauf. Was tatsaechlich passiert ist, steht in den Zeilen
     im Morgenfenster. */
  { id: 'nachbarn-profile', schluessel: 'nachbarn', name: 'Nachbarschaft: Profile der Neuen holen', befehl: ['bin/community-profile.js'] },
  { id: 'nachbarn-hirsch', schluessel: 'nachbarn', name: 'Nachbarschaft: Hirschfaktoren der Neuen rechnen', befehl: ['bin/community-hirsch.js'] },
  /* ZULETZT DER HAUSPUTZ. Auf exFAT belegt jede Datei ein ganzes Megabyte, und macOS legt zu jeder
     geschriebenen Datei eine Beiakte (`._name`) daneben, die es ebenfalls tut. Dazu die losen
     git-Objekte, je Commit ein paar. Gemessen am 11.09.2026: der Objektspeicher belegte 2572 MB
     fuer 125 MB Inhalt; nach dem Packen 48 MB. Die Beiakten stoeren git ausserdem bei der Arbeit -
     es hat eine `._pack-….idx` als Paketindex zu lesen versucht. Steht am Ende, weil vorher alle
     anderen Schritte schreiben und dabei neue Beiakten erzeugen. */
  { id: 'aufraeumen', schluessel: 'aufraeumen', name: 'Hausputz auf dem Medium — Apple-Beiakten und lose git-Objekte', befehl: ['bin/aufraeumen.js'] },
];
for (const s of MORGEN_SCHRITTE)
  if (!MORGEN_TEXTE[s.name]) console.warn(`MORGENSCHRITTE.json kennt den Schritt nicht: ${s.name}`);

/* Ein Schritt, wie das Morgenfenster ihn zeigt: ein Abschnitt mit
   Zustand, Kurzergebnis und den eigenen Zeilen (Caspar_D, 08.09.2026,
   Mockup abgenommen). 'zeilen' sind die Zeilen NUR dieses Schritts,
   je Schritt gekappt - vorher lag alles in einem Topf, und das Fenster
   zeigte die letzten vierzehn Zeilen von was auch immer. */
function morgenAbschnitt(s, status) {
  const t = MORGEN_TEXTE[s.name] || {};
  return { id: s.id, schluessel: s.schluessel, name: s.name, was: t.was || '',
           pflicht: !!s.pflicht, status: status || 'wartet', code: null,
           seit: null, dauerMs: null, geschaetztMs: null, kurz: '', zeilen: [] };
}

const morgen = { laeuft:false, schritt:-1, seit:null, zeilen:[], fehler:null, neueIds:[], folge:[],
                 schrittSeit:null, schritte:[], art:null, datensaetze:null };

/* Fuers Einmessen (29.08.2026): das Standard-Ausgabegeraet wird per
   system_profiler ermittelt (traege, darum 10 s Cache), und die
   WARNTON-Lautstaerke laesst sich fuer die Dauer einer Messung auf
   null stellen (Caspar_D: "kannst du fuer den Testlauf saemtliche
   Systemmessages, die Geraeusche machen, ausschalten?"). Der alte
   Wert wird hier gemerkt und beim Zurueckstellen wiederhergestellt. */
let ausgabeGeraetCache = { t: 0, wert: null };
let warntonMerker = null;

/* ------------------------------------------------------------
   Selbstkalibrierender Fortschritt
   ------------------------------------------------------------
   Niemand weiss vorab, wie lange 'Medien holen' dauert - das haengt
   davon ab, wie viele Songs neu sind. Aber der letzte Lauf weiss es.
   Je Schritt wird die Dauer gemerkt (library/morgen-dauern.json), und
   der naechste Lauf schaetzt daraus: Anteil des fertigen Schritts an
   der erwarteten Gesamtzeit plus Anteil des laufenden. Beim ersten Mal
   gibt es keine Erfahrung - dann zaehlt jeder Schritt gleich.

   Gemerkt wird ein gleitender Mittelwert (zwei Drittel alt, ein
   Drittel neu), damit ein einzelner Ausreisser - ein Lauf mit
   dreissig neuen Songs - die Schaetzung nicht ein halbes Jahr verzerrt.
------------------------------------------------------------ */
const DAUERN = path.join(WURZEL, 'library', 'morgen-dauern.json');
function dauernLesen() {
  try { return JSON.parse(fs.readFileSync(DAUERN, 'utf8')); } catch (e) { return {}; }
}
/* Die beiden Schritte des roten Knopfs vor dem eigentlichen Lauf
   (bin/sammeln.js) tragen ihre ID hier, nicht im Katalog oben. */
const SAMMELN_ID = { ernte: 'sammeln-ernte', frisch: 'sammeln-frisch' };
/* MIGRATION (08.09.2026). Bis dahin lernte die Kurve nach dem NAMEN
   des Schritts. Jede Umbenennung hinterliess einen verwaisten Eintrag,
   und die Lesezeichen-Verwertung trug die Uhrzeit im Namen - 21
   Eintraege 'Lesezeichen-Ernte von HH:MM Uhr', keiner je wieder
   getroffen. Hier werden die alten Namen einmal auf die IDs umgeschrieben
   (Werte bleiben), die Uhrzeit-Eintraege zu einem gemittelt. Fuenf
   Namen von vor dem 20.08. ('Suno abfragen', 'Katalog bauen', ...)
   hatten schon damals juengere Nachfolger und fallen weg. Laeuft bei
   jedem Start, tut aber nur beim ersten Mal etwas. */
const DAUERN_ALTE_NAMEN = {
  'Verbindungen prüfen — antworten die Suno-Adressen?': 'gesundheit',
  'Katalog neu bauen — alle Ernten zusammenführen, Zählerverlauf fortschreiben': 'katalog',
  'Neue Kommentare von Suno sichern': 'kommentare',
  'Heruntergeladene Audiodateien übernehmen': 'medien-uebernehmen',
  'Fehlende Medien laden (MP3, Cover, Videos)': 'medien-laden',
  'Klanganalyse für neue Titel rechnen': 'analyse-rechnen',
  'Messwerte in den Suchindex übernehmen': 'analyse-index',
  'Klangprofil und Lautheitshistogramm nachziehen': 'analyse-eqprofil',
  'Störfrequenzen suchen — stehende Töne für die Kerbe': 'analyse-stoerfrequenz',
  'Karaoke-Zeitanker mit Whisper für neue Titel': 'whisper-zeitmarken',
  'Bereinigte Lyrik — Liedtext gegen die Whisper-Marken abgleichen': 'whisper-lyrik',
  'Musikstil vermessen — Klang, Genre, Stimmung': 'musikstil-vermessen',
  'Klangraum neu zeichnen': 'musikstil-klangraum',
  'Geschichten-Raum: Text-Vektoren für neue Titel': 'geschichten-textabdruck',
  'Geschichten-Raum: Wortvektoren für die Ortsbegriffe': 'geschichten-wortschatz',
  'Geschichten-Raum neu zeichnen (nur wenn offen)': 'geschichten-zeichnen',
  'Geschichten-Raum: Text-Achsen (Stoff, Haltung, Ton)': 'geschichten-einordnung',
  'Nachbarschaft: Profile der Neuen holen': 'nachbarn-profile',
  'Nachbarschaft: Hirschfaktoren der Neuen rechnen': 'nachbarn-hirsch',
  'Titelliste frisch von Suno holen (öffentliches Profil)': SAMMELN_ID.frisch,
};
function dauernMigrieren() {
  const alt = dauernLesen();
  const ids = new Set([...MORGEN_SCHRITTE.map(s => s.id), ...Object.values(SAMMELN_ID)]);
  const neu = {}, ernte = [], weg = [];
  let umgeschrieben = 0;
  for (const [k, v] of Object.entries(alt)) {
    if (ids.has(k)) { neu[k] = v; continue; }
    if (/^Lesezeichen-Ernte von \d\d:\d\d Uhr verwerten/.test(k)) { ernte.push(v); continue; }
    const id = DAUERN_ALTE_NAMEN[k];
    if (id) { if (neu[id] === undefined) neu[id] = v; umgeschrieben++; }
    else weg.push(k);
  }
  if (ernte.length && neu[SAMMELN_ID.ernte] === undefined)
    neu[SAMMELN_ID.ernte] = Math.round(ernte.reduce((a, b) => a + b, 0) / ernte.length);
  if (!umgeschrieben && !ernte.length && !weg.length) return;
  try { fs.writeFileSync(DAUERN, JSON.stringify(neu, null, 1)); } catch (e) { return; }
  console.log(`morgen-dauern.json migriert: ${umgeschrieben} Namen auf IDs, ${ernte.length} Lesezeichen-Eintraege gemittelt`
    + (weg.length ? `, verworfen: ${weg.join(', ')}` : ''));
}
/* Eingefroren wird nichts umgeschrieben - der Stick darf schreibgeschuetzt
   sein, und die Lernkurve der Morgenroutine braucht dort niemand. */
if (!EINGEFROREN) dauernMigrieren();
function dauerMerken(id, ms, einheiten) {
  const d = dauernLesen();
  /* Bei skalierenden Schritten die Dauer je Einheit merken; null
     Einheiten sagen nichts ueber die Dauer und werden nicht gelernt. */
  if (einheiten !== undefined) {
    if (einheiten <= 0) return;
    const je = ms / einheiten;
    d[id] = d[id] ? Math.round(d[id] * 2/3 + je / 3) : Math.round(je);
  } else {
    d[id] = d[id] ? Math.round(d[id] * 2/3 + ms / 3) : ms;
  }
  try { fs.writeFileSync(DAUERN, JSON.stringify(d, null, 1)); } catch (e) {}
}
/* Was der Schritt voraussichtlich dauert - aus der Lernkurve mal der
   Zahl der Einheiten, wenn er skaliert. null, wenn die Kurve ihn noch
   nicht kennt. Das Fenster zeigt es mit einer Tilde bei wartenden
   Schritten. */
function dauerSchaetzen(d, s, einheiten) {
  if (!d[s.id]) return null;
  if (!s.einheiten) return d[s.id];
  const v = d[s.id] * Math.max(1, einheiten !== undefined ? einheiten : 1);
  return s.obergrenzeMs ? Math.min(v, s.obergrenzeMs) : v;
}
/* Anteil 0..1 und erwartete Restzeit in ms, oder null, wenn nichts
   laeuft. Ein laufender Schritt darf nie ueber 95 % seines eigenen
   Anteils hinaus - sonst steht der Balken voll, waehrend noch gerechnet
   wird, und das ist die eine Luege, die ein Fortschrittsbalken nicht
   erzaehlen darf. */
function fortschritt() {
  if (!morgen.laeuft || !morgen.folge || morgen.schritt < 0) return null;
  const d = dauernLesen();
  const erwartet = morgen.folge.map((s, i) =>
    dauerSchaetzen(d, s, morgen.einheiten && morgen.einheiten[i]) || 0);
  const kennt = erwartet.some(x => x > 0);
  const gewichte = kennt ? erwartet.map(x => x || Math.max(...erwartet) / 4) : erwartet.map(() => 1);
  const gesamt = gewichte.reduce((a, b) => a + b, 0);
  let fertig = 0;
  for (let i = 0; i < morgen.schritt; i++) fertig += gewichte[i];
  const laufend = gewichte[morgen.schritt];
  const vergangen = morgen.schrittSeit ? Date.now() - morgen.schrittSeit : 0;
  /* ZAEHLT DER SCHRITT SELBST MIT, gilt seine Zahl (24.10.2026): whisper.js schreibt „[12/40] Titel … läuft".
     Nach der Uhr allein stand der Balken beim ersten Whisper-Lauf eine halbe Stunde still - ohne gelernte Dauer
     ist der Zeitanteil 0. Genommen wird das Groessere von beidem; die Obergrenze 0,95 bleibt. */
  let gezaehlt = 0;
  for (const z of (morgen.zeilen || []).slice(-6).reverse()) {
    if (String(z).startsWith('▸ ')) break;          /* Kopf des laufenden Schritts: davor zaehlte ein anderer */
    const m = /\[(\d+)\/(\d+)\]/.exec(z);
    if (m && +m[2] > 0) { gezaehlt = (+m[1] - 1) / +m[2]; break; }
  }
  const anteilLaufend = Math.min(0.95, Math.max(laufend > 0 ? vergangen / laufend : 0, gezaehlt));
  const anteil = (fertig + laufend * anteilLaufend) / gesamt;
  const rest = kennt ? Math.max(0, gesamt - fertig - Math.min(vergangen, laufend * 0.95)) : null;
  return { anteil, rest, kalibriert: kennt };
}

/* Benachrichtigungen in library/reaktionen.ndjson schreiben. Je Eintrag
   eine Zeile mit art = notification_type (clip_like, clip_comment,
   comment_like, comment_reply, follow, …), den beteiligten Profilen und
   dem Zeitpunkt. Bekannt ist ein Eintrag an seiner Suno-ID - aber Suno
   schreibt Eintraege FORT: Herzen, die kurz nacheinander auf denselben
   Titel kommen, sind EIN Buendel mit einer ID, und mit jedem weiteren
   Herzen bekommt es eine neue Zeit, eine groessere Gesamtzahl
   (total_users) und andere drei Namen (user_profiles - mehr als drei
   gibt Suno nie her). Gemessen 08.09.2026 an "Glut und Eis": 8 Herzen
   in der Datei, 12 im Katalog; die ID war bekannt, das Wachstum kam nie
   an. Deshalb: Ein gewachsener Eintrag bekommt eine neue Zeile
   (nachtrag: true, vorher: alte Zahl), und reaktionenLesen() laesst je
   ID die juengste gewinnen. Die Datei wird je Aufruf einmal gelesen; bei
   226 KB ist das billig, waechst sie auf Megabyte, ist ein Index faellig. */
const REAKTIONEN = path.join(WURZEL, 'library', 'reaktionen.ndjson');
/* Alle Zeilen der Datei. Stromzeilen (mit sunoId) je ID nur im juengsten
   Stand, an der Stelle der ersten; Kommentarzeilen von bin/reaktionen.js
   (ohne sunoId) unveraendert, sie haben ihre eigene Regel (id, juengste
   gewinnt beim Leser).

   ZWEI QUELLEN IM STROM. Bis 08.09.2026 kam er aus notification/v2 (Web:
   Herzen auf denselben Titel als EIN Buendel, hoechstens drei Namen),
   seither aus notification/v3 (App: je Person eine Zeile, quelle 'v3').
   Beide reichen vier Wochen zurueck - dieselben Herzen staenden also
   doppelt da, als Buendel aus v2 und als Einzelzeilen aus v3. Regel: ab
   der aeltesten v3-Zeile gilt nur v3; was aelter ist, bleibt aus v2.
   `alle` = ungefiltert, fuer den Schreiber (er muss auch die v2-IDs
   kennen). */
function reaktionenLesen(alle) {
  const zeilen = [], stelle = new Map();
  if (!fs.existsSync(REAKTIONEN)) return zeilen;
  for (const z of fs.readFileSync(REAKTIONEN, 'utf8').split('\n')) {
    if (!z.trim()) continue;
    let e; try { e = JSON.parse(z); } catch (x) { continue; }
    if (!e.sunoId) { zeilen.push(e); continue; }
    if (stelle.has(e.sunoId)) zeilen[stelle.get(e.sunoId)] = e;
    else { stelle.set(e.sunoId, zeilen.length); zeilen.push(e); }
  }
  if (alle) return zeilen;
  let v3Ab = null;
  for (const e of zeilen) if (e.quelle === 'v3' && e.am && (!v3Ab || e.am < v3Ab)) v3Ab = e.am;
  if (!v3Ab) return zeilen;
  return zeilen.filter(e => !(e.sunoId && e.quelle !== 'v3' && e.am && e.am >= v3Ab));
}

/* WER HAT GEHERZT - die vollstaendige Liste je eigenem Titel, ueber den
   Weg der iOS-App (GET /api/gen/<id>/likers/, docs/suno/WEGE.md).
   Ablage: library/liker/<song>.json = der juengste Stand (wer, in Sunos
   Reihenfolge, neueste zuerst) mit dem, was an Zeit zu haben ist: der
   letzte einer Seite traegt die Herz-Zeit exakt (sie IST der naechste
   Cursor), alle anderen das Fenster zwischen den Cursors der Seite. Wer
   spaeter dazukommt, bekommt das Fenster zwischen zwei Laeufen; die
   Aenderungen stehen in library/liker-verlauf.ndjson (dazu / weg). Die
   Zeit aus den Benachrichtigungen (einzelne Zeile) legt der Leser
   darueber. Understatement: das Lesezeichen fragt Suno nur, wo sich die
   Herzzahl gegen /api/liker/stand geaendert hat. */
const LIKER = path.join(WURZEL, 'library', 'liker');
const LIKER_VERLAUF = path.join(WURZEL, 'library', 'liker-verlauf.ndjson');
function likerLesen(id) {
  try { return JSON.parse(fs.readFileSync(path.join(LIKER, id + '.json'), 'utf8')); } catch (e) {}
  /* keine Datei - dann der Behaelter (Stick) */
  try { const b = behaelterHolen(), t = b && b.lesen('liker/' + id + '.json'); return t ? JSON.parse(t.toString('utf8')) : null; } catch (e) { return null; }
}
/* Alle Liker-Listen: aus library/liker/, und wenn der Ordner fehlt oder
   leer ist, aus dem Behaelter (Stick). Je Liste: lesen() -> Inhalt oder
   null, stand() -> Aenderungszeit in ms. Die drei Stellen, die vorher
   selbst ueber den Ordner liefen (Stand, Gemeinschaft, /api/stand),
   gehen seit dem Behaelter alle hier durch. */
function likerAlle() {
  const aus = [];
  try { for (const f of fs.readdirSync(LIKER)) { if (!f.endsWith('.json') || f.startsWith('._')) continue;
    const voll = path.join(LIKER, f);
    aus.push({ lesen: () => { try { return JSON.parse(fs.readFileSync(voll, 'utf8')); } catch (e) { return null; } },
               stand: () => { try { return fs.statSync(voll).mtimeMs; } catch (e) { return 0; } } }); } } catch (e) {}
  if (!aus.length) { const b = behaelterHolen(); if (b) for (const rel of b.liste('liker/')) { if (!rel.endsWith('.json')) continue;
    const e = b.eintrag(rel);
    aus.push({ lesen: () => { try { return JSON.parse(b.lesen(rel).toString('utf8')); } catch (x) { return null; } },
               stand: () => e.m || 0 }); } }
  return aus;
}
function cursorZeit(c) { try { return JSON.parse(Buffer.from(String(c), 'base64').toString('utf8')).updated_at || null; } catch (e) { return null; } }
function likerAblegen(liker, gesehen) {
  fs.mkdirSync(LIKER, { recursive: true });
  const strom = fs.createWriteStream(LIKER_VERLAUF, { flags: 'a' });
  let titel = 0, dazu = 0, weg = 0;
  for (const [id, l] of Object.entries(liker)) {
    if (!/^[0-9a-f-]{36}$/.test(id) || !l || !Array.isArray(l.seiten) || !l.seiten.length) continue;
    const alt = likerLesen(id);
    const personen = []; let anzahlSuno = null;
    l.seiten.forEach((s, si) => {
      const ab = cursorZeit(s.next_cursor), bis = cursorZeit(s.cursor);
      if (s.num_total_likes != null) anzahlSuno = s.num_total_likes;
      const liste = Array.isArray(s.likers) ? s.likers : [];
      liste.forEach((p, pi) => {
        if (!p || !p.handle || personen.some(x => x.handle === p.handle)) return;
        const letzter = pi === liste.length - 1 && !!s.next_cursor;
        personen.push({ handle: p.handle, name: p.display_name || p.handle, avatar: p.avatar_image_url || null,
                        uid: p.external_user_id || null, folgtMir: !!p.is_following_viewer, folgeIch: !!p.is_following,
                        verifiziert: !!p.is_verified, am: letzter ? ab : null, zeitAb: ab, zeitBis: bis, seite: si + 1 });
      });
    });
    const neu = { song: id, abgerufenAm: gesehen, anzahlKatalog: l.anzahl || null, anzahlSuno, likers: personen };
    if (alt && Array.isArray(alt.likers)) {
      const altMap = new Map(alt.likers.map(p => [p.handle, p]));
      for (const p of neu.likers) {
        const a = altMap.get(p.handle);
        if (a) { if (!p.am && a.am) p.am = a.am; if (a.zwischen) p.zwischen = a.zwischen; }
        else { p.zwischen = [alt.abgerufenAm, gesehen]; dazu++;
               strom.write(JSON.stringify({ art: 'dazu', song: id, handle: p.handle, name: p.name, zwischen: p.zwischen }) + '\n'); }
      }
      const neuMenge = new Set(neu.likers.map(p => p.handle));
      for (const a of alt.likers) if (!neuMenge.has(a.handle)) { weg++;
        strom.write(JSON.stringify({ art: 'weg', song: id, handle: a.handle, name: a.name, zwischen: [alt.abgerufenAm, gesehen] }) + '\n'); }
    } else strom.write(JSON.stringify({ art: 'stand', song: id, anzahl: personen.length, abgerufenAm: gesehen }) + '\n');
    fs.writeFileSync(path.join(LIKER, id + '.json'), JSON.stringify(neu));
    titel++;
  }
  strom.end();
  return { titel, dazu, weg };
}
/* Was der Server hat: Song -> Sunos Herzzahl beim letzten Stand. Das
   Lesezeichen fragt Suno nur, wo upvote_count davon abweicht. */
function likerStand() {
  const s = {};
  for (const l of likerAlle()) { const d = l.lesen();
    if (d && d.song) s[d.song] = d.anzahlSuno != null ? d.anzahlSuno : (d.likers || []).length; }
  return s;
}
/* Der Stand eines Titels fuer die Anzeige, mit den Zeiten aus den
   Benachrichtigungen. Einzelne Zeile: exakte Zeit. Buendel: Suno nennt
   nur bis zu drei der Personen, aber die Zeit des Buendels gilt fuer
   alle darin (sie ist das juengste Herz, die anderen kamen kurz davor).
   Wer die Ungenannten sind, sagt die Liste selbst: sie ist nach Herz-
   Zeit sortiert, ein Buendel ist darin ein zusammenhaengender Block -
   die Ungenannten sind die Nachbarn der Genannten ohne eigene Zeit
   (Caspar_D, 09.09.2026: "alle im Buendel liefern den Zeitpunkt des
   Buendels mit"). Quelle 'buendel' heisst: bis zu dieser Zeit. */
function likerMitZeiten(id, herzZeilen) {
  const d = likerLesen(id); if (!d) return null;
  const zeit = new Map(), buendel = [];
  for (const e of herzZeilen) {
    if (!e.am) continue;
    const von = e.von || [], anzahl = Math.max(e.anzahl || 1, von.length);
    if (anzahl === 1 && von.length === 1) { const h = von[0]; if (!zeit.has(h) || e.am > zeit.get(h)) zeit.set(h, e.am); }
    else if (anzahl > 1) buendel.push({ am: e.am, von, anzahl });
  }
  const bsF = beobachterLesen(), folgen = new Set(bsF ? bsF.follower.map(p => p.handle) : []);
  const likers = (d.likers || []).map(p => ({ ...(zeit.has(p.handle) ? { ...p, am: zeit.get(p.handle), quelle: 'benachrichtigung' } : { ...p }),
                                              folgtMir: folgen.has(p.handle) }));
  const frei = p => !p.am && !p.zeitAb && !p.zeitBis;
  for (const b of buendel.sort((x, y) => (y.am || '').localeCompare(x.am || ''))) {
    const pos = []; likers.forEach((p, i) => { if (b.von.includes(p.handle)) pos.push(i); });
    for (const i of pos) if (!likers[i].am || likers[i].quelle === 'buendel') { likers[i].am = b.am; likers[i].quelle = 'buendel'; }
    if (!pos.length) continue;
    let lo = Math.min(...pos), hi = Math.max(...pos), rest = b.anzahl - pos.length;
    /* Ungenannte dazwischen zuerst, dann nach aussen - nur wer noch keine Zeit hat */
    for (let i = lo + 1; i < hi && rest > 0; i++) if (frei(likers[i])) { likers[i].am = b.am; likers[i].quelle = 'buendel'; rest--; }
    while (rest > 0) {
      if (lo > 0 && frei(likers[lo - 1])) { lo--; likers[lo].am = b.am; likers[lo].quelle = 'buendel'; rest--; }
      else if (hi < likers.length - 1 && frei(likers[hi + 1])) { hi++; likers[hi].am = b.am; likers[hi].quelle = 'buendel'; rest--; }
      else break;
    }
  }
  return { abgerufenAm: d.abgerufenAm, anzahlSuno: d.anzahlSuno, likers };
}

/* BEOBACHTER - wer folgt, wem wird gefolgt, vollstaendig (Lesezeichen
   2f, Web-Wege followers/following). Ablage library/beobachter.json =
   der juengste Stand beider Richtungen; Aenderungen (dazu/weg je
   Richtung) in library/beobachter-verlauf.ndjson mit dem Fenster
   zwischen zwei Laeufen. "weg" wird nur gewertet, wenn die Ernte
   vollstaendig war - eine abgebrochene Liste ist kein Beweis fuer einen
   Weggang (dieselbe Vorsicht wie bei den Alben). */
const BEOBACHTER = path.join(WURZEL, 'library', 'beobachter.json');
const BEOBACHTER_VERLAUF = path.join(WURZEL, 'library', 'beobachter-verlauf.ndjson');
function beobachterLesen() { try { return JSON.parse(fs.readFileSync(BEOBACHTER, 'utf8')); } catch (e) { return null; } }
function beobachterAblegen(b, gesehen) {
  const norm = p => ({ handle: p.handle, name: p.display_name || p.handle, avatar: p.avatar_image_url || null,
                       uid: p.external_user_id || null, folgeIch: !!p.is_following, folgtMir: !!p.is_following_viewer, verifiziert: !!p.is_verified });
  const neu = { abgerufenAm: gesehen, vollstaendig: !!b.vollstaendig, lautSuno: b.lautSuno || {},
                follower: (b.follower || []).filter(p => p && p.handle).map(norm),
                following: (b.following || []).filter(p => p && p.handle).map(norm) };
  const alt = beobachterLesen();
  const strom = fs.createWriteStream(BEOBACHTER_VERLAUF, { flags: 'a' });
  const zaehl = { dazu: 0, weg: 0 };
  for (const richtung of ['follower', 'following']) {
    const altListe = alt && Array.isArray(alt[richtung]) ? alt[richtung] : null;
    if (!altListe) { strom.write(JSON.stringify({ art: 'stand', richtung, anzahl: neu[richtung].length, abgerufenAm: gesehen }) + '\n'); continue; }
    const altMenge = new Set(altListe.map(p => p.handle)), neuMenge = new Set(neu[richtung].map(p => p.handle));
    /* War die alte Liste unvollstaendig (bis 1.0.31 schnitt das Lesezeichen
       bei 1200 ab), sind Neue in der Liste nicht neu, sondern nachgetragen:
       kein "dazu", kein seit - sonst meldet der erste volle Lauf tausend
       langjaehrige Beobachter als gerade dazugekommen. */
    const altVoll = alt.vollstaendig !== false;
    for (const p of neu[richtung]) if (!altMenge.has(p.handle)) { if (!altVoll) continue; zaehl.dazu++; p.seit = [alt.abgerufenAm, gesehen];
      strom.write(JSON.stringify({ art: 'dazu', richtung, handle: p.handle, name: p.name, zwischen: [alt.abgerufenAm, gesehen] }) + '\n'); }
    else { const a = altListe.find(x => x.handle === p.handle); if (a && a.seit) p.seit = a.seit; }
    if (neu.vollstaendig) for (const a of altListe) if (!neuMenge.has(a.handle)) { zaehl.weg++;
      strom.write(JSON.stringify({ art: 'weg', richtung, handle: a.handle, name: a.name, zwischen: [alt.abgerufenAm, gesehen] }) + '\n'); }
  }
  strom.end();
  if (!neu.vollstaendig && alt) {
    /* Unvollstaendig: den alten Stand nicht durch einen kleineren ersetzen - nur Neue dazunehmen. */
    for (const richtung of ['follower', 'following']) {
      const neuMenge = new Set(neu[richtung].map(p => p.handle));
      for (const a of alt[richtung] || []) if (!neuMenge.has(a.handle)) neu[richtung].push(a);
    }
  }
  fs.writeFileSync(BEOBACHTER, JSON.stringify(neu));
  return { follower: neu.follower.length, following: neu.following.length, ...zaehl, vollstaendig: neu.vollstaendig };
}

/* Eine Benachrichtigung in die Zeilenform bringen.
   v2 (Web): user_profiles (hoechstens drei), total_users, content_id,
   content_title, content_message.
   v3 (App, docs/suno/WEGE.md): fertige Zeile - avatars[], text[] als
   Segmente {text, bold, action}, action fuer das Ziel. Das Handle steht
   sicher in action.url als suno://suno.com/@handle, der Titel in
   suno://suno.com/song/<id>. Der Anzeigename ist das fette Segment MIT
   Aktion, der Titel das fette Segment OHNE. Der Satz dazwischen ist in
   der Sprache des Kontos ("Mir hat dein Lied gefallen") - an ihm haengt
   nichts; nur der Kommentar-Anfang hinter dem Doppelpunkt wird gebraucht,
   damit /api/kommentare ein Kommentar-Herz seinem Kommentar zuordnen kann
   (wie content_message bei v2). Nennt der Satz "+ N andere", zaehlen
   die mit: v3 nennt bis zu drei Personen, bei mehr steht die Zahl im
   fetten Segment ("Black Frequency + 7 andere", 09.09.2026). */
function benachrichtigungNormieren(n, gesehen) {
  const istV3 = Array.isArray(n.text) || Array.isArray(n.avatars);
  if (!istV3) {
    const von = (n.user_profiles || []).map(p => p.handle).filter(Boolean);
    /* content_ancillary_id: bei comment_like, comment_reply, clip_comment die
       ID des Kommentars (Mitschnitt iPhone 09.09.2026) - damit ordnet
       /api/kommentare ein Kommentar-Herz seinem Kommentar sicher zu, statt
       ueber die ersten 18 Zeichen des Textes. */
    return { art: n.notification_type || 'unbekannt', gesehen, sunoId: n.id, am: n.updated_at,
             song: n.content_id || null, songTitel: n.content_title || '', von,
             namen: (n.user_profiles || []).map(p => p.display_name).filter(Boolean),
             anzahl: n.total_users || von.length || 1, text: n.content_message || '', gelesen: !!n.is_read,
             kommentarId: n.content_ancillary_id || undefined };
  }
  const handleAus = a => { const m = a && typeof a.url === 'string' && a.url.match(/suno:\/\/suno\.com\/@([^/?#]+)/); return m ? m[1] : null; };
  const von = [], namen = [];
  for (const t of n.text || []) { const h = handleAus(t.action); if (h && !von.includes(h)) { von.push(h); namen.push(t.text || h); } }
  for (const a of n.avatars || []) { const h = handleAus(a.action); if (h && !von.includes(h)) { von.push(h); namen.push(h); } }
  const segmente = n.text || [];
  const titel = segmente.filter(t => t.bold && !t.action).map(t => t.text).pop() || '';
  const rest  = segmente.filter(t => !t.bold).map(t => t.text || '').join('');
  /* v3 kuerzt grosse Buendel wie v2: drei Avatare, und im fetten
     Segment "Black Frequency + 7 andere" (gemessen 09.09.2026, 8er-Buendel
     von "Glut und Eis"). Die Zahl steckt im FETTEN Segment, deshalb ueber
     alle Segmente suchen; Woerter je Kontosprache. */
  const satz = segmente.map(t => t.text || '').join('');
  const weitere = satz.match(/\+?\s*(\d+)\s+(andere|anderen|weitere|others|other|autres|otros|altri|outros)/i);
  const dp = rest.indexOf(':');
  const zielUrl = n.action && typeof n.action.url === 'string' ? n.action.url : '';
  const songM = zielUrl.match(/suno:\/\/suno\.com\/song\/([0-9a-f-]{36})/);
  const kommM = zielUrl.match(/[?&]comment_id=([0-9a-f-]{36})/);       /* v3: Kommentar-ID in der Ziel-URL */
  /* Die Zahl: v3 nennt im Text EINE Person "+ 7 andere" (= 8), zeigt aber
     drei Avatare - die drei stecken in den acht. Also: genannte Personen
     im Text plus "andere", mindestens aber so viele, wie Handles da sind.
     Falsch war von.length + 7 = 10 (Lauf 09.09.2026 01:18, 14 Zeilen
     nachgetragen und danach berichtigt). */
  const genannt = segmente.filter(t => t.bold && t.action).length;
  const zeile = { art: n.notification_type || 'unbekannt', gesehen, sunoId: n.id, am: n.updated_at,
                  song: songM ? songM[1] : null, songTitel: titel, von, namen,
                  anzahl: Math.max(von.length, genannt + (weitere ? +weitere[1] : 0)),
                  text: dp >= 0 ? rest.slice(dp + 1).trim() : '', gelesen: !!n.is_read, quelle: 'v3',
                  kommentarId: kommM ? kommM[1] : undefined };
  if (!songM && zielUrl) zeile.ziel = zielUrl.replace(/\?.*$/, '');
  return zeile;
}
function reaktionenAnhaengen(liste, gesehen) {
  const bekannt = new Map();
  for (const e of reaktionenLesen(true)) if (e.sunoId) bekannt.set(e.sunoId, e);
  let neu = 0, nachgetragen = 0;
  const strom = fs.createWriteStream(REAKTIONEN, { flags: 'a' });
  const menge = v => [...v].sort().join(',');
  for (const n of liste) {
    if (!n || !n.id) continue;
    const zeile = benachrichtigungNormieren(n, gesehen);
    const alt   = bekannt.get(n.id);
    /* Gewachsen: mehr Personen, juengere Zeit oder andere Namen. Die
       Reihenfolge der Namen zaehlt nicht - sonst schriebe jeder Lauf,
       in dem Suno sie anders sortiert, eine Zeile. */
    const gewachsen = alt && (zeile.anzahl > (alt.anzahl || 0) || (zeile.am || '') > (alt.am || '')
                              || menge(zeile.von) !== menge(alt.von || []));
    if (alt && !gewachsen) continue;
    if (alt) { zeile.nachtrag = true; zeile.vorher = alt.anzahl || 0; nachgetragen++; } else neu++;
    bekannt.set(n.id, zeile);
    strom.write(JSON.stringify(zeile) + '\n');
  }
  strom.end();
  return { neu, nachgetragen };
}

/* Die Abschnitte fuer das Fenster. Solange nie ein Lauf gestartet
   wurde, alle Schritte des Katalogs als 'wartet' - das Fenster zeigt
   dann, was der Morgen tun WUERDE. Laeuft oder lief etwas, der Stand
   dieses Laufs. Wartende Schritte tragen die Schaetzung aus der
   Lernkurve; fertige ihre gemessene Dauer. */
function morgenAbschnitte() {
  const d = dauernLesen();
  if (!morgen.schritte.length) return MORGEN_SCHRITTE.map(s => {
    const a = morgenAbschnitt(s); a.geschaetztMs = dauerSchaetzen(d, s); return a; });
  return morgen.schritte;
}
function unverarbeitetZaehlen() {
  const ordner = path.join(WURZEL, 'library', 'roh');
  let katalogStand = 0;
  try { katalogStand = fs.statSync(K.KATALOG).mtimeMs; } catch (e) {}
  let dateien = [];
  try { dateien = fs.readdirSync(ordner).filter(f => /\.json$/.test(f) && !f.startsWith('._')); } catch (e) {}
  /* DER NACHZUEGLER IST AELTER ALS DER KATALOG UND TROTZDEM UNGELESEN
     (16.09.2026). Die Messlatte unten ist die mtime des Katalogs - und
     der wird am ENDE des Laufs geschrieben. Eine Ernte, die WAEHREND
     des Laufs ankam (das Lesezeichen laeuft nebenher, allein das Packen
     dauert ~17 s), ist damit per Konstruktion aelter als er und fiel
     durch: /api/morgen/unverarbeitet meldete 0, das Lesezeichen sagte
     nichts, und die einzige Erwaehnung war die Protokollzeile
     desjenigen Laufs, der sie liegen liess.
     bin/aufbereiten.js schreibt deshalb am Ende auf, was er
     zurueckliess; diese Namen zaehlen mit, auch wenn sie aelter sind.
     Nur die Nachzuegler - "ungelesen, weil zu spaet". Die aelteren
     feed- und profilinfo-Ernten ("ungelesen, weil zu alt") bleiben
     unsichtbar, wie bisher. Namen, deren Datei nicht mehr im Ordner
     liegt, zaehlen von selbst nicht mehr. */
  let nachzuegler = new Set();
  try {
    const n = JSON.parse(fs.readFileSync(path.join(WURZEL, 'library', 'nachzuegler.json'), 'utf8'));
    if (n && Array.isArray(n.dateien)) nachzuegler = new Set(n.dateien);
  } catch (e) {}
  const arten = {}, stempel = new Set();
  let juengste = null, aelteste = null;
  for (const f of dateien) {
    const m = fs.statSync(path.join(ordner, f)).mtimeMs;
    if (m <= katalogStand && !nachzuegler.has(f)) continue;
    const art = (f.match(/^([a-z]+)-/) || [,'sonst'])[1];
    arten[art] = (arten[art] || 0) + 1;
    /* Ein Datensatz = profil + privat + timing mit demselben Stempel
       (Caspar_D, 08.09.2026: "Zwei Datensaetze warteten" - nicht sechs
       Dateien). */
    stempel.add(f.replace(/^[a-z]+-/, '').replace(/\.json$/, ''));
    if (!juengste || m > juengste) juengste = m;
    if (!aelteste || m < aelteste) aelteste = m;
  }
  return { katalogStand, arten, anzahl: Object.values(arten).reduce((a,b)=>a+b,0),
           datensaetze: stempel.size, aelteste, juengste };
}
/* WAS AN WORT-ZEITMARKEN SCHON DALIEGT - laut den noch unverarbeiteten
   Rohdateien, je Fassung eine Menge von Ids. Gemeinsame Grundlage von
   v2-fehlt und v3-fehlt, damit beide dieselben Dateien, dieselben
   Schluessel und dieselbe Messlatte benutzen.

   DIE MESSLATTE (Caspar_D, 16.09.2026: "gut, ich gebe das okay"):
   VORHANDEN heisst nicht "Suno hat geantwortet", sondern "daraus werden
   Woerter". Suno rechnet die Ausrichtung erst auf Anfrage: der erste
   Abruf antwortet {state:'running'}, manchmal mit einem LEEREN
   alignment, und HTTP 202 ("Aligned lyrics are still processing")
   traegt gar keinen Inhalt. Bis zum 16.09.2026 zaehlte v3-fehlt jedes
   vorhandene alignment-Feld als erledigt, auch das leere: K.v3ZuWorten
   gab daraus [], worteV3 wurde nie gesetzt, die Rohdatei war nach dem
   Uebernehmen weg - und dieselben Titel wurden jede Nacht neu geholt
   (die zwei Fassungen von "Herr von Ribbeck", Wochen lang).
   Gefragt wird deshalb genau das, was aufbereiten.js beim Uebernehmen
   fragt - K.v3ZuWorten fuer v3, aligned_words fuer v2. Ergibt es keine
   Woerter, bleibt der Titel auf der Fehlt-Liste.

   Gelesen wird nur der aktive Ordner: was dort liegt, wird beim
   naechsten Uebernehmen Katalog. Schluessel mit __ sind Beipack der
   Ernte (__zeitprobe, __holstand), keine Song-Ids. */
function rohZeitmarken() {
  const hat = { v2: new Set(), v3: new Set() };
  const ordner = path.join(WURZEL, 'library', 'roh');
  let dateien = [];
  try { dateien = fs.readdirSync(ordner)
                    .filter(f => /^timing-.*\.json$/.test(f) && !f.startsWith('._')); } catch (e) {}
  const ergibtV3 = (d) => { const w = d && !d.fehler ? K.v3ZuWorten(d) : null; return !!(w && w.length); };
  const ergibtV2 = (d) => {
    if (!d || d.fehler) return false;
    const r = Array.isArray(d) ? d : d.aligned_words;
    return !!(Array.isArray(r) && r.length);
  };
  for (const f of dateien) {
    let j; try { j = JSON.parse(fs.readFileSync(path.join(ordner, f), 'utf8')); } catch (e) { continue; }
    /* Zwei Ablageorte in derselben Dateiart, und aufbereiten.js nimmt
       beide: die Zeitproben des Lesezeichens unter __zeitprobe und die
       Felder am Song-Eintrag selbst - dort heisst die fertige v2-Spur
       'worte' (aufbereiten.js: worteQuelle = 'suno'). */
    const songs = j.songs || j.timing || {};
    const probe = (j.songs && j.songs.__zeitprobe) || (j.timing && j.timing.__zeitprobe) || {};
    for (const [id, o] of Object.entries(probe)) {
      if (id.startsWith('__') || !o || typeof o !== 'object') continue;
      if (ergibtV3(o.v3)) hat.v3.add(id);
      if (ergibtV2(o.v2)) hat.v2.add(id);
    }
    for (const [id, t] of Object.entries(songs)) {
      if (id.startsWith('__') || !t || typeof t !== 'object') continue;
      if (ergibtV3(t.v3)) hat.v3.add(id);
      if (Array.isArray(t.worte) && t.worte.length) hat.v2.add(id);
    }
  }
  return hat;
}
function morgenStand(spr) {
  const jetzt = morgen.schritt >= 0 ? ((morgen.folge||[])[morgen.schritt]||null) : null;
  return {
    laeuft:  morgen.laeuft,
    schritt: morgen.schritt,
    name:    jetzt ? morgenUebersetzt(jetzt, spr).name : null,
    von:     (morgen.folge||[]).length,
    seit:    morgen.seit,
    fehler:  morgen.fehler,
    quelle:  morgen.quelle || null,
    art:     morgen.art,
    datensaetze: morgen.datensaetze,
    fortschritt: fortschritt(),
    schritte: morgenAbschnitte().map(a => morgenUebersetzt(a, spr)),
    /* Beim Sammeln die ganze Ausgabe - sie IST der Vergleich, den der
       Knopf zeigen soll. Beim langen Lauf nur der Schwanz. */
    zeilen:  morgen.laeuft || morgen.folge === undefined
               ? morgen.zeilen.slice(-14) : morgen.zeilen.slice(-60),
  };
}

/* 'alle' ist der ganze Katalog, 'schritte' das, was davon laeuft:
   Abgewaehlte Schritte stehen im Fenster als 'abgewaehlt', damit alle
   Abschnitte sichtbar bleiben und niemand raetselt, wo Whisper hin ist. */
function morgenLosschicken(schritte, art, alle) {
  morgen.laeuft = true; morgen.schritt = -1; morgen.seit = Date.now();
  morgen.zeilen = []; morgen.fehler = null; morgen.folge = schritte; morgen.einheiten = [];
  morgen.art = art || 'lauf'; morgen.datensaetze = null;
  const d = dauernLesen();
  const laufend = new Set(schritte);
  morgen.schritte = (alle || schritte).map(s => {
    const a = morgenAbschnitt(s, laufend.has(s) ? 'wartet' : 'abgewaehlt');
    a.geschaetztMs = dauerSchaetzen(d, s, s.einheiten ? s.einheiten() : undefined);
    return a;
  });
  const abschnittVon = (s) => morgen.schritte.find(a => a.id === s.id);

  const weiter = (i) => {
    if (i >= schritte.length) {
      morgen.laeuft = false; morgen.schritt = -1;
      morgen.zeilen.push('— durch —');
      return;
    }
    morgen.schritt = i;
    morgen.schrittSeit = Date.now();
    const s = schritte[i];
    const ab = abschnittVon(s);
    morgen.einheiten = morgen.einheiten || [];
    morgen.einheiten[i] = s.einheiten ? s.einheiten() : undefined;
    ab.status = 'laeuft'; ab.seit = morgen.schrittSeit;
    ab.geschaetztMs = dauerSchaetzen(d, s, morgen.einheiten[i]);
    /* Ein Schritt ist fertig oder uebersprungen: Zustand, Dauer, Kurz-
       ergebnis in den Abschnitt; die Zeile danach ins alte Protokoll. */
    const abschliessen = (status, code, kurz) => {
      ab.status = status; ab.code = code;
      ab.dauerMs = Date.now() - morgen.schrittSeit;
      if (kurz) ab.kurz = kurz;
    };
    morgen.zeilen.push(`▸ ${s.name}`);
    /* Laeuft dasselbe Werkzeug schon von Hand (z. B. whisper.js --alle
       im Terminal), kein zweites daneben starten - der Mac hat nur
       einen Prozessor, und zwei Whisper schreiben dieselben Dateien. */
    if (s.befehl[0] === 'bin/whisper.js') {
      try {
        const ps = require('node:child_process').execSync('pgrep -f "[b]in/whisper.js"', { encoding: 'utf8' }).trim();
        if (ps) {
          const h = 'Whisper läuft bereits (von Hand gestartet) — übersprungen, der nächste Morgen holt es nach.';
          morgen.zeilen.push('  ' + h); ab.zeilen.push(h);
          abschliessen('fertig', null, h);
          return weiter(i + 1);
        }
      } catch (e) { /* pgrep ohne Treffer = Exit 1 = frei */ }
    }
    /* Dasselbe fuer die Nachbarschaft, nur billiger zu pruefen: Wer den
       Knopf im Panel gedrueckt hat, laeuft als abgekoppeltes Kind und
       steht in global.communityLauf. Zwei Laeufe nebeneinander wuerden
       denselben fremden Server gleichzeitig fragen - genau das, was die
       Regel "eine Anfrage zur Zeit" verbietet. */
    if (s.befehl[0].startsWith('bin/community-') && global.communityLauf) {
      const h = 'Die Nachbarschaft wird gerade aus dem Panel geholt — übersprungen.';
      morgen.zeilen.push('  ' + h); ab.zeilen.push(h);
      abschliessen('fertig', null, h);
      return weiter(i + 1);
    }
    /* caffeinate gibt es nur auf dem Mac; auf Linux laeuft der Schritt
       direkt (Tarjas Maschine, 21.08.2026). */
    const kind = s.kaffee && process.platform === 'darwin'
      ? require('node:child_process').spawn('caffeinate', ['-i', process.execPath, ...s.befehl], { cwd: WURZEL, env: Object.assign({}, process.env, { KLANGTRESOR_PORT: String(PORT) }) })
      : require('node:child_process').spawn(process.execPath, s.befehl, { cwd: WURZEL, env: Object.assign({}, process.env, { KLANGTRESOR_PORT: String(PORT) }) });
    /* Zeilen in den Abschnitt (je Schritt gekappt) UND ins flache
       Protokoll (fuer /api/morgen/stand.zeilen, wie bisher). Das
       Kurzergebnis ist die letzte nichtleere stdout-Zeile - stderr
       nicht, dort stehen Warnungen, nicht das Ergebnis. */
    const sammeln = (istStdout) => (d) => {
      for (const z of String(d).split('\n')) if (z.trim()) {
        morgen.zeilen.push(z.trimEnd());
        ab.zeilen.push(z.trimEnd());
        if (istStdout) ab.kurz = z.trim();
      }
      if (morgen.zeilen.length > 400) morgen.zeilen = morgen.zeilen.slice(-200);
      if (ab.zeilen.length > 400) ab.zeilen = ab.zeilen.slice(-400);
    };
    kind.stdout.on('data', sammeln(true));
    kind.stderr.on('data', sammeln(false));
    kind.on('close', (c) => {
      /* Ein Schritt, der an seiner Obergrenze abbrach, hat nicht alle Einheiten gerechnet - seine
         Dauer je Einheit waere zu klein und wird nicht gelernt. */
      { const ms = Date.now() - morgen.schrittSeit;
        if (!(s.obergrenzeMs && ms >= (s.obergrenzeMs - 10 * 60000) * 0.95)) dauerMerken(s.id, ms, morgen.einheiten[i]); }
      if (c !== 0) {
        abschliessen('fehler', c, ab.kurz || `Abbruch mit Code ${c}`);
        /* Pflicht bricht den Lauf ab wie bisher; alles andere wird rot
           und der Morgen geht weiter (Caspar_D, 08.09.2026). */
        if (s.pflicht) {
          morgen.fehler = `${s.name} brach ab (${c})`;
          morgen.laeuft = false; morgen.schritt = -1;
          return;
        }
        return weiter(i + 1);
      }
      abschliessen('fertig', 0, s.id === 'gesundheit' ? gesundheitKurz() || ab.kurz : ab.kurz);
      weiter(i + 1);
    });
  };
  weiter(0);
}

/* Das Kurzergebnis des Verbindungsschritts: die Liste je Adresse mit
   Haken oder Kreuz, wie das kurzergebnis_muster in MORGENSCHRITTE.json
   sie beschreibt. bin/gesundheit.js gibt seine Zeilen mit den
   technischen Namen aus (Profil-API, Bild-CDN); hier kommen die Worte
   des Fensters aus library/gesundheit.json, das der Schritt gerade
   geschrieben hat. Audio ist Beobachtung, kein Befund (gesperrt seit
   dem 03.09.2026). null, wenn die Datei fehlt - dann bleibt die letzte
   stdout-Zeile. */
function gesundheitKurz() {
  let g;
  try { g = JSON.parse(fs.readFileSync(path.join(WURZEL, 'library', 'gesundheit.json'), 'utf8')); } catch (e) { return null; }
  const b = g && g.befunde; if (!b) return null;
  const WORTE = {
    'Suno-Seite (Ernte)':        'Suno-Seite',
    'Profil-API (Nachbarschaft)': 'dein Autorenprofil',
    'Kommentar-API (Reaktionen)': 'Kommentare zu einem Titel',
    'Bild-CDN (Medien)':         'Speicher für Titelbilder',
    'Video-CDN (Medien)':        'Speicher für Bewegtbilder',
  };
  const klartext = (c) => c === 200 ? 'antwortet' : c === 206 ? 'antwortet' : c === 403 ? 'gesperrt (403)'
    : c === 404 ? 'nicht gefunden (404)' : c === 429 ? 'Suno bremst (429)' : c === 0 || c === undefined ? 'keine Antwort'
    : `antwortet mit ${c}`;
  const zeilen = []; let gut = 0, gesamt = 0;
  for (const [k, wort] of Object.entries(WORTE)) {
    if (b[k] === undefined) continue;
    gesamt++;
    const ok = b[k] === 200 || b[k] === 206;
    if (ok) gut++;
    zeilen.push(ok ? `✓ ${wort}` : `✗ ${wort} — ${klartext(b[k])}`);
  }
  /* Die Audio-Adresse ist seit 03.09.2026 gesperrt (403) - das ist
     bekannt und steht in docs/BACKLOG.md; jeden Morgen daran zu erinnern
     hilft niemandem (Caspar_D, 08.09.2026: "das muss nicht mehr explizit
     erwaehnt werden"). Gemeldet wird nur die Nachricht: wenn sie wieder
     antwortet. */
  if (b['Audio-CDN (außer Betrieb)'] !== undefined) {
    const c = b['Audio-CDN (außer Betrieb)'];
    if (c === 200 || c === 206) zeilen.push('✓ Audio-Adresse — antwortet wieder');
  }
  if (!zeilen.length) return null;
  zeilen.push(`${gut} von ${gesamt} Adressen antworten wie erwartet`);
  return zeilen.join('\n');
}


function morgenKopf(req, res) {
  const h = req.headers.origin;
  if (h !== MORGEN_HERKUNFT) return false;
  res.setHeader('Access-Control-Allow-Origin', MORGEN_HERKUNFT);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Vary', 'Origin');
  return true;
}

/* ------------------------------------------------------------
   DAS VOLLZEITVIDEO - der ganze Titel am Stueck
   ------------------------------------------------------------
   Caspar_D, 16.09.2026: "Okay, gib das Vollzeitvideo so einfach wie moeglich aus, aber nicht so,
   dass man sich damit blamiert."

   Der Zehnsekundenweg (/api/effektclip-bauen) nimmt den ganzen H.264-Strom in EINEM Stueck
   entgegen und haelt ihn dabei im Speicher - bei 256 MB ist Schluss. Ein ganzer Titel sind fuenf
   Minuten statt zehn Sekunden; so geht es nicht. Darum ein LAUF aus fuenf Wegen:

     POST /api/vollvideo/start          meldet ihn an, legt .ausgabe/<lauf>/ an
     POST /api/vollvideo/teil?nr=n      haengt alle ~600 Bilder ein Stueck an roh.h264
     POST /api/vollvideo/fertig         baut daraus die MP4, mit Ton, und loescht den Rohstrom
     GET  /api/vollvideo/holen          gibt sie als Anhang heraus
     POST /api/vollvideo/abbrechen      raeumt den Lauf weg

   Gemalt und kodiert wird weiterhin im Browser, Bild fuer Bild mit selbst gesetzten Zeitstempeln
   (WebCodecs) - der Server legt nur den Behaelter drumherum, mit `-c:v copy`. Kein zweites
   Kodieren, kein Qualitaetsverlust. Abgefilmt (MediaRecorder) wird hier NICHT: das haengt an der
   Uhr, und fuenf Minuten Video duerfen laenger brauchen als fuenf Minuten.

   Erste Stufe heisst: keine Warteschlange, kein Abschnittswissen, kein Karaoke. Ein Lauf je Titel
   zur Zeit, und was fertig ist, liegt einen Tag bereit.

   .ausgabe/ liegt NEBEN library/. Ein Vollzeitvideo ist jederzeit neu zu malen und gehoert damit
   nicht ins Archiv (Caspar_D, 11.09.2026) - und schon gar nicht in git (.gitignore).
------------------------------------------------------------ */
const AUSGABE = path.join(WURZEL, '.ausgabe');
const VOLLGRENZE = 2 * 1024 * 1024 * 1024;   /* 2 GB je Lauf - darueber ist etwas schiefgegangen, nicht gross */
const VOLLVIDEOS = new Map();   /* lauf -> Stand; nur im Speicher. Ein Neustart vergisst die laufenden, ihre Ordner raeumt der naechste Start weg. */
/* Die Laufkennung ist ein Dateiname, und sie kommt aus dem Netz. Sie gilt erst, wenn sie
   ausschliesslich aus Hex besteht - damit sind "..", "/" und alles andere schon erledigt. */
const vollKennung = (s) => /^[0-9a-f]{8,32}$/.test(String(s || '')) ? String(s) : null;
const vollOrdner = (lauf) => { const k = vollKennung(lauf), z = k && sicherer(AUSGABE, k); return z && z !== path.resolve(AUSGABE) ? z : null; };
/* Der Name des Downloads - dieselbe Regel wie im Studio (ausliefern() in web/index.html): nur
   Buchstaben, Ziffern, Leerzeichen, Unter- und Bindestrich, hoechstens 60 Zeichen. */
function vollDateiname(id) {
  const k = katalogHolen(), s = k && k.songs && k.songs[id];
  return (((s && s.titel) || 'Video').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 60) || 'Video') + ' — Vollzeitvideo.mp4';
}
/* Alte Laeufe wegraeumen: was fertig ist, liegt einen Tag bereit, dann ist es weg - gerechnet ab
   der letzten Aenderung des Ordners. Was gerade laeuft, wird nicht angefasst, und was nicht wie
   eine Laufkennung heisst, gehoert uns nicht: .ausgabe/ wird nicht blind leergeraeumt. */
function vollAufraeumen() {
  let namen = []; try { namen = fs.readdirSync(AUSGABE); } catch (e) { return; }
  for (const n of namen) {
    if (!vollKennung(n)) continue;
    const l = VOLLVIDEOS.get(n); if (l && !l.fertig) continue;
    const o = vollOrdner(n); if (!o) continue;
    try {
      if (Date.now() - fs.statSync(o).mtimeMs <= 24 * 3600 * 1000) continue;
      fs.rmSync(o, { recursive: true, force: true }); VOLLVIDEOS.delete(n);
    } catch (e) {}
  }
}

/* Laeuft der Server in einem Container (Docker, Podman)? Dann sieht er
   weder ~/Downloads noch ~/Musik des Rechners, und kein Fenster kann
   aufgehen - die Seite sagt das, statt es zu behaupten. */
const IM_CONTAINER = process.env.KLANGTRESOR_CONTAINER === '1'
  || fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv');

/* Wo der Ordnerbrowser in der Seite anfaengt: Laufwerke unter Windows,
   sonst die Orte, an denen Platten eingehaengt werden. */
function ordnerWurzeln() {
  return process.platform === 'win32'
    ? 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(b => b + ':\\').filter(w => fs.existsSync(w))
    : ['/Volumes', '/media/' + (process.env.USER || ''), '/media', '/mnt', '/run/media/' + (process.env.USER || '')]
        .filter(w => fs.existsSync(w));
}
/* Wie viele Eintraege der Ordnerbrowser zeigen wuerde - ohne df und mount,
   nur zum Entscheiden, ob es ihn ueberhaupt anzubieten lohnt. Im Container
   sind /media und /mnt leer: dann 0. */
function ordnerLaufwerkeZahl() {
  if (process.platform === 'win32') return ordnerWurzeln().length;
  let n = 0;
  for (const w of ordnerWurzeln()) {
    try { n += fs.readdirSync(w, { withFileTypes: true })
      .filter(e => (e.isDirectory() || e.isSymbolicLink()) && !e.name.startsWith('.')).length; } catch (e) {}
  }
  return n;
}

/* Nur die eigene Seite. Ein Origin-Kopf, der nicht zu diesem Server passt,
   wird abgewiesen; ohne Kopf geht es durch wie bei den uebrigen Wegen der
   Seite. Zusammen mit Content-Type application/octet-stream muss eine
   fremde Seite erst den Preflight bestehen, und den weist OPTIONS ab. */
function eigeneSeite(req) {
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === req.headers.host; } catch (e) { return false; }
}

/* BILDER VORBEREITEN, WENN EIN SCHAUM GEOEFFNET WIRD (Caspar_D, 07.10.2026). Gesichter und Avatare
   entstehen sonst nur im Morgenlauf; wer vorher einen Schaum oeffnete, bekam Cover ohne Gesichtsrueckung
   und Avatare vom CDN - still mindere Qualitaet. Jetzt: „es wird gar nichts gerechnet, wenn die Modelle
   fehlen, sonst würden wir mindere Qualität liefern", „auch das Modelle holen muß der Nutzer nicht
   wissen", „man könnte die map auch schon rechnen, aber eben noch keine grafiken einsetzen" - die Seite
   legt den Schaum, der Server holt derweil hier nach, was fehlt (bin/avatare.js, dann bin/gesichter.js).
   Die Modelle holt seit 28.10.2026 nur die Einrichtung oder der Tab „System"; fehlen sie, endet gesichter.js rot. Die Seite zeigt „Bilder werden vorbereitet" und zeichnet erst danach.
   Nie doppelt: laeuft der Morgenschritt „Medien laden" gerade, oder haelt ein anderer Lauf die Sperre
   (library/gesichter.lauf, library/avatare.lauf), wird nur gewartet. Der Morgenlauf arbeitet weiter vor -
   dies ist das Netz darunter. */
/* letzte: das Ende des letzten Laufs JE ART ({ fertigAm, fehler }) - fertigAm allein galt fuer alle Arten, und ein fertiger
   Cover-Lauf liess die Seite glauben, das Zeichenmodell sei schon vergeblich versucht worden (Fallensuche 1.0.61). */
const bilderLauf = { laeuft: false, art: null, danach: null, schritt: null, n: 0, von: 0, seit: null, fertigAm: null, fehler: null, letzte: {} };
function bilderStand() { return Object.assign({}, bilderLauf, { letzte: Object.assign({}, bilderLauf.letzte) }); }
/* maxAlter: eine Sperre, deren Datei so lange nicht beruehrt wurde, gilt als verwaist (feder.js frischt sie je Bild auf) - eine
   wiederverwendete PID nach einem harten Abbruch hielt sonst jeden Bilderlauf auf */
function sperreLebt(datei, maxAlter = 0) {
  try { const pid = Number(fs.readFileSync(datei, 'utf8')); if (!pid) return false;
    if (maxAlter && Date.now() - fs.statSync(datei).mtimeMs > maxAlter) return false;
    process.kill(pid, 0); return true; } catch (e) { return false; }
}
/* art 'titel': nur die Cover (Klangschaum, Plakat der Werke); 'person': Avatare holen und nur sie durchsuchen;
   'feder' (08.10.2026): die Federzeichnungen fuers Plakat „Skizzenbuch" - erst die Schriftkaesten der Cover
   (bin/gesichter.js), denn bin/feder.js spart die Schrift danach aus, dann die Zeichnungen selbst. Dasselbe
   Muster wie beim Klangschaum (Caspar_D, 08.10.2026: „siehe dir dazu den teil zum klangschaum an, da werden
   auch zwei modelle gebraucht"): beide Skripte holen ihr Modell still nach; fehlt es danach noch (kein Netz),
   wird nichts gezeichnet und fehler heisst 'modelle'.
   'bildnis' (08.10.2026): einzelne Avatare als Federzeichnung fuers Skizzenbuch (bin/feder.js --avatare, siehe dort) -
   ohne Gesichter-Schritt, denn ein Bildnis spart keine Schrift aus. Welche Avatare, sammelt bildnisWunsch: ein Lauf
   nimmt alle bis dahin gewuenschten mit; was waehrend des Laufs dazukommt, holt ende() im naechsten nach.
   Laeuft schon ein Lauf der anderen Art, kommt dieser danach dran. */
const bildnisWunsch = new Set();
function bilderVorbereiten(art) {
  art = art === 'person' ? 'person' : art === 'feder' ? 'feder' : art === 'bildnis' ? 'bildnis' : 'titel';
  if (art === 'bildnis' && !bildnisWunsch.size) return;
  if (bilderLauf.laeuft) { if (art !== bilderLauf.art) bilderLauf.danach = art; return; }
  Object.assign(bilderLauf, { laeuft: true, art, danach: null, schritt: null, n: 0, von: 0, seit: Date.now(), fertigAm: null, fehler: null });
  /* die Federsperre nur fuer Feder- und Bildnislauf - gesichter.js und avatare.js beruehren die Federdateien nicht */
  const sperren = [path.join(WURZEL, 'library', 'avatare.lauf'), path.join(WURZEL, 'library', 'gesichter.lauf')];
  const federSperre = path.join(WURZEL, 'library', 'feder.lauf');
  const fremd = () => (morgen.laeuft && morgen.folge && morgen.folge[morgen.schritt] && ['medien-holen', 'bildmerkmale'].includes(morgen.folge[morgen.schritt].id))
    || sperren.some(d => sperreLebt(d)) || ((art === 'feder' || art === 'bildnis') && sperreLebt(federSperre, 15 * 60000));
  const ende = () => {
    let st = null; try { st = require('../bin/gesichter.js').stand(); } catch (e) {}
    /* feder: ohne das Zeichenmodell gibt es keine Zeichnung - die Seite zeigt dann den Hinweis, kein halbes Plakat */
    let fst = null; if (art === 'feder') try { fst = require('../bin/feder.js').stand(katalogHolen()); } catch (e) {}
    else if (art === 'bildnis') try { fst = require('../bin/feder.js').bildnisStand(); } catch (e) {}
    /* beim Feder- und Bildnislauf zählt nur das Zeichenmodell - ohne die Gesichter-Modelle zeichnet feder.js trotzdem (nur ohne Schriftaussparung) */
    bilderLauf.fehler = ((art === 'feder' || art === 'bildnis') ? (fst && !fst.modell) : (st && !st.modelle)) ? 'modelle' : null;    /* kein Netz beim ersten Mal: der naechste Morgenlauf holt sie */
    /* waehrend des Laufs gewuenschte Bildnisse kommen danach dran - auch wenn danach schon eine andere Art wartet (die ruft beim
       eigenen Ende wieder hier vorbei); danach traegt nur eine Art */
    const danach = bilderLauf.danach || (bildnisWunsch.size ? 'bildnis' : null);
    Object.assign(bilderLauf, { laeuft: false, danach: null, schritt: null, fertigAm: Date.now() });
    bilderLauf.letzte[art] = { fertigAm: bilderLauf.fertigAm, fehler: bilderLauf.fehler };
    if (danach) bilderVorbereiten(danach);
  };
  const warten = (dann) => { const uhr = setInterval(() => { if (!fremd()) { clearInterval(uhr); dann(); } }, 2000); };
  /* die Wunschliste wird erst beim Start des Schritts genommen (nach dem Warten), damit ein Lauf alles mitnimmt, was bis dahin kam */
  const bildnisBefehl = () => { const liste = [...bildnisWunsch]; bildnisWunsch.clear(); return ['bin/feder.js', '--avatare', liste.join(',')]; };
  const schritte = art === 'person' ? [['avatare', ['bin/avatare.js']], ['gesichter', ['bin/gesichter.js', '--nur-avatare']]]
                 : art === 'feder'  ? [['gesichter', ['bin/gesichter.js', '--ohne-avatare']], ['feder', ['bin/feder.js']]]
                 : art === 'bildnis' ? [['bildnis', bildnisBefehl]]
                                    : [['gesichter', ['bin/gesichter.js', '--ohne-avatare']]];
  const weiter = (i) => {
    if (i >= schritte.length) return ende();
    if (fremd()) { bilderLauf.schritt = 'wartet'; return warten(() => weiter(i)); }
    const [name, b] = schritte[i], befehl = typeof b === 'function' ? b() : b;
    Object.assign(bilderLauf, { schritt: name, n: 0, von: 0 });
    let kind;
    try {
      kind = require('node:child_process').spawn(process.execPath, befehl, { cwd: WURZEL,
        env: Object.assign({}, process.env, { KLANGTRESOR_PORT: String(PORT), KT_MELDEN: '1' }) });
    } catch (e) { return weiter(i + 1); }
    /* Die Zahlen kommen als @@KT-Zeilen (bin/melden.js); der Rest der Ausgabe interessiert hier nicht. */
    let rest = '';
    kind.stdout.on('data', (d) => {
      rest += String(d); const zeilen = rest.split('\n'); rest = zeilen.pop();
      for (const z of zeilen) if (z.startsWith('@@KT ')) {
        /* nur Bilder zaehlen (nEinheit 'Datei' waren bis 28.10.2026 still nachgeholte Modelle - die holt hier niemand mehr) */
        try { const m = JSON.parse(z.slice(5)); if (m.lauf && m.lauf.von && m.lauf.nEinheit !== 'Datei') { bilderLauf.n = m.lauf.n || 0; bilderLauf.von = m.lauf.von; } } catch (e) {}
      }
    });
    kind.stderr.on('data', () => {});
    kind.on('error', () => weiter(i + 1));
    kind.on('close', () => weiter(i + 1));
  };
  weiter(0);
}

/* Ton, der bei Suno nicht zu bekommen war (Tarja, 07.10.2026: Remixe
   fremder Titel bleiben auf "processing", 25 Stueck pollten jeden Morgen
   eine Viertelstunde). Gemerkt je Titel und Format - aber nicht fuer
   immer: Suno kann eine Datei spaeter doch herausgeben, und ein
   Zeitueberlauf ist kein Urteil ueber den Titel. Der naechste Versuch
   kommt nach 1, 2, 4, 8, 16 Tagen, danach alle 30. Das rechnet die
   Software; kein Regler, kein Handgriff in library/. Ein angenommener
   Ton loescht seinen Eintrag. */
const TON_AUSFALL = path.join(LIB, 'ton-ausfall.json');
const TON_AUSFALL_TAG = 24 * 3600 * 1000;
function tonAusfallLesen() {
  try {
    const d = JSON.parse(fs.readFileSync(TON_AUSFALL, 'utf8'));
    return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
  } catch (e) { return {}; }
}
function tonAusfallSchreiben(alle) {
  fs.mkdirSync(LIB, { recursive: true });
  fs.writeFileSync(TON_AUSFALL, JSON.stringify(alle, null, 1));
}
/* Wartet dieser Eintrag noch? Ohne lesbares Datum: nein, dann wird
   wieder versucht - lieber einmal zu oft gefragt als nie wieder. */
function tonAusfallBis(eintrag) {
  if (!eintrag || typeof eintrag !== 'object') return 0;
  const am = Date.parse(eintrag.am);
  if (!Number.isFinite(am)) return 0;
  /* Ein Datum in der Zukunft (verstellte Uhr) wuerde ewig warten. */
  if (am > Date.now() + TON_AUSFALL_TAG) return 0;
  const versuche = Math.max(1, Math.floor(Number(eintrag.versuche)) || 1);
  const tage = Math.min(30, 2 ** Math.min(versuche - 1, 5));
  return am + tage * TON_AUSFALL_TAG;
}
function tonAusfallWartet(eintrag, jetzt) { return jetzt < tonAusfallBis(eintrag); }

/* Eine gepruefte Audiodatei an ihren Platz legen. Gemeinsam fuer das
   Lesezeichen (POST /api/ton/<id>/<fmt>) und das Ordnerfenster des
   Browsers (POST /api/ton/datei). Die Kennung im Dateikopf ist vorher
   geprueft; hier wird geschrieben, nachgeprueft und erst dann umbenannt. */
function tonAblegen(id, format, bytes, titel) {
  const ziel = path.join(SONGS, id, 'audio.' + format);
  if (fs.existsSync(ziel)) return { angenommen: false, grund: 'liegt schon da' };
  try {
    fs.mkdirSync(path.dirname(ziel), { recursive: true });
    /* Erst daneben schreiben, dann pruefen, dann umbenennen. Ein
       Abbruch mittendrin hinterlaesst so keine halbe audio.mp3, die
       spaeter als vollstaendig gilt. */
    const teil = ziel + '.teil';
    fs.writeFileSync(teil, bytes);
    const nach = fs.statSync(teil);
    if (nach.size !== bytes.length || signatur.ausDatei(teil) !== id) {
      fs.unlinkSync(teil);
      return { angenommen: false, grund: 'Kopie stimmt nicht' };
    }
    fs.renameSync(teil, ziel);
    /* Bekommen - das Ausfallgedaechtnis vergisst diese Datei. */
    try {
      const alle = tonAusfallLesen();
      if (alle[id] && alle[id][format]) {
        delete alle[id][format];
        if (!Object.keys(alle[id]).length) delete alle[id];
        tonAusfallSchreiben(alle);
      }
    } catch (e) {}
    console.log(`  Ton angenommen: ${titel || id.slice(0, 8)} (${format}, ${(bytes.length / 1048576).toFixed(1)} MB)`);
    return { angenommen: true, bytes: bytes.length };
  } catch (e) {
    return { angenommen: false, grund: String(e.message).slice(0, 120) };
  }
}
const TON_DECKEL = 300 * 1024 * 1024;        /* eine 8-Minuten-WAV wiegt rund 90 MB */

/* KEIN GESAMTZEITLIMIT JE ANFRAGE (07.10.2026). Node >= 18 bricht jede
   Anfrage nach 300 s ab (requestTimeout), egal ob noch Daten fliessen.
   Tarja, 07.10.2026: 1,7 GB Studio-WAV ueber WLAN brauchen laenger - der
   Upload riss kurz vor dem Ende ab. Gegen haengende Verbindungen wacht
   stattdessen im Upload ein Leerlaufwaechter (2 min ohne ein Byte). */
const server = http.createServer({ requestTimeout: 0 }, (req, res) => {
  /* Kaputte Adressen sind eine 400, kein Absturz (07.10.2026): '/%'
     liess decodeURIComponent einen URIError werfen, '//[' den URL-
     Zerleger - beides ungefangen im Handler und damit das Ende des
     ganzen Servers, ausgeloest von einer einzigen Anfrage. */
  let u, p;
  try {
    u = new URL(req.url, 'http://x');
    p = decodeURIComponent(u.pathname);
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Ungültige Adresse');
  }

  const vonSuno = morgenKopf(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(vonSuno ? 204 : 403); return res.end(); }
  /* Eingefroren (Caspar_D, 09.09.2026): das Archiv auf dem Stick ist
     eine Kopie, nichts darf dort holen oder speichern. Eine Sperre fuer
     alle Wege statt einer Ausnahme je Route - so kann keine spaeter
     hinzugekommene Route die Regel vergessen. */
  if (EINGEFROREN && req.method !== 'GET' && req.method !== 'HEAD')
    return jsonAntwort(res, { fehler: 'Archiv eingefroren' }, 405);

  /* ----------------------------------------------------------------
     Der Morgenlauf
     ----------------------------------------------------------------
     Drei Wege, mehr braucht der Knopf nicht:

     POST /api/morgen/roh      die Ernte von suno.com ablegen
     POST /api/morgen/start    die lokalen Schritte anstossen
     GET  /api/morgen/stand    wie weit ist es

     Die lokalen Schritte laufen NACHEINANDER und als eigene Prozesse.
     Nacheinander, weil wiederherstellen.js den Katalog braucht, den
     sammeln.js erst schreibt; als eigene Prozesse, weil ein Absturz
     dann den Server nicht mitnimmt.
  ---------------------------------------------------------------- */
  /* Der Suno-Alias der Sammlung (Caspar_D, 21.08.2026): bisher kam der
     Handle implizit aus der Ernte - jetzt steht er in library/konfig.json
     (eine Datei, exFAT). Leer = noch nicht eingerichtet; dann schlaegt
     der Katalog vor. */
    /* Die Version steht in package.json und NUR dort - eine zweite
     Stelle im HTML wuerde beim naechsten Mal auseinanderlaufen. */
  const paketVersion = () => {
    try { return JSON.parse(fs.readFileSync(path.join(WURZEL, 'package.json'), 'utf8')).version || null; }
    catch (e) { return null; }
  };
  /* Neue PROGRAMM-Version, nicht die Songdaten. Die Seite fragt hier von selbst beim Oeffnen und
     danach alle 12 h (nach einem Fehlschlag nach 2 h), dazu jedes Mal, wenn das Fenster „KlangTresor“
     aufgeht (seit 15.10.2026; den Knopf „Nach neuer Fassung sehen“ gibt es nicht mehr); /api/index fragt nie.
     GitHub selbst fragt standHolen(), eine Antwort haelt es 30 min vor. Antwortet GitHub nicht,
     kommt das mit 200 und github:null - die Seite erkennt den Fehlschlag am Inhalt, nicht am Status.
     Dazu, was das Fenster fuers Einspielen braucht (Caspar_D, 15.10.2026: „den ordner zeigen, damit man
     ihn finden kann“): ordner (der Programmordner, voll ausgeschrieben), plattform (welches der drei
     Skripte aktualisieren-* passt - das System des SERVERS, nicht das des Browsers: eingespielt wird auf
     dem Rechner, auf dem KlangTresor laeuft) und gefragtAm (wann GitHub wirklich gefragt wurde).
     container nimmt auch die Erkennung des Servers (IM_CONTAINER: Podman, KLANGTRESOR_CONTAINER) dazu -
     dieselbe, an der /api/ordner-zeigen ablehnt; sonst stuende eine Pille da, die nie ginge.
     Die ZWEITE Stelle, die nach draussen greift (die erste: /api/profil-pruefen) - darum eingefroren
     gesperrt wie jene: der Stick soll „autonom isoliert laufen koennen" (Caspar_D, 11.09.2026), und
     einspielen koennte er ohnehin nicht (die Skripte aktualisieren-* liegen dort nicht). Bei der
     Uebernahme (15.10.2026) stand hier noch „eingefroren: nachsehen darf man". */
  if (p === '/api/fassung') {
    if (EINGEFROREN) return jsonAntwort(res,
      { fehler: 'Archiv eingefroren - es greift nicht ins Netz', eingefroren: true }, 405);
    const wo = { ordner: WURZEL, plattform: process.platform };
    fassungStand({ mitDocker: false })
      .then(d => jsonAntwort(res, Object.assign(d, wo, { container: !!d.container || IM_CONTAINER })))
      .catch(e => jsonAntwort(res, Object.assign({
        hier: paketVersion(), github: null, neuer: false,
        grund: (e && e.message) || String(e), geprueftAm: new Date().toISOString(),
        gefragtAm: new Date().toISOString(), container: IM_CONTAINER,
      }, wo), 502));
    return;
  }
  /* DEN PROGRAMMORDNER ZEIGEN (Caspar_D, 15.10.2026: „den ordner zeigen, damit man ihn finden kann“).
     Zum Einspielen eines Updates muss man in den Ordner, in dem KlangTresor laeuft, und dort das Skript
     starten - die Pille „Ordner zeigen“ im Fenster „KlangTresor“ oeffnet ihn im Dateifenster des Systems
     (Finder, Explorer, xdg-open). Der Pfad ist fest (WURZEL), die Anfrage traegt keine Eingabe; gestartet
     wird ohne Shell und abgekoppelt, das Dateifenster lebt weiter, wenn der Server neu startet.
     Dieselben Grenzen wie der Ordnerdialog (/api/ordner/dialog): nur vom selben Rechner - ein Fenster auf
     dem Server-Bildschirm nuetzt dem Handy im WLAN nichts, und ein Fremder im Netz soll dort keine Fenster
     aufmachen. Im Container gibt es keinen Bildschirm (409). Eingefroren faengt die allgemeine Sperre
     oben (405 fuer alles ausser GET/HEAD) - auf dem Stick liegen die Skripte aktualisieren-* ohnehin nicht.
     Dazu nur von der eigenen Seite (eigeneSeite, Gegenpruefung 15.10.2026): ein schlichter POST braucht keinen
     Preflight, und vom selben Rechner kommt auch eine fremde Webseite im Browser - die sollte sonst Finder-
     Fenster aufmachen koennen. Ein Browser schickt bei POST immer seinen Origin mit; ohne Kopf (curl) geht es
     durch wie bei den uebrigen Wegen. */
  if (p === '/api/ordner-zeigen') {
    if (req.method !== 'POST') return jsonAntwort(res, { ok: false, grund: 'nur POST' }, 405);
    if (IM_CONTAINER) return jsonAntwort(res, { ok: false,
      grund: 'KlangTresor läuft in einem Container – dort kann sich kein Ordnerfenster öffnen.' }, 409);
    const von = String(req.socket.remoteAddress || '');
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(von))
      return jsonAntwort(res, { ok: false, grund: 'nur auf dem Rechner, auf dem KlangTresor läuft' }, 403);
    if (!eigeneSeite(req)) return jsonAntwort(res, { ok: false, grund: 'Nur von der eigenen Seite.' }, 403);
    const befehl = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
    let fertig = false;
    const antwort = (ok, grund) => { if (fertig) return; fertig = true;
      jsonAntwort(res, ok ? { ok: true } : { ok: false, grund }, ok ? 200 : 500); };
    let kind;
    try { kind = require('node:child_process').spawn(befehl, [WURZEL], { detached: true, stdio: 'ignore', windowsHide: false }); }
    catch (e) { antwort(false, (e && e.message) || String(e)); return; }
    kind.on('error', (e) => antwort(false, befehl + ': ' + ((e && e.message) || e)));
    /* Ob es ging, sagt open/xdg-open mit dem Rueckgabewert, und zwar schnell (sie geben das Oeffnen ans
       Dateifenster ab). explorer.exe meldet auch beim Gelingen 1 - unter Windows zaehlt nur, dass es startet.
       Wer nach zwei Sekunden noch laeuft, hat das Fenster offen. */
    if (process.platform === 'win32') kind.on('spawn', () => antwort(true));
    else {
      kind.on('exit', (code) => antwort(code === 0, befehl + ' endete mit ' + code));
      setTimeout(() => antwort(true), 2000);
    }
    kind.unref();
    return;
  }
  const KONFIG = path.join(WURZEL, 'library', 'konfig.json');
  const konfigLesen = () => { try { return JSON.parse(fs.readFileSync(KONFIG, 'utf8')); } catch (e) { return {}; } };
  /* SCHREIBEN GEHT UEBER EINEN WEG (19.11.2026). Vier Stellen schrieben die
     Datei mit fs.writeFileSync direkt. Fehlte library/, schlugen sie mit
     ENOENT fehl - und wer KlangTresor gerade erst installiert hat, hat
     genau dann noch nichts in library/. Eine Nutzerin konnte deshalb ihren
     Suno-Namen nicht speichern: „Это я" drueckte sie, und /api/konfig gab
     weiter handle:null zurueck. Der Ordner wird jetzt angelegt, wenn er
     fehlt; alles andere (Schreibrecht, volle Platte) meldet der Aufrufer. */
  const konfigSchreiben = (obj) => {
    fs.mkdirSync(path.dirname(KONFIG), { recursive: true });
    fs.writeFileSync(KONFIG, JSON.stringify(obj, null, 1));
  };
  if (p === '/api/konfig' && req.method === 'GET') {
    const k = konfigLesen();
    const kat = katalogHolen();
    const vorschlag = (kat && kat.profil && kat.profil.handle) || null;
    /* Gibt es schon einen Katalog, steht der Nutzer fest - dann wird
       nicht gefragt, sondern still uebernommen (Caspar_D, 21.08.2026:
       „nur beim ersten Mal, wenn noch kein Nutzer angemeldet ist"). */
    if (!k.handle && vorschlag && !EINGEFROREN) {
      konfigSchreiben({ ...k, handle: vorschlag, seit: new Date().toISOString(), herkunft: 'katalog' });
      return jsonAntwort(res, { handle: vorschlag, vorschlag, seit: null });
    }
    return jsonAntwort(res, { handle: k.handle || null, vorschlag, seit: k.seit || null, exportZiel: k.exportZiel || null });
  }
  /* Das Exportziel (Caspar_D, 09.09.2026): der Ordner auf dem Stick, in
     den bin/export.js kopiert. Eigener Weg (POST) neben dem PUT fuer
     den Handle, damit die Handle-Pruefung nicht angefasst wird; alle
     anderen Felder bleiben stehen. Leer = Ziel vergessen. */
  if (p === '/api/konfig' && req.method === 'POST') {
    let roh = ''; req.on('data', c => { roh += c; if (roh.length > 4096) req.destroy(); });
    return req.on('end', () => {
      try {
        const d = JSON.parse(roh);
        if (!('exportZiel' in d)) return jsonAntwort(res, { fehler: 'exportZiel fehlt' }, 400);
        const ziel = String(d.exportZiel || '').trim();
        if (ziel && !path.isAbsolute(ziel)) return jsonAntwort(res, { fehler: 'exportZiel muss ein absoluter Pfad sein' }, 400);
        const alt = konfigLesen();
        if (ziel) alt.exportZiel = ziel; else delete alt.exportZiel;
        konfigSchreiben(alt);
        jsonAntwort(res, { ok: true, exportZiel: ziel || null });
      } catch (e) { jsonAntwort(res, { fehler: e.message }, 400); }
    });
  }
  /* Welche Playlists in der Standardsicht mitlaufen (17.11.2026, Tarjas
     Wunsch). Eigener Weg, wie beim exportZiel: so bleibt die
     Handle-Pruefung unberuehrt und alle anderen Felder stehen. Im Archiv
     greift die 405-Sperre weiter oben - dort wird die Auswahl nur
     angewendet, nicht geaendert. */
  if (p === '/api/zeige-listen' && req.method === 'POST') {
    let roh = ''; req.on('data', c => { roh += c; if (roh.length > 65536) req.destroy(); });
    return req.on('end', () => {
      try {
        const d = JSON.parse(roh);
        const roheListe = Array.isArray(d.listen) ? d.listen : null;
        if (!roheListe) return jsonAntwort(res, { fehler: 'listen fehlt (Feld mit den Kennungen)' }, 400);
        /* Nur Kennungen, die es wirklich gibt - eine erfundene stuende sonst
           fuer immer in der Datei und niemand koennte sie zuordnen. */
        const k = katalogHolen();
        const bekannt = new Set(Object.keys((k && k.playlists) || {}));
        const listen = [...new Set(roheListe.map(String))].filter(x => bekannt.has(x)).slice(0, 500);
        const alt = konfigLesen();
        if (listen.length) alt.zeigeListen = listen; else delete alt.zeigeListen;
        konfigSchreiben(alt);
        jsonAntwort(res, { ok: true, listen, verworfen: roheListe.length - listen.length });
      } catch (e) { jsonAntwort(res, { fehler: e.message }, 400); }
    });
  }
  if (p === '/api/konfig' && req.method === 'PUT') {
    let roh = '';
    req.on('data', s => { roh += s; });
    return req.on('end', () => {
      try {
        const d = JSON.parse(roh);
        const handle = String(d.handle || '').trim().replace(/^@/, '');
        if (!/^[A-Za-z0-9_.-]{2,40}$/.test(handle)) return jsonAntwort(res, { fehler: 'kein gueltiger Suno-Alias' }, 400);
        const alt = konfigLesen();
        konfigSchreiben({ ...alt, handle, seit: alt.handle === handle ? (alt.seit || new Date().toISOString()) : new Date().toISOString() });
        jsonAntwort(res, { ok: true, handle });
      } catch (e) { jsonAntwort(res, { fehler: e.message }, 400); }
    });
  }
  /* Oeffentliche Profilpruefung - dieselbe Abfrage wie bin/sammeln.js,
     ohne Anmeldung: Anzeigename, Avatar, Songzahl zur Bestaetigung
     („Das bist du?"). */
  if (p === '/api/profil-pruefen') {
    /* EINE DER ZWEI STELLEN IM SERVER, DIE NACH DRAUSSEN GREIFEN (die andere: /api/fassung, seit 1.0.73) -
       und darum eingefroren gesperrt.
       Die allgemeine Sperre oben faengt nur Nicht-GETs; diese Route ist ein GET und rutschte
       hindurch. Auf einem Rechner ohne Netz haette sie nach Suno gegriffen (Caspar_D, 11.09.2026:
       "Ziel ist, ja - es soll autonom isoliert laufen koennen"). Sonst holt der eingefrorene
       KlangTresor nichts: die Seite laedt keine fremden Schriften, Bilder oder Skripte, alle
       Medien liegen daneben, es gibt keinen Dienstarbeiter. Wer eine weitere Aussenverbindung
       einbaut, muss sie genauso sperren. */
    if (EINGEFROREN) return jsonAntwort(res,
      { fehler: 'Archiv eingefroren - es greift nicht ins Netz' }, 405);
    const handle = String(u.searchParams.get('handle') || '').trim().replace(/^@/, '');
    if (!handle) return jsonAntwort(res, { fehler: 'handle fehlt' }, 400);
    const https = require('node:https');
    /* Mit Zeitgrenze: ohne sie haengt die Anfrage in einem Netz, das Pakete verschluckt
       (Gastzugang mit Anmeldeseite, Netz ohne Route), bis irgendwann das Betriebssystem aufgibt. */
    const anfrage = https.get(`https://studio-api-prod.suno.com/api/profiles/${encodeURIComponent(handle)}?playlists_sort_by=upvote_count&clips_sort_by=created_at&page=1`,
      { headers: { 'User-Agent': 'Mozilla/5.0 (KlangTresor)' } }, (a) => {
        let t = ''; a.on('data', c => t += c);
        a.on('end', () => {
          try {
            if (a.statusCode !== 200) return jsonAntwort(res, { ok: false, status: a.statusCode });
            const j = JSON.parse(t);
            jsonAntwort(res, { ok: true, handle: j.handle || handle, name: j.display_name || null,
              avatar: j.avatar_image_url || null, songs: j.num_total_clips ?? null,
              follower: j.stats && j.stats.followers_count != null ? j.stats.followers_count : null });
          } catch (e) { jsonAntwort(res, { ok: false, fehler: e.message }); }
        });
      }).on('error', (e) => jsonAntwort(res, { ok: false, fehler: e.message }));
    anfrage.setTimeout(8000, () => { anfrage.destroy(new Error('Suno antwortet nicht (8 s)')); });
    return anfrage;
  }
  /* ---- EFFEKTCLIP: Video auf die genaue Bildzahl schneiden ------------------------------------
     Der Browser nimmt den Clip selbst auf, verliert dabei aber am Ende ein bis zwei Bilder - der
     Kodierer ist damit noch nicht fertig, wenn die Aufnahme endet. Fuer einen nahtlosen Loop muss
     genau [0, L) drinstehen: das Bild bei L ist dasselbe wie das erste und faellt weg (Caspar_D,
     10.09.2026: "aber es muss doch das letzte bild fehlen, damit das erste = das letzte ist").
     Darum schneidet ffmpeg hier auf `bilder` Bilder bei fester Bildrate. Der Koerper ist das
     aufgenommene MP4, die Antwort das geschnittene. Nichts wird abgelegt. */
  /* ---- DEN CLIP BAUEN STATT IHN ZURECHTZUSCHNEIDEN (Caspar_D, 14.09.2026: "den Export wollen
     wir so bauen, dass er auch zeitasynchron erfolgen kann ... es muss kein Abfilmen dessen sein,
     was unsere Engine schafft (ich sag nur Gottesstrahlen)").

     Der Schnitt-Endpunkt darunter bekommt eine ABFILMUNG: der Browser nimmt seine Leinwand mit
     MediaRecorder auf und muss dabei auf die Uhr warten, weil der Zeitstempel eines Bildes
     entsteht, wenn es abgeschickt wird. Wird ein Bild langsamer fertig als eine Bildlaenge, wandert
     sein Zeitstempel mit - der Clip wird laenger als bestellt und die Naht liegt daneben.

     Dieser Endpunkt bekommt stattdessen einen ROHEN H.264-Strom, den der Browser Bild fuer Bild
     mit selbst gesetzten Zeitstempeln kodiert hat (WebCodecs). Die Rechenzeit spielt dort keine
     Rolle mehr; zehn Sekunden Clip duerfen dreissig Sekunden brauchen.

     Gebaut wird mit `-c:v copy`: der Strom ist schon H.264, es fehlt nur der Behaelter. Kein
     zweites Kodieren, kein Qualitaetsverlust, und es dauert Millisekunden. Die Bildrate steht am
     EINGANG - ein roher Strom traegt keine Zeitstempel, ffmpeg naehme sonst 25. Geht das Kopieren
     nicht, wird einmal sauber neu kodiert. */
  if (p === '/api/effektclip-bauen' && req.method === 'GET') {
    /* Die Probe: der Browser fragt, ob es diesen Weg gibt, bevor er kodiert. */
    jsonAntwort(res, { ok: true, was: 'effektclip-bauen' }, 200); return;
  }
  if (p === '/api/effektclip-bauen' && req.method === 'POST') {
    const rohBilder = parseInt(u.searchParams.get('bilder'), 10);
    if (!Number.isFinite(rohBilder) || rohBilder < 2) {
      jsonAntwort(res, { fehler: 'bilder fehlt oder ist kleiner als 2' }, 400); return;
    }
    const bilder = Math.min(6000, rohBilder);
    const rate = Math.max(1, Math.min(120, parseInt(u.searchParams.get('rate'), 10) || 30));
    const stuecke = []; let gross = 0;
    req.on('data', c => { gross += c.length; if (gross > 256*1024*1024) { req.destroy(); return; } stuecke.push(c); });
    return req.on('end', () => {
      const fsx = require('node:fs'), pfad = require('node:path'), os = require('node:os');
      const ordner = fsx.mkdtempSync(pfad.join(os.tmpdir(), 'effektclip-'));
      const ein = pfad.join(ordner, 'roh.h264'), aus = pfad.join(ordner, 'clip.mp4');
      try {
        fsx.writeFileSync(ein, Buffer.concat(stuecke));
        const lauf = (args) => require('node:child_process').execFileSync('ffmpeg',
          ['-v', 'error', '-y', '-f', 'h264', '-r', String(rate), '-i', ein, '-an'].concat(args)
            .concat(['-movflags', '+faststart', aus]), { timeout: 120000 });
        try { lauf(['-c:v', 'copy']); }
        catch (e) { lauf(['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p']); }
        const daten = fsx.readFileSync(aus);
        clipBuchen(u.searchParams.get('id'), bilder, rate, aus, daten.length, fsx, pfad);
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': daten.length, 'Cache-Control': 'no-store' });
        res.end(daten);
      } catch (e) {
        jsonAntwort(res, { fehler: 'ffmpeg: ' + String(e.message).slice(0, 200) }, 500);
      } finally { try { fsx.rmSync(ordner, { recursive: true, force: true }); } catch (e) {} }
    });
  }
  /* Ausgabebuch: was wir erzeugt haben, damit der Medienlauf es spaeter wiedererkennt, wenn es von
     Suno zurueckkaeme. Was wir jederzeit neu malen koennen, wandert nicht ins Archiv (Caspar_D,
     11.09.2026). Ohne Titel-Kennung wird nichts gebucht - dann kann auch nichts faelschlich
     unterdrueckt werden. Beide Wege, Schnitt und Bau, buchen ueber denselben Griff. */
  function clipBuchen(rohId, bilder, rate, datei, bytes, fsx, pfad, beigabe) {
    const id = String(rohId || '').trim(); if (!id) return;
    const buch = pfad.join(WURZEL, 'library', 'effektclips.json');
    let b = {}; try { b = JSON.parse(fsx.readFileSync(buch, 'utf8')) || {}; } catch (e) {}
    if (!Array.isArray(b[id])) b[id] = [];
    b[id] = b[id].filter(x => Math.abs((x.sekunden || 0) - bilder / rate) > 0.001).slice(-9);
    /* Bildgroesse mitbuchen: die Laenge allein ist als Merkmal zu schwach, ein Fehlurteil wuerde
       beim Medienlauf fremdes Material verwerfen (Gegenlesen, 11.09.2026). */
    let breite = 0, hoehe = 0;
    try {
      const t = require('node:child_process').execFileSync('ffprobe',
        ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height',
         '-of', 'default=nk=1:nw=1', datei], { encoding: 'utf8', timeout: 20000 }).trim().split(/\s+/);
      breite = parseInt(t[0], 10) || 0; hoehe = parseInt(t[1], 10) || 0;
    } catch (e) {}
    b[id].push(Object.assign({ zeit: new Date().toISOString(), sekunden: +(bilder / rate).toFixed(4), bilder, breite, hoehe, bytes }, beigabe || {}));
    try { fsx.writeFileSync(buch, JSON.stringify(b, null, 1)); } catch (e) {}
  }
  /* ---- VOLLZEITVIDEO: anmelden ---------------------------------------------------------------
     Der Browser sagt, was er zu malen gedenkt; der Server legt den Ordner an und gibt die
     Laufkennung zurueck. Mehr passiert hier nicht - gerechnet wird drueben. */
  if (p === '/api/vollvideo/start' && req.method === 'POST') {
    let roh = '';
    req.on('data', c => { roh += c; if (roh.length > 65536) req.destroy(); });
    return req.on('end', () => {
      let w = null; try { w = JSON.parse(roh); } catch (e) {}
      if (!w || typeof w !== 'object') { jsonAntwort(res, { fehler: 'Auftrag ist kein JSON' }, 400); return; }
      /* Den Titel muss es geben - sonst legen wir Ordner fuer Phantome an und buchen am Ende ins
         Ausgabebuch, was niemandem gehoert. */
      const id = String(w.id || '').trim();
      if (!/^[0-9a-f-]{36}$/.test(id) || !fs.existsSync(path.join(SONGS, id))) { jsonAntwort(res, { fehler: 'id fehlt oder ist kein Titel im Archiv' }, 400); return; }
      const rate = Math.max(1, Math.min(120, parseInt(w.rate, 10) || 30));
      const masz = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) && n >= 16 && n <= 4096 ? n : 0; };
      const breite = masz(w.breite), hoehe = masz(w.hoehe);
      if (!breite || !hoehe) { jsonAntwort(res, { fehler: 'breite und hoehe fehlen oder liegen nicht zwischen 16 und 4096' }, 400); return; }
      vollAufraeumen();
      /* Einer je Titel (erste Stufe): zwei Laeufe auf denselben Titel malen dasselbe Video zweimal
         und streiten sich hinterher im Ausgabebuch. */
      for (const [k, l] of VOLLVIDEOS) if (l.id === id && !l.fertig) { jsonAntwort(res, { fehler: 'Fuer diesen Titel laeuft schon ein Video', lauf: k }, 409); return; }
      const lauf = require('node:crypto').randomBytes(8).toString('hex');
      const ordner = vollOrdner(lauf);
      const stand = { id, rate, breite, hoehe, ton: !!w.ton, ordner, naechste: null, bytes: 0,
                      begonnen: Date.now(), fertig: false, baut: false, schreibt: false, verdorben: null };
      try {
        fs.mkdirSync(ordner, { recursive: true });
        /* Der Zettel im Ordner: damit das Holen nach einem Neustart des Servers noch weiss, zu
           welchem Titel die Datei gehoert - der Speicher ist dann leer, die Datei liegt noch da. */
        fs.writeFileSync(path.join(ordner, 'lauf.json'), JSON.stringify({ id, rate, breite, hoehe, ton: stand.ton, zeit: new Date().toISOString() }, null, 1));
      } catch (e) { jsonAntwort(res, { fehler: 'Ausgabeordner: ' + String(e.message).slice(0, 200) }, 500); return; }
      VOLLVIDEOS.set(lauf, stand);
      jsonAntwort(res, { lauf, rate, breite, hoehe, ton: stand.ton });
    });
  }
  /* ---- VOLLZEITVIDEO: ein Stueck annehmen ----------------------------------------------------
     Der Browser schickt alle ~600 Bilder, was der Kodierer bis dahin ausgeworfen hat. Angehaengt
     wird STRENG DER REIHE NACH: ein H.264-Strom ist eine Kette, ein vertauschtes oder fehlendes
     Glied macht sie nicht kaputt, sondern falsch - und das sieht man erst im fertigen Video.
     Darum lieber eine Absage. */
  if (p === '/api/vollvideo/teil' && req.method === 'POST') {
    const kennung = vollKennung(u.searchParams.get('lauf'));
    const l = kennung && VOLLVIDEOS.get(kennung);
    const nr = parseInt(u.searchParams.get('nr'), 10);
    /* Erst den Koerper zu Ende lesen, dann urteilen: eine Antwort mitten im Upload kappt die
       Verbindung, und der Browser sieht statt der Absage einen Netzfehler. */
    const stuecke = []; let gross = 0, zuviel = false;
    req.on('data', c => { gross += c.length; if (!l || l.bytes + gross > VOLLGRENZE) { zuviel = !!l; stuecke.length = 0; return; } stuecke.push(c); });
    return req.on('end', () => {
      if (!l) { jsonAntwort(res, { fehler: 'unbekannter Lauf' }, 404); return; }
      if (l.fertig) { jsonAntwort(res, { fehler: 'Lauf ist schon gebaut' }, 409); return; }
      if (l.verdorben) { jsonAntwort(res, { fehler: 'Lauf ist unvollstaendig: ' + l.verdorben }, 409); return; }
      /* Ueber der Grenze ist der LAUF verdorben, nicht nur dieses Stueck: was jetzt noch kaeme,
         saesse hinter einem Loch. Ein Video aus einem halben Strom sieht heil aus und ist es nicht -
         lieber eine klare Absage, dann malt das Studio neu. */
      if (zuviel) { l.verdorben = 'ueber die Groessengrenze hinaus (2 GB)'; jsonAntwort(res, { fehler: 'Lauf ' + l.verdorben + ' - so lang ist kein Titel, hier ist etwas schiefgegangen' }, 413); return; }
      if (!Number.isFinite(nr)) { jsonAntwort(res, { fehler: 'nr fehlt' }, 400); return; }
      /* Die Zaehlung beginnt beim ersten Stueck - bei 0 oder bei 1, wie der Browser es haelt.
         Danach geht es lueckenlos weiter. */
      if (l.naechste === null && (nr === 0 || nr === 1)) l.naechste = nr;
      if (nr !== l.naechste) { jsonAntwort(res, { fehler: 'Stueck ' + nr + ' kommt nicht an der Reihe, erwartet ist ' + (l.naechste === null ? 0 : l.naechste) }, 409); return; }
      if (l.schreibt) { jsonAntwort(res, { fehler: 'das vorige Stueck wird noch geschrieben' }, 409); return; }
      if (!gross) { jsonAntwort(res, { fehler: 'Stueck ist leer' }, 400); return; }
      l.schreibt = true;
      fs.appendFile(path.join(l.ordner, 'roh.h264'), Buffer.concat(stuecke), (e) => {
        l.schreibt = false;
        if (e) { jsonAntwort(res, { fehler: 'schreiben: ' + String(e.message).slice(0, 200) }, 500); return; }
        l.naechste = nr + 1; l.bytes += gross;
        jsonAntwort(res, { ok: true, naechste: l.naechste, bytes: l.bytes });
      });
    });
  }
  /* ---- VOLLZEITVIDEO: bauen ------------------------------------------------------------------
     Wie beim Zehnsekundenclip: der Strom ist schon H.264, es fehlt nur der Behaelter, also
     `-c:v copy`. Die Bildrate steht am EINGANG - ein roher Strom traegt keine Zeitstempel, ffmpeg
     naehme sonst 25.
     NEU ist der Ton: er kommt aus dem Archiv (audio.mp3) und wird nach AAC gewandelt. Fehlt die
     Datei, wird ohne Ton gebaut und das GESAGT - ein stummes Video ohne ein Wort daneben sieht
     nach einem Fehler des Studios aus.
     NEU ist auch, dass nicht synchron gebaut wird. Beim Zehnsekundenclip dauert der Bau
     Millisekunden; hier sind fuenf Minuten Ton zu kodieren, und solange stuende der ganze Server -
     samt der Musik, die er gerade ausliefert. */
  if (p === '/api/vollvideo/fertig' && req.method === 'POST') {
    const kennung = vollKennung(u.searchParams.get('lauf'));
    const l = kennung && VOLLVIDEOS.get(kennung);
    if (!l) { jsonAntwort(res, { fehler: 'unbekannter Lauf' }, 404); return; }
    if (l.baut) { jsonAntwort(res, { fehler: 'wird schon gebaut' }, 409); return; }
    if (l.verdorben) { jsonAntwort(res, { fehler: 'Lauf ist unvollstaendig: ' + l.verdorben + ' - abbrechen und neu malen' }, 409); return; }
    if (l.fertig) { jsonAntwort(res, { ok: true, url: '/api/vollvideo/holen?lauf=' + kennung, bytes: l.ausBytes, sekunden: l.sekunden, name: vollDateiname(l.id), schon: true }); return; }
    const rohBilder = parseInt(u.searchParams.get('bilder'), 10);
    if (!Number.isFinite(rohBilder) || rohBilder < 2) { jsonAntwort(res, { fehler: 'bilder fehlt oder ist kleiner als 2' }, 400); return; }
    const bilder = Math.min(120 * 3600, rohBilder);   /* eine Stunde bei 120 Bildern je Sekunde; darueber ist es kein Lied mehr */
    const ein = path.join(l.ordner, 'roh.h264'), aus = path.join(l.ordner, 'out.mp4');
    if (!l.bytes || !fs.existsSync(ein)) { jsonAntwort(res, { fehler: 'kein Bildstrom angekommen' }, 400); return; }
    const tonDatei = path.join(SONGS, l.id, 'audio.mp3');
    const mitTon = l.ton && fs.existsSync(tonDatei);
    /* DER TON HAENGT AN -t, NICHT AN -shortest. Gemessen am 16.09.2026 mit ffmpeg 9.0.1: ein roher
       H.264-Strom traegt keine Zeitstempel, "-f h264 -r" setzt sie erst beim Schreiben. Mit
       -shortest sieht ffmpeg deshalb eine Bildspur der Laenge null und laesst den Ton GANZ weg -
       heraus kommt ein stummes Video, ohne Fehlermeldung, ohne Warnung (41540 Bytes statt 118156).
       Stattdessen wird der TON-EINGANG auf die Spielzeit begrenzt: -t VOR -i gilt nur fuer diesen
       einen Eingang, die Bildspur bleibt unangetastet, und der Ton endet dort, wo das letzte Bild
       steht. */
    const spielzeit = (bilder / l.rate).toFixed(4);
    const args = ['-v', 'error', '-y', '-f', 'h264', '-r', String(l.rate), '-i', ein]
      .concat(mitTon ? ['-t', spielzeit, '-i', tonDatei, '-c:a', 'aac', '-b:a', '192k'] : ['-an'])
      .concat(['-c:v', 'copy', '-movflags', '+faststart', aus]);
    l.baut = true;
    /* Grosszuegige Zeitgrenze: kopiert wird in Sekunden, aber der Ton eines langen Titels und ein
       Rechner, der nebenher malt, duerfen sich Zeit lassen. */
    return require('node:child_process').execFile('ffmpeg', args, { timeout: 900000 }, (e) => {
      l.baut = false;
      if (e) { jsonAntwort(res, { fehler: 'ffmpeg: ' + String(e.message).slice(0, 200) }, 500); return; }
      let bytes = 0; try { bytes = fs.statSync(aus).size; } catch (x) {}
      if (!bytes) { jsonAntwort(res, { fehler: 'ffmpeg hat nichts gebaut' }, 500); return; }
      try { fs.unlinkSync(ein); } catch (x) {}   /* der Rohstrom ist ein Vielfaches der Datei gross und wertlos, sobald sie steht */
      /* NACHSEHEN, OB DER TON WIRKLICH DRIN IST. Wer Ton bestellt hat und ein stummes Video
         bekommt, merkt es erst beim Abspielen - und dann vor Publikum. Gefragt wird die Datei
         selbst, nicht der Auftrag. */
      let tonDrin = false;
      try { tonDrin = require('node:child_process').execFileSync('ffprobe',
        ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name',
         '-of', 'default=nk=1:nw=1', aus], { encoding: 'utf8', timeout: 20000 }).trim().length > 0; } catch (x) {}
      l.fertig = true; l.bilder = bilder; l.ausBytes = bytes; l.sekunden = +(bilder / l.rate).toFixed(4); l.tonDrin = tonDrin;
      /* Gebucht wird ueber denselben Griff wie der Zehnsekundenclip - mit einer Marke, damit der
         Medienlauf ein Vollzeitvideo nicht fuer einen Clip haelt. */
      clipBuchen(l.id, bilder, l.rate, aus, bytes, fs, path, { vollzeit: true, ton: tonDrin });
      jsonAntwort(res, { ok: true, url: '/api/vollvideo/holen?lauf=' + kennung, bytes, sekunden: l.sekunden,
        name: vollDateiname(l.id), ton: tonDrin,
        ohneTon: !l.ton ? undefined
               : !mitTon ? 'audio.mp3 fehlt - ohne Ton gebaut'
               : !tonDrin ? 'ffmpeg hat den Ton nicht mitgenommen - ohne Ton gebaut' : undefined });
    });
  }
  /* ---- VOLLZEITVIDEO: holen ------------------------------------------------------------------
     Als Anhang mit sprechendem Namen. Der Name steht zweimal im Kopf: einmal auf ASCII
     zurechtgestutzt fuer alte Browser, einmal als UTF-8 (RFC 5987) fuer alle anderen - sonst
     verliert "Der Vulkan und das Mädchen" sein Umlaut-a. */
  if (p === '/api/vollvideo/holen' && (req.method === 'GET' || req.method === 'HEAD')) {
    const kennung = vollKennung(u.searchParams.get('lauf')), ordner = vollOrdner(kennung);
    if (!ordner) { jsonAntwort(res, { fehler: 'lauf fehlt oder ist keine Laufkennung' }, 400); return; }
    const aus = path.join(ordner, 'out.mp4');
    let st = null; try { st = fs.statSync(aus); } catch (e) {}
    if (!st || !st.isFile()) { jsonAntwort(res, { fehler: 'unbekannter Lauf oder noch nicht gebaut' }, 404); return; }
    let id = (VOLLVIDEOS.get(kennung) || {}).id;
    if (!id) { try { id = JSON.parse(fs.readFileSync(path.join(ordner, 'lauf.json'), 'utf8')).id; } catch (e) {} }
    const name = vollDateiname(id || '');
    res.writeHead(200, {
      'Content-Type': 'video/mp4', 'Content-Length': st.size, 'Cache-Control': 'no-store',
      'Content-Disposition': 'attachment; filename="' + name.replace(/[^\x20-\x7e]/g, '-').replace(/"/g, '') + '"; filename*=UTF-8\'\'' + encodeURIComponent(name),
    });
    if (req.method === 'HEAD') { res.end(); return; }
    return fs.createReadStream(aus).pipe(res);
  }
  /* ---- VOLLZEITVIDEO: abbrechen --------------------------------------------------------------
     Zweimal abbrechen ist kein Fehler - der Browser darf beim Schliessen des Studios blind
     aufraeumen. Nur ein Bau, der gerade laeuft, wird nicht unterm Messer weggezogen. */
  if (p === '/api/vollvideo/abbrechen' && req.method === 'POST') {
    const kennung = vollKennung(u.searchParams.get('lauf')), ordner = vollOrdner(kennung);
    if (!ordner) { jsonAntwort(res, { fehler: 'lauf fehlt oder ist keine Laufkennung' }, 400); return; }
    const l = VOLLVIDEOS.get(kennung);
    if (l && l.baut) { jsonAntwort(res, { fehler: 'wird gerade gebaut' }, 409); return; }
    VOLLVIDEOS.delete(kennung);
    let weg = false;
    try { weg = fs.existsSync(ordner); fs.rmSync(ordner, { recursive: true, force: true }); } catch (e) {}
    jsonAntwort(res, { ok: true, weg });
    return;
  }
  if (p === '/api/effektclip-schnitt' && req.method === 'POST') {
    /* Erst pruefen, dann begrenzen. Bis 11.09.2026 stand die Begrenzung davor
       (Math.max(2, ...)), damit war `bilder` nie 0 und die Pruefung darunter konnte nie
       greifen: ein Aufruf ganz ohne `bilder` bekam still einen Clip aus zwei Bildern statt
       einer Absage. Gefunden beim Nachsehen, ob der neu gestartete Server den Endpunkt hat. */
    const rohBilder = parseInt(u.searchParams.get('bilder'), 10);
    if (!Number.isFinite(rohBilder) || rohBilder < 2) {
      jsonAntwort(res, { fehler: 'bilder fehlt oder ist kleiner als 2' }, 400); return;
    }
    const bilder = Math.min(3000, rohBilder);
    const rate = Math.max(1, Math.min(120, parseInt(u.searchParams.get('rate'), 10) || 30));
    const stuecke = []; let gross = 0;
    req.on('data', c => { gross += c.length; if (gross > 256*1024*1024) { req.destroy(); return; } stuecke.push(c); });
    return req.on('end', () => {
      const fsx = require('node:fs'), pfad = require('node:path'), os = require('node:os');
      const ordner = fsx.mkdtempSync(pfad.join(os.tmpdir(), 'effektclip-'));
      const ein = pfad.join(ordner, 'roh.mp4'), aus = pfad.join(ordner, 'clip.mp4');
      try {
        fsx.writeFileSync(ein, Buffer.concat(stuecke));
        require('node:child_process').execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', ein,
          /* Geschnitten wird nach ZEIT, nicht nach Bildnummer, und ohne Neuabtasten. Die Aufnahme
             verliert unterwegs gelegentlich ein Bild; nach Bildnummer geschnitten laege die Naht dann
             daneben. Die Zeitstempel der Aufnahme stimmen aber, weil jedes Bild zu seiner Sollzeit
             abgeschickt wurde - nach Zeit geschnitten steht also genau [0, L) in der Datei. */
          '-t', ((bilder - 0.5) / rate).toFixed(4), '-fps_mode', 'passthrough', '-an',   /* ein halbes Bild vor der Naht: das Bild bei L gehoert schon zum naechsten Durchlauf */
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p',
          '-movflags', '+faststart', aus], { timeout: 120000 });
        const daten = fsx.readFileSync(aus);
        /* Ausgabebuch: was wir erzeugt haben, damit der Medienlauf es spaeter wiedererkennt, wenn es
           von Suno zurueckkaeme. Was wir jederzeit neu malen koennen, wandert nicht ins Archiv
           (Caspar_D, 11.09.2026). Ohne Titel-Kennung wird nichts gebucht - dann kann auch nichts
           faelschlich unterdrueckt werden. */
        const id = String(u.searchParams.get('id') || '').trim();
        if (id) {
          const buch = pfad.join(WURZEL, 'library', 'effektclips.json');
          let b = {}; try { b = JSON.parse(fsx.readFileSync(buch, 'utf8')) || {}; } catch (e) {}
          if (!Array.isArray(b[id])) b[id] = [];
          b[id] = b[id].filter(x => Math.abs((x.sekunden || 0) - bilder / rate) > 0.001).slice(-9);
          /* Bildgroesse mitbuchen: die Laenge allein ist als Merkmal zu schwach, ein Fehlurteil
             wuerde beim Medienlauf fremdes Material verwerfen (Gegenlesen, 11.09.2026). */
          let breite = 0, hoehe = 0;
          try {
            const t = require('node:child_process').execFileSync('ffprobe',
              ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height',
               '-of', 'default=nk=1:nw=1', aus], { encoding: 'utf8', timeout: 20000 }).trim().split(/\s+/);
            breite = parseInt(t[0], 10) || 0; hoehe = parseInt(t[1], 10) || 0;
          } catch (e) {}
          b[id].push({ zeit: new Date().toISOString(), sekunden: +(bilder / rate).toFixed(4), bilder, breite, hoehe, bytes: daten.length });
          try { fsx.writeFileSync(buch, JSON.stringify(b, null, 1)); } catch (e) {}
        }
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': daten.length, 'Cache-Control': 'no-store' });
        res.end(daten);
      } catch (e) {
        jsonAntwort(res, { fehler: 'ffmpeg: ' + String(e.message).slice(0, 200) }, 500);
      } finally { try { fsx.rmSync(ordner, { recursive: true, force: true }); } catch (e) {} }
    });
  }
  /* SPRUNGKOPIE. Ein Bewegtbild als Grund laeuft heute einfach mit. Sobald die Zeit aber gebeugt
     wird - Pendel, Stottern, Rueckfall -, muss der Maler je Bild an eine beliebige Stelle springen.
     Normal kodiertes Material hat Schluesselbilder nur alle ein bis zwei Sekunden; dazwischen muss
     der Dekodierer von dort vorwaerts rechnen. Gemessen am 11.09.2026 im Browser, mit Nachweis des
     wirklich angekommenen Bildes: 124,6 ms je Sprung gegen 14,9 ms bei einer Fassung aus lauter
     Schluesselbildern. Bei 30 Bildern je Sekunde stehen 33,3 ms zur Verfuegung - ohne diese Kopie
     geht es also nicht. Sie kostet 0,74 s Rechenzeit je zehn Sekunden Material und das 3,7fache an
     Platz; sie ist abgeleitet und darf jederzeit geloescht werden. */
  if (p === '/api/sprungkopie' && req.method === 'POST') {
    const id = String(u.searchParams.get('id') || '');
    const was = String(u.searchParams.get('was') || '');
    const nr = Math.max(1, Math.min(99, parseInt(u.searchParams.get('nr'), 10) || 1));
    if (!/^[0-9a-f-]{8,64}$/i.test(id)) { jsonAntwort(res, { fehler: 'id fehlt oder ist keine' }, 400); return; }
    const stempel = String(u.searchParams.get('stempel') || '');
    if (was !== 'bewegtbild' && was !== 'video' && !(was === 'frueher' && /^\d{4}-\d{2}-\d{2}(-\d+)?$/.test(stempel))) { jsonAntwort(res, { fehler: 'was muss bewegtbild, video oder frueher (mit stempel) sein' }, 400); return; }
    const basis = was === 'bewegtbild' ? 'artwork' : was === 'frueher' ? 'artwork.' + stempel : ('eigen' + (nr > 1 ? '-' + nr : ''));
    const quelle = path.join(SONGS, id, basis + '.mp4');
    const ziel = path.join(SONGS, id, basis + '.sprung.mp4');
    const url = '/media/' + id + '/' + basis + '.sprung.mp4';
    /* Die Bildrate wird GEMESSEN, nicht unterstellt. Erster Wurf rechnete bilder = dauer * 30 und
       meldete 151 fuer eine Datei mit 121 Bildern - das Material lief mit 24 (11.09.2026). Fuer die
       Zeitbeugung muss die Bildnummer stimmen, sonst rastet das Stottern neben dem Bild ein. */
    const messen = (datei) => {
      const t = require('node:child_process').execFileSync('ffprobe',
        ['-v', 'error', '-select_streams', 'v:0',
         '-show_entries', 'stream=width,height,r_frame_rate,nb_frames',
         '-show_entries', 'format=duration', '-of', 'default=nk=1:nw=1', datei],
        { encoding: 'utf8', timeout: 20000 }).trim().split(/\s+/);
      const br = String(t[2] || '').split('/');
      const rate = (+br[0] > 0 && +br[1] > 0) ? (+br[0] / +br[1]) : 0;
      const dauer = parseFloat(t[4]) || 0;
      const gezaehlt = parseInt(t[3], 10);
      return { breite: parseInt(t[0], 10) || 0, hoehe: parseInt(t[1], 10) || 0, dauer, rate,
               bilder: Number.isFinite(gezaehlt) && gezaehlt > 0 ? gezaehlt : Math.round(dauer * (rate || 30)) };
    };
    try {
      if (!fs.existsSync(quelle)) { jsonAntwort(res, { fehler: 'Quelle fehlt: ' + basis + '.mp4' }, 404); return; }
      const qs = fs.statSync(quelle);
      /* Schon da und juenger als die Quelle? Dann nicht noch einmal rechnen. */
      let fertig = false;
      try { fertig = fs.statSync(ziel).mtimeMs >= qs.mtimeMs && fs.statSync(ziel).size > 0; } catch (e) {}
      if (!fertig) {
        const m = messen(quelle);
        /* Hookmaterial sind Schnipsel von 5 bis 20 Sekunden (Caspar_D, 11.09.2026). Ein langer Film
           wuerde als Sprungkopie das Vielfache an Platz fressen, ohne dass ihn jemand braucht. */
        if (!(m.dauer > 0)) { jsonAntwort(res, { fehler: 'Quelle laesst sich nicht messen' }, 500); return; }
        if (m.dauer > 60) { jsonAntwort(res, { fehler: 'zu lang fuer eine Sprungkopie: ' + m.dauer.toFixed(1) + ' s, hoechstens 60' }, 400); return; }
        const vor = ziel + '.neu.mp4';
        require('node:child_process').execFileSync('ffmpeg',
          ['-v', 'error', '-y', '-i', quelle,
           '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18',
           '-g', '1', '-keyint_min', '1', '-sc_threshold', '0',   /* jedes Bild ein Schluesselbild */
           '-an', '-movflags', '+faststart', vor],
          { timeout: 180000 });
        fs.renameSync(vor, ziel);
      }
      const m = messen(ziel);
      jsonAntwort(res, { url, dauer: +m.dauer.toFixed(4), bilder: m.bilder, rate: +m.rate.toFixed(4),
        breite: m.breite, hoehe: m.hoehe, bytes: fs.statSync(ziel).size, frisch: !fertig });
    } catch (e) {
      try { fs.unlinkSync(ziel + '.neu.mp4'); } catch (x) {}
      jsonAntwort(res, { fehler: 'Sprungkopie: ' + String(e.message).slice(0, 200) }, 500);
    }
    return;
  }
  if (p === '/api/morgen/roh' && req.method === 'POST') {
    let roh = '';
    req.on('data', s => { roh += s; if (roh.length > 64*1024*1024) req.destroy(); });
    return req.on('end', () => {
      try {
        const daten = JSON.parse(roh);
        if (!daten || !Array.isArray(daten.songs)) throw new Error('keine Songliste');
        /* Der Waechter (Caspar_D, 21.08.2026): aufbereiten sortiert fremde
           SONGS aus, aber nicht fremde NUTZER. Traegt die Ernte einen
           anderen Handle als die Sammlung, wird sie NICHT angenommen. */
        const konf = konfigLesen();
        /* WO DER HANDLE STEHT. Bis zum 08.09.2026 abends prüfte diese
           Zeile `daten.handle` - ein Feld, das morgens.js nie schreibt.
           Der Handle steht in daten.profil.handle. Die Bedingung war
           damit immer falsch, jede Ernte kam durch, und seit die
           Alben mitfahren, hätte eine Ernte aus einem fremden Konto
           die playlists-Datei geschrieben und aufbereiten.js alle
           eigenen Alben gelöscht - keine ihrer Ids stünde in der
           fremden Ernte. Zwei Namen werden gehalten: der Handle, für
           den die Ernte gesammelt wurde (profil.handle), und das
           Konto, das im Suno-Tab angemeldet war (angemeldetAls, aus
           /api/user/me - denn /api/playlist/me antwortet für DIESES
           Konto, egal welcher Handle in der Ernte steht). Weicht einer
           von beiden ab, wird nichts geschrieben. */
        const hErnte = daten.handle || (daten.profil && daten.profil.handle) || null;
        const hKonto = daten.angemeldetAls || null;
        const gleich = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
        /* WEM DIE SAMMLUNG GEHÖRT: konfig.json, sonst der Katalog. Bis
           zum 08.09.2026 abends hing der Wächter allein an konf.handle -
           fehlte die Datei (frisch kopierter Bestand, exFAT-Reste,
           konfigLesen() gibt dann {} zurück), war er AUS, und jede Ernte
           kam durch. Der Katalog kennt den Handle genauso (/api/konfig
           schlägt ihn von dort vor); er ist der Rückfall. Fehlt beides,
           ist das der erste Tag eines leeren Systems. */
        const kat = katalogHolen();
        const sammlung = konf.handle || (kat && kat.profil && kat.profil.handle) || null;
        const fremd  = sammlung ? [hErnte, hKonto].find(h => h && !gleich(h, sammlung)) : null;
        if (fremd) {
          return jsonAntwort(res, { fehler: 'fremder-nutzer',
            meldung: `Diese Ernte stammt von @${fremd}, die Sammlung gehört @${sammlung}. Nicht eingewoben — im KlangTresor den Alias wechseln oder in Suno mit dem richtigen Konto anmelden.`,
            ernte: fremd, sammlung }, 409);
        }
        /* Ein reines Timing-Paket (songs leer) schreibt KEINE profil-Datei -
           die wuerde beim Neuaufbau als leere Songliste gelesen. */
        const nurTiming = daten.songs.length === 0 && daten.timing && Object.keys(daten.timing).length;
        const ordner = path.join(WURZEL, 'library', 'roh');
        fs.mkdirSync(ordner, { recursive: true });
        const stempel = new Date().toISOString().replace(/[:.]/g,'-').slice(0,23);   // mit ms, je Paket eindeutig
        const ziel = path.join(ordner, `profil-${stempel}.json`);
        if (!nurTiming) fs.writeFileSync(ziel, JSON.stringify(daten));

        /* ---- DAS DOWNLOAD-KONTINGENT ---------------------------------
           Seit dem 03.09.2026 deckelt Suno die Downloads. Das Lesezeichen
           bringt den Stand aus /api/billing/info/ mit, weil es den Token
           ohnehin hat - so braucht KlangTresor selbst nie einen. Hier
           wird er herausgeloest und eigens abgelegt, damit die Anzeige
           ihn findet, ohne die ganze Ernte lesen zu muessen.

           Der Verlauf steht daneben: erst daran sieht man, WANN etwas
           verbraucht wurde. Er wird bei 400 Eintraegen vorn beschnitten -
           das reicht fuer Jahre und haelt die Datei klein (exFAT: ein
           Megabyte je Block). */
        if (daten.kontingent && daten.kontingent.grenze != null) {
          const kPfad = path.join(WURZEL, 'library', 'kontingent.json');
          let k = { stand: null, verlauf: [] };
          try { k = JSON.parse(fs.readFileSync(kPfad, 'utf8')); } catch (e) {}
          if (!Array.isArray(k.verlauf)) k.verlauf = [];
          const neuStand = daten.kontingent;
          const letzter = k.verlauf[k.verlauf.length - 1];
          /* Nur eintragen, wenn sich etwas geaendert hat - sonst waechst
             der Verlauf bei jedem Lesezeichenklick um eine gleiche Zeile. */
          if (!letzter || letzter.verbraucht !== neuStand.verbraucht
              || letzter.lebenslang !== neuStand.lebenslang
              || letzter.grenze !== neuStand.grenze) {
            k.verlauf.push({ am: neuStand.gelesenAm, verbraucht: neuStand.verbraucht,
                             grenze: neuStand.grenze, lebenslang: neuStand.lebenslang });
            if (k.verlauf.length > 400) k.verlauf = k.verlauf.slice(-400);
          }
          k.stand = neuStand;
          try { fs.writeFileSync(kPfad, JSON.stringify(k, null, 1)); } catch (e) {}
        }

        /* Schlaege, Abschnitte und Wellenstufen kommen als eigene
           timing-Datei - dasselbe Muster wie die Wort-Zeitmarken, und
           aufbereiten.js liest ALLE timing-Dateien. Nur anlegen, wenn
           etwas drin ist; eine leere Datei kostet auf exFAT einen
           Megabyte fuer nichts. */
        /* Die Privaten als eigene Rohdatenart, wie sie wiederherstellen.js
           erwartet. Dasselbe Format wie die Datei vom 17.08.2026:
           {alle:[...], abgerufenAm, quelle}. */
        if (Array.isArray(daten.privat) && daten.privat.length) {
          fs.writeFileSync(path.join(ordner, `privat-${stempel}.json`),
            JSON.stringify({ alle: daten.privat, abgerufenAm: daten.erzeugtAm,
                             quelle: 'api/clip/<id> — unveroeffentlichte Songs, ueber das Lesezeichen' }));
        }
        /* ---- DIE ALBEN --------------------------------------------
           Eigene Rohdatenart playlists-<stempel>.json, nach demselben
           Muster wie die Privaten daneben - nur mit dem Umschlag, den
           bin/aufbereiten.js beim Lesen der playlists-Rohdatei erwartet
           ("const koepfe = ... pRoh.playlists", "const rohClips = ...
           pRoh.clips"): playlists (die Koepfe) und clips (je Album-id
           die Eintraege). Bis zum 08.09.2026 hat
           NIEMAND diese Datei geschrieben; die Alben fuhren in der Ernte
           mit, landeten in profil-<stempel>.json und wurden dort nie als
           Alben gelesen. Deshalb schrieb der Katalog seinen Albumbestand
           vom 17.08.2026 bei jedem Lauf unveraendert ab.

           NUR WENN BEIDES BRAUCHBAR IST. aufbereiten.js baut die Alben
           bei jedem Lauf NEU aus dieser Datei - findet es sie, wirft es
           den bisherigen Stand weg. Eine Datei ohne clips oder mit
           leerem clips waere damit ein Loeschbefehl fuer saemtliche
           Eintraege im Katalog. Lieber keine Datei als eine leere:
           fehlt eines von beidem, entsteht hier nichts, aufbereiten
           findet keine Rohdatei und laesst den Stand stehen. Die
           Antwort unten nennt die Zahlen, damit ein zweiter Ausfall
           nicht wieder aussieht wie Erfolg. */
        const alben       = daten.playlists;
        const albenKoepfe = (alben && Array.isArray(alben.playlists)) ? alben.playlists : [];
        const albenClips  = (alben && alben.clips && typeof alben.clips === 'object'
                             && !Array.isArray(alben.clips)) ? alben.clips : {};
        const albenEintraege = Object.values(albenClips)
          .reduce((n, l) => n + (Array.isArray(l) ? l.length : 0), 0);
        /* NUR MIT BESTÄTIGTEM KONTO. hErnte (profil.handle) stammt aus
           dem eigenen Katalog (/api/index) und ist damit nie fremd - der
           einzige Name, der sagt, WESSEN Alben /api/playlist/me geliefert
           hat, ist angemeldetAls aus /api/user/me. Fehlt er, hat der
           Wächter oben nichts geprüft; die Albumdaten könnten aus jedem
           Konto stammen. Ein Wächter muss bei Störung SCHLIESSEN, nicht
           öffnen: Ohne bestätigtes Konto entsteht keine playlists-Datei,
           denn aufbereiten.js hielte aus ihr die eigenen Alben für
           gelöscht. Dasselbe, wenn die Sammlung selbst keinen Handle hat
           (erster Tag): dann gibt es nichts, wogegen das Konto zu halten
           wäre. Die Songliste fährt trotzdem ein - sie ist ungefährlich,
           aufbereiten.js sortiert fremde Songs selbst aus. Warum keine
           Datei entstand, sagt die Antwort (albenGrund), damit das
           Lesezeichen es in die Zeile schreibt statt Erfolg zu zeigen.
           Bis zum 08.09.2026 abends wurde hKonto null einfach
           übersprungen - die Datei entstand dann ungeprüft. */
        const albenDa = albenKoepfe.length > 0 && albenEintraege > 0;
        const albenGrund = !albenDa ? null
          : !hKonto   ? 'Konto nicht bestätigt (die Ernte nennt kein angemeldetAls aus /api/user/me) — keine Albumdatei angelegt'
          : !sammlung ? 'die Sammlung hat noch keinen Handle (weder konfig.json noch Katalog) — keine Albumdatei angelegt'
          : null;
        let albumDatei = null;
        if (albenDa && !albenGrund) {
          albumDatei = `playlists-${stempel}.json`;
          fs.writeFileSync(path.join(ordner, albumDatei),
            JSON.stringify({ playlists: albenKoepfe, clips: albenClips,
                             /* Sagt aufbereiten.js, ob diese Ernte die ganze
                                Wahrheit ist: nur dann darf ein Album, das hier
                                fehlt, als in Suno geloescht gelten. Fehlt das
                                Feld (aeltere Ernte), gilt das Vorsichtige. */
                             vollstaendig: alben.vollstaendig === true,
                             /* Server-Uhr, nicht Browser-Uhr: an abgerufenAm misst
                                aufbereiten.js die 2 h der Kandidatenregel. Die
                                Uhr eines zweiten Rechners im Heimnetz darf sie
                                nicht verschieben (Gegenleser, 08.09.2026). */
                             abgerufenAm: new Date().toISOString(),
                             quelle: 'api/playlist/me + api/playlist/<id> — Alben mit Eintraegen, ueber das Lesezeichen' }));
        }
        /* Benachrichtigungen an reaktionen.ndjson anhaengen - dieselbe
           Datei wie die Kommentare, dasselbe Prinzip: eine Zeile je
           Ereignis, nie ueberschrieben, nur was neu ist. Erkannt an der
           Suno-ID des Eintrags. So waechst die Like-Historie ab heute,
           auch wenn Suno seinen Strom nach vier Wochen vergisst. */
        if (Array.isArray(daten.benachrichtigungen) && daten.benachrichtigungen.length) {
          const r = reaktionenAnhaengen(daten.benachrichtigungen, daten.erzeugtAm);
          morgen.zeilen.push(`Benachrichtigungen: ${r.neu} neu gesichert`
                             + (r.nachgetragen ? `, ${r.nachgetragen} Bündel gewachsen` : ''));
          /* Die Rohform des letzten Laufs aufheben - nicht in roh/ (das
             ist der Weg in den Katalog), sondern als Probe fuer die
             Endpunkt-Doku: was v3 bei grossen Buendeln wirklich liefert
             (docs/suno/WEGE.md), sieht man nur an der Rohform. Eine
             Datei, jeder Lauf ueberschreibt sie. */
          try {
            const probe = path.join(WURZEL, 'library', 'suno-wege');
            fs.mkdirSync(probe, { recursive: true });
            fs.writeFileSync(path.join(probe, 'benachrichtigungen-letzter-lauf.json'),
                             JSON.stringify({ erzeugtAm: daten.erzeugtAm, anzahl: daten.benachrichtigungen.length,
                                              benachrichtigungen: daten.benachrichtigungen }));
          } catch (e) { console.log('Benachrichtigungen-Probe nicht geschrieben:', e.message); }
        }
        /* Beobachter: sofort ablegen. */
        if (daten.beobachter && typeof daten.beobachter === 'object'
            && ((daten.beobachter.follower || []).length || (daten.beobachter.following || []).length)) {
          const r = beobachterAblegen(daten.beobachter, daten.erzeugtAm);
          morgen.zeilen.push(`Beobachter: ${r.follower} folgen, ${r.following} gefolgt`
                             + (r.dazu || r.weg ? ` — ${r.dazu} dazu, ${r.weg} weg` : '') + (r.vollstaendig ? '' : ' (unvollständig)'));
        }
        /* Wer hat geherzt: sofort ablegen, wie die Benachrichtigungen. */
        if (daten.liker && typeof daten.liker === 'object' && Object.keys(daten.liker).length) {
          const r = likerAblegen(daten.liker, daten.erzeugtAm);
          morgen.zeilen.push(`Wer hat geherzt: ${r.titel} Titel` + (r.dazu || r.weg ? ` — ${r.dazu} dazu, ${r.weg} weg` : ''));
        }
        if (daten.timing && Object.keys(daten.timing).length) {
          fs.writeFileSync(path.join(ordner, `timing-${stempel}.json`),
                           JSON.stringify({ abgerufenAm: daten.erzeugtAm, songs: daten.timing }));
        }

        /* WELCHE SIND NEU? Jetzt bestimmen, nicht später: Gleich wird
           der Katalog neu gebaut, und dann sieht niemand mehr, was
           vorher fehlte. sammeln.js schrieb dafür library/neue-songs.json
           - der Morgenlauf geht ohne sammeln.js, also entsteht die
           Liste hier. Sie wird für das WAV-Anstoßen gebraucht. */
        if (!nurTiming) {
          const vorher = katalogHolen();
          const bekannt = vorher ? new Set(Object.keys(vorher.songs || {})) : new Set();
          morgen.neueIds = daten.songs.map(c => c.id).filter(id => !bekannt.has(id));
        }

        jsonAntwort(res, { abgelegt: nurTiming ? `timing-${stempel}.json` : path.basename(ziel),
                           songs: daten.songs.length, neu: (morgen.neueIds||[]).length,
                           /* Ohne diese beiden Zahlen sieht eine Ernte ganz ohne
                              Alben genauso aus wie eine gelungene - siehe oben. */
                           alben: albumDatei ? albenKoepfe.length : 0,
                           albumEintraege: albumDatei ? albenEintraege : 0,
                           albumDatei, albenGrund });
      } catch (e) { res.writeHead(400); res.end(String(e.message)); }
    });
  }

  /* Stufe 1: fragen, vergleichen, NICHTS ändern. */
  if (p === '/api/morgen/sammeln' && req.method === 'POST') {
    if (morgen.laeuft) return jsonAntwort(res, morgenStand());
    /* Frische Ernte da und kein ausdrueckliches ?frisch=1: verwerten
       statt holen. Die Herkunft steht im Stand, das Fenster sagt sie. */
    const ernte = u.searchParams.get('frisch') ? null : juengsteProfilErnte();
    if (ernte && ernte.minuten <= ERNTE_FRISCH_MIN) {
      morgen.quelle = { art: 'ernte', vom: ernte.vom, minuten: ernte.minuten };
      /* Der Schrittname sagt die Herkunft gleich selbst (Caspar_D,
         20.08.2026: "gut, anpassen") - nicht erst die Liste danach. */
      const wann = new Date(ernte.vom).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
      /* 'Datentransfer', nicht 'Ernte' - WOERTER.md, Caspar_D 08.09.2026.
         Die Uhrzeit steht im Namen, die Lernkurve lernt unter der ID. */
      morgenLosschicken([{ id: SAMMELN_ID.ernte, schluessel: 'sammeln',
                           name: `Lesezeichen-Datentransfer von ${wann} Uhr verwerten (kein neuer Suno-Abruf)`,
                           befehl: ['bin/sammeln.js', '--aus-roh'] }], 'sammeln');
    } else {
      morgen.quelle = { art: 'frisch', letzteErnte: ernte ? ernte.vom : null };
      morgenLosschicken([{ id: SAMMELN_ID.frisch, schluessel: 'sammeln',
                           name: 'Titelliste frisch von Suno holen (öffentliches Profil)',
                           befehl: ['bin/sammeln.js'] }], 'sammeln');
    }
    return jsonAntwort(res, morgenStand());
  }

  /* Stufe 2: übernehmen. */
  if (p === '/api/morgen/start' && req.method === 'POST') {
    if (morgen.laeuft) return jsonAntwort(res, morgenStand());
    let roh = '';
    req.on('data', c => { roh += c; });
    return req.on('end', () => {
      let aus = [];
      try { aus = (JSON.parse(roh || '{}').aus || []).filter(k => k !== 'katalog'); } catch (e) {}
      const schritte = MORGEN_SCHRITTE.filter(s => !aus.includes(s.schluessel));
      /* Wie viele Datensaetze der Katalogbau gleich verarbeitet - das
         Fenster sagt es hinterher ("zwei warteten, beide beruecksichtigt");
         gezaehlt wird VOR dem Start, danach sind die Dateien weg. */
      const wartend = unverarbeitetZaehlen().datensaetze;
      morgenLosschicken(schritte, 'lauf', MORGEN_SCHRITTE);
      morgen.datensaetze = wartend;
      if (aus.length) morgen.zeilen.unshift('abgewählt: ' + aus.join(', '));
      jsonAntwort(res, morgenStand());
    });
  }
  /* Wie frisch ist die juengste Lesezeichen-Ernte? Fuer den Kopf der
     Gruppe „mit Login" in der Auswahlliste. */
  /* DIE DAUERN DES LETZTEN LAUFS JE HAKEN (22.12.2026) - fuer die Angaben hinter den Namen im Morgenfenster. Summiert
     ueber alle Schritte mit demselben Schluessel; ein Schluessel ohne gemessene Dauer fehlt und wird nicht erfunden. */
  if (p === '/api/morgen/dauern') {
    const d = dauernLesen(), r = {}, luecke = new Set();
    for (const st of MORGEN_SCHRITTE) {
      const ms = d[st.id];
      if (typeof ms === 'number' && isFinite(ms)) r[st.schluessel] = (r[st.schluessel] || 0) + ms;
      else luecke.add(st.schluessel);
    }
    /* Fehlt einem Haken die Messung eines seiner Schritte, waere die Summe zu klein - dann lieber keine Zahl. */
    for (const k of luecke) delete r[k];
    return jsonAntwort(res, r);
  }
  /* WELCHES WHISPER-MODELL DIESER RECHNER HAT (Caspar_D, 22.12.2026: Namen vom Rechner ablesen) - dieselbe Suche wie
     bin/whisper.js (large-v3, sonst large-v3-turbo oder medium); null, wenn keins liegt. */
  if (p === '/api/morgen/whisper-modell') {
    let name = null;
    try { const m = require('../bin/whisper.js').wo().modell; if (m) name = path.basename(m).replace(/^ggml-|\.bin$/g, ''); } catch (e) {}
    return jsonAntwort(res, { name });
  }
  if (p === '/api/morgen/ernte-stand') {
    /* jeGeliefert: war das Lesezeichen schon einmal da? Nachgesehen an Daten, die NUR mit Anmeldung zu haben
       sind (Caspar_D, 24.10.2026: „kann man nicht einfach schauen, ob typische Daten im Archiv liegen"):
       der Download-Stand aus Sunos Abrechnung, wer geherzt hat, wer folgt, private Titel. Daran haengt, ob
       der Lesezeichen-Kasten im Morgenfenster auffaellig orange oder ruhig steht. */
    const lib = (f) => { try { return fs.statSync(path.join(WURZEL, 'library', f)).size > 0; } catch (e) { return false; } };
    const kat = katalogHolen();
    const jeGeliefert = ['kontingent.json', 'liker-verlauf.ndjson', 'beobachter-verlauf.ndjson'].some(lib)
      || !!(kat && Object.values(kat.songs || {}).some((x) => x && x.oeffentlich === false && !x.fremd));
    try {
      const ordner = path.join(WURZEL, 'library', 'roh');
      const ernten = fs.readdirSync(ordner).filter(f => /^profil-.*\.json$/.test(f)).sort();
      if (!ernten.length) return jsonAntwort(res, { vorhanden: false, jeGeliefert });
      const mt = fs.statSync(path.join(ordner, ernten[ernten.length - 1])).mtimeMs;
      return jsonAntwort(res, { vorhanden: true, jeGeliefert: true, minuten: Math.round((Date.now() - mt) / 60000), datei: ernten[ernten.length - 1] });
    } catch (e) { return jsonAntwort(res, { vorhanden: false, jeGeliefert }); }
  }

  if (p === '/api/morgen/stand') return jsonAntwort(res, morgenStand(u.searchParams.get('spr')));

  /* ================================================================
     TON VOM LESEZEICHEN ENTGEGENNEHMEN

     Am 11.09.2026 gemessen, und es aendert den ganzen Weg: ein Song,
     der einmal freigeschaltet ist, laesst sich beliebig oft und in
     allen drei Formaten abrufen, ohne dass der Guthabenzaehler sich
     bewegt. Und die signierte S3-Adresse antwortet dem Browser mit
     CORS-Freigabe - das Lesezeichen kann die Datei also selbst laden.

     Damit braucht es keinen eigenen Zugang fuer den Server (den gibt es
     nicht und soll es nicht geben, siehe docs/suno/WEGE.md). Der Weg ist:

       Lesezeichen  GET /api/download/clip/<id>?format=…   mit Token
                    laedt die Bytes von S3
                    POST hierher, Rohbytes im Rumpf
       Server       prueft die Signatur GEGEN DIE ID und legt ab

     DIE REIHENFOLGE IM HAUS (Caspar_D, 11.09.2026):
       1. was auf der Platte liegt   bin/uebernehmen.js, kostet nichts
       2. was freigeschaltet ist     dieser Weg, kostet nichts
       3. was ein Guthaben verlangt  entscheidet ein Mensch, nie ein Skript

     Was hier NICHT passiert: nichts wird bei Suno ausgeloest, was Geld
     kostet. Dieser Weg nimmt nur entgegen. */

  /* Was fehlt? Das Lesezeichen fragt zuerst, damit es nur das holt, was
     wirklich gebraucht wird - und nur, was freigeschaltet ist. */
  if (p === '/api/ton/fehlt') {
    const k = katalogHolen();
    if (!k) { res.writeHead(503); return res.end('Kein Katalog'); }
    const ausfall = tonAusfallLesen(), jetzt = Date.now();
    const fehlt = [], unklar = [];
    /* Was zurueckgehalten wird, wird gesagt - sonst meldet das Lesezeichen
       "alle Dateien sind da", waehrend Dateien nur auf ihren Versuch warten. */
    const wartet = { anzahl: 0, ab: null };
    let gesperrt = 0;
    for (const s of Object.values(k.songs || {})) {
      if (!s || !s.id || s.fremd || s.imPapierkorb) continue;
      /* Suno sagt selbst, dass der Download gesperrt ist
         (download_disabled_reason, im Bestand nur 'remix_contest'). Ein
         Unlock aendert daran nichts - pollen waere nur Warten.
         is_remix allein sagt dagegen nichts ueber den Download: im
         Bestand des Entwicklers liegen alle 154 Remixe mit WAV und MP3.
         Was davon bei Suno trotzdem nicht zu bekommen ist, faengt das
         Ausfallgedaechtnis (tonAusfallWartet). */
      const d = path.join(SONGS, s.id);
      if (s.freischaltSperre) {
        if (!fs.existsSync(path.join(d, 'audio.mp3')) || !fs.existsSync(path.join(d, 'audio.wav'))) gesperrt++;
        continue;
      }
      const tot = ausfall[s.id] || {};
      for (const f of ['mp3', 'wav']) {
        if (fs.existsSync(path.join(d, 'audio.' + f)) || !tonAusfallWartet(tot[f], jetzt)) continue;
        wartet.anzahl++;
        const bis = tonAusfallBis(tot[f]);
        if (!wartet.ab || bis < Date.parse(wartet.ab)) wartet.ab = new Date(bis).toISOString();
      }
      const ohneMp3 = !fs.existsSync(path.join(d, 'audio.mp3')) && !tonAusfallWartet(tot.mp3, jetzt);
      const ohneWav = !fs.existsSync(path.join(d, 'audio.wav')) && !tonAusfallWartet(tot.wav, jetzt);
      if (!ohneMp3 && !ohneWav) continue;
      const eintrag = { id: s.id, titel: s.titel || '', mp3: !ohneMp3, wav: !ohneWav };
      /* Freigeschaltet: holen. Unbekannt: erst bei Suno nachsehen, das
         kostet nichts. Ausdruecklich false: liegen lassen - dafuer
         muesste jemand ein Guthaben ausgeben, und das entscheidet
         kein Skript. */
      if (s.freigeschaltet === true) fehlt.push(eintrag);
      else if (s.freigeschaltet !== false) unklar.push(eintrag);
    }
    return jsonAntwort(res, { fehlt, unklar, wartet, gesperrt });
  }

  /* Download ging nicht (Remix fremder Titel, not_available, Timeout).
     Naechster Lauf soll dieselben 25 nicht wieder 12 Minuten pollen -
     aber nach der Wartezeit (tonAusfallWartet) wird wieder gefragt. */
  if (p === '/api/ton/ausfall' && req.method === 'POST') {
    if (!vonSuno) { res.writeHead(403); return res.end(); }
    let roh = '';
    req.on('data', (s) => { roh += s; if (roh.length > 65536) req.destroy(); });
    return req.on('end', () => {
      let neu = null;
      try { neu = JSON.parse(roh); } catch (e) {}
      if (!neu || typeof neu !== 'object') { res.writeHead(400); return res.end(); }
      const id = String(neu.id || '').toLowerCase();
      const format = String(neu.format || '').toLowerCase();
      if (!/^[0-9a-f-]{36}$/.test(id) || (format !== 'mp3' && format !== 'wav')) {
        res.writeHead(400); return res.end();
      }
      const alt = tonAusfallLesen();
      const ein = Object.assign({}, alt[id] && typeof alt[id] === 'object' ? alt[id] : {});
      const vorher = ein[format] && typeof ein[format] === 'object' ? ein[format] : {};
      /* Eintrag ohne Zaehler (erste Fassung vom 07.10.) gilt als ein Versuch. */
      const bisher = ein[format] ? Math.max(1, Math.floor(Number(vorher.versuche)) || 1) : 0;
      const versuche = bisher + 1;
      ein[format] = { grund: String(neu.grund || 'kein_link').slice(0, 80), am: new Date().toISOString(), versuche };
      alt[id] = ein;
      try { tonAusfallSchreiben(alt); } catch (e) { res.writeHead(500); return res.end(); }
      return jsonAntwort(res, { gemerkt: true, versuche });
    });
  }

  /* Was das Lesezeichen bei Suno ueber den Freischaltstand erfahren
     hat, hier ablegen. Sonst fragt es jeden Morgen dieselben
     dreihundert Titel neu - und der Katalog erfaehrt es nie, weil das
     Feld in den Rohdaten der Ernte gar nicht vorkommt.

     Eigene Datei statt Katalogschreiben: den Katalog baut
     bin/aufbereiten.js, und zwei Schreiber auf einer Datei sind ein
     Fehler, der erst spaeter auffaellt. aufbereiten.js liest diese
     Datei als zusaetzliche Quelle. */
  if (p === '/api/ton/stand' && req.method === 'POST') {
    if (!vonSuno) { res.writeHead(403); return res.end(); }
    let roh = '';
    req.on('data', (s) => { roh += s; if (roh.length > 1024 * 1024) req.destroy(); });
    return req.on('end', () => {
      let neu = null;
      try { neu = JSON.parse(roh); } catch (e) {}
      if (!neu || typeof neu !== 'object') { res.writeHead(400); return res.end('kein Stand'); }
      const datei = path.join(LIB, 'freischaltstand.json');
      let alt = {};
      try { alt = JSON.parse(fs.readFileSync(datei, 'utf8')); } catch (e) {}
      let gezaehlt = 0;
      for (const [id, wert] of Object.entries(neu)) {
        if (!/^[0-9a-f-]{36}$/i.test(id) || typeof wert !== 'boolean') continue;
        /* Ein Unlock ist dauerhaft (11.09.2026 gemessen) - ein true
           wird nie wieder zu false. */
        if (alt[id] === true && wert === false) continue;
        if (alt[id] !== wert) { alt[id] = wert; gezaehlt++; }
      }
      try {
        fs.mkdirSync(LIB, { recursive: true });
        fs.writeFileSync(datei, JSON.stringify(alt, null, 1));
      } catch (e) { res.writeHead(500); return res.end('nicht geschrieben'); }
      return jsonAntwort(res, { gemerkt: Object.keys(alt).length, neu: gezaehlt });
    });
  }

  /* DAS ORDNERFENSTER DES BROWSERS (Docker, Handy, Heimnetz - ueberall, wo
     der Server kein Fenster oeffnen kann). Die Seite liest die Dateien
     selbst; der Server sieht den Ordner nie.
     POST /api/ton/kennung?format=mp3|wav   die ersten 64 KB einer Datei:
          wem gehoert sie, und fehlt sie hier?
     POST /api/ton/datei?format=mp3|wav     die ganze Datei: ablegen, wenn
          die Kennung im Kopf einen Titel des Katalogs nennt, der sie braucht.
     Die Kennung bestimmt bin/suno-signatur.js - dieselbe Pruefung wie beim
     Einlesen aus einem Ordner und beim Lesezeichen, keine zweite im Browser. */
  if ((p === '/api/ton/kennung' || p === '/api/ton/datei') && req.method === 'POST') {
    if (!eigeneSeite(req) || !/^application\/octet-stream/i.test(req.headers['content-type'] || ''))
      return jsonAntwort(res, { fehler: 'nur von der eigenen Seite' }, 403);
    const format = String(u.searchParams.get('format') || '').toLowerCase();
    if (format !== 'mp3' && format !== 'wav') return jsonAntwort(res, { fehler: 'Format mp3 oder wav' }, 400);
    const nurKopf = p === '/api/ton/kennung';
    const deckel = nurKopf ? 2 * signatur.FENSTER : TON_DECKEL;
    const teile = [];
    let gesamt = 0, abgebrochen = false;
    req.on('data', (s) => {
      gesamt += s.length;
      if (gesamt > deckel) { abgebrochen = true; req.destroy(); return; }
      teile.push(s);
    });
    return req.on('end', () => {
      if (abgebrochen) return jsonAntwort(res, { angenommen: false, grund: 'zu gross' }, 413);
      const bytes = Buffer.concat(teile);
      const id = signatur.ausPuffer(bytes.subarray(0, signatur.FENSTER));
      const k = katalogHolen();
      const song = id && k && k.songs ? k.songs[id] : null;
      const da = id ? fs.existsSync(path.join(SONGS, id, 'audio.' + format)) : false;
      if (nurKopf) return jsonAntwort(res, { id: id || null, imKatalog: !!song, titel: song ? song.titel || '' : '', da });
      if (!id) return jsonAntwort(res, { angenommen: false, grund: 'keine Suno-Kennung' });
      if (!song) return jsonAntwort(res, { angenommen: false, grund: 'Titel nicht im Katalog' });
      if (bytes.length < 1024) return jsonAntwort(res, { angenommen: false, grund: 'zu klein' });
      return jsonAntwort(res, tonAblegen(id, format, bytes, song.titel));
    });
  }

  /* Die Bytes entgegennehmen. Sechs Sperren, dieselbe Strenge wie in
     bin/uebernehmen.js - und eine davon ist die wichtigste: die Datei
     muss SELBST sagen, zu welchem Song sie gehoert. */
  const tonWeg = p.match(/^\/api\/ton\/([0-9a-f-]{36})\/(mp3|wav)$/i);
  if (tonWeg && req.method === 'POST') {
    if (!vonSuno) { res.writeHead(403); return res.end(); }
    const id = tonWeg[1].toLowerCase(), format = tonWeg[2].toLowerCase();
    const k = katalogHolen();
    const song = k && k.songs && k.songs[id];
    if (!song) { res.writeHead(404); return res.end('Song nicht im Katalog'); }

    if (fs.existsSync(path.join(SONGS, id, 'audio.' + format))) return jsonAntwort(res, { angenommen: false, grund: 'liegt schon da' });

    const teile = [];
    let gesamt = 0, abgebrochen = false;
    req.on('data', (s) => {
      gesamt += s.length;
      if (gesamt > TON_DECKEL) { abgebrochen = true; req.destroy(); return; }
      teile.push(s);
    });
    return req.on('end', () => {
      if (abgebrochen) { res.writeHead(413); return res.end('zu gross'); }
      const bytes = Buffer.concat(teile);
      if (bytes.length < 1024) return jsonAntwort(res, { angenommen: false, grund: 'zu klein' });

      /* DIE SIGNATUR ENTSCHEIDET, NICHT DIE ADRESSE. Wer den Weg ruft,
         koennte sich irren oder etwas anderes schicken; die Datei
         selbst kann nicht luegen. */
      const drin = signatur.ausPuffer(bytes.subarray(0, signatur.FENSTER));
      if (drin !== id) {
        return jsonAntwort(res, { angenommen: false,
          grund: drin ? `Signatur nennt ${drin.slice(0, 8)}, erwartet ${id.slice(0, 8)}` : 'keine Suno-Signatur' });
      }

      return jsonAntwort(res, tonAblegen(id, format, bytes, song.titel));
    });
  }

  if (p === '/api/morgen/neue') return jsonAntwort(res, { ids: morgen.neueIds || [] });

  /* Liegen Rohdaten, die juenger sind als der Katalog? Dann wurde nach
     dem letzten 'Uebernehmen' noch geholt, aber nicht eingepflegt. Das
     Lesezeichen fragt das als allererstes und bietet an, erst das zu
     uebernehmen - sonst holt man munter weiter und wundert sich, warum
     der Analyzer nichts davon sieht. Gezaehlt wird nach Art, die
     Zeiten aus den Dateinamen. */
  if (p === '/api/morgen/unverarbeitet') return jsonAntwort(res, unverarbeitetZaehlen());

  /* Welche Songs haben schon Schlaege/Abschnitte/Wellenstufen - laut
     ROHDATEN, nicht laut Katalog. Der Katalog weiss es erst nach dem
     Neubau; bis dahin hielte das Lesezeichen alles fuer fehlend und
     holte 108 MB ein zweites Mal. Gelesen werden nur die Schluessel
     der timing-Dateien, nicht ihr Inhalt. */
  if (p === '/api/morgen/timing-vorhanden') {
    const ordner = path.join(WURZEL, 'library', 'roh');
    const hat = { schlaege: new Set(), abschnitte: new Set(), wellenStufen: new Set() };
    let dateien = [];
    try { dateien = fs.readdirSync(ordner).filter(f => /^timing-.*\.json$/.test(f)); } catch (e) {}
    for (const f of dateien) {
      try {
        const d = JSON.parse(fs.readFileSync(path.join(ordner, f), 'utf8'));
        for (const [id, t] of Object.entries(d.songs || d)) {
          if (!t || typeof t !== 'object') continue;
          /* Beipack der Ernte, keine Song-Id: __zeitprobe traegt die
             Wort-Zeitmarken, __holstand seit dem 16.09.2026 die
             Statusmeldungen der Abrufe. Was hier als Song gelesen
             wuerde, waere eine erfundene Id in der Vorhanden-Liste. */
          if (id.startsWith('__')) continue;
          if (Array.isArray(t.schlaege) && t.schlaege.length) hat.schlaege.add(id);
          /* 'complete' IST KEIN INHALT. Dieselbe Messlatte wie beim
             Ernten (browser/morgens.js) und beim Uebernehmen
             (bin/aufbereiten.js): ohne peak_times und segment_labels
             kann die Buehne mit dem Objekt nichts anfangen, und
             "vorhanden" waere eine Behauptung, die den Titel fuer immer
             von der Fehlt-Liste nimmt. */
          if (t.abschnitte && Array.isArray(t.abschnitte.peak_times) && t.abschnitte.peak_times.length
              && Array.isArray(t.abschnitte.segment_labels) && t.abschnitte.segment_labels.length)
            hat.abschnitte.add(id);
          if (Array.isArray(t.wellenStufen) && t.wellenStufen.length) hat.wellenStufen.add(id);
        }
      } catch (e) {}
    }
    return jsonAntwort(res, { schlaege: [...hat.schlaege], abschnitte: [...hat.abschnitte],
                              wellenStufen: [...hat.wellenStufen] });
  }

  /* Der letzte Vergleich als Daten - sammeln.js legt ihn ab. */
  if (p === '/api/morgen/vergleich') {
    const f = path.join(WURZEL, 'library', 'letzter-vergleich.json');
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    return jsonAntwort(res, JSON.parse(fs.readFileSync(f, 'utf8')));
  }

  /* Die Kommentare eines Songs - aus reaktionen.ndjson, zur Anzeige.
     Kommentare mit ihren Antworten darunter, je Kommentar der juengste
     Stand (die Datei traegt bei Aenderung eine neue Zeile; gezeigt wird
     die letzte). Geloeschte bleiben - mit dem Datum, an dem wir sie
     zuletzt sahen. Die Datei wird je Aufruf gelesen; bei 800 Zeilen
     sind das Millisekunden. Waechst sie auf Zehntausende, gehoert ein
     Index her. */
  if (p === '/api/liker/stand') return jsonAntwort(res, likerStand());

  /* Die Reaktionen eines Titels als Funktion: /api/kommentare/<id> liefert sie, und die Buendelabfrage
     /api/song/<id>/alles nimmt dieselbe Rechnung mit (12.12.2026), statt eine zweite zu fuehren. */
  const reaktionenFuer = (id) => {
    const kommentare = new Map(), antworten = new Map();
    const reaktionen = [], kommentarLikes = [];
    for (const e of reaktionenLesen()) {                             // Stromzeilen je Suno-ID im juengsten Stand
      if (e.song !== id) continue;
      if (e.art === 'kommentar') kommentare.set(e.id, e);          // juengster Stand gewinnt
      else if (e.art === 'antwort') antworten.set(e.id, e);
      else if (e.art === 'clip_like') reaktionen.push(e);
      else if (e.art === 'comment_like') kommentarLikes.push(e);
    }
    const liste = [...kommentare.values()].sort((a, b) => (b.am || '').localeCompare(a.am || ''));
    /* Wer hat einen Kommentar geliked? Der Strom nennt den Kommentar
       nicht per ID, sondern mit den ersten Zeichen seines Textes
       ('Wunderschoen geworden...'). Zugeordnet wird ueber diesen Anfang
       - bei eigenen Kommentaren UND Antworten, denn geliked wird beides. */
    const anfang = t => (t || '').replace(/\.\.\.$/, '').trim().slice(0, 18).toLowerCase();
    const alleTexte = [...kommentare.values(), ...antworten.values()];
    for (const kl of kommentarLikes) {
      /* Seit 09.09.2026 traegt die Zeile die Kommentar-ID (v2:
         content_ancillary_id, v3: comment_id in der Ziel-URL) - dann ist
         die Zuordnung sicher. Aeltere Zeilen: ueber den Textanfang. */
      let ziel = kl.kommentarId ? alleTexte.find(k => k.id === kl.kommentarId) : null;
      const a = anfang(kl.text);
      if (!ziel && !a) continue;
      if (!ziel) ziel = alleTexte.find(k => anfang(k.text).startsWith(a) || a.startsWith(anfang(k.text)));
      if (!ziel) continue;
      (ziel.geliktVon = ziel.geliktVon || []).push({ von: (kl.von||[])[0], name: (kl.namen||[])[0], am: kl.am });
    }
    for (const k of liste) {
      k.antworten = [...antworten.values()].filter(w => w.kommentar === k.id)
                      .sort((a, b) => (a.am || '').localeCompare(b.am || ''));
    }
    /* Dazu der Zaehlerverlauf aus dem Katalog - aufbereiten.js schreibt
       je Tag einen Stand, nur bei Aenderung. */
    const kat = katalogHolen();
    const song = kat && kat.songs && kat.songs[id];
    return { song: id, kommentare: liste, anzahl: liste.length,
      antworten: antworten.size,
      likes: reaktionen.filter(e => e.art === 'clip_like')
               .sort((a, b) => (b.am || '').localeCompare(a.am || '')),
      liker: likerMitZeiten(id, reaktionen.filter(e => e.art === 'clip_like')),
      verlauf: (song && song.zaehlerVerlauf) || [],
      /* 'gesehen' der juengsten Zeile je Art: Alles, was nach dem letzten
         Oeffnen des Fensters dazukam, gilt als ungelesen. Was zuletzt
         geoeffnet wurde, merkt sich der Browser; der Server sagt nur,
         wann jede Reaktion bei uns ankam. */
    };
  };
  if (p.startsWith('/api/kommentare/')) {
    const id = p.slice('/api/kommentare/'.length);
    if (!/^[0-9a-f-]{36}$/.test(id)) { res.writeHead(400); return res.end(); }
    return jsonAntwort(res, reaktionenFuer(id));
  }

  /* ----------------------------------------------------------------
     Die Community ueber ALLE Songs: wer hat wo reagiert, wer folgt.
     Eine Antwort fuer das ganze Archiv - die Datei ist klein genug,
     um je Aufruf gelesen zu werden.
  ---------------------------------------------------------------- */
  if (p === '/api/community') {
    const leute = new Map();          // handle -> { name, avatar, kommentare:[], likes:[], antworten:[] }
    const follower = [];
    /* Reaktionen auf EIGENE Kommentare unter FREMDEN Songs - Likes und
       Antworten dort. Suno schickt sie als Benachrichtigung, sie sind
       seine Aktivitaet, aber sie gehoeren nicht ins Song-Fenster und
       nicht in die Spur einer Person durch SEIN Archiv. (Caspar_D,
       20.08.2026: "wie kommt dieser fremde Kommentar hierher".)
       Eigener Block im Profil. */
    const k = katalogHolen();
    const eigene = new Set(Object.keys((k && k.songs) || {}));
    const auswaerts = [];
    /* DER EIGENE HANDLE IST KEINE PERSON DER GEMEINSCHAFT (Caspar_D, 06.10.2026: „die Selbstzählung
       sollte auch im KlangTresor bereinigt sein"). Herzen filterten ihn schon (Gegenleser
       09.09.2026), Kommentare und Antworten nicht: im eigenen Archiv stand man selbst mit 14
       Kommentaren und 295 Antworten unter den Leuten - im Profil und im Groupieschaum. Jetzt
       gilt es hier, wo jede Person angelegt wird, fuer alle Wege. */
    const wer = (h, name, avatar) => {
      if (!h || String(h).toLowerCase() === eigenerHandle) return null;
      if (!leute.has(h)) leute.set(h, { handle: h, name: name || h, avatar: avatar || '',
                                        kommentare: [], antworten: [], likes: [], zuletzt: '' });
      const l = leute.get(h);
      if (name && !l.name) l.name = name;
      if (avatar && !l.avatar) l.avatar = avatar;
      return l;
    };
    const gesehenKomm = new Set(), herzJeSong = new Map();
    /* Eine Regel fuer alles: der eigene Handle zaehlt nirgends als
       Herz (Gegenleser 09.09.2026 - vorher nur bei den Listen gefiltert).
       Beobachter-Stand vorab, damit folgtMir aus der Beobachterliste
       kommt: der Liker-Weg liefert is_following_viewer immer false. */
    const eigenerHandle = String((k && k.profil && k.profil.handle) || (k && k.handle) || '').toLowerCase();
    const bs = beobachterLesen();
    const folgen = new Set(bs ? bs.follower.map(p => p.handle) : []);
    /* Ein Mensch herzt einen Titel EINMAL. Der Strom nennt dieselbe
       Person fuer denselben Titel aber zweimal, wenn Suno sie erst einzeln
       und spaeter im Buendel meldet (Gegenleser: 2 Faelle). Schluessel
       handle|song; die Einzelzeile (genaue Zeit) schlaegt das Buendel. */
    const bekanntesHerz = new Map();          // handle|song -> Herz-Eintrag
    {
      for (const e of reaktionenLesen()) {                           // Stromzeilen je Suno-ID im juengsten Stand
        if (e.art === 'kommentar' || e.art === 'antwort') {
          if (gesehenKomm.has(e.id)) continue;        // juengster Stand zaehlt einmal
          gesehenKomm.add(e.id);
          const l = wer(e.von, e.name, e.avatar);
          if (!l) continue;
          (e.art === 'kommentar' ? l.kommentare : l.antworten)
            .push({ song: e.song, songTitel: e.songTitel, am: e.am, text: e.text, likes: e.likes });
          if (e.am > l.zuletzt) l.zuletzt = e.am;
        } else if (e.art === 'clip_like') {
          if (e.song) { if (!herzJeSong.has(e.song)) herzJeSong.set(e.song, []); herzJeSong.get(e.song).push(e); }
          const einzeln = (e.von || []).length === 1 && (e.anzahl || 1) === 1;
          (e.von || []).forEach((h, i) => {
            if (!h || h.toLowerCase() === eigenerHandle) return;
            const key = h + '|' + e.song, alt = bekanntesHerz.get(key);
            if (alt) { if (einzeln && alt.quelle === 'buendel') { alt.am = e.am; alt.quelle = 'benachrichtigung'; } return; }
            const l = wer(h, (e.namen || [])[i]);
            if (!l) return;
            const herz = { song: e.song, songTitel: e.songTitel, am: e.am, quelle: einzeln ? 'benachrichtigung' : 'buendel' };
            l.likes.push(herz); bekanntesHerz.set(key, herz);
            if (e.am > l.zuletzt) l.zuletzt = e.am;
          });
        } else if (e.art === 'follow') {
          (e.von || []).forEach((h, i) => follower.push({ handle: h, name: (e.namen || [])[i] || h, am: e.am }));
        } else if ((e.art === 'comment_like' || e.art === 'comment_reply') && e.song && !eigene.has(e.song)) {
          auswaerts.push({ art: e.art, songTitel: e.songTitel, song: e.song, text: e.text, am: e.am,
                           von: (e.von || [])[0], name: (e.namen || [])[0] });
        }
      }
    }
    /* DIE HERZEN AUS DEN LIKER-LISTEN (seit 09.09.2026, library/liker):
       vollstaendig ueber alle Zeiten und alle eigenen Titel - der Strom
       kennt nur vier Wochen und von jedem Buendel drei Namen. Der Strom
       bleibt fuer Kommentare, Antworten, Beobachter und fuer die Zeiten;
       ein Herz, das er schon kennt (Handle + Titel), wird nicht doppelt
       gezaehlt. Das eigene Herz zaehlt nicht mit. Die Zeit einer Zeile
       aus der Liste ist, wo Suno sie hergibt, die Herz-Zeit (Seitenende),
       sonst leer - der Strom liefert sie fuer die juengeren nach. */
    let ausListen = 0, likerStand = null;
    try {
      for (const l of likerAlle()) {
        let d = l.lesen();
        if (!d || !d.song) continue;
        /* Dieselben Zeiten wie im Song-Fenster: Strom (einzeln) und Buendel */
        const mz = likerMitZeiten(d.song, herzJeSong.get(d.song) || []);
        if (mz && mz.likers) d = { ...d, likers: mz.likers };
        const s = k && k.songs && k.songs[d.song];
        if (d.abgerufenAm && (!likerStand || d.abgerufenAm > likerStand)) likerStand = d.abgerufenAm;
        for (const p of d.likers || []) {
          if (!p.handle || p.handle.toLowerCase() === eigenerHandle) continue;
          if (bekanntesHerz.has(p.handle + '|' + d.song)) continue;
          const l = wer(p.handle, p.name, p.avatar); if (!l) continue;
          /* Zeit: exakt (Benachrichtigung, Seitenende), sonst das Fenster
             aus den Cursors der Suno-Seite - die Oberflaeche zaehlt ein
             Herz in einem Zeitraum, wenn sein Fenster ganz darin liegt. */
          const herz = { song: d.song, songTitel: (s && s.titel) || '', am: p.am || null, quelle: p.quelle || 'liste', liste: true,
                         zeitAb: p.zeitAb || null, zeitBis: p.zeitBis || null };
          l.likes.push(herz); bekanntesHerz.set(p.handle + '|' + d.song, herz);
          if (p.am && p.am > l.zuletzt) l.zuletzt = p.am;
          ausListen++;
        }
      }
    } catch (e) {}
    for (const l of leute.values()) l.folgtMir = folgen.has(l.handle);
    const liste = [...leute.values()].map(l => ({
      ...l, gewicht: l.kommentare.length * 3 + l.antworten.length + l.likes.length,
    })).sort((a, b) => b.gewicht - a.gewicht);
    /* Der vollstaendige Beobachterstand (Lesezeichen 2f), dazu die
       Antworten, die nur aus zwei Listen entstehen: wer folgt nicht
       zurueck, wer herzt ohne zu folgen, wer folgt und hat nie geherzt. */
    let beobachterStand = null;
    if (bs) {
      const gefolgt = new Set(bs.following.map(p => p.handle));
      const herzer = new Set([...leute.values()].filter(l => l.likes.length).map(l => l.handle));
      const neuSeit = bs.follower.filter(p => p.seit && p.seit[1] === bs.abgerufenAm);
      beobachterStand = { abgerufenAm: bs.abgerufenAm, vollstaendig: bs.vollstaendig,
        follower: bs.follower.length, following: bs.following.length,
        lautSuno: bs.lautSuno || {},
        neu: neuSeit.map(p => ({ handle: p.handle, name: p.name, seit: p.seit })),
        nichtZurueck: bs.following.filter(p => !folgen.has(p.handle)).map(p => ({ handle: p.handle, name: p.name })),
        herzenOhneFolgen: [...herzer].filter(h => !folgen.has(h)).length,
        folgenOhneHerz: bs.follower.filter(p => !herzer.has(p.handle)).length,
        followerListe: bs.follower.map(p => ({ handle: p.handle, name: p.name, folgeIch: p.folgeIch, seit: p.seit || null })) };
    }
    return jsonAntwort(res, { leute: liste, herzenAusListen: ausListen, likerStand, beobachterStand, follower:
      follower.sort((a, b) => (b.am || '').localeCompare(a.am || '')),
      auswaerts: auswaerts.sort((a, b) => (b.am || '').localeCompare(a.am || '')) });
  }

  // Welche Analysen liegen fertig vor?
  if (p === '/api/analyse') {
    return jsonAntwort(res, { fertig: analyseListe() });
  }

  if (p.startsWith('/analyse/')) {
    const rest = p.slice('/analyse/'.length);
    if (req.method === 'PUT') return analyseSchreiben(req, res, rest);
    const n = analyseName(rest);
    if (!n) { res.writeHead(400); return res.end(); }
    const ziel = path.join(ANALYSE, `${n.id}.${n.endung}`);
    if (!echtOderBehaelter(ziel)) { res.writeHead(404); return res.end(); }
    return liefere(req, res, ziel);
  }

  // Katalog - nur die schlanken Felder fürs Raster
  /* DER DATENSTAND IN ZWEI ZAHLEN - fuer die Seite, die alle 60 s
     nachsieht, ob sich etwas geaendert hat (Caspar_D, 09.09.2026: "sorge
     dafuer, dass KlangTresor das immer schoen aktuell haelt"). katalog =
     Aenderungszeit von katalog.json.gz; gemeinschaft = das Juengste von
     allem, was das Profil ohne Katalogbau aendert: Strom, Liker-Listen,
     Beobachter, Nachbarschaftsprofile und -hirschfaktoren. Nur
     statSync, keine Datei wird gelesen. */
  if (p === '/api/stand') {
    const mt = f => { try { return Math.round(fs.statSync(f).mtimeMs); } catch (e) { return 0; } };
    let likerMax = 0;
    for (const l of likerAlle()) likerMax = Math.max(likerMax, Math.round(l.stand()));
    const gemeinschaft = Math.max(mt(REAKTIONEN), mt(BEOBACHTER), likerMax,
                                  mt(path.join(WURZEL, 'library', 'community-profile.json')),
                                  mt(path.join(WURZEL, 'library', 'community-hirsch.json')));
    /* + abgelegt.json: legt jemand am Rechner einen Titel ab, laden auch offene Handys den Katalog nach */
    return jsonAntwort(res, { katalog: mt(K.KATALOG) + mt(ABGELEGT) + mt(GELOESCHT), gemeinschaft, laeuft: !!(morgen && morgen.laeuft) });
  }

  /* DER ZAEHLERVERLAUF ALLER TITEL auf einmal (fuer den „Hitstrom aller Wochen" im Profil, web/hitstrom.js) - einzeln steht
     er schon in /api/reaktionen; 327 Einzelabfragen waeren dafuer zu viel. */
  if (p === '/api/zaehlerverlauf') {
    const k = katalogHolen();
    if (!k) { res.writeHead(503); return res.end('Kein Katalog'); }
    const verlauf = {};
    for (const [id, s] of Object.entries(k.songs || {})) if (!s.fremd && Array.isArray(s.zaehlerVerlauf) && s.zaehlerVerlauf.length) verlauf[id] = s.zaehlerVerlauf;
    return jsonAntwort(res, { verlauf });
  }
  if (p === '/api/index') {
    const k = katalogHolen();
    if (!k) { res.writeHead(503); return res.end('Kein Katalog'); }
    /* Der Kachelstempel reist im Katalogkopf mit: Die Oberflaeche haengt
       ihn an jede Kachel-Adresse, damit neu gerechnete Kacheln auch
       ankommen. Siehe bin/kacheln.js - dort wird er gesetzt. */
    let kachelStand = 0, titelbild = [];
    try {
      const ks = JSON.parse(fs.readFileSync(path.join(WURZEL, 'library', 'kachel-stand.json'), 'utf8'));
      kachelStand = ks.stand || 0;
      /* Titel mit beschnittenem Titelbild (bin/kacheln.js): die Buehne
         nimmt dann titelbild.jpg statt cover.jpg. */
      titelbild = Object.keys(ks.titelbild || {}).filter(id => ks.titelbild[id]);
    } catch (e) {}
    /* Eingefroren: wann der Stick gefuellt wurde, steht in
       library/export-stand.json (schreibt bin/export.js). Die Oberflaeche
       zeigt daraus "Archiv vom ..." und blendet alles Holende aus. */
    let eingefroren = null, liste = schlankeListe;
    if (EINGEFROREN) {
      eingefroren = { seit: null, dateien: null, bytes: null, teilkopie: false, stufe: null, handle: null, anzeigename: null };
      try {
        const es = JSON.parse(fs.readFileSync(path.join(WURZEL, 'library', 'export-stand.json'), 'utf8'));
        eingefroren = { seit: es.exportiertAm || null, dateien: es.dateien ?? null, bytes: es.bytes ?? null,
                        teilkopie: !!es.teilkopie, stufe: es.stufe || null, handle: es.handle || null, anzeigename: es.anzeigename || null };
      } catch (e) {}
      /* NUR, WAS DA IST (Caspar_D, 09.09.2026: "nicht vorhandene Titel nicht
         anzeigen"). Der Export schreibt in Stufen, neueste Titel zuerst -
         ein angehaltener Stick hat 187 von 324 MP3s, und die App soll
         nicht 137 tote Titel anbieten. Also je Titel: liegt audio.mp3 da?
         324 stat auf dem Stick, deshalb 30 s gemerkt. */
      const da = eingefrorenVorhanden();
      liste = schlankeListe.filter(s => da.has(s.id));
      eingefroren.titel = liste.length;
      eingefroren.titelKatalog = schlankeListe.length;
    }
    return jsonAntwort(res, {
      version:    paketVersion(),
      eingefroren,
      kachelStand,
      titelbild,
      erstelltAm: k.erstelltAm,
      anzahl:     liste.length,
      spielzeit:  k.spielzeit || null,
      zeitraum:   k.zeitraum  || null,
      profil:     k.profil    || null,
      /* Ob der Ton da ist, sagt das Dateisystem, nicht der Katalog - der
         Katalog kennt die Datei nicht, die gestern per Ordner hereinkam.
         Die Seite braucht es fuer den Hinweis „Titel da, Ton fehlt". */
      songs:      liste.map((s) => {
        const d = path.join(SONGS, s.id);
        return { ...s, hatMp3: fs.existsSync(path.join(d, 'audio.mp3')), hatWav: fs.existsSync(path.join(d, 'audio.wav')) };
      }),
      /* Die Analyse-Skalare je Song, aus bin/analyse-index.js. 77 KB fuer
         321 Songs. Damit sortiert die Albumseite nach BPM, Lautheit,
         Dynamik, Tonart - ohne die 3 GB Ablage anzufassen. */
      analyse:    analyseIndexHolen(),
      // Playlists ungekürzt: Sie tragen die Reihenfolge und die
      // Einträge fremder Songs, die es im Songteil gar nicht gibt.
      playlists:  k.playlists ? Object.values(k.playlists) : [],
      /* TARJAS WUNSCH (17.11.2026): Playlists, deren Titel in der
         Standardsicht mitlaufen, obwohl Suno sie nicht oeffentlich zeigt.
         „sie hat mehrere -zig songs, von denen sie einige gern hoert, die
         aber nicht oeffentlich sind. Sie will aber nicht alle privaten im
         Filter erlauben" - also eine Auswahl, keine Pauschale.

         DIE REGEL BLEIBT HEIL (Caspar_D: „bilde nur ab was Suno auch
         zeigt"): der Titel bleibt als privat gekennzeichnet, die
         Schattenmarkierung steht weiter. Es wird nichts behauptet, es wird
         nur nicht mehr weggefiltert, was die Besitzerin sehen will.

         IM INDEX statt in einer eigenen Abfrage: beide Ladewege der
         Oberflaeche bekommen sie damit ohne Zutun, und im Archiv gilt sie
         genauso - konfig.json reist beim Export mit. */
      zeigeListen: (() => { try { const z = konfigLesen().zeigeListen; return Array.isArray(z) ? z : []; } catch (e) { return []; } })(),
    });
  }

  /* EQ-Profile (bin/eq-profil.js): 8-Band-Klangprofil je Song plus
     Sammlungsmittel - die Datengrundlage der Tonstudioseite. */
  /* Scan starten (23.08.): erst der laufende Song, dann alle ohne Eintrag - ein Lauf zur Zeit */
  if (p === '/api/stoerfrequenz/start' && req.method === 'POST') {
    let roh = ''; req.on('data', c => { roh += c; if (roh.length > 4096) req.destroy(); });
    req.on('end', () => {
      let d = null; try { d = JSON.parse(roh); } catch (e) {}
      const id = d && /^[0-9a-f-]{36}$/.test(d.id) ? d.id : null;
      if (global.stoerLauf) return jsonAntwort(res, { ok: true, laeuft: true });
      const cp = require('node:child_process');
      const start = (args) => { const k = cp.spawn(process.execPath, ['bin/stoerfrequenz.js', ...args], { cwd: WURZEL, stdio: 'ignore' });
        k.on('error', () => { global.stoerLauf = false; }); return k; };
      global.stoerLauf = true;
      const k1 = id ? start([id]) : null;
      const weiter = () => { const k2 = start([]); k2.on('close', () => { global.stoerLauf = false; }); };
      if (k1) k1.on('close', weiter); else weiter();
      jsonAntwort(res, { ok: true, laeuft: true });
    });
    return;
  }
  /* Stoerfrequenzen je Song (bin/stoerfrequenz.js) - Vorschlaege fuer die Kerbe */
  if (p === '/api/stoerfrequenzen') {
    const f = path.join(WURZEL, 'library', 'stoerfrequenzen.json');
    if (!fs.existsSync(f)) return jsonAntwort(res, { stand: null, songs: {} });
    return liefere(req, res, f);
  }
  /* Was in den Stems steht: Huellkurven je Spur, Tonart, Stimmlage.
     Kommt aus bin/toene.js und braucht die Stems aus bin/stems.js. */
  /* Was Whisper gehoert hat - der Volltext EINES Songs.
     Bis heute war dieses Feld toter Bestand: die Datei traegt fuer 256
     Songs rund 440.000 Zeichen gehoerten Text, herausgereicht wurde
     davon nie etwas (nur die Zeitmarken, weiter unten in /api/zeitprobe).
     Tarja wollte ihn sehen - sie untertitelt ihre Streams mit demselben
     Modell, und auf ihren Wunsch hin ist Whisper hier ueberhaupt
     eingezogen (docs/suno/WHISPER.md).

     Wie die Notenzonen: Sammeldatei einmal lesen, nach Zeitstempel
     halten, songweise ausliefern. Die 2,2 MB sollen nicht bei jedem
     Songwechsel durch den Parser. */
  if (p.startsWith('/api/whisper/')) {
    const id = p.slice('/api/whisper/'.length);
    if (!/^[0-9a-f-]{36}$/i.test(id)) { res.writeHead(400); return res.end(); }
    const f = path.join(WURZEL, 'library', 'whisper.ndjson');
    if (!fs.existsSync(f)) return jsonAntwort(res, null);
    try {
      const stand = fs.statSync(f).mtimeMs;
      if (!whisperSpeicher || whisperSpeicher.stand !== stand) {
        const nach = {};
        for (const z of fs.readFileSync(f, 'utf8').split('\n')) {
          if (!z.trim()) continue;
          try { const e = JSON.parse(z); if (e.id) nach[e.id] = e; } catch (x) {}
        }
        whisperSpeicher = { stand, daten: nach };
      }
      const e = whisperSpeicher.daten[id];
      if (!e) return jsonAntwort(res, null);
      /* Ohne die Wortliste - die ist gross und hat mit dem Text nichts
         zu tun; wer Zeitmarken braucht, nimmt /api/zeitprobe. */
      return jsonAntwort(res, {
        text: e.text || '', sprache: e.sprache || null, modell: e.modell || null,
        stand: e.stand || null, dauer: e.dauer || null,
        worte: Array.isArray(e.worte) ? e.worte.length : 0,
        abgeglichen: e.abgeglichen || 0,
        schleife: !!e.schleife, instrumental: !!e.instrumental });
    } catch (e) { return jsonAntwort(res, null); }
  }

  /* Die Notenzonen EINES Songs, herausgeschnitten aus der Sammeldatei.
     Sammeldatei, weil exFAT hier 1 MB Blockgroesse hat und 321 kleine
     Dateien 321 MB belegen wuerden. Songweise ausgeliefert, weil der
     Browser sonst 20 MB laedt, um 65 KB zu benutzen.
     Die Datei wird einmal gelesen und gehalten; ihr Zeitstempel sagt,
     wann neu gelesen werden muss. */
  if (p.startsWith('/api/notenzonen/')) {
    const id = p.slice('/api/notenzonen/'.length);
    if (!/^[0-9a-f-]{30,}$/i.test(id)) { res.writeHead(400); return res.end(); }
    const f = path.join(WURZEL, 'library', 'notenzonen.json');
    if (!fs.existsSync(f)) return jsonAntwort(res, null);
    try {
      const stand = fs.statSync(f).mtimeMs;
      if (!zonenSpeicher || zonenSpeicher.stand !== stand)
        zonenSpeicher = { stand, daten: JSON.parse(fs.readFileSync(f, 'utf8')).songs || {} };
      return jsonAntwort(res, zonenSpeicher.daten[id] || null);
    } catch (e) { return jsonAntwort(res, null); }
  }
  /* DIE BEREINIGTE LYRIK EINES SONGS (bin/lyrik.js, 07.09.2026).
     Sammeldatei wie bei den Notenzonen - 239 einzelne Dateien waeren auf
     exFAT 239 MB, die Datei selbst ist 1 MB. Songweise ausgeliefert,
     weil der Browser sonst alles laedt, um einen Text zu zeigen.

     Sunos Daten bleiben unberuehrt (Caspar_D: "nichts, was von suno
     kommt sollte veraendert werden") - `lyrics` und `worte` im Katalog
     ruehrt niemand an, das hier ist eine zweite Auskunft daneben.
     Songs, die das Verfahren zurueckgestellt hat, antworten mit null;
     die Lasche erscheint dann gar nicht erst. */
  if (p.startsWith('/api/lyrik/')) {
    const id = p.slice('/api/lyrik/'.length);
    if (!/^[0-9a-f-]{30,}$/i.test(id)) { res.writeHead(400); return res.end(); }
    const f = path.join(WURZEL, 'library', 'lyrik.json');
    if (!fs.existsSync(f)) return jsonAntwort(res, null);
    try {
      const stand = fs.statSync(f).mtimeMs;
      if (!lyrikSpeicher || lyrikSpeicher.stand !== stand) {
        const d = JSON.parse(fs.readFileSync(f, 'utf8'));
        lyrikSpeicher = { stand, daten: d.lieder || {}, verfahren: d.verfahren || '',
                          unsicher: new Map((d.unsicher || []).map(u => [u.id, u])) };
      }
      const e = lyrikSpeicher.daten[id];
      if (!e) {
        const u = lyrikSpeicher.unsicher.get(id);
        /* Warum nichts da ist, ist eine Auskunft wert - sonst sieht es
           aus, als haette niemand gerechnet. */
        return jsonAntwort(res, u ? { zurueckgestellt: true, grund: u.grund } : null);
      }
      return jsonAntwort(res, Object.assign({ verfahren: lyrikSpeicher.verfahren }, e));
    } catch (e) { return jsonAntwort(res, null); }
  }

  /* Die oeffentlichen Profilzahlen der Leute, die hier vorkommen -
     geholt von bin/community-profile.js. Dient dem Einordnen der eigenen
     Zahlen; ohne Vergleich sagt ein Hirschfaktor von 22 nichts.
     (Caspar_D, 26.08.2026: "wo stehen meine follower, liker".) */
  if (p === '/api/community-profile') {
    const f = path.join(WURZEL, 'library', 'community-profile.json');
    if (!fs.existsSync(f)) return jsonAntwort(res, { stand: null, leute: {} });
    return liefere(req, res, f);
  }
  /* NACHBARSCHAFT AUFFRISCHEN (Caspar_D, 26.08.2026: "Zahlen updaten
     sollte man mit einem Knopf aus dem Community panel machen können,
     das Ding läuft aber im Hintergrund").

     Zwei Laeufe hintereinander: erst die Profilzahlen, dann die
     Hirschfaktoren - der zweite liest die Liste des ersten. Sie laufen
     losgeloest weiter, auch wenn die Seite zugemacht wird; der Stand
     steht in /api/community-stand.

     ohneNeu (Vorgabe): nur, was fehlt - neue Leute, die seit dem letzten
     Mal kommentiert oder gefolgt haben. Das sind Sekunden.
     Mit "alles": auch die vorhandenen Zahlen auffrischen. Das kostete
     beim ersten Mal 22 Minuten und rund 800 Anfragen an Sunos Server -
     deshalb nicht die Vorgabe. */
  if (p === '/api/community/start' && req.method === 'POST') {
    let roh = ''; req.on('data', c => { roh += c; if (roh.length > 4096) req.destroy(); });
    req.on('end', () => {
      let d = null; try { d = JSON.parse(roh); } catch (e) {}
      const alles = !!(d && d.alles);
      if (global.communityLauf) return jsonAntwort(res, { ok: true, laeuft: true });
      /* Und die Gegenrichtung: Laeuft die Morgenroutine und hat ihren
         Nachbarschaftsschritt noch vor sich, wuerde der Knopf einen
         zweiten Frager auf denselben Server schicken. */
      if (morgen.laeuft && (morgen.folge || []).some((s, i) =>
          i >= morgen.schritt && String(s.befehl && s.befehl[0]).startsWith('bin/community-')))
        return jsonAntwort(res, { ok: false, grund: 'Die Morgenroutine holt die Nachbarschaft gleich selbst.' });
      const cp = require('node:child_process');
      const zusatz = alles ? ['--neu'] : [];
      global.communityLauf = { seit: Date.now(), schritt: 'Profile', alles };
      const k1 = cp.spawn(process.execPath, ['bin/community-profile.js', ...zusatz], { cwd: WURZEL, stdio: 'ignore' });
      k1.on('error', () => { global.communityLauf = null; });
      k1.on('close', () => {
        if (!global.communityLauf) return;
        global.communityLauf.schritt = 'Hirschfaktoren';
        const k2 = cp.spawn(process.execPath, ['bin/community-hirsch.js', ...zusatz], { cwd: WURZEL, stdio: 'ignore' });
        k2.on('error', () => { global.communityLauf = null; });
        k2.on('close', () => { global.communityLauf = null; });
      });
      jsonAntwort(res, { ok: true, laeuft: true });
    });
    return;
  }
  /* Laeuft gerade einer, und wie weit ist er? Die Zahlen kommen aus den
     Dateien selbst - so stimmt der Fortschritt auch, wenn der Lauf von
     der Kommandozeile gestartet wurde. */
  if (p === '/api/community-stand') {
    const zaehle = (name) => { try {
      return Object.keys(JSON.parse(fs.readFileSync(path.join(WURZEL, 'library', name), 'utf8')).leute || {}).length;
    } catch (e) { return 0; } };
    const l = global.communityLauf;
    return jsonAntwort(res, {
      laeuft: !!l, schritt: l ? l.schritt : null, alles: l ? !!l.alles : false,
      seit: l ? l.seit : null,
      profile: zaehle('community-profile.json'), hirsch: zaehle('community-hirsch.json'),
    });
  }

  /* Die Hirschfaktoren der Nachbarn (bin/community-hirsch.js). Erst
     damit bekommt die eigene Zahl einen Massstab. */
  if (p === '/api/community-hirsch') {
    const f = path.join(WURZEL, 'library', 'community-hirsch.json');
    if (!fs.existsSync(f)) return jsonAntwort(res, { stand: null, leute: {} });
    return liefere(req, res, f);
  }
  if (p === '/api/toene') {
    const f = path.join(WURZEL, 'library', 'toene.json');
    if (!fs.existsSync(f)) return jsonAntwort(res, { stand: null, songs: {} });
    return liefere(req, res, f);
  }
  if (p === '/api/eq-profil') {
    const f = path.join(WURZEL, 'library', 'eq-profil.json');
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    return liefere(req, res, f);
  }
  /* Sternenhimmel als eine Datei zum Verschicken (bin/himmel-export.js):
     POST erzeugt ihn frisch, GET liefert ihn aus. */
  /* Zwei Fassungen (Caspar_D, 09.09.2026): {relativ:true} baut die fuer
     den Stick - Bild und Ton zeigen auf ../songs/<id>/..., ein Klick auf
     einen Stern spielt lokal statt suno.com zu oeffnen. Sie liegt als
     sternenhimmel-relativ.html daneben, damit die verschickbare Fassung
     nicht ueberschrieben wird. */
  if (p === '/api/himmel-export' && req.method === 'POST') {
    let roh = ''; req.on('data', c => { roh += c; if (roh.length > 4096) req.destroy(); });
    req.on('end', () => {
      let d = null; try { d = JSON.parse(roh); } catch (e) {}
      const relativ = !!(d && d.relativ);
      const name = relativ ? 'sternenhimmel-relativ.html' : 'sternenhimmel.html';
      const args = ['bin/himmel-export.js', '--ziel', path.join('library', 'export', name)];
      if (relativ) args.push('--relativ', '/media');
      const r = require('node:child_process').spawnSync(process.execPath, args, { cwd: WURZEL, encoding: 'utf8' });
      if (r.status !== 0) return jsonAntwort(res, { ok: false, meldung: (r.stderr || r.stdout || '').trim().slice(-300) }, 500);
      jsonAntwort(res, { ok: true, meldung: (r.stdout || '').trim(), url: '/export/' + name });
    });
    return;
  }
  if (p === '/export/sternenhimmel.html' || p === '/export/sternenhimmel-relativ.html') {
    const f = path.join(WURZEL, 'library', 'export', p.slice('/export/'.length));
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    return liefere(req, res, f);
  }

  /* ----------------------------------------------------------------
     Der Archiv-Export (Caspar_D, 09.09.2026): eine eingefrorene Kopie
     fuer den USB-Stick, gebaut von bin/export.js.

     POST /api/export/start  {stems, ziel?}   den Lauf anstossen
     GET  /api/export/stand                   wie weit ist es

     Muster wie /api/community/start: ein Kindprozess, losgeloest von
     der Seite, ein Lauf zur Zeit (global.exportLauf). Den Fortschritt
     schreibt das Skript selbst nach library/export-lauf.json - so
     stimmt er auch, wenn der Lauf von der Kommandozeile kam.
  ---------------------------------------------------------------- */
  /* Die Wurzel des Laufwerks zu einem Pfad: auf dem Mac /Volumes/<Name>,
   auf Linux /media/<user>/<Name> oder /mnt/<Name>, auf Windows der
   Buchstabe; sonst der Pfad selbst. */
function prozessLebt(pid) { try { process.kill(Number(pid), 0); return true; } catch (e) { return e && e.code === 'EPERM'; } }
function laufwerkWurzel(pfad) {
  const m = String(pfad).match(/^(\/Volumes\/[^/]+|\/media\/[^/]+\/[^/]+|\/media\/[^/]+|\/mnt\/[^/]+|\/run\/media\/[^/]+\/[^/]+|[A-Za-z]:\\?)/);
  return m ? m[1] : (String(pfad).startsWith('/') ? '/' : pfad);
}
function dfInfo(o) {
  try {
    const r = require('node:child_process').spawnSync('df', ['-k', o], { encoding: 'utf8' });
    const z = (r.stdout || '').trim().split('\n').pop().trim().split(/\s+/);
    return { gesamt: parseInt(z[1], 10) * 1024 || null, frei: parseInt(z[3], 10) * 1024 || null };
  } catch (e) { return { gesamt: null, frei: null }; }
}
function dateisystemVon(o) {
  try {
    const r = require('node:child_process').spawnSync('mount', [], { encoding: 'utf8' });
    const z = (r.stdout || '').split('\n').find(l => l.includes(' on ' + o + ' ('));
    return z ? ((z.match(/\(([a-z0-9_]+)/i) || [])[1] || '').toLowerCase() : '';
  } catch (e) { return ''; }
}
/* Was ein Dateisystem auf den drei Systemen kann - fuer den Stick, der
   "irgendwo reinstecken" soll (Caspar_D, 09.09.2026). */
function kompatibilitaet(fsys) {
  switch (fsys) {
    case 'exfat':  return { mac: true, windows: true, linux: true, grenze4GB: false, hinweis: 'exFAT: läuft auf Mac, Windows und Linux, keine Dateigrößengrenze — die richtige Wahl für den Stick.' };
    case 'msdos': case 'fat32': case 'vfat': return { mac: true, windows: true, linux: true, grenze4GB: true, hinweis: 'FAT32: läuft überall, aber keine Datei über 4 GB — reicht für MP3 und Bilder, nicht für Stems.' };
    case 'ntfs':   return { mac: 'nur lesen', windows: true, linux: true, grenze4GB: false, hinweis: 'NTFS: der Mac liest es, schreibt aber nicht — der Export kann von hier aus nicht laufen.' };
    case 'apfs':   return { mac: true, windows: false, linux: false, grenze4GB: false, hinweis: 'APFS: nur der Mac liest es — ein Windows-Rechner sieht den Stick gar nicht.' };
    case 'hfs': case 'hfs+': return { mac: true, windows: false, linux: 'nur lesen', grenze4GB: false, hinweis: 'HFS+: nur der Mac liest es richtig.' };
    case 'smbfs': case 'nfs': case 'afpfs': case 'webdav': return { mac: true, windows: true, linux: true, grenze4GB: false, hinweis: 'Netzfreigabe: das Archiv liegt dann im Netz, nicht auf einem Stick — starten kann es nur, wer die Freigabe eingehängt hat.' };
    default:       return { mac: null, windows: null, linux: null, grenze4GB: false, hinweis: fsys ? `Dateisystem ${fsys}: nicht eingeschätzt.` : 'Dateisystem unbekannt.' };
  }
}
function mediumInfo(ziel, letzter) {
  const wurzel = laufwerkWurzel(ziel);
  const fsys = dateisystemVon(wurzel);
  const g = dfInfo(wurzel);
  const belegt = (g.gesamt != null && g.frei != null) ? g.gesamt - g.frei : null;
  return { pfad: wurzel, name: wurzel === '/' ? 'Systemplatte' : (path.basename(wurzel) || wurzel), dateisystem: fsys, gesamt: g.gesamt, frei: g.frei, belegt,
           archivBytes: (letzter && letzter.bytes) || 0, kompatibel: kompatibilitaet(fsys) };
}
/* DAS ZIEL NACHMESSEN (Caspar_D, 09.09.2026: Balken 2 soll "schon drauf"
   und "kommt noch" trennen). Seit den Behaeltern liegt ein KlangTresor
   auf dem Stick in rund 550 Dateien, das laesst sich in Sekunden
   nachmessen: die Behaelter ueber ihr Verzeichnis (je Eintrag der Teil:
   MP3, Bilder, Analyse, Stems, Herzen-Listen), Programm/, node/, Kern und
   Sternenhimmel als "programm", Musik/ als "musik". Asynchron, damit die
   Musik nicht stockt, und 20 s gemerkt - waehrend eines Laufs fragt die
   Oberflaeche alle 2 s. Ergebnis: { bytes, teile: {mp3, bilder, analyse,
   programm, musik, stems}, behaelter: masse() | null, gemessenAm }. */
let _zielMerk = new Map();
function zielMessen(ziel) {
  const m = _zielMerk.get(ziel);
  if (m && Date.now() - m.zeit < 20000) return m.lauf;
  const lauf = zielMessenJetzt(ziel).catch(() => null);
  _zielMerk.set(ziel, { zeit: Date.now(), lauf });
  return lauf;
}
async function zielMessenJetzt(ziel) {
  const fsp = fs.promises;
  const teile = { mp3: 0, bilder: 0, analyse: 0, programm: 0, musik: 0, stems: 0 };
  let bytes = 0, behaelter = null;
  const summe = async (ordner, schluessel, ohne) => {
    let e = []; try { e = await fsp.readdir(ordner, { withFileTypes: true }); } catch (x) { return; }
    for (const d of e) {
      if (d.name.startsWith('.') || (ohne && ohne(d.name))) continue;
      const voll = path.join(ordner, d.name);
      if (d.isDirectory()) await summe(voll, schluessel, ohne);
      else if (d.isFile()) { let s = 0; try { s = (await fsp.stat(voll)).size; } catch (x) {} teile[schluessel] += s; bytes += s; }
    }
  };
  const PL = path.join(ziel, 'Programm', 'library');
  /* Die Behaelter ueber ihr Verzeichnis, nicht ueber die Stuecke. */
  try {
    if (Behaelter.gibtEs(PL)) {
      const b = Behaelter.oeffnen(PL, false);
      for (const rel of b.liste()) {
        const e = b.eintrag(rel); if (!e) continue;
        const k = rel.startsWith('analyse/') ? 'analyse' : rel.startsWith('liker/') ? 'programm'
              : rel.includes('/stems/') ? 'stems' : rel.endsWith('/audio.mp3') ? 'mp3' : rel.startsWith('songs/') ? 'bilder' : 'programm';
        teile[k] += e.l;
      }
      behaelter = b.masse(); bytes += behaelter.stuecke;
    }
  } catch (x) {}
  /* Kern und Programm: alles unter Programm/ ausser den Stuecken und dem Altbestand */
  await summe(path.join(ziel, 'Programm'), 'programm', (n) => /^bestand-.*\.tar$/.test(n) || n === 'bestand-index.ndjson' || n === 'songs' || n === 'analyse' || n === 'liker');
  await summe(path.join(ziel, 'node'), 'programm');
  await summe(path.join(ziel, 'Musik'), 'musik');
  for (const f of ['Sternenhimmel.html', 'LIES-MICH.md', 'START-Mac.command', 'START-Windows.cmd', 'START-Linux.sh']) {
    try { const s = (await fsp.stat(path.join(ziel, f))).size; teile.programm += s; bytes += s; } catch (x) {}
  }
  return { bytes, teile, behaelter, gemessenAm: new Date().toISOString() };
}
/* Der Bedarf nach Teilen, gezaehlt im Haus. Rund 6.000 stat auf der
   exFAT-SSD dauern zehn Sekunden - deshalb ASYNCHRON (fs.promises), damit
   der Server waehrenddessen Musik ausliefert statt zu stehen; ein
   laufendes Zaehlen wird geteilt (_bedarfLauf), das Ergebnis zehn Minuten
   gemerkt. Dieselben Ausschluesse wie bin/export.js. */
let _bedarfMerk = null, _bedarfLauf = null;
function exportBedarf() {
  if (_bedarfMerk && Date.now() - _bedarfMerk.zeit < 600000) return Promise.resolve(_bedarfMerk.wert);
  if (_bedarfLauf) return _bedarfLauf;
  _bedarfLauf = exportBedarfZaehlen().then(wert => { _bedarfMerk = { zeit: Date.now(), wert }; _bedarfLauf = null; return wert; },
                                           e => { _bedarfLauf = null; return null; });
  return _bedarfLauf;
}
async function exportBedarfZaehlen() {
  const fsp = fs.promises;
  const teile = { mp3: 0, bilder: 0, analyse: 0, texte: 0, programm: 0, node: 0, musik: 0, stems: 0 };
  const zahl  = { mp3: 0, bilder: 0, analyse: 0, texte: 0, programm: 0, node: 0, musik: 0, stems: 0 };
  const lauf = async (ordner, fn) => {
    let e = []; try { e = await fsp.readdir(ordner, { withFileTypes: true }); } catch (x) { return; }
    const unter = [];
    for (const d of e) {
      if (d.name.startsWith('.')) continue;                       /* auch ._-Beifang */
      const voll = path.join(ordner, d.name);
      if (d.isDirectory()) { if (fn(voll, d.name, true) !== false) unter.push(voll); }
      else if (d.isFile()) { let s = 0; try { s = (await fsp.stat(voll)).size; } catch (x) {} fn(voll, d.name, false, s); }
    }
    for (const u of unter) await lauf(u, fn);
  };
  const AUS = new Set(['roh', 'backup', 'node-portabel', 'suno-wege', 'modelle']);
  await lauf(LIB, (voll, name, istOrdner, groesse) => {
    const rel = path.relative(LIB, voll);
    if (istOrdner) { if (rel.split(path.sep).length === 1 && AUS.has(name)) return false; if (rel === path.join('kondensate', 'arbeit')) return false; return true; }
    if (name === 'export-lauf.json') return;
    const inStems = rel.includes(path.sep + 'stems' + path.sep);
    if (inStems) { teile.stems += groesse; zahl.stems++; return; }
    if (name === 'audio.wav') return;
    if (name === 'audio.mp3') { teile.mp3 += groesse; zahl.mp3++; teile.musik += groesse; zahl.musik++; return; }
    if (/^(cover|kachel|titelbild|eigen)\.(jpe?g|png|webp)$/.test(name) || /\.mp4$/.test(name)) { teile.bilder += groesse; zahl.bilder++; return; }
    if (rel.startsWith('analyse' + path.sep)) { teile.analyse += groesse; zahl.analyse++; return; }
    teile.texte += groesse; zahl.texte++;
  });
  for (const o of ['web', 'server', 'bin', 'browser', 'docs']) await lauf(path.join(WURZEL, o), (voll, name, istOrdner, groesse) => { if (!istOrdner) { teile.programm += groesse; zahl.programm++; } });
  for (const f of ['package.json', 'LICENSE', 'README.md']) { try { teile.programm += (await fsp.stat(path.join(WURZEL, f))).size; zahl.programm++; } catch (e) {} }
  await lauf(path.join(LIB, 'node-portabel'), (voll, name, istOrdner, groesse) => { if (!istOrdner && !/\.(zip|gz)$/.test(name)) { teile.node += groesse; zahl.node++; } });
  const NAMEN = { mp3: 'MP3', bilder: 'Titelbilder und Bewegtbilder', analyse: 'Analyse', texte: 'Texte und Katalog', programm: 'Programm', node: 'Node', musik: 'Musik-Ordner', stems: 'Stems' };
  const liste = Object.keys(NAMEN).map(k => ({ schluessel: k, name: NAMEN[k], bytes: teile[k], dateien: zahl[k], optional: k === 'stems' }));
  const gesamt = liste.filter(x => !x.optional).reduce((a, x) => a + x.bytes, 0);
  return { teile: liste, gesamt, gesamtMitStems: gesamt + teile.stems, gezaehltAm: new Date().toISOString() };
}

const EXPORT_LAUF = path.join(WURZEL, 'library', 'export-lauf.json');
  if (p === '/api/export/start' && req.method === 'POST') {
    let roh = ''; req.on('data', c => { roh += c; if (roh.length > 4096) req.destroy(); });
    req.on('end', () => {
      let d = null; try { d = JSON.parse(roh); } catch (e) {}
      if (global.exportLauf) return jsonAntwort(res, { ok: true, laeuft: true });
      const stems = !!(d && d.stems);
      const gewuenscht = String((d && d.ziel) || '').trim();
      if (gewuenscht && !path.isAbsolute(gewuenscht))
        return jsonAntwort(res, { ok: false, grund: 'Das Ziel muss ein absoluter Pfad sein.' });
      const konf = konfigLesen();
      /* Ein genanntes Ziel wird gemerkt - beim naechsten Mal reicht der Knopf. */
      if (gewuenscht && gewuenscht !== konf.exportZiel) {
        try { fs.writeFileSync(KONFIG, JSON.stringify({ ...konf, exportZiel: gewuenscht }, null, 1)); } catch (e) {}
      }
      const ziel = gewuenscht || konf.exportZiel || '';
      if (!ziel) return jsonAntwort(res, { ok: false, grund: 'Kein Exportziel - erst einen Ordner auf dem Stick angeben.' });
      if (!fs.existsSync(path.dirname(ziel)))
        return jsonAntwort(res, { ok: false, grund: `Der Stick ist nicht eingehaengt (${path.dirname(ziel)} fehlt).` });
      const cp = require('node:child_process');
      const args = ['bin/export.js', '--ziel', ziel];
      if (stems) args.push('--stems');
      const k = cp.spawn(process.execPath, args, { cwd: WURZEL, stdio: 'ignore' });
      global.exportLauf = { seit: Date.now(), pid: k.pid, ziel, stems };
      /* EIN START, DER NICHT KLAPPT, DARF NICHT SPURLOS BLEIBEN (17.11.2026).
         Hier stand nur `global.exportLauf = null` - der Fehler war weg, die
         Laufdatei unberuehrt, und die Oberflaeche zeigte die Ruhezeile, als
         waere nie jemand auf den Knopf gegangen. Jetzt wird er in die
         Laufdatei geschrieben, die die Oberflaeche ohnehin liest; sie zeigt
         ihn dann als "✗ ..." und klappt die Zeilen auf. */
      k.on('error', (e) => {
        global.exportLauf = null;
        try {
          fs.writeFileSync(EXPORT_LAUF, JSON.stringify({
            laeuft: false, fertig: false, seit: new Date().toISOString(), ziel, probe: false, stems,
            schritt: 'abgebrochen', fehler: 'Der Export liess sich nicht starten: ' + ((e && e.message) || e),
            zeilen: [String(process.execPath) + ' ' + args.join(' ')], fortschritt: null,
          }, null, 1));
        } catch (x) {}
      });
      k.on('close', () => { global.exportLauf = null; });
      jsonAntwort(res, { ok: true, laeuft: true });
    });
    return;
  }
  /* DER ORDNERWAEHLER (Caspar_D, 09.09.2026: "die Pfadangabe fuer den
     Stick ist ein NoGo, wir brauchen hier einen Filebrowser"). Ein
     Browser darf dem Server keinen Pfad von der Platte nennen - also
     zeigt der Server, was er sieht: ohne pfad die eingehaengten
     Laufwerke (macOS /Volumes, Linux /media und /mnt, Windows die
     Laufwerksbuchstaben) mit freiem Platz und Dateisystem; mit pfad die
     Unterordner. Versteckte Ordner und ._-Beifang bleiben draussen.
     Nur Lesen, nur Verzeichnisse. */
  if (p === '/api/export/bedarf') { exportBedarf().then(b => jsonAntwort(res, b)); return; }
  /* ANHALTEN (Caspar_D, 09.09.2026: "ich will los ... reicht nicht auch eine
     Viertelstunde"): SIGTERM an den Export - der beendet die laufende
     Datei, schreibt den Stand und geht; der Stick ist bis dahin
     vorzeigbar. Der Prozess gehoert uns (bin/export.js, von hier
     gestartet oder von Hand), sonst nichts. */
  if (p === '/api/export/stop' && req.method === 'POST') {
    let pid = global.exportLauf && global.exportLauf.pid;
    if (!pid) { try { const l = JSON.parse(fs.readFileSync(EXPORT_LAUF, 'utf8')); if (l.laeuft) pid = l.pid; } catch (e) {} }
    if (!pid || !prozessLebt(pid)) return jsonAntwort(res, { ok: false, grund: 'Es läuft kein Export.' });
    try { process.kill(Number(pid), 'SIGTERM'); } catch (e) { return jsonAntwort(res, { ok: false, grund: e.message }); }
    return jsonAntwort(res, { ok: true });
  }

  /* DER SYSTEMDIALOG FUER DIE SEITE. Ein Browser darf keinen Pfad von der
     Platte nennen; der Server aber steht auf derselben Maschine und darf
     den Ordnerdialog des Systems oeffnen - fuer den, der davor sitzt.
     Deshalb nur fuer Anfragen vom selben Rechner: ein Dialog auf dem
     Server-Bildschirm nuetzt dem Handy im WLAN nichts, und ein Fremder im
     Netz soll auf diesem Bildschirm keine Fenster aufmachen koennen.
     Caspar_D, 13.09.2026: "ich bestehe auf einem Filechooser". */
  /* Welchen Weg nimmt die Ordnerwahl? Die Seite fragt einmal beim Laden:
     kann hier ein Systemfenster aufgehen (selber Rechner, kein Container,
     Dialogprogramm da), laeuft der Server im Container, sieht er Laufwerke
     fuer den Ordnerbrowser in der Seite? */
  if (p === '/api/ordner/kann') {
    const von = String(req.socket.remoteAddress || '');
    const lokal = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(von);
    const werkzeug = require('../bin/ordnerdialog.js').kannFenster();
    const fenster = lokal && !EINGEFROREN && !IM_CONTAINER && werkzeug;
    /* Ein Grund nur, wo etwas fehlt - vom Handy aus ist kein Fenster
       einfach der normale Fall. */
    const grund = fenster || !lokal ? null
      : IM_CONTAINER ? 'KlangTresor läuft in einem Docker-Container — dort kann sich kein Fenster öffnen.'
      : EINGEFROREN ? 'Das Archiv ist eingefroren.'
      : 'Auf diesem Rechner fehlt ein Programm für das Ordnerfenster (zenity oder kdialog).';
    return jsonAntwort(res, { fenster, grund, container: IM_CONTAINER, laufwerke: ordnerLaufwerkeZahl() });
  }

  if (p === '/api/ordner/dialog' && req.method === 'POST') {
    const von = String(req.socket.remoteAddress || '');
    const lokal = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(von);
    if (!lokal) return jsonAntwort(res, { pfad: null, grund: 'nur vom selben Rechner' }, 403);
    if (EINGEFROREN) return jsonAntwort(res, { pfad: null, grund: 'eingefroren' }, 403);
    let roh = ''; req.on('data', (c) => { roh += c; if (roh.length > 2048) req.destroy(); });
    return req.on('end', () => {
      let titel = 'Ordner wählen'; try { titel = JSON.parse(roh || '{}').titel || titel; } catch (e) {}
      const { ordnerWaehlen } = require('../bin/ordnerdialog.js');
      /* { pfad, ging, grund } seit dem 13.09.2026 - ging=false heisst: es konnte gar kein Fenster aufgehen. */
      const r = ordnerWaehlen(require('node:os').homedir(), String(titel).slice(0, 120));
      jsonAntwort(res, { pfad: r.pfad || null, ging: r.ging });
    });
  }
  if (p === '/api/ordner') {
    const pfad = String(u.searchParams.get('pfad') || '');
    const frei = (o) => { try {
      const r = require('node:child_process').spawnSync('df', ['-k', o], { encoding: 'utf8' });
      /* Spalten von VORN lesen: Geraet, 1024-Bloecke, Belegt, Frei - die
         Mount-Pfade hinten tragen Leerzeichen ("Macintosh HD - Data"). */
      const z = (r.stdout || '').trim().split('\n').pop().trim().split(/\s+/);
      return { gesamt: parseInt(z[1], 10) * 1024 || null, frei: parseInt(z[3], 10) * 1024 || null };
    } catch (e) { return { gesamt: null, frei: null }; } };
    const dateisystem = (o) => { try {
      const r = require('node:child_process').spawnSync('mount', [], { encoding: 'utf8' });
      const z = (r.stdout || '').split('\n').find(l => l.includes(' on ' + o + ' ('));
      return z ? (z.match(/\(([a-z0-9_]+)/i) || [])[1] || '' : '';
    } catch (e) { return ''; } };
    if (!pfad) {
      const laufwerke = [];
      const wurzeln = ordnerWurzeln();
      for (const w of wurzeln) {
        if (process.platform === 'win32') { laufwerke.push({ name: w, pfad: w, ...frei(w), dateisystem: '' }); continue; }
        let eintraege = []; try { eintraege = fs.readdirSync(w, { withFileTypes: true }); } catch (e) {}
        for (const e of eintraege) {
          if (!e.isDirectory() && !e.isSymbolicLink()) continue;
          if (e.name.startsWith('.')) continue;
          const voll = path.join(w, e.name);
          const fsys = dateisystem(voll);
          laufwerke.push({ name: e.name, pfad: voll, ...frei(voll), dateisystem: fsys,
            system: /^Macintosh HD/.test(e.name) || /Time Machine/i.test(e.name) || /^com\.apple\./.test(e.name),
            netz: /^(smbfs|nfs|afpfs|webdav)$/i.test(fsys) });
        }
      }
      return jsonAntwort(res, { laufwerke });
    }
    if (!path.isAbsolute(pfad)) return jsonAntwort(res, { fehler: 'Pfad muss absolut sein' }, 400);
    let st; try { st = fs.statSync(pfad); } catch (e) { return jsonAntwort(res, { fehler: 'gibt es nicht' }, 404); }
    if (!st.isDirectory()) return jsonAntwort(res, { fehler: 'kein Ordner' }, 400);
    let eintraege = []; try { eintraege = fs.readdirSync(pfad, { withFileTypes: true }); } catch (e) { return jsonAntwort(res, { fehler: 'nicht lesbar' }, 403); }
    const ordner = eintraege.filter(e => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('._'))
      .map(e => ({ name: e.name, pfad: path.join(pfad, e.name) })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
    const eltern = path.dirname(pfad);
    const istWurzel = /^\/Volumes\/[^/]+$/.test(pfad) || /^\/(media|mnt)\/[^/]+$/.test(pfad) || /^[A-Z]:\\?$/.test(pfad) || eltern === pfad;
    const hatArchiv = fs.existsSync(path.join(pfad, 'Programm', 'library', 'export-stand.json'));
    return jsonAntwort(res, { pfad, eltern: istWurzel ? null : eltern, ordner, ...frei(pfad), hatArchiv });
  }

  if (p === '/api/export/stand') {
    const konf = konfigLesen();
    const ziel = konf.exportZiel || null;
    const leer = { laeuft: false, seit: null, schritt: null, zeilen: [], fertig: false, fehler: null, ergebnis: null };
    let lauf = { ...leer };
    try { lauf = { ...lauf, ...JSON.parse(fs.readFileSync(EXPORT_LAUF, 'utf8')) }; } catch (e) {}
    /* Ein abgeschlossener Lauf gehoert zu SEINEM Ziel. Zeigt das Register
       ein anderes Ziel, hat er dort nichts zu suchen (Caspar_D, 09.09.2026:
       "eine fertig-Meldung, obwohl ich noch nie was exportiert habe" - das
       war der Probelauf auf die SSD). Laufende Laeufe bleiben sichtbar. */
    /* DERSELBE ORDNER, ANDERS GESCHRIEBEN (17.11.2026, Apex' Fall). Hier
       stand ein Vergleich der nackten Zeichenketten. Der Export traegt aber
       `path.resolve(...)` ein, die Konfiguration merkt sich die ROHE Eingabe
       - und unter Windows ist derselbe Ordner auf mehrere Arten zu
       schreiben:

         K:\Klangtresor    -> K:\Klangtresor    gleich
         K:\Klangtresor\   -> K:\Klangtresor    VERSCHIEDEN
         K:/Klangtresor    -> K:\Klangtresor    VERSCHIEDEN

       Ein Schlussstrich genuegte, und der fertige oder abgebrochene Lauf
       galt als "zu einem anderen Ziel gehoerig" und wurde auf leer gesetzt.
       Die Oberflaeche zeigte dann die Ruhezeile "Noch kein Export auf {ziel}
       - bereit." - genau das, was Apex am 17.11.2026 gemeldet hat, und zwar
       UNABHAENGIG davon, ob der Lauf gescheitert oder gelungen war. Ein
       geglueckter Export waere genauso unsichtbar gewesen.

       Jetzt werden beide Seiten aufgeloest; auf Windows und Mac zaehlt die
       Gross-/Kleinschreibung nicht, auf Linux schon. */
    const zielGleich = (a, b) => {
      if (!a || !b) return false;
      try {
        let x = path.resolve(a), y = path.resolve(b);
        if (process.platform !== 'linux') { x = x.toLowerCase(); y = y.toLowerCase(); }
        return x === y;
      } catch (e) { return a === b; }
    };
    const laufZiel = lauf.ziel || null;
    if (!lauf.laeuft && laufZiel && !zielGleich(laufZiel, ziel)) lauf = { ...leer };
    /* Ein Lauf, dessen Prozess nicht mehr lebt, laeuft nicht (09.09.2026:
       Server-Neustart und Ruhemodus waehrend eines Stick-Exports - die
       Mitschrift sagte "laeuft", der Prozess war weg). Einmal in die
       Datei zurueckgeschrieben, dann steht es fest. */
    if (lauf.laeuft && lauf.pid && !prozessLebt(lauf.pid)) {
      lauf = { ...lauf, laeuft: false, fertig: false, schritt: 'abgebrochen', fortschritt: null,
               fehler: lauf.fehler || 'Der Export wurde unterbrochen (Prozess beendet) - erneut starten setzt fort, es wird nur aufgefrischt, was fehlt.' };
      try { fs.writeFileSync(EXPORT_LAUF, JSON.stringify(lauf, null, 1)); } catch (e) {}
    }
    /* "Eingehaengt" heisst: der Ordner UEBER dem Ziel ist da - der Stick
       selbst also, auch wenn noch nie exportiert wurde. */
    const zielEingehaengt = !!ziel && fs.existsSync(path.dirname(ziel));
    let letzter = null;
    if (zielEingehaengt) {
      try { letzter = JSON.parse(fs.readFileSync(path.join(ziel, 'Programm', 'library', 'export-stand.json'), 'utf8')); } catch (e) {}
    }
    /* DAS MEDIUM UND DER BEDARF (Caspar_D, 09.09.2026: "ein Balkendiagramm,
       was auf dem Medium drauf ist, wieviel Platz der KlangTresor
       benoetigt und welche Dateien wie viel, und wieviel noch da ist").
       Medium: Laufwerkswurzel des Ziels, Dateisystem, Groessen, und ob
       Mac, Windows und Linux es lesen. Bedarf: der Datenbestand nach
       Teilen gezaehlt - einmal je zehn Minuten, die Zahlen aendern sich
       nicht schneller. */
    const medium = zielEingehaengt ? mediumInfo(ziel, letzter) : null;
    Promise.all([exportBedarf(), zielEingehaengt && fs.existsSync(ziel) ? zielMessen(ziel) : Promise.resolve(null)]).then(([bedarf, archiv]) => {
      if (medium && archiv) { medium.archiv = archiv; medium.archivBytes = archiv.bytes; }
      jsonAntwort(res, { ...lauf, laufZiel, prozess: !!global.exportLauf, ziel, zielEingehaengt, letzter, medium, bedarf });
    });
    return;
  }
  /* Musik-Karte (bin/karte.js) und Musikstil je Song (bin/klang.js).

     DREI RAEUME: ?raum=klang|geschichten|suno (Sunos Klang-Raum seit 21.12.2026). Ohne Angabe kommt der
     Klang-Raum - so bleiben alte Lesezeichen und der Sternenhimmel-
     Export gueltig. Der Lied-Raum (verkettete Vektoren) ist gestrichen:
     Caspar_D, 29.08.2026, "den kombinierten Raum machen wir nicht
     wieder auf". */
  if (p === '/api/karte' || p === '/api/klang') {
    const RAUMDATEI = { klang: 'karte.json', geschichten: 'karte-geschichten.json', suno: 'karte-suno.json' };
    const raum = (u.searchParams.get('raum') || 'klang');
    const name = p === '/api/klang' ? 'klang.json' : (RAUMDATEI[raum] || RAUMDATEI.klang);
    const f = path.join(WURZEL, 'library', name);
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    return liefere(req, res, f);
  }
  /* Welche Raeume sind gerechnet? Die Oberflaeche zeigt nur an, was da
     ist - ein Register, das ins Leere fuehrt, ist schlimmer als keins. */
  /* Systemlautstaerke fuers Einmessen (Caspar_D, 29.08.2026: "kannst du
     die systemlautstaerke abfragen vorher?"). Nur LESEN - gesetzt wird
     nichts, das bleibt beim Nutzer. Nur auf macOS; anderswo ehrlich
     {verfuegbar:false}, und die Oberflaeche bittet um Handpruefung. */
  if (p === '/api/system/lautstaerke') {
    if (process.platform !== 'darwin') return jsonAntwort(res, { verfuegbar: false });
    return require('node:child_process').execFile('osascript', ['-e', 'get volume settings'],
      { timeout: 3000 }, (err, out) => {
        const m = err ? null : /output volume:(\d+).*output muted:(\w+)/.exec(out || '');
        if (!m) return jsonAntwort(res, { verfuegbar: false });
        jsonAntwort(res, { verfuegbar: true, prozent: +m[1], stumm: m[2] === 'true' });
      });
  }

  /* Das Standard-Ausgabegeraet - wichtig fuers Einmessen, denn die
     Befunde sind geraetespezifisch (der Kompressor wohnt im HomePod,
     nicht im iMac). */
  if (p === '/api/system/ausgabegeraet') {
    if (process.platform !== 'darwin') return jsonAntwort(res, { verfuegbar: false });
    if (Date.now() - ausgabeGeraetCache.t < 10000 && ausgabeGeraetCache.wert)
      return jsonAntwort(res, ausgabeGeraetCache.wert);
    return require('node:child_process').execFile('system_profiler', ['SPAudioDataType', '-json'],
      { timeout: 8000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
        let w = { verfuegbar: false };
        try {
          const j = JSON.parse(out);
          const geraete = (j.SPAudioDataType || []).flatMap(x => x._items || []);
          const std = geraete.find(g => g.coreaudio_default_audio_output_device === 'spaudio_yes');
          if (std) w = { verfuegbar: true, name: std._name };
        } catch (e) {}
        ausgabeGeraetCache = { t: Date.now(), wert: w };
        jsonAntwort(res, w);
      });
  }

  /* Warntoene stumm fuer die Dauer einer Messung. POST {"an":true}
     merkt den aktuellen Pegel und stellt auf 0; {"an":false} stellt
     den gemerkten Pegel wieder her. Nur die Warntoene - die
     Ausgabelautstaerke bleibt unberuehrt. */
  if (p === '/api/system/stille' && req.method === 'POST') {
    if (process.platform !== 'darwin') return jsonAntwort(res, { verfuegbar: false });
    let roh = '';
    req.on('data', s => { roh += s; if (roh.length > 256) req.destroy(); });
    return req.on('end', () => {
      let an = false; try { an = !!JSON.parse(roh || '{}').an; } catch (e) {}
      const { execFile } = require('node:child_process');
      if (an) {
        execFile('osascript', ['-e', 'alert volume of (get volume settings)'], { timeout: 3000 }, (err, out) => {
          const alt = err ? null : parseInt(out, 10);
          if (Number.isFinite(alt)) warntonMerker = alt;
          execFile('osascript', ['-e', 'set volume alert volume 0'], { timeout: 3000 }, () => {
            jsonAntwort(res, { an: true, vorher: warntonMerker });
          });
        });
      } else {
        const zurueck = Number.isFinite(warntonMerker) ? warntonMerker : 50;
        execFile('osascript', ['-e', 'set volume alert volume ' + zurueck], { timeout: 3000 }, () => {
          jsonAntwort(res, { an: false, wieder: zurueck });
        });
        warntonMerker = null;
      }
    });
  }

  /* ---- DOWNLOAD-KONTINGENT UND WAS LOKAL FEHLT ----------------------
     Seit dem 03.09.2026 deckelt Suno die Downloads. Diese Auskunft
     beantwortet beides in einem Zug: wieviel Kontingent noch da ist, und
     welche Lieder ueberhaupt eine Datei braeuchten.

     KlangTresor loest KEINEN Download aus - es zeigt nur den Stand und
     verlinkt auf die Suno-Seite, wo der Mensch selbst klickt. Dieselbe
     Arbeitsteilung wie beim Entfolgen (browser/03-folgen-pruefen.js:
     "Entfolgt wird nichts - das bleibt Handarbeit und ist gut so").
     Caspar_D, 06.09.2026: "Bisher haben wir immer so agiert, dass
     KlangTresor nichts in Suno ausloest, was Credits oder Geld kostet." */
  if (p === '/api/kontingent') {
    let k = null;
    try { k = JSON.parse(fs.readFileSync(path.join(WURZEL, 'library', 'kontingent.json'), 'utf8')); } catch (e) {}
    const stand = k && k.stand;

    /* Der naechste Stichtag ergibt sich aus dem Anker: der Zaehler
       springt monatlich am selben Kalendertag um. Faellt der Tag im
       Zielmonat aus (31. im Februar), nimmt er den letzten des Monats. */
    let stichtag = null;
    if (stand && stand.anker) {
      const a = new Date(stand.anker), heute = new Date();
      const tag = a.getUTCDate();
      let j = heute.getUTCFullYear(), m = heute.getUTCMonth();
      const imMonat = (jj, mm) => Math.min(tag, new Date(Date.UTC(jj, mm + 1, 0)).getUTCDate());
      if (heute.getUTCDate() >= imMonat(j, m)) { m++; if (m > 11) { m = 0; j++; } }
      stichtag = new Date(Date.UTC(j, m, imMonat(j, m))).toISOString().slice(0, 10);
    }

    /* Was lokal fehlt. Der Katalog kennt alle Lieder, der Ordner sagt,
       welche eine Datei haben. Fremde Songs zaehlen nicht - fuer die
       gibt es bei Suno nichts herunterzuladen, was uns gehoert. */
    const fehlen = [];
    try {
      const kat = require('../bin/katalog.js').lesen();
      const SONGS = path.join(WURZEL, 'library', 'songs');
      for (const [id, so] of Object.entries((kat && kat.songs) || {})) {
        if (so.fremd || so.imPapierkorb) continue;
        const d = path.join(SONGS, id);
        const mp3 = fs.existsSync(path.join(d, 'audio.mp3'));
        const wav = fs.existsSync(path.join(d, 'audio.wav'));
        if (mp3 && wav) continue;
        fehlen.push({ id, titel: so.titel || null, erstellt: so.erstellt || null,
                      mp3, wav, link: 'https://suno.com/song/' + id });
      }
      fehlen.sort((a, b) => String(b.erstellt || '').localeCompare(String(a.erstellt || '')));
    } catch (e) {}

    return jsonAntwort(res, { stand, stichtag, fehlen,
      verlauf: (k && k.verlauf) ? k.verlauf.slice(-30) : [] });
  }

  /* ---- WAS IM DOWNLOAD-ORDNER LIEGT ---------------------------------
     Caspar_D, 07.09.2026: "KlangTresor muss wissen, wo es schauen muss,
     und das ist nicht sehr komfortabel." Also schaut es von selbst nach -
     aber nur, wenn jemand die Seite oeffnet, nicht als Hintergrundwache.

     GET  sagt, was gefunden wurde (nichts wird angefasst)
     POST uebernimmt es (bin/uebernehmen.js --tun)

     Zugeordnet wird ueber die Suno-Signatur im Dateikopf, nie ueber den
     Dateinamen - Titel koennen doppelt vorkommen, umbenannt werden oder
     ein " (1)" bekommen. */
  if (p === '/api/downloads') {
    const { execFile } = require('node:child_process');
    const skript = path.join(WURZEL, 'bin', 'uebernehmen.js');
    const argumente = req.method === 'POST' ? [skript, '--tun'] : [skript];
    const starten = () => execFile(process.execPath, argumente, { cwd: WURZEL, timeout: 300000 },
      (fehler, aus, err) => {
        const text = String(aus || '') + String(err || '');
        /* Die Zeilen der Uebersicht herausloesen, damit die Oberflaeche
           nicht den ganzen Text anzeigen muss. */
        const bereit = [...text.matchAll(/^\s{4}(audio\.\w+)\s+([\d.,]+ [KM]B)\s+(.+)$/gm)]
          .map(m => ({ datei: m[1], groesse: m[2], titel: m[3].trim() }));
        const uebernommen = (text.match(/(\d+) Datei\w* uebernommen|(\d+) Datei\w* übernommen/) || [])[0] || null;
        jsonAntwort(res, {
          gefunden: bereit.length, bereit,
          uebernommen: req.method === 'POST' ? (uebernommen || '0') : null,
          ohneSignatur: (text.match(/Ohne Suno-Signatur[^(]*\((\d+)\)/) || [])[1] || 0,
          nichtImKatalog: (text.match(/Nicht im Katalog \((\d+)\)/) || [])[1] || 0,
          fehler: fehler ? String(fehler.message).slice(0, 200) : null,
          ausgabe: text.slice(-1500),
        });
      });
    if (req.method !== 'POST') return starten();
    /* Die Seite darf einen Ordner nennen - das Suno-Backup des Nutzers.
       uebernehmen.js merkt ihn sich (konfig.downloadOrdner), danach sieht
       auch der Morgenlauf dort nach. Caspar_D, 13.09.2026: „ein
       Overlayfenster, das sagt, was zu tun waere, mit nochmals der
       Moeglichkeit, einen lokalen Suno-Backup-Ordner anzugeben". */
    let roh = '';
    req.on('data', (c) => { roh += c; if (roh.length > 4096) req.destroy(); });
    return req.on('end', () => {
      let ordner = null; try { ordner = JSON.parse(roh || '{}').ordner; } catch (e) {}
      /* Ein genannter Ordner, den der Server nicht sieht, ist ein Fehler -
         frueher fiel er still weg, und die Seite sagte trotzdem "gemerkt". */
      if (ordner && !(typeof ordner === 'string' && path.isAbsolute(ordner) && fs.existsSync(ordner)))
        return jsonAntwort(res, { fehler: 'Diesen Ordner sieht der Server nicht: ' + String(ordner).slice(0, 200) });
      if (ordner) argumente.push('--ordner', ordner);
      starten();
    });
  }

  /* ADRESSEN FUERS HANDY (24.10.2026). Die Zahl (192.168.…) vergibt der Router und kann wechseln; ein Name bleibt.
     Zuerst der Name, den der Router fuer diese Zahl kennt (Rueckwaertsaufloesung - bei der FritzBox z. B.
     imac.fritz.box, fuer alle Geraete im Heimnetz), dann der Bonjour-Name <rechner>.local (iPhone sicher, Android
     meist), zuletzt die Zahlen. Je Nachschlag hoechstens 1,5 s, damit die Seite nicht haengt. */
  if (p === '/api/adressen') {
    const ips = [];
    for (const [schnitt, liste] of Object.entries(os.networkInterfaces()))
      /* Virtuelle Netze (VMs, Docker, VPN) erreicht kein Handy - Parallels legte hier bridge100/101 an. */
      for (const n of liste || []) if (n.family === 'IPv4' && !n.internal
        && !/^(bridge|vnic|vmnet|utun|docker|br-|veth|virbr|vboxnet|zt|tailscale|wg)|vEthernet|VirtualBox|VMware|Hyper-V/i.test(schnitt)) ips.push({ ip: n.address, schnitt });
    const kurz = String(os.hostname() || '').replace(/\.(local|fritz\.box|lan|home|localdomain)$/i, '').replace(/[^A-Za-z0-9-]/g, '-');
    const frist = (pr) => Promise.race([pr, new Promise(r => setTimeout(() => r([]), 1500))]);
    Promise.all(ips.map(({ ip }) => frist(require('node:dns').promises.reverse(ip).catch(() => [])))).then(namen => {
      const liste = [], da = new Set();
      const dazu = (art, host, schnitt) => { host = String(host).toLowerCase(); if (!host || da.has(host)) return; da.add(host);
        liste.push({ art, host, schnitt: schnitt || null, url: 'http://' + host + ':' + PORT }); };
      namen.forEach((nm, i) => (nm || []).forEach(n => { if (n && !/^[0-9.]+$/.test(n)) dazu('name', n, ips[i].schnitt); }));
      if (kurz) dazu('bonjour', kurz + '.local');
      ips.forEach(({ ip, schnitt }) => dazu('ip', ip, schnitt));
      jsonAntwort(res, { port: PORT, adressen: liste });
    });
    return;
  }

  /* Die Gesichter je Standbild (bin/gesichter.js): Schaum und Plakat ruecken die Cover danach in ihre Zellen. */
  if (p === '/api/gesichter') {
    let b = null, a = null;
    try { b = JSON.parse(fs.readFileSync(path.join(WURZEL, 'library', 'gesichter.json'), 'utf8')); } catch (e) {}
    try { a = JSON.parse(fs.readFileSync(path.join(WURZEL, 'library', 'avatare.json'), 'utf8')); } catch (e) {}
    /* avatare: Adresse bei Suno -> eigene Datei (bin/avatare.js), damit Schaum und Plakat die Kopie nehmen */
    const avatare = {};
    for (const [url, e] of Object.entries((a && a.bilder) || {})) if (e && e.datei) avatare[url] = e.datei;
    /* schwelle: ab welcher Wertung ein Gesicht zaehlt - haengt am Erkenner, steht darum in seinem Ausweis */
    const schwelle = (b && b.ausweis && b.ausweis.schwelle) || 0.7;
    /* Was noch fehlt (siehe bilderVorbereiten): die Seite zeichnet erst, wenn die Modelle da sind und kein Bild
       mehr offen ist. avatareFehlt: Adressen, die Suno verweigert (etwa HTTP 403) - sie halten das Zeichnen
       nicht auf, der Avatar kommt dann wie bisher vom CDN oder bleibt leer. */
    let st = { modelle: false, offen: 0, gesamt: 0 };
    try { st = require('../bin/gesichter.js').stand(); } catch (e) {}
    return jsonAntwort(res, { bilder: (b && b.bilder) || {}, avatare, schwelle, modelle: st.modelle, offen: st.offen,
      offenCover: st.offenCover, offenAvatare: st.offenAvatare,
      avatareFehlt: Object.keys((a && a.fehlt) || {}), vorbereitung: bilderStand() });
  }
  /* Die Federzeichnungen je Titel (bin/feder.js) fuers Plakat „Skizzenbuch": bilder aus library/feder.json (die
     Zeichnung selbst liegt unter /media/<id>/feder.png), dazu wie bei /api/gesichter, ob das Modell da ist und
     wie viele Titel noch offen sind - sind welche offen, stößt die Seite POST /api/bilder/vorbereiten?art=feder an und
     wartet; was fertig ist, setzt sie ein, Fehlendes schraffiert (federBereit in plakat.js).
     avatare (08.10.2026): die Bildnisse (bin/feder.js --avatare) je Avatar-Datei, jeder Eintrag mit gilt nach den Regeln
     des Laufs - Zeichnung unter /bildnis/<SHA-1>.png. Gezeichnet wird nur auf Abruf (art=bildnis&avatare=…), darum gibt es
     hier keine Zahl offener Bildnisse: offen ist, was die Seite braucht und nicht gilt. */
  if (p === '/api/feder') {
    let b = null;
    try { b = JSON.parse(fs.readFileSync(path.join(WURZEL, 'library', 'feder.json'), 'utf8')); } catch (e) {}
    let st = { modell: false, offen: 0, gesamt: 0 }, bs = { avatare: {} };
    try { st = require('../bin/feder.js').stand(katalogHolen()); } catch (e) {}
    try { bs = require('../bin/feder.js').bildnisStand({ eingefroren: EINGEFROREN }); } catch (e) {}
    return jsonAntwort(res, { bilder: (b && b.bilder) || {}, avatare: bs.avatare, modell: st.modell, offen: st.offen, gesamt: st.gesamt, lauf: bilderStand() });
  }
  if (p === '/api/bilder/stand') return jsonAntwort(res, bilderStand());
  if (p === '/api/bilder/vorbereiten' && req.method === 'POST') {
    if (!eigeneSeite(req)) return jsonAntwort(res, { ok: false, grund: 'Nur von der eigenen Seite.' }, 403);
    /* art=bildnis: avatare = Dateinamen aus library/avatare, Komma getrennt. Streng geprueft (Form wie bin/avatare.js sie
       vergibt, hoechstens 50, die Datei liegt da) - der Name geht als Argument an bin/feder.js. Was nicht passt, wird nicht
       gezeichnet; angenommen sagt der Seite, auf welche sie warten kann. */
    if (u.searchParams.get('art') === 'bildnis') {
      const namen = String(u.searchParams.get('avatare') || '').split(',').map(s => s.trim()).filter(Boolean);
      let muster = null; try { muster = require('../bin/feder.js').AVATARNAME; } catch (e) {}
      if (!muster || !namen.length || namen.length > 50 || !namen.every(n => muster.test(n)))
        return jsonAntwort(res, { ok: false, grund: 'avatare: Dateinamen aus library/avatare (40 Hexzeichen + Endung), Komma getrennt, höchstens 50.' }, 400);
      const angenommen = namen.filter(n => fs.existsSync(path.join(WURZEL, 'library', 'avatare', n)));
      for (const n of angenommen) bildnisWunsch.add(n);
      bilderVorbereiten('bildnis');
      return jsonAntwort(res, Object.assign(bilderStand(), { angenommen }));
    }
    bilderVorbereiten(u.searchParams.get('art'));
    return jsonAntwort(res, bilderStand());
  }
  /* Die Bildnisse (bin/feder.js --avatare): nur <40 Hexzeichen>.png aus library/bildnisse, kein anderer Name. Abgeleitet wie
     feder.png - neu gezeichnet, sobald avatare.js ein neues Bild holt oder die Nachbearbeitung eine neue Fassung bekommt -,
     darum no-cache mit Last-Modified statt der Woche der Avatare. */
  const bildnisWeg = p.match(/^\/bildnis\/([0-9a-f]{40}\.png)$/);
  if (bildnisWeg) {
    const datei = path.join(WURZEL, 'library', 'bildnisse', bildnisWeg[1]);
    let st; try { st = fs.statSync(datei); } catch (e) { res.writeHead(404); return res.end(); }
    const stempel = st.mtime.toUTCString();
    if (req.headers['if-modified-since'] === stempel) { res.writeHead(304, { 'Cache-Control': 'no-cache', 'Last-Modified': stempel }); return res.end(); }
    let daten; try { daten = fs.readFileSync(datei); } catch (e) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': daten.length, 'Cache-Control': 'no-cache', 'Last-Modified': stempel });
    return res.end(req.method === 'HEAD' ? undefined : daten);
  }
  /* Die geholten Avatare (bin/avatare.js) - Dateiname ist die SHA-1 der Adresse, nichts sonst wird ausgeliefert. */
  /* auch in Bildstufen (Kennung@128.jpg, siehe BILDSTUFEN) - die Avatare sind alle jpg */
  const avatarStufe = p.match(/^\/avatar\/([0-9a-f]{40})@(\d+)\.jpg$/);
  if (avatarStufe && STUFEN.includes(+avatarStufe[2])) {
    const basis = path.join(WURZEL, 'library', 'avatare', avatarStufe[1] + '.jpg');
    if (!fs.existsSync(basis)) { res.writeHead(404); return res.end(); }
    return stufeLiefern(req, res, basis, +avatarStufe[2], 'woche');
  }
  const avatarWeg = p.match(/^\/avatar\/([0-9a-f]{40}\.(jpg|png|webp|gif))$/);
  if (avatarWeg) {
    const datei = path.join(WURZEL, 'library', 'avatare', avatarWeg[1]);
    let daten; try { daten = fs.readFileSync(datei); } catch (e) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' }[avatarWeg[2]], 'Cache-Control': 'max-age=604800' });
    return res.end(daten);
  }

  /* Die Knotenschnur (Caspar_D, 12.11.2026): je Lied mit Text Dauer, Likes und Abschnitte mit Anfangszeit, einmal je
     Katalogstand gerechnet - Herleitung in bin/knotenschnur.js. */
  if (p === '/api/knotenschnur') {
    const k = katalogHolen();
    if (!k) { res.writeHead(503); return res.end('Kein Katalog'); }
    return jsonAntwort(res, require('../bin/knotenschnur.js').stand(k));
  }
  if (p === '/api/raeume') {
    const da = {};
    for (const [r, n] of Object.entries({ klang: 'karte.json', geschichten: 'karte-geschichten.json', suno: 'karte-suno.json' }))
      da[r] = fs.existsSync(path.join(WURZEL, 'library', n));
    return jsonAntwort(res, da);
  }
  /* Gemerkte EQ-Einstellungen je Song. EINE Datei fuer alle Songs
     (exFAT: jede Datei kostet einen Block - Caspar_D, 20.08.2026: "nie
     fuer jeden Song eine Mikrodatei"). Und BEWUSST NICHT in den
     erzeugten Analysedaten (analyse-index, eq-profil, Ablage): die
     werden von den Rechenlaeufen neu geschrieben und wuerden die
     Einstellungen ueberschreiben. Gemessenes gehoert der Maschine,
     Eingestelltes gehoert Caspar_D - getrennte Dateien, beide einzeln. */
  /* DER MESSGANG-ZWISCHENSPEICHER (Caspar_D, 29.08.2026: "es wäre gut,
     wenn alle daten irgendwo zwischengespeichert würden, dann könnte
     die Zusammenfassung damit spielen"). EINE Sammeldatei je Gang
     (exFAT: 1-MB-Bloecke, keine Kleindateien), benannt nach dem
     Startzeitpunkt; jeder Schritt ueberschreibt sie mit dem
     gewachsenen Stand. Die Daten sind nicht reproduzierbar - ein Raum
     an einem Abend laesst sich nicht nachstellen. */
  const DURCHLAEUFE_DATEI = path.join(WURZEL, 'library', 'messungen', 'tontestdurchlaeufe.json');
  if (p === '/api/messungen/durchlauf' && req.method === 'PUT') {
    let roh = '';
    req.on('data', c => { roh += c; if (roh.length > 16 * 1024 * 1024) req.destroy(); });
    req.on('end', () => {
      try {
        const d = JSON.parse(roh);
        const stempel = String(d.begonnen || '').slice(0, 19);
        if (!/^\d{4}-\d{2}-\d{2}T/.test(stempel)) { res.writeHead(400); return res.end(); }
        fs.mkdirSync(path.dirname(DURCHLAEUFE_DATEI), { recursive: true });
        let alle = {}; try { alle = JSON.parse(fs.readFileSync(DURCHLAEUFE_DATEI, 'utf8')); } catch (e) {}
        alle[stempel] = d.daten || d;
        fs.writeFileSync(DURCHLAEUFE_DATEI, JSON.stringify(alle));
        jsonAntwort(res, { ok: true, durchlauf: stempel, anzahl: Object.keys(alle).length });
      } catch (e) { jsonAntwort(res, { ok: false, fehler: e.message }, 400); }
    });
    return;
  }
  if (p === '/api/messungen/durchlauf' && req.method === 'GET') {
    try {
      const alle = JSON.parse(fs.readFileSync(DURCHLAEUFE_DATEI, 'utf8'));
      const namen = Object.keys(alle).sort();
      if (!namen.length) return jsonAntwort(res, { ok: false, fehler: 'noch kein Durchlauf gespeichert' }, 404);
      const name = namen[namen.length - 1];
      return jsonAntwort(res, { ok: true, name, durchlauf: alle[name] });
    } catch (e) { return jsonAntwort(res, { ok: false, fehler: 'noch kein Durchlauf gespeichert' }, 404); }
  }
  if (p === '/api/messungen/durchlaeufe' && req.method === 'GET') {
    try {
      const alle = JSON.parse(fs.readFileSync(DURCHLAEUFE_DATEI, 'utf8'));
      return jsonAntwort(res, { ok: true, durchlaeufe: Object.keys(alle).sort() });
    } catch (e) { return jsonAntwort(res, { ok: true, durchlaeufe: [] }); }
  }
  if (p === '/api/eq' && req.method === 'GET') {
    const f = path.join(WURZEL, 'library', 'eq.json');
    try { return jsonAntwort(res, JSON.parse(fs.readFileSync(f, 'utf8'))); }
    catch (e) { return jsonAntwort(res, {}); }
  }
  if (p.startsWith('/api/eq/') && req.method === 'PUT') {
    const id = p.slice('/api/eq/'.length);
    if (!/^[0-9a-f-]{36}$/.test(id)) { res.writeHead(400); return res.end(); }
    let roh = '';
    req.on('data', c => { roh += c; if (roh.length > 8192) req.destroy(); });
    req.on('end', () => {
      const f = path.join(WURZEL, 'library', 'eq.json');
      let alle = {}; try { alle = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) {}
      let d = null; try { d = JSON.parse(roh); } catch (e) {}
      /* Kerbe je Song (23.08.2026): { hz, db, q } - mitgemerkt, wenn gesetzt */
      const kerbe = d && d.kerbe && +d.kerbe.hz > 0 ? { hz: +(+d.kerbe.hz).toFixed(1), db: +(+d.kerbe.db).toFixed(1), q: +(+d.kerbe.q).toFixed(1) } : null;
      if (d && ((Array.isArray(d.gains) && d.gains.some(g => g)) || kerbe)) alle[id] = { gains: (d.gains || []).slice(0, 8).map(g => +(+g).toFixed(1)), ...(kerbe ? { kerbe } : {}) };
      else delete alle[id];
      fs.writeFileSync(f, JSON.stringify(alle, null, 1));
      jsonAntwort(res, { ok: true });
    });
    return;
  }

  /* Eigene Notizen je Song - das Werkstattbuch (Caspar_D, 20.08.2026:
     "ich denke, das traegt"). EINE Datei, nie Teil der Suno-Daten,
     nie im ZIP fuer Dritte (paket.js prueft library/ ohnehin).
     GET liefert alle; PUT /api/notiz/<id> setzt eine (leer = weg). */
  if (p === '/api/notizen') {
    const f = path.join(WURZEL, 'library', 'notizen.json');
    try { return jsonAntwort(res, JSON.parse(fs.readFileSync(f, 'utf8'))); }
    catch (e) { return jsonAntwort(res, {}); }
  }
  if (p.startsWith('/api/notiz/') && req.method === 'PUT') {
    const id = p.slice('/api/notiz/'.length);
    if (!/^[0-9a-f-]{36}$/.test(id)) { res.writeHead(400); return res.end(); }
    let roh = '';
    req.on('data', c => { roh += c; if (roh.length > 65536) req.destroy(); });
    req.on('end', () => {
      const f = path.join(WURZEL, 'library', 'notizen.json');
      let alle = {}; try { alle = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) {}
      let text = ''; try { text = String(JSON.parse(roh).text || ''); } catch (e) {}
      if (text.trim()) alle[id] = { text, stand: new Date().toISOString() };
      else delete alle[id];
      fs.writeFileSync(f, JSON.stringify(alle, null, 1));
      jsonAntwort(res, { ok: true, anzahl: Object.keys(alle).length });
    });
    return;
  }

  /* INSTRUMENTAL VON HAND (Caspar_D, 25.08.2026: "es sollte in
     KlangTresor moeglich sein, Songs einen Instrumental Tag zu
     verpassen. Dann weiss Klangtresor sofort, hier keine
     Stimm-Analysen machen").

     Eine eigene Datei, wie die Notizen - Caspar_Ds Urteil gehoert nicht
     in Sunos Daten. Drei Zustaende, nicht zwei: fehlt der Eintrag, gilt
     die Automatik (kein Liedtext = instrumental); 'true' und 'false'
     uebersteuern sie in beide Richtungen. Ein Stueck mit gesprochenem
     Text kann instrumental gemeint sein, ein Naturklang mit Refrain
     nicht.

     PUT mit {wert:true|false|null} - null loescht den Eintrag und gibt
     die Entscheidung an die Automatik zurueck. */
  if (p === '/api/instrumental') {
    const f = path.join(WURZEL, 'library', 'instrumental.json');
    try { return jsonAntwort(res, JSON.parse(fs.readFileSync(f, 'utf8'))); }
    catch (e) { return jsonAntwort(res, {}); }
  }
  /* AUS DEM TRESOR NEHMEN (Caspar_D, 26.10.2026: ein Titel war kurz oeffentlich, wurde zurueckgezogen und neu gemacht).
     Seit 27.10.2026 ein Merkmal statt Ordnerumzug: der Titel kommt in library/abgelegt.json, seine Dateien bleiben in
     songs/<id>/, der Server blendet ihn aus (katalogHolen). Steht er bei Suno oeffentlich, holt bin/aufbereiten.js ihn
     beim naechsten Lauf zurueck („oeffentlich bei Suno schlaegt Ablage“). Im Profil: Liste, Zurueckholen, Loeschen. */
  /* DER TAB „SYSTEM" IM PROFIL (28.10.2026): was da ist, was fehlt - nur nachsehen, nichts holen (bin/system.js). */
  /* KLANGTRESOR BEENDEN (29.10.2026). Caspar_D: Linux und Mac ohne Terminalfenster, beenden ueber „Beides" - das
     Symbol im Panel und dieser Knopf in Profil → System als Rueckfall (etwa GNOME ohne AppIndicator). Code 0 heisst
     fuer bin/starten.js und die Symbole (bin/linux/klangtresor-symbol.py, bin/windows/KlangTresor.cs): gewollt, nicht
     neu starten. Nur am Rechner selbst - nicht vom Handy im WLAN -, nicht im Container (dort beendet man den
     Container). */
  /* DIE OFFENEN SEITEN (Caspar_D, 29.10.2026: „klangtresor soll nicht ein extra neuen tab aufmachen im browser, wenn
     schon einer da ist"). Jede Seite haelt hier eine Leitung (Server-Sent Events); so weiss der Server genau, wie viele
     Tabs auf DIESEM Rechner offen sind - ein Handy im WLAN zaehlt nicht, es oeffnet ja keinen Tab am Rechner. Die
     Starter (KlangTresor.exe, die Mac-App, das Linux-Symbol, bin/starten.js) fragen vor dem Oeffnen POST
     /api/seite/zeigen: ist eine offen, bekommt sie „zeigen" (sie blinkt im Tab, wenn sie im Hintergrund liegt) und
     der Starter oeffnet keinen neuen Tab. retry 1000: nach einem Neustart des Servers ist die Leitung binnen einer
     Sekunde wieder da; der Kommentar alle 25 s haelt sie durch Proxys und Schlafmodi offen. */
  if (p === '/api/seite/draht') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'Connection': 'keep-alive' });
    res.write('retry: 1000\n\n');
    const eintrag = { res, lokal: vomRechnerSelbst(req) };
    SEITEN.add(eintrag);
    const puls = setInterval(() => { try { res.write(': da\n\n'); } catch (e) {} }, 25000);
    req.on('close', () => { clearInterval(puls); SEITEN.delete(eintrag); });
    return;
  }
  if (p === '/api/seite/zeigen' && req.method === 'POST') {
    if (!vomRechnerSelbst(req)) return jsonAntwort(res, { fehler: 'nur vom Rechner selbst' }, 403);
    const lokal = [...SEITEN].filter(e => e.lokal);
    for (const e of lokal) { try { e.res.write('event: zeigen\ndata: 1\n\n'); } catch (x) {} }
    return jsonAntwort(res, { offen: lokal.length });
  }
  if (p === '/api/system/beenden' && req.method === 'POST') {
    if (!vomRechnerSelbst(req) || IM_CONTAINER) return jsonAntwort(res, { ok: false, grund: IM_CONTAINER ? 'container' : 'nicht_lokal' }, 403);
    jsonAntwort(res, { ok: true });
    console.log('\n  KlangTresor wird beendet (Profil → System).\n');
    setTimeout(() => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 2000); }, 300);
    return;
  }
  if (p === '/api/system' && req.method === 'GET') {
    const sys = require('../bin/system.js');
    sys.stand().then(s => jsonAntwort(res, { ...s, lokal: vomRechnerSelbst(req), container: IM_CONTAINER, eingefroren: EINGEFROREN, auftrag: sys.auftragStand() }))
      .catch(e => jsonAntwort(res, { fehler: e.message }, 500));
    return;
  }
  /* DER MODELLORDNER (28.10.2026): „Ändern …" im Tab - das Ordnerfenster des Systems, dann nur merken, wo die Modelle
     jetzt liegen (nichts wird verschoben). Nur am Rechner selbst; im Container kommt der Ordner aus docker/.env. */
  if (p === '/api/system/modellordner' && req.method === 'POST') {
    if (!vomRechnerSelbst(req)) return jsonAntwort(res, { ok: false, grund: 'nicht_lokal' }, 403);
    if (!eigeneSeite(req)) return jsonAntwort(res, { ok: false, grund: 'fremde_seite' }, 403);
    if (EINGEFROREN || IM_CONTAINER) return jsonAntwort(res, { ok: false, grund: IM_CONTAINER ? 'container' : 'eingefroren' }, 409);
    const mo = require('../bin/modellordner.js');
    const r = require('../bin/ordnerdialog.js').ordnerWaehlen(mo.modellOrdner(), 'Ordner der KI-Modelle');
    if (!r.pfad) return jsonAntwort(res, { ok: false, grund: r.ging ? 'abgebrochen' : 'kein_fenster' });
    return jsonAntwort(res, { ok: true, pfad: mo.modellOrdnerSetzen(r.pfad) });
  }
  if (p === '/api/system/auftrag' && req.method === 'GET') return jsonAntwort(res, require('../bin/system.js').auftragStand() || {});
  /* HOLEN UND UPDATE (28.10.2026) - nur vom Rechner selbst: sonst koennte jedes Geraet im Heimnetz Programmcode
     nachladen lassen. Der Auftrag laeuft losgeloest (bin/auftrag.js) und ueberlebt den Neustart nach einem Update. */
  if (p === '/api/system/holen' && req.method === 'POST') {
    if (!vomRechnerSelbst(req)) return jsonAntwort(res, { ok: false, grund: 'nicht_lokal' }, 403);
    if (!eigeneSeite(req)) return jsonAntwort(res, { ok: false, grund: 'fremde_seite' }, 403);
    if (EINGEFROREN) return jsonAntwort(res, { ok: false, grund: 'eingefroren' }, 405);
    const was = u.searchParams.get('was') || '';
    if (was === 'update' && IM_CONTAINER) return jsonAntwort(res, { ok: false, grund: 'container' }, 409);
    require('../bin/system.js').auftragStarten(was).then(r => jsonAntwort(res, r, r.ok ? 200 : 409))
      .catch(e => jsonAntwort(res, { ok: false, grund: e.message }, 500));
    return;
  }
  if (p === '/api/ablage' && req.method === 'GET') {
    const l = listeLesen(ABGELEGT);
    return jsonAntwort(res, { titel: Object.entries(l).map(([id, e]) => ({ id, ...e }))
      .sort((x, y) => String(y.abgelegt).localeCompare(String(x.abgelegt))) });
  }
  /* SUNOS ANALYSE: EIGENER LESENDER ZUGANG (bin/suno-zugang.js, Caspar_D 21.12.2026, Weg „B“). Der Server
     verbindet und trennt nur; erneuert wird ausschliesslich in bin/suno-analyse.js, weil der Schluessel rotiert. */
  if (p === '/api/suno-zugang' && req.method === 'GET') return jsonAntwort(res, require('../bin/suno-zugang.js').stand());
  if (p === '/api/suno-zugang/start' && req.method === 'POST') {
    const rueck = 'http://' + (req.headers.host || ('127.0.0.1:' + PORT)) + '/api/suno-zugang/rueck';
    require('../bin/suno-zugang.js').starten(rueck)
      .then(adresse => jsonAntwort(res, { ok: true, adresse }))
      .catch(e => jsonAntwort(res, { ok: false, grund: e.message }, 502));
    return;
  }
  if (p === '/api/suno-zugang/rueck' && req.method === 'GET') {
    const q = new URL(req.url, 'http://x').searchParams;
    const seite = (titel, text) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><meta charset="utf-8"><title>KlangTresor</title><body style="background:#111;color:#ddd;font:16px system-ui;padding:40px">'
        + '<h2 style="font-weight:500">' + titel + '</h2><p>' + text + '</p></body>'); };
    if (q.get('error')) return seite('Nicht verbunden', 'Suno meldet: ' + String(q.get('error')).replace(/[<>&]/g, '') + '. Du kannst dieses Fenster schließen.');
    require('../bin/suno-zugang.js').rueckruf(q.get('code') || '', q.get('state') || '')
      .then(r => r.ok ? seite('Mit Suno verbunden', 'Der KlangTresor darf jetzt Sunos Analyse deiner Lieder lesen. Du kannst dieses Fenster schließen.')
                      : seite('Nicht verbunden', r.grund))
      .catch(e => seite('Nicht verbunden', String(e.message).replace(/[<>&]/g, '')));
    return;
  }
  if (p === '/api/suno-zugang/trennen' && req.method === 'POST') {
    require('../bin/suno-zugang.js').trennen().then(() => jsonAntwort(res, { ok: true })).catch(e => jsonAntwort(res, { ok: false, grund: e.message }, 500));
    return;
  }
  if (p.startsWith('/api/ablegen/') && req.method === 'POST') {
    const id = p.slice('/api/ablegen/'.length);
    if (!/^[0-9a-f-]{36}$/.test(id)) { res.writeHead(400); return res.end(); }
    const kd = katalogHolen(); const s = kd && kd.songs && kd.songs[id];
    if (!s) return jsonAntwort(res, { ok: false, grund: 'unbekannt' }, 404);
    const l = listeLesen(ABGELEGT);
    l[id] = { titel: s.titel || '', erstellt: s.erstellt || null, oeffentlich: !!s.oeffentlich, abgelegt: new Date().toISOString() };
    listeSchreiben(ABGELEGT, l);
    return jsonAntwort(res, { ok: true });
  }
  { const m = p.match(/^\/api\/ablage\/([0-9a-f-]{36})\/(zurueck|loeschen)$/);
    if (m && req.method === 'POST') {
      const [, id, was] = m, l = listeLesen(ABGELEGT);
      if (!l[id]) return jsonAntwort(res, { ok: false, grund: 'nicht abgelegt' }, 404);
      const e = l[id]; delete l[id];
      if (was === 'loeschen') {
        /* Endgueltig: Ordner weg, Eintrag auf die Nie-wieder-Liste - der Morgenlauf holt ihn nicht zurueck. */
        try { fs.rmSync(path.join(WURZEL, 'library', 'songs', id), { recursive: true, force: true }); }
        catch (x) { return jsonAntwort(res, { ok: false, grund: x.message }, 500); }
        const g = listeLesen(GELOESCHT); g[id] = { titel: e.titel, erstellt: e.erstellt, geloescht: new Date().toISOString() };
        listeSchreiben(GELOESCHT, g);
      }
      listeSchreiben(ABGELEGT, l);
      return jsonAntwort(res, { ok: true });
    } }

  if (p.startsWith('/api/instrumental/') && req.method === 'PUT') {
    const id = p.slice('/api/instrumental/'.length);
    if (!/^[0-9a-f-]{36}$/.test(id)) { res.writeHead(400); return res.end(); }
    let roh = '';
    req.on('data', c => { roh += c; if (roh.length > 4096) req.destroy(); });
    req.on('end', () => {
      const f = path.join(WURZEL, 'library', 'instrumental.json');
      let alle = {}; try { alle = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) {}
      let wert = null; try { wert = JSON.parse(roh).wert; } catch (e) {}
      if (wert === true || wert === false) alle[id] = { wert, stand: new Date().toISOString() };
      else delete alle[id];
      fs.writeFileSync(f, JSON.stringify(alle, null, 1));
      /* AUFRAEUMEN, wenn instrumental gesetzt wird (Caspar_D: "es sollte
         dann auch zur Folge haben, dass alles geloescht wird, was mit
         vocals zu tun hat, falls doch schon Analysen gelaufen sind").
         Was geloescht wird, meldet die Antwort - der Nutzer soll sehen,
         was sein Haken bewirkt hat. */
      const weg = [];
      /* ZURUECKNEHMEN MUSS AUFRAEUMEN (25.08.2026, beim Testen gefunden:
         ein Haken wurde gesetzt und wieder geloescht - das Flag im
         Katalog blieb stehen, und der Song galt weiter als instrumental,
         obwohl die Handmarkierung fort war). Wer den Haken loest, will
         den Zustand von vorher zurueck. Was geloescht wurde, kommt damit
         nicht wieder - dafuer gibt es die Neurechnung. */
      if (wert !== true) {
        try {
          const zlib = require('node:zlib');
          const kf = path.join(WURZEL, 'library', 'katalog.json.gz');
          const kd = JSON.parse(zlib.gunzipSync(fs.readFileSync(kf)));
          const s = kd.songs && kd.songs[id];
          if (s && s.instrumental) {
            delete s.instrumental;
            if ((s.lyrics && s.lyrics.trim()) || (s.text && s.text.trim())) s.hatGesang = true;
            fs.writeFileSync(kf, zlib.gzipSync(Buffer.from(JSON.stringify(kd))));
            weg.push('Instrumental-Vermerk zurückgenommen');
          }
        } catch (e) { console.error('Katalog nicht zurückgesetzt:', e.message); }
      }
      if (wert === true) {
        // 1. Stimmlage aus toene.json
        const tf = path.join(WURZEL, 'library', 'toene.json');
        try {
          const t = JSON.parse(fs.readFileSync(tf, 'utf8'));
          if (t.songs && t.songs[id] && t.songs[id].stimme) {
            delete t.songs[id].stimme;
            fs.writeFileSync(tf, JSON.stringify(t, null, 0));
            weg.push('Stimmlage');
          }
        } catch (e) {}
        // 2. Whisper-Eintrag aus whisper.ndjson
        const wf = path.join(WURZEL, 'library', 'whisper.ndjson');
        try {
          const zeilen = fs.readFileSync(wf, 'utf8').split('\n');
          const behalten = zeilen.filter(z => {
            if (!z.trim()) return false;
            try { return JSON.parse(z).id !== id; } catch (e) { return true; }
          });
          if (behalten.length < zeilen.filter(z => z.trim()).length) {
            fs.writeFileSync(wf, behalten.join('\n') + '\n');
            weg.push('Whisper-Transkript');
          }
        } catch (e) {}
        // 3. Was im Katalog aus einer Analyse stammt - NICHT Sunos eigene
        //    Angaben. Ein instrumentales Stueck darf einen Lyrics-Prompt
        //    haben (Regieanweisungen, [Intro - instrumental]); der ist
        //    Quelldatum, kein Messergebnis. Gemessen ist, was Whisper
        //    beigesteuert hat.
        try {
          const zlib = require('node:zlib');
          const kf = path.join(WURZEL, 'library', 'katalog.json.gz');
          const kd = JSON.parse(zlib.gunzipSync(fs.readFileSync(kf)));
          const s = kd.songs && kd.songs[id];
          if (s) {
            let geaendert = false;
            if (s.worte && s.worteQuelle === 'whisper') {
              delete s.worte; delete s.worteQuelle; geaendert = true; weg.push('Wort-Zeitmarken (Whisper)');
            }
            if (s.lyrics && s.lyricsQuelle === 'whisper') {
              delete s.lyrics; delete s.lyricsQuelle; geaendert = true; weg.push('Liedtext (Whisper)');
            }
            if (s.hatGesang !== false) { s.hatGesang = false; geaendert = true; }
            if (!s.instrumental) { s.instrumental = true; geaendert = true; }
            if (geaendert) fs.writeFileSync(kf, zlib.gzipSync(Buffer.from(JSON.stringify(kd))));
          }
        } catch (e) { console.error('Katalog nicht aufgeräumt:', e.message); }
      }
      jsonAntwort(res, { ok: true, wert, geloescht: weg, anzahl: Object.keys(alle).length });
    });
    return;
  }

  /* Lyrics aller Songs, klein und flach, fuer die Suche im Suchfeld:
     { id: "text in kleinbuchstaben ohne [anweisungen]" }. Wird erst
     geladen, wenn jemand Freitext tippt, und dann im Browser behalten.
     ~300 KB fuer 257 Texte - ein Abruf, keine Suchanfrage je Tastendruck. */
  if (p === '/api/lyrics-index') {
    const k = katalogHolen();
    if (!k) { res.writeHead(503); return res.end('Kein Katalog'); }
    const aus = {};
    for (const s of Object.values(k.songs))
      if (s.lyrics && s.lyrics.trim())
        aus[s.id] = s.lyrics.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').toLowerCase().trim();
    return jsonAntwort(res, aus);
  }

  /* Welchen Songs fehlt die v3-Spur noch? Fuer die v3-Ernte des
     Lesezeichens: Es fragt hier, holt nur das Fehlende und stoesst
     bei Suno an, was noch nicht gerechnet ist. */
  /* Welchen Songs fehlen Suno-v2-Zeitmarken? (worte fehlt oder kommt
     von Whisper.) Fuer die Nachlade-Option des Lesezeichens - Caspar_Ds
     Frage vom 20.08.2026: rechnet Suno auch v2 erst auf Anfrage?
     Instrumentals ohne Lyrics bleiben draussen - ohne Text gibt es
     nichts auszurichten. */
  if (p === '/api/morgen/v2-fehlt') {
    const k = katalogHolen();
    if (!k) { res.writeHead(503); return res.end('Kein Katalog'); }
    /* VORHANDEN heisst: die Hauptspur kommt von Suno, ODER die v2 liegt als zusaetzliche Spur
       daneben (worteV2). Bis zum 11.09.2026 fragte diese Zeile nur nach der Hauptspur - und weil
       eine nachgeladene v2 Whisper nie ersetzt, sondern als worteV2 danebengelegt wird, blieb jeder
       Whisper-Titel fuer immer in der Liste. Das Lesezeichen holte dieselben Titel jede Nacht neu.
       Caspar_D, 11.09.2026: "warum holt das Lesezeichen jedesmal / Wort-Zeitmarken - 7 geholt /
       jedes mal, kommen die nie an?" - sie kamen an, nur zaehlte sie niemand.
       Belegt an "Bei mir klingelt keiner": 333 Worte in worteV2, trotzdem jede Nacht neu geholt.
       Wie bei v3 zaehlt auch, was als Rohdatei schon daliegt, aber noch nicht verarbeitet ist -
       sonst holt ein zweiter Lauf vor dem Uebernehmen alles noch einmal. Was in den Rohdaten
       zaehlt, entscheidet rohZeitmarken() - und zwar nach einer einzigen Messlatte: es muss
       Woerter ergeben. Eine noch rechnende Antwort (HTTP 202, leere aligned_words) ist keine
       Zeitmarke, der Titel bleibt auf der Liste und der naechste Lauf sammelt sie ein. */
    const hat = new Set(Object.values(k.songs)
      .filter(s => (s.worte && s.worte.length && s.worteQuelle !== 'whisper')
                || (s.worteV2 && s.worteV2.length))
      .map(s => s.id));
    for (const id of rohZeitmarken().v2) hat.add(id);
    const fehlt = Object.values(k.songs)
      .filter(s => !s.fremd && s.lyrics && s.lyrics.trim() && !hat.has(s.id))
      .map(s => s.id);
    return jsonAntwort(res, { fehlt, vorhanden: hat.size });
  }

  if (p === '/api/morgen/v3-fehlt') {
    const k = katalogHolen();
    if (!k) { res.writeHead(503); return res.end('Kein Katalog'); }
    /* Vorhanden = im Katalog (worteV3) ODER als noch unverarbeitete
       Rohdatei im aktiven Ordner - beides nur, wenn Woerter
       herauskommen. Bis zum 16.09.2026 genuegte hier ein vorhandenes
       alignment-Feld, auch ein leeres: der Titel galt als erledigt,
       K.v3ZuWorten machte daraus [], worteV3 blieb ungesetzt, und beim
       naechsten Lauf ging alles von vorn los. Die Messlatte steht jetzt
       einmal in rohZeitmarken(). */
    const hat = new Set(Object.values(k.songs).filter(s => s.worteV3 && s.worteV3.length).map(s => s.id));
    for (const id of rohZeitmarken().v3) hat.add(id);
    /* Ohne Lyrics keine Ausrichtung - die Naturklaenge bleiben draussen. */
    const fehlt = Object.values(k.songs)
      .filter(s => !s.fremd && s.lyrics && s.lyrics.trim() && !hat.has(s.id)).map(s => s.id);
    return jsonAntwort(res, { fehlt, vorhanden: hat.size });
  }

  /* Zeitmarken-Vergleich (20.08.2026): drei Quellen fuer EINEN Song -
     v2 aus dem Katalog (worte), v3 aus der Zeitprobe des Lesezeichens
     (__zeitprobe in einer timing-Rohdatei), Whisper aus whisper.ndjson.
     Fuer das Drei-Zeilen-Karaoke der Albumseite (#vergleich=<id>). */
  if (p.startsWith('/api/zeitprobe/')) {
    const id = p.slice('/api/zeitprobe/'.length);
    if (!/^[0-9a-f-]{36}$/.test(id)) { res.writeHead(400); return res.end(); }
    const k = katalogHolen();
    const song = k && k.songs[id];
    const aus = { titel: song ? song.titel : '',
                  /* v2: entweder die Hauptspur (wenn nicht Whisper),
                     oder die nachgeladene Nebenspur worteV2 - Whisper
                     bleibt Hauptspur, wo es sie gibt (Caspar_Ds Regel). */
                  v2: (song && (song.worteQuelle !== 'whisper' ? song.worte : song.worteV2)) || null,
                  v3: (song && song.worteV3) || null, whisper: null };
    /* v3 vorrangig aus dem Katalog (aufbereiten.js importiert die
       Zeitproben als worteV3). Nur wenn dort nichts steht, die
       Rohdateien absuchen - auch die schon verarbeiteten; die
       Umrechnung der Silbenstuecke liegt in katalog.js. */
    if (!aus.v3) try {
      const wurzelRoh = path.join(WURZEL, 'library', 'roh');
      const dateien = [];
      for (const o of [wurzelRoh, path.join(wurzelRoh, 'verarbeitet')])
        if (fs.existsSync(o)) for (const f of fs.readdirSync(o))
          if (/^timing-.*\.json$/.test(f)) dateien.push(path.join(o, f));
      dateien.sort((x, y) => path.basename(y).localeCompare(path.basename(x)));
      for (const f of dateien) {
        let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { continue; }
        const probe = (j.songs && j.songs.__zeitprobe) || (j.timing && j.timing.__zeitprobe) || j.__zeitprobe;
        if (probe && probe[id]) {
          const roh = probe[id];
          const zuWorten = (d) => Array.isArray(d)
            ? d.map(w => [w.start_s ?? w.start, w.end_s ?? w.end, (w.word ?? w.text ?? '')])
            : K.v3ZuWorten(d);
          if (roh.v3 && roh.v3.state === 'running') aus.v3lauft = true;   // Suno rechnet noch
          if (roh.v3 && !roh.v3.fehler) aus.v3 = zuWorten(roh.v3);
          if (roh.v2 && !roh.v2.fehler && !aus.v2) aus.v2 = zuWorten(roh.v2);
          break;
        }
      }
    } catch (e) {}
    /* Whisper: letzte Zeile fuer die ID gewinnt */
    try {
      const wd = path.join(WURZEL, 'library', 'whisper.ndjson');
      if (fs.existsSync(wd))
        for (const z of fs.readFileSync(wd, 'utf8').split('\n'))
          if (z.trim()) { try { const e = JSON.parse(z); if (e.id === id) aus.whisper = e.worte; } catch (x) {} }
    } catch (e) {}
    return jsonAntwort(res, aus);
  }

  /* LIEDTEXT-ANALYSE (bin/textanalyse.js, 08.11.2026): Silben, Hebungen, Reime, Steckbrief - ohne KI.
     GET  /api/textanalyse/<id>   der gespeicherte Stand aus library/textanalyse.json.gz; fehlt er oder ist der
                                  Liedtext seither geaendert, wird frisch gerechnet (gespeichert: false).
     POST /api/textanalyse        { text } - ein beliebiger Text (Editor der KlangFeder), nicht gespeichert.
     GET  /api/steckbrief?ids=a,b,…[&titel=…]   Steckbrief fuer eine Auswahl; WELCHE Songs, entscheidet der
                                  Aufrufer mit den vorhandenen Wegen (Playlists, Raeume, Nachbarn).
     Gerechnet wird in einem eigenen Prozess (Woerterbuecher 340 MB), den bin/textanalyse.js bei Bedarf startet.
     Fehlen die Woerterbuecher: 409 mit der Liste - geholt wird in Profil → System. */
  if (p === '/api/textanalyse' || p.startsWith('/api/textanalyse/') || p === '/api/steckbrief') {
    const TA = require('../bin/textanalyse.js');
    const fehler = (e) => e && e.fehlen
      ? jsonAntwort(res, { ok: false, grund: 'woerterbuecher', fehlen: e.fehlen }, 409)
      : jsonAntwort(res, { ok: false, grund: (e && e.message) || String(e) }, 500);
    if (p === '/api/textanalyse') {
      if (req.method !== 'POST') return jsonAntwort(res, { ok: false, grund: 'nur POST' }, 405);
      if (!eigeneSeite(req)) return jsonAntwort(res, { ok: false, grund: 'Nur von der eigenen Seite.' }, 403);
      let roh = '';
      req.on('data', c => { roh += c; if (roh.length > 200000) req.destroy(); });
      return req.on('end', () => {
        let text = '';
        try { text = String(JSON.parse(roh || '{}').text || ''); } catch (e) {}
        if (!text.trim()) return jsonAntwort(res, { ok: false, grund: 'kein Text' }, 400);
        TA.anfrage({ art: 'text', text }).then(e => jsonAntwort(res, { ok: true, gespeichert: false, ...e }), fehler);
      });
    }
    const k = katalogHolen();
    if (!k) return jsonAntwort(res, { ok: false, grund: 'kein Katalog' }, 503);
    if (p === '/api/steckbrief') {
      const ids = String(u.searchParams.get('ids') || '').split(',').map(x => x.trim()).filter(x => k.songs[x]);
      const texte = ids.map(id => TA.analyseText(k.songs[id].lyrics).text).filter(t => t && t.trim());
      if (!texte.length) return jsonAntwort(res, { ok: false, grund: 'keine Songs mit Liedtext' }, 400);
      return TA.anfrage({ art: 'set', texte, titel: u.searchParams.get('titel') || 'Set' })
        .then(e => jsonAntwort(res, { ok: true, songs: texte.length, ...e }), fehler);
    }
    const id = p.slice('/api/textanalyse/'.length);
    if (!/^[0-9a-f-]{36}$/.test(id)) { res.writeHead(400); return res.end(); }
    const s = k.songs[id];
    if (!s) return jsonAntwort(res, { ok: false, grund: 'unbekannter Song' }, 404);
    if (!s.lyrics || !s.lyrics.trim()) return jsonAntwort(res, { ok: true, sprache: null, zeilen: [] });
    /* Analysiert wird erst ab [Intro] (TA.analyseText, Caspar_D 11.11.2026); den Text schickt die Antwort mit,
       denn die Lasche zeichnet genau ihn. */
    const q = TA.analyseText(s.lyrics);
    const m = mtimeOder0(TA.DATEI);
    if (m !== textanalyseStand) { textanalyseSpeicher = TA.lesen(); textanalyseStand = m; }
    const e = textanalyseSpeicher && textanalyseSpeicher.kern === TA.kernVersion() && textanalyseSpeicher.songs[id];
    if (e && e.hash === TA.hash(q.text)) return jsonAntwort(res, { ok: true, gespeichert: true, kern: textanalyseSpeicher.kern, ...e, ...q });
    return TA.anfrage({ art: 'text', text: q.text }).then(e => jsonAntwort(res, { ok: true, gespeichert: false, ...e, ...q }), fehler);
  }

  /* SUCHE AUF DEM SERVER (Caspar_D, 13.12.2026, aus den Anregungen, die die KlangFeder gesammelt hat). Bis hierher
     suchte nur die Oberflaeche; wer von aussen fragt, musste alle Texte holen und selbst suchen.
     Getroffen wird wie im Suchfeld (sucheTrifft in web/index.html, Freitext): Klein- und Grossschreibung egal,
     der Suchtext als Ganzes, in Titel, Stil-Prompt und Liedtext; im Liedtext ohne [Marken] und mit einfachen
     Leerzeichen, wie /api/lyrics-index ihn der Seite gibt. Die Filtermarken der Oberflaeche (tonart:, seit: ...)
     gibt es hier nicht - die Titelliste /api/index traegt die Werte, nach denen sie filtern.
     ?q=<Text>  ?in=titel,stil,text (Vorgabe: alle drei)  ?grenze=<n> (Vorgabe 50, hoechstens 500).
     Reihenfolge wie im Raster: neueste zuerst. */
  if (p === '/api/suche') {
    const k = katalogHolen();
    if (!k) return jsonAntwort(res, { ok: false, grund: 'kein Katalog' }, 503);
    const q = String(u.searchParams.get('q') || '').trim().toLowerCase();
    if (!q) return jsonAntwort(res, { ok: false, grund: 'kein Suchtext (q)' }, 400);
    const ORTE = ['titel', 'stil', 'text'];
    const inWunsch = u.searchParams.get('in');
    const orte = inWunsch ? inWunsch.split(',').map(x => x.trim()).filter(x => ORTE.includes(x)) : ORTE;
    if (!orte.length) return jsonAntwort(res, { ok: false, grund: 'in= kennt nur titel, stil, text' }, 400);
    const grenze = Math.min(Math.max(parseInt(u.searchParams.get('grenze'), 10) || 50, 1), 500);
    let liste = schlankeListe || [];
    if (EINGEFROREN) { const da = eingefrorenVorhanden(); liste = liste.filter(s => da.has(s.id)); }
    const treffer = [];
    for (const s of liste) {
      const wo = [];
      if (orte.includes('titel') && (s.titel || '').toLowerCase().includes(q)) wo.push('titel');
      if (orte.includes('stil') && (s.stilPrompt || '').toLowerCase().includes(q)) wo.push('stil');
      let ausschnitt = null;
      const lyrics = orte.includes('text') && (k.songs[s.id] || {}).lyrics;
      if (lyrics) {
        const t = lyrics.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
        const i = t.toLowerCase().indexOf(q);
        if (i >= 0) {
          wo.push('text');
          const a = Math.max(0, i - 60), b = Math.min(t.length, i + q.length + 60);
          ausschnitt = (a > 0 ? '…' : '') + t.slice(a, b) + (b < t.length ? '…' : '');
        }
      }
      if (wo.length) treffer.push({ id: s.id, titel: s.titel, erstellt: s.erstellt, wo, ...(ausschnitt ? { ausschnitt } : {}), ...(s.fremd ? { fremd: true } : {}) });
    }
    return jsonAntwort(res, { ok: true, q, in: orte, anzahl: treffer.length, gekuerzt: treffer.length > grenze, treffer: treffer.slice(0, grenze) });
  }

  /* Das Tempo aus Sunos Schlagzeiten und Sunos benannte Einstellungen rechnet K.schlank fuer die Liste; sie reisen
     mit dem einzelnen Titel mit, damit wer einen Titel fragt (die KlangFeder, 12.12.2026), nicht die ganze Liste
     holen muss. */
  const songMitDazu = (id, s) => {
    const sl = schlankeListe && schlankeListe.find(x => x.id === id);
    const dazu = {};
    if (sl && sl.taktBpm) { dazu.taktBpm = sl.taktBpm; dazu.taktFest = sl.taktFest; }
    if (sl && sl.einstellungen) dazu.einstellungen = sl.einstellungen;
    return Object.keys(dazu).length ? { ...s, ...dazu } : s;
  };

  /* ALLES ZU EINEM TITEL IN EINER ABFRAGE (Caspar_D, 13.12.2026, aus den Anregungen ueber die KlangFeder).
     Buendelt, was sonst sechs Abfragen braucht: den Titel wie /api/song/<id>, die Analyse-Kennwerte
     (analyse-index.json), das Klangbild des Hoermodells (klang.json, ohne die 1280 Zahlen des Fingerabdrucks),
     die zehn naechsten Nachbarn je Raum (karte.json, karte-geschichten.json), die Reaktionen wie
     /api/kommentare/<id> und die Textanalyse.
     Die Textanalyse kommt NUR, wenn sie fuer genau diesen Text schon gerechnet liegt; sonst steht dort
     { gerechnet: false } mit der Abfrage, die sie rechnet. Eine Buendelabfrage soll nicht still einen
     Rechenlauf ausloesen. Was fehlt (nie analysiert, kein Raum gerechnet), ist null - nicht weggelassen.
     Weggelassen sind nur die wellenStufen des Titels: Zeichendaten fuer die Wellenform, bis 400 KB je Titel,
     vier Fuenftel des Buendels; wer sie braucht, holt /api/song/<id>. */
  const buendel = p.match(/^\/api\/song\/([0-9a-f-]{36})\/alles$/);
  if (buendel) {
    const id = buendel[1];
    const k = katalogHolen();
    const s = k && k.songs[id];
    if (!s) return jsonAntwort(res, { ok: false, grund: 'unbekannter Song' }, 404);
    const kl = jsonGemerkt('klang.json');
    const ke = kl && kl.songs && kl.songs[id];
    const nachbarn = {};
    for (const [raum, datei] of [['klang', 'karte.json'], ['geschichten', 'karte-geschichten.json'], ['suno', 'karte-suno.json']]) {
      const karte = jsonGemerkt(datei);
      const e = karte && Array.isArray(karte.songs) && karte.songs.find(x => x.id === id);
      nachbarn[raum] = e && Array.isArray(e.nachbarn)
        ? e.nachbarn.slice(0, 10).map(([nid, abstand]) => ({ id: nid, titel: (k.songs[nid] || {}).titel || null, abstand }))
        : null;
    }
    let textanalyse = null;
    if (s.lyrics && s.lyrics.trim()) {
      const TA = require('../bin/textanalyse.js');
      const q = TA.analyseText(s.lyrics);
      const m = mtimeOder0(TA.DATEI);
      if (m !== textanalyseStand) { textanalyseSpeicher = TA.lesen(); textanalyseStand = m; }
      const e = textanalyseSpeicher && textanalyseSpeicher.kern === TA.kernVersion() && textanalyseSpeicher.songs[id];
      textanalyse = e && e.hash === TA.hash(q.text)
        ? { gerechnet: true, kern: textanalyseSpeicher.kern, ...e }
        : { gerechnet: false, abfrage: '/api/textanalyse/' + id };
    }
    const ai = analyseIndexHolen();
    return jsonAntwort(res, {
      ok: true,
      song: (({ wellenStufen, ...rest }) => rest)(songMitDazu(id, s)),
      analyse: (ai && ai[id]) || null,
      klang: ke ? { modell: kl.modell, genre: ke.genre, stimmung: ke.stimmung, instrumente: ke.instrumente, stile: ke.stile } : null,
      nachbarn,
      reaktionen: reaktionenFuer(id),
      textanalyse,
    });
  }

  // Einzelner Song mit allem: Lyrics, Prompts, Zählerverlauf
  if (p.startsWith('/api/song/')) {
    const id = p.slice('/api/song/'.length);
    if (!/^[0-9a-f-]{36}$/.test(id)) { res.writeHead(400); return res.end(); }
    const k = katalogHolen();
    const s = k && k.songs[id];
    if (!s) { res.writeHead(404); return res.end('Unbekannter Song'); }
    return jsonAntwort(res, songMitDazu(id, s));
  }

  /* Profilbild. Es gehört dem Konto, nicht dem Programm, und liegt
     deshalb in library/ statt in web/. Die Endung steht nicht fest -
     Suno liefert webp, jpg oder png -, also wird gesucht. Fehlt es
     (etwa vor dem ersten Ladelauf), gibt es 404 und die Oberfläche
     blendet das Bild aus. */
  if (p === '/avatar') {
    const ordner = path.join(WURZEL, 'library');
    for (const e of ['webp','jpg','jpeg','png','gif']) {
      const f = path.join(ordner, 'avatar.' + e);
      if (fs.existsSync(f)) return liefere(req, res, f);
    }
    res.writeHead(404); return res.end();
  }

  /* Das Titelbild des Profils, nach demselben Muster wie /avatar: in
     library/, Endung gesucht, 404 wenn es fehlt (Caspar_D, 26.08.2026). */
  if (p === '/profilbild') {
    const ordner = path.join(WURZEL, 'library');
    for (const e of ['webp','jpg','jpeg','png','gif']) {
      const f = path.join(ordner, 'profilbild.' + e);
      if (fs.existsSync(f)) return liefere(req, res, f);
    }
    res.writeHead(404); return res.end();
  }

  // Playlist-Cover. Eigener Pfad, weil sie zu keinem Song gehören.
  if (p.startsWith('/playlistbild/')) {
    const ziel = sicherer(PLAYLISTBILDER, p.slice('/playlistbild/'.length));
    if (!ziel) { res.writeHead(403); return res.end(); }
    return liefere(req, res, ziel);
  }

  // Mediendateien
  /* EIGENE ARTWORKS (Caspar_D, 26.08.2026: "Artwork zuordnen, die Suno
     wegen puritanischer Engstirnigkeit abgelehnt hat").

     Welche Songs ein selbst zugeordnetes Bild oder Video haben, weiss
     nur die Platte. Die Oberflaeche holt die Liste einmal, statt fuer
     321 Kacheln je eine Datei zu erfragen und 300 Fehlschlaege zu
     ernten.

     eigen.mp4 und eigen.jpg heissen absichtlich anders als Sunos
     artwork.mp4 und cover.jpg: So faellt kein Medienlauf darueber her,
     man sieht jederzeit, was von wem stammt, und Loeschen macht es
     rueckgaengig. */
  /* MEHRERE EIGENE VIDEOS UND BILDER (Caspar_D, 11.09.2026: "erstmal kann nur ein
     handmade Video gespeichert werden, Tarja 'missbraucht' das gerade fuer
     Hook-Videos aus Suno"). Nr. 1 bleibt eigen.mp4/eigen.jpg, danach eigen-2.mp4,
     eigen-3.mp4 ... Vergeben wird immer hoechste + 1; die hoechste Nummer ist damit
     das juengste - die Vorgabe fuers Zeigen. (Loest man die hoechste, kehrt ihre
     Nummer beim naechsten Upload wieder; liefere() gibt eigen* darum nie lange
     in den Browser-Vorrat.) */
  const eigenName = (ext, nr) => (nr > 1 ? 'eigen-' + nr + '.' + ext : 'eigen.' + ext);
  const eigenNummern = (ordner) => {
    const aus = { mp4: [], jpg: [] };
    let namen = []; try { namen = fs.readdirSync(ordner); } catch (e) {}
    for (const n of namen) {
      const mm = /^eigen(?:-(\d+))?\.(mp4|jpg)$/.exec(n); if (!mm) continue;
      try { if (fs.statSync(path.join(ordner, n)).size <= 0) continue; } catch (e) { continue; }
      aus[mm[2]].push(mm[1] ? parseInt(mm[1], 10) : 1);
    }
    aus.mp4.sort((a, b) => a - b); aus.jpg.sort((a, b) => a - b);
    return aus;
  };
  /* FRUEHERE SUNO-FASSUNGEN UND DIE VORGABE (Caspar_D, 26.11.2026). bin/laden.js loest ein Video, das Suno
     getauscht hat, nach artwork.<Datum>.mp4 ab, statt es zu loeschen.
     KEINER GEWINNT HINTER DEN KULISSEN (Caspar_D, 02.12.2026: „es muß eine aktive Wahl geben"). Ohne Wahl
     zeigt ein Titel Sunos aktuelles Video; nur wo Suno keines hat, laeuft, was da ist (Clip, sonst das
     juengste eigene). Alles andere ist eine Vorgabe aus dem Mediendialog: 'suno', 'clip', 'eigen<n>' oder
     'frueher:<Datum>'. Bis zum 02.12.2026 galt still „Clip vor eigenem vor Suno" - was damals lief, wurde
     einmal als Wahl eingetragen (_uebernommen), sichtbar aenderte sich nichts. Wer einen Clip sichert oder
     ein Video hochlaedt, waehlt es damit (Caspar_D: 3a).
     Gemerkt in library/bewegtbild-vorgabe.json - eine Datei fuer alle Titel, nicht eine je Titel (auf der
     Arbeitsplatte belegt jede Datei einen 1-MB-Block). */
  const VORGABE_DATEI = path.join(WURZEL, 'library', 'bewegtbild-vorgabe.json');
  const vorgabenLesen = () => { try { return JSON.parse(fs.readFileSync(VORGABE_DATEI, 'utf8')) || {}; } catch (e) { return {}; } };
  const vorgabenSichern = (v) => { const z = VORGABE_DATEI + '.neu'; fs.writeFileSync(z, JSON.stringify(v, null, 1)); fs.renameSync(z, VORGABE_DATEI); };
  const FRUEHER = /^artwork\.(\d{4}-\d{2}-\d{2}(?:-\d+)?)\.mp4$/;
  if (p === '/api/eigen-artwork') {
    const raus = {}, vorgaben = vorgabenLesen();
    try {
      for (const d of fs.readdirSync(SONGS)) {
        const o = path.join(SONGS, d);
        let st; try { st = fs.statSync(o); } catch (e) { continue; }
        if (!st.isDirectory()) continue;
        const hat = {};
        /* Ton kommt dazu (Tarja über Caspar_D, 27.08.2026: "auch mp3's
           hochladen können, die das vorhandene nicht ersetzen aber
           überstimmen" - "wie bei den artwork und videos"). Dasselbe
           Muster: eigen.mp3 / eigen.wav stehen neben Sunos audio.*.
           WAV zuerst: wer eine Studio-WAV legt, soll sie hoeren, nicht
           eine aeltere eigen.mp3. */
        /* Das vierte Eigene ist kein Medium, sondern ein Rezept: eigen-effekt.json
           traegt den Effektclip aus dem Effektclip-Studio (Caspar_D,
           09.09.2026: "ein preset an den Titel gebunden" - die App malt es live). */
        for (const datei of ['eigen.wav', 'eigen.mp3']) {
          try {
            if (fs.statSync(path.join(o, datei)).size > 0) { hat.ton = true; hat.tonDatei = datei; break; }
          } catch (e) {}
        }
        try { if (fs.statSync(path.join(o, 'eigen-effekt.json')).size > 0) hat.effekt = true; } catch (e) {}
        /* video/bild bleiben als Ja/Nein (Altbestand der Oberflaeche), dazu die Nummern. */
        const nn = eigenNummern(o);
        if (nn.mp4.length) { hat.video = true; hat.videos = nn.mp4; }
        if (nn.jpg.length) { hat.bild = true; hat.bilder = nn.jpg; }
        /* fruehere Suno-Fassungen, aelteste zuerst - ihre Stelle in der Liste aendert sich nie, es kommen nur neuere dazu */
        let namen = []; try { namen = fs.readdirSync(o); } catch (e) {}
        const frueher = namen.map(n => (FRUEHER.exec(n) || [])[1]).filter(Boolean).sort();
        if (frueher.length) hat.frueher = frueher;
        if (vorgaben[d]) hat.vorgabe = vorgaben[d];
        if (Object.keys(hat).length) raus[d] = hat;
      }
    } catch (e) {}
    /* ... und was davon im Behaelter liegt (Stick): songs/<id>/eigen.* */
    const b = behaelterHolen();
    if (b) for (const rel of b.liste('songs/')) {
      const m = /^songs\/([^/]+)\/eigen(?:-(\d+))?(?:-effekt)?\.(mp4|jpg|mp3|wav|json)$/.exec(rel); if (!m) continue;
      const e = b.eintrag(rel); if (!e || !e.l) continue;
      const feld = { mp4: 'video', jpg: 'bild', mp3: 'ton', wav: 'ton', json: 'effekt' }[m[3]];
      const h = (raus[m[1]] = raus[m[1]] || {}); h[feld] = true;
      if (feld === 'ton' && h.tonDatei !== 'eigen.wav') h.tonDatei = 'eigen.' + m[3];
      if (m[3] === 'mp4' || m[3] === 'jpg') {
        const liste = m[3] === 'mp4' ? 'videos' : 'bilder', nr = m[2] ? parseInt(m[2], 10) : 1;
        h[liste] = (h[liste] || []); if (!h[liste].includes(nr)) h[liste].push(nr); h[liste].sort((x, y) => x - y);
      }
    }
    /* Einmal: was bis zum 02.12.2026 still lief, wird zur Wahl - Clip vor eigenem (so lief es). */
    if (!vorgaben._uebernommen) {
      for (const [d, h] of Object.entries(raus)) {
        if (vorgaben[d] || !(h.effekt || h.video)) continue;
        vorgaben[d] = h.effekt ? 'clip' : 'eigen' + ((h.videos && h.videos.length) ? h.videos[h.videos.length - 1] : 1);
        h.vorgabe = vorgaben[d];
      }
      vorgaben._uebernommen = new Date().toISOString().slice(0, 10);
      try { vorgabenSichern(vorgaben); } catch (e) {}
    }
    return jsonAntwort(res, { songs: raus, anzahl: Object.keys(raus).length });
  }

  /* EIGENES ARTWORK ABLEGEN UND WIEDER LOESEN (Caspar_D, 26.08.2026:
     "wir haben schon ein abzeichen, um text hinzuzufügen, dort könnte
     man in diesem context auch einen videoupload einbauen").

     KEIN MULTIPART. Die Datei kommt roh im Rumpf, die Art steht im
     Content-Type. Ein Zerleger fuer multipart/form-data waere hundert
     Zeilen Zustandsmaschine fuer genau eine Datei je Anfrage - der
     Browser kann eine Datei auch einfach als Rumpf schicken.

     DER DECKEL ist eine Notbremse gegen den Fehlgriff, nicht gegen
     Angreifer: Wer versehentlich einen Film statt eines Artworks
     zieht, soll nicht die Platte fuellen. Studio-WAV darf bis 2 GB
     (Tarja, 07.10.2026: 1,7 GB ließen sich sonst nicht ablegen). Der
     Rumpf geht auf die Platte, nicht in den Speicher. */
  if (p.startsWith('/api/bewegtbild-vorgabe/') && (req.method === 'PUT' || req.method === 'DELETE')) {
    const id = p.slice('/api/bewegtbild-vorgabe/'.length);
    if (!/^[A-Za-z0-9._-]+$/.test(id) || !sicherer(SONGS, id)) return jsonAntwort(res, { ok: false, grund: 'Ungültige Kennung.' }, 400);
    if (req.method === 'DELETE') { const v = vorgabenLesen(); delete v[id]; vorgabenSichern(v); return jsonAntwort(res, { ok: true }); }
    let rumpf = ''; req.on('data', (c) => { rumpf += c; if (rumpf.length > 1000) req.destroy(); });
    req.on('end', () => {
      let k = ''; try { k = String(JSON.parse(rumpf).k || ''); } catch (e) {}
      if (!/^(suno|clip|eigen\d{1,3}|frueher:\d{4}-\d{2}-\d{2}(-\d+)?)$/.test(k)) return jsonAntwort(res, { ok: false, grund: 'Unbekannte Vorgabe.' }, 400);
      const v = vorgabenLesen(); v[id] = k; vorgabenSichern(v);
      jsonAntwort(res, { ok: true, vorgabe: k });
    });
    return;
  }
  if (p.startsWith('/api/eigen-artwork/')) {
    /* p ist schon entschluesselt - ein zweites decodeURIComponent wirft
       bei einem '%' im Rest (etwa /api/eigen-artwork/%25zz). */
    let id = '';
    try { id = decodeURIComponent(p.slice('/api/eigen-artwork/'.length)); } catch (e) { id = ''; }
    const ordner = id && sicherer(SONGS, id);
    if (!ordner || !/^[A-Za-z0-9._-]+$/.test(id))
      return jsonAntwort(res, { ok: false, grund: 'Ungültige Kennung.' }, 400);

    if (req.method === 'DELETE') {
      /* ?was=bild oder ?was=video entfernt nur das eine; ohne Angabe
         beides. Titelbild und Video sind getrennte Entscheidungen -
         wer das Video wegnimmt, will nicht auch sein Titelbild los. */
      const was = (u.searchParams.get('was') || '').toLowerCase();
      const nr = Math.max(1, parseInt(u.searchParams.get('nr') || '1', 10) || 1);   /* ?nr=2 nimmt eigen-2.mp4 */
      const nn = eigenNummern(ordner);
      const namen = was === 'bild' ? [eigenName('jpg', nr)]
                  : was === 'video' ? [eigenName('mp4', nr)]
                  : was === 'ton' ? ['eigen.mp3', 'eigen.wav']
                  : was === 'effekt' ? ['eigen-effekt.json']
                  : [...nn.mp4.map(n => eigenName('mp4', n)), ...nn.jpg.map(n => eigenName('jpg', n)), 'eigen.mp3', 'eigen.wav', 'eigen-effekt.json'];
      let weg = 0;
      for (const n of namen) {
        const f = path.join(ordner, n);
        try { if (fs.existsSync(f)) { fs.unlinkSync(f); weg++; } } catch (e) {}
      }
      return jsonAntwort(res, { ok: true, entfernt: weg });
    }

    if (req.method === 'PUT' || req.method === 'POST') {
      const typ = String(req.headers['content-type'] || '').split(';')[0].toLowerCase();
      let dateiname = '';
      try { dateiname = decodeURIComponent(String(req.headers['x-dateiname'] || '')); } catch (e) { dateiname = ''; }
      /* Die Art steht im Content-Type. Bei Ton ist der Behaelter
         vielfältiger als bei Bild und Video: Ein MP3 kommt je nach
         Browser als audio/mpeg, audio/mp3 oder audio/mpeg3 an.
         WAV bleibt WAV (eigen.wav) - 1,7 GB Studio-Dateien puffern
         wir nicht mehr als MP3-Namen im Speicher (Tarja, 07.10.2026).
         Linux-Drops haben oft keinen MIME; dann gilt der Dateiname. */
      /* Video und Bild: ohne ?nr kommt die Datei als NEUE Nummer dazu (hoechste + 1),
         mit ?nr=N ersetzt sie genau diese. Ton und Rezept gibt es je einmal. */
      const ext = /^video\//.test(typ) ? 'mp4' : /^image\//.test(typ) ? 'jpg' : null;
      const wunsch = parseInt(u.searchParams.get('nr') || '', 10);
      const nKlein = dateiname.toLowerCase();
      const tonName = () => {
        if (typ.includes('wav') || typ === 'audio/wave' || /\.wav$/.test(nKlein)) return 'eigen.wav';
        if (/^audio\//.test(typ) || /\.(mp3|mpeg|mpga|m4a|aac|ogg|flac|aiff|aif)$/.test(nKlein)) return 'eigen.mp3';
        return null;
      };
      const rezept = /^application\/json/.test(typ);
      const ton = !ext && !rezept ? tonName() : null;
      if (!ext && !ton && !rezept) return jsonAntwort(res, { ok: false, grund: 'Nur Video, Bild, Ton oder Effekt-Rezept.' }, 415);
      /* Video-Nummer erst nach dem Rumpf (sonst gleiche Nummer bei zwei
         gleichzeitigen Uploads). Ton und Rezept haben feste Namen. */
      const nameFuer = () => {
        if (rezept) return 'eigen-effekt.json';
        if (ton) return ton;
        const nn = eigenNummern(ordner)[ext];
        return eigenName(ext, wunsch > 0 ? wunsch : (nn.length ? nn[nn.length - 1] + 1 : 1));
      };
      /* Leerlaufwaechter statt requestTimeout (siehe http.createServer):
         greift nur, wenn zwei Minuten gar nichts kommt - ein langsamer,
         aber stetiger 2-GB-Upload laeuft durch. destroy() loest 'aborted'
         bzw. 'error' aus, dort wird die .teil weggeraeumt. */
      req.setTimeout(120000, () => req.destroy());
      /* 2 GB: Studio-WAV (Tarja 1,7 GB). Nicht den Rumpf im Speicher
         sammeln - direkt auf die Platte, sonst knallt der Heap. */
      const DECKEL = 2 * 1024 * 1024 * 1024;
      try { fs.mkdirSync(ordner, { recursive: true }); }
      catch (e) { return jsonAntwort(res, { ok: false, grund: 'Songordner lässt sich nicht anlegen: ' + String(e.message || e) }, 500); }
      /* RESTE ALTER LAEUFE (07.10.2026). Stirbt der Server mitten im
         Upload (Neustart nach Codeaenderung, Stecker), bleibt eine .teil
         liegen - bei Studio-WAV bis zu 2 GB. Beim naechsten Upload in
         denselben Ordner fegen wir weg, was aelter als 6 Stunden ist;
         juengere koennten zu einem Upload gehoeren, der gerade laeuft. */
      try {
        const grenze = Date.now() - 6 * 3600 * 1000;
        for (const n of fs.readdirSync(ordner)) {
          if (!/^eigen\..+\.teil$/.test(n)) continue;
          const f = path.join(ordner, n);
          try { if (fs.statSync(f).mtimeMs < grenze) fs.unlinkSync(f); } catch (e) {}
        }
      } catch (e) {}
      const vorlaeufig = path.join(ordner, 'eigen.' + process.pid + '-' + Date.now() + '.teil');
      const strom = fs.createWriteStream(vorlaeufig);
      let gross = 0, abgebrochen = false, zu = false;
      const antworte = (daten, status) => { if (!res.headersSent) jsonAntwort(res, daten, status); };
      const wegdamit = () => { try { fs.unlinkSync(vorlaeufig); } catch (e) {} };
      /* Aufraeumen erst, wenn der Strom zu ist: Ein unlink vor dem
         Schliessen trifft unter Windows eine offene Datei (EPERM), und
         ein spaet geoeffneter Strom legt die .teil leer wieder an. */
      const aufraeumen = () => {
        if (zu) return wegdamit();
        strom.once('close', wegdamit);
        strom.destroy();
      };
      const zuGross = () => {
        if (abgebrochen) return;
        abgebrochen = true;
        req.pause();
        aufraeumen();
        antworte({ ok: false, grund: 'Datei zu groß (höchstens 2 GB).' }, 413);
        req.destroy();
      };
      /* Umbenennen. Unter Windows haelt ein Player, der eigen.wav gerade
         spielt, die Datei offen - rename scheitert dann mit EPERM/EACCES/
         EBUSY, bis er loslaesst. Zehn Versuche im Abstand von 200 ms,
         per setTimeout, damit der Server derweil weiter antwortet. */
      const umbenennen = (versuch) => {
        let name;
        try {
          name = nameFuer();
          fs.renameSync(vorlaeufig, path.join(ordner, name));
        } catch (e) {
          const belegt = process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(e.code);
          if (belegt && versuch < 10) return setTimeout(() => umbenennen(versuch + 1), 200);
          wegdamit();
          return antworte({ ok: false, grund: belegt ? 'Datei ist gerade in Benutzung (läuft sie im Player?)' : String(e.message || e) }, belegt ? 409 : 500);
        }
        /* Eine eigene Fassung: WAV und MP3 nicht nebeneinander stehen
           lassen - sonst raet der Player. Erst jetzt, nach dem gelungenen
           Umbenennen: scheitert der Upload, bleibt die alte Fassung. */
        if (name === 'eigen.wav' || name === 'eigen.mp3') {
          const andere = name === 'eigen.wav' ? 'eigen.mp3' : 'eigen.wav';
          try { fs.unlinkSync(path.join(ordner, andere)); } catch (e) {}
        }
        const nrM = /^eigen(?:-(\d+))?\.(mp4|jpg)$/.exec(name);
        const nr = nrM ? (nrM[1] ? parseInt(nrM[1], 10) : 1) : undefined;
        /* Ein gesicherter Clip, ein hochgeladenes Video: damit gewaehlt (Caspar_D, 02.12.2026: 3a). */
        const vorgabe = name === 'eigen-effekt.json' ? 'clip' : (nrM && nrM[2] === 'mp4') ? 'eigen' + nr : null;
        if (vorgabe) { try { const v = vorgabenLesen(); v[id] = vorgabe; vorgabenSichern(v); } catch (e) {} }
        antworte({ ok: true, datei: name, bytes: gross, nr, vorgabe: vorgabe || undefined });
      };
      /* Erst nach 'close' entscheiden, nicht im Rueckruf von end(): Erst
         dann steht fest, ob wirklich jedes Byte auf der Platte ist. Eine
         volle Platte meldet sich sonst nicht als Fehler, sondern als
         kuerzere Datei unter dem richtigen Namen. */
      strom.on('close', () => {
        zu = true;
        if (abgebrochen) return;
        if (strom.errored || strom.bytesWritten !== gross) {
          abgebrochen = true;
          wegdamit();
          return antworte({ ok: false, grund: 'Schreiben fehlgeschlagen.' }, 500);
        }
        umbenennen(1);
      });
      strom.on('drain', () => { if (!abgebrochen) req.resume(); });
      strom.on('error', () => {
        if (abgebrochen) return;
        abgebrochen = true;
        aufraeumen();
        antworte({ ok: false, grund: 'Schreiben fehlgeschlagen.' }, 500);
        /* Den Rest des Rumpfs abnehmen und verwerfen - sonst steht der
           Browser mit vollem Sendepuffer da und liest die 500 nie. */
        req.resume();
      });
      req.on('data', (c) => {
        if (abgebrochen) return;
        gross += c.length;
        if (gross > DECKEL) return zuGross();
        if (!strom.write(c)) req.pause();
      });
      req.on('end', () => {
        if (abgebrochen) return;
        /* Leerer Rumpf: nichts annehmen und nichts ersetzen - eine
           0-Byte-eigen.wav wuerde die alte Fassung loeschen und stumm
           bleiben. */
        if (gross === 0) {
          abgebrochen = true;
          aufraeumen();
          return antworte({ ok: false, grund: 'Leere Datei.' }, 400);
        }
        strom.end();
      });
      req.on('error', () => { if (!abgebrochen) { abgebrochen = true; aufraeumen(); } });
      req.on('aborted', () => { if (!abgebrochen) { abgebrochen = true; aufraeumen(); } });
      return;
    }
  }

  if (p.startsWith('/media/')) {
    const ziel = sicherer(SONGS, p.slice('/media/'.length));
    if (!ziel) { res.writeHead(403); return res.end(); }
    /* Bildstufen (cover-128.jpg): gibt es nicht als Datei, der Server rechnet sie. */
    if (!fs.existsSync(ziel)) { const st = stufeAus(ziel); if (st) return stufeLiefern(req, res, st.basis, st.stufe, /(^|[\\/])(kachel|cover|titelbild|eigen(-\d+)?)\.jpg$/.test(st.basis) ? 'wandelbar' : 'jahr'); }
    return liefere(req, res, ziel);
  }

  /* Der Morgenknopf. Er liegt in browser/, nicht in web/ - er gehört
     nicht zur Oberfläche, sondern wird von einer fremden Seite geladen.
     Deshalb ein eigener Weg statt eines Wegs unter web/. */
  if (p.startsWith('/browser/')) {
    const ziel = sicherer(path.join(WURZEL, 'browser'), p.slice('/browser/'.length));
    if (!ziel) { res.writeHead(403); return res.end(); }
    return liefere(req, res, ziel);
  }

  // Oberfläche
  const datei = p === '/' ? 'index.html' : p.replace(/^\//, '');
  const ziel  = sicherer(WEB, datei);
  if (!ziel) { res.writeHead(403); return res.end(); }
  liefere(req, res, ziel);
});

/* ------------------------------------------------------------
   Kein Neustart mehr von Hand
   ------------------------------------------------------------
   Aendert sich diese Datei, beendet sich der Server SELBST - aber nur,
   wenn gerade nichts laeuft. Der Morgenlauf darf nicht mitten in
   'Medien holen' sterben, und ein Lesezeichen, das gerade sichert,
   darf nicht ins Leere laufen (Caspar_D, 19.08.2026: "dann laeuft das
   Lesezeichen doch wieder ins Leere").

   Beenden reicht, weil das Startskript (bin/server-start.sh) in einer
   Schleife steht und ihn sofort wieder hochzieht. Zwischen Ende und
   Neustart liegen rund 200 ms; eine Anfrage, die genau dann kommt,
   scheitert. Das ist der Preis - verglichen mit einem Neustart von
   Hand zu beliebiger Zeit ein kleiner.
------------------------------------------------------------ */
/* Beobachtet werden server.js UND die Module, die er mit require()
   laedt (katalog.js) - die stecken nach dem Start genauso fest im
   Speicher. Fehlte bis 20.08.2026: Eine Aenderung in katalog.js griff
   erst nach einem Neustart von Hand. */
const BEOBACHTET = [__filename, path.join(__dirname, '..', 'bin', 'katalog.js'),
                    path.join(__dirname, '..', 'bin', 'behaelter.js'),     /* seit 09.09.2026 mit geladen */
                    path.join(__dirname, '..', 'bin', 'aktualisieren.js'),  /* seit 1.0.73 (standHolen fuer /api/fassung) */
                    path.join(__dirname, '..', 'bin', 'knotenschnur.js')]; /* seit 1.0.163 (/api/knotenschnur) */
const standVon = (f) => { try { return fs.statSync(f).mtimeMs; } catch (e) { return 0; } };
let eigeneStand = BEOBACHTET.map(standVon).join('|');
/* Eingefroren gibt es keine Wache: Auf dem Stick steht keine Schleife
   dahinter, die den Server wieder hochzieht - Exit 75 waere dort
   schlicht das Ende. */
if (!EINGEFROREN) setInterval(() => {
  const m = BEOBACHTET.map(standVon).join('|');
  if (m === eigeneStand) return;
  if (morgen.laeuft) { return; }             // nicht mitten im Lauf
  console.log('\n  server.js oder ein Modul hat sich geaendert - starte neu.\n');
  server.close(() => process.exit(75));      // 75 = bitte neu starten
  setTimeout(() => process.exit(75), 2000);  // haengende Verbindungen nicht abwarten
}, 2000);

/* WACHE UEBER DAS EIGENE MEDIUM - nur auf dem Stick.
   Caspar_D, 11.09.2026: "wenn jemand den mobilen Klangtresor vom Stick startet und den Stick dann
   entfernt, laeuft ein verwaister server auf dem System." Genau so ist es am 10.09.2026 passiert:
   ein eingefrorener Server lief acht Stunden bei 95 % Last weiter, nachdem der Stick abgezogen war,
   und belegte nebenbei seinen Port.
   node liest sein Programm beim Start vollstaendig ein - der Prozess merkt es also nicht, wenn ihm
   der Boden unter den Fuessen weggezogen wird. Darum fragt er alle zwei Sekunden seine EIGENE Datei.
   Ist sie dreimal hintereinander nicht da, ist das Medium weg und er geht.
   Dreimal, nicht einmal: ein einzelner Fehlgriff kann ein Schluckauf des Dateisystems sein, und ein
   Server, der bei jedem Schluckauf stirbt, ist schlimmer als einer, der sechs Sekunden zu lange lebt.
   NUR eingefroren. Das Haus laeuft auf einer Platte, die niemand im Betrieb abzieht, und es waere
   das schlechtere Geschaeft, seinen Arbeitsserver wegen einer Unachtsamkeit zu verlieren. */
if (EINGEFROREN) {
  let fehlgriffe = 0;
  setInterval(() => {
    /* NUR "gibt es nicht" zaehlt. Jeder andere Fehler - Zeitueberschreitung einer Freigabe, kurz
       belegt, Rechteproblem - ist ein Schluckauf und kein abgezogener Stick. Und fuenfmal
       hintereinander, also zehn Sekunden. Am 11.09.2026 hat eine zu scharfe Fassung dieser Wache
       einen voellig gesunden Server erschossen, weil der Starter einen temporaeren
       Laufwerksbuchstaben weggeraeumt hatte; lieber zehn Sekunden zu lange leben als einmal
       zu Unrecht sterben. */
    try { fs.statSync(__filename); fehlgriffe = 0; }
    catch (e) {
      if (e.code !== 'ENOENT') return;
      if (++fehlgriffe < 5) return;
      console.error('\n  Das Medium ist weg - der KlangTresor auf diesem Stick beendet sich.');
      console.error('  (Stick wieder einstecken und neu starten, dann laeuft er weiter.)\n');
      process.exit(0);
    }
  }, 2000).unref?.();
}

/* Ist der Port belegt, stirbt der Server sonst mit einem Stacktrace -
   und das Einrichtungsskript hat den Browser da schon geoeffnet. Der
   zeigt dann den ANDEREN KlangTresor, der auf dem Port lauscht, und es
   sieht nach vollem Erfolg aus. Wer das glaubt, haelt den falschen
   Ordner fuer den aktiven und raeumt bei Gelegenheit den richtigen weg.
   (Gefunden beim Durchspielen der Update-Wege, 24.08.2026.) */
server.on('error', (e) => {
  /* Mit --port (Stick) wird weitergesucht: dort ist "ein anderer
     KlangTresor" keine Verwechslungsgefahr, sondern der Normalfall,
     wenn der Stick am Rechner der Werkstatt steckt. Hoechstens 50
     Versuche, danach der alte Abbruch. */
  if (e.code === 'EADDRINUSE' && PORTWUNSCH && PORT < PORTWUNSCH + 50) {
    PORT++;
    return server.listen(PORT, '0.0.0.0');
  }
  if (e.code === 'EADDRINUSE') {
    console.error(`\n  Auf Port ${PORT} laeuft bereits ein KlangTresor.\n`);
    console.error('  Zwei koennen sich denselben Port nicht teilen. Entweder das');
    console.error('  andere Fenster mit Strg-C beenden - oder pruefen, ob dort');
    console.error('  schon das Archiv laeuft, das gemeint war:');
    console.error(`      http://localhost:${PORT}\n`);
    process.exit(1);
  }
  console.error('\n  Server-Fehler:', e.message, '\n');
  process.exit(1);
});

server.on('listening', () => {
  /* WEITERLADEN NACH DER EINRICHTUNG (Caspar_D, 29.10.2026). Hat jemand dort „Jetzt in den KlangTresor – im
     Hintergrund weiterladen" gedrueckt, liegt library/weiterladen.json da. Dann laeuft gleich der Teil des Abgleichs,
     der Bilder, Bewegtbilder und Ton holt - derselbe Lauf wie hinter dem roten Knopf, der darum auch dreht und den
     Stand zeigt. Die schweren Rechenschritte (Instrumentspuren, Whisper, Klanganalyse) bleiben dem taeglichen Lauf.
     Die Datei geht vorher weg: ein Absturz soll nicht bei jedem Start wieder anfangen. */
  { const merk = path.join(WURZEL, 'library', 'weiterladen.json');
    if (!EINGEFROREN && fs.existsSync(merk)) {
      try { fs.unlinkSync(merk); } catch (e) {}
      if (!morgen.laeuft) {
        morgenLosschicken(MORGEN_SCHRITTE.filter(s => s.pflicht || s.schluessel === 'medien'), 'lauf', MORGEN_SCHRITTE);
        console.log('  ' + TK('Die Einrichtung war noch nicht fertig — die restlichen Bilder werden jetzt im Hintergrund geladen.'));
      }
    } }
  console.log('\n  ' + TK('KlangTresor läuft') + '\n');
  /* Diese Zeile lesen die Startskripte auf dem Stick - Wortlaut ist
     Schnittstelle, nicht Schmuck. */
  console.log(`  KlangTresor auf http://localhost:${PORT}`);
  if (EINGEFROREN) console.log('  ' + TK('Eingefroren: nur lesen, nichts wird geholt oder gespeichert.'));
  /* Hier stand "Auf diesem Mac" - was auf einem Windows-Rechner schlicht
     falsch ist und beim Einrichten sofort auffaellt (27.08.2026). Das
     Haus ist am Mac gewachsen, aber es laeuft nicht nur dort. */
  const hier = process.platform === 'darwin' ? TK('Auf diesem Mac')
             : process.platform === 'win32'  ? TK('Auf diesem PC')
             : TK('Auf diesem Rechner');
  console.log(`  ${hier}:  http://localhost:${PORT}`);

  // Alle Netzwerkadressen zeigen - ein Rechner hängt oft in mehreren Netzen
  for (const [name, liste] of Object.entries(os.networkInterfaces())) {
    for (const n of liste || []) {
      if (n.family === 'IPv4' && !n.internal) {
        console.log(`  ${TK('Im Heimnetz ({name})', { name })}:  http://${n.address}:${PORT}`);
      }
    }
  }

  const k = katalogHolen();
  if (k) console.log('\n  ' + TK('{n} Songs im Katalog.', { n: schlankeListe.length }));
  else   console.log('\n  Achtung: Katalog fehlt - erst "node bin/aufbereiten.js" laufen lassen.');
  console.log('\n  ' + TK('Beenden mit Strg+C') + '\n');
});
/* DAS SYMBOL UNTEN RECHTS ERNEUERN (29.10.2026, Caspar_D: „damit alles übers update kommt"). Das Update bringt die neue
   KlangTresor.exe als bin/windows/KlangTresor.exe - unter ihrem Laufnamen haette das Kopieren an der laufenden Datei
   abgebrochen (siehe bin/paket.js). Hier wird sie eingesetzt: die laufende wird umbenannt (das erlaubt Windows, das
   Ueberschreiben nicht), die neue kommt an ihren Platz. Das Symbol merkt den Tausch und startet sich neu, sobald dieser
   Server antwortet. Nur, wo schon ein Symbol installiert ist (Setup.exe) - wer das Zip von Hand nutzt, bekommt keins
   untergeschoben. Alte .alt-Dateien gehen weg, sobald niemand sie mehr ausfuehrt. */
if (process.platform === 'win32' && !EINGEFROREN) {
  try {
    for (const f of fs.readdirSync(WURZEL)) if (/^KlangTresor\.exe\.alt/.test(f)) { try { fs.rmSync(path.join(WURZEL, f)); } catch (e) {} }
    const neu = path.join(WURZEL, 'bin', 'windows', 'KlangTresor.exe'), da = path.join(WURZEL, 'KlangTresor.exe');
    if (fs.existsSync(neu) && fs.existsSync(da) && !fs.readFileSync(neu).equals(fs.readFileSync(da))) {
      const alt = fs.existsSync(da + '.alt') ? da + '.alt-' + Date.now() : da + '.alt';
      fs.renameSync(da, alt);
      fs.copyFileSync(neu, da);
      try { fs.copyFileSync(neu + '.config', da + '.config'); } catch (e) {}
      console.log('  ' + TK('Das Symbol unten rechts ist erneuert.'));   /* ab 1.0.138 startet es sich dann selbst neu, ein aelteres beim naechsten Start */
    }
  } catch (e) { console.log('  Symbol erneuern: ' + e.message); }
}
/* DIE KI-MODELLE AN IHREN ORT (28.10.2026, bin/modellordner.js): bis dahin lagen sie in library/modelle/. Einmal beim
   Start verschieben - sichtbar im Fenster, nie kopiert. Laeuft nach dem ersten Mal ins Leere (der alte Ordner ist weg). */
if (!EINGEFROREN) { try { require('../bin/modellordner.js').umziehen((t) => console.log(t)); } catch (e) { console.log('  KI-Modelle: ' + e.message); } }
server.listen(PORT, '0.0.0.0');
