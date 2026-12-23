// Kleiner QR-Code-Erzeuger (Byte-Modus, Fehlerkorrektur M, Version 1–10) ohne Fremdpakete.
// Reicht für Adressen bis etwa 210 Zeichen, z. B. den Handy-Link http://192.168.178.20:3457/?k=…

// Je Version: [EC-Bytes je Block, [Blöcke, Datenbytes je Block], …] für Stufe M
const TAB = [null,
	[10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]],
	[16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]]];
const AUSRICHTUNG = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

// Rechnen im Galoisfeld GF(256), Polynom 0x11D
const EXP = new Array(512), LOG = new Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mal = (a, b) => a && b ? EXP[LOG[a] + LOG[b]] : 0;

function fehlerkorrektur(daten, n) {
	let gen = [1];
	for (let i = 0; i < n; i++) {
		const neu = new Array(gen.length + 1).fill(0);
		for (let j = 0; j < gen.length; j++) { neu[j] ^= gen[j]; neu[j + 1] ^= mal(gen[j], EXP[i]); }
		gen = neu;
	}
	const rest = [...daten, ...new Array(n).fill(0)];
	for (let i = 0; i < daten.length; i++) {
		const f = rest[i];
		if (f) for (let j = 1; j < gen.length; j++) rest[i + j] ^= mal(gen[j], f);
	}
	return rest.slice(daten.length);
}

const bch = (wert, gen, bits) => {
	let r = wert << bits;
	const hoch = Math.floor(Math.log2(gen));
	while (r && Math.floor(Math.log2(r)) >= hoch) r ^= gen << (Math.floor(Math.log2(r)) - hoch);
	return (wert << bits) | r;
};

/** Gibt die Matrix (Array von Zeilen, true = schwarz) für den Text zurück. */
export function qrMatrix(text) {
	const bytes = [...new TextEncoder().encode(text)];
	let v = 1;
	const kapazitaet = (v) => TAB[v].slice(1).reduce((s, [b, d]) => s + b * d, 0);
	while (v <= 10 && kapazitaet(v) < bytes.length + (v < 10 ? 2 : 3)) v++;
	if (v > 10) throw new Error('Text zu lang für den QR-Code');
	const cap = kapazitaet(v);
	// Bitstrom: Modus 0100, Länge, Bytes, Endmarke, Auffüllen
	const bits = [];
	const schreib = (wert, n) => { for (let i = n - 1; i >= 0; i--) bits.push((wert >> i) & 1); };
	schreib(4, 4); schreib(bytes.length, v < 10 ? 8 : 16);
	for (const b of bytes) schreib(b, 8);
	schreib(0, Math.min(4, cap * 8 - bits.length));
	while (bits.length % 8) bits.push(0);
	const daten = [];
	for (let i = 0; i < bits.length; i += 8) daten.push(parseInt(bits.slice(i, i + 8).join(''), 2));
	for (let f = 0; daten.length < cap; f++) daten.push(f % 2 ? 0x11 : 0xec);
	// Blöcke bilden, Fehlerkorrektur anhängen, verschränken
	const [ec, ...gruppen] = TAB[v];
	const bloecke = [];
	let pos = 0;
	for (const [anzahl, laenge] of gruppen) for (let i = 0; i < anzahl; i++) { const d = daten.slice(pos, pos += laenge); bloecke.push({d, e: fehlerkorrektur(d, ec)}); }
	const folge = [];
	const maxD = Math.max(...bloecke.map(b => b.d.length));
	for (let i = 0; i < maxD; i++) for (const b of bloecke) if (i < b.d.length) folge.push(b.d[i]);
	for (let i = 0; i < ec; i++) for (const b of bloecke) folge.push(b.e[i]);

	const n = 17 + 4 * v;
	const m = Array.from({length: n}, () => new Array(n).fill(null)); // null = noch frei
	const setz = (r, c, w) => { if (r >= 0 && c >= 0 && r < n && c < n) m[r][c] = w; };
	// Suchmuster mit Rand
	for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
		for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
			const innen = r >= 0 && r <= 6 && c >= 0 && c <= 6;
			setz(r0 + r, c0 + c, innen && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)));
		}
	}
	// Taktlinien
	for (let i = 8; i < n - 8; i++) { m[6][i] = i % 2 === 0; m[i][6] = i % 2 === 0; }
	// Ausrichtungsmuster
	const a = AUSRICHTUNG[v];
	for (const r of a) for (const c of a) {
		const l = a.length - 1;
		if ((r === a[0] && c === a[0]) || (r === a[0] && c === a[l]) || (r === a[l] && c === a[0])) continue;
		for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) m[r + dr][c + dc] = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
	}
	m[n - 8][8] = true; // dunkles Modul
	// Platz für Format- und Versionsinfo freihalten
	const formatFelder = [];
	for (let i = 0; i < 9; i++) { if (i !== 6) { formatFelder.push([8, i], [i, 8]); } }
	for (let i = 0; i < 8; i++) formatFelder.push([8, n - 1 - i], [n - 1 - i, 8]);
	for (const [r, c] of formatFelder) if (m[r][c] === null) m[r][c] = false;
	if (v >= 7) for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) { m[i][n - 11 + j] = false; m[n - 11 + j][i] = false; }
	const fest = m.map(z => z.map(x => x !== null));
	// Daten im Zickzack von unten rechts einsetzen
	const datenBits = folge.flatMap(b => Array.from({length: 8}, (_, i) => (b >> (7 - i)) & 1));
	let k = 0;
	for (let c = n - 1; c > 0; c -= 2) {
		if (c === 6) c--;
		for (let i = 0; i < n; i++) {
			const r = ((c + 1) & 2) ? i : n - 1 - i;
			for (const cc of [c, c - 1]) if (!fest[r][cc]) m[r][cc] = !!datenBits[k++];
		}
	}
	// Beste Maske wählen
	const MASKEN = [(r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
		(r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => (r * c) % 2 + (r * c) % 3 === 0,
		(r, c) => ((r * c) % 2 + (r * c) % 3) % 2 === 0, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2 === 0];
	const mitInfo = (mask) => {
		const x = m.map((z, r) => z.map((w, c) => fest[r][c] ? w : w !== MASKEN[mask](r, c)));
		const fmt = bch((0 << 3) | mask, 0x537, 10) ^ 0x5412; // Stufe M = 00
		const fb = (i) => ((fmt >> i) & 1) === 1;
		// Formatinfo nach Norm (Bit 0 bis 14), zweimal
		for (let i = 0; i <= 5; i++) x[i][8] = fb(i);
		x[7][8] = fb(6); x[8][8] = fb(7); x[8][7] = fb(8);
		for (let i = 9; i < 15; i++) x[8][14 - i] = fb(i);
		for (let i = 0; i < 8; i++) x[8][n - 1 - i] = fb(i);
		for (let i = 8; i < 15; i++) x[n - 15 + i][8] = fb(i);
		x[n - 8][8] = true;
		if (v >= 7) {
			const vi = bch(v, 0x1f25, 12);
			for (let i = 0; i < 18; i++) { const b = ((vi >> i) & 1) === 1; const r = Math.floor(i / 3), c = n - 11 + (i % 3); x[r][c] = b; x[c][r] = b; }
		}
		return x;
	};
	const strafe = (x) => {
		let s = 0;
		const zeilen = (get) => {
			for (let i = 0; i < n; i++) {
				let lauf = 1;
				for (let j = 1; j < n; j++) { if (get(i, j) === get(i, j - 1)) { lauf++; if (lauf === 5) s += 3; else if (lauf > 5) s++; } else lauf = 1; }
				for (let j = 0; j + 10 < n; j++) {
					const muster = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0].every((b, t) => get(i, j + t) === !!b) || [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1].every((b, t) => get(i, j + t) === !!b);
					if (muster) s += 40;
				}
			}
		};
		zeilen((i, j) => x[i][j]); zeilen((i, j) => x[j][i]);
		for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) { const w = x[r][c]; if (w === x[r + 1][c] && w === x[r][c + 1] && w === x[r + 1][c + 1]) s += 3; }
		const dunkel = x.flat().filter(Boolean).length;
		s += Math.floor(Math.abs(dunkel * 100 / (n * n) - 50) / 5) * 10;
		return s;
	};
	let beste = null, besteS = Infinity;
	for (let mask = 0; mask < 8; mask++) { const x = mitInfo(mask); const s = strafe(x); if (s < besteS) { besteS = s; beste = x; } }
	return beste;
}

/** QR-Code als SVG (schwarz auf weiß, 4 Module Ruhezone). */
export function qrSvg(text) {
	const m = qrMatrix(text), n = m.length, g = n + 8;
	let pfad = '';
	m.forEach((z, r) => z.forEach((w, c) => { if (w) pfad += `M${c + 4} ${r + 4}h1v1h-1z`; }));
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${g} ${g}" shape-rendering="crispEdges" role="img" aria-label="QR-Code"><rect width="${g}" height="${g}" fill="#fff"/><path d="${pfad}" fill="#000"/></svg>`;
}
