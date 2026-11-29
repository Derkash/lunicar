"""Image d'en-tête d'un article du blog (1200 x 675, WebP), sans photo ni visage.

    python3 tools/blog/hero_image.py <slug> "<catégorie>" "<chiffre ou mot clé>" "<légende courte>" [pictogramme]

pictogramme : voiture (défaut), carburant, document, prise, panneau, cle, outil
Sortie : data/blog-<slug>.webp, servie en /images/blog-<slug>.webp (même dossier que articles.json : un seul commit, un seul déploiement)
Illustration graphique propre au sujet (chiffre clé + pictogramme), aux couleurs LUNICAR.
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'data'  # servi en /images/blog-<slug>.webp (server.js)
W, H = 1200, 675
MARINE, MARINE2, GOLD, WHITE = (12, 34, 59), (24, 58, 94), (201, 154, 62), (255, 255, 255)
F = '/usr/share/fonts/truetype/dejavu/DejaVuSans{}.ttf'
for cand in ['/System/Library/Fonts/Supplemental/Arial{}.ttf']:
    pass

def font(size, bold=True):
    for p in [F.format('-Bold' if bold else ''), '/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/Library/Fonts/Arial Bold.ttf']:
        try: return ImageFont.truetype(p, size)
        except OSError: continue
    return ImageFont.load_default()

def wrap(d, text, f, maxw):
    lines, cur = [], ''
    for w in text.split():
        t = (cur + ' ' + w).strip()
        if d.textlength(t, font=f) <= maxw: cur = t
        else: lines.append(cur); cur = w
    if cur: lines.append(cur)
    return lines

def picto(d, kind, x, y, s):
    """Pictogrammes au trait, dans un carré de côté s en (x, y)."""
    lw = max(6, s // 28)
    if kind == 'carburant':
        d.rounded_rectangle([x + s*.15, y + s*.15, x + s*.6, y + s*.9], 18, outline=GOLD, width=lw)
        d.rectangle([x + s*.24, y + s*.25, x + s*.51, y + s*.45], outline=GOLD, width=lw)
        d.line([x + s*.6, y + s*.4, x + s*.75, y + s*.45, x + s*.75, y + s*.8, x + s*.85, y + s*.8, x + s*.85, y + s*.3, x + s*.72, y + s*.18], fill=GOLD, width=lw, joint='curve')
    elif kind == 'document':
        d.rounded_rectangle([x + s*.2, y + s*.1, x + s*.8, y + s*.9], 14, outline=GOLD, width=lw)
        for i in range(5): d.line([x + s*.3, y + s*(.28 + i*.12), x + s*(.7 if i % 2 == 0 else .55), y + s*(.28 + i*.12)], fill=GOLD, width=lw)
    elif kind == 'prise':
        d.rounded_rectangle([x + s*.25, y + s*.3, x + s*.75, y + s*.65], 20, outline=GOLD, width=lw)
        d.line([x + s*.38, y + s*.12, x + s*.38, y + s*.3], fill=GOLD, width=lw); d.line([x + s*.62, y + s*.12, x + s*.62, y + s*.3], fill=GOLD, width=lw)
        d.line([x + s*.5, y + s*.65, x + s*.5, y + s*.78, x + s*.3, y + s*.92], fill=GOLD, width=lw)
    elif kind == 'panneau':
        d.ellipse([x + s*.12, y + s*.1, x + s*.88, y + s*.86], outline=GOLD, width=lw * 2)
        d.line([x + s*.5, y + s*.86, x + s*.5, y + s*.98], fill=GOLD, width=lw)
    elif kind == 'cle':
        d.ellipse([x + s*.1, y + s*.3, x + s*.45, y + s*.65], outline=GOLD, width=lw)
        d.line([x + s*.45, y + s*.47, x + s*.9, y + s*.47], fill=GOLD, width=lw)
        d.line([x + s*.75, y + s*.47, x + s*.75, y + s*.6], fill=GOLD, width=lw); d.line([x + s*.85, y + s*.47, x + s*.85, y + s*.58], fill=GOLD, width=lw)
    elif kind == 'outil':
        d.line([x + s*.2, y + s*.85, x + s*.65, y + s*.4], fill=GOLD, width=lw * 2)
        d.arc([x + s*.5, y + s*.1, x + s*.9, y + s*.5], 120, 420, fill=GOLD, width=lw * 2)
    else:  # voiture vue de profil
        d.line([x + s*.05, y + s*.7, x + s*.05, y + s*.55, x + s*.2, y + s*.5, x + s*.35, y + s*.3, x + s*.7, y + s*.3, x + s*.85, y + s*.5, x + s*.97, y + s*.55, x + s*.97, y + s*.7, x + s*.05, y + s*.7], fill=GOLD, width=lw, joint='curve')
        d.line([x + s*.38, y + s*.34, x + s*.52, y + s*.34, x + s*.52, y + s*.5, x + s*.27, y + s*.5], fill=GOLD, width=lw // 2 + 2)
        d.line([x + s*.57, y + s*.34, x + s*.68, y + s*.34, x + s*.78, y + s*.5, x + s*.57, y + s*.5], fill=GOLD, width=lw // 2 + 2)
        for cx in (.27, .77):
            d.ellipse([x + s*(cx - .1), y + s*.6, x + s*(cx + .1), y + s*.8], fill=MARINE, outline=GOLD, width=lw)

def main(slug, cat, chiffre, legende, kind='voiture'):
    img = Image.new('RGB', (W, H), MARINE)
    d = ImageDraw.Draw(img)
    for i in range(H):  # léger dégradé
        t = i / H; d.line([(0, i), (W, i)], fill=tuple(int(MARINE[k] * (1 - t) + MARINE2[k] * t) for k in range(3)))
    d.rectangle([0, 0, 14, H], fill=GOLD)
    d.text((80, 70), cat.upper(), font=font(30), fill=GOLD)
    fc = font(150)
    while d.textlength(chiffre, font=fc) > 640 and fc.size > 60: fc = font(fc.size - 8)
    d.text((76, 150), chiffre, font=fc, fill=WHITE)
    fl = font(42)
    y = 160 + fc.size + 40
    for line in wrap(d, legende, fl, 640)[:4]:
        d.text((80, y), line, font=fl, fill=(225, 232, 240)); y += 56
    picto(d, kind, 780, 170, 340)
    d.text((80, H - 80), 'lunicar.fr · Conseils', font=font(26, False), fill=(170, 186, 205))
    OUT.mkdir(parents=True, exist_ok=True)
    p = OUT / f'blog-{slug}.webp'
    img.save(p, 'WEBP', quality=86, method=6)
    print(p.relative_to(ROOT))

if __name__ == '__main__':
    if len(sys.argv) < 5: sys.exit(__doc__)
    main(*sys.argv[1:6])
