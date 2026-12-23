// Weltweite Flughäfen mit Linienverkehr (Daten: OurAirports, gemeinfrei; Stand 21.12.2026, nur große/mittlere Flughäfen mit IATA-Code).
// Damit kann der Planer Ziele wie Medellín auflösen und Abflughäfen auch jenseits der Grenze (Brüssel, Eindhoven …) finden.
import RAW from './data/airports.json' with {type: 'json'};
import {haversineKm} from './util.js';

export const LAENDER_NAME = {DE: 'Deutschland', NL: 'Niederlande', BE: 'Belgien', LU: 'Luxemburg', FR: 'Frankreich', AT: 'Österreich', CH: 'Schweiz', PL: 'Polen', CZ: 'Tschechien', DK: 'Dänemark'};
export const AIRPORT_LIST = RAW.map(([iata, name, city, country, lat, lon, size, tz]) => ({iata, name, city, country, lat, lon, gross: size === 'L', tz}));
const BY_IATA = new Map(AIRPORT_LIST.map(a => [a.iata, a]));

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// Deutsche Namen bekannter Städte, die in den Daten englisch/landessprachlich heißen
const ALIAS = {'brussel': 'brussels', 'bruessel': 'brussels', 'mailand': 'milan', 'rom': 'rome', 'lissabon': 'lisbon', 'neapel': 'naples', 'venedig': 'venice',
	'kopenhagen': 'copenhagen', 'warschau': 'warsaw', 'prag': 'prague', 'athen': 'athens', 'moskau': 'moscow', 'peking': 'beijing', 'kairo': 'cairo',
	'mexiko stadt': 'mexico city', 'kapstadt': 'cape town', 'neu delhi': 'new delhi', 'tokio': 'tokyo', 'genf': 'geneva', 'zuerich': 'zurich', 'wien': 'vienna',
	'florenz': 'florence', 'sevilla': 'seville', 'teneriffa': 'tenerife', 'mallorca': 'palma de mallorca', 'kreta': 'heraklion', 'bogota': 'bogota',
	'nizza': 'nice alpes maritimes', 'zypern': 'larnaca'};

const DEUTSCH = {...Object.fromEntries(Object.entries(ALIAS).filter(([de]) => !/ue|ae|oe/.test(de) || de === 'zuerich').map(([de, en]) => [en, de])),
	'nice, alpes-maritimes': 'Nizza', 'brussels': 'Brüssel', 'zurich': 'Zürich', 'munich': 'München', 'cologne': 'Köln', 'nuremberg': 'Nürnberg', 'hanover': 'Hannover', 'the hague': 'Den Haag', 'luxembourg': 'Luxemburg', 'frankfurt am main': 'Frankfurt'};
const gross1 = (t) => t.replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase());
/** Kurzer deutscher Anzeigename: Stadt, bei kleinen Flughafenorten der Flughafenname ("Greven" -> "Münster Osnabrück"). */
export function anzeigeName(a) {
	const stadt = (a.city || '').replace(/\s*\(.*\)$/, '').trim();
	const de = DEUTSCH[stadt.toLowerCase()];
	const deutsch = (t) => t.replace(/\b(Cologne|Munich|Nuremberg|Brussels|Hanover|Zurich|Vienna|Prague|Lisbon|Copenhagen|Warsaw|Geneva|Milan|Rome|Venice)\b/g, (w) => gross1(DEUTSCH[w.toLowerCase()] || w));
	const name = deutsch((a.name || '').replace(/\s*(International|Intl\.?|Regional)?\s*(Airport|Air Base|Airfield)$/i, '').trim());
	const stadtDe = de ? gross1(de) : stadt;
	// Kleine Flughafenorte oder Zweitflughäfen: lieber der Flughafenname ("Greven" -> "Münster Osnabrück", "Frankfurt-Hahn")
	if (stadt && name && !name.toLowerCase().includes(stadt.toLowerCase()) && name.length <= 28) return name;
	return stadtDe || name;
}

export const airportByIata = (code) => BY_IATA.get(String(code || '').toUpperCase()) || null;

/** Ort per Flughafen-Daten auflösen: IATA-Code, Stadt oder Flughafenname. Liefert die Stadt mit ihren Flughäfen. */
export function findAirportCity(text) {
	const t = norm(text).replace(/\b(flughafen|airport|intl|international)\b/g, '').trim();
	if (!t) return null;
	const q = ALIAS[t] || t;
	const code = /^[a-z]{3}$/.test(t) ? airportByIata(t) : null;
	let treffer = code ? [code] : AIRPORT_LIST.filter(a => norm(a.city) === q);
	if (!treffer.length) treffer = AIRPORT_LIST.filter(a => norm(a.name).includes(q) && q.length >= 4);
	// Die Ortsvorschläge heißen auch „Mallorca (Palma)“ oder „Kreta (Heraklion)“: dann zählt der Name vor der Klammer
	if (!treffer.length && /\S\s*\([^)]*\)\s*$/.test(text)) return findAirportCity(text.replace(/\s*\([^)]*\)\s*$/, ''));
	if (!treffer.length) return null;
	treffer.sort((a, b) => b.gross - a.gross);
	const h = treffer[0];
	const stadt = code ? [h] : AIRPORT_LIST.filter(a => norm(a.city) === norm(h.city) && a.country === h.country && haversineKm(a, h) < 80);
	return {name: h.city || h.name, lat: h.lat, lon: h.lon, country: h.country, iatas: [...new Set(stadt.map(a => a.iata))], airport: true};
}

/** Flughäfen im Umkreis, nach Entfernung; große Flughäfen zuerst, wenn es zu viele werden. */
export function airportsNear(point, radiusKm, {max = 10, nurGross = false} = {}) {
	const liste = AIRPORT_LIST
		.filter(a => !nurGross || a.gross)
		.map(a => ({...a, km: Math.round(haversineKm(point, a))}))
		.filter(a => a.km <= radiusKm)
		.sort((a, b) => a.km - b.km);
	if (liste.length <= max) return liste;
	return [...liste.filter(a => a.gross), ...liste.filter(a => !a.gross)].slice(0, max).sort((a, b) => a.km - b.km);
}

/** Zeitzonen-Versatz (ms) einer IANA-Zeitzone zu einem Zeitpunkt. */
function versatz(ms, tz) {
	const t = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'})
		.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
	return Date.UTC(+t.year, +t.month - 1, +t.day, +t.hour, +t.minute, +t.second) - ms;
}
/** Ortszeit ohne Zeitzonenangabe ("2027-02-15T21:15:00") am Flughafen in einen echten Zeitpunkt umrechnen. */
export function ortszeitZuDatum(lokal, iata) {
	const tz = airportByIata(iata)?.tz || 'Europe/Berlin';
	const [d, t = '00:00:00'] = String(lokal).split('T');
	const [y, mo, da] = d.split('-').map(Number), [h, mi, se = 0] = t.split(':').map(Number);
	const guess = Date.UTC(y, mo - 1, da, h, mi, se);
	let utc = guess - versatz(guess, tz);
	utc = guess - versatz(utc, tz);
	return new Date(utc);
}
export const zeitzone = (iata) => airportByIata(iata)?.tz || null;
