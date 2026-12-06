// 検索エンジンと SNS 向けの設定（タイトル・説明文・キーワード・制作者・公式の外部ページ）。
// 中身は管理画面の「サイト設定」で書き換える（content の site）。空の項目は下の既定を使う。
//   ・公開するとき（vite build）：vite.config.js が管理画面の設定を読んで index.html の <head> に書き込む
//     （JavaScript を動かさない検索エンジンや SNS のリンクの表示も、これを読む）
//   ・開いたとき：管理画面で変えた後まだ公開し直していなくても、読み込んだ設定で <head> を書き換える（applySeo）
// 制作者（author）は画面には出さず、<head> の meta と構造化データ（JSON-LD）、/humans.txt にだけ書く

export const SITE_URL = 'https://quimaglet.studio/';

export const DEFAULT_SEO = {
  title: 'quimaglet ~きまぐれ~ 公式サイト | QUIMAGLET OFFICIAL STUDIO',
  description:
    'ここは、社会に疲れた人々に寄り添う音楽的表現を探求するアーティスト集団 quimaglet の制作スタジオです。音楽・映像・アートワーク・ライブ演出をデザインし、独自の世界観を作り上げます。スタジオでは球体型制作支援ロボット Lovvy が、お知らせ・作品・グッズ・メンバーなど様々な情報を提示してくれます。',
  keywords:
    'quimaglet, きまぐれ, キマグレ, QUIMAGLET, バンド, アーティスト集団, 相模原, 淵野辺, 神奈川, インディーズ, オルタナティブ, ジャズ, ボサノヴァ, 渡辺美月, 熱田悠馬, 内田泰河, 浅葉英汰, 公式サイト',
  author: 'Yuuma Atsuta 熱田悠馬',
  sameAs: '',
};

// 設定と既定を合わせる（空の項目は既定）
export function seoFields(site = {}) {
  const pick = (k) => String(site?.[k] ?? '').trim() || DEFAULT_SEO[k];
  return {
    title: pick('title'),
    description: pick('description'),
    keywords: pick('keywords'),
    author: pick('author'),
    // 公式 SNS・配信ページなど（1 行に 1 つ。「名前 URL」でも URL だけでもよい）
    sameAs: String(site?.sameAs ?? DEFAULT_SEO.sameAs)
      .split(/\n/)
      .map((l) => l.match(/https?:\/\/\S+/)?.[0])
      .filter(Boolean),
  };
}

// 公式の外部ページの URL から、共有したときに付く追跡用の文字（?si=… ?utm_source=… など）を外す
const TRACKING = /^(utm_\w+|si|rpxt|igsh|igshid|fbclid|gclid|feature|ref|ref_src)$/i;
export function cleanUrl(raw) {
  try {
    const u = new URL(raw);
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
    u.hash = '';
    return u.toString().replace(/\?$/, '');
  } catch {
    return '';
  }
}
const urlKey = (u) => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '').toLowerCase();

// 公式の外部ページ（サイト設定の「公式リンク」と Contact の本文の URL を合わせ、重複を除く）
export function officialLinks(site, pages = {}) {
  const urls = [...seoFields(site).sameAs, ...(String(pages?.contact?.body ?? '').match(/https?:\/\/[^\s<>"）)]+/g) ?? [])];
  const seen = new Set();
  return urls.map(cleanUrl).filter((u) => u && !seen.has(urlKey(u)) && seen.add(urlKey(u)));
}

// Works の本文（「1st single『入水』（2024.07）」の下に URL が並ぶ形）から作品の一覧を読む
export function parseWorks(body) {
  return String(body ?? '')
    .split(/\n\s*\n/)
    .map((block) => {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      const m = lines[0]?.match(/^(.*?)[『「](.+?)[』」]\s*[（(]\s*(\d{4})(?:[./-](\d{1,2}))?/);
      if (!m) return null;
      const urls = lines.slice(1).map((l) => l.match(/https?:\/\/\S+/)?.[0]).filter(Boolean).map(cleanUrl);
      return {
        kind: m[1].trim(),
        name: m[2].trim(),
        date: m[4] ? `${m[3]}-${m[4].padStart(2, '0')}` : m[3],
        urls,
      };
    })
    .filter(Boolean);
}

const BAND_ID = `${SITE_URL}#band`;
const SITE_ID = `${SITE_URL}#website`;
// 構造化データの画像はこのドメインに置いたもの（公開するときに vite.config.js が書き出す）
export const LOGO_URL = `${SITE_URL}icon-512.png`;
export const SHARE_IMAGE_URL = `${SITE_URL}share-image.jpg`;

// 構造化データ（Google などが読む、サイトとバンドの説明）
// 作品の一覧：管理画面の Works（works）があればそれを、なければ Works の本文から読む
export function seoWorks(works, pages = {}) {
  const list = (works ?? []).filter((w) => w?.title);
  if (!list.length) return parseWorks(pages?.works?.body).map((w) => ({ ...w, type: 'music' }));
  const urls = (text) => String(text ?? '').match(/https?:\/\/[^\s<>"）)]+/g) ?? [];
  return list.map((w) => ({
    type: w.type,
    kind: w.category ?? '',
    name: w.title,
    nameEn: w.titleEn ?? '',
    date: w.date ?? '',
    summary: w.summary ?? '',
    credits: w.credits ?? '',
    image: /^https?:/.test(w.artwork ?? '') ? w.artwork : '',
    urls: [...urls(w.streaming), ...urls(w.videos), ...urls(w.links)].map(cleanUrl).filter(Boolean),
  }));
}

export function structuredData(site, { members = [], pages = {}, works: workList = [] } = {}) {
  const f = seoFields(site);
  const creator = { '@type': 'Person', name: f.author };
  const email = String(pages?.contact?.body ?? '').match(/[\w.+-]+@[\w-]+\.[\w.-]+/)?.[0];
  const sameAs = officialLinks(site, pages);
  const all = seoWorks(workList, pages);
  const works = all.filter((w) => w.type !== 'visual');
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      '@id': SITE_ID,
      // 検索結果に出るサイト名
      name: 'quimaglet',
      alternateName: ['きまぐれ', 'QUIMAGLET', 'QUIMAGLET OFFICIAL STUDIO', f.title],
      url: SITE_URL,
      inLanguage: 'ja',
      description: f.description,
      publisher: { '@id': BAND_ID },
      author: creator,
      creator,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'MusicGroup',
      '@id': BAND_ID,
      name: 'quimaglet',
      alternateName: ['きまぐれ', 'キマグレ', 'QUIMAGLET'],
      url: SITE_URL,
      description: f.description,
      foundingDate: '2023',
      foundingLocation: { '@type': 'Place', name: '神奈川県相模原市' },
      genre: ['Pop', 'Alternative', 'Jazz', 'Bossa Nova', 'Indie'],
      logo: LOGO_URL,
      image: SHARE_IMAGE_URL,
      ...(email ? { email } : {}),
      ...(members.length
        ? {
            // バンドの中での担当は OrganizationRole で書く（Person には roleName が無い）
            member: members
              .filter((m) => m?.name)
              .map((m) => ({
                '@type': 'OrganizationRole',
                ...(m.part ? { roleName: m.part } : {}),
                member: {
                  '@type': 'Person',
                  name: m.name,
                  ...(m.nameEn ? { alternateName: m.nameEn } : {}),
                  ...(m.roles ? { jobTitle: m.roles } : {}),
                },
              })),
          }
        : {}),
      ...(works.length
        ? {
            track: works.map((w) => ({
              '@type': 'MusicRecording',
              name: w.name,
              ...(w.nameEn ? { alternateName: w.nameEn } : {}),
              ...(w.date ? { datePublished: w.date } : {}),
              ...(w.summary ? { description: w.summary } : {}),
              ...(w.image ? { image: w.image } : {}),
              byArtist: { '@id': BAND_ID },
              ...(w.urls[0] ? { url: w.urls[0] } : {}),
              ...(w.urls.length > 1 ? { sameAs: w.urls.slice(1) } : {}),
            })),
          }
        : {}),
      ...(sameAs.length ? { sameAs } : {}),
    },
  ];
}

// 検索エンジンが読む本文（About・Works・News・Members・Goods・Contact）。画面は 3D の部屋なので、
// 同じ文章を見えない形で HTML に置く（読み上げでもそのまま読める）。公開するときに vite.config.js が書き込む
const bodyText = (text) =>
  String(text ?? '')
    .trim()
    .split(/\n\s*\n/)
    .map((p) => `<p>${p.split('\n').map(linkify).join('<br />')}</p>`)
    .join('');
function linkify(line) {
  return esc(line).replace(/https?:\/\/[^\s<>"）)]+/g, (u) => {
    const href = cleanUrl(u.replace(/&amp;/g, '&'));
    return href ? `<a href="${esc(href)}" rel="noopener">${u}</a>` : u;
  });
}
export function seoBodyHtml(doc = {}) {
  const pages = doc.pages ?? {};
  const out = [];
  const section = (id, title, html) => html && out.push(`<section id="seo-${id}"><h2>${esc(title)}</h2>${html}</section>`);
  section('about', pages.about?.title || 'About', bodyText(pages.about?.main));
  const members = (doc.members ?? []).filter((m) => m?.name);
  section(
    'members',
    'Members',
    members.length
      ? `<ul>${members
          .map(
            (m) =>
              `<li><h3>${esc(m.name)}${m.nameEn ? ` (${esc(m.nameEn)})` : ''}</h3>` +
              `<p>${[m.part, m.roles].filter(Boolean).map(esc).join(' / ')}</p>${m.bio ? `<p>${esc(m.bio)}</p>` : ''}</li>`,
          )
          .join('')}</ul>`
      : '',
  );
  const works = seoWorks(doc.works, pages);
  section(
    'works',
    pages.works?.title || 'Works',
    (doc.works?.length && pages.works?.body?.trim() ? bodyText(pages.works.body) : '') +
      (doc.works?.length
        ? works
            .map(
              (w) =>
                `<article><h3>${esc(w.name)}${w.nameEn ? ` (${esc(w.nameEn)})` : ''}</h3>` +
                (w.kind || w.date ? `<p>${[w.kind && esc(w.kind), w.date && `<time>${esc(w.date)}</time>`].filter(Boolean).join(' / ')}</p>` : '') +
                (w.summary ? bodyText(w.summary) : "") +
                (w.credits ? bodyText(w.credits) : "") +
                (w.urls.length ? `<ul>${w.urls.map((u) => `<li><a href="${esc(u)}" rel="noopener">${esc(u)}</a></li>`).join('')}</ul>` : '') +
                '</article>',
            )
            .join('')
        : bodyText(pages.works?.body)),
  );
  const news = (doc.news ?? []).filter((n) => n?.title);
  section(
    'news',
    'News',
    news.length
      ? news
          .map(
            (n) =>
              `<article><h3>${esc(n.title)}</h3>${n.date ? `<p><time>${esc(n.date)}</time></p>` : ''}${bodyText(n.body)}</article>`,
          )
          .join('')
      : '',
  );
  const goods = (pages.goods?.items ?? []).filter((g) => g?.name);
  section(
    'goods',
    pages.goods?.title || 'Goods',
    bodyText(pages.goods?.body) +
      (goods.length
        ? `<ul>${goods
            .map((g) => `<li>${esc(g.name)}${[g.price, g.status].filter(Boolean).map((x) => ` ${esc(x)}`).join('')}${g.note ? ` — ${esc(g.note)}` : ''}</li>`)
            .join('')}</ul>`
        : ''),
  );
  section('contact', pages.contact?.title || 'Contact', bodyText(pages.contact?.body));
  return out.length ? `<div class="sr-only" id="seo-content">${out.join('')}</div>` : '';
}

// <head> に書く meta の一覧（[属性名, 値, content]）
function metaList(f) {
  return [
    ['name', 'description', f.description],
    ['name', 'keywords', f.keywords],
    ['name', 'author', f.author],
    ['name', 'creator', f.author],
    ['property', 'og:title', f.title],
    ['property', 'og:description', f.description],
    ['name', 'twitter:title', f.title],
    ['name', 'twitter:description', f.description],
  ];
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// JSON-LD を <script> の中に安全に入れる（</script> で閉じられないように）
const ldJson = (data) => JSON.stringify(data).replace(/</g, '\\u003c');

// 公開するときに index.html へ書き込む分（vite.config.js）
export function seoHeadHtml(site, opts) {
  const f = seoFields(site);
  return [
    `<title>${esc(f.title)}</title>`,
    ...metaList(f).map(([attr, key, content]) => `<meta ${attr}="${key}" content="${esc(content)}" />`),
    `<script type="application/ld+json" id="seo-ld">${ldJson(structuredData(site, opts))}</script>`,
  ].join('\n    ');
}

// 開いたときに、読み込んだ設定で <head> を書き換える
export function applySeo(site, opts) {
  if (typeof document === 'undefined') return;
  const f = seoFields(site);
  document.title = f.title;
  for (const [attr, key, content] of metaList(f)) {
    let el = document.head.querySelector(`meta[${attr}="${key}"]`);
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute(attr, key);
      document.head.append(el);
    }
    el.setAttribute('content', content);
  }
  let ld = document.getElementById('seo-ld');
  if (!ld) {
    ld = document.createElement('script');
    ld.type = 'application/ld+json';
    ld.id = 'seo-ld';
    document.head.append(ld);
  }
  ld.textContent = ldJson(structuredData(site, opts));
  const desc = document.getElementById('site-desc');
  if (desc) desc.textContent = f.description;
}

// /humans.txt（サイトを作った人。画面には出さない）
export function humansTxt(site) {
  const f = seoFields(site);
  return `/* TEAM */\nSite: ${SITE_URL}\nDesign & Development: ${f.author}\n\n/* SITE */\nLanguage: Japanese\nStandards: HTML5, CSS3, WebGL (three.js)\n`;
}
