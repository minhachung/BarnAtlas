#!/usr/bin/env python3
"""BarnAtlas API with accounts. Python standard library only. See SETUP.md before public deployment."""
import json, os, re, sqlite3, time, uuid, math, threading
from pathlib import Path
from contextlib import contextmanager
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs, quote
from urllib.request import Request, urlopen
from http.cookies import SimpleCookie, CookieError

import accounts
import auth

ROOT = Path(__file__).resolve().parent
WEB = ROOT / 'web'
DATA = ROOT / 'data'
DB_PATH = Path(os.environ.get('BARNATLAS_DB', str(DATA / 'barnatlas.sqlite3')))
AUTH_ATTEMPTS, AUTH_WINDOW_SECONDS = 10, 300  # sign-up / log-in attempts allowed per address
AUTH_LIMITER = auth.RateLimiter(AUTH_ATTEMPTS, AUTH_WINDOW_SECONDS)
TRUST_PROXY = os.environ.get('BARNATLAS_TRUST_PROXY') == '1'  # set only behind a reverse proxy you control
LOCK = threading.RLock()
AMENITIES = ('womens_locker','parking','water','food','pro_shop','sharpening','coldness')


@contextmanager
def get_db():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute('PRAGMA foreign_keys=ON')
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def now():
    return time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())


def init_db():
    DATA.mkdir(parents=True,exist_ok=True)
    DB_PATH.parent.mkdir(parents=True,exist_ok=True)
    with get_db() as db:
        db.executescript('''
        CREATE TABLE IF NOT EXISTS rinks (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT NOT NULL DEFAULT '',
            state TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '',
            lat REAL NOT NULL, lon REAL NOT NULL, website TEXT NOT NULL DEFAULT '',
            source TEXT NOT NULL DEFAULT 'community', source_id TEXT, updated_at TEXT NOT NULL DEFAULT '',
            UNIQUE(source, source_id));
        CREATE INDEX IF NOT EXISTS idx_rink_state ON rinks(state);
        CREATE INDEX IF NOT EXISTS idx_rink_location ON rinks(lat,lon);
        CREATE TABLE IF NOT EXISTS profile (
            id TEXT PRIMARY KEY, handle TEXT NOT NULL, age_group TEXT NOT NULL DEFAULT '',
            gender TEXT NOT NULL DEFAULT '', teams TEXT NOT NULL DEFAULT '',
            position TEXT NOT NULL DEFAULT '', shoots TEXT NOT NULL DEFAULT '',
            bio TEXT NOT NULL DEFAULT '', private INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS reviews (
            id TEXT PRIMARY KEY, rink_id TEXT NOT NULL REFERENCES rinks(id),
            user_id TEXT NOT NULL, stars INTEGER NOT NULL CHECK(stars BETWEEN 1 AND 5),
            ice INTEGER NOT NULL CHECK(ice BETWEEN 1 AND 5),
            locker INTEGER NOT NULL CHECK(locker BETWEEN 1 AND 5),
            atmosphere INTEGER NOT NULL CHECK(atmosphere BETWEEN 1 AND 5),
            body TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS comments (
            id TEXT PRIMARY KEY, rink_id TEXT NOT NULL REFERENCES rinks(id),
            user_id TEXT NOT NULL, parent_id TEXT, body TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS visits (
            id TEXT PRIMARY KEY, rink_id TEXT NOT NULL REFERENCES rinks(id),
            user_id TEXT NOT NULL, date TEXT NOT NULL, visit_type TEXT NOT NULL,
            memory TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS amenity_votes (
            rink_id TEXT NOT NULL REFERENCES rinks(id), user_id TEXT NOT NULL,
            amenity TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL,
            PRIMARY KEY (rink_id, user_id, amenity));
        CREATE TABLE IF NOT EXISTS hotels (
            id TEXT PRIMARY KEY, rink_id TEXT NOT NULL REFERENCES rinks(id),
            name TEXT NOT NULL, lat REAL, lon REAL, address TEXT NOT NULL DEFAULT '',
            source TEXT NOT NULL DEFAULT 'community', source_id TEXT,
            UNIQUE(rink_id, source, source_id));
        CREATE TABLE IF NOT EXISTS hotel_reviews (
            id TEXT PRIMARY KEY, rink_id TEXT NOT NULL REFERENCES rinks(id),
            hotel_id TEXT NOT NULL REFERENCES hotels(id), user_id TEXT NOT NULL,
            stars INTEGER NOT NULL CHECK(stars BETWEEN 1 AND 5),
            body TEXT NOT NULL, created_at TEXT NOT NULL);
        ''')
        db.executescript(accounts.SCHEMA)
        if db.execute('SELECT COUNT(*) FROM rinks').fetchone()[0] == 0:
            seeds = json.loads((DATA / 'starter_rinks.json').read_text())
            for i, rink in enumerate(seeds):
                db.execute('INSERT INTO rinks (id,name,city,state,lat,lon,source,source_id,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
                           ('starter-'+str(i+1),rink['name'],rink['city'],rink['state'],rink['lat'],rink['lon'],'starter',str(i+1),now()))


def rink_items(db, user_id=''):
    items = [dict(x) for x in db.execute('''
        SELECT r.*, ROUND(AVG(v.stars),1) AS rating, COUNT(v.id) AS review_count,
        (SELECT COUNT(*) FROM visits WHERE rink_id=r.id AND user_id=?) AS visit_count,
        (SELECT COUNT(*) FROM hotels WHERE rink_id=r.id) AS hotel_count
        FROM rinks r LEFT JOIN reviews v ON v.rink_id=r.id
        GROUP BY r.id ORDER BY r.name COLLATE NOCASE''',(user_id,)).fetchall()]
    # Precompute filters from community reports; unknown is never treated as yes.
    votes = {}
    for x in db.execute('SELECT rink_id,amenity,value,COUNT(*) n FROM amenity_votes GROUP BY rink_id,amenity,value'):
        votes.setdefault(x['rink_id'],{}).setdefault(x['amenity'],{})[x['value']] = x['n']
    for rink in items:
        summary = {}
        for amenity, tally in votes.get(rink['id'],{}).items():
            if amenity == 'coldness':
                summary[amenity]=round(sum(int(k)*v for k,v in tally.items())/sum(tally.values()),1) if tally else None
                continue
            if amenity == 'parking':
                vals=sorted(tally.items(),key=lambda kv:-kv[1])
                summary[amenity]=vals[0][0] if vals and (len(vals)==1 or vals[0][1]>vals[1][1]) else None
                continue
            yes,no=tally.get('yes',0),tally.get('no',0)
            summary[amenity]='yes' if yes>no else 'no' if no>yes else None
        rink['amenitySummary'] = summary
    return items


def get_amenities(db, rink_id):
    output = {x:{'value':None,'votes':0,'yes':0,'no':0} for x in AMENITIES}
    for row in db.execute('SELECT amenity,value,COUNT(*) n FROM amenity_votes WHERE rink_id=? GROUP BY amenity,value', (rink_id,)):
        field=row['amenity']; count=row['n']; val=row['value']
        if field not in output: continue
        output[field]['votes'] += count
        if val=='yes': output[field]['yes'] += count
        elif val=='no': output[field]['no'] += count
        elif field=='coldness': output[field].setdefault('answers',[]).extend([int(val)]*count)
    for k, v in output.items():
        if k=='coldness':
            if v.get('answers'): v['value']=round(sum(v['answers'])/len(v['answers']),1)
            v.pop('answers',None)
        elif k=='parking':
            rows=db.execute('SELECT value,COUNT(*) n FROM amenity_votes WHERE rink_id=? AND amenity=? GROUP BY value ORDER BY n DESC',(rink_id,'parking')).fetchall()
            if rows and (len(rows)==1 or rows[0]['n']>rows[1]['n']):v['value']=rows[0]['value']
        elif v['yes']>v['no']: v['value']='yes'
        elif v['no']>v['yes']: v['value']='no'
    return output


def dist_km(a,b,c,d):
    p1,p2=math.radians(a),math.radians(c)
    dp,dl=math.radians(c-a),math.radians(d-b)
    x=math.sin(dp/2)**2+math.cos(p1)*math.cos(p2)*math.sin(dl/2)**2
    return 6371*2*math.atan2(math.sqrt(x),math.sqrt(1-x))


def nearby_hotels(db, rink_id):
    rink=db.execute('SELECT * FROM rinks WHERE id=?',(rink_id,)).fetchone()
    if not rink: return []
    rows=db.execute('''SELECT h.*, ROUND(AVG(v.stars),1) rating, COUNT(v.id) review_count
       FROM hotels h LEFT JOIN hotel_reviews v ON h.id=v.hotel_id
       WHERE h.rink_id=? GROUP BY h.id ORDER BY h.name''',(rink_id,)).fetchall()
    hotels=[]
    for r in rows:
        obj=dict(r)
        obj['distance_km']=round(dist_km(rink['lat'],rink['lon'],r['lat'],r['lon']),1) if r['lat'] is not None else None
        hotels.append(obj)
    return sorted(hotels, key=lambda x:x['distance_km'] if x['distance_km'] is not None else 999)


def import_hotels_for_rink(rink_id):
    """Optional live OSM lookup; do not hammer public Overpass. Always caches in SQLite."""
    with get_db() as db:
        rink=db.execute('SELECT * FROM rinks WHERE id=?',(rink_id,)).fetchone()
        if not rink: return []
        known=db.execute("SELECT COUNT(*) FROM hotels WHERE rink_id=? AND source='osm'",(rink_id,)).fetchone()[0]
        if known: return nearby_hotels(db,rink_id)
        lat,lon=rink['lat'],rink['lon']
    # 7 km radius, strictly on-demand and low-volume demo usage only.
    query=f'[out:json][timeout:25];nwr["tourism"="hotel"](around:7000,{lat},{lon});out center tags 100;'
    url='https://overpass.kumi.systems/api/interpreter?data='+quote(query)
    req=Request(url,headers={'User-Agent':'BarnAtlas/0.1 (prototype; contact: maintainer)', 'Accept':'application/json'})
    try:
        with urlopen(req,timeout=30) as resp:
            data=json.load(resp)
    except Exception:
        return []
    with get_db() as db:
        for x in data.get('elements',[]):
            tags=x.get('tags') or {}
            name=tags.get('name','').strip()
            loc=x.get('center',x)
            if not name or 'lat' not in loc or 'lon' not in loc: continue
            source_id=f'{x["type"]}/{x["id"]}'
            db.execute('INSERT OR IGNORE INTO hotels (id,rink_id,name,lat,lon,address,source,source_id) VALUES (?,?,?,?,?,?,?,?)',
                       ('osmhotel-'+str(x['type'])+'-'+str(x['id'])+'-'+rink_id,rink_id,name,loc['lat'],loc['lon'],
                        tags.get('addr:street',''),'osm',source_id))
        return nearby_hotels(db,rink_id)


class APIError(Exception):
    def __init__(self, status, message): super().__init__(message); self.status=status


def clean_string(obj,key,maxlen=1000,required=False):
    v=obj.get(key,'')
    if not isinstance(v,str): raise APIError(400,f'{key} must be a string')
    v=v.strip()
    if required and not v: raise APIError(400,f'{key} is required')
    if len(v)>maxlen: raise APIError(400,f'{key} too long')
    return v


def number_in(obj,key,lo,hi):
    try: x=int(obj.get(key))
    except Exception: raise APIError(400,f'{key} must be a number')
    if x<lo or x>hi: raise APIError(400,f'{key} out of range')
    return x


def safeid(): return uuid.uuid4().hex


PRIVATE_HANDLE = 'Private player'
AUTHOR_HANDLE = f"CASE WHEN p.private=1 THEN '{PRIVATE_HANDLE}' ELSE p.handle END AS handle"  # constant SQL, no user input


def public_rows(rows):
    """Rows as dicts without the internal account id."""
    return [{k:v for k,v in dict(row).items() if k!='user_id'} for row in rows]


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt,*args):
        if not self.path.startswith('/api'): return
        super().log_message(fmt,*args)

    def send_json(self,obj,status=200,cookie=None):
        body=json.dumps(obj,ensure_ascii=False,allow_nan=False).encode()
        self.send_response(status)
        if cookie: self.send_header('Set-Cookie',cookie)
        self.send_header('Content-Type','application/json; charset=utf-8')
        self.send_header('Content-Length',str(len(body)))
        self.send_header('Cache-Control','no-store')
        self.send_security_headers()
        self.end_headers(); self.wfile.write(body)

    def send_security_headers(self):
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('X-Frame-Options','DENY')  # no other site may embed BarnAtlas (clickjacking)
        self.send_header('Referrer-Policy','same-origin')

    def send_asset(self,path):
        file=WEB / (path or 'index.html')
        if not file.resolve().is_relative_to(WEB.resolve()) or not file.is_file():
            return self.send_error(404)
        types={'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.json':'application/json'}
        body=file.read_bytes()
        self.send_response(200); self.send_header('Content-Type',types.get(file.suffix,'application/octet-stream'))
        self.send_header('Content-Length',str(len(body)))
        self.send_header('Cache-Control','no-cache')  # always revalidate so edits to web/ show up on reload
        self.send_security_headers()
        self.end_headers(); self.wfile.write(body)

    def session_token(self):
        try: morsel=SimpleCookie(self.headers.get('Cookie','')).get(auth.SESSION_COOKIE)
        except CookieError: return None
        return morsel.value if morsel else None

    def current_user(self):
        token=self.session_token()
        if not token: return None
        with get_db() as db: return accounts.user_for_token(db,token)

    def require_user(self):
        user=self.current_user()
        if user is None: raise APIError(401,'Log in or create an account to do that')
        return user

    def session_cookie(self,token,max_age=auth.SESSION_SECONDS):
        secure='; Secure' if self.headers.get('X-Forwarded-Proto','').split(',')[0].strip()=='https' else ''
        return f'{auth.SESSION_COOKIE}={token}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Lax{secure}'

    def client_address_key(self):
        forwarded=self.headers.get('X-Forwarded-For','') if TRUST_PROXY else ''
        # Proxies append the real caller on the right; anything further left is whatever the caller typed.
        return forwarded.split(',')[-1].strip() or self.client_address[0]

    def check_same_site(self):
        """Refuse writes sent by another website or as a plain form (cross-site request forgery)."""
        origin=self.headers.get('Origin')
        if origin and urlparse(origin).netloc!=self.headers.get('Host',''): raise APIError(403,'Cross-site requests are not allowed')
        if not self.headers.get('Content-Type','').lower().startswith('application/json'): raise APIError(415,'Send JSON')

    def route_account(self,path,obj,timestamp):
        """Sign-up, log-in, log-out and account deletion. Returns True when it handled the request."""
        if path in ('/api/signup','/api/login') and not AUTH_LIMITER.allow(self.client_address_key()):
            raise APIError(429,'Too many attempts. Wait a few minutes and try again.')
        if path=='/api/signup':
            try: username=auth.clean_username(obj.get('username')); password=auth.check_password(obj.get('password'))
            except ValueError as e: raise APIError(400,str(e))
            with get_db() as db:
                try: user=accounts.create_user(db,username,password,timestamp)
                except accounts.NameTaken: raise APIError(409,'That username is taken')
                token=accounts.open_session(db,user['id'])
            self.send_json({'user':{'username':user['username']}},201,self.session_cookie(token)); return True
        if path=='/api/login':
            with get_db() as db:
                user=accounts.check_login(db,obj.get('username'),obj.get('password'))
                if user is None: raise APIError(401,'Wrong username or password')
                token=accounts.open_session(db,user['id'])
            self.send_json({'user':{'username':user['username']}},200,self.session_cookie(token)); return True
        if path=='/api/logout':
            with get_db() as db: accounts.close_session(db,self.session_token())
            self.send_json({'ok':True},200,self.session_cookie('',0)); return True
        if path=='/api/account/delete':
            user=self.require_user()
            if not AUTH_LIMITER.allow('delete:'+user['id']): raise APIError(429,'Too many attempts. Wait a few minutes and try again.')
            with get_db() as db:
                if not accounts.password_matches(db,user['id'],obj.get('password')): raise APIError(401,'Wrong password')
                accounts.delete_user(db,user['id'])
            self.send_json({'ok':True},200,self.session_cookie('',0)); return True
        return False

    def read_json(self):
        try:
            length=int(self.headers.get('Content-Length','0'))
            if length<1 or length>50000: raise APIError(400,'Body missing or too large')
            obj=json.loads(self.rfile.read(length))
            if not isinstance(obj,dict): raise ValueError('object expected')
            return obj
        except (ValueError,json.JSONDecodeError): raise APIError(400,'Invalid JSON object')

    def do_GET(self):
        try: self.route_get()
        except APIError as e: self.send_json({'error':str(e)},e.status)
        except Exception as e: print('ERROR',e); self.send_json({'error':'Internal server error'},500)

    def route_get(self):
        p=urlparse(self.path); path=p.path
        qs=parse_qs(p.query)
        if path=='/api/me':
            user=self.current_user()
            self.send_json({'user':{'username':user['username']} if user else None}); return
        if path=='/api/rinks':
            user=self.current_user()
            with get_db() as db: self.send_json({'rinks':rink_items(db,user['id'] if user else ''),'count':db.execute('SELECT COUNT(*) FROM rinks').fetchone()[0]})
            return
        if path=='/api/stats':
            with get_db() as db:
                self.send_json({'rinks':db.execute('SELECT COUNT(*) FROM rinks').fetchone()[0],
                                'reviews':db.execute('SELECT COUNT(*) FROM reviews').fetchone()[0],
                                'visits':db.execute('SELECT COUNT(*) FROM visits').fetchone()[0],
                                'states':db.execute('SELECT COUNT(DISTINCT state) FROM rinks').fetchone()[0],
                                'sources':[dict(x) for x in db.execute('SELECT source, COUNT(*) count FROM rinks GROUP BY source')],
                                'coverage':'Community/open-data directory. No guarantee of every U.S. rink.'})
            return
        if path=='/api/community':
            with get_db() as db:
                rows=db.execute('''SELECT 'review' AS type, v.rink_id, r.name, p.handle, v.body,
                                   v.stars, v.created_at
                    FROM reviews v JOIN rinks r ON r.id=v.rink_id
                    JOIN profile p ON p.id=v.user_id WHERE p.private=0
                    UNION ALL
                    SELECT 'discussion', c.rink_id, r.name, p.handle, c.body,
                           NULL, c.created_at
                    FROM comments c JOIN rinks r ON r.id=c.rink_id
                    JOIN profile p ON p.id=c.user_id WHERE p.private=0
                    ORDER BY created_at DESC LIMIT 12''').fetchall()
                self.send_json({'activity':[dict(x) for x in rows]})
            return
        if path=='/api/profile':
            user=self.require_user()
            with get_db() as db:
                row=dict(db.execute('SELECT * FROM profile WHERE id=?',(user['id'],)).fetchone())
            self.send_json({k:v for k,v in row.items() if k!='id'}|{'username':user['username']})
            return
        if path=='/api/passport':
            user=self.require_user()
            with get_db() as db:
                self.send_json({'visits':public_rows(db.execute('''SELECT v.*,r.name,r.city,r.state,r.lat,r.lon
                FROM visits v JOIN rinks r ON r.id=v.rink_id WHERE v.user_id=? ORDER BY v.date,v.created_at''',(user['id'],)))})
            return
        m=re.fullmatch(r'/api/rinks/([^/]+)(?:/(reviews|comments|amenities|hotels))?',path)
        if m:
            rid,sub=m.groups()
            with get_db() as db:
                rink=db.execute('SELECT * FROM rinks WHERE id=?',(rid,)).fetchone()
                if rink is None: raise APIError(404,'Rink not found')
                if not sub:
                    obj=dict(rink)
                    x=db.execute('SELECT ROUND(AVG(stars),1) rating, COUNT(*) review_count FROM reviews WHERE rink_id=?',(rid,)).fetchone()
                    obj.update(dict(x))
                    obj['amenities']=get_amenities(db,rid)
                    self.send_json(obj); return
                if sub=='amenities': self.send_json({'amenities':get_amenities(db,rid)}); return
                if sub=='reviews':
                    self.send_json({'reviews':public_rows(db.execute(f'''SELECT v.*,{AUTHOR_HANDLE} FROM reviews v JOIN profile p ON p.id=v.user_id
                         WHERE v.rink_id=? ORDER BY v.created_at DESC''',(rid,)))});return
                if sub=='comments':
                    self.send_json({'comments':public_rows(db.execute(f'''SELECT c.*,{AUTHOR_HANDLE} FROM comments c JOIN profile p ON p.id=c.user_id
                         WHERE c.rink_id=? ORDER BY c.created_at DESC''',(rid,)))});return
                if sub=='hotels':
                    hotels=nearby_hotels(db,rid)
                    if qs.get('load',['0'])[0]=='1' and not hotels:
                        self.require_user()  # the lookup calls an outside service, so it is not open to anonymous callers
                        hotels=import_hotels_for_rink(rid)
                    self.send_json({'hotels':hotels});return
        m=re.fullmatch(r'/api/hotels/([^/]+)/reviews',path)
        if m:
            with get_db() as db:
                self.send_json({'reviews':public_rows(db.execute(f'''SELECT v.*,{AUTHOR_HANDLE} FROM hotel_reviews v
                    JOIN profile p ON p.id=v.user_id WHERE hotel_id=? ORDER BY created_at DESC''',(m[1],)))})
            return
        if path=='/' or not path.startswith('/api/'):
            self.send_asset(path.lstrip('/'));return
        raise APIError(404,'Unknown endpoint')

    def do_POST(self):
        try: self.route_post()
        except APIError as e:self.send_json({'error':str(e)},e.status)
        except Exception as e:print('ERROR',e);self.send_json({'error':'Internal server error'},500)

    def route_post(self):
        path=urlparse(self.path).path; self.check_same_site(); obj=self.read_json(); timestamp=now()
        if self.route_account(path,obj,timestamp): return
        uid=self.require_user()['id']
        if path=='/api/rinks':
            name=clean_string(obj,'name',160,True);city=clean_string(obj,'city',100,True);state=clean_string(obj,'state',2,True).upper()
            try:lat=float(obj['lat']);lon=float(obj['lon'])
            except Exception: raise APIError(400,'Valid lat/lon required')
            if not math.isfinite(lat) or not math.isfinite(lon) or not 18<=lat<=72 or not -180<=lon<=-65:raise APIError(400,'Coordinates outside expected U.S. range')
            rid='community-'+safeid()
            with get_db() as db:
                db.execute('INSERT INTO rinks (id,name,city,state,lat,lon,source,updated_at) VALUES (?,?,?,?,?,?,?,?)',
                           (rid,name,city,state,lat,lon,'community',timestamp))
            return self.send_json({'id':rid},201)
        if path=='/api/profile':
            fields=['handle','age_group','gender','teams','position','shoots','bio']
            vals=[clean_string(obj,f,600 if f=='bio' else 140) for f in fields]
            priv=1 if obj.get('private') else 0
            if not re.fullmatch(r'[A-Za-z0-9_.-]{2,32}',vals[0]): raise APIError(400,'Display name must be 2–32 characters: letters, numbers, underscore, dot or hyphen')
            with get_db() as db:
                if accounts.name_in_use(db,vals[0],uid): raise APIError(409,'That name is taken')
                try: db.execute('''UPDATE profile SET handle=?,age_group=?,gender=?,teams=?,position=?,shoots=?,bio=?,private=? WHERE id=?''',(*vals,priv,uid))
                except sqlite3.IntegrityError: raise APIError(409,'That name is taken')
            return self.send_json({'ok':True})
        if path=='/api/visits':
            rid=clean_string(obj,'rink_id',100,True)
            d=clean_string(obj,'date',10,True)
            try: date.fromisoformat(d)
            except ValueError: raise APIError(400,'Date must be YYYY-MM-DD')
            vt=clean_string(obj,'visit_type',30,True)
            if vt not in ('Game','Practice','Tournament','Watched','Other'): raise APIError(400,'Invalid visit type')
            memory=clean_string(obj,'memory',1200)
            with get_db() as db:
                if not db.execute('SELECT 1 FROM rinks WHERE id=?',(rid,)).fetchone():raise APIError(404,'Rink not found')
                db.execute('INSERT INTO visits VALUES (?,?,?,?,?,?,?)',(safeid(),rid,uid,d,vt,memory,timestamp))
            return self.send_json({'ok':True},201)
        m=re.fullmatch(r'/api/rinks/([^/]+)/(reviews|comments|amenities|hotels)',path)
        if m:
            rid,kind=m.groups()
            with get_db() as db:
                if not db.execute('SELECT 1 FROM rinks WHERE id=?',(rid,)).fetchone():raise APIError(404,'Rink not found')
                if kind=='reviews':
                    v=[number_in(obj,x,1,5) for x in ('stars','ice','locker','atmosphere')]
                    body=clean_string(obj,'body',2500,True)
                    db.execute('INSERT INTO reviews VALUES (?,?,?,?,?,?,?,?,?)',(safeid(),rid,uid,*v,body,timestamp))
                elif kind=='comments':
                    body=clean_string(obj,'body',1200,True)
                    parent=clean_string(obj,'parent_id',60) or None
                    if parent and not db.execute('SELECT 1 FROM comments WHERE id=? AND rink_id=?',(parent,rid)).fetchone(): raise APIError(400,'Invalid parent comment')
                    db.execute('INSERT INTO comments VALUES (?,?,?,?,?,?)',(safeid(),rid,uid,parent,body,timestamp))
                elif kind=='amenities':
                    field=clean_string(obj,'amenity',32,True)
                    val=clean_string(obj,'value',12,True)
                    allowed = ('1','2','3','4','5') if field=='coldness' else ('free_easy','paid','limited','difficult') if field=='parking' else ('yes','no')
                    if field not in AMENITIES or val not in allowed:
                        raise APIError(400,'Invalid amenity or value')
                    db.execute('''INSERT INTO amenity_votes VALUES (?,?,?,?,?)
                      ON CONFLICT(rink_id,user_id,amenity) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at''',
                      (rid,uid,field,val,timestamp))
                elif kind=='hotels':
                    name=clean_string(obj,'name',160,True)
                    try:lat=float(obj['lat']);lon=float(obj['lon'])
                    except (ValueError,KeyError,TypeError):lat=lon=None
                    if lat is not None and (not math.isfinite(lat) or not math.isfinite(lon) or not -90<=lat<=90 or not -180<=lon<=180):raise APIError(400,'Invalid hotel coordinates')
                    hid='hotel-'+safeid()
                    db.execute('INSERT INTO hotels (id,rink_id,name,lat,lon,source) VALUES (?,?,?,?,?,?)',(hid,rid,name,lat,lon,'community'))
                    return self.send_json({'ok':True,'id':hid},201)
            return self.send_json({'ok':True},201)
        m=re.fullmatch(r'/api/hotels/([^/]+)/reviews',path)
        if m:
            hotel_id=m[1]
            stars=number_in(obj,'stars',1,5)
            body=clean_string(obj,'body',1800,True)
            with get_db() as db:
                hotel=db.execute('SELECT * FROM hotels WHERE id=?',(hotel_id,)).fetchone()
                if not hotel:raise APIError(404,'Hotel not found')
                db.execute('INSERT INTO hotel_reviews VALUES (?,?,?,?,?,?,?)',(safeid(),hotel['rink_id'],hotel_id,uid,stars,body,timestamp))
            return self.send_json({'ok':True},201)
        raise APIError(404,'Unknown endpoint')


def main():
    import argparse
    p=argparse.ArgumentParser()
    p.add_argument('--host',default=os.getenv('HOST','127.0.0.1'))
    p.add_argument('--port',type=int,default=int(os.getenv('PORT','8000')))
    args=p.parse_args()
    init_db()
    server=ThreadingHTTPServer((args.host,args.port),Handler)
    print(f'BarnAtlas running: http://{args.host}:{args.port}')
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:server.server_close()

if __name__=='__main__': main()
