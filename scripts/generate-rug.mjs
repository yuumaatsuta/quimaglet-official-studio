// 部屋の中央に敷く、エスニック（ペルシャ・ヘリーズ風）のラグのテクスチャを tools/texture-src/ に書き出す。
//   node scripts/generate-rug.mjs
//   node tools/to-ktx2.mjs texture tools/texture-src/rug_albedo.webp public/textures/rug_albedo.ktx2 color
//   node tools/to-ktx2.mjs texture tools/texture-src/rug_normal.webp public/textures/rug_normal.ktx2 normal
//
// rug_albedo:      ラグ 1 枚分の柄（3.4m × 2.55m、横長）。錆びた赤の地に、青緑の六角のメダリオン、
//                  中央に生成りの菱形。外側は生成りの地に紺の稲妻の主ボーダーと、細いガードの縞。
//                  結び目の升目ごとに色を決め、色ムラ（アブラッシュ）・毛並みの筋・擦り切れを重ねて古びさせる
// rug_normal:      毛足の凹凸。柄と同じ升目で、結び目の粒・色の境目の彫り込み（カービング）・
//                  擦り切れのへこみ・毛並みの筋を出す

import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { clamp01, createNoise, heightToNormal, mulberry32, smoothstep } from './lib/noise.mjs';

const OUT = new URL('../tools/texture-src/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const out = (name) => fileURLToPath(new URL(name, OUT));

// 柄を描く実寸（m）。src/rug.js の RUG とは縦横比（4:3）だけ合わせる
const RW = 3.4;
const RD = 2.55;
const W = 2048;
const H = 1536;
const KNOT = 2; // 結び目 1 つ分のピクセル（≒ 3.3mm）

const C = {
  rust: [0.64, 0.23, 0.12],
  rustDeep: [0.5, 0.15, 0.09],
  teal: [0.25, 0.45, 0.48],
  tealLight: [0.36, 0.56, 0.56],
  cream: [0.86, 0.78, 0.61],
  sand: [0.78, 0.64, 0.43],
  navy: [0.11, 0.13, 0.19],
  brown: [0.2, 0.12, 0.08],
  gold: [0.8, 0.57, 0.24],
  olive: [0.44, 0.47, 0.3],
  red: [0.72, 0.2, 0.13],
};

const tri = (x) => Math.abs(((x % 1) + 1) % 1 - 0.5) * 2; // 0〜1 の三角波
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

rug();

// ---------------------------------------------------------------------------
// 柄
// ---------------------------------------------------------------------------
async function rug() {
  const { fbm, noise } = createNoise(23);
  const rand = mulberry32(31);
  const KW = W / KNOT;
  const KH = H / KNOT;
  const knots = new Array(KW * KH);
  // 地に散らす小さな文様（ずらした格子に 1 つずつ）
  const SP = 0.088;
  const motifSeed = mulberry32(77);
  const motifs = new Map();
  for (let j = -1; j * SP < RD + SP; j++) {
    for (let i = -1; i * SP < RW + SP; i++) {
      const stagger = j & 1 ? SP / 2 : 0;
      motifs.set(`${i},${j}`, {
        x: i * SP + stagger + (motifSeed() - 0.5) * 0.03,
        y: j * SP + (motifSeed() - 0.5) * 0.03,
        type: Math.floor(motifSeed() * 5),
        c: motifSeed(),
        r: 0.02 + motifSeed() * 0.015,
        rot: motifSeed() * Math.PI,
      });
    }
  }

  for (let ky = 0; ky < KH; ky++) {
    for (let kx = 0; kx < KW; kx++) {
      const X = ((kx + 0.5) / KW) * RW;
      const Y = ((ky + 0.5) / KH) * RD;
      knots[ky * KW + kx] = pattern(X, Y);
    }
  }

  function pattern(X, Y) {
    const d = Math.min(X, Y, RW - X, RD - Y); // 縁からの距離
    // 縁の帯：t は帯に沿った位置、s は帯を横切る位置（0 外 〜 1 内）
    const horiz = Math.min(Y, RD - Y) <= Math.min(X, RW - X);
    const t = horiz ? X : Y;
    const band = (d0, d1) => (d - d0) / (d1 - d0);

    if (d < 0.022) return C.brown; // 外周のかがり
    if (d < 0.068) {
      // 外のガード：錆赤と紺の噛み合う三角
      const s = band(0.022, 0.068);
      if (Math.abs(s - 0.5) > 0.42) return C.brown;
      return s < 0.5 + 0.34 * (tri(t / 0.046) - 0.5) * 2 ? C.navy : C.rust;
    }
    if (d < 0.08) return C.cream;
    if (d < 0.088) return C.navy;
    if (d < 0.3) {
      // 主ボーダー：生成りの地に、紺の稲妻と、山ごとの菱形
      const s = band(0.088, 0.3);
      const L = 0.17;
      const zig = 0.5 + 0.3 * (tri(t / L) * 2 - 1);
      if (Math.abs(s - zig) < 0.065) return C.navy;
      if (Math.abs(s - zig) < 0.1) return C.rustDeep;
      // 稲妻の山と谷の内側に菱形（色を交互に）
      const cell = Math.floor(t / (L / 2) + 0.5);
      const ct = cell * (L / 2);
      const up = cell & 1;
      const cs = up ? 0.58 : 0.42;
      const dd = Math.abs(t - ct) / 0.026 + Math.abs(s - cs) / 0.15;
      if (dd < 1) {
        if (dd < 0.38) return C.cream;
        if (dd < 0.62) return (cell >> 1) & 1 ? C.teal : C.rust;
        return C.navy;
      }
      // 小さな点
      const dot = Math.hypot(((t / (L / 2)) % 1 + 1) % 1 - 0.5, (s - (up ? 0.88 : 0.12)) * 2.2);
      if (dot < 0.11) return C.rust;
      return mix(C.cream, C.sand, 0.35);
    }
    if (d < 0.31) return C.navy;
    if (d < 0.36) {
      // 内のガード：紺の地に、生成りの小さな花（中心は赤）
      const s = band(0.31, 0.36);
      const u = ((t / 0.05) % 1 + 1) % 1 - 0.5;
      const r = Math.hypot(u * 0.05, (s - 0.5) * 0.05);
      if (r < 0.006) return C.red;
      if (r < 0.015) return C.cream;
      return C.navy;
    }
    if (d < 0.372) return C.cream;

    // ---- 地 ----
    const cx = X - RW / 2;
    const cy = Y - RD / 2;
    const ax = Math.abs(cx);
    const ay = Math.abs(cy);

    // メダリオン：左右が尖った横長の六角。縁は鋸の歯
    const A = 1.1;
    const B = 0.6;
    const CC = 0.98;
    const nrm = Math.hypot(1 / A, 1 / CC);
    const dTop = B - ay;
    const dSide = (1 - ax / A - ay / CC) / nrm;
    const side = dSide < dTop;
    const along = side ? (-ax / CC + ay / A) / nrm : ax;
    const dm = Math.min(dTop, dSide) - 0.014 * tri(along / 0.032);
    // 尖った両端の先の飾り（小さな菱形と軸）
    const px = ax - (A + 0.075);
    const pend = Math.abs(px) / 0.05 + ay / 0.07;
    if (dm < 0) {
      if (pend < 1) return pend < 0.45 ? C.red : pend < 0.7 ? C.cream : C.navy;
      if (ay < 0.006 && ax > A - 0.02 && ax < A + 0.03) return C.navy;
      return field(X, Y, 'field');
    }
    if (dm < 0.01) return C.cream;
    if (dm < 0.02) return C.navy;
    if (dm > 0.04 && dm < 0.05) return C.rust; // 内側にもう 1 本、赤の縁取り

    // 中央の生成りの菱形
    const a = 0.52;
    const b = 0.33;
    const dc = (1 - ax / a - ay / b) / Math.hypot(1 / a, 1 / b) - 0.01 * tri((ax - ay) / 0.03);
    if (dc < 0) return field(X, Y, 'medallion');
    if (dc < 0.008) return C.navy;
    if (dc < 0.016) return C.rust;
    // 中心の大きな花
    const r = Math.hypot(cx, cy * 1.25);
    const th = Math.atan2(cy, cx);
    const petal = 0.1 * (0.62 + 0.38 * Math.abs(Math.cos(4 * th)));
    if (r < 0.018) return C.cream;
    if (r < 0.04) return C.navy;
    if (r < petal) return r > petal - 0.012 ? C.navy : C.red;
    if (r < petal + 0.02 && Math.abs(Math.cos(4 * th + Math.PI / 4 * 4)) > 0.93) return C.teal;
    return field(X, Y, 'center');
  }

  // 地の色と、散らした小さな文様
  function field(X, Y, region) {
    const ground = region === 'field' ? C.rust : region === 'medallion' ? C.teal : C.cream;
    const palette =
      region === 'field'
        ? [C.cream, C.navy, C.teal, C.gold, C.cream]
        : region === 'medallion'
          ? [C.cream, C.red, C.navy, C.gold, C.cream]
          : [C.red, C.navy, C.teal, C.rust, C.olive];
    const j = Math.round(Y / SP);
    const i = Math.round((X - (j & 1 ? SP / 2 : 0)) / SP);
    for (const [di, dj] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const m = motifs.get(`${i + di},${j + dj}`);
      if (!m || regionAt(m.x, m.y) !== region) continue;
      const col = motif(X - m.x, Y - m.y, m, palette);
      if (col) return col;
    }
    // 文様の間を埋める小さな花芽
    const fi = Math.round(X / 0.03);
    const fj = Math.round(Y / 0.03);
    const h = hash2(fi, fj);
    if (h < 0.4 && Math.hypot(X - fi * 0.03, Y - fj * 0.03) < 0.0055) return palette[Math.floor(hash2(fj, fi) * palette.length)];
    return ground;
  }

  // 文様の中心が、縁から十分離れて同じ区画にあるかを見る（区画の境をまたぐ文様は描かない）
  function regionAt(X, Y) {
    const d = Math.min(X, Y, RW - X, RD - Y);
    if (d < 0.41) return 'border';
    const ax = Math.abs(X - RW / 2);
    const ay = Math.abs(Y - RD / 2);
    const nrm = Math.hypot(1 / 1.1, 1 / 0.98);
    const dm = Math.min(0.6 - ay, (1 - ax / 1.1 - ay / 0.98) / nrm);
    if (dm < -0.05) return Math.abs(ax - 1.175) < 0.1 && ay < 0.12 ? 'none' : 'field';
    if (dm < 0.06) return 'none';
    const dc = (1 - ax / 0.52 - ay / 0.33) / Math.hypot(1 / 0.52, 1 / 0.33);
    if (dc < -0.045) return 'medallion';
    if (dc < 0.04) return 'none';
    return Math.hypot(ax, ay * 1.25) < 0.16 ? 'none' : 'center';
  }

  function motif(dx, dy, m, palette) {
    const c = Math.cos(m.rot);
    const s = Math.sin(m.rot);
    const x = dx * c - dy * s;
    const y = dx * s + dy * c;
    const r = Math.hypot(x, y);
    const R = m.r;
    if (r > R * 1.2) return null;
    const main = palette[Math.floor(m.c * palette.length)];
    const accent = palette[(Math.floor(m.c * palette.length) + 1) % palette.length];
    const th = Math.atan2(y, x);
    switch (m.type) {
      case 0: {
        // 8 弁の花
        const e = R * (0.55 + 0.45 * Math.abs(Math.cos(4 * th)));
        if (r < R * 0.22) return accent;
        if (r < e - 0.004) return main;
        if (r < e) return C.navy;
        return null;
      }
      case 1: {
        // 菱形（中に点）
        const dd = (Math.abs(dx) + Math.abs(dy)) / R;
        if (dd < 0.3) return accent;
        if (dd < 0.78) return main;
        if (dd < 1) return C.navy;
        return null;
      }
      case 2: {
        // 8 つの尖りの星
        const e = R * (0.45 + 0.55 * Math.pow(Math.abs(Math.cos(4 * th)), 3));
        if (r < R * 0.2) return accent;
        if (r < e) return main;
        return null;
      }
      case 3: {
        // 鉤の付いた十字
        const ax = Math.abs(x);
        const ay = Math.abs(y);
        const arm = (ax < R * 0.2 && ay < R) || (ay < R * 0.2 && ax < R);
        const hook = ax > R * 0.55 && ax < R * 0.85 && ay > R * 0.55 && ay < R * 0.85 && (ax < R * 0.7 || ay < R * 0.7);
        if (r < R * 0.16) return accent;
        if (arm) return main;
        if (hook) return accent;
        return null;
      }
      default: {
        // 3 つの点
        for (let k = 0; k < 3; k++) {
          const a = m.rot + (k * Math.PI * 2) / 3;
          if (Math.hypot(dx - Math.cos(a) * R * 0.5, dy - Math.sin(a) * R * 0.5) < R * 0.28) return k ? main : accent;
        }
        return null;
      }
    }
  }

  // 色の境目の結び目（隣と色が違う）。毛足を刈り込んで、柄の輪郭を彫ったように少し低くする
  const differs = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > 0.18;
  const edge = new Uint8Array(KW * KH);
  for (let ky = 0; ky < KH; ky++) {
    for (let kx = 0; kx < KW; kx++) {
      const k = ky * KW + kx;
      if (kx + 1 < KW && differs(knots[k], knots[k + 1])) edge[k] = edge[k + 1] = 1;
      if (ky + 1 < KH && differs(knots[k], knots[k + KW])) edge[k] = edge[k + KW] = 1;
    }
  }
  const tuft = Float32Array.from({ length: KW * KH }, () => rand()); // 結び目ごとの毛の長さのばらつき

  // ---- 古びさせる ----
  const albedo = Buffer.alloc(W * H * 3);
  const height = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const kx = Math.floor(x / KNOT);
      const ky = Math.floor(y / KNOT);
      // 結び目の升目を、少しだけ隣とずらしてにじませる
      const jx = Math.min(KW - 1, Math.max(0, kx + (rand() < 0.08 ? (rand() < 0.5 ? -1 : 1) : 0)));
      const base = knots[ky * KW + jx];
      const u = x / W;
      const v = y / H;

      // アブラッシュ：糸の染めムラ。横（長手）方向に流れる帯
      const abrash = (fbm(u * 3, v * 40, 3, 40, 3) - 0.5) * 0.22;
      // 毛並みの筋と、全体の褪せ
      const streak = (noise(u * 8, v * 520, 8, 520) - 0.5) * 0.08;
      const fade = fbm(u * 4, v * 3, 4, 3, 4);
      // 擦り切れ：ところどころ毛が減って、下の生成りの縦糸が覗く
      const wear = 0.6 * smoothstep(0.68, 0.84, fbm(u * 7 + 3, v * 5, 7, 5, 4)) * smoothstep(0.3, 0.7, fbm(u * 300, v * 225, 300, 225, 2));
      const knotN = (tuft[ky * KW + kx] - 0.5) * 0.12 + (rand() - 0.5) * 0.06;

      let col = base.map((ch) => ch * (1 + abrash + streak + knotN));
      // 褪せ：彩度を落とし、少し明るく
      const lum = col[0] * 0.3 + col[1] * 0.55 + col[2] * 0.15;
      const desat = 0.18 + (fade - 0.5) * 0.3;
      col = col.map((ch) => ch + (lum - ch) * desat);
      col = col.map((ch) => ch * (0.97 + (fade - 0.5) * 0.18));
      col = mix(col, [0.82, 0.74, 0.6], wear * 0.55);

      const i = (y * W + x) * 3;
      albedo[i] = Math.round(clamp01(col[0]) * 255);
      albedo[i + 1] = Math.round(clamp01(col[1]) * 255);
      albedo[i + 2] = Math.round(clamp01(col[2]) * 255);
      // 毛足の高さ：結び目の粒 + 毛先の細かいばらつき + 毛並みの筋 − 彫り込み − 擦り切れ
      height[y * W + x] =
        tuft[ky * KW + kx] * 0.35 + rand() * 0.25 + streak * 2 - edge[ky * KW + kx] * 0.45 - wear * 0.9;
    }
  }
  const normal = heightToNormal(height, W, H, 2.4);
  // 半分の大きさで十分（部屋の中では 1 結び目が 1 画素より細かく見える）。ファイルを小さく
  await sharp(Buffer.from(normal), { raw: { width: W, height: H, channels: 3 } })
    .resize(W / 2, H / 2, { kernel: 'lanczos3' })
    .webp({ lossless: true })
    .toFile(out('rug_normal.webp'));
  console.log('rug_normal.webp');
  return sharp(albedo, { raw: { width: W, height: H, channels: 3 } })
    .webp({ quality: 92 })
    .toFile(out('rug_albedo.webp'))
    .then(() => console.log('rug_albedo.webp'));
}

function hash2(i, j) {
  let h = Math.imul(i, 374761393) + Math.imul(j, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
