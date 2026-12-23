# Lizenzen der mitgelieferten Daten und Schriften

Die MIT-Lizenz in `LICENSE` gilt für den Programmcode. Für diese Dateien gelten eigene Lizenzen:

| Datei | Quelle | Lizenz |
|---|---|---|
| `data/fern-stations.json` | [db-hafas-stations](https://github.com/derhuerst/db-hafas-stations), Daten von DB InfraGO und © OpenStreetMap-Mitwirkenden, gekürzt | CC BY 4.0 und ODbL 1.0 |
| `src/data/airports.json` | [OurAirports](https://ourairports.com/data/), Zeitzonen aus [OpenFlights](https://openflights.org/data.html) | gemeinfrei, Zeitzonen ODbL 1.0 |
| `web/karte-europa.json` | [world-atlas](https://github.com/topojson/world-atlas) auf Basis von Natural Earth, vereinfacht | ISC, Grunddaten gemeinfrei |
| `web/karte-welt.json` | [Natural Earth](https://www.naturalearthdata.com/) 1:50 Mio., Version 5.1.2, vereinfacht | gemeinfrei |
| `src/data/verspaetung.json` | [piebro/deutsche-bahn-data](https://huggingface.co/datasets/piebro/deutsche-bahn-data), Daten der Deutschen Bahn, November 2026, verkleinert | CC BY 4.0 |
| `src/data/sncf-tarife.json` | SNCF Open Data, „Tarifs TGV INOUI et OUIGO“ und „Tarifs Intercités“, zusammengefasst | ODbL 1.0 |
| `web/bilder/*.webp` | Wikimedia Commons, Urheber je Foto in [web/bilder/BILDNACHWEIS.md](web/bilder/BILDNACHWEIS.md) | je Foto CC0 oder CC BY / CC BY-SA |
| `web/fonts/barlow-*` | Barlow | SIL Open Font License 1.1, siehe `web/fonts/OFL-Barlow.txt` |
| `web/fonts/limelight-*` | Limelight | SIL Open Font License 1.1, siehe `web/fonts/OFL-Limelight.txt` |

Die Kilometersätze für Auslandsschätzungen in `src/grenze.js` wurden mit Preisen von [sametrain.eu](https://sametrain.eu/daten/) (CC BY 4.0) abgeglichen; die Daten selbst liegen nicht im Repo.

Fahrpläne kommen beim Benutzen von [Transitous](https://transitous.org/sources/) mit Daten von
[OpenStreetMap](https://www.openstreetmap.org/copyright). Sie sind nicht im Repo enthalten.

Beim Benutzen ruft die App außerdem ab (nicht im Repo enthalten): Reise- und Sicherheitshinweise des Auswärtigen Amts, Fähren von Ferryhopper, Flüge von Kiwi.com, Busse von Flixbus.
