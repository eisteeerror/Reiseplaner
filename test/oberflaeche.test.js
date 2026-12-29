import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// Reine Funktionen der Seite, ohne Browser geprüft: aus web/index.html herausgeschnitten
const seite = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const planer = readFileSync(new URL('../src/planner.js', import.meta.url), 'utf8');
const holen = (...anfaenge) => {
	const code = anfaenge.map(a => { const i = seite.indexOf(a); assert.ok(i > 0, a); return a.startsWith('function') ? seite.slice(i, seite.indexOf('\n}\n', i) + 3) : seite.slice(i, seite.indexOf('\n', i)); }).join('\n');
	return new Function(`${code}\nreturn {${anfaenge.map(a => a.match(/^(?:function|const) (\w+)/)[1])}};`)();
};

test('Kurzfassung zum Ausweis folgt dem Text des Auswärtigen Amts', () => {
	const {ausweisKurz} = holen('function ausweisKurz(');
	const text = (perso, pass = 'Ja') => `Die Einreise ist möglich:\nReisepass: ${pass}\nVorläufiger Reisepass: Ja\nPersonalausweis: ${perso}\nVorläufiger Personalausweis: Nein`;
	assert.equal(ausweisKurz(text('Ja')), 'Personalausweis reicht.');
	assert.equal(ausweisKurz(text('Ja, aber siehe Anmerkungen')), 'Personalausweis reicht nur mit Einschränkung.');
	assert.equal(ausweisKurz(text('Nein.', 'Ja.')), 'Reisepass nötig, Visum bitte prüfen.');
	assert.equal(ausweisKurz(text('Nein, Ausnahme: Gibraltar')), 'Reisepass nötig, Visum bitte prüfen.');
	assert.equal(ausweisKurz(text('Nein', 'Ja, mit ESTA oder Visum')), 'Reisepass nötig mit ESTA oder Visum.');
	// Nur „Vorläufiger Personalausweis: Ja“ darf nicht als „Personalausweis reicht“ gelten
	assert.equal(ausweisKurz('Vorläufiger Personalausweis: Ja'), '');
	for (const leer of [null, undefined, '', 'Bitte bei der Botschaft erkundigen.']) assert.equal(ausweisKurz(leer), '');
});

test('Ausgefallene Verbindungen stehen in jeder Sortierung unten', () => {
	const {rank} = holen('const gesamtMin =', 'const faehrt =', 'function rank(');
	const o = (name, price, durationMin, ausfall) => ({name, price, durationMin, ausfall});
	const liste = [o('fällt aus', 0, 10, true), o('teuer', 90, 60), o('langsam', 20, 300)];
	for (const mode of ['cheapest', 'fastest', 'balanced']) assert.equal(rank(liste, {mode, valueOfTime: 12}).at(-1).name, 'fällt aus', mode);
	assert.equal(rank(liste, {mode: 'cheapest', valueOfTime: 12})[0].name, 'langsam');
});

test('Nach der Preisnachfrage bleibt die aufgeklappte Karte liegen, zugeklappt rückt sie an ihren Platz', () => {
	const {rank} = holen('const gesamtMin =', 'const faehrt =', 'function rank(');
	const namen = (l, mode = 'cheapest') => rank(l, {mode, valueOfTime: 0}).map(o => o.name).join();
	const bus = {name: 'bus', price: 45, durationMin: 100, haengt: {preis: 20}}, zug = {name: 'zug', price: 30, durationMin: 90};
	for (const mode of ['cheapest', 'balanced']) assert.equal(namen([zug, bus], mode), 'bus,zug', mode);
	assert.equal(bus.preisWert, 45, 'verglichen und ausgezeichnet wird mit dem neuen Preis');
	delete bus.haengt;
	assert.equal(namen([zug, bus]), 'zug,bus');
	Object.assign(bus, {price: 20, weg: true, haengt: {preis: 20}});
	assert.equal(namen([zug, bus]), 'bus,zug');
	assert.equal(bus.preisWert, Infinity, 'nicht mehr zu haben zählt nicht als günstig');
	delete bus.haengt;
	assert.equal(namen([zug, bus]), 'zug,bus');
});

test('Preisvergleich nennt nur Züge, deren Schätzung unter dem besten echten Preis anfängt', () => {
	const {preisVergleich} = holen('const faehrt =', 'function preisVergleich(');
	const zug = (name, lo, mehr = {}) => ({name, price: null, priceEstimate: {lo, hi: lo + 20}, ...mehr});
	const liste = [{price: 0}, {price: 27.38}, {price: 19, weg: true}, {price: 21, priceExtra: {lo: 10, hi: 20}}, zug('a', 20), zug('b', 30), zug('c', 18, {ausfall: true}), {price: null}];
	const v = preisVergleich(liste);
	assert.equal(v.best, 27.38, '0 € mit dem D-Ticket, ausgebuchte Fahrten und fehlende Aufschläge zählen nicht als bester Preis');
	assert.deepEqual(v.schlagen.map(o => o.name), ['a']);
	assert.deepEqual(preisVergleich([zug('a', 20)]), {best: null, schlagen: []});
});

test('Die Seite erkennt die Sätze des Planers zu Umstieg und Ausfall', () => {
	const {RISIKO_SATZ} = holen('const RISIKO_SATZ =');
	assert.ok(planer.includes('`Umstieg in ${r.bahnhof}: nur ${r.min} min. Züge wie der '), 'Satz in planner.js geändert: RISIKO_SATZ in web/index.html anpassen');
	assert.ok(planer.includes('`Fällt laut Echtzeit aus: '), 'Satz in planner.js geändert: fahrt() in web/index.html anpassen');
	assert.equal('Umstieg in Düsseldorf Hbf: nur 5 min. Züge wie der ICE 942 kommen dort bei 51 % der Fahrten mehr als 8 min zu spät (DB-Statistik, November 2026).'.replace(RISIKO_SATZ, ''), 'Züge wie der ICE 942 kommen dort bei 51 % der Fahrten mehr als 8 min zu spät (DB-Statistik, November 2026).');
	assert.ok(!RISIKO_SATZ.test('Umstieg in Hamm: nur 5 min.'));
});

test('Eine Preisspanne mit gleichen Enden ist nur eine Zahl', () => {
	const {vonBis} = holen('const vonBis =');
	assert.equal(vonBis(25, 25), '25');
	assert.equal(vonBis(18, 30), '18–30');
	assert.ok(!/\.lo\}–\$\{/.test(seite), 'Spannen immer mit vonBis schreiben');
});

test('Nicht mehr buchbar: Der Link lädt zum Nachsehen ein, nicht zum Buchen', () => {
	const {linkText} = holen('const linkText =');
	assert.equal(linkText({label: 'Bei Flixbus buchen'}, {weg: true}), 'Bei Flixbus nachsehen');
	assert.equal(linkText({label: 'Bei Flixbus buchen'}, {}), 'Bei Flixbus buchen');
});

test('Wie lange Google-Flugpreise im Speicher bleiben, steht richtig auf der Seite', () => {
	const flights = readFileSync(new URL('../src/providers/flights.js', import.meta.url), 'utf8');
	assert.match(flights, /const TTL_MS = 12 \* 3600e3;/);
	assert.match(seite, /kommt mindestens 12 Stunden lang aus dem Speicher/);
});
