import * as THREE from 'three';

// 夜の部屋の明かりのスイッチ：天井から垂れたギター用のシールド（ケーブル）。
// VITAL AUDIO のギター用シールド（ストレートのプラグ）を写真から起こしたもの：
//   ケーブル：艶のある黒。金の文字（CABLE FOR PROFESSIONALS）が並ぶ
//   プラグの胴：磨いた黒っぽいクローム。後ろに厚い縁と 4 本の溝、その前に赤い帯と白いロゴ。前の角は面取り
//   先：金めっき。スリーブ → 白い絶縁の輪 → リング → 黒い絶縁 → 先の尖った玉（チップ）
// プラグには部屋の中から撮った周囲（scene.environment：窓の外の明るさ・天気・シャッター・点いている明かり）が映る。
// 自前の映り込みは持たず、部屋のほかの物と同じ光の中に置く。
// プラグの横には、手書きの白い矢印と「Light」が浮かぶ。触れるとプラグの先からバチバチと火花が散って、
// 淡いオレンジの明かりと、左の壁の出っ張りの下の間接照明が点く（もう一度触れると消える）。
// 動き（垂れる・引っ張り上げられる・揺れる）は planetarium.js が決める

const SCALE = 1.6; // 実物より少し大きく。窓の近くに吊っても小さすぎないように
const MM = 0.001 * SCALE; // プラグの図面（mm）→ m
const CABLE_R = 4 * MM; // ケーブルの太さ（直径 8mm）

const SPARK = {
  count: 40, // 火花の粒の数（使い回す）
  bursts: [0, 0.08, 0.2, 0.36], // 触れてから何秒後に散るか（バチッ、バチバチッ）
  arcSeconds: 0.05, // 1 回の放電の長さ
};

// 明かり：触れるとバチバチと明滅してから点く
const LIGHT = {
  color: '#ffd4ae', // 淡いオレンジ
  main: 13, // 天井からの明かりの強さ
  cove: 7, // 棚の下の間接照明（面の光）の強さ
  coveColor: '#ffb06e',
  glow: 0.45, // 間接照明が壁に作る光のにじみ（足し合わせる板）の濃さ
  flickerSeconds: 0.55, // 点くときに明滅する長さ
  fadeSeconds: 0.35, // 明滅のあと点ききるまで
  offSeconds: 0.25, // 消えるとき
};

// 部屋の明かりが点いている間、プラグの金属をより金属らしく（映り込みを強く、表面を滑らかに）
const SHINE = {
  env: 1.8, // 映り込みの強さを 1 + env 倍まで
  chromeRoughness: [0.2, 0.11], // 消えている間 → 点いている間
  goldRoughness: [0.24, 0.14],
  // 筒の部分（胴の下半分・金の先）は横向きの面ばかりで、部屋の暗い壁しか映らずグレーに見える。
  // 実物の写真のように縦の明るい筋が出るよう、目から見て左上と右に「映り込む明るい所」を足す（部屋の明るさに比例）
  key: [0.6, 2.4], // 筋の強さ：消えている間 → 点いている間（× 部屋の映り込みの強さ）
  warm: '#ffd4ae', // 点いている間の筋の色（部屋の明かり）
};

export const PLUG_LENGTH = 78.4 * MM; // ケーブルの付け根（胴の後ろの端）からプラグの先まで

// ケーブルとプラグ。原点が天井の付け根。プラグは下向き。setReach(m) でケーブルの垂れる長さを決める
export function buildCable() {
  const pivot = new THREE.Group();
  const chrome = new THREE.MeshPhysicalMaterial({
    color: '#b9bdc3', // 少し黒みのあるクローム
    metalness: 1,
    roughness: 0.2,
  });
  const gold = new THREE.MeshPhysicalMaterial({
    color: '#f0c56c',
    metalness: 1,
    roughness: 0.24,
  });
  const red = new THREE.MeshPhysicalMaterial({
    color: '#e3121d',
    roughness: 0.3,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
  });
  const ivory = new THREE.MeshPhysicalMaterial({ color: '#efe9da', roughness: 0.4, clearcoat: 0.5 });
  const insulator = new THREE.MeshPhysicalMaterial({ color: '#16140f', roughness: 0.35, clearcoat: 0.6 });

  // 金属は部屋の映り込み（scene.environment）を自分の envMap として持ち、強さを自分で決める
  // （scene.environment のままだと、強さは部屋全体の environmentIntensity に固定される）
  let shine = 0;
  const metals = [chrome, gold];
  const keyUniforms = { plugKey: { value: 0 }, plugKeyColor: { value: new THREE.Color() } };
  const white = new THREE.Color(1, 1, 1);
  const warm = new THREE.Color(SHINE.warm);
  for (const m of metals) {
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, keyUniforms);
      shader.fragmentShader = shader.fragmentShader
        .replace(
          'void main() {',
          `uniform float plugKey;
uniform vec3 plugKeyColor;
// 目の向きに固定した明るい所（左上と右）が、筒に縦の筋として映る。粗さで筋の太さが変わる
vec3 plugKeyRadiance( vec3 V, vec3 N, float roughness ) {
  float p = mix( 420.0, 60.0, clamp( ( roughness - 0.1 ) / 0.3, 0.0, 1.0 ) );
  vec3 h1 = normalize( normalize( vec3( -0.55, 0.45, 0.7 ) ) + V );
  vec3 h2 = normalize( normalize( vec3( 0.85, 0.1, 0.45 ) ) + V );
  float n1 = max( dot( N, h1 ), 0.0 );
  float n2 = max( dot( N, h2 ), 0.0 );
  float s = 1.4 * pow( n1, p ) + 0.25 * pow( n1, 10.0 ) + 0.6 * pow( n2, p * 0.7 );
  return plugKeyColor * plugKey * s;
}
void main() {`,
        )
        .replace(
          '#include <lights_fragment_maps>',
          `#include <lights_fragment_maps>
#ifdef USE_ENVMAP
radiance += plugKeyRadiance( geometryViewDir, geometryNormal, material.roughness );
#endif`,
        );
    };
    m.customProgramCacheKey = () => 'plugKey';
  }
  const syncEnv = (renderer, scene) => {
    for (const m of metals) {
      if (m.envMap !== scene.environment) {
        m.envMap = scene.environment;
        m.needsUpdate = true;
      }
      m.envMapIntensity = scene.environmentIntensity * (1 + SHINE.env * shine);
    }
    keyUniforms.plugKey.value = scene.environmentIntensity * THREE.MathUtils.lerp(...SHINE.key, shine);
    keyUniforms.plugKeyColor.value.copy(white).lerp(warm, shine * 0.7);
  };

  // ケーブル：艶のある黒に金の文字。長さが変わっても文字が伸びないよう、垂らす長さに合わせて繰り返す
  const jacketTex = jacketTexture();
  const jacket = new THREE.MeshPhysicalMaterial({
    map: jacketTex,
    roughness: 0.38,
    clearcoat: 0.7,
    clearcoatRoughness: 0.25,
  });
  const cable = new THREE.Mesh(new THREE.CylinderGeometry(CABLE_R, CABLE_R, 1, 16, 1, true).translate(0, -0.5, 0), jacket);
  cable.userData.noPick = true;
  pivot.add(cable);

  // プラグ：図面（半径, 後ろの端からの長さ）を回して作り、先を下へ向ける
  const plug = new THREE.Group();
  pivot.add(plug);
  const lathe = (points, mat, seg = 48) => {
    const geo = new THREE.LatheGeometry(
      points.map(([r, y]) => new THREE.Vector2(r * MM, y * MM)),
      seg,
    );
    geo.rotateX(Math.PI); // 後ろの端が上（y = 0）、先が下
    const m = new THREE.Mesh(geo, mat);
    m.userData.noPick = true;
    if (metals.includes(mat)) m.onBeforeRender = syncEnv;
    plug.add(m);
    return m;
  };
  const band = (r, y0, y1, mat, seg = 48, theta) => {
    const geo = new THREE.CylinderGeometry(r * MM, r * MM, (y1 - y0) * MM, seg, 1, true, ...(theta ?? []));
    const m = new THREE.Mesh(geo, mat);
    m.position.y = -((y0 + y1) / 2) * MM;
    m.userData.noPick = true;
    plug.add(m);
    return m;
  };

  // 胴：厚い縁 → 4 本の溝 → 長い胴 → 前の面取り
  const body = [
    [3.9, 0.3],
    [4.6, 0],
    [6.5, 0],
    [7.0, 0.3],
    [7.18, 0.8],
    [7.18, 3.0],
    [6.95, 3.4],
    [6.3, 3.6],
  ];
  for (let k = 0; k < 4; k++) {
    const b = 3.6 + k * 1.8;
    body.push([6.22, b + 0.05], [6.22, b + 0.35], [6.75, b + 0.6], [6.92, b + 0.9], [6.75, b + 1.2], [6.22, b + 1.45], [6.22, b + 1.75]);
  }
  body.push([6.5, 10.9], [7.08, 11.15], [7.15, 11.4], [7.15, 35.5], [7.02, 39.4], [6.65, 40.5], [5.7, 40.95], [4.2, 41.0], [4.0, 41.2]);
  lathe(body, chrome, 64);
  band(7.19, 11.7, 15.1, red, 64); // 赤い帯
  // 白いロゴ（胴に沿って読む細い文字）。胴の片側だけ
  const logo = band(7.2, 16.6, 33.6, logoMaterial(), 16, [-0.6, 1.2]);
  logo.renderOrder = 1;

  // 先：金めっきのスリーブ → 白い絶縁 → リング → 黒い絶縁 → チップ
  lathe([[3.9, 41.0], [4.15, 41.3], [4.15, 42.3], [3.4, 42.6], [3.175, 42.85], [3.175, 65.9], [2.95, 66.15]], gold);
  band(3.08, 66.1, 67.6, ivory, 32);
  lathe([[2.95, 67.55], [3.175, 67.8], [3.175, 70.75], [2.9, 71.0]], gold);
  band(2.55, 70.95, 71.85, insulator, 32);
  lathe(
    [[2.3, 71.8], [2.3, 72.4], [2.75, 72.8], [3.25, 73.5], [3.38, 74.0], [3.25, 74.6], [2.6, 75.5], [1.7, 76.6], [0.9, 77.5], [0.4, 78.1], [0.001, 78.4]],
    gold,
  );
  const tip = new THREE.Object3D();
  tip.position.y = -PLUG_LENGTH;
  plug.add(tip);

  // 押しやすいよう、プラグとケーブルの下の方を包む見えない筒（メニューなど部屋の押せる物の判定は遮らない）
  const hit = new THREE.Mesh(
    new THREE.CylinderGeometry(0.07, 0.07, 0.55, 8).translate(0, -PLUG_LENGTH + 0.2, 0),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hit.userData.noPick = true;
  plug.add(hit);

  const PRINT = 0.11; // ケーブルの文字 1 巡りの長さ（m）
  return {
    pivot,
    plug,
    tip,
    hit,
    // k: 部屋の明かりの点き具合 0〜1
    setShine(k) {
      shine = k;
      chrome.roughness = THREE.MathUtils.lerp(...SHINE.chromeRoughness, k);
      gold.roughness = THREE.MathUtils.lerp(...SHINE.goldRoughness, k);
    },
    setReach(reach) {
      cable.scale.y = Math.max(0.001, reach);
      jacketTex.repeat.set(1, Math.max(0.01, reach) / PRINT);
      plug.position.y = -reach;
    },
  };
}

// ケーブルの被覆：艶のある黒に、金の文字が長さの向きに並ぶ（筒の片側）
function jacketTexture() {
  const c = document.createElement('canvas');
  c.width = 128; // 周り
  c.height = 1024; // 長さ
  const g = c.getContext('2d');
  g.fillStyle = '#0b0b0c';
  g.fillRect(0, 0, c.width, c.height);
  g.save();
  g.translate(64, 1024);
  g.rotate(-Math.PI / 2);
  g.fillStyle = '#b8902f';
  g.font = '600 22px "Arial Narrow", Arial, sans-serif';
  g.textBaseline = 'middle';
  g.fillText('CABLE  FOR  PROFESSIONALS      HOOK  UP', 30, 0);
  g.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

// 胴の白いロゴ（大きな V と A の、少し斜めの字。下に細い線）。ケーブルの側から先へ向かって読む
function logoMaterial() {
  // 画素の縦横が実寸で同じ大きさになるよう、周り（8.6mm）: 長さ（17mm）≒ 1 : 2
  const c = document.createElement('canvas');
  c.width = 128; // 周り
  c.height = 256; // 長さ
  const g = c.getContext('2d');
  const parts = [['V', 1.4], ['ITAL', 1], ['A', 1.4], ['UDIO', 1]];
  const font = (k) => 'italic 600 ' + Math.round(38 * k) + 'px Arial, sans-serif';
  let total = 0;
  for (const [text, k] of parts) {
    g.font = font(k);
    total += g.measureText(text).width - 1;
  }
  const fit = Math.min(1, 236 / total); // 長さに収める
  g.save();
  g.translate(78, 10);
  g.rotate(Math.PI / 2);
  g.scale(fit, fit);
  g.fillStyle = '#ffffff';
  let x = 0;
  for (const [text, k] of parts) {
    g.font = font(k);
    g.fillText(text, x, 0);
    x += g.measureText(text).width - 1;
  }
  g.fillRect(2, 6, x - 4, 3); // 下線
  g.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.4, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.25, polygonOffset: true, polygonOffsetFactor: -2 });
}

// 手書きの白い矢印と「Light」。プラグの右に浮かべ、いつも目の方を向く
export function buildHint() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const draw = () => {
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.strokeStyle = c.fillStyle = '#ffffff';
    c.lineCap = c.lineJoin = 'round';
    // 文字：壁の落書きと同じ手書きの字体（index.html で読む Permanent Marker）
    c.font = '112px "Permanent Marker", "Marker Felt", "Comic Sans MS", cursive';
    c.save();
    c.translate(196, 128);
    c.rotate(-0.08);
    c.fillText('Light', 0, 0);
    c.restore();
    // 矢印：文字の下から、左下のプラグへ向かって弧を描く（少し震えた手書きの線）
    c.lineWidth = 11;
    c.beginPath();
    c.moveTo(300, 168);
    c.bezierCurveTo(262, 252, 160, 268, 62, 222);
    c.stroke();
    c.beginPath();
    c.moveTo(108, 198);
    c.lineTo(58, 221);
    c.lineTo(96, 262);
    c.stroke();
    tex.needsUpdate = true;
  };
  draw();
  // 字体が後から読み込まれたら描き直す
  document.fonts?.load('112px "Permanent Marker"').then(draw, () => {});
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.48, 0.3),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, opacity: 0 }),
  );
  mesh.renderOrder = 2;
  mesh.userData.noPick = true;
  return mesh;
}

// 触れたときにプラグの先から出る放電。1 回の「バチッ」ごとに：
//   青白い閃光（一瞬だけ強く光ってすぐ消える）
//   ぎざぎざの電弧（毎フレーム形が変わる細い光の筋が、先から周りへ跳ぶ）
//   火花（白 → 黄 → 橙 → 暗い赤へ冷めながら、尾を引いて飛び散り、重さで落ちる）
//   うっすらした煙（ゆっくり上って消える）
export function buildSparks() {
  const group = new THREE.Group();
  const dot = dotTexture();
  const N = SPARK.count;

  // 火花：尾を引く線（頭と尾の 2 点）と、頭の明るい点
  const streakPos = new Float32Array(N * 6);
  const streakCol = new Float32Array(N * 6);
  const streakGeo = new THREE.BufferGeometry();
  streakGeo.setAttribute('position', new THREE.BufferAttribute(streakPos, 3).setUsage(THREE.DynamicDrawUsage));
  streakGeo.setAttribute('color', new THREE.BufferAttribute(streakCol, 3).setUsage(THREE.DynamicDrawUsage));
  const additive = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, vertexColors: true };
  const streaks = new THREE.LineSegments(streakGeo, new THREE.LineBasicMaterial(additive));
  const headPos = new Float32Array(N * 3);
  const headCol = new Float32Array(N * 3);
  const headGeo = new THREE.BufferGeometry();
  headGeo.setAttribute('position', new THREE.BufferAttribute(headPos, 3).setUsage(THREE.DynamicDrawUsage));
  headGeo.setAttribute('color', new THREE.BufferAttribute(headCol, 3).setUsage(THREE.DynamicDrawUsage));
  const heads = new THREE.Points(headGeo, new THREE.PointsMaterial({ ...additive, map: dot, size: 0.0022, sizeAttenuation: true }));
  for (const o of [streaks, heads]) {
    o.frustumCulled = false;
    o.userData.noPick = true;
    group.add(o);
  }
  const parts = Array.from({ length: N }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, age: 1, alive: false }));

  // 電弧：ぎざぎざの線を 3 本まで。太さを出すため、少しずらした線を重ねる
  const ARCS = 3;
  const SEG = 14;
  const arcPos = new Float32Array(ARCS * 2 * SEG * 2 * 3);
  const arcGeo = new THREE.BufferGeometry();
  arcGeo.setAttribute('position', new THREE.BufferAttribute(arcPos, 3).setUsage(THREE.DynamicDrawUsage));
  const arcMat = new THREE.LineBasicMaterial({ color: '#cfe4ff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const arcs = new THREE.LineSegments(arcGeo, arcMat);
  arcs.frustumCulled = false;
  arcs.userData.noPick = true;
  group.add(arcs);

  // 閃光と、電弧のまわりのにじみ
  const glowSprite = (color, size) => {
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: dot, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0 }),
    );
    s.scale.setScalar(size);
    s.userData.noPick = true;
    group.add(s);
    return s;
  };
  const flash = glowSprite('#b8d4ff', 0.05);
  const core = glowSprite('#ffffff', 0.018);

  // 煙
  const smoke = Array.from({ length: 6 }, () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color: '#8a8580', transparent: true, depthWrite: false, opacity: 0 }));
    s.userData.noPick = true;
    s.visible = false;
    group.add(s);
    return { s, age: 1, life: 1, v: new THREE.Vector3() };
  });

  const queue = [];
  let next = 0;
  let nextSmoke = 0;
  let arcLeft = 0; // 電弧の残り時間
  let flashAge = 1;
  const at = new THREE.Vector3(); // 放電している所（このまとまりの座標）
  let whereFn = null;
  const tmp = new THREE.Vector3();

  function burst(n, power) {
    for (let k = 0; k < n; k++) {
      const s = parts[next++ % N];
      s.p.copy(at);
      // 横へ広く、やや上向きにも飛ぶ
      const a = Math.random() * Math.PI * 2;
      const up = Math.random() * 0.7 - 0.5; // 横からやや下向き
      s.v.set(Math.cos(a), up, Math.sin(a)).normalize().multiplyScalar(power * (0.4 + Math.random() * 0.8));
      s.life = 0.07 + Math.random() * 0.2;
      s.age = 0;
      s.alive = true;
    }
    arcLeft = SPARK.arcSeconds * (0.7 + Math.random() * 0.6);
    flashAge = 0;
    const sm = smoke[nextSmoke++ % smoke.length];
    sm.s.position.copy(at);
    sm.v.set((Math.random() - 0.5) * 0.04, 0.06 + Math.random() * 0.05, (Math.random() - 0.5) * 0.04);
    sm.age = 0;
    sm.life = 1.4 + Math.random() * 0.8;
    sm.s.visible = true;
  }

  // 冷めていく火花の色（k: 1 = 出たばかり、0 = 消える）
  const heat = (k, out, i) => {
    const r = Math.min(1, 0.35 + k * 1.2);
    const g = Math.max(0, Math.min(1, k * 1.5 - 0.25));
    const b = Math.max(0, k * 2 - 1.3);
    out[i] = r * k;
    out[i + 1] = g * k;
    out[i + 2] = b * k;
  };

  function zigzag() {
    let o = 0;
    for (let a = 0; a < ARCS; a++) {
      const show = a === 0 || Math.random() < 0.35;
      // 先から周り（プラグのスリーブ・宙）へ、短く細かく折れながら跳ぶ。長さ 0.5〜1.5cm
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.9 - 0.2, Math.random() - 0.5).normalize();
      const len = 0.005 + Math.random() * 0.01;
      const pts = [];
      for (let i = 0; i <= SEG; i++) {
        const t = i / SEG;
        const jitter = Math.sin(t * Math.PI) * 0.0018;
        pts.push(
          at.clone().addScaledVector(dir, len * t).add(tmp.set((Math.random() - 0.5) * jitter * 2, (Math.random() - 0.5) * jitter * 2, (Math.random() - 0.5) * jitter * 2)),
        );
      }
      for (let layer = 0; layer < 2; layer++) {
        const off = layer * 0.0002;
        for (let i = 0; i < SEG; i++) {
          const p0 = show ? pts[i] : at;
          const p1 = show ? pts[i + 1] : at;
          arcPos.set([p0.x + off, p0.y, p0.z + off, p1.x + off, p1.y, p1.z + off], o);
          o += 6;
        }
      }
    }
    arcGeo.attributes.position.needsUpdate = true;
  }

  return {
    group,
    // where(): 放電する所（部屋の座標。プラグの先）。big: 引っ張り上げられるときの大きな放電
    fire(where, big = false) {
      whereFn = where;
      for (const d of SPARK.bursts) queue.push({ at: d, n: big ? 7 : 4, power: big ? 0.9 : 0.6 });
      if (big) queue.push({ at: 0.55, n: 10, power: 1.0 }, { at: 0.62, n: 6, power: 0.8 });
      queue.sort((a, b) => a.at - b.at);
    },
    update(dt) {
      if (whereFn) group.worldToLocal(at.copy(whereFn()));
      for (const q of queue) q.at -= dt;
      while (queue.length && queue[0].at <= 0) {
        const q = queue.shift();
        burst(q.n, q.power);
      }

      // 火花
      for (let i = 0; i < N; i++) {
        const s = parts[i];
        if (s.alive) {
          s.age += dt;
          if (s.age >= s.life) s.alive = false;
        }
        if (!s.alive) {
          streakCol.fill(0, i * 6, i * 6 + 6);
          headCol.fill(0, i * 3, i * 3 + 3);
          continue;
        }
        s.v.y -= 9.8 * dt;
        s.v.multiplyScalar(Math.max(0, 1 - 3 * dt)); // 空気の抵抗（細かい粒はすぐ勢いを失う）
        s.p.addScaledVector(s.v, dt);
        const k = 1 - s.age / s.life;
        // 尾：速さに比例した長さ（カメラのシャッターに写る筋のように）
        const tail = 0.007 + 0.005 * k;
        streakPos.set([s.p.x, s.p.y, s.p.z, s.p.x - s.v.x * tail, s.p.y - s.v.y * tail, s.p.z - s.v.z * tail], i * 6);
        heat(k, streakCol, i * 6);
        heat(k * 0.4, streakCol, i * 6 + 3);
        headPos.set([s.p.x, s.p.y, s.p.z], i * 3);
        heat(k, headCol, i * 3);
      }
      streakGeo.attributes.position.needsUpdate = streakGeo.attributes.color.needsUpdate = true;
      headGeo.attributes.position.needsUpdate = headGeo.attributes.color.needsUpdate = true;

      // 電弧：毎フレーム形を変えて、ちらつかせる
      arcLeft -= dt;
      arcs.visible = arcLeft > 0;
      if (arcs.visible) {
        zigzag();
        arcMat.opacity = 0.6 + Math.random() * 0.4;
      }

      // 閃光：出た瞬間に強く、すぐ消える
      flashAge += dt;
      const f = Math.exp(-flashAge * 28) * (arcs.visible ? 0.8 + Math.random() * 0.4 : 1);
      flash.position.copy(at);
      core.position.copy(at);
      flash.material.opacity = Math.min(1, f * 0.7);
      core.material.opacity = Math.min(1, f * 1.5);
      flash.scale.setScalar(0.025 + 0.03 * f);

      // 煙
      for (const sm of smoke) {
        if (!sm.s.visible) continue;
        sm.age += dt;
        if (sm.age >= sm.life) {
          sm.s.visible = false;
          continue;
        }
        const k = sm.age / sm.life;
        sm.s.position.addScaledVector(sm.v, dt);
        sm.s.scale.setScalar(0.015 + k * 0.05);
        sm.s.material.opacity = 0.07 * Math.sin(Math.PI * Math.min(1, k * 1.3));
      }
    },
    get busy() {
      return queue.length > 0 || arcLeft > 0;
    },
  };
}

// 部屋の明かり（淡いオレンジ）と、左の壁の出っ張りの下の間接照明。
// 光は消えている間、描く計算から外す（main.js の lightGate。組の名前 'room'）
//   wallX: 左の壁の面 / ledgeY: 出っ張りの下面 / z0, z1: 出っ張りの両端
export function buildRoomLights({ wallX, ledgeY, z0, z1, ceilingY }) {
  const group = new THREE.Group();
  const main = new THREE.PointLight(LIGHT.color, 0, 0, 2);
  main.position.set(0.2, ceilingY - 1.4, (z0 + z1) / 2 + 0.5);
  const len = z1 - z0 - 0.4;
  const cove = new THREE.RectAreaLight(LIGHT.coveColor, 0, len, 0.05);
  const zc = (z0 + z1) / 2;
  cove.position.set(wallX + 0.08, ledgeY - 0.02, zc);
  // 真下より少し壁の側へ向け、壁をなめるように照らす
  cove.lookAt(wallX - 0.25, ledgeY - 1.2, zc);
  main.userData.gate = cove.userData.gate = 'room';
  group.add(main, cove);

  // 間接照明が壁に作る光のにじみ（出っ張りのすぐ下が明るく、下へ行くほど薄れる）
  const canvas = document.createElement('canvas');
  canvas.width = 8;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.15, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.15)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 8, 128);
  const glowTex = new THREE.CanvasTexture(canvas);
  const glowH = Math.min(1.3, ledgeY - 0.05);
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(len + 0.2, glowH),
    new THREE.MeshBasicMaterial({
      map: glowTex,
      color: LIGHT.coveColor,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      opacity: 0,
    }),
  );
  glow.rotation.y = Math.PI / 2;
  glow.position.set(wallX + 0.004, ledgeY - glowH / 2, zc);
  glow.userData.noPick = true;
  // 出っ張りの下に隠した LED の帯
  const strip = new THREE.Mesh(
    new THREE.BoxGeometry(0.012, 0.006, len),
    new THREE.MeshBasicMaterial({ color: '#ffd2a0', toneMapped: false }),
  );
  strip.position.set(wallX + 0.06, ledgeY - 0.004, zc);
  strip.userData.noPick = true;
  strip.visible = false;
  group.add(glow, strip);

  let on = false;
  let since = 10; // 切り替えてからの秒数
  let fromLevel = 0;
  let level = 0;
  let seed = 1;
  const hash = (n) => {
    const s = Math.sin(n * 91.7 + seed * 13.1) * 43758.5453;
    return s - Math.floor(s);
  };
  return {
    group,
    get on() {
      return on;
    },
    get level() {
      return level;
    },
    set(value, instant = false) {
      if (value === on) return;
      on = value;
      since = instant ? 10 : 0;
      fromLevel = level;
      seed = Math.random() * 100;
    },
    update(dt) {
      since += dt;
      if (on) {
        // バチバチ：ばらばらに明滅してから、ふわっと点ききる
        if (since < LIGHT.flickerSeconds) level = hash(Math.floor(since * 28)) > 0.55 ? 0.35 + 0.5 * hash(since * 7) : 0.02;
        else level = Math.min(1, (since - LIGHT.flickerSeconds) / LIGHT.fadeSeconds) * 0.6 + 0.4;
      } else if (since < LIGHT.offSeconds) {
        level = fromLevel * (hash(Math.floor(since * 30)) > 0.4 ? 0.5 : 0.05) * (1 - since / LIGHT.offSeconds);
      } else level = 0;
      main.intensity = LIGHT.main * level;
      cove.intensity = LIGHT.cove * level;
      glow.material.opacity = LIGHT.glow * level;
      strip.visible = level > 0.02;
    },
  };
}

function dotTexture() {
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.3, 'rgba(255,255,255,0.6)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}
