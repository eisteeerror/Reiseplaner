// Fahrpläne über Transitous (https://transitous.org), einen offenen Routenplaner auf Basis von MOTIS.
// Keine Preise, aber Nah- und Fernverkehr – und keine Bot-Sperren.
// Nutzungsregeln: nicht-kommerziell, wenig Last, User-Agent mit Kontaktangabe (Einstellung "contact").
import {inDeutschlandKoord} from '../deutschland.js';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync, existsSync} from 'node:fs';
import {join} from 'node:path';
import {rateLimiter, log} from '../util.js';
import {inRoot} from '../paths.js';

const BASE = 'https://api.transitous.org';
const CACHE_DIR = inRoot('.cache', 'transitous');
const TTL_MS = 24 * 3600 * 1000;
let fahrplanEnde = null;
/** Letzter Tag mit veröffentlichten Fahrplänen, sobald Transitous ihn einmal genannt hat (sonst null). */
export const fahrplanBis = () => fahrplanEnde;
const limit = rateLimiter(1000, {gleichzeitig: 2}); // höchstens 1 neue Anfrage pro Sekunde, höchstens 2 auf einmal
mkdirSync(CACHE_DIR, {recursive: true});

let contact = process.env.TRANSITOUS_CONTACT || '';
export const setContact = (c) => { if (c) contact = c; };
let calls = 0;
export const transitousCalls = () => calls;

// Nur Verkehrsmittel, die mit dem Deutschlandticket fahren
export const DTICKET_MODES = 'REGIONAL_RAIL,SUBURBAN,BUS,TRAM,SUBWAY,FERRY';
export const RAIL_MODES = 'RAIL';

async function get(path, params) {
	if (!contact) throw new Error('Für Transitous fehlt deine Kontaktangabe (E-Mail oder Webseite). Bitte unter „Einstellungen → Zugänge“ eintragen.');
	const qs = new URLSearchParams(params).toString();
	const file = join(CACHE_DIR, createHash('sha1').update(path + '?' + qs).digest('hex') + '.json');
	// Fahrten in den nächsten 24 Stunden: Verspätungen ändern sich, deshalb nur 3 Minuten aus dem Speicher
	const zeit = Date.parse(params?.time || '');
	const ttl = Number.isFinite(zeit) && zeit < Date.now() + 24 * 3600e3 && zeit > Date.now() - 6 * 3600e3 ? 3 * 60e3 : TTL_MS;
	if (existsSync(file)) {
		const {t, v} = JSON.parse(readFileSync(file, 'utf8'));
		if (Date.now() - t < ttl) return v;
	}
	const res = await limit(() => {
		calls++;
		log('TRANSITOUS', path, qs);
		return fetch(`${BASE}${path}?${qs}`, {headers: {'User-Agent': `Reiseplaner/0.3 (privates Projekt; ${contact})`, Accept: 'application/json'}});
	});
	if (res.status === 429) throw new Error('Transitous: zu viele Anfragen, bitte etwas später erneut suchen.');
	if (!res.ok) {
		// Nach dem Ende der veröffentlichten Fahrpläne (meist zwei bis drei Monate voraus) antwortet Transitous mit 400
		const text = await res.text().catch(() => '');
		const m = text.match(/outside of loaded timetable window \[[^,]+, (\d{4}-\d{2}-\d{2})/);
		if (m) { fahrplanEnde = m[1]; const e = new Error(`Für diesen Tag gibt es noch keine Fahrpläne (die offenen Fahrplandaten reichen bis ${m[1].split('-').reverse().join('.')}).`); e.code = 'FAHRPLAN_ENDE'; e.bis = m[1]; throw e; }
		throw new Error(`Transitous HTTP ${res.status}`);
	}
	const v = await res.json();
	// Kartenlinien und Fußweg-Anweisungen braucht der Planer nicht: nicht speichern (spart den Großteil des Platzes)
	try { mkdirSync(CACHE_DIR, {recursive: true}); writeFileSync(file, JSON.stringify({t: Date.now(), v}, (k, x) => (k === 'legGeometry' || k === 'steps' || k === 'alerts' ? undefined : x))); } catch {}
	return v;
}

const place = (p) => p.stopId && !p.lat ? p.stopId : `${p.lat},${p.lon}`;

const PRODUCT = {
	HIGHSPEED_RAIL: 'nationalExpress', LONG_DISTANCE: 'national', NIGHT_RAIL: 'national',
	REGIONAL_FAST_RAIL: 'regionalExpress', REGIONAL_RAIL: 'regional', SUBURBAN: 'suburban',
	SUBWAY: 'subway', TRAM: 'tram', BUS: 'bus', COACH: 'coach', FERRY: 'ferry', AIRPLANE: 'flight',
};

/** MOTIS-Itinerary -> gleiches Format wie db-vendo-client (FPTF), damit der Planer beides versteht. */
function toJourney(it, von, bis) {
	// Bei Koordinaten statt Haltestelle nennt MOTIS die Enden „START“ und „END“: durch die echten Ortsnamen ersetzen
	const echt = (n) => n === 'START' ? von?.name || 'Start' : n === 'END' ? bis?.name || 'Ziel' : n;
	return {
		source: 'transitous',
		legs: it.legs.map(l => {
			const walking = ['WALK', 'BIKE', 'CAR'].includes(l.mode);
			const stop = (p) => ({id: p.stopId || `${p.lat},${p.lon}`, name: echt(p.name), location: {latitude: p.lat, longitude: p.lon}});
			return {
				walking,
				origin: stop(l.from), destination: stop(l.to),
				departure: l.startTime, arrival: l.endTime,
				// Echtzeit am Reisetag: Plan, Ausfall und Gleis (nur wenn Transitous sie kennt)
				...(l.realTime ? {realtime: true, plannedDeparture: l.scheduledStartTime || null, plannedArrival: l.scheduledEndTime || null} : {}),
				...(l.cancelled || l.tripCancelled ? {cancelled: true} : {}),
				// Beginnt der Zuglauf an diesem Halt? (tripFrom = erster Halt der Fahrt). Dann steht der Zug oft schon vorher am Gleis.
				...(!walking && l.tripFrom && (l.tripFrom.stopId === l.from?.stopId || (l.tripFrom.parentId && l.tripFrom.parentId === l.from?.parentId)) ? {originStart: true} : {}),
				// Beginnt der Zuglauf an diesem Halt? (tripFrom = erster Halt der Fahrt). Dann steht der Zug oft schon vorher am Gleis.
				...(!walking && l.tripFrom && (l.tripFrom.stopId === l.from?.stopId || (l.tripFrom.parentId && l.tripFrom.parentId === l.from?.parentId)) ? {originStart: true} : {}),
				...(!walking && l.from?.track ? {departurePlatform: String(l.from.track)} : {}),
				...(!walking && l.to?.track ? {arrivalPlatform: String(l.to.track)} : {}),
				line: walking ? undefined : {
					product: PRODUCT[l.mode] || 'regional',
					name: l.displayName || [l.routeShortName, l.tripShortName].filter(Boolean).join(' ') || l.mode,
					operator: l.agencyName,
				},
				stopovers: [l.from, ...(l.intermediateStops || []), l.to].map(p => ({
					stop: stop(p), arrival: p.arrival || null, departure: p.departure || null,
				})),
			};
		}),
	};
}

// Luftlinie in km (klein gehalten, damit transitous.js keine weiteren Abhängigkeiten braucht)
const luftKm = (a, b) => {
	const la1 = (a.lat ?? a.location?.latitude) * Math.PI / 180, la2 = (b.lat ?? b.location?.latitude) * Math.PI / 180;
	const dLa = la2 - la1, dLo = ((b.lon ?? b.location?.longitude) - (a.lon ?? a.location?.longitude)) * Math.PI / 180;
	return 12742 * Math.asin(Math.sqrt(Math.sin(dLa / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLo / 2) ** 2));
};
/** Start und Ziel liegen fast am selben Punkt (z. B. Bahnhof = Ziel): Fußweg statt Fahrplanabfrage. */
function fussweg(from, to, time, arriveBy) {
	const min = Math.max(1, Math.round(luftKm(from, to) * 1.3 / 4.5 * 60));
	const t = new Date(time).getTime(), ab = arriveBy ? t - min * 60e3 : t;
	const stop = (p, n) => ({id: `${p.lat},${p.lon}`, name: p.name || n, location: {latitude: p.lat, longitude: p.lon}});
	return [{source: 'transitous', legs: [{walking: true, origin: stop(from, 'Start'), destination: stop(to, 'Ziel'),
		departure: new Date(ab).toISOString(), arrival: new Date(ab + min * 60e3).toISOString(), stopovers: []}]}];
}

async function plan(from, to, {time, arriveBy = false, modes = RAIL_MODES, windowSec = 3600 * 4, maxTransfers, fussMin}) {
	if (from?.lat != null && to?.lat != null && luftKm(from, to) < 0.8) return fussweg(from, to, time, arriveBy);
	const params = {
		fromPlace: place(from), toPlace: place(to), time: new Date(time).toISOString(),
		arriveBy: String(arriveBy), transitModes: modes, searchWindow: String(windowSec),
	};
	if (maxTransfers != null) params.maxTransfers = String(maxTransfers);
	// Flughäfen: längerer Fußweg zum ersten bzw. vom letzten Halt (Terminals liegen oft weit vom Datenpunkt)
	if (fussMin) { params.maxPreTransitTime = String(fussMin * 60); params.maxPostTransitTime = String(fussMin * 60); }
	let data;
	try { data = await get('/api/v5/plan', params); } catch (e) {
		if (!/HTTP 404/.test(e.message)) throw e;
		data = await get('/api/v6/plan', params);
	}
	return (data.itineraries || []).map(it => toJourney(it, from, to));
}

/** Alle Bahnverbindungen (inkl. ICE) über einen Zeitraum. */
export const railJourneys = (from, to, time, windowSec) => plan(from, to, {time, windowSec});
/** Zug plus Nahverkehrsbus (Flughafen-Shuttles wie nach Charleroi), für die Anreise zu Flughäfen im Ausland. */
export async function airportJourneys(from, to, time, windowSec) {
	// Beginn auf 6-Stunden-Blöcke abrunden und das Fenster um einen Block verlängern (immer gleich lang): Flüge, die im
	// selben Block landen, teilen sich so eine Abfrage aus dem Zwischenspeicher, statt je Flug eine neue zu stellen.
	// Die Aufrufer filtern die Fahrten selbst nach ihrer Zeit.
	const SLOT = 6 * 3600e3, t = new Date(time).getTime(), t0 = Math.floor(t / SLOT) * SLOT;
	const o = {time: new Date(t0), windowSec: windowSec + SLOT / 1000, modes: 'RAIL,BUS,TRAM,SUBWAY,COACH'};
	// Erst mit normalem Fußweg (15 min), nur wenn nichts kommt mit bis zu 45 min (Terminal weit vom Datenpunkt)
	const js = await plan(from, to, {...o, fussMin: 15});
	return js.length ? js : plan(from, to, {...o, fussMin: 45});
}

/** Züge/Busse, die Transitous als Nahverkehr führt, für die das D-Ticket aber NICHT gilt
 *  (WESTbahn braucht das DeutschlandPlusTicket, Fernbusse und Flughafen-Expressbusse sind eigene Tarife). */
const NOT_DTICKET = /westbahn|^WB\b|flix|lufthansa|airport.?express|blablacar|eurolines/i;
// Das D-Ticket gilt nur in Deutschland, plus einige Grenzbahnhöfe. Das Land steckt in der Haltestellen-ID (IFOPT, z. B. "de:05913:…", "at:44:…").
const landVonId = (id) => (String(id || '').match(/_P?([a-zA-Z]{2}):/) || [])[1]?.toLowerCase() || null;
// Bahnhöfe im Ausland, bis zu denen das D-Ticket aus Deutschland gilt (Tarifbestimmungen D-Ticket V16, Abschnitt Ausland;
// Tønder laut Presseliste; Stand 21.12.2026). Ein Abschnitt gilt nur, wenn das andere Ende in Deutschland liegt:
// Lindau → Bregenz, Pasewalk → Szczecin oder Leer → Groningen sind also NICHT drin.
const GRENZ_OK = /\b(salzburg|kufstein|basel sbb|schaffhausen|venlo|kerkrade|enschede|hengelo|arnhem|t[øo]nder|[śs]winouj[śs]cie|reutte|ehrwald|lermoos|heiterwang|bichlbach|l[äa]hn|vils|pflach|musau|ulrichsbr[üu]cke)\b/i;
// Liegt im Ausland, zählt tariflich aber wie ein deutscher Bahnhof
const WIE_DE = /basel bad/i;
// Grenznahe Auslandsbahnhöfe, die die grobe Landesgrenze sonst für deutsch halten könnte
const FREMD = /\b(kreuzlingen|bregenz|szczecin|groningen|nieuweschans|s[łl]ubice|zgorzelec|kostrzyn|cheb|d[ěe][čc][íi]n|hörbranz|feldkirch|kerkrade|heerlen)\b/i;
const inDeutschland = (stop) => {
	if (WIE_DE.test(stop?.name || '')) return true;
	if (FREMD.test(stop?.name || '') || GRENZ_OK.test(stop?.name || '')) return false;
	const c = landVonId(stop?.id);
	if (c) return c === 'de';
	// Ohne Landeskennung (z. B. niederländische Bahnhöfe): nach Koordinaten entscheiden
	const lat = stop?.location?.latitude ?? stop?.lat, lon = stop?.location?.longitude ?? stop?.lon;
	return inDeutschlandKoord(lat, lon) ?? true;
};
const grenzOk = (stop) => GRENZ_OK.test(stop?.name || '');
/** Gilt das D-Ticket für diesen Abschnitt? Beide Enden in Deutschland, oder ein Ende in Deutschland und das andere ein erlaubter Grenzbahnhof. */
export const dticketLand = (l) => {
	const a = inDeutschland(l.origin), b = inDeutschland(l.destination);
	return (a && b) || (a && grenzOk(l.destination)) || (b && grenzOk(l.origin));
};
export const dticketValid = (j) => j.legs.every(l => l.walking || (!NOT_DTICKET.test(`${l.line?.operator || ''}|${l.line?.name || ''}`)
	&& (l.line?.product === 'nationalExpress' || l.line?.product === 'national' || dticketLand(l))));

/** Fernzüge, in denen das D-Ticket seit 13.12.2026 gilt (nur zwischen den genannten Orten). Bremen–Norddeich und
 *  Stuttgart–Konstanz führt Transitous schon als Regionalzug. */
const FERN_DT = [
	{zug: /\bICE\s*103[01]\b/i, orte: /rostock|bützow|schwerin|ludwigslust|hagenow|büchen|hamburg/i},
	{zug: /\b(IC|ICE)\b/i, orte: /rostock|ribnitz|velgast|stralsund/i},
	{zug: /\bIC\b/i, orte: /dresden|tharandt|freiberg|flöha|chemnitz/i},
];
export const dticketFernzug = (l) => {
	const name = `${l.line?.name || ''} ${l.line?.number || ''}`;
	const a = l.origin?.name || '', b = l.destination?.name || '';
	return FERN_DT.some(f => f.zug.test(name) && f.orte.test(a) && f.orte.test(b));
};

/** Alle reinen D-Ticket-Verbindungen eines Tages (ein Aufruf, lokal ausgewertet). */
export const dticketJourneys = async (from, to, time, windowSec = 19 * 3600) =>
	(await plan(from, to, {time, windowSec, modes: DTICKET_MODES})).filter(dticketValid);

const dep = (j) => j.legs.find(l => !l.walking)?.departure || j.legs[0].departure;
const arr = (j) => [...j.legs].reverse().find(l => !l.walking)?.arrival || j.legs.at(-1).arrival;

export async function dticketArriveBy(from, to, latest, dayStart) {
	const js = await dticketJourneys(from, to, dayStart);
	const passend = js.filter(j => new Date(arr(j)) <= latest).sort((a, b) => new Date(dep(b)) - new Date(dep(a)));
	const j = passend[0];
	if (!j) return null;
	// Die nächstfrühere Fahrt aus derselben Tagesliste (keine neue Abfrage): für „Sicherer: früher los“ bei knappem Umstieg
	const frueher = passend.find(x => new Date(arr(x)) < new Date(arr(j)) && new Date(dep(x)) < new Date(dep(j)));
	return frueher ? Object.assign(j, {frueher: {dep: dep(frueher), arr: arr(frueher), journey: frueher}}) : j;
}

export async function dticketDepartAfter(from, to, earliest, dayStart) {
	const js = await dticketJourneys(from, to, dayStart);
	return js.filter(j => new Date(dep(j)) >= earliest).sort((a, b) => new Date(arr(a)) - new Date(arr(b)))[0] || null;
}

/** Ort per Name finden (für Flixbus-Haltestellen, Adressen ...). */
export async function geocode(text) {
	const data = await get('/api/v1/geocode', {text, language: 'de'});
	const hit = (data || []).find(x => x.type === 'STOP') || (data || [])[0];
	if (!hit) throw new Error(`Ort nicht gefunden: ${text}`);
	return {id: hit.id || `${hit.lat},${hit.lon}`, name: hit.name, lat: hit.lat, lon: hit.lon};
}


/** Alle Halte, die ab einem Punkt nur mit D-Ticket-Verkehrsmitteln (Regionalzug, S-Bahn) erreichbar sind.
 *  Die Antwort ist groß (5 h ≈ 8 MB), deshalb nur Name, Lage und Dauer behalten und klein zwischenspeichern. */
export async function erreichbar(von, time, maxMin = 300) {
	if (!contact) throw new Error('Für Transitous fehlt deine Kontaktangabe (E-Mail oder Webseite). Bitte unter „Einstellungen → Zugänge“ eintragen.');
	const params = {one: `${von.lat},${von.lon}`, time: new Date(time).toISOString(), maxTravelTime: String(maxMin), transitModes: 'REGIONAL_RAIL,SUBURBAN,REGIONAL_FAST_RAIL', maxTransfers: '6'};
	const qs = new URLSearchParams(params).toString();
	const file = join(CACHE_DIR, 'erreichbar-' + createHash('sha1').update(qs).digest('hex') + '.json');
	if (existsSync(file)) {
		const {t, v} = JSON.parse(readFileSync(file, 'utf8'));
		if (Date.now() - t < 7 * 24 * 3600e3) return v;
	}
	const res = await limit(() => { calls++; log('TRANSITOUS', '/api/v1/one-to-all', qs); return fetch(`${BASE}/api/v1/one-to-all?${qs}`, {headers: {'User-Agent': `Reiseplaner/0.3 (privates Projekt; ${contact})`, Accept: 'application/json'}}); });
	if (res.status === 429) throw new Error('Transitous: zu viele Anfragen, bitte etwas später erneut suchen.');
	if (!res.ok) throw new Error(`Transitous HTTP ${res.status}`);
	const d = await res.json();
	const v = (d.all || []).filter(x => x.place?.lat != null).map(x => ({n: x.place.name, lat: Math.round(x.place.lat * 1e5) / 1e5, lon: Math.round(x.place.lon * 1e5) / 1e5, min: x.duration, k: x.k, an: x.place.arrival}));
	try { mkdirSync(CACHE_DIR, {recursive: true}); writeFileSync(file, JSON.stringify({t: Date.now(), v})); } catch {}
	return v;
}

/** Gilt das D-Ticket an diesem Bahnhof (Deutschland oder erlaubter Grenzbahnhof)? */
export const dticketBahnhof = (id, name) => (String(id).startsWith('80') && !FREMD.test(name || '')) || GRENZ_OK.test(name || '') || WIE_DE.test(name || '');
