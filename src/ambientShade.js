// 隅・奥・接地面の暗がり（環境光の遮蔽）を、材質の中で形から計算して足す。
// 部屋の光（窓の面光源・半球光・環境マップ）は影を落とさないので、そのままだと
// 壁と床の角や大きな物の周りまで同じ明るさになり、物が浮いて見える。
// 部屋の形は決まっているので、画素の位置と面の向きから、近くの面までの距離を出して光を減らす
// （影を描く処理は増えない）。座標は部屋（ワールド）の座標

// 材質の光の計算の最後に、shade(p, n) の値（0〜1）を掛ける
function addShade(material, key, glsl, uniforms = {}) {
  material.customProgramCacheKey = () => key;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vShadePos;\nvarying vec3 vShadeNormal;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        {
          vec4 sp = vec4(transformed, 1.0);
          vec3 sn = objectNormal;
          #ifdef USE_INSTANCING
            sp = instanceMatrix * sp;
            sn = mat3(instanceMatrix) * sn;
          #endif
          vShadePos = (modelMatrix * sp).xyz;
          vShadeNormal = mat3(modelMatrix) * sn;
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vShadePos;\nvarying vec3 vShadeNormal;\n${glsl}`)
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
        {
          float sh = shade(vShadePos, normalize(vShadeNormal));
          reflectedLight.directDiffuse *= sh;
          reflectedLight.directSpecular *= sh * sh;
          reflectedLight.indirectDiffuse *= sh;
          reflectedLight.indirectSpecular *= sh * sh; // 暗がりには部屋も映らない
        }`,
      );
  };
  return material;
}

const f = (v) => v.toFixed(5);

// 部屋の躯体（コンクリートの壁・天井・床）。
//   room: { x0, x1, z0, z1, y1 }：左右の壁・奥の壁と手前・天井の高さ（床は 0）。右は窓なので数えない
//   occluders: { min, max, strength }：大きな物（ソファ・タワー）の外形。uniform（{ value: 配列 }）で渡す。
//     周りの床と壁を、物に近いほど・物の方を向いている面ほど暗くする。strength は Vector2（x: 床、y: 壁）
export function addRoomShade(material, { room: r, occluders: o }) {
  const n = o.min.value.length;
  return addShade(
    material,
    'roomShade',
    `uniform vec3 occMin[${n}];
    uniform vec3 occMax[${n}];
    uniform vec2 occStrength[${n}];
    float shade(vec3 p, vec3 n) {
      if (p.x < ${f(r.x0 - 0.01)} || p.x > ${f(r.x1 + 0.01)} || p.z < ${f(r.z0 - 0.01)} || p.z > ${f(r.z1 + 0.01)}
        || p.y < -0.01 || p.y > ${f(r.y1 + 0.01)}) return 1.0;
      // 壁と床・天井の合わさる角。自分が載っている面の向きの面は数えない
      float c = (1.0 - abs(n.x)) * exp(-(p.x - ${f(r.x0)}) / 0.5)
              + (1.0 - abs(n.z)) * exp(-(p.z - ${f(r.z0)}) / 0.5)
              + (1.0 - abs(n.y)) * exp(-p.y / 0.5)
              + (1.0 - abs(n.y)) * exp(-(${f(r.y1)} - p.y) / 0.5);
      float s = 1.0 / (1.0 + 0.9 * c);
      // 大きな物の周り。物のいちばん近い点までの距離で、背の高い物ほど遠くまで暗くする
      for (int i = 0; i < ${n}; i++) {
        float k = n.y > 0.5 ? occStrength[i].x : occStrength[i].y;
        if (k <= 0.0) continue;
        vec3 v = clamp(p, occMin[i], occMax[i]) - p;
        float d = length(v);
        if (d < 0.004) continue; // 物の真下・物の中
        float facing = clamp(dot(n, v / d) * 0.5 + 0.5, 0.0, 1.0);
        float reach = 0.12 + 0.3 * min(occMax[i].y - occMin[i].y, 2.0);
        s *= 1.0 - k * facing * exp(-d / reach);
      }
      return s;
    }`,
    { occMin: o.min, occMax: o.max, occStrength: o.strength },
  );
}
