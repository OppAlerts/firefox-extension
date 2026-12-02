// Site info as cards: the answer of POST /v1/siteinfo/site.
// The order of the sections is the one of the web app's Site Info page
// (src/oppalerts.com/app/actions/siteinfo_site.php, "a marketer's order",
// Ben 2026-08-31). The names say what each section holds (Ben,
// 2026-11-28): contact information, about the site, site pages, links and
// feeds, and addresses and subdomains.
// Each list is one box of rows: the value on the left and its page count on
// the right. No column headings (Ben, 2026-11-28).
// Page data is shown as text only, never as HTML.

const SHOW = 10; // rows of a list before "Show all"
const LINK_RE = /^(https?:\/\/|mailto:|tel:|callto:|sms:|fax:|whatsapp:|skype:)/i;
const PATH_TITLES = {
	about: 'About pages', affiliates: 'Affiliate pages', contact: 'Contact pages',
	events: 'Event pages', partners: 'Partner pages', press: 'Press pages',
	careers: 'Careers pages', legal: 'Legal pages',
};
export const FULL_RECORD_URL = 'https://oppalerts.com/app/siteinfo/site?site=';

const fmt = (n) => Number(n || 0).toLocaleString('en-US');

function el(tag, text, cls) {
	const e = document.createElement(tag);
	if (text != null) e.textContent = text;
	if (cls) e.className = cls;
	return e;
}

function link(href, text) {
	const a = el('a', text);
	a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
	return a;
}

// A URL or a contact link opens; a path opens on the site; other text stays
// text. The same rule as SiteInfoValueHtml() of the web app.
function value(v, host) {
	v = String(v);
	if (LINK_RE.test(v)) return link(v, v);
	if (host && v.startsWith('/')) return link('https://' + host + v, v);
	return document.createTextNode(v);
}

// "linkedin:business@example" gives "linkedin (business): example". The
// same split as SiteInfoAccountParts() of the web app.
function account(key) {
	const at = key.indexOf('@');
	if (at < 0) return key;
	const left = key.slice(0, at), name = key.slice(at + 1);
	const colon = left.indexOf(':');
	return colon < 0 ? left + ': ' + name : left.slice(0, colon) + ' (' + left.slice(colon + 1) + '): ' + name;
}

// One list. rows: [[node, pages]], most pages first. total: the full count
// on the server (it can be more than the rows that came back). key: true
// for a meta tag or link tag name, shown in the mono font.
function list(title, rows, total, key = false) {
	if (!rows.length) return null;
	total = Math.max(total, rows.length);
	const box = el('div', null, key ? 'si-block sub' : 'si-block');
	const head = el('div', null, 'si-head');
	head.append(el('span', title, key ? 'si-key' : 'si-title'), el('span', 'pages', 'si-unit'));
	const ul = el('ul', null, 'si-list');
	const foot = el('div', null, 'si-foot');
	const draw = (all) => {
		const n = all ? rows.length : Math.min(SHOW, rows.length);
		ul.replaceChildren();
		for (const [node, pages] of rows.slice(0, n)) {
			const li = el('li');
			const v = el('span', null, 'si-v');
			v.append(node.cloneNode(true));
			li.append(v, el('span', fmt(pages), 'si-n'));
			ul.append(li);
		}
		foot.replaceChildren();
		if (n < total) {
			foot.append(el('span', fmt(n) + ' of ' + fmt(total)));
			if (n < rows.length) {
				const more = el('button', 'Show all ' + fmt(rows.length), 'si-more');
				more.type = 'button';
				more.onclick = () => draw(true);
				foot.append(more);
			}
		}
		foot.hidden = !foot.childNodes.length;
	};
	draw(false);
	box.append(head, ul, foot);
	return box;
}

const byPages = (map) => Object.entries(map || {}).sort((a, b) => Number(b[1]) - Number(a[1]));

function counted(title, map, total, host) {
	return list(title, byPages(map).map(([v, n]) => [value(v, host), n]), total);
}

// A map of maps (meta tags, link tags): a title, then one list for each name.
function nested(title, map, truncated, field) {
	const keys = Object.keys(map || {}).sort();
	const lists = keys.map((k) => list(k,
		byPages(map[k]).map(([v, n]) => [value(v), n]),
		Number(truncated[field + '.' + k] ?? Object.keys(map[k] || {}).length), true)).filter(Boolean);
	if (!lists.length) return null;
	const box = el('div', null, 'si-block');
	box.append(el('div', title, 'si-head si-title'), ...lists);
	return box;
}

function locations(items, total) {
	const rows = (items || [])
		.filter((l) => l && typeof l === 'object')
		.sort((a, b) => Number(b.pages || 0) - Number(a.pages || 0))
		.map((l) => {
			const place = [l.street, l.city, [l.region, l.postal].filter(Boolean).join(' '), l.country]
				.filter(Boolean).join(', ');
			return [document.createTextNode(place || [l.lat, l.lon].join(', ')), l.pages || 0];
		});
	return list('Street addresses', rows, total);
}

// A section that opens on a click. The summary shows how many lists it has.
function section(title, blocks) {
	blocks = blocks.filter(Boolean);
	if (!blocks.length) return null;
	const d = el('details', null, 'si-sec');
	const s = el('summary', title);
	s.append(el('span', blocks.length === 1 ? '1 list' : blocks.length + ' lists', 'si-count'));
	const body = el('div', null, 'si-body');
	body.append(...blocks);
	d.append(s, body);
	return d;
}

// box: the element that gets the cards. d: the answer body.
export function renderSiteInfo(box, d) {
	box.replaceChildren();
	const site = String(d?.resolved || d?.query || '');
	if (!d?.found || !d.record) {
		box.append(el('p', 'OppAlerts has no stored data for this site.', 'note'));
		return;
	}
	const r = d.record;
	const t = d.truncated || {};
	const hosts = d.hosts || {};
	const total = (field, map) => Number(t[field] ?? Object.keys(map || {}).length);

	const stats = el('div', null, 'si-stats');
	for (const [label, n] of [
		['Pages found', r.pages], ['Social accounts', total('accounts', r.accounts)],
		['Email addresses', total('emails', r.emails)], ['Sponsored links', r.sponsored],
	]) {
		const s = el('div', null, 'si-stat');
		s.append(el('span', label, 'l'), el('span', fmt(n), 'v'));
		stats.append(s);
	}
	box.append(stats);

	// The sentences of the web app (Ben, 2026-08-31 and 2026-09-01).
	if (d.partial) box.append(el('p', 'This record was too large, so the results are shortened.', 'note'));
	if (Object.keys(t).length) box.append(el('p', 'Some lists were shortened.', 'note'));
	if (!r.pages && Object.keys(hosts).length) {
		box.append(el('p', 'OppAlerts has no pages of ' + site + ' itself. Its data is on the subdomains in "Addresses and subdomains".', 'note'));
	}

	const paths = { ...(r.paths || {}) };
	const pathList = (cat) => {
		const m = paths[cat];
		delete paths[cat];
		const title = PATH_TITLES[cat] || cat.charAt(0).toUpperCase() + cat.slice(1) + ' pages';
		return m ? counted(title, m, total('paths.' + cat, m), site) : null;
	};
	const accounts = list('Social accounts',
		byPages(r.accounts).map(([k, n]) => [document.createTextNode(account(k)), n]), total('accounts', r.accounts));

	const sections = [
		section('Contact information', [
			accounts,
			counted('Email addresses', r.emails, total('emails', r.emails)),
			counted('Phone numbers', r.phones, total('phones', r.phones)),
			pathList('contact'),
		]),
		section('About the site', [
			nested('Meta tags', r.metas, t, 'metas'),
			pathList('about'),
			counted('Page titles', r.titles, total('titles', r.titles)),
		]),
		section('Site pages', [
			pathList('partners'), pathList('affiliates'), pathList('events'),
			...Object.keys(paths).map(pathList),
		]),
		section('Links and feeds', [
			counted('Other social links', r.social, total('social', r.social)),
			counted('Feeds', r.feeds, total('feeds', r.feeds)),
			counted('Profile links (rel=me)', r.rel_me, total('rel_me', r.rel_me)),
			nested('Link tags', r.links, t, 'links'),
		]),
		section('Addresses and subdomains', [
			locations(r.locations, Number(t.locations ?? (r.locations || []).length)),
			list('Subdomains', byPages(hosts).map(([h, n]) => [document.createTextNode(h), n]), total('hosts', hosts)),
		]),
	].filter(Boolean);
	if (sections.length) sections[0].open = true;
	box.append(...sections);

	const p = el('p', null, 'small si-full');
	p.append(link(FULL_RECORD_URL + encodeURIComponent(site), 'See all site info in OppAlerts'));
	box.append(p);
}
