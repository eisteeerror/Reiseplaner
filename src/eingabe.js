/** Offensichtlich falsche Eingaben gleich melden, statt lange zu suchen (30.2., Tage in der Vergangenheit, Start = Ziel). */
export function eingabeProblem(s, input = {}, heute = new Date()) {
	const echt = (d) => { const t = new Date(d + 'T12:00:00Z'); return /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(t) && t.toISOString().slice(0, 10) === d; };
	const days = Array.isArray(s.days) ? s.days : [];
	if (!days.length) return 'Bitte mindestens einen Reisetag angeben.';
	const falsch = days.find(d => !echt(String(d)));
	if (falsch) return `„${falsch}“ ist kein gültiges Datum.`;
	const h = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Berlin'}).format(heute);
	if (days.every(d => d < h)) return 'Der Reisetag liegt in der Vergangenheit.';
	if (days.some(d => d < h)) s.days = days.filter(d => d >= h);
	const n = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\b(hbf|hauptbahnhof)\b/g, '').replace(/\s+/g, ' ').trim();
	if (!input.trip?.length && s.origin && n(s.origin) === n(s.destination)) return 'Start und Ziel sind gleich. Bitte ein anderes Ziel wählen.';
	return null;
}
