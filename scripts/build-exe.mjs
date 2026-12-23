// Baut eine einzelne Programmdatei (Node "Single Executable Application").
// Aufruf: node scripts/build-exe.mjs <pfad/zu/node(.exe) der Zielplattform> <ausgabe> [node-binary-zum-bauen]
// Die Node-Version zum Bauen muss exakt der des Ziel-Binaries entsprechen.
import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {copyFileSync, writeFileSync, mkdirSync, chmodSync, readFileSync} from 'node:fs';
import {FONTS} from '../src/fonts.js';

const [target, out, builder = process.execPath] = process.argv.slice(2);
if (!target || !out) throw new Error('Aufruf: node scripts/build-exe.mjs <node-binary> <ausgabe> [node-zum-bauen]');
mkdirSync('dist', {recursive: true});

await build({
	entryPoints: ['src/server.js'], bundle: true, platform: 'node', format: 'cjs', target: 'node24',
	outfile: 'dist/reiseplaner.cjs', legalComments: 'none', logLevel: 'warning',
	banner: {js: 'process.noDeprecation=true;globalThis.__REISE_SEA__=true;globalThis.__REISE_REQUIRE__=require;'},
});

const BILDER = ['bilder/bilder.json', ...JSON.parse(readFileSync('web/bilder/bilder.json', 'utf8')).flatMap(b => [`bilder/${b.id}-gross.webp`, `bilder/${b.id}-klein.webp`])];

writeFileSync('dist/sea-config.json', JSON.stringify({
	main: 'dist/reiseplaner.cjs', output: 'dist/sea-prep.blob',
	disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false,
	assets: {'index.html': 'web/index.html', 'karte-europa.json': 'web/karte-europa.json', 'karte-welt.json': 'web/karte-welt.json', 'apple-touch-icon.png': 'web/apple-touch-icon.png', ...Object.fromEntries(FONTS.map(f => ['fonts/' + f, 'web/fonts/' + f])),
		...Object.fromEntries(BILDER.map(b => [b, 'web/' + b]))},
}));
execFileSync(builder, ['--experimental-sea-config', 'dist/sea-config.json'], {stdio: 'inherit'});
copyFileSync(target, out);
chmodSync(out, 0o755);
execFileSync(process.execPath, ['node_modules/postject/dist/cli.js', out, 'NODE_SEA_BLOB', 'dist/sea-prep.blob',
	'--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'], {stdio: 'inherit'});
console.log('Fertig:', out);
