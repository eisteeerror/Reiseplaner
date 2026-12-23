// Flexible Suche: "5 Tage irgendwo am Meer im März, max. 400 €".
// Probiert mehrere Ziele und Zeiträume und findet die günstigste Kombination aus Anreise und Unterkunft.
// Die eigentliche Reisesuche (plan) und die Unterkunftssuche werden übergeben, damit der Kern unverändert bleibt.
import {combineTrip} from './combine.js';
import {searchStays} from './stays.js';
import {searchesLeft} from './serpapi.js';

const addDays = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Zeiträume mit `nights` Nächten zwischen from und to, Anreise alle `step` Tage (optional nur bestimmte Wochentage, 0=So). */
export function dateWindows({from, to, nights, step = 1, weekdays = null, max = 60}) {
	const out = [];
	for (let d = from; addDays(d, nights) <= to && out.length < max; d = addDays(d, step)) {
		if (weekdays && !weekdays.includes(new Date(`${d}T12:00:00Z`).getUTCDay())) continue;
		out.push({checkIn: d, checkOut: addDays(d, nights)});
	}
	return out;
}

/** Zeiträume gleichmäßig ausdünnen, damit das SerpApi-Kontingent reicht. */
export function spread(list, n) {
	if (list.length <= n) return list;
	if (n <= 1) return [list[0]];
	return Array.from({length: n}, (_, i) => list[Math.round(i * (list.length - 1) / (n - 1))]);
}

/**
 * q: {origin, destinations:[string], windows:[{checkIn,checkOut}], adults, kinds, budget, minRating, maxPricePerNight,
 *     withReturn:true, mode, valueOfTime, maxStaySearches:6, maxTravelSearches:20}
 * deps: {plan: async ({origin, destination, day}) => ({options, destination:{name,lat,lon}, errors}), searchStays?}
 * Kostet höchstens maxStaySearches neue SerpApi-Suchen (Treffer aus dem Zwischenspeicher sind gratis).
 * Ablauf: erst Unterkünfte (günstigste zuerst), dann nur für die vielversprechendsten Ziel/Zeitraum-Paare die Anreise.
 */
export async function planHoliday(q, deps) {
	const {plan, searchStays: stays = searchStays, onProgress} = deps;
	const maxStay = Math.min(q.maxStaySearches ?? 6, searchesLeft());
	const maxTravel = q.maxTravelSearches ?? 20;
	const kindsCost = (q.kinds || ['hotel', 'hostel', 'apartment']).includes('apartment') ? 2 : 1;
	const combos = [];
	for (const w of q.windows) for (const dest of q.destinations) combos.push({dest, ...w});
	const errors = [];
	let staySearches = 0;
	const candidates = [];
	// 1) Unterkünfte: erst alles aus dem Zwischenspeicher, dann neue Suchen bis zum Limit
	for (const c of combos) {
		const sq = {place: c.dest, checkIn: c.checkIn, checkOut: c.checkOut, adults: q.adults || 1, kinds: q.kinds, minRating: q.minRating, maxPricePerNight: q.maxPricePerNight, sort: 'price'};
		let r = await stays(sq, {cacheOnly: true});
		if (!r.stays.length && staySearches + kindsCost <= maxStay) {
			onProgress?.(`Unterkünfte ${c.dest} ${c.checkIn}`);
			r = await stays(sq);
			staySearches += r.searches;
		}
		errors.push(...r.errors);
		if (r.stays.length) candidates.push({...c, stays: r.stays, cheapest: r.stays[0].priceTotal});
	}
	const skipped = combos.length - candidates.length;
	// 2) Anreise nur für die günstigsten Paare (jede Planung = zwei Fahrplansuchen mit Rückreise)
	candidates.sort((a, b) => a.cheapest - b.cheapest);
	const per = q.withReturn === false ? 1 : 2;
	const packages = [];
	let travelSearches = 0;
	for (const c of candidates) {
		if (travelSearches + per > maxTravel) break;
		if (q.budget != null && c.cheapest > q.budget) continue;
		onProgress?.(`Anreise ${q.origin} → ${c.dest} am ${c.checkIn}`);
		try {
			const there = await plan({origin: q.origin, destination: c.dest, day: c.checkIn});
			const home = q.withReturn === false ? null : await plan({origin: c.dest, destination: q.origin, day: c.checkOut});
			travelSearches += per;
			errors.push(...(there.errors || []), ...(home?.errors || []));
			packages.push(...combineTrip({outbound: there.options, back: home ? home.options : null, stays: c.stays,
				arrival: there.destination, departure: home?.origin || there.destination,
				checkIn: c.checkIn, checkOut: c.checkOut, adults: q.adults || 1},
			{mode: q.mode || 'cheapest', valueOfTime: q.valueOfTime, maxTotal: q.budget, top: 5, local: q.local})
				.map(x => ({...x, destination: c.dest})));
		} catch (e) { errors.push(`Anreise ${c.dest}: ${e.message}`); travelSearches += per; }
	}
	const known = packages.filter(x => x.total != null).sort((a, b) => a.score - b.score);
	const unknown = packages.filter(x => x.total == null);
	return {packages: [...known, ...unknown], staySearches, travelSearches, skippedForQuota: skipped, errors: [...new Set(errors)]};
}
