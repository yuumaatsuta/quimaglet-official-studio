// 管理画面の Access：サイトの訪問・作品・配信リンクの件数（GET /api/admin/hits）を見せる。
// スマホでも横に動かさず読めるように、合計・日別・流入元・作品に分けて並べる
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const EVENTS = { visit: '訪問', work_open: '作品を見た', listen_click: '配信リンク' };
const SOURCES = { instagram: 'Instagram', youtube: 'YouTube', tiktok: 'TikTok', x: 'X', other: 'その他' };
const PLACES = { story: 'ストーリー', bio: 'プロフィール', profile: 'プロフィール', description: '概要欄', channel: 'チャンネル' };
const TEST = 'claude_check'; // 公開したときの動作確認の分。数に入れない
let range = 7;

// SNS に貼る計測用リンク（utm_source・utm_content・utm_campaign が上の「流入元」に出る）
const LINKS = [
  ['instagram', 'bio', 'Instagram プロフィール', 'アプリの「プロフィールを編集」→「リンク」'],
  ['instagram', 'story', 'Instagram ストーリー', '投稿を作るときのリンクスタンプ'],
  ['youtube', 'channel', 'YouTube チャンネル', 'Studio の「カスタマイズ」→「プロフィール」→「リンク」'],
  ['youtube', 'description', 'YouTube 通常動画', '動画の「詳細」→「説明」。ショートの説明欄では押せません'],
];

function drawLinks() {
  const box = document.getElementById('hits-links');
  box.innerHTML = '<h3>計測用リンク</h3>' + LINKS.map(([source, content, name, where]) => {
    const url = `https://quimaglet.studio/?utm_source=${source}&utm_medium=social&utm_campaign=opening_2027&utm_content=${content}`;
    return `<div class="hits-link"><div><b>${name}</b><small>${where}</small></div><button type="button" aria-label="${name}のリンクをコピー">コピー</button><code>${esc(url)}</code></div>`;
  }).join('');
  box.onclick = async (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    const code = button.parentElement.querySelector('code');
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = 'コピー済み';
    } catch {
      getSelection().selectAllChildren(code); // コピーできない環境では選択だけする
      button.textContent = '選択しました';
    }
    setTimeout(() => (button.textContent = 'コピー'), 2000);
  };
}

const jstDay = (ago) => new Date(Date.now() + 9 * 3600e3 - ago * 86400e3).toISOString().slice(0, 10);
const dayLabel = (day) => `${+day.slice(5, 7)}/${+day.slice(8)}（${'日月火水木金土'[new Date(`${day}T00:00:00Z`).getUTCDay()]}）`;
const num = (n) => Number(n ?? 0).toLocaleString('ja-JP');

// rows を key ごとに、出来事別の件数へまとめる
function group(rows, key) {
  const map = new Map();
  for (const r of rows) {
    const k = key(r);
    const g = map.get(k) ?? { row: r };
    g[r.event] = (g[r.event] ?? 0) + r.n;
    map.set(k, g);
  }
  return [...map.values()];
}

// head の 1 列目は名前、残りは数字。names は [見出し, 小さな補足]
function table(title, head, rows) {
  if (!rows.length) return '';
  return `<h3>${title}</h3><table class="hits-table"><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows
    .map(([[name, sub], ...n]) => `<tr><th scope="row">${esc(name)}${sub ? `<small>${esc(sub)}</small>` : ''}</th>${n.map((v) => `<td${v ? '' : ' class="zero"'}>${num(v)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
}

export async function loadHits(api) {
  drawLinks();
  const box = document.getElementById('hits-list');
  box.textContent = '読み込み中…';
  try {
    const { rows, titles } = await api('/api/admin/hits?days=90');
    const all = rows.filter((r) => r.campaign !== TEST);
    const draw = () => {
      const from = jstDay(range - 1);
      const now = all.filter((r) => r.day >= from);
      const sum = Object.fromEntries(Object.keys(EVENTS).map((k) => [k, now.reduce((n, r) => n + (r.event === k ? r.n : 0), 0)]));
      const byDay = group(now, (r) => r.day).sort((a, b) => (a.row.day < b.row.day ? 1 : -1));
      const bySource = group(now.filter((r) => r.event !== 'work_open'), (r) => JSON.stringify([r.source, r.content, r.campaign]))
        .sort((a, b) => (b.visit ?? 0) - (a.visit ?? 0));
      const byWork = group(now.filter((r) => r.target), (r) => r.target).sort((a, b) => (b.work_open ?? 0) - (a.work_open ?? 0));
      box.innerHTML =
        `<div class="hits-range" role="group" aria-label="期間">${[7, 30, 90].map((d) => `<button type="button" data-days="${d}" aria-pressed="${d === range}">${d}日</button>`).join('')}</div>` +
        `<dl class="hits-sum">${Object.entries(EVENTS).map(([k, label]) => `<div><dt>${label}</dt><dd>${num(sum[k])}</dd></div>`).join('')}</dl>` +
        (now.length ? '' : '<p>この期間の件数はまだありません。</p>') +
        table('日別', ['日付', '訪問', '作品', '配信'], byDay.map((g) => [[dayLabel(g.row.day)], g.visit, g.work_open, g.listen_click])) +
        table('流入元', ['どこから', '訪問', '配信'], bySource.map((g) => {
          const { source, content, campaign } = g.row;
          return [[source ? (SOURCES[source] ?? source) : '不明', [PLACES[content] ?? content, campaign].filter(Boolean).join(' / ')], g.visit, g.listen_click];
        })) +
        table('作品', ['作品', '見た', '配信'], byWork.map((g) => [[titles[g.row.target] ?? g.row.target], g.work_open, g.listen_click]));
    };
    box.onclick = (e) => {
      const d = e.target.closest('[data-days]')?.dataset.days;
      if (!d) return;
      range = Number(d);
      draw();
      box.querySelector(`[data-days="${d}"]`).focus();
    };
    draw();
  } catch (err) {
    box.textContent = `読み込めませんでした（${err.message}）`;
  }
}
