// 管理画面の Media：アップロードした画像と動画の置き場（D1 の images・media 表）。
//   ・Media タブ：一覧・アップロード（ドロップかボタン）・どこで使っているか・URL のコピー・使っていないものの削除
//   ・pickMedia()：各所の「画像を選ぶ」から開く選び窓。パソコンから送るか、Media にあるものを選ぶ
//   ・画像の入力欄（.img-field）にファイルをドロップしても送れる
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const $ = (id) => document.getElementById(id);
const VIDEO_TYPES = ['video/mp4', 'video/webm'];
const MAX_VIDEO = 16_000_000;

let ctx = null; // { api, status, shrink, collect }
let items = null; // 一覧（読み込むまで null）
let filter = 'all';

export function initMedia(c) {
  ctx = c;
  ensureStyles();
  const panel = $('media-panel');
  panel.innerHTML = `
    <div class="md-drop" data-drop tabindex="0" role="button" aria-label="ファイルを選んでアップロード">
      <b>⬆ ここにファイルをドロップ</b>
      <span>または <u>クリックして選ぶ</u>（複数可）。画像は長い辺 1600px の WebP に縮めて送ります。動画は mp4 / webm・16MB まで</span>
    </div>
    <div class="md-bar">
      <div class="md-filters" role="group" aria-label="絞り込み">
        <button type="button" data-filter="all" aria-pressed="true">すべて</button>
        <button type="button" data-filter="image" aria-pressed="false">画像</button>
        <button type="button" data-filter="video" aria-pressed="false">動画</button>
        <button type="button" data-filter="unused" aria-pressed="false">使っていない</button>
      </div>
      <span class="md-sum" id="media-sum"></span>
      <button type="button" data-act="reload">読み込み直す</button>
    </div>
    <div class="md-grid" id="media-grid"></div>`;
  bindDrop(panel.querySelector('[data-drop]'), async (files) => {
    await uploadFiles(files);
    renderGrid();
  });
  panel.addEventListener('click', async (e) => {
    const f = e.target.closest('[data-filter]');
    if (f) {
      filter = f.dataset.filter;
      for (const b of panel.querySelectorAll('[data-filter]')) b.setAttribute('aria-pressed', String(b === f));
      return renderGrid();
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'reload') return loadMedia(true);
    const tile = e.target.closest('[data-key]');
    const it = tile && items?.find((x) => x.key === tile.dataset.key);
    if (!it) return;
    if (act === 'copy') {
      await navigator.clipboard.writeText(it.url).catch(() => {});
      ctx.status('URL をコピーしました', 'ok');
    }
    if (act === 'delete') await remove(it);
  });
  bindFieldDrop();
}

// Media タブを開いたとき（はじめの 1 回か、読み込み直すとき）
export async function loadMedia(force = false) {
  if (items && !force) return renderGrid();
  $('media-grid').innerHTML = '<p class="md-empty">読み込み中…</p>';
  try {
    items = (await ctx.api('/api/admin/library')).items;
    renderGrid();
  } catch (err) {
    $('media-grid').innerHTML = `<p class="md-empty">読み込めませんでした：${esc(err.message)}</p>`;
  }
}

// ---------- どこで使っているか（保存前の画面の中身で調べる） ----------

function usage() {
  const doc = ctx.collect();
  const groups = [
    ...(doc.works ?? []).map((w) => [`Works「${w.title}」`, w]),
    ...(doc.news ?? []).map((n) => [`News「${n.title || n.date}」`, n]),
    ...(doc.pages?.goods?.items ?? []).map((g) => [`Goods「${g.name}」`, g]),
    ...(doc.members ?? []).map((m) => [`Members「${m.name}」`, m]),
    ['サイト設定', doc.site],
  ].map(([label, v]) => [label, JSON.stringify(v ?? '')]);
  return (key) => groups.filter(([, s]) => s.includes(key)).map(([label]) => label);
}

const size = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const date = (iso) => new Date(iso).toLocaleDateString('ja-JP', { year: 'numeric', month: 'short', day: 'numeric' });

function renderGrid() {
  const grid = $('media-grid');
  if (!grid || !items) return;
  const used = usage();
  const list = items
    .map((it) => ({ ...it, used: used(it.key) }))
    .filter((it) => (filter === 'all' ? true : filter === 'unused' ? !it.used.length : it.kind === filter));
  const unused = items.filter((it) => !used(it.key).length);
  $('media-sum').textContent = `${items.length} 件・${size(items.reduce((s, it) => s + it.size, 0))}（使っていない ${unused.length} 件）`;
  grid.innerHTML =
    list
      .map(
        (it) => `<div class="md-tile${it.used.length ? '' : ' is-unused'}" data-key="${esc(it.key)}">
      <a class="md-thumb" href="${esc(it.url)}" target="_blank" rel="noopener" title="新しいタブで開く">${thumb(it)}</a>
      <div class="md-meta">
        <span>${it.kind === 'video' ? '動画' : '画像'} · ${size(it.size)} · ${date(it.at)}</span>
        <span class="md-use">${it.used.length ? `使用中：${esc(it.used.join('、'))}` : '使っていない'}</span>
      </div>
      <div class="md-tools">
        <button type="button" data-act="copy">URL をコピー</button>
        <button type="button" data-act="delete" class="danger"${it.used.length ? ` disabled title="使っている所から外して保存すると消せます"` : ''}>削除</button>
      </div>
    </div>`,
      )
      .join('') || `<p class="md-empty">${items.length ? 'この条件に合うものはありません' : 'まだありません。上の枠にファイルをドロップしてください'}</p>`;
}

function thumb(it) {
  return it.kind === 'video'
    ? `<video src="${esc(it.url)}#t=0.2" muted playsinline preload="metadata"></video><i class="md-badge">▶ 動画</i>`
    : `<img src="${esc(it.url)}" alt="" loading="lazy" />`;
}

async function remove(it) {
  if (usage()(it.key).length) return;
  if (!confirm(`この${it.kind === 'video' ? '動画' : '画像'}を完全に消します。元に戻せません。\n（「履歴」の古い版で使っていた場合、その版を読み込んでもこれは出ません）\n消しますか？`)) return;
  try {
    await ctx.api(`/api/admin/library/${it.kind}/${encodeURIComponent(it.key)}`, { method: 'DELETE' });
    items = items.filter((x) => x !== it);
    renderGrid();
    ctx.status('消しました', 'ok');
  } catch (err) {
    ctx.status(err.status === 409 ? '保存済みの中身でまだ使っています。外したあと「保存」してから消してください' : `消せませんでした：${err.message}`, 'error');
  }
}

// ---------- アップロード ----------

// ファイルを送って、Media の一覧に足す。送れたものを返す（{ kind, url, w, h, poster }）
export async function uploadFiles(files) {
  const out = [];
  const list = [...files].filter((f) => f.type.startsWith('image/') || VIDEO_TYPES.includes(f.type));
  if (!list.length) {
    ctx.status('画像か動画（mp4 / webm）を選んでください', 'error');
    return out;
  }
  for (const [i, file] of list.entries()) {
    const n = list.length > 1 ? `（${i + 1} / ${list.length}）` : '';
    try {
      if (file.type.startsWith('image/')) {
        ctx.status(`画像を送っています…${n}`);
        const bmp = await createImageBitmap(file);
        const blob = await ctx.shrink(file, 1600);
        const r = await ctx.api('/api/admin/images', { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
        out.push({ kind: 'image', url: r.url, w: bmp.width, h: bmp.height });
        addItem({ key: r.key, url: r.url, kind: 'image', type: blob.type, size: blob.size });
      } else {
        if (file.size > MAX_VIDEO) throw new Error(`${file.name} は大きすぎます（16MB まで。短く切るか、画質を下げて書き出してください）`);
        ctx.status(`動画を送っています…${n}`);
        const r = await ctx.api('/api/admin/media', { method: 'POST', headers: { 'Content-Type': file.type }, body: file });
        addItem({ key: r.key, url: r.url, kind: 'video', type: file.type, size: file.size });
        const poster = await posterFor(URL.createObjectURL(file), true).catch(() => '');
        out.push({ kind: 'video', url: r.url, poster });
      }
    } catch (err) {
      ctx.status(`送れませんでした：${err.message}`, 'error');
      return out;
    }
  }
  ctx.status(`${out.length} 件アップロードしました`, 'ok');
  return out;
}

function addItem(it) {
  if (items) items.unshift({ ...it, at: new Date().toISOString() });
}

// 動画の最初のコマを止めた絵（poster）にして送る。Media にある動画は、同じ動画をもう使っていればその絵を使う
async function posterFor(src, local = false) {
  if (!local) {
    const known = (ctx.collect().works ?? []).find((w) => w.loop?.src === src && w.loop.poster);
    if (known) return known.loop.poster;
  }
  const blob = await firstFrame(src, local);
  const r = await ctx.api('/api/admin/images', { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
  addItem({ key: r.key, url: r.url, kind: 'image', type: blob.type, size: blob.size });
  return r.url;
}

function firstFrame(src, local) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    if (!local) v.crossOrigin = 'anonymous';
    v.src = src;
    const done = () => {
      if (local) URL.revokeObjectURL(src);
      v.removeAttribute('src');
    };
    v.addEventListener('error', () => (done(), reject(new Error('video'))));
    v.addEventListener('loadeddata', () => (v.currentTime = Math.min(0.2, (v.duration || 1) / 4)));
    v.addEventListener('seeked', () => {
      const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(v.videoWidth * k);
      c.height = Math.round(v.videoHeight * k);
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      c.toBlob(
        (b) => {
          done();
          b ? resolve(b) : reject(new Error('poster'));
        },
        'image/webp',
        0.82,
      );
    });
  });
}

function chooseFiles(accept, multiple) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.addEventListener('change', () => resolve([...input.files]));
    input.click();
  });
}

const ACCEPT = { image: 'image/*', video: VIDEO_TYPES.join(','), any: `image/*,${VIDEO_TYPES.join(',')}` };

// ドロップとクリックでファイルを受ける枠
function bindDrop(el, onFiles, kind = 'any', multiple = true) {
  const pick = async () => {
    const files = await chooseFiles(ACCEPT[kind], multiple);
    if (files.length) onFiles(files);
  };
  el.addEventListener('click', pick);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick();
    }
  });
  el.addEventListener('dragover', (e) => {
    e.preventDefault();
    el.classList.add('is-over');
  });
  el.addEventListener('dragleave', () => el.classList.remove('is-over'));
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    el.classList.remove('is-over');
    if (e.dataTransfer.files.length) onFiles(multiple ? e.dataTransfer.files : [e.dataTransfer.files[0]]);
  });
}

// 画像の入力欄（お知らせ・グッズ・メンバー・作品のジャケット）にファイルを落としたら、送って URL を入れる。
// サイト設定のファビコン・サムネイルは形に切り取るので、ここでは受けない
function bindFieldDrop() {
  const fieldOf = (e) => {
    const f = e.target.closest?.('.img-field');
    return f && !f.closest('.site-img') && f.querySelector('input:not([data-k="loop.src"])') ? f : null;
  };
  document.addEventListener('dragover', (e) => {
    const f = fieldOf(e);
    if (!f) return;
    e.preventDefault();
    f.classList.add('is-over');
  });
  document.addEventListener('dragleave', (e) => fieldOf(e)?.classList.remove('is-over'));
  document.addEventListener('drop', async (e) => {
    const f = fieldOf(e);
    if (!f || !e.dataTransfer.files.length) return;
    e.preventDefault();
    f.classList.remove('is-over');
    const [file] = e.dataTransfer.files;
    if (!file.type.startsWith('image/')) return ctx.status('ここには画像を落としてください', 'error');
    const [it] = await uploadFiles([file]);
    if (!it) return;
    const input = f.querySelector('input');
    input.value = it.url;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    ctx.status('画像を入れました。「保存」を押すとサイトに出ます', 'ok');
  });
}

// ---------- 選び窓 ----------
// kind：'image' | 'video' | 'any'。選んだもの（{ kind, url, w, h, poster }）の配列を返す。やめたら []
export function pickMedia({ kind = 'image', multiple = false, title = '' } = {}) {
  return new Promise((resolve) => {
    const word = { image: '画像', video: '動画', any: '画像・動画' }[kind];
    const el = document.createElement('div');
    el.className = 'md-modal';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.innerHTML = `<div class="md-box">
      <div class="md-head"><b>${esc(title || `${word}を選ぶ`)}</b><button type="button" data-x aria-label="閉じる">×</button></div>
      <div class="md-drop is-small" data-drop tabindex="0" role="button">
        <b>⬆ パソコンからアップロード</b>
        <span>ここにドロップするか、クリックして選ぶ${multiple ? '（複数可）' : ''}${kind !== 'image' ? '。動画は mp4 / webm・16MB まで' : ''}</span>
      </div>
      <div class="md-sub">または Media にあるものから選ぶ${multiple ? '（押して選び、下の「入れる」）' : ''}</div>
      <div class="md-grid is-pick" data-list><p class="md-empty">読み込み中…</p></div>
      ${multiple ? '<div class="md-foot"><span data-n>0 件選択</span><button type="button" class="primary" data-ok disabled>入れる</button></div>' : ''}
    </div>`;
    document.body.append(el);
    const back = document.activeElement;
    const chosen = new Set();
    const close = (result) => {
      removeEventListener('keydown', onKey, true);
      el.remove();
      back?.focus?.({ preventScroll: true });
      resolve(result);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close([]);
      }
    };
    addEventListener('keydown', onKey, true);
    el.addEventListener('click', async (e) => {
      if (e.target === el || e.target.closest('[data-x]')) return close([]);
      if (e.target.closest('[data-ok]')) return close(await Promise.all([...chosen].map(finish)));
      const tile = e.target.closest('[data-key]');
      const it = tile && items?.find((x) => x.key === tile.dataset.key);
      if (!it) return;
      if (!multiple) return close([await finish(it)]);
      chosen.has(it) ? chosen.delete(it) : chosen.add(it);
      tile.classList.toggle('is-on', chosen.has(it));
      el.querySelector('[data-n]').textContent = `${chosen.size} 件選択`;
      el.querySelector('[data-ok]').disabled = !chosen.size;
    });
    bindDrop(
      el.querySelector('[data-drop]'),
      async (files) => {
        const done = await uploadFiles(files);
        if (done.length) close(done);
      },
      kind,
      multiple,
    );
    const draw = () => {
      const list = (items ?? []).filter((it) => kind === 'any' || it.kind === kind);
      el.querySelector('[data-list]').innerHTML =
        list.map((it) => `<button type="button" class="md-tile" data-key="${esc(it.key)}"><span class="md-thumb">${thumb(it)}</span></button>`).join('') ||
        `<p class="md-empty">Media にまだ${word}がありません</p>`;
    };
    if (items) draw();
    else
      ctx
        .api('/api/admin/library')
        .then((r) => {
          items = r.items;
          draw();
        })
        .catch((err) => (el.querySelector('[data-list]').innerHTML = `<p class="md-empty">読み込めませんでした：${esc(err.message)}</p>`));
    el.querySelector('[data-drop]').focus({ preventScroll: true });
  });
}

// Media から選んだものに、使うときに要る情報（画像の縦横・動画の止めた絵）を足す
async function finish(it) {
  if (it.kind === 'video') {
    ctx.status('動画の止めた絵を作っています…');
    const poster = await posterFor(it.url).catch(() => '');
    ctx.status('動画を入れました', 'ok');
    return { kind: 'video', url: it.url, poster };
  }
  const img = new Image();
  img.src = it.url;
  await img.decode().catch(() => {});
  return { kind: 'image', url: it.url, w: img.naturalWidth || 0, h: img.naturalHeight || 0 };
}

// ---------- 見た目 ----------

function ensureStyles() {
  if ($('media-admin-css')) return;
  const style = document.createElement('style');
  style.id = 'media-admin-css';
  style.textContent = `
.md-drop { display: grid; gap: 6px; place-items: center; text-align: center; padding: 28px 16px; border: 1px dashed var(--accent); background: rgba(115, 228, 236, 0.04); color: var(--text-muted); font-size: 12px; cursor: pointer; transition: background 0.15s; }
.md-drop b { color: var(--accent-ice); font-size: 15px; font-weight: 600; letter-spacing: 0.04em; }
.md-drop:hover, .md-drop:focus-visible, .md-drop.is-over { background: rgba(115, 228, 236, 0.12); outline: none; }
.md-drop.is-small { padding: 16px 12px; }
.md-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 16px 0 10px; }
.md-filters { display: flex; gap: 4px; }
.md-filters [aria-pressed='true'] { border-color: var(--accent); color: var(--accent-ice); background: linear-gradient(#1d3238, #13232a); }
.md-sum { flex: 1; color: var(--text-muted); font-family: var(--font-mono); font-size: 11px; }
.md-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px; }
.md-grid.is-pick { grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 6px; max-height: 50vh; overflow: auto; padding: 2px; }
.md-tile { display: grid; background: var(--bg-panel); border: 1px solid var(--border); min-width: 0; }
.md-tile.is-unused { border-style: dashed; }
.md-thumb { position: relative; display: block; aspect-ratio: 4 / 3; background: #050809; overflow: hidden; }
.md-thumb img, .md-thumb video { width: 100%; height: 100%; object-fit: contain; display: block; }
.md-badge { position: absolute; left: 6px; bottom: 6px; padding: 1px 6px; background: rgba(0, 0, 0, 0.7); color: #fff; font-style: normal; font-family: var(--font-mono); font-size: 10px; }
.md-meta { display: grid; gap: 3px; padding: 7px 8px 0; font-family: var(--font-mono); font-size: 11px; color: var(--text-muted); }
.md-use { color: var(--success); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.is-unused .md-use { color: var(--warning); }
.md-tools { display: flex; gap: 6px; padding: 8px; }
.md-tools button { flex: 1; }
.md-empty { grid-column: 1 / -1; color: var(--text-muted); font-size: 12px; padding: 14px 4px; }
button.md-tile { padding: 0; min-height: 0; text-transform: none; }
button.md-tile:hover:not(:disabled) { border-color: var(--accent); background: var(--bg-panel); }
button.md-tile.is-on { outline: 2px solid var(--accent); outline-offset: -2px; }
.md-modal { position: fixed; inset: 0; z-index: 200; display: grid; place-items: center; padding: 16px; background: rgba(0, 0, 0, 0.65); }
.md-box { width: min(860px, 100%); max-height: calc(100vh - 32px); overflow: auto; display: grid; gap: 12px; padding: 14px; background: linear-gradient(135deg, var(--bg-panel-raised), var(--bg-panel)); border: 1px solid var(--border-strong); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.6); }
.md-head { display: flex; justify-content: space-between; align-items: center; }
.md-head b { font-size: 15px; color: var(--accent-ice); font-weight: 600; }
.md-sub { font-family: var(--font-mono); font-size: 11px; color: var(--text-muted); letter-spacing: 0.06em; }
.md-foot { display: flex; justify-content: flex-end; align-items: center; gap: 10px; font-family: var(--font-mono); font-size: 11px; color: var(--text-muted); }
.img-field.is-over { outline: 2px dashed var(--accent); outline-offset: 3px; }
button.pick { color: var(--accent-ice); border-color: var(--accent); }
`;
  document.head.append(style);
}
