#!/usr/bin/env python3
"""Génère le site (plusieurs pages courtes) à partir de src/ et de data/catalogue.json.
Usage : python3 tools/build.py

- src/gabarit.html : gabarit commun (en-tête, navigation, menu cellulaire, pied de page).
- src/pages/<cle>.html : une page = un en-tête <!--page … --> (titre, description, H1, sous-titre, scripts…)
  puis son contenu. La page est écrite dans <chemin>index.html (URL propres pour GitHub Pages).
- src/pages/_faq.html : toutes les questions, chacune liée aux pages où elle s'affiche ; la page /faq/ les reprend toutes.
- src/legal/<page>.html : pages légales, dans le même gabarit, sans script.
Chaque prix du catalogue a un prix de lancement (« prix ») et un prix régulier (« regulier »)."""
import json, html, re, time, pathlib, hashlib, base64, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools")); sys.dont_write_bytecode = True        # pas de tools/__pycache__ dans le dépôt
import typo as TYPO                                                             # typographie québécoise : data/typo.json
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

MOIS = ("janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre")
def date_fr(d):
    a, m, j = (int(x) for x in d.split("-"))
    return f"{'1er' if j == 1 else j}{NB}{MOIS[m - 1]} {a}"

# Prix régulier : l'entreprise est nouvelle, aucun prix régulier n'a encore été pratiqué. C'est un prix FUTUR, en vigueur le
# lendemain de solde.fin : on ne le barre jamais, on l'annonce avec sa date (« Prix régulier à partir du 1er avril 2027 : 259 $ »),
# et seulement là où la phrase entière tient (cartes de prix, résumé du configurateur, tableaux des guides). Listes denses
# (options, forfaits, mise en ligne) : prix de lancement seul. Loi sur la concurrence, art. 74.01(2) à (4) ; LPC, art. 225.
# Après solde.fin : plus aucune mention (prix_reguliers a déjà remplacé les prix ; solde() n'affiche que le prix).
REG_DEBUT = (datetime.date.fromisoformat(cat["solde"]["fin"]) + datetime.timedelta(days=1)).isoformat()
REG_DEBUT_TEXTE = date_fr(REG_DEBUT).replace(" ", NB)          # « 1er avril 2027 » ne se coupe pas
REG_LIBELLE = f"Prix régulier à partir du {REG_DEBUT_TEXTE}"

def reg_ligne(r, suf=""):
    """Le prix régulier annoncé comme prix futur, avec sa date (lu tel quel par les lecteurs d'écran)."""
    return f'<small class="px-r">{REG_LIBELLE}{NB}:{NB}{prix(r)}{suf}</small>'

def pct(p, r):
    """Rabais en pour cent, arrondi vers le bas : la pastille ne promet jamais plus que le vrai rabais (55,7 % → 55 %)."""
    return int((1 - p / r) * 100 + 1e-9) if r else 0

def solde(p, r, des=False, cls="px", suf="", reg=True):
    """Prix de lancement, pastille de rabais et prix régulier à venir, avec sa date (prix seul quand il n'y a plus de rabais).
    reg=False : prix de lancement seul (petites cartes de navigation, où la phrase du prix régulier ne tient pas)."""
    if not r or p >= r or not reg:
        return f'<span class="{cls}"><b>{"<small>dès</small> " if des else ""}{prix(p)}{suf}</b></span>'
    return (f'<span class="{cls}"><b>{"<small>dès</small> " if des else ""}{prix(p)}{suf}</b>'
            f'<em class="off">−{pct(p, r)}{NB}%</em>{reg_ligne(r, suf)}</span>')

OPT = {o["id"]: o for g in cat["options"] for o in g["items"]}
GAM = {g["id"]: g for g in cat["gammes"]}
FMQ = {f["id"]: f for f in cat["createur_marque"]["forfaits"]}
SOLDE = cat["solde"]

# Options d'un modèle : « requises » (toujours dans le projet, verrouillées) et « sans_option » (ce que le site fait quand le client
# décoche une option recommandée) ne parlent que des options recommandées du modèle (inclus). Une option recommandée sans texte
# « sans_option » garde la phrase générale du configurateur : avertissement seulement.
for _t in cat["templates"]:
    for _cle in ("requises", "sans_option"):
        for _o, _txt in (_t.get(_cle) or {}).items():
            if _o not in OPT or _o not in _t["inclus"] or not isinstance(_txt, str) or not _txt.strip():
                raise SystemExit(f"Catalogue : {_t['id']} › {_cle} › {_o} : option absente des options recommandées (inclus), ou texte vide")
    for _o in _t["inclus"]:
        if _o not in (_t.get("requises") or {}) and _o not in (_t.get("sans_option") or {}):
            print(f"Avertissement : {_t['id']} › {_o} : pas de texte « sans_option » (le configurateur dira la phrase générale)")
# Options comprises dans une gamme (Haut de gamme : Rédaction, Version anglaise ; site.js › INCL_GAMME, stripe.js › OPTIONS_DE_GAMME) :
# le client peut les retirer sans changer le total ; « sans_inclus » dit ce que le site fait alors (note du configurateur, commande.json).
for _g in cat["gammes"]:
    for _o, _txt in (_g.get("sans_inclus") or {}).items():
        if _o not in OPT or not isinstance(_txt, str) or not _txt.strip():
            raise SystemExit(f"Catalogue : gamme {_g['id']} › sans_inclus › {_o} : option inconnue, ou texte vide")
    # « desc_inclus » : description de l'option dans la rangée « Compris dans le … » (ex. la Rédaction couvre toutes les pages, pas une)
    for _o, _txt in (_g.get("desc_inclus") or {}).items():
        if _o not in OPT or _o not in (_g.get("sans_inclus") or {}) or not isinstance(_txt, str) or not _txt.strip():
            raise SystemExit(f"Catalogue : gamme {_g['id']} › desc_inclus › {_o} : option inconnue ou non comprise dans la gamme (sans_inclus), ou texte vide")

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

# Rabais global annoncé (bandeau, titre des prix) : celui de la grande majorité des produits, jamais le plus gros. Un « jusqu'à −X % »
# appuyé sur un seul produit (la Trousse, −55 %) donnerait une fausse impression générale (Loi sur la concurrence, art. 52 et 74.01) :
# on annonce le rabais le plus fréquent, sans « jusqu'à » ; chaque carte garde sa pastille exacte (pct, arrondie vers le bas).
tous = [(g["prix"], g["regulier"]) for g in cat["gammes"]] + [(o["prix"], o["regulier"]) for o in OPT.values()] \
     + [(f["prix"], f["regulier"]) for f in cat["forfaits"]] + [(f["prix"], f["regulier"]) for f in cat["createur_marque"]["forfaits"]] \
     + [(f["prix"], f["regulier"]) for f in cat["mise_en_ligne"]["forfaits"]]
_rabais = [pct(p, r) for p, r in tous if r and p < r]
RABAIS = max(set(_rabais), key=lambda x: (_rabais.count(x), -x)) if _rabais else 0      # le plus fréquent (à égalité, le plus petit)
assert _rabais.count(RABAIS) * 4 >= len(_rabais) * 3, f"Rabais global : −{RABAIS} % ne vaut que pour {_rabais.count(RABAIS)} produits sur {len(_rabais)} ; revoir le bandeau"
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
    opts = "".join(f'<li title="{E(OPT[o]["desc"])}"><span>{E(OPT[o]["nom"])}</span><b>{prix(OPT[o]["prix"], OPT[o].get("des"))}</b></li>' for o in t["recommandees"])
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
    <div class="chap-price"><span>Design du site dès</span>{solde(p, r)}<small>{E(incl)}{" (tel que présenté, options facultatives)" if t["inclus"] else ""} · avant taxes</small></div>
    <div class="chap-ctas"><a class="btn" href="{RR}soumission/?modele={t["id"]}" data-pick="{t["id"]}">Choisir ce modèle</a><button type="button" class="btn btn-o" data-voir="{t["id"]}">Aperçu plein écran</button></div>
  </div>
</article>''')

# ---------------------------------------------------------------- boutiques
bout = []
for k, t in enumerate(shops):
    p, r = tpl_prix(t)
    feats = "".join(f"<li>{CHK}{E(s)}</li>" for s in t["sections"])
    tag = "Livraison directe" if t["apercu"]["mise"] == "dropship" else "Commerce local"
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
  <span class="g-d">{E(g["delai"])} · {g["corrections"]} série{"s" if g["corrections"] > 1 else ""} de corrections · mise en ligne en sus</span>
  <a class="btn{"" if pop else " btn-o"}" href="{RR}soumission/?gamme={g["id"]}" data-gamme="{g["id"]}">Choisir {E(g["nom"])}</a>
</article>''')

def mens(o):
    return f" + {o['mensuel']}{NB}$/mois" if o.get("mensuel") else ""

ol = []
for grp in cat["options"]:
    ol.append(f'<div class="ol-g"><h4>{E(grp["groupe"])}</h4><ul>' + "".join(
        f'<li><span>{E(o["nom"])}<small>{E(o["desc"])}</small></span><span class="ol-p"><b>{prix(o["prix"], o.get("des"))}{mens(o)}</b></span></li>' for o in grp["items"]) + "</ul></div>")

# listes denses (prix ligne par ligne) : prix de lancement seul, jamais de prix régulier barré (voir REG_LIBELLE)
fo = '<ul class="plans">' + "".join(f'<li><div><b>{E(p["nom"])}</b><span>{E(p["texte"])}</span></div><strong>{p["prix"]}{NB}$<small>/mois</small></strong></li>' for p in cat["forfaits"]) + "</ul>"
mo = '<ul class="plans">' + "".join(f'<li><div><b>{E(p["nom"])}</b><span>{E(p["delai"])} · {E(p["texte"])}</span></div><strong>{p["prix"]}{NB}$</strong></li>' for p in cat["mise_en_ligne"]["forfaits"]) + "</ul>"

# « J'ai déjà un site » (étape 1 du configurateur) : écrit dans la page avec le même balisage que site.js (CF.init), qui le remplace
# à l'identique : le haut du configurateur est complet dès le premier rendu, sans attendre site.js.
EXI = cat.get("existant")
cfg_ex = ('<button type="button" class="cfg-ex" id="cfgEx" aria-pressed="false"><span class="cfg-ex-i" aria-hidden="true"><svg viewBox="0 0 24 24">'
          '<rect x="3" y="4" width="18" height="14" rx="2.5"/><path d="M3 8.5h18M8 21h8"/></svg></span>'
          f'<span class="cfg-ex-t"><b>{E(EXI["titre"])}</b><small>{E(EXI["texte"])}</small></span>{FLECHE}</button>') if EXI else ""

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
    "GAMMES": "".join(gm), "OPTIONS": '<div class="ol">' + "".join(ol) + "</div>", "FORFAITS": fo, "MEL_LISTE": mo, "REFS": refs, "CFG_EX": cfg_ex,
    "FORFAITS_CARTES": forfaits_cartes(),
    "N_TEMPLATES": str(len(cat["templates"])), "N_SHOW": str(len(show)),
    "RABAIS": f"{RABAIS}{NB}%", "SOLDE_FIN": E(SOLDE["fin_texte"]), "REG_DEBUT": REG_DEBUT_TEXTE, "SOLDE_TEXTE": E(SOLDE["texte"]),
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
# Renouvellement d'un domaine autre que .ca (conditions, art. 6 ; /mise-en-ligne/) : prix coûtant du registraire en $ US et son
# estimation en $ CA (LPC, art. 54.4), au taux fixe prudent de catalogue.json › domaines, arrondie au dollar supérieur (même calcul
# que worker/src/domaines.js › domCad). Changer un prix ou le taux change les conditions : nouvelle version datée (plus bas).
DOMS = cat["domaines"]
def dom_cad(usd):
    import decimal
    return int((decimal.Decimal(str(usd)) * decimal.Decimal(str(DOMS["taux_usd_cad"]))).to_integral_value(rounding=decimal.ROUND_CEILING))
def _usd(x): return f"{x:.2f}".replace(".", ",") + NB + "$" + NB + "US"
R.update({"DOM_COM_USD": _usd(DOMS["prix_usd"]["com"]), "DOM_COM_CAD": f"{dom_cad(DOMS['prix_usd']['com'])}{NB}${NB}CA",
          "DOM_CA_CAD": f"{dom_cad(DOMS['prix_usd']['ca'])}{NB}${NB}CA",
          "DOM_TAUX": str(DOMS["taux_usd_cad"]).replace(".", ",") + NB + "$" + NB + "CA pour 1" + NB + "$" + NB + "US", "DOM_TAUX_DATE": date_fr(DOMS["taux_date"])})
assert f"environ {DOMS['prix_usd']['com']:.2f} $ US, soit environ {dom_cad(DOMS['prix_usd']['com'])} $ CA".replace(".", ",", 1) in PLF["hebergement"]["texte"], \
    "forfaits[hebergement].texte : l'estimation du .com en $ CA doit suivre catalogue.json › domaines"
# Forfaits de marque (conditions, art. 7) : livraison, propositions, séries de corrections, délais et formats, tirés du catalogue
# (même phrase que worker/src/stripe.js › livraisonMarque, sans le mode de livraison, dit à part dans l'article).
def _s(n): return "s" if n > 1 else ""
R["KIT_FORMATS"] = html.escape(" ; ".join(KIT["formats"]), quote=False)
R["MARQUE_FORFAITS"] = "\n".join(
    f'      <li><b>{E(f["nom"])}</b> : {f["propositions"]} proposition{_s(f["propositions"])} {E(f["delai"])} après la réception de votre questionnaire, '
    f'{f["corrections"]} série{_s(f["corrections"])} de corrections, puis les fichiers finaux {E(f["delai_final"])} après votre approbation : {html.escape(" ; ".join(f["formats"]), quote=False)}.</li>'
    for f in cat["createur_marque"]["forfaits"] if f.get("propositions"))
# Entreprise : coordonnées légales (pied de page, pages légales, données structurées)
R.update({"NOM": E(ENT["nom_commercial"]), "RAISON": E(ENT["raison_sociale"]), "NEQ": E(ENT["neq"]), "ADRESSE_COMPLETE": E(ADRESSE),
          "RUE": E(ENT["adresse"]), "VILLE": E(ENT["ville"]), "PROV": E(ENT["province_code"]), "CP": E(ENT["code_postal"]),
          "TEL": E(CON["telephone"]), "TEL_LIEN": E(CON["telephone_lien"]), "RESPONSABLE": E(ENT["responsable_rp"])})
_ep = CON.get("endpoint") or ""
ENDPOINT_CSP = (" " + re.match(r"https://[^/]+", _ep).group(0)) if re.match(r"https://[^/\s]+", _ep) else ""
# Statistiques sans témoins (Cloudflare Web Analytics) : jeton public, ajouté seulement s'il est configuré.
# « async », pas « defer » : un script « defer » retarde DOMContentLoaded jusqu'à son arrivée ; si le serveur de statistiques
# tarde ou ne répond pas (réseau d'entreprise, pare-feu), le créateur de marque, la barre du bas et la position rétablie au
# rechargement (nav.js › defilement) attendraient avec lui. En « async », il arrive quand il peut, sans rien retenir.
STATS_JETON = ((cat.get("statistiques") or {}).get("jeton_public") or "").strip()
if STATS_JETON and not re.fullmatch(r"[a-f0-9]{32}", STATS_JETON): raise SystemExit("Jeton de statistiques invalide")
R["STATS"] = (f'<script async src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon=\'{{"token": "{STATS_JETON}"}}\'></script>' if STATS_JETON else "")
STATS_CSP = (" https://static.cloudflareinsights.com", " https://cloudflareinsights.com") if STATS_JETON else ("", "")

def remplacer(texte, valeurs):
    for k, v in valeurs.items():
        texte = texte.replace("{{" + k + "}}", v)
    return texte

def empreintes(page):
    """Empreintes sha256 des petits scripts en ligne (les blocs JSON ne s'exécutent pas : la CSP ne les vise pas)."""
    return " ".join("'sha256-" + base64.b64encode(hashlib.sha256(x.encode("utf-8")).digest()).decode() + "'"
                    for x in re.findall(r"<script>(.*?)</script>", page, re.S))

def empreintes_style(page):
    """Empreintes sha256 des blocs <style> en ligne (pages légales : pas de 'unsafe-inline')."""
    return "".join(" 'sha256-" + base64.b64encode(hashlib.sha256(x.encode("utf-8")).digest()).decode() + "'"
                   for x in re.findall(r"<style>(.*?)</style>", page, re.S))

def csp_site(page):
    return ("default-src 'self'; script-src 'self'" + STATS_CSP[0] + " " + empreintes(page) + "; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://images.unsplash.com; "
            "font-src 'self'; connect-src 'self' https://rdap.ca.fury.ca https://rdap.verisign.com" + ENDPOINT_CSP + STATS_CSP[1] + "; base-uri 'self'; form-action 'self'" + ENDPOINT_CSP + "; "
            "object-src 'none'; frame-src 'none'; manifest-src 'self'; upgrade-insecure-requests")

def csp_legal(page):
    # pages légales : lecture seulement, aucun script sauf la petite ligne du gabarit (classe « js »)
    return ("default-src 'self'; script-src " + empreintes(page) + "; style-src 'self'" + empreintes_style(page) + "; img-src 'self' data:; font-src 'self'; connect-src 'none'; "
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
    promo = (f'<!--lancement--><a class="pg-promo" href="{RR}soumission/#prix" data-fin="{SOLDE["fin"]}"><span class="pg-promo-l">Prix de lancement : −{RABAIS}{NB}% sur presque tout</span><span class="pg-promo-c"><span class="pg-promo-m">Lancement : </span>−{RABAIS}{NB}% sur presque tout</span><b class="pg-promo-j"></b></a><!--/lancement-->')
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
            px = f'<span class="pg-carte-p">{solde(p0, r0, True, "px", suf, reg=False)}</span>'
        out.append(f'<li><a class="pg-carte{" pg-carte-go" if c == "soumission" else ""}" href="{lien(c)}">{emb(c, "pg-carte-emb", vt=True)}'
                   f'<span class="pg-carte-n">{E(q.get("carte_nom") or q["nom"])}</span><span class="pg-carte-d">{E(q["carte"])}</span>{px}</a></li>')
    return '<ul class="pg-cartes">' + "".join(out) + "</ul>"
R["CARTES"] = cartes_accueil()

# Accueil à défilement (src/pages/accueil.html, assets/css/accueil.css, assets/js/accueil.js) : les métiers de la séquence
# épinglée ({{AV_METIERS}}) et l'index de tous les modèles ({{AV_MODELES}}), tirés du catalogue (noms, accroches, prix « dès »).
AV_SEQ = ["toiture-soumission", "plomberie-urgence", "resto-reservation", "boutique-locale", "immobilier-propriete", "deneigement-saison"]
AV_COURT = {"resto-reservation": "Restaurant", "boutique-locale": "Boutique", "immobilier-propriete": "Immobilier"}
def av_metiers():
    T = {t["id"]: t for t in cat["templates"]}
    out = []
    for i, k in enumerate(AV_SEQ):
        t = T[k]; p0, _ = tpl_prix(t); a = t["apercu"]
        typ = t["type"][0].lower() + t["type"][1:]
        out.append(f'<li class="av-m-i{" on" if i == 0 else ""}" data-id="{k}" data-url="{slug_url(a["marque"])}" data-ac="{a["pal"][2]}">'
                   f'<h3 class="av-m-n"><button type="button" aria-pressed="{"true" if i == 0 else "false"}">{E(AV_COURT.get(k, t["metier"]))}</button></h3>'
                   f'<div class="av-m-d"><p class="av-m-a">{E(t["accroche"])}</p><p class="av-m-x">{E(t["texte"])}</p>'
                   f'<p class="av-m-c"><a class="btn av-btn-s" href="{RR}soumission/?modele={k}">Choisir ce modèle<span class="sr"> : {E(t["metier"])}</span></a>'
                   f'<span class="av-m-p">Modèle {E(typ)}, <b>{prix(p0, True)}</b></span></p></div></li>')
    return "".join(out)
def av_modeles():
    out = []
    for c in cat["categories"]:
        ts = [t for t in cat["templates"] if t["categorie"] == c["id"]]
        if not ts: continue
        lignes = "".join(f'<li><a href="{RR}soumission/?modele={t["id"]}"><span class="av-x-n">{E(t["metier"])}</span><span class="av-x-t">{E(t["type"])}</span>'
                         f'<span class="av-x-p">{prix(tpl_prix(t)[0], True)}</span>{FLECHE}</a></li>' for t in ts)
        out.append(f'<div class="av-x-g"><h3>{E(c["nom"])}</h3><ul>{lignes}</ul></div>')
    return "".join(out)
R["AV_METIERS"], R["AV_MODELES"] = av_metiers(), av_modeles()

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

# ---------------------------------------------------------------- guides : /guides/ et ses articles (src/guides/)
# Ajout groupé : rien au-dessus ne change. src/guides/index.html est la liste ; chaque autre fichier est un article, avec le
# même en-tête <!--page … --> que les pages, plus : guide: article, ordre, sujet, publie et maj (AAAA-MM-JJ), resume,
# suite (clé du guide à lire ensuite), suite_texte, cta (facultatif : soumission/?modele=…). Les montants viennent du catalogue
# ({{DES_MIN}}, {{GD_…}}, {{GD_OPT_…}}, {{GD_TPL_…}}…).
# Les guides entrent dans PAGES : la boucle de rendu les écrit et les met au sitemap ; la navigation principale ne change pas.
# Pour les articles seulement : tête de page (fil à 3 niveaux, sommaire), « Étape suivante » vers /soumission/, JSON-LD Article.
# Pour /guides/ : JSON-LD CollectionPage. Le pied de page de toutes les pages reçoit un lien « Guides » après « Questions ».
fr = TYPO.fr          # espaces insécables (data/typo.json) : le deux-points ne commence jamais une ligne
def mots(h):
    return len([w for w in _txt(re.sub(r"\{\{[A-Z_0-9]+\}\}", "", h)).split() if re.search(r"\w", w)])

_GD = [lire_page(f) for f in sorted((ROOT / "src/guides").glob("*.html"))]
GUIDES = sorted((g for g in _GD if g.get("guide") == "article"), key=lambda g: int(g.get("ordre") or 99))
_GD_LISTE = [g for g in _GD if g.get("guide") == "liste"]
assert len(_GD_LISTE) == 1 and _GD_LISTE[0]["cle"] == "guides" and GUIDES, "src/guides : index.html (cle: guides, guide: liste) et au moins un article"
for g in _GD_LISTE + GUIDES:                       # ordre du sitemap : la liste, puis les articles
    assert g["cle"] not in PAGES, f"guide : clé déjà prise ({g['cle']})"
    PAGES[g["cle"]] = g
for g in GUIDES:
    g["mots"] = mots(g["corps"]); g["lecture"] = max(1, round(g["mots"] / 200))

def _gd_tableau(legende, lignes, col="Forfait"):
    """(nom, délai, prix, régulier, « dès ») → tableau ; la colonne « lancement » disparaît après solde.fin."""
    tete = (f'<th scope="col" class="n">Prix de lancement<small>jusqu\'au {E(SOLDE["fin_texte"])}</small></th>'
            f'<th scope="col" class="n">Prix régulier<small>à partir du {REG_DEBUT_TEXTE}</small></th>') if not TERMINE else '<th scope="col" class="n">Prix</th>'
    corps = "".join(f'<tr><th scope="row">{E(n)}<small>{E(d)}</small></th>'
                    + (f'<td class="n"><b>{prix(p, des)}</b></td><td class="n">{prix(r, des)}</td>' if not TERMINE else f'<td class="n"><b>{prix(r, des)}</b></td>')
                    + "</tr>" for n, d, p, r, des in lignes)
    return (f'<div class="gd-tab"><table><caption>{E(legende)}</caption><thead><tr><th scope="col">{col} et délai</th>{tete}</tr></thead>'
            f'<tbody>{corps}</tbody></table></div>')

def _gd_liste():
    return '<ol class="gd-liste">' + "".join(f'''<li class="gd-carte"><span class="kicker">{E(g["sujet"])}</span>
  <h2><a href="{lien(g["cle"])}">{fr(E(g["h1"]))}</a></h2>
  <p>{fr(E(g["resume"]))}</p>
  <span class="gd-carte-m">Mis à jour le <time datetime="{g["maj"]}">{date_fr(g["maj"])}</time> · {g["lecture"]}\u00a0min\u00a0de\u00a0lecture</span>{FLECHE}</li>''' for g in GUIDES) + "</ol>"

_LEGALE = {f["id"]: f for f in cat["mise_en_ligne"]["forfaits"]}["legale"]
_TPL = {t["id"]: t for t in cat["templates"]}
R.update({
    "GD_LISTE": _gd_liste(),
    "GD_GAMMES": _gd_tableau("Design du site : prix avant taxes", [(g["nom"], g["delai"], g["prix"], g["regulier"], g.get("plus")) for g in cat["gammes"]], "Gamme"),
    "GD_MEL": _gd_tableau("Mise en ligne, payée une seule fois : prix avant taxes", [(f["nom"].replace("Mise en ligne ", "").capitalize(), f["delai"], f["prix"], f["regulier"], False) for f in cat["mise_en_ligne"]["forfaits"]]),
    "GD_EX_TOTAL": prix(ESS["prix"] + _LEGALE["prix"]), "GD_EX_TOTAL_REG": prix(ESS["regulier"] + _LEGALE["regulier"]),
    "GD_MEL_LEGALE": prix(_LEGALE["prix"]), "GD_SEO": prix(PLF["seo"]["prix"]), "GD_PAGE": prix(OPT["page"]["prix"]),
    "GD_GALERIE": prix(OPT["galerie"]["prix"]), "GD_SOUMISSION": prix(OPT["soumission"]["prix"]),
    "GD_TPL_TOITURE": prix(tpl_prix(_TPL["toiture-soumission"])[0]), "GD_TPL_CHARPENTE": prix(tpl_prix(_TPL["charpente-portfolio"])[0]),
})
# Montants par identifiant du catalogue, pour tous les articles (jamais de montant écrit à la main) : {{GD_OPT_<option>}}
# (« dès » si l'option l'est), {{GD_OPT_<option>_MOIS}} (mensualité), {{GD_TPL_<modèle>}} (design du modèle, options incluses),
# {{GD_PL_<forfait mensuel>}}, {{GD_MEL_<mise en ligne>}}. Identifiant en majuscules, « - » devient « _ ». Prix de lancement
# jusqu'à solde.fin, puis prix réguliers : le catalogue a déjà basculé plus haut (prix_reguliers), le texte suit tout seul.
_GID = lambda i: i.upper().replace("-", "_")
for _o in OPT.values():
    R[f"GD_OPT_{_GID(_o['id'])}"] = prix(_o["prix"], _o.get("des"))
    if _o.get("mensuel"): R[f"GD_OPT_{_GID(_o['id'])}_MOIS"] = prix(_o["mensuel"])
for _t in cat["templates"]: R[f"GD_TPL_{_GID(_t['id'])}"] = prix(tpl_prix(_t)[0])
for _f in cat["forfaits"]: R[f"GD_PL_{_GID(_f['id'])}"] = prix(_f["prix"])
for _f in cat["mise_en_ligne"]["forfaits"]: R[f"GD_MEL_{_GID(_f['id'])}"] = prix(_f["prix"])

# Liens vers le configurateur dans les articles : soumission/?modele=…, ?gamme=… ou ?mel=… (ce que site.js lit à l'arrivée).
# En-tête « cta: » (facultatif) : adresse du bouton « Obtenir mon prix » de l'article (colonne de droite et « Étape suivante »),
# pour ouvrir le configurateur avec le bon modèle déjà choisi. Un identifiant inconnu arrête la génération.
_GD_PARAM = {"modele": _TPL, "gamme": GAM, "mel": {f["id"]: f for f in cat["mise_en_ligne"]["forfaits"]}}
def _gd_cta(p):
    c = (p.get("cta") or "soumission/").strip()
    assert re.fullmatch(r"soumission/(\?(modele|gamme|mel)=[a-z0-9-]+)?", c), f"{p['cle']} : cta invalide ({c})"
    return RR + c
for _g in GUIDES:
    for _k, _v in re.findall(r"soumission/\?(modele|gamme|mel)=([a-z0-9-]+)", _g["corps"] + " " + (_g.get("cta") or "")):
        assert _v in _GD_PARAM[_k], f"{_g['cle']} : {_k}={_v} absent du catalogue"

def _gd_cote(g):
    autres = "".join(f'<li><a href="{lien(x["cle"])}">{fr(E(x["h1"]))}</a></li>' for x in GUIDES if x is not g)
    return f'''<aside class="gd-cote" aria-label="Votre projet et autres guides">
  <div class="pg-ticket"><span class="pg-ticket-l">Design du site</span>{solde(ESS["prix"], ESS["regulier"], True, "px pg-ticket-px")}
    <span class="pg-ticket-n"><!--lancement-->Prix de lancement jusqu'au {E(SOLDE["fin_texte"])}. <!--/lancement-->Avant taxes.</span>
    <a class="btn pg-ticket-cta" href="{_gd_cta(g)}">Obtenir mon prix</a></div>
  <nav class="gd-autres" aria-label="Autres guides"><p>Autres guides</p><ul>{autres}</ul></nav>
</aside>'''
for g in GUIDES:
    g["corps"] = f'<div class="wrap gd-g">\n<article class="gd-art">\n{fr(g["corps"].strip())}\n</article>\n{_gd_cote(g)}\n</div>\n'
PAGES["guides"]["sous"] = fr(PAGES["guides"]["sous"])

def _gd_tete(p):
    som = [s.split("=", 1) for s in (p.get("sujets") or "").split(" ; ") if "=" in s]
    suj = ('<nav class="pg-sujets" aria-label="Dans ce guide"><p>Dans ce guide</p><ul>' + "".join(f'<li><a href="#{a.strip()}">{E(t.strip())}</a></li>' for a, t in som) + "</ul></nav>") if som else ""
    return f'''<header class="pg-tp gd-tp">
  <div class="wrap">
    <div class="pg-tp-fil">{emb("guides", "pg-tp-emb", vt=True)}<nav class="pg-fil" aria-label="Fil d'Ariane"><ol><li><a href="{{{{ACCUEIL}}}}">Accueil</a></li><li><a href="{lien("guides")}">{E(PAGES["guides"]["nom"])}</a></li><li><span aria-current="page">{E(p["nom"])}</span></li></ol></nav></div>
    <h1 class="pg-h1 gd-h1">{fr(E(p["h1"]))}</h1>
    <p class="gd-meta"><span class="kicker">{E(p["sujet"])}</span><span>Mis à jour le <time datetime="{p["maj"]}">{date_fr(p["maj"])}</time> · {p["lecture"]}\u00a0min\u00a0de\u00a0lecture · Par LMS Digital, Gatineau</span></p>
    {suj}
  </div>
</header>'''

def _gd_suite(p):
    n = PAGES[p["suite"]]
    return f'''<section class="pg-suite" aria-label="Étape suivante">
  <div class="wrap pg-suite-g">
    <a class="pg-suite-a" href="{lien(n["cle"])}"><span class="pg-suite-k">Guide suivant</span>{emb("guides", "pg-suite-emb")}<b>{fr(E(n["nom"]))}</b><span class="pg-suite-d">{fr(E(n["resume"]))}</span>{FLECHE}</a>
    <a class="pg-suite-go" href="{_gd_cta(p)}"><span class="pg-suite-k">Étape suivante</span><b>Obtenir mon prix</b><span class="pg-suite-d">{fr(E(p.get("suite_texte") or "Votre total s'affiche en direct. Rien à payer avant d'avoir lu votre soumission."))}</span>{FLECHE}</a>
  </div>
</section>'''

def _gd_jsonld(p, page):
    u, liste = BASE + p["chemin"], BASE + PAGES["guides"]["chemin"]
    desc = _txt(remplacer(phase(p["description"]), R))
    fil = [{"@type": "ListItem", "position": 1, "name": "Accueil", "item": SITE},
           {"@type": "ListItem", "position": 2, "name": PAGES["guides"]["nom"], "item": liste}]
    if p.get("guide") == "article":
        fil.append({"@type": "ListItem", "position": 3, "name": p["h1"], "item": u})
        fiche = {"@type": "Article", "@id": u + "#article", "headline": p["h1"], "description": desc, "url": u, "mainEntityOfPage": u,
                 "inLanguage": "fr-CA", "datePublished": p["publie"], "dateModified": p["maj"], "wordCount": p["mots"],
                 "author": {"@id": ORG_ID}, "publisher": {"@id": ORG_ID}, "isPartOf": {"@id": liste + "#guides"}}
        if img_partage(p["cle"])[0]: fiche["image"] = img_partage(p["cle"])[0].split("?")[0]
    else:
        fiche = {"@type": "CollectionPage", "@id": u + "#guides", "url": u, "name": p["h1"], "description": desc, "inLanguage": "fr-CA",
                 "publisher": {"@id": ORG_ID}, "mainEntity": {"@type": "ItemList", "itemListElement": [
                     {"@type": "ListItem", "position": i, "url": BASE + g["chemin"], "name": g["h1"]} for i, g in enumerate(GUIDES, 1)]}}
    graph = [ORG, {"@type": "BreadcrumbList", "itemListElement": fil}, fiche]
    return json.dumps({"@context": "https://schema.org", "@graph": graph}, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")

EMB["guides"] = ('<path class="k" d="M4 15a5 5 0 0 1 5-5h12a11 11 0 0 1 11 11v37a8 8 0 0 0-8-8H9a5 5 0 0 1-5-5z"/>'
                 '<path class="k" d="M60 15a5 5 0 0 0-5-5H43a11 11 0 0 0-11 11v37a8 8 0 0 1 8-8h15a5 5 0 0 0 5-5z"/>'
                 '<g class="p o5"><rect x="10" y="20" width="15" height="3.2" rx="1.6"/><rect x="10" y="27" width="11" height="3.2" rx="1.6"/><rect x="10" y="34" width="14" height="3.2" rx="1.6"/>'
                 '<rect x="39" y="27" width="14" height="3.2" rx="1.6"/><rect x="39" y="34" width="10" height="3.2" rx="1.6"/></g>'
                 '<path class="s mv" d="M43 4h11v21l-5.5-4.2L43 25z"/>')
_tete_page_base, _suite_base, _jsonld_base, _pied_base = tete_page, suite, jsonld, pied
def tete_page(p): return _gd_tete(p) if p.get("guide") == "article" else _tete_page_base(p)
def suite(p): return _gd_suite(p) if p.get("guide") == "article" else _suite_base(p)
def jsonld(p, page): return _gd_jsonld(p, page) if p.get("guide") else _jsonld_base(p, page)
def pied():
    h, faq = _pied_base(), f'<li><a href="{lien("faq")}">{E(PAGES["faq"]["nom"])}</a></li>'
    assert faq in h, "pied de page : lien « Questions » introuvable, impossible d'y ajouter « Guides »"
    return h.replace(faq, faq + f'<li><a href="{lien("guides")}">{E(PAGES["guides"]["nom"])}</a></li>', 1)

# ---------------------------------------------------------------- infolettre et fidélisation (data/fidelite.json, data/infolettre.json)
# Ajout groupé. Le texte de la case de consentement vient de data/fidelite.json : le serveur (worker/src/infolettre.js) garde ce
# même texte et sa version comme preuve (Loi canadienne anti-pourriel, Loi 25) ; la case n'est jamais cochée d'avance.
# Le formulaire marche sans script (envoi classique vers le serveur, qui répond par une page) ; nav.js l'envoie sur place.
# Pages légales : aucun formulaire (leur CSP interdit tout envoi), un lien vers /infolettre/.
FID = json.loads((ROOT / "data/fidelite.json").read_text(encoding="utf-8"))
NLC = FID["consentement"]
assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", NLC["version"]) and "LMS Digital" in NLC["texte"] and "désabonner" in NLC["texte"], "data/fidelite.json : consentement incomplet"
assert ENDPOINT_CSP, "infolettre : contact.endpoint (https://…) requis dans data/catalogue.json"
NL_API = ENDPOINT_CSP.strip() + "/infolettre"
for _o in FID["infolettre"]["offres"]: assert _o in PLF, f"data/fidelite.json : forfait inconnu dans infolettre.offres ({_o})"
_RECO = FID["recommandation"]
RECO_ACTIF = _RECO.get("actif") is True and isinstance(_RECO.get("credit_cents"), int) and _RECO["credit_cents"] > 0
def nl_formulaire(source, n):
    """Formulaire d'inscription : courriel, case NON cochée (texte exact de data/fidelite.json), champ piège, état annoncé."""
    return (f'<form class="nl-f" method="post" action="{NL_API}" data-nl>'
            f'<input type="hidden" name="version" value="{E(NLC["version"])}"><input type="hidden" name="source" value="{E(source)}">'
            f'<p class="nl-piege" aria-hidden="true"><label>Ne rien écrire ici <input type="text" name="site_web" tabindex="-1" autocomplete="off"></label></p>'
            f'<div class="nl-l"><label class="sr" for="nl-c-{n}">Votre courriel</label>'
            f'<input class="nl-c" id="nl-c-{n}" type="email" name="courriel" required maxlength="160" autocomplete="email" inputmode="email" placeholder="vous@votreentreprise.ca" aria-describedby="nl-n-{n}">'
            f'<button class="nl-b" type="submit">M\'inscrire</button></div>'
            f'<label class="nl-ok" for="nl-k-{n}"><input id="nl-k-{n}" type="checkbox" name="consentement" value="1" required><span>{E(NLC["texte"])}</span></label>'
            f'<p class="nl-n" id="nl-n-{n}">{E(NLC["finalite"])} <a href="{RR}confidentialite.html#infolettre">Politique de confidentialité</a>. {E(NLC["expediteur"])}.</p>'
            f'<p class="nl-etat" role="status" aria-live="polite"></p></form>')
def nl_bloc_pied(legal=False):
    corps = (f'<p class="nl-lien"><a href="{RR}infolettre/">S\'inscrire à l\'infolettre</a></p>' if legal else nl_formulaire("pied", "p"))
    return (f'<section class="pg-pied-nl" aria-labelledby="nl-t-p"><div class="nl-t"><h2 id="nl-t-p">L\'infolettre</h2>'
            f'<p>Un guide, un conseil pratique, une offre. {E(FID["infolettre"]["cadence"])}.</p></div>{corps}</section>')
_pied_guides = pied
def pied(legal=False):
    h = _pied_guides()
    tete = '<div class="wrap pg-pied-in">'
    assert tete in h, "pied de page : conteneur introuvable, impossible d'y ajouter l'infolettre"
    h = h.replace(tete, tete + "\n    " + nl_bloc_pied(legal), 1)
    return h.replace("<li><a href=\"" + RR + "confidentialite.html\">", f'<li><a href="{RR}apres-la-mise-en-ligne/">Après la mise en ligne</a></li><li><a href="{RR}confidentialite.html">', 1)
# Fin des guides : la même inscription, là où le lecteur vient de finir sa lecture.
_gd_suite_base = _gd_suite
def _gd_suite(p):
    return (f'<section class="gd-nl" aria-labelledby="nl-t-g"><div class="wrap gd-nl-in"><div class="nl-t"><h2 id="nl-t-g">Le prochain guide, par courriel</h2>'
            f'<p>Un guide comme celui-ci, un conseil pratique, une offre. {E(FID["infolettre"]["cadence"])}.</p></div>{nl_formulaire("guide:" + p["cle"], "g")}</div></section>\n'
            + _gd_suite_base(p))
# Pages « infolettre » et « apres » : tête de page sans le ticket de prix (rien à vendre dans la tête de ces pages).
_tete_page_fid = tete_page
def tete_page(p):
    if p["cle"] not in ("infolettre", "apres"): return _tete_page_fid(p)
    sujets = [x.split("=", 1) for x in (p.get("sujets") or "").split(" ; ") if "=" in x]
    suj = ('<nav class="pg-sujets" aria-label="Sur cette page"><p>Sur cette page</p><ul>' + "".join(f'<li><a href="#{a.strip()}">{E(t.strip())}</a></li>' for a, t in sujets) + "</ul></nav>") if sujets else ""
    return f'''<header class="pg-tp">
  <div class="wrap">
    <div class="pg-tp-fil">{emb("forfaits" if p["cle"] == "apres" else "guides", "pg-tp-emb")}<nav class="pg-fil" aria-label="Fil d'Ariane"><ol><li><a href="{{{{ACCUEIL}}}}">Accueil</a></li><li><span aria-current="page">{E(p["nom"])}</span></li></ol></nav></div>
    <h1 class="pg-h1">{E(p["h1"])}</h1>
    <p class="pg-sous">{E(p["sous"])}</p>
    {suj}
  </div>
</header>'''
R["NL_FORM_PAGE"] = nl_formulaire("page", "i")
R["NL_CADENCE"] = E(FID["infolettre"]["cadence"])
R["NL_CATEGORIES"] = "".join(f'<li><b>{E(c["nom"])}</b><span>{E(c["texte"])}</span></li>' for c in FID["categories"])
R["TRANQ_MOIS"] = prix(PLF["tranquillite"]["prix"])
# Programme de recommandation : annoncé seulement si data/fidelite.json › recommandation est actif avec un crédit (décision de Simon).
R["APRES_RECO"] = (f'<article class="ap-c"><p class="ap-k">Recommandation</p><h3>Un client en amène un autre</h3>'
                   f'<p>Chaque client reçoit un lien personnel. Quand le projet recommandé est payé au complet, un crédit de {prix(_RECO["credit_cents"] / 100)} est porté à son compte et s\'applique tout seul à sa prochaine facture.</p>'
                   f'<p class="ap-q">Pour tous les clients · crédit non remboursable en argent</p></article>') if RECO_ACTIF else ""
# data/infolettre.json : ce que le serveur met dans le numéro mensuel, tiré des guides (jamais inventé). Le conseil d'un guide :
# sa ligne d'en-tête « conseil: Phrase courte. Explication. » si elle existe ; sinon sa première puce « <li><b>Phrase complète.</b>
# Explication complète.</li> » (les deux finissent par un point, sans montant variable). Un guide sans l'un ni l'autre n'a pas de conseil.
def _nl_conseil(g):
    c = (g.get("conseil") or "").strip()
    if c:
        m = re.match(r"(.+?[.?!])\s+(.+)$", c)
        assert m and len(c) <= 320, f"{g['cle']} : conseil: « Phrase courte. Explication. » (320 caractères au plus)"
        return {"titre": m.group(1), "texte": m.group(2)}
    for m in re.finditer(r"<li><b>(.*?)</b>(.*?)</li>", g["corps"], re.S):
        if "{{" in m.group(0) or "<!--" in m.group(0): continue
        t, x = _txt(m.group(1)).strip(), _txt(m.group(2)).strip()
        if re.search(r"[.?!]$", t) and re.match(r"[A-ZÀ-Ý]", x) and re.search(r"[.?!]$", x) and 40 <= len(t) + len(x) <= 320: return {"titre": t, "texte": x}
    return None
_NL_GUIDES = [{"cle": g["cle"], "chemin": g["chemin"], "titre": g["h1"], "resume": g["resume"], "sujet": g["sujet"], "publie": g["publie"], "maj": g["maj"],
               "ordre": int(g.get("ordre") or 99), "lecture": g["lecture"], "conseil": _nl_conseil(g)} for g in GUIDES]
_nl_json = json.dumps({"note": "Fichier généré par tools/build.py à partir de src/guides : ne pas modifier à la main. Lu par worker/src/infolettre.js (numéro mensuel).",
                       "guides": _NL_GUIDES}, ensure_ascii=False, indent=1) + "\n"
_nl_f = ROOT / "data/infolettre.json"
if not _nl_f.exists() or _nl_f.read_text(encoding="utf-8") != _nl_json:
    _nl_f.write_text(_nl_json, encoding="utf-8"); print("data/infolettre.json :", len(_NL_GUIDES), "guides,", sum(1 for g in _NL_GUIDES if g["conseil"]), "conseils")

# ---------------------------------------------------------------- images de partage (aperçus de liens : iMessage, Facebook, WhatsApp…)
# tools/partage.py : une image 1200 × 630 par page, par guide et par modèle (liens de prospection du serveur), faite en code.
# Refaite seulement si son empreinte (textes, couleurs, script) a changé et si Playwright est là ; sinon l'image en place reste.
import partage
CARTES_PARTAGE = partage.cartes_site(PAGES, GUIDES, cat, EMB)
IMGS_PARTAGE = partage.preparer(CARTES_PARTAGE, tout=os.environ.get("LMS_PARTAGE_TOUT") == "1")
IMG_PAGE = {c["cle"]: c for c in CARTES_PARTAGE if c["fichier"] in IMGS_PARTAGE}
def img_partage(cle):
    """(adresse absolue avec ?v=, texte de remplacement) de l'image d'une page : la sienne, sinon celle de l'accueil."""
    c = IMG_PAGE.get(cle) or IMG_PAGE.get("accueil")
    if c: return f'{BASE}{c["fichier"]}?v={IMGS_PARTAGE[c["fichier"]]}', c["alt"]
    return (BASE + IMG_PARTAGE, "LMS Digital : sites web par métier, boutiques en ligne et logos, à Gatineau") if (ROOT / IMG_PARTAGE).exists() else (None, None)

# ---------------------------------------------------------------- rendu
GAB = (ROOT / "src/gabarit.html").read_text(encoding="utf-8")
# Anciens liens à ancre de la page unique (courriels, signets) : redirigés tout de suite vers la bonne page.
ANCRES = {"demarrer": "soumission/", "templates": "sites/", "marque": "marque/", "mise-en-ligne": "mise-en-ligne/", "prix": "soumission/#prix",
          "realisations": "realisations/", "faq": "faq/", "boutiques": "boutique/", "processus": "sites/#processus"}
REDIRECTION = ('<script>(function(){var h=location.hash.slice(1),r=' + json.dumps(ANCRES, separators=(",", ":"))
               + ',d=r[h]||(/^t-[a-z0-9-]+$/.test(h)?"sites/#"+h:"");if(d)location.replace(d)})()</script>')

# Typographie québécoise (data/typo.json, tools/typo.py) : espace insécable avant « : ; ? ! » et à l'intérieur des guillemets,
# entre un nombre et « $ », « % », « h » ou « min », dans les milliers, pour qu'un signe ou une unité ne commence jamais une
# ligne. Seulement dans le texte : balises, attributs, <script>, <style>, <textarea> et commentaires restent tels quels.
# Les mêmes règles servent au texte écrit par les scripts (assets/js/typo.js) et au serveur (worker/src/typo.js) : la liste y
# est recopiée ici, à chaque génération.
typo = TYPO.fr_html
_n, _err = TYPO.verifier()
assert not _err, "data/typo.json : exemples faux " + repr(_err)
for _f in TYPO.synchroniser(): print(f"{_f} : règles typographiques recopiées de data/typo.json")

def rendre(p, contenu, legal=False):
    cle = p["cle"]
    racine = "../" * p["chemin"].count("/")
    scripts = (p.get("scripts") or "").split()
    css = ["site"] if not legal else ["legal"]
    css += [c for c in (p.get("css") or "").split() if c not in css]
    css.append("pages")
    feuilles = "\n".join(f'<link rel="stylesheet" href="{RR}assets/css/{c}.css?v={{{{BUILD}}}}">' for c in css)
    # typo.js (espaces insécables du texte écrit par les scripts) : avant apercus.js, marque.js et site.js, là où ils servent
    avant = ["typo"] if {"apercus", "marque", "site"} & set(scripts) else []
    js = "" if legal else "\n".join(f'<script defer src="{RR}assets/js/{s}.js?v={{{{BUILD}}}}"></script>' for s in ["nav"] + avant + scripts)
    titre = phase(p["titre"])
    img, alt = img_partage(cle)
    og_img = (f'<meta property="og:image" content="{E(img)}">\n<meta property="og:image:secure_url" content="{E(img)}">\n<meta property="og:image:type" content="image/jpeg">\n'
              f'<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n<meta property="og:image:alt" content="{E(alt)}">\n'
              f'<meta name="twitter:card" content="summary_large_image">\n<meta name="twitter:image" content="{E(img)}">\n<meta name="twitter:image:alt" content="{E(alt)}">'
              if img else '<meta name="twitter:card" content="summary">')
    V = {
        "CLE": cle, "CLASSE": f"pg-{cle}", "TITRE": E(remplacer(titre, R)), "DESCRIPTION": E(remplacer(phase(p["description"]), R)),
        "OG_TITRE": E(remplacer(phase(p.get("og_titre") or titre.split(" | ")[0]), R)), "CANONICAL": BASE + p["chemin"], "OG_IMAGE": og_img,
        "OG_TYPE": "article" if p.get("guide") == "article" else "website",
        "PRECHARGE": "" if legal else f'<link rel="preload" href="{RR}assets/fonts/bricolage-grotesque.woff" as="font" type="font/woff" crossorigin>\n<link rel="preload" href="{RR}assets/fonts/instrument-sans.woff" as="font" type="font/woff" crossorigin>'
                     + ('\n<link rel="preconnect" href="https://images.unsplash.com">' if "apercus" in scripts else ""),
        "CSS": feuilles, "REDIRECTION": REDIRECTION if cle == "accueil" else "",
        "ENTETE": entete(p), "TETE_PAGE": "" if (cle == "accueil" or legal) else tete_page(p),
        "CONTENU": contenu, "FAQ": "" if legal else faq_bloc(p), "SUITE": suite(p),
        "PIED": pied(legal or cle == "infolettre"), "DOCK": menu(p), "EXTRA": "",
        "CATALOGUE_BLOC": f'<script type="application/json" id="catalogue">{catjson}</script>' if ("site" in scripts or "marque" in scripts) else "",
        "SCRIPTS": js, "STATS": "" if legal else R["STATS"],
    }
    # pages légales : les deux polices principales préchargées aussi. Sans script, le navigateur y rétablit seul la position au
    # rechargement ; une police arrivée après la première image décalait le texte pendant une ou deux images.
    if legal: V["PRECHARGE"] = "\n".join(f'<link rel="preload" href="{RR}assets/fonts/{x}.woff" as="font" type="font/woff" crossorigin>' for x in ("bricolage-grotesque", "instrument-sans"))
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
delais = "<ul>" + "".join(f'<li><b>{E(g["nom"])}</b> : {E(g["delai"])}, {g["corrections"]} série{"s" if g["corrections"] > 1 else ""} de corrections incluse{"s" if g["corrections"] > 1 else ""}.</li>' for g in cat["gammes"]) + "</ul>"
LEGAL = {
    "confidentialite": ("Politique de confidentialité", "Renseignements personnels",
                        "Quels renseignements LMS Digital recueille, pourquoi, avec qui ils sont partagés et comment exercer vos droits (Loi 25)."),
    "conditions": ("Conditions de service et de vente", "Conditions",
                   "Prix, dépôt, délais, corrections, abonnements, propriété des fichiers, annulation et garantie des services de LMS Digital."),
}
# Conditions versionnées (LPC, art. 54.6 et 54.7 : le client garde la version qu'il a acceptée). La version en vigueur
# (entreprise.legal_maj) est figée une fois pour toutes dans src/legal/versions/conditions-<AAAA-MM-JJ>.html (texte rendu,
# coordonnées et délais compris) et publiée à une adresse permanente, /conditions-<AAAA-MM-JJ>.html. Le serveur note la version
# avec la soumission (figer.js) et en envoie le lien au client après le paiement (parcours.js). Texte changé sans nouvelle date :
# arrêt, car une version publiée ne change jamais.
VERSIONS = ROOT / "src/legal/versions"
VERSION_CONDITIONS = ENT["legal_maj"]
assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", VERSION_CONDITIONS), "entreprise.legal_maj : AAAA-MM-JJ attendu"
_mots = lambda h: re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", h)).replace(NB, " ")).strip()
def figer_conditions(texte):
    fige = remplacer(texte, {k: v for k, v in R.items() if k != "STATS"})
    assert not re.findall(r"\{\{[A-Z_0-9:]+\}\}", fige), "conditions : variable non remplacée"
    f = VERSIONS / f"conditions-{VERSION_CONDITIONS}.html"
    if not f.exists():
        VERSIONS.mkdir(parents=True, exist_ok=True)
        f.write_text(fige.strip() + "\n", encoding="utf-8")
        print(f"{f.relative_to(ROOT)} : nouvelle version des conditions, figée")
    elif _mots(f.read_text(encoding="utf-8")) != _mots(fige):
        raise SystemExit(f"Les conditions ont changé, mais pas entreprise.legal_maj ({VERSION_CONDITIONS}) : des clients ont peut-être déjà accepté "
                         f"la version figée dans {f.relative_to(ROOT)}. Mettez à jour legal_maj et legal_maj_texte dans data/catalogue.json "
                         "(nouvelle version), ou, si cette version n'a jamais été publiée, supprimez ce fichier.")

for nom, (titre, sur, desc) in LEGAL.items():
    texte = (ROOT / f"src/legal/{nom}.html").read_text(encoding="utf-8")
    texte = remplacer(texte, {"GAMMES_DELAIS": delais, "MAJ": E(ENT["legal_maj_texte"])})
    permanente = ""
    if nom == "conditions":
        figer_conditions(texte)
        permanente = f' · <a href="conditions-{VERSION_CONDITIONS}.html">adresse permanente de cette version</a>'
    contenu = f'''<div class="lg">
  <nav class="pg-fil" aria-label="Fil d'Ariane"><ol><li><a href="{{{{ACCUEIL}}}}">Accueil</a></li><li><span aria-current="page">{E(titre)}</span></li></ol></nav>
  <p class="lg-k">{E(sur)}</p>
  <h1>{E(titre)}</h1>
  <p class="lg-maj">Dernière mise à jour : {E(ENT["legal_maj_texte"])}{permanente}</p>
  {texte}
</div>'''
    p = {"cle": nom, "chemin": f"{nom}.html", "nom": titre, "nom_court": "Pages légales", "titre": f"{titre} | {ENT['nom_commercial']}", "description": desc, "scripts": ""}
    page = rendre(p, contenu, legal=True)
    (ROOT / f"{nom}.html").write_text(page, encoding="utf-8")
    ECRITS.append((f"{nom}.html", f"{nom}.html"))
    print(f"{nom}.html :", len(page), "octets")
# Chaque version figée des conditions, à son adresse permanente (lien envoyé au client qui l'a acceptée).
for f in sorted(VERSIONS.glob("conditions-*.html")):
    v = f.stem.removeprefix("conditions-")
    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", v), f"{f.name} : conditions-AAAA-MM-JJ.html attendu"
    vt = date_fr(v)
    etat_v = ("C'est la version en vigueur." if v == VERSION_CONDITIONS
              else 'Version en vigueur : <a href="conditions.html">conditions de service et de vente</a>.')
    contenu = f'''<div class="lg">
  <nav class="pg-fil" aria-label="Fil d'Ariane"><ol><li><a href="{{{{ACCUEIL}}}}">Accueil</a></li><li><a href="conditions.html">Conditions de service et de vente</a></li><li><span aria-current="page">Version du {vt}</span></li></ol></nav>
  <p class="lg-k">Conditions</p>
  <h1>Conditions de service et de vente</h1>
  <p class="lg-maj">Version du {vt}, à conserver : ce texte ne change plus. {etat_v}</p>
  {f.read_text(encoding="utf-8")}
</div>'''
    p = {"cle": f"conditions-{v}", "chemin": f"conditions-{v}.html", "nom": f"Conditions, version du {vt}", "nom_court": "Pages légales",
         "titre": f"Conditions, version du {vt} | {ENT['nom_commercial']}",
         "description": f"Conditions de service et de vente de LMS Digital, version du {vt} : le texte figé, tel que l'ont accepté les clients de cette version.", "scripts": ""}
    page = rendre(p, contenu, legal=True)
    (ROOT / p["chemin"]).write_text(page, encoding="utf-8")
    ECRITS.append((p["chemin"], p["chemin"]))
    print(f"{p['chemin']} :", len(page), "octets")
print(len(show), "modèles métier ·", len(shops), "boutiques · rabais annoncé", RABAIS, "% (" + str(_rabais.count(RABAIS)) + " produits sur " + str(len(_rabais)) + ")")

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
