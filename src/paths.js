// Wo liegen Daten, Cache und Konfig? Im Projektordner – oder neben der .exe, wenn als Einzeldatei gebaut.
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

export const IS_SEA = globalThis.__REISE_SEA__ === true; // wird beim Bauen der .exe gesetzt (scripts/build-exe.mjs)
export const ROOT = IS_SEA ? dirname(process.execPath) : fileURLToPath(new URL('..', import.meta.url));
export const inRoot = (...p) => join(ROOT, ...p);

/** Datei aus dem Programm selbst (in der .exe eingebettet, sonst aus dem Projektordner). */
import {readFileSync} from 'node:fs';

export function readAsset(name, fallbackPath, binary = false) {
	if (IS_SEA) {
		const sea = globalThis.__REISE_REQUIRE__('node:sea');
		return binary ? Buffer.from(sea.getAsset(name)) : sea.getAsset(name, 'utf8');
	}
	return readFileSync(inRoot(fallbackPath), binary ? undefined : 'utf8');
}
