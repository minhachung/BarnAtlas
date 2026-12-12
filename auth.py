"""BarnAtlas accounts: password hashing, session tokens, input rules and a small rate limiter.

Standard library only. Nothing here touches the database or HTTP; server.py does that.
"""
import hashlib
import hmac
import re
import secrets
import threading
import time

USERNAME_PATTERN = re.compile(r'[A-Za-z0-9_.-]{3,24}')
USERNAME_RULE = 'Username must be 3–24 characters: letters, numbers, underscore, dot or hyphen'
PASSWORD_MIN, PASSWORD_MAX = 8, 128
PASSWORD_RULE = f'Password must be {PASSWORD_MIN}–{PASSWORD_MAX} characters'
SESSION_DAYS = 30
SESSION_SECONDS = SESSION_DAYS * 24 * 60 * 60
SESSION_COOKIE = 'barnatlas_session'

SALT_BYTES = 16
KEY_BYTES = 32
SCRYPT = {'n': 2 ** 14, 'r': 8, 'p': 1}
PBKDF2_ITERATIONS = 600_000  # fallback for Python builds without scrypt


def clean_username(value):
    """Return the trimmed username or raise ValueError with a message safe to show the user."""
    if not isinstance(value, str) or not USERNAME_PATTERN.fullmatch(value.strip()):
        raise ValueError(USERNAME_RULE)
    return value.strip()


def check_password(value):
    """Return the password unchanged if it meets the length rule, else raise ValueError."""
    if not isinstance(value, str) or not PASSWORD_MIN <= len(value) <= PASSWORD_MAX:
        raise ValueError(PASSWORD_RULE)
    return value


def _derive(algorithm, password, salt, params):
    secret = password.encode('utf-8')
    if algorithm == 'scrypt':
        n, r, p = params
        return hashlib.scrypt(secret, salt=salt, n=n, r=r, p=p, dklen=KEY_BYTES)
    if algorithm == 'pbkdf2':
        return hashlib.pbkdf2_hmac('sha256', secret, salt, params[0], dklen=KEY_BYTES)
    raise ValueError('unknown algorithm')


def hash_password(password):
    """Salted one-way hash, stored as `algorithm$params$salt$key` so the settings can change later."""
    salt = secrets.token_bytes(SALT_BYTES)
    if hasattr(hashlib, 'scrypt'):
        algorithm, params = 'scrypt', (SCRYPT['n'], SCRYPT['r'], SCRYPT['p'])
    else:
        algorithm, params = 'pbkdf2', (PBKDF2_ITERATIONS,)
    key = _derive(algorithm, password, salt, params)
    return '$'.join([algorithm, ','.join(map(str, params)), salt.hex(), key.hex()])


def verify_password(password, stored):
    """True only if `password` matches the stored hash. Malformed hashes simply fail."""
    try:
        algorithm, params, salt_hex, key_hex = stored.split('$')
        expected = bytes.fromhex(key_hex)
        actual = _derive(algorithm, password, bytes.fromhex(salt_hex), tuple(int(x) for x in params.split(',')))
    except (ValueError, AttributeError, TypeError):
        return False
    return hmac.compare_digest(actual, expected)


# Checked when a login names an unknown user, so that case takes as long as a wrong password.
DUMMY_HASH = hash_password(secrets.token_urlsafe(16))


def new_token():
    return secrets.token_urlsafe(32)


def token_hash(token):
    """Sessions are stored by hash, so a leaked database cannot be used to log in."""
    return hashlib.sha256(token.encode('utf-8')).hexdigest()


MAX_TRACKED_KEYS = 10_000  # beyond this many distinct callers in one window, refuse rather than grow


class RateLimiter:
    """Allow at most `limit` attempts per key in any `window_seconds`. In-memory, per process."""

    def __init__(self, limit, window_seconds, clock=time.monotonic, max_keys=MAX_TRACKED_KEYS):
        self._limit, self._window, self._clock, self._max_keys = limit, window_seconds, clock, max_keys
        self._attempts = {}
        self._lock = threading.Lock()

    def _drop_expired(self, now):
        self._attempts = {k: v for k, v in self._attempts.items() if v and now - v[-1] < self._window}

    def allow(self, key):
        now = self._clock()
        with self._lock:
            if key not in self._attempts and len(self._attempts) >= self._max_keys:
                self._drop_expired(now)
                if len(self._attempts) >= self._max_keys:
                    return False
            recent = [t for t in self._attempts.get(key, ()) if now - t < self._window]
            allowed = len(recent) < self._limit
            self._attempts[key] = recent + [now] if allowed else recent
            return allowed
