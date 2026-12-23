// Liegt ein Punkt in Deutschland? Grobe Landesgrenze (ca. 5 km genau) aus der Karte web/karte-europa.json (Natural Earth, gemeinfrei).
// Gebraucht, wenn eine Haltestelle keine IFOPT-Landeskennung hat (z. B. Bahnhöfe in den Niederlanden oder Belgien).
import {readAsset} from './paths.js';

let karte = null;
function laden() {
	if (karte) return karte;
	const k = JSON.parse(readAsset('karte-europa.json', 'web/karte-europa.json'));
	const ringe = [];
	for (const [de, pfad] of k.laender) {
		if (!de) continue;
		for (const teil of pfad.split('M').filter(Boolean)) {
			ringe.push(teil.replace(/Z/g, '').split('L').map(p => p.trim().split(/[ ,]+/).map(Number)));
		}
	}
	karte = {k, ringe};
	return karte;
}

export function inDeutschlandKoord(lat, lon) {
	if (typeof lat !== 'number' || typeof lon !== 'number') return null;
	const {k, ringe} = laden();
	const x = (lon - k.box.w) * k.k * k.s, y = (k.box.n - lat) * k.s;
	let drin = false;
	for (const r of ringe) {
		for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
			const [xi, yi] = r[i], [xj, yj] = r[j];
			if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) drin = !drin;
		}
	}
	return drin;
}
