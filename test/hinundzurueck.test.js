// Offline: Hin und zurück mit Kiwi (kostenlos) und Google-Flights-Gegenprobe, Gepäckwunsch wird weitergereicht.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as tReal from '../src/providers/transitous.js';
import * as fReal from '../src/providers/flights.js';
import {plan, setProviders} from '../src/planner.js';

const TZ = {DUS: 'Europe/Berlin', MDE: 'America/Bogota'};
const sek = (from, to, dep, arr, line, carrier = 'Air Europa') => ({fromIata: from, toIata: to, from, to, dep, arr, depTz: TZ[from], arrTz: TZ[to], line, transfers: 0, via: [],
	legs: [{fromIata: from, toIata: to, from, to, dep, arr, depTz: TZ[from], arrTz: TZ[to], line, carrier}]});
const zug = (f, t, dep, arr) => ({legs: [{origin: {id: 'de:1', name: f.name || 'A'}, destination: {id: 'de:2', name: t.name || 'B'}, departure: dep, arrival: arr, line: {product: 'regional', name: 'RE 6'}}]});

test('Hin und zurück: Google-Treffer kommt dazu, Gepäck wird an beide Quellen gegeben', async () => {
	const gesehen = {};
	const alt = process.env.SERPAPI_KEY; process.env.SERPAPI_KEY = 'test';
	setProviders({
		transitous: {...tReal, setContact() {}, dticketArriveBy: async (f, t) => zug(f, t, '2027-03-13T06:00:00Z', '2027-03-13T07:00:00Z'),
			dticketDepartAfter: async (f, t) => zug(f, t, '2027-03-28T18:00:00Z', '2027-03-28T19:00:00Z')},
		kiwi: {searchFlights: async () => [], searchRoundTrips: async (from, to, o) => { gesehen.kiwi = o.gepaeck; return [
			{price: 861, source: 'Kiwi.com', baggage: 'kein Koffer', bookingUrl: 'https://kiwi.com/x', hin: sek('DUS', 'MDE', '2027-03-13T09:30:00Z', '2027-03-14T00:50:00Z', 'UX1446'), rueck: sek('MDE', 'DUS', '2027-03-28T02:10:00Z', '2027-03-28T17:00:00Z', 'UX198')}]; }},
		flights: {...fReal, flightsEnabled: () => true, searchFlights: async () => [], searchRoundTrip: async (from, to, d1, d2, o) => { gesehen.google = [d1, d2, o.gepaeck]; return [
			{price: 758, source: 'Google Flights', baggage: 'Handgepäck-Trolley inklusive', bookingUrl: null, hin: sek('DUS', 'MDE', '2027-03-13T09:30:00Z', '2027-03-14T00:50:00Z', 'UX 1447'), rueck: sek('MDE', 'DUS', '2027-03-28T02:10:00Z', '2027-03-28T17:00:00Z', 'UX 199')}]; }},
		travelpayouts: {travelpayoutsEnabled: () => false},
	});
	try {
		const res = await plan({origin: 'Dortmund', destination: 'Medellín', days: [], modes: ['flight'], roundTrip: true, rtFrom: '2027-03-13', rtTo: '2027-03-13', rtNightsMin: 13, rtNightsMax: 15, baggage: 'hand', contact: 'test'});
		assert.equal(gesehen.kiwi, 'hand');
		assert.deepEqual(gesehen.google, ['2027-03-13', '2027-03-27', 'hand']);
		const preise = res.options.map(o => o.price).sort((a, b) => a - b);
		assert.deepEqual(preise, [758, 861]);
		const g = res.options.find(o => o.price === 758);
		assert.ok(g.rueck && g.rueck.segments.some(s => s.mode === 'flight'));
		assert.ok(!g.notes.some(n => /Anschlussschutz/.test(n)), 'durchgehende Airline: keine Warnung');
	} finally { setProviders(); if (alt == null) delete process.env.SERPAPI_KEY; else process.env.SERPAPI_KEY = alt; }
});
