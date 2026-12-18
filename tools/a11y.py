#!/usr/bin/env python3
"""Accessibilité de lmsdigital.ca et des pages servies par le Worker : audit automatique maison (WCAG 2.1 AA, et 2.5.8 de WCAG 2.2).

Bonne pratique, pas une attestation de conformité : une machine ne voit pas tout (sens des textes alt, ordre logique, lecteurs d'écran).
Aucune dépendance hors Playwright (pas d'axe-core) : les règles sont dans tools/a11y_audit.js, exécuté dans Chromium.

Pages : toutes celles de sitemap.xml, les liens d'aperçu (/sites/ et /boutique/ avec ?nom=&modele=), et les pages du Worker
rendues par ses propres fonctions (soumission /s/<jeton> à chaque état : à accepter, erreurs d'adresse, taxes changées,
Trousse, acceptée, payée, expirée ; questionnaire de démarrage ; page d'accès aux comptes ; Trousse de marque /kit/exemple ;
page des liens de partage /v). Chaque page à 1280 px et à 390 px (cellulaire tactile), puis à 320 px (redimensionnement).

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
Parcours au clavier : configurateur (/soumission/) à 1280 et 390 px, au clavier seulement (Tab, Maj+Tab, Espace, Entrée) : point de
départ, gamme, option cochée puis décochée, étapes suivantes, erreurs des coordonnées (annoncées, liées au champ, focus sur le
premier champ en erreur), aucun piège (le focus sort du configurateur et atteint le pied de page) ; questionnaire de démarrage
et soumission : parcours complet au Tab, aucun piège.

Utilisation : python3 -m http.server 8765 (à la racine), puis python3 tools/a11y.py [--pages soumission/,guides/] [--rapide]
  Autre port, autre dossier : E2E_PORT=8794 E2E_DIR=/tmp/e2e-a11y python3 tools/a11y.py
  Aussi lancé par tools/e2e_site.py (E2E_A11Y=0 pour sauter).
  Sites des clients (lms-sites) : python3 tools/a11y.py --dossier <lms-sites>/sites/<id> (sert le dossier lui-même).
Rapport : E2E_DIR/a11y.json et a11y.md. Code de sortie 1 s'il reste une erreur (les avertissements « ! » ne bloquent pas).
"""
import argparse, functools, http.server, json, os, pathlib, re, socket, subprocess, sys, threading, time
from urllib.parse import urlencode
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
  donnees: { depart: "deneigement-saison", metier: "Déneigement", gamme: "essentiel", options: ["soumission", "paiements"], mise_en_ligne: "boutique", forfaits_mensuels: ["hebergement", "croissance"], domaine: "deneigementexemple.ca" } };
const adr = { ...site, donnees: { ...site.donnees, adresse_affaires: { rue: "12, rue Exemple", ville: "Gatineau", code_postal: "J8Y 1A1" } } };
const kit = { id: "LMS-261217-A11K", recu: t, entreprise: "Entreprise Exemple", nom: "Camille Exemple", contact: "camille@exemple.ca", region: "QC", ajustements: [],
  donnees: { depart: "marque", marque: { forfait: "kit", design: { nom: "Exemple Design", slogan: "", perso: "frais", sym: "mono", ico: "maison", pal: 1, ac: "", lay: "h" } } } };
const s0 = { jeton: J, cree: t, expire: fin, statut: "envoyee", accepte_le: null }, sa = { ...s0, statut: "acceptee", accepte_le: t };
const env = { env: { STRIPE_KEY: "sk_test_x" } }, dep = "https://api.lmsdigital.ca/s/" + J + "/depart";
const acc = { besoins: ["google", "meta"], ligne: { google: "attente", meta: "envoye" }, reglages: { google: "acces@exemple.ca", meta: "1234567890123456", source: {}, invalide: {} }, forfaits: ["Croissance"] };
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
    def __init__(self, base, worker=None, rapide=False):
        self.base, self.worker, self.rapide = base, worker or {}, rapide
        self.constats = []          # { page, ecran, r, c, s, d, g }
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
            if u.startswith("https://lmsdigital.ca/") and self.base:
                rep = route.fetch(url=self.base + u.split("https://lmsdigital.ca/", 1)[1])
                h = {k: v for k, v in rep.headers.items() if k.lower() != "content-length"}
                return route.fulfill(status=rep.status, headers={**h, "access-control-allow-origin": "*"}, body=rep.body())
            if u.startswith("https://api.lmsdigital.ca/"):        # enregistrements du questionnaire, accès : réponse simulée
                return route.fulfill(status=200, headers={"Content-Type": "application/json", "Access-Control-Allow-Origin": "*"}, body='{"ok":true,"texte":"Enregistré."}')
            if u.startswith("http://127.0.0.1"): return route.continue_()
            return route.abort()
        pg.route("**/*", r)

    def ouvrir(self, b, url, ecran, mouvement="reduce", **extra):
        # bypass_csp : le script d'audit est ajouté à la page (la CSP des pages n'autorise que leurs propres scripts)
        ctx = b.new_context(**(ECRANS[ecran] if ecran in ECRANS else {"viewport": {"width": ecran, "height": 700}}), reduced_motion=mouvement, bypass_csp=True, **extra)
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: self.erreurs_js.append(f"{url} : {e}"))
        self.route(pg)
        pg.goto(url, wait_until="load"); pg.wait_for_timeout(400)
        pg.add_script_tag(content=AUDIT)
        return ctx, pg

    def url(self, page):
        return f"https://api.lmsdigital.ca/a11y/{page[2:]}" if page.startswith("w:") else self.base + page

    def page(self, b, page):
        url = self.url(page)
        for ecran in ("bureau", "cell"):
            ctx, pg = self.ouvrir(b, url, ecran)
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
        ctx, pg = self.ouvrir(b, url, 320)
        self.note(page, "320", pg.evaluate("__a11y.reflow()"))
        ctx.close()

    # Parcours au Tab : le focus avance, ne reste pas coincé, et finit par sortir de la page (corps du document).
    def tab_complet(self, b, page, ecran="bureau", max_pas=400):
        ctx, pg = self.ouvrir(b, self.url(page), ecran)
        vus, pas, coince = [], 0, 0
        while pas < max_pas:
            pg.keyboard.press("Tab"); pas += 1
            k = pg.evaluate("(() => { const a = document.activeElement; return !a || a === document.body ? '' : __a11y && a.outerHTML.slice(0, 80) + '|' + Math.round(a.getBoundingClientRect().top + scrollY); })()")
            if not k:
                if pas > 1: break
                continue
            if vus and vus[-1] == k: coince += 1
            else: coince = 0
            # date et heure : le Tab passe d'abord par leurs parties (jour, mois, année) sans changer d'élément
            if coince >= (6 if re.search(r'type="(date|time|datetime-local|month|week)"', k) else 3): self.note(page, ecran, [{"r": "piege-clavier", "c": "2.1.2", "s": k[:80], "d": "le focus ne bouge plus au Tab", "g": "e"}]); break
            vus.append(k)
        else:
            self.note(page, ecran, [{"r": "piege-clavier", "c": "2.1.2", "s": vus[-1][:80] if vus else "", "d": f"le focus ne sort pas de la page après {max_pas} Tab", "g": "e"}])
        ctx.close()
        return len(vus)

    # Configurateur au clavier seulement
    def configurateur(self, b, ecran):
        page, c = "soumission/ (clavier)", []
        ok = lambda cond, d, s="", r="clavier", crit="2.1.1": c.append({"r": r, "c": crit, "s": s, "d": d, "g": "e"}) if not cond else None
        ctx, pg = self.ouvrir(b, self.base + "soumission/", ecran)
        pg.evaluate("localStorage.clear(); sessionStorage.clear()"); pg.reload(); pg.wait_for_timeout(600); pg.add_script_tag(content=AUDIT)
        act = lambda: pg.evaluate("(() => { const a = document.activeElement; return a ? (a.id || '') + '|' + (a.dataset.id || a.dataset.o || a.dataset.g || a.dataset.f || a.dataset.m || a.name || '') + '|' + (a.getAttribute('aria-pressed') || '') + '|' + a.tagName : ''; })()")
        def tab_jusqua(selecteur, max_pas=120, arriere=False):
            for _ in range(max_pas):
                pg.keyboard.press("Shift+Tab" if arriere else "Tab")
                if pg.evaluate(f"!!document.activeElement && document.activeElement.matches({json.dumps(selecteur)})"): return True
            return False
        # 1. point de départ : une carte de modèle, au Tab, puis Entrée
        ok(tab_jusqua('#cfgTpls .tc[data-id="deneigement-saison"]'), "carte du modèle Déneigement jamais atteinte au Tab", "#cfgTpls")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(300)
        ok(pg.locator('#cfgTpls .tc[data-id="deneigement-saison"][aria-pressed="true"]').count() == 1, "Entrée ne choisit pas le modèle (aria-pressed)", "#cfgTpls .tc")
        # Espace : un autre modèle, puis retour au premier
        ok(tab_jusqua('#cfgTpls .tc[data-id="toiture-soumission"]', 30, arriere=True) or tab_jusqua('#cfgTpls .tc[data-id="toiture-soumission"]', 30), "carte Toiture jamais atteinte", "#cfgTpls")
        pg.keyboard.press(" "); pg.wait_for_timeout(300)
        ok(pg.locator('#cfgTpls .tc[data-id="toiture-soumission"][aria-pressed="true"]').count() == 1, "Espace ne choisit pas le modèle", "#cfgTpls .tc")
        # 2. Continuer, au Tab puis Entrée
        ok(tab_jusqua("#cfgNext"), "bouton « Continuer » jamais atteint au Tab", "#cfgNext")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(500)
        ok("Étape 2" in pg.inner_text("#cfgProg"), "Entrée sur « Continuer » ne passe pas à l'étape 2 : " + pg.inner_text("#cfgProg"), "#cfgProg")
        foc = pg.evaluate("document.activeElement && document.activeElement.matches('.cfg-pane.on .cfg-q')")
        ok(foc, "à l'étape suivante, le focus n'est pas mis sur son titre (perdu pour le lecteur d'écran)", "#cfgForm .cfg-q", "focus", "2.4.3")
        # gamme et option au clavier : Tab jusqu'à la gamme Minimaliste, Espace ; option « page » cochée puis décochée
        ok(tab_jusqua('#cfgGammes [data-g="minimaliste"]'), "gamme Minimaliste jamais atteinte au Tab", "#cfgGammes")
        pg.keyboard.press(" "); pg.wait_for_timeout(300)
        ok(pg.locator('#cfgGammes [data-g="minimaliste"][aria-pressed="true"]').count() == 1, "Espace ne choisit pas la gamme", "#cfgGammes")
        ok(tab_jusqua('#cfgOpts [data-o="page"]'), "option « Page supplémentaire » jamais atteinte au Tab", "#cfgOpts")
        pg.keyboard.press(" "); pg.wait_for_timeout(300)
        coche = pg.locator('#cfgOpts [data-o="page"]').get_attribute("aria-pressed")
        foc_opt = pg.evaluate("document.activeElement && document.activeElement.matches('#cfgOpts [data-o=\"page\"]')")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(300)
        decoche = pg.locator('#cfgOpts [data-o="page"]').get_attribute("aria-pressed")
        ok(coche == "true" and decoche == "false", f"option au clavier : Espace → {coche}, Entrée → {decoche} (attendu true puis false)", "#cfgOpts [data-o=page]")
        ok(foc_opt, "le focus quitte l'option cochée (re-rendu) : le clavier perd sa place", "#cfgOpts [data-o=page]", "focus", "2.4.3")
        # 3. étapes suivantes jusqu'aux coordonnées
        for _ in range(3):
            if pg.locator('.cfg-pane.on[data-k="coords"]').count(): break
            ok(tab_jusqua("#cfgNext"), "« Continuer » jamais atteint", "#cfgNext"); pg.keyboard.press("Enter"); pg.wait_for_timeout(500)
        ok(pg.locator('.cfg-pane.on[data-k="coords"]').count() == 1, "étape des coordonnées jamais atteinte au clavier", "#cfgForm")
        # 4. erreurs : envoi à vide → message annoncé (role=alert), champs invalides liés à leur message, focus sur le premier
        ok(tab_jusqua("#cfgNext"), "bouton d'envoi jamais atteint", "#cfgNext"); pg.keyboard.press("Enter"); pg.wait_for_timeout(400)
        e = pg.evaluate("""(() => { const err = document.getElementById('cfgErr'), a = document.activeElement;
          const inv = [...document.querySelectorAll('.cfg-pane.on [aria-invalid="true"]')].map(f => ({ n: f.name, msg: (f.getAttribute('aria-describedby') || '').split(/\\s+/).map(i => (document.getElementById(i) || {}).textContent || '').join(' ').trim() }));
          return { texte: err.textContent.trim(), role: err.getAttribute('role') || err.closest('[aria-live]') && 'live', focus: a && a.name, inv }; })()""")
        ok(e["texte"] and e["role"], f"erreur à l'envoi non annoncée : « {e['texte']} » role={e['role']}", "#cfgErr", "erreur-annonce", "3.3.1 / 4.1.3")
        ok(len(e["inv"]) >= 3 and all(x["msg"] for x in e["inv"]), f"champs invalides sans message lié : {e['inv']}", "#cfgForm", "erreur-liee", "3.3.1")
        ok(e["focus"] == "nom", f"focus après l'erreur sur « {e['focus']} » (attendu : le premier champ en erreur, nom)", "#cfgForm", "focus", "3.3.1")
        # 5. aucun piège : Tab sort du configurateur jusqu'au pied de page ; Maj+Tab revient
        ok(tab_jusqua("footer a, .pg-pied a, .ft a", 200), "le focus ne sort pas du configurateur (pied de page jamais atteint)", "#configurateur", "piege-clavier", "2.1.2")
        ok(tab_jusqua("#cfgNext", 200, arriere=True), "Maj+Tab ne revient pas au configurateur", "#configurateur", "piege-clavier", "2.1.2")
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
</body></html>
"""
ATTENDUES = {"lang", "zoom-bloque", "img-alt", "champ-etiquette", "autocomplete", "bouton-nom", "nom-visible", "h1", "titres-ordre", "erreur-liee",
             "contraste", "contraste-champ", "focus-invisible", "cible", "reflow", "mouvement"}


def autotest(p, echecs):
    """Les règles marchent encore : une page fautive (une faute par règle) doit toutes les déclencher."""
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        (pathlib.Path(d) / "index.html").write_text(MAUVAISE, encoding="utf-8")
        srv = Serveur(d)
        try:
            b = p.chromium.launch(); a = Audit(f"http://127.0.0.1:{srv.port}/", {}); a.page(b, ""); b.close()
        finally: srv.fermer()
    vues = {x["r"] for x in a.constats if x["g"] == "e"}
    manque = sorted(ATTENDUES - vues)
    if manque: echecs.append(f"a11y : autotest : règles muettes sur la page fautive : {', '.join(manque)}")
    print(f"--- a11y : autotest : {len(ATTENDUES) - len(manque)} règles sur {len(ATTENDUES)} prennent la page fautive")


def verifier(p, errs, echecs, pages=None, rapide=False, base=None, dossier=None, worker=True):
    """Appelé par tools/e2e_site.py (comme e2e_defilement) : ajoute les erreurs à `echecs`."""
    srv = None
    if dossier: srv = Serveur(dossier); base = f"http://127.0.0.1:{srv.port}/"
    elif not base:
        if repond(PORT): base = f"http://127.0.0.1:{PORT}/"
        else: srv = Serveur(RACINE); base = f"http://127.0.0.1:{srv.port}/"
    racine = pathlib.Path(dossier) if dossier else RACINE
    W = pages_worker() if worker and not dossier else {}
    a = Audit(base, W, rapide)
    t0 = time.time()
    liste = pages if pages is not None else pages_site(racine) + ([] if dossier else APERCUS) + ["w:" + k for k in W if k != "trousse"] + (["w:trousse"] if W else [])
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
    finally:
        b.close()
        if srv: srv.fermer()
    E, Av = a.rapport()
    par = {}
    for x in E: par.setdefault(f"{x['r']} ({x['c']})", 0); par[f"{x['r']} ({x['c']})"] += 1
    print(f"--- a11y : {len(liste)} pages × 1280, 390 et 320 px en {time.time() - t0:.0f} s : {len(E)} erreur(s), {len(Av)} avertissement(s)"
          + (" · " + ", ".join(f"{k} : {v}" for k, v in sorted(par.items())) if par else "") + f" · rapport : {DOSSIER}/a11y.md")
    for x in E[:25]: echecs.append(f"a11y : {x['page']} [{x['ecran']}] {x['r']} (WCAG {x['c']}) {x['s']} {x['d']}")
    if len(E) > 25: echecs.append(f"a11y : … et {len(E) - 25} autre(s) erreur(s) : {DOSSIER}/a11y.md")
    errs.extend(a.erreurs_js[:5])
    if not dossier and pages is None: autotest(p, echecs)
    return E, Av


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Audit d'accessibilité (WCAG 2.1 AA) de lmsdigital.ca, des pages du Worker ou d'un site client.")
    ap.add_argument("--pages", help="pages séparées par des virgules (ex. : soumission/,guides/,w:questionnaire)")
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
