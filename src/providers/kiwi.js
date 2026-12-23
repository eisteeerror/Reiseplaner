// Flüge über den öffentlichen Kiwi.com-MCP-Server (https://mcp.kiwi.com): kostenlos, ohne Schlüssel.
// Kiwi nennt das einen Prototyp ohne veröffentlichte Limits -> Ergebnisse 6 h zwischenspeichern und langsam abfragen.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {berlinLocal, log, rateLimiter} from '../util.js';
import {inRoot} from '../paths.js';
import {ortszeitZuDatum, zeitzone} from '../airports.js';

const URL_ = 'https://mcp.kiwi.com';
const CACHE_DIR = inRoot('.cache', 'kiwi');
const TTL_MS = 6 * 3600e3;
const throttle = rateLimiter(1500);
let rpcId = 0;

async function callTool(name, args) {
	const res = await throttle(() => fetch(URL_, {
		method: 'POST',
		headers: {'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'User-Agent': 'Reiseplaner/0.3 (privates Projekt)'},
		body: JSON.stringify({jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: {name, arguments: args}}),
		signal: AbortSignal.timeout(60000),
	}));
	if (!res.ok) throw new Error(`Kiwi HTTP ${res.status}`);
	const text = await res.text();
	// Antwort kommt als JSON oder als Server-Sent-Event ("data: {...}")
	const json = text.trim().startsWith('{') ? JSON.parse(text)
		: JSON.parse(text.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).at(-1) || '{}');
	if (json.error) throw new Error(`Kiwi: ${json.error.message || 'Fehler'}`);
	const r = json.result || {};
	const data = r.structuredContent || (r.content?.[0]?.text ? JSON.parse(r.content[0].text) : null);
	if (r.isError || !data) throw new Error(`Kiwi: ${r.content?.[0]?.text?.slice(0, 200) || 'leere Antwort'}`);
	if (data.error) throw new Error(`Kiwi: ${data.error}`);
	return data;
}

/** Gepäckwunsch -> Kiwi rechnet die Gebühren direkt in den Preis ein. */
// Mehrere Personen: Kiwi sucht nur Flüge mit genug Plätzen und nennt den Gesamtpreis; wir rechnen auf eine Person zurück
const taschen = (g, n = 1) => ({...(n > 1 ? {adults: n} : {}), ...(g === 'hand' || g === 'beides' ? {adults_hand_bags: Array(n).fill(1)} : {}), ...(g === 'koffer' || g === 'beides' ? {adults_hold_bags: Array(n).fill(1)} : {})});
const ddmmyyyy = (day) => day.split('-').reverse().join('/');

/** Gleiche Form wie die SerpApi-Ergebnisse, damit der Planer beide gleich behandelt. */
export async function searchFlights(fromIatas, toIatas, day, {gepaeck = 'klein', bis = null, personen = 1} = {}) {
	const args = {flyFrom: fromIatas.join(','), flyTo: toIatas.join(','), departureDate: ddmmyyyy(day), currency: 'EUR', locale: 'de', sort: 'price', ...taschen(gepaeck, personen)};
	if (bis && bis !== day) args.departureDateTo = ddmmyyyy(bis);
	const file = `${CACHE_DIR}/${createHash('sha1').update(JSON.stringify(args)).digest('hex')}.json`;
	let data;
	try { const c = JSON.parse(readFileSync(file, 'utf8')); if (Date.now() - c.t < TTL_MS) data = c.data; } catch {}
	if (!data) {
		log('KIWI', args.flyFrom, args.flyTo, day);
		data = await callTool('search-flight', args);
		mkdirSync(CACHE_DIR, {recursive: true});
		writeFileSync(file, JSON.stringify({t: Date.now(), data}));
	}
	return (data.itineraries || [])
		.filter(i => i.tripType !== 'return' && typeof i.price === 'number' && i.outbound?.segments?.length)
		.map(i => ({price: i.price / personen, ...sektor(i.outbound), bookingUrl: sicher(i.bookingUrl), baggage: gepaeckInfo(i.baggage), source: 'Kiwi.com'}));
}

const sicher = (u) => /^https:\/\//.test(u || '') ? u : null;
const gepaeckInfo = (bag = {}) => `${bag.checkedBag ? `${bag.checkedBag} Koffer` : 'kein Koffer'}, ${bag.cabinBag ? 'Handgepäck' : 'nur kleine Tasche'} inklusive`;

/** Eine Richtung (Hin- oder Rückflug) in die Form bringen, die der Planer kennt. */
function sektor(o) {
	const segs = o.segments, first = segs[0], last = segs.at(-1);
	return {
		fromIata: first.from, toIata: last.to,
		from: first.fromName || first.from, to: last.toName || last.to,
		// Kiwi liefert Ortszeiten ohne Zeitzone: mit der Zeitzone des jeweiligen Flughafens umrechnen
		dep: ortszeitZuDatum(first.departureTime || o.departureTime, first.from).toISOString(),
		arr: ortszeitZuDatum(last.arrivalTime || o.arrivalTime, last.to).toISOString(),
		depTz: zeitzone(first.from), arrTz: zeitzone(last.to),
		legs: segs.map(x => ({fromIata: x.from, toIata: x.to, from: x.fromName || x.from, to: x.toName || x.to,
			dep: ortszeitZuDatum(x.departureTime, x.from).toISOString(), arr: ortszeitZuDatum(x.arrivalTime, x.to).toISOString(),
			depTz: zeitzone(x.from), arrTz: zeitzone(x.to), line: x.flightNumber || x.carrier || 'Flug', carrier: x.carrierName || x.carrier || null})),
		line: segs.map(s => s.flightNumber || `${s.carrier}`).join(' + '),
		transfers: segs.length - 1,
		via: o.route?.slice(1, -1) || [],
	};
}

/** Hin- und Rückflug auf einem Ticket: Abflug zwischen von und bis (YYYY-MM-DD), nMin bis nMax Nächte vor Ort. Eine Abfrage für den ganzen Zeitraum. */
export async function searchRoundTrips(fromIatas, toIatas, {von, bis, nMin, nMax, rueckVon = null, rueckBis = null, gepaeck = 'klein', personen = 1}) {
	const args = {flyFrom: fromIatas.join(','), flyTo: toIatas.join(','), departureDate: ddmmyyyy(von), currency: 'EUR', locale: 'de', sort: 'price',
		nights_in_dst_from: nMin, nights_in_dst_to: nMax, ...taschen(gepaeck, personen)};
	if (bis && bis !== von) args.departureDateTo = ddmmyyyy(bis);
	// Rückflug-Fenster (fester Rückflugtag oder spätester Rückflug)
	if (rueckVon) { args.returnDate = ddmmyyyy(rueckVon); if (rueckBis && rueckBis !== rueckVon) args.returnDateTo = ddmmyyyy(rueckBis); }
	const file = `${CACHE_DIR}/${createHash('sha1').update(JSON.stringify(args)).digest('hex')}.json`;
	let data;
	try { const c = JSON.parse(readFileSync(file, 'utf8')); if (Date.now() - c.t < TTL_MS) data = c.data; } catch {}
	if (!data) {
		log('KIWI hin+rück', args.flyFrom, args.flyTo, von, bis, nMin, nMax);
		data = await callTool('search-flight', args);
		mkdirSync(CACHE_DIR, {recursive: true});
		writeFileSync(file, JSON.stringify({t: Date.now(), data}));
	}
	return (data.itineraries || [])
		.filter(i => typeof i.price === 'number' && i.outbound?.segments?.length && i.inbound?.segments?.length)
		.map(i => ({price: i.price / personen, hin: sektor(i.outbound), rueck: sektor(i.inbound), bookingUrl: sicher(i.bookingUrl), baggage: gepaeckInfo(i.baggage), source: 'Kiwi.com'}));
}

/** „Wohin für X €?“: billigste Ziele ab den Startflughäfen, ein Treffer je Stadt. ziel: 'anywhere', 'Europe' oder ein Ländercode (ES, PT …). */
export async function searchAnywhere(fromIatas, ziel, {von, bis, nMin = null, nMax = null, budget = null, gepaeck = 'klein', personen = 1}) {
	const args = {flyFrom: fromIatas.join(','), flyTo: ziel || 'anywhere', departureDate: ddmmyyyy(von), currency: 'EUR', locale: 'de', sort: 'price', one_for_city: true, ...taschen(gepaeck, personen)};
	if (bis && bis !== von) args.departureDateTo = ddmmyyyy(bis);
	if (nMin != null) { args.nights_in_dst_from = nMin; args.nights_in_dst_to = nMax ?? nMin; }
	if (budget) args.price_to = Math.round(budget * personen);
	const file = `${CACHE_DIR}/${createHash('sha1').update(JSON.stringify(args)).digest('hex')}.json`;
	let data;
	try { const c = JSON.parse(readFileSync(file, 'utf8')); if (Date.now() - c.t < TTL_MS) data = c.data; } catch {}
	if (!data) {
		log('KIWI wohin', args.flyFrom, args.flyTo, von, bis);
		data = await callTool('search-flight', args);
		mkdirSync(CACHE_DIR, {recursive: true});
		writeFileSync(file, JSON.stringify({t: Date.now(), data}));
	}
	return (data.itineraries || []).filter(i => typeof i.price === 'number' && i.outbound?.segments?.length).map(i => {
		const hin = sektor(i.outbound), ende = i.outbound.segments.at(-1);
		return {price: i.price / personen, stadt: ende.toCity || hin.to, land: ende.toCountry || '', iata: hin.toIata, hin, rueck: i.inbound?.segments?.length ? sektor(i.inbound) : null,
			bookingUrl: sicher(i.bookingUrl), baggage: gepaeckInfo(i.baggage)};
	});
}
