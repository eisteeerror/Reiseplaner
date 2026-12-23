import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, statSync} from 'node:fs';

const ordner = new URL('../web/bilder/', import.meta.url);
const bilder = JSON.parse(readFileSync(new URL('bilder.json', ordner), 'utf8'));
const nachweis = readFileSync(new URL('BILDNACHWEIS.md', ordner), 'utf8');

test('Jedes Städtefoto hat beide Dateien, eine freie Lizenz und einen Nachweis', () => {
	assert.equal(new Set(bilder.map(b => b.id)).size, bilder.length, 'doppelte id');
	for (const b of bilder) {
		assert.match(b.id, /^[a-z]+$/);
		for (const art of ['gross', 'klein']) {
			const datei = new URL(`${b.id}-${art}.webp`, ordner);
			assert.ok(statSync(datei).size < 700_000, `${b.id}-${art} ist zu groß`);
			assert.equal(readFileSync(datei).toString('latin1', 8, 12), 'WEBP');
		}
		assert.match(b.lizenz, /^(CC0|Public domain|Gemeinfrei|FAL|Free Art|CC BY(-SA)? \d\.\d)/i, `${b.id}: ${b.lizenz}`);
		assert.doesNotMatch(b.lizenz, /NC|ND/);
		for (const feld of ['autor', 'motiv', 'titel', 'farbe']) assert.ok(b[feld], `${b.id}: ${feld} fehlt`);
		for (const url of [b.quelle, b.lizenzUrl]) assert.match(url, /^https:\/\//);
		assert.ok(nachweis.includes(`| \`${b.id}\` |`), `${b.id} fehlt in BILDNACHWEIS.md`);
	}
});

test('Im Bilderordner liegt nichts ohne Eintrag', () => {
	const erlaubt = new Set(['bilder.json', 'BILDNACHWEIS.md', ...bilder.flatMap(b => [`${b.id}-gross.webp`, `${b.id}-klein.webp`])]);
	assert.deepEqual(readdirSync(ordner).filter(f => !erlaubt.has(f)), []);
});
