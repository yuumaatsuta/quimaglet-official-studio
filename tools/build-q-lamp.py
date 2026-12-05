# 棚に置く quimaglet の立体ロゴ（q）のランプのモデルを作る（Blender で動かす）。
#
#   blender -b <キーホルダー版の blend> --python tools/build-q-lamp.py -- public/models/q-lamp.glb
#
# 元：D:/Cursor/quimaglet goods 3dprint/quimaglet logo/3dprint_keychain/_scripts/quimaglet_keychain.blend（リポジトリの外。mm 単位、z が上）
#   body：ギザギザの部屋と表の丸い口を切り抜いた本体 / drop：離れたしずく / bridge：しずくをつなぐ首
#   chamber：中のギザギザの部屋の形（光の中心を出すのに使う）
# 本体・しずく・首を 1 つにまとめ、三角形を減らし、底の中心を原点・高さ 1 にして Draco で書き出す。
# ランプの光の中心（部屋の中心）と大きさは、書き出した座標（three の y が上）で表示する。サイト側の値はこれに合わせる
import bpy, sys
from mathutils import Vector

dst = sys.argv[sys.argv.index('--') + 1]
TARGET_TRIS = 24000

objs = bpy.data.objects
chamber = objs['chamber']
cw = [chamber.matrix_world @ Vector(c) for c in chamber.bound_box]
cmin = Vector((min(v.x for v in cw), min(v.y for v in cw), min(v.z for v in cw)))
cmax = Vector((max(v.x for v in cw), max(v.y for v in cw), max(v.z for v in cw)))

keep = [objs[n] for n in ('body', 'drop', 'bridge')]
for o in list(objs):
    if o not in keep:
        objs.remove(o, do_unlink=True)
bpy.ops.object.select_all(action='DESELECT')
for o in keep:
    o.select_set(True)
bpy.context.view_layer.objects.active = keep[0]
bpy.ops.object.join()
q = keep[0]
q.name = 'q'
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

m = q.modifiers.new('decimate', 'DECIMATE')
m.ratio = min(1, TARGET_TRIS / sum(len(p.vertices) - 2 for p in q.data.polygons))
m.use_collapse_triangulate = True
bpy.ops.object.modifier_apply(modifier='decimate')

# 底の中心を原点に、高さ 1 に
vs = [v.co for v in q.data.vertices]
lo = Vector((min(v.x for v in vs), min(v.y for v in vs), min(v.z for v in vs)))
hi = Vector((max(v.x for v in vs), max(v.y for v in vs), max(v.z for v in vs)))
origin = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
s = 1 / (hi.z - lo.z)
for v in q.data.vertices:
    v.co = (v.co - origin) * s
for p in q.data.polygons:
    p.use_smooth = True
q.data.update()

mat = bpy.data.materials.new('q')
q.data.materials.clear()
q.data.materials.append(mat)

c = ((cmin + cmax) / 2 - origin) * s
half = (cmax - cmin) * s / 2
size = (hi - lo) * s
# Blender (x, y, z) → three (x, z, -y)
print(f"[q-lamp] tris={len(q.data.polygons)}")
print(f"[q-lamp] size three=({size.x:.4f}, {size.z:.4f}, {size.y:.4f})")
print(f"[q-lamp] chamber center three=({c.x:.4f}, {c.z:.4f}, {-c.y:.4f}) half=({half.x:.4f}, {half.z:.4f}, {half.y:.4f})")

bpy.ops.export_scene.gltf(
    filepath=dst,
    export_format='GLB',
    use_selection=False,
    export_apply=True,
    export_normals=True,
    export_texcoords=False,
    export_materials='EXPORT',
    export_draco_mesh_compression_enable=True,
    export_draco_mesh_compression_level=10,
)
