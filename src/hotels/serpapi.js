// Unterkünfte über SerpApi (Engine google_hotels). Kostenloser Plan: 250 Suchen/Monat – geteilt mit der Flugsuche.
// Darum: jede Antwort mindestens 12 h zwischenspeichern und jede echte Suche im selben Zähler wie die Flüge zählen
// (.cache/serpapi-usage.json, gleiches Format wie src/providers/flights.js).
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {inRoot} from '../paths.js';
import {log} from '../util.js';

const MIN_TTL_H = 12;
const cfg = {
	cacheDir: inRoot('.cache', 'hotels'),
	usageFile: inRoot('.cache', 'serpapi-usage.json'),
	ttlHours: 24,
	monthlyLimit: 200,
	fetch: (...a) => globalThis.fetch(...a),
	apiKey: () => process.env.SERPAPI_KEY,
};

/** Einstellungen ändern (auch für Tests). ttlHours wird nie unter 12 h gesetzt. */
export function configureHotels(o = {}) {
	for (const k of Object.keys(o)) if (o[k] !== undefined && k in cfg) cfg[k] = o[k];
	if (!(cfg.ttlHours >= MIN_TTL_H)) cfg.ttlHours = MIN_TTL_H;
	return {...cfg};
}

export const hotelsEnabled = () => !!cfg.apiKey();

const month = () => new Date().toISOString().slice(0, 7);
/** Verbrauch diesen Monat (Flüge + Unterkünfte zusammen). */
export function serpUsage() {
	try { const u = JSON.parse(readFileSync(cfg.usageFile, 'utf8')); if (u.month === month()) return {month: u.month, count: u.count || 0}; } catch {}
	return {month: month(), count: 0};
}
export const searchesLeft = () => Math.max(0, cfg.monthlyLimit - serpUsage().count);
function countSearch() {
	const u = serpUsage(); u.count++;
	mkdirSync(join(cfg.usageFile, '..'), {recursive: true});
	writeFileSync(cfg.usageFile, JSON.stringify(u));
	return u.count;
}

const cacheFile = (params) => {
	const sorted = Object.keys(params).sort().map(k => [k, params[k]]);
	return join(cfg.cacheDir, createHash('sha1').update(JSON.stringify(sorted)).digest('hex') + '.json');
};

/** Nur aus dem Cache lesen (kostet nichts). null, wenn nichts Frisches da ist. */
export function cachedHotelSearch(params) {
	try {
		const c = JSON.parse(readFileSync(cacheFile(params), 'utf8'));
		if (Date.now() - c.t < cfg.ttlHours * 3600e3) return {...c.data, stand: new Date(c.t).toISOString()};
	} catch {}
	return null;
}

/**
 * Eine google_hotels-Abfrage. params ohne api_key/engine, z. B. {q, check_in_date, check_out_date, adults}.
 * Gibt {data, fromCache} zurück, data.stand = wann Google diese Preise genannt hat. Wirft, wenn das Monatslimit erreicht ist oder SerpApi einen Fehler meldet.
 */
export async function hotelSearch(params) {
	const hit = cachedHotelSearch(params);
	if (hit) return {data: hit, fromCache: true};
	if (!cfg.apiKey()) throw new Error('Kein SERPAPI_KEY gesetzt (in .env neben dem Programm eintragen)');
	if (serpUsage().count >= cfg.monthlyLimit)
		throw new Error(`Monatslimit für SerpApi erreicht (${cfg.monthlyLimit} Suchen, Flüge und Unterkünfte zusammen)`);
	const qs = new URLSearchParams({engine: 'google_hotels', ...stringify(params), api_key: cfg.apiKey()});
	log('HOTELS', params.q, params.check_in_date, params.check_out_date, params.vacation_rentals ? 'Ferienwohnungen' : 'Hotels');
	const res = await cfg.fetch(`https://serpapi.com/search.json?${qs}`, {signal: AbortSignal.timeout(60000)});
	countSearch(); // auch fehlgeschlagene Suchen können Kontingent kosten
	if (!res.ok) throw new Error(`SerpApi HTTP ${res.status}`);
	const data = await res.json();
	if (data.error) {
		// "Google hasn't returned any results" ist kein Fehler, nur leer -> auch zwischenspeichern
		if (/no results|hasn't returned any results/i.test(data.error)) return save(params, {properties: []});
		throw new Error(`SerpApi: ${data.error}`);
	}
	return save(params, data);
}

function save(params, data) {
	mkdirSync(cfg.cacheDir, {recursive: true});
	const t = Date.now();
	writeFileSync(cacheFile(params), JSON.stringify({t, data}));
	return {data: {...data, stand: new Date(t).toISOString()}, fromCache: false};
}

const stringify = (p) => Object.fromEntries(Object.entries(p).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)]));
