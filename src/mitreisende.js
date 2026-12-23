// Mitreisende ohne Deutschlandticket: Für die Abschnitte, die du mit dem D-Ticket fährst, brauchen sie ein eigenes Ticket.
// Gerechnet wird mit dem Quer-durchs-Land-Ticket (bahn.de, Stand 23.12.2026): 53 € für eine Person, jede weitere bis fünf +14 €.
// Es gilt in Regionalzügen und S-Bahnen, werktags ab 9 Uhr, an Wochenenden, bundesweiten Feiertagen, 24. und 31.12. ganztägig,
// jeweils bis 3 Uhr am Folgetag. In Fernzügen gilt es nicht, auch nicht dort, wo das D-Ticket seit 13.12.2026 anerkannt wird.

export const QDL = {erste: 53, weitere: 14, maxPersonen: 5};

export function qdlPreis(personen) {
	let rest = Math.max(0, Math.round(personen)), summe = 0;
	while (rest > 0) {
		const n = Math.min(rest, QDL.maxPersonen);
		summe += QDL.erste + QDL.weitere * (n - 1);
		rest -= n;
	}
	return summe;
}

// Ostersonntag (Gauß, gregorianisch) als YYYY-MM-DD
function ostern(j) {
	const a = j % 19, b = Math.floor(j / 100), c = j % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
	const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
	const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
	const monat = Math.floor((h + l - 7 * m + 114) / 31), tag = ((h + l - 7 * m + 114) % 31) + 1;
	return new Date(Date.UTC(j, monat - 1, tag));
}
const iso = (d) => d.toISOString().slice(0, 10);
const plus = (d, n) => new Date(d.getTime() + n * 864e5);

/** Bundesweite Feiertage, dazu 24. und 31.12. (an denen gilt das Quer-durchs-Land-Ticket ab 0 Uhr). */
export function ganztagsTag(tag) {
	const d = new Date(tag + 'T12:00:00Z');
	const wt = d.getUTCDay();
	if (wt === 0 || wt === 6) return true;
	const j = d.getUTCFullYear(), md = tag.slice(5);
	if (['01-01', '05-01', '10-03', '12-24', '12-25', '12-26', '12-31'].includes(md)) return true;
	const o = ostern(j);
	return [-2, 1, 39, 50].map(n => iso(plus(o, n))).includes(tag);
}

const berlinTag = (t) => new Date(t).toLocaleDateString('sv-SE', {timeZone: 'Europe/Berlin'});
const berlinZeit = (t) => new Date(t).toLocaleTimeString('de-DE', {timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hour12: false});
const FERN = new Set(['national', 'nationalExpress']);

/** Was die Mitreisenden ohne D-Ticket für die D-Ticket-Abschnitte einer Verbindung zahlen.
 *  Ergebnis null, wenn die Verbindung keinen D-Ticket-Abschnitt hat. */
export function mitreisendeKosten(segments, anzahl) {
	if (!(anzahl > 0)) return null;
	const dt = (segments || []).filter(s => s.ticket === 'D-Ticket' && s.mode !== 'walk');
	if (!dt.length) return null;
	// Fahrten nach Mitternacht bis 3 Uhr zählen noch zum Vortag
	const tagVon = (s) => { const z = berlinZeit(s.dep); return z < '03:00' ? berlinTag(new Date(new Date(s.dep).getTime() - 3.5 * 3600e3)) : berlinTag(s.dep); };
	const tage = new Map();
	for (const s of dt) { const t = tagVon(s); if (!tage.has(t)) tage.set(t, []); tage.get(t).push(s); }
	const offen = [];
	let preis = 0;
	// Wo das Quer-durchs-Land-Ticket nicht gilt: normales Ticket grob schätzen (Strecke aus der Fahrzeit, Normalpreis je km)
	const schaetzung = {lo: 0, hi: 0};
	const schaetze = (segs) => {
		let lo = 0, hi = 0;
		for (const s of segs) {
			const min = Math.max(0, (new Date(s.arr) - new Date(s.dep)) / 60e3);
			const fern = FERN.has(s.mode), km = min * (fern ? 1.6 : 0.8);
			lo += km * (fern ? 0.10 : 0.18); hi += km * (fern ? 0.25 : 0.30);
		}
		schaetzung.lo += Math.max(3, Math.round(lo)) * anzahl; schaetzung.hi += Math.max(5, Math.round(hi)) * anzahl;
	};
	for (const [tag, segs] of tage) {
		if (segs.some(s => FERN.has(s.mode))) { schaetze(segs); offen.push(`Im Fernzug ${segs.find(s => FERN.has(s.mode)).line} gilt das Quer-durchs-Land-Ticket nicht: Mitreisende ohne D-Ticket brauchen dafür ein DB-Ticket.`); continue; }
		const frueh = segs.find(s => berlinZeit(s.dep) < '09:00' && berlinZeit(s.dep) >= '03:00');
		if (frueh && !ganztagsTag(tag)) { schaetze(segs); offen.push(`Das Quer-durchs-Land-Ticket gilt werktags erst ab 9 Uhr, die Fahrt beginnt um ${berlinZeit(frueh.dep)}: Mitreisende ohne D-Ticket brauchen dafür ein normales Ticket.`); continue; }
		preis += qdlPreis(anzahl);
	}
	const tagesZahl = tage.size - offen.length;
	const n = (x) => x === 1 ? 'eine Person' : `${x} Personen`;
	return {
		anzahl, preis, offen: offen.length > 0, tage: tagesZahl, schaetzung: offen.length ? schaetzung : null,
		hinweis: tagesZahl ? `Für ${n(anzahl)} ohne Deutschlandticket: Quer-durchs-Land-Ticket ${preis.toLocaleString('de-DE', {minimumFractionDigits: 0})} €${tagesZahl > 1 ? ` (${tagesZahl} Tage)` : ''}. Bleibt die Fahrt in einem Bundesland, ist ein Länder-Ticket oft günstiger.` : null,
		offenHinweise: offen.length ? [...offen, `Geschätzt für ${n(anzahl)}: ca. ${schaetzung.lo}–${schaetzung.hi} € für diese Abschnitte (Normalpreis, eingerechnet).`] : offen,
	};
}
