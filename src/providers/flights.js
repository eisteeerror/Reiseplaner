// Flüge über SerpApi (Google-Flights-Ergebnisse). Kostenloser Plan: 250 Suchen/Monat.
// Skyscanner/Kiwi geben Privatpersonen keinen API-Zugang mehr, Amadeus Self-Service ist seit Juli 2026 eingestellt.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {log, pruefeAbbruch} from '../util.js';
import {inRoot} from '../paths.js';
import {ortszeitZuDatum, zeitzone} from '../airports.js';

// Jede SerpApi-Suche kostet Kontingent: Ergebnisse 12 h zwischenspeichern und Suchen pro Monat zählen. Die Oberfläche nennt die Uhrzeit des Preises.
const CACHE_DIR = inRoot('.cache', 'flights');
const USAGE_FILE = inRoot('.cache', 'serpapi-usage.json');
const TTL_MS = 12 * 3600e3;
let monthlyLimit = 200;
export const setMonthlyLimit = (n) => { if (Number.isFinite(n)) monthlyLimit = n; };
export const serpLeft = () => Math.max(0, monthlyLimit - serpUsage().count);

// Stand des SerpApi-Kontos (Account API, kostet laut SerpApi kein Kontingent). Der Schlüssel bleibt auf dem Server,
// zurück gehen nur Zahlen. 10 Minuten im Speicher halten, damit die Anzeige nicht bei jedem Seitenaufruf fragt.
let konto = null;
export async function serpKonto({neu = false} = {}) {
	const key = process.env.SERPAPI_KEY;
	if (!key) return null;
	// Nach einer eigenen Google-Suche neu fragen, sonst höchstens alle 10 Minuten
	if (!neu && konto && konto.key === createHash('sha1').update(key).digest('hex') && konto.zaehler === serpUsage().count && Date.now() - konto.t < 10 * 60e3) return konto.v;
	try {
		const ctl = AbortSignal.timeout(6000);
		const r = await fetch(`https://serpapi.com/account.json?api_key=${encodeURIComponent(key)}`, {signal: ctl});
		if (!r.ok) { log('serpapi konto', r.status); return null; }
		const a = await r.json();
		const v = {rest: a.total_searches_left ?? a.plan_searches_left ?? null, proMonat: a.searches_per_month ?? null, genutzt: a.this_month_usage ?? null, erneuert: a.plan_renewal_date || null};
		konto = {t: Date.now(), zaehler: serpUsage().count, key: createHash('sha1').update(key).digest('hex'), v};
		return v;
	} catch (e) { log('serpapi konto', e.message); return null; }
}
/** Was die App selbst zählt und was das Konto meldet, für die Anzeige „Noch N Google-Suchen“. */
export async function serpStand() {
	const k = await serpKonto();
	const app = {genutzt: serpUsage().count, grenze: monthlyLimit, rest: serpLeft()};
	return {schluessel: !!process.env.SERPAPI_KEY, app, konto: k, rest: k?.rest != null ? Math.min(k.rest, app.rest) : app.rest};
}
const month = () => new Date().toISOString().slice(0, 7);
export function serpUsage() {
	try { const u = JSON.parse(readFileSync(USAGE_FILE, 'utf8')); if (u.month === month()) return u; } catch {}
	return {month: month(), count: 0};
}
function countSearch() {
	const u = serpUsage(); u.count++;
	mkdirSync(inRoot('.cache'), {recursive: true});
	writeFileSync(USAGE_FILE, JSON.stringify(u));
	return u.count;
}

/** IATA-Code -> Bahnhof/Haltestelle am Flughafen (nicht das Terminal!), damit Transitous eine D-Ticket-Anreise findet.
 *  Koordinaten am 21.12.2026 einzeln gegen Transitous geprüft. */
export const AIRPORTS = {
	DTM: {stop: 'Dortmund Airport', lat: 51.51432, lon: 7.61188},
	DUS: {stop: 'Düsseldorf Flughafen', lat: 51.29201, lon: 6.78684},
	CGN: {stop: 'Köln/Bonn Flughafen', lat: 50.8789, lon: 7.1193},
	FMO: {stop: 'Greven, FMO', lat: 52.13018, lon: 7.69175},
	PAD: {stop: 'Paderborn/Lippstadt Airport', lat: 51.61055, lon: 8.62056},
	NRN: {stop: 'Weeze Airport', lat: 51.59897, lon: 6.14983},
	MUC: {stop: 'München Flughafen Terminal', lat: 48.3536, lon: 11.7856},
	NUE: {stop: 'Nürnberg Flughafen', lat: 49.49386, lon: 11.07893},
	FMM: {stop: 'Memmingen Allgäu Airport', lat: 47.98964, lon: 10.23209},
	STR: {stop: 'Stuttgart Flughafen/Messe', lat: 48.69065, lon: 9.19263},
	FRA: {stop: 'Frankfurt(M) Flughafen Fernbf', lat: 50.05317, lon: 8.57019},
	HAM: {stop: 'Hamburg Airport', lat: 53.63235, lon: 10.00665},
	BER: {stop: 'Flughafen BER', lat: 52.36464, lon: 13.51099},
	HAJ: {stop: 'Hannover Flughafen', lat: 52.4593, lon: 9.6984},
	LEJ: {stop: 'Leipzig/Halle Flughafen', lat: 51.42334, lon: 12.22343},
};

export const flightsEnabled = () => !!process.env.SERPAPI_KEY;

/** Eine SerpApi-Abfrage mit Cache und Monatszähler: {data, stand} (stand = wann Google diese Preise genannt hat). */
async function serp(paramsObj) {
	const params = new URLSearchParams({currency: 'EUR', hl: 'de', gl: 'de', adults: '1', ...paramsObj, api_key: process.env.SERPAPI_KEY});
	const {api_key, ...ohneKey} = Object.fromEntries(params);
	const file = `${CACHE_DIR}/${createHash('sha1').update(JSON.stringify(ohneKey)).digest('hex')}.json`;
	try { const c = JSON.parse(readFileSync(file, 'utf8')); if (Date.now() - c.t < TTL_MS) return {data: c.data, stand: new Date(c.t).toISOString()}; } catch {}
	if (serpUsage().count >= monthlyLimit) throw new Error(`Monatslimit für Google-Flights-Suchen erreicht (${monthlyLimit}, Einstellung maxFlightSearchesPerMonth)`);
	log('FLIGHTS', JSON.stringify(ohneKey));
	pruefeAbbruch();
	const res = await fetch(`https://serpapi.com/search.json?${params}`);
	countSearch();
	if (!res.ok) throw new Error(`SerpApi HTTP ${res.status}`);
	const data = await res.json();
	if (data.error) throw new Error(`SerpApi: ${data.error}`);
	mkdirSync(CACHE_DIR, {recursive: true});
	const t = Date.now();
	writeFileSync(file, JSON.stringify({t, data}));
	return {data, stand: new Date(t).toISOString()};
}

// Google liefert Ortszeiten ("2027-02-13 10:30") des jeweiligen Flughafens
const zeit = (t, iata) => ortszeitZuDatum(String(t).replace(' ', 'T') + ':00', iata).toISOString();
function sektor(f) {
	const first = f.flights[0], last = f.flights.at(-1);
	return {
		fromIata: first.departure_airport.id, toIata: last.arrival_airport.id,
		from: first.departure_airport.name, to: last.arrival_airport.name,
		dep: zeit(first.departure_airport.time, first.departure_airport.id), arr: zeit(last.arrival_airport.time, last.arrival_airport.id),
		depTz: zeitzone(first.departure_airport.id), arrTz: zeitzone(last.arrival_airport.id),
		legs: f.flights.map(x => ({fromIata: x.departure_airport.id, toIata: x.arrival_airport.id, from: x.departure_airport.name, to: x.arrival_airport.name,
			dep: zeit(x.departure_airport.time, x.departure_airport.id), arr: zeit(x.arrival_airport.time, x.arrival_airport.id),
			depTz: zeitzone(x.departure_airport.id), arrTz: zeitzone(x.arrival_airport.id), line: x.flight_number || x.airline, carrier: x.airline || null})),
		line: f.flights.map(x => `${x.airline} ${x.flight_number}`).join(' + '),
		transfers: f.flights.length - 1,
		via: f.flights.slice(0, -1).map(x => x.arrival_airport.id),
	};
}
const liste = (data) => [...(data.best_flights || []), ...(data.other_flights || [])].filter(f => f.price && f.flights?.length);
const handgepaeck = (gepaeck) => gepaeck === 'hand' || gepaeck === 'beides';
const gepaeckText = (gepaeck) => `${handgepaeck(gepaeck) ? 'Handgepäck-Trolley inklusive' : 'nur kleine Tasche inklusive'}${gepaeck === 'koffer' || gepaeck === 'beides' ? ', Koffer NICHT eingerechnet (Gebühr bei der Airline prüfen)' : ''}`;

// Mehrere Personen: Google nennt den Gesamtpreis, wir rechnen auf eine Person zurück
const leute = (n, gepaeck) => ({adults: String(n), bags: handgepaeck(gepaeck) ? String(n) : '0'});

export async function searchFlights(fromIatas, toIatas, day, {gepaeck = 'klein', personen = 1} = {}) {
	const {data, stand} = await serp({engine: 'google_flights', type: '2', departure_id: fromIatas.join(','), arrival_id: toIatas.join(','), outbound_date: day, ...leute(personen, gepaeck)});
	return liste(data).map(f => ({price: f.price / personen, ...sektor(f), baggage: gepaeckText(gepaeck), source: 'Google Flights', stand}));
}

/** Hin und zurück an festen Tagen. Kostet 2 Suchen: Hinflüge (mit Gesamtpreis), dann Rückflüge zum günstigsten Hinflug. */
export async function searchRoundTrip(fromIatas, toIatas, day, backDay, {gepaeck = 'klein', personen = 1} = {}) {
	const basis = {engine: 'google_flights', type: '1', departure_id: fromIatas.join(','), arrival_id: toIatas.join(','), outbound_date: day, return_date: backDay, ...leute(personen, gepaeck)};
	const erste = await serp(basis);
	const hin = liste(erste.data).sort((a, b) => a.price - b.price);
	const best = hin.find(f => f.departure_token);
	if (!best) return [];
	const zweite = await serp({...basis, departure_token: best.departure_token});
	const rueck = liste(zweite.data).sort((a, b) => a.price - b.price)[0];
	if (!rueck) return [];
	return [{price: rueck.price / personen, hin: sektor(best), rueck: sektor(rueck), baggage: gepaeckText(gepaeck), source: 'Google Flights', bookingUrl: null, stand: zweite.stand}];
}
