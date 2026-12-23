import {AIRPORT_LIST, airportByIata, findAirportCity} from './airports.js';
import {haversineKm} from './util.js';
// Orte für die Eingabe-Vorschläge: Städte mit Fernverkehrsbahnhof, gruppiert nach Land.
// Grundlage ist die mitgelieferte Bahnhofsliste (data/fern-stations.json); Land aus dem UIC-Ländercode der Bahnhofsnummer.
import {STATIONS, STADT_DE, EXTRA, findStationByName, umschrift, tippAbstand, tippErlaubt} from './stations.js';
const REGION = new Intl.DisplayNames(['de'], {type: 'region'});
export const landName = (code) => { try { return REGION.of(code); } catch { return code; } };

const LAENDER = {
	80: ['DE', 'Deutschland'], 81: ['AT', 'Österreich'], 85: ['CH', 'Schweiz'], 87: ['FR', 'Frankreich'], 84: ['NL', 'Niederlande'],
	88: ['BE', 'Belgien'], 82: ['LU', 'Luxemburg'], 83: ['IT', 'Italien'], 86: ['DK', 'Dänemark'], 51: ['PL', 'Polen'],
	54: ['CZ', 'Tschechien'], 55: ['HU', 'Ungarn'], 56: ['SK', 'Slowakei'], 79: ['SI', 'Slowenien'], 78: ['HR', 'Kroatien'],
	53: ['RO', 'Rumänien'], 70: ['GB', 'Großbritannien'], 71: ['ES', 'Spanien'], 74: ['SE', 'Schweden'],
};
export const landVon = (eva) => LAENDER[String(eva).slice(0, 2)] || ['XX', 'Weitere'];

// Bahnhofsname -> Stadtname ("Frankfurt(Main)Hbf" -> "Frankfurt", "Paris Est" -> "Paris", "Den Haag Centraal" -> "Den Haag")
const ZUSATZ = /\s+(Hbf|Hauptbahnhof|Bf|Bahnhof|Centraal|Centrale|Central|Centrum|Zentrum|SBB|CFF|FFS|Est|Nord|Sud|Süd|Ost|West|Ouest|Midi|Zuid|Noord|Oost|Ville|hl\.n\.|hl\. n\.|Glowny|Główny|Gl\.|Airport|Flughafen|Messe.*|Gare.*|ZOB|Busbahnhof|Fernbusbahnhof|Bus station|Porta .*|Termini|Santa .*|St\. .*|Mitte|Altona|Harburg|Dammtor|Spandau|Gesundbrunnen|Südkreuz|Pasing|Wilhelmshöhe|Deutz.*|Fernbf|Tiefbf|Hgbf|Pbf|Keleti|Nyugati|Déli|Bahnhst|Bahnhofsplatz)$/i;
export function stadtVon(name) {
	if (/\(Oder\)/.test(name)) return 'Frankfurt (Oder)';
	if (/^Frankfurt\s*\((Main|M)\)/.test(name)) return 'Frankfurt am Main';
	let n = name.replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim();
	for (let i = 0; i < 3; i++) n = n.replace(ZUSATZ, '').trim();
	return n.replace(/[-\s]+$/, '');
}

const ANZEIGE_DE = {bruxelles: 'Brüssel', brussel: 'Brüssel', milano: 'Mailand', venezia: 'Venedig', roma: 'Rom', praha: 'Prag', warszawa: 'Warschau', geneve: 'Genf',
	liege: 'Lüttich', firenze: 'Florenz', torino: 'Turin', poznan: 'Posen', gdansk: 'Danzig', krakow: 'Krakau', strasbourg: 'Straßburg', luxembourg: 'Luxemburg'};
/** Stadtname für Texte wie „Übernachten in …“: "Amsterdam Centraal" -> "Amsterdam", "Bruxelles Midi" -> "Brüssel". */
export function stadtName(name) {
	const st = stadtVon(String(name || '').trim());
	const n = norm(st || '');
	const erstes = n.split(' ')[0];
	return ANZEIGE_DE[n] || ANZEIGE_DE[erstes] || st || String(name || '');
}

const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ').trim();

let STAEDTE = null;
function staedte() {
	if (STAEDTE) return STAEDTE;
	const map = new Map();
	// Erst die "sauberen" Stadtnamen sammeln, damit "München-Pasing" oder "Paris Austerlitz" zur Stadt finden
	const basis = new Set(STATIONS.map(s => stadtVon(s.name)).filter(n => !/[\s-]/.test(n)));
	const zuordnen = (name) => {
		const st = stadtVon(name);
		const erst = st.split(/[\s-]/)[0];
		return !st.includes('(') && st !== erst && basis.has(erst) && erst.length > 3 ? erst : st;
	};
	for (const s of STATIONS) {
		const [code, land] = landVon(s.id);
		const stadt = zuordnen(s.name);
		if (!stadt) continue;
		const k = `${code}|${stadt}`;
		if (!map.has(k)) map.set(k, {stadt, land, code, w: 0, bahnhoefe: []});
		const c = map.get(k);
		c.w = Math.max(c.w, s.w || 0);
		c.bahnhoefe.push({id: s.id, name: s.name, w: s.w || 0});
	}
	STAEDTE = [...map.values()].map(c => {
		c.bahnhoefe.sort((a, b) => b.w - a.w);
		return {...c, haupt: c.bahnhoefe[0].name, bahnhoefe: c.bahnhoefe.slice(0, 6).map(b => b.name), n: norm(c.stadt)};
	}).sort((a, b) => b.w - a.w);
	return STAEDTE;
}

/** Länder mit Anzahl Städte, wichtigste zuerst (Deutschland vorn). */
export function laender() {
	const m = new Map();
	for (const c of staedte()) {
		if (!m.has(c.code)) m.set(c.code, {code: c.code, land: c.land, staedte: 0, w: 0});
		const x = m.get(c.code); x.staedte++; x.w += c.w;
	}
	return [...m.values()].sort((a, b) => (b.code === 'DE') - (a.code === 'DE') || b.w - a.w).map(({w, ...x}) => x);
}

/** Städte eines Landes, nach Bedeutung. */
export const staedteIn = (code, max = 80) => staedte().filter(c => c.code === code).slice(0, max).map(({n, w, ...c}) => c);

// Bei Namen wie Neapel/Naples zuerst die Flughäfen in Europa und Umgebung (nicht Naples in Florida)
const MITTE_EU = {lat: 51.16, lon: 10.45};
const nahEuropa = (a) => Math.abs(a.lat - 50) < 25 && Math.abs(a.lon - 10) < 35 ? 1 : 0;
const LAND_EXTRA = {praha: 'CZ', roma: 'IT', kobenhavn: 'DK', napoli: 'IT', szczecin: 'PL'};
const DEUTSCH = {lissabon: 'Lissabon', athen: 'Athen', neapel: 'Neapel', nizza: 'Nizza', rom: 'Rom', prag: 'Prag', mailand: 'Mailand', venedig: 'Venedig', warschau: 'Warschau', moskau: 'Moskau', kairo: 'Kairo', peking: 'Peking', teneriffa: 'Teneriffa', kreta: 'Kreta (Heraklion)', zypern: 'Zypern (Larnaka)', florenz: 'Florenz', genf: 'Genf', sevilla: 'Sevilla', brussel: 'Brüssel', bruessel: 'Brüssel', luttich: 'Lüttich', luettich: 'Lüttich', mulhausen: 'Mülhausen', muelhausen: 'Mülhausen', kopenhagen: 'Kopenhagen', mallorca: 'Mallorca (Palma)'};
// Deutsche Namen → englischer Städtename in den Flughafendaten
/** Englischer Städtename aus den Flughafendaten → deutscher Name (Lisbon → Lissabon). */
export const deutscherStadtname = (en) => { const k = Object.keys(FLUG_DE).find(d => FLUG_DE[d] === norm(en || '')); return k ? DEUTSCH[k] || k[0].toUpperCase() + k.slice(1) : en; };
export const FLUG_DE = {kopenhagen: 'copenhagen', lissabon: 'lisbon', athen: 'athens', neapel: 'naples', nizza: 'nice', mallorca: 'palma de mallorca',
	rom: 'rome', prag: 'prague', mailand: 'milan', venedig: 'venice', warschau: 'warsaw', bruessel: 'brussels', brussel: 'brussels', moskau: 'moscow',
	sevilla: 'seville', kairo: 'cairo', peking: 'beijing', teneriffa: 'tenerife', kreta: 'heraklion', zypern: 'larnaca', florenz: 'florence', genf: 'geneva'};

/** Vorschläge zur Eingabe: Städte zuerst (Anfang des Namens), dann Bahnhöfe, die den Text enthalten. */
export function vorschlaege(text, max = 8) {
	const q = norm(text || '');
	if (!q) return [];
	const out = [];
	const seen = new Set();
	const add = (c, bahnhof) => {
		const k = bahnhof || c.haupt;
		if (seen.has(k) || out.length >= max) return;
		seen.add(k);
		if (!bahnhof) c.bahnhoefe.slice(0, 4).forEach(b => seen.add(b)); // werden unter der Stadt gezeigt
		// Hauptbahnhof statt des Bahnhofs mit den meisten Fahrgästen (Paris Nord statt Austerlitz)
		const h = !bahnhof && findStationByName(c.stadt)?.name;
		const haupt = h && c.bahnhoefe.includes(h) ? h : c.haupt;
		out.push({stadt: c.stadt, land: c.land, code: c.code, wert: bahnhof || haupt, bahnhof: bahnhof || haupt, bahnhoefe: bahnhof ? [] : [haupt, ...c.bahnhoefe.filter(b => b !== haupt)]});
	};
	const alle = staedte();
	// Deutsche Namen zuerst auflösen ("Brüs" -> Bruxelles), damit nicht nur der Flughafen auftaucht
	const ziele = q.length >= 3 ? [...new Set(Object.entries(STADT_DE).filter(([de]) => de.startsWith(q)).map(([, z]) => z))] : [];
	for (const z of ziele) {
		const de = Object.keys(STADT_DE).find(k => STADT_DE[k] === z && k.startsWith(q));
		const deName = de && (DEUTSCH[de] || de[0].toUpperCase() + de.slice(1));
		if (!EXTRA[z]) {
			for (const c of alle) if (c.n === z || c.n.startsWith(z + ' ')) { const n0 = out.length; add(c);
				if (out.length > n0 && deName) {
					const o = out.at(-1), h = findStationByName(de)?.name;
					o.stadt = deName;
					if (h && c.bahnhoefe.includes(h)) { o.wert = o.bahnhof = h; o.bahnhoefe = [h, ...c.bahnhoefe.filter(b => b !== h)]; }
				} }
			continue;
		}
		// Großstadt, deren Hauptbahnhof in der Städteliste fehlt (Prag, Rom, Kopenhagen …): Hauptbahnhof unter deutschem Namen anbieten
		if (de && out.length < max && !seen.has(EXTRA[z].name)) {
			seen.add(EXTRA[z].name);
			const name = DEUTSCH[de] || de[0].toUpperCase() + de.slice(1);
			out.push({stadt: name, land: landName(LAND_EXTRA[z] || 'XX'), code: LAND_EXTRA[z] || 'XX', wert: name, bahnhof: EXTRA[z].name, bahnhoefe: []});
		}
	}
	for (const c of alle) if (c.n.startsWith(q)) add(c);
	for (const c of alle) if (c.n.includes(q)) add(c);
	for (const c of alle) for (const b of c.bahnhoefe) if (norm(b).includes(q)) add(c, b);
	// Nichts gefunden: Umschrift (Muenchen), Wörter in anderer Reihenfolge (Flughafen Köln), kleine Tippfehler (Dortmnd)
	if (!out.length) {
		const u = umschrift(q), woerter = q.split(' ');
		for (const c of alle) if (umschrift(c.n).startsWith(u)) add(c);
		if (woerter.length > 1) for (const c of alle) for (const b of c.bahnhoefe) { const bn = norm(b).split(' '); if (woerter.every(t => bn.some(y => y.startsWith(t)))) add(c, b); }
		const max = tippErlaubt(u);
		if (!out.length && max) for (const c of alle) if (tippAbstand(u, umschrift(c.n), max) <= max) add(c);
	}
	// Ziele mit Flughafen weltweit (z. B. Medellín, Bangkok), wenn es keine Bahnstadt dieses Namens gibt
	if (out.length < max && q.length >= 3) {
		const gesehen = new Set(out.map(o => norm(o.stadt)));
		// Deutsche Namen von Flugzielen (Athen, Mallorca, Kreta): über die Flughafen-Aliase
		for (const de of Object.keys(FLUG_DE).filter(k => k.startsWith(q))) {
			const fa = findAirportCity(de), name = DEUTSCH[de] || de[0].toUpperCase() + de.slice(1);
			if (!fa || out.length >= max || gesehen.has(norm(name)) || haversineKm(MITTE_EU, fa) < 1200) continue;
			gesehen.add(norm(name)); gesehen.add(norm(fa.name));
			out.push({stadt: name, land: landName(fa.country), code: fa.country, wert: name, bahnhof: `Flughafen ${fa.iatas[0]}`, bahnhoefe: [], flughafen: fa.iatas[0]});
		}
		const engl = Object.entries(FLUG_DE).filter(([de]) => de.startsWith(q)).flatMap(([de, en]) => [en, STADT_DE[de]]);
		const flug = AIRPORT_LIST.filter(a => a.country !== 'DE' && a.city && (norm(a.city).startsWith(q) || engl.includes(norm(a.city))) && !gesehen.has(norm(a.city)))
			.sort((a, b) => nahEuropa(b) - nahEuropa(a) || b.gross - a.gross);
		for (const a of flug) {
			if (out.length >= max || gesehen.has(norm(a.city))) continue;
			gesehen.add(norm(a.city));
			const de = Object.keys(FLUG_DE).find(k => FLUG_DE[k] === norm(a.city) || STADT_DE[k] === norm(a.city));
			const name = de ? DEUTSCH[de] || de[0].toUpperCase() + de.slice(1) : a.city;
			if (gesehen.has(norm(name)) && de) continue;
			gesehen.add(norm(name));
			out.push({stadt: name, land: landName(a.country), code: a.country, wert: name, bahnhof: `Flughafen ${a.iata}`, bahnhoefe: [], flughafen: a.iata});
		}
	}
	return out;
}

const FLUGHAFEN_STADT = {DTM: 'Dortmund', DUS: 'Düsseldorf', CGN: 'Köln', FMO: 'Münster', PAD: 'Paderborn', NRN: 'Weeze', MUC: 'München',
	NUE: 'Nürnberg', FMM: 'Memmingen', STR: 'Stuttgart', FRA: 'Frankfurt am Main', HAM: 'Hamburg', BER: 'Berlin', HAJ: 'Hannover', LEJ: 'Leipzig'};

/** Stadt + Land zu einem Halt (für den Ergebnisfilter). */
export function ortInfo({eva, name, iata} = {}) {
	if (iata) {
		if (FLUGHAFEN_STADT[iata]) return {stadt: FLUGHAFEN_STADT[iata], code: 'DE', land: 'Deutschland', art: 'flughafen'};
		const a = airportByIata(iata);
		const code = a?.country || 'XX';
		return {stadt: a?.city || iata, code, land: landName(code), art: 'flughafen'};
	}
	const st = eva ? STATIONS.find(s => s.id === String(eva)) : null;
	const roh = st?.name || name || '';
	const stadtName = stadtVon(roh.split(',')[0]);
	const treffer = st ? staedte().find(c => c.bahnhoefe.includes(st.name) || (c.code === landVon(st.id)[0] && c.stadt === stadtName))
		: staedte().find(c => c.stadt === stadtName || c.bahnhoefe.includes(roh));
	const [code, land] = st ? landVon(st.id) : treffer ? [treffer.code, treffer.land] : ['XX', 'Weitere'];
	return {stadt: treffer?.stadt || stadtName || roh, code, land};
}
