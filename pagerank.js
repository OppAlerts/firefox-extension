// The Free PageRank API client. background.js (the badge) and panel.js (the
// history) both use it. No token and no cookie is sent with these requests.
import { PR_API } from './config.js';

// The host name of a tab URL, or '' when the API does not take it: not http
// or https, an IP address, localhost, .local, .internal, no dot, or over 128
// bytes. The same rules as CleanHost() in
// src/apps/PageRankAPIServer/main.PageRankAPIServer.cpp. The browser gives
// the host in punycode already.
export function hostOf(url) {
	let u;
	try { u = new URL(url); } catch { return ''; }
	if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
	const h = u.hostname.toLowerCase().replace(/\.$/, '');
	if (h.length > 128 || !/^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(h)) return '';
	if (/(^|\.)-/.test(h) || /^[\d.]+$/.test(h)) return '';
	if (/(^|\.)(localhost|local|internal)$/.test(h)) return '';
	return h;
}

// The local date, YYYY-MM-DD. The cache of the extension ends at local
// midnight (plan.md section 5).
export function localDay(d = new Date()) {
	const p = (n) => String(n).padStart(2, '0');
	return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

// GET one route, for example '/current/example.com'. Returns { http, data }
// and never throws. A network error gives http 0 and data null.
// The badge and the side panel share the 1 request a second of the IP
// address. So a 429 with limit_name "per_second" waits retry_after_seconds
// and tries again, at most 2 more times.
export async function prGet(path) {
	for (let tries = 0; ; tries++) {
		let r, data = null;
		try {
			r = await fetch(PR_API + path, { cache: 'no-store', credentials: 'omit' });
			data = await r.json().catch(() => null);
		} catch {
			return { http: 0, data: null };
		}
		if (r.status === 429 && data?.limit_name === 'per_second' && tries < 2) {
			const wait = (Number(data.retry_after_seconds) || 1) * 1000 + 100;
			await new Promise((done) => setTimeout(done, wait));
			continue;
		}
		return { http: r.status, data };
	}
}

// One sentence for the user about a failed request.
export function errorText(http, data) {
	if (http === 0) return 'OppAlerts PageRank is not reachable. Check the connection, then try again.';
	if (http === 429 && data?.limit_name === 'per_second') return 'Too many requests in one second. Try again.';
	if (http === 502 || http === 503 || http === 504) {
		return 'OppAlerts PageRank is temporarily unavailable. Try again in a minute.';
	}
	if (data?.error_message) return data.error_message;
	return 'OppAlerts PageRank gave HTTP ' + http + '.';
}
