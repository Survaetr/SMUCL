'use strict';
/* global smucl */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const api = window.smucl;

const S = {
  settings: null,
  javaList: [],
  dirs: [],
  installed: [],
  manifest: null,
  manifestLoading: false,
  filter: 'all',
  search: '',
  installing: new Map(),
  selected: '', // `${dir}|${id}`
  running: null,
  memoryTotal: 16384,
  logOpen: false,
  latest: null,
  updateDismissed: null,
  saves: null,
  savesLoading: false,
  appInfo: null,
  updateInfo: null,
  updateState: null,
  updatePrompted: null,
};

/* ---------------------------------------------------------------- 主题 */
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const THEME_ICON = {
  // 当前深色 → 按钮展示太阳（点击切浅色）；当前浅色 → 展示月亮
  sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.6v2.2M12 19.2v2.2M4.3 12H2.1M21.9 12h-2.2M6.5 6.5 4.9 4.9M19.1 19.1l-1.6-1.6M17.5 6.5l1.6-1.6M4.9 19.1l1.6-1.6"/>',
  moon: '<path d="M20.5 14.2A8.6 8.6 0 0 1 9.8 3.5 8.6 8.6 0 1 0 20.5 14.2z"/>',
};

function resolveTheme(pref) {
  if (pref === 'dark' || pref === 'light') return pref;
  return darkQuery.matches ? 'dark' : 'light';
}

function applyTheme(pref) {
  const theme = resolveTheme(pref);
  document.documentElement.dataset.theme = theme;
  const icon = $('#themeIcon');
  if (icon) icon.innerHTML = theme === 'dark' ? THEME_ICON.sun : THEME_ICON.moon;
  const btn = $('#btnTheme');
  if (btn) btn.title = theme === 'dark' ? '切换到浅色主题' : '切换到深色主题';
  if (S.settings) applyAccent();
}


/* ---------------------------------------------------------------- 主题色 */
/* 跟随壁纸取色：色相由主进程从图片里算好，这里只决定深色还是浅色那一套。
   取不到主色（纯灰图、纯黑白图）时回落到校徽蓝，不留下「颜色乱跳」的观感。 */
const ACCENT_VARS = ['--brand', '--brand-2', '--brand-soft'];
let accentCache = { image: '', data: null };
let accentSeq = 0;

async function applyAccent() {
  const s = S.settings || {};
  const wp = s.wallpaper || {};
  const root = document.documentElement;
  const want = s.accent === 'wallpaper' && wp.enabled && wp.image;
  if (!want) {
    ACCENT_VARS.forEach((v) => root.style.removeProperty(v));
    return;
  }
  const seq = ++accentSeq;
  if (accentCache.image !== wp.image) {
    const r = await api.wallpaperPalette(wp.image);
    if (seq !== accentSeq) return; // 期间又换了图，丢弃这次结果
    if (!r || !r.ok || !r.data) {
      ACCENT_VARS.forEach((v) => root.style.removeProperty(v));
      return;
    }
    accentCache = { image: wp.image, data: r.data };
  }
  const dark = resolveTheme(s.theme) === 'dark';
  const p = accentCache.data[dark ? 'dark' : 'light'];
  if (!p) return;
  root.style.setProperty('--brand', p.base);
  root.style.setProperty('--brand-2', p.base2);
  root.style.setProperty('--brand-soft', p.soft);
}

darkQuery.addEventListener('change', () => {
  if (S.settings && S.settings.theme === 'auto') {
    applyTheme('auto');
    applyAccent();
  }
});

/* ---------------------------------------------------------------- 背景图 */
// 蒙版用 mask-image 表达；「暗角」是叠加一层径向压暗，遮罩本身不起作用
const WP_MASK = {
  none: 'none',
  soft: 'radial-gradient(115% 100% at 50% 45%, #000 42%, rgba(0, 0, 0, 0) 100%)',
  top: 'linear-gradient(to bottom, rgba(0, 0, 0, 0) 0%, #000 46%, #000 100%)',
  bottom: 'linear-gradient(to bottom, #000 0%, #000 56%, rgba(0, 0, 0, 0) 100%)',
  vignette: 'none',
};

const WP_MASK_HINT = {
  none: '整张图铺满，最考验图片本身的明暗。',
  soft: '柔和：中间清晰、四周淡出，最不挑图。',
  top: '上隐：顶部淡出到背景色，标题栏更清爽。',
  bottom: '下隐：底部淡出，配合浅色任务区域更好看。',
  vignette: '暗角：四周压暗、中间保留，适合人像和风景。',
};

const WP_FIT = { cover: 'cover', contain: 'contain', stretch: '100% 100%' };

function wallpaperUrl(name) {
  return `smucl-wall://local/${encodeURIComponent(String(name || ''))}`;
}

/** 把设置写成 CSS 变量并切换 data-wall，所有样式都挂在这两个开关上 */
function applyWallpaper(wp) {
  const w = wp || {};
  const root = document.documentElement;
  const on = Boolean(w.enabled && w.image);
  const img = $('#wallpaper');

  if (!on) {
    root.dataset.wall = 'off';
    root.dataset.wpMask = 'none';
    if (img) img.querySelector('.wp-img').style.backgroundImage = 'none';
    return;
  }

  root.dataset.wall = 'on';
  root.dataset.wpMask = WP_MASK[w.mask] ? w.mask : 'soft';
  root.style.setProperty('--wp-image', `url("${wallpaperUrl(w.image)}")`);
  root.style.setProperty('--wp-opacity', String(w.opacity ?? 0.6));
  root.style.setProperty('--wp-blur', `${Number(w.blur) || 0}px`);
  root.style.setProperty('--wp-fit', WP_FIT[w.fit] || 'cover');
  root.style.setProperty('--wp-mask', WP_MASK[w.mask] || WP_MASK.soft);
  root.style.setProperty('--wp-dim', String(w.dim ?? 0.35));
  root.style.setProperty('--wp-ui', `${Math.round((w.ui ?? 0.78) * 100)}%`);
  // 行内 background-image 与变量同源，切换图片时能立刻换掉旧图
  if (img) img.querySelector('.wp-img').style.backgroundImage = `url("${wallpaperUrl(w.image)}")`;
  applyAccent();
}

/** 同步设置页里那一堆控件 */
function renderWallpaper() {
  const w = { ...(S.settings.wallpaper || {}) };
  const has = Boolean(w.image);
  const on = Boolean(w.enabled && has);

  const chip = $('#wpStateChip');
  if (chip) {
    chip.textContent = on ? '已启用背景' : has ? '已关闭' : '默认';
    chip.classList.toggle('chip-gold', on);
  }

  const thumb = $('#wpThumb');
  if (thumb) {
    thumb.style.backgroundImage = has ? `url("${wallpaperUrl(w.image)}")` : 'none';
    thumb.querySelector('span').textContent = has ? '' : '无图片';
  }
  const hint = $('#wpFileHint');
  if (hint) {
    hint.textContent = has ? '已复制到启动器目录' : 'PNG / JPG / WebP，≤ 32 MB';
  }

  const ctrls = $('#wpControls');
  if (ctrls) ctrls.hidden = !has;

  const en = $('#wpEnabled');
  if (en) en.checked = on;

  $('#wpOpacity').value = String(Math.round((w.opacity ?? 0.6) * 100));
  $('#wpOpacityLabel').textContent = `${Math.round((w.opacity ?? 0.6) * 100)}%`;
  $('#wpBlur').value = String(Number(w.blur) || 0);
  $('#wpBlurLabel').textContent = `${Number(w.blur) || 0} px`;
  $('#wpDim').value = String(Math.round((w.dim ?? 0.35) * 100));
  $('#wpDimLabel').textContent = `${Math.round((w.dim ?? 0.35) * 100)}%`;
  $('#wpUi').value = String(Math.round((w.ui ?? 0.78) * 100));
  $('#wpUiLabel').textContent = `${Math.round((w.ui ?? 0.78) * 100)}%`;

  $$('#wpFit .seg').forEach((b) => b.classList.toggle('active', b.dataset.fit === (w.fit || 'cover')));
  $$('#wpMask .seg').forEach((b) => b.classList.toggle('active', b.dataset.mask === (w.mask || 'soft')));
  const mh = $('#wpMaskHint');
  if (mh) mh.textContent = WP_MASK_HINT[w.mask] || WP_MASK_HINT.soft;
}

const TYPE_LABEL = {
  release: '正式版',
  snapshot: '快照',
  old_beta: '旧版 Beta',
  old_alpha: '旧版 Alpha',
};

const KIND_LABEL = {
  primary: '主目录',
  official: '官方启动器',
  PCL: 'PCL',
  HMCL: 'HMCL',
  BakaXL: 'BakaXL',
  custom: '自定义',
};

/* ---------------------------------------------------------------- 工具 */
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );

function fmtBytes(n) {
  if (!n) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function fmtRelative(ms) {
  if (!ms) return '—';
  const diff = Date.now() - ms;
  const day = 86400000;
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / 3600000)} 小时前`;
  if (diff < day * 30) return `${Math.floor(diff / day)} 天前`;
  return fmtDate(new Date(ms).toISOString());
}

const keyOf = (v) => `${v.dir}|${v.id}`;

function fmtTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * 通知。
 * 同文案在显示期内只保留一条（重复触发只刷新计时），并限制同时最多 4 条——
 * 否则网络反复失败、用户连点按钮时，右下角会堆成一整列一样的提示。
 */
function toast(message, type = 'info') {
  const box = $('#toasts');
  if (!box) return;
  const key = `${type}|${message}`;

  const alive = (el) => el && !el.classList.contains('hide');
  const same = [...box.children].find((el) => el.dataset.key === key && alive(el));
  const arm = (el) => {
    clearTimeout(Number(el.dataset.timer) || 0);
    const t = setTimeout(() => {
      el.classList.add('hide');
      setTimeout(() => el.remove(), 320);
    }, 3200);
    el.dataset.timer = String(t);
  };

  if (same) {
    arm(same);
    return;
  }

  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.dataset.key = key;
  el.textContent = message;
  box.appendChild(el);
  arm(el);

  while (box.children.length > 4) box.firstElementChild.remove();
}

/* ------------------------------------------------ 右下角下载进度 */
/**
 * 常驻进度卡：下载模组 / 光影 / 材质包 / 整合包时都显示百分比。
 * 进度事件来自主进程，多个下载不会叠卡，只更新同一张。
 */
const dockProgress = (() => {
  let hideTimer = 0;

  const paint = (pct, sub, cls) => {
    const box = $('#progressDock');
    if (!box) return;
    clearTimeout(hideTimer);
    box.hidden = false;
    box.classList.remove('done', 'err');
    if (cls) box.classList.add(cls);
    const v = Math.max(0, Math.min(100, Number(pct) || 0));
    const pctEl = $('#pdPct');
    const fill = $('#pdFill');
    const subEl = $('#pdSub');
    if (pctEl) pctEl.textContent = `${Math.round(v)}%`;
    if (fill) fill.style.width = `${v}%`;
    if (subEl && sub != null) subEl.textContent = sub;
  };

  const hideLater = (ms) => {
    hideTimer = setTimeout(() => {
      const box = $('#progressDock');
      if (box) box.hidden = true;
    }, ms);
  };

  return {
    start(title) {
      const t = $('#pdTitle');
      if (t) t.textContent = title || '正在下载';
      paint(0, '准备中…');
    },
    update(p) {
      if (!p) return;
      const sub = p.message || p.stage || '';
      paint(p.percent != null ? p.percent : 0, sub);
    },
    done(msg) {
      paint(100, msg || '完成', 'done');
      hideLater(2600);
    },
    fail(msg) {
      paint(100, msg || '失败', 'err');
      hideLater(6000);
    },
  };
})();

function debounce(fn, wait = 200) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

/* ---------------------------------------------------------------- 弹窗 */
function openModal({ title, sub = '', html = '', buttons = [] }) {
  $('#modalTitle').textContent = title;
  $('#modalSub').textContent = sub;
  $('#modalBody').innerHTML = html;
  const foot = $('#modalFoot');
  foot.innerHTML = '';
  for (const b of buttons) {
    const el = document.createElement('button');
    el.className = b.primary ? 'btn-sm btn-primary' : 'btn-sm';
    el.textContent = b.text;
    el.onclick = b.onClick || closeModal;
    foot.appendChild(el);
  }
  $('#modalMask').hidden = false;
}

function closeModal() {
  $('#modalMask').hidden = true;
}

/* ------------------------------------------------ Java 运行时按需获取 */
/**
 * 本机没有匹配的 Java 时，先问再下，不在后台偷偷占带宽。
 * 只装到游戏目录的 runtime/jre-{major}，不碰系统环境。
 * @returns {Promise<boolean>} true 表示已就绪，可以重试原来的操作
 */
function ensureJavaRuntime(major) {
  const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
  return new Promise((resolve) => {
    let stop = null;
    let busy = false;

    const finish = (ok) => {
      if (stop) stop();
      stop = null;
      closeModal();
      resolve(ok);
    };

    openModal({
      title: `需要 Java ${major}`,
      sub: '本机没有找到合适的运行时',
      // .modal-body 是 pre-wrap，模板里的换行与缩进会被原样渲染，这里压成一行
      html:
        `<p class="hint" style="margin:0 0 12px">可以自动下载一份 Temurin JRE ${major}（约 40–55 MB），` +
        `装到游戏目录的 <code>runtime/jre-${major}</code>。不修改系统环境，也不会覆盖你已经装好的 Java。</p>` +
        `<div id="jreDl" hidden style="margin-top:12px">` +
        `<div class="progress"><i id="jreDlFill"></i></div>` +
        `<small class="hint" id="jreDlText" style="display:block;margin-top:8px"></small></div>`,
      buttons: [
        {
          text: '稍后再说',
          onClick: () => {
            if (!busy) finish(false);
          },
        },
        {
          text: `下载 Java ${major}`,
          primary: true,
          onClick: async (e) => {
            if (busy) return;
            busy = true;
            const btn = e && e.target;
            if (btn) {
              btn.disabled = true;
              btn.textContent = '处理中…';
            }
            const box = $('#jreDl');
            const fill = $('#jreDlFill');
            const text = $('#jreDlText');
            if (box) box.hidden = false;

            // 下载阶段拿不到 Content-Length，用已收字节估算；解压阶段用条目比例
            stop = api.onJavaProgress((p) => {
              if (!p || !text) return;
              if (p.stage === 'download') {
                if (fill) fill.style.width = `${Math.min(92, ((p.bytes || 0) / 54525952) * 100)}%`;
                text.textContent = `正在下载：${mb(p.bytes || 0)}（来源 ${p.name || ''}）`;
              } else if (p.stage === 'extract') {
                if (fill) fill.style.width = `${92 + (p.percent || 0) * 0.08}%`;
                text.textContent = `正在解压：${p.percent || 0}%`;
              } else if (p.message) {
                text.textContent = p.message;
              }
            });

            const r = await api.javaEnsure(major);
            if (!r.ok) {
              if (text) text.textContent = r.error || '下载失败';
              if (btn) {
                btn.disabled = false;
                btn.textContent = '重试';
              }
              busy = false;
              return;
            }

            S.javaList = (r.data && r.data.list) || S.javaList;
            renderJavaSummary();
            if ($('#view-settings').classList.contains('active')) renderSettings();
            finish(true);
          },
        },
      ],
    });
  });
}

/* ---------------------------------------------------------------- 更新 */
async function checkUpdate(silent = true) {
  if (!silent) toast('正在检查更新…');
  const r = await api.checkUpdate({ silent });
  S.updateState = { ...r, at: Date.now() };
  renderUpdateState();
  if (!r.ok) {
    if (!silent) toast(r.error, 'err');
    return r;
  }
  S.updateInfo = r;
  if (!r.hasUpdate) {
    if (!silent) toast(`已是最新版本 v${r.current}`, 'ok');
    return r;
  }
  if (S.updatePrompted === r.latest) return r;
  S.updatePrompted = r.latest;
  showUpdateModal(r);
  return r;
}

/** 侧栏提示条 + 关于页的状态文字 */
function renderUpdateState() {
  const st = S.updateState;
  const pill = $('#updatePill');
  const about = $('#aboutUpdate');
  if (!st || !pill) return;

  if (st.ok && st.hasUpdate) {
    pill.hidden = false;
    pill.textContent = `发现 v${st.latest} · 点此更新`;
    if (about) {
      about.textContent = `发现新版本 v${st.latest}（当前 v${st.current}）`;
      about.classList.add('has-new');
    }
  } else {
    pill.hidden = true;
    if (about) {
      about.classList.remove('has-new');
      about.textContent = st.ok
        ? `已是最新版本 v${st.current} · ${fmtTime(st.at)} 检查`
        : `检查失败：${st.error}`;
    }
  }
}

function showUpdateModal(info) {
  const notes = (info.notes || '').trim();
  const body = notes
    ? `<div class="cl-title">${esc(info.name || 'v' + info.latest)}</div><div>${esc(notes)}</div>`
    : `<div>发现新版本 v${esc(info.latest)}，当前 v${esc(info.current)}。更新包只包含应用代码，下载约 1 MB，完成后会自动重启。</div>`;

  const buttons = [{ text: '稍后', onClick: closeModal }];
  if (info.url) buttons.push({ text: '查看发布页', onClick: () => api.openUrl(info.url) });
  if (info.asset) {
    buttons.push({ text: '立即更新', primary: true, onClick: () => startUpdate(info) });
  } else if (info.url) {
    buttons.push({ text: '去下载', primary: true, onClick: () => api.openUrl(info.url) });
  }

  openModal({
    title: `发现新版本 v${info.latest}`,
    sub: `当前 v${info.current} · ${info.source === 'release' ? 'GitHub Release' : 'GitHub 标签'}`,
    html: body,
    buttons,
  });
}

async function startUpdate(info) {
  const body = $('#modalBody');
  body.innerHTML = `
    <div class="cl-title">正在下载更新包</div>
    <div class="up-progress"><i style="width:0%"></i></div>
    <div class="up-note" id="upNote">准备中…</div>`;
  $('#modalFoot').innerHTML = '';

  const r = await api.installUpdate(info.asset);
  if (!r.ok) {
    body.innerHTML = `<div class="cl-title">更新失败</div><div>${esc(r.error)}</div>
      <div class="up-note">可前往发布页手动下载。</div>`;
    const foot = $('#modalFoot');
    const b1 = document.createElement('button');
    b1.className = 'btn-sm';
    b1.textContent = '关闭';
    b1.onclick = closeModal;
    const b2 = document.createElement('button');
    b2.className = 'btn-sm btn-primary';
    b2.textContent = '前往发布页';
    b2.onclick = () => api.openUrl(info.url);
    foot.append(b1, b2);
  }
  // 成功时主进程会在 1.2 秒后自动重启，这里只负责展示进度
}

function setUpdateProgress({ percent }) {
  const bar = $('.up-progress i');
  const note = $('#upNote');
  if (bar) bar.style.width = `${percent || 0}%`;
  if (note) note.textContent = percent >= 100 ? '下载完成，正在重启…' : `已下载 ${percent || 0}%`;
}

/* ---------------------------------------------------------------- 更新日志 */
function showChangelog(version) {
  const list = window.CHANGELOG || [];
  if (!list.length) {
    openModal({ title: '更新日志', sub: '', html: '<div>暂无记录。</div>', buttons: [{ text: '知道了', primary: true }] });
    return;
  }
  const entries = version ? list.filter((e) => e.version === version) : list.slice(0, 2);
  const html = entries
    .map(
      (e) => `
      <div class="cl-title">v${esc(e.version)} · ${esc(e.title)}</div>
      <ul>${e.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`
    )
    .join('<div style="height:14px"></div>');

  openModal({
    title: version ? `v${version} 更新内容` : '更新日志',
    sub: version ? entries[0]?.date || '' : '最近两个版本',
    html,
    buttons: [{ text: '知道了', primary: true }],
  });
}


/* ---------------------------------------------------------------- 视图 */
let currentView = 'home';
let viewSeq = 0;
let lastViewBeforeSettings = 'home';

const NAV_ORDER = ['home', 'versions', 'download', 'content', 'promo'];
const ENTER_MS = 300;
const LEAVE_MS = 90;

/* 退场 90ms 淡出 → 入场 300ms 单段位移，方向跟随导航顺序。
   旧版对每个子块做 nth-child 错峰，返回列表页时整页都在抖，所以改成整页一层过渡。 */
function switchView(name, opts = {}) {
  const next = $(`#view-${name}`);
  if (!next) return;
  if (name === currentView && !opts.force) return;
  const prevName = currentView;
  if (name === 'settings' && prevName !== 'settings') lastViewBeforeSettings = prevName;
  currentView = name;

  const token = ++viewSeq;
  $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === name));

  const prev = $$('.view').find((v) => v.classList.contains('active') && v !== next);
  const from = NAV_ORDER.indexOf(prevName);
  const to = NAV_ORDER.indexOf(name);
  const dir = to === -1 || from === -1 ? 1 : to >= from ? 1 : -1;
  const vt = dir > 0 ? '18px' : '-18px';

  const run = () => {
    if (token !== viewSeq) return;
    $$('.view').forEach((v) => {
      if (v !== next) v.classList.remove('active', 'leaving', 'enter');
    });
    next.classList.remove('leaving');
    next.style.setProperty('--vt', name === 'home' ? '0px' : vt);
    void next.offsetWidth; // 强制重排，连续切换时动画才会重新开始
    next.classList.add('active', 'enter');
    const scroller = $('.content');
    if (scroller) scroller.scrollTop = 0;
    prepareView(name);
    setTimeout(() => {
      if (token === viewSeq) next.classList.remove('enter');
    }, ENTER_MS + 40);
  };

  if (prev) {
    prev.classList.remove('enter');
    prev.style.setProperty('--vt', vt);
    void prev.offsetWidth;
    prev.classList.add('leaving');
    setTimeout(run, LEAVE_MS);
  } else {
    run();
  }
}

/* 切到某个视图时才做的数据/列表刷新，从动画里剥离出来 */
function prepareView(name) {
  if (name === 'content') {
    // 资源页同时承载模组 / 光影 / 材质包 / 整合包，以及详情页
    applyContentPanels();
    if (S.contentKind === 'modpack') {
      if (!S.packHits.length) renderPackResults();
    } else {
      renderContentFilters();
      if (!S.contentHits.length) renderContentResults();
    }
  }
  if (name === 'versions') {
    showVersionList();
    refreshSizes();
  }
  if (name === 'settings') renderSettings();
}

/* ---------------------------------------------------------------- 布局：侧边栏 / 顶部标签 / 折叠 */
function applyLayout() {
  const s = S.settings || {};
  const layout = s.layout === 'top' ? 'top' : 'side';
  const collapsed = layout === 'side' && Boolean(s.sidebarCollapsed);
  const root = document.documentElement;
  root.dataset.layout = layout;
  root.dataset.side = collapsed ? 'collapsed' : 'open';
  const topNav = $('#topNav');
  if (topNav) topNav.hidden = layout !== 'top';
  const corner = $('#btnCornerSettings');
  if (corner) corner.hidden = layout !== 'top';
  const chip = $('#layoutChip');
  if (chip) chip.textContent = layout === 'top' ? '顶部标签' : collapsed ? '侧边栏 · 已折叠' : '侧边栏';
  const sw = $('#sideCollapsedSwitch');
  if (sw) {
    sw.checked = collapsed;
    sw.disabled = layout === 'top';
  }
  const colBtn = $('#btnSideCollapse');
  if (colBtn) colBtn.title = collapsed ? '展开侧边栏' : '折叠侧边栏';
  $$('#layoutSwitch .seg').forEach((b) => b.classList.toggle('active', b.dataset.layout === layout));
}

async function saveSettings(patch) {
  const r = await api.save(patch);
  if (r && r.ok) S.settings = r.data;
  return r;
}

async function setLayout(layout) {
  const next = layout === 'top' ? 'top' : 'side';
  if ((S.settings.layout || 'side') === next) return;
  S.settings.layout = next;
  applyLayout();
  await saveSettings({ layout: next });
  toast(next === 'top' ? '已切换为顶部标签布局' : '已切换为左侧边栏布局', 'ok');
}

async function toggleSidebarCollapsed() {
  if ((S.settings.layout || 'side') === 'top') {
    toast('当前是顶部标签布局，切回侧边栏后才能折叠', 'info');
    return;
  }
  const next = !S.settings.sidebarCollapsed;
  S.settings.sidebarCollapsed = next;
  applyLayout();
  await saveSettings({ sidebarCollapsed: next });
}

/* ---------------------------------------------------------------- 设置页（左下角入口） */
function openSettings(pane) {
  if (pane) setSettingsPane(pane);
  switchView('settings');
}

function setSettingsPane(pane) {
  const name = $(`.set-pane[data-pane="${pane}"]`) ? pane : 'account';
  $$('.set-tab').forEach((b) => b.classList.toggle('active', b.dataset.set === name));
  $$('.set-pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === name));
  const scroller = $('.content');
  if (scroller && currentView === 'settings') scroller.scrollTop = 0;
}

/* ---------------------------------------------------------------- 海事复现 */
const PROMO_QQ = '2722819718';

function showPromoPoster() {
  openModal({
    title: '海事复现 · 招募海报',
    sub: '上海海事大学临港校区 1:1 重建计划',
    html: '<div class="modal-poster"><img src="../assets/promo/poster.png" alt="海事复现招募海报" /></div>',
    buttons: [{ text: '关闭', primary: true }],
  });
}

function showPromoQr() {
  openModal({
    title: '入群二维码',
    sub: '第一批建设者群',
    html: `<div class="modal-poster-qr"><img src="../assets/promo/qr.png" alt="入群二维码" /><p>群主 QQ：${PROMO_QQ}<br />备注「学院 / 班级 / 姓名 / 学号」</p></div>`,
    buttons: [{ text: '复制群主 QQ', primary: true, onClick: () => copyQQ() }, { text: '关闭' }],
  });
}

async function copyQQ() {
  const ok = await copyText(PROMO_QQ);
  toast(ok ? `已复制群主 QQ：${PROMO_QQ}` : `群主 QQ：${PROMO_QQ}`, ok ? 'ok' : 'info');
}

/* ---------------------------------------------------------------- 渲染 */
function renderAll() {
  renderPlaySelect();
  renderInstalled();
  renderSettings();
  renderJavaSummary();
  renderDirs();
  updateUpdateBar();
  $$('.nav-count').forEach((el) => (el.textContent = String(S.installed.length)));
  $('#sidePlayer').textContent = S.settings.playerName || 'Steve';
  const topUser = $('#topNavUser');
  if (topUser) topUser.textContent = S.settings.playerName || 'Steve';
  setAvatarLetter($('#avatar'), (S.settings.playerName || 'S').slice(0, 1).toUpperCase());
}

function currentVersion() {
  return S.installed.find((v) => keyOf(v) === S.selected) || null;
}

function renderPlaySelect() {
  const sel = $('#versionSelect');
  const multiDir = new Set(S.installed.map((v) => v.dir)).size > 1;

  if (!S.installed.length) {
    sel.innerHTML = '<option value="">（尚未安装版本）</option>';
    S.selected = '';
  } else {
    const keys = S.installed.map(keyOf);
    if (!S.selected || !keys.includes(S.selected)) S.selected = keys[0];
    sel.innerHTML = S.installed
      .map((v) => {
        const label = multiDir ? `${v.id}  ·  ${v.dirName}` : v.id;
        return `<option value="${esc(keyOf(v))}">${esc(label)}</option>`;
      })
      .join('');
    sel.value = S.selected;
  }

  const cur = currentVersion();
  const chip = $('#playTypeChip');
  if (cur) {
    chip.textContent = `${cur.loader || '原版'}${cur.mods ? ` · ${cur.mods} 模组` : ''}`;
    chip.className = 'chip chip-blue';
    $('#playMeta').textContent = `Java ${cur.javaMajor}+ · ${fmtRelative(cur.updatedAt)}`;
  } else {
    chip.textContent = '未选择';
    chip.className = 'chip';
    $('#playMeta').textContent = '尚未安装任何版本';
  }

  const btn = $('#playBtn');
  btn.disabled = !S.selected && !S.running;
  btn.classList.toggle('stop', Boolean(S.running));
  $('.mc-btn-face', btn).textContent = S.running ? '结 束 游 戏' : '开 始 游 戏';
}

function renderInstalled() {
  const grid = $('#versionGrid');
  const empty = $('#versionsEmpty');
  if (!S.installed.length) {
    grid.innerHTML = '';
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  grid.innerHTML = S.installed
    .map((v) => {
      const typeChip = v.type === 'release' ? 'chip-green' : v.type === 'snapshot' ? 'chip-gold' : 'chip';
      return `
      <div class="v-card" data-key="${esc(keyOf(v))}">
        <div class="v-card-top">
          <div>
            <div class="v-id" title="${esc(v.id)}">${esc(v.id)}</div>
            <div class="v-sub">${TYPE_LABEL[v.type] || v.type} · 需要 Java ${v.javaMajor}+</div>
          </div>
          <span class="chip ${v.hasJar ? 'chip-green' : 'chip-gold'}">${v.hasJar ? '完整' : '缺 jar'}</span>
        </div>
        <div class="v-tags">
          <span class="chip chip-blue">${esc(v.loader)}</span>
          ${v.mods ? `<span class="chip">${v.mods} 模组</span>` : ''}
          ${v.isolated ? '<span class="chip">版本隔离</span>' : ''}
          <span class="chip">${esc(v.dirName)}</span>
        </div>
        <div class="v-stats">
          <div><span>占用空间</span><b data-size="${esc(keyOf(v))}">计算中…</b></div>
          <div><span>最近使用</span><b>${fmtRelative(v.updatedAt)}</b></div>
        </div>
        <div class="v-actions">
          <button class="btn-sm btn-primary" data-act="launch">启动</button>
          <button class="btn-sm" data-act="detail" title="查看这个实例的详情与存档">详情</button>
          <button class="btn-sm" data-act="mods" title="到「资源」页给这个实例装 Mod / 光影 / 材质包">装 Mod</button>
          <button class="btn-sm" data-act="listmods" title="查看这个实例已经装了哪些模组">已装模组</button>
          <button class="btn-sm" data-act="folder">目录</button>
          <button class="btn-sm" data-act="copy">命令</button>
          <button class="btn-sm" data-act="export">导出</button>
          <button class="btn-sm btn-danger" data-act="remove">删除</button>
        </div>
      </div>`;
    })
    .join('');
  // 体积统计较耗时：仅在版本页可见时计算
  if (currentView === 'versions') refreshSizes();
}

function patchSize(key, size) {
  const el = $(`[data-size="${CSS.escape(key)}"]`);
  if (el) el.textContent = fmtBytes(size);
}

/* ------------------------------------------------------------ 实例详情（含存档） */

/** 回到版本列表，收起详情 */
function showVersionList() {
  const list = $('#versionsListPanel');
  const detail = $('#versionDetail');
  if (list) list.hidden = false;
  if (detail) {
    detail.hidden = true;
    detail.innerHTML = '';
  }
  S.detailInstance = null;
}

/**
 * 实例详情：基本信息 + 该实例的存档。
 * 存档从「存档」页搬到这里，按实例过滤，隔离实例与非隔离实例各取各的目录。
 */
function openVersionDetail(v) {
  const list = $('#versionsListPanel');
  const box = $('#versionDetail');
  if (!box || !v) return;

  S.detailInstance = v;
  if (S.saves === null) loadSaves({ quiet: true }); // 后台扫描，不阻塞详情渲染

  box.hidden = false;
  if (list) list.hidden = true;
  $('.content').scrollTop = 0;

  box.innerHTML =
    `<button class="detail-back" id="btnVerBack">← 返回版本列表</button>` +
    `<div class="inst-head">` +
    `<div style="flex:1;min-width:0">` +
    `<h2 style="font-size:20px;margin-bottom:6px">${esc(v.id)}</h2>` +
    `<div class="inst-path" title="${esc(`${v.dir}\\versions\\${v.id}`)}">${esc(
      `${v.dir}\\versions\\${v.id}`
    )}</div></div>` +
    `<div style="display:flex;gap:8px;flex:0 0 auto">` +
    `<button class="btn-sm btn-primary" id="btnVerLaunch">启动</button>` +
    `<button class="btn-sm" id="btnVerFolder">目录</button>` +
    `</div></div>` +
    `<div class="detail-tags">` +
    `<span class="chip chip-blue">${esc(v.loader || '原版')}</span>` +
    `<span class="chip">${esc(v.mcVersion || '版本未知')}</span>` +
    `<span class="chip">Java ${v.javaMajor}+</span>` +
    `<span class="chip ${v.hasJar ? '' : 'chip-gold'}">${v.hasJar ? '完整' : '缺 jar'}</span>` +
    `<span class="chip">${v.isolated ? '版本隔离' : '共用根目录'}</span>` +
    (v.mods ? `<span class="chip">${v.mods} 个模组</span>` : '') +
    `</div>` +
    `<div class="inst-stats">` +
    `<div><span>存档数量</span><b id="instSaveCount">—</b></div>` +
    `<div><span>最近使用</span><b>${esc(fmtRelative(v.updatedAt))}</b></div>` +
    `<div><span>版本类型</span><b>${esc(TYPE_LABEL[v.type] || v.type || '—')}</b></div>` +
    `</div>` +
    `<div class="inst-saves-head"><h3>存档</h3><em id="instSaveNote"></em>` +
    `<div style="margin-left:auto;display:flex;gap:8px">` +
    `<button class="btn-sm" id="btnVerMods">已装模组</button>` +
    `<button class="btn-sm" id="btnVerSavesDir">打开 saves</button>` +
    `</div></div>` +
    `<div id="instSaveList"></div>`;

  const back = $('#btnVerBack');
  if (back) back.onclick = showVersionList;

  const launch = $('#btnVerLaunch');
  if (launch) {
    launch.onclick = () => {
      S.selected = keyOf(v);
      renderPlaySelect();
      switchView('home');
      $('#playBtn').click();
    };
  }
  const folder = $('#btnVerFolder');
  if (folder) folder.onclick = () => api.openPath(`${v.dir}\\versions\\${v.id}`);
  const modsBtn = $('#btnVerMods');
  if (modsBtn) modsBtn.onclick = () => openModsModal(v);
  const savesDir = $('#btnVerSavesDir');
  if (savesDir) {
    savesDir.onclick = () =>
      api.openPath(v.isolated ? `${v.dir}\\versions\\${v.id}\\saves` : `${S.settings.mcDir}\\saves`);
  }

  renderInstanceSaves(v);
}


/* ------------------------------------------------------------ 已装模组 */
const MOD_SOURCE_LABEL = {
  fabric: 'Fabric',
  quilt: 'Quilt',
  forge: 'Forge',
  neoforge: 'NeoForge',
  manifest: '未知加载器',
  unknown: '读不到元数据',
};

/**
 * 列出某个实例 mods 目录里的模组。
 * 名称与版本来自 jar 内元数据，不是文件名 —— 文件名经常是
 * `sodium-fabric-0.5.8+mc1.20.1.jar` 这种，对用户没有意义。
 */
async function openModsModal(v) {
  const r = await api.modsList(v.id, v.dir);
  if (!r.ok) {
    toast(r.error, 'err');
    return;
  }
  const d = r.data || {};
  const mods = d.mods || [];

  const rows = mods
    .map((m) => {
      const label = MOD_SOURCE_LABEL[m.source] || m.source || '未知';
      const ver = m.version ? `v${esc(m.version)}` : '版本未知';
      const sub = `${m.id ? `${esc(m.id)} · ` : ''}${label} · ${esc(m.file)}`;
      return (
        `<div class="mod-row${m.disabled ? ' off' : ''}">` +
        `<div class="m-main"><b>${esc(m.name)}</b><span title="${esc(m.file)}">${sub}</span></div>` +
        `<span class="chip">${ver}</span>` +
        `<button class="btn-sm" data-mod="toggle" data-file="${esc(m.file)}" data-on="${m.disabled ? '0' : '1'}">` +
        `${m.disabled ? '启用' : '禁用'}</button>` +
        `<button class="btn-sm" data-mod="reveal" data-file="${esc(m.file)}">定位</button>` +
        `<button class="btn-sm btn-danger" data-mod="trash" data-file="${esc(m.file)}">移除</button>` +
        `</div>`
      );
    })
    .join('');

  const empty =
    `<div class="mod-empty"><b>这个实例还没有装模组</b>` +
    `<p>mods 目录是空的。点下面的「去装模组」可以到「资源」页搜索，或者手动把 jar 放进目录。</p></div>`;

  const head =
    `<p class="hint" style="margin:0 0 10px">共 <b>${d.total || 0}</b> 个文件，` +
    `<b>${d.enabled || 0}</b> 个启用。禁用只是改扩展名，游戏不会加载，随时可以恢复。</p>`;

  openModal({
    title: `已装模组 · ${v.id}`,
    sub: d.modsDir || '',
    html: head + (mods.length ? `<div class="mod-list">${rows}</div>` : empty),
    buttons: [
      { text: '打开 mods 目录', onClick: () => api.modsReveal(v.id, v.dir) },
      { text: '去装模组', primary: true, onClick: () => { closeModal(); jumpToContentFor(v); } },
      { text: '关闭', onClick: closeModal },
    ],
  });

  // openModal 每次重设 innerHTML，用 onclick 赋值可避免监听器累积
  $('#modalBody').onclick = async (e) => {
    const btn = e.target.closest('button[data-mod]');
    if (!btn) return;
    const file = btn.dataset.file;
    const act = btn.dataset.mod;

    if (act === 'toggle') {
      const enable = btn.dataset.on === '0';
      const res = await api.modsToggle(v.id, v.dir, file, enable);
      if (!res.ok) {
        toast(res.error, 'err');
        return;
      }
      toast(enable ? '已启用' : '已禁用', 'ok');
      await openModsModal(v);
      return;
    }

    if (act === 'reveal') {
      await api.modsReveal(v.id, v.dir, file);
      return;
    }

    if (act === 'trash') {
      if (!confirm(`把 ${file} 移到回收站？\n\n回收站里可以恢复。`)) return;
      const res = await api.modsTrash(v.id, v.dir, file);
      if (!res.ok) {
        toast(res.error, 'err');
        return;
      }
      toast('已移到回收站', 'ok');
      await openModsModal(v);
      await refreshInstalledAndRender();
    }
  };
}

/** 版本卡「装 Mod」按钮原本的逻辑，抽出来给模组弹窗复用 */
function jumpToContentFor(v) {
  S.selected = keyOf(v);
  renderPlaySelect();
  S.contentKind = 'mod';
  closeContentDetail();
  switchView('content');
  $$('#contentKind .seg').forEach((x) => x.classList.toggle('active', x.dataset.kind === 'mod'));
  applyContentPanels();
  renderContentFilters();
  if (v.mcVersion) $('#contentMc').value = v.mcVersion;
  if (v.loader) {
    const opt = Array.from($('#contentLoader').options).find((o) => o.value === v.loader);
    if (opt) $('#contentLoader').value = v.loader;
  }
  $('#contentTarget').value = `${v.dir}|${v.id}`;
  $('#contentSearch').value = '';
  $('#contentSearch').focus();
}

function renderJavaSummary() {
  const s = S.settings;
  const list = S.javaList || [];
  const manual = s.javaPath
    ? list.find((j) => j.path === s.javaPath || j.java === s.javaPath)
    : null;

  // 没有手动指定时，实际用的是"按当前实例的 Java 需求自动挑"的那个，
  // 而不是列表里最新的那个 —— 直接显示最高版本会让人误以为用 Java 25 跑 1.21.1
  const cur = S.installed.find((v) => `${v.dir}|${v.id}` === S.selected);
  const required = cur ? cur.javaMajor : 0;
  const auto = required
    ? list.find((j) => j.major === required) ||
      list
        .filter((j) => j.major > required && j.major <= required + 2)
        .sort((a, b) => a.major - b.major)[0] ||
      null
    : list[0];

  const el = $('#kvJava');
  const detected = list.length ? list.map((j) => `Java ${j.major}`).join(' / ') : '无';

  if (manual) {
    el.textContent = `Java ${manual.major} · 已指定`;
    el.title = `${manual.path || manual.java}\n启动所有版本都用它`;
  } else if (!list.length) {
    el.textContent = '未检测到';
    el.title = '点「重新检测 Java」或到设置里手动指定';
  } else if (required && !auto) {
    el.textContent = `缺 Java ${required}`;
    el.title = `当前实例需要 Java ${required}\n已检测：${detected}`;
  } else if (auto) {
    el.textContent = `Java ${auto.major} · 自动`;
    el.title = `当前实例需要 Java ${required || '未声明'}\n已检测：${detected}\n启动时按版本需求自动挑选`;
  } else {
    el.textContent = '未检测到';
    el.title = detected;
  }

  $('#kvVersions').textContent = `${S.installed.length} 个`;
  $('#kvMemory').textContent = `${(s.memory / 1024).toFixed(1).replace('.0', '')} GB`;
  const dir = s.mcDir || '';
  $('#kvDir').textContent = dir;
  $('#kvDir').title = dir;

}

function renderDirs() {
  const counts = new Map();
  for (const v of S.installed) counts.set(v.dir, (counts.get(v.dir) || 0) + 1);

  $('#dirList').innerHTML = S.dirs
    .map((d) => {
      const n = counts.get(d.path) || 0;
      const isPrimary = d.kind === 'primary';
      return `
      <div class="dir-item ${isPrimary ? 'primary' : ''}" data-path="${esc(d.path)}">
        <div class="dir-main">
          <b>${esc(KIND_LABEL[d.kind] || d.name)} ${n ? `<span class="chip">${n} 个实例</span>` : ''}</b>
          <span title="${esc(d.path)}">${esc(d.path)}</span>
        </div>
        <div class="dir-actions">
          ${isPrimary ? '<span class="chip chip-blue">安装目标</span>' : '<button class="btn-sm" data-act="primary">设为主目录</button>'}
          ${d.kind === 'custom' ? '<button class="btn-sm" data-act="remove">移除</button>' : ''}
          <button class="btn-sm" data-act="open">打开</button>
        </div>
      </div>`;
    })
    .join('');
}

/* ---------------------------------------------------------------- 模组加载器 */
const LOADER_LABEL = { fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };
S.loaderPick = { loader: 'fabric' };

function compareMc(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] || 0) - (pa[i] || 0);
    if (d) return d;
  }
  return 0;
}

/** 已装实例里出现过哪些「原版版本」——加载器必须装在这些底座上 */
function baseVersions() {
  const set = new Set();
  for (const v of S.installed || []) {
    const base = v.inheritsFrom || v.id;
    if (/^\d+\.\d+(\.\d+)?$/.test(base)) set.add(base);
  }
  return Array.from(set).sort(compareMc);
}

function setLoaderStatus(text, cls) {
  const el = $('#loaderStatus');
  if (!el) return;
  el.textContent = text;
  el.className = `hint${cls ? ' ' + cls : ''}`;
}

function renderLoaderCard() {
  const mcSel = $('#loaderMc');
  if (!mcSel) return;

  // 优先用正式版清单；底座没装的话装加载器时会自动补上
  const releases = ((S.manifest && S.manifest.versions) || []).filter((v) => v.type === 'release');
  const keep = mcSel.value;

  if (releases.length) {
    mcSel.innerHTML = releases
      .map((v) => `<option value="${esc(v.id)}" data-url="${esc(v.url || '')}">${esc(v.id)}</option>`)
      .join('');
    $('#loaderBaseHint').textContent = '底座缺失会自动补装';
  } else {
    const list = baseVersions();
    mcSel.innerHTML = list.length
      ? list.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('')
      : '<option value="">（版本清单未加载）</option>';
    $('#loaderBaseHint').textContent = list.length ? `${list.length} 个原版可选` : '等待版本清单';
  }

  if (keep && Array.from(mcSel.options).some((o) => o.value === keep)) mcSel.value = keep;

  const ok = Boolean(mcSel.value);
  $('#btnInstallLoader').disabled = !ok;
  if (ok) loadLoaderVersions();
  else {
    setLoaderStatus('版本清单还没加载好，稍等或点「刷新列表」', 'err');
    $('#loaderVer').innerHTML = '<option value="">—</option>';
  }
}

async function loadLoaderVersions() {
  const loader = S.loaderPick.loader;
  const mc = $('#loaderMc').value;
  const sel = $('#loaderVer');
  if (!mc) return;

  sel.innerHTML = '<option value="">加载中…</option>';
  const r = await api.listLoaders(loader, mc);
  if (!r.ok) {
    sel.innerHTML = '<option value="">获取失败</option>';
    setLoaderStatus(r.error, 'err');
    return;
  }
  sel.innerHTML = r.data
    .map((v) => `<option value="${esc(v.version)}">${esc(v.version)}${v.stable ? '' : '（beta）'}</option>`)
    .join('');
  // 默认选中第一个「正式版」，避免一进来就落在预发布版上
  const firstStable = r.data.findIndex((v) => v.stable);
  if (firstStable > 0) sel.selectedIndex = firstStable;
  const head = `${LOADER_LABEL[loader]} 共 ${r.data.length} 个版本可用，最新 ${r.data[0].version}`;
  setLoaderStatus(r.note ? `${head}（${r.note}）` : head, r.fallback ? 'warn' : '');
}

async function installLoader() {
  const loader = S.loaderPick.loader;
  const mcSel = $('#loaderMc');
  const mc = mcSel.value;
  const mcUrl = mcSel.selectedOptions[0] ? mcSel.selectedOptions[0].dataset.url || '' : '';
  const ver = $('#loaderVer').value;
  const btn = $('#btnInstallLoader');
  if (!mc || !ver) {
    setLoaderStatus('请先选择游戏版本和加载器版本', 'err');
    return;
  }

  btn.disabled = true;
  setLoaderStatus(`准备安装 ${LOADER_LABEL[loader]} ${ver}…`, 'busy');
  try {
    let r = await api.installLoader(loader, mc, ver, mcUrl);

    // 缺 Java 时不把问题直接甩给用户：问一句，运行时装好后自动重试一次
    if (!r.ok && r.needJava) {
      btn.disabled = false;
      setLoaderStatus(r.error, 'warn');
      const ok = await ensureJavaRuntime(r.major);
      if (!ok) {
        setLoaderStatus(`${r.error}。已取消自动下载，可在「设置 → Java 运行时」手动指定`, 'err');
        return;
      }
      btn.disabled = true;
      setLoaderStatus('Java 已就绪，继续安装…', 'busy');
      r = await api.installLoader(loader, mc, ver, mcUrl);
    }

    if (!r.ok) {
      setLoaderStatus(r.error, 'err');
      toast(r.error, 'err');
      return;
    }
    // 安装后自检的结果：补过文件、或者主类对不上，都要如实告诉用户
    const warn = (r.data.warnings || [])[0];
    if (warn) {
      setLoaderStatus(`已安装 ${r.data.id}，但有需要留意的地方：${warn}`, 'warn');
      toast(warn, 'warn');
    } else {
      setLoaderStatus(`已安装 ${r.data.id}${r.data.fixed ? `（自动补全了 ${r.data.fixed} 个文件）` : ''}`, '');
      toast(`${r.data.label} ${ver} 安装完成`, 'ok');
    }
    await refreshInstalledAndRender();
  } finally {
    btn.disabled = false;
  }
}


/* ---------------------------------------------------------------- 头像 */
// 正版账号画官方皮肤脸；离线账号画用户自己导入的那张（没有就退回名字首字母）。
// 脸按「uuid 或 本地:玩家名」缓存在内存里，避免每次重渲染都走一次 IPC。
const faceCache = new Map();

function avatarEls() {
  return [$('#avatar'), $('#accountAvatar')].filter(Boolean);
}

/** 只改首字母，不动皮肤图层 */
function setAvatarLetter(el, name) {
  if (!el) return;
  const letter = String(name || 'S').trim().slice(0, 1).toUpperCase() || 'S';
  const span = el.querySelector('.avatar-letter');
  if (span) span.textContent = letter;
  else el.textContent = letter;
}

function clearFace(el) {
  if (!el) return;
  el.classList.remove('has-skin');
  el.querySelectorAll('.face').forEach((n) => n.remove());
}

function applyFace(el, face) {
  if (!el || !face || !face.base) return;
  clearFace(el);
  const add = (url, hat) => {
    const i = document.createElement('i');
    i.className = hat ? 'face hat' : 'face';
    i.style.backgroundImage = `url("${url}")`;
    el.appendChild(i);
  };
  add(face.base, false);
  if (face.hat) add(face.hat, true);
  el.classList.add('has-skin');
}

/** 本次启动实际会用到的身份是不是正版（登录了但切到离线时算离线） */
function isOnlineActive() {
  const a = S.account;
  return Boolean(a && a.loggedIn && a.uuid && (S.settings && S.settings.loginMode) === 'msa');
}

async function paintSkin() {
  const a = S.account;
  const offlineName = (S.settings && S.settings.playerName) || '';

  if (isOnlineActive()) {
    let face = faceCache.get(a.uuid);
    if (!face) {
      // 官方皮肤取不到时主进程会回退到本地那张，所以这里把玩家名一起带上
      const r = await api.accountSkin(a.uuid, false, offlineName);
      if (!r.ok) return; // 拿不到皮肤就保持首字母，不打扰用户
      face = r.data;
      faceCache.set(a.uuid, face);
    }
    // 等 IPC 期间可能换了账号，落到旧账号就不画
    if (!S.account || S.account.uuid !== a.uuid) return;
    avatarEls().forEach((el) => applyFace(el, face));
    return;
  }

  // 离线账户：用本地导入的皮肤
  if (!offlineName) {
    avatarEls().forEach(clearFace);
    return;
  }
  const key = `local:${offlineName.toLowerCase()}`;
  let face = faceCache.get(key);
  if (!face) {
    const r = await api.skinLocal(offlineName);
    if (!r.ok || !r.data) {
      avatarEls().forEach(clearFace);
      return;
    }
    face = r.data.face;
    faceCache.set(key, face);
  }
  if (((S.settings && S.settings.playerName) || '') !== offlineName) return;
  avatarEls().forEach((el) => applyFace(el, face));
}

/* ---------------------------------------------------------------- 皮肤卡 */
// 纸娃娃：每个部件都是主进程裁好的逻辑块，这里按固定倍率拼成一个人
function buildDoll(parts) {
  const doll = document.createElement('div');
  doll.className = 'doll';

  const head = document.createElement('div');
  head.className = 'doll-head';
  const face = document.createElement('img');
  face.className = 'doll-p head';
  face.src = parts.head;
  face.alt = '';
  head.appendChild(face);
  if (parts.hat) {
    const hat = document.createElement('img');
    hat.className = 'doll-p hat';
    hat.src = parts.hat;
    hat.alt = '';
    head.appendChild(hat);
  }

  const armRow = document.createElement('div');
  armRow.className = 'doll-row';
  const armL = document.createElement('img');
  armL.className = 'doll-p arm flip'; // 旧版贴图没有左臂，镜像右臂即可
  armL.src = parts.arm;
  armL.alt = '';
  const body = document.createElement('img');
  body.className = 'doll-p body';
  body.src = parts.body;
  body.alt = '';
  const armR = document.createElement('img');
  armR.className = 'doll-p arm';
  armR.src = parts.arm;
  armR.alt = '';
  armRow.append(armL, body, armR);

  const legRow = document.createElement('div');
  legRow.className = 'doll-row';
  const legL = document.createElement('img');
  legL.className = 'doll-p leg flip';
  legL.src = parts.leg;
  legL.alt = '';
  const legR = document.createElement('img');
  legR.className = 'doll-p leg';
  legR.src = parts.leg;
  legR.alt = '';
  legRow.append(legL, legR);

  doll.append(head, armRow, legRow);
  return doll;
}

function setDoll(parts, emptyText) {
  const box = $('#skinDoll');
  if (!box) return;
  box.textContent = '';
  if (!parts) {
    const span = document.createElement('span');
    span.className = 'doll-empty';
    span.textContent = emptyText || '未导入';
    box.appendChild(span);
    return;
  }
  box.appendChild(buildDoll(parts));
}

/** 刷新皮肤卡：正版展示官方头像，离线展示导入的纸娃娃 */
async function renderSkinCard() {
  const box = $('#skinDoll');
  if (!box) return;
  const a = S.account || {};
  const name = (S.settings && S.settings.playerName) || '';
  const chip = $('#skinModeChip');
  const hint = $('#skinHint');
  const note = $('#skinNote');
  const btnImport = $('#btnSkinImport');
  const btnClear = $('#btnSkinClear');

  // 皮肤卡跟着「本次启动身份」走：切到离线时允许导入本地皮肤，哪怕正版账号还登着
  if (isOnlineActive()) {
    if (chip) {
      chip.textContent = '正版';
      chip.classList.add('chip-blue');
    }
    if (btnImport) btnImport.disabled = true;
    if (btnClear) btnClear.disabled = true;
    if (hint) hint.textContent = '正版皮肤由 Mojang 自动同步，改皮肤请到 minecraft.net。';
    if (note) note.textContent = '';
    // 官方皮肤只有脸的两块，没有纸娃娃切片，就直接放大头像
    const face = a.uuid ? faceCache.get(a.uuid) : null;
    if (face && face.base) {
      const box2 = $('#skinDoll');
      box2.textContent = '';
      const wrap = document.createElement('div');
      wrap.className = 'doll-head';
      wrap.style.width = wrap.style.height = '72px';
      const img = document.createElement('img');
      img.className = 'doll-p head';
      img.style.width = img.style.height = '72px';
      img.src = face.base;
      img.alt = '';
      wrap.appendChild(img);
      if (face.hat) {
        const hat = document.createElement('img');
        hat.className = 'doll-p hat';
        hat.style.width = hat.style.height = '72px';
        hat.src = face.hat;
        hat.alt = '';
        wrap.appendChild(hat);
      }
      box2.appendChild(wrap);
    } else {
      setDoll(null, '官方皮肤加载中');
    }
    return;
  }

  if (chip) {
    chip.textContent = '离线';
    chip.classList.remove('chip-blue');
  }
  if (btnImport) btnImport.disabled = false;
  if (btnClear) btnClear.disabled = false;
  if (hint) hint.textContent = '导入皮肤 PNG（64×64 / 64×32，≤ 1 MB），只影响启动器显示。';
  if (note) note.textContent = '';

  if (!name) {
    setDoll(null, '先设置玩家名');
    return;
  }
  const r = await api.skinLocal(name);
  if (!r.ok || !r.data) {
    setDoll(null, '未导入');
    return;
  }
  if (((S.settings && S.settings.playerName) || '') !== name) return;
  setDoll(r.data.parts);
}

async function importSkin() {
  const name = (S.settings && S.settings.playerName) || '';
  if (!name) {
    toast('请先设置离线玩家名', 'warn');
    return;
  }
  const r = await api.skinImport(name);
  if (!r.ok) {
    if (r.data && r.data.canceled) return;
    toast(r.error, 'err');
    return;
  }
  faceCache.delete(`local:${name.toLowerCase()}`);
  setDoll(r.data.parts);
  await paintSkin();
  toast('皮肤已导入', 'ok');
}

async function clearSkin() {
  const name = (S.settings && S.settings.playerName) || '';
  if (!name) return;
  const r = await api.skinClear(name);
  faceCache.delete(`local:${name.toLowerCase()}`);
  setDoll(null, '未导入');
  avatarEls().forEach(clearFace);
  await paintSkin();
  toast(r.data && r.data.removed ? '皮肤已移除' : '本来就没有皮肤', 'ok');
}
/* ---------------------------------------------------------------- 正版账号 */
S.account = null;

function renderAccount() {
  const a = S.account || {};
  const logged = Boolean(a.loggedIn);
  const online = isOnlineActive();

  const chip = $('#accountModeChip');
  if (chip) {
    chip.textContent = online ? '正版' : '离线';
    chip.classList.toggle('chip-blue', online);
  }

  $('#accountIdle').hidden = logged;
  $('#accountSigned').hidden = !logged;

  if (logged) {
    $('#accountName').textContent = a.name;
    $('#accountUuid').textContent = a.uuid;
    setAvatarLetter($('#accountAvatar'), (a.name || 'S').slice(0, 1).toUpperCase());
    $('#accountNote').textContent = a.encrypted
      ? '登录令牌已用系统凭据加密保存。'
      : '令牌以明文保存在本机配置目录。';
  } else {
    const ci = $('#msClientIdInput');
    if (ci) ci.value = a.clientId || '';
    $('#offlineNameLabel').textContent = (S.settings && S.settings.playerName) || 'Steve';
  }

  applyLoginModeUI();
  paintSkin().then(renderSkinCard);
}

/**
 * 把「启动身份」同步到所有相关位置：两处分段控件、首页玩家名输入框、侧栏、提示文案。
 * 只改界面，不发请求——切换动作在 setLoginMode 里做。
 */
function applyLoginModeUI() {
  const s = S.settings || {};
  const logged = Boolean(S.account && S.account.loggedIn);
  const mode = s.loginMode === 'msa' ? 'msa' : 'offline';
  const online = mode === 'msa' && logged;
  const name = online ? S.account.name : (s.playerName || 'Steve');

  $$('#homeModeSeg .seg, #accountModeSeg .seg').forEach((b) => {
    const isMsa = b.dataset.mode === 'msa';
    b.classList.toggle('active', isMsa === online);
    b.disabled = isMsa && !logged;
    b.title = isMsa && !logged ? '还没有登录微软账号' : '';
  });

  const input = $('#playerName');
  if (input) {
    // 正版身份下玩家名由账号决定，输入框只做展示
    input.disabled = online;
    input.value = name;
    input.title = online ? '用正版身份启动时，玩家名由账号决定' : '';
  }

  const hint = online
    ? `将以正版身份「${name}」启动，可进入正版验证服务器。`
    : logged
      ? `将以离线身份「${name}」启动；正版账号仍保持登录，随时可以切回。`
      : `将以离线身份「${name}」启动，只能进入离线服务器。`;
  if ($('#homeModeHint')) $('#homeModeHint').textContent = hint;
  if ($('#accountModeHint')) $('#accountModeHint').textContent = hint;

  // 侧栏跟着显示「这次真正会用的那个身份」
  const side = $('#sidePlayer');
  if (side) side.textContent = name;
  setAvatarLetter($('#avatar'), (name || 'S').slice(0, 1).toUpperCase());
  if ($('#sideAccountMode')) $('#sideAccountMode').textContent = online ? '正版账户' : '离线账户';
  if ($('#sideModeChip')) $('#sideModeChip').textContent = online ? '正版' : '本地';
}

/** 切换启动身份：只写 loginMode，不碰已保存的正版令牌 */
async function setLoginMode(next) {
  const want = next === 'msa' ? 'msa' : 'offline';
  if (want === 'msa' && !(S.account && S.account.loggedIn)) {
    toast('还没有登录微软账号，请先在上方登录', 'warn');
    return;
  }
  if (S.settings.loginMode === want) return;

  const r = await api.authSetMode(want);
  if (!r || !r.ok) {
    toast((r && r.error) || '切换失败', 'err');
    return;
  }
  S.settings.loginMode = (r.data && r.data.mode) || want;
  renderAccount();
  toast(want === 'msa' ? '已切换为正版身份' : '已切换为离线身份', 'ok');
}

async function loadAccount() {
  const r = await api.authStatus();
  if (r.ok) {
    S.account = r.data;
    renderAccount();
  }
}

async function startMsLogin() {
  const input = $('#msClientIdInput');
  const typed = input ? input.value.trim() : '';
  if (typed && (!S.account || typed !== S.account.clientId)) {
    await api.authSetClientId(typed);
    await loadAccount();
  }

  const r = await api.authLogin();
  if (!r.ok) {
    if (r.needClientId) {
      toast('请先填写 Azure 应用 ID', 'warn');
      input && input.focus();
      return;
    }
    toast(r.error, 'err');
    return;
  }

  const { userCode, url } = r.data;
  openModal({
    title: '登录微软账号',
    sub: '在浏览器里输入下面这串代码',
    html: `<div class="device-code">${esc(userCode)}</div>
      <p class="device-hint">打开 ${esc(url)}<br>输入代码并登录微软账号，这边的窗口会自动完成。</p>`,
    buttons: [
      {
        text: '取消',
        onClick: () => {
          api.authCancel();
          closeModal();
        },
      },
      { text: '打开浏览器', primary: true, onClick: () => api.openUrl(url) },
    ],
  });
}

/* ---------------------------------------------------------------- 整合包商店 */
S.packSource = 'modrinth';
S.packHits = [];
S.packBusy = false;

function fmtCount(n) {
  const v = Number(n) || 0;
  if (v >= 1000000) return `${(v / 1000000).toFixed(1)}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
  return String(v);
}

function showPackNotice(mode) {
  const el = $('#packNotice');
  if (!el) return;
  if (mode === 'key') {
    el.hidden = false;
    el.innerHTML = `
      <div><b>CurseForge 内置 Key 不可用</b>　当前版本的 Key 未配置或已失效；可以临时填一条自己的 Key，只保存在本地。</div>
      <input class="input" id="cfKeyInput" placeholder="可选：粘贴 CurseForge API Key" />
      <button class="btn-sm primary" id="btnSaveCfKey">保存</button>
      <button class="btn-sm" id="btnOpenCfKey">去申请</button>`;
    $('#btnOpenCfKey').onclick = () => api.openUrl('https://console.curseforge.com/?#/api-keys');
    $('#btnSaveCfKey').onclick = async () => {
      const key = $('#cfKeyInput').value.trim();
      if (!key) return;
      await api.setCfKey(key);
      showPackNotice('done');
      searchPacks();
    };
  } else if (mode === 'done') {
    el.hidden = false;
    el.style.background = 'rgba(106, 164, 240, 0.10)';
    el.style.borderColor = 'rgba(106, 164, 240, 0.28)';
    el.innerHTML = '<div>已保存 CurseForge API Key，可以搜索了。</div>';
  } else {
    el.hidden = true;
    el.innerHTML = '';
  }
}

function renderPackResults() {
  const grid = $('#packGrid');
  const empty = $('#packEmpty');
  if (!grid) return;

  if (!S.packHits.length) {
    grid.innerHTML = '';
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  grid.innerHTML = S.packHits
    .map(
      (h) => `
      <div class="pack-card" data-id="${esc(h.id)}">
        <img src="${esc(h.icon || '')}" alt="" />
        <div class="pack-info">
          <b>${esc(h.title)}</b>
          <p>${esc(h.description || '')}</p>
          <div class="pack-meta">
            <span>↓ ${fmtCount(h.downloads)}</span>
            ${h.author ? `<span>${esc(h.author)}</span>` : ''}
            ${h.versions && h.versions.length ? `<span>${esc(h.versions.slice(-1)[0])}</span>` : ''}
          </div>
        </div>
      </div>`
    )
    .join('');

  // CSP 禁止内联 onerror，改成统一挂监听
  grid.querySelectorAll('img').forEach((img) => {
    img.addEventListener('error', () => {
      img.style.visibility = 'hidden';
    });
  });
}

async function searchPacks() {
  if (S.packBusy) return;
  const q = ($('#packSearch').value || '').trim();
  S.packBusy = true;
  $('#btnPackSearch').disabled = true;
  $('#packEmpty').hidden = false;
  $('#packEmptyTitle').textContent = '正在搜索…';
  $('#packEmptyText').textContent = S.packSource === 'modrinth' ? '请求 Modrinth' : '请求 CurseForge';
  $('#packGrid').innerHTML = '';

  const r = await api.searchPacks(S.packSource, q, 0);
  S.packBusy = false;
  $('#btnPackSearch').disabled = false;

  if (!r.ok) {
    S.packHits = [];
    renderPackResults();
    if (r.needKey) {
      showPackNotice('key');
      $('#packEmptyTitle').textContent = '需要 API Key';
      $('#packEmptyText').textContent = '填好 Key 后会自动重新搜索。';
    } else {
      showPackNotice(false);
      $('#packEmptyTitle').textContent = '搜索失败';
      $('#packEmptyText').textContent = r.error || '网络异常，稍后再试';
    }
    return;
  }

  showPackNotice(false);
  S.packHits = r.data.hits || [];
  renderPackResults();

  const ph = $('#packSearchHint');
  if (ph) {
    const used = r.data.usedQuery;
    ph.hidden = !used;
    ph.textContent = used ? `中文关键词已按「${used}」检索` : '';
  }

  if (!S.packHits.length) {
    $('#packEmptyTitle').textContent = '没有找到结果';
    $('#packEmptyText').textContent = '换个关键词试试，或者切换来源。';
  }
}

function packVersionLabel(v) {
  const mc = v.gameVersions || [];
  const plain = mc.filter((x) => /^\d+(\.\d+)+$/.test(x));
  const loaders = (v.loaders || []).filter(Boolean);
  return {
    mc: plain.slice(0, 3).join(' / ') || mc.join(' / '),
    loader: loaders.slice(0, 2).join(' / '),
  };
}

async function openPackVersions(hit) {
  openModal({
    title: hit.title,
    sub: '正在读取版本列表…',
    html: '<div class="pack-ver-row"><span>请稍候</span></div>',
    buttons: [{ text: '关闭' }],
  });

  const r = await api.packVersions(S.packSource, hit.id);
  if (!r.ok) {
    openModal({
      title: hit.title,
      sub: '读取失败',
      html: `<div>${esc(r.error || '未知错误')}</div>`,
      buttons: [{ text: '知道了', primary: true }],
    });
    return;
  }

  const list = (r.data || []).slice(0, 40);
  if (!list.length) {
    openModal({
      title: hit.title,
      sub: '没有可用版本',
      html: '<div>这个整合包暂时没有可下载的版本。</div>',
      buttons: [{ text: '知道了', primary: true }],
    });
    return;
  }

  const rows = list
    .map((v, i) => {
      const { mc, loader } = packVersionLabel(v);
      const file = v.file || {};
      return `<div class="pack-ver-row" data-idx="${i}">
        <b>${esc(v.number || v.name || '')}</b>
        <span>${esc(mc)}${loader ? ' · ' + esc(loader) : ''}</span>
        <em>${esc(v.type || '')}</em>
        <button class="btn-sm" data-install="${i}">安装</button>
      </div>`;
    })
    .join('');

  openModal({
    title: hit.title,
    sub: `共 ${r.data.length} 个版本，列出最近 ${list.length} 个`,
    html: `<div class="pack-ver-list">${rows}</div>`,
    buttons: [{ text: '关闭' }],
  });

  $('#modalBody').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-install]');
    if (!btn) return;
    const v = list[Number(btn.dataset.install)];
    if (!v || !v.file || !v.file.url) {
      toast('这个版本没有可用的下载地址', 'err');
      return;
    }
    const { mc } = packVersionLabel(v);
    startPackInstall(hit, v, mc.split(' / ')[0]);
  });
}

async function startPackInstall(hit, ver, mcVersion) {
  const body = $('#modalBody');
  const foot = $('#modalFoot');
  if (foot) foot.innerHTML = '';
  const paint = (percent, message) => {
    if (!body) return;
    body.innerHTML = `<div class="pack-ver-row" style="border:none">
        <b>${esc(hit.title)}</b><span>${esc(ver.number || '')}</span>
      </div>
      <div class="pack-ver-row" style="border:none"><span>${esc(message || '准备中…')}</span></div>
      <div class="pack-ver-row" style="border:none">
        <div style="flex:1;height:6px;border-radius:3px;background:var(--bg-2);overflow:hidden">
          <div style="width:${Math.max(2, percent || 0)}%;height:100%;background:var(--brand-2);transition:width .3s"></div>
        </div>
        <b style="width:42px;text-align:right">${Math.round(percent || 0)}%</b>
      </div>`;
  };
  paint(1, '准备中…');

  // 进度统一走右下角那张卡（事件在 boot 里全局订阅，这里不再重复注册）
  dockProgress.start(`${hit.title} · ${ver.number || ''}`);

  const r = await api.installPack({
    source: S.packSource,
    downloadUrl: ver.file.url,
    fileName: ver.file.filename || '',
    mcVersion: mcVersion || '',
  });

  if (!r.ok) {
    paint(0, '失败');
    dockProgress.fail(r.error);
    toast(r.error, 'err');
    openModal({
      title: '安装失败',
      sub: hit.title,
      html: `<div>${esc(r.error)}</div>`,
      buttons: [{ text: '知道了', primary: true }],
    });
    return;
  }

  const d = r.data;
  const fails = (d.failed || []).length;
  dockProgress.done(`已装 ${d.files} 个文件`);
  openModal({
    title: '安装完成',
    sub: `${d.name} · ${d.files} 个文件`,
    html: `<div class="pack-preview">
        ${packRow('实例', d.id)}
        ${packRow('游戏版本', d.mcVersion)}
        ${packRow('加载器', d.loaderId)}
        ${packRow('配置文件', d.overrides ? `${d.overrides} 个` : '')}
      </div>
      ${
        fails
          ? `<div class="pack-warn">有 ${fails} 个文件下载失败，进游戏可能缺模组，可重装一次补齐。</div>`
          : ''
      }`,
    buttons: [
      {
        text: '去版本管理',
        primary: true,
        onClick: async () => {
          closeModal();
          await refreshInstalledAndRender();
          switchView('versions');
        },
      },
    ],
  });
  refreshInstalledAndRender();
}


/* ---------------------------------------------------------------- 资源下载（模组 / 光影 / 材质包 / 整合包） */
S.contentKind = 'mod';
S.contentHits = [];

/** 当前选中的实例；资源页的所有操作都以它为安装目标 */
function contentContext() {
  return S.installed.find((v) => `${v.dir}|${v.id}` === S.selected) || null;
}

/**
 * 资源页三块面板的显隐：整合包 / 普通资源列表 / 详情页。
 * 详情打开时另外两块都收起来，避免列表在下面透出来。
 */
function applyContentPanels() {
  const pack = $('#contentPackPanel');
  const list = $('#contentListPanel');
  const detail = $('#contentDetail');
  if (!pack || !list) return;
  const isPack = S.contentKind === 'modpack';
  const detailOpen = detail && !detail.hidden;
  pack.hidden = !isPack || detailOpen;
  list.hidden = isPack || detailOpen;
}

function closeContentDetail() {
  const detail = $('#contentDetail');
  if (!detail) return;
  detail.hidden = true;
  detail.innerHTML = '';
  applyContentPanels();
}

/* ---------------------------------------------------------------- 资源详情页 */

const CONTENT_KIND_LABEL = { mod: '模组', shader: '光影', resourcepack: '材质包', modpack: '整合包' };

/** 极简 Markdown 清理：详情页只做可读排版，不解析富文本，避免引入渲染器 */
function detailText(md) {
  return String(md || '')
    .replace(/\r/g, '')
    .replace(/```[\s\S]*?```/g, '\n')
    .replace(/```[a-zA-Z]*/g, '')
    .replace(/`{3,}/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[\(([^)\]]+)\)\]\]/g, '$1') // 部分项目用 [[(url)]] 这种非标准写法
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '· ')
    .replace(/^\s*(---|===)\s*$/gm, '')
    .replace(/[*_`>#]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 打开某个项目的详情：简介 + 可选版本列表。
 * 版本列表沿用当前筛选（游戏版本 / 加载器），筛不到就退回全部，
 * 否则用户挑版本时会以为项目只有这几个版本。
 */
async function openContentDetail(hit) {
  const detail = $('#contentDetail');
  if (!detail) return;
  const kind = S.contentKind;
  const kindLabel = CONTENT_KIND_LABEL[kind] || '资源';

  detail.hidden = false;
  applyContentPanels();

  detail.innerHTML =
    `<button class="detail-back" id="btnDetailBack">← 返回${kindLabel}列表</button>` +
    `<div class="detail-head">` +
    `<img class="detail-icon" src="${esc(hit.icon || '')}" alt="" />` +
    `<div class="detail-title"><h2>${esc(hit.title)}</h2>` +
    `<div class="detail-meta">` +
    `<span>↓ <b>${fmtCount(hit.downloads || 0)}</b> 次下载</span>` +
    (hit.author ? `<span>作者 <b>${esc(hit.author)}</b></span>` : '') +
    `<span>${kindLabel}</span></div>` +
    `<div class="detail-tags">${(hit.categories || [])
      .slice(0, 6)
      .map((c) => `<span class="chip">${esc(c)}</span>`)
      .join('')}</div></div></div>` +
    `<div class="detail-desc" id="detailDesc">${esc(hit.description || '')}</div>` +
    `<div class="detail-sec-head">可选版本<em id="detailVerCount">正在读取…</em></div>` +
    `<div id="detailVersions"><div class="skel-card"></div></div>`;

  const back = $('#btnDetailBack');
  if (back) back.onclick = closeContentDetail;

  // 图标加载失败时不要留一个破图框
  const icon = detail.querySelector('.detail-icon');
  if (icon) icon.addEventListener('error', () => { icon.style.visibility = 'hidden'; });

  // 正文（简介全量）与版本列表并行拉
  const mc = $('#contentMc') ? $('#contentMc').value : '';
  const loader = kind === 'mod' && $('#contentLoader') ? $('#contentLoader').value : '';

  api.contentDetail(hit.id).then((r) => {
    const box = $('#detailDesc');
    if (!r.ok || !box) return;
    const body = detailText(r.data.body);
    if (body) box.textContent = body.length > 4000 ? `${body.slice(0, 4000)}\n…` : body;
  });

  let vs = [];
  const r = await api.contentVersions({ kind, projectId: hit.id, mcVersion: mc, loader });
  if (r.ok && r.data.length) {
    vs = r.data;
  } else {
    const all = await api.contentVersions({ kind, projectId: hit.id, mcVersion: '', loader: '' });
    if (all.ok) vs = all.data;
  }

  if (detail.hidden) return; // 已经退回去了，别覆盖别的页面
  renderDetailVersions(hit, vs, r.ok && r.data.length ? '' : '当前筛选下没有匹配版本，下面是该项目的全部版本');
}

function renderDetailVersions(hit, vs, note) {
  const box = $('#detailVersions');
  const count = $('#detailVerCount');
  if (!box) return;

  if (!vs.length) {
    box.innerHTML = '<div class="pack-warn">这个项目没有可下载的版本。</div>';
    if (count) count.textContent = '0 个';
    return;
  }
  if (count) count.textContent = `${vs.length} 个版本`;

  const rows = vs
    .slice(0, 80)
    .map((v, i) => {
      const mcs = (v.gameVersions || []).filter((x) => /^\d/.test(x)).slice(0, 2).join(' / ');
      const loaders = (v.loaders || []).slice(0, 2).join(' / ');
      const date = (v.date || '').slice(0, 10);
      const tag = v.type === 'release' ? 'rel' : '';
      return (
        `<div class="detail-ver" data-i="${i}">` +
        `<div class="dv-main"><b>${esc(v.number)}</b>` +
        `<span>${[mcs, loaders, date].filter(Boolean).map((x) => esc(x)).join(' · ')}</span></div>` +
        `<em class="${tag}">${esc(v.type || '')}</em>` +
        `<button class="btn-sm btn-primary" data-install="${i}">安装</button>` +
        `</div>`
      );
    })
    .join('');

  box.innerHTML = (note ? `<div class="pack-warn">${esc(note)}</div>` : '') + rows;

  box.onclick = (e) => {
    const btn = e.target.closest('button[data-install]');
    if (!btn) return;
    const v = vs[Number(btn.dataset.install)];
    if (v) planContentInstall(hit, v);
  };
}

function renderContentFilters() {
  const sel = $('#contentMc');
  if (!sel) return;
  const cur = contentContext();
  const releases = ((S.manifest && S.manifest.versions) || []).filter((v) => v.type === 'release');
  const keep = sel.value || (cur && cur.mcVersion) || '';
  const opts = releases.map((v) => v.id);
  if (cur && cur.mcVersion && !opts.includes(cur.mcVersion)) opts.unshift(cur.mcVersion);
  sel.innerHTML = opts.length
    ? opts.map((id) => `<option value="${esc(id)}">${esc(id)}</option>`).join('')
    : '<option value="">（版本清单未加载）</option>';
  if (keep && Array.from(sel.options).some((o) => o.value === keep)) sel.value = keep;

  // 模组才需要按加载器筛选；光影/材质包的 loaders 是 iris/optifine，与实例无关
  $('#contentLoaderWrap').hidden = S.contentKind !== 'mod';
  if (S.contentKind === 'mod' && !$('#contentLoader').value && cur && cur.loader) {
    const hit = Array.from($('#contentLoader').options).find((o) => o.value === cur.loader);
    if (hit) $('#contentLoader').value = cur.loader;
  }

  // 光影/材质包按小版本系列匹配，把口径写在页面上，免得被当成筛选失效
  const notice = $('#contentNotice');
  if (notice) {
    const packLike = S.contentKind !== 'mod';
    notice.hidden = !packLike;
    if (packLike) {
      const picked = sel.value || (cur && cur.mcVersion) || '';
      const parts = String(picked).split('.');
      const fam = parts.length >= 3 ? `${parts[0]}.${parts[1]}.x` : picked;
      notice.innerHTML =
        `光影与材质包按 <b>${esc(fam || '当前小版本')}</b> 全系列匹配：` +
        `只标注到旧小版本的包在 ${esc(picked || '当前版本')} 上同样可用，也会一并列出。`;
    }
  }

  // 安装目标可在本页直接切换，不必回首页
  const target = $('#contentTarget');
  if (target) {
    const keepTarget = S.selected || (cur ? `${cur.dir}|${cur.id}` : '');
    target.innerHTML = S.installed.length
      ? S.installed
          .map((v) => `<option value="${esc(`${v.dir}|${v.id}`)}">${esc(v.id)}</option>`)
          .join('')
      : '<option value="">（没有实例）</option>';
    if (keepTarget && Array.from(target.options).some((o) => o.value === keepTarget)) {
      target.value = keepTarget;
    }
  }
}

function renderContentResults(loading) {
  const grid = $('#contentGrid');
  const empty = $('#contentEmpty');
  if (!grid) return;

  if (loading) {
    grid.innerHTML = '';
    empty.hidden = false;
    $('#contentEmptyTitle').textContent = '正在搜索…';
    $('#contentEmptyText').textContent = '请求 Modrinth';
    return;
  }
  if (!S.contentHits.length) {
    grid.innerHTML = '';
    const kw = ($('#contentSearch').value || '').trim();
    empty.hidden = false;
    $('#contentEmptyTitle').textContent = kw ? '没有结果' : '还没有搜索';
    $('#contentEmptyText').textContent = kw
      ? '换个关键词，或把游戏版本 / 加载器改成「不限」再试。'
      : '输入关键词后回车（或点「搜索」），结果会显示在这里，点开就能装到这个实例。';
    return;
  }

  empty.hidden = true;
  grid.innerHTML = S.contentHits
    .map(
      (h) => `
      <div class="pack-card" data-id="${esc(h.id)}">
        <img src="${esc(h.icon || '')}" alt="" />
        <div class="pack-info">
          <b>${esc(h.title)}</b>
          <p>${esc(h.description || '')}</p>
          <div class="pack-meta">
            <span>↓ ${fmtCount(h.downloads)}</span>
            <span>${esc((h.categories || []).slice(0, 2).join(' · '))}</span>
          </div>
        </div>
      </div>`
    )
    .join('');

  // CSP 禁止内联 onerror
  grid.querySelectorAll('img').forEach((img) => {
    img.addEventListener('error', () => {
      img.style.visibility = 'hidden';
    });
  });
}

async function searchContent() {
  renderContentResults(true);
  const r = await api.contentSearch({
    kind: S.contentKind,
    query: $('#contentSearch').value.trim(),
    mcVersion: $('#contentMc').value,
    loader: S.contentKind === 'mod' ? $('#contentLoader').value : '',
    sort: $('#contentSort').value,
  });
  if (!r.ok) {
    S.contentHits = [];
    renderContentResults();
    toast(r.error, 'err');
    return;
  }
  S.contentHits = r.data.hits;
  renderContentResults();

  // 中文查询被翻译成英文时说明一句，免得用户以为搜错了
  const hint = $('#contentSearchHint');
  if (hint) {
    const used = r.data.usedQuery;
    hint.hidden = !used;
    hint.textContent = used ? `中文关键词已按「${used}」检索` : '';
  }
}

async function planContentInstall(hit, version) {
  const cur = contentContext();
  if (!cur) {
    toast('请先在首页选择一个实例，再安装到它', 'warn');
    return;
  }
  if (!version.file) {
    toast('这个版本没有可下载的文件', 'err');
    return;
  }

  openModal({
    title: '准备安装',
    sub: `${hit.title} · ${version.number}`,
    html: '<p class="pack-tip">正在解析依赖…</p>',
    buttons: [{ text: '取消', onClick: closeModal }],
  });

  // 依赖解析要串几次 API，给个上限，避免网络差时弹窗一直停在「解析中」
  const r = await Promise.race([
    api.contentPlan({
      dir: cur.dir,
      instanceId: cur.id,
      kind: S.contentKind,
      versionId: version.id,
      mcVersion: $('#contentMc').value,
      loader: S.contentKind === 'mod' ? $('#contentLoader').value : '',
    }),
    new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: '解析超时，请重试' }), 25000)),
  ]);
  if (!r.ok) {
    closeModal();
    toast(r.error, 'err');
    return;
  }
  const p = r.data;
  S.contentPlan = p;
  const total = p.files.reduce((n, f) => n + f.size, 0);
  const deps = p.files.filter((f) => f.dependency);
  const depInfo = p.deps || { total: 0, installed: 0, pending: 0, unresolved: [] };

  // 前置检查：已装的不再重复列出，待下载的标出来，解析不了的单独警告
  const pendingDeps = deps.filter((f) => !f.installed);
  const installedDeps = deps.filter((f) => f.installed);
  const depRows = [
    ...pendingDeps.map(
      (f) =>
        `<div class="dep-row"><span class="dep-name" title="${esc(f.name)}">${esc(
          f.title || f.name
        )}</span><span class="dep-st">待下载 · ${fmtBytes(f.size)}</span></div>`
    ),
    ...installedDeps.map(
      (f) =>
        `<div class="dep-row ok"><span class="dep-name" title="${esc(f.name)}">${esc(
          f.title || f.name
        )}</span><span class="dep-st">已在实例中</span></div>`
    ),
    ...(depInfo.unresolved || []).map(
      (u) =>
        `<div class="dep-row fail"><span class="dep-name">${esc(u.name)}</span><span class="dep-st">无法自动获取</span></div>`
    ),
  ].join('');

  const depBlock = depInfo.total
    ? `<div class="detail-sec-head" style="margin:14px 0 0">前置检查<em>${depInfo.total} 个必需前置${
        depInfo.pending ? `，${depInfo.pending} 个待下载` : '，均已就绪'
      }</em></div><div class="dep-list">${depRows}</div>`
    : S.contentKind === 'mod'
      ? '<p class="hint" style="margin-top:12px">这个版本没有声明必需前置。</p>'
      : '';

  const unresolvedWarn = depInfo.unresolved && depInfo.unresolved.length
    ? `<div class="pack-warn">有 ${depInfo.unresolved.length} 个前置发布方没有给出可解析的信息，安装后若启动报缺前置，需要手动去搜同名模组补上。</div>`
    : '';

  openModal({
    title: '准备安装',
    sub: `${hit.title} · ${version.number}`,
    html: `
      <div class="pack-preview">
        <div class="pack-row"><span>文件</span><b>${p.files.length} 个${deps.length ? `（含 ${deps.length} 个依赖）` : ''}</b></div>
        <div class="pack-row"><span>总体积</span><b>${fmtBytes(total)}</b></div>
        <div class="pack-row"><span>安装到</span><b class="ellipsis" title="${esc(p.dir)}">${esc(p.dir)}</b></div>
      </div>
      ${depBlock}
      ${unresolvedWarn}
      ${p.warnings.length ? `<div class="pack-warn">${p.warnings.map((w) => esc(w)).join('<br>')}</div>` : ''}
      ${p.isolated ? '' : '<div class="pack-warn">该实例未启用版本隔离，文件会装到游戏根目录，由所有实例共用。</div>'}
    `,
    buttons: [
      { text: '取消', onClick: closeModal },
      { text: '开始安装', primary: true, onClick: () => runContentInstall(hit, version) },
    ],
  });
}

async function runContentInstall(hit, version) {
  const cur = contentContext();
  if (!cur) return;

  $$('#modalFoot button').forEach((b) => {
    b.disabled = true;
  });
  const mainBtn = $$('#modalFoot button').find((b) => b.classList.contains('btn-primary'));
  if (mainBtn) mainBtn.textContent = '安装中…';

  dockProgress.start(`${hit.title} · ${version.number}`);
  S.contentInstalling = true;

  const r = await api.contentInstall({
    dir: cur.dir,
    instanceId: cur.id,
    kind: S.contentKind,
    versionId: version.id,
    mcVersion: $('#contentMc').value,
    loader: S.contentKind === 'mod' ? $('#contentLoader').value : '',
    planned: S.contentPlan, // 复用刚解析好的清单，省一轮 API 往返
  });

  $$('#modalFoot button').forEach((b) => {
    b.disabled = false;
  });

  S.contentPlan = null;
  S.contentInstalling = false;
  if (r.ok) {
    dockProgress.done(`已装 ${r.data.installed} 个文件`);
    closeModal();
    const extra = r.data.dependencies ? `（含 ${r.data.dependencies} 个依赖）` : '';
    toast(`已安装 ${r.data.installed} 个文件${extra}`, 'ok');
    if (r.data.failed && r.data.failed.length) {
      toast(`${r.data.failed.length} 个文件下载失败，可重试`, 'warn');
    }
    refreshInstalledAndRender();
  } else {
    dockProgress.fail(r.error);
    toast(r.error, 'err');
  }
}

/* ---------------------------------------------------------------- 导出整合包 */
async function exportPackFlow(v) {
  const r = await api.exportPlan(v.dir, v.id);
  if (!r.ok) {
    toast(r.error, 'err');
    return;
  }
  const p = r.data;

  const rows = p.items
    .map(
      (it) => `
      <label class="exp-row ${it.available ? '' : 'disabled'}">
        <input type="checkbox" data-key="${esc(it.key)}" ${it.enabled ? 'checked' : ''} ${it.available ? '' : 'disabled'} />
        <span class="exp-label">${esc(it.label)}</span>
        <span class="exp-meta">${it.available ? `${it.files} 个文件 · ${fmtBytes(it.bytes)}` : '没有内容'}</span>
      </label>`
    )
    .join('');

  // 非隔离实例的内容在游戏根目录，属于所有实例共用，导不出去
  const warn = p.isolated
    ? ''
    : `<div class="pack-warn">这个实例没有开启版本隔离，mods / config 位于游戏根目录、由所有实例共用，不会被打进包内。若要完整导出，请先把该实例设为版本隔离。</div>`;

  openModal({
    title: '导出整合包',
    sub: p.id,
    html: `
      <div class="pack-preview">
        ${p.mc ? `<div class="pack-row"><span>游戏版本</span><b>${esc(p.mc)}</b></div>` : ''}
        <div class="pack-row"><span>加载器</span><b>${esc(p.loader || '原版')}</b></div>
        <div class="pack-row"><span>需要 Java</span><b>${p.java} 或更高</b></div>
      </div>
      <p class="pack-tip" style="margin-top:9px">始终包含版本定义与说明；不含 jar 和公共库（首次启动自动补齐）。</p>
      <div class="exp-list">${rows}</div>
      ${warn}
      <div class="exp-progress" hidden><div class="exp-bar"><i></i></div><span>0%</span></div>
    `,
    buttons: [
      { text: '取消', onClick: closeModal },
      { text: '选择位置并导出', primary: true, onClick: () => runPackExport(v) },
    ],
  });
}

async function runPackExport(v) {
  const include = {};
  $$('#modalBody input[data-key]').forEach((el) => {
    include[el.dataset.key] = el.checked;
  });

  const picked = await api.exportPick(`${v.id}-整合包`);
  if (!picked.ok) {
    toast(picked.error, 'err');
    return;
  }
  if (!picked.data) return; // 用户取消

  const bar = $('#modalBody .exp-progress');
  if (bar) bar.hidden = false;
  $$('#modalFoot button').forEach((b) => {
    b.disabled = true;
  });

  const r = await api.exportPack({ dir: v.dir, id: v.id, outPath: picked.data, include });
  $$('#modalFoot button').forEach((b) => {
    b.disabled = false;
  });

  if (r.ok) {
    closeModal();
    toast(`已导出 ${fmtBytes(r.data.bytes)} · ${r.data.files} 个文件`, 'ok');
    api.openPath(picked.data.replace(/[\\/][^\\/]+$/, ''));
  } else {
    toast(r.error, 'err');
    if (bar) bar.hidden = true;
  }
}

/* ---------------------------------------------------------------- 整合包导入 */
const PACK_KIND_LABEL = {
  launcher: '启动器导出的整包',
  instance: '仅含 mods / config 的实例目录',
  curseforge: 'CurseForge 清单包',
  modrinth: 'Modrinth 清单包',
  unknown: '无法识别的压缩包',
};

function packRow(label, value) {
  if (!value) return '';
  return `<div class="pack-row"><span>${esc(label)}</span><b>${esc(value)}</b></div>`;
}

async function importPackFlow(presetFile) {
  // 直接挂在 onclick 上时第一个参数是 MouseEvent，这里必须挡掉
  let file = typeof presetFile === 'string' ? presetFile : '';
  if (!file) {
    const picked = await api.pickPack();
    if (!picked.ok || !picked.data) return;
    file = picked.data;
  }

  const info = await api.inspectPack(file);
  if (!info.ok) {
    toast(info.error, 'err');
    return;
  }

  const target = S.settings.mcDir;
  const size = fmtBytes(info.size || 0);

  // 清单包（CurseForge / Modrinth）需要现场装加载器，当前版本做不到
  if (info.kind === 'curseforge' || info.kind === 'modrinth') {
    openModal({
      title: '这个包需要在装加载器',
      sub: PACK_KIND_LABEL[info.kind],
      html: `<div class="pack-preview">
        ${packRow('游戏版本', info.mcVersion)}
        ${packRow('加载器', info.loader)}
        ${packRow('模组数量', info.mods ? `${info.mods} 个` : '')}
      </div>
      <div style="margin-top:12px">这类包只有模组清单，不含版本文件，需要在线安装 ${
        info.loader || '对应加载器'
      } 才能启动。当前版本还没做加载器安装，建议先用 PCL 装一份，再导出整合包给 SMMCL 导入。</div>`,
      buttons: [{ text: '知道了', primary: true }],
    });
    return;
  }

  if (info.kind === 'unknown') {
    openModal({
      title: '认不出这个压缩包',
      sub: path_basename(file),
      html: '<div>包里既没有 <code>versions/</code> 也没有 <code>mods/</code>，可能选错了文件。</div>',
      buttons: [{ text: '知道了', primary: true }],
    });
    return;
  }

  openModal({
    title: '导入整合包',
    sub: info.name,
    html: `<div class="pack-preview">
      ${packRow('类型', PACK_KIND_LABEL[info.kind])}
      ${packRow('游戏版本', info.mcVersion)}
      ${packRow('加载器', info.loader)}
      ${packRow('模组数量', info.mods ? `${info.mods} 个` : '')}
      ${packRow('实例', info.instances ? info.instances.join('、') : '')}
      ${packRow('压缩包', `${size} · ${info.files} 个文件`)}
      ${packRow('导入到', target)}
    </div>
    <div style="margin-top:12px" class="pack-tip">同名实例会自动改名，不会覆盖你已有的版本。</div>`,
    buttons: [
      { text: '取消' },
      { text: '开始导入', primary: true, onClick: () => runImport(file, target, info) },
    ],
  });
}

async function runImport(file, target, info) {
  $('#modalBody').innerHTML = '<div class="pack-preview"><div class="pack-row"><span>正在解压并合并…</span><b>请稍候</b></div></div>';
  $('#modalFoot').innerHTML = '';

  const r = await api.importPack(file, target);
  if (!r.ok) {
    openModal({
      title: '导入失败',
      sub: path_basename(file),
      html: `<div>${esc(r.error)}</div>`,
      buttons: [{ text: '知道了', primary: true }],
    });
    return;
  }

  const d = r.data;
  const verLines = d.versions
    .map((v) => `<li><code>${esc(v.id)}</code>${v.renamed ? `（原名 ${esc(v.from)}，已重命名避免冲突）` : ''}</li>`)
    .join('');

  openModal({
    title: '导入完成',
    sub: `${d.versions.length} 个实例 · ${d.files} 个文件`,
    html: `<div class="pack-preview">
        ${verLines ? `<div class="pack-row"><span>新增实例</span><b>${d.versions.length} 个</b></div>` : ''}
        ${d.dirs.length ? packRow('合并目录', d.dirs.slice(0, 8).join('、') + (d.dirs.length > 8 ? '…' : '')) : ''}
      </div>
      ${verLines ? `<ul class="pack-list">${verLines}</ul>` : ''}
      ${d.warnings.length ? `<div class="pack-warn">${d.warnings.map((w) => `· ${esc(w)}`).join('<br>')}</div>` : ''}`,
    buttons: [
      {
        text: '看看新实例',
        primary: true,
        onClick: async () => {
          closeModal();
          await refreshInstalledAndRender();
          switchView('versions');
        },
      },
    ],
  });

  refreshInstalledAndRender();
}

function path_basename(p) {
  return String(p || '').split(/[\\/]/).pop();
}


/* ---------------------------------------------------------------- 显卡偏好 */
async function applyGpuPreference(mode) {
  const el = $('#gpuPerfSwitch');
  el.disabled = true;
  try {
    const r = await api.applyGpuAll(mode);
    if (!r.ok) {
      toast(r.error, 'err');
      return false;
    }
    const d = r.data;
    const okCount = d.applied.length;
    const failCount = d.failed.length;
    const label = mode === 'auto' ? '自动选择' : '高性能';

    if (!okCount && !failCount) {
      toast('没有找到可用的 Java，请先点「重新扫描」或手动指定 javaw.exe', 'warn');
      return false;
    }
    if (!failCount) {
      toast(`已为 ${okCount} 个 Java 设置「${label}」，覆盖 ${d.count} 个版本`, 'ok');
      return true;
    }
    openModal({
      title: '显卡偏好设置结果',
      sub: `${label} · 成功 ${okCount} 个，失败 ${failCount} 个`,
      html: `<div>${d.failed
        .map((f) => `<p style="margin-bottom:8px"><code>${esc(f.exe)}</code><br>${esc(f.error || '写入失败')}</p>`)
        .join('')}</div>`,
      buttons: [{ text: '知道了', primary: true }],
    });
    return okCount > 0;
  } finally {
    el.disabled = false;
  }
}

function renderSettings() {
  const s = S.settings;

  const autoItem = `
    <div class="java-item ${!s.javaPath ? 'selected' : ''}" data-java="">
      <span class="j-dot"></span>
      <div class="j-main">
        <b>自动选择（推荐）</b>
        <span>按版本要求匹配最合适的 Java</span>
      </div>
      <span class="j-tag chip">默认</span>
    </div>`;
  $('#javaList').innerHTML =
    autoItem +
    S.javaList
      .map(
        (j) => `
      <div class="java-item ${s.javaPath === j.path ? 'selected' : ''}" data-java="${esc(j.path)}">
        <span class="j-dot"></span>
        <div class="j-main">
          <b>Java ${j.major} · ${esc(j.version)}</b>
          <span title="${esc(j.path)}">${esc(j.source)} · ${j.bits || '?'} 位 · ${esc(j.path)}</span>
        </div>
        <span class="j-tag chip ${j.major >= 17 ? 'chip-green' : ''}">${esc(j.vendor || 'Java')}</span>
      </div>`
      )
      .join('');

  $('#javaPathInput').value = s.javaPath || '';
  $('#mcDirInput').value = s.mcDir || '';

  // 256 MB 一档（0.25 GB），显示不出现 3.7 这种怪值
  const MEM_STEP = 256;
  const memGB = (m) => {
    const gb = m / 1024;
    return `${Number.isInteger(gb) ? gb : gb.toFixed(2).replace(/0$/, '')} GB`;
  };
  // 上限：物理内存的 75%，但不超过 16 GB；低配机至少留 2 GB 可用
  const capByRam = Math.floor((S.memoryTotal * 0.75) / MEM_STEP) * MEM_STEP;
  const maxMem = Math.max(2048, Math.min(16384, capByRam));
  const memVal = Math.min(maxMem, Math.max(1024, Math.round(s.memory / MEM_STEP) * MEM_STEP));
  [$('#memory'), $('#memory2')].forEach((el) => {
    el.max = String(maxMem);
    el.step = String(MEM_STEP);
    el.value = String(memVal);
  });
  $('#memLabel').textContent = memGB(memVal);
  $('#memLabel2').textContent = memGB(memVal);
  $('#memHint').textContent = `物理内存 ${(S.memoryTotal / 1024).toFixed(0)} GB · 可分配上限 ${memGB(maxMem)}`;

  $('#jvmArgs').value = s.jvmArgs || '';
  $('#fullscreenSwitch').checked = Boolean(s.fullscreen);
  $('#showLogSwitch').checked = s.showLog === true;
  $('#autoCheckSwitch').checked = s.autoCheck !== false;
  $('#gpuFallbackSwitch').checked = Boolean(s.gpuFallback);
  $('#gpuPerfSwitch').checked = Boolean(s.gpuHighPerf);
  $('#threads').value = String(s.downloadThreads || 8);
  $('#threadLabel').textContent = String(s.downloadThreads || 8);

  $$('#sourceSwitch .seg, #sourceSwitch2 .seg').forEach((b) =>
    b.classList.toggle('active', b.dataset.source === s.downloadSource)
  );

  $$('#themeSwitch .seg').forEach((b) => b.classList.toggle('active', b.dataset.theme === (s.theme || 'auto')));
  const accent = s.accent === 'wallpaper' ? 'wallpaper' : 'brand';
  $$('#accentSwitch .seg').forEach((b) => b.classList.toggle('active', b.dataset.accent === accent));
  const hint = $('#accentHint');
  if (hint) {
    const has = Boolean(s.wallpaper && s.wallpaper.enabled && s.wallpaper.image);
    hint.textContent = accent === 'wallpaper' ? (has ? '跟随背景图' : '缺少背景图') : '校徽蓝';
    hint.style.color = accent === 'wallpaper' && !has ? 'var(--gold)' : '';
  }

  // 玩家名与侧栏跟随「当前生效身份」：正版身份下显示账号名
  applyLoginModeUI();

  // 布局（侧栏 / 顶部标签 / 折叠）控件状态同步
  applyLayout();

  renderWallpaper();
}

/* ---------------------------------------------------------------- 更新提示 */
function updateUpdateBar() {
  const latest = S.latest && S.latest.release;
  const installedIds = new Set(S.installed.map((v) => v.id));
  const hasLatest = latest ? installedIds.has(latest) : false;
  const newer = Boolean(latest) && !hasLatest;

  $('#kvLatest').textContent = latest ? `${latest}` : '检查中…';

  $$('.nav-dot:not(.accent)').forEach((dot) => (dot.hidden = !newer));

  const bar = $('#updateBar');
  if (bar) {
    bar.hidden = !newer || S.updateDismissed === latest;
    if (newer) {
      $('#updateVersion').textContent = latest;
      const snap = S.latest.snapshot;
      $('#updateHint').textContent =
        latest === snap ? '官方已发布最新快照，可安装体验' : '官方已发布新的正式版，可一键安装';
    }
  }
}

/* ---------------------------------------------------------------- 下载列表 */
function filteredVersions() {
  if (!S.manifest) return [];
  let list = S.manifest.versions;
  if (S.filter !== 'all') list = list.filter((v) => v.type === S.filter);
  const q = S.search.trim().toLowerCase();
  if (q) list = list.filter((v) => v.id.toLowerCase().includes(q));
  return list;
}

/* 大版本分组：26.4 / 26.4.1 / 26.4-rc-2 → 26.4；1.21.11 → 1.21；旧式周快照 25w46a → 25w */
function versionMajor(id) {
  const s = String(id || '');
  let m = /^(\d+)\.(\d+)/.exec(s);
  if (m) return `${m[1]}.${m[2]}`;
  m = /^([ab]\d+\.\d+)/.exec(s);
  if (m) return m[1];
  m = /^(\d{2})w\d{2}/.exec(s);
  if (m) return `${m[1]}w`;
  return s;
}

function groupVersions(list) {
  const map = new Map();
  for (const v of list) {
    const key = versionMajor(v.id);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(v);
  }
  return Array.from(map, ([key, items]) => ({ key, items }));
}

S.dlMajor = null; // 当前打开的大版本详情；null = 大版本列表
S.dlFor = null; // 加载器卡片上次对准的大版本，避免每次重绘都重拉加载器版本

function loaderCardToDock() {
  const card = $('#loaderCard');
  const dock = $('#loaderDock');
  if (card && dock && card.parentElement !== dock) dock.appendChild(card);
}

function dlRowHtml(v, installedMap, latestId) {
  const known = installedMap.get(v.id);
  const inst = S.installing.get(v.id);
  let action = '';
  if (inst) {
    action = `
      <div class="dl-progress">
        <div class="progress"><i style="width:${inst.percent || 0}%"></i></div>
        <small>${esc(inst.message || '安装中…')}${inst.percent ? ` · ${inst.percent}%` : ''}</small>
      </div>`;
  } else if (known && known.hasJar) {
    action = '<button class="btn-sm" disabled>已安装</button>';
  } else if (known) {
    action = `<button class="btn-sm btn-primary" data-install="${esc(v.id)}">修复</button>`;
  } else {
    action = `<button class="btn-sm btn-primary" data-install="${esc(v.id)}">安装</button>`;
  }
  const typeChip = v.type === 'release' ? 'chip-green' : v.type === 'snapshot' ? 'chip-gold' : 'chip';
  return `
    <div class="dl-row sub" data-row="${esc(v.id)}">
      <div class="dl-id">
        ${v.id === latestId ? '<span class="latest-dot"></span>' : ''}
        <span>${esc(v.id)}</span>
        <span class="chip ${typeChip}">${TYPE_LABEL[v.type] || v.type}</span>
      </div>
      <div class="dl-date">${fmtDate(v.releaseTime)}</div>
      <div class="dl-action">${action}</div>
    </div>`;
}

/* 列表 ↔ 详情：先 110ms 退场，再 260ms 定向入场，避免整页瞬间替换 */
let dlAnimSeq = 0;
const DL_OUT_MS = 110;

function playDlIn(el, cls) {
  if (!el) return;
  el.classList.remove('dl-out-left', 'dl-out-right', 'dl-in-left', 'dl-in-right');
  void el.offsetWidth;
  el.classList.add(cls);
  el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}

function openDlDetail(key) {
  const list = $('#dlList');
  if (!list || !key) return;
  const token = ++dlAnimSeq;
  list.classList.remove('dl-in-left', 'dl-in-right');
  void list.offsetWidth;
  list.classList.add('dl-out-left');
  setTimeout(() => {
    if (token !== dlAnimSeq) return;
    list.classList.remove('dl-out-left');
    S.dlMajor = key;
    S.dlFor = null;
    renderDownloadList();
    playDlIn($('#dlDetail'), 'dl-in-right');
    const sc = $('.content');
    if (sc) sc.scrollTop = 0;
  }, DL_OUT_MS);
}

function backToDlList() {
  const detail = $('#dlDetail');
  if (!detail) return;
  const token = ++dlAnimSeq;
  detail.classList.remove('dl-in-right');
  void detail.offsetWidth;
  detail.classList.add('dl-out-right');
  setTimeout(() => {
    if (token !== dlAnimSeq) return;
    detail.classList.remove('dl-out-right');
    S.dlMajor = null;
    S.dlFor = null;
    renderDownloadList();
    playDlIn($('#dlList'), 'dl-in-left');
    const sc = $('.content');
    if (sc) sc.scrollTop = 0;
  }, DL_OUT_MS);
}

function setDownloadPanels(detail) {
  const list = $('#dlList');
  const bar = $('#dlToolbar');
  const panel = $('#dlDetail');
  if (list) list.hidden = detail;
  if (bar) bar.hidden = detail;
  if (panel) panel.hidden = !detail;
}

/* 大版本列表：只显示 26.4 / 26.3 / 1.21 …，点开进详情 */
function renderDownloadList() {
  if (S.dlMajor) return renderDownloadDetail();
  const wrap = $('#dlList');
  loaderCardToDock();
  setDownloadPanels(false);
  if (S.manifestLoading) {
    wrap.innerHTML = '<div class="dl-loading"><span class="spinner"></span>正在获取版本列表…</div>';
    return;
  }
  if (!S.manifest) {
    wrap.innerHTML = '<div class="dl-loading">版本列表尚未加载。</div>';
    return;
  }

  const list = filteredVersions();
  if (!list.length) {
    wrap.innerHTML = '<div class="dl-loading">没有匹配的版本。</div>';
    return;
  }

  const latestRelease = S.manifest.latest?.release;
  const latestSnapshot = S.manifest.latest?.snapshot;
  const latestId = latestRelease || latestSnapshot;
  const groups = groupVersions(list);
  S.dlGroups = groups;

  wrap.innerHTML = groups
    .map((g) => {
      const newest = g.items[0];
      const hasRelease = g.items.some((v) => v.type === 'release');
      const hasLatest = g.items.some((v) => v.id === latestId);
      const typeChip = hasRelease ? 'chip-green' : newest.type === 'snapshot' ? 'chip-gold' : 'chip';
      const typeLabel = hasRelease ? '正式版' : TYPE_LABEL[newest.type] || newest.type;
      return `
        <button class="dl-row dl-major" data-major="${esc(g.key)}" title="查看 ${esc(g.key)} 的详细版本与模组加载器">
          <div class="dl-id">
            <span class="dl-major-title">${esc(g.key)}</span>
            <span class="chip ${typeChip}">${esc(typeLabel)}</span>
            ${hasLatest ? '<span class="chip chip-blue">最新</span>' : ''}
          </div>
          <div class="dl-date">${fmtDate(newest.releaseTime)}</div>
          <div class="dl-action">
            <span class="dl-major-meta">${g.items.length} 个版本</span>
            <svg class="dl-chev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6" /></svg>
          </div>
        </button>`;
    })
    .join('');
}

/* 大版本详情：模组加载器 + 该大版本下全部详细版本 */
function renderDownloadDetail() {
  const panel = $('#dlDetail');
  if (!panel) return;
  loaderCardToDock();
  setDownloadPanels(true);

  if (!S.manifest) {
    S.dlMajor = null;
    return renderDownloadList();
  }
  const all = groupVersions(S.manifest.versions);
  const g = all.find((x) => x.key === S.dlMajor);
  if (!g) {
    S.dlMajor = null;
    return renderDownloadList();
  }

  const installedMap = new Map(S.installed.map((v) => [v.id, v]));
  const latestRelease = S.manifest.latest?.release;
  const latestId = latestRelease || S.manifest.latest?.snapshot;
  const newest = g.items[0];
  const hasRelease = g.items.some((v) => v.type === 'release');
  const typeChip = hasRelease ? 'chip-green' : newest.type === 'snapshot' ? 'chip-gold' : 'chip';
  const typeLabel = hasRelease ? '正式版' : TYPE_LABEL[newest.type] || newest.type;

  panel.innerHTML = `
    <div class="dl-detail-head">
      <button class="detail-back" data-dl-back>
        <svg viewBox="0 0 24 24"><path d="M15 5 8 12l7 7" /></svg>
        返回版本列表
      </button>
      <div class="dl-detail-title">
        <h2>${esc(g.key)}</h2>
        <span class="chip ${typeChip}">${esc(typeLabel)}</span>
        <span class="dl-detail-meta">${g.items.length} 个版本 · 最新 ${esc(newest.id)}</span>
      </div>
    </div>
    <div class="card dl-detail-card">
      <div class="dl-detail-loader"></div>
      <div class="dl-detail-rows">${g.items.map((v) => dlRowHtml(v, installedMap, latestId)).join('')}</div>
    </div>`;

  const slot = panel.querySelector('.dl-detail-loader');
  const card = $('#loaderCard');
  if (slot && card) slot.appendChild(card);

  if (S.dlFor !== g.key) {
    S.dlFor = g.key;
    const target = g.items.find((v) => v.id === latestRelease) || g.items.find((v) => v.type === 'release');
    const mcSel = $('#loaderMc');
    if (target && mcSel && Array.from(mcSel.options).some((o) => o.value === target.id)) {
      mcSel.value = target.id;
      renderLoaderCard();
    }
  }
}

function updateInstallRow(p) {
  const row = $(`[data-row="${CSS.escape(p.id)}"] .dl-action`);
  if (!row || p.stage === 'error') return;
  const percent = Math.max(0, Math.min(100, p.percent || 0));
  row.innerHTML = `
    <div class="dl-progress">
      <div class="progress"><i style="width:${percent}%"></i></div>
      <small>${esc(p.message || '安装中…')}${p.stage === 'download' ? ` · ${percent}%` : ''}</small>
    </div>`;
}

/* ---------------------------------------------------------------- 存档 */
function saveCardHtml(s) {
  const icon = s.icon
    ? `<img src="${s.icon}" alt="" />`
    : `<svg viewBox="0 0 24 24"><path d="M4 7.5 12 4l8 3.5v9L12 20l-8-3.5z"/><path d="M4 7.5 12 11l8-3.5"/><path d="M12 11v9"/></svg>`;
  const tags = [
    s.hardcore ? '<span class="chip chip-gold">硬核</span>' : '',
    s.wasModded ? '<span class="chip">模组世界</span>' : '',
    s.broken ? '<span class="chip chip-gold">无法读取</span>' : '',
  ]
    .filter(Boolean)
    .join('');
  const where = s.instanceId ? `实例 ${s.instanceId}` : '全局存档';
  return `
      <div class="save-card" data-path="${esc(s.path)}">
        <div class="save-icon ${s.icon ? '' : 'fallback'}">${icon}</div>
        <div class="save-body">
          <div class="save-name">${esc(s.name)}${tags}</div>
          <div class="save-meta">${esc(s.version || '未知版本')} · ${esc(s.gameType || '—')} · ${esc(where)}</div>
          <div class="save-foot">最后游玩 ${fmtRelative(s.lastPlayed)} · ${fmtBytes(s.size)}</div>
        </div>
        <div class="save-actions">
          <button class="btn-sm" data-act="reveal">定位</button>
          <button class="btn-sm btn-danger" data-act="trash">删除</button>
        </div>
      </div>`;
}

/** 版本号降序：数字段逐段比，非数字（快照）退回字符串比较，未知版本垫底 */
function compareVersionDesc(a, b) {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  const pa = String(a).split(/[^0-9]+/).filter(Boolean).map(Number);
  const pb = String(b).split(/[^0-9]+/).filter(Boolean).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] || 0) - (pa[i] || 0);
    if (d) return d;
  }
  return String(b).localeCompare(String(a));
}

function groupBy(list, keyFn) {
  const map = new Map();
  for (const item of list) {
    const k = keyFn(item);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(item);
  }
  return map;
}

/** 某个实例的存档：隔离实例读自己的 saves，非隔离实例读根目录的 */
function instanceSavesOf(v) {
  if (!v) return [];
  const all = S.saves || [];
  return all.filter((s) => (v.isolated ? s.instanceId === v.id : !s.instanceId));
}

/** 渲染实例详情里的存档区 */
function renderInstanceSaves(v) {
  const box = $('#instSaveList');
  const note = $('#instSaveNote');
  const cnt = $('#instSaveCount');
  if (!box) return;

  if (S.saves === null) {
    if (note) note.textContent = '正在扫描存档…';
    return;
  }

  const list = instanceSavesOf(v).sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0));
  if (cnt) cnt.textContent = `${list.length} 个`;
  if (note) {
    note.textContent = v.isolated ? '' : '未启用版本隔离，下面显示的是游戏根目录的 saves';
  }

  box.innerHTML = list.length
    ? `<div class="save-list">${list.map(saveCardHtml).join('')}</div>`
    : `<div class="mod-empty"><b>这个实例还没有存档</b><p>进游戏新建一个世界，或把存档文件夹放进该实例的 <code>saves</code>。</p></div>`;
}

/** 全局存档：不属于任何实例的那些，避免并入详情后无处可看 */
async function openGlobalSaves() {
  if (S.saves === null) await loadSaves({ quiet: true });
  const all = S.saves || [];
  const orphan = all.filter((s) => !s.instanceId);
  const body = orphan.length
    ? `<div class="save-list">${orphan
        .slice()
        .sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0))
        .map(saveCardHtml)
        .join('')}</div>`
    : `<div class="mod-empty"><b>没有游离在实例之外的存档</b><p>共 ${all.length} 个存档都属于某个实例，在各实例的详情页里查看。</p></div>`;
  openModal({
    title: '全局存档',
    sub: orphan.length ? `${orphan.length} 个不属于任何实例` : '存放于游戏根目录',
    html: body,
    buttons: [
      { text: '打开 saves 目录', onClick: () => api.openPath(`${S.settings.mcDir}\\saves`) },
      { text: '关闭', onClick: closeModal },
    ],
  });
}

function setSavesLoading(loading, text) {
  S.savesLoading = loading;
  const box = $('#saveProgress');
  if (box) box.hidden = !loading;
  const label = $('#saveProgressText');
  if (text && label) label.textContent = text;
  if (text) {
    const note = $('#instSaveNote');
    if (loading && note) note.textContent = text;
  }
}

/* ---------------------------------------------------------------- 日志 */
function appendLog(line) {
  const body = $('#logBody');
  const div = document.createElement('div');
  div.textContent = line;
  if (/^\[ERR\]|\bERROR\b|\bException\b|\bCaused by\b/.test(line)) div.className = 'l-err';
  else if (/\bWARN\b|\b警告\b/.test(line)) div.className = 'l-warn';
  else if (line.startsWith('>')) div.className = 'l-sys';
  body.appendChild(div);
  while (body.childElementCount > 800) body.removeChild(body.firstChild);
  body.scrollTop = body.scrollHeight;
}

function setLogOpen(open) {
  S.logOpen = open;
  $('#logPanel').hidden = !open;
  $('#logFab').hidden = open;
}

/* ---------------------------------------------------------------- 数据加载 */
async function refreshInstalledAndRender() {
  const r = await api.installed();
  if (r.ok) {
    S.installed = r.data;
    S.sizesDone = false;
    renderAll();
    renderDownloadList();
    renderLoaderCard();
    renderContentFilters();
  }
}

async function refreshSizes() {
  if (S.sizing || S.sizesDone) return;
  S.sizing = true;
  const r = await api.sizes();
  S.sizing = false;
  S.sizesDone = true;
  if (r.ok && r.data) {
    for (const [k, v] of Object.entries(r.data)) patchSize(k, v);
  }
}

async function loadManifest(force = false) {
  S.manifestLoading = true;
  renderDownloadList();
  const r = await api.manifest({ force });
  S.manifestLoading = false;
  if (r.ok) {
    S.manifest = r.data;
    if (r.data.latest) {
      S.latest = { release: r.data.latest.release, snapshot: r.data.latest.snapshot, source: r.data.source };
      updateUpdateBar();
      const timeEl = $('#checkTime');
      if (timeEl) {
        timeEl.textContent = `最近检查 ${fmtTime(r.data.checkedAt || Date.now())} · 最新正式版 ${r.data.latest.release}`;
      }
    }
    if (r.data.source && S.settings && r.data.source !== S.settings.downloadSource) {
      toast(r.data.source === 'mojang' ? '镜像不可达，已临时改用官方源' : '官方源不可达，已改用镜像加速', 'warn');
    }
  } else {
    S.manifest = null;
    toast(r.error, 'err');
  }
  renderDownloadList();
  renderLoaderCard();
}

async function loadSaves({ quiet = false } = {}) {
  if (S.savesLoading) return;
  setSavesLoading(true, '正在扫描存档…');
  const r = await api.saves();
  setSavesLoading(false);
  if (!r.ok) {
    toast('存档扫描失败：' + r.error, 'err');
    return;
  }
  S.saves = r.data.saves;
  if (S.detailInstance) renderInstanceSaves(S.detailInstance);
  renderJavaSummary();
  if (!quiet) toast(`扫描完成，共 ${r.data.saves.length} 个存档`, 'ok');
}

async function startInstall(id) {
  if (!S.manifest) await loadManifest(false);
  const entry = S.manifest && S.manifest.versions.find((v) => v.id === id);
  if (!entry) {
    toast('未找到版本元数据，请刷新列表', 'warn');
    return;
  }
  switchView('download');

  S.installing.set(id, { percent: 0, message: '准备中…' });
  renderDownloadList();
  const r = await api.install(id, entry.url);
  S.installing.delete(id);
  if (r.ok) {
    toast(`${id} 安装完成，共 ${fmtBytes(r.data.bytes)}`, 'ok');
    await refreshInstalledAndRender();
    const added = S.installed.find((v) => v.id === id);
    if (added) S.selected = keyOf(added);
    renderPlaySelect();
  } else {
    toast(`安装失败：${r.error}`, 'err');
  }
  renderDownloadList();
  updateUpdateBar();
}

/* ---------------------------------------------------------------- 事件 */
function bindEvents() {
  // 顶部标签导航：直接克隆侧栏的按钮，保证两边图标、计数、选中态完全一致
  const sideNav = $('#mainNav');
  const topTabs = $('#topNavTabs');
  if (sideNav && topTabs && !topTabs.children.length) {
    Array.from(sideNav.children).forEach((btn) => {
      const c = btn.cloneNode(true);
      c.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
      c.classList.remove('active');
      topTabs.appendChild(c);
    });
  }

  $$('.nav-item').forEach((b) => b.addEventListener('click', () => switchView(b.dataset.view)));

  // 布局：标题栏一键切换、侧栏折叠、底部设置入口
  $('#btnLayout').onclick = () => setLayout((S.settings.layout || 'side') === 'top' ? 'side' : 'top');
  $('#btnSideToggle').onclick = () => toggleSidebarCollapsed();
  $('#btnSideCollapse').onclick = () => toggleSidebarCollapsed();
  $('#btnOpenSettings').onclick = () => openSettings();
  $('#btnTopSettings').onclick = () => openSettings();
  $('#btnCornerSettings').onclick = () => openSettings();
  $('#btnSetBack').onclick = () => switchView(lastViewBeforeSettings || 'home');
  $$('.set-tab').forEach((b) => (b.onclick = () => setSettingsPane(b.dataset.set)));
  $$('#layoutSwitch .seg').forEach((b) => (b.onclick = () => setLayout(b.dataset.layout)));
  $('#sideCollapsedSwitch').onchange = async (e) => {
    if ((S.settings.layout || 'side') === 'top') return;
    S.settings.sidebarCollapsed = e.target.checked;
    applyLayout();
    await saveSettings({ sidebarCollapsed: S.settings.sidebarCollapsed });
  };

  // 海事复现企划页
  const promoOpen = () => switchView('promo');
  $('#btnHeroPromo').onclick = promoOpen;
  $('#btnHomePromo').onclick = promoOpen;
  $('#btnPromoPoster').onclick = showPromoPoster;
  $('#btnPromoPoster2').onclick = showPromoPoster;
  $('#btnPromoQr').onclick = showPromoQr;
  $('#btnPromoJoin').onclick = () => copyQQ();

  // 关于页：修复桌面快捷方式
  const fixSc = $('#btnFixShortcut');
  if (fixSc) {
    fixSc.onclick = async () => {
      const r = await api.fixShortcut();
      if (r && r.ok) toast(r.repaired ? '桌面快捷方式已重新创建' : '桌面快捷方式正常', 'ok');
      else toast('创建失败：' + ((r && r.error) || '未知原因'), 'err');
    };
  }

  $('#btnMin').onclick = () => api.win.minimize();
  $('#btnMax').onclick = () => api.win.maximize();
  $('#btnClose').onclick = () => api.win.close();

  // 主题：标题栏一键切换，设置页三态
  $('#btnTheme').onclick = () => {
    const cur = resolveTheme(S.settings.theme);
    const next = cur === 'dark' ? 'light' : 'dark';
    S.settings.theme = next;
    applyTheme(next);
    renderSettings();
    api.save({ theme: next });
  };
  $$('#themeSwitch .seg').forEach((b) => {
    b.onclick = () => {
      S.settings.theme = b.dataset.theme;
      applyTheme(b.dataset.theme);
      renderSettings();
      api.save({ theme: b.dataset.theme });
    };
  });

  // 主题色：跟随壁纸取色
  $$('#accentSwitch .seg').forEach((b) => {
    b.onclick = async () => {
      const next = b.dataset.accent === 'wallpaper' ? 'wallpaper' : 'brand';
      if (next === 'wallpaper' && !(S.settings.wallpaper && S.settings.wallpaper.enabled)) {
        toast('先在下方选一张背景图，才能跟随取色', 'warn');
      }
      S.settings.accent = next;
      renderSettings();
      applyAccent();
      const r = await api.save({ accent: next });
      if (r && r.ok) S.settings.accent = r.data.accent;
      applyAccent();
    };
  });

  // 背景图：拖动即时预览，松手才写盘，避免一路写配置文件
  const saveWall = (patch, persist = true) => {
    S.settings.wallpaper = { ...(S.settings.wallpaper || {}), ...patch };
    applyWallpaper(S.settings.wallpaper);
    renderWallpaper();
    if (!persist) return;
    api.save({ wallpaper: S.settings.wallpaper }).then((r) => {
      if (r && r.ok) {
        S.settings.wallpaper = r.data.wallpaper;
        applyWallpaper(S.settings.wallpaper);
      }
    });
  };

  $('#btnPickWall').onclick = async () => {
    const r = await api.wallpaperPick();
    if (!r.ok) return toast('选择图片失败：' + r.error, 'err');
    if (!r.data) return; // 用户取消
    saveWall({ image: r.data.name, enabled: true });
    toast('背景已应用', 'ok');
  };

  $('#btnClearWall').onclick = async () => {
    const r = await api.wallpaperClear();
    if (!r.ok) return toast('移除失败：' + r.error, 'err');
    S.settings = r.data.settings;
    applyWallpaper(S.settings.wallpaper);
    renderWallpaper();
    toast('背景已移除', 'ok');
  };

  $('#btnOpenWallDir').onclick = () => api.wallpaperOpen();

  $('#wpEnabled').onchange = (e) => saveWall({ enabled: e.target.checked });

  $('#btnResetWall').onclick = () => {
    saveWall({ opacity: 0.6, blur: 0, dim: 0.35, ui: 0.78, mask: 'soft', fit: 'cover' });
    toast('已恢复默认参数', 'ok');
  };

  $$('#wpFit .seg').forEach((b) => {
    b.onclick = () => saveWall({ fit: b.dataset.fit });
  });
  $$('#wpMask .seg').forEach((b) => {
    b.onclick = () => saveWall({ mask: b.dataset.mask });
  });

  [
    ['#wpOpacity', (v) => ({ opacity: v / 100 })],
    ['#wpBlur', (v) => ({ blur: v })],
    ['#wpDim', (v) => ({ dim: v / 100 })],
    ['#wpUi', (v) => ({ ui: v / 100 })],
  ].forEach(([sel, map]) => {
    const el = $(sel);
    if (!el) return;
    el.oninput = () => saveWall(map(Number(el.value)), false);
    el.onchange = () => saveWall(map(Number(el.value)), true);
  });

  // 弹窗
  $('#modalClose').onclick = closeModal;
  $('#modalMask').addEventListener('click', (e) => {
    if (e.target === $('#modalMask')) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#modalMask').hidden) closeModal();
  });

  // 应用更新
  $('#btnCheckUpdate').onclick = () => checkUpdate(false);
  $('#btnShowChangelog').onclick = () => showChangelog(S.appInfo ? S.appInfo.version : null);
  $('#updatePill').onclick = () => {
    if (S.updateInfo && S.updateInfo.hasUpdate) showUpdateModal(S.updateInfo);
  };

  $$('[data-open]').forEach((b) => (b.onclick = () => api.openUrl(b.dataset.open)));

  $('#versionSelect').onchange = (e) => {
    S.selected = e.target.value;
    renderPlaySelect();
    renderJavaSummary(); // 不同实例的 Java 需求不同，摘要要跟着变
    if ($('#contentMc')) renderContentFilters();
  };

  const saveName = debounce((name) => {
    api.save({ playerName: name }).then((r) => {
      if (r.ok) {
        S.settings = r.data;
        $('#sidePlayer').textContent = name;
        setAvatarLetter($('#avatar'), name.slice(0, 1).toUpperCase());
        // 改了名字等于换了一个离线身份，头像和皮肤卡都要重新取
        paintSkin().then(renderSkinCard);
      }
    });
  }, 400);
  // 玩家名输入：中文输入法拼写过程中不能改写 value，否则会打断候选词、吞掉已敲的字母
  let nameComposing = false;
  const nameInput = $('#playerName');
  const syncName = (name) => {
    $('#sidePlayer').textContent = name || 'Steve';
    setAvatarLetter($('#avatar'), (name || 'S').slice(0, 1).toUpperCase());
    saveName(name || 'Steve');
  };
  const sanitizeName = () => {
    const raw = nameInput.value;
    const name = raw.replace(/[^\w\u4e00-\u9fa5]/g, '').slice(0, 16);
    if (name !== raw) nameInput.value = name;
    syncName(name);
  };
  nameInput.addEventListener('compositionstart', () => {
    nameComposing = true;
  });
  nameInput.addEventListener('compositionend', () => {
    nameComposing = false;
    sanitizeName();
  });
  nameInput.addEventListener('input', (e) => {
    if (nameComposing || e.isComposing) return;
    sanitizeName();
  });

  const saveMem = debounce((val) => {
    api.save({ memory: val }).then((r) => {
      if (r.ok) S.settings = r.data;
    });
  }, 400);
  const onMem = (e) => {
    const val = Number(e.target.value);
    S.settings.memory = val;
    const gb = `${(val / 1024).toFixed(1).replace('.0', '')} GB`;
    $('#memLabel').textContent = gb;
    $('#memLabel2').textContent = gb;
    $('#kvMemory').textContent = gb;
    $('#memory').value = String(val);
    $('#memory2').value = String(val);
    saveMem(val);
  };
  $('#memory').addEventListener('input', onMem);
  $('#memory2').addEventListener('input', onMem);

  // 启动 / 停止
  $('#playBtn').onclick = async () => {
    if (S.running) {
      const r = await api.kill();
      if (!r.ok) toast(r.error, 'err');
      return;
    }
    const cur = currentVersion();
    if (!cur) {
      toast('请先安装一个游戏版本', 'warn');
      switchView('download');
      return;
    }
    const btn = $('#playBtn');
    btn.disabled = true;
    $('.mc-btn-face', btn).textContent = '启 动 中…';
    let r = await api.launch(cur.id, cur.dir);

    // 首次在这台机器上玩、又没装 Java：补一份再启动，不要让用户自己去装
    if (!r.ok && r.needJava) {
      $('.mc-btn-face', btn).textContent = '准 备 Java…';
      const ok = await ensureJavaRuntime(r.major);
      if (!ok) {
        $('.mc-btn-face', btn).textContent = '开 始 游 戏';
        toast('已取消下载 Java，可到「设置 → Java 运行时」手动指定', 'warn');
        return;
      }
      r = await api.launch(cur.id, cur.dir);
    }

    btn.disabled = false;
    if (!r.ok) {
      $('.mc-btn-face', btn).textContent = '开 始 游 戏';
      toast(r.error, 'err');
      appendLog(`> 启动失败：${r.error}`);
      // 失败例外：日志里有失败原因，这时候收起来等于把线索藏了
      setLogOpen(true);
      return;
    }
    S.running = r.data.pid;
    // 运行期间默认收起，只有在设置里明确勾选了「启动后显示日志」才自动展开
    if (S.settings.showLog === true) setLogOpen(true);
    appendLog(`> 使用 Java ${r.data.java.major}（${r.data.java.version}）启动 ${cur.id}`);
    renderPlaySelect();
    toast('游戏启动中，请稍候…', 'ok');
  };

  $('#btnOpenGameDir').onclick = () => api.openPath('game');
  const goDl = $('#btnGoDownload');
  if (goDl) goDl.onclick = () => switchView('download');
  $('#btnEmptyGoDownload').onclick = () => switchView('download');
  $('#btnOpenVersionsDir').onclick = () => api.openPath(`${S.settings.mcDir}\\versions`);
  $('#btnUpdateNow').onclick = () => startInstall(S.latest.release);
  $('#btnUpdateDismiss').onclick = () => {
    S.updateDismissed = S.latest.release;
    updateUpdateBar();
  };

  $('#btnDetectJava').onclick = async () => {
    toast('正在检测 Java…');
    const r = await api.detectJava();
    if (r.ok) {
      S.javaList = r.data;
      renderSettings();
      renderJavaSummary();
      toast(`检测到 ${r.data.length} 个 Java 运行时`, r.data.length ? 'ok' : 'warn');
    } else toast(r.error, 'err');
  };

  $('#btnRefreshInstalled').onclick = refreshInstalledAndRender;
  $('#btnImportPack').onclick = () => importPackFlow();

  // 正版账号
  const saveMsClient = $('#btnSaveMsClient');
  if (saveMsClient) {
    saveMsClient.onclick = async () => {
      const v = ($('#msClientIdInput')?.value || '').trim();
      await api.authSetClientId(v);
      await loadAccount();
      toast(v ? '已保存客户端 ID' : '已清空客户端 ID', 'ok');
    };
  }
  $('#btnMsLogin').onclick = startMsLogin;
  $('#btnMsRelogin').onclick = startMsLogin;

  // 启动身份：正版 / 离线（首页与设置页共用同一份状态）
  $$('#homeModeSeg .seg, #accountModeSeg .seg').forEach((b) => {
    b.onclick = () => setLoginMode(b.dataset.mode === 'msa' ? 'msa' : 'offline');
  });

  // 皮肤卡：导入 / 移除（只对离线账户可用）
  if ($('#btnSkinImport')) $('#btnSkinImport').onclick = importSkin;
  if ($('#btnSkinClear')) $('#btnSkinClear').onclick = clearSkin;
  $('#btnMsLogout').onclick = async () => {
    await api.authLogout();
    await loadAccount();
    toast('已退出正版账号', 'ok');
  };

  api.onAuthStage((p) => {
    const body = $('#modalBody');
    if (body && p && p.message) body.innerHTML += `<p class="device-hint">${esc(p.message)}</p>`;
  });
  api.onAuthDone(async () => {
    closeModal();
    faceCache.clear(); // 刚登录可能换了账号或换了皮肤，别用旧脸
    await loadAccount();
    toast(`已登录：${(S.account && S.account.name) || '微软账号'}`, 'ok');
  });
  api.onAuthFailed((p) => {
    closeModal();
    toast((p && p.error) || '登录失败', 'err');
  });

  // 资源下载（模组 / 光影 / 材质包 / 整合包）
  $$('#contentKind .seg').forEach((b) => {
    b.onclick = () => {
      if (S.contentKind === b.dataset.kind) return;
      S.contentKind = b.dataset.kind;
      $$('#contentKind .seg').forEach((x) => x.classList.toggle('active', x === b));
      closeContentDetail();
      applyContentPanels();
      if (S.contentKind === 'modpack') {
        // 整合包有自己的来源与筛选，复用原来的搜索流程
        renderPackResults();
        if (!S.packHits.length && S.packSource === 'modrinth') searchPacks();
        return;
      }
      S.contentHits = [];
      renderContentFilters();
      renderContentResults();
      searchContent();
    };
  });
  $('#btnContentSearch').onclick = searchContent;
  $('#contentSearch').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) searchContent();
  });
  $('#contentTarget').onchange = () => {
    S.selected = $('#contentTarget').value;
    renderPlaySelect();
    renderJavaSummary();
    // 新实例的版本/加载器可能不同，先清空再让 renderContentFilters 按它预填
    $('#contentMc').value = '';
    $('#contentLoader').value = '';
    renderContentFilters();
    if (S.contentHits.length) searchContent();
  };
  $('#contentMc').onchange = () => searchContent();
  $('#contentLoader').onchange = () => searchContent();
  $('#contentSort').onchange = () => searchContent();
  $('#contentGrid').addEventListener('click', (e) => {
    const card = e.target.closest('.pack-card');
    if (!card) return;
    const hit = S.contentHits.find((h) => h.id === card.dataset.id);
    if (hit) openContentDetail(hit);
  });

  // 整合包商店
  $$('#packSource .seg').forEach((b) => {
    b.onclick = () => {
      if (S.packSource === b.dataset.source) return;
      S.packSource = b.dataset.source;
      $$('#packSource .seg').forEach((x) => x.classList.toggle('active', x === b));
      S.packHits = [];
      renderPackResults();
      searchPacks();
    };
  });
  $('#btnPackSearch').onclick = searchPacks;
  $('#packSearch').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) searchPacks();
  });
  $('#packGrid').addEventListener('click', (e) => {
    const card = e.target.closest('.pack-card');
    if (!card) return;
    const hit = S.packHits.find((h) => h.id === card.dataset.id);
    if (hit) openPackVersions(hit);
  });

  // 模组加载器
  $$('#loaderSwitch .seg').forEach((b) => {
    b.onclick = () => {
      if (S.loaderPick.loader === b.dataset.loader) return;
      S.loaderPick.loader = b.dataset.loader;
      $$('#loaderSwitch .seg').forEach((x) => x.classList.toggle('active', x === b));
      loadLoaderVersions();
    };
  });
  $('#loaderMc').onchange = loadLoaderVersions;
  $('#btnInstallLoader').onclick = installLoader;

  // 版本卡动作
  $('#versionGrid').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const key = btn.closest('.v-card').dataset.key;
    const v = S.installed.find((x) => keyOf(x) === key);
    if (!v) return;
    if (btn.dataset.act === 'launch') {
      S.selected = key;
      renderPlaySelect();
      switchView('home');
      $('#playBtn').click();
    } else if (btn.dataset.act === 'folder') {
      api.openPath(`${v.dir}\\versions\\${v.id}`);
    } else if (btn.dataset.act === 'copy') {
      const r = await api.command(v.id, v.dir);
      if (r.ok) {
        const ok = await copyText(r.data);
        toast(ok ? '启动命令已复制到剪贴板' : '复制失败', ok ? 'ok' : 'err');
      } else toast(r.error, 'err');
    } else if (btn.dataset.act === 'export') {
      exportPackFlow(v);
    } else if (btn.dataset.act === 'mods') {
      // 直接把「资源」页切到这个实例：版本、加载器、安装位置一并带过去，
      // 省得用户自己在下拉里翻（很多人不知道那里能搜 Mod）
      jumpToContentFor(v);
      appendLog(`> 已切到「资源」页，搜索关键词即可给 ${v.id} 装 Mod`);
    } else if (btn.dataset.act === 'listmods') {
      openModsModal(v);
    } else if (btn.dataset.act === 'detail') {
      openVersionDetail(v);
    } else if (btn.dataset.act === 'remove') {
      if (!confirm(`确定删除版本 ${v.id}？会移除该实例目录，不可撤销。`)) return;
      const r = await api.remove(v.id, v.dir);
      if (r.ok) {
        toast('版本已删除', 'ok');
        refreshInstalledAndRender();
      } else toast(r.error, 'err');
    }
  });

  // 下载筛选
  $('#typeFilter').addEventListener('click', (e) => {
    const btn = e.target.closest('.chip-btn');
    if (!btn) return;
    $$('#typeFilter .chip-btn').forEach((b) => b.classList.toggle('active', b === btn));
    S.filter = btn.dataset.type;
    renderDownloadList();
  });

  const onSearch = debounce(() => renderDownloadList(), 160);
  $('#searchInput').addEventListener('input', (e) => {
    S.search = e.target.value;
    onSearch();
  });

  $('#btnRefreshManifest').onclick = () => loadManifest(true);

  $('#dlList').addEventListener('click', (e) => {
    const major = e.target.closest('[data-major]');
    if (major) {
      // 加一个很短的防抖，避免连点两个大版本时两次退场叠在一起
      if (!major.closest('#dlList').classList.contains('dl-out-left')) openDlDetail(major.dataset.major);
      return;
    }
    const btn = e.target.closest('button[data-install]');
    if (!btn) return;
    startInstall(btn.dataset.install);
  });
  $('#dlDetail').addEventListener('click', (e) => {
    if (e.target.closest('[data-dl-back]')) {
      if (!e.target.closest('#dlDetail').classList.contains('dl-out-right')) backToDlList();
      return;
    }
    const btn = e.target.closest('button[data-install]');
    if (btn) startInstall(btn.dataset.install);
  });

  // 下载源
  $$('#sourceSwitch .seg, #sourceSwitch2 .seg').forEach((b) => {
    b.onclick = async () => {
      const source = b.dataset.source;
      if (source === S.settings.downloadSource) return;
      const r = await api.save({ downloadSource: source });
      if (r.ok) {
        S.settings = r.data;
        renderSettings();
        toast(source === 'bmcl' ? '已切换到镜像加速源' : '已切换到官方源');
        loadManifest(true);
      }
    };
  });

  // 设置：Java
  $('#javaList').addEventListener('click', async (e) => {
    const item = e.target.closest('.java-item');
    if (!item) return;
    const path = item.dataset.java;
    const r = await api.save({ javaPath: path });
    if (r.ok) {
      S.settings = r.data;
      renderSettings();
      renderJavaSummary();
      toast(path ? '已指定 Java 运行时' : '已切换为自动选择 Java', 'ok');
    }
  });

  // 主动装一份运行时：只保留三个长期支持版本，避免用户去猜该装哪个
  $('#btnGetJava').onclick = () => {
    const have = new Set((S.javaList || []).map((j) => j.major));
    const pick = (m, note) =>
      ({
        text: `Java ${m}${have.has(m) ? '（已装）' : ''}${note ? ` · ${note}` : ''}`,
        primary: !have.has(m),
        onClick: async () => {
          closeModal();
          const ok = await ensureJavaRuntime(m);
          if (ok) toast(`Java ${m} 已就绪`, 'ok');
        },
      });
    openModal({
      title: '获取 Java 运行时',
      sub: '从清华镜像或 Adoptium 下载 Temurin JRE',
      html:
        `<p class="hint" style="margin:0 0 6px">不同游戏版本要求的 Java 不同，选一个需要的下载即可：` +
        `<br>· <b>Java 8</b> — 1.16.5 及更早` +
        `<br>· <b>Java 17</b> — 1.17 ~ 1.20.4` +
        `<br>· <b>Java 21</b> — 1.20.5 及以后</p>`,
      buttons: [pick(8), pick(17), pick(21), { text: '取消', onClick: closeModal }],
    });
  };

  $('#btnRescanJava').onclick = async () => {
    const r = await api.detectJava();
    if (r.ok) {
      S.javaList = r.data;
      renderSettings();
      renderJavaSummary();
      toast(`扫描完成，共 ${r.data.length} 个 Java`, 'ok');
    }
  };

  $('#btnPickJava').onclick = async () => {
    const r = await api.pickJava();
    if (r.ok && r.data) {
      const saved = await api.save({ javaPath: r.data });
      if (saved.ok) {
        S.settings = saved.data;
        await api.detectJava().then((x) => x.ok && (S.javaList = x.data));
        renderSettings();
        renderJavaSummary();
        toast('已指定 Java 路径', 'ok');
      }
    }
  };

  $('#jvmArgs').addEventListener('input', debounce((e) => api.save({ jvmArgs: e.target.value }), 500));
  $('#fullscreenSwitch').onchange = (e) => api.save({ fullscreen: e.target.checked });
  $('#showLogSwitch').onchange = (e) => api.save({ showLog: e.target.checked });
  $('#autoCheckSwitch').onchange = (e) => {
    api.save({ autoCheck: e.target.checked });
    toast(e.target.checked ? '已开启后台版本检查' : '已关闭后台版本检查');
  };
  $('#gpuFallbackSwitch').onchange = (e) => {
    api.save({ gpuFallback: e.target.checked });
    toast('设置已保存，重启启动器后生效');
  };

  $('#gpuPerfSwitch').onchange = async (e) => {
    const on = e.target.checked;
    const ok = await applyGpuPreference(on ? 'high' : 'auto');
    if (!ok) {
      e.target.checked = !on;
      return;
    }
    api.save({ gpuHighPerf: on });
  };

  // 存档已并入版本详情，原来的分组切换不再需要

  $('#btnPickMcDir').onclick = async () => {
    const r = await api.pickDir();
    if (r.ok && r.data) {
      const saved = await api.setPrimaryDir(r.data);
      if (saved.ok) {
        S.settings = saved.data.settings;
        S.dirs = saved.data.dirs;
        S.installed = saved.data.installed;
        renderAll();
        renderDownloadList();
        toast('主目录已更新', 'ok');
      }
    }
  };
  $('#btnRevealMcDir').onclick = () => api.openPath('game');

  $('#threads').addEventListener(
    'input',
    debounce((e) => {
      const n = Number(e.target.value);
      $('#threadLabel').textContent = String(n);
      api.save({ downloadThreads: n });
    }, 300)
  );

  // 目录管理
  $('#btnAddDir').onclick = async () => {
    const r = await api.addDir();
    if (r.ok && r.data) {
      S.dirs = r.data.dirs;
      S.installed = r.data.installed;
      S.settings = r.data.settings;
      renderAll();
      renderDownloadList();
      toast('目录已添加', 'ok');
    }
  };

  $('#dirList').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const item = btn.closest('.dir-item');
    const path = item.dataset.path;
    const act = btn.dataset.act;
    if (act === 'open') {
      api.openPath(path);
    } else if (act === 'primary') {
      const r = await api.setPrimaryDir(path);
      if (r.ok) {
        S.settings = r.data.settings;
        S.dirs = r.data.dirs;
        S.installed = r.data.installed;
        renderAll();
        renderDownloadList();
        toast('已设为主目录', 'ok');
      } else toast(r.error, 'err');
    } else if (act === 'remove') {
      const r = await api.removeDir(path);
      if (r.ok) {
        S.dirs = r.data.dirs;
        S.installed = r.data.installed;
        S.settings = r.data.settings;
        renderAll();
        renderDownloadList();
        toast('目录已移除', 'ok');
      }
    }
  });

  // 存档：现在挂在「版本管理 → 详情」里，统一在详情容器上做事件委托
  const verDetail = $('#versionDetail');
  if (verDetail) {
    verDetail.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const card = btn.closest('.save-card');
      if (!card) return;
      const path = card.dataset.path;
      if (btn.dataset.act === 'reveal') {
        api.revealSave(path);
      } else if (btn.dataset.act === 'trash') {
        if (!confirm(`确定删除存档？\n${path}\n\n将移动到回收站，可从回收站还原。`)) return;
        const r = await api.trashSave(path);
        if (r.ok) {
          toast('存档已移至回收站', 'ok');
          S.saves = (S.saves || []).filter((s) => s.path !== path);
          if (S.detailInstance) renderInstanceSaves(S.detailInstance);
        } else toast(r.error, 'err');
      }
    });
  }
  if ($('#btnGlobalSaves')) $('#btnGlobalSaves').onclick = openGlobalSaves;

  // 日志
  $('#btnToggleLog').onclick = () => setLogOpen(false);
  $('#btnClearLog').onclick = () => ($('#logBody').innerHTML = '');
  $('#logFab').onclick = () => setLogOpen(true);
  $('#btnOpenLogFile').onclick = async () => {
    const r = await api.openLogFile();
    if (!r.ok) toast(r.error, 'warn');
    else toast('已在文件夹中定位日志文件', 'ok');
  };
  $('#btnRepairDeps').onclick = async (e) => {
    const cur = currentVersion();
    if (!cur) {
      toast('请先选择一个版本', 'warn');
      return;
    }
    const btn = e.currentTarget;
    btn.disabled = true;
    setLogOpen(true);
    appendLog(`> 正在检查 ${cur.id} 的依赖…`);
    const r = await api.repairDeps(cur.id, cur.dir);
    btn.disabled = false;
    if (!r.ok) {
      appendLog(`> 修复失败：${r.error}`);
      toast(r.error, 'err');
      return;
    }
    if (!r.data.total) {
      appendLog('> 依赖完整，没有需要补全的文件');
      if (r.data.diagnose && r.data.diagnose.found === false) {
        appendLog(`> 但启动主类 ${r.data.diagnose.mainClass} 仍未找到，这个版本的文件可能不是一套，建议重新安装`);
        toast('依赖完整，但版本文件对不上，建议重新安装', 'warn');
      } else {
        toast('依赖完整，无需修复', 'ok');
      }
      return;
    }
    if (r.data.remaining.length) {
      toast(`仍有 ${r.data.remaining.length} 个文件补全失败`, 'err');
    } else {
      toast(`已补全 ${r.data.fixed} 个依赖文件，可以重新启动`, 'ok');
    }
  };

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && S.logOpen) setLogOpen(false);
  });
}

/* ---------------------------------------------------------------- 启动 */
async function boot() {
  bindEvents();

  const st = await api.state();
  if (!st.ok) {
    toast('初始化失败：' + st.error, 'err');
    return;
  }
  S.settings = st.data.settings;
  S.javaList = st.data.javaList || [];
  S.dirs = st.data.dirs || [];
  S.installed = st.data.installed || [];
  S.latest = st.data.latest || null;
  S.memoryTotal = st.data.memoryTotal || 16384;

  // 主题与布局尽早应用，避免首帧闪一下
  applyTheme(S.settings.theme || 'auto');
  applyLayout();
  applyWallpaper(S.settings.wallpaper);
  loadAccount();
  renderLoaderCard();

  const info = await api.appInfo();
  if (info.ok) {
    S.appInfo = info.data;
    $('#aboutVersion').textContent = `v${info.data.version}`;
    $('#aboutVersionText').textContent = info.data.version;
    const hint = $('.side-hint');
    if (hint) hint.textContent = `SMMCL v${info.data.version} · Electron ${String(info.data.electron).split('.')[0]}`;
  }

  renderAll();
  applyContentPanels();

  // 存档不再有独立页面：首屏之后在后台扫一次，首页统计与版本详情都能直接用
  setTimeout(() => {
    if (S.saves === null) loadSaves({ quiet: true });
  }, 1600);

  // Java 探测耗时较长，放在首屏之后异步补齐
  api.detectJava().then((r) => {
    if (r.ok) {
      S.javaList = r.data;
      renderSettings();
      renderJavaSummary();
    }
  });

  api.onLoader((p) => {
    if (!p) return;
    if (p.stage === 'error') {
      setLoaderStatus(p.message || '安装失败', 'err');
      return;
    }
    if (p.stage === 'libs') {
      setLoaderStatus(`下载依赖库 ${p.done}/${p.total}…`, 'busy');
      return;
    }
    if (p.stage === 'done') {
      setLoaderStatus(p.message || '安装完成', '');
      return;
    }
    if (p.message) setLoaderStatus(p.message, 'busy');
  });

  api.onInstall((p) => {
    if (!p || !p.id) return;
    if (p.stage === 'error') {
      S.installing.delete(p.id);
      renderDownloadList();
      return;
    }
    const cur = S.installing.get(p.id) || {};
    S.installing.set(p.id, { percent: p.percent ?? cur.percent ?? 0, message: p.message || cur.message });
    updateInstallRow(p);
  });

  api.onLog(({ line }) => appendLog(line));
  api.onError(({ message }) => {
    appendLog(`> 进程错误：${message}`);
    toast('游戏进程启动失败：' + message, 'err');
  });
  api.onExit(({ code }) => {
    S.running = null;
    appendLog(`> 游戏进程已结束（退出码 ${code}）`);
    renderPlaySelect();
    if (code === 0) toast('游戏已正常退出', 'ok');
    else if (code !== null) toast(`游戏异常退出，代码 ${code}`, 'warn');
  });

  api.onLatest((info) => {
    S.latest = info;
    updateUpdateBar();
    const has = S.installed.some((v) => v.id === info.release);
    if (!has) toast(`发现新版本 ${info.release}`, 'ok');
    if (S.manifest) loadManifest(false);
  });

  api.onSavesProgress(({ done, total }) => {
    if (S.savesLoading) {
      const el = $('#saveProgressText');
      if (el) el.textContent = `正在读取 ${done}/${total} 个存档…`;
    }
  });

  // 下载进度统一在右下角展示：资源安装与整合包安装共用一张卡
  api.onContentProgress((p) => {
    if (S.contentInstalling) dockProgress.update(p);
  });
  api.onPack((p) => {
    if (p && p.stage !== 'error') dockProgress.update(p);
  });

  api.onVersionSize(({ key, size }) => patchSize(key, size));

  // 应用更新事件
  api.onUpdateAvailable((info) => {
    S.updateInfo = info;
    if (S.updatePrompted === info.latest) return;
    S.updatePrompted = info.latest;
    showUpdateModal(info);
  });
  api.onUpdateProgress((p) => setUpdateProgress(p));
  api.onUpdateFailed(() => {
    /* 静默失败，避免打扰 */
  });

  // 升级后首次启动弹出更新日志（若有可用更新，让位给更新提示）
  const curVersion = S.appInfo && S.appInfo.version;
  if (curVersion && S.settings.lastSeenVersion !== curVersion) {
    setTimeout(() => {
      const hasNew = S.updateState && S.updateState.ok && S.updateState.hasUpdate;
      if (!hasNew) showChangelog(curVersion);
      api.save({ lastSeenVersion: curVersion });
    }, 3000);
  }

  // 启动后自动检查自身更新，之后定时复查。
  // 连续失败时按 2 的幂退避（最长 4 小时），避免断网或代理故障期间反复打接口
  if (S.settings.autoUpdateCheck !== false) {
    let failStreak = 0;
    const tick = async () => {
      const r = await checkUpdate(true);
      failStreak = r && r.ok ? 0 : failStreak + 1;
      const base = 30 * 60 * 1000;
      const wait = failStreak ? Math.min(base * 2 ** Math.min(failStreak, 3), 4 * 60 * 60 * 1000) : base;
      setTimeout(tick, wait);
    };
    setTimeout(tick, 2500);
  }

  if (!S.installed.length) {
    setTimeout(() => toast('未检测到已安装版本，可在「设置 → 游戏目录」中添加', 'warn'), 900);
  }

  // 错峰加载：先出版本列表，再扫存档，避免启动时同时遍历十几 GB
  setTimeout(() => loadManifest(false), 250);
  setTimeout(() => loadSaves({ quiet: true }), 2000);
}

boot();

