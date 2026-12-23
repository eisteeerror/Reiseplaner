import {test} from 'node:test';
import assert from 'node:assert/strict';
import {staySauber} from '../src/unterkunft-extra.js';

test('unsichtbare Zeichen raus, Link bleibt nutzbar', () => {
	const s = staySauber({name: '\u200FUrban Centre City Hostel\u200F', kind: 'hostel', link: '\u200Fhttps://example.org/hostel'}, 'Amsterdam');
	assert.equal(s.name, 'Urban Centre City Hostel');
	assert.equal(s.link, 'https://example.org/hostel');
	const ohne = staySauber({name: 'X', kind: 'hotel', link: 'http://nur-http.example'}, 'Amsterdam');
	assert.match(ohne.link, /^https:\/\/www\.google\.com\/travel\/search\?q=X%20Amsterdam/);
});

test('Camping und Schlafsaal erkennen', () => {
	assert.equal(staySauber({name: 'Camping Zeeburg', kind: 'hotel'}).kind, 'camping');
	assert.equal(staySauber({name: 'Hotel Sonne', kind: 'hotel'}).kind, 'hotel');
	assert.equal(staySauber({name: 'Wombats', kind: 'hostel', description: 'Bed in 6-Bed Mixed Dorm'}).proBett, true);
	assert.equal(staySauber({name: 'Hotel Sonne', kind: 'hotel'}).proBett, undefined);
});
