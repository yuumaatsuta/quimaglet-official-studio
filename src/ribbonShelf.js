import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { gltfLoader } from './gltf.js';
import { footprintShadow } from './floorMirror.js';
import { buildStrapCase } from './strapCase.js';

// 左の壁の、黒いリボンの棚。1 枚の黒い鋼板のリボンが、壁の上で折り返しながら 4 段の棚になる。
// リボンの壁側に LED を隠してあり、夜に部屋の明かりを点けると、壁にリボンの形の光のにじみが出る（間接照明）。
// 棚には本・垂れ下がるポトス・鉢植え・額の絵・quimaglet の q のランプ・キノコのランプ・花器・Lavvy のストラップを並べた透明ケース（strapCase.js）・針金の立方体を置く。
//   q のランプ：ロゴの q（中にギザギザの部屋・表に丸い口）を、マットな乳白のガラスで作ったもの。
//   明かりを点けると、中の部屋が白熱して、口と通り道が強く光り、外側は内からぼうっと灯る。
// 明るさは setLevel(0〜1)（lightCable.js の buildRoomLights から、部屋の明かりと一緒に）。
//
// 座標は部屋（studioRoom.js）と同じ：x 左の壁 → 右の窓、y 上、z 奥 → 手前

const WALL_X = -3.0; // 左の壁の面
const DEPTH = 0.3; // 棚の奥行き（壁から前の縁まで）
const TH = 0.022; // リボン（鋼板）の厚み
const FRONT = WALL_X + DEPTH;

// リボンの通り道（壁の面の上の、z・y の線）。向きを変えながら進む：
//   ['line', 長さ] / ['arc', 半径, 曲がる角度（度。+ は反時計回り＝ z が右・y が上の図で左へ曲がる）]
// 奥の上の端から、上の段 → 手前で下へ折り返す → 2 段目 → 奥で折り返す → 3 段目 → 手前で折り返す → 短い 4 段目。
// 部屋を見る窓は z = -5 にあるので、左の壁で見えるのはそれより奥。棚はその見える範囲に収め、
// 奥の端は左奥のブラウン管のタワーに、4 段目の先は壁に掛けたギター（z -7.85）に掛からないようにする
const PATH = {
  start: [-9.35, 2.64],
  heading: -55,
  steps: [
    ['arc', 0.2, 55],
    ['line', 3.436],
    ['arc', 0.3, -180],
    ['line', 3.25],
    ['arc', 0.3, 180],
    ['line', 3.3],
    ['arc', 0.27, -180],
    ['line', 1.3],
    ['arc', 0.2, -55],
  ],
};
// 各段の板の上面の高さ（PATH から計算した値）
const TOP = 2.555 + TH / 2;
const MID = 1.955 + TH / 2;
const LOW = 1.355 + TH / 2;
const BOTTOM = 0.815 + TH / 2;

const LED = {
  color: '#ffb06e',
  wall: 0.85, // 壁の光のにじみ（足し合わせる板）の濃さ
  edge: 1.4, // リボンの壁際が LED で温かく染まる強さ
  area: 0.55, // 壁から部屋を照らす面の光の強さ
  lamp: 1.1, // q のランプの中の光の強さ（周りの棚と本を照らす）
};

// q のランプ（public/models/q-lamp.glb。tools/build-q-lamp.py）。モデルは底の中心が原点・高さ 1。
// 中の部屋の中心と半分の大きさ（モデルの座標）は、書き出したときの表示の値
const Q = {
  height: 0.27,
  z: -7.45,
  turn: 0.85, // 正面（モデルの +z）を部屋の手前へ向ける
  chamber: new THREE.Vector3(-0.0938, 0.6397, 0.0431),
  half: new THREE.Vector3(0.1703, 0.1913, 0.1217),
};

export async function buildRibbonShelf(manager) {
  const group = new THREE.Group();
  const rand = mulberry32(71);
  const r = (a, b) => a + rand() * (b - a);
  const levelUniform = { value: 0 };

  const path = samplePath(PATH);
  group.add(ribbonMesh(path, levelUniform));

  // ---------- 置く物 ----------
  const shadows = [];
  const contact = (x0, x1, z0, z1, y, opacity = 0.55, spread = 0.03) => {
    const m = footprintShadow({ min: { x: x0, z: z0 }, max: { x: x1, z: z1 } }, { spread, opacity });
    m.position.y = y + 0.0015;
    shadows.push(m);
  };

  const books = [];
  // 上の段
  const pothos = buildPothos(-6.25, TOP, rand);
  group.add(pothos);
  contact(WALL_X + 0.08, WALL_X + 0.24, -6.33, -6.17, TOP);
  bookRow(books, rand, { y: TOP, z0: -7.42, z1: -7.0, lean: 'left' });
  contact(FRONT - 0.24, FRONT - 0.02, -7.42, -7.0, TOP);
  group.add(buildPottedPlant(-8.4, TOP, rand));
  contact(WALL_X + 0.09, WALL_X + 0.23, -8.47, -8.33, TOP);
  // 2 段目
  group.add(buildFrame(-6.05, MID, manager));
  contact(WALL_X + 0.02, WALL_X + 0.09, -6.25, -5.85, MID, 0.5);
  bookRow(books, rand, { y: MID, z0: -6.92, z1: -6.38, lean: 'right' });
  contact(FRONT - 0.24, FRONT - 0.02, -6.92, -6.38, MID);
  bookRow(books, rand, { y: MID, z0: -8.78, z1: -8.3, lean: 'right', stack: true });
  contact(FRONT - 0.25, FRONT - 0.02, -8.78, -8.3, MID);
  // 3 段目
  const mushroom = buildMushroomLamp(-6.0, LOW);
  group.add(mushroom.group);
  contact(WALL_X + 0.1, WALL_X + 0.22, -6.06, -5.94, LOW, 0.6);
  group.add(buildVases(-6.5, LOW));
  contact(WALL_X + 0.1, WALL_X + 0.24, -6.62, -6.4, LOW, 0.5);
  bookRow(books, rand, { y: LOW, z0: -7.58, z1: -7.16, lean: 'left' });
  contact(FRONT - 0.24, FRONT - 0.02, -7.58, -7.16, LOW);
  bookRow(books, rand, { y: LOW, z0: -8.72, z1: -8.35, stack: true });
  contact(FRONT - 0.25, FRONT - 0.02, -8.72, -8.35, LOW);
  // 4 段目
  const strapCase = await buildStrapCase(manager, { x0: WALL_X + 0.03, zc: -6.04, y: BOTTOM, rand });
  group.add(strapCase.group);
  const cf = strapCase.footprint;
  contact(cf.x0, cf.x1, cf.z0, cf.z1, BOTTOM, 0.6, 0.02);
  group.add(buildWireCube(-6.62, BOTTOM));
  group.add(bookMesh(books));
  group.add(...shadows);

  // q のランプ
  const qLamp = await buildQLamp(manager, levelUniform);
  group.add(qLamp.group);
  contact(WALL_X + 0.05, WALL_X + 0.26, Q.z - 0.1, Q.z + 0.1, MID, 0.5);

  // ---------- 間接照明 ----------
  // 壁の光のにじみ。リボンの形と、ランプの周りの丸い明るみを 1 枚の画像に描き、壁に足し合わせる
  const glowArea = { z0: -9.8, z1: -5.05, y0: 0.35, y1: 3.1 };
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(glowArea.z1 - glowArea.z0, glowArea.y1 - glowArea.y0),
    new THREE.MeshBasicMaterial({
      map: wallGlowTexture(path, glowArea, [
        { z: Q.z, y: MID + Q.height * 0.6, r: 0.45, a: 0.45 },
        { z: mushroom.z, y: LOW + 0.16, r: 0.32, a: 0.6 },
      ]),
      color: LED.color,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      opacity: 0,
    }),
  );
  glow.rotation.y = Math.PI / 2;
  glow.position.set(WALL_X + 0.003, (glowArea.y0 + glowArea.y1) / 2, (glowArea.z0 + glowArea.z1) / 2);
  glow.userData.noPick = true;
  glow.visible = false;
  group.add(glow);

  // 壁に当たった LED の光が部屋へ返る分（壁の面から部屋へ向けた面の光）
  const area = new THREE.RectAreaLight(LED.color, 0, 4.2, 2.3);
  area.position.set(WALL_X + 0.04, 1.65, -7.4);
  area.lookAt(WALL_X + 1, 1.65, -7.4);
  // q のランプの光（棚とその周りの壁を照らす）。ランプの中に置くと、外側の面まで内から照らしてしまうので、
  // ランプのすぐ後ろ（壁の側）に置く
  const lampLight = new THREE.PointLight('#ffb46a', 0, 2.4, 2);
  lampLight.position.copy(qLamp.center).add(new THREE.Vector3(-0.13, 0.04, 0));
  area.userData.gate = lampLight.userData.gate = 'room';
  group.add(area, lampLight);

  return {
    group,
    setLevel(level) {
      levelUniform.value = level;
      glow.material.opacity = LED.wall * level;
      glow.visible = level > 0.002;
      area.intensity = LED.area * level;
      lampLight.intensity = LED.lamp * level;
      mushroom.setLevel(level);
      strapCase.setLevel(level);
    },
  };
}

// ---------------------------------------------------------------------------
// リボン
// ---------------------------------------------------------------------------

// 通り道を細かく区切った点（z, y）と、その点の進む向き（tz, ty）
function samplePath({ start, heading, steps }) {
  let [z, y] = start;
  let th = THREE.MathUtils.degToRad(heading);
  const pts = [{ z, y, tz: Math.cos(th), ty: Math.sin(th) }];
  for (const [kind, a, b] of steps) {
    if (kind === 'line') {
      const n = Math.max(1, Math.ceil(a / 0.2));
      for (let i = 1; i <= n; i++) {
        pts.push({ z: z + (Math.cos(th) * a * i) / n, y: y + (Math.sin(th) * a * i) / n, tz: Math.cos(th), ty: Math.sin(th) });
      }
      z += Math.cos(th) * a;
      y += Math.sin(th) * a;
    } else {
      const turn = THREE.MathUtils.degToRad(b);
      const s = Math.sign(turn);
      // 左の法線 (-sin, cos)。中心は曲がる側
      const cz = z + s * a * -Math.sin(th);
      const cy = y + s * a * Math.cos(th);
      const n = Math.max(2, Math.ceil(Math.abs(b) / 5));
      for (let i = 1; i <= n; i++) {
        const t = th + (turn * i) / n;
        pts.push({ z: cz - s * a * -Math.sin(t), y: cy - s * a * Math.cos(t), tz: Math.cos(t), ty: Math.sin(t) });
      }
      th += turn;
      z = pts[pts.length - 1].z;
      y = pts[pts.length - 1].y;
    }
  }
  return pts;
}

// 通り道に沿って、厚み TH・奥行き DEPTH の板を作る。前の縁は丸め、両端はふさぐ
function ribbonMesh(path, levelUniform) {
  const h = TH / 2;
  // 断面（x, 法線方向のずれ）：壁際の上 → 前の上 → 前の縁の半円 → 前の下 → 壁際の下
  const section = [[WALL_X, h]];
  const EDGE = 8;
  for (let i = 0; i <= EDGE; i++) {
    const a = Math.PI / 2 - (Math.PI * i) / EDGE;
    section.push([FRONT - h + Math.cos(a) * h, Math.sin(a) * h]);
  }
  section.push([WALL_X, -h]);
  const S = section.length;
  const pos = [];
  const index = [];
  for (const p of path) {
    const nz = -p.ty;
    const ny = p.tz;
    for (const [x, o] of section) pos.push(x, p.y + ny * o, p.z + nz * o);
  }
  for (let i = 0; i < path.length - 1; i++) {
    for (let j = 0; j < S - 1; j++) {
      const a = i * S + j;
      const b = a + S;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  // 両端のふた（断面の形を三角形に分けて、端の点に置く）
  const tris = THREE.ShapeUtils.triangulateShape(section.map(([x, o]) => new THREE.Vector2(x, o)), []);
  for (const k of [0, path.length - 1]) {
    const base = pos.length / 3;
    const p = path[k];
    for (const [x, o] of section) pos.push(x, p.y + p.tz * o, p.z - p.ty * o);
    for (const t of tris) index.push(base + t[0], base + t[1], base + t[2]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  // 三角形の向きはそろえていないので、材質を両面にする（裏から見た面は法線を反転して光を計算する）
  const merged = geo.toNonIndexed();
  merged.computeVertexNormals();
  smoothSides(merged);

  // 黒い焼き付け塗装の鋼板。少しだけ艶があり、角に部屋と LED の光が乗る
  const mat = new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.42, metalness: 0.45, envMapIntensity: 0.9, side: THREE.DoubleSide });
  const led = new THREE.Color(LED.color);
  mat.customProgramCacheKey = () => 'ribbonShelf';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLed = levelUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vWallDist;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvWallDist = (modelMatrix * vec4(transformed, 1.0)).x - (${WALL_X.toFixed(4)});`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vWallDist;\nuniform float uLed;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // 壁際に隠した LED の光が、リボンの壁際を温かく染める
        totalEmissiveRadiance += vec3(${led.r.toFixed(3)}, ${led.g.toFixed(3)}, ${led.b.toFixed(3)}) * uLed * ${LED.edge.toFixed(2)} * exp(-vWallDist / 0.045);`,
      );
  };
  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// 側面は滑らかに見せる（同じ位置の頂点の法線を平均する。ふたの面は角を立てたままにする）
function smoothSides(geo) {
  const p = geo.attributes.position;
  const n = geo.attributes.normal;
  const key = (i) => `${p.getX(i).toFixed(5)},${p.getY(i).toFixed(5)},${p.getZ(i).toFixed(5)}`;
  const sum = new Map();
  const v = new THREE.Vector3();
  const sides = p.count - 0; // ふたも含めて集めるが、向きが大きく違う法線は混ぜない
  for (let i = 0; i < sides; i++) {
    const k = key(i);
    if (!sum.has(k)) sum.set(k, []);
    sum.get(k).push(i);
  }
  const out = new Float32Array(n.count * 3);
  const a = new THREE.Vector3();
  for (const list of sum.values()) {
    for (const i of list) {
      a.fromBufferAttribute(n, i);
      v.set(0, 0, 0);
      for (const j of list) {
        const b = new THREE.Vector3().fromBufferAttribute(n, j);
        // 三角形の向きがそろっていないので、向きを合わせてから足す。角（60° 以上違う）は混ぜない
        const dot = a.dot(b);
        if (Math.abs(dot) > 0.5) v.addScaledVector(b, Math.sign(dot));
      }
      v.normalize();
      out.set([v.x, v.y, v.z], i * 3);
    }
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(out, 3));
}

// 壁の光のにじみの画像。リボンの線のまわりがぼうっと明るく（下側を少し強く）、ランプの周りは丸く明るい
function wallGlowTexture(path, area, blobs) {
  const PX = 160; // 1m あたりの画素
  const w = Math.ceil((area.z1 - area.z0) * PX);
  const h = Math.ceil((area.y1 - area.y0) * PX);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  // 左が手前（z1）、上が高い所
  const u = (z) => (area.z1 - z) * PX;
  const v = (y) => (area.y1 - y) * PX;
  // 線を画面の外に描き、ぼかした影だけを中へずらして写す（ctx.filter が使えない環境でもぼける）
  const off = w * 2;
  const stroke = (blur, width, alpha, dy) => {
    ctx.save();
    ctx.shadowColor = `rgba(255,255,255,${alpha})`;
    ctx.shadowBlur = blur * PX;
    ctx.shadowOffsetX = off;
    ctx.shadowOffsetY = dy * PX;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = width * PX;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    path.forEach((p, i) => (i ? ctx.lineTo(u(p.z) - off, v(p.y)) : ctx.moveTo(u(p.z) - off, v(p.y))));
    ctx.stroke();
    ctx.restore();
  };
  ctx.globalCompositeOperation = 'lighter';
  stroke(0.22, 0.12, 0.35, 0.06); // 大きく広がる光（下へ寄せる）
  stroke(0.08, 0.06, 0.55, 0.025);
  stroke(0.025, 0.035, 0.8, 0.0); // リボンの縁のすぐ外の、いちばん明るい所
  for (const b of blobs) {
    const g = ctx.createRadialGradient(u(b.z), v(b.y), 0, u(b.z), v(b.y), b.r * PX);
    g.addColorStop(0, `rgba(255,255,255,${b.a})`);
    g.addColorStop(0.35, `rgba(255,255,255,${b.a * 0.4})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(u(b.z) - b.r * PX, v(b.y) - b.r * PX, b.r * 2 * PX, b.r * 2 * PX);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// 本
// ---------------------------------------------------------------------------

const BOOK_COLORS = [
  '#1d1d1f', '#2a2a2c', '#e9e4d8', '#f1ede4', '#7d1f1f', '#9c2b25', '#5a1a1d', '#c9b48a',
  '#24324a', '#3b3f45', '#8a8f94', '#b33a2e', '#d8cdb6', '#4b2e22',
];

// 1 か所に立てて並べた本（z0〜z1）。端の 1 冊を寄りかからせる・横に平積みを添えることもある
//   lean: 'left'（手前 z1 側）/'right'（奥 z0 側）の端の本を寄りかからせる / stack: 奥側に平積みを置く
function bookRow(books, rand, { y, z0, z1, lean, stack }) {
  const r = (a, b) => a + rand() * (b - a);
  const color = () => new THREE.Color(BOOK_COLORS[Math.floor(rand() * BOOK_COLORS.length)]).multiplyScalar(r(0.85, 1.1));
  let zs = z0;
  if (stack) {
    // 平積み（大判の本）
    const n = 3 + Math.floor(rand() * 3);
    const w = r(0.17, 0.22);
    let yy = y;
    for (let i = 0; i < n; i++) {
      const t = r(0.014, 0.03);
      const d = r(0.17, 0.22);
      books.push({ d, h: t, w, x: FRONT - 0.03 - d / 2, y: yy + t / 2, z: zs + w / 2 + r(-0.008, 0.008), rx: 0, ry: r(-0.06, 0.06), flat: true, color: color() });
      yy += t;
    }
    zs += w + 0.02;
  }
  const end = lean ? z1 - 0.06 : z1;
  // 揃いの本（同じ高さ・色）をまとめて入れることもある
  const series = rand() < 0.5 ? { h: r(0.22, 0.26), color: color() } : null;
  let z = zs;
  let last = null;
  while (z < end - 0.012) {
    const w = r(0.016, 0.042);
    if (z + w > end) break;
    const inSeries = series && rand() < 0.6;
    const h = inSeries ? series.h : r(0.17, 0.29);
    const d = r(0.14, 0.21);
    last = { d, h, w, x: FRONT - 0.025 - d / 2 - r(0, 0.012), y: y + h / 2, z: z + w / 2, rx: 0, ry: r(-0.025, 0.025), color: inSeries ? series.color.clone() : color() };
    books.push(last);
    z += w + r(0.0005, 0.003);
  }
  if (lean && last) {
    // 手前（z1 側）の 1 冊を、並べた本の端へ寄りかからせる
    const w = r(0.018, 0.03);
    const h = r(0.2, 0.27);
    const a = r(0.22, 0.38);
    const zBase = Math.min(z1, z + h * Math.sin(a) + w * Math.cos(a));
    const zc = zBase - (h / 2) * Math.sin(a) - (w / 2) * Math.cos(a);
    const yc = y + (h / 2) * Math.cos(a) + (w / 2) * Math.sin(a);
    const d = r(0.14, 0.19);
    books.push({ d, h, w, x: FRONT - 0.03 - d / 2, y: yc, z: zc, rx: -a, ry: 0, color: color() });
  }
}

// 本は 1 つの InstancedMesh で描く。天・地の面は紙（表紙の縁を残す）、背には 2 本の細い帯
function bookMesh(books) {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  // 面の種類（BoxGeometry の面の順：+x 背, -x 小口, +y 天, -y 地, +z, -z 表紙）
  const face = new Float32Array(24);
  for (let i = 0; i < 24; i++) {
    const f = Math.floor(i / 4);
    face[i] = f === 0 ? 2 : f === 1 || f === 2 || f === 3 ? 1 : 0;
  }
  geo.setAttribute('bookFace', new THREE.BufferAttribute(face, 1));
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.66, metalness: 0 });
  mat.customProgramCacheKey = () => 'ribbonBooks';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float bookFace;\nvarying float vBookFace;\nvarying vec2 vBookUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBookFace = bookFace;\nvBookUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vBookFace;\nvarying vec2 vBookUv;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (vBookFace > 0.5 && vBookFace < 1.5) {
          // 紙の面。表紙の厚みの縁を残す（天・地の面の v は本の厚みの向き、u は奥行き）
          float edge = step(0.07, vBookUv.y) * step(vBookUv.y, 0.93) * step(vBookUv.x, 0.95);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.83, 0.79, 0.7), edge);
        } else if (vBookFace > 1.5) {
          float band = step(0.8, vBookUv.y) * step(vBookUv.y, 0.815) + step(0.16, vBookUv.y) * step(vBookUv.y, 0.17);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.66, 0.42), band * 0.8);
        }`,
      );
  };
  const mesh = new THREE.InstancedMesh(geo, mat, books.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  books.forEach((b, i) => {
    if (b.flat) {
      // 寝かせた本：立てた本を手前へ倒した形（天の面が奥の壁ではなく z を向く）
      e.set(Math.PI / 2, b.ry, 0, 'YXZ');
      s.set(b.d, b.w, b.h);
    } else {
      e.set(b.rx, b.ry, 0, 'YXZ');
      s.set(b.d, b.h, b.w);
    }
    q.setFromEuler(e);
    p.set(b.x, b.y, b.z);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, b.color);
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.noPick = true;
  return mesh;
}

// ---------------------------------------------------------------------------
// 植物
// ---------------------------------------------------------------------------

// 葉 1 枚（長さ 1、付け根が原点、+y へ伸びる、表は +z）。真ん中の筋で少し折れ、先が反る
function leafGeometry() {
  const cols = 4;
  const rows = 7;
  const pos = [];
  const index = [];
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    // ハート形：付け根が少しくぼみ、中ほどが広く、先がとがる
    const wdt = 0.5 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.15 + 0.08)), 0.8) * (1 - 0.35 * t);
    for (let i = 0; i <= cols; i++) {
      const s = (i / cols) * 2 - 1;
      const x = s * wdt;
      const z = -Math.abs(s) * wdt * 0.35 - 0.15 * t * t;
      pos.push(x, t - 0.06 * (1 - Math.abs(s)) * (t < 0.15 ? 1 : 0), z);
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i;
      const b = a + cols + 1;
      index.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

const leafMat = () =>
  new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.6 });

// 葉を、付け根の位置・葉の伸びる向き・表の向きで置く
function placeLeaf(m, at, along, facing, size) {
  const y = along.clone().normalize();
  const x = new THREE.Vector3().crossVectors(y, facing).normalize();
  const z = new THREE.Vector3().crossVectors(x, y);
  m.makeBasis(x, y, z).scale(new THREE.Vector3(size, size, size)).setPosition(at);
  return m;
}

function leafInstances(leaves, colorOf) {
  const mesh = new THREE.InstancedMesh(leafGeometry(), leafMat(), leaves.length);
  leaves.forEach((l, i) => {
    mesh.setMatrixAt(i, l.m);
    mesh.setColorAt(i, colorOf(l));
  });
  mesh.castShadow = true;
  mesh.userData.noPick = true;
  return mesh;
}

// 上の段から垂れ下がるポトス。鉢の縁から前の縁を越えて、2 段目の前まで蔓が下がる
function buildPothos(z, y, rand) {
  const r = (a, b) => a + rand() * (b - a);
  const g = new THREE.Group();
  const px = WALL_X + 0.16;
  const potH = 0.12;
  g.add(lathe([[0, 0], [0.05, 0], [0.058, 0.01], [0.068, potH - 0.012], [0.072, potH], [0.064, potH], [0.06, potH - 0.01], [0, potH - 0.02]], '#3a3734', 0.85, px, y, z));

  const leaves = [];
  const stems = [];
  const green = [new THREE.Color('#2f5a24'), new THREE.Color('#3f7a2c'), new THREE.Color('#5c8f35'), new THREE.Color('#284d1f')];
  const rimY = y + potH;
  // 鉢の上のこんもりした葉
  for (let i = 0; i < 30; i++) {
    const a = r(0, Math.PI * 2);
    const rr = r(0, 0.06);
    const at = new THREE.Vector3(px + Math.cos(a) * rr, rimY + r(0.0, 0.03), z + Math.sin(a) * rr);
    const out = new THREE.Vector3(Math.cos(a), r(0.6, 1.4), Math.sin(a)).normalize();
    leaves.push({ m: placeLeaf(new THREE.Matrix4(), at, out, new THREE.Vector3(r(-0.3, 0.3), 1, r(-0.3, 0.3)).normalize().add(new THREE.Vector3(0.6, 0, 0)), r(0.045, 0.065)), c: green[Math.floor(rand() * 4)], v: rand() });
  }
  // 垂れる蔓
  const VINES = 11;
  for (let k = 0; k < VINES; k++) {
    const len = r(0.3, 1.0);
    const dz = r(-0.2, 0.2);
    const a = r(-1.1, 1.1); // 鉢のどの辺りから出るか（前を中心に）
    const startP = new THREE.Vector3(px + Math.cos(a) * 0.06, rimY + 0.01, z + Math.sin(a) * 0.06);
    const outX = FRONT + r(0.02, 0.07);
    const pts = [
      startP,
      new THREE.Vector3((startP.x + outX) / 2 + 0.02, rimY + r(0.02, 0.05), startP.z + dz * 0.3),
      new THREE.Vector3(outX, y - 0.02, z + dz * 0.6),
      new THREE.Vector3(outX + r(-0.01, 0.03), y - len * 0.55, z + dz * 0.9 + r(-0.04, 0.04)),
      new THREE.Vector3(outX + r(-0.015, 0.04), y - len, z + dz + r(-0.06, 0.06)),
    ];
    const curve = new THREE.CatmullRomCurve3(pts);
    stems.push(new THREE.TubeGeometry(curve, 24, 0.0022, 4, false));
    const L = curve.getLength();
    const n = Math.floor(L / 0.045);
    for (let i = 1; i <= n; i++) {
      const u = i / n;
      const at = curve.getPointAt(u);
      const tan = curve.getTangentAt(u);
      const side = i % 2 ? 1 : -1;
      // 葉は蔓の左右へ交互に、少し下を向いて部屋の側へ表を向ける
      const along = new THREE.Vector3(r(0.3, 0.8), -0.6, side * r(0.5, 1.0)).add(tan.clone().multiplyScalar(0.3));
      const facing = new THREE.Vector3(1, r(0.0, 0.5), r(-0.4, 0.4));
      const size = r(0.035, 0.055) * (1 - 0.35 * u);
      leaves.push({ m: placeLeaf(new THREE.Matrix4(), at, along, facing, size), c: green[Math.floor(rand() * 4)], v: rand() });
    }
  }
  g.add(leafInstances(leaves, (l) => l.c.clone().lerp(new THREE.Color('#b8c46a'), l.v > 0.85 ? 0.45 : 0).multiplyScalar(0.85 + l.v * 0.3)));
  const stemMesh = new THREE.Mesh(mergeGeometries(stems), new THREE.MeshStandardMaterial({ color: '#4c6a2c', roughness: 0.7 }));
  stemMesh.castShadow = true;
  stemMesh.userData.noPick = true;
  g.add(stemMesh);
  return g;
}

// 上の段の奥の、白い鉢の観葉植物（上へ広がる葉）
function buildPottedPlant(z, y, rand) {
  const r = (a, b) => a + rand() * (b - a);
  const g = new THREE.Group();
  const px = WALL_X + 0.16;
  const potH = 0.11;
  g.add(lathe([[0, 0], [0.045, 0], [0.06, 0.03], [0.064, potH], [0.058, potH], [0, potH - 0.015]], '#e7e3dc', 0.75, px, y, z));
  const leaves = [];
  const stems = [];
  const base = new THREE.Vector3(px, y + potH - 0.01, z);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + r(-0.2, 0.2);
    const tilt = r(0.15, 0.7);
    const len = r(0.1, 0.22);
    const dir = new THREE.Vector3(Math.cos(a) * Math.sin(tilt), Math.cos(tilt), Math.sin(a) * Math.sin(tilt));
    const tip = base.clone().addScaledVector(dir, len);
    stems.push(new THREE.TubeGeometry(new THREE.LineCurve3(base, tip), 1, 0.0025, 4, false));
    const facing = new THREE.Vector3(Math.cos(a), 0.8, Math.sin(a)).normalize();
    const along = dir.clone().add(new THREE.Vector3(Math.cos(a) * 0.5, 0.2, Math.sin(a) * 0.5));
    leaves.push({ m: placeLeaf(new THREE.Matrix4(), tip, along, facing, r(0.07, 0.1)), v: rand() });
  }
  g.add(leafInstances(leaves, (l) => new THREE.Color('#2e5a26').multiplyScalar(0.8 + l.v * 0.45)));
  const stemMesh = new THREE.Mesh(mergeGeometries(stems), new THREE.MeshStandardMaterial({ color: '#3d5a28', roughness: 0.7 }));
  stemMesh.userData.noPick = true;
  g.add(stemMesh);
  return g;
}

// ---------------------------------------------------------------------------
// 小物
// ---------------------------------------------------------------------------

// 輪郭（半径, 高さ）を回した器。x, y, z は底の中心
function lathe(profile, color, roughness, x, y, z) {
  const geo = new THREE.LatheGeometry(profile.map(([a, b]) => new THREE.Vector2(a, b)), 40);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, side: THREE.DoubleSide }));
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.noPick = true;
  return mesh;
}

// 2 段目の手前に、壁へ立てかけた額。3rd single『You弑me??』のジャケットの絵（正方形）を、細いクリーム色のマットの内に入れる
function buildFrame(z, y, manager) {
  const g = new THREE.Group();
  const w = 0.4;
  const h = 0.4;
  const t = 0.02;
  const matte = 0.022; // マットの幅
  const lean = 0.12;
  const inner = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({ color: '#17120f', roughness: 0.55 });
  for (const [sw, sh, oy, oz] of [
    [t, h, 0, -w / 2 + t / 2],
    [t, h, 0, w / 2 - t / 2],
    [w, t, h / 2 - t / 2, 0],
    [w, t, -h / 2 + t / 2, 0],
  ]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.03, sh, sw), frameMat);
    m.position.set(0, oy, oz);
    m.castShadow = true;
    inner.add(m);
  }
  const back = new THREE.Mesh(new THREE.PlaneGeometry(w - 2 * t, h - 2 * t), new THREE.MeshStandardMaterial({ color: '#e6dccb', roughness: 0.9 }));
  back.rotation.y = Math.PI / 2;
  back.position.x = 0.003;
  inner.add(back);
  const tex = new THREE.TextureLoader(manager).load(`${import.meta.env.BASE_URL}images/jacket-you-shi-me.webp`);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const s = w - 2 * t - 2 * matte;
  const pic = new THREE.Mesh(new THREE.PlaneGeometry(s, s), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7 }));
  pic.rotation.y = Math.PI / 2;
  pic.position.x = 0.0045;
  inner.add(pic);
  // 下の縁を棚に、上の縁を壁に当てて傾ける
  inner.position.set(0, h / 2, 0);
  const pivot = new THREE.Group();
  pivot.add(inner);
  pivot.rotation.z = lean;
  pivot.position.set(WALL_X + 0.015 + Math.sin(lean) * h + 0.015, y, z);
  g.add(pivot);
  g.traverse((o) => (o.userData.noPick = true));
  return g;
}

// 3 段目の手前のキノコのランプ：黒い細い脚と、乳白ガラスの笠。明かりを点けると笠が灯る
function buildMushroomLamp(z, y) {
  const g = new THREE.Group();
  const x = WALL_X + 0.16;
  const black = new THREE.MeshStandardMaterial({ color: '#151515', roughness: 0.4, metalness: 0.6 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.054, 0.014, 40), black);
  base.position.set(x, y + 0.007, z);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.13, 20), black);
  stem.position.set(x, y + 0.014 + 0.065, z);
  const capMat = new THREE.MeshStandardMaterial({ color: '#efe9df', roughness: 0.35, emissive: '#ffcf96', emissiveIntensity: 0 });
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.08, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2), capMat);
  cap.scale.y = 0.72;
  cap.position.set(x, y + 0.14, z);
  const under = new THREE.Mesh(new THREE.CircleGeometry(0.08, 40), new THREE.MeshBasicMaterial({ color: '#fff3e0', toneMapped: false }));
  under.rotation.x = Math.PI / 2;
  under.position.set(x, y + 0.1405, z);
  for (const m of [base, stem, cap, under]) {
    m.castShadow = m !== under;
    m.userData.noPick = true;
    g.add(m);
  }
  under.visible = false;
  return {
    group: g,
    z,
    setLevel(level) {
      capMat.emissiveIntensity = level * 2.4;
      under.visible = level > 0.02;
      under.material.color.setRGB(1, 0.86, 0.66).multiplyScalar(0.4 + 1.4 * level);
    },
  };
}

// 3 段目の花器：細く背の高い白と、低い灰色
function buildVases(z, y) {
  const g = new THREE.Group();
  g.add(lathe([[0, 0], [0.028, 0], [0.034, 0.03], [0.03, 0.1], [0.014, 0.15], [0.016, 0.17], [0.012, 0.17], [0, 0.16]], '#e6e2da', 0.6, WALL_X + 0.15, y, z + 0.05));
  g.add(lathe([[0, 0], [0.035, 0], [0.05, 0.04], [0.04, 0.085], [0.02, 0.095], [0.016, 0.095], [0, 0.09]], '#8f8a83', 0.8, WALL_X + 0.19, y, z - 0.05));
  return g;
}

// 4 段目の、黒い針金の立方体のオブジェ
function buildWireCube(z, y) {
  const s = 0.11;
  const t = 0.0035;
  const geos = [];
  for (const axis of ['x', 'y', 'z']) {
    for (const a of [-1, 1]) {
      for (const b of [-1, 1]) {
        const size = { x: t, y: t, z: t };
        size[axis] = s + t;
        const geo = new THREE.BoxGeometry(size.x, size.y, size.z);
        const o = { x: 0, y: 0, z: 0 };
        const [p, q] = ['x', 'y', 'z'].filter((k) => k !== axis);
        o[p] = (a * s) / 2;
        o[q] = (b * s) / 2;
        geo.translate(o.x, o.y, o.z);
        geos.push(geo);
      }
    }
  }
  const mesh = new THREE.Mesh(mergeGeometries(geos), new THREE.MeshStandardMaterial({ color: '#1b1b1b', roughness: 0.35, metalness: 0.7 }));
  mesh.rotation.y = 0.45;
  mesh.position.set(WALL_X + 0.16, y + s / 2 + t / 2, z);
  mesh.castShadow = true;
  mesh.userData.noPick = true;
  return mesh;
}

// ---------------------------------------------------------------------------
// q のランプ
// ---------------------------------------------------------------------------

async function buildQLamp(manager, levelUniform) {
  const gltf = await gltfLoader(manager).loadAsync(`${import.meta.env.BASE_URL}models/q-lamp.glb`);
  let geo = null;
  gltf.scene.traverse((o) => {
    if (o.isMesh && !geo) geo = o.geometry;
  });
  // マットな乳白ガラス：光を柔らかく散らす、しっとりした面。縁にだけ、ごく淡い艶（シーン）が乗る
  const mat = new THREE.MeshPhysicalMaterial({
    color: '#ece5da',
    roughness: 0.6,
    metalness: 0,
    sheen: 0.6,
    sheenRoughness: 0.45,
    sheenColor: new THREE.Color('#fff1de'),
    envMapIntensity: 0.7,
  });
  const c = Q.chamber;
  const hs = Q.half;
  mat.customProgramCacheKey = () => 'qLamp';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLevel = levelUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObj;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = transformed;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObj;\nuniform float uLevel;')
      .replace(
        '#include <color_fragment>',
        // 灯っている間は、外から当たる光より内からの光が勝つ（照り返しを抑え、内からの明るさの濃淡を見せる）
        '#include <color_fragment>\ndiffuseColor.rgb *= 1.0 - 0.55 * uLevel;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          // 中の部屋の中心からの距離（部屋の大きさを 1 とする）
          vec3 q = (vObj - vec3(${c.x}, ${c.y}, ${c.z})) / vec3(${hs.x * 1.1}, ${hs.y * 1.1}, ${hs.z * 1.1});
          float d = length(q);
          // 部屋の壁と口の通り道：白熱して強く光る
          float hot = smoothstep(1.55, 0.7, d);
          // 外側：乳白ガラスを通して、内から灯る。部屋に近い所ほど明るく白っぽく、離れるほど暗く琥珀色に。
          // ガラスの縁（視線に沿った面）は厚みの分だけ少し暗い
          float soft = exp(-max(d - 1.0, 0.0) * 1.1);
          float rim = mix(0.6, 1.0, abs(dot(normalize(vNormal), normalize(vViewPosition))));
          vec3 hotCol = vec3(1.0, 0.84, 0.6);
          vec3 glow = mix(vec3(0.85, 0.36, 0.1), vec3(1.0, 0.72, 0.42), soft * soft);
          totalEmissiveRadiance += uLevel * (hotCol * hot * 4.0 + glow * soft * rim * 1.35);
        }`,
      );
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.setScalar(Q.height);
  mesh.rotation.y = Q.turn;
  mesh.position.set(WALL_X + 0.155, MID, Q.z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.noPick = true;
  mesh.updateMatrixWorld(true);
  const group = new THREE.Group();
  group.add(mesh);
  return { group, center: c.clone().applyMatrix4(mesh.matrixWorld) };
}

// ---------------------------------------------------------------------------

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

