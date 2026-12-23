import {AsyncLocalStorage} from 'node:async_hooks';
// Kleine Helfer für Zeit, Distanz und Rate-Limiting.

const TZ = 'Europe/Berlin';

/** Offset von Europe/Berlin (z. B. "+01:00") für ein Datum. */
export function berlinOffset(date) {
	const parts = new Intl.DateTimeFormat('en-US', {timeZone: TZ, timeZoneName: 'longOffset'})
		.formatToParts(date);
	const off = parts.find(p => p.type === 'timeZoneName')?.value || 'GMT+01:00';
	return off === 'GMT' ? '+00:00' : off.replace('GMT', '');
}

/** "2026-12-27" + "06:30" (Berliner Ortszeit) -> Date */
export function berlinDate(day, time = '00:00') {
	const guess = new Date(`${day}T${time}:00Z`);
	return new Date(`${day}T${time}:00${berlinOffset(guess)}`);
}

/** "2026-12-27 07:05" (Ortszeit, z. B. von Google Flights) -> Date */
export function berlinLocal(str) {
	const [d, t] = str.trim().split(/[ T]/);
	return berlinDate(d, t.slice(0, 5));
}

export const fmtTime = (d) => new Date(d).toLocaleTimeString('de-DE', {timeZone: TZ, hour: '2-digit', minute: '2-digit'});
export const fmtDate = (d) => new Date(d).toLocaleDateString('de-DE', {timeZone: TZ, weekday: 'short', day: '2-digit', month: '2-digit'});
export const fmtDur = (min) => `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')} h`;
export const minutesBetween = (a, b) => (new Date(b) - new Date(a)) / 60000;
export const addMinutes = (d, m) => new Date(new Date(d).getTime() + m * 60000);

export function haversineKm(a, b) {
	const R = 6371, rad = Math.PI / 180;
	const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
	return 2 * R * Math.asin(Math.sqrt(h));
}

/** Führt async-Funktionen nacheinander mit Mindestabstand aus (DB erlaubt ~60 Req/min). */
/** Abbruch einer Suche: der Server führt jede Suche in suchLauf.run({abgebrochen}) aus, jede Abfrage an einen Dienst prüft vorher. */
export const suchLauf = new AsyncLocalStorage();
export const istAbgebrochen = () => !!suchLauf.getStore()?.abgebrochen;
export function pruefeAbbruch() { if (istAbgebrochen()) throw new Error('Suche abgebrochen'); }

export function rateLimiter(minIntervalMs, {gleichzeitig = 1} = {}) {
	// Höchstens eine neue Anfrage je minIntervalMs. Mit gleichzeitig > 1 darf die nächste schon starten, während eine
	// langsame Antwort noch unterwegs ist (gleich viele Anfragen, nur weniger Leerlauf), aber nie mehr als so viele auf einmal.
	let chain = Promise.resolve();
	let last = 0, unterwegs = 0;
	const frei = [];
	return (fn) => {
		const start = chain.then(async () => {
			pruefeAbbruch();
			while (unterwegs >= gleichzeitig) await new Promise(r => frei.push(r));
			const wait = last + minIntervalMs - Date.now();
			if (wait > 0) await new Promise(r => setTimeout(r, wait));
			pruefeAbbruch();
			last = Date.now();
			unterwegs++;
		});
		chain = start.catch(() => {});
		return start.then(async () => {
			try { return await fn(); }
			finally { unterwegs--; frei.shift()?.(); }
		});
	};
}

export const log = (...a) => { if (process.env.REISE_DEBUG) console.error('[debug]', ...a); };
