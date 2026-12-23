// „Auf dem Handy öffnen“: ein zweiter Zugang nur fürs eigene WLAN, von Haus aus aus.
// Schutz: nur Geräte aus privaten Netzen, nur über die Adresse dieses PCs im Heimnetz (gegen DNS-Rebinding)
// und nur mit dem zufälligen Zugangscode aus dem QR-Code. Schlüssel und Kontaktangabe bleiben am PC.
import http from 'node:http';
import {networkInterfaces} from 'node:os';
import {randomBytes, timingSafeEqual} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {inRoot} from './paths.js';
import {qrSvg} from './qr.js';

const DATEI = inRoot('handy.json');
const COOKIE = 'rp_handy';
let zustand = {an: false, code: null};
try { zustand = {...zustand, ...JSON.parse(readFileSync(DATEI, 'utf8'))}; } catch {}
let server = null, port = null, fehler = null;
const fehlversuche = new Map(); // IP -> {n, bis}

const speichern = () => { try { writeFileSync(DATEI, JSON.stringify({an: zustand.an, code: zustand.code}, null, 2)); } catch {} };
const neuerCode = () => randomBytes(18).toString('base64url');

/** Private IPv4-Adressen dieses PCs (WLAN/LAN), die erste ist meist die richtige. */
export function heimnetzAdressen() {
	// Für Tests oder besondere Netze: feste Adresse aus der Umgebung (nur private Adressen)
	if (process.env.REISE_HANDY_ADRESSE && istPrivat(process.env.REISE_HANDY_ADRESSE)) return [process.env.REISE_HANDY_ADRESSE];
	const out = [];
	for (const [name, liste] of Object.entries(networkInterfaces())) for (const a of liste || []) {
		if (a.family !== 'IPv4' && a.family !== 4) continue;
		if (a.internal || !istPrivat(a.address) || a.address.startsWith('169.254.')) continue;
		// Virtuelle Adapter (VirtualBox, Hyper-V, WSL, Docker, VPN) nach hinten
		const virtuell = /virtual|vmware|vbox|hyper-v|vethernet|wsl|docker|tailscale|zerotier|vpn|loopback/i.test(name);
		out.push({adresse: a.address, name, virtuell});
	}
	return out.sort((a, b) => a.virtuell - b.virtuell || (b.adresse.startsWith('192.168.') - a.adresse.startsWith('192.168.'))).map(x => x.adresse);
}

export function istPrivat(addr = '') {
	const a = String(addr).replace(/^::ffff:/, '');
	if (/^(10\.|192\.168\.|169\.254\.|127\.)/.test(a)) return true;
	const m = a.match(/^172\.(\d+)\./);
	if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
	if (/^(fc|fd|fe80:)/i.test(a) || a === '::1') return true;
	return false;
}

const gleich = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && x.length > 0 && timingSafeEqual(x, y); };
const keks = (req) => (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);

function abweisen(res, status, text) {
	res.writeHead(status, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer'});
	res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reiseplaner</title><body style="font:18px/1.5 system-ui,sans-serif;max-width:32em;margin:3em auto;padding:0 1em"><h1 style="font-size:1.4em">Reiseplaner</h1><p>${text}</p></body>`);
}

/** Prüft eine Anfrage an den Handy-Zugang. true = weiter zur normalen App. */
function pruefen(req, res) {
	const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
	if (!istPrivat(ip)) { abweisen(res, 403, 'Nur aus dem eigenen WLAN erreichbar.'); return false; }
	// Nur über die Adresse dieses PCs im Heimnetz, nicht über fremde Namen (Schutz vor DNS-Rebinding)
	const host = String(req.headers.host || '');
	if (!heimnetzAdressen().some(a => host === `${a}:${port}`)) { abweisen(res, 403, 'Bitte die Adresse aus dem QR-Code verwenden.'); return false; }
	let url;
	try { url = new URL(req.url, 'http://x'); } catch { abweisen(res, 400, 'Ungültige Adresse.'); return false; }
	// Das App-Symbol holt iOS manchmal ohne Cookie: es ist kein Geheimnis
	if (req.method === 'GET' && url.pathname === '/apple-touch-icon.png') return true;
	const ausLink = url.searchParams.get('k');
	if (gleich(ausLink, zustand.code)) {
		// Einmal mit Code geöffnet: ein Jahr lang ohne Code (Cookie nur für diese Adresse, nicht für Skripte lesbar)
		res.setHeader('Set-Cookie', `${COOKIE}=${zustand.code}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`);
		fehlversuche.delete(ip);
		return true;
	}
	if (gleich(keks(req), zustand.code)) return true;
	// Erst nach Code und Cookie die Sperre prüfen: Ein alter Tab mit abgelaufenem Cookie sperrt so nicht den neuen QR-Code aus
	let f = fehlversuche.get(ip);
	if (!f || f.bis <= Date.now()) f = {n: 0, bis: 0};
	if (f.n >= 10) { abweisen(res, 429, 'Zu viele falsche Versuche. Bitte in zehn Minuten noch einmal.'); return false; }
	f.n++; f.bis = Date.now() + 10 * 60e3;
	fehlversuche.set(ip, f);
	abweisen(res, 401, 'Zugang fehlt oder ist abgelaufen. Bitte am PC auf „Aufs Handy“ klicken und den QR-Code neu scannen.');
	return false;
}

/** Startet bzw. stoppt den Handy-Zugang. handler ist der normale Anfrage-Verarbeiter der App. */
export async function handySetzen(an, handler, basisPort, {neu = false} = {}) {
	if (neu || !zustand.code) zustand.code = neuerCode();
	zustand.an = !!an;
	speichern();
	// Sofort alle Verbindungen trennen (auch eine laufende Suche vom Handy), sonst wartet close() bis zu deren Ende
	if (server) { const s = server; server = null; const zu = new Promise(r => s.close(() => r())); s.closeAllConnections?.(); await zu; }
	fehler = null;
	if (!zustand.an) return handyStatus();
	port = Number(process.env.REISE_HANDY_PORT) || basisPort + 1;
	server = http.createServer((req, res) => { if (pruefen(req, res)) { req.handy = true; handler(req, res); } });
	await new Promise((resolve) => {
		server.once('error', (e) => { fehler = e.code === 'EADDRINUSE' ? `Port ${port} ist schon belegt.` : `Start nicht möglich (${e.code || e.message}).`; server = null; resolve(); });
		server.listen(port, '0.0.0.0', () => resolve());
	});
	if (server) console.log(`Handy-Zugang an: im WLAN über http://${heimnetzAdressen()[0] || '?'}:${port}`);
	return handyStatus();
}

export function handyStatus() {
	const adressen = heimnetzAdressen();
	const url = zustand.an && server && adressen[0] ? `http://${adressen[0]}:${port}/?k=${zustand.code}` : null;
	return {an: zustand.an && !!server, gewuenscht: zustand.an, url, svg: url ? qrSvg(url) : null, adressen, port, fehler: fehler || (zustand.an && server && !adressen.length ? 'Kein Heimnetz gefunden. Ist der PC mit dem WLAN verbunden?' : null)};
}

export const handyBeimStart = (handler, basisPort) => zustand.an ? handySetzen(true, handler, basisPort) : null;
