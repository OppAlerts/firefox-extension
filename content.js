// Step 2: mark each link by its rel value and count the links.
// The script adds one data attribute to each link. It does not change
// the link target or the page layout. content.css draws the outlines.
(() => {
	// One color per link. Priority when a link has more than one token.
	const PRIORITY = ['sponsored', 'ugc', 'nofollow'];

	function scan() {
		const counts = { total: 0, followed: 0, nofollow: 0, sponsored: 0, ugc: 0 };
		for (const a of document.querySelectorAll('a[href]')) {
			let url;
			try { url = new URL(a.href, location.href); } catch { continue; }
			if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
			const tokens = (a.getAttribute('rel') || '').toLowerCase().split(/\s+/).filter(Boolean);
			counts.total++;
			let shown = 'followed';
			for (const t of PRIORITY) {
				if (tokens.includes(t)) { counts[t]++; if (shown === 'followed') shown = t; }
			}
			if (shown === 'followed') counts.followed++;
			a.setAttribute('data-oa-rel', shown);
		}
		return counts;
	}

	//------------------------------------------------------------------------
	// Page facts for the side panel: meta tags, JSON-LD, social profiles,
	// feeds, and contacts. Read from this page only. Nothing is sent.
	const SOCIAL = {
		'x.com': 'X', 'twitter.com': 'X', 'facebook.com': 'Facebook', 'linkedin.com': 'LinkedIn',
		'instagram.com': 'Instagram', 'youtube.com': 'YouTube', 'tiktok.com': 'TikTok',
		'pinterest.com': 'Pinterest', 'github.com': 'GitHub', 'threads.net': 'Threads',
		'threads.com': 'Threads', 'bsky.app': 'Bluesky', 'reddit.com': 'Reddit', 'medium.com': 'Medium',
	};
	const MAX = 25; // per list

	const meta = (key) => {
		const el = document.querySelector(`meta[property="${key}" i], meta[name="${key}" i]`);
		return (el?.getAttribute('content') || '').trim();
	};
	const add = (set, v) => { v = String(v || '').trim(); if (v && set.size < MAX) set.add(v); };
	const socialName = (href) => {
		try {
			const u = new URL(href, location.href);
			if (!/^https?:$/.test(u.protocol)) return '';
			const h = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
			if (!SOCIAL[h] || u.pathname.length < 2) return '';
			// Skip share buttons and intent links.
			if (/\/(share|sharer|intent|shareArticle)\b/i.test(u.pathname + u.search)) return '';
			return SOCIAL[h];
		} catch { return ''; }
	};
	const names = (v) => [].concat(v || []).map((x) => (typeof x === 'string' ? x : x?.name || '')).filter(Boolean);

	function jsonLd() {
		const out = { types: new Set(), authors: new Set(), publisher: new Set(), headline: '',
			published: '', modified: '', sameAs: new Set() };
		const nodes = [];
		for (const el of document.querySelectorAll('script[type="application/ld+json"]')) {
			try {
				const j = JSON.parse(el.textContent);
				for (const n of [].concat(j)) nodes.push(...[].concat(n?.['@graph'] || n));
			} catch { /* bad JSON on the page */ }
		}
		for (const n of nodes) {
			if (!n || typeof n !== 'object') continue;
			for (const t of [].concat(n['@type'] || [])) add(out.types, t);
			names(n.author).forEach((a) => add(out.authors, a));
			names(n.creator).forEach((a) => add(out.authors, a));
			names(n.publisher).forEach((a) => add(out.publisher, a));
			if (!out.headline && n.headline) out.headline = String(n.headline);
			if (!out.published && n.datePublished) out.published = String(n.datePublished);
			if (!out.modified && n.dateModified) out.modified = String(n.dateModified);
			for (const u of [].concat(n.sameAs || [])) if (typeof u === 'string') add(out.sameAs, u);
		}
		return out;
	}

	function pageFacts() {
		const ld = jsonLd();
		const authors = new Set([...ld.authors]);
		add(authors, meta('author'));
		add(authors, meta('article:author'));

		const social = new Map(); // url -> network
		for (const u of [...ld.sameAs]) { const n = socialName(u); if (n) social.set(u, n); }
		for (const a of document.querySelectorAll('a[href]')) {
			if (social.size >= MAX) break;
			const n = socialName(a.href);
			if (n) social.set(a.href.split('#')[0], n);
		}

		const feeds = new Set();
		for (const l of document.querySelectorAll('link[rel~="alternate" i][href]')) {
			if (/(rss|atom)\+xml/i.test(l.type)) add(feeds, l.href);
		}

		const emails = new Set(), phones = new Set();
		for (const a of document.querySelectorAll('a[href^="mailto:" i]')) {
			add(emails, decodeURIComponent(a.getAttribute('href').slice(7).split('?')[0]).toLowerCase());
		}
		for (const a of document.querySelectorAll('a[href^="tel:" i]')) {
			add(phones, decodeURIComponent(a.getAttribute('href').slice(4)));
		}
		const text = (document.body?.innerText || '').slice(0, 300000);
		for (const m of text.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,24}/gi)) add(emails, m[0].toLowerCase());

		const canonical = document.querySelector('link[rel="canonical" i]')?.href || '';
		return {
			page: {
				'Title': document.title.trim(),
				'Description': meta('description') || meta('og:description'),
				'Canonical URL': canonical,
				'Robots': meta('robots'),
				'Language': document.documentElement.lang || '',
				'Site software': meta('generator'),
			},
			article: {
				'Author': [...authors],
				'Publisher': [...ld.publisher].concat(meta('og:site_name') ? [meta('og:site_name')] : [])
					.filter((v, i, a) => a.indexOf(v) === i),
				'Published': ld.published || meta('article:published_time'),
				'Modified': ld.modified || meta('article:modified_time'),
				'X account': [meta('twitter:site'), meta('twitter:creator')].filter((v, i, a) => v && a.indexOf(v) === i),
				'Page type': ld.types.size ? [...ld.types].join(', ') : meta('og:type'),
			},
			social: [...social].map(([url, network]) => ({ network, url })),
			feeds: [...feeds],
			emails: [...emails],
			phones: [...phones],
		};
	}

	// The "Highlight links" setting is saved in browser.storage.local and
	// applies to every tab. Default: off (Ben, 2026-11-28).
	const root = document.documentElement;
	const apply = (on) => root.setAttribute('data-oa-hl', on === true ? '1' : '0');
	let counts = scan();
	browser.storage.local.get('highlight').then((s) => apply(s.highlight));
	browser.storage.onChanged.addListener((ch, area) => {
		if (area === 'local' && ch.highlight) apply(ch.highlight.newValue);
	});

	browser.runtime.onMessage.addListener((msg, _sender, reply) => {
		if (msg?.type === 'oa-links') {
			counts = scan();
			reply({ counts });
		} else if (msg?.type === 'oa-page') {
			reply(pageFacts());
		}
	});
})();
