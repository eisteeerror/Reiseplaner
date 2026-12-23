# Datenquellen

- `airports.json`: Flughäfen mit Linienverkehr aus [OurAirports](https://ourairports.com/data/) (gemeinfrei),
  Zeitzonen aus [OpenFlights](https://openflights.org/data.html) (Open Database License, ODbL);
  fehlende Zeitzonen vom nächstgelegenen Flughafen übernommen. Stand 21.12.2026.
- `web/karte-europa.json`: Ländergrenzen aus [world-atlas](https://github.com/topojson/world-atlas) (ISC) auf Basis von Natural Earth (gemeinfrei), vereinfacht für die Umkreis-Karte.
- `web/karte-welt.json`: Ländergrenzen aus [Natural Earth](https://www.naturalearthdata.com/) 1:50 Mio., Version 5.1.2 (gemeinfrei),
  vereinfacht für die Preiskarte bei „Wohin für wenig Geld?“: Europa fein, der Rest der Welt gröber, ohne Antarktis.
  Erzeugt mit `python3 scripts/build-weltkarte.py ne_50m_admin_0_countries.geojson web/karte-welt.json`.
- `src/data/verspaetung.json`: Verspätungen und Ausfälle je Bahnhof und Zugart, November 2026, aus [piebro/deutsche-bahn-data](https://huggingface.co/datasets/piebro/deutsche-bahn-data) (Daten der Deutschen Bahn, CC BY 4.0), verkleinert.
- Kilometersätze in `src/grenze.js` (TARIF_KM) am 23.12.2026 mit echten Preisen von [sametrain.eu](https://sametrain.eu/daten/) (CC BY 4.0) abgeglichen; die Daten selbst liegen nicht in der App.
