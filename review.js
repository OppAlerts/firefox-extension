// The review card: asks the user for a store review (Ben, 2026-11-28).
// The numbers are in REVIEW in config.js.
// - A "day of use" is a local day on which the side panel opened or the
//   badge got a PageRank answer. One write a day at most.
// - The first ask comes after REVIEW.firstAfterDays days of use.
// - Each time the card shows, it counts as 1 ask. The next ask comes
//   REVIEW.laterDays calendar days later, if the user did not finish.
// - "I already left a review" and "No thanks" end the asks (Ben,
//   2026-11-28). "Leave a review" opens the store page and closes the
//   card, and the asks go on: a click is not a review. "Later" closes
//   the card.
// - At most REVIEW.maxAsks asks.
// - Everything is in browser.storage.local, key "review". No host name is
//   saved and nothing is sent to a server.
//
// To test (side panel console, right-click the panel, "Inspect"):
//   await browser.storage.local.set({ review: { days: 99, lastDay: '', asks: 0, nextAt: 0, done: false } })
// then close and open the side panel. To start over:
//   await browser.storage.local.remove('review')
import { REVIEW } from './config.js';
import { localDay } from './pagerank.js';

const KEY = 'review';
const DAY_MS = 24 * 60 * 60 * 1000;

async function load() {
	const v = (await browser.storage.local.get(KEY))[KEY];
	return { days: 0, lastDay: '', asks: 0, nextAt: 0, done: false, ...(v || {}) };
}
const save = (r) => browser.storage.local.set({ [KEY]: r });

// Adds 1 day of use, once each local day. background.js and panel.js call it.
export async function noteUseDay() {
	const r = await load();
	const today = localDay();
	if (r.lastDay === today) return;
	r.lastDay = today;
	r.days++;
	await save(r);
}

// The store page of this install, and its name for the card text.
function store() {
	const id = browser.runtime.id;
	if (REVIEW.url) return { name: REVIEW.storeName, url: REVIEW.url }; // Firefox: main.build_firefox.php sets both
	if (/\bEdg\//.test(navigator.userAgent)) {
		return { name: 'Edge Add-ons', url: REVIEW.url || 'https://microsoftedge.microsoft.com/addons/detail/' + id };
	}
	return { name: 'Chrome Web Store', url: REVIEW.url || 'https://chromewebstore.google.com/detail/' + id + '/reviews' };
}

function due(r) {
	if (!REVIEW.on || r.done || r.asks >= REVIEW.maxAsks) return false;
	if (r.days < REVIEW.firstAfterDays) return false;
	return Date.now() >= r.nextAt;
}

// The side panel calls this once when it opens. box: the card element of
// panel.html.
export async function showReviewCard(box) {
	await noteUseDay();
	const r = await load();
	if (!due(r)) return;
	r.asks++;
	r.nextAt = Date.now() + REVIEW.laterDays * DAY_MS;
	await save(r);

	const s = store();
	box.querySelector('[data-review-store]').textContent = s.name;
	const close = (done) => async () => {
		box.classList.remove('up');
		if (done) await save({ ...(await load()), done: true });
	};
	const go = box.querySelector('[data-review-go]');
	go.href = s.url;
	go.addEventListener('click', close(false));
	box.querySelector('[data-review-later]').onclick = close(false);
	box.querySelector('[data-review-done]').onclick = close(true);
	box.querySelector('[data-review-never]').onclick = close(true);

	box.hidden = false;
	setTimeout(() => box.classList.add('up'), REVIEW.delaySeconds * 1000);
}
