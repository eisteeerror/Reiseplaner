import {test} from 'node:test';
import assert from 'node:assert/strict';
import {eingabeProblem} from '../src/eingabe.js';

const heute = new Date('2027-01-10T10:00:00Z');
test('falsche Eingaben werden erkannt', () => {
	assert.match(eingabeProblem({days: ['2027-02-30'], origin: 'A', destination: 'B'}, {}, heute), /kein gültiges Datum/);
	assert.match(eingabeProblem({days: ['2027-13-01'], origin: 'A', destination: 'B'}, {}, heute), /kein gültiges Datum/);
	assert.match(eingabeProblem({days: ['2027-01-09'], origin: 'A', destination: 'B'}, {}, heute), /Vergangenheit/);
	assert.match(eingabeProblem({days: ['2027-01-12'], origin: 'Dortmund', destination: 'Dortmund Hbf'}, {}, heute), /gleich/);
	const s = {days: ['2027-01-09', '2027-01-12'], origin: 'Dortmund', destination: 'Köln'};
	assert.equal(eingabeProblem(s, {}, heute), null);
	assert.deepEqual(s.days, ['2027-01-12']);
	assert.equal(eingabeProblem({days: ['2027-01-12'], origin: 'Dortmund', destination: 'Dortmund'}, {trip: [{ort: 'Paris'}]}, heute), null);
});

import {gueltig} from '../src/settings.js';
import {fehlerBuendeln} from '../src/planner.js';
test('Config-Werte und Fehlerbündel', () => {
	assert.equal(gueltig('modes', ['foo']), false);
	assert.equal(gueltig('modes', ['rail', 'bus']), true);
	assert.equal(gueltig('earliest', 'quatsch'), false);
	assert.equal(gueltig('earliest', '07:30'), true);
	assert.deepEqual(fehlerBuendeln(['Bahn: Transitous HTTP 503', 'Nachtzug: Transitous HTTP 503']), ['Bahn, Nachtzug: Fahrplandienst gerade nicht erreichbar, später nochmal versuchen']);
});
