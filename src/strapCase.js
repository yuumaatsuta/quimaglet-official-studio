import * as THREE from 'three';
import { gltfLoader } from './gltf.js';

// 左の壁のリボンの棚（ribbonShelf.js）の 4 段目に置く、黒い枠の透明なケース。
// 中に Lavvy（ロボットの頭。public/models/robot.glb）のストラップをたくさん入れる：
//   奥の段は、天井の近くを左右に渡した金属の棒から、金属のチェーンで吊り下げる。
//   手前の段は床に座らせる。チェーンは丸環から頭の後ろ（壁の側）へ回して床に垂らす（顔の前に掛からないように）。
// 明かりを点けると、ケースの天井の LED が中を照らす（setLevel 0〜1）。
//
// x0: ケースの奥（壁の側）の面、zc: 幅の中心、y: 置く棚の上面。座標は部屋と同じ（x 左の壁 → 右、z 奥 → 手前）

export async function buildStrapCase(manager, { x0, zc, y, rand }) {
  const r = (a, b) => a + rand() * (b - a);
  const gltf = await gltfLoader(manager).loadAsync(`${import.meta.env.BASE_URL}models/robot.glb`);
  const src = gltf.scene;
  src.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  const box = new THREE.Box3().setFromObject(src);
  const size = box.getSize(new THREE.Vector3());
  const ctr = box.getCenter(new THREE.Vector3());
  // 底の中心が原点で幅 w の Lavvy。turn で正面（モデルの +z）を回す（π/2 で部屋の +x）
  const lavvy = (w, turn) => {
    const k = w / size.x;
    const m = src.clone();
    m.scale.setScalar(k);
    m.position.set(-ctr.x * k, -box.min.y * k, -ctr.z * k);
    const g = new THREE.Group();
    g.add(m);
    g.rotation.y = turn;
    return { g, h: size.y * k };
  };

  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: '#d4d4d8', roughness: 0.22, metalness: 1 });
  const eyeGeo = new THREE.TorusGeometry(0.0035, 0.0009, 6, 14);
  const ringGeo = new THREE.TorusGeometry(0.0085, 0.0013, 6, 22);
  // 頭の天辺 top に付けるヒートン（ねじ込みの小さな輪）と丸環。丸環の上端の位置を返す
  const fittings = (top, turn) => {
    const eye = new THREE.Mesh(eyeGeo, metal);
    eye.position.copy(top).add(new THREE.Vector3(0, 0.0035, 0));
    eye.rotation.y = turn;
    const ring = new THREE.Mesh(ringGeo, metal);
    ring.position.copy(top).add(new THREE.Vector3(0, 0.0115, 0));
    ring.rotation.y = turn + Math.PI / 2;
    g.add(eye, ring);
    return top.clone().add(new THREE.Vector3(0, 0.02, 0));
  };
  const chains = []; // チェーンの通り道（点の列）

  const CW = 0.6; // 幅（z）
  const CD = 0.22; // 奥行き（x）
  const CH = 0.38; // 高さ
  const BASE = 0.022; // 黒い台座の厚み
  const F = 0.012; // 枠の太さ
  const x1 = x0 + CD;
  const xc = (x0 + x1) / 2;
  const z0 = zc - CW / 2;
  const z1 = zc + CW / 2;
  const yf = y + BASE; // 中の床
  const yt = y + CH;

  const black = new THREE.MeshStandardMaterial({ color: '#101010', roughness: 0.4, metalness: 0.3 });
  const bar = (sx, sy, sz, px, py, pz, mat = black) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    m.position.set(px, py, pz);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
    return m;
  };
  // 台座・奥の黒い板・枠
  bar(CD, BASE, CW, xc, y + BASE / 2, zc);
  bar(0.006, CH - BASE, CW, x0 + 0.003, yf + (CH - BASE) / 2, zc, new THREE.MeshStandardMaterial({ color: '#161616', roughness: 0.8 }));
  for (const px of [x0 + F / 2, x1 - F / 2]) for (const pz of [z0 + F / 2, z1 - F / 2]) bar(F, CH - BASE, F, px, yf + (CH - BASE) / 2, pz);
  for (const px of [x0 + F / 2, x1 - F / 2]) bar(F, F, CW, px, yt - F / 2, zc);
  for (const pz of [z0 + F / 2, z1 - F / 2]) bar(CD, F, F, xc, yt - F / 2, pz);
  bar(F, F, CW, x1 - F / 2, yf + F / 2, zc);
  // 天井の LED（手前の枠の内側の細い帯）
  const ledMat = new THREE.MeshBasicMaterial({ color: '#000000', toneMapped: false });
  const led = bar(0.008, 0.003, CW - 2 * F - 0.02, x1 - F - 0.006, yt - F - 0.002, zc, ledMat);
  led.castShadow = false;

  // 透明な板（前・左右・天井）。周りの景色と明かりがうっすら映る
  const glass = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    roughness: 0.04,
    metalness: 0,
    transparent: true,
    opacity: 0.1,
    envMapIntensity: 1.4,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const pane = (w, h, px, py, pz, ry, rx = 0) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), glass);
    m.position.set(px, py, pz);
    m.rotation.set(rx, ry, 0, 'YXZ');
    m.renderOrder = 2;
    g.add(m);
  };
  const ih = CH - BASE - F;
  pane(CW - 2 * F, ih, x1 - F / 2, yf + ih / 2, zc, Math.PI / 2);
  pane(CD - 2 * F, ih, xc, yf + ih / 2, z0 + F / 2, 0);
  pane(CD - 2 * F, ih, xc, yf + ih / 2, z1 - F / 2, 0);
  pane(CD - 2 * F, CW - 2 * F, xc, yt - F / 2, zc, 0, -Math.PI / 2);

  // 奥の段：金属の棒から吊る
  const rodY = yt - F - 0.03;
  const rodX = x0 + 0.075;
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, CW - 2 * F, 10), metal);
  rod.rotation.x = Math.PI / 2;
  rod.position.set(rodX, rodY, zc);
  rod.castShadow = true;
  g.add(rod);
  const nHang = 6;
  for (let i = 0; i < nHang; i++) {
    const z = z0 + F + 0.05 + (i * (CW - 2 * F - 0.1)) / (nHang - 1) + r(-0.008, 0.008);
    const turn = 1.15 + r(-0.35, 0.35);
    const len = r(0.035, 0.11); // 棒から丸環までのチェーンの長さ
    const head = lavvy(r(0.058, 0.068), turn);
    const ringTop = new THREE.Vector3(rodX, rodY - 0.004 - len, z);
    const top = ringTop.clone().add(new THREE.Vector3(0, -0.02, 0));
    head.g.position.set(rodX, top.y - head.h, z);
    head.g.rotation.z = r(-0.06, 0.06);
    g.add(head.g);
    fittings(top, turn);
    // 棒に掛けた輪から、まっすぐ下へ
    chains.push([new THREE.Vector3(rodX + 0.001, rodY + 0.004, z), new THREE.Vector3(rodX + 0.003, rodY - 0.006, z + 0.001), ringTop]);
  }

  // 手前の段：床に座らせる
  const nSit = 4;
  const sitX = x0 + 0.15;
  for (let i = 0; i < nSit; i++) {
    const z = z0 + F + 0.075 + (i * (CW - 2 * F - 0.15)) / (nSit - 1) + r(-0.012, 0.012);
    const w = r(0.066, 0.074);
    const turn = 1.1 + r(-0.3, 0.3);
    const head = lavvy(w, turn);
    head.g.position.set(sitX + r(-0.008, 0.008), yf, z);
    head.g.rotation.z = r(-0.05, 0.05);
    g.add(head.g);
    const p = head.g.position;
    const top = new THREE.Vector3(p.x, yf + head.h + 0.001, p.z);
    const ringTop = fittings(top, turn);
    const side = i % 2 ? 1 : -1;
    const back = w / 2 + 0.008; // 頭の後ろの面より少し外
    const fy = yf + 0.0025;
    chains.push([
      ringTop.clone().add(new THREE.Vector3(-0.004, -0.004, 0)),
      new THREE.Vector3(p.x - back * 0.6, top.y - 0.004, p.z + side * 0.004),
      new THREE.Vector3(p.x - back, top.y - head.h * 0.35, p.z + side * 0.01),
      new THREE.Vector3(p.x - back * 1.02, yf + 0.012, p.z + side * 0.018),
      new THREE.Vector3(p.x - back * 0.95, fy, p.z + side * 0.035),
      new THREE.Vector3(p.x - back * 0.75, fy, p.z + side * 0.055),
    ]);
  }

  // チェーン：楕円の輪を、向きを 90° ずつ変えながら曲線に沿って並べる（全部で 1 つの InstancedMesh）
  const pitch = 0.0046;
  const curves = chains.map((pts) => new THREE.CatmullRomCurve3(pts));
  const counts = curves.map((c) => Math.max(2, Math.floor(c.getLength() / pitch)));
  const link = new THREE.TorusGeometry(0.0023, 0.00068, 5, 10);
  link.scale(1.45, 1, 1); // 長い方向が x
  const chain = new THREE.InstancedMesh(link, metal, counts.reduce((a, b) => a + b, 0));
  const m4 = new THREE.Matrix4();
  const qa = new THREE.Quaternion();
  const qt = new THREE.Quaternion();
  const X = new THREE.Vector3(1, 0, 0);
  const one = new THREE.Vector3(1, 1, 1);
  let n = 0;
  curves.forEach((c, ci) => {
    for (let i = 0; i < counts[ci]; i++) {
      const u = (i + 0.5) / counts[ci];
      const tan = c.getTangentAt(u);
      qa.setFromUnitVectors(X, tan);
      qt.setFromAxisAngle(tan, (i % 2) * (Math.PI / 2) + 0.3);
      m4.compose(c.getPointAt(u), qt.multiply(qa), one);
      chain.setMatrixAt(n++, m4);
    }
  });
  chain.castShadow = true;
  g.add(chain);

  // ケースの中を照らす LED の光
  const light = new THREE.PointLight('#ffdcb0', 0, 0.7, 2);
  light.position.set(x1 - 0.03, yt - 0.04, zc);
  light.userData.gate = 'room';
  g.add(light);

  g.traverse((o) => (o.userData.noPick = true));
  return {
    group: g,
    footprint: { x0, x1, z0, z1 },
    setLevel(level) {
      light.intensity = 0.16 * level;
      ledMat.color.setRGB(1, 0.86, 0.68).multiplyScalar(2.2 * level);
    },
  };
}
