// Nachgestellte Bahn-Antworten für den Demo-Modus (`npm run demo`). Preise und Zeiten sind AUSGEDACHT.
import * as dbReal from './providers/db.js';
import {stationById, findStationByName, STATIONS} from './stations.js';
import {AIRPORTS} from './providers/flights.js';

export function demoProviders() {
	const name = (id) => stationById(id)?.name || id;
	const day = (iso) => iso.slice(0, 10);
	const at = (d, hm) => new Date(`${d}T${hm}:00+01:00`).toISOString();
	const leg = (d, o, z, dep, arr, product, line) => ({origin: {id: o, name: name(o)}, destination: {id: z, name: name(z)},
		departure: at(d, dep), arrival: at(d, arr), line: {product, name: line}});
	const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
	const fern = (from, to, when) => {
		const d = day(when.toISOString()), h = hash(from + to);
		const base = 25 + (h % 70);
		return [['06:12', '11:40', 0], ['08:12', '13:40', 8], ['12:12', '17:40', 15], ['16:12', '21:40', -6]].map(([a, b, add], i) => ({
			legs: [leg(d, from, to, a, b, 'nationalExpress', `ICE ${500 + (h % 90) + i * 2}`)],
			price: {amount: Math.max(17.99, base + add) - 0.01},
		}));
	};
	const regional = (from, to, depIso, arrIso) => ({legs: [{origin: {id: from, name: name(from)}, destination: {id: to, name: name(to)},
		departure: depIso, arrival: arrIso, line: {product: 'regionalExpress', name: 'RE ' + (hash(from + to) % 40)}}]});
	const mins = (a, b) => {
		const A = stationById(a), B = stationById(b);
		if (!A || !B) return 45;
		return Math.round(Math.hypot(A.lat - B.lat, (A.lon - B.lon) * 0.65) * 111 / 65 * 60) + 10;
	};
	return {db: {
		...dbReal,
		dbRequestCount: () => 0,
		locate: async (n) => {
			let s = findStationByName(n);
			// Flughafenhalte (Weeze Airport, Köln/Bonn Flughafen …): in der Demo der nächste Fernbahnhof
			const a = !s && Object.values(AIRPORTS).find(x => x.stop === n);
			if (a) s = STATIONS.filter(x => (x.w || 0) >= 100).map(x => ({x, d: Math.hypot(x.lat - a.lat, (x.lon - a.lon) * 0.65)})).sort((u, v) => u.d - v.d)[0]?.x;
			if (!s) throw new Error('Demo kennt nur Fernbahnhöfe: ' + n);
			return {id: s.id, name: s.name};
		},
		journeys: async (f, t, when) => fern(f, t, when),
		bestPrices: async (f, t, when) => fern(f, t, when),
		dticketArriveBy: async (f, t, latest) => { const m = mins(f, t); return regional(f, t, new Date(latest - (m + 6) * 6e4).toISOString(), new Date(latest - 6 * 6e4).toISOString()); },
		dticketDepartAfter: async (f, t, e) => { const m = mins(f, t); return regional(f, t, new Date(+e + 7 * 6e4).toISOString(), new Date(+e + (m + 7) * 6e4).toISOString()); },
		dticketDay: async (f, t, when) => { const d = day(when.toISOString()); return [regional(f, t, at(d, '05:31'), at(d, '17:52'))]; },
	}};
}
