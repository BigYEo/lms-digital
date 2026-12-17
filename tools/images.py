#!/usr/bin/env python3
"""Icônes du site faites en code (aucune image générée par IA) : favicon.svg, favicon.ico (48 px), apple-touch-icon.png (180 px)
et assets/img/logo-lms-digital.png (512 px, données structurées).
Les images de partage (1200 × 630 : accueil, pages, guides, modèles) sont faites par tools/partage.py, lancé par tools/build.py.
Usage : python3 tools/images.py   (Playwright + Chromium, Pillow). Puis python3 tools/build.py pour ajouter le logo au JSON-LD."""
import io, pathlib, tempfile
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
MARQUE = ('<g transform="translate(12 12) scale(0.75)"><path d="M19 10h16a9 9 0 0 1 9 9v33h33a9 9 0 0 1 9 9v16a9 9 0 0 1-9 9H19a9 9 0 0 1-9-9V19a9 9 0 0 1 9-9z" fill="#F6F3EC"/>'
          '<rect x="54" y="8" width="34" height="34" rx="9" fill="#FF5B23"/></g>')
FAVICON = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" rx="20" fill="#14161A"/>{MARQUE}</svg>\n'
CARRE = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" fill="#14161A"/>{MARQUE}</svg>'

def rendu(pg, html, w, h, fond=True):
    with tempfile.NamedTemporaryFile("w", suffix=".html", delete=False, encoding="utf-8") as f:
        f.write(html); chemin = f.name
    pg.set_viewport_size({"width": w, "height": h}); pg.goto(pathlib.Path(chemin).as_uri()); pg.wait_for_timeout(400)
    return Image.open(io.BytesIO(pg.screenshot(omit_background=not fond))).convert("RGBA" if not fond else "RGB")

def icone(pg, svg, n, fond):
    return rendu(pg, f'<html><body style="margin:0;background:transparent">{svg.replace("<svg ", f"<svg width=\"{n}\" height=\"{n}\" ", 1)}</body></html>', n, n, fond)

(ROOT / "favicon.svg").write_text(FAVICON, encoding="utf-8")
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page()
    icone(pg, FAVICON, 48, False).save(ROOT / "favicon.ico", sizes=[(48, 48)])
    icone(pg, CARRE, 180, True).save(ROOT / "apple-touch-icon.png", optimize=True)
    icone(pg, FAVICON, 512, False).save(ROOT / "assets/img/logo-lms-digital.png", optimize=True)
    b.close()
for f in ("favicon.svg", "favicon.ico", "apple-touch-icon.png", "assets/img/logo-lms-digital.png"):
    print(f, (ROOT / f).stat().st_size, "octets")
