import json, tempfile, threading, unittest, urllib.request, urllib.error
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import server
from http.server import ThreadingHTTPServer

class APITest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp=tempfile.TemporaryDirectory()
        server.DB_PATH=Path(cls.tmp.name)/'barnatlas-test.sqlite3'
        server.init_db()
        cls.http=ThreadingHTTPServer(('127.0.0.1',0),server.Handler)
        cls.base=f'http://127.0.0.1:{cls.http.server_address[1]}'
        cls.thread=threading.Thread(target=cls.http.serve_forever,daemon=True);cls.thread.start()
        cls.cookie=None
        req=urllib.request.Request(cls.base+'/api/signup',data=json.dumps(dict(username='test_player',password='five-hole-2026')).encode(),method='POST',headers={'Content-Type':'application/json'})
        with urllib.request.urlopen(req,timeout=5) as resp: cls.cookie=resp.headers['Set-Cookie'].split(';')[0]

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown();cls.http.server_close();cls.thread.join(timeout=2);cls.tmp.cleanup()

    def request(self,path,method='GET',body=None):
        data=json.dumps(body).encode() if body is not None else None
        req=urllib.request.Request(self.base+path,data=data,method=method)
        if data:req.add_header('Content-Type','application/json')
        if self.cookie:req.add_header('Cookie',self.cookie)
        with urllib.request.urlopen(req,timeout=5) as resp:
            return json.loads(resp.read()),resp.status

    def test_01_initial_directory(self):
        r,_=self.request('/api/rinks')
        self.assertEqual(r['count'],24)
        self.assertEqual(len(r['rinks']),24)
        st,_=self.request('/api/stats')
        self.assertEqual(st['states'],14)
        self.assertEqual(st['reviews'],0)

    def test_02_review_and_amenities(self):
        r,_=self.request('/api/rinks/starter-1/reviews','POST',dict(stars=5,ice=4,locker=2,atmosphere=5,body='Ice was great. Locker room small.'))
        self.assertTrue(r['ok'])
        data,_=self.request('/api/rinks/starter-1')
        self.assertEqual(data['rating'],5.0)
        self.assertEqual(data['review_count'],1)
        self.request('/api/rinks/starter-1/amenities','POST',dict(amenity='womens_locker',value='yes'))
        updated,_=self.request('/api/rinks/starter-1')
        self.assertEqual(updated['amenities']['womens_locker']['value'],'yes')
        self.request('/api/rinks/starter-1/amenities','POST',dict(amenity='parking',value='free_easy'))
        self.request('/api/rinks/starter-1/amenities','POST',dict(amenity='coldness',value='5'))
        result,_=self.request('/api/rinks')
        row=next(x for x in result['rinks'] if x['id']=='starter-1')
        self.assertEqual(row['amenitySummary']['womens_locker'],'yes')
        self.assertEqual(row['amenitySummary']['parking'],'free_easy')
        self.assertEqual(row['amenitySummary']['coldness'],5.0)

    def test_03_comments_hotel_visits(self):
        self.request('/api/rinks/starter-2/comments','POST',dict(body='Is there bus parking?'))
        comments,_=self.request('/api/rinks/starter-2/comments')
        self.assertEqual(len(comments['comments']),1)
        hotel,_=self.request('/api/rinks/starter-2/hotels','POST',dict(name='Sample Team Hotel',lat=33.839,lon=-117.918))
        hid=hotel['id']
        self.request('/api/hotels/'+hid+'/reviews','POST',dict(stars=4,body='Good for team arrivals.'))
        rv,_=self.request('/api/hotels/'+hid+'/reviews')
        self.assertEqual(rv['reviews'][0]['stars'],4)
        hotel_list,_=self.request('/api/rinks/starter-2/hotels')
        self.assertEqual(hotel_list['hotels'][0]['name'],'Sample Team Hotel')
        self.request('/api/visits','POST',dict(rink_id='starter-2',date='2026-11-15',visit_type='Tournament',memory='Loved this barn'))
        passport,_=self.request('/api/passport')
        self.assertEqual(len(passport['visits']),1)
        self.assertEqual(passport['visits'][0]['name'],'Anaheim ICE')

    def test_04_profile_and_new_rink(self):
        body=dict(handle='barnhero',age_group='18–24',gender='Woman',teams='Duke',position='Forward',shoots='Right',bio='Let us play.',private=True)
        self.request('/api/profile','POST',body)
        profile,_=self.request('/api/profile')
        self.assertEqual(profile['handle'],'barnhero')
        self.assertEqual(profile['private'],1)
        obj,status=self.request('/api/rinks','POST',dict(name='Test Practice Center',city='Durham',state='NC',lat=36.001,lon=-78.9))
        self.assertEqual(status,201)
        rink,_=self.request('/api/rinks/'+obj['id'])
        self.assertEqual(rink['name'],'Test Practice Center')

    def test_05_invalid_rating_rejected(self):
        with self.assertRaises(urllib.error.HTTPError) as ex:
            self.request('/api/rinks/starter-1/reviews','POST',dict(stars=50,ice=4,locker=4,atmosphere=4,body='Bad rating'))
        self.assertEqual(ex.exception.code,400)

    def test_06_activity_feed_respects_privacy(self):
        hidden,_=self.request('/api/community')
        self.assertEqual(hidden['activity'],[])
        self.request('/api/profile','POST',dict(handle='barnhero',age_group='',gender='',teams='',position='',shoots='',bio='',private=False))
        visible,_=self.request('/api/community')
        self.assertGreaterEqual(len(visible['activity']),2)
        self.assertTrue(any(x['type']=='review' for x in visible['activity']))
        self.assertTrue(any(x['type']=='discussion' for x in visible['activity']))

if __name__=='__main__': unittest.main()
