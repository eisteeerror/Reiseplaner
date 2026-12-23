// Ausland ab Grenzbahnhof: mit dem Deutschlandticket bis zur Grenze fahren und erst dort ein Ticket der ausländischen Bahn kaufen.
// Preise der ausländischen Bahnen fragt die App nicht ab. Sie zeigt einen Link und eine grobe Schätzung nach Kilometern.
//
// dticketBis: true heißt, das D-Ticket gilt bis zu diesem Bahnhof im Ausland (Tarifbestimmungen D-Ticket V16, Abschnitt Ausland;
// Tønder laut Presseliste). Bei den übrigen ist es der letzte größere deutsche Bahnhof vor der Grenze.
// Stand der Liste: 23.12.2026. Links führen auf die Startseite der Bahn, weil keine der Seiten eine stabile Suchadresse anbietet.

export const BAHNEN = {
	NS: {name: 'NS', land: 'Niederlande', url: 'https://www.ns.nl/en', tipp: 'In den Niederlanden kannst du in Zügen auch einfach mit Bank- oder Kreditkarte ein- und auschecken (OVpay).'},
	OEBB: {name: 'ÖBB', land: 'Österreich', url: 'https://shop.oebbtickets.at', tipp: 'Die ÖBB verkaufen auch durchgehende Tickets nach Italien, Slowenien, Ungarn und weiter.'},
	SBB: {name: 'SBB', land: 'Schweiz', url: 'https://www.sbb.ch/en', tipp: 'Bei der SBB gibt es online günstigere Sparbillette für bestimmte Züge.'},
	DSB: {name: 'DSB', land: 'Dänemark', url: 'https://www.dsb.dk/en/', tipp: null},
	PKP: {name: 'PKP Intercity', land: 'Polen', url: 'https://www.intercity.pl/en/', tipp: 'Für Regionalzüge in Polen gibt es Tickets auch bei Polregio.'},
	CD: {name: 'České dráhy', land: 'Tschechien', url: 'https://www.cd.cz/en/', tipp: null},
	SNCB: {name: 'SNCB', land: 'Belgien', url: 'https://www.belgiantrain.be/en', tipp: null},
	SNCF: {name: 'SNCF', land: 'Frankreich', url: 'https://www.sncf-connect.com/en-en/', tipp: null},
	CFL: {name: 'CFL', land: 'Luxemburg', url: 'https://www.cfl.lu/en-gb', tipp: 'Bus und Bahn sind in Luxemburg in der 2. Klasse kostenlos. Zahlen musst du nur das kurze Stück bis zur Grenze.'},
};

// Grobe Schätzung pro Kilometer (2. Klasse, Normal- bis Sparpreis), nur als Anhalt für die Sortierung.
// 23.12.2026 gegen echte Preise von sametrain.eu (CC BY 4.0) geprüft, 10. bis 90. Perzentil je Bahn:
// PKP Berlin–Warschau 0,06–0,10 €/km, ČD Prag–Wien und Prag–Bratislava 0,04–0,14, ÖBB Zürich–Wien 0,06–0,18 und Wien–Budapest bis 0,21,
// DSB Hamburg–Kopenhagen 0,10–0,34, SBB Zürich–Mailand 0,21–0,35. Danach ÖBB, ČD, DSB und PKP angehoben.
// NS und SNCB nicht geändert: In den Daten stehen nur Thalys/ICE-Fahrten (0,15–0,45 €/km), keine Inlandstarife ab der Grenze.
export const TARIF_KM = {NS: [0.14, 0.22], OEBB: [0.06, 0.20], SBB: [0.18, 0.34], DSB: [0.10, 0.30], PKP: [0.05, 0.10],
	CD: [0.045, 0.12], SNCB: [0.10, 0.17], SNCF: [0.07, 0.20], CFL: [0, 0.02],
	// Für die Weiterfahrt ab dem Fährhafen (sametrain.eu: SJ Stockholm–Göteborg 0,08–0,21, Oslo–Stockholm 0,11–0,27, VR Tampere–Helsinki 0,06–0,14 €/km)
	SJ: [0.08, 0.22], VY: [0.11, 0.27], VR: [0.06, 0.14]};

export const GRENZBAHNHOEFE = [
	{name: 'Venlo', lat: 51.3640, lon: 6.1717, bahn: 'NS', dticketBis: true},
	{name: 'Arnhem Centraal', lat: 51.9850, lon: 5.8987, bahn: 'NS', dticketBis: true},
	{name: 'Enschede', lat: 52.2223, lon: 6.8899, bahn: 'NS', dticketBis: true},
	{name: 'Hengelo', lat: 52.2617, lon: 6.7941, bahn: 'NS', dticketBis: true},
	{name: 'Kerkrade Centrum', lat: 50.8612, lon: 6.0573, bahn: 'NS', dticketBis: true},
	{name: 'Salzburg Hbf', lat: 47.8130, lon: 13.0456, bahn: 'OEBB', dticketBis: true},
	{name: 'Kufstein', lat: 47.5833, lon: 12.1653, bahn: 'OEBB', dticketBis: true},
	{name: 'Passau Hbf', lat: 48.5737, lon: 13.4500, bahn: 'OEBB', dticketBis: false},
	{name: 'Lindau-Reutin', lat: 47.5525, lon: 9.7029, bahn: 'OEBB', dticketBis: false},
	{name: 'Basel SBB', lat: 47.5476, lon: 7.5897, bahn: 'SBB', dticketBis: true},
	{name: 'Schaffhausen', lat: 47.6982, lon: 8.6328, bahn: 'SBB', dticketBis: true},
	{name: 'Konstanz', lat: 47.6587, lon: 9.1774, bahn: 'SBB', dticketBis: false},
	{name: 'Tønder', lat: 54.9338, lon: 8.8628, bahn: 'DSB', dticketBis: true},
	{name: 'Flensburg', lat: 54.7741, lon: 9.4365, bahn: 'DSB', dticketBis: false},
	{name: 'Świnoujście Centrum', lat: 53.9143, lon: 14.2342, bahn: 'PKP', dticketBis: true},
	{name: 'Frankfurt (Oder)', lat: 52.3364, lon: 14.5464, bahn: 'PKP', dticketBis: false},
	{name: 'Görlitz', lat: 51.1471, lon: 14.9757, bahn: 'PKP', dticketBis: false},
	{name: 'Bad Schandau', lat: 50.9192, lon: 14.1377, bahn: 'CD', dticketBis: false},
	{name: 'Aachen Hbf', lat: 50.7678, lon: 6.0911, bahn: 'SNCB', dticketBis: false},
	{name: 'Kehl', lat: 48.5767, lon: 7.8066, bahn: 'SNCF', dticketBis: false},
	{name: 'Saarbrücken Hbf', lat: 49.2410, lon: 6.9910, bahn: 'SNCF', dticketBis: false},
	{name: 'Trier Hbf', lat: 49.7567, lon: 6.6523, bahn: 'CFL', dticketBis: false},
];

const km = (a, b) => {
	const r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lon - a.lon) * r;
	return 12742 * Math.asin(Math.sqrt(Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2));
};

/** Grenzbahnhöfe, die auf dem Weg von O nach D liegen: Umweg höchstens umwegMax (1,35 = 35 % länger), sortiert nach Umweg.
 *  Bahnhöfe direkt am Ziel (unter 15 km) fallen weg, dort reicht das D-Ticket allein. Über 800 km ab der Grenze kauft man
 *  ohnehin ein durchgehendes Ticket, dann gibt es keinen Vorschlag. */
export function grenzbahnhoefeAufDemWeg(O, D, {max = 2, umwegMax = 1.35, auslandMaxKm = 800} = {}) {
	const direkt = km(O, D);
	if (!(direkt > 0)) return [];
	return GRENZBAHNHOEFE
		.map(g => ({...g, umweg: (km(O, g) + km(g, D)) / direkt, kmAusland: km(g, D), kmBisGrenze: km(O, g)}))
		.filter(g => g.umweg <= umwegMax && g.kmAusland >= 15 && g.kmAusland <= auslandMaxKm && g.kmAusland < direkt)
		.sort((a, b) => a.umweg - b.umweg)
		.slice(0, max);
}

/** Schätzung für das Auslandsticket ab dem Grenzbahnhof (Luftlinie × 1,2 als Schienenweg). */
export function auslandSchaetzung(g, kmLuft) {
	let k = kmLuft * 1.2, tarif = g.bahn, min = 3; // Mindestpreis für kurze Strecken
	if (g.bahn === 'CFL') {
		// Kostenlos ist nur die Fahrt in Luxemburg selbst (Grenze bis Hauptstadt rund 50 km). Nach Metz, Paris oder Brüssel
		// kostet das Stück dahinter wie bei der Nachbarbahn.
		if (k <= 60) min = 0; else { k -= 50; tarif = 'SNCF'; }
	}
	const [lo, hi] = TARIF_KM[tarif] || [0.08, 0.20];
	const r = (x) => Math.max(0, Math.round(x));
	return {lo: Math.max(min, r(k * lo)), hi: Math.max(min + 2, r(k * hi))};
}

/** Link zum Ticket der Nachbarbahn. Mit Strecke und Abfahrt, wo die Bahn das in der Adresse annimmt (NS-Reiseplaner),
 *  sonst die Startseite. Es wird nichts abgefragt, das ist nur ein Link. */
export function auslandLink(bahnKey, von, nach, dep) {
	const b = BAHNEN[bahnKey];
	if (!b) return null;
	if (bahnKey === 'NS' && von && nach && dep) {
		const t = new Date(dep);
		const tag = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Amsterdam'}).format(t);
		const zeit = new Intl.DateTimeFormat('de-DE', {timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit'}).format(t);
		const q = new URLSearchParams({vertrek: von, vertrektype: 'treinstation', aankomst: nach, aankomsttype: 'treinstation', type: 'vertrek', tijd: `${tag}T${zeit}`});
		return `https://www.ns.nl/reisplanner/#/?${q.toString().replace(/\+/g, '%20').replace(/%3A/g, ':')}`;
	}
	return b.url;
}

/* ---------- Richtpreis Frankreich aus den offenen Preisdaten der SNCF (ODbL) ---------- */
import SNCF_RAW from './data/sncf-tarife.json' with {type: 'json'};
const nameNorm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const SNCF_NAMEN = [...new Set(Object.keys(SNCF_RAW.preise).flatMap(k => k.split('|')))];
// „Metz“ heißt in den Daten „metz ville“, „Mulhouse“ „mulhouse ville“: genauer Name zuerst, sonst eindeutiger Namensanfang
function sncfName(s) {
	const n = nameNorm(s).replace(/^gare (de |du |d )?/, '').replace(/ gare centrale$/, '');
	if (SNCF_NAMEN.includes(n)) return n;
	const treffer = SNCF_NAMEN.filter(x => x.startsWith(n + ' '));
	return treffer.length === 1 ? treffer[0] : treffer.find(x => / ville$/.test(x)) || null;
}
const sncfSpanne = (von, nach) => { const a = sncfName(von), b = sncfName(nach); return a && b ? SNCF_RAW.preise[`${a}|${b}`] || SNCF_RAW.preise[`${b}|${a}`] || null : null; };

/** Richtpreis für den Auslandsteil, wenn die SNCF-Daten mindestens einen Zug davon kennen (sonst null).
 *  legs: Abschnitte mit Auslandsticket (from, to, dep, arr, line). Bekannte Züge: Spanne vom günstigsten bis zum teuersten
 *  Normalpreis 2. Klasse. Unbekannte Stücke (TER, kurze Grenzzüge): grob nach Fahrzeit geschätzt. */
export function sncfRichtpreis(legs, bahnKey = 'SNCF') {
	const l = legs.filter(x => x.mode !== 'walk');
	if (!l.length) return null;
	const ganz = sncfSpanne(l[0].from, l.at(-1).to);
	if (ganz) return {lo: ganz[0], hi: ganz[1], sncf: true};
	let lo = 0, hi = 0, bekannt = 0;
	for (const x of l) {
		const s = sncfSpanne(x.from, x.to);
		if (s) { lo += s[0]; hi += s[1]; bekannt++; continue; }
		const min = Math.max(0, (new Date(x.arr) - new Date(x.dep)) / 60e3);
		const [a, b] = TARIF_KM[/^(TER|TGV|OUIGO|Intercit)/i.test(x.line || '') ? 'SNCF' : bahnKey] || TARIF_KM.SNCF;
		lo += Math.max(2, min * 1.1 * a); hi += Math.max(4, min * 1.1 * b);
	}
	return bekannt ? {lo: Math.round(lo), hi: Math.round(hi), sncf: true} : null;
}
