// Schulferien aller Bundesländer von der OpenHolidays API (https://openholidaysapi.org, kostenlos, ohne Schlüssel).
// Nur für die Bahn-Schätzung: am Ferienbeginn sind Sparpreise laut Verbraucherzentrale im Median rund 21 % teurer.
// Je Jahr eine Abfrage, 30 Tage zwischengespeichert. Fällt der Dienst aus, rechnet die Schätzung einfach ohne Ferien.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {inRoot} from './paths.js';
import {log} from './util.js';

const DIR = inRoot('.cache', 'ferien');
const TTL = 30 * 864e5;
const jahre = new Map(); // Jahr -> [{start, ende, laender}]

export async function ferienLaden(jahr) {
	if (jahre.has(jahr)) return jahre.get(jahr);
	const file = `${DIR}/${jahr}.json`;
	try { const c = JSON.parse(readFileSync(file, 'utf8')); if (Date.now() - c.t < TTL) { jahre.set(jahr, c.daten); return c.daten; } } catch {}
	try {
		const url = `https://openholidaysapi.org/SchoolHolidays?countryIsoCode=DE&validFrom=${jahr}-01-01&validTo=${jahr}-12-31&languageIsoCode=DE`;
		const res = await fetch(url, {headers: {Accept: 'application/json'}, signal: AbortSignal.timeout(15000)});
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const daten = (await res.json()).map(f => ({start: f.startDate, ende: f.endDate, laender: (f.subdivisions || []).map(x => x.shortName)}));
		mkdirSync(DIR, {recursive: true});
		writeFileSync(file, JSON.stringify({t: Date.now(), daten}));
		jahre.set(jahr, daten);
		return daten;
	} catch (e) { log('ferien', e.message); jahre.set(jahr, []); return []; }
}

const plusTage = (day, n) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Liegt der Tag am Ferienbeginn (2 Tage davor bis 1 Tag danach) in mindestens einem Bundesland? Nur aus dem Zwischenspeicher. */
export function amFerienbeginn(day) {
	const liste = jahre.get(Number(day.slice(0, 4))) || [];
	return liste.some(f => day >= plusTage(f.start, -2) && day <= plusTage(f.start, 1));
}
/** Nur für Tests */
export const _setzeFerien = (jahr, daten) => jahre.set(jahr, daten);
