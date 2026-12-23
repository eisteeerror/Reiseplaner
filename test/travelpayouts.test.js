// Offline-Test für den Travelpayouts-Anschluss: gefälschte Antwort im Format von aviasales/v3/prices_for_dates.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rmSync} from 'node:fs';
import {inRoot} from '../src/paths.js';

test('cheapestDates liest Preise, Tage und Links', async () => {
	process.env.TRAVELPAYOUTS_TOKEN = 'TEST';
	rmSync(inRoot('.cache', 'travelpayouts'), {recursive: true, force: true});
	let gefragt = null;
	globalThis.fetch = async (url, opts) => {
		gefragt = {url: String(url), token: opts.headers['X-Access-Token']};
		return {ok: true, status: 200, json: async () => ({success: true, currency: 'eur', data: [
			{origin: 'DUS', destination: 'MDE', origin_airport: 'DUS', destination_airport: 'MDE', price: 412, airline: 'UX', departure_at: '2027-02-12T10:30:00+01:00', transfers: 1, link: '/search/DUS1202MDE1?t=x'},
			{origin: 'DUS', destination: 'MDE', price: 'kaputt', departure_at: '2027-02-13T10:30:00+01:00'}]})};
	};
	const {cheapestDates} = await import('../src/providers/travelpayouts.js?t=' + Date.now());
	const r = await cheapestDates('DUS', 'MDE', '2027-02');
	assert.equal(gefragt.token, 'TEST');
	assert.match(gefragt.url, /origin=DUS&destination=MDE&departure_at=2027-02/);
	assert.equal(r.length, 1);
	assert.deepEqual([r[0].day, r[0].price, r[0].from, r[0].to], ['2027-02-12', 412, 'DUS', 'MDE']);
	assert.equal(r[0].link, 'https://www.aviasales.com/search/DUS1202MDE1?t=x');
	delete process.env.TRAVELPAYOUTS_TOKEN;
});
