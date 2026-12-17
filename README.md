# LMS Digital — site vitrine (plusieurs pages courtes)

Site statique (GitHub Pages). Les pages sont générées par `tools/build.py` à partir de `src/` et de `data/catalogue.json`. Chaque page est une vraie page (dossier avec `index.html`, URL propres) : aucun routeur JavaScript.

| URL | Page | H1 |
|---|---|---|
| `/` | Accueil : héros court, « Que voulez-vous faire ? », 2 réalisations, appel final | Création de sites web à Gatineau |
| `/sites/` | Modèles par métier (une fiche à la fois), modèle ou sur mesure, 3 gammes | Sites web pour les entreprises d'ici |
| `/boutique/` | Les 2 boutiques en exemple, ce qui est inclus | Boutiques en ligne pour les commerces d'ici |
| `/marque/` | Créateur de logo et forfaits (Trousse autonome) | Logo et image de marque |
| `/mise-en-ligne/` | Vérification du domaine, 3 forfaits | Mise en ligne de votre site |
| `/forfaits/` | Forfaits mensuels | Forfaits mensuels, sans engagement |
| `/realisations/` | Jessiclean, Scellant XTRA, LMStrack | Nos réalisations |
| `/soumission/` | Configurateur en 4 étapes et tous les prix (destination de « Obtenir mon prix ») | Votre prix, tout de suite |
| `/faq/` | Toutes les questions, par sujet | Vos questions, nos réponses |
| `/guides/` et 8 articles | Guides (prix, Loi 25, construction, Google, Facebook ou site, nom de domaine .ca, restaurants, déneigement), avec sources ; lien dans le pied de page et sur `/faq/`, hors navigation principale | Nos guides pour bien choisir |
| `/conditions.html`, `/confidentialite.html` | Pages légales (adresses inchangées) | — |

## Fichiers
- `src/gabarit.html` : gabarit commun (en-tête, barre du bas et menu cellulaire, pied de page). Les morceaux (navigation, tête de page, « Étape suivante », pied) sont produits par `tools/build.py`.
- `src/pages/<page>.html` : un en-tête `<!--page … -->` (titre, description, H1, sous-titre, sujets de la page, page suivante, scripts) puis le contenu.
- `src/pages/_faq.html` : toutes les questions ; `data-pages` dit sur quelles pages chacune s'affiche aussi. Les montants viennent du catalogue (`{{…}}`).
- `src/legal/` : textes légaux, rendus dans le même gabarit, sans script.
- `src/guides/` : `index.html` (liste) et un fichier par article (en-tête `<!--page … -->` plus `guide: article`, `ordre`, `sujet`, `publie`, `maj`, `resume`, `suite`, et `cta` facultatif, par exemple `soumission/?modele=resto-reservation`). Rendus par le bloc « guides » de `tools/build.py` (fil à 3 niveaux, JSON-LD Article, « Étape suivante » vers `/soumission/`, avec le modèle déjà choisi si `cta` le dit), styles dans `assets/css/guides.css`. Montants : jamais écrits à la main, toujours `{{GD_OPT_<option>}}`, `{{GD_TPL_<modèle>}}`, `{{GD_PL_<forfait>}}`, `{{GD_MEL_<mise en ligne>}}` (identifiants du catalogue en majuscules, `-` devient `_`) et `<!--lancement-->…<!--/lancement-->` : ils passent seuls aux prix réguliers après `solde.fin`. Un `?modele=`, `?gamme=` ou `?mel=` inconnu arrête la génération. Mettre à jour `maj` quand un article change.
- `data/catalogue.json` : source unique des modèles, gammes, options, forfaits et du créateur de marque.
- `assets/css/site.css`, `apercus.css` : styles des sections ; `assets/css/pages.css` : navigation, têtes de page, cartes, transitions entre pages.
- `assets/js/nav.js` (toutes les pages) : menu cellulaire, mémoire de l'onglet (nom de l'entreprise, logo créé, domaine vérifié), aperçu de l'accueil.
- `assets/js/site.js` (pages avec aperçus ou configurateur) : vitrine, boutiques, configurateur, envoi des demandes. `marque.js` : créateur de marque. `apercus.js` : mini-sites des modèles.
- Chaque page ne charge que ses scripts ; le catalogue n'est intégré que là où il sert.

## Navigation
- Ordinateur : barre du haut (6 liens, page courante soulignée, bouton « Obtenir mon prix »).
- Cellulaire et tablette : barre du bas (Menu + « Obtenir mon prix »), et un menu qui monte du bas avec de gros libellés et une ligne de description par page. Popover natif : il fonctionne même sans script.
- Transitions entre pages (`@view-transition`) : l'en-tête reste en place, le soulignement glisse vers la nouvelle page, l'emblème de la carte cliquée suit jusqu'à la tête de page. Désactivées avec « réduire les animations ». L'inscription (`@view-transition`) est dans un `<style>` en ligne de la tête (`src/gabarit.html`, empreinte ajoutée à la CSP des pages légales), pas dans `pages.css` : Chrome la lit quand le `<body>` de la nouvelle page est inséré, et si elle n'est pas encore appliquée à ce moment-là, la transition est annulée avec une erreur que la page ne peut pas rattraper (« Transition was aborted because of invalid state. ViewTransition opt-in disabled »).
- Anciens liens à ancre (`/#demarrer`, `/#templates`, `/#prix`…) : redirigés vers la bonne page par un petit script de l'accueil.
- Un modèle choisi ailleurs ouvre `/soumission/?modele=<id>` (aussi `?gamme=`, `?marque=`, `?mel=`, `?forfait=`, `?domaine=`, `?existant=1` ou `?existant=<but>`) ; l'adresse est nettoyée après lecture.
- Lien de prospection : `/sites/?nom=<Nom de l'entreprise>&modele=<id du modèle>` (et `&ville=<ville>`) ouvre la page avec la fiche du modèle, tous les aperçus au nom de l'entreprise (et à sa ville) et un bandeau « Obtenir mon prix pour <Nom> » vers `/soumission/?modele=…&nom=…` (`site.js` › `PROSPECT`, `bandeau`). Texte seulement : 60 caractères au plus, caractères invisibles retirés, jamais inséré comme HTML. Un modèle inconnu est ignoré. **À envoyer (texto, Messenger, courriel) : le lien de partage** `https://api.lmsdigital.ca/v?nom=…&modele=…&ville=…` (mêmes paramètres ; `python3 tools/liens_partage.py <liens.csv> <sortie hors du dépôt.csv>` ajoute la colonne `lien_partage` à une liste) : son aperçu dit « Un exemple de site web pour <Nom> » avec l'image du modèle, puis il ouvre tout de suite la page d'aperçu (voir `worker/README.md`, « Liens de partage »). Nom, ville et modèle restent dans l'onglet (sessionStorage). L'adresse canonique reste `/sites/`. Même chose sur `/boutique/?nom=…&modele=boutique-locale` (ou `boutique-dropshipping`) : la boutique du lien passe en premier, juste après l'intro, et « Lancer ma boutique » mène à ce modèle. Chaque modèle affiche la ville du lien (`apercus.js` › `ici()`, échappée comme le nom) et garde sa ville d'exemple sans ville.
- Lien d'aperçu et choix gardés : le dernier lien d'aperçu ouvert dans l'onglet est noté (`lms-lien` : modèle, nom, heure). Sur `/soumission/`, arrivé par un autre bouton (« Obtenir mon prix » du menu, `/mise-en-ligne/`…), son modèle l'emporte sur un projet gardé plus ancien (`localStorage`, `st.choixLe` : heure du dernier point de départ choisi) ; ensuite, le dernier modèle choisi par le visiteur gagne. Rouvrir le même lien ne compte pas comme un nouveau choix. Un domaine choisi pour une autre entreprise ne suit pas un lien d'aperçu, et l'écran de fin d'un envoi précédent ne revient pas quand le visiteur arrive avec un nouveau choix.
- Ce qui est coché d'avance dans le configurateur se modifie, sauf ce qui est vraiment nécessaire, toujours avec la raison affichée : options d'un modèle (« Recommandé avec ce modèle · 149 $ », décochables ; décochée, une note dit ce que le site fait à la place : `catalogue.json › templates[].sans_option`, sinon « Le modèle montrera cette section sans cette fonction. ») ; option sans laquelle le modèle n'a plus de sens (`templates[].requises`, ex. la Boutique de la boutique de dropshipping : « Nécessaire : c'est la boutique en ligne de ce modèle · 399 $ », verrouillée) ; Migration d'un site actuel refait (« Nécessaire pour reprendre votre site actuel », verrouillée) ; Rédaction et Version anglaise en Haut de gamme (« Comprise dans la gamme », verrouillées, jamais facturées) ; gamme minimale d'un modèle (raison dite) ; une mise en ligne (nécessaire pour publier le site), qui suit la vente en ligne : avec Boutique en ligne ou Paiements et dépôts, seule la mise en ligne boutique est offerte (« Nécessaire pour vendre en ligne ») ; sans, elle ne l'est pas (même règle au serveur : `stripe.js › miseEnLigneCoherente`). Point de départ recliqué, retour arrière, rechargement : un choix défait ne revient pas. Domaine effacé : retiré du projet.
- « J'ai déjà un site » (étape 1 du configurateur, liens « Vous avez déjà un site ? » de `/forfaits/` et `/mise-en-ligne/`) : adresse du site actuel, ce que le client veut (le refaire, le déménager, être trouvé sur Google, le faire entretenir) et avec quoi il est fait, puis une recommandation chiffrée avec les articles du catalogue (Migration, mise en ligne, forfaits), ou une étude en 24 h quand on ne peut pas promettre (WordPress, Wix…). Textes : `data/catalogue.json › existant` ; règles : `worker/README.md`.

## Modifier
1. Modifier `data/catalogue.json` ou une page de `src/pages/`.
2. `python3 tools/build.py`
3. Commit et push : GitHub Pages publie automatiquement.

Icônes faites en code (favicon, icône Apple, logo 512 px) : `python3 tools/images.py`, puis `python3 tools/build.py`.
Images de partage des liens (aperçus iMessage, Messenger, WhatsApp, LinkedIn, Slack ; 1200 × 630, JPEG de base, sRGB, moins de 300 ko) : `tools/partage.py`, lancé par `tools/build.py`. Une image par page (`assets/img/partage/<page>.jpg`, `accueil.jpg` aussi copiée à l'ancienne adresse `partage-lms-digital.jpg`), par guide (`guide-<clé>.jpg`) et par modèle (`modeles/<id>.jpg`, pour les liens `/v` du serveur). Faites en HTML rendu par Chromium avec le logo, les polices et les couleurs du site ; les maquettes sont les mini-sites d'`apercus.js` au nom de « Votre entreprise », photos remplacées par des aplats aux couleurs du modèle. Une image n'est refaite que si son empreinte change (titre, couleurs, script : `tools/partage.json`) ; sans Playwright, les images en place restent. Tout refaire : `python3 tools/partage.py --tout` ; les regarder d'un coup : `python3 tools/partage.py --planche /tmp/planche.jpg`. Chaque page reçoit `og:image` (avec `?v=<empreinte>` : les robots reprennent une image changée), `og:image:secure_url`, `og:image:type`, dimensions, texte de remplacement, `twitter:card` `summary_large_image` et `twitter:image` ; guides : `og:type` `article`.
Captures des réalisations (`assets/img/realisations/`) : tailles de 480 et 800 px (WebP et JPEG) pour `srcset`, faites avec Pillow : `python3 tools/realisations.py` après avoir changé un original de 1200 px.

## Vérifier
- `python3 -m http.server 8765`, puis `python3 tools/e2e_site.py` (parcours du configurateur, Trousse de marque achetée depuis `/marque/`, « J'ai déjà un site » depuis `/forfaits/`, liens entre les pages, lien de prospection, options d'un modèle décochées et lien d'aperçu qui l'emporte sur un ancien projet, cohérence d'une commande (Boutique requise du dropshipping, mise en ligne qui suit la vente, captures à 390 px), fiabilité de l'envoi ; 8 demandes capturées), puis `E2E_DIR=/tmp/e2e node worker/test.mjs`.
- Liens de prospection (la liste reste privée, hors du dépôt) : `python3 tools/verif_liens.py <liens.csv> . --sortie <dossier hors du dépôt> [--prospects <liste d'origine.csv>]`. Le script sert le dossier lui-même (port 8771, `--port 8781` pour une deuxième copie) et ouvre chaque lien sur cellulaire (390 × 844) et sur bureau (1280 × 800) : modèle affiché, nom et ville (accents, apostrophes, &, nom hostile), console, débordement, puis le bouton vers `/soumission/` (modèle présélectionné, gamme, options cochées décochables, total et dépôt recalculés du catalogue) ; aussi un visiteur qui garde le projet d'un autre modèle. Données : modèle au catalogue, nom et ville décodés, modèle et métier de la liste d'origine. Rapport JSON et Markdown, code de sortie 1 si un lien ou une donnée échoue (`--help` pour les options).

## Sécurité et vie privée
- Politique de sécurité du contenu (CSP) générée par `tools/build.py` pour chaque page : seuls nos scripts s'exécutent ; les petits scripts en ligne sont autorisés par leur empreinte. Pages légales : aucun script.
- Polices auto-hébergées dans `assets/fonts` (licences OFL dans `assets/fonts/licences`) : aucune requête vers Google.
- Seuls tiers contactés : images.unsplash.com (photos des aperçus) et les registres de domaines (.ca : rdap.ca.fury.ca, .com/.net : rdap.verisign.com) pour la vérification de disponibilité.
- Les données du configurateur restent dans le navigateur du visiteur (localStorage, et sessionStorage pour passer d'une page à l'autre) et sont validées à la relecture.

## Coordonnées et pages légales
Une seule source : `data/catalogue.json` → `contact` (courriel, téléphone) et `entreprise` (raison sociale, NEQ, adresse, responsable des renseignements personnels, date de mise à jour des textes légaux), puis `python3 tools/build.py`.

Après un changement de texte légal, mettre à jour `entreprise.legal_maj` et `entreprise.legal_maj_texte`.

## Avant le lancement
- Avant de basculer : `python3 tools/jour_j.py --e2e`. Le script copie le site dans un dossier temporaire avec `"indexable": true` (le vrai catalogue n'est pas touché) et affiche une liste ✓ / ✗ : aucune balise noindex, robots.txt, sitemap (adresses https absolues, `lastmod`), titre, description, canonique, Open Graph, JSON-LD, `lang="fr-CA"`, un h1, texte alt, liens internes sans 404 ; prix de lancement jusqu'au 31 mars 2027 puis prix réguliers le 1er avril (build simulé avec `LMS_DATE`, navigateur à horloge simulée) ; parcours du configurateur sur ordinateur et cellulaire (`--e2e`). Code de sortie 1 au moindre ✗.
- Le jour J : mettre `"indexable": true` dans `data/catalogue.json`, puis `python3 tools/build.py` : la balise noindex est retirée de toutes les pages. Vérifier ensuite les pages du dépôt elles-mêmes : `python3 tools/jour_j.py --sur-place --e2e`.
- `sitemap.xml` liste toutes les pages ; `lastmod` ne change que si la page change vraiment (`tools/lastmod.json`).
- Le 1er avril 2027 : la tâche GitHub « Prix réguliers » (`.github/workflows/prix-reguliers.yml`) régénère le site aux prix réguliers ; vérifier dans l'onglet Actions qu'elle a tourné (sinon « Run workflow »).

Photos : Unsplash (licence Unsplash, usage commercial permis). Voir `CREDITS.md`.
