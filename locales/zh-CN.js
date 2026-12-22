// locales/zh-CN.js — 简体中文语言包（默认）
// 由 i18n.js（渲染进程 <script>）与 main.js（require）共同读取；
// 键名与 en-US.js 一一对应。{0}/{1}… 为占位符。
'use strict';
(function (root) {
root.I18N_PACKS = root.I18N_PACKS || {};
root.I18N_PACKS['zh-CN'] = {
  // ---- library / shelf ----
  'lib.title': '我的图书馆',
  'open.book': '＋ 打开书籍',
  'open.bookShort': '打开书籍',
  'open.dir': '打开目录',
  'search.placeholder': '按书名 / 作者搜索…',
  'search.clear': '清除搜索',
  'search.noMatch': '没有匹配「{0}」的书',
  'empty.sub': 'Kindle 质感 · MOBI 电子书阅读器',
  'empty.hint': '支持 .mobi / .azw / .azw3 / .prc · 打开过的书会出现在书架上',
  'unknown.book': '未知书籍',
  'unknown.author': '未知作者',
  'progress.chapter': '第 {0} 章',
  'remove.title': '从书架移除',
  'remove.confirm': '确定从书架移除「{0}」？\n（不会删除原文件）',

  // ---- topbar / controls ----
  'topbar.toc': '目录 (T)',
  'mode.toggle': '分页 / 连续滚动',
  'font.toggle': '切换字体（宋 / 楷 / 黑）',
  'size.adjust': '调整字号',
  'settings.title': '设置',
  'repaginating': '重新分页中…',
  'footnote.close': '关闭注释',
  'resize.hint': '拖动调整阅读区域大小',

  // ---- menus ----
  'menu.saveAs': '另存为…',
  'menu.reveal': '打开所在目录',
  'menu.restore': '恢复显示',
  'menu.quit': '退出程序',

  // ---- panels ----
  'light.title': '背光灯',
  'light.minusTitle': '背光灯 −5%',
  'light.minusAria': '背光灯减一档',
  'light.plusTitle': '背光灯 +5%',
  'light.plusAria': '背光灯加一档',
  'panel.size': '字号',
  'size.minusTitle': '字号 −1 档',
  'size.minusAria': '字号减一档',
  'size.plusTitle': '字号 +1 档',
  'size.plusAria': '字号加一档',
  'panel.weight': '字重',
  'weight.minusTitle': '字重 −1 档',
  'weight.minusAria': '字重减一档',
  'weight.plusTitle': '字重 +1 档',
  'weight.plusAria': '字重加一档',

  // ---- settings panel ----
  'settings.escTitle': '选择ESC键的功能',
  'settings.escQuit': '退出程序',
  'settings.escTray': '最小化到托盘',
  'settings.escNoodle': '盖泡面',
  'settings.language': '界面语言',

  // ---- toc / noodle ----
  'toc.title': '目录',
  'toc.empty': '本书没有可用的目录',
  'noodle.time': '🍜 泡面时间',
  'noodle.hint': '🍜 泡面时间 · 点击设备或按 Esc 恢复',

  // ---- themes / fonts ----
  'theme.toggle': '切换主题',
  'theme.paper': '暖纸色',
  'theme.eink': 'E-Ink 灰阶',
  'theme.night': '夜间',
  'toast.theme': '主题：{0}',
  'font.song': '宋体',
  'font.kai': '楷体',
  'font.hei': '黑体',
  'font.toggleCurrent': '切换字体（当前：{0}）',
  'toast.font': '字体：{0}',

  // ---- modes ----
  'mode.tipPaged': '自动分页（Kindle 式）— 点击切换为连续滚动',
  'mode.tipScroll': '连续滚动 — 点击切换为自动分页',
  'toast.modePaged': '已切换：自动分页',
  'toast.modeScroll': '已切换：连续滚动',

  // ---- toasts / errors (renderer) ----
  'page.of': '页 {0} / {1}',
  'footnote.num': '注释 {0}',
  'err.loadChapter': '无法加载章节',
  'toast.loadFailed': '加载失败：{0}',
  'toast.lastPage': '已经是最后一页了',
  'toast.jumpFailed': '跳转失败：{0}',
  'toast.tocNotFound': '无法定位该目录条目',
  'toast.targetNotFound': '未找到目标位置，已回到章首',
  'toast.scanning': '正在扫描目录…',
  'toast.importFailed': '导入失败：{0}',
  'toast.noBooksInDir': '该目录下没有支持格式的书籍（.mobi/.azw/.azw3/.prc）',
  'toast.added': '已加入 {0} 本',
  'toast.skipped': '{0} 本已在书架上',
  'unknown.file': '未知文件',
  'toast.parseFailed': '{0} 本解析失败已跳过（首个：{1}）',
  'toast.importDirFailed': '目录导入失败：{0}',
  'toast.opening': '正在打开…',
  'toast.openFailed': '打开失败：{0}',
  'toast.cannotOpen': '无法打开：{0}',
  'unknown.error': '未知错误',
  'toast.savedTo': '已保存到：{0}',
  'toast.saveFailed': '保存失败：{0}',
  'toast.revealFailed': '无法打开所在目录：{0}',
  'drop.hint': '松开以打开书籍',
  'drop.noPaths': '无法读取文件路径，请重试',
  'drop.unsupported': '不支持的文件格式：{0}',

  // ---- main process (dialogs / tray) ----
  'main.dialog.openDir': '选择书籍目录',
  'main.dialog.saveAs': '另存为…',
  'main.dialog.allFiles': '所有文件',
  'main.tray.show': '显示',
  'main.err.missingDirParam': '缺少目录参数',
  'main.err.dirUnreadable': '目录不存在或不可读',
  'main.err.notADirectory': '所选路径不是目录',
  'main.err.cannotReadDir': '目录无法读取',
  'main.err.fileMissing': '文件不存在或已移动',
  'main.err.missingFilePath': '缺少文件路径',
};
})(typeof window !== 'undefined' ? window : globalThis);