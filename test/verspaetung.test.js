import test from 'node:test';
import assert from 'node:assert/strict';
import {anteilUeber, umstiegsRisiken, zugart} from '../src/verspaetung.js';
import {echtzeit} from '../src/providers/db.js';

test('Verspätungsanteil je Bahnhof, Namen wie bei Transitous', () => {
	assert.ok(anteilUeber('Hamm (Westf), Hauptbahnhof', 'regio', 5).anteil > 20);
	assert.equal(anteilUeber('Gibt es nicht', 'regio', 8), null);
	assert.ok(anteilUeber('Köln Hbf', 'regio', 30).anteil < anteilUeber('Köln Hbf', 'regio', 8).anteil);
});
test('Riskanter Umstieg wird erkannt, langer Puffer nicht', () => {
	const an = {mode: 'regional', line: 'RE1', to: 'Hamm(Westf)Hbf', arr: '2027-01-01T10:00:00Z'};
	assert.equal(umstiegsRisiken([an, {mode: 'regional', line: 'RB89', dep: '2027-01-01T10:05:00Z'}]).length, 1);
	assert.equal(umstiegsRisiken([an, {mode: 'regional', line: 'RB89', dep: '2027-01-01T10:44:00Z'}]).length, 0);
	assert.equal(zugart({mode: 'nationalExpress', line: 'ICE 1'}), 'fern');
});
test('Echtzeit aus Transitous: Verspätung, Gleis, Ausfall', () => {
	const r = echtzeit({realtime: true, departure: '2027-01-01T10:12:00Z', plannedDeparture: '2027-01-01T10:00:00Z', arrival: '2027-01-01T11:10:00Z', plannedArrival: '2027-01-01T11:00:00Z', cancelled: true, departurePlatform: '16'});
	assert.deepEqual([r.plusAb, r.plusAn, r.ausfall, r.gleis], [12, 10, true, '16']);
	assert.deepEqual(echtzeit({walking: true}), {});
});
test('Zug beginnt kurz vorher seine Fahrt: keine Warnung aus der Bahnhofsstatistik', () => {
	const an = {mode: 'regional', line: 'RE1', to: 'Hamm(Westf)Hbf', dep: '2027-01-01T09:40:00Z', arr: '2027-01-01T10:00:00Z', startetHier: true};
	assert.equal(umstiegsRisiken([an, {mode: 'regional', line: 'RB89', dep: '2027-01-01T10:05:00Z'}]).length, 0);
	assert.equal(umstiegsRisiken([{...an, startetHier: false}, {mode: 'regional', line: 'RB89', dep: '2027-01-01T10:05:00Z'}]).length, 1);
});
