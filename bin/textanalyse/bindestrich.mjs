// Wörter mit Bindestrich: ein Wort oder zwei?
//
// (Jörg, 15.11.2026: „bei kalinka scheint ein bindestrichartefakt in der textcloud zu sein … gibt es im deutschen auch
// solche bindestrichwörter, sollten wir das generisch machen“.)
//
// Vorher behandelte jede Sprache das anders: Russisch hielt JEDES Bindestrichwort zusammen, Deutsch und Englisch
// trennten IMMER. Beides ist falsch. In der Wortwolke von „Калинка“ stand darum sechsmal ай-люли neben sechsmal
// люли, obwohl es derselbe Baustein ist (zusammen zwölfmal); umgekehrt zerfiel im Deutschen E-Mail in „E“ und „Mail“.
//
// Jetzt gilt überall dieselbe Regel: zusammen bleibt, was als Wort belegt ist – sonst wird getrennt.
// Belegt heißt je Sprache in der Liste, die Bindestrichwörter überhaupt kennt:
//   de  haeufigkeit-de-50k.txt      214 Bindestrichwörter (E-Mail, T-Shirt, U-Bahn, Know-how, Make-up; Vanille-Eis nicht)
//   en  haeufigkeit-en-50k.txt     1756 (t-shirt, e-mail, know-how, well-known)
//   ru  betonung-ru.tsv            3 Mio Formen (кто-то, что-нибудь, по-русски, из-за; ай-люли und душа-девица nicht)
// Russisch braucht die eigene Quelle, weil in haeufigkeit-ru-50k.txt KEIN einziges Wort mit Bindestrich steht.
// Für de und en ist die Häufigkeitsliste zugleich die Liste, mit der die Wortwolke vergleicht (referenz()) – Zerlegung
// und Vergleich sind damit einig; ein zusammengehaltenes Wort gilt nie mehr als „nie belegt“.
//
// Zweite Hälfte der Regel: Lautmalerei ist auch dann kein Wort, wenn sie in der Liste steht. Die Häufigkeitslisten
// kommen aus Untertiteln – in 282 deutschen Liedern hielt die Liste allein oh-oh (40×), mm-hm (26×) und mm-mm (21×)
// zusammen, kein einziges E-Mail. Darum wird getrennt, wenn
//   * beide Teile gleich sind (oh-oh, mm-mm) – dieselbe Doppelung wie ай-люли, nur auf Deutsch, oder
//   * ein Teil ab zwei Zeichen keinen Vokal hat (mm-hm).
// Einzelne Buchstaben sind ausgenommen, sie sind Abkürzungen: E-Mail, T-Shirt, U-Bahn bleiben heil.
import fs from 'node:fs';
import { eigeneDaten } from './pfade.mjs';
import { eintragRu, schluesselRu } from './russisch.mjs';

const MIT_STRICH = { de: null, en: null };   // je Sprache nur die Wörter MIT Bindestrich, klein

function liste(sp) {
  if (MIT_STRICH[sp]) return MIT_STRICH[sp];
  const m = new Set();
  try {
    for (const z of fs.readFileSync(eigeneDaten(sp, `haeufigkeit-${sp}-50k.txt`), 'utf8').split('\n')) {
      const w = z.split(' ')[0];
      if (w && w.includes('-')) m.add(w.toLowerCase());
    }
  } catch { /* ohne Liste wird immer getrennt – wie vorher im Deutschen */ }
  return (MIT_STRICH[sp] = m);
}

const VOKAL = { de: /[aeiouäöüy]/i, en: /[aeiouy]/i, ru: /[аеёиоуыэюя]/i };
// Lautmalerei: gleiche Teile (oh-oh) oder ein Teil ab zwei Zeichen ohne Vokal (mm-hm). Einzelbuchstaben zählen nicht.
function lautmalerei(wort, sp) {
  const teile = wort.toLowerCase().split('-').filter(Boolean);
  if (teile.length > 1 && new Set(teile).size === 1) return true;
  const v = VOKAL[sp] || VOKAL.de;
  return teile.some(t => t.length > 1 && !v.test(t));
}

// Bleibt das Wort zusammen?
export function strichHaelt(wort, sp) {
  if (!wort.includes('-')) return true;
  if (lautmalerei(wort, sp)) return false;
  if (sp === 'ru') return !!eintragRu(schluesselRu(wort));
  return liste(sp === 'en' ? 'en' : 'de').has(wort.toLowerCase());
}

// Ein Treffer des Wortmusters → ein oder mehrere Wörter, jedes mit seiner Stelle im Text (der Dotplot markiert damit).
export function amStrichTeilen(treffer, stelle = 0, sp = 'de') {
  if (strichHaelt(treffer, sp)) return [{ w: treffer, stelle }];
  const aus = []; let p = 0;
  for (const t of treffer.split('-')) { if (t) aus.push({ w: t, stelle: stelle + p }); p += t.length + 1; }
  return aus;
}
