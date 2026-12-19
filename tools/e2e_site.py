# Parcours réel du configurateur dans un navigateur : site local, serveur simulé, charges utiles capturées dans /tmp/e2e
# Le configurateur est sur /soumission/, le créateur de marque sur /marque/ (le Kit s'achète depuis /marque/).
# La page de téléchargement de la Trousse (Worker, /kit/exemple) est ouverte aussi : fichiers fabriqués dans le navigateur, aucun CDN (trousse).
# La soumission de la Trousse avant le paiement (contrat à distance, LPC) et la version permanente des conditions (contrat).
# Utilisation : python3 -m http.server 8765 (à la racine du dépôt), puis python3 tools/e2e_site.py, puis E2E_DIR=/tmp/e2e node worker/test.mjs
# Accessibilité (tools/a11y.py, WCAG 2.1 AA) : lancée à la fin, comme le défilement ; E2E_A11Y=0 pour sauter.
# Autre port ou autre dossier (plusieurs copies en parallèle) : E2E_PORT=8781 E2E_DIR=/tmp/e2e-prix python3 tools/e2e_site.py
# Le serveur simulé répond comme le vrai : soumission pour tout panier standard, « etude » si une option est sur étude
# ou si un site actuel (« J'ai déjà un site ») ne peut pas être chiffré tout de suite (pas de gamme, pas en fichiers HTML).
import json, os, pathlib, sys
from urllib.parse import urlencode
from playwright.sync_api import sync_playwright
import e2e_defilement      # position de défilement : rechargement, retour, nouvelle visite (tools/e2e_defilement.py)
import a11y                 # accessibilité (WCAG 2.1 AA) : audit maison de toutes les pages et du Worker (tools/a11y.py)
PORT = os.environ.get("E2E_PORT", "8765")
DOSSIER = os.environ.get("E2E_DIR", "/tmp/e2e")
BASE = f"http://127.0.0.1:{PORT}/"
SOUMISSION = BASE + "soumission/"
CAT = json.loads((pathlib.Path(__file__).resolve().parent.parent / "data/catalogue.json").read_text(encoding="utf-8"))
ETUDE = {o["id"] for g in CAT["options"] for o in g["items"] if o.get("etude")}
os.makedirs(DOSSIER, exist_ok=True)
captures, errs, echecs = [], [], []

def api(route, req):
    h = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json"}
    if req.method == "OPTIONS": return route.fulfill(status=204, headers=h, body="")
    d = json.loads(req.post_data); captures.append(d)
    corps = {"ok": True, "ref": d["projet"]["ref"]}
    p, ex = d["projet"], d["projet"].get("existant") or {}
    etude_ex = p.get("depart") == "existant" and not p.get("gamme") and (ex.get("plateforme") != "html" or ex.get("voie") == "etude" or not p.get("mise_en_ligne"))
    if ETUDE & set(p.get("options") or []) or etude_ex: corps["etude"] = True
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

def parcours(b, nom, vw, depart, etapes, attendu):
    pg = b.new_page(viewport={"width": vw, "height": 900})
    pg.on("pageerror", lambda e: errs.append(f"{nom}: {e}"))
    pg.on("console", lambda m: m.type == "error" and "net::ERR_FAILED" not in m.text and errs.append(f"{nom} console: {m.text[:200]}"))
    pg.route("**/*", routeur)
    pg.goto(BASE + depart); pg.wait_for_timeout(800)
    pg.evaluate("localStorage.clear(); sessionStorage.clear()"); pg.reload(); pg.wait_for_timeout(800)
    if pg.locator("#configurateur").count(): pg.locator("#configurateur").scroll_into_view_if_needed()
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
    # sur /marque/ : logo personnalisé, puis « Commander » le Kit : /soumission/ s'ouvre avec le Kit et ce logo
    pg.evaluate("const i = document.querySelector('#bcNom'); i.value = 'Polaire Test'; i.dispatchEvent(new Event('input', { bubbles: true }))"); pg.wait_for_timeout(500)
    with pg.expect_navigation(): pg.click('a[data-marque="kit"]')
    pg.wait_for_timeout(800)
    if "/soumission/" not in pg.url or "?" in pg.url: echecs.append(f"kit : adresse après « Commander » : {pg.url}")
    pg.locator("#configurateur").scroll_into_view_if_needed()
    for _ in range(4):
        if pg.locator("#cfgForm input[name=entreprise]").is_visible(): break
        suivant(pg)
    coords(pg, "Polaire Test", "polaire@exemple.ca", "819 555-0100"); suivant(pg)

# « J'ai déjà un site », depuis /forfaits/ : adresse validée, réponse honnête pour WordPress (pas d'hébergement tel quel),
# puis site en fichiers HTML : déménagement chiffré (Mise en ligne Express + Hébergement), payé comptant. 5e charge capturée.
def existant(pg):
    def ok(cond, msg):
        if not cond: echecs.append("existant : " + msg)
    prog = lambda: pg.locator("#cfgProg").inner_text()
    with pg.expect_navigation(): pg.click('a[href$="soumission/?existant=1"]')
    pg.wait_for_timeout(800); pg.locator("#configurateur").scroll_into_view_if_needed()
    ok("?" not in pg.url and "Étape 2" in prog() and "Votre site actuel" in prog(), f"arrivée : {pg.url} · {prog()}")
    ok(pg.locator("#cfgEx[aria-pressed=true]").count() == 1, "point de départ « J'ai déjà un site » pas choisi")
    suivant(pg); ok("adresse de votre site actuel" in pg.locator("#cfgErr").inner_text(), "adresse vide acceptée : " + pg.locator("#cfgErr").inner_text())
    pg.fill("#cfgForm input[name=ex_url]", "monsite"); suivant(pg)
    ok("incomplète" in pg.locator("#cfgErr").inner_text(), "adresse sans domaine acceptée : " + pg.locator("#cfgErr").inner_text())
    pg.fill("#cfgForm input[name=ex_url]", "https://www.plomberietest.ca/accueil"); pg.click('[data-exb="heberger"]'); pg.wait_for_timeout(200); suivant(pg)
    ok("avec quoi votre site est fait" in pg.locator("#cfgErr").inner_text(), "plateforme pas demandée : " + pg.locator("#cfgErr").inner_text())
    pg.click('[data-exp="wordpress"]'); pg.wait_for_timeout(200)
    ok("Votre total s'affiche ici" in pg.locator("#cfgMini").inner_text(), "un prix avant la recommandation : " + pg.locator("#cfgMini").inner_text())
    suivant(pg)
    ok("Notre recommandation" in prog(), "pas à la recommandation : " + prog())
    hon = pg.locator("#cfgReco .ex-hon").inner_text() if pg.locator("#cfgReco .ex-hon").count() else ""
    ok("WordPress" in hon and "tel quel" in hon, "WordPress : pas de réponse honnête : " + hon)
    ok(pg.locator('[data-voie="refaire"][aria-pressed=true]').count() == 1 and pg.locator('[data-voie="etude"]').count() == 1 and pg.locator('[data-voie="demenager"]').count() == 0,
       "WordPress : il faut « le refaire » (recommandé) ou l'étude, jamais le déménagement tel quel")
    pg.locator("#cfgReco").screenshot(path=f"{DOSSIER}/existant-wordpress.png")
    pg.click("#cfgPrev"); pg.wait_for_timeout(300); pg.click('[data-exp="html"]'); pg.wait_for_timeout(200); suivant(pg)
    mel, heb = next(f for f in CAT["mise_en_ligne"]["forfaits"] if f["id"] == "express"), next(f for f in CAT["forfaits"] if f["id"] == "hebergement")
    ok(pg.locator('[data-voie="demenager"][aria-pressed=true]').count() == 1, "HTML : déménagement pas recommandé")
    ok(f'{mel["prix"]}' in pg.locator("#cfgMini").inner_text().replace("\u00a0", " "), "HTML : total de la mise en ligne absent : " + pg.locator("#cfgMini").inner_text())
    ok(f'{heb["prix"]}' in pg.locator("#cfgSum").inner_text(), "HTML : mensualité d'hébergement absente du résumé")
    pg.locator("#cfgReco").screenshot(path=f"{DOSSIER}/existant-html.png")
    suivant(pg); coords(pg, "Plomberie Test", "plomberie@exemple.ca"); suivant(pg)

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
        pg.locator("#configurateur").scroll_into_view_if_needed()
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
    pg.reload(); pg.wait_for_timeout(1000); pg.locator("#configurateur").scroll_into_view_if_needed()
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
    # 1. nom de l'entreprise tapé sur /sites/ : repris sur /marque/ et dans le configurateur
    pg.fill("#persoNom", "Toitures Gagnon"); pg.wait_for_timeout(600)
    # 2. un modèle choisi sur /sites/ ouvre /soumission/ avec ce modèle, à l'étape suivante
    pg.click('.show-rail a[data-id="toiture-soumission"]'); pg.wait_for_timeout(400)
    ok(pg.locator('#t-toiture-soumission').is_visible() and not pg.locator('#t-charpente-portfolio').is_visible(), "fiche Toiture pas affichée seule")
    with pg.expect_navigation(): pg.click('#t-toiture-soumission a[data-pick]')
    pg.wait_for_timeout(700)
    ok(pg.url.rstrip("/").endswith("/soumission"), f"adresse après « Choisir ce modèle » : {pg.url}")
    ok(pg.locator('#cfgTpls .tc[data-id="toiture-soumission"][aria-pressed="true"]').count() == 1, "modèle Toiture pas présélectionné")
    ok("Étape 2" in pg.locator("#cfgProg").inner_text(), "pas à l'étape 2 : " + pg.locator("#cfgProg").inner_text())
    ok(pg.input_value('#cfgForm input[name="entreprise"]') == "Toitures Gagnon", "nom de l'entreprise pas repris dans le configurateur")
    pg.goto(BASE + "marque/"); pg.wait_for_timeout(700)
    ok(pg.input_value("#bcNom") == "Toitures Gagnon", "nom pas repris dans le créateur de marque : " + pg.input_value("#bcNom"))
    # 3. domaine vérifié sur /mise-en-ligne/ : suit dans /soumission/
    pg.goto(BASE + "mise-en-ligne/"); pg.wait_for_timeout(500)
    pg.fill("#domIn", "toituresverif"); pg.click("#domBtn"); pg.wait_for_timeout(1200)
    pg.locator("#domR .dom-ok").first.click(); pg.wait_for_timeout(300)
    with pg.expect_navigation(): pg.click('a[data-mel="legale"]')
    pg.wait_for_timeout(700)
    ok(pg.input_value("#cfgDomIn") == "toituresverif.ca", "domaine pas repris : " + pg.input_value("#cfgDomIn"))
    ok("Domaine : toituresverif.ca" in pg.locator("#cfgSum").inner_text().replace("\u00a0", " "), "domaine absent du résumé")     # texte visible : espaces insécables normalisées
    # domaine effacé par le visiteur : retiré du résumé, et il ne revient pas tout seul au rechargement
    pg.fill("#cfgDomIn", ""); pg.wait_for_timeout(300)
    ok("Domaine :" not in pg.locator("#cfgSum").inner_text().replace("\u00a0", " "), "domaine effacé mais encore dans le résumé")
    pg.reload(); pg.wait_for_timeout(800)
    ok("Domaine :" not in pg.locator("#cfgSum").inner_text().replace("\u00a0", " ") and pg.input_value("#cfgDomIn") == "", "domaine effacé revenu au rechargement : " + pg.input_value("#cfgDomIn"))
    # 4. anciens liens à ancre de la page unique
    for ancre, attendu in (("#demarrer", "/soumission/"), ("#templates", "/sites/"), ("#prix", "/soumission/#prix"), ("#faq", "/faq/"), ("#t-deneigement-saison", "/sites/#t-deneigement-saison")):
        pg.goto(BASE + ancre); pg.wait_for_timeout(700)
        ok(pg.url.endswith(attendu), f"{ancre} → {pg.url}")
    ok(pg.locator("#t-deneigement-saison").is_visible(), "#t-<modèle> : la bonne fiche n'est pas ouverte")
    # 5. « Vous avez déjà un site ? » sur /mise-en-ligne/ : le parcours s'ouvre avec « Le déménager chez nous » déjà choisi
    pg.goto(BASE + "mise-en-ligne/"); pg.wait_for_timeout(500)
    with pg.expect_navigation(): pg.click('a[href$="soumission/?existant=heberger"]')
    pg.wait_for_timeout(700)
    ok(pg.locator('[data-exb="heberger"][aria-pressed=true]').count() == 1 and "Étape 2" in pg.locator("#cfgProg").inner_text(), "lien de /mise-en-ligne/ : but pas préchoisi : " + pg.locator("#cfgProg").inner_text())
    # 6. menu du cellulaire : s'ouvre, mène à la page, marque la page courante
    pg.goto(BASE + "forfaits/"); pg.wait_for_timeout(500)
    pg.click(".pg-dock-menu"); pg.wait_for_timeout(600)
    ok(pg.locator("#pg-menu").is_visible(), "menu pas ouvert")
    ok(pg.locator('#pg-menu a[aria-current="page"]').inner_text().startswith("Forfaits mensuels"), "page courante pas marquée dans le menu")
    pg.keyboard.press("Escape"); pg.wait_for_timeout(500)
    ok(not pg.locator("#pg-menu").is_visible(), "Échap ne ferme pas le menu")
    pg.click(".pg-dock-menu"); pg.wait_for_timeout(500)
    with pg.expect_navigation(): pg.locator("#pg-menu a", has_text="Logo et marque").click()
    ok(pg.url.rstrip("/").endswith("/marque"), "menu : mauvaise page " + pg.url)
    print(f"--- {nom} : modèle, nom, domaine (effacé : ne revient pas), anciennes ancres et menu vérifiés")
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
            ok(pg.locator('#cfgTpls .tc[data-id="finition-vente"][aria-pressed="true"]').count() == 1, "modèle Finition pas présélectionné")
            ok("Étape 2" in pg.locator("#cfgProg").inner_text(), "pas à l'étape 2 : " + pg.locator("#cfgProg").inner_text())
            ok(pg.input_value('#cfgForm input[name="entreprise"]') == ent, "nom pas repris dans le configurateur : " + pg.input_value('#cfgForm input[name="entreprise"]'))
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
    pg.close()
    # modèle inconnu (ou nom d'une propriété JavaScript) : ignoré, le bandeau reste avec le nom
    for inconnu in ("modele-inexistant", "toString"):
        pg = page(390)
        pg.goto(lien(nom="Test Modèle Inconnu", modele=inconnu)); pg.wait_for_timeout(800)
        h = pg.locator("#apercuPour .pr-cta").get_attribute("href") if pg.locator("#apercuPour .pr-cta").count() else ""
        ok(pg.locator("#apercuPour").is_visible() and "modele=" not in h and "nom=Test" in h and pg.locator("#apercuPour .pr-voir").count() == 0,
           f"modèle inconnu « {inconnu} » pas ignoré : {h}")
        ok(pg.locator("#t-charpente-portfolio").is_visible(), f"modèle inconnu « {inconnu} » : la première fiche n'est plus ouverte")
        pg.close()
    # boutique : même lien sur /boutique/ (les deux boutiques y sont montrées au nom de l'entreprise)
    pg = page(390)
    pg.goto(BASE + "boutique/?" + urlencode({"nom": "Poterie Test", "modele": "boutique-locale"})); pg.wait_for_timeout(800)
    h = pg.locator("#apercuPour .pr-cta").get_attribute("href") if pg.locator("#apercuPour .pr-cta").count() else ""
    ok("modele=boutique-locale" in h and pg.input_value("#persoNom") == "Poterie Test", f"/boutique/ : bandeau ou nom absent : {h}")
    pg.close()
    print(f"--- {nom} : lien personnalisé (390 et 1440 px), injection affichée comme texte, modèle inconnu ignoré")

# ---------------------------------------------------------------- options d'un modèle et lien d'aperçu (2 envois : 7 charges, 8 avec la cohérence)
# Lien d'aperçu Déneigement → « Obtenir mon prix pour … » → les options recommandées du modèle sont cochées d'avance mais se
# décochent (et se recochent) : total, dépôt, économie et résumé suivent ; rechargement et retour à l'étape 1 : le choix défait
# ne revient pas ; l'envoi intercepté n'a plus ces options. Puis, dans le même onglet, lien Charpentes et bouton « Obtenir mon prix »
# du menu : le modèle du lien bat l'ancien projet gardé (et le domaine de l'autre entreprise ne suit pas) ; le dernier modèle choisi
# par le visiteur gagne ensuite.
def montant(v):
    return round(v * 100)
def totaux_site(gamme, options, mel):
    OPT = {o["id"]: o for g in CAT["options"] for o in g["items"]}
    lignes = [next(g for g in CAT["gammes"] if g["id"] == gamme)["prix"]] + [OPT[o]["prix"] for o in options] + [next(m for m in CAT["mise_en_ligne"]["forfaits"] if m["id"] == mel)["prix"]]
    taux = CAT["taxes"]["QC"]
    js_round = lambda x: int(x + 0.5) if x >= 0 else -int(-x + 0.5)
    taxer = lambda cs: sum(sum(js_round(c * t / 100) for c in cs) for _, t in taux)
    parts = [js_round(montant(l) / 2) for l in lignes]
    return sum(lignes), parts and sum(parts) + taxer(parts)
def fmt_c(c):
    e, d = f"{c / 100:.2f}".split(".")
    return f"{int(e):,}".replace(",", " ") + "," + d + " $"

def options_modele(b):
    nom = "options"
    def ok(cond, msg):
        if not cond: echecs.append("options : " + msg)
    lien = lambda **q: BASE + "sites/?" + urlencode(q)
    txt = lambda pg, sel: pg.locator(sel).inner_text().replace("\u00a0", " ").replace("\u202f", " ") if pg.locator(sel).count() else ""
    presse = lambda pg, o: pg.get_attribute(f'#cfgOpts [data-o="{o}"]', "aria-pressed")
    METIER = {t["id"]: t["metier"] for t in CAT["templates"]}
    complet, _ = totaux_site("essentiel", ["soumission", "paiements"], "boutique")     # Paiements : la mise en ligne boutique suit
    sans, depot = totaux_site("essentiel", [], "legale")
    avec1, _ = totaux_site("essentiel", ["soumission"], "legale")
    for vw in (390, 1440):
        pg = b.new_page(viewport={"width": vw, "height": 844 if vw < 500 else 900}, is_mobile=vw < 500, has_touch=vw < 500)
        pg.on("pageerror", lambda e: errs.append(f"{nom}: {e}"))
        pg.on("console", lambda m: m.type == "error" and "net::ERR_FAILED" not in m.text and "404 (Not Found)" not in m.text and errs.append(f"{nom} console: {m.text[:200]}"))
        pg.route("**/*", routeur)
        pg.goto(BASE + "sites/"); pg.evaluate("localStorage.clear(); sessionStorage.clear()")
        # 1. lien d'aperçu Déneigement, puis « Obtenir mon prix pour … » : étape 2, options du modèle cochées d'avance, modifiables
        pg.goto(lien(nom="Déneigement Exemple", modele="deneigement-saison", ville="Cantley")); pg.wait_for_timeout(800)
        with pg.expect_navigation(): pg.click("#apercuPour .pr-cta")
        pg.wait_for_timeout(900)
        ok(pg.locator('#cfgTpls .tc[data-id="deneigement-saison"][aria-pressed="true"]').count() == 1 and "Étape 2" in txt(pg, "#cfgProg"), f"{vw} px : Déneigement pas choisi ou pas à l'étape 2 : {txt(pg, '#cfgProg')}")
        for o in ("soumission", "paiements"):
            r = pg.locator(f'#cfgOpts [data-o="{o}"]')
            etq = pg.locator(f'#cfgOpts [data-o="{o}"] .op').text_content().replace("\u00a0", " ")     # texte tel quel (l'étiquette est en capitales par CSS)
            ok(presse(pg, o) == "true" and r.get_attribute("aria-disabled") is None and "mod" in r.get_attribute("class") and "Recommandé avec ce modèle" in etq,
               f"{vw} px : {o} pas « recommandé, coché d'avance et modifiable » : {r.get_attribute('class')} · {etq}")
        ok(f"{complet} $" in txt(pg, "#cfgMini"), f"{vw} px : total du modèle complet ({complet} $) : {txt(pg, '#cfgMini')}")
        # 2. décocher les deux : total, dépôt, économie et résumé suivent ; note discrète sous chacune
        for o in ("soumission", "paiements"): pg.click(f'#cfgOpts [data-o="{o}"]'); pg.wait_for_timeout(250)
        pg.wait_for_timeout(900)
        ok(presse(pg, "soumission") == "false" and presse(pg, "paiements") == "false", f"{vw} px : options du modèle pas décochées")
        SANS = next(t for t in CAT["templates"] if t["id"] == "deneigement-saison")["sans_option"]
        ok(pg.locator("#cfgOpts .o-sans").count() == 2 and all(SANS[o] in txt(pg, f'#cfgOpts [data-o="{o}"] .o-sans') for o in ("soumission", "paiements")),
           f"{vw} px : note propre au modèle absente : {txt(pg, '#cfgOpts .og-rec')[:300]}")
        somme = txt(pg, "#cfgSum")
        ok(f"{sans} $" in txt(pg, "#sumTot") and "Soumission avec calcul" not in somme and "Paiements et dépôts" not in somme, f"{vw} px : résumé pas à jour : {somme[:300]}")
        if vw >= 980: ok(fmt_c(depot) in txt(pg, "#cfgMini"), f"{vw} px : dépôt attendu {fmt_c(depot)} : {txt(pg, '#cfgMini')}")
        ok(fmt_c(depot) in somme, f"{vw} px : dépôt du résumé, attendu {fmt_c(depot)}")
        pg.evaluate("document.querySelector('#cfgOpts .og-rec').scrollIntoView({ block: 'center' })"); pg.wait_for_timeout(500)
        pg.screenshot(path=f"{DOSSIER}/{nom}-decochees-{vw}.png")
        # recochée puis décochée de nouveau : modifiable dans les deux sens
        pg.click('#cfgOpts [data-o="soumission"]'); pg.wait_for_timeout(900)
        ok(presse(pg, "soumission") == "true" and f"{avec1} $" in txt(pg, "#sumTot"), f"{vw} px : recochée : {txt(pg, '#sumTot')}")
        pg.click('#cfgOpts [data-o="soumission"]'); pg.wait_for_timeout(900)
        # 3. rechargement, puis retour à l'étape 1 et même modèle recliqué : le choix défait ne revient pas
        pg.reload(); pg.wait_for_timeout(1000)
        ok("Étape 2" in txt(pg, "#cfgProg") and presse(pg, "soumission") == "false" and presse(pg, "paiements") == "false", f"{vw} px : rechargement : options revenues ({presse(pg, 'soumission')}, {presse(pg, 'paiements')}) · {txt(pg, '#cfgProg')}")
        pg.click("#cfgPrev"); pg.wait_for_timeout(300); pg.click('#cfgTpls .tc[data-id="deneigement-saison"]'); pg.wait_for_timeout(300); suivant(pg)
        ok(presse(pg, "soumission") == "false" and presse(pg, "paiements") == "false" and f"{sans} $" in txt(pg, "#sumTot"), f"{vw} px : modèle recliqué : options revenues")
        # 4. mise en ligne et domaine, coordonnées, envoi intercepté : plus ces options, total du site
        suivant(pg); pg.fill("#cfgDomIn", "deneigementexempletest"); pg.wait_for_timeout(1200); suivant(pg)
        n0 = len(captures); coords(pg, "Déneigement Exemple", f"exemple{vw}@exemple.ca"); suivant(pg); pg.wait_for_timeout(1200)
        d = captures[-1] if len(captures) == n0 + 1 else {"projet": {}}
        ok(d["projet"].get("depart") == "deneigement-saison" and not {"soumission", "paiements"} & set(d["projet"].get("options") or [1]) and d["projet"].get("totaux", {}).get("avant_taxes") == sans,
           f"{vw} px : envoi : {json.dumps(d.get('projet', {}).get('options'))} · {d.get('projet', {}).get('totaux')}")
        ok("Voir ma soumission et payer le dépôt" in txt(pg, "#cfgDone"), f"{vw} px : pas d'écran de soumission : {txt(pg, '#cfgDone')[:200]}")
        # 5. même onglet : lien Charpentes, puis « Obtenir mon prix » du menu (sans paramètre) : le modèle du lien bat l'ancien projet
        pg.goto(lien(nom="Ébénisterie Exemple", modele="charpente-portfolio", ville="Gatineau")); pg.wait_for_timeout(800)
        cta = ".pg-cta" if pg.locator(".pg-cta").is_visible() else ".pg-dock-cta"
        with pg.expect_navigation(): pg.click(cta)
        pg.wait_for_timeout(1000)
        ok(pg.locator("#cfgDone").is_hidden(), f"{vw} px : l'écran de fin de l'envoi précédent est revenu")
        ok(pg.locator('#cfgTpls .tc[data-id="charpente-portfolio"][aria-pressed="true"]').count() == 1 and METIER["charpente-portfolio"] in txt(pg, "#cfgSum .sum-t"), f"{vw} px : mauvais modèle après le lien Charpentes : {txt(pg, '#cfgSum .sum-t')}")
        ok("deneigementexemple" not in txt(pg, "#cfgSum") and not pg.evaluate("sessionStorage.getItem('lms-domaine')"), f"{vw} px : le domaine de l'autre entreprise a suivi")
        ok(pg.input_value('#cfgForm input[name="entreprise"]') == "Ébénisterie Exemple", f"{vw} px : nom : {pg.input_value('#cfgForm input[name=entreprise]')}")
        if vw >= 980: pg.locator("#cfgForm").screenshot(path=f"{DOSSIER}/{nom}-lien-charpentes-{vw}.png")
        # 6. le dernier modèle choisi par le visiteur gagne ensuite (rechargement, puis de nouveau le bouton du menu)
        pg.click('#cfgTpls .tc[data-id="toiture-soumission"]'); pg.wait_for_timeout(300); pg.reload(); pg.wait_for_timeout(900)
        ok(pg.locator('#cfgTpls .tc[data-id="toiture-soumission"][aria-pressed="true"]').count() == 1, f"{vw} px : rechargement : le lien a repris le dessus sur le choix du visiteur")
        pg.goto(BASE + "sites/"); pg.wait_for_timeout(500)
        with pg.expect_navigation(): pg.click(".pg-cta" if pg.locator(".pg-cta").is_visible() else ".pg-dock-cta")
        pg.wait_for_timeout(900)
        ok(pg.locator('#cfgTpls .tc[data-id="toiture-soumission"][aria-pressed="true"]').count() == 1, f"{vw} px : menu : le dernier modèle choisi n'a pas gagné")
        # (options comprises dans le Haut de gamme : voir inclus_gamme, plus bas)
        print(f"--- {nom} ({vw}px) : options du modèle décochées ({complet} $ → {sans} $, dépôt {fmt_c(depot)}), gardées au rechargement, envoi sans elles ; lien Charpentes gagnant")
        pg.close()

# ---------------------------------------------------------------- options comprises dans le Haut de gamme (390 et 1440 px, 2 envois : 9e et 10e charges)
# Électricité (Minimaliste), puis Haut de gamme : Rédaction et Version anglaise cochées d'avance dans « Compris dans le Haut de gamme »,
# « Comprise dans le Haut de gamme · 0 $ », sans cadenas ni prix barré, décochables. Version anglaise décochée : total inchangé, note
# « Votre site sera en français seulement » affichée et annoncée, focus gardé ; rechargement : toujours décochée ; Minimaliste : redevient
# une option payante, décochée ; de retour au Haut de gamme : toujours décochée (la Rédaction, cochée) ; retour arrière : idem ; envoi
# intercepté : gamme haut, jamais facturée, inclus_retires = ["anglais"] (le serveur le garde : worker/test.mjs, E2E_DIR).
def inclus_gamme(b):
    nom = "inclus"
    def ok(cond, msg):
        if not cond: echecs.append("inclus : " + msg)
    txt = lambda pg, sel: pg.locator(sel).inner_text().replace("\u00a0", " ").replace("\u202f", " ") if pg.locator(sel).count() else ""
    tc = lambda pg, sel: (pg.locator(sel).text_content() or "").replace("\u00a0", " ") if pg.locator(sel).count() else ""
    presse = lambda pg, o: pg.get_attribute(f'#cfgOpts [data-o="{o}"]', "aria-pressed")
    classe = lambda pg, o: pg.get_attribute(f'#cfgOpts [data-o="{o}"]', "class") or ""
    HAUT = next(g for g in CAT["gammes"] if g["id"] == "haut"); SANS = HAUT["sans_inclus"]
    OPT = {o["id"]: o for g in CAT["options"] for o in g["items"]}
    t_haut, _ = totaux_site("haut", [], "legale"); t_mini, _ = totaux_site("minimaliste", [], "legale")
    P = lambda n: f"{n:,}".replace(",", " ") + " $"      # montant affiché : 1 198 $ (espaces normalisées)
    def comprise(pg, o, on, vw, quand):
        r, cls, op = pg.locator(f'#cfgOpts [data-o="{o}"]'), classe(pg, o), tc(pg, f'#cfgOpts [data-o="{o}"] .op')
        ok(presse(pg, o) == ("true" if on else "false") and r.get_attribute("aria-disabled") is None and "lock" not in cls and "incg" in cls
           and pg.locator(f'#cfgOpts .og-inc [data-o="{o}"]').count() == 1 and "Comprise dans le Haut de gamme · 0 $" in op and r.locator("s").count() == 0,
           f"{vw} px, {quand} : {o} pas « comprise, cochée={on}, décochable » : {cls} · {op} · aria-pressed={presse(pg, o)}")
        note = tc(pg, f'#cfgOpts [data-o="{o}"] .o-sans')
        ok(note == ("" if on else SANS[o]), f"{vw} px, {quand} : note de {o} : « {note} »")
        desc = tc(pg, f'#cfgOpts [data-o="{o}"] .ot > small:not(.o-sans)')       # comprise : description de la gamme (Rédaction : toutes les pages)
        ok(desc == (HAUT.get("desc_inclus") or {}).get(o, OPT[o]["desc"]), f"{vw} px, {quand} : description de {o} : « {desc} »")
    for vw in (390, 1440):
        pg = b.new_page(viewport={"width": vw, "height": 844 if vw < 500 else 900}, is_mobile=vw < 500, has_touch=vw < 500)
        pg.on("pageerror", lambda e: errs.append(f"{nom}: {e}"))
        pg.on("console", lambda m: m.type == "error" and "net::ERR_FAILED" not in m.text and "404 (Not Found)" not in m.text and errs.append(f"{nom} console: {m.text[:200]}"))
        pg.route("**/*", routeur)
        pg.goto(SOUMISSION); pg.evaluate("localStorage.clear(); sessionStorage.clear()")
        # 1. Électricité (Minimaliste) : la Version anglaise est une option payante recommandée, décochée ; puis Haut de gamme
        pg.goto(SOUMISSION + "?modele=electricite-local"); pg.wait_for_timeout(900)
        ok("Étape 2" in txt(pg, "#cfgProg") and presse(pg, "anglais") == "false" and f'{OPT["anglais"]["prix"]} $' in tc(pg, '#cfgOpts [data-o="anglais"] .op'), f"{vw} px : départ Minimaliste : {txt(pg, '#cfgProg')} · {tc(pg, '#cfgOpts [data-o=anglais] .op')}")
        pg.click('#cfgGammes [data-g="haut"]'); pg.wait_for_timeout(900)      # total animé (650 ms)
        for o in ("redaction", "anglais", "rdv"): comprise(pg, o, True, vw, "Haut de gamme choisi")
        # option avancée comprise au choix (décision du 18 déc.) : rendez-vous choisi d'avance, modèle 3D en option payante
        ok(pg.locator('#cfgOpts .og-inc input[name="cfgAv"]').count() == 2 and pg.is_checked('#cfgOpts input[name="cfgAv"][value="rdv"]')
           and pg.locator('#cfgOpts .og-inc [data-o="modele3d"]').count() == 0 and presse(pg, "modele3d") == "false"
           and f'{OPT["modele3d"]["prix"]} $' in tc(pg, '#cfgOpts [data-o="modele3d"] .op'), f"{vw} px : choix de l'option avancée : rendez-vous coché d'avance, 3D en option attendus")
        ok(P(t_haut) in txt(pg, "#cfgMini") and P(t_haut) in tc(pg, "#sumTot"), f"{vw} px : total du Haut de gamme ({P(t_haut)}) : {txt(pg, '#cfgMini')}")
        pg.evaluate("document.querySelector('#cfgOpts .og-inc').scrollIntoView({ block: 'center' })"); pg.wait_for_timeout(400)
        pg.screenshot(path=f"{DOSSIER}/{nom}-haut-{vw}.png")
        # 2. Version anglaise décochée : total inchangé, note affichée et annoncée, focus gardé sur la ligne
        pg.click('#cfgOpts [data-o="anglais"]'); pg.wait_for_timeout(1100)
        comprise(pg, "anglais", False, vw, "décochée"); comprise(pg, "redaction", True, vw, "anglais décochée")
        ok(P(t_haut) in txt(pg, "#cfgMini") and "Version anglaise" not in txt(pg, "#cfgSum"), f"{vw} px : total changé ou anglais au résumé : {txt(pg, '#cfgMini')}")
        ok("français seulement" in tc(pg, "#cfgLive") and P(t_haut) in tc(pg, "#cfgLive"), f"{vw} px : note pas annoncée : « {tc(pg, '#cfgLive')} »")
        ok(pg.evaluate("document.activeElement && document.activeElement.dataset && document.activeElement.dataset.o") == "anglais", f"{vw} px : focus perdu")
        pg.evaluate("document.querySelector('#cfgOpts .og-inc').scrollIntoView({ block: 'center' })"); pg.wait_for_timeout(400)
        pg.screenshot(path=f"{DOSSIER}/{nom}-anglais-retiree-{vw}.png")
        # 2 bis. option avancée : au clavier (flèche), le modèle 3D devient la comprise ; le rendez-vous redevient une option non cochée
        pg.focus('#cfgOpts input[name="cfgAv"][value="rdv"]'); pg.keyboard.press("ArrowRight"); pg.wait_for_timeout(1100)
        comprise(pg, "modele3d", True, vw, "3D choisi au clavier")
        ok(pg.is_checked('#cfgOpts input[name="cfgAv"][value="modele3d"]') and pg.locator('#cfgOpts .og-inc [data-o="rdv"]').count() == 0 and presse(pg, "rdv") == "false"
           and P(t_haut) in txt(pg, "#cfgMini") and "comprise" in tc(pg, "#cfgLive")
           and pg.evaluate("document.activeElement && document.activeElement.name") == "cfgAv", f"{vw} px : 3D choisi : total {txt(pg, '#cfgMini')} · annonce « {tc(pg, '#cfgLive')} »")
        # 3. rechargement : toujours décochée
        pg.reload(); pg.wait_for_timeout(1100)
        ok("Étape 2" in txt(pg, "#cfgProg"), f"{vw} px : rechargement : {txt(pg, '#cfgProg')}")
        comprise(pg, "anglais", False, vw, "rechargement"); comprise(pg, "redaction", True, vw, "rechargement"); comprise(pg, "modele3d", True, vw, "rechargement")
        # 4. Minimaliste : la Version anglaise redevient une option payante, décochée ; le total suit la gamme
        pg.click('#cfgGammes [data-g="minimaliste"]'); pg.wait_for_timeout(500)
        cls = classe(pg, "anglais")
        ok(presse(pg, "anglais") == "false" and "incg" not in cls and "lock" not in cls and pg.locator("#cfgOpts .og-inc").count() == 0
           and f'{OPT["anglais"]["prix"]} $' in tc(pg, '#cfgOpts [data-o="anglais"] .op') and presse(pg, "redaction") == "false", f"{vw} px : Minimaliste : {cls} · {tc(pg, '#cfgOpts [data-o=anglais] .op')} · rédaction {presse(pg, 'redaction')}")
        ok(P(t_mini) in txt(pg, "#cfgMini"), f"{vw} px : total Minimaliste ({P(t_mini)}) : {txt(pg, '#cfgMini')}")
        ok(tc(pg, '#cfgOpts [data-o="redaction"] .ot > small:not(.o-sans)') == OPT["redaction"]["desc"], f"{vw} px : Minimaliste : description de l'option Rédaction (par page) attendue")
        pg.evaluate("document.querySelector('#cfgOpts [data-o=anglais]').scrollIntoView({ block: 'center' })"); pg.wait_for_timeout(400)
        pg.screenshot(path=f"{DOSSIER}/{nom}-minimaliste-{vw}.png")
        # 5. de retour au Haut de gamme : la Version anglaise reste retirée, la Rédaction est cochée
        pg.click('#cfgGammes [data-g="haut"]'); pg.wait_for_timeout(500)
        comprise(pg, "anglais", False, vw, "retour au Haut de gamme"); comprise(pg, "redaction", True, vw, "retour au Haut de gamme")
        ok(P(t_haut) in txt(pg, "#cfgMini"), f"{vw} px : retour au Haut de gamme : {txt(pg, '#cfgMini')}")
        # 6. autre page, puis retour arrière : idem
        pg.goto(BASE + "faq/"); pg.wait_for_timeout(500); pg.go_back(); pg.wait_for_timeout(1100)
        comprise(pg, "anglais", False, vw, "retour arrière")
        # 7. mise en ligne, domaine, coordonnées, envoi intercepté
        suivant(pg); pg.fill("#cfgDomIn", f"amperetest{vw}"); pg.wait_for_timeout(1200); suivant(pg)
        n0 = len(captures); coords(pg, "Ampère Test", f"ampere{vw}@exemple.ca"); suivant(pg); pg.wait_for_timeout(1200)
        d = captures[-1] if len(captures) == n0 + 1 else {"projet": {}}
        pj = d["projet"]
        ok(pj.get("gamme") == "haut" and pj.get("inclus_retires") == ["anglais"] and pj.get("avancee") == "modele3d" and not {"anglais", "redaction", "modele3d"} & set(pj.get("options") or [])
           and pj.get("totaux", {}).get("avant_taxes") == t_haut,
           f"{vw} px : envoi : {json.dumps({k: pj.get(k) for k in ('gamme', 'options', 'inclus_retires', 'avancee', 'totaux')})}")
        ok("Voir ma soumission et payer le dépôt" in txt(pg, "#cfgDone"), f"{vw} px : pas d'écran de soumission : {txt(pg, '#cfgDone')[:200]}")
        ok(not pg.evaluate("document.documentElement.scrollWidth > innerWidth + 1"), f"{vw} px : débordement horizontal")
        print(f"--- {nom} ({vw}px) : Haut de gamme, Version anglaise décochée ({P(t_haut)} inchangé), gardée au rechargement, au changement de gamme ({P(t_mini)} en Minimaliste) et au retour arrière ; envoyée comme retirée")
        pg.close()

# ---------------------------------------------------------------- cohérence d'une commande (cellulaire, 1 envoi : 8e charge)
# Boutique de dropshipping : la Boutique est verrouillée (« Nécessaire : … », pas décochable) et la seule mise en ligne offerte est la
# boutique. Boutique locale : Boutique décochée → note propre au modèle (catalogue vitrine), mise en ligne légale, la boutique n'est
# plus offerte ; recochée → boutique. Déneigement : Paiements seule décochée → légale. Captures d'écran à 390 px (étape 2).
def coherence(b):
    nom = "coherence"
    def ok(cond, msg):
        if not cond: echecs.append("cohérence : " + msg)
    txt = lambda pg, sel: pg.locator(sel).inner_text().replace("\u00a0", " ").replace("\u202f", " ") if pg.locator(sel).count() else ""
    presse = lambda pg, sel: pg.get_attribute(sel, "aria-pressed")
    mels = lambda pg: [x.get_attribute("data-m") for x in pg.locator("#cfgMel [data-m]").all()]
    melOn = lambda pg: pg.locator('#cfgMel [data-m][aria-pressed="true"]').get_attribute("data-m") if pg.locator('#cfgMel [data-m][aria-pressed="true"]').count() else None
    T = {t["id"]: t for t in CAT["templates"]}
    pg = b.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    pg.on("pageerror", lambda e: errs.append(f"{nom}: {e}"))
    pg.on("console", lambda m: m.type == "error" and "net::ERR_FAILED" not in m.text and "404 (Not Found)" not in m.text and errs.append(f"{nom} console: {m.text[:200]}"))
    pg.route("**/*", routeur)
    pg.goto(SOUMISSION); pg.evaluate("localStorage.clear(); sessionStorage.clear()")
    # 1. boutique de dropshipping : Boutique verrouillée avec sa raison, jamais décochée ; total du modèle complet
    pg.goto(SOUMISSION + "?modele=boutique-dropshipping"); pg.wait_for_timeout(900)
    r = pg.locator('#cfgOpts [data-o="boutique"]')
    ok(presse(pg, '#cfgOpts [data-o="boutique"]') == "true" and r.get_attribute("aria-disabled") == "true" and "lock" in r.get_attribute("class")
       and f"Nécessaire : {T['boutique-dropshipping']['requises']['boutique']}" in pg.locator('#cfgOpts [data-o="boutique"] .op').text_content().replace("\u00a0", " "),
       f"Boutique pas verrouillée avec sa raison : {r.get_attribute('class')} · {pg.locator('#cfgOpts [data-o=boutique] .op').text_content()}")
    r.scroll_into_view_if_needed(); r.click(force=True); pg.wait_for_timeout(300)
    total, _ = totaux_site("essentiel", ["boutique"], "boutique")
    ok(presse(pg, '#cfgOpts [data-o="boutique"]') == "true" and f"{total} $" in txt(pg, "#cfgMini"), f"Boutique décochée ou total faux ({total} $) : {txt(pg, '#cfgMini')}")
    pg.evaluate("document.querySelector('#cfgOpts .og-rec').scrollIntoView({ block: 'center' })"); pg.wait_for_timeout(400)
    pg.screenshot(path=f"{DOSSIER}/{nom}-dropshipping-390.png")
    suivant(pg)
    ok(mels(pg) == ["boutique"] and melOn(pg) == "boutique" and "Nécessaire pour vendre en ligne" in txt(pg, "#cfgMelReco"), f"mise en ligne du dropshipping : {mels(pg)} · {melOn(pg)} · {txt(pg, '#cfgMelReco')[:120]}")
    pg.screenshot(path=f"{DOSSIER}/{nom}-mel-boutique-390.png")
    pg.fill("#cfgDomIn", "ondetest"); pg.wait_for_timeout(1200); suivant(pg)
    n0 = len(captures); coords(pg, "Onde Test", "onde@exemple.ca"); suivant(pg); pg.wait_for_timeout(1200)
    d = captures[-1] if len(captures) == n0 + 1 else {"projet": {}}
    ok(d["projet"].get("options") == ["boutique"] and d["projet"].get("mise_en_ligne") == "boutique" and d["projet"].get("totaux", {}).get("avant_taxes") == total,
       f"envoi du dropshipping : {json.dumps(d.get('projet', {}))[:300]}")
    # 2. boutique locale : Boutique décochée → note « catalogue vitrine », mise en ligne légale (la boutique n'est plus offerte)
    pg.goto(SOUMISSION + "?modele=boutique-locale"); pg.wait_for_timeout(900)
    r = pg.locator('#cfgOpts [data-o="boutique"]')
    ok(r.get_attribute("aria-disabled") is None and "mod" in r.get_attribute("class"), "boutique locale : Boutique pas décochable")
    r.click(); pg.wait_for_timeout(500)
    note = txt(pg, '#cfgOpts [data-o="boutique"] .o-sans')
    ok(presse(pg, '#cfgOpts [data-o="boutique"]') == "false" and note == T["boutique-locale"]["sans_option"]["boutique"], f"boutique locale : note « sans » : {note}")
    pg.evaluate("document.querySelector('#cfgOpts .og-rec').scrollIntoView({ block: 'center' })"); pg.wait_for_timeout(400)
    pg.screenshot(path=f"{DOSSIER}/{nom}-boutique-locale-decochee-390.png")
    suivant(pg)
    ok("boutique" not in mels(pg) and melOn(pg) == "legale" and "vient avec l'option" in txt(pg, "#cfgMelReco"), f"boutique locale sans Boutique : {mels(pg)} · {melOn(pg)}")
    pg.click("#cfgPrev"); pg.wait_for_timeout(300); pg.click('#cfgOpts [data-o="boutique"]'); pg.wait_for_timeout(300); suivant(pg)
    ok(mels(pg) == ["boutique"] and melOn(pg) == "boutique", f"Boutique recochée : {mels(pg)} · {melOn(pg)}")
    # 3. déneigement : Paiements seule décochée → légale ; recochée → boutique
    pg.goto(SOUMISSION + "?modele=deneigement-saison"); pg.wait_for_timeout(900)
    pg.click('#cfgOpts [data-o="paiements"]'); pg.wait_for_timeout(300); suivant(pg)
    ok(melOn(pg) == "legale" and set(mels(pg)) == {"express", "legale"}, f"déneigement sans Paiements : {mels(pg)} · {melOn(pg)}")
    debord = pg.evaluate("document.documentElement.scrollWidth > innerWidth + 1"); ok(not debord, "débordement horizontal")
    print(f"--- {nom} (390px) : Boutique requise du dropshipping ({total} $ avec la mise en ligne boutique), boutique locale sans Boutique → légale, Paiements décochée → légale")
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
    pg.locator("#configurateur").scroll_into_view_if_needed(); n0 = len(captures); site(pg); pg.wait_for_timeout(1200)
    d = captures.pop() if len(captures) == n0 + 1 else {"projet": {}}
    ok(d["projet"].get("parrain") == "ABCDEFGH", f"code de recommandation absent de la demande : {json.dumps(d.get('projet', {}))[:200]}")
    pg.goto(SOUMISSION + "?ref=0O1I"); pg.evaluate("sessionStorage.clear()"); pg.goto(SOUMISSION + "?ref=<script>"); pg.wait_for_timeout(500)
    ok(pg.evaluate("sessionStorage.getItem('lms-parrain')") is None, "code de recommandation invalide gardé")
    pg.close()
    print(f"--- {nom} : {len(nl_captures)} inscriptions (pied, guide, page ; 1280 et 390 px), case jamais cochée d'avance, rien sans la case, refus du serveur affiché, pages légales sans formulaire, code de recommandation joint à la demande")

with sync_playwright() as p:
    b = p.chromium.launch()
    parcours(b, "site-bureau", 1280, "soumission/", site, "Voir ma soumission et payer le dépôt")
    parcours(b, "kit-bureau", 1280, "marque/", kit, "Payer et télécharger ma trousse")
    parcours(b, "site-cell", 390, "soumission/", site, "Voir ma soumission et payer le dépôt")
    parcours(b, "kit-cell", 390, "marque/", kit, "Payer et télécharger ma trousse")
    trousse(b)
    contrat(b)
    parcours(b, "existant-cell", 390, "forfaits/", existant, "Voir ma soumission et payer")
    liens(b)
    apercu(b)
    options_modele(b)
    coherence(b)
    inclus_gamme(b)
    infolettre(b)
    if os.environ.get("E2E_FIABILITE", "1") != "0": fiabilite(b)
    b.close()
    if os.environ.get("E2E_DEFILEMENT", "1") != "0": e2e_defilement.verifier(p, errs, echecs)
    if os.environ.get("E2E_A11Y", "1") != "0": a11y.verifier(p, errs, echecs, base=BASE)
for i, d in enumerate(captures): json.dump(d, open(f"{DOSSIER}/charge-{i}.json", "w"), ensure_ascii=False)
print("charges capturées :", len(captures), "| erreurs :", errs[:5], "| échecs :", echecs)
sys.exit(1 if errs or echecs or len(captures) != 10 else 0)
