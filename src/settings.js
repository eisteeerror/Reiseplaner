// Alle Einstellungen an einer Stelle. Jede ist auf drei Wegen setzbar (später gewinnt):
//   1. Standardwert hier  2. reise.config.json (oder --config datei.json)  3. Kommandozeile
// Beim KI-Befehl `ask` liegt das, was Claude aus deinem Satz versteht, zwischen 2 und 3.
import {existsSync, readFileSync} from 'node:fs';
import {inRoot} from './paths.js';
import {HOTEL_SETTINGS} from './hotels/settings.js';

const num = (v) => Number(String(v).replace(',', '.'));
const list = (v) => Array.isArray(v) ? v : String(v).split(',').map(s => s.trim()).filter(Boolean);
const bool = (v) => v === true || v === 'true' || v === '1' || v === 'ja';

// [Schlüssel, CLI-Flag, Typ, Standard, Beschreibung, Gruppe]
export const SETTINGS = [
	['origin', 'from', 'string', null, 'Startort: Stadt, Bahnhof oder Haltestelle', 'Reise'],
	['destination', 'to', 'string', null, 'Zielort', 'Reise'],
	['days', 'days', 'list', null, 'Reisetage, kommagetrennt (YYYY-MM-DD)', 'Reise'],
	['earliest', 'earliest', 'string', '05:00', 'Früheste Abfahrt (HH:MM)', 'Reise'],
	['latestArrival', 'latest-arrival', 'string', null, 'Späteste Ankunft (HH:MM)', 'Reise'],
	['rueckAb', 'return-after', 'string', '10:00', 'Hin und zurück mit Bahn oder Bus: Rückfahrt frühestens um (HH:MM)', 'Reise'],
	['baggage', 'baggage', 'string', 'klein', 'Gepäck bei Flügen: klein (nur Tasche unter dem Sitz) | hand (+ Handgepäck-Trolley 8–10 kg) | koffer (+ Koffer 23 kg) | beides | alle (alle Varianten suchen und danach filtern)', 'Reise'],
	['roundTrip', 'round-trip', 'boolean', false, 'Hin- und Rückflug auf einem Ticket suchen (nur Flüge)', 'Reise'],
	['rtNightsMin', 'nights-min', 'number', 7, 'Hin und zurück: mindestens so viele Nächte vor Ort', 'Reise'],
	['rtNightsMax', 'nights-max', 'number', 21, 'Hin und zurück: höchstens so viele Nächte vor Ort', 'Reise'],
	['rtFrom', 'depart-from', 'string', null, 'Hin und zurück: frühester Abflug (YYYY-MM-DD)', 'Reise'],
	['rtTo', 'depart-to', 'string', null, 'Hin und zurück: spätester Abflug (YYYY-MM-DD)', 'Reise'],
	['rtFest', 'dates', 'string', 'beide', 'Hin und zurück: flex (Zeitraum) | hin (Hinflug fest) | rueck (Rückflug fest) | beide (beide Daten fest)', 'Reise'],
	['rtBis', 'return-until', 'string', null, 'Hin und zurück: spätester Rückflug bzw. fester Rückflugtag (YYYY-MM-DD), für die Oberfläche', 'Reise'],
	['rtRueckVon', 'return-earliest', 'string', null, 'Hin und zurück: Rückflug frühestens an diesem Tag (YYYY-MM-DD)', 'Reise'],
	['rtRueckBis', 'return-latest', 'string', null, 'Hin und zurück: Rückflug spätestens an diesem Tag (YYYY-MM-DD)', 'Reise'],
	['rtReturnFrom', 'return-from', 'string', null, 'Hin und zurück: Rückflug von einem anderen Ort (leer = vom Ziel), z. B. hin nach Medellín, zurück ab Bogotá', 'Reise'],
	['rtEinzel', 'split-tickets', 'boolean', true, 'Hin und zurück: auch zwei einzelne Flüge kombinieren (oft billiger, Rückflug darf an einem anderen Flughafen landen)', 'Reise'],
	['rtMonth', 'month', 'string', null, 'Hin und zurück: Abflug irgendwann in diesem Monat (YYYY-MM) statt an festen Tagen', 'Reise'],

	['maxDurationHours', 'max-hours', 'number', null, 'Höchstens so viele Stunden unterwegs', 'Grenzen & Sortierung'],
	['maxPrice', 'max-price', 'number', null, 'Höchstens so viel Euro', 'Grenzen & Sortierung'],
	['maxTransfers', 'max-transfers', 'number', null, 'Höchstens so viele Umstiege', 'Grenzen & Sortierung'],
	['mode', 'mode', 'string', 'balanced', 'Sortierung: cheapest | fastest | balanced', 'Grenzen & Sortierung'],
	['valueOfTime', 'value-of-time', 'number', 12, 'Was dir 1 Stunde Reisezeit wert ist (€, für balanced)', 'Grenzen & Sortierung'],
	['top', 'top', 'number', null, 'Wie viele Ergebnisse anzeigen (Standard: 10, mit Grenzen alle)', 'Grenzen & Sortierung'],

	['modes', 'modes', 'list', ['rail', 'bus', 'flight'], 'Verkehrsmittel: rail,bus,flight', 'Tickets & Verkehrsmittel'],
	['deutschlandticket', 'dticket', 'boolean', true, 'Deutschlandticket vorhanden (--no-dticket zum Abschalten)', 'Tickets & Verkehrsmittel'],
	['alter', 'alter', 'number', null, 'Dein Alter (freiwillig, bleibt auf deinem PC): zeigt passende Rabatte wie Young-Preise und die My BahnCard', 'Tickets & Verkehrsmittel'],
	['ohneDticket', 'ohne-dticket', 'number', 0, 'Davon ohne Deutschlandticket: so viele Mitreisende zahlen die D-Ticket-Abschnitte mit dem Quer-durchs-Land-Ticket', 'Tickets & Verkehrsmittel'],
	['bahncard', 'bahncard', 'string', null, 'BahnCard: bc25 | bc50 | bc100', 'Tickets & Verkehrsmittel'],
	['alarmStunden', 'alarm-hours', 'number', 6, 'Preisalarm: alle so viele Stunden prüfen, solange der Reiseplaner läuft (0 = aus)', 'Tickets & Verkehrsmittel'],
	['nightTrains', 'night-trains', 'boolean', true, 'Nachtzüge (Nightjet, European Sleeper, EuroNight) bei Strecken ab 350 km mitsuchen', 'Tickets & Verkehrsmittel'],
	['bc25Preis', 'bc25-price', 'number', 62.9, 'BahnCard-Rechner: Preis BahnCard 25, 2. Klasse, pro Jahr (bitte auf bahn.de prüfen)', 'Tickets & Verkehrsmittel'],
	['bc50Preis', 'bc50-price', 'number', 244, 'BahnCard-Rechner: Preis BahnCard 50, 2. Klasse, pro Jahr (bitte auf bahn.de prüfen)', 'Tickets & Verkehrsmittel'],
	['scheduleSource', 'schedule', 'string', 'transitous', 'Fahrplanquelle: transitous (offen, empfohlen) | db', 'Datenquellen'],
	['contact', 'contact', 'string', null, 'Deine Kontaktangabe für Transitous (E-Mail oder Webseite, Pflicht laut deren Regeln)', 'Datenquellen'],
	['grenzbahnhof', 'grenzbahnhof', 'boolean', true, 'Ausland: auch mit dem D-Ticket bis zum Grenzbahnhof fahren und dort ein Ticket der ausländischen Bahn kaufen', 'Tickets & Verkehrsmittel'],
	['grenzbahnhofMax', 'grenzbahnhof-max', 'number', 2, 'Ausland: so viele Grenzbahnhöfe auf dem Weg prüfen (je zwei Fahrplanabfragen)', 'Tickets & Verkehrsmittel'],
	['includeFullDticket', 'full-dticket', 'boolean', true, 'Reine Nahverkehrsroute mit anzeigen (0 €)', 'Tickets & Verkehrsmittel'],

	['originRadiusKm', 'origin-radius', 'number', 80, 'Umkreis für andere Einstiegsbahnhöfe (km)', 'Umsteige-Suche'],
	['destRadiusKm', 'dest-radius', 'number', 90, 'Umkreis für andere Ausstiegsbahnhöfe (km)', 'Umsteige-Suche'],
	['maxOriginHubs', 'max-origin-hubs', 'number', 3, 'Wie viele Einstiegsbahnhöfe automatisch prüfen', 'Umsteige-Suche'],
	['maxDestHubs', 'max-dest-hubs', 'number', 2, 'Wie viele Ausstiegsbahnhöfe automatisch prüfen', 'Umsteige-Suche'],
	['extraOriginHubs', 'via-start', 'list', [], 'Diese Einstiegsbahnhöfe immer prüfen, z. B. "Köln Hbf,Hagen Hbf"', 'Umsteige-Suche'],
	['extraDestHubs', 'via-end', 'list', [], 'Diese Ausstiegsbahnhöfe immer prüfen, z. B. "Augsburg Hbf"', 'Umsteige-Suche'],
	['perPair', 'per-pair', 'number', 3, 'Günstigste Fernzug-Angebote je Bahnhofspaar', 'Umsteige-Suche'],
	['transferBufferMin', 'transfer-buffer', 'number', 8, 'Umstiegspuffer zwischen getrennten Tickets (min)', 'Umsteige-Suche'],

	['busBufferMin', 'bus-buffer', 'number', 15, 'Puffer vor/nach Fernbus (min)', 'Bus & Flug'],
	['abfahrtArt', 'abfahrt-art', 'string', 'umkreis', 'Abfahrtsorte für Bus und Flug: umkreis (Kilometer um den Start) | laender (alle Orte in den gewählten Ländern)', 'Bus & Flug'],
	['abfahrtLaender', 'abfahrt-laender', 'list', ['DE'], 'Länder für Abfahrt und Abflug, wenn abfahrtArt = laender (z. B. DE,NL,BE)', 'Bus & Flug'],
	['busStaedteProLand', 'bus-staedte-pro-land', 'number', 2, 'Länder-Modus: so viele Fernbus-Städte je gewähltem Land sicher prüfen (die nächsten)', 'Bus & Flug'],
	['flughaefenProLand', 'flughaefen-pro-land', 'number', 2, 'Länder-Modus: so viele große Flughäfen je gewähltem Land sicher prüfen', 'Bus & Flug'],
	['maxZubringerUmstiege', 'max-zubringer-umstiege', 'number', 4, 'Fernbus: höchstens so viele Umstiege auf der Zugfahrt zum Bus (sonst unsinnige Ketten, z. B. Nachtbusse um 3 Uhr)', 'Bus & Flug'],
	['kurzstreckeKm', 'kurzstrecke', 'number', 150, 'Kurze Strecken (bis so viele km Luftlinie) mit kleinerem Umkreis und weniger Umstiegsbahnhöfen suchen, das ist viel schneller (0 = aus)', 'Umsteige-Suche'],
	['sichererUmstiegMin', 'sicherer-umstieg', 'number', 20, 'Bei weniger Umstiegszeit zum Fernzug (getrennte Tickets) eine frühere Zubringer-Fahrt vorschlagen (min)', 'Umsteige-Suche'],
	['busRadiusKm', 'bus-radius', 'number', 180, 'Umkreis für andere Fernbus-Städte an Start und Ziel (km), nur Städte auf dem Weg', 'Bus & Flug'],
	['maxBusOriginCities', 'max-bus-origin', 'number', 2, 'Wie viele weitere Fernbus-Einstiegsstädte prüfen', 'Bus & Flug'],
	['maxBusDestCities', 'max-bus-dest', 'number', 4, 'Wie viele weitere Fernbus-Ausstiegsstädte prüfen', 'Bus & Flug'],
	['airportRadiusKm', 'airport-radius', 'number', 130, 'Umkreis für Flughäfen (km)', 'Bus & Flug'],
	['airportRadiusFernKm', 'airport-radius-fern', 'number', 250, 'Umkreis für Abflughäfen bei Fernreisen (km), auch im Ausland (Brüssel, Amsterdam …)', 'Bus & Flug'],
	['maxAirportsFern', 'max-airports-fern', 'number', 14, 'Höchstens so viele Abflughäfen bei Fernreisen prüfen', 'Bus & Flug'],
	['minFlugKm', 'min-flug-km', 'number', 250, 'Flüge erst ab so vielen km Luftlinie suchen, wenn auch Bahn oder Bus gewählt ist', 'Bus & Flug'],
	['googleCheckTop', 'google-check', 'number', 2, 'Hin und zurück: so viele beste Termine live bei Google Flights prüfen (je 2 Suchen)', 'Bus & Flug'],
	['stopoverSearch', 'stopover', 'boolean', true, 'Bei Fernreisen auch selbst zusammengestellte Flüge über einen Umsteigeflughafen prüfen', 'Bus & Flug'],
	['stopoverHubs', 'stopover-hubs', 'list', ['MAD', 'BCN', 'LIS'], 'Umsteigeflughäfen für die Zwischenstopp-Suche (IATA)', 'Bus & Flug'],
	['stopoverMaxNights', 'stopover-nights', 'number', 1, 'Höchstens so viele Nächte am Umsteigeflughafen (0 = nur am selben Tag)', 'Bus & Flug'],
	['selfTransferMin', 'self-transfer', 'number', 180, 'Mindestzeit zum Selbst-Umsteigen zwischen getrennten Flugtickets (min)', 'Bus & Flug'],
	['airportsFrom', 'airports-from', 'list', [], 'Feste Abflughäfen statt Umkreis, z. B. "DUS,CGN"', 'Bus & Flug'],
	['airportsTo', 'airports-to', 'list', [], 'Feste Zielflughäfen, z. B. "MUC,FMM"', 'Bus & Flug'],
	['airportBufferMin', 'airport-buffer', 'number', 90, 'Vor Abflug am Flughafen sein (min)', 'Bus & Flug'],
	['airportExitMin', 'airport-exit', 'number', 30, 'Vom Aussteigen bis zum Zug (min)', 'Bus & Flug'],
	['flightSource', 'flight-source', 'string', 'smart', 'Flugquelle: smart (Kiwi sucht kostenlos, Google Flights prüft die besten Termine), kiwi (nur kostenlos), serpapi (nur Google Flights) oder beide', 'Bus & Flug'],
	['maxFlightSearchesPerMonth', 'max-flight-searches', 'number', 200, 'Höchstens so viele SerpApi-Flugsuchen pro Monat (kostenloser Plan: 250)', 'Bus & Flug'],
	...HOTEL_SETTINGS,
];

const parse = (type, v) => v == null ? v : ({number: num, list, boolean: bool, string: String})[type](v);

// Erlaubte Werte, damit ein Tippfehler in reise.config.json die App nicht lahmlegt (ungültig = Standard)
const ERLAUBT = {mode: ['cheapest', 'fastest', 'balanced'], scheduleSource: ['transitous', 'db'], flightSource: ['smart', 'kiwi', 'serpapi', 'beide'],
	baggage: ['klein', 'hand', 'koffer', 'beides', 'alle'], abfahrtArt: ['umkreis', 'laender'], staySort: ['price', 'rating', 'distance', 'relevance']};
const istTag = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(d + 'T12:00:00Z').toISOString().slice(0, 10) === d;
/** Ist v ein gültiger Wert für die Einstellung k? (nach parse) */
export function gueltig(k, v) {
	if (v == null) return true;
	const s = SETTINGS.find(x => x[0] === k);
	if (!s) return false;
	if (ERLAUBT[k]) return ERLAUBT[k].includes(v);
	if (s[2] === 'number') return Number.isFinite(v) && v >= 0 && !(k === 'adults' && (v < 1 || v > 9)) && !(k === 'grenzbahnhofMax' && v > 5) && !(k === 'alter' && (v > 120 || !Number.isInteger(v))) && !(k === 'ohneDticket' && (v > 8 || !Number.isInteger(v)));
	if (k === 'days') return Array.isArray(v) && v.every(istTag);
	if (k === 'modes') return Array.isArray(v) && v.length > 0 && v.every(m => ['rail', 'bus', 'flight'].includes(m));
	if (k === 'stayKinds') return Array.isArray(v) && v.every(m => ['hotel', 'hostel', 'apartment'].includes(m));
	if (['earliest', 'latestArrival', 'rueckAb'].includes(k)) return /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
	if (k === 'bahncard') return [null, '', 'bc25', 'bc50', 'bc100'].includes(v);
	if (['returnDay', 'rtFrom', 'rtTo', 'rtBis', 'rtRueckVon', 'rtRueckBis'].includes(k)) return istTag(v);
	if (k === 'rtFest') return ['flex', 'hin', 'rueck', 'beide'].includes(v);
	return true;
}

export const defaults = () => Object.fromEntries(SETTINGS.map(([k, , , d]) => [k, Array.isArray(d) ? [...d] : d]));

/** Liest reise.config.json (oder den angegebenen Pfad). Unbekannte Schlüssel -> Fehler, damit Tippfehler auffallen. */
export function loadConfig(path) {
	const file = path || (existsSync(inRoot('reise.config.json')) ? inRoot('reise.config.json') : null);
	if (!file) return {};
	// Windows-Editoren speichern gern mit BOM (\uFEFF) am Anfang: vor dem Parsen entfernen
	let raw;
	try { raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
	catch (e) {
		if (path) throw new Error(`${file} ist kein gültiges JSON: ${e.message}`);
		console.error(`Warnung: ${file} ist kein gültiges JSON (${e.message}). Es gelten die Standardwerte.`);
		return {};
	}
	const out = {};
	for (const [k, v] of Object.entries(raw || {})) {
		const s = SETTINGS.find(x => x[0] === k);
		if (!s) {
			if (path) throw new Error(`Unbekannte Einstellung "${k}" in ${file}`);
			console.error(`Warnung: unbekannte Einstellung "${k}" in ${file} wird ignoriert.`);
			continue;
		}
		try {
			const w = parse(s[2], v);
			if (!gueltig(k, w)) throw new Error('ungültig');
			out[k] = w;
		} catch { console.error(`Warnung: Wert für "${k}" in ${file} ist ungültig und wird ignoriert.`); }
	}
	return out;
}

/** parseArgs-Optionen aus der Tabelle bauen. */
export function cliOptions() {
	const o = {config: {type: 'string'}, json: {type: 'string'}, verbose: {type: 'boolean', short: 'v'}, help: {type: 'boolean', short: 'h'}};
	for (const [, flag, type] of SETTINGS) {
		o[flag] = {type: type === 'boolean' ? 'boolean' : 'string'};
		if (type === 'boolean') o[`no-${flag}`] = {type: 'boolean'};
	}
	return o;
}

/** Nur die auf der Kommandozeile gesetzten Werte. */
export function fromCli(values) {
	const out = {};
	for (const [k, flag, type] of SETTINGS) {
		if (values[flag] !== undefined) out[k] = parse(type, values[flag]);
		if (type === 'boolean' && values[`no-${flag}`]) out[k] = false;
	}
	return out;
}

/** Endgültige Einstellungen + abgeleitete Werte. */
export function finalize(s) {
	const r = {...s};
	r.maxDurationMin = r.maxDurationHours != null ? Math.round(r.maxDurationHours * 60) : null;
	const hasLimits = r.maxPrice != null || r.maxDurationMin != null || r.maxTransfers != null;
	if (r.top == null) r.top = hasLimits ? 100 : 10;
	if (!['cheapest', 'fastest', 'balanced'].includes(r.mode)) throw new Error(`--mode muss cheapest, fastest oder balanced sein`);
	return r;
}

export function helpText() {
	const groups = {};
	for (const [k, flag, type, d, desc, g] of SETTINGS) {
		const def = d == null || (Array.isArray(d) && !d.length) ? '' : `  [Standard: ${Array.isArray(d) ? d.join(',') : d}]`;
		(groups[g] ||= []).push(`  --${(flag + (type === 'boolean' ? '' : ' <wert>')).padEnd(26)} ${desc}${def}\n  ${''.padEnd(28)} (Konfig-Datei: "${k}")`);
	}
	return `Benutzung:
  node src/cli.js plan --from <Ort> --to <Ort> --days <Tage> [Optionen]
  node src/cli.js ask "<Wunsch in normalen Sätzen>" [Optionen]

${Object.entries(groups).map(([g, l]) => `${g}:\n${l.join('\n')}`).join('\n\n')}

Sonstiges:
  --config <datei>             Einstellungen aus JSON-Datei (Standard: ./reise.config.json, falls vorhanden)
  --json <datei>               Ergebnisse zusätzlich als JSON speichern
  -v, --verbose                Jeden einzelnen Zug anzeigen
`;
}
