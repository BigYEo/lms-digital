# LMS Digital — site vitrine (version templates)

Site statique (GitHub Pages). Aucune étape de compilation obligatoire : `index.html` est généré par `tools/build.py` à partir de `src/index.html` et de `data/catalogue.json`.

- `data/catalogue.json` : source unique des templates, gammes, options, forfaits mensuels et du créateur de marque. Le futur assistant IA et le paiement liront ce fichier.
- `assets/js/apercus.js` + `assets/css/apercus.css` : moteur qui dessine chaque template en mini-site (bureau 1280 px et cellulaire 390 px).
- `assets/js/site.js` + `assets/css/site.css` : page, parallaxe, configurateur, créateur de marque.

## Modifier
1. Modifier `data/catalogue.json` ou `src/index.html`.
2. `python3 tools/build.py`
3. Commit et push : GitHub Pages publie automatiquement.

## Sécurité et vie privée
- Politique de sécurité du contenu (CSP) générée par `tools/build.py` : seuls nos scripts s'exécutent ; le petit script en ligne est autorisé par son empreinte.
- Polices auto-hébergées dans `assets/fonts` (licences OFL dans `assets/fonts/licences`) : aucune requête vers Google.
- Seuls tiers contactés : images.unsplash.com (photos des aperçus) et les registres de domaines (.ca : rdap.ca.fury.ca, .com/.net : rdap.verisign.com) pour la vérification de disponibilité.
- Les données du configurateur restent dans le navigateur du visiteur (localStorage) et sont validées à la relecture.

## Coordonnées et pages légales
Une seule source : `data/catalogue.json` → `contact` (courriel, téléphone) et `entreprise` (raison sociale, NEQ, adresse, responsable des renseignements personnels, date de mise à jour des textes légaux), puis `python3 tools/build.py`.

Les textes légaux sont dans `src/legal/` (`confidentialite.html`, `conditions.html`) avec le gabarit `_gabarit.html`. Le build génère `confidentialite.html` et `conditions.html` à la racine. Après un changement de texte, mettre à jour `entreprise.legal_maj` et `entreprise.legal_maj_texte`.

## Avant le lancement
- Retirer `<meta name="robots" content="noindex">` dans `src/index.html`.
- Brancher `CONFIG.endpoint` (assets/js/site.js) sur le service qui recevra les demandes (Firebase, paiement, assistant).

Photos : Unsplash (licence Unsplash, usage commercial permis). Voir `CREDITS.md`.
