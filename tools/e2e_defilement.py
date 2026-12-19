# Position de défilement (nav.js › defilement) : rechargement, retour, nouvelle visite, dans un vrai navigateur.
# Lancé par tools/e2e_site.py (E2E_DEFILEMENT=0 pour sauter) ou seul : python3 tools/e2e_defilement.py (même E2E_PORT, E2E_DIR).
# Cellulaire façon iPhone (390 × 844) et Android (412 × 915), ordinateur (1280 × 800). Vérifié :
#  1. rechargement au milieu ou au bas de chaque page : même position (± 4 px), même titre à l'écran, et aucune image affichée
#     ailleurs qu'à cette position pendant le rechargement (pas de saut, pas de défilement depuis le haut) ;
#  2. page devenue plus courte, position notée au-delà de la page, autre adresse : en haut, proprement ;
#  3. lien vers une autre page (ou vers la page courante) : en haut ; lien avec ancre : à l'ancre, sans défiler depuis le haut ;
#  4. retour : position d'avant, sans cache (rétablie par nav.js) et avec le cache (bfcache, rien ne l'empêche) ; ancre de la page puis retour ;
#  5. /soumission/ à l'étape 2, plus bas dans la page : rechargement à la même étape et à la même place ;
#  6. liens d'aperçu (/sites/ et /boutique/ avec ?nom=&modele=&ville=), fiche de /sites/ choisie, questions ouvertes : idem ;
#  7. mouvement réduit ; pages légales (sans script) : le navigateur rétablit lui-même, sans défilement doux.
# Captures avant / après dans E2E_DIR (defilement-*.png).
import os, re, sys, time
from urllib.parse import urlencode
from playwright.sync_api import sync_playwright

PORT = os.environ.get("E2E_PORT", "8765")
DOSSIER = os.environ.get("E2E_DIR", "/tmp/e2e")
BASE = f"http://127.0.0.1:{PORT}/"
IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
APPAREILS = {
    "iphone": dict(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=3, user_agent=IPHONE),
    "android": dict(viewport={"width": 412, "height": 915}, is_mobile=True, has_touch=True, device_scale_factor=2.625, user_agent=ANDROID),
    "bureau": dict(viewport={"width": 1280, "height": 800}),
}
APERCU = "sites/?" + urlencode({"nom": "Rénovations L'Écuyer", "modele": "finition-vente", "ville": "Aylmer"})
APERCU_B = "boutique/?" + urlencode({"nom": "Poterie Test", "modele": "boutique-locale", "ville": "Chelsea"})
TOUTES = ["", "sites/", "boutique/", "marque/", "mise-en-ligne/", "forfaits/", "realisations/", "soumission/", "faq/", "guides/",
          "guides/loi-25-site-web/", "guides/prix-site-web-gatineau/", APERCU, APERCU_B]
PAGES = {"iphone": TOUTES, "android": ["", "sites/", "boutique/", "soumission/", "faq/", APERCU],
         "bureau": ["", "sites/", "boutique/", "marque/", "soumission/", "faq/", "guides/loi-25-site-web/", APERCU, APERCU_B]}
TOL = 4          # px : position rétablie
TOL_IMAGE = 12   # px : place de la sonde dans les images affichées pendant le rechargement (une police qui arrive décale un peu le texte)

# Pendant le rechargement, après chaque image affichée (rAF puis tâche suivante, corrections de la page comprises) : position,
# classe « rt » (page encore invisible) et place à l'écran de la sonde (l'élément du milieu de l'écran avant le rechargement,
# position de mise en page, sans les animations d'apparition). Événements « lms:defil » (fin du rétablissement), pageshow.
INIT = """window.__F = []; window.__D = []; (() => { const t0 = performance.now();
  let S = null; try { S = JSON.parse(sessionStorage.getItem('__sonde') || 'null'); } catch (e) { /* rien */ }
  const haut = el => { let y = 0; for (let e = el; e; e = e.offsetParent) y += e.offsetTop; return y; };
  const mesure = () => { const h = document.documentElement, el = S && document.querySelector(S.sel);
    window.__F.push([Math.round(performance.now() - t0), Math.round(scrollY), h.classList.contains('rt'), el ? Math.round(haut(el) - scrollY) : null]); };
  const f = () => { setTimeout(mesure, 0); if (performance.now() - t0 < 3000) requestAnimationFrame(f); };
  requestAnimationFrame(f);
  document.addEventListener('lms:defil', e => window.__D.push(e.detail));
  addEventListener('pageshow', e => { window.__ps = (window.__ps || '') + (e.persisted ? 'P' : 'N'); }); })();"""
# sonde : un bloc du milieu de l'écran (pas un grand conteneur, hors aperçus et barres fixes), noté pour le rechargement qui suit
SONDE = """() => { const haut = el => { let y = 0; for (let e = el; e; e = e.offsetParent) y += e.offsetTop; return y; };
  const fige = el => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === 'sticky' || p === 'fixed') return true; } return false; };
  for (const fy of [.5, .4, .6, .3, .7, .45, .55, .35, .65]) {
    let e = document.elementFromPoint(innerWidth / 2, innerHeight * fy);
    while (e && (!(e instanceof HTMLElement) || getComputedStyle(e).display === 'inline')) e = e.parentElement;
    if (!e || e === document.body || e === document.documentElement || e.closest('.layer, dialog') || fige(e) || e.offsetHeight > innerHeight * .5) continue;
    const parts = []; let x = e;
    while (x && x !== document.body && !x.id) { const i = [...x.parentElement.children].filter(c => c.tagName === x.tagName).indexOf(x) + 1; parts.unshift(x.tagName.toLowerCase() + ':nth-of-type(' + i + ')'); x = x.parentElement; }
    const sel = (x && x.id ? '#' + CSS.escape(x.id) : 'body') + (parts.length ? ' > ' + parts.join(' > ') : '');
    if (document.querySelector(sel) !== e) continue;
    const s = { sel, top: haut(e) - scrollY }; sessionStorage.setItem('__sonde', JSON.stringify(s)); return s;
  }
  sessionStorage.removeItem('__sonde'); return null; }"""
# ce que le visiteur voit : position, et le dernier titre au-dessus du milieu de l'écran
ICI = """() => { let t = null; for (const h of document.querySelectorAll('main h1, main h2, main h3, footer h2')) {
  const r = h.getBoundingClientRect(); if (r.height && r.top <= innerHeight * .5) t = h.textContent.replace(/\\s+/g, ' ').trim().slice(0, 50); }
  return { y: Math.round(scrollY), t, max: Math.round(document.documentElement.scrollHeight - innerHeight), rt: document.documentElement.classList.contains('rt') }; }"""

def nom_page(path):
    return (path.split("?")[0].strip("/").replace("/", "-") or "accueil") + ("-lien" if "?" in path else "")

class Verif:
    def __init__(self, errs, echecs):
        self.errs, self.echecs, self.n = errs, echecs, 0
    def ok(self, cond, msg):
        self.n += 1
        if not cond: self.echecs.append("défilement : " + msg)
        return cond

def routeur(route):
    return route.continue_() if route.request.url.startswith("http://127.0.0.1") else route.abort()

def contexte(b, app, V, **extra):
    ctx = b.new_context(**APPAREILS[app], **extra)
    ctx.add_init_script(INIT)
    ctx.route("**/*", routeur)
    def page():
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: V.errs.append(f"défilement {app}: {e}"))
        pg.on("console", lambda m: m.type == "error" and "net::ERR_FAILED" not in m.text and "404 (Not Found)" not in m.text and V.errs.append(f"défilement {app} console: {m.text[:200]}"))
        return pg
    return ctx, page

def attendre(pg, ms=6000):
    """Attend la fin du rétablissement (événement lms:defil) ; None si rien n'a été rétabli."""
    t0 = time.time()
    while (time.time() - t0) * 1000 < ms:
        d = pg.evaluate("window.__D && window.__D.length ? window.__D[window.__D.length - 1] : null")
        if d: return d
        pg.wait_for_timeout(100)
    return None

def defiler(pg, frac):
    """Défile comme un visiteur (molette, par pas) jusqu'à la fraction voulue de la page, puis laisse nav.js noter la position."""
    cible = pg.evaluate(f"Math.round((document.documentElement.scrollHeight - innerHeight) * {frac})")
    for _ in range(40):
        reste = cible - pg.evaluate("scrollY")
        if abs(reste) < 2: break
        pg.mouse.wheel(0, max(-1200, min(1200, reste))); pg.wait_for_timeout(60)
    pg.wait_for_timeout(700)
    return pg.evaluate(ICI)

def recharger(pg, sonde=True):
    S = pg.evaluate(SONDE) if sonde else None
    pg.reload(); d = attendre(pg); pg.wait_for_timeout(200)
    F = pg.evaluate("window.__F"); pg.evaluate("sessionStorage.removeItem('__sonde')")
    return d, pg.evaluate(ICI), (F, S)

def images_hors_place(FS, y0=None):
    """Images affichées (page visible) où le contenu du milieu de l'écran n'est pas à sa place d'avant le rechargement."""
    F, S = FS
    if S: return [x for x in F if not x[2] and x[3] is not None and abs(x[3] - S["top"]) > TOL_IMAGE]
    return [x for x in F if not x[2] and y0 is not None and abs(x[1] - y0) > TOL_IMAGE]

# 1. rechargement sur chaque page
def rechargements(b, V, app):
    ctx, page = contexte(b, app, V)
    pg = page()
    for i, path in enumerate(PAGES[app]):
        pg.goto(BASE + path); pg.wait_for_timeout(900)
        for frac in ((.5, 1.0) if path in ("", "faq/", "soumission/") or i % 4 == 0 else (.55,)):
            avant = defiler(pg, frac)
            if frac == .5 or frac == .55: pg.screenshot(path=f"{DOSSIER}/defilement-{app}-{nom_page(path)}-avant.png")
            d, apres, F = recharger(pg)
            if frac == .5 or frac == .55: pg.screenshot(path=f"{DOSSIER}/defilement-{app}-{nom_page(path)}-apres.png")
            hp = images_hors_place(F, avant["y"])
            V.ok(d and d.get("etat") == "retablie" and abs(apres["y"] - avant["y"]) <= TOL and apres["t"] == avant["t"] and not apres["rt"],
                 f"{app} /{path} ({int(frac * 100)} %) : avant y={avant['y']} « {avant['t']} », après y={apres['y']} « {apres['t']} » ({d})")
            V.ok(not hp, f"{app} /{path} ({int(frac * 100)} %) : images affichées hors de la position pendant le rechargement : {hp[:4]}")
            print(f"--- défilement {app:7} /{path[:44]:44} {int(frac * 100):3} % : y {avant['y']} → {apres['y']} « {apres['t']} » · images visibles hors place : {len(hp)}")
    ctx.close()

# 2. impossible à rétablir : en haut, proprement
def impossibles(b, V):
    ctx, page = contexte(b, "iphone", V)
    pg = page()
    # page devenue plus courte (contenu retiré au rechargement)
    url = BASE + "guides/loi-25-site-web/"
    pg.goto(url); pg.wait_for_timeout(800); avant = defiler(pg, .8)
    def courte(route):
        r = route.fetch(); html = r.text()
        html = re.sub(r"(<main[^>]*>).*?(</main>)", r"\1<h1>Page raccourcie</h1><p>Le contenu a changé.</p>\2", html, flags=re.S)
        route.fulfill(response=r, body=html)
    pg.route(url, courte)
    d, apres, (F, _) = recharger(pg, sonde=False)
    vus = [x for x in F if not x[2]]
    V.ok(apres["y"] == 0 and d and d["etat"] == "haut" and all(x[1] == 0 for x in vus), f"page plus courte : y={apres['y']} ({d}), images visibles {vus[:3]}")
    pg.unroute(url)
    print(f"--- défilement page plus courte : y {avant['y']} → {apres['y']} ({d and d['etat']})")
    # position notée au-delà de la page (sans repère) : en haut
    # position notée au-delà de la page (sans repère) : en haut
    pg.goto(BASE + "forfaits/"); pg.wait_for_timeout(700); defiler(pg, .6)
    d, apres, _ = recharger_altere(pg, {"y": 999999, "a": []})
    V.ok(apres["y"] == 0 and d and d["etat"] == "haut", f"position au-delà de la page : y={apres['y']} ({d})")
    # position notée pour d'autres paramètres que ceux de l'adresse : en haut
    pg.goto(BASE + APERCU); pg.wait_for_timeout(800); defiler(pg, .5)
    d, apres, _ = recharger_altere(pg, {"p": "/sites/?nom=Autre+Entreprise"})
    V.ok(apres["y"] == 0 and d is None and not apres["rt"], f"autre adresse : y={apres['y']} ({d})")
    # nouvelle visite de la même page avec d'autres paramètres : en haut
    defiler(pg, .5); pg.goto(BASE + "sites/?" + urlencode({"nom": "Autre Entreprise", "modele": "toiture-soumission"})); pg.wait_for_timeout(1200)
    V.ok(pg.evaluate("scrollY") == 0, f"autres paramètres, nouvelle visite : y={pg.evaluate('scrollY')}")
    print(f"--- défilement position au-delà de la page, autre adresse, autres paramètres : en haut")
    ctx.close()

def recharger_altere(pg, champs):
    """Recharge après avoir modifié la position notée de l'entrée (la page la note de nouveau en partant : on remet la nôtre après)."""
    pg.evaluate("""(champs) => { const o = JSON.parse(sessionStorage.getItem('lms-defil')); Object.assign(o[history.state.lmsDefil], champs);
      const s = JSON.stringify(o), remettre = () => sessionStorage.setItem('lms-defil', s);
      addEventListener('pagehide', remettre); document.addEventListener('visibilitychange', remettre); }""", champs)
    return recharger(pg)

# 3. nouvelle visite, lien vers une autre page, ancre
def navigations(b, V):
    for app in ("iphone", "bureau"):
        ctx, page = contexte(b, app, V)
        pg = page()
        pg.goto(BASE + "sites/"); pg.wait_for_timeout(800); defiler(pg, .6)
        with pg.expect_navigation(): pg.evaluate("document.querySelector('footer a[href$=\\'faq/\\']').click()")
        pg.wait_for_timeout(1200); ici = pg.evaluate(ICI)
        V.ok(ici["y"] == 0 and not pg.evaluate("window.__D.length"), f"{app} lien vers /faq/ : y={ici['y']}")
        # lien vers la page courante (même adresse) : nouvelle entrée, en haut
        defiler(pg, .5)
        with pg.expect_navigation(): pg.evaluate("location.href = location.pathname")
        pg.wait_for_timeout(1200); ici2 = pg.evaluate(ICI)
        V.ok(ici2["y"] == 0, f"{app} lien vers la même page : y={ici2['y']}")
        # nouvelle visite avec une ancre : à l'ancre, sans défiler depuis le haut
        for path, sel in (("soumission/#prix", "#prix"), ("guides/loi-25-site-web/#temoins", "#temoins")):
            pg.goto(BASE + path, wait_until="commit"); serie = []
            for _ in range(14):
                pg.wait_for_timeout(100)
                try: serie.append(pg.evaluate(f"[Math.round(scrollY), Math.round(document.querySelector('{sel}').getBoundingClientRect().top)]"))
                except Exception: pass
            pg.wait_for_timeout(600)
            top = pg.evaluate(f"Math.round(document.querySelector('{sel}').getBoundingClientRect().top)")
            pad = 92 if app == "bureau" else 16
            fin = pg.evaluate("Math.round(scrollY)")
            # pas de défilement doux : aucune position intermédiaire entre le haut et l'ancre
            entre = [s for s in serie if 200 < s[0] < fin - 200]
            V.ok(abs(top - pad) <= 30 and not entre, f"{app} /{path} : ancre à {top} px du haut (attendu ≈ {pad}), positions intermédiaires {entre[:3]}")
            print(f"--- défilement {app} nouvelle visite /{path} : ancre à {top} px · {len(entre)} position(s) intermédiaire(s)")
        ctx.close()

# 4. retour : sans cache (nav.js rétablit) et avec le cache (bfcache) ; ancre de la page puis retour
def retours(b, V):
    ctx, page = contexte(b, "iphone", V)
    pg = page()
    pg.goto(BASE + "guides/loi-25-site-web/"); pg.wait_for_timeout(800); avant = defiler(pg, .6)
    with pg.expect_navigation(): pg.evaluate("document.querySelector('.pg-fil a[href$=\\'guides/\\']').click()")
    pg.wait_for_timeout(900)
    V.ok(pg.evaluate("scrollY") == 0, "retour : la page suivante n'est pas en haut")
    pg.go_back(); d = attendre(pg); apres = pg.evaluate(ICI)
    V.ok(d and d["etat"] == "retablie" and abs(apres["y"] - avant["y"]) <= TOL and apres["t"] == avant["t"], f"retour sans cache : y {avant['y']} → {apres['y']} « {apres['t']} » ({d})")
    pg.go_forward(); pg.wait_for_timeout(1200)
    V.ok(pg.evaluate("scrollY") == 0, f"avance : /guides/ pas en haut ({pg.evaluate('scrollY')})")
    print(f"--- défilement retour sans cache : y {avant['y']} → {apres['y']} « {apres['t']} »")
    # ancre de la page (sommaire), puis retour : la position d'avant le clic
    pg.goto(BASE + "guides/loi-25-site-web/"); pg.wait_for_timeout(800); avant = defiler(pg, .05)
    lien = pg.locator("main a[href='#temoins']").first
    lien.scroll_into_view_if_needed(); pg.wait_for_timeout(400); avant = pg.evaluate(ICI)
    lien.click(); pg.wait_for_timeout(1200); ancre = pg.evaluate(ICI)
    pg.go_back(); pg.wait_for_timeout(800); apres = pg.evaluate(ICI)
    V.ok(ancre["y"] != avant["y"] and abs(apres["y"] - avant["y"]) <= TOL, f"ancre puis retour : avant {avant['y']}, ancre {ancre['y']}, après retour {apres['y']}")
    pg.go_forward(); pg.wait_for_timeout(800); ap2 = pg.evaluate(ICI)
    V.ok(abs(ap2["y"] - ancre["y"]) <= TOL, f"ancre, retour puis avance : {ancre['y']} → {ap2['y']}")
    pg.reload(); attendre(pg); ap3 = pg.evaluate(ICI)
    V.ok(abs(ap3["y"] - ancre["y"]) <= TOL, f"ancre puis rechargement : {ancre['y']} → {ap3['y']}")
    print(f"--- défilement ancre de la page : {avant['y']} → {ancre['y']} → retour {apres['y']} → avance {ap2['y']} → rechargement {ap3['y']}")
    ctx.close()

# avec le cache (Chromium complet, cache des pages précédentes actif) : la page revient telle quelle, rien ne l'en empêche
def bfcache(b_cache, V):
    for app in ("iphone", "bureau"):
        ctx, page = contexte(b_cache, app, V)
        pg = page()
        cdp = ctx.new_cdp_session(pg); cdp.send("Page.enable"); raisons = []
        cdp.on("Page.backForwardCacheNotUsed", lambda e: raisons.append([x.get("reason") for x in e.get("notRestoredExplanations", [])]))
        for path in ("soumission/", APERCU, "faq/"):
            pg.goto(BASE + path); pg.wait_for_timeout(900); avant = defiler(pg, .5)
            pg.goto(BASE + "forfaits/"); pg.wait_for_timeout(600)
            pg.go_back(wait_until="commit"); pg.wait_for_timeout(1000); apres = pg.evaluate(ICI)
            ps = pg.evaluate("window.__ps || ''")
            V.ok(ps.endswith("P") and not raisons and abs(apres["y"] - avant["y"]) <= TOL, f"{app} bfcache /{path} : pageshow {ps}, raisons {raisons}, y {avant['y']} → {apres['y']}")
            print(f"--- défilement {app} retour avec le cache /{path[:40]} : pageshow {ps[-1:]} · y {avant['y']} → {apres['y']} · empêchements {raisons or 'aucun'}")
            raisons.clear()
        ctx.close()

# 5. /soumission/ : deuxième question de l'assistant, plus bas dans la page, rechargement
# (19 déc. 2026 : réécrit pour l'assistant guidé ; même vérification qu'avec le configurateur : la question en cours et la position
# de lecture tiennent au rechargement, et seule une réponse du visiteur ramène la question suivante à l'écran.)
def soumission(b, V):
    for app in ("iphone", "bureau"):
        ctx, page = contexte(b, app, V)
        pg = page()
        pg.goto(BASE + "soumission/"); pg.evaluate("localStorage.clear(); sessionStorage.clear()"); pg.reload(); pg.wait_for_timeout(800)
        pg.locator("#assistant").scroll_into_view_if_needed()
        pg.click('#asQ [data-q="metier"][data-v="toiture-soumission"]'); pg.wait_for_timeout(1200)
        etape = pg.locator("#asQ h2").inner_text()
        pg.mouse.wheel(0, 700); pg.wait_for_timeout(900)
        avant = pg.evaluate(ICI)
        pg.screenshot(path=f"{DOSSIER}/defilement-{app}-soumission-etape2-avant.png")
        d, apres, F = recharger(pg)
        pg.screenshot(path=f"{DOSSIER}/defilement-{app}-soumission-etape2-apres.png")
        e2 = pg.locator("#asQ h2").inner_text(); hp = images_hors_place(F, avant["y"])
        V.ok("Que doit faire votre site" in etape and e2 == etape and d and d["etat"] == "retablie" and abs(apres["y"] - avant["y"]) <= TOL and apres["t"] == avant["t"] and not hp,
             f"{app} /soumission/ question 2 : {etape} → {e2}, y {avant['y']} → {apres['y']} « {avant['t']} » → « {apres['t']} », images hors place {hp[:3]}")
        print(f"--- défilement {app} /soumission/ « {e2} » : y {avant['y']} → {apres['y']} « {apres['t']} »")
        # une réponse du visiteur (ici au clavier, la question étant sortie de l'écran) ramène la question suivante à l'écran (seulement elle)
        pg.evaluate("document.querySelector('#asQ [data-q=\"besoin\"][data-v=\"soumissions\"]').click()"); pg.wait_for_timeout(1200)
        top = pg.evaluate("Math.round(document.querySelector('#asQ').getBoundingClientRect().top)"); h = pg.evaluate("innerHeight")
        V.ok("logo" in pg.locator("#asQ h2").inner_text() and -10 < top < h * .62, f"{app} /soumission/ : une réponse ne ramène plus la question suivante à l'écran ({top} px sur {h})")
        ctx.close()

# 6. fiche de /sites/ choisie, questions ouvertes, mouvement réduit
def details(b, V):
    ctx, page = contexte(b, "iphone", V)
    pg = page()
    pg.goto(BASE + "sites/"); pg.evaluate("sessionStorage.clear()"); pg.reload(); pg.wait_for_timeout(800)
    pg.locator('.show-rail a[data-id="resto-reservation"]').click(); pg.wait_for_timeout(500)
    pg.locator("#t-resto-reservation .chap-mob").scroll_into_view_if_needed(); pg.mouse.wheel(0, 200); pg.wait_for_timeout(900)
    avant = pg.evaluate(ICI)
    d, apres, _ = recharger(pg)
    V.ok(pg.locator("#t-resto-reservation").is_visible() and abs(apres["y"] - avant["y"]) <= TOL and apres["t"] == avant["t"],
         f"/sites/ fiche Restaurant : visible={pg.locator('#t-resto-reservation').is_visible()}, y {avant['y']} → {apres['y']} « {apres['t']} »")
    print(f"--- défilement /sites/ fiche choisie : y {avant['y']} → {apres['y']} « {apres['t']} »")
    pg.goto(BASE + "faq/"); pg.wait_for_timeout(800)
    q = pg.locator("main details").nth(6); q.locator("summary").click(); pg.wait_for_timeout(300)
    q.scroll_into_view_if_needed(); pg.mouse.wheel(0, 120); pg.wait_for_timeout(900)
    avant = pg.evaluate(ICI)
    d, apres, _ = recharger(pg)
    V.ok(pg.evaluate("document.querySelectorAll('main details')[6].open") and abs(apres["y"] - avant["y"]) <= TOL,
         f"/faq/ question ouverte : ouverte={pg.evaluate('document.querySelectorAll(`main details`)[6].open')}, y {avant['y']} → {apres['y']}")
    print(f"--- défilement /faq/ question ouverte : y {avant['y']} → {apres['y']}")
    ctx.close()
    ctx, page = contexte(b, "iphone", V, reduced_motion="reduce")
    pg = page()
    for path in ("soumission/", "guides/prix-site-web-gatineau/"):
        pg.goto(BASE + path); pg.wait_for_timeout(800); avant = defiler(pg, .6)
        d, apres, F = recharger(pg); hp = images_hors_place(F, avant["y"])
        V.ok(abs(apres["y"] - avant["y"]) <= TOL and not hp and pg.evaluate("document.documentElement.classList.contains('rm')"), f"mouvement réduit /{path} : y {avant['y']} → {apres['y']}, images hors place {hp[:3]}")
        print(f"--- défilement mouvement réduit /{path} : y {avant['y']} → {apres['y']}")
    ctx.close()

# 7. pages légales : aucun script de page, le navigateur rétablit lui-même (et sans défilement doux)
def legales(b, V):
    for app in ("iphone", "bureau"):
        ctx, page = contexte(b, app, V)
        pg = page()
        pg.goto(BASE + "confidentialite.html"); pg.wait_for_timeout(600); avant = defiler(pg, .5)
        S = pg.evaluate(SONDE); pg.reload(); pg.wait_for_timeout(1500); apres = pg.evaluate(ICI)
        hp = images_hors_place((pg.evaluate("window.__F"), S))
        V.ok(abs(apres["y"] - avant["y"]) <= TOL and not hp and not apres["rt"], f"{app} page légale : y {avant['y']} → {apres['y']}, images hors place {hp[:3]}")
        print(f"--- défilement {app} page légale (navigateur) : y {avant['y']} → {apres['y']}")
        ctx.close()

def verifier(p, errs, echecs):
    V = Verif(errs, echecs)
    os.makedirs(DOSSIER, exist_ok=True)
    b = p.chromium.launch()
    for app in ("iphone", "android", "bureau"): rechargements(b, V, app)
    impossibles(b, V); navigations(b, V); retours(b, V); soumission(b, V); details(b, V); legales(b, V)
    # cache des pages précédentes : Chromium complet (le navigateur sans tête de Playwright le désactive)
    try: bc = p.chromium.launch(channel="chromium", ignore_default_args=["--disable-back-forward-cache"])
    except Exception as e: bc = None; V.ok(False, "bfcache pas vérifié (Chromium complet absent) : " + str(e)[:120])
    if bc: bfcache(bc, V); bc.close()
    b.close()
    print(f"--- défilement : {V.n} vérifications, {sum(1 for x in echecs if x.startswith('défilement'))} échec(s)")

if __name__ == "__main__":
    errs, echecs = [], []
    with sync_playwright() as p: verifier(p, errs, echecs)
    print("erreurs :", errs[:5], "| échecs :", echecs)
    sys.exit(1 if errs or echecs else 0)
