#!/usr/bin/env python3
"""Génère le site (plusieurs pages courtes) à partir de src/ et de data/catalogue.json.
Usage : python3 tools/build.py

- src/gabarit.html : gabarit commun (en-tête, navigation, menu cellulaire, pied de page).
- src/pages/<cle>.html : une page = un en-tête <!--page … --> (titre, description, H1, sous-titre, scripts…)
  puis son contenu. La page est écrite dans <chemin>index.html (URL propres pour GitHub Pages).
- src/pages/_faq.html : toutes les questions, chacune liée aux pages où elle s'affiche ; la page /faq/ les reprend toutes.
- src/legal/<page>.html : pages légales, dans le même gabarit, sans script.
Chaque prix du catalogue a un prix de lancement (« prix ») et un prix régulier (« regulier »)."""
import json, html, re, time, pathlib, hashlib, base64

ROOT = pathlib.Path(__file__).resolve().parent.parent
cat = json.loads((ROOT / "data/catalogue.json").read_text(encoding="utf-8"))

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
# « indexable » : false tant que le site n'est pas lancé publiquement (balise noindex gardée sur toutes les pages).
INDEXABLE = bool(cat.get("indexable"))
def prive(texte):
    if INDEXABLE:
        return re.sub(r"<!--prive-->.*?<!--/prive-->", "", texte, flags=re.S)
    return re.sub(r"<!--/?prive-->", "", texte)

E = lambda s: html.escape(str(s), quote=True)
NB = "\u00a0"     # espace insécable (écrite en échappement : un éditeur ne peut plus la changer en espace ordinaire)
RR = "{{R}}"          # racine relative de la page (« » à la racine, « ../ » dans un dossier) : remplacée au rendu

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
FMQ = {f["id"]: f for f in cat["createur_marque"]["forfaits"]}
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
FLECHE = '<svg class="ar" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>'

show = [t for t in cat["templates"] if not t.get("vedette")]
shops = [t for t in cat["templates"] if t.get("vedette")]

# rabais maximal affiché (« jusqu'à −X % »)
tous = [(g["prix"], g["regulier"]) for g in cat["gammes"]] + [(o["prix"], o["regulier"]) for o in OPT.values()] \
     + [(f["prix"], f["regulier"]) for f in cat["forfaits"]] + [(f["prix"], f["regulier"]) for f in cat["createur_marque"]["forfaits"]] \
     + [(f["prix"], f["regulier"]) for f in cat["mise_en_ligne"]["forfaits"]]
MAX_OFF = max(pct(p, r) for p, r in tous)
ESS = GAM["essentiel"]

# ---------------------------------------------------------------- emblèmes (un dessin par sujet, en code)
# Repris sur les cartes de l'accueil, dans le menu, en tête de page et dans « Étape suivante ».
EMB = {
    "accueil": '<rect class="k" x="4" y="4" width="56" height="56" rx="14"/><g transform="translate(7.5 8.5) scale(.5)"><path class="p" d="M19 10h16a9 9 0 0 1 9 9v33h33a9 9 0 0 1 9 9v16a9 9 0 0 1-9 9H19a9 9 0 0 1-9-9V19a9 9 0 0 1 9-9z"/><rect class="s" x="54" y="8" width="34" height="34" rx="9"/></g>',
    "sites": '<rect class="k" x="4" y="8" width="56" height="48" rx="9"/><circle class="p" cx="12" cy="15.5" r="2.2"/><circle class="p o5" cx="18.5" cy="15.5" r="2.2"/><circle class="p o5" cx="25" cy="15.5" r="2.2"/>'
             '<svg x="9" y="22" width="46" height="29" viewBox="0 0 46 29"><rect class="p" width="46" height="29" rx="3"/><g class="mv"><rect class="k" x="5" y="5" width="23" height="4.5" rx="2.2"/><rect class="k o3" x="5" y="12.5" width="33" height="3" rx="1.5"/><rect class="k o3" x="5" y="17.5" width="26" height="3" rx="1.5"/><rect class="s" x="5" y="23" width="15" height="6" rx="3"/><rect class="k o3" x="5" y="33" width="36" height="14" rx="2"/></g></svg>',
    "boutique": '<path class="ln" d="M23 24v-5a9 9 0 0 1 18 0v5" fill="none" stroke-width="4.5" stroke-linecap="round"/><path class="k" d="M10 24h44l-3.6 31.2a4 4 0 0 1-4 3.5H17.6a4 4 0 0 1-4-3.5z"/>'
                '<g class="mv"><path class="s" d="M35 33h17a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H35l-6.5-7.5z"/><circle class="k" cx="34.5" cy="40.5" r="2.2"/></g>',
    "marque": '<rect class="k" x="5" y="5" width="36" height="36" rx="11"/><circle class="p mv2" cx="23" cy="23" r="7.5"/><rect class="s mv" x="31" y="31" width="28" height="28" rx="8"/>',
    "mise-en-ligne": '<path class="ln mv" d="M24.5 24v-6.5a7.5 7.5 0 0 1 15 0V24" fill="none" stroke-width="4.5" stroke-linecap="round"/><rect class="k" x="17" y="22" width="30" height="21" rx="5.5"/><circle class="s" cx="32" cy="32.5" r="3.2"/>'
                     '<rect class="k" x="4" y="47" width="56" height="13" rx="6.5"/><circle class="s mv2" cx="12.5" cy="53.5" r="3"/><rect class="p" x="20" y="52" width="32" height="3" rx="1.5"/>',
    "forfaits": '<rect class="k" x="5" y="10" width="54" height="48" rx="9"/><rect class="k" x="16" y="4" width="6" height="12" rx="3"/><rect class="k" x="42" y="4" width="6" height="12" rx="3"/>'
                '<g class="p o4">' + "".join(f'<rect x="{x}" y="{y}" width="8" height="7" rx="2"/>' for y in (24, 34, 44) for x in (11, 22, 33, 44)) + '</g>'
                '<rect class="s mv" x="11" y="24" width="8" height="7" rx="2"/>',
    "soumission": '<path class="k" d="M12 5h40v54l-6.67-4.2-6.66 4.2-6.67-4.2-6.67 4.2-6.66-4.2L12 59z"/><rect class="p o5" x="19" y="14" width="26" height="3.2" rx="1.6"/><rect class="p o5" x="19" y="21" width="18" height="3.2" rx="1.6"/><rect class="p o5" x="19" y="28" width="22" height="3.2" rx="1.6"/>'
                  '<rect class="s mv" x="19" y="37" width="26" height="8.5" rx="2.8"/>',
    "realisations": '<rect class="k o4 mv2" x="18" y="5" width="41" height="31" rx="6"/><g class="mv"><rect class="k" x="5" y="20" width="45" height="37" rx="7"/><rect class="p" x="10" y="25" width="35" height="23" rx="3"/><path class="s" d="M12 46l9-10 6 6 5-4 11 8z"/><circle class="s" cx="37" cy="31.5" r="3"/></g>',
    "faq": '<path class="k" d="M14 7h36a10 10 0 0 1 10 10v21a10 10 0 0 1-10 10H31l-12 9.5V48h-5A10 10 0 0 1 4 38V17A10 10 0 0 1 14 7z"/><g class="mv"><path class="lp" d="M26 21.5a6 6 0 1 1 8.7 5.4c-1.8.9-2.7 2.1-2.7 4v1.3" fill="none" stroke-width="4.2" stroke-linecap="round"/><circle class="s" cx="32" cy="39" r="2.9"/></g>',
}
def emb(cle, cls="", vt=False):
    return (f'<svg class="emb emb-{cle}{" " + cls if cls else ""}{" vt-" + cle if vt else ""}" viewBox="0 0 64 64" aria-hidden="true" focusable="false">'
            f'{EMB.get(cle, EMB["accueil"])}</svg>')

# ---------------------------------------------------------------- vitrine des modèles (une fiche à la fois)
rail, chaps = [], []
for i, t in enumerate(show):
    g = GAM[t["gamme"]]
    p, r = tpl_prix(t)
    on = i == 0
    rail.append(f'<li><a href="#t-{t["id"]}" data-id="{t["id"]}" data-cat="{t["categorie"]}" aria-controls="t-{t["id"]}"{" class=\"on\" aria-current=\"true\"" if on else ""}>'
                f'<span class="rl-m">{E(t["metier"])}</span><span class="rl-p">{prix(p, True)}</span></a></li>')
    incl = " + ".join([g["nom"]] + [OPT[o]["nom"] for o in t["inclus"]])
    opts = "".join(f'<li title="{E(OPT[o]["desc"])}"><span>{E(OPT[o]["nom"])}</span><b>{prix(OPT[o]["prix"], OPT[o].get("des"))}</b>{barre(OPT[o]["prix"], OPT[o]["regulier"])}</li>' for o in t["recommandees"])
    chaps.append(f'''<article class="chap{" on" if on else ""}" id="t-{t["id"]}" data-id="{t["id"]}" data-cat="{t["categorie"]}" data-url="{slug_url(t["apercu"]["marque"])}">
  <div class="chap-top"><span class="chap-type">{E(t["type"])}</span></div>
  <h3 class="chap-m">{E(t["metier"])}</h3>
  <p class="chap-hook">{E(t["accroche"])}</p>
  <p class="chap-txt">{E(t["texte"])}</p>
  <div class="chap-mob" aria-hidden="true" data-nosnippet></div>
  <div class="chap-cols">
    <div><h4>Sections incluses</h4><ul class="secs">{"".join(f"<li>{E(s)}</li>" for s in t["sections"])}</ul></div>
    <div><h4>Optimisé pour</h4><ul class="goals">{"".join(f"<li>{CHK}{E(s)}</li>" for s in t["objectifs"])}</ul></div>
  </div>
  <div class="chap-opts"><h4>Options recommandées</h4><ul>{opts}</ul></div>
  <div class="chap-foot">
    <div class="chap-price"><span>Design du site dès</span>{solde(p, r)}<small>{E(incl)} · avant taxes</small></div>
    <div class="chap-ctas"><a class="btn" href="{RR}soumission/?modele={t["id"]}" data-pick="{t["id"]}">Choisir ce modèle</a><button type="button" class="btn btn-o" data-voir="{t["id"]}">Aperçu plein écran</button></div>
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
    <div class="chap-ctas"><a class="btn btn-light" href="{RR}soumission/?modele={t["id"]}" data-pick="{t["id"]}">Choisir</a><button type="button" class="btn btn-ghost" data-voir="{t["id"]}">Aperçu</button></div></div>
  </div>
  <div class="shop-stage" aria-hidden="true" data-nosnippet><div class="frame frame-d"><div class="bar"><i></i><i></i><i></i><span class="url">{slug_url(t["apercu"]["marque"])}</span></div><div class="vp" data-tpl="{t["id"]}" data-dev="d"></div></div></div>
</div>''')
    if k == 0:
        bout.append(f'''<div class="panel p-phones" data-id="{t["id"]}" aria-hidden="true" data-nosnippet>
  <div class="phones" tabindex="-1">{"".join(f'<figure><div class="frame frame-p"><div class="vp" data-tpl="{t["id"]}" data-dev="p" data-cible="{off}"></div></div><figcaption>{cap}</figcaption></figure>' for off, cap in ((".bundles", "Offres groupées"), (".express", "Paiement en deux touches"), (".ugc", "Avis avec photos")))}</div>
</div>''')

# ---------------------------------------------------------------- forfaits à cartes (marque, mise en ligne)
# Sur leur page, « Commander » mène à /soumission/ avec le forfait déjà choisi ; sur /soumission/, site.js le choisit sur place.
def tiers(liste, attr, param, pop_id):
    out = []
    for f in liste:
        pop = f["id"] == pop_id or f.get("pop")
        out.append(f'''<article class="tier{" pop" if pop else ""}">{'<span class="tier-pop">Recommandé</span>' if pop else ""}
  <h3>{E(f["nom"])}</h3>{solde(f["prix"], f["regulier"], cls="px tier-px")}<span class="tier-d">{E(f["delai"])}</span>
  <p>{E(f["texte"])}</p><ul>{"".join(f"<li>{CHK}{E(x)}</li>" for x in f["inclus"])}</ul>
  <a class="btn{"" if pop else " btn-o"}" href="{RR}soumission/?{param}={f["id"]}" {attr}="{f["id"]}">Commander · {prix(f["prix"])}</a>
</article>''')
    return "".join(out)

fm = tiers(cat["createur_marque"]["forfaits"], "data-marque", "marque", "logo")
mel = tiers(cat["mise_en_ligne"]["forfaits"], "data-mel", "mel", "")

# ---------------------------------------------------------------- prix
gm = []
for g in cat["gammes"]:
    pop = g["id"] == "minimaliste"
    gm.append(f'''<article class="gamme{" pop" if pop else ""}">
  <h3>{E(g["nom"])}</h3>{solde(g["prix"], g["regulier"], g.get("plus"), "px g-px")}
  {"" if TERMINE else f'<span class="g-l">Prix de lancement jusqu&#39;au {E(SOLDE["fin_texte"])}</span>'}
  <p>{E(g["pour"])}</p><ul>{"".join(f"<li>{CHK}{E(x)}</li>" for x in g["inclus"])}</ul>
  <span class="g-d">{E(g["delai"])} · {g["corrections"]} ronde{"s" if g["corrections"] > 1 else ""} de corrections · mise en ligne en sus</span>
  <a class="btn{"" if pop else " btn-o"}" href="{RR}soumission/?gamme={g["id"]}" data-gamme="{g["id"]}">Choisir {E(g["nom"])}</a>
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

# ---------------------------------------------------------------- forfaits mensuels (page /forfaits/)
GROUPES_FORFAITS = [("g-en-ligne", "Garder votre site en ligne", "Hébergement, courriel et petites modifications.", ("hebergement", "courriel", "tranquillite")),
                    ("g-clients", "Attirer plus de clients", "Référencement local et réseaux sociaux, faits pour vous chaque mois.", ("seo", "reseaux", "croissance"))]
PLF = {p["id"]: p for p in cat["forfaits"]}
def forfaits_cartes():
    out = []
    for ancre, titre, sous, ids in GROUPES_FORFAITS:
        cartes = []
        for i in ids:
            p = PLF.get(i)
            if not p: continue
            reco = i == "hebergement"
            cartes.append(f'''<article class="fm{" fm-reco" if reco else ""}">{'<span class="tier-pop">Recommandé</span>' if reco else ""}
  <h3>{E(p["nom"])}</h3>{solde(p["prix"], p["regulier"], cls="px tier-px", suf="/mois")}
  <p>{E(p["texte"])}</p>
  <a class="btn{"" if reco else " btn-o"}" href="{RR}soumission/?forfait={p["id"]}">Ajouter à mon projet</a>
</article>''')
        out.append(f'<div class="fm-g" id="{ancre}"><h2 class="pg-h2">{E(titre)}</h2><p class="fm-sous">{E(sous)}</p><div class="fm-l">{"".join(cartes)}</div></div>')
    return "".join(out)

catjson = json.dumps(cat, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")

ENT, CON = cat["entreprise"], cat["contact"]
ADRESSE = f'{ENT["adresse"]}, {ENT["ville"]} ({ENT["province"]}) {ENT["code_postal"]}'
MEL_MIN_F = min(cat["mise_en_ligne"]["forfaits"], key=lambda f: f["prix"])
PL_MIN = min(cat["forfaits"], key=lambda f: f["prix"])
SHOP_MIN = min((tpl_prix(t) for t in shops), key=lambda x: x[0])
KIT = FMQ["kit"]

R = {
    "RAIL": "".join(rail), "CHAPITRES": "\n".join(chaps), "BOUTIQUES": "\n".join(bout),
    "FORFAITS_MARQUE": fm, "MISE_EN_LIGNE": mel, "MEL_TEXTE": E(cat["mise_en_ligne"]["texte"]), "MEL_AVERT": E(cat["mise_en_ligne"]["avertissement"]),
    "GAMMES": "".join(gm), "OPTIONS": '<div class="ol">' + "".join(ol) + "</div>", "FORFAITS": fo, "MEL_LISTE": mo, "REFS": refs,
    "FORFAITS_CARTES": forfaits_cartes(),
    "N_TEMPLATES": str(len(cat["templates"])), "N_SHOW": str(len(show)),
    "MAX_OFF": f"{MAX_OFF}{NB}%", "SOLDE_FIN": E(SOLDE["fin_texte"]), "SOLDE_TEXTE": E(SOLDE["texte"]),
    "DES_MIN": prix(ESS["prix"]), "DES_MIN_REG": prix(ESS["regulier"]),
    "PRIX_MINI": prix(GAM["minimaliste"]["prix"]), "PRIX_HAUT": prix(GAM["haut"]["prix"]),
    "DELAI_ESS": E(ESS["delai"]), "DELAI_MINI": E(GAM["minimaliste"]["delai"]), "DELAI_HAUT": E(GAM["haut"]["delai"]),
    "MEL_DELAIS": E(", ".join(f'{f["nom"].replace("Mise en ligne ", "")} {f["delai"].replace("En ligne ", "")}' for f in cat["mise_en_ligne"]["forfaits"])),
    "HEB_MOIS": prix(PLF["hebergement"]["prix"]), "MEL_MIN": prix(MEL_MIN_F["prix"]), "PL_MIN": prix(PL_MIN["prix"]), "SHOP_MIN": prix(SHOP_MIN[0]),
    "KIT_MIN": prix(min(f["prix"] for f in cat["createur_marque"]["forfaits"])),
    "PRIX_ACCUEIL": solde(ESS["prix"], ESS["regulier"], True),
    "COURRIEL": E(CON["courriel"]),
    "BUILD": time.strftime("%y%m%d%H%M"),
}
# Entreprise : coordonnées légales (pied de page, pages légales, données structurées)
R.update({"NOM": E(ENT["nom_commercial"]), "RAISON": E(ENT["raison_sociale"]), "NEQ": E(ENT["neq"]), "ADRESSE_COMPLETE": E(ADRESSE),
          "RUE": E(ENT["adresse"]), "VILLE": E(ENT["ville"]), "PROV": E(ENT["province_code"]), "CP": E(ENT["code_postal"]),
          "TEL": E(CON["telephone"]), "TEL_LIEN": E(CON["telephone_lien"]), "RESPONSABLE": E(ENT["responsable_rp"])})
_ep = CON.get("endpoint") or ""
ENDPOINT_CSP = (" " + re.match(r"https://[^/]+", _ep).group(0)) if re.match(r"https://[^/\s]+", _ep) else ""
# Statistiques sans témoins (Cloudflare Web Analytics) : jeton public, ajouté seulement s'il est configuré
STATS_JETON = ((cat.get("statistiques") or {}).get("jeton_public") or "").strip()
if STATS_JETON and not re.fullmatch(r"[a-f0-9]{32}", STATS_JETON): raise SystemExit("Jeton de statistiques invalide")
R["STATS"] = (f'<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon=\'{{"token": "{STATS_JETON}"}}\'></script>' if STATS_JETON else "")
STATS_CSP = (" https://static.cloudflareinsights.com", " https://cloudflareinsights.com") if STATS_JETON else ("", "")

def remplacer(texte, valeurs):
    for k, v in valeurs.items():
        texte = texte.replace("{{" + k + "}}", v)
    return texte

def empreintes(page):
    """Empreintes sha256 des petits scripts en ligne (les blocs JSON ne s'exécutent pas : la CSP ne les vise pas)."""
    return " ".join("'sha256-" + base64.b64encode(hashlib.sha256(x.encode("utf-8")).digest()).decode() + "'"
                    for x in re.findall(r"<script>(.*?)</script>", page, re.S))

def csp_site(page):
    return ("default-src 'self'; script-src 'self'" + STATS_CSP[0] + " " + empreintes(page) + "; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://images.unsplash.com; "
            "font-src 'self'; connect-src 'self' https://rdap.ca.fury.ca https://rdap.verisign.com" + ENDPOINT_CSP + STATS_CSP[1] + "; base-uri 'self'; form-action 'self'; "
            "object-src 'none'; frame-src 'none'; manifest-src 'self'; upgrade-insecure-requests")

def csp_legal(page):
    # pages légales : lecture seulement, aucun script sauf la petite ligne du gabarit (classe « js »)
    return ("default-src 'self'; script-src " + empreintes(page) + "; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; "
            "base-uri 'self'; form-action 'none'; object-src 'none'; frame-src 'none'; upgrade-insecure-requests")

# ---------------------------------------------------------------- pages : lecture des en-têtes
def lire_page(f):
    brut = f.read_text(encoding="utf-8")
    m = re.match(r"\s*<!--page\n(.*?)\n-->\n?", brut, re.S)
    assert m, f"{f.name} : en-tête <!--page … --> manquant"
    meta = {}
    for ligne in m.group(1).splitlines():
        if ":" in ligne and not ligne.startswith(" "):
            k, v = ligne.split(":", 1); meta[k.strip()] = v.strip()
    meta["corps"] = brut[m.end():]
    meta.setdefault("chemin", "")
    return meta

PAGES = {}
for f in sorted((ROOT / "src/pages").glob("*.html")):
    if f.name.startswith("_"): continue
    p = lire_page(f); PAGES[p["cle"]] = p
ORDRE_MENU = ["accueil", "sites", "boutique", "marque", "mise-en-ligne", "forfaits", "realisations", "faq"]
ORDRE_NAV = [c for c in ORDRE_MENU if PAGES[c].get("nav")]
CARTES_ACCUEIL = ["sites", "boutique", "marque", "mise-en-ligne", "forfaits", "soumission"]
for c in ORDRE_MENU + CARTES_ACCUEIL: assert c in PAGES, f"page manquante : {c}"

# prix « dès » de chaque sujet (en-tête de page, cartes de l'accueil)
PRIX_PAGE = {
    "sites": ("Design du site", ESS["prix"], ESS["regulier"], ""),
    "boutique": ("Boutique complète", SHOP_MIN[0], SHOP_MIN[1], ""),
    "marque": ("Fichiers de votre logo", KIT["prix"], KIT["regulier"], ""),
    "mise-en-ligne": ("Mise en ligne", MEL_MIN_F["prix"], MEL_MIN_F["regulier"], ""),
    # « dès » des forfaits : l'hébergement, le minimum pour garder un site en ligne (le Courriel pro seul ne le garde pas en ligne)
    "forfaits": ("Hébergement du site", PLF["hebergement"]["prix"], PLF["hebergement"]["regulier"], "/mois"),
}
def prix_sujet(cle):
    return PRIX_PAGE.get(cle) or PRIX_PAGE["sites"]

# ---------------------------------------------------------------- foire aux questions
FAQ_SRC = prive(phase((ROOT / "src/pages/_faq.html").read_text(encoding="utf-8")))
FAQ_GROUPES = []
for m in re.finditer(r"<!--\s*groupe\s*:\s*(.*?)\s*-->(.*?)(?=<!--\s*groupe\s*:|\Z)", FAQ_SRC, re.S):
    items = [(set(pg.split()), d) for pg, d in re.findall(r'<details data-pages="([^"]*)">(.*?</details>)', m.group(2), re.S)]
    FAQ_GROUPES.append((m.group(1), items))
def faq_items(cle):
    return "".join(f"<details>{d}" for _, items in FAQ_GROUPES for pgs, d in items if cle in pgs)
def faq_bloc(p):
    items = faq_items(p["cle"])
    if not items: return ""
    return f'''<section class="faq pg-faq" id="questions" aria-labelledby="questions-t">
  <div class="wrap">
    <div class="pg-sh"><h2 class="pg-h2" id="questions-t">{E(p.get("faq_titre") or "Vos questions")}</h2><a class="pg-lien" href="{RR}faq/">Toutes les questions</a></div>
    <div class="faq-l">{items}</div>
  </div>
</section>'''
def faq_tout():
    out = []
    for i, (titre, items) in enumerate(FAQ_GROUPES, 1):
        out.append(f'<section class="faq pg-faq-g" id="g{i}" aria-labelledby="g{i}-t"><div class="wrap"><h2 class="pg-h2" id="g{i}-t">{E(titre)}</h2>'
                   f'<div class="faq-l">{"".join(f"<details>{d}" for _, d in items)}</div></div></section>')
    return "".join(out)
FAQ_SUJETS = " ; ".join(f"g{i}={t}" for i, (t, _) in enumerate(FAQ_GROUPES, 1))

# ---------------------------------------------------------------- morceaux communs : en-tête, menu, page, suite, pied
LOGO = ('<svg viewBox="0 0 96 96" aria-hidden="true" focusable="false"><rect width="96" height="96" rx="22" fill="#14161A"/><g transform="translate(12 12) scale(0.75)">'
        '<path d="M19 10h16a9 9 0 0 1 9 9v33h33a9 9 0 0 1 9 9v16a9 9 0 0 1-9 9H19a9 9 0 0 1-9-9V19a9 9 0 0 1 9-9z" fill="#F6F3EC"/><rect x="54" y="8" width="34" height="34" rx="9" fill="#FF5B23"/></g></svg>')

def lien(cle):
    return RR + PAGES[cle]["chemin"] if PAGES[cle]["chemin"] else "{{ACCUEIL}}"

def entete(p):
    cle = p["cle"]
    liens = "".join(f'<a href="{lien(c)}"{" aria-current=\"page\"" if c == cle else ""}>{E(PAGES[c]["nav"])}{"<span class=\"pg-u\" aria-hidden=\"true\"></span>" if c == cle else ""}</a>' for c in ORDRE_NAV)
    ici = cle == "soumission"
    promo = (f'<!--lancement--><a class="pg-promo" href="{RR}soumission/#prix" data-fin="{SOLDE["fin"]}"><span class="pg-promo-l">Prix de lancement : jusqu\'à −{MAX_OFF}{NB}%</span><span class="pg-promo-c"><span class="pg-promo-m">Lancement : </span>−{MAX_OFF}{NB}%</span><b class="pg-promo-j"></b></a><!--/lancement-->')
    return f'''<header class="pg-entete">
  <div class="pg-entete-in">
    <a class="pg-logo" href="{{{{ACCUEIL}}}}" aria-label="LMS Digital, accueil"{" aria-current=\"page\"" if cle == "accueil" else ""}>{LOGO}<span>LMS <b>Digital</b></span></a>
    <nav class="pg-nav" aria-label="Principal">{liens}</nav>
    {promo}
    <a class="pg-cta" href="{"#configurateur" if ici else RR + "soumission/"}"{" aria-current=\"page\"" if ici else ""}>Obtenir mon prix</a>
  </div>
</header>'''

def menu(p):
    cle = p["cle"]
    items = []
    for c in ORDRE_MENU:
        q = PAGES[c]; ici = c == cle
        items.append(f'<li><a href="{lien(c)}"{" aria-current=\"page\"" if ici else ""}>{emb(c, "pg-menu-emb")}<span class="pg-menu-tx"><b>{E(q["nom"])}</b><small>{E(q["menu"])}</small></span>{"<em>Vous êtes ici</em>" if ici else ""}</a></li>')
    ici = cle == "soumission"
    cta = f'<a class="pg-menu-cta" href="{"#configurateur" if ici else RR + "soumission/"}">{emb("soumission", "pg-menu-emb")}<span class="pg-menu-tx"><b>Obtenir mon prix</b><small>{E(PAGES["soumission"]["menu"])}</small></span></a>'
    nom_ici = E(p.get("nom_court") or p.get("nav") or p["nom"])
    dock_cta = f'<a class="pg-dock-cta" href="{"#configurateur" if ici else RR + "soumission/"}">{"Composer mon projet" if ici else "Obtenir mon prix"}</a>'
    return f'''<nav class="pg-dock" aria-label="Navigation rapide">
  <button class="pg-dock-menu" type="button" popovertarget="pg-menu" aria-haspopup="dialog"><span class="pg-burger" aria-hidden="true"><i></i><i></i><i></i></span><span class="pg-dock-t"><small>Menu</small><b>{nom_ici}</b></span></button>
  {dock_cta}
</nav>
<div class="pg-menu" id="pg-menu" popover role="dialog" aria-modal="true" aria-labelledby="pg-menu-t">
  <div class="pg-menu-in">
    <div class="pg-menu-h"><p class="pg-menu-titre" id="pg-menu-t">Où voulez-vous aller ?</p><button type="button" class="pg-menu-x" popovertarget="pg-menu" popovertargetaction="hide"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg><span class="sr">Fermer le menu</span></button></div>
    <ul class="pg-menu-l">{"".join(items)}</ul>
    {cta}
    <p class="pg-menu-c"><a href="mailto:{{{{COURRIEL}}}}">{{{{COURRIEL}}}}</a><a href="tel:{{{{TEL_LIEN}}}}">{{{{TEL}}}}</a></p>
  </div>
</div>'''

def tete_page(p):
    cle = p["cle"]
    sujets = [s.split("=", 1) for s in (p.get("sujets") or "").split(" ; ") if "=" in s]
    if cle == "faq": sujets = [s.split("=", 1) for s in FAQ_SUJETS.split(" ; ")]
    suj = ('<nav class="pg-sujets" aria-label="Sur cette page"><p>Sur cette page</p><ul>' + "".join(f'<li><a href="#{a.strip()}">{E(t.strip())}</a></li>' for a, t in sujets) + "</ul></nav>") if sujets else ""
    if cle == "soumission":
        aside = f'''<aside class="pg-ticket pg-ticket-r" aria-label="Avant de commencer">
  <ul><li><b>Le total se met à jour à chaque choix</b><span>Taxes et dépôt affichés avant d'envoyer.</span></li>
  <li><b>Rien à payer avant d'avoir lu votre soumission</b><span>Elle s'affiche dès l'envoi, valide 30 jours.</span></li>
  <li><b>Dépôt payé en ligne</b><span>Paiement sécurisé par Stripe. Projet sur étude : soumission en 24 h.</span></li></ul>
</aside>'''
    else:
        lib, px, rg, suf = prix_sujet(cle)
        aside = f'''<aside class="pg-ticket" aria-label="Prix">
  <span class="pg-ticket-l">{E(lib)}</span>{solde(px, rg, True, "px pg-ticket-px", suf)}
  <span class="pg-ticket-n"><!--lancement-->Prix de lancement jusqu'au {E(SOLDE["fin_texte"])}. <!--/lancement-->Avant taxes.</span>
  <a class="btn pg-ticket-cta" href="{RR}soumission/">Obtenir mon prix</a>
</aside>'''
    return f'''<header class="pg-tp">
  <div class="wrap pg-tp-g">
    <div class="pg-tp-t">
      <div class="pg-tp-fil">{emb(cle, "pg-tp-emb", vt=True)}<nav class="pg-fil" aria-label="Fil d'Ariane"><ol><li><a href="{{{{ACCUEIL}}}}">Accueil</a></li><li><span aria-current="page">{E(p["nom"])}</span></li></ol></nav></div>
      <h1 class="pg-h1">{E(p["h1"])}</h1>
      <p class="pg-sous">{E(p["sous"])}</p>
      {suj}
    </div>
    {aside}
  </div>
</header>'''

def suite(p):
    s = p.get("suite")
    if not s: return ""
    n = PAGES[s]; ici = p["cle"] == "soumission"
    return f'''<section class="pg-suite" aria-label="Étape suivante">
  <div class="wrap pg-suite-g">
    <a class="pg-suite-a" href="{lien(s)}"><span class="pg-suite-k">Étape suivante</span>{emb(s, "pg-suite-emb")}<b>{E(n["nom"])}</b><span class="pg-suite-d">{E(n["menu"])}</span>{FLECHE}</a>
    <a class="pg-suite-go" href="{"#configurateur" if ici else RR + "soumission/"}"><span class="pg-suite-k">{"Revenir au configurateur" if ici else "Prêt à commencer ?"}</span><b>Obtenir mon prix</b><span class="pg-suite-d">Votre total s'affiche en direct. Rien à payer avant d'avoir lu votre soumission.</span>{FLECHE}</a>
  </div>
</section>'''

def pied():
    serv = "".join(f'<li><a href="{lien(c)}">{E(PAGES[c]["nom"])}</a></li>' for c in ("sites", "boutique", "marque", "mise-en-ligne", "forfaits"))
    autres = "".join(f'<li><a href="{lien(c)}">{E(PAGES[c]["nom"])}</a></li>' for c in ("realisations", "faq", "soumission"))
    return f'''<footer class="pg-pied">
  <div class="wrap pg-pied-in">
    <div class="pg-pied-b"><a class="pg-logo" href="{{{{ACCUEIL}}}}" aria-label="LMS Digital, accueil">{LOGO}<span>LMS <b>Digital</b></span></a>
      <p>Agence web à Gatineau, au service des PME de l'Outaouais.</p>
      <p class="pg-zones">Gatineau (Hull, Aylmer, Buckingham, Masson-Angers), Collines-de-l'Outaouais et Ottawa.</p></div>
    <nav class="pg-pied-n" aria-label="Nos services"><p class="pg-pied-t">Nos services</p><ul>{serv}</ul></nav>
    <nav class="pg-pied-n" aria-label="LMS Digital"><p class="pg-pied-t">LMS Digital</p><ul>{autres}<li><a href="{RR}confidentialite.html">Politique de confidentialité</a></li><li><a href="{RR}conditions.html">Conditions de service et de vente</a></li></ul></nav>
    <div class="pg-pied-c"><p class="pg-pied-t">Nous joindre</p><a href="mailto:{{{{COURRIEL}}}}">{{{{COURRIEL}}}}</a><a href="tel:{{{{TEL_LIEN}}}}">{{{{TEL}}}}</a><span>{{{{ADRESSE_COMPLETE}}}}</span></div>
    <small>© 2026 {{{{NOM}}}}, nom utilisé par {{{{RAISON}}}} (NEQ {{{{NEQ}}}}) · Photos des modèles : Unsplash</small>
  </div>
</footer>'''

def cartes_accueil():
    out = []
    for c in CARTES_ACCUEIL:
        q = PAGES[c]
        if c == "soumission":
            px = '<span class="pg-carte-p"><b>Prix en direct</b></span>'
        else:
            lib, p0, r0, suf = PRIX_PAGE[c]
            px = f'<span class="pg-carte-p">{solde(p0, r0, True, "px", suf)}</span>'
        out.append(f'<li><a class="pg-carte{" pg-carte-go" if c == "soumission" else ""}" href="{lien(c)}">{emb(c, "pg-carte-emb", vt=True)}'
                   f'<span class="pg-carte-n">{E(q.get("carte_nom") or q["nom"])}</span><span class="pg-carte-d">{E(q["carte"])}</span>{px}</a></li>')
    return '<ul class="pg-cartes">' + "".join(out) + "</ul>"
R["CARTES"] = cartes_accueil()

# ---------------------------------------------------------------- données structurées (JSON-LD)
# Construites avec json.dumps (jamais html.escape dans un <script>) à partir du catalogue et de la FAQ affichée.
BASE = "https://lmsdigital.ca/"
SITE, ORG_ID = BASE, BASE + "#entreprise"
def _txt(h):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", h))).strip()
def _offre(nom, p, r, url, des=False, mois=False, desc=""):
    spec = {"@type": "UnitPriceSpecification" if mois else "PriceSpecification", "price": p, "priceCurrency": "CAD", "valueAddedTaxIncluded": False}
    if mois: spec.update({"unitCode": "MON", "unitText": "mois"})
    if des: spec["minPrice"] = p
    o = {"@type": "Offer", "name": nom, "price": p, "priceCurrency": "CAD", "priceSpecification": spec,
         "availability": "https://schema.org/InStock", "url": url, "seller": {"@id": ORG_ID}}
    if desc: o["description"] = desc
    if not TERMINE and r and r > p: o["priceValidUntil"] = SOLDE["fin"]
    return o
def _service(nom, desc, url, offres):
    return {"@type": "Service", "@id": url + "#service", "name": nom, "serviceType": nom, "description": desc, "url": url, "provider": {"@id": ORG_ID},
            "areaServed": {"@type": "City", "name": "Gatineau"}, "offers": offres}
ZONES = [{"@type": "City", "name": "Gatineau", "sameAs": "https://fr.wikipedia.org/wiki/Gatineau"}] \
      + [{"@type": "Place", "name": f"{s} (Gatineau)"} for s in ("Hull", "Aylmer", "Buckingham", "Masson-Angers")] \
      + [{"@type": "AdministrativeArea", "name": "Outaouais", "sameAs": "https://fr.wikipedia.org/wiki/Outaouais"},
         {"@type": "AdministrativeArea", "name": "Les Collines-de-l'Outaouais", "sameAs": "https://fr.wikipedia.org/wiki/Les_Collines-de-l%27Outaouais"},
         {"@type": "City", "name": "Ottawa", "sameAs": "https://fr.wikipedia.org/wiki/Ottawa"}]
ORG = {"@type": "ProfessionalService", "@id": ORG_ID, "name": ENT["nom_commercial"], "legalName": ENT["raison_sociale"], "url": SITE,
       "description": "Agence web à Gatineau : création de sites web par métier, boutiques en ligne, référencement local et image de marque pour les PME et entrepreneurs de l'Outaouais.",
       "email": CON["courriel"], "telephone": CON["telephone_lien"],
       "address": {"@type": "PostalAddress", "streetAddress": ENT["adresse"], "addressLocality": ENT["ville"], "addressRegion": ENT["province_code"],
                   "postalCode": ENT["code_postal"], "addressCountry": "CA"},
       "areaServed": ZONES, "knowsLanguage": "fr-CA", "currenciesAccepted": "CAD", "priceRange": "$$",
       "identifier": {"@type": "PropertyValue", "propertyID": "NEQ", "value": ENT["neq"]},
       "founder": {"@type": "Person", "name": ENT.get("fondateur", ENT["responsable_rp"])}}
IMG_PARTAGE, IMG_LOGO = "assets/img/partage-lms-digital.jpg", "assets/img/logo-lms-digital.png"
for cle, fichier in (("logo", IMG_LOGO), ("image", IMG_PARTAGE)):
    if (ROOT / fichier).exists(): ORG[cle] = SITE + fichier
if ENT.get("geo"): ORG["geo"] = {"@type": "GeoCoordinates", "latitude": ENT["geo"][0], "longitude": ENT["geo"][1]}
if ENT.get("profils"): ORG["sameAs"] = ENT["profils"]          # fiche Google, Facebook, LinkedIn…

def services(cle):
    if cle not in PAGES: return []
    u = BASE + PAGES[cle]["chemin"]
    if cle == "sites":
        return [_service("Création de site web", "Sites web par métier pour les entreprises de Gatineau et de l'Outaouais : modèle éprouvé, design à vos couleurs, prix affiché.", u,
                         [_offre(f'Site web {g["nom"]}', g["prix"], g["regulier"], u, g.get("plus"), desc=g["pour"]) for g in cat["gammes"]])]
    if cle == "boutique":
        return [_service("Boutique en ligne", "Boutique en ligne avec paiement, TPS et TVQ, livraison ou cueillette.", u,
                         [_offre(t["type"], *tpl_prix(t), u, desc=t["accroche"]) for t in shops])]
    if cle == "marque":
        return [_service("Création de logo et image de marque", "Logo et image de marque créés en ligne, fichiers livrés après paiement.", u,
                         [_offre(f["nom"], f["prix"], f["regulier"], u, desc=f["texte"]) for f in cat["createur_marque"]["forfaits"]])]
    if cle == "mise-en-ligne":
        return [_service("Mise en ligne de site web", "Domaine à votre nom, HTTPS, Loi 25 et fiche Google.", u,
                         [_offre(f["nom"], f["prix"], f["regulier"], u, desc=f["texte"]) for f in cat["mise_en_ligne"]["forfaits"]])]
    if cle == "forfaits":
        return [_service("Hébergement, entretien et référencement local", "Forfaits mensuels sans engagement.", u,
                         [_offre(f["nom"], f["prix"], f["regulier"], u, mois=True, desc=f["texte"]) for f in cat["forfaits"]])]
    return []

def jsonld(p, page):
    cle, u = p["cle"], BASE + p["chemin"]
    graph = [ORG]
    if cle == "accueil":
        graph.append({"@type": "WebSite", "@id": SITE + "#site", "url": SITE, "name": ENT["nom_commercial"], "inLanguage": "fr-CA", "publisher": {"@id": ORG_ID}})
    else:
        graph.append({"@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "Accueil", "item": SITE},
            {"@type": "ListItem", "position": 2, "name": p["nom"], "item": u}]})
    graph += services(cle)
    if cle == "faq":
        faq = [{"@type": "Question", "name": _txt(q), "acceptedAnswer": {"@type": "Answer", "text": _txt(r)}}
               for q, r in re.findall(r"<details><summary>(.*?)</summary><p>(.*?)</p></details>", page, re.S)]
        if faq: graph.append({"@type": "FAQPage", "@id": u + "#faq", "url": u, "inLanguage": "fr-CA", "mainEntity": faq})
    return json.dumps({"@context": "https://schema.org", "@graph": graph}, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")

# ---------------------------------------------------------------- rendu
GAB = (ROOT / "src/gabarit.html").read_text(encoding="utf-8")
OG_IMG_OK = (ROOT / IMG_PARTAGE).exists()
# Anciens liens à ancre de la page unique (courriels, signets) : redirigés tout de suite vers la bonne page.
ANCRES = {"demarrer": "soumission/", "templates": "sites/", "marque": "marque/", "mise-en-ligne": "mise-en-ligne/", "prix": "soumission/#prix",
          "realisations": "realisations/", "faq": "faq/", "boutiques": "boutique/", "processus": "sites/#processus"}
REDIRECTION = ('<script>(function(){var h=location.hash.slice(1),r=' + json.dumps(ANCRES, separators=(",", ":"))
               + ',d=r[h]||(/^t-[a-z0-9-]+$/.test(h)?"sites/#"+h:"");if(d)location.replace(d)})()</script>')

# Typographie québécoise : espace insécable avant « : ; ? ! » et à l'intérieur des guillemets, pour qu'un signe ne commence
# jamais une ligne. Seulement dans le texte : balises, attributs, <script> et <style> restent tels quels.
TYPO = re.compile(r" (?=[:;?!»])|(?<=«) ")
def typo(page):
    return "".join(b if b.startswith("<") else TYPO.sub(NB, b)
                   for b in re.split(r"(<script\b.*?</script>|<style\b.*?</style>|<!--.*?-->|<[^>]*>)", page, flags=re.S))

def rendre(p, contenu, legal=False):
    cle = p["cle"]
    racine = "../" * p["chemin"].count("/")
    scripts = (p.get("scripts") or "").split()
    css = ["site"] if not legal else ["legal"]
    css += [c for c in (p.get("css") or "").split() if c not in css]
    css.append("pages")
    feuilles = "\n".join(f'<link rel="stylesheet" href="{RR}assets/css/{c}.css?v={{{{BUILD}}}}">' for c in css)
    js = "" if legal else "\n".join(f'<script defer src="{RR}assets/js/{s}.js?v={{{{BUILD}}}}"></script>' for s in ["nav"] + scripts)
    titre = phase(p["titre"])
    og_img = (f'<meta property="og:image" content="{BASE}{IMG_PARTAGE}">\n<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n'
              f'<meta property="og:image:alt" content="LMS Digital : sites web par métier, boutiques en ligne et logos, à Gatineau">\n<meta name="twitter:card" content="summary_large_image">'
              if OG_IMG_OK else '<meta name="twitter:card" content="summary">')
    V = {
        "CLE": cle, "CLASSE": f"pg-{cle}", "TITRE": E(remplacer(titre, R)), "DESCRIPTION": E(remplacer(phase(p["description"]), R)),
        "OG_TITRE": E(remplacer(phase(p.get("og_titre") or titre.split(" | ")[0]), R)), "CANONICAL": BASE + p["chemin"], "OG_IMAGE": og_img,
        "PRECHARGE": "" if legal else f'<link rel="preload" href="{RR}assets/fonts/bricolage-grotesque.woff" as="font" type="font/woff" crossorigin>\n<link rel="preload" href="{RR}assets/fonts/instrument-sans.woff" as="font" type="font/woff" crossorigin>'
                     + ('\n<link rel="preconnect" href="https://images.unsplash.com">' if "apercus" in scripts else ""),
        "CSS": feuilles, "REDIRECTION": REDIRECTION if cle == "accueil" else "",
        "ENTETE": entete(p), "TETE_PAGE": "" if (cle == "accueil" or legal) else tete_page(p),
        "CONTENU": contenu, "FAQ": "" if legal else faq_bloc(p), "SUITE": suite(p),
        "PIED": pied(), "DOCK": menu(p), "EXTRA": "",
        "CATALOGUE_BLOC": f'<script type="application/json" id="catalogue">{catjson}</script>' if ("site" in scripts or "marque" in scripts) else "",
        "SCRIPTS": js, "STATS": "" if legal else R["STATS"],
    }
    page = GAB
    for k in ("CONTENU", "TETE_PAGE", "FAQ", "SUITE", "ENTETE", "DOCK", "PIED"):    # les morceaux d'abord : ils contiennent des {{…}}
        page = page.replace("{{" + k + "}}", V.pop(k))
    page = prive(phase(page))
    page = remplacer(page, V)
    page = remplacer(page, {k: v for k, v in R.items() if k != "STATS"})
    page = remplacer(page, {"R": racine, "ACCUEIL": racine or "./"})
    page = page.replace("{{JSONLD}}", jsonld(p, page))
    page = typo(page)
    page = page.replace("{{CSP}}", csp_legal(page) if legal else csp_site(page))
    reste = re.findall(r"\{\{[A-Z_0-9:]+\}\}", page)
    assert not reste, (cle, reste)
    return page

ECRITS = []
for cle, p in PAGES.items():
    corps = p["corps"].replace("{{FAQ_TOUT}}", faq_tout())
    page = rendre(p, corps)
    f = ROOT / (p["chemin"] + "index.html")
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(page, encoding="utf-8")
    ECRITS.append((p["chemin"], f.relative_to(ROOT).as_posix()))
    print(f"{f.relative_to(ROOT)} :", len(page), "octets")

# Pages légales : src/legal/<page>.html, même gabarit (en-tête, menu, pied), sans script
delais = "<ul>" + "".join(f'<li><b>{E(g["nom"])}</b> : {E(g["delai"])}, {g["corrections"]} ronde{"s" if g["corrections"] > 1 else ""} de corrections incluse{"s" if g["corrections"] > 1 else ""}.</li>' for g in cat["gammes"]) + "</ul>"
LEGAL = {
    "confidentialite": ("Politique de confidentialité", "Renseignements personnels",
                        "Quels renseignements LMS Digital recueille, pourquoi, avec qui ils sont partagés et comment exercer vos droits (Loi 25)."),
    "conditions": ("Conditions de service et de vente", "Conditions",
                   "Prix, dépôt, délais, corrections, abonnements, propriété des fichiers, annulation et garantie des services de LMS Digital."),
}
for nom, (titre, sur, desc) in LEGAL.items():
    texte = (ROOT / f"src/legal/{nom}.html").read_text(encoding="utf-8")
    texte = remplacer(texte, {"GAMMES_DELAIS": delais, "MAJ": E(ENT["legal_maj_texte"])})
    contenu = f'''<div class="lg">
  <nav class="pg-fil" aria-label="Fil d'Ariane"><ol><li><a href="{{{{ACCUEIL}}}}">Accueil</a></li><li><span aria-current="page">{E(titre)}</span></li></ol></nav>
  <p class="lg-k">{E(sur)}</p>
  <h1>{E(titre)}</h1>
  <p class="lg-maj">Dernière mise à jour : {E(ENT["legal_maj_texte"])}</p>
  {texte}
</div>'''
    p = {"cle": nom, "chemin": f"{nom}.html", "nom": titre, "nom_court": "Pages légales", "titre": f"{titre} | {ENT['nom_commercial']}", "description": desc, "scripts": ""}
    page = rendre(p, contenu, legal=True)
    (ROOT / f"{nom}.html").write_text(page, encoding="utf-8")
    ECRITS.append((f"{nom}.html", f"{nom}.html"))
    print(f"{nom}.html :", len(page), "octets")
print(len(show), "modèles métier ·", len(shops), "boutiques · rabais max", MAX_OFF, "%")

# ---------------------------------------------------------------- robots.txt et sitemap.xml
# lastmod = date du dernier changement réel de la page (empreinte sans le ?v= du build), pas la date du build.
LM = ROOT / "tools/lastmod.json"
etat = json.loads(LM.read_text(encoding="utf-8")) if LM.exists() else {}
urls = []
for u, f in ECRITS:
    h = hashlib.sha256(re.sub(r"\?v=\d+", "", (ROOT / f).read_text(encoding="utf-8")).encode()).hexdigest()
    if etat.get(f, {}).get("h") != h:
        etat[f] = {"h": h, "d": AUJ}
    urls.append(f"  <url><loc>{BASE}{u}</loc><lastmod>{etat[f]['d']}</lastmod></url>\n")
LM.write_text(json.dumps(etat, indent=1, sort_keys=True) + "\n", encoding="utf-8")
(ROOT / "sitemap.xml").write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + "".join(urls) + "</urlset>\n", encoding="utf-8")
(ROOT / "robots.txt").write_text("User-agent: *\nDisallow: /src/\nDisallow: /tools/\nDisallow: /worker/\nDisallow: /data/\n\nSitemap: " + BASE + "sitemap.xml\n", encoding="utf-8")
print("robots.txt et sitemap.xml ·", len(urls), "pages ·", "site indexable" if INDEXABLE else "noindex gardé (indexable: false)")
