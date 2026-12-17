#!/usr/bin/env python3
"""Images du site faites en code (aucune image générée par IA) : favicon.svg, favicon.ico (48 px), apple-touch-icon.png (180 px),
assets/img/logo-lms-digital.png (512 px, données structurées) et assets/img/partage-lms-digital.jpg (1200 × 630, partage).
Dessinées avec le logo, les polices du site et les emblèmes des pages (lus dans index.html : lancer tools/build.py avant).
Usage : python3 tools/images.py   (Playwright + Chromium, Pillow). Puis python3 tools/build.py pour ajouter og:image et le logo au JSON-LD."""
import io, re, pathlib, tempfile
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
POLICES = (ROOT / "assets/fonts").as_uri()
MARQUE = ('<g transform="translate(12 12) scale(0.75)"><path d="M19 10h16a9 9 0 0 1 9 9v33h33a9 9 0 0 1 9 9v16a9 9 0 0 1-9 9H19a9 9 0 0 1-9-9V19a9 9 0 0 1 9-9z" fill="#F6F3EC"/>'
          '<rect x="54" y="8" width="34" height="34" rx="9" fill="#FF5B23"/></g>')
FAVICON = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" rx="20" fill="#14161A"/>{MARQUE}</svg>\n'
CARRE = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" fill="#14161A"/>{MARQUE}</svg>'

accueil = (ROOT / "index.html").read_text(encoding="utf-8")
emb = re.findall(r'<a class="pg-carte[^"]*"[^>]*>(<svg class="emb .*?)<span class="pg-carte-n">', accueil, re.S)
assert emb, "emblèmes introuvables : lancer tools/build.py d'abord"
emb = [re.sub(r' vt-[a-z-]+', "", e) for e in emb]
css_emb = re.search(r"/\* -+ emblèmes.*?(?=/\* -+ en-tête)", (ROOT / "assets/css/pages.css").read_text(encoding="utf-8"), re.S).group(0)

PARTAGE = f'''<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><style>
@font-face{{font-family:B;src:url({POLICES}/bricolage-grotesque.woff);font-weight:400 800}}
@font-face{{font-family:S;src:url({POLICES}/instrument-sans.woff);font-weight:400 700}}
@font-face{{font-family:I;src:url({POLICES}/instrument-serif-italic.woff);font-style:italic}}
:root{{--pg-ink:#121417;--pg-sig:#FF5B23}}
{css_emb}
html,body{{margin:0;width:1200px;height:630px;overflow:hidden}}
body{{background:#F4F1EA;color:#121417;font-family:S;display:grid;grid-template-rows:auto 1fr auto;padding:56px 72px 52px;box-sizing:border-box}}
.l{{display:flex;align-items:center;gap:16px;font:700 34px B;letter-spacing:-.02em}}.l svg{{width:60px;height:60px}}.l b{{font-weight:500}}
.m{{align-self:center}}h1{{margin:0;font:700 108px/.92 B;letter-spacing:-.05em;max-width:8.6em}}
p{{margin:18px 0 0;font:italic 40px/1.1 I;color:#B03A0B}}
.b{{display:flex;align-items:center;gap:18px}}.b .emb{{width:58px;height:58px}}
.u{{margin-left:auto;font:600 28px S;color:#2B2F36}}
</style></head><body>
<div class="l"><svg viewBox="0 0 96 96"><rect width="96" height="96" rx="22" fill="#14161A"/>{MARQUE}</svg><span>LMS <b>Digital</b></span></div>
<div class="m"><h1>Création de sites web à Gatineau</h1><p>Le bon site pour votre métier, en ligne dès 7 jours.</p></div>
<div class="b">{"".join(emb)}<span class="u">lmsdigital.ca</span></div>
</body></html>'''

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
    rendu(pg, PARTAGE, 1200, 630).save(ROOT / "assets/img/partage-lms-digital.jpg", quality=86, optimize=True, progressive=True)
    b.close()
for f in ("favicon.svg", "favicon.ico", "apple-touch-icon.png", "assets/img/logo-lms-digital.png", "assets/img/partage-lms-digital.jpg"):
    print(f, (ROOT / f).stat().st_size, "octets")
