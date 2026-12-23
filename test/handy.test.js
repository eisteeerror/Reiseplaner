import test from 'node:test';
import assert from 'node:assert/strict';
import {istPrivat} from '../src/handy.js';
import {qrMatrix} from '../src/qr.js';

test('Handy-Zugang: nur private Adressen', () => {
	for (const a of ['192.168.178.20', '10.0.0.5', '172.16.1.1', '172.31.255.1', '::ffff:192.168.1.2', 'fd12::1', '127.0.0.1']) assert.ok(istPrivat(a), a);
	for (const a of ['8.8.8.8', '172.32.0.1', '100.64.0.1', '192.0.2.2', '::ffff:1.2.3.4', '2001:db8::1', '']) assert.ok(!istPrivat(a), a);
});

test('QR-Code: Größe passt zur Version', () => {
	assert.equal(qrMatrix('hi').length, 21);
	assert.equal(qrMatrix('http://192.168.178.123:3457/?k=AbCdEfGhIjKlMnOpQrStUvWx').length, 33); // Version 4
	assert.throws(() => qrMatrix('x'.repeat(300)));
});
