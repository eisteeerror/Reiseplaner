import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ausduennen} from '../src/planner.js';

const o = (kind, dep, arr, price, extra = {}) => ({kind, day: '2027-01-15', dep: `2027-01-15T${dep}:00Z`, arr: `2027-01-15T${arr}:00Z`, price, segments: [], notes: [], ...extra});

test('schlechtere Verbindungen fallen weg, bessere bleiben', () => {
	const re1 = o('dticket', '08:10', '09:36', 0);
	const flug = o('flug', '07:00', '20:00', 150);
	const trickTeuer = o('bahn-split', '08:00', '09:40', null, {priceEstimate: {lo: 22, hi: 40}});
	const ice = o('bahn', '08:30', '09:20', null, {priceEstimate: {lo: 20, hi: 45}});
	const trickSpaeter = o('bahn-split', '08:20', '09:25', null, {priceEstimate: {lo: 25, hi: 50}});
	const rest = ausduennen([re1, flug, trickTeuer, ice, trickSpaeter]);
	assert.deepEqual(rest.map(x => x.kind), ['dticket', 'bahn']); // Flug und erster Trick vom RE1 überholt, zweiter Trick nicht billiger als der ICE
	const hinRueck = o('flug', '07:00', '20:00', 150, {rueck: {}});
	assert.equal(ausduennen([re1, hinRueck]).length, 2);
});

test('Gepäckvarianten werden nicht gegeneinander gestrichen', () => {
	const klein = o('flug', '08:00', '10:00', 50, {gepaeck: 'klein'});
	const koffer = o('flug', '08:00', '10:00', 90, {gepaeck: 'koffer'});
	assert.equal(ausduennen([klein, koffer]).length, 2);
});
