// Stand des Kerns. Wer die Rechnung ändert, erhöht die Version – dann wird der ganze Bestand neu gerechnet
// (Gemeinsame Grundlage: alle Einträge gleich entstanden).
// 2026-11-11.1: Einsilber am Zeilenende in die Hebung (de, en), englische Betonung aus Gutenberg-Versen
// (kern/betonung-vers-en.json), unreine Reime nach der Verslehre (mir/Tür, u:ü, Dehnungs-h, g:ch), Kommentarzeilen (#),
// Platzhalter/Lücken, Vers- und Strophenformen (formen.mjs)
// 2026-11-11.2: weitere Abschnittsnamen (Vers, Pre Chorus mit Leerzeichen, Post Chorus, Epilog, Prolog, Prelude, Coda)
// 2026-11-11.3: Betonungsliste aus dem Duden-Wissensnetz (kern/betonung-korrektur-de.tsv, bin/duden-betonung.mjs) –
// 13 417 Wörter, die das Lexikon nicht kennt und deren gerechnete Betonung der Duden anders setzt (Fremd-/Fachwörter, Namen)
// 2026-11-11.4: Englisch, freie Fassung: Liedregel vor gelerntem Versanteil (Inhaltswort in der Senkung ≥ monoC, kleines Wort
// in der Hebung ≥ monoU) – „light HELD in her hand“, „FISherman SEES“ wieder richtig; Haider en dev 91,4 → 90,8 % bewusst
// 2026-11-11.5: Sprache je Zeile – „so“, „in“, „will“, „her“, „oh“ zählen nicht mehr als englisch, Lautmalerei (Mm-mm, ah-ah)
// gehört keiner Sprache; unentschiedene Zeilen erben zuerst aus ihrer Strophe („So weich, so leicht, / so ganz darin.“ → de)
// 2026-11-11.6: Vorspann – was vor der ersten Zeile mit „[“ steht (Playlist-Hinweis, Dank, Notiz an Suno), zählt wie ein
// #-Kommentar (Caspar_D: „alles vor [Intro] wird nicht berücksichtigt“); ohne jede Klammer im Text zählt alles
// 2026-11-11.7: Viëtor 1921 (gemeinfrei, eigene Digitalisierung, CC0) als zweites Aussprachelexikon hinter ipa-dict –
// kern/vietor-de.tsv, 11 223 Wörter, die ipa-dict nicht kennt; Nebenton in Zusammensetzungen aus dem Endglied. Reim und
// Betonung; Duden-Liste bleibt als Stufe dahinter (Jörg: „C ja, D Duden bleibt drin, V wird publiziert“)
// 2026-11-12.1: Muret-Sanders 1900 (gemeinfrei, eigene Auswertung) als Betonungsquelle hinter Lexikon und Duden-Liste, nur für
// ganze Wörter – kern/muret-de.tsv, 50 078 Wörter mit Haupt- und Nebenton; un- vorn betont wie heute (ungesagt). Krech 2009,
// Wörter außerhalb des Lexikons: 73,4 → 74,1 % Hauptakzent richtig; Haider, Reim und Soll-Test unverändert
// 2026-11-12.2: Silbentrennung nach den TeX-Trennmustern (kern/trennung.mjs, trennmuster-de/-en.txt; Liang), wo sie genau so
// viele Stücke ergeben, wie das Wort Silben hat – aal-ähn-lich, mög-lich, kö-nig-reich, in-cred-i-ble; sonst die eigene Regel.
// Ändert nur die Silbengrenzen der Anzeige (von/bis), nicht Betonung, Hebungen oder Reim. Dazu wahlweise Bühnendeutsch
// (aussprache('buehne'), Voreinstellung Alltagsdeutsch = unverändert).
// 2026-11-12.3: Englisch – verkürzte Formen der Dichtersprache (turn'd, heav'n, wand'ring = volles Wort mit e, die
// ausgelassene Silbe fällt; o'er, e'er, ne'er, e'en, ta'en … in korrekturen-en.tsv) und Muret-Sanders Teil I (um 1900,
// gemeinfrei, bin/muret-betonung-en.mjs) hinter CMUdict: kern/muret-en.tsv, 101 946 Wörter mit Betonung und Reimteil
// (6 679 nachgelesen = sicher, sonst „vermutet“, grau); kern/muret-1900-en.tsv, 785 Wörter nur bei der Wahl „um 1900“.
// Gutenberg-Versenden ohne CMU: Betonung nach Notregel 63,0 → 41,8 %, mit Lauten 64,2 → 76,4 %. Haider en test/dev:
// Silbenzahl 99,2/99,2 → 99,3/99,4 %, Wort 85,2/82,9 → 85,4/83,1 %, Vers 91,4/90,8 → 91,6/91,0 %, Zeilen 68,9/66,5 gleich;
// Reim en 99,7/98,5/99,4 % gleich. Dazu Lieder-Statistik neu (daten: 27 213 statt 20 901 Lieder).
// 2026-11-13.1: Russisch als dritte Textsprache – Zeilen mit kyrillischer Schrift sind „ru“ statt „fremd“ (ukrainische,
// belarussische, serbische Buchstaben bleiben fremd). Betonung aller Wortformen aus dem Wiktionary (en + ru, 3 Mio. Formen),
// е/ё-Auflösung über die Häufigkeitsliste, eigene Zeichen des Schreibers (за́мок, замОк, зам+ок), Endungsmodell für
// Unbekanntes; Homographen (за́мок/замо́к) entscheiden Gedichte (Wikisource), Versmaß und Reim. Lautregeln für den Reim
// (Reduktion, Weichheit, Auslaut, Angleichung; Reimteil 96,2 % wie die Wiktionary-IPA), Kosten K_RU (monoU 0,1, poly0 0,8).
// RIFMA test: Wortton 97,3 %, Silben 95,6 %, Zeilen 82,2 %, Reime erkannt 81,5 % bei 92,6 % Genauigkeit. Onegin-Strophe.
// Deutsch und Englisch unverändert (Haider de test 95,7/82,9, en test 91,6/68,9; Reim en 99,7/98,5/99,4, Haider-Reim 97,3/73,2).
// 2026-11-13.2: Russisch, dreisilbige Verse – Zeilen, deren Hebungsabstände überwiegend zwei Senkungen sind, rechnet das
// Versmaß ein zweites Mal mit dreisilbigen Kosten (kern/metrik.mjs K_RU.ternaer): der Anapäst behält seinen zweisilbigen
// Auftakt. RIFMA test: Zeilen 82,2 → 84,5 %, Silben 95,6 → 95,8 %; Anapäst ~30 → 64,7 %, Daktylus 82,9 %, Jambus/Trochäus
// gleich. Wortwolke Deutsch: eigene Stichwörter bleiben ihre Grundform (Haus statt Hau, Eis statt Ei; kern/grundformen-de.tsv).
// Deutsch und Englisch im Versmaß unverändert (Kosten ohne ternaer; Soll-Test grün).
// 2026-11-14.1: Russisch – Kadenz vom Wortton gezählt (nicht vom Versfuß) und dritte Kadenz „daktylisch“ (kadenzAus in
// analyse.mjs): im Russischen tragen die langen grammatischen Endungen den Reim, auf den Golddaten enden 2,95 % der
// russischen Zeilen daktylisch (deutsch 1,04 %, englisch 0,41 %), und 83 % dieser Zeilen stehen paarweise – darum nur
// russisch. Russische Formen in formen.mjs: одическая строфа, частушка, раёшный стих, дольник, тактовик, акцентный стих
// (Quellen bei den Einträgen; Volksliedzeile und Chevy-Chase-Strophe gelten nicht mehr für Russisch). Batteriesymbole
// im Russischen: passung.mjs rechnete mit deutschen Silben und deutschen Kosten – jetzt wortBetonungRu und K_RU_FREI.
// Englisch – die Reimleiter hat jetzt fünf Stufen wie die deutsche. Neu „fast rein“ (Färbung der unbetonten Vokale nach
// der Hebung, travel/gravel; Zusammenfall AA/AO, caught/cot) und ein unreiner Reim auch dann, wenn die Konsonanten sich
// nur in der Stimme unterscheiden (light/side, paradise/skies, close/arose) oder beide Nasale sind (plain/name, gone/long,
// king/kin) – die englische Fassung der deutschen Regel rasen/saßen. Gemessen am Gutenberg Poetry Corpus (3,09 Mio
// Verszeilen, 5,08 Mio Zeilenpaare im Abstand 1–2): 3,1 % mehr Reimbuchstaben (14,20 → 14,64 % der Paare); von den
// 64 305 belegten Reimpaaren bekommen 95,3 statt 87,5 % einen Buchstaben, nach Vorkommen gewichtet 99,0 statt 96,8 %.
// Gegenprobe mit 30 000 häufigen Wortpaaren, die in diesen 3 Mio Verszeilen nie an Reimstellen beieinanderstehen:
// 0,22 statt 0,14 % falsch gezählt. Alle Verschlusslaute untereinander zu verwechseln, wie es die Reimliste tut, bringt
// nur 0,1 % mehr Buchstaben und holt cat/cap, sleep/seek, quake/hate, bell/prayer herein – darum nicht übernommen.
// Soll-Test: „Stars of the deep“ Zeile 51/52 (skin/him) reimt jetzt unrein, 43 → 45 % der Zeilen mit Reim; sonst alles
// gleich. Deutsch und Russisch im Reim unverändert (Haider-Reim 97,3/73,2/83,6; reimStufeEn hängt an keinem von beiden).
// 2026-11-14.2: Englisch – AE/EH gelten nur noch vor R als ähnlicher Vokal (marry/merry sind dort zusammengefallen; carried/married,
// marriage/carriage, bury/carry). Sonst sind es zwei Phoneme: bed/bad, man/men, pen/pan, sat/set unterscheiden sich
// nur darin (3 541 solche Paare im CMUdict), und englische Dichter reimen sie nicht. Gemessen am Gutenberg Poetry
// Corpus gegen einen Zufallsboden (je Buch die Zeilenenden fünfmal gemischt; weil die reinen Reime 12,7 % der echten
// Paare besetzen, liegt der Boden bei 0,85–0,88, nicht bei 1,00): AE/EH vor R 78,5×, vor Nasal 0,94×, sonst 1,15× –
// gegen AH/UH 19,2×, UH/UW 17,9×, AA/AO 6,5×, IH/IY 4,5×, EH/IH 2,3× und den reinen Reim 16,70×. Nicht die lautliche
// Nähe entscheidet, sondern ob die Sprachgeschichte zwei Vokale zu einem Phonem zusammengeführt hat. Kosten der
// Einschränkung: 0,45 % der englischen Reimbuchstaben (744 095 → 740 716 von 5,08 Mio Zeilenpaaren); 3 379 Paare
// verlieren den Buchstaben (man/them, fat/head, can/then, grass/less – keine Reime), 186 behalten ihn wegen des R.
// Soll-Test unverändert grün, Deutsch und Russisch nicht betroffen. Legende Englisch: „rhymes only roughly“ heißt
// jetzt fill/feel statt bed/bad (ek.dd.abc, sk.reim.t).
// Dazu kennt die englische Reimliste (kern/reimpartner-en.mjs) jetzt dieselbe zweite Art unrein wie das Blatt: die
// Konsonanten gleich, nur der Hebungsvokal ähnlich. Vorher standen fear/near/dear zu „ear“, feel/steel zu „fill“,
// mood/food zu „good“, seat/sweet zu „sit“, lip/ship zu „deep“, married/buried zu „carried“ in der Konsonanz, also im
// roten Bereich; jetzt sind sie unrein. Über 18 Beispielwörter wachsen die Endreimlisten um 0,5 %, 269 Einträge wechseln
// die Stufe, bed und man bleiben unverändert (AE/EH). Dafür musste auch der zweite Durchgang der Suche (nurKonsonanz)
// die neue Stufe durchlassen. daten/en/laut/reimpaar-haeufigkeit.json mit bin/reimpaar-haeufigkeit-en.mjs neu gebaut,
// weil die Belegzahlen über dieselbe Leiter gezählt werden: 64 305 → 68 647 belegte Paare, darunter nun ear/fear (208
// Belege), dear/ear (157), food/good (190), carried/married (23), nicht aber bed/bad oder man/men.
// pruef/reim-en-messen.mjs: auf der alten Paarmenge unverändert 99,7 / 98,5 / 99,4 % (Reim gegen Zufall / Assonanz /
// Konsonanz); auf der neuen Menge 98,7 / 96,3 / 98,0 % bei 5 032 statt 4 850 Paaren. Die Suche ist dieselbe – die
// Prüfmenge ist härter geworden, weil die neuen Paare (fear/ear, food/good) sich gerade von der Konsonanz
// unterscheiden sollen, von der sie nur der Vokal trennt.
// 2026-11-14.3: Welche Vers- und Strophenform für welche Sprache gilt, steht jetzt im FORMKATALOG selbst (Feld
// `sprachen`, kern/formen.mjs) – vorher nur im Ablauf der Erkennung (`!englisch && !russisch`). Die Erkennung fragt über
// giltFuer() dort nach, die Feature-Seite baut ihre Listen mit bin/formenlisten.mjs daraus, und derselbe Aufruf mit
// --pruefen nennt jede Stelle der Seite, die eine Form in der falschen Sprache aufzählt (12 Stellen gefunden und
// behoben: Limerick im deutschen Text, строфа народной песни und лимерик im russischen, knittelvers im englischen).
// Die Rechnung ist unverändert – 39 statt 38 Katalogeinträge: акцентный стих wird in versmass() erkannt, stand aber als
// einzige erkannte Form nicht im Katalog. Verteilung: 21 Formen in allen drei Sprachen, 2 deutsch-englisch, 3 nur
// deutsch, 6 nur englisch, 7 nur russisch. Soll-Test 16/16, i18n-Probe ohne fehlende Schlüssel.
// Dazu die Reimstufen der Feature-Seite je Sprache am Kern gemessen (die Seite trug in allen drei Sprachen die
// deutschen Paare): rührend breast/rest (1 380 Belege) · свет/ответ (229), rein light/night (2 848) · нет/свет (1 447),
// fast rein gone/on (668, AA/AO zusammengefallen) · жить/любить (199, и nach ж wie ы), unrein again/pain (1 202) ·
// глаза/тебя (556). Assonanz, Konsonanz und Anklang sind in allen drei Korpora unbelegt (de 0 für Liebe/Wiege,
// Liebe/lebe, Wind/Winter) – das sind Nachbarschaften, keine Reime. Belegsummen: 451 042 deutsche, 787 881 englische,
// 214 374 russische Gedicht- und 889 392 russische Liedbelege.
// 2026-11-14.4: Platzhalter dürfen kyrillisch getippt sein (х-Х-х-А). Dieselbe Zweckentfremdung wie im Lateinischen:
// х und Х sind die Silbe, nicht der 21. Reimbuchstabe (Jörg: „wir missbrauchen das x und X ja auch als Silbenzeichen …
// also können wir cha und Cha auch als Silbenzeichen missbrauchen“). Der Bindestrich bleibt Pflicht – ohne ihn wäre das
// russische Wort „А“ („und“) in jeder zweiten Zeile ein Platzhalter; an Lermontows „Парус“ gegengeprüft (Zeile 11
// beginnt mit А): keine Platzhalter erkannt. Soll-Test 16/16.
// 2026-11-14.5: Russische Abschnittsnamen. [Куплет 1], [Припев], [Бридж] … gelten jetzt als Bauteile wie Verse und
// Chorus (BAUTEIL in kern/analyse.mjs und web/blatt.js, dazu abschnittArt für die Farbe: припев/рефрен/хук → Refrain,
// куплет/строфа → Strophe, бридж/проигрыш → Brücke, предприпев → Rand). Vorher sah die KlangFeder in einem russisch
// beschrifteten Lied einen einzigen Abschnitt: keine Farben, keine Reimvorgabe je Abschnitt, Reimbuchstaben über den
// ganzen Text durchgezählt. Jörg, 14.11.2026: „das russische Programm muß russisch bedienbar sein.“
// An „Парус“ mit [Строфа 1–3] geprüft: drei Abschnitte, je АБАБ, Vorgabe „Рифма: авто · АБАБ“. Soll-Test 16/16.
// 2026-11-14.6: Englische Reimmatrix, gelernt an 3 353 678 englischen Liedern (Genius über Hugging Face; gelernt an
// 65 330, gemessen an 66 394 anderen) und an den Gutenberg-Gedichten – kern/pmi-en-gedichte/-lieder/-beides.json,
// bin/pmi-lernen-en.mjs, zur Wahl „Reime wie in Gedichten · Liedern · beidem“ wie im Deutschen und Russischen.
// Von der gelernten Tafel gelten im Englischen allein die Lückenkosten (Feld „nutzen“, neu in kern/laute.mjs: eine Tafel
// bringt ihre drei Teile einzeln mit, fehlende rechnen weiter mit den Merkmalen): was es kostet, wenn am Wortende ein
// Konsonant fehlt (fire/higher). Vokal- und Konsonantenteil bleiben draußen, weil sie nur Trennschärfe tauschen –
// gemessen gegen die Merkmalstabelle (pruef/reim-en-messen.mjs, Reim gegen Zufall / Assonanz / Konsonanz), an den
// unreinen Liedreimen: nur Lücken +0,4 / +4,1 / +0,1, Vokale+Lücken +2,0 / +4,6 / −8,2, Konsonanten+Lücken
// +0,1 / +7,3 / −5,2, ganze Tafel +1,4 / +13,0 / −12,3 Punkte. An den Gutenberg-Reimen und an allen Liedreimen dasselbe
// Bild. Die Vokaltafel fällt beim Lernen auf 6 ungleiche Paare zusammen, auch bei doppelter Datenmenge und höherem
// Vokalgewicht: englische Reime sind vokalisch zu rein, um Vokalnähe zu zeigen (im Deutschen trug erst der Liederteil).
// Die drei Quellen sind im Englischen nicht zu unterscheiden (77,0 / 76,0 / 76,1 % gegen Assonanz) – die Lückenkosten
// sind Sprache, nicht Stil; der Schalter wirkt hier also kaum. Deutsch und Russisch unverändert: ihre Tafeln bringen
// alle drei Teile mit, die Rechnung ist Zeile für Zeile dieselbe. Reine Reime ändern sich auch im Englischen nicht
// (heart, love unverändert); in den Listen steigen die Fälle mit fehlendem Konsonanten (only: remotely vor closely,
// moldy neu in der Spitze). Die Tafeln liegen neben dem Code, nicht im Datenpaket (je 4 KB).
// 2026-11-15.1: Merkmalskorrektur für ɐ (kern/laut-merkmale-korrektur.tsv). PanPhon führt ɐ mit den Merkmalen von
// e (back=-, tense=+, lo=-), also als gespannten Vordervokal; dadurch war lautAbstand(e, ɐ) = 0 und das Lautpaar
// e/ɐ bekam volle Punkte, obwohl die beiden in 61 000 Gedichten und 146 586 Liedern nie aufeinander gereimt haben.
// Gefunden von Jörg am Bild der Lautmatrix der Feature-Seite. Jetzt lo=+, back=+, tense=- – ɐ steht damit neben a
// und ə (Abstand je 0,05) statt auf e (jetzt 0,14), und keine zwei Vokale teilen mehr eine Zeile.
// Wirkung, am Steputat-Maßstab gemessen: im Betrieb keine (dort rechnet die gelernte Tafel, unverändert
// 98,9 / 98,0 / 93,1 %); ohne gelernte Tafel 98,5 / 96,8 / 91,5 statt 98,6 / 97,0 / 91,8. Englisch und Russisch
// Zeichen für Zeichen unverändert (ɐ gehört dort nicht zum Inventar). Auf der Feature-Seite verschwindet damit
// das falsche Rot: 17 der 171 gerechneten Werte ändern sich, alle in der ɐ-Zeile.
// 2026-11-15.2: Die Lautmerkmale wiegen nicht mehr alle gleich. PanPhon zählt 22 Merkmale gleich schwer; für den
// Reim stimmt das nicht. Jörg am Lautbaum: „bei den kalkulierten Lauten im Deutschen steht ei näher an au als an
// eu. Das ist von meinem Hörverständnis falsch." Daraufhin drei Quizrunden (bin/reimquiz.mjs): 70 Urteile, je ein
// Wort und zwei Reimwörter mit gleicher Koda, so dass allein der Vokal entscheidet (kern/reimurteile-de.tsv).
// 22 Lauttripel fielen mehrfach gleich aus, 6 widersprachen sich je nach Wortpaar und blieben draußen.
// Geeicht mit bin/merkmale-eichen.mjs an diesen Urteilen und an der Nähe zur gelernten Tafel, mit Steputat als
// Schranke. Aus 13, dann 25, dann 45 gewichteten Stimmen fielen jedes Mal dieselben Werte:
//   back 3 · hi 2 · round 0,5 · lab 0 (alles übrige 1), dazu Gleitgewicht 0,8 für den zweiten Teil eines
//   Doppellauts – der Reim entsteht am Ende der Gleitbewegung, nicht an ihrem Anfang.
// Wirkung: Jörgs Urteile 18 → 37 von 45 gewichteten Stimmen. Rangkorrelation der gerechneten zur gelernten Tafel
// 0,00 → 0,75 (sie hatte vorher KEINEN Zusammenhang mit dem, was Lyrik tut). Im deutschen Lautbaum teilen die
// beiden Ordnungen jetzt sechs direkte Nachbarpaare statt keines. Steputat 98,6 / 97,0 / 91,5 % (vorher
// 98,5 / 96,8 / 91,5). Englisch 98,5 / 96,4 / 98,5 statt 98,7 / 96,3 / 98,0.
// Der Preis steht im Russischen: ohne gelernte Tafel 94,5 / 81,9 / 85,0 statt 94,1 / 83,7 / 83,3 – die Assonanzen
// trennt es 1,8 Punkte schlechter. Die Gewichte sind an deutschen Urteilen geeicht; im Betrieb rechnet Russisch
// mit seiner gelernten Tafel, die Merkmale greifen dort nur als Rückfall.
// 2026-11-15.3: Wörter mit Bindestrich – eine Regel für alle Sprachen (kern/bindestrich.mjs). Vorher hielt Russisch
// JEDES zusammen, Deutsch und Englisch trennten IMMER: ай-люли stand in der Wortwolke neben люли (derselbe Baustein,
// getrennt gezählt), E-Mail zerfiel in „E“ und „Mail“. Jetzt bleibt zusammen, was belegt ist – de/en in der
// Häufigkeitsliste (214 bzw. 1756 Bindestrichwörter), ru im Lexikon betonung-ru.tsv, weil haeufigkeit-ru-50k.txt
// kein einziges kennt. Lautmalerei wird auch dann getrennt, wenn sie in der Liste steht (oh-oh, mm-hm; gleiche Teile
// oder ein Teil ab zwei Zeichen ohne Vokal) – Einzelbuchstaben ausgenommen, sonst zerfiele T-Shirt.
// Angeschlossen: Wortwolke, Dotplot, Steckbrief – alle drei hatten dasselbe Muster.
// Dazu die Ad-Libs auf einen Stand gebracht: Russisch hatte nur /^(ла)+$|^а+$|^о+$/, jetzt dieselbe Tiefe wie de/en
// (люли, ля-ля, тра-ля); neu auch woah, whoa, yo, ayy, ey und Silbenketten mit Bindestrich (la-la-la 22× im Bestand).
// Und kern/grundformen-ru.tsv neu gebaut: eine Form, die SELBST ein Lemma ist (L-Zeile der Werkbank), schlägt jede
// Fremdform. Vorher gewann der Genitiv – душа (Seele) wurde zu душ (Dusche), поле (Feld) zu пол (Boden), актриса zu
// актёр. 778 von 41 479 Formen berichtigt, darunter durchgängig die weiblichen Formen, die den männlichen zugeschlagen
// waren. Dass eine Formzeile auf sich selbst zeigt, heißt dabei NICHT „Lemma“ – das hat die Werkbank für fast jede Form.
// 2026-11-15.4: Die KI-Kommunikation folgt dem Spracheinsteller (Jörg, 15.11.2026: „mit der Sprachumschaltung muß
// natürlich auch die KI-Kommunikation in der Fremdsprache erfolgen … binde die Promptformulierung an die eingestellte
// Sprache"). Vorher war jeder Auftrag deutsch formuliert und hängte nur einen Satz an („Die Oberfläche steht auf
// Englisch, antworte englisch"); im KI-Verkehr stand damit auf der englischen Oberfläche deutscher Text neben einer
// englischen Frage. Jetzt stehen Systemregeln, Auftrag, Format und die Regeln für russische Liedtexte in der
// eingestellten Sprache – alle Bausteine in kern-naher Tafel ki-prompts.mjs, drei Sprachen nebeneinander.
// Dazu: KEIN NAME mehr. „Jörg" stand an 26 Stellen im Prompt und ging so an jede KI, bei jedem Nutzer.
// 2026-11-16.1: Reimwahl der KI (Jörg: „nichts ausschließen, wackeln, aber doch passend“) – Reimlisten je Lied gemischt
// (kern/mischen.mjs), eingeschobener Konsonant ordnet die Reimsuche (hemmt → bremst), Gleichklang (Hemd/hemmt) heißt in der
// Prüfung „rührend“; Kennwörter im Steckbrief; Werkbank: Duden-Verbindungen und Ожегов aus dem Lexikon des Macs, englische
// WordNet-Felder (Bedeutungen, Teile/Ganzes, Wortfamilie, Verwandt), OpenThesaurus-Beziehungen (Ober-/Unterbegriffe,
// Verwandtes, Gegenwörter; de/laut/openthesaurus-beziehungen.json), Fachwörter als Teilgruppe hinten
// 2026-11-16.2: Assonanz auch bei Klangvarianten des Vokals (Nebel/Mädel, i:ü, e:ö, e:ä, ei:eu, u:ü; nicht gespannt/ungespannt);
// die Reimsuche rechnet langes ä wie langes e (Mädel, Säbel, Schädel kommen bei Nebel). Haider-Reim unverändert (97,3 / 73,2 /
// 83,6 %); Assonanz 6 413 → 8 051 Paare, Gold-Anteil 5,8 → 5,6 %. Steckbrief-Anteile der Assonanz ändern sich (Bestand neu rechnen)
// 2026-11-16.3: Meine Laute (eigene Lauttafel aus dem Hörquiz, kern/meine-laute.mjs) und Laute als Reimmatrix-Wahl; Tafel „Beide“
// = Maximum aus Gedichten und Liedern (bin/pmi-beides-max.mjs); Reimsuche liest erfundene Wörter über das Vorbild mit gleicher
// Endung und Lautschrift direkt; Lautschrift je Wort (kern/lautschrift.mjs); Übersetzung (Lexikon des Macs, Deutsch–Russisch aus
// dem Wiktionary, kern/uebersetzung.mjs). Messung (Analyse, Reimstufen) wie 16.2
// 2026-11-16.4: Klangfarbe je Wort (kern/klangfarbe.mjs: zischend, hart mit halbem Knacklaut, weich, rau, dunkel, hell) für
// die additiven Pillen der Werkbank (Henry, Jörg). Messung (Analyse, Reimstufen) unverändert
// 2026-11-16.5: Klangfarbe im Bühnendeutsch: jedes r gerollt (Herz hɛrts, Wasser ˈvasər) – zählt zu „rau“
// 2026-11-17.1: Hörquiz „Meine Laute“ ohne Derb-Filter bei den Prüfwörtern (Jörg: derbe Wörter gehören dazu, nie zensieren)
// 2026-11-17.7: Klangketten tragen den Wortanfang (wort) – für den Alliterationspunkt vor dem Wort; Anlaut-Suche (kern/anlaut.mjs)
// 2026-11-17.8: Alliteration auch über kleine Wörter (du, dir, dein); unbetonte hängen sich leise an (leise: true)
// 2026-11-17.9: Assonanz auch über betonte kleine Wörter (am Ufer … du … die du)
// 2026-11-17.10: Zeileneinstieg (Anapher, Anfangsreim) als Klangkette 'einstieg'; Fluss ohne Parallelismen
// 2026-11-17.11: Fluss erkennt den Zeilensprung (enjambement)
// 2026-11-17.12: Schlagreim (z.schlag) – reimende Nachbarwörter, als Bogen unter den Binnenreimstrichen
// 2026-11-17.13: Mehrsilbige Reime (Multis) als Klangkette 'multi'
// 2026-11-17.14: Pause auch bei Gedankenstrich vor Satzzeichen (–. –,)
// 2026-11-17.15: Stammreime Russisch – je Wort nur eine Form auch bei gleicher Länge (самолёта / самолёты)
// 2026-11-17.17: Mehrsilbenreim auch mit einer Betonung und zwei gleichen Silben davor; Russisch: ɐ eigener Vokal (золотая / молодая)
// 18.11.2026, ohne neue Nummer: lexikon-mac.mjs und word-mac.mjs holen ihre Artikel in Stapeln und vorab (lexikonVorholen,
// wordVorholen), werkbank-*.mjs reichen das durch. Die Rechnung ist unverändert – eine neue Nummer ließe den KlangTresor
// seinen ganzen Bestand neu rechnen, ohne dass ein Wert sich ändert. Ebenso: reimpartner-ru.mjs und stammreime.mjs legen ihren
// fertig gerechneten russischen Wortbestand in der Ablage ab (zwischenspeicher/); an 20 Wörtern Zeichen für Zeichen gleich.
// Ebenso neu und ohne Wirkung auf die Analyse: redewendungen.mjs (Redewendungen und Sprichwörter zum Wort, nur Nachschlagen).
// Ebenso: grammreim-ru.mjs (grammatische Reime im Russischen, 18.11.2026) – der Server trägt das Merkmal an Zeile und
// Reimwort ein (reimGramm, gramm); die Analyse selbst rechnet es nicht und bleibt Zeichen für Zeichen gleich.
// 19.11.2026: grammreim-ru.mjs schlägt in ru/laut/formen-ru.sqlite nach (vollständige Formentafel), sonst wie zuvor.
// 2026-11-19.1: Stammreime (Klangketten im Blatt und Werkbank) verlangen neben gleichem Klang auch gleiche Schreibung der betonten
// Silbe vom Anlaut bis zum ersten Konsonanten (stammSchrift; gehn ≠ Gen); Klangfarbe zählt hartes russisches л (ɫ) als weich und
// ɜ als Mittelvokal. Neu ohne Wirkung auf die Zeilenanalyse: phonemstau.mjs (Flusskontrolle, eigene Schnittstelle).
// 2026-11-20.1: neu durchsicht.mjs – alle auffälligen Stellen eines Textes in einer Liste (zu voll, Atem, Hörfalle, Hebungsprall,
// Suno-Länge) und ihr Maß je 10 Zeilen für Vorlagen und eigenen Text. Ohne Wirkung auf die Zeilenanalyse: kein Bestand muss
// neu gerechnet werden.
// 23.11.2026, ohne neue Nummer: Naht für den KlangTresor – tonRu wohnt jetzt in russisch.mjs (reimpartner-ru.mjs reicht sie
// weiter); klangketten.mjs lädt wortfamilie.mjs nur, wenn sie da ist; lautschrift.mjs lädt node:sqlite nur, wenn es da ist, und
// nimmt ohne laut.sqlite die Aussprache der Analyse (ipaWort). Der schlanke Kern braucht dafür vier Dateien mehr
// (klangketten, fluss, bindestrich, lautschrift), keine Werkbank und keinen Schalter --experimental-sqlite. In der KlangFeder
// ist die Analyse Zeichen für Zeichen gleich (37 Lieder vorher/nachher verglichen).
// 2026-12-16.1: Kurzformen ohne Hochkomma (glühn, bemühn, spürn) bekommen die Lautschrift der vollen Form ohne das letzte Schwa, reimen
// also auf grün (reim-de.mjs; lautschrift.mjs zeigt dieselbe Aussprache). Klangketten: kein Abbruch mehr, wenn zwischen zwei
// vereinigten Bereichen eine Silbe ohne Lautschrift liegt (klangketten.mjs). Beides ändert die Zeilenanalyse, der Bestand ist neu zu
// rechnen. Ohne Wirkung auf die Analyse: Zeilenreime und Wortketten 3- bis 60-mal schneller (reimsuche.mjs, wortketten-en.mjs,
// wortketten-ru.mjs; 68 Trefferlisten vorher/nachher gleich), neu liedtext.mjs (Vorspann, Liedtext, Abspann). Die Wörterbücher und die
// Datenliste (laufzeitdaten.json) sind unverändert.
// 2026-12-16.2: Kleine Wörter am Zeilenanfang bekommen ihre eigene Aussprache statt der eines gleich geschriebenen Hauptworts: „Die“ war das
// englische die, „Es“ der Ton Es, „Seine“ der Fluss (reim-de.mjs). Wirkt auf Binnenreime am Zeilenanfang und auf die Hörfallen; in 276 eigenen
// Liedern ändert sich die Zeilenanalyse bei 8.
// 2026-12-16.3: Zeileneinstieg: Wiederholungen werden in voller Länge erkannt, auch ganze Zeilen aus einem Wort; ein gleicher Anfang nur aus
// kleinen Wörtern („und“, „wenn“) zählt erst ab drei Zeilen hintereinander. Neu am Einstieg: gleich (Wiederholung oder
// Anfangsreim). Reime, Hebungen und Silben bleiben unberührt.
export const KERN_VERSION = '2026-12-16.3';
