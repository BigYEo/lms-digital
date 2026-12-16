#!/usr/bin/env python3
"""Génère index.html à partir de src/index.html et data/catalogue.json.
Usage : python3 tools/build.py"""
import json, html, re, time, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
cat = json.loads((ROOT / "data/catalogue.json").read_text(encoding="utf-8"))
src = (ROOT / "src/index.html").read_text(encoding="utf-8")

E = lambda s: html.escape(str(s), quote=True)
NB = "\u00a0"

def prix(n, des=False):
    s = f"{n:,}".replace(",", NB) + " $"
    return ("dès " + s) if des else s

OPT = {o["id"]: o for g in cat["options"] for o in g["items"]}
GAM = {g["id"]: g for g in cat["gammes"]}

def total_template(t):
    return GAM[t["gamme"]]["prix"] + sum(OPT[o]["prix"] for o in t["inclus"])

def slug_url(nom):
    s = nom.lower()
    for a, b in (("é", "e"), ("è", "e"), ("ê", "e"), ("à", "a"), ("â", "a"), ("ô", "o"), ("î", "i"), ("ç", "c"), ("û", "u")):
        s = s.replace(a, b)
    return re.sub(r"[^a-z0-9]+", "", s) + ".ca"

ARW = '<svg class="ar" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>'
CHK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'

show = [t for t in cat["templates"] if not t.get("vedette")]
shops = [t for t in cat["templates"] if t.get("vedette")]

# ---------------------------------------------------------------- bandeau
metiers = ["Construction", "Toiture", "Électricité", "Plomberie", "Finition", "Design intérieur", "Paysagement", "Immobilier", "Déneigement", "Restaurants", "Services à domicile", "Boutiques en ligne", "Commerces locaux"]
types = ["Portfolio", "Générateur de soumissions", "SEO local", "Landing page", "Page de vente", "Réservation", "Pages de propriétés", "Contrats en ligne", "Portail client", "Boutique 1 produit", "Cueillette en magasin", "Créateur de logo"]
mq = lambda arr: "".join(f"<span>{E(x)}</span><i aria-hidden=\"true\"></i>" for x in arr) * 2

# ---------------------------------------------------------------- vitrine
rail, chaps = [], []
for i, t in enumerate(show, 1):
    n = f"{i:02d}"
    g = GAM[t["gamme"]]
    rail.append(f'<li><a href="#t-{t["id"]}" data-id="{t["id"]}" data-cat="{t["categorie"]}"><span>{n}</span>{E(t["metier"])}</a></li>')
    incl = " + ".join([g["nom"]] + [OPT[o]["nom"] for o in t["inclus"]])
    opts = "".join(f'<li><span>{E(OPT[o]["nom"])}</span><b>{prix(OPT[o]["prix"], OPT[o].get("des"))}</b></li>' for o in t["recommandees"])
    chaps.append(f'''<article class="chap" id="t-{t["id"]}" data-id="{t["id"]}" data-cat="{t["categorie"]}" data-url="{slug_url(t["apercu"]["marque"])}">
  <div class="chap-top"><span class="chap-n">{n} / {len(show):02d}</span><span class="chap-type">{E(t["type"])}</span></div>
  <h3 class="chap-m">{E(t["metier"])}</h3>
  <p class="chap-hook">{E(t["accroche"])}</p>
  <p class="chap-txt">{E(t["texte"])}</p>
  <div class="chap-mob" aria-hidden="true"></div>
  <div class="chap-cols">
    <div><h4>Sections incluses</h4><ul class="secs">{"".join(f"<li>{E(s)}</li>" for s in t["sections"])}</ul></div>
    <div><h4>Optimisé pour</h4><ul class="goals">{"".join(f"<li>{CHK}{E(s)}</li>" for s in t["objectifs"])}</ul></div>
  </div>
  <div class="chap-opts"><h4>Options recommandées</h4><ul>{opts}</ul></div>
  <div class="chap-foot">
    <div class="chap-price"><span>Template dès</span><b>{prix(total_template(t))}</b><small>{E(incl)} · avant taxes</small></div>
    <div class="chap-ctas"><a class="btn" href="#demarrer" data-pick="{t["id"]}">Choisir ce template</a><button type="button" class="btn btn-o" data-voir="{t["id"]}">Aperçu plein écran</button></div>
  </div>
</article>''')

# ---------------------------------------------------------------- boutiques
bout = []
for k, t in enumerate(shops):
    feats = "".join(f"<li>{CHK}{E(s)}</li>" for s in t["sections"])
    tag = "Dropshipping" if t["apercu"]["mise"] == "dropship" else "Commerce local"
    bout.append(f'''<div class="panel p-shop" data-id="{t["id"]}">
  <div class="shop-card">
    <span class="shop-tag">{tag}</span>
    <h3>{E(t["type"])}</h3>
    <p class="shop-hook">{E(t["accroche"])}</p>
    <p>{E(t["texte"])}</p>
    <ul class="shop-feats">{feats}</ul>
    <div class="shop-foot"><div class="chap-price"><span>Boutique dès</span><b>{prix(total_template(t))}</b><small>{E(GAM[t["gamme"]]["nom"])} + Boutique en ligne</small></div>
    <div class="chap-ctas"><a class="btn btn-light" href="#demarrer" data-pick="{t["id"]}">Choisir</a><button type="button" class="btn btn-ghost" data-voir="{t["id"]}">Aperçu</button></div></div>
  </div>
  <div class="shop-stage"><div class="frame frame-d"><div class="bar"><i></i><i></i><i></i><span class="url">{slug_url(t["apercu"]["marque"])}</span></div><div class="vp" data-tpl="{t["id"]}" data-dev="d"></div></div></div>
</div>''')
    if k == 0:
        bout.append(f'''<div class="panel p-phones" data-id="{t["id"]}">
  <div class="phones">{"".join(f'<figure><div class="frame frame-p"><div class="vp" data-tpl="{t["id"]}" data-dev="p" data-cible="{off}"></div></div><figcaption>{cap}</figcaption></figure>' for off, cap in ((".bundles", "Offres groupées"), (".express", "Paiement en deux touches"), (".ugc", "Avis avec photos")))}</div>
</div>''')

# ---------------------------------------------------------------- créateur de marque : forfaits
fm = []
for f in cat["createur_marque"]["forfaits"]:
    pop = f["id"] == "logo"
    fm.append(f'''<article class="tier{" pop" if pop else ""}">{'<span class="tier-pop">Le plus choisi</span>' if pop else ""}
  <h3>{E(f["nom"])}</h3><b class="tier-p">{prix(f["prix"])}</b><span class="tier-d">{E(f["delai"])}</span>
  <p>{E(f["texte"])}</p><ul>{"".join(f"<li>{CHK}{E(x)}</li>" for x in f["inclus"])}</ul>
  <button type="button" class="btn{"" if pop else " btn-o"}" data-marque="{f["id"]}">Commander · {prix(f["prix"])}</button>
</article>''')

# ---------------------------------------------------------------- prix
gm = []
for g in cat["gammes"]:
    pop = g["id"] == "minimaliste"
    gm.append(f'''<article class="gamme{" pop" if pop else ""}" data-rv="up">
  <h3>{E(g["nom"])}</h3><b class="g-p">{prix(g["prix"])}{"+" if g.get("plus") else ""}</b>
  <span class="g-l">{prix(g["lancement"])} pour nos 10 premiers clients</span>
  <p>{E(g["pour"])}</p><ul>{"".join(f"<li>{CHK}{E(x)}</li>" for x in g["inclus"])}</ul>
  <span class="g-d">{E(g["delai"])} · {g["corrections"]} ronde{"s" if g["corrections"] > 1 else ""} de corrections</span>
  <a class="btn{"" if pop else " btn-o"}" href="#demarrer" data-gamme="{g["id"]}">Choisir {E(g["nom"])}</a>
</article>''')

ol = []
for grp in cat["options"]:
    ol.append(f'<div class="ol-g"><h4>{E(grp["groupe"])}</h4><ul>' + "".join(
        f'<li><span>{E(o["nom"])}{" <em>nouveau</em>" if o.get("nouveau") else ""}</span><b>{prix(o["prix"], o.get("des"))}{f" + {o["mensuel"]}{NB}$/mois" if o.get("mensuel") else ""}</b></li>' for o in grp["items"]) + "</ul></div>")

fo = '<ul class="plans">' + "".join(f'<li><div><b>{E(p["nom"])}</b><span>{E(p["texte"])}</span></div><strong>{p["prix"]}{NB}$<small>/mois</small></strong></li>' for p in cat["forfaits"]) + "</ul>"

refs = "".join(f'<label class="cfg-f ref-f"><span class="sr">Référence {i}</span><b>{i}</b><input type="url" name="ref{i}" inputmode="url" placeholder="https://un-site-que-jaime.com"></label>' for i in (1, 2, 3))

catjson = json.dumps(cat, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")

out = (src.replace("{{MARQUEE}}", mq(metiers)).replace("{{MARQUEE2}}", mq(types))
          .replace("{{RAIL}}", "".join(rail)).replace("{{CHAPITRES}}", "\n".join(chaps))
          .replace("{{BOUTIQUES}}", "\n".join(bout)).replace("{{FORFAITS_MARQUE}}", "".join(fm))
          .replace("{{GAMMES}}", "".join(gm)).replace("{{OPTIONS}}", '<div class="ol">' + "".join(ol) + "</div>")
          .replace("{{FORFAITS}}", fo).replace("{{REFS}}", refs)
          .replace("{{CATALOGUE}}", catjson)
          .replace("{{N_TEMPLATES}}", str(len(cat["templates"]))).replace("{{N_SHOW}}", f"{len(show):02d}")
          .replace("{{BUILD}}", time.strftime("%y%m%d%H%M")))
left = re.findall(r"\{\{[A-Z_0-9]+\}\}", out)
assert not left, left
(ROOT / "index.html").write_text(out, encoding="utf-8")
print("index.html :", len(out), "octets ·", len(show), "templates métier ·", len(shops), "boutiques")
