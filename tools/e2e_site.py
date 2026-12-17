# Parcours réel du configurateur dans un navigateur : site local, serveur simulé, charges utiles capturées dans /tmp/e2e
# Utilisation : python3 -m http.server 8765 (à la racine du dépôt), puis python3 tools/e2e_site.py, puis E2E_DIR=/tmp/e2e node worker/test.mjs
# Autre port ou autre dossier (plusieurs copies en parallèle) : E2E_PORT=8781 E2E_DIR=/tmp/e2e-prix python3 tools/e2e_site.py
# Le serveur simulé répond comme le vrai : soumission pour tout panier standard, « etude » si une option est sur étude.
import json, os, pathlib, sys
from playwright.sync_api import sync_playwright
PORT = os.environ.get("E2E_PORT", "8765")
DOSSIER = os.environ.get("E2E_DIR", "/tmp/e2e")
BASE = f"http://127.0.0.1:{PORT}/index.html"
CAT = json.loads((pathlib.Path(__file__).resolve().parent.parent / "data/catalogue.json").read_text(encoding="utf-8"))
ETUDE = {o["id"] for g in CAT["options"] for o in g["items"] if o.get("etude")}
os.makedirs(DOSSIER, exist_ok=True)
captures, errs, echecs = [], [], []

def api(route, req):
    h = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json"}
    if req.method == "OPTIONS": return route.fulfill(status=204, headers=h, body="")
    d = json.loads(req.post_data); captures.append(d)
    corps = {"ok": True, "ref": d["projet"]["ref"]}
    if ETUDE & set(d["projet"].get("options") or []): corps["etude"] = True
    else: corps["soumission"] = "https://api.lmsdigital.ca/s/" + "a1" * 20
    route.fulfill(status=201, headers=h, body=json.dumps(corps))

def routeur(route):
    u = route.request.url
    if u.startswith("http://127.0.0.1"): return route.continue_()
    if u.startswith("https://api.lmsdigital.ca/demande"): return api(route, route.request)
    if "rdap" in u: return route.fulfill(status=404, headers={"Access-Control-Allow-Origin": "*"}, body="")
    return route.abort()

def parcours(b, nom, vw, etapes, attendu):
    pg = b.new_page(viewport={"width": vw, "height": 900})
    pg.on("pageerror", lambda e: errs.append(f"{nom}: {e}"))
    pg.on("console", lambda m: m.type == "error" and "net::ERR_FAILED" not in m.text and errs.append(f"{nom} console: {m.text[:200]}"))
    pg.route("**/*", routeur)
    pg.goto(BASE); pg.wait_for_timeout(800)
    pg.evaluate("localStorage.clear(); sessionStorage.clear()"); pg.reload(); pg.wait_for_timeout(800)
    pg.locator("#demarrer").scroll_into_view_if_needed()
    etapes(pg)
    pg.wait_for_timeout(800)
    done = pg.locator("#cfgDone")
    texte = done.inner_text() if done.is_visible() else "(écran de fin absent) " + pg.locator("#cfgErr").inner_text()
    bouton = pg.locator("#cfgDone a.btn").first
    lien, libelle = (bouton.get_attribute("href"), bouton.inner_text().strip()) if bouton.count() else (None, None)
    debord = pg.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
    done.screenshot(path=f"{DOSSIER}/{nom}.png") if done.is_visible() else pg.screenshot(path=f"{DOSSIER}/{nom}.png")
    print(f"--- {nom} ({vw}px) : débordement horizontal={debord}\n{texte.strip()[:400]}\nbouton : {libelle} → {lien}")
    if libelle != attendu or debord: echecs.append(f"{nom} : bouton « {libelle} » (attendu « {attendu} »), débordement={debord}")
    pg.close()

def suivant(pg): pg.click("#cfgNext"); pg.wait_for_timeout(350)
def coords(pg, ent, courriel, tel=""):
    pg.fill("#cfgForm input[name=nom]", "Test Claude"); pg.fill("#cfgForm input[name=courriel]", courriel); pg.fill("#cfgForm input[name=entreprise]", ent)
    if tel: pg.fill("#cfgForm input[name=telephone]", tel)

def site(pg):
    pg.click('#cfgTpls .tc[data-id="toiture-soumission"]'); pg.wait_for_timeout(300); suivant(pg)
    pg.click('#cfgOpts [data-o="page"]'); suivant(pg)
    pg.fill("#cfgDomIn", "toituresgagnontest"); pg.wait_for_timeout(1500); suivant(pg)
    coords(pg, "Toitures Test inc.", "test@exemple.ca"); suivant(pg)

def kit(pg):
    pg.evaluate("const i = document.querySelector('#bcNom'); i.value = 'Polaire Test'; i.dispatchEvent(new Event('input', { bubbles: true }))"); pg.wait_for_timeout(500)
    pg.click('#cfgTpls .tc[data-id="marque"]'); pg.wait_for_timeout(300)
    for _ in range(4):
        if pg.locator("#cfgForm input[name=entreprise]").is_visible(): break
        suivant(pg)
    coords(pg, "Polaire Test", "polaire@exemple.ca", "819 555-0100"); suivant(pg)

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
        pg.goto(BASE); pg.wait_for_timeout(800)
        pg.evaluate("localStorage.clear(); sessionStorage.clear()"); pg.reload(); pg.wait_for_timeout(800)
        pg.locator("#demarrer").scroll_into_view_if_needed()
        pg.click('#cfgTpls .tc[data-id="toiture-soumission"]'); pg.wait_for_timeout(300); suivant(pg)
        pg.click('#cfgOpts [data-o="page"]'); suivant(pg)
        pg.fill("#cfgDomIn", "toituresfiables"); pg.wait_for_timeout(1500); suivant(pg)
        coords(pg, "Toitures Fiables inc.", "fiable@exemple.ca")
    fin = lambda: pg.locator("#cfgDone").inner_text() if pg.locator("#cfgDone").is_visible() else ""

    # 1. Serveur lent : double clic, message d'attente, réponse après 25 s (l'ancien délai de 20 s l'aurait perdue).
    ouvrir(); etat.update(mode="lent", refs=[], tenues=[])
    pg.dblclick("#cfgNext"); pg.wait_for_timeout(5000)
    ok("votre soumission arrive" in pg.locator("#cfgErr").inner_text(), "message d'attente absent après 5 s : " + pg.locator("#cfgErr").inner_text())
    ok(pg.locator("#cfgNext").is_disabled(), "bouton actif pendant l'envoi")
    pg.locator("#cfgNav").screenshot(path=f"{DOSSIER}/{nom}-attente.png")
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
    suivant(pg); pg.wait_for_timeout(800)
    t = fin(); lien = pg.locator('#cfgDone a[href^="mailto:"]')
    ok("Réessayer l'envoi" in t and lien.count() == 1 and lien.inner_text().strip() == "Envoyer par courriel", "échec : bouton ou lien courriel absent : " + t[:200])
    ok(pg.evaluate("window.__mailto.length") == 0, "échec : courriel ouvert tout seul")
    pg.locator("#cfgDone").screenshot(path=f"{DOSSIER}/{nom}-echec.png")
    pg.reload(); pg.wait_for_timeout(1000); pg.locator("#demarrer").scroll_into_view_if_needed()
    for _ in range(5):
        if pg.locator("#cfgForm input[name=entreprise]").is_visible(): break
        suivant(pg)
    coords(pg, "Toitures Fiables inc.", "fiable@exemple.ca"); suivant(pg); pg.wait_for_timeout(800)
    etat["mode"] = "ok"; pg.click("#cfgRetry"); pg.wait_for_timeout(1000)
    ok(len(etat["refs"]) == 3 and len(set(etat["refs"])) == 1, f"même référence à chaque essai (rechargement compris) : {etat['refs']}")
    ok("Voir ma soumission et payer le dépôt" in fin() and (etat["refs"][:1] or ["?"])[0] in fin(), "nouvel essai : pas d'écran de soumission : " + fin()[:200])
    ok(pg.evaluate("window.__mailto.length") == 0, "courriel ouvert tout seul")
    print(f"--- {nom} : échec, rechargement, nouvel essai → références {etat['refs']}")
    pg.close()

with sync_playwright() as p:
    b = p.chromium.launch()
    parcours(b, "site-bureau", 1280, site, "Voir ma soumission et payer le dépôt")
    parcours(b, "kit-bureau", 1280, kit, "Payer et télécharger mon kit")
    parcours(b, "site-cell", 390, site, "Voir ma soumission et payer le dépôt")
    parcours(b, "kit-cell", 390, kit, "Payer et télécharger mon kit")
    if os.environ.get("E2E_FIABILITE", "1") != "0": fiabilite(b)
    b.close()
for i, d in enumerate(captures): json.dump(d, open(f"{DOSSIER}/charge-{i}.json", "w"), ensure_ascii=False)
print("charges capturées :", len(captures), "| erreurs :", errs[:5], "| échecs :", echecs)
sys.exit(1 if errs or echecs or len(captures) != 4 else 0)
