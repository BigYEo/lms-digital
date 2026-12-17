"""Typographie québécoise (OQLF) : espaces insécables du site, une seule liste de règles (data/typo.json).

Utilisé par tools/build.py (pages statiques). Les mêmes règles servent au navigateur (assets/js/typo.js) et au serveur
(worker/src/typo.js) : build.py y recopie la liste (repères « typo:regles ») et node worker/test.mjs vérifie que les trois
donnent les mêmes résultats.

  fr(texte)       texte seul (courriel, titre, attribut à afficher) ;
  fr_html(html)   HTML : seulement le texte entre les balises (balises, attributs, <script>, <style>, <textarea> et
                  commentaires restent tels quels).

En ligne de commande : python3 tools/typo.py vérifie les exemples de data/typo.json ; python3 tools/typo.py --json < chaînes.json
répond {"texte": […], "html": […]} pour une liste JSON de chaînes (vérification croisée de node worker/test.mjs).
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FICHIER = ROOT / "data/typo.json"
DONNEES = json.loads(FICHIER.read_text(encoding="utf-8"))
NB = DONNEES["insecable"]
assert NB == "\u00a0", "data/typo.json : l'espace insécable du site est U+00A0"


def motif_texte(regles):
    """Une espace fine (U+202F), ou une espace ordinaire suivie d'une des conditions (regard arrière qui finit sur l'espace)."""
    alt = []
    for r in regles:
        assert r["avant"] or r["apres"], "data/typo.json : une règle sans condition rendrait toutes les espaces insécables"
        alt.append((f"(?<={r['avant']} )" if r["avant"] else "") + (f"(?={r['apres']})" if r["apres"] else ""))
    return "\u202f| (?:" + "|".join(alt) + ")"


SAUTER = r"(<script\b[\s\S]*?</script>|<style\b[\s\S]*?</style>|<textarea\b[\s\S]*?</textarea>|<!--[\s\S]*?-->|<[^>]*>)"
MOTIF = motif_texte(DONNEES["regles"])
_TEXTE = re.compile(MOTIF)
_HTML = re.compile(SAUTER + "|" + MOTIF)


def fr(texte):
    return _TEXTE.sub(NB, texte)


def fr_html(html):
    return _HTML.sub(lambda m: m.group(1) or NB, html)


# ---------------------------------------------------------------- copies de la liste dans les deux fichiers JavaScript
COPIES = (ROOT / "assets/js/typo.js", ROOT / "worker/src/typo.js")
_REPERES = re.compile(r"(/\* typo:regles [^\n]*\*/\n)([ \t]*)([^\n]*)(\n[ \t]*/\* /typo:regles \*/)")


def ligne_js():
    """La liste telle qu'écrite dans les fichiers JavaScript (échappée : aucune espace insécable invisible dans le code)."""
    return "const TYPO_REGLES = " + json.dumps([{"avant": r["avant"], "apres": r["apres"]} for r in DONNEES["regles"]], ensure_ascii=True) + ";"


def synchroniser():
    """Recopie la liste de data/typo.json entre les repères « typo:regles » des deux fichiers JavaScript ; rend ceux qui ont changé."""
    changes = []
    for f in COPIES:
        s = f.read_text(encoding="utf-8")
        m = _REPERES.search(s)
        assert m, f"{f.relative_to(ROOT)} : repères « typo:regles » introuvables"
        neuf = s[:m.start(3)] + ligne_js() + s[m.end(3):]
        if neuf != s:
            f.write_text(neuf, encoding="utf-8")
            changes.append(f.relative_to(ROOT).as_posix())
    return changes


def verifier():
    """Exemples de data/typo.json : (nombre vérifié, erreurs)."""
    err = []
    for e, s in DONNEES["exemples"]:
        if fr(e) != s: err.append(("texte", e, fr(e), s))
        if fr_html(e) != s: err.append(("html", e, fr_html(e), s))
    for e, s in DONNEES["exemples_html"]:
        if fr_html(e) != s: err.append(("html", e, fr_html(e), s))
    return len(DONNEES["exemples"]) + len(DONNEES["exemples_html"]), err


if __name__ == "__main__":
    if "--json" in sys.argv:
        chaines = json.load(sys.stdin)
        json.dump({"texte": [fr(c) for c in chaines], "html": [fr_html(c) for c in chaines]}, sys.stdout, ensure_ascii=False)
    else:
        n, err = verifier()
        for x in err: print("✗", x)
        print(f"{n} exemples, {len(err)} erreur(s)")
        sys.exit(1 if err else 0)
