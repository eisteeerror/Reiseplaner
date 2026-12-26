// „Langen Zeitraum durchsuchen“: Hin- und Rückflüge über Monate (bis rund elf Monate voraus), Woche für Woche im Hintergrund.
// Kiwi wird geschont: eine Abfrage nach der anderen mit Pause, bei einem Fehler hält die Suche an, statt nachzubohren.
// Der Stand liegt in .cache/jahressuche.json: Nach einem Neustart des Programms läuft eine unterbrochene Suche von selbst weiter.
// Anreise zum Flughafen und Google-Gegenprobe gibt es erst, wenn man einen Termin genau sucht (normale Suche).
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {inRoot} from './paths.js';
import * as kiwiReal from './providers/kiwi.js';
import {UEBERSICHT_MS} from './frische.js';
import {flughaefenFuer} from './planner.js';
import {airportByIata, anzeigeName} from './airports.js';
import {log} from './util.js';

const DATEI = inRoot('.cache', 'jahressuche.json');
export const MAX_TAGE_VORAUS = 330; // Flüge gibt es meist nur rund elf Monate im Voraus zu kaufen
const PAUSE_MS = Number(process.env.REISE_JAHR_PAUSE_MS ?? 8000);
let kiwi = kiwiReal;
export const _setKiwi = (k) => { kiwi = k; }; // für Tests

let job = null, laeuft = false, stopp = false;
try { job = JSON.parse(readFileSync(DATEI, 'utf8')); } catch {}
const sichern = () => { try { mkdirSync(dirname(DATEI), {recursive: true}); writeFileSync(DATEI, JSON.stringify(job)); } catch {} };

const plus = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const heute = () => new Date().toLocaleDateString('sv-SE', {timeZone: 'Europe/Berlin'});
const tagVon = (iso, tz) => new Date(iso).toLocaleDateString('sv-SE', {timeZone: tz || 'Europe/Berlin'});
const naechteZwischen = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 864e5);
const kurz = (r) => ({
	price: Math.round(r.price), hinTag: tagVon(r.hin.dep, r.hin.depTz), rueckTag: tagVon(r.rueck.dep, r.rueck.depTz),
	naechte: naechteZwischen(tagVon(r.hin.dep, r.hin.depTz), tagVon(r.rueck.dep, r.rueck.depTz)),
	// Nächte vor Ort: von der Ankunft am Ziel bis zum Rückflug (bei Nachtflügen eine weniger als zwischen den Abflugtagen)
	vorOrt: naechteZwischen(tagVon(r.hin.arr, r.hin.arrTz), tagVon(r.rueck.dep, r.rueck.depTz)),
	from: r.hin.fromIata, to: r.hin.toIata, zurueckNach: r.rueck.toIata,
	hinUmstiege: Math.max(0, (r.hin.legs?.length || 1) - 1), rueckUmstiege: Math.max(0, (r.rueck.legs?.length || 1) - 1),
	hinMin: Math.round((new Date(r.hin.arr) - new Date(r.hin.dep)) / 60e3), rueckMin: Math.round((new Date(r.rueck.arr) - new Date(r.rueck.dep)) / 60e3),
	airline: [...new Set((r.hin.legs || []).map(l => l.carrier).filter(Boolean))].slice(0, 2).join(', ') || null,
	bookingUrl: r.bookingUrl || null,
});

const ort = (iata) => { const a = iata && airportByIata(iata); return a ? anzeigeName(a) : iata; };
const mitNamen = (t) => t ? {...t, fromName: ort(t.from), zurueckNachName: ort(t.zurueckNach)} : null;
/** Öffentlicher Stand für die Seite (ohne interne Felder). */
export function jahresStatus() {
	if (!job) return {status: 'keine'};
	const wochen = job.wochen || [];
	const alle = wochen.flatMap(w => w.treffer || []);
	const beste = [...alle].sort((a, b) => a.price - b.price).slice(0, 5).map(mitNamen);
	return {status: job.status, laeuft, q: job.q, von: job.von, bis: job.bis, gekuerzt: job.gekuerzt || null, from: job.from, to: job.to,
		origin: job.origin, destination: job.destination, erledigt: job.erledigt, gesamt: job.stuecke.length, wochenGesamt: new Set(job.stuecke.map(s => s.von)).size, meldung: job.meldung || null,
		start: job.start, aktualisiert: job.aktualisiert, wochen: wochen.map(w => ({von: w.von, bis: w.bis, best: mitNamen(w.treffer?.[0]), anzahl: w.treffer?.length || 0})), beste};
}

/** Neue Suche anlegen und starten. q: Einstellungen wie bei der normalen Suche (konfig), dazu von, bis, nMin, nMax. */
export async function jahresStart(q) {
	if (laeuft) throw new Error('Es läuft schon eine Suche über einen langen Zeitraum. Bitte erst anhalten.');
	const h = heute(), grenze = plus(h, MAX_TAGE_VORAUS);
	let von = /^\d{4}-\d{2}-\d{2}$/.test(q.von || '') && q.von > h ? q.von : plus(h, 1);
	let bis = /^\d{4}-\d{2}-\d{2}$/.test(q.bis || '') ? q.bis : grenze;
	let gekuerzt = null;
	const nMin = Math.max(1, Math.min(60, Math.round(Number(q.nMin) || 14))), nMax = Math.max(nMin, Math.min(60, Math.round(Number(q.nMax) || nMin)));
	// bis = späteste Rückreise: Hinflüge höchstens bis bis − nMin
	let hinBis = plus(bis, -nMin);
	if (hinBis > grenze) { gekuerzt = `Flüge gibt es meist nur rund elf Monate im Voraus: gesucht werden Hinflüge bis ${grenze.split('-').reverse().join('.')}.`; hinBis = grenze; }
	if (hinBis < von) throw new Error('Der Zeitraum ist kürzer als die kürzeste Reise. Bitte die späteste Rückreise später legen oder weniger Nächte wählen.');
	const {O, D, from, to} = await flughaefenFuer(q);
	if (!from.length || !to.length) throw new Error('Keine Flughäfen in der Nähe von Start oder Ziel gefunden.');
	const gruppen = from.length > 8 ? [from.slice(0, Math.ceil(from.length / 2)), from.slice(Math.ceil(from.length / 2))] : [from];
	const stuecke = [];
	for (let a = von; a <= hinBis; a = plus(a, 7)) { const e = plus(a, 6) < hinBis ? plus(a, 6) : hinBis; for (const g of gruppen) stuecke.push({von: a, bis: e, from: g}); }
	job = {status: 'laeuft', q: {origin: q.origin, destination: q.destination, nMin, nMax, baggage: q.baggage || 'klein', adults: Math.max(1, q.adults || 1)},
		konfig: q, origin: O.name, destination: D.name, from, to, von, bis, gekuerzt, stuecke, erledigt: 0, wochen: [], start: new Date().toISOString(), aktualisiert: new Date().toISOString()};
	sichern();
	weiter();
	return jahresStatus();
}

export function jahresStopp() {
	if (!job) return jahresStatus();
	stopp = true;
	if (job.status === 'laeuft') { job.status = 'pausiert'; job.meldung = 'Angehalten. Du kannst die Suche später fortsetzen.'; sichern(); }
	return jahresStatus();
}
export function jahresFortsetzen() {
	if (job && ['pausiert', 'fehler'].includes(job.status) && job.erledigt < job.stuecke.length) { job.status = 'laeuft'; job.meldung = null; sichern(); weiter(); }
	return jahresStatus();
}
export function jahresLoeschen() {
	stopp = true;
	job = null;
	try { writeFileSync(DATEI, 'null'); } catch {}
	return {status: 'keine'};
}
/** Beim Programmstart: eine unterbrochene Suche fortsetzen. */
export function jahresBeimStart() { if (job?.status === 'laeuft') weiter(); }

async function weiter() {
	if (laeuft || !job) return;
	laeuft = true; stopp = false;
	const meinJob = job;
	try {
		while (meinJob === job && !stopp && job.erledigt < job.stuecke.length) {
			const st = job.stuecke[job.erledigt];
			let liste;
			try {
				liste = await kiwi.searchRoundTrips(st.from, job.to, {von: st.von, bis: st.bis, nMin: job.q.nMin, nMax: job.q.nMax, gepaeck: job.q.baggage, personen: job.q.adults, frische: {maxAlterMs: UEBERSICHT_MS}});
			} catch (e) {
				if (meinJob !== job) return;
				// Nicht nachbohren: anhalten und sagen, was los ist
				job.status = 'fehler';
				job.meldung = `Kiwi.com hat nicht geantwortet (${String(e.message).slice(0, 120)}). Die Suche ist angehalten, du kannst sie später fortsetzen.`;
				log('Jahressuche angehalten', e.message);
				break;
			}
			if (meinJob !== job || stopp) break;
			let w = job.wochen.find(x => x.von === st.von);
			if (!w) { w = {von: st.von, bis: st.bis, treffer: []}; job.wochen.push(w); job.wochen.sort((a, b) => a.von < b.von ? -1 : 1); }
			// Je Woche die drei günstigsten verschiedenen Termine merken
			for (const r of liste.map(kurz).sort((a, b) => a.price - b.price)) {
				if (w.treffer.some(t => t.hinTag === r.hinTag && t.rueckTag === r.rueckTag && t.from === r.from)) continue;
				w.treffer.push(r);
			}
			w.treffer = w.treffer.sort((a, b) => a.price - b.price).slice(0, 3);
			job.erledigt++;
			job.aktualisiert = new Date().toISOString();
			sichern();
			if (job.erledigt < job.stuecke.length && PAUSE_MS > 0) await new Promise(r => setTimeout(r, PAUSE_MS));
		}
		if (meinJob === job && job.erledigt >= job.stuecke.length && job.status === 'laeuft') { job.status = 'fertig'; job.meldung = null; job.aktualisiert = new Date().toISOString(); }
		if (meinJob === job) sichern();
	} finally { laeuft = false; }
}
