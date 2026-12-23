// Fertige Links zum Buchen bzw. Preis-Nachschauen.
const berlinIso = (d) => {
	const s = new Date(d).toLocaleString('sv-SE', {timeZone: 'Europe/Berlin'}); // "2026-12-27 08:10:00"
	return s.replace(' ', 'T');
};
const lid = (st) => `A=1@O=${st.name}@L=${st.id}@`;

/** bahn.de-Suche mit Start, Ziel und Abfahrtszeit vorausgefüllt (Format der bahn.de-Webseite, kann sich ändern). */
export function bahnLink(from, to, departure, {bahncard} = {}) {
	const p = new URLSearchParams({
		sts: 'true', so: from.name, zo: to.name, kl: '2',
		r: bahncard ? `13:${{bc25: 17, bc50: 23, bc100: 24}[bahncard] || 16}:KLASSE_2:1` : '13:16:KLASSENLOS:1',
		soid: lid(from), zoid: lid(to), hd: berlinIso(new Date(new Date(departure).getTime() - 60000)), hza: 'D',
		ar: 'false', s: 'true', d: 'false', hz: '[]', fm: 'false', bp: 'false',
	});
	return `https://www.bahn.de/buchung/fahrplan/suche#${p.toString()}`;
}

export function flixLink(fromCityId, toCityId, day) {
	const [y, m, d] = day.split('-');
	return `https://shop.flixbus.de/search?departureCity=${fromCityId}&arrivalCity=${toCityId}&rideDate=${d}.${m}.${y}&adult=1`;
}

export function flightLink(fromIata, toIata, day) {
	return `https://www.google.com/travel/flights?q=${encodeURIComponent(`Flüge von ${fromIata} nach ${toIata} am ${day} einfache Strecke`)}&hl=de`;
}

/** Skyscanner-Suche mit denselben Flughäfen und Tagen (nur ein Link, keine Abfrage). */
export function skyscannerLink(fromIata, toIata, day, backDay = null) {
	const k = (d) => d.slice(2).replaceAll('-', '');
	return `https://www.skyscanner.de/transport/flights/${fromIata.toLowerCase()}/${toIata.toLowerCase()}/${k(day)}/${backDay ? k(backDay) + '/' : ''}?adultsv2=1&cabinclass=economy&rtn=${backDay ? 1 : 0}`;
}

export function flightLinkRueck(fromIata, toIata, day, backDay) {
	return `https://www.google.com/travel/flights?q=${encodeURIComponent(`Flüge von ${fromIata} nach ${toIata} am ${day} zurück am ${backDay}`)}&hl=de`;
}
