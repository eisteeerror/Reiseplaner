import {fmtTime, fmtDate, fmtDur} from './util.js';

const KIND = {'bahn': 'Bahn direkt', 'bahn-split': 'Bahn + D-Ticket', 'dticket': 'Nur D-Ticket', 'flix': 'Flixbus', 'flixtrain': 'FlixTrain', 'flug': 'Flug', 'nacht': 'Nachtzug', 'grenze': 'D-Ticket bis zur Grenze'};
const MODE_ICON = {walk: '🚶', bus: '🚌', flight: '✈️', nationalExpress: '🚄', national: '🚆', regionalExpress: '🚆', regional: '🚆', suburban: '🚈', subway: '🚇', tram: '🚋'};

/** Fasst die Abschnitte nach Ticket zusammen: "Mit D-Ticket Essen → Köln", "ICE-Ticket Köln → Augsburg kaufen (29,99 €)". */
export function instructions(o) {
	const groups = [];
	for (const s of o.segments.filter(s => s.mode !== 'walk')) {
		const g = groups.at(-1);
		if (g && g.ticket === s.ticket) { g.to = s.to; g.arr = s.arr; g.lines.push(s.line); }
		else groups.push({ticket: s.ticket, from: s.from, to: s.to, dep: s.dep, arr: s.arr, lines: [s.line]});
	}
	return groups.map(g => {
		const when = `${fmtTime(g.dep)}–${fmtTime(g.arr)}, ${g.lines.join(' → ')}`;
		if (g.ticket === 'D-Ticket') return `Mit Deutschlandticket: ${g.from} → ${g.to} (${when})`;
		const what = g.ticket === 'Flix-Ticket' ? 'Flix-Ticket' : g.ticket === 'Flugticket' ? 'Flug' : 'DB-Ticket';
		const cost = o.price == null ? 'Preis prüfen' : `für ${o.price.toFixed(2).replace('.', ',')} €`;
		return `${what} kaufen: ${g.from} → ${g.to} ${cost} (${when})`;
	});
}

export function printResults(res, ranked, top = 10, verbose = false) {
	const {origin, destination} = res;
	const lim = [res.limits?.maxDurationMin && `max. ${fmtDur(res.limits.maxDurationMin)}`, res.limits?.maxPrice != null && `max. ${res.limits.maxPrice} €`].filter(Boolean).join(', ');
	console.log(`\n${origin.name} → ${destination.name}${lim ? '  ·  ' + lim : ''}  ·  ${ranked.length} passende Optionen  ·  ${res.dbRequests} DB-Anfragen\n`);
	if (!ranked.length) console.log('Keine Verbindung erfüllt alle Grenzen. Tipp: Preis- oder Zeitgrenze lockern, Radius vergrößern (--origin-radius) oder anderen Tag probieren.');
	ranked.slice(0, top).forEach((o, i) => {
		const star = o.pareto ? '★' : ' ';
		console.log(`${String(i + 1).padStart(2)}. ${star} ${(o.price == null ? '   ? ' : o.price.toFixed(2)).padStart(7)} €  ${fmtDur(o.durationMin).padStart(8)}  ${fmtDate(o.dep)} ${fmtTime(o.dep)} → ${fmtTime(o.arr)}  ${o.transfers}x um  [${KIND[o.kind]}]`);
		instructions(o).forEach((line, k) => console.log(`        ${k + 1}) ${line}`));
		if (verbose) for (const s of o.segments) {
			if (s.mode === 'walk') continue;
			console.log(`           ${MODE_ICON[s.mode] || '•'} ${fmtTime(s.dep)} ${s.from} → ${fmtTime(s.arr)} ${s.to}  (${s.line})`);
		}
		for (const l of o.links || []) console.log(`        🔗 ${l.label}: ${l.url}`);
		for (const n of o.notes.filter(n => !n.startsWith('Ticket nur') && !n.startsWith('Flix ab'))) console.log(`        ↳ ${n}`);
	});
	if (res.errors?.length) console.log('\nHinweise:\n' + [...new Set(res.errors)].map(e => '  - ' + e).join('\n'));
	console.log('\n★ = Pareto-optimal (keine andere Option ist gleichzeitig günstiger und schneller)\n');
}

/** Kompakte Darstellung für das KI-Modell. */
export function compact(ranked, top = 15) {
	return ranked.slice(0, top).map((o, i) => ({
		rank: i + 1, typ: KIND[o.kind], preis_eur: o.price, dauer: fmtDur(o.durationMin), umstiege: o.transfers,
		tag: fmtDate(o.dep), ab: fmtTime(o.dep), an: fmtTime(o.arr), pareto: o.pareto,
		anleitung: instructions(o),
		abschnitte: o.segments.filter(s => s.mode !== 'walk').map(s => `${fmtTime(s.dep)} ${s.from} → ${fmtTime(s.arr)} ${s.to} (${s.line}, ${s.ticket})`),
		hinweise: o.notes,
		links: (o.links || []).map(l => l.url),
	}));
}
