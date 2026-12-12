#!/usr/bin/env python3
"""Build a U.S. rink directory from OSM state extracts, or a licensed rink CSV.

OSM coverage is community-maintained and NOT a guarantee that every rink is included.

pip install osmium
python scripts/import_us_rinks.py --states NC,MA
python scripts/import_us_rinks.py --all
python scripts/import_us_rinks.py --pbf /path/to/north-carolina.osm.pbf --state NC
python scripts/import_us_rinks.py --csv /path/to/licensed_rinks.csv
"""
import argparse, csv, json, math, os, re, sqlite3, sys, tempfile, time, urllib.request
from pathlib import Path
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
import server

STATES = {'AL':'alabama','AK':'alaska','AZ':'arizona','AR':'arkansas','CA':'california',
'CO':'colorado','CT':'connecticut','DE':'delaware','DC':'district-of-columbia','FL':'florida',
'GA':'georgia','HI':'hawaii','ID':'idaho','IL':'illinois','IN':'indiana','IA':'iowa',
'KS':'kansas','KY':'kentucky','LA':'louisiana','ME':'maine','MD':'maryland',
'MA':'massachusetts','MI':'michigan','MN':'minnesota','MS':'mississippi','MO':'missouri',
'MT':'montana','NE':'nebraska','NV':'nevada','NH':'new-hampshire','NJ':'new-jersey',
'NM':'new-mexico','NY':'new-york','NC':'north-carolina','ND':'north-dakota','OH':'ohio',
'OK':'oklahoma','OR':'oregon','PA':'pennsylvania','RI':'rhode-island','SC':'south-carolina',
'SD':'south-dakota','TN':'tennessee','TX':'texas','UT':'utah','VT':'vermont',
'VA':'virginia','WA':'washington','WV':'west-virginia','WI':'wisconsin','WY':'wyoming'}


def normalized(s):
    return re.sub(r'[^a-z0-9]+','',s.lower().replace('&','and'))


def valid_coord(lat, lon):
    return math.isfinite(lat) and math.isfinite(lon) and -90 <= lat <= 90 and -180 <= lon <= 180


def insert_rink(db, rink):
    name=rink.get('name','').strip()
    if len(name)<3:return 'skipped'
    lat,lon=float(rink['lat']),float(rink['lon'])
    if not valid_coord(lat,lon):return 'skipped'
    source_id=str(rink.get('source_id') or '')
    if source_id:
        existing=db.execute('SELECT id FROM rinks WHERE source=? AND source_id=?',(rink['source'],source_id)).fetchone()
        if existing:
            db.execute('''UPDATE rinks SET name=?,city=?,state=?,address=?,lat=?,lon=?,website=?,updated_at=? WHERE id=?''',
                (name,rink.get('city',''),rink.get('state',''),rink.get('address',''),lat,lon,rink.get('website',''),server.now(),existing['id']))
            return 'updated'
    # Preserve starter rink user-created comments and visits by replacing approximate coordinates.
    candidates=db.execute('SELECT id,name,lat,lon,source FROM rinks WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?',
        (lat-.15,lat+.15,lon-.2,lon+.2)).fetchall()
    for x in candidates:
        if normalized(x['name'])==normalized(name) and server.dist_km(lat,lon,x['lat'],x['lon'])<12:
            if x['source']=='starter':
                db.execute('''UPDATE rinks SET name=?,city=?,state=?,address=?,lat=?,lon=?,website=?,source=?,source_id=?,updated_at=? WHERE id=?''',
                    (name,rink.get('city','') or '',rink['state'],rink.get('address',''),lat,lon,
                     rink.get('website',''),'osm',source_id,server.now(),x['id']))
                return 'verified-starter'
            return 'duplicate'
    rid='osm-'+source_id.replace('/','-') if source_id and rink['source']=='osm' else 'import-'+server.safeid()
    db.execute('INSERT INTO rinks (id,name,city,state,address,lat,lon,website,source,source_id,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        (rid,name,rink.get('city',''),rink.get('state',''),rink.get('address',''),lat,lon,rink.get('website',''),rink['source'],source_id or None,server.now()))
    return 'inserted'


def is_ice(tags):
    sport=tags.get('sport','').split(';')
    leisure=tags.get('leisure','')
    return leisure=='ice_rink' or 'ice_hockey' in sport or 'ice_skating' in sport


def tags_to_rink(tags, lat,lon,osm_id,state):
    name=tags.get('name','').strip()
    if not name or not is_ice(tags):return None
    # Any area named just "rink" is ambiguous; do not invent a venue name.
    city=tags.get('addr:city') or tags.get('is_in:city') or ''
    parts=[tags.get('addr:housenumber',''),tags.get('addr:street','')]
    address=' '.join(p for p in parts if p)
    website=tags.get('website') or tags.get('contact:website') or ''
    if website and not website.startswith(('https://','http://')):website=''
    return dict(name=name,city=city,state=state,address=address,lat=lat,lon=lon,
                source='osm',source_id=osm_id,website=website)


def extract_pbf(path,state):
    try:import osmium
    except ImportError:raise SystemExit('Install the optional PBF reader: python -m pip install osmium')
    class IceHandler(osmium.SimpleHandler):
        def __init__(self): super().__init__();self.rows=[]
        def node(self,n):
            tags=dict(n.tags)
            if not is_ice(tags):return
            if not n.location.valid():return
            rink=tags_to_rink(tags,n.location.lat,n.location.lon,f'node/{n.id}',state)
            if rink:self.rows.append(rink)
        def way(self,w):
            tags=dict(w.tags)
            if not is_ice(tags):return
            loc=[x.location for x in w.nodes if x.location.valid()]
            if not loc:return
            lat=sum(x.lat for x in loc)/len(loc);lon=sum(x.lon for x in loc)/len(loc)
            rink=tags_to_rink(tags,lat,lon,f'way/{w.id}',state)
            if rink:self.rows.append(rink)
    h=IceHandler()
    print('  Scanning',path,flush=True)
    h.apply_file(str(path),locations=True)
    return h.rows


def fetch_state(state,path):
    slug=STATES[state]
    url=f'https://download.geofabrik.de/north-america/us/{slug}-latest.osm.pbf'
    print(f'  Downloading {state}: {url}',flush=True)
    req=urllib.request.Request(url,headers={'User-Agent':'BarnAtlas/0.1 (one-time manual open-data import; operator must set contact)'})
    with urllib.request.urlopen(req,timeout=90) as src, open(path,'wb') as dst:
        size=int(src.headers.get('Content-Length') or 0);total=0;last=time.time()
        while True:
            chunk=src.read(1024*1024)
            if not chunk:break
            dst.write(chunk);total+=len(chunk)
            if time.time()-last>8:
                print(f'  {total/1e6:.0f} MB'+(f' / {size/1e6:.0f} MB' if size else ''),flush=True)
                last=time.time()
    return path


def save_rows(rows):
    stats={'inserted':0,'updated':0,'verified-starter':0,'duplicate':0,'skipped':0}
    with server.get_db() as db:
        for item in rows:
            outcome=insert_rink(db,item)
            stats[outcome]=stats.get(outcome,0)+1
    print('  ',json.dumps(stats),flush=True)
    return stats


def import_csv(path):
    rows=[]
    with open(path,encoding='utf-8-sig',newline='') as f:
        for raw in csv.DictReader(f):
            vals={k.lower().replace(' ','_'):v for k,v in raw.items() if k}
            try:
                lat=float(vals.get('latitude') or vals.get('lat') or '')
                lon=float(vals.get('longitude') or vals.get('lon') or vals.get('lng') or '')
            except ValueError:continue
            if not valid_coord(lat,lon):continue
            rows.append(dict(name=vals.get('name') or vals.get('rink_name') or '',
                city=vals.get('city') or '',state=(vals.get('state') or '').upper(),
                address=vals.get('address') or '',website=vals.get('website') or '',
                lat=lat,lon=lon,source='licensed_csv',source_id=vals.get('source_id') or vals.get('id') or ''))
    print(f'Loaded {len(rows)} geolocated rows from CSV. Confirm your rights to reuse this file.')
    save_rows(rows)


def main():
    parser=argparse.ArgumentParser(description='Import mapped ice rinks into BarnAtlas SQLite.')
    group=parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--states',help='Comma-separated state abbreviations, such as NC,MA,CA')
    group.add_argument('--all',action='store_true',help='Download & process all 50 states plus DC (many GB total)')
    group.add_argument('--pbf',type=Path,help='Import an existing local state .osm.pbf extract')
    group.add_argument('--csv',type=Path,help='Import licensed CSV with name,state,city,latitude,longitude')
    parser.add_argument('--state',help='Two-letter state code when using --pbf')
    parser.add_argument('--force',action='store_true',help='Re-import completed states')
    parser.add_argument('--keep-files',action='store_true',help='Keep downloaded PBF files after processing')
    args=parser.parse_args()
    server.init_db()
    if args.csv:
        import_csv(args.csv);return
    if args.pbf:
        if not args.state or args.state.upper() not in STATES:parser.error('--pbf requires --state XX')
        save_rows(extract_pbf(args.pbf,args.state.upper()));return
    states=list(STATES) if args.all else [v.strip().upper() for v in args.states.split(',')]
    for state in states:
        if state not in STATES:parser.error('Invalid state code: '+state)
    progress_file=server.DATA/'import_progress.json'
    progress=json.loads(progress_file.read_text()) if progress_file.exists() else {}
    for i,state in enumerate(states,1):
        if state in progress and not args.force:
            print(f'[{i}/{len(states)}] {state}: already imported ({progress[state]}). Use --force to refresh.')
            continue
        print(f'[{i}/{len(states)}] {state}',flush=True)
        file=server.DATA/(STATES[state]+'-latest.osm.pbf')
        try:
            if not file.exists():fetch_state(state,file)
            rows=extract_pbf(file,state)
            stats=save_rows(rows)
            progress[state]={'date':datetime.now(timezone.utc).strftime('%Y-%m-%d'), 'entries':len(rows),'stats':stats}
            progress_file.write_text(json.dumps(progress,indent=2))
        except Exception as e:
            print(f'  FAILED: {e}. Skipping this state; retry later.',file=sys.stderr,flush=True)
        finally:
            if not args.keep_files and file.exists():file.unlink()
        if i<len(states):time.sleep(2)
    print('Import complete. Open /api/stats to confirm your coverage.')

if __name__=='__main__':main()
