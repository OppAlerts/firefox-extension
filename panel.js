// The side panel. It follows the active tab of its window.
// The history request runs here, not in background.js, so it runs only while
// the side panel is open (plan.md section 6). The badge request runs in
// background.js; this page reads its answers from browser.storage.session.
import { SIGNUP_URL, BUG_URL, PAGE_ORIGINS } from './config.js';
import { hostOf, localDay, prGet, errorText } from './pagerank.js';
import { drawHistory } from './chart.js';
import { renderSiteInfo } from './siteinfo.js';
import { showReviewCard } from './review.js';

const $       = (id) => document.getElementById(id);
const send    = (msg) => browser.runtime.sendMessage(msg).catch((e) => ({ error: String(e?.message || e) }));
const session = browser.storage.session;
const fmt     = (n) => Number(n).toLocaleString('en-US');
const score   = (v) => (v == null ? '-' : String(v));
const timeOf  = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const windowId = (await browser.windows.getCurrent()).id; // the window of this panel
let tab      = null;  // the active tab of this window
let host     = '';    // the host of that tab, when the PageRank API takes it
let pageHost = '';    // the host of that tab as the browser gives it
let signedIn = false;
let drawn    = null;  // { host, history, width }: the chart on screen
// Site info answers of this panel, by host. Gone when the panel closes.
const siteInfoAnswers = new Map();

//------------------------------------------------------------------------------
// full: also read the page again (facts and links). A URL change without a
// finished load updates only the site, the PageRank, and the history.
async function refresh(full = true) {
	[tab] = await browser.tabs.query({ active: true, windowId });
	pageHost = '';
	try { pageHost = /^https?:/.test(tab?.url || '') ? new URL(tab.url).hostname : ''; } catch {}
	host = hostOf(tab?.url || '');
	$('site').textContent = pageHost || 'Not a web page';
	await renderAccount(); // renderHistory needs signedIn
	await Promise.all([renderPr(), renderHistory()]);
	showSiteInfo();
	autoLoad();
	if (full) await renderPage(pageHost);
}

//------------------------------------------------------------------------------
// Sign-in at the top. Signed out: the account card. Signed in: site info.
async function renderAccount() {
	const st = await send({ type: 'oa-status' });
	signedIn = !!st?.signedIn;
	$('signin').hidden   = signedIn;
	$('signout').hidden  = !signedIn;
	$('upsell').hidden   = signedIn;
	// Site info sends the host name, so it waits for "Allow" too (privacy
	// policy, section 8: nothing is sent before "Allow").
	const { consent } = await browser.storage.local.get('consent');
	$('info-box').hidden = !signedIn || !consent;
	fitSubtitle(); // "Sign in" and "Sign out" have different widths
}

// The subtitle under the name shows only when it fits on the top bar line
// beside the buttons. Too narrow: it is hidden, never wrapped (Ben,
// 2026-11-28).
function fitSubtitle() {
	const sub = $('brand-sub');
	const top = document.querySelector('.top');
	sub.hidden = false;
	const room = top.clientWidth - document.querySelector('.top-right').offsetWidth - 12;
	sub.hidden = sub.scrollWidth > room;
}
new ResizeObserver(() => requestAnimationFrame(fitSubtitle)).observe(document.querySelector('.top'));
document.fonts.ready.then(fitSubtitle);

function message(text, isError) {
	$('msg').textContent = text;
	$('msg').className = 'msg' + (isError ? ' err' : '');
	$('msg').hidden = !text;
}

async function signIn() {
	message('Signing in...');
	const r = await send({ type: 'oa-signin' });
	message(r?.error ? 'Sign in failed: ' + r.error : '', !!r?.error);
	renderAccount();
}

//------------------------------------------------------------------------------
// The current PageRank. background.js makes the request and saves the answer
// as "pr:<host>"; this page shows it.
async function renderPr() {
	const { consent } = await browser.storage.local.get('consent');
	$('consent').hidden = !!consent;
	$('pr').hidden = !consent;
	if (!consent) return;
	if (!host) {
		$('pr-domain').textContent = $('pr-host').textContent = '-';
		$('pr-note').textContent = 'PageRank works on public web sites only.';
		$('refresh').hidden = true;
		return;
	}
	$('refresh').hidden = false;
	const key = 'pr:' + host;
	const s = await session.get([key, 'prCallsLeft', 'prBlockedUntil', 'prError']);
	const v = s[key]?.day === localDay() ? s[key] : null;
	$('pr-domain').textContent = score(v?.pr_domain);
	$('pr-host').textContent = score(v?.pr_host);
	$('pr-left').textContent = s.prCallsLeft == null ? '' : fmt(s.prCallsLeft) + ' free PageRank lookups left today';
	let note = '';
	if (v) {
		if (v.status === 'not_indexed') note = 'This site is not in the OppAlerts index.';
		else if (v.pr_domain == null || v.pr_host == null) note = 'A dash means no score.';
	} else if (Date.now() < (s.prBlockedUntil || 0)) {
		note = 'The free PageRank lookups of today are used up. They start again at ' + timeOf(s.prBlockedUntil) + '.';
	} else if (s.prError?.host === host) {
		note = s.prError.text;
	} else {
		note = 'Loading...';
		send({ type: 'oa-pr', tabId: tab.id });
	}
	$('pr-note').textContent = note;
}

//------------------------------------------------------------------------------
// The history. Only on a click on "Show history". The answer stays in
// browser.storage.session as "hist:<host>" until local midnight.
// Signed out: the Free PageRank API. Signed in: the account
// (POST /v1/linkgraph/history), never the Free PageRank API (Ben, 2026-11-28).
async function renderHistory() {
	const { consent } = await browser.storage.local.get('consent');
	$('hist-box').hidden = !consent || !host;
	if ($('hist-box').hidden) return;
	const key = 'hist:' + host;
	const s = await session.get([key, 'histCallsLeft', 'histBlockedUntil']);
	const v = s[key]?.day === localDay() ? s[key] : null;
	$('hist-left').textContent = signedIn || s.histCallsLeft == null
		? '' : fmt(s.histCallsLeft) + ' free history lookups left today';
	if (v) return showHistory(v);
	hideChart();
	const blocked = !signedIn && Date.now() < (s.histBlockedUntil || 0);
	$('hist-show').hidden = false;
	$('hist-show').disabled = blocked;
	$('hist-note').className = 'note';
	$('hist-note').textContent = blocked
		? 'The free history lookups of today are used up. They start again at ' + timeOf(s.histBlockedUntil)
			+ '. Sign in or create a free account for 100 history lookups a day.'
		: '';
}

// One history request at a time for a host: the button, Refresh, and the
// "Load automatically" switch can all ask for it.
let historyLoading = '';
async function loadHistory() {
	const h = host;
	if (!h || historyLoading === h) return;
	historyLoading = h;
	try { await loadHistoryFor(h); } finally { historyLoading = ''; }
}

async function loadHistoryFor(h) {
	$('hist-show').disabled = true;
	$('hist-note').className = 'note';
	$('hist-note').textContent = 'Loading the history...';
	const set = {};
	let err = '';
	if (signedIn) {
		err = await loadAccountHistory(h, set);
		$('hist-show').disabled = false;
		await session.set(set);
		if (h !== host) return;
		await renderHistory();
		if (err) {
			$('hist-note').className = 'note err';
			$('hist-note').textContent = err;
		}
		return;
	}
	const { http, data } = await prGet('/history/' + h);
	$('hist-show').disabled = false;
	if (typeof data?.history_calls_left_today === 'number') set.histCallsLeft = data.history_calls_left_today;
	if (http === 200 && (data.status === 'ok' || data.status === 'not_indexed')) {
		set['hist:' + h] = { day: localDay(), status: data.status, history: Array.isArray(data.history) ? data.history : [] };
	} else if (http === 429 && data?.limit_name === 'history_per_day') {
		set.histBlockedUntil = Date.now() + (Number(data.retry_after_seconds) || 3600) * 1000;
		set.histCallsLeft = 0;
	} else {
		err = errorText(http, data);
	}
	await session.set(set);
	if (h !== host) return; // the tab shows another site now
	await renderHistory();
	if (err) {
		$('hist-note').className = 'note err';
		$('hist-note').textContent = err;
	}
}

// The history of a signed-in user, from POST /v1/linkgraph/history. Each
// month becomes { date, pr_domain, pr_host }, the form of the Free PageRank
// API. pr_host is the larger of the host and the www score of that month
// (the rule of FoldedHostPr() in main.PageRankAPIServer.cpp). Puts the answer
// in set. Returns an error sentence, or ''.
async function loadAccountHistory(h, set) {
	const r = await send({ type: 'oa-history', host: h });
	if (r?.error) return r.error;
	if (r.status === 200) {
		const res = r.body?.results?.[0];
		const larger = (a, b) => (a == null ? (b ?? null) : (b == null ? a : Math.max(a, b)));
		const history = (res?.months || []).map((m) => ({
			date: m.month, pr_domain: m.domain?.pr ?? null, pr_host: larger(m.host?.pr, m.www?.pr),
		}));
		set['hist:' + h] = { day: localDay(), status: history.length ? 'ok' : 'not_indexed', history };
		return '';
	}
	if (r.status === 401) { renderAccount(); return 'Sign in again to see the history.'; }
	if (r.status === 429) return 'The history lookups of your account are used up for today.';
	return r.body?.error_description || 'OppAlerts gave HTTP ' + r.status + '.';
}

function showHistory(v) {
	$('hist-show').hidden = true;
	if (v.status !== 'ok' || !v.history.length) {
		hideChart();
		$('hist-note').className = 'note';
		$('hist-note').textContent = 'OppAlerts has no PageRank history for this site.';
		return;
	}
	$('hist-note').textContent = '';
	$('hist-view').hidden = false;
	$('key-host').textContent = 'Host (' + host + ')';
	drawn = { host, history: v.history, width: 0 };
	drawChart();
	const t = el('table');
	t.append(row(['Month', 'Domain', 'Host'], 'th'));
	for (const h of [...v.history].reverse()) t.append(row([h.date, score(h.pr_domain), score(h.pr_host)]));
	$('hist-table').replaceChildren(t);
}

function hideChart() {
	$('hist-view').hidden = true;
	drawn = null;
}

// Draws again only when the width changes (the user resizes the side panel).
function drawChart() {
	const box = $('hist-chart');
	if (!drawn || drawn.width === box.clientWidth) return;
	drawn.width = box.clientWidth;
	drawHistory(box, drawn.history, (h) => {
		$('hist-read').textContent = h.date + ': domain ' + score(h.pr_domain) + ', host ' + score(h.pr_host);
	});
}
// In the next frame, not in the callback: a layout change inside a
// ResizeObserver callback gives the warning "ResizeObserver loop completed
// with undelivered notifications".
new ResizeObserver(() => requestAnimationFrame(drawChart)).observe($('hist-chart'));

// Export: the history on the chart as a JSON or CSV file. A missing score
// is null in JSON and an empty cell in CSV.
function download(ext, type, text) {
	const url = URL.createObjectURL(new Blob([text], { type }));
	const a = el('a');
	a.href = url;
	a.download = 'pagerank-history-' + drawn.host + '-' + localDay() + '.' + ext;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 10000);
}
$('export-json').onclick = () => {
	if (drawn) download('json', 'application/json', JSON.stringify({ host: drawn.host, history: drawn.history }, null, 2) + '\n');
};
$('export-csv').onclick = () => {
	if (!drawn) return;
	const lines = drawn.history.map((h) => [h.date, h.pr_domain ?? '', h.pr_host ?? ''].join(','));
	download('csv', 'text/csv', ['date,pr_domain,pr_host', ...lines].join('\n') + '\n');
};

//------------------------------------------------------------------------------
// The page: facts and link counts from content.js.
// Without access to the websites (optional, option B1), the 2 cards show
// "Allow access" in place of their data.
async function renderPage(pageHost) {
	for (const k of ['followed', 'nofollow', 'sponsored', 'ugc', 'total']) $('n-' + k).textContent = '-';
	const access = await browser.permissions.contains({ origins: PAGE_ORIGINS });
	$('links-access').hidden = $('facts-access').hidden = access;
	document.querySelector('table.links').hidden = $('rescan').hidden = $('facts').hidden = !access;
	if (!access) return;
	if (!pageHost) { $('facts').replaceChildren(el('p', 'Not a web page.', 'dim')); return; }
	renderFacts(await browser.tabs.sendMessage(tab.id, { type: 'oa-page' }).catch(() => null));
	try {
		const r = await browser.tabs.sendMessage(tab.id, { type: 'oa-links' });
		for (const [k, v] of Object.entries(r.counts)) $('n-' + k).textContent = v;
	} catch {
		$('n-total').textContent = 'reload the page';
	}
}

// Page data is shown as text only, never as HTML.
function el(tag, text, cls) {
	const e = document.createElement(tag);
	if (text != null) e.textContent = text;
	if (cls) e.className = cls;
	return e;
}
function row(cells, tag = 'td') {
	const tr = el('tr');
	for (const c of cells) tr.append(el(tag, c));
	return tr;
}
function linkOrText(v) {
	if (/^https?:\/\//i.test(v)) {
		const a = el('a', v);
		a.href = v; a.target = '_blank'; a.rel = 'noopener noreferrer';
		return a;
	}
	return document.createTextNode(v);
}
function dl(obj) {
	const d = el('dl');
	for (const [k, v] of Object.entries(obj)) {
		const vals = [].concat(v).filter(Boolean);
		if (!vals.length) continue;
		d.append(el('dt', k));
		const dd = el('dd');
		vals.forEach((x, i) => { if (i) dd.append(', '); dd.append(linkOrText(x)); });
		d.append(dd);
	}
	return d.childNodes.length ? d : null;
}
function list(title, items, fmtItem) {
	if (!items.length) return [];
	const ul = el('ul', null, 'vals');
	for (const it of items) { const li = el('li'); li.append(...fmtItem(it)); ul.append(li); }
	return [el('h3', title + ' (' + items.length + ')'), ul];
}
// The user name of a social profile URL: the part of the path that names
// the account, with no host (Ben, 2026-11-28). "linkedin.com/in/jane-doe"
// gives "jane-doe", "youtube.com/@acme" gives "@acme" (the list shows
// "acme"), "reddit.com/r/seo"
// gives "r/seo", and "facebook.com/profile.php?id=123" gives "123".
const PROFILE_PREFIXES = new Set(['in', 'company', 'school', 'showcase', 'channel', 'c', 'user', 'profile', 'pages']);
function profileName(url) {
	let u;
	try { u = new URL(url); } catch { return url; }
	const segs = u.pathname.split('/').filter(Boolean).map((s) => {
		try { return decodeURIComponent(s); } catch { return s; }
	});
	if (!segs.length || segs[0] === 'profile.php') return u.searchParams.get('id') || u.hostname;
	if ((segs[0] === 'r' || segs[0] === 'u') && segs[1]) return segs[0] + '/' + segs[1];
	if (PROFILE_PREFIXES.has(segs[0].toLowerCase()) && segs[1]) return segs[1];
	return segs[0];
}

// Social profiles as a table: the network, then the user name as a link to
// the profile. One row for each network and user name.
function socialTable(items) {
	const seen = new Set();
	const t = el('table', null, 'social');
	for (const s of items) {
		const name = profileName(s.url).replace(/^@/, ''); // no "@" in the list (Ben, 2026-11-28)
		const key = (s.network + ' ' + name).toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		const cell = el('td');
		if (/^https?:\/\//i.test(s.url)) {
			const a = el('a', name);
			a.href = s.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
			cell.append(a);
		} else {
			cell.textContent = name;
		}
		const tr = el('tr');
		tr.append(el('td', s.network), cell);
		t.append(tr);
	}
	return seen.size ? [el('h3', 'Social profiles (' + seen.size + ')'), t] : [];
}

function renderFacts(f) {
	const box = $('facts');
	box.replaceChildren();
	if (!f) { box.append(el('p', 'Reload the page to read it.', 'dim')); return; }
	const page = dl(f.page), art = dl(f.article);
	if (page) box.append(el('h3', 'Page'), page);
	if (art) box.append(el('h3', 'Author and publisher'), art);
	box.append(
		...socialTable(f.social),
		...list('Feeds', f.feeds, (u) => [linkOrText(u)]),
		...list('Emails', f.emails, (e) => [e]),
		...list('Phones', f.phones, (p) => [p]),
	);
	if (!box.childNodes.length) box.append(el('p', 'Nothing found on this page.', 'dim'));
}

//------------------------------------------------------------------------------
// Site info (signed in). Only on a click: one click is one API call of the
// account. The cards come from siteinfo.js.
function siteInfoNote(text, isError) {
	$('si-note').textContent = text;
	$('si-note').className = 'note' + (isError ? ' err' : '');
}

// The cards of the current host, if this panel loaded them already.
function showSiteInfo() {
	const d = siteInfoAnswers.get(pageHost);
	siteInfoNote('');
	$('siteinfo').hidden = !!d;
	if (d) renderSiteInfo($('si'), d);
	else $('si').replaceChildren();
}

let siteInfoLoading = '';
async function loadSiteInfo() {
	const site = pageHost;
	if (!site) return siteInfoNote('Open a web page first.', true);
	if (siteInfoLoading === site) return;
	siteInfoLoading = site;
	try { await loadSiteInfoFor(site); } finally { siteInfoLoading = ''; }
}

async function loadSiteInfoFor(site) {
	$('siteinfo').disabled = true;
	siteInfoNote('Loading ' + site + '...');
	const r = await send({ type: 'oa-siteinfo', site });
	$('siteinfo').disabled = false;
	let err = '';
	if (r?.error) err = r.error;
	else if (r.status === 200 && r.body && typeof r.body === 'object') siteInfoAnswers.set(site, r.body);
	else if (r.status === 401) { err = 'Sign in again to get site info.'; renderAccount(); }
	else if (r.status === 429) err = 'The site info lookups of your account are used up for today.';
	else err = r.body?.error_description || 'OppAlerts gave HTTP ' + r.status + '.';
	if (site !== pageHost) return; // the tab shows another site now
	showSiteInfo();
	if (err) siteInfoNote(err, true);
}

//------------------------------------------------------------------------------
// The buttons.
$('signup').href = SIGNUP_URL;
$('bug').href = BUG_URL;
$('allow').onclick = () => browser.storage.local.set({ consent: true });
$('signin').onclick = signIn;
$('signout').onclick = async () => {
	await send({ type: 'oa-signout' });
	message('');
	siteInfoAnswers.clear();
	showSiteInfo();
	renderAccount();
};
$('hist-show').onclick = loadHistory;
$('refresh').onclick = async () => {
	if (!tab || !host) return;
	const historyShown = $('hist-show').hidden;
	$('pr-note').textContent = 'Loading...';
	const r = await send({ type: 'oa-pr', tabId: tab.id, force: true });
	if (!r?.queued) renderPr();
	if (historyShown) loadHistory();
};
$('siteinfo').onclick = loadSiteInfo;
$('rescan').onclick = () => refresh();

// The theme button: a saved light or dark choice (theme.js reads it).
$('theme').onclick = () => {
	const root = document.documentElement;
	const now  = root.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
	const next = now === 'dark' ? 'light' : 'dark';
	root.setAttribute('data-theme', next);
	try { localStorage.setItem('theme', next); } catch {}
};

// The text size menu: 10 to 24 in steps of 1, default 14 (Ben, 2026-11-28).
// A click applies the size at once and saves it (theme.js reads it). The
// menu stays open, so the reader can try sizes; a click outside or Escape
// closes it.
const FS_DEFAULT = 14;
const fsNow = () => Number(getComputedStyle(document.documentElement).getPropertyValue('--fs')) || FS_DEFAULT;
function fsMark() {
	for (const b of $('fs-grid').children) b.classList.toggle('on', Number(b.dataset.size) === fsNow());
}
for (let n = 10; n <= 24; n++) {
	const b = el('button', String(n));
	b.type = 'button';
	b.dataset.size = String(n);
	b.title = n === FS_DEFAULT ? n + ' (default)' : String(n);
	b.onclick = () => {
		document.documentElement.style.setProperty('--fs', String(n));
		try { localStorage.setItem('fontSize', String(n)); } catch {}
		fsMark();
		if (drawn) { drawn.width = 0; drawChart(); } // the chart labels follow the size
		fitSubtitle();
	};
	$('fs-grid').append(b);
}
function fsMenu(open) {
	$('fs-menu').hidden = !open;
	$('fontsize').setAttribute('aria-expanded', String(open));
	if (open) fsMark();
}
$('fontsize').onclick = (e) => { e.stopPropagation(); fsMenu($('fs-menu').hidden); };
document.addEventListener('click', (e) => { if (!$('fs-menu').hidden && !$('fs-menu').contains(e.target)) fsMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fsMenu(false); });

// "Highlight links" is saved for every tab. content.js reads it. Off until
// the user turns it on (Ben, 2026-11-28).
browser.storage.local.get('highlight').then((s) => { $('hl').checked = s.highlight === true; });
$('hl').onchange = async () => {
	// Turning it on needs access to the websites. Chrome asks once.
	if ($('hl').checked && !(await requestAccess())) { $('hl').checked = false; return; }
	browser.storage.local.set({ highlight: $('hl').checked });
};

// Asks Chrome for access to the websites (Chrome shows its own dialog), then
// lets background.js put the page script into the open tabs. Chrome needs a
// click for the dialog, so this runs only from a click, and the request is
// its first call (no await before it). With the access already given,
// Chrome answers true and shows no dialog.
async function requestAccess() {
	const ok = await browser.permissions.request({ origins: PAGE_ORIGINS }).catch(() => false);
	if (!ok) return false;
	await send({ type: 'oa-page-access' });
	await refresh();
	return true;
}
for (const b of document.querySelectorAll('[data-access]')) b.onclick = () => requestAccess();

//------------------------------------------------------------------------------
// The "Load automatically" switches, right of the titles of the history and
// of site info (Ben, 2026-11-28). Off until the user turns them on. Saved
// in browser.storage.local for every tab. They load only while the side
// panel is open, like every side panel request: the history from the Free
// PageRank API signed out and from the account signed in, site info from
// the account. Each host is tried once in a panel session, so an error
// does not repeat on every page event.
const autoTried = { hist: new Set(), si: new Set() };
async function autoLoad() {
	const s = await browser.storage.local.get(['autoHistory', 'autoSiteInfo']);
	if (s.autoHistory === true && host && !$('hist-box').hidden && !$('hist-show').hidden
		&& !$('hist-show').disabled && !autoTried.hist.has(host)) {
		autoTried.hist.add(host);
		loadHistory();
	}
	if (s.autoSiteInfo === true && signedIn && pageHost && !$('info-box').hidden
		&& !siteInfoAnswers.has(pageHost) && !autoTried.si.has(pageHost)) {
		autoTried.si.add(pageHost);
		loadSiteInfo();
	}
}
browser.storage.local.get(['autoHistory', 'autoSiteInfo']).then((s) => {
	$('auto-hist').checked = s.autoHistory === true;
	$('auto-si').checked = s.autoSiteInfo === true;
});
$('auto-hist').onchange = async () => {
	await browser.storage.local.set({ autoHistory: $('auto-hist').checked });
	autoTried.hist.clear();
	autoLoad();
};
$('auto-si').onchange = async () => {
	await browser.storage.local.set({ autoSiteInfo: $('auto-si').checked });
	autoTried.si.clear();
	autoLoad();
};

//------------------------------------------------------------------------------
// Events.
browser.tabs.onActivated.addListener((info) => { if (info.windowId === windowId) refresh(); });
browser.tabs.onUpdated.addListener((id, info) => {
	if (!tab || id !== tab.id) return;
	if (info.status === 'complete') refresh();
	else if (info.url) refresh(false);
});
browser.storage.session.onChanged.addListener((ch) => {
	if (ch.auth) renderAccount().then(renderHistory).then(autoLoad);
	if (host && (ch['pr:' + host] || ch.prCallsLeft || ch.prBlockedUntil || ch.prError)) renderPr();
});
browser.storage.local.onChanged.addListener((ch) => {
	if (ch.consent) { renderPr(); renderAccount().then(renderHistory).then(autoLoad); }
});
refresh();
showReviewCard($('review')).catch(() => {});
