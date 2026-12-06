// サイトのアイコン一式を、管理画面で設定したファビコン（バックエンドの /site/favicon）から作る。
// 検索結果のアイコン（Google・Bing）や Safari・Chrome のお気に入りは、サイトと同じドメインの /favicon.ico・
// apple-touch-icon・manifest を見にくるので、別ドメイン（workers.dev）の画像だけでは出ない。
// そのため公開するとき（npm run deploy）に画像を取ってきて、quimaglet.studio の直下に置く。
// 管理画面でファビコンを替えたら、もう一度公開すると検索結果のアイコンも替わる
import { readFileSync } from 'node:fs';

// 書き出すファイル（index.html の <link> と対応）
export const ICON_LINKS = `<link rel="icon" href="/favicon.ico" sizes="48x48" />
    <link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png" />
    <link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
    <link rel="manifest" href="/site.webmanifest" />`;

async function source(api) {
  if (api) {
    try {
      const res = await fetch(`${api}/site/favicon`, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(String(res.status));
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      console.warn(`[icons] 管理画面のファビコンを読めなかったので public/favicon.png で作ります（${err.message}）`);
    }
  }
  return readFileSync('public/favicon.png');
}

// PNG をそのまま入れた .ico（Windows Vista 以降・すべての現行ブラウザと検索エンジンが読める）
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e);
    head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt16LE(1, e + 4); // planes
    head.writeUInt16LE(32, e + 6); // bpp
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p.data)]);
}

// ホーム画面のアイコン（iPhone 180・Android 192/512）の上下左右の余白（一辺の 14%。マークは真ん中の 72%）
const HOME_PAD = 0.14;
// マークを下へずらす量（一辺に対する割合。上の余白が 14% → 16.5%、下が 14% → 11.5%）
const HOME_DOWN = 0.025;

// { ファイル名: 中身 } を返す
export async function buildSiteIcons({ api, name, shortName, themeColor = '#000000' }) {
  const { default: sharp } = await import('sharp');
  const src = await source(api);
  const clear = { r: 0, g: 0, b: 0, alpha: 0 };
  // pad: まわりに空ける余白（一辺に対する割合）。ホーム画面のアイコンは角が丸く切られ、ほかのアプリと並ぶので、マークを小さめに置く
  const png = async (size, opts = {}) => {
    const inner = Math.round(size * (1 - 2 * (opts.pad ?? 0)));
    const edge = size - inner;
    let img = sharp(src).resize(inner, inner, { fit: 'contain', background: clear });
    if (edge > 0) {
      const a = Math.floor(edge / 2);
      // 下にうっすらした光（床の映り）があり、見た目のマークは上に寄っているので、その分だけ下げて上の余白を広くする
      const down = Math.min(a, Math.round(size * (opts.down ?? 0)));
      // sharp は 1 回の処理の中では余白より先に塗りつぶすので、余白を足した絵を作ってから塗る
      img = sharp(await img.png().toBuffer()).extend({
        top: a + down,
        bottom: edge - a - down,
        left: a,
        right: edge - a,
        background: clear,
      });
      img = sharp(await img.png().toBuffer());
    }
    // iOS はホーム画面・お気に入りのアイコンの透明部分を黒で塗るので、透明を残さない
    if (opts.flatten) img = img.flatten({ background: opts.flatten });
    return img.png({ compressionLevel: 9 }).toBuffer();
  };
  const [p16, p32, p48, p96, p180, p192, p512] = await Promise.all([
    png(16),
    png(32),
    png(48),
    png(96),
    png(180, { flatten: '#000000', pad: HOME_PAD, down: HOME_DOWN }),
    png(192, { pad: HOME_PAD, down: HOME_DOWN }),
    png(512, { pad: HOME_PAD, down: HOME_DOWN }),
  ]);
  const manifest = {
    name,
    short_name: shortName,
    start_url: '/',
    display: 'browser',
    background_color: themeColor,
    theme_color: themeColor,
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
  return {
    'favicon.ico': ico([
      { size: 16, data: p16 },
      { size: 32, data: p32 },
      { size: 48, data: p48 },
    ]),
    'favicon-96x96.png': p96,
    'apple-touch-icon.png': p180,
    'icon-192.png': p192,
    'icon-512.png': p512,
    'site.webmanifest': JSON.stringify(manifest, null, 2) + '\n',
  };
}
