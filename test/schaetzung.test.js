import {test} from 'node:test';
import assert from 'node:assert/strict';
import {vorlaufFaktor, zeitFaktor} from '../src/planner.js';
import {_setzeFerien} from '../src/ferien.js';

test('Vorlauf-Faktor nach vzbv-Medianen', () => {
	assert.equal(vorlaufFaktor(3), 1.56);
	assert.equal(vorlaufFaktor(21), 1);
	assert.equal(vorlaufFaktor(84), 0.56);
	assert.ok(vorlaufFaktor(14) > 1 && vorlaufFaktor(14) < 1.56);
	assert.ok(vorlaufFaktor(50) < 1 && vorlaufFaktor(50) > 0.56);
});

test('Wochentag und Ferienbeginn', () => {
	const heute = new Date('2027-01-01T10:00:00Z');
	// 22.1.2027 ist ein Freitag, 26.1. ein Dienstag, beide 3 Wochen + x Tage voraus
	const fr = zeitFaktor('2027-01-22', {heute}).f, di = zeitFaktor('2027-01-26', {heute}).f;
	assert.ok(fr > di * 1.5, `Freitag ${fr} vs Dienstag ${di}`);
	_setzeFerien(2027, [{start: '2027-03-22', ende: '2027-04-03', laender: ['NW']}]);
	const ohne = zeitFaktor('2027-03-13', {heute}).f, mit = zeitFaktor('2027-03-20', {heute});
	assert.ok(mit.gruende.includes('Ferienbeginn'));
	assert.ok(zeitFaktor('2027-03-20', {heute, geeicht: true}).f > mit.f, 'geeicht: frühe Buchung nicht doppelt abziehen');
	assert.ok(ohne > 0);
});
