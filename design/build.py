# Turns design/raw into the app's images. Run from the repo root: py design/build.py
import json, os, io, struct
from PIL import Image, ImageDraw, ImageFilter
R = 'design/raw/'
os.makedirs('web/art', exist_ok=True)

def rounded(im, size, radius=0.225):
    im = im.resize((size, size), Image.LANCZOS)
    s = 4
    mask = Image.new('L', (size * s, size * s), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size * s - 1, size * s - 1), int(size * s * radius), fill=255)
    out = im.convert('RGBA'); out.putalpha(mask.resize((size, size), Image.LANCZOS))
    return out

src = Image.open(R + 'icon-1.png').convert('RGB')
# Trim the empty bottom glow a little so the bubble sits in the middle.
w, h = src.size
src = src.crop((40, 20, w - 40, h - 60)).resize((1024, 1024), Image.LANCZOS)
rounded(src, 1024).save('desktop/build/icon.png')
rounded(src, 512).save('web/icon-512.png')
rounded(src, 512).save('web/icon.png')
rounded(src, 192).save('web/icon-192.png')
src.resize((512, 512), Image.LANCZOS).save('web/icon-maskable.png')
src.resize((180, 180), Image.LANCZOS).save('web/apple-touch-icon.png')
rounded(src, 128).save('desktop/panel/icon.png')
# Windows icon: PNG entries at every size.
sizes = [16, 24, 32, 48, 64, 128, 256]
blobs = []
for n in sizes:
    b = io.BytesIO(); rounded(src, n, 0.2).save(b, 'PNG'); blobs.append(b.getvalue())
head = struct.pack('<HHH', 0, 1, len(sizes))
off = 6 + 16 * len(sizes); entries = b''
for n, blob in zip(sizes, blobs):
    entries += struct.pack('<BBBBHHII', n % 256, n % 256, 0, 0, 1, 32, len(blob), off); off += len(blob)
ico = head + entries + b''.join(blobs)
open('web/icon.ico', 'wb').write(ico); open('desktop/build/icon.ico', 'wb').write(ico)

tints = {}
for f in sorted(os.listdir(R)):
    if not f.startswith('art-'): continue
    name = f[4:-4]
    im = Image.open(R + f).convert('RGB')
    small = im.resize((64, 64)); px = [small.getpixel((x, y)) for y in range(54, 64) for x in range(64)]
    avg = tuple(sum(c[i] for c in px) // len(px) for i in range(3))
    tints[name] = '#%02x%02x%02x' % avg
    im.resize((640, 640), Image.LANCZOS).save(f'web/art/{name}.webp', 'WEBP', quality=82, method=6)
for name in ('wall-light', 'wall-dark'):
    Image.open(R + name + '.png').convert('RGB').resize((1920, 1280), Image.LANCZOS).save(f'web/art/{name}.webp', 'WEBP', quality=80, method=6)
json.dump(tints, open('web/art/tints.json', 'w'), indent=1)
print(tints)
