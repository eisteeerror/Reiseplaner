import {test} from 'node:test';
import assert from 'node:assert/strict';
import {skyscannerLink} from '../src/links.js';
import {inDeutschlandKoord} from '../src/deutschland.js';
import {anzeigeName, airportByIata} from '../src/airports.js';

test('Skyscanner-Link für Hin und zurück', () => {
	assert.equal(skyscannerLink('DUS', 'MDE', '2027-02-28', '2027-03-13'), 'https://www.skyscanner.de/transport/flights/dus/mde/270228/270313/?adultsv2=1&cabinclass=economy&rtn=1');
	assert.match(skyscannerLink('DUS', 'MDE', '2027-02-28'), /270228\/\?.*rtn=0/);
});

test('Liegt ein Bahnhof in Deutschland?', () => {
	assert.equal(inDeutschlandKoord(51.5179, 7.459), true); // Dortmund
	assert.equal(inDeutschlandKoord(52.309, 4.762), false); // Schiphol
	assert.equal(inDeutschlandKoord(50.845, 4.357), false); // Brüssel
	assert.equal(inDeutschlandKoord(54.774, 9.4365), true); // Flensburg
});

test('Deutsche Anzeigenamen für Flughäfen', () => {
	assert.equal(anzeigeName(airportByIata('BRU')), 'Brüssel');
	assert.equal(anzeigeName(airportByIata('CGN')), 'Köln');
	assert.equal(anzeigeName(airportByIata('FMO')), 'Münster Osnabrück');
});
