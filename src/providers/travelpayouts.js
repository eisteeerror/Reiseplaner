// Travelpayouts / Aviasales Data API: zwischengespeicherte Tiefstpreise (kostenlos, braucht TRAVELPAYOUTS_TOKEN in der .env).
// Nicht live, deshalb nur als Tipp „an diesen Tagen ist es meist billiger“ und nie als fester Preis.
// Doku: https://support.travelpayouts.com/hc/en-us/articles/203956163 (Endpoint aviasales/v3/prices_for_dates)
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {inRoot} from '../paths.js';
import {log, rateLimiter} from '../util.js';

const CACHE_DIR = inRoot('.cache', 'travelpayouts');
const TTL_MS = 12 * 3600e3;
const throttle = rateLimiter(400);

export const travelpayoutsEnabled = () => !!process.env.TRAVELPAYOUTS_TOKEN;

/** Günstigste zwischengespeicherte Einzelstrecken (oder mit returnAt: Hin und zurück) für einen Monat (YYYY-MM) oder Tag (YYYY-MM-DD). */
export async function cheapestDates(origin, destination, when, {limit = 10, returnAt = null} = {}) {
	if (!travelpayoutsEnabled()) return [];
	if (!origin || !destination || origin === destination) return [];
	const params = new URLSearchParams({origin, destination, departure_at: when, one_way: returnAt ? 'false' : 'true', direct: 'false', sorting: 'price', currency: 'eur', limit: String(limit), page: '1'});
	if (returnAt) params.set('return_at', returnAt);
	const file = `${CACHE_DIR}/${createHash('sha1').update(params.toString()).digest('hex')}.json`;
	try { const c = JSON.parse(readFileSync(file, 'utf8')); if (Date.now() - c.t < TTL_MS) return c.data; } catch {}
	log('TRAVELPAYOUTS', origin, destination, when);
	const res = await throttle(() => fetch(`https://api.travelpayouts.com/aviasales/v3/prices_for_dates?${params}`, {
		headers: {'X-Access-Token': process.env.TRAVELPAYOUTS_TOKEN, Accept: 'application/json'}, signal: AbortSignal.timeout(20000)}));
	if (res.status === 401) throw new Error('Travelpayouts-Token ungültig (TRAVELPAYOUTS_TOKEN in der .env prüfen)');
	// 400 heißt bei Aviasales meist „diese Strecke gibt es nicht“ (z. B. gleicher Start- und Zielflughafen): dann einfach keine Tipps
	if (res.status === 400) { log('TRAVELPAYOUTS 400', origin, destination); return []; }
	if (!res.ok) throw new Error(`Travelpayouts HTTP ${res.status}`);
	const json = await res.json();
	if (json.success === false) throw new Error(`Travelpayouts: ${json.error || 'Fehler'}`);
	const data = (json.data || []).filter(x => typeof x.price === 'number' && x.departure_at).map(x => ({
		price: x.price, from: x.origin_airport || x.origin, to: x.destination_airport || x.destination,
		day: String(x.departure_at).slice(0, 10), dep: x.departure_at, transfers: x.transfers ?? null, airline: x.airline || null,
		backDay: x.return_at ? String(x.return_at).slice(0, 10) : null,
		link: x.link ? `https://www.aviasales.com${x.link.startsWith('/') ? '' : '/'}${x.link}` : null,
	}));
	mkdirSync(CACHE_DIR, {recursive: true});
	writeFileSync(file, JSON.stringify({t: Date.now(), data}));
	return data;
}
