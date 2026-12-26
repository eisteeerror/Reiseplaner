// „Preis jetzt prüfen“: fragt genau eine Fahrt noch einmal beim Anbieter ab, bevor du buchst.
// Nur kostenlose Quellen (Flixbus, Kiwi.com). Google Flights kostet je Nachfrage eine SerpApi-Suche und bleibt deshalb außen vor,
// bahn.de lässt keine automatischen Preisabfragen zu.
import * as flixReal from './providers/flixbus.js';
import * as kiwiReal from './providers/kiwi.js';
import {JETZT_MS, aeltester} from './frische.js';
import {personenLink} from './planner.js';
import {zeitzone} from './airports.js';

let flix = flixReal, kiwi = kiwiReal;
export function setPruefProviders(p = {}) { flix = p.flix || flixReal; kiwi = p.kiwi || kiwiReal; }

const FRISCHE = {maxAlterMs: JETZT_MS, ersatz: false}; // ein alter Preis hilft hier nicht: dann lieber sagen, dass es nicht geklappt hat
const TAG = /^\d{4}-\d{2}-\d{2}$/, IATA = /^[A-Z]{3}$/;
const text = (s, n = 160) => typeof s === 'string' && s.length > 0 && s.length <= n;
const zeit = (s) => typeof s === 'string' && s.length <= 40 && !Number.isNaN(Date.parse(s));
const gleich = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) < 60e3;
const norm = (s) => String(s).replace(/\s+/g, '').toUpperCase();

/** Angaben aus der Seite prüfen: nur Bekanntes geht an die Anbieter weiter. Gibt null zurück, wenn etwas nicht stimmt. */
export function pruefAngaben(x) {
	if (!x || typeof x !== 'object') return null;
	const personen = Number(x.personen ?? 1);
	if (!Number.isInteger(personen) || personen < 1 || personen > 9) return null;
	if (x.art === 'flix') {
		if (![x.von, x.nach].every(s => typeof s === 'string' && /^[0-9a-f-]{8,40}$/i.test(s)) || !TAG.test(x.tag || '') || !zeit(x.dep) || !text(x.ab) || !text(x.an)) return null;
		return {art: 'flix', von: x.von, nach: x.nach, tag: x.tag, dep: x.dep, ab: x.ab, an: x.an, personen};
	}
	if (x.art === 'flug' || x.art === 'hinrueck') {
		const f = Array.isArray(x.fluege) ? x.fluege : [];
		if (f.length < 1 || f.length > 3 || (x.art === 'hinrueck' && f.length !== 2) || !['klein', 'hand', 'koffer', 'beides'].includes(x.gepaeck)) return null;
		if (!f.every(y => IATA.test(y?.von || '') && IATA.test(y.nach || '') && TAG.test(y.tag || '') && zeit(y.dep) && text(y.line, 200))) return null;
		return {art: x.art, gepaeck: x.gepaeck, personen, fluege: f.map(({von, nach, tag, line, dep}) => ({von, nach, tag, line, dep}))};
	}
	return null;
}

const stunde = (f) => Number(new Date(f.dep).toLocaleTimeString('de-DE', {timeZone: zeitzone(f.von) || 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23'}).replace(/\D/g, '')); // Ortszeit am Abflughafen
const umstiege = (f) => f.line.split(' + ').length - 1;
const billigster = (l) => l.sort((a, b) => a.price - b.price)[0] || null;
const rund = (n) => Math.round(n * 100) / 100;

/** {preis, stand, einzeln, links} oder {weg: true, stand}: Der Anbieter führt diese Fahrt gerade nicht mehr.
 *  preis gilt pro Person, wie überall. Wirft, wenn der Anbieter nicht antwortet. */
export async function pruefePreis(x) {
	const jetzt = () => new Date().toISOString();
	if (x.art === 'flix') {
		const l = await flix.searchTrips({id: x.von, name: ''}, {id: x.nach, name: ''}, x.tag, x.personen, FRISCHE);
		const t = billigster(l.filter(t => gleich(t.dep, x.dep) && t.from === x.ab && t.to === x.an));
		return t ? {preis: rund(t.price), stand: t.stand} : {weg: true, stand: l[0]?.stand || jetzt()};
	}
	const passt = (f, w) => f.fromIata === w.von && f.toIata === w.nach && gleich(f.dep, w.dep) && norm(f.line) === norm(w.line);
	const treffer = [];
	if (x.art === 'hinrueck') {
		const [h, r] = x.fluege, naechte = Math.round((Date.parse(r.tag) - Date.parse(h.tag)) / 864e5);
		const l = await kiwi.searchRoundTrips([...new Set([h.von, r.nach])], [...new Set([h.nach, r.von])], {von: h.tag, bis: h.tag, nMin: Math.max(0, naechte - 2), nMax: Math.max(0, naechte),
			rueckVon: r.tag, rueckBis: r.tag, gepaeck: x.gepaeck, personen: x.personen,
			genau: {ab: stunde(h), rueckAb: stunde(r), umstiege: Math.max(umstiege(h), umstiege(r))}, frische: FRISCHE});
		const t = billigster(l.filter(y => passt(y.hin, h) && passt(y.rueck, r)));
		if (!t) return {weg: true, stand: l[0]?.stand || jetzt()};
		treffer.push(t);
	} else for (const w of x.fluege) {
		const l = await kiwi.searchFlights([w.von], [w.nach], w.tag, {gepaeck: x.gepaeck, personen: x.personen, genau: {ab: stunde(w), umstiege: umstiege(w)}, frische: FRISCHE});
		const t = billigster(l.filter(f => passt(f, w)));
		if (!t) return {weg: true, stand: l[0]?.stand || jetzt()};
		treffer.push(t);
	}
	return {preis: rund(treffer.reduce((n, t) => n + t.price, 0)), stand: aeltester(treffer.map(t => t.stand)) || jetzt(), einzeln: treffer.map(t => rund(t.price)),
		links: treffer.map(t => personenLink(t.bookingUrl, x.personen))};
}
