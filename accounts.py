"""BarnAtlas accounts: the database side. Every function takes an open sqlite3 connection."""
import sqlite3
import time
import uuid

import auth

LEGACY_USER_ID = 'local-player'  # the single shared user from before accounts existed
OWNED_TABLES = ('visits', 'reviews', 'comments', 'amenity_votes', 'hotel_reviews')  # all have a user_id column

SCHEMA = '''
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at REAL NOT NULL);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_profile_handle ON profile(handle COLLATE NOCASE);
'''


class NameTaken(Exception):
    """The username or display name already belongs to someone else."""


def name_in_use(db, name, except_user_id=''):
    """True if `name` is another account's username or display name (case-insensitive)."""
    row = db.execute('''SELECT 1 FROM users WHERE username=? COLLATE NOCASE AND id<>?
                        UNION ALL SELECT 1 FROM profile WHERE handle=? COLLATE NOCASE AND id<>? LIMIT 1''',
                     (name, except_user_id, name, except_user_id)).fetchone()
    return row is not None


def _adopt_legacy_data(db, user_id):
    """Give the first account whatever the shared pre-account user had stamped, reviewed or written."""
    for table in OWNED_TABLES:  # constant table names, never user input
        db.execute(f'UPDATE {table} SET user_id=? WHERE user_id=?', (user_id, LEGACY_USER_ID))
    legacy = db.execute('SELECT * FROM profile WHERE id=?', (LEGACY_USER_ID,)).fetchone()
    if legacy is None:
        return
    db.execute('''UPDATE profile SET age_group=?,gender=?,teams=?,position=?,shoots=?,bio=?,private=? WHERE id=?''',
               (legacy['age_group'], legacy['gender'], legacy['teams'], legacy['position'], legacy['shoots'],
                legacy['bio'], legacy['private'], user_id))
    db.execute('DELETE FROM profile WHERE id=?', (LEGACY_USER_ID,))


def create_user(db, username, password, created_at):
    """Insert the account and its player card; returns the new user row as a dict."""
    is_first = db.execute('SELECT COUNT(*) FROM users').fetchone()[0] == 0
    if name_in_use(db, username, LEGACY_USER_ID):
        raise NameTaken(username)
    user_id = 'user-' + uuid.uuid4().hex
    try:
        db.execute('INSERT INTO users (id,username,password_hash,created_at) VALUES (?,?,?,?)',
                   (user_id, username, auth.hash_password(password), created_at))
    except sqlite3.IntegrityError as error:
        raise NameTaken(username) from error
    if is_first:
        db.execute('UPDATE profile SET handle=? WHERE id=?', ('legacy-' + uuid.uuid4().hex[:8], LEGACY_USER_ID))
    db.execute('INSERT INTO profile (id,handle) VALUES (?,?)', (user_id, username))
    if is_first:
        _adopt_legacy_data(db, user_id)
    return {'id': user_id, 'username': username}


def check_login(db, username, password):
    """Return the user dict when the password matches, else None. Takes similar time either way."""
    row = db.execute('SELECT id,username,password_hash FROM users WHERE username=? COLLATE NOCASE',
                     (username if isinstance(username, str) else '',)).fetchone()
    stored = row['password_hash'] if row else auth.DUMMY_HASH
    matches = auth.verify_password(password if isinstance(password, str) else '', stored)
    return {'id': row['id'], 'username': row['username']} if row and matches else None


def password_matches(db, user_id, password):
    row = db.execute('SELECT password_hash FROM users WHERE id=?', (user_id,)).fetchone()
    return bool(row) and auth.verify_password(password if isinstance(password, str) else '', row['password_hash'])


def open_session(db, user_id):
    """Create a session and return its token (only the hash is stored)."""
    db.execute('DELETE FROM sessions WHERE expires_at<?', (time.time(),))
    token = auth.new_token()
    db.execute('INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)',
               (auth.token_hash(token), user_id, time.time() + auth.SESSION_SECONDS))
    return token


def user_for_token(db, token):
    if not token:
        return None
    row = db.execute('''SELECT u.id,u.username FROM sessions s JOIN users u ON u.id=s.user_id
                        WHERE s.token_hash=? AND s.expires_at>?''', (auth.token_hash(token), time.time())).fetchone()
    return dict(row) if row else None


def close_session(db, token):
    if token:
        db.execute('DELETE FROM sessions WHERE token_hash=?', (auth.token_hash(token),))


def delete_user(db, user_id):
    """Remove the account and everything it wrote."""
    for table in OWNED_TABLES:
        db.execute(f'DELETE FROM {table} WHERE user_id=?', (user_id,))
    db.execute('DELETE FROM profile WHERE id=?', (user_id,))
    db.execute('DELETE FROM sessions WHERE user_id=?', (user_id,))
    db.execute('DELETE FROM users WHERE id=?', (user_id,))
