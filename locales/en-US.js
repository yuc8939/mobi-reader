// locales/en-US.js — English language pack
// Loaded by i18n.js (renderer <script>) and main.js (require); keys mirror zh-CN.js. {0}/{1}… are placeholders.
'use strict';
(function (root) {
root.I18N_PACKS = root.I18N_PACKS || {};
root.I18N_PACKS['en-US'] = {
  // ---- library / shelf ----
  'lib.title': 'My Library',
  'open.book': '+ Open Book',
  'open.bookShort': 'Open Book',
  'open.dir': 'Open Folder',
  'search.placeholder': 'Search by title / author…',
  'search.clear': 'Clear search',
  'search.noMatch': 'No books match "{0}"',
  'empty.sub': 'Kindle feel · MOBI ebook reader',
  'empty.hint': 'Supports .mobi / .azw / .azw3 / .prc · opened books appear on the shelf',
  'unknown.book': 'Unknown book',
  'unknown.author': 'Unknown author',
  'progress.chapter': 'Chapter {0}',
  'remove.title': 'Remove from shelf',
  'remove.confirm': 'Remove "{0}" from the shelf?\nThe original file is not deleted.',

  // ---- topbar / controls ----
  'topbar.toc': 'Contents (T)',
  'mode.toggle': 'Paged / continuous scroll',
  'font.toggle': 'Toggle font (Song / Kai / Hei)',
  'size.adjust': 'Adjust font size',
  'settings.title': 'Settings',
  'repaginating': 'Repaginating…',
  'footnote.close': 'Close note',
  'resize.hint': 'Drag to resize the reading area',

  // ---- menus ----
  'menu.saveAs': 'Save As…',
  'menu.reveal': 'Open in Folder',
  'menu.restore': 'Restore',
  'menu.quit': 'Quit',

  // ---- panels ----
  'light.title': 'Backlight',
  'light.minusTitle': 'Backlight −5%',
  'light.minusAria': 'Decrease backlight one step',
  'light.plusTitle': 'Backlight +5%',
  'light.plusAria': 'Increase backlight one step',
  'panel.size': 'Font size',
  'size.minusTitle': 'Font size −1 step',
  'size.minusAria': 'Decrease font size one step',
  'size.plusTitle': 'Font size +1 step',
  'size.plusAria': 'Increase font size one step',
  'panel.weight': 'Weight',
  'weight.minusTitle': 'Weight −1 step',
  'weight.minusAria': 'Decrease text weight one step',
  'weight.plusTitle': 'Weight +1 step',
  'weight.plusAria': 'Increase text weight one step',

  // ---- settings panel ----
  'settings.escTitle': 'What the Esc key does',
  'settings.escQuit': 'Quit',
  'settings.escTray': 'Minimize to tray',
  'settings.escNoodle': 'Noodle mode',
  'settings.language': 'Interface language',

  // ---- toc / noodle ----
  'toc.title': 'Contents',
  'toc.empty': 'This book has no table of contents',
  'noodle.time': '🍜 Noodle time',
  'noodle.hint': '🍜 Noodle time · click the device or press Esc to restore',

  // ---- themes / fonts ----
  'theme.toggle': 'Toggle theme',
  'theme.paper': 'Warm paper',
  'theme.eink': 'E-Ink grayscale',
  'theme.night': 'Night',
  'toast.theme': 'Theme: {0}',
  'font.song': 'Song',
  'font.kai': 'Kai',
  'font.hei': 'Hei',
  'font.toggleCurrent': 'Toggle font (current: {0})',
  'toast.font': 'Font: {0}',

  // ---- modes ----
  'mode.tipPaged': 'Auto-paging (Kindle style) — click for continuous scroll',
  'mode.tipScroll': 'Continuous scroll — click for auto-paging',
  'toast.modePaged': 'Switched: auto-paging',
  'toast.modeScroll': 'Switched: continuous scroll',

  // ---- toasts / errors (renderer) ----
  'page.of': 'Page {0} of {1}',
  'footnote.num': 'Note {0}',
  'err.loadChapter': 'Unable to load chapter',
  'toast.loadFailed': 'Load failed: {0}',
  'toast.lastPage': 'Already on the last page',
  'toast.jumpFailed': 'Jump failed: {0}',
  'toast.tocNotFound': 'Cannot locate this contents entry',
  'toast.targetNotFound': 'Target not found — back to chapter start',
  'toast.scanning': 'Scanning folder…',
  'toast.importFailed': 'Import failed: {0}',
  'toast.noBooksInDir': 'No supported books in this folder (.mobi/.azw/.azw3/.prc)',
  'toast.added': '{0} book(s) added',
  'toast.skipped': '{0} already on the shelf',
  'unknown.file': 'unknown file',
  'toast.parseFailed': '{0} book(s) failed to parse and were skipped (first: {1})',
  'toast.importDirFailed': 'Folder import failed: {0}',
  'toast.opening': 'Opening…',
  'toast.openFailed': 'Open failed: {0}',
  'toast.cannotOpen': 'Cannot open: {0}',
  'unknown.error': 'unknown error',
  'toast.savedTo': 'Saved to: {0}',
  'toast.saveFailed': 'Save failed: {0}',
  'toast.revealFailed': 'Cannot open folder: {0}',
  'drop.hint': 'Release to open books',
  'drop.noPaths': 'Could not read file paths, please retry',
  'drop.unsupported': 'Unsupported file format: {0}',

  // ---- main process (dialogs / tray) ----
  'main.dialog.openDir': 'Select book folder',
  'main.dialog.saveAs': 'Save As…',
  'main.dialog.allFiles': 'All Files',
  'main.tray.show': 'Show',
  'main.err.missingDirParam': 'Missing directory parameter',
  'main.err.dirUnreadable': 'Directory does not exist or is unreadable',
  'main.err.notADirectory': 'The selected path is not a directory',
  'main.err.cannotReadDir': 'Directory cannot be read',
  'main.err.fileMissing': 'File does not exist or has been moved',
  'main.err.missingFilePath': 'Missing file path',
};
})(typeof window !== 'undefined' ? window : globalThis);