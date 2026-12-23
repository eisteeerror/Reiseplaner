// Flixbus/FlixTrain über die (inoffizielle, ungeschützte) Such-API, die auch die Flix-App nutzt.
// Achtung: nicht offiziell dokumentiert, kann sich jederzeit ändern.
import {rateLimiter, log} from '../util.js';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {inRoot} from '../paths.js';

const CACHE_DIR = inRoot('.cache', 'flix');
const TTL_MS = 3 * 3600e3; // Buspreise ändern sich, 3 Stunden reichen

const BASE = 'https://global.api.flixbus.com';
const HEADERS = {'User-Agent': 'Mozilla/5.0 (reiseplaner-private)', 'Accept': 'application/json'};
const limit = rateLimiter(700);
const cityCache = new Map();

async function get(path, params) {
	const url = `${BASE}${path}?${new URLSearchParams(params)}`;
	const file = `${CACHE_DIR}/${createHash('sha1').update(url).digest('hex')}.json`;
	try { const c = JSON.parse(readFileSync(file, 'utf8')); if (Date.now() - c.t < TTL_MS) return c.v; } catch {}
	log('FLIX', url);
	const res = await limit(() => fetch(url, {headers: HEADERS}));
	if (!res.ok) throw new Error(`Flixbus HTTP ${res.status} für ${path}`);
	const v = await res.json();
	// Nur die Teile speichern, die gebraucht werden
	const klein = path.includes('search/service') ? {stations: v.stations, trips: v.trips} : v;
	try { mkdirSync(CACHE_DIR, {recursive: true}); writeFileSync(file, JSON.stringify({t: Date.now(), v: klein})); } catch {}
	return klein;
}

export async function findCity(name) {
	if (cityCache.has(name)) return cityCache.get(name);
	const data = await get('/search/autocomplete/cities', {q: name, lang: 'de', country: 'de', flixbus_cities_only: 'false'});
	const list = Array.isArray(data) ? data : (data.cities || data.result || []);
	const city = list[0] ? {id: list[0].id || list[0].uuid, name: list[0].name} : null;
	cityCache.set(name, city);
	return city;
}

/** Fahrten zwischen zwei Städten an einem Tag. Gibt einheitliche Optionen zurück. */
export async function searchTrips(fromCity, toCity, day /* "YYYY-MM-DD" */, personen = 1) {
	const [y, m, d] = day.split('-');
	const data = await get('/search/service/v4/search', {
		from_city_id: fromCity.id, to_city_id: toCity.id,
		departure_date: `${d}.${m}.${y}`,
		products: JSON.stringify({adult: personen}),
		currency: 'EUR', locale: 'de', search_by: 'cities', include_after_midnight_rides: '1',
	});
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
	const d = await get(`/cms/cities/${cityId}/reachable`, {language: 'de', limit: '1000'});
	return (d.result || []).map(z => ({uuid: z.uuid, name: z.name, land: z.country, min: z.price?.EUR?.min ?? null, avg: z.price?.EUR?.avg ?? null,
		dauerMin: z.min_duration ?? null, beliebt: z.route_popularity || 0, lat: z.location?.lat, lon: z.location?.lon}));
}
