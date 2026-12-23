// KI-Schicht: Claude versteht die Anfrage in Alltagssprache und erklärt die Ergebnisse.
// Die eigentliche Suche ist deterministischer Code (planner.js) – das Modell erfindet keine Preise.
import Anthropic from '@anthropic-ai/sdk';
import {z} from 'zod';
import {zodOutputFormat} from '@anthropic-ai/sdk/helpers/zod';

const MODEL = process.env.REISE_MODEL || 'claude-opus-5-5';
const client = new Anthropic(); // nutzt `ant auth login` oder ANTHROPIC_API_KEY

// Alles außer Start/Ziel/Tage ist null, wenn du es nicht erwähnst -> dann gilt deine reise.config.json bzw. der Standard.
const QuerySchema = z.object({
	origin: z.string().describe('Startort, z. B. "Dortmund Hbf"'),
	destination: z.string().describe('Zielort, z. B. "München Hbf"'),
	days: z.array(z.string()).describe('Reisetage im Format YYYY-MM-DD'),
	earliest: z.string().nullable().describe('Früheste Abfahrt HH:MM'),
	latestArrival: z.string().nullable().describe('Späteste Ankunft HH:MM'),
	maxDurationHours: z.number().nullable().describe('Maximale Reisezeit in Stunden ("max 8h unterwegs" -> 8)'),
	maxPrice: z.number().nullable().describe('Maximaler Preis in Euro ("höchstens 50 €" -> 50)'),
	maxTransfers: z.number().nullable().describe('Maximale Anzahl Umstiege'),
	mode: z.enum(['cheapest', 'fastest', 'balanced']).nullable().describe('cheapest wenn Zeit egal, fastest wenn Eile, balanced bei Preis-Leistung'),
	valueOfTime: z.number().nullable().describe('Euro pro Stunde, die dem Reisenden Zeit wert ist'),
	deutschlandticket: z.boolean().nullable(),
	bahncard: z.enum(['bc25', 'bc50', 'bc100']).nullable(),
	modes: z.array(z.enum(['rail', 'bus', 'flight'])).nullable().describe('Nur wenn Verkehrsmittel ein- oder ausgeschlossen werden'),
	extraOriginHubs: z.array(z.string()).nullable().describe('Bahnhöfe, an denen der Reisende einsteigen möchte/kann'),
	extraDestHubs: z.array(z.string()).nullable().describe('Bahnhöfe, an denen er aussteigen möchte/kann'),
});

export async function parseRequest(text, today = new Date()) {
	const res = await client.messages.parse({
		model: MODEL,
		max_tokens: 4000,
		output_config: {effort: 'low', format: zodOutputFormat(QuerySchema)},
		system: `Du wandelst Reiseanfragen in Suchparameter um. Heute ist ${today.toISOString().slice(0, 10)}. `
			+ 'Datumsangaben ohne Jahr liegen in der Zukunft. Setze jedes Feld, zu dem der Text nichts sagt, auf null.',
		messages: [{role: 'user', content: text}],
	});
	if (res.stop_reason === 'refusal' || !res.parsed_output) throw new Error('Anfrage konnte nicht verstanden werden.');
	return res.parsed_output;
}

export async function explain(userText, results) {
	const res = await client.beta.messages.create({
		model: MODEL,
		max_tokens: 16000,
		betas: ['server-side-fallback-2026-07-01'],
		fallbacks: 'default',
		output_config: {effort: 'medium'},
		system: 'Du bist ein Reiseberater. Du bekommst echte Suchergebnisse (Preise in Euro, Zeiten in Ortszeit). '
			+ 'Empfiehl auf Deutsch kurz die 2–3 besten Optionen passend zum Wunsch und erkläre Trade-offs '
			+ '(Preis vs. Zeit, Umstiege, Risiko bei getrennten Tickets). Erfinde keine Verbindungen oder Preise, '
			+ 'nutze nur die gelieferten Daten. Halte dich an das Feld "anleitung": sag genau, bis wo man mit dem D-Ticket fährt '
			+ 'und welches Ticket von wo bis wo gekauft werden muss. Gibt es keine Treffer, schlage vor, welche Grenze man lockern sollte.',
		messages: [{role: 'user', content: `Wunsch: ${userText}\n\nErgebnisse (JSON):\n${JSON.stringify(results)}`}],
	});
	if (res.stop_reason === 'refusal') return '(Keine Erklärung verfügbar.)';
	return res.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
}
