// Klangketten im Blatt (Henry, 16.11.2026, für Spoken Word und freien Rhythmus: „Stamm- und Binnenreime … gleiche betonte
// Wurzelsilben trotz unterschiedlicher Endungen“, „Hervorhebung von Alliterations- und Assonanz-Ketten quer durch die
// Strophe“; Jörg, 17.11.2026: „a2 b1“ – der Anlaut zählt beim Stammreim mit).
// Je Inhaltswort zählt seine betonte Silbe, gelesen aus der Lautschrift (kern/lautschrift.mjs – dieselbe Quelle wie die Reimsuche):
//   Anlaut  die Konsonanten vor dem betonten Vokal (Stabreim: es zählt der Anlaut der Hebung, nicht der des Wortes – verwehen
//           staben auf w)
//   Vokal   der betonte Vokal ohne Längenzeichen (Zwielaute als Einheit)
//   Silbe   Anlaut + Vokal (mit Länge) + bis zu zwei Konsonanten danach, stimmlos angeglichen (Licht · lichterloh · Lichtung: lɪçt)
// Drei Arten, je Abschnitt (Strophe, Refrain …) gesucht:
//   stamm   gleiche Silbe samt Anlaut, verschiedene Wörter – überall im Abschnitt (über Zeilen und Pausen hinweg)
//   allit   gleicher Anlaut (erster Laut), Wörter höchstens eine Zeile auseinander; ≥ 2 in einer Zeile oder ≥ 3 insgesamt
//   asso    gleicher betonter Vokal, ebenso verkettet; ≥ 3 in einer Zeile oder ≥ 4 insgesamt (Vokale sind knapp, Zufall häufig)
// Reduzierte Vokale (ə ɐ ɪ ʊ im Russischen unbetont) tragen keine Assonanz; vokalisch anlautende Silben keine Alliteration.
// Pausen: … ... – — in der Zeile (nicht in [Regie]) als Stellen; der Fluss der Strophe nutzt sie.
import { lautschrift } from './lautschrift.mjs';
import { ipaRu } from './laute-ru.mjs';
import { tonRu } from './russisch.mjs';
// Naht für den KlangTresor (Jörg, 23.11.2026: „Ja, einbauen“): der Tresor hält nur den schlanken Kern ohne Werkbank.
// Die Wortfamilie (wortfamilie.mjs → uebersetzung.mjs, Wiktionary-Tafeln) wird darum nur geladen, wenn sie da ist; ohne sie
// fehlt allein der Stammreim über die Wortfamilie (Licht / belichten). In der KlangFeder ist sie immer da.
const kannFehlen = async p => { try { return await import(p); } catch { return {}; } };
const { familieVon = null, familieIndex = null } = await kannFehlen('./wortfamilie.mjs');

const VOKAL = 'aɑɐeɛəiɪoɔuʊyʏøœæɜʌɒɨɝɚɵ';
const ZUSATZ = /[ːˑʲ̩̯̃͡]/;
// Lautschrift in Laute zerlegen: Zusatzzeichen hängen am Laut davor, ͡ verbindet zwei Zeichen (t͡ɕ)
function laute(ipa) {
  const z = [...String(ipa).normalize('NFC')], aus = []; let ton = -1;
  for (let i = 0; i < z.length; i++) {
    const c = z[i];
    if (c === 'ˈ') { if (ton < 0) ton = aus.length; continue; }   // Zusammensetzungen (ˈlɪçtɐˈloː): der erste Hauptton gilt
    if (c === 'ˌ' || c === '.' || c === ' ') continue;
    if (c === '͡' && aus.length) { aus[aus.length - 1] += c + (z[++i] || ''); continue; }
    if (ZUSATZ.test(c) && aus.length) { aus[aus.length - 1] += c; continue; }
    aus.push(c);
  }
  return { aus, ton };
}
const istVokal = l => VOKAL.includes(l[0]);
const STIMMLOS = { b: 'p', d: 't', ɡ: 'k', g: 'k', v: 'f', z: 's', ʒ: 'ʃ', ʐ: 'ʂ', 'bʲ': 'pʲ', 'dʲ': 'tʲ', 'vʲ': 'fʲ', 'zʲ': 'sʲ' };
const grund = l => l.replace(/[ːˑ̯]/g, '');
// betonte Silbe einer Lautschrift: { anlaut, erster, vokal, silbe } oder null. silbe = Anlaut + Vokal + höchstens ein
// Konsonant danach – so stimmen Licht · Lichtung · lichterloh (lɪç) und light · lightning (laɪt) überein, obwohl die Silbengrenze
// in den längeren Wörtern anders fällt.
export function betonteSilbe(ipa, sprache = 'de') {
  if (!ipa) return null;
  const { aus, ton } = laute(ipa);
  const von = ton >= 0 ? ton : 0;
  let k = von; while (k < aus.length && !istVokal(aus[k])) k++;
  if (k >= aus.length) { k = aus.findIndex(istVokal); if (k < 0) return null; }
  let a = k; while (a > von && !istVokal(aus[a - 1])) a--;
  // Zwielaut als ein Kern: aɪ̯ aʊ̯ ɔʏ̯ (Bogen), englisch aɪ eɪ oʊ aʊ ɔɪ
  let e = k + 1;
  while (e < aus.length && istVokal(aus[e]) && (/̯/.test(aus[e]) || (/^[ɪʊʏ]$/.test(grund(aus[e])) && /^[aeɔo]/.test(aus[k])))) e++;
  const kern = aus.slice(k, e).map(grund).join('');
  const lang = aus.slice(k, e).some(l => /[ːˑ]/.test(l)) ? 'ː' : '';
  // bis zu zwei Konsonanten nach dem Vokal, stimmlos angeglichen (Wind vɪnt · Winde vɪnd → gleich; Licht · Lichtung lɪçt)
  let f = e; while (f < aus.length && f < e + 2 && !istVokal(aus[f])) f++;
  const nach = aus.slice(e, f).map(l => (sprache !== 'en' && STIMMLOS[grund(l)]) || grund(l)).join('');   // Englisch kennt keine Auslautverhärtung (light ≠ lied)
  const anlaut = aus.slice(a, k).map(grund);
  // silbe mit Vokallänge (Nacht naxt ≠ danach naːx); vokal ohne – für die Assonanz zählt die Klangfarbe
  const nach1 = aus.slice(e, Math.min(f, e + 1)).map(l => (sprache !== 'en' && STIMMLOS[grund(l)]) || grund(l)).join('');
  // silbe: mit bis zu zwei Konsonanten, silbe1 mit einem – gesucht wird mit so vielen, wie das kürzere Wort hat (light · lightning)
  return { anlaut: anlaut.join(''), erster: anlaut[0] || '', vokal: kern, silbe: anlaut.join('') + kern + lang + nach, silbe1: anlaut.join('') + kern + lang + nach1,
    n: f - e, rest: aus.slice(k).map(grund).join('') };
}

const VOK_SCHRIFT = /[aeiouäöüyAEIOUÄÖÜYаеёиоуыэюяАЕЁИОУЫЭЮЯ]/;
// Stammreim braucht neben dem Klang auch die Schreibung (Jörg, 19.11.2026: „gehn sollte sich nicht auf Östrogen reimen“): die
// betonte Silbe muss vom Anlaut über den Vokal bis zum ersten Konsonanten danach gleich geschrieben sein – so viel, wie auch der
// Klang vergleicht (betonteSilbe, silbe1). Der Konsonant darf schon in der nächsten Silbe stehen (Ge|ne, Gen). Dehnungs-h und
// englisches stummes gh gehören zum Vokal (geh|n gegen Gen, light gegen lite). Grundlage ist das Stammprinzip der Rechtschreibung
// (ein Stamm wird gleich geschrieben: Haus/Häuser, вода/воды); die Regel selbst ist eine Näherung. Umlaut zählt wie sein
// Grundvokal (Haus/Häuschen), ß wie ss, ё wie е.
const VOK_KLEIN = 'aeiouyаеиоуыэюя';
const normSchrift = x => String(x || '').toLowerCase().replace(/[\u0300\u0301+]/g, '').replace(/[^\p{L}]/gu, '')
  .replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss').replace(/ё/g, 'е');
export function stammSchrift(silbe, danach = '') {
  const s = normSchrift(silbe), d = normSchrift(danach), ganz = s + d;
  const m = s.match(new RegExp(`^([^${VOK_KLEIN}]*)([${VOK_KLEIN}]+)`)); if (!m) return null;
  let p = m[0].length, k = m[0];
  if (ganz[p] === 'h' && !VOK_KLEIN.includes(ganz[p + 1] || 'x')) k += ganz[p++];        // Dehnungs-h: geh|n
  else if (ganz.slice(p, p + 2) === 'gh') { k += 'gh'; p += 2; }                          // light, night
  // Doppelkonsonant, ck und tz gehören ganz dazu: sie schreiben den kurzen Vokal des Stamms (Sonne/Sonntag gegen sondern, sonst)
  const c = ganz.slice(p).match(new RegExp(`^(ck|tz|([^${VOK_KLEIN}])\\2|[^${VOK_KLEIN}])`)); return k + (c ? c[0] : '');
}
const REDUZIERT = new Set(['ə', 'ɐ', 'ɪ', 'ʊ', 'ɚ']);
const SCHWELLE = { allit: [2, 3], asso: [3, 4] };   // [in einer Zeile, insgesamt]
// Formen desselben Worts zählen nicht als Stammreim (sein / seinen, дом / домом): das kürzere ist Anfang des längeren und der Rest
// eine Beugungsendung (höchstens zwei Buchstaben oder eine der längeren Endungen). Ableitungen bleiben (Licht / Lichtung, lichterloh).
const BEUGUNG = new Set(['ern', 'end', 'est', 'ten', 'ing', 'ами', 'ями', 'ого', 'его', 'ому', 'ему', 'ыми', 'ими', 'ешь', 'ишь', 'ете', 'ите', 'ют', 'ят']);
// gemeinsamer Teil in der Schreibung: mindestens drei Buchstaben und die halbe Länge des kürzeren Wortes (е = ё, ohne ь am Ende)
const wurzelGleich = (a0, b0) => {
  const n = w => w.toLowerCase().replace(/ё/g, 'е').replace(/[ьй]$/, ''), a = n(a0), b = n(b0);
  let best = 0; for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) { let k = 0; while (a[i + k] && a[i + k] === b[j + k]) k++; if (k > best) best = k; }
  return best >= 3 && best >= Math.min(a.length, b.length) / 2;
};
export const formGleich = (a0, b0) => { const ab = w => w.replace(/[ьй]$/, ''), a = ab(a0), b = ab(b0);   // ночь / ночи
  const [k, l] = a.length <= b.length ? [a, b] : [b, a]; if (k === l) return true;
  if (!l.startsWith(k)) return false; const rest = l.slice(k.length); return rest.length <= 2 || BEUGUNG.has(rest); };

// zeilen: Ergebnis der Zeilenanalyse (mit _woerter, silben, sprache); abschnittVon: Abschnittsnummer je Zeile
export function klangketten(zeilen, abschnittVon, roh = []) {
  const cache = new Map();
  const ipa = (w, sp) => { const k = sp + ':' + w; if (!cache.has(k)) { let i = null; try { i = lautschrift(w, sp); } catch {} cache.set(k, i); } return cache.get(k); };
  const posten = [];
  zeilen.forEach((z, i) => {
    if (z.typ !== 'zeile') return;
    // Pausen in der Zeile: Auslassungspunkte und Gedankenstriche zwischen Wörtern (nicht in [Regie])
    const r = String(roh[i] || '').replace(/\[[^\]]*\]/g, m => ' '.repeat(m.length));
    // Gedankenstrich auch vor einem Satzzeichen („sich lautlos auf –. Dann …“, Rilke; Jörg, 17.11.2026)
    const p = [...r.matchAll(/…|\.{3,}|\s[–—](?=[\s.,;:!?])|\s-\s/g)].map(m => m.index);
    if (p.length) z.pausen = p;
    for (const x of z._woerter || []) {
      const sil = z.silben.filter(s => s.von >= x.von && s.bis <= x.bis); if (!sil.length) continue;
      // kleine Wörter (du, dir, die) zählen nur für die Alliteration (Jörg, 17.11.2026: „Pronomen fehlen die Alliterationspunkte“);
      // in der Senkung sind sie leise: gedämpfter Punkt, wie die Silbe selbst, und sie tragen keine Kette, sie hängen sich an
      // („unbetonte kriegen den gedämpften Punkt“). Für die Assonanz zählen sie, wenn sie betont sind
      // (Jörg, 17.11.2026: „am Ufer … du … die du – 3× U ist nicht hervorgehoben“); für den Stammreim bleiben es Inhaltswörter.
      const nurAllit = !x.inhalt, leise = nurAllit && !sil.some(y => y.m === 'S');
      const s = sil.length === 1 ? sil[0] : sil.find(y => y.st === 2) || sil.find(y => y.m === 'S') || sil[0];
      // Russisch: die Betonung, die die Zeile gewählt hat (в тени́ / тени́ statt те́ни) – sonst wählte die Lautschrift die andere Lesart
      let l = null;
      if (z.sprache === 'ru') { const h = sil.indexOf(s); try { const t = tonRu(x.w, h); if (t) l = ipaRu(t.form, h); } catch {} if (Array.isArray(l)) l = l.join(''); }
      const b = betonteSilbe(l || ipa(x.w, z.sprache), z.sprache); if (!b) continue;
      // Schreibung der Silbe: Anlaut = Konsonantenbuchstaben vorn, Vokal = erste Vokalgruppe
      const t = (roh[i] || '').slice(s.von, s.bis), v = t.search(VOK_SCHRIFT);
      let ve = v; while (ve >= 0 && ve < t.length && VOK_SCHRIFT.test(t[ve])) ve++;
      posten.push({ i, ab: abschnittVon[i], sp: z.sprache, w: x.w.toLowerCase(), b, z, wort: [x.von, x.bis], roh: x.w, nurAllit, leise,
        schrift: stammSchrift(t, (roh[i] || '').slice(s.bis, x.bis)), silbe: [s.von, s.bis], anlaut: v > 0 ? [s.von, s.von + v] : null, vokal: v >= 0 ? [s.von + v, s.von + ve] : null });
    }
  });
  const gruppen = [];   // { art, glieder }
  // stamm: gleiche Silbe samt Anlaut und gleich geschrieben (stammSchrift), verschiedene Wörter, im selben Abschnitt
  const nach = (art, schluessel) => {
    const m = new Map();
    for (const p of posten) { if (p.nurAllit && art !== 'allit' && !(art === 'asso' && !p.leise)) continue; const k = schluessel(p); if (!k) continue; const s = `${p.ab}|${p.sp}|${k}`; (m.get(s) || m.set(s, []).get(s)).push(p); }
    return m;
  };
  for (const g of nach('stamm', p => (p.b.anlaut ? p.b.silbe1 + '|' + (p.schrift || '') : null)).values()) {
    if (!g.some((p, i) => g.some((q, j) => j > i && !formGleich(p.w, q.w)))) continue;
    gruppen.push({ art: 'stamm', glieder: g });
  }
  // Wortfamilie (Wiktionary, kern/wortfamilie.mjs): лёд / ледяной, Licht / belichten – auch wenn der Ton wandert; markiert wird das
  // ganze Wort. Nur Paare, die nicht schon über den Klang verbunden sind.
  const imKlang = new Set(gruppen.flatMap(g => g.glieder));
  const fam = new Map();
  if (familieIndex) for (const p of posten) if (p.sp !== 'en' && !p.nurAllit) { const i = familieIndex(p.roh, p.sp); if (i != null) fam.set(p, { i, set: familieVon(p.roh, p.sp) }); }
  const teil = new Map(), wurzel = p => { while (teil.get(p) !== p) p = teil.get(p); return p; };
  for (const p of fam.keys()) teil.set(p, p);
  const fl = [...fam.keys()];
  for (let a = 0; a < fl.length; a++) for (let b = a + 1; b < fl.length; b++) {
    const p = fl[a], q = fl[b]; if (p.ab !== q.ab || p.sp !== q.sp || formGleich(p.w, q.w)) continue;
    // Familie (auch über Umwege: ледяной ist ererbt, mit лёд nur über леденить verbunden) UND sichtbar gemeinsame Wurzel in der
    // Schreibung – sonst käme über Lichtung → Waldlichtung „Wald“ dazu
    if ((fam.get(p).set.has(fam.get(q).i) || fam.get(q).set.has(fam.get(p).i)) && wurzelGleich(p.w, q.w)) teil.set(wurzel(p), wurzel(q));
  }
  const komp = new Map(); for (const p of fl) { const w = wurzel(p); (komp.get(w) || komp.set(w, []).get(w)).push(p); }
  for (const g of komp.values()) if (g.length >= 2 && !g.every(p => imKlang.has(p))) gruppen.push({ art: 'stamm', familie: true, glieder: g });
  // allit / asso: Ketten aus Wörtern, die höchstens eine Zeile auseinander liegen
  for (const art of ['allit', 'asso']) {
    const [eine, alle] = SCHWELLE[art];
    for (const g of nach(art, p => (art === 'allit' ? p.b.erster : REDUZIERT.has(p.b.vokal) ? null : p.b.vokal)).values()) {
      g.sort((a, b) => a.i - b.i || a.silbe[0] - b.silbe[0]);
      const leise = g.filter(p => p.leise);
      let kette = [];
      const schliessen = () => {
        const jeZeile = {}; kette.forEach(p => { jeZeile[p.i] = (jeZeile[p.i] || 0) + 1; });
        if (new Set(kette.map(p => p.w)).size >= 2 && (kette.length >= alle || Math.max(0, ...Object.values(jeZeile)) >= eine)) {
          const von = kette[0].i, bis = kette[kette.length - 1].i;   // leise Wörter in den Zeilen der Kette hängen sich an
          gruppen.push({ art, glieder: [...kette, ...leise.filter(p => p.i >= von && p.i <= bis)] });
        }
        kette = [];
      };
      for (const p of g) { if (p.leise) continue; if (kette.length && p.i - kette[kette.length - 1].i > 1) schliessen(); kette.push(p); }
      if (kette.length) schliessen();
    }
  }
  // je Zeile die Stellen; g = laufende Nummer der Kette (für die Farbe), n = Zahl der Glieder
  gruppen.forEach((gr, g) => {
    for (const p of gr.glieder) {
      const [von, bis] = gr.familie ? p.wort : gr.art === 'stamm' ? p.silbe : gr.art === 'allit' ? p.anlaut || p.silbe : p.vokal || p.silbe;
      (p.z.ketten = p.z.ketten || []).push({ art: gr.art, von, bis, wort: p.wort[0], ...(p.leise && gr.art === 'allit' ? { leise: true } : {}), g, n: gr.glieder.length, laut: gr.art === 'stamm' ? p.b.silbe1 : gr.art === 'allit' ? p.b.erster : p.b.vokal });
    }
  });
  multis(zeilen, abschnittVon, roh, ipa, gruppen.length);
}

// Mehrsilbige Reime („Multis“, Rap und Spoken Word; Jörg, 17.11.2026, Durchsicht G): dieselbe Vokalfolge über mindestens drei
// Silben in Folge, auch über Wortgrenzen, mit mindestens zwei Hebungen an denselben Stellen – „Straßen-la-TER-nen“ gegen
// „A-bend-STERN-Sze-nen“ nur, wenn die Vokale wirklich gleich laufen. Gesucht in derselben Zeile (ohne Überlappung) und in der
// Nachbarzeile, im selben Abschnitt; gleicher Wortlaut zählt nicht (das ist Wiederholung). Vokale lose verglichen: Länge und
// gespannt/ungespannt fallen zusammen (e/ɛ, i/ɪ, o/ɔ …), Schwa nur mit Schwa. Ergebnis als Klangkette 'multi', von/bis = die Silben.
const KLASSE = { ɑ: 'a', ɛ: 'e', ɪ: 'i', ʊ: 'u', ʏ: 'y', œ: 'ø', ɔ: 'o', ɒ: 'o', ɐ: 'ə', ɜ: 'ə', ɝ: 'ə', ɚ: 'ə' };
function vokalfolge(ipa, sp = 'de') {
  const { aus } = laute(ipa || ''), v = [];
  // Russisch: ɐ (erste Silbe vor der Betonung) ist ein eigener Laut, kein Schwa – sonst wären золотая und молодая nur „ə ə a ə“
  const KL = sp === 'ru' ? { ...KLASSE, ɐ: 'ɐ' } : KLASSE;
  for (let i = 0; i < aus.length; i++) {
    if (!istVokal(aus[i]) || /̯/.test(aus[i])) continue;
    let k = [...grund(aus[i])].map(c => KL[c] || c).join('');
    const n = aus[i + 1];   // Zwielaut: a + ɪ̯/ɪ, ɔ + ʏ …
    if (n && istVokal(n) && (/̯/.test(n) || ('ɪʊʏ'.includes(n[0]) && 'aɔeo'.includes(aus[i][0]) && !/ː/.test(aus[i])))) { k += KL[n[0]] || n[0]; i++; }
    v.push(k);
  }
  return v;
}
function multis(zeilen, abschnittVon, roh, ipa, g0) {
  const sil = zeilen.map(z => {
    if (z.typ !== 'zeile' || !z._woerter || !z.silben) return null;
    const l = [];
    for (const x of z._woerter) {
      const s = z.silben.filter(y => y.von >= x.von && y.bis <= x.bis); if (!s.length) continue;
      const v = vokalfolge(ipa(x.w, z.sprache), z.sprache);
      if (v.length !== s.length) { l.push(null); continue; }   // Silben und Kerne passen nicht zusammen: hier reißt die Folge
      s.forEach((y, j) => l.push({ v: v[j], S: y.m === 'S', von: y.von, bis: y.bis, t: roh[zeilen.indexOf(z)]?.slice(y.von, y.bis).toLowerCase() }));
    }
    return l;
  });
  const treffer = [];   // [i, a, b] Silbenbereiche
  const gleich = (p, q) => p && q && p.v === q.v && p.S === q.S;
  const suche = (i, j) => {
    const A = sil[i], B = sil[j]; if (!A || !B) return;
    // längste gemeinsame Läufe (dynamisch), dann je Lauf prüfen
    const L = A.map(() => new Array(B.length + 1).fill(0));
    for (let a = 0; a < A.length; a++) for (let b = 0; b < B.length; b++) {
      if (i === j && b <= a) continue;
      L[a][b] = gleich(A[a], B[b]) ? ((a && b ? L[a - 1][b - 1] : 0) + 1) : 0;
    }
    for (let a = 0; a < A.length; a++) for (let b = 0; b < B.length; b++) {
      const n = L[a][b]; if (n < 3 || (a + 1 < A.length && b + 1 < B.length && L[a + 1][b + 1] > n)) continue;   // nur Laufenden
      const a0 = a - n + 1, b0 = b - n + 1;
      if (i === j && b0 <= a) continue;   // in derselben Zeile nicht überlappend
      const lauf = A.slice(a0, a + 1), gegen = B.slice(b0, b + 1);
      // zwei Hebungen im Lauf – oder eine, vor der mindestens zwei gleiche Silben stehen (Russisch: ein langes Wort trägt nur eine
      // Betonung, der Mehrsilbenreim läuft über die Silben davor: зо-ло-ТА-я / мо-ло-ДА-я; Jörg, 17.11.2026: „funktionierts oder nicht?“)
      const hebungen = lauf.map((x, k) => (x.S ? k : -1)).filter(k => k >= 0);
      if (!hebungen.length || lauf.filter(x => x.v !== 'ə').length < 2) continue;
      if (hebungen.length < 2 && hebungen[hebungen.length - 1] < 2) continue;
      // gleicher Wortlaut an den Rändern ist Wiederholung, kein Reim (the Erl-King is / the Erl-King, with): was danach bleibt,
      // muss selbst noch reimen – mindestens zwei Silben, eine davon betont und voll (got the FIRE / got the HIGHER bleibt)
      let x0 = 0, x1 = n; while (x0 < x1 && lauf[x0].t === gegen[x0].t) x0++; while (x1 > x0 && lauf[x1 - 1].t === gegen[x1 - 1].t) x1--;
      const rest = lauf.slice(x0, x1);
      if (rest.length < 2 || !rest.some(x => x.S && x.v !== 'ə')) continue;
      treffer.push([i, a0, a], [j, b0, b]);
    }
  };
  zeilen.forEach((z, i) => { if (!sil[i]) return; suche(i, i); if (sil[i + 1] && abschnittVon[i + 1] === abschnittVon[i]) suche(i, i + 1); });
  if (!treffer.length) return;
  // Treffer, die sich in einer Zeile überlappen, gehören zu einer Kette (Paare verbinden)
  const id = treffer.map((_, k) => k), wurzel = k => (id[k] === k ? k : (id[k] = wurzel(id[k])));
  for (let k = 0; k < treffer.length; k += 2) id[wurzel(k + 1)] = wurzel(k);
  for (let k = 0; k < treffer.length; k++) for (let m = k + 1; m < treffer.length; m++)
    if (treffer[k][0] === treffer[m][0] && treffer[k][1] <= treffer[m][2] && treffer[m][1] <= treffer[k][2]) id[wurzel(m)] = wurzel(k);
  const ketten = new Map();
  treffer.forEach((t, k) => { const w = wurzel(k); (ketten.get(w) || ketten.set(w, []).get(w)).push(t); });
  let g = g0 + 1000;   // eigene Farbnummern hinter den übrigen Ketten
  for (const l of ketten.values()) {
    // je Zeile die Vereinigung der Bereiche
    const jeZ = new Map(); for (const [i, a, b] of l) { const x = jeZ.get(i); jeZ.set(i, x ? [Math.min(x[0], a), Math.max(x[1], b)] : [a, b]); }
    const nr = g++;
    for (const [i, [a, b]] of jeZ) { const z = zeilen[i], A = sil[i];
      (z.ketten = z.ketten || []).push({ art: 'multi', von: A[a].von, bis: A[b].bis, wort: A[a].von, g: nr, n: jeZ.size, laut: A.slice(a, b + 1).filter(Boolean).map(x => x.v).join('-') }); }   // zwischen vereinigten Bereichen können Silben ohne Lautschrift liegen
  }
}

