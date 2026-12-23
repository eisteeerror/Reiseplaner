import test from 'node:test';
import assert from 'node:assert/strict';
import {reisedokumente, stufe} from '../src/reisehinweise.js';

test('Reisewarnung: stärkste Stufe zuerst', () => {
	assert.equal(stufe({warning: true, partialWarning: true}), 'Reisewarnung');
	assert.equal(stufe({partialWarning: true}), 'Teilreisewarnung');
	assert.equal(stufe({}), null);
});
test('Abschnitt Reisedokumente aus dem HTML des Auswärtigen Amts', () => {
	const html = '<h3>Einreise und Zoll</h3><p>x</p><h3>Reisedokumente</h3><p>Reisepass: Ja</p><ul><li>Personalausweis: Nein</li></ul><h3>Minderjährige</h3><p>y</p>';
	assert.equal(reisedokumente(html), 'Reisepass: Ja\nPersonalausweis: Nein');
	assert.equal(reisedokumente('<p>nichts</p>'), null);
});
