#!/usr/bin/env python3
"""Jour J : vérifications du lancement public de lmsdigital.ca (liste de vérification du lancement).

Le vrai data/catalogue.json n'est jamais modifié : le site est copié dans un dossier temporaire, son catalogue y reçoit
"indexable": true, puis tools/build.py y régénère les pages, sitemap.xml et robots.txt. On vérifie ensuite :
  1. Indexation : aucune balise noindex, robots.txt ouvert (sauf /src/ /tools/ /worker/ /data/), sitemap complet
     (adresses https absolues, lastmod valides).
  2. Chaque page : lang="fr-CA", titre, description, canonique, Open Graph et Twitter, JSON-LD valide, un seul h1,
     images avec texte alt, identifiants uniques ; titres, descriptions et canoniques uniques d'une page à l'autre.
  3. Liens internes : chaque lien, image, feuille de style, script et ancre mène à quelque chose (aucun 404 entre les pages).
  4. Prix : prix de lancement affichés jusqu'à solde.fin (inclus), puis prix réguliers partout le lendemain, comme le fait
     la tâche .github/workflows/prix-reguliers.yml (build.py avec la date du Québec ; LMS_DATE=AAAA-MM-JJ la simule)
     et, dans le navigateur, nav.js et site.js (horloge simulée) : aucun prix régulier annoncé ni pastille de rabais.
     Pendant le lancement, le prix régulier n'est jamais barré : il est annoncé comme prix futur, avec sa date
     (« Prix régulier à partir du 1er avril 2027 : 259 $ », élément .px-r ; tools/build.py › reg_ligne, site.js › regLigne).
  5. Avec --e2e : parcours réels du configurateur sur ordinateur et cellulaire (tools/e2e_site.py), sur la copie indexable.
  Enfin : pages, robots.txt et sitemap.xml du dépôt identiques à un nouveau build.py (rien d'oublié avant le commit),
  et le vrai catalogue inchangé.

Utilisation :
  python3 tools/jour_j.py                       vérifications 1 à 4 (sans navigateur si Playwright est absent)
  python3 tools/jour_j.py --e2e                 + parcours du configurateur (environ 1 min)
  python3 tools/jour_j.py --e2e --fiabilite     + test de fiabilité de l'envoi (environ 40 s de plus)
  python3 tools/jour_j.py --sur-place           vérifie les pages du dépôt telles quelles (après "indexable": true et build.py)
  python3 tools/jour_j.py --sans-navigateur     saute les vérifications dans le navigateur
  python3 tools/jour_j.py --garder              garde le dossier temporaire pour regarder les pages
Code de sortie : 0 si tout est ✓ (les avertissements « ! » ne bloquent pas), 1 sinon."""
import argparse, datetime, functools, hashlib, html, http.server, json, os, pathlib, re, shutil, socket, subprocess, sys, tempfile, threading
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit, unquote
from urllib.robotparser import RobotFileParser

ROOT = pathlib.Path(__file__).resolve().parent.parent
BASE = "https://lmsdigital.ca/"
HOTE = urlsplit(BASE).netloc
LANG = "fr-CA"
PRIVES = ("src", "tools", "worker", "data")            # dossiers du dépôt que robots.txt ferme aux robots
ROBOTS_APERCU = ("facebookexternalhit", "Twitterbot", "LinkedInBot", "Slackbot-LinkExpanding", "WhatsApp", "Discordbot")
IGNORES = (".git", "node_modules", "__pycache__")
try:
    from zoneinfo import ZoneInfo
    AUJ = datetime.datetime.now(ZoneInfo("America/Toronto")).date()
except Exception:
    AUJ = (datetime.datetime.utcnow() - datetime.timedelta(hours=5)).date()


# ---------------------------------------------------------------- rapport ✓ / ✗
class Rapport:
    def __init__(self):
        self.ok_n = self.ko_n = self.av_n = 0
    def titre(self, t):
        print(f"\n{t}")
    def verif(self, cond, msg, details=()):
        details = list(details)
        if cond:
            self.ok_n += 1; print(f"  ✓ {msg}")
        else:
            self.ko_n += 1; print(f"  ✗ {msg}")
            for d in details[:12]: print(f"      · {d}")
            if len(details) > 12: print(f"      · … et {len(details) - 12} autres")
        return cond
    def avert(self, msg, details=()):
        self.av_n += 1; print(f"  ! {msg}")
        for d in list(details)[:8]: print(f"      · {d}")
    def info(self, msg):
        print(f"    {msg}")

R = Rapport()


# ---------------------------------------------------------------- lecture d'une page HTML (bibliothèque standard seulement)
class Page(HTMLParser):
    def __init__(self, texte):
        super().__init__(convert_charrefs=True)
        self.lang = None; self.titres = []; self.meta = {}; self.canon = []; self.jsonld = []
        self.liens = []; self.ressources = []; self.imgs = []; self.ids = []; self.h1 = 0
        self.barres = 0; self.reguliers = 0; self.pastilles = 0; self.promo = 0; self.texte = []
        self._dans = None; self._tampon = []
        self.feed(texte); self.close()
        self.visible = re.sub(r"\s+", " ", " ".join(self.texte))

    def handle_starttag(self, tag, attrs):
        a = {k: (v if v is not None else "") for k, v in attrs}
        if a.get("id"): self.ids.append(a["id"])
        classes = a.get("class", "").split()
        if "off" in classes: self.pastilles += 1
        if "px-r" in classes: self.reguliers += 1           # « Prix régulier à partir du … : X $ » (prix futur, daté)
        if "pg-promo" in classes: self.promo += 1
        if tag == "html": self.lang = a.get("lang")
        elif tag == "title": self._dans, self._tampon = "title", []
        elif tag == "meta":
            cle = a.get("name") or a.get("property") or a.get("http-equiv")
            if cle: self.meta.setdefault(cle.lower(), []).append(a.get("content", ""))
        elif tag == "link":
            rel = a.get("rel", "").lower().split()
            if "canonical" in rel: self.canon.append(a.get("href", ""))
            elif a.get("href") and not {"preconnect", "dns-prefetch"} & set(rel): self.ressources.append(a["href"])
        elif tag == "script":
            if a.get("type") == "application/ld+json": self._dans, self._tampon = "ld", []
            else:
                self._dans = "script"
                if a.get("src"): self.ressources.append(a["src"])
        elif tag == "style": self._dans = "style"
        elif tag == "a" and "href" in a: self.liens.append(a["href"])
        elif tag == "img":
            self.imgs.append(a)
            if a.get("src"): self.ressources.append(a["src"])
            self.ressources += [s.strip().split()[0] for s in a.get("srcset", "").split(",") if s.strip()]
        elif tag == "source":
            self.ressources += [s.strip().split()[0] for s in a.get("srcset", "").split(",") if s.strip()]
        elif tag == "h1": self.h1 += 1
        elif tag == "s": self.barres += 1

    def handle_endtag(self, tag):
        if tag == "title" and self._dans == "title": self.titres.append("".join(self._tampon).strip()); self._dans = None
        elif tag == "script" and self._dans in ("ld", "script"):
            if self._dans == "ld": self.jsonld.append("".join(self._tampon))
            self._dans = None
        elif tag == "style" and self._dans == "style": self._dans = None

    def handle_data(self, d):
        if self._dans in ("title", "ld"): self._tampon.append(d)
        elif self._dans is None: self.texte.append(d)


# ---------------------------------------------------------------- site : copie, construction, pages publiques
def copier(dest):
    shutil.copytree(ROOT, dest, ignore=shutil.ignore_patterns(*IGNORES))
    return dest

def construire(dossier, indexable=True, date=None):
    f = dossier / "data/catalogue.json"
    cat = json.loads(f.read_text(encoding="utf-8"))
    cat["indexable"] = indexable
    f.write_text(json.dumps(cat, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    env = dict(os.environ)
    env.pop("LMS_DATE", None)
    if date: env["LMS_DATE"] = date
    r = subprocess.run([sys.executable, "tools/build.py"], cwd=dossier, env=env, capture_output=True, text=True)
    if r.returncode != 0:
        print(r.stdout[-2000:], r.stderr[-3000:])
        raise SystemExit(f"tools/build.py a échoué dans {dossier}")
    return r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ""

def url_de(rel):
    if rel == "index.html": return BASE
    if rel.endswith("/index.html"): return BASE + rel[: -len("index.html")]
    return BASE + rel

def pages_publiques(dossier):
    out = {}
    for f in sorted(dossier.rglob("*.html")):
        rel = f.relative_to(dossier).as_posix()
        if rel.split("/")[0] in PRIVES + IGNORES or rel.startswith("assets/") or rel == "404.html": continue
        out[url_de(rel)] = (rel, f.read_text(encoding="utf-8"))
    return out

def fichier_de(dossier, url):
    """Fichier servi par GitHub Pages pour une adresse du site (None si aucun : ce serait un 404)."""
    chemin = unquote(urlsplit(url).path).lstrip("/")
    if chemin == "" or chemin.endswith("/"): chemin += "index.html"
    f = dossier / chemin
    if f.is_file(): return f
    if f.is_dir() and (f / "index.html").is_file(): return f / "index.html"     # GitHub Pages redirige /dossier vers /dossier/
    return None


# ---------------------------------------------------------------- 1 à 3 : indexation, pages, liens
def verifier_site(dossier):
    pages = pages_publiques(dossier)
    P = {u: Page(t) for u, (rel, t) in pages.items()}
    nom = lambda u: pages[u][0]

    R.titre("1. Indexation par Google")
    # « noindex » n'importe où dans le HTML (balise, commentaire…), ou meta robots / googlebot qui ferme la page ou ses liens
    fermee = lambda p: any(re.search(r"noindex|nofollow|none", c, re.I) for k in ("robots", "googlebot", "x-robots-tag") for c in p.meta.get(k, []))
    avec_noindex = [nom(u) for u, (rel, t) in pages.items() if re.search(r"noindex", t, re.I) or fermee(P[u])]
    robots_txt = (dossier / "robots.txt").read_text(encoding="utf-8") if (dossier / "robots.txt").exists() else ""
    R.verif(not avec_noindex and "noindex" not in robots_txt.lower(), f"Aucune balise noindex ({len(pages)} pages et robots.txt)", avec_noindex)
    cat = json.loads((dossier / "data/catalogue.json").read_text(encoding="utf-8"))
    R.verif(cat.get("indexable") is True, 'Catalogue vérifié : "indexable": true')

    rp = RobotFileParser(); rp.parse(robots_txt.splitlines())
    bloquees = [u for u in pages if not rp.can_fetch("Googlebot", u)]
    R.verif(robots_txt != "" and not bloquees, "robots.txt laisse explorer toutes les pages publiques", bloquees)
    fermes = [f"/{d}/" for d in PRIVES if rp.can_fetch("Googlebot", f"{BASE}{d}/x")]
    R.verif(not fermes, "robots.txt ferme /src/, /tools/, /worker/ et /data/", [f"ouvert : {d}" for d in fermes])
    res = [BASE + x for x in ("assets/css/site.css", "assets/js/site.js", "assets/fonts/instrument-sans.woff", "assets/img/partage-lms-digital.jpg", "favicon.svg")]
    R.verif(all(rp.can_fetch("Googlebot", x) for x in res), "robots.txt laisse lire les CSS, scripts, polices et images (rendu de la page)",
            [x for x in res if not rp.can_fetch("Googlebot", x)])
    # Aperçus de liens : Facebook (et Messenger, Instagram), X, LinkedIn et Slack lisent robots.txt avant l'aperçu ; iMessage et WhatsApp non.
    imgs = sorted({BASE + f.relative_to(dossier).as_posix() for f in (dossier / "assets/img").rglob("*.jpg")} | {BASE + "apple-touch-icon.png"})
    fermes = [f"{ua} : {u}" for ua in ROBOTS_APERCU for u in list(pages) + imgs if not rp.can_fetch(ua, u)]
    R.verif(not fermes, f"robots.txt laisse les robots d'aperçu ({', '.join(ROBOTS_APERCU)}) lire chaque page et chaque image de partage", fermes)
    sm = re.findall(r"(?im)^sitemap:\s*(\S+)", robots_txt)
    R.verif(sm == [BASE + "sitemap.xml"], f"robots.txt annonce le sitemap ({BASE}sitemap.xml)", [f"trouvé : {sm}"])

    erreurs, locs = [], []
    try:
        racine = ET.parse(dossier / "sitemap.xml").getroot()
        ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        for u in racine.findall("s:url", ns):
            loc, lm = (u.findtext("s:loc", "", ns) or "").strip(), (u.findtext("s:lastmod", "", ns) or "").strip()
            locs.append(loc)
            if not loc.startswith(BASE): erreurs.append(f"adresse pas absolue en https://{HOTE} : {loc}")
            elif not fichier_de(dossier, loc): erreurs.append(f"page absente (404) : {loc}")
            try:
                d = datetime.date.fromisoformat(lm[:10])
                if not re.fullmatch(r"\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2}))?", lm): raise ValueError
                if d > AUJ: erreurs.append(f"lastmod dans le futur ({lm}) : {loc}")
                if d < datetime.date(2026, 1, 1): erreurs.append(f"lastmod trop ancien ({lm}) : {loc}")
            except ValueError:
                erreurs.append(f"lastmod invalide « {lm} » : {loc}")
    except (ET.ParseError, FileNotFoundError) as e:
        erreurs.append(f"sitemap.xml illisible : {e}")
    doublons = sorted({l for l in locs if locs.count(l) > 1})
    manquantes, en_trop = sorted(set(pages) - set(locs)), sorted(set(locs) - set(pages))
    R.verif(not erreurs and not doublons, f"sitemap.xml valide : {len(locs)} adresses https absolues, lastmod valides (≤ {AUJ.isoformat()})",
            erreurs + [f"en double : {d}" for d in doublons])
    R.verif(not manquantes and not en_trop, "sitemap.xml liste chaque page publique, et rien d'autre",
            [f"absente du sitemap : {u}" for u in manquantes] + [f"dans le sitemap sans page : {u}" for u in en_trop])
    cname = (dossier / "CNAME").read_text(encoding="utf-8").strip() if (dossier / "CNAME").exists() else ""
    R.verif(cname == HOTE, f"CNAME = {HOTE} (même domaine que les canoniques et le sitemap)", [f"CNAME : « {cname} »"])

    R.titre(f"2. Chaque page ({len(pages)} pages)")
    def par_page(test):
        out = []
        for u in P:
            m = test(u, P[u])
            if m: out.append(f"{nom(u)} : {m}")
        return out
    langs = {P[u].lang for u in P}
    R.verif(langs == {LANG}, f'lang="{LANG}" sur toutes les pages', [f"{nom(u)} : lang={P[u].lang!r}" for u in P if P[u].lang != LANG])
    pb = par_page(lambda u, p: None if len(p.titres) == 1 and p.titres[0] else f"{len(p.titres)} titre(s) : {p.titres}")
    R.verif(not pb, "Un titre (<title>) non vide par page", pb)
    longs = par_page(lambda u, p: f"{len(p.titres[0])} caractères : {p.titres[0]}" if p.titres and len(p.titres[0]) > 70 else None)
    if longs: R.avert("Titres de plus de 70 caractères (Google les coupe)", longs)
    desc = lambda p: (p.meta.get("description") or [""])[0].strip()
    pb = par_page(lambda u, p: None if len(p.meta.get("description", [])) == 1 and desc(p) else "description absente ou en double")
    R.verif(not pb, "Une meta description par page", pb)
    hors = par_page(lambda u, p: f"{len(desc(p))} caractères" if desc(p) and not 70 <= len(desc(p)) <= 170 else None)
    if hors: R.avert("Descriptions hors de 70 à 170 caractères", hors)

    def canon(u, p):
        if len(p.canon) != 1: return f"{len(p.canon)} balise(s) canonical"
        if p.canon[0] != u: return f"canonical {p.canon[0]} au lieu de {u}"
        return None
    pb = par_page(canon)
    R.verif(not pb, "Canonique absolue en https, égale à l'adresse de la page (et à celle du sitemap)", pb)

    og_img = {}
    def og(u, p):
        m = lambda k: (p.meta.get(k) or [""])[0]
        manque = [k for k in ("og:type", "og:site_name", "og:locale", "og:url", "og:title", "og:description", "og:image", "og:image:secure_url", "og:image:type",
                              "og:image:width", "og:image:height", "og:image:alt", "twitter:card", "twitter:image") if not m(k)]
        if manque: return "absent : " + ", ".join(manque)
        if m("og:url") != u: return f"og:url {m('og:url')} ≠ {u}"
        if m("og:locale") != LANG.replace("-", "_"): return f"og:locale {m('og:locale')}"
        if m("twitter:card") != "summary_large_image": return f"twitter:card {m('twitter:card')} (summary_large_image attendu : grande image)"
        img = m("og:image")
        if not img.startswith(BASE): return f"og:image pas absolue en https : {img}"
        if m("og:image:secure_url") != img or m("twitter:image") != img: return f"og:image:secure_url / twitter:image ≠ og:image ({m('og:image:secure_url')}, {m('twitter:image')})"
        if m("og:image:type") != "image/jpeg" or not img.split("?")[0].endswith(".jpg"): return f"og:image:type {m('og:image:type')} pour {img}"
        if any(len(p.meta.get(k, [])) > 1 for k in ("og:image", "og:title", "og:url", "twitter:image")): return "balise Open Graph en double"
        f = fichier_de(dossier, img)
        if not f: return f"og:image introuvable sur le disque : {img}"
        og_img.setdefault(img, (f, m("og:image:width"), m("og:image:height"), []))[3].append(nom(u))
        if not any(r.endswith("apple-touch-icon.png") for r in p.ressources): return "apple-touch-icon absente (iMessage s'en sert comme icône)"
        return None
    pb = par_page(og)
    R.verif(not pb, "Balises Open Graph et Twitter complètes (og:url = canonique, image absolue qui existe)", pb)
    mauvaises = []
    for img, (f, w, h, chez) in og_img.items():
        try:
            from PIL import Image
            with Image.open(f) as im: taille, fmt, mode, prog, icc = im.size, im.format, im.mode, bool(im.info.get("progressive") or im.info.get("progression")), im.info.get("icc_profile")
            pb = []
            if taille != (int(w or 0), int(h or 0)): pb.append(f"{taille[0]}×{taille[1]}, annoncée {w}×{h}")
            elif taille != (1200, 630): pb.append(f"{taille[0]}×{taille[1]} (1200×630 attendu)")
            if fmt != "JPEG" or mode != "RGB": pb.append(f"{fmt} {mode} (JPEG RGB attendu)")
            if prog: pb.append("JPEG progressif (de base attendu : certains lecteurs d'aperçus les refusent)")
            if icc and b"sRGB" not in icc and "sRGB".encode("utf-16-be") not in icc: pb.append("profil de couleur autre que sRGB")
            if f.stat().st_size > 300 * 1024: pb.append(f"{f.stat().st_size // 1024} ko (300 ko au plus : WhatsApp ignore les images plus lourdes)")
            if pb: mauvaises.append(f"{img} ({', '.join(chez[:2])}) : " + " ; ".join(pb))
        except ImportError:
            R.info("(Pillow absent : dimensions de l'image de partage non vérifiées)")
        except Exception as e:
            mauvaises.append(f"{img} : {e}")
    R.verif(not mauvaises, f"Images de partage ({len(og_img)} pour {sum(len(x[3]) for x in og_img.values())} pages) sur le disque : 1200×630 annoncé et réel, JPEG de base, sRGB, 300 ko au plus", mauvaises)
    ico = dossier / "apple-touch-icon.png"
    try:
        from PIL import Image
        with Image.open(ico) as im: R.verif(im.size == (180, 180) and im.format == "PNG", f"apple-touch-icon.png : PNG 180×180 (icône des aperçus iMessage)", [f"{im.format} {im.size}"])
    except ImportError: pass
    except OSError as e: R.verif(False, "apple-touch-icon.png lisible", [str(e)])

    def ld(u, p):
        if not p.jsonld: return "aucun bloc JSON-LD"
        for bloc in p.jsonld:
            try: d = json.loads(bloc)
            except json.JSONDecodeError as e: return f"JSON-LD illisible : {e}"
            if d.get("@context") not in ("https://schema.org", "http://schema.org", "https://schema.org/"): return f"@context {d.get('@context')!r}"
            noeuds = d.get("@graph", [d])
            if any(not isinstance(n, dict) or "@type" not in n for n in noeuds): return "nœud sans @type"
            texte = json.dumps(d, ensure_ascii=False)
            if re.search(r"&(amp|lt|gt|quot|#\d+|#x[0-9a-f]+);", texte, re.I): return "entité HTML dans le JSON-LD (échappement en trop)"
            for n in iter_noeuds(d):
                if n.get("@type") == "Offer" and (not isinstance(n.get("price"), (int, float)) or n.get("priceCurrency") != "CAD"):
                    return f"offre sans prix numérique ou devise : {n.get('name')}"
                for k in ("url", "item", "mainEntityOfPage", "logo", "image"):
                    v = n.get(k)
                    if isinstance(v, str) and v.startswith(BASE) and not fichier_de(dossier, v.split("#")[0]): return f"{k} mène à un 404 : {v}"
            types = {n.get("@type") for n in noeuds}
            if not types & {"ProfessionalService", "Organization", "LocalBusiness"}: return "entreprise absente du JSON-LD"
            org = next(n for n in noeuds if n.get("@type") in ("ProfessionalService", "Organization", "LocalBusiness"))
            if not (org.get("name") and org.get("address") and org.get("telephone") and org.get("url") == BASE): return "entreprise incomplète (nom, adresse, téléphone, url)"
        return None
    pb = par_page(ld)
    R.verif(not pb, "JSON-LD valide (se lit, schema.org, entreprise complète, offres chiffrées, adresses internes sans 404)", pb)
    pb = par_page(lambda u, p: None if p.h1 == 1 else f"{p.h1} h1")
    R.verif(not pb, "Un seul h1 par page", pb)
    sans_alt = par_page(lambda u, p: ", ".join(i.get("src", "?") for i in p.imgs if "alt" not in i) or None)
    R.verif(not sans_alt, f"Images avec texte alt ({sum(len(p.imgs) for p in P.values())} images)", sans_alt)
    alt_vide = par_page(lambda u, p: ", ".join(i.get("src", "?") for i in p.imgs if "alt" in i and not i["alt"].strip()) or None)
    if alt_vide: R.avert("Images avec alt vide (acceptable seulement si décoratives)", alt_vide)
    dup = par_page(lambda u, p: ", ".join(sorted({i for i in p.ids if p.ids.count(i) > 1})) or None)
    R.verif(not dup, "Identifiants (id) uniques dans chaque page", dup)
    for etiquette, val in (("Titres", lambda p: p.titres[0] if p.titres else ""), ("Descriptions", desc), ("Canoniques", lambda p: p.canon[0] if p.canon else "")):
        vus = {}
        for u in P: vus.setdefault(val(P[u]), []).append(nom(u))
        dbl = [f"« {k[:80]} » : {', '.join(v)}" for k, v in vus.items() if len(v) > 1]
        R.verif(not dbl, f"{etiquette} uniques d'une page à l'autre", dbl)

    R.titre("3. Liens internes et ressources")
    cassés, ancres, externes, prives, n = [], [], set(), [], 0
    ids = {u: set(P[u].ids) for u in P}
    for u, p in P.items():
        for brut, lien in [(h, True) for h in p.liens] + [(h, False) for h in p.ressources]:
            h = html.unescape(brut).strip()
            if not h or h.startswith(("mailto:", "tel:", "javascript:", "data:", "sms:")): continue
            cible = urljoin(u, h); s = urlsplit(cible)
            if s.scheme not in ("http", "https"): continue
            if s.netloc != HOTE:
                if s.netloc == "www." + HOTE: cassés.append(f"{nom(u)} : lien vers www ({h})")
                else: externes.add(s.netloc)
                continue
            n += 1
            if s.scheme != "https": cassés.append(f"{nom(u)} : lien en http ({h})")
            f = fichier_de(dossier, cible)
            if not f: cassés.append(f"{nom(u)} → {h} (404)"); continue
            premier = f.relative_to(dossier).as_posix().split("/")[0]
            if premier in PRIVES: prives.append(f"{nom(u)} → {h}")
            if lien and s.fragment and f.suffix == ".html":
                page_cible = url_de(f.relative_to(dossier).as_posix())
                if page_cible in ids and unquote(s.fragment) not in ids[page_cible]: ancres.append(f"{nom(u)} → {h} (ancre absente)")
    for css in sorted((dossier / "assets/css").glob("*.css")):
        for ref in re.findall(r"url\(\s*['\"]?([^'\")]+)['\"]?\s*\)", css.read_text(encoding="utf-8")):
            if ref.startswith(("data:", "http:", "https:", "#")): continue
            n += 1
            if not (css.parent / ref.split("?")[0].split("#")[0]).resolve().is_file(): cassés.append(f"{css.name} → {ref} (404)")
    R.verif(not cassés, f"Aucun 404 : {n} liens et ressources internes vérifiés (pages, CSS, scripts, images, polices)", sorted(set(cassés)))
    R.verif(not ancres, "Chaque lien vers une ancre (#…) trouve sa cible", sorted(set(ancres)))
    R.verif(not prives, "Aucun lien vers /src/, /tools/, /worker/ ou /data/ (fermés aux robots)", prives)
    R.info(f"Liens externes (non visités, réseau non requis) : {', '.join(sorted(externes)) or 'aucun'}")
    return pages

def iter_noeuds(o):
    if isinstance(o, dict):
        yield o
        for v in o.values(): yield from iter_noeuds(v)
    elif isinstance(o, list):
        for v in o: yield from iter_noeuds(v)


def verifier_a_jour(tmp, indexable):
    """Les pages, robots.txt et sitemap.xml du dépôt sont-ils ceux que build.py produit maintenant ? (numéros ?v= ignorés)"""
    copie = copier(tmp / "a-jour"); construire(copie, indexable)
    norm = lambda f: re.sub(r"\?v=\d+", "", f.read_text(encoding="utf-8")) if f.exists() else None
    fichiers = sorted({rel for rel, _ in pages_publiques(copie).values()} | {rel for rel, _ in pages_publiques(ROOT).values()} | {"robots.txt", "sitemap.xml"})
    vieux = [rel for rel in fichiers if norm(ROOT / rel) != norm(copie / rel)]
    R.verif(not vieux, "Pages, robots.txt et sitemap.xml du dépôt à jour (identiques à un nouveau build.py)",
            vieux + (["lancer python3 tools/build.py, puis faire un commit"] if vieux else []))


# ---------------------------------------------------------------- 4 : prix de lancement puis prix réguliers
MOIS_FR = ("janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre")

def lendemain(d):
    return (datetime.date.fromisoformat(d) + datetime.timedelta(days=1)).isoformat()

def catalogue_de(texte):
    m = re.search(r'<script type="application/json" id="catalogue">(.*?)</script>', texte, re.S)
    return json.loads(m.group(1).replace("<\\/", "</")) if m else None

def objets_prix(c):
    for g in c["gammes"]: yield g
    for grp in c["options"]: yield from grp["items"]
    yield from c["forfaits"]; yield from c["createur_marque"]["forfaits"]; yield from c["mise_en_ligne"]["forfaits"]

def verifier_prix(dossier_lanc, dossier_reg, fin, fin_texte):
    R.titre(f"4. Prix : lancement jusqu'au {fin_texte} inclus, prix réguliers dès le {lendemain(fin)}")
    lanc, reg = pages_publiques(dossier_lanc), pages_publiques(dossier_reg)
    PL, PR = {u: Page(t) for u, (_, t) in lanc.items()}, {u: Page(t) for u, (_, t) in reg.items()}
    nom = lambda u: lanc.get(u, reg.get(u, ("?",)))[0]

    # dernier jour du lancement : prix réguliers annoncés comme prix futurs, datés, jamais barrés
    regs, barres = sum(p.reguliers for p in PL.values()), sum(p.barres for p in PL.values())
    debut = datetime.date.fromisoformat(lendemain(fin)); debut_texte = f"{'1er' if debut.day == 1 else debut.day} {MOIS_FR[debut.month - 1]} {debut.year}"
    R.verif(regs > 0 and PL[BASE].promo > 0 and f"jusqu'au {fin_texte}" in PL[BASE].visible.replace("\u00a0", " ")
            and f"Prix régulier à partir du {debut_texte}" in PL[BASE].visible.replace("\u00a0", " "),
            f"Le {fin_texte} : prix de lancement affichés ({regs} prix réguliers annoncés « à partir du {debut_texte} », bandeau « Prix de lancement », « jusqu'au {fin_texte} »)")
    R.verif(not barres, f"Le {fin_texte} : aucun prix barré (le prix régulier est un prix futur, annoncé avec sa date)",
            [f"{nom(u)} : {p.barres} prix barré(s)" for u, p in PL.items() if p.barres])
    ld_l = [n for u in PL for b in PL[u].jsonld for n in iter_noeuds(json.loads(b)) if n.get("@type") == "Offer"]
    R.verif(ld_l and any(n.get("priceValidUntil") == fin for n in ld_l), f"Le {fin_texte} : offres JSON-LD valides jusqu'au {fin} (priceValidUntil)")

    # lendemain : prix réguliers partout
    restes = [f"{nom(u)} : {p.barres} prix barré(s)" for u, p in PR.items() if p.barres] \
           + [f"{nom(u)} : {p.reguliers} prix régulier(s) annoncé(s)" for u, p in PR.items() if p.reguliers] \
           + [f"{nom(u)} : {p.pastilles} pastille(s) de rabais" for u, p in PR.items() if p.pastilles] \
           + [f"{nom(u)} : bandeau de lancement" for u, p in PR.items() if p.promo]
    R.verif(not restes, f"Le {lendemain(fin)} : aucun prix barré ni prix régulier annoncé, aucune pastille de rabais, aucun bandeau de lancement (HTML régénéré)", restes)
    mentions = []
    for u, p in PR.items():
        if re.fullmatch(r"conditions(-\d{4}-\d{2}-\d{2})?\.html", reg[u][0]): continue   # les conditions (et leurs versions figées) expliquent la règle des prix de lancement : normal
        t = p.visible.replace("\u00a0", " ")
        for m in re.finditer(r"(?i)prix de lancement|prix régulier à partir|−\s?\d+ ?%|jusqu'à −", t):
            mentions.append(f"{nom(u)} : …{t[max(0, m.start() - 50):m.end() + 40]}…")
    R.verif(not mentions, f"Le {lendemain(fin)} : plus aucune mention « prix de lancement », « prix régulier à partir du… » ni « −X % » (hors conditions de vente)", mentions)
    ecarts = []
    for u, (rel, t) in reg.items():
        c = catalogue_de(t)
        if not c: continue
        if not c["solde"].get("termine"): ecarts.append(f"{rel} : catalogue intégré sans « termine »")
        ecarts += [f"{rel} : {o.get('id')} à {o['prix']} $ au lieu de {o['regulier']} $" for o in objets_prix(c) if isinstance(o.get("regulier"), (int, float)) and o["prix"] != o["regulier"]]
    R.verif(not ecarts, f"Le {lendemain(fin)} : catalogue intégré aux pages en prix réguliers (configurateur, créateur de marque)", ecarts[:20])
    ld_r = [(nom(u), n) for u in PR for b in PR[u].jsonld for n in iter_noeuds(json.loads(b)) if n.get("@type") == "Offer"]
    cat = json.loads((dossier_reg / "data/catalogue.json").read_text(encoding="utf-8"))
    reguliers = {o["regulier"] for o in objets_prix(cat) if isinstance(o.get("regulier"), (int, float))} | \
                {tpl for tpl in prix_boutiques(cat)}
    mal = [f"{p} : {n.get('name')} (priceValidUntil {n['priceValidUntil']})" for p, n in ld_r if "priceValidUntil" in n] + \
          [f"{p} : {n.get('name')} à {n['price']} $" for p, n in ld_r if n.get("price") not in reguliers]
    R.verif(ld_r and not mal, f"Le {lendemain(fin)} : offres JSON-LD aux prix réguliers, sans date de fin ({len(ld_r)} offres)", mal)

    wf = ROOT / ".github/workflows/prix-reguliers.yml"
    t = wf.read_text(encoding="utf-8") if wf.exists() else ""
    jour_apres = lendemain(fin)
    cron_ok = bool(re.search(rf'cron:\s*"\d+ \d+ {int(jour_apres[8:10])} {int(jour_apres[5:7])} \*"', t))
    marque = '"termine":true'
    R.verif(cron_ok and "tools/build.py" in t and marque in t and marque in reg["https://lmsdigital.ca/"][1] and marque not in lanc["https://lmsdigital.ca/"][1],
            f"Bascule automatique : .github/workflows/prix-reguliers.yml régénère le site le {jour_apres} (sa marque « {marque} » apparaît bien dans index.html après la date)",
            [] if t else ["fichier absent"])

def prix_boutiques(cat):
    opt = {o["id"]: o for g in cat["options"] for o in g["items"]}
    gam = {g["id"]: g for g in cat["gammes"]}
    for t in cat["templates"]:
        if t.get("vedette"): yield gam[t["gamme"]]["regulier"] + sum(opt[o]["regulier"] for o in t["inclus"])


# ---------------------------------------------------------------- navigateur : horloge simulée (nav.js, site.js)
class Serveur:
    def __init__(self, dossier):
        h = functools.partial(Silencieux, directory=str(dossier))
        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), h)
        self.port = self.srv.server_address[1]
        self.t = threading.Thread(target=self.srv.serve_forever, daemon=True); self.t.start()
    def fermer(self):
        self.srv.shutdown(); self.srv.server_close()

class Silencieux(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

# Prix réguliers annoncés (« Prix régulier à partir du … », .px-r) ou barrés, et pastilles visibles, hors aperçus des modèles
# (.ms : faux sites de clients, avec leurs propres prix de produits).
# Bandeau : présent et pas caché par nav.js (attribut hidden) ; la mise en page le cache parfois selon la largeur.
COMPTE = """() => {
  const vis = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && !e.closest('[hidden], .ms, [data-tpl]'); };
  return { barres: [...document.querySelectorAll('s, .px-r')].filter(vis).map(e => (e.closest('[id]') || {}).id + ':' + e.textContent.trim()).slice(0, 6),
           nbarres: [...document.querySelectorAll('s, .px-r')].filter(vis).length,
           nbarres_s: [...document.querySelectorAll('s')].filter(vis).length,
           pastilles: [...document.querySelectorAll('.off')].filter(vis).length,
           promo: [...document.querySelectorAll('.pg-promo')].filter(e => !e.closest('[hidden]')).length,
           jours: (document.querySelector('.pg-promo-j') || {}).textContent || '' };
}"""

def verifier_navigateur(dossier_lanc, dossier_reg, fin, fin_texte):
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        R.titre("4 bis. Prix dans le navigateur"); R.avert("Playwright absent : vérifications dans le navigateur sautées"); return
    R.titre("4 bis. Prix dans le navigateur (horloge simulée, heure du Québec)")
    s_l, s_r = Serveur(dossier_lanc), Serveur(dossier_reg)
    chemins = [u[len(BASE):] for u in pages_publiques(dossier_reg)]
    apres = datetime.datetime.fromisoformat(lendemain(fin) + "T09:00:00-04:00")
    dernier = datetime.datetime.fromisoformat(fin + "T12:00:00-04:00")
    try:
        with sync_playwright() as p:
            b = p.chromium.launch()
            def ouvrir(srv, quand, vw=1280, mobile=False):
                ctx = b.new_context(viewport={"width": vw, "height": 900}, is_mobile=mobile, has_touch=mobile, timezone_id="America/Toronto")
                pg = ctx.new_page(); pg.clock.set_fixed_time(quand)
                pg.route("**/*", lambda r: r.continue_() if r.request.url.startswith("http://127.0.0.1") else r.abort())
                return ctx, pg, f"http://127.0.0.1:{srv.port}/"
            def config(pg):
                """Configurateur : un modèle choisi, puis les prix réguliers annoncés (ou barrés) visibles dans le configurateur (None s'il est introuvable)."""
                carte = pg.locator("#cfgTpls .tc").first
                if not carte.count(): return None
                pg.locator("#configurateur").scroll_into_view_if_needed(); carte.click(); pg.wait_for_timeout(400)
                return pg.evaluate("() => [...document.querySelectorAll('#configurateur s, #configurateur .px-r')].filter(e => e.getClientRects().length).length")

            # dernier jour : bandeau « dernier jour », prix réguliers annoncés (datés, jamais barrés), aussi dans le configurateur
            ctx, pg, base = ouvrir(s_l, dernier)
            pg.goto(base); pg.wait_for_timeout(400); r = pg.evaluate(COMPTE)
            R.verif(r["promo"] > 0 and r["nbarres"] > 0 and not r["nbarres_s"] and "dernier jour" in r["jours"],
                    f"Le {fin_texte} à midi : bandeau de lancement visible (« {r['jours'].strip()} ») et prix réguliers annoncés avec leur date, aucun barré", [str(r)])
            pg.goto(base + "soumission/"); pg.wait_for_timeout(600); n = config(pg)
            if n is None: R.avert("Configurateur introuvable (#cfgTpls .tc) : prix du configurateur non vérifiés")
            else: R.verif(n > 0, f"Le {fin_texte} : le configurateur montre les prix de lancement (prix réguliers annoncés avec leur date)", [f"{n} prix réguliers annoncés"])
            ctx.close()

            # lendemain, site régénéré par la tâche automatique : rien de barré, sur ordinateur et cellulaire
            for vw, mobile, appareil in ((1280, False, "ordinateur"), (390, True, "cellulaire")):
                ctx, pg, base = ouvrir(s_r, apres, vw, mobile); restes = []
                for c in chemins:
                    pg.goto(base + c); pg.wait_for_timeout(250); r = pg.evaluate(COMPTE)
                    if r["nbarres"] or r["pastilles"] or r["promo"]: restes.append(f"/{c} : {r}")
                pg.goto(base + "soumission/"); pg.wait_for_timeout(500); n = config(pg)
                if n: restes.append(f"/soumission/ : {n} prix réguliers annoncés ou barrés dans le configurateur")
                R.verif(not restes, f"Le {lendemain(fin)} ({appareil}, {len(chemins)} pages) : aucun prix régulier annoncé ou barré, pastille ou bandeau visible", restes)
                ctx.close()

            # lendemain, avant que la tâche automatique ait régénéré le HTML : le navigateur bascule déjà seul
            # (les pages sans script, comme les pages légales, gardent leur HTML jusqu'à la régénération : avertissement seulement)
            ctx, pg, base = ouvrir(s_l, apres); promo, sans_js, barres = [], [], 0
            for c in chemins:
                pg.goto(base + c); pg.wait_for_timeout(200); r = pg.evaluate(COMPTE); barres += r["nbarres"]
                if r["promo"]: (promo if pg.evaluate("!!document.querySelector('script[src*=\"nav.js\"]')") else sans_js).append(f"/{c}")
            pg.goto(base + "soumission/"); pg.wait_for_timeout(500); n = config(pg)
            R.verif(not promo and not n, f"Le {lendemain(fin)}, HTML pas encore régénéré : bandeau caché (nav.js) et configurateur aux prix réguliers (site.js)",
                    promo + ([f"{n} prix réguliers annoncés ou barrés dans le configurateur"] if n else []))
            if barres or sans_js:
                R.avert(f"Avant la régénération, le HTML garde ses prix de lancement ({barres} prix réguliers annoncés"
                        + (f", bandeau sur {', '.join(sans_js)}, pages sans script" if sans_js else "") + f") : vérifier le {lendemain(fin)} au matin "
                        "que la tâche « Prix réguliers » a tourné (onglet Actions de GitHub), sinon la lancer à la main (Run workflow)")
            ctx.close()
            b.close()
    finally:
        s_l.fermer(); s_r.fermer()


# ---------------------------------------------------------------- 5 : parcours du configurateur
def verifier_e2e(dossier, fiabilite, garder):
    R.titre("5. Parcours du configurateur (tools/e2e_site.py : ordinateur 1280 px et cellulaire 390 px)")
    srv = Serveur(dossier)
    sortie = pathlib.Path(tempfile.mkdtemp(prefix="jourj-e2e-"))
    env = dict(os.environ, E2E_PORT=str(srv.port), E2E_DIR=str(sortie), E2E_FIABILITE="1" if fiabilite else "0")
    try:
        r = subprocess.run([sys.executable, "tools/e2e_site.py"], cwd=dossier, env=env, capture_output=True, text=True, timeout=900)
    finally:
        srv.fermer()
    lignes = (r.stdout + r.stderr).strip().splitlines()
    for l in lignes:
        if l.startswith("---"): R.info(l)
    ok = R.verif(r.returncode == 0, "Parcours réussis, 0 erreur" + (f" (captures et charges dans {sortie})" if garder else ""),
                 lignes[-6:] + [f"captures et charges : {sortie}"])
    if ok and not garder: shutil.rmtree(sortie, ignore_errors=True)


# ---------------------------------------------------------------- programme
def main():
    ap = argparse.ArgumentParser(description="Vérifications du jour du lancement de lmsdigital.ca")
    ap.add_argument("--e2e", action="store_true", help="lancer aussi les parcours du configurateur (tools/e2e_site.py)")
    ap.add_argument("--fiabilite", action="store_true", help="avec --e2e : inclure le test de fiabilité de l'envoi (environ 40 s)")
    ap.add_argument("--sur-place", action="store_true", help="vérifier les pages du dépôt telles quelles (après indexable: true et build.py)")
    ap.add_argument("--sans-navigateur", action="store_true", help="sauter les vérifications dans le navigateur")
    ap.add_argument("--garder", action="store_true", help="garder le dossier temporaire")
    a = ap.parse_args()

    cat_f = ROOT / "data/catalogue.json"
    empreinte = hashlib.sha256(cat_f.read_bytes()).hexdigest()
    cat = json.loads(cat_f.read_text(encoding="utf-8"))
    fin, fin_texte = cat["solde"]["fin"], cat["solde"]["fin_texte"]
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="jourj-"))
    print(f"Jour J : vérifications du lancement de {BASE} · {AUJ.isoformat()}")
    try:
        if a.sur_place:
            site = ROOT
            print("Pages vérifiées : celles du dépôt, telles quelles (--sur-place)")
            if not cat.get("indexable"): print('  (le catalogue a encore "indexable": false : les vérifications d\'indexation vont échouer)')
        else:
            site = copier(tmp / "indexable")
            print(f"Copie temporaire : {site}")
            print(f'  build.py : {construire(site, True)}')
            print('  (catalogue de la copie avec "indexable": true ; le vrai data/catalogue.json n\'est pas touché)')
        verifier_site(site)

        lanc, reg = copier(tmp / f"prix-{fin}"), copier(tmp / f"prix-{lendemain(fin)}")
        construire(lanc, True, fin); construire(reg, True, lendemain(fin))
        verifier_prix(lanc, reg, fin, fin_texte)
        if not a.sans_navigateur: verifier_navigateur(lanc, reg, fin, fin_texte)
        if a.e2e: verifier_e2e(site, a.fiabilite, a.garder)

        R.titre("Dépôt")
        verifier_a_jour(tmp, bool(cat.get("indexable")))
        R.verif(hashlib.sha256(cat_f.read_bytes()).hexdigest() == empreinte, "Le vrai data/catalogue.json n'a pas été modifié")
        if not cat.get("indexable"):
            R.avert('Le dépôt garde "indexable": false (noindex sur toutes les pages) : normal avant le lancement. Le jour J : '
                    'mettre "indexable": true dans data/catalogue.json, lancer python3 tools/build.py, puis python3 tools/jour_j.py --sur-place --e2e')
    finally:
        if a.garder: print(f"\nDossier temporaire gardé : {tmp}")
        else: shutil.rmtree(tmp, ignore_errors=True)
    print(f"\nRésumé : {R.ok_n} ✓ · {R.ko_n} ✗ · {R.av_n} avertissement(s)")
    return 1 if R.ko_n else 0

if __name__ == "__main__":
    sys.exit(main())
