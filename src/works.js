// Works：ホログラムの中に作品のカードを並べる。カードの描き方は管理画面と同じ backend/admin/works-render.js。
//   ・背景のループ動画は、画面に入っている間だけ流す（動きを減らす設定の人には止めた絵）
//   ・写真を押すと、ホログラムの中で大きく見せる（左右で送る）。YouTube のボタンは、その場で動画を映す
//   ・遷移リンク（コンセプトページなど）だけが、ホログラムの外へ出る
import { cardHtml, ensureStyles, fmtDate, galleryHtml, lines, loadFonts, resolveLayers } from '../backend/admin/works-render.js';
import { hit } from './hit.js';

export const WORKS = [];
const seen = new Set(); // 見た作品（1 回の訪問で 1 度だけ数える）

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// 1 作品。スマホ用の配置があれば両方置いて、ホログラムの幅で出し分ける（works-render.js の CSS）
function workHtml(w) {
  const d = resolveLayers(w, 'd');
  const m = resolveLayers(w, 'm');
  const id = `work-${esc(w.id)}`;
  const facts = [w.category, fmtDate(w.date)].filter(Boolean).map(esc).join(' / ');
  const linkList = [...lines(w.streaming), ...lines(w.videos), ...lines(w.links)];
  return [
    `<article class="work is-${['half', 'third'].includes(w.card?.size) ? w.card.size : 'full'} is-m-${['half', 'third'].includes(w.card?.sizeM) ? w.card.sizeM : 'full'}" id="${id}" aria-labelledby="${id}-t">`,
    `<h3 class="sr-only" id="${id}-t">${esc(w.title)}${w.titleEn ? ` (${esc(w.titleEn)})` : ''}</h3>`,
    `<div class="wk-wrap${m ? ' has-m' : ''}">${cardHtml(w, 'd', { layers: d })}${m ? cardHtml(w, 'm', { layers: m }) : ''}</div>`,
    galleryHtml(w),
    // 読み上げ用の詳しい情報（カードの文字はデザインの一部なので、ここで項目として読めるようにする）
    `<div class="sr-only">${facts ? `<p>${facts}</p>` : ''}${w.summary ? `<p>${esc(w.summary)}</p>` : ''}${w.credits ? `<p>${esc(w.credits).replace(/\n/g, '<br />')}</p>` : ''}${
      linkList.length ? `<ul>${linkList.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label || l.url)}</a></li>`).join('')}</ul>` : ''
    }</div>`,
    '</article>',
  ].join('');
}

export function worksHtml(intro = '') {
  if (!WORKS.length) return intro || '<p>ここに制作実績が入ります。</p>';
  return `${intro}<div class="works-wrap"><div class="works">${WORKS.map(workHtml).join('')}</div></div>`;
}

// パネルに中身を入れた後に呼ぶ（panel.js の section.mount）。閉じるときの片付けを返す
export function mountWorks(root) {
  ensureStyles();
  loadFonts(WORKS.flatMap((w) => [resolveLayers(w, 'd'), resolveLayers(w, 'm')]));
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const videos = [...root.querySelectorAll('video[data-wk-video]')];
  const scroller = root.closest('.panel') ?? null;
  // 読み込みは、画面に入る前（下に 3 画面ぶん）から始めておく。流すのは画面に入ってから
  const near = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting || still) continue;
        if (e.target.preload === 'none') e.target.preload = 'auto';
        near.unobserve(e.target);
      }
    },
    { root: scroller, rootMargin: '0px 0px 300% 0px' },
  );
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const v = e.target;
        if (e.isIntersecting && !still) {
          if (v.preload === 'none') v.preload = 'auto';
          v.play().catch(() => {});
        } else v.pause();
      }
    },
    { root: scroller, threshold: 0.15 },
  );
  for (const v of videos) {
    near.observe(v);
    io.observe(v);
  }

  // カードの 6 割が見えているか、画面の半分を占めている状態が 1 秒続いたら「見た」と数える
  const dwell = new Map();
  const viewed = new IntersectionObserver(
    (entries) => {
      for (const { target, intersectionRatio, intersectionRect, rootBounds } of entries) {
        const inView = intersectionRatio >= 0.6 || (rootBounds && intersectionRect.height >= rootBounds.height / 2);
        if (!inView) {
          clearTimeout(dwell.get(target));
          dwell.delete(target);
          continue;
        }
        if (dwell.has(target)) continue;
        dwell.set(
          target,
          setTimeout(() => {
            const id = target.id.slice('work-'.length);
            viewed.unobserve(target);
            if (seen.has(id)) return;
            seen.add(id);
            hit('work_open', id);
          }, 1000),
        );
      }
    },
    { root: scroller, threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
  );
  for (const el of root.querySelectorAll('.work')) viewed.observe(el);

  // 配信リンク（作品の「配信」に入れた URL）を押したら数える。別タブで開く中クリックも含む
  const countListen = (e) => {
    if (e.type === 'auxclick' && e.button !== 1) return;
    const a = e.target.closest('a[href]');
    const work = a && WORKS.find((w) => `work-${w.id}` === a.closest('.work')?.id);
    if (work && lines(work.streaming).some((l) => l.url === a.getAttribute('href'))) hit('listen_click', work.id);
  };
  root.addEventListener('click', countListen);
  root.addEventListener('auxclick', countListen);

  const onClick = (e) => {
    const zoom = e.target.closest('[data-wk-zoom]');
    if (zoom) {
      const work = WORKS.find((w) => `work-${w.id}` === zoom.closest('.work')?.id);
      if (work) {
        e.preventDefault();
        openGallery(work, Number(zoom.dataset.wkZoom));
      }
      return;
    }
    const yt = e.target.closest('[data-wk-yt]');
    if (yt) {
      e.preventDefault();
      openVideo(yt.dataset.wkYt, yt.textContent);
    }
  };
  root.addEventListener('click', onClick);
  return () => {
    io.disconnect();
    near.disconnect();
    viewed.disconnect();
    for (const t of dwell.values()) clearTimeout(t);
    root.removeEventListener('click', countListen);
    root.removeEventListener('auxclick', countListen);
    for (const v of videos) v.pause();
    root.removeEventListener('click', onClick);
    closeViewer();
  };
}

// ---------- 大きく見る（写真・動画） ----------

let viewer = null;

function closeViewer() {
  if (!viewer) return;
  viewer.el.remove();
  removeEventListener('keydown', viewer.onKey, true);
  viewer.back?.focus?.({ preventScroll: true });
  viewer = null;
}

function openViewer(build) {
  closeViewer();
  const el = document.createElement('div');
  el.className = 'wk-viewer';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.innerHTML = '<button type="button" class="wk-viewer-close" aria-label="閉じる">×</button><div class="wk-viewer-stage"></div>';
  document.body.append(el);
  viewer = { el, stage: el.querySelector('.wk-viewer-stage'), back: document.activeElement };
  // Esc はパネルより先に受けて、拡大だけを閉じる
  viewer.onKey = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      closeViewer();
    } else viewer?.key?.(e);
  };
  addEventListener('keydown', viewer.onKey, true);
  el.addEventListener('click', (e) => {
    if (e.target === el || e.target.closest('.wk-viewer-close')) closeViewer();
  });
  build(viewer);
  el.querySelector('.wk-viewer-close').focus({ preventScroll: true });
}

function openGallery(work, index) {
  const items = (work.gallery ?? []).filter((g) => g.src);
  let i = Math.max(0, items.findIndex((g) => g === work.gallery[index]));
  openViewer((v) => {
    const show = () => {
      const g = items[i];
      v.stage.innerHTML = `<figure class="wk-viewer-photo"><img src="${esc(g.src)}" alt="${esc(g.alt)}" />${g.caption || g.alt ? `<figcaption>${esc(g.caption || g.alt)}</figcaption>` : ''}</figure>${
        items.length > 1
          ? `<button type="button" class="wk-viewer-nav is-prev" aria-label="前の写真">‹</button><button type="button" class="wk-viewer-nav is-next" aria-label="次の写真">›</button><span class="wk-viewer-count">${i + 1} / ${items.length}</span>`
          : ''
      }`;
    };
    const step = (d) => {
      i = (i + d + items.length) % items.length;
      show();
    };
    v.stage.addEventListener('click', (e) => {
      if (e.target.closest('.is-prev')) step(-1);
      if (e.target.closest('.is-next')) step(1);
    });
    v.key = (e) => {
      if (e.key === 'ArrowLeft') step(-1);
      if (e.key === 'ArrowRight') step(1);
    };
    // スワイプで送る
    let x0 = null;
    v.stage.addEventListener('pointerdown', (e) => (x0 = e.clientX));
    v.stage.addEventListener('pointerup', (e) => {
      if (x0 != null && Math.abs(e.clientX - x0) > 50 && items.length > 1) step(e.clientX < x0 ? 1 : -1);
      x0 = null;
    });
    show();
  });
}

function openVideo(id, title = '') {
  openViewer((v) => {
    v.stage.innerHTML = `<div class="wk-viewer-video"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0&playsinline=1" title="${esc(title.trim() || 'YouTube')}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen"></iframe></div>`;
  });
}
