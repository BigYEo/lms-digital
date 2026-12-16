# LMS Digital — site vitrine (version templates)

Site statique (GitHub Pages). Aucune étape de compilation obligatoire : `index.html` est généré par `tools/build.py` à partir de `src/index.html` et de `data/catalogue.json`.

- `data/catalogue.json` : source unique des templates, gammes, options, forfaits mensuels et du créateur de marque. Le futur assistant IA et le paiement liront ce fichier.
- `assets/js/apercus.js` + `assets/css/apercus.css` : moteur qui dessine chaque template en mini-site (bureau 1280 px et cellulaire 390 px).
- `assets/js/site.js` + `assets/css/site.css` : page, parallaxe, configurateur, créateur de marque.

## Modifier
1. Modifier `data/catalogue.json` ou `src/index.html`.
2. `python3 tools/build.py`
3. Commit et push : GitHub Pages publie automatiquement.

## Avant le lancement
- Retirer `<meta name="robots" content="noindex">` dans `src/index.html`.
- Brancher `CONFIG.endpoint` (assets/js/site.js) sur le service qui recevra les demandes (Firebase, paiement, assistant).

Photos : Unsplash (licence Unsplash, usage commercial permis). Voir `CREDITS.md`.
