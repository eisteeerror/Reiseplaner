#!/usr/bin/env node
import {createHash} from 'node:crypto';
// Lokale Weboberfläche: `npm start` -> öffnet http://localhost:3456 im Browser.
// Läuft nur auf deinem Rechner (127.0.0.1), nichts wird ins Internet veröffentlicht.
import {zugangSpeichern, zugangStatus} from './zugang.js';
import {handySetzen, handyStatus, handyBeimStart} from './handy.js';
import {reisehinweis, laenderListe} from './reisehinweise.js';
import {airportByIata} from './airports.js';
import {jahresStart, jahresStatus, jahresStopp, jahresFortsetzen, jahresLoeschen, jahresBeimStart} from './jahressuche.js';
import {eingabeProblem} from './eingabe.js';
import {suchLauf} from './util.js';
import {fernreiseZwischen, distanzZwischen} from './planner.js';
import './env.js';
import http from 'node:http';
import {writeFileSync, existsSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {preiskalender, buskalender, wohin, plan} from './planner.js';
import {instructions} from './format.js';
import {SETTINGS, defaults, loadConfig, finalize, gueltig} from './settings.js';
import {rank} from './rank.js';
import {readAsset, inRoot, IS_SEA} from './paths.js';
import {FONTS} from './fonts.js';
import {findStationByName, nearbyHubs, bahnhoefeNahe} from './stations.js';
import {anzeigeName, findAirportCity, airportsNear} from './airports.js';
import {haversineKm} from './util.js';
import * as transitous from './providers/transitous.js';
import {addPrices, handPreisLoeschen, pricesSince} from './prices.js';
import {cacheAufraeumen, cacheGroesse} from './cache.js';
import {listeAlarme, neuerAlarm, loescheAlarm, pruefeAlarme} from './alarm.js';
import {pruefAngaben, pruefePreis} from './preispruefung.js';
import {vorschlaege, laender, staedteIn, ortInfo, stadtName} from './places.js';
import * as flights from './providers/flights.js';
import {staysSauber} from './unterkunft-extra.js';
import {applyHotelSettings, searchStays, combineTrip, hotelsEnabled, searchesLeft} from './hotels/index.js';

import {setProviders} from './planner.js';
import {demoProviders} from './demo.js';

if (process.argv.includes('--demo')) process.env.REISE_DEMO = '1';
if (process.env.REISE_DEMO) {
	// Demo-Modus: nachgestellte Bahndaten, damit man die Oberfläche ohne DB-Zugang ausprobieren kann
	setProviders(demoProviders());
	console.log('DEMO-MODUS: Bahnpreise sind ausgedacht!');
}

const PORT = Number(process.env.PORT || 3456);
const CONFIG = inRoot('reise.config.json');
let busy = false;

/**
 * Einstellungen für eine Anfrage. Das SerpApi-Monatslimit kommt immer aus reise.config.json (nicht aus dem,
 * was die Seite beim Laden mitgeschickt hat), damit eine geänderte Grenze sofort überall gilt.
 */
function konfig(input = {}) {
	const fest = finalize({...defaults(), ...loadConfig()});
	const s = finalize({...defaults(), ...loadConfig(), ...input});
	s.maxFlightSearchesPerMonth = fest.maxFlightSearchesPerMonth;
	// Die DB sperrt direkte Abfragen: Fahrpläne immer von Transitous, nur die Demo nutzt ausgedachte Daten im DB-Format
	if (!process.env.REISE_DEMO) s.scheduleSource = 'transitous';
	if (process.env.REISE_DEMO) { s.scheduleSource = 'db'; s.nightTrains = false; } // Demo: Fahrpläne aus den ausgedachten Daten, nicht von Transitous
	flights.setMonthlyLimit(s.maxFlightSearchesPerMonth);
	applyHotelSettings(s);
	return s;
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
	res.writeHead(status, {'Content-Type': type, 'Cache-Control': 'no-store'});
	res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

/** Städtefotos: nur was in web/bilder/bilder.json steht, wird ausgeliefert. */
const BILDER = new Set(JSON.parse(readAsset('bilder/bilder.json', 'web/bilder/bilder.json')).map(b => b.id));

/** Statische Dateien (Karte, Schriften, Fotos): der Browser fragt jedes Mal kurz nach (ETag = Inhalt), so wirkt ein Update sofort. */
function statisch(req, res, body, type) {
	const etag = '"' + createHash('sha1').update(body).digest('hex').slice(0, 16) + '"';
	if (req.headers['if-none-match'] === etag) { res.writeHead(304, {ETag: etag, 'Cache-Control': 'no-cache'}); return res.end(); }
	res.writeHead(200, {'Content-Type': type, ETag: etag, 'Cache-Control': 'no-cache'});
	return res.end(body);
}

async function readBody(req) {
	let data = '';
	for await (const c of req) { data += c; if (data.length > 1e6) throw Object.assign(new Error('Anfrage zu groß'), {status: 413}); }
	try { return JSON.parse(data || '{}'); } catch { throw Object.assign(new Error('Kein gültiges JSON'), {status: 400}); }
}

/** Wo du das gekaufte Ticket beginnst und beendest (für den Städtefilter in der Oberfläche). */
function orteVon(o) {
	const pa = o.parts || {};
	const bezahlt = o.segments.filter(s => s.ticket && s.ticket !== 'D-Ticket' && s.mode !== 'walk');
	if (o.kind === 'dticket' || !bezahlt.length) return null;
	if (pa.fromIata) return {ab: ortInfo({iata: pa.fromIata}), bis: ortInfo({iata: pa.toIata})};
	if (pa.fromEva) return {ab: ortInfo({eva: pa.fromEva}), bis: ortInfo({eva: pa.toEva})};
	return {ab: ortInfo({name: pa.buyFrom || bezahlt[0].from}), bis: ortInfo({name: pa.buyTo || bezahlt.at(-1).to})};
}

const addDays = (day, n) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

async function handlePlan(req, res, url) {
	const lauf = {abgebrochen: false};
	return suchLauf.run(lauf, () => handlePlanInnen(req, res, url, lauf));
}
async function handlePlanInnen(req, res, url, lauf) {
	res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive'});
	const event = (name, data) => res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
	if (busy) { event('fail', {message: 'Es läuft schon eine Suche. Bitte kurz warten.'}); return res.end(); }
	// Seite neu geladen oder geschlossen: die Suche abbrechen und die App gleich wieder freigeben
	busy = lauf;
	res.on('close', () => { if (!res.writableEnded) { lauf.abgebrochen = true; if (busy === lauf) busy = false; } });
	try {
		const def = defaults();
		// Leere Felder heißen "Standard bzw. gespeicherten Wert verwenden" – außer bei Grenzen, deren Standard leer ist
		// (dort heißt leer "keine Grenze"). Textfelder wie der Transitous-Kontakt kommen sonst aus reise.config.json.
		const textKeys = new Set(SETTINGS.filter(r => r[2] === 'string').map(r => r[0]));
		const input = Object.fromEntries(Object.entries(JSON.parse(url.searchParams.get('q') || '{}'))
			.filter(([k, v]) => !((v == null || v === '') && (def[k] != null || textKeys.has(k)))));
		const s = konfig(input);
		const problem = eingabeProblem(s, input);
		if (problem) { event('fail', {message: problem}); return res.end(); }
		s.onProgress = (msg, info) => { if (lauf.abgebrochen) throw new Error('Suche abgebrochen'); event('progress', {msg, ...(info || {})}); };
		const t0 = Date.now();
		const mitPreis = (r) => r.options.map(o => ({...o, steps: instructions(o), orte: orteVon(o)}));
		// Rundreise: Start → Stopp 1 (n Nächte) → Stopp 2 … → zurück. Je Abschnitt eine normale Suche, auf Wunsch Unterkünfte je Stopp.
		let stopps = Array.isArray(input.trip) ? input.trip.slice(0, 6).map(x => ({ort: String(x?.ort || '').trim().slice(0, 80), naechte: Math.max(1, Math.min(30, Number(x?.naechte) || 2))})).filter(x => x.ort) : [];
		// Hin und zurück mit Bahn oder Bus: wie eine Rundreise mit einem Stopp, beide Richtungen einzeln gesucht und frei kombinierbar
		let hinRueck = null;
		// Fernziel oder „Rückflug ab“ anderer Stadt: nur die Flugsuche für Hin und zurück (Bahn/Bus ergeben dort keinen Sinn)
		const nurFlugRT = s.roundTrip && (s.modes || []).includes('flight') && (s.rtReturnFrom || await fernreiseZwischen(s.origin, s.destination, s));
		if (nurFlugRT && s.modes.some(m => m !== 'flight')) s.modes = ['flight'];
		if (s.roundTrip && !stopps.length && !(s.modes || []).includes('flight') && await fernreiseZwischen(s.origin, s.destination, s)) {
			event('fail', {message: 'Dieses Ziel ist zu weit für Bahn und Fernbus. Für Hin und zurück bitte „Flug“ anwählen.'}); return res.end();
		}
		if (!stopps.length && s.roundTrip && !nurFlugRT && (s.modes || []).some(m => m !== 'flight')) {
			// Fester Rückfahrtag: die Nächte ergeben sich aus Hin- und Rücktag
			const festN = s.rtRueckVon && s.rtRueckVon === s.rtRueckBis && s.rtFrom ? Math.round((new Date(s.rtRueckVon + 'T12:00:00Z') - new Date(s.rtFrom + 'T12:00:00Z')) / 864e5) : null;
			const n = Math.max(0, Math.min(30, Math.round(Number(festN ?? s.rtNightsMin ?? 2)) || 0));
			hinRueck = {naechte: n, vorher: s.days, flug: s.modes.includes('flight'), rt: {...s}};
			s.modes = s.modes.filter(m => m !== 'flight');
			stopps = [{ort: s.destination, naechte: n}];
			if (s.rtFrom && /^\d{4}-\d{2}-\d{2}$/.test(s.rtFrom)) s.days = [s.rtFrom];
			s.roundTrip = false; s.stays = false;
		}
		if (stopps.length) {
			const heim = String(input.tripHeim || '').trim().slice(0, 80) || s.origin;
			const orte = [s.origin, ...stopps.map(x => x.ort), heim];
			let tag = [...s.days].sort()[0];
			const abschnitte = [], unterkuenfte = [], fehler = [];
			const total = orte.length - 1 + (s.stays ? stopps.length : 0);
			let schritt = 0;
			// Unterkünfte haben Vorrang: so viele SerpApi-Suchen bleiben für sie reserviert (Ferienwohnungen kosten eine zweite Suche)
			const proStopp = (s.stayKinds || []).includes('apartment') && (s.stayKinds || []).some(k => k !== 'apartment') ? 2 : 1;
			let reserve = s.stays && hotelsEnabled() ? stopps.length * proStopp : 0;
			// Hin und zurück mit Flug: die Flugsuche gleich mitlaufen lassen statt erst nach Hin- und Rückfahrt.
			// Kiwi und Google warten so nicht auf die Fahrplanabfragen. Transitous bleibt trotzdem bei höchstens einer Anfrage pro Sekunde (gemeinsamer Takt).
			let flugSuche = null;
			if (hinRueck?.flug) {
				const flugKm = await distanzZwischen(s.origin, s.destination, s);
				if (flugKm != null && flugKm < (s.minFlugKm ?? 250)) { fehler.push(`Flüge nicht gesucht: ${Math.round(flugKm)} km sind zum Fliegen zu kurz.`); hinRueck.flug = false; }
				else {
					flugSuche = plan({...hinRueck.rt, days: hinRueck.vorher, modes: ['flight'], roundTrip: true, stays: false, onProgress: null})
						.then(rf => ({rf}), e => ({e}));
				}
			}
			for (let i = 0; i < orte.length - 1; i++) {
				if (lauf.abgebrochen) return;
				event('progress', {msg: `Abschnitt ${i + 1}: ${orte[i]} → ${orte[i + 1]}`, phase: 'abschnitt', index: schritt++, total, label: `${orte[i]} → ${orte[i + 1]}`});
				let r = null;
				// Hin und zurück am selben Tag: Rückfahrt erst nach der Ankunft der besten Hinfahrt plus eine Stunde
				let frueh = {};
				if (hinRueck && i === 1 && hinRueck.naechte === 0 && abschnitte[0]?.options.length) {
					const t = new Date(Math.min(...abschnitte[0].options.map(o => new Date(o.arr).getTime())) + 3600e3);
					const hm = new Intl.DateTimeFormat('de-DE', {timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit'}).format(t);
					if (new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Berlin'}).format(t) === tag) frueh = {earliest: hm};
				}
				// Rückfahrt: eigene früheste Uhrzeit, „Ankunft bis“ meint nur die Hinfahrt
				if (hinRueck && i === 1) frueh = {earliest: [frueh.earliest, s.rueckAb].filter(Boolean).sort().at(-1) || s.earliest, latestArrival: null};
				// Letzter Abschnitt führt nach Hause: dort gelten die gewählten Abfahrtsländer für die Ankunft
				const heimweg = i === orte.length - 2 && orte.length > 2;
				try { r = await plan({...s, ...frueh, laenderAmZiel: heimweg, origin: orte[i], destination: orte[i + 1], days: [tag], stays: false, roundTrip: false, serpReserve: reserve}); }
				catch (e) { fehler.push(`${orte[i]} → ${orte[i + 1]}: ${e.message}`); }
				// Gepäck „alle“: in der Rundreise nur die Variante ohne Gepäck zeigen, sonst steht derselbe Flug dreimal da
				const beste = r ? rank(r.options.filter(o => !o.gepaeck || o.gepaeck === 'klein'), s) : [];
				abschnitte.push({von: r?.origin?.name || orte[i], nach: r?.destination?.name || orte[i + 1], tag, options: r ? mitPreis({options: beste}) : []}); // alles schicken: die Seite sortiert, begrenzt und kürzt selbst
				if (r) fehler.push(...r.errors.map(e => `${orte[i]} → ${orte[i + 1]}: ${e}`));
				if (!s.stays && i < orte.length - 2) event('teil', {origin: {name: orte[0]}, destination: {name: orte.at(-1)}, errors: [...new Set(fehler)], options: [], offen: ['abschnitte', ...(flugSuche ? ['flug'] : [])],
					seconds: Math.round((Date.now() - t0) / 1000), rundreise: {abschnitte: [...abschnitte, ...orte.slice(i + 1, -1).map((o, k) => ({von: o, nach: orte[i + 2 + k], tag: null, options: []}))], unterkuenfte, personen: s.adults || 1, hinRueck: hinRueck ? {naechte: hinRueck.naechte, fluege: null} : null}});
				if (i < stopps.length) {
					const ab = addDays(tag, stopps[i].naechte);
					if (s.stays) {
						const stadt = stadtName(r?.destination?.name || stopps[i].ort);
						event('progress', {msg: `Unterkünfte in ${stadt}`, phase: 'abschnitt', index: schritt++, total, label: `Unterkunft ${stadt}`});
						const eintrag = {ort: stadt, checkIn: tag, checkOut: ab, naechte: stopps[i].naechte, stays: []};
						try {
							if (lauf.abgebrochen) throw new Error('Suche abgebrochen');
							const st = await searchStays({place: stadt, checkIn: tag, checkOut: ab, adults: s.adults || 1, kinds: s.stayKinds, near: r?.destination,
								minRating: s.minRating, maxPricePerNight: s.maxPricePerNight, maxDistanceKm: s.maxStayDistanceKm, sort: s.staySort});
							eintrag.stays = staysSauber(st.stays, stadt).slice(0, 3);
							if (!eintrag.stays.length && (st.errors || []).some(e => /Monatslimit/.test(e))) eintrag.limit = true;
							fehler.push(...(st.errors || []).map(e => `Unterkunft ${stadt}: ${e}`));
						} catch (e) {
							if (/Monatslimit/.test(e.message)) eintrag.limit = true;
							fehler.push(`Unterkunft ${stadt}: ${e.message}`);
						}
						if (!hotelsEnabled()) eintrag.ohneSchluessel = true;
						unterkuenfte.push(eintrag);
						reserve = Math.max(0, reserve - proStopp);
					}
					tag = ab;
				}
			}
			let fluege = null;
			if (flugSuche) {
				// Zusätzlich die normale Hin-und-zurück-Flugsuche (ein Ticket bzw. zwei Einzelflüge über den ganzen Zeitraum)
				event('progress', {msg: 'Hin- und Rückflüge', phase: 'abschnitt', index: schritt++, total: total + 1, label: 'Flüge hin und zurück'});
				const {rf, e} = await flugSuche;
				if (lauf.abgebrochen) return;
				if (rf) {
					fluege = mitPreis({options: rank(rf.options.filter(o => !o.gepaeck || o.gepaeck === 'klein'), s).slice(0, 5)});
					fehler.push(...rf.errors.map(e => `Flüge hin und zurück: ${e}`));
				} else fehler.push(`Flüge hin und zurück: ${e.message}`);
			}
			if (hinRueck) {
				const hinweise = [`Hin- und Rückfahrt sind einzeln gesucht (${hinRueck.naechte ? `${hinRueck.naechte} ${hinRueck.naechte === 1 ? 'Nacht' : 'Nächte'} vor Ort` : 'am selben Tag zurück'}). Du kannst sie frei kombinieren, z. B. hin mit Flixbus und zurück mit D-Ticket.`];
				if (hinRueck.naechte === 0) hinweise.push('Am selben Tag zurück: Rückfahrten erst ab einer Stunde nach der frühesten Ankunft der Hinfahrten. Prüfe, dass deine gewählte Hinfahrt vorher ankommt.');
				if (Number(s.rtNightsMax) > hinRueck.naechte) hinweise.push(`Gesucht wird mit ${hinRueck.naechte} Nächten (der kleinste Wert bei „Vor Ort“).`);
				fehler.unshift(...hinweise);
			}
			if (s.stays && !hotelsEnabled()) fehler.unshift('Unterkünfte brauchen einen SerpApi-Schlüssel (SERPAPI_KEY in der Datei .env neben dem Programm).');
			event('result', {origin: {name: orte[0]}, destination: {name: orte.at(-1)}, errors: [...new Set(fehler)], options: [],
				seconds: Math.round((Date.now() - t0) / 1000), rundreise: {abschnitte, unterkuenfte, personen: s.adults || 1, hinRueck: hinRueck ? {naechte: hinRueck.naechte, fluege} : null}});
			return;
		}
		if (!s.stays) {
			// Teilergebnis nach jedem fertigen Teil (Bahn, Bus, Flug): immer der ganze bisherige Stand, das „result“ am Ende bleibt gleich
			s.onTeil = (r, offen) => { if (!lauf.abgebrochen) event('teil', {origin: r.origin, destination: r.destination, errors: [...new Set(r.errors)], options: mitPreis(r), offen, seconds: Math.round((Date.now() - t0) / 1000)}); };
			const result = await plan(s);
			event('result', {origin: result.origin, destination: result.destination, zielLand: result.zielLand, errors: [...new Set(result.errors)],
				dbRequests: result.dbRequests, seconds: Math.round((Date.now() - t0) / 1000), options: mitPreis(result)});
			return;
		}
		// Reise mit Unterkunft: Hinfahrt am ersten Reisetag, Rückfahrt am Abreisetag, dazwischen die Nächte
		const checkIn = [...s.days].sort()[0];
		const checkOut = s.returnDay || addDays(checkIn, Math.max(1, s.nights || 2));
		if (checkOut <= checkIn) throw new Error('Der Rückreisetag muss nach dem Anreisetag liegen.');
		const budget = s.maxPrice;
		const kinds = s.stayKinds || [];
		const basis = {...s, days: [checkIn], maxPrice: null, serpReserve: hotelsEnabled() ? (kinds.includes('apartment') && kinds.some(k => k !== 'apartment') ? 2 : 1) : 0};
		const abschnitt = (index, label) => event('progress', {msg: label, phase: 'abschnitt', index, total: 3, label});
		abschnitt(0, 'Hinfahrt');
		const there = await plan({...basis, onTeil: (r, offen) => { if (!lauf.abgebrochen) event('teil', {origin: r.origin, destination: r.destination, errors: [...new Set(r.errors)], options: mitPreis(r), offen: [...offen, 'rueckfahrt', 'unterkuenfte'], seconds: Math.round((Date.now() - t0) / 1000)}); }});
		// Zwischenstand: die Hinfahrten schon zeigen, während Rückfahrt und Unterkünfte noch laufen
		if (!lauf.abgebrochen) event('teil', {origin: there.origin, destination: there.destination, errors: [...new Set(there.errors)], options: mitPreis(there), offen: ['rueckfahrt', 'unterkuenfte'], seconds: Math.round((Date.now() - t0) / 1000)});
		abschnitt(1, 'Rückfahrt');
		const home = await plan({...basis, origin: s.destination, destination: s.origin, days: [checkOut], earliest: s.rueckAb || s.earliest, latestArrival: null});
		abschnitt(2, 'Unterkünfte');
		event('progress', {msg: `Unterkünfte in ${there.destination.name}`, phase: 'unterkunft', done: 0, total: 1});
		const st = await searchStays({place: s.destination, checkIn, checkOut, adults: s.adults || 1, kinds: s.stayKinds,
			near: there.destination, minRating: s.minRating, maxPricePerNight: s.maxPricePerNight, maxDistanceKm: s.maxStayDistanceKm, sort: s.staySort});
		st.stays = staysSauber(st.stays, there.destination?.name || s.destination);
		const ohneDoppel = (l) => l.filter(o => !o.gepaeck || o.gepaeck === 'klein');
		const packages = combineTrip({outbound: ohneDoppel(there.options), back: ohneDoppel(home.options), stays: st.stays, arrival: there.destination,
			departure: home.origin, checkIn, checkOut, adults: s.adults || 1},
		{mode: s.mode, valueOfTime: s.valueOfTime, maxTotal: budget, top: 60,
			local: {deutschlandticket: s.deutschlandticket, localFare: s.localFare, walkKm: s.walkKm}});
		// Budget zu klein? Dann das günstigste Paket ohne Budget nennen
		let billigstes = null;
		if (!packages.length && budget != null && st.stays.length) {
			const ohne = combineTrip({outbound: ohneDoppel(there.options), back: ohneDoppel(home.options), stays: st.stays, arrival: there.destination,
				departure: home.origin, checkIn, checkOut, adults: s.adults || 1},
			{mode: s.mode, valueOfTime: s.valueOfTime, maxTotal: null, top: 60, local: {deutschlandticket: s.deutschlandticket, localFare: s.localFare, walkKm: s.walkKm}});
			const preise = ohne.map(x => x.total).filter(x => x != null);
			if (preise.length) billigstes = Math.min(...preise);
		}
		const errors = [...new Set([...there.errors, ...home.errors.map(e => `Rückfahrt – ${e}`), ...(st.errors || []).map(e => `Unterkunft: ${e}`)])];
		if (!hotelsEnabled() && !st.stays.length) errors.unshift('Unterkünfte brauchen einen SerpApi-Schlüssel (SERPAPI_KEY in der Datei .env neben dem Programm).');
		event('result', {origin: there.origin, destination: there.destination, zielLand: there.zielLand, errors, dbRequests: there.dbRequests + home.dbRequests,
			seconds: Math.round((Date.now() - t0) / 1000), options: mitPreis(there),
			trip: {checkIn, checkOut, nights: st.nights, adults: s.adults || 1, budget, backOptions: mitPreis(home), packages,
				staysFound: st.stays.length, billigstes, searches: st.searches, fromCache: st.fromCache, searchesLeft: searchesLeft()}});
	} catch (e) {
		event('fail', {message: e.message});
	} finally {
		if (busy === lauf) busy = false;
		res.end();
	}
}

async function anfrage(req, res) {
	// Sicherheits-Kopfzeilen: keine fremden Skripte, nicht in fremde Seiten einbettbar, keine Typ-Raterei
	res.setHeader('X-Content-Type-Options', 'nosniff');
	res.setHeader('X-Frame-Options', 'DENY');
	res.setHeader('Referrer-Policy', 'no-referrer');
	res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
	let url;
	try { url = new URL(req.url, 'http://localhost'); } catch { return send(res, 400, {error: 'ungültige Adresse'}); }
	// Schutz: nur Aufrufe an localhost (gegen DNS-Rebinding), Schreibzugriffe nur mit JSON von dieser Seite
	// oder vom Browser-Helfer. Fremde Webseiten können so keine Einstellungen oder Preise unterschieben.
	if (!req.handy && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '')) return send(res, 403, {error: 'nur localhost'});
	// Vom Handy (Heimnetz, mit Zugangscode geprüft in handy.js): Schlüssel, Kontaktangabe und PC-Funktionen bleiben gesperrt
	if (req.handy) {
		if (/^\/api\/(zugang|handy|cache\/leeren)/.test(url.pathname)) return send(res, 403, {error: 'Das geht nur am PC.'});
		// Die Kontaktangabe kommt immer aus der Datei am PC, nie vom Handy
		if (url.searchParams.has('q')) { try { const q = JSON.parse(url.searchParams.get('q')); delete q.contact; url.searchParams.set('q', JSON.stringify(q)); } catch {} }
	}
	// Fremde Webseiten dürfen keine Suchen auslösen (kosten SerpApi-Kontingent und blockieren die App)
	if (url.pathname.startsWith('/api/') && req.method === 'GET') {
		const site = req.headers['sec-fetch-site'];
		const origin = req.headers.origin;
		if ((site && !['same-origin', 'none'].includes(site)) || (origin && origin !== `http://${req.headers.host}`)) return send(res, 403, {error: 'nicht erlaubt'});
	}
	if (req.method === 'POST') {
		const origin = req.headers.origin;
		const fromSelf = origin === `http://${req.headers.host}`;
		const fromHelper = req.headers['x-reiseplaner'] === 'preis-helfer' && (!origin || /^chrome-extension:|^moz-extension:/.test(origin));
		if (!/^application\/json/.test(req.headers['content-type'] || '') || !(fromSelf || fromHelper)) return send(res, 403, {error: 'nicht erlaubt'});
	}
	try {
		if (req.method === 'GET' && url.pathname === '/api/places') {
			const land = url.searchParams.get('land');
			if (land) return send(res, 200, {staedte: staedteIn(land.slice(0, 2).toUpperCase())});
			const q = url.searchParams.get('q');
			if (q) return send(res, 200, {vorschlaege: vorschlaege(q.slice(0, 60))});
			return send(res, 200, {laender: laender()});
		}
		if (req.method === 'GET' && url.pathname === '/apple-touch-icon.png') return statisch(req, res, readAsset('apple-touch-icon.png', 'web/apple-touch-icon.png', true), 'image/png');
		if (req.method === 'GET' && /^\/karte-(europa|welt)\.json$/.test(url.pathname)) {
			const datei = url.pathname.slice(1);
			return statisch(req, res, readAsset(datei, 'web/' + datei), 'application/json; charset=utf-8');
		}
		if (req.method === 'GET' && url.pathname === '/api/umkreis') {
			// Für die Karte in den Einstellungen: Start/Ziel, Flughäfen und Umsteigebahnhöfe mit Luftlinie
			const ort = async (text) => {
				if (!text) return null;
				const st = findStationByName(text);
				if (st) return {name: st.name, lat: st.lat, lon: st.lon};
				const fa = findAirportCity(text);
				if (fa) return {name: fa.name, lat: fa.lat, lon: fa.lon, fern: haversineKm({lat: 51.16, lon: 10.45}, fa) > 1200};
				try { const g = await transitous.geocode(text); return {name: g.name, lat: g.lat, lon: g.lon}; } catch { return null; }
			};
			const [start, ziel] = await Promise.all([ort(url.searchParams.get('start')?.slice(0, 80)), ort(url.searchParams.get('ziel')?.slice(0, 80))]);
			const fl = (p, r, max) => p ? airportsNear(p, r, {max}).map(a => ({iata: a.iata, name: a.name, stadt: anzeigeName(a), land: a.country, lat: a.lat, lon: a.lon, km: a.km, gross: a.gross})) : [];
			const bf = (p, r) => p ? nearbyHubs(p, {radiusKm: r, max: 12}).map(h => ({name: h.name, lat: h.lat, lon: h.lon, km: Math.round(haversineKm(p, h))})) : [];
			return send(res, 200, {start, ziel, flughaefenStart: fl(start, 500, 40), flughaefenZiel: ziel && !ziel.fern ? fl(ziel, 300, 20) : [],
				bahnhoefeStart: bf(start, 200), bahnhoefeZiel: ziel && !ziel.fern ? bf(ziel, 200) : []});
		}
		if (req.method === 'GET' && url.pathname === '/api/prices') {
			const items = pricesSince(url.searchParams.get('since'));
			return send(res, 200, {now: new Date().toISOString(), items});
		}
		if (req.method === 'POST' && url.pathname === '/api/prices') {
			if (req.headers['x-reiseplaner'] !== 'preis-helfer') return send(res, 403, {error: 'nicht erlaubt'});
			const body = await readBody(req);
			// Von Hand eingetragene Preise nur von der eigenen Seite (der Helfer kann sie nicht überschreiben)
			const vonSeite = req.headers.origin === `http://${req.headers.host}`;
			const added = addPrices(body.items, new Date().toISOString(), {hand: vonSeite});
			if (added) console.log(`${added} Preise von bahn.de übernommen`);
			return send(res, 200, {ok: true, added});
		}
		// Eine Fahrt vor dem Buchen noch einmal beim Anbieter nachfragen (nur von der eigenen Seite)
		if (req.method === 'POST' && url.pathname === '/api/preis-pruefen') {
			if (req.headers.origin !== `http://${req.headers.host}`) return send(res, 403, {error: 'nicht erlaubt'});
			const x = pruefAngaben(await readBody(req));
			if (!x) return send(res, 400, {error: 'Angaben zur Fahrt fehlen'});
			try { return send(res, 200, await pruefePreis(x)); } catch (e) { return send(res, 502, {error: e.message}); }
		}
		if (req.method === 'POST' && url.pathname === '/api/prices/loeschen') {
			if (req.headers.origin !== `http://${req.headers.host}`) return send(res, 403, {error: 'nicht erlaubt'});
			const b = await readBody(req);
			return send(res, 200, {ok: true, geloescht: handPreisLoeschen(String(b.fromEva || ''), String(b.toEva || ''), String(b.dep || ''))});
		}
		if (req.method === 'GET' && url.pathname === '/') return send(res, 200, readAsset('index.html', 'web/index.html'), 'text/html; charset=utf-8');
		const schrift = req.method === 'GET' && url.pathname.match(/^\/fonts\/([a-z0-9-]+\.woff2)$/);
		if (schrift && FONTS.includes(schrift[1])) {
			return statisch(req, res, readAsset('fonts/' + schrift[1], 'web/fonts/' + schrift[1], true), 'font/woff2');
		}
		if (req.method === 'GET' && url.pathname === '/bilder.json') {
			return statisch(req, res, readAsset('bilder/bilder.json', 'web/bilder/bilder.json'), 'application/json; charset=utf-8');
		}
		const bild = req.method === 'GET' && url.pathname.match(/^\/bilder\/([a-z]+)-(gross|klein)\.webp$/);
		if (bild && BILDER.has(bild[1])) {
			const datei = `bilder/${bild[1]}-${bild[2]}.webp`;
			return statisch(req, res, readAsset(datei, 'web/' + datei, true), 'image/webp');
		}
		if (req.method === 'GET' && url.pathname === '/api/settings') {
			return send(res, 200, {
				settings: SETTINGS.map(([key, flag, type, def, desc, group]) => ({key, flag, type, def, desc, group})),
				values: req.handy ? {...defaults(), ...loadConfig(), contact: null} : {...defaults(), ...loadConfig()},
				flights: true, serpapi: !!process.env.SERPAPI_KEY, zugang: zugangStatus(), hotels: hotelsEnabled(), serpLeft: (konfig(), searchesLeft()),
				demo: !!process.env.REISE_DEMO,
				// Einrichtung beim ersten Start: noch keine Kontaktangabe und noch nie gespeichert (wer „Später“ wählt, speichert einmal)
				ersterStart: !req.handy && !process.env.REISE_DEMO && !loadConfig().contact && !existsSync(CONFIG),
				handy: !!req.handy, kontaktAmPc: !!loadConfig().contact,
			});
		}
		if (req.method === 'GET' && url.pathname === '/api/plan') return handlePlan(req, res, url);
		if (req.method === 'POST' && url.pathname === '/api/cache/leeren') {
			return send(res, 200, cacheAufraeumen({alles: true}));
		}
		if (req.method === 'GET' && url.pathname === '/api/cache') return send(res, 200, {mb: cacheGroesse()});
		if (req.method === 'GET' && url.pathname === '/api/alarme') return send(res, 200, {alarme: listeAlarme()});
		if (req.method === 'POST' && url.pathname === '/api/alarme') {
			try { const a = neuerAlarm(await readBody(req)); pruefeAlarme(konfig()).catch(() => {}); return send(res, 200, a); }
			catch (e) { return send(res, 400, {error: e.message}); }
		}
		if (req.method === 'POST' && url.pathname === '/api/alarme/loeschen') { loescheAlarm(String((await readBody(req)).id || '')); return send(res, 200, {ok: true}); }
		if (req.method === 'POST' && url.pathname === '/api/alarme/pruefen') return send(res, 200, {alarme: await pruefeAlarme(konfig())});
		if (req.method === 'GET' && url.pathname === '/api/wohin') {
			const def = defaults();
			const input = Object.fromEntries(Object.entries(JSON.parse(url.searchParams.get('q') || '{}')).filter(([k, v]) => !((v == null || v === '') && def[k] != null)));
			const art = ['dticket', 'bus'].includes(url.searchParams.get('art')) ? url.searchParams.get('art') : 'flug';
			const extra = {art, region: url.searchParams.get('region') || 'anywhere', budget: Number(url.searchParams.get('budget')) || null, von: url.searchParams.get('von') || null, bis: url.searchParams.get('bis') || null,
				maxMin: Number(url.searchParams.get('maxMin')) || 300, wohinAb: url.searchParams.get('ab') || '08:00'};
			try {
				const r = await wohin({...konfig(input), ...extra});
				// Flugziele: Stufe der Reise- und Sicherheitshinweise des Auswärtigen Amts dazu (z. B. Reisewarnung für Syrien)
				if (art === 'flug' && r.ziele?.length) {
					const aa = await laenderListe();
					for (const z of r.ziele) { const c = airportByIata(z.iata)?.country; if (c) { z.landCode = c; const s = aa.get(c)?.stufe; if (s) z.reisewarnung = s; } }
					if (aa.size) r.reisehinweisQuelle = 'Auswärtiges Amt';
				}
				return send(res, 200, r);
			}
			catch (e) { return send(res, 400, {error: e.message}); }
		}
		if (req.method === 'GET' && url.pathname === '/api/kalender') {
			const def = defaults();
			const input = Object.fromEntries(Object.entries(JSON.parse(url.searchParams.get('q') || '{}')).filter(([k, v]) => !((v == null || v === '') && def[k] != null)));
			try { return send(res, 200, await (url.searchParams.get('art') === 'bus' ? buskalender : preiskalender)(konfig({...input, monat: url.searchParams.get('monat')}))); }
			catch (e) { return send(res, 400, {error: e.message}); }
		}
		if (req.method === 'POST' && url.pathname === '/api/abbrechen') {
			await readBody(req);
			const war = !!busy;
			if (busy) { busy.abgebrochen = true; busy = false; }
			return send(res, 200, {ok: true, abgebrochen: war});
		}
		if (req.method === 'GET' && url.pathname === '/api/zugang') return send(res, 200, zugangStatus());
		if (req.method === 'POST' && url.pathname === '/api/zugang') {
			// Schlüssel nur von der eigenen Seite, auch der Browser-Helfer darf hier nichts schreiben
			if (req.headers.origin !== `http://${req.headers.host}`) return send(res, 403, {error: 'nicht erlaubt'});
			const body = await readBody(req);
			zugangSpeichern(String(body.art || ''), body.wert == null ? null : body.wert);
			return send(res, 200, {ok: true, ...zugangStatus()});
		}
		// Standort: nur auf Klick, Position kommt im Text der Anfrage (nicht in der Adresse), wird weder gespeichert noch protokolliert
		if (req.method === 'POST' && url.pathname === '/api/standort') {
			const body = await readBody(req);
			return send(res, 200, {stationen: bahnhoefeNahe(Number(body.lat), Number(body.lon))});
		}
		if (req.method === 'POST' && url.pathname === '/api/config') {
			const body = await readBody(req);
			// Nur bekannte und gültige Werte speichern (z. B. keine -3 Personen oder Reisetage wie "quatsch")
			const known = Object.fromEntries(Object.entries(body).filter(([k, v]) => {
				const def = SETTINGS.find(s => s[0] === k);
				if (!def) return false;
				try { return gueltig(k, v == null || v === '' ? null : ({number: Number, string: String, boolean: Boolean, list: (x) => Array.isArray(x) ? x : String(x).split(',')})[def[2]](v)); } catch { return false; }
			}));
			if (req.handy) { const alt = loadConfig().contact; if (alt) known.contact = alt; else delete known.contact; }
			writeFileSync(CONFIG, JSON.stringify(known, null, 2));
			try { konfig(); } catch {}
			return send(res, 200, {ok: true, file: 'reise.config.json', serpLeft: searchesLeft()});
		}
		// Langer Zeitraum: Hin- und Rückflüge Woche für Woche im Hintergrund (Kiwi, ohne Google)
		if (req.method === 'GET' && url.pathname === '/api/reisehinweis') return send(res, 200, await reisehinweis(url.searchParams.get('land')) || {});
		if (req.method === 'GET' && url.pathname === '/api/google-stand') { konfig(); return send(res, 200, await flights.serpStand()); }
		if (req.method === 'GET' && url.pathname === '/api/jahressuche') return send(res, 200, jahresStatus());
		if (req.method === 'POST' && url.pathname === '/api/jahressuche') {
			const b = await readBody(req);
			const def = defaults();
			const input = Object.fromEntries(Object.entries(b.q || {}).filter(([k, v]) => k !== 'contact' && !((v == null || v === '') && def[k] != null)));
			try { return send(res, 200, await jahresStart({...konfig(input), von: b.von, bis: b.bis, nMin: b.nMin, nMax: b.nMax})); }
			catch (e) { return send(res, 400, {error: e.message}); }
		}
		if (req.method === 'POST' && url.pathname === '/api/jahressuche/stopp') { await readBody(req); return send(res, 200, jahresStopp()); }
		if (req.method === 'POST' && url.pathname === '/api/jahressuche/weiter') { await readBody(req); return send(res, 200, jahresFortsetzen()); }
		if (req.method === 'POST' && url.pathname === '/api/jahressuche/loeschen') { await readBody(req); return send(res, 200, jahresLoeschen()); }
		if (req.method === 'GET' && url.pathname === '/api/handy') return send(res, 200, handyStatus());
		if (req.method === 'POST' && url.pathname === '/api/handy') {
			if (req.headers.origin !== `http://${req.headers.host}`) return send(res, 403, {error: 'nicht erlaubt'});
			const b = await readBody(req);
			return send(res, 200, await handySetzen(!!b.an, anfrage, PORT, {neu: !!b.neu}));
		}
		send(res, 404, {error: 'nicht gefunden'});
	} catch (e) {
		if (!res.headersSent) send(res, e.status || 500, {error: e.message});
		else res.end();
	}
}
const server = http.createServer(anfrage);

const link = `http://localhost:${PORT}`;
function openBrowser() {
	if (process.env.REISE_NO_BROWSER) return;
	const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', link]]
		: process.platform === 'darwin' ? ['open', [link]] : ['xdg-open', [link]];
	spawn(cmd, args, {stdio: 'ignore', detached: true}).on('error', () => {}).unref();
}

server.on('error', (e) => {
	if (e.code === 'EADDRINUSE') { // läuft schon (z. B. zweiter Doppelklick) -> nur Browser öffnen
		console.log(`Reiseplaner läuft bereits auf ${link}`);
		openBrowser();
		setTimeout(() => process.exit(0), 1500);
	} else { console.error(e); process.exit(1); }
});
// Monatslimit und Unterkunfts-Einstellungen gleich beim Start aus der Config übernehmen (für „Noch N Google-Suchen“)
try { konfig(); } catch (e) { console.error('Einstellungen:', e.message); }
// Zwischenspeicher beim Start und dann stündlich aufräumen
try { const c = cacheAufraeumen(); if (c.geloescht) console.log(`Zwischenspeicher aufgeräumt: ${c.geloescht} alte Dateien gelöscht, jetzt ${c.mb} MB`); } catch {}
setInterval(() => { try { cacheAufraeumen(); } catch {} }, 3600e3).unref();
// Preisalarm: kurz nach dem Start und dann alle alarmStunden prüfen (nur solange das Programm läuft)
const alarmTakt = () => { try { const c = konfig(); if ((c.alarmStunden ?? 6) > 0 && listeAlarme().length) pruefeAlarme(c).catch(() => {}); } catch {} };
setTimeout(alarmTakt, 20e3).unref();
setInterval(alarmTakt, Math.max(1, Number(loadConfig().alarmStunden) || 6) * 3600e3).unref();
server.listen(PORT, '127.0.0.1', () => {
	console.log(`Reiseplaner läuft: ${link}`);
	console.log('Dieses Fenster offen lassen. Zum Beenden schließen oder Strg+C drücken.');
	openBrowser();
	handyBeimStart(anfrage, PORT)?.catch(() => {});
	jahresBeimStart();
});
