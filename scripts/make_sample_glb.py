"""최소 GLB 샘플 생성기 (외부 의존성 없음).

- 메시 2개: 정점색이 있는 토러스 노트 + 재질색만 있는 납작한 받침(box)
- 노드 변환(이동·회전·스케일)을 넣어 월드 변환 샘플링을 검증할 수 있게 함
사용: python3 scripts/make_sample_glb.py public/samples/sample_knot.glb
"""
import json
import math
import struct
import sys


def torus_knot(p=2, q=3, radius=1.0, tube=0.32, tubular=220, radial=20):
    def curve(u):
        cu, su = math.cos(u), math.sin(u)
        quo = q / p * u
        cs = math.cos(quo)
        return (radius * (2 + cs) * 0.5 * cu, radius * (2 + cs) * su * 0.5, radius * math.sin(quo) * 0.5)

    pos, col, idx = [], [], []
    for i in range(tubular + 1):
        u = i / tubular * p * math.pi * 2
        p1 = curve(u)
        p2 = curve(u + 0.01)
        t = [p2[k] - p1[k] for k in range(3)]
        n = [p2[k] + p1[k] for k in range(3)]
        b = [t[1] * n[2] - t[2] * n[1], t[2] * n[0] - t[0] * n[2], t[0] * n[1] - t[1] * n[0]]
        n = [b[1] * t[2] - b[2] * t[1], b[2] * t[0] - b[0] * t[2], b[0] * t[1] - b[1] * t[0]]
        bl = math.sqrt(sum(x * x for x in b)) or 1
        nl = math.sqrt(sum(x * x for x in n)) or 1
        b = [x / bl for x in b]
        n = [x / nl for x in n]
        for j in range(radial + 1):
            v = j / radial * math.pi * 2
            cx, cy = -tube * math.cos(v), tube * math.sin(v)
            pos.append([p1[k] + cx * n[k] + cy * b[k] for k in range(3)])
            h = i / tubular
            # 정점색: 남색 → 하늘색 그라데이션
            col.append([0.06 + 0.5 * h, 0.15 + 0.6 * h, 0.31 + 0.6 * h, 1.0])
    for i in range(1, tubular + 1):
        for j in range(1, radial + 1):
            a = (radial + 1) * (i - 1) + (j - 1)
            b_ = (radial + 1) * i + (j - 1)
            c = (radial + 1) * i + j
            d = (radial + 1) * (i - 1) + j
            idx += [a, b_, d, b_, c, d]
    return pos, col, idx


def box(w=2.4, h=0.12, d=1.6):
    x, y, z = w / 2, h / 2, d / 2
    faces = [
        ((x, -y, -z), (x, y, -z), (x, y, z), (x, -y, z)),
        ((-x, -y, z), (-x, y, z), (-x, y, -z), (-x, -y, -z)),
        ((-x, y, -z), (-x, y, z), (x, y, z), (x, y, -z)),
        ((-x, -y, z), (-x, -y, -z), (x, -y, -z), (x, -y, z)),
        ((-x, -y, z), (x, -y, z), (x, y, z), (-x, y, z)),
        ((x, -y, -z), (-x, -y, -z), (-x, y, -z), (x, y, -z)),
    ]
    pos, idx = [], []
    for f in faces:
        base = len(pos)
        pos += [list(v) for v in f]
        idx += [base, base + 1, base + 2, base, base + 2, base + 3]
    return pos, idx


def pad4(b, fill=b"\x00"):
    return b + fill * ((4 - len(b) % 4) % 4)


def main(out):
    kp, kc, ki = torus_knot()
    bp, bi = box()
    bin_ = b""
    views, accessors = [], []

    def add(data, fmt, count, comp, typ, target, minmax=None):
        nonlocal bin_
        off = len(bin_)
        raw = struct.pack("<" + fmt * count, *data)
        bin_ += pad4(raw)
        views.append({"buffer": 0, "byteOffset": off, "byteLength": len(raw), "target": target})
        acc = {"bufferView": len(views) - 1, "componentType": comp, "count": count // ({"VEC3": 3, "VEC4": 4, "SCALAR": 1}[typ] if False else 1), "type": typ}
        if minmax:
            acc["min"], acc["max"] = minmax
        accessors.append(acc)
        return len(accessors) - 1

    def vec_acc(rows, typ, with_minmax=False):
        flat = [c for r in rows for c in r]
        mm = None
        if with_minmax:
            mm = ([min(r[k] for r in rows) for k in range(3)], [max(r[k] for r in rows) for k in range(3)])
        i = add(flat, "f", len(flat), 5126, typ, 34962, mm)
        accessors[i]["count"] = len(rows)
        return i

    def idx_acc(ix):
        i = add(ix, "I", len(ix), 5125, "SCALAR", 34963)
        accessors[i]["count"] = len(ix)
        return i

    kpa = vec_acc(kp, "VEC3", True)
    kca = vec_acc(kc, "VEC4")
    kia = idx_acc(ki)
    bpa = vec_acc(bp, "VEC3", True)
    bia = idx_acc(bi)

    gltf = {
        "asset": {"version": "2.0", "generator": "particle-form-studio sample"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [
            {"name": "root", "children": [1, 2], "scale": [1.5, 1.5, 1.5]},
            {"name": "knot", "mesh": 0, "translation": [0, 0.35, 0], "rotation": [0.2588190, 0, 0, 0.9659258]},
            {"name": "base", "mesh": 1, "translation": [0, -0.85, 0]},
        ],
        "materials": [
            {"name": "knot_vc", "pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 1]}},
            {"name": "base_amber", "pbrMetallicRoughness": {"baseColorFactor": [0.93, 0.47, 0.16, 1]}},
        ],
        "meshes": [
            {"name": "knot", "primitives": [{"attributes": {"POSITION": kpa, "COLOR_0": kca}, "indices": kia, "material": 0}]},
            {"name": "base", "primitives": [{"attributes": {"POSITION": bpa}, "indices": bia, "material": 1}]},
        ],
        "buffers": [{"byteLength": len(bin_)}],
        "bufferViews": views,
        "accessors": accessors,
    }
    js = pad4(json.dumps(gltf, separators=(",", ":")).encode(), b" ")
    total = 12 + 8 + len(js) + 8 + len(bin_)
    with open(out, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
        f.write(struct.pack("<II", len(bin_), 0x004E4942) + bin_)
    print(out, total, "bytes", len(kp) + len(bp), "verts", (len(ki) + len(bi)) // 3, "tris")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "sample_knot.glb")
