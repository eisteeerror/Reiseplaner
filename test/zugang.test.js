import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {envSetzen, zugangPruefen, zugangSpeichern, zugangStatus} from '../src/zugang.js';

test('envSetzen ersetzt, hängt an, entfernt und lässt den Rest stehen', () => {
	const alt = '\uFEFF# Kommentar\r\nANDERES=1\r\nSERPAPI_KEY=alt\r\nX=2\r\n';
	assert.equal(envSetzen(alt, 'SERPAPI_KEY', 'neu12345'), '\uFEFF# Kommentar\r\nANDERES=1\r\nSERPAPI_KEY=neu12345\r\nX=2\r\n');
	assert.equal(envSetzen(alt, 'SERPAPI_KEY', null), '\uFEFF# Kommentar\r\nANDERES=1\r\nX=2\r\n');
	assert.equal(envSetzen('A=1', 'TRAVELPAYOUTS_TOKEN', 'abcdefgh'), 'A=1\nTRAVELPAYOUTS_TOKEN=abcdefgh\n');
	assert.equal(envSetzen('', 'SERPAPI_KEY', 'abcdefgh'), 'SERPAPI_KEY=abcdefgh\n');
	assert.equal(envSetzen('SERPAPI_KEY=a\nSERPAPI_KEY=b\n', 'SERPAPI_KEY', 'cccccccc'), 'SERPAPI_KEY=cccccccc\n');
});

test('zugangPruefen lehnt Unbekanntes und eingeschleuste Zeilen ab', () => {
	assert.ok(zugangPruefen('anthropic', 'abcdefgh'));
	assert.ok(zugangPruefen('serpapi', 'abc\nREISE_DEMO=1'));
	assert.ok(zugangPruefen('serpapi', 'mit leerzeichen 123'));
	assert.ok(zugangPruefen('serpapi', 'kurz'));
	assert.equal(zugangPruefen('serpapi', 'a1b2c3d4e5f6'), null);
	assert.equal(zugangPruefen('travelpayouts', null), null);
});

test('zugangSpeichern schreibt die .env und setzt den Wert sofort', () => {
	const d = join(mkdtempSync(join(tmpdir(), 'zug-')), '.env');
	writeFileSync(d, 'CONTACT_X=1\n');
	const vorher = process.env.TRAVELPAYOUTS_TOKEN;
	zugangSpeichern('travelpayouts', 'token1234abcd', d);
	assert.equal(readFileSync(d, 'utf8'), 'CONTACT_X=1\nTRAVELPAYOUTS_TOKEN=token1234abcd\n');
	assert.equal(zugangStatus().travelpayouts, true);
	zugangSpeichern('travelpayouts', null, d);
	assert.equal(readFileSync(d, 'utf8'), 'CONTACT_X=1\n');
	assert.equal(zugangStatus().travelpayouts, false);
	assert.throws(() => zugangSpeichern('serpapi', 'a\nb', d), /Buchstaben/);
	if (vorher != null) process.env.TRAVELPAYOUTS_TOKEN = vorher;
});
