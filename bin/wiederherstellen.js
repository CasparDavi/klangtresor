/* KlangTresor · Copyright (c) 2026 Caspar_D · MIT, siehe LICENSE */
/* ============================================================
   KlangTresor · Archiv aus den Rohdaten wiederherstellen
   ------------------------------------------------------------
   Baut aus library/roh/ das komplette Archiv neu auf: Katalog,
   Medien, Kacheln, Farbpaletten.

   DER PUNKT DABEI: Kein einziger dieser Schritte braucht eine
   Anmeldung bei Suno. Die Mediendateien liegen offen auf dem CDN.
   Nur das Sammeln der Rohdaten selbst geht durch den Browser, weil
   es ein Clerk-Token braucht - und genau diese Rohdaten sind
   deshalb der einzige Teil, der wirklich gesichert werden muss.

     library/roh/     ~11 MB   unersetzlich
     alles andere     ~5 GB    daraus reproduzierbar

   Aufruf:
     node bin/wiederherstellen.js           alles neu aufbauen
     node bin/wiederherstellen.js --pruefen nur nachsehen, was fehlt
   ============================================================ */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const melden = require('./melden.js');
const { T } = require('./sprache.js');   /* Zahlen fuer die Einrichtungsseite */

const WURZEL = path.join(__dirname, '..');
const ROH    = path.join(WURZEL, 'library', 'roh');
const NUR_PRUEFEN = process.argv.includes('--pruefen');

// Die Rohdatenarten und was ohne sie fehlt. "pflicht" heißt: ohne
// diese Datei lässt sich das Archiv nicht sinnvoll aufbauen.
const ARTEN = [
  { zweck: 'profil',      pflicht: true,  was: T('die veröffentlichten Songs') },
  { zweck: 'privat',      pflicht: false, was: T('die unveröffentlichten Songs aus Playlists') },
  { zweck: 'playlists',   pflicht: false, was: T('Playlists und ihre Einträge') },
  { zweck: 'timing',      pflicht: false, was: T('Wort-Zeitmarken für die Bühne') },
  { zweck: 'profilinfo',  pflicht: false, was: T('Autorenangaben und Suno-Statistik') },
];

function rohdateien(zweck){
  if (!fs.existsSync(ROH)) return [];
  return fs.readdirSync(ROH)
    .filter(f => f.startsWith(zweck + '-') && f.endsWith('.json'))
    .filter(f => !f.startsWith('._'));          // AppleDouble-Reste auf exFAT
}

// --- Bestandsaufnahme -------------------------------------------

console.log(T('Rohdaten in library/roh/:') + '\n');

let fehltPflicht = false;
let bytes = 0;
for (const a of ARTEN){
  const d = rohdateien(a.zweck);
  const gr = d.reduce((s,f) => s + fs.statSync(path.join(ROH,f)).size, 0);
  bytes += gr;
  const marke = d.length ? '✓' : (a.pflicht ? '✗' : '–');
  if (!d.length && a.pflicht) fehltPflicht = true;
  console.log(`  ${marke} ${(a.zweck + '-*').padEnd(13)} ${T('{n} Datei(en)', { n: String(d.length).padStart(2) })}`
            + `${gr ? ', ' + (gr/1048576).toFixed(1) + ' MB' : ''}`
            + `${d.length ? '' : '   -> ' + T('fehlt: {was}', { was: a.was })}`);
}
console.log('\n  ' + T('zusammen {mb} MB', { mb: (bytes/1048576).toFixed(1) }) + '\n');

/* Verarbeitete Rohdateien werden von bin/aufbereiten.js GELOESCHT -
   ein leerer roh-Ordner ist also NORMAL. Der Katalog traegt alles
   Noetige (URLs stecken je Song in rohdaten). Abbruch nur, wenn es
   WEDER Rohdaten NOCH einen Katalog gibt.
   HIER STAND BIS ZUM 16.09.2026, sie wanderten nach roh/verarbeitet/.
   Das war einmal so und ist seit dem 20.08.2026 nicht mehr wahr
   (Caspar_D: "wozu das mitfuehren und Speicherplatz vergeuden"). Wer
   dem Satz glaubte, suchte seine Ernte in einem Ordner, den niemand
   anlegt - und sicherte nach README und START-HIER nur library/roh/,
   also fast nichts. Unersetzlich ist library/katalog.json.gz. */
const K = require('./katalog.js');
if (fehltPflicht && !K.lesen()){
  console.error(T('Weder Rohdaten noch Katalog. Erst im Browser sammeln:'));
  console.error('  ' + T('Lesezeichen auf suno.com (siehe docs/archiv/UEBERGABE.md)'));
  process.exit(1);
}
if (fehltPflicht) console.log(T('Keine neuen Rohdaten — der Katalog ist die Quelle.') + '\n');

if (NUR_PRUEFEN){
  console.log(T('Nur geprüft, nichts geändert. Ohne --pruefen läuft der Aufbau.'));
  process.exit(0);
}

// --- Aufbau ------------------------------------------------------

/* --nur-medien (Morgenlauf): Der Katalog wurde dort gerade als
   eigener Schritt gebaut - ihn hier nochmal zu bauen waere doppelt. */
const nurMedien = process.argv.includes('--nur-medien');
/* Probelauf: nur N Titel Medien holen. Ohne Angabe wird alles geholt. */
const TEST = (() => {
  const i = process.argv.indexOf('--test');
  return i >= 0 && process.argv[i + 1] ? ['--test', process.argv[i + 1]] : [];
})();
/* --teil laden | bild (Caspar_D, 22.12.2026: „Tiefenkarten gehoeren zur Datenanalyse und nicht zum Holen“). Der
   Morgenlauf ruft beide Haelften als eigene Schritte: „Medien“ holt, „Bildmerkmale“ ermittelt auf diesem Rechner.
   Ohne --teil laeuft alles wie bisher (Einrichtung). Die Reihenfolge der Liste bleibt in Kraft - die Kacheln vor
   den Tiefenkarten, die Avatare (geholt) vor den Gesichtern, die auch in ihnen sucht. */
const TEIL = (() => { const i = process.argv.indexOf('--teil'); return i >= 0 ? process.argv[i + 1] : null; })();
const TEIL_DATEIEN = { laden: ['aufbereiten.js', 'laden.js', 'avatare.js'], bild: ['kacheln.js', 'tiefenkarten.js', 'gesichter.js', 'farben.js'] };
if (TEIL && !TEIL_DATEIEN[TEIL]) { console.error(`--teil kennt nur: ${Object.keys(TEIL_DATEIEN).join(', ')}`); process.exit(2); }
const SCHRITTE = [
  ...(nurMedien ? [] : [['aufbereiten.js', [], T('Katalog aus den Rohdaten')]]),
  /* --test N wird durchgereicht: fuer Probelaeufe einer frischen
     Einrichtung, damit nicht der ganze Bestand ein zweites Mal vom CDN
     gezogen wird, nur um zu sehen, DASS es geht. */
  ['laden.js',       ['--alle', ...TEST],T('Medien vom CDN (auch die privaten Songs)')],
  ['kacheln.js',     [],        T('Kacheln im Format 3:4')],
  /* TIEFENKARTEN HINTER DIE KACHELN, NICHT DAVOR. Die Karte gehoert zu dem Bild, das
     die Oberflaeche zeigt - und titelbild.jpg (das Cover ohne Rand) entsteht erst in
     kacheln.js. Wer frueher rechnet, rechnet fuer das falsche Bild; genau das ist am
     14.09.2026 passiert und hat einen Nachmittag gekostet.
     --test wird durchgereicht, damit ein Probelauf nicht 19 Minuten rechnet. */
  ['tiefenkarten.js', [...TEST], T('Tiefenkarten aus den Titelbildern')],
  /* Gesichter in denselben Bildern (bin/gesichter.js) - Schaum und Plakat ruecken die Cover danach in die Zelle. */
  /* Die Avatare der Gemeinschaft einmal holen (bin/avatare.js), damit gesichter.js auch in ihnen sucht */
  ['avatare.js',     [...TEST], T('Avatare der Gemeinschaft holen')],
  ['gesichter.js',   [...TEST], T('Gesichter und Schrift in Titelbildern und Avataren finden')],
  /* Hier stand bis 28.10.2026 feder.js --nur-modell: das Zeichenmodell fuers Skizzenbuch still nachholen. Seit der
     Regel „alles in der Einrichtung, nichts hinterher" holt es nur die Einrichtung oder der Tab „System". */
  ['farben.js',      [],        T('Farbpaletten aus den Covern')],
].filter(([datei]) => !TEIL || TEIL_DATEIEN[TEIL].includes(datei));

const start = Date.now();
const rot = [];
for (let i = 0; i < SCHRITTE.length; i++){
  const [datei, args, zweck] = SCHRITTE[i];
  console.log(`\n${'='.repeat(64)}`);
  console.log(`[${i+1}/${SCHRITTE.length}] ${datei} ${args.join(' ')} - ${zweck}`);
  /* Jede Teilaufgabe bekommt ihre eigene Zeile mit Haken. Die vorherige
     ist damit fertig. */
  if (i) melden.zeile('teil' + i, SCHRITTE[i-1][2], T('fertig'), 'fertig');
  melden.zeile('teil' + (i+1), zweck, T('läuft …'), 'laeuft');
  console.log('='.repeat(64) + '\n');

  const e = spawnSync(process.execPath, [path.join(__dirname, datei), ...args],
                      { stdio: 'inherit' });
  /* EIN ROTER TEILSCHRITT HAELT DIE ANDEREN NICHT AUF (28.10.2026). Fehlt etwa das Tiefenmodell, endet
     tiefenkarten.js rot (bin/fehlt.js) - Gesichter und Farben brauchen es nicht und laufen weiter. Am Ende steht,
     was rot war, und der Rueckgabewert sagt es dem Morgenlauf. Vorher brach die Kette beim ersten Fehler ab. */
  if (e.status !== 0){
    rot.push(datei);
    console.error('\n' + T('Nicht gelungen: {datei} (Rückgabewert {status}). Die übrigen Schritte laufen weiter.', { datei, status: e.status }));
    melden.zeile('teil' + (i+1), zweck, T('nicht gelungen'), 'wink');
  }
}
if (rot.length) {
  console.error('\n' + T('Nicht gelungen: {liste}. Die fertigen Schritte bleiben erhalten; der nächste Lauf holt nur nach, was fehlt.', { liste: rot.join(', ') }));
  process.exitCode = 1;
}

const dauer = Math.round((Date.now() - start)/1000);
console.log(`\n${'='.repeat(64)}`);
console.log(T('Fertig in {min} min {sek} s.', { min: Math.floor(dauer/60), sek: dauer%60 }));

/* EHRLICH SAGEN, WAS NICHT DABEI IST (24.08.2026).
   Bis hierher stand nur "Fertig" - und wer versehentlich in einem
   leeren Ordner neu angelegt hatte, glaubte, sein Archiv sei wieder da.
   Zurueck kommen aber nur MP3, Cover und Artwork: rund 2,7 von 44 GB.
   Die WAV-Originale holt bin/wav.js, die Instrumentspuren rechnet
   bin/stems.js lokal - beides steht in KEINEM Schritt hier. Der Verlust
   war still: Die Oberflaeche spielt MP3, es faellt erst im Tonstudio
   oder an den Stemspuren auf. */
try {
  const fs2 = require('node:fs');
  const SONGS = path.join(__dirname, '..', 'library', 'songs');
  if (fs2.existsSync(SONGS)) {
    const ordner = fs2.readdirSync(SONGS).filter(d => !d.startsWith('._'));
    let mp3 = 0, wav = 0, stems = 0;
    for (const d of ordner) {
      if (fs2.existsSync(path.join(SONGS, d, 'audio.mp3'))) mp3++;
      if (fs2.existsSync(path.join(SONGS, d, 'audio.wav'))) wav++;
      if (fs2.existsSync(path.join(SONGS, d, 'stems')))     stems++;
    }
    console.log('\n  ' + T('{mp3} Songs als MP3, {wav} als WAV, {stems} mit Instrumentspuren.', { mp3, wav, stems }));
    const fehlt = [];
    if (wav < mp3)   fehlt.push('  ' + T('WAV-Originale ({n} fehlen):', { n: mp3 - wav }).padEnd(34) + 'node bin/wav.js');
    if (stems < mp3) fehlt.push('  ' + T('Instrumentspuren ({n} fehlen):', { n: mp3 - stems }).padEnd(34) + 'node bin/stems.js   — ' + T('rund 4 min je Song'));
    if (fehlt.length) {
      console.log('\n  ' + T('NICHT dabei, weil kein Schritt hier sie holt:'));
      for (const z of fehlt) console.log(z);
      console.log('\n  ' + T('Beides ist nachholbar und laeuft im Hintergrund weiter.'));
    }
  }
} catch (e) {}

console.log('\n' + T('Anhören:  node server/server.js'));
