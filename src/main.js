import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createAdaptiveResolution, startRatio } from './adaptiveResolution.js';
import { CONFIG } from './config.js';
import { createAboutView } from './aboutView.js';
import { GOODS, MEMBERS, NEWS_LIST, SECTIONS, loadContent, memberHtml, memberImageUrl } from './content.js';
import { createGoodsPaper } from './goodsPaper.js';
import { hit } from './hit.js';
import { createHotspots, isPickable, isShown } from './hotspots.js';
import { createInput, isTouchDevice } from './input.js';
import { createMemberCard } from './memberCard.js';
import { createMemberHolo } from './memberHolo.js';
import { createPanel } from './panel.js';
import { loadRoom } from './room.js';
import { KINDS, fetchCurrentWeather, isDaylight, weatherParams } from './weather.js';
import { createWeather } from './weatherScene.js';
import { fitWindow, updateWindowCamera } from './windowCamera.js';
import { allReady, compileShadows, compileSliced, createLightGate, createShadowCache } from './shadowCache.js';
import { playCrtVideo } from './crtScreen.js';
import { nextTask } from './nextTask.js';
import { useRenderer } from './gltf.js';
import { queueTextures, setTextureUploader, texturesUploaded } from './textureQueue.js';

if (isTouchDevice()) document.documentElement.classList.add('is-touch');
hit('visit');

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const bootLabel = document.getElementById('boot-label');

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
setTextureUploader(renderer);
useRenderer(renderer);
// 描く解像度の上限と下限。スマホは画面が小さく画素が細かいので、低い解像度だと荒さが目立つ。上限を上げ、下げすぎないようにする。
const touchScreen = isTouchDevice();
// PC も高解像度の画面（表示拡大 150%・200%）は画面の細かさまで描き、ふつうの画面（100%）は少し細かく描いて縮める（縁のギザギザが減る）。
// 重い端末では、自動で下げる（adaptiveResolution.js）。下げても 7 割まで
const maxPixelRatio = touchScreen ? Math.min(devicePixelRatio, 2) : Math.min(2, Math.max(devicePixelRatio, 1.25));
const minPixelRatio = touchScreen ? Math.max(1, maxPixelRatio * 0.75) : Math.max(0.8, maxPixelRatio * 0.7);
renderer.setPixelRatio(startRatio(maxPixelRatio, minPixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.localClippingEnabled = true; // シャッターの幕を巻き取り位置で切り取る
document.getElementById('app').append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#000');
const pmrem = new THREE.PMREMGenerator(renderer);

// 読み込みの表示。ファイルのダウンロードで 90% まで、残りはシェーダーの組み立て（precompile）
let bootShown = 0;
function onBootProgress(p) {
  bootShown = Math.max(bootShown, Math.floor(p * 90));
  bootLabel.textContent = `LOADING... ${bootShown}%`;
}

// 文章とお知らせ（backend/ の API。読めなければ public/content.json）。
// 部屋のモデルと同時に読み始め、壁のメニューとお知らせを作る直前に待つ（studioRoom.js）
const contentReady = loadContent().then(() => performance.mark('q:content'));
// 今の天気も読み込みと並べて先に取る。シェーダーを組み立てる前に昼夜・天気（＝点く光）を決めておけば、
// 起動の後に光の組み合わせが変わって組み立て直すことがない（?weather=… の指定があればそれを使う）
const weatherQuery = new URLSearchParams(location.search);
const liveWeatherReady =
  !weatherQuery.get('weather') ? fetchCurrentWeather().catch(() => null) : Promise.resolve(null);
const roomReady = loadRoom(CONFIG.modelUrl, onBootProgress, contentReady);
// 最初の環境マップ（周囲を撮るまでの仮の映り込み）。作るのに 0.3〜0.8 秒止まるので、ファイルのダウンロードを始めてから作る
// （先に作ると、その間ダウンロードが始まらない）
await nextTask();
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
const room = await roomReady;
performance.mark('q:room');
scene.add(room.group);
// 部屋ごとの見え方の上書き（目線の高さ・画角など）
const view = { ...CONFIG.view, ...room.view };
const camera = new THREE.PerspectiveCamera(50, 1, view.near, view.far);

// 部屋の中から周囲を撮り、映り込みと回り込む光に使う
// （床に窓の光が映り、壁の陰も部屋の色で持ち上がる）。天気が変わるたびに撮り直す。
// シャッターが閉まっていても、開いたときの部屋を撮る
let envBase = room.hasLights ? 0.3 : 1.0;
const cubeTarget = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType });
const cubeCamera = new THREE.CubeCamera(0.05, view.far, cubeTarget);
const envMixer = createEnvMixer();
// blend: 今の環境マップから、天気の移り変わりと同じ速さでなめらかに替える
// （光だけ先に変わって、あとから映り込みがいきなり替わると、暗くなるのが 2 段階に見える）
function captureEnvironment(blend = false) {
  if (!room.probe) return;
  const open = shutterOpen;
  setShutter(1, false);
  // 床の映り込みは隠して撮る（向きごとに映り込みを描き直すことになり重い。周囲の画像にはほとんど写らない）
  const mirrors = [];
  scene.traverse((o) => o.userData.mirror && o.visible && mirrors.push(o));
  for (const o of mirrors) o.visible = false;
  cubeCamera.position.copy(room.probe);
  cubeCamera.update(renderer, scene);
  for (const o of mirrors) o.visible = true;
  setShutter(open, false);
  envMixer.capture(cubeTarget.texture, blend);
  envBase = room.hasLights ? 0.5 : 1.0;
}

// 周囲を、1 フレームに 1 面ずつ撮る（部屋の明かりを点けた・消したときなど、部屋を見ている間の撮り直し）。
// 6 面を一度に撮ると、その 1 フレームで部屋全体を 6 回描くことになり、そこで大きく止まる。
// 撮り終わったら、今の映り込みからなめらかに替える
let envFace = -1; // 次に撮る面（-1 = 撮っていない）
function captureEnvironmentSpread() {
  if (room.probe) envFace = 0;
}
function stepEnvironmentCapture() {
  if (envFace < 0) return;
  const open = shutterOpen;
  const intensity = scene.environmentIntensity;
  setShutter(1, false);
  const mirrors = [];
  scene.traverse((o) => o.userData.mirror && o.visible && mirrors.push(o));
  for (const o of mirrors) o.visible = false;
  cubeCamera.position.copy(room.probe);
  cubeCamera.updateMatrixWorld();
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(cubeTarget, envFace);
  renderer.render(scene, cubeCamera.children[envFace]);
  renderer.setRenderTarget(prev);
  for (const o of mirrors) o.visible = true;
  setShutter(open, false);
  scene.environmentIntensity = intensity;
  if (++envFace < 6) return;
  envFace = -1;
  envMixer.capture(cubeTarget.texture, true);
  envBase = room.hasLights ? 0.5 : 1.0;
}

// 環境マップを少しずつ切り替える。撮った周囲の画像（キューブ）を「元」と「行き先」で混ぜ、
// 混ぜた画像から部屋に当てる環境マップ（shown、ずっと同じ 1 枚）を作り直す
function createEnvMixer() {
  const SIZE = 256;
  const makeCube = () => new THREE.WebGLCubeRenderTarget(SIZE, { type: THREE.HalfFloatType });
  const fromCube = makeCube();
  const toCube = makeCube();
  const mixCube = makeCube(); // いま部屋に当てている画像の元
  const mat = new THREE.ShaderMaterial({
    uniforms: { a: { value: null }, b: { value: null }, k: { value: 0 } },
    vertexShader: `varying vec3 vDir;
void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform samplerCube a;
uniform samplerCube b;
uniform float k;
varying vec3 vDir;
void main() { vec3 d = normalize(vDir); gl_FragColor = mix(textureCube(a, d), textureCube(b, d), k); }`,
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
  });
  // 目のまわりを包む箱に、2 つの画像を方向ごとに混ぜて描き、それをキューブカメラで撮る
  const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat);
  const mixScene = new THREE.Scene().add(box);
  const mixCamera = new THREE.CubeCamera(0.1, 10, mixCube);
  mixScene.add(mixCamera);
  let shown = null;
  let k = 1;
  // 混ぜ直すのは 1 秒に 24 回まで（毎回、映り込みの画像を作り直すので重い。少しずつ替わるので、間引いても段は見えない）
  let wait = 0;

  const draw = (a, b, amount, target) => {
    mat.uniforms.a.value = a;
    mat.uniforms.b.value = b;
    mat.uniforms.k.value = amount;
    mixCamera.renderTarget = target;
    mixCamera.update(renderer, mixScene);
  };
  const apply = () => {
    shown = pmrem.fromCubemap(mixCube.texture, shown);
    scene.environment = shown.texture;
  };

  return {
    // 混ぜる材質と、環境マップを作る材質のシェーダーを裏で組み立てておく（最初に撮るときに止まらないように）
    compile() {
      const prev = renderer.getRenderTarget();
      renderer.setRenderTarget(mixCube, 0);
      pmrem.compileCubemapShader();
      renderer.compile(mixScene, mixCamera.children[0]);
      renderer.setRenderTarget(prev);
    },
    capture(cubeTexture, blend) {
      draw(cubeTexture, cubeTexture, 1, toCube);
      if (!shown || !blend) {
        draw(toCube.texture, toCube.texture, 1, mixCube);
        apply();
        k = 1;
        return;
      }
      // いま見えている画像（切り替えの途中なら混ざった画像）から始める
      draw(mixCube.texture, mixCube.texture, 0, fromCube);
      k = 0;
    },
    update(dt) {
      if (k >= 1) return;
      // weatherScene.js の移り変わりと同じ速さ
      k += (1 - k) * (1 - Math.exp(-dt * 1.8)) + dt * 0.01;
      if (k > 0.995) k = 1;
      wait -= dt;
      if (wait > 0 && k < 1) return;
      wait = 1 / 24;
      draw(fromCube.texture, toCube.texture, k, mixCube);
      apply();
    },
  };
}

// ---------- シャッター ----------

// 開くと真っ暗な部屋に光が差し込む。閉まっている間は回り込む光も絞る
const SHUTTER_SECONDS = 7;
let shutterOpen = room.shutter ? 0 : 1;
let shutterProgress = shutterOpen;
let shutterTarget = shutterOpen;
function setShutter(open, moving) {
  shutterOpen = open;
  room.shutter?.setOpen(open, moving);
  weather?.setOpenness(open);
  scene.environmentIntensity = envBase * open;
}
function updateShutter(dt) {
  if (shutterProgress === shutterTarget) return;
  const dir = Math.sign(shutterTarget - shutterProgress);
  shutterProgress = THREE.MathUtils.clamp(shutterProgress + (dir * dt) / SHUTTER_SECONDS, 0, 1);
  if ((dir > 0 && shutterProgress >= shutterTarget) || (dir < 0 && shutterProgress <= shutterTarget)) {
    shutterProgress = shutterTarget;
  }
  // モーター駆動らしく、ほぼ一定の速さで、動き出しと止まり際だけ少しやわらかく
  const p = shutterProgress;
  const open = 0.85 * p + 0.15 * (0.5 - 0.5 * Math.cos(Math.PI * p));
  const moving = shutterProgress !== shutterTarget;
  setShutter(open, moving);
  if (!moving && open === 1) captureEnvironment();
}
// プラネタリウム：星を映し始めたらシャッターを閉め、やめたら元の開き具合に戻す
let skyShut = false;
let shutterBeforeSky = 1;
let lampHold = false;
function updatePlanetariumShutter() {
  const on = !!room.planetarium?.on;
  if (on !== skyShut) {
    skyShut = on;
    if (on) {
      shutterBeforeSky = shutterTarget;
      shutterTarget = 0;
    } else {
      shutterTarget = shutterBeforeSky;
    }
  }
  // 閉まっている間も蛍光灯は消さない（シャッターが開き始めたら、ふだんの扱いに戻す）
  if (on) lampHold = true;
  else if (shutterOpen > 0) lampHold = false;
  weather?.setLampHold(lampHold);
}

// ---------- 天気 ----------

let weather = null;
// 最初の天気：URL の指定 → 取れていれば今の天気（少しだけ待つ）→ 晴れの昼
const fixedWeather = weatherQuery.get('weather');
const earlyWeather = await Promise.race([liveWeatherReady, new Promise((res) => setTimeout(() => res(null), 1500))]);
const initialWeather =
  fixedWeather && KINDS[fixedWeather]
    ? weatherParams(fixedWeather, !weatherQuery.has('night'))
    : (earlyWeather?.params ?? weatherParams('clear', isDaylight())); // 天気がまだ分からなければ、時計で昼・夜を決める
if (room.weatherRig) {
  weather = createWeather({
    scene,
    renderer,
    rig: room.weatherRig,
    initial: initialWeather,
    onSettled: () => captureEnvironment(true),
  });
}
// 描く前に、すべての材質のシェーダーをまとめて組み立てておく。
// 何もしないと、最初に描くときに 1 つずつ組み立てるので、その間（Windows では十数秒）画面が止まる。
// まとめて渡すと GPU 側で並べて組み立て、待つ間も読み込み画面は動く。
// 周囲を撮るとき・床の映り込み（描き先が画像）と画面に描くときでは、同じ材質でも別のシェーダーになるので両方作る。
// （画像に描く分を、部屋を見せてから裏で作ることも試したが、裏で組み立てている間は映像や画像を GPU へ送るのが待たされて
//   画面が止まり、シャッターが上がるのもかえって遅くなった）
// 組み立ての進み具合はわからないので、表示は 99% へ向けて少しずつ進める
// プラネタリウムの光と天井の蛍光灯は、点いていない間は描く計算から外す（shadowCache.js）。シェーダーを組み立てる前に外しておく
const lightGate = createLightGate(renderer, scene, camera, { targets: [cubeTarget] });
onBootProgress(1);
const creep = setInterval(() => {
  bootShown += (99 - bootShown) * 0.25;
  bootLabel.textContent = `LOADING... ${Math.floor(bootShown)}%`;
}, 400);
await precompile();
clearInterval(creep);
bootLabel.textContent = 'LOADING... 100%';
performance.mark('q:compiled');
// 先読みで開けたシャッターを、起動時の開き具合（閉めた状態）に戻す。
// shutterOpen は setShutter(1) で書き換わっているので、動かしている値（shutterProgress）から戻す
setShutter(shutterProgress, false);
captureEnvironment();
performance.mark('q:env');
// ブラウン管の映像はここから流す（読み込みは部屋を作るときに始めている）
playCrtVideo();

async function precompile() {
  setShutter(1, false); // 開いたときにだけ見える物も含める
  // 夜は月が下りてくると月の光が点くので、月の光の組は外さない（外すと、点いた直後に全部組み立て直して止まる）
  lightGate.prime(initialWeather.night ? ['moon'] : []);
  // 画像（テクスチャ）を先に GPU へ送り終える。読み込み中から送っているので、残りは後から作った画像くらい（textureQueue.js）。
  // シェーダーの組み立てと同時に送ると、送るのが組み立ての後に待たされて、1 枚で 0.5 秒以上止まることがある
  queueTextures(scene);
  await texturesUploaded();
  try {
    // 物のまとまりごとに区切って組み立てを始める（shadowCache.js）
    await compileSliced(renderer, scene, camera, { targets: [cubeTarget, null] });
    // 日差しの影を描く材質と、環境マップを作る材質も（renderer.compile では組み立てられない）
    compileShadows(renderer, scene, camera, cubeTarget);
    envMixer.compile();
    // GPU 側の組み立ては並べて進む。全部できあがるまで待つ（待つ間も読み込み画面は動く）
    await allReady(renderer);
    await warmPrograms();
  } catch (e) {
    console.info('[boot] シェーダーの先読みに失敗しました（描くときに組み立てます）', e);
  }
}

// できあがったシェーダーの、最初に使うときの下調べ（uniform の場所を GPU に問い合わせる。全部で 0.2 秒ほど）も、
// 区切りながら済ませておく。最初の描画でまとめて行うと、そのぶん止まる
async function warmPrograms() {
  let slice = performance.now();
  for (const p of renderer.info.programs) {
    p.getUniforms();
    p.getAttributes();
    if (performance.now() - slice > 30) {
      await nextTask();
      slice = performance.now();
    }
  }
}

// 起動の後で初めて見せる物（メンバーの名前・Goods の紙）のシェーダーを、裏で組み立てて最初の下調べまで済ませる。
// これをしないと、初めて見せたフレームで 0.2 秒ほど止まる（ちょうど動き出すところなので目立つ）。
// 見えない物は組み立てられないので、組み立てを始める一瞬だけ見せる（描く前に戻すので、画面には出ない）
const warmed = new Map();
function warmUp(key, obj) {
  if (!obj) return Promise.resolve();
  if (!warmed.has(key)) {
    const job = (async () => {
      const was = obj.visible;
      obj.visible = true;
      let compiling;
      try {
        compiling = renderer.compileAsync(obj, camera, scene);
      } finally {
        obj.visible = was;
      }
      await compiling;
      await allReady(renderer);
      await warmPrograms();
      // 画像（テクスチャ）も先に GPU へ送っておく（組み立てでは送られず、初めて映したフレームで送られて止まる。Goods の紙で 0.4 秒ほど）
      const textures = new Set();
      obj.traverse((o) => {
        for (const m of [o.material].flat()) for (const v of Object.values(m ?? {})) if (v?.isTexture) textures.add(v);
      });
      for (const t of textures) {
        renderer.initTexture(t);
        await nextTask();
      }
    })().catch(() => {});
    warmed.set(key, job);
  }
  return warmed.get(key);
}

if (weather) {
  // 最初の 1 回はすぐに切り替え、以降はなめらかに移り変わらせる
  let shown = false;
  const setWeather = (params) => {
    const instant = !shown;
    weather.set(params, { instant });
    shown = true;
    // 夜は月を下ろす（触れると星空を映す）
    room.planetarium?.setNight(!!params.night);
    // 左上のロゴ：昼は黒、夜は白（style.css）
    document.body.classList.toggle('is-night', !!params.night);
    // 行き先の天気の環境マップを先に撮り、光と一緒に少しずつ替える
    if (!instant) weather.previewTarget(() => captureEnvironment(true));
  };

  let firstLive = true;
  let lastKind = earlyWeather?.kind ?? 'clear'; // 最後に取れた天気の種類
  let shownNight = !!initialWeather.night;
  let retryTimer = 0;
  async function applyLiveWeather() {
    clearTimeout(retryTimer);
    try {
      const early = firstLive ? await liveWeatherReady : null;
      firstLive = false;
      const now = early ?? (await fetchCurrentWeather());
      lastKind = now.kind;
      shownNight = !!now.params.night;
      setWeather(now.params);
    } catch (err) {
      console.warn('[weather]', err);
      // 天気が取れないあいだも、昼・夜は時計に合わせる（天気は最後に取れたもののまま）
      const night = !isDaylight();
      if (night !== shownNight) {
        shownNight = night;
        setWeather(weatherParams(lastKind, !night));
      }
      retryTimer = setTimeout(applyLiveWeather, 60 * 1000);
    }
  }

  // ?weather=rain&night のように URL で天気を指定すると、その天気のまま変えない（見た目の確認用）
  if (fixedWeather && KINDS[fixedWeather]) {
    setWeather(initialWeather);
  } else {
    applyLiveWeather();
    setInterval(applyLiveWeather, CONFIG.weatherRefreshMinutes * 60 * 1000);
  }
}

// ---------- 視点 ----------

const input = createInput();
let win;
let eyeDistance;
function onResize() {
  renderer.setSize(innerWidth, innerHeight);
  win = fitWindow(room.bounds, innerWidth / innerHeight, view.crop, view.eyeHeight);
  eyeDistance = Math.max(win.halfW, win.halfH) * view.distanceFactor;
}
onResize();
addEventListener('resize', onResize);

const motion = reducedMotion ? 0.3 : 1;
const eye = new THREE.Vector3(win.cx, win.cy, win.cz + eyeDistance);
const eyeTarget = new THREE.Vector3();

// ---------- ズーム（中央のブラウン管など、room.focus の物を押したとき） ----------
// 窓（画面）そのものを物の手前まで縮めて近づける。窓の見せ方（off-axis）はそのまま
const ZOOM = {
  margin: 1.35, // 物の大きさに対する余白（大きいほど引き気味）
  gap: 0.08, // 物の前面から窓までの距離（m）
  seconds: 1.4, // ズームにかかる時間
};
const zoom = { target: null, amount: 0, to: 0, focusWin: null, opts: null };
const shownWin = { cx: 0, cy: 0, cz: 0, halfW: 1, halfH: 1 };
const robotEye = new THREE.Vector3();
const zoomBack = document.getElementById('zoom-back');

// opts.window()：窓をじかに決める（メンバーのホログラム。main.js の memberWindow）。opts.margin：余白。opts.top / opts.bottom()：画面の上下で空けておく画素（ロゴやボタンの分）。
// 物の大きさは、床の影など押せない飾りを含めずに測る（物そのものが押せない飾りのとき＝壁の投影は、それを測る）
function focusWindow(obj, opts = {}) {
  if (opts.window) return opts.window();
  const box = new THREE.Box3();
  obj.traverse((o) => o.isMesh && (o === obj || !o.userData.noPick) && box.expandByObject(o, true));
  const c = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const margin = opts.margin ?? ZOOM.margin;
  const top = opts.top?.() ?? 0;
  const bottom = opts.bottom?.() ?? 0;
  const usable = Math.max(0.3, (innerHeight - top - bottom) / innerHeight);
  const aspect = innerWidth / innerHeight;
  let halfH = ((size.y / 2) * margin) / usable;
  let halfW = halfH * aspect;
  const minHalfW = (size.x / 2) * margin;
  if (halfW < minHalfW) {
    halfW = minHalfW;
    halfH = halfW / aspect;
  }
  // 空けておく上下の画素の分だけ、物を空いている所の中央へずらす
  const perPx = (2 * halfH) / innerHeight;
  return { cx: c.x, cy: c.y + ((top - bottom) / 2) * perPx, cz: box.max.z + ZOOM.gap, halfW, halfH };
}

function zoomToObject(obj, opts = null) {
  zoom.target = obj;
  zoom.opts = opts;
  zoom.focusWin = focusWindow(obj, opts ?? {});
  zoom.to = 1;
  hotspots.setEnabled(false);
  document.body.classList.add('is-zoomed');
}

function zoomTo(id) {
  const obj = room.focus?.get(id);
  if (!obj) return false;
  zoomToObject(obj);
  zoomBack.hidden = false;
  return true;
}

function zoomOut() {
  if (!zoom.to) return;
  zoom.to = 0;
  document.body.classList.remove('is-zoomed');
  zoomBack.hidden = true;
  if (news.index >= 0) endNews();
  if (member.key) closeMember();
}

const zoomOutTap = act(zoomOut);
zoomBack.addEventListener('click', zoomOutTap);
addEventListener('keydown', (e) => e.key === 'Escape' && zoomOut());
// ズーム中は画面のどこを押しても戻る（お知らせを読んでいる間は、下のボタンか Esc で）
addEventListener('pointerup', (e) => {
  if (zoom.to && zoom.amount > 0.6 && e.target.tagName === 'CANVAS' && news.index < 0) zoomOutTap();
});

const ease = (x) => x * x * (3 - 2 * x);
function updateZoom(dt) {
  const step = dt / ZOOM.seconds;
  zoom.amount = zoom.to ? Math.min(1, zoom.amount + step) : Math.max(0, zoom.amount - step);
  if (!zoom.to && zoom.amount === 0 && zoom.target) {
    zoom.target = null;
    zoom.opts = null;
    if (document.getElementById('panel').hidden && !holo.pending && !about.isOpen && !goods.open && news.index < 0) {
      hotspots.setEnabled(true);
    }
  }
  if (zoom.target) zoom.focusWin = focusWindow(zoom.target, zoom.opts ?? {});
  const k = ease(zoom.amount);
  const fw = zoom.focusWin ?? win;
  for (const key of ['cx', 'cy', 'cz', 'halfW', 'halfH']) shownWin[key] = THREE.MathUtils.lerp(win[key], fw[key], k);
  // eyeX：目だけを窓の中心から横へずらす（窓はそのままで、横を向いた物を正面寄りから見る。メンバーの HB）
  shownWin.eyeX = THREE.MathUtils.lerp(win.eyeX ?? 0, fw.eyeX ?? 0, k);
  return k;
}

// ---------- 連続タップ対策 ----------
// 切り替えを始めたら、少しの間（hold 秒）と、準備（画像の用意・シェーダーの組み立て）を待っている間は、次の操作を受け付けない。
// 2 度押し・連打で、開いた物がすぐ閉じたり、別の物と取り合って動きが乱れたり、リンクが何枚も開いたりしないように
const tapGate = { until: 0, busy: false };
function act(fn, hold = 0.45) {
  return (...args) => {
    const now = performance.now();
    if (tapGate.busy || now < tapGate.until) return undefined;
    tapGate.until = now + hold * 1000;
    const r = fn(...args);
    if (r && typeof r.then === 'function') {
      tapGate.busy = true;
      r.catch(() => {}).finally(() => {
        tapGate.busy = false;
        tapGate.until = performance.now() + hold * 1000;
      });
    }
    return r;
  };
}

// ---------- クリックできる家具とパネル ----------

const tooltip = document.getElementById('tooltip');
// メンバーの楽器：紹介が登録されていない楽器は押せなくし、チップも置かない
for (const [key, m] of room.members ?? []) {
  const info = memberFor(key);
  if (info) {
    m.object.userData.hotspotLabel = info.part ? `${info.name}（${info.part}）` : info.name;
  } else {
    room.hotspots.delete(`member:${key}`);
    m.object.traverse((o) => o.userData.hotspotId === `member:${key}` && delete o.userData.hotspotId);
    m.object.traverse((o) => o.userData.setGlow && (o.visible = false));
  }
}
const hotspots = createHotspots({
  camera,
  root: room.group,
  hotspots: room.hotspots,
  sections: SECTIONS,
  tooltip,
  highlightColor: CONFIG.highlightColor,
  onSelect: act((id) => (id.startsWith('member:') ? openMember(id.slice(7)) : zoomTo(id) || requestSection(id))),
});
const panel = createPanel(SECTIONS, {
  guard: act,
  onRequest: act(requestSection),
  onOpen: () => {
    zoomOut();
    hotspots.setEnabled(false);
    holo.beamTo = 1;
    document.body.classList.add('is-holo'); // 後ろの大きな文字を退かす
  },
  onClosing: () => {
    holo.beamTo = 0;
    document.body.classList.remove('is-holo');
    room.robot?.release({ win });
  },
  onClose: () => !zoom.target && !holo.pending && !about.isOpen && !goods.open && hotspots.setEnabled(true),
});

// About だけは、ホログラムではなく画面いっぱいの文字で見せる（aboutView.js）。
// 読んでいる間、お知らせのロボットは画面の外へはけ、往復するロボットがときどき目の前までのぞきに来る
const about = createAboutView({
  guard: act,
  onOpen: () => {
    zoomOut();
    hotspots.setEnabled(false);
    document.body.classList.add('is-about');
    room.robot?.setPeek?.(true);
  },
  onClose: () => {
    document.body.classList.remove('is-about');
    room.robot?.setPeek?.(false);
    if (!zoom.target && !panel.isOpen && !holo.pending && !goods.open) hotspots.setEnabled(true);
  },
});

// ---------- Goods ----------
// Goods だけは、ロボットが底のマグネットに紙のメニューを吊るして、目の前の読みやすい所まで持ってくる（goodsPaper.js）。
// 紙の外を押すか Esc で、紙を巻き上げて帰っていく。紙の中の ONLINE STORE を押すと購入ページを開く
const goodsPaper = createGoodsPaper();
goodsPaper.group.visible = false;
room.robot?.carry?.add(goodsPaper.group);
// 紙の絵は手間がかかる（紙の質感と文字を描く）ので、起動中には描かない。起動が落ち着いた後か、開いたときに描く
let goodsReady = null;
const drawGoods = () => (goodsReady ??= goodsPaper.draw(GOODS, { maxTexture: renderer.capabilities.maxTextureSize }));
const goodsSr = document.getElementById('goods-sr');
const goods = { open: false, releaseIn: -1 };
const GOODS_ROLL_UP = 0.55; // 閉じるとき、紙を巻き上げてから帰るまで（秒）

async function openGoods() {
  if (!room.robot?.carry) return panel.open('goods'); // ロボットがいない部屋では、ほかと同じパネルで見せる
  zoomOut();
  hotspots.setEnabled(false);
  goods.open = true;
  goods.releaseIn = -1;
  document.body.classList.add('is-goods'); // 紙に重なる IMMERSE ボタンを隠す
  history.replaceState(null, '', '#goods');
  // 紙の絵とシェーダーを用意し終えてから、ロボットを動かす（運んでくる途中で止まらないように）
  await drawGoods();
  await warmUp('goods', goodsPaper.group);
  if (!goods.open) return;
  // 前に写真を大きくしたままなら、ふだんの並びに戻してから持ってくる
  if (goodsPaper.focus >= 0) {
    await goodsPaper.setFocus(-1, { instant: true });
    renderer.initTexture(goodsPaper.texture);
  }
  room.robot.deliver(goodsPaper.size);
  // 読み上げ・キーボード用に、同じ中身を見えない文章でも置く（購入ページのリンクもここから辿れる）
  goodsSr.innerHTML = `<h2>${SECTIONS.goods.title}</h2>${SECTIONS.goods.body}`;
  goodsSr.hidden = false;
  goodsSr.focus({ preventScroll: true });
}

function closeGoods() {
  if (!goods.open) return;
  goods.open = false;
  goods.releaseIn = GOODS_ROLL_UP;
  goodsSr.hidden = true;
  document.body.classList.remove('is-goods');
  history.replaceState(null, '', location.pathname + location.search);
  if (!zoom.target && !panel.isOpen && !holo.pending && !about.isOpen) hotspots.setEnabled(true);
}

// ほかのメニューを選んだときは、巻き上げを待たずにすぐ帰す
function dropGoods() {
  if (!goods.open && goods.releaseIn < 0) return;
  closeGoods();
  goods.releaseIn = -1;
  room.robot?.release({ win });
}

function updateGoods(dt) {
  if (goods.releaseIn >= 0 && (goods.releaseIn -= dt) <= 0) {
    goods.releaseIn = -1;
    room.robot?.release({ win });
  }
  const robot = room.robot;
  goodsPaper.update(dt, {
    visible: !!robot?.carrying,
    open: goods.open && !!robot?.delivering && !!robot?.arrived,
  });
}

function hitGoodsPaper(x, y) {
  const paperMesh = goodsPaper.paper;
  if (!paperMesh || !goodsPaper.group.visible) return null;
  robotNdc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  robotRay.setFromCamera(robotNdc, camera);
  return robotRay.intersectObject(paperMesh, false)[0] ?? null;
}

addEventListener('keydown', (e) => e.key === 'Escape' && closeGoods());

// 紙が長いときのスクロール（上の棒に巻き取られ、下の続きが出てくる）。ホイール・ドラッグ・矢印キー
addEventListener(
  'wheel',
  (e) => {
    if (!goods.open) return;
    const k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? innerHeight : 1;
    if (goodsPaper.scrollBy(e.deltaY * k * goodsPxPerScreenPx())) e.preventDefault();
  },
  { passive: false },
);
addEventListener('keydown', (e) => {
  if (!goods.open) return;
  const step = { ArrowDown: 120, ArrowUp: -120, PageDown: 600, PageUp: -600, ' ': 600 }[e.key];
  if (step && goodsPaper.scrollBy(step)) e.preventDefault();
});
let goodsDrag = null;
addEventListener('pointerdown', (e) => {
  goodsDrag = goods.open && e.target.tagName === 'CANVAS' ? { y: e.clientY, k: goodsPxPerScreenPx() } : null;
});
addEventListener('pointermove', (e) => {
  if (!goodsDrag || !goods.open) return;
  goodsPaper.scrollBy(-(e.clientY - goodsDrag.y) * goodsDrag.k);
  goodsDrag.y = e.clientY;
});
addEventListener('pointerup', () => (goodsDrag = null));
addEventListener('pointercancel', () => (goodsDrag = null));

// 画面の 1 画素が、紙の組み版の何画素にあたるか（紙の位置で、上下 10cm が画面で何画素か測る）
const goodsA = new THREE.Vector3();
const goodsB = new THREE.Vector3();
function goodsPxPerScreenPx() {
  const paperMesh = goodsPaper.paper;
  if (!paperMesh) return 1;
  paperMesh.getWorldPosition(goodsA);
  goodsB.copy(goodsA).setY(goodsA.y + 0.1);
  goodsA.project(camera);
  goodsB.project(camera);
  const px = (Math.abs(goodsB.y - goodsA.y) * innerHeight) / 2;
  return px > 1 ? (goodsPaper.pagePxPerMeter * 0.1) / px : 1;
}

// ---------- お知らせを読む ----------
// 一覧は 1 台目のロボットのホログラム（News のパネル）。記事を押すと、2 台目のロボットが映している壁に近づき、
// その記事の本文を映してもらって読む。前の記事・News 一覧・次の記事のボタンも、本文の URL も、投影の中にあって押せる。
// 投影の外を押すと閉じる。壁の投影（最新のお知らせ）を直接押しても、その記事を読める。
// （#news-nav はキーボードと読み上げ用。見た目は投影の中のボタン）
const news = { index: -1, aspect: 0 };
const newsNav = document.getElementById('news-nav');
const newsLink = newsNav.querySelector('.news-nav-link');
const newsSr = document.getElementById('news-sr');
const NEWS_READ = {
  minAspect: 0.56, // 縦長の画面では、映す形も縦長に（幅÷高さ。これより細くはしない）
  maxAspect: 4 / 3,
  margin: 1.04,
};

// 読むときに映す形：ボタンとロゴの分を除いた、画面の空いている所の形
function newsAspect() {
  const space = innerHeight - newsTop() - newsBottom();
  return THREE.MathUtils.clamp(innerWidth / Math.max(1, space), NEWS_READ.minAspect, NEWS_READ.maxAspect);
}
function newsTop() {
  const logo = document.querySelector('.site-header .logo');
  return (logo ? logo.getBoundingClientRect().bottom : 60) + 6;
}
function newsBottom() {
  return 16;
}

function showNews(i) {
  const p = room.newsProjector;
  news.index = i;
  news.aspect = newsAspect();
  const article = NEWS_LIST[i];
  p.read(article, { aspect: news.aspect, index: i, total: NEWS_LIST.length });
  // 描いた記事の絵は、ここで GPU へ送っておく（寄っていく途中の最初のフレームで送ると、そこで止まる）
  renderer.initTexture(p.texture);
  // 前の記事＝ひとつ古い記事、次の記事＝ひとつ新しい記事（一覧は新しい順）
  newsNav.querySelector('[data-news-go="prev"]').disabled = i >= NEWS_LIST.length - 1;
  newsNav.querySelector('[data-news-go="next"]').disabled = i <= 0;
  const url = String(article.body ?? '').match(/https?:\/\/[^\s<]+/)?.[0];
  newsLink.hidden = !url;
  if (url) newsLink.href = url;
  newsSr.textContent = `${article.date ?? ''} ${article.title ?? ''} ${article.body ?? ''}`;
  history.replaceState(null, '', `#news-${i + 1}`);
}

function openNews(i) {
  const p = room.newsProjector;
  if (!p || !NEWS_LIST.length) return;
  i = THREE.MathUtils.clamp(i | 0, 0, NEWS_LIST.length - 1);
  if (holo.pending) {
    holo.pending = null;
    holo.beamTo = 0;
    room.robot?.release({ win });
  }
  if (panel.isOpen) panel.close();
  if (about.isOpen) about.close();
  dropGoods();
  newsNav.hidden = false;
  showNews(i);
  document.body.classList.add('is-news');
  zoomToObject(p.screen, { margin: NEWS_READ.margin, top: newsTop, bottom: newsBottom });
  zoomBack.hidden = true;
}

// 読むのをやめる（ズームを戻すのは zoomOut）
function endNews() {
  news.index = -1;
  newsNav.hidden = true;
  newsSr.textContent = '';
  document.body.classList.remove('is-news');
  room.newsProjector?.read(null);
  if (/^#news-\d+$/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
}

newsNav.addEventListener('click', (e) => newsGoTap(e.target.closest('[data-news-go]')?.dataset.newsGo));
// 前・次の記事は続けて送れるよう、間を短めに
const newsGoTap = act((go) => newsGo(go), 0.25);
function newsGo(go) {
  if (!go || news.index < 0) return;
  if (go === 'prev') showNews(Math.min(NEWS_LIST.length - 1, news.index + 1));
  else if (go === 'next') showNews(Math.max(0, news.index - 1));
  else if (go === 'close') zoomOut();
  else if (go === 'list') {
    zoomOut();
    requestSection('news');
  }
}

// 読んでいる記事の投影のどこを指しているか（投影の外なら null）
const newsUv = new THREE.Vector2();
function hitNewsCard(x, y) {
  const p = room.newsProjector;
  if (!p || news.index < 0) return null;
  robotNdc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  robotRay.setFromCamera(robotNdc, camera);
  const hit = robotRay.intersectObject(p.screen, false)[0];
  return hit?.uv ? newsUv.copy(hit.uv) : null;
}
// 投影の中のボタン・リンクを押す。投影の外なら閉じる
function pressNews(x, y) {
  const uv = hitNewsCard(x, y);
  if (!uv) {
    if (zoom.amount > 0.6) zoomOutTap();
    return;
  }
  const a = room.newsProjector.actionAt(uv);
  if (a?.url) openLink(a.url);
  else if (a?.go) newsGoTap(a.go);
}
addEventListener('keydown', (e) => {
  if (news.index < 0) return;
  if (e.key === 'ArrowLeft' && news.index < NEWS_LIST.length - 1) showNews(news.index + 1);
  if (e.key === 'ArrowRight' && news.index > 0) showNews(news.index - 1);
});
// 画面の形が大きく変わったら（スマホを横にしたなど）、映す形も替える
addEventListener('resize', () => {
  if (news.index >= 0 && Math.abs(newsAspect() - news.aspect) > 0.06) showNews(news.index);
});
// ホログラムの一覧で記事を押したとき
document.getElementById('panel-body').addEventListener('click', (e) => {
  const item = e.target.closest('[data-news]');
  if (item) openNewsTap(Number(item.dataset.news));
});

// 壁に映っている最新のお知らせを押したか（手前に家具などがあればそちらが先）
function hitNewsWall(x, y) {
  const p = room.newsProjector;
  if (!p?.shown || news.index >= 0 || zoom.target || panel.isOpen || goods.open || about.isOpen) return false;
  robotNdc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  robotRay.setFromCamera(robotNdc, camera);
  const hit = robotRay
    .intersectObject(room.group, true)
    .find((h) => h.object.isMesh && isShown(h.object) && (h.object === p.screen || !h.object.userData.noPick));
  return hit?.object === p.screen;
}

// ---------- ロボットを押す ----------
// クリック・タップすると、ぴょんと跳ねて首を振り、こちらを見る（studioRoom.js の poke）
const robotRay = new THREE.Raycaster();
const robotNdc = new THREE.Vector2();
let robotDown = null;
let robotPointer = null; // マウスの位置（ホバーでカーソルを変える）
let robotHovered = false;

function hitRobot(x, y) {
  if (!room.robot) return false;
  robotNdc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  robotRay.setFromCamera(robotNdc, camera);
  return robotRay.intersectObject(room.robot.object, true).some((h) => h.object.isMesh && isPickable(h.object));
}

// 夜のシールド（触れると部屋の明かりが点く・消える）と月（触れると星空を映す・消す）
function hitMoon(x, y) {
  const sky = room.planetarium;
  if (!sky?.active) return false;
  robotNdc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  robotRay.setFromCamera(robotNdc, camera);
  return robotRay.intersectObjects(sky.hitTargets, true).some((h) => isShown(h.object.parent));
}

let goodsAtDown = false; // 押し始めたときに Goods の紙が出ていたか（Goods を開いたその押し上げで閉じないように）
addEventListener('pointerdown', (e) => {
  robotDown = e.target.tagName === 'CANVAS' ? { x: e.clientX, y: e.clientY } : null;
  goodsAtDown = goods.open;
});
addEventListener('pointerup', (e) => {
  if (!robotDown) return;
  const moved = Math.hypot(e.clientX - robotDown.x, e.clientY - robotDown.y);
  robotDown = null;
  if (moved > 8) return;
  if (news.index >= 0) {
    pressNews(e.clientX, e.clientY);
    return;
  }
  if (goods.open) {
    if (!goodsAtDown) return; // 壁の GOODS を押して開いた、その押し上げ
    // 紙の中ならリンクだけ、ロボットなら跳ねる、それ以外（紙の外）を押したら閉じる
    const hit = hitGoodsPaper(e.clientX, e.clientY);
    if (hit) {
      // 写真なら大きく載せる（大きな写真なら戻す）、文字なら購入ページ
      const a = goodsPaper.actionAt(hit.uv);
      if (a?.url) openLink(a.url);
      else if (a && 'focus' in a) focusGoods(a.focus);
    } else if (hitRobot(e.clientX, e.clientY)) poke();
    else closeGoodsTap();
    return;
  }
  if (hitRobot(e.clientX, e.clientY)) poke();
  else if (hitMoon(e.clientX, e.clientY)) toggleSky();
  else if (hitNewsWall(e.clientX, e.clientY)) openNewsTap(0);
});
// 連打されても、リンクは 1 枚だけ開く・月は行ったり来たりしない（星空を映すとシャッターと光が切り替わるので、長めに待つ）
// 紙の並びを替える。描き直した紙の画像は、ここで GPU へ送っておく（移り変わる最初のフレームで止まらないように）
const focusGoods = act(async (i) => {
  if (await goodsPaper.setFocus(i)) renderer.initTexture(goodsPaper.texture);
}, 0.5);
const openLink = act((url) => window.open(url, '_blank', 'noopener'), 1);
const closeGoodsTap = act(() => closeGoods());
const openNewsTap = act((i) => openNews(i));
// シールドは点けたり消したりしやすく短めに（月は toggle の中で、星の切り替えが落ち着くまで受け付けない）
const toggleSky = act(() => room.planetarium.toggle(), 0.6);
// ロボットを押したときは跳ねるだけなので、ほかの操作は止めない（跳ね直しだけ少し間を空ける）
let pokedAt = 0;
function poke() {
  const now = performance.now();
  if (now - pokedAt < 350) return;
  pokedAt = now;
  room.robot.poke();
}
addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') robotPointer = { x: e.clientX, y: e.clientY, dirty: true };
});

function updateRobotHover() {
  if (!robotPointer?.dirty) return;
  robotPointer.dirty = false;
  let newsAction = null;
  if (news.index >= 0) {
    const uv = hitNewsCard(robotPointer.x, robotPointer.y);
    newsAction = uv ? room.newsProjector.actionAt(uv) : null;
    room.newsProjector.hover(newsAction?.go);
  }
  const over = news.index >= 0
    ? !!newsAction
    : goods.open
    ? !!goodsPaper.actionAt(hitGoodsPaper(robotPointer.x, robotPointer.y)?.uv)
    : !panel.isOpen &&
      (hitRobot(robotPointer.x, robotPointer.y) || hitMoon(robotPointer.x, robotPointer.y) || hitNewsWall(robotPointer.x, robotPointer.y));
  if (over === robotHovered) return;
  robotHovered = over;
  document.body.style.cursor = over ? 'pointer' : '';
}

// ---------- メンバー ----------
// 楽器に触れると、カメラが楽器の前の床のチップへ寄り、チップの真上にそのメンバーの紹介をホログラムで映す。
// 名前は立体の光の文字（memberHolo.js）、ほかは名前の下の表示板（memberCard.js）。
// 表示板は楽器に少しかぶり、左右の奥に楽器が見える。表示板の外を押すか、戻る・Esc で閉じる
//   layout（m、チップからの高さ・幅）: width 表示板の幅、top 表示板の上端、bottom 表示板が伸びてよい下端、name 名前の中心、
//   view 寄ったときに映す範囲（w 幅、top 床からの高さ）、lean 画面の中心をチップから楽器の側へ寄せる割合（楽器が表示板の横に見える）
const MEMBER = {
  openAt: 0.75, // ズームがここまで進んだら映し始める
  front: 0.15, // 窓（画面）をチップのどれだけ手前に置くか
  backButton: 96, // 下で空けておく画素（戻るボタンの分）
  wide: { width: 1.1, top: 0.92, bottom: 0.06, name: 1.07, view: { w: 1.5, top: 1.2 }, lean: 0.5 },
  tall: { width: 1.06, top: 1.6, bottom: 0.5, name: 1.81, view: { w: 1.14, top: 1.96 }, lean: 0 },
};
const member = { key: null, beam: 0, beamTo: 0 };
const memberCard = createMemberCard({ onClose: () => zoomOutTap() });
const memberHolo = createMemberHolo(scene);
// 開いた瞬間に重くならないよう、写真を先に読んでおく。名前のシェーダーは起動が落ち着いてから（onSettled）
setTimeout(() => {
  for (const info of MEMBERS) {
    const url = memberImageUrl(info);
    if (!url) continue;
    const img = new Image();
    img.src = url;
    img.decode?.().catch(() => {});
  }
}, 1500);
const chipPos = new THREE.Vector3();
const memberAt = new THREE.Vector3();
const memberP = new THREE.Vector3();
const layoutCam = new THREE.PerspectiveCamera(50, 1, view.near, view.far);
const layoutEye = new THREE.Vector3();
let memberYaw = 0;

function memberFor(key) {
  return MEMBERS.find((m) => m.instrument === key && m.name) ?? null;
}
const memberLayout = () => (innerWidth / innerHeight < 1 ? MEMBER.tall : MEMBER.wide);

// チップの真上のホログラムが、戻るボタンの上の空きに来る窓。横は楽器の側へ少し寄せ、楽器が表示板の横に見えるようにする
function memberWindow(chipObj, instrument) {
  const L = memberLayout();
  const chip = chipObj.getWorldPosition(chipPos);
  const aspect = innerWidth / innerHeight;
  const usable = Math.max(0.4, (innerHeight - MEMBER.backButton) / innerHeight);
  const low = -0.06; // チップの下に少し床を見せる
  const halfH = Math.max((L.view.top - low) / 2 / usable, L.view.w / 2 / aspect);
  const b = (MEMBER.backButton * 2 * halfH) / innerHeight;
  const lean = THREE.MathUtils.clamp((instrument.x - chip.x) * L.lean, -0.6, 0.6);
  // turn（studioRoom.js のチップの設定）：楽器が横を向いているとき、目をその正面の側へ回り込ませる
  const eyeX = (chipObj.userData.turn ?? 0) * Math.min(1, halfH * aspect);
  return { cx: chip.x + lean, cy: (L.view.top + low) / 2 - b / 2, cz: chip.z + MEMBER.front, halfW: halfH * aspect, halfH, eyeX };
}

async function openMember(key) {
  const m = room.members?.get(key);
  const info = memberFor(key);
  const chip = m?.chip();
  if (!chip || !info) return;
  // 名前の立体の文字のシェーダーを用意し終えてから寄り始める（ふだんは起動の後に済んでいるので待たない）
  await warmUp('member', memberHolo.group);
  // ほかに開いているもの・呼んでいるものはやめる
  if (holo.pending) {
    holo.pending = null;
    holo.beamTo = 0;
    room.robot?.release({ win });
  }
  if (panel.isOpen) panel.close();
  if (about.isOpen) about.close();
  dropGoods();
  if (news.index >= 0) endNews();
  member.key = key;
  member.beamTo = 0;
  memberHolo.set(info);
  // 縦横が変わったら（スマホを回したら）置き方の変わったチップへ寄り直す
  zoomToObject(m.shown(), { window: () => memberWindow(m.chip(), m.shown().userData.instrumentAt) });
  zoomBack.hidden = false;
}

function closeMember() {
  member.key = null;
  member.beamTo = 0;
  memberCard.close();
}

// 表示板：チップの真上の、部屋の中の板の四隅を画面に写す
function cardRect(c, L, cam) {
  const tl = toScreen(memberP.set(c.x - L.width / 2, L.top, c.z), cam);
  const br = toScreen(memberP.set(c.x + L.width / 2, L.bottom, c.z), cam);
  const width = Math.min(br.x - tl.x, innerWidth - 24);
  const left = Math.min(Math.max((tl.x + br.x) / 2 - width / 2, 12), innerWidth - 12 - width);
  return { left, top: tl.y, width, maxHeight: Math.max(120, br.y - tl.y) };
}

// 部屋の中の点を画面の画素へ
function toScreen(v, cam = camera) {
  v.project(cam);
  return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight, front: v.z < 1 };
}

function updateMember(dt, t) {
  if (member.key && !memberCard.isOpen && zoom.amount >= MEMBER.openAt) {
    memberCard.open(memberHtml(memberFor(member.key)));
    member.beamTo = 1;
  }
  // 着く少し前から、チップの出口だけ光らせる
  if (member.key && !memberCard.isOpen && zoom.amount > 0.4) member.beamTo = 0.5;
  member.beam += (member.beamTo - member.beam) * (1 - Math.exp(-7 * dt));
  if (member.beam < 0.002) member.beam = 0;
  const flicker = 0.88 + 0.08 * Math.sin(t * 23) * Math.sin(t * 7.3) + 0.04 * Math.sin(t * 61);
  let lit = null;
  for (const [key, m] of room.members ?? []) {
    const chip = m.chip();
    const on = key === member.key || (!member.key && key === member.last);
    chip?.userData.setGlow(on ? member.beam * flicker : 0);
    if (on && chip && member.beam > 0) lit = chip;
  }
  if (member.key) member.last = member.key;

  let at = null;
  if (lit) {
    const L = memberLayout();
    const c = lit.getWorldPosition(chipPos);
    // 名前の立体の文字（表示板が映ってから浮かび上がる）
    const nameA = memberCard.isOpen || !member.key ? Math.max(0, (member.beam - 0.5) * 2) : 0;
    // 名前はちらつかせない（濃さが変わると揺れて見える）。映りの乱れは memberHolo の中で、たまにだけ
    // 寄り終えたときの見え方（見回しなし）。表示板の中身はこの大きさで 1 度だけ組み、寄る途中や見回しで変わる分は拡大縮小だけで合わせる
    // （毎フレーム幅を変えると、そのたびに文章の折り返しを組み直して重い）
    let layout = null;
    const fw = member.key && zoom.focusWin;
    if (fw) {
      layoutEye.set(fw.cx + (fw.eyeX ?? 0), fw.cy, fw.cz + Math.max(fw.halfW, fw.halfH) * view.distanceFactor);
      updateWindowCamera(layoutCam, layoutEye, fw);
      layout = cardRect(c, L, layoutCam);
      // 目を回り込ませたとき（eyeX）は、名前もその目の方へ向ける（向きは開いている間ずっと同じ）
      memberYaw = fw.eyeX ? Math.atan2(layoutEye.x - c.x, layoutEye.z - c.z) : 0;
    }
    memberHolo.update(memberAt.set(c.x, L.name, c.z), nameA, t, memberYaw);
    memberCard.place(cardRect(c, L, camera), layout);
    const e = toScreen(lit.userData.emitter.getWorldPosition(memberP));
    if (e.front) at = e;
  } else {
    memberHolo.update(null, 0, t);
  }
  memberCard.draw(at, member.beam * flicker);
}

// ---------- ホログラム ----------
// メニューを押すと、ロボットが今いる所から画面の中央上まで飛んできて、
// 顔の下の投影口から光を当て、選んだページを半透明の青いパネル（ホログラム）として映す
const HOLO = {
  at: { sx: 0, sy: 0.7 }, // ロボットが止まる画面上の位置（窓の左右・上下の割合 -1〜1）。パネルの上端は style.css の --holo-top
  openDelay: 0.35, // 着いてから投影口を光らせ、パネルを映し始めるまで（秒）
  timeout: 6, // 飛んでくるのが遅いときは、これを過ぎたら先に映す
};
const holo = { pending: null, wait: 0, openIn: -1, beam: 0, beamTo: 0 };
const beamCanvas = document.getElementById('holo-beam');
const beamCtx = beamCanvas.getContext('2d');
const panelEl = document.getElementById('panel');
const emitterPos = new THREE.Vector3();

function requestSection(id) {
  if (!SECTIONS[id]) return;
  if (id === 'goods') {
    if (goods.open) return;
    if (holo.pending) {
      holo.pending = null;
      holo.beamTo = 0;
    }
    if (panel.isOpen) panel.close();
    if (about.isOpen) about.close();
    return openGoods();
  }
  dropGoods();
  if (id === 'about') {
    // ロボットを呼んでいる途中・ほかのページを映している途中なら、やめてから開く
    if (holo.pending) {
      holo.pending = null;
      holo.beamTo = 0;
      room.robot?.release({ win });
    }
    if (panel.isOpen) panel.close();
    return about.open();
  }
  if (about.isOpen) about.close();
  if (!room.robot || panel.isOpen) return panel.open(id);
  zoomOut();
  hotspots.setEnabled(false);
  holo.pending = id;
  holo.wait = 0;
  holo.openIn = -1;
  room.robot.summon(HOLO.at.sx, HOLO.at.sy);
}

// 飛んでくる途中で Esc を押したら取りやめる
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !holo.pending) return;
  holo.pending = null;
  holo.beamTo = 0;
  room.robot?.release({ win });
  if (!zoom.target) hotspots.setEnabled(true);
});

function updateHologram(dt, t) {
  if (holo.pending) {
    holo.wait += dt;
    if (holo.openIn < 0 && (room.robot.arrived || holo.wait > HOLO.timeout)) {
      holo.openIn = HOLO.openDelay;
      holo.beamTo = 0.6; // まず投影口だけ光らせる
    }
    if (holo.openIn >= 0 && (holo.openIn -= dt) <= 0) {
      const id = holo.pending;
      holo.pending = null;
      panel.open(id);
    }
  }
  holo.beam += (holo.beamTo - holo.beam) * (1 - Math.exp(-7 * dt));
  if (holo.beam < 0.002) holo.beam = 0;
  // 投影の光のちらつき
  const flicker = 0.88 + 0.08 * Math.sin(t * 23) * Math.sin(t * 7.3) + 0.04 * Math.sin(t * 61);
  room.robot?.setBeam(holo.beam, flicker);
  drawBeam(flicker);
}

// 投影口からパネルの上辺へ広がる光。3D の上に重ねた 2D の canvas に描く
// 光を出していない間は、画面いっぱいの canvas を毎フレーム消し直さない（beamDrawn：何か描いてあるか）
let beamDrawn = false;
function drawBeam(flicker) {
  const w = innerWidth;
  const h = innerHeight;
  const dpr = 1; // ぼんやりした光なので等倍で十分
  if (beamCanvas.width !== Math.round(w * dpr) || beamCanvas.height !== Math.round(h * dpr)) {
    beamCanvas.width = Math.round(w * dpr);
    beamCanvas.height = Math.round(h * dpr);
    beamDrawn = false;
  }
  const off = !room.robot || holo.beam === 0 || panelEl.hidden;
  if (off && !beamDrawn) return;
  beamCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  beamCtx.clearRect(0, 0, w, h);
  beamDrawn = false;
  if (off) return;

  const p = room.robot.emitter.getWorldPosition(emitterPos).project(camera);
  if (p.z > 1) return;
  const ex = ((p.x + 1) / 2) * w;
  const ey = ((1 - p.y) / 2) * h;
  const r = panelEl.getBoundingClientRect();
  if (r.top <= ey) return;
  const a = holo.beam * flicker;
  beamDrawn = true;

  beamCtx.globalCompositeOperation = 'lighter';
  const fill = beamCtx.createLinearGradient(0, ey, 0, r.top);
  fill.addColorStop(0, `rgba(160, 210, 255, ${0.5 * a})`);
  fill.addColorStop(0.35, `rgba(70, 150, 255, ${0.22 * a})`);
  fill.addColorStop(1, `rgba(30, 80, 220, ${0.1 * a})`);
  beamCtx.fillStyle = fill;
  beamCtx.beginPath();
  beamCtx.moveTo(ex - 3, ey);
  beamCtx.lineTo(r.left, r.top);
  beamCtx.lineTo(r.right, r.top);
  beamCtx.lineTo(ex + 3, ey);
  beamCtx.closePath();
  beamCtx.fill();

  // 光の縁
  beamCtx.strokeStyle = `rgba(130, 195, 255, ${0.4 * a})`;
  beamCtx.lineWidth = 1;
  beamCtx.beginPath();
  beamCtx.moveTo(ex, ey);
  beamCtx.lineTo(r.left, r.top);
  beamCtx.moveTo(ex, ey);
  beamCtx.lineTo(r.right, r.top);
  beamCtx.stroke();

  // 投影口のにじみ
  const glow = beamCtx.createRadialGradient(ex, ey, 0, ex, ey, 22);
  glow.addColorStop(0, `rgba(220, 240, 255, ${0.9 * a})`);
  glow.addColorStop(0.4, `rgba(80, 160, 255, ${0.35 * a})`);
  glow.addColorStop(1, 'rgba(30, 80, 220, 0)');
  beamCtx.fillStyle = glow;
  beamCtx.fillRect(ex - 22, ey - 22, 44, 44);
  beamCtx.globalCompositeOperation = 'source-over';
}

// 起動が落ち着いたら、あとで初めて見せる物を 1 つずつ間を空けて用意しておく（押したときに待たせない・止めない）
async function warmAfterSettle() {
  const pause = (s) => new Promise((r) => setTimeout(r, s * 1000));
  await warmUp('member', memberHolo.group);
  await pause(1);
  await drawGoods();
  await pause(0.5);
  await warmUp('goods', goodsPaper.group);
  await pause(1);
  await about.prepare();
}

// ---------- ループ ----------

// ?perf を付けると、1 フレームの描画の量を window.__perf に数える（重さを測るとき用）
const perf = new URLSearchParams(location.search).has('perf') ? { frames: 0, calls: 0, triangles: 0, ms: 0 } : null;
if (perf) {
  renderer.info.autoReset = false;
  window.__perf = perf;
  Object.defineProperty(perf, 'three', { value: { THREE, scene, renderer, camera } });
  // 画面の切り替えを外から呼んで、止まる長さを測る（?perf を付けたときだけ。ブラウザの開発ツールなどから呼ぶ）
  Object.defineProperty(perf, 'act', {
    value: {
      section: (id) => requestSection(id),
      member: (key) => openMember(key),
      members: () => [...(room.members?.keys() ?? [])],
      news: (i) => openNews(i),
      back: () => zoomOut(),
      closeAll: () => (panel.close(), about.close(), closeGoods(), zoomOut()),
      zoom: (id) => zoomTo(id),
      focusIds: () => [...(room.focus?.keys() ?? [])],
      sky: () => room.planetarium?.toggle(),
      poke: () => room.robot?.poke(),
      goodsFocus: (i) => focusGoods(i),
    },
  });
}

// GPU が追いつかない端末でだけ、描く解像度を下げる（adaptiveResolution.js）
// ?res=1 のように付けると解像度を固定する（重さを測るとき用）
const fixedRes = Number(new URLSearchParams(location.search).get('res'));
if (fixedRes) renderer.setPixelRatio(fixedRes);
const resolution = fixedRes
  ? { ratio: fixedRes, frame() {} }
  : createAdaptiveResolution(renderer, { max: maxPixelRatio, min: minPixelRatio });

// 日差しの影は、影を落とす物が動いたときだけ描き直す（shadowCache.js）
const shadowCache = createShadowCache(renderer, scene);
const lightsToPrepare = ['room', 'sky'];
let roomLightsSeen = false;
let roomLightsRecapture = 0;
let settled = false;
let settledFor = 0;
// 光を切り替えたら、すぐ影を描き直す（影を描くシェーダーも光の数で変わる。裏の組み立てが終わった今なら、すぐ組み立てられる）
lightGate.onSwitch = () => shadowCache.invalidate();

const clock = new THREE.Clock();
renderer.setAnimationLoop((now) => {
  resolution.frame(now);
  const start = perf && performance.now();
  if (perf) renderer.info.reset();
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;

  const k = updateZoom(dt);
  const w = shownWin;
  // ズーム中は見回しを控えめにする
  const look = motion * (1 - 0.6 * k);
  eyeTarget.set(
    w.cx + (w.eyeX ?? 0) + input.x * w.halfW * view.offsetX * look,
    w.cy + input.y * w.halfH * view.offsetY * look,
    w.cz + Math.max(w.halfW, w.halfH) * view.distanceFactor,
  );
  // ズームの移動中は目を窓にぴったり付ける（遅れると窓の裏側に回り込む）
  if (zoom.amount > 0 && zoom.amount < 1) eye.copy(eyeTarget);
  else eye.lerp(eyeTarget, 1 - Math.exp(-view.damping * dt));
  updateWindowCamera(camera, eye, w);

  updateShutter(dt);
  envMixer.update(dt);
  // ロボットはズーム前の窓を基準に動かす（ズームで通り道が変わらないように）
  robotEye.set(win.cx, win.cy, win.cz + eyeDistance);
  room.update(t, { eye: robotEye, win, liveEye: eye });
  // 星を映している間は、シャッターを閉めて部屋を暗くする（蛍光灯とメニューを照らす光は点けたまま）
  updatePlanetariumShutter();
  const dim = room.planetarium?.dim ?? 0;
  weather?.setDim(dim);
  scene.environmentIntensity = envBase * shutterOpen * (1 - dim);
  weather?.update(dt, t);
  hotspots.update(dt);
  updateRobotHover();
  updateHologram(dt, t);
  updateGoods(dt);
  updateMember(dt, t);
  // ほかのメニューを開いている（呼んでいる・ズームしている）間は、お知らせのロボットを画面の外へはけさせる
  // （お知らせを読んでいる間は、newsProjector.read で映し続ける）
  room.newsProjector?.setAway(panel.isOpen || !!holo.pending || !!zoom.target || about.isOpen || goods.open);
  // 起動が落ち着いたら（シャッターが開き切って少ししたら）、あとで使うシェーダーを裏で用意する。
  // 裏で組み立てている間に、ほかのシェーダー（シャッターが動く間の影など）をその場で組み立てると、裏の分が全部終わるまで待たされて画面が止まるので、
  // 動きの多い起動の間は始めない
  if (!settled && shutterProgress === shutterTarget && t > 4) {
    settledFor += dt;
    if (settledFor > 2) {
      settled = true;
      warmAfterSettle();
    }
  }
  // 夜なら、プラネタリウムの光を点けた形のシェーダーを用意しておく（月を押したときに止まらないように）
  // 部屋の明かり（シールドで点ける）と星の光の両方。1 つずつ順に（裏の組み立てを重ねない）
  if (settled && room.planetarium?.night && lightsToPrepare.length && lightGate.prepare(lightsToPrepare[0])) {
    lightsToPrepare.shift();
  }
  lightGate.update(dt);
  // 部屋の明かり（シールド）を点けた・消したら、明滅が落ち着いてから周囲を撮り直す
  // （金属のプラグや床の映り込みに、オレンジの明かりが映る・消える）
  const lightsOn = !!room.planetarium?.lightsOn;
  if (lightsOn !== roomLightsSeen) {
    roomLightsSeen = lightsOn;
    roomLightsRecapture = lightsOn ? 1.0 : 0.4;
  }
  if (roomLightsRecapture > 0 && (roomLightsRecapture -= dt) <= 0) captureEnvironmentSpread();
  stepEnvironmentCapture();
  shadowCache.update();
  if (perf && renderer.shadowMap.needsUpdate) perf.shadowUpdates = (perf.shadowUpdates ?? 0) + 1;
  renderer.render(scene, camera);
  if (perf) {
    if (!perf.frames) performance.mark('q:frame');
    perf.frames++;
    perf.ratio = resolution.ratio;
    perf.calls += renderer.info.render.calls;
    perf.triangles += renderer.info.render.triangles;
    perf.ms += performance.now() - start;
  }
});

// ---------- 起動完了 ----------

// 拡大されたままになったら、元の大きさに戻す。ページ全体が拡大できない作り（touch-action: none）なので、
// 一度拡大されると指では戻せない。表示の設定を一瞬「最大 1 倍」にすると、iPhone でも等倍に戻る
const viewportMeta = document.querySelector('meta[name="viewport"]');
let unzoomTimer = 0;
function unzoom() {
  const vv = window.visualViewport;
  if (!vv || !viewportMeta || vv.scale <= 1.01) return;
  const base = viewportMeta.content.replace(/,\s*maximum-scale=[\d.]+/, '');
  viewportMeta.content = `${base}, maximum-scale=1`;
  setTimeout(() => (viewportMeta.content = base), 300);
}
window.visualViewport?.addEventListener('resize', () => {
  clearTimeout(unzoomTimer);
  unzoomTimer = setTimeout(unzoom, 250);
});

const boot = document.getElementById('boot');
// ?loading のように付けると、読み込みが終わってもローディング画面を消さない（見た目の確認用。
// ロゴの外をクリックするとロゴの点灯をやり直す。ロゴに触れるとグリッチ）
if (new URLSearchParams(location.search).has('loading')) {
  const logo = boot.querySelector('.boot-logo');
  boot.addEventListener('click', (e) => {
    if (e.target.closest('.boot-logo-wrap')) return;
    logo.style.animation = 'none';
    void logo.offsetWidth;
    logo.style.animation = '';
  });
} else {
  requestAnimationFrame(() => {
    unzoom();
    boot.classList.add('is-done');
    boot.addEventListener('transitionend', () => boot.remove(), { once: true });
  });
}
// 真っ暗な部屋を少し見せてから、シャッターを上げる。
// ?shutter=0.4 のように開き具合を固定することもできる（見た目の確認用）
// ?stars のように付けると、夜の月が下りたら星空を映す（見た目の確認用）
if (new URLSearchParams(location.search).has('stars')) {
  const wait = setInterval(() => {
    room.planetarium?.skipToMoon();
    if (!room.planetarium?.active) return;
    room.planetarium.toggle(true);
    clearInterval(wait);
  }, 300);
}
// ?lights のように付けると、夜のシールドが垂れたら部屋の明かりを点ける（見た目の確認用）
if (new URLSearchParams(location.search).has('lights')) {
  const wait = setInterval(() => {
    if (!room.planetarium?.active) return;
    room.planetarium.toggle(true);
    clearInterval(wait);
  }, 300);
}
const fixedShutter = new URLSearchParams(location.search).get('shutter');
if (room.shutter && fixedShutter !== null) {
  shutterProgress = shutterTarget = THREE.MathUtils.clamp(Number(fixedShutter) || 0, 0, 1);
  setShutter(shutterProgress, false);
} else if (room.shutter) {
  setTimeout(() => (shutterTarget = 1), CONFIG.shutterDelayMs);
}

// ?member=gretsch のように付けると、読み込み後にその楽器のメンバー紹介を開く（見た目の確認用）
const fixedMember = new URLSearchParams(location.search).get('member');
if (fixedMember) {
  const wait = setInterval(() => {
    if (!room.members?.get(fixedMember)) return;
    clearInterval(wait);
    openMember(fixedMember);
  }, 300);
}

const initial = location.hash.slice(1);
if (SECTIONS[initial]) requestSection(initial);
else if (/^news-\d+$/.test(initial)) openNews(Number(initial.slice(5)) - 1);
