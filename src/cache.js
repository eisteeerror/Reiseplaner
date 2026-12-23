// Zwischenspeicher (.cache) klein halten: Abgelaufenes löschen und eine Obergrenze einhalten.
// Gemerkte Preise (bahnde-preise.json) und der SerpApi-Zähler liegen direkt in .cache und bleiben unberührt.
import {readdirSync, statSync, unlinkSync, existsSync} from 'node:fs';
import {join} from 'node:path';
import {inRoot} from './paths.js';

const DIR = inRoot('.cache');
// Höchstalter je Unterordner (etwas länger als die Gültigkeit beim Lesen)
const MAX_ALTER = {transitous: 26, flix: 4, kiwi: 8, flights: 14, db: 8, travelpayouts: 50, hotels: 50, ferien: 24 * 30};
const STANDARD_ALTER = 50;

function dateien(dir = DIR) {
	const out = [];
	if (!existsSync(dir)) return out;
	for (const sub of readdirSync(dir, {withFileTypes: true})) {
		if (!sub.isDirectory()) continue;
		const d = join(dir, sub.name);
		for (const f of readdirSync(d)) {
			try { const s = statSync(join(d, f)); if (s.isFile()) out.push({pfad: join(d, f), ordner: sub.name, groesse: s.size, zeit: s.mtimeMs}); } catch {}
		}
	}
	return out;
}

/** Abgelaufene Dateien löschen, danach die ältesten, bis alles unter maxMb liegt. Gibt {geloescht, mb} zurück. */
export function cacheAufraeumen({maxMb = 100, alles = false, dir = DIR} = {}) {
	const jetzt = Date.now();
	let geloescht = 0;
	const rest = [];
	for (const f of dateien(dir)) {
		const alt = jetzt - f.zeit > (MAX_ALTER[f.ordner] ?? STANDARD_ALTER) * 3600e3;
		if (alles || alt) { try { unlinkSync(f.pfad); geloescht++; } catch {} } else rest.push(f);
	}
	let summe = rest.reduce((n, f) => n + f.groesse, 0);
	for (const f of rest.sort((a, b) => a.zeit - b.zeit)) {
		if (summe <= maxMb * 1048576) break;
		try { unlinkSync(f.pfad); geloescht++; summe -= f.groesse; } catch {}
	}
	return {geloescht, mb: Math.round(summe / 104857.6) / 10};
}

export const cacheGroesse = () => Math.round(dateien().reduce((n, f) => n + f.groesse, 0) / 104857.6) / 10;
