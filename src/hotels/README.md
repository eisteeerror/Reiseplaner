# Unterkunfts-Modul (`src/hotels/`)

Hotels, Hostels und Ferienwohnungen über SerpApi (Engine `google_hotels`) und die Verrechnung mit der Anreise zu einem Gesamtpreis. Keine zusätzlichen Pakete, nur `../util.js` und `../paths.js`.

Booking.com, Hostelworld usw. haben keine offene Schnittstelle. Ihre Preise erscheinen aber als Anbieter in den Google-Hotels-Ergebnissen (`stay.offers`).

## Kontingent

- SerpApi-Gratisplan: 250 Suchen pro Monat, **gemeinsam mit der Flugsuche**. Gezählt wird in derselben Datei `.cache/serpapi-usage.json` wie in `providers/flights.js`. Das Limit ist `maxFlightSearchesPerMonth` (Standard 200).
- Antworten werden mindestens 12 h zwischengespeichert (`.cache/hotels/`, Standard 24 h, Einstellung `hotelCacheHours`).
- Gefiltert und sortiert wird lokal. Andere Filter wie Preis, Bewertung oder Art kosten also keine neue Suche.
- Eine Unterkunftssuche kostet 1 Suche (Hotels und Hostels) plus 1, wenn Ferienwohnungen gewünscht sind.

## Schnittstelle (`import … from './hotels/index.js'`)

| Funktion | Zweck |
|---|---|
| `searchStays(q, {cacheOnly})` | Unterkünfte für Ort und Zeitraum. `q = {place, checkIn, checkOut, adults, kinds, near:{lat,lon}, maxPricePerNight, maxTotal, minRating, maxDistanceKm, sort}`. Liefert `{stays, nights, searches, fromCache, errors}` und wirft nicht. |
| `combineTrip(t, p)` | Pakete aus Anreise, Unterkunft, Rückreise und Weg zur Unterkunft. `t = {outbound: plan().options, back: plan().options \| null, stays, arrival: plan().destination, departure, checkIn, checkOut, adults}`, `p = {mode, valueOfTime, maxTotal, top, local:{deutschlandticket, localFare, walkKm}}`. |
| `planHoliday(q, {plan, onProgress})` | Flexible Suche über mehrere Ziele und Zeiträume, z. B. „5 Nächte im März am Meer, max. 400 €“. `plan({origin, destination, day})` gibt das Ergebnis von `plan()` aus dem Kern zurück. Neue SerpApi-Suchen sind auf `maxStaySearches` begrenzt (Standard 6), Fahrplansuchen auf `maxTravelSearches`. |
| `dateWindows({from, to, nights, step, weekdays})`, `spread(list, n)` | Erzeugt Zeiträume und dünnt sie gleichmäßig aus. |
| `localTransfer(point, stay, opts)` | Schätzt den Weg zur Unterkunft: bis 1,2 km zu Fuß, sonst Nahverkehr (mit D-Ticket in Deutschland 0 €, sonst `localFare`). |
| `serpUsage()`, `searchesLeft()`, `hotelsEnabled()` | Kontingent anzeigen und prüfen, ob ein Key da ist. |
| `HOTEL_SETTINGS`, `applyHotelSettings(s)` | Einstellungszeilen im Format von `SETTINGS` (Gruppe „Unterkunft“). |

### Format einer Unterkunft (`stay`)

```js
{id, kind: 'hotel'|'hostel'|'apartment', name, pricePerNight, priceTotal, nights, currency: 'EUR',
 rating /*1–5*/, reviews, locationRating, stars, lat, lon, distanceKm /*zu q.near*/,
 nearby: [{name, transport}], offers: [{source, pricePerNight}], freeCancellation, amenities, image,
 checkInTime, checkOutTime, link /*Hotelseite oder Google*/, googleLink, source: 'Google Hotels'}
```

Hostels werden am Namen erkannt (Hostel, Jugendherberge, Backpacker …). Wenn nur `kinds: ['hostel']` gesucht wird, setzt das Modul den Google-Filter „Hostels“ (Typ 14).

### Format eines Pakets (`combineTrip`)

```js
{total /*null = ein Teilpreis fehlt, „Preis prüfen“*/, perPerson, parts: {outbound, back, stay, local},
 travelMin, nights, checkIn, checkOut, adults, outbound, back, stay, toStay, fromStay, notes: [...]}
```

Die Pakete sind nach `score` sortiert: bei `cheapest` nach Gesamtpreis, bei `balanced` nach Gesamtpreis plus Zeitwert, bei `fastest` nach Reisezeit. Pakete ohne vollständigen Preis kommen ans Ende. Reisepreise gelten pro Person und werden mit `adults` multipliziert. Der Unterkunftspreis gilt so, wie Google ihn für `adults` liefert.

## Beispiel

```js
import {searchStays, combineTrip, applyHotelSettings} from './hotels/index.js';
applyHotelSettings(settings);
const there = await plan({...settings, days: [checkIn]});
const home = await plan({...settings, origin: settings.destination, destination: settings.origin, days: [checkOut]});
const {stays, errors} = await searchStays({place: settings.destination, checkIn, checkOut, adults: settings.adults,
  kinds: settings.stayKinds, near: there.destination, minRating: settings.minRating, maxPricePerNight: settings.maxPricePerNight});
const packages = combineTrip({outbound: there.options, back: home.options, stays, arrival: there.destination,
  departure: home.origin, checkIn, checkOut, adults: settings.adults},
  {mode: settings.mode, valueOfTime: settings.valueOfTime, maxTotal: settings.maxPrice,
   local: {deutschlandticket: settings.deutschlandticket, localFare: settings.localFare, walkKm: settings.walkKm}});
```

Tests: `node --test test/hotels.test.js`. Die Tests laufen offline mit nachgebauten SerpApi-Antworten.
