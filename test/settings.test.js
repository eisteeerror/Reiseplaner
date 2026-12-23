import {test} from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseArgs} from 'node:util';
import {defaults, loadConfig, cliOptions, fromCli, finalize} from '../src/settings.js';

test('Standard < Konfig-Datei < Kommandozeile', () => {
	const file = join(tmpdir(), 'reise-test.config.json');
	writeFileSync(file, JSON.stringify({maxPrice: 50, originRadiusKm: 100, modes: ['rail'], deutschlandticket: true}));
	const {values} = parseArgs({args: ['--max-price', '39,90', '--no-dticket', '--via-end', 'Augsburg Hbf,Ulm Hbf', '--max-hours', '7.5'], options: cliOptions()});
	const s = finalize({...defaults(), ...loadConfig(file), ...fromCli(values)});
	assert.equal(s.maxPrice, 39.9);          // CLI schlägt Datei
	assert.equal(s.originRadiusKm, 100);     // aus Datei
	assert.deepEqual(s.modes, ['rail']);     // aus Datei
	assert.equal(s.deutschlandticket, false);
	assert.deepEqual(s.extraDestHubs, ['Augsburg Hbf', 'Ulm Hbf']);
	assert.equal(s.maxDurationMin, 450);
	assert.equal(s.airportBufferMin, 90);    // Standard
	assert.equal(s.top, 100);                // mit Grenzen: alle zeigen
});
