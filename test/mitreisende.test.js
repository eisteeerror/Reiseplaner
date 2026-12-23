import {test} from 'node:test';
import assert from 'node:assert/strict';
import {qdlPreis, ganztagsTag, mitreisendeKosten} from '../src/mitreisende.js';
import {mitreisendeEinrechnen} from '../src/planner.js';

const seg = (dep, mode = 'regional', ticket = 'D-Ticket', line = 'RE 1') => ({dep, arr: dep, mode, ticket, line});

test('Quer-durchs-Land-Ticket: Preise laut bahn.de', () => {
	assert.deepEqual([1, 2, 3, 4, 5].map(qdlPreis), [53, 67, 81, 95, 109]);
	assert.equal(qdlPreis(6), 109 + 53);
});

test('Wochenende, Feiertage, 24. und 31.12. ganztägig', () => {
	assert.equal(ganztagsTag('2027-01-16'), true); // Samstag
	assert.equal(ganztagsTag('2027-01-15'), false); // Freitag
	assert.equal(ganztagsTag('2027-03-26'), true); // Karfreitag 2027
	assert.equal(ganztagsTag('2027-05-17'), true); // Pfingstmontag 2027
	assert.equal(ganztagsTag('2026-12-24'), true);
});

test('Kosten der Mitreisenden', () => {
	// Freitag 10:15 Berlin = 09:15 UTC
	const m = mitreisendeKosten([seg('2027-01-15T09:15:00Z'), seg('2027-01-15T11:00:00Z', 'nationalExpress', 'DB-Ticket')], 2);
	assert.equal(m.preis, 67); assert.equal(m.offen, false);
	// Freitag 07:30 Berlin: vor 9 Uhr gilt es nicht
	const f = mitreisendeKosten([seg('2027-01-15T06:30:00Z')], 1);
	assert.equal(f.preis, 0); assert.equal(f.offen, true);
	// Samstag 07:30 Berlin: gilt
	assert.equal(mitreisendeKosten([seg('2027-01-16T06:30:00Z')], 1).preis, 53);
	// Fernzug mit D-Ticket-Anerkennung: nicht mit Quer-durchs-Land
	assert.equal(mitreisendeKosten([seg('2027-01-16T10:00:00Z', 'nationalExpress', 'D-Ticket', 'ICE 1030')], 1).offen, true);
	assert.equal(mitreisendeKosten([seg('2027-01-16T10:00:00Z', 'flight', 'Flugticket')], 1), null);
});

test('Einrechnen: höchstens alle außer dir, nur mit eigenem D-Ticket', () => {
	const o = () => ({segments: [seg('2027-01-16T10:00:00Z')], notes: []});
	const a = [o()]; mitreisendeEinrechnen(a, {adults: 3, ohneDticket: 5, deutschlandticket: true});
	assert.equal(a[0].mitreisende.anzahl, 2); assert.equal(a[0].mitreisende.preis, 67); assert.equal(a[0].mitreisende.proPerson, 22.33);
	const b = [o()]; mitreisendeEinrechnen(b, {adults: 3, ohneDticket: 2, deutschlandticket: false});
	assert.equal(b[0].mitreisende, undefined);
});

test('Mitreisende vor 9 Uhr: geschätzter Normalpreis statt Lücke', async () => {
	const {mitreisendeKosten} = await import('../src/mitreisende.js');
	// Donnerstag 21.1.2027, 05:03–06:33 im RE (90 min)
	const m = mitreisendeKosten([{mode: 'regional', ticket: 'D-Ticket', dep: '2027-01-21T04:03:00Z', arr: '2027-01-21T05:33:00Z'}], 1);
	assert.equal(m.offen, true);
	assert.equal(m.preis, 0);
	assert.ok(m.schaetzung.lo >= 10 && m.schaetzung.hi > m.schaetzung.lo, JSON.stringify(m.schaetzung));
	assert.ok(m.offenHinweise.some(h => /Geschätzt/.test(h)));
});
