// Preisalarm ohne Server: Alarme liegen in alarme.json neben dem Programm. Geprüft wird beim Start und dann
// regelmäßig, solange der Reiseplaner läuft. Nur kostenlose Quellen (Kiwi.com, Flixbus), keine SerpApi-Suchen.
import {readFileSync, writeFileSync, mkdirSync, existsSync, renameSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {inRoot} from './paths.js';
import {alarmPreis} from './planner.js';

// In .cache, damit ein Update (neuer Programmordner-Inhalt) die Alarme nicht löscht. „Zwischenspeicher leeren“ lässt die Datei in Ruhe.
const FILE = inRoot('.cache', 'alarme.json');
const ALT = inRoot('alarme.json');
let alarme = null, laeuft = false;

function load() {
	if (alarme) return alarme;
	try { if (existsSync(ALT) && !existsSync(FILE)) { mkdirSync(inRoot('.cache'), {recursive: true}); renameSync(ALT, FILE); } } catch {}
	try { alarme = JSON.parse(readFileSync(FILE, 'utf8').replace(/^\uFEFF/, '')).alarme || []; } catch { alarme = []; }
	return alarme;
}
const save = () => { mkdirSync(inRoot('.cache'), {recursive: true}); writeFileSync(FILE, JSON.stringify({alarme}, null, 1)); };
const tag = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s : null;
const text = (s, n = 80) => typeof s === 'string' ? s.trim().slice(0, n) : '';

export const listeAlarme = () => load();

export function neuerAlarm(b) {
	const grenze = Number(b.grenze);
	if (b.grenze === '' || b.grenze == null || !Number.isFinite(grenze) || grenze <= 0) throw new Error('Bitte eine Preisgrenze über 0 € angeben');
	const a = {
		id: randomUUID(), art: b.art === 'bus' ? 'bus' : 'flug', origin: text(b.origin), destination: text(b.destination),
		von: tag(b.von), bis: tag(b.bis) || tag(b.von), roundTrip: !!b.roundTrip && b.art !== 'bus',
		grenze: Math.min(10000, grenze), erstellt: new Date().toISOString(),
		preis: null, info: null, url: null, geprueft: null, treffer: false, fehler: null,
	};
	if (!a.origin || !a.destination || !a.von) throw new Error('Start, Ziel und Reisetag angeben');
	const heute = new Date().toISOString().slice(0, 10);
	if (a.von < heute) throw new Error('Der Reisetag liegt in der Vergangenheit');
	if (a.bis < a.von) throw new Error('„Bis“ liegt vor „Von“');
	if (a.roundTrip) {
		const n = (x, d) => x === '' || x == null ? d : Number(x);
		const nMin = n(b.nMin, 7), nMax = n(b.nMax, 14);
		if (![nMin, nMax].every(x => Number.isInteger(x) && x >= 1 && x <= 60) || nMax < nMin) throw new Error('Nächte: ganze Zahlen von 1 bis 60, „bis“ nicht kleiner als „von“');
		Object.assign(a, {nMin, nMax});
	}
	if (load().length >= 30) throw new Error('Höchstens 30 Preisalarme. Bitte erst einen alten löschen.');
	load().push(a);
	save();
	return a;
}

export function loescheAlarm(id) { alarme = load().filter(a => a.id !== id); save(); }

/** Alle Alarme prüfen (nacheinander, damit die kostenlosen Dienste nicht belastet werden). */
export async function pruefeAlarme(basis = {}) {
	if (laeuft) return load();
	laeuft = true;
	try {
		const heute = new Date().toISOString().slice(0, 10);
		for (const a of load()) {
			if ((a.bis || a.von) < heute) { a.fehler = 'Zeitraum ist vorbei'; continue; }
			try {
				const r = await alarmPreis(a, basis);
				a.geprueft = new Date().toISOString(); a.fehler = null;
				if (r) {
					const neuTreffer = r.preis <= a.grenze && (!a.treffer || r.preis < (a.preis ?? Infinity));
					Object.assign(a, {preis: r.preis, info: r.info, url: /^https:\/\//.test(r.url || '') ? r.url : null, treffer: r.preis <= a.grenze});
					if (neuTreffer) { a.gemeldet = new Date().toISOString(); windowsMeldung(`Preisalarm: ${a.origin} → ${a.destination}`, `Jetzt ${String(r.preis).replace('.', ',')} € (${r.info}), deine Grenze: ${a.grenze} €`); }
				}
			} catch (e) { a.fehler = e.message; }
		}
		save();
	} finally { laeuft = false; }
	return load();
}

/** Windows-Benachrichtigung (Toast) über PowerShell, auch wenn die Seite zu ist. Text geht per Umgebungsvariable rein, nie in den Befehl. */
function windowsMeldung(titel, text) {
	if (process.platform !== 'win32') return;
	const ps = `$t=[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime];` +
		`$x=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02);` +
		`$n=$x.GetElementsByTagName('text');$n.Item(0).AppendChild($x.CreateTextNode($env:RP_TITEL))|Out-Null;$n.Item(1).AppendChild($x.CreateTextNode($env:RP_TEXT))|Out-Null;` +
		`[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($x))`;
	try {
		const c = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {env: {...process.env, RP_TITEL: titel.slice(0, 120), RP_TEXT: text.slice(0, 240)}, windowsHide: true, stdio: 'ignore'});
		c.on('error', () => {}); c.unref();
	} catch {}
}
