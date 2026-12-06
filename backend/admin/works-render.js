// Works のカード（管理画面で自由に配置したデザイン）と写真のグリッドを HTML にする。
// サイト（src/works.js がホログラムの中に出す）と管理画面（admin/index.html のエディタ）が同じこのファイルを使うので、
// 管理画面で見たとおりにサイトに出る。
//
// カードは決まった縦横比の作業面（ARTBOARDS）の上にレイヤーを重ねたもの。
//   位置と大きさ（x, y, w, h）は作業面に対する %、文字の大きさはカードの幅に対する %（CSS の cqw）。
//   なので、ホログラムを広げてカードが大きくなっても、同じ見た目のまま拡大される。
// レイヤー（どれも x, y, w, h, r（回転・度）, o（不透明度）, hidden, name を持つ）
//   media  … 画像か動画。src：'artwork'（ジャケット）/ 'loop'（背景のループ動画）/ 'gallery:0'（写真の何枚目か）/ URL
//            fit, px, py（切り取る位置 %）, blur（カード幅に対する %）, bright, sat（%）, radius, blend
//   text   … 文字。text の中の {title} などは作品の項目に置き換える（BINDINGS）
//            font（FONTS）, size, weight, color, align, valign, ls（字間 em）, lh（行間）, italic, upper, glow（0〜1）
//   button … リンクのボタン。href：'link:0'（遷移リンク）/ 'stream:0'（配信）/ 'video:0'（動画）/ URL。text が空なら項目の名前
//            img：ボタンにする画像（src と同じ言葉か URL）・imgFit：contain / cover・imgText：画像の上に文字も出す
//            font, size, weight, color, fill, line（枠の色）, radius
//   shape  … 四角。fill と fill2（あればグラデーション）、a1・a2（それぞれの不透明度）, angle, radius, line, lineW

export const ARTBOARDS = {
  d: { w: 16, h: 9, label: 'Desktop', note: '16:9' },
  m: { w: 4, h: 5, label: 'Mobile', note: '4:5' },
};
// ホログラムの幅がこれより狭いときはスマホ用の配置を使う（px）
export const NARROW = 560;

// カードの大きさ。ratio は作品ごとに選べる縦横比（card.rd・card.rm）、size は一覧の中での幅（card.size）
export const RATIOS = {
  d: ['16:9', '21:9', '2:1', '3:2', '4:3', '1:1'],
  m: ['4:5', '1:1', '3:4', '2:3', '9:16'],
};
export const SIZES = { full: '1 列ぶん（大きく）', half: '半分（2 つ並べる）', third: '3 分の 1（3 つ並べる）' };

// その作品の、その配置の作業面（縦横比）
export function boardOf(work, variant) {
  const base = ARTBOARDS[variant] ?? ARTBOARDS.d;
  const r = String((variant === 'm' ? work?.card?.rm : work?.card?.rd) ?? '').match(/^(\d{1,2}):(\d{1,2})$/);
  if (!r || !RATIOS[variant === 'm' ? 'm' : 'd'].includes(r[0])) return base;
  return { ...base, w: Number(r[1]), h: Number(r[2]), note: r[0] };
}

// 文字の書体。g があるものは Google Fonts から、使うときだけ読む
export const FONTS = {
  sans: { label: 'Sans（サイトの文字）', css: "Inter, 'Helvetica Neue', 'Hiragino Sans', 'Noto Sans JP', sans-serif" },
  serif: { label: '明朝（Noto Serif JP）', css: "'Noto Serif JP', serif", g: 'Noto+Serif+JP:wght@400;700;900' },
  mincho: { label: '明朝・強（Shippori Mincho B1）', css: "'Shippori Mincho B1', 'Noto Serif JP', serif", g: 'Shippori+Mincho+B1:wght@500;800' },
  display: { label: 'Display（Bebas Neue・英字）', css: "'Bebas Neue', Inter, sans-serif", g: 'Bebas+Neue' },
  marker: { label: 'Marker（Permanent Marker・英字）', css: "'Permanent Marker', cursive", g: 'Permanent+Marker' },
  hand: { label: '手書き（Yomogi）', css: "'Yomogi', 'Caveat', cursive", g: 'Yomogi' },
  dot: { label: 'ドット（DotGothic16）', css: "'DotGothic16', monospace", g: 'DotGothic16' },
  mono: { label: 'Mono（JetBrains Mono）', css: "'JetBrains Mono', Consolas, monospace", g: 'JetBrains+Mono:wght@400;700' },
};

// 文字の中で使える差し込み
export const BINDINGS = {
  '{title}': 'タイトル',
  '{titleEn}': 'タイトル（英字）',
  '{category}': '種別',
  '{date}': '日付（2024.07.17）',
  '{year}': '年',
  '{summary}': '紹介文',
  '{credits}': 'クレジット',
};

export const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'lighten', 'color-dodge', 'difference', 'luminosity'];

// ---------- 作品の項目 ----------

// 「名前 URL」を 1 行に 1 つ書いたもの → [{ label, url }]
export function lines(text) {
  return String(text ?? '')
    .split('\n')
    .map((l) => l.trim().match(/^(.*?)\s*(https?:\/\/\S+)$/))
    .filter(Boolean)
    .map(([, label, url]) => ({ label: label.trim(), url }));
}

export function youtubeId(url) {
  const m = String(url ?? '').match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/);
  return m ? m[1] : '';
}

export function fmtDate(d) {
  return String(d ?? '').replace(/-/g, '.');
}

function text(work, key) {
  switch (key) {
    case '{title}':
      return work.title ?? '';
    case '{titleEn}':
      return work.titleEn ?? '';
    case '{category}':
      return work.category ?? '';
    case '{date}':
      return fmtDate(work.date);
    case '{year}':
      return String(work.date ?? '').slice(0, 4);
    case '{summary}':
      return work.summary ?? '';
    case '{credits}':
      return work.credits ?? '';
    default:
      return key;
  }
}
export function bindText(str, work) {
  // 空の項目でつなぎの「·」「/」だけが残らないように、行の端のものを外す
  return String(str ?? '')
    .replace(/\{(title|titleEn|category|date|year|summary|credits)\}/g, (k) => text(work, k))
    .split('\n')
    .map((l) => l.replace(/^[\s·/|]+(?=\S)|(?<=\S)[\s·/|]+$/g, '').replace(/^[\s·/|]+$/, ''))
    .join('\n');
}

// 画像・動画の場所。{ url, video, poster }
export function resolveSrc(ref, work) {
  const r = String(ref ?? '');
  if (r === 'artwork') return { url: work.artwork ?? '' };
  if (r === 'loop') return work.loop?.src ? { url: work.loop.src, video: true, poster: work.loop.poster || work.artwork || '' } : { url: work.loop?.poster || work.artwork || '' };
  const g = r.match(/^gallery:(\d+)$/);
  if (g) return { url: work.gallery?.[Number(g[1])]?.src ?? '' };
  if (/\.(mp4|webm)(\?|$)/i.test(r) || /\/media\//.test(r)) return { url: r, video: true };
  return { url: r };
}

// ボタンの行き先。{ url, label, yt }
export function resolveHref(ref, work) {
  const r = String(ref ?? '');
  const m = r.match(/^(link|stream|video):(\d+)$/);
  let item = null;
  if (m) item = lines({ link: work.links, stream: work.streaming, video: work.videos }[m[1]])[Number(m[2])] ?? null;
  else if (/^https?:\/\//.test(r)) item = { label: '', url: r };
  if (!item) return { url: '', label: '' };
  return { url: item.url, label: item.label, yt: youtubeId(item.url) };
}

// ---------- テンプレート（カードを作り始めるときの形。デザインしていない作品はこれで出す） ----------

const L = (type, props) => ({ id: uid(), type, name: '', x: 0, y: 0, w: 100, h: 100, r: 0, o: 1, ...props });
export function uid() {
  return Math.random().toString(36).slice(2, 9);
}

// 押せるボタンを並べる（あるものだけ）
function buttons(work, { x, y, h, gap, size, align = 'left', max = 3, vw }) {
  const refs = [];
  const add = (kind, list, fallback) => lines(list).forEach((it, i) => refs.push({ ref: `${kind}:${i}`, label: it.label || fallback }));
  add('stream', work.streaming, 'Listen');
  add('video', work.videos, 'Watch');
  add('link', work.links, 'More');
  const picked = refs.slice(0, max);
  // 文字数から幅を見積もる（カード幅に対する %）
  const widths = picked.map((b) => Math.min(30, Math.max(9, ([...b.label].length * size * 0.62 + size * 2.6) / vw)));
  const total = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, picked.length - 1);
  let cx = align === 'center' ? x - total / 2 : x;
  return picked.map((b, i) => {
    const layer = L('button', {
      name: b.label,
      x: cx,
      y,
      w: widths[i],
      h,
      text: '',
      href: b.ref,
      font: 'sans',
      size,
      weight: 700,
      color: i === 0 ? '#04101c' : '#e8f4ff',
      fill: i === 0 ? '#bfe4ff' : '#000000',
      fa: i === 0 ? 1 : 0,
      line: '#bfe4ff',
      radius: 50,
    });
    cx += widths[i] + gap;
    return layer;
  });
}

export const TEMPLATES = {
  text: { label: 'Text（文字だけ・無難な形）' },
  cinema: { label: 'Cinema（背景いっぱいに映像・ジャケット）' },
  jacket: { label: 'Jacket（ジャケットを大きく・背景はぼかし）' },
  poster: { label: 'Poster（文字を大きく中央に）' },
  gallery: { label: 'Gallery（写真を背景に・ステージデザインなど）' },
};

// いまは画像がそろうまで、どの作品も文字だけの形で出す（画像を使う形は、管理画面のテンプレートから選べる）
export function defaultTemplate() {
  return 'text';
}
export function imageTemplate(work) {
  if (work.type === 'visual') return work.gallery?.some((g) => g.src) || work.artwork ? 'gallery' : 'poster';
  if (work.loop?.src) return 'cinema';
  return work.artwork ? 'jacket' : 'poster'; // 画像がまだ無ければ、文字を大きく
}

export function templateLayers(name, work, variant) {
  const d = variant !== 'm';
  const vw = 1; // ボタン幅の見積もりはカード幅の % のまま
  const bgSrc = name === 'gallery' ? (work.gallery?.length ? 'gallery:0' : 'artwork') : name === 'cinema' ? 'loop' : 'artwork';
  const title = (y, h, size, extra = {}) =>
    L('text', { name: 'タイトル', x: d ? 6 : 8, y, w: d ? 56 : 84, h, text: '{title}', font: 'mincho', size, weight: 800, color: '#ffffff', align: 'left', valign: 'bottom', lh: 1.1, ls: -0.01, ...extra });
  const kicker = (y, extra = {}) =>
    L('text', { name: '種別・日付', x: d ? 6 : 8, y, w: d ? 56 : 84, h: d ? 6 : 5, text: '{category}  ·  {date}', font: 'mono', size: d ? 1.25 : 2.8, weight: 400, color: '#9fd4ff', ls: 0.18, upper: true, valign: 'middle', ...extra });
  const summary = (y, h, extra = {}) =>
    L('text', { name: '紹介文', x: d ? 6 : 8, y, w: d ? 44 : 84, h, text: '{summary}', font: 'sans', size: d ? 1.35 : 3.2, weight: 400, color: '#d8e8f4', lh: 1.7, valign: 'top', ...extra });

  if (name === 'text') {
    const credits = String(work.credits ?? '').trim();
    const layers = [
      L('shape', { name: '下地', fill: '#060a12', fill2: '#0e1824', a1: 1, a2: 1, angle: 135 }),
      L('shape', { name: '線', x: d ? 6 : 8, y: d ? 15 : 8, w: d ? 3.5 : 8, h: d ? 0.5 : 0.4, fill: '#9fd4ff', fill2: '', a1: 1 }),
      L('text', { name: '種別・日付', x: d ? 6 : 8, y: d ? 18 : 10, w: d ? 60 : 84, h: d ? 6 : 5, text: '{category}  ·  {date}', font: 'mono', size: d ? 1.25 : 2.8, color: '#9fd4ff', ls: 0.18, upper: true, valign: 'middle' }),
      L('text', { name: 'タイトル', x: d ? 6 : 8, y: d ? 25 : 16, w: d ? 60 : 84, h: d ? 24 : 22, text: '{title}', font: 'sans', size: d ? 5.4 : 9.5, weight: 700, color: '#ffffff', valign: 'top', lh: 1.15 }),
      L('text', { name: 'タイトル（英字）', x: d ? 6 : 8, y: d ? 49 : 38, w: d ? 60 : 84, h: d ? 6 : 5, text: '{titleEn}', font: 'mono', size: d ? 1.4 : 3, color: '#bcd6ea', ls: 0.12, valign: 'top' }),
      L('text', { name: '紹介文', x: d ? 6 : 8, y: d ? 57 : 45, w: d ? 56 : 84, h: d ? 18 : 30, text: '{summary}', font: 'sans', size: d ? 1.35 : 3.2, color: '#d8e8f4', lh: 1.75, valign: 'top' }),
    ];
    if (credits && d) {
      layers.push(
        L('shape', { name: '区切り', x: 70, y: 18, w: 0.12, h: 58, fill: '#2a3e4c', fill2: '', a1: 1 }),
        L('text', { name: 'クレジット', x: 73, y: 18, w: 22, h: 58, text: '{credits}', font: 'sans', size: 1.1, color: '#9fb4c4', lh: 1.8, valign: 'top' }),
      );
    }
    layers.push(...buttons(work, d ? { x: 6, y: 80, h: 8.5, gap: 1.2, size: 1.25, vw } : { x: 8, y: 84, h: 7.5, gap: 2.5, size: 3, vw }));
    return layers;
  }

  if (name === 'jacket') {
    const layers = [
      L('media', { name: '背景（ぼかし）', x: -8, y: -8, w: 116, h: 116, src: 'artwork', fit: 'cover', blur: d ? 3 : 5, bright: 45, sat: 120 }),
      L('shape', { name: '暗幕', fill: '#020611', fill2: '#020611', a1: 0.2, a2: 0.75, angle: d ? 90 : 180 }),
    ];
    if (d) {
      layers.push(
        L('media', { name: 'ジャケット', x: 5, y: 11, w: 43.875, h: 78, src: 'artwork', fit: 'cover', radius: 1 }),
        L('text', { name: '種別・日付', x: 52, y: 14, w: 44, h: 6, text: '{category}  ·  {date}', font: 'mono', size: 1.2, color: '#9fd4ff', ls: 0.18, upper: true, valign: 'middle' }),
        L('text', { name: 'タイトル', x: 52, y: 21, w: 44, h: 26, text: '{title}', font: 'mincho', size: 6.2, weight: 800, color: '#ffffff', valign: 'top', lh: 1.1 }),
        L('text', { name: 'タイトル（英字）', x: 52, y: 47, w: 44, h: 6, text: '{titleEn}', font: 'display', size: 2, color: '#bcd6ea', ls: 0.12, valign: 'top' }),
        L('text', { name: '紹介文', x: 52, y: 55, w: 42, h: 20, text: '{summary}', font: 'sans', size: 1.3, color: '#d8e8f4', lh: 1.7, valign: 'top' }),
        ...buttons(work, { x: 52, y: 79, h: 8.5, gap: 1.2, size: 1.25, vw }),
      );
    } else {
      layers.push(
        L('media', { name: 'ジャケット', x: 16, y: 6, w: 68, h: 54.4, src: 'artwork', fit: 'cover', radius: 1.5 }),
        L('text', { name: '種別・日付', x: 8, y: 63, w: 84, h: 4, text: '{category}  ·  {date}', font: 'mono', size: 2.8, color: '#9fd4ff', ls: 0.18, upper: true, align: 'center', valign: 'middle' }),
        L('text', { name: 'タイトル', x: 6, y: 67.5, w: 88, h: 13, text: '{title}', font: 'mincho', size: 10, weight: 800, color: '#ffffff', align: 'center', valign: 'middle', lh: 1.1 }),
        L('text', { name: 'タイトル（英字）', x: 8, y: 80, w: 84, h: 4.5, text: '{titleEn}', font: 'display', size: 4.4, color: '#bcd6ea', ls: 0.12, align: 'center', valign: 'middle' }),
        ...buttons(work, { x: 50, y: 87, h: 7.5, gap: 2.5, size: 3, align: 'center', vw }),
      );
    }
    return layers;
  }

  if (name === 'poster') {
    return [
      L('media', { name: '背景', src: bgSrc, fit: 'cover', bright: 55 }),
      L('shape', { name: '色', fill: '#0a1a44', fill2: '#000000', a1: 0.55, a2: 0.55, angle: 180, blend: 'multiply' }),
      L('text', { name: '種別・日付', x: 5, y: d ? 12 : 10, w: 90, h: d ? 6 : 5, text: '{category}  ·  {date}', font: 'mono', size: d ? 1.3 : 3, color: '#bfe4ff', ls: 0.3, upper: true, align: 'center', valign: 'middle' }),
      L('text', { name: 'タイトル', x: 4, y: d ? 22 : 22, w: 92, h: d ? 40 : 34, text: '{title}', font: 'mincho', size: d ? 11 : 17, weight: 800, color: '#ffffff', align: 'center', valign: 'middle', lh: 1.05, glow: 0.35 }),
      L('text', { name: 'タイトル（英字）', x: 5, y: d ? 62 : 56, w: 90, h: d ? 7 : 6, text: '{titleEn}', font: 'display', size: d ? 2.6 : 6, color: '#d8ecff', ls: 0.3, align: 'center', valign: 'middle' }),
      ...buttons(work, { x: 50, y: d ? 78 : 80, h: d ? 9 : 8, gap: d ? 1.4 : 2.5, size: d ? 1.3 : 3, align: 'center', vw }),
    ];
  }

  // cinema / gallery：背景いっぱいに映像か写真、左下に文字
  const layers = [
    L('media', { name: name === 'gallery' ? '写真' : '背景', src: bgSrc, fit: 'cover', bright: name === 'gallery' ? 80 : 75 }),
    L('shape', { name: '暗幕', fill: '#000000', fill2: '#000000', a1: 0.82, a2: 0, angle: d ? 90 : 0 }),
  ];
  if (d) {
    layers.push(
      kicker(work.summary ? 28 : 46),
      title(work.summary ? 34 : 52, 22, 6.4),
      ...(work.summary ? [summary(58, 16)] : []),
      ...buttons(work, { x: 6, y: 78, h: 8.5, gap: 1.2, size: 1.25, vw }),
    );
  } else {
    layers.push(kicker(56), title(61, 16, 11.5), ...(work.summary ? [summary(78, 9, { size: 3 })] : []), ...buttons(work, { x: 8, y: work.summary ? 88 : 84, h: 7, gap: 2.5, size: 3, vw }));
  }
  return layers;
}

// 実際に使うレイヤー：デザインしたものがあればそれ、なければテンプレート
export function resolveLayers(work, variant) {
  const c = work.card ?? {};
  const custom = variant === 'm' ? c.m : c.d;
  if (Array.isArray(custom) && custom.length) return custom;
  if (variant === 'm' && Array.isArray(c.d) && c.d.length) return null; // スマホ用が無ければデスクトップ用をそのまま縮めて使う
  return templateLayers(c.template || defaultTemplate(work), work, variant);
}

// ---------- HTML ----------

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const r3 = (v) => Math.round(num(v) * 1000) / 1000;

export function rgba(hex, a = 1) {
  const m = String(hex ?? '').match(/^#?([0-9a-f]{6})$/i);
  if (!m) return `rgba(0,0,0,${a})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${r3(a)})`;
}

// 置き場所（どのレイヤーにも共通）
export function boxStyle(l, i = 0) {
  return `left:${r3(l.x)}%;top:${r3(l.y)}%;width:${r3(l.w)}%;height:${r3(l.h)}%;transform:rotate(${r3(l.r)}deg);opacity:${r3(l.o ?? 1)};z-index:${i + 1};${l.blend && l.blend !== 'normal' ? `mix-blend-mode:${l.blend};` : ''}`;
}

function textStyle(l) {
  const f = FONTS[l.font] ?? FONTS.sans;
  const glow = num(l.glow);
  return [
    `font-family:${f.css}`,
    `font-size:${r3(num(l.size, 3))}cqw`,
    `font-weight:${num(l.weight, 400)}`,
    `color:${l.color || '#ffffff'}`,
    `text-align:${l.align || 'left'}`,
    `letter-spacing:${r3(num(l.ls))}em`,
    `line-height:${r3(num(l.lh, 1.4))}`,
    l.italic ? 'font-style:italic' : '',
    l.upper ? 'text-transform:uppercase' : '',
    glow ? `text-shadow:0 0 ${r3(glow * 1.6)}cqw ${rgba(l.color || '#ffffff', 0.6 * glow + 0.2)}` : '',
    `justify-content:${{ top: 'flex-start', middle: 'center', bottom: 'flex-end' }[l.valign] ?? 'flex-start'}`,
  ]
    .filter(Boolean)
    .join(';');
}

// opts.static：動画を止めた絵にする・リンクを押せなくする（管理画面のエディタ）
export function layerHtml(l, i, work, opts = {}) {
  if (l.hidden) return '';
  const attrs = `class="wk-l wk-${l.type}" data-id="${esc(l.id)}"`;
  const box = boxStyle(l, i);
  if (l.type === 'media') {
    const src = resolveSrc(l.src, work);
    const filter = [num(l.blur) ? `blur(${r3(l.blur)}cqw)` : '', num(l.bright, 100) !== 100 ? `brightness(${r3(l.bright)}%)` : '', num(l.sat, 100) !== 100 ? `saturate(${r3(l.sat)}%)` : '']
      .filter(Boolean)
      .join(' ');
    const fit = `object-fit:${l.fit === 'contain' ? 'contain' : 'cover'};object-position:${r3(num(l.px, 50))}% ${r3(num(l.py, 50))}%;${filter ? `filter:${filter};` : ''}`;
    const radius = num(l.radius) ? `border-radius:${r3(l.radius)}cqw;` : '';
    let inner = '';
    if (src.video && !opts.static) {
      inner = `<video data-wk-video muted loop playsinline preload="none"${src.poster ? ` poster="${esc(src.poster)}"` : ''} src="${esc(src.url)}" style="${fit}" aria-hidden="true"></video>`;
    } else if (src.video) {
      inner = src.poster ? `<img src="${esc(src.poster)}" alt="" style="${fit}" draggable="false" />` : '<span class="wk-empty">LOOP VIDEO</span>';
    } else if (src.url) {
      inner = `<img src="${esc(src.url)}" alt="" loading="lazy" decoding="async" style="${fit}" draggable="false" />`;
    } else {
      // 画像がまだ無いとき：エディタでは目印を出し、サイトでは何も出さない
      inner = opts.static ? '<span class="wk-empty">NO IMAGE</span>' : '';
    }
    return `<div ${attrs} style="${box}${radius}">${inner}</div>`;
  }
  if (l.type === 'text') {
    const body = esc(bindText(l.text, work)).replace(/\n/g, '<br />');
    return `<div ${attrs} style="${box}${textStyle(l)}"><span>${body}</span></div>`;
  }
  if (l.type === 'button') {
    const h = resolveHref(l.href, work);
    const label = esc(bindText(l.text, work) || h.label || 'Link');
    const style = `${box}${textStyle({ ...l, align: 'center', valign: 'middle', lh: 1 })};background:${rgba(l.fill || '#bfe4ff', num(l.fa, 1))};border:${r3(Math.max(0.06, num(l.lineW, 0.12)))}cqw solid ${rgba(l.line || l.fill || '#bfe4ff', l.line ? 1 : 0)};border-radius:${r3(num(l.radius, 50))}cqw;`;
    // 画像のボタン：画像を敷き、文字は「文字も出す」のときだけ重ねる（出さないときも読み上げ用に名前を付ける）
    const img = l.img ? resolveSrc(l.img, work) : null;
    const pic = img?.url && !img.video ? `<img class="wk-bimg" src="${esc(img.url)}" alt="" draggable="false" style="object-fit:${l.imgFit === 'cover' ? 'cover' : 'contain'}" />` : '';
    const inner = pic ? `${pic}${l.imgText ? `<span class="wk-blabel">${label}</span>` : ''}` : label;
    const aria = pic && !l.imgText ? ` aria-label="${label}"` : '';
    if (opts.static || !h.url) return `<span ${attrs} style="${style}"${aria}>${inner}</span>`;
    const ext = !(typeof location !== 'undefined' && h.url.startsWith(location.origin));
    return `<a ${attrs} style="${style}" href="${esc(h.url)}"${aria}${ext ? ' target="_blank" rel="noopener"' : ''}${h.yt ? ` data-wk-yt="${h.yt}"` : ''}>${inner}</a>`;
  }
  if (l.type === 'shape') {
    const a1 = num(l.a1, 1);
    const bg = l.fill2 ? `linear-gradient(${num(l.angle, 180)}deg, ${rgba(l.fill, a1)}, ${rgba(l.fill2, num(l.a2, a1))})` : rgba(l.fill || '#000000', a1);
    const line = num(l.lineW) ? `border:${r3(l.lineW)}cqw solid ${l.line || '#ffffff'};` : '';
    return `<div ${attrs} style="${box}background:${bg};border-radius:${r3(num(l.radius))}cqw;${line}"></div>`;
  }
  return '';
}

export function cardHtml(work, variant, opts = {}) {
  let layers = opts.layers ?? resolveLayers(work, variant);
  let shape = variant;
  // スマホ用が無ければ、デスクトップ用を 16:9 のまま縮めて出す
  if (!layers) {
    layers = resolveLayers(work, 'd');
    shape = 'd';
  }
  const ab = boardOf(work, shape);
  const bg = work.card?.bg || '#05070d';
  return `<div class="wk-card wk-${variant}" style="aspect-ratio:${ab.w}/${ab.h};background:${esc(bg)}">${layers.map((l, i) => layerHtml(l, i, work, opts)).join('')}</div>`;
}

// ---------- 写真のグリッド（ステージデザイン・コンセプトアートなど） ----------

function hash(s) {
  let h = 2166136261;
  for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}
// 決まった種から作るランダム（開くたびに並びが変わらないように）
function rng(seed) {
  let a = seed || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function galleryItems(work) {
  const items = (work.gallery ?? []).map((g, i) => ({ ...g, i })).filter((g) => g.src);
  const rand = rng(hash(work.id || work.title));
  for (const g of items) {
    const ratio = num(g.w) && num(g.h) ? g.w / g.h : 1;
    const roll = rand();
    g.size = g.size && g.size !== 'auto' ? g.size : ratio > 1.55 ? 'wide' : ratio < 0.78 ? 'tall' : roll < 0.24 ? 'large' : 'one';
  }
  if (work.shuffle !== false) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
  }
  return items;
}

export function galleryHtml(work) {
  const items = galleryItems(work);
  if (!items.length) return '';
  return `<ul class="wk-gallery">${items
    .map(
      (g) =>
        `<li class="wk-g-${g.size}"><button type="button" data-wk-zoom="${g.i}" aria-label="${esc(g.alt || g.caption || '写真を大きく見る')}"><img src="${esc(g.src)}" alt="${esc(g.alt || '')}" loading="lazy" decoding="async" /></button>${g.caption ? `<span class="wk-cap">${esc(g.caption)}</span>` : ''}</li>`,
    )
    .join('')}</ul>`;
}

// ---------- 見た目 ----------

export const CARD_CSS = `
.wk-wrap { container-type: inline-size; }
.wk-wrap.has-m .wk-m { display: none; }
@container (max-width: ${NARROW}px) {
  .wk-wrap.has-m .wk-d { display: none; }
  .wk-wrap.has-m .wk-m { display: block; }
}
.wk-card {
  position: relative; display: block; width: 100%; overflow: hidden; isolation: isolate;
  container-type: inline-size; border-radius: 3px; text-shadow: none; line-height: 1.4;
  user-select: none; -webkit-user-select: none;
}
.wk-l { position: absolute; box-sizing: border-box; transform-origin: 50% 50%; }
.wk-media { overflow: hidden; }
.wk-media img, .wk-media video { display: block; width: 100%; height: 100%; pointer-events: none; }
.wk-empty { position: absolute; inset: 0; display: grid; place-items: center; font: 600 1.2cqw/1 monospace; letter-spacing: .2em; color: rgba(200,230,255,.45);
  background: repeating-linear-gradient(45deg, rgba(120,180,255,.08) 0 1cqw, transparent 1cqw 2cqw); }
.wk-text { display: flex; flex-direction: column; overflow: hidden; white-space: normal; overflow-wrap: anywhere; }
.wk-text > span { display: block; }
.wk-card .wk-button { display: flex; align-items: center; justify-content: center; white-space: nowrap; overflow: hidden; text-decoration: none;
  transition: filter .2s, transform .2s; cursor: pointer; }
.wk-card a.wk-button:hover { filter: brightness(1.15); }
.wk-card a.wk-button:has(.wk-bimg):hover { transform: scale(1.03); }
.wk-bimg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.wk-blabel { position: relative; }
.wk-gallery { list-style: none; margin: 14px 0 0; padding: 0; display: grid; gap: 6px; grid-auto-flow: dense;
  grid-template-columns: repeat(6, 1fr); grid-auto-rows: calc((100cqw - 30px) / 6); }
@container (max-width: ${NARROW}px) { .wk-gallery { grid-template-columns: repeat(3, 1fr); grid-auto-rows: calc((100cqw - 12px) / 3); } }
.wk-gallery li { position: relative; margin: 0; overflow: hidden; border-radius: 2px; background: rgba(120,180,255,.08); }
.wk-gallery .wk-g-wide { grid-column: span 2; }
.wk-gallery .wk-g-tall { grid-row: span 2; }
.wk-gallery .wk-g-large { grid-column: span 2; grid-row: span 2; }
.wk-gallery button { all: unset; display: block; width: 100%; height: 100%; cursor: zoom-in; }
.wk-gallery img { display: block; width: 100%; height: 100%; object-fit: cover; transition: transform .5s cubic-bezier(.2,.8,.2,1), filter .3s; }
.wk-gallery li:hover img { transform: scale(1.04); filter: brightness(1.1); }
.wk-gallery .wk-cap { position: absolute; left: 0; right: 0; bottom: 0; padding: 14px 8px 6px; font-size: 11px; line-height: 1.4; color: #e8f4ff;
  background: linear-gradient(transparent, rgba(0,0,0,.7)); pointer-events: none; opacity: 0; transition: opacity .3s; }
.wk-gallery li:hover .wk-cap, .wk-gallery button:focus-visible + .wk-cap { opacity: 1; }
`;

export function ensureStyles(doc = document) {
  if (doc.getElementById('wk-styles')) return;
  const style = doc.createElement('style');
  style.id = 'wk-styles';
  style.textContent = CARD_CSS;
  doc.head.append(style);
}

// 使っている書体だけ読む
export function loadFonts(layerLists, doc = document) {
  const need = new Set();
  for (const list of layerLists) for (const l of list ?? []) if (FONTS[l.font]?.g) need.add(l.font);
  for (const key of need) {
    const id = `wk-font-${key}`;
    if (doc.getElementById(id)) continue;
    const link = doc.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href = `https://fonts.googleapis.com/css2?family=${FONTS[key].g}&display=swap`;
    doc.head.append(link);
  }
}
