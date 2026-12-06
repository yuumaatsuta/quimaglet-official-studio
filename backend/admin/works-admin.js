// 管理画面の Works：作品の一覧の入力と、カードを自由に配置するエディタ（Figma のような操作）。
// カードの描き方はサイトと同じ works-render.js。ここで見た見た目のままサイトのホログラムに出る。
//
// エディタの操作
//   クリックで選ぶ（Shift か Ctrl で複数）・ドラッグで動かす（端や中央、ほかのレイヤーに吸い付く。Ctrl を押している間は吸い付かない）
//   四隅と辺のつまみで大きさ（Shift で縦横比を保つ・Alt で中心から）、上の丸いつまみで回転（Shift で 15° ずつ）
//   矢印キーで少しずつ動かす（Shift で大きく）・Delete で消す・Ctrl+Z / Ctrl+Shift+Z で戻す / やり直す
//   Ctrl+D で複製・Ctrl+C / Ctrl+V でコピーと貼り付け・Ctrl+] / Ctrl+[ で前面へ / 背面へ
import {
  ARTBOARDS,
  RATIOS,
  GRID_COLS,
  autoGrid,
  packGrid,
  parseRatio,
  refit,
  SIZES,
  SIZES_M,
  boardOf,
  BINDINGS,
  BLENDS,
  FONTS,
  TEMPLATES,
  bindText,
  cardHtml,
  defaultTemplate,
  ensureStyles,
  lines,
  loadFonts,
  resolveLayers,
  templateLayers,
  uid,
} from './works-render.js';
import { pickMedia } from './media-admin.js';

const clone = (v) => JSON.parse(JSON.stringify(v ?? null));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const $ = (id) => document.getElementById(id);

let ctx = null; // { api, status, markDirty, shrink }
let works = [];

// ---------- 作品の一覧 ----------

function blankWork(type) {
  return {
    id: crypto.randomUUID(),
    type,
    status: 'draft',
    category: type === 'visual' ? 'Stage Design' : 'Single',
    title: '',
    titleEn: '',
    date: '',
    summary: '',
    credits: '',
    artwork: '',
    streaming: '',
    videos: '',
    links: '',
    loop: { src: '', poster: '' },
    gallery: [],
    shuffle: true,
    card: { template: '', bg: '', d: null, m: null, size: 'full', sizeM: 'full', rd: '16:9', rm: '4:5' },
    grid: { d: null, m: null },
  };
}

// 前の形（Works の本文に「1st single『入水』（2024.07）」と URL を並べたもの）から作品を作る
function migrate(body) {
  const out = [];
  for (const block of String(body ?? '').split(/\n\s*\n/)) {
    const rows = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const m = rows[0]?.match(/^(.*?)[『「](.+?)[』」]\s*[（(]\s*(\d{4})(?:[./-](\d{1,2}))?/);
    if (!m) return null; // 読めない段落があれば、本文は本文のまま残す
    const w = blankWork('music');
    w.status = 'published';
    w.category = m[1].trim().replace(/^\w/, (c) => c.toUpperCase());
    w.title = m[2].trim();
    w.date = m[4] ? `${m[3]}-${m[4].padStart(2, '0')}` : m[3];
    const stream = [];
    const video = [];
    for (const row of rows.slice(1)) {
      const u = row.match(/https?:\/\/\S+/)?.[0];
      if (!u) continue;
      const label = row.replace(u, '').replace(/[:：]\s*$/, '').trim();
      if (/youtu/.test(u)) video.push(`${label || 'Video'} ${u}`);
      else stream.push(`${label || 'Listen'} ${u}`);
    }
    w.streaming = stream.join('\n');
    w.videos = video.join('\n');
    out.push(w);
  }
  return out.length ? out : null;
}

export function fillWorks(doc) {
  const list = doc.works?.length ? clone(doc.works) : null;
  let migrated = false;
  if (list) works = list.map((w) => ({ ...blankWork(w.type), ...w, loop: { src: '', poster: '', ...w.loop }, grid: { d: null, m: null, ...w.grid }, card: { template: '', bg: '', d: null, m: null, size: 'full', sizeM: 'full', rd: '16:9', rm: '4:5', ...w.card } }));
  else {
    works = migrate(doc.pages?.works?.body) ?? [];
    migrated = works.length > 0;
  }
  renderList();
  return migrated;
}

export function collectWorks() {
  return clone(works).filter((w) => w.title);
}

const SIZE_LABELS = { auto: '自動', one: '1 マス', wide: '横長', tall: '縦長', large: '大きく' };

function thumbHtml(w) {
  return cardHtml(w, 'd', { static: true });
}

// 一覧の 1 行（見本と名前だけ。中身はすべて編集画面で）
function itemHtml(w) {
  const music = w.type !== 'visual';
  return `<div class="news-item wk-item${w.status === 'draft' ? ' is-draft' : ''}" data-id="${esc(w.id)}">
    <div class="wk-head" data-act="edit" title="編集画面を開く">
      <div class="wk-thumb">${thumbHtml(w)}</div>
      <div class="wk-head-text"><b>${esc(w.title || '（タイトル未入力）')}</b><span>${esc([music ? '楽曲' : 'ビジュアル', w.category, w.date, `PC ${SIZES[w.card.size || 'full'].split('（')[0]}・スマホ ${SIZES_M[w.card.sizeM || 'full'].split('（')[0]}`].filter(Boolean).join(' · '))}</span></div>
      <span class="pill ${w.status === 'draft' ? 'draft' : 'live'}">${w.status === 'draft' ? '下書き' : '公開中'}</span>
      <div class="wk-row-tools">
        <button type="button" class="primary" data-act="edit">編集</button>
        <button type="button" data-act="up" title="上へ">↑</button><button type="button" data-act="down" title="下へ">↓</button>
        <button type="button" data-act="duplicate">複製</button><button type="button" data-act="remove" class="danger">削除</button>
      </div>
    </div>
  </div>`;
}

// 編集画面の「作品の情報」
function infoHtml(w) {
  const music = w.type !== 'visual';
  const f = (label, html, wide = false) => `<div class="wk-f${wide ? ' is-wide' : ''}"><label>${label}</label>${html}</div>`;
  const input = (k, ph = '') => `<input data-k="${k}" value="${esc(get(w, k))}" placeholder="${esc(ph)}" />`;
  const area = (k, ph = '', rows = 3) => `<textarea data-k="${k}" rows="${rows}" placeholder="${esc(ph)}">${esc(get(w, k))}</textarea>`;
  const gallery = (w.gallery ?? [])
    .map(
      (g, gi) => `<div class="wk-photo" data-gi="${gi}">
        <span class="thumb" style="background-image:url('${esc(g.src).replace(/'/g, '%27')}')"></span>
        <div class="wk-photo-fields">
          <input data-g="alt" value="${esc(g.alt)}" placeholder="説明（何が写っているか。検索・読み上げ用）" />
          <input data-g="caption" value="${esc(g.caption)}" placeholder="キャプション（大きく見たときに出す。空でもよい）" />
        </div>
        <select data-g="size">${Object.entries(SIZE_LABELS).map(([k, v]) => `<option value="${k}"${(g.size || 'auto') === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
        <button type="button" data-act="g-left" title="前へ">←</button><button type="button" data-act="g-right" title="後ろへ">→</button><button type="button" data-act="g-remove" class="danger">×</button>
      </div>`,
    )
    .join('');
  return `
    <div class="wki-sec">基本</div>
    <div class="wk-grid">
      ${f('種類', `<select data-k="type"><option value="music"${music ? ' selected' : ''}>楽曲</option><option value="visual"${music ? '' : ' selected'}>ビジュアル（ステージデザイン・コンセプトアートなど）</option></select>`)}
      ${f('状態', `<select data-k="status"><option value="published"${w.status !== 'draft' ? ' selected' : ''}>公開</option><option value="draft"${w.status === 'draft' ? ' selected' : ''}>下書き（サイトに出さない）</option></select>`)}
      ${f('タイトル（必須）', input('title', music ? '入水' : 'LIVE 2026 Stage'))}
      ${f('タイトル（英字・ローマ字）', input('titleEn', 'Nyusui'))}
      ${f('種別（カードに出す言葉）', `<input data-k="category" list="wk-categories" value="${esc(w.category)}" />`)}
      ${f('日付（2024-07-17 か 2024-07）', input('date', '2024-07-17'))}
      ${f('一覧での幅（PC）', `<select data-k="card.size">${Object.entries(SIZES).map(([k, t]) => `<option value="${k}"${(w.card.size || 'full') === k ? ' selected' : ''}>${t}</option>`).join('')}</select>`)}
      ${f('一覧での幅（スマホ）', `<select data-k="card.sizeM">${Object.entries(SIZES_M).map(([k, t]) => `<option value="${k}"${(w.card.sizeM || 'full') === k ? ' selected' : ''}>${t}</option>`).join('')}</select>`)}
    </div>
    <p class="wke-muted">横に 2 つ・3 つ並べるときは、「② カードのデザイン」で PC の縦横比を縦長（4:5・3:4 など）にすると収まりがよくなります。</p>
    <div class="wk-grid">
    </div>
    ${f('紹介文（1〜3 文。カードの {summary} と、検索・AI が読む説明になります）', area('summary', '', 3), true)}
    ${f('クレジット（1 行に 1 つ。例：作詞 渡辺 美月）', area('credits', '作詞 渡辺 美月\n作曲 熱田 悠馬\nMV 監督 …', 3), true)}
    <div class="wki-sec">画像・動画</div>
    <div class="wk-grid">
      <div class="wk-f">
        <label>ジャケット・メイン画像</label>
        <div class="img-field"><span class="thumb"${w.artwork ? ` style="background-image:url('${esc(w.artwork).replace(/'/g, '%27')}')"` : ''}></span><input data-k="artwork" value="${esc(w.artwork)}" placeholder="https://..." /><button type="button" data-act="artwork" class="pick">⬆ 画像を選ぶ</button></div>
      </div>
      <div class="wk-f">
        <label>背景のループ動画（5〜10 秒・音なし・720p くらいの mp4 / webm。16MB まで）</label>
        <div class="img-field"><span class="thumb"${w.loop?.poster ? ` style="background-image:url('${esc(w.loop.poster).replace(/'/g, '%27')}')"` : ''}></span><input data-k="loop.src" value="${esc(w.loop?.src)}" placeholder="動画を選ぶとここに入ります" /><button type="button" data-act="loop" class="pick">⬆ 動画を選ぶ</button>${w.loop?.src ? '<button type="button" data-act="loop-clear">外す</button>' : ''}</div>
      </div>
    </div>
    <div class="wk-f is-wide">
      <label>写真（${music ? 'カードの下に' : ''}大きさの違うマスを組み合わせたグリッドで出します。押すと大きく見られます）</label>
      <div class="wk-photos">${gallery || '<p class="wk-empty-note">まだありません</p>'}</div>
      <div class="wk-photo-tools"><button type="button" data-act="g-add" class="pick">⬆ 写真を追加（複数選べます）</button>
        <label class="wk-check"><input type="checkbox" data-k="shuffle"${w.shuffle !== false ? ' checked' : ''} /> ランダムな並びにする（開くたびには変わりません）</label></div>
    </div>
    <div class="wki-sec">リンク</div>
    <div class="wk-grid is-3">
      ${f('音源・配信（1 行に 1 つ「名前 URL」）', area('streaming', 'Listen https://linkco.re/...', 4))}
      ${f('動画（「名前 URL」。YouTube はホログラムの中で再生）', area('videos', 'MV https://youtu.be/...', 4))}
      ${f('遷移リンク（コンセプトページなど。ここだけサイトの外へ）', area('links', 'Concept https://...', 4))}
    </div>
    <p class="wke-muted">ここに入れたリンクは、カードのデザインで「ボタン」の行き先に選べます。</p>`;
}

function get(o, path) {
  return path.split('.').reduce((v, k) => v?.[k], o) ?? '';
}
function set(o, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  const target = keys.reduce((v, k) => (v[k] ??= {}), o);
  target[last] = value;
}

function renderList() {
  const box = $('works-list');
  box.innerHTML = works.map(itemHtml).join('') || '<p class="note">まだ作品がありません。下のボタンから追加してください。</p>';
  loadFonts(works.flatMap((w) => [resolveLayers(w, 'd'), resolveLayers(w, 'm')]));
  const count = document.querySelector('[data-count="works"]');
  if (count) count.textContent = String(works.length).padStart(2, '0');
}

function bindList() {
  const box = $('works-list');
  box.addEventListener('click', (e) => {
    const actEl = e.target.closest('[data-act]');
    if (!actEl) return;
    const w = works.find((x) => x.id === actEl.closest('.wk-item')?.dataset.id);
    if (!w) return;
    const act = actEl.dataset.act;
    const i = works.indexOf(w);
    if (act === 'edit') return openEditor(w, 'info');
    if (act === 'remove' && !confirm(`「${w.title || '無題'}」を削除しますか？`)) return;
    ctx.markDirty();
    if (act === 'up' && i > 0) [works[i - 1], works[i]] = [works[i], works[i - 1]];
    if (act === 'down' && i < works.length - 1) [works[i + 1], works[i]] = [works[i], works[i + 1]];
    if (act === 'remove') works.splice(i, 1);
    if (act === 'duplicate') works.splice(i + 1, 0, { ...clone(w), id: crypto.randomUUID(), title: `${w.title} のコピー`, status: 'draft' });
    renderList();
  });
  for (const type of ['music', 'visual']) {
    $(`works-add-${type}`).addEventListener('click', () => {
      const w = blankWork(type);
      works.unshift(w);
      renderList();
      openEditor(w, 'info', true);
    });
  }
}

// 編集画面の「作品の情報」の入力（ed.work を書き換える）
const RAW_KEYS = ['summary', 'credits', 'streaming', 'videos', 'links'];
function bindInfo(box) {
  const onEdit = (e) => {
    const w = ed.work;
    const k = e.target.dataset.k;
    const g = e.target.dataset.g;
    if (k) {
      const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      set(w, k, typeof v === 'string' && !RAW_KEYS.includes(k) ? v.trim() : v);
      if (k === 'artwork') e.target.previousElementSibling.style.backgroundImage = /^https?:/.test(w.artwork) ? `url('${w.artwork}')` : '';
      if (k === 'type' && e.type === 'change') renderInfo();
      if (k === 'title') ed.r.title.textContent = w.title || '（タイトル未入力）';
    }
    if (g) w.gallery[Number(e.target.closest('[data-gi]').dataset.gi)][g] = e.target.value;
    infoChanged();
  };
  box.addEventListener('input', onEdit);
  box.addEventListener('change', onEdit);
  box.addEventListener('click', async (e) => {
    const actEl = e.target.closest('[data-act]');
    if (!actEl || actEl.tagName === 'SELECT') return;
    const act = actEl.dataset.act;
    const w = ed.work;
    if (act === 'artwork') {
      const url = await uploadImage();
      if (url) w.artwork = url;
    }
    if (act === 'loop') await uploadLoop(w);
    if (act === 'loop-clear') w.loop = { src: '', poster: '' };
    if (act === 'g-add') await uploadGallery(w);
    const gi = Number(actEl.closest('[data-gi]')?.dataset.gi);
    if (act === 'g-left' && gi > 0) [w.gallery[gi - 1], w.gallery[gi]] = [w.gallery[gi], w.gallery[gi - 1]];
    if (act === 'g-right' && gi < w.gallery.length - 1) [w.gallery[gi + 1], w.gallery[gi]] = [w.gallery[gi], w.gallery[gi + 1]];
    if (act === 'g-remove') w.gallery.splice(gi, 1);
    renderInfo();
    infoChanged();
  });
}

function renderInfo() {
  const form = ed.r.form;
  const top = form.scrollTop;
  form.innerHTML = infoHtml(ed.work);
  form.scrollTop = top;
}

// 情報が変わったら、テンプレートのままのカードは作り直し（ボタンの数などが変わるので）、見本を描き直す
let infoTimer = 0;
function infoChanged() {
  clearTimeout(infoTimer);
  infoTimer = setTimeout(() => {
    const t = ed.work.card.template || defaultTemplate(ed.work);
    if (ed.auto.d) {
      ed.layers.d = templateLayers(t, workView(), 'd');
      if (ed.auto.m) ed.layers.m = templateLayers(t, workView(), 'm');
    }
    renderInfoPreview();
  }, 150);
}

function renderInfoPreview() {
  const v = workView();
  ed.r.prevD.innerHTML = cardHtml(v, 'd', { layers: ed.layers.d, static: true });
  ed.r.prevM.innerHTML = cardHtml(v, 'm', { layers: ed.layers.m, static: true });
  ed.r.prevNote.textContent = `デスクトップ ${ed.rd}・スマホ ${ed.rm}${ed.auto.d ? '（テンプレートの形）' : ''}${ed.layers.m ? '' : '。スマホ用が無いのでデスクトップ用を縮めて出します'}`;
  loadFonts([ed.layers.d, ed.layers.m]);
}

// ---------- 画像・動画を選ぶ（Media の選び窓。パソコンから送るか、Media にあるものを選ぶ） ----------

async function uploadImage() {
  const [it] = await pickMedia({ kind: 'image' });
  if (!it) return '';
  return it.url;
}

async function uploadGallery(w) {
  const list = await pickMedia({ kind: 'image', multiple: true, title: '写真を選ぶ（複数可）' });
  if (!list.length) return;
  for (const it of list) w.gallery.push({ src: it.url, alt: '', caption: '', w: it.w, h: it.h, size: 'auto' });
  ctx.status(`写真を ${list.length} 枚入れました。説明を書いてください`, 'ok');
}

async function uploadLoop(w) {
  const [it] = await pickMedia({ kind: 'video', title: '背景のループ動画を選ぶ' });
  if (!it) return;
  w.loop = { src: it.url, poster: it.poster || '' };
  ctx.status('動画を入れました。カードの画像を「背景のループ動画」にすると流れます', 'ok');
}

// ---------- カードのエディタ ----------

const ed = {
  el: null,
  work: null,
  variant: 'd',
  layers: { d: [], m: null },
  auto: { d: true, m: true },
  bg: '',
  sel: [],
  hist: [],
  fut: [],
  clip: null,
  drag: null,
  guides: [],
  preview: false,
  bw: 0,
  bh: 0,
};

const TYPE_ICON = { media: '▣', text: 'T', button: '◉', shape: '■' };
const TYPE_NAME = { media: '画像・動画', text: '文字', button: 'ボタン', shape: '図形' };

function buildEditor() {
  const el = document.createElement('div');
  el.className = 'wke';
  el.hidden = true;
  el.innerHTML = `
    <header class="wke-top">
      <div class="wke-title"><span class="wke-eyebrow">WORKS / EDIT</span><b data-ref="title"></b></div>
      <div class="wke-seg wke-modes" data-ref="modes">
        <button type="button" data-mode="info">① 作品の情報</button>
        <button type="button" data-mode="design">② カードのデザイン</button>
        <button type="button" data-mode="photos">③ 写真の配置</button>
      </div>
      <div class="wke-seg" data-ref="variants">
        <button type="button" data-v="d">Desktop <small>16:9</small></button>
        <button type="button" data-v="m">Mobile <small>4:5</small></button>
      </div>
      <div class="wke-group" data-design>
        <button type="button" data-cmd="add-text" title="文字を追加">＋ 文字</button>
        <button type="button" data-cmd="add-media" title="画像・動画を追加">＋ 画像</button>
        <button type="button" data-cmd="add-button" title="ボタンを追加">＋ ボタン</button>
        <button type="button" data-cmd="add-shape" title="四角・グラデーションを追加">＋ 図形</button>
      </div>
      <div class="wke-group" data-design>
        <select data-ref="template" title="テンプレート">${Object.entries(TEMPLATES).map(([k, t]) => `<option value="${k}">${esc(t.label)}</option>`).join('')}</select>
        <button type="button" data-cmd="template">テンプレートを当てる</button>
      </div>
      <div class="wke-group" data-design>
        <button type="button" data-cmd="undo" title="元に戻す（Ctrl+Z）">↶</button>
        <button type="button" data-cmd="redo" title="やり直す（Ctrl+Shift+Z）">↷</button>
        <button type="button" data-cmd="preview" data-ref="previewBtn" title="動画を流して、押せる状態で見る">プレビュー</button>
      </div>
      <div class="wke-group wke-end">
        <button type="button" data-cmd="cancel">やめる</button>
        <button type="button" class="primary" data-cmd="done">完了</button>
      </div>
    </header>
    <aside class="wke-side wke-layers"><div class="wke-side-head">Layers</div><div data-ref="layers"></div></aside>
    <div class="wke-stage" data-ref="stage">
      <div class="wke-board" data-ref="board"><div class="wke-card" data-ref="card"></div><div class="wke-ov" data-ref="ov"></div></div>
      <div class="wke-empty" data-ref="empty" hidden>
        <p>スマホ用の配置はまだありません。<br />今はデスクトップ用を縮めてそのまま出しています。</p>
        <button type="button" data-cmd="m-from-d">デスクトップ用をコピーして作る</button>
        <button type="button" data-cmd="m-from-template">テンプレートから作る</button>
      </div>
      <p class="wke-hint">クリックで選ぶ（Shift か Ctrl で複数）・ドラッグで移動（Ctrl で吸着なし）・つまみで大きさと回転（Shift で比率 / 15°）・矢印キーで微調整・Delete で削除・Ctrl+Z で戻す</p>
    </div>
    <aside class="wke-side wke-props"><div class="wke-side-head" data-ref="propsHead">Card</div><div data-ref="props"></div></aside>
    <div class="wke-photos">
      <aside class="wke-side"><div class="wke-side-head">Photos</div><div data-ref="pList"></div></aside>
      <div class="wkp-stage" data-ref="pStage">
        <div class="wkp-canvas" data-ref="pCanvas"></div>
        <p class="wkp-note" data-ref="pEmpty">いまは自動の並びです。右の「この並びから自由に配置する」で、マス目の上で決められるようになります。</p>
      </div>
      <aside class="wke-side wke-props"><div class="wke-side-head" data-ref="pHead">Grid</div><div data-ref="pProps"></div></aside>
    </div>
    <div class="wke-info">
      <div class="wki-form" data-ref="form"></div>
      <aside class="wki-side">
        <div class="wki-sec">カードの見本</div>
        <div class="wki-prev" data-ref="prevD"></div>
        <div class="wki-prev is-m" data-ref="prevM"></div>
        <p class="wke-muted" data-ref="prevNote"></p>
        <button type="button" class="primary" data-mode="design">② カードのデザインへ →</button>
      </aside>
    </div>`;
  document.body.append(el);
  ed.el = el;
  ed.r = Object.fromEntries([...el.querySelectorAll('[data-ref]')].map((n) => [n.dataset.ref, n]));

  el.addEventListener('click', (e) => {
    const mode = e.target.closest('[data-mode]')?.dataset.mode;
    if (mode) return setMode(mode);
    const v = e.target.closest('[data-v]')?.dataset.v;
    if (v) return setVariant(v);
    const cmd = e.target.closest('[data-cmd]')?.dataset.cmd;
    if (cmd) command(cmd);
  });
  ed.r.board.addEventListener('pointerdown', onBoardDown);
  ed.r.board.addEventListener('pointermove', onBoardHover);
  ed.r.board.addEventListener('pointerleave', () => setHover(null));
  ed.r.board.addEventListener('dblclick', () => ed.r.props.querySelector('[data-p="text"]')?.focus());
  addEventListener('pointermove', onDragMove);
  addEventListener('pointerup', onDragEnd);
  addEventListener('keydown', onKey);
  addEventListener('resize', () => !ed.el.hidden && (ed.mode === 'design' ? renderBoard() : ed.mode === 'photos' && renderPhotoCanvas()));
  bindLayersPanel();
  bindProps();
  bindInfo(ed.r.form);
  bindPhotos();
}

// 編集画面を開く。mode：'info'（作品の情報）| 'design'（カードのデザイン）。作品の写しを編集し、「完了」で戻す
function openEditor(orig, mode = 'info', isNew = false) {
  const work = clone(orig);
  ed.orig = orig;
  ed.origJson = JSON.stringify(orig);
  ed.isNew = isNew;
  ed.work = work;
  const variant = 'd';
  const t = work.card.template || defaultTemplate(work);
  ed.layers = {
    d: work.card.d?.length ? clone(work.card.d) : templateLayers(t, work, 'd'),
    m: work.card.m?.length ? clone(work.card.m) : null,
  };
  ed.auto = { d: !work.card.d?.length, m: !work.card.m?.length };
  if (!ed.layers.m && ed.auto.d) ed.layers.m = templateLayers(t, work, 'm');
  ed.bg = work.card.bg || '';
  ed.rd = work.card.rd || '16:9';
  ed.rm = work.card.rm || '4:5';
  ed.grid = { d: clone(work.grid?.d ?? null), m: clone(work.grid?.m ?? null) };
  ed.psel = null;
  ed.sel = [];
  ed.preview = false;
  ed.hist = [snapshot()];
  ed.fut = [];
  ed.r.title.textContent = work.title || '（タイトル未入力）';
  ed.r.template.value = t;
  ed.variant = variant;
  ed.el.hidden = false;
  document.body.classList.add('wke-open');
  renderInfo();
  setMode(mode);
  if (mode === 'info' && isNew) ed.r.form.querySelector('[data-k="title"]')?.focus();
}

function setMode(mode) {
  ed.mode = mode;
  ed.el.classList.toggle('is-info', mode === 'info');
  ed.el.classList.toggle('is-photos', mode === 'photos');
  for (const b of ed.r.modes.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  if (mode === 'info') {
    ed.preview = false;
    renderInfoPreview();
  } else setVariant(ed.variant);
  ed.r.variants.hidden = mode === 'info';
}

function closeEditor(save) {
  const i = works.indexOf(ed.orig);
  if (save) {
    if (!ed.work.title) {
      setMode('info');
      ed.r.form.querySelector('[data-k="title"]')?.focus();
      return ctx.status('タイトルを入れてください（タイトルの無い作品は保存されません）', 'error');
    }
    ed.work.card.d = ed.auto.d ? null : clone(ed.layers.d);
    ed.work.card.m = ed.auto.m ? null : clone(ed.layers.m);
    ed.work.card.bg = ed.bg;
    ed.work.card.rd = ed.rd;
    ed.work.card.rm = ed.rm;
    const srcs = new Set((ed.work.gallery ?? []).map((g) => g.src));
    ed.work.grid = { d: cleanGrid(ed.grid.d, srcs), m: cleanGrid(ed.grid.m, srcs) };
    if (i >= 0) works[i] = ed.work;
    ctx.markDirty();
    ctx.status('作品を更新しました。右上の「Save」を押すとサイトに出ます', 'ok');
  } else if (ed.isNew && i >= 0) works.splice(i, 1);
  ed.el.hidden = true;
  document.body.classList.remove('wke-open');
  renderList();
}

const editorChanged = () => ed.hist.length > 1 || JSON.stringify({ ...ed.work, card: { ...ed.work.card, d: ed.orig.card.d, m: ed.orig.card.m, bg: ed.orig.card.bg, rd: ed.orig.card.rd, rm: ed.orig.card.rm } }) !== ed.origJson;

const snapshot = () => JSON.stringify({ layers: ed.layers, auto: ed.auto, bg: ed.bg, rd: ed.rd, rm: ed.rm, grid: ed.grid });
function restore(json) {
  const s = JSON.parse(json);
  ed.layers = s.layers;
  ed.auto = s.auto;
  ed.bg = s.bg;
  ed.rd = s.rd;
  ed.rm = s.rm;
  ed.grid = s.grid;
  ed.sel = ed.sel.filter((id) => cur()?.some((l) => l.id === id));
  if (ed.mode === 'photos') renderPhotos();
  else renderAll();
}
// 変更を確定して履歴に積む（edited：今の配置を「デザインした」ものにする）
function commit(edited = true) {
  if (edited && cur()) ed.auto[ed.variant] = false;
  const s = snapshot();
  if (ed.hist[ed.hist.length - 1] !== s) {
    ed.hist.push(s);
    if (ed.hist.length > 200) ed.hist.shift();
    ed.fut = [];
  }
}

const cur = () => ed.layers[ed.variant];
const layerById = (id) => cur()?.find((l) => l.id === id);
const selected = () => ed.sel.map(layerById).filter(Boolean);
const workView = () => ({ ...ed.work, card: { ...ed.work.card, bg: ed.bg, rd: ed.rd, rm: ed.rm } });

function setVariant(v) {
  ed.variant = v;
  ed.sel = [];
  ed.psel = null;
  for (const b of ed.r.variants.querySelectorAll('[data-v]')) {
    b.setAttribute('aria-pressed', String(b.dataset.v === v));
    b.querySelector('small').textContent = ed.mode === 'photos' ? (ed.grid[b.dataset.v]?.items ? `${ed.grid[b.dataset.v].cols} 列` : '自動') : boardOf(workView(), b.dataset.v).note;
  }
  if (ed.mode === 'photos') renderPhotos();
  else renderAll();
}

function renderAll() {
  renderBoard();
  renderLayers();
  renderProps();
}

function renderBoard() {
  const ab = boardOf(workView(), ed.variant);
  const st = ed.r.stage.getBoundingClientRect();
  const maxW = st.width - 64;
  const maxH = st.height - 96;
  ed.bw = Math.max(200, Math.min(maxW, (maxH * ab.w) / ab.h));
  ed.bh = (ed.bw * ab.h) / ab.w;
  Object.assign(ed.r.board.style, { width: `${ed.bw}px`, height: `${ed.bh}px` });
  const layers = cur();
  ed.r.empty.hidden = !!layers;
  ed.r.board.classList.toggle('is-ghost', !layers);
  ed.r.board.classList.toggle('is-preview', ed.preview);
  ed.r.previewBtn.setAttribute('aria-pressed', String(ed.preview));
  // スマホ用が無いときは、デスクトップ用を縮めた見え方を薄く出す
  const show = layers ?? ed.layers.d;
  const shownVariant = layers ? ed.variant : 'd';
  ed.r.card.innerHTML = cardHtml(workView(), shownVariant, { layers: show, static: !ed.preview });
  ed.r.card.classList.toggle('is-letterbox', !layers);
  if (ed.preview) for (const v of ed.r.card.querySelectorAll('video')) v.play().catch(() => {});
  loadFonts([show]);
  renderOverlay();
}

function boxCss(l) {
  return `left:${l.x}%;top:${l.y}%;width:${l.w}%;height:${l.h}%;transform:rotate(${l.r || 0}deg)`;
}

function renderOverlay() {
  if (ed.preview || !cur()) {
    ed.r.ov.innerHTML = '';
    return;
  }
  const sel = selected();
  const single = sel.length === 1 && !sel[0].locked;
  const handles = single ? ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((h) => `<i class="wke-h h-${h}" data-h="${h}"></i>`).join('') + '<i class="wke-h h-rot" data-h="rot"></i>' : '';
  const hover = ed.hover && !ed.sel.includes(ed.hover) ? layerById(ed.hover) : null;
  ed.r.ov.innerHTML =
    (hover ? `<div class="wke-hover" style="${boxCss(hover)}"></div>` : '') +
    sel.map((l) => `<div class="wke-sel${l.locked ? ' is-locked' : ''}" style="${boxCss(l)}">${single ? handles : ''}</div>`).join('') +
    ed.guides.map((g) => `<div class="wke-guide is-${g.axis}" style="${g.axis === 'x' ? `left:${g.at}%` : `top:${g.at}%`}"></div>`).join('') +
    (single && ed.drag ? `<div class="wke-readout" style="left:${sel[0].x + sel[0].w / 2}%;top:${sel[0].y + sel[0].h}%">${round(sel[0].x, 1)}, ${round(sel[0].y, 1)}　${round(sel[0].w, 1)} × ${round(sel[0].h, 1)}${sel[0].r ? `　${round(sel[0].r, 0)}°` : ''}</div>` : '');
}

function setHover(id) {
  if (ed.hover === id) return;
  ed.hover = id;
  renderOverlay();
  for (const row of ed.r.layers.querySelectorAll('.wke-row')) row.classList.toggle('is-hover', row.dataset.id === id);
}

// その位置にあるいちばん上のレイヤー（隠したもの・ロックしたものは除く）
function hit(x, y) {
  for (const el of document.elementsFromPoint(x, y)) {
    const node = el.closest?.('.wk-l');
    if (!node || !ed.r.card.contains(node)) continue;
    const l = layerById(node.dataset.id);
    if (l && !l.locked) return l;
  }
  return null;
}

function onBoardHover(e) {
  if (ed.drag || ed.preview || !cur()) return;
  if (e.target.closest('.wke-h')) return;
  setHover(hit(e.clientX, e.clientY)?.id ?? null);
}

function onBoardDown(e) {
  if (ed.preview || !cur() || e.button !== 0) return;
  e.preventDefault();
  document.activeElement?.blur?.();
  const handle = e.target.closest('.wke-h')?.dataset.h;
  const rect = ed.r.board.getBoundingClientRect();
  if (handle) {
    const l = selected()[0];
    ed.drag = {
      kind: handle === 'rot' ? 'rotate' : 'resize',
      h: handle,
      px: e.clientX,
      py: e.clientY,
      rect,
      l,
      s: { X: (l.x / 100) * ed.bw, Y: (l.y / 100) * ed.bh, W: (l.w / 100) * ed.bw, H: (l.h / 100) * ed.bh, r: l.r || 0 },
      moved: false,
    };
    return;
  }
  const l = hit(e.clientX, e.clientY);
  const multi = e.shiftKey || e.ctrlKey || e.metaKey; // Shift か Ctrl（Mac は ⌘）で複数選択
  if (!l) {
    if (multi) return;
    ed.sel = [];
    renderOverlay();
    renderLayers();
    renderProps();
    return;
  }
  const was = ed.sel.includes(l.id);
  if (multi) ed.sel = was ? ed.sel.filter((id) => id !== l.id) : [...ed.sel, l.id];
  else if (!was) ed.sel = [l.id];
  renderLayers();
  renderProps();
  if (multi && was) return renderOverlay(); // 外したものは動かさない
  // 選んであるものの 1 つを押したときは、まとめて動かせるように選択を残し、動かさずに離したらそれだけを選ぶ
  ed.drag = { kind: 'move', px: e.clientX, py: e.clientY, rect, starts: selected().map((s) => ({ l: s, x: s.x, y: s.y })), moved: false, only: !multi && was && ed.sel.length > 1 ? l.id : null };
  renderOverlay();
}

// 吸い付く先（作業面の端と中央、ほかのレイヤーの端と中央）
function snapLines(axis) {
  const out = [0, 50, 100];
  for (const l of cur()) {
    if (ed.sel.includes(l.id) || l.hidden || l.r) continue;
    if (axis === 'x') out.push(l.x, l.x + l.w / 2, l.x + l.w);
    else out.push(l.y, l.y + l.h / 2, l.y + l.h);
  }
  return out;
}
// moving：動いている辺や中央（%）。いちばん近い吸い付き先までのずれと、線の位置を返す
function snap(axis, moving, noSnap) {
  if (noSnap) return { d: 0 };
  const thr = (6 / (axis === 'x' ? ed.bw : ed.bh)) * 100;
  let best = null;
  for (const c of snapLines(axis)) {
    for (const m of moving) {
      const d = c - m;
      if (Math.abs(d) <= thr && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: c };
    }
  }
  return best ?? { d: 0 };
}

function onDragMove(e) {
  const g = ed.drag;
  if (!g) return;
  const dx = e.clientX - g.px;
  const dy = e.clientY - g.py;
  if (!g.moved && Math.hypot(dx, dy) < 3) return;
  g.moved = true;
  const noSnap = e.ctrlKey || e.metaKey;
  ed.guides = [];
  if (g.kind === 'move') {
    let mx = (dx / ed.bw) * 100;
    let my = (dy / ed.bh) * 100;
    const box = g.starts.reduce(
      (b, s) => ({ x0: Math.min(b.x0, s.x), y0: Math.min(b.y0, s.y), x1: Math.max(b.x1, s.x + s.l.w), y1: Math.max(b.y1, s.y + s.l.h) }),
      { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity },
    );
    if (e.shiftKey) Math.abs(mx) > Math.abs(my) ? (my = 0) : (mx = 0); // Shift：縦か横だけ
    const sx = snap('x', [box.x0 + mx, (box.x0 + box.x1) / 2 + mx, box.x1 + mx], noSnap);
    const sy = snap('y', [box.y0 + my, (box.y0 + box.y1) / 2 + my, box.y1 + my], noSnap);
    mx += sx.d;
    my += sy.d;
    if (sx.at != null) ed.guides.push({ axis: 'x', at: sx.at });
    if (sy.at != null) ed.guides.push({ axis: 'y', at: sy.at });
    for (const s of g.starts) {
      s.l.x = round(s.x + mx);
      s.l.y = round(s.y + my);
      updateDom(s.l);
    }
  } else if (g.kind === 'resize') {
    const { s, l, h } = g;
    const th = (s.r * Math.PI) / 180;
    const cos = Math.cos(th);
    const sin = Math.sin(th);
    const hx = h.includes('e') ? 1 : h.includes('w') ? -1 : 0;
    const hy = h.includes('s') ? 1 : h.includes('n') ? -1 : 0;
    const k = e.altKey ? 2 : 1;
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    let W = s.W + hx * lx * k;
    let H = s.H + hy * ly * k;
    if (e.shiftKey) {
      if (hx && hy) {
        const f = Math.max(W / s.W, H / s.H);
        W = s.W * f;
        H = s.H * f;
      } else if (hx) H = (s.H * W) / s.W;
      else W = (s.W * H) / s.H;
    }
    W = Math.max(4, W);
    H = Math.max(4, H);
    let cx = s.X + s.W / 2;
    let cy = s.Y + s.H / 2;
    if (!e.altKey) {
      const ox = (hx * (W - s.W)) / 2;
      const oy = (hy * (H - s.H)) / 2;
      cx += ox * cos - oy * sin;
      cy += ox * sin + oy * cos;
    }
    // 回転していなければ、動かしている辺を吸い付かせる
    if (!s.r && !noSnap && !e.altKey && !e.shiftKey) {
      if (hx) {
        const edge = ((cx + (hx * W) / 2) / ed.bw) * 100;
        const sx = snap('x', [edge], false);
        if (sx.at != null) {
          const dpx = (sx.d / 100) * ed.bw;
          W += hx * dpx;
          cx += dpx / 2;
          ed.guides.push({ axis: 'x', at: sx.at });
        }
      }
      if (hy) {
        const edge = ((cy + (hy * H) / 2) / ed.bh) * 100;
        const sy = snap('y', [edge], false);
        if (sy.at != null) {
          const dpx = (sy.d / 100) * ed.bh;
          H += hy * dpx;
          cy += dpx / 2;
          ed.guides.push({ axis: 'y', at: sy.at });
        }
      }
    }
    l.x = round(((cx - W / 2) / ed.bw) * 100);
    l.y = round(((cy - H / 2) / ed.bh) * 100);
    l.w = round((W / ed.bw) * 100);
    l.h = round((H / ed.bh) * 100);
    updateDom(l);
  } else if (g.kind === 'rotate') {
    const { l, s, rect } = g;
    const cx = rect.left + s.X + s.W / 2;
    const cy = rect.top + s.Y + s.H / 2;
    let a = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI + 90;
    if (a > 180) a -= 360;
    if (e.shiftKey) a = Math.round(a / 15) * 15;
    else for (const t of [-180, -90, 0, 90, 180]) if (Math.abs(a - t) < 3) a = t;
    l.r = round(a, 1);
    updateDom(l);
  }
  renderOverlay();
  syncGeometryInputs();
}

function onDragEnd() {
  const g = ed.drag;
  if (!g) return;
  ed.drag = null;
  ed.guides = [];
  if (!g.moved && g.only) {
    ed.sel = [g.only];
    renderLayers();
    renderProps();
  }
  renderOverlay();
  if (g.moved) {
    commit();
    renderLayers();
  }
}

// ドラッグ中は、そのレイヤーの位置だけ書き換える（全部を描き直すと重いので）
function updateDom(l) {
  const node = ed.r.card.querySelector(`[data-id="${CSS.escape(l.id)}"]`);
  if (!node) return;
  Object.assign(node.style, { left: `${l.x}%`, top: `${l.y}%`, width: `${l.w}%`, height: `${l.h}%`, transform: `rotate(${l.r || 0}deg)` });
}

function onKey(e) {
  if (ed.el?.hidden !== false || ed.mode === 'info') return;
  if (ed.mode === 'photos') {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z' && !e.target.closest?.('input, textarea')) {
      e.preventDefault();
      return command(e.shiftKey ? 'redo' : 'undo');
    }
    return onPhotoKey(e);
  }
  const typing = e.target.closest?.('input, textarea, select, [contenteditable]');
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') {
    if (typing) return;
    e.preventDefault();
    return command(e.shiftKey ? 'redo' : 'undo');
  }
  if (mod && e.key.toLowerCase() === 'y') {
    if (typing) return;
    e.preventDefault();
    return command('redo');
  }
  if (typing) return;
  if (e.key === 'Escape') {
    if (ed.sel.length) {
      ed.sel = [];
      renderAll();
    }
    return;
  }
  const sel = selected();
  if (mod && e.key.toLowerCase() === 'c' && sel.length) {
    ed.clip = clone(sel);
    return;
  }
  if (mod && e.key.toLowerCase() === 'v' && ed.clip && cur()) {
    e.preventDefault();
    return paste(ed.clip);
  }
  if (!sel.length) return;
  if (mod && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    return paste(clone(sel));
  }
  if (mod && (e.key === ']' || e.key === '[')) {
    e.preventDefault();
    return command(e.key === ']' ? (e.shiftKey ? 'front' : 'forward') : e.shiftKey ? 'back' : 'backward');
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    return command('delete');
  }
  const step = e.shiftKey ? 2 : 0.2;
  const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
  if (move) {
    e.preventDefault();
    for (const l of sel) {
      if (l.locked) continue;
      l.x = round(l.x + move[0]);
      l.y = round(l.y + move[1]);
      updateDom(l);
    }
    renderOverlay();
    syncGeometryInputs();
    clearTimeout(ed.nudgeTimer);
    ed.nudgeTimer = setTimeout(() => commit(), 400);
  }
}

function paste(list) {
  const layers = cur();
  const copies = list.map((l) => ({ ...clone(l), id: uid(), x: round(l.x + 2), y: round(l.y + 2), locked: false }));
  layers.push(...copies);
  ed.sel = copies.map((c) => c.id);
  commit();
  renderAll();
}

function newLayer(type) {
  const d = ed.variant === 'd';
  const w = ed.work;
  const firstRef = lines(w.streaming).length ? 'stream:0' : lines(w.videos).length ? 'video:0' : lines(w.links).length ? 'link:0' : '';
  const base = { id: uid(), type, name: '', r: 0, o: 1 };
  if (type === 'text') return { ...base, x: 20, y: 40, w: 60, h: d ? 14 : 10, text: 'テキスト', font: 'sans', size: d ? 4 : 8, weight: 700, color: '#ffffff', align: 'left', valign: 'top', lh: 1.3, ls: 0 };
  if (type === 'media') return { ...base, x: 30, y: 20, w: 40, h: 60, src: w.artwork ? 'artwork' : '', fit: 'cover', px: 50, py: 50, blur: 0, bright: 100, sat: 100, radius: 0 };
  if (type === 'button') return { ...base, x: d ? 41 : 30, y: 44, w: d ? 18 : 40, h: d ? 9 : 7, text: '', href: firstRef, font: 'sans', size: d ? 1.4 : 3.2, weight: 700, color: '#04101c', fill: '#bfe4ff', fa: 1, line: '', lineW: 0.12, radius: 50 };
  return { ...base, x: 0, y: 55, w: 100, h: 45, fill: '#000000', fill2: '#000000', a1: 0, a2: 0.8, angle: 180, radius: 0, line: '', lineW: 0 };
}

function command(cmd) {
  const layers = cur();
  const sel = selected();
  if (cmd === 'done') return closeEditor(true);
  if (cmd === 'cancel') {
    if (editorChanged() && !confirm('この画面での変更を捨てますか？')) return;
    return closeEditor(false);
  }
  if (cmd === 'undo' && ed.hist.length > 1) {
    ed.fut.push(ed.hist.pop());
    return restore(ed.hist[ed.hist.length - 1]);
  }
  if (cmd === 'redo' && ed.fut.length) {
    const s = ed.fut.pop();
    ed.hist.push(s);
    return restore(s);
  }
  if (cmd === 'preview') {
    ed.preview = !ed.preview;
    return renderBoard();
  }
  if (cmd === 'template') {
    const t = ed.r.template.value;
    if (!ed.auto[ed.variant] && layers && !confirm('いまの配置を、テンプレートの形に置き換えますか？（Ctrl+Z で戻せます）')) return;
    ed.layers[ed.variant] = templateLayers(t, workView(), ed.variant);
    ed.work.card.template = t;
    ed.sel = [];
    commit();
    return renderAll();
  }
  if (cmd === 'm-from-d' || cmd === 'm-from-template') {
    // デスクトップ用を写すときは、スマホの縦横比に合わせて置き直す
    ed.layers.m = cmd === 'm-from-d' ? refit(clone(ed.layers.d).map((l) => ({ ...l, id: uid() })), boardOf(workView(), 'd'), boardOf(workView(), 'm')) : templateLayers(ed.r.template.value, workView(), 'm');
    commit();
    return renderAll();
  }
  if (cmd === 'm-clear') {
    if (!confirm('スマホ用の配置を消して、デスクトップ用を縮めて出すようにしますか？')) return;
    ed.layers.m = null;
    ed.auto.m = true;
    ed.sel = [];
    commit(false);
    return renderAll();
  }
  if (!layers) return;
  if (cmd.startsWith('add-')) {
    const l = newLayer(cmd.slice(4));
    layers.push(l);
    ed.sel = [l.id];
    commit();
    renderAll();
    if (l.type === 'text') ed.r.props.querySelector('[data-p="text"]')?.select();
    return;
  }
  if (!sel.length) return;
  if (cmd === 'delete') {
    ed.layers[ed.variant] = layers.filter((l) => !ed.sel.includes(l.id));
    ed.sel = [];
  }
  if (cmd === 'duplicate') return paste(clone(sel));
  // 重なり順（配列の後ろほど前面）
  if (['front', 'back', 'forward', 'backward'].includes(cmd)) {
    const ids = new Set(ed.sel);
    const picked = layers.filter((l) => ids.has(l.id));
    const rest = layers.filter((l) => !ids.has(l.id));
    if (cmd === 'front') ed.layers[ed.variant] = [...rest, ...picked];
    if (cmd === 'back') ed.layers[ed.variant] = [...picked, ...rest];
    if (cmd === 'forward' || cmd === 'backward') {
      const arr = [...layers];
      const order = cmd === 'forward' ? [...arr.keys()].reverse() : [...arr.keys()];
      for (const i of order) {
        if (!ids.has(arr[i].id)) continue;
        const j = cmd === 'forward' ? i + 1 : i - 1;
        if (j < 0 || j >= arr.length || ids.has(arr[j].id)) continue;
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      ed.layers[ed.variant] = arr;
    }
  }
  // 揃える（1 つなら作業面に、複数なら選んだものの外枠に）
  const al = cmd.match(/^align-(left|hcenter|right|top|vcenter|bottom)$/)?.[1];
  if (al) {
    const box =
      sel.length === 1
        ? { x0: 0, y0: 0, x1: 100, y1: 100 }
        : sel.reduce((b, l) => ({ x0: Math.min(b.x0, l.x), y0: Math.min(b.y0, l.y), x1: Math.max(b.x1, l.x + l.w), y1: Math.max(b.y1, l.y + l.h) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
    for (const l of sel) {
      if (al === 'left') l.x = box.x0;
      if (al === 'hcenter') l.x = round((box.x0 + box.x1) / 2 - l.w / 2);
      if (al === 'right') l.x = round(box.x1 - l.w);
      if (al === 'top') l.y = box.y0;
      if (al === 'vcenter') l.y = round((box.y0 + box.y1) / 2 - l.h / 2);
      if (al === 'bottom') l.y = round(box.y1 - l.h);
    }
  }
  if (cmd === 'fill') for (const l of sel) Object.assign(l, { x: 0, y: 0, w: 100, h: 100, r: 0 });
  if (cmd === 'fit-image') return fitImage(sel[0]);
  commit();
  renderAll();
}

// 画像の縦横比に枠を合わせる（幅はそのまま）
function fitImage(l) {
  const img = ed.r.card.querySelector(`[data-id="${CSS.escape(l.id)}"] img`);
  if (!img?.naturalWidth) return;
  const hPx = ((l.w / 100) * ed.bw * img.naturalHeight) / img.naturalWidth;
  l.h = round((hPx / ed.bh) * 100);
  commit();
  renderAll();
}

// ---------- レイヤーの一覧 ----------

function layerLabel(l) {
  if (l.name) return l.name;
  if (l.type === 'text' || l.type === 'button') return bindText(l.text, ed.work).slice(0, 24) || TYPE_NAME[l.type];
  return TYPE_NAME[l.type];
}

function renderLayers() {
  const layers = cur();
  if (!layers) {
    ed.r.layers.innerHTML = '<p class="wke-muted">スマホ用の配置はまだありません</p>';
    return;
  }
  ed.r.layers.innerHTML = [...layers]
    .reverse()
    .map(
      (l) => `<div class="wke-row${ed.sel.includes(l.id) ? ' is-sel' : ''}${l.hidden ? ' is-hidden' : ''}" data-id="${esc(l.id)}" draggable="true">
        <span class="wke-ico">${TYPE_ICON[l.type]}</span><span class="wke-nm">${esc(layerLabel(l))}</span>
        <button type="button" data-row="lock" title="ロック（キャンバスで選べなくする）" aria-pressed="${!!l.locked}">${l.locked ? '■' : '□'}</button>
        <button type="button" data-row="eye" title="表示 / 非表示" aria-pressed="${!l.hidden}">${l.hidden ? '○' : '◉'}</button>
      </div>`,
    )
    .join('') + (ed.variant === 'm' ? '<button type="button" class="wke-small danger" data-cmd="m-clear">スマホ用を消す（デスクトップを縮めて出す）</button>' : '');
}

function bindLayersPanel() {
  const box = ed.r.layers;
  box.addEventListener('click', (e) => {
    const row = e.target.closest('.wke-row');
    if (!row) return;
    const l = layerById(row.dataset.id);
    const act = e.target.closest('[data-row]')?.dataset.row;
    if (act === 'eye') {
      l.hidden = !l.hidden;
      commit();
      ed.sel = ed.sel.filter((id) => id !== l.id || !l.hidden);
      return renderAll();
    }
    if (act === 'lock') {
      l.locked = !l.locked;
      commit();
      return renderAll();
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey) ed.sel = ed.sel.includes(l.id) ? ed.sel.filter((id) => id !== l.id) : [...ed.sel, l.id];
    else ed.sel = [l.id];
    renderAll();
  });
  box.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.wke-row');
    if (!row) return;
    const l = layerById(row.dataset.id);
    const name = prompt('レイヤーの名前', layerLabel(l));
    if (name == null) return;
    l.name = name.trim();
    commit(false);
    renderLayers();
  });
  box.addEventListener('pointerover', (e) => setHover(e.target.closest('.wke-row')?.dataset.id ?? null));
  box.addEventListener('pointerleave', () => setHover(null));
  // ドラッグで重なり順を入れ替える（一覧は上ほど前面）
  let dragId = null;
  box.addEventListener('dragstart', (e) => {
    dragId = e.target.closest('.wke-row')?.dataset.id;
    e.dataTransfer.effectAllowed = 'move';
  });
  box.addEventListener('dragover', (e) => {
    const row = e.target.closest('.wke-row');
    if (!row || !dragId) return;
    e.preventDefault();
    const after = e.clientY > row.getBoundingClientRect().top + row.offsetHeight / 2;
    for (const r of box.querySelectorAll('.wke-row')) r.classList.remove('drop-before', 'drop-after');
    row.classList.add(after ? 'drop-after' : 'drop-before');
  });
  box.addEventListener('drop', (e) => {
    const row = e.target.closest('.wke-row');
    if (!row || !dragId) return;
    e.preventDefault();
    const after = row.classList.contains('drop-after');
    const display = [...cur()].reverse();
    const moving = display.find((l) => l.id === dragId);
    const rest = display.filter((l) => l.id !== dragId);
    let at = rest.findIndex((l) => l.id === row.dataset.id);
    if (at < 0) return;
    if (after) at++;
    rest.splice(at, 0, moving);
    ed.layers[ed.variant] = rest.reverse();
    dragId = null;
    commit();
    renderAll();
  });
  box.addEventListener('dragend', () => {
    dragId = null;
    for (const r of box.querySelectorAll('.wke-row')) r.classList.remove('drop-before', 'drop-after');
  });
}

// ---------- 項目（右の欄） ----------

const P = {
  num: (label, key, { step = 0.1, min, max, unit = '' } = {}) =>
    `<div class="wke-p"><label>${label}</label><div class="wke-num"><input type="number" data-p="${key}" data-kind="num" step="${step}"${min != null ? ` min="${min}"` : ''}${max != null ? ` max="${max}"` : ''} />${unit ? `<span>${unit}</span>` : ''}</div></div>`,
  range: (label, key, min, max, step = 1, unit = '') =>
    `<div class="wke-p is-range"><label>${label}<output data-out="${key}"></output>${unit}</label><input type="range" data-p="${key}" data-kind="num" min="${min}" max="${max}" step="${step}" /></div>`,
  color: (label, key) => `<div class="wke-p"><label>${label}</label><div class="wke-color"><input type="color" data-p="${key}" data-kind="color" /><input data-p="${key}" data-kind="hex" maxlength="7" /></div></div>`,
  select: (label, key, options) => `<div class="wke-p"><label>${label}</label><select data-p="${key}" data-kind="text">${options.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('')}</select></div>`,
  check: (label, key) => `<label class="wke-check"><input type="checkbox" data-p="${key}" data-kind="check" /> ${label}</label>`,
  seg: (key, options) => `<div class="wke-seg is-small" data-seg="${key}">${options.map(([v, t, title]) => `<button type="button" data-val="${v}" title="${esc(title ?? v)}">${t}</button>`).join('')}</div>`,
  head: (t) => `<div class="wke-sub">${t}</div>`,
};

const WEIGHTS = [
  ['300', 'Light 300'],
  ['400', 'Regular 400'],
  ['500', 'Medium 500'],
  ['700', 'Bold 700'],
  ['800', 'ExtraBold 800'],
  ['900', 'Black 900'],
];

function srcOptions() {
  const w = ed.work;
  return [
    ['artwork', `ジャケット・メイン画像${w.artwork ? '' : '（未設定）'}`],
    ['loop', `背景のループ動画${w.loop?.src ? '' : '（未設定）'}`],
    ...(w.gallery ?? []).map((g, i) => [`gallery:${i}`, `写真 ${i + 1}${g.alt ? `：${g.alt.slice(0, 16)}` : ''}`]),
    ['custom', 'URL を直接 / ここだけの画像'],
  ];
}
function imgOptions() {
  const w = ed.work;
  return [
    ['', 'なし（文字のボタン）'],
    ['artwork', `ジャケット・メイン画像${w.artwork ? '' : '（未設定）'}`],
    ...(w.gallery ?? []).map((g, i) => [`gallery:${i}`, `写真 ${i + 1}${g.alt ? `：${g.alt.slice(0, 16)}` : ''}`]),
    ['custom', 'ここだけの画像（アップロード・Media・URL）'],
  ];
}
function hrefOptions() {
  const w = ed.work;
  const list = (kind, text, name) => lines(text).map((it, i) => [`${kind}:${i}`, `${name}：${it.label || it.url}`]);
  return [['', 'なし'], ...list('stream', w.streaming, '配信'), ...list('video', w.videos, '動画'), ...list('link', w.links, '遷移'), ['custom', 'URL を直接']];
}

function renderProps() {
  const sel = selected();
  const box = ed.r.props;
  if (!cur()) {
    ed.r.propsHead.textContent = 'Mobile';
    box.innerHTML = '<p class="wke-muted">「デスクトップ用をコピーして作る」か「テンプレートから作る」で始めます。</p>';
    return;
  }
  if (!sel.length) {
    ed.r.propsHead.textContent = 'Card';
    box.innerHTML = `${P.select(`このカードの縦横比（${ARTBOARDS[ed.variant].label}）`, 'card.ratio', [...RATIOS[ed.variant].map((r) => [r, r]), ['custom', '自由な値']])}
      <div class="wke-p"><label>横 : 縦（自由な値。例 1.85 : 1、1200 : 500）</label><div class="wke-ratio"><input type="number" data-p="card.rw" data-kind="num" min="0.1" step="0.01" /><span>:</span><input type="number" data-p="card.rh" data-kind="num" min="0.1" step="0.01" /></div></div>
      <p class="wke-muted">縦横比を変えると、レイヤーは見た目の大きさのまま置き直します（背景のように上から下まで覆うものは全体を覆ったまま。入りきらなければ全体を少し縮めます）。</p>
      ${P.color('カードの下地の色', 'card.bg')}
      <p class="wke-muted">${ed.auto[ed.variant] ? 'いまはテンプレートの形です。どこかを動かすと、この作品だけのデザインになります。' : 'この作品だけのデザインです。'}
      テキストの <code>{title}</code> などは作品の項目に置き換わります：<br />${Object.entries(BINDINGS).map(([k, v]) => `<code>${k}</code> ${v}`).join('<br />')}</p>`;
    return fillProps();
  }
  if (sel.length > 1) {
    ed.r.propsHead.textContent = `${sel.length} layers`;
    box.innerHTML = `${P.head('揃える（選んだものの外枠に）')}${alignTools()}${P.head('重なり')}${arrangeTools()}<div class="wke-actions"><button type="button" data-cmd="duplicate">複製</button><button type="button" class="danger" data-cmd="delete">削除</button></div>`;
    return;
  }
  const l = sel[0];
  ed.r.propsHead.textContent = TYPE_NAME[l.type];
  let html = `<div class="wke-p"><label>名前（一覧で見分けるため）</label><input data-p="name" data-kind="text" placeholder="${esc(layerLabel({ ...l, name: '' }))}" /></div>`;
  if (l.type === 'text') {
    html += `<div class="wke-p"><label>文字（改行もそのまま）</label><textarea data-p="text" data-kind="text" rows="3"></textarea><div class="wke-chips">${Object.keys(BINDINGS).map((k) => `<button type="button" data-ins="${k}" title="${BINDINGS[k]}">${k}</button>`).join('')}</div></div>`;
  }
  if (l.type === 'button') {
    html += `${P.select('行き先', 'href', hrefOptions())}<div class="wke-p" data-show="href-custom"><label>URL</label><input data-p="hrefUrl" data-kind="text" placeholder="https://..." /></div>
      <div class="wke-p"><label>ボタンの文字（空なら行き先の名前）</label><input data-p="text" data-kind="text" /></div>
      ${P.head('画像のボタン')}${P.select('ボタンにする画像', 'img', imgOptions())}
      <div class="wke-p" data-show="img-custom"><label>画像</label><div class="wke-row-in"><input data-p="imgUrl" data-kind="text" placeholder="https://..." /><button type="button" data-upload="img" class="pick">⬆ 選ぶ</button></div></div>
      <div data-show="img-on">${P.seg('imgFit', [['contain', '全体を収める'], ['cover', '切り取って埋める']])}<div class="wke-checks">${P.check('画像の上に文字も出す', 'imgText')}</div>
      <p class="wke-muted">画像だけのボタンでも、読み上げにはボタンの文字（空なら行き先の名前）を使います。下の「ボタンの形」の塗りや枠は画像の下に敷かれます。</p></div>`;
  }
  if (l.type === 'media') {
    html += `${P.select('画像・動画', 'src', srcOptions())}<div class="wke-p" data-show="src-custom"><label>URL</label><div class="wke-row-in"><input data-p="srcUrl" data-kind="text" placeholder="https://..." /><button type="button" data-upload class="pick">⬆ 選ぶ</button></div></div>
      ${P.seg('fit', [['cover', '切り取って埋める'], ['contain', '全体を収める']])}
      ${P.range('横の位置', 'px', 0, 100, 1, '%')}${P.range('縦の位置', 'py', 0, 100, 1, '%')}
      ${P.range('ぼかし', 'blur', 0, 10, 0.1)}${P.range('明るさ', 'bright', 0, 200, 1, '%')}${P.range('彩度', 'sat', 0, 200, 1, '%')}${P.range('角の丸み', 'radius', 0, 20, 0.1)}
      <div class="wke-actions"><button type="button" data-cmd="fit-image">枠を画像の縦横比に</button><button type="button" data-cmd="fill">カードいっぱいに</button></div>`;
  }
  if (l.type === 'text' || l.type === 'button') {
    html += `${P.head('書体')}${P.select('書体', 'font', Object.entries(FONTS).map(([k, f]) => [k, f.label]))}
      <div class="wke-two">${P.num('大きさ（カード幅の %）', 'size', { step: 0.05, min: 0.2 })}${P.select('太さ', 'weight', WEIGHTS)}</div>
      ${P.color(l.type === 'button' ? '文字の色' : '色', 'color')}
      ${l.type === 'text' ? `${P.seg('align', [['left', '左'], ['center', '中'], ['right', '右'], ['justify', '均']])}${P.seg('valign', [['top', '上'], ['middle', '中'], ['bottom', '下']])}` : ''}
      <div class="wke-two">${P.num('字間（em）', 'ls', { step: 0.01 })}${l.type === 'text' ? P.num('行間', 'lh', { step: 0.05, min: 0.6 }) : '<div></div>'}</div>
      ${P.range('光（グロー）', 'glow', 0, 1, 0.05)}
      <div class="wke-checks">${P.check('斜体', 'italic')}${P.check('大文字にする', 'upper')}</div>`;
  }
  if (l.type === 'button') {
    html += `${P.head('ボタンの形')}${P.color('塗り', 'fill')}${P.range('塗りの濃さ', 'fa', 0, 1, 0.05)}${P.color('枠の色', 'line')}${P.range('枠の太さ', 'lineW', 0, 1, 0.02)}${P.range('角の丸み', 'radius', 0, 50, 0.5)}`;
  }
  if (l.type === 'shape') {
    html += `${P.color('色 1', 'fill')}${P.range('色 1 の濃さ', 'a1', 0, 1, 0.01)}${P.check('グラデーションにする', 'grad')}
      <div data-show="grad">${P.color('色 2', 'fill2')}${P.range('色 2 の濃さ', 'a2', 0, 1, 0.01)}${P.range('向き', 'angle', 0, 360, 1, '°')}</div>
      ${P.range('角の丸み', 'radius', 0, 50, 0.5)}${P.color('枠の色', 'line')}${P.range('枠の太さ', 'lineW', 0, 2, 0.02)}`;
  }
  html += `${P.head('配置（%）')}<div class="wke-two">${P.num('X', 'x')}${P.num('Y', 'y')}</div><div class="wke-two">${P.num('幅', 'w', { min: 0.1 })}${P.num('高さ', 'h', { min: 0.1 })}</div>
    <div class="wke-two">${P.num('回転', 'r', { step: 1, unit: '°' })}<div></div></div>
    ${P.range('不透明度', 'o', 0, 1, 0.01)}${P.select('重ね方（ブレンド）', 'blend', BLENDS.map((b) => [b, b]))}
    ${P.head('揃える（カードに）')}${alignTools()}${P.head('重なり')}${arrangeTools()}
    <div class="wke-actions"><button type="button" data-cmd="duplicate">複製</button><button type="button" class="danger" data-cmd="delete">削除</button></div>`;
  box.innerHTML = html;
  fillProps();
}

const alignTools = () =>
  `<div class="wke-seg is-small">${[
    ['left', '⇤', '左'],
    ['hcenter', '↔', '左右の中央'],
    ['right', '⇥', '右'],
    ['top', '⤒', '上'],
    ['vcenter', '↕', '上下の中央'],
    ['bottom', '⤓', '下'],
  ]
    .map(([k, t, title]) => `<button type="button" data-cmd="align-${k}" title="${title}">${t}</button>`)
    .join('')}</div>`;
const arrangeTools = () =>
  `<div class="wke-seg is-small"><button type="button" data-cmd="front" title="最前面（Ctrl+Shift+]）">最前面</button><button type="button" data-cmd="forward" title="前面へ（Ctrl+]）">前へ</button><button type="button" data-cmd="backward" title="背面へ（Ctrl+[）">後ろへ</button><button type="button" data-cmd="back" title="最背面（Ctrl+Shift+[）">最背面</button></div>`;

// 項目の値を入れる
function propValue(l, key) {
  if (key === 'card.bg') return ed.bg || '#05070d';
  if (key === 'card.ratio') {
    const r = ed.variant === 'm' ? ed.rm : ed.rd;
    return RATIOS[ed.variant].includes(r) ? r : 'custom';
  }
  if (key === 'card.rw' || key === 'card.rh') {
    const b = boardOf(workView(), ed.variant);
    return key === 'card.rw' ? b.w : b.h;
  }
  if (key === 'src') return /^(artwork|loop|gallery:\d+)$/.test(l.src ?? '') ? l.src : 'custom';
  if (key === 'srcUrl') return /^(artwork|loop|gallery:\d+)$/.test(l.src ?? '') ? '' : l.src;
  if (key === 'img') return !l.img ? '' : /^(artwork|gallery:\d+)$/.test(l.img) ? l.img : 'custom';
  if (key === 'imgUrl') return /^(artwork|gallery:\d+)$/.test(l.img ?? '') ? '' : l.img || '';
  if (key === 'href') return !l.href || /^(link|stream|video):\d+$/.test(l.href) ? l.href || '' : 'custom';
  if (key === 'hrefUrl') return /^https?:/.test(l.href ?? '') ? l.href : '';
  if (key === 'grad') return !!l.fill2;
  if (key === 'blend') return l.blend || 'normal';
  const defaults = { o: 1, r: 0, bright: 100, sat: 100, px: 50, py: 50, a1: 1, a2: 1, fa: 1, lh: 1.4, lineW: 0, angle: 180 };
  return l[key] ?? defaults[key] ?? '';
}

function fillProps() {
  const l = selected()[0] ?? {};
  const box = ed.r.props;
  for (const input of box.querySelectorAll('[data-p]')) {
    if (input === document.activeElement && input.dataset.p.startsWith('card.r')) continue;
    const v = propValue(l, input.dataset.p);
    if (input.type === 'checkbox') input.checked = !!v;
    else if (input.type === 'color') input.value = /^#[0-9a-f]{6}$/i.test(v) ? v : '#000000';
    else input.value = v ?? '';
  }
  for (const out of box.querySelectorAll('[data-out]')) out.textContent = ` ${round(Number(propValue(l, out.dataset.out)) || 0, 2)}`;
  for (const seg of box.querySelectorAll('[data-seg]')) {
    const v = l[seg.dataset.seg] ?? { fit: 'cover', align: 'left', valign: 'top', imgFit: 'contain' }[seg.dataset.seg];
    for (const b of seg.querySelectorAll('[data-val]')) b.setAttribute('aria-pressed', String(b.dataset.val === v));
  }
  const show = (k, on) => box.querySelectorAll(`[data-show="${k}"]`).forEach((n) => (n.hidden = !on));
  show('src-custom', propValue(l, 'src') === 'custom');
  show('href-custom', propValue(l, 'href') === 'custom');
  show('grad', !!l.fill2);
  show('img-custom', propValue(l, 'img') === 'custom');
  show('img-on', !!l.img);
}

function syncGeometryInputs() {
  const l = selected()[0];
  if (!l || selected().length !== 1) return;
  for (const k of ['x', 'y', 'w', 'h', 'r']) {
    const input = ed.r.props.querySelector(`[data-p="${k}"]`);
    if (input && document.activeElement !== input) input.value = round(l[k] ?? 0);
  }
}

function bindProps() {
  const box = ed.r.props;
  const apply = (e, final) => {
    const input = e.target.closest('[data-p]');
    if (!input) return;
    const key = input.dataset.p;
    const kind = input.dataset.kind;
    let v = kind === 'check' ? input.checked : input.value;
    if (kind === 'num') {
      v = Number(v);
      if (!Number.isFinite(v)) return;
    }
    if (kind === 'hex') {
      if (!/^#[0-9a-f]{6}$/i.test(v)) return;
      v = v.toLowerCase();
    }
    if (key === 'card.bg') {
      ed.bg = v;
    } else if (key === 'card.ratio' || key === 'card.rw' || key === 'card.rh') {
      // 自由な値は、入力を終えたとき（change）に当てる
      if (key === 'card.ratio' && v === 'custom') return;
      if (key !== 'card.ratio' && !final) return;
      const rw = Number(box.querySelector('[data-p="card.rw"]').value);
      const rh = Number(box.querySelector('[data-p="card.rh"]').value);
      const r = key === 'card.ratio' ? parseRatio(v) : parseRatio(`${Math.round(rw * 1000) / 1000}:${Math.round(rh * 1000) / 1000}`);
      if (!r) {
        ctx.status('縦横比は、横÷縦が 0.2〜5 の間にしてください', 'error');
        input.value = propValue({}, key);
        return fillProps();
      }
      // レイヤーは本当の大きさのまま置き直す（テンプレートのままなら、新しい縦横比で組み直す）
      const before = boardOf(workView(), ed.variant);
      ed[ed.variant === 'm' ? 'rm' : 'rd'] = r.text;
      if (ed.auto[ed.variant] && ed.layers[ed.variant]) ed.layers[ed.variant] = templateLayers(ed.work.card.template || defaultTemplate(ed.work), workView(), ed.variant);
      else if (ed.layers[ed.variant]) ed.layers[ed.variant] = refit(ed.layers[ed.variant], before, boardOf(workView(), ed.variant));
      if (ed.variant === 'd' && ed.auto.m && ed.auto.d && ed.layers.m) ed.layers.m = templateLayers(ed.work.card.template || defaultTemplate(ed.work), workView(), 'm');
      // 欄は作り直さない（横を入れて縦へ移ったとき、入力が途切れないように）
      for (const b of ed.r.variants.querySelectorAll('[data-v]')) b.querySelector('small').textContent = boardOf(workView(), b.dataset.v).note;
      renderBoard();
      fillProps();
      commit(false);
      return;
    } else {
      const l = selected()[0];
      if (!l) return;
      if (key === 'src') {
        if (v === 'custom') l.src = /^https?:/.test(l.src) ? l.src : '';
        else l.src = v;
      } else if (key === 'srcUrl') l.src = v.trim();
      else if (key === 'img') {
        if (v === 'custom') {
          if (final) pickButtonImage(l, input);
          return;
        }
        setButtonImage(l, v);
      } else if (key === 'imgUrl') setButtonImage(l, v.trim());
      else if (key === 'href') l.href = v === 'custom' ? (/^https?:/.test(l.href) ? l.href : '') : v;
      else if (key === 'hrefUrl') l.href = v.trim();
      else if (key === 'grad') {
        l.fill2 = v ? l.fill || '#000000' : '';
        if (v && l.a2 == null) l.a2 = 0;
      } else if (key === 'blend') l.blend = v === 'normal' ? undefined : v;
      else l[key] = v;
    }
    // 色の 2 つの入力（色の見本と #rrggbb）をそろえる
    if (kind === 'color' || kind === 'hex') for (const twin of box.querySelectorAll(`[data-p="${key}"]`)) if (twin !== input) twin.value = v;
    const out = box.querySelector(`[data-out="${key}"]`);
    if (out) out.textContent = ` ${round(Number(v) || 0, 2)}`;
    renderBoard();
    if (['src', 'href', 'grad', 'img'].includes(key)) fillProps();
    if (key === 'name' || key === 'text') renderLayers();
    if (final) commit(key !== 'name');
  };
  box.addEventListener('input', (e) => apply(e, false));
  box.addEventListener('change', (e) => apply(e, true));
  box.addEventListener('click', async (e) => {
    const seg = e.target.closest('[data-seg] [data-val]');
    if (seg) {
      const key = seg.closest('[data-seg]').dataset.seg;
      for (const l of selected()) l[key] = seg.dataset.val;
      commit();
      renderBoard();
      return fillProps();
    }
    const ins = e.target.closest('[data-ins]');
    if (ins) {
      const ta = box.querySelector('textarea[data-p="text"]');
      const at = ta.selectionStart ?? ta.value.length;
      ta.value = ta.value.slice(0, at) + ins.dataset.ins + ta.value.slice(ta.selectionEnd ?? at);
      ta.dispatchEvent(new Event('change', { bubbles: true }));
      ta.focus();
      return;
    }
    if (e.target.closest('[data-upload="img"]')) {
      const l = selected()[0];
      if (l) pickButtonImage(l);
      return;
    }
    if (e.target.closest('[data-upload]')) {
      const [it] = await pickMedia({ kind: 'any' });
      const url = it?.url;
      const l = selected()[0];
      if (url && l) {
        l.src = url;
        commit();
        renderAll();
      }
    }
  });
}

// 画像をボタンにする。はじめて画像にするときは、塗りと枠を消して画像だけが見えるようにする
function setButtonImage(l, img) {
  if (img && !l.img) Object.assign(l, { fa: 0, line: '', lineW: 0 });
  if (!img && l.img) Object.assign(l, { fa: 1, lineW: 0.12 });
  l.img = img || undefined;
}
async function pickButtonImage(l, select) {
  const [it] = await pickMedia({ kind: 'image', title: 'ボタンにする画像を選ぶ' });
  if (it) {
    setButtonImage(l, it.url);
    commit();
    renderBoard();
  }
  fillProps();
  if (select) select.value = propValue(l, 'img');
}

// ---------- 写真の配置（マス目の上で、どのマスをどの写真で埋めるかを決める） ----------
//   左の一覧で写真を選び、マス目をドラッグして埋めるマスを決める（選んだ写真がそのマスに入る）
//   置いた写真はドラッグで動かし、右下のつまみで何マスぶんかを変える。Delete で外す（外した写真は空いたマスに自動で入る）

const photosOf = () => (ed.work.gallery ?? []).filter((g) => g.src);
const gridOf = () => ed.grid[ed.variant];
const placedOf = (src) => gridOf()?.items.find((it) => it.src === src);

function renderPhotos() {
  for (const b of ed.r.variants.querySelectorAll('[data-v]')) b.querySelector('small').textContent = ed.grid[b.dataset.v]?.items ? `${ed.grid[b.dataset.v].cols} 列` : '自動';
  renderPhotoList();
  renderPhotoCanvas();
  renderPhotoProps();
}

function renderPhotoList() {
  const L = gridOf();
  const list = photosOf();
  ed.r.pList.innerHTML = list.length
    ? list
        .map((g, i) => {
          const on = L?.items && placedOf(g.src);
          return `<div class="wkp-row${ed.psel === g.src ? ' is-sel' : ''}" data-src="${esc(g.src)}">
            <span class="wkp-thumb" style="background-image:url('${esc(g.src).replace(/'/g, '%27')}')"></span>
            <span class="wkp-nm">${esc(g.alt || `写真 ${i + 1}`)}</span>
            <span class="wkp-state${on ? ' is-on' : ''}">${on ? `${on.w}×${on.h}` : '自動'}</span>
          </div>`;
        })
        .join('')
    : '<p class="wke-muted">写真がまだありません。「① 作品の情報」で写真を追加してください。</p>';
}

// マス目の大きさ（px）。PC はステージの幅、スマホは 390px の幅で見せる
function photoMetrics(L) {
  const st = ed.r.pStage.getBoundingClientRect();
  const W = ed.variant === 'm' ? Math.min(390, st.width - 48) : Math.min(960, st.width - 48);
  const gap = L.gap;
  const cell = (W - gap * (L.cols - 1)) / L.cols;
  return { W, gap, cell, step: cell + gap };
}

function renderPhotoCanvas() {
  const canvas = ed.r.pCanvas;
  const list = photosOf();
  const L = gridOf();
  ed.r.pEmpty.hidden = !!L?.items || !list.length;
  if (!list.length) {
    canvas.innerHTML = '';
    return;
  }
  // 自動の並びのときは、その並びを薄く見せる
  const show = L?.items ? L : autoGrid(workView(), ed.variant);
  const m = photoMetrics(show);
  const bySrc = new Map(list.map((g) => [g.src, g]));
  const placed = show.items.filter((it) => bySrc.has(it.src));
  // 配置していない写真は、空いたマスに自動で入る（サイトと同じ）
  const rest = packGrid(
    list.filter((g) => !placed.some((it) => it.src === g.src)).map((g) => ({ src: g.src, w: 1, h: 1 })),
    show.cols,
    placed,
  );
  const rows = Math.max(3, ...[...placed, ...rest].map((it) => it.r + it.h - 1)) + 2;
  // 重なり
  const count = new Map();
  for (const it of placed) for (let y = it.r; y < it.r + it.h; y++) for (let x = it.c; x < it.c + it.w; x++) count.set(`${x},${y}`, (count.get(`${x},${y}`) ?? 0) + 1);
  const overlap = (it) => {
    for (let y = it.r; y < it.r + it.h; y++) for (let x = it.c; x < it.c + it.w; x++) if (count.get(`${x},${y}`) > 1) return true;
    return false;
  };
  const box = (it) => `left:${(it.c - 1) * m.step}px;top:${(it.r - 1) * m.step}px;width:${it.w * m.step - m.gap}px;height:${it.h * m.step - m.gap}px`;
  let html = '';
  for (let r = 1; r <= rows; r++) for (let c = 1; c <= show.cols; c++) html += `<i class="wkp-cell" data-c="${c}" data-r="${r}" style="${box({ c, r, w: 1, h: 1 })}"></i>`;
  html += placed
    .map(
      (it) => `<div class="wkp-tile${ed.psel === it.src ? ' is-sel' : ''}${overlap(it) ? ' is-overlap' : ''}" data-src="${esc(it.src)}" style="${box(it)}">
        <img src="${esc(it.src)}" alt="" draggable="false" style="object-position:${it.px ?? 50}% ${it.py ?? 50}%" />
        <span class="wkp-size">${it.w}×${it.h}</span><i class="wkp-h" data-h="1"></i>
      </div>`,
    )
    .join('');
  html += rest.map((it) => `<div class="wkp-tile is-auto" data-src="${esc(it.src)}" data-auto="1" style="${box(it)}"><img src="${esc(it.src)}" alt="" draggable="false" /><span class="wkp-size">自動</span></div>`).join('');
  if (ed.pdrag?.kind === 'paint') html += `<div class="wkp-paint" style="${box(paintRect())}"></div>`;
  canvas.innerHTML = html;
  canvas.classList.toggle('is-auto', !L?.items);
  Object.assign(canvas.style, { width: `${m.W}px`, height: `${rows * m.step - m.gap}px` });
}

function renderPhotoProps() {
  const box = ed.r.pProps;
  const L = gridOf();
  const word = ed.variant === 'm' ? 'スマホ' : 'PC';
  if (!L?.items) {
    ed.r.pHead.textContent = `${word} / 自動`;
    box.innerHTML = `<p class="wke-muted">いまは自動の並びです（写真の縦横比から大きさを決めて、すき間なく詰めます）。</p>
      <div class="wke-actions is-col">
        <button type="button" class="primary" data-pcmd="from-auto">この並びから自由に配置する</button>
        <button type="button" data-pcmd="blank">空のマス目から始める</button>
        ${ed.variant === 'm' && ed.grid.d?.items ? '<button type="button" data-pcmd="from-d">PC の配置をスマホの列数に詰めて写す</button>' : ''}
      </div>`;
    return;
  }
  const it = ed.psel && placedOf(ed.psel);
  if (it) {
    ed.r.pHead.textContent = '写真';
    box.innerHTML = `<div class="wke-two">${P.num('横（マス）', 'p.w', { step: 1, min: 1, max: L.cols })}${P.num('縦（マス）', 'p.h', { step: 1, min: 1, max: 24 })}</div>
      <div class="wke-two">${P.num('左から（列）', 'p.c', { step: 1, min: 1, max: L.cols })}${P.num('上から（行）', 'p.r', { step: 1, min: 1 })}</div>
      ${P.range('切り取る位置（横）', 'p.px', 0, 100, 1, '%')}${P.range('切り取る位置（縦）', 'p.py', 0, 100, 1, '%')}
      <div class="wke-actions"><button type="button" class="danger" data-pcmd="remove">マス目から外す（自動に戻す）</button></div>
      <p class="wke-muted">マス目をドラッグすると、この写真で埋めるマスを選び直せます。</p>`;
  } else {
    ed.r.pHead.textContent = `${word} / マス目`;
    box.innerHTML = `${P.num('列の数', 'p.cols', { step: 1, min: 1, max: 12 })}${P.range('すき間', 'p.gap', 0, 24, 1, 'px')}
      <p class="wke-muted">左の一覧で写真を選んでから、マス目をドラッグすると、そのマスをその写真で埋めます。<br />置いた写真はドラッグで動かし、右下のつまみで大きさを変えます（Delete で外す）。<br />マス目から外した写真と、まだ置いていない写真は、空いたマスに自動で入ります。赤い枠は重なっている写真です。</p>
      <div class="wke-actions is-col">
        <button type="button" data-pcmd="from-auto">自動の並びから作り直す</button>
        ${ed.variant === 'm' && ed.grid.d?.items ? '<button type="button" data-pcmd="from-d">PC の配置をスマホの列数に詰めて写す</button>' : ''}
        <button type="button" class="danger" data-pcmd="auto">自動の並びに戻す（この配置を消す）</button>
      </div>`;
  }
  fillPhotoProps();
}

function fillPhotoProps() {
  const L = gridOf();
  const it = ed.psel && placedOf(ed.psel);
  for (const input of ed.r.pProps.querySelectorAll('[data-p]')) {
    const k = input.dataset.p.slice(2);
    input.value = k === 'cols' || k === 'gap' ? L[k] : (it?.[k] ?? 50);
  }
  for (const out of ed.r.pProps.querySelectorAll('[data-out]')) {
    const k = out.dataset.out.slice(2);
    out.textContent = ` ${k === 'gap' ? L.gap : (it?.[k] ?? 50)}`;
  }
}

// ドラッグで塗った範囲（マス）
function paintRect() {
  const g = ed.pdrag;
  const c = Math.min(g.c0, g.c1);
  const r = Math.min(g.r0, g.r1);
  return { c, r, w: Math.abs(g.c1 - g.c0) + 1, h: Math.abs(g.r1 - g.r0) + 1 };
}

function cellAt(e) {
  const L = gridOf() ?? autoGrid(workView(), ed.variant);
  const m = photoMetrics(L);
  const rect = ed.r.pCanvas.getBoundingClientRect();
  return {
    c: Math.min(L.cols, Math.max(1, Math.floor((e.clientX - rect.left) / m.step) + 1)),
    r: Math.max(1, Math.floor((e.clientY - rect.top) / m.step) + 1),
    step: m.step,
  };
}

// 自由な配置にする（まだ自動なら、いまの自動の並びから始める）
function ensureGrid() {
  if (!gridOf()?.items) ed.grid[ed.variant] = autoGrid(workView(), ed.variant);
  return gridOf();
}

function placePhoto(src, rect) {
  const L = ensureGrid();
  const it = placedOf(src);
  const w = Math.min(L.cols, rect.w);
  const next = { c: Math.min(L.cols - w + 1, rect.c), r: rect.r, w, h: rect.h };
  if (it) Object.assign(it, next);
  else L.items.push({ src, px: 50, py: 50, ...next });
}

function photoCommand(cmd) {
  if (cmd === 'from-auto') {
    if (gridOf()?.items && !confirm('いまの配置を、自動の並びで置き換えますか？（Ctrl+Z で戻せます）')) return;
    ed.grid[ed.variant] = autoGrid(workView(), ed.variant);
  }
  if (cmd === 'blank') ed.grid[ed.variant] = { cols: GRID_COLS[ed.variant], gap: 6, items: [] };
  if (cmd === 'from-d') {
    const d = ed.grid.d;
    const cols = GRID_COLS.m;
    const order = [...d.items].sort((a, b) => a.r - b.r || a.c - b.c);
    ed.grid.m = { cols, gap: d.gap, items: packGrid(order.map((it) => ({ ...it, w: Math.min(cols, it.w) })), cols) };
  }
  if (cmd === 'auto') {
    if (!confirm(`${ed.variant === 'm' ? 'スマホ' : 'PC'}の配置を消して、自動の並びに戻しますか？`)) return;
    ed.grid[ed.variant] = null;
    ed.psel = null;
  }
  if (cmd === 'remove' && ed.psel) {
    const L = gridOf();
    L.items = L.items.filter((it) => it.src !== ed.psel);
  }
  commit(false);
  renderPhotos();
}

function bindPhotos() {
  ed.r.pList.addEventListener('click', (e) => {
    const row = e.target.closest('[data-src]');
    if (!row) return;
    ed.psel = ed.psel === row.dataset.src ? null : row.dataset.src;
    renderPhotos();
  });
  ed.r.pProps.addEventListener('click', (e) => {
    const cmd = e.target.closest('[data-pcmd]')?.dataset.pcmd;
    if (cmd) photoCommand(cmd);
  });
  const onInput = (e, final) => {
    const input = e.target.closest('[data-p]');
    if (!input) return;
    const k = input.dataset.p.slice(2);
    const v = Number(input.value);
    if (!Number.isFinite(v)) return;
    const L = gridOf();
    if (k === 'cols') {
      L.cols = Math.min(12, Math.max(1, Math.round(v)));
      for (const it of L.items) {
        it.w = Math.min(it.w, L.cols);
        it.c = Math.min(it.c, L.cols - it.w + 1);
      }
    } else if (k === 'gap') L.gap = Math.min(24, Math.max(0, v));
    else {
      const it = placedOf(ed.psel);
      if (!it) return;
      if (k === 'px' || k === 'py') it[k] = v;
      else if (final) {
        it[k] = Math.max(1, Math.round(v));
        it.w = Math.min(it.w, L.cols);
        it.c = Math.min(it.c, L.cols - it.w + 1);
      } else return;
    }
    const out = ed.r.pProps.querySelector(`[data-out="p.${k}"]`);
    if (out) out.textContent = ` ${v}`;
    renderPhotoCanvas();
    renderPhotoList();
    if (final) {
      commit(false);
      fillPhotoProps();
    }
  };
  ed.r.pProps.addEventListener('input', (e) => onInput(e, false));
  ed.r.pProps.addEventListener('change', (e) => onInput(e, true));

  ed.r.pCanvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const at = cellAt(e);
    const tile = e.target.closest('.wkp-tile');
    // 自動で入っている写真を押したら、その位置のまま置いて選ぶ
    if (tile?.dataset.auto) {
      const ghostRect = tile.getBoundingClientRect();
      const cv = ed.r.pCanvas.getBoundingClientRect();
      ensureGrid();
      placePhoto(tile.dataset.src, { c: Math.round((ghostRect.left - cv.left) / at.step) + 1, r: Math.round((ghostRect.top - cv.top) / at.step) + 1, w: 1, h: 1 });
      ed.psel = tile.dataset.src;
      commit(false);
      return renderPhotos();
    }
    if (tile && gridOf()?.items) {
      const it = placedOf(tile.dataset.src);
      ed.psel = it.src;
      ed.pdrag = { kind: e.target.closest('.wkp-h') ? 'resize' : 'move', it, x: e.clientX, y: e.clientY, step: at.step, s: { ...it }, moved: false };
      renderPhotoList();
      renderPhotoProps();
      ed.r.pCanvas.querySelector(`.wkp-tile[data-src="${CSS.escape(it.src)}"]`)?.classList.add('is-sel');
      for (const t of ed.r.pCanvas.querySelectorAll('.wkp-tile.is-sel')) if (t.dataset.src !== it.src) t.classList.remove('is-sel');
      return;
    }
    // 空いたマス：選んでいる写真で埋める範囲を塗る
    if (!ed.psel) {
      ed.psel = null;
      renderPhotos();
      return ctx.status('左の一覧で写真を選んでから、マス目をドラッグしてください');
    }
    ed.pdrag = { kind: 'paint', c0: at.c, r0: at.r, c1: at.c, r1: at.r };
    renderPhotoCanvas();
  });
  addEventListener('pointermove', (e) => {
    const g = ed.pdrag;
    if (!g) return;
    const L = gridOf();
    if (g.kind === 'paint') {
      const at = cellAt(e);
      if (at.c === g.c1 && at.r === g.r1) return;
      g.c1 = at.c;
      g.r1 = at.r;
      return renderPhotoCanvas();
    }
    const dc = Math.round((e.clientX - g.x) / g.step);
    const dr = Math.round((e.clientY - g.y) / g.step);
    const { it, s } = g;
    if (g.kind === 'move') {
      it.c = Math.min(L.cols - it.w + 1, Math.max(1, s.c + dc));
      it.r = Math.max(1, s.r + dr);
    } else {
      it.w = Math.min(L.cols - it.c + 1, Math.max(1, s.w + dc));
      it.h = Math.max(1, s.h + dr);
    }
    if (it.c !== s.c || it.r !== s.r || it.w !== s.w || it.h !== s.h) g.moved = true;
    renderPhotoCanvas();
  });
  addEventListener('pointerup', () => {
    const g = ed.pdrag;
    if (!g) return;
    const rect = g.kind === 'paint' ? paintRect() : null;
    ed.pdrag = null;
    if (rect) placePhoto(ed.psel, rect);
    if (g.kind === 'paint' || g.moved) commit(false);
    renderPhotos();
  });
}

// 写真の配置での、キーボード（矢印で 1 マス動かす・Delete で外す）
function onPhotoKey(e) {
  if (e.target.closest?.('input, textarea, select')) return;
  const it = ed.psel && placedOf(ed.psel);
  if (!it) return;
  const L = gridOf();
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    return photoCommand('remove');
  }
  const mv = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!mv) return;
  e.preventDefault();
  it.c = Math.min(L.cols - it.w + 1, Math.max(1, it.c + mv[0]));
  it.r = Math.max(1, it.r + mv[1]);
  commit(false);
  renderPhotos();
}

// 保存する形：一覧に無くなった写真の配置は捨てる
function cleanGrid(L, srcs) {
  if (!L?.items) return null;
  return { cols: L.cols, gap: L.gap, items: L.items.filter((it) => srcs.has(it.src)) };
}

// ---------- はじめに ----------

export function initWorks(options) {
  ctx = options;
  ensureStyles();
  const style = document.createElement('style');
  style.textContent = ADMIN_CSS;
  document.head.append(style);
  bindList();
  buildEditor();
}

const ADMIN_CSS = `
.wk-item { padding-top: 10px; }
.wk-head { display: flex; align-items: center; gap: 12px; cursor: pointer; }
.wk-thumb { flex: none; width: 128px; pointer-events: none; }
.wk-thumb .wk-card { border-radius: 2px; }
.wk-head-text { flex: 1; min-width: 0; display: grid; gap: 2px; }
.wk-head-text b { font-size: 15px; color: var(--accent-ice); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wk-head-text span { font-family: var(--font-mono); font-size: 11px; color: var(--text-muted); }
.wk-item { padding-bottom: 10px; }
.wk-head:hover .wk-head-text b { text-decoration: underline; }
.wk-row-tools { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
@media (max-width: 900px) { .wk-head { flex-wrap: wrap; } .wk-row-tools { width: 100%; } }
.wke-info { grid-column: 1 / -1; grid-row: 2; display: grid; grid-template-columns: minmax(0, 1fr) minmax(300px, 420px); min-height: 0; }
.wke:not(.is-info) .wke-info { display: none; }
.wke:not(.is-photos) .wke-photos { display: none; }
.wke.is-photos .wke-layers, .wke.is-photos .wke-stage, .wke.is-photos > .wke-props, .wke.is-photos [data-design] { display: none !important; }
.wke-photos { grid-column: 1 / -1; grid-row: 2; display: grid; grid-template-columns: 220px 1fr 300px; min-height: 0; }
@media (max-width: 1100px) { .wke-photos { grid-template-columns: 180px 1fr 260px; } }
.wke-photos .wke-props { border-left: 1px solid var(--border); }
.wkp-stage { position: relative; overflow: auto; padding: 24px; display: grid; justify-items: center; align-content: start;
  background: radial-gradient(circle at 50% 40%, #0d1a20, #030607 70%); }
.wkp-canvas { position: relative; touch-action: none; user-select: none; }
.wkp-canvas.is-auto { opacity: .55; }
.wkp-cell { position: absolute; border: 1px dashed rgba(115,228,236,.22); background: rgba(115,228,236,.03); }
.wkp-tile { position: absolute; overflow: hidden; cursor: grab; outline: 1px solid rgba(255,255,255,.15); background: #000; }
.wkp-tile img { width: 100%; height: 100%; object-fit: cover; display: block; pointer-events: none; }
.wkp-tile.is-sel { outline: 2px solid #4aa3ff; z-index: 2; }
.wkp-tile.is-overlap { outline: 2px solid #ff3d7f; }
.wkp-tile.is-auto { opacity: .45; cursor: pointer; outline: 1px dashed rgba(255,255,255,.4); }
.wkp-tile.is-auto:hover { opacity: .8; }
.wkp-size { position: absolute; left: 4px; top: 4px; padding: 0 5px; background: rgba(0,0,0,.7); color: #fff; font: 10px/1.6 var(--font-mono); }
.wkp-h { position: absolute; right: 0; bottom: 0; width: 14px; height: 14px; background: #4aa3ff; cursor: nwse-resize; }
.wkp-tile:not(.is-sel) .wkp-h { display: none; }
.wkp-paint { position: absolute; background: rgba(74,163,255,.35); outline: 2px solid #4aa3ff; pointer-events: none; z-index: 3; }
.wkp-note { margin: 14px 0 0; color: var(--text-muted); font-size: 12px; text-align: center; }
.wkp-row { display: flex; align-items: center; gap: 8px; padding: 5px 8px; border-bottom: 1px solid rgba(41,65,74,.5); cursor: pointer; font-size: 12px; }
.wkp-row:hover { background: rgba(115,228,236,.06); }
.wkp-row.is-sel { background: rgba(63,120,255,.22); }
.wkp-thumb { flex: none; width: 40px; height: 30px; background: center / cover no-repeat; border: 1px solid var(--border-strong); }
.wkp-nm { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.wkp-state { font-family: var(--font-mono); font-size: 10px; color: var(--text-faint); }
.wkp-state.is-on { color: var(--accent); }
.wke-actions.is-col { flex-direction: column; }
.wke.is-info .wke-layers, .wke.is-info .wke-stage, .wke.is-info .wke-props, .wke.is-info [data-design] { display: none !important; }
.wki-form { overflow: auto; padding: 4px 28px 60px; }
.wki-side { overflow: auto; padding: 4px 18px 30px; border-left: 1px solid var(--border); background: var(--bg-panel); display: grid; align-content: start; gap: 10px; }
.wki-prev { outline: 1px solid var(--border-strong); pointer-events: none; }
.wki-prev.is-m { width: 55%; }
.wki-sec { margin: 22px 0 4px; display: flex; align-items: center; gap: 8px; color: var(--accent); font-family: var(--font-mono); font-size: 11px; letter-spacing: .18em; text-transform: uppercase; }
.wki-sec::after { content: ''; flex: 1; height: 1px; background: var(--border); }
.wke-modes button { padding: 6px 14px; font-size: 12px; }
@media (max-width: 900px) { .wke-info { grid-template-columns: 1fr; overflow: auto; } .wki-form, .wki-side { overflow: visible; } }
.wk-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 14px; }
.wk-grid.is-3 { grid-template-columns: repeat(3, 1fr); }
@media (max-width: 900px) { .wk-grid, .wk-grid.is-3 { grid-template-columns: 1fr; } }
.wk-f textarea { min-height: 76px; }
.wk-photos { display: grid; gap: 6px; }
.wk-photo { display: flex; gap: 8px; align-items: center; background: var(--bg-inset); border: 1px solid var(--border); padding: 6px; }
.wk-photo .thumb { flex: none; width: 64px; height: 48px; background: center / cover no-repeat; border: 1px solid var(--border-strong); }
.wk-photo-fields { flex: 1; display: grid; gap: 4px; min-width: 0; }
.wk-photo select { width: 7em; flex: none; }
.wk-photo button { flex: none; }
.wk-photo-tools { display: flex; gap: 14px; align-items: center; margin-top: 8px; flex-wrap: wrap; }
.wk-check { display: inline-flex; gap: 6px; align-items: center; margin: 0; text-transform: none; letter-spacing: 0; font-family: var(--font-ui); font-size: 12px; color: var(--text-primary); }
.wk-check input { width: auto; min-height: 0; }
.wk-empty-note { margin: 0; color: var(--text-faint); font-size: 12px; }
.works-add { display: flex; gap: 8px; margin-top: 4px; }
.works-add .add { flex: 1; }

/* ---------- エディタ ---------- */
body.wke-open { overflow: hidden; }
.wke { position: fixed; inset: 0; z-index: 100; display: grid; grid-template-columns: 220px 1fr 300px; grid-template-rows: auto 1fr;
  background: #04080a; color: var(--text-primary); }
.wke[hidden] { display: none; }
.wke-top { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; padding: 8px 12px; border-bottom: 1px solid var(--border-strong);
  background: linear-gradient(var(--bg-panel-raised), var(--bg-panel)); }
.wke-title { display: grid; min-width: 140px; max-width: 260px; }
.wke-title b { font-size: 14px; color: var(--accent-ice); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.wke-eyebrow { font-family: var(--font-mono); font-size: 10px; letter-spacing: .16em; color: var(--text-muted); }
.wke-group { display: flex; gap: 6px; align-items: center; }
.wke-group select { width: auto; max-width: 260px; }
.wke-end { margin-left: auto; }
.wke-seg { display: inline-flex; border: 1px solid var(--border-strong); }
.wke-seg button { border: 0; box-shadow: none; border-right: 1px solid var(--border); background: var(--bg-inset); color: var(--text-muted); }
.wke-seg button:last-child { border-right: 0; }
.wke-seg button[aria-pressed='true'] { background: #123038; color: var(--accent); }
.wke-seg small { opacity: .6; margin-left: 4px; }
.wke-seg.is-small { display: flex; width: 100%; }
.wke-seg.is-small button { flex: 1; padding: 4px 2px; min-height: 26px; font-size: 11px; }
.wke button[aria-pressed='true'][data-cmd='preview'] { background: #123038; color: var(--accent); }
.wke-side { overflow: auto; background: var(--bg-panel); border-right: 1px solid var(--border); padding-bottom: 20px; }
.wke-props { border-right: 0; border-left: 1px solid var(--border); padding: 0 12px 30px; }
.wke-side-head { position: sticky; top: 0; z-index: 1; padding: 10px 12px; margin: 0 -12px 4px; background: var(--bg-panel-raised); border-bottom: 1px solid var(--border);
  font-family: var(--font-mono); font-size: 11px; letter-spacing: .14em; text-transform: uppercase; color: var(--text-muted); }
.wke-layers .wke-side-head { margin: 0 0 4px; }
.wke-row { display: flex; align-items: center; gap: 6px; padding: 5px 8px; border-bottom: 1px solid rgba(41,65,74,.5); cursor: pointer; font-size: 12px; }
.wke-row:hover, .wke-row.is-hover { background: rgba(115,228,236,.06); }
.wke-row.is-sel { background: rgba(63,120,255,.22); }
.wke-row.is-hidden .wke-nm { opacity: .4; }
.wke-row.drop-before { box-shadow: inset 0 2px 0 var(--accent); }
.wke-row.drop-after { box-shadow: inset 0 -2px 0 var(--accent); }
.wke-ico { width: 18px; text-align: center; color: var(--accent); font-family: var(--font-mono); }
.wke-nm { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.wke-row button { min-height: 22px; padding: 0 5px; border: 0; box-shadow: none; background: none; color: var(--text-muted); }
.wke-small { margin: 10px 8px; width: calc(100% - 16px); font-size: 10px; }
.wke-stage { position: relative; display: grid; place-items: center; overflow: hidden;
  background: radial-gradient(circle at 50% 40%, #0d1a20, #030607 70%); }
.wke-stage::before { content: ''; position: absolute; inset: 0; pointer-events: none; opacity: .5;
  background-image: linear-gradient(rgba(115,228,236,.05) 1px, transparent 1px), linear-gradient(90deg, rgba(115,228,236,.05) 1px, transparent 1px); background-size: 24px 24px; }
.wke-board { position: relative; box-shadow: 0 0 0 1px var(--border-strong), 0 20px 60px rgba(0,0,0,.6); touch-action: none; }
.wke-board.is-ghost .wke-card { opacity: .25; filter: grayscale(.6); }
.wke-card { position: absolute; inset: 0; display: grid; align-items: center; }
.wke-card .wk-card { border-radius: 0; }
.wke-card.is-letterbox { background: #000; }
.wke-ov { position: absolute; inset: 0; pointer-events: none; }
.wke-board.is-preview .wke-ov { display: none; }
.wke-sel, .wke-hover { position: absolute; box-sizing: border-box; }
.wke-sel { outline: 1.5px solid #4aa3ff; }
.wke-sel.is-locked { outline-style: dashed; outline-color: #d8b56b; }
.wke-hover { outline: 1px solid rgba(74,163,255,.7); }
.wke-h { position: absolute; width: 9px; height: 9px; margin: -5px 0 0 -5px; background: #fff; border: 1.5px solid #4aa3ff; pointer-events: auto; box-sizing: border-box; }
.h-nw { left: 0; top: 0; cursor: nwse-resize; } .h-n { left: 50%; top: 0; cursor: ns-resize; } .h-ne { left: 100%; top: 0; cursor: nesw-resize; }
.h-e { left: 100%; top: 50%; cursor: ew-resize; } .h-se { left: 100%; top: 100%; cursor: nwse-resize; } .h-s { left: 50%; top: 100%; cursor: ns-resize; }
.h-sw { left: 0; top: 100%; cursor: nesw-resize; } .h-w { left: 0; top: 50%; cursor: ew-resize; }
.h-rot { left: 50%; top: -26px; border-radius: 50%; width: 12px; height: 12px; margin: -6px 0 0 -6px; cursor: grab; }
.h-rot::after { content: ''; position: absolute; left: 50%; top: 100%; width: 1px; height: 14px; background: #4aa3ff; }
.wke-guide { position: absolute; background: #ff3d7f; }
.wke-guide.is-x { top: -9999px; bottom: -9999px; width: 1px; }
.wke-guide.is-y { left: -9999px; right: -9999px; height: 1px; }
.wke-readout { position: absolute; transform: translate(-50%, 10px); padding: 2px 6px; background: #4aa3ff; color: #fff; font: 10px/1.4 var(--font-mono); white-space: nowrap; }
.wke-empty { position: absolute; display: grid; gap: 10px; justify-items: center; text-align: center; padding: 20px 24px; background: rgba(8,13,16,.92);
  border: 1px solid var(--border-strong); }
.wke-empty p { margin: 0 0 4px; color: var(--text-muted); line-height: 1.8; }
.wke-hint { position: absolute; bottom: 6px; left: 12px; right: 12px; margin: 0; text-align: center; font-size: 11px; color: var(--text-faint); }
.wke-p { margin-top: 8px; }
.wke-p label { margin: 6px 0 4px; display: flex; justify-content: space-between; }
.wke-p output { color: var(--accent-ice); margin-left: auto; }
.wke-p input[type='range'] { padding: 0; min-height: 18px; accent-color: #4aa3ff; }
.wke-p textarea { min-height: 70px; }
.wke-num { display: flex; align-items: center; gap: 4px; }
.wke-num span { color: var(--text-muted); font-size: 11px; }
.wke-color { display: flex; gap: 6px; }
.wke-color input[type='color'] { flex: none; width: 38px; padding: 2px; height: 31px; }
.wke-ratio { display: flex; align-items: center; gap: 6px; }
.wke-ratio span { color: var(--text-muted); }
.wke-two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.wke-row-in { display: flex; gap: 6px; }
.wke-sub { margin: 18px 0 2px; padding-top: 10px; border-top: 1px solid var(--border); font-family: var(--font-mono); font-size: 10px; letter-spacing: .16em; color: var(--text-muted); text-transform: uppercase; }
.wke-check { display: inline-flex; gap: 6px; align-items: center; margin: 10px 12px 0 0; font-family: var(--font-ui); font-size: 12px; color: var(--text-primary); }
.wke-check input { width: auto; min-height: 0; }
.wke-checks { display: flex; flex-wrap: wrap; }
.wke-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.wke-chips button { min-height: 22px; padding: 2px 6px; font-size: 10px; text-transform: none; }
.wke-actions { display: flex; gap: 6px; margin-top: 12px; flex-wrap: wrap; }
.wke-actions button { flex: 1; }
.wke-muted { color: var(--text-muted); font-size: 12px; line-height: 1.8; padding: 8px 4px; }
.wke-muted code, .wke code { color: var(--accent-ice); font-family: var(--font-mono); }
[data-show][hidden] { display: none; }
@media (max-width: 1100px) { .wke { grid-template-columns: 180px 1fr 260px; } }
`;
