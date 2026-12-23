// Reise- und Sicherheitshinweise des Auswärtigen Amts (Open-Data-Schnittstelle, ohne Schlüssel).
// Bedingungen des AA: Herkunft klar erkennbar, Inhalte aktuell halten (deshalb höchstens 6 Stunden speichern), keine Gewähr.
// Nicht für Deutschland selbst. Ohne Netz oder bei Fehlern gibt es einfach keinen Hinweis.
import {mkdirSync, readFileSync, writeFileSync, existsSync} from 'node:fs';
import {join} from 'node:path';
import {inRoot} from './paths.js';
import {log} from './util.js';

const BASE = 'https://www.auswaertiges-amt.de/opendata/travelwarning';
const DIR = inRoot('.cache', 'auswaertiges-amt');
const TTL = 6 * 3600e3;
export const QUELLE = 'Auswärtiges Amt, Reise- und Sicherheitshinweise';
export const LINK = 'https://www.auswaertiges-amt.de/de/reiseundsicherheit/reise-und-sicherheitshinweise';

async function holen(pfad, datei) {
	const f = join(DIR, datei);
	if (existsSync(f)) { try { const {t, v} = JSON.parse(readFileSync(f, 'utf8')); if (Date.now() - t < TTL) return v; } catch {} }
	const r = await fetch(BASE + pfad, {headers: {Accept: 'application/json', 'User-Agent': 'Reiseplaner/0.3 (privates Projekt)'}, signal: AbortSignal.timeout(10000)});
	if (!r.ok) throw new Error(`Auswärtiges Amt HTTP ${r.status}`);
	const v = (await r.json()).response;
	try { mkdirSync(DIR, {recursive: true}); writeFileSync(f, JSON.stringify({t: Date.now(), v})); } catch {}
	return v;
}

/** Stufe in Worten, die stärkste zuerst. */
export function stufe(x) {
	if (!x) return null;
	if (x.warning) return 'Reisewarnung';
	if (x.partialWarning) return 'Teilreisewarnung';
	if (x.situationWarning) return 'Sicherheitshinweis wegen der Lage';
	if (x.situationPartWarning) return 'Sicherheitshinweis für Teile des Landes';
	return null;
}

let liste = null;
/** Alle Länder: ISO-Code → {id, name, stufe}. */
export async function laenderListe() {
	try {
		const v = await holen('', 'liste.json');
		const m = new Map();
		for (const [id, x] of Object.entries(v)) if (x && x.countryCode) m.set(x.countryCode.toUpperCase(), {id, name: x.countryName, stufe: stufe(x), stand: x.lastModified ? new Date(x.lastModified * 1000).toISOString() : null});
		liste = m;
		return m;
	} catch (e) { log('auswärtiges amt', e.message); return liste || new Map(); }
}

const text = (html) => String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|li)>/gi, '\n').replace(/<[^>]+>/g, ' ')
	.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
/** Abschnitt „Reisedokumente“ (Pass, Personalausweis, Visum) als Text, gekürzt. */
export function reisedokumente(html) {
	const m = String(html || '').match(/<h[2-4][^>]*>\s*Reisedokumente\s*<\/h[2-4]>([\s\S]*?)(?=<h[2-4][^>]*>)/i);
	if (!m) return null;
	const t = text(m[1]);
	return t.length > 900 ? t.slice(0, t.lastIndexOf(' ', 880)) + ' …' : t;
}

/** Hinweis für ein Land (ISO-2-Code). null für Deutschland, unbekannte Länder oder ohne Netz. */
export async function reisehinweis(code) {
	code = String(code || '').toUpperCase();
	if (!/^[A-Z]{2}$/.test(code) || code === 'DE') return null;
	const l = (await laenderListe()).get(code);
	if (!l) return null;
	let dokumente = null;
	try { const v = await holen('/' + encodeURIComponent(l.id), `land-${l.id}.json`); const x = Object.values(v).find(y => y && y.countryCode); dokumente = reisedokumente(x?.content); } catch (e) { log('auswärtiges amt', e.message); }
	return {land: code, name: l.name, stufe: l.stufe, dokumente, stand: l.stand, quelle: QUELLE, link: LINK};
}
