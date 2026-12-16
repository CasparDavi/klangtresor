// Lautschrift eines einzelnen Wortes für den Kopf der Werkbank (Jörg, 16.11.2026: „sollten wir wenigstens für das gesuchte
// wort die Lautschrift zeigen“). Je Sprache dieselbe Quelle, nach der auch gereimt wird:
//   de – die Lautdatenbank (daten/de/laut/laut.sqlite), wie die Reimsuche; NICHT ipa-dict, dort steht „ang“ als A-N-G
//   en – CMUdict (ARPAbet), Laut für Laut in IPA umgeschrieben; ˈ/ˌ vor dem längsten erlaubten Silbenanfang vor dem
//        betonten Vokal (Näherung: Grenzen nach Lautstruktur, nicht nach Wörterbuch)
//   ru – Betonungswörterbuch und Lautregeln der KlangFeder (ipaRu)
// Unbekannt → null; die Werkbank zeigt dann den gelesenen Reimteil.
import { eigeneDaten } from './pfade.mjs';
import { lexikonEn } from './englisch.mjs';
import { ipaRu } from './laute-ru.mjs';
import { tonRu } from './russisch.mjs';
import { ipaWort } from './reim-de.mjs';
// Naht für den KlangTresor (23.11.2026, siehe kern/klangketten.mjs): node:sqlite gibt es erst ab Node 22.5 und bis 23.3 nur mit
// --experimental-sqlite – der Tresor startet ohne Schalter und erlaubt Node 20, und laut.sqlite hat er nicht. Darum wird
// node:sqlite nur geladen, wenn es da ist; fehlen Modul oder Datenbank, gilt die Aussprache, nach der die Analyse reimt
// (ipaWort, kern/reim-de.mjs). In der KlangFeder sind beide immer da – dort ändert sich nichts.
const kannFehlen = async p => { try { return await import(p); } catch { return {}; } };
const { DatabaseSync = null } = await kannFehlen('node:sqlite');

let DB = null, ABFRAGE = null;
function lautDe(w) {
  try { if (!DB) { if (!DatabaseSync) throw 0; DB = new DatabaseSync(eigeneDaten('de/laut/laut.sqlite'), { readOnly: true }); ABFRAGE = DB.prepare('SELECT ipa FROM wort WHERE wort = ? ORDER BY f DESC LIMIT 1'); } }
  catch { try { return ipaWort(w); } catch { return null; } }   // ohne Lautdatenbank (KlangTresor): Aussprache der Analyse
  for (const v of [w, w.toLowerCase(), w[0].toUpperCase() + w.slice(1).toLowerCase()]) { const r = ABFRAGE.get(v); if (r && r.ipa) return r.ipa; }
  try { return ipaWort(w) || null; } catch { return null; }   // nicht in der Lautdatenbank: die Aussprache, mit der auch der Reim rechnet (z. B. die Kurzform „glühn“)
}
const ARPA = { AA: 'ɑ', AE: 'æ', AH: 'ʌ', AO: 'ɔ', AW: 'aʊ', AY: 'aɪ', EH: 'ɛ', ER: 'ɝ', EY: 'eɪ', IH: 'ɪ', IY: 'i', OW: 'oʊ', OY: 'ɔɪ',
  UH: 'ʊ', UW: 'u', B: 'b', CH: 'tʃ', D: 'd', DH: 'ð', F: 'f', G: 'ɡ', HH: 'h', JH: 'dʒ', K: 'k', L: 'l', M: 'm', N: 'n', NG: 'ŋ', P: 'p',
  R: 'ɹ', S: 's', SH: 'ʃ', T: 't', TH: 'θ', V: 'v', W: 'w', Y: 'j', Z: 'z', ZH: 'ʒ' };
// erlaubte Silbenanfänge im Englischen (einzelne Konsonanten immer)
const ANLAUT = new Set(['b','d','f','ɡ','h','dʒ','k','l','m','n','p','ɹ','s','ʃ','t','tʃ','θ','ð','v','w','j','z','ʒ',
  'pl','pɹ','bl','bɹ','tɹ','dɹ','kl','kɹ','ɡl','ɡɹ','fl','fɹ','θɹ','ʃɹ','sp','st','sk','sm','sn','sl','sw','spl','spɹ','stɹ','skɹ','skw',
  'tw','dw','kw','ɡw','pj','bj','kj','fj','mj','hj','vj','spj','skj']);
function lautEn(w) {
  const ph = lexikonEn().get(w.toLowerCase().replace(/’/g, "'")); if (!ph) return null;
  const t = String(ph).trim().split(/\s+/), aus = [];
  for (const p of t) {
    const m = p.match(/^([A-Z]+)([012])?$/); if (!m) continue;
    let laut = ARPA[m[1]] || m[1].toLowerCase();
    if (m[1] === 'AH' && m[2] === '0') laut = 'ə';
    if (m[1] === 'ER' && m[2] === '0') laut = 'ɚ';
    if (m[2] === '1' || m[2] === '2') {   // Betonungszeichen vor den unmittelbar vorangehenden Konsonanten
      // so viele Konsonanten davor mitnehmen, wie einen englischen Silbenanfang bilden dürfen (ex-ˈplain → ɪkˈspleɪn)
      const z = m[2] === '1' ? 'ˈ' : 'ˌ'; let k = aus.length;
      while (k > 0 && !/[ɑæʌɔaɛɝeɪiouʊəɚ]/.test(aus[k - 1]) && ANLAUT.has(aus.slice(k - 1).join(''))) k--;
      aus.splice(k, 0, z);
    }
    aus.push(laut);
  }
  return aus.join('');
}
// Rückweg für die Suche nach Lautschrift im Englischen (Jörg, 17.11.2026: „Lautschrift muss auch für Englisch und Russisch
// gehen“): IPA → ARPAbet, damit die englische Reimsuche (CMUdict) mit einer eingetippten Lautschrift rechnen kann – auch für
// Wörter, die es nicht gibt. Gelesen wird von links, jeweils das längste bekannte Zeichen (aɪ vor a, tʃ vor t).
// Mitgenommen werden die üblichen Schreibweisen britischer und amerikanischer Wörterbücher: Längenzeichen (iː, uː, ɑː, ɔː, ɜː),
// əʊ für oʊ, ɒ für ɑ, e für ɛ, r für ɹ, ɡ und g, Verbinder (t͡ʃ). Betonung: ˈ vor der Silbe → Hauptton (1), ˌ → Nebenton (2),
// sonst 0; steht keine Betonung da, trägt der erste Vokal den Hauptton (wie im Deutschen). Unbekannte Zeichen → null.
const IPA_ARPA = Object.entries({
  'aɪ': 'AY', 'aʊ': 'AW', 'eɪ': 'EY', 'oʊ': 'OW', 'əʊ': 'OW', 'ɔɪ': 'OY', 'tʃ': 'CH', 'dʒ': 'JH', 'ʧ': 'CH', 'ʤ': 'JH',
  'iː': 'IY', 'uː': 'UW', 'ɑː': 'AA', 'ɔː': 'AO', 'ɜː': 'ER', 'ɝː': 'ER', 'ɪə': 'IH R', 'eə': 'EH R', 'ɛə': 'EH R', 'ʊə': 'UH R',
  'ɑ': 'AA', 'æ': 'AE', 'ʌ': 'AH', 'ɔ': 'AO', 'ɒ': 'AA', 'ɛ': 'EH', 'e': 'EH', 'ɝ': 'ER', 'ɜ': 'ER', 'ɚ': 'ER0', 'ɪ': 'IH', 'i': 'IY',
  'ʊ': 'UH', 'u': 'UW', 'ə': 'AH0', 'ɐ': 'AH', 'a': 'AE', 'o': 'OW',
  'b': 'B', 'd': 'D', 'ð': 'DH', 'f': 'F', 'ɡ': 'G', 'g': 'G', 'h': 'HH', 'k': 'K', 'l': 'L', 'ɫ': 'L', 'm': 'M', 'n': 'N', 'ŋ': 'NG',
  'p': 'P', 'ɹ': 'R', 'r': 'R', 'ɾ': 'T', 's': 'S', 'ʃ': 'SH', 't': 'T', 'θ': 'TH', 'v': 'V', 'w': 'W', 'j': 'Y', 'z': 'Z', 'ʒ': 'ZH', 'ʔ': 'T',
}).sort((x, y) => y[0].length - x[0].length);
const VOK_ARPA = /^(AA|AE|AH|AO|AW|AY|EH|ER|EY|IH|IY|OW|OY|UH|UW)$/;
export function arpaAusIpa(ipa) {
  let s = String(ipa || '').normalize('NFC').trim().replace(/^\/|\/$/g, '').replace(/[̯̩͜͡.]/g, '').replace(/ː(?=ː)/g, '');
  if (!s) return null;
  const aus = []; let ton = null, hatTon = /[ˈˌ']/.test(s);
  while (s) {
    if (/^[ˈ']/.test(s)) { ton = '1'; s = s.slice(1); continue; }
    if (s[0] === 'ˌ') { ton = '2'; s = s.slice(1); continue; }
    if (/^[\s-]/.test(s)) { s = s.slice(1); continue; }
    const t = IPA_ARPA.find(([z]) => s.startsWith(z)); if (!t) return null;
    s = s.slice(t[0].length).replace(/^ː/, '');
    for (const p of t[1].split(' ')) {
      if (/0$/.test(p)) { aus.push(p); continue; }
      if (VOK_ARPA.test(p)) { const z = ton || (!hatTon && !aus.some(x => /\d$/.test(x)) ? '1' : '0'); aus.push(p + z); ton = null; }
      else aus.push(p);
    }
  }
  return aus.some(x => /\d$/.test(x)) ? aus.join(' ') : null;
}
// ARPAbet (ohne Betonungsziffern) → IPA, für den gelesenen Reimteil im Kopf der Werkbank
export const ipaAusArpa = ph => String(ph || '').split(' ').filter(Boolean).map(p => { const m = p.match(/^([A-Z]+)([012])?$/); if (!m) return '';
  return m[1] === 'AH' && m[2] === '0' ? 'ə' : m[1] === 'ER' && m[2] === '0' ? 'ɚ' : ARPA[m[1]] || ''; }).join('');
function lautRu(w) {
  try { const t = tonRu(w); if (!t) return null; const i = ipaRu(t.form, t.haupt); return Array.isArray(i) ? i.join('') : i || null; } catch { return null; }
}
export function lautschrift(wort, sprache = 'de') {
  const w = String(wort || '').trim(); if (!w) return null;
  return sprache === 'en' ? lautEn(w) : sprache === 'ru' ? lautRu(w) : lautDe(w);
}
