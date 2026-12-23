# Weltkarte für die Preiskarte: Natural Earth 1:50 Mio. (gemeinfrei), vereinfacht.
# Pfade in Hundertstelgrad, x = Länge*100, y = -Breite*100. Europa fein, der Rest der Welt gröber.
import json, sys, math, gzip
quelle, ziel, FEIN, GROB = sys.argv[1], sys.argv[2], .01, .08  # erlaubte Abweichung in Grad
d = json.load(open(quelle))
nah = lambda x, y: -25 < x < 45 and 27 < y < 72
def dp(p):
    halten = [False]*len(p); halten[0] = halten[-1] = True; st = [(0, len(p)-1)]
    while st:
        a, b = st.pop(); (x1, y1), (x2, y2) = p[a], p[b]; dx, dy = x2-x1, y2-y1; L = math.hypot(dx, dy); m, mi = 0, None
        for i in range(a+1, b):
            x, y = p[i]; e = abs(dy*(x-x1)-dx*(y-y1))/L if L else math.hypot(x-x1, y-y1)
            e /= FEIN if nah(x, y) else GROB
            if e > m: m, mi = e, i
        if m > 1: halten[mi] = True; st += [(a, mi), (mi, b)]
    return [q for q, h in zip(p, halten) if h]
def flaeche(r): return abs(sum(r[i][0]*r[i-1][1]-r[i-1][0]*r[i][1] for i in range(len(r))))/2
def zahl(v): return str(v) if v < 0 else f' {v}'
aus = []
for f in d['features']:
    code = f['properties'].get('ISO_A2_EH') or ''
    if code == 'AQ': continue
    g = f['geometry']; polys = g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]
    polys = sorted(polys, key=lambda p: -flaeche(p[0])); t = ''
    for n, p in enumerate(polys):
        if n and flaeche(p[0]) < (.004 if nah(*p[0][0]) else .03): continue  # winzige Inseln weglassen, die größte je Land bleibt
        for r in p:
            stufe = 1 if nah(*r[0]) else 5   # Ferne Küsten auf 0,05 Grad runden, spart Ziffern
            z = [(round(x*100/stufe)*stufe, round(-y*100/stufe)*stufe) for x, y in dp([(a, b) for a, b in r])]
            z = [c for i, c in enumerate(z) if not i or c != z[i-1]]
            if z and z[0] == z[-1]: z.pop()
            if len(z) < 3: continue
            t += f'M{z[0][0]}{zahl(z[0][1])}l' + (''.join(zahl(b[0]-a[0]) + zahl(b[1]-a[1]) for a, b in zip(z, z[1:]))).strip() + 'z'
    if t: aus.append([code if len(code) == 2 and code.isalpha() else '', t])
s = json.dumps({'quelle': 'Natural Earth 1:50 Mio., gemeinfrei', 's': 100, 'laender': aus}, separators=(',', ':'), ensure_ascii=False)
open(ziel, 'w').write(s); print(FEIN, GROB, len(aus), 'Länder', len(s)//1000, 'KB, gzip', len(gzip.compress(s.encode()))//1000, 'KB')
