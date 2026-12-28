// Deutsche Bahn über db-vendo-client (inoffizielle Schnittstelle der DB-Navigator-App).
// Liefert Verbindungen, Sparpreise (bestprice) und "nur D-Ticket"-Verbindungen.
import {createClient} from 'db-vendo-client';
import {profile as dbProfile} from 'db-vendo-client/p/db/index.js';
import {data as loyaltyCards} from 'db-vendo-client/format/loyalty-cards.js';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync, existsSync} from 'node:fs';
import {rateLimiter, log} from '../util.js';
import {inRoot} from '../paths.js';
import {join} from 'node:path';

const USER_AGENT = process.env.REISE_USER_AGENT || 'reiseplaner-private';
// enrichStations: eigene (leere) Anreicherung statt 290.000 Stationen beim Start zu laden
const client = createClient(dbProfile, USER_AGENT, {enrichStations: (ctx, stop) => stop});
const limit = rateLimiter(Number(process.env.REISE_DB_INTERVAL_MS || 1100)); // < 60 Req/min
const CACHE_DIR = inRoot('.cache', 'db');
const TTL_MS = 6 * 3600 * 1000;
mkdirSync(CACHE_DIR, {recursive: true});

let requestCount = 0;
export const dbRequestCount = () => requestCount;

const BLOCKED_MSG = 'Die DB lässt automatische Preisabfragen derzeit nicht zu (sie sperrt Programme seit Juli 2026 generell). Angezeigt wird eine grobe Schätzung; den echten Preis zeigt der bahn.de-Link.';
let blockedUntil = 0;

async function cached(key, fn) {
	const h = createHash('sha1').update(JSON.stringify(key)).digest('hex');
	const file = join(CACHE_DIR, h + '.json');
	if (existsSync(file)) {
		const {t, v} = JSON.parse(readFileSync(file, 'utf8'));
		if (Date.now() - t < TTL_MS) return v;
	}
	if (Date.now() < blockedUntil) throw new Error(BLOCKED_MSG);
	let v;
	try {
		v = await limit(() => { requestCount++; log('DB', key[0], key[1], key[2]); return fn(); });
	} catch (e) {
		if (/OPS_BLOCKED/.test(e.message) || e.statusCode === 452 || e.response?.status === 452)
		{ blockedUntil = Date.now() + 2 * 60 * 1000; throw new Error(BLOCKED_MSG); } // 2 min Pause statt weiter anzufragen
		throw e;
	}
	try { mkdirSync(CACHE_DIR, {recursive: true}); writeFileSync(file, JSON.stringify({t: Date.now(), v})); } catch {}
	return v;
}

const regionalOnly = {nationalExpress: false, national: false};

function baseOpts(prefs) {
	const o = {};
	if (prefs.bahncard) o.loyaltyCard = parseBahncard(prefs.bahncard);
	if (prefs.age) o.age = prefs.age;
	return o;
}

/** "bc25" / "bc50" (2. Klasse) -> db-vendo-client loyaltyCard */
function parseBahncard(s) {
	const m = /^bc(25|50|100)$/i.exec(s);
	if (!m) throw new Error(`Unbekannte BahnCard "${s}" (erlaubt: bc25, bc50, bc100)`);
	return {type: loyaltyCards.BAHNCARD, discount: Number(m[1]), class: 2};
}

export async function locate(name) {
	const res = await cached(['loc', name], () => client.locations(name, {results: 5, addresses: false, poi: false}));
	if (!res.length) throw new Error(`Ort nicht gefunden: ${name}`);
	return res.find(r => r.type === 'stop' || r.type === 'station') || res[0];
}

/** Sparpreis-Suche über den ganzen Tag (Tagesbestpreis). */
export async function bestPrices(from, to, day, prefs = {}) {
	const opts = {departure: day, bestprice: true, deutschlandTicketDiscount: !!prefs.deutschlandticket, ...baseOpts(prefs)};
	const r = await cached(['best', from, to, day.toISOString(), opts.deutschlandTicketDiscount, prefs.bahncard], () => client.journeys(from, to, opts));
	return r.journeys;
}

/** Normale Verbindungssuche ab Zeitpunkt, optional mit Folgeseiten. */
export async function journeys(from, to, departure, prefs = {}, pages = 1, stopovers = false) {
	const all = [];
	let ref = null;
	for (let i = 0; i < pages; i++) {
		const opts = ref ? {laterThan: ref} : {departure};
		Object.assign(opts, {stopovers, deutschlandTicketDiscount: !!prefs.deutschlandticket, ...baseOpts(prefs)});
		const r = await cached(['jny', from, to, ref || departure.toISOString(), prefs.bahncard, prefs.deutschlandticket, stopovers], () => client.journeys(from, to, opts));
		all.push(...r.journeys);
		ref = r.laterRef;
		if (!ref) break;
	}
	return all;
}

/** Nur Verbindungen, die mit dem Deutschlandticket fahrbar sind (Nahverkehr, Busse, S-Bahn ...). */
async function dticketQuery(from, to, when, outFrwd) {
	const opts = {deutschlandTicketConnectionsOnly: true, products: regionalOnly, results: 6};
	opts[outFrwd ? 'departure' : 'arrival'] = when;
	// Auf 10 Minuten runden, damit der Cache greift
	const slot = new Date(Math.floor(when.getTime() / 600000) * 600000).toISOString();
	const r = await cached(['dt', from, to, slot, outFrwd], () => client.journeys(from, to, opts));
	return r.journeys;
}

/** Späteste D-Ticket-Verbindung, die bis `latest` ankommt. */
export async function dticketArriveBy(from, to, latest) {
	const js = (await dticketQuery(from, to, latest, false))
		.filter(j => new Date(arrivalOf(j)) <= latest);
	return js.sort((a, b) => new Date(departureOf(b)) - new Date(departureOf(a)))[0] || null;
}

/** Früheste D-Ticket-Verbindung ab `earliest`. */
export async function dticketDepartAfter(from, to, earliest) {
	const js = (await dticketQuery(from, to, earliest, true))
		.filter(j => new Date(departureOf(j)) >= earliest);
	return js.sort((a, b) => new Date(arrivalOf(a)) - new Date(arrivalOf(b)))[0] || null;
}

/** Alle reinen D-Ticket-Verbindungen eines Tages ab `from` Zeitpunkt (für "Zeit egal"-Modus). */
export async function dticketDay(from, to, departure, pages = 3) {
	const all = [];
	let ref = null;
	for (let i = 0; i < pages; i++) {
		const opts = ref ? {laterThan: ref} : {departure};
		Object.assign(opts, {deutschlandTicketConnectionsOnly: true, products: regionalOnly});
		const r = await cached(['dtday', from, to, ref || departure.toISOString()], () => client.journeys(from, to, opts));
		all.push(...r.journeys);
		ref = r.laterRef;
		if (!ref) break;
	}
	return all;
}

export const departureOf = (j) => j.legs[0].departure || j.legs[0].plannedDeparture;
export const arrivalOf = (j) => j.legs.at(-1).arrival || j.legs.at(-1).plannedArrival;

/** Wandelt eine FPTF-Journey in unser einheitliches Segment-Format. */
// Verspätung in Minuten, Ausfall und Gleis, sobald die Fahrplanquelle Echtzeit liefert
export function echtzeit(l) {
	if (l.walking) return {};
	const min = (ist, plan) => ist && plan ? Math.round((new Date(ist) - new Date(plan)) / 60e3) : null;
	const r = {};
	if (l.realtime) { r.echtzeit = true; r.plusAb = min(l.departure, l.plannedDeparture); r.plusAn = min(l.arrival, l.plannedArrival); if (l.plannedDeparture) r.planDep = l.plannedDeparture; }
	if (l.cancelled) r.ausfall = true;
	if (l.originStart) r.startetHier = true;
	if (l.originStart) r.startetHier = true;
	if (l.departurePlatform) r.gleis = l.departurePlatform;
	if (l.arrivalPlatform) r.gleisAn = l.arrivalPlatform;
	return r;
}
export function toSegments(j, {ticket}) {
	return j.legs.map(l => ({
		mode: l.walking ? 'walk' : (l.line?.product || 'train'),
		line: l.walking ? 'Fußweg' : (l.line?.name || l.line?.fahrtNr || '?'),
		from: l.origin?.name, to: l.destination?.name,
		dep: l.departure || l.plannedDeparture, arr: l.arrival || l.plannedArrival,
		ticket: l.walking ? null : ticket,
		...echtzeit(l),
	}));
}

export const isRegionalLeg = (l) => l.walking || !['nationalExpress', 'national'].includes(l.line?.product);
