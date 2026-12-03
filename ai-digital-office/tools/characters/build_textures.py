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
    # the iris is centred on the pupil (the black blob near the sclera centroid), not on the sclera itself
    pupil = (mx < 0.12) & (d < p.shape[1] * 0.18)
    if pupil.sum() > 30:
        py, px = np.nonzero(pupil)
        d = np.hypot(yy - py.mean(), xx - px.mean())
    # iris edge = first radius from which the ring is bright (sclera) all the way round
    step = max(1, p.shape[1] // 116)
    r = p.shape[1] * 0.1
    for k in range(step * 4, int(p.shape[1] * 0.25), step):
        ring = mx[(d >= k) & (d < k + 2 * step)]
        if np.percentile(ring, 20) > 0.4:
            r = float(k); break
    w = np.clip((r * 1.03 - d) / (r * 0.1), 0, 1)[..., None]
    lum = (p @ np.array([0.299, 0.587, 0.114]))[..., None]
    lum = np.clip((lum - 0.03) * 1.15, 0, 1) ** 1.15
    brown = lum * np.array([0.62, 0.36, 0.20]) * 0.95 + np.array([0.015, 0.008, 0.004])
    p[:] = p * (1 - w) + brown * w
    return True


def hair_mask(a):
    """Hair texels of a head texture: outside the face oval and the eye/mouth patches, dark or strand-textured."""
    H, W, _ = a.shape
    yy, xx = np.mgrid[0:H, 0:W]
    face = (((xx - W * 0.5) / (W * 0.19)) ** 2 + ((yy - H * 0.33) / (H * 0.25)) ** 2) < 1
    # mouth interior (box) + eyeball (disc) live bottom-left in every Rocketbox head map
    patches = ((xx < W * 0.19) & (yy > H * 0.72)) | ((((xx - W * 0.275) / W) ** 2 + ((yy - H * 0.925) / H) ** 2) < 0.08 ** 2)
    lum = a @ np.array([0.299, 0.587, 0.114])
    hf = blur(np.abs(a - blur(a, 2)), 7).max(2)  # strand texture energy
    # this person's own skin chroma (from the middle of the face) — ears/neck share it, hair does not
    chroma = a / np.maximum(a.sum(2, keepdims=True), 1e-3)
    core = (((xx - W * 0.5) / (W * 0.1)) ** 2 + ((yy - H * 0.33) / (H * 0.1)) ** 2 < 1) & (lum > 0.45)
    ref = np.median(chroma[core], 0)
    skinlike = (np.abs(chroma - ref).sum(2) < 0.045) & (lum > 0.4)
    ears = ((np.abs(xx / W - 0.5) - 0.265) / 0.055) ** 2 + ((yy / H - 0.355) / 0.065) ** 2 < 1
    skinlike |= ears & (np.abs(chroma - ref).sum(2) < 0.075) & (lum > 0.18)
    hair = ((lum < 0.3) | ((hf > 0.02) & (lum < 0.66))) & ~face & ~patches & ~skinlike & (lum > 0.004)
    m = blur(np.repeat(hair[..., None].astype(np.float32), 3, 2), 5)[..., :1]
    return np.clip(m * 1.6 - 0.25, 0, 1) * (~face & ~patches)[..., None]


def darken_hair(a, k, tint=None):
    """Darken (k) and/or tint the hair of a head texture; skin is left alone."""
    if k <= 0 and tint is None:
        return
    m = hair_mask(a)
    g = (a @ np.array([0.299, 0.587, 0.114]))[..., None]
    out = a
    if k > 0:
        dark = (a * 0.3 + g * 0.7) * (1 - 0.72 * k) * np.array([1.0, 0.97, 0.96])
        out = a * (1 - k) + dark * k
    if tint is not None:
        out = out * np.array(tint, dtype=np.float32)
    a[:] = a * (1 - m) + out * m


def recolour_clothes(a, preset):
    """Recolour one garment of a body texture, keeping its folds/shading. Colour-selected; skin is untouched."""
    H, W, _ = a.shape
    yy, xx = np.mgrid[0:H, 0:W]
    u, v = xx / W, yy / H
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    lum = (a @ np.array([0.299, 0.587, 0.114]))
    if preset == 'navy_to_grey_check':  # dark navy suit -> light grey glen-check; the tie strip keeps its navy
        sel = (b > r * 1.1) & (lum < 0.36) & ~((u > 0.1) & (u < 0.22) & (v > 0.84))
        base = np.clip(lum * 2.5 + 0.13, 0, 0.92)
        fine = 1 - 0.1 * (((xx // 6) + (yy // 6)) % 2)
        pane = 1 - 0.16 * (((xx % 96) < 4) | ((yy % 96) < 4)) - 0.08 * (((xx % 96) > 44) & ((xx % 96) < 52) | ((yy % 96) > 44) & ((yy % 96) < 52))
        new = (base * fine * pane)[..., None] * np.array([0.97, 0.98, 1.0])
    elif preset == 'blue_to_ivory':  # blue blouse -> ivory silk
        sel = (b > r * 1.12) & (b > g * 1.02) & (lum > 0.12)
        new = np.clip(lum * 1.75 + 0.2, 0, 0.97)[..., None] * np.array([1.0, 0.975, 0.93])
    elif preset == 'grey_tee_to_white':  # grey printed tee -> plain white top
        sat = a.max(2) - a.min(2)
        sel = (sat < 0.07) & (lum > 0.22) & (u > 0.33) & (u < 0.67) & (v < 0.76)
        flat = blur(a, 22) @ np.array([0.299, 0.587, 0.114])  # hides the chest print, keeps the big folds
        new = np.clip((flat * 0.75 + lum * 0.25) * 1.25 + 0.3, 0, 0.98)[..., None] * np.array([1.0, 0.995, 0.98])
    elif preset == 'pink_to_white':  # pink check blazer -> white jacket (hands live in the top corners)
        hands = ((u < 0.2) | (u > 0.8)) & (v < 0.31)
        sel = (r > g * 1.03) & (r > b * 1.0) & (lum > 0.3) & ~hands & (v < 0.8)
        soft = blur(a, 3) @ np.array([0.299, 0.587, 0.114])  # melts the pink check lines, keeps folds
        new = np.clip(soft * 1.05 + 0.2, 0, 0.98)[..., None] * np.array([1.0, 0.99, 0.975])
    elif preset == 'red_to_black':  # red top -> black
        sel = (r > g * 2.0) & (r > b * 2.0) & (lum > 0.05)
        new = np.clip(lum * 0.42 + 0.015, 0, 1)[..., None] * np.array([1.0, 1.0, 1.06])
    elif preset == 'outfit_to_black':  # grey blazer + brown shirt + jeans -> black blazer over a black top, black trousers
        brown = (r > g * 1.2) & (r > b * 1.4)
        sel = ((v < 0.84) | ((v < 0.95) & (u > 0.3) & (u < 0.7) & brown & (lum < 0.5))) & (lum > 0.02)
        shirt = (brown & (u > 0.28) & (u < 0.72)).astype(np.float32)
        k = 0.36 - 0.14 * blur(np.repeat(shirt[..., None], 3, 2), 2)[..., 0]  # the inner top a shade deeper than the blazer
        stripe = 1 + 0.1 * ((xx % 22) < 2)                                     # faint pinstripe
        new = np.clip(lum * k * stripe + 0.012, 0, 1)[..., None] * np.array([1.0, 1.0, 1.05])
    elif preset == 'shirt_to_mint':  # white shirt (and the tie) under a black suit -> mint green
        sat = a.max(2) - a.min(2)
        shirt = (lum > 0.4) & (sat < 0.12) & (v < 0.9)
        tie = (g > r * 1.08) & (lum > 0.08) & (v > 0.9) & (u > 0.3) & (u < 0.5)
        sel = shirt | tie
        new = np.clip(np.where(tie, lum * 1.5 + 0.25, lum), 0, 0.97)[..., None] * np.array([0.72, 0.96, 0.84])
    elif preset == 'clean_skin':  # remove a tattoo printed on the torso skin (Female_Adult_03)
        sel = (u > 0.24) & (u < 0.35) & (v > 0.33) & (v < 0.45) & (lum < blur(a, 14) @ np.array([0.299, 0.587, 0.114]) - 0.03)
        sel = blur(np.repeat(sel[..., None].astype(np.float32), 3, 2), 3)[..., 0] > 0.05
        new = blur(a, 26) * 1.03
    elif preset == 'purple_to_silver':  # purple camisole -> silver-champagne satin top
        sel = (r > g * 1.25) & (b > g * 1.25) & (lum > 0.06)
        soft = blur(a, 2) @ np.array([0.299, 0.587, 0.114])
        new = np.clip(soft * 1.5 + 0.22, 0, 0.97)[..., None] * np.array([0.97, 0.955, 0.93])
    elif preset == 'grey_tee_to_camel':  # grey printed tee -> plain camel knit top
        sat = a.max(2) - a.min(2)
        sel = (sat < 0.07) & (lum > 0.22) & (u > 0.33) & (u < 0.67) & (v < 0.76)
        flat = blur(a, 22) @ np.array([0.299, 0.587, 0.114])
        new = np.clip((flat * 0.75 + lum * 0.25) * 1.25 + 0.3, 0, 0.98)[..., None] * np.array([0.80, 0.66, 0.50])  # print washes out
    elif preset == 'denim_to_ivory':  # blue jeans (rips, whiskers) -> clean ivory trousers
        sel = (b > r * 1.12) & (b >= g * 0.98) & (lum > 0.06)
        soft = blur(a, 6) @ np.array([0.299, 0.587, 0.114])  # melts rips and stitching, keeps the folds
        new = np.clip(soft * 0.75 + 0.5, 0, 0.96)[..., None] * np.array([1.0, 0.985, 0.94])
    elif preset == 'blues_to_black':  # jeans + pale-blue shirt -> black trousers and a charcoal top
        sel = (b > r * 1.06) & (b >= g * 0.98) & (lum > 0.05)
        soft = blur(a, 3) @ np.array([0.299, 0.587, 0.114])
        new = np.clip(soft * 0.26 + 0.012, 0, 1)[..., None] * np.array([1.0, 1.0, 1.05])
    elif preset == 'grey_tee_to_navy':  # grey printed tee -> plain deep-navy knit top (the print disappears in the dark tone)
        sat = a.max(2) - a.min(2)
        sel = (sat < 0.07) & (lum > 0.22) & (u > 0.33) & (u < 0.67) & (v < 0.76)
        flat = blur(a, 22) @ np.array([0.299, 0.587, 0.114])
        new = np.clip((flat * 0.85 + lum * 0.15) * 0.42 + 0.02, 0, 0.5)[..., None] * np.array([0.58, 0.72, 1.3])
    elif preset == 'brown_dress_to_silver':  # brown knit dress -> pearl-silver knit dress; brown belt and boots -> black leather
        side = (u < 0.335) | (u > 0.665)
        dress = ((~side) | ((v > 0.40) & (v < 0.605))) & (lum < 0.36) & (lum > 0.015)
        leather = side & (((v > 0.285) & (v < 0.40)) | (v > 0.845) | ((v > 0.07) & (v < 0.30) & (u > 0.14) & (u < 0.86))) \
            & (r > b * 1.15) & (lum < 0.42) & (lum > 0.015) & ~((r > 0.42) & (g > 0.32))  # the brass buckle stays
        soft = blur(a, 1.2) @ np.array([0.299, 0.587, 0.114])
        silver = np.clip((soft - 0.04) * 2.3 + 0.5, 0.25, 0.95)[..., None] * np.array([0.93, 0.94, 0.965])
        black = np.clip(lum * 0.4 + 0.012, 0, 1)[..., None] * np.array([1.0, 1.0, 1.04])
        sel = dress | leather
        new = np.where(dress[..., None], silver, black)
    else:
        raise SystemExit(f'unknown clothes preset {preset}')
    m = blur(np.repeat(sel[..., None].astype(np.float32), 3, 2), 1.5)[..., :1]
    a[:] = a * (1 - m) + new * m


def blur(a, r):
    """Gaussian blur of a float image via Pillow (per channel, 8-bit is plenty here)."""
    im = Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))
    return np.asarray(im.filter(ImageFilter.GaussianBlur(r)), dtype=np.float32) / 255


def face_mask(H, W, rx=0.128, ry_top=0.1, ry_bottom=0.142, feather=0.05):
    """Brows-to-chin oval in head-texture UV space; the forehead/hairline stay the recipient's."""
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    dy = (yy - H * 0.312) / H
    ry = np.where(dy < 0, ry_top, ry_bottom)
    d = np.sqrt(((xx - W * 0.5) / (W * rx)) ** 2 + (dy / ry) ** 2)
    return np.clip((1 - d) / feather, 0, 1)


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
    # above the brows keep only donor *skin* (a donor fringe or parting must not land on the forehead)
    yy = np.mgrid[0:H, 0:W][0]
    lum_acc = acc @ np.array([0.299, 0.587, 0.114])
    m = np.where(yy < H * 0.226, m * np.clip((lum_acc - 0.34) / 0.12, 0, 1), m)
    w = m[..., None]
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


ONLY = [x for x in os.environ.get('ONLY', '').split(',') if x]  # e.g. ONLY=ATLAS,LUMI rebuilds just those
for cid, cfg in CAST.items():
    if ONLY and cid not in ONLY:
        continue
    av = cfg['avatar']
    out = os.path.join(OUT, cid)
    os.makedirs(out, exist_ok=True)
    # body
    body = np.asarray(Image.open(find(av, 'body_color')).convert('RGB'), dtype=np.float32) / 255
    body = body.copy()
    for preset in cfg.get('clothes', []):
        recolour_clothes(body, preset)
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
    darken_hair(head, cfg.get('hairDark', 0), cfg.get('hairTint'))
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
            rgb = rgb * (1 - k) + (rgb * 0.3 + g * 0.7) * (1 - 0.72 * k) * np.array([1.0, 0.97, 0.96]) * k
        if cfg.get('hairTint'):
            rgb = rgb * np.array(cfg['hairTint'], dtype=np.float32)
        al = o[..., 3:]
        wsum = blur(np.repeat(al, 3, 2), 6)[..., :1]
        bleed = blur(rgb * al, 6) / np.maximum(wsum, 1e-3)
        far = (rgb * al).sum((0, 1)) / max(float(al.sum()), 1.0)  # mean hair colour for texels far from any hair
        bleed = np.where(wsum > 0.004, bleed, far)
        rgb = rgb * al + bleed * (1 - al)
        o = np.concatenate([rgb, al], 2)
        Image.fromarray((np.clip(o, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBA').resize((1024, 1024), Image.LANCZOS).save(f'{out}/opacity.png', optimize=True)
    print(f'{cid:6s} <- {av}  face={[os.path.basename(d) for d in cfg.get("face", [])] or "own"} eyes_recoloured={eyes} opacity={"yes" if op else "no"}')
