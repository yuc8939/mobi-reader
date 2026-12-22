// theme-init.js — apply saved theme / font / size / front-light before first paint
// (avoids a flash of the wrong appearance)
try {
  document.documentElement.dataset.theme = localStorage.getItem('pw-theme') || 'paper';
  document.documentElement.dataset.font = localStorage.getItem('pw-font') || 'song';
} catch (e) { /* defaults */ }
try {
  const s = parseFloat(localStorage.getItem('pw-size'));
  if (!isNaN(s) && s > 0) document.documentElement.style.setProperty('--content-base', s + 'px');
} catch (e) {}
try {
  // veil opacity: 100% light => invisible, 0% => fully dark tint (0.82)
  const lv = document.getElementById('light-veil');
  if (lv) {
    const b = parseInt(localStorage.getItem('pw-light'), 10);
    const pct = isNaN(b) ? 80 : b;
    lv.style.opacity = String(0.82 * (1 - pct / 100));
  }
} catch (e) {}
