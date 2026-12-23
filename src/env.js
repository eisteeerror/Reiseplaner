// Liest eine .env-Datei im Projektordner (z. B. SERPAPI_KEY=...), ohne zusätzliche Pakete.
import {existsSync, readFileSync} from 'node:fs';
import {inRoot} from './paths.js';
const file = inRoot('.env');
if (existsSync(file)) {
	for (const line of readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
		const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
		if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
	}
}
