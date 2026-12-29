# Reiseplaner – Bahn, Flixbus und Flug mit Deutschlandticket-Trick

Vergleicht Verbindungen von A nach B über alle Verkehrsmittel und rechnet dein **Deutschlandticket** mit ein.
Der Kern ist der **Split**: Bis zu einem anderen Bahnhof fährst du mit dem D-Ticket im Nahverkehr, kaufst nur
dort ein Fernverkehrsticket (z. B. Köln → Augsburg statt Duisburg → München) und fährst den Rest wieder mit D-Ticket.

## Schnellstart unter Windows

**Am einfachsten:** `Reiseplaner.exe` in einen Ordner legen und doppelklicken (kein Node nötig). Deine Einstellungen
(`reise.config.json`), die optionalen Schlüssel (`.env`) und der Zwischenspeicher (`.cache/`) liegen im selben Ordner wie die exe.
Warnt Windows beim ersten Start, auf „Weitere Informationen → Trotzdem ausführen“ klicken.

Alternativ mit Node.js:

1. Node.js installieren (LTS-Version von https://nodejs.org), falls noch nicht vorhanden.
2. Den Ordner entpacken und **▶ REISEPLANER STARTEN.bat** doppelklicken. Beim ersten Start werden die Pakete installiert, danach öffnet sich der Browser mit der Oberfläche (http://localhost:3456).
3. Von, Nach, Reisetage und Grenzen eingeben, **Verbindungen suchen**. Das Fenster mit dem schwarzen Konsolenfenster offen lassen, solange du suchst.

**Demo-starten.bat** öffnet dieselbe Oberfläche mit ausgedachten Bahnpreisen, falls du nur die Bedienung ausprobieren willst.

Auf Mac/Linux: `npm install` und dann `npm start` (oder `npm run demo`).

## Weitergeben an Freunde

Am einfachsten gibst du `Reiseplaner-zum-Weitergeben.zip` weiter. Darin sind die exe, die Startdatei
und eine `ANLEITUNG.txt` in einfachem Deutsch. Deine `.env`, deine `reise.config.json`, deine `alarme.json` und der Ordner `.cache`
bleiben bei dir, sie sind weder in den ZIPs noch in der exe. Beim ersten Start fragt der Reiseplaner nach Startort (auch über den
Standort), Deutschlandticket und Kontaktangabe. Wer den Reiseplaner neu bekommt, braucht:

1. Windows und einen Browser (Chrome, Edge oder Firefox). Die exe in einen eigenen Ordner legen und doppelklicken.
2. Unter **Einstellungen → Zugänge** die eigene E-Mail als Kontaktangabe eintragen. Das verlangt Transitous, das ist Pflicht.
3. Optional die eigenen kostenlosen Schlüssel für SerpApi und Travelpayouts eintragen. Ohne sie gibt es Bahn, Bus und Flüge
   über Kiwi trotzdem. Es fehlen dann nur Google Flights, Unterkünfte und der Tipp zu billigeren Tagen.

Bitte keine eigenen Schlüssel weitergeben, jeder braucht sein eigenes Konto mit eigenem Kontingent.

## Auf dem Handy bedienen

Oben rechts auf „Aufs Handy“ klicken und den Schalter einschalten (von Haus aus aus). Der QR-Code enthält die Adresse dieses PCs im WLAN und einen zufälligen Zugangscode, z. B. `http://192.168.178.20:3457/?k=…`. Der zweite Zugang (Port 3457, `REISE_HANDY_PORT`) nimmt nur Geräte aus privaten Netzen an, nur über diese Adresse und nur mit dem Code (danach ein Cookie). Zehn falsche Versuche sperren die Adresse für zehn Minuten. Vom Handy aus sind Schlüssel, Kontaktangabe, der Handy-Schalter und „Zwischenspeicher leeren“ gesperrt. Es gibt kein Portfreigeben und keinen Tunnel. „Neuen Code erzeugen“ macht alte Links ungültig. Zustand und Code stehen in `handy.json` neben dem Programm.

## Echte DB-Preise: von Hand eintragen

Die DB sperrt seit Juli 2026 automatische Preisabfragen, und der Reiseplaner fragt die DB auch nicht mehr selbst. Er holt die
Fahrpläne von Transitous und zeigt bei der DB „Preis prüfen“ mit einer Schätzung. Den echten Preis trägst du selbst ein:

Auf „Preis … auf bahn.de“ klicken, den Preis dort ablesen und bei der Verbindung unter
**Preis von bahn.de eintragen** eingeben. Das Feld wartet schon, wenn du von bahn.de zurückkommst. Bei mehreren Reisenden den Gesamtpreis eintragen, der Reiseplaner teilt ihn. Der neueste Eintrag gilt,
löschen geht mit „Eintrag löschen“. Sparpreise ändern sich: Auf der Fahrkarte steht, wann du den Preis
eingetragen hast, nach einem Tag kommt ein Hinweis dazu, nach 3 Tagen gilt wieder die Schätzung (dein Preis geht in sie ein).

**Browser-Helfer:** Es gibt zusätzlich eine private Browser-Erweiterung, die angezeigte Preise übernimmt. Sie ist nicht Teil dieses Repos,
weil die Nutzungsbedingungen von bahn.de automatisches Auslesen verbieten. Hinweise in der Oberfläche auf den Helfer kannst du ignorieren.

## Wie aktuell sind die Preise?

| Preis | Alter bei einer neuen Suche | vor dem Buchen |
|---|---|---|
| Flixbus, FlixTrain | höchstens 10 Minuten | wird beim Aufklappen der Fahrkarte neu geprüft |
| Flüge von Kiwi.com | höchstens 10 Minuten | wird beim Aufklappen der Fahrkarte neu geprüft |
| Flüge von Google (SerpApi) | höchstens 12 Stunden, weil jede Abfrage Kontingent kostet | Uhrzeit steht dabei, auf Google Flights nachsehen |
| Fähren | höchstens 15 Minuten | auf Ferryhopper nachsehen |
| Unterkünfte (SerpApi) | 24 Stunden, einstellbar ab 12 | beim Anbieter nachsehen |
| DB | geschätzt („ca.“) | auf bahn.de nachsehen und eintragen |

Beim Aufklappen fragt die App nach, wenn der Preis älter als 5 Minuten ist („Nochmal prüfen“ geht jederzeit). Hat sich der Preis geändert,
stehen der neue und der alte da. Bietet Flixbus oder Kiwi die Fahrt nicht mehr an, rutscht sie ans Ende der Liste.
Antwortet ein Anbieter bei der Suche nicht, nimmt die App seinen letzten Preis, wenn er höchstens 6 Stunden alt ist, und zeigt dessen Uhrzeit.
Preiskalender, „Wohin für wenig Geld?“ und „Langen Zeitraum durchsuchen“ dürfen bis zu 3 Stunden alt sein, weil sie viele Tage auf einmal abfragen. „Stand“ nennt dort den ältesten Preis.

**Ist der günstigste Preis wirklich der günstigste?** Verglichen werden echte Preise von Flixbus, Kiwi, Google und Fähren mit geschätzten Bahnpreisen.
Könnte ein Zug laut Schätzung billiger sein als das günstigste Ticket mit echtem Preis, steht das über der Liste, zusammen mit den Links zu bahn.de.
Trägst du den Preis ein, sortiert die App neu. Es gilt immer der Preis, den der Anbieter beim Bezahlen zeigt.

## Wie es sucht

1. **Kandidaten-Bahnhöfe**: ICE-Bahnhöfe im Umkreis von Start (80 km) und Ziel (90 km), plus alle Halte der
   Fernzüge auf der Direktroute (so werden z. B. Essen, Köln oder Augsburg automatisch gefunden).
2. **Für jedes Paar** Einstieg × Ausstieg: Tagesbestpreis der DB (Sparpreise über den ganzen Tag).
   Alles, was nicht günstiger als das direkte Ticket ist, wird verworfen.
3. **Zubringer und Abbringer** werden mit „nur Deutschlandticket-Verbindungen“ gesucht und zeitlich passend angehängt
   (Umstiegspuffer 8 min, weil es getrennte Tickets sind).
4. **Flixbus** von/zu den größten Städten im Umkreis, Anreise zur Haltestelle per D-Ticket.
5. **Flüge** über Kiwi.com (kostenlos, ohne Schlüssel) von allen Flughäfen im Umkreis, mit 90 min Puffer vor Abflug und D-Ticket zum Flughafen.
   SerpApi (Google Flights) nur, wenn Kiwi ausfällt oder du `flightSource` auf `serpapi`/`beide` stellst.
6. **Ranking**: `cheapest` (Zeit egal), `fastest` oder `balanced` (Preis + Zeitwert in €/h). ★ markiert Pareto-optimale Optionen.

## Installation

Node.js 20 oder neuer.

```bash
npm install
```

## Benutzung

```bash
# Von deinem Standort, max. 8 h unterwegs, max. 50 €: zeigt ALLE passenden Verbindungen
node src/cli.js plan --from Essen --to München --days 2027-05-14,2027-05-15 --max-hours 8 --max-price 50

# Zeit egal, nur so günstig wie möglich
node src/cli.js plan --from Duisburg --to München --days 2027-05-14,2027-05-15 --mode cheapest

# Ausgewogen, eine Stunde ist dir 15 € wert, Ankunft bis 20 Uhr
node src/cli.js plan --from Duisburg --to München --days 2027-05-14 --mode balanced --value-of-time 15 --latest-arrival 20:00

# Nur Bahn, mit BahnCard 25, Ergebnis zusätzlich als JSON
node src/cli.js plan --from Duisburg --to München --days 2027-05-14 --modes rail --bahncard bc25 --json ergebnis.json

# Mit KI: Anfrage in Alltagssprache, Claude versteht sie und erklärt die besten Optionen
node src/cli.js ask "Ich bin in Essen und will am 14. oder 15. Mai nach München, max 8 Stunden und höchstens 50 Euro"
```

Jede Option kommt mit einer Anleitung, z. B.:

```
 1. ★   29.99 €    6:25 h  Fr., 14.05. 06:40 → 13:05  2x um  [Bahn + D-Ticket]
        1) Mit Deutschlandticket: Essen Hbf → Köln Hbf (06:40–07:55, RE 7)
        2) DB-Ticket kaufen: Köln Hbf → Augsburg Hbf für 29,99 € (08:10–12:10, ICE 527)
        3) Mit Deutschlandticket: Augsburg Hbf → München Hbf (12:25–13:05, RE 9)
```

## Alles ist einstellbar

Ort, Tage und Grenzen sind nur Beispiele. **Jede Einstellung** lässt sich auf drei Wegen setzen, wobei das Spätere gewinnt:

1. Standardwert (`src/settings.js`)
2. Deine eigene `reise.config.json` im Projektordner (Vorlage: `reise.config.example.json`), z. B. Heimatbahnhof, BahnCard, Lieblingsgrenzen
3. Kommandozeile, z. B. `--max-price 39`

Die komplette Liste mit Standardwerten: `node src/cli.js --help`. Die wichtigsten:

| Was | Option | Standard |
|---|---|---|
| Start / Ziel / Tage | `--from`, `--to`, `--days` | – |
| Früheste Abfahrt / späteste Ankunft | `--earliest`, `--latest-arrival` | 05:00 / – |
| Max. Stunden / Euro / Umstiege | `--max-hours`, `--max-price`, `--max-transfers` | – |
| Sortierung | `--mode cheapest\|fastest\|balanced` | balanced |
| Wert einer Stunde (für balanced) | `--value-of-time` | 12 € |
| Verkehrsmittel | `--modes rail,bus,flight` | alle |
| Deutschlandticket / BahnCard | `--no-dticket`, `--bahncard bc25\|bc50\|bc100` | an / keine |
| Suchradius Einstieg / Ausstieg | `--origin-radius`, `--dest-radius` | 80 / 90 km |
| Anzahl geprüfter Bahnhöfe | `--max-origin-hubs`, `--max-dest-hubs` | 5 / 2 |
| Bestimmte Bahnhöfe immer prüfen | `--via-start "Köln Hbf"`, `--via-end "Augsburg Hbf"` | – |
| Angebote je Bahnhofspaar | `--per-pair` | 3 |
| Umstiegspuffer getrennte Tickets | `--transfer-buffer` | 8 min |
| Bus-Puffer | `--bus-buffer` | 15 min |
| Flughäfen: Umkreis oder fest | `--airport-radius`, `--airports-from DUS,CGN`, `--airports-to MUC` | 130 km |
| Zeit vor Abflug / nach Landung | `--airport-buffer`, `--airport-exit` | 90 / 30 min |

Beim KI-Befehl `ask` übernimmt Claude, was du im Satz sagst; alles andere kommt aus Konfig-Datei bzw. Standard, und Optionen auf der Kommandozeile gewinnen immer.

`-v` zeigt zusätzlich jeden einzelnen Zug, `--json datei.json` speichert alles.

## Schlüssel

| Quelle | Schlüssel | Hinweis |
|---|---|---|
| Fahrpläne | Kontaktangabe | Transitous (offene Fahrplandaten, nicht-kommerziell). Deine E-Mail als `contact` in `reise.config.json` oder unter „Weitere Einstellungen“. |
| DB-Preise | keiner | von Hand eintragen (siehe oben). Die DB selbst wird nicht abgefragt. |
| Flixbus | keiner | inoffizielle Such-API der Flix-App, kann sich ändern |
| Flüge | keiner | Kiwi.com-Suchserver (kostenlos, Prototyp ohne veröffentlichte Limits, deshalb langsam abgefragt). |
| Flüge (Gegenprobe) und Unterkünfte | `SERPAPI_KEY` | optional, kostenlos 250 Suchen/Monat auf serpapi.com. Zähler und Limit: `maxFlightSearchesPerMonth`. |
| Tipp „an anderen Tagen billiger“ | `TRAVELPAYOUTS_TOKEN` | optional, kostenloses Konto auf travelpayouts.com |
| KI (`ask`) | `ant auth login` oder `ANTHROPIC_API_KEY` | nur für den `ask`-Befehl nötig |

Die Schlüssel trägst du unter **Einstellungen → Zugänge** ein. Die App schreibt sie in die Datei `.env` neben dem
Programm und zeigt danach nur noch „gesetzt“ an. Andere Zeilen in der `.env` bleiben erhalten, und von Hand eintragen geht weiterhin.

Fahrpläne werden 24 h in `.cache/` gespeichert, ein zweiter Lauf ist also viel schneller. Wie lange Preise gelten, steht oben unter „Wie aktuell sind die Preise?“.

## Grenzen

- Getrennte Tickets: Verpasst du wegen des D-Ticket-Zubringers den Fernzug, gilt die Zugbindung nicht automatisch als aufgehoben. Der Puffer ist einstellbar.
- Sparpreise ändern sich ständig, bei jedem Preis steht, von wann er ist. Echte DB-Preise kann die App nicht selbst abrufen.
- Flugpreise sind ohne Aufgabegepäck (was inklusive ist, steht bei jeder Verbindung).
- Kiwi kombiniert teils getrennte Flugtickets; bei Verspätung gibt es dann keinen Anschlussschutz der Airline.
- WESTbahn, FlixTrain und Flughafen-Expressbusse gelten nicht mit dem D-Ticket und werden dort nicht eingeplant.
- Fahrpläne gibt es nur einige Wochen bis wenige Monate voraus. Für spätere Flüge schätzt die App die Zugfahrt zum und vom Flughafen und sagt das bei der Verbindung.
- „Langen Zeitraum durchsuchen“ (bei Hin & zurück mit Flug) fragt Kiwi bis elf Monate voraus Woche für Woche ab, langsam im Hintergrund. Der Stand liegt in .cache/jahressuche.json, nach einem Neustart geht es weiter. Bei einem Fehler hält die Suche an, statt es immer wieder zu versuchen.

## Offene Daten

Fähren: Ferryhopper über deren offenen MCP-Server, nur Suche und Buchungslink, Ergebnisse höchstens 15 Minuten gespeichert. Gesucht wird bei Zielen in Schweden, Norwegen, Finnland, Dänemark, Litauen und Lettland ab Kiel, Rostock und Travemünde. Reise- und Sicherheitshinweise, Ausweis und Visum: Auswärtiges Amt (Open-Data-Schnittstelle), höchstens 6 Stunden gespeichert, immer mit Quelle und Stand. Ohne Gewähr.

Fahrpläne: Transitous. Bahnhöfe: db-hafas-stations (CC BY 4.0). Flughäfen: OurAirports (gemeinfrei) und OpenFlights (ODbL). Karte: Natural Earth (gemeinfrei). Richtpreise für Frankreich: SNCF Open Data, „Tarifs TGV INOUI et OUIGO“ und „Tarifs Intercités“ (ODbL), zusammengefasst in `src/data/sncf-tarife.json` (Normalpreis 2. Klasse, günstigster bis teuerster Preis je Strecke). Verspätungen je Bahnhof (Monat November 2026): piebro/deutsche-bahn-data auf Hugging Face, Daten der Deutschen Bahn, CC BY 4.0. Am Reisetag zeigt die App Verspätung, Gleis und Ausfälle aus der Echtzeit von Transitous.

## Gestaltung und Bildrechte

Die Oberfläche heißt „Reiseplakat“, die Regeln dazu stehen in [design/DESIGN.md](design/DESIGN.md). Grundsätze und Format stammen aus [Open Design](https://github.com/nexu-io/open-design) (Apache-2.0), Code oder Bilder daraus sind nicht enthalten.

- Städtefotos: Wikimedia Commons, jedes unter eigener freier Lizenz (CC0, CC BY, CC BY-SA, Freie Kunst). Urheber, Quelle und Lizenz: [web/bilder/BILDNACHWEIS.md](web/bilder/BILDNACHWEIS.md) und in der App unten unter „Bildnachweise“. Wer die App weitergibt, muss diese Angaben mitgeben.
- Schriften: Limelight, Barlow und Barlow Condensed, SIL Open Font License, Texte liegen in `web/fonts/`.

## Tests

```bash
npm test
```

Die Tests prüfen die Split-Logik offline mit nachgestellten DB-Antworten.

## Lizenz

Der Programmcode steht unter der MIT-Lizenz ([LICENSE](LICENSE)). Daten, Fotos und Schriften haben eigene Lizenzen: [LIZENZEN-DATEN.md](LIZENZEN-DATEN.md).
