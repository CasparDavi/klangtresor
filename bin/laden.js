/* KlangTresor · Copyright (c) 2026 Caspar_D · MIT, siehe LICENSE */
/* ============================================================
   Suno-Archiv · Medien laden
   ------------------------------------------------------------
   Lädt MP3, Artwork und Video zu jedem Song aus library/index.json.

   Die Dateien liegen auf Sunos CDN und brauchen KEINE Anmeldung.
   Deshalb läuft dieses Skript komplett ohne Token und ohne Browser.

   Eigenschaften:
     - fortsetzbar: abgebrochene Downloads laufen beim nächsten
       Start an der Abbruchstelle weiter (per HTTP-Range)
     - inkrementell: fertige Dateien werden übersprungen
     - geduldig: Pausen zwischen den Anfragen, damit wir nicht
       gedrosselt werden

   Aufruf:
     node bin/laden.js               nur veröffentlichte Songs
     node bin/laden.js --alle        alles im Katalog
     node bin/laden.js --mit-lyricvideo  Sunos Lyric-Videos mitladen
     node bin/laden.js --test 5      nur die ersten 5 (zum Ausprobieren)
   ============================================================ */

const fs   = require('node:fs');
const path = require('node:path');
const melden = require('./melden.js');
const { T } = require('./sprache.js');   /* Zahlen fuer die Einrichtungsseite */
const K    = require('./katalog.js');

const WURZEL = path.join(__dirname, '..');
const SONGS  = path.join(WURZEL, 'library', 'songs');
// Playlist-Cover gehören zu keinem Song und liegen deshalb daneben.
// Eine Datei je Playlist, benannt nach Sunos Playlist-ID.
const PLAYLISTBILDER = path.join(WURZEL, 'library', 'playlistbilder');

// --- Einstellungen ----------------------------------------------

const args      = process.argv.slice(2);
const NUR_OEFF  = !args.includes('--alle');

/* Sunos Lyric-Videos werden standardmäßig NICHT geladen.
   Sie belegten 2,51 GB - mehr als die Hälfte des Archivs - und
   sind seit der Bühne überflüssig: Die kann dasselbe wortgenau
   statt zeilenweise, in den Coverfarben und mit einstellbarem
   Versatz. Die Zeitmarken liegen als Daten vor, nicht nur als
   fertiges Bild.

   Bei Bedarf mit --mit-lyricvideo wieder einschalten; die Dateien
   liegen ohne Anmeldung auf Sunos CDN.

   Die EIGENEN Video-Artworks (artwork.mp4) sind davon nicht
   betroffen und werden immer geladen. */
const MIT_LYRICVIDEO = args.includes('--mit-lyricvideo');
const TESTZAHL  = args.includes('--test')
                ? parseInt(args[args.indexOf('--test') + 1], 10) || 5 : null;

const PAUSE_MS  = 700;      // zwischen zwei Dateien
const VERSUCHE  = 4;        // pro Datei

/* Abgebrochen wird, wenn so lange kein einziges Byte ankommt. Nicht die
   Gesamtdauer wird begrenzt - eine grosze Datei darf an einer langsamen
   Leitung ihre Zeit haben; jedes Stueck setzt die Uhr zurueck.

   ANLASS (27.08.2026): Beim Einrichten auf einem fremden Rechner blieb
   das Modelle-Holen ohne Anzeichen stehen, weil fetch ohne signal
   unbegrenzt wartet, solange die Verbindung steht. Dieselbe Zeile stand
   hier - und hier waere es schlimmer gewesen: 89 Songs am Stueck, und
   der Lauf haette an einer einzigen stummen Verbindung fuer immer
   gestanden. Hier faengt der Abbruch weich: unten wartet der
   Wiederholmechanismus, und die .teil-Datei laesst ihn per Range dort
   weitermachen, wo es aufhoerte. */
const STILLSTAND = 45000;

// --- Hilfsmittel ------------------------------------------------

const schlaf = (ms) => new Promise(r => setTimeout(r, ms));

function mb(bytes) { return (bytes / 1048576).toFixed(1) + ' MB'; }

/* ---- EIGENE EFFEKTCLIPS NICHT ZURUECKHOLEN ----------------------------------------------------
   Caspar_D, 11.09.2026: "jetzt kann ich mit KlangTresor Videos machen und sie auf suno hochladen,
   dummerweise erkennt KlangTresor beim Verbinden mit Suno seine eigenen Videos als neu und will sie
   gleich ins Archiv werfen." Ein Clip, den das Studio erzeugt hat, ist kein Suno-Material: er steht
   als Rezept beim Titel und laesst sich jederzeit neu malen. Was wir jederzeit neu erzeugen koennen,
   archivieren wir nicht (Caspar_Ds Entscheidung, 11.09.2026).

   Erkannt wird er ueber das Ausgabebuch `library/effektclips.json`, das der Server beim Ausgeben
   schreibt: je Titel Laenge, Bildzahl und Groesse. Die Laenge ist das starke Merkmal - unsere Clips
   sind ganze Takte GENAU DIESES Liedes, auf ein Bild gerundet, also krumme Werte wie 9,767 s.
   Geraten wird nicht: die geaenderte Datei wird einmal geholt, gemessen und dann verworfen oder
   behalten. Die Adresse des erkannten Videos merkt sich das Buch, damit beim naechsten Lauf gar
   nicht erst geladen wird. */
const AUSGABEBUCH = path.join(WURZEL, 'library', 'effektclips.json');
function ausgabebuch(){ try { return JSON.parse(fs.readFileSync(AUSGABEBUCH, 'utf8')) || {}; } catch (e) { return {}; } }
/* videoMass() stand hier bis zum 11.09.2026 und mass das frisch geholte Video nach. Der Lauf
   misst nicht mehr, er merkt nur vor - gemessen wird beim Entscheiden, in bin/effektclip-buch.js. */
/* Liegt das Rezept wirklich beim Titel? Nur dann stimmt die Begruendung, der Clip sei jederzeit neu
   zu malen - sonst waere das Loeschen ein Verlust ohne Deckung (Gegenlesen, 11.09.2026). */
function rezeptDa(songId){
  try { return fs.statSync(path.join(SONGS, songId, 'eigen-effekt.json')).size > 0; } catch (e) { return false; }
}
/* Steht fuer diesen Titel ein eigener Export im Buch? Mehr fragt der Lauf nicht mehr.
   Bis zum 11.09.2026 stand hier eigenerClip(), das aus Laenge und Bildgroesse selbst ein Urteil
   fasste und die Datei bei 'eigen' loeschte. Die Begruendung ist geblieben, das Urteil nicht:
   Suno kodiert hochgeladenes Video-Artwork neu (gemessen null bis drei Bilder laenger, Bildgroesse
   unveraendert), und ein Fenster, das drei Bilder verzeiht, verzeiht bald auch fremdes Material.
   Das Urteil faellt jetzt ein Mensch, siehe bin/effektclip-buch.js pruefen. */
/* Schon einmal als eigener Clip abgehakt? Dann gar nicht erst holen. */
function schonErkannt(songId, url){
  const e = ausgabebuch()[songId];
  return Array.isArray(e) && e.some(x => x.sunoUrl && x.sunoUrl === url);
}
function imBuch(songId){
  const e = ausgabebuch()[songId];
  return Array.isArray(e) && e.length > 0 && rezeptDa(songId);
}


/* SUNO IST DER STAND (Caspar_D, 26.11.2026: „Suno ist der Stand, den ich im Tresor aktuell sehen will, es sei
   denn, ich setze mich bewusst darueber hinweg. Ein anderes Video als das aktuelle ist meine Entscheidung. Keine
   Entscheidung - Sunosynchronizitaet."). Bis zu diesem Tag holte der Lauf artwork.mp4 nur, solange es fehlte:
   tauschte Suno das Video, blieb im Tresor das alte - sammeln.js meldete „Video-Artwork" als geaendert, und
   nichts geschah.
   Jetzt merkt sich der Lauf, von welcher Suno-Adresse artwork.mp4 stammt (library/artwork-quellen.json, eine
   Datei fuer alle Titel - auf der Arbeitsplatte belegt jede Datei einen ganzen 1-MB-Block). Weicht die Adresse ab
   oder hat Suno gar kein Video mehr, wird das alte NICHT geloescht, sondern abgeloest: es heisst dann
   artwork.<Datum>.mp4 (der Tag der Abloesung) und bleibt als fruehere Fassung waehlbar - im Mediendialog und als
   Quelle im Effektclip-Studio. Was daraus abgeleitet war (Sprungkopie, Tiefenspur, das Urteil aus dem
   Ausgabebuch, eigen.json wie fremd.json), wandert mit, damit es nicht neben dem neuen Video liegt.
   ALTBESTAND: Fuer Videos von vor diesem Tag steht keine Adresse im Buch. Dann wird bei Suno nur die Groesse
   erfragt (HEAD, kein Download): gleich gross heisst dieselbe Datei, und die Adresse wird nachgetragen; anders
   gross heisst abgeloest. Antwortet Suno nicht, bleibt alles, wie es ist, und der naechste Lauf fragt wieder. */
const QUELLEN_DATEI = path.join(WURZEL, 'library', 'artwork-quellen.json');
let quellenBuch = null, quellenGeaendert = false;
function artworkQuellen() {
  if (quellenBuch) return quellenBuch;
  try { quellenBuch = JSON.parse(fs.readFileSync(QUELLEN_DATEI, 'utf8')) || {}; } catch (e) { quellenBuch = {}; }
  return quellenBuch;
}
function artworkQuellenSichern() {
  if (!quellenGeaendert) return;
  const zwischen = QUELLEN_DATEI + '.neu';
  fs.writeFileSync(zwischen, JSON.stringify(quellenBuch, null, 1));
  fs.renameSync(zwischen, QUELLEN_DATEI);
  quellenGeaendert = false;
}
const tagHeute = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
/* artwork.mp4 samt Abgeleitetem nach artwork.<Datum>[-n].* - gibt den Stempel zurueck */
function artworkAbloesen(ordner) {
  let n = 1; const tag = tagHeute();
  const stempelVon = (k) => tag + (k > 1 ? '-' + k : '');
  while (fs.existsSync(path.join(ordner, 'artwork.' + stempelVon(n) + '.mp4'))) n++;
  const st = stempelVon(n);
  for (const [alt, neu] of [['artwork.mp4', `artwork.${st}.mp4`], ['artwork.sprung.mp4', `artwork.${st}.sprung.mp4`],
                            ['artwork.tiefe.mp4', `artwork.${st}.tiefe.mp4`], ['artwork.mp4.eigen.json', `artwork.${st}.mp4.eigen.json`], ['artwork.mp4.fremd.json', `artwork.${st}.mp4.fremd.json`]]) {
    const a = path.join(ordner, alt);
    if (fs.existsSync(a)) fs.renameSync(a, path.join(ordner, neu));
  }
  return st;
}
/* Vor dem Laden: passt artwork.mp4 noch zu Sunos Adresse? Gibt den Stempel zurueck, wenn abgeloest wurde. */
async function artworkAbgleichen(s, ordner) {
  const datei = path.join(ordner, 'artwork.mp4');
  if (!fs.existsSync(datei)) return null;
  const Q = artworkQuellen(), url = s.videoCoverUrl || null, bekannt = Q[s.id];
  /* Nur der PFAD zaehlt, wie bei den Covers: Suno liefert dieselbe Datei mal von cdn1, mal von cdn2. Am 13.12.2026
     standen alle 113 Eintraege auf cdn1 - ein Hostwechsel haette sonst jedes Video abgeloest und neu geladen. */
  const pfad = (u) => { try { return new URL(u).pathname; } catch (e) { return String(u); } };
  if (bekannt !== undefined) {
    if (bekannt === url || (bekannt && url && pfad(bekannt) === pfad(url))) return null;
  } else if (url) {
    let fern = 0;
    try { const r = await fetch(url, { method: 'HEAD' }); if (r.ok) fern = Number(r.headers.get('content-length')) || 0; } catch (e) {}
    if (!fern) return null;                                   /* Suno sagt nichts: nichts entscheiden */
    if (fern === fs.statSync(datei).size) { Q[s.id] = url; quellenGeaendert = true; return null; }
  }
  const st = artworkAbloesen(ordner);
  delete Q[s.id]; quellenGeaendert = true;
  return st;
}

/* DIE COVERS FOLGEN SUNO EBENSO (Caspar_D, 13.12.2026: „ja, es sei denn, ich habe selbst entschieden, dass ich ein
   eigenes will"). Bis dahin holte der Lauf cover.jpg nur, solange es fehlte - derselbe Fehler wie beim Video bis zum
   26.11.2026. Stichprobe am 13.12. an den zehn neuesten Titeln: vier Covers veraltet (Suno zeigt dort inzwischen das
   Standbild eines hochgeladenen Videos). Die Ausnahme braucht keinen eigenen Schalter: ein selbst gewaehltes Bild
   liegt als eigen.jpg daneben und geht in der Anzeige ohnehin vor (artworkBild in web/index.html, bin/feder.js).
   Das alte Cover wird nicht geloescht, sondern heisst cover.<Datum>.jpg. Was daraus abgeleitet ist, rechnen die
   Laeufe dahinter neu: bin/kacheln.js, sobald cover.jpg juenger ist als kachel.jpg (Kachel und Titelbild);
   Tiefenkarte, Feder und Gesichter haengen am Stempel ihres Quellbilds. Eigenes Buch library/cover-quellen.json,
   gleicher Aufbau wie artwork-quellen.json (Titel -> Suno-Adresse); Altbestand ohne Adresse: HEAD, Groesse vergleichen. */
const COVER_QUELLEN_DATEI = path.join(WURZEL, 'library', 'cover-quellen.json');
let coverBuch = null, coverGeaendert = false;
function coverQuellen() {
  if (coverBuch) return coverBuch;
  try { coverBuch = JSON.parse(fs.readFileSync(COVER_QUELLEN_DATEI, 'utf8')) || {}; } catch (e) { coverBuch = {}; }
  return coverBuch;
}
function coverQuellenSichern() {
  if (!coverGeaendert) return;
  const zwischen = COVER_QUELLEN_DATEI + '.neu';
  fs.writeFileSync(zwischen, JSON.stringify(coverBuch, null, 1));
  fs.renameSync(zwischen, COVER_QUELLEN_DATEI);
  coverGeaendert = false;
}
async function coverAbgleichen(s, ordner) {
  const datei = path.join(ordner, 'cover.jpg'), url = s.bildUrl || null;
  if (!url || grabstein(url) || !fs.existsSync(datei)) return null;   /* ohne Suno-Cover: nichts entscheiden */
  const Q = coverQuellen(), bekannt = Q[s.id];
  /* Nur der PFAD zaehlt: Suno liefert dasselbe Bild mal von cdn1, mal von cdn2 (gesehen am 13.12.2026 - die Seiten
     nannten cdn2, Sunos MCP fuer denselben Titel cdn1). Mit der ganzen Adresse saehe ein Wechsel des Servers wie ein
     neues Cover aus, und jeder Lauf legte eine weitere cover.<Datum>.jpg ab. */
  const pfad = (u) => { try { return new URL(u).pathname; } catch (e) { return String(u); } };
  if (bekannt !== undefined) {
    if (pfad(bekannt) === pfad(url)) return null;
  } else {
    let fern = 0;
    try { const r = await fetch(url, { method: 'HEAD' }); if (r.ok) fern = Number(r.headers.get('content-length')) || 0; } catch (e) {}
    if (!fern) return null;
    if (fern === fs.statSync(datei).size) { Q[s.id] = url; coverGeaendert = true; return null; }
  }
  let n = 1; const tag = tagHeute(), st = (k) => tag + (k > 1 ? '-' + k : '');
  while (fs.existsSync(path.join(ordner, 'cover.' + st(n) + '.jpg'))) n++;
  fs.renameSync(datei, path.join(ordner, 'cover.' + st(n) + '.jpg'));
  /* titelbild.jpg (das Cover ohne Rand) wandert mit: hat das neue Cover keinen Rand, bliebe sonst das alte liegen und
     ginge in Anzeige, Tiefenkarte und Feder dem neuen Cover vor. kachel.jpg bleibt - kacheln.js sieht es am Alter. */
  const tb = path.join(ordner, 'titelbild.jpg');
  if (fs.existsSync(tb)) fs.renameSync(tb, path.join(ordner, 'titelbild.' + st(n) + '.jpg'));
  delete Q[s.id]; coverGeaendert = true;
  return st(n);
}

/**
 * Lädt eine URL nach `ziel`. Bricht der Download ab, bleibt eine
 * .teil-Datei liegen; beim nächsten Lauf wird ab dort fortgesetzt.
 * Gibt zurück: 'geladen' | 'vorhanden' | 'fehlt' | 'fehler'
 */
/* Seit dem 03.09.2026 steht in `audioUrl` kein Link mehr, sondern ein
   Grabstein: `https://studio-api.prod.suno.com/api/forbidden`, bei allen
   324 Titeln, auch fuer den Besitzer selbst. Ihn abzurufen ist sinnlos -
   und bei einem frischen Bestand waeren das dreihundert Anfragen an
   Suno, die alle dasselbe Nein bekommen.

   Der Ton kommt heute auf zwei anderen Wegen, beide kostenlos:
     bin/uebernehmen.js      was auf der Platte liegt
     das Lesezeichen         was bei Suno freigeschaltet ist

   Siehe docs/suno/AUDIO-BEZUG.md. */
function grabstein(url) {
  return /\/api\/forbidden(\b|$)/.test(String(url));
}

async function ladeDatei(url, ziel) {
  if (!url || grabstein(url)) return 'fehlt';
  if (fs.existsSync(ziel) && fs.statSync(ziel).size > 0) return 'vorhanden';

  /* Ein liegengebliebenes Bruchstueck gehoert zu der Adresse, von der es kam. Wechselt das
     Video-Artwork, ist das alte Bruchstueck wertlos: fortgesetzt entstuende ein Zwitter aus zwei
     Dateien, dessen Kopf noch die alten Angaben traegt. Darum steht die Adresse daneben, und passt
     sie nicht, faengt der Download von vorn an (gefunden beim Gegenlesen, 11.09.2026). */
  const teil = ziel + '.teil', teilQuelle = teil + '.quelle';
  if (fs.existsSync(teil)) {
    let alteQuelle = null;
    try { alteQuelle = fs.readFileSync(teilQuelle, 'utf8'); } catch (e) {}
    if (alteQuelle !== url) {
      try { fs.unlinkSync(teil); } catch (e) {}
      try { fs.unlinkSync(teilQuelle); } catch (e) {}
    }
  }
  try { fs.writeFileSync(teilQuelle, url); } catch (e) {}
  const fertig = (ergebnis) => { try { fs.unlinkSync(teilQuelle); } catch (e) {} return ergebnis; };

  for (let versuch = 1; versuch <= VERSUCHE; versuch++) {
    /* Vor dem try, nicht darin: catch und finally lesen beides. */
    let wacht = null, still = false;
    try {
      const schonDa = fs.existsSync(teil) ? fs.statSync(teil).size : 0;
      const kopf = schonDa > 0 ? { Range: `bytes=${schonDa}-` } : {};

      const steuer = new AbortController();
      let stand = Date.now();
      wacht = setInterval(() => {
        if (Date.now() - stand > STILLSTAND) { still = true; steuer.abort(); }
      }, 1000);

      const r = await fetch(url, { headers: kopf, signal: steuer.signal });

      // 416 = "Range nicht erfüllbar" -> Datei ist schon vollständig
      if (r.status === 416 && schonDa > 0) {
        fs.renameSync(teil, ziel);
        return fertig('geladen');
      }
      if (r.status === 403 || r.status === 404) return fertig('fehlt');
      if (r.status === 429) {                       // gedrosselt
        await schlaf(8000 * versuch);
        continue;
      }
      if (!r.ok && r.status !== 206) throw new Error('HTTP ' + r.status);

      // Bei 200 statt 206 fängt der Server von vorn an -> neu schreiben
      const anhaengen = r.status === 206 && schonDa > 0;
      const strom = fs.createWriteStream(teil, { flags: anhaengen ? 'a' : 'w' });

      for await (const stueck of r.body) { strom.write(stueck); stand = Date.now(); }
      await new Promise(res => strom.end(res));

      if (fs.statSync(teil).size === 0) throw new Error('leere Datei');
      /* Angekuendigte Groesse gegen die angekommene: eine zu kurze Datei ist keine Datei. */
      const soll = Number(r.headers.get('content-length')) || 0;
      if (soll > 0) {
        const ist = fs.statSync(teil).size - (anhaengen ? schonDa : 0);
        if (ist < soll) throw new Error('unvollstaendig: ' + ist + ' von ' + soll + ' Bytes');
      }
      fs.renameSync(teil, ziel);
      return fertig('geladen');

    } catch (e) {
      const grund = still ? T('{s} s ohne Daten', { s: STILLSTAND / 1000 }) : e.message;
      if (versuch === VERSUCHE) {
        console.log(`      ✗ ${path.basename(ziel)}: ${grund}`);
        return fertig('fehler');
      }
      await schlaf(2000 * versuch);
    } finally {
      if (wacht) clearInterval(wacht);
    }
  }
  return 'fehler';
}

// --- Hauptlauf --------------------------------------------------

(async () => {
  const katalog = K.lesen();
  if (!katalog) {
    console.error(T('Kein Katalog gefunden - erst "node bin/aufbereiten.js" laufen lassen.'));
    process.exit(1);
  }

  /* Abgelegte und endgueltig geloeschte Titel (library/abgelegt.json, geloescht.json) bekommen keine Medien mehr -
     sonst holte der Lauf den Ordner eines im Profil geloeschten Titels gleich wieder (27.10.2026). */
  const ausgeblendet = new Set();
  for (const f of ['abgelegt.json', 'geloescht.json'])
    try { Object.keys(JSON.parse(fs.readFileSync(path.join(WURZEL, 'library', f), 'utf8')) || {}).forEach(id => ausgeblendet.add(id)); } catch (e) {}
  let liste = Object.values(katalog.songs).filter(s => !ausgeblendet.has(s.id))
    .sort((a, b) => (b.erstellt || '').localeCompare(a.erstellt || ''));

  if (NUR_OEFF)  liste = liste.filter(s => s.veroeffentlicht);
  if (TESTZAHL)  liste = liste.slice(0, TESTZAHL);

  console.log(T('{n} Songs zu prüfen', { n: liste.length }));
  console.log(NUR_OEFF ? T('(nur veröffentlichte)') : T('(alle)'));
  console.log(T('Ein Zeichen je Datei (Cover, MP3, Artwork):  G = geladen,  V = war schon da,  · = nichts zu holen,  ? = zu pruefen, du entscheidest,  ! = Fehler'));
  if (MIT_LYRICVIDEO) console.log(T('(mit Sunos Lyric-Videos)'));
  console.log('');

  const zaehler = { geladen: 0, vorhanden: 0, fehlt: 0, fehler: 0, eigen: 0, verdacht: 0, abgeloest: 0, coverNeu: 0 };
  const verdaechtige = [], abgeloest = [], coverNeu = [];
  let bytes = 0;
  const start = Date.now();

  for (let i = 0; i < liste.length; i++) {
    const s = liste[i];
    const ordner = path.join(SONGS, s.id);
    fs.mkdirSync(ordner, { recursive: true });

    /* Zuerst: ist artwork.mp4 noch Sunos aktuelles Video? (SUNO IST DER STAND, oben) */
    const abgeloestAm = await artworkAbgleichen(s, ordner);
    if (abgeloestAm) { zaehler.abgeloest++; abgeloest.push(s.titel + '  →  artwork.' + abgeloestAm + '.mp4'); }
    const coverAm = await coverAbgleichen(s, ordner);
    if (coverAm) { zaehler.coverNeu++; coverNeu.push(s.titel + '  →  cover.' + coverAm + '.jpg'); }

    const aufgaben = [
      ['cover.jpg',  s.bildUrl],
      ['audio.mp3',  s.audioUrl],
    ];
    /* Eigenes Video-Artwork - gibt es nur bei einem Teil der Songs. Ist es ein Clip aus unserem
       eigenen Studio, wird es gar nicht erst geholt (siehe oben). */
    if (s.videoCoverUrl && !schonErkannt(s.id, s.videoCoverUrl)) aufgaben.push(['artwork.mp4', s.videoCoverUrl]);
    else if (s.videoCoverUrl) zaehler.eigen++;
    // Sunos Lyric-Video nur auf ausdrücklichen Wunsch
    if (MIT_LYRICVIDEO) aufgaben.push(['video.mp4', s.videoUrl]);

    const ergebnisse = [];
    for (const [name, url] of aufgaben) {
      const ziel = path.join(ordner, name);
      const e = await ladeDatei(url, ziel);
      zaehler[e]++;
      /* Ein Zeichen je Datei. "fehlt" und "fehler" fingen beide mit F an -
         das eine ist harmlos, das andere nicht, und in der Zeile sahen sie
         gleich aus (Caspar_D, 23.08.2026). */
      ergebnisse.push({ geladen: 'G', vorhanden: 'V', fehlt: '·', fehler: '!' }[e] || '?');
      /* Frisch geholtes Video-Artwork bei einem Titel, fuer den ein Export im Buch steht: nur
         VORMERKEN, nicht urteilen. Bis zum 11.09.2026 entschied der Lauf hier selbst und loeschte
         die Datei. Das Urteil hing an der Laenge auf 0,05 s genau - und Suno kodiert hochgeladenes
         Video-Artwork neu und macht es dabei null bis drei Bilder laenger. Einer von vier rutschte
         durch und landete im Archiv, und die Toleranz nachzuziehen hiesse, dem Kodierer ewig
         hinterherzulaufen. Caspar_D dazu: "du kannst mir auch bei der Laderoutine die Liste der
         Songs zeigen, die ploetzlich neue Videos haben und ich sage Daumen hoch oder runter. Ich
         werde ja nie in einer Nacht mehr als 5 neue Videos zuweisen."
         Also entscheidet der Mensch. Der Lauf bleibt unbeaufsichtigt und loescht nie etwas - das
         ist auch die Bedingung dafuer, dass er mit fremden Suno-Bestaenden ohne Handarbeit
         durchlaeuft. Aufraeumen danach: node bin/effektclip-buch.js pruefen */
      if (e === 'geladen' && name === 'artwork.mp4' && imBuch(s.id)) {
        zaehler.verdacht++; verdaechtige.push(s.titel);
        ergebnisse[ergebnisse.length - 1] = '?';
      }
      if (e === 'geladen' && name === 'artwork.mp4') { artworkQuellen()[s.id] = url; quellenGeaendert = true; }
      if (e === 'geladen' && name === 'cover.jpg') { coverQuellen()[s.id] = url; coverGeaendert = true; }
      if (e === 'geladen' && fs.existsSync(ziel)) bytes += fs.statSync(ziel).size;
      if (e === 'geladen') await schlaf(PAUSE_MS);
    }

    const nr = String(i + 1).padStart(String(liste.length).length);
    console.log(`[${nr}/${liste.length}] ${ergebnisse.join('')} ${s.titel.slice(0, 55)}`);
    if (i % 25 === 24) { artworkQuellenSichern(); coverQuellenSichern(); }             /* ein abgebrochener Lauf verliert hoechstens 25 Eintraege */
    melden.lauf({ was: T('Titelbilder und Videos werden geladen'), n: nr, von: liste.length,
      nEinheit: T('Titel'), jetzt: s.titel.slice(0, 55) });
  }

  // --- Profilbild und Profil-Titelbild -----------------------------
  // Sie gehören dem jeweiligen Konto, nicht dem Programm. Deshalb werden
  // sie geladen statt mitgeliefert - so zeigt jedes Archiv die Bilder
  // seines eigenen Urhebers. Das Titelbild trägt den Kopf der
  // Profilseite (Caspar_D, 26.08.2026: „schau dir meine Profilseite auf
  // Suno an, da gibt es ein Hintergrundbild").
  /* NEU LADEN, WENN SICH DIE ADRESSE ÄNDERT (30.09.2026). ladeDatei lässt
     eine vorhandene Datei liegen - richtig für Titelbilder der Songs,
     falsch fürs Profil: ein bei Suno neu gesetztes Bild kam nie an. Die
     Adresse steht darum in <name>.quelle daneben. Weicht sie ab (oder
     fehlt sie, wie bei allem, was vor dem 30.09. geladen wurde), kommt das
     neue Bild erst unter einem Zwischennamen; nur wenn es da ist, fallen
     die alten Dateien jeder Endung - der Server sucht die Endungen in
     fester Reihenfolge und fände sonst die alte - und es rückt an seinen
     Platz. Scheitert der Download, bleibt das alte Bild stehen. */
  const profilBild = async (url, name, wort) => {
    if (!url) return;
    const lib = path.join(WURZEL, 'library');
    const endung = (url.match(/\.(webp|jpe?g|png|gif)(\?|$)/i) || [,'webp'])[1].toLowerCase();
    const ziel = path.join(lib, name + '.' + endung), quelle = path.join(lib, name + '.quelle');
    let alteQuelle = null; try { alteQuelle = fs.readFileSync(quelle, 'utf8'); } catch (e) {}
    const da = fs.existsSync(ziel) && fs.statSync(ziel).size > 0;
    if (alteQuelle === url && da) { zaehler.vorhanden++; return; }
    const zwischen = path.join(lib, name + '-neu.' + endung);
    try { fs.unlinkSync(zwischen); } catch (e) {}
    const e = await ladeDatei(url, zwischen);
    zaehler[e]++;
    if (e !== 'geladen' || !fs.existsSync(zwischen)) { try { fs.unlinkSync(zwischen); } catch (x) {} return; }
    for (const x of ['webp', 'jpg', 'jpeg', 'png', 'gif']) { try { fs.unlinkSync(path.join(lib, name + '.' + x)); } catch (f) {} }
    fs.renameSync(zwischen, ziel);
    try { fs.writeFileSync(quelle, url); } catch (f) {}
    bytes += fs.statSync(ziel).size;
    console.log(`${wort}: library/${name}.${endung}`);
  };
  await profilBild(katalog.profil && katalog.profil.avatar_image_url, 'avatar', '\n' + T('Profilbild'));
  await profilBild(katalog.profil && katalog.profil.cover_photo_url, 'profilbild', T('Profil-Titelbild'));

  // --- Playlist-Cover ---------------------------------------------
  // Caspar_Ds eigene Playlists sollen auch dann noch aussehen wie seine,
  // wenn Suno abgeschaltet ist. Die Cover FREMDER Songs innerhalb der
  // Playlists werden bewusst NICHT geladen - die kommen live vom CDN,
  // zusammen mit deren Ton.
  const playlists = Object.values(katalog.playlists || {});
  if (playlists.length) {
    fs.mkdirSync(PLAYLISTBILDER, { recursive: true });
    console.log('\n' + T('{n} Playlist-Cover', { n: playlists.length }));
    for (const p of playlists) {
      if (!p.bildUrl) { zaehler.fehlt++; continue; }
      const ziel = path.join(PLAYLISTBILDER, p.id + '.jpg');
      const e = await ladeDatei(p.bildUrl, ziel);
      zaehler[e]++;
      if (e === 'geladen' && fs.existsSync(ziel)) {
        bytes += fs.statSync(ziel).size;
        await schlaf(PAUSE_MS);
      }
    }
    // Das "._" muss ausgefiltert werden: macOS legt auf exFAT zu jeder
    // Datei eine AppleDouble-Begleitdatei an, die ebenfalls auf .jpg
    // endet. Ohne den Filter zählt man doppelt.
    const echte = fs.readdirSync(PLAYLISTBILDER)
      .filter(f => f.endsWith('.jpg') && !f.startsWith('._'));
    console.log('  ' + T('{n} Cover vorhanden', { n: echte.length }));
  }

  artworkQuellenSichern(); coverQuellenSichern();
  const dauer = Math.round((Date.now() - start) / 1000);
  console.log('\n--- ' + T('fertig') + ' ---');
  console.log(T('neu geladen:').padEnd(15) + `${zaehler.geladen}  (${mb(bytes)})`);
  console.log(T('schon da:').padEnd(15) + zaehler.vorhanden);
  if (zaehler.eigen) {
    console.log(T('schon geklaert:') + ` ${zaehler.eigen} — ` + T('bekannte eigene Clips, gar nicht erst geholt'));
  }
  if (zaehler.verdacht) {
    console.log('\n' + T('zu pruefen:').padEnd(15) + `${zaehler.verdacht} — ` + T('diese Titel haben jetzt ein Video-Artwork, und fuer genau sie steht bei uns ein Export im Buch:'));
    for (const t of verdaechtige.slice(0, 12)) console.log('                 · ' + t.slice(0, 60));
    if (verdaechtige.length > 12) console.log('                 ' + T('… und {n} weitere', { n: verdaechtige.length - 12 }));
    console.log('\n               ' + T('Ansehen und entscheiden:  node bin/effektclip-buch.js pruefen'));
  }
  if (zaehler.abgeloest) {
    console.log(T('abgeloest:').padEnd(15) + `${zaehler.abgeloest} — ` + T('Suno zeigt ein anderes Video; das bisherige bleibt als fruehere Fassung:'));
    for (const t of abgeloest.slice(0, 12)) console.log('                 · ' + t.slice(0, 80));
    if (abgeloest.length > 12) console.log('                 ' + T('… und {n} weitere', { n: abgeloest.length - 12 }));
  }
  if (zaehler.coverNeu) {
    console.log(T('neues Cover:').padEnd(15) + `${zaehler.coverNeu} — ` + T('Suno zeigt ein anderes Cover; das bisherige bleibt daneben:'));
    for (const t of coverNeu.slice(0, 12)) console.log('                 · ' + t.slice(0, 80));
    if (coverNeu.length > 12) console.log('                 ' + T('… und {n} weitere', { n: coverNeu.length - 12 }));
  }
  console.log(T('nicht vorhanden:').padEnd(15) + `${zaehler.fehlt}   ` + T('(z.B. Songs ohne Video)'));
  console.log(T('Fehler:').padEnd(15) + zaehler.fehler);
  console.log(T('Dauer:').padEnd(15) + T('{min} min {sek} s', { min: Math.floor(dauer/60), sek: dauer%60 }));
  if (zaehler.fehler) console.log('\n' + T('Bei Fehlern einfach nochmal starten - es wird fortgesetzt.'));
})();
