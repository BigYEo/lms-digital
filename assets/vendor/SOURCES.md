# Bibliothèques tierces auto-hébergées

Servies par lmsdigital.ca (GitHub Pages) pour la page de la Trousse de marque (`https://api.lmsdigital.ca/s/<jeton>/kit` et
`/kit/exemple`, `worker/src/kitpage.js`). Elles remplacent les copies de cdnjs et de jsDelivr : aucun CDN tiers ne reçoit plus
l'adresse IP des visiteurs, et aucun CDN compromis ne peut exécuter du code sur l'origine de `/admin`.

Chaque fichier est copié **octet pour octet**, sans modification, du fichier distribué (`dist/`) versé dans le dépôt officiel à
l'étiquette de la version. Les mêmes octets sont publiés sur npm (empreinte sha256 et taille identiques dans l'index de jsDelivr,
vérifiées le 17 décembre 2026). Chaque `<script>` porte `integrity="sha384-…"` et `crossorigin="anonymous"` : si le fichier servi
change d'un seul octet, le navigateur refuse de l'exécuter. `worker/test.mjs` recalcule ces empreintes depuis les fichiers du
dépôt et vérifie qu'elles sont notées ici et dans `kitpage.js` (`KIT_LIBS`).

| Fichier servi | Dépôt officiel | Étiquette | Commit | Fichier d'origine | Octets | Licence |
|---|---|---|---|---|---|---|
| `opentype.js-1.3.4/opentype.min.js` | https://github.com/opentypejs/opentype.js | `1.3.4` | `10563b50d0dcd25cd78f6ea16287b810dd9f7523` | `dist/opentype.min.js` | 171 001 | MIT (`opentype.js-1.3.4/LICENSE`) |
| `jszip-3.10.1/jszip.min.js` | https://github.com/Stuk/jszip | `v3.10.1` | `0f2f1e4d0509514417db83fe5b86bde90e0ffe8d` | `dist/jszip.min.js` | 97 630 | MIT ou GPLv3 au choix ; utilisée sous MIT (`jszip-3.10.1/LICENSE.markdown`) |
| `jspdf-4.2.1/jspdf.umd.min.js` | https://github.com/parallax/jsPDF | `v4.2.1` | `4562ce8aa35bd5ecd98cd5e262e3da2af96476f6` | `dist/jspdf.umd.min.js` | 420 165 | MIT (`jspdf-4.2.1/LICENSE`) |
| `svg2pdf.js-2.9.0/svg2pdf.umd.min.js` | https://github.com/yWorks/svg2pdf.js | `v2.9.0` | `4c57644c9e766d7c62a7189cc9a04687a6cd62ee` | `dist/svg2pdf.umd.min.js` | 87 804 | MIT (`svg2pdf.js-2.9.0/LICENSE`) |

Empreintes (SRI, celles du HTML de la page) :

| Fichier servi | sha384 (attribut `integrity`) | sha256 (index npm de jsDelivr) |
|---|---|---|
| `opentype.js-1.3.4/opentype.min.js` | `sha384-3TaxGqyHrMuRIWY5Z5WHNIzgNRqGIUJE+mk6tm+g1wkm9Ux2kUyOLfy9AsNWXA6u` | `wPnHyoXhgHWogZ5f4t7m4dU1+aImn1MU82zOlKGDrbo=` |
| `jszip-3.10.1/jszip.min.js` | `sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG` | `rMfkFFWoB2W1/Zx+4bgHim0WC7vKRVrq6FTeZclH1Z4=` |
| `jspdf-4.2.1/jspdf.umd.min.js` | `sha384-qovJwSBbRDPP5cEjCp8S0UP66wrvnjaa60XMOGzTNanrThcrGfXfnZkvgY8N1KT3` | `5lUfzcMvCdaFOyxRJtGNAdlEfg2mGKQaEevu4PbCDVQ=` |
| `svg2pdf.js-2.9.0/svg2pdf.umd.min.js` | `sha384-vNyMZsDT/d+7kwFpauX34njiwXMRe3ZxsLNeO1NooSoUpIkeO77S39xRAJ4VQ+D2` | `hNgbHhVkGr1SScMR7MrtTFGrT0CDkViJvl0nn1K6s78=` |

Ces fichiers incluent aussi le code des dépendances déclarées dans le `package.json` de chaque projet à l'étiquette (par exemple
pako dans JSZip, nommé dans son en-tête) ; les avis de licence que les auteurs ont mis dans les fichiers y sont conservés tels
quels (en-têtes `@license` de jsPDF ; le fichier minifié de svg2pdf.js 2.9.0 n'a plus d'en-tête : sa licence MIT est le fichier
`LICENSE` copié à côté, du même commit).

### Mise à jour du 17 décembre 2026 : jsPDF 2.5.1 → 4.2.1, svg2pdf.js 2.2.3 → 2.9.0
jsPDF 4.2.1 est la dernière version publiée. Les avis de sécurité de jsPDF de 2026 (CVE-2026-25535 : GIF malveillant dans
`addImage` ; CVE-2026-25755 : `addJS` ; CVE-2026-25940 : AcroForm ; CVE-2026-31938 : `output(…newwindow)`) touchent **toutes les
versions avant 4.2.0 ou 4.2.1, 3.0.4 comprise** : la branche 3.x n'en sort pas, d'où la 4.2.1. La Trousse n'utilise aucune de ces
fonctions et ne donne à jsPDF que nos propres SVG ; la mise à jour enlève quand même les versions signalées. Changements incompatibles
annoncés : 3.0.0 retire Internet Explorer, 4.0.0 limite l'accès aux fichiers dans la version Node ; rien pour notre usage (`jsPDF`,
`text`, `roundedRect`, `splitTextToSize`, `output("blob")`, `doc.svg` de svg2pdf.js). svg2pdf.js 2.9.0 (dernière version) déclare
jsPDF `^4.0.0 || ^3.0.0 || ^2.0.0` (`peerDependencies` de son `package.json` à l'étiquette). Octets vérifiés : fichiers de `dist/`
versés dans git à l'étiquette, identiques (sha256, taille) à ceux de npm dans l'index de jsDelivr. PDF comparés avec ceux de 2.5.1
(mêmes pages, texte de la fiche en Helvetica, logos en tracés vectoriels) par `tools/e2e_site.py`.

Anciennes versions, gardées **jusqu'au déploiement du Worker** (la page servie par le Worker d'avant pointe encore vers elles), puis à
retirer (étape 4 ci-dessous) :

| Fichier servi | Dépôt officiel | Étiquette | Commit | Octets | sha384 | sha256 |
|---|---|---|---|---|---|---|
| `jspdf-2.5.1/jspdf.umd.min.js` | https://github.com/parallax/jsPDF | `v2.5.1` | `7315ccbb54fdf47a3498cfb3c9f757da5c450242` | 364 463 | `sha384-JcnsjUPPylna1s1fvi1u12X5qjY5OL56iySh75FdtrwhO/SWXgMjoVqcKyIIWOLk` | `mMzxeqEMILsTAXYmGPzJtqs6Tn8mtgcdZNC0EVTfOHU=` |
| `svg2pdf.js-2.2.3/svg2pdf.umd.min.js` | https://github.com/yWorks/svg2pdf.js | `v2.2.3` | `59afbc87f1cc51b872d71597d891ce097198382b` | 84 587 | `sha384-HoxAKaOOcVifYbcey45SDVl9ja1q3b04qwykef9f6tzQAkkmNNGH3lclNdTquUX9` | `/fu/JNQ0/mU/elU71SCTF3cC3bKFpXUI8oy6PzA6M/Y=` |

Les fichiers se terminent par `//# sourceMappingURL=…` (octets d'origine gardés) : les cartes de source ne sont pas copiées ; seuls
les outils de développement du navigateur les demandent, jamais la page.

## Mettre à jour une bibliothèque
1. `git clone --depth 1 --branch <étiquette> https://github.com/<dépôt>.git` dans un dossier vide hors du dépôt ; copier le
   fichier de `dist/` et la licence dans un **nouveau** dossier `assets/vendor/<nom>-<version>/` (une adresse ne change jamais
   de contenu).
2. `openssl dgst -sha384 -binary <fichier> | base64` : nouvelle empreinte dans `worker/src/kitpage.js` (`KIT_LIBS`) et ici
   (commit, octets, sha384, sha256).
3. `node worker/test.mjs`, puis le parcours de la Trousse dans `tools/e2e_site.py` (fichiers fabriqués dans le navigateur).
4. Publier le site (GitHub Pages) avant ou avec le Worker : la page du Worker pointe vers ces fichiers. Retirer l'ancien dossier
   seulement après le déploiement du Worker.
