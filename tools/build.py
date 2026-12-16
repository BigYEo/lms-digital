#!/usr/bin/env python3
"""Génère index.html à partir de src/index.html et data/catalogue.json.
Usage : python3 tools/build.py
Chaque prix du catalogue a un prix de lancement (« prix ») et un prix régulier (« regulier »)."""
import json, html, re, time, pathlib, hashlib, base64

ROOT = pathlib.Path(__file__).resolve().parent.parent
cat = json.loads((ROOT / "data/catalogue.json").read_text(encoding="utf-8"))
src = (ROOT / "src/index.html").read_text(encoding="utf-8")

# ---------------------------------------------------------------- fin des prix de lancement
# Après solde.fin (heure du Québec), tous les prix deviennent les prix réguliers : plus de prix barrés,
# de pastilles de rabais ni de mentions « lancement ». LMS_DATE=AAAA-MM-JJ force une date (tests).
import os, datetime
try:
    from zoneinfo import ZoneInfo
    AUJ = os.environ.get("LMS_DATE") or datetime.datetime.now(ZoneInfo("America/Toronto")).date().isoformat()
except Exception:
    AUJ = os.environ.get("LMS_DATE") or (datetime.datetime.utcnow() - datetime.timedelta(hours=5)).date().isoformat()
TERMINE = AUJ > cat["solde"]["fin"]

def prix_reguliers(c):
    def r(o):
        if isinstance(o.get("regulier"), (int, float)): o["prix"] = o["regulier"]
        if isinstance(o.get("mensuel_regulier"), (int, float)): o["mensuel"] = o["mensuel_regulier"]
    for g in c["gammes"]: r(g)
    for grp in c["options"]:
        for o in grp["items"]: r(o)
    for f in c["forfaits"]: r(f)
    for f in c["createur_marque"]["forfaits"]: r(f)
    for f in c["mise_en_ligne"]["forfaits"]: r(f)
    c["solde"]["termine"] = True

def phase(texte):
    """Garde les blocs <!--lancement-->…<!--/lancement--> ou <!--regulier-->…<!--/regulier--> selon la date."""
    garde, jette = ("regulier", "lancement") if TERMINE else ("lancement", "regulier")
    texte = re.sub(rf"<!--{jette}-->.*?<!--/{jette}-->", "", texte, flags=re.S)
    return re.sub(rf"<!--/?{garde}-->", "", texte)

if TERMINE:
    prix_reguliers(cat)

# ---------------------------------------------------------------- indexation par Google
# « indexable » : false tant que le site n'est pas lancé publiquement (balise noindex gardée).
INDEXABLE = bool(cat.get("indexable"))
def prive(texte):
    if INDEXABLE:
        return re.sub(r"<!--prive-->.*?<!--/prive-->", "", texte, flags=re.S)
    return re.sub(r"<!--/?prive-->", "", texte)

src = prive(phase(src))

E = lambda s: html.escape(str(s), quote=True)
NB = " "

def prix(n, des=False):
    s = f"{n:,}".replace(",", NB) + NB + "$"
    return ("dès" + NB + s) if des else s

def barre(p, r, suf=""):
    """Prix régulier barré, seulement s'il est plus haut que le prix affiché."""
    return f"<s>{prix(r)}{suf}</s>" if r and r > p else ""

def pct(p, r):
    return round((1 - p / r) * 100) if r else 0

def solde(p, r, des=False, cls="px", suf=""):
    """Prix de lancement, prix régulier barré et pastille de rabais (prix seul quand il n'y a plus de rabais)."""
    if not r or p >= r:
        return f'<span class="{cls}"><b>{"<small>dès</small> " if des else ""}{prix(p)}{suf}</b></span>'
    return (f'<span class="{cls}"><b>{"<small>dès</small> " if des else ""}{prix(p)}{suf}</b><s aria-label="Prix régulier">{prix(r)}{suf}</s>'
            f'<em class="off">−{pct(p, r)}{NB}%</em></span>')

OPT = {o["id"]: o for g in cat["options"] for o in g["items"]}
GAM = {g["id"]: g for g in cat["gammes"]}
SOLDE = cat["solde"]

def tpl_prix(t):
    g = GAM[t["gamme"]]
    return g["prix"] + sum(OPT[o]["prix"] for o in t["inclus"]), g["regulier"] + sum(OPT[o]["regulier"] for o in t["inclus"])

def slug_url(nom):
    s = nom.lower()
    for a, b in (("é", "e"), ("è", "e"), ("ê", "e"), ("à", "a"), ("â", "a"), ("ô", "o"), ("î", "i"), ("ç", "c"), ("û", "u")):
        s = s.replace(a, b)
    return re.sub(r"[^a-z0-9]+", "", s) + ".ca"

CHK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'

show = [t for t in cat["templates"] if not t.get("vedette")]
shops = [t for t in cat["templates"] if t.get("vedette")]

# rabais maximal affiché (« jusqu'à −X % »)
tous = [(g["prix"], g["regulier"]) for g in cat["gammes"]] + [(o["prix"], o["regulier"]) for o in OPT.values()] \
     + [(f["prix"], f["regulier"]) for f in cat["forfaits"]] + [(f["prix"], f["regulier"]) for f in cat["createur_marque"]["forfaits"]] \
     + [(f["prix"], f["regulier"]) for f in cat["mise_en_ligne"]["forfaits"]]
MAX_OFF = max(pct(p, r) for p, r in tous)
ESS = GAM["essentiel"]

# ---------------------------------------------------------------- bandeau
metiers = ["Construction", "Toiture", "Électricité", "Plomberie", "Finition", "Design intérieur", "Paysagement", "Immobilier", "Déneigement", "Restaurants", "Services à domicile", "Boutiques en ligne", "Commerces locaux"]
types = (["Prix affichés"] if TERMINE else ["Prix de lancement"]) + ["Portfolio", "Générateur de soumissions", "SEO local", "Landing page", "Page de vente", "Réservation", "Contrats en ligne", "Portail client", "Boutique 1 produit", "Créateur de logo", "Mise en ligne légale"]
mq = lambda arr: "".join(f"<span>{E(x)}</span><i aria-hidden=\"true\"></i>" for x in arr) * 2

# ---------------------------------------------------------------- vitrine
rail, chaps = [], []
for i, t in enumerate(show, 1):
    n = f"{i:02d}"
    g = GAM[t["gamme"]]
    p, r = tpl_prix(t)
    rail.append(f'<li><a href="#t-{t["id"]}" data-id="{t["id"]}" data-cat="{t["categorie"]}"><span>{n}</span>{E(t["metier"])}</a></li>')
    incl = " + ".join([g["nom"]] + [OPT[o]["nom"] for o in t["inclus"]])
    opts = "".join(f'<li title="{E(OPT[o]["desc"])}"><span>{E(OPT[o]["nom"])}</span><b>{prix(OPT[o]["prix"], OPT[o].get("des"))}</b>{barre(OPT[o]["prix"], OPT[o]["regulier"])}</li>' for o in t["recommandees"])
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
    <div class="chap-price"><span>Design du site dès</span>{solde(p, r)}<small>{E(incl)} · avant taxes</small></div>
    <div class="chap-ctas"><a class="btn" href="#demarrer" data-pick="{t["id"]}">Choisir ce template</a><button type="button" class="btn btn-o" data-voir="{t["id"]}">Aperçu plein écran</button></div>
  </div>
</article>''')

# ---------------------------------------------------------------- boutiques
bout = []
for k, t in enumerate(shops):
    p, r = tpl_prix(t)
    feats = "".join(f"<li>{CHK}{E(s)}</li>" for s in t["sections"])
    tag = "Dropshipping" if t["apercu"]["mise"] == "dropship" else "Commerce local"
    bout.append(f'''<div class="panel p-shop" data-id="{t["id"]}">
  <div class="shop-card">
    <span class="shop-tag">{tag}</span>
    <h3>{E(t["type"])}</h3>
    <p class="shop-hook">{E(t["accroche"])}</p>
    <p>{E(t["texte"])}</p>
    <ul class="shop-feats">{feats}</ul>
    <div class="shop-foot"><div class="chap-price"><span>Boutique dès</span>{solde(p, r)}<small>{E(GAM[t["gamme"]]["nom"])} + Boutique en ligne</small></div>
    <div class="chap-ctas"><a class="btn btn-light" href="#demarrer" data-pick="{t["id"]}">Choisir</a><button type="button" class="btn btn-ghost" data-voir="{t["id"]}">Aperçu</button></div></div>
  </div>
  <div class="shop-stage" aria-hidden="true"><div class="frame frame-d"><div class="bar"><i></i><i></i><i></i><span class="url">{slug_url(t["apercu"]["marque"])}</span></div><div class="vp" data-tpl="{t["id"]}" data-dev="d"></div></div></div>
</div>''')
    if k == 0:
        bout.append(f'''<div class="panel p-phones" data-id="{t["id"]}" aria-hidden="true">
  <div class="phones">{"".join(f'<figure><div class="frame frame-p"><div class="vp" data-tpl="{t["id"]}" data-dev="p" data-cible="{off}"></div></div><figcaption>{cap}</figcaption></figure>' for off, cap in ((".bundles", "Offres groupées"), (".express", "Paiement en deux touches"), (".ugc", "Avis avec photos")))}</div>
</div>''')

# ---------------------------------------------------------------- forfaits à cartes (marque, mise en ligne)
def tiers(liste, attr, pop_id):
    out = []
    for f in liste:
        pop = f["id"] == pop_id or f.get("pop")
        out.append(f'''<article class="tier{" pop" if pop else ""}">{'<span class="tier-pop">Le plus choisi</span>' if pop else ""}
  <h3>{E(f["nom"])}</h3>{solde(f["prix"], f["regulier"], cls="px tier-px")}<span class="tier-d">{E(f["delai"])}</span>
  <p>{E(f["texte"])}</p><ul>{"".join(f"<li>{CHK}{E(x)}</li>" for x in f["inclus"])}</ul>
  <button type="button" class="btn{"" if pop else " btn-o"}" {attr}="{f["id"]}">Commander · {prix(f["prix"])}</button>
</article>''')
    return "".join(out)

fm = tiers(cat["createur_marque"]["forfaits"], "data-marque", "logo")
mel = tiers(cat["mise_en_ligne"]["forfaits"], "data-mel", "")

# ---------------------------------------------------------------- prix
gm = []
for g in cat["gammes"]:
    pop = g["id"] == "minimaliste"
    gm.append(f'''<article class="gamme{" pop" if pop else ""}" data-rv="up">
  <h3>{E(g["nom"])}</h3>{solde(g["prix"], g["regulier"], g.get("plus"), "px g-px", "+" if g.get("plus") else "")}
  {"" if TERMINE else f'<span class="g-l">Prix de lancement jusqu&#39;au {E(SOLDE["fin_texte"])}</span>'}
  <p>{E(g["pour"])}</p><ul>{"".join(f"<li>{CHK}{E(x)}</li>" for x in g["inclus"])}</ul>
  <span class="g-d">{E(g["delai"])} · {g["corrections"]} ronde{"s" if g["corrections"] > 1 else ""} de corrections · mise en ligne en sus</span>
  <a class="btn{"" if pop else " btn-o"}" href="#demarrer" data-gamme="{g["id"]}">Choisir {E(g["nom"])}</a>
</article>''')

def mens(o):
    return f" + {o['mensuel']}{NB}$/mois" if o.get("mensuel") else ""

ol = []
for grp in cat["options"]:
    ol.append(f'<div class="ol-g"><h4>{E(grp["groupe"])}</h4><ul>' + "".join(
        f'<li><span>{E(o["nom"])}<small>{E(o["desc"])}</small></span><span class="ol-p">{barre(o["prix"], o["regulier"])}<b>{prix(o["prix"], o.get("des"))}{mens(o)}</b></span></li>' for o in grp["items"]) + "</ul></div>")

fo = '<ul class="plans">' + "".join(f'<li><div><b>{E(p["nom"])}</b><span>{E(p["texte"])}</span></div><strong>{f'<s>{p["regulier"]}{NB}$</s>' if p["regulier"] > p["prix"] else ""}{p["prix"]}{NB}$<small>/mois</small></strong></li>' for p in cat["forfaits"]) + "</ul>"
mo = '<ul class="plans">' + "".join(f'<li><div><b>{E(p["nom"])}</b><span>{E(p["delai"])} · {E(p["texte"])}</span></div><strong>{f'<s>{p["regulier"]}{NB}$</s>' if p["regulier"] > p["prix"] else ""}{p["prix"]}{NB}$</strong></li>' for p in cat["mise_en_ligne"]["forfaits"]) + "</ul>"

refs = "".join(f'<label class="cfg-f ref-f"><span class="sr">Référence {i}</span><b>{i}</b><input type="url" name="ref{i}" inputmode="url" placeholder="https://un-site-que-jaime.com"></label>' for i in (1, 2, 3))

catjson = json.dumps(cat, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")

R = {
    "MARQUEE": mq(metiers), "MARQUEE2": mq(types),
    "RAIL": "".join(rail), "CHAPITRES": "\n".join(chaps), "BOUTIQUES": "\n".join(bout),
    "FORFAITS_MARQUE": fm, "MISE_EN_LIGNE": mel, "MEL_TEXTE": E(cat["mise_en_ligne"]["texte"]), "MEL_AVERT": E(cat["mise_en_ligne"]["avertissement"]),
    "GAMMES": "".join(gm), "OPTIONS": '<div class="ol">' + "".join(ol) + "</div>", "FORFAITS": fo, "MEL_LISTE": mo, "REFS": refs,
    "CATALOGUE": catjson, "N_TEMPLATES": str(len(cat["templates"])), "N_SHOW": f"{len(show):02d}",
    "MAX_OFF": f"{MAX_OFF}{NB}%", "SOLDE_FIN": E(SOLDE["fin_texte"]), "SOLDE_TEXTE": E(SOLDE["texte"]),
    "DES_MIN": prix(ESS["prix"]), "DES_MIN_REG": prix(ESS["regulier"]),
    "HEB_MOIS": prix(next(f["prix"] for f in cat["forfaits"] if f["id"] == "hebergement")), "MEL_MIN": prix(min(f["prix"] for f in cat["mise_en_ligne"]["forfaits"])),
    "KIT_MIN": prix(min(f["prix"] for f in cat["createur_marque"]["forfaits"])),
    "COURRIEL": E(cat["contact"]["courriel"]),
    "BUILD": time.strftime("%y%m%d%H%M"),
}
# Entreprise : coordonnées légales (pied de page, pages légales, données structurées)
ENT, CON = cat["entreprise"], cat["contact"]
ADRESSE = f'{ENT["adresse"]}, {ENT["ville"]} ({ENT["province"]}) {ENT["code_postal"]}'
R.update({"NOM": E(ENT["nom_commercial"]), "RAISON": E(ENT["raison_sociale"]), "NEQ": E(ENT["neq"]), "ADRESSE_COMPLETE": E(ADRESSE),
          "RUE": E(ENT["adresse"]), "VILLE": E(ENT["ville"]), "PROV": E(ENT["province_code"]), "CP": E(ENT["code_postal"]),
          "TEL": E(CON["telephone"]), "TEL_LIEN": E(CON["telephone_lien"]), "RESPONSABLE": E(ENT["responsable_rp"])})
_ep = cat["contact"].get("endpoint") or ""
ENDPOINT_CSP = (" " + re.match(r"https://[^/]+", _ep).group(0)) if re.match(r"https://[^/\s]+", _ep) else ""
# Statistiques sans témoins (Cloudflare Web Analytics) : jeton public, ajouté seulement s'il est configuré
STATS_JETON = ((cat.get("statistiques") or {}).get("jeton_public") or "").strip()
if STATS_JETON and not re.fullmatch(r"[a-f0-9]{32}", STATS_JETON): raise SystemExit("Jeton de statistiques invalide")
R["STATS"] = (f'<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon=\'{{"token": "{STATS_JETON}"}}\'></script>' if STATS_JETON else "")
STATS_CSP = (" https://static.cloudflareinsights.com", " https://cloudflareinsights.com") if STATS_JETON else ("", "")
# Politique de sécurité du contenu : seuls nos scripts, et le petit script en ligne par son empreinte
inline = [m for m in re.findall(r"<script>(.*?)</script>", src, re.S)]
hashes = " ".join("'sha256-" + base64.b64encode(hashlib.sha256(x.encode("utf-8")).digest()).decode() + "'" for x in inline)
R["CSP"] = ("default-src 'self'; script-src 'self'" + STATS_CSP[0] + " " + hashes + "; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://images.unsplash.com; "
            "font-src 'self'; connect-src 'self' https://rdap.ca.fury.ca https://rdap.verisign.com" + ENDPOINT_CSP + STATS_CSP[1] + "; base-uri 'self'; form-action 'self'; "
            "object-src 'none'; frame-src 'none'; manifest-src 'self'; upgrade-insecure-requests")
out = src
for k, v in R.items():
    out = out.replace("{{" + k + "}}", v)
left = re.findall(r"\{\{[A-Z_0-9]+\}\}", out)
assert not left, left
(ROOT / "index.html").write_text(out, encoding="utf-8")

# Pages légales : src/legal/<page>.html dans le gabarit commun
gab = (ROOT / "src/legal/_gabarit.html").read_text(encoding="utf-8")
delais = "<ul>" + "".join(f'<li><b>{E(g["nom"])}</b> : {E(g["delai"])}, {g["corrections"]} ronde{"s" if g["corrections"] > 1 else ""} de corrections incluse{"s" if g["corrections"] > 1 else ""}.</li>' for g in cat["gammes"]) + "</ul>"
PAGES = {
    "confidentialite": ("Politique de confidentialité", "Renseignements personnels",
                        "Quels renseignements LMS Digital recueille, pourquoi, avec qui ils sont partagés et comment exercer vos droits (Loi 25)."),
    "conditions": ("Conditions de service et de vente", "Conditions",
                   "Prix, dépôt, délais, corrections, abonnements, propriété des fichiers, annulation et garantie des services de LMS Digital."),
}
for nom, (titre, sur, desc) in PAGES.items():
    page = prive(phase(gab.replace("{{CONTENU}}", (ROOT / f"src/legal/{nom}.html").read_text(encoding="utf-8"))))
    L = {**R, "TITRE": E(titre), "SURTITRE": E(sur), "DESCRIPTION": E(desc), "FICHIER": f"{nom}.html", "MAJ": E(ENT["legal_maj_texte"]),
         "GAMMES_DELAIS": delais, "ACTIF_CONFIDENTIALITE": ' aria-current="page"' if nom == "confidentialite" else "",
         "ACTIF_CONDITIONS": ' aria-current="page"' if nom == "conditions" else ""}
    for k, v in L.items():
        page = page.replace("{{" + k + "}}", v)
    reste = re.findall(r"\{\{[A-Z_0-9]+\}\}", page)
    assert not reste, (nom, reste)
    (ROOT / f"{nom}.html").write_text(page, encoding="utf-8")
    print(f"{nom}.html :", len(page), "octets")
print("index.html :", len(out), "octets ·", len(show), "templates métier ·", len(shops), "boutiques · rabais max", MAX_OFF, "%")

# ---------------------------------------------------------------- robots.txt et sitemap.xml
BASE = "https://lmsdigital.ca/"
pages = [("", "1.0"), ("confidentialite.html", "0.3"), ("conditions.html", "0.3")]
(ROOT / "sitemap.xml").write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + "".join(f"  <url><loc>{BASE}{u}</loc><lastmod>{AUJ}</lastmod><priority>{pr}</priority></url>\n" for u, pr in pages)
    + "</urlset>\n", encoding="utf-8")
(ROOT / "robots.txt").write_text("User-agent: *\nAllow: /\n\nSitemap: " + BASE + "sitemap.xml\n", encoding="utf-8")
print("robots.txt et sitemap.xml ·", "site indexable" if INDEXABLE else "noindex gardé (indexable: false)")
