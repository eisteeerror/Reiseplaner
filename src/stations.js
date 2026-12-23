// Fernverkehrs-Bahnhöfe (aus db-hafas-stations, CC BY 4.0) für die Suche nach
// alternativen Ein- und Ausstiegsbahnhöfen.
import {haversineKm} from './util.js';
import STATIONS from '../data/fern-stations.json' with {type: 'json'};
const byId = new Map(STATIONS.map(s => [s.id, s]));
export {STATIONS};

export const stationById = (id) => byId.get(String(id));

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ').trim();
// Deutsche Namen von Städten, deren Bahnhöfe in den Daten landessprachlich heißen ("Brüssel" -> Bruxelles Midi statt Flughafen Zaventem)
export const STADT_DE = {brussel: 'bruxelles', bruessel: 'bruxelles', mailand: 'milano', venedig: 'venezia', rom: 'roma', prag: 'praha', warschau: 'warszawa',
	genf: 'geneve', luttich: 'liege', luettich: 'liege', florenz: 'firenze', turin: 'torino', posen: 'poznan', danzig: 'gdansk', krakau: 'krakow',
	pressburg: 'bratislava', laibach: 'ljubljana', agram: 'zagreb', strassburg: 'strasbourg', luxemburg: 'luxembourg', mulhausen: 'mulhouse', muelhausen: 'mulhouse'};
export const ausDeutsch = (n) => STADT_DE[n] || n;
// Umschrift (Muenchen = München) und kleine Tippfehler (Dortmnd) für die Ortssuche
export const umschrift = (n) => n.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u');
export function tippAbstand(a, b, max) {
	if (Math.abs(a.length - b.length) > max) return max + 1;
	let v = Array.from({length: b.length + 1}, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const w = [i];
		for (let j = 1; j <= b.length; j++) w[j] = Math.min(v[j] + 1, w[j - 1] + 1, v[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		v = w;
	}
	return v[b.length];
}
export const tippErlaubt = (n) => n.length >= 8 ? 2 : n.length >= 4 ? 1 : 0;
// Englische Namen (Munich landete sonst am Flughafen)
Object.assign(STADT_DE, {munich: 'munchen', cologne: 'koln', nuremberg: 'nurnberg', hanover: 'hannover', vienna: 'wien', prague: 'praha', warsaw: 'warszawa',
	brussels: 'bruxelles', copenhagen: 'kobenhavn', milan: 'milano', rome: 'roma', venice: 'venezia', lisbon: 'lisboa', geneva: 'geneve', florence: 'firenze', naples: 'napoli', turin: 'torino', cracow: 'krakow'});
STADT_DE.kopenhagen = 'kobenhavn'; STADT_DE.neapel = 'napoli'; STADT_DE.lissabon = 'lisboa'; STADT_DE.nizza = 'nice'; STADT_DE.athen = 'athina'; STADT_DE.stettin = 'szczecin';
// Hauptbahnhof einer Stadt, wenn der „wichtigste“ laut Fahrgastzahl nicht der ist, an dem man ankommen will (Paris Nord statt Austerlitz)
const HAUPT = {paris: 'Paris Nord', milano: 'Milano Centrale', venezia: 'Venezia Santa Lucia', nice: 'Nice Ville'};
// Große Bahnhöfe, die in der lokalen Liste fehlen (Koordinaten aus Transitous, Nummern = UIC-Bahnhofsnummern)
export const EXTRA = {
	praha: {id: '5400014', name: 'Praha hl.n.', lat: 50.08309, lon: 14.43598},
	roma: {id: '8308409', name: 'Roma Termini', lat: 41.900503, lon: 12.502027},
	kobenhavn: {id: '8600626', name: 'København H', lat: 55.67291, lon: 12.565471},
	napoli: {id: '8309218', name: 'Napoli Centrale', lat: 40.852232, lon: 14.27291},
	szczecin: {id: '5100217', name: 'Szczecin Główny', lat: 53.41848, lon: 14.549753},
};
const FLUGHAFEN = /airport|flughafen|aeroport|luchthaven|aeroporto|lotnisko/i;
const N = STATIONS.map(s => ({s, n: norm(s.name)}));

/** Lokale Suche nach Namen, z. B. "Dortmund" -> Dortmund Hbf, "Brüssel" -> Bruxelles Midi. Flughafenbahnhöfe nur, wenn danach gefragt wird. */
export function findStationByName(q) {
	const n = ausDeutsch(norm(q));
	if (!n) return undefined;
	if (EXTRA[n]) return EXTRA[n];
	if (HAUPT[n]) { const h = N.find(x => x.s.name === HAUPT[n]); if (h) return h.s; }
	const exakt = N.find(x => x.n === n) || N.find(x => x.n === `${n} hbf`);
	if (exakt) return exakt.s;
	const ohneFlug = (x) => FLUGHAFEN.test(n) || !FLUGHAFEN.test(x.s.name);
	// Bahnhöfe der Stadt (Name beginnt mit dem ganzen Wort), wichtigster zuerst: "Basel" -> Basel SBB, nicht "Bernau" für "Bern"
	const stadt = N.filter(x => ohneFlug(x) && (x.n.startsWith(n + ' ') || x.n === n)).sort((a, b) => (b.s.w || 0) - (a.s.w || 0));
	if (stadt.length) return stadt[0].s;
	const anfang = (N.find(x => ohneFlug(x) && x.n.startsWith(n)) || N.find(x => x.n.startsWith(n)))?.s;
	if (anfang) return anfang;
	// Umschrift, Wörter in anderer Reihenfolge („Flughafen Köln“), dann kleine Tippfehler im Stadtnamen
	const u = umschrift(n);
	const wichtig = (l) => l.sort((a, b) => (b.s.w || 0) - (a.s.w || 0))[0]?.s;
	const umg = wichtig(N.filter(x => ohneFlug(x) && (umschrift(x.n).startsWith(u + ' ') || umschrift(x.n) === u)));
	if (umg) return umg;
	const woerter = n.split(' ');
	if (woerter.length > 1) { const w = wichtig(N.filter(x => woerter.every(t => x.n.split(' ').some(y => y.startsWith(t))))); if (w) return w; }
	const max = tippErlaubt(u);
	if (!max) return undefined;
	return wichtig(N.filter(x => ohneFlug(x) && tippAbstand(u, umschrift(x.n.split(' ')[0]), max) <= max));
}

/**
 * ICE-Bahnhöfe im Umkreis, nach Bedeutung (Fahrgastgewicht) sortiert.
 * Das sind die Kandidaten, an denen man aus dem D-Ticket-Netz ins Fernverkehrsticket wechseln kann.
 */
export function nearbyHubs(center, {radiusKm = 80, max = 6, minWeight = 150000, minKm = 12} = {}) {
	const picked = [];
	const cands = STATIONS
		.filter(s => s.ice && s.w >= minWeight && s.id !== center.id)
		.map(s => ({...s, km: haversineKm(center, s)}))
		// Bahnhöfe in derselben Stadt bringen preislich nichts (gleicher Tarifpunkt)
		.filter(s => s.km >= minKm && s.km <= radiusKm)
		.sort((a, b) => b.w - a.w);
	for (const s of cands) {
		if (picked.length >= max) break;
		if (picked.some(p => haversineKm(p, s) < 5)) continue; // z. B. Köln Hbf vs. Köln Messe/Deutz
		picked.push(s);
	}
	return picked;
}

/** Nächster Fernbahnhof zu einer Koordinate (für die Zuordnung Transitous-Halt -> DB-Bahnhofsnummer). */
export function nearestStation(lat, lon, maxKm = 1.2) {
	let best = null, bestKm = Infinity;
	// Auch die großen Bahnhöfe aus EXTRA (Prag, Rom …), sonst fehlen dorthin alle Bahnverbindungen
	for (const s of [...STATIONS, ...Object.values(EXTRA)]) {
		if (Math.abs(s.lat - lat) > 0.05 || Math.abs(s.lon - lon) > 0.08) continue;
		const km = haversineKm({lat, lon}, s);
		if (km < bestKm) { best = s; bestKm = km; }
	}
	return bestKm <= maxKm ? best : null;
}

/** Bahnhöfe in der Nähe einer Position (für „Meinen Standort verwenden“): bis zu n Stück im Umkreis von maxKm,
 *  der wichtigste nahe Bahnhof zuerst (Entfernung, aufgewogen mit der Bedeutung des Bahnhofs). Nichts wird gespeichert. */
export function bahnhoefeNahe(lat, lon, {n = 3, maxKm = 40} = {}) {
	if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return [];
	const nah = [];
	for (const s of STATIONS) {
		if (Math.abs(s.lat - lat) > 0.5 || Math.abs(s.lon - lon) > 0.8 || FLUGHAFEN.test(s.name)) continue;
		const km = haversineKm({lat, lon}, s);
		if (km <= maxKm) nah.push({s, km});
	}
	const rang = ({s, km}) => (km + 0.5) / (1 + Math.log10(Math.max(1, s.w || 1)) / 3);
	return nah.sort((a, b) => rang(a) - rang(b)).slice(0, n).map(({s, km}) => ({name: s.name, km: Math.round(km * 10) / 10}));
}
