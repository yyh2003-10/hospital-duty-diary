import json, struct
from pathlib import Path
p=Path('public/models/hospital/NurseWhiteTunic.glb')
b=p.read_bytes()
o=12
j=None
while o < len(b):
  n, typ=struct.unpack_from('<II', b, o); o+=8
  chunk=b[o:o+n]; o+=n
  if typ==0x4E4F534A: j=json.loads(chunk.decode('utf-8'))
print('asset:', j.get('asset'))
print('materials:')
for i,m in enumerate(j.get('materials',[])): print(i, m.get('name'), m.get('pbrMetallicRoughness',{}).get('baseColorFactor'), m.get('extensions',{}))
print('meshes:')
for i,m in enumerate(j.get('meshes',[])):
  print(i,m.get('name'), [(p.get('material'),p.get('attributes',{}).keys()) for p in m.get('primitives',[])])
print('nodes:')
for i,n in enumerate(j.get('nodes',[])): print(i,n.get('name'), 'mesh',n.get('mesh'), 'skin',n.get('skin'), 'parent?' ,'children', n.get('children'), 't',n.get('translation'), 's',n.get('scale'))
print('animations:', [a.get('name') for a in j.get('animations',[])])
