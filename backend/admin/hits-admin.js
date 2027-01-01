// 管理画面の Access：サイトの訪問・作品・配信リンクの件数（GET /api/admin/hits）を日別の表で見せる
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const EVENTS = { visit: '訪問', work_open: '作品を見た', listen_click: '配信リンク' };
const CELL = 'style="padding:6px 12px 6px 0;text-align:left;border-bottom:1px solid rgba(128,128,128,.3)"';

function table(head, rows) {
  const tr = (cells, tag) => `<tr>${cells.map((c) => `<${tag} ${CELL}>${esc(c)}</${tag}>`).join('')}</tr>`;
  return `<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><thead>${tr(head, 'th')}</thead><tbody>${rows.map((r) => tr(r, 'td')).join('')}</tbody></table></div>`;
}

export async function loadHits(api) {
  const box = document.getElementById('hits-list');
  box.textContent = '読み込み中…';
  try {
    const { rows, titles } = await api('/api/admin/hits?days=90');
    if (!rows.length) {
      box.textContent = 'まだありません';
      return;
    }
    const days = new Map();
    for (const r of rows) {
      const d = days.get(r.day) ?? {};
      d[r.event] = (d[r.event] ?? 0) + r.n;
      days.set(r.day, d);
    }
    const keys = Object.keys(EVENTS);
    box.innerHTML =
      table(['日付', ...Object.values(EVENTS)], [...days].map(([day, d]) => [day, ...keys.map((k) => d[k] ?? 0)])) +
      '<h3>内訳</h3>' +
      table(
        ['日付', '出来事', '流入元', '掲載場所', '企画', '作品', '件数'],
        rows.map((r) => [r.day, EVENTS[r.event] ?? r.event, r.source || '不明', r.content, r.campaign, titles[r.target] ?? r.target, r.n]),
      );
  } catch (err) {
    box.textContent = `読み込めませんでした（${err.message}）`;
  }
}
