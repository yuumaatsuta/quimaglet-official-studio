// 訪問・作品・配信リンクの件数を、バックエンド（backend/ の POST /api/hit）へ知らせる。
// Cookie や端末の情報は使わない。送るのは出来事の名前と、URL に付いた utm_source・utm_content・utm_campaign、作品の ID だけ。
// 送れなくても画面には何も起こさない
const API = (import.meta.env.VITE_CONTENT_API ?? '').replace(/\/$/, '');
const query = new URLSearchParams(location.search);
// 65 字で切る（64 字を超えたものは、受け口で other になる）
const utm = (name) => (query.get(`utm_${name}`) ?? '').slice(0, 65);
const from = { source: utm('source'), content: utm('content'), campaign: utm('campaign') };

export function hit(event, target = '') {
  if (!API) return;
  try {
    const url = `${API}/api/hit`;
    const body = JSON.stringify({ event, ...from, target });
    if (navigator.sendBeacon?.(url, body)) return;
    fetch(url, { method: 'POST', body, keepalive: true, mode: 'no-cors' }).catch(() => {});
  } catch {
    // 数えられないだけ
  }
}
