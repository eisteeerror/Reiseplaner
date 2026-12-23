// Bewertung: Pareto-Front (Preis vs. Dauer) + Sortierung nach Modus.

/**
 * mode: 'cheapest' (Zeit egal), 'fastest', 'balanced' (Preis + Zeitwert €/h)
 * valueOfTime: wie viel dir eine Stunde Reisezeit wert ist (nur für 'balanced').
 */
export function rank(options, {mode = 'balanced', valueOfTime = 12, maxDurationMin = null, maxPrice = null, maxTransfers = null} = {}) {
	// Harte Grenzen: z. B. "max. 8 h unterwegs und max. 50 €"
	// Unbekannte Preise (price === null) bleiben drin und werden mit "Preis prüfen" angezeigt
	// Höchstpreis: geschätzte Preise und Aufschläge (Zug im Ausland, Koffer) mit dem unteren Wert zählen;
	// ganz ohne Preis und Schätzung bleibt die Verbindung drin („Preis prüfen“)
	const mindestens = (o) => {
		const basis = o.price ?? o.priceEstimate?.lo;
		return basis == null ? null : basis + (o.priceExtra?.lo || 0) + (o.kofferExtra?.lo || 0) + (o.mitreisende?.proPersonLo ?? o.mitreisende?.proPerson ?? 0);
	};
	// Hin und zurück: Hin- und Rückreise zählen zusammen (sonst gewinnt ein Rückflug mit 15 h Wartezeit in Mailand)
	const dauer = (o) => o.durationMin + (o.rueck?.dep && o.rueck?.arr ? Math.round((new Date(o.rueck.arr) - new Date(o.rueck.dep)) / 60000) : 0);
	let list = options.filter(o => (maxDurationMin == null || o.durationMin <= maxDurationMin)
		&& (maxPrice == null || mindestens(o) == null || mindestens(o) <= maxPrice)
		&& (maxTransfers == null || o.transfers <= maxTransfers));
	const known = list.filter(o => o.price != null);
	// Unbekannter Preis: zum Sortieren zählt die Mitte der Schätzung (falls vorhanden)
	// Teilpreise (z. B. Zug im Ausland zum Flughafen) mit der Mitte der Schätzung einrechnen
	const extra = (o) => (o.priceExtra ? (o.priceExtra.lo + o.priceExtra.hi) / 2 : 0) + (o.kofferExtra?.lo != null ? (o.kofferExtra.lo + o.kofferExtra.hi) / 2 : 0) + (o.mitreisende?.proPerson || 0);
	const pr = (o) => (o.price ?? (o.priceEstimate ? (o.priceEstimate.lo + o.priceEstimate.hi) / 2 : Infinity)) + extra(o);
	for (const o of list) {
		o.score = pr(o) + valueOfTime * (dauer(o) / 60);
		o.pareto = !o.ausfall && o.price != null && !known.some(x => x !== o
			&& x.price <= o.price && dauer(x) <= dauer(o)
			&& (x.price < o.price || dauer(x) < dauer(o)));
	}
	const cmp = {
		cheapest: (a, b) => pr(a) - pr(b) || dauer(a) - dauer(b),
		fastest: (a, b) => dauer(a) - dauer(b) || pr(a) - pr(b),
		balanced: (a, b) => a.score - b.score || dauer(a) - dauer(b),
	}[mode];
	if (!cmp) throw new Error(`Unbekannter Modus ${mode}`);
	// Ausgefallene Verbindungen (Echtzeit) ans Ende, sie bleiben zur Information sichtbar
	return list.sort((a, b) => (!!a.ausfall - !!b.ausfall) || cmp(a, b));
}
