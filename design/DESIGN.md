# Reiseplakat

Gestaltung der Weboberfläche des Reiseplaners. Diese Datei beschreibt, was gilt, wenn jemand an `web/index.html` weiterbaut.

Aufbau und Regeln folgen dem Format der Designsysteme in [Open Design](https://github.com/nexu-io/open-design) (Apache-2.0). Ausgangspunkt war dort das System für Reiseportale: das Foto führt, die Bedienung tritt zurück, eine einzige Akzentfarbe, die Suche liegt als Karte auf dem Bild. Übernommen sind nur diese Grundsätze. Farben, Schriften, Zeichnungen und Code sind eigene Arbeit, Marken oder Bilder anderer Firmen kommen nicht vor.

## 1. Idee

Jedes Reiseziel bekommt sein Reiseplakat. Sobald ein Ziel im Feld „Nach“ steht, füllt dessen Foto den Kopf der Seite, mit dem Ortsnamen in großer Plakatschrift. Die Suche ist eine weiße Karte vor dem Plakat, die Ergebnisse sind Fahrkarten mit Abriss. Laut ist nur das Plakat, alles andere bleibt ruhig.

## 2. Farben

Alle Farben stehen als Variablen am Anfang des Stylesheets, jeweils für Tag und Nacht.

| Variable | Tag | Nacht | Bedeutung |
| --- | --- | --- | --- |
| `--grund` | `#e9eff0` | `#0d1a24` | Seitengrund |
| `--flaeche` | `#ffffff` | `#142532` | Karten, Fahrkarten |
| `--tinte` | `#10283a` | `#eaf1f4` | Text, gewählte Schalter |
| `--zinnober` | `#c93a22` | `#cf432a` | nur „Verbindungen suchen“, die laufende Suche und der Zug |
| `--dt` | `#1d5a9e` | `#82b4ee` | Deutschlandticket gilt, außerdem Links und Fokus |
| `--kauf` | `#f4b41a` | `#ffc83d` | hier kaufst du ein Ticket, bestes Angebot |
| `--flix` | `#3f7a12` | `#8fcb5a` | Fernbus und FlixTrain |
| `--flug` | `#6a55b0` | `#b19ded` | Flug |
| `--nachtzug` | `#35307a` | `#8f8be0` | Nachtzug |
| `--fehler` | `#a3123a` | `#ff93a4` | was schiefgeht: Fehler, Verspätung ab 5 min, Ausfall, Reisewarnung für ein ganzes Land |
| `--papier` | `#fff8ea` | gleich | Schrift auf Fotos |

Blau, Gelb, Grün und Violett haben feste Bedeutungen und dürfen nicht als Schmuck verwendet werden. Jedes Foto hat dazu eine eigene Plakatfarbe (`farbe` in `web/bilder/bilder.json`), die nur auf seinem Plakat und als Schleier über dem Foto auftaucht. Farbe steht nie allein: Verkehrsmittel und Ticketart stehen immer auch als Text da.

## 3. Schrift

- **Limelight** (`--plakat`): Ortsnamen, Überschrift der Ergebnisse, Name der App. Nie für Fließtext, Zahlen oder Knöpfe.
- **Barlow Condensed** (`--cond`): Zeiten, Preise, Überschriften in Karten.
- **Barlow** (`--text`): alles andere, normal 16 px.

Es gibt nur diese Größen: 13, 14, 15, 16, 18, 20, 23, 27, 33 und 40 px, dazu die großen Ortsnamen auf Plakaten. Was dazwischen liegt, kommt auf die nächste Stufe.

Alle Schriften liegen in `web/fonts/` (SIL Open Font License) und werden nicht aus dem Netz geladen. Lange Ortsnamen verkleinert `nameAnpassen()`, sehr lange brechen um.

## 4. Abstand und Form

Raster von 4 px. Ecken 8 px bei Karten, 5 px bei Feldern und Knöpfen, sonst eckig. Schatten hat nur, was wirklich vor etwas anderem liegt: Suchkarte, Auswahllisten, Einstellungen. Das Plakat hat rundum einen schmalen Rand, wie ein Druck im Rahmen.

## 5. Aufbau

- Das Plakat richtet sich nach der Fensterhöhe (`--sicht`), damit „Verbindungen suchen“ ab 1001 px Breite immer ohne Scrollen zu sehen ist. Ändert sich die Höhe der Suchkarte, muss `--karte` angepasst werden (einmal normal, einmal für Fenster bis 820 px Höhe).
- **Start:** Plakat, Suchkarte, Plakatwand „Mit dem Deutschlandticket“, Erklärung des Umsteige-Tricks, Plakatwand „Weiter weg“.
- **Ergebnisse:** niedrigeres Plakat, die Suchkarte schrumpft auf die Suchzeile, links die Filter (ab 1001 px Breite fest daneben), rechts die drei besten Fahrten als Sortierung, darunter die Fahrkarten. Nach den besten drei steht eine Trennzeile, die sagt, wonach der Rest sortiert ist.
- **„Wohin für wenig Geld?“** braucht nur den Startort. Solange es offen ist, macht der Rest der Suchkarte Platz.
- Breiten: 1100, 1000, 800, 700 und 420 px. Geprüft wird von 320 bis 1440 px, waagerechtes Scrollen gibt es nirgends.

## 6. Bausteine

- **Plakat:** Foto, Schleier in der Plakatfarbe, Ortsname, Bildnachweis. Der Nachweis nennt immer das Motiv, damit bei Zielen ohne eigenes Foto klar ist, was man sieht.
- **Fahrkarte:** Zeiten, Streckenband, Preis auf dem Abriss. Der Abriss der besten Verbindung ist gelb, bei 0 € blau. Fahrten mit gleicher Strecke und gleichem Preis stehen in einer Karte, die Abfahrten darunter lassen sich umschalten. Höchstens ein Wort als Auszeichnung („Am günstigsten“, „Am schnellsten“). Geschätzte Preise beginnen mit „ca.“. Sind beide Enden gleich, steht nur eine Zahl da (`vonBis`).
- **Kaufzeile** (`kaufZeile`): Kauft man genau ein Ticket und der Rest geht mit dem D-Ticket, steht das schon auf der zugeklappten Karte: „Kaufen: Duisburg bis München, Rest mit D-Ticket“. Das Quadrat davor hat die Farbe des Tickets. Die Zeile ersetzt dort die Reiseart („Bahn + D-Ticket“).
- **Stationsnamen** (`namenEntwirren`): immer eine Zeile, immer in Fahrtrichtung. Wird es eng, rücken sie zur Seite, dann fällt „Hbf“ weg, zuletzt ein Halt in der Mitte.
- **Suchzeile:** Nach dem Start der Suche steht statt des Formulars nur Strecke, Tag, Zeit und Personen da. „Suche ändern“ öffnet das Formular (`body.formular-offen`), „Zuklappen“ schließt es. Fehlt eine Angabe, bleibt es offen.
- **Angaben am Handy:** Zeiten, Personen, BahnCard und Gepäck stehen bis 700 px in einer Zeile („Ab 5 Uhr, 1 Person, keine BahnCard“) und klappen beim Antippen auf. Das Deutschlandticket bleibt immer sichtbar.
- **Streckenband:** ein Abschnitt je Fahrt, Farbe nach Ticket. Die Bänder einer Liste haben denselben Maßstab: Die längste Fahrt füllt die Breite, kürzere enden früher (`bandAnteil`, mindestens 46 %, am Handy 62 %). So sieht man vor dem Lesen, was schnell geht.
- **Fähre:** gelb wie jedes Ticket, das man kauft, dazu eine Welle im Band (`.faehre`). Eine fünfte Farbe wäre neben Blau und Violett bei Farbsehschwäche nicht zu unterscheiden.
- **Echtzeit:** Das Gleis steht als kleines Schild hinter dem Zug. Verspätung heißt „12 min später, geplant 05:55“, rot erst ab 5 min. Beginnt der Zug am Einstiegsbahnhof, steht dort „startet hier, steht oft schon früher bereit“, ausgeschrieben, weil es am Handy keinen Tooltip gibt. Kommt die ganze Reise 5 min oder mehr zu spät an, steht das schon auf der zugeklappten Karte. Was ausfällt, steht immer ganz unten, durchgestrichen, mit grauem Band und „Fällt aus“ statt Preis, ohne Knopf zum Kaufen. Es zählt nirgends als günstigster Preis.
- **Alter der Preise** (`preisStandZeile`, `standSatz`): Unter dem Kaufknopf steht von wann der Preis ist („Preis von Flixbus, 14:32 Uhr.“). Beim Aufklappen fragt die App Flixbus oder Kiwi neu, wenn er älter als 5 min ist. Ein neuer Preis steht fett auf dem Abriss, darunter „vorher 27,38 €“. Die offene Karte bleibt dabei an ihrem Platz und rückt erst beim Zuklappen dorthin, wo ihr Preis hingehört. „Nicht buchbar“ sieht aus wie „Fällt aus“ und steht ganz unten. Durchgestrichen sind die Zeiten dabei nicht, der Bus fährt ja vielleicht. Bei „Hin und zurück“ und mit Unterkunft zählt so eine Fahrt nie in der Summe: Die nächste passende rückt nach, und unter der Summe steht warum. Über der Liste nennt der Satz die Uhrzeit des ältesten Preises, ab 20 min mit „Neu suchen“. Kein Gelb dafür: Es fehlt kein Ergebnis. Bahnpreise sind Schätzungen: Über der Liste steht, wie viele Züge günstiger sein könnten als das billigste Ticket mit echtem Preis (`preisVergleich`), mit dem Weg zu bahn.de.
- **Knapper Umstieg:** ein grauer Hinweis auf der Karte, die Erklärung steht nur einmal, im Schritt: Minuten, von welchem Gleis zu welchem, und wie oft der Zug davor laut DB-Statistik zu spät kommt.
- **Neuer Tag:** Beginnt unterwegs ein neuer Tag, steht das Datum als eigene Zeile über den Zügen, nicht als „(+1)“ hinter jeder Uhrzeit.
- **Schalter:** gewählt heißt überall dunkle Fläche mit Häkchen innen, nie über den Rand hinaus (`--gedrueckt` oder `--tinte`), bei Tagen, Arten, Fahrten und Zielen auf der Karte. Blau bleibt Links und Fokus, Gelb bleibt der beste Preis.
- **Sortierung:** drei Felder „Am günstigsten“, „Beste Mischung“, „Am schnellsten“, jedes mit Preis und Dauer seiner besten Fahrt. „Beste Mischung“ zeigt zuerst je Reiseart die beste. Die Liste beginnt mit 10 Karten.
- **Buchen-Knopf:** einer je Fahrkarte, in der Farbe des Tickets, das man kauft. Alle anderen Links daneben sind Textlinks mit „↗“.
- **Reiseart:** eine Wahl aus „Nur hin“, „Hin & zurück“, „Rundreise“. Felder, die zur gewählten Reiseart nicht gehören, verschwinden.
- **Merkzeile:** Beim Scrollen durch die Ergebnisse steht oben, welche Reise man sieht und bei Hin und zurück die Summe, mit „Suche ändern“ zurück zum Formular.
- **Felder:** Beschriftung steht über dem Feld. Längere Erklärungen klappen unter „So wird gesucht“ auf, Fehler stehen rot direkt unter den Feldern. Die Eingabetaste nimmt den ersten Ortsvorschlag, danach geht es im nächsten Feld weiter.
- **Hinweise:** Gelb ist nur, was Ergebnisse kostet (Dienst weg, Kontakt fehlt). Alles andere ist neutral, mehrere Hinweise klappen zusammen.
- **Ausweis und Reisewarnung** (`reisehinweisZeigen`): Bei Zielen im Ausland steht über den Ergebnissen eine Zeile mit der Antwort („Personalausweis reicht.“), der amtliche Text klappt auf, immer mit Quelle und Stand. Gelb wird sie nur, wenn das Auswärtige Amt warnt. Die Zeile ist da, bevor der Text kommt, damit nichts unter die Merkzeile rutscht. Auf der Preiskarte und in der Zielliste steht ein Dreieck mit „Auswärtiges Amt: …“. Gilt die Warnung für das ganze Land, ist es rot, und das Ziel ist nie das gelbe oder das vorausgewählte.
- **Einstellungen:** speichern sich selbst, „Fertig“ schließt nur. Je Reiter höchstens eine Handvoll Felder, der Rest steht unter „Für Fortgeschrittene“ mit der Zahl der geänderten Werte.
- **Preiskarte** (`preiskarte(d)`): Bei „Wohin für wenig Geld?“ steht jedes Ziel mit seinem Preis an seinem Ort, daneben das gewählte als kleines Plakat mit „Diese Reise suchen“. Gelb ist nur das billigste. Schilder bekommen der Reihe nach vom billigsten an Platz: erst Stadt und Preis, sonst nur der Preis, sonst der Punkt. Liegen Ziele zu dicht, steht nur das billigste da, die anderen erscheinen beim Vergrößern. Unten links steht, wie viele man sieht. Beim Deutschlandticket steht die Fahrzeit statt „0 €“, Flixbus-Preise sind auf ganze Euro aufgerundet und heißen „ab“. Die Karte selbst ist nur ein heller Grund ohne Namen, damit die Preise führen. Am Handy beginnt sie bei den 24 billigsten.
- **Zielliste:** unter der Karte flache Zeilen mit kleinem Foto oder Anfangsbuchstaben, Stadt, Fahrt und Preis. Was für alle gleich ist („hin und zurück“, „0 €“), steht einmal im Titel. Die ganze Zeile startet die Suche. Flixbus-Ziele in Deutschland bis 100 km Luftlinie sind mit Deutschlandticket eingeklappt.
- **Reise als Kette** (`reiseKette`): Über Hin & zurück und Rundreise steht die ganze Reise als Reihe aus Verkehrsmittel, Preis und Ziel, rechts die Summe. Nur in der Summe klappen die geänderten Ziffern um. In Listen klappt nichts, das hält beim Lesen auf.
- **Weicher Rand** (`weicherRand(box)`): Was seitlich weitergeht, läuft am Rand aus, nur auf der Seite, auf der noch etwas kommt.
- **Rückgängig** (`mitRueckgaengig`): Löschen fragt nicht nach. Der Eintrag verschwindet sofort, acht Sekunden lang steht unten „Rückgängig“, erst danach wird wirklich gelöscht. Maus oder Fokus auf dem Hinweis hält die Zeit an, Escape schließt ihn.
- **Preiskalender:** eine Farbe in drei Stärken (Flug violett, Bus grün), das billigste Drittel am kräftigsten. Nur der billigste Tag ist gelb.
- **Filter:** bis 1000 px Breite ein Knopf im Kopf der Ergebnisse, mit der Zahl der aktiven Filter. Ohne Treffer gibt es keine Filter, sondern Knöpfe, die weiterhelfen.
- **Leere Ergebnisse:** Der Text nennt den echten Grund (Angabe fehlt, Dienst weg, nichts gefunden, Auswahl zu eng) und hat einen Knopf, der direkt weiterhilft.
- **Laufende Suche:** flache Berglandschaft mit rotem Zug, darunter die Schritte und „Suche abbrechen“.
- **Preis je Woche:** Bei „Langen Zeitraum durchsuchen“ gibt es eine Säule je Woche, immer ab 0 €, in `--flug`. Nur der günstigste Preis ist `--kauf` und beschriftet, alle anderen stehen in der Zeile darunter, sobald man die Säule wählt. „–“ heißt kein Flug gefunden, ein Punkt heißt noch nicht geprüft. Dieselben Zahlen stehen als Liste darunter.
- **Feste Tage oder Zeitraum:** Unter der Wahl steht immer ein Satz, der mit „Gesucht wird“ oder „Gesucht werden“ beginnt und die Tage nennt. Bei mehr als 28 Nächten am Stück bietet die Seite an, den ganzen Zeitraum zu durchsuchen.
- **Google-Suchen:** Die Zahl steht immer oben im Kopf, auch am Handy (dort nur Ring und Zahl). Der Ring leert sich mit dem Kontingent, ab 20 wird der Knopf gelb. Der Klick erklärt, was zählt und wann es wieder voll ist.

Geprüft wird mit axe-core nach WCAG 2.2 AA, in Tag und Nacht, auf Start, Ergebnissen und Einstellungen. Stand 23.12.2026: keine Verstöße.

## 7. Bewegung

140 ms für Rückmeldungen, 220 ms für Einblendungen, 500 ms für den Wechsel des Plakats. Dauerhaft bewegt sich nur die Szene der laufenden Suche. Bei „weniger Bewegung“ im Betriebssystem steht alles still.

## 8. Text

Deutsch, Du-Form, ganze Sätze ohne Werbung. Ein Knopf sagt, was er tut, und heißt überall gleich. Fehlermeldungen sagen, was los ist und was man tun kann.

## 9. Nicht so

- Keine Farbverläufe als Schmuck, keine Karten in Karten, keine Großbuchstaben als Etiketten.
- Keine Schriften, Bilder oder Skripte von fremden Servern (die Sicherheitsregel der Seite lässt sie auch nicht zu). Ausnahme sind Fotos von Unterkünften in den Suchergebnissen.
- Keine Bilder von Pinterest, Google oder Bildagenturen. Pinterest taugt für Ideen, die Rechte liegen bei den Fotografen.

## Neues Stadtfoto aufnehmen

1. Foto mit freier Lizenz suchen, am besten auf [Wikimedia Commons](https://commons.wikimedia.org). Es muss CC0, CC BY, CC BY-SA oder gemeinfrei sein. „NC“ (nicht kommerziell) und „ND“ (keine Bearbeitung) gehen nicht.
2. Zwei Fassungen als WebP ablegen: `web/bilder/<id>-gross.webp` (1600 px breit, höchstens etwa 350 KB) und `web/bilder/<id>-klein.webp` (480 × 640 px).
3. Eintrag in `web/bilder/bilder.json` ergänzen. `dt` heißt „mit dem Deutschlandticket erreichbar“, `fokus` ist die wichtige Stelle im Bild in Prozent, `namen` sind andere Schreibweisen, `nicht` schließt gleichnamige Orte aus.
4. Zeile in `web/bilder/BILDNACHWEIS.md` ergänzen und `npm test` laufen lassen. Der Test prüft Dateien, Lizenz und Nachweis.

## Bedienen ohne Maus, Zahlen eingeben

- Viele gleiche Knöpfe nebeneinander (Tagesleiste, Preiskalender) sind zusammen ein Tab-Stopp. Dafür gibt es `pfeilTasten(box, knoepfe)`: Pfeile gehen von Tag zu Tag und von Woche zu Woche.
- Wird ein Bereich neu gezeichnet, bleibt der Fokus auf demselben Knopf: in den Ergebnissen über `mitFokus` und `data-fokus`, in der Tagesleiste über `data-tag`.
- Felder für Geld und Kommazahlen bekommen `kommaFeld` und werden mit `zahlAus` gelesen. Kein `<input type="number">` dafür: englische Browser verschlucken dort das Komma, aus 17,99 wird 1799.
