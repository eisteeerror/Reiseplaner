import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, utimesSync, existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

test('Zwischenspeicher: Abgelaufenes und Übergröße werden gelöscht, Preise bleiben', async () => {
	const root = mkdtempSync(join(tmpdir(), 'rp-cache-'));
	const {cacheAufraeumen} = await import('../src/cache.js');
	const c = join(root, '.cache');
	mkdirSync(join(c, 'transitous'), {recursive: true}); mkdirSync(join(c, 'kiwi'), {recursive: true});
	writeFileSync(join(c, 'bahnde-preise.json'), '{}');
	const alt = join(c, 'transitous', 'alt.json'), neu = join(c, 'transitous', 'neu.json'), k = join(c, 'kiwi', 'k.json');
	writeFileSync(alt, 'x'); writeFileSync(neu, 'x'.repeat(2 * 1048576)); writeFileSync(k, 'x'.repeat(1048576));
	const vor = (h) => (Date.now() - h * 3600e3) / 1000;
	utimesSync(alt, vor(30), vor(30)); utimesSync(k, vor(2), vor(2));
	const r = cacheAufraeumen({maxMb: 2.5, dir: c});
	assert.equal(existsSync(alt), false);
	assert.equal(existsSync(k), false, 'älteste Datei fliegt bei Übergröße raus');
	assert.equal(existsSync(neu), true);
	assert.equal(existsSync(join(c, 'bahnde-preise.json')), true);
	assert.equal(r.geloescht, 2);
});
