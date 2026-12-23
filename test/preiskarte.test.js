import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {busZiele} from '../src/planner.js';

const karte = JSON.parse(readFileSync(new URL('../web/karte-welt.json', import.meta.url), 'utf8'));
/** Alle Eckpunkte eines Pfads aus „M x y l dx dy …“ in Grad. */
const punkte = (pfad) => pfad.split('M').filter(Boolean).flatMap(ring => {
	const z = ring.match(/-?\d+/g).map(Number), aus = [];
	for (let i = 0, x = 0, y = 0; i < z.length; i += 2) { x += z[i]; y += z[i + 1]; aus.push([x / karte.s, -y / karte.s]); }
	return aus;
});

test('Die Weltkarte kennt alle Länder und liegt richtig', () => {
	const laender = new Map(karte.laender);
	for (const code of ['DE', 'FR', 'ES', 'IT', 'GR', 'TR', 'US', 'BR', 'JP', 'AU', 'ZA']) assert.ok(laender.has(code), `${code} fehlt`);
	const de = punkte(laender.get('DE')), lon = de.map(p => p[0]), lat = de.map(p => p[1]);
	assert.ok(Math.abs(Math.min(...lon) - 5.9) < .2 && Math.abs(Math.max(...lon) - 15) < .2, 'Deutschland liegt zwischen 5,9 und 15 Grad Ost');
	assert.ok(Math.abs(Math.min(...lat) - 47.3) < .2 && Math.abs(Math.max(...lat) - 55.05) < .2, 'Deutschland liegt zwischen 47,3 und 55 Grad Nord');
	for (const [, pfad] of karte.laender) for (const [x, y] of punkte(pfad)) assert.ok(Math.abs(x) <= 180.5 && Math.abs(y) <= 90, `außerhalb der Welt: ${x} ${y}`);
});

test('Server und exe liefern die Weltkarte mit aus', () => {
	const lies = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
	assert.match(lies('src/server.js'), /karte-\(europa\|welt\)/);
	assert.match(lies('scripts/build-exe.mjs'), /'web\/karte-welt\.json'/);
});

test('Flixbus: nahe Ziele stehen mit Deutschlandticket am Ende, ohne nicht', () => {
	const O = {lat: 51.518, lon: 7.459}, z = (name, land, lat, lon, min) => ({name, land, lat, lon, min, beliebt: 1});
	const r = [z('Essen', 'de', 51.451, 7.013, 5), z('Venlo', 'nl', 51.364, 6.171, 12), z('Berlin', 'DE', 52.525, 13.369, 11.38), z('Paris', 'fr', 48.86, 2.35, 24), z('Unbekannt', 'de', null, null, 30), z('Ausgebucht', 'de', 50, 8, null)];
	const mit = busZiele(r, O, {deutschlandticket: true});
	assert.deepEqual(mit.map(x => x.name), ['Berlin', 'Venlo', 'Paris', 'Unbekannt', 'Essen']);
	assert.deepEqual(mit.filter(x => x.nah).map(x => x.name), ['Essen']); // Venlo liegt im Ausland, das D-Ticket hilft dort nur manchmal
	assert.deepEqual(busZiele(r, O, {deutschlandticket: false}).map(x => x.name), ['Essen', 'Berlin', 'Venlo', 'Paris', 'Unbekannt']);
	assert.deepEqual(busZiele(r, O, {deutschlandticket: false, budget: 12}).map(x => x.name), ['Essen', 'Berlin', 'Venlo']);
});
