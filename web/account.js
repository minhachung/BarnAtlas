/* BarnAtlas • account screens: log-in / sign-up dialog, signed-out page gates, delete-account dialog.
   Pure HTML builders plus one form reader; app.js owns state and network calls. */

const USERNAME_HINT = '3–24 characters: letters, numbers, underscore, dot or hyphen.';
const PASSWORD_MIN = 8;

/** Why an action needs an account, shown at the top of the dialog. */
export const ACCOUNT_REASONS = Object.freeze({
  checkin: 'Log in to stamp this barn into your passport.',
  review: 'Log in to post a review under your name.',
  comment: 'Log in to join the discussion.',
  reply: 'Log in to reply.',
  amenity: 'Log in to report what this rink has.',
  'add-hotel': 'Log in to add a team hotel.',
  'hotel-review': 'Log in to review this hotel.',
  'add-rink': 'Log in to add a missing barn.',
});

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function dialog(kicker, title, body) {
  return `<div class="map-modal-backdrop" id="modal-backdrop"><div class="modal auth-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
<div class="modal-header"><div><div class="eyebrow"><span class="dash"></span>${kicker}</div><h2 id="modal-title">${title}</h2></div><button class="modal-close" data-action="dismiss" aria-label="Close dialog">✕</button></div>${body}</div></div>`;
}

/** Log-in / sign-up dialog. `mode` is 'login' or 'signup'; `reason` is an optional line explaining why it opened. */
export function authDialog(mode, reason = '') {
  const isSignup = mode === 'signup';
  const tabs = [['login', 'Log in'], ['signup', 'Create account']]
    .map(([id, label]) => `<button type="button" role="tab" aria-selected="${id === mode}" class="${id === mode ? 'on' : ''}" data-action="auth-mode" data-mode="${id}">${label}</button>`).join('');
  const body = `<div class="auth-tabs" role="tablist">${tabs}</div>
${reason ? `<div class="modal-note">${escapeHtml(reason)}</div>` : ''}
<form id="auth-form" data-mode="${mode}" novalidate>
<div class="form-field"><label for="auth-username">Username</label><input id="auth-username" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required maxlength="24">${isSignup ? `<small class="minor-info">${USERNAME_HINT} This is the name other players see.</small>` : ''}</div>
<div class="form-field"><label for="auth-password">Password</label><input id="auth-password" name="password" type="password" autocomplete="${isSignup ? 'new-password' : 'current-password'}" required maxlength="128">${isSignup ? `<small class="minor-info">At least ${PASSWORD_MIN} characters.</small>` : ''}</div>
${isSignup ? `<div class="form-field"><label for="auth-confirm">Password again</label><input id="auth-confirm" name="confirm" type="password" autocomplete="new-password" required maxlength="128"></div>
<p class="form-helper">There is no password reset yet, so keep your password somewhere safe. Don't use your real full name if you are under 18.</p>` : ''}
<p id="modal-error" class="form-error" role="alert" hidden></p>
<div class="modal-actions"><button type="button" class="ghost-btn" data-action="dismiss">Cancel</button><button type="submit" class="primary-btn">${isSignup ? 'Create my account' : 'Log in'}</button></div>
</form>`;
  return dialog('YOUR BARNATLAS ACCOUNT', isSignup ? 'Start your passport' : 'Welcome back', body);
}

/** Read and check the auth form. Returns `{ username, password }` or throws an Error with a message for the user. */
export function readAuthForm(form) {
  const data = Object.fromEntries(new FormData(form).entries());
  const username = String(data.username ?? '').trim(), password = String(data.password ?? '');
  if (!username || !password) throw new Error('Enter a username and a password.');
  if (form.dataset.mode === 'signup') {
    if (password.length < PASSWORD_MIN) throw new Error(`Password must be at least ${PASSWORD_MIN} characters.`);
    if (password !== data.confirm) throw new Error('The two passwords do not match.');
  }
  return { username, password };
}

export function deleteDialog(username) {
  const body = `<form id="delete-form">
<div class="modal-note">This permanently removes @${escapeHtml(username)}: your stamps, reviews, comments, amenity reports and player card. It cannot be undone.</div>
<div class="form-field"><label for="delete-password">Type your password to confirm</label><input id="delete-password" name="password" type="password" autocomplete="current-password" required maxlength="128"></div>
<p id="modal-error" class="form-error" role="alert" hidden></p>
<div class="modal-actions"><button type="button" class="ghost-btn" data-action="dismiss">Keep my account</button><button type="submit" class="primary-btn danger-btn">Delete my account</button></div>
</form>`;
  return dialog('DANGER ZONE', 'Delete your account?', body);
}

const GATES = Object.freeze({
  passport: { kicker: 'Your journey on ice', title: 'Collect the barns.', accent: 'Keep the stories.', text: 'Create a free account to stamp the rinks you have played in, build your shelf of pucks and see your hockey trail on the globe.' },
  profile: { kicker: 'Player identity', title: 'Your hockey', accent: 'player card.', text: 'Create a free account to get your own player card: your teams, your position and every barn you have visited.' },
});

/** Full-page prompt shown on the passport and player-card pages while signed out. */
export function signedOutPage(kind) {
  const gate = GATES[kind] ?? GATES.passport;
  return `<section class="page-wrap"><div class="passport-banner account-gate"><div><div class="hero-kicker">${gate.kicker}</div><h1>${gate.title}<br><span>${gate.accent}</span></h1><p>${gate.text}</p>
<div class="hero-actions"><button class="hero-btn" data-action="auth" data-mode="signup">Create a free account</button><button class="hero-secondary" data-action="auth" data-mode="login">I already have one</button></div></div></div></section>`;
}

/** The account row at the bottom of the player-card form. */
export function accountRow(username) {
  return `<div class="account-row"><div><small>SIGNED IN AS</small><strong>@${escapeHtml(username)}</strong></div><div class="account-row-actions"><button type="button" class="ghost-btn" data-action="logout">Log out</button><button type="button" class="text-btn danger-link" data-action="delete-account">Delete account</button></div></div>`;
}
