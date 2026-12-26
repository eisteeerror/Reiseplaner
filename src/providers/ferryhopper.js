// Fähren über den öffentlichen MCP-Server von Ferryhopper (https://ferryhopper.github.io/fh-mcp): ohne Schlüssel,
// eigene Anwendungen ausdrücklich erwünscht. Regeln: fester Client-Name, rund 6 Anfragen je Sekunde, Suchergebnisse
// höchstens 15 Minuten speichern. Nur suchen und Buchungslink holen, nie selbst buchen.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {log, rateLimiter} from '../util.js';
import {inRoot} from '../paths.js';

const URL_ = 'https://mcp.ferryhopper.com/mcp';
const NAME = 'reiseplaner', VERSION = '0.3';
const CACHE_DIR = inRoot('.cache', 'ferryhopper');
const TTL_MS = 15 * 60e3;
const throttle = rateLimiter(400);
let rpcId = 0, bereit = null;

async function rpc(method, params) {
	const res = await throttle(() => fetch(URL_, {
		method: 'POST',
		headers: {'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'User-Agent': `${NAME}/${VERSION}`, 'MCP-Protocol-Version': '2025-06-18'},
		body: JSON.stringify({jsonrpc: '2.0', id: ++rpcId, method, params}),
		signal: AbortSignal.timeout(45000),
	}));
	if (res.status === 429) throw new Error('Ferryhopper: zu viele Anfragen, bitte gleich noch einmal.');
	if (!res.ok) throw new Error(`Ferryhopper HTTP ${res.status}`);
	const text = await res.text();
	const json = text.trim().startsWith('{') ? JSON.parse(text) : JSON.parse(text.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).at(-1) || '{}');
	if (json.error) throw new Error(`Ferryhopper: ${json.error.message || 'Fehler'}`);
	return json.result || {};
}
// Der Server ist zustandslos; initialize schickt einmal den Client-Namen (für deren Statistik und Support)
const anmelden = () => bereit ||= rpc('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: NAME, version: VERSION, title: 'Reiseplaner (privates Projekt)'}}).catch(e => { bereit = null; throw e; });

async function tool(name, args) {
	await anmelden();
	const r = await rpc('tools/call', {name, arguments: args});
	const data = r.structuredContent || (r.content?.[0]?.text ? (() => { try { return JSON.parse(r.content[0].text); } catch { return null; } })() : null);
	if (r.isError || !data) throw new Error(`Ferryhopper: ${r.content?.[0]?.text?.slice(0, 200) || 'leere Antwort'}`);
	return data;
}

const ART = {SEAT: 'Sitzplatz', DECK: 'Deck', CABIN: 'Kabine'};
/** Fährverbindungen an einem Tag. Preis: günstigster Platz ohne Fahrzeug, laut Ferryhopper ein Richtwert. */
export async function faehren(von, nach, tag) {
	const args = {legs: [{departureLocation: von, arrivalLocation: nach, departureDate: tag}]};
	const file = `${CACHE_DIR}/${createHash('sha1').update(JSON.stringify(args)).digest('hex')}.json`;
	let data, t = Date.now();
	try { const c = JSON.parse(readFileSync(file, 'utf8')); if (Date.now() - c.t < TTL_MS) { data = c.data; t = c.t; } } catch {}
	if (!data) {
		log('FERRYHOPPER', von, nach, tag);
		data = await tool('search_ferry_trips', args);
		try { mkdirSync(CACHE_DIR, {recursive: true}); writeFileSync(file, JSON.stringify({t: t = Date.now(), data})); } catch {}
	}
	const out = [];
	for (const o of data.legs?.[0]?.options || []) {
		const segs = o.segments || [];
		if (!segs.length) continue;
		// Je Abschnitt der billigste Platz (Sitz/Deck vor Kabine, wenn gleich teuer)
		let preis = 0, arten = [];
		for (const s of segs) {
			const a = (s.accommodations || []).filter(x => x.expectedPrice?.totalPriceInCents > 0).sort((x, y) => x.expectedPrice.totalPriceInCents - y.expectedPrice.totalPriceInCents)[0];
			if (!a) { preis = null; break; }
			preis += a.expectedPrice.totalPriceInCents / 100; arten.push(ART[a.classAnalysis?.category] || 'Platz');
		}
		if (preis == null) continue;
		out.push({id: o.id, stand: new Date(t).toISOString(), price: Math.round(preis * 100) / 100, platz: [...new Set(arten)].join(' und '),
			segments: segs.map(s => ({from: s.departurePort?.name, to: s.arrivalPort?.name, dep: s.departureDateTime, arr: s.arrivalDateTime, firma: s.marketingCompany?.name || s.ownerCompany?.name || 'Fähre', schiff: s.vessel?.name || null}))});
	}
	return out.sort((a, b) => a.price - b.price);
}

/** Buchungslink zu Ferryhopper für eine gefundene Fahrt (ohne Partnerkennung). */
export async function buchungslink(id) {
	try { const d = await tool('get_booking_link', {tripIds: [id]}); return /^https:\/\//.test(d.deepLink || '') ? d.deepLink : null; }
	catch (e) { log('ferryhopper link', e.message); return null; }
}
