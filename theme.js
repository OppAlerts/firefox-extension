// Runs in <head> before the first paint: the saved choices of the theme
// button and the text size menu. With no saved theme, panel.css follows the
// system setting, and light when the system has no setting. With no saved
// text size, panel.css uses 14.
try {
	const t = localStorage.getItem('theme');
	if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
	const fs = Number(localStorage.getItem('fontSize'));
	if (fs >= 10 && fs <= 24) document.documentElement.style.setProperty('--fs', String(fs));
} catch { /* no localStorage: the defaults */ }
