#!/usr/bin/env python3
"""Images de partage des liens (aperçus d'iMessage, Facebook, Messenger, WhatsApp, LinkedIn, Slack…), faites en code.

Aucune image générée par IA : HTML et CSS rendus par Chromium (Playwright), avec le logo, les polices du site (assets/fonts,
licences OFL) et ses couleurs ; les maquettes des modèles sont les vrais mini-sites d'assets/js/apercus.js, au nom de « Votre
entreprise », leurs photos remplacées par des aplats aux couleurs du modèle (aucune requête vers Unsplash).

Images (1200 × 630, JPEG de base non progressif, sRGB, moins de 300 ko), dans assets/img/partage/ :
  accueil.jpg (aussi copiée en assets/img/partage-lms-digital.jpg, l'ancienne adresse, pour les partages déjà faits),
  une par page (sites, boutique, marque, mise-en-ligne, forfaits, realisations, faq, soumission, guides),
  une par guide (guide-<clé>.jpg) et une par modèle du catalogue (modeles/<id>.jpg : liens de prospection du serveur, /v).

Chaque image a une empreinte (ses textes, ses couleurs et ce script) gardée dans tools/partage.json : tools/build.py appelle
preparer() à chaque génération et ne refait que les images dont l'empreinte a changé (un titre corrigé, un modèle ajouté).
Sans Playwright (tâche GitHub du 1er avril), les images en place sont gardées, avec un avertissement.

Usage : python3 tools/build.py              refait les images dont l'empreinte a changé, puis les pages
        python3 tools/partage.py --tout     les refait toutes (puis lance tools/build.py)
        python3 tools/partage.py --planche <fichier.jpg>   planche-contact de toutes les images, pour les regarder d'un coup"""
import hashlib, html, io, json, pathlib, re, sys
from urllib.parse import urlsplit, unquote

ROOT = pathlib.Path(__file__).resolve().parent.parent
DOSSIER = "assets/img/partage"
ANCIENNE = "assets/img/partage-lms-digital.jpg"        # adresse d'avant : gardée (Facebook garde l'image des partages déjà faits)
MANIFESTE = ROOT / "tools/partage.json"
L, H = 1200, 630
MAX_OCTETS = 300 * 1024                                # WhatsApp ignore les images plus lourdes
HOTE = "http://lms.local/"                             # adresse fictive servie par Playwright à partir du dépôt (aucun port ouvert)
E = lambda s: html.escape(str(s), quote=True)
NB = "\u00a0"

def typo(t):
    """Espace insécable avant : ; ? ! » et après « (comme les pages), pour qu'un signe ne commence jamais une ligne."""
    return re.sub(r"« ", "«" + NB, re.sub(r" ([:;?!»])", NB + r"\1", str(t)))

# ---------------------------------------------------------------- logo et couleurs du site
ENCRE, PAPIER, SIGNAL, SIGNAL_F = "#121417", "#F4F1EA", "#FF5B23", "#B03A0B"
MARQUE = ('<g transform="translate(12 12) scale(0.75)"><path d="M19 10h16a9 9 0 0 1 9 9v33h33a9 9 0 0 1 9 9v16a9 9 0 0 1-9 9H19a9 9 0 0 1-9-9V19a9 9 0 0 1 9-9z" fill="#F6F3EC"/>'
          '<rect x="54" y="8" width="34" height="34" rx="9" fill="#FF5B23"/></g>')
def logo(clair=True):
    """Logo LMS Digital : carré foncé (bordé sur fond foncé), « LMS Digital »."""
    bord = ' stroke="rgba(255,255,255,.16)" stroke-width="2"' if clair else ""
    return (f'<div class="logo"><svg viewBox="0 0 96 96"><rect x="1" y="1" width="94" height="94" rx="22" fill="#14161A"{bord}/>{MARQUE}</svg>'
            f'<span>LMS <b>Digital</b></span></div>')

# ---------------------------------------------------------------- cartes : ce que montre chaque image
def _sous(p):
    """Sous-titre court d'une page : sa carte ou son menu, sans montant (un prix changerait au 1er avril, l'image non)."""
    for k in ("carte", "menu", "sous"):
        v = (p.get(k) or "").strip()
        if v and "{{" not in v and "$" not in v: return v
    return ""

def cartes_site(pages, guides, cat, emb, ordre=("sites", "boutique", "marque", "mise-en-ligne", "forfaits", "realisations", "faq", "soumission", "guides")):
    """Une carte par page (accueil, sections, liste des guides), par guide et par modèle. pages : en-têtes de build.py (PAGES)."""
    tpl = {t["id"]: t for t in cat["templates"]}
    def mini(i):
        t = tpl[i]; a = t["apercu"]
        return {"id": i, "mise": a["mise"], "pal": a["pal"], "polices": a["polices"]}
    ess = next((g for g in cat["gammes"] if g["id"] == "essentiel"), cat["gammes"][0])
    m = re.search(r'<ol class="ccm-l">(.*?)</ol>', pages["soumission"].get("corps", ""), re.S)       # « Votre projet en 4 étapes »
    etapes = [html.unescape(re.sub(r"<[^>]+>", "", x)) for x in re.findall(r"<li><b>(.*?)</b>", m.group(1))] if m else []
    c = [{"cle": "accueil", "fichier": f"{DOSSIER}/accueil.jpg", "genre": "accueil",
          "k": "Agence web · Gatineau", "t": "Le bon site web pour votre métier.", "s": "Sites par métier, boutiques en ligne et logos, pour les PME de l'Outaouais.",
          "bureau": mini("charpente-portfolio"), "tel": mini("deneigement-saison"),
          "alt": "LMS Digital, agence web à Gatineau : le bon site web pour votre métier"}]
    for cle in ordre:
        p = pages[cle]
        x = {"cle": cle, "fichier": f"{DOSSIER}/{cle}.jpg", "genre": "section", "k": "Agence web · Gatineau", "t": p["h1"], "s": _sous(p),
             "emb": emb.get(cle, ""), "alt": f"{p['h1']} : LMS Digital, création de sites web à Gatineau"}
        if cle == "sites": x["vitrine"] = [mini("toiture-soumission"), mini("charpente-portfolio"), mini("resto-reservation")]
        if cle == "boutique": x["bureau"], x["tel"] = mini("boutique-locale"), mini("boutique-dropshipping")
        if cle == "realisations":          # captures de nos réalisations (leur empreinte : une capture changée refait l'image)
            x["captures"] = [[f, version(f), d] for f, d in (("assets/img/realisations/scellant-accueil.jpg", "scellantdeneigementxtra.com"),
                                                             ("assets/img/realisations/jessiclean-accueil.jpg", "jessiclean.ca"))]
        if cle == "guides": x["titres"] = [g["h1"] for g in guides][:4]
        if cle == "soumission" and len(etapes) == 4: x["etapes"] = etapes
        if cle == "faq": x["bulles"] = ["Combien coûte mon site ?", "Le prix est affiché, avant taxes.", "En combien de temps ?", f"Prêt dès {ess['delai']}."]
        c.append(x)
    for g in guides:
        c.append({"cle": g["cle"], "fichier": f"{DOSSIER}/{g['cle']}.jpg", "genre": "guide", "k": "Guide · " + g["sujet"], "t": g["h1"],
                  "emb": emb.get("guides", ""), "alt": f"Guide de LMS Digital, « {g['h1']} »"})
    for t in cat["templates"]:
        c.append({"cle": "modele-" + t["id"], "fichier": f"{DOSSIER}/modeles/{t['id']}.jpg", "genre": "modele",
                  "k": "Exemple · " + t["metier"], "t": t["type"], "s": t["accroche"], "m": mini(t["id"]),
                  "alt": alt_modele(t)})
    return c

def alt_modele(t):
    """Texte de remplacement de l'image d'un modèle (worker/src/partage.js › ptApercu compose le même texte pour les liens /v)."""
    return f"Maquette du modèle « {t['type']} » ({t['metier']}) aux couleurs du modèle, par LMS Digital"

# ---------------------------------------------------------------- empreintes et manifeste
SCRIPT = hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest()[:16]
def empreinte(carte):
    return hashlib.sha256((SCRIPT + json.dumps(carte, ensure_ascii=False, sort_keys=True)).encode()).hexdigest()[:16]

def lire_manifeste():
    try: return json.loads(MANIFESTE.read_text(encoding="utf-8"))
    except (OSError, ValueError): return {}

def version(fichier):
    """8 caractères de l'empreinte du fichier : ajoutés à l'adresse (?v=…) pour que les robots reprennent une image changée."""
    f = ROOT / fichier
    return hashlib.sha256(f.read_bytes()).hexdigest()[:8] if f.is_file() else ""

def preparer(cartes, tout=False, generer=True):
    """Refait les images dont l'empreinte a changé (si Playwright est là), puis rend {fichier: version} des images présentes."""
    man = lire_manifeste()
    a_faire = [c for c in cartes if tout or man.get(c["fichier"]) != empreinte(c) or not (ROOT / c["fichier"]).is_file()]
    if a_faire and generer:
        try:
            import playwright.sync_api  # noqa: F401
            from PIL import Image  # noqa: F401
        except ImportError:
            print(f"Avertissement : {len(a_faire)} image(s) de partage à refaire, mais Playwright ou Pillow est absent : images en place gardées "
                  "(lancer python3 tools/partage.py sur un poste qui les a)", file=sys.stderr)
        else:
            rendre(a_faire)
            for c in a_faire: man[c["fichier"]] = empreinte(c)
            vivantes = {c["fichier"] for c in cartes}
            man = {k: v for k, v in sorted(man.items()) if k in vivantes}
            MANIFESTE.write_text(json.dumps(man, indent=1, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8")
    return {c["fichier"]: version(c["fichier"]) for c in cartes if (ROOT / c["fichier"]).is_file()}

# ---------------------------------------------------------------- dessin
CSS = f"""
@import url({HOTE}assets/css/polices.css);
html,body{{margin:0;width:{L}px;height:{H}px;overflow:hidden}}
*{{box-sizing:border-box}}
body{{position:relative;background:{ENCRE};color:{PAPIER};font:400 20px "Instrument Sans",sans-serif;-webkit-font-smoothing:antialiased}}
.logo{{display:flex;align-items:center;gap:14px;font:700 30px "Bricolage Grotesque";letter-spacing:-.02em;white-space:nowrap}}
.logo svg{{width:54px;height:54px;flex:none}}.logo b{{font-weight:500}}
.k{{font:600 21px "Instrument Sans";letter-spacing:.08em;text-transform:uppercase;color:{SIGNAL}}}
h1{{margin:0;font:700 66px/.98 "Bricolage Grotesque";letter-spacing:-.045em;text-wrap:balance}}
.s{{margin:0;font:italic 33px/1.12 "Instrument Serif";color:#CFC8BC;text-wrap:pretty}}
.u{{font:600 23px "Instrument Sans";color:#A3AAB5;letter-spacing:.01em}}.u b{{color:{PAPIER};font-weight:600}}
.fond{{position:absolute;inset:0;overflow:hidden;z-index:0}}
.fond i{{position:absolute;border-radius:50%;filter:blur(60px)}}
.emb .k2{{fill:var(--ek)}}.emb .p{{fill:var(--ep)}}.emb .s2{{fill:var(--es)}}.emb .ln{{stroke:var(--ek)}}.emb .lp{{stroke:var(--ep)}}
.emb .o3{{opacity:.35}}.emb .o4{{opacity:.4}}.emb .o5{{opacity:.55}}
/* fenêtres : navigateur et téléphone */
.fen{{position:absolute;border-radius:14px;overflow:hidden;background:#fff;box-shadow:0 0 0 1px rgba(255,255,255,.10),0 40px 80px -30px rgba(0,0,0,.65),0 18px 36px -20px rgba(0,0,0,.5)}}
.fen .barre{{height:34px;display:flex;align-items:center;gap:7px;padding:0 14px;background:#E9E6DF;color:#5A5F67;font:500 14px "Instrument Sans"}}
.fen .barre i{{width:11px;height:11px;border-radius:50%;background:#CFCAC0}}
.fen .barre span{{margin-left:14px;flex:1;max-width:300px;height:22px;border-radius:11px;background:#F8F6F1;display:flex;align-items:center;gap:6px;padding:0 12px}}
.fen .barre svg{{width:11px;height:11px}}
.vue{{position:relative;overflow:hidden;background:#F1EFEA}}
.vue>.ech{{position:absolute;left:0;top:0;transform-origin:0 0}}
.tel{{position:absolute;border-radius:34px;padding:8px;background:#0D0E10;box-shadow:0 0 0 1px rgba(255,255,255,.12) inset,0 0 0 1px rgba(255,255,255,.08),0 40px 70px -26px rgba(0,0,0,.75)}}
.tel::before{{content:"";position:absolute;z-index:4;top:15px;left:50%;width:30%;height:16px;transform:translateX(-50%);border-radius:99px;background:#0D0E10}}
.tel .vue{{width:100%;height:100%;border-radius:27px}}
"""

ICONE_CADENAS = '<svg viewBox="0 0 24 24"><path d="M7 11V8a5 5 0 0 1 10 0v3" fill="none" stroke="#5A5F67" stroke-width="2.6" stroke-linecap="round"/><rect x="4" y="10" width="16" height="12" rx="3" fill="#5A5F67"/></svg>'

def fenetre(m, x, y, l, h, adresse="votreentreprise.ca", rot=0):
    """Navigateur qui montre le mini-site d'un modèle (rendu à 1280 px puis réduit)."""
    s = l / 1280
    return (f'<div class="fen" style="left:{x}px;top:{y}px;width:{l}px;height:{h}px;transform:rotate({rot}deg)">'
            f'<div class="barre"><i></i><i></i><i></i><span>{ICONE_CADENAS}{E(adresse)}</span></div>'
            f'<div class="vue" style="height:{h - 34}px"><div class="ech" style="transform:scale({s:.4f})" data-tpl="{m["id"]}" data-dev="d"></div></div></div>')

def telephone(m, x, y, l, rot=0):
    """Téléphone qui montre le mini-site à 390 px, sous une barre d'état à la couleur du site (l'encoche ne cache pas le logo)."""
    h = round(l * 19.5 / 9)
    s = (l - 16) / 390
    return (f'<div class="tel" style="left:{x}px;top:{y}px;width:{l}px;height:{h}px;transform:rotate({rot}deg)">'
            f'<div class="vue" style="background:{m["pal"][0]}"><div class="ech" style="top:{round(l * .15)}px;transform:scale({s:.4f})" data-tpl="{m["id"]}" data-dev="p"></div></div></div>')

def emb_svg(svg, taille, k=PAPIER, p=ENCRE, s=SIGNAL):
    return (f'<svg class="emb" viewBox="0 0 64 64" style="width:{taille}px;height:{taille}px;--ek:{k};--ep:{p};--es:{s};overflow:visible">'
            + svg.replace('class="k ', 'class="k2 ').replace('class="k"', 'class="k2"').replace('class="s ', 'class="s2 ').replace('class="s"', 'class="s2"') + "</svg>")

def lueur(*taches):
    return '<div class="fond">' + "".join(f'<i style="left:{x}px;top:{y}px;width:{r}px;height:{r}px;background:{c};opacity:{o}"></i>' for x, y, r, c, o in taches) + "</div>"

def pied(couleur="#A3AAB5", fort=PAPIER, ville=False):
    return f'<div class="u" style="color:{couleur}"><b style="color:{fort}">lmsdigital.ca</b>{" · Gatineau" if ville else ""}</div>'

def page_accueil(c):
    return f"""{lueur((700, -160, 620, SIGNAL, .20), (-200, 420, 520, "#2F6BFF", .10))}
<div style="position:absolute;inset:0;padding:54px 0 50px 68px;display:flex;flex-direction:column;width:640px;z-index:2">
  {logo()}
  <div style="margin-top:auto"><div class="k">{E(typo(c["k"]))}</div>
  <h1 style="margin-top:16px;font-size:80px">{E(typo(c["t"]))}</h1>
  <p class="s" style="margin-top:20px;font-size:32px;max-width:540px">{E(typo(c["s"]))}</p></div>
  <div style="margin-top:auto">{pied()}</div>
</div>
{fenetre(c["bureau"], 650, 92, 640, 430)}
{telephone(c["tel"], 900, 250, 196)}"""

def page_section(c):
    cle = c["cle"]
    visuel = ""
    if cle == "sites":
        a, b, d = c["vitrine"]
        visuel = telephone(a, 650, 150, 172, -4) + telephone(d, 1010, 150, 172, 4) + telephone(b, 828, 96, 184)
    elif cle == "boutique":
        visuel = fenetre(c["bureau"], 690, 96, 600, 420) + telephone(c["tel"], 620, 220, 190)
    elif cle == "realisations":
        (a, _, da), (b, _, db) = c["captures"]
        visuel = (f'<div class="fen" style="left:690px;top:70px;width:560px;height:440px"><div class="barre"><i></i><i></i><i></i><span>{ICONE_CADENAS}{E(da)}</span></div>'
                  f'<img src="{HOTE}{a}" style="display:block;width:560px"></div>'
                  f'<div class="fen" style="left:620px;top:250px;width:470px;height:360px"><div class="barre"><i></i><i></i><i></i><span>{ICONE_CADENAS}{E(db)}</span></div>'
                  f'<img src="{HOTE}{b}" style="display:block;width:470px"></div>')
    elif cle == "marque":
        tuiles = [("#121417", "#F4F1EA", "A", "Fraunces", 700), ("#FF5B23", "#121417", "Lb", "Bricolage Grotesque", 800),
                  ("#F4F1EA", "#2F5D50", "Ré", "Syne", 800), ("#2F6BFF", "#FFFFFF", "N", "Archivo", 900)]
        cases = "".join(f'<div style="width:190px;height:190px;border-radius:30px;background:{f};color:{t};display:grid;place-items:center;'
                        f'font:{w} 86px/1 \'{p}\';letter-spacing:-.04em;box-shadow:0 0 0 1px rgba(255,255,255,.12),0 30px 50px -28px rgba(0,0,0,.7)">{E(x)}</div>'
                        for f, t, x, p, w in tuiles)
        visuel = f'<div style="position:absolute;left:740px;top:96px;display:grid;grid-template-columns:repeat(2,190px);gap:24px;transform:rotate(-4deg)">{cases}</div>'
    elif cle == "mise-en-ligne":
        lignes = "".join(f'<div style="display:flex;align-items:center;gap:14px;font:600 25px \'Instrument Sans\'"><span style="width:34px;height:34px;border-radius:50%;background:{SIGNAL};display:grid;place-items:center">'
                         f'<svg viewBox="0 0 24 24" width="20" height="20"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#121417" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></span>{E(x)}</div>'
                         for x in ("Domaine à votre nom", "Cadenas HTTPS", "Conforme à la Loi 25", "Fiche Google"))
        visuel = (f'<div style="position:absolute;left:640px;top:120px;width:500px;padding:26px;border-radius:24px;background:#1B1F26;box-shadow:0 0 0 1px rgba(255,255,255,.08),0 40px 70px -30px rgba(0,0,0,.7)">'
                  f'<div style="display:flex;align-items:center;gap:12px;height:62px;padding:0 20px;border-radius:31px;background:#F8F6F1;color:#121417;font:600 26px \'Instrument Sans\'">'
                  f'<svg viewBox="0 0 24 24" width="22" height="22"><path d="M7 11V8a5 5 0 0 1 10 0v3" fill="none" stroke="#121417" stroke-width="2.6" stroke-linecap="round"/><rect x="4" y="10" width="16" height="12" rx="3" fill="#121417"/></svg>'
                  f'votreentreprise.ca<span style="margin-left:auto;padding:6px 14px;border-radius:99px;background:#1FA889;color:#fff;font:600 18px \'Instrument Sans\'">Libre</span></div>'
                  f'<div style="display:grid;gap:18px;margin-top:28px;padding:0 6px">{lignes}</div></div>')
    elif cle == "forfaits":
        cartes = "".join(f'<div style="display:flex;align-items:center;gap:18px;padding:22px 24px;border-radius:22px;background:{"#FF5B23" if i == 0 else "#1B1F26"};color:{"#121417" if i == 0 else PAPIER};'
                         f'box-shadow:0 0 0 1px rgba(255,255,255,.08),0 30px 60px -30px rgba(0,0,0,.7)"><b style="font:700 30px \'Bricolage Grotesque\';letter-spacing:-.02em">{E(n)}</b>'
                         f'<span style="margin-left:auto;font:600 19px \'Instrument Sans\';opacity:.8">{E(d)}</span></div>'
                         for i, (n, d) in enumerate((("Hébergement", "chaque mois"), ("Courriel pro", "à votre nom"), ("Référencement local", "sur Google"), ("Réseaux sociaux", "faits pour vous"))))
        visuel = f'<div style="position:absolute;left:660px;top:104px;width:470px;display:grid;gap:16px">{cartes}</div>'
    elif cle == "faq":
        bulles = "".join(f'<div style="justify-self:{"end" if i % 2 else "start"};max-width:440px;padding:18px 24px;border-radius:26px;border-{"bottom-right" if i % 2 else "bottom-left"}-radius:8px;'
                         f'background:{SIGNAL if i % 2 else "#1B1F26"};color:{"#121417" if i % 2 else PAPIER};font:600 27px/1.2 \'Instrument Sans\';box-shadow:0 24px 40px -26px rgba(0,0,0,.7)">{E(typo(q))}</div>'
                         for i, q in enumerate(c["bulles"]))
        visuel = f'<div style="position:absolute;left:640px;top:110px;width:500px;display:grid;gap:16px">{bulles}</div>'
    elif cle == "soumission":
        etapes = "".join(f'<div style="display:flex;align-items:center;gap:16px;font:600 25px \'Instrument Sans\';color:{PAPIER if i < 1 else "#A3AAB5"}">'
                         f'<span style="width:40px;height:40px;border-radius:50%;display:grid;place-items:center;font:700 20px \'Bricolage Grotesque\';'
                         f'background:{SIGNAL if i < 1 else "transparent"};color:{"#121417" if i < 1 else "#A3AAB5"};box-shadow:inset 0 0 0 2px {SIGNAL if i < 1 else "#3A414C"}">{i + 1}</span>{E(x)}</div>'
                         for i, x in enumerate(c.get("etapes") or ("Composez votre site", "Payez le dépôt", "Envoyez textes et photos", "Approuvez, on met en ligne")))
        barres = "".join(f'<div style="display:flex;gap:14px;align-items:center"><i style="display:block;height:12px;width:{w}px;border-radius:6px;background:#3A414C"></i>'
                         f'<i style="display:block;margin-left:auto;height:12px;width:{v}px;border-radius:6px;background:#3A414C"></i></div>' for w, v in ((190, 70), (150, 60), (210, 80)))
        visuel = (f'<div style="position:absolute;left:650px;top:84px;width:480px;padding:30px;border-radius:26px;background:#1B1F26;box-shadow:0 0 0 1px rgba(255,255,255,.08),0 40px 70px -30px rgba(0,0,0,.7)">'
                  f'<div style="display:grid;gap:16px">{etapes}</div><div style="height:1px;background:#2C323C;margin:26px 0"></div><div style="display:grid;gap:14px">{barres}</div>'
                  f'<div style="display:flex;align-items:center;margin-top:24px;padding:18px 20px;border-radius:16px;background:{SIGNAL};color:#121417;font:700 27px \'Bricolage Grotesque\'">'
                  f'Total en direct<span style="margin-left:auto;font:600 19px \'Instrument Sans\'">avant taxes</span></div></div>')
    elif cle == "guides":
        lignes = "".join(f'<div style="padding:20px 24px;border-radius:20px;background:{"#F4F1EA" if i == 0 else "#1B1F26"};color:{"#121417" if i == 0 else PAPIER};'
                         f'font:700 24px/1.18 \'Bricolage Grotesque\';letter-spacing:-.01em;box-shadow:0 0 0 1px rgba(255,255,255,.08),0 26px 50px -30px rgba(0,0,0,.7)">'
                         f'<span style="display:block;margin-bottom:6px;font:600 14px \'Instrument Sans\';letter-spacing:.08em;text-transform:uppercase;color:{SIGNAL_F if i == 0 else SIGNAL}">Guide</span>{E(typo(t))}</div>'
                         for i, t in enumerate(c["titres"]))
        visuel = f'<div style="position:absolute;left:650px;top:64px;width:480px;display:grid;gap:14px">{lignes}</div>'
    emb = emb_svg(c["emb"], 64) if c.get("emb") else ""
    return f"""{lueur((760, -200, 560, SIGNAL, .16), (-260, 380, 520, "#2F6BFF", .08))}
<div style="position:absolute;inset:0;padding:54px 0 50px 68px;display:flex;flex-direction:column;width:600px;z-index:2">
  {logo()}
  <div style="margin-top:auto">
    <div style="display:flex;align-items:center;gap:16px">{emb}<span class="k">{E(typo(c["k"]))}</span></div>
    <h1 style="margin-top:20px">{E(typo(c["t"]))}</h1>
    {f'<p class="s" style="margin-top:18px">{E(typo(c["s"]))}</p>' if c.get("s") else ""}
  </div>
  <div style="margin-top:auto">{pied()}</div>
</div>
<div style="position:absolute;inset:0;z-index:1">{visuel}</div>"""

def page_guide(c):
    n = len(c["t"])
    taille = 70 if n <= 34 else 62 if n <= 50 else 56
    return f"""<div style="position:absolute;inset:0;background:{PAPIER}"></div>
{lueur((820, -260, 600, SIGNAL, .16))}
<div style="position:absolute;left:878px;top:178px;width:270px;height:270px;border-radius:56px;background:{ENCRE};display:grid;place-items:center;
  box-shadow:0 40px 70px -34px rgba(18,20,23,.55);transform:rotate(4deg)">{emb_svg(c["emb"], 170, k=PAPIER, p=ENCRE, s=SIGNAL)}</div>
<div style="position:absolute;inset:0;padding:54px 68px 50px;display:flex;flex-direction:column;color:{ENCRE};z-index:2">
  {logo(False).replace('<span>', f'<span style="color:{ENCRE}">', 1)}
  <div style="margin-top:auto;max-width:760px">
    <div class="k" style="color:{SIGNAL_F}">{E(typo(c["k"]))}</div>
    <h1 style="margin-top:18px;font-size:{taille}px;color:{ENCRE}">{E(typo(c["t"]))}</h1>
  </div>
  <div style="margin-top:auto">{pied("#5A5F67", ENCRE, ville=True)}</div>
</div>"""

def clair(h):
    """Luminance relative (WCAG) d'une couleur #RRGGBB."""
    h = h.lstrip("#"); r, g, b = ((c / 12.92 if c <= .03928 else ((c + .055) / 1.055) ** 2.4) for c in (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)))
    return .2126 * r + .7152 * g + .0722 * b

def contraste(a, b):
    x, y = sorted((clair(a), clair(b)), reverse=True)
    return (x + .05) / (y + .05)

TEXTE_A_DROITE = ("boutique", "dropship")             # mini-sites dont le titre est à droite : le téléphone passe à gauche

def page_modele(c):
    m = c["m"]; pal = m["pal"]
    fonce, pale = sorted(pal[:2], key=clair)
    acc = pal[2]
    police = {"archivo": "Archivo", "fraunces": "Fraunces", "bricolage": "Bricolage Grotesque", "instrument": "Instrument Sans",
              "space": "Space Grotesk", "syne": "Syne"}.get(m["polices"][0], "Bricolage Grotesque")
    n = len(c["t"])
    taille = 64 if n <= 22 else 56 if n <= 30 else 50
    nuancier = "".join(f'<i style="display:block;width:34px;height:34px;border-radius:50%;background:{x};box-shadow:0 0 0 2px rgba(255,255,255,.18)"></i>' for x in pal)
    return f"""<div style="position:absolute;inset:0;background:{fonce}"></div>
{lueur((640, -220, 620, acc, .30), (-240, 420, 520, acc, .12))}
<div style="position:absolute;inset:0;padding:54px 0 50px 68px;display:flex;flex-direction:column;width:540px;z-index:2;color:{pale}">
  {logo().replace('<span>', f'<span style="color:{pale}">', 1)}
  <div style="margin-top:auto">
    <div class="k" style="color:{acc if contraste(acc, fonce) >= 3 else pale};font-size:19px">{E(typo(c["k"]))}</div>
    <h1 style="margin-top:16px;font-family:'{police}';font-size:{taille}px;color:{pale}">{E(typo(c["t"]))}</h1>
    <p class="s" style="margin-top:16px;color:{pale};opacity:.82;font-size:31px">{E(typo(c["s"]))}</p>
    <div style="display:flex;align-items:center;gap:10px;margin-top:26px">{nuancier}<span style="margin-left:8px;font:600 19px 'Instrument Sans';opacity:.75">À vos couleurs, à votre nom</span></div>
  </div>
  <div style="margin-top:auto;opacity:.8">{pied(pale, pale, ville=True)}</div>
</div>
{fenetre(m, 600, 78, 680, 456)}
{telephone(m, 566 if m["mise"] in TEXTE_A_DROITE else 996, 214, 178)}"""

def document(c, modeles):
    corps = {"accueil": page_accueil, "section": page_section, "guide": page_guide, "modele": page_modele}[c["genre"]](c)
    return f"""<!doctype html><html lang="fr-CA"><head><meta charset="utf-8">
<link rel="stylesheet" href="{HOTE}assets/css/apercus.css"><style>{CSS}</style>
<script src="{HOTE}assets/js/apercus.js"></script></head><body>{corps}
<script>
const T = {json.dumps(modeles, ensure_ascii=False)};
document.querySelectorAll("[data-tpl]").forEach(el => {{
  el.innerHTML = LMSApercus.rendre(T[el.dataset.tpl], {{ marque: {{ nom: "Votre entreprise" }} }});
  el.firstElementChild.style.width = (el.dataset.dev === "p" ? 390 : 1280) + "px";
}});
</script></body></html>"""

# ---------------------------------------------------------------- photos des mini-sites : aplats aux couleurs du modèle
def photo(pal, n):
    """Remplace une photo d'Unsplash (bloquée ici, et jamais dans une image du dépôt) : dégradé et formes douces aux couleurs du modèle."""
    bg, ink, acc, mu = pal
    a, b = [(acc, ink), (mu, ink), (ink, acc), (acc, mu)][n % 4]
    cx, cy = [(1150, 260), (380, 300), (1250, 640), (620, 180)][n % 4]
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">'
            f'<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{a}"/><stop offset="1" stop-color="{b}"/></linearGradient>'
            f'<radialGradient id="r"><stop offset="0" stop-color="{bg}" stop-opacity=".55"/><stop offset="1" stop-color="{bg}" stop-opacity="0"/></radialGradient></defs>'
            f'<rect width="1600" height="1000" fill="url(#g)"/><circle cx="{cx}" cy="{cy}" r="520" fill="url(#r)"/>'
            f'<path d="M0 720C300 600 620 800 980 690S1450 560 1600 610V1000H0z" fill="{ink}" opacity=".28"/>'
            f'<path d="M0 830C360 760 700 900 1100 820S1500 760 1600 790V1000H0z" fill="{ink}" opacity=".35"/></svg>')

def rendre(cartes):
    from PIL import Image, ImageCms
    from playwright.sync_api import sync_playwright
    cat = json.loads((ROOT / "data/catalogue.json").read_text(encoding="utf-8"))
    modeles = {t["id"]: t for t in cat["templates"]}
    photos = {}
    for t in cat["templates"]:
        for i, p in enumerate(t["apercu"]["photos"]): photos.setdefault(p, (t["apercu"]["pal"], i))
    # profil sRGB intégré (petit, 588 octets) ; sa date de création est fixée pour que la même image donne les mêmes octets
    srgb = bytearray(ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes())
    srgb[24:36] = bytes([0x07, 0xEA, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0]); srgb = bytes(srgb)
    doc = {"html": ""}

    def servir(route):
        u = urlsplit(route.request.url)
        if u.netloc == "lms.local":
            chemin = unquote(u.path).lstrip("/")
            if chemin == "__carte.html": return route.fulfill(body=doc["html"], content_type="text/html; charset=utf-8")
            f = (ROOT / chemin).resolve()
            if ROOT in f.parents and f.is_file(): return route.fulfill(path=str(f))
            return route.fulfill(status=404, body="")
        if u.netloc == "images.unsplash.com":
            m = re.match(r"/photo-([0-9a-f-]+)", u.path)
            pal, i = photos.get(m.group(1) if m else "", (["#F4F1EA", "#121417", "#FF5B23", "#5A5F67"], 0))
            return route.fulfill(body=photo(pal, i), content_type="image/svg+xml")
        return route.abort()

    with sync_playwright() as p:
        nav = p.chromium.launch()
        pg = nav.new_page(viewport={"width": L, "height": H}, device_scale_factor=1)
        pg.route("**/*", servir)
        for c in cartes:
            ids = {x["id"] for x in [c.get("m"), c.get("bureau"), c.get("tel"), *(c.get("vitrine") or [])] if x}
            doc["html"] = document(c, {i: modeles[i] for i in ids})
            pg.goto(HOTE + "__carte.html", wait_until="load")
            pg.evaluate("document.fonts.ready")
            pg.wait_for_function("[...document.images].every(i => i.complete)")
            pg.wait_for_timeout(150)
            # animations figées (finies : à leur fin ; infinies : au début) : la même carte donne la même image
            im = Image.open(io.BytesIO(pg.screenshot(type="png", animations="disabled"))).convert("RGB")
            assert im.size == (L, H), im.size
            dest = ROOT / c["fichier"]
            dest.parent.mkdir(parents=True, exist_ok=True)
            for q in (86, 82, 78, 72):
                tampon = io.BytesIO()
                im.save(tampon, "JPEG", quality=q, optimize=True, progressive=False, subsampling="4:2:0", icc_profile=srgb)
                if tampon.tell() <= MAX_OCTETS: break
            dest.write_bytes(tampon.getvalue())
            if c["cle"] == "accueil": (ROOT / ANCIENNE).write_bytes(tampon.getvalue())
            print(f"  {c['fichier']} : {tampon.tell() // 1024} ko (qualité {q})")
        nav.close()

def planche(cartes, sortie):
    """Toutes les images réduites sur une seule planche, pour les regarder d'un coup."""
    from PIL import Image, ImageDraw
    l, h, col = 400, 210, 3
    lignes = -(-len(cartes) // col)
    pl = Image.new("RGB", (col * (l + 10) + 10, lignes * (h + 30) + 10), "#DDD")
    d = ImageDraw.Draw(pl)
    for i, c in enumerate(cartes):
        f = ROOT / c["fichier"]
        if not f.is_file(): continue
        x, y = 10 + (i % col) * (l + 10), 10 + (i // col) * (h + 30)
        pl.paste(Image.open(f).convert("RGB").resize((l, h), Image.LANCZOS), (x, y))
        d.text((x, y + h + 4), c["fichier"].replace(DOSSIER + "/", ""), fill="#000")
    pl.save(sortie, quality=85)

def principal(args):
    if "--planche" in args:
        cartes = [{"fichier": f} for f in lire_manifeste()]
        planche(cartes, args[args.index("--planche") + 1]); return 0
    # Les cartes viennent des pages : tools/build.py les calcule et appelle preparer() (LMS_PARTAGE_TOUT=1 : tout refaire).
    import os, subprocess
    env = dict(os.environ, LMS_PARTAGE_TOUT="1" if "--tout" in args else "")
    return subprocess.run([sys.executable, str(ROOT / "tools/build.py")], cwd=ROOT, env=env).returncode

if __name__ == "__main__":
    sys.exit(principal(sys.argv[1:]))
