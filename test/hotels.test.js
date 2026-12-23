// Offline-Tests des Unterkunfts-Moduls (gefälschte SerpApi-Antworten, keine Netzwerkzugriffe).
import {test, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {configureHotels, searchStays, hotelSearch, serpUsage, combineTrip, localTransfer, planHoliday, dateWindows, spread, normalizeStay, staySearchParams, filterStays} from '../src/hotels/index.js';

const MUC = {name: 'München Hbf', lat: 48.1402, lon: 11.5586};
const prop = (name, perNight, total, extra = {}) => ({
	type: 'hotel', name, link: `https://example.org/${encodeURIComponent(name)}`,
	gps_coordinates: {latitude: 48.141, longitude: 11.56},
	rate_per_night: {lowest: `${perNight} €`, extracted_lowest: perNight},
	total_rate: total == null ? undefined : {lowest: `${total} €`, extracted_lowest: total},
	overall_rating: 4.1, reviews: 900, extracted_hotel_class: 3, property_token: `tok-${name}`,
	prices: [{source: 'Booking.com', rate_per_night: {extracted_lowest: perNight}}],
	amenities: ['WLAN', 'Kostenlose Stornierung'], ...extra,
});
const HOTELS = {properties: [
	prop('Hotel Sonne', 89, 178),
	prop('Wombats City Hostel', 35, 70),
	prop('Hotel Fern', 60, null, {gps_coordinates: {latitude: 48.25, longitude: 11.65}, overall_rating: 3.2}),
	{type: 'hotel', name: 'Ohne Preis'},
]};
const RENTALS = {properties: [{...prop('Ferienwohnung Isar', 55, 110), type: 'vacation rental'}]};

let calls, dir;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'hotels-'));
	calls = [];
	configureHotels({
		cacheDir: join(dir, 'hotels'), usageFile: join(dir, 'serpapi-usage.json'), ttlHours: 12, monthlyLimit: 200,
		apiKey: () => 'TEST',
		fetch: async (url) => {
			const u = new URL(url); calls.push(Object.fromEntries(u.searchParams));
			const body = u.searchParams.get('vacation_rentals') ? RENTALS : HOTELS;
			return {ok: true, json: async () => structuredClone(body)};
		},
	});
});

test('Suche: Hotels, Hostels, Ferienwohnungen mit Preis pro Nacht und gesamt', async () => {
	const r = await searchStays({place: 'München', checkIn: '2026-12-27', checkOut: '2026-12-29', near: MUC});
	assert.equal(r.searches, 2); // Hotels + Ferienwohnungen
	assert.equal(r.nights, 2);
	assert.deepEqual(r.stays.map(s => s.name), ['Wombats City Hostel', 'Ferienwohnung Isar', 'Hotel Fern', 'Hotel Sonne']);
	const [hostel, fewo, fern] = r.stays;
	assert.equal(hostel.kind, 'hostel');
	assert.equal(fewo.kind, 'apartment');
	assert.equal(fern.priceTotal, 120); // aus Preis pro Nacht × Nächte, weil total_rate fehlt
	assert.equal(hostel.pricePerNight, 35);
	assert.equal(hostel.rating, 4.1);
	assert.ok(hostel.distanceKm < 1);
	assert.equal(hostel.offers[0].source, 'Booking.com');
	assert.equal(hostel.freeCancellation, true);
	assert.match(hostel.link, /^https:/);
	assert.equal(calls[0].engine, 'google_hotels');
	assert.equal(calls[0].currency, 'EUR');
	assert.equal(calls[0].sort_by, '3');
	assert.equal(calls[1].vacation_rentals, 'true');
});

test('Zwischenspeicher: gleiche Suche kostet kein zweites Mal, Zähler läuft mit', async () => {
	const q = {place: 'München', checkIn: '2026-12-27', checkOut: '2026-12-29', kinds: ['hotel', 'hostel']};
	await searchStays(q);
	const again = await searchStays({...q, minRating: 4, maxPricePerNight: 50}); // andere Filter -> trotzdem Cache
	assert.equal(calls.length, 1);
	assert.equal(again.fromCache, 1);
	assert.equal(again.searches, 0);
	assert.deepEqual(again.stays.map(s => s.name), ['Wombats City Hostel']);
	assert.equal(serpUsage().count, 1);
});

test('Zähler ist mit der Flugsuche geteilt und das Monatslimit greift', async () => {
	const usage = join(dir, 'serpapi-usage.json');
	writeFileSync(usage, JSON.stringify({month: new Date().toISOString().slice(0, 7), count: 199}));
	await hotelSearch({q: 'A', check_in_date: '2026-12-27', check_out_date: '2026-12-28'});
	assert.equal(JSON.parse(readFileSync(usage, 'utf8')).count, 200);
	await assert.rejects(hotelSearch({q: 'B', check_in_date: '2026-12-27', check_out_date: '2026-12-28'}), /Monatslimit/);
	const r = await searchStays({place: 'C', checkIn: '2026-12-27', checkOut: '2026-12-28', kinds: ['hotel']});
	assert.equal(r.stays.length, 0);
	assert.match(r.errors[0], /Monatslimit/);
});

test('Cache-Dauer nie unter 12 h', () => {
	assert.equal(configureHotels({ttlHours: 1}).ttlHours, 12);
	assert.equal(configureHotels({ttlHours: 48}).ttlHours, 48);
});

test('Nur Hostels -> Google-Filter Hostels, nur eine Abfrage', () => {
	const ps = staySearchParams({place: 'Berlin', checkIn: '2027-03-01', checkOut: '2027-03-04', kinds: ['hostel']});
	assert.equal(ps.length, 1);
	assert.equal(ps[0].property_types, '14');
	assert.throws(() => staySearchParams({place: 'X', checkIn: '2027-03-04', checkOut: '2027-03-04'}), /Abreise/);
});

test('Ohne Preis wird aussortiert, Filter wirken', () => {
	const stays = HOTELS.properties.map(p => normalizeStay(p, {nights: 2, near: MUC}));
	assert.equal(filterStays(stays).length, 3);
	assert.deepEqual(filterStays(stays, {maxDistanceKm: 2}).map(s => s.name), ['Wombats City Hostel', 'Hotel Sonne']);
	assert.deepEqual(filterStays(stays, {sort: 'rating', kinds: ['hotel']}).map(s => s.name), ['Hotel Sonne', 'Hotel Fern']);
});

test('Weg zur Unterkunft: zu Fuß, mit D-Ticket gratis, sonst Nahverkehrspreis', () => {
	assert.equal(localTransfer(MUC, {lat: 48.1405, lon: 11.559}).mode, 'walk');
	const far = {lat: 48.25, lon: 11.65};
	assert.equal(localTransfer(MUC, far).price, 0);
	assert.equal(localTransfer(MUC, far, {deutschlandticket: false, localFare: 4}).price, 4);
	assert.equal(localTransfer(MUC, far, {inGermany: false}).price, 3.5);
	assert.equal(localTransfer(null, far).mode, 'unknown');
});

const opt = (price, dep, arr, durationMin) => ({price, dep, arr, durationMin, day: dep.slice(0, 10), kind: 'bahn', segments: []});

test('Gesamtpreis = Hinfahrt + Rückfahrt + Nächte + Nahverkehr, sortiert nach Gesamtkosten', () => {
	const stays = HOTELS.properties.map(p => normalizeStay(p, {nights: 2})).filter(s => s.priceTotal != null);
	const pk = combineTrip({
		outbound: [opt(39.9, '2026-12-27T08:00:00+01:00', '2026-12-27T13:00:00+01:00', 300), opt(null, '2026-12-27T07:00:00+01:00', '2026-12-27T11:00:00+01:00', 240)],
		back: [opt(29.9, '2026-12-29T10:00:00+01:00', '2026-12-29T15:00:00+01:00', 300)],
		stays, arrival: MUC, checkIn: '2026-12-27', checkOut: '2026-12-29', adults: 1,
	}, {mode: 'cheapest', local: {deutschlandticket: false, localFare: 3}});
	assert.equal(pk[0].stay.name, 'Wombats City Hostel');
	assert.deepEqual(pk[0].parts, {outbound: 39.9, back: 29.9, stay: 70, local: 0});
	assert.equal(pk[0].total, 139.8);
	const fern = pk.find(x => x.stay.name === 'Hotel Fern');
	assert.equal(fern.parts.local, 6); // hin und zurück je 3 €
	assert.equal(fern.total, 39.9 + 29.9 + 120 + 6);
	assert.deepEqual(pk.map(x => x.total), [...pk.map(x => x.total)].sort((a, b) => a - b));
	assert.equal(pk[0].outbound.price, 39.9); // bekannter Preis wird bevorzugt
});

test('Fehlender Reisepreis -> Gesamtpreis offen, landet hinten; zwei Personen', () => {
	const stays = [normalizeStay(prop('Hotel Sonne', 89, 178), {nights: 2})];
	const pk = combineTrip({outbound: [opt(null, '2026-12-27T08:00:00+01:00', '2026-12-28T01:00:00+01:00', 1020)], back: null, stays, arrival: MUC, checkIn: '2026-12-27', checkOut: '2026-12-29'});
	assert.equal(pk[0].total, null);
	assert.ok(pk[0].notes.includes('Preis der Anreise prüfen'));
	assert.ok(pk[0].notes.includes('Anreise kommt erst nach dem Anreisetag an'));
	const two = combineTrip({outbound: [opt(20, '2026-12-27T08:00:00+01:00', '2026-12-27T12:00:00+01:00', 240)], stays, arrival: MUC, checkIn: '2026-12-27', checkOut: '2026-12-29', adults: 2});
	assert.equal(two[0].total, 40 + 178);
	assert.equal(two[0].perPerson, 109);
	assert.equal(combineTrip({outbound: [opt(20, '2026-12-27T08:00:00+01:00', '2026-12-27T12:00:00+01:00', 240)], stays, arrival: MUC}, {maxTotal: 100}).length, 0);
});

test('Zeiträume erzeugen und ausdünnen', () => {
	const w = dateWindows({from: '2027-03-01', to: '2027-03-31', nights: 5});
	assert.equal(w.length, 26);
	assert.deepEqual(w[0], {checkIn: '2027-03-01', checkOut: '2027-03-06'});
	assert.equal(w.at(-1).checkOut, '2027-03-31');
	const sat = dateWindows({from: '2027-03-01', to: '2027-03-31', nights: 5, weekdays: [6]});
	assert.deepEqual(sat.map(x => x.checkIn), ['2027-03-06', '2027-03-13', '2027-03-20']);
	assert.deepEqual(spread(w, 3).map(x => x.checkIn), ['2027-03-01', '2027-03-14', '2027-03-26']);
});

test('Flexible Suche: günstigste Kombination, Kontingent wird eingehalten', async () => {
	const PRICES = {Rostock: 30, Kiel: 50, Sylt: 300};
	const fakeStays = async (q, {cacheOnly} = {}) => {
		if (cacheOnly) return {stays: [], errors: [], searches: 0};
		return {stays: [{...normalizeStay(prop(`Hotel ${q.place}`, PRICES[q.place], PRICES[q.place] * 5), {nights: 5})}], errors: [], searches: 1};
	};
	const planned = [];
	const plan = async ({origin, destination, day}) => {
		planned.push(`${origin}>${destination}`);
		return {options: [opt(destination === 'Kiel' ? 10 : 25, `${day}T08:00:00+01:00`, `${day}T13:00:00+01:00`, 300)], destination: {name: destination, lat: 54, lon: 12}, origin: {name: origin, lat: 51, lon: 7}};
	};
	const r = await planHoliday({origin: 'Dortmund', destinations: ['Rostock', 'Kiel', 'Sylt'], windows: [{checkIn: '2027-03-06', checkOut: '2027-03-11'}],
		kinds: ['hotel'], budget: 400, maxStaySearches: 2}, {plan, searchStays: fakeStays});
	assert.equal(r.staySearches, 2);       // Sylt nicht mehr gesucht
	assert.equal(r.skippedForQuota, 1);
	assert.equal(r.packages[0].destination, 'Rostock'); // 25+25+150 = 200 < Kiel 10+10+250 = 270
	assert.equal(r.packages[0].total, 200);
	assert.deepEqual(r.packages.map(p => p.destination), ['Rostock', 'Kiel']);
	assert.equal(planned.length, 4);
});
