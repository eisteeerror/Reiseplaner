import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dticketValid} from '../src/providers/transitous.js';

// Haltestellen mit Koordinaten (ohne IFOPT-Kennung), wie bei ausländischen Bahnhöfen in Transitous
const H = {
	Pasewalk: [53.505, 13.987], Szczecin: [53.418, 14.551], Lindau: [47.551, 9.684], Bregenz: [47.503, 9.741],
	Leer: [53.226, 7.461], Groningen: [53.211, 6.564], Emmerich: [51.832, 6.244], Arnhem: [51.985, 5.899],
	'Süderlügum': [54.873, 8.912], 'Tønder': [54.938, 8.866], Griesen: [47.481, 10.977], Reutte: [47.486, 10.716],
	'Basel Bad Bf': [47.567, 7.607], 'Basel SBB': [47.547, 7.589], Salzburg: [47.813, 13.046], Kufstein: [47.583, 12.166],
	Freilassing: [47.837, 12.977], Konstanz: [47.659, 9.177], Kreuzlingen: [47.648, 9.176], Venlo: [51.364, 6.171], Kaldenkirchen: [51.32, 6.2],
};
// Deutsche Halte tragen in Transitous eine IFOPT-Kennung mit „de:“
const DE = new Set(['Pasewalk', 'Lindau', 'Leer', 'Emmerich', 'Süderlügum', 'Griesen', 'Freilassing', 'Konstanz', 'Kaldenkirchen']);
const stop = (n) => ({name: n, lat: H[n][0], lon: H[n][1], id: DE.has(n) ? 'de-DELFI_de:00000:1' : ''});
const leg = (a, b) => ({legs: [{origin: stop(a), destination: stop(b), line: {product: 'regional', name: 'RE', operator: 'DB Regio'}}]});

test('D-Ticket an den Grenzen (Tabelle aus recherche/ideen.md)', () => {
	const faelle = [
		['Pasewalk', 'Szczecin', false], ['Lindau', 'Bregenz', false], ['Leer', 'Groningen', false],
		['Emmerich', 'Arnhem', true], ['Süderlügum', 'Tønder', true], ['Griesen', 'Reutte', true], ['Basel Bad Bf', 'Basel SBB', true],
		['Freilassing', 'Salzburg', true], ['Kaldenkirchen', 'Venlo', true], ['Konstanz', 'Kreuzlingen', false],
		['Salzburg', 'Kufstein', false], // beide Enden im Ausland
	];
	for (const [a, b, soll] of faelle) {
		assert.equal(dticketValid(leg(a, b)), soll, `${a} → ${b}`);
		assert.equal(dticketValid(leg(b, a)), soll, `${b} → ${a}`);
	}
});

test('Fernzüge mit D-Ticket', async () => {
	const {dticketFernzug} = await import('../src/providers/transitous.js');
	const l = (zug, a, b) => ({line: {name: zug, product: 'nationalExpress'}, origin: {name: a}, destination: {name: b}});
	assert.equal(dticketFernzug(l('ICE 1030', 'Rostock Hbf', 'Hamburg Hbf')), true);
	assert.equal(dticketFernzug(l('ICE 1031', 'Hamburg Hbf', 'Schwerin Hbf')), true);
	assert.equal(dticketFernzug(l('ICE 1032', 'Rostock Hbf', 'Hamburg Hbf')), false);
	assert.equal(dticketFernzug(l('IC 2212', 'Rostock Hbf', 'Stralsund Hbf')), true);
	assert.equal(dticketFernzug(l('IC 2212', 'Rostock Hbf', 'Berlin Hbf')), false);
	assert.equal(dticketFernzug(l('IC 2048', 'Dresden Hbf', 'Chemnitz Hbf')), true);
});
