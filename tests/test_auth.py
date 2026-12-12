import json, sqlite3, sys, tempfile, threading, unittest, urllib.error, urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import auth
import server

PASSWORD = 'top-shelf-2026'


class PasswordTest(unittest.TestCase):
    def test_hash_is_salted_and_never_contains_the_password(self):
        first, second = auth.hash_password(PASSWORD), auth.hash_password(PASSWORD)
        self.assertNotEqual(first, second)
        self.assertNotIn(PASSWORD, first)

    def test_verify_accepts_the_right_password_only(self):
        stored = auth.hash_password(PASSWORD)
        self.assertTrue(auth.verify_password(PASSWORD, stored))
        self.assertFalse(auth.verify_password(PASSWORD + 'x', stored))

    def test_verify_rejects_malformed_hashes(self):
        for stored in ('', 'plain', 'scrypt$1$2', 'unknown$1$2$3$4$5'):
            self.assertFalse(auth.verify_password(PASSWORD, stored))

    def test_username_rules(self):
        self.assertEqual(auth.clean_username('  Gretzky_99 '), 'Gretzky_99')
        for bad in ('ab', 'has space', 'x' * 25, 'semi;colon', 99, None):
            with self.assertRaises(ValueError):
                auth.clean_username(bad)

    def test_password_rules(self):
        self.assertEqual(auth.check_password(PASSWORD), PASSWORD)
        for bad in ('short', 'x' * 129, 12345678, None):
            with self.assertRaises(ValueError):
                auth.check_password(bad)

    def test_tokens_are_unique_and_stored_hashed(self):
        token = auth.new_token()
        self.assertNotEqual(token, auth.new_token())
        self.assertNotEqual(auth.token_hash(token), token)
        self.assertEqual(auth.token_hash(token), auth.token_hash(token))


class RateLimiterTest(unittest.TestCase):
    def test_blocks_after_the_limit_and_recovers_after_the_window(self):
        clock = [1000.0]
        limiter = auth.RateLimiter(limit=3, window_seconds=60, clock=lambda: clock[0])
        self.assertTrue(all(limiter.allow('1.2.3.4') for _ in range(3)))
        self.assertFalse(limiter.allow('1.2.3.4'))
        self.assertTrue(limiter.allow('5.6.7.8'))
        clock[0] += 61
        self.assertTrue(limiter.allow('1.2.3.4'))

    def test_refuses_new_callers_once_the_table_is_full(self):
        clock = [0.0]
        limiter = auth.RateLimiter(limit=5, window_seconds=60, clock=lambda: clock[0], max_keys=2)
        self.assertTrue(limiter.allow('a')); self.assertTrue(limiter.allow('b'))
        self.assertFalse(limiter.allow('c'))
        self.assertTrue(limiter.allow('a'))
        clock[0] += 61
        self.assertTrue(limiter.allow('c'))



class Client:
    """Tiny HTTP client that keeps its own session cookie, like one browser."""
    def __init__(self, base):
        self.base, self.cookie, self.last_headers = base, None, None

    def call(self, path, method='GET', body=None, headers=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method)
        if data: req.add_header('Content-Type', 'application/json')
        if self.cookie: req.add_header('Cookie', self.cookie)
        for key, value in (headers or {}).items(): req.add_header(key, value)
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                payload, status, self.last_headers = json.loads(resp.read()), resp.status, resp.headers
        except urllib.error.HTTPError as error:
            payload, status, self.last_headers = json.loads(error.read()), error.code, error.headers
        set_cookie = self.last_headers.get('Set-Cookie')
        if set_cookie: self.cookie = set_cookie.split(';')[0]
        return payload, status

    def signup(self, username, password=PASSWORD):
        return self.call('/api/signup', 'POST', {'username': username, 'password': password})


class AccountAPITest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        server.DB_PATH = Path(cls.tmp.name) / 'auth-test.sqlite3'
        server.init_db()
        # A database from before accounts existed: one shared "local-player" with a stamp.
        with server.get_db() as db:
            db.execute("INSERT INTO profile (id,handle,bio) VALUES ('local-player','barntraveler','Legacy bio')")
            db.execute("INSERT INTO visits VALUES ('legacy-visit','starter-1','local-player','2026-01-02','Game','','2026-01-02T00:00:00Z')")
        cls.http = ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
        cls.base = f'http://127.0.0.1:{cls.http.server_address[1]}'
        cls.thread = threading.Thread(target=cls.http.serve_forever, daemon=True); cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown(); cls.http.server_close(); cls.thread.join(timeout=2); cls.tmp.cleanup()

    def setUp(self):
        server.AUTH_LIMITER = auth.RateLimiter(limit=1000, window_seconds=60)

    def test_01_first_account_inherits_the_pre_account_data(self):
        first = Client(self.base)
        payload, status = first.signup('FirstSkater')
        self.assertEqual(status, 201)
        self.assertEqual(payload['user']['username'], 'FirstSkater')
        passport, _ = first.call('/api/passport')
        self.assertEqual([v['id'] for v in passport['visits']], ['legacy-visit'])
        profile, _ = first.call('/api/profile')
        self.assertEqual(profile['handle'], 'FirstSkater')
        self.assertEqual(profile['bio'], 'Legacy bio')
        second = Client(self.base); second.signup('SecondSkater')
        self.assertEqual(second.call('/api/passport')[0]['visits'], [])

    def test_02_session_cookie_is_httponly_and_me_reports_the_user(self):
        client = Client(self.base)
        self.assertEqual(client.call('/api/me')[0], {'user': None})
        client.signup('cookie_check')
        cookie = client.last_headers.get('Set-Cookie')
        self.assertIn('HttpOnly', cookie); self.assertIn('SameSite=Lax', cookie)
        self.assertEqual(client.call('/api/me')[0]['user']['username'], 'cookie_check')

    def test_03_passwords_and_tokens_are_not_stored_in_the_clear(self):
        client = Client(self.base); client.signup('vaultkeeper')
        token = client.cookie.split('=', 1)[1]
        dump = '\n'.join(sqlite3.connect(server.DB_PATH).iterdump())
        self.assertNotIn(PASSWORD, dump)
        self.assertNotIn(token, dump)

    def test_04_signup_validation(self):
        client = Client(self.base)
        self.assertEqual(client.signup('ok_name', 'short')[1], 400)
        self.assertEqual(client.signup('no spaces')[1], 400)
        self.assertEqual(client.signup('twin')[1], 201)
        payload, status = Client(self.base).signup('TWIN')
        self.assertEqual(status, 409)
        self.assertIn('taken', payload['error'])

    def test_05_login_logout(self):
        Client(self.base).signup('returning')
        client = Client(self.base)
        wrong, status = client.call('/api/login', 'POST', {'username': 'returning', 'password': 'not-the-password'})
        self.assertEqual(status, 401)
        missing, status_missing = client.call('/api/login', 'POST', {'username': 'nobody_here', 'password': PASSWORD})
        self.assertEqual((status_missing, missing['error']), (401, wrong['error']))
        payload, status = client.call('/api/login', 'POST', {'username': 'RETURNING', 'password': PASSWORD})
        self.assertEqual((status, payload['user']['username']), (200, 'returning'))
        old_cookie = client.cookie
        self.assertEqual(client.call('/api/logout', 'POST', {})[1], 200)
        client.cookie = old_cookie
        self.assertEqual(client.call('/api/me')[0], {'user': None})

    def test_06_reading_is_public_but_writing_needs_an_account(self):
        anonymous = Client(self.base)
        self.assertEqual(anonymous.call('/api/rinks')[1], 200)
        self.assertEqual(anonymous.call('/api/rinks/starter-1/reviews')[1], 200)
        self.assertEqual(anonymous.call('/api/passport')[1], 401)
        self.assertEqual(anonymous.call('/api/profile')[1], 401)
        writes = [('/api/visits', dict(rink_id='starter-1', date='2026-02-02', visit_type='Game')),
                  ('/api/rinks/starter-1/reviews', dict(stars=5, ice=5, locker=5, atmosphere=5, body='x')),
                  ('/api/rinks/starter-1/comments', dict(body='x')),
                  ('/api/rinks/starter-1/amenities', dict(amenity='water', value='yes')),
                  ('/api/rinks/starter-1/hotels', dict(name='x')),
                  ('/api/rinks', dict(name='x', city='y', state='NC', lat=36, lon=-78)),
                  ('/api/profile', dict(handle='x'))]
        for path, body in writes:
            self.assertEqual(anonymous.call(path, 'POST', body)[1], 401, path)

    def test_07_each_account_has_its_own_passport_profile_and_byline(self):
        ann, bo = Client(self.base), Client(self.base)
        ann.signup('ann_wing'); bo.signup('bo_goalie')
        ann.call('/api/visits', 'POST', dict(rink_id='starter-3', date='2026-03-03', visit_type='Game'))
        self.assertEqual(len(ann.call('/api/passport')[0]['visits']), 1)
        self.assertEqual(bo.call('/api/passport')[0]['visits'], [])
        ann_rinks = {r['id']: r for r in ann.call('/api/rinks')[0]['rinks']}
        bo_rinks = {r['id']: r for r in bo.call('/api/rinks')[0]['rinks']}
        self.assertEqual((ann_rinks['starter-3']['visit_count'], bo_rinks['starter-3']['visit_count']), (1, 0))
        bo.call('/api/rinks/starter-3/reviews', 'POST', dict(stars=4, ice=4, locker=4, atmosphere=4, body='Solid barn'))
        reviews = ann.call('/api/rinks/starter-3/reviews')[0]['reviews']
        self.assertEqual(reviews[0]['handle'], 'bo_goalie')
        self.assertNotIn('user_id', reviews[0])
        taken, status = bo.call('/api/profile', 'POST', dict(handle='Ann_Wing'))
        self.assertEqual(status, 409)
        self.assertEqual(bo.call('/api/profile', 'POST', dict(handle='bo_tender', bio='Glove side'))[1], 200)
        self.assertEqual(ann.call('/api/profile')[0]['handle'], 'ann_wing')

    def test_08_cross_site_and_non_json_posts_are_refused(self):
        client = Client(self.base); client.signup('csrf_target')
        body = dict(rink_id='starter-4', date='2026-04-04', visit_type='Game')
        self.assertEqual(client.call('/api/visits', 'POST', body, {'Origin': 'https://evil.example'})[1], 403)
        self.assertEqual(client.call('/api/visits', 'POST', body, {'Content-Type': 'text/plain'})[1], 415)
        self.assertEqual(client.call('/api/visits', 'POST', body, {'Origin': self.base})[1], 201)

    def test_09_repeated_login_attempts_are_rate_limited(self):
        server.AUTH_LIMITER = auth.RateLimiter(limit=3, window_seconds=60)
        client = Client(self.base)
        statuses = [client.call('/api/login', 'POST', {'username': 'nobody_here', 'password': 'wrong-password'})[1] for _ in range(4)]
        self.assertEqual(statuses, [401, 401, 401, 429])

    def test_10_delete_account_needs_the_password_and_removes_everything(self):
        client = Client(self.base); client.signup('leaving_soon')
        client.call('/api/visits', 'POST', dict(rink_id='starter-5', date='2026-05-05', visit_type='Game'))
        client.call('/api/rinks/starter-5/reviews', 'POST', dict(stars=3, ice=3, locker=3, atmosphere=3, body='Leaving review'))
        self.assertEqual(client.call('/api/account/delete', 'POST', {'password': 'wrong-password'})[1], 401)
        self.assertEqual(client.call('/api/account/delete', 'POST', {'password': PASSWORD})[1], 200)
        self.assertEqual(client.call('/api/me')[0], {'user': None})
        self.assertEqual(client.call('/api/login', 'POST', {'username': 'leaving_soon', 'password': PASSWORD})[1], 401)
        reviews = client.call('/api/rinks/starter-5/reviews')[0]['reviews']
        self.assertFalse(any(r['body'] == 'Leaving review' for r in reviews))
        with server.get_db() as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM visits WHERE rink_id='starter-5'").fetchone()[0], 0)

    def test_11_private_players_are_not_named_on_their_reviews(self):
        client = Client(self.base); client.signup('shy_skater')
        client.call('/api/profile', 'POST', dict(handle='shy_skater', private=True))
        client.call('/api/rinks/starter-6/reviews', 'POST', dict(stars=5, ice=5, locker=5, atmosphere=5, body='Quiet review'))
        reviews = Client(self.base).call('/api/rinks/starter-6/reviews')[0]['reviews']
        self.assertEqual([r['handle'] for r in reviews if r['body'] == 'Quiet review'], ['Private player'])

    def test_12_display_names_must_be_plain_ascii(self):
        client = Client(self.base); client.signup('ascii_only')
        self.assertEqual(client.call('/api/profile', 'POST', dict(handle='аnn_wing'))[1], 400)  # Cyrillic "а"

    def test_13_hotel_lookup_from_outside_services_needs_an_account(self):
        anonymous = Client(self.base)
        self.assertEqual(anonymous.call('/api/rinks/starter-7/hotels')[1], 200)
        self.assertEqual(anonymous.call('/api/rinks/starter-7/hotels?load=1')[1], 401)

    def test_14_delete_account_attempts_are_rate_limited(self):
        client = Client(self.base); client.signup('guess_target')
        server.AUTH_LIMITER = auth.RateLimiter(limit=2, window_seconds=60)
        statuses = [client.call('/api/account/delete', 'POST', {'password': 'wrong-password'})[1] for _ in range(3)]
        self.assertEqual(statuses, [401, 401, 429])

    def test_15_forwarded_address_uses_the_entry_the_proxy_added(self):
        server.TRUST_PROXY = True
        try:
            server.AUTH_LIMITER = auth.RateLimiter(limit=2, window_seconds=60)
            client = Client(self.base)
            attempt = lambda spoof: client.call('/api/login', 'POST', {'username': 'nobody_here', 'password': 'wrong-password'},
                                                {'X-Forwarded-For': f'{spoof}, 203.0.113.9'})[1]
            self.assertEqual([attempt('1.1.1.1'), attempt('2.2.2.2'), attempt('3.3.3.3')], [401, 401, 429])
        finally:
            server.TRUST_PROXY = False

    def test_16_responses_forbid_framing(self):
        client = Client(self.base); client.call('/api/me')
        self.assertEqual(client.last_headers.get('X-Frame-Options'), 'DENY')
        self.assertEqual(client.last_headers.get('X-Content-Type-Options'), 'nosniff')


if __name__ == '__main__':
    unittest.main()
