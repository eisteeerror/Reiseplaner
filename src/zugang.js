// Zugangsschlüssel (SerpApi, Travelpayouts) aus der Oberfläche in die .env schreiben.
// Nur diese Namen, nur harmlose Zeichen. Andere Zeilen der .env bleiben unverändert.
// Die Schlüssel verlassen den Server nie wieder: nach außen gibt es nur "gesetzt: ja/nein".
import {existsSync, readFileSync, writeFileSync, renameSync} from 'node:fs';
import {inRoot} from './paths.js';

export const ZUGAENGE = {serpapi: 'SERPAPI_KEY', travelpayouts: 'TRAVELPAYOUTS_TOKEN'};
const MUSTER = /^[A-Za-z0-9_-]{8,128}$/;

export function zugangPruefen(art, wert) {
	if (!Object.hasOwn(ZUGAENGE, art)) return 'Unbekannter Zugang.';
	if (wert == null || wert === '') return null;
	if (typeof wert !== 'string' || !MUSTER.test(wert)) return 'Der Schlüssel darf nur Buchstaben, Ziffern, „-“ und „_“ enthalten (8 bis 128 Zeichen). Bitte ohne Leerzeichen einfügen.';
	return null;
}

/** Ersetzt NAME=… in einem .env-Text (oder hängt es an); wert null entfernt die Zeile. */
export function envSetzen(text, name, wert) {
	const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
	const nl = /\r\n/.test(text) ? '\r\n' : '\n';
	const zeilen = (bom ? text.slice(1) : text).split(/\r?\n/);
	if (zeilen.length && zeilen.at(-1) === '') zeilen.pop();
	const treffer = (z) => new RegExp(`^\\s*(export\\s+)?${name}\\s*=`).test(z);
	let gesetzt = false;
	const neu = [];
	for (const z of zeilen) {
		if (!treffer(z)) { neu.push(z); continue; }
		if (wert != null && !gesetzt) { neu.push(`${name}=${wert}`); gesetzt = true; }
	}
	if (wert != null && !gesetzt) neu.push(`${name}=${wert}`);
	return neu.length ? bom + neu.join(nl) + nl : '';
}

export function zugangSpeichern(art, wert, datei = inRoot('.env')) {
	const fehler = zugangPruefen(art, wert);
	if (fehler) { const e = new Error(fehler); e.status = 400; throw e; }
	const name = ZUGAENGE[art];
	const v = wert ? wert : null;
	const alt = existsSync(datei) ? readFileSync(datei, 'utf8') : '';
	const tmp = datei + '.tmp';
	writeFileSync(tmp, envSetzen(alt, name, v), {mode: 0o600});
	renameSync(tmp, datei);
	if (v) process.env[name] = v; else delete process.env[name];
}

export const zugangStatus = () => Object.fromEntries(Object.entries(ZUGAENGE).map(([k, n]) => [k, !!process.env[n]]));
