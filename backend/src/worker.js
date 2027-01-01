// quimaglet のサイトの中身（文章・お知らせ・グッズ）を出し入れするバックエンド（Cloudflare Workers）。
// 同じコードを 2 つの Worker として動かす（wrangler.toml）。
//   public（quimaglet-api）  … サイトが読む。GET /api/content（公開中のお知らせだけ）、GET /images/…（アップロードした画像）。
//     POST /api/hit は訪問などの件数を 1 増やす
//   admin（quimaglet-admin） … 管理画面（admin/ の静的ファイル）と、書き換えの API。Worker ごと Cloudflare Access で守る。
//     Access を通ってきた人だけが使える（Cf-Access-Jwt-Assertion を確かめる）
//
// 中身は D1 の content 表に JSON 1 つで持つ（版番号つき。保存のたびに revisions に版を残す）。
// 画像も D1 の images 表に持つ（管理画面で長い辺 1600px までの WebP に縮めてから送るので、1 枚数百 KB）。
// 形は public/content.json と同じ { pages: { about, works, goods, contact }, news: [...] }。
// お知らせ 1 件：{ id, date, title, body, image, status: 'published' | 'draft', publishAt: ISO 文字列 か '' }

const MAX_DOC = 1_000_000; // 中身の JSON の上限（バイト）
const MAX_IMAGE = 1_900_000; // D1 の 1 行の上限（2MB）より少し小さく
const KEEP_REVISIONS = 300;
const IMAGE_TYPES = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif' };
// Works のカードの背景のループ動画。D1 の 1 行（2MB）に入らないので media_chunks に 1.8MB ずつ分けて持ち、/media/… で Range 付きで配る
const MEDIA_TYPES = { 'video/mp4': 'mp4', 'video/webm': 'webm' };
const MAX_MEDIA = 16_000_000; // 5〜10 秒・720p なら数 MB
const CHUNK = 1_800_000;
const FIRST_BYTES = 512 * 1024; // 続きを頼まれたときに 1 回で返す量の上限（再生を早く始めるため）

export default {
  async fetch(request, env) {
    try {
      return roleOf(request, env) === 'admin' ? await admin(request, env) : await publicApi(request, env);
    } catch (err) {
      console.error(err);
      return json({ error: 'server_error' }, 500);
    }
  },
};

// 手元で動かすとき（ROLE=dev）は 1 つの Worker で両方を受ける（サイトが読む所だけ公開側）
function roleOf(request, env) {
  if (env.ROLE !== 'dev') return env.ROLE;
  const path = new URL(request.url).pathname;
  return path === '/api/content' || path === '/api/hit' || path.startsWith('/images/') || path.startsWith('/media/') || path.startsWith('/site/') ? 'public' : 'admin';
}

// ---------- サイトが読む ----------

async function publicApi(request, env) {
  const url = new URL(request.url);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors() });
  if (url.pathname === '/api/hit' && request.method === 'POST') return hit(request, env);
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method_not_allowed' }, 405, cors());

  if (url.pathname === '/api/content') {
    const row = await env.DB.prepare('SELECT data, version FROM content WHERE id = 1').first();
    if (!row) return json({ error: 'empty' }, 404, cors());
    const doc = publicView(JSON.parse(row.data));
    return json(doc, 200, { ...cors(), 'Cache-Control': 'public, max-age=30' });
  }

  // サイトのファビコンとサムネイル（SNS で共有したときの画像）。index.html はいつもこの URL を指し、中身は管理画面で替える。
  // 管理画面でアップロードした画像ならそのまま返し、外の URL ならそこへ、未設定ならサイトに置いた既定の画像へ送る
  const site = url.pathname.match(/^\/site\/(favicon|og-image)$/);
  if (site) {
    const row = await env.DB.prepare('SELECT data FROM content WHERE id = 1').first();
    const doc = row ? JSON.parse(row.data) : {};
    const src = (site[1] === 'favicon' ? doc.site?.favicon : doc.site?.ogImage) ?? '';
    const own = `${url.origin}/images/`;
    const cache = { 'Cache-Control': 'public, max-age=300' };
    if (src.startsWith(own)) return image(request, env, src.slice(own.length), cache);
    const fallback = `${(env.SITE_URL ?? '').replace(/\/?$/, '/')}${site[1] === 'favicon' ? 'favicon.png' : 'og-image.jpg'}`;
    return new Response(null, { status: 302, headers: { ...cors(), ...cache, Location: /^https?:\/\//.test(src) ? src : fallback } });
  }

  if (url.pathname.startsWith('/images/')) {
    // 画像の名前は毎回新しいので、ずっと覚えてよい
    return image(request, env, decodeURIComponent(url.pathname.slice('/images/'.length)), {
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
  }

  if (url.pathname.startsWith('/media/')) return media(request, env, decodeURIComponent(url.pathname.slice('/media/'.length)));

  return json({ error: 'not_found' }, 404, cors());
}

// 訪問・作品・配信リンクの件数を 1 増やす（src/hit.js が送る）。日本時間の日ごとの件数だけを持ち、IP・Cookie・端末の情報は残さない
const HIT_EVENTS = ['visit', 'work_open', 'listen_click'];
const HIT_SOURCES = ['', 'instagram', 'youtube', 'tiktok', 'x'];
const MAX_HIT_ROWS = 500; // 1 日の行数の上限。でたらめな値を送られても、表が際限なく増えないように

export const hitDay = (now = Date.now()) => new Date(now + 9 * 3600_000).toISOString().slice(0, 10);

export function cleanHit(input) {
  const one = (v) => String(v ?? '').trim();
  const word = (v) => (v === '' || /^[\p{L}\p{M}\p{N}_.-]{1,64}$/u.test(v) ? v : 'other');
  const event = HIT_EVENTS.includes(input?.event) ? input.event : 'other';
  const source = one(input?.source).toLowerCase();
  return {
    event,
    source: HIT_SOURCES.includes(source) ? source : 'other',
    content: word(one(input?.content)),
    campaign: word(one(input?.campaign)),
    target: event === 'visit' ? '' : word(one(input?.target)),
  };
}

async function hit(request, env) {
  const origin = request.headers.get('Origin') ?? '';
  const local = env.ROLE === 'dev' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  if (!local && origin !== new URL(env.SITE_URL).origin) return json({ error: 'bad_origin' }, 403);
  const text = await request.text();
  if (text.length > 2000) return json({ error: 'too_large' }, 413);
  let input;
  try {
    input = JSON.parse(text);
  } catch {
    return json({ error: 'bad_json' }, 400);
  }
  const day = hitDay();
  let h = cleanHit(input);
  const keys = () => [day, h.event, h.source, h.content, h.campaign, h.target];
  const old = await env.DB.prepare('UPDATE hits SET n = n + 1 WHERE day = ? AND event = ? AND source = ? AND content = ? AND campaign = ? AND target = ?')
    .bind(...keys())
    .run();
  if (!old.meta.changes) {
    const { rows } = await env.DB.prepare('SELECT COUNT(*) AS rows FROM hits WHERE day = ?').bind(day).first();
    if (rows >= MAX_HIT_ROWS) h = { event: h.event, source: h.source, content: 'other', campaign: 'other', target: h.event === 'visit' ? '' : 'other' };
    await env.DB.prepare(
      'INSERT INTO hits (day, event, source, content, campaign, target, n) VALUES (?, ?, ?, ?, ?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1',
    )
      .bind(...keys())
      .run();
  }
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

// ループ動画を返す。動画の再生には Range（一部分だけ）の読み出しが要る（Safari は無いと再生しない）
async function media(request, env, key) {
  if (!/^[\w\-/]+\.(mp4|webm)$/.test(key)) return json({ error: 'not_found' }, 404, cors());
  const info = await env.DB.prepare('SELECT type, size FROM media WHERE key = ?').bind(key).first();
  if (!info) return json({ error: 'not_found' }, 404, cors());
  const size = info.size;
  let start = 0;
  let end = size - 1;
  let partial = false;
  const range = (request.headers.get('Range') ?? '').match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      // 「ここから最後まで」の頼み方には、最初の 512KB（D1 の 1 切れの中まで）だけ返す。
      // 全部を D1 から読んでから返すと、再生が始まるまで待たされるため（ブラウザは続きを自分で頼む）
      end = range[2] ? Math.min(Number(range[2]), size - 1) : Math.min(size - 1, start + FIRST_BYTES - 1, (Math.floor(start / CHUNK) + 1) * CHUNK - 1);
    } else {
      start = Math.max(0, size - Number(range[2]));
    }
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { ...cors(), 'Content-Range': `bytes */${size}` } });
    partial = true;
  }
  const headers = {
    ...cors(),
    'Content-Type': info.type,
    'Accept-Ranges': 'bytes',
    'Content-Length': String(end - start + 1),
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    ...(partial ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
  };
  if (request.method === 'HEAD') return new Response(null, { status: partial ? 206 : 200, headers });
  const { results } = await env.DB.prepare('SELECT idx, data FROM media_chunks WHERE key = ? AND idx BETWEEN ? AND ? ORDER BY idx')
    .bind(key, Math.floor(start / CHUNK), Math.floor(end / CHUNK))
    .all();
  const out = new Uint8Array(end - start + 1);
  let at = 0;
  for (const row of results) {
    const bytes = row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : Uint8Array.from(row.data);
    const base = row.idx * CHUNK;
    const from = Math.max(start, base) - base;
    const to = Math.min(end + 1, base + bytes.length) - base;
    out.set(bytes.subarray(from, to), at);
    at += to - from;
  }
  return new Response(out, { status: partial ? 206 : 200, headers });
}

// アップロードした画像を返す
async function image(request, env, key, headers) {
  if (!/^[\w\-/]+\.(webp|jpg|png|gif)$/.test(key)) return json({ error: 'not_found' }, 404, cors());
  const obj = await env.DB.prepare('SELECT type, data FROM images WHERE key = ?').bind(key).first();
  if (!obj) return json({ error: 'not_found' }, 404, cors());
  const bytes = obj.data instanceof ArrayBuffer ? new Uint8Array(obj.data) : Uint8Array.from(obj.data);
  return new Response(request.method === 'HEAD' ? null : bytes, {
    headers: { ...cors(), 'Content-Type': obj.type, 'X-Content-Type-Options': 'nosniff', ...headers },
  });
}

// 公開してよいものだけ：下書きと、公開日時がまだ来ていないお知らせを外し、内部の項目を落とす
export function publicView(doc, now = Date.now()) {
  const news = (doc.news ?? [])
    .filter((n) => n.status !== 'draft' && (!n.publishAt || Date.parse(n.publishAt) <= now))
    .map(({ date = '', title = '', body = '', image = '' }) => ({ date, title, body, image }));
  // site：検索エンジン・SNS 向けの設定（タイトル・説明文・キーワード・制作者・公式の外部ページ。src/seo.js）
  const { title = '', description = '', keywords = '', author = '', sameAs = '' } = doc.site ?? {};
  // 作品：下書きを外す
  const works = (doc.works ?? []).filter((w) => w.status !== 'draft').map(({ status, ...w }) => w);
  return { site: { title, description, keywords, author, sameAs }, pages: doc.pages ?? {}, news, members: doc.members ?? [], works };
}

// ---------- 管理画面 ----------

async function admin(request, env) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

  // 設定用：Access を通ってきたときの JWT から、AUD とチームのドメイン（iss）を読んで見せる（署名は確かめない。
  // どちらも秘密の値ではなく、これで中身を読み書きはできない）。ACCESS_AUD を設定する前に、ダッシュボードで値を探さずに済むように
  if (url.pathname === '/api/admin/access-info') {
    const token = request.headers.get('Cf-Access-Jwt-Assertion');
    if (!token) return json({ error: 'Cloudflare Access を通っていません（Access の設定が有効か確かめてください）' }, 400);
    try {
      const p = JSON.parse(b64text(token.split('.')[1]));
      return json({ ACCESS_TEAM_DOMAIN: p.iss, ACCESS_AUD: Array.isArray(p.aud) ? p.aud[0] : p.aud, email: p.email });
    } catch {
      return json({ error: 'bad_token' }, 400);
    }
  }

  const user = await accessUser(request, env);
  if (!user) return json({ error: 'unauthorized' }, 401);
  // 別のサイトから書き換えさせない（同じ所から来た書き換えだけ受ける）
  if (request.method !== 'GET') {
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return json({ error: 'bad_origin' }, 403);
  }

  const route = `${request.method} ${url.pathname}`;
  if (route === 'GET /api/admin/me') return json({ email: user, site: env.SITE_URL ?? '', publicBase: env.PUBLIC_BASE ?? '' });

  if (route === 'GET /api/admin/content') {
    const row = await env.DB.prepare('SELECT data, version, updated_at, updated_by FROM content WHERE id = 1').first();
    if (!row) return json({ doc: { pages: {}, news: [] }, version: 0 });
    return json({ doc: JSON.parse(row.data), version: row.version, updatedAt: row.updated_at, updatedBy: row.updated_by });
  }

  if (route === 'PUT /api/admin/content') {
    if (!(request.headers.get('Content-Type') ?? '').includes('application/json')) return json({ error: 'bad_type' }, 415);
    const text = await request.text();
    if (text.length > MAX_DOC) return json({ error: 'too_large' }, 413);
    let input;
    try {
      input = JSON.parse(text);
    } catch {
      return json({ error: 'bad_json' }, 400);
    }
    const doc = cleanDoc(input.doc);
    if (!doc) return json({ error: 'bad_doc' }, 400);
    const base = Number(input.baseVersion ?? 0);
    const now = new Date().toISOString();
    const cur = await env.DB.prepare('SELECT data, version FROM content WHERE id = 1').first();
    // ほかの人が先に保存していたら上書きしない
    if ((cur?.version ?? 0) !== base) return json({ error: 'conflict', version: cur?.version ?? 0 }, 409);
    const next = base + 1;
    const data = JSON.stringify(doc);
    const stmts = [];
    if (cur) {
      stmts.push(
        env.DB.prepare('UPDATE content SET data = ?, version = ?, updated_at = ?, updated_by = ? WHERE id = 1 AND version = ?').bind(
          data,
          next,
          now,
          user,
          base,
        ),
      );
    } else {
      stmts.push(env.DB.prepare('INSERT INTO content (id, data, version, updated_at, updated_by) VALUES (1, ?, ?, ?, ?)').bind(data, next, now, user));
    }
    stmts.push(env.DB.prepare('INSERT INTO revisions (version, data, at, by) VALUES (?, ?, ?, ?)').bind(next, data, now, user));
    stmts.push(env.DB.prepare('DELETE FROM revisions WHERE id NOT IN (SELECT id FROM revisions ORDER BY id DESC LIMIT ?)').bind(KEEP_REVISIONS));
    const [res] = await env.DB.batch(stmts);
    if (cur && !res.meta.changes) return json({ error: 'conflict' }, 409);
    return json({ ok: true, version: next, updatedAt: now });
  }

  // サイトの件数（日別）。作品の ID は題名に直せるよう、今の作品の一覧を添える
  if (route === 'GET /api/admin/hits') {
    const days = Math.min(400, Math.max(1, Math.floor(Number(url.searchParams.get('days'))) || 30));
    const [hits, cur] = await env.DB.batch([
      env.DB.prepare('SELECT day, event, source, content, campaign, target, n FROM hits WHERE day >= ? ORDER BY day DESC, event, n DESC LIMIT 5000').bind(
        hitDay(Date.now() - (days - 1) * 86400_000),
      ),
      env.DB.prepare('SELECT data FROM content WHERE id = 1'),
    ]);
    const works = cur.results[0] ? (JSON.parse(cur.results[0].data).works ?? []) : [];
    return json({ rows: hits.results, titles: Object.fromEntries(works.map((w) => [w.id, w.title])) });
  }

  if (route === 'GET /api/admin/revisions') {
    const { results } = await env.DB.prepare('SELECT id, version, at, by FROM revisions ORDER BY id DESC LIMIT 100').all();
    return json({ revisions: results });
  }
  const rev = url.pathname.match(/^\/api\/admin\/revisions\/(\d+)$/);
  if (request.method === 'GET' && rev) {
    const row = await env.DB.prepare('SELECT id, version, data, at, by FROM revisions WHERE id = ?').bind(Number(rev[1])).first();
    if (!row) return json({ error: 'not_found' }, 404);
    return json({ ...row, data: JSON.parse(row.data) });
  }

  if (route === 'POST /api/admin/images') {
    const type = (request.headers.get('Content-Type') ?? '').split(';')[0].trim();
    const ext = IMAGE_TYPES[type];
    if (!ext) return json({ error: 'bad_type' }, 415);
    const buf = await request.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > MAX_IMAGE) return json({ error: 'too_large' }, 413);
    if (sniff(new Uint8Array(buf, 0, Math.min(16, buf.byteLength))) !== ext) return json({ error: 'bad_image' }, 415);
    const d = new Date();
    const key = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${crypto.randomUUID()}.${ext}`;
    await env.DB.prepare('INSERT INTO images (key, type, data, at, by) VALUES (?, ?, ?, ?, ?)')
      .bind(key, type, buf, new Date().toISOString(), user)
      .run();
    return json({ url: `${(env.PUBLIC_BASE ?? '').replace(/\/$/, '')}/images/${key}`, key });
  }

  // 背景のループ動画（mp4・webm）。1.8MB ずつに分けて media_chunks に入れる
  if (route === 'POST /api/admin/media') {
    const type = (request.headers.get('Content-Type') ?? '').split(';')[0].trim();
    const ext = MEDIA_TYPES[type];
    if (!ext) return json({ error: 'bad_type' }, 415);
    const buf = await request.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > MAX_MEDIA) return json({ error: 'too_large' }, 413);
    const b = new Uint8Array(buf, 0, Math.min(16, buf.byteLength));
    const isMp4 = b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70; // ftyp
    const isWebm = b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
    if ((ext === 'mp4' && !isMp4) || (ext === 'webm' && !isWebm)) return json({ error: 'bad_media' }, 415);
    const d = new Date();
    const key = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${crypto.randomUUID()}.${ext}`;
    const chunks = Math.ceil(buf.byteLength / CHUNK);
    const stmts = [
      env.DB.prepare('INSERT INTO media (key, type, size, chunks, at, by) VALUES (?, ?, ?, ?, ?, ?)').bind(key, type, buf.byteLength, chunks, d.toISOString(), user),
    ];
    for (let i = 0; i < chunks; i++) {
      stmts.push(env.DB.prepare('INSERT INTO media_chunks (key, idx, data) VALUES (?, ?, ?)').bind(key, i, buf.slice(i * CHUNK, (i + 1) * CHUNK)));
    }
    await env.DB.batch(stmts);
    return json({ url: `${(env.PUBLIC_BASE ?? '').replace(/\/$/, '')}/media/${key}`, key });
  }

  // Media（メディア置き場）：アップロードした画像と動画の一覧
  if (route === 'GET /api/admin/library') {
    const base = (env.PUBLIC_BASE ?? '').replace(/\/$/, '');
    const [img, vid] = await env.DB.batch([
      env.DB.prepare('SELECT key, type, length(data) AS size, at, by FROM images ORDER BY at DESC'),
      env.DB.prepare('SELECT key, type, size, at, by FROM media ORDER BY at DESC'),
    ]);
    const items = [
      ...img.results.map((r) => ({ ...r, kind: 'image', url: `${base}/images/${r.key}` })),
      ...vid.results.map((r) => ({ ...r, kind: 'video', url: `${base}/media/${r.key}` })),
    ].sort((a, b) => (a.at < b.at ? 1 : -1));
    return json({ items });
  }
  // 消す。保存済みの中身で使っているものは消さない（先に外して保存してもらう）
  const lib = url.pathname.match(/^\/api\/admin\/library\/(image|video)\/(.+)$/);
  if (request.method === 'DELETE' && lib) {
    const key = decodeURIComponent(lib[2]);
    if (!/^[\w\-/]+\.(webp|jpg|png|gif|mp4|webm)$/.test(key)) return json({ error: 'not_found' }, 404);
    const cur = await env.DB.prepare('SELECT data FROM content WHERE id = 1').first();
    if (cur?.data.includes(key)) return json({ error: 'in_use' }, 409);
    if (lib[1] === 'image') await env.DB.prepare('DELETE FROM images WHERE key = ?').bind(key).run();
    else await env.DB.batch([env.DB.prepare('DELETE FROM media_chunks WHERE key = ?').bind(key), env.DB.prepare('DELETE FROM media WHERE key = ?').bind(key)]);
    return json({ ok: true });
  }

  return json({ error: 'not_found' }, 404);
}

// 受け取った中身を、決まった形にそろえる（知らない項目は捨てる）
export function cleanDoc(doc) {
  if (!doc || typeof doc !== 'object') return null;
  const s = (v, max = 20000) => String(v ?? '').slice(0, max);
  const p = doc.pages ?? {};
  const page = (x) => ({ title: s(x?.title, 200), body: s(x?.body) });
  const news = Array.isArray(doc.news) ? doc.news.slice(0, 500) : [];
  const goods = p.goods ?? {};
  return {
    // ファビコンとサムネイル（公開側の /site/favicon・/site/og-image が返す）と、検索エンジン・SNS 向けの設定（src/seo.js。空なら既定の文）
    site: {
      favicon: url(doc.site?.favicon),
      ogImage: url(doc.site?.ogImage),
      title: s(doc.site?.title, 120),
      description: s(doc.site?.description, 400),
      keywords: s(doc.site?.keywords, 1000),
      author: s(doc.site?.author, 200),
      sameAs: s(doc.site?.sameAs, 3000),
    },
    pages: {
      about: { title: s(p.about?.title, 200), main: s(p.about?.main), fill: (Array.isArray(p.about?.fill) ? p.about.fill : []).slice(0, 300).map((w) => s(w, 300)) },
      works: page(p.works),
      goods: {
        ...page(goods),
        items: (Array.isArray(goods.items) ? goods.items : []).slice(0, 200).map((it) => ({
          name: s(it?.name, 200),
          status: s(it?.status, 50),
          price: s(it?.price, 100),
          note: s(it?.note, 4000),
          image: url(it?.image),
          url: url(it?.url),
        })),
      },
      contact: page(p.contact),
    },
    // メンバー。部屋の楽器（instrument）に触れると、その前のチップからホログラムで映す
    members: (Array.isArray(doc.members) ? doc.members : []).slice(0, 20).map((m) => ({
      name: s(m?.name, 100),
      nameEn: s(m?.nameEn, 100),
      part: s(m?.part, 100),
      roles: s(m?.roles, 300),
      bio: s(m?.bio, 6000),
      image: url(m?.image),
      links: s(m?.links, 2000),
      instrument: ['gretsch', 'hb', 'bass', 'keyboard'].includes(m?.instrument) ? m.instrument : '',
    })),
    // 作品（カードのデザインは admin/works-render.js が描く）
    works: (Array.isArray(doc.works) ? doc.works : []).slice(0, 200).map((w) => cleanWork(w, s)),
    news: news.map((n) => ({
      id: /^[\w-]{1,64}$/.test(n?.id ?? '') ? n.id : crypto.randomUUID(),
      date: s(n?.date, 40),
      title: s(n?.title, 300),
      body: s(n?.body),
      image: url(n?.image),
      status: n?.status === 'draft' ? 'draft' : 'published',
      publishAt: n?.publishAt && !Number.isNaN(Date.parse(n.publishAt)) ? new Date(n.publishAt).toISOString() : '',
    })),
  };
}

// 作品 1 つ。レイヤーの項目は admin/works-render.js の説明と同じ
const LAYER_TYPES = ['media', 'text', 'button', 'shape'];
const FONT_KEYS = ['sans', 'serif', 'mincho', 'display', 'marker', 'hand', 'dot', 'mono'];
const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'lighten', 'color-dodge', 'difference', 'luminosity'];
function ratio(v) {
  const r = String(v ?? '').trim().match(/^(\d{1,4}(?:\.\d{1,3})?)\s*:\s*(\d{1,4}(?:\.\d{1,3})?)$/);
  if (!r) return '';
  const w = Number(r[1]);
  const h = Number(r[2]);
  return w > 0 && h > 0 && w / h >= 0.2 && w / h <= 5 ? `${w}:${h}` : '';
}
function cleanWork(w, s) {
  const n = (v, min, max, d = 0) => {
    const x = Number(v);
    return Number.isFinite(x) ? Math.min(max, Math.max(min, Math.round(x * 1000) / 1000)) : d;
  };
  const grid = (g) => {
    if (!g || !Array.isArray(g.items)) return null;
    const cols = Math.round(n(g.cols, 1, 12, 6));
    return {
      cols,
      gap: n(g.gap, 0, 40, 6),
      items: g.items.slice(0, 80).map((it) => {
        const w = Math.round(n(it?.w, 1, cols, 1));
        return {
          src: url(it?.src),
          c: Math.round(n(it?.c, 1, cols - w + 1, 1)),
          r: Math.round(n(it?.r, 1, 400, 1)),
          w,
          h: Math.round(n(it?.h, 1, 24, 1)),
          px: n(it?.px, 0, 100, 50),
          py: n(it?.py, 0, 100, 50),
        };
      }).filter((it) => it.src),
    };
  };
  const color = (v) => (/^#[0-9a-f]{6}$/i.test(String(v ?? '')) ? String(v).toLowerCase() : '');
  // src・href は決まった言葉（artwork・link:0 など）か URL
  const ref = (v) => {
    const t = String(v ?? '').trim();
    return /^(artwork|loop|(gallery|link|stream|video):\d{1,3})$/.test(t) ? t : url(t);
  };
  const layer = (l) => {
    const type = LAYER_TYPES.includes(l?.type) ? l.type : 'shape';
    const out = {
      id: /^[\w-]{1,32}$/.test(l?.id ?? '') ? l.id : crypto.randomUUID().slice(0, 8),
      type,
      name: s(l?.name, 80),
      x: n(l?.x, -500, 500),
      y: n(l?.y, -500, 500),
      w: n(l?.w, 0.1, 1000, 10),
      h: n(l?.h, 0.1, 1000, 10),
      r: n(l?.r, -360, 360),
      o: n(l?.o, 0, 1, 1),
    };
    if (l?.hidden) out.hidden = true;
    if (l?.locked) out.locked = true;
    if (BLENDS.includes(l?.blend) && l.blend !== 'normal') out.blend = l.blend;
    if (type === 'media') {
      Object.assign(out, {
        src: ref(l.src),
        fit: l.fit === 'contain' ? 'contain' : 'cover',
        px: n(l.px, 0, 100, 50),
        py: n(l.py, 0, 100, 50),
        blur: n(l.blur, 0, 20),
        bright: n(l.bright, 0, 300, 100),
        sat: n(l.sat, 0, 300, 100),
        radius: n(l.radius, 0, 50),
      });
    }
    if (type === 'text' || type === 'button') {
      Object.assign(out, {
        text: s(l.text, 2000),
        font: FONT_KEYS.includes(l.font) ? l.font : 'sans',
        size: n(l.size, 0.2, 60, 3),
        weight: n(l.weight, 100, 900, 400),
        color: color(l.color) || '#ffffff',
        ls: n(l.ls, -0.5, 2),
        lh: n(l.lh, 0.6, 4, 1.4),
        glow: n(l.glow, 0, 1),
      });
      if (l.italic) out.italic = true;
      if (l.upper) out.upper = true;
    }
    if (type === 'text') {
      out.align = ['left', 'center', 'right', 'justify'].includes(l.align) ? l.align : 'left';
      out.valign = ['top', 'middle', 'bottom'].includes(l.valign) ? l.valign : 'top';
    }
    if (type === 'button') {
      Object.assign(out, { href: ref(l.href), fill: color(l.fill) || '#bfe4ff', fa: n(l.fa, 0, 1, 1), line: color(l.line), lineW: n(l.lineW, 0, 5, 0.12), radius: n(l.radius, 0, 50, 50) });
      if (l.img) Object.assign(out, { img: ref(l.img), imgFit: l.imgFit === 'cover' ? 'cover' : 'contain' });
      if (l.img && l.imgText) out.imgText = true;
    }
    if (type === 'shape') {
      Object.assign(out, {
        fill: color(l.fill) || '#000000',
        fill2: color(l.fill2),
        a1: n(l.a1, 0, 1, 1),
        a2: n(l.a2, 0, 1, 1),
        angle: n(l.angle, -360, 360, 180),
        radius: n(l.radius, 0, 50),
        line: color(l.line),
        lineW: n(l.lineW, 0, 5),
      });
    }
    return out;
  };
  const layers = (v) => (Array.isArray(v) && v.length ? v.slice(0, 60).map(layer) : null);
  const card = w?.card ?? {};
  return {
    id: /^[\w-]{1,64}$/.test(w?.id ?? '') ? w.id : crypto.randomUUID(),
    type: w?.type === 'visual' ? 'visual' : 'music',
    status: w?.status === 'draft' ? 'draft' : 'published',
    category: s(w?.category, 80),
    title: s(w?.title, 200),
    titleEn: s(w?.titleEn, 200),
    date: /^\d{4}(-\d{2}(-\d{2})?)?$/.test(w?.date ?? '') ? w.date : '',
    summary: s(w?.summary, 2000),
    credits: s(w?.credits, 3000),
    artwork: url(w?.artwork),
    streaming: s(w?.streaming, 3000),
    videos: s(w?.videos, 3000),
    links: s(w?.links, 3000),
    loop: { src: url(w?.loop?.src), poster: url(w?.loop?.poster) },
    gallery: (Array.isArray(w?.gallery) ? w.gallery : []).slice(0, 80).map((g) => ({
      src: url(g?.src),
      alt: s(g?.alt, 300),
      caption: s(g?.caption, 300),
      w: n(g?.w, 0, 20000),
      h: n(g?.h, 0, 20000),
      size: ['auto', 'one', 'wide', 'tall', 'large'].includes(g?.size) ? g.size : 'auto',
    })),
    shuffle: w?.shuffle !== false,
    // 写真の自由な配置（PC・スマホ。null なら自動の並び。admin/works-render.js の galleryHtml）
    grid: { d: grid(w?.grid?.d), m: grid(w?.grid?.m) },
    card: {
      template: ['text', 'cinema', 'jacket', 'poster', 'gallery'].includes(card.template) ? card.template : '',
      // 一覧の中での幅と、デスクトップ・スマホそれぞれの縦横比（admin/works-render.js の SIZES・RATIOS）
      size: ['full', 'half', 'third'].includes(card.size) ? card.size : 'full',
      sizeM: ['full', 'half', 'third'].includes(card.sizeM) ? card.sizeM : 'full',
      // 縦横比は自由な値（admin/works-render.js の parseRatio と同じ決まり）
      rd: ratio(card.rd) || '16:9',
      rm: ratio(card.rm) || '4:5',
      bg: color(card.bg),
      d: layers(card.d),
      m: layers(card.m),
    },
  };
}

// 画像やリンクに使ってよいもの：http(s) の URL か、サイトの中のパス（images/…）
function url(v) {
  const t = String(v ?? '').trim().slice(0, 2000);
  if (!t) return '';
  if (/^https?:\/\//i.test(t)) return t;
  if (/^[\w\-./]+$/.test(t) && !t.includes('..')) return t;
  return '';
}

function sniff(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
  return '';
}

// ---------- Cloudflare Access ----------
// Access を通ってきたリクエストには、署名つきの JWT（Cf-Access-Jwt-Assertion）が付く。
// チームの公開鍵で署名を確かめ、この管理画面用（ACCESS_AUD）で期限内なら、そのメールアドレスを返す

let certs = { at: 0, keys: [] };

async function accessUser(request, env) {
  if (env.DEV_AUTH_BYPASS === '1') return 'dev@localhost'; // 手元で動かすときだけ（.dev.vars）
  const team = (env.ACCESS_TEAM_DOMAIN ?? '').replace(/\/$/, '');
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token || !team || !env.ACCESS_AUD) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header;
  let payload;
  try {
    header = JSON.parse(b64text(parts[0]));
    payload = JSON.parse(b64text(parts[1]));
  } catch {
    return null;
  }
  if (header.alg !== 'RS256') return null;
  let jwk = (await teamKeys(team)).find((k) => k.kid === header.kid);
  if (!jwk) jwk = (await teamKeys(team, true)).find((k) => k.kid === header.kid); // 鍵が替わった直後
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64bytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) return null;
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  const now = Date.now() / 1000;
  if (!aud.includes(env.ACCESS_AUD) || payload.iss !== team || !(payload.exp > now) || (payload.nbf && payload.nbf > now + 60)) return null;
  return payload.email || payload.sub || null;
}

async function teamKeys(team, force = false) {
  if (!force && certs.keys.length && Date.now() - certs.at < 3600_000) return certs.keys;
  const res = await fetch(`${team}/cdn-cgi/access/certs`);
  if (!res.ok) return certs.keys;
  const body = await res.json();
  certs = { at: Date.now(), keys: body.keys ?? [] };
  return certs.keys;
}

function b64bytes(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
function b64text(s) {
  return new TextDecoder().decode(b64bytes(s));
}

// ---------- 返事 ----------

function cors() {
  return { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'Access-Control-Max-Age': '86400' };
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', ...headers },
  });
}
