// Kern: sammelt Optionen aus allen Quellen und baut kombinierte Reisen
// (D-Ticket-Zubringer -> Fernverkehr/Bus/Flug -> D-Ticket-Abbringer).
import * as dbReal from './providers/db.js';
import * as flixReal from './providers/flixbus.js';
import * as flightsReal from './providers/flights.js';
import * as transitousReal from './providers/transitous.js';
import * as kiwiReal from './providers/kiwi.js';
import * as tpReal from './providers/travelpayouts.js';
import * as fhReal from './providers/ferryhopper.js';
import {seenPrice, streckenGedaechtnis, gedaechtnisStrecken} from './prices.js';
import {bahnLink, flixLink, flightLink, flightLinkRueck, skyscannerLink} from './links.js';

// Austauschbar für Tests (siehe test/planner.test.js)
let db = dbReal, flix = flixReal, flights = flightsReal, T = transitousReal, kiwi = kiwiReal, tp = tpReal, fh = fhReal;
export function setProviders(p = {}) {
	db = p.db || dbReal; flix = p.flix || flixReal; flights = p.flights || flightsReal; T = p.transitous || transitousReal; kiwi = p.kiwi || kiwiReal; tp = p.travelpayouts || tpReal; fh = p.ferryhopper || fhReal;
}
import {findStationByName, nearbyHubs, stationById, nearestStation, STATIONS} from './stations.js';
import {findAirportCity, airportsNear, airportByIata, AIRPORT_LIST, anzeigeName as anzeigeNameFlughafen} from './airports.js';
import {landVon, stadtVon, deutscherStadtname, landName} from './places.js';
import {inDeutschlandKoord} from './deutschland.js';
import {mitreisendeKosten} from './mitreisende.js';
import {umstiegsRisiken} from './verspaetung.js';
import {grenzbahnhoefeAufDemWeg, auslandSchaetzung, auslandLink, sncfRichtpreis, BAHNEN} from './grenze.js';
import {ferienLaden, amFerienbeginn} from './ferien.js';
import {berlinDate, addMinutes, minutesBetween, haversineKm, fmtTime, log, istAbgebrochen, pruefeAbbruch} from './util.js';
import {aeltester, UEBERSICHT_MS} from './frische.js';

import {defaults} from './settings.js';

export const DEFAULTS = defaults(); // alle Einstellungen: siehe settings.js

const MITTE_DE = {lat: 51.16, lon: 10.45};
const addDays = (day, n) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// Eingegebener deutscher Name statt des englischen bzw. Vorort-Namens der Flughafendaten (Lissabon statt Lisbon, Athen statt Spata-Artemida)
const nrm = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
function anzeigeName(eingabe, daten) {
	if (nrm(daten).startsWith(nrm(eingabe)) || /^[A-Z]{3}$/.test(eingabe.trim())) return daten;
	const de = deutscherStadtname(daten);
	if (de !== daten) return de;
	const e = eingabe.trim();
	return e[0].toUpperCase() + e.slice(1);
}
async function resolvePlace(name, p = {}) {
	const local = findStationByName(name);
	if (local) return {id: local.id, name: local.name, lat: local.lat, lon: local.lon};
	// Fernziele (Bangkok, Lima …) über die Flughafendaten: Transitous kennt dort keine Fahrpläne
	const fa = findAirportCity(name);
	if (fa && haversineKm(MITTE_DE, fa) > 1200) return {id: 'apt:' + fa.iatas[0], name: anzeigeName(name, fa.name), lat: fa.lat, lon: fa.lon, airport: true, iatas: fa.iatas, country: fa.country};
	if (p.scheduleSource !== 'db') {
		const g = await T.geocode(name);
		const st = nearestStation(g.lat, g.lon, 0.5);
		return {id: st?.id || g.id, name: g.name, lat: g.lat, lon: g.lon};
	}
	const loc = await db.locate(name);
	const st = stationById(loc.id);
	return {id: loc.id, name: loc.name, lat: loc.location?.latitude ?? st?.lat, lon: loc.location?.longitude ?? st?.lon};
}

const cityOf = (stationName) => stationName.replace(/\s*\(.*$/, '').replace(/\s+(Hbf|Hauptbahnhof).*$/i, '').replace(/-.*$/, '').trim();

/** preisStand: wann der Anbieter diesen Preis genannt hat. pruef: womit preispruefung.js genau diese Fahrt noch einmal abfragen kann. */
function option({kind, day, segments, price, notes = [], parts, links = [], priceSource, priceEstimate = null, preisStand = null, pruef = null}) {
	const real = segments.filter(s => s.mode !== 'walk');
	const first = real[0] || segments[0], last = real.at(-1) || segments.at(-1);
	const dep = first.dep, arr = last.arr;
	return {
		kind, day, price: price == null ? null : Math.round(price * 100) / 100, dep, arr, links, priceSource, priceEstimate,
		...(preisStand ? {preisStand} : {}), ...(pruef ? {pruef} : {}),
		durationMin: Math.round(minutesBetween(dep, arr)),
		transfers: Math.max(0, real.length - 1) + real.reduce((n, s) => n + (s.innerTransfers || 0), 0),
		segments, notes, parts,
	};
}

/** Haltestellen der Fernzüge auf der direkten Route -> weitere Kandidaten für Ein-/Ausstieg (z. B. Augsburg). */
async function routeStops(O, D, start, prefs) {
	try {
		const js = await db.journeys(O.id, D.id, start, prefs, 1, true);
		const ids = new Set();
		for (const j of js) for (const l of j.legs) {
			if (db.isRegionalLeg(l)) continue;
			for (const s of l.stopovers || []) if (s.stop?.id) ids.add(s.stop.id);
		}
		return [...ids].map(stationById).filter(s => s && s.ice);
	} catch (e) { log('routeStops', e.message); return []; }
}

function pickHubs(center, extra, radiusKm, max) {
	const near = nearbyHubs(center, {radiusKm, max});
	const onRoute = extra.filter(s => { const km = haversineKm(center, s); return km <= radiusKm && km >= 12; });
	const seen = new Set([center.id]);
	const out = [];
	for (const s of [...onRoute, ...near]) if (!seen.has(s.id)) { seen.add(s.id); out.push(s); }
	return out.slice(0, max + 2);
}

async function planRail(O, D, day, p, out) {
	const start = berlinDate(day, p.earliest);
	const stops = await routeStops(O, D, start, p);
	const extraO = await Promise.all((p.extraOriginHubs || []).map(resolvePlace));
	const extraD = await Promise.all((p.extraDestHubs || []).map(resolvePlace));
	const uniq = (arr) => arr.filter((h, i) => arr.findIndex(x => x.id === h.id) === i);
	const origHubs = uniq([O, ...extraO, ...pickHubs(O, stops, p.originRadiusKm, p.maxOriginHubs)]);
	const destHubs = uniq([D, ...extraD, ...pickHubs(D, stops, p.destRadiusKm, p.maxDestHubs)]);
	p.onProgress?.(`${day}: Einstieg ${origHubs.map(h => h.name).join(', ')} · Ausstieg ${destHubs.map(h => h.name).join(', ')}`);
	log('Einstiegs-Kandidaten', origHubs.map(h => h.name));
	log('Ausstiegs-Kandidaten', destHubs.map(h => h.name));

	// 1) Normales Ticket O -> D (Basis für den Vergleich)
	let baseline = [];
	try { baseline = (await db.bestPrices(O.id, D.id, start, p)).filter(j => j.price?.amount); } catch (e) { log('baseline', e.message); out.errors?.push(`Bahn: ${e.message}`); }
	for (const j of baseline) {
		out.push(option({kind: 'bahn', day, price: j.price.amount, segments: db.toSegments(j, {ticket: 'DB-Ticket'}),
			notes: j.price.partialFare ? ['Teilpreis – evtl. nicht vollständig'] : []}));
	}
	const baseMin = Math.min(...baseline.map(j => j.price.amount), Infinity);

	// 2) Split: D-Ticket bis B, Fernverkehrsticket B -> A, D-Ticket ab A
	for (const B of origHubs) for (const A of destHubs) {
		if (B.id === O.id && A.id === D.id) continue;
		if (B.id === A.id) continue;
		let fern;
		p.onProgress?.(`Prüfe Ticket ${B.name} → ${A.name}`);
		try { fern = await db.bestPrices(B.id, A.id, start, p); } catch (e) { log('fern', B.name, A.name, e.message); continue; }
		fern = fern.filter(j => j.price?.amount && j.price.amount < baseMin // teurer als direkt? -> uninteressant
			&& (p.maxPrice == null || j.price.amount <= p.maxPrice))
			.sort((a, b) => a.price.amount - b.price.amount).slice(0, p.perPair);
		for (const f of fern) {
			const segs = [];
			const fDep = new Date(db.departureOf(f)), fArr = new Date(db.arrivalOf(f));
			if (B.id !== O.id) {
				const acc = await db.dticketArriveBy(O.id, B.id, addMinutes(fDep, -p.transferBufferMin));
				if (!acc || new Date(db.departureOf(acc)) < start) continue;
				segs.push(...db.toSegments(acc, {ticket: 'D-Ticket'}));
			}
			segs.push(...db.toSegments(f, {ticket: `DB-Ticket ${B.name} → ${A.name}`}));
			if (A.id !== D.id) {
				const egr = await db.dticketDepartAfter(A.id, D.id, addMinutes(fArr, p.transferBufferMin));
				if (!egr) continue;
				segs.push(...db.toSegments(egr, {ticket: 'D-Ticket'}));
			}
			out.push(option({kind: 'bahn-split', day, price: f.price.amount, segments: segs,
				parts: {buyFrom: B.name, buyTo: A.name},
				notes: [`Ticket nur ${B.name} → ${A.name} kaufen`, 'Separate Tickets: bei Verspätung des Zubringers keine Anschlussgarantie']}));
		}
	}

	// 3) Komplett mit D-Ticket
	if (p.includeFullDticket && p.deutschlandticket) {
		try {
			const js = await db.dticketDay(O.id, D.id, start, 2);
			for (const j of js) out.push(option({kind: 'dticket', day, price: 0, segments: db.toSegments(j, {ticket: 'D-Ticket'}), notes: ['Nur Nahverkehr – 0 € mit Deutschlandticket']}));
		} catch (e) { log('dticketDay', e.message); }
	}
	return {origHubs, destHubs};
}

// ---------------------------------------------------------------------------
// Bahn mit Transitous-Fahrplänen (Standard). DB-Preise werden nur sparsam ergänzt.
// ---------------------------------------------------------------------------
const FERN = new Set(['nationalExpress', 'national']);
const isFern = (l) => !l.walking && FERN.has(l.line?.product);
const near = (a, b, km) => haversineKm(a, {lat: b.location?.latitude ?? b.lat, lon: b.location?.longitude ?? b.lon}) <= km;
/** Ende des Zubringers bzw. Anfang des Abbringers nach dem Bahnhof benennen, wenn der Halt direkt dort liegt. */
function bahnhofsName(j, wo, st) {
	const legs = j.legs.map(l => ({...l}));
	const i = wo === 'ende' ? legs.length - 1 : 0, feld = wo === 'ende' ? 'destination' : 'origin';
	const halt = legs[i]?.[feld];
	if (halt && near(st, halt, 0.6)) legs[i][feld] = {...halt, name: st.name};
	return {...j, legs};
}
const asPlace = (st) => ({name: st.name, lat: st.location?.latitude ?? st.lat, lon: st.location?.longitude ?? st.lon});

/** Zubringer per D-Ticket (Transitous oder DB, je nach Einstellung). */
async function dtAccess(p, O, target, latest, start) {
	if (p.scheduleSource === 'db') return db.dticketArriveBy(O.id, target.id, latest);
	return T.dticketArriveBy(asPlace(O), asPlace(target), latest, start);
}
async function dtEgress(p, target, D, earliest, start) {
	if (p.scheduleSource === 'db') return db.dticketDepartAfter(target.id, D.id, earliest);
	return T.dticketDepartAfter(asPlace(target), asPlace(D), earliest, start);
}

/** Euro je Straßen-km aus deinen gesehenen bahn.de-Preisen (Median über Strecken), sobald es genug davon gibt; sonst null. */
let eichung = {t: 0, f: null};
function preisFaktor() {
	if (Date.now() - eichung.t < 60e3) return eichung.f;
	const f = [];
	for (const s of gedaechtnisStrecken()) {
		const a = stationById(s.fromEva), b = stationById(s.toEva);
		const km = a && b ? haversineKm(a, b) * 1.2 : 0;
		if (km > 80) f.push(s.ab / km);
	}
	f.sort((x, y) => x - y);
	eichung = {t: Date.now(), f: f.length >= 3 ? f[Math.floor((f.length - 1) / 2)] : null};
	return eichung.f;
}
/** Grobe Schätzung, wenn kein Preis bekannt ist (Luftlinie × übliche Sätze, Stand 2026). Mit gesehenen bahn.de-Preisen geeicht. */
/**
 * Wann und mit welcher Karte gefahren wird, ändert den Sparpreis stark (vzbv-Preismonitoring 2026, Mediane, 3 Wochen Vorlauf = 1):
 * Vorlauf unter 7 Tagen 1,56, 12 Wochen 0,56; Mo 0,94, Di/Mi 0,78, Do 1,06, Fr/So 1,33, Sa 1; erster Feriensamstag 1,21.
 */
const WOCHENTAG = [1.33, 0.94, 0.78, 0.78, 1.06, 1.33, 1]; // So, Mo … Sa
export function vorlaufFaktor(tage) {
	if (tage < 7) return 1.56;
	if (tage <= 21) return 1.56 + (tage - 7) / 14 * (1 - 1.56);
	if (tage <= 84) return 1 + (tage - 21) / 63 * (0.56 - 1);
	return 0.56;
}
export function zeitFaktor(day, {geeicht = false, heute = new Date()} = {}) {
	if (!day) return {f: 1, gruende: []};
	const d = new Date(day + 'T12:00:00Z');
	const tage = Math.round((d - new Date(heute.toISOString().slice(0, 10) + 'T12:00:00Z')) / 864e5);
	const gruende = [];
	let f = WOCHENTAG[d.getUTCDay()];
	if (f < 0.9) gruende.push('Dienstag/Mittwoch meist günstiger'); else if (f > 1.2) gruende.push('Freitag/Sonntag meist teurer');
	// Geeichte Schätzung kommt aus echten bahn.de-Preisen mit eigenem Vorlauf: den nicht doppelt rechnen
	if (!geeicht) { const v = vorlaufFaktor(tage); f *= v; if (v > 1.2) gruende.push('kurzfristig'); else if (v < 0.8) gruende.push('früh gebucht'); }
	if (amFerienbeginn(day)) { f *= 1.21; gruende.push('Ferienbeginn'); }
	return {f, gruende};
}
const BC = {bc25: {spar: 0.75, flex: 0.75}, bc50: {spar: 0.75, flex: 0.5}, bc100: {spar: 0, flex: 0}};
function estimate(km, {day = null, bahncard = null} = {}) {
	const road = km * 1.2;
	const r = (x) => Math.round(x / 5) * 5;
	const geeicht = preisFaktor();
	const {f: zf, gruende} = zeitFaktor(day, {geeicht: !!geeicht});
	const bc = BC[bahncard] || {spar: 1, flex: 1};
	const [lo, hi] = geeicht ? [road * geeicht * 0.85, road * geeicht * 1.5] : [road * 0.07, road * 0.16];
	const unten = bc.spar ? 12.99 : 0;
	if (!bc.spar && !bc.flex) return {lo: 0, hi: 0, flex: 0, bahncard, gruende: undefined}; // BahnCard 100: Fernverkehr inklusive
	// Ein Sparpreis ist nie teurer als der Flexpreis: die Spanne endet dort (z. B. Dortmund–Köln kurz vor Weihnachten)
	const flex = r(Math.max(25, road * 0.3) * bc.flex);
	const hiS = Math.min(flex, r(Math.max(unten + 10, Math.max(29.99, hi) * zf * bc.spar)));
	return {lo: Math.min(hiS, r(Math.max(unten, Math.max(17.99, lo) * zf * bc.spar))), hi: hiS, flex,
		geeicht: !!geeicht || undefined, gruende: gruende.length ? gruende : undefined, bahncard: bahncard || undefined};
}
/** Nahverkehr (Flughafenbus, Metro, S-Bahn) unter etwa 60 km: wenige Euro statt Fernzug-Sparpreis. */
const stand = (iso) => new Date(iso).toLocaleString('de-DE', {timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short'});
/** Hinweise zu einem gesehenen oder eingetragenen bahn.de-Preis (Herkunft, Tarife, „ab“-Preis, andere BahnCard). */
function preisNotizen({preis, ab, andereBahncard}, p = {}) {
	const n = [];
	if (preis?.hand) n.push(`Preis von dir eingetragen am ${stand(preis.capturedAt)}`);
	else if (preis) n.push(`Preis von bahn.de, von dir abgerufen am ${stand(preis.capturedAt)}${preis.personen > 1 ? ` (Gesamtpreis für ${preis.personen} Reisende geteilt)` : ''}`);
	if (preis?.partial) n.push('bahn.de nennt das einen Teilpreis');
	const tarife = (preis?.tarife || []).filter(t => t.klasse === 2 && !t.zusatz);
	if (!preis?.hand && tarife.length > 1) n.push(`Tarife laut bahn.de: ${tarife.sort((a, b) => a.preis - b.preis).map(t => `${t.name} ${euroText(t.preis)}`).join(', ')}`);
	if (!preis && ab) n.push(`bahn.de nannte für dieses Zeitfenster „ab ${euroText(ab.price)}“. Das ist der billigste Zug im Fenster, dieser Zug kann mehr kosten.`);
	if (!preis && andereBahncard) n.push(`Auf bahn.de mit einer anderen BahnCard-Einstellung gesehen${p.bahncard ? '' : ' (hier: keine BahnCard)'}, deshalb nicht übernommen`);
	return n;
}
/** Ein „ab“-Preis des Zeitfensters ist die Untergrenze der Schätzung, nie der Preis des Zuges. */
function abSchaetzung(ab, e) {
	if (!ab || !e) return e;
	return {...e, lo: Math.round(ab.price), hi: Math.max(e.hi, Math.round(ab.price)), abFenster: true};
}
function nahEstimate(km) { return {lo: Math.max(2, Math.round(km * 0.12)), hi: Math.max(5, Math.round(2 + km * 0.25)), nah: true}; }
function estimateNote(km, ctx = {}) {
	const e = estimate(km, ctx);
	if (e.bahncard === 'bc100') return 'Mit BahnCard 100 ist die Fahrt im Fernverkehr bereits bezahlt (nur Sitzplatzreservierung extra)';
	return `${e.geeicht ? 'Schätzung nach deinen bisher gesehenen bahn.de-Preisen' : 'Grobe Schätzung'}${e.gruende ? ` (${e.gruende.join(', ')})` : ''}${e.bahncard ? ` mit ${e.bahncard.toUpperCase().replace('BC', 'BahnCard ')}` : ''}: ${e.lo >= e.flex ? `ca. ${e.flex} €. Auf dieser kurzen Strecke ist der Sparpreis kaum billiger als der Flexpreis` : `Sparpreis meist ca. ${e.lo}–${e.hi} €, Flexpreis ca. ${e.flex} €`}`;
}

/* ---------- Nachtzüge (Nightjet, European Sleeper, EuroNight ...) über Transitous ---------- */
const NACHT_NAME = /^(NJ|EN|ES|ICN|EC\s?N)\s?\d|nightjet|sleeper|euronight|^DRF\b|^\d+N$/i;
function istNachtLeg(l) {
	if (l.walking || !l.departure || !l.arrival) return false;
	const name = l.line?.name || '';
	const dauer = (new Date(l.arrival) - new Date(l.departure)) / 36e5;
	const h = Number(fmtTime(l.departure).slice(0, 2));
	const ueberNacht = berlinTag(l.arrival) > berlinTag(l.departure);
	if (NACHT_NAME.test(name)) return dauer >= 3 && ueberNacht;
	return l.line?.product !== 'nationalExpress' && dauer >= 5 && ueberNacht && (h >= 18 || h <= 1);
}
async function planNacht(O, D, day, p, out) {
	if (p.nightTrains === false || haversineKm(O, D) < 350) return;
	p.onProgress?.(`Nachtzüge ${O.name} → ${D.name}`, {phase: 'bahn'});
	const js = await T.railJourneys(asPlace(O), asPlace(D), berlinDate(day, '17:00'), 7 * 3600);
	const nacht = js.filter(j => j.legs.some(istNachtLeg))
		.sort((a, b) => new Date(a.legs.at(-1).arrival) - new Date(b.legs.at(-1).arrival)).slice(0, 3);
	const km = haversineKm(O, D);
	for (const j of nacht) {
		// Ein Nachtzug ist in den Fahrplandaten oft in mehrere Abschnitte geteilt (NJ 421 + NJ 40421): alle zusammen als ein Ticket
		const istNz = (l) => !l.walking && (istNachtLeg(l) || NACHT_NAME.test(l.line?.name || ''));
		const nzLegs = j.legs.filter(istNz);
		const nl = {...nzLegs[0], destination: nzLegs.at(-1).destination, arrival: nzLegs.at(-1).arrival, line: j.legs.find(istNachtLeg).line};
		const segs = j.legs.map(l => ({
			mode: l.walking ? 'walk' : (l.line?.product || 'train'), line: l.walking ? 'Fußweg' : (l.line?.name || '?'),
			from: l.origin?.name, to: l.destination?.name, dep: l.departure, arr: l.arrival, ...db.echtzeit?.(l),
			ticket: l.walking ? null : istNz(l) ? 'Nachtzug-Ticket' : p.deutschlandticket && ((db.isRegionalLeg(l) && T.dticketValid({legs: [l]})) || T.dticketFernzug?.(l)) ? 'D-Ticket' : 'DB-Ticket',
		}));
		// Getrennte Tickets (D-Ticket bzw. DB-Ticket und Nachtzug-Ticket): Umstieg mindestens transferBufferMin
		const echt = segs.filter(x => x.mode !== 'walk');
		if (echt.some((x, i) => i > 0 && x.ticket !== echt[i - 1].ticket && minutesBetween(echt[i - 1].arr, x.dep) < p.transferBufferMin)) continue;
		const r = (x) => Math.round(x / 5) * 5;
		const nkm = haversineKm({lat: nl.origin?.lat ?? nl.origin?.location?.latitude, lon: nl.origin?.lon ?? nl.origin?.location?.longitude}, {lat: nl.destination?.lat ?? nl.destination?.location?.latitude, lon: nl.destination?.lon ?? nl.destination?.location?.longitude}) || km;
		const sitz = r(Math.max(29.9, nkm * 0.06)), liege = r(Math.max(59.9, nkm * 0.11)), bett = r(Math.max(99, nkm * 0.2));
		const esl = /sleeper|^ES\s?\d|^DRF\b/i.test(nl.line?.name || '');
		out.push(option({kind: 'nacht', day, price: null, segments: segs, priceSource: 'unbekannt',
			priceEstimate: {lo: sitz, hi: liege},
			parts: {nachtzug: nl.line?.name, nachtVon: nl.origin?.name, nachtBis: nl.destination?.name},
			links: [esl ? {label: 'Nachtzug bei European Sleeper ansehen', url: 'https://www.europeansleeper.eu/'} : {label: 'Nachtzug bei ÖBB Nightjet ansehen', url: 'https://www.nightjet.com/'},
				{label: 'Verbindung auf bahn.de', url: bahnLink(O, D, segs.find(x => x.mode !== 'walk')?.dep, {bahncard: p.bahncard})}],
			notes: [`Nachtzug ${nl.line?.name || ''} von ${nl.origin?.name} nach ${nl.destination?.name}: du sparst eine Hotelnacht`,
				`Grobe Schätzung pro Person: Sitzplatz ca. ${sitz} €, Liegewagen ca. ${liege} €, Schlafwagen ab ca. ${bett} €. Frühzeitig buchen, Nachtzüge sind oft ausgebucht`,
				segs.some(x => x.ticket === 'DB-Ticket') ? 'Zubringer im Fernverkehr brauchen ein eigenes Ticket' : null].filter(Boolean)}));
	}
}

async function planRailT(O, D, day, p, out) {
	const start = berlinDate(day, p.earliest);
	const end = berlinDate(day, '22:00');
	const extraO = await Promise.all((p.extraOriginHubs || []).map(resolvePlace));
	const starts = [O, ...extraO, ...nearbyHubs(O, {radiusKm: p.originRadiusKm, max: p.maxOriginHubs})]
		.filter((h, i, a) => a.findIndex(x => x.id === h.id) === i);

	// 0) Komplett mit D-Ticket zuerst: eine Abfrage, und auf kurzen Strecken steht der Regionalzug nach Sekunden als Zwischenstand da
	if (p.includeFullDticket && p.deutschlandticket) {
		const js = await T.dticketJourneys(asPlace(O), asPlace(D), start);
		for (const j of js.filter(j => new Date(j.legs[0].departure) >= start)) {
			out.push(option({kind: 'dticket', day, price: 0, priceSource: 'D-Ticket', segments: db.toSegments(j, {ticket: 'D-Ticket'}), notes: ['Nur Nahverkehr – 0 € mit Deutschlandticket']}));
		}
		p._teil?.();
	}
	// Schritte 2–4 als Funktion: einmal früh nur für direkte Züge ab dem Startbahnhof (Zwischenstand), dann für alles
	const verarbeite = async (its, ziel, nurDirekt = false) => {
		// 2) Jeder Halt des Fernzugs im Umkreis ist ein möglicher Ein- bzw. Ausstieg
		const extraD = new Set((await Promise.all((p.extraDestHubs || []).map(resolvePlace))).map(s => s.id));
		const cands = new Map();
		for (const {j} of its) {
			// WESTbahn, FlixTrain & Co. haben eigene Tarife: weder D-Ticket noch DB-Ticket gilt dort
			if (T.dticketValid && !T.dticketValid(j)) continue;
			const fi = j.legs.findIndex(isFern);
			if (fi < 0) continue;
			const la = j.legs.length - 1 - [...j.legs].reverse().findIndex(isFern);
			const first = j.legs[fi], last = j.legs[la];
			const boards = first.stopovers.slice(0, -1).map((s, k) => ({stop: s.stop, dep: k === 0 ? first.departure : s.departure, k}))
				.filter(b => b.dep && near(O, b.stop, p.originRadiusKm));
			const alights = last.stopovers.slice(1).map((s, k, a) => ({stop: s.stop, arr: k === a.length - 1 ? last.arrival : s.arrival, last: k === a.length - 1}))
				.filter(a => a.arr && (near(D, a.stop, p.destRadiusKm) || extraD.has(nearestStation(a.stop.location.latitude, a.stop.location.longitude)?.id)));
			for (const b of boards) for (const a of alights) {
				if (nurDirekt && !(near(O, b.stop, 1.5) && near(D, a.stop, 1.5))) continue;
				const evaB = nearestStation(b.stop.location.latitude, b.stop.location.longitude);
				const evaA = nearestStation(a.stop.location.latitude, a.stop.location.longitude);
				if (!evaB || !evaA || evaB.id === evaA.id) continue;
				const key = `${first.line?.name}|${b.dep}|${evaB.id}|${evaA.id}`;
				if (!cands.has(key)) cands.set(key, {j, fi, la, b, a, B: evaB, A: evaA});
			}
		}
		(nurDirekt ? null : p.onProgress)?.(`${cands.size} mögliche Ein-/Ausstiegs-Kombinationen gefunden`, {phase: 'kombi', found: cands.size, journeys: its.length});

		// 3) Zubringer/Abbringer per D-Ticket anhängen (ein Tagesaufruf je Bahnhof, danach aus dem Zwischenspeicher)
		const built = [];
		let ci = 0;
		for (const c of cands.values()) {
			if (ci++ % 15 === 0) (nurDirekt ? null : p.onProgress)?.(`D-Ticket-Anschluss für ${c.B.name} → ${c.A.name}`, {phase: 'zubringer', done: ci - 1, total: cands.size, station: c.B.name});
			const segs = [];
			const pre = c.j.legs.slice(0, c.fi), post = c.j.legs.slice(c.la + 1);
			const preStartsAtO = pre.length === 0 || near(O, pre[0].origin, 1.5);
			// Ohne Deutschlandticket gibt es keine kostenlosen Zubringer: solche Kombinationen fallen weg
			if (!p.deutschlandticket && [...pre, ...post].some(l => !l.walking)) continue;
			// Zubringer aus derselben Verbindung nur, wenn der Umstieg zum Fernzug den Puffer für getrennte Tickets einhält (RE 11 → ICE mit 6 min reicht nicht)
			const preAnk = [...pre].reverse().find(l => !l.walking)?.arrival;
			const preOk = !preAnk || minutesBetween(preAnk, c.b.dep) >= p.transferBufferMin;
			if (c.b.k === 0 && preStartsAtO && preOk && pre.every(l => l.walking || !isFern(l)) && near(O, c.j.legs[0].origin, 1.5)) {
				segs.push(...db.toSegments({legs: pre}, {ticket: 'D-Ticket'}));
			} else if (!near(O, c.b.stop, 1.5)) {
				if (!p.deutschlandticket) continue;
				const acc = await dtAccess(p, O, c.B, addMinutes(c.b.dep, -p.transferBufferMin), start);
				if (!acc) continue;
				segs.push(...db.toSegments(bahnhofsName(acc, 'ende', c.B), {ticket: 'D-Ticket'}));
				// Knapper Umstieg zum Fernzug: die nächstfrühere Zubringer-Fahrt anbieten (verpasst man den Sparpreis-Zug, ist das Ticket weg)
				const ankunft = [...acc.legs].reverse().find(l => !l.walking)?.arrival;
				const puffer = ankunft ? minutesBetween(ankunft, c.b.dep) : null;
				if (acc.frueher && puffer != null && puffer < (p.sichererUmstiegMin ?? 20) && new Date(acc.frueher.dep) >= start) {
					c.sicherer = {dep: acc.frueher.dep, statt: segs.find(x => x.mode !== 'walk')?.dep, puffer: Math.round(minutesBetween(acc.frueher.arr, c.b.dep)), jetzt: Math.round(puffer)};
				}
			}
			// Fernabschnitt: vom gewählten Einstieg bis zum gewählten Ausstieg
			const fernLegs = c.j.legs.slice(c.fi, c.la + 1).map((l, i, arr) => ({
				...l,
				// Haltenamen aus den Nahverkehrsdaten heißen manchmal wie Bushaltestellen („Lippstadt, Bustreff Bahnhof“): den Bahnhofsnamen zeigen
				origin: i === 0 ? {...c.b.stop, name: c.B.name} : l.origin, departure: i === 0 ? c.b.dep : l.departure,
				destination: i === arr.length - 1 ? {...c.a.stop, name: c.A.name} : l.destination, arrival: i === arr.length - 1 ? c.a.arr : l.arrival,
			}));
			const ticket = `DB-Ticket ${c.B.name} → ${c.A.name}`;
			segs.push(...db.toSegments({legs: fernLegs}, {ticket}));
			const postAb = post.find(l => !l.walking)?.departure;
			const postOk = !postAb || minutesBetween(c.a.arr, postAb) >= p.transferBufferMin;
			if (c.a.last && postOk && post.length && post.every(l => l.walking || !isFern(l)) && near(D, post.at(-1).destination, 1.5)) {
				segs.push(...db.toSegments({legs: post}, {ticket: 'D-Ticket'}));
			} else if (!near(D, c.a.stop, 1.5)) {
				if (!p.deutschlandticket) continue;
				const egr = await dtEgress(p, c.A, D, addMinutes(c.a.arr, p.transferBufferMin), start);
				if (!egr) continue;
				segs.push(...db.toSegments(bahnhofsName(egr, 'anfang', c.A), {ticket: 'D-Ticket'}));
			}
			const real = segs.filter(s => s.mode !== 'walk');
			if (!real.length || new Date(real[0].dep) < start) continue;
			const dur = minutesBetween(real[0].dep, real.at(-1).arr);
			if (p.maxDurationMin != null && dur > p.maxDurationMin) continue;
			built.push({c, segs, dur, fernKm: haversineKm(c.B, c.A)});
		}

		// 4) Preise: nur, was du auf bahn.de gesehen oder eingetragen hast, sonst Schätzung
		built.sort((a, b) => a.dur - b.dur);

		for (const {c, segs, fernKm} of built) {
			const fernDep = segs.find(s => s.ticket?.startsWith('DB-Ticket'))?.dep;
			// Preise, die du selbst auf bahn.de gesehen (Browser-Helfer) oder eingetragen hast. Die DB selbst wird nicht abgefragt.
			const fernSegs = segs.filter(s => s.ticket?.startsWith('DB-Ticket'));
			const gesehen = seenPrice(c.B.id, c.A.id, fernDep, {bahncard: p.bahncard, arr: fernSegs.at(-1)?.arr, trains: fernSegs.map(s => s.line)});
			const seen = gesehen.preis;
			const price = seen ? seen.price : null;
			const gm = price == null ? streckenGedaechtnis(c.B.id, c.A.id) : null;
			if (price != null && p.maxPrice != null && price > p.maxPrice) continue;
			const direct = c.B.id === O.id && c.A.id === D.id;
			const hasDt = segs.some(s => s.ticket === 'D-Ticket' && s.mode !== 'walk');
			ziel.push(option({
				kind: direct && !hasDt ? 'bahn' : 'bahn-split', day, price, segments: segs,
				priceSource: seen ? (seen.hand ? 'hand' : 'bahn.de') : 'unbekannt', preisStand: seen?.capturedAt || null,
				parts: {buyFrom: c.B.name, buyTo: c.A.name, fromEva: c.B.id, toEva: c.A.id, fernDep},
				priceEstimate: price == null ? abSchaetzung(gesehen.ab, gm ? {lo: Math.round(gm.ab), hi: Math.round(Math.max(gm.typisch, gm.ab)), gedaechtnis: true} : estimate(fernKm, {day, bahncard: p.bahncard})) : null,
				links: [{label: `Preis ${c.B.name} → ${c.A.name} auf bahn.de`, url: bahnLink(c.B, c.A, fernDep, {bahncard: p.bahncard})}],
				notes: [hasDt ? 'Getrennte Tickets: bei Verspätung des Zubringers keine Anschlussgarantie' : null,
					...preisNotizen(gesehen, p),
					price == null ? 'Preis nicht abgefragt: bahn.de erlaubt das nicht automatisch. Sieh dort nach und trag ihn hier ein.' : null,
					price == null && gm ? `Auf dieser Strecke hast du bei bahn.de schon ${gm.n} ${gm.n === 1 ? 'Preis' : 'Preise'} gesehen: ab ${euroText(gm.ab)}, meist ${euroText(gm.typisch)} (andere Abfahrten)` : null,
					price == null && !gm ? estimateNote(fernKm, {day, bahncard: p.bahncard}) : null,
					c.sicherer ? `Sicherer: um ${fmtTime(c.sicherer.dep)} statt ${fmtTime(c.sicherer.statt)} losfahren, dann ${c.sicherer.puffer} statt ${c.sicherer.jetzt} min Umstieg zum Fernzug` : null].filter(Boolean),
			}));
			if (c.sicherer) ziel.at(-1).sicherer = c.sicherer;
		}
	};
	// 1) Fernverkehrs-Verbindungen vom Start und von Bahnhöfen in der Nähe (je 4-h-Fenster ein Aufruf)
	const its = [];
	const windows = Math.max(1, Math.ceil((end - start) / (240 * 60000)));
	let step = 0;
	p.onProgress?.(`Fernzüge ab ${starts.map(s => s.name).join(', ')}`, {phase: 'bahn', done: 0, total: starts.length * windows, stations: starts.map(s => s.name)});
	// Alle Zeitfenster eines Bahnhofs zugleich anstoßen: Transitous bekommt trotzdem höchstens eine neue Anfrage pro Sekunde
	// (gemeinsamer Takt), aber eine langsame Antwort hält die nächste nicht auf. Reihenfolge der Treffer bleibt gleich.
	const fenster = [];
	for (let w = start; w < end; w = addMinutes(w, 240)) fenster.push(w);
	const jeStart = starts.map(B => Promise.all(fenster.map(async (w) => {
		const js = await T.railJourneys(asPlace(B), asPlace(D), w, 4 * 3600);
		p.onProgress?.(`Fahrplan ${B.name} → ${D.name} ab ${fmtTime(w)}`, {phase: 'bahn', done: step++, total: starts.length * windows, station: B.name});
		return js;
	})));
	jeStart.forEach(x => x.catch(() => {})); // Fehler kommen beim await unten an
	for (const [i, B] of starts.entries()) {
		const listen = await jeStart[i];
		for (const js of listen) for (const j of js) its.push({j, startHub: B});
		// Nach dem Startbahnhof: direkte Fernzüge schon als Zwischenstand zeigen (ohne weitere Abfragen)
		if (B === starts[0] && p._teil && starts.length > 1) { const v = []; await verarbeite(its, v, true); p._vorschau = v; p._teil(); }
	}

	await verarbeite(its, out);
	p._vorschau = null;

	// 4b) Fernzüge, in denen das D-Ticket gilt (ICE 1030/1031 Rostock–Hamburg, IC Rostock–Stralsund, IC Dresden–Chemnitz): ganze Fahrt 0 €
	if (p.deutschlandticket && T.dticketFernzug) {
		const gesehen = new Set();
		for (const {j} of its) {
			const fern = j.legs.filter(isFern);
			if (!fern.length || !fern.every(T.dticketFernzug)) continue;
			if (!j.legs.every(l => l.walking || isFern(l) || T.dticketValid({legs: [l]}))) continue;
			if (new Date(j.legs[0].departure) < start || new Date(j.legs[0].departure) >= berlinDate(addDays(day, 1), '00:00')) continue;
			const k = fern.map(l => `${l.line?.name}|${l.departure}`).join('+');
			if (gesehen.has(k)) continue;
			gesehen.add(k);
			out.push(option({kind: 'dticket', day, price: 0, priceSource: 'D-Ticket', segments: db.toSegments(j, {ticket: 'D-Ticket'}),
				notes: ['0 € mit Deutschlandticket: Das D-Ticket gilt seit 13.12.2026 auch in diesem Fernzug.']}));
		}
	}
	const destHubs = [D, ...nearbyHubs(D, {radiusKm: p.destRadiusKm, max: p.maxDestHubs})];
	return {origHubs: starts, destHubs};
}

// Ausgeschriebener Flughafenort für die Anzeige („Eindhoven“ statt „EIN“)
const flughafenOrt = (iata) => { const a = airportByIata(iata); return a ? anzeigeNameFlughafen(a) : iata; };
const ankunftVon = (j) => [...j.legs].reverse().find(l => !l.walking)?.arrival || j.legs.at(-1).arrival;
/** Ausland ab Grenzbahnhof: mit dem D-Ticket bis zur Grenze, dort ein Ticket der ausländischen Bahn (Preis nur geschätzt, Link zur Bahn). */
async function planGrenze(O, D, day, p, out, dayIndex = 0) {
	if (!p.deutschlandticket) return;
	if (inDeutschlandKoord(D.lat, D.lon) !== false || inDeutschlandKoord(O.lat, O.lon) === false) return;
	const kandidaten = grenzbahnhoefeAufDemWeg(O, D, {max: p.grenzbahnhofMax ?? 2});
	if (!kandidaten.length) {
		if (dayIndex === 0) out.errors.push(`Ausland ab Grenzbahnhof: Für ${D.name} liegt kein Grenzbahnhof mit eigenem Bahnticket auf dem Weg. Gezeigt werden nur durchgehende Tickets.`);
		return;
	}
	const start = berlinDate(day, p.earliest), ende = berlinDate(addDays(day, 1), '00:00');
	const puffer = p.transferBufferMin ?? 10;
	let gefunden = 0;
	for (const g of kandidaten) {
		pruefeAbbruch();
		p.onProgress?.(`Ausland: D-Ticket bis ${g.name}`, {phase: 'grenze', station: g.name});
		const bahn = BAHNEN[g.bahn];
		const G = {name: g.name, lat: g.lat, lon: g.lon};
		const hin = (await T.dticketJourneys(asPlace(O), G, start))
			.filter(j => new Date(j.legs[0].departure) >= start && new Date(j.legs[0].departure) < ende)
			.sort((a, b) => new Date(ankunftVon(a)) - new Date(ankunftVon(b)));
		// Gleiche Ankunft nur einmal; höchstens drei Fahrten über den Tag verteilt
		const ank = [...new Map(hin.map(j => [ankunftVon(j), j])).values()];
		const wahl = ank.length <= 3 ? ank : [0, Math.floor(ank.length / 2), ank.length - 1].map(i => ank[i]);
		if (!wahl.length) continue;
		const ab = addMinutes(ankunftVon(wahl[0]), puffer);
		const fenster = Math.min(16 * 3600, Math.max(4 * 3600, (new Date(ankunftVon(wahl.at(-1))) - new Date(ab)) / 1000 + 4 * 3600));
		const weiter = (await T.railJourneys(G, asPlace(D), ab, fenster)).filter(j => j.legs.some(l => !l.walking));
		const schaetzung = auslandSchaetzung(g, g.kmAusland);
		for (const j of wahl) {
			const frueh = addMinutes(ankunftVon(j), puffer);
			const moegl = weiter.filter(x => new Date(x.legs.find(l => !l.walking).departure) >= frueh)
				.sort((a, b) => new Date(ankunftVon(a)) - new Date(ankunftVon(b)));
			if (!moegl.length) continue;
			// Lieber ohne Hochgeschwindigkeitszug (ICE, TGV, Railjet …): dafür gelten die günstigen Tickets der Nachbarbahn oft nicht.
			// Nur, wenn man damit höchstens eine Stunde später ankommt.
			const schnell = (x) => x.legs.some(l => l.line?.product === 'nationalExpress');
			const ohneHg = moegl.find(x => !schnell(x) && new Date(ankunftVon(x)) - new Date(ankunftVon(moegl[0])) <= 3600e3);
			const w = ohneHg || moegl[0];
			const segs = [...db.toSegments(j, {ticket: 'D-Ticket'}), ...db.toSegments(w, {ticket: `Auslandsticket ${bahn.name}`})];
			const real = segs.filter(s => s.mode !== 'walk');
			const dur = minutesBetween(real[0].dep, real.at(-1).arr);
			if (p.maxDurationMin != null && dur > p.maxDurationMin) continue;
			gefunden++;
			// Frankreich: Richtwert aus den offenen Preisdaten der SNCF (ODbL), wenn sie einen der Züge kennen
			const auslSegs = segs.filter(x => x.ticket?.startsWith('Auslandsticket') && x.mode !== 'walk');
			const rp = (g.bahn === 'SNCF' || auslSegs.some(x => /^(TGV|OUIGO|TER)\b/i.test(x.line || ''))) ? sncfRichtpreis(auslSegs, g.bahn) : null;
			out.push(option({kind: 'grenze', day, price: null, priceSource: 'unbekannt', segments: segs, priceEstimate: rp ? {lo: rp.lo, hi: rp.hi} : schaetzung,
				parts: {grenze: g.name, bahn: bahn.name, bahnLand: bahn.land, dticketBis: g.dticketBis},
				links: [(() => { const ausl = segs.filter(x => x.ticket?.startsWith('Auslandsticket') && x.mode !== 'walk'); const url = auslandLink(g.bahn, ausl[0]?.from, ausl.at(-1)?.to, ausl[0]?.dep);
					return {label: url !== bahn.url ? `${ausl[0]?.from || g.name} → ${ausl.at(-1)?.to || D.name} bei ${bahn.name} (Fahrplan und Ticket)` : `Ticket ${g.name} → ${D.name} bei ${bahn.name}`, url}; })()],
				notes: [g.dticketBis ? `Das D-Ticket gilt bis ${g.name}. Ab dort brauchst du ein Ticket der ${bahn.name}.`
					: `Mit dem D-Ticket bis ${g.name}, dem letzten deutschen Bahnhof. Ab dort brauchst du ein Ticket der ${bahn.name}. Verkauft sie es nicht ab ${g.name}, kaufe es ab dem ersten Bahnhof hinter der Grenze und für das kurze Stück dazwischen ein Nahverkehrsticket.`,
					rp ? `Richtwert ${rp.lo}–${rp.hi} € aus den offenen Preisdaten der SNCF (ODbL): vom günstigsten bis zum teuersten Normalpreis 2. Klasse, Stücke ohne Daten grob geschätzt. Den echten Preis bitte bei der SNCF prüfen.`
						: `Preis der ${bahn.name} nicht abgefragt: grobe Schätzung ${schaetzung.lo}–${schaetzung.hi} € nach Kilometern. Bitte auf der Seite der ${bahn.name} prüfen.`,
					bahn.tipp,
					w.legs.some(l => l.line?.product === 'nationalExpress') ? `Ab ${g.name} fährt ein Hochgeschwindigkeitszug (${w.legs.find(l => l.line?.product === 'nationalExpress').line.name}). Dafür ist das durchgehende Ticket oft nicht teurer, bitte vergleichen.` : null,
					'Getrennte Tickets: bei Verspätung keine Anschlussgarantie',
					'Vergleiche mit dem durchgehenden Ticket: im Ausland ist es nicht immer billiger.'].filter(Boolean)}));
		}
	}
	if (!gefunden && dayIndex === 0) out.errors.push(`Ausland ab Grenzbahnhof: Über ${kandidaten.map(g => g.name).join(' oder ')} wurde an diesem Tag keine passende Verbindung nach ${D.name} gefunden.`);
}

/** Flix-Haltestelle finden (für den D-Ticket-Zubringer); sonst Hbf der Stadt. */
async function flixStop(p, flixStopName, fallback) {
	try {
		if (p.scheduleSource === 'db') { const l = await db.locate(flixStopName); return {id: l.id, name: l.name}; }
		return await T.geocode(flixStopName);
	} catch { return fallback; }
}

// Abfahrt nach Ländern statt Umkreis (Einstellung abfahrtArt = 'laender')
const nachLaendern = (p) => p.abfahrtArt === 'laender' && Array.isArray(p.abfahrtLaender) && p.abfahrtLaender.length > 0;
const laenderSet = (p) => new Set(p.abfahrtLaender.map(c => String(c).toUpperCase()));

/** Fernbus-Städte rund um Start bzw. Ziel: die Stadt selbst, dann große Städte, die auf dem Weg liegen (z. B. Nürnberg, Ingolstadt vor München). */
function busStaedte(center, other, max, railHubs, p, seite) {
	const direkt = haversineKm(center, other);
	const aufDemWeg = (h) => haversineKm(center, h) + haversineKm(h, other) <= direkt * 1.15 + 10;
	// Länder-Modus am Start: je gewähltem Land die nächsten Fernbus-Städte (busStaedteProLand), egal ob „auf dem Weg“.
	if (seite === 'start' && nachLaendern(p)) {
		const laender = laenderSet(p);
		const eigen = landVon(center.id)[0] === 'XX' ? 'DE' : landVon(center.id)[0];
		const proLand = Math.max(1, p.busStaedteProLand ?? 2);
		const nahe = STATIONS.filter(h => h.ice && laender.has(landVon(h.id)[0])).map(h => ({...h, km: haversineKm(center, h)})).filter(h => h.km >= 12).sort((a, b) => a.km - b.km);
		// Eigenes Land: wie im Umkreis-Modus (Start plus Städte auf dem Weg); andere Länder: die nächsten Städte dort
		const out = laender.has(eigen) ? busStaedte(center, other, max, railHubs, {...p, abfahrtArt: 'umkreis'}, seite) : [];
		const staedte = new Set([cityOf(center.name), ...out.map(h => busStadt(h))]);
		for (const land of laender) {
			if (land === eigen) continue;
			// Die nächsten Städte des Landes (NL ab Dortmund: Venlo, Arnhem); die Gewichte der Bahnhofsdaten taugen im Ausland nicht zum Sortieren
			const kandidaten = [];
			for (const h of nahe) {
				if (kandidaten.length >= proLand) break;
				if (landVon(h.id)[0] !== land) continue;
				const c = busStadt(h);
				if (!c || staedte.has(c) || kandidaten.some(k => k.c === c)) continue;
				kandidaten.push({h, c});
			}
			for (const {h, c} of kandidaten.slice(0, proLand)) { staedte.add(c); out.push(h); }
		}
		return out;
	}
	const cands = [...railHubs.filter(h => h.id !== center.id), ...nearbyHubs(center, {radiusKm: p.busRadiusKm ?? 180, max: 15})].filter(h => h.lat == null || aufDemWeg(h))
		// Ziel: große Knoten zuerst (Nürnberg vor Ingolstadt), dort halten die meisten Fernbusse.
		// Start: nächste Städte zuerst (Bochum vor Köln), der Zubringer per D-Ticket bleibt kurz.
		.sort(seite === 'ziel' ? (a, b) => (b.w ?? stationById(b.id)?.w ?? 0) - (a.w ?? stationById(a.id)?.w ?? 0)
			: (a, b) => (a.lat == null ? 0 : haversineKm(center, a)) - (b.lat == null ? 0 : haversineKm(center, b)));
	const out = [center], staedte = new Set([cityOf(center.name)]);
	for (const h of cands) {
		if (out.length > max) break;
		const c = cityOf(h.name);
		if (!c || staedte.has(c)) continue;
		staedte.add(c); out.push(h);
	}
	return out;
}

// Flix-Stadtname: im Ausland ohne Bahnhofszusatz ("Amsterdam Centraal" -> "Amsterdam")
const busStadt = (h) => h.id && landVon(h.id)[0] !== 'DE' && landVon(h.id)[0] !== 'XX' ? stadtVon(h.name).replace(/-(Guillemins|Centraal|Central|Midi|Nord|Zuid|Noord|Ville)$/i, '') : cityOf(h.name);
async function planBus(O, D, day, p, out, origHubs, destHubs) {
	// Rückweg nach Hause: Länder-Auswahl am Ziel (Ankunft zu Hause) statt am Start
	// Nur „Bahn“: FlixTrain fährt zwischen großen Städten, also nur Start und Ziel samt Umkreis in Deutschland, ohne Länder-Modus (kein „Venlo“),
	// und still im Hintergrund (die Fortschrittsanzeige zeigt sonst „Fernbusse“, obwohl keine gewählt sind)
	// FlixTrain fährt (fast) nur in Deutschland: bei Zielen im Ausland gar nicht erst bei Flix fragen
	if (p.nurFlixTrain && (landCode(O) !== 'DE' || landCode(D) !== 'DE')) return;
	if (p.nurFlixTrain) p = {...p, abfahrtArt: 'umkreis', onProgress: null, maxBusOriginCities: Math.min(2, p.maxBusOriginCities ?? 3), maxBusDestCities: Math.min(2, p.maxBusDestCities ?? 4)};
	let oCities = busStaedte(O, D, p.maxBusOriginCities ?? 3, origHubs, p.laenderAmZiel ? {...p, abfahrtArt: 'umkreis'} : p, 'start');
	if (p.nurFlixTrain) oCities = oCities.filter(c => landVon(c.id)[0] === landVon(O.id)[0]);
	const dCities = busStaedte(D, O, p.maxBusDestCities ?? 4, destHubs, p, p.laenderAmZiel ? 'start' : 'ziel');
	log('Fernbus-Städte', oCities.map(c => c.name), dCities.map(c => c.name));
	const start = berlinDate(day, p.earliest);
	let bi = 0;
	for (const B of oCities) for (const A of dCities) {
		let trips, fc, tc;
		p.onProgress?.(`Flixbus ${busStadt(B)} → ${busStadt(A)}`, {phase: 'bus', done: bi++, total: oCities.length * dCities.length});
		try {
			[fc, tc] = await Promise.all([flix.findCity(busStadt(B)), flix.findCity(busStadt(A))]);
			if (!fc || !tc || fc.id === tc.id) continue;
			trips = await flix.searchTrips(fc, tc, day, Math.max(1, p.adults || 1));
		} catch (e) { log('flix', e.message); if (!p.nurFlixTrain) out.errors?.push(`Flixbus: ${e.message}`); return; } // FlixTrain nebenbei: ohne Fehlermeldung
		// Nur „Bahn“ gewählt: von Flix nur die FlixTrains (die sind Züge, keine Busse)
		for (const t of trips.filter(t => new Date(t.dep) >= start && (p.maxPrice == null || t.price <= p.maxPrice) && (!p.nurFlixTrain || t.zug)).sort((a, b) => a.price - b.price).slice(0, 3)) {
			const segs = [];
			let busExtra = null;
			const needAccess = B.id !== O.id || !/hbf|zob|hauptbahnhof/i.test(t.from);
			const needEgress = A.id !== D.id || !/hbf|zob|hauptbahnhof/i.test(t.to);
			if (needAccess) {
				if (!p.deutschlandticket) continue;
				const stop = await flixStop(p, t.from, B);
				if (landVon(B.id)[0] !== 'DE' && B.lat != null) {
					// Fernbus ab dem Ausland (Länder-Modus): Zug dorthin, in Deutschland mit D-Ticket, der Rest geschätzt
					// Der Geocoder findet Flix-Halte im Ausland nicht immer richtig ("Venlo Bhf."): nur Treffer nahe der Stadt nehmen
					const nah = stop?.lat != null && haversineKm(stop, B) <= 25;
					const an = await anreiseAusland(p, O, nah ? {name: stop.name, lat: stop.lat, lon: stop.lon} : {name: B.name, lat: B.lat, lon: B.lon}, new Date(addMinutes(t.dep, -p.busBufferMin)));
					if (!an) continue;
					segs.push(...an.segs);
					if (an.extra) busExtra = an.extra;
				} else {
					if (!p.deutschlandticket) continue;
					const acc = await dtAccess(p, O, stop, addMinutes(t.dep, -p.busBufferMin), start);
					if (!acc) continue;
					segs.push(...db.toSegments(acc, {ticket: 'D-Ticket'}));
				}
			}
			segs.push({mode: t.zug ? 'flixtrain' : 'bus', line: t.line, from: t.from, to: t.to, dep: t.dep, arr: t.arr, ticket: 'Flix-Ticket', innerTransfers: t.transfers});
			if (needEgress) {
				const stop = await flixStop(p, t.to, A);
				if (landVon(A.id)[0] !== 'DE' && A.lat != null) {
					// Heimweg mit Ankunft im Ausland (Länder-Modus): Zug nach Hause, in Deutschland mit D-Ticket, der Rest geschätzt
					const nah = stop?.lat != null && haversineKm(stop, A) <= 25;
					const ab = await zugVomFlughafen(p, nah ? {name: stop.name, lat: stop.lat, lon: stop.lon} : {name: A.name, lat: A.lat, lon: A.lon}, D, new Date(addMinutes(t.arr, p.busBufferMin)));
					if (!ab) continue;
					segs.push(...ab.segs);
					if (ab.extra) busExtra = busExtra ? {lo: busExtra.lo + ab.extra.lo, hi: busExtra.hi + ab.extra.hi} : ab.extra;
				} else {
					const egr = p.deutschlandticket ? await dtEgress(p, stop, D, addMinutes(t.arr, p.busBufferMin), start) : null;
					if (!egr) continue;
					segs.push(...db.toSegments(egr, {ticket: 'D-Ticket'}));
				}
			}
			// Zubringer-Ketten aussortieren: Start vor der frühesten Abfahrt oder zu viele Umstiege bis zum Bus (z. B. 02:53 mit 8 Umstiegen)
			const zub = segs.slice(0, segs.findIndex(x => x.mode === 'bus' || x.mode === 'flixtrain'));
			const zubFahrten = zub.filter(x => x.mode !== 'walk');
			if (zubFahrten.length && new Date(zubFahrten[0].dep) < start) continue;
			if (zubFahrten.length - 1 > (p.maxZubringerUmstiege ?? 4)) continue;
			const bo = option({kind: t.zug ? 'flixtrain' : 'flix', day, price: t.price, priceSource: 'Flixbus', preisStand: t.stand, segments: segs, parts: {buyFrom: t.from, buyTo: t.to},
				pruef: {art: 'flix', von: fc.id, nach: tc.id, tag: day, dep: t.dep, ab: t.from, an: t.to, personen: Math.max(1, p.adults || 1)},
				links: [{label: t.zug ? 'FlixTrain bei Flixbus buchen' : 'Bei Flixbus buchen', url: flixLink(fc.id, tc.id, day)}],
				notes: [`Flix ab ${t.from} bis ${t.to}`, busExtra ? `Zug im Ausland nicht im Preis: Schätzung ca. ${busExtra.lo}–${busExtra.hi} €` : null].filter(Boolean)});
			if (busExtra) bo.priceExtra = {lo: busExtra.lo, hi: busExtra.hi};
			out.push(bo);
		}
	}
}

/** Flughafen als Ziel einer Anreise: deutscher Flughafen = Bahnhof am Flughafen (geprüfte Koordinaten), sonst Koordinaten des Flughafens. */
const freundlicherFehler = (m) => /Transitous HTTP 5|fetch failed|ECONN|ETIMEDOUT/i.test(m || '') ? 'Fahrplandienst gerade nicht erreichbar, später nochmal versuchen' : m;
// Terminal bzw. Flughafenbahnhof statt Mitte der Startbahnen (aus airports.json): sonst findet Transitous keinen Fußweg zum Halt
const TERMINAL = {
	PRG: [50.1064, 14.2662], CPH: [55.6295, 12.6493], MXP: [45.6273, 8.7114], BGY: [45.6689, 9.7004], LIN: [45.4495, 9.2783],
	VIE: [48.1207, 16.5630], STN: [51.8887, 0.2610], KRK: [50.0734, 19.7980], ZRH: [47.4504, 8.5625], VCE: [45.5050, 12.3410],
	FCO: [41.7935, 12.2530], NAP: [40.8846, 14.2905], CIA: [41.7994, 12.5949], BSL: [47.5996, 7.5290], GVA: [46.2311, 6.1094],
	LHR: [51.4713, -0.4524], LGW: [51.1564, -0.1610], LTN: [51.8796, -0.3763], DUB: [53.4264, -6.2499], BRU: [50.8986, 4.4825],
	CRL: [50.4602, 4.4538], EIN: [51.4500, 5.3746], LUX: [49.6265, 6.2116], MAD: [40.4919, -3.5920], LIS: [38.7686, -9.1286],
	OPO: [41.2368, -8.6705], ORY: [48.7262, 2.3652], BVA: [49.4544, 2.1128], NCE: [43.6584, 7.2159], MRS: [43.4393, 5.2214],
	LYS: [45.7210, 5.0758], ATH: [37.9364, 23.9475], BLQ: [44.5313, 11.2964], PSA: [43.6987, 10.3994], FLR: [43.8100, 11.2051],
	TSF: [45.6484, 12.1944], TRN: [45.1999, 7.6431], OSL: [60.1939, 11.1004], ARN: [59.6497, 17.9300], GOT: [57.6628, 12.2798],
	HEL: [60.3172, 24.9633], RIX: [56.9236, 23.9711], VNO: [54.6370, 25.2858], GDN: [54.3776, 18.4662], WRO: [51.1027, 16.8858],
	POZ: [52.4210, 16.8263], KTW: [50.4743, 19.0800], WMI: [52.4500, 20.6514], BTS: [48.1702, 17.2127], LJU: [46.2237, 14.4576],
	ZAG: [45.7429, 16.0688], BEG: [44.8184, 20.3091], SOF: [42.6952, 23.4114], OTP: [44.5711, 26.0850], PMI: [39.5517, 2.7388],
	AGP: [36.6749, -4.4991], ALC: [38.2822, -0.5582], VLC: [39.4893, -0.4816], SVQ: [37.4180, -5.8931], GRZ: [46.9911, 15.4396],
	LNZ: [48.2332, 14.1875], KLU: [46.6425, 14.3377], RTM: [51.9569, 4.4372], MST: [50.9117, 5.7701], NRN: [51.6024, 6.1424], BRE: [53.0475, 8.7867],
};
function flughafenHalt(iata) {
	const de = flights.AIRPORTS[iata];
	if (de) return {name: de.stop, lat: de.lat, lon: de.lon, inland: true, iata};
	const a = airportByIata(iata);
	if (!a) return null;
	const t = TERMINAL[iata];
	return {name: a.name, lat: t ? t[0] : a.lat, lon: t ? t[1] : a.lon, inland: a.country === 'DE', iata};
}
// Zweiter Versuch: Halt am Flughafen über die Ortssuche von Transitous (z. B. „Letiště Václava Havla“), höchstens 8 km entfernt
const haltSuche = new Map();
async function flughafenHaltSuche(halt) {
	if (!halt?.iata || haltSuche.has(halt.iata)) return haltSuche.get(halt?.iata) || null;
	let neu = null;
	try {
		const g = await T.geocode(halt.name);
		if (g && haversineKm(g, halt) <= 8 && haversineKm(g, halt) > 0.05) neu = {...halt, name: g.name, lat: g.lat, lon: g.lon};
	} catch {}
	haltSuche.set(halt.iata, neu);
	return neu;
}

/** Anreise zum Flughafen. Inland: nur D-Ticket. Ausland (Brüssel, Eindhoven …): Zug, Abschnitte in Deutschland mit D-Ticket, der Rest ist ein Auslandsticket mit Schätzpreis. */
// Nach dem Ende der Fahrpläne (Transitous kennt nur einige Wochen voraus): Zugfahrt zum oder vom Flughafen schätzen,
// statt den Flug zu verwerfen. Dauer nach Luftlinie, Preis wie bei Auslandsfahrten (im Inland mit D-Ticket 0 €).
function geschaetzteZugfahrt(p, von, nach, {ankunft = null, abfahrt = null, inland = false}) {
	const km = haversineKm(von, nach);
	if (km < 3) return {segs: [], extra: null};
	const min = Math.round(km * 1.25 / 70 * 60 + 20);
	const arr = ankunft ? new Date(ankunft) : new Date(new Date(abfahrt).getTime() + min * 60e3);
	const dep = abfahrt ? new Date(abfahrt) : new Date(arr.getTime() - min * 60e3);
	const dt = inland && p.deutschlandticket;
	const tag = berlinTag(dep.toISOString());
	return {segs: [{mode: 'train', line: 'Zug (Fahrplan folgt)', from: von.name, to: nach.name, dep: dep.toISOString(), arr: arr.toISOString(), ticket: dt ? 'D-Ticket' : 'Zugticket', geschaetzt: true}],
		extra: dt ? null : km < 60 ? nahEstimate(km) : estimate(km * 1.2, {day: tag, bahncard: p.bahncard}), geschaetzt: true, km: Math.round(km)};
}
const fahrplanFehlt = (e) => e?.code === 'FAHRPLAN_ENDE';

async function anreiseFlughafen(p, O, iata, latest, start, opts = {}) {
	try { return await anreiseFlughafenPlan(p, O, iata, latest, start, opts); }
	catch (e) { if (!fahrplanFehlt(e)) throw e; const h = flughafenHalt(iata); return h ? geschaetzteZugfahrt(p, O, h, {ankunft: latest, inland: h.inland}) : null; }
}
async function anreiseFlughafenPlan(p, O, iata, latest, start, {allowVortag = false} = {}) {
	const halt = flughafenHalt(iata);
	if (!halt) return null;
	if (halt.inland && p.deutschlandticket) {
		const stop = p.scheduleSource === 'db' ? await db.locate(halt.name).catch(() => null) : halt;
		if (!stop) return null;
		const acc = await dtAccess(p, O, stop, latest, start);
		return acc ? {segs: db.toSegments(acc, {ticket: 'D-Ticket'}), extra: null} : null;
	}
	// Ausland oder ohne Deutschlandticket: Zug dorthin, ohne D-Ticket alles mit Schätzpreis
	return anreiseAusland(p, O, halt, latest, {allowVortag});
}

/** Zug zu einem Ort im Ausland (Flughafen oder Fernbus-Halt), spätestens bis latest. */
async function anreiseAusland(p, O, halt, latest, {allowVortag = false} = {}) {
	if (p.scheduleSource === 'db') return null;
	const arrOf = (j) => new Date([...j.legs].reverse().find(l => !l.walking)?.arrival || j.legs.at(-1).arrival);
	const spaeteste = async (ab, sek) => (await (T.airportJourneys || T.railJourneys)(asPlace(O), asPlace(halt), ab, sek)).filter(x => arrOf(x) <= latest).sort((x, y) => arrOf(y) - arrOf(x))[0];
	let j = await spaeteste(addMinutes(latest, -8 * 60), 8 * 3600), vortag = false;
	if (!j && halt.iata) { const h2 = await flughafenHaltSuche(halt); if (h2) { halt = h2; j = await spaeteste(addMinutes(latest, -8 * 60), 8 * 3600); } }
	// Frühflug ab dem Ausland (z. B. Charleroi um 6 Uhr): am Vorabend anreisen
	if (!j && allowVortag) { j = await spaeteste(addMinutes(latest, -22 * 60), 14 * 3600); vortag = !!j; }
	if (!j) return null;
	return {...zugAbschnitte(p, j), vortag};
}

/** Zugfahrt ins Ausland: Abschnitte in Deutschland mit D-Ticket, der Rest ist ein Zugticket mit Schätzpreis. */
function zugAbschnitte(p, j) {
	let kmAusland = 0;
	const segs = [];
	for (const l of j.legs) {
		const dt = p.deutschlandticket && ((T.dticketValid({legs: [l]}) && l.line?.product !== 'nationalExpress' && l.line?.product !== 'national') || !!T.dticketFernzug?.(l));
		if (!dt && !l.walking) kmAusland += haversineKm(asPlace(l.origin), asPlace(l.destination));
		segs.push(...db.toSegments({legs: [l]}, {ticket: dt ? 'D-Ticket' : 'Zugticket'}));
	}
	const tag = j.legs[0]?.departure ? new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Berlin'}).format(new Date(j.legs[0].departure)) : null;
	return {segs, extra: kmAusland > 3 ? (kmAusland < 60 ? nahEstimate(kmAusland) : estimate(kmAusland, {day: tag, bahncard: p.bahncard})) : null};
}

/** Heimfahrt vom Ankunftsflughafen nach Hause (nach dem Rückflug). */
async function heimFahrt(p, iata, O, earliest) {
	try { return await heimFahrtPlan(p, iata, O, earliest); }
	catch (e) { if (!fahrplanFehlt(e)) throw e; const h = flughafenHalt(iata); return h ? geschaetzteZugfahrt(p, h, O, {abfahrt: earliest, inland: h.inland}) : null; }
}
async function heimFahrtPlan(p, iata, O, earliest) {
	const halt = flughafenHalt(iata);
	if (!halt) return null;
	if (halt.inland && p.deutschlandticket) {
		const stop = p.scheduleSource === 'db' ? await db.locate(halt.name).catch(() => null) : halt;
		if (!stop) return null;
		const egr = await dtEgress(p, stop, O, earliest, earliest);
		return egr ? {segs: db.toSegments(egr, {ticket: 'D-Ticket'}), extra: null} : null;
	}
	return zugVomFlughafen(p, halt, O, earliest);
}

/** Zug vom Flughafen zu einem Ort (Ausland oder ohne D-Ticket): früheste Ankunft, Abschnitte ohne D-Ticket mit Schätzpreis. */
async function zugVomFlughafen(p, halt, Z, earliest) {
	if (p.scheduleSource === 'db') return null;
	const depOf = (j) => new Date(j.legs.find(l => !l.walking)?.departure || j.legs[0].departure);
	const arrOf = (j) => new Date(j.legs.at(-1).arrival);
	const suche = async (h) => (await (T.airportJourneys || T.railJourneys)(asPlace(h), asPlace(Z), earliest, 12 * 3600))
		.filter(x => depOf(x) >= earliest).sort((x, y) => arrOf(x) - arrOf(y))[0];
	let j = await suche(halt);
	if (!j && halt.iata) { const h2 = await flughafenHaltSuche(halt); if (h2) j = await suche(h2); }
	return j ? zugAbschnitte(p, j) : null;
}

/** Weiterfahrt vom Zielflughafen zum Ziel. null = keine gefunden (dann ist die Verbindung unvollständig und fällt weg). */
async function abreiseFlughafen(p, iata, D, earliest, start) {
	try { return await abreiseFlughafenPlan(p, iata, D, earliest, start); }
	catch (e) { if (!fahrplanFehlt(e)) throw e; const h = flughafenHalt(iata); return h && !D.airport ? geschaetzteZugfahrt(p, h, D, {abfahrt: earliest, inland: h.inland && landVon(D.id)[0] === 'DE'}) : {segs: [], extra: null}; }
}
async function abreiseFlughafenPlan(p, iata, D, earliest, start) {
	if (D.airport) return {segs: [], extra: null}; // Fernziel: der Flughafen ist das Ziel
	const halt = flughafenHalt(iata);
	if (!halt) return null;
	if (haversineKm(halt, D) < 3) return {segs: [], extra: null};
	if (halt.inland && p.deutschlandticket) {
		const stop = p.scheduleSource === 'db' ? await db.locate(halt.name).catch(() => null) : halt;
		if (!stop) return null;
		const egr = await dtEgress(p, stop, D, earliest, start);
		if (egr) return {segs: db.toSegments(egr, {ticket: 'D-Ticket'}), extra: null};
	}
	// Ausland (z. B. Salzburg oder Innsbruck für München) oder ohne D-Ticket: Zug mit Schätzpreis
	const zug = await zugVomFlughafen(p, halt, D, earliest);
	if (zug) return zug;
	// Keine Fahrt in den Fahrplandaten: Flug behalten, Weiterfahrt sichtbar als Schätzung (nicht still verwerfen)
	const km = haversineKm(halt, D);
	if (p.scheduleSource === 'db' || km > 150) return null;
	const tag = berlinTag(earliest.toISOString ? earliest.toISOString() : String(earliest));
	return {segs: [], extra: km > 3 ? (km < 60 ? nahEstimate(km) : estimate(km * 1.2, {day: tag, bahncard: p.bahncard})) : null, fehlt: true, km: Math.round(km)};
}

/** Flüge aus Kiwi und/oder Google Flights holen und doppelte zusammenführen. */
async function flugListe(p, from, to, day, errs, {sparen = false} = {}) {
	// sparen: Teilstrecken der Zwischenstopp-Suche nur bei Google, wenn ausdrücklich gewünscht (kostet sonst viele Suchen)
	const src = sparen && (p.flightSource || 'smart') === 'smart' ? 'kiwi' : p.flightSource || 'smart';
	const opts = {gepaeck: p.baggage, personen: Math.max(1, p.adults || 1)};
	const list = [];
	if (src !== 'serpapi') {
		try { list.push(...(await kiwi.searchFlights(from, to, day, opts)).map(f => ({...f, baggage: f.baggage}))); } catch (e) { errs.push(e.message); }
	}
	// Reserve: bei der Rundreise haben Unterkunftssuchen Vorrang vor der Google-Gegenprobe
	const reserveVoll = (p.serpReserve || 0) > 0 && flights.flightsEnabled() && flights.serpLeft?.() <= p.serpReserve;
	if (reserveVoll && !sparen && src !== 'kiwi') errs.push(`Google Flights übersprungen: die letzten ${p.serpReserve} SerpApi-Suchen bleiben für Unterkünfte`);
	const serpWanted = !sparen && !reserveVoll && (src === 'serpapi' || src === 'beide' || src === 'smart' || !list.length);
	if (serpWanted && flights.flightsEnabled()) {
		try { list.push(...(await flights.searchFlights(from.slice(0, 7), to.slice(0, 7), day, opts)).map(f => ({...f, kofferFehlt: p.baggage === 'koffer' || p.baggage === 'beides'}))); } catch (e) { errs.push(e.message); }
	} else if (serpWanted && src === 'serpapi') errs.push('SERPAPI_KEY nicht gesetzt');
	const best = new Map();
	for (const f of list) {
		const k = `${f.line.replace(/\s+/g, '')}|${f.dep}`;
		if (!best.has(k) || best.get(k).price > f.price) best.set(k, f);
	}
	return [...best.values()];
}

export const istFernreise = (O, D) => haversineKm(O, D) > 1500;
/** Für den Server: ist das eine Fernreise (nur Flüge sinnvoll)? */
export async function distanzZwischen(origin, destination, p = {}) {
	try { const [O, D] = await Promise.all([resolvePlace(origin, p), resolvePlace(destination, p)]); return haversineKm(O, D); } catch { return null; }
}
export async function fernreiseZwischen(origin, destination, p = {}) {
	try { const [O, D] = await Promise.all([resolvePlace(origin, p), resolvePlace(destination, p)]); return istFernreise(O, D) || !!D.airport; } catch { return false; }
}

function abflughaefen(p, O, fern) {
	if (p.airportsFrom?.length) return p.airportsFrom;
	if (nachLaendern(p)) {
		// Alle Flughäfen der gewählten Länder: die nächsten und die großen Drehkreuze zuerst, höchstens maxAirportsFern
		const set = laenderSet(p), max = p.maxAirportsFern ?? 14;
		const alle = AIRPORT_LIST.filter(a => set.has(a.country)).map(a => ({...a, km: haversineKm(O, a)})).sort((a, b) => a.km - b.km);
		// Je Land die nächsten großen Flughäfen bzw. Billigflug-Drehkreuze sicher aufnehmen (NL: AMS/EIN, BE: BRU/CRL), dann die nächsten
		const wahl = new Set();
		const proLand = Math.max(1, p.flughaefenProLand ?? 2);
		for (const land of set) {
			// Erst die wichtigen Flughäfen des Landes (NL: AMS, EIN; BE: BRU, CRL), nächste zuerst; die Größenangabe der Daten ist dafür zu grob
			const imLand = alle.filter(a => a.country === land);
			const liste = [...imLand.filter(a => HAUPTFLUGHAEFEN.has(a.iata)), ...imLand.filter(a => FERN_DREHKREUZE.has(a.iata)), ...imLand.filter(a => a.gross)];
			let n = 0;
			for (const a of liste) { if (n >= proLand || wahl.size >= max) break; if (!wahl.has(a.iata)) { wahl.add(a.iata); n++; } }
		}
		for (const a of alle.slice(0, Math.ceil(max / 2))) if (wahl.size < max) wahl.add(a.iata);
		for (const a of alle) if (wahl.size < max && (a.gross || FERN_DREHKREUZE.has(a.iata))) wahl.add(a.iata);
		for (const a of alle) if (wahl.size < max) wahl.add(a.iata);
		return [...wahl];
	}
	const r = fern ? Math.max(p.airportRadiusKm, p.airportRadiusFernKm ?? 250) : p.airportRadiusKm;
	if (!fern) return airportsNear(O, r, {max: 8}).map(a => a.iata);
	// Fernreisen: die nächsten Flughäfen plus die großen Langstrecken- und Billigflug-Drehkreuze im Umkreis (Amsterdam, Brüssel, Frankfurt …)
	const max = p.maxAirportsFern ?? 14;
	const alle = airportsNear(O, r, {max: 200});
	const wahl = new Set(alle.slice(0, Math.ceil(max / 2)).map(a => a.iata));
	for (const a of alle) if (wahl.size < max && FERN_DREHKREUZE.has(a.iata)) wahl.add(a.iata);
	for (const a of alle) if (wahl.size < max) wahl.add(a.iata);
	return [...wahl];
}
const HAUPTFLUGHAEFEN = new Set(['AMS', 'EIN', 'BRU', 'CRL', 'LUX', 'CDG', 'ORY', 'BVA', 'VIE', 'ZRH', 'GVA', 'BSL', 'CPH', 'BLL', 'WAW', 'WMI', 'KRK', 'PRG', 'DUS', 'CGN', 'FRA', 'MUC', 'HAM', 'BER', 'NRN', 'DTM']);
const FERN_DREHKREUZE = new Set(['AMS', 'BRU', 'CRL', 'FRA', 'DUS', 'CGN', 'MUC', 'HAM', 'BER', 'EIN', 'HHN', 'LUX', 'RTM', 'NRN', 'STR', 'BSL', 'ZRH', 'VIE', 'PRG', 'CPH', 'WAW', 'PAR', 'CDG', 'ORY', 'BVA', 'LGG']);
function zielflughaefen(p, D, {nurLand = false} = {}) {
	if (p.airportsTo?.length) return p.airportsTo;
	if (D.airport) return D.iatas;
	const nahe = airportsNear(D, p.airportRadiusKm, {max: 6});
	// Normale Suche: alle Flughäfen im Umkreis, die Weiterfahrt prüft abreiseFlughafen() (aus dem Ausland mit Schätzpreis).
	// Kalender und Alarm prüfen keine Weiterfahrt: dort nur Flughäfen im Land des Ziels (Salzburg zählt nicht als München).
	if (!nurLand) return nahe.map(a => a.iata);
	const land = zielLand(D) || nahe[0]?.country;
	const imLand = nahe.filter(a => a.country === land);
	return (imLand.length ? imLand : nahe).map(a => a.iata);
}
function zielLand(D) {
	const l = D.id ? landVon(String(D.id).replace(/^apt:/, ''))[0] : 'XX';
	if (l && l !== 'XX') return l;
	return inDeutschlandKoord(D.lat, D.lon) ? 'DE' : null;
}

async function planFlights(O, D, day, p, out) {
	const fern = istFernreise(O, D);
	// Rückweg nach Hause (Rundreise, Hin und zurück): die Länder-Auswahl gilt dann für die Ankunft, nicht für den Abflug
	const from = p.laenderAmZiel ? abflughaefen({...p, abfahrtArt: 'umkreis'}, O, fern) : abflughaefen(p, O, fern);
	const to = p.laenderAmZiel && nachLaendern(p) ? abflughaefen(p, D, fern) : zielflughaefen(p, D);
	if (!from.length || !to.length) return;
	p.onProgress?.(`Flüge ${from.join('/')} → ${to.join('/')}`, {phase: 'flug', done: 0, total: 1, from, to});
	const errs = [];
	// Gibt es an diesem Tag schon Zug oder Bus in höchstens 3 h, lohnt die Google-Gegenprobe (kostet eine SerpApi-Suche) nicht
	const kurzAmBoden = p.bodenNah || out.some(o => o.kind !== 'flug' && o.day === day && o.durationMin > 0 && o.durationMin <= (p.googleSkipBodenMin ?? 180));
	let list = await flugListe(p, from, to, day, errs, {sparen: kurzAmBoden && p.flightSource !== 'serpapi'});
	if (!list.length && errs.length) { out.errors?.push(`Flüge: ${errs.join('; ')}`); return; }
	for (const e of errs.filter(e => /Monatslimit|SerpApi/.test(e))) out.errors?.push(/übersprungen/.test(e) ? e : `Google Flights übersprungen: ${e}`);
	const start = berlinDate(day, p.earliest);
	// Bei vielen Treffern nur die günstigsten weiterverfolgen (jede Anreise kostet eine Fahrplanabfrage)
	const cands = list.filter(f => p.maxPrice == null || f.price <= p.maxPrice).sort((a, b) => a.price - b.price).slice(0, p.maxFlightCandidates ?? 30);
	let kept = 0;
	for (const f of cands) {
		const o = await flugOption(p, O, D, day, start, [f]);
		if (o) { out.push(o); kept++; }
	}
	if (cands.length && !kept) out.errors?.push(p._anreiseFehler
		? `Flüge ${day}: ${cands.length} Flüge gefunden, aber die Fahrt zum oder vom Flughafen ließ sich nicht planen (${freundlicherFehler(p._anreiseFehler)}).`
		: (p._ohneWeiter || 0) > (p._ohneAnreise || 0) ? `Flüge ${day}: ${cands.length} Flüge gefunden, aber vom Zielflughafen gibt es keine passende Weiterfahrt nach ${D.name}.`
		: `Flüge ${day}: ${cands.length} Flüge gefunden, aber keiner passt (Anreise zum Flughafen nicht rechtzeitig möglich).`);
	p._ohneWeiter = p._ohneAnreise = 0; p._anreiseFehler = null;
	if (fern && p.stopoverSearch !== false) await planStopover(O, D, day, p, out, from, to, start);
	if (fern) await flexTipp(p, from, to, day, list, out);
}

/** Tipp aus dem Aviasales-Zwischenspeicher: an welchen Tagen im Monat es deutlich billiger war (nicht live). */
async function flexTipp(p, from, to, day, list, out) {
	if (!tp.travelpayoutsEnabled?.() || out.flexTippFertig) return;
	out.flexTippFertig = true;
	const heute = list.length ? Math.min(...list.map(f => f.price)) : null;
	const treffer = [];
	for (const a of from.slice(0, 4)) for (const b of to.slice(0, 2)) {
		try { treffer.push(...await tp.cheapestDates(a, b, day.slice(0, 7))); } catch (e) { out.errors.push(e.message); return; }
	}
	const proTag = new Map();
	for (const t of treffer) if (!proTag.has(t.day) || proTag.get(t.day).price > t.price) proTag.set(t.day, t);
	const beste = [...proTag.values()].sort((x, y) => x.price - y.price).slice(0, 3);
	if (!beste.length || (heute != null && beste[0].price >= heute - 10)) return;
	const fmt = (d) => d.split('-').reverse().slice(0, 2).join('.') + '.';
	out.errors.push(`Tipp (Aviasales-Zwischenspeicher, nicht live): Im ${new Date(day + 'T12:00:00').toLocaleDateString('de-DE', {month: 'long'})} war es an diesen Tagen günstiger: `
		+ beste.map(t => `${fmt(t.day)} ${t.from}→${t.to} ab ${Math.round(t.price)} €`).join(', ') + '. Wähle den Tag oben aus, um live nachzusehen.');
}

/** Angaben, mit denen genau diese Flüge später noch einmal bei Kiwi.com abgefragt werden. Google-Preise kosten je Nachfrage eine Suche: dort null. */
const flugPruef = (p, fs) => fs.every(f => f.source === 'Kiwi.com')
	? {art: 'flug', gepaeck: p.baggage || 'klein', personen: Math.max(1, p.adults || 1), fluege: fs.map(f => ({von: f.fromIata, nach: f.toIata, tag: berlinTag(f.dep, f.depTz), line: f.line, dep: f.dep}))} : null;
const rueckPruef = (p, r) => r.einzeln ? flugPruef(p, [{...r.hin, source: r.source}, {...r.rueck, source: r.source}]) : r.source !== 'Kiwi.com' ? null
	: {art: 'hinrueck', gepaeck: p.baggage || 'klein', personen: Math.max(1, p.adults || 1), fluege: [r.hin, r.rueck].map(f => ({von: f.fromIata, nach: f.toIata, tag: berlinTag(f.dep, f.depTz), line: f.line, dep: f.dep}))};

/** Eine Flug-Option bauen: Anreise + ein oder zwei Flugtickets (Zwischenstopp) + Abreise. */
async function flugOption(p, O, D, day, start, fs, {nacht = false} = {}) {
	const erst = fs[0], letzt = fs.at(-1);
	const segs = [];
	let extra = null, weiterFehlt = null;
	try {
		const an = await anreiseFlughafen(p, O, erst.fromIata, addMinutes(erst.dep, -p.airportBufferMin), start);
		if (!an) { log('keine Anreise', erst.fromIata); p._ohneAnreise = (p._ohneAnreise || 0) + 1; return null; }
		segs.push(...an.segs); extra = an.extra;
		fs.forEach((f, i) => {
			if (i > 0) segs.push({mode: 'walk', line: nacht ? 'Nacht am Umsteigeflughafen' : 'Selbst umsteigen', from: fs[i - 1].to, to: f.from, dep: fs[i - 1].arr, arr: f.dep, ticket: null});
			// Jeder Flug einzeln (mit Umstieg dazwischen), sonst ein Abschnitt mit innerTransfers
			if (f.legs?.length) f.legs.forEach((l, k) => {
				if (k > 0) segs.push({mode: 'walk', line: 'Umstieg', from: f.legs[k - 1].to, to: l.from, dep: f.legs[k - 1].arr, arr: l.dep, ticket: null});
				segs.push({mode: 'flight', line: l.carrier ? `${l.line} (${l.carrier})` : l.line, carrier: l.carrier || null, from: l.from, to: l.to, dep: l.dep, arr: l.arr, depTz: l.depTz, arrTz: l.arrTz, ticket: 'Flugticket'});
			});
			else segs.push({mode: 'flight', line: f.line, from: f.from, to: f.to, dep: f.dep, arr: f.arr, depTz: f.depTz, arrTz: f.arrTz, ticket: 'Flugticket', innerTransfers: f.transfers});
		});
		const ab = await abreiseFlughafen(p, letzt.toIata, D, addMinutes(letzt.arr, p.airportExitMin), start).catch(e => { p._weiterFehler = e.message; return null; });
		if (!ab) { log('keine Weiterfahrt', letzt.toIata); p._ohneWeiter = (p._ohneWeiter || 0) + 1; return null; }
		segs.push(...ab.segs);
		if (ab.fehlt) weiterFehlt = ab;
		if (ab.extra) extra = extra ? {lo: extra.lo + ab.extra.lo, hi: extra.hi + ab.extra.hi} : ab.extra;
	} catch (e) { log('flug-anreise', e.message); p._anreiseFehler = e.message; return null; }
	if (!segs.length || new Date(segs[0].dep) < start) return null;
	const preis = fs.reduce((n, f) => n + f.price, 0);
	const hub = fs.length > 1 ? (airportByIata(fs[0].toIata)?.city || fs[0].to) : null;
	const o = option({kind: 'flug', day, price: preis, priceSource: [...new Set(fs.map(f => f.source || 'Google Flights'))].join(' + '), preisStand: aeltester(fs.map(f => f.stand)), pruef: flugPruef(p, fs), segments: segs,
		parts: {fromIata: erst.fromIata, toIata: letzt.toIata, stopover: hub},
		links: [...fs.map((f, i) => f.bookingUrl ? {label: fs.length > 1 ? `Flug ${i + 1} (${f.fromIata}–${f.toIata}) bei Kiwi.com` : 'Flug bei Kiwi.com buchen', url: f.bookingUrl} : null),
			{label: 'Bei Google Flights vergleichen', url: flightLink(erst.fromIata, letzt.toIata, day)},
			{label: 'Bei Skyscanner vergleichen', url: skyscannerLink(erst.fromIata, letzt.toIata, berlinTag(erst.dep, erst.depTz))}].filter(Boolean),
		notes: [
			fs.length > 1 ? `Selbst zusammengestellt: ${fs.length} getrennte Flugtickets. In ${hub} holst du dein Gepäck und checkst neu ein, bei Verspätung verfällt der Anschluss.` : null,
			nacht ? `Eine Nacht in ${fs[0].to} (Unterkunft nicht im Preis)` : null,
			...fs.map(f => f.baggage ? `${fs.length > 1 ? `${f.fromIata}–${f.toIata}: ` : `Preis laut ${f.source}: `}${f.baggage}` : null),
			fs.length === 1 && erst.via?.length ? `Umstieg in ${erst.via.join(', ')}` : null,
			fs.length === 1 && erst.source === 'Kiwi.com' && erst.transfers && new Set((erst.legs || []).map(l => l.carrier)).size > 1 ? 'Kiwi kombiniert teils getrennte Tickets: bei Verspätung kein Anschlussschutz der Airline' : null,
			weiterFehlt ? `Weiterfahrt vom Flughafen nicht gefunden: bitte selbst planen (ca. ${weiterFehlt.km} km${weiterFehlt.extra ? `, Zug etwa ${weiterFehlt.extra.lo}–${weiterFehlt.extra.hi} €` : ''})` : null,
			extra ? `Zugfahrt ${p.deutschlandticket ? 'im Ausland ' : ''}nicht im Preis: Schätzung ca. ${extra.lo}–${extra.hi} €` : null,
			`${p.airportBufferMin} min Puffer vor Abflug eingeplant`].filter(Boolean)});
	if (extra) o.priceExtra = {lo: extra.lo, hi: extra.hi};
	if (fs.some(f => f.kofferFehlt)) o.kofferExtra = kofferPauschale(erst, 1);
	return o;
}

const flugAbschnitte = (f) => {
	const segs = [];
	f.legs.forEach((l, k) => {
		if (k > 0) segs.push({mode: 'walk', line: 'Umstieg', from: f.legs[k - 1].to, to: l.from, dep: f.legs[k - 1].arr, arr: l.dep, ticket: null});
		segs.push({mode: 'flight', line: l.carrier ? `${l.line} (${l.carrier})` : l.line, carrier: l.carrier || null, from: l.from, to: l.to, dep: l.dep, arr: l.arr, depTz: l.depTz, arrTz: l.arrTz, ticket: 'Flugticket'});
	});
	return segs;
};
const berlinTag = (iso, tz = 'Europe/Berlin') => new Intl.DateTimeFormat('sv-SE', {timeZone: tz || 'Europe/Berlin'}).format(new Date(iso));

/** Hin- und Rückflug auf einem Ticket. Eine Kiwi-Abfrage für den ganzen Abflugzeitraum, dann Anreise und Heimfahrt per Zug dazu. */
async function planRoundTrips(O, D, p, out) {
	const fern = istFernreise(O, D);
	const from = abflughaefen(p, O, fern), to = zielflughaefen(p, D);
	if (!from.length || !to.length) return;
	// Rückflug von einem anderen Ort (Gabelflug): dann gibt es kein gemeinsames Ticket, nur zwei einzelne Flüge
	let R = D, rTo = to;
	if (p.rtReturnFrom && String(p.rtReturnFrom).trim()) {
		R = await resolvePlace(p.rtReturnFrom, p);
		rTo = zielflughaefen(p, R);
		if (!rTo.length) { out.errors.push(`Rückflug ab ${R.name}: keine Flughäfen in der Nähe gefunden.`); return; }
	}
	const gabel = R !== D && rTo.join() !== to.join();
	const heute = berlinTag(new Date().toISOString());
	let von, bis, festeTage = false;
	if (p.rtFrom) { von = p.rtFrom; bis = p.rtTo && p.rtTo >= p.rtFrom ? p.rtTo : p.rtFrom; }
	else if (p.rtMonth && /^\d{4}-\d{2}$/.test(p.rtMonth)) {
		const [y, m] = p.rtMonth.split('-').map(Number);
		von = p.rtMonth + '-01';
		bis = `${p.rtMonth}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
	} else { const t = [...p.days].sort(); von = t[0]; bis = t.at(-1); festeTage = true; }
	if (von < heute) von = heute;
	const nMin = Math.max(0, p.rtNightsMin ?? 7), nMax = Math.max(nMin, p.rtNightsMax ?? 21);
	p.onProgress?.(`Hin und zurück ${from.join('/')} ⇄ ${to.join('/')}`, {phase: 'flug', done: 0, total: 1, from, to});
	// Kiwi liefert je Abfrage nur eine Auswahl: lange Zeiträume in Stücke von zwei Wochen teilen, Flughäfen in zwei Gruppen
	const stuecke = [];
	for (let a = von; a <= bis && stuecke.length < 8;) { const e = addDays(a, 13) < bis ? addDays(a, 13) : bis; stuecke.push([a, e]); a = addDays(e, 1); }
	// Nichts stillschweigend abschneiden: sagen, bis wann gesucht wurde, und auf die Suche über einen langen Zeitraum verweisen
	if (stuecke.length && stuecke.at(-1)[1] < bis) out.errors.push(`Gesucht wurden Hinflüge bis ${fmtTag(stuecke.at(-1)[1])}, nicht bis ${fmtTag(bis)}. Für längere Zeiträume gibt es „Langen Zeitraum durchsuchen“: Die App prüft dann Woche für Woche im Hintergrund.`);
	if (!festeTage && stuecke.length > 4 && p.rtEinzel !== false) out.errors.push(`Zwei einzelne Flüge kombiniert die App nur für Hinflüge bis ${fmtTag(stuecke[3][1])}.`);
	const gruppen = from.length > 8 ? [from.slice(0, Math.ceil(from.length / 2)), from.slice(Math.ceil(from.length / 2))] : [from];
	let list = [];
	if (!gabel) for (const [a, e] of stuecke) for (const g of gruppen) {
		const rf = rueckFenster(p, a, e, nMin, nMax);
		if (!rf) continue;
		try { list.push(...await kiwi.searchRoundTrips(g, to, {von: a, bis: e, nMin, nMax, ...rf, gepaeck: p.baggage, personen: Math.max(1, p.adults || 1)})); } catch (err) { out.errors.push(`Hin und zurück: ${err.message}`); }
	}
	// Zwei einzelne Flüge kombinieren: oft billiger, und der Rückflug darf an einem anderen Heimatflughafen landen
	if (gabel || p.rtEinzel !== false) {
		p.onProgress?.(`Einzelflüge ${from.join('/')} → ${to.join('/')} und ${rTo.join('/')} → zurück`, {phase: 'flug', done: 0, total: 1, from, to});
		list.push(...await einzelKombis(p, gruppen, to, rTo, stuecke, nMin, nMax, out, gabel));
		if (gabel) out.errors.push(`Rückflug ab ${R.name}: Dafür gibt es kein gemeinsames Ticket. Gezeigt werden zwei einzelne Flüge von Kiwi.com, ohne Google-Gegenprobe.`);
	}
	if (festeTage) list = list.filter(r => p.days.includes(berlinTag(r.hin.dep)));
	// Rückflug-Grenzen (spätester Rückflug im Zeitraum oder fester Rückflugtag)
	const rueckOk = (r) => { const t = berlinTag(r.rueck.dep, r.rueck.depTz); return (!p.rtRueckVon || t >= p.rtRueckVon) && (!p.rtRueckBis || t <= p.rtRueckBis); };
	const vorRueck = list.length;
	list = list.filter(rueckOk);
	if (vorRueck && !list.length) out.errors.push(p.rtRueckVon && p.rtRueckVon === p.rtRueckBis ? `Am ${fmtTag(p.rtRueckVon)} wurde kein passender Rückflug gefunden.` : 'Im gewählten Zeitraum wurde kein passender Rückflug gefunden. Den spätesten Rückflug etwas später legen hilft oft.');
	// Travelpayouts (kostenlos, zwischengespeichert): günstige Hin-und-zurück-Termine im Zeitraum als Tipp und als Kandidaten für Google
	const tpTermine = [];
	if (tp.travelpayoutsEnabled?.()) {
		const monate = [...new Set([von.slice(0, 7), bis.slice(0, 7)])];
		const treffer = [];
		for (const m of monate) for (const a of from.slice(0, 4)) for (const b of to.slice(0, 2)) {
			for (const rm of [m, addDays(m + '-28', 7).slice(0, 7)]) {
				try { treffer.push(...await tp.cheapestDates(a, b, m, {returnAt: rm, limit: 30})); } catch (e) { out.errors.push(e.message); break; }
			}
		}
		const naechteVon = (t) => Math.round((new Date(t.backDay + 'T12:00:00Z') - new Date(t.day + 'T12:00:00Z')) / 864e5);
		for (const t of treffer.filter(t => t.backDay && t.day >= von && t.day <= bis && naechteVon(t) >= nMin && naechteVon(t) <= nMax + 1).sort((x, y) => x.price - y.price)) {
			if (!tpTermine.some(x => x.day === t.day && x.backDay === t.backDay)) tpTermine.push(t);
		}
		if (tpTermine.length) out.errors.push(`Tipp (Aviasales-Zwischenspeicher, nicht live): günstige Termine `
			+ tpTermine.slice(0, 3).map(t => `${fmtTag(t.day)}–${fmtTag(t.backDay)} ${t.from}⇄${t.to} ab ${Math.round(t.price)} €`).join(', ') + '.');
	}
	// Google Flights (live, meist günstiger) für die besten Termine gegenprüfen: je Termin 2 Suchen aus dem Monatskontingent
	const src = p.flightSource || 'smart';
	if (!gabel && ['smart', 'serpapi', 'beide'].includes(src) && flights.flightsEnabled() && (p.googleCheckTop ?? 3) > 0) {
		const termine = [];
		// Termine aus dem Travelpayouts-Zwischenspeicher zuerst (dort stehen oft die Tiefstpreise), dann Kiwis beste
		const maxTermine = Math.max(0, p.googleCheckTop ?? 2);
		for (const t of tpTermine.slice(0, Math.min(1, maxTermine))) termine.push([t.day, t.backDay]);
		for (const r of [...list].filter(r => !r.einzeln).sort((a, b) => a.price - b.price)) {
			const t = [berlinTag(r.hin.dep, r.hin.depTz), berlinTag(r.rueck.dep, r.rueck.depTz)];
			if (!termine.some(x => x[0] === t[0] && x[1] === t[1])) termine.push(t);
			if (termine.length >= maxTermine) break;
		}
		const gFrom = [...new Set([...from.slice(0, 3), ...[...list].sort((a, b) => a.price - b.price).slice(0, 20).map(r => r.hin.fromIata)])].slice(0, 7);
		for (const [i, [hinT, rueckT]] of termine.entries()) {
			p.onProgress?.(`Google Flights prüft ${fmtTag(hinT)}–${fmtTag(rueckT)}`, {phase: 'flug', done: i + 1, total: termine.length + 1, from: gFrom, to});
			try { list.push(...await flights.searchRoundTrip(gFrom, to, hinT, rueckT, {gepaeck: p.baggage, personen: Math.max(1, p.adults || 1)})); } catch (err) { out.errors.push(`Google Flights: ${err.message}`); break; }
		}
	}
	list = list.filter(rueckOk);
	const doppelt = new Set();
	list = list.filter(r => { const k = `${r.hin.line}|${r.hin.dep}|${r.rueck.line}|${r.rueck.dep}`; if (doppelt.has(k)) return false; doppelt.add(k); return true; });
	// Kandidaten für die Anreise: die billigsten, aber auch der beste je Woche, damit ein billiger Monat nicht alle anderen verdrängt
	const nachPreis = list.filter(r => p.maxPrice == null || r.price <= p.maxPrice).sort((a, b) => a.price - b.price);
	const maxK = p.maxFlightCandidates ?? 30, jeWoche = new Map();
	for (const r of nachPreis) { const w = wocheVon(berlinTag(r.hin.dep, r.hin.depTz)); if (!jeWoche.has(w)) jeWoche.set(w, r); }
	const cands = [...new Set([...[...jeWoche.values()].slice(0, Math.ceil(maxK / 2)), ...nachPreis])].slice(0, maxK);
	let kept = 0;
	for (const r of cands) {
		const day = berlinTag(r.hin.dep);
		const start = berlinDate(day, '00:00');
		try {
			const an = await anreiseFlughafen(p, O, r.hin.fromIata, addMinutes(r.hin.dep, -p.airportBufferMin), start, {allowVortag: true});
			if (!an) { log('keine Anreise (hin+rück)', r.hin.fromIata); continue; }
			const zielFahrt = await abreiseFlughafen(p, r.hin.toIata, D, addMinutes(r.hin.arr, p.airportExitMin), start);
			if (!zielFahrt) { log('keine Weiterfahrt (hin+rück)', r.hin.toIata); continue; }
			const heim = await heimFahrt(p, r.rueck.toIata, O, addMinutes(r.rueck.arr, p.airportExitMin));
			const hinSegs = [...an.segs, ...flugAbschnitte(r.hin), ...zielFahrt.segs];
			const rueckSegs = [...flugAbschnitte(r.rueck), ...(heim?.segs || [])];
			const extras = [an.extra, zielFahrt.extra, heim?.extra].filter(Boolean);
			const naechte = Math.round((new Date(berlinTag(r.rueck.dep, r.rueck.depTz) + 'T12:00:00Z') - new Date(berlinTag(r.hin.arr, r.hin.arrTz) + 'T12:00:00Z')) / 864e5);
			const o = option({kind: 'flug', day, price: r.price, priceSource: r.source, preisStand: r.stand, pruef: rueckPruef(p, r), segments: hinSegs,
				parts: {fromIata: r.hin.fromIata, toIata: r.hin.toIata, hinUndZurueck: true},
				links: (r.einzeln ? [
					r.bookingUrl ? {label: 'Hinflug bei Kiwi.com buchen', url: r.bookingUrl} : null,
					r.bookingUrlRueck ? {label: 'Rückflug bei Kiwi.com buchen', url: r.bookingUrlRueck} : null,
					{label: 'Hinflug bei Skyscanner vergleichen', url: skyscannerLink(r.hin.fromIata, r.hin.toIata, day)},
					{label: 'Rückflug bei Skyscanner vergleichen', url: skyscannerLink(r.rueck.fromIata, r.rueck.toIata, berlinTag(r.rueck.dep, r.rueck.depTz))},
				] : [r.bookingUrl ? {label: 'Hin- und Rückflug bei Kiwi.com buchen', url: r.bookingUrl} : null,
					{label: 'Bei Google Flights vergleichen', url: flightLinkRueck(r.hin.fromIata, r.hin.toIata, day, berlinTag(r.rueck.dep, r.rueck.depTz))},
					{label: 'Bei Skyscanner vergleichen', url: skyscannerLink(r.hin.fromIata, r.hin.toIata, day, berlinTag(r.rueck.dep, r.rueck.depTz))}]).filter(Boolean),
				notes: [
					zielFahrt.fehlt ? `Weiterfahrt vom Flughafen nicht gefunden: bitte selbst planen (ca. ${zielFahrt.km} km)` : null,
					an.geschaetzt || heim?.geschaetzt || zielFahrt.geschaetzt ? `Zugfahrt zum oder vom Flughafen geschätzt: Für diese Tage gibt es noch keine Fahrpläne${T.fahrplanBis?.() ? ` (die offenen Fahrplandaten reichen bis ${T.fahrplanBis().split('-').reverse().join('.')})` : ''}. Bitte kurz vor der Reise genau planen.` : null,
					r.einzeln ? `Zwei einzelne Flüge (hin ${r.hinPreis} €, zurück ${r.rueckPreis} €), ${naechte} ${naechte === 1 ? 'Nacht' : 'Nächte'} vor Ort. Getrennt buchen, kein Schutz bei Ausfall des anderen Flugs`
						: `Hin und zurück auf einem Ticket, ${naechte} ${naechte === 1 ? 'Nacht' : 'Nächte'} vor Ort`,
					gabel ? `Rückflug ab ${r.rueck.from}: die Strecke von ${D.name} nach ${R.name} ist nicht im Preis, die planst du vor Ort` : null,
					an.vortag ? `Frühflug: Anreise nach ${r.hin.from} schon am Vorabend, Übernachtung nicht im Preis` : null,
					r.rueck.toIata !== r.hin.fromIata ? `Rückflug landet in ${r.rueck.to}, nicht am Abflughafen` : null,
					`Preis laut ${r.source}: ${r.baggage}`,
					r.hin.via.length || r.rueck.via.length ? `Umstieg hin: ${r.hin.via.join(', ') || 'keiner'}, zurück: ${r.rueck.via.join(', ') || 'keiner'}` : null,
					r.source === 'Kiwi.com' && [r.hin, r.rueck].some(x => new Set(x.legs.map(l => l.carrier)).size > 1) ? 'Kiwi kombiniert teils getrennte Tickets: bei Verspätung kein Anschlussschutz der Airline' : null,
					!heim ? 'Heimfahrt vom Flughafen nicht gefunden, bitte selbst planen' : null,
					extras.length ? `Zugfahrt ${p.deutschlandticket ? 'im Ausland ' : ''}nicht im Preis: Schätzung ca. ${extras.reduce((n, e) => n + e.lo, 0)}–${extras.reduce((n, e) => n + e.hi, 0)} €` : null,
					`${p.airportBufferMin} min Puffer vor Abflug eingeplant`].filter(Boolean)});
			if (extras.length) o.priceExtra = {lo: extras.reduce((n, e) => n + e.lo, 0), hi: extras.reduce((n, e) => n + e.hi, 0)};
			if (r.source !== 'Kiwi.com' && (p.baggage === 'koffer' || p.baggage === 'beides')) o.kofferExtra = kofferPauschale(r.hin, 2);
			const rReal = rueckSegs.filter(x => x.mode !== 'walk');
			if (r.einzeln) Object.assign(o.parts, {einzeln: true, hinPreis: r.hinPreis, rueckPreis: r.rueckPreis});
			o.rueck = {segments: rueckSegs, dep: rReal[0].dep, arr: rReal.at(-1).arr, day: berlinTag(rReal[0].dep), nights: naechte,
				durationMin: Math.round(minutesBetween(rReal[0].dep, rReal.at(-1).arr)), transfers: rReal.length - 1};
			out.push(o); kept++;
		} catch (e) { log('hin+rück', e.message); }
	}
	if (!list.length) out.errors.push(`Hin und zurück: Es wurde für ${fmtTag(von)}${bis !== von ? ` bis ${fmtTag(bis)}` : ''} mit ${nMin}–${nMax} Nächten nichts gefunden.`);
	else if (!kept) out.errors.push(`Hin und zurück: ${cands.length} Angebote gefunden, aber keine Anreise zum Flughafen rechtzeitig möglich.`);
}
/** Hin- und Rückflug als zwei einzelne Kiwi-Flüge kombinieren. Rückflug ab rTo (Ziel oder anderer Ort) zu irgendeinem Heimatflughafen. */
/** Rückflug-Tage für ein Abflug-Stück: aus den Nächten, begrenzt durch rtRueckVon/rtRueckBis. null = in diesem Stück nicht möglich. */
const wocheVon = (tag) => { const d = new Date(tag + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10); };
function rueckFenster(p, a, e, nMin, nMax) {
	let rv = addDays(a, nMin), rb = addDays(e, nMax);
	if (!p.rtRueckVon && !p.rtRueckBis) return {};
	if (p.rtRueckVon && p.rtRueckVon > rv) rv = p.rtRueckVon;
	if (p.rtRueckBis && p.rtRueckBis < rb) rb = p.rtRueckBis;
	return rv <= rb ? {rueckVon: rv, rueckBis: rb} : null;
}
async function einzelKombis(p, gruppen, to, rTo, stuecke, nMin, nMax, out, gabel = false) {
	const hin = [], rueck = [];
	const rStuecke = stuecke.map(([a, e]) => { const f = rueckFenster(p, a, e, nMin, nMax); return !f ? null : f.rueckVon ? [f.rueckVon, f.rueckBis] : [addDays(a, nMin), addDays(e, nMax)]; }).filter(Boolean);
	for (const [a, e] of stuecke.slice(0, 4)) for (const g of gruppen) {
		try { hin.push(...await kiwi.searchFlights(g, to, a, {bis: e, gepaeck: p.baggage, personen: Math.max(1, p.adults || 1)})); } catch (err) { out.errors.push(`Einzelflug hin: ${err.message}`); return []; }
	}
	for (const [a, e] of rStuecke.slice(0, 4)) for (const g of gruppen) {
		try { rueck.push(...await kiwi.searchFlights(rTo, g, a, {bis: e, gepaeck: p.baggage, personen: Math.max(1, p.adults || 1)})); } catch (err) { out.errors.push(`Einzelflug zurück: ${err.message}`); return []; }
	}
	const tag = (iso, tz) => new Date(berlinTag(iso, tz) + 'T12:00:00Z').getTime();
	const kombis = [];
	// Bei Rückflug ab anderem Ort: Flüge, die über das Hinflugziel zurückführen, sind Unsinn (dann gleich dort einsteigen)
	if (gabel) for (let i = rueck.length - 1; i >= 0; i--) if (rueck[i].legs.slice(1).some(l => to.includes(l.fromIata))) rueck.splice(i, 1);
	const H = hin.sort((a, b) => a.price - b.price).slice(0, 40), Rk = rueck.sort((a, b) => a.price - b.price).slice(0, 40);
	for (const h of H) for (const r of Rk) {
		const n = Math.round((tag(r.dep, r.depTz) - tag(h.arr, h.arrTz)) / 864e5);
		if (n < nMin || n > nMax || new Date(r.dep) <= new Date(h.arr)) continue;
		kombis.push({hin: h, rueck: r, price: h.price + r.price, hinPreis: Math.round(h.price), rueckPreis: Math.round(r.price), source: 'Kiwi.com', einzeln: true,
			bookingUrl: h.bookingUrl, bookingUrlRueck: r.bookingUrl, baggage: h.baggage, stand: aeltester(h.stand, r.stand)});
	}
	return kombis.sort((a, b) => a.price - b.price).slice(0, 40);
}
/** Google Flights rechnet Aufgabegepäck nicht ein: grobe Pauschale je Strecke, damit die Sortierung fair bleibt (Stand 2026). */
const kofferPauschale = (f, strecken) => {
	const lang = airportByIata(f.fromIata) && airportByIata(f.toIata) && haversineKm(airportByIata(f.fromIata), airportByIata(f.toIata)) > 2500;
	return {lo: (lang ? 60 : 25) * strecken, hi: (lang ? 100 : 60) * strecken};
};
/** Personenzahl in bekannte Buchungslinks schreiben (Flixbus, Skyscanner, bahn.de). */
const UEBERSICHT = {maxAlterMs: UEBERSICHT_MS};
export const personenLink = (url, n) => !url || n <= 1 ? url : url
	.replace(/([?&]adult=)1\b/, `$1${n}`).replace(/([?&]adultsv2=)1\b/, `$1${n}`)
	.replace(/(r=13%3A\d+%3A[A-Z_0-9]+%3A)1\b/, `$1${n}`)
	.replace(/^(https:\/\/www\.google\.com\/travel\/flights\?q=[^&]*)/, (m) => m + encodeURIComponent(` für ${n} Erwachsene`));
const euroText = (n) => `${Number(n).toFixed(2).replace('.', ',')} €`;
const fmtTag = (iso) => iso.split('-').reverse().slice(0, 2).join('.') + '.';

/** Zwischenstopp-Suche für Fernreisen: Billigflug zu einem großen Umsteigeflughafen + Langstrecke von dort, am selben Tag oder mit einer Nacht dazwischen. */
async function planStopover(O, D, day, p, out, from, to, start) {
	const hubs = (p.stopoverHubs?.length ? p.stopoverHubs : ['MAD', 'BCN', 'LIS']).filter(h => !to.includes(h) && !from.includes(h));
	const naechte = p.stopoverMaxNights ?? 1;
	const minUmstieg = p.selfTransferMin ?? 180;
	let hi = 0;
	for (const H of hubs) {
		p.onProgress?.(`Zwischenstopp über ${H}`, {phase: 'flug', done: ++hi, total: hubs.length + 1, from, to: [H]});
		const errs = [];
		const zubringer = (await flugListe(p, from, [H], day, errs, {sparen: true})).sort((a, b) => a.price - b.price).slice(0, 6);
		if (!zubringer.length) continue;
		const lang = [];
		for (let n = 0; n <= naechte; n++) lang.push(...(await flugListe(p, [H], to, addDays(day, n), errs, {sparen: true})).map(f => ({...f, n})));
		const kombis = [];
		for (const z of zubringer) for (const l of lang) {
			const pause = minutesBetween(z.arr, l.dep);
			const nacht = l.n > 0;
			if (pause < minUmstieg || (!nacht && pause > 16 * 60) || (nacht && pause > 40 * 60)) continue;
			kombis.push({z, l, nacht, preis: z.price + l.price});
		}
		kombis.sort((a, b) => a.preis - b.preis);
		// je Hub: die zwei günstigsten ohne und die zwei günstigsten mit Nacht
		const wahl = [...kombis.filter(k => !k.nacht).slice(0, 2), ...kombis.filter(k => k.nacht).slice(0, 2)];
		for (const k of wahl) {
			if (p.maxPrice != null && k.preis > p.maxPrice) continue;
			const o = await flugOption(p, O, D, day, start, [k.z, k.l], {nacht: k.nacht});
			if (o) out.push(o);
		}
	}
}

/**
 * Hauptfunktion.
 * @param {object} q {origin, destination, days: ['2027-05-14', ...], ...Optionen aus DEFAULTS}
 */
/** Preiskalender: billigster Flug je Tag eines Monats, über alle Flughäfen im Umkreis.
 *  Quellen kostenlos: Kiwi (live, wochenweise abgefragt) und der Aviasales-Zwischenspeicher (Travelpayouts). */
/** Koordinaten für die Preiskarte, auf rund 100 m gerundet. Ohne Koordinaten fehlt das Ziel nur auf der Karte. */
const punkt = (o) => Number.isFinite(o?.lat) && Number.isFinite(o?.lon) ? {lat: Math.round(o.lat * 1000) / 1000, lon: Math.round(o.lon * 1000) / 1000} : {};
const NAH_KM = 100; // Luftlinie, bis zu der ein Flixbus-Ziel in Deutschland als „nah“ gilt
const WOHIN_MAX_KM = 300; // „Wohin?“ mit Flug: Abflughäfen höchstens so weit vom Start
/* ---------- Fähren ab deutschen Häfen (Ferryhopper, nur Suche) ---------- */
// Häfen mit Koordinaten des Terminals, damit Transitous die Anreise mit dem D-Ticket bzw. die Weiterfahrt findet
const HAFEN = {
	Kiel: {name: 'Kiel Schwedenkai', lat: 54.3166, lon: 10.1365, inland: true}, KielOslo: {name: 'Kiel Norwegenkai', lat: 54.3305, lon: 10.1480, inland: true},
	Rostock: {name: 'Rostock Fährterminal', lat: 54.1525, lon: 12.1035, inland: true}, Travemünde: {name: 'Travemünde Skandinavienkai', lat: 53.9695, lon: 10.8640, inland: true},
	Göteborg: {name: 'Göteborg Stena Terminal', lat: 57.7037, lon: 11.9560}, Oslo: {name: 'Oslo Color Line Terminal', lat: 59.9033, lon: 10.7395},
	Trelleborg: {name: 'Trelleborg Hamn', lat: 55.3700, lon: 13.1560}, Malmö: {name: 'Malmö Hamn', lat: 55.6165, lon: 12.9880},
	Helsinki: {name: 'Helsinki Vuosaari', lat: 60.2090, lon: 25.1890}, Klaipėda: {name: 'Klaipėda Fährterminal', lat: 55.6600, lon: 21.1420},
	Liepāja: {name: 'Liepāja Hafen', lat: 56.5270, lon: 21.0060}, Gedser: {name: 'Gedser Færgehavn', lat: 54.5740, lon: 11.9265},
};
// Zielland -> Fährstrecken [Abfahrtshafen, Ankunftshafen, Name des Abfahrtshafens für die Ferryhopper-Suche]
const FAEHR_STRECKEN = {
	SE: [['Kiel', 'Göteborg'], ['Rostock', 'Trelleborg'], ['Travemünde', 'Trelleborg'], ['Travemünde', 'Malmö']],
	NO: [['KielOslo', 'Oslo', 'Kiel']],
	FI: [['Travemünde', 'Helsinki']],
	LT: [['Kiel', 'Klaipėda']],
	LV: [['Travemünde', 'Liepāja']],
	DK: [['Rostock', 'Gedser']],
};
const FAEHR_BAHN = {SE: 'SJ', NO: 'VY', FI: 'VR', DK: 'DSB'}; // sonst allgemeiner Satz
async function planFaehre(O, D, day, p, out) {
	const land = landCode(D), strecken = FAEHR_STRECKEN[land];
	if (!strecken || landCode(O) !== 'DE' || p.faehren === false) return;
	const start = berlinDate(day, p.earliest || '00:00');
	const gefunden = [];
	for (const [ab, an, suchName] of strecken) {
		pruefeAbbruch();
		let liste;
		try { liste = await fh.faehren(suchName || ab, an, day); } catch (e) { out.errors.push(`Fähre ${suchName || ab}–${an}: ${e.message}`); continue; }
		for (const f of liste.slice(0, 2)) gefunden.push({ab, an, f});
	}
	gefunden.sort((a, b) => a.f.price - b.f.price);
	let n = 0;
	for (const {ab, an, f} of gefunden) {
		if (n >= 3) break;
		const hafen = HAFEN[ab], ziel = HAFEN[an], dep = new Date(f.segments[0].dep), arr = new Date(f.segments.at(-1).arr);
		if (dep < start) continue;
		try {
			// Spätestens 45 Minuten vor Abfahrt am Hafen (Check-in)
			const latest = addMinutes(dep.toISOString(), -45);
			let ohneFahrplan = false;
			const acc = await dtAccess(p, O, hafen, latest, start).catch(e => { if (fahrplanFehlt(e)) { ohneFahrplan = true; return null; } throw e; });
			if (!acc && !ohneFahrplan) { log('fähre: keine Anreise', hafen.name, latest); continue; }
			const anreise = acc ? db.toSegments(acc, {ticket: p.deutschlandticket ? 'D-Ticket' : 'DB-Ticket'}) : geschaetzteZugfahrt(p, O, hafen, {ankunft: latest, inland: true}).segs;
			const faehrSegs = f.segments.map(x => ({mode: 'ferry', line: `Fähre ${x.firma.replace(/\b(\p{L})(\p{L}*)/gu, (m, a, b) => /[AEIOUÄÖÜY]/i.test(m) ? a + b.toLowerCase() : m)}`, from: hafen.name, to: ziel.name, dep: x.dep, arr: x.arr, ticket: 'Auslandsticket Fähre'}));
			let weiter = {segs: [], extra: null};
			if (haversineKm(ziel, D) > 3) {
				weiter = await zugVomFlughafen(p, ziel, D, new Date(arr.getTime() + 30 * 60e3)).catch(e => fahrplanFehlt(e) ? null : Promise.reject(e))
					|| (haversineKm(ziel, D) < 150 ? {...geschaetzteZugfahrt(p, ziel, D, {abfahrt: new Date(arr.getTime() + 30 * 60e3).toISOString()}), fehlt: true} : null);
				if (!weiter) { log('fähre: keine Weiterfahrt', ziel.name); continue; }
			}
			const link = await fh.buchungslink(f.id);
			const o = option({kind: 'faehre', day, price: f.price, priceSource: 'Ferryhopper', preisStand: f.stand,
				segments: [...anreise, ...faehrSegs, ...weiter.segs],
				links: [...(link ? [{label: 'Fähre bei Ferryhopper buchen', url: link}] : [])],
				notes: [`Fähre ${f.segments[0].firma}: ab ${f.price.toLocaleString('de-DE')} € (${f.platz}, 1 Person ohne Fahrzeug, Richtwert laut Ferryhopper)`,
					acc ? null : 'Anreise zum Hafen geschätzt: für diesen Tag gibt es noch keine Fahrpläne.',
					weiter.segs.length ? `Weiterfahrt vom Hafen${weiter.fehlt || weiter.geschaetzt ? ' geschätzt' : ''}${weiter.extra ? `: Zugticket ca. ${weiter.extra.lo}–${weiter.extra.hi} €` : ''}` : null].filter(Boolean)});
			// Zug ab dem Hafen nach den Tarifen des Landes schätzen (die deutsche Schätzung, ggf. mit bahn.de-Preisen geeicht, passt dort nicht)
			const fernZug = weiter.segs.filter(x => x.mode !== 'walk' && x.ticket !== 'D-Ticket');
			if (fernZug.length && !weiter.fehlt) {
				const km = haversineKm(ziel, D);
				weiter.extra = km < 30 ? nahEstimate(km) : auslandSchaetzung({bahn: FAEHR_BAHN[land]}, km);
			}
			// Späte Ankunft am Hafen und erster Zug erst am Morgen: sagen, wie lange man wartet
			const ersterWeiter = weiter.segs.find(x => x.mode !== 'walk');
			const warten = ersterWeiter ? Math.round((new Date(ersterWeiter.dep) - arr) / 60e3) : 0;
			if (warten > 240) o.notes.push(`Nach der Ankunft ${Math.floor(warten / 60)} h ${String(warten % 60).padStart(2, '0')} min Wartezeit in ${ziel.name.split(' ')[0]} bis zum ersten Zug, eine Übernachtung dort einplanen.`);
			if (weiter.extra) o.priceExtra = weiter.extra; // wie bei Flügen: Zug im Ausland als Spanne, zählt im Gesamtpreis mit
			out.push(o);
			n++;
		} catch (e) { if (istAbgebrochen()) throw e; log('fähre', e.message); }
	}
}

/** ISO-Land eines Orts (Flughafen-Ziel oder Bahnhof), für die Hinweise des Auswärtigen Amts. */
function landCode(o) {
	if (!o) return null;
	if (o.country) return o.country;
	const l = o.id ? landVon(o.id)[0] : 'XX';
	if (l !== 'XX') return l;
	// Ort ohne bekannte Bahnhofsnummer (z. B. Göteborg aus der Ortssuche): Land des nächsten Flughafens bis 120 km
	if (!Number.isFinite(o.lat) || !Number.isFinite(o.lon)) return null;
	let best = null, bestKm = 120;
	for (const a of AIRPORT_LIST) { const km = haversineKm(o, a); if (km < bestKm) { bestKm = km; best = a; } }
	return best?.country || null;
}
/** „Wohin für X €?“: günstigste Ziele ab den Flughäfen im Umkreis, im Zeitraum, optional hin und zurück. Kostenlos über Kiwi. */
export async function wohin(q) {
	const p = {...DEFAULTS, ...q};
	if (!p.origin) throw new Error('Bitte einen Startort angeben');
	if (p.contact) T.setContact?.(p.contact);
	const O = await resolvePlace(p.origin, p);
	if (p.art === 'dticket') return wohinDticket(p, O);
	if (p.art === 'bus') return wohinBus(p, O);
	// Nur Flughäfen, die man vom Start aus gut erreicht (höchstens WOHIN_MAX_KM Luftlinie): Bei „Abfahrt aus Ländern“ stünden
	// sonst Wien oder Luxemburg mit 18 € oben, obwohl die Anreise dorthin viel mehr kostet und nicht im Preis steckt
	const nah = (i) => { const a = airportByIata(i); return !a || haversineKm(O, a) <= (p.airportRadiusFernKm ?? WOHIN_MAX_KM); };
	const from = abflughaefen(p, O, true).filter(i => p.airportsFrom?.length || nah(i)).slice(0, 10);
	if (!from.length) throw new Error('Keine Flughäfen im Umkreis gefunden');
	const heute = berlinTag(new Date().toISOString());
	let von = p.von || heute, bis = p.bis || addDays(von, 30);
	if (von < heute) von = heute;
	if (bis < von) bis = von;
	const rt = !!p.roundTrip, nMin = rt ? Math.max(0, p.rtNightsMin ?? 3) : null, nMax = rt ? Math.max(nMin, p.rtNightsMax ?? 7) : null;
	// Kiwi nennt je Anfrage nur 15 Städte. Für die Karte fragt „Überallhin“ deshalb zusätzlich nach Regionen, die Fernziele nur bei passendem Höchstpreis
	const region = String(p.region || 'anywhere');
	// (immer ein Land je Anfrage: „ES,PT“ zusammen versteht Kiwi falsch und schickt Ziele in Tunesien)
	const ziele = region === 'anywhere' ? ['anywhere', 'ES', 'IT', 'GR', ...(!p.budget || p.budget >= 250 ? ['Asia', 'Africa'] : ['GB'])]
		: region === 'Europe' ? ['Europe', 'ES', 'IT', 'GR', 'GB']
		: region.split(',').map(x => x.trim()).filter(Boolean).slice(0, 4);
	const errors = [];
	const alle = (await Promise.all(ziele.map(z => kiwi.searchAnywhere(from, z, {von, bis, nMin, nMax, budget: p.budget, gepaeck: p.baggage, personen: Math.max(1, p.adults || 1), frische: UEBERSICHT})
		.catch(e => { errors.push(`Kiwi: ${e.message}`); return []; })))).flat();
	// Kiwi liefert bei Länderzielen auch Flüge von anderen Flughäfen; Ziele in der Nähe des Starts (z. B. Köln ab Dortmund) sind keine Flugreise
	const abSet = new Set(from);
	const zielOk = (t) => abSet.has(t.hin.fromIata) && (() => { const a = airportByIata(t.iata); return !a || haversineKm(O, a) >= 150; })();
	const best = new Map();
	for (const t of alle.filter(zielOk)) if (!best.has(t.stadt) || best.get(t.stadt).price > t.price) best.set(t.stadt, t);
	const liste = [...best.values()].filter(t => !p.budget || t.price <= p.budget).sort((a, b) => a.price - b.price).map(t => ({
		stadt: t.stadt, land: t.land, iata: t.iata, ...punkt(airportByIata(t.iata)), price: Math.round(t.price), from: t.hin.fromIata, fromOrt: flughafenOrt(t.hin.fromIata), day: berlinTag(t.hin.dep, t.hin.depTz),
		back: t.rueck ? berlinTag(t.rueck.dep, t.rueck.depTz) : null, umstiege: t.hin.transfers, dauerMin: Math.round(minutesBetween(t.hin.dep, t.hin.arr)),
		bookingUrl: t.bookingUrl, baggage: t.baggage,
		skyscanner: personenLink(skyscannerLink(t.hin.fromIata, t.iata, berlinTag(t.hin.dep, t.hin.depTz), t.rueck ? berlinTag(t.rueck.dep, t.rueck.depTz) : null), Math.max(1, p.adults || 1))}));
	return {origin: O.name, start: punkt(O), from, fromOrte: from.map(flughafenOrt), von, bis, roundTrip: rt, nMin, nMax, ziele: liste, errors, stand: aeltester(alle.map(t => t.stand)) || new Date().toISOString()};
}

/** „Wohin?“ nur mit dem Deutschlandticket: alle Städte, die mit Regionalzügen in maxMin Minuten erreichbar sind (0 €). */
async function wohinDticket(p, O) {
	const heute = berlinTag(new Date().toISOString());
	const tag = p.von && p.von >= heute ? p.von : addDays(heute, 1);
	const maxMin = Math.max(60, Math.min(480, Number(p.maxMin) || 300));
	let ab = /^\d{2}:\d{2}$/.test(p.wohinAb || '') ? p.wohinAb : '08:00';
	// Heute: nicht vor der aktuellen Uhrzeit losfahren (auf 15 Minuten aufgerundet; ein Abfragefenster je Viertelstunde)
	if (tag === heute) { const z = new Date(Math.ceil(Date.now() / 900e3) * 900e3).toLocaleTimeString('de-DE', {timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hour12: false}); if (z > ab) ab = z; }
	const halte = await T.erreichbar({lat: O.lat, lon: O.lon}, berlinDate(tag, ab), maxMin);
	// Halte in ein Raster legen, dann je bekanntem Bahnhof den nächsten Halt (≤ 400 m) suchen
	const raster = new Map(), zelle = (lat, lon) => `${Math.round(lat * 50)}|${Math.round(lon * 50)}`;
	for (const h of halte) { const k = zelle(h.lat, h.lon); if (!raster.has(k)) raster.set(k, []); raster.get(k).push(h); }
	const naechster = (st) => {
		let best = null;
		for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const h of raster.get(`${Math.round(st.lat * 50) + a}|${Math.round(st.lon * 50) + b}`) || []) {
			const km = haversineKm(st, h);
			if (km <= 0.4 && (!best || h.min < best.min)) best = h;
		}
		return best;
	};
	const staedte = new Map();
	for (const st of STATIONS) {
		const grenze = !String(st.id).startsWith('80') && T.dticketBahnhof(st.id, st.name);
		if ((!grenze && (!st.w || st.w < 20)) || !T.dticketBahnhof(st.id, st.name) || haversineKm(O, st) < 25) continue;
		const h = naechster(st);
		if (!h) continue;
		const stadt = stadtVon(st.name);
		const alt = staedte.get(stadt);
		// Hauptbahnhof bevorzugen, außer ein anderer Bahnhof der Stadt ist deutlich schneller erreicht
		if (!alt || h.min < alt.dauerMin - 20 || ((st.w || 0) > (alt.sw || 0) && h.min <= alt.dauerMin + 20))
			staedte.set(stadt, {stadt, land: landVon(st.id)[1], bahnhof: st.name, sw: st.w || 0, w: grenze ? 1e9 : Math.max(st.w || 0, alt?.w || 0), grenze, ...punkt(st), dauerMin: h.min, umstiege: Math.max(0, (h.k || 1) - 1), ankunft: h.an, km: Math.round(haversineKm(O, st))});
	}
	const liste = [...staedte.values()].sort((a, b) => b.w - a.w).slice(0, Number(p.maxZiele) || 40)
		.sort((a, b) => a.dauerMin - b.dauerMin)
		.map(({w, sw, ...z}) => ({...z, price: 0, day: tag, art: 'dticket'}));
	return {art: 'dticket', origin: O.name, start: punkt(O), from: [O.name], von: tag, bis: tag, maxMin, ab, ziele: liste, errors: [], stand: new Date().toISOString()};
}

/** Flixbus-Ziele nach Preis, die nahen am Ende. Nahe deutsche Ziele kosten mit dem Deutschlandticket nichts extra, sie nehmen den anderen keinen Platz weg. */
export function busZiele(r, O, p) {
	const alle = r.filter(z => z.min != null && (!p.budget || z.min <= p.budget)).sort((a, b) => a.min - b.min || b.beliebt - a.beliebt)
		.map(z => { const km = z.lat != null ? Math.round(haversineKm(O, z)) : null; return {...z, km, nah: !!p.deutschlandticket && km != null && km <= NAH_KM && String(z.land).toUpperCase() === 'DE'}; });
	return [...alle.filter(z => !z.nah).slice(0, 60), ...alle.filter(z => z.nah).slice(0, 30)];
}

/** „Wohin?“ mit Flixbus: alle Ziele ab der Stadt mit Richtpreis (Mindestpreis laut Flixbus, ohne festes Datum). */
async function wohinBus(p, O) {
	const fc = await flix.findCity(cityOf(O.name));
	if (!fc) throw new Error('Flixbus kennt diesen Startort nicht');
	const r = await flix.reachable(fc.id);
	const heute = berlinTag(new Date().toISOString());
	const tag = p.von && p.von >= heute ? p.von : addDays(heute, 1);
	const personen = Math.max(1, p.adults || 1);
	const liste = busZiele(r, O, p)
		.map(z => ({stadt: z.name, land: landName(z.land), ...punkt(z), km: z.km, nah: z.nah, price: Math.round(z.min * 100) / 100, schnitt: z.avg, dauerMin: z.dauerMin, from: fc.name, art: 'bus', richtpreis: true,
			day: tag, link: personenLink(flixLink(fc.id, z.uuid, tag), personen)}));
	return {art: 'bus', origin: O.name, start: punkt(O), from: [fc.name], ziele: liste, errors: [], stand: r[0]?.stand || new Date().toISOString()};
}

/** Preisalarm: aktuellen Tiefstpreis für eine gespeicherte Suche holen, nur aus kostenlosen Quellen (Kiwi, Flixbus). */
export async function alarmPreis(a, basis = {}) {
	const p = {...DEFAULTS, ...basis, ...a};
	if (p.contact) T.setContact?.(p.contact);
	const [O, D] = await Promise.all([resolvePlace(a.origin, p), resolvePlace(a.destination, p)]);
	const heute = berlinTag(new Date().toISOString());
	const von = a.von < heute ? heute : a.von, bis = a.bis && a.bis >= von ? a.bis : von;
	if (a.art === 'bus') {
		const [fc, tc] = await Promise.all([flix.findCity(cityOf(O.name)), flix.findCity(cityOf(D.name))]);
		if (!fc || !tc) throw new Error('Flixbus kennt diese Strecke nicht');
		let best = null;
		for (let d = von, n = 0; d <= bis && n < 14; d = addDays(d, 1), n++) {
			for (const t of await flix.searchTrips(fc, tc, d, Math.max(1, p.adults || 1))) if (!best || t.price < best.preis) best = {preis: Math.round(t.price * 100) / 100, tag: d, info: `${t.from} → ${t.to}, ${fmtTag(d)}, laut Flixbus`, url: personenLink(flixLink(fc.id, tc.id, d), Math.max(1, p.adults || 1))};
		}
		return best;
	}
	const from = abflughaefen(p, O, istFernreise(O, D)).slice(0, 8), to = zielflughaefen(p, D, {nurLand: true}).slice(0, 4);
	if (!from.length || !to.length) throw new Error('Keine Flughäfen gefunden');
	if (a.roundTrip) {
		const l = await kiwi.searchRoundTrips(from, to, {von, bis, nMin: a.nMin ?? 7, nMax: a.nMax ?? 14, gepaeck: p.baggage, personen: Math.max(1, p.adults || 1)});
		const r = l.sort((x, y) => x.price - y.price)[0];
		return r ? {preis: Math.round(r.price), tag: berlinTag(r.hin.dep, r.hin.depTz), info: `${r.hin.fromIata} ⇄ ${r.hin.toIata}, ${fmtTag(berlinTag(r.hin.dep, r.hin.depTz))}–${fmtTag(berlinTag(r.rueck.dep, r.rueck.depTz))}, laut Kiwi.com`, url: r.bookingUrl} : null;
	}
	const l = await kiwi.searchFlights(from, to, von, {bis, gepaeck: p.baggage, personen: Math.max(1, p.adults || 1)});
	const r = l.sort((x, y) => x.price - y.price)[0];
	return r ? {preis: Math.round(r.price), tag: berlinTag(r.dep, r.depTz), info: `${r.fromIata} → ${r.toIata}, ${fmtTag(berlinTag(r.dep, r.depTz))}, laut Kiwi.com`, url: r.bookingUrl} : null;
}

/** Flixbus-Preiskalender: billigster Bus je Tag zwischen Start- und Zielstadt (eine Abfrage pro Tag, Antworten bis 3 h gemerkt, stand nennt die älteste). */
export async function buskalender(q) {
	const p = {...DEFAULTS, ...q};
	if (!p.origin || !p.destination || !/^\d{4}-\d{2}$/.test(p.monat || '')) throw new Error('Start, Ziel und Monat (YYYY-MM) sind Pflicht');
	if (p.contact) T.setContact?.(p.contact);
	const [O, D] = await Promise.all([resolvePlace(p.origin, p), resolvePlace(p.destination, p)]);
	const [fc, tc] = await Promise.all([flix.findCity(cityOf(O.name)), flix.findCity(cityOf(D.name))]);
	if (!fc || !tc || fc.id === tc.id) throw new Error(`Flixbus kennt keine Verbindung ${cityOf(O.name)} → ${cityOf(D.name)}`);
	const [y, m] = p.monat.split('-').map(Number);
	const heute = berlinTag(new Date().toISOString());
	const letzter = `${p.monat}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
	const tage = [], errors = [], staende = [];
	for (let d = p.monat + '-01' < heute ? heute : p.monat + '-01'; d <= letzter; d = addDays(d, 1)) {
		try {
			const t = (await flix.searchTrips(fc, tc, d, Math.max(1, p.adults || 1), UEBERSICHT)).filter(x => berlinTag(x.dep) === d).sort((a, b) => a.price - b.price)[0];
			if (t) staende.push(t.stand);
			if (t) tage.push({day: d, price: Math.round(t.price * 100) / 100, from: t.from, to: t.to, quelle: 'Flixbus', dep: t.dep, umstiege: t.transfers});
		} catch (e) { errors.push(`Flixbus: ${e.message}`); break; }
	}
	return {art: 'bus', origin: O.name, destination: D.name, monat: p.monat, from: [fc.name], to: [tc.name], roundTrip: false, tage, errors, stand: aeltester(staende) || new Date().toISOString()};
}

export async function preiskalender(q) {
	const p = {...DEFAULTS, ...q};
	if (!p.origin || !p.destination || !/^\d{4}-\d{2}$/.test(p.monat || '')) throw new Error('Start, Ziel und Monat (YYYY-MM) sind Pflicht');
	if (p.contact) T.setContact?.(p.contact);
	const [O, D] = await Promise.all([resolvePlace(p.origin, p), resolvePlace(p.destination, p)]);
	const fern = istFernreise(O, D);
	const from = abflughaefen(p, O, fern), to = zielflughaefen(p, D, {nurLand: true}).slice(0, 4);
	if (!from.length || !to.length) throw new Error('Keine Flughäfen im Umkreis gefunden');
	const [y, m] = p.monat.split('-').map(Number);
	const heute = berlinTag(new Date().toISOString());
	const erster = p.monat + '-01' < heute ? heute : p.monat + '-01';
	const letzter = `${p.monat}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
	const rt = !!p.roundTrip, nMin = Math.max(0, p.rtNightsMin ?? 7), nMax = Math.max(nMin, p.rtNightsMax ?? 21);
	const tage = new Map(), errors = [], staende = [];
	const setze = (day, price, a, b, quelle, back = null) => {
		if (!day || day < erster || day > letzter || !(price > 0)) return;
		const c = tage.get(day);
		if (!c || price < c.price) tage.set(day, {day, price: Math.round(price), from: a, to: b, fromOrt: flughafenOrt(a), toOrt: flughafenOrt(b), quelle, back});
	};
	if (erster > letzter) return {origin: O.name, destination: D.name, monat: p.monat, from, to, fromOrte: from.map(flughafenOrt), tage: [], errors: ['Dieser Monat liegt in der Vergangenheit.']};
	// 1) Aviasales-Zwischenspeicher: viele Tage auf einmal, kostenlos
	if (tp.travelpayoutsEnabled?.()) {
		const naechte = (t) => Math.round((new Date(t.backDay + 'T12:00:00Z') - new Date(t.day + 'T12:00:00Z')) / 864e5);
		outer: for (const a of from.slice(0, 6)) for (const b of to.slice(0, 2)) {
			for (const rm of rt ? [p.monat, addDays(p.monat + '-28', 7).slice(0, 7)] : [null]) {
				try {
					for (const t of await tp.cheapestDates(a, b, p.monat, {limit: 30, returnAt: rm})) {
						if (rt && (!t.backDay || naechte(t) < nMin || naechte(t) > nMax)) continue;
						setze(t.day, t.price, t.from, t.to, 'Aviasales-Zwischenspeicher', t.backDay);
					}
				} catch (e) { errors.push(e.message); break outer; }
			}
		}
	}
	// 2) Kiwi live, wochenweise (je Abfrage nur eine Auswahl an Tagen)
	const gruppen = from.length > 8 ? [from.slice(0, 8), from.slice(8)] : [from];
	for (let a = erster; a <= letzter; a = addDays(a, 7)) {
		const e = addDays(a, 6) < letzter ? addDays(a, 6) : letzter;
		p.onProgress?.(`Kiwi ${fmtTag(a)}–${fmtTag(e)}`);
		for (const g of gruppen) {
			try {
				if (rt) for (const r of await kiwi.searchRoundTrips(g, to, {von: a, bis: e, nMin, nMax, gepaeck: p.baggage, personen: Math.max(1, p.adults || 1), frische: UEBERSICHT})) {
					staende.push(r.stand);
					setze(berlinTag(r.hin.dep, r.hin.depTz), r.price, r.hin.fromIata, r.hin.toIata, 'Kiwi.com', berlinTag(r.rueck.dep, r.rueck.depTz));
				} else for (const f of await kiwi.searchFlights(g, to, a, {gepaeck: p.baggage, personen: Math.max(1, p.adults || 1), bis: e, frische: UEBERSICHT})) {
					staende.push(f.stand);
					setze(berlinTag(f.dep, f.depTz), f.price, f.fromIata, f.toIata, 'Kiwi.com');
				}
			} catch (err) { errors.push(`Kiwi: ${err.message}`); }
		}
	}
	return {origin: O.name, destination: D.name, monat: p.monat, from, to, fromOrte: from.map(flughafenOrt), toOrte: to.map(flughafenOrt), roundTrip: rt, aviasales: !!tp.travelpayoutsEnabled?.(), tage: [...tage.values()].sort((a, b) => a.day < b.day ? -1 : 1),
		errors: [...new Set(errors)], stand: aeltester(staende) || new Date().toISOString()};
}

/** Gepäck „alle“: Flüge einmal je Variante suchen (Kiwi kostenlos, Google nur für die Variante ohne Gepäck) und markieren. */
export const GEPAECK_VARIANTEN = ['klein', 'hand', 'koffer'];
async function jeGepaeck(p, out, fn) {
	if (p.baggage !== 'alle') return fn(p);
	for (const g of GEPAECK_VARIANTEN) {
		const vor = out.length;
		const pv = g === 'klein' ? {...p, baggage: g}
			: {...p, baggage: g, flightSource: 'kiwi', stopoverSearch: false, googleCheckTop: 0}; // keine zusätzlichen SerpApi-Suchen
		await fn(pv);
		for (let i = vor; i < out.length; i++) if (out[i].kind === 'flug') out[i].gepaeck = g;
	}
}

/** Kurze Strecke (z. B. Dortmund–Köln): Umstiegsbahnhöfe weiter weg als ein Bruchteil der Strecke bringen nichts, kosten aber viele Abfragen. */
export function kurzstrecke(p, O, D) {
	const km = haversineKm(O, D), grenze = p.kurzstreckeKm ?? 150;
	if (!grenze || km > grenze) return false;
	const r = Math.max(20, Math.round(km * 0.4));
	p.originRadiusKm = Math.min(p.originRadiusKm ?? r, r);
	p.destRadiusKm = Math.min(p.destRadiusKm ?? r, r);
	p.maxOriginHubs = Math.min(p.maxOriginHubs ?? 2, 2);
	p.maxDestHubs = Math.min(p.maxDestHubs ?? 2, 2);
	p.maxBusOriginCities = Math.min(p.maxBusOriginCities ?? 3, 3);
	p.maxBusDestCities = Math.min(p.maxBusDestCities ?? 2, 2);
	p.busRadiusKm = Math.min(p.busRadiusKm ?? r, r);
	return true;
}

/** Gleiche Fehler aus mehreren Teilen (Bahn, Nachtzug, Fernbus …) zu einer Meldung zusammenfassen. */
export function fehlerBuendeln(errors = []) {
	const gruppen = new Map(), rest = [];
	for (const e of errors) {
		const m = /^([^:]{1,40}): (.+)$/.exec(e);
		if (!m) { rest.push(e); continue; }
		const text = freundlicherFehler(m[2].replace(/^Flüge \d{4}-\d{2}-\d{2}: /, ''));
		if (!gruppen.has(text)) gruppen.set(text, []);
		if (!gruppen.get(text).includes(m[1])) gruppen.get(text).push(m[1]);
	}
	return [...new Set([...rest, ...[...gruppen].map(([text, teile]) => teile.length > 1 ? `${teile.join(', ')}: ${text}` : `${teile[0]}: ${text}`)])];
}

/** Start- und Zielflughäfen wie bei der normalen Suche (für die Suche über einen langen Zeitraum). */
export async function flughaefenFuer(q) {
	const p = {...DEFAULTS, ...q};
	if (p.contact) T.setContact?.(p.contact);
	const [O, D] = await Promise.all([resolvePlace(p.origin, p), resolvePlace(p.destination, p)]);
	const fern = istFernreise(O, D);
	return {O, D, from: abflughaefen(p, O, fern), to: zielflughaefen(p, D)};
}
export async function plan(q) {
	const p = {...DEFAULTS, ...q};
	if (p.maxDurationMin == null && p.maxDurationHours != null) p.maxDurationMin = Math.round(p.maxDurationHours * 60);
	if (!p.days?.length && p.roundTrip && (p.rtFrom || p.rtMonth)) p.days = [p.rtFrom || p.rtMonth + '-01'];
	if (!p.origin || !p.destination || !p.days?.length) throw new Error('Start, Ziel und mindestens ein Reisetag sind Pflicht (--from, --to, --days)');
	if (p.contact) T.setContact?.(p.contact);
	flights.setMonthlyLimit?.(p.maxFlightSearchesPerMonth);
	// Schulferien für die Bahn-Schätzung (einmal je Jahr, zwischengespeichert; ohne Netz einfach ohne)
	if (!process.env.REISE_DEMO) await Promise.all([...new Set(p.days.map(d => Number(d.slice(0, 4))))].map(ferienLaden));
	const [O, D] = await Promise.all([resolvePlace(p.origin, p), resolvePlace(p.destination, p)]);
	const out = [];
	out.errors = [];
	p.onProgress?.(`Suche ${O.name} → ${D.name}`, {phase: 'start', origin: O.name, destination: D.name, days: p.days, modes: p.modes});
	const fern = istFernreise(O, D);
	kurzstrecke(p, O, D);
	if (p.roundTrip) {
		if (!p.modes.includes('flight')) throw new Error('Hin und zurück gibt es bisher nur für Flüge: bitte „Flug“ anwählen.');
		if (p.modes.some(m => m !== 'flight')) out.errors.push('Hin und zurück gibt es bisher nur für Flüge, Bahn und Fernbus sind bei dieser Suche aus.');
		try { await jeGepaeck(p, out, (pv) => planRoundTrips(O, D, pv, out)); } catch (e) { out.errors.push(`Hin und zurück: ${e.message}`); }
	}
	for (const [dayIndex, day] of (p.roundTrip ? [] : p.days).entries()) {
		pruefeAbbruch();
		p.onProgress?.(`Reisetag ${day}`, {phase: 'tag', day, dayIndex, days: p.days.length});
		let hubs = {origHubs: [O], destHubs: [D]};
		// Fällt eine Quelle aus (z. B. DB blockt), zeigen wir trotzdem die anderen
		const safe = async (label, fn) => { try { return await fn(); } catch (e) { if (istAbgebrochen()) throw e; out.errors.push(`${label}: ${e.message}`); } };
		const rail = p.scheduleSource === 'db' ? planRail : planRailT;
		if (fern && dayIndex === 0 && p.modes.some(m => m !== 'flight')) out.errors.push(`${D.name} ist zu weit für Bahn und Fernbus: gesucht werden Flüge, mit Anreise zum Flughafen per Zug.`);
		// Flüge laufen parallel zu Bahn und Bus (Kiwi und Google warten aufs Netz, nicht auf den Fahrplandienst).
		// Kurze Strecken: Flüge nur, wenn nichts anderes gewählt ist (Dortmund–Köln mit 21 h über Madrid hilft niemandem)
		const zuKurz = !fern && p.modes.some(m => m !== 'flight') && haversineKm(O, D) < (p.minFlugKm ?? 250);
		if (zuKurz && dayIndex === 0 && p.modes.includes('flight')) out.errors.push(`Flüge nicht gesucht: ${Math.round(haversineKm(O, D))} km sind zum Fliegen zu kurz.`);
		// Ob es am Boden eine kurze Fahrt gibt, steht beim Start der Flugsuche noch nicht fest: bis 450 km rechnen wir damit (spart Google-Suchen)
		const bodenNah = !fern && p.modes.some(m => m !== 'flight') && haversineKm(O, D) < 450;
		// Teilergebnisse: nach jedem fertigen Teil der ganze bisherige Stand (nur wer zuhört, z. B. die Seite während der Suche)
		const laufend = new Set();
		const weitereTage = dayIndex < p.days.length - 1;
		const teil = () => { if (p.onTeil && !istAbgebrochen()) teilMelden(out, p, O, D, fern, [...laufend, ...(weitereTage ? ['tage'] : [])]); };
		const parallel = (name, pr) => { laufend.add(name); const q = pr.finally(() => { laufend.delete(name); teil(); }); q.catch(() => {}); return q; };
		const bahnTeil = async (name, label, fn) => { laufend.add(name); try { return await safe(label, fn); } finally { laufend.delete(name); } };
		const fluege = p.modes.includes('flight') && !zuKurz ? parallel('flug', safe('Flug', () => jeGepaeck({...p, bodenNah}, out, (pv) => planFlights(O, D, day, pv, out)))) : null;
		// Fernbus und FlixTrain laufen parallel zur Bahn: Die Umsteige-Bahnhöfe stehen ohne Abfrage fest (Umkreis), Flixbus wartet nicht auf Transitous
		// FlixTrain läuft bei „nur Bahn“ nebenbei mit: Fehler dort nicht als „Flixbus nicht erreichbar“ melden
		const still = (e) => { if (!busArt?.[2]?.nurFlixTrain || istAbgebrochen()) throw e; log('flixtrain', e.message); };
		const busArt = p.modes.includes('bus') ? ['bus', 'Fernbus', p] : p.modes.includes('rail') ? ['bus', 'FlixTrain', {...p, nurFlixTrain: true}] : null;
		const vorab = !fern && busArt && rail === planRailT ? await bahnHubsVorab(O, D, p) : null;
		const bus = vorab ? parallel('bus', safe(busArt[1], () => planBus(O, D, day, busArt[2], out, vorab.origHubs, vorab.destHubs).catch(still))) : null;
		if (p.modes.includes('rail') && !fern) laufend.add('bahn');
		p._teil = teil;
		if (p.modes.includes('rail') && !fern) { hubs = (await bahnTeil('bahn', 'Bahn', () => rail(O, D, day, p, out))) || hubs; teil(); }
		if (p.modes.includes('rail') && !fern) { await bahnTeil('nachtzug', 'Nachtzug', () => planNacht(O, D, day, p, out)); }
		if (p.modes.includes('rail') && FAEHR_STRECKEN[landCode(D)]) { await bahnTeil('faehre', 'Fähre', () => planFaehre(O, D, day, p, out)); teil(); }
		if (p.modes.includes('rail') && !fern && p.grenzbahnhof) { await bahnTeil('grenze', 'Ausland ab Grenzbahnhof', () => planGrenze(O, D, day, p, out, dayIndex)); teil(); }
		if (!vorab && busArt && !fern) await safe(busArt[1], () => planBus(O, D, day, busArt[2], out, hubs.origHubs, hubs.destHubs).catch(still));
		if (bus) await bus;
		if (fluege) await fluege;
	}
	const options = abschliessen(out, p, fern);
	return {query: p, origin: O, destination: D, zielLand: landCode(D), options, errors: fehlerBuendeln(out.errors), dbRequests: db.dbRequestCount(), transitousCalls: T.transitousCalls?.() ?? 0};
}


/** Letzte Schritte für die Trefferliste (auch für Teilergebnisse): Links, Mitreisende, Filter, Ausdünnen. Ändert die Optionen in out. */
function abschliessen(out, p, fern) {
	// Buchungslinks auf die Personenzahl stellen; bei Bahn-Verbindungen zusätzlich die Bestpreissuche von bahn.de anbieten
	const n = Math.max(1, Math.min(9, p.adults || 1));
	for (const o of out) {
		o.links = (o.links || []).flatMap(l => {
			const url = personenLink(l.url, n);
			const bahn = /bahn\.de\/buchung\/fahrplan/.test(url) && ['bahn', 'bahn-split'].includes(o.kind) && o.price == null;
			return bahn ? [{...l, url}, {label: 'Tagesbestpreise auf bahn.de (der Helfer übernimmt alle Preise)', url: url.replace('bp=false', 'bp=true')}] : [{...l, url}];
		});
	}
	// Echtzeit am Reisetag: ausgefallene Züge deutlich nennen (einmal, auch wenn ein Teilergebnis dieselbe Verbindung schon hatte)
	for (const o of out) {
		if (o.ausfall) continue;
		const aus = [...(o.segments || []), ...(o.rueck?.segments || [])].filter(x => x.ausfall);
		if (aus.length) { o.ausfall = true; o.notes = [`Fällt laut Echtzeit aus: ${[...new Set(aus.map(x => x.line))].join(', ')}. Bitte eine andere Verbindung nehmen.`, ...(o.notes || [])]; }
	}
	// Umstiege, bei denen der ankommende Zug laut DB-Statistik oft zu spät ist (nur der riskanteste wird genannt)
	for (const o of out) {
		if (o.umstiegsRisiko !== undefined) continue;
		const r = [...umstiegsRisiken(o.segments), ...umstiegsRisiken(o.rueck?.segments)].sort((a, b) => b.anteil - a.anteil)[0] || null;
		o.umstiegsRisiko = r;
		if (r) o.notes = [...(o.notes || []), `Umstieg in ${r.bahnhof}: nur ${r.min} min. Züge wie der ${r.linie.replace(/\s*\(\d+\)$/, '')} kommen dort bei ${r.anteil} % der Fahrten mehr als ${r.stufe} min zu spät (DB-Statistik, November 2026).`];
	}
	// Mitreisende ohne D-Ticket: Quer-durchs-Land-Ticket für die D-Ticket-Abschnitte (du selbst hast eins, also höchstens n − 1)
	mitreisendeEinrechnen(out, p);
	// Schon abgefahren (Suche für heute) oder erst nach Mitternacht am Folgetag: weglassen. Nachtzüge fahren am Reisetag ab und bleiben.
	const jetzt = Date.now() - 60e3;
	let options = out.filter(o => o.rueck || (new Date(o.dep).getTime() >= jetzt && berlinTag(o.dep) <= o.day));
	// Kurze Strecken (unter 1500 km): Flüge mit mehr als 6 h Warten zwischen zwei Flügen (Nacht am Flughafen) weglassen.
	// Gewollte Zwischenstopps (parts.stopover) bleiben.
	const langesWarten = (segs = []) => { const f = segs.filter(x => x.mode === 'flight'); return f.some((x, i) => i > 0 && minutesBetween(f[i - 1].arr, x.dep) > 360); };
	if (!fern) options = options.filter(o => o.kind !== 'flug' || o.parts?.stopover || !(langesWarten(o.segments) || langesWarten(o.rueck?.segments)));
	if (p.latestArrival) options = options.filter(o => new Date(o.arr) <= berlinDate(o.day, p.latestArrival));
	// Gegenstück: nichts vor der gewählten frühesten Abfahrt (z. B. „Zurück ab 15:00“; Demo-Daten und manche Dienste beachten die Uhrzeit nicht)
	if (p.earliest) options = options.filter(o => !o.dep || new Date(o.dep) >= berlinDate(o.day, p.earliest));
	return ausduennen(dedupe(options));
}
/** Teilergebnis: auf einer Kopie abschließen, damit das Endergebnis nichts doppelt bekommt (Links, Hinweise). */
function teilMelden(out, p, O, D, fern, offen) {
	try {
		const kopie = JSON.parse(JSON.stringify([...out, ...(p._vorschau || [])]));
		kopie.errors = [...out.errors];
		p.onTeil({origin: O, destination: D, options: abschliessen(kopie, p, fern), errors: fehlerBuendeln(kopie.errors)}, offen);
	} catch (e) { log('Teilergebnis', e.message); }
}
/** Ein- und Ausstiegsbahnhöfe wie in planRailT, ohne Fahrplanabfrage (für den parallel laufenden Fernbus). */
async function bahnHubsVorab(O, D, p) {
	const extraO = await Promise.all((p.extraOriginHubs || []).map(resolvePlace));
	const origHubs = [O, ...extraO, ...nearbyHubs(O, {radiusKm: p.originRadiusKm, max: p.maxOriginHubs})].filter((h, i, a) => a.findIndex(x => x.id === h.id) === i);
	return {origHubs, destHubs: [D, ...nearbyHubs(D, {radiusKm: p.destRadiusKm, max: p.maxDestHubs})]};
}

/** Verbindungen weglassen, die niemand nehmen würde:
 *  - Eine andere mit festem Preis fährt nicht früher ab, kommt nicht später an und kostet nicht mehr (auch nicht nach der Schätzung).
 *  - D-Ticket-Tricks ohne Preis, deren Schätzung nicht unter dem direkten Zug am selben Tag liegt.
 *  Hin-und-zurück-Angebote bleiben unberührt. */
export function ausduennen(opts) {
	const mit = (o) => o.mitreisende?.proPerson || 0;
	const fest = (o) => o.price != null ? o.price + (o.priceExtra?.lo || 0) + (o.kofferExtra?.lo || 0) + mit(o) : null;
	const mindestens = (o) => { const b = o.price ?? o.priceEstimate?.lo; return b == null ? null : b + (o.priceExtra?.lo || 0) + (o.kofferExtra?.lo || 0) + mit(o); };
	const t = (x) => new Date(x).getTime();
	const sicher = opts.filter(o => !o.rueck && fest(o) != null && !o.mitreisende?.offen);
	const direktLo = {};
	for (const o of opts) if (o.kind === 'bahn' && !o.rueck) { const m = mindestens(o); if (m != null) direktLo[o.day] = Math.min(direktLo[o.day] ?? Infinity, m); }
	return opts.filter(a => {
		if (a.rueck) return true;
		const am = mindestens(a);
		if (am == null) return true;
		// Gepäck-Varianten eines Flugs nur mit Bahn/Bus (Gepäck frei) oder derselben Variante vergleichen
		const schlechter = sicher.some(b => b !== a && (!b.gepaeck || !a.gepaeck || b.gepaeck === a.gepaeck)
			&& t(b.dep) >= t(a.dep) && t(b.arr) <= t(a.arr) && fest(b) <= am
			&& (fest(b) < am || t(b.dep) > t(a.dep) || t(b.arr) < t(a.arr) || a.price == null));
		if (schlechter) return false;
		if (a.kind === 'bahn-split' && a.price == null && direktLo[a.day] != null && am >= direktLo[a.day]) return false;
		return true;
	});
}

export function mitreisendeEinrechnen(opts, p) {
	const n = Math.max(1, Math.min(9, p.adults || 1));
	const ohne = p.deutschlandticket ? Math.min(Math.max(0, Math.round(p.ohneDticket || 0)), n - 1) : 0;
	if (!ohne) return;
	for (const o of opts) {
		const m = mitreisendeKosten([...o.segments, ...(o.rueck?.segments || [])], ohne);
		if (!m) continue;
		// Fehlt ein Teil (vor 9 Uhr, Fernzug), zählt die Schätzung mit: so gewinnt keine Fahrt nur, weil ihr Preis unvollständig ist
		const mitte = m.schaetzung ? (m.schaetzung.lo + m.schaetzung.hi) / 2 : 0;
		o.mitreisende = {...m, proPerson: Math.round((m.preis + mitte) / n * 100) / 100, proPersonLo: Math.round((m.preis + (m.schaetzung?.lo || 0)) / n * 100) / 100};
		o.notes = [...o.notes, m.hinweis, ...m.offenHinweise].filter(Boolean);
	}
}

function dedupe(opts) {
	const seen = new Map();
	for (const o of opts) {
		// Flüge: gleiche Flugnummern und Zeiten aus zwei Quellen nur einmal, der günstigere gewinnt
		const key = o.kind === 'flug' ? `flug|${o.gepaeck || ''}|${o.dep}|${o.arr}|${o.rueck?.dep || ''}|${o.segments.filter(s => s.mode === 'flight').map(s => s.line.replace(/\s+/g, '')).join('+')}`
			: `${o.kind}|${o.dep}|${o.arr}|${o.price}|${o.parts?.buyFrom || ''}|${o.parts?.buyTo || ''}|${o.segments.map(s => s.line).join('+')}`;
		if (!seen.has(key) || (o.kind === 'flug' && o.price < seen.get(key).price)) seen.set(key, o);
	}
	// Gleicher Fernzug, gleiche Abfahrt und Ankunft, nur anderer Einstieg/Ausstieg und noch kein Preis:
	// sieht für dich identisch aus. Eine Karte zeigen (kürzester gekaufter Abschnitt = meist billigster), die anderen als Hinweis.
	const gruppen = new Map(), rest = [];
	for (const o of seen.values()) {
		if (o.price != null || o.kind !== 'bahn-split') { rest.push(o); continue; }
		const fern = o.segments.filter(x => x.ticket && x.ticket !== 'D-Ticket').map(x => x.line).join('+');
		const g = `${o.day}|${o.dep}|${o.arr}|${fern}`;
		if (!gruppen.has(g)) gruppen.set(g, []);
		gruppen.get(g).push(o);
	}
	for (const g of gruppen.values()) {
		g.sort((a, b) => (a.priceEstimate?.lo ?? 1e9) - (b.priceEstimate?.lo ?? 1e9));
		const [erst, ...andere] = g;
		const alt = [...new Set(andere.map(o => `${o.parts.buyFrom} → ${o.parts.buyTo}`))].filter(x => x !== `${erst.parts.buyFrom} → ${erst.parts.buyTo}`);
		rest.push(alt.length ? {...erst, notes: [...erst.notes, `Gleicher Zug, Ticket auch möglich: ${alt.slice(0, 4).join(', ')}`]} : erst);
	}
	return rest;
}
