#!/usr/bin/env python3
"""Bake data/honolulu.json for Chevy Nova in Paradise.

Sources (both free):
  * OpenStreetMap via the Overpass API  -> streets, building footprints, parks, beaches, water, gas stations
    (c) OpenStreetMap contributors, ODbL -- attribution required.
  * Mapzen/AWS Terrain Tiles ("terrarium" PNGs) -> elevation.

Run:  python3 tools/build_map.py        (raw downloads are cached in data/raw; delete to refetch)
"""
import io, json, math, os, re, urllib.parse, urllib.request
import numpy as np
import tifffile
from PIL import Image
from matplotlib.path import Path as MPath
from scipy import ndimage

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'data', 'raw')
os.makedirs(RAW, exist_ok=True)

# Rotated Honolulu corridor: Downtown / Chinatown / Punchbowl -> Kaka'ako -> Ala Moana -> Waikiki -> Round Top -> Kaimuki -> Diamond Head
# +x = ESE (Diamond Head, 33 deg south of east), +z = SSW (Makai / toward the Pacific)
LAT0, LON0 = 21.2895, -157.8265
THETA_DEG = 33.0
THETA = math.radians(THETA_DEG)
CT, ST = math.cos(THETA), math.sin(THETA)
MX, MZ = 111320 * math.cos(math.radians(LAT0)), 110574
HALF_X, HALF_Z = 4900, 2400     # 9.8 km x 4.8 km (~47 km^2)
MARGIN, CELL = 400, 12          # metres of bare terrain around the map; height-grid cell size
EXAG, SEA = 1.4, -1.5           # vertical exaggeration; height given to water cells
ZOOM = 14
UA = {'User-Agent': 'nova-paradise-prototype/0.1'}

def proj(lat, lon):             # rotated local metres (+x Diamond Head / ESE, +z Makai / SSW)
    e = (lon - LON0) * MX
    s = -(lat - LAT0) * MZ
    return (e * CT + s * ST, -e * ST + s * CT)
def unproj(x, z):
    e = x * CT - z * ST
    s = x * ST + z * CT
    return (LAT0 - s / MZ, LON0 + e / MX)

def cached(name, fetch):
    p = os.path.join(RAW, name)
    if not os.path.exists(p):
        print('fetching', name)
        data = fetch()
        with open(p, 'wb') as f: f.write(data)
    with open(p, 'rb') as f: return f.read()

def overpass(q):
    import time
    body = urllib.parse.urlencode({'data': q}).encode()
    last = None
    for attempt in range(4):
        for url in ('https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter',
                    'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'):
            try:
                data = urllib.request.urlopen(urllib.request.Request(url, body, UA), timeout=300).read()
                json.loads(data)['elements']          # only accept (and cache) real results
                return data
            except Exception as e:
                last = e; print('  ', url, 'failed:', str(e)[:80])
        time.sleep(15)
    raise last

x0, z0, x1, z1 = -HALF_X, -HALF_Z, HALF_X, HALF_Z           # map bounds (z0 = mauka / inland)
gx0, gz0, gx1, gz1 = x0 - MARGIN, z0 - MARGIN, x1 + MARGIN, z1 + MARGIN
def poly_str(ax0, az0, ax1, az1):
    cs = [unproj(ax0, az0), unproj(ax1, az0), unproj(ax1, az1), unproj(ax0, az1)]
    return 'poly:"' + ' '.join(f'{la:.6f} {lo:.6f}' for la, lo in cs) + '"'

bb = f'({poly_str(x0, z0, x1, z1)})'
HW = 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link'
main = json.loads(cached('osm_main_rot.json', lambda: overpass(f'''[out:json][timeout:240];(
 way["highway"~"^({HW})$"]{bb};
 way["building"]{bb};
 way["natural"~"^(water|beach|wood|scrub)$"]{bb};
 way["leisure"~"^(park|golf_course|pitch|garden)$"]{bb};
 way["landuse"~"^(grass|recreation_ground)$"]{bb};
 way["waterway"~"^(canal|river)$"]{bb};
 relation["natural"="water"]{bb};
 relation["leisure"="park"]{bb};
 nwr["amenity"="fuel"]{bb};
);out geom;''')))['elements']

gcorners = [unproj(gx0, gz0), unproj(gx1, gz0), unproj(gx1, gz1), unproj(gx0, gz1)]
gS, gN = min(c[0] for c in gcorners), max(c[0] for c in gcorners)
gW, gE = min(c[1] for c in gcorners), max(c[1] for c in gcorners)
coast = json.loads(cached('osm_coast_rot.json', lambda: overpass(
    f'[out:json][timeout:120];way["natural"="coastline"]({gS-0.004},{gW-0.004},{gN+0.004},{gE+0.004});out geom;')))['elements']

def pts(geom):
    return [proj(g['lat'], g['lon']) for g in geom if g]
def rings_of(el):
    """closed rings (lists of (x,z)) for a way or the outer members of a relation"""
    if el['type'] == 'way':
        p = pts(el.get('geometry', []))
        return [p] if len(p) > 3 and p[0] == p[-1] else []
    segs = [pts(m['geometry']) for m in el.get('members', []) if m['type'] == 'way' and m.get('role') != 'inner' and m.get('geometry')]
    out = []
    while segs:
        r = segs.pop()
        grew = True
        while r[0] != r[-1] and grew:
            grew = False
            for i, s in enumerate(segs):
                if s[0] == r[-1]: r += s[1:]
                elif s[-1] == r[-1]: r += s[-2::-1]
                else: continue
                segs.pop(i); grew = True; break
        if len(r) > 3 and r[0] == r[-1]: out.append(r)
    return out

WIDTH = {'motorway': 16, 'trunk': 16, 'primary': 15, 'secondary': 13, 'tertiary': 11, 'unclassified': 9,
         'residential': 9, 'living_street': 7, 'service': 6}
RANK = {'motorway': 5, 'trunk': 5, 'primary': 4, 'secondary': 3, 'tertiary': 2, 'unclassified': 1, 'residential': 1, 'living_street': 1, 'service': 0}
r1 = lambda v: round(v, 1)
flat = lambda p: [r1(c) for xy in p for c in xy]

def fuel_info(t):
    raw = (t.get('name') or t.get('brand') or '').strip()
    lo = raw.lower()
    if '76' in lo: return (raw.upper() if len(raw) <= 12 else '76', '76')
    if 'shell' in lo: return ('SHELL', 'shell')
    if 'texaco' in lo: return ('TEXACO', 'texaco')
    if 'aloha' in lo: return ('ALOHA' if 'petroleum' in lo else 'ALOHA MART', 'aloha')
    if 'hele' in lo: return ('HELE', 'hele')
    if '7-eleven' in lo or '7-11' in lo: return ('7-ELEVEN', '711')
    if 'auto' in lo or 'repair' in lo: return ('KAIMUKI AUTO', 'auto')
    return (raw.upper()[:12] if raw else 'GAS', 'gas')

def short_sign(name, kind):
    s = name.strip()
    if not s or re.fullmatch(r'[\d\s\-A-Za-z]{1,4}\s+\w+', s) and s[0].isdigit() and not s.startswith(('7-','76','808')):
        return ''
    if s == 'ABC': return 'ABC STORES'
    if 'l&l' in s.lower() and 'barbecue' in s.lower(): return 'L&L BBQ'
    if kind == 'H':
        for pat in (r'\s+by\s+.*$', r'\s+Beach\s+Resort.*$', r'\s+Resort\s+and\s+Spa.*$', r'\s+and\s+Residences.*$', r'\s+at\s+Waikiki.*$', r'\s+Waikiki\s+Beach$'):
            s = re.sub(pat, '', s, flags=re.I)
        if len(s) > 18: s = re.sub(r'\s+(Hotel|Resort|Waikiki|Waikīkī)$', '', s, flags=re.I)
    else:
        if any(k in s.lower() for k in ('parking', 'garage', 'former ', 'elementary', 'church', 'apartment', 'condo', 'tower')):
            return ''
        if len(s) > 18: s = re.sub(r'\s+(Hawaii|Honolulu|Waikiki|Building|Center|Plaza|Natural Foods|Sporting Goods)$', '', s, flags=re.I)
    s = s.strip()
    if len(s) > 18:
        words = s.split()
        out = ''
        for w in words:
            cand = (out + ' ' + w).strip()
            if len(cand) <= 18: out = cand
            else: break
        s = out or s[:18]
    return s if len(s) >= 2 else ''

roads, buildings, fuel, water, green, golf, sandp, woodp, scrubp, canals, courts, zones = [], [], [], [], [], [], [], [], [], [], [], []
def ring_area(r):
    return abs(sum(r[i][0] * r[(i + 1) % len(r)][1] - r[(i + 1) % len(r)][0] * r[i][1] for i in range(len(r)))) / 2
for el in main:
    t = el.get('tags', {})
    if t.get('amenity') == 'fuel':
        if el['type'] == 'node': c = proj(el['lat'], el['lon'])
        else:
            b = el.get('bounds')
            if not b: continue
            c = proj((b['minlat'] + b['maxlat']) / 2, (b['minlon'] + b['maxlon']) / 2)
        lbl, br = fuel_info(t)
        fuel.append([r1(c[0]), r1(c[1]), lbl, br])
    if el['type'] == 'way' and 'highway' in t:
        if t.get('area') == 'yes' or t.get('service') in ('parking_aisle', 'driveway', 'drive-through'): continue
        k = t['highway'].replace('_link', '')
        p = pts(el['geometry'])
        if len(p) < 2: continue
        # one-way: 1 = along the way's direction, -1 = against it, 0 = two-way (motorways and roundabouts are one-way by default)
        ow = t.get('oneway', 'yes' if k == 'motorway' or t.get('junction') == 'roundabout' else 'no')
        o = 1 if ow in ('yes', 'true', '1') else -1 if ow in ('-1', 'reverse') else 0
        ln = 0
        if 'lanes' in t:
            try: ln = max(1, min(7, int(t['lanes'])))
            except ValueError: ln = 0
        if ln:
            w = max(5.5, min(24.0, ln * 3.4 + 1.8))
        else:
            w = WIDTH[k] * (0.8 if t['highway'].endswith('_link') else 1)
            ln = max(1, round((w - 1.8) / 3.4))
        rd = {'n': t.get('name', ''), 'w': r1(w), 'l': ln, 'r': RANK[k], 'o': o, 'p': flat(p)}
        if t.get('bridge') not in (None, 'no'): rd['b'] = 1
        roads.append(rd)
    elif el['type'] == 'way' and 'building' in t:
        p = pts(el['geometry'])
        if len(p) < 4 or p[0] != p[-1]: continue
        hv = lv = 0.0
        try:
            if 'height' in t: hv = max(0.0, float(t['height'].replace('m', '').strip()))
        except ValueError: pass
        try:
            if 'building:levels' in t: lv = max(0.0, float(t['building:levels'])) * 3.3
        except ValueError: pass
        h = min(150.0, max(hv, lv) if (hv > 0 and lv > 0) else (hv or lv))
        bt = t.get('building', 'yes')
        am = t.get('amenity', '')
        nm = t.get('name', '').lower()
        if bt == 'parking' or am == 'parking' or ('parking' in nm and 'garage' in nm): kind = 'P'
        elif bt in ('roof', 'pavilion') or am == 'shelter': kind = 's' if am != 'fuel' else 'g'
        elif bt in ('church', 'chapel', 'temple', 'cathedral') or am == 'place_of_worship': kind = 'C'
        elif bt == 'hotel' or t.get('tourism') == 'hotel' or any(k in nm for k in ('hotel', 'resort', 'hilton', 'sheraton', 'outrigger', 'halekulani', 'hyatt', 'marriott', 'royal hawaiian')): kind = 'H'
        elif bt in ('apartments', 'dormitory', 'residential'): kind = 'A'
        elif bt in ('house', 'detached', 'bungalow', 'semidetached_house', 'terrace') or t.get('tourism') == 'guest_house': kind = 'h'
        elif bt in ('garage', 'garages', 'shed', 'carport', 'warehouse', 'industrial', 'service'): kind = 'g'
        elif bt in ('school', 'university', 'college', 'public', 'civic', 'hospital', 'kindergarten') or am in ('school', 'library', 'community_centre', 'public_building'): kind = 'S'
        elif bt == 'office' or 'office' in t: kind = 'O'
        elif bt in ('commercial', 'retail', 'supermarket', 'kiosk') or 'shop' in t or am in ('restaurant', 'fast_food', 'cafe', 'bar', 'bank', 'ice_cream', 'pub', 'nightclub'): kind = 'R'
        else: kind = 'y'
        rec = {'h': r1(h), 't': kind, 'p': flat(p[:-1])}
        if kind in ('R', 'H') and t.get('name'):
            sn = short_sign(t['name'], kind)
            if sn: rec['n'] = sn
        bc = t.get('building:colour', '').strip().lower()
        if bc:
            cmap = {'white': '#f4f1ea', 'pink': '#f498ae', 'tan': '#d8c3a0', 'gray': '#9a9da4', 'grey': '#9a9da4', 'black': '#4e525c'}
            col = cmap.get(bc, bc if bc.startswith('#') and len(bc) == 7 else '')
            if col: rec['c'] = col
        rs = t.get('roof:shape', '').strip().lower()
        if rs in ('hipped', 'gabled', 'pyramidal', 'skillion'): rec['r'] = 'p'
        elif rs == 'dome': rec['r'] = 'd'
        elif rs == 'flat': rec['r'] = 'f'
        buildings.append(rec)
    elif t.get('waterway') in ('canal', 'river') and el['type'] == 'way':
        canals.append(pts(el['geometry']))
    elif t.get('natural') == 'water': water += rings_of(el)
    elif t.get('natural') == 'beach':
        rs = rings_of(el); sandp += rs
        nm = t.get('name', '').strip()
        if nm:
            nm = re.sub(r'\b(beach|lagoon)\b', lambda m: m.group(1).title(), nm)
            for r in rs: zones.append({'n': nm, 'k': 'b', 'a': ring_area(r), 'p': flat(r[:-1])})
    elif t.get('leisure') == 'golf_course':
        rs = rings_of(el); golf += rs
        nm = t.get('name', '').strip()
        if nm:
            for r in rs: zones.append({'n': nm, 'k': 'g', 'a': ring_area(r), 'p': flat(r[:-1])})
    elif t.get('leisure') == 'pitch':
        rs = rings_of(el); sp = t.get('sport', '')
        if any(k in sp for k in ('tennis', 'pickleball')):
            for r in rs: courts.append({'s': 't', 'p': flat(r[:-1])})
        elif any(k in sp for k in ('basketball', 'volleyball')) and 'beach' not in sp:
            for r in rs: courts.append({'s': 'b', 'p': flat(r[:-1])})
        elif 'beach' in sp:
            sandp += rs
        else:
            green += rs
    elif t.get('natural') == 'wood':
        woodp += rings_of(el)
    elif t.get('natural') == 'scrub':
        scrubp += rings_of(el)
    elif 'leisure' in t or 'landuse' in t:
        rs = rings_of(el); green += rs
        nm = t.get('name', '').strip()
        if nm and t.get('leisure') in ('park', 'garden'):
            zk = 'z' if 'zoo' in nm.lower() else 'p'
            for r in rs: zones.append({'n': nm, 'k': zk, 'a': ring_area(r), 'p': flat(r[:-1])})

# ---------------- height grid
nx, nz = int(math.ceil((gx1 - gx0) / CELL)) + 1, int(math.ceil((gz1 - gz0) / CELL)) + 1
gi = lambda x: (x - gx0) / CELL
gj = lambda z: (z - gz0) / CELL

def stamp(arr, line, radius, value=True, step=None):
    """mark every grid vertex within `radius` metres of the polyline (radius 0 = just the cells it passes through)"""
    rc = int(math.ceil(radius / CELL)); step = step or CELL * 0.25
    for (ax, az), (bx, bz) in zip(line, line[1:]):
        n = max(1, int(math.hypot(bx - ax, bz - az) / step))
        for k in range(n + 1):
            x, z = ax + (bx - ax) * k / n, az + (bz - az) * k / n
            i, j = int(round(gi(x))), int(round(gj(z)))
            for dj in range(-rc, rc + 1):
                for di in range(-rc, rc + 1):
                    ii, jj = i + di, j + dj
                    if 0 <= ii < nx and 0 <= jj < nz and (rc == 0 or math.hypot(gx0 + ii * CELL - x, gz0 + jj * CELL - z) <= radius):
                        arr[jj, ii] = value

def fill(arr, ring, value):
    xs = [p[0] for p in ring]; zs = [p[1] for p in ring]
    i0, i1 = max(0, int(gi(min(xs)))), min(nx - 1, int(gi(max(xs))) + 1)
    j0, j1 = max(0, int(gj(min(zs)))), min(nz - 1, int(gj(max(zs))) + 1)
    if i1 < i0 or j1 < j0: return
    ii, jj = np.meshgrid(np.arange(i0, i1 + 1), np.arange(j0, j1 + 1))
    inside = MPath(ring).contains_points(np.column_stack([gx0 + ii.ravel() * CELL, gz0 + jj.ravel() * CELL])).reshape(ii.shape)
    arr[j0:j1 + 1, i0:i1 + 1][inside] = value

wall = np.zeros((nz, nx), bool)
for el in coast: stamp(wall, pts(el['geometry']), 0)
lab, _ = ndimage.label(~wall)
seeds = [(nz - 1, 0), (nz - 1, nx // 2), (nz - 1, nx - 1)]
sea_labs = {lab[j, i] for j, i in seeds if not wall[j, i]}
assert sea_labs, 'all sea seeds sit on the coastline'
wet = np.isin(lab, list(sea_labs))                # flood-fill the Pacific from the makai (ocean) edge
print('sea fraction %.2f' % wet.mean())
for r in water: fill(wet, r, True)
for c in canals: stamp(wet, c, 12)
# keep bridge guardrails only on bridges that actually cross water (not flat H-1 road-over-road overpasses)
for rd in roads:
    if not rd.get('b'): continue
    p = rd['p']; over_water = False
    for k in range(0, len(p) - 2, 2):
        ax, az, bx, bz = p[k], p[k + 1], p[k + 2], p[k + 3]
        steps = max(1, int(math.hypot(bx - ax, bz - az) / 4))
        for m in range(steps + 1):
            i, j = int(round(gi(ax + (bx - ax) * m / steps))), int(round(gj(az + (bz - az) * m / steps)))
            if 0 <= i < nx and 0 <= j < nz and wet[j, i]:
                over_water = True; break
        if over_water: break
    if not over_water: rd.pop('b', None)
dry = np.zeros((nz, nx), bool)                     # every drivable road stays above water (bridges become causeways)
for rd in roads:
    p = rd['p']; stamp(dry, list(zip(p[0::2], p[1::2])), rd['w'] / 2 + 6, step=4)
wet &= ~dry

# elevation
def tile_xy(lat, lon):
    n = 2 ** ZOOM
    return ((lon + 180) / 360 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
tx0, ty0 = (int(v) for v in tile_xy(gN, gW)); tx1, ty1 = (int(v) for v in tile_xy(gS, gE))
mosaic = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256), np.float32)
for ty in range(ty0, ty1 + 1):
    for tx in range(tx0, tx1 + 1):
        url = f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{ZOOM}/{tx}/{ty}.png'
        png = cached(f'dem_{ZOOM}_{tx}_{ty}.png', lambda: urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60).read())
        a = np.asarray(Image.open(io.BytesIO(png)).convert('RGB'), np.float32)
        mosaic[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
X, Z = np.meshgrid(gx0 + np.arange(nx) * CELL, gz0 + np.arange(nz) * CELL)
lat = LAT0 - (X * ST + Z * CT) / MZ
lon = LON0 + (X * CT - Z * ST) / MX
n = 2 ** ZOOM
PX = ((lon + 180) / 360 * n - tx0) * 256 - 0.5
PY = ((1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n - ty0) * 256 - 0.5
dem = ndimage.map_coordinates(mosaic, [PY, PX], order=1, mode='nearest')
dem = ndimage.gaussian_filter(np.maximum(dem, 0), 1.3)
print('elevation max %.0f m' % dem.max())
h = np.where(wet, SEA, 1.2 + EXAG * dem)

# land cover: 0 urban, 1 park grass, 2 sand, 3 golf fairway, 4 sports court, 5 wooded canopy, 6 coastal scrub, 7 bare volcanic rock
cls = np.zeros((nz, nx), np.uint8)
wc_url = 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N21W159_Map.tif'
wc_path = os.path.join(RAW, 'worldcover_N21W159.tif')
if not os.path.exists(wc_path):
    print('fetching worldcover_N21W159.tif')
    with open(wc_path, 'wb') as f:
        f.write(urllib.request.urlopen(urllib.request.Request(wc_url, headers=UA), timeout=180).read())
with tifffile.TiffFile(wc_path) as tf:
    p0 = tf.pages[0]
    wsx, wsy, _ = p0.tags['ModelPixelScaleTag'].value
    wlon0, wlat0 = p0.tags['ModelTiepointTag'].value[3:5]
    warr = p0.asarray()
wr = np.clip(((wlat0 - lat) / wsy).astype(np.int32), 0, warr.shape[0] - 1)
wc_i = np.clip(((lon - wlon0) / wsx).astype(np.int32), 0, warr.shape[1] - 1)
wc = warr[wr, wc_i]
cls[(wc == 10) | (wc == 95)] = 5                 # satellite tree canopy
cls[wc == 20] = 6                                # shrubland
cls[(wc == 30) & (dem > 12)] = 6                 # dry hillside grass/scrub (Diamond Head slopes)
cls[(wc == 30) & (dem <= 12)] = 1                # lowland grass
cls[wc == 60] = 7                                # bare rock / volcanic tuff
# OSM parks fill open grass without erasing real satellite tree groves inside parks
park_m = np.zeros((nz, nx), bool)
for r in green: fill(park_m, r, True)
cls[park_m & (cls != 5)] = 1
for r in woodp: fill(cls, r, 5)
for r in scrubp: fill(cls, r, 6)
for r in golf: fill(cls, r, 3)
for r in sandp: fill(cls, r, 2)
for ct in courts:
    p = ct['p']
    fill(cls, list(zip(p[0::2], p[1::2])) + [(p[0], p[1])], 4)
# expose volcanic tuff rock on very steep crater walls & cliffs (Diamond Head rim)
gy, gx = np.gradient(dem, CELL)
steep = np.hypot(gx, gy) > 0.52
cls[steep & (dem > 25) & (cls != 5)] = 7
cls[wet] = 0
print('land cover pct -> urban:%.1f park:%.1f sand:%.1f golf:%.1f wood:%.1f scrub:%.1f rock:%.1f' % tuple(
    (cls[~wet] == k).mean() * 100 for k in (0, 1, 2, 3, 5, 6, 7)))

zones.sort(key=lambda z: z['a'])
zones = [{'n': z['n'], 'k': z['k'], 'p': z['p']} for z in zones if z['a'] > 100]
sx, sz = proj(21.2775, -157.8280)                 # Kalakaua Ave in central Waikiki
out = {
    'attribution': 'Map data (c) OpenStreetMap contributors (ODbL). Elevation: Mapzen/AWS. Land cover: ESA WorldCover (CC-BY 4.0).',
    'theta': THETA_DEG,
    'startHint': [r1(sx), r1(sz)],
    'bounds': [r1(x0), r1(z0), r1(x1), r1(z1)],
    'grid': {'x0': r1(gx0), 'z0': r1(gz0), 'cell': CELL, 'nx': nx, 'nz': nz,
             'h': [int(round(v * 10)) for v in h.ravel()], 'c': ''.join(str(int(v)) for v in cls.ravel())},
    'roads': roads, 'buildings': buildings, 'fuel': fuel, 'courts': courts, 'zones': zones,
}
dst = os.path.join(ROOT, 'public', 'data', 'honolulu.json')
os.makedirs(os.path.dirname(dst), exist_ok=True)
with open(dst, 'w') as f: json.dump(out, f, separators=(',', ':'))
named = sorted({r['n'] for r in roads if r['n']})
print(f"{len(roads)} roads ({len(named)} names, {sum(1 for r in roads if r.get('b'))} bridges), {len(buildings)} buildings ({sum(1 for b in buildings if b['h'])} with height), "
      f"{len(fuel)} gas stations, {len(courts)} courts, {len(zones)} named zones, grid {nx}x{nz}")
print('wrote', dst, '%.1f MB' % (os.path.getsize(dst) / 1e6))
