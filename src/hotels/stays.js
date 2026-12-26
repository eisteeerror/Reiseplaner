// Unterkünfte suchen und in ein einheitliches Format bringen (Hotel, Hostel, Ferienwohnung).
import {haversineKm} from '../util.js';
import {cachedHotelSearch, hotelSearch} from './serpapi.js';

export const KINDS = ['hotel', 'hostel', 'apartment'];
const HOSTEL_RE = /hostel|jugendherberge|backpacker|herberge|youth/i;
const SORT = {price: 3, rating: 8, reviews: 13, relevance: null};

export const nightsBetween = (checkIn, checkOut) => Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 864e5);

/**
 * Welche SerpApi-Abfragen braucht eine Suche? Hotels und Hostels kommen aus derselben Abfrage
 * (Hostels werden am Namen erkannt), nur Ferienwohnungen brauchen eine zweite. Nur Hostels -> Filter "Hostels" (Typ 14).
 */
export function staySearchParams({place, checkIn, checkOut, adults = 1, children = 0, kinds = KINDS, sort = 'price'}) {
	if (!place) throw new Error('Ort für die Unterkunft fehlt');
	if (!(nightsBetween(checkIn, checkOut) >= 1)) throw new Error('Abreise muss nach der Anreise liegen');
	const base = {q: place, check_in_date: checkIn, check_out_date: checkOut, adults, children: children || null,
		currency: 'EUR', gl: 'de', hl: 'de', sort_by: SORT[sort] ?? null};
	const out = [];
	const wantHotel = kinds.includes('hotel'), wantHostel = kinds.includes('hostel');
	if (wantHotel || wantHostel) out.push({...base, property_types: wantHostel && !wantHotel ? '14' : null, _kindHint: wantHostel && !wantHotel ? 'hostel' : null});
	if (kinds.includes('apartment')) out.push({...base, vacation_rentals: true, _kindHint: 'apartment'});
	return out;
}

const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const priceOf = (r) => r ? num(r.extracted_lowest) ?? num(r.extracted_before_taxes_fees) ?? num(r.extracted_display_price) : null;

/** Eine SerpApi-"property" -> unser Format. */
export function normalizeStay(p, {nights, kindHint = null, near = null, query = ''} = {}) {
	let kind = p.type === 'vacation rental' ? 'apartment' : kindHint === 'hostel' || HOSTEL_RE.test(`${p.name} ${p.description || ''}`) ? 'hostel' : 'hotel';
	if (kindHint === 'apartment') kind = 'apartment';
	const perNight = priceOf(p.rate_per_night);
	let total = priceOf(p.total_rate);
	if (total == null && perNight != null) total = perNight * nights;
	const lat = num(p.gps_coordinates?.latitude), lon = num(p.gps_coordinates?.longitude);
	const round = (x) => x == null ? null : Math.round(x * 100) / 100;
	return {
		id: p.property_token || `${p.name}|${lat}|${lon}`,
		kind, name: p.name, description: p.description || null,
		pricePerNight: round(perNight ?? (total != null ? total / nights : null)), priceTotal: round(total), nights, currency: 'EUR',
		rating: num(p.overall_rating), reviews: num(p.reviews) ?? 0, locationRating: num(p.location_rating),
		stars: num(p.extracted_hotel_class),
		lat, lon,
		distanceKm: near && lat != null ? Math.round(haversineKm(near, {lat, lon}) * 10) / 10 : null,
		nearby: (p.nearby_places || []).slice(0, 4).map(n => ({name: n.name, transport: (n.transportations || []).map(t => `${t.type} ${t.duration}`).join(', ')})),
		offers: (p.prices || []).map(o => ({source: o.source, pricePerNight: priceOf(o.rate_per_night)})).filter(o => o.source),
		freeCancellation: (p.amenities || []).some(a => /kostenlose stornierung|free cancellation/i.test(a)) || null,
		amenities: (p.amenities || []).slice(0, 8),
		image: p.images?.[0]?.thumbnail || null,
		checkInTime: p.check_in_time || null, checkOutTime: p.check_out_time || null,
		essentialInfo: p.essential_info || null,
		link: p.link || googleHotelsLink(query || p.name),
		googleLink: googleHotelsLink(`${p.name} ${query}`.trim()),
		sponsored: !!p.sponsored,
		source: 'Google Hotels',
	};
}

export const googleHotelsLink = (q) => `https://www.google.com/travel/search?q=${encodeURIComponent(q)}&hl=de&gl=de&curr=EUR`;

/** Filtern und sortieren (lokal, damit geänderte Filter keine neue SerpApi-Suche kosten). */
export function filterStays(stays, {kinds = KINDS, maxPricePerNight = null, maxTotal = null, minRating = null, maxDistanceKm = null, sort = 'price'} = {}) {
	const list = stays.filter(s => kinds.includes(s.kind)
		&& s.priceTotal != null
		&& (maxPricePerNight == null || s.pricePerNight <= maxPricePerNight)
		&& (maxTotal == null || s.priceTotal <= maxTotal)
		&& (minRating == null || (s.rating ?? 0) >= minRating)
		&& (maxDistanceKm == null || s.distanceKm == null || s.distanceKm <= maxDistanceKm));
	const cmp = {
		price: (a, b) => a.priceTotal - b.priceTotal || (b.rating ?? 0) - (a.rating ?? 0),
		rating: (a, b) => (b.rating ?? 0) - (a.rating ?? 0) || a.priceTotal - b.priceTotal,
		distance: (a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || a.priceTotal - b.priceTotal,
		relevance: () => 0, reviews: (a, b) => b.reviews - a.reviews,
	}[sort] || (() => 0);
	return list.sort(cmp);
}

/**
 * Unterkünfte für einen Ort und Zeitraum.
 * q: {place, checkIn, checkOut, adults, children, kinds, sort, near:{lat,lon}, maxPricePerNight, maxTotal, minRating, maxDistanceKm}
 * opts.cacheOnly: keine neue SerpApi-Suche, nur Zwischenspeicher (für Vorschauen).
 * Gibt {stays, searches, fromCache, errors} zurück; Fehler einzelner Abfragen landen in errors statt zu werfen.
 */
export async function searchStays(q, {cacheOnly = false} = {}) {
	const nights = nightsBetween(q.checkIn, q.checkOut);
	const all = new Map(), errors = [];
	let searches = 0, fromCache = 0;
	for (const params of staySearchParams(q)) {
		const {_kindHint, ...api} = params;
		for (const k of Object.keys(api)) if (api[k] == null) delete api[k];
		try {
			let data;
			if (cacheOnly) { data = cachedHotelSearch(api); if (!data) continue; fromCache++; }
			else { const r = await hotelSearch(api); data = r.data; r.fromCache ? fromCache++ : searches++; }
			for (const p of data.properties || []) {
				const s = normalizeStay(p, {nights, kindHint: _kindHint, near: q.near, query: q.place});
				if (s && data.stand) s.preisStand = data.stand;
				if (!all.has(s.id)) all.set(s.id, s);
			}
		} catch (e) { errors.push(`Unterkünfte (${_kindHint === 'apartment' ? 'Ferienwohnungen' : 'Hotels'}): ${e.message}`); }
	}
	return {stays: filterStays([...all.values()], {...q, sort: q.sort === 'relevance' ? 'relevance' : q.sort || 'price'}), searches, fromCache, errors, nights};
}
