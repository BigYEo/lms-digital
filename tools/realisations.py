#!/usr/bin/env python3
"""Tailles adaptées des captures de réalisations (assets/img/realisations/) pour srcset : 480 et 800 px de large,
en WebP et en JPEG, à partir de l'original de 1200 px (<nom>.jpg). Pillow seulement, aucune image générée par IA.
Usage : python3 tools/realisations.py   (puis python3 tools/build.py). Les originaux de 1200 px restent la plus grande taille."""
import pathlib
from PIL import Image

DOSSIER = pathlib.Path(__file__).resolve().parent.parent / "assets/img/realisations"
LARGEURS = (480, 800)

for src in sorted(DOSSIER.glob("*.jpg")):
    if src.stem.rsplit("-", 1)[-1].isdigit():
        continue                                    # déjà une taille réduite
    im = Image.open(src).convert("RGB")
    for w in LARGEURS:
        if w >= im.width:
            continue
        h = round(im.height * w / im.width)
        r = im.resize((w, h), Image.LANCZOS)
        r.save(DOSSIER / f"{src.stem}-{w}.jpg", quality=80, optimize=True, progressive=True)
        r.save(DOSSIER / f"{src.stem}-{w}.webp", quality=78, method=6)
        print(f"{src.stem}-{w} : {w} × {h}",
              (DOSSIER / f"{src.stem}-{w}.webp").stat().st_size, "octets (webp),",
              (DOSSIER / f"{src.stem}-{w}.jpg").stat().st_size, "octets (jpeg)")
