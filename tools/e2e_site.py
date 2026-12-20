# Parcours réel de l'assistant dans un navigateur : site local, serveur simulé, charges utiles capturées dans /tmp/e2e
# L'assistant est sur /soumission/ (une question à la fois, puis UNE offre), le créateur de marque sur /marque/ (la Trousse s'achète depuis /marque/).
# La page de téléchargement de la Trousse (Worker, /kit/exemple) est ouverte aussi : fichiers fabriqués dans le navigateur, aucun CDN (trousse).
# La soumission de la Trousse avant le paiement (contrat à distance, LPC) et la version permanente des conditions (contrat).
# Utilisation : python3 -m http.server 8765 (à la racine du dépôt), puis python3 tools/e2e_site.py, puis E2E_DIR=/tmp/e2e node worker/test.mjs
# Accessibilité (tools/a11y.py, WCAG 2.1 AA) : lancée à la fin, comme le défilement ; E2E_A11Y=0 pour sauter.
# Effets d'interface (tools/e2e_effets.py) : après le défilement ; E2E_EFFETS=0 pour sauter.
# Autre port ou autre dossier (plusieurs copies en parallèle) : E2E_PORT=8781 E2E_DIR=/tmp/e2e-prix python3 tools/e2e_site.py
# Le serveur simulé répond comme le vrai : soumission pour toute offre du catalogue, « etude » pour un besoin particulier, une option
# sur étude, ou un site actuel qu'on ne refait pas (« J'ai déjà un site » sans gamme).
#
# 19 déc. 2026, grille 3 (assistant guidé, un seul prix, forfait annuel) : les parcours écrits pour le configurateur à 5 étapes
# (#cfg*) sont réécrits pour l'assistant (#as*). Aucun test n'est retiré ; ce que chacun vérifie est gardé, sauf ce qui n'existe plus :
#   - existant : le « déménagement » d'un site en fichiers HTML chiffré tout de suite (Mise en ligne Express + Hébergement mensuel)
#     n'existe plus (plus de mise en ligne payante ni d'hébergement mensuel). Vérifié à la place : adresse validée, « le refaire »
#     donne une offre avec la reprise comprise, tout autre but part à l'étude sans aucun prix affiché.
#   - options_modele : les fonctions d'un modèle ne se décochent plus une à une ; elles suivent la réponse à « Que doit faire votre
#     site ? ». Vérifié à la place : la réponse modifiée change l'offre, le total et le dépôt, et tient au rechargement.
#   - inclus_gamme : Rédaction et Version anglaise font toujours partie du Haut de gamme (plus décochables) ; ce sont les fonctions
#     comprises (rendez-vous, soumission, paiements) qui se gardent ou non, sans changer le prix : inclus_retires part au serveur.
#   - coherence : il n'y a plus de choix de mise en ligne ; elle est comprise dans le forfait annuel et son niveau est déduit
#     (boutique si le site vend). Vérifié dans la charge envoyée : boutique requise, niveau déduit, sans forfait annuel → aucune.
#   - nouveau : particulier (besoin sur mesure structuré, aucun prix affiché, envoyé à l'étude).
import json, os, pathlib, re, sys
from urllib.parse import urlencode
from playwright.sync_api import sync_playwright
import e2e_defilement      # position de défilement : rechargement, retour, nouvelle visite (tools/e2e_defilement.py)
import e2e_effets          # effets d'interface : « Retour en haut », apparitions jamais bloquées, cartes inclinées, ancres (tools/e2e_effets.py)
import a11y                 # accessibilité (WCAG 2.1 AA) : audit maison de toutes les pages et du Worker (tools/a11y.py)
PORT = os.environ.get("E2E_PORT", "8765")
DOSSIER = os.environ.get("E2E_DIR", "/tmp/e2e")
BASE = f"http://127.0.0.1:{PORT}/"
SOUMISSION = BASE + "soumission/"
CAT = json.loads((pathlib.Path(__file__).resolve().parent.parent / "data/catalogue.json").read_text(encoding="utf-8"))
ETUDE = {o["id"] for g in CAT["options"] for o in g["items"] if o.get("etude")}
OPT = {o["id"]: o for g in CAT["options"] for o in g["items"]}
GAM = {g["id"]: g for g in CAT["gammes"]}
PL = {f["id"]: f for f in CAT["forfaits"]}
FM = {f["id"]: f for f in CAT["createur_marque"]["forfaits"]}
T = {t["id"]: t for t in CAT["templates"]}
NB_CHARGES = 13
os.makedirs(DOSSIER, exist_ok=True)
captures, errs, echecs = [], [], []

def api(route, req):
    h = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json"}
    if req.method == "OPTIONS": return route.fulfill(status=204, headers=h, body="")
    d = json.loads(req.post_data); captures.append(d)
    corps = {"ok": True, "ref": d["projet"]["ref"]}
    p = d["projet"]
    if ETUDE & set(p.get("options") or []) or p.get("depart") == "particulier" or (p.get("depart") == "existant" and not p.get("gamme")): corps["etude"] = True
    else: corps["soumission"] = "https://api.lmsdigital.ca/s/" + "a1" * 20
    route.fulfill(status=201, headers=h, body=json.dumps(corps))

nl_captures = []     # inscriptions à l'infolettre reçues par le serveur simulé (jamais dans « captures » : ce ne sont pas des demandes)
def api_infolettre(route, req):
    h = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json"}
    if req.method == "OPTIONS": return route.fulfill(status=204, headers=h, body="")
    d = json.loads(req.post_data); nl_captures.append(d)
    if d.get("courriel", "").startswith("limite@"): return route.fulfill(status=429, headers=h, body=json.dumps({"ok": False, "etat": "limite", "erreur": "Trop de demandes pour le moment. Réessayez dans quelques minutes."}))
    route.fulfill(status=200, headers=h, body=json.dumps({"ok": True, "message": "Vérifiez vos courriels : un lien de confirmation vous attend. Il est valide 7 jours ; sans confirmation, votre adresse est effacée."}))

def routeur(route):
    u = route.request.url
    if u.startswith("http://127.0.0.1"): return route.continue_()
    if u.startswith("https://api.lmsdigital.ca/infolettre"): return api_infolettre(route, route.request)
    if u.startswith("https://api.lmsdigital.ca/demande"): return api(route, route.request)
    if "rdap" in u: return route.fulfill(status=404, headers={"Access-Control-Allow-Origin": "*"}, body="")
    return route.abort()

# ---------------------------------------------------------------- gestes de l'assistant
ESP = lambda s: (s or "").replace("\u00a0", " ").replace("\u202f", " ")
def txt(pg, sel): return ESP(pg.locator(sel).first.inner_text()) if pg.locator(sel).count() else ""
def q(pg, id, v): pg.click(f'#asQ [data-q="{id}"][data-v="{v}"]'); pg.wait_for_timeout(300)                 # répondre à une question à boutons
def etape(pg): return txt(pg, "#asQ h2")                                                                     # la question à l'écran
def fil(pg): return txt(pg, "#asFil")                                                                        # les réponses déjà données
def continuer(pg): pg.click("#asQ .as-suite button[type=submit]"); pg.wait_for_timeout(350)
def ajuster(pg):
    if not pg.evaluate("document.querySelector('#asQ .as-plus').open"): pg.click("#asQ .as-plus summary"); pg.wait_for_timeout(200)
def modifier(pg, e): pg.click(f'#asFil [data-mod="{e}"]'); pg.wait_for_timeout(300)
def coords(pg, ent, courriel, tel=""):
    pg.fill("#asQ input[name=nom]", "Test Claude"); pg.fill("#asQ input[name=courriel]", courriel); pg.fill("#asQ input[name=entreprise]", ent)
    if tel: pg.fill("#asQ input[name=telephone]", tel)
def envoyer(pg): pg.click("#asEnvoyer"); pg.wait_for_timeout(350)
def vers_offre(pg, besoin, budget="conseil", logo="oui", domaine="non"):
    # jusqu'à l'offre : répond aux questions qui se posent encore (une réponse déjà donnée dans l'onglet ne se repose pas)
    rep = {"Que doit faire votre site en premier ?": ("besoin", besoin), "Avez-vous déjà un logo ?": ("logo", logo), "Avez-vous déjà un nom de domaine ?": ("domaine", domaine), "Quel budget pour votre site ?": ("budget", budget)}
    for _ in range(len(rep)):
        e = etape(pg)
        if e not in rep: break
        q(pg, *rep[e])
def montant(v): return round(v * 100)
def totaux(gamme, options=(), marque=None):
    # total avant taxes et dépôt (cents, taxes du Québec incluses) : même règle que le serveur (dépôt = moitié de chaque ligne, taxée ligne par ligne)
    lignes = [GAM[gamme]["prix"]] + [OPT[o]["prix"] for o in options] + ([FM[marque]["prix"]] if marque else [])
    js_round = lambda x: int(x + 0.5) if x >= 0 else -int(-x + 0.5)
    parts = [js_round(montant(l) / 2) for l in lignes]
    return sum(lignes), sum(parts) + sum(sum(js_round(c * t / 100) for c in parts) for _, t in CAT["taxes"]["QC"])
def fmt_c(c):
    e, d = f"{c / 100:.2f}".split(".")
    return f"{int(e):,}".replace(",", " ") + "," + d + " $"
P = lambda n: f"{n:,}".replace(",", " ") + " $"      # montant affiché : 1 299 $ (espaces normalisées)
def page(b, nom, vw, tolere_404=False):
    pg = b.new_page(viewport={"width": vw, "height": 844 if vw < 500 else 900}, is_mobile=vw < 500, has_touch=vw < 500)
    pg.on("pageerror", lambda e: errs.append(f"{nom}: {e}"))
    pg.on("console", lambda m: m.type == "error" and "net::ERR_FAILED" not in m.text and not (tolere_404 and "404 (Not Found)" in m.text) and errs.append(f"{nom} console: {m.text[:200]}"))
    pg.route("**/*", routeur)
    return pg

def parcours(b, nom, vw, depart, etapes, attendu):
    pg = b.new_page(viewport={"width": vw, "height": 900})
    pg.on("pageerror", lambda e: errs.append(f"{nom}: {e}"))
    pg.on("console", lambda m: m.type == "error" and "net::ERR_FAILED" not in m.text and errs.append(f"{nom} console: {m.text[:200]}"))
    pg.route("**/*", routeur)
    pg.goto(BASE + depart); pg.wait_for_timeout(800)
    pg.evaluate("localStorage.clear(); sessionStorage.clear()"); pg.reload(); pg.wait_for_timeout(800)
    if pg.locator("#assistant").count(): pg.locator("#assistant").scroll_into_view_if_needed()
    etapes(pg)
    pg.wait_for_timeout(800)
    done = pg.locator("#asFin")
    texte = done.inner_text() if done.is_visible() else "(écran de fin absent) " + txt(pg, "#asErr")
    bouton = pg.locator("#asFin a.btn").first
    lien, libelle = (bouton.get_attribute("href"), bouton.inner_text().strip()) if bouton.count() else (None, None)
    debord = pg.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
    done.screenshot(path=f"{DOSSIER}/{nom}.png") if done.is_visible() else pg.screenshot(path=f"{DOSSIER}/{nom}.png")
    print(f"--- {nom} ({vw}px) : débordement horizontal={debord}\n{texte.strip()[:400]}\nbouton : {libelle} → {lien}")
    if not done.is_visible() or libelle != attendu or debord: echecs.append(f"{nom} : bouton « {libelle} » (attendu « {attendu} »), écran de fin={done.is_visible()}, débordement={debord}")
    pg.close()

# Site : Toiture → « recevoir des demandes de soumission » → j'ai mon logo → domaine voulu → « conseillez-moi » → UNE offre
# (Minimaliste : la soumission avec calcul y est comprise), une page de plus dans « Ajuster mon offre », coordonnées, envoi.
def site(pg):
    def ok(cond, msg):
        if not cond: echecs.append("site : " + msg)
    ok(etape(pg) == "Quel est votre métier ?", "première question : " + etape(pg))
    q(pg, "metier", "toiture-soumission")
    ok(pg.locator('#asQ [data-q="besoin"]').count() == 4 and pg.locator('#asQ .as-c-rec[data-v="soumissions"]').count() == 1, "4 besoins, « soumissions » conseillé pour Toiture")
    q(pg, "besoin", "soumissions"); q(pg, "logo", "oui")
    pg.fill("#asQ input[name=domaine]", "toituresgagnontest"); q(pg, "domaine", "non")
    ok(pg.locator('#asQ .as-ch [data-q="budget"]').count() <= 3, "plus de 3 choix côte à côte au budget")
    q(pg, "budget", "conseil")
    base, depot = totaux("minimaliste")
    ok(pg.locator("#asOffre").count() == 1 and "Site Minimaliste" in txt(pg, "#asOffre h3") and txt(pg, "#asTotal") == P(base) and txt(pg, "#asDepot") == fmt_c(depot),
       f"une seule offre, Minimaliste {P(base)}, dépôt {fmt_c(depot)} : {txt(pg, '#asOffre h3')} · {txt(pg, '#asTotal')} · {txt(pg, '#asDepot')}")
    ok(txt(pg, "#asAn") == f'{P(PL["annuel"]["prix"])}/an', "forfait annuel par année absent de l'offre : " + txt(pg, "#asAn"))
    ok(pg.locator("#asQ .as-alt button[data-g]").count() <= 2 and pg.locator("#asQ .btn.btn-big").count() == 1, "au plus une offre en dessous et une au-dessus, un seul bouton principal")
    ok("Soumission avec calcul : compris" in txt(pg, "#asOffre"), "la fonction demandée n'est pas dite comprise : " + txt(pg, "#asOffre")[:300])
    ok("Je veux toituresgagnontest.ca" in fil(pg), "domaine voulu absent des réponses : " + fil(pg)[:300])
    ajuster(pg); pg.check('#asQ [data-o="page"]'); pg.wait_for_timeout(300)
    base, depot = totaux("minimaliste", ["page"])
    ok(txt(pg, "#asTotal") == P(base) and txt(pg, "#asDepot") == fmt_c(depot), f"page ajoutée : {txt(pg, '#asTotal')} · {txt(pg, '#asDepot')}")
    continuer(pg)
    ok(f"dépôt de {fmt_c(depot)}" in txt(pg, "#asEnvoyer"), "le bouton d'envoi ne dit pas le dépôt : " + txt(pg, "#asEnvoyer"))
    coords(pg, "Toitures Test inc.", "test@exemple.ca"); envoyer(pg)

def kit(pg):
    # sur /marque/ : logo personnalisé, puis « Commander » la Trousse : /soumission/ s'ouvre avec la Trousse et ce logo
    pg.evaluate("const i = document.querySelector('#bcNom'); i.value = 'Polaire Test'; i.dispatchEvent(new Event('input', { bubbles: true }))"); pg.wait_for_timeout(500)
    with pg.expect_navigation(): pg.click('a[data-marque="kit"]')
    pg.wait_for_timeout(800)
    if "/soumission/" not in pg.url or "?" in pg.url: echecs.append(f"kit : adresse après « Commander » : {pg.url}")
    pg.locator("#assistant").scroll_into_view_if_needed()
    if etape(pg) != "Votre marque" or pg.locator('#asQ [data-fm="kit"][aria-pressed="true"]').count() != 1 or pg.locator("#asQ .as-logo svg").count() != 1 or "Polaire Test" not in txt(pg, "#asQ .as-logo"):
        echecs.append(f"kit : la Trousse et le logo du studio ne sont pas repris : {etape(pg)} · {txt(pg, '#asQ .as-logo')}")
    if pg.locator("#asQ [data-fm]").count() != 3: echecs.append("kit : les 3 forfaits de marque attendus")
    continuer(pg)
    coords(pg, "Polaire Test", "polaire@exemple.ca", "819 555-0100"); envoyer(pg)

# « J'ai déjà un site », depuis /forfaits/ : adresse validée ; « le refaire » mène à une offre (reprise des textes et des photos
# comprise) ; tout autre but part à l'étude, sans aucun prix à l'écran : la demande est reçue, la soumission suit en 24 h.
def existant(pg):
    def ok(cond, msg):
        if not cond: echecs.append("existant : " + msg)
    err = lambda: txt(pg, "#asErr")
    with pg.expect_navigation(): pg.click('a[href$="soumission/?existant=1"]')
    pg.wait_for_timeout(800); pg.locator("#assistant").scroll_into_view_if_needed()
    ok("?" not in pg.url and etape(pg) == "Que voulez-vous faire de votre site actuel ?", f"arrivée : {pg.url} · {etape(pg)}")
    ok(pg.locator("#asQ [data-exb]").count() == 3, "3 buts attendus")
    pg.click('#asQ [data-exb="heberger"]'); pg.wait_for_timeout(200)
    ok("adresse de votre site actuel" in err(), "adresse vide acceptée : " + err())
    pg.fill("#asQ input[name=ex_url]", "monsite"); pg.click('#asQ [data-exb="heberger"]'); pg.wait_for_timeout(200)
    ok("incomplète" in err(), "adresse sans domaine acceptée : " + err())
    pg.fill("#asQ input[name=ex_url]", "https://www.plomberietest.ca/accueil"); pg.click('#asQ [data-exb="refaire"]'); pg.wait_for_timeout(300)
    ok(etape(pg) == "Que doit faire votre site en premier ?", "« le refaire » ne mène pas aux questions du site : " + etape(pg))
    q(pg, "besoin", "appels"); q(pg, "logo", "oui")
    ok(etape(pg) == "Quel budget pour votre site ?", "site actuel : la question du nom de domaine ne se pose pas (il en a un) : " + etape(pg))
    q(pg, "budget", "essentiel")
    base, _ = totaux("essentiel")
    ok("Reprise des textes et des photos de votre site actuel : comprise" in txt(pg, "#asOffre") and txt(pg, "#asTotal") == P(base), "refaire : offre ou reprise comprise absente : " + txt(pg, "#asOffre")[:300])
    pg.locator("#asOffre").screenshot(path=f"{DOSSIER}/existant-refaire.png")
    modifier(pg, "exBut"); pg.click('#asQ [data-exb="heberger"]'); pg.wait_for_timeout(300)
    ok(etape(pg) == "Vos coordonnées" and txt(pg, "#asEnvoyer") == "Envoyer ma demande", f"autre but : pas à l'étude : {etape(pg)} · {txt(pg, '#asEnvoyer')}")
    ok(not re.search(r"\d\s?\$", txt(pg, "#asPanneau")), "un prix affiché avant l'étude : " + txt(pg, "#asPanneau")[:300])
    ok("plomberietest.ca" in fil(pg), "adresse du site absente des réponses : " + fil(pg))
    pg.locator("#asPanneau").screenshot(path=f"{DOSSIER}/existant-etude.png")
    n0 = len(captures); coords(pg, "Plomberie Test", "plomberie@exemple.ca"); envoyer(pg); pg.wait_for_timeout(800)
    p = captures[-1]["projet"] if len(captures) == n0 + 1 else {}
    ok(p.get("depart") == "existant" and p.get("gamme") is None and p.get("grille") == 3 and (p.get("existant") or {}).get("url") == "https://www.plomberietest.ca/accueil" and (p.get("existant") or {}).get("but") == "heberger",
       "envoi : " + json.dumps(p)[:300])
    ok("On regarde votre site" in txt(pg, "#asFin") and "plomberietest.ca" in txt(pg, "#asFin"), "écran de fin de l'étude : " + txt(pg, "#asFin")[:200])

# « J'ai un besoin particulier », depuis /sites/ : besoins à cocher, description obligatoire, budget ; aucun prix affiché ; la demande
# structurée part au serveur (depart particulier, sur_mesure) et l'écran de fin annonce un prix ferme en 24 h, sans bouton de paiement.
def particulier(pg):
    def ok(cond, msg):
        if not cond: echecs.append("particulier : " + msg)
    SM = CAT["sur_mesure"]
    with pg.expect_navigation(): pg.click('a[href$="soumission/?besoin=particulier"]')
    pg.wait_for_timeout(800); pg.locator("#assistant").scroll_into_view_if_needed()
    ok("?" not in pg.url and etape(pg) == "De quoi avez-vous besoin ?" and pg.locator("#asQ [data-smb]").count() == len(SM["besoins"]), f"arrivée : {pg.url} · {etape(pg)}")
    continuer(pg); ok("au moins un besoin" in txt(pg, "#asErr"), "aucun besoin accepté : " + txt(pg, "#asErr"))
    pg.click('#asQ [data-smb="gestion"]'); pg.click('#asQ [data-smb="portail"]'); pg.wait_for_timeout(200)
    ok(pg.locator('#asQ [data-smb][aria-pressed="true"]').count() == 2, "les besoins cochés ne sont pas marqués")
    continuer(pg); pg.fill("#asQ textarea[name=sm_description]", "Trop"); continuer(pg)
    ok("Décrivez votre besoin" in txt(pg, "#asErr"), "description trop courte acceptée : " + txt(pg, "#asErr"))
    desc = "Mes 40 clients doivent voir leurs factures, et mes 3 employés notent leurs passages."
    pg.fill("#asQ textarea[name=sm_description]", desc); pg.fill("#asQ input[name=sm_echeance]", "avant le printemps"); continuer(pg)
    ok(etape(pg) == "Avez-vous un budget en tête ?", "budget pas demandé : " + etape(pg))
    q(pg, "smBudget", SM["budgets"][1]["id"])
    ok(etape(pg) == "Vos coordonnées" and txt(pg, "#asEnvoyer") == "Envoyer ma demande", f"pas aux coordonnées : {etape(pg)} · {txt(pg, '#asEnvoyer')}")
    ok(not re.search(r"\d\s?\$", txt(pg, "#asQ")), "un prix affiché pour un besoin particulier : " + txt(pg, "#asQ")[:300])
    pg.locator("#asPanneau").screenshot(path=f"{DOSSIER}/particulier-coords.png")
    n0 = len(captures); coords(pg, "Entretien Test", "entretien@exemple.ca"); envoyer(pg); pg.wait_for_timeout(800)
    p = captures[-1]["projet"] if len(captures) == n0 + 1 else {}
    sm = p.get("sur_mesure") or {}
    ok(p.get("depart") == "particulier" and p.get("grille") == 3 and p.get("gamme") is None and sm.get("besoins") == ["gestion", "portail"] and sm.get("description") == desc
       and sm.get("budget") == SM["budgets"][1]["id"] and sm.get("echeance") == "avant le printemps", "envoi : " + json.dumps(p)[:400])
    ok("On étudie votre besoin" in txt(pg, "#asFin") and "prix ferme" in txt(pg, "#asFin"), "écran de fin : " + txt(pg, "#asFin")[:200])

# ---------------------------------------------------------------- fiabilité de l'envoi (environ 40 s ; E2E_FIABILITE=0 pour sauter)
# Serveur lent (réponse 25 s après le clic) : la page attend, rassure, puis montre la soumission ; aucun courriel ouvert tout seul.
# Double clic : un seul envoi. Échec réseau : « Réessayer l'envoi » et un lien courriel (jamais ouvert tout seul) ; le nouvel essai,
# et l'envoi après un rechargement de la page, renvoient la même référence (le serveur reconnaît le doublon).
MAILTO = """window.__mailto = []; document.addEventListener("click", e => { const a = e.target && e.target.closest && e.target.closest('a[href^="mailto:"]');
  if (a) { window.__mailto.push({ href: a.href, humain: e.isTrusted }); e.preventDefault(); } }, true);"""

def fiabilite(b):
    nom, H = "fiabilite", {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json"}
    etat = {"mode": "ok", "tenues": [], "refs": []}
    def ok(cond, msg):
        if not cond: echecs.append("fiabilité : " + msg)
    def repondre(route, ref):
        route.fulfill(status=201, headers=H, body=json.dumps({"ok": True, "ref": ref, "soumission": "https://api.lmsdigital.ca/s/" + "b2" * 20}))
    def api_f(route):
        req = route.request
        if req.method == "OPTIONS": return route.fulfill(status=204, headers=H, body="")
        ref = json.loads(req.post_data)["projet"]["ref"]; etat["refs"].append(ref)
        if etat["mode"] == "echec": return route.abort("failed")
        if etat["mode"] == "lent": return etat["tenues"].append((route, ref))
        repondre(route, ref)
    def routeur_f(route):
        u = route.request.url
        if u.startswith("http://127.0.0.1"): return route.continue_()
        if u.startswith("https://api.lmsdigital.ca/demande"): return api_f(route)
        if "rdap" in u: return route.fulfill(status=404, headers={"Access-Control-Allow-Origin": "*"}, body="")
        return route.abort()
    pg = b.new_page(viewport={"width": 1280, "height": 900})
    pg.on("pageerror", lambda e: errs.append(f"{nom}: {e}"))
    pg.on("console", lambda m: m.type == "error" and "net::ERR_FAILED" not in m.text and errs.append(f"{nom} console: {m.text[:200]}"))
    pg.add_init_script(MAILTO); pg.route("**/*", routeur_f)
    def ouvrir():
        pg.goto(SOUMISSION); pg.wait_for_timeout(800)
        pg.evaluate("localStorage.clear(); sessionStorage.clear()"); pg.reload(); pg.wait_for_timeout(800)
        pg.locator("#assistant").scroll_into_view_if_needed()
        q(pg, "metier", "toiture-soumission"); q(pg, "besoin", "soumissions"); q(pg, "logo", "oui")
        pg.fill("#asQ input[name=domaine]", "toituresfiables"); q(pg, "domaine", "non"); q(pg, "budget", "conseil"); continuer(pg)
        coords(pg, "Toitures Fiables inc.", "fiable@exemple.ca")
    fin = lambda: pg.locator("#asFin").inner_text() if pg.locator("#asFin").is_visible() else ""

    # 1. Serveur lent : double clic, message d'attente, réponse après 25 s (l'ancien délai de 20 s l'aurait perdue).
    ouvrir(); etat.update(mode="lent", refs=[], tenues=[])
    pg.dblclick("#asEnvoyer"); pg.wait_for_timeout(5000)
    ok("votre soumission arrive" in pg.locator("#asErr").inner_text(), "message d'attente absent après 5 s : " + pg.locator("#asErr").inner_text())
    ok(pg.locator("#asEnvoyer").is_disabled(), "bouton actif pendant l'envoi")
    pg.locator("#asQ .as-suite").screenshot(path=f"{DOSSIER}/{nom}-attente.png")
    pg.wait_for_timeout(20000)
    ok(len(etat["refs"]) == 1, f"double clic : {len(etat['refs'])} envois")
    if etat["tenues"]:
        route, ref = etat["tenues"].pop(0)
        try: repondre(route, ref)
        except Exception as e: ok(False, f"réponse après 25 s perdue (délai trop court) : {e}")
    pg.wait_for_timeout(800)
    ok("Voir ma soumission et payer le dépôt" in fin(), "serveur lent : pas d'écran de soumission : " + fin()[:200])
    ok(pg.evaluate("window.__mailto.length") == 0, "serveur lent : courriel ouvert tout seul")
    print(f"--- {nom} : serveur lent (25 s) → {fin()[:80]!r} · envois : {len(etat['refs'])}")

    # 2. Échec réseau : bouton « Réessayer l'envoi », lien courriel non ouvert, même référence après rechargement et au nouvel essai.
    ouvrir(); etat.update(mode="echec", refs=[])
    envoyer(pg); pg.wait_for_timeout(800)
    t = fin(); lien = pg.locator('#asFin a[href^="mailto:"]')
    ok("Réessayer l'envoi" in t and lien.count() == 1 and lien.inner_text().strip() == "Envoyer par courriel", "échec : bouton ou lien courriel absent : " + t[:200])
    ok(pg.evaluate("window.__mailto.length") == 0, "échec : courriel ouvert tout seul")
    pg.locator("#asFin").screenshot(path=f"{DOSSIER}/{nom}-echec.png")
    pg.reload(); pg.wait_for_timeout(1000); pg.locator("#assistant").scroll_into_view_if_needed()
    ok(etape(pg) == "Vos coordonnées", "rechargement : les réponses ne sont pas gardées (pas aux coordonnées) : " + etape(pg))
    coords(pg, "Toitures Fiables inc.", "fiable@exemple.ca"); envoyer(pg); pg.wait_for_timeout(800)
    etat["mode"] = "ok"; pg.click("#asRetry"); pg.wait_for_timeout(1000)
    ok(len(etat["refs"]) == 3 and len(set(etat["refs"])) == 1, f"même référence à chaque essai (rechargement compris) : {etat['refs']}")
    ok("Voir ma soumission et payer le dépôt" in fin() and (etat["refs"][:1] or ["?"])[0] in fin(), "nouvel essai : pas d'écran de soumission : " + fin()[:200])
    ok(pg.evaluate("window.__mailto.length") == 0, "courriel ouvert tout seul")
    print(f"--- {nom} : échec, rechargement, nouvel essai → références {etat['refs']}")
    pg.close()

# ---------------------------------------------------------------- page de la Trousse de marque (téléchargement, aucun envoi)
# La page telle que le Worker assemblé la rend (/kit/exemple : même gabarit et même CSP que /s/<jeton>/kit), dans Chromium ;
# lmsdigital.ca est servi par le serveur local (avec Access-Control-Allow-Origin: *, comme GitHub Pages). Aucune requête ailleurs
# qu'à api.lmsdigital.ca et lmsdigital.ca (jamais cdnjs, jsDelivr ni unpkg), aucune violation de la CSP ; les bibliothèques
# viennent de assets/vendor avec leur empreinte (SRI). Le .zip est fabriqué dans le navigateur et ouvert ici : SVG en contours,
# PNG de 3000 px, PDF de jsPDF, fiche de marque. Puis un fichier de bibliothèque modifié d'un octet : refusé par le navigateur.
RACINE = pathlib.Path(__file__).resolve().parent.parent
KIT_NODE = """const { assembler } = await import(process.env.LMS_RACINE + "/worker/assembler.mjs");
const W = (await import("data:text/javascript;base64," + Buffer.from(assembler()).toString("base64"))).default;
const r = await W.fetch(new Request("https://api.lmsdigital.ca/kit/exemple"), {}, { waitUntil() {}, passThroughOnException() {} });
process.stdout.write(JSON.stringify({ status: r.status, headers: Object.fromEntries(r.headers), body: await r.text() }));"""
CDN = ("cdnjs.cloudflare.com", "cdn.jsdelivr.net", "jsdelivr", "unpkg.com")

def trousse(b):
    import io, struct, subprocess, zipfile
    nom = "trousse"
    def ok(cond, msg):
        if not cond: echecs.append("trousse : " + msg)
    page = json.loads(subprocess.run(["node", "--input-type=module", "-e", KIT_NODE], env={**os.environ, "LMS_RACINE": str(RACINE)},
                                     capture_output=True, check=True, text=True).stdout)
    csp = page["headers"].get("content-security-policy", "")
    ok(page["status"] == 200 and "script-src https://lmsdigital.ca/assets/js/ https://lmsdigital.ca/assets/vendor/ 'sha256-" in csp, f"page ou CSP : {page['status']} · {csp}")
    def ouvrir(vw, alterer=None):
        reqs = []
        pg = b.new_page(viewport={"width": vw, "height": 844 if vw < 500 else 900}, is_mobile=vw < 500, has_touch=vw < 500, accept_downloads=True)
        if not alterer:
            pg.on("pageerror", lambda e: errs.append(f"{nom}: {e}"))
            pg.on("console", lambda m: m.type == "error" and errs.append(f"{nom} console: {m.text[:200]}"))
        pg.add_init_script("window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));")
        def route(r):
            u = r.request.url; reqs.append(u)
            if u == "https://api.lmsdigital.ca/kit/exemple": return r.fulfill(status=page["status"], headers=page["headers"], body=page["body"])
            if u.startswith("https://lmsdigital.ca/"):
                rep = r.fetch(url=BASE + u.split("https://lmsdigital.ca/", 1)[1])
                corps = rep.body() + (b"/**/" if alterer and alterer in u else b"")
                h = {k: v for k, v in rep.headers.items() if k.lower() != "content-length"}
                return r.fulfill(status=rep.status, headers={**h, "access-control-allow-origin": "*"}, body=corps)
            return r.abort()
        pg.route("**/*", route)
        pg.goto("https://api.lmsdigital.ca/kit/exemple"); pg.wait_for_timeout(300)
        return pg, reqs
    def reseau(reqs, quand):
        hotes = {u.split("/")[2] for u in reqs if u.startswith("http")}
        ok(not [u for u in reqs if any(c in u for c in CDN)], f"{quand} : requête vers un CDN : {[u for u in reqs if any(c in u for c in CDN)]}")
        ok(hotes <= {"api.lmsdigital.ca", "lmsdigital.ca"}, f"{quand} : autres hôtes contactés : {hotes}")
        vend = sorted({u.split("/assets/vendor/")[1] for u in reqs if "/assets/vendor/" in u})
        ok(vend == ["jspdf-4.2.1/jspdf.umd.min.js", "jszip-3.10.1/jszip.min.js", "opentype.js-1.3.4/opentype.min.js", "svg2pdf.js-2.9.0/svg2pdf.umd.min.js"], f"{quand} : bibliothèques : {vend}")
    # 1. ordinateur : aperçu, téléchargement, fichiers du .zip
    pg, reqs = ouvrir(1280)
    pg.wait_for_selector("#go:not([disabled])", timeout=20000)
    ok(pg.locator("#ap figure svg").count() == 3, "aperçu : 3 logos attendus")
    pg.screenshot(path=f"{DOSSIER}/{nom}-1280.png", full_page=True)
    with pg.expect_download(timeout=120000) as dl: pg.click("#go")
    zchemin = f"{DOSSIER}/{dl.value.suggested_filename}"; dl.value.save_as(zchemin)
    pg.wait_for_function("document.getElementById('et').textContent.includes('Trousse téléchargée')", timeout=20000)
    statut = pg.inner_text("#et"); n = int("".join(c for c in statut.split("fichiers")[0] if c.isdigit()) or 0)
    reseau(reqs, "1280 px"); ok(pg.evaluate("window.__csp") == [], f"violations de la CSP : {pg.evaluate('window.__csp')}")
    pg.close()
    z = zipfile.ZipFile(zchemin); fichiers = {i.filename: z.read(i.filename) for i in z.infolist() if not i.is_dir()}
    ok(len(fichiers) == n == 21, f"{len(fichiers)} fichiers dans le .zip, {n} annoncés : « {statut} »")
    ok(zchemin.endswith("trousse-de-marque-polaire-deneigement.zip"), f"nom du .zip : {zchemin}")
    largeur = lambda o: struct.unpack(">II", o[16:24]) if o[:8] == b"\x89PNG\r\n\x1a\n" else None
    for f, o in fichiers.items():
        if f.endswith(".svg"): ok(o.startswith(b"<svg xmlns=") and b"<path" in o and b"<text" not in o, f"{f} : SVG en contours")
        if f.endswith(".png"): ok(largeur(o) is not None and len(o) > 200, f"{f} : PNG illisible")
        if f.endswith(".pdf"): ok(o.startswith(b"%PDF-") and b"jsPDF 4.2.1" in o and o.rstrip().endswith(b"%%EOF"), f"{f} : PDF de jsPDF 4.2.1")
    for f in ("logo/polaire-deneigement-logo-couleur.png", "logo/polaire-deneigement-logo-blanc.png"):
        ok(f in fichiers and largeur(fichiers[f])[0] == 3000, f"{f} : 3000 px de large : {largeur(fichiers.get(f, b''))}")
    ok(largeur(fichiers.get("icones/polaire-deneigement-profil-facebook-instagram-1080.png", b"")) == (1080, 1080), "photo de profil 1080 × 1080")
    ok(len(fichiers.get("polaire-deneigement-fiche-de-marque.pdf", b"")) > 20000 and b"Polaire" in fichiers.get("LISEZMOI.txt", b""), "fiche de marque ou LISEZMOI")
    # 2. cellulaire : aperçu sans débordement
    pg, reqs = ouvrir(390)
    pg.wait_for_selector("#go:not([disabled])", timeout=20000)
    ok(not pg.evaluate("document.documentElement.scrollWidth > innerWidth + 1"), "390 px : débordement horizontal")
    pg.screenshot(path=f"{DOSSIER}/{nom}-390.png", full_page=True); reseau(reqs, "390 px"); pg.close()
    # 3. JSZip servi avec un octet de plus : l'empreinte ne correspond plus, le navigateur ne l'exécute pas
    pg, reqs = ouvrir(1280, alterer="jszip-3.10.1/jszip.min.js"); pg.wait_for_timeout(700)
    ok("composants non chargés" in pg.inner_text("#et") and pg.evaluate("typeof JSZip") == "undefined" and pg.locator("#go[disabled]").count() == 1,
       f"fichier modifié exécuté quand même : « {pg.inner_text('#et')} »")
    pg.close()
    tailles = sum(len(o) for o in fichiers.values())
    print(f"--- {nom} : bibliothèques de lmsdigital.ca/assets/vendor (SRI), aucun CDN ; {len(fichiers)} fichiers fabriqués dans le navigateur ({tailles // 1024} ko) ; fichier modifié refusé")

# ---------------------------------------------------------------- contrat à distance (LPC, art. 54.4 et 54.5) : la Trousse avant le paiement
# La soumission d'une Trousse de marque, telle que le Worker la rend (soumission.js › pageSoumission, typographie comprise), dans
# Chromium à 390 et 1280 px : adresse d'affaires (taxes selon sa province), puis annulation (non remboursable une fois téléchargée),
# vendeur et son adresse, conditions dans leur version permanente, tout cela AVANT la case « J'accepte » ; case obligatoire (sans elle,
# le formulaire ne part pas). Ordre : détail → adresse → « Avant d'accepter » → case → bouton. Puis la version des
# conditions, servie par le site local : elle existe et contient l'article 14. Captures contrat-trousse-*.png et contrat-conditions.png.
SOUMISSION_NODE = """const R = process.env.LMS_RACINE, { readFileSync } = await import("node:fs");
const SO = await import(R + "/worker/src/soumission.js"), T = await import(R + "/worker/src/typo.js");
const CAT = JSON.parse(readFileSync(R + "/data/catalogue.json", "utf8")), t = new Date().toISOString(), fin = new Date(Date.now() + 30 * 864e5).toISOString();
const d = { id: "LMS-261217-E2EK", recu: t, entreprise: "Entreprise Exemple", nom: "Camille Exemple", contact: "camille@exemple.ca", region: "QC", ajustements: [],
  donnees: { depart: "marque", marque: { forfait: "kit", design: { nom: "Exemple Design", slogan: "", perso: "frais", sym: "mono", ico: "maison", pal: 1, ac: "", lay: "h" } } } };
process.stdout.write(T.typoHtml(SO.pageSoumission(CAT, d, { jeton: "e2".repeat(20), cree: t, expire: fin, statut: "envoyee", accepte_le: null }, { env: { STRIPE_KEY: "sk_test_x" } })));"""

def contrat(b):
    import subprocess
    nom = "contrat"
    def ok(cond, msg):
        if not cond: echecs.append("contrat : " + msg)
    v = CAT["entreprise"]["legal_maj"]; url_c = f"https://lmsdigital.ca/conditions-{v}.html"
    page = subprocess.run(["node", "--input-type=module", "-e", SOUMISSION_NODE], env={**os.environ, "LMS_RACINE": str(RACINE)}, capture_output=True, check=True, text=True).stdout
    for vw in (390, 1280):
        pg = b.new_page(viewport={"width": vw, "height": 844 if vw < 500 else 900}, is_mobile=vw < 500, has_touch=vw < 500)
        pg.on("pageerror", lambda e: errs.append(f"{nom}: {e}"))
        envois = []
        def route(r):
            u = r.request.url
            if u == "https://api.lmsdigital.ca/s/" + "e2" * 20:
                if r.request.method == "POST": envois.append(r.request.post_data); return r.fulfill(status=200, headers={"Content-Type": "text/html; charset=utf-8"}, body="<p>Paiement (simulé)</p>")
                return r.fulfill(status=200, headers={"Content-Type": "text/html; charset=utf-8"}, body=page)
            return r.abort()
        pg.route("**/*", route)
        pg.goto("https://api.lmsdigital.ca/s/" + "e2" * 20); pg.wait_for_timeout(200)
        texte = pg.inner_text("body").replace("\u00a0", " ").replace("\u202f", " ")
        y = lambda sel: pg.locator(sel).first.bounding_box()["y"]
        case = y('input[name="accepte"]')
        ok(y("#avant-t") < case, f"{vw} px : « Avant d'accepter » après la case")
        ok(y("table") < y("#adr-rue") < y("#avant-t"), f"{vw} px : ordre attendu : détail, adresse d'affaires, « Avant d'accepter », case, bouton")
        ok(case < y("form button.btn"), f"{vw} px : la case avant le bouton")
        for t in ("ni reprise ni remboursée", "1 Lanctot, Gatineau (QC) J8Y 1B5", "819 921-2085", "13952983 Canada inc.", "Logo « Exemple Design »", "Logo en SVG, PNG et PDF"):
            ok(t in texte, f"{vw} px : « {t} » absent de la page")
        ok(y("text=ni reprise ni remboursée") < case and y("text=1 Lanctot") < case, f"{vw} px : annulation et adresse du vendeur doivent précéder la case")
        ok(pg.locator(f'label.ok a[href="{url_c}"]').count() == 1 and pg.locator(f'.avant a[href="{url_c}"]').count() == 1, f"{vw} px : la case et « Avant d'accepter » doivent renvoyer à {url_c}")
        ok(not pg.evaluate("document.documentElement.scrollWidth > innerWidth + 1"), f"{vw} px : débordement horizontal")
        pg.locator("#avant-t").scroll_into_view_if_needed(); pg.screenshot(path=f"{DOSSIER}/{nom}-trousse-{vw}.png", full_page=True)
        pg.click("form button.btn"); pg.wait_for_timeout(300)
        ok(not envois and pg.evaluate("document.querySelector('input[name=accepte]').validity.valueMissing"), f"{vw} px : envoyé sans la case cochée")
        pg.check('input[name="accepte"]'); pg.click("form button.btn"); pg.wait_for_timeout(300)
        ok(not envois and pg.evaluate("document.querySelector('input[name=rue]').validity.valueMissing"), f"{vw} px : envoyé sans l'adresse d'affaires")
        pg.fill("#adr-rue", "12, rue Exemple"); pg.fill("#adr-ville", "Gatineau"); pg.fill("#adr-cp", "J8Y 1A1")
        with pg.expect_request(lambda q: q.method == "POST"): pg.click("form button.btn")
        ok(envois == ["rue=12%2C+rue+Exemple&ville=Gatineau&code_postal=J8Y+1A1&accepte=1"], f"{vw} px : acceptation envoyée : {envois}")
        pg.close()
    # la version des conditions, à son adresse permanente (servie ici par le site local)
    pg = b.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    pg.on("pageerror", lambda e: errs.append(f"{nom}: {e}"))
    r = pg.goto(BASE + f"conditions-{v}.html"); pg.wait_for_timeout(200)
    texte = pg.inner_text("body").replace("\u00a0", " ")
    ok(r.status == 200 and "ce texte ne change plus" in texte and "ni repris ni remboursés" in texte and "Annulation et remboursement" in texte, f"conditions-{v}.html : {r.status}")
    pg.screenshot(path=f"{DOSSIER}/{nom}-conditions.png"); pg.close()
    pg = b.new_page(viewport={"width": 1280, "height": 900}); pg.goto(BASE + "conditions.html")
    ok(pg.locator(f'a[href="conditions-{v}.html"]').count() == 1, "conditions.html : lien vers l'adresse permanente de sa version"); pg.close()
    print(f"--- {nom} : Trousse avant le paiement (390 et 1280 px) : annulation, vendeur, conditions {v} avant la case obligatoire ; version permanente en ligne")

# ---------------------------------------------------------------- d'une page à l'autre (aucun envoi)
def liens(b):
    nom = "liens"
    def ok(cond, msg):
        if not cond: echecs.append("liens : " + msg)
    pg = b.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    pg.on("pageerror", lambda e: errs.append(f"{nom}: {e}"))
    # le registre simulé répond 404 (« domaine libre ») : le navigateur le note dans la console, ce n'est pas une erreur
    pg.on("console", lambda m: m.type == "error" and "net::ERR_FAILED" not in m.text and "404 (Not Found)" not in m.text and errs.append(f"{nom} console: {m.text[:200]}"))
    pg.route("**/*", routeur)
    pg.goto(BASE + "sites/"); pg.evaluate("localStorage.clear(); sessionStorage.clear()"); pg.reload(); pg.wait_for_timeout(600)
    # 1. nom de l'entreprise tapé sur /sites/ : repris sur /marque/ et dans l'assistant
    pg.fill("#persoNom", "Toitures Gagnon"); pg.wait_for_timeout(600)
    # 2. un modèle choisi sur /sites/ ouvre /soumission/ avec ce métier déjà répondu, à la question suivante
    pg.click('.show-rail a[data-id="toiture-soumission"]'); pg.wait_for_timeout(400)
    ok(pg.locator('#t-toiture-soumission').is_visible() and not pg.locator('#t-charpente-portfolio').is_visible(), "fiche Toiture pas affichée seule")
    with pg.expect_navigation(): pg.click('#t-toiture-soumission a[data-pick]')
    pg.wait_for_timeout(700)
    ok(pg.url.rstrip("/").endswith("/soumission"), f"adresse après « Choisir ce modèle » : {pg.url}")
    ok(T["toiture-soumission"]["metier"] in fil(pg) and etape(pg) == "Que doit faire votre site en premier ?", f"métier Toiture pas déjà répondu : {fil(pg)} · {etape(pg)}")
    vers_offre(pg, "soumissions"); continuer(pg)
    ok(pg.input_value('#asQ input[name="entreprise"]') == "Toitures Gagnon", "nom de l'entreprise pas repris dans l'assistant")
    pg.goto(BASE + "marque/"); pg.wait_for_timeout(700)
    ok(pg.input_value("#bcNom") == "Toitures Gagnon", "nom pas repris dans le créateur de marque : " + pg.input_value("#bcNom"))
    # studio de marque : métier deviné d'après le nom, 12 propositions, brouillon qui se partage par l'adresse, lien vers le site du métier
    ok(pg.input_value("#stMetier") == "toiture", "studio : métier pas deviné d'après « Toitures Gagnon » : " + pg.input_value("#stMetier"))
    ok(pg.locator("#stProps .lg-b").count() == 12, f"studio : {pg.locator('#stProps .lg-b').count()} propositions au lieu de 12")
    pg.locator("#stProps .lg-b").nth(3).click(); pg.wait_for_timeout(500)
    ok(pg.evaluate("(() => { const e = LMSMarque.nu(LMSMarque.etat()); return e.nom === 'Toitures Gagnon' && JSON.stringify(LMSMarque.decoder(LMSMarque.coder(e))) === JSON.stringify(e); })()"), "studio : le lien de brouillon ne redonne pas le même logo")
    ok(pg.locator("#stVie .maq").count() == 6 and "modele=toiture-soumission&marque=kit" in (pg.get_attribute("#stSite", "href") or ""), "studio : maquettes ou lien « Ajouter ce logo à mon site » : " + str(pg.get_attribute("#stSite", "href")))
    ok(pg.locator('#bcBuy a[data-marque]').count() == 3 and pg.locator("#stDetails .sor-f").count() == 3, "studio : les trois forfaits et leur détail ne sont pas tous affichés")
    # 2 bis. lien direct /soumission/?modele=…&marque=… (bouton du studio) : métier et logo déjà répondus, logo du studio dans l'offre
    pg.evaluate("localStorage.removeItem('lms-projet')")      # nouveau visiteur : les réponses données plus haut ne suivent pas
    with pg.expect_navigation(): pg.click("#stSite")
    pg.wait_for_timeout(800)
    ok("?" not in pg.url and T["toiture-soumission"]["metier"] in fil(pg), f"lien direct modèle + marque : {pg.url} · {fil(pg)}")
    q(pg, "besoin", "soumissions")
    ok(etape(pg) == "Avez-vous déjà un nom de domaine ?", "lien direct : le logo du studio n'est pas déjà répondu : " + etape(pg))
    q(pg, "domaine", "non"); q(pg, "budget", "conseil")
    base, depot = totaux("minimaliste", [], "kit")
    ok(txt(pg, "#asTotal") == P(base) and FM["kit"]["nom"] in txt(pg, "#asOffre") and FM["kit"]["nom"] in fil(pg), f"lien direct : Trousse absente de l'offre ({P(base)}) : {txt(pg, '#asTotal')} · {txt(pg, '#asOffre')[:200]}")
    # 3. domaine vérifié sur /mise-en-ligne/ : suit dans /soumission/
    pg.evaluate("localStorage.clear()")
    pg.goto(BASE + "mise-en-ligne/"); pg.wait_for_timeout(500)
    pg.fill("#domIn", "toituresverif"); pg.click("#domBtn"); pg.wait_for_timeout(1200)
    pg.locator("#domR .dom-ok").first.click(); pg.wait_for_timeout(300)
    with pg.expect_navigation(): pg.locator('a.btn[href$="soumission/"]').first.click()
    pg.wait_for_timeout(700)
    if etape(pg) == "Quel est votre métier ?": q(pg, "metier", "toiture-soumission")
    q(pg, "besoin", "appels"); q(pg, "logo", "oui")
    # le domaine vérifié répond déjà à la question du nom de domaine : elle ne se repose pas, la réponse est dans le fil et se modifie
    ok(etape(pg) == "Quel budget pour votre site ?" and "Je veux toituresverif.ca" in fil(pg), f"domaine vérifié pas repris comme réponse : {etape(pg)} · {fil(pg)}")
    q(pg, "budget", "conseil"); modifier(pg, "domaine")
    ok(pg.input_value("#asQ input[name=domaine]") == "toituresverif.ca", "domaine pas repris dans le champ : " + pg.input_value("#asQ input[name=domaine]"))
    # domaine effacé par le visiteur : retiré des réponses, et il ne revient pas tout seul au rechargement
    pg.fill("#asQ input[name=domaine]", ""); q(pg, "domaine", "non")
    ok("toituresverif" not in fil(pg) and "Pas encore de nom de domaine" in fil(pg), "domaine effacé mais encore dans les réponses : " + fil(pg))
    pg.reload(); pg.wait_for_timeout(800)
    modifier(pg, "domaine")
    ok("toituresverif" not in fil(pg) and pg.input_value("#asQ input[name=domaine]") == "", "domaine effacé revenu au rechargement : " + pg.input_value("#asQ input[name=domaine]"))
    # 4. anciens liens à ancre de la page unique
    for ancre, attendu in (("#demarrer", "/soumission/"), ("#templates", "/sites/"), ("#prix", "/soumission/#prix"), ("#faq", "/faq/"), ("#t-deneigement-saison", "/sites/#t-deneigement-saison")):
        pg.goto(BASE + ancre); pg.wait_for_timeout(700)
        ok(pg.url.endswith(attendu), f"{ancre} → {pg.url}")
    ok(pg.locator("#t-deneigement-saison").is_visible(), "#t-<modèle> : la bonne fiche n'est pas ouverte")
    # 5. « J'ai déjà un site » sur /mise-en-ligne/ : l'assistant s'ouvre à la question du site actuel, « l'héberger chez vous » déjà choisi
    pg.goto(BASE + "mise-en-ligne/"); pg.wait_for_timeout(500)
    with pg.expect_navigation(): pg.click('a[href$="soumission/?existant=heberger"]')
    pg.wait_for_timeout(700)
    ok(pg.locator('#asQ [data-exb="heberger"][aria-pressed=true]').count() == 1 and etape(pg) == "Que voulez-vous faire de votre site actuel ?", "lien de /mise-en-ligne/ : but pas préchoisi : " + etape(pg))
    # 6. menu du cellulaire : s'ouvre, mène à la page, marque la page courante
    pg.goto(BASE + "forfaits/"); pg.wait_for_timeout(500)
    pg.click(".pg-dock-menu"); pg.wait_for_timeout(600)
    ok(pg.locator("#pg-menu").is_visible(), "menu pas ouvert")
    ok(pg.locator('#pg-menu a[aria-current="page"]').inner_text().startswith("Forfaits"), "page courante pas marquée dans le menu")
    pg.keyboard.press("Escape"); pg.wait_for_timeout(500)
    ok(not pg.locator("#pg-menu").is_visible(), "Échap ne ferme pas le menu")
    pg.click(".pg-dock-menu"); pg.wait_for_timeout(500)
    with pg.expect_navigation(): pg.locator("#pg-menu a", has_text="Logo et marque").click()
    ok(pg.url.rstrip("/").endswith("/marque"), "menu : mauvaise page " + pg.url)
    print(f"--- {nom} : modèle, nom, lien direct modèle + marque, domaine (effacé : ne revient pas), anciennes ancres et menu vérifiés")
    pg.close()

# ---------------------------------------------------------------- lien de prospection (aucun envoi)
# /sites/?nom=…&modele=…&ville=… : aperçus au nom de l'entreprise (et à sa ville), fiche du modèle ouverte, bandeau en haut et
# « Obtenir mon prix pour … » vers /soumission/ avec ce modèle et ce nom (repris même sans la mémoire de l'onglet).
# Nom avec accents et apostrophe ; tentative d'injection affichée comme texte ; modèle inconnu ignoré ; adresse canonique sans paramètres.
def apercu(b):
    nom, ent = "apercu", "Rénovations L'Écuyer"
    dialogues = []
    def ok(cond, msg):
        if not cond: echecs.append("aperçu : " + msg)
    def page(vw):
        pg = b.new_page(viewport={"width": vw, "height": 844}, is_mobile=vw < 500, has_touch=vw < 500)
        pg.on("pageerror", lambda e: errs.append(f"{nom}: {e}"))
        pg.on("console", lambda m: m.type == "error" and "net::ERR_FAILED" not in m.text and errs.append(f"{nom} console: {m.text[:200]}"))
        pg.on("dialog", lambda d: (dialogues.append(d.message), d.dismiss()))
        pg.route("**/*", routeur)
        pg.goto(BASE + "sites/"); pg.evaluate("localStorage.clear(); sessionStorage.clear()")
        return pg
    lien = lambda **q: BASE + "sites/?" + urlencode(q)
    for vw in (390, 1440):
        pg = page(vw)
        pg.goto(lien(nom=ent, modele="finition-vente", ville="Aylmer")); pg.wait_for_timeout(900)
        band, cta = pg.locator("#apercuPour"), pg.locator("#apercuPour .pr-cta")
        ok(band.is_visible() and f"Voici à quoi pourrait ressembler le site de {ent}" in band.text_content(), f"{vw} px : bandeau absent ou texte : {band.text_content() if band.count() else '(aucun)'}")
        ok(cta.text_content().strip() == f"Obtenir mon prix pour {ent}", f"{vw} px : bouton « {cta.text_content().strip()} »")
        ok(pg.locator("#t-finition-vente").is_visible() and not pg.locator("#t-charpente-portfolio").is_visible(), f"{vw} px : fiche Finition pas ouverte seule")
        ok(pg.input_value("#persoNom") == ent, f"{vw} px : nom pas repris dans « Essayez avec le nom » : {pg.input_value('#persoNom')}")
        ok(pg.get_attribute('link[rel="canonical"]', "href") == "https://lmsdigital.ca/sites/", "adresse canonique : " + str(pg.get_attribute('link[rel="canonical"]', "href")))
        ok(not pg.evaluate("document.documentElement.scrollWidth > innerWidth + 1"), f"{vw} px : débordement horizontal")
        if vw >= 980: ok(pg.locator("#stageUrl").text_content() == "renovationslecuyer.ca", "aperçu : adresse " + pg.locator("#stageUrl").text_content())
        band.screenshot(path=f"{DOSSIER}/{nom}-{vw}.png")
        pg.click("#apercuPour .pr-voir"); pg.wait_for_timeout(600)
        mb = pg.locator("#mBody")
        ok(pg.locator("#modal").is_visible() and ent in pg.locator("#mBody .nav .logo").text_content() and "Aylmer" in mb.text_content(),
           f"{vw} px : aperçu en grand pas au nom ou à la ville de l'entreprise")
        pg.click("#mClose"); pg.wait_for_timeout(300)
        if vw < 500:
            # le bouton mène à /soumission/ avec le modèle et le nom, même si la mémoire de l'onglet est vide (lien ouvert ailleurs)
            ok("modele=finition-vente" in cta.get_attribute("href") and "nom=" in cta.get_attribute("href"), "lien du bouton : " + cta.get_attribute("href"))
            pg.evaluate("sessionStorage.clear()")
            with pg.expect_navigation(): cta.click()
            pg.wait_for_timeout(800)
            ok(pg.url.rstrip("/").endswith("/soumission"), f"adresse après « Obtenir mon prix pour … » : {pg.url}")
            ok(T["finition-vente"]["metier"] in fil(pg) and etape(pg) == "Que doit faire votre site en premier ?", f"métier Finition pas déjà répondu : {fil(pg)} · {etape(pg)}")
            vers_offre(pg, "appels"); continuer(pg)
            ok(pg.input_value('#asQ input[name="entreprise"]') == ent, "nom pas repris dans l'assistant : " + pg.input_value('#asQ input[name="entreprise"]'))
        pg.close()
    # tentative d'injection : affichée telle quelle, aucune balise créée, aucun script exécuté (bandeau, aperçus, aperçu en grand)
    xss = "<img src=x onerror=alert(1)>"
    pg = page(390)
    pg.goto(lien(nom=xss, modele="toiture-soumission")); pg.wait_for_timeout(900)
    ok(pg.locator("#apercuPour .pr-nom").text_content() == xss and pg.locator("#apercuPour .pr-cta").text_content().strip() == f"Obtenir mon prix pour {xss}", "injection : pas affichée comme texte")
    pg.locator("#t-toiture-soumission .chap-mob").scroll_into_view_if_needed(); pg.wait_for_timeout(1200)
    ok(xss in (pg.locator("#t-toiture-soumission .chap-mob .ms .logo").first.text_content() if pg.locator("#t-toiture-soumission .chap-mob .ms .logo").count() else ""), "injection : aperçu pas au nom tapé")
    pg.evaluate("scrollTo(0, 0)"); pg.click("#apercuPour .pr-voir"); pg.wait_for_timeout(600)
    ok(xss in pg.locator("#mBody .nav .logo").text_content(), "injection : aperçu en grand pas au nom tapé")
    ok(pg.locator('img[src="x"]').count() == 0 and not dialogues, f"injection : balise créée ou script exécuté ({pg.locator('img[src=x]').count()} img, dialogues {dialogues})")
    ok("<" not in pg.locator("#apercuPour .pr-cta").get_attribute("href"), "injection : lien du bouton pas encodé")
    pg.locator("#apercuPour").screenshot(path=f"{DOSSIER}/{nom}-injection.png")
    # le nom injecté suit jusqu'à l'assistant : champ rempli comme texte, aucune balise créée
    pg.click("#mClose"); pg.wait_for_timeout(300)
    with pg.expect_navigation(): pg.click("#apercuPour .pr-cta")
    pg.wait_for_timeout(800); vers_offre(pg, "soumissions"); continuer(pg)
    ok(pg.input_value('#asQ input[name="entreprise"]') == xss and pg.locator('img[src="x"]').count() == 0 and not dialogues, "injection : nom pas repris comme texte dans l'assistant")
    pg.close()
    # modèle inconnu (ou nom d'une propriété JavaScript) : ignoré, le bandeau reste avec le nom
    for inconnu in ("modele-inexistant", "toString"):
        pg = page(390)
        pg.goto(lien(nom="Test Modèle Inconnu", modele=inconnu)); pg.wait_for_timeout(800)
        h = pg.locator("#apercuPour .pr-cta").get_attribute("href") if pg.locator("#apercuPour .pr-cta").count() else ""
        ok(pg.locator("#apercuPour").is_visible() and "modele=" not in h and "nom=Test" in h and pg.locator("#apercuPour .pr-voir").count() == 0,
           f"modèle inconnu « {inconnu} » pas ignoré : {h}")
        ok(pg.locator("#t-charpente-portfolio").is_visible(), f"modèle inconnu « {inconnu} » : la première fiche n'est plus ouverte")
        pg.goto(SOUMISSION + "?modele=" + inconnu); pg.wait_for_timeout(700)
        ok(etape(pg) == "Quel est votre métier ?" and "?" not in pg.url, f"/soumission/?modele={inconnu} : pas ignoré : {etape(pg)} · {pg.url}")
        pg.close()
    # boutique : même lien sur /boutique/ (les deux boutiques y sont montrées au nom de l'entreprise)
    pg = page(390)
    pg.goto(BASE + "boutique/?" + urlencode({"nom": "Poterie Test", "modele": "boutique-locale"})); pg.wait_for_timeout(800)
    h = pg.locator("#apercuPour .pr-cta").get_attribute("href") if pg.locator("#apercuPour .pr-cta").count() else ""
    ok("modele=boutique-locale" in h and pg.input_value("#persoNom") == "Poterie Test", f"/boutique/ : bandeau ou nom absent : {h}")
    pg.close()
    print(f"--- {nom} : lien personnalisé (390 et 1440 px), injection affichée comme texte, modèle inconnu ignoré")

# ---------------------------------------------------------------- fonctions d'un modèle et lien d'aperçu (2 envois)
# Lien d'aperçu Déneigement → « Obtenir mon prix pour … » → métier déjà répondu ; le modèle demande deux fonctions (soumission avec
# calcul, paiements) : l'Essentiel, qui les ferait payer à part plus cher que le Minimaliste qui les comprend, n'est pas offert.
# Réponse changée pour « Faire sonner le téléphone » : les fonctions ne sont plus demandées, l'Essentiel devient l'offre plus simple ;
# total, dépôt et réponses suivent ; une option cochée puis décochée : idem ; rechargement : le choix tient ; l'envoi intercepté est
# l'Essentiel sans option. Puis, dans le même onglet, lien Charpentes et bouton « Obtenir mon prix » du menu : le modèle du lien bat
# l'ancien projet gardé (et le domaine de l'autre entreprise ne suit pas) ; le dernier métier choisi par le visiteur gagne ensuite.
def options_modele(b):
    nom = "options"
    def ok(cond, msg):
        if not cond: echecs.append("options : " + msg)
    lien = lambda **q: BASE + "sites/?" + urlencode(q)
    coche = lambda pg, o: pg.is_checked(f'#asQ [data-o="{o}"]')
    METIER = {t["id"]: t["metier"] for t in CAT["templates"]}
    mini, d_mini = totaux("minimaliste"); ess, d_ess = totaux("essentiel"); avec, d_avec = totaux("essentiel", ["paiements"])
    for vw in (390, 1440):
        pg = page(b, nom, vw, tolere_404=True)
        pg.goto(BASE + "sites/"); pg.evaluate("localStorage.clear(); sessionStorage.clear()")
        # 1. lien d'aperçu Déneigement, puis « Obtenir mon prix pour … » : métier répondu, « soumissions » conseillé
        pg.goto(lien(nom="Déneigement Exemple", modele="deneigement-saison", ville="Cantley")); pg.wait_for_timeout(800)
        with pg.expect_navigation(): pg.click("#apercuPour .pr-cta")
        pg.wait_for_timeout(900)
        ok(METIER["deneigement-saison"] in fil(pg) and etape(pg) == "Que doit faire votre site en premier ?" and pg.locator('#asQ .as-c-rec[data-v="soumissions"]').count() == 1,
           f"{vw} px : Déneigement pas répondu ou besoin pas conseillé : {fil(pg)} · {etape(pg)}")
        q(pg, "besoin", "soumissions"); q(pg, "logo", "oui"); pg.fill("#asQ input[name=domaine]", "deneigementexempletest"); q(pg, "domaine", "non")
        ok([x.get_attribute("data-v") for x in pg.locator('#asQ .as-ch [data-q="budget"]').all()] == ["minimaliste", "haut"], f"{vw} px : l'Essentiel (plus cher avec les fonctions à part) ne doit pas être offert")
        q(pg, "budget", "conseil"); ajuster(pg)
        ok(txt(pg, "#asTotal") == P(mini) and txt(pg, "#asDepot") == fmt_c(d_mini) and "Plus simple" not in txt(pg, "#asQ .as-alt"), f"{vw} px : offre du modèle complet ({P(mini)}) : {txt(pg, '#asTotal')} · {txt(pg, '#asQ .as-alt')}")
        for o in ("soumission", "paiements"):
            r = pg.locator(f'#asQ [data-o="{o}"]')
            ok(coche(pg, o) and r.is_disabled() and "Compris" in txt(pg, f'#asQ .as-opt:has([data-o="{o}"]) b') and "Demandé dans vos réponses" in txt(pg, f'#asQ .as-opt:has([data-o="{o}"])'),
               f"{vw} px : {o} pas « comprise, demandée par les réponses »")
        pg.locator("#asOffre").screenshot(path=f"{DOSSIER}/{nom}-complet-{vw}.png")
        # 2. réponse changée : « Faire sonner le téléphone » → retour direct à l'offre, fonctions plus demandées, Essentiel offert plus bas
        modifier(pg, "besoin"); q(pg, "besoin", "appels")
        ok(etape(pg) == "Votre offre", f"{vw} px : une réponse modifiée ne ramène pas droit à l'offre : {etape(pg)}")
        ajuster(pg)
        ok(txt(pg, "#asTotal") == P(mini) and not coche(pg, "soumission") and not coche(pg, "paiements") and not pg.locator('#asQ [data-o="soumission"]').is_disabled(), f"{vw} px : fonctions encore demandées après « appels »")
        ok(f"Plus simple : Site Essentiel" in txt(pg, '#asQ .as-alt [data-g="essentiel"]') and P(ess) in txt(pg, '#asQ .as-alt [data-g="essentiel"]'), f"{vw} px : offre plus simple absente : {txt(pg, '#asQ .as-alt')}")
        pg.click('#asQ .as-alt [data-g="essentiel"]'); pg.wait_for_timeout(400)
        ok("Site Essentiel" in txt(pg, "#asOffre h3") and txt(pg, "#asTotal") == P(ess) and txt(pg, "#asDepot") == fmt_c(d_ess),
           f"{vw} px : Essentiel : {txt(pg, '#asOffre h3')} · {txt(pg, '#asTotal')} · {txt(pg, '#asDepot')}")
        ok(pg.evaluate("document.activeElement && document.activeElement.matches('#asQ h2')") and "Offre changée" in (pg.locator("#asLive").text_content() or ""), f"{vw} px : offre changée : focus pas sur le titre ou changement pas annoncé : « {pg.locator('#asLive').text_content()} »")
        # option cochée puis décochée : total et dépôt suivent dans les deux sens, le focus reste sur la case, le changement est annoncé
        ajuster(pg); pg.check('#asQ [data-o="paiements"]'); pg.wait_for_timeout(400)
        ok(txt(pg, "#asTotal") == P(avec) and txt(pg, "#asDepot") == fmt_c(d_avec) and f"Paiements et dépôts ({P(OPT['paiements']['prix'])})" in txt(pg, "#asOffre"), f"{vw} px : option cochée : {txt(pg, '#asTotal')} · {txt(pg, '#asDepot')}")
        ok(pg.evaluate("document.activeElement && document.activeElement.dataset && document.activeElement.dataset.o") == "paiements" and P(avec) in ESP(pg.locator("#asLive").text_content()), f"{vw} px : focus perdu ou total pas annoncé : « {pg.locator('#asLive').text_content()} »")
        pg.uncheck('#asQ [data-o="paiements"]'); pg.wait_for_timeout(400)
        ok(txt(pg, "#asTotal") == P(ess) and "Paiements et dépôts" not in txt(pg, "#asOffre"), f"{vw} px : option décochée : {txt(pg, '#asTotal')}")
        pg.locator("#asOffre").screenshot(path=f"{DOSSIER}/{nom}-essentiel-{vw}.png")
        # 3. rechargement : même offre, mêmes réponses
        pg.reload(); pg.wait_for_timeout(1000)
        ok(etape(pg) == "Votre offre" and txt(pg, "#asTotal") == P(ess) and "Faire sonner le téléphone" in fil(pg), f"{vw} px : rechargement : {etape(pg)} · {txt(pg, '#asTotal')} · {fil(pg)[:200]}")
        # 4. coordonnées, envoi intercepté : Essentiel, aucune option, total du site
        continuer(pg); n0 = len(captures); coords(pg, "Déneigement Exemple", f"exemple{vw}@exemple.ca"); envoyer(pg); pg.wait_for_timeout(1200)
        d = captures[-1] if len(captures) == n0 + 1 else {"projet": {}}
        pj = d["projet"]
        ok(pj.get("depart") == "deneigement-saison" and pj.get("gamme") == "essentiel" and pj.get("options") == [] and pj.get("totaux", {}).get("avant_taxes") == ess and pj.get("domaine") == "deneigementexempletest.ca"
           and pj.get("forfaits_mensuels") == ["annuel"] and pj.get("mise_en_ligne") == "legale" and pj.get("totaux", {}).get("annuel") == PL["annuel"]["prix"] and pj.get("assistant", {}).get("besoin") == "appels",
           f"{vw} px : envoi : {json.dumps({k: pj.get(k) for k in ('depart', 'gamme', 'options', 'domaine', 'forfaits_mensuels', 'mise_en_ligne', 'totaux', 'assistant')})}")
        ok("Voir ma soumission et payer le dépôt" in txt(pg, "#asFin"), f"{vw} px : pas d'écran de soumission : {txt(pg, '#asFin')[:200]}")
        # 5. même onglet : lien Charpentes, puis « Obtenir mon prix » du menu (sans paramètre) : le modèle du lien bat l'ancien projet
        pg.goto(lien(nom="Ébénisterie Exemple", modele="charpente-portfolio", ville="Gatineau")); pg.wait_for_timeout(800)
        cta = ".pg-cta" if pg.locator(".pg-cta").is_visible() else ".pg-dock-cta"
        with pg.expect_navigation(): pg.click(cta)
        pg.wait_for_timeout(1000)
        ok(pg.locator("#asFin").is_hidden(), f"{vw} px : l'écran de fin de l'envoi précédent est revenu")
        ok(METIER["charpente-portfolio"] in fil(pg) and METIER["deneigement-saison"] not in fil(pg) and etape(pg) == "Que doit faire votre site en premier ?", f"{vw} px : mauvais métier après le lien Charpentes : {fil(pg)} · {etape(pg)}")
        q(pg, "besoin", "appels")
        if etape(pg) == "Avez-vous déjà un logo ?": q(pg, "logo", "oui")
        if etape(pg) == "Avez-vous déjà un nom de domaine ?":
            ok(pg.input_value("#asQ input[name=domaine]") == "", f"{vw} px : le domaine de l'autre entreprise a suivi : " + pg.input_value("#asQ input[name=domaine]")); q(pg, "domaine", "non")
        if etape(pg) == "Quel budget pour votre site ?": q(pg, "budget", "conseil")
        ok("deneigementexemple" not in fil(pg) and not pg.evaluate("sessionStorage.getItem('lms-domaine')"), f"{vw} px : le domaine de l'autre entreprise a suivi : {fil(pg)}")
        continuer(pg)
        ok(pg.input_value('#asQ input[name="entreprise"]') == "Ébénisterie Exemple", f"{vw} px : nom : {pg.input_value('#asQ input[name=entreprise]')}")
        if vw >= 980: pg.locator("#asPanneau").screenshot(path=f"{DOSSIER}/{nom}-lien-charpentes-{vw}.png")
        # 6. le dernier métier choisi par le visiteur gagne ensuite (rechargement, puis de nouveau le bouton du menu)
        modifier(pg, "metier"); q(pg, "metier", "toiture-soumission"); pg.reload(); pg.wait_for_timeout(900)
        ok(METIER["toiture-soumission"] in fil(pg), f"{vw} px : rechargement : le lien a repris le dessus sur le choix du visiteur : {fil(pg)}")
        pg.goto(BASE + "sites/"); pg.wait_for_timeout(500)
        with pg.expect_navigation(): pg.click(".pg-cta" if pg.locator(".pg-cta").is_visible() else ".pg-dock-cta")
        pg.wait_for_timeout(900)
        ok(METIER["toiture-soumission"] in fil(pg), f"{vw} px : menu : le dernier métier choisi n'a pas gagné : {fil(pg)}")
        print(f"--- {nom} ({vw}px) : modèle complet {P(mini)} (Essentiel pas offert), réponse changée → Essentiel {P(ess)}, dépôt {fmt_c(d_ess)}, gardé au rechargement, envoyé sans option ; lien Charpentes gagnant")
        pg.close()

# ---------------------------------------------------------------- fonctions comprises dans une gamme (390 et 1440 px, 2 envois)
# Électricité, « Faire sonner le téléphone », Haut de gamme : Rédaction et Version anglaise sont comprises d'office (cochées, non
# modifiables) ; les trois fonctions (rendez-vous, soumission, paiements) sont comprises mais pas demandées : décochées, « Compris »,
# jamais de prix barré. Rendez-vous cochée : total inchangé, changement annoncé, focus gardé ; rechargement : toujours cochée ;
# Minimaliste : la Version anglaise redevient une option payante ; de retour au Haut de gamme : rendez-vous toujours cochée ; retour
# arrière : idem ; envoi intercepté : gamme haut, rien de facturé en plus, inclus_retires = ["soumission", "paiements"] (le serveur
# le garde : worker/test.mjs, E2E_DIR).
def inclus_gamme(b):
    nom = "inclus"
    def ok(cond, msg):
        if not cond: echecs.append("inclus : " + msg)
    coche = lambda pg, o: pg.is_checked(f'#asQ [data-o="{o}"]')
    prix = lambda pg, o: txt(pg, f'#asQ .as-opt:has([data-o="{o}"]) b')
    HAUT = GAM["haut"]
    t_haut, _ = totaux("haut"); t_mini, _ = totaux("minimaliste")
    def comprises(pg, vw, quand, rdv):
        for o in HAUT["comprend"]:
            fct = o in ("rdv", "soumission", "paiements"); r = pg.locator(f'#asQ [data-o="{o}"]')
            ok(prix(pg, o) == "Compris" and r.is_disabled() == (not fct) and coche(pg, o) == ((not fct) or (o == "rdv" and rdv)) and pg.locator(f'#asQ .as-opt:has([data-o="{o}"]) s').count() == 0,
               f"{vw} px, {quand} : {o} : « {prix(pg, o)} », cochée={coche(pg, o)}, verrouillée={r.is_disabled()}")
        ok(txt(pg, "#asTotal") == P(t_haut), f"{vw} px, {quand} : total du Haut de gamme ({P(t_haut)}) : {txt(pg, '#asTotal')}")
    for vw in (390, 1440):
        pg = page(b, nom, vw, tolere_404=True)
        pg.goto(SOUMISSION); pg.evaluate("localStorage.clear(); sessionStorage.clear()")
        # 1. Électricité, sans fonction demandée, budget Haut de gamme
        pg.goto(SOUMISSION + "?modele=electricite-local"); pg.wait_for_timeout(900)
        ok(etape(pg) == "Que doit faire votre site en premier ?" and "?" not in pg.url, f"{vw} px : départ : {etape(pg)} · {pg.url}")
        vers_offre(pg, "appels", budget="haut"); ajuster(pg)
        ok("Site Haut de gamme" in txt(pg, "#asOffre h3"), f"{vw} px : offre : {txt(pg, '#asOffre h3')}")
        comprises(pg, vw, "Haut de gamme choisi", False)
        ok("Rédaction des textes : compris" in txt(pg, "#asOffre") and "Version anglaise : compris" in txt(pg, "#asOffre") and "Rendez-vous en ligne" not in txt(pg, "#asOffre"), f"{vw} px : compris de l'offre : {txt(pg, '#asOffre')[:400]}")
        pg.evaluate("document.querySelector('#asQ .as-plus').scrollIntoView({ block: 'center' })"); pg.wait_for_timeout(300)
        pg.screenshot(path=f"{DOSSIER}/{nom}-haut-{vw}.png")
        # 2. Rendez-vous cochée : total inchangé, annoncé, focus gardé ; elle s'ajoute aux « compris » de l'offre
        pg.check('#asQ [data-o="rdv"]'); pg.wait_for_timeout(500)
        comprises(pg, vw, "rendez-vous cochée", True)
        ok("Rendez-vous en ligne : compris" in txt(pg, "#asOffre"), f"{vw} px : rendez-vous absente de l'offre")
        ok(P(t_haut) in ESP(pg.locator("#asLive").text_content()), f"{vw} px : total pas annoncé : « {pg.locator('#asLive').text_content()} »")
        ok(pg.evaluate("document.activeElement && document.activeElement.dataset && document.activeElement.dataset.o") == "rdv", f"{vw} px : focus perdu")
        # 3. rechargement : toujours cochée
        pg.reload(); pg.wait_for_timeout(1100)
        ok(etape(pg) == "Votre offre", f"{vw} px : rechargement : {etape(pg)}")
        comprises(pg, vw, "rechargement", True)
        # 4. Minimaliste : la Version anglaise redevient une option payante, décochée, modifiable ; le total suit la gamme
        pg.click('#asQ .as-alt [data-g="minimaliste"]'); pg.wait_for_timeout(500); ajuster(pg)
        ok(prix(pg, "anglais") == P(OPT["anglais"]["prix"]) and not coche(pg, "anglais") and not pg.locator('#asQ [data-o="anglais"]').is_disabled() and prix(pg, "rdv") == "Compris" and coche(pg, "rdv")
           and txt(pg, "#asTotal") == P(t_mini), f"{vw} px : Minimaliste : anglais « {prix(pg, 'anglais')} », total {txt(pg, '#asTotal')}")
        pg.evaluate("document.querySelector('#asQ .as-plus').scrollIntoView({ block: 'center' })"); pg.wait_for_timeout(300)
        pg.screenshot(path=f"{DOSSIER}/{nom}-minimaliste-{vw}.png")
        # 5. de retour au Haut de gamme : rendez-vous toujours cochée
        pg.click('#asQ .as-alt [data-g="haut"]'); pg.wait_for_timeout(500); ajuster(pg)
        comprises(pg, vw, "retour au Haut de gamme", True)
        # 6. autre page, puis retour arrière : idem
        pg.goto(BASE + "faq/"); pg.wait_for_timeout(500); pg.go_back(); pg.wait_for_timeout(1100)
        comprises(pg, vw, "retour arrière", True)
        # 7. coordonnées, envoi intercepté
        continuer(pg); n0 = len(captures); coords(pg, "Ampère Test", f"ampere{vw}@exemple.ca"); envoyer(pg); pg.wait_for_timeout(1200)
        d = captures[-1] if len(captures) == n0 + 1 else {"projet": {}}
        pj = d["projet"]
        ok(pj.get("gamme") == "haut" and pj.get("inclus_retires") == ["soumission", "paiements"] and pj.get("options") == [] and pj.get("totaux", {}).get("avant_taxes") == t_haut,
           f"{vw} px : envoi : {json.dumps({k: pj.get(k) for k in ('gamme', 'options', 'inclus_retires', 'totaux')})}")
        ok("Voir ma soumission et payer le dépôt" in txt(pg, "#asFin"), f"{vw} px : pas d'écran de soumission : {txt(pg, '#asFin')[:200]}")
        ok(not pg.evaluate("document.documentElement.scrollWidth > innerWidth + 1"), f"{vw} px : débordement horizontal")
        print(f"--- {nom} ({vw}px) : Haut de gamme {P(t_haut)}, fonctions comprises gardées ou non sans changer le prix, tenu au rechargement, au changement de gamme ({P(t_mini)}) et au retour arrière ; envoyé avec inclus_retires")
        pg.close()

# ---------------------------------------------------------------- cohérence d'une commande (cellulaire, 3 envois)
# Boutique de dropshipping : même en répondant « Faire sonner le téléphone », l'offre reste la Boutique en ligne (requise par le
# modèle), jamais l'Essentiel ; envoyée avec l'option Boutique et la mise en ligne de niveau boutique (déduite, comprise dans le
# forfait annuel). Déneigement complet : les paiements sont demandés → niveau boutique. Plomberie sans forfait annuel : l'avertissement
# s'affiche, plus de « chaque année » dans l'offre, aucune mise en ligne ni forfait dans l'envoi ; un forfait mensuel coché suit.
def coherence(b):
    nom = "coherence"
    def ok(cond, msg):
        if not cond: echecs.append("cohérence : " + msg)
    pg = page(b, nom, 390, tolere_404=True)
    pg.goto(SOUMISSION); pg.evaluate("localStorage.clear(); sessionStorage.clear()")
    def envoi(ent, courriel):
        continuer(pg); n0 = len(captures); coords(pg, ent, courriel); envoyer(pg); pg.wait_for_timeout(1200)
        return captures[-1]["projet"] if len(captures) == n0 + 1 else {}
    # 1. boutique de dropshipping : boutique requise, Essentiel jamais offert, prix de la boutique
    pg.goto(SOUMISSION + "?modele=boutique-dropshipping"); pg.wait_for_timeout(900)
    ok(pg.locator('#asQ .as-c-rec[data-v="vente"]').count() == 1, "« Vendre en ligne » pas conseillé pour une boutique")
    q(pg, "besoin", "appels"); q(pg, "logo", "oui"); q(pg, "domaine", "non")
    ok("essentiel" not in [x.get_attribute("data-v") for x in pg.locator('#asQ [data-q="budget"]').all()], "boutique : l'Essentiel est offert au budget")
    q(pg, "budget", "conseil")
    total = CAT["gammes"][1]["prix"] + OPT["boutique"]["prix"]
    ok("Boutique en ligne" in txt(pg, "#asOffre h3") and txt(pg, "#asTotal") == P(total) and pg.locator('#asQ .as-alt [data-g="essentiel"]').count() == 0 and pg.locator('#asQ [data-o="boutique"]').count() == 0,
       f"boutique : offre ou total ({P(total)}) : {txt(pg, '#asOffre h3')} · {txt(pg, '#asTotal')}")
    pg.locator("#asOffre").screenshot(path=f"{DOSSIER}/{nom}-dropshipping-390.png")
    pj = envoi("Onde Test", "onde@exemple.ca")
    ok(pj.get("options") == ["boutique"] and pj.get("mise_en_ligne") == "boutique" and pj.get("gamme") == "minimaliste" and pj.get("totaux", {}).get("avant_taxes") == total, f"envoi du dropshipping : {json.dumps(pj)[:300]}")
    # 2. déneigement complet (soumission et paiements demandés) : mise en ligne de niveau boutique, déduite
    pg.goto(SOUMISSION + "?modele=deneigement-saison"); pg.wait_for_timeout(900)
    vers_offre(pg, "soumissions")
    pj = envoi("Neige Test", "neige@exemple.ca")
    ok(pj.get("gamme") == "minimaliste" and pj.get("options") == [] and pj.get("inclus_retires") == ["rdv"] and pj.get("mise_en_ligne") == "boutique", f"envoi du déneigement : {json.dumps(pj)[:300]}")
    # 3. plomberie sans forfait annuel : avertissement, plus de « chaque année », rien à mettre en ligne ; le Référencement local (il publie
    #    dans le site) n'est pas offert sans le forfait annuel ; les Réseaux sociaux (qui ne dépendent pas du site) le sont
    pg.goto(SOUMISSION + "?modele=plomberie-urgence"); pg.wait_for_timeout(900)
    vers_offre(pg, "appels")
    ok("Site Essentiel" in txt(pg, "#asOffre h3") and pg.locator("#asAn").count() == 1 and pg.is_checked("#asAnnuel"), "plomberie : forfait annuel pas compris d'avance dans l'offre")
    pg.uncheck("#asAnnuel"); pg.wait_for_timeout(400)
    ok(pg.locator("#asAn").count() == 0 and txt(pg, "#asQ .as-sans") == ESP(PL["annuel"]["sans"]) and pg.evaluate("document.activeElement && document.activeElement.id") == "asAnnuel",
       f"sans forfait annuel : avertissement absent ou « chaque année » encore affiché : {txt(pg, '#asQ .as-sans')}")
    ajuster(pg)
    seo = pg.locator('#asQ [data-p="seo"]')
    ok(seo.is_disabled() and not seo.is_checked() and ESP(PL["seo"]["sans_annuel"]) in txt(pg, "#asQ .as-plus"), "sans forfait annuel : Référencement local encore offert : " + txt(pg, "#asQ .as-plus")[-300:])
    pg.check('#asQ [data-p="reseaux"]'); pg.wait_for_timeout(400)
    ok(f'{P(PL["reseaux"]["prix"])}/mois' in txt(pg, "#asOffre"), "forfait mensuel coché absent de l'offre : " + txt(pg, "#asOffre")[-200:])
    # coché avec le forfait annuel, puis forfait annuel retiré : le Référencement local sort de l'offre et de l'envoi (gardé si le forfait revient)
    pg.check("#asAnnuel"); pg.wait_for_timeout(300); ajuster(pg); pg.check('#asQ [data-p="seo"]'); pg.wait_for_timeout(300); pg.uncheck("#asAnnuel"); pg.wait_for_timeout(400)
    ok(f'{P(PL["reseaux"]["prix"])}/mois' in txt(pg, "#asOffre") and PL["seo"]["nom"] not in txt(pg, "#asOffre"), "Référencement local encore dans l'offre sans forfait annuel : " + txt(pg, "#asOffre")[-200:])
    pg.locator("#asPanneau").screenshot(path=f"{DOSSIER}/{nom}-sans-annuel-390.png")
    pj = envoi("Tuyau Test", "tuyau@exemple.ca")
    ok(pj.get("gamme") == "essentiel" and pj.get("mise_en_ligne") is None and pj.get("forfaits_mensuels") == ["reseaux"] and pj.get("totaux", {}).get("annuel") == 0 and pj.get("totaux", {}).get("mensuel") == PL["reseaux"]["prix"],
       f"envoi sans forfait annuel : {json.dumps(pj)[:300]}")
    ok("sans forfait annuel, on vous remet ses fichiers" in txt(pg, "#asFin"), "écran de fin sans forfait annuel : " + txt(pg, "#asFin")[-300:])
    # 4. modèle Haut de gamme, budget « conseillez-moi » : cocher une fonction comprise ne fait jamais descendre l'offre au Minimaliste
    pg.goto(SOUMISSION + "?modele=design-luxe"); pg.wait_for_timeout(900)
    vers_offre(pg, "appels")
    ok("Haut de gamme" in txt(pg, "#asOffre h3"), "design-luxe : offre " + txt(pg, "#asOffre h3"))
    ajuster(pg); pg.check('#asQ [data-o="rdv"]'); pg.wait_for_timeout(400)
    ok("Haut de gamme" in txt(pg, "#asOffre h3") and P(GAM["haut"]["prix"]) in txt(pg, "#asTotal"), "design-luxe : fonction comprise cochée, offre descendue : " + txt(pg, "#asOffre h3") + " " + txt(pg, "#asTotal"))
    ok(not pg.evaluate("document.documentElement.scrollWidth > innerWidth + 1"), "débordement horizontal")
    print(f"--- {nom} (390px) : boutique requise ({P(total)}), niveau de mise en ligne déduit, sans forfait annuel → fichiers remis, Référencement local retiré, Réseaux sociaux suivi")
    pg.close()

# Infolettre (pied de page, fin d'un guide, /infolettre/) et pages « Après la mise en ligne » : la case n'est jamais cochée d'avance,
# rien ne part sans courriel valide ni case cochée, l'envoi se fait sur place, le texte de la case est celui de data/fidelite.json.
# Lien de recommandation ?ref=<code> : gardé pour l'onglet, joint à la demande (projet.parrain) ; cette demande n'entre pas dans les charges.
def infolettre(b):
    nom = "infolettre"
    FID = json.loads((pathlib.Path(__file__).resolve().parent.parent / "data/fidelite.json").read_text(encoding="utf-8"))
    def ok(cond, msg):
        if not cond: echecs.append("infolettre : " + msg)
    for vw, mobile in ((1280, False), (390, True)):
        pg = b.new_page(viewport={"width": vw, "height": 900}, is_mobile=mobile, has_touch=mobile)
        pg.on("pageerror", lambda e: errs.append(f"{nom}: {e}"))
        pg.on("console", lambda m: m.type == "error" and "net::ERR_FAILED" not in m.text and "429" not in m.text and errs.append(f"{nom} console: {m.text[:200]}"))
        pg.route("**/*", routeur)
        for chemin, source, sel in (("", "pied", ".pg-pied-nl"), ("guides/nom-de-domaine-ca/", "guide:guide-domaine", ".gd-nl"), ("infolettre/", "page", ".nl-page")):
            pg.goto(BASE + chemin); pg.wait_for_timeout(700)
            f = pg.locator(sel + " form[data-nl]"); f.scroll_into_view_if_needed(); pg.wait_for_timeout(300)
            ok(f.count() == 1, f"{chemin or 'accueil'} : formulaire introuvable ({sel})")
            case = f.locator("input[name=consentement]")
            ok(not case.is_checked(), f"{chemin or 'accueil'} : case cochée d'avance")
            texte = " ".join(f.locator(".nl-ok span").inner_text().replace("\u00a0", " ").split())
            ok(texte == FID["consentement"]["texte"], f"{chemin or 'accueil'} : texte de la case différent de data/fidelite.json : {texte}")
            n0 = len(nl_captures)
            f.locator("button.nl-b").click(); pg.wait_for_timeout(250)
            ok("adresse courriel valide" in f.locator(".nl-etat").inner_text() and len(nl_captures) == n0, f"{chemin or 'accueil'} : envoi sans courriel")
            f.locator("input[name=courriel]").fill("lectrice@exemple.ca"); f.locator("button.nl-b").click(); pg.wait_for_timeout(250)
            ok("Cochez la case" in f.locator(".nl-etat").inner_text() and len(nl_captures) == n0, f"{chemin or 'accueil'} : envoi sans la case cochée")
            if vw == 390: f.screenshot(path=f"{DOSSIER}/{nom}-{source.replace(':', '-')}-390-erreur.png")
            case.check(); f.locator("button.nl-b").click(); pg.wait_for_timeout(600)
            d = nl_captures[-1] if len(nl_captures) == n0 + 1 else {}
            ok(d == {"courriel": "lectrice@exemple.ca", "consentement": True, "version": FID["consentement"]["version"], "source": source, "site_web": ""}, f"{chemin or 'accueil'} : envoi reçu : {json.dumps(d, ensure_ascii=False)}")
            ok("Vérifiez vos courriels" in f.locator(".nl-etat").inner_text() and not f.locator("input[name=courriel]").is_visible(), f"{chemin or 'accueil'} : confirmation absente")
            ok(not pg.evaluate("document.documentElement.scrollWidth > innerWidth + 1"), f"{chemin or 'accueil'} ({vw}px) : débordement horizontal")
            f.screenshot(path=f"{DOSSIER}/{nom}-{source.replace(':', '-')}-{vw}.png")
        # refus du serveur (limite) : message d'erreur, formulaire gardé
        pg.goto(BASE + "infolettre/"); pg.wait_for_timeout(600); f = pg.locator(".nl-page form[data-nl]")
        f.locator("input[name=courriel]").fill("limite@exemple.ca"); f.locator("input[name=consentement]").check(); f.locator("button.nl-b").click(); pg.wait_for_timeout(600)
        ok("Trop de demandes" in f.locator(".nl-etat").inner_text() and f.locator("input[name=courriel]").is_visible(), "refus du serveur : message absent")
        pg.screenshot(path=f"{DOSSIER}/{nom}-page-{vw}.png", full_page=True)
        # pages légales : un lien, aucun formulaire
        pg.goto(BASE + "confidentialite.html"); pg.wait_for_timeout(400)
        ok(pg.locator("form").count() == 0 and pg.locator(".pg-pied-nl a[href='infolettre/']").count() == 1, "page légale : formulaire présent ou lien absent")
        # Après la mise en ligne
        pg.goto(BASE + "apres-la-mise-en-ligne/"); pg.wait_for_timeout(700)
        ok(pg.locator("h1").inner_text().strip().replace("\u00a0", " ") == "Après la mise en ligne, on ne disparaît pas" and pg.locator(".ap-c").count() >= 6, "Après la mise en ligne : contenu absent")
        ok(pg.locator(".pg-pied a[href$='apres-la-mise-en-ligne/']").count() == 1, "pied de page : lien « Après la mise en ligne » absent")
        ok(not pg.evaluate("document.documentElement.scrollWidth > innerWidth + 1"), f"Après la mise en ligne ({vw}px) : débordement horizontal")
        ok("crédit" not in pg.locator("main").inner_text(), "programme de recommandation annoncé alors qu'il n'est pas actif (data/fidelite.json)")
        pg.screenshot(path=f"{DOSSIER}/apres-{vw}.png", full_page=True)
        pg.close()
    # lien de recommandation : le code suit jusqu'à la demande
    pg = b.new_page(viewport={"width": 1280, "height": 900}); pg.route("**/*", routeur)
    pg.on("pageerror", lambda e: errs.append(f"{nom}: {e}"))
    pg.goto(SOUMISSION); pg.evaluate("localStorage.clear(); sessionStorage.clear()")
    pg.goto(SOUMISSION + "?ref=abcdefgh"); pg.wait_for_timeout(800)
    ok(pg.evaluate("sessionStorage.getItem('lms-parrain')") == "ABCDEFGH", "code de recommandation non gardé")
    pg.goto(BASE + "sites/"); pg.wait_for_timeout(400); pg.goto(SOUMISSION); pg.wait_for_timeout(800)
    n0 = len(captures); site(pg); pg.wait_for_timeout(1200)
    d = captures.pop() if len(captures) == n0 + 1 else {"projet": {}}
    ok(d["projet"].get("parrain") == "ABCDEFGH", f"code de recommandation absent de la demande : {json.dumps(d.get('projet', {}))[:200]}")
    pg.goto(SOUMISSION + "?ref=0O1I"); pg.evaluate("sessionStorage.clear()"); pg.goto(SOUMISSION + "?ref=<script>"); pg.wait_for_timeout(500)
    ok(pg.evaluate("sessionStorage.getItem('lms-parrain')") is None, "code de recommandation invalide gardé")
    pg.close()
    print(f"--- {nom} : {len(nl_captures)} inscriptions (pied, guide, page ; 1280 et 390 px), case jamais cochée d'avance, rien sans la case, refus du serveur affiché, pages légales sans formulaire, code de recommandation joint à la demande")


# E2E_SEULEMENT=liens,apercu : ne lancer que ces sections (mise au point ; le nombre de charges n'est alors pas vérifié)
SEUL = [x for x in os.environ.get("E2E_SEULEMENT", "").split(",") if x]
veut = lambda n: not SEUL or n in SEUL
with sync_playwright() as p:
    b = p.chromium.launch()
    if veut("site"):
        parcours(b, "site-bureau", 1280, "soumission/", site, "Voir ma soumission et payer le dépôt")
        parcours(b, "site-cell", 390, "soumission/", site, "Voir ma soumission et payer le dépôt")
    if veut("kit"):
        parcours(b, "kit-bureau", 1280, "marque/", kit, "Payer et télécharger ma trousse")
        parcours(b, "kit-cell", 390, "marque/", kit, "Payer et télécharger ma trousse")
    if veut("trousse"): trousse(b)
    if veut("contrat"): contrat(b)
    if veut("existant"): parcours(b, "existant-cell", 390, "forfaits/", existant, None)
    if veut("particulier"): parcours(b, "particulier-cell", 390, "sites/", particulier, None)
    if veut("liens"): liens(b)
    if veut("apercu"): apercu(b)
    if veut("options"): options_modele(b)
    if veut("coherence"): coherence(b)
    if veut("inclus"): inclus_gamme(b)
    if veut("infolettre"): infolettre(b)
    if veut("fiabilite") and os.environ.get("E2E_FIABILITE", "1") != "0": fiabilite(b)
    b.close()
    if veut("defilement") and os.environ.get("E2E_DEFILEMENT", "1") != "0": e2e_defilement.verifier(p, errs, echecs)
    if veut("effets") and os.environ.get("E2E_EFFETS", "1") != "0": e2e_effets.verifier(p, errs, echecs)
    if veut("a11y") and os.environ.get("E2E_A11Y", "1") != "0": a11y.verifier(p, errs, echecs, base=BASE)
for i, d in enumerate(captures): json.dump(d, open(f"{DOSSIER}/charge-{i}.json", "w"), ensure_ascii=False)
print("charges capturées :", len(captures), "| erreurs :", errs[:5], "| échecs :", echecs)
sys.exit(1 if errs or echecs or (not SEUL and len(captures) != NB_CHARGES) else 0)
