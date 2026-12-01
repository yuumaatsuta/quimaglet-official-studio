import * as THREE from 'three';
import { addRoomShade } from './ambientShade.js';

// 部屋の中央に敷いた、厚手のエスニックのラグ（柄と凹凸は scripts/generate-rug.mjs で作る。縦横比 4:3 は柄の画像に合わせる）。
// 奥はソファの前、手前は床の QUIMAGLET の後ろの文字にかかる所まで（かかる文字はラグの上に載せる。floorLogo.js）。
// 左右はキーボードにかからない幅
//   t: 厚み / bevel: 縁の丸み（上面の縁を丸く落として、厚みがあるように見せる）
export const RUG = { x: 0, z: -6.65, w: 3.3, d: 2.475, t: 0.015, bevel: 0.008 };

// (x, z) がラグの上なら、ラグの厚みの分だけ持ち上げる高さ
export const rugLift = (x, z) => (Math.abs(x - RUG.x) < RUG.w / 2 && Math.abs(z - RUG.z) < RUG.d / 2 ? RUG.t : 0);

// ラグ：縁を丸めた厚い板に柄を貼り、周りの床に柔らかい接地の影、長辺の両端に房（フリンジ）を付ける。
// 毛足の布らしく、艶はなく（roughness 高め）、浅い角度でだけ毛先が光る（sheen）
export function buildRug(textures, roomShape) {
  const rug = new THREE.Group();
  const top = new THREE.MeshPhysicalMaterial({
    map: textures.rugAlbedo,
    normalMap: textures.rugNormal,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughness: 0.95,
    sheen: 1,
    sheenRoughness: 0.45,
    sheenColor: new THREE.Color('#d9b48c'),
    envMapIntensity: 0.35,
  });
  addRoomShade(top, roomShape); // 家具の足元や壁際の暗がりを、床と同じようにラグにも
  const slab = new THREE.Mesh(slabGeometry(), top);
  slab.position.set(RUG.x, 0, RUG.z);
  slab.castShadow = true;
  slab.receiveShadow = true;
  slab.userData.noPick = true;
  rug.add(slab, floorShadow(), ...fringes());
  return rug;
}

// 角を丸めた厚い板。上面と縁の丸みには、真上から見た位置のまま柄を貼る（縁の丸みには外周の焦げ茶のかがりが回り込む）
function slabGeometry() {
  const { w, d, t, bevel } = RUG;
  const shape = new THREE.Shape();
  const hw = w / 2 - bevel;
  const hd = d / 2 - bevel;
  shape.moveTo(-hw, -hd);
  shape.lineTo(hw, -hd);
  shape.lineTo(hw, hd);
  shape.lineTo(-hw, hd);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: t - bevel,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 4,
    curveSegments: 1,
  });
  // 押し出しの向き（+z）を上（+y）に。底の丸みは潰して床に付ける
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const y = Math.max(0, pos.getY(i));
    pos.setY(i, y);
    uv.setXY(i, (pos.getX(i) + w / 2) / w, 1 - (pos.getZ(i) + d / 2) / d);
  }
  geo.computeVertexNormals();
  return geo;
}

// ラグの周りの床に落ちる、柔らかい接地の影（厚みのある物が床から浮いて見えないように）
function floorShadow() {
  const { w, d } = RUG;
  const pad = 0.08;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = Math.round((512 * (d + 2 * pad)) / (w + 2 * pad));
  const ctx = canvas.getContext('2d');
  const sx = canvas.width / (w + 2 * pad);
  ctx.filter = `blur(${Math.round(0.025 * sx)}px)`;
  ctx.fillStyle = 'rgba(0,0,0,0.75)';
  ctx.fillRect(pad * sx, pad * sx, w * sx, d * sx);
  // ラグの下になる所は抜いておく。床すれすれの板なので、ラグの奥（画面で遠く、浅い角度で見る所）では
  // polygonOffset で手前に寄せた分がラグの厚みを越え、ラグの上に大きな黒い帯として透けて見えていた
  ctx.filter = 'none';
  ctx.globalCompositeOperation = 'destination-out';
  const inset = 0.012; // ラグの縁の丸みの下までは残す
  ctx.fillRect((pad + inset) * sx, (pad + inset) * sx, (w - 2 * inset) * sx, (d - 2 * inset) * sx);
  ctx.globalCompositeOperation = 'source-over';
  const tex = new THREE.CanvasTexture(canvas);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w + 2 * pad, d + 2 * pad),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(RUG.x, 0.001, RUG.z);
  mesh.userData.noPick = true;
  return mesh;
}

// 房：生成りの糸を、短い辺（左右の端）の縁から床へ垂らす
function fringes() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  let seed = 13;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let x = 1; x < canvas.width; x += 2.4) {
    const len = 22 + rand() * 9;
    const sway = (rand() - 0.5) * 3;
    const shade = 180 + rand() * 50;
    ctx.strokeStyle = `rgb(${shade}, ${shade * 0.92}, ${shade * 0.78})`;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.quadraticCurveTo(x + sway * 0.4, len * 0.5, x + sway, len);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.4, roughness: 1, side: THREE.DoubleSide });
  const LEN = 0.06;
  return [-1, 1].map((s) => {
    const f = new THREE.Mesh(new THREE.PlaneGeometry(RUG.d - 0.02, LEN), mat);
    // 長さ方向を z に、垂れる向きを外（±x）へ。根元は縁の丸みの下に少し潜らせる
    f.rotation.set(-Math.PI / 2, 0, (s * Math.PI) / 2);
    f.position.set(RUG.x + s * (RUG.w / 2 + LEN / 2 - 0.006), 0.0015, RUG.z);
    f.receiveShadow = true;
    f.userData.noPick = true;
    return f;
  });
}
