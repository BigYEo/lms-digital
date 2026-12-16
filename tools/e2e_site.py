# Parcours réel du configurateur dans un navigateur : site local, serveur simulé, charges utiles capturées dans /tmp/e2e
# Utilisation : python3 -m http.server 8765 (à la racine du dépôt), puis python3 tools/e2e_site.py, puis E2E_DIR=/tmp/e2e node worker/test.mjs
import json, re, sys
from playwright.sync_api import sync_playwright
BASE = "http://127.0.0.1:8765/index.html"
captures, errs = [], []

def api(route, req):
    h = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json"}
    if req.method == "OPTIONS": return route.fulfill(status=204, headers=h, body="")
    d = json.loads(req.post_data); captures.append(d)
    kit = d["projet"]["depart"] == "marque" and (d["projet"].get("marque") or {}).get("forfait") == "kit"
    corps = {"ok": True, "ref": d["projet"]["ref"]}
    if kit: corps["soumission"] = "https://api.lmsdigital.ca/s/" + "a1" * 20
    route.fulfill(status=201, headers=h, body=json.dumps(corps))

def routeur(route):
    u = route.request.url
    if u.startswith("http://127.0.0.1"): return route.continue_()
    if u.startswith("https://api.lmsdigital.ca/demande"): return api(route, route.request)
    if "rdap" in u: return route.fulfill(status=404, headers={"Access-Control-Allow-Origin": "*"}, body="")
    return route.abort()

def parcours(b, nom, vw, etapes):
    pg = b.new_page(viewport={"width": vw, "height": 900})
    pg.on("pageerror", lambda e: errs.append(f"{nom}: {e}"))
    pg.on("console", lambda m: m.type == "error" and "net::ERR_FAILED" not in m.text and errs.append(f"{nom} console: {m.text[:200]}"))
    pg.route("**/*", routeur)
    pg.goto(BASE); pg.wait_for_timeout(800)
    pg.evaluate("localStorage.clear()"); pg.reload(); pg.wait_for_timeout(800)
    pg.locator("#demarrer").scroll_into_view_if_needed()
    etapes(pg)
    pg.wait_for_timeout(800)
    done = pg.locator("#cfgDone")
    texte = done.inner_text() if done.is_visible() else "(écran de fin absent) " + pg.locator("#cfgErr").inner_text()
    lien = pg.locator("#cfgDone a.btn").first.get_attribute("href") if pg.locator("#cfgDone a.btn").count() else None
    debord = pg.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
    done.screenshot(path=f"/tmp/e2e/{nom}.png") if done.is_visible() else pg.screenshot(path=f"/tmp/e2e/{nom}.png")
    print(f"--- {nom} ({vw}px) : débordement horizontal={debord}\n{texte.strip()[:400]}\nlien : {lien}")
    pg.close()

def suivant(pg): pg.click("#cfgNext"); pg.wait_for_timeout(350)
def coords(pg, ent, contact):
    pg.fill("#cfgForm input[name=entreprise]", ent); pg.fill("#cfgForm input[name=nom]", "Test Claude"); pg.fill("#cfgForm input[name=contact]", contact)

def site(pg):
    pg.click('#cfgTpls .tc[data-id="toiture-soumission"]'); pg.wait_for_timeout(300); suivant(pg)
    pg.click('#cfgOpts [data-o="page"]'); suivant(pg)
    pg.fill("#cfgDomIn", "toituresgagnontest"); pg.wait_for_timeout(1500); suivant(pg)
    suivant(pg)
    coords(pg, "Toitures Test inc.", "test@exemple.ca"); suivant(pg)

def kit(pg):
    pg.click('#cfgTpls .tc[data-id="marque"]'); pg.wait_for_timeout(300)
    for _ in range(4):
        if pg.locator("#cfgForm input[name=entreprise]").is_visible(): break
        suivant(pg)
    coords(pg, "Polaire Test", "819 555-0100"); suivant(pg)

with sync_playwright() as p:
    b = p.chromium.launch()
    parcours(b, "site-bureau", 1280, site)
    parcours(b, "kit-bureau", 1280, kit)
    parcours(b, "site-cell", 390, site)
    parcours(b, "kit-cell", 390, kit)
    b.close()
for i, d in enumerate(captures): json.dump(d, open(f"/tmp/e2e/charge-{i}.json", "w"), ensure_ascii=False)
print("charges capturées :", len(captures), "| erreurs :", errs[:5])
