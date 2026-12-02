// The PageRank history chart of the side panel. Own code, no chart library,
// so the extension stays small: one SVG with a line for the domain and a
// line for the host.
// - The y axis is always 0 to 100, the scale of the scores.
// - The x axis is time. Crawl months are not evenly spaced, so each point is
//   at its own month.
// - A month with no score is a gap in its line.
// - The colors come from panel.css (classes), so a theme change needs no new
//   drawing.
const NS = 'http://www.w3.org/2000/svg';

// The sizes follow the text size of the side panel (--fs, 10 to 24): the
// labels are 10/14 of it (panel.css, .chart text), and the margins make room
// for "100" on the left and the years at the bottom.
function sizes() {
	const fs  = parseFloat(getComputedStyle(document.documentElement).fontSize) || 14;
	const lab = 10 * fs / 14;
	return {
		HEIGHT: Math.round(150 + lab * 2),
		PAD: { left: Math.round(lab * 2 + 8), right: 10, top: 8, bottom: Math.round(lab + 10) },
		lab,
	};
}

function add(parent, tag, attrs) {
	const e = document.createElementNS(NS, tag);
	for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
	parent.appendChild(e);
	return e;
}

const monthOf = (date) => {
	const [y, m] = date.split('-').map(Number);
	return y * 12 + m - 1;
};

// box: the element that gets the chart. history: [{ date: 'YYYY-MM',
// pr_domain, pr_host }], oldest first, at least 1 entry. onPoint(entry): the
// month under the pointer, and the newest month when the pointer leaves.
export function drawHistory(box, history, onPoint) {
	const { HEIGHT, PAD, lab } = sizes();
	const width  = Math.max(160, box.clientWidth);
	const months = history.map((h) => monthOf(h.date));
	const first  = months[0];
	const span   = Math.max(1, months[months.length - 1] - first);
	const plotW  = width - PAD.left - PAD.right;
	const plotH  = HEIGHT - PAD.top - PAD.bottom;
	const x = (m) => PAD.left + plotW * (m - first) / span;
	const y = (v) => PAD.top + plotH * (1 - v / 100);

	const svg = add(document.createDocumentFragment(), 'svg', {
		width, height: HEIGHT, viewBox: `0 0 ${width} ${HEIGHT}`,
		class: 'chart', role: 'img', 'aria-label': 'PageRank history chart',
	});

	// Grid lines and labels at 0, 25, 50, 75, and 100.
	for (const v of [0, 25, 50, 75, 100]) {
		add(svg, 'line', { x1: PAD.left, x2: width - PAD.right, y1: y(v), y2: y(v), class: 'grid' });
		add(svg, 'text', { x: PAD.left - 5, y: y(v) + lab * 0.35, class: 'ylabel' }).textContent = v;
	}

	// Year labels at January. As many as fit: a year label is about 2.8
	// label heights wide, with room between labels.
	const year0 = Math.ceil(first / 12);
	const yearN = Math.floor((first + span) / 12);
	const each  = Math.ceil(lab * 3.6);
	const step  = Math.max(1, Math.ceil((yearN - year0 + 1) / Math.max(1, Math.floor(plotW / each))));
	for (let yr = year0; yr <= yearN; yr += step) {
		const px = x(yr * 12);
		if (px > width - lab * 1.4) break;
		add(svg, 'line', { x1: px, x2: px, y1: HEIGHT - PAD.bottom, y2: HEIGHT - PAD.bottom + 3, class: 'grid' });
		add(svg, 'text', { x: px, y: HEIGHT - 5, class: 'xlabel' }).textContent = yr;
	}

	// The 2 lines. A month alone between 2 gaps gets a small dot.
	for (const [key, cls] of [['pr_domain', 'domain'], ['pr_host', 'host']]) {
		let d = '';
		history.forEach((h, i) => {
			if (h[key] == null) return;
			const prev = i > 0 ? history[i - 1][key] : null;
			const next = i + 1 < history.length ? history[i + 1][key] : null;
			const px = x(months[i]).toFixed(1);
			const py = y(h[key]).toFixed(1);
			d += (prev == null ? 'M' : 'L') + px + ' ' + py;
			if (prev == null && next == null) add(svg, 'circle', { cx: px, cy: py, r: 1.5, class: 'pt ' + cls });
		});
		if (d) add(svg, 'path', { d, class: 'line ' + cls });
	}

	// The pointer: a dashed line and a dot on each line at the nearest month.
	const cursor = add(svg, 'line', { y1: PAD.top, y2: HEIGHT - PAD.bottom, class: 'cursor' });
	const dots = {
		pr_domain: add(svg, 'circle', { r: 3, class: 'dot domain' }),
		pr_host:   add(svg, 'circle', { r: 3, class: 'dot host' }),
	};
	const pick = (i) => {
		const h  = history[i];
		const px = x(months[i]);
		cursor.setAttribute('x1', px);
		cursor.setAttribute('x2', px);
		for (const [key, dot] of Object.entries(dots)) {
			dot.style.display = h[key] == null ? 'none' : '';
			if (h[key] != null) { dot.setAttribute('cx', px); dot.setAttribute('cy', y(h[key])); }
		}
		onPoint(h);
	};
	svg.addEventListener('pointermove', (e) => {
		const px = e.clientX - svg.getBoundingClientRect().left;
		let best = 0;
		for (let i = 1; i < months.length; i++) {
			if (Math.abs(x(months[i]) - px) < Math.abs(x(months[best]) - px)) best = i;
		}
		pick(best);
	});
	svg.addEventListener('pointerleave', () => pick(history.length - 1));
	pick(history.length - 1);
	box.replaceChildren(svg);
}
