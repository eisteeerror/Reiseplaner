// Preise, die du selbst auf bahn.de gesehen hast: vom Browser-Helfer (browser-helfer/) mitgelesen oder von dir eingetragen.
// Gespeichert lokal in .cache/bahnde-preise.json. Es werden keine Anfragen an die DB gestellt.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {inRoot} from './paths.js';
import {berlinLocal} from './util.js';

const FILE = inRoot('.cache', 'bahnde-preise.json');
// Preis-Gedächtnis: kleine Zusammenfassung je Strecke (Einstieg -> Ausstieg), verfällt nach 60 Tagen
const MEM_FILE = inRoot('.cache', 'preis-gedaechtnis.json');
const MEM_AGE_MS = 60 * 24 * 3600e3;
let mem = null;
function memLoad() {
	if (mem) return mem;
	try { mem = JSON.parse(readFileSync(MEM_FILE, 'utf8')).strecken || {}; } catch { mem = {}; }
	return mem;
}
function memMerken(it) {
	if (it.partial || it.ab || (it.bahncard && it.bahncard !== 'keine') || it.klasse === 1) return; // Gedächtnis nur mit normalen Preisen 2. Klasse
	const m = memLoad(), k = `${it.fromEva}>${it.toEva}`;
	const e = m[k] || (m[k] = {von: it.fromName, nach: it.toName, preise: []});
	const tag = it.dep.slice(0, 16);
	e.preise = e.preise.filter(x => x.tag !== tag);
	e.preise.push({p: it.price, tag, t: Date.parse(it.capturedAt)});
	if (e.preise.length > 30) e.preise = e.preise.slice(-30);
}
function memSpeichern() {
	const jetzt = Date.now(), m = memLoad();
	for (const [k, e] of Object.entries(m)) { e.preise = e.preise.filter(x => jetzt - x.t < MEM_AGE_MS); if (!e.preise.length) delete m[k]; }
	mkdirSync(inRoot('.cache'), {recursive: true});
	writeFileSync(MEM_FILE, JSON.stringify({strecken: m}));
}
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };

/** Was du auf dieser Strecke schon gesehen hast (egal welche Abfahrt): {ab, typisch, n, stand} oder null. */
export function streckenGedaechtnis(fromEva, toEva) {
	const e = memLoad()[`${fromEva}>${toEva}`];
	const pr = (e?.preise || []).filter(x => Date.now() - x.t < MEM_AGE_MS);
	if (!pr.length) return null;
	return {ab: Math.min(...pr.map(x => x.p)), typisch: median(pr.map(x => x.p)), n: pr.length, stand: new Date(Math.max(...pr.map(x => x.t))).toISOString()};
}

/** Alle Strecken im Gedächtnis mit ihrem Tiefstpreis, z. B. um die Schätzung zu eichen. */
export function gedaechtnisStrecken() {
	return Object.entries(memLoad()).map(([k, e]) => { const [fromEva, toEva] = k.split('>'); const pr = e.preise.filter(x => Date.now() - x.t < MEM_AGE_MS).map(x => x.p); return pr.length ? {fromEva, toEva, ab: Math.min(...pr), typisch: median(pr), n: pr.length} : null; }).filter(Boolean);
}
const MAX_AGE_MS = 3 * 24 * 3600e3;   // Preise ändern sich: nach 3 Tagen zählen sie nicht mehr (auch von Hand eingetragene), das Gedächtnis je Strecke behält sie für die Schätzung
const MATCH_MS = 3 * 60e3;            // Abfahrt muss auf 3 Minuten passen
let items = null;

function load() {
	if (items) return items;
	try { items = JSON.parse(readFileSync(FILE, 'utf8')).items || []; } catch { items = []; }
	return items;
}
function save() {
	mkdirSync(inRoot('.cache'), {recursive: true});
	writeFileSync(FILE, JSON.stringify({items}));
}
const jungGenug = (x) => Date.now() - Date.parse(x.capturedAt) < MAX_AGE_MS;
function prune() { items = load().filter(x => jungGenug(x) && Date.parse(x.arr) > Date.now() - 3600e3); }

const EVA = /^\d{6,9}$/;
const isTime = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s));
// bahn.de liefert Ortszeit ohne Zeitzone ("2027-05-14T09:06:00") -> als deutsche Zeit lesen, egal wo der PC steht
const toIso = (s) => /[zZ]|[+-]\d\d:?\d\d$/.test(s) ? new Date(s).toISOString() : berlinLocal(s).toISOString();

const BC = ['bc25', 'bc50', 'bc100'];
const tarifListe = (t) => Array.isArray(t) ? t.slice(0, 20).filter(x => x && typeof x.name === 'string' && typeof x.preis === 'number' && x.preis >= 0 && x.preis <= 5000)
	.map(x => ({name: x.name.slice(0, 40), klasse: x.klasse === 1 ? 1 : 2, preis: Math.round(x.preis * 100) / 100, zusatz: !!x.zusatz})) : [];

/** Neue Preise übernehmen. Ungültige Einträge werden still verworfen.
 *  Preise sind immer pro Person. hand: true nur für Einträge aus der eigenen Oberfläche (nicht vom Helfer). */
export function addPrices(list, capturedAt = new Date().toISOString(), {hand = false} = {}) {
	load();
	let added = 0;
	for (const x of Array.isArray(list) ? list.slice(0, 5000) : []) {
		if (!x || !EVA.test(x.fromEva) || !EVA.test(x.toEva) || !isTime(x.dep) || !isTime(x.arr)) continue;
		if (typeof x.price !== 'number' || !(x.price >= 0) || x.price > 2000) continue;
		const it = {
			fromEva: x.fromEva, toEva: x.toEva, dep: toIso(x.dep), arr: toIso(x.arr), price: Math.round(x.price * 100) / 100,
			currency: typeof x.currency === 'string' ? x.currency.slice(0, 3) : 'EUR', partial: !!x.partial,
			fromName: typeof x.fromName === 'string' ? x.fromName.slice(0, 80) : null,
			toName: typeof x.toName === 'string' ? x.toName.slice(0, 80) : null,
			trains: Array.isArray(x.trains) ? x.trains.filter(t => typeof t === 'string').slice(0, 10).map(t => t.slice(0, 40)) : [],
			capturedAt: isTime(x.capturedAt) ? x.capturedAt : capturedAt,
			quelle: hand && x.quelle === 'hand' ? 'hand' : 'bahn.de',
			personen: Number.isInteger(x.personen) && x.personen >= 1 && x.personen <= 20 ? x.personen : null,
			bahncard: BC.includes(x.bahncard) ? x.bahncard : x.bahncard === 'keine' ? 'keine' : null,
			klasse: x.klasse === 1 ? 1 : x.klasse === 2 ? 2 : null,
			ab: !!x.ab, fernTeil: !!x.fernTeil, tarife: tarifListe(x.tarife),
		};
		if (it.quelle === 'hand') it.capturedAt = capturedAt;
		const key = (y) => `${y.fromEva}|${y.toEva}|${Date.parse(y.dep)}|${(y.trains || []).join('+')}|${y.quelle || 'bahn.de'}|${y.bahncard || ''}|${y.klasse || ''}|${y.ab ? 'ab' : ''}`;
		const k = key(it);
		// Von Hand: der neueste Eintrag ersetzt alle älteren von Hand für dieselbe Abfahrt
		items = items.filter(y => key(y) !== k && !(it.quelle === 'hand' && y.quelle === 'hand' && gleicheFahrt(y, it)));
		items.push(it);
		memMerken(it);
		added++;
	}
	prune();
	if (items.length > 20000) items = items.slice(-20000);
	save();
	if (added) memSpeichern();
	return added;
}

// Nur für Einträge von Hand: gleiche Fahrt heißt Abfahrt auf die Minute (der Zug um 08:45 ist ein anderer als der um 08:42)
function gleicheFahrt(a, b) { return a.fromEva === b.fromEva && a.toEva === b.toEva && Math.abs(Date.parse(a.dep) - Date.parse(b.dep)) <= 60e3; }

/** Wählt aus allen Einträgen einer Fahrt den Preis, der gilt (gleiche Regeln wie in der Oberfläche):
 *  1. der neueste von Hand eingetragene, 2. der billigste mitgelesene ohne Teilpreis mit passender BahnCard und 2. Klasse.
 *  „ab“-Preise eines Zeitfensters zählen nie als Preis des Zuges, sie kommen getrennt als ab zurück. */
export function preisWahl(hits, {bahncard = null} = {}) {
	hits = hits.filter(x => x.currency === 'EUR');
	const hand = hits.filter(x => x.quelle === 'hand').sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt))[0];
	const bcPasst = (x) => x.bahncard == null || (x.bahncard === 'keine' ? null : x.bahncard) === (bahncard || null);
	const helfer = hits.filter(x => x.quelle !== 'hand' && bcPasst(x) && x.klasse !== 1);
	const fest = helfer.filter(x => !x.ab), voll = fest.filter(x => !x.partial);
	const best = hand || (voll.length ? voll : fest).sort((a, b) => a.price - b.price)[0];
	const abHit = helfer.filter(x => x.ab).sort((a, b) => a.price - b.price)[0];
	return {
		preis: best ? {price: best.price, capturedAt: best.capturedAt, partial: !!best.partial, hand: best.quelle === 'hand', personen: best.personen,
			fernTeil: !!best.fernTeil, tarife: best.tarife || []} : null,
		ab: abHit ? {price: abHit.price, capturedAt: abHit.capturedAt} : null,
		andereBahncard: !best && hits.some(x => x.quelle !== 'hand' && !bcPasst(x)),
	};
}

/** Gehört ein Eintrag zu genau dieser Fahrt? Von Hand: Abfahrt und Ankunft auf die Minute. Helfer: 3 Minuten Spielraum.
 *  Kennen beide die Züge, muss mindestens einer übereinstimmen (sonst landet der Preis des ICE um 08:42 beim Zug um 08:45). */
const zugNorm = (z) => String(z).replace(/\(.*?\)/g, '').replace(/\s+/g, '').toUpperCase();
export function passtZurFahrt(x, {dep, arr, trains} = {}) {
	const spiel = x.quelle === 'hand' ? 60e3 : MATCH_MS;
	if (!(Math.abs(Date.parse(x.dep) - Date.parse(dep)) <= spiel)) return false;
	if (arr && x.arr && !(Math.abs(Date.parse(x.arr) - Date.parse(arr)) <= spiel)) return false;
	const a = (x.trains || []).map(zugNorm).filter(Boolean), b = (trains || []).map(zugNorm).filter(Boolean);
	if (a.length && b.length && !a.some(z => b.includes(z))) return false;
	return true;
}

/** Gesehener Preis für Einstieg B -> Ausstieg A mit dieser Abfahrt: {preis, ab, andereBahncard}.
 *  opts.arr und opts.trains (Ankunft am Ausstieg, Zugnamen) machen den Abgleich genauer. */
export function seenPrice(fromEva, toEva, depIso, opts = {}) {
	return preisWahl(load().filter(x => jungGenug(x) && x.fromEva === String(fromEva) && x.toEva === String(toEva) && passtZurFahrt(x, {dep: depIso, arr: opts.arr, trains: opts.trains})), opts);
}

/** Von Hand eingetragene Preise einer Abfahrt löschen. */
export function handPreisLoeschen(fromEva, toEva, depIso) {
	load();
	const ziel = {fromEva: String(fromEva), toEva: String(toEva), dep: depIso};
	const vorher = items.length;
	items = items.filter(y => !(y.quelle === 'hand' && gleicheFahrt(y, ziel)));
	if (items.length !== vorher) save();
	return vorher - items.length;
}

/** Für die Oberfläche: alles seit einem Zeitpunkt. */
export function pricesSince(sinceIso) {
	const s = sinceIso ? Date.parse(sinceIso) : 0;
	return load().filter(x => jungGenug(x) && Date.parse(x.capturedAt) > s);
}

export const _reset = (liste = []) => { items = liste; mem = {}; }; // für Tests
