"""Keep only some animations in a .glb, and only the buffer data that is still used.

Usage: python tools/prune-glb.py in.glb out.glb Idle Walk Run Death
Animation names match on their last part ("CharacterArmature|Run" keeps for "Run").
"""
import json
import struct
import sys

src, dst, *keep = sys.argv[1:]
b = open(src, 'rb').read()
assert b[:4] == b'glTF'
jl = struct.unpack('<I', b[12:16])[0]
j = json.loads(b[20:20 + jl])
bin_start = 20 + jl + 8
binary = b[bin_start:]

j['animations'] = [a for a in j.get('animations', []) if a.get('name', '').split('|')[-1] in keep]

# accessors still referenced
used = set()


def acc(i):
    if i is not None:
        used.add(i)


for m in j.get('meshes', []):
    for p in m['primitives']:
        for v in p['attributes'].values():
            acc(v)
        acc(p.get('indices'))
        for t in p.get('targets', []):
            for v in t.values():
                acc(v)
for s in j.get('skins', []):
    acc(s.get('inverseBindMatrices'))
for a in j['animations']:
    for smp in a['samplers']:
        acc(smp['input'])
        acc(smp['output'])

acc_order = sorted(used)
acc_map = {old: new for new, old in enumerate(acc_order)}
views_used = sorted({j['accessors'][i]['bufferView'] for i in acc_order if 'bufferView' in j['accessors'][i]}
                    | {img['bufferView'] for img in j.get('images', []) if 'bufferView' in img})
view_map = {old: new for new, old in enumerate(views_used)}

out = bytearray()
views = []
for old in views_used:
    v = j['bufferViews'][old]
    while len(out) % 4:
        out.append(0)
    off = v.get('byteOffset', 0)
    data = binary[off:off + v['byteLength']]
    nv = dict(v)
    nv['byteOffset'] = len(out)
    out += data
    views.append(nv)
while len(out) % 4:
    out.append(0)

accessors = []
for old in acc_order:
    a = dict(j['accessors'][old])
    if 'bufferView' in a:
        a['bufferView'] = view_map[a['bufferView']]
    accessors.append(a)
j['accessors'] = accessors
j['bufferViews'] = views
j['buffers'] = [{'byteLength': len(out)}]
for img in j.get('images', []):
    if 'bufferView' in img:
        img['bufferView'] = view_map[img['bufferView']]


def remap(i):
    return acc_map[i] if i is not None else None


for m in j.get('meshes', []):
    for p in m['primitives']:
        p['attributes'] = {k: remap(v) for k, v in p['attributes'].items()}
        if 'indices' in p:
            p['indices'] = remap(p['indices'])
        if 'targets' in p:
            p['targets'] = [{k: remap(v) for k, v in t.items()} for t in p['targets']]
for s in j.get('skins', []):
    if 'inverseBindMatrices' in s:
        s['inverseBindMatrices'] = remap(s['inverseBindMatrices'])
for a in j['animations']:
    for smp in a['samplers']:
        smp['input'] = remap(smp['input'])
        smp['output'] = remap(smp['output'])

js = json.dumps(j, separators=(',', ':')).encode('utf-8')
while len(js) % 4:
    js += b' '
total = 12 + 8 + len(js) + 8 + len(out)
glb = struct.pack('<4sII', b'glTF', 2, total) + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(out), b'BIN\x00') + bytes(out)
open(dst, 'wb').write(glb)
print(dst, len(glb) // 1024, 'KB', [a['name'] for a in j['animations']])
