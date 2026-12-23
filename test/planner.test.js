// Offline-Test der Split-Logik mit gefälschten DB-Antworten (keine Netzwerkzugriffe).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as dbReal from '../src/providers/db.js';
import {plan, setProviders} from '../src/planner.js';
import {rank} from '../src/rank.js';

const ID = {DO: '8000080', KOE: '8000207', MUC: '8000261', AUG: '8000013', HA: '8000142'};
const t = (hm) => `2026-12-27T${hm}:00+01:00`;
const leg = (o, d, dep, arr, product, name, stopovers) => ({
	origin: {id: o, name: o}, destination: {id: d, name: d}, departure: t(dep), arrival: t(arr),
	line: {product, name}, stopovers,
});
const jny = (legs, price) => ({legs, price: price == null ? undefined : {amount: price}});

const FERN = {
	[`${ID.DO}>${ID.MUC}`]: [jny([leg(ID.DO, ID.MUC, '07:30', '12:45', 'nationalExpress', 'ICE 527',
		[ID.DO, ID.HA, ID.KOE, ID.AUG, ID.MUC].map(id => ({stop: {id}})))], 89.99)],
	[`${ID.KOE}>${ID.MUC}`]: [jny([leg(ID.KOE, ID.MUC, '08:10', '12:45', 'nationalExpress', 'ICE 527')], 49.99)],
	[`${ID.DO}>${ID.AUG}`]: [jny([leg(ID.DO, ID.AUG, '07:30', '12:10', 'nationalExpress', 'ICE 527')], 59.99)],
	[`${ID.KOE}>${ID.AUG}`]: [jny([leg(ID.KOE, ID.AUG, '08:10', '12:10', 'nationalExpress', 'ICE 527')], 29.99)],
	[`${ID.HA}>${ID.AUG}`]: [jny([leg(ID.HA, ID.AUG, '07:50', '12:10', 'nationalExpress', 'ICE 527')], 99.99)], // teurer -> verworfen
};

const fakeDb = {
	...dbReal,
	dbRequestCount: () => 0,
	locate: async (n) => { throw new Error('nicht im Test: ' + n); },
	journeys: async (f, to) => FERN[`${f}>${to}`] || [],
	bestPrices: async (f, to) => FERN[`${f}>${to}`] || [],
	dticketArriveBy: async (f, to, latest) => {
		if (to === ID.KOE) { const j = jny([leg(f, to, '06:40', '07:55', 'regionalExpress', 'RE 1')]); return new Date(dbReal.arrivalOf(j)) <= latest ? j : null; }
		if (to === ID.HA) return jny([leg(f, to, '07:15', '07:35', 'regional', 'RB 52')]);
		return null;
	},
	dticketDepartAfter: async (f, to, earliest) => {
		const j = jny([leg(f, to, '12:25', '13:05', 'regionalExpress', 'RE 9')]);
		return new Date(dbReal.departureOf(j)) >= earliest ? j : null;
	},
	dticketDay: async (f, to) => [jny([leg(f, to, '05:30', '17:40', 'regionalExpress', 'RE …')])],
};

test('findet D-Ticket-Split Köln → Augsburg als günstigste bezahlte Bahnoption', async () => {
	setProviders({db: fakeDb});
	const res = await plan({origin: 'Dortmund', destination: 'München', days: ['2026-12-27'], modes: ['rail'], scheduleSource: 'db'});
	const ranked = rank(res.options, {mode: 'cheapest'});
	assert.equal(ranked[0].kind, 'dticket');
	assert.equal(ranked[0].price, 0);
	const paid = ranked.filter(o => o.price > 0);
	assert.equal(paid[0].kind, 'bahn-split');
	assert.equal(paid[0].price, 29.99);
	assert.deepEqual(paid[0].parts, {buyFrom: 'Köln Hbf', buyTo: 'Augsburg Hbf'});
	assert.equal(paid[0].segments[0].ticket, 'D-Ticket');
	assert.equal(paid[0].segments.at(-1).ticket, 'D-Ticket');
	assert.ok(!ranked.some(o => o.price === 99.99), 'teurer als Direktpreis sollte verworfen werden');
	assert.ok(ranked.some(o => o.kind === 'bahn' && o.price === 89.99));
	const fastest = rank(res.options, {mode: 'fastest'})[0];
	assert.equal(fastest.price, 89.99);
	setProviders();
});

test('Hagen wird über die Haltestellen des ICE als Kandidat erkannt', async () => {
	const seen = [];
	setProviders({db: {...fakeDb, bestPrices: async (f, to) => { seen.push(f); return FERN[`${f}>${to}`] || []; }}});
	await plan({origin: 'Dortmund', destination: 'München', days: ['2026-12-27'], modes: ['rail'], scheduleSource: 'db'});
	assert.ok(seen.includes(ID.HA));
	setProviders();
});

test('Start Hagen, max. 8 h und max. 50 €: zeigt Hagen → Köln mit D-Ticket, ICE-Ticket nur Köln → Augsburg', async () => {
	const {instructions} = await import('../src/format.js');
	const FERN2 = {
		[`${ID.HA}>${ID.MUC}`]: [jny([leg(ID.HA, ID.MUC, '07:50', '12:45', 'nationalExpress', 'ICE 527',
			[ID.HA, ID.KOE, ID.AUG, ID.MUC].map(id => ({stop: {id}})))], 94.99)],
		[`${ID.KOE}>${ID.AUG}`]: FERN[`${ID.KOE}>${ID.AUG}`],
		[`${ID.KOE}>${ID.MUC}`]: FERN[`${ID.KOE}>${ID.MUC}`],
	};
	const named = (j) => j && ({...j, legs: j.legs.map(l => ({...l, origin: {name: NAMES[l.origin.id] || l.origin.id}, destination: {name: NAMES[l.destination.id] || l.destination.id}}))});
	const NAMES = {[ID.HA]: 'Hagen Hbf', [ID.KOE]: 'Köln Hbf', [ID.AUG]: 'Augsburg Hbf', [ID.MUC]: 'München Hbf'};
	setProviders({db: {
		...fakeDb,
		journeys: async (f, to) => (FERN2[`${f}>${to}`] || []).map(named),
		bestPrices: async (f, to) => (FERN2[`${f}>${to}`] || []).map(named),
		dticketArriveBy: async (f, to, latest) => named(await fakeDb.dticketArriveBy(f, to, latest)),
		dticketDepartAfter: async (f, to, e) => named(await fakeDb.dticketDepartAfter(f, to, e)),
		dticketDay: async (f, to) => (await fakeDb.dticketDay(f, to)).map(named),
	}});
	const res = await plan({origin: 'Hagen', destination: 'München', days: ['2026-12-27'], modes: ['rail'], scheduleSource: 'db', maxPrice: 50, maxDurationMin: 8 * 60});
	const ranked = rank(res.options, {mode: 'balanced', maxPrice: 50, maxDurationMin: 8 * 60});
	assert.ok(ranked.length >= 2);
	assert.ok(ranked.every(o => o.price <= 50 && o.durationMin <= 480));
	assert.ok(!ranked.some(o => o.kind === 'dticket'), 'reine D-Ticket-Fahrt dauert > 8 h');
	const best = ranked.find(o => o.price === 29.99);
	assert.deepEqual(instructions(best).map(s => s.split(' (')[0]), [
		'Mit Deutschlandticket: Hagen Hbf → Köln Hbf',
		'DB-Ticket kaufen: Köln Hbf → Augsburg Hbf für 29,99 €',
		'Mit Deutschlandticket: Augsburg Hbf → München Hbf',
	]);
	setProviders();
});

test('Eigene Ein-/Ausstiegsbahnhöfe (--via-start/--via-end) werden immer geprüft', async () => {
	const pairs = [];
	setProviders({db: {...fakeDb, bestPrices: async (f, to) => { pairs.push(`${f}>${to}`); return []; }, journeys: async () => []}});
	await plan({origin: 'Dortmund', destination: 'München', days: ['2026-12-27'], modes: ['rail'], scheduleSource: 'db',
		extraOriginHubs: ['Hamm(Westf)Hbf'], extraDestHubs: ['Ulm Hbf'], maxOriginHubs: 0, maxDestHubs: 0});
	assert.ok(pairs.includes('8000149>8000170'), pairs.join(' '));
	setProviders();
});
