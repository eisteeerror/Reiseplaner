// Flixbus/FlixTrain über die (inoffizielle, ungeschützte) Such-API, die auch die Flix-App nutzt.
// Achtung: nicht offiziell dokumentiert, kann sich jederzeit ändern.
import {rateLimiter, log} from '../util.js';
import {inRoot} from '../paths.js';
import {FRISCH_MS, UEBERSICHT_MS, preisSpeicher} from '../frische.js';

const speicher = preisSpeicher(inRoot('.cache', 'flix'));

const BASE = 'https://global.api.flixbus.com';
const HEADERS = {'User-Agent': 'Mozilla/5.0 (reiseplaner-private)', 'Accept': 'application/json'};
const limit = rateLimiter(700);
const cityCache = new Map();

/** {wert, stand}: Städte und Ziele dürfen ein paar Stunden alt sein (Standard), Fahrpreise geben ihre eigene Frische mit. */
function get(path, params, frische = {maxAlterMs: UEBERSICHT_MS}) {
	const url = `${BASE}${path}?${new URLSearchParams(params)}`;
	return speicher(url, async () => {
		log('FLIX', url);
		const res = await limit(() => fetch(url, {headers: HEADERS, signal: AbortSignal.timeout(30000)}));
		if (!res.ok) throw new Error(`Flixbus HTTP ${res.status} für ${path}`);
		const v = await res.json();
		// Nur die Teile speichern, die gebraucht werden
		return path.includes('search/service') ? {stations: v.stations, trips: v.trips} : v;
	}, frische);
}

export async function findCity(name) {
	if (cityCache.has(name)) return cityCache.get(name);
	const {wert: data} = await get('/search/autocomplete/cities', {q: name, lang: 'de', country: 'de', flixbus_cities_only: 'false'});
	const list = Array.isArray(data) ? data : (data.cities || data.result || []);
	const city = list[0] ? {id: list[0].id || list[0].uuid, name: list[0].name} : null;
	cityCache.set(name, city);
	return city;
}

/** Fahrten zwischen zwei Städten an einem Tag, mit stand = wann Flixbus diese Preise genannt hat.
 *  frische: {maxAlterMs, ersatz}, wie alt eine gemerkte Antwort sein darf (Standard siehe frische.js). */
export async function searchTrips(fromCity, toCity, day /* "YYYY-MM-DD" */, personen = 1, frische = {maxAlterMs: FRISCH_MS}) {
	const [y, m, d] = day.split('-');
	const {wert: data, stand} = await get('/search/service/v4/search', {
		from_city_id: fromCity.id, to_city_id: toCity.id,
		departure_date: `${d}.${m}.${y}`,
		products: JSON.stringify({adult: personen}),
		currency: 'EUR', locale: 'de', search_by: 'cities', include_after_midnight_rides: '1',
	}, frische);
	const stations = data.stations || {};
	const out = [];
	for (const trip of data.trips || []) {
		const results = Array.isArray(trip.results) ? trip.results : Object.values(trip.results || {});
		for (const r of results) {
			if (r.status && r.status !== 'available') continue;
			const price = r.price?.total_with_platform_fee ?? r.price?.total; // inkl. Servicegebühr
			if (price == null) continue;
			const depSt = stations[r.departure?.station_id]?.name || fromCity.name;
			const arrSt = stations[r.arrival?.station_id]?.name || toCity.name;
			out.push({
				price: Number(price) / personen, // Flix nennt den Gesamtpreis
				stand,
				dep: r.departure.date, arr: r.arrival.date,
				from: depSt, to: arrSt,
				transfers: r.legs?.length ? r.legs.length - 1 : 0,
				// Verkehrsmittel lesbar benennen: „bus“ → Fernbus, „train“ → FlixTrain (vorher stand in den Schritten „train+bus“)
				line: [...new Set((r.legs || []).map(l => ({bus: 'Fernbus', train: 'FlixTrain'})[l.means_of_transport] || l.means_of_transport).filter(Boolean))].join(' und ') || 'Flixbus',
				seats: r.available?.seats ?? null,
				zug: (r.legs || []).length > 0 && (r.legs || []).every(l => l.means_of_transport === 'train'),
			});
		}
	}
	return out;
}

/** Alle Ziele ab einer Stadt mit Mindest- und Durchschnittspreis (Richtpreise ohne Datum, laut Flixbus). */
export async function reachable(cityId) {
	const {wert: d, stand} = await get(`/cms/cities/${cityId}/reachable`, {language: 'de', limit: '1000'});
	return (d.result || []).map(z => ({stand, uuid: z.uuid, name: z.name, land: z.country, min: z.price?.EUR?.min ?? null, avg: z.price?.EUR?.avg ?? null,
		dauerMin: z.min_duration ?? null, beliebt: z.route_popularity || 0, lat: z.location?.lat, lon: z.location?.lon}));
}
