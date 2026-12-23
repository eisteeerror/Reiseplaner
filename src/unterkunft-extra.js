// Nachbearbeitung der Unterkünfte aus src/hotels/ (das Modul selbst bleibt unverändert):
// unsichtbare Steuerzeichen entfernen, Camping als eigene Art, Schlafsaal-Preise als „pro Bett“ kennzeichnen.

// Richtungs- und Breitenzeichen (U+200B–U+200F, U+202A–U+202E, U+2066–U+2069, U+FEFF, U+00AD), die SerpApi manchmal mitliefert
const UNSICHTBAR = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u00AD]/g;
const sauber = (t) => typeof t === 'string' ? t.replace(UNSICHTBAR, '').replace(/\s+/g, ' ').trim() : t;
const CAMPING = /\b(camping|campingplatz|campsite|camp ?ground|glamping|zeltplatz|wohnmobil|caravan|camping ?park)\b/i;
const SCHLAFSAAL = /\b(dorm(itory)?|schlafsaal|mehrbettzimmer|bett im|bed in (a )?(\d+[- ]?bed )?(mixed |female |male )?dorm|shared room|gemeinschaftszimmer)\b/i;
const googleHotelsLink = (q) => `https://www.google.com/travel/search?q=${encodeURIComponent(q)}&hl=de&gl=de&curr=EUR`;

export function staySauber(s, ort = '') {
	if (!s || typeof s !== 'object') return s;
	const name = sauber(s.name) || '';
	const text = [name, s.description, ...(s.amenities || []), ...[].concat(s.essentialInfo || [])].filter(x => typeof x === 'string').join(' ');
	let link = sauber(s.link);
	const googleLink = googleHotelsLink(`${name} ${ort}`.trim());
	if (!/^https:\/\/[^\s]+$/.test(link || '')) link = googleLink;
	return {...s, name, description: sauber(s.description), link, googleLink,
		kind: CAMPING.test(text) ? 'camping' : s.kind,
		proBett: SCHLAFSAAL.test(text) || undefined};
}
export const staysSauber = (liste, ort) => (liste || []).map(s => staySauber(s, ort));
