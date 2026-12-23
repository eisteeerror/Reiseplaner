import fs from 'node:fs'; import readline from 'node:readline';
const src = process.argv[2], out = process.argv[3];
const rl = readline.createInterface({input: fs.createReadStream(src)});
const m = new Map();
for await (const l of rl) {
  const s = JSON.parse(l);
  for (const st of [s, s.station]) {
    if (!st || st.type !== 'station' || m.has(st.id)) continue;
    const p = st.products || {};
    if (!(p.nationalExpress || p.national)) continue;
    m.set(st.id, {id: st.id, name: st.name, lat: st.location.latitude, lon: st.location.longitude, w: Math.round(st.weight||0), ice: !!p.nationalExpress});
  }
}
const arr = [...m.values()].sort((a,b)=>b.w-a.w);
fs.writeFileSync(out, JSON.stringify(arr));
console.log(arr.length, arr.slice(0,8).map(x=>x.name+' '+x.id).join(', '));
