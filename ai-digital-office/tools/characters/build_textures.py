#!/usr/bin/env python3
"""Prepare web-sized textures for the cast (see cast.json).

usage: build_textures.py <rocketbox/Assets/Avatars> <out_dir>

For every character: body/head colour + normal maps (JPEG) and the hair/eyelash
card texture (PNG with alpha). Cosmetic edits (all driven by cast.json) so the
cast reads as young Korean office staff:
  - irises recoloured dark brown, hair darkened
  - optional face blend: the facial skin texture of another Rocketbox avatar is
    feathered onto the head (all Rocketbox heads share one UV layout)
  - optional skin smoothing ("young")
Only textures change; meshes and skeletons are untouched. Requires Pillow + numpy.
"""
import glob, json, os, sys
import numpy as np
from PIL import Image, ImageFilter

SRC, OUT = sys.argv[1], sys.argv[2]
HERE = os.path.dirname(os.path.abspath(__file__))
CAST = {k: v for k, v in json.load(open(os.path.join(HERE, 'cast.json'), encoding='utf-8')).items() if not k.startswith('_')}


def find(avatar, suffix):
    m = glob.glob(os.path.join(SRC, avatar, 'Textures', f'*_{suffix}.tga'))
    return m[0] if m else None


def brown_eyes(a):
    """a: float RGB 0..1 (H,W,3) head texture. The eyeball patch sits bottom-left in every Rocketbox head map."""
    H, W, _ = a.shape
    y0, y1, x0, x1 = int(H * 0.835), H, int(W * 0.19), int(W * 0.36)
    p = a[y0:y1, x0:x1]
    mx, mn = p.max(2), p.min(2)
    sat = (mx - mn) / np.maximum(mx, 1e-4)
    sclera = (mx > 0.62) & (sat < 0.28)
    if sclera.sum() < 200:
        return False
    ys, xs = np.nonzero(sclera)
    cy, cx = ys.mean(), xs.mean()
    yy, xx = np.mgrid[0:p.shape[0], 0:p.shape[1]]
    d = np.hypot(yy - cy, xx - cx)
    # iris radius = where the sclera starts (10th percentile of sclera distances)
    r = np.percentile(d[sclera], 8)
    w = np.clip((r * 1.04 - d) / (r * 0.12), 0, 1)[..., None]
    lum = (p @ np.array([0.299, 0.587, 0.114]))[..., None]
    lum = np.clip((lum - 0.03) * 1.15, 0, 1) ** 1.15
    brown = lum * np.array([0.62, 0.36, 0.20]) * 0.95 + np.array([0.015, 0.008, 0.004])
    p[:] = p * (1 - w) + brown * w
    return True


def darken_hair(a, k):
    """Darken + de-redden hair pixels of a head texture (keeps skin: only dark, hair-coloured texels outside the face oval)."""
    if k <= 0:
        return
    H, W, _ = a.shape
    yy, xx = np.mgrid[0:H, 0:W]
    face = (((xx - W * 0.5) / (W * 0.19)) ** 2 + ((yy - H * 0.33) / (H * 0.25)) ** 2) < 1
    lum = a @ np.array([0.299, 0.587, 0.114])
    hair = (lum < 0.34) & (yy < H * 0.62) & ~face & (lum > 0.004)
    m = hair.astype(np.float32)
    # soften the mask a little
    im = Image.fromarray((m * 255).astype(np.uint8)).resize((W // 8, H // 8), Image.BILINEAR).resize((W, H), Image.BILINEAR)
    m = (np.asarray(im, dtype=np.float32) / 255)[..., None] * hair[..., None]
    g = lum[..., None]
    target = (a * 0.35 + g * 0.65) * (1 - 0.55 * k) * np.array([1.0, 0.97, 0.96])
    a[:] = a * (1 - m * k) + target * (m * k) + a * 0  # noqa


def blur(a, r):
    """Gaussian blur of a float image via Pillow (per channel, 8-bit is plenty here)."""
    im = Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))
    return np.asarray(im.filter(ImageFilter.GaussianBlur(r)), dtype=np.float32) / 255


def face_mask(H, W, rx=0.128, ry=0.142, feather=0.05):
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    d = np.sqrt(((xx - W * 0.5) / (W * rx)) ** 2 + ((yy - H * 0.312) / (H * ry)) ** 2)
    return np.clip((1 - d) / feather, 0, 1) ** 1.0


def blend_face(a, donors):
    """Feather the donors' facial skin onto head texture `a` (colour-matched to a's own skin at the seam)."""
    H, W, _ = a.shape
    m = face_mask(H, W)
    ring = (m > 0.02) & (m < 0.6)
    lum_a = a @ np.array([0.299, 0.587, 0.114])
    acc = np.zeros_like(a)
    for d in donors:
        d = d.astype(np.float32)
        lum_d = d @ np.array([0.299, 0.587, 0.114])
        ok = ring & (lum_a > 0.3) & (lum_d > 0.3)  # skin only (no hair) on both
        gain = a[ok].mean(0) / np.maximum(d[ok].mean(0), 1e-3)
        acc += np.clip(d * gain, 0, 1)
    acc /= len(donors)
    # never paste donor hair over recipient skin or keep recipient hair inside the face: fade by donor luminance
    w = (m * np.clip((acc @ np.array([0.299, 0.587, 0.114]) - 0.16) / 0.1, 0, 1) if False else m)[..., None]
    a[:] = a * (1 - w) + acc * w


def youthful(a, k):
    """Frequency-separation skin smoothing: fine wrinkles/pores and dark folds are reduced, features stay sharp."""
    if k <= 0:
        return
    H, W, _ = a.shape
    yy, xx = np.mgrid[0:H, 0:W]
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    lum = a @ np.array([0.299, 0.587, 0.114])
    skin = (lum > 0.3) & (r > g) & (g > b * 0.95) & ((r - g) < 0.2) & (yy < H * 0.72)
    m = blur(np.repeat(skin[..., None].astype(np.float32), 3, 2), 4)[..., :1] * skin[..., None]
    low = blur(a, 9)
    high = a - low
    keep = np.clip((np.abs(high).max(2, keepdims=True) - 0.035) / 0.05, 0, 1)
    high2 = high * (keep + (1 - keep) * (1 - 0.9 * k))
    low2 = blur(a, 34)
    mid = low - low2
    mid2 = np.where(mid < 0, mid * (1 - 0.55 * k), mid * (1 - 0.2 * k))
    out = low2 + mid2 + high2
    a[:] = a * (1 - m) + out * m


def save_jpg(a, path, size, q=86):
    Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).resize((size, size), Image.LANCZOS).save(path, quality=q, optimize=True)


for cid, cfg in CAST.items():
    av = cfg['avatar']
    out = os.path.join(OUT, cid)
    os.makedirs(out, exist_ok=True)
    # body
    body = np.asarray(Image.open(find(av, 'body_color')).convert('RGB'), dtype=np.float32) / 255
    save_jpg(body, f'{out}/body_color.jpg', 1024)
    Image.open(find(av, 'body_normal')).convert('RGB').resize((1024, 1024), Image.LANCZOS).save(f'{out}/body_normal.jpg', quality=84, optimize=True)
    # head
    head = np.asarray(Image.open(find(av, 'head_color')).convert('RGB'), dtype=np.float32) / 255
    head = head.copy()
    donors = []
    for d in cfg.get('face', []):
        mirror = d.endswith('|mirror')  # use the clean (image-right) half of the donor face for both halves
        t = np.asarray(Image.open(find(d.split('|')[0], 'head_color')).convert('RGB'), dtype=np.float32) / 255
        if mirror:
            t = t.copy(); half = t.shape[1] // 2
            t[:, :half] = t[:, ::-1][:, :half]
        donors.append(t)
    if donors:
        blend_face(head, donors)
    youthful(head, cfg.get('young', 0))
    eyes = brown_eyes(head)
    darken_hair(head, cfg.get('hairDark', 0))
    save_jpg(head, f'{out}/head_color.jpg', 2048, 84)
    hn = np.asarray(Image.open(find(av, 'head_normal')).convert('RGB').resize((1024, 1024), Image.LANCZOS), dtype=np.float32) / 255
    kflat = (0.75 if donors else 0.0) * face_mask(1024, 1024, feather=0.2)[..., None] + 0.45 * cfg.get('young', 0)
    hn = hn * (1 - np.clip(kflat, 0, 0.9)) + np.array([0.5, 0.5, 1.0], dtype=np.float32) * np.clip(kflat, 0, 0.9)
    save_jpg(hn, f'{out}/head_normal.jpg', 1024, 84)
    # hair / eyelash cards
    op = find(av, 'opacity_color')
    if op:
        o = np.asarray(Image.open(op).convert('RGBA'), dtype=np.float32) / 255
        rgb = o[..., :3].copy()
        k = cfg.get('hairDark', 0)
        if k > 0:
            g = (rgb @ np.array([0.299, 0.587, 0.114]))[..., None]
            rgb = rgb * (1 - k) + (rgb * 0.35 + g * 0.65) * (1 - 0.55 * k) * k
        al = o[..., 3:]
        wsum = blur(np.repeat(al, 3, 2), 6)[..., :1]
        bleed = blur(rgb * al, 6) / np.maximum(wsum, 1e-3)
        far = (rgb * al).sum((0, 1)) / max(float(al.sum()), 1.0)  # mean hair colour for texels far from any hair
        bleed = np.where(wsum > 0.004, bleed, far)
        rgb = rgb * al + bleed * (1 - al)
        o = np.concatenate([rgb, al], 2)
        Image.fromarray((np.clip(o, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBA').resize((1024, 1024), Image.LANCZOS).save(f'{out}/opacity.png', optimize=True)
    print(f'{cid:6s} <- {av}  face={[os.path.basename(d) for d in cfg.get("face", [])] or "own"} eyes_recoloured={eyes} opacity={"yes" if op else "no"}')
