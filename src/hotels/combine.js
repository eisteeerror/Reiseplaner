// Anreise + Unterkunft (+ Rückreise + Weg Bahnhof/Flughafen <-> Unterkunft) = Gesamtpreis.
import {haversineKm} from '../util.js';

const round = (x) => x == null ? null : Math.round(x * 100) / 100;

/**
 * Weg zwischen Ankunftsort (Bahnhof/Flughafen/Zielort) und Unterkunft schätzen.
 * Bis walkKm zu Fuß, sonst ÖPNV: mit Deutschlandticket in Deutschland 0 €, sonst localFare pro Fahrt.
 */
export function localTransfer(point, stay, {walkKm = 1.2, deutschlandticket = true, inGermany = true, localFare = 3.5, taxiAboveKm = null, taxiPerKm = 2.5} = {}) {
	if (!point || point.lat == null || stay?.lat == null) return {mode: 'unknown', km: null, minutes: null, price: 0, estimate: true, note: 'Lage unbekannt'};
	const km = Math.round(haversineKm(point, stay) * 1.3 * 10) / 10; // Luftlinie * 1,3 ≈ Wegstrecke
	if (km <= walkKm) return {mode: 'walk', km, minutes: Math.round(km * 13), price: 0, estimate: true, note: `${km} km zu Fuß`};
	if (taxiAboveKm != null && km > taxiAboveKm) return {mode: 'taxi', km, minutes: Math.round(8 + km * 2), price: round(4 + km * taxiPerKm), estimate: true, note: `Taxi ca. ${km} km`};
	const free = deutschlandticket && inGermany;
	return {mode: 'transit', km, minutes: Math.round(10 + km * 3), price: free ? 0 : localFare, estimate: true,
		note: free ? `Nahverkehr ${km} km, mit D-Ticket 0 €` : `Nahverkehr ${km} km, ca. ${localFare} €`};
}

/** Bestes Angebot nach Modus wählen; Optionen ohne Preis nur, wenn es keine mit Preis gibt. */
function pickTravel(list, {mode, valueOfTime}) {
	if (!list?.length) return null;
	const known = list.filter(o => o.price != null);
	const pool = known.length ? known : list;
	const score = (o) => mode === 'fastest' ? o.durationMin : (o.price ?? 0) + (mode === 'cheapest' ? o.durationMin / 1e4 : valueOfTime * o.durationMin / 60);
	return [...pool].sort((a, b) => score(a) - score(b))[0];
}

/**
 * Kombiniert Hin-/Rückreise (Optionen wie aus plan().options) mit Unterkünften (aus searchStays().stays).
 * t: {outbound:[], back:[]|null, stays:[], arrival:{name,lat,lon}, departure:{...}|null (Standard = arrival),
 *     checkIn, checkOut, adults}
 * p: {mode:'cheapest'|'fastest'|'balanced', valueOfTime, maxTotal, top, travelPerPerson:true, local:{...localTransfer-Optionen}}
 * Ergebnis: Pakete, sortiert. total=null heißt: ein Teilpreis fehlt ("Preis prüfen").
 */
export function combineTrip(t, p = {}) {
	const {mode = 'cheapest', valueOfTime = 12, maxTotal = null, top = 20, travelPerPerson = true, local = {}} = p;
	const adults = t.adults || 1;
	const out = pickTravel(t.outbound, {mode, valueOfTime});
	const back = t.back ? pickTravel(t.back, {mode, valueOfTime}) : null;
	const arrival = t.arrival, departure = t.departure || t.arrival;
	const packages = [];
	for (const stay of t.stays || []) {
		const toStay = localTransfer(arrival, stay, local);
		const fromStay = t.back ? localTransfer(departure, stay, local) : null;
		const factor = travelPerPerson ? adults : 1;
		const travelOut = out?.price == null ? null : out.price * factor;
		const travelBack = !t.back ? 0 : back?.price == null ? null : back.price * factor;
		const localSum = ((toStay.price || 0) + (fromStay?.price || 0)) * adults;
		const parts = {outbound: round(travelOut), back: t.back ? round(travelBack) : null, stay: stay.priceTotal, local: round(localSum)};
		const missing = !out || travelOut == null || travelBack == null || stay.priceTotal == null;
		const total = missing ? null : round(travelOut + travelBack + stay.priceTotal + localSum);
		const travelMin = (out?.durationMin || 0) + (back?.durationMin || 0) + (toStay.minutes || 0) + (fromStay?.minutes || 0);
		const notes = [];
		if (!out) notes.push('Keine Anreise gefunden');
		else if (out.price == null) notes.push('Preis der Anreise prüfen');
		if (t.back && !back) notes.push('Keine Rückreise gefunden');
		else if (back && back.price == null) notes.push('Preis der Rückreise prüfen');
		if (out?.arr && t.checkIn && dayOf(out.arr) > t.checkIn) notes.push('Anreise kommt erst nach dem Anreisetag an');
		if (back?.dep && t.checkOut && dayOf(back.dep) < t.checkOut) notes.push('Rückreise fährt vor dem Abreisetag');
		packages.push({
			id: `${stay.id}|${out?.dep || ''}|${back?.dep || ''}`,
			total, perPerson: total == null ? null : round(total / adults), parts,
			score: total == null ? Infinity : mode === 'fastest' ? travelMin : total + (mode === 'balanced' ? valueOfTime * travelMin / 60 : 0),
			travelMin, nights: stay.nights, checkIn: t.checkIn, checkOut: t.checkOut, adults,
			outbound: out, back, stay, toStay, fromStay, notes,
		});
	}
	return packages
		.filter(x => maxTotal == null || x.total == null || x.total <= maxTotal)
		.sort((a, b) => a.score - b.score || (b.stay.rating ?? 0) - (a.stay.rating ?? 0))
		.slice(0, top);
}

const dayOf = (iso) => new Date(iso).toLocaleDateString('sv-SE', {timeZone: 'Europe/Berlin'});
