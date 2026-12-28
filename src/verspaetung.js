// Wie oft kommen Züge an einem Bahnhof zu spät? Monatswerte der DB (piebro/deutsche-bahn-data, CC BY 4.0).
// Für Umstiege: Ist der Puffer kürzer als die übliche Verspätung des ankommenden Zugs, gibt es einen Hinweis.
import DATEN from './data/verspaetung.json' with {type: 'json'};

export const QUELLE = `Verspätungen: ${DATEN.quelle}, Monat ${DATEN.zeitraum}`;
const norm = (n) => String(n || '').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/hauptbahnhof/g, 'hbf').replace(/[^a-z0-9]/g, '');
const INDEX = new Map(Object.entries(DATEN.bahnhoefe).map(([name, v]) => [norm(name), {name, ...v}]));

/** Zugart eines Abschnitts: fern (ICE/IC/EC), regio (RE/RB) oder s (S-Bahn). Busse und Trams: null. */
export function zugart(seg) {
	const m = seg.mode, l = String(seg.line || '');
	if (m === 'nationalExpress' || m === 'national' || /^(ICE|IC|EC|ECE|RJX?|NJ|FLX)\b/.test(l)) return 'fern';
	if (m === 'suburban' || /^S\s?\d/.test(l)) return 's';
	if (m === 'regional' || m === 'train' || /^(RE|RB|IRE|MEX|RS)\s?\d/.test(l)) return 'regio';
	return null;
}

/** Anteil der Ankünfte (in %) mit mehr als `stufe` Minuten Verspätung. Die Daten kennen 8, 15 und 30 min;
 *  genommen wird die nächste Stufe ab dem Puffer (vorsichtig: eher zu wenig als zu viel Warnung). */
export function anteilUeber(bahnhof, art, min) {
	const b = INDEX.get(norm(bahnhof));
	const w = b?.[art];
	if (!w || w[0] < 100) return null; // zu wenige Ankünfte im Monat
	const [, , p8, p15, p30] = w;
	if (min <= 8) return {stufe: 8, anteil: p8};
	if (min <= 15) return {stufe: 15, anteil: p15};
	if (min <= 30) return {stufe: 30, anteil: p30};
	return null;
}

/** Riskante Umstiege einer Verbindung: ankommender Zug ist an diesem Bahnhof oft verspäteter als der Puffer. */
export function umstiegsRisiken(segs = [], {ab = 30} = {}) {
	const fahrt = segs.filter(s => s.mode !== 'walk' && s.mode !== 'flight');
	const out = [];
	for (let i = 1; i < fahrt.length; i++) {
		const an = fahrt[i - 1], weiter = fahrt[i];
		const art = zugart(an);
		if (!art || !an.arr || !weiter.dep) continue;
		// Der ankommende Zug ist erst kurz vorher an seinem Startbahnhof losgefahren: Die Bahnhofsstatistik (alle Züge, oft von weit her)
		// überschätzt dann die Verspätung. Kein Hinweis, die Fahrt bis hier ist zu kurz für viel Verspätung.
		if (an.startetHier && an.dep && (new Date(an.arr) - new Date(an.dep)) / 60e3 <= 40) continue;
		const min = Math.round((new Date(weiter.dep) - new Date(an.arr)) / 60e3);
		if (min < 0 || min > 45) continue;
		const p = anteilUeber(an.to, art, min);
		if (p && p.anteil >= ab) out.push({bahnhof: an.to, linie: an.line, min, stufe: p.stufe, anteil: Math.round(p.anteil)});
	}
	return out;
}
