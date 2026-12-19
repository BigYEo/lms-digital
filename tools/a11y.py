#!/usr/bin/env python3
"""Accessibilité de lmsdigital.ca et des pages servies par le Worker : audit automatique maison (WCAG 2.1 AA, et 2.5.8 de WCAG 2.2).

Bonne pratique, pas une attestation de conformité : une machine ne voit pas tout (sens des textes alt, ordre logique, lecteurs d'écran).
Aucune dépendance hors Playwright (pas d'axe-core) : les règles sont dans tools/a11y_audit.js, exécuté dans Chromium.

Pages : toutes celles de sitemap.xml, les liens d'aperçu (/sites/ et /boutique/ avec ?nom=&modele=), et les pages du Worker
rendues par ses propres fonctions (soumission /s/<jeton> à chaque état : à accepter, erreurs d'adresse, taxes changées,
Trousse, acceptée, payée, expirée ; questionnaire de démarrage ; page d'accès aux comptes ; Trousse de marque /kit/exemple ;
page des liens de partage /v). Pages des clients de nos clients, par le vrai Worker servi en local (tools/a11y_worker.mjs :
SQLite, données fictives ; pages « v:<nom> ») : prise de rendez-vous, espace client, panier des boutiques (boutique.js sur une
page d'exemple, Shadow DOM), désabonnement, demandes de modifications, /admin, page de suivi d'une marque (propositions avec
« J'approuve » et « Mes corrections », confirmation, erreur, série reçue, hors forfait, approuvée, finale, site avec marque).
Chaque page à 1280 px et à 390 px (cellulaire tactile), puis à 320 px (redimensionnement).

Règles (critère WCAG entre parenthèses) :
  lang (3.1.1), titre de la page (2.4.2), zoom permis (1.4.4), images avec alt (1.1.1), champs avec étiquette (1.3.1, 4.1.2),
  but des champs personnels, autocomplete (1.3.5), boutons et liens avec un nom (4.1.2, 2.4.4), nom qui contient le texte
  visible (2.5.3), un seul h1 et aucun niveau de titre sauté (1.3.1, 2.4.6), listes bien formées (1.3.1), références ARIA et
  identifiants (4.1.2), champ invalide lié à son message (3.3.1) et message annoncé (4.1.3), rôles interactifs au clavier et
  tabindex positif (2.1.1, 2.4.3), rien de focalisable caché aux lecteurs d'écran (4.1.2), contraste du texte 4,5:1 et 3:1 pour
  le gros texte (1.4.3 ; couleurs calculées, fond réel sous le texte, dégradés couleur par couleur, texte sur image : pire cas,
  averti seulement), limites des champs et contour de focus à 3:1 (1.4.11), focus visible (2.4.7) et non caché par l'en-tête ou
  la barre du bas (2.4.11, WCAG 2.2, averti), cibles de 24 px ou assez espacées (2.5.8, WCAG 2.2), aucun défilement horizontal à
  320 px (1.4.10), mouvement réduit respecté (prefers-reduced-motion : aucune animation qui bouge ni boucle infinie ; 2.3.3, 2.2.2),
  espacement du texte agrandi sans texte coupé (1.4.12, averti), cliquable à la souris mais pas au clavier (2.1.1, averti).
Parcours au clavier : assistant (/soumission/) à 1280 et 390 px, au clavier seulement (Tab, Maj+Tab, Espace, Entrée) : métier,
réponse modifiée, questions suivantes (focus sur chaque nouveau titre), offre changée, option cochée puis décochée, forfait annuel,
erreurs des coordonnées (annoncées, liées au champ, focus sur le premier champ en erreur), aucun piège (le focus sort de
l'assistant et atteint le pied de page) ; questionnaire de démarrage
et soumission : parcours complet au Tab, aucun piège, aucun élément focalisable jamais atteint (2.1.1). Worker vivant : chaque
formulaire envoyé au clavier seulement, réponse annoncée, erreur liée au champ et focalisée, panier (dialogue modal : focus
dedans, Tab qui boucle, Échap, focus rendu), marque (« J'approuve la proposition 2 », confirmation, puis « Mes corrections » :
proposition aux flèches, liste, case, envoi annoncé) ; --pages v:clavier pour ces parcours seuls.

Utilisation : python3 -m http.server 8765 (à la racine), puis python3 tools/a11y.py [--pages soumission/,guides/] [--rapide]
  Autre port, autre dossier : E2E_PORT=8794 E2E_DIR=/tmp/e2e-a11y python3 tools/a11y.py
  Aussi lancé par tools/e2e_site.py (E2E_A11Y=0 pour sauter).
  Sites des clients (lms-sites) : python3 tools/a11y.py --dossier <lms-sites>/sites/<id> (sert le dossier lui-même).
Rapport : E2E_DIR/a11y.json et a11y.md. Code de sortie 1 s'il reste une erreur (les avertissements « ! » ne bloquent pas).
"""
import argparse, functools, http.server, json, os, pathlib, re, socket, subprocess, sys, threading, time
from urllib.parse import urlencode, urlsplit, urljoin
from playwright.sync_api import sync_playwright

RACINE = pathlib.Path(__file__).resolve().parent.parent
AUDIT = (pathlib.Path(__file__).resolve().parent / "a11y_audit.js").read_text(encoding="utf-8")
PORT = os.environ.get("E2E_PORT", "8765")
DOSSIER = os.environ.get("E2E_DIR", "/tmp/e2e")
JETON = "a1" * 20
APERCUS = ["sites/?" + urlencode({"nom": "Rénovations L'Écuyer", "modele": "finition-vente", "ville": "Aylmer"}),
           "boutique/?" + urlencode({"nom": "Poterie Test", "modele": "boutique-locale", "ville": "Chelsea"})]
ECRANS = {"bureau": dict(viewport={"width": 1280, "height": 900}),
          "cell": dict(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2)}

# ------------------------------------------------------------------ pages du Worker, rendues par ses propres fonctions (aucun réseau)
WORKER_NODE = r"""const R = process.env.LMS_RACINE, { readFileSync } = await import("node:fs");
const SO = await import(R + "/worker/src/soumission.js"), T = await import(R + "/worker/src/typo.js"), DP = await import(R + "/worker/src/depart.js");
const AC = await import(R + "/worker/src/acces.js"), PT = await import(R + "/worker/src/partage.js");
const { assembler } = await import(R + "/worker/assembler.mjs");
const W = (await import("data:text/javascript;base64," + Buffer.from(assembler()).toString("base64"))).default;
const CAT = JSON.parse(readFileSync(R + "/data/catalogue.json", "utf8")), t = new Date().toISOString(), fin = new Date(Date.now() + 30 * 864e5).toISOString();
const J = process.env.JETON;
const site = { id: "LMS-261217-A11Y", recu: t, entreprise: "Déneigement Exemple", nom: "Camille Exemple", contact: "camille@exemple.ca", region: "QC", ajustements: [],
  donnees: { depart: "deneigement-saison", metier: "Déneigement", grille: 3, gamme: "minimaliste", options: ["page"], mise_en_ligne: "boutique", forfaits_mensuels: ["annuel", "seo"], domaine: "deneigementexemple.ca" } };
const adr = { ...site, donnees: { ...site.donnees, adresse_affaires: { rue: "12, rue Exemple", ville: "Gatineau", code_postal: "J8Y 1A1" } } };
const kit = { id: "LMS-261217-A11K", recu: t, entreprise: "Entreprise Exemple", nom: "Camille Exemple", contact: "camille@exemple.ca", region: "QC", ajustements: [],
  donnees: { depart: "marque", marque: { forfait: "kit", design: { nom: "Exemple Design", slogan: "", perso: "frais", sym: "mono", ico: "maison", pal: 1, ac: "", lay: "h" } } } };
const s0 = { jeton: J, cree: t, expire: fin, statut: "envoyee", accepte_le: null }, sa = { ...s0, statut: "acceptee", accepte_le: t };
const env = { env: { STRIPE_KEY: "sk_test_x" } }, dep = "https://api.lmsdigital.ca/s/" + J + "/depart";
const acc = { besoins: ["google", "meta"], ligne: { google: "attente", meta: "envoye" }, reglages: { google: "acces@exemple.ca", meta: "1234567890123456", source: {}, invalide: {} }, forfaits: ["Réseaux sociaux"] };
const l = PT.ptLien(CAT, new URLSearchParams("nom=%C3%89b%C3%A9nisterie+Exemple&modele=charpente-portfolio&ville=Gatineau"));
const P = {
  "soumission-site": SO.pageSoumission(CAT, site, s0, env),
  "soumission-erreurs": SO.pageSoumission(CAT, site, s0, { ...env, erreur: "Vérifiez votre adresse de facturation.", saisie: { rue: "", ville: "Gatineau", code_postal: "X1" }, erreurs: { rue: "Entrez le numéro et la rue.", code_postal: "À vérifier (ex. : J8Y 1B5)." } }),
  "soumission-taxes": SO.pageSoumission(CAT, { ...adr, region: "ON" }, s0, { ...env, changement: { de: "QC", avant: SO.chiffrer(CAT, site) }, coche: true }),
  "soumission-kit": SO.pageSoumission(CAT, kit, s0, env),
  "soumission-acceptee": SO.pageSoumission(CAT, adr, sa, env),
  "soumission-payee": SO.pageSoumission(CAT, adr, sa, { ...env, paye: true, depart: dep }),
  "soumission-expiree": SO.pageSoumission(CAT, site, { ...s0, expire: new Date(Date.now() - 864e5).toISOString() }, env),
  "soumission-message": SO.pageMessage("Lien expiré", "Ce lien n'est plus valide. Demandez-en un nouveau."),
  "questionnaire": DP.pageDepart(CAT, adr, J, null, [], acc),
  "questionnaire-express": DP.pageDepart(CAT, { ...adr, donnees: { ...adr.donnees, depart: "resto-reservation", metier: "Restaurant", options: ["rdv"], mise_en_ligne: "express", forfaits_mensuels: ["hebergement"] } }, J, null, []),
  // boutique (produits) avec rendez-vous : section « Vente en ligne » (livraison ou cueillette, stock, échanges) et adresse postale exigée, proposée d'avance
  "questionnaire-boutique": DP.pageDepart(CAT, { ...adr, donnees: { ...adr.donnees, depart: "boutique-locale", metier: "Commerce local", gamme: "minimaliste", options: ["boutique", "rdv"], mise_en_ligne: "boutique", forfaits_mensuels: ["hebergement"] } }, J, null, []),
  "acces": AC.accPage(CAT, adr, J, acc, false),
  "partage": PT.ptPage(l, PT.ptApercu(CAT, l), true),
};
for (const k of Object.keys(P)) P[k] = { corps: T.typoHtml(P[k]), entetes: { "content-type": "text/html; charset=utf-8" } };
const r = await W.fetch(new Request("https://api.lmsdigital.ca/kit/exemple"), {}, { waitUntil() {}, passThroughOnException() {} });
P["trousse"] = { corps: await r.text(), entetes: Object.fromEntries(r.headers) };
process.stdout.write(JSON.stringify(P));"""


def pages_worker():
    sortie = subprocess.run(["node", "--input-type=module", "-e", WORKER_NODE], env={**os.environ, "LMS_RACINE": str(RACINE), "JETON": JETON},
                            capture_output=True, text=True, check=True).stdout
    return json.loads(sortie)


# ------------------------------------------------------------------ Worker vivant (tools/a11y_worker.mjs) : pages des clients de nos clients
# Prise de rendez-vous, espace client, panier des boutiques (sur une page d'exemple d'un site client), désabonnement, demandes de
# modifications, /admin : le vrai Worker sur une base SQLite avec des données fictives ; formulaires envoyés pour vrai, au clavier.
API = "https://api.lmsdigital.ca"
VIVANT_CHEMINS = ("/a11y-v/", "/r/", "/p/", "/m/", "/s/", "/desabonnement", "/infolettre", "/preferences", "/boutique.js", "/boutique/", "/admin")
HOTE_BOUTIQUE = "https://poterieexemple.ca/"
# élément qui a vraiment le focus, même dans un Shadow DOM (tiroir du panier)
ACTIF = "(() => { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; return a; })()"


class Vivant:
    def __init__(self):
        self.proc = subprocess.Popen(["node", "--no-warnings", str(RACINE / "tools/a11y_worker.mjs")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        ligne = self.proc.stdout.readline()
        if not ligne: raise RuntimeError("tools/a11y_worker.mjs n'a pas démarré")
        j = json.loads(ligne)
        self.base, self.pages, self.parcours = f"http://127.0.0.1:{j['port']}", j["pages"], j["parcours"]

    def url(self, spec): return spec["url"] if spec.get("hote") else API + spec["url"]

    def fermer(self):
        try: self.proc.stdin.close(); self.proc.wait(timeout=10)
        except Exception: self.proc.kill()


def pages_site(racine):
    sm = (racine / "sitemap.xml").read_text(encoding="utf-8") if (racine / "sitemap.xml").is_file() else ""
    locs = re.findall(r"<loc>([^<]+)</loc>", sm)
    rel = [re.sub(r"^https?://[^/]+/(?:[a-z0-9-]+/)?" if racine != RACINE and "apercu.lmsdigital.ca" in l else r"^https?://[^/]+/", "", l) for l in locs]
    if not rel: rel = sorted({str(p.relative_to(racine).parent).replace(".", "") + "/" if p.name == "index.html" else str(p.relative_to(racine)) for p in racine.rglob("*.html") if p.name != "404.html"})
    return [r.lstrip("/") if r not in ("/", "./") else "" for r in rel]


# ------------------------------------------------------------------ serveur local (pour --dossier, ou si E2E_PORT ne répond pas)
class Serveur:
    def __init__(self, dossier):
        s = socket.socket(); s.bind(("127.0.0.1", 0)); self.port = s.getsockname()[1]; s.close()
        h = functools.partial(Silencieux, directory=str(dossier))
        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", self.port), h)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
    def fermer(self): self.httpd.shutdown(); self.httpd.server_close()
class Silencieux(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


def repond(port):
    try:
        with socket.create_connection(("127.0.0.1", int(port)), timeout=0.5): return True
    except OSError: return False


# ------------------------------------------------------------------ audit
class Audit:
    def __init__(self, base, worker=None, rapide=False, vivant=None):
        self.base, self.worker, self.rapide, self.vivant = base, worker or {}, rapide, vivant
        self.constats = []          # { page, ecran, r, c, s, d, g }
        self.verifs = 0             # vérifications des parcours au clavier du Worker vivant
        self.erreurs_js = []
        self.vus = set()

    def note(self, page, ecran, L):
        for x in L:
            k = (page, x["r"], x["s"], x["d"][:60])
            if k in self.vus: continue          # même constat à 1280 et 390 px : une fois (l'écran du premier est gardé)
            self.vus.add(k); self.constats.append({"page": page, "ecran": ecran, **x})

    def route(self, pg):
        def r(route):
            u = route.request.url
            for nom, p in self.worker.items():
                if u.split("#")[0] == f"https://api.lmsdigital.ca/a11y/{nom}":
                    return route.fulfill(status=200, headers=p["entetes"], body=p["corps"])
            if u.startswith("https://api.lmsdigital.ca/kit/exemple"): return route.fulfill(status=200, headers=self.worker["trousse"]["entetes"], body=self.worker["trousse"]["corps"])
            if self.vivant:
                x = urlsplit(u)
                # Worker vivant : même méthode, mêmes en-têtes (Origin, témoins) ; les redirections reviennent au navigateur
                if u.startswith(API + "/") and x.path.startswith(VIVANT_CHEMINS):
                    rep = route.fetch(url=self.vivant.base + u[len(API):].split("#")[0], headers=route.request.all_headers(), max_redirects=0)
                    loc = rep.headers.get("location")
                    if 300 <= rep.status < 400 and loc:
                        # le navigateur ne repasse pas par page.route après une redirection : page relais qui pose les témoins et va à l'adresse
                        loc = urljoin(u, loc)
                        h = {"Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store"}
                        temoins = [v for k, v in ((y["name"], y["value"]) for y in rep.headers_array) if k.lower() == "set-cookie"]
                        if temoins: h["Set-Cookie"] = "\n".join(temoins)
                        return route.fulfill(status=200, headers=h, body=f'<!doctype html><meta http-equiv="refresh" content="0;url={loc.replace(chr(34), "%22")}"><title>Redirection</title>')
                    return route.fulfill(response=rep)
                if u.startswith(HOTE_BOUTIQUE):
                    if x.path == "/": return route.fulfill(response=route.fetch(url=self.vivant.base + "/a11y-hote/boutique", method="GET"))
                    return route.fulfill(status=200, headers={"Content-Type": "text/html; charset=utf-8"}, body='<!doctype html><html lang="fr-CA"><title>Page</title><h1>Page</h1></html>')
            if u.startswith("https://lmsdigital.ca/") and self.base:
                rep = route.fetch(url=self.base + u.split("https://lmsdigital.ca/", 1)[1])
                h = {k: v for k, v in rep.headers.items() if k.lower() != "content-length"}
                return route.fulfill(status=rep.status, headers={**h, "access-control-allow-origin": "*"}, body=rep.body())
            if u.startswith("https://api.lmsdigital.ca/"):        # enregistrements du questionnaire, accès : réponse simulée
                return route.fulfill(status=200, headers={"Content-Type": "application/json", "Access-Control-Allow-Origin": "*"}, body='{"ok":true,"texte":"Enregistré."}')
            if u.startswith("http://127.0.0.1"): return route.continue_()
            return route.abort()
        pg.route("**/*", r)

    def ouvrir(self, b, url, ecran, mouvement="reduce", spec=None, **extra):
        # bypass_csp : le script d'audit est ajouté à la page (la CSP des pages n'autorise que leurs propres scripts)
        ctx = b.new_context(**(ECRANS[ecran] if ecran in ECRANS else {"viewport": {"width": ecran, "height": 700}}), reduced_motion=mouvement, bypass_csp=True, **extra)
        spec = spec or {}
        # pages du Worker vivant : session de l'espace client (témoin), panier gardé ou clé de /admin dans l'onglet
        if spec.get("temoins"): ctx.add_cookies([{**t, "domain": "api.lmsdigital.ca", "secure": True, "httpOnly": True, "sameSite": "Lax"} for t in spec["temoins"]])
        if spec.get("init"): ctx.add_init_script(spec["init"])
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: self.erreurs_js.append(f"{url} : {e}"))
        self.route(pg)
        pg.goto(url, wait_until="load")
        if spec.get("attendre"): pg.wait_for_selector(spec["attendre"], timeout=8000)
        pg.wait_for_timeout(400)
        pg.add_script_tag(content=AUDIT)
        return ctx, pg

    def spec(self, page):
        return self.vivant.pages[page[2:]] if page.startswith("v:") and self.vivant else {}

    def url(self, page):
        if page.startswith("v:"): return self.vivant.url(self.spec(page))
        return f"https://api.lmsdigital.ca/a11y/{page[2:]}" if page.startswith("w:") else self.base + page

    def page(self, b, page):
        url, spec = self.url(page), self.spec(page)
        for ecran in ("bureau", "cell"):
            ctx, pg = self.ouvrir(b, url, ecran, spec=spec)
            self.note(page, ecran, pg.evaluate("__a11y.structure()"))
            self.note(page, ecran, pg.evaluate("__a11y.contrastes(40)"))
            self.note(page, ecran, pg.evaluate("__a11y.cibles()"))
            self.note(page, ecran, pg.evaluate("__a11y.mouvement()"))
            if ecran == "bureau" or not self.rapide:
                pg.keyboard.press("Tab")                 # modalité clavier : :focus-visible comme au vrai clavier
                f = pg.evaluate("__a11y.focus()"); self.note(page, ecran, f["constats"])
                self.note(page, ecran, pg.evaluate("__a11y.souris()"))
                self.note(page, ecran, pg.evaluate("__a11y.espacement()"))
            if ecran == "cell" and pg.locator(".pg-dock button[popovertarget], [popovertarget]").count():
                # menu cellulaire ouvert : mêmes règles sur son contenu
                try:
                    pg.evaluate("document.querySelector('[popovertarget]').click()"); pg.wait_for_timeout(300)
                    self.note(page + " (menu)", ecran, [x for x in pg.evaluate("__a11y.structure()") if x["r"] not in ("h1", "titres-ordre")])
                    self.note(page + " (menu)", ecran, pg.evaluate("__a11y.cibles()"))
                    pg.keyboard.press("Tab"); self.note(page + " (menu)", ecran, pg.evaluate("__a11y.focus('[popover]:popover-open')")["constats"])
                except Exception as e: self.constats.append({"page": page, "ecran": ecran, "r": "menu", "c": "-", "s": "", "d": f"menu non testé : {e}"[:200], "g": "a"})
            ctx.close()
        ctx, pg = self.ouvrir(b, url, 320, spec=spec)
        self.note(page, "320", pg.evaluate("__a11y.reflow()"))
        ctx.close()

    # Parcours au Tab : le focus avance, ne reste pas coincé, finit par sortir de la page (corps du document), et passe par chaque
    # élément focalisable visible (2.1.1 : un groupe de boutons radio compte pour un arrêt ; Shadow DOM compris).
    def tab_complet(self, b, page, ecran="bureau", max_pas=400):
        ctx, pg = self.ouvrir(b, self.url(page), ecran, spec=self.spec(page))
        vus, pas, coince, sorti = [], 0, 0, False
        while pas < max_pas:
            pg.keyboard.press("Tab"); pas += 1
            k = pg.evaluate("(() => { const a = " + ACTIF + "; if (!a || a === document.body) return ''; a.setAttribute('data-a11y-tab', ''); "
                            "return a.outerHTML.replace(' data-a11y-tab=\"\"', '').slice(0, 80) + '|' + Math.round(a.getBoundingClientRect().top + scrollY); })()")
            if not k:
                if pas > 1: sorti = True; break
                continue
            if vus and vus[-1] == k: coince += 1
            else: coince = 0
            # date et heure : le Tab passe d'abord par leurs parties (jour, mois, année) sans changer d'élément
            if coince >= (6 if re.search(r'type="(date|time|datetime-local|month|week)"', k) else 3): self.note(page, ecran, [{"r": "piege-clavier", "c": "2.1.2", "s": k[:80], "d": "le focus ne bouge plus au Tab", "g": "e"}]); break
            vus.append(k)
        else:
            self.note(page, ecran, [{"r": "piege-clavier", "c": "2.1.2", "s": vus[-1][:80] if vus else "", "d": f"le focus ne sort pas de la page après {max_pas} Tab", "g": "e"}])
        if sorti: self.note(page, ecran, pg.evaluate("__a11y.jamaisAtteints()"))
        ctx.close()
        return len(vus)

    # Assistant au clavier seulement (19 déc. 2026 : réécrit pour l'assistant guidé qui remplace le configurateur à étapes ; mêmes
    # exigences : tout se fait au Tab, à Espace et à Entrée, le focus suit chaque nouvelle question, les erreurs sont annoncées et liées,
    # aucun piège). Lancé avec toutes les pages, ou --pages soumission/.
    def configurateur(self, b, ecran):
        page, c = "soumission/ (clavier)", []
        ok = lambda cond, d, s="", r="clavier", crit="2.1.1": c.append({"r": r, "c": crit, "s": s, "d": d, "g": "e"}) if not cond else None
        ctx, pg = self.ouvrir(b, self.base + "soumission/", ecran)
        pg.evaluate("localStorage.clear(); sessionStorage.clear()"); pg.reload(); pg.wait_for_timeout(600); pg.add_script_tag(content=AUDIT)
        def tab_jusqua(selecteur, max_pas=120, arriere=False):
            for _ in range(max_pas):
                pg.keyboard.press("Shift+Tab" if arriere else "Tab")
                if pg.evaluate(f"!!document.activeElement && document.activeElement.matches({json.dumps(selecteur)})"): return True
            return False
        Q = lambda i, v: f'#asQ [data-q="{i}"][data-v="{v}"]'
        titre = lambda: pg.inner_text("#asQ h2")
        sur_titre = lambda: pg.evaluate("!!document.activeElement && document.activeElement.matches('#asQ h2')")
        def repondre(i, v, touche, attendu):
            ok(tab_jusqua(Q(i, v)), f"réponse « {v} » jamais atteinte au Tab", Q(i, v))
            pg.keyboard.press(touche); pg.wait_for_timeout(400)
            ok(attendu in titre(), f"{'Entrée' if touche == 'Enter' else 'Espace'} sur « {v} » ne mène pas à « {attendu} » : {titre()}", Q(i, v))
            ok(sur_titre(), f"à la question « {attendu} », le focus n'est pas mis sur son titre (perdu pour le lecteur d'écran)", "#asQ h2", "focus", "2.4.3")
        # 1. première question : un métier, au Tab, puis Entrée ; la réponse se modifie au clavier (bouton « Modifier » du fil), Espace choisit
        repondre("metier", "deneigement-saison", "Enter", "Que doit faire votre site")
        ok(tab_jusqua('#asFil [data-mod="metier"]', 40, arriere=True), "bouton « Modifier » de la réponse jamais atteint au Tab", "#asFil")
        pg.keyboard.press(" "); pg.wait_for_timeout(400)
        ok("métier" in titre() and pg.locator(Q("metier", "deneigement-saison") + '[aria-pressed="true"]').count() == 1, "« Modifier » ne ramène pas à la question, réponse marquée (aria-pressed) : " + titre(), "#asFil [data-mod]")
        repondre("metier", "toiture-soumission", " ", "Que doit faire votre site")
        # 2. les questions suivantes, jusqu'à l'offre
        repondre("besoin", "soumissions", "Enter", "logo"); repondre("logo", "oui", " ", "nom de domaine")
        repondre("domaine", "non", "Enter", "budget"); repondre("budget", "conseil", "Enter", "Votre offre")
        # chaque écran de l'assistant est audité comme une page (structure, contrastes, cibles) : la page de départ n'en montre que le premier
        def ecran_audit(nomE):
            for f in ("structure()", "contrastes(40)", "cibles()"): self.note(f"soumission/ ({nomE})", ecran, pg.evaluate("__a11y." + f))
            if pg.evaluate("document.documentElement.scrollWidth > innerWidth + 1"): ok(False, f"débordement horizontal à l'écran « {nomE} »", "#asQ", "reflow", "1.4.10")
        ecran_audit("offre")
        # 3. l'offre au clavier : offre plus complète (Espace), « Ajuster mon offre » (Entrée), option cochée puis décochée (Espace) sans perdre sa place
        ok(tab_jusqua('#asQ .as-alt [data-g="haut"]'), "offre plus complète jamais atteinte au Tab", "#asQ .as-alt")
        pg.keyboard.press(" "); pg.wait_for_timeout(400)
        ok("Haut de gamme" in pg.inner_text("#asOffre h3") and sur_titre(), "Espace ne change pas d'offre, ou le focus n'est pas remis sur le titre", "#asQ .as-alt", "focus", "2.4.3")
        ok(tab_jusqua('#asQ .as-alt [data-g="minimaliste"]'), "offre plus simple jamais atteinte au Tab", "#asQ .as-alt"); pg.keyboard.press("Enter"); pg.wait_for_timeout(400)
        ok("Minimaliste" in pg.inner_text("#asOffre h3"), "Entrée ne revient pas à l'offre plus simple", "#asQ .as-alt")
        ok(tab_jusqua("#asQ .as-plus summary"), "« Ajuster mon offre » jamais atteint au Tab", "#asQ .as-plus")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(300)
        ok(pg.evaluate("document.querySelector('#asQ .as-plus').open"), "Entrée n'ouvre pas « Ajuster mon offre »", "#asQ .as-plus summary")
        ok(tab_jusqua('#asQ [data-o="page"]'), "option « Page supplémentaire » jamais atteinte au Tab", "#asQ .as-plus")
        pg.keyboard.press(" "); pg.wait_for_timeout(400)
        coche = pg.is_checked('#asQ [data-o="page"]'); foc_opt = pg.evaluate("document.activeElement && document.activeElement.matches('#asQ [data-o=\"page\"]')")
        annonce = pg.evaluate("document.getElementById('asLive').textContent")
        pg.keyboard.press(" "); pg.wait_for_timeout(400)
        ok(coche and not pg.is_checked('#asQ [data-o="page"]'), "option au clavier : Espace ne coche pas puis ne décoche pas", "#asQ [data-o=page]")
        ok(foc_opt, "le focus quitte l'option cochée (re-rendu) : le clavier perd sa place", "#asQ [data-o=page]", "focus", "2.4.3")
        ok("Prix du site" in annonce, f"nouveau prix pas annoncé (aria-live) : « {annonce} »", "#asLive", "annonce", "4.1.3")
        # forfait annuel décoché puis recoché (Espace) : l'avertissement est annoncé, le focus reste sur la case
        ok(tab_jusqua("#asAnnuel", 60, arriere=True), "case du forfait annuel jamais atteinte au Tab", "#asAnnuel")
        pg.keyboard.press(" "); pg.wait_for_timeout(400)
        ok(pg.locator("#asQ .as-sans[role=status]").count() == 1 and pg.evaluate("document.activeElement && document.activeElement.id") == "asAnnuel", "sans forfait annuel : avertissement sans rôle, ou focus perdu", "#asAnnuel", "focus", "2.4.3 / 4.1.3")
        pg.keyboard.press(" "); pg.wait_for_timeout(400)
        # 4. bouton principal, puis les coordonnées
        ok(tab_jusqua("#asQ .as-suite button"), "bouton « Continuer avec cette offre » jamais atteint", "#asQ .as-suite"); pg.keyboard.press("Enter"); pg.wait_for_timeout(500)
        ok("coordonnées" in titre() and sur_titre(), "étape des coordonnées jamais atteinte au clavier, ou focus pas sur son titre : " + titre(), "#asQ", "focus", "2.4.3")
        ecran_audit("coordonnées")
        # 5. erreurs : envoi à vide → message annoncé (role=alert), champs invalides liés à leur message, focus sur le premier
        ok(tab_jusqua("#asEnvoyer"), "bouton d'envoi jamais atteint", "#asEnvoyer"); pg.keyboard.press("Enter"); pg.wait_for_timeout(400)
        e = pg.evaluate("""(() => { const err = document.getElementById('asErr'), a = document.activeElement;
          const inv = [...document.querySelectorAll('#asQ [aria-invalid="true"]')].map(f => ({ n: f.name, msg: (f.getAttribute('aria-describedby') || '').split(/\\s+/).map(i => (document.getElementById(i) || {}).textContent || '').join(' ').trim() }));
          return { texte: err.textContent.trim(), role: err.getAttribute('role') || err.closest('[aria-live]') && 'live', focus: a && a.name, inv }; })()""")
        ok(e["texte"] and e["role"], f"erreur à l'envoi non annoncée : « {e['texte']} » role={e['role']}", "#asErr", "erreur-annonce", "3.3.1 / 4.1.3")
        ok(len(e["inv"]) >= 3 and all(x["msg"] for x in e["inv"]), f"champs invalides sans message lié : {e['inv']}", "#asQ", "erreur-liee", "3.3.1")
        ok(e["focus"] == "nom", f"focus après l'erreur sur « {e['focus']} » (attendu : le premier champ en erreur, nom)", "#asQ", "focus", "3.3.1")
        ecran_audit("coordonnées en erreur")
        # 6. aucun piège : Tab sort de l'assistant jusqu'au pied de page ; Maj+Tab revient
        ok(tab_jusqua("footer a, .pg-pied a, .ft a", 200), "le focus ne sort pas de l'assistant (pied de page jamais atteint)", "#assistant", "piege-clavier", "2.1.2")
        ok(tab_jusqua("#asEnvoyer", 200, arriere=True), "Maj+Tab ne revient pas à l'assistant", "#assistant", "piege-clavier", "2.1.2")
        pg.screenshot(path=f"{DOSSIER}/a11y-clavier-{ecran}.png")
        ctx.close()
        self.note(page, ecran, c)

    # Soumission : envoi sans case cochée ni adresse (validation du navigateur, message lié au champ) ; erreurs du serveur liées
    def soumission(self, b):
        c = []
        ok = lambda cond, d, s="", r="clavier", crit="2.1.1": c.append({"r": r, "c": crit, "s": s, "d": d, "g": "e"}) if not cond else None
        ctx, pg = self.ouvrir(b, self.url("w:soumission-erreurs"), "cell")
        e = pg.evaluate("""(() => ['adr-rue', 'adr-cp'].map(id => { const f = document.getElementById(id); const m = (f.getAttribute('aria-describedby') || '').split(/\\s+/).map(i => (document.getElementById(i) || {}).textContent || '').join(' ').trim(); return { id, inv: f.getAttribute('aria-invalid'), m }; }))()""")
        ok(all(x["inv"] == "true" and x["m"] for x in e), f"erreurs d'adresse du serveur non liées aux champs : {e}", "fieldset.adr", "erreur-liee", "3.3.1")
        ok(pg.locator('[role="alert"]').count() >= 1, "erreur du serveur non annoncée (role=alert)", "form", "erreur-annonce", "4.1.3")
        ctx.close()
        ctx, pg = self.ouvrir(b, self.url("w:soumission-site"), "bureau")
        # au clavier : adresse, case, bouton
        for _ in range(60):
            pg.keyboard.press("Tab")
            if pg.evaluate("document.activeElement && document.activeElement.id === 'adr-rue'"): break
        ok(pg.evaluate("document.activeElement && document.activeElement.id === 'adr-rue'"), "champ d'adresse jamais atteint au Tab", "#adr-rue")
        pg.keyboard.type("12, rue Exemple"); pg.keyboard.press("Tab"); pg.keyboard.type("Gatineau"); pg.keyboard.press("Tab"); pg.keyboard.type("J8Y 1A1")
        for _ in range(20):
            pg.keyboard.press("Tab")
            if pg.evaluate("document.activeElement && document.activeElement.name === 'accepte'"): break
        ok(pg.evaluate("document.activeElement && document.activeElement.name === 'accepte'"), "case « J'accepte » jamais atteinte au Tab", "input[name=accepte]")
        pg.keyboard.press(" ")
        ok(pg.evaluate("document.querySelector('input[name=accepte]').checked"), "Espace ne coche pas la case « J'accepte »", "input[name=accepte]")
        ctx.close()
        self.note("w:soumission (clavier)", "bureau", c)

    # Pages des clients de nos clients (Worker vivant) : chaque formulaire au clavier seulement, envoyé pour vrai, avec sa réponse
    def vivants(self, b):
        V = self.vivant.parcours
        for nom, f in (("rdv", self.clavier_rdv), ("portail", self.clavier_portail), ("desabo", self.clavier_desabo), ("modif", self.clavier_modif),
                       ("boutique", self.clavier_boutique), ("admin", self.clavier_admin), ("marque", self.clavier_marque)):
            k = Clavier(self, "v:" + nom + " (clavier)")
            try: f(b, V, k)
            except Exception as e: k.ok(False, f"parcours interrompu : {str(e)[:160]}")
            k.fin()

    def clavier_rdv(self, b, V, k):
        # réservation : heure (flèches dans le groupe), coordonnées, « Réserver » ; puis un téléphone refusé par le serveur
        for tel, attendu in (("819 555-0123", "ok"), ("123", "erreur")):
            ctx, pg = self.ouvrir(b, API + V["rdv"]["url"], "bureau")
            k.ok(k.tab(pg, "#rv-service"), "liste des services jamais atteinte au Tab", "#rv-service")
            k.ok(k.tab(pg, "#rv-choix button"), "« Voir les heures libres » jamais atteint au Tab", "#rv-choix button")
            k.ok(k.tab(pg, "#rv-heures input[type=radio]"), "heures libres jamais atteintes au Tab", "#rv-heures")
            pg.keyboard.press("ArrowRight")
            k.ok(pg.evaluate("(() => { const a = " + ACTIF + ", r = [...document.querySelectorAll('#rv-heures input')]; return r.indexOf(a) === 1 && a.checked; })()"),
                 "flèche droite : l'heure suivante n'est ni choisie ni focalisée", "#rv-heures")
            for sel, texte in (("#rv-nom", "Camille Exemple"), ("#rv-courriel", "camille.clavier@exemple.ca"), ("#rv-tel", tel), ("#rv-note", "Sonnez à la porte de côté.")):
                if k.ok(k.tab(pg, sel, 6), f"champ {sel} jamais atteint au Tab (ordre)", sel): pg.keyboard.type(texte)
            k.ok(k.tab(pg, "#rv-reserver button.btn", 4), "« Réserver » jamais atteint au Tab (le champ piège ne doit pas l'être)", "#rv-reserver button")
            k.envoyer(pg)
            if attendu == "ok":
                k.ok("Rendez-vous confirmé" in k.texte(pg, '[role="status"]'), "réservation au clavier : pas de confirmation annoncée (role=status)", "p.etat", "erreur-annonce", "4.1.3")
            else:
                e = pg.evaluate("(() => { const f = document.getElementById('rv-tel'), a = " + ACTIF + "; const m = (f.getAttribute('aria-describedby') || '').split(/\\s+/).map(i => (document.getElementById(i) || {}).textContent || '').join(' ');"
                                " return { inv: f.getAttribute('aria-invalid'), m, focus: a && a.id, alerte: !!document.querySelector('[role=alert]') }; })()")
                k.ok(e["alerte"], "téléphone refusé : erreur non annoncée (role=alert)", "#rv-reserver", "erreur-annonce", "4.1.3")
                k.ok(e["inv"] == "true" and "10 chiffres" in e["m"], f"téléphone refusé : champ non marqué ou message non lié ({e})", "#rv-tel", "erreur-liee", "3.3.1")
                k.ok(e["focus"] == "rv-tel", f"téléphone refusé : focus sur « {e['focus']} » (attendu : le champ en erreur)", "#rv-tel", "focus", "3.3.1")
            ctx.close()
        # « Voir les heures libres » (formulaire GET, sans script) : Entrée recharge la page avec les heures de la date choisie
        ctx, pg = self.ouvrir(b, API + V["rdv"]["url"], "cell")
        k.ok(k.tab(pg, "#rv-choix button"), "« Voir les heures libres » jamais atteint au Tab", "#rv-choix button")
        k.envoyer(pg)
        k.ok(pg.locator("#rv-heures input[type=radio]").count() > 0, "« Voir les heures libres » au clavier : aucune heure affichée", "#rv-choix")
        ctx.close()
        # annulation : un seul bouton
        ctx, pg = self.ouvrir(b, API + V["rdvAnnuler"]["url"], "cell")
        k.ok(k.tab(pg, "form button.btn"), "« Oui, annuler mon rendez-vous » jamais atteint au Tab", "form button")
        k.envoyer(pg)
        k.ok("Annulation faite" in k.texte(pg, '[role="status"]'), "annulation au clavier : pas de confirmation annoncée", "p.etat", "erreur-annonce", "4.1.3")
        ctx.close()

    def clavier_portail(self, b, V, k):
        # connexion : courriel, Entrée ; puis le lien reçu : « Me connecter » ouvre l'espace
        ctx, pg = self.ouvrir(b, API + V["portailConnexion"]["url"], "cell")
        if k.ok(k.tab(pg, "#pc-courriel"), "champ du courriel jamais atteint au Tab", "#pc-courriel"): pg.keyboard.type("camille@exemple.ca")
        k.envoyer(pg)
        k.ok("Demande reçue" in k.texte(pg, '[role="status"]'), "demande de lien au clavier : pas de confirmation annoncée", "p.etat", "erreur-annonce", "4.1.3")
        ctx.close()
        ctx, pg = self.ouvrir(b, API + V["portailLien"]["url"], "bureau")
        k.ok(k.tab(pg, "form button.btn"), "« Me connecter » jamais atteint au Tab", "form button")
        k.envoyer(pg)
        k.ok(pg.url.split("?")[0].endswith("/espace") and pg.locator("h1").inner_text().startswith("Bonjour"), "« Me connecter » au clavier n'ouvre pas l'espace client : " + pg.url, "form button")
        ctx.close()
        # espace : lien « Messages » de la navigation, puis le message (la réponse s'affiche dans la section des messages)
        ctx, pg = self.ouvrir(b, API + V["portailEspace"]["url"], "cell", spec=V["portailEspace"])
        k.ok(k.tab(pg, 'nav a[href="#messages"]'), "lien « Messages » jamais atteint au Tab", "nav")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(200)
        k.ok(k.tab(pg, "#pc-message", 3), "après le lien « Messages », le Tab ne mène pas au champ du message", "#pc-message", "focus", "2.4.3")
        pg.keyboard.type("Bonjour, merci pour la soumission.")
        k.ok(k.tab(pg, "#messages button.btn", 2), "« Envoyer » jamais atteint au Tab", "#messages button")
        k.envoyer(pg)
        k.ok("Message envoyé" in k.texte(pg, '#messages [role="status"]'), "message envoyé : la confirmation n'est pas dans la section des messages, où mène l'adresse (#messages)", "#messages", "erreur-annonce", "4.1.3")
        # déconnexion au clavier (en dernier : la session ne sert plus)
        k.ok(k.tab(pg, ".barre form button", 20), "« Déconnexion » jamais atteint au Tab", ".barre button")
        k.envoyer(pg)
        k.ok("déconnecté" in k.texte(pg, '[role="status"]'), "déconnexion au clavier : pas d'avis annoncé", "p.etat", "erreur-annonce", "4.1.3")
        ctx.close()
        # commerce : fiche d'un client ; « Ajouter une facture » (details) au clavier, envoi, confirmation dans la section des factures
        ctx, pg = self.ouvrir(b, API + V["portailAdmin"]["url"], "bureau", spec=V["portailAdmin"])
        k.ok(k.tab(pg, "#pc-fichier"), "dépôt d'un document jamais atteint au Tab", "#pc-fichier")
        k.ok(k.tab(pg, "#factures > details > summary"), "« Ajouter une facture » jamais atteint au Tab", "#factures summary")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(150)
        k.ok(pg.evaluate("document.querySelector('#factures > details').open"), "Entrée n'ouvre pas « Ajouter une facture »", "#factures summary")
        if k.ok(k.tab(pg, "#pc-titre-nouvelle", 3), "titre de la facture jamais atteint", "#pc-titre-nouvelle"): pg.keyboard.type("Facture 2026-020 · Gouttières")
        if k.ok(k.tab(pg, "#pc-montant-nouvelle", 8), "montant de la facture jamais atteint", "#pc-montant-nouvelle"): pg.keyboard.type("450,00")
        k.ok(k.tab(pg, "#factures > details form button.btn", 6), "« Ajouter et aviser le client » jamais atteint", "#factures button")
        k.envoyer(pg)
        k.ok("Facture ajoutée" in k.texte(pg, '#factures [role="status"]'), "facture ajoutée : la confirmation n'est pas dans la section des factures, où mène l'adresse (#factures)", "#factures", "erreur-annonce", "4.1.3")
        k.ok(k.tab(pg, 'input[name="confirme"]', 120), "case « Je confirme le retrait » jamais atteinte au Tab", "input[name=confirme]")
        pg.keyboard.press(" ")
        k.ok(pg.evaluate("document.querySelector('input[name=confirme]').checked"), "Espace ne coche pas « Je confirme le retrait »", "input[name=confirme]")
        ctx.close()
        # commerce : « Ajouter un client » (nom, courriel), avis annoncé
        ctx, pg = self.ouvrir(b, API + V["portailAdmin"]["url"].split("?")[0], "cell", spec=V["portailAdmin"])
        if k.ok(k.tab(pg, "#pc-nom"), "nom du nouveau client jamais atteint au Tab", "#pc-nom"): pg.keyboard.type("Alex Exemple")
        if k.ok(k.tab(pg, "#pc-cour", 2), "courriel du nouveau client jamais atteint au Tab", "#pc-cour"): pg.keyboard.type("alex.clavier@exemple.ca")
        k.ok(k.tab(pg, "#pc-cour ~ button, form[data-tiers] button", 3), "« Ajouter » jamais atteint au Tab", "form[data-tiers] button")
        k.envoyer(pg)
        k.ok("Client ajouté" in k.texte(pg, '[role="status"]'), "client ajouté au clavier : pas d'avis annoncé", "p.etat", "erreur-annonce", "4.1.3")
        ctx.close()

    def clavier_desabo(self, b, V, k):
        ctx, pg = self.ouvrir(b, API + V["desabo"]["url"], "cell")
        k.ok(k.tab(pg, "form button.btn"), "« Confirmer » jamais atteint au Tab", "form button")
        k.envoyer(pg)
        k.ok("C'est fait" in k.texte(pg, '[role="status"]'), "désabonnement au clavier : pas de confirmation annoncée", "p.etat", "erreur-annonce", "4.1.3")
        ctx.close()

    def clavier_modif(self, b, V, k):
        ctx, pg = self.ouvrir(b, API + V["modif"]["url"], "bureau")
        if k.ok(k.tab(pg, "#mo-desc"), "description jamais atteinte au Tab", "#mo-desc"): pg.keyboard.type("Changer la photo de l'accueil pour celle du chantier de décembre.")
        if k.ok(k.tab(pg, "#mo-page", 2), "page visée jamais atteinte au Tab", "#mo-page"): pg.keyboard.type("Accueil")
        k.ok(k.tab(pg, 'input[name="urgence"]', 2), "urgence jamais atteinte au Tab", "input[name=urgence]")
        pg.keyboard.press("ArrowDown")
        k.ok(pg.evaluate("document.querySelector('input[name=urgence][value=urgente]').checked"), "flèche bas : « Urgente » non choisie", "input[name=urgence]")
        k.ok(k.tab(pg, "#mo-fic", 2), "fichiers joints jamais atteints au Tab", "#mo-fic")
        k.ok(k.tab(pg, "#mo-form button[type=submit]", 2), "« Envoyer la demande » jamais atteint (le champ piège ne doit pas l'être)", "#mo-form button")
        k.envoyer(pg)
        k.ok("reçue" in k.texte(pg, '[role="status"]'), "demande envoyée au clavier : pas de confirmation annoncée", "p.etat", "erreur-annonce", "4.1.3")
        ctx.close()

    def clavier_boutique(self, b, V, k):
        # panier : « Ajouter au panier », tiroir (dialogue modal) : focus dedans, Tab qui boucle, quantité, Échap, retour du focus
        ctx, pg = self.ouvrir(b, V["boutique"]["url"], "cell", spec={"attendre": '[data-lms-etat="disponible"]'})
        est = lambda sel: pg.evaluate("s => { const a = " + ACTIF + "; return !!a && a.matches(s); }", sel)
        k.ok(k.tab(pg, '[data-lms-produit="tasse-bleue"]'), "« Ajouter au panier » jamais atteint au Tab", "[data-lms-produit]")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(300)
        k.ok(est("button.fermer"), "tiroir ouvert : le focus n'est pas dans le dialogue (bouton Fermer)", ".tiroir", "focus", "2.4.3")
        k.ok("ajouté au panier" in pg.evaluate("document.querySelector('[data-lms-boutique]').shadowRoot.querySelector('[role=status]').textContent"), "ajout au panier non annoncé (role=status)", "[role=status]", "erreur-annonce", "4.1.3")
        pg.keyboard.press("Tab")
        k.ok(est('.qte button[aria-label^="Augmenter"]'), "Tab après « Fermer » : pas sur « + » (le « − » à 1 est désactivé)", ".qte")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(150)
        k.ok(pg.evaluate("document.querySelector('[data-lms-boutique]').shadowRoot.querySelector('.qte output').textContent") == "2" and est('.qte button[aria-label^="Augmenter"]'),
             "« + » au clavier : quantité non changée ou focus perdu", ".qte", "focus", "2.4.3")
        for sel in (".retirer", ".payer", "button.fermer"):
            pg.keyboard.press("Tab")
            k.ok(est(sel), f"ordre du Tab dans le tiroir : attendu {sel}", ".tiroir", "focus", "2.4.3")
        pg.keyboard.press("Shift+Tab")
        k.ok(est(".payer"), "Maj+Tab depuis « Fermer » : le focus ne revient pas à « Passer au paiement » (dialogue modal)", ".tiroir", "focus", "2.4.3")
        # paiement refusé (Stripe simulé) : erreur annoncée, focus gardé dans le dialogue
        pg.keyboard.press("Enter"); pg.wait_for_timeout(600)
        k.ok(pg.evaluate("document.querySelector('[data-lms-boutique]').shadowRoot.querySelector('.erreur').textContent.trim().length > 0"), "paiement refusé : aucune erreur affichée", ".erreur", "erreur-annonce", "4.1.3")
        k.ok(pg.evaluate("(() => { const a = " + ACTIF + "; return !!a && !!a.closest('.tiroir'); })()"), "paiement refusé : le focus sort du dialogue (perdu pour le clavier)", ".payer", "focus", "2.4.3")
        pg.keyboard.press("Escape"); pg.wait_for_timeout(150)
        k.ok(est('[data-lms-produit="tasse-bleue"]'), "Échap : le focus ne revient pas au bouton qui a ouvert le panier", "[data-lms-produit]", "focus", "2.4.3")
        k.ok(k.tab(pg, "button.lancer", 10), "bouton « Panier » flottant jamais atteint au Tab", ".lancer")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(200)
        k.ok(est("button.fermer"), "« Panier » au clavier : le tiroir ne s'ouvre pas ou le focus n'y est pas", ".lancer", "focus", "2.4.3")
        pg.keyboard.press("Escape"); pg.wait_for_timeout(150)
        k.ok(est("button.lancer"), "Échap : le focus ne revient pas au bouton « Panier »", ".lancer", "focus", "2.4.3")
        ctx.close()

    def clavier_marque(self, b, V, k):
        # « J'approuve la proposition 2 » au clavier : page de confirmation (rien de noté), « Oui, j'approuve », approbation annoncée
        ctx, pg = self.ouvrir(b, API + V["marqueApprouver"]["url"], "cell")
        k.ok(k.tab(pg, 'button[name="approuver"][value="2"]', 80), "« J'approuve la proposition 2 » jamais atteint au Tab", "button[name=approuver]")
        k.envoyer(pg)
        k.ok("Confirmer votre approbation" in k.texte(pg, "h1"), "« J'approuve » au clavier : pas de page de confirmation", "h1")
        k.ok(k.tab(pg, "form button.btn"), "« Oui, j'approuve » jamais atteint au Tab", "form button")
        k.envoyer(pg)
        k.ok("Vous avez approuvé la proposition 2" in k.texte(pg, '[role="status"]'), "approbation au clavier : pas de confirmation annoncée", ".etat", "erreur-annonce", "4.1.3")
        ctx.close()
        # « Mes corrections » au clavier : proposition (flèches dans le groupe), liste, images, case, envoi ; série reçue, annoncée
        ctx, pg = self.ouvrir(b, API + V["marqueCorriger"]["url"], "bureau")
        k.ok(k.tab(pg, 'input[name="proposition"]', 80), "choix de la proposition jamais atteint au Tab", "input[name=proposition]")
        pg.keyboard.press("ArrowRight")
        k.ok(pg.evaluate("document.querySelector('input[name=proposition][value=\"2\"]').checked"), "flèche : « Proposition 2 » non choisie", "input[name=proposition]")
        if k.ok(k.tab(pg, "#mq-texte", 8), "liste des changements jamais atteinte au Tab", "#mq-texte"): pg.keyboard.type("Le toit plus épais et le bleu plus foncé.")
        k.ok(k.tab(pg, "#mo-fic", 2), "images jamais atteintes au Tab", "#mo-fic")
        k.ok(k.tab(pg, 'input[name="confirme"]', 2), "case de confirmation jamais atteinte au Tab", "input[name=confirme]")
        pg.keyboard.press("Space")
        k.ok(k.tab(pg, "#mo-form button[type=submit]", 2), "« Envoyer mes corrections » jamais atteint (le champ piège ne doit pas l'être)", "#mo-form button")
        k.envoyer(pg)
        k.ok("sont reçues" in k.texte(pg, '[role="status"]'), "corrections au clavier : pas de confirmation annoncée", ".etat", "erreur-annonce", "4.1.3")
        ctx.close()

    def clavier_admin(self, b, V, k):
        ctx, pg = self.ouvrir(b, API + V["admin"]["url"], "bureau")
        if k.ok(k.tab(pg, "#k"), "clé d'administration jamais atteinte au Tab", "#k"): pg.keyboard.type(V["admin"]["cle"])
        k.ok(k.tab(pg, "#mem", 2), "« Se souvenir » jamais atteint au Tab", "#mem")
        k.ok(k.tab(pg, "#login button", 2), "« Ouvrir » jamais atteint au Tab", "#login button")
        pg.keyboard.press("Enter")
        try: pg.wait_for_selector("#app:not([hidden])", timeout=8000)
        except Exception: k.ok(False, "« Ouvrir » au clavier : l'application ne s'affiche pas", "#login")
        ctx.close()

    def rapport(self):
        os.makedirs(DOSSIER, exist_ok=True)
        json.dump({"constats": self.constats, "erreurs_js": self.erreurs_js}, open(f"{DOSSIER}/a11y.json", "w"), ensure_ascii=False, indent=1)
        E = [x for x in self.constats if x["g"] == "e"]; Av = [x for x in self.constats if x["g"] != "e"]
        lignes = ["# Accessibilité : audit automatique", "", f"{len(E)} erreur(s), {len(Av)} avertissement(s).", ""]
        par = {}
        for x in self.constats: par.setdefault((x["c"], x["r"], x["g"]), []).append(x)
        for (cr, r, g), L in sorted(par.items(), key=lambda k: (k[0][2], k[0][0])):
            lignes.append(f"## {'✗' if g == 'e' else '!'} {r} (WCAG {cr}) : {len(L)} endroit(s)")
            for x in L[:40]: lignes.append(f"- {x['page']} [{x['ecran']}] `{x['s']}` {x['d']}")
            lignes.append("")
        pathlib.Path(f"{DOSSIER}/a11y.md").write_text("\n".join(lignes), encoding="utf-8")
        return E, Av


class Clavier:
    """Parcours au clavier seulement (Tab, Maj+Tab, Espace, Entrée, flèches, Échap) : chaque attente manquée est une erreur."""
    def __init__(self, audit, page, ecran="clavier"): self.a, self.page, self.ecran, self.c = audit, page, ecran, []

    def ok(self, cond, d, s="", r="clavier", crit="2.1.1"):
        self.a.verifs += 1
        if not cond: self.c.append({"r": r, "c": crit, "s": s, "d": d, "g": "e"})
        return bool(cond)

    def tab(self, pg, selecteur, max_pas=60, arriere=False):
        for _ in range(max_pas):
            pg.keyboard.press("Shift+Tab" if arriere else "Tab")
            if pg.evaluate("s => { const a = " + ACTIF + "; return !!a && a !== document.body && a.matches(s); }", selecteur): return True
        return False

    def envoyer(self, pg, touche="Enter"):
        """Envoi d'un formulaire au clavier : attend la page de réponse (et la redirection 303, rejouée par une page relais)."""
        with pg.expect_navigation(): pg.keyboard.press(touche)
        for _ in range(50):
            try:
                if pg.evaluate("!document.querySelector('meta[http-equiv=refresh]') && document.readyState === 'complete'"): return
            except Exception: pass
            pg.wait_for_timeout(100)

    def texte(self, pg, selecteur):
        """Texte d'un élément, "" s'il n'existe pas (sans attendre)."""
        return pg.evaluate("s => { const e = document.querySelector(s); return e ? e.textContent : ''; }", selecteur)

    def fin(self): self.a.note(self.page, self.ecran, self.c)


# ------------------------------------------------------------------ autotest : une page pleine de fautes connues ; chaque règle doit la prendre
MAUVAISE = """<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><title>Mauvais</title>
<style>
body{font:16px/1.5 sans-serif;background:#fff;color:#111}
.pale{color:#bbb}
a:focus,button:focus{outline:none}
.mini{display:inline-block;width:14px;height:14px;padding:0;margin:0 2px;border:1px solid #888}
.tourne{width:20px;height:20px;background:#c00;animation:t 2s linear infinite}
@keyframes t{to{transform:rotate(360deg)}}
.large{width:900px;background:#eee}
input{border:1px solid #eee}
</style></head><body>
<h1>Titre</h1><h1>Deuxième titre</h1>
<h2>Section</h2><h4>Saut</h4>
<p class="pale">Texte trop pâle sur blanc.</p>
<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
<form><input name="ville"><input type="email" name="courriel" aria-label="Courriel"><button type="button"></button>
<input name="nom" aria-invalid="true" aria-label="Nom"><p class="err">Champ obligatoire.</p></form>
<a href="#x">Lien</a>
<span class="mini" role="button" tabindex="0" aria-label="un"></span><button class="mini" aria-label="deux"></button><button class="mini" aria-label="trois"></button>
<div class="tourne"></div>
<div class="large">Bloc trop large pour un petit écran, qui déborde à droite.</div>
<div style="cursor:pointer">Cliquable à la souris seulement</div>
<button aria-label="Fermer">Envoyer</button>
<div id="hote"></div>
<script>/* Shadow DOM (comme le panier de boutique.js) : les règles y entrent aussi */
var r = document.getElementById("hote").attachShadow({ mode: "open" });
r.innerHTML = '<button class="ombre-bouton"></button><p class="ombre-pale" style="color:#bbb">Texte pâle dans un Shadow DOM</p>';</script>
</body></html>
"""
ATTENDUES = {"lang", "zoom-bloque", "img-alt", "champ-etiquette", "autocomplete", "bouton-nom", "nom-visible", "h1", "titres-ordre", "erreur-liee",
             "contraste", "contraste-champ", "focus-invisible", "cible", "reflow", "mouvement"}
# Parcours au Tab (tab_complet) : un bouton sauté par un script qui détourne le Tab ; un champ qui garde le focus
MAUVAIS_CLAVIER = {
    "saute.html": """<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sauté</title></head>
<body><h1>Sauté</h1><button id="a">Un</button> <button id="b">Deux</button> <button id="c">Trois</button>
<script>document.getElementById("a").addEventListener("keydown", function (e) { if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); document.getElementById("c").focus(); } });</script></body></html>""",
    "piege.html": """<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Piège</title></head>
<body><h1>Piège</h1><label for="p">Nom</label> <input id="p" autocomplete="name"> <button>Envoyer</button>
<script>document.getElementById("p").addEventListener("keydown", function (e) { if (e.key === "Tab") e.preventDefault(); });</script></body></html>"""}
ATTENDUES_CLAVIER = {"clavier-atteint", "piege-clavier"}


def autotest(p, echecs):
    """Les règles marchent encore : une page fautive (une faute par règle) doit toutes les déclencher."""
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        (pathlib.Path(d) / "index.html").write_text(MAUVAISE, encoding="utf-8")
        for nom, html in MAUVAIS_CLAVIER.items(): (pathlib.Path(d) / nom).write_text(html, encoding="utf-8")
        srv = Serveur(d)
        try:
            b = p.chromium.launch(); a = Audit(f"http://127.0.0.1:{srv.port}/", {}); a.page(b, "")
            for nom in MAUVAIS_CLAVIER: a.tab_complet(b, nom, max_pas=40)
            b.close()
        finally: srv.fermer()
    vues = {x["r"] for x in a.constats if x["g"] == "e"}
    # Shadow DOM : le bouton sans nom et le texte pâle du Shadow DOM sont vus
    ombre = {x["r"] for x in a.constats if x["g"] == "e" and "ombre-" in x["s"]}
    manque = sorted((ATTENDUES | ATTENDUES_CLAVIER) - vues) + [f"{r} (Shadow DOM)" for r in sorted({"bouton-nom", "contraste"} - ombre)]
    if manque: echecs.append(f"a11y : autotest : règles muettes sur la page fautive : {', '.join(manque)}")
    n = len(ATTENDUES | ATTENDUES_CLAVIER) + 2
    print(f"--- a11y : autotest : {n - len(manque)} règles sur {n} prennent les pages fautives (Shadow DOM et parcours au Tab compris)")


def verifier(p, errs, echecs, pages=None, rapide=False, base=None, dossier=None, worker=True):
    """Appelé par tools/e2e_site.py (comme e2e_defilement) : ajoute les erreurs à `echecs`."""
    srv = None
    if dossier: srv = Serveur(dossier); base = f"http://127.0.0.1:{srv.port}/"
    elif not base:
        if repond(PORT): base = f"http://127.0.0.1:{PORT}/"
        else: srv = Serveur(RACINE); base = f"http://127.0.0.1:{srv.port}/"
    racine = pathlib.Path(dossier) if dossier else RACINE
    W = pages_worker() if worker and not dossier else {}
    # Worker vivant (rendez-vous, espace client, panier, désabonnement, modifications, /admin) : toujours, sauf pour un site client
    V = Vivant() if worker and not dossier and (pages is None or any(x.startswith("v:") for x in pages)) else None
    a = Audit(base, W, rapide, V)
    t0 = time.time()
    liste = pages if pages is not None else pages_site(racine) + ([] if dossier else APERCUS) + ["w:" + k for k in W if k != "trousse"] + (["w:trousse"] if W else []) + (["v:" + k for k in V.pages] if V else [])
    clavier = V and (pages is None or "v:clavier" in pages)
    liste = [x for x in liste if x != "v:clavier"]
    b = p.chromium.launch()
    try:
        for pg in liste: a.page(b, pg)
        if not dossier and (pages is None or "soumission/" in pages):
            for e in ("bureau", "cell"): a.configurateur(b, e)
            a.soumission(b)
            for w in ("w:questionnaire", "w:soumission-site", "w:acces"): a.tab_complet(b, w)
            a.tab_complet(b, "soumission/", "cell")
        elif dossier:
            for pg in liste[:3]: a.tab_complet(b, pg)
        if clavier:
            # formulaires au Tab de bout en bout (aucun piège, rien d'oublié), puis chaque formulaire envoyé au clavier seulement
            for w in ("v:rdv", "v:portail-connexion", "v:portail-espace", "v:portail-admin", "v:portail-admin-client", "v:desabo", "v:preferences", "v:infolettre-confirmer", "v:modif", "v:boutique", "v:admin", "v:marque-propositions", "v:marque-hors-forfait"): a.tab_complet(b, w)
            a.tab_complet(b, "v:rdv", "cell")
            a.vivants(b)
    finally:
        b.close()
        if srv: srv.fermer()
        if V: V.fermer()
    E, Av = a.rapport()
    par = {}
    for x in E: par.setdefault(f"{x['r']} ({x['c']})", 0); par[f"{x['r']} ({x['c']})"] += 1
    print(f"--- a11y : {len(liste)} pages × 1280, 390 et 320 px" + (f", {a.verifs} vérifications au clavier (Worker vivant)" if a.verifs else "") + f" en {time.time() - t0:.0f} s : {len(E)} erreur(s), {len(Av)} avertissement(s)"
          + (" · " + ", ".join(f"{k} : {v}" for k, v in sorted(par.items())) if par else "") + f" · rapport : {DOSSIER}/a11y.md")
    for x in E[:25]: echecs.append(f"a11y : {x['page']} [{x['ecran']}] {x['r']} (WCAG {x['c']}) {x['s']} {x['d']}")
    if len(E) > 25: echecs.append(f"a11y : … et {len(E) - 25} autre(s) erreur(s) : {DOSSIER}/a11y.md")
    errs.extend(a.erreurs_js[:5])
    if not dossier and pages is None: autotest(p, echecs)
    return E, Av


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Audit d'accessibilité (WCAG 2.1 AA) de lmsdigital.ca, des pages du Worker ou d'un site client.")
    ap.add_argument("--pages", help="pages séparées par des virgules (ex. : soumission/,guides/,w:questionnaire,v:rdv ; v:clavier : parcours au clavier du Worker vivant)")
    ap.add_argument("--dossier", help="dossier d'un site à servir et à vérifier (ex. : ../lms-sites/sites/demo-toiture)")
    ap.add_argument("--rapide", action="store_true", help="focus, souris et espacement à 1280 px seulement")
    o = ap.parse_args()
    errs, echecs = [], []
    with sync_playwright() as p:
        E, Av = verifier(p, errs, echecs, pages=o.pages.split(",") if o.pages else None, rapide=o.rapide, dossier=o.dossier)
    for x in Av[:30]: print(f"  ! {x['page']} [{x['ecran']}] {x['r']} (WCAG {x['c']}) {x['s']} {x['d']}")
    for x in echecs: print("  ✗ " + x)
    for x in errs: print("  erreur JS : " + x)
    sys.exit(1 if echecs or errs else 0)
