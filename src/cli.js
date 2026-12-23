#!/usr/bin/env node
// Aufruf (alle Optionen: node src/cli.js --help):
//   node src/cli.js plan --from <Ort> --to <Ort> --days 2027-05-14,2027-05-15 [--max-hours 8] [--max-price 50]
//   node src/cli.js ask "Am 14. oder 15. Mai von Essen nach München, max 8 Stunden, höchstens 50 Euro"
import './env.js';
import {parseArgs} from 'node:util';
import {writeFileSync} from 'node:fs';
import {plan} from './planner.js';
import {eingabeProblem} from './eingabe.js';
import {rank} from './rank.js';
import {printResults, compact} from './format.js';
import {defaults, loadConfig, cliOptions, fromCli, finalize, helpText} from './settings.js';

const [cmd, ...rest] = process.argv.slice(2);
let values, positionals;
try { ({values, positionals} = parseArgs({args: rest, allowPositionals: true, options: cliOptions()})); }
catch (e) { console.error(`Fehler: ${e.message.split('\n')[0].replace(/^Unknown option (\S+)\..*/, 'Unbekannte Option $1')}. Hilfe: node src/cli.js --help`); process.exit(1); }

async function run(settings, userText) {
	const s = finalize(settings);
	if (values.verbose) console.error('Einstellungen:', JSON.stringify(s));
	const res = await plan(s);
	const ranked = rank(res.options, s);
	printResults({...res, limits: s}, ranked, s.top, values.verbose);
	if (values.json) writeFileSync(values.json, JSON.stringify({...res, options: ranked}, null, 2));
	if (userText) {
		const {explain} = await import('./ai.js');
		console.log(await explain(userText, compact(ranked)));
	}
}

async function main() {
	if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h' || values.help) return console.log(helpText());
	const base = {...defaults(), ...loadConfig(values.config)};
	const cli = fromCli(values);
	if (cmd === 'plan') {
		const s = {...base, ...cli};
		const problem = eingabeProblem(s);
		if (problem) throw new Error(problem);
		await run(s);
	} else if (cmd === 'ask') {
		const {parseRequest} = await import('./ai.js');
		const text = positionals.join(' ');
		if (!text) throw new Error('Bitte einen Wunsch angeben, z. B. ask "morgen von Essen nach München, max 50 €"');
		const parsed = Object.fromEntries(Object.entries(await parseRequest(text)).filter(([, v]) => v != null));
		console.error('Verstanden:', JSON.stringify(parsed));
		await run({...base, ...parsed, ...cli}, text); // Kommandozeile gewinnt immer
	} else {
		throw new Error(`Unbekannter Befehl "${cmd}". Hilfe: node src/cli.js --help`);
	}
}

main().catch(e => { console.error('Fehler:', e.message); process.exit(1); });
