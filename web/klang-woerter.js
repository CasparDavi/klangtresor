/* KlangTresor · Copyright (c) 2026 Caspar_D · MIT, siehe LICENSE */
/* DIE WÖRTER DER KLANG-ETIKETTEN — eine Tabelle für bin/karte.js und die Seite.

   Das Musikstil-Modell (Jamendo-Etiketten) liefert englische Etiketten:
   electronic, energetic, relaxing, love … bin/karte.js setzt daraus die
   deutschen Gruppennamen („Metal · Elektronik — energisch“) und die
   Genre-, Stimmungs- und Instrumentwörter im Steckbrief. Diese Namen
   stehen so in library/karte.json und sind dort Schlüssel (Farben,
   Zoom, Vergleiche) — sie bleiben deutsch.

   Für die englische Oberfläche geht die Seite denselben Weg zurück: aus
   dem deutschen Wort wird wieder das Etikett des Modells. Nicht neu
   übersetzt, nur die Schreibweise für die Anzeige angeglichen: Genres
   groß wie im Deutschen (Electronic, Rock), zusammengeschriebene
   Etiketten wieder getrennt (hiphop → Hip-Hop, easylistening → Easy
   Listening), Stimmungen und Instrumente klein (energetic, relaxing,
   love, acoustic guitar). Eine Tabelle, damit Hin- und Rückweg nie
   auseinanderlaufen.

   Zeile: [Etikett des Modells, deutsch, englische Anzeige, Art]
   Art: g = Genre, s = Stimmung/Thema, i = Instrument, v = Gesang (nur Sunos Etiketten). */
(function (wurzel) {
  'use strict';
  const KLANG_WOERTER = [
    ['rock', 'Rock', 'Rock', 'g'], ['metal', 'Metal', 'Metal', 'g'], ['pop', 'Pop', 'Pop', 'g'],
    ['electronic', 'Elektronik', 'Electronic', 'g'], ['alternative', 'Alternative', 'Alternative', 'g'], ['folk', 'Folk', 'Folk', 'g'],
    ['hiphop', 'Hip-Hop', 'Hip-Hop', 'g'], ['rap', 'Rap', 'Rap', 'g'], ['jazz', 'Jazz', 'Jazz', 'g'],
    ['classical', 'Klassik', 'Classical', 'g'], ['ambient', 'Ambient', 'Ambient', 'g'], ['soundtrack', 'Soundtrack', 'Soundtrack', 'g'],
    ['chanson', 'Chanson', 'Chanson', 'g'], ['country', 'Country', 'Country', 'g'], ['blues', 'Blues', 'Blues', 'g'],
    ['reggae', 'Reggae', 'Reggae', 'g'], ['punkrock', 'Punkrock', 'Punk Rock', 'g'], ['hardrock', 'Hardrock', 'Hard Rock', 'g'],
    ['heavymetal', 'Heavy Metal', 'Heavy Metal', 'g'], ['singersongwriter', 'Singer-Songwriter', 'Singer-Songwriter', 'g'],
    ['easylistening', 'Easy Listening', 'Easy Listening', 'g'], ['newage', 'New Age', 'New Age', 'g'],
    ['world', 'Weltmusik', 'World', 'g'], ['latin', 'Latin', 'Latin', 'g'], ['funk', 'Funk', 'Funk', 'g'], ['soul', 'Soul', 'Soul', 'g'],
    ['dance', 'Dance', 'Dance', 'g'], ['techno', 'Techno', 'Techno', 'g'], ['house', 'House', 'House', 'g'],
    ['trance', 'Trance', 'Trance', 'g'], ['orchestral', 'Orchestral', 'Orchestral', 'g'], ['instrumentalpop', 'Instrumental-Pop', 'Instrumental Pop', 'g'],
    ['poprock', 'Poprock', 'Pop Rock', 'g'], ['indie', 'Indie', 'Indie', 'g'], ['experimental', 'Experimentell', 'Experimental', 'g'],
    ['atmospheric', 'atmosphärisch', 'Atmospheric', 'g'], ['electropop', 'Electropop', 'Electropop', 'g'],
    ['acousticguitar', 'Akustikgitarre', 'acoustic guitar', 'i'],
    ['energetic', 'energisch', 'energetic', 's'], ['happy', 'fröhlich', 'happy', 's'], ['heavy', 'schwer', 'heavy', 's'],
    ['love', 'Liebe', 'love', 's'], ['epic', 'episch', 'epic', 's'], ['sad', 'traurig', 'sad', 's'], ['dark', 'dunkel', 'dark', 's'],
    ['melancholic', 'melancholisch', 'melancholic', 's'], ['relaxing', 'entspannt', 'relaxing', 's'], ['calm', 'ruhig', 'calm', 's'],
    ['emotional', 'emotional', 'emotional', 's'], ['dramatic', 'dramatisch', 'dramatic', 's'], ['romantic', 'romantisch', 'romantic', 's'],
    ['uplifting', 'aufbauend', 'uplifting', 's'], ['hopeful', 'hoffnungsvoll', 'hopeful', 's'], ['powerful', 'kraftvoll', 'powerful', 's'],
    ['fun', 'Spaß', 'fun', 's'], ['dream', 'Traum', 'dream', 's'], ['film', 'Film', 'film', 's'], ['meditative', 'meditativ', 'meditative', 's'],
    ['melodic', 'melodisch', 'melodic', 's'], ['slow', 'langsam', 'slow', 's'], ['fast', 'schnell', 'fast', 's'], ['soft', 'sanft', 'soft', 's'],
    ['deep', 'tief', 'deep', 's'], ['groovy', 'groovig', 'groovy', 's'], ['inspiring', 'inspirierend', 'inspiring', 's'],
    ['motivational', 'motivierend', 'motivational', 's'], ['upbeat', 'beschwingt', 'upbeat', 's'], ['positive', 'positiv', 'positive', 's'],
    ['party', 'Party', 'party', 's'], ['summer', 'Sommer', 'summer', 's'], ['nature', 'Natur', 'nature', 's'],
    ['christmas', 'Weihnachten', 'christmas', 's'], ['children', 'Kinder', 'children', 's'],
    ['drums', 'Schlagzeug', 'drums', 'i'], ['bass', 'Bass', 'bass', 'i'], ['electricguitar', 'E-Gitarre', 'electric guitar', 'i'],
    ['guitar', 'Gitarre', 'guitar', 'i'], ['piano', 'Klavier', 'piano', 'i'], ['synthesizer', 'Synthesizer', 'synthesizer', 'i'],
    ['voice', 'Stimme', 'voice', 'i'], ['strings', 'Streicher', 'strings', 'i'], ['violin', 'Geige', 'violin', 'i'],
    ['keyboard', 'Keyboard', 'keyboard', 'i'], ['orchestra', 'Orchester', 'orchestra', 'i'], ['acousticbassguitar', 'Akustikbass', 'acoustic bass guitar', 'i'],
    ['drummachine', 'Drumcomputer', 'drum machine', 'i'], ['computer', 'Computer', 'computer', 'i'], ['beat', 'Beat', 'beat', 'i'],
    ['pad', 'Flächen', 'pad', 'i'], ['percussion', 'Perkussion', 'percussion', 'i'], ['accordion', 'Akkordeon', 'accordion', 'i'],
    ['cello', 'Cello', 'cello', 'i'], ['flute', 'Flöte', 'flute', 'i'], ['trumpet', 'Trompete', 'trumpet', 'i'],
    ['saxophone', 'Saxofon', 'saxophone', 'i'], ['organ', 'Orgel', 'organ', 'i'], ['brass', 'Bläser', 'brass', 'i'], ['choir', 'Chor', 'choir', 'i'],
    /* SUNOS KLANG-ETIKETTEN (21.12.2026, Sunos Klang-Raum aus /v0/audio/{id}/analysis, bin/suno-analyse.js).
       Wo Suno dasselbe meint wie das Musikstil-Modell, dasselbe deutsche Wort und dieselbe englische Anzeige -
       sonst liefe der Rueckweg fuer die englische Oberflaeche auseinander. Art v = Gesang (neu, nur bei Suno). */
    ['afro_house', 'Afro House', 'Afro House', 'g'], ['afro_tech', 'Afro Tech', 'Afro Tech', 'g'], ['bossa_nova', 'Bossa Nova', 'Bossa Nova', 'g'],
    ['brazilian_popular', 'Brasilianischer Pop', 'Brazilian Popular', 'g'], ['budots', 'Budots', 'Budots', 'g'], ['chillstep', 'Chillstep', 'Chillstep', 'g'],
    ['chillwave', 'Chillwave', 'Chillwave', 'g'], ['cool_jazz', 'Cool Jazz', 'Cool Jazz', 'g'], ['dark_ambient', 'Dark Ambient', 'Dark Ambient', 'g'],
    ['darkwave', 'Darkwave', 'Darkwave', 'g'], ['deep_house', 'Deep House', 'Deep House', 'g'], ['disco', 'Disco', 'Disco', 'g'],
    ['disco_polo', 'Disco Polo', 'Disco Polo', 'g'], ['edm', 'EDM', 'EDM', 'g'], ['eurodance', 'Eurodance', 'Eurodance', 'g'],
    ['festival_edm', 'Festival-EDM', 'Festival EDM', 'g'], ['future_bass', 'Future Bass', 'Future Bass', 'g'], ['gospel', 'Gospel', 'Gospel', 'g'],
    ['gothic_rock', 'Gothic Rock', 'Gothic Rock', 'g'], ['hard_dance', 'Hard Dance', 'Hard Dance', 'g'], ['hardbass', 'Hardbass', 'Hardbass', 'g'],
    ['hip_hop', 'Hip-Hop', 'Hip-Hop', 'g'], ['indie_dance', 'Indie Dance', 'Indie Dance', 'g'], ['industrial_metal', 'Industrial Metal', 'Industrial Metal', 'g'],
    ['italo_disco', 'Italo Disco', 'Italo Disco', 'g'], ['melodic_techno', 'Melodic Techno', 'Melodic Techno', 'g'], ['metalcore', 'Metalcore', 'Metalcore', 'g'],
    ['musical_theatre', 'Musical', 'Musical Theatre', 'g'], ['nu_metal', 'Nu Metal', 'Nu Metal', 'g'], ['organic_house', 'Organic House', 'Organic House', 'g'],
    ['pop_punk', 'Pop-Punk', 'Pop Punk', 'g'], ['pop_rock', 'Poprock', 'Pop Rock', 'g'], ['power_metal', 'Power Metal', 'Power Metal', 'g'],
    ['progressive_house', 'Progressive House', 'Progressive House', 'g'], ['punk', 'Punk', 'Punk', 'g'], ['rnb', 'R&B', 'R&B', 'g'],
    ['russian_chanson', 'Russischer Chanson', 'Russian Chanson', 'g'], ['samba', 'Samba', 'Samba', 'g'], ['singer_songwriter', 'Singer-Songwriter', 'Singer-Songwriter', 'g'],
    ['smooth_jazz', 'Smooth Jazz', 'Smooth Jazz', 'g'], ['synthpop', 'Synthpop', 'Synthpop', 'g'], ['synthwave', 'Synthwave', 'Synthwave', 'g'],
    ['tango', 'Tango', 'Tango', 'g'], ['tech_house', 'Tech House', 'Tech House', 'g'], ['trap_metal', 'Trap Metal', 'Trap Metal', 'g'],
    ['trip_hop', 'Trip-Hop', 'Trip-Hop', 'g'], ['trot', 'Trot', 'Trot', 'g'], ['western_classical', 'Klassik', 'Classical', 'g'],
    ['aggressive', 'aggressiv', 'aggressive', 's'], ['calm_peaceful', 'ruhig', 'calm', 's'], ['dark_ominous', 'düster', 'dark, ominous', 's'],
    ['dreamy_ethereal', 'verträumt', 'dreamy', 's'], ['mysterious', 'geheimnisvoll', 'mysterious', 's'], ['sad_melancholic', 'melancholisch', 'melancholic', 's'],
    ['soulful', 'gefühlvoll', 'soulful', 's'],
    ['bass_drum', 'Große Trommel', 'bass drum', 'i'], ['bass_instrument', 'Bass', 'bass', 'i'], ['bodhran', 'Bodhrán', 'bodhrán', 'i'],
    ['bowed_string_family', 'Streicher', 'strings', 'i'], ['brass_family', 'Bläser', 'brass', 'i'], ['drum_kit', 'Schlagzeug', 'drums', 'i'],
    ['duduk', 'Duduk', 'duduk', 'i'], ['flugelhorn', 'Flügelhorn', 'flugelhorn', 'i'], ['kaval', 'Kaval', 'kaval', 'i'],
    ['keyboard_family', 'Tasteninstrumente', 'keyboards', 'i'], ['percussion_family', 'Perkussion', 'percussion', 'i'],
    ['plucked_string_family', 'Zupfinstrumente', 'plucked strings', 'i'], ['shofar', 'Schofar', 'shofar', 'i'], ['woodwind_family', 'Holzbläser', 'woodwinds', 'i'],
    ['backing_vocals', 'Begleitgesang', 'backing vocals', 'v'], ['belting', 'Belting', 'belting', 'v'], ['breathy', 'gehaucht', 'breathy', 'v'],
    ['call_and_response', 'Wechselgesang', 'call and response', 'v'], ['chant', 'Chant', 'chant', 'v'], ['distorted_vocals', 'verzerrter Gesang', 'distorted vocals', 'v'],
    ['falsetto', 'Falsett', 'falsetto', 'v'], ['harsh_vocals', 'Schreigesang', 'harsh vocals', 'v'], ['low_register', 'tiefe Lage', 'low register', 'v'],
    ['melismatic', 'melismatisch', 'melismatic', 'v'], ['nasal_twang', 'näselnd', 'nasal twang', 'v'], ['operatic', 'opernhaft', 'operatic', 'v'],
    ['rap_delivery', 'Rap-Vortrag', 'rap delivery', 'v'], ['raspy', 'rau', 'raspy', 'v'], ['singing', 'Gesang', 'singing', 'v'],
    ['smooth', 'weich', 'smooth', 'v'], ['soft_delivery', 'sanft vorgetragen', 'soft delivery', 'v'], ['vibrato', 'Vibrato', 'vibrato', 'v'],
    ['wordless', 'ohne Worte', 'wordless', 'v'],
  ];
  if (typeof module === 'object' && module.exports) module.exports = KLANG_WOERTER;
  else wurzel.KLANG_WOERTER = KLANG_WOERTER;
})(typeof window !== 'undefined' ? window : globalThis);
