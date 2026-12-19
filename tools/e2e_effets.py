# Effets d'interface (assets/js/effets.js, assets/css/effets.css), dans un vrai navigateur.
# Lancé par tools/e2e_site.py (E2E_EFFETS=0 pour sauter) ou seul : python3 tools/e2e_effets.py (mêmes E2E_PORT, E2E_DIR).
# Vérifié :
#  1. « Retour en haut » : vrai bouton nommé, caché en haut (ni visible ni atteignable au Tab), montré après 1,5 écran, cible de
#     44 px et plus, en bas à droite sur ordinateur, au-dessus de la barre du bas au cellulaire sans la recouvrir ; au clavier :
#     ramène en haut et le focus au début de la page ; mouvement réduit : instantané ; caché sur /soumission/ pendant l'assistant
#     et quand le clavier de l'écran est ouvert ; pages légales (sans script) : lien vers le haut ;
#  2. rien ne reste invisible : aucune apparition au-dessus de la ligne de flottaison, tout est visible après un saut au bas de
#     la page, sans IntersectionObserver (repli après 1,5 s), sans JavaScript, en mouvement réduit et à l'impression ;
#  3. cartes inclinées : au survol à la souris seulement, 6° au plus, retour à plat, jamais sur /soumission/ ni en mouvement réduit ;
#  4. défilement doux : clic sur un lien d'ancre de la page seulement, jamais en mouvement réduit ;
#  5. sommaire collant (« Sur cette page ») : grand écran seulement (guides, FAQ, pages légales), section à l'écran marquée.
# Captures effets-*.png dans E2E_DIR.
import math, os, re, sys
from playwright.sync_api import sync_playwright

PORT = os.environ.get("E2E_PORT", "8765")
DOSSIER = os.environ.get("E2E_DIR", "/tmp/e2e")
BASE = f"http://127.0.0.1:{PORT}/"
PAGES_RV = ["sites/", "boutique/", "forfaits/", "mise-en-ligne/", "apres-la-mise-en-ligne/", "infolettre/", "guides/",
            "guides/loi-25-site-web/", "faq/", "realisations/"]
CELL = dict(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
BUREAU = dict(viewport={"width": 1440, "height": 900})

class Verif:
    def __init__(s, errs, echecs): s.errs, s.echecs, s.n = errs, echecs, 0
    def ok(s, c, msg):
        s.n += 1
        if not c: s.echecs.append("effets : " + msg); print("  ✗ effets :", msg)

def bloquer(route):     # hôtes externes (photos, statistiques) : jamais dans ces vérifications
    u = route.request.url
    return route.continue_() if u.startswith("http://127.0.0.1") else route.abort()

def contexte(b, V, appareil, **extra):
    ctx = b.new_context(**appareil, **extra)
    ctx.route("**/*", bloquer)
    def page():
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: V.errs.append(f"effets : erreur JS {e}"))
        return pg
    return ctx, page

ETAT = """() => { const b = document.querySelector('.ef-haut'); if (!b) return null; const r = b.getBoundingClientRect(), s = getComputedStyle(b);
  return { tag: b.tagName, nom: b.getAttribute('aria-label') || b.textContent.trim(), vu: s.visibility === 'visible' && parseFloat(s.opacity) > .9,
    w: r.width, h: r.height, x: r.right, y: r.bottom, top: r.top, left: r.left, iw: innerWidth, ih: innerHeight }; }"""
DOCK = "(() => { const d = document.querySelector('.pg-dock'); if (!d || getComputedStyle(d).display === 'none') return null; const r = d.getBoundingClientRect(); return { top: r.top, left: r.left, right: r.right }; })()"
# blocs d'apparition encore cachés à l'écran ou au-dessus (ce qui ne doit jamais arriver après le repli)
CACHES = """() => [...document.querySelectorAll('.ef-rv:not(.ef-in)')].filter(e => e.getBoundingClientRect().top < innerHeight)
  .map(e => (e.className + ' ' + e.textContent.trim().slice(0, 40)).replace(/\\s+/g, ' '))"""
OPAQUES = """() => [...document.querySelectorAll('main *')].filter(e => { const r = e.getBoundingClientRect();
  return r.height > 0 && r.top < innerHeight && r.bottom > 0 && e.closest('.ef-rv') && parseFloat(getComputedStyle(e.closest('.ef-rv')).opacity) < .05; }).length"""

# 1. « Retour en haut »
def bouton(b, V):
    for nom, app in (("bureau", BUREAU), ("cell", CELL)):
        ctx, page = contexte(b, V, app)
        pg = page()
        pg.goto(BASE + "faq/"); pg.wait_for_timeout(700)
        e = pg.evaluate(ETAT)
        V.ok(e and e["tag"] == "BUTTON" and e["nom"] == "Retour en haut", f"{nom} : bouton « Retour en haut » absent ou mal nommé ({e})")
        V.ok(e and not e["vu"], f"{nom} : bouton visible en haut de la page")
        # caché : jamais atteint au Tab (visibility: hidden)
        V.ok(pg.evaluate("(() => { const b = document.querySelector('.ef-haut'); b.focus(); return document.activeElement !== b; })()"), f"{nom} : bouton caché mais focalisable")
        pg.evaluate("scrollTo(0, innerHeight * 1.2)"); pg.wait_for_timeout(500)
        V.ok(not pg.evaluate(ETAT)["vu"], f"{nom} : bouton déjà montré à 1,2 écran")
        pg.evaluate("scrollTo(0, innerHeight * 2)"); pg.wait_for_timeout(600)
        e = pg.evaluate(ETAT)
        V.ok(e["vu"], f"{nom} : bouton pas montré après 2 écrans")
        V.ok(e["w"] >= 44 and e["h"] >= 44, f"{nom} : cible de {e['w']} × {e['h']} px (44 px au moins)")
        V.ok(e["x"] <= e["iw"] and e["x"] > e["iw"] - 80 and e["y"] <= e["ih"], f"{nom} : bouton pas en bas à droite ({e})")
        d = pg.evaluate(DOCK)
        if nom == "cell":
            V.ok(d is not None and e["y"] <= d["top"] - 4, f"cell : bouton sur la barre du bas (bas {e['y']}, barre {d})")
            cta = pg.evaluate("(() => { const r = document.querySelector('.pg-dock-cta').getBoundingClientRect(); return { top: r.top, left: r.left }; })()")
            V.ok(e["y"] <= cta["top"], f"cell : bouton sur « Obtenir mon prix » ({e['y']} > {cta['top']})")
        else:
            V.ok(d is None, "bureau : barre du bas affichée")
            V.ok(e["left"] >= pg.evaluate("(() => { const w = document.querySelector('main .wrap'); return w.getBoundingClientRect().right - parseFloat(getComputedStyle(w).paddingRight); })()") - 1, f"bureau : bouton sur la colonne de contenu ({e['left']})")
        pg.screenshot(path=f"{DOSSIER}/effets-haut-{nom}.png")
        # clavier : Maj+Tab depuis le bas (dernier élément de la page), Entrée → en haut, focus au début de la page
        pg.evaluate("document.querySelector('.ef-haut').focus()")
        V.ok(pg.evaluate("document.activeElement.classList.contains('ef-haut')"), f"{nom} : bouton montré mais pas focalisable")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(1500)
        y, foc = pg.evaluate("[Math.round(scrollY), document.activeElement.className]")
        V.ok(y == 0 and "pg-logo" in foc, f"{nom} : après « Retour en haut » : y={y}, focus sur « {foc} »")
        pg.keyboard.press("Tab")
        t = pg.evaluate("(() => { const a = document.activeElement, r = a.getBoundingClientRect(); return [a !== document.body && !a.classList.contains('ef-haut') && r.top < innerHeight && scrollY < innerHeight, a.tagName + '.' + a.className]; })()")
        V.ok(t[0], f"{nom} : Tab après le retour ne reprend pas au début de la page ({t[1]})")
        if nom == "cell":
            # clavier de l'écran : un champ texte a le focus (infolettre du pied) → bouton caché
            pg.evaluate("scrollTo(0, document.documentElement.scrollHeight)"); pg.wait_for_timeout(500)
            V.ok(pg.evaluate(ETAT)["vu"], "cell : bouton pas montré au bas de la page")
            pg.focus("footer input[type=email]"); pg.wait_for_timeout(400)
            V.ok(not pg.evaluate(ETAT)["vu"], "cell : bouton montré pendant la saisie (clavier de l'écran ouvert)")
            pg.evaluate("document.activeElement.blur()"); pg.wait_for_timeout(400)
            V.ok(pg.evaluate(ETAT)["vu"], "cell : bouton pas revenu après la saisie")
        ctx.close()
    # mouvement réduit : retour instantané
    ctx, page = contexte(b, V, BUREAU, reduced_motion="reduce")
    pg = page(); pg.goto(BASE + "guides/loi-25-site-web/"); pg.wait_for_timeout(600)
    pg.evaluate("scrollTo(0, innerHeight * 3)"); pg.wait_for_timeout(400)
    y = pg.evaluate("new Promise(r => { document.querySelector('.ef-haut').click(); requestAnimationFrame(() => r(Math.round(scrollY))); })")
    V.ok(y == 0, f"mouvement réduit : retour en haut pas instantané (y={y} à l'image suivante)")
    ctx.close()
    # /soumission/ : caché tant que l'assistant est à l'écran
    ctx, page = contexte(b, V, CELL)
    pg = page(); pg.goto(BASE + "soumission/"); pg.wait_for_timeout(900)
    pg.evaluate("(() => { const a = document.querySelector('#assistant'); scrollTo(0, Math.max(innerHeight * 1.6, a.getBoundingClientRect().bottom + scrollY - innerHeight * .5)); })()"); pg.wait_for_timeout(600)
    dedans = pg.evaluate("(() => { const r = document.querySelector('#assistant').getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; })()")
    V.ok(dedans and not pg.evaluate(ETAT)["vu"], f"/soumission/ : bouton montré pendant l'assistant (assistant à l'écran : {dedans})")
    pg.evaluate("scrollTo(0, document.querySelector('#assistant').getBoundingClientRect().bottom + scrollY + innerHeight)"); pg.wait_for_timeout(600)
    V.ok(pg.evaluate(ETAT)["vu"], "/soumission/ : bouton pas montré sous l'assistant")
    ctx.close()
    # pages légales (aucun script) : lien vers le haut, caché en haut, montré plus bas
    for nom, app in (("bureau", BUREAU), ("cell", CELL)):
        ctx, page = contexte(b, V, app)
        pg = page(); pg.goto(BASE + "conditions.html"); pg.wait_for_timeout(600)
        e = pg.evaluate(ETAT)
        V.ok(e and e["tag"] == "A" and not e["vu"], f"{nom} page légale : lien vers le haut absent ou visible en haut ({e})")
        pg.evaluate("scrollTo(0, innerHeight * 3)"); pg.wait_for_timeout(400)
        e = pg.evaluate(ETAT)
        V.ok(e["vu"] and e["nom"] == "Retour en haut", f"{nom} page légale : lien pas montré plus bas ({e})")
        d = pg.evaluate(DOCK)
        if d: V.ok(e["y"] <= d["top"] - 4, f"{nom} page légale : lien sur la barre du bas")
        pg.click(".ef-haut"); pg.wait_for_timeout(1500)
        V.ok(pg.evaluate("scrollY") == 0, f"{nom} page légale : pas revenu en haut ({pg.evaluate('scrollY')})")
        ctx.close()
    print("--- effets : « Retour en haut » (ordinateur, cellulaire, clavier, mouvement réduit, /soumission/, clavier de l'écran, pages légales)")

# 2. rien ne reste invisible
def visibles(b, V):
    for nom, app in (("bureau", BUREAU), ("cell", CELL)):
        ctx, page = contexte(b, V, app)
        pg = page()
        for path in PAGES_RV:
            pg.goto(BASE + path); pg.wait_for_timeout(300)
            haut = pg.evaluate("[...document.querySelectorAll('.ef-rv')].filter(e => e.getBoundingClientRect().top < innerHeight).length")
            V.ok(haut == 0, f"{nom} /{path} : {haut} bloc(s) caché(s) au-dessus de la ligne de flottaison")
            # milieu, puis saut au bas : tout ce qui est à l'écran ou au-dessus est visible
            for f in (.5, 1):
                pg.evaluate(f"scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * {f})"); pg.wait_for_timeout(1700)
                c = pg.evaluate(CACHES); o = pg.evaluate(OPAQUES)
                V.ok(not c and not o, f"{nom} /{path} à {int(f * 100)} % : encore caché(s) {c[:3]} · {o} élément(s) invisibles à l'écran")
        ctx.close()
    # sans IntersectionObserver (ou s'il ne se déclenche jamais) : repli après 1,5 s, puis au défilement
    ctx, page = contexte(b, V, CELL)
    ctx.add_init_script("window.IntersectionObserver = class { constructor() {} observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };")
    pg = page()
    for path in ("apres-la-mise-en-ligne/", "guides/", "faq/"):
        pg.goto(BASE + path); pg.wait_for_timeout(300)
        n = pg.evaluate("document.querySelectorAll('.ef-rv').length")
        pg.evaluate("scrollTo(0, innerHeight * 1.5)"); pg.wait_for_timeout(1900)
        c = pg.evaluate(CACHES)
        V.ok(n > 0 and not c, f"observateur muet /{path} : {n} bloc(s) d'apparition, encore caché(s) {c[:3]}")
        pg.evaluate("scrollTo(0, document.documentElement.scrollHeight)"); pg.wait_for_timeout(900)
        V.ok(not pg.evaluate(CACHES), f"observateur muet /{path} : encore caché(s) au bas de la page")
    ctx.close()
    # sans JavaScript, en mouvement réduit, à l'impression : rien de caché
    for nom, extra in (("sans JavaScript", {"java_script_enabled": False}), ("mouvement réduit", {"reduced_motion": "reduce"})):
        ctx, page = contexte(b, V, BUREAU, **extra)
        pg = page()
        for path in ("apres-la-mise-en-ligne/", "faq/", "sites/"):
            pg.goto(BASE + path); pg.wait_for_timeout(400)
            n = pg.evaluate("document.querySelectorAll('.ef-rv').length") if extra.get("java_script_enabled", True) else 0
            pg.evaluate("scrollTo(0, document.documentElement.scrollHeight * .6)"); pg.wait_for_timeout(300)
            V.ok(n == 0 and not pg.evaluate(OPAQUES), f"{nom} /{path} : {n} bloc(s) d'apparition")
        ctx.close()
    ctx, page = contexte(b, V, BUREAU)
    pg = page(); pg.goto(BASE + "apres-la-mise-en-ligne/"); pg.wait_for_timeout(400)
    n = pg.evaluate("document.querySelectorAll('.ef-rv:not(.ef-in)').length")
    pg.emulate_media(media="print")
    o = pg.evaluate("[...document.querySelectorAll('.ef-rv')].filter(e => parseFloat(getComputedStyle(e).opacity) < 1).length")
    V.ok(n > 0 and o == 0, f"impression : {o} bloc(s) sur {n} encore transparent(s)")
    ctx.close()
    print("--- effets : rien ne reste invisible (ligne de flottaison, milieu et bas de " + str(len(PAGES_RV)) + " pages × 2 écrans, observateur muet, sans JavaScript, mouvement réduit, impression)")

def angle(m):
    v = [float(x) for x in re.findall(r"-?[\d.e-]+", m.split("(", 1)[1])] if m and m.startswith("matrix3d") else None
    return math.degrees(math.acos(max(-1, min(1, v[10])))) if v else 0.0

# 3. cartes inclinées
def inclinaison(b, V):
    def survol(pg, sel, i=0, fx=.95, fy=.05):
        el = pg.locator(sel).nth(i); el.scroll_into_view_if_needed(); pg.wait_for_timeout(1500)
        bb = el.bounding_box()
        pg.mouse.move(bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2)
        pg.mouse.move(bb["x"] + bb["width"] * fx, bb["y"] + bb["height"] * fy, steps=6); pg.wait_for_timeout(450)
        return pg.evaluate(f"getComputedStyle(document.querySelectorAll('{sel}')[{i}]).transform")
    ctx, page = contexte(b, V, BUREAU)
    pg = page(); pg.goto(BASE + "sites/"); pg.wait_for_timeout(600)
    bb0 = pg.locator(".pg-gammes .gamme").nth(1).bounding_box()
    m = survol(pg, ".pg-gammes .gamme", 1)
    a = angle(m)
    V.ok(1 < a <= 6.5, f"/sites/ gamme : inclinaison de {a:.1f}° au coin (attendu 1 à 6°)")
    pg.screenshot(path=f"{DOSSIER}/effets-inclinaison.png")
    pg.mouse.move(5, 5); pg.wait_for_timeout(900)
    V.ok(pg.evaluate("getComputedStyle(document.querySelectorAll('.pg-gammes .gamme')[1]).transform") == "none", "/sites/ gamme : pas revenue à plat")
    lay = pg.evaluate("(() => { const e = document.querySelectorAll('.pg-gammes .gamme')[1]; return [e.offsetLeft, e.offsetTop, e.offsetWidth, e.offsetHeight]; })()")
    V.ok(lay[2] == round(bb0["width"]) or abs(lay[2] - bb0["width"]) < 1.5, "/sites/ gamme : la mise en page a changé")
    # le clic passe toujours (lien de la carte)
    with pg.expect_navigation():
        survol(pg, ".pg-gammes .gamme", 0, .5, .9); pg.locator(".pg-gammes .gamme").nth(0).locator("a").first.click()
    V.ok("/soumission/" in pg.url, f"/sites/ gamme inclinée : le clic ne mène plus à /soumission/ ({pg.url})")
    # /soumission/ : jamais
    pg.goto(BASE + "soumission/"); pg.wait_for_timeout(800)
    V.ok(survol(pg, "#prix .gamme", 1) == "none", "/soumission/ : carte inclinée")
    pg.goto(BASE + "marque/"); pg.wait_for_timeout(1200)
    V.ok(1 < angle(survol(pg, ".stu-props > .lg", 1, .7, .3)) <= 6.5, "/marque/ : logo pas incliné")
    ctx.close()
    # mouvement réduit, écran tactile : jamais
    for nom, app, extra in (("mouvement réduit", BUREAU, {"reduced_motion": "reduce"}), ("tactile", CELL, {})):
        ctx, page = contexte(b, V, app, **extra)
        pg = page(); pg.goto(BASE + "sites/"); pg.wait_for_timeout(600)
        V.ok(survol(pg, ".pg-gammes .gamme", 0) == "none", f"{nom} : carte inclinée")
        ctx.close()
    print("--- effets : cartes inclinées (souris seulement, 6° au plus, retour à plat, clic intact, rien sur /soumission/ ni en mouvement réduit)")

# 4. défilement doux (lien d'ancre de la page) et 5. sommaire collant
def ancres(b, V):
    for nom, extra in (("normal", {}), ("mouvement réduit", {"reduced_motion": "reduce"})):
        ctx, page = contexte(b, V, BUREAU, **extra)
        pg = page(); pg.goto(BASE + "guides/loi-25-site-web/"); pg.wait_for_timeout(700)
        som = pg.locator(".ef-som")
        V.ok(som.count() == 1 and som.is_visible() and not pg.locator(".gd-tp .pg-sujets").is_visible(), f"{nom} guide : sommaire collant absent ou en double")
        V.ok(pg.evaluate("getComputedStyle(document.querySelector('.gd-cote')).position") == "sticky", "guide : colonne pas collante")
        serie = pg.evaluate("""() => new Promise(r => { const L = []; document.querySelector('.ef-som a[href="#formulaires"]').click();
          const t0 = performance.now(); const f = () => { L.push(Math.round(scrollY)); if (performance.now() - t0 < 1400) requestAnimationFrame(f); else r(L); }; requestAnimationFrame(f); })""")
        fin = serie[-1]; entre = [y for y in serie[:-1] if 100 < y < fin - 100]
        top = pg.evaluate("Math.round(document.getElementById('formulaires').getBoundingClientRect().top)")
        V.ok(80 <= top <= 130, f"{nom} : ancre à {top} px du haut (sous l'en-tête : 92 à 112 attendus)")
        if nom == "normal": V.ok(len(entre) >= 3, f"défilement doux absent au clic sur une ancre ({len(entre)} positions intermédiaires)")
        else: V.ok(not entre, f"mouvement réduit : défilement doux ({len(entre)} positions intermédiaires)")
        pg.wait_for_timeout(300)
        V.ok(pg.evaluate("document.querySelector('.ef-som a[aria-current]')?.getAttribute('href')") == "#formulaires", f"{nom} : section à l'écran pas marquée dans le sommaire")
        V.ok(not pg.evaluate("document.documentElement.classList.contains('ef-doux')"), f"{nom} : défilement doux resté actif après le saut")
        ctx.close()
    ctx, page = contexte(b, V, BUREAU)
    pg = page()
    pg.goto(BASE + "faq/"); pg.wait_for_timeout(600); pg.evaluate("scrollTo(0, 1600)"); pg.wait_for_timeout(400)
    r = pg.evaluate("(() => { const s = document.querySelector('.ef-som'); const b = s.getBoundingClientRect(); return [b.top, b.width, getComputedStyle(s).position, document.querySelector('.pg-faq-g').getBoundingClientRect().left - b.right]; })()")
    V.ok(r[2] == "sticky" and 80 <= r[0] <= 110 and r[3] > 20, f"FAQ : sommaire pas collé à gauche des questions ({r})")
    pg.screenshot(path=f"{DOSSIER}/effets-sommaire-faq.png")
    pg.goto(BASE + "conditions.html"); pg.wait_for_timeout(500); pg.evaluate("scrollTo(0, 3000)"); pg.wait_for_timeout(300)
    r = pg.evaluate("(() => { const b = document.querySelector('.lg-toc').getBoundingClientRect(), h = document.querySelector('.lg > h2').getBoundingClientRect(); return [Math.round(b.top), Math.round(h.left - b.right)]; })()")
    V.ok(80 <= r[0] <= 110 and r[1] > 20, f"conditions : table des matières pas collée dans la marge ({r})")
    pg.screenshot(path=f"{DOSSIER}/effets-sommaire-conditions.png")
    ctx.close()
    ctx, page = contexte(b, V, CELL)
    pg = page(); pg.goto(BASE + "guides/loi-25-site-web/"); pg.wait_for_timeout(500)
    V.ok(not pg.locator(".ef-som").is_visible() and pg.locator(".gd-tp .pg-sujets").is_visible(), "cellulaire : sommaire de la tête de page caché ou copie affichée")
    ctx.close()
    print("--- effets : défilement doux des ancres (et jamais en mouvement réduit), sommaire collant (guide, FAQ, conditions ; cellulaire : celui de la tête de page)")

def verifier(p, errs, echecs):
    V = Verif(errs, echecs)
    os.makedirs(DOSSIER, exist_ok=True)
    b = p.chromium.launch()
    bouton(b, V); visibles(b, V); inclinaison(b, V); ancres(b, V)
    b.close()
    print(f"--- effets : {V.n} vérifications, {sum(1 for x in echecs if x.startswith('effets'))} échec(s)")

if __name__ == "__main__":
    errs, echecs = [], []
    with sync_playwright() as p: verifier(p, errs, echecs)
    print("erreurs :", errs[:5], "| échecs :", echecs)
    sys.exit(1 if errs or echecs else 0)
