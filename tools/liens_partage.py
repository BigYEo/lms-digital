#!/usr/bin/env python3
"""Liens de partage : convertit les liens d'aperçu de prospection en liens qui ont leur propre aperçu dans iMessage, Messenger,
WhatsApp, LinkedIn, Slack…

  https://lmsdigital.ca/sites/?nom=%C3%89b%C3%A9nisterie+Exemple&modele=charpente-portfolio&ville=Gatineau
  → https://api.lmsdigital.ca/v?nom=%C3%89b%C3%A9nisterie+Exemple&modele=charpente-portfolio&ville=Gatineau

Le lien /v (serveur, worker/src/partage.js) montre « Un exemple de site web pour <nom> » et l'image du modèle, puis ouvre tout de
suite la même page d'aperçu de lmsdigital.ca (/sites/ ou /boutique/ selon le modèle).

Usage : python3 tools/liens_partage.py <liens.csv> <sortie.csv> [--colonne lien]
  - <liens.csv> : n'importe quel CSV (UTF-8, avec ou sans BOM) ; la colonne des liens est trouvée seule (adresses lmsdigital.ca
    /sites/ ou /boutique/), ou donnée par --colonne.
  - <sortie.csv> : mêmes lignes et colonnes, plus « lien_partage » juste après la colonne des liens. Hors du dépôt (la liste des
    prospects est privée : le script refuse d'écrire dans le dépôt, qui est public).
Avertissements (le lien est quand même produit) : modèle absent du catalogue (le serveur montrera l'aperçu générique), nom vide,
nom ou ville de plus de 60 caractères (le serveur les coupe). Code de sortie 1 si aucun lien n'a été converti."""
import argparse, csv, json, pathlib, sys
from urllib.parse import urlsplit, parse_qsl, urlencode

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = "lmsdigital.ca"
PAGES = ("/sites/", "/boutique/")
PARTAGE = "https://api.lmsdigital.ca/v"
MAX = 60

def apercu(u):
    """Paramètres d'un lien d'aperçu de lmsdigital.ca (None si ce n'en est pas un)."""
    s = urlsplit((u or "").strip())
    if s.scheme not in ("http", "https") or s.netloc.lower() not in (SITE, "www." + SITE) or s.path not in PAGES: return None
    return dict(parse_qsl(s.query, keep_blank_values=True))

def lien_partage(p):
    return PARTAGE + "?" + urlencode([(k, p[k]) for k in ("nom", "modele", "ville") if p.get(k)])

def main(argv=None):
    ap = argparse.ArgumentParser(description="Convertit les liens d'aperçu de prospection en liens de partage (/v) avec leur propre aperçu.")
    ap.add_argument("entree"); ap.add_argument("sortie")
    ap.add_argument("--colonne", help="nom de la colonne des liens (trouvée seule sinon)")
    a = ap.parse_args(argv)
    entree, sortie = pathlib.Path(a.entree).resolve(), pathlib.Path(a.sortie).resolve()
    if sortie == ROOT or ROOT in sortie.parents:
        raise SystemExit(f"Refusé : {sortie} est dans le dépôt, qui est public. Écrire la liste des prospects ailleurs.")
    if ROOT in entree.parents: print(f"Attention : {entree} est dans le dépôt, qui est public : ne pas le committer.", file=sys.stderr)
    modeles = {t["id"]: t for t in json.loads((ROOT / "data/catalogue.json").read_text(encoding="utf-8"))["templates"]}

    with entree.open(encoding="utf-8-sig", newline="") as f:
        lignes = list(csv.DictReader(f)); champs = list(lignes[0].keys()) if lignes else []
    col = a.colonne or next((c for c in champs if any(apercu(l.get(c)) is not None for l in lignes)), None)
    if not col or col not in champs: raise SystemExit(f"Aucune colonne de liens d'aperçu lmsdigital.ca{' « ' + a.colonne + ' »' if a.colonne else ''} dans {entree.name} (colonnes : {', '.join(champs)})")
    if "lien_partage" in champs: champs.remove("lien_partage")
    champs.insert(champs.index(col) + 1, "lien_partage")

    n, avert = 0, []
    for i, l in enumerate(lignes, 2):                          # numéro de ligne du fichier (en-tête = 1)
        p = apercu(l.get(col))
        if p is None:
            l["lien_partage"] = ""
            if (l.get(col) or "").strip(): avert.append(f"ligne {i} : pas un lien d'aperçu de {SITE} ({l[col][:80]})")
            continue
        if p.get("modele") and p["modele"] not in modeles: avert.append(f"ligne {i} : modèle « {p['modele']} » absent du catalogue (aperçu générique)")
        if not p.get("nom", "").strip(): avert.append(f"ligne {i} : nom vide")
        for k in ("nom", "ville"):
            if len(p.get(k, "")) > MAX: avert.append(f"ligne {i} : {k} de {len(p[k])} caractères (coupé à {MAX} par le serveur)")
        if p.get("modele") in modeles and bool(modeles[p["modele"]].get("vedette")) != (urlsplit(l[col].strip()).path == "/boutique/"):
            avert.append(f"ligne {i} : modèle « {p['modele']} » sur {urlsplit(l[col].strip()).path} (le lien de partage ouvre {'/boutique/' if modeles[p['modele']].get('vedette') else '/sites/'})")
        l["lien_partage"] = lien_partage(p); n += 1

    sortie.parent.mkdir(parents=True, exist_ok=True)
    with sortie.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=champs, extrasaction="ignore"); w.writeheader(); w.writerows(lignes)
    print(f"{n} lien(s) de partage sur {len(lignes)} ligne(s), colonne « {col} » → {sortie}")
    for x in avert: print("  ! " + x)
    return 0 if n else 1

if __name__ == "__main__":
    sys.exit(main())
