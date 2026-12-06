import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv } from 'vite';
import { SITE_URL, humansTxt, seoBodyHtml, seoFields, seoHeadHtml } from './src/seo.js';
import { ICON_LINKS, buildSiteIcons } from './scripts/lib/siteIcons.mjs';

const ICON_TYPES = { '.ico': 'image/x-icon', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

// 検索エンジン・SNS 向けの設定（管理画面の「サイト設定」）を、公開するときに index.html へ書き込む（src/seo.js）。
// 管理画面の設定はバックエンドの /api/content から読む。読めなければ public/content.json、それもなければ既定の文
export default defineConfig(({ mode }) => {
  const api = (loadEnv(mode, process.cwd(), 'VITE_').VITE_CONTENT_API ?? '').replace(/\/$/, '');
  let content = null;
  const load = async () => {
    if (content) return content;
    try {
      const res = await fetch(`${api}/api/content`, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) throw new Error(String(res.status));
      content = await res.json();
    } catch (err) {
      console.warn(`[seo] 管理画面の設定を読めなかったので、控えか既定の文で書きます（${err.message}）`);
      try {
        content = JSON.parse(readFileSync('public/content.json', 'utf8'));
      } catch {
        content = {};
      }
    }
    return content;
  };
  let icons = null;
  const loadIcons = () =>
    (icons ??= buildSiteIcons({
      api,
      name: 'QUIMAGLET OFFICIAL STUDIO',
      shortName: 'quimaglet',
    }));
  // 構造化データの画像（src/seo.js の SHARE_IMAGE_URL）。管理画面のサムネイルを、このドメインの /share-image.jpg に書き出す
  const loadShareImage = async () => {
    const { default: sharp } = await import('sharp');
    let src;
    try {
      const res = await fetch(`${api}/site/og-image`, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(String(res.status));
      src = Buffer.from(await res.arrayBuffer());
    } catch (err) {
      console.warn(`[seo] 管理画面のサムネイルを読めなかったので public/og-image.jpg を使います（${err.message}）`);
      src = readFileSync('public/og-image.jpg');
    }
    return sharp(src).flatten({ background: '#000000' }).jpeg({ quality: 85, mozjpeg: true }).toBuffer();
  };

  return {
    plugins: [
      {
        name: 'quimaglet-seo',
        // 開発サーバーでもサイト直下のアイコンを返す
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            const name = (req.url ?? '').split('?')[0].slice(1);
            const ext = name.slice(name.lastIndexOf('.'));
            if (!['favicon.ico', 'favicon-96x96.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'site.webmanifest'].includes(name)) return next();
            const files = await loadIcons();
            res.setHeader('Content-Type', ICON_TYPES[ext]);
            res.end(files[name]);
          });
        },
        async transformIndexHtml(html) {
          const doc = await load();
          const head = seoHeadHtml(doc.site, { members: doc.members ?? [], pages: doc.pages ?? {}, works: doc.works ?? [] });
          const desc = seoFields(doc.site).description.replace(/&/g, '&amp;').replace(/</g, '&lt;');
          return html
            .replace(/<!-- icons:start -->[\s\S]*?<!-- icons:end -->/, ICON_LINKS)
            .replace(/<!-- seo-body:start -->[\s\S]*?<!-- seo-body:end -->/, () => seoBodyHtml(doc))
            .replace(/<!-- seo:start -->[\s\S]*?<!-- seo:end -->/, `<!-- seo:start -->\n    ${head}\n    <!-- seo:end -->`)
            .replace('<p class="sr-only" id="site-desc"></p>', `<p class="sr-only" id="site-desc">${desc}</p>`);
        },
        // 制作者（/humans.txt）と、検索エンジンに知らせるページの一覧（/sitemap.xml）
        async generateBundle() {
          const doc = await load();
          this.emitFile({ type: 'asset', fileName: 'humans.txt', source: humansTxt(doc.site) });
          for (const [fileName, source] of Object.entries(await loadIcons())) {
            this.emitFile({ type: 'asset', fileName, source });
          }
          this.emitFile({ type: 'asset', fileName: 'share-image.jpg', source: await loadShareImage() });
          const today = new Date().toISOString().slice(0, 10);
          this.emitFile({
            type: 'asset',
            fileName: 'sitemap.xml',
            source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${SITE_URL}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>1.0</priority></url>\n</urlset>\n`,
          });
        },
      },
    ],
  };
});
