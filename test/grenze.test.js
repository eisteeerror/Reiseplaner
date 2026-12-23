import {test} from 'node:test';
import assert from 'node:assert/strict';
import {grenzbahnhoefeAufDemWeg, auslandSchaetzung, GRENZBAHNHOEFE, BAHNEN} from '../src/grenze.js';

test('Grenzbahnhöfe auf dem Weg', () => {
	const namen = (o, d) => grenzbahnhoefeAufDemWeg(o, d).map(g => g.name);
	assert.ok(namen({lat: 48.140, lon: 11.558}, {lat: 48.185, lon: 16.376}).includes('Salzburg Hbf')); // München → Wien
	assert.equal(namen({lat: 52.525, lon: 13.369}, {lat: 50.083, lon: 14.435})[0], 'Bad Schandau'); // Berlin → Prag
	assert.ok(namen({lat: 51.518, lon: 7.459}, {lat: 52.379, lon: 4.900}).includes('Arnhem Centraal')); // Dortmund → Amsterdam
	assert.deepEqual(namen({lat: 51.518, lon: 7.459}, {lat: 40.4, lon: -3.7}), []); // Madrid: kein Grenzbahnhof mit 35 % Umweg
});

test('jeder Grenzbahnhof hat eine Bahn mit Link', () => {
	for (const g of GRENZBAHNHOEFE) assert.match(BAHNEN[g.bahn]?.url || '', /^https:\/\//, g.name);
});

test('Schätzung fürs Auslandsticket', () => {
	assert.deepEqual(auslandSchaetzung({bahn: 'CFL'}, 30), {lo: 0, hi: 2});
	const ns = auslandSchaetzung({bahn: 'NS'}, 90);
	assert.ok(ns.lo >= 10 && ns.hi <= 30 && ns.lo < ns.hi);
});

test('Luxemburg ist kostenlos, Metz und Paris dahinter nicht', () => {
	const trier = GRENZBAHNHOEFE.find(g => g.bahn === 'CFL');
	assert.equal(auslandSchaetzung(trier, 41).lo, 0);
	assert.ok(auslandSchaetzung(trier, 80).lo >= 3);
	const paris = auslandSchaetzung(trier, 326);
	assert.ok(paris.lo >= 20 && paris.hi >= 60, JSON.stringify(paris));
});

test('Vorgeschlagene Inselnamen mit Klammer führen zum Flughafen', async () => {
	const {findAirportCity} = await import('../src/airports.js');
	assert.deepEqual(findAirportCity('Mallorca (Palma)')?.iatas, ['PMI']);
	assert.deepEqual(findAirportCity('Kreta (Heraklion)')?.iatas, ['HER']);
	assert.deepEqual(findAirportCity('Zypern (Larnaka)')?.iatas, ['LCA']);
	assert.deepEqual(findAirportCity('Nizza')?.iatas, ['NCE']);
	assert.deepEqual(findAirportCity('Venedig')?.iatas?.includes('VCE'), true);
});

test('SNCF-Richtwert: bekannte TGV-Strecke aus den offenen Daten, sonst null', async () => {
	const {sncfRichtpreis} = await import('../src/grenze.js');
	const L = (from, to, min, line) => ({from, to, line, mode: 'national', dep: '2027-01-21T10:00:00Z', arr: new Date(Date.parse('2027-01-21T10:00:00Z') + min * 6e4).toISOString()});
	const r = sncfRichtpreis([L('Strasbourg', 'Paris Est', 106, 'TGV INOUI 2402')]);
	assert.ok(r && r.lo > 0 && r.hi >= r.lo, JSON.stringify(r));
	assert.equal(sncfRichtpreis([L('Kehl', 'Irgendwo', 10, 'TER 1')]), null);
});
