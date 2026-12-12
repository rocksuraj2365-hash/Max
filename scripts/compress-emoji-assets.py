#!/usr/bin/env python3
"""Keep the bundled emoji assets inside Discord's upload budget.

Discord rejects an emoji over 256 KB, and a GIF close to that limit breaks the moment a
frame is added. The project budget is **150 KB per asset** so there is headroom.

Usage:
    python3 scripts/compress-emoji-assets.py          # report + rewrite oversized assets
    python3 scripts/compress-emoji-assets.py --check  # exit 1 when something is over budget

Needs Pillow (already present on the dev box): `pip install pillow`.
"""
import base64
import io
import os
import sys

BUDGET = 150 * 1024
ASSETS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'assets', 'emojis')


def load(path):
    return base64.b64decode(open(path, 'rb').read())


def save(path, raw):
    open(path, 'wb').write(base64.b64encode(raw))


def shrink(raw):
    """Drop duplicate frames, then halve the frame count until the file fits."""
    from PIL import Image

    image = Image.open(io.BytesIO(raw))
    if image.format != 'GIF' or not getattr(image, 'n_frames', 1) > 1:
        return raw
    frames = []
    for index in range(image.n_frames):
        image.seek(index)
        frames.append(image.convert('RGBA').convert('P', palette=Image.ADAPTIVE, colors=128))
    for step in (1, 2, 3, 4):
        out = io.BytesIO()
        kept = frames[::step]
        kept[0].save(out, format='GIF', save_all=True, append_images=kept[1:], loop=0,
                     duration=image.info.get('duration', 60), optimize=True, disposal=2)
        candidate = out.getvalue()
        if len(candidate) <= BUDGET:
            return candidate
    return candidate


def main():
    check_only = '--check' in sys.argv
    worst = 0
    failures = []
    for name in sorted(os.listdir(ASSETS)):
        if not name.endswith('.b64'):
            continue
        path = os.path.join(ASSETS, name)
        raw = load(path)
        size = len(raw)
        worst = max(worst, size)
        if size <= BUDGET:
            print(f'  ok    {size // 1024:>4} KB  {name}')
            continue
        if check_only:
            failures.append((name, size))
            print(f'  OVER  {size // 1024:>4} KB  {name}')
            continue
        new = shrink(raw)
        if len(new) > BUDGET:
            failures.append((name, len(new)))
            print(f'  OVER  {len(new) // 1024:>4} KB  {name} (cannot shrink further)')
            continue
        save(path, new)
        print(f'  fixed {size // 1024:>4} -> {len(new) // 1024:>3} KB  {name}')
    print(f'\nbudget {BUDGET // 1024} KB · largest asset {worst // 1024} KB')
    if failures:
        print('over budget:', ', '.join(name for name, _ in failures))
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
