// Einstellungen für Unterkünfte im selben Format wie SETTINGS in src/settings.js
// ([Schlüssel, CLI-Flag, Typ, Standard, Beschreibung, Gruppe]). Der Kern hängt sie an seine Liste an.
import {configureHotels} from './serpapi.js';

export const HOTEL_SETTINGS = [
	['stays', 'stays', 'boolean', false, 'Unterkunft mitsuchen (Urlaubsplanung)', 'Unterkunft'],
	['returnDay', 'return', 'string', null, 'Rückreise-/Abreisetag (YYYY-MM-DD)', 'Unterkunft'],
	['nights', 'nights', 'number', null, 'Anzahl Nächte (statt Abreisetag)', 'Unterkunft'],
	['adults', 'adults', 'number', 1, 'Personen (Erwachsene)', 'Unterkunft'],
	['stayKinds', 'stay-kinds', 'list', ['hotel', 'hostel', 'apartment'], 'Unterkunftsarten: hotel,hostel,apartment', 'Unterkunft'],
	['maxPricePerNight', 'max-night', 'number', null, 'Höchstens so viel Euro pro Nacht', 'Unterkunft'],
	['minRating', 'min-rating', 'number', null, 'Mindestbewertung (1–5), z. B. 4', 'Unterkunft'],
	['maxStayDistanceKm', 'max-stay-km', 'number', null, 'Unterkunft höchstens so weit vom Zielort (km)', 'Unterkunft'],
	['staySort', 'stay-sort', 'string', 'price', 'Unterkünfte sortieren: price | rating | distance', 'Unterkunft'],
	['localFare', 'local-fare', 'number', 3.5, 'Nahverkehr zur Unterkunft ohne D-Ticket (€ pro Fahrt)', 'Unterkunft'],
	['walkKm', 'walk-km', 'number', 1.2, 'Bis zu dieser Strecke zu Fuß zur Unterkunft (km)', 'Unterkunft'],
	['hotelCacheHours', 'hotel-cache-hours', 'number', 24, 'Unterkunftspreise so lange zwischenspeichern (mind. 12 h)', 'Unterkunft'],
	['maxStaySearches', 'max-stay-searches', 'number', 6, 'Flexible Suche: höchstens so viele neue SerpApi-Suchen pro Durchlauf', 'Unterkunft'],
];

/** Nach finalize() aufrufen: überträgt Cache-Dauer und Monatslimit (geteilt mit maxFlightSearchesPerMonth). */
export function applyHotelSettings(s) {
	configureHotels({ttlHours: s.hotelCacheHours, monthlyLimit: s.maxFlightSearchesPerMonth});
	return s;
}
