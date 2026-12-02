// OppAlerts test build settings.
// The redirect URL of this extension is fixed by the "key" in manifest.json:
//   https://idaeppfaijhoidgfmfedmphddjjogjmj.chromiumapp.org/
export const AUTH_URL   = 'https://auth.oppalerts.com';
export const API_URL    = 'https://api.oppalerts.com/v1';
// From POST https://auth.oppalerts.com/register (see README.md).
// Empty means "Sign in" shows an error.
export const CLIENT_ID  = 'oac_58264ceb90b3818816161201';
// Read and write from the first sign-in (Ben, 2026-11-28): the save
// feature comes later, and a new scope then would make every user sign in
// again.
export const SCOPE      = 'api:read api:write';
// The Free PageRank API: no login, limits by IP address.
export const PR_API     = 'https://pagerank-api.oppalerts.com/api';
// The "Create your free account" button opens the free account page (Ben,
// 2026-11-29). It opened the home page from 2026-11-27.
export const SIGNUP_URL = 'https://oppalerts.com/free-account';
// The "Report a bug" link at the bottom of the side panel: the bug form of
// the GitHub repository (Ben, 2026-12-01). main.build_firefox.php changes it
// to the Firefox repository.
export const BUG_URL = 'https://github.com/OppAlerts/firefox-extension/issues/new/choose';
// The websites that link highlighting and "On this page" read. Optional: the
// extension asks for them on first use (Ben, 2026-11-28, option B1).
export const PAGE_ORIGINS = ['http://*/*', 'https://*/*'];
// The review card (review.js; Ben, 2026-11-28). Change the numbers here.
export const REVIEW = {
	on:             false, // false: the card never shows
	firstAfterDays: 3,   // days of use before the first ask
	laterDays:      7,  // calendar days from one ask to the next
	maxAsks:        3,    // asks in total, then never again
	delaySeconds:   1.5,  // after the side panel opens, the card rises up
	url:            'https://addons.mozilla.org/firefox/addon/firefox-extension@oppalerts.com/reviews/',   // '': the review page of this extension's own store ID
	storeName:      'Firefox Add-ons',   // the store name in the card text, when url is set
};
