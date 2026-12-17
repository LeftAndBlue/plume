/**
 * 本地未引用图片扫描与清理（纯逻辑 + 交互弹窗）：
 * - 扫描工作区/当前文档目录下 assets / *.assets / images / img 与自定义图片目录中未被任何 .md 引用的本地图片
 * - 列表带缩略图、相对路径与文件大小，勾选后一键移入系统回收站（绝不硬删）
 */
import { localFileUrl } from '../platform/studio.js';

const IMG_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif)$/i;

/** 从 Markdown 正文中提取所有图片引用目标（兼容 `![](path)`、`![](<path>)` 与 `<img src="...">`）。 */
export function extractMarkdownImageRefs(markdown) {
  const src = String(markdown || '');
  const refs = [];
  const mdRe = /!\[[^\]\n]*\]\((<[^>\n]+>|[^)\n]+)\)/g;
  let m;
  while ((m = mdRe.exec(src))) {
    let inner = m[1].trim();
    if (inner.startsWith('<') && inner.endsWith('>')) {
      inner = inner.slice(1, -1).trim();
    } else {
      inner = inner.replace(/\s+"[^"]*"\s*$/, '').replace(/\s+'[^']*'\s*$/, '').trim();
    }
    if (inner) refs.push(inner);
  }
  const htmlRe = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
  while ((m = htmlRe.exec(src))) {
    const dest = (m[1] || m[2] || m[3] || '').trim();
    if (dest) refs.push(dest);
  }
  return refs;
}

function normPath(p) {
  const s = String(p || '').replace(/\\/g, '/');
  const drive = /^([a-zA-Z]:)(?:\/(.*))?$/.exec(s);
  const prefix = drive ? drive[1].toLowerCase() : s.startsWith('/') ? '/' : '';
  const body = drive ? drive[2] || '' : s.replace(/^\/+/, '');
  const segs = [];
  for (const seg of body.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (segs.length) segs.pop();
    } else {
      segs.push(seg.toLowerCase());
    }
  }
  return prefix === '/' ? '/' + segs.join('/') : prefix ? `${prefix}/${segs.join('/')}` : segs.join('/');
}

function resolveRefAgainstDir(ref, docDir) {
  let clean = String(ref || '').split(/[?#]/)[0].trim();
  if (!clean) return null;
  if (/^(?:https?:|data:|mailto:|javascript:)/i.test(clean)) return null;
  try {
    clean = decodeURIComponent(clean);
  } catch {
    /* keep raw */
  }
  if (/^[a-zA-Z]:[\\/]/.test(clean) || clean.startsWith('/')) return normPath(clean);
  const base = String(docDir || '').replace(/\\/g, '/').replace(/\/+$/, '');
  return normPath(base ? `${base}/${clean}` : clean);
}

/**
 * 纯函数版本：给定候选图片列表与 Markdown 文档集合，筛出未被引用的图片项（便于单测验证）。
 * @param {Array<{abs: string, rel?: string, name?: string, size?: number}>} imageFiles
 * @param {Array<{path: string, content: string}>} mdDocs
 */
export function findUnusedImageEntries(imageFiles, mdDocs) {
  const referenced = new Set();
  for (const doc of mdDocs || []) {
    const docDir = String(doc?.path || '').replace(/[\\/][^\\/]*$/, '');
    for (const ref of extractMarkdownImageRefs(doc?.content || '')) {
      const resolved = resolveRefAgainstDir(ref, docDir);
      if (resolved) referenced.add(resolved);
    }
  }
  return (imageFiles || []).filter((img) => {
    if (!img?.abs || !IMG_EXT_RE.test(img.abs)) return false;
    return !referenced.has(normPath(img.abs));
  });
}

export function formatByteSize(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/** 打开「扫描并清理未引用图片」弹窗。 */
export async function openUnusedImagesModal({ state, view, openSheet, flash, currentImageFolder, getRootDir }) {
  const workspaceRoot = typeof getRootDir === 'function' ? getRootDir() : '';
  const rootDir = workspaceRoot || state.dir || (state.path ? state.path.replace(/[\\/][^\\/]*$/, '') : '');
  if (!rootDir) {
    flash('请先打开本地文档或文件夹，再扫描未引用图片');
    return;
  }
  if (!window.studio?.scanUnusedImages) {
    flash('桌面版才支持扫描与清理本地未引用图片');
    return;
  }

  let result;
  try {
    result = await window.studio.scanUnusedImages(
      rootDir,
      state.path || null,
      view.state.doc.toString(),
      currentImageFolder?.() || 'assets',
    );
  } catch (err) {
    flash('扫描未引用图片失败：' + (err?.message || err));
    return;
  }

  const unused = Array.isArray(result?.unused) ? result.unused.slice() : [];
  if (!unused.length) {
    flash(`已扫描 ${result?.scanned_docs || 0} 篇文档与 ${result?.scanned_images || 0} 张图片，未发现冗余图片`);
    return;
  }

  openSheet('清理未引用本地图片', (body, close) => {
    const wrap = document.createElement('div');
    wrap.className = 'unused-img-modal';

    const selected = new Set(unused.map((item) => item.abs));

    const header = document.createElement('div');
    header.className = 'unused-img-head';
    const summary = document.createElement('span');
    summary.className = 'unused-img-summary';
    const toggleAll = document.createElement('label');
    toggleAll.className = 'unused-img-all';
    const allCb = document.createElement('input');
    allCb.type = 'checkbox';
    allCb.checked = true;
    const allText = document.createElement('span');
    allText.textContent = '全选';
    toggleAll.append(allCb, allText);
    header.append(summary, toggleAll);

    const list = document.createElement('div');
    list.className = 'unused-img-list';

    const footer = document.createElement('div');
    footer.className = 'unused-img-foot';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'menu-btn is-subtle';
    cancelBtn.textContent = '取消';
    cancelBtn.addEventListener('click', close);

    const trashBtn = document.createElement('button');
    trashBtn.type = 'button';
    trashBtn.className = 'menu-btn is-danger';
    footer.append(cancelBtn, trashBtn);

    const updateSummary = () => {
      const totalBytes = unused.reduce((acc, it) => acc + (selected.has(it.abs) ? Number(it.size || 0) : 0), 0);
      summary.textContent = `共发现 ${unused.length} 张未引用图片 · 已选 ${selected.size} 张（${formatByteSize(totalBytes)}）`;
      allCb.checked = unused.length > 0 && selected.size === unused.length;
      allCb.indeterminate = selected.size > 0 && selected.size < unused.length;
      trashBtn.textContent = `移入回收站 (${selected.size})`;
      trashBtn.disabled = selected.size === 0;
    };

    const renderList = () => {
      list.replaceChildren();
      for (const item of unused) {
        const row = document.createElement('label');
        row.className = 'unused-img-row';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = selected.has(item.abs);
        cb.addEventListener('change', () => {
          if (cb.checked) selected.add(item.abs);
          else selected.delete(item.abs);
          updateSummary();
        });

        const thumb = document.createElement('img');
        thumb.className = 'unused-img-thumb';
        thumb.alt = item.name;
        thumb.loading = 'lazy';
        try {
          thumb.src = localFileUrl(item.abs);
        } catch {
          thumb.src = item.abs;
        }

        const meta = document.createElement('div');
        meta.className = 'unused-img-meta';
        const relEl = document.createElement('span');
        relEl.className = 'unused-img-rel';
        relEl.textContent = item.rel;
        relEl.title = item.abs;
        const sizeEl = document.createElement('span');
        sizeEl.className = 'unused-img-size';
        sizeEl.textContent = formatByteSize(item.size);
        meta.append(relEl, sizeEl);

        row.append(cb, thumb, meta);
        list.appendChild(row);
      }
      updateSummary();
    };

    allCb.addEventListener('change', () => {
      selected.clear();
      if (allCb.checked) unused.forEach((it) => selected.add(it.abs));
      renderList();
    });

    trashBtn.addEventListener('click', async () => {
      const targets = [...selected];
      if (!targets.length) return;
      trashBtn.disabled = true;
      trashBtn.textContent = '清理中…';
      try {
        const res = await window.studio.trashUnusedImages(rootDir, targets);
        const count = Number(res?.trashed || 0);
        const failedCount = Array.isArray(res?.failed) ? res.failed.length : 0;
        close();
        flash(
          failedCount
            ? `已将 ${count} 张图片移入回收站，${failedCount} 张清理失败`
            : `已将 ${count} 张未引用图片移入回收站`,
        );
      } catch (err) {
        flash('清理失败：' + (err?.message || err));
        updateSummary();
      }
    });

    renderList();
    wrap.append(header, list, footer);
    body.appendChild(wrap);
  });
}
