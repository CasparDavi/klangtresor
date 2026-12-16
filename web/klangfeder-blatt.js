// KlangFeder-Blatt: die Leseansicht des Arbeitsblatts als eigenes Paket (Jörg, 11.11.2026: „B, Paket“ – der KlangTresor
// soll dieselbe Ansicht zeigen wie die KlangFeder). Eine Datei, ohne Abhängigkeiten, ohne Bearbeiten.
// Die KlangFeder setzt ihr Blatt aus denselben Bausteinen zusammen; so bleiben beide Ansichten gleich.
//
// Eingabe ist das Ergebnis der Textanalyse des Kerns (kern/analyse.mjs → anzeige(text), je Zeile ein Eintrag).
// Gebrauch (klassisches Skript, legt window.KlangfederBlatt an):
//   KlangfederBlatt.zeichnen(element, text, zeilen, { sprache: 'de' | 'en' })
// Die Leseansicht zeigt kein Hebungsdiagramm (Jörg, 11.11.2026: „lass das hebungsdiagramm raus, das hell dunkel im text
// ist anzeige genug“); mit { diagramm: true } kommt es zurück. Das Blatt braucht so etwa 600 px Breite.
// Mindestbreite der Textspalte wie in der KlangFeder (420 px); bei wenig Platz: .kf-blatt{--kfb-textbreite:…}
// Optionen (alle frei): t(schlüssel, werte) eigene Übersetzung; formText/formName übersetzen Formtexte des Kerns
// (sonst deutsch wie geliefert); kadA(k) zeigt m/w; wdhText(z) Titel der Marke ↺.
(function (global) {
  'use strict';
  const VERSION = '2026-12-16.1';   // gehört zum Kern gleichen Stands
  const FARBEN = ['#3fc1a5', '#9d8cff', '#e8c27a', '#e0619a', '#7fb2ff', '#c5e05a', '#ff9e9e', '#ff7a1a'];   // Orange zuletzt: es ist die Farbe der Auswahl, A sah aus wie markiert (Jörg, 16.12.2026)
  const reimFarbe = b => FARBEN[(b.charCodeAt(0) - 65) % FARBEN.length];
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // Abschnitte: Art aus der Überschrift; Farben des Suno-Editors (Caspar_D, 18.08.2026)
  const BAUTEIL = /^(verse?\b|strophe|chorus|refrain|pre[\s-]?(?:chorus|refrain)|post[\s-]?(?:chorus|refrain)|bridge|intro|outro|interlude|break|drop|hook|final|instrumental|solo|epilog|prolog|prelude|coda|куплет|строфа|припев|предприпев|постприпев|рефрен|бридж|вступление|интро|проигрыш|инструментал|концовка|аутро|кода|финал|соло|хук|пролог|эпилог)/i;
  const ABS_FARBE = { strophe: '#e31c79', refrain: '#f97b14', bruecke: '#d8d81c', rand: '#16be5c' };
  // Art nach dem Namen vorn, nicht nach der Anweisung dahinter („[Verse 1 – slow build into the chorus]“ ist eine Strophe)
  const abschnittArt = name => { const n = String(name).toLowerCase().split(/\s[–—-]\s|[,:;(]/)[0];
    // russische Namen mit: предприпев vor припев prüfen, sonst gilt der Vorspann als Refrain
    return /pre[\s-]?chorus|pre[\s-]?refrain|пред\s?-?припев/.test(n) ? 'rand' : /chorus|refrain|hook|припев|рефрен|хук/.test(n) ? 'refrain'
      : /\bverse?\b|strophe|куплет|строфа/.test(n) ? 'strophe' : /bridge|break|бридж|проигрыш/.test(n) ? 'bruecke' : 'rand'; };
  function abschnittsKarte(zeilen) {
    let akt = null, nr = 0;
    return zeilen.map((roh, i) => {
      const m = roh.trim().match(/^\[([^\]]*)\]$/);
      if (m && BAUTEIL.test(m[1].trim())) { akt = { art: abschnittArt(m[1]), name: m[1].trim(), nr: ++nr, kopf: i }; return { ...akt, istKopf: true }; }
      return akt ? { ...akt, istKopf: false } : null;
    });
  }

  // eigene Sätze (gleich lautend wie in der KlangFeder); „a|b“ = Einzahl|Mehrzahl
  const SAETZE = {
    de: { 'hk.h': '{n} betonte Silbe (Hebung)|{n} betonte Silben (Hebungen)', 'hk.m': 'endet betont (männlich)', 'hk.w': 'endet unbetont (weiblich)', 'hk.zeichen': 'H',
      'rl.reim': 'Zeilen mit gleichem Buchstaben reimen', 'rl.asso': 'Assonanz: nur die Vokale klingen gleich',
      'rl.plan': 'geplanter Reim {b} – die Zeile ist noch Platzhalter', silben: 'Silben', reim: 'Reim',
      'rl.vermutet': 'Reim vermutet: die Laute stammen aus Muret-Sanders (um 1900) und sind nicht am Original nachgelesen',
      'wdh.einfach': 'derselbe Reimklang steht auch in Zeile {n}' },
    en: { 'hk.h': '{n} beat (stressed syllable)|{n} beats (stressed syllables)', 'hk.m': 'stressed ending', 'hk.w': 'unstressed ending', 'hk.zeichen': 'B',
      'rl.reim': 'Lines with the same letter rhyme', 'rl.asso': 'Assonance: only the vowels sound the same',
      'rl.plan': 'planned rhyme {b} – the line is still a placeholder', silben: 'Syllables', reim: 'Rhyme',
      'rl.vermutet': 'Rhyme assumed: the sounds come from Muret-Sanders (around 1900) and were not checked against the original',
      'wdh.einfach': 'the same rhyme sound also appears in line {n}' },
  };
  const eigenT = sprache => (k, v) => {
    let s = (SAETZE[sprache] || SAETZE.de)[k] ?? SAETZE.de[k] ?? k;
    if (v && v.n != null && s.includes('|')) { const [eins, viele] = s.split('|'); s = +v.n === 1 ? eins : viele; }
    return v ? s.replace(/\{(\w+)\}/g, (_, x) => (v[x] != null ? String(v[x]) : '')) : s;
  };
  const optionen = (o = {}) => {
    const sprache = o.sprache === 'en' ? 'en' : 'de';
    return { sprache, t: o.t || eigenT(sprache), formText: o.formText || (x => x || ''), formName: o.formName || (x => x || ''),
      kadA: o.kadA || (k => (k && sprache === 'en' ? String(k).replace(/m/g, 's').replace(/w/g, 'u') : k || '')), wdhText: o.wdhText || null };   // Kadenz englisch s/u (stressed/unstressed ending)
  };

  // ---------- Bausteine ----------
  // Textzeile: Betonung als Helligkeit (Hebung hell, Nebenton mittel, Senkung gedämpft, Hebungsprall rot), Reimfarbe,
  // unrein gestrichelt, Assonanz gepunktet, Binnenreim durchgezogen; [Regie] grau, # Notiz kursiv
  // ketten: Arten der Klangketten, die gezeigt werden (Set aus 'stamm' | 'allit' | 'asso'; kern/klangketten.mjs) – über dem
  // Wort, damit sie sich von den Reimen (unterstrichen) unterscheiden und die Zeilenhöhe bleibt: Stammreim ein Strich mit
  // Häkchen, Assonanz eine Welle über dem Vokal, Alliteration ein farbiger Punkt vor dem Wort (Jörg, 17.11.2026: „Alliterationen
  // sind ja immer der erste Buchstabe, da haben wir Platz nach links“); data-kg verbindet die Glieder einer Kette
  const ketteFarbe = g => FARBEN[(FARBEN.length - 1 - (g % FARBEN.length))];
  // Zeileneinstieg ordnen (Jörg, 16.12.2026). Darunter stecken zwei Dinge: gleiche Wörter (Anapher) – eine Wiederholung, sie bekommt das Wiederholungszeichen der Notenschrift – und gereimte
  // Anfänge (Klingende / singende) – ein Reim, er bekommt Strich und Balkenfuß wie jeder Reim im Innern der Zeile. Setzt an jedem Einstieg k.reim und k.farbe. Die Farbe trägt in ihren
  // Abschnitten kein anderer Reim und keine andere Gruppe, nie Orange (= ausgewählt); reichen die Farben nicht, hellgrau. Ein Anfangsreim, der schon als Binnenreim erkannt ist, behält dessen Farbe.
  // zeilen = Ergebnis der Analyse, nr(i) = Abschnitt der Zeile, roh = Textzeilen
  function einstiegOrdnen(zeilen, nr, roh) {
    const gruppen = new Map(), belegt = new Map(), zu = (n, f) => { if (!belegt.has(n)) belegt.set(n, new Set()); belegt.get(n).add(f); }, worte = (i, k) => roh[i].slice(k.von, k.bis).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    (zeilen || []).forEach((z, i) => { if (!z || z.typ !== 'zeile') return; const n = nr(i); if (z.reim) zu(n, reimFarbe(z.reim)); for (const b of z.binnen || []) zu(n, reimFarbe(b.r));
      for (const k of z.ketten || []) if (k.art === 'einstieg') { if (!gruppen.has(k.g)) gruppen.set(k.g, []); gruppen.get(k.g).push({ k, n, w: worte(i, k), r: ((z.binnen || []).find(b => b.von < k.bis && b.bis > k.von) || {}).r || null }); } });
    for (const l of gruppen.values()) { const reim = l[0].k.gleich != null ? !l[0].k.gleich : new Set(l.map(x => x.w)).size > 1, r = l[0].r, orte = new Set(l.map(x => x.n));
      let f = reim && r && l.every(x => x.r === r) ? reimFarbe(r) : null; if (!f) { f = FARBEN.slice(0, -1).reverse().find(c => ![...orte].some(n => belegt.has(n) && belegt.get(n).has(c))) || 'var(--kfb-mittel,#c4c4c9)'; for (const n of orte) zu(n, f); }
      for (const { k } of l) { k.reim = reim; k.farbe = f; } }
  }
  function zeileHtml(roh, z, ketten = null) {
    if (!z || z.typ === 'leer') return esc(roh) || ' ';
    if (z.typ === 'abschnitt') return `<span class="abs">${esc(roh)}</span>`;
    if (z.typ === 'fremd') return `<span class="fremd">${esc(roh)}</span>`;   // z. B. russisch: nicht analysiert
    if (z.typ === 'kommentar') return `<span class="kommentar">${esc(roh)}</span>`;   // # Notiz: nie gesungen, nie an Suno
    if (!z.silben) return esc(roh) || ' ';
    const teile = [];
    let pos = 0;
    z.silben.forEach((s, i) => {
      if (s.von > pos) teile.push([pos, s.von, null]);
      teile.push([s.von, s.bis, s, i]);
      pos = s.bis;
    });
    if (pos < roh.length) teile.push([pos, roh.length, null]);
    // Ein gereimter Anfang gehört zur Pille Binnenreim, gleiche Wörter zur Pille Wiederholung (Jörg, 16.12.2026); beide kommen als Kette 'einstieg' aus dem Kern
    const kt = (z.ketten || []).filter(k => (k.art === 'einstieg' && k.reim ? !(ketten && ketten.has('ohne-binnen')) : !!ketten && ketten.has(k.art)));
    // Schlagreim-Bogen unter den Binnenreimstrichen (nur wenn Binnenreime gezeigt werden)
    const schlag = ketten && ketten.has('ohne-binnen') ? [] : (z.schlag || []);
    const vh = z.verhoerer || [];   // Verhörer an der Wortgrenze: Winkel oben und unten (kern/verhoerer-de.mjs)
    if (kt.length || schlag.length || vh.length) {   // Silben an den Grenzen der Kettenstellen teilen (Anlaut, Vokal liegen mitten in der Silbe)
      // Alliterationspunkt vor Satzzeichen, die am Wort kleben („dann, (wie): sonst läge er auf dem Anführungszeichen
      for (const k of kt) if (k.art === 'allit') { let p = k.wort; while (p > 0 && /[^\s\p{L}\p{N}]/u.test(roh[p - 1])) p--; k.punkt = p; }
      // Wiederholungszeichen ebenso: vor ein öffnendes Zeichen am ersten Wort, hinter ein Satzzeichen am letzten („Nicht so,“)
      for (const k of kt) if (k.art === 'einstieg') { let p = k.von, q = k.bis; while (p > 0 && /[^\s\p{L}\p{N}]/u.test(roh[p - 1])) p--; while (q < roh.length && /[^\s\p{L}\p{N}([„]/u.test(roh[q])) q++; k.anf = p; k.ende = q; }
      const grenzen = new Set([...kt.flatMap(k => [k.von, k.bis, ...(k.art === 'allit' ? [k.punkt] : k.art === 'einstieg' ? [k.anf, k.ende] : [])]), ...schlag.flatMap(x => [x.von, x.bis]), ...vh.flatMap(x => [x.oVon, x.oBis, x.uVon, x.uBis])]);
      for (let j = teile.length - 1; j >= 0; j--) {
        const [a, b, s, i] = teile[j], innen = [...grenzen].filter(x => x > a && x < b).sort((x, y) => x - y);
        if (innen.length) teile.splice(j, 1, ...[a, ...innen].map((x, n) => [x, [...innen, b][n], s, i]));
      }
    }
    return teile.map(([a, b, s, i]) => {
      let h = esc(roh.slice(a, b));
      // Alliterationspunkt am Anfang dieses Stücks (auch vor einem Satzzeichen, das am Wort klebt)
      const wdhEnde = k => `<span class="kt kt-wdh zu" data-kg="${k.g}" style="--kc:${k.farbe || ketteFarbe(k.g)}"></span>`;
      const punkte = kt.some(k => k.art === 'allit' && a === (k.punkt ?? k.wort)), wdhAnf = kt.filter(k => k.art === 'einstieg' && !k.reim && a === k.anf).map(k => `<span class="kt kt-wdh${punkte ? ' weit' : ''}" data-kg="${k.g}" style="--kc:${k.farbe || ketteFarbe(k.g)}"></span>`).join('');
      const nachEnde = s ? null : kt.find(k => k.art === 'einstieg' && !k.reim && k.ende > k.bis && a >= k.bis && b === k.ende);
      const punkt = wdhAnf + kt.filter(k => k.art === 'allit' && a === (k.punkt ?? k.wort)).map(k => `<span class="kt kt-punkt${k.leise ? ' kt-leise' : ''}" data-kg="${k.g}" style="--kc:${ketteFarbe(k.g)}"></span>`).join('');
      // Bogen: jedes Stück zwischen den beiden Reimwörtern trägt ein Stück davon, die Enden biegen nach oben (sa / se)
      const sb = schlag.find(x => a >= x.von && b <= x.bis);
      const bogen0 = x => sb ? `<span class="sb${a === sb.von ? ' sa' : ''}${b === sb.bis ? ' se' : ''}" style="--kc:${reimFarbe(sb.r)}">${x}</span>` : x;
      // Verhörer: Winkel oben über dem ersten Wort der einen Hörweise (Knick nach unten an ihrem Ende), unten unter dem zweiten
      // Wort der anderen (Knick nach oben an seinem Anfang); beide Knicke reichen bis zur halben x-Höhe (Jörg, 19.11.2026)
      const vo = vh.find(x => a >= x.oVon && b <= x.oBis), vu = vh.find(x => a >= x.uVon && b <= x.uBis);
      const bogen = x => { let y = bogen0(x);
        if (vu) y = `<span class="vh-u${a === vu.uVon ? ' va' : ''}">${y}</span>`;
        if (vo) y = `<span class="vh-o${b === vo.oBis ? ' ve' : ''}">${y}</span>`;
        return y; };
      if (!s) { const t = bogen(h.replace(/\[[^\]]*\]/g, m => `<span class="regie">${m}</span>`).replace(/#.*$/, m => `<span class="kommentar">${m}</span>`)); return punkt + (nachEnde ? `<span class="kt-nach">${t}${wdhEnde(nachEnde)}</span>` : t); }
      const prall = s.m === 'S' && i > 0 && z.silben[i - 1].m === 'S';
      const k = prall ? 'prall' : s.m !== 'S' ? 'h0' : s.st === 1 ? 'h1' : 'h2';
      const rb = s.platz && /^[A-W]$/.test(roh.slice(a, b)) ? reimFarbe(roh.slice(a, b)) : null;   // Reimbuchstabe im Platzhalter
      h = `<span class="s ${k}" data-sj="${i}"${rb ? ` style="color:${rb}"` : ''}>${h}</span>`;   // data-sj: Silbe der Zeile (Mitlaufen beim Hören)
      // Enden einer Markierung (ka = Anfang, ke = Ende) bekommen ein Häkchen zum Wort (Jörg, 17.11.2026)
      const enden = (von, bis) => (a === von ? ' ka' : '') + (b === bis ? ' ke' : '');
      if (z.reim && a >= z.reimVon && b <= z.reimBis)
        h = `<span class="r${z.reimArt === 'unrein' ? ' unrein' + enden(z.reimVon, z.reimBis) : z.reimGramm ? ' gramm' : ''}" style="color:${reimFarbe(z.reim)}">${h}</span>`;
      if (z.assonanz && a >= z.reimVon && b <= z.reimBis) h = `<span class="asso">${h}</span>`;
      // Ein Binnenreim bleibt auch im Zeileneinstieg unterstrichen (Klingende / singende). Bis 16.12.2026 entfiel der Strich dort; Jörg: „sowas darf gar nicht passiern, dass sich zwei
      // codierungen überlappen und nur eine zu sehen ist“
      const bin = ketten && ketten.has('ohne-binnen') ? null : (z.binnen || []).find(x => a >= x.von && b <= x.bis);
      if (bin) h = `<span class="binnen${enden(bin.von, bin.bis)}" style="--kc:${reimFarbe(bin.r)}">${h}</span>`;
      let vor = punkt;
      for (const k of kt) {
        const farbe = ketteFarbe(k.g);
        // Alliteration: farbiger Punkt vor dem Wort statt Strich; liegt der Stab nicht vorn (beLICHtung), trägt sein Buchstabe die Farbe
        if (k.art === 'allit') {
          if (a >= k.von && b <= k.bis && k.von > k.wort && !k.leise) h = `<span class="kt kt-stab" data-kg="${k.g}" style="color:${farbe}">${h}</span>`;
          continue;
        }
        // Mehrsilbiger Reim (Multi): die Silben hinterlegt wie mit dem Textmarker, so wie Rap-Analysen sie zeigen
        if (k.art === 'multi') { if (a >= k.von && b <= k.bis) h = `<span class="kt kt-multi${a === k.von ? ' ka' : ''}${b === k.bis ? ' ke' : ''}" data-kg="${k.g}" style="--kc:${farbe}">${h}</span>`; continue; }
        // Zeileneinstieg: der Text wird nie gefärbt – gefärbter Text heißt Reim (Jörg, 16.12.2026: „wir sollten text nicht färben, wenn färben zwei mal was anderes bedeutet“). Gleiche Wörter stehen
        // zwischen Wiederholungszeichen |: … :| (wdhAnf, wdhEnde); ein gereimter Anfang ist unterstrichen wie ein Binnenreim, es sei denn, dessen Strich steht schon da
        if (k.art === 'einstieg') { if (a >= k.von && b <= k.bis) { const strich = k.reim && !bin; h = `<span class="kt kt-einstieg${strich ? ' kt-anreim' + enden(k.von, k.bis) : ''}" data-kg="${k.g}" style="--kc:${k.farbe || farbe}">${h}${!k.reim && b === k.bis && k.ende === b ? wdhEnde(k) : ''}</span>`; } continue; }
        // Vokal mit Punkten (ä ö ü i j ё): die Welle steht über den Punkten statt dazwischen (kt-hoch)
        const hoch = k.art === 'asso' && /[äöüiïjëёÄÖÜ]/.test(roh.slice(a, b)) ? ' kt-hoch' : '';
        if (a >= k.von && b <= k.bis) h = `<span class="kt kt-${k.art}${k.art === 'stamm' ? enden(k.von, k.bis) : hoch}" data-kg="${k.g}" style="--kc:${farbe}">${h}</span>`;
      }
      return vor + bogen(h);
    }).join('');
  }
  // Hebungsdiagramm: hoch Hebung, niedrig Senkung, rot Hebungsprall.
  // o.fluss (Jörg, 17.11.2026: „der Flow soll standardmäßig zu sehen sein im Hebungsdiagramm“; kern/fluss.mjs): Lücke = Pause,
  // Haken am Ende = Drop-Zeile (deutlich kürzer als die Nachbarn), 
  function flussTeile(z, o) {
    const f = (o && o.fluss && z.fluss) || null; if (!f) return null;
    return { pausen: new Set(f.pausen || []), f,
      hinten: (f.drop ? '<b class="fldrop"></b>' : '') + (f.enjambement ? '<b class="flenj"></b>' : '') };
  }
  // Tooltips mit Zeichen (Jörg, 17.11.2026: „da müssen graphische Symbole rein, reiner Text reicht da nicht“; „auch die zweite
  // Spalte … gleich strukturiert“): oben die Werte der Zeile, darunter was in ihr vorkommt, dann je Zeichen das Zeichen selbst
  // und seine Bedeutung. Der Gastgeber zeigt sie in einem eigenen Feld (o.tipps; web/index.html tippZeigen); sonst bleibt ein
  // schlichter Titel.
  // sym: Folge von Zeichen – S Hebung, W Senkung, P Hebungsprall, | Pause, D Drop, E Zeilensprung, o fehlt (Soll), a anders (Soll)
  function symBalken(f) {
    const farbe = c => c === 'R' ? reimFuss('var(--kfb-hebung,var(--hebung))', reimFarbe('A')) : c === 'P' ? 'var(--kfb-prall,var(--prall))' : c === 'a' ? 'var(--akzent)' : c === 'S' ? 'var(--kfb-hebung,var(--hebung))' : 'var(--kfb-senkung,var(--senkung))';
    return `<span class="mu tk-mu">${[...f].map(c => c === '|' ? '<b class="flpause"></b>' : c === 'D' ? '<b class="fldrop"></b>' : c === 'E' ? '<b class="flenj"></b>'
      : `<i${c === 'o' ? ' class="soll"' : c === 'a' ? ' class="anders"' : ''} style="height:${'SPRoa'.includes(c) ? 12 : 3}px;background:${farbe(c)}"></i>`).join('')}</span>`;
  }
  const tippHtml = (kopf, hier, zeilen) => `<div class="tk-kopf">${kopf.map(x => (x && x.html != null ? x.html : esc(x))).join('<br>')}</div>`
    + (hier.length ? `<div class="tk-hier">${hier.map(esc).join('<br>')}</div>` : '')
    + `<div class="tk-leg">${zeilen.map(([sym, txt]) => `<span class="tk-sym">${sym}</span><span>${esc(txt)}</span>`).join('')}</div>`;
  // Hebungsdiagramm; soll = Vorgabe aus dem Aufbau (Muster gezeigt), dann auch Umriss und Farbe erklärt
  // z = null: Spaltenkopf – statt der Werte einer Zeile steht x.kopf oben, die Zeichen nach o.fluss
  function tippBalken(z, o, soll = null, kopfText = '') {
    const t = (o && o.t) || eigenT('de');
    const leg = (fluss, mitSoll) => [[symBalken('S'), t('tk.hebung')], [symBalken('W'), t('tk.senkung')], [symBalken('SP'), t('tk.prall')], ...(o && o.reimfuss ? [[symBalken('WR'), t('tk.reimfuss')]] : []),
      ...(mitSoll ? [[symBalken('SoW'), t('tk.soll.fehlt')], [symBalken('WaW'), t('tk.soll.anders')]] : []),
      ...(fluss ? [[symBalken('SW|SW'), t('tk.pause')], [symBalken('SWSD'), t('tk.drop')], [symBalken('SWSE'), t('tk.enj')], [symBalken('SWSW'), t('tk.dichte')]] : [])];
    if (!z) return tippHtml(String(kopfText).split('\n'), [], leg(o && o.fluss, false));
    const fl = flussTeile(z, o), sil = z.silben || [], hier = [];
    if (sil.some((s, j) => s.m === 'S' && j > 0 && sil[j - 1].m === 'S')) hier.push(t('mu.hier.prall'));
    if (fl && fl.pausen.size) hier.push(t('mu.hier.pause', { n: fl.pausen.size }));
    if (fl && fl.f.drop) hier.push(t('mu.hier.drop'));
    if (fl && fl.f.enjambement) hier.push(t('mu.hier.enj'));
    const kopf = [fl ? t('fl.zeile', { n: z.n, h: z.h, d: String(fl.f.dichte ?? '').replace('.', ',') }) : t('mu.zeile', { n: z.n, h: z.h })];
    if (soll) kopf.push(soll);
    return tippHtml(kopf, hier.length ? [t('mu.hier', { was: hier.join(' · ') })] : [], leg(!!fl, !!soll));
  }
  // zweite Spalte: Reimbuchstabe, ↺, Hebungen, Kadenz; x = { plan, kSoll, sollText, wdh }
  function tippWerte(z, o, x = {}) {
    const op = optionen(o), t = op.t, kopf = [], hier = [];
    const hz0 = t('hk.zeichen'), hz = !hz0 || /hk\.zeichen$/.test(hz0) ? 'H' : hz0;
    if (!z) kopf.push(...String(x.kopf || '').split('\n'));   // Spaltenkopf: nur Erklärung und Zeichen
    else {
    if (z.reim) kopf.push(t('tk.reim', { b: reimZeichen(z.reim, t), art: t('stufe.' + (z.reimArt || 'rein')) }) + (z.reimGramm ? ' · ' + t('tk.gramm.' + z.reimGramm) : ''));
    else if (z.assonanz) kopf.push(t('rl.asso'));
    else if (x.plan) kopf.push(t('rl.plan', { b: reimZeichen(x.plan, t) }));
    else kopf.push(t('tk.ohnereim'));
    // Verhörer: beide Schreibweisen untereinander (Jörg, 19.11.2026); die Überschrift nur einmal je Zeile
    // Verhörer: beide Hörvarianten nebeneinander, gelb und fett (Jörg, 19.11.2026); die Überschrift nur in der ersten Zeile
    (z.verhoerer || []).forEach((v, n) => { const b = x => `<b class="tk-vh">${esc(x)}</b>`;
      const s = esc(t('tk.verhoerer', { a: '\u0001', b: '\u0002' })).replace('\u0001', b(v.steht)).replace('\u0002', b(v.hoert));
      kopf.push({ html: n ? s.slice(s.indexOf('<b')) : s }); });
    kopf.push(t('hk.h', { n: z.h }) + versTitel(z.vers, o));
    if (z.k) kopf.push(t(z.k === 'm' ? 'hk.m' : z.k === 'd' ? 'hk.d' : 'hk.w'));
    if (z.reimVermutet) hier.push(t('rl.vermutet'));
    if (x.kSoll && x.kSoll !== z.k) hier.push(t('tk.kadenz.ab') + (x.sollText || ''));
    if (x.wdh) hier.push(...String(x.wdh).split('\n'));
    }
    const b = (zeichen, stil = '') => `<b class="tk-z" style="${stil}">${esc(zeichen)}</b>`;
    return tippHtml(kopf, hier, [
      [b(reimZeichen('A', t), `color:${reimFarbe('A')}`) + b(reimZeichen('A', t), `color:${reimFarbe('A')}`), t('tk.l.reim')],
      [b('a', 'color:var(--kfb-schwach,var(--schwach))'), t('tk.l.asso')],
      [b(reimZeichen('B', t), 'color:var(--kfb-schwach,var(--schwach))'), t('tk.l.vermutet')],
      [b(reimZeichen('C', t), `color:${reimFarbe('C')};font-style:italic`), t('tk.l.plan')],
      [b('↺', 'color:var(--kfb-mittel,var(--mittel))'), t('tk.l.wdh')],
      [b('4' + hz), t('tk.l.hebungen')],
      [b(op.kadA('m')), t('hk.m')], [b(op.kadA('w')), t('hk.w')], [b(op.kadA('d')), t('hk.d')],
      [b(op.kadA('w'), 'color:var(--kfb-prall,var(--prall))'), t('tk.l.kadenz.ab')]]);
  }
  // Reimfarbe im Hebungsdiagramm (Jörg, 16.12.2026: „im unteren drittel der Säule farblich hervorheben, die Prall-Codierung und alles andere bleibt“): Buchstabe je Silbe, nur Hebungen, Endreim
  // und – wo er gezeigt wird – Binnenreim; vermutete Reime bleiben ohne Farbe. Nur auf Wunsch des Gastgebers (o.reimfuss)
  function reimJeSilbe(z, ohneBinnen = false) {
    const im = (s, a, b) => s.von < b && s.bis > a; return (z.silben || []).map(s => s.m !== 'S' ? null : z.reim && !z.reimVermutet && im(s, z.reimVon, z.reimBis) ? z.reim : ohneBinnen ? null : ((z.binnen || []).find(b => im(s, b.von, b.bis)) || {}).r || null);
  }
  // Farbe dazu: die des Endreims oder des Strichs unter dem Binnenreim; dazu gehört der gereimte Anfang. Gleiche Wörter sind kein Reim und färben nichts
  const reimfarbeJeSilbe = (z, ketten = null) => { const an = ketten && ketten.has('ohne-binnen') ? [] : (z.ketten || []).filter(k => k.art === 'einstieg' && k.reim);
    return reimJeSilbe(z, !!(ketten && ketten.has('ohne-binnen'))).map((r, j) => { if (r) return reimFarbe(r); const s = z.silben[j], k = s.m === 'S' && an.find(k => s.von < k.bis && s.bis > k.von); return k ? k.farbe || ketteFarbe(k.g) : null; }); };
  const reimFuss = (grund, farbe) => (farbe ? `linear-gradient(to top,${farbe} 4px,${grund} 4px)` : grund);
  function balkenHtml(z, o = null) {
    const fl = flussTeile(z, o), reime = o && o.reimfuss ? reimfarbeJeSilbe(z, o.ketten) : [];
    const titel = o && o.tipps ? '' : ` title="${esc(fl ? (o.t || eigenT('de'))('fl.zeile', { n: z.n, h: z.h, d: String(fl.f.dichte ?? '').replace('.', ',') }) : '')}"`;
    return `<span class="mu${fl ? ' fl' : ''}"${titel}>${(z.silben || []).map((s, j) => {
      const prall = s.m === 'S' && j > 0 && z.silben[j - 1].m === 'S';
      return `<i style="height:${s.m === 'S' ? 12 : 3}px;background:${reimFuss(prall ? 'var(--kfb-prall)' : s.m === 'S' ? 'var(--kfb-hebung)' : 'var(--kfb-senkung)', reime[j])}"></i>${fl && fl.pausen.has(j) ? '<b class="flpause"></b>' : ''}`;
    }).join('')}${fl ? fl.hinten : ''}</span>`;
  }
  // Reimbuchstabe in der Schrift der Oberfläche (Jörg, 14.11.2026: „wir hatten entschieden, dass auch die
  // reimbuchstaben kyrillisch sind“) – wie das Zeichen hinter den Hebungen. Gerechnet wird weiter mit A, B, C …;
  // umgeschrieben wird erst beim Zeigen. Fehlt der Schlüssel beim Gastgeber, bleibt der lateinische Buchstabe.
  function reimZeichen(b, t) {
    if (!b || b.length !== 1) return b || '';
    const i = b.charCodeAt(0) - 65; if (i < 0 || i > 25) return b;
    const abc0 = t('rl.abc'), abc = !abc0 || /rl\.abc$/.test(abc0) ? '' : abc0;
    return abc[i] || b;
  }
  // Reimbuchstabe; plan = geplanter Buchstabe einer Platzhalterzeile (kursiv)
  function reimHtml(z, o, plan = null) {
    const { t } = optionen(o);
    if (plan) return `<span class="rl plan" style="color:${reimFarbe(plan)}"${o && o.tipps ? '' : ` title="${esc(t('rl.plan', { b: reimZeichen(plan, t) }))}"`}>${reimZeichen(plan, t)}</span>`;
    // grau = unsicher (Hausregel): vermuteter Reim aus nicht nachgelesenen Muret-Lauten (kern/englisch.mjs lautVermutetEn)
    const titel = (z.assonanz ? t('rl.asso') : z.reim ? t('rl.reim') : '') + (z.reimVermutet ? ' · ' + t('rl.vermutet') : '');
    return `<span class="rl${z.reimVermutet ? ' vermutet' : ''}" style="color:${z.reim && !z.reimVermutet ? reimFarbe(z.reim) : 'var(--kfb-schwach)'}"${o && o.tipps ? '' : ` title="${esc(titel)}"`}>${reimZeichen(z.reim || z.assonanz || '', t)}</span>`;
  }
  // Versmaß einer Zeile für den Titel von „4H“
  const versTitel = (v, o) => { const { formText, formName } = optionen(o); return v && v.takt ? ` · ${formText(v.takt)}${v.name ? ' – ' + formName(v.name) : ''}` : ''; };
  // „4H“ und m/w; soll = Kadenzvorgabe ('m'/'w'), weicht die Zeile ab, steht m/w rot; sollText = Zusatz im Titel
  function hebungHtml(z, o, soll = '', sollText = '') {
    const op = optionen(o), t = op.t, ab = soll && soll !== z.k;
    // Zeichen hinter der Zahl aus der Sprache (Jörg, 13.11.2026: „die hebungen müssen natürlich auch auf russisch stehen“):
    // H (Hebung) auf Deutsch, B (beat) auf Englisch, уд (ударный) auf Russisch; fehlt der Schlüssel beim Gastgeber, bleibt H
    const hz0 = t('hk.zeichen'), hz = !hz0 || /hk\.zeichen$/.test(hz0) ? 'H' : hz0;
    const ti = x => (o && o.tipps ? '' : ` title="${esc(x)}"`);
    return `<span${ti(t('hk.h', { n: z.h }) + versTitel(z.vers, o))}>${z.h}${esc(hz)}</span>`
      + `<span${ti(t(z.k === 'm' ? 'hk.m' : z.k === 'd' ? 'hk.d' : 'hk.w') + (ab ? sollText : ''))}${ab ? ' style="color:var(--kfb-prall)"' : ''}>${op.kadA(z.k)}</span>`;
  }
  // wiederholter Reim in einem anderen Abschnitt: stille Marke ↺, beim Draufzeigen wo
  function wdhHtml(z, o) {
    if (!z.wiederholt) return '';
    const op = optionen(o);
    const titel = op.wdhText ? op.wdhText(z) : z.wiederholt.map(x => op.t('wdh.einfach', { n: x.zeile + 1 })).join('\n');
    return `<span class="wdh${z.wiederholt.some(x => x.art !== 'klang') ? ' stark' : ''}"${o && o.tipps ? '' : ` title="${esc(titel)}"`}>↺</span>`;
  }
  // Strophenform: Name hervorgehoben (kern/formen.mjs: kurz/text/name)
  function formMarkeHtml(st, o) {
    const { formText, formName } = optionen(o);
    const tx = esc(formText(st.kurz || st.text)), n = st.name ? esc(formName(st.name)) : '';
    return n && tx.startsWith(n) ? `<b>${n}</b>${tx.slice(n.length)}` : n && tx.includes('(' + n + ')') ? tx.replace('(' + n + ')', `(<b>${n}</b>)`) : n ? `<b>${n}</b> · ${tx}` : tx;
  }
  // Textzelle samt Strophenform-Marke in der Überschrift bzw. Leerzeile davor
  function textZelleHtml(roh, z, nach, o) {
    const fm = nach && nach.strophe && z && (z.typ === 'abschnitt' || z.typ === 'leer') ? formMarkeHtml(nach.strophe, o) : '';
    if (!fm) return zeileHtml(roh, z, o && o.ketten);
    return z.typ === 'abschnitt' ? zeileHtml(roh, z, o && o.ketten).replace(/<\/span>$/, `<span class="formmarke"><span class="fm-luft">   </span>${fm}</span></span>`)
      : `${roh.trim() ? esc(roh) + '   ' : ''}<span class="formmarke solo">${fm}</span>`;
  }

  // ---------- fertige Leseansicht ----------
  function zeichnen(ziel, text, zeilen, o = {}) {
    stileEinsetzen(ziel.ownerDocument || document);
    const op = optionen(o), roh = String(text).split('\n'), karte = abschnittsKarte(roh);
    const verse = {};   // Reimschema je Abschnitt aus den Buchstaben der Zeilen, als stille Angabe an der Überschrift
    einstiegOrdnen(zeilen, i => (karte[i] ? karte[i].nr : 0), roh);
    roh.forEach((_, i) => { const z = zeilen[i], k = karte[i]; if (k && z && z.typ === 'zeile') (verse[k.nr] = verse[k.nr] || []).push(z.reim || 'x'); });
    let h = '';
    roh.forEach((r, i) => {
      const z = zeilen[i], k = karte[i], nach = zeilen[i + 1];
      const st = k && r.trim() ? ` st" style="--st:${ABS_FARBE[k.art]}` : '';
      let links = '', rechts = '';
      if (z && z.typ === 'zeile') {
        links = String(z.n);
        rechts = (o.diagramm ? balkenHtml(z, o) : '') + reimHtml(z, o) + wdhHtml(z, o) + hebungHtml(z, o);
      } else if (k && k.istKopf && (verse[k.nr] || []).length >= 2) {
        const map = {}; let n = 0;
        const schema = verse[k.nr].map(b => (b === 'x' ? 'x' : (map[b] = map[b] || reimZeichen(String.fromCharCode(65 + n++), op.t)))).join('');
        rechts = `<span class="kfb-schema">${esc(op.t('reim'))} · ${schema}</span>`;
      }
      // Anweisungszeilen ([Verse 1 – clean guitar …]) brechen innerhalb der Spalte um (Caspar_D, 11.11.2026: „anweisungszeilen
      // dürfen umgebrochen werden“); Liedzeilen nie. Die Strophenform-Marke steht in einer eigenen Zeile darunter
      // (Caspar_D sah zwischen „dahinter“ und „eigene Zeile“ kaum Unterschied – eigene Zeile trennt Anweisung und Messung);
      // { markeEigeneZeile: false } hängt sie wieder hinter die Anweisung.
      const istKopf = z && z.typ === 'abschnitt';
      let zelle = textZelleHtml(r, z, nach, o);
      if (istKopf && o.markeEigeneZeile !== false && nach && nach.strophe) zelle = `${zeileHtml(r, z, o && o.ketten)}<span class="kfb-marke">${formMarkeHtml(nach.strophe, o)}</span>`;
      h += `<div class="kfb-n${istKopf ? ' kfb-kopf' : ''}">${links}</div><div class="kfb-t${istKopf ? ' kfb-kopf' : ''}${st}">${zelle}</div><div class="kfb-r${istKopf ? ' kfb-kopf' : ''}">${rechts}</div>`;
    });
    ziel.classList.add('kf-blatt'); ziel.classList.toggle('kfb-allit', !!(o.ketten && o.ketten.has && o.ketten.has('allit')));
    ziel.innerHTML = h;
  }

  // Stile, gekapselt unter .kf-blatt (dunkel; Text ≥ 4 : 1 gegen den Grund)
  const CSS = `
.kf-blatt{--kfb-text:#ececed;--kfb-mittel:#c4c4c9;--kfb-schwach:#8b8b90;--kfb-prall:#e66767;--kfb-hebung:#c9c9cd;--kfb-senkung:#4a4a50;
  --kfb-zh:28px;--kfb-schrift:17px;--kfb-textbreite:420px;display:grid;grid-template-columns:44px minmax(var(--kfb-textbreite),max-content) max-content;column-gap:28px;
  font-size:var(--kfb-schrift);line-height:var(--kfb-zh);color:var(--kfb-text);align-items:baseline}
/* Silbenzahl und Kennzahlen stehen auf der Grundlinie des Liedtextes (Caspar_D, 11.11.2026: „trotzdem fluchten die
   baselines nicht“) – Grid-Ausrichtung an der Grundlinie statt fester Abstände, gilt mit jeder Schrift */
.kf-blatt .kfb-n,.kf-blatt .kfb-r{display:flex;align-items:baseline;font-size:12px;line-height:normal;color:var(--kfb-schwach);
  font-variant-numeric:tabular-nums}
.kf-blatt .kfb-n{justify-content:flex-end}
.kf-blatt .kfb-r{gap:10px}
.kf-blatt .kfb-t{height:var(--kfb-zh);white-space:pre;tab-size:4;position:relative}
/* Abschnittsstreifen an der Textzelle (volle Zeilenhöhe), im Spaltenabstand links daneben */
.kf-blatt .kfb-t.st::before{content:"";position:absolute;left:-14px;top:0;bottom:0;width:3px;background:var(--st)}
.kf-blatt .kfb-schema{color:var(--kfb-schwach);font-size:12px}
.kf-blatt .kfb-t.kfb-kopf{width:0;min-width:100%;height:auto;min-height:var(--kfb-zh);white-space:normal;padding-top:7px;font-size:13.5px;line-height:1.3}
.kf-blatt .kfb-kopf .abs{display:inline;width:auto;white-space:normal}
.kf-blatt .kfb-kopf .formmarke{white-space:normal}
.kf-blatt .kfb-marke{display:block;color:var(--kfb-schwach);font-style:normal;font-size:12px;letter-spacing:.01em;margin-top:2px}
.kf-blatt .kfb-marke b{font-weight:600;color:var(--kfb-mittel)}
/* „Reim · AABB“ auf der Grundlinie der letzten Kopfzeile (neben „Hebungen 4-4-4-4“), nicht der ersten (Caspar_D, 11.11.2026) */
.kf-blatt .kfb-t.kfb-kopf,.kf-blatt .kfb-r.kfb-kopf{align-self:last baseline}
.kf-blatt .kfb-r.kfb-kopf{height:auto;min-height:0;padding:0}
.kf-blatt .s.h2{color:var(--kfb-text)}.kf-blatt .s.h1{color:var(--kfb-mittel)}.kf-blatt .s.h0{color:var(--kfb-schwach)}.kf-blatt .s.prall{color:var(--kfb-prall)}
.kf-blatt .r .s{color:inherit}.kf-blatt .r .s.h1{opacity:.82}.kf-blatt .r .s.h0{opacity:.62}
.kf-blatt .r{text-decoration-line:none}
/* Striche selbst gezeichnet statt text-decoration (Jörg, 17.11.2026): einen i-Punkt-Abstand am Wort, an den Enden ein
   Häkchen zum Wort hin – so verschmelzen markierte Nachbarwörter nicht zu einem Strich */
.kf-blatt .r.unrein,.kf-blatt .r.gramm,.kf-blatt .binnen,.kf-blatt .kt{position:relative}
/* eigene Stapelebene: die Welle (z-index -1) liegt über dem Hover-Licht der Kette, nicht darunter (Jörg, 17.11.2026) */
.kf-blatt .kt-asso{isolation:isolate}
.kf-blatt .r.unrein::after,.kf-blatt .r.gramm::after,.kf-blatt .binnen::after,.kf-blatt .kt-stamm::before{content:"";position:absolute;left:0;right:0;height:3px;pointer-events:none;box-sizing:border-box}
.kf-blatt .r.unrein::after{bottom:-1px;border-bottom:1px dashed currentColor}
.kf-blatt .r.gramm::after{bottom:-1px;border-bottom:1px dotted currentColor}
.kf-blatt .vh-o,.kf-blatt .vh-u{position:relative}
.kf-blatt .vh-o::before,.kf-blatt .vh-u::after{content:"";position:absolute;left:0;right:0;pointer-events:none;box-sizing:border-box;border:0 solid var(--kfb-warn,#d9a441)}
/* Beide Winkel bleiben in der eigenen Zeile (Zeilenhöhe 28 px bei 17 px Schrift: 4 px Luft über und unter der Schriftbox),
   die Knicke enden auf halber x-Höhe – gemessen: Schriftbox-Oberkante bis Mitte x-Höhe 0,68 em, Unterkante bis dorthin 0,5 em */
.kf-blatt .vh-o::before{top:-3px;border-top-width:1.5px}
.kf-blatt .vh-o.ve::before{border-right-width:1.5px;height:calc(.68em + 3px)}
.kf-blatt .vh-u::after{bottom:-3px;border-bottom-width:1.5px}
.kf-blatt .vh-u.va::after{border-left-width:1.5px;height:calc(.5em + 3px)}
.kf-blatt .binnen::after{bottom:-1px;border-bottom:2px solid var(--kc)}
.kf-blatt .kt-stamm::before{top:0;border-top:2px solid var(--kc)}
.kf-blatt .r.unrein.ka::after{border-left:1px solid currentColor}.kf-blatt .r.unrein.ke::after{border-right:1px solid currentColor}
.kf-blatt .binnen.ka::after,.kf-blatt .kt-stamm.ka::before{border-left:2px solid var(--kc)}
.kf-blatt .binnen.ke::after,.kf-blatt .kt-stamm.ke::before{border-right:2px solid var(--kc)}
/* Tooltip mit Zeichen (Gastgeber legt #tipp mit Klasse tk an) */
.tk{position:fixed;z-index:50;max-width:400px;padding:10px 12px;background:#1c1c1f;border:1px solid #3a3a40;border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,.5);
  font-size:12.5px;line-height:1.4;color:#c4c4c9;pointer-events:none}
.tk .tk-kopf{color:#ececed}.tk .tk-vh{color:var(--warn,#d9a441);font-weight:700}.tk .tk-hier{margin-top:4px;color:#e8c27a}
/* Zeichen auf der Grundlinie der ersten Erklärzeile (Jörg, 17.11.2026); Balken stehen mit dem Fuß darauf */
.tk .tk-leg{display:grid;grid-template-columns:auto 1fr;column-gap:12px;row-gap:5px;margin-top:9px;padding-top:9px;border-top:1px solid #2e2e33;align-items:baseline}
.tk .tk-sym{display:flex;justify-content:flex-end;align-items:baseline;min-width:44px}
.tk .tk-sym .tk-mu{align-self:baseline}
.tk .tk-mu{width:auto;height:14px}
.tk .tk-z{font-weight:500;font-size:12px;color:#c4c4c9;font-variant-numeric:tabular-nums}.tk .tk-z+.tk-z{margin-left:3px}
/* Mehrsilbiger Reim: Textmarker in der Kettenfarbe, nur an den Enden gerundet */
.kf-blatt .kt-multi{background:color-mix(in srgb,var(--kc) 24%,transparent)}
.kf-blatt .kt-multi.ka{border-top-left-radius:3px;border-bottom-left-radius:3px}.kf-blatt .kt-multi.ke{border-top-right-radius:3px;border-bottom-right-radius:3px}
.kf-blatt .kt-multi.kt-an{background:color-mix(in srgb,var(--kc) 42%,transparent)}
/* Schlagreim: Bogen unter den Binnenreimstrichen wie der Haltebogen in der Notenschrift (Jörg, 17.11.2026) */
.kf-blatt .sb{position:relative}
.kf-blatt .sb::before{content:"";position:absolute;left:0;right:0;bottom:-6px;height:4px;pointer-events:none;box-sizing:border-box;border-bottom:1.5px solid var(--kc)}
.kf-blatt .sb.sa::before{left:2px;border-left:1.5px solid var(--kc);border-bottom-left-radius:7px 4px}
.kf-blatt .sb.se::before{right:2px;border-right:1.5px solid var(--kc);border-bottom-right-radius:7px 4px}
.kf-blatt .asso{text-decoration:underline dotted var(--kfb-schwach);text-decoration-thickness:2px;text-underline-offset:5px}
/* Welle knapp über der x-Höhe (Jörg, 17.11.2026: „zu weit weg von der Tinte“): Oberkante des Schriftkastens ≈ 0,94 em über der
   Grundlinie, x-Höhe ≈ 0,53 em, dazu 1,5 px Luft; hinter der Schrift, so bleiben die Punkte von ä ö ü i vorn */
.kf-blatt .kt-asso::after{content:"";position:absolute;left:0;right:0;top:calc(.324em - 4.5px);height:3px;z-index:-1;pointer-events:none;background:var(--kc);
  -webkit-mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='6' height='4'%3E%3Cpath d='M0 2 Q1.5 0 3 2 T6 2' fill='none' stroke='black' stroke-width='1.4'/%3E%3C/svg%3E") repeat-x left center/6px 3px;
  mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='6' height='4'%3E%3Cpath d='M0 2 Q1.5 0 3 2 T6 2' fill='none' stroke='black' stroke-width='1.4'/%3E%3C/svg%3E") repeat-x left center/6px 3px}
.kf-blatt .kt-punkt{display:inline-block;width:0;height:0;position:relative}
/* über Punkten (ä ö ü i): Welle oberhalb der Punkte, ein Stammreim-Strich auf derselben Silbe rückt dann darüber */
.kf-blatt .kt-asso.kt-hoch::after{top:-2.5px}
.kf-blatt .kt-stamm:has(.kt-hoch)::before,.kf-blatt .kt-hoch .kt-stamm::before{top:-6.5px;height:9.5px}
/* Punkt auf i-Punkt-Abstand am eigenen Wort (≈ 1 px plus der Vorbreite des Buchstabens); damit er Platz hat und zum Wort davor
   klar Abstand bleibt, sind die Leerzeichen breiter, solange Alliterationen gezeigt werden (.kfb-allit, Jörg 17.11.2026);
   Höhe: Mitte des kleinen o (halbe x-Höhe) */
.kf-blatt.kfb-allit,.kf-blatt.kfb-allit .kfb-t{word-spacing:4px}
.kf-blatt .kt-punkt.kt-leise::before{opacity:.45}   /* unbetontes kleines Wort: gedämpft wie seine Silbe */
.kf-blatt .formmarke,.kf-blatt .kfb-marke{word-spacing:0}
.kf-blatt .kt-punkt::before{content:"";position:absolute;left:-5.2px;top:calc(-.263em - 2px);width:4px;height:4px;border-radius:50%;background:var(--kc)}
.kf-blatt .abs{color:var(--kfb-schwach);font-style:italic;font-size:13.5px;display:inline-block;width:0;overflow:visible;white-space:pre}
.kf-blatt .regie{color:#7c7c82;font-style:italic}
.kf-blatt .kommentar{color:var(--kfb-schwach);font-style:italic}
.kf-blatt .fremd{color:#7c7c82}
.kf-blatt .formmarke{color:var(--kfb-schwach);font-style:normal;font-size:12px;letter-spacing:.01em}
.kf-blatt .formmarke.solo{display:inline-block;width:0;overflow:visible;white-space:pre}
.kf-blatt .formmarke b{font-weight:600;color:var(--kfb-mittel)}
.kf-blatt .mu{display:flex;align-items:flex-end;gap:2px;width:120px;height:14px;overflow:hidden}
.kf-blatt .mu i{width:5px;flex:none;border-radius:1px 1px 0 0}
.kf-blatt .mu b,.mu b.flpause,.mu b.fldrop,.mu b.flenj{flex:none}
.mu b.flenj{width:9px;height:7px;margin-left:2px;position:relative}   /* Zeilensprung: kleiner Pfeil nach rechts, der Satz läuft weiter */
.mu b.flenj::before{content:"";position:absolute;left:0;right:2px;top:3px;border-top:1.5px solid var(--kfb-schwach,#8b8b90)}
.mu b.flenj::after{content:"";position:absolute;right:0;top:0.5px;width:4px;height:4px;border-top:1.5px solid var(--kfb-schwach,#8b8b90);border-right:1.5px solid var(--kfb-schwach,#8b8b90);transform:rotate(45deg)}
.mu b.flpause{width:5px}
.mu b.fldrop{width:6px;height:12px;margin-left:3px;border-top:1.5px solid var(--kfb-schwach,#8b8b90);border-right:1.5px solid var(--kfb-schwach,#8b8b90);box-sizing:border-box}
.kf-blatt .kt-stab .s,#ebene .kt-stab .s{color:inherit}
/* Wiederholungszeichen der Notenschrift am Zeileneinstieg, |: vor und :| hinter den gleichen Wörtern. Ohne Breite im Text (das Schreibfeld liegt deckungsgleich); Platz schafft der größere Wortabstand
   beim Gastgeber. weit = davor steht noch ein Alliterationspunkt */
.kt-wdh{display:inline-block;width:0;height:0;position:relative}.kt-wdh::before,.kt-wdh::after{content:"";position:absolute;pointer-events:none;background:var(--kc)}
.kt-wdh::before{width:1.5px;height:18px;top:calc(-.33em - 9px);left:-7px}.kt-wdh::after{width:2.5px;height:2.5px;border-radius:50%;top:calc(-.33em - 4.75px);left:-4.5px;box-shadow:0 7px 0 var(--kc)}
.kt-wdh.weit::before{left:-12px}.kt-wdh.weit::after{left:-9.5px}.kt-wdh.zu::before{left:5px}.kt-wdh.zu::after{left:1.5px}
/* gereimter Zeilenanfang: Strich wie beim Binnenreim */
.kt-anreim{position:relative}.kt-anreim::after{content:"";position:absolute;left:0;right:0;height:3px;bottom:-1px;pointer-events:none;box-sizing:border-box;border-bottom:2px solid var(--kc)}.kt-anreim.ka::after{border-left:2px solid var(--kc)}.kt-anreim.ke::after{border-right:2px solid var(--kc)}
.kf-blatt .rl{width:12px;font-weight:600;font-size:13px}
.kf-blatt .rl:empty::before{content:"\\200b"}
.kf-blatt .rl.plan{font-style:italic;font-weight:500}
.kf-blatt .wdh{color:var(--kfb-schwach);font-size:12px;margin-left:3px;cursor:default}.kf-blatt .wdh.stark{color:var(--kfb-mittel)}
`;
  function stileEinsetzen(doc) {
    if (!doc || doc.getElementById('kf-blatt-stil')) return;
    const st = doc.createElement('style'); st.id = 'kf-blatt-stil'; st.textContent = CSS; doc.head.appendChild(st);
  }

  global.KlangfederBlatt = { VERSION, FARBEN, ABS_FARBE, BAUTEIL, reimFarbe, abschnittArt, abschnittsKarte, zeileHtml, einstiegOrdnen, balkenHtml, reimJeSilbe, reimfarbeJeSilbe, reimFuss, reimHtml,
    hebungHtml, wdhHtml, tippBalken, tippWerte, formMarkeHtml, textZelleHtml, versTitel, zeichnen, stileEinsetzen, CSS };
})(typeof window !== 'undefined' ? window : globalThis);
