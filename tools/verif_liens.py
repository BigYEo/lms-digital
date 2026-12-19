#!/usr/bin/env python3
"""Vérifie une liste de liens de prospection (aperçu personnalisé, puis assistant de /soumission/) dans un vrai navigateur.

    python3 tools/verif_liens.py LIENS.csv DOSSIER --sortie /tmp/verif-liens [--prospects PROSPECTS.csv]

LIENS.csv : colonnes « entreprise » et « lien » (https://lmsdigital.ca/sites/?nom=…&modele=…&ville=…, ou /boutique/).
DOSSIER   : le site à servir (racine d'une copie du dépôt). Le script le sert lui-même (python3 -m http.server, port 8771
            par défaut, --port 8781 pour une deuxième copie) et réécrit l'hôte de chaque lien vers ce serveur local.
--prospects (répétable) : liste d'origine (entreprise, ville, métier, modèle) pour vérifier que chaque lien pointe vers
            le bon modèle et que métier et modèle concordent. En-têtes reconnus sans accents ni casse (« Modèle LMS », modele_lms…).

Pour chaque lien, sur cellulaire (390 × 844) et sur bureau (1280 × 800), visiteur neuf :
  1. aperçu : bandeau au nom de l'entreprise, fiche du modèle demandé (et seulement elle là où les fiches sont en onglets),
     aperçus au nom et à la ville, aperçu en grand, lien du bouton, aucune erreur dans la console, aucun débordement horizontal ;
  2. bouton principal du bandeau → assistant (grille 3 : une question à la fois, puis une seule offre) : métier du modèle déjà
     répondu (LMSAssistant.etat().metier = modèle du lien), l'assistant s'ouvre à « Que doit faire votre site en premier ? » ;
     réponses données comme un visiteur (besoin conseillé pour le modèle, logo oui, pas de domaine, « conseillez-moi »), puis
     l'offre : gamme (celle du modèle, sinon avertissement), options cochées au départ (une option payée se décoche d'un clic et le
     total baisse de son prix ; une fonction comprise se décoche sans changer le total ; une option verrouillée doit dire pourquoi :
     « Compris » d'office ou « Demandé dans vos réponses »), une option recommandée du modèle cochée puis décochée, total, dépôt
     (taxes ligne par ligne, dépôt = moitié de chaque ligne, comme le site) et forfait annuel recalculés à partir de
     data/catalogue.json ; enfin, aux coordonnées, le champ « entreprise » prérempli au nom du lien ;
  3. bouton général « Obtenir mon prix » (barre du bas sur cellulaire, en-tête sur bureau) : modèle déjà répondu dans l'assistant.
Visiteur déjà venu (--retour premier : premier lien de chaque modèle ; tous ; aucun) : un projet d'un autre modèle est déjà
gardé dans le navigateur (localStorage), puis le lien est ouvert et les deux boutons sont suivis : le modèle du lien doit l'emporter.
Le premier lien de chaque modèle est aussi ouvert avec une ville témoin : un modèle qui n'affiche la ville nulle part échoue
pour tous ses liens qui en donnent une (sa ville d'exemple peut coïncider avec celle du lien).
Plus un lien synthétique par page avec un nom et une ville hostiles (balises, guillemets, apostrophe, &) : texte seulement.
Aucun envoi : l'API et tout autre hôte sont bloqués dans le navigateur (le registre de domaines répond 404, comme dans e2e_site.py).

Rapport (hors du dépôt) : <sortie>/<etiquette>.json et <etiquette>.md, captures des échecs dans <sortie>/captures/.
Code de sortie : 0 si tout passe, 1 si un lien ou une donnée échoue, 2 si le script ne peut pas tourner.
"""
import argparse, csv, datetime, json, multiprocessing, os, pathlib, re, subprocess, sys, time, unicodedata, urllib.request
from urllib.parse import urlsplit, parse_qs, urlencode, quote

NOM_MAX = 60                                    # site.js › NOM_MAX
HOSTILE = {"nom": "<b>x</b>\"'&", "ville": "<i>y</i>\"'&"}
SONDE_VILLE = "Villetémoin-Çà"                  # ville qu'aucun modèle n'a en exemple
CTA_GENERAUX = [".pg-dock-cta", ".pg-cta", ".pg-ticket-cta"]   # « Obtenir mon prix » sans paramètres (barre du bas, en-tête)
VUES = {390: {"width": 390, "height": 844}, 1280: {"width": 1280, "height": 800}}
CTRL = re.compile("[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB]")
MOJIBAKE = re.compile("Ã[\u0080-\u00BF]|â€|Â[\u00A0-\u00BF]|\uFFFD")


# ------------------------------------------------------------------------------------------------ outils
def texte_libre(v, n=NOM_MAX):
    """Même nettoyage que site.js › texteLibre : NFC, invisibles retirés, espaces regroupés, n caractères au plus."""
    v = re.sub(r"\s+", " ", CTRL.sub("", unicodedata.normalize("NFC", v or ""))).strip()
    return v[:n].strip()

def js_round(x):
    return int(x + 0.5) if x >= 0 else -int(-x + 0.5)

def argent(t):
    """« 1 257 $ », « 360,47 $ » → 1257.0, 360.47 (dernier montant du texte), None si aucun."""
    m = re.findall(r"\d[\d\s\u00a0\u202f]*(?:,\d{1,2})?\s*\$", t or "")
    if not m: return None
    return float(re.sub(r"[\s\u00a0\u202f$]", "", m[-1]).replace(",", "."))

def sans_accents(s):
    return "".join(c for c in unicodedata.normalize("NFD", s or "") if unicodedata.category(c) != "Mn").lower()

def cle_entete(h):
    return re.sub(r"[^a-z0-9]+", "_", sans_accents(h.replace("\ufeff", ""))).strip("_")

def lire_csv(chemin):
    with open(chemin, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))

def colonne(r, *noms):
    """Valeur d'une colonne, quel que soit l'en-tête exact (accents, casse, espaces)."""
    for k, v in r.items():
        if k is not None and cle_entete(k) in noms: return (v or "").strip()
    return ""

def mots(s):
    vide = {"et", "de", "la", "le", "les", "des", "du", "en", "a", "au", "aux", "pour", "sur", "d", "l", "un", "une", "site", "local", "locale"}
    return {w.rstrip("sx") for w in re.findall(r"[a-z0-9]+", sans_accents(s)) if len(w) > 2 and w not in vide}

def proches(a, b):
    """Deux ensembles de mots partagent-ils un mot (mêmes 5 premières lettres : restauration / restaurant) ?"""
    return any(x[:5] == y[:5] for x in a for y in b)


# ------------------------------------------------------------------------------------------------ données
def verifier_donnees(liens, prospects, cat, dossier, hote):
    tpl = {t["id"]: t for t in cat["templates"]}
    pages = {}
    def page_a(chemin):
        if chemin not in pages:
            f = pathlib.Path(dossier) / chemin.strip("/") / "index.html"
            pages[chemin] = f.read_text(encoding="utf-8") if f.is_file() else None
        return pages[chemin]
    index = {}                                   # entreprise → lignes des listes d'origine
    for fichier, lignes in prospects:
        for i, r in enumerate(lignes, start=2):
            e = colonne(r, "entreprise", "nom_entreprise", "entreprise_nom")
            if e: index.setdefault(e, []).append((fichier, i, r))
    problemes, lignes_ok, metiers, origine = [], [], {}, {}
    def note(ligne, ent, niveau, code, detail):
        problemes.append({"ligne": ligne, "entreprise": ent, "niveau": niveau, "code": code, "detail": detail})
    vus = {}
    for ligne, r in liens:
        ent, lien = (r.get("entreprise") or "").strip(), (r.get("lien") or "").strip()
        n0 = len(problemes)
        if not lien: note(ligne, ent, "echec", "lien_vide", "aucun lien"); continue
        if lien in vus: note(ligne, ent, "avertissement", "lien_double", f"même lien qu'à la ligne {vus[lien]}")
        vus[lien] = ligne
        u = urlsplit(lien)
        if u.scheme != "https" or u.netloc != hote: note(ligne, ent, "echec", "hote", f"{u.scheme}://{u.netloc} (attendu https://{hote})")
        brut = u.query
        if "%25" in brut: note(ligne, ent, "echec", "double_encodage", "« %25 » dans le lien : encodé deux fois")
        try: q = parse_qs(brut, keep_blank_values=True, errors="strict")
        except UnicodeDecodeError as e: note(ligne, ent, "echec", "encodage", f"UTF-8 invalide : {e}"); continue
        for k, v in q.items():
            if len(v) > 1: note(ligne, ent, "echec", "parametre_double", f"{k} répété {len(v)} fois")
        inconnus = sorted(set(q) - {"nom", "modele", "ville"})
        if inconnus: note(ligne, ent, "avertissement", "parametres_inconnus", ", ".join(inconnus))
        nom, modele, ville = (q.get("nom") or [""])[0], (q.get("modele") or [""])[0], (q.get("ville") or [""])[0]
        for k, v in (("nom", nom), ("ville", ville)):
            if MOJIBAKE.search(v): note(ligne, ent, "echec", "mojibake", f"{k} « {v} » : accents mal décodés")
            if v and texte_libre(v) != v:
                note(ligne, ent, "avertissement" if len(v) <= NOM_MAX else "echec", f"{k}_modifie_par_le_site",
                     f"{k} « {v} » affiché « {texte_libre(v)} » (invisibles, espaces ou plus de {NOM_MAX} caractères)")
        if not nom: note(ligne, ent, "echec", "nom_absent", "pas de ?nom= : aucun aperçu personnalisé")
        elif ent:
            e2 = texte_libre(ent, 10_000)
            sans = re.sub(r"\s*\([^()]*\)\s*$", "", e2).strip()
            if nom not in (e2, sans) and not (len(nom) >= 20 and (e2.startswith(nom) or sans.startswith(nom))):
                note(ligne, ent, "echec", "nom_different", f"nom du lien « {nom} » ≠ entreprise de la ligne « {ent} »")
            elif nom != e2:
                note(ligne, ent, "info", "nom_raccourci", f"affiché « {nom} » (entreprise « {ent} »)")
        if not modele: note(ligne, ent, "echec", "modele_absent", "pas de ?modele= : la page s'ouvre sur la première fiche")
        elif modele not in tpl: note(ligne, ent, "echec", "modele_inconnu", f"« {modele} » absent de data/catalogue.json")
        else:
            html = page_a(u.path)
            if html is None: note(ligne, ent, "echec", "page_absente", f"{u.path} n'existe pas dans {dossier}")
            elif f'data-id="{modele}"' not in html: note(ligne, ent, "echec", "modele_hors_page", f"{modele} n'est pas montré sur {u.path}")
        src = index.get(ent) or []
        if src: origine[ligne] = [f"{pathlib.Path(f).name}:{i}" for f, i, _ in src]
        if prospects and not src: note(ligne, ent, "echec", "prospect_introuvable", "entreprise absente des listes d'origine")
        for fichier, i, p in src:
            pm, pv, pmet = colonne(p, "modele_lms", "modele"), colonne(p, "ville"), colonne(p, "metier")
            ou = f"{pathlib.Path(fichier).name}:{i}"
            if pm and modele and pm != modele: note(ligne, ent, "echec", "modele_different", f"lien : {modele} ; {ou} : {pm}")
            if pv:
                pv2 = re.sub(r"\s*\([^()]*\)", "", texte_libre(pv, 10_000)).strip()
                precise = not re.search(r"non pr[ée]cis|inconnu", sans_accents(pv))
                if precise and ville != pv2 and ville != texte_libre(pv): note(ligne, ent, "echec", "ville_differente", f"lien : « {ville} » ; {ou} : « {pv} »")
                if not precise and ville: note(ligne, ent, "avertissement", "ville_imprecise", f"lien : « {ville} » ; {ou} : « {pv} »")
            if pm and pmet:
                metiers.setdefault(pmet.lower(), {}).setdefault(pm, set()).add(ligne)
                t = tpl.get(pm)
                if t and not proches(mots(pmet), mots(" ".join([t["metier"], t.get("type", ""), t["id"]]))):
                    note(ligne, ent, "echec", "metier_modele", f"{ou} : métier « {pmet} » ↔ modèle {pm} ({t['metier']})")
        if len(problemes) == n0 or all(p["niveau"] == "info" for p in problemes[n0:]): lignes_ok.append(ligne)
    for m, d in metiers.items():
        if len(d) > 1: note(None, "", "avertissement", "metier_plusieurs_modeles", f"« {m} » → {', '.join(f'{k} ({len(v)})' for k, v in d.items())}")
    table = [{"metier": m, "modeles": {k: len(v) for k, v in d.items()}, "metier_du_modele": {k: tpl[k]["metier"] for k in d if k in tpl}} for m, d in sorted(metiers.items())]
    return {"problemes": problemes, "lignes_sans_probleme": len(lignes_ok), "metier_modele": table, "origine": origine}


# ------------------------------------------------------------------------------------------------ navigateur (processus de travail)
W = {}

class Arret(Exception):
    """Parcours interrompu (échec déjà noté)."""

def init_travail(cfg):
    from playwright.sync_api import sync_playwright
    W["cfg"] = cfg
    W["pw"] = sync_playwright().start()
    # aucun hôte extérieur joignable : rien ne sort du poste (photos, analytique, API, registre de domaines)
    W["b"] = W["pw"].chromium.launch(args=["--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"])
    cat = cfg["catalogue"]
    W["T"] = {t["id"]: t for t in cat["templates"]}
    W["OPT"] = {o["id"]: o for g in cat["options"] for o in g["items"]}
    W["GAM"] = {g["id"]: g for g in cat["gammes"]}
    W["PL"] = {f["id"]: f for f in cat["forfaits"]}
    W["FM"] = {f["id"]: f for f in cat["createur_marque"]["forfaits"]}
    W["TAXES"] = cat["taxes"]
    W["CAT"] = cat

def local(url):
    u = urlsplit(url)
    return W["cfg"]["base"] + u.path.lstrip("/") + ("?" + u.query if u.query else "")

def routeur(route):
    u = route.request.url
    if u.startswith(W["cfg"]["base"]): return route.continue_()
    if "rdap" in u: return route.fulfill(status=404, headers={"Access-Control-Allow-Origin": "*"}, body="")
    return route.abort()

JS_APERCU = """([nom, ville]) => {
  const vis = x => x.checkVisibility ? x.checkVisibility({ checkOpacity: true, visibilityProperty: true }) : !!x.offsetParent;
  const b = document.querySelector('#apercuPour'), cta = b && b.querySelector('.pr-cta'), pn = b && b.querySelector('.pr-nom');
  const fiches = [...document.querySelectorAll('.chap[data-id], .panel[data-id]')].filter(vis)
    .map(x => ({ id: x.dataset.id, onglet: x.classList.contains('chap'), top: Math.round(x.getBoundingClientRect().top + scrollY) }));
  const ms = [...document.querySelectorAll('.ms')].filter(vis);
  const mises = [...new Set(ms.map(x => ([...x.classList].find(c => c.startsWith('ms-')) || '').slice(3)))];
  const logos = ms.flatMap(x => [...x.querySelectorAll('.logo')].map(l => l.textContent));
  return { bandeau: !!b && vis(b), nomBandeau: pn ? pn.textContent : null, ctaTexte: cta ? cta.textContent.trim() : null, ctaHref: cta ? cta.href : null,
    voir: !!(b && b.querySelector('.pr-voir')), fiches, onglets: !!document.querySelector('.chap[data-id]'), mises, logos,
    villeVue: !!ville && ms.some(x => x.textContent.includes(ville)), nomVu: ms.some(x => x.textContent.includes(nom)),
    debord: document.documentElement.scrollWidth > innerWidth + 1, largeur: document.documentElement.scrollWidth };
}"""

JS_MODAL = """([nom, ville]) => {
  const m = document.querySelector('#modal'), b = document.querySelector('#mBody');
  const vis = x => !!x && (x.checkVisibility ? x.checkVisibility({ visibilityProperty: true }) : !!x.offsetParent);
  const ms = b && b.querySelector('.ms');
  return { ouvert: vis(m), mise: ms ? ([...ms.classList].find(c => c.startsWith('ms-')) || '').slice(3) : null,
    logos: b ? [...b.querySelectorAll('.logo')].map(l => l.textContent) : [], villeVue: !!(b && ville && b.textContent.includes(ville)),
    debord: document.documentElement.scrollWidth > innerWidth + 1 };
}"""

# état de l'assistant de /soumission/ (site.js › AS) : réponses (LMSAssistant.etat()), question à l'écran et, à l'offre, prix et options
JS_ASSISTANT = """() => {
  const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
  const t = s => { const x = $(s); return x ? x.textContent.replace(/\\s+/g, ' ').trim() : null; };
  const e = window.LMSAssistant ? window.LMSAssistant.etat() : {};
  const opts = $$('#asQ .as-plus input[data-o]').map(x => { const l = x.closest('.as-opt');
    return { id: x.dataset.o, on: x.checked, verrou: x.disabled, nom: (l.querySelector('span') || l).firstChild.textContent.trim(),
      prix: (l.querySelector('b') || l).textContent.replace(/\\s+/g, ' ').trim(), note: (l.querySelector('small') || {}).textContent || '' }; });
  const ent = $('#asQ input[name="entreprise"]');
  return { chemin: location.pathname, recherche: location.search, metier: e.metier || null, branche: e.branche || null, etape: e.etape || null,
    question: t('#asQ h2'), fil: t('#asFil'), conseil: ($('#asQ .as-c-rec[data-q="besoin"]') || { dataset: {} }).dataset.v || null,
    marque: e.marque && e.marque.forfait || null, region: e.region || 'QC', annuelCoche: ($('#asAnnuel') || {}).checked ?? null,
    titre: t('#asOffre h3'), opts, total: t('#asTotal'), depot: t('#asDepot'), annuel: t('#asAn'),
    entreprise: ent ? ent.value : null, debord: document.documentElement.scrollWidth > innerWidth + 1, largeur: document.documentElement.scrollWidth };
}"""

def gamme_offre(st):
    """Gamme de l'offre d'après son titre (« Site Minimaliste », « Boutique en ligne · Haut de gamme », « Boutique en ligne »)."""
    titre = st["titre"] or ""
    for g in sorted(W["GAM"].values(), key=lambda g: -len(g["nom"])):
        if titre.endswith(g["nom"]): return g["id"]
    if titre.startswith("Boutique en ligne"): return W["CAT"]["boutique"]["gamme"]
    return None

def attendu(st):
    """Prix du site avant taxes et dépôt (taxes incluses) recalculés à partir du catalogue, comme site.js › AS.panier() et montants() :
    la gamme, chaque option cochée affichée avec un prix (« Compris » : dans la gamme, pas facturée), l'option Boutique d'une boutique
    (ligne technique, jamais montrée dans les options), le forfait de marque choisi."""
    G, OPT, FM = W["GAM"], W["OPT"], W["FM"]
    lignes, g = [], gamme_offre(st)
    if g in G: lignes.append(G[g]["prix"])
    if (st["titre"] or "").startswith("Boutique en ligne"): lignes.append(OPT[W["CAT"]["boutique"]["option"]]["prix"])
    lignes += [OPT[o["id"]]["prix"] for o in st["opts"] if o["on"] and argent(o["prix"]) and o["id"] in OPT]
    if st["marque"] in FM: lignes.append(FM[st["marque"]]["prix"])
    taux = W["TAXES"].get(st["region"]) or W["TAXES"]["QC"]
    taxer = lambda cs: sum(sum(js_round(c * p / 100) for c in cs) for _, p in taux)
    parts = [js_round(js_round(p * 100) / 2) for p in lignes]
    return {"gamme": g, "total": sum(lignes), "depot": (sum(parts) + taxer(parts)) / 100,
            "annuel": W["PL"]["annuel"]["prix"] if "annuel" in W["PL"] and st["annuelCoche"] else None}

def controle_total(st):
    """Liste de problèmes : prix du site affiché ≠ éléments cochés, dépôt ≠ calcul, forfait annuel ≠ catalogue."""
    a, pb = attendu(st), []
    if a["gamme"] is None: return [f"gamme de l'offre introuvable ({st['titre']!r})"], a
    tot = argent(st["total"])
    if tot is None: return [f"prix du site absent ({st['total']!r})"], a
    if abs(tot - a["total"]) > 0.5: pb.append(f"prix du site affiché {tot:g} $ ≠ éléments cochés {a['total']:g} $")
    d = argent(st["depot"])
    if d is None: pb.append("dépôt absent")
    elif abs(d - a["depot"]) > 0.011: pb.append(f"dépôt affiché {d:.2f} $ ≠ calcul {a['depot']:.2f} $")
    an = argent(st["annuel"])
    if a["annuel"] is not None and an != a["annuel"]: pb.append(f"forfait annuel affiché {st['annuel']!r} ≠ catalogue {a['annuel']:g} $/an")
    return pb, a

def resume_assistant(st):
    return {"chemin": st["chemin"], "metier": st["metier"], "etape": st["etape"], "question": st["question"], "besoin_conseille": st["conseil"],
            "offre": st["titre"], "gamme": gamme_offre(st) if st["titre"] else None, "marque": st["marque"], "entreprise": st["entreprise"],
            "options_cochees": [{"id": o["id"], "nom": o["nom"], "prix": o["prix"], "verrouillee": o["verrou"], "comprise_sans_frais": argent(o["prix"]) is None} for o in st["opts"] if o["on"]],
            "total": st["total"], "depot": st["depot"], "annuel": st["annuel"], "debord": st["debord"]}

def verifier_lien(tache):
    att, vw, retour = tache["attendu"], tache["vw"], tache["retour"]
    cfg, T = W["cfg"], W["T"]
    R = {"ligne": tache["ligne"], "entreprise": tache["entreprise"], "synthetique": tache.get("synthetique", False), "vw": vw,
         "lien": tache["lien"], "attendu": att, "echecs": [], "avertissements": [], "console": []}
    etat = {"etape": ""}
    def echec(code, detail, pg=None):
        R["echecs"].append({"etape": etat["etape"], "code": code, "detail": detail})
        if pg is not None and cfg["captures"]:
            nomf = f"{cfg['etiquette']}-{tache['ligne']}-{vw}-{etat['etape']}.png".replace("/", "_")
            try: pg.screenshot(path=os.path.join(cfg["captures"], nomf)); R["echecs"][-1]["capture"] = nomf
            except Exception: pass
    def avert(code, detail): R["avertissements"].append({"etape": etat["etape"], "code": code, "detail": detail})
    def page():
        mob = vw < 600
        ctx = W["b"].new_context(viewport=VUES[vw], is_mobile=mob, has_touch=mob, device_scale_factor=2 if mob else 1, locale="fr-CA")
        ctx.set_default_timeout(8000); ctx.route("**/*", routeur)
        pg = ctx.new_page()
        def console(m):
            if m.type != "error": return
            loc = (m.location or {}).get("url", "")
            if m.text.startswith("Failed to load resource") and not loc.startswith(cfg["base"]): return   # hôte extérieur bloqué ici
            R["console"].append({"etape": etat["etape"], "texte": m.text[:300], "url": loc})
        pg.on("console", console)
        pg.on("pageerror", lambda e: R["console"].append({"etape": etat["etape"], "texte": "pageerror : " + str(e)[:300], "url": pg.url}))
        pg.on("dialog", lambda d: (R["console"].append({"etape": etat["etape"], "texte": "dialogue ouvert : " + d.message[:100], "url": pg.url}), d.dismiss()))
        return ctx, pg
    def ouvrir(pg):
        pg.goto(local(tache["lien"]), wait_until="load")
        try:
            pg.wait_for_selector("#apercuPour", state="attached", timeout=4000)
            # aperçus montés (observateur et rappels « idle ») : attendre qu'un aperçu visible porte un logo, sans dépendre de la charge
            pg.wait_for_function("() => [...document.querySelectorAll('.ms .logo')].some(l => l.checkVisibility ? l.checkVisibility({ visibilityProperty: true }) : l.offsetParent)", timeout=6000)
        except Exception: pass
        pg.wait_for_timeout(500)
    def suivre(pg, sel):
        loc = pg.locator(sel).first
        with pg.expect_navigation(timeout=8000): loc.click(timeout=5000)
        pg.wait_for_selector("#asQ h2", state="attached", timeout=5000)
        pg.wait_for_timeout(600)
        return pg.evaluate(JS_ASSISTANT)
    def cta_general(pg):
        for sel in CTA_GENERAUX:
            l = pg.locator(sel)
            for i in range(l.count()):
                if l.nth(i).is_visible(): return f"{sel} >> nth={i}"
        return None
    def modele_choisi(st, quoi, pg):
        R.setdefault("parcours", {})[quoi] = resume_assistant(st)
        if st["metier"] != att["modele"]:
            echec("mauvais_modele", f"{quoi} : métier déjà répondu dans l'assistant : {st['metier'] or 'aucun'} (attendu {att['modele']}) ; à l'écran : « {st['question']} » ; réponses : {st['fil']!r}", pg)
            return False
        if t and t["metier"] not in (st["fil"] or ""): echec("mauvais_modele", f"{quoi} : métier « {t['metier']} » absent des réponses affichées : {st['fil']!r}", pg)
        return True
    def repondre(pg, id, v):
        pg.locator(f'#asQ [data-q="{id}"][data-v="{v}"]').first.click(timeout=4000); pg.wait_for_timeout(300)
        return pg.evaluate(JS_ASSISTANT)
    def opt_clic(pg, o):
        """Coche ou décoche une option de « Ajuster mon offre » (le volet est ouvert d'abord) ; état de l'assistant après le clic."""
        if not pg.evaluate("(document.querySelector('#asQ .as-plus') || {}).open"): pg.locator("#asQ .as-plus summary").click(timeout=3000); pg.wait_for_timeout(200)
        pg.locator(f'#asQ .as-plus input[data-o="{o}"]').first.click(timeout=3000); pg.wait_for_timeout(300)
        return pg.evaluate(JS_ASSISTANT)

    t = T.get(att["modele"])
    mise = t["apercu"]["mise"] if t else None
    # ---------------------------------------------------------------- 1. aperçu
    ctx, pg = page()
    try:
        etat["etape"] = "apercu"
        ouvrir(pg)
        a = pg.evaluate(JS_APERCU, [att["nom"], att["ville"]])
        R["apercu"] = {k: a[k] for k in ("nomBandeau", "ctaTexte", "ctaHref", "fiches", "mises", "villeVue", "debord", "largeur")}
        R["apercu"]["logos"] = sorted(set(a["logos"]))
        if not a["bandeau"]: echec("bandeau_absent", "bandeau « aperçu préparé pour vous » absent", pg)
        if a["nomBandeau"] != att["nom"]: echec("nom_bandeau", f"bandeau : {a['nomBandeau']!r} (attendu {att['nom']!r})", pg)
        if a["ctaTexte"] is not None and att["nom"] not in a["ctaTexte"]: echec("nom_bouton", f"bouton : {a['ctaTexte']!r}", pg)
        if a["ctaHref"]:
            q = {k: v[0] for k, v in parse_qs(urlsplit(a["ctaHref"]).query).items()}
            for k in ("modele", "nom", "ville"):
                if (q.get(k) or "") != (att[k] or ""): echec("lien_bouton", f"bouton : {k}={q.get(k)!r} (attendu {att[k]!r})")
        ids = [f["id"] for f in a["fiches"]]
        if att["modele"] not in ids: echec("mauvais_modele", f"aperçu : fiche {att['modele']} pas affichée (affichées : {ids})", pg)
        elif a["onglets"] and set(ids) != {att["modele"]}: echec("mauvais_modele", f"aperçu : autres fiches affichées : {ids}", pg)
        elif not a["onglets"] and sorted(a["fiches"], key=lambda f: f["top"])[0]["id"] != att["modele"]:
            premier = sorted(a["fiches"], key=lambda f: f["top"])[0]
            mien = min(f["top"] for f in a["fiches"] if f["id"] == att["modele"])
            avert("modele_pas_en_premier", f"aperçu : {premier['id']} montré d'abord ; {att['modele']} plus bas (à {mien} px du haut)")
        if mise and mise not in a["mises"]: echec("mauvais_modele", f"aperçu : mise en page {mise} absente (vues : {a['mises']})", pg)
        elif mise and a["onglets"] and set(a["mises"]) != {mise}: echec("mauvais_modele", f"aperçu : autres mises en page visibles : {a['mises']}", pg)
        if not a["logos"]: echec("nom_apercu", "aucun aperçu visible au nom de l'entreprise", pg)
        elif any(l != att["nom"] for l in a["logos"]): echec("nom_apercu", f"logo des aperçus : {sorted(set(a['logos']))} (attendu {att['nom']!r})", pg)
        if a["debord"]: echec("debordement", f"aperçu : largeur {a['largeur']} px > {vw} px", pg)
        ville_vue = a["villeVue"]
        if a["voir"]:
            pg.locator("#apercuPour .pr-voir").click(timeout=5000); pg.wait_for_timeout(700)
            m = pg.evaluate(JS_MODAL, [att["nom"], att["ville"]])
            R["apercu"]["grand"] = m
            if not m["ouvert"]: echec("apercu_grand", "aperçu en grand pas ouvert", pg)
            else:
                if m["mise"] != mise: echec("mauvais_modele", f"aperçu en grand : mise en page {m['mise']} (attendu {mise})", pg)
                if not m["logos"] or any(l != att["nom"] for l in m["logos"]): echec("nom_apercu", f"aperçu en grand : {m['logos']}", pg)
                ville_vue = ville_vue or m["villeVue"]
            pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
            if pg.locator("#modal").is_visible():
                try: pg.locator("#mClose").click(timeout=2000)
                except Exception: pass
        elif t: echec("apercu_grand", "bouton « Voir le site en grand » absent du bandeau", pg)
        if att["ville"] and not ville_vue:
            echec("ville_absente", f"ville « {att['ville']} » affichée nulle part dans les aperçus (mise en page {mise})")
        # ------------------------------------------------------------ 2. bouton du bandeau → assistant de /soumission/
        etat["etape"] = "assistant"
        if not a["ctaHref"]: echec("bouton_absent", "bouton « Obtenir mon prix pour … » absent", pg); raise Arret
        st = suivre(pg, "#apercuPour .pr-cta")
        if not st["chemin"].rstrip("/").endswith("/soumission"): echec("assistant", f"adresse après le bouton : {st['chemin']}", pg)
        if st["recherche"]: echec("assistant", f"adresse pas nettoyée après lecture : {st['chemin']}{st['recherche']}", pg)
        R["assistant"] = {"arrivee": resume_assistant(st)}
        if not modele_choisi(st, "bouton du bandeau", pg): raise Arret
        if st["etape"] != "besoin": echec("assistant", f"l'assistant ne s'ouvre pas à la question qui suit le métier : « {st['question']} » ({st['etape']})", pg)
        if t and not st["conseil"]: avert("besoin_conseille", f"aucun besoin conseillé pour {att['modele']} à « {st['question']} »")
        # répondre comme un visiteur jusqu'à l'offre : le besoin conseillé pour le modèle, logo oui, pas de domaine, « conseillez-moi »
        reponses = {"besoin": st["conseil"] or "appels", "logo": "oui", "domaine": "non", "budget": "conseil"}
        for _ in range(len(reponses) + 1):
            if st["etape"] not in reponses: break
            st = repondre(pg, st["etape"], reponses[st["etape"]])
        if st["etape"] != "offre": echec("assistant", f"pas d'offre après les réponses : « {st['question']} » ({st['etape']})", pg); raise Arret
        R["assistant"]["offre"] = resume_assistant(st)
        if t and gamme_offre(st) != t["gamme"]: avert("gamme", f"offre {st['titre']!r} (gamme du modèle : {t['gamme']})")
        if st["debord"]: echec("debordement", f"assistant : largeur {st['largeur']} px > {vw} px", pg)
        pb, a0 = controle_total(st)
        R["assistant"]["calcul"] = a0
        for p in pb: echec("total", "au départ : " + p, pg)
        # options cochées au départ : une option payée se décoche (le prix baisse d'autant), une fonction comprise aussi (prix inchangé) ;
        # une option verrouillée dit pourquoi (comprise d'office, ou demandée par une réponse) ; puis une option recommandée du modèle
        essais = []
        for o in st["opts"]:
            if o["on"] and o["verrou"] and not (o["prix"] == "Compris" or "Demandé dans vos réponses" in o["note"]):
                echec("option_non_decochable", f"« {o['nom']} » ({o['prix']}) cochée et verrouillée, sans dire pourquoi", pg)
        payees = [o for o in st["opts"] if o["on"] and not o["verrou"] and argent(o["prix"])]
        comprises = [o for o in st["opts"] if o["on"] and not o["verrou"] and argent(o["prix"]) is None]
        reco = (t or {}).get("recommandees") or []
        libres = [o for o in st["opts"] if not o["on"] and not o["verrou"] and o["id"] in reco][:1]
        for o, sens in [(o, "decocher") for o in payees] + [(o, "retirer") for o in comprises] + [(o, "cocher") for o in libres]:
            e = {"id": o["id"], "nom": o["nom"], "prix": o["prix"], "essai": sens}
            avant = pg.evaluate(JS_ASSISTANT)
            try: apres = opt_clic(pg, o["id"])
            except Exception as ex: echec("option", f"« {o['nom']} » : clic impossible ({str(ex).splitlines()[0][:120]})", pg); continue
            oa = next((x for x in apres["opts"] if x["id"] == o["id"]), None)
            ta, tb = argent(avant["total"]), argent(apres["total"])
            e.update(total_avant=ta, total_apres=tb, cochee_apres=oa["on"] if oa else None)
            change = oa is not None and oa["on"] != o["on"]
            px = argent(o["prix"]) or 0
            if sens == "decocher":
                e["ok"] = change and None not in (ta, tb) and abs((ta - tb) - px) < 0.5
                if not e["ok"]: echec("option_non_decochable", f"« {o['nom']} » ({o['prix']}) cochée au départ : " + ("reste cochée" if not change else f"prix du site {ta} → {tb} (attendu −{px:g} $)"), pg)
            elif sens == "retirer":
                e["ok"] = change and tb is not None and tb == ta
                if not e["ok"]: echec("option_comprise", f"« {o['nom']} » ({o['prix']}) comprise dans la gamme : " + ("ne se décoche pas" if not change else f"prix du site {ta} → {tb}, devait rester le même"), pg)
            else:
                e["ok"] = change and None not in (ta, tb) and abs((tb - ta) - px) < 0.5
                if not e["ok"]:
                    pourquoi = "ne se coche pas" if not change else (f"comprise : le prix du site devait rester {ta:g} $, il passe à {tb:g} $ (offre {apres['titre']!r})" if not px
                               else f"le prix du site ne monte pas de {px:g} $ ({ta} → {tb})")
                    echec("option_non_cochable", f"« {o['nom']} » ({o['prix']}), recommandée avec le modèle : {pourquoi}", pg)
            for p in controle_total(apres)[0]: echec("total", f"après « {o['nom']} » ({sens}) : {p}", pg)
            if change:                                     # retour à l'état de départ
                fin = opt_clic(pg, o["id"])
                if argent(fin["total"]) != ta: echec("total", f"« {o['nom']} » remise : prix du site {fin['total']} (avant : {ta:g} $)", pg)
            essais.append(e)
        R["assistant"]["essais_options"] = essais
        # « Continuer avec cette offre » : coordonnées, nom de l'entreprise déjà rempli (texte du lien)
        pg.locator("#asQ .as-suite button[type=submit]").first.click(timeout=4000); pg.wait_for_timeout(400)
        st = pg.evaluate(JS_ASSISTANT)
        R["assistant"]["coordonnees"] = {"etape": st["etape"], "entreprise": st["entreprise"]}
        if st["etape"] != "coords": echec("assistant", f"« Continuer avec cette offre » mène à « {st['question']} » ({st['etape']})", pg)
        elif st["entreprise"] != att["nom"]: echec("nom_assistant", f"champ entreprise : {st['entreprise']!r} (attendu {att['nom']!r})", pg)
        if st["debord"]: echec("debordement", f"assistant (coordonnées) : largeur {st['largeur']} px > {vw} px", pg)
    except Arret: pass
    except Exception as ex:
        echec("exception", f"{type(ex).__name__} : {str(ex).splitlines()[0][:200]}", pg)
    finally:
        ctx.close()
    # ---------------------------------------------------------------- 3. bouton général « Obtenir mon prix » (visiteur neuf)
    etat["etape"] = "bouton_general"
    ctx, pg = page()
    try:
        ouvrir(pg)
        sel = cta_general(pg)
        if not sel: avert("bouton_general", "aucun bouton « Obtenir mon prix » visible")
        else: modele_choisi(suivre(pg, sel), "bouton général (" + sel.split(" >>")[0] + ")", pg)
    except Exception as ex: echec("exception", f"{type(ex).__name__} : {str(ex).splitlines()[0][:200]}", pg)
    finally: ctx.close()
    # ---------------------------------------------------------------- 3 b. le modèle affiche-t-il la ville ? (une fois par modèle)
    # Une ville d'exemple du modèle (« Gatineau ») peut coïncider avec celle du lien : on ouvre le lien avec une ville témoin.
    if retour and t:
        etat["etape"] = "sonde_ville"
        ctx, pg = page()
        try:
            u = urlsplit(tache["lien"]); q = parse_qs(u.query); q["ville"] = [SONDE_VILLE]
            pg.goto(local(u._replace(query=urlencode({k: v[0] for k, v in q.items()})).geturl()), wait_until="load")
            pg.wait_for_timeout(900)
            vue = pg.evaluate(JS_APERCU, [att["nom"], SONDE_VILLE])["villeVue"]
            if not vue and pg.locator("#apercuPour .pr-voir").count():
                pg.locator("#apercuPour .pr-voir").click(timeout=5000); pg.wait_for_timeout(700)
                vue = pg.evaluate(JS_MODAL, [att["nom"], SONDE_VILLE])["villeVue"]
            R["modele_affiche_ville"] = vue
        except Exception as ex: avert("sonde_ville", f"{type(ex).__name__} : {str(ex).splitlines()[0][:200]}")
        finally: ctx.close()
    # ---------------------------------------------------------------- 4. visiteur déjà venu (projet d'un autre modèle gardé)
    if retour and t:
        autre = max((x for x in W["T"].values() if x["id"] != att["modele"]), key=lambda x: (len(x["inclus"]), -list(W["T"]).index(x["id"])))
        R["retour"] = {"autre_modele": autre["id"]}
        for quoi in ("bandeau", "general"):
            etat["etape"] = f"retour_{quoi}"
            ctx, pg = page()
            try:
                pg.goto(cfg["base"] + "soumission/?modele=" + quote(autre["id"]), wait_until="load"); pg.wait_for_timeout(500)
                ouvrir(pg)
                sel = "#apercuPour .pr-cta" if quoi == "bandeau" else cta_general(pg)
                if sel: modele_choisi(suivre(pg, sel), f"visiteur déjà venu ({autre['id']}), " + ("bouton du bandeau" if quoi == "bandeau" else "bouton général (" + sel.split(" >>")[0] + ")"), pg)
            except Exception as ex: echec("exception", f"{type(ex).__name__} : {str(ex).splitlines()[0][:200]}", pg)
            finally: ctx.close()
    for c in R["console"]:
        R["echecs"].append({"etape": c["etape"], "code": "console", "detail": f"{c['texte']} ({c['url']})"})
    return R


# ------------------------------------------------------------------------------------------------ serveur local
def serveur(dossier, port):
    try:
        urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=1)
        sys.exit(f"Le port {port} est déjà pris : choisissez-en un autre avec --port (8781, par exemple).")
    except OSError: pass
    p = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", dossier],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try: urllib.request.urlopen(f"http://127.0.0.1:{port}/sites/", timeout=1); return p
        except OSError: time.sleep(0.1)
    p.kill(); sys.exit(f"Le serveur local ne répond pas sur le port {port}.")


# ------------------------------------------------------------------------------------------------ rapport
def markdown(rap):
    L = [f"# Vérification des liens de prospection : {rap['etiquette']}", "",
         f"- Dossier servi : `{rap['dossier']}`" + (f" (commit {rap['commit']})" if rap.get("commit") else ""),
         f"- Liens : `{rap['csv']}` ({rap['nb_liens']} liens, {len(rap['vues'])} tailles d'écran : {', '.join(str(v) + ' px' for v in rap['vues'])})",
         f"- Date : {rap['date']} · durée : {rap['duree_s']:.0f} s",
         f"- Résultat : **{rap['liens_ok']} liens OK, {rap['liens_en_echec']} en échec** ; données : {rap['donnees']['nb_echecs']} échecs, {rap['donnees']['nb_avertissements']} avertissements", "",
         "## Par modèle (visiteur neuf, les deux tailles)", "", "| Modèle | Liens | OK | Échec | Visiteur déjà venu |", "|---|---|---|---|---|"]
    for m, d in sorted(rap["par_modele"].items()):
        L.append(f"| {m} | {d['liens']} | {d['ok']} | {d['echec']} | {d['retour'] or '—'} |")
    L += ["", "## Échecs par type", ""]
    for code, d in sorted(rap["par_code"].items(), key=lambda x: -len(x[1]["lignes"])):
        L.append(f"- **{code}** ({len(d['lignes'])} liens) : lignes {', '.join(map(str, d['lignes'][:40]))}{' …' if len(d['lignes']) > 40 else ''}")
        for ex in d["exemples"][:3]: L.append(f"  - ex. : {ex}")
    av = {}
    for r in rap["liens"]:
        for a in r["avertissements"]: av.setdefault(a["code"], set()).add(r["ligne"])
    if av:
        L += ["", "## Avertissements", ""] + [f"- {c} : lignes {', '.join(map(str, sorted(v, key=str)[:40]))}" for c, v in sorted(av.items())]
    org = rap["donnees"].get("origine", {})
    L += ["", "## Liens en échec", "", "Ligne : ligne du CSV des liens (en-tête = 1) ; entre parenthèses, la ligne dans chaque liste d'origine.", "",
          "| Ligne | Entreprise | Modèle | Ce qui échoue |", "|---|---|---|---|"]
    par = {}
    for r in rap["liens"]:
        for e in r["echecs"]:
            court = re.sub(r" ; « Recommandé.*?» ;", " ;", e["detail"])[:260]
            par.setdefault((r["ligne"], r["entreprise"], r["attendu"]["modele"]), {}).setdefault(f"{e['etape']} · {e['code']} : {court}", []).append(f"{r['vw']}")
    for (l, e, m), x in par.items():
        uniq = [f"{k} ({'/'.join(dict.fromkeys(v))} px)" for k, v in x.items()]
        o = org.get(l) or org.get(str(l)) or []
        L.append(f"| {l}{' (' + ', '.join(o) + ')' if o else ''} | {e} | {m} | {'<br>'.join(uniq[:6]).replace('|', '/')}{' …' if len(uniq) > 6 else ''} |")
    d = rap["donnees"]
    L += ["", "## Données (liens, listes d'origine, catalogue)", ""]
    for p in d["problemes"]:
        if p["niveau"] != "info": L.append(f"- [{p['niveau']}] ligne {p['ligne']} {p['entreprise']} · {p['code']} : {p['detail']}")
    if not any(p["niveau"] != "info" for p in d["problemes"]): L.append("- Aucun problème.")
    if d["metier_modele"]:
        L += ["", "| Métier (liste d'origine) | Modèle(s) | Métier du modèle |", "|---|---|---|"]
        L += [f"| {x['metier']} | {', '.join(f'{k} ({v})' for k, v in x['modeles'].items())} | {', '.join(x['metier_du_modele'].values())} |" for x in d["metier_modele"]]
    L += ["", "## Relancer", "", f"`{rap['commande']}`", ""]
    return "\n".join(L)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0], formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__.split("\n", 2)[2])
    ap.add_argument("liens", help="CSV des liens (colonnes entreprise, lien)")
    ap.add_argument("dossier", help="dossier du site à servir (racine d'une copie du dépôt)")
    ap.add_argument("--sortie", default="/tmp/verif-liens", help="dossier du rapport, hors du dépôt (défaut : /tmp/verif-liens)")
    ap.add_argument("--etiquette", help="nom du rapport (défaut : nom du dossier servi)")
    ap.add_argument("--prospects", action="append", default=[], help="liste d'origine (entreprise, ville, métier, modèle) ; répétable")
    ap.add_argument("--port", type=int, default=8771)
    ap.add_argument("--hote", default="lmsdigital.ca", help="hôte attendu dans les liens (réécrit vers le serveur local)")
    ap.add_argument("--vues", default="390,1280", help="largeurs d'écran : 390 (iPhone, 390 × 844) et/ou 1280 (bureau, 1280 × 800)")
    ap.add_argument("--retour", choices=["premier", "tous", "aucun"], default="premier", help="visiteur déjà venu : premier lien de chaque modèle (défaut), tous, aucun")
    ap.add_argument("--lignes", help="seulement ces lignes du CSV (numéros de ligne du tableur, en-tête = 1), ex. 2-10,14")
    ap.add_argument("--sans-hostile", action="store_true", help="sans le lien synthétique au nom hostile")
    ap.add_argument("--processus", type=int, default=max(1, min(4, (os.cpu_count() or 2))), help="navigateurs en parallèle")
    ap.add_argument("--donnees-seulement", action="store_true", help="vérifier les données sans navigateur")
    a = ap.parse_args()

    dossier = str(pathlib.Path(a.dossier).resolve())
    sortie = pathlib.Path(a.sortie).resolve()
    try:
        top = subprocess.run(["git", "-C", dossier, "rev-parse", "--show-toplevel"], capture_output=True, text=True).stdout.strip()
        if top and (sortie == pathlib.Path(top) or pathlib.Path(top) in sortie.parents):
            sys.exit(f"--sortie {sortie} est dans le dépôt {top} : le rapport nomme des entreprises, mettez-le ailleurs.")
    except FileNotFoundError: top = ""
    commit = subprocess.run(["git", "-C", dossier, "log", "-1", "--format=%h %s"], capture_output=True, text=True).stdout.strip()[:90] if top else ""
    etiquette = a.etiquette or pathlib.Path(dossier).name
    cat = json.loads((pathlib.Path(dossier) / "data/catalogue.json").read_text(encoding="utf-8"))
    tous = [(i, r) for i, r in enumerate(lire_csv(a.liens), start=2)]
    if not tous or "lien" not in tous[0][1]: sys.exit(f"{a.liens} : colonne « lien » absente.")
    if a.lignes:
        garder = set()
        for p in a.lignes.split(","):
            x, _, y = p.partition("-"); garder.update(range(int(x), int(y or x) + 1))
        tous = [(i, r) for i, r in tous if i in garder]
    prospects = [(f, lire_csv(f)) for f in a.prospects]
    sortie.mkdir(parents=True, exist_ok=True)
    captures = sortie / "captures"; captures.mkdir(exist_ok=True)
    for f in captures.glob(f"{etiquette}-*.png"): f.unlink()
    t0 = time.time()

    print(f"Données : {len(tous)} liens, {len(prospects)} liste(s) d'origine…", flush=True)
    donnees = verifier_donnees(tous, prospects, cat, dossier, a.hote)
    donnees["nb_echecs"] = sum(p["niveau"] == "echec" for p in donnees["problemes"])
    donnees["nb_avertissements"] = sum(p["niveau"] == "avertissement" for p in donnees["problemes"])

    vues = [int(v) for v in a.vues.split(",") if v.strip()]
    for v in vues:
        if v not in VUES: sys.exit(f"--vues : {v} inconnue (390 ou 1280)")
    taches, vus_modeles, synth = [], set(), {}
    for i, r in tous:
        q = {k: v[0] for k, v in parse_qs(urlsplit(r["lien"]).query).items()}
        att = {"modele": q.get("modele", ""), "nom": texte_libre(q.get("nom")), "ville": texte_libre(q.get("ville"))}
        retour = a.retour == "tous" or (a.retour == "premier" and att["modele"] not in vus_modeles)
        vus_modeles.add(att["modele"])
        synth.setdefault(urlsplit(r["lien"]).path, att["modele"])
        for v in vues: taches.append({"ligne": i, "entreprise": r.get("entreprise", ""), "lien": r["lien"], "attendu": att, "vw": v, "retour": retour})
    if not a.sans_hostile:
        for n, (chemin, modele) in enumerate(sorted(synth.items()), start=1):
            lien = f"https://{a.hote}{chemin}?" + urlencode({"nom": HOSTILE["nom"], "modele": modele, "ville": HOSTILE["ville"]})
            att = {"modele": modele, "nom": HOSTILE["nom"], "ville": HOSTILE["ville"]}
            for v in vues: taches.append({"ligne": f"hostile-{n}", "entreprise": "(synthétique)", "lien": lien, "attendu": att, "vw": v, "retour": False, "synthetique": True})

    resultats = []
    if not a.donnees_seulement:
        srv = serveur(dossier, a.port)
        try:
            cfg = {"base": f"http://127.0.0.1:{a.port}/", "catalogue": cat, "captures": str(captures), "etiquette": etiquette}
            print(f"Navigateur : {len(taches)} parcours ({a.processus} en parallèle), servi depuis {dossier} sur le port {a.port}…", flush=True)
            with multiprocessing.get_context("spawn").Pool(a.processus, initializer=init_travail, initargs=(cfg,)) as pool:
                for k, r in enumerate(pool.imap_unordered(verifier_lien, taches), start=1):
                    resultats.append(r)
                    print(f"[{k}/{len(taches)}] ligne {r['ligne']} {r['vw']} px : {'OK' if not r['echecs'] else ', '.join(sorted({e['code'] for e in r['echecs']}))}", flush=True)
        finally:
            srv.terminate()
            try: srv.wait(5)
            except subprocess.TimeoutExpired: srv.kill()
    ordre = lambda r: (isinstance(r["ligne"], str), r["ligne"] if isinstance(r["ligne"], int) else 0, str(r["ligne"]), r["vw"])
    resultats.sort(key=ordre)

    # ville : un modèle qui ne l'affiche nulle part (sonde) échoue pour chaque lien qui en donne une, même si sa ville d'exemple coïncide
    muets = {r["attendu"]["modele"] for r in resultats if r.get("modele_affiche_ville") is False}
    for r in resultats:
        if r["attendu"]["modele"] in muets and r["attendu"]["ville"] and not any(e["code"] == "ville_absente" for e in r["echecs"]):
            r["echecs"].append({"etape": "apercu", "code": "ville_absente", "detail": f"le modèle {r['attendu']['modele']} n'affiche la ville nulle part (ville témoin absente des aperçus)"})
    par_lien, par_modele, par_code = {}, {}, {}
    for r in resultats:
        par_lien.setdefault(r["ligne"], []).append(r)
        for e in r["echecs"]:
            d = par_code.setdefault(e["code"], {"lignes": [], "exemples": []})
            if r["ligne"] not in d["lignes"]: d["lignes"].append(r["ligne"])
            if len(d["exemples"]) < 3 and e["detail"] not in d["exemples"]: d["exemples"].append(f"ligne {r['ligne']} ({r['vw']} px) : {e['detail']}")
    for l, rs in par_lien.items():
        m = rs[0]["attendu"]["modele"] + (" (synthétique)" if rs[0]["synthetique"] else "")
        d = par_modele.setdefault(m, {"liens": 0, "ok": 0, "echec": 0, "retour": ""})
        neuf = [e for r in rs for e in r["echecs"] if not e["etape"].startswith("retour_")]
        ret = [e for r in rs for e in r["echecs"] if e["etape"].startswith("retour_")]
        d["liens"] += 1; d["ok" if not neuf else "echec"] += 1
        if any(r.get("retour") for r in rs): d["retour"] = ("échec : " + ", ".join(sorted({e["code"] for e in ret}))) if ret else "OK"
    for d in par_code.values(): d["lignes"].sort(key=lambda x: (isinstance(x, str), x if isinstance(x, int) else 0, str(x)))
    liens_echec = sum(1 for rs in par_lien.values() if any(r["echecs"] for r in rs))
    cmd = " ".join(["python3", str(pathlib.Path(__file__).resolve()), a.liens, a.dossier, "--sortie", str(sortie)]
                   + (["--etiquette", a.etiquette] if a.etiquette else []) + sum((["--prospects", p] for p in a.prospects), [])
                   + (["--port", str(a.port)] if a.port != 8771 else []) + (["--retour", a.retour] if a.retour != "premier" else [])
                   + (["--lignes", a.lignes] if a.lignes else []) + (["--vues", a.vues] if a.vues != "390,1280" else []))
    rap = {"etiquette": etiquette, "dossier": dossier, "commit": commit, "csv": str(pathlib.Path(a.liens).resolve()), "date": datetime.datetime.now().isoformat(timespec="seconds"),
           "duree_s": time.time() - t0, "nb_liens": len(tous), "vues": vues, "liens_ok": len(par_lien) - liens_echec, "liens_en_echec": liens_echec,
           "par_modele": par_modele, "par_code": par_code, "donnees": donnees, "commande": cmd, "liens": resultats}
    (sortie / f"{etiquette}.json").write_text(json.dumps(rap, ensure_ascii=False, indent=1), encoding="utf-8")
    (sortie / f"{etiquette}.md").write_text(markdown(rap), encoding="utf-8")
    print(f"\n{len(par_lien) - liens_echec} liens OK, {liens_echec} en échec · données : {donnees['nb_echecs']} échecs, {donnees['nb_avertissements']} avertissements")
    for code, d in sorted(par_code.items(), key=lambda x: -len(x[1]["lignes"])): print(f"  {code} : {len(d['lignes'])} liens")
    print(f"Rapport : {sortie / (etiquette + '.md')} et .json")
    sys.exit(1 if liens_echec or donnees["nb_echecs"] else 0)


if __name__ == "__main__":
    main()
