// Runs before the page paints so there is no flash of the wrong theme. Dark is the default.
try { document.documentElement.classList.toggle('dark', localStorage.getItem('prr_theme') !== 'light'); } catch { /* private mode */ }
