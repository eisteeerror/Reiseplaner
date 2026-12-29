import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {aeltester, preisSpeicher} from '../src/frische.js';
import {_reset, pricesSince, seenPrice} from '../src/prices.js';
import {pruefAngaben, pruefePreis, setPruefProviders} from '../src/preispruefung.js';

test('Preisspeicher: jung genug kommt aus dem Speicher, danach wird neu gefragt, die Uhrzeit stimmt', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'frische-'));
	try {
		const speicher = preisSpeicher(dir);
		let fragen = 0;
		const holen = async () => ({preis: 10 + fragen++});
		const a = await speicher('k', holen), b = await speicher('k', holen);
		assert.deepEqual([a.wert.preis, b.wert.preis, fragen], [10, 10, 1]);
		assert.equal(a.stand, b.stand);
		// Datei 11 Minuten älter machen: die normale Suche fragt neu, die Übersicht (3 h) nicht
		const datei = join(dir, readdirSync(dir)[0]), alt = Date.now() - 11 * 60e3;
		const altern = () => writeFileSync(datei, JSON.stringify({...JSON.parse(readFileSync(datei, 'utf8')), t: alt}));
		altern();
		const c = await speicher('k', holen, {maxAlterMs: 3 * 3600e3});
		assert.equal(c.wert.preis, 10); assert.equal(Date.parse(c.stand), alt);
		assert.equal((await speicher('k', holen)).wert.preis, 11);
		// Anbieter antwortet nicht: alter Preis mit seiner alten Uhrzeit, bei der Nachfrage vor dem Buchen aber ein Fehler
		altern();
		const kaputt = async () => { throw new Error('HTTP 503'); };
		const d = await speicher('k', kaputt);
		assert.equal(d.wert.preis, 11); assert.equal(Date.parse(d.stand), alt);
		await assert.rejects(speicher('k', kaputt, {maxAlterMs: 60e3, ersatz: false}), /503/);
	} finally { rmSync(dir, {recursive: true, force: true}); }
	assert.equal(aeltester(['2027-01-02T10:00:00Z', null], '2027-01-02T09:00:00Z'), '2027-01-02T09:00:00.000Z');
	assert.equal(aeltester([null]), null);
});

const stand = '2027-01-10T10:00:00.000Z';
const FLIX = {art: 'flix', von: '40da3d5e-8646-11e6', nach: '40d901a5-8646-11e6', tag: '2027-02-10', dep: '2027-02-10T08:40:00+01:00', ab: 'Essen Hbf', an: 'München ZOB', personen: 2};
const flug = (line, von, nach, dep, price, mehr = {}) => ({line, fromIata: von, toIata: nach, dep, price, stand, bookingUrl: 'https://kiwi.com/u/' + price, ...mehr});

test('Preis prüfen: genau diese Busfahrt, sonst „nicht mehr im Angebot“', async () => {
	const gefragt = [];
	setPruefProviders({flix: {searchTrips: async (...a) => { gefragt.push(a); return [
		{dep: '2027-02-10T06:15:00+01:00', from: 'Essen Hbf', to: 'München ZOB', price: 9, stand},
		{dep: '2027-02-10T07:40:00.000Z', from: 'Essen Hbf', to: 'München ZOB', price: 33.333, stand}]; }}});
	assert.deepEqual(await pruefePreis(pruefAngaben(FLIX)), {preis: 33.33, stand});
	assert.equal(gefragt[0][3], 2);
	assert.equal(gefragt[0][4].ersatz, false, 'kein alter Preis als Antwort');
	assert.deepEqual(await pruefePreis(pruefAngaben({...FLIX, dep: '2027-02-10T09:00:00+01:00'})), {weg: true, stand});
	setPruefProviders();
});

test('Preis prüfen: zwei einzelne Flüge zusammen, Hin und zurück auf einem Ticket, eingegrenzt auf Abflugstunde und Umstiege', async () => {
	const fragen = [];
	setPruefProviders({kiwi: {
		searchFlights: async (von, nach, tag, o) => { fragen.push([von, nach, tag, o.genau]); return von[0] === 'DUS' ? [flug('EW 9442', 'DUS', 'BCN', '2027-02-10T15:35:00Z', 52)] : [flug('FR2507', 'BCN', 'CGN', '2027-02-14T12:00:00Z', 20)]; },
		searchRoundTrips: async (von, nach, o) => { fragen.push([von, nach, o.von, o.rueckVon, o.genau]); return [
			{price: 90, stand, bookingUrl: 'https://kiwi.com/u/rt', hin: flug('EW9442', 'DUS', 'BCN', '2027-02-10T15:35:00Z', 0), rueck: flug('FR2507', 'BCN', 'CGN', '2027-02-14T12:00:00Z', 0)}]; },
	}});
	const fluege = [{von: 'DUS', nach: 'BCN', tag: '2027-02-10', line: 'EW9442', dep: '2027-02-10T15:35:00.000Z'}, {von: 'BCN', nach: 'CGN', tag: '2027-02-14', line: 'FR2507', dep: '2027-02-14T12:00:00.000Z'}];
	const einzeln = await pruefePreis(pruefAngaben({art: 'flug', gepaeck: 'klein', personen: 1, fluege}));
	assert.deepEqual([einzeln.preis, einzeln.einzeln, einzeln.links], [72, [52, 20], ['https://kiwi.com/u/52', 'https://kiwi.com/u/20']]);
	assert.deepEqual(fragen[0], [['DUS'], ['BCN'], '2027-02-10', {ab: 16, umstiege: 0}]);
	const rt = await pruefePreis(pruefAngaben({art: 'hinrueck', gepaeck: 'klein', personen: 1, fluege}));
	assert.equal(rt.preis, 90);
	assert.deepEqual(fragen.at(-1), [['DUS', 'CGN'], ['BCN'], '2027-02-10', '2027-02-14', {ab: 16, rueckAb: 13, umstiege: 0}]);
	const andererTag = fluege.map(f => ({...f, line: 'XX1'}));
	assert.equal((await pruefePreis(pruefAngaben({art: 'flug', gepaeck: 'klein', personen: 1, fluege: andererTag}))).weg, true);
	setPruefProviders();
});

test('Preis prüfen: Unbekanntes und Eingeschleustes geht nicht an die Anbieter', () => {
	for (const x of [null, {}, {art: 'bahn'}, {...FLIX, von: '../cms'}, {...FLIX, personen: 20}, {...FLIX, tag: 'morgen'}, {...FLIX, dep: 'x'},
		{art: 'flug', gepaeck: 'klein', fluege: []}, {art: 'flug', gepaeck: 'alles', fluege: [{von: 'DUS', nach: 'BCN', tag: '2027-02-10', line: 'EW1', dep: stand}]},
		{art: 'flug', gepaeck: 'klein', fluege: [{von: 'DUS,CGN', nach: 'BCN', tag: '2027-02-10', line: 'EW1', dep: stand}]}, {art: 'hinrueck', gepaeck: 'klein', fluege: [{von: 'DUS', nach: 'BCN', tag: '2027-02-10', line: 'EW1', dep: stand}]}])
		assert.equal(pruefAngaben(x), null, JSON.stringify(x));
	assert.deepEqual(Object.keys(pruefAngaben({...FLIX, extra: 'x'})).sort(), ['ab', 'an', 'art', 'dep', 'nach', 'personen', 'tag', 'von']);
});

test('Bahnpreise von Hand zählen 3 Tage, danach nicht mehr (auch ohne neuen Eintrag)', () => {
	const vor = (tage) => new Date(Date.now() - tage * 864e5).toISOString(), dep = new Date(Date.now() + 20 * 864e5).toISOString();
	const preis = (price, tage) => ({fromEva: '8000080', toEva: '8000261', dep, arr: null, price, currency: 'EUR', quelle: 'hand', trains: [], capturedAt: vor(tage)});
	_reset([preis(19.99, 4)]);
	assert.equal(seenPrice('8000080', '8000261', dep).preis, null);
	assert.equal(pricesSince(null).length, 0);
	_reset([preis(19.99, 4), preis(29.99, 2)]);
	assert.equal(seenPrice('8000080', '8000261', dep).preis.price, 29.99);
	assert.equal(pricesSince(null).length, 1);
	_reset();
});
