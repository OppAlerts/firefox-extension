// Background service worker of the OppAlerts test build.
//   Step 1: the PageRank badge, from the Free PageRank API.
//   Step 3: OAuth sign-in to auth.oppalerts.com (code flow with PKCE).
//   Step 4: call the OppAlerts API with the token.
import { AUTH_URL, API_URL, CLIENT_ID, SCOPE, PAGE_ORIGINS } from './config.js';
import { hostOf, localDay, prGet, errorText } from './pagerank.js';
import { noteUseDay } from './review.js';

const REDIRECT_URL = browser.identity.getRedirectURL(); // https://<id>.chromiumapp.org/

browser.action.onClicked.addListener(() => { browser.sidebarAction.toggle(); });

//------------------------------------------------------------------------------
// Step 1: the PageRank badge (plan.md sections 2, 5, and 6).
// - The badge shows pr_domain of GET /api/current/<host>. No token is sent.
// - Nothing is sent before the user clicks "Allow" in the side panel
//   (browser.storage.local "consent").
// - Only the active tab of the focused window sends a request. Other tabs
//   show a cached answer or no number.
// - At most 1 request a second. A newer request replaces the waiting one, so
//   a switch to a new tab drops the old request.
// - Each answer stays in browser.storage.session ("pr:<host>") until local
//   midnight. browser.storage.session is in memory only. An error is not
//   cached.
// - A late answer for an old host changes no badge: only the tabs that still
//   show that host get the new badge.

const BADGE_SCORE = '#2f6f68'; // the accent color of the light theme
const BADGE_NONE  = '#8c959f'; // "-": no domain score, or not in the index

let waiting    = null;      // { host }: the next request
let timer      = 0;
let lastSentAt = 0;
const inFlight = new Set(); // hosts with a request on the way

// The badge of one host: { text, color, title }, and "fetch" when there is
// no answer for this host today, "blocked" at the daily limit.
async function stateOf(host) {
	const key = 'pr:' + host;
	const s = await browser.storage.session.get([key, 'prBlockedUntil', 'prError']);
	const v = s[key];
	if (v && v.day === localDay()) {
		const title = 'OppAlerts PageRank of ' + host + '\n' + (v.status === 'not_indexed'
			? 'Not in the OppAlerts index'
			: 'Domain: ' + (v.pr_domain ?? 'no score') + '\nHost: ' + (v.pr_host ?? 'no score'));
		return v.pr_domain != null
			? { text: String(v.pr_domain), color: BADGE_SCORE, title }
			: { text: '-', color: BADGE_NONE, title };
	}
	if (Date.now() < (s.prBlockedUntil || 0)) {
		return { text: '', title: 'OppAlerts\nThe free PageRank lookups of today are used up.', blocked: true };
	}
	if (s.prError?.host === host) return { text: '', title: 'OppAlerts\n' + s.prError.text, fetch: true };
	return { text: '', title: 'OppAlerts', fetch: true };
}

// The toolbar icon (Ben, 2026-11-29): no badge. A score is drawn as the
// whole icon, in large white digits on the teal square, because the browser
// fixes the size of a badge. No score ("-", or nothing): the "OA" icon.
const ICON_OA = { 16: 'icons/oa-16.png', 32: 'icons/oa-32.png' };
const numberIcons = new Map(); // text -> { 16: ImageData, 32: ImageData }

function numberIcon(text) {
	if (numberIcons.has(text)) return numberIcons.get(text);
	const out = {};
	for (const n of [16, 32]) {
		const c = new OffscreenCanvas(n, n);
		const g = c.getContext('2d');
		// One solid dark teal, no gradient (Ben, 2026-11-29: "the darkest
		// teal" of .scratchpad/icon-choices.html).
		g.fillStyle = '#174A44';
		g.beginPath();
		g.roundRect(0, 0, n, n, n * 0.125); // small corners: more teal (Ben, 2026-11-29)
		g.fill();
		// One font size for 1 and 2 digits (Ben, 2026-11-29): the largest
		// medium-weight size at which "88", the widest 2 digits, fits with
		// a 1-pixel border (n / 16: 1 pixel at 16, 2 at 32). "100" is rare,
		// so it alone gets smaller until it fits.
		const room = n - 2 * (n / 16);
		const fit = (sample) => {
			let size = n;
			let m;
			do {
				g.font = `500 ${size}px "Helvetica Neue", Arial, sans-serif`;
				m = g.measureText(sample);
			} while ((m.width > room || m.actualBoundingBoxAscent > room) && --size > 5);
			return m;
		};
		let m = fit(text.length > 2 ? text : '88');
		m = g.measureText(text);
		g.fillStyle = '#FFFFFF';
		g.textAlign = 'center';
		g.textBaseline = 'alphabetic';
		// Centered, then a little lower (Ben, 2026-11-29).
		g.fillText(text, n / 2, (n + m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2 + n * 0.06);
		out[n] = g.getImageData(0, 0, n, n);
	}
	numberIcons.set(text, out);
	return out;
}

async function setBadge(tabId, st) {
	try {
		if (st.text && st.text !== '-') await browser.action.setIcon({ tabId, imageData: numberIcon(st.text) });
		else await browser.action.setIcon({ tabId, path: ICON_OA });
		await browser.action.setTitle({ tabId, title: st.title });
	} catch { /* the tab is closed */ }
}

// Sets the badge of one tab. Returns true when a request is queued.
// force: skip the cache (the Refresh button of the side panel).
// fromPanel: the side panel asks for its own active tab, so the window does
// not have to have the focus.
async function updateTab(tab, { force = false, fromPanel = false } = {}) {
	if (!tab?.id) return false;
	const host = hostOf(tab.url || '');
	if (!host) { await setBadge(tab.id, { text: '', title: 'OppAlerts' }); return false; }
	const { consent } = await browser.storage.local.get('consent');
	if (!consent) {
		await setBadge(tab.id, { text: '', title: 'OppAlerts\nClick to turn on PageRank.' });
		return false;
	}
	const st = await stateOf(host);
	await setBadge(tab.id, st); // this also removes the number of the old host
	if (st.blocked || !(st.fetch || force) || !tab.active) return false;
	if (!fromPanel && !(await focused(tab.windowId))) return false;
	return enqueue({ host });
}

async function focused(windowId) {
	try { return (await browser.windows.get(windowId)).focused; } catch { return false; }
}

function enqueue(job) {
	if (inFlight.has(job.host)) return true;
	waiting = job;
	if (!timer) timer = setTimeout(sendNext, Math.max(0, lastSentAt + 1000 - Date.now()));
	return true;
}

async function sendNext() {
	timer = 0;
	const job = waiting;
	waiting = null;
	if (!job || inFlight.has(job.host)) return;
	lastSentAt = Date.now();
	inFlight.add(job.host);
	let r;
	try {
		r = await prGet('/current/' + job.host);
	} finally {
		inFlight.delete(job.host);
		lastSentAt = Date.now(); // prGet can wait and send again on a per_second 429
	}
	if (waiting && !timer) timer = setTimeout(sendNext, 1000);
	await saveAnswer(job.host, r.http, r.data);
	const st = await stateOf(job.host);
	for (const t of await browser.tabs.query({})) {
		if (hostOf(t.url || '') === job.host) await setBadge(t.id, st);
	}
}

// "at" makes each saved value new, so the side panel always gets
// browser.storage.session.onChanged, also for the same answer again.
async function saveAnswer(host, http, data) {
	const set = {};
	if (typeof data?.current_calls_left_today === 'number') set.prCallsLeft = data.current_calls_left_today;
	if (http === 200 && (data?.status === 'ok' || data?.status === 'not_indexed')) {
		await removeOldDays();
		set['pr:' + host] = {
			day: localDay(), at: Date.now(), status: data.status,
			pr_domain: data.pr_domain ?? null, pr_host: data.pr_host ?? null,
		};
		await browser.storage.session.remove('prError');
		noteUseDay().catch(() => {}); // a day of use for the review card
	} else if (http === 429 && data?.limit_name === 'current_per_day') {
		set.prBlockedUntil = Date.now() + (Number(data.retry_after_seconds) || 3600) * 1000;
		set.prCallsLeft = 0;
	} else {
		set.prError = { host, text: errorText(http, data), at: Date.now() };
	}
	await browser.storage.session.set(set);
}

// At the first answer of a new local day: remove the PageRank and history
// answers of older days ("pr:" from here, "hist:" from panel.js).
async function removeOldDays() {
	const day = localDay();
	if ((await browser.storage.session.get('prDay')).prDay === day) return;
	const all = await browser.storage.session.get(null);
	const old = Object.keys(all).filter((k) => /^(pr|hist):/.test(k) && all[k]?.day !== day);
	if (old.length) await browser.storage.session.remove(old);
	await browser.storage.session.set({ prDay: day });
}

function updateActive(windowId) {
	const q = windowId ? { active: true, windowId } : { active: true, lastFocusedWindow: true };
	browser.tabs.query(q).then(([t]) => updateTab(t), () => {});
}

browser.tabs.onActivated.addListener(({ tabId }) => {
	browser.tabs.get(tabId).then((t) => updateTab(t), () => {});
});
browser.tabs.onUpdated.addListener((_tabId, info, tab) => {
	if (info.url || info.status === 'complete') updateTab(tab);
});
browser.windows.onFocusChanged.addListener((windowId) => {
	if (windowId !== browser.windows.WINDOW_ID_NONE) updateActive(windowId);
});
browser.storage.local.onChanged.addListener((ch) => { if (ch.consent) updateActive(); });
browser.runtime.onStartup.addListener(() => updateActive());

//------------------------------------------------------------------------------
// Step 2: the page script (content.js: link highlighting and "On this page").
// Access to all websites is optional (Ben, 2026-11-28, option B1): the side
// panel asks for it the first time the user turns on link highlighting or
// clicks "Allow access". With the access, the page script is registered for
// every new page, and put into the open tabs once, so no tab needs a reload.
// Without it, no page script runs.
const PAGE_SCRIPT = 'oa-page';
// One run at a time. After "Allow access", 2 callers start at the same
// moment: permissions.onAdded and the "oa-page-access" message of the side
// panel. Without this, both registered the script, the second failed with
// a duplicate ID, and the side panel read the page before the script was
// in the tab, so its 2 cards stayed empty (Firefox test, 2026-11-28).
let enabling = null;
function enablePageScripts() {
	if (!enabling) enabling = enablePageScriptsNow().finally(() => { enabling = null; });
	return enabling;
}
async function enablePageScriptsNow() {
	if (!(await browser.permissions.contains({ origins: PAGE_ORIGINS }))) return false;
	const have = await browser.scripting.getRegisteredContentScripts({ ids: [PAGE_SCRIPT] });
	if (have.length) return true;
	await browser.scripting.registerContentScripts([{
		id: PAGE_SCRIPT, matches: PAGE_ORIGINS, js: ['content.js'], css: ['content.css'],
		runAt: 'document_idle', persistAcrossSessions: true,
	}]);
	const tabs = await browser.tabs.query({ url: PAGE_ORIGINS });
	await Promise.allSettled(tabs.flatMap((tab) => [
		browser.scripting.insertCSS({ target: { tabId: tab.id }, files: ['content.css'] }),
		browser.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] }),
	]));
	return true;
}
browser.runtime.onInstalled.addListener(() => { enablePageScripts().catch(() => {}); });
browser.runtime.onStartup.addListener(() => { enablePageScripts().catch(() => {}); });
browser.permissions.onAdded.addListener(() => { enablePageScripts().catch(() => {}); });
browser.permissions.onRemoved.addListener(async () => {
	if (!(await browser.permissions.contains({ origins: PAGE_ORIGINS }))) {
		browser.scripting.unregisterContentScripts({ ids: [PAGE_SCRIPT] }).catch(() => {});
	}
});

// At local midnight, delete the PageRank and history answers of the day
// before (privacy policy, section 8: the extension clears them at
// midnight or when the browser closes). browser.storage.session itself is
// cleared when the browser closes.
function nextMidnight() {
	const d = new Date();
	d.setHours(24, 0, 0, 0);
	return d.getTime();
}
browser.alarms.create('midnight', { when: nextMidnight() });
browser.alarms.onAlarm.addListener((alarm) => {
	if (alarm.name !== 'midnight') return;
	removeOldDays();
	browser.alarms.create('midnight', { when: nextMidnight() });
});
browser.runtime.onInstalled.addListener(() => updateActive());

//------------------------------------------------------------------------------
// Step 3: OAuth with PKCE.
// The sign-in survives a browser restart (Ben, 2026-11-28):
// - The access token (24 hours) is in browser.storage.session, in memory
//   only.
// - The refresh token (90 days) is in IndexedDB of the extension's own
//   origin. Web pages and content scripts cannot read it there. They can
//   read browser.storage.local, so the token is not there.
// - auth.oppalerts.com rotates the refresh token: each refresh revokes the
//   old one and gives a new one for 90 days. So a user who opens the browser
//   at least once in 90 days stays signed in. One refresh runs at a time:
//   a second refresh with the same token would be refused.
// - A refused refresh signs the user out. A network error does not: the
//   token stays for the next try.
function b64url(bytes) {
	return btoa(String.fromCharCode(...new Uint8Array(bytes)))
		.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function randomString() {
	return b64url(crypto.getRandomValues(new Uint8Array(32)));
}

// IndexedDB "oa-auth", store "kv", key "refresh".
function openDb() {
	return new Promise((done, fail) => {
		const r = indexedDB.open('oa-auth', 1);
		r.onupgradeneeded = () => r.result.createObjectStore('kv');
		r.onsuccess = () => done(r.result);
		r.onerror = () => fail(r.error);
	});
}
async function kv(mode, fn) {
	const db = await openDb();
	try {
		return await new Promise((done, fail) => {
			const tx  = db.transaction('kv', mode);
			const req = fn(tx.objectStore('kv'));
			tx.oncomplete = () => done(req.result);
			tx.onerror = () => fail(tx.error);
		});
	} finally {
		db.close();
	}
}
const savedRefresh = () => kv('readonly', (s) => s.get('refresh')).then((v) => v || '', () => '');
const saveRefresh  = (token) => kv('readwrite', (s) => (token ? s.put(token, 'refresh') : s.delete('refresh')));

async function saveTokens(t) {
	if (t.refresh_token) await saveRefresh(t.refresh_token);
	await browser.storage.session.set({
		auth: {
			access_token: t.access_token,
			expires_at:   Date.now() + (Number(t.expires_in) || 3600) * 1000,
			scope:        t.scope || SCOPE,
		},
	});
}

// Throws an error with "status" when the server refuses. A network error
// has no status.
async function postToken(params) {
	const r = await fetch(AUTH_URL + '/token', {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({ client_id: CLIENT_ID, ...params }),
	});
	const j = await r.json().catch(() => ({}));
	if (!r.ok || !j.access_token) {
		const e = new Error('token: HTTP ' + r.status + ' ' + (j.error || ''));
		e.status = r.status;
		throw e;
	}
	return j;
}

async function signIn() {
	if (!CLIENT_ID) throw new Error('CLIENT_ID is empty in config.js');
	const verifier  = randomString();
	const state     = randomString();
	const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
	const url = AUTH_URL + '/authorize?' + new URLSearchParams({
		response_type: 'code', client_id: CLIENT_ID, redirect_uri: REDIRECT_URL,
		scope: SCOPE, state, code_challenge: challenge, code_challenge_method: 'S256',
	});
	const back = new URL(await browser.identity.launchWebAuthFlow({ url, interactive: true }));
	if (back.searchParams.get('state') !== state) throw new Error('state does not match');
	if (back.searchParams.get('error')) throw new Error('authorize: ' + back.searchParams.get('error'));
	const code = back.searchParams.get('code');
	if (!code) throw new Error('no code in the redirect');
	await saveTokens(await postToken({
		grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URL, code_verifier: verifier,
	}));
}

// A valid access token, or '' when the user is not signed in.
let refreshing = null;
async function accessToken() {
	const { auth } = await browser.storage.session.get('auth');
	if (auth && Date.now() < auth.expires_at - 60000) return auth.access_token;
	if (!refreshing) refreshing = refreshNow().finally(() => { refreshing = null; });
	return refreshing;
}

async function refreshNow() {
	const refresh = await savedRefresh();
	if (!refresh) {
		await browser.storage.session.remove('auth');
		return '';
	}
	try {
		await saveTokens(await postToken({ grant_type: 'refresh_token', refresh_token: refresh }));
		return (await browser.storage.session.get('auth')).auth?.access_token || '';
	} catch (e) {
		if (e.status) { // refused: the sign-in has ended
			await saveRefresh('').catch(() => {});
			await browser.storage.session.remove('auth');
		}
		return '';
	}
}

async function signOut() {
	const { auth } = await browser.storage.session.get('auth');
	const refresh  = await savedRefresh();
	await browser.storage.session.remove('auth');
	await saveRefresh('').catch(() => {});
	for (const token of [refresh, auth?.access_token].filter(Boolean)) {
		fetch(AUTH_URL + '/revoke', {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({ token, client_id: CLIENT_ID }),
		}).catch(() => {});
	}
}

//------------------------------------------------------------------------------
// Step 4: the OppAlerts API with the token. One click is one API call of the
// account: site info, and the PageRank history of a signed-in user (Ben,
// 2026-11-28: from the account, not from the Free PageRank API).
async function apiPost(path, payload) {
	const token = await accessToken();
	if (!token) return { status: 401, body: { error: 'unauthorized', error_description: 'Not signed in.' } };
	const r = await fetch(API_URL + path, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
		body: JSON.stringify(payload),
	});
	const text = await r.text();
	let body;
	try { body = JSON.parse(text); } catch { body = text; }
	if (r.status === 401) await browser.storage.session.remove('auth');
	return { status: r.status, body };
}

//------------------------------------------------------------------------------
// Messages from panel.js. Only extension pages can send these.
browser.runtime.onMessage.addListener((msg, sender, reply) => {
	if (sender.id !== browser.runtime.id || sender.tab) return; // not from a web page
	const run = {
		'oa-status':   async () => ({ signedIn: !!(await accessToken()), redirect: REDIRECT_URL }),
		'oa-page-access': async () => ({ ok: await enablePageScripts() }),
		'oa-pr':       async () => ({ queued: await updateTab(await browser.tabs.get(msg.tabId),
		                                                      { force: !!msg.force, fromPanel: true }) }),
		'oa-signin':   async () => { await signIn(); return { ok: true }; },
		'oa-signout':  async () => { await signOut(); return { ok: true }; },
		'oa-siteinfo': async () => apiPost('/siteinfo/site', { site: msg.site }),
		'oa-history':  async () => apiPost('/linkgraph/history', { hosts: [msg.host], sort: 'as_sent' }),
	}[msg?.type];
	if (!run) return;
	run().then(reply, (e) => reply({ error: String(e?.message || e) }));
	return true; // the reply is async
});
