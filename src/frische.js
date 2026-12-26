// Wie frisch müssen Preise sein? Alle Preisquellen (Flixbus, Kiwi.com) benutzen dieselben Regeln.
// Jede Antwort trägt die Uhrzeit mit, zu der der Anbieter sie gegeben hat (stand). Die Oberfläche zeigt sie an.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pruefeAbbruch} from './util.js';

export const FRISCH_MS = 10 * 60e3;       // normale Suche: höchstens 10 Minuten alt
export const JETZT_MS = 60e3;             // „Preis jetzt prüfen“: praktisch immer neu (1 Minute gegen Doppelklicks)
export const UEBERSICHT_MS = 3 * 3600e3;  // Preiskalender, „Wohin?“ und lange Zeiträume: viele Abfragen auf einmal, darum bis 3 Stunden
const ERSATZ_MS = 6 * 3600e3;             // antwortet der Anbieter nicht: lieber der letzte bekannte Preis (mit Uhrzeit) als keiner

/** Merkt sich Antworten je Schlüssel in dir. Gibt eine Funktion zurück: (schluessel, holen, {maxAlterMs, ersatz}) -> {wert, stand}. */
export function preisSpeicher(dir) {
	return async (schluessel, holen, {maxAlterMs = FRISCH_MS, ersatz = true} = {}) => {
		const datei = `${dir}/${createHash('sha1').update(schluessel).digest('hex')}.json`;
		let alt = null;
		try { const c = JSON.parse(readFileSync(datei, 'utf8')); if (Number.isFinite(c.t) && c.v !== undefined) alt = c; } catch {}
		const alter = alt ? Date.now() - alt.t : Infinity;
		const aus = (c) => ({wert: c.v, stand: new Date(c.t).toISOString()});
		if (alter >= 0 && alter < maxAlterMs) return aus(alt);
		try {
			const neu = {v: await holen(), t: Date.now()};
			try { mkdirSync(dir, {recursive: true}); writeFileSync(datei, JSON.stringify(neu)); } catch {}
			return aus(neu);
		} catch (e) {
			pruefeAbbruch(); // „Suche abbrechen“ ist kein Ausfall des Anbieters
			if (ersatz && alter >= 0 && alter < ERSATZ_MS) return aus(alt);
			throw e;
		}
	};
}

/** Älteste Uhrzeit aus mehreren Preisen: so alt ist die ganze Liste (oder der zusammengesetzte Preis). */
export function aeltester(...staende) {
	const t = staende.flat().filter(Boolean).map(x => Date.parse(x)).filter(Number.isFinite);
	return t.length ? new Date(Math.min(...t)).toISOString() : null;
}
