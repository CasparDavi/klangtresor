// Fluss einer Strophe (Henry, 16.11.2026, für Spoken Word und freien Rhythmus: „lange, fließende Zeilen gegen plötzliche kurze
// ‚Drop‘-Zeilen, syntaktische Parallelismen und bewusste Atem-Pausen … Hebungsdichte, Kadenz-Verlauf und Pausen als rhythmische
// Elemente sichtbar“). Je Zeile, über die schon gerechneten Werte (Silben n, Hebungen h, Kadenz k, Pausen aus kern/klangketten.mjs):
//   drop      deutlich kürzer als die Zeilen ihres Abschnitts: höchstens 60 % des Medians und mindestens 3 Silben weniger
//             – oder, in einer regelmäßigen Strophe (alle übrigen Zeilen gleich viele Hebungen), eine Hebung weniger und mindestens
//             3 Silben weniger: die verkürzte Schlusszeile („und hört im Herzen auf zu sein.“, Rilke; Jörg 17.11.2026: kein Haken im Bild)
//   dichte    Hebungen je Silbe (0,5 = jede zweite Silbe betont; hoch = gedrängt, niedrig = fließend)
//   pausen    Silbe, nach der eine Pause steht (… – —)
//   enjambement  der Satz läuft über das Zeilenende in die nächste Zeile (Zeilensprung; Jörg, 17.11.2026): die Zeile endet ohne
//             Satzzeichen, und entweder beginnt die nächste klein oder diese endet auf einem kleinen Wort (und, der, in, the, и, в),
//             das allein nicht schließen kann. Deutsch ist dank Großschreibung verlässlich, Englisch und Russisch nur ein Hinweis
// Gleiche Zeilenanfänge (Anapher, Anfangsreim) sind Klang, nicht Rhythmus: sie stehen als Klangkette 'einstieg' im Text
// (kern/analyse.mjs, zeileneinstieg; Jörg, 17.11.2026). Gleiche Zeilenenden zeigt der Endreim (rührend).
export function fluss(zeilen, abschnittVon, roh = []) {
  const jeAb = {};
  zeilen.forEach((z, i) => { if (z.typ === 'zeile' && z.n) (jeAb[abschnittVon[i]] = jeAb[abschnittVon[i]] || []).push(i); });
  for (const idx of Object.values(jeAb)) {
    const ns = idx.map(i => zeilen[i].n).sort((a, b) => a - b), median = ns[Math.floor(ns.length / 2)];
    const kurz = i => {
      const z = zeilen[i];
      if (idx.length < 3 || z.n > median - 3) return false;
      if (z.n <= 0.6 * median) return true;
      const andere = idx.filter(j => j !== i).map(j => zeilen[j].h);
      return andere.every(h => h === andere[0]) && z.h < andere[0];
    };
    for (const i of idx) {
      const z = zeilen[i];
      const pausen = (z.pausen || []).map(p => { let k = -1; z.silben.forEach((s, j) => { if (s.bis <= p) k = j; }); return k; }).filter(k => k >= 0 && k < z.silben.length - 1);
      const ende = String(roh[i] || '').replace(/\[[^\]]*\]/g, '').replace(/#.*$/, '').trimEnd(), naechste = zeilen[i + 1], nr = String(roh[i + 1] || '').trimStart();
      const letztes = (z._woerter || [])[(z._woerter || []).length - 1];
      const enj = naechste && naechste.typ === 'zeile' && abschnittVon[i + 1] === abschnittVon[i] && /[\p{L}\p{N}]$/u.test(ende)
        && (/^\p{Ll}/u.test(nr) || (letztes && !letztes.inhalt));
      z.fluss = { ...(enj ? { enjambement: true } : {}), dichte: Math.round(100 * z.h / z.n) / 100, ...(kurz(i) ? { drop: true } : {}), ...(pausen.length ? { pausen } : {}) };
    }
  }
}
