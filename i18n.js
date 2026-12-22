// i18n.js — tiny interface-language layer (renderer process)
// Packs live in locales/*.js (loaded via <script> before this file; CSP-safe, no fetch).
// Static DOM text is translated through data-i18n* attributes; dynamic text goes
// through i18n.t(key, ...args). Choice persists to localStorage 'pw-lang'
// (same pattern as pw-esc-action); default follows the OS language.
'use strict';
(function () {
  const PACKS = (typeof window !== 'undefined' && window.I18N_PACKS) || {};
  const SUPPORTED = ['zh-CN', 'en-US'];
  const STORE_KEY = 'pw-lang';

  function detect() {
    try {
      const saved = localStorage.getItem(STORE_KEY);
      if (saved && SUPPORTED.indexOf(saved) >= 0) return saved;
    } catch (e) { /* storage unavailable */ }
    let nav = '';
    try { nav = String(navigator.language || '').toLowerCase(); } catch (e) {}
    return nav.indexOf('zh') === 0 ? 'zh-CN' : 'en-US';
  }

  let lang = detect();

  function dict(l) { return PACKS[l] || {}; }

  // t(key, arg0, arg1, ...) — {0}/{1}… placeholders; falls back to zh-CN, then the key itself.
  function t(key) {
    const args = Array.prototype.slice.call(arguments, 1);
    let s = dict(lang)[key];
    if (s == null && lang !== 'zh-CN') s = dict('zh-CN')[key];
    if (s == null) return key;
    for (let i = 0; i < args.length; i++) {
      s = s.split('{' + i + '}').join(String(args[i]));
    }
    return s;
  }

  // Apply translations to static DOM text under root (default: whole document).
  function apply(root) {
    const r = root || document;
    r.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.getAttribute('data-i18n')); });
    r.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = t(el.getAttribute('data-i18n-title')); });
    r.querySelectorAll('[data-i18n-placeholder]').forEach((el) => { el.placeholder = t(el.getAttribute('data-i18n-placeholder')); });
    r.querySelectorAll('[data-i18n-aria-label]').forEach((el) => { el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria-label'))); });
    try { document.documentElement.lang = lang; } catch (e) {}
  }

  // Switch language: persist, re-translate static DOM, notify listeners
  // ('pw-lang-changed' — renderer.js refreshes dynamic labels + tells main).
  function setLang(l) {
    if (SUPPORTED.indexOf(l) < 0 || l === lang) return;
    lang = l;
    try { localStorage.setItem(STORE_KEY, l); } catch (e) {}
    apply(document);
    window.dispatchEvent(new CustomEvent('pw-lang-changed', { detail: { lang: l } }));
  }

  window.i18n = {
    t: t,
    apply: apply,
    setLang: setLang,
    supported: SUPPORTED.slice(),
    get lang() { return lang; },
  };
})();