import test from 'node:test';
import assert from 'node:assert/strict';
process.env.REISE_JAHR_PAUSE_MS = '0';
const J = await import('../src/jahressuche.js');

const flug = (hin, rueck, price, from = 'DUS') => ({price, bookingUrl: null,
	hin: {fromIata: from, toIata: 'MDE', dep: hin + 'T10:00:00Z', arr: hin + 'T22:00:00Z', depTz: 'Europe/Berlin', legs: [{carrier: 'Iberia'}, {carrier: 'Iberia'}]},
	rueck: {fromIata: 'MDE', toIata: from, dep: rueck + 'T10:00:00Z', arr: rueck + 'T23:00:00Z', depTz: 'America/Bogota', legs: [{carrier: 'Iberia'}]}});

test('Langer Zeitraum: Woche für Woche, bester Termin je Woche, Fehler hält an', async () => {
	let aufrufe = 0, fehlerAb = Infinity;
	J._setKiwi({searchRoundTrips: async (from, to, {von, nMin}) => {
		aufrufe++;
		if (aufrufe >= fehlerAb) throw new Error('429 zu viele Anfragen');
		const r = new Date(von + 'T12:00:00Z'); r.setUTCDate(r.getUTCDate() + nMin);
		return [flug(von, r.toISOString().slice(0, 10), 800 + aufrufe), flug(von, r.toISOString().slice(0, 10), 900 + aufrufe)];
	}});
	const h = new Date(); h.setUTCDate(h.getUTCDate() + 10); const von = h.toISOString().slice(0, 10);
	h.setUTCDate(h.getUTCDate() + 60); const bis = h.toISOString().slice(0, 10);
	fehlerAb = 4;
	const s = await J.jahresStart({origin: 'Dortmund', destination: 'Medellín', von, bis, nMin: 14, nMax: 14, contact: 'test@example.org'});
	assert.equal(s.status, 'laeuft');
	for (let i = 0; i < 50 && J.jahresStatus().laeuft; i++) await new Promise(r => setTimeout(r, 20));
	let st = J.jahresStatus();
	assert.equal(st.status, 'fehler'); // nach dem Fehler angehalten, nicht nachgebohrt
	assert.equal(aufrufe, 4);
	assert.ok(st.wochen.length >= 1 && st.wochen.every(w => w.best), JSON.stringify(st.wochen));
	fehlerAb = Infinity;
	J.jahresFortsetzen();
	for (let i = 0; i < 50 && J.jahresStatus().laeuft; i++) await new Promise(r => setTimeout(r, 20));
	st = J.jahresStatus();
	assert.equal(st.status, 'fertig');
	assert.equal(st.erledigt, st.gesamt);
	assert.equal(st.wochen.length, st.wochenGesamt); // so viele Säulen zeichnet die Seite
	assert.equal(st.beste[0].fromName, 'Düsseldorf');
	assert.ok(st.beste[0].price <= st.beste.at(-1).price);
	J.jahresLoeschen();
});
