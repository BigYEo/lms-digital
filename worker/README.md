# Réception des demandes et paiements — Cloudflare Worker

Reçoit les demandes de l'assistant de `/soumission/`. Le site envoie la demande en JSON à `https://api.lmsdigital.ca/demande`.

## Grille 3 (19 décembre 2026) : un seul prix, forfait annuel, offre courte

Décisions de Simon : plus aucun solde (ni prix de lancement, ni prix régulier) ; sites à 299 $, 799 $ et 1 999 $ ; l'hébergement se
paie **par année**, dans un seul forfait annuel de 149 $ (hébergement, nom de domaine .ca, sécurité, surveillance) ; le client ne voit
qu'une offre courte ; le reste est « sur mesure », chiffré à la demande.

- **Demandes de l'assistant** : `projet.grille === 3`. Sans ce champ (demande reçue avant, vieille page ouverte), les règles d'avant
  s'appliquent telles quelles (option avancée au choix, mise en ligne payante, déménagement d'un site en fichiers HTML) : les sections
  plus bas qui parlent de prix de lancement, d'Hébergement, de Courriel pro, de Tranquillité, de Croissance ou du configurateur
  décrivent ce comportement gardé pour les demandes en cours. Une soumission figée (`figer.js`) garde ses prix, quels qu'ils soient.
- **Gammes** (`gammes[].comprend`, `stripe.js › OPTIONS_DE_GAMME`) : Minimaliste = rendez-vous, soumission avec calcul, paiements ;
  Haut de gamme = les mêmes, plus rédaction et version anglaise. Une fonction comprise que le client n'a pas demandée arrive dans
  `projet.inclus_retires` : jamais facturée, pas produite.
- **Forfait annuel** (`forfaits[annuel]`, `periode: "annee"`) : abonnement Stripe **annuel**, à part des forfaits mensuels (clé
  d'idempotence `lms-abonnement-<id>-annuel` ; les mensuels gardent `lms-abonnement-<id>`), démarré à la mise en ligne
  (`index.js › demarrerForfaits`, une ligne `factures` par abonnement). La soumission, le contrat et les courriels le montrent dans
  « Chaque année, à part ». Rappel de renouvellement : `domaines.js` (objet « Votre domaine … et votre forfait annuel se renouvellent bientôt »).
- **Mise en ligne** : comprise dans le forfait annuel (ligne à 0 $, « Compris »), niveau déduit par le serveur (`boutique` si le site
  vend, sinon `legale`) ; sans forfait annuel : aucune, les fichiers du site sont remis (`alertesCommande` le dit à la production).
- **Boutique** : gamme Minimaliste au moins, option `boutique` requise (1 299 $ en tout).
- **Sur mesure** (`options` des groupes `technique`, `etude: true`) : jamais de prix affiché ; l'assistant envoie
  `depart: "particulier"` et `sur_mesure: { besoins, description, budget, echeance, site_actuel }` (`parcours.js › paSurMesure`) ;
  la demande part à l'étude, la production répond par un retour `etude_soumission` (prix ferme en 24 h). Les montants du catalogue
  pour ces articles sont des prix de départ internes, retirés du catalogue servi au navigateur (`tools/build.py › catalogue_public`).
- **Site actuel** : « le refaire » = un site normal, reprise comprise (`migration`, 0 $) ; tout autre but : étude.
- **Retirés de la vente** : Hébergement mensuel, Courriel pro, Tranquillité, Croissance, option Galerie, mises en ligne payantes,
  prix réguliers. Les abonnements déjà vendus ne sont pas touchés (aucun n'est modifié ni annulé par la synchronisation).


- **Enregistre** chaque demande dans une base D1 (gratuite) ;
- **Limite les abus** : 5 demandes par 10 minutes par visiteur, champ piège pour les robots, origines autorisées seulement ;
- **Reconnaît les doublons** : un nouvel essai de la même demande (même référence, même appareil, 30 minutes) reçoit la même réponse, sans deuxième demande ni courriel (voir « Fiabilité de la commande ») ;
- **Ne garde pas l'adresse IP dans sa base** : seulement une empreinte salée (les journaux techniques du Worker, chez Cloudflare, la gardent 7 jours au plus : voir la politique de confidentialité, section 8) ;
- **Envoie les courriels** (accusé de réception au client et avis à info@) avec ZeptoMail, dès que le secret `ZEPTO_TOKEN` existe, sous un plafond commun par jour avec priorités (voir « Courriels : plafond commun ») ;
- **Page privée** `https://api.lmsdigital.ca/admin` (clé `ADMIN_KEY`, longue et aléatoire : 32 caractères ou plus) pour voir les demandes et changer leur statut ; CSP stricte (seuls les scripts de la page, par empreintes SHA-256) ; toute réponse du serveur reçoit aussi `nosniff`, HSTS, `Referrer-Policy: no-referrer` et, pour une page qui ne règle pas son intégration, `X-Frame-Options: DENY` (`entetesSurete`, `index.js`) ;
- **Page de la Trousse de marque** `/s/<jeton>/kit` (et l'exemple `/kit/exemple`, `src/kitpage.js`) : les fichiers sont fabriqués dans le navigateur avec opentype.js, JSZip, jsPDF et svg2pdf.js, **auto-hébergés** sur lmsdigital.ca (`assets/vendor/`, provenance et empreintes dans `assets/vendor/SOURCES.md`), chacun avec son empreinte `integrity` (sha384) ; aucun CDN tiers. Comme la page partage l'origine de `/admin`, elle a sa propre CSP stricte (`cspKit`) : scripts de `lmsdigital.ca/assets/js/` et `/assets/vendor/` et le script en ligne par son empreinte, polices du kit lues sur `lmsdigital.ca/assets/fonts/kit/`, images `blob:` pour les PNG, rien d'autre ;
- **Détruit** chaque jour ce qui est arrivé à l'échéance de la politique de confidentialité : demandes non retenues de 12 mois, dossiers clients fermés (fermeture automatique), tables liées, factures après 6 ans, dossiers du dépôt de production (voir « Conservation et destruction des renseignements (Loi 25) » ; simulation au premier déploiement) ; avertit le client 14 jours avant la destruction d'un dossier fermé automatiquement ; exporte (JSON) ou détruit sur demande le dossier d'une personne (voir « Accès, portabilité et destruction sur demande »).
- **Surveille les sites clients** en ligne (aux 5 minutes), avise LMS d'une panne et envoie chaque mois un rapport au client (voir plus bas).
- **Typographie québécoise** (`src/typo.js`, mêmes règles que le site : `data/typo.json`) : espace insécable avant « : ; ? ! » et « » », après « « », entre un nombre et « $ », « % », « h » ou « min », dans les milliers (1 299 $) et dans « 9 h 30 ». Appliquée à la sortie : toute page `text/html` (texte entre les balises seulement, dans `fetch`) et chaque courriel (objet et corps, dans `envoyerZepto`, en vrais caractères, jamais d'entité HTML). Le texte que les scripts des pages écrivent dans le navigateur (widget de clavardage, panier, questionnaire, accès, Trousse) passe par `lmsFr()` (`TYPO_CLIENT`). Quelques dizaines de microsecondes par page.
- **Stripe** (dès que le secret `STRIPE_KEY` existe) :
  - bouton « Synchroniser le catalogue Stripe » : crée les produits et les prix depuis `data/catalogue.json` (un seul prix par article : clés `lms_<article>_unique`, `_mensuel` pour un forfait mensuel ou la mensualité d'une option, `_annuel` pour le forfait annuel) ; une passe de ménage, après le dernier article, retire de la vente (`active: false`, 30 par appel) les prix dont la clé n'est plus voulue (`_lancement`, `_regulier`, articles retirés) ; les produits ne sont jamais archivés ;
  - changement de prix (nouvelle `version` du catalogue) : la synchronisation automatique (aux 5 minutes) crée un nouveau prix Stripe pour chaque montant changé, lui transfère la clé et retire l'ancien prix ; les abonnements déjà vendus gardent leur prix. Aucun prix ne change à une date ;
  - boutons « Facturer le dépôt (50 %) », « Facturer le solde », « Facturer la commande » (marque seule) : le serveur reprend les lignes **figées à la soumission** (voir « Prix figés » ; à défaut, le catalogue du jour, alors figé à cette facture), ajoute les ajustements, TPS + TVQ (QC) ou TVH (ON), et Stripe envoie la facture au client avec un lien de paiement ;
  - bouton « Démarrer les forfaits mensuels » (ou retour `mise_en_ligne_faite` de la production, même fonction) : abonnement Stripe aux montants figés, facture envoyée chaque mois ;
  - `/stripe/webhook` : une facture payée met à jour la page /admin, la demande passe à « client » après le dépôt, et un avis part vers info@ (si ZeptoMail est configuré).
    Chaque événement est traité **une seule fois** (`fiUneFois`, `src/fiabilite.js`, table `stripe_evenements`, aussi pour `/stripe/connect/webhook`) :
    Stripe livre « au moins une fois » ; un double répond 200 sans renvoyer le « Merci » ni réécrire `commande.json`, une livraison simultanée
    reçoit 409 (Stripe réessaie), une erreur rend 500 et libère l'événement. Un événement plus vieux arrivé en retard ne remplace jamais un statut
    définitif (`paid`, `void`, `canceled`). Ids effacés après 35 jours par la tâche quotidienne.

## Liens de partage des aperçus (`src/partage.js`)
`GET https://api.lmsdigital.ca/v?nom=<entreprise>&modele=<id>&ville=<ville>` : le lien à envoyer à un prospect. GitHub Pages sert les
mêmes balises Open Graph pour `/sites/?nom=…` que pour `/sites/` ; ce lien a les siennes : `og:title` « Un exemple de site web pour
<nom> », `og:description` (accroche et texte du modèle, ville, délai de la gamme), `og:image` = `https://lmsdigital.ca/assets/img/partage/modeles/<id>.jpg?v=<version du catalogue>`
(faite par `tools/partage.py`, sans nom de prospect), `og:url` = le lien lui-même. Puis le visiteur arrive tout de suite sur
`https://lmsdigital.ca/sites/` (ou `/boutique/` pour une boutique) avec les mêmes paramètres : meta refresh 0, `location.replace`
(script autorisé par son empreinte dans la CSP) et un lien visible. Aucun suivi, aucune sous-requête, environ 10 µs de calcul.
- Modèle absent du catalogue : image et titre génériques, paramètre retiré. Nom et ville : mêmes règles que `site.js` (caractères de
  contrôle, invisibles et de direction retirés, 60 caractères), toujours échappés. Destination toujours construite sur
  `https://lmsdigital.ca/` avec les paramètres validés : aucune redirection ouverte.
- Robots d'aperçu (iMessage se présente comme `facebookexternalhit`, WhatsApp, Slack, LinkedIn, X, Discord, Telegram…) : même page,
  mêmes balises, sans redirection automatique (Apple : les aperçus ne suivent ni les meta refresh ni le JavaScript ; Facebook lirait
  sinon la page d'arrivée). `Vary: User-Agent`, `Cache-Control: public, max-age=3600`, `X-Robots-Tag: noindex, nofollow`.
- `robots.txt` du serveur : `Allow: /v`, tout le reste fermé (Facebook, LinkedIn, X et Slack lisent robots.txt avant un aperçu).
- Liste de liens : `python3 tools/liens_partage.py <liens.csv> <sortie.csv>` (sortie hors du dépôt, qui est public).
- Un aperçu déjà vu reste en cache dans iMessage (par adresse) : pour en forcer un nouveau, envoyer l'adresse avec un paramètre de plus
  (ex. `&r=2`), ignoré par le serveur et le site.

## Soumission en ligne
Un panier standard reçoit sa soumission dès la demande (voir « Parcours d'achat » plus bas). Sur /admin, « Créer la soumission en ligne »
donne aussi un lien privé (valide 30 jours), par exemple après une soumission expirée.
La page montre les lignes figées à l'émission (voir « Prix figés »), les taxes, le dépôt, les forfaits mensuels, les conditions
et « Prix garantis jusqu'au <échéance> » (« jusqu'à la livraison » une fois acceptée).

**Montants : les factures font foi, un seul calcul** (`stripe.js › facturesCents`). Un site se paie en deux factures Stripe (dépôt : la
moitié de chaque ligne, `part` ; solde : l'autre moitié), une marque ou un site déménagé en une (complet) ; Stripe taxe chaque ligne de
chaque facture et arrondit au cent. Le total du contrat est donc la **somme des factures** et ses taxes, celles des deux factures
additionnées : **dépôt + solde = total, au cent près**. Avant le 19 décembre, le total taxait les lignes entières et le solde était
« total moins dépôt » : la facture du solde dépassait le contrat de 1 à 5 ¢ (159,82 $ au lieu de 159,81 $ ; TVH : 698,36 $ au lieu
de 698,32 $). Mêmes montants partout : page `/s/<jeton>` et courriels (`soumission.js › chiffrer` : `premier`, `reste`, `total`, `tx`),
exemplaire du contrat (`parcours.js › paContrat`), avis « Soumission acceptée » (total, premier paiement, solde), prix figés
(`figer.js › fgAvecTaxes` : `base`), solde annoncé avec l'aperçu (`retours.js › rtSuite`) et configurateur (`site.js › totaux`, même règle).
Les mensualités : une facture par mois, taxes par ligne, comme avant. Test : « Argent » de `test.mjs` (1 500 paniers QC et ON, demi-cents,
rabais, lignes figées ; puis 5 commandes de bout en bout jusqu'aux deux factures).
Le client donne l'adresse de son entreprise et coche « J'accepte » : l'acceptation est enregistrée (date, empreinte d'IP), la facture du dépôt
(ou du paiement complet pour une marque seule) est créée dans Stripe et il arrive sur la page de paiement.

### Adresse d'affaires et taxes (TVH de l'Ontario)
Règle (ARC, mémorandum TPS/TVH 3-3-6 ; registre juridique « tax-ontario-lieu-fourniture », *à valider par le comptable*) : un service est
fourni dans la province de l'**adresse** d'affaires (ou du domicile) du client obtenue dans le cours normal des affaires ; un courriel ou une
adresse IP ne compte pas. Le configurateur ne demande que la province (« Province de l'entreprise ») ; l'adresse est demandée à l'acceptation.

- **Formulaire d'acceptation** (`/s/<jeton>`, sans script) : « Adresse de votre entreprise », trois champs (`rue` `autocomplete="street-address"`,
  `ville` `address-level2`, `code_postal` `postal-code`), préremplis avec l'adresse déjà gardée ou ce que le client vient de taper, puis la case
  et le bouton. Avis sous les champs (Loi 25) : à quoi sert l'adresse, combien de temps elle est gardée, lien vers la politique (§ 3, 4 et 8).
  Une soumission acceptée avant cette mise à jour et pas encore facturée demande l'adresse avant de créer la facture (bouton « Payer »).
- **Province** : déduite de la première lettre du code postal (`soumission.js › adrProvince` : G, H, J → QC ; K, L, M, N, P → ON ; X0A à X0C → NU…).
  Validation : numéro et rue, ville, code postal canadien (`adrValider` ; une case postale convient). Erreur : 400, message en haut, champ en
  `aria-invalid`, rien à retaper, rien d'accepté ni de facturé.
- **Taxes** (`adrRegion`) : Québec → TPS + TVQ, Ontario → TVH 13 %. Si la province de l'adresse n'est pas celle choisie au départ, la page
  revient avec « Votre adresse est en Ontario : les taxes changent », le nouveau total, le nouveau dépôt et les mensualités (avec les anciens
  montants), le détail déjà recalculé et le bouton « Confirmer et payer le dépôt · <nouveau montant> » (champ caché `taxes`). Rien n'est
  accepté, enregistré ni facturé avant ce deuxième geste : jamais de changement silencieux du montant. Code postal corrigé vers la province de
  départ : aucune taxe ne change, acceptation directe.
- **Hors Québec et Ontario** : comportement d'avant gardé (le configurateur n'offre que QC et ON ; le serveur traite toute autre valeur comme QC) :
  taxes de la province choisie au départ, aucune étape de plus ; l'adresse est gardée telle quelle (province BC, AB…) et l'avis
  « Soumission acceptée » à `NOTIFIER` dit « À vérifier : adresse hors Québec et Ontario… à valider avec le comptable avant d'encaisser ».
- **Où elle est gardée** : `demandes.donnees.adresse_affaires` = `{ rue, ville, code_postal, province, recueillie_le, region_choisie? }`
  (`region_choisie` seulement si la province a changé), et la province de la demande suit l'adresse : la colonne `demandes.region` **et**
  le projet (`donnees.region`, repris tel quel dans `commande.json › projet`), dans la même écriture (`SQL_ADRESSE`, `json_set`). Même conservation,
  même exportation (`/admin/export`, ligne `demande`) et même destruction que le reste de la demande. Les prix figés gardent leurs lignes ;
  seules leurs taxes passent à la province de l'adresse (`figer.js › fgRegion`, une écriture, seulement si la province change). Pas dans
  `commande.json` (la production n'en a pas besoin) ; l'archive comptable garde la province seulement.
- **Stripe** : le client Stripe est créé avec l'adresse complète (`address.line1`, `city`, `postal_code`, `state`, `country`) : elle
  s'imprime sur ses factures. Aucun appel de plus (elle part avec la création ; clé d'idempotence `lms-client-<demande>-<code postal>`).
  Un client Stripe créé avant l'adresse (facture directe dans /admin) n'est pas mis à jour : corriger son adresse dans Stripe au besoin.
- **Avis à LMS** : « Adresse d'affaires : … », et « Taxes : TVH (Ontario), selon l'adresse ; province choisie au départ : Québec. Le client a vu
  et confirmé le nouveau montant. » quand elle a changé.
- **Coût** : acceptation dans la même province : 1 écriture D1 de plus (11 allers-retours D1 en tout + 4 appels Stripe + 1 par ligne + 1 courriel) ;
  province changée : 1 de plus (prix figés). Aucun appel réseau ajouté.

## Parcours d'achat : de la demande au paiement (`src/parcours.js`)

Décision : **paiement immédiat, sauf le sur mesure.** Est « sur mesure » un panier de site qui contient au moins une option marquée
`"etude": true` dans `data/catalogue.json` (aujourd'hui : `gestion`, `config3d`, `fournisseur`). Le Worker lit le catalogue intégré
au déploiement : changer un drapeau `etude` demande un nouveau déploiement (automatique à la poussée sur `main`).

**Panier standard** (Trousse de marque comprise), avec `STRIPE_KEY` et une commande valide (articles connus, total positif) :
- `POST /demande` crée la soumission tout de suite et répond `201 { ok, ref, soumission: "https://api.lmsdigital.ca/s/<jeton>" }` ;
- même protection que pour le kit : le lien n'est renvoyé qu'au même appareil (empreinte d'IP salée de la demande). Un renvoi du même
  appareil dans les 30 minutes donne `200 { ok, ref, doublon: true, soumission }` (voir « Fiabilité de la commande ») ; la même référence
  d'un autre appareil devient une autre demande, sous une nouvelle référence du serveur (jamais le lien de la première) ;
- le client reçoit **la soumission par courriel** à la place de l'accusé « maquette d'ici 48 h » : les 4 étapes, un seul lien, le dépôt,
  le solde à l'approbation, la date de validité. LMS reçoit l'avis habituel, avec le lien envoyé ;
- sans `STRIPE_KEY` ou si la commande ne se chiffre pas : rien ne change (accusé de réception, soumission créée dans /admin).

**Panier sur mesure** (avec ou sans Stripe) :
- réponse `201 { ok, ref, etude: true }`, aucune soumission ; la demande passe au statut `etude` (« À l'étude » dans /admin) ;
- courriel au client : accusé, soumission d'ici 24 h, les 4 étapes qui suivent, rien à payer d'ici là ;
- avis à `NOTIFIER` : options à étudier, échéance (24 h), coordonnées, message ;
- **file de production** (table `sortie`, poussée vers `BigYEo/lms-production` comme le questionnaire) : `clients/<demande>/etude.json`
  avec `client`, `message`, `options_etude` (prix de départ), `panier` (le projet complet), `calcul` (lignes au prix de départ),
  `echeance` et `a_faire`.

**Production quotidienne de Claude, pour chaque `clients/<demande>/etude.json` sans `cadrage.md`** :
1. Rédiger `clients/<demande>/cadrage.md` : besoins, livrables, hypothèses, exclusions, prix proposé et pourquoi.
2. Ajuster le prix, s'il diffère du prix de départ (montants avant taxes ; supplément positif, rabais négatif) :
   /admin › la demande › « Ajuster le prix », ou
   ```
   curl -X POST https://api.lmsdigital.ca/admin/ajustements -H "Authorization: Bearer $ADMIN_KEY" -H "Content-Type: application/json" \
     -d '{"id":"LMS-261216-AB12","lignes":[{"nom":"Application de gestion : routes et suivi des passages","montant":400}]}'
   ```
3. Envoyer la soumission : /admin › « Envoyer la soumission » (bouton des demandes sur mesure), ou
   ```
   curl -X POST https://api.lmsdigital.ca/admin/soumission -H "Authorization: Bearer $ADMIN_KEY" -H "Content-Type: application/json" \
     -d '{"id":"LMS-261216-AB12","envoyer":true}'
   ```
   Réponse `{ ok, url, envoye: true, a }` ; sinon `{ ok, url, envoye: false, raison }` (courriels pas branchés, contact par téléphone,
   soumission déjà acceptée) : envoyer alors le lien soi-même. La demande passe à « soumission » ; le courriel reprend les 4 étapes.

**Page de soumission** `/s/<jeton>` : indicateur « 1 Vérifier · 2 Accepter · 3 Payer le dépôt · 4 Questionnaire » (marque seule :
« 3 Payer · 4 Télécharger » pour la Trousse de marque, « 4 Démarrage » sinon) et un seul gros bouton par état :

| État | Étape mise en évidence | Bouton |
|---|---|---|
| Pas acceptée | 1 Vérifier | « Accepter et payer le dépôt » (adresse de l'entreprise et case des conditions, puis Stripe en un geste ; taxes changées par l'adresse : « Confirmer et payer le dépôt », voir « Adresse d'affaires et taxes ») |
| Acceptée, pas payée | 3 Payer le dépôt | « Payer le dépôt maintenant » (page de la facture Stripe ; créée au besoin) |
| Dépôt payé | 4 Questionnaire (ou Télécharger) | « Remplir le questionnaire de démarrage » (ou « Télécharger votre Trousse de marque ») |
| Questionnaire reçu | tout est fait | aucun, sauf « Payer le solde » quand la facture du solde est ouverte |
| Expirée | aucune | « Demander une nouvelle soumission » (courriel) |

Près du bouton : paiement par Stripe (carte ; Apple Pay et Google Pay si l'appareil les offre), solde seulement à l'approbation,
délai et séries de corrections de la gamme, numéros de TPS et TVQ, date de validité. Aucun script ; lisible au cellulaire ; imprimable.
Le paiement reste la facture Stripe (`hosted_invoice_url`) : Stripe n'y renvoie pas le client, d'où la phrase « rechargez cette page »
et le courriel du questionnaire envoyé par le webhook.

**Contrat à distance** (LPC, art. 54.4 à 54.7 ; un particulier peut acheter, ex. la Trousse de marque) :
- avant la case « J'accepte », le bloc « Avant d'accepter » : annulation et remboursement propres à la commande (`soumission.js › soAnnulation`,
  conditions art. 14 : Trousse non remboursable une fois téléchargée, dépôt d'un site, Logo express et Image de marque, frais de tiers, mensualités),
  vendeur et son adresse, conditions dans leur version permanente, « Écrivez-nous » pour corriger ; chaque ligne avec ce qu'elle comprend
  (`stripe.js › descriptionLigne`, figée avec les prix) ;
- version des conditions (`catalogue.json › entreprise.legal_maj`) notée avec les prix figés à l'émission, gardée à l'acceptation
  (`prix_figes.prix.conditions`, `commande.json › prix_figes.conditions`, /admin), dans le pied de la facture Stripe ;
- après le premier paiement (webhook), UN courriel au client (`parcours.js › paCourrielPaye`, priorité critique) : merci, la suite (questionnaire,
  Trousse à télécharger, accès au site actuel, ou début du travail), puis l'exemplaire du contrat (`paContrat`) : parties, lignes, taxes, total,
  paiement, mensualités, délai, annulation, lien permanent des conditions acceptées et de la soumission imprimable. Un site n'en reçoit pas un de
  plus qu'avant (le « Merci » du dépôt l'emporte) ; la Trousse, le Logo express et l'Image de marque reçoivent enfin le leur.
- livraison des fichiers de marque (LPC, art. 54.4 i et j) : `catalogue.json › createur_marque.forfaits[]` (`livraison`, `formats`, et pour le Logo
  express et l'Image de marque `propositions`, `corrections`, `delai_final`) ; une phrase (`stripe.js › livraisonMarque`) dans « Avant d'accepter »,
  « Bon à savoir » et l'exemplaire du contrat, la même que l'article 7 des conditions (`tools/build.py › MARQUE_FORFAITS`).

**Marque à produire** (Logo express, Image de marque complète ; `stripe.js › forfaitMarque(cat, p, true)`, `marqueAProduire` pour une marque seule) :
1. Soumission : étape 4 « Questionnaire », livraison dite avant la case, « Après le paiement » en 4 étapes.
2. Paiement (webhook) : `commande.json` en file (bloc `marque` : livrables, création du client ; `a_faire` : attendre le questionnaire, livrer par
   `marque_livree`) et le courriel après paiement (`paCourrielPaye`, `marque: true`) donne le lien `/s/<jeton>/depart`. Aucun courriel de plus.
3. Questionnaire de marque (même route, même table `departs`, mêmes fichiers et même file que le questionnaire de démarrage ; `depart.js ›
   pageMarque`, `QUESTIONS_MARQUE`) : nom à mettre dans le logo et secteur (obligatoires), slogan, ce qu'on garde de la création, couleurs et styles
   aimés et à éviter, exemples, logo actuel et `MAX_IMAGES_MARQUE` images ; Image de marque : cartes et papeterie, véhicule. À l'envoi :
   `questionnaire.json` de type `marque` (`ficheMarque` : `forfait`, `livrables`, `echeance_propositions` = délai du forfait en jours ouvrables après
   la réception, `creation`, `questions`, `fichiers`, `consigne`) et un avis à LMS (priorité basse). Avec un site, `questionnaire.json › marque` donne
   les mêmes livrables et l'échéance, et l'avis « Questionnaire reçu » à LMS la dit aussi (« Propositions promises au client : … au plus tard le … »).
4. Livraison : retour `marque_livree` (section « Retours de la production »), seulement dans l'ordre : propositions, séries de corrections 1, 2…,
   finale ; page de suivi `/s/<jeton>/suivi` (section « Votre marque ») et téléchargement privé `GET /s/<jeton>/fichiers/<nom>`.
5. Réponses du client **sur la page de suivi** (section « Retours de la production », « Réponses de marque ») : « J'approuve la proposition n » ou
   « J'approuve la version corrigée » (avec une page de confirmation) et « Mes corrections » (une série : texte, images). Chaque réponse est notée
   (trace `marque_reponse`) et part à la production dans `clients/<demande>/marque/reponses/` ; LMS est avisée. Répondre au courriel reste possible.
6. /admin : une ligne « Marque » sur la carte de la commande : questionnaire reçu, propositions promises au plus tard le …, dernière livraison,
   réponse du client en attente (série reçue, hors forfait ; approuvée et fichiers finaux au plus tard le …).

**Jours ouvrables** (`depart.js › joursOuvrables`, seul calcul des délais promis aux clients en jours ouvrables : échéance des propositions,
fichiers finaux après l'approbation, échéance de l'aperçu d'un site) : du lundi au vendredi, heure du Québec, **sans les jours fériés du Québec** (la liste des rendez-vous,
`rdv.js › rvFeriesQuebec`, CNESST : jamais une échéance le 25 décembre ou le 1er janvier ; le 26 décembre n'en est pas un).
`depart.js › echeanceDelai` lit le délai du catalogue : « 7 jours ouvrables » → `joursOuvrables` ; « 3 à 5 semaines » (Haut de gamme) → la borne
haute en semaines du calendrier (5 × 7 jours), ramenée au dernier jour ouvrable qui ne la dépasse pas (même `jourOuvrable`) : jamais plus tard que
ce que le client a lu.

**Rappel doux** (tâche aux 5 minutes, de 9 h à 19 h, heure du Québec, 3 par passage) : un seul courriel, 48 h après la création d'une
soumission ni payée ni expirée (acceptée sans paiement : « Dernière étape : le dépôt »), si la demande n'est ni « client » ni « fermée ».
Une soumission de plus de 7 jours n'est jamais relancée (pas de rafale au déploiement). Chaque rappel est noté dans `soumission_rappels`
(`cle` = demande|date de la soumission, jamais le jeton), même en échec : jamais deux rappels. Notes effacées après 90 jours.

**Site (configurateur, `assets/js/site.js`)** : la réponse peut contenir `soumission` pour tout panier standard (plus seulement le kit)
et `etude: true` pour le sur mesure ; le message de fin et le bouton doivent suivre (« Voir ma soumission et payer le dépôt » ;
« Votre soumission arrive d'ici 24 h »).

**Options d'un modèle** (`catalogue.json › templates[].inclus`) : des recommandations cochées d'avance dans le configurateur, que le client
peut décocher. Le serveur (`stripe.js › lignesProjet`) facture exactement `projet.options`, sans jamais rajouter celles du modèle ; une option
envoyée deux fois compte une fois ; celles comprises dans la gamme (`OPTIONS_DE_GAMME` : Rédaction et Version anglaise en Haut de gamme, même
règle que `site.js › INCL_GAMME`) ne sont jamais facturées. Ajoutées d'office (`stripe.js › optionsEffectives`) : la Migration d'un site actuel
refait (ci-dessous) et une option **requise** par le modèle (`templates[].requises`, ex. la Boutique de `boutique-dropshipping` : sans elle, rien
à vendre ; verrouillée dans le configurateur, comptée une fois).
`stripe.js › optionsModele` donne les options du modèle gardées et retirées : ligne « Options du modèle retirées par le client » dans l'avis
à `NOTIFIER`, et `modele: { id, nom, recommandees, gardees, retirees, retirees_noms, sans_option }` dans `commande.json` (la production fait ces
sections sans la fonction retirée ; `sans_option` : la phrase du configurateur qui dit au client ce que le site fait à la place,
`templates[].sans_option`). Le prix « dès » d'un modèle (`/sites/`, configurateur) reste celui du modèle complet : un prix de départ recommandé.

**Options comprises dans la gamme** (`OPTIONS_DE_GAMME`, Haut de gamme : Rédaction des textes et Version anglaise) : cochées d'avance dans le
configurateur, « Comprise dans le Haut de gamme · 0 $ », et **décochables** (le client peut ne pas en vouloir : site en français seulement,
il écrit ses textes) ; le total ne bouge pas. Retirées, elles partent dans `projet.inclus_retires` (ex. `["anglais"]`) ; le serveur ne garde
que celles que la gamme comprend vraiment (`stripe.js › inclusRetires` : autre option, autre gamme ou valeur qui n'est pas une liste :
ignorée) et ne les facture jamais, gardées ou retirées, même si une requête forgée les met aussi dans `options`. `stripe.js › inclusGamme`
donne `gamme: { id, nom, inclus, inclus_gardes, inclus_retires, inclus_retires_noms, sans_inclus }` dans `commande.json` et `etude.json`
(présent pour toute gamme qui comprend des options, même quand rien n'est retiré) et la ligne « Compris dans le Haut de gamme, retiré par
le client (prix inchangé, à ne pas produire) » de l'avis à `NOTIFIER`. `sans_inclus` : la phrase que le client a lue
(`catalogue.json › gammes[].sans_inclus`). La production ne fait pas ce qui est retiré : `anglais`, aucune version anglaise ni bouton FR / EN ;
`redaction`, les textes du client, corrigés et mis en page, sans réécriture (le questionnaire ne lui offre pas « Écrivez-les pour moi »).

**Ce que la ligne de la gamme comprend** (option avancée au choix du Haut de gamme : `projet.avancee`, `AVANCEE_DE_GAMME`, `avanceeDe`) :
le libellé de la ligne (`stripe.js › nomLigneGamme`, figé avec les prix) dit ce qui est compris selon les choix du client et ce qu'il a
retiré, par exemple « Design : gamme Haut de gamme (rédaction des textes, version anglaise et rendez-vous en ligne compris) » ou
« … (rédaction des textes et modèle 3D de base compris, sans version anglaise) » (le 3D compris est « de base », jamais l'option payante
« interactif ») ; une gamme qui ne comprend rien garde « Design : gamme Essentiel ». Il paraît sur la page de la soumission, dans
l'exemplaire du contrat, sur les factures Stripe (dépôt et solde), dans `commande.json › calcul` et /admin. Une soumission figée avant le
19 décembre (libellé nu « Design : gamme Haut de gamme ») reçoit ce libellé à la lecture (`lignesFigees`, d'après le projet), prix inchangé. La description de la ligne
(`descriptionLigne`) remplace « 1 option avancée au choix : … » par l'option choisie et son texte du configurateur (`gammes[].desc_inclus`) ;
retirée, elle disparaît (sa phrase « sans » suit). Avis « Nouvelle demande » et « À l'étude » : « Compris dans le Haut de gamme (à produire,
sans frais) : …, Rendez-vous en ligne (option avancée choisie) » (`ligneInclusGardes`), puis les retraits (`ligneInclusRetires`).

**Mise en ligne qui suit la vente en ligne** (`stripe.js › miseEnLigneCoherente`, même règle que `site.js › melCoherente`) : avec l'option
Boutique ou Paiements, la mise en ligne facturée est la **boutique** (conditions de vente, taxes sur les reçus, paiement branché) ; la boutique
sans option qui vend devient la **légale**. Le configurateur n'offre que les mises en ligne cohérentes ; une requête forgée ou une vieille page
est corrigée (jamais refusée : la demande n'est pas perdue) et signalée. Pas de changement après l'étude de la production (`panier_client`).

**Alertes** (`stripe.js › alertesCommande`) : bloc « À vérifier » de l'avis à `NOTIFIER`, `alertes: [...]` dans `commande.json` et `etude.json`
(liste vide : rien à signaler) : option requise ou mise en ligne corrigée d'office ; forfait Référencement local, Réseaux sociaux ou Croissance sans
forfait qui héberge le site (Hébergement ou Tranquillité) : pas une erreur, le client garde son hébergeur, mais la production lui demande
l'accès à son site ; site sans aucun forfait qui l'héberge (qui paiera l'hébergement et le domaine ?) ; **client établi hors du Québec** avec la
mise en ligne légale ou boutique (celle qui est facturée) : `alertesCommande(cat, p, region)`, region = `demandes.region` (ou `p.region` du
configurateur), et la province de `p.adresse_affaires` compte aussi (une adresse hors QC et ON garde la région choisie). Les gabarits légaux sont
écrits pour le Québec (Loi 25, LPC) : décision humaine, « hors gabarit » (annexe A.1 de lms-sites), Simon décide.

**« J'ai déjà un site »** (`depart: "existant"`, `donnees.existant = { url, but, plateforme, voie }`, textes dans `catalogue.json › existant`).
Le serveur chiffre seulement avec des articles existants, selon `stripe.js › modeExistant` (même règle dans `site.js`) :

| Mode | Quand | Lignes | Paiement |
|---|---|---|---|
| `refaire` | une gamme est choisie (but « refaire », ou « le refaire » proposé à la recommandation) | gamme + option **Migration** (ajoutée par le serveur si elle manque, jamais deux fois) + mise en ligne ; forfaits choisis | dépôt de 50 %, questionnaire (textes et photos facultatifs : repris de l'ancien site) |
| `demenager` | site en **fichiers HTML**, sans gamme, avec une mise en ligne | mise en ligne (Express) ; par mois : Hébergement, ou Hébergement + Référencement local, ou Tranquillité (un forfait qui héberge est **obligatoire**, sinon 400) | complet ; pas de questionnaire : `commande.json` (avec `site_actuel` et `a_faire`) part à la production et le client reçoit « Prochaine étape » (accès au domaine et aux fichiers). Pas de fiche du site non plus : `a_faire` donne son identifiant exact (`idSiteDe`, ex. `lms-261219-dmg1`) et le JSON de la fiche, que **Simon** crée dans /admin › Sites (PROCEDURES de lms-sites, 0.7 et 1.12) ; le serveur ne la crée jamais tout seul |
| `etude` | WordPress, Wix/Squarespace/GoDaddy/Shopify, « je ne sais pas », ou étude demandée | aucune | aucun : « Étude de votre site actuel » (`paEtude`), soumission en 24 h ; `etude.json` contient `site_actuel` |

Jamais de promesse impossible : le Worker ne sert que des fichiers statiques, donc un WordPress ou un Wix n'est jamais « déménagé tel quel »
sans étude. Adresse invalide (`stripe.js › urlExistant`) : la demande est gardée, sans soumission ni étude. Après l'étude, la production
peut répondre **sans gamme** (`etude_soumission` avec `mel_…` et un forfait qui héberge, plus une ligne sur mesure au besoin, ex. WordPress
exporté en fichiers statiques) : seulement pour une demande « existant ». Liens d'entrée : `/soumission/?existant=1` (`/forfaits/`) et
`/soumission/?existant=heberger` (`/mise-en-ligne/`).

**Stripe** : les moyens de paiement offerts sur la page de la facture sont ceux des réglages de facturation
(Paramètres › Facturation › Factures › Moyens de paiement par défaut). Vérifier que Cartes, Apple Pay et Google Pay y sont activés.

## Prix figés à la soumission (`src/figer.js`)

Une soumission émise garde ses prix, même si `data/catalogue.json` change ou que les prix réguliers commencent (1er avril 2027).

- **Ce qui est figé** (table `prix_figes`, une ligne par soumission, clé `<demande>|<émise le>`, jamais le jeton du lien) : articles,
  quantités, montants unitaires, sous-total, taux et montants de taxes, dépôt (ou paiement complet) et solde, mensualités
  (avec le produit Stripe), version du catalogue, période (`lancement` ou `regulier`) et source (`emission`, `acceptation`, `facture`,
  `migration`, `migration_jour`). Montants des lignes en dollars, `base` en cents, **sans** les ajustements.
- **Quand** : à l'émission de la soumission (`assurerSoumission` : panier standard dès la demande, ou « Créer / Envoyer la soumission »).
  Facture créée sans soumission valide (facturation directe dans /admin) : figés à cette facture, au catalogue du jour (clé `d:<demande>`).
- **Qui s'en sert** : la page `/s/<jeton>`, les courriels de soumission et de rappel, le dépôt, le solde, le paiement complet,
  « Démarrer les forfaits mensuels » (prix Stripe de la clé s'il a encore le montant figé, sinon `price_data` au montant figé, propre
  à cet abonnement), `commande.json` de la production (`prix_figes`), /admin (`calcul`, `prix_figes`) et `/admin/ajustements`.
  Les **ajustements** de /admin s'ajoutent toujours par-dessus les lignes figées, au moment du calcul.
- **Validité** (conditions, art. 2 : « Elle est valide 30 jours ») : prix garantis jusqu'à l'échéance de la soumission (30 jours,
  `VALIDITE_JOURS`). Acceptée, ou facturée (dépôt, complet ou solde) : garantis **jusqu'à la livraison** (`engage_le`). Échue sans
  acceptation ni facture : la nouvelle soumission est chiffrée au catalogue du jour et le dit en tête (« Cette soumission remplace
  celle du …, expirée le … : elle est calculée aux prix en vigueur le … ») et dans le courriel ; l'ancien lien montre toujours
  l'ancienne. La période suit toujours la date de réception de la demande (conditions, art. 2).
- **Migration douce** : une demande qui a une soumission ou une facture mais aucune ligne figée est figée au premier accès
  (page, /admin/facturer, webhook, rappel…), avec le catalogue qui était en vigueur quand on le retrouve : montant de la première
  facture (dépôt ou complet), sinon total avant taxes affiché par le site à la demande, comparés à la grille du jour puis aux
  grilles d'avant (`FG_HISTORIQUE` : 2026-12-16d à g). Sinon : catalogue du jour, `source: "migration_jour"`, et une ligne
  `Prix figés (migration) : … figée au catalogue du jour …` dans le journal du Worker. Soumission déjà acceptée : engagée à sa date
  d'acceptation ; facture déjà créée : à la date de la première facture.
- **Prochain changement de grille** : rien à faire pour les nouvelles soumissions. `FG_HISTORIQUE` ne sert qu'aux demandes
  d'avant cette mise à jour.
- **Sous-requêtes** : +1 lecture D1 par accès à une demande ; +1 écriture à l'émission et à l'acceptation ; migration : +2 une seule fois ;
  /admin : +1 pour toutes les demandes. Purge quotidienne : les lignes figées d'une demande détruite partent avec elle.

## Fiabilité de la commande (`src/fiabilite.js`)

Test réel du 16 décembre : le navigateur abandonnait à 20 s (démarrage à froid du Worker, réseau), le site ouvrait tout seul un courriel,
et le deuxième essai créait une demande en double. Trois corrections :

- **Site** (`assets/js/site.js`) : délai de 45 s, message « Envoi en cours… votre soumission arrive » après 3 s, aucun double envoi.
  En cas d'échec : bouton « Réessayer l'envoi » et, à côté, un lien « Envoyer par courriel » que le client clique lui-même (plus
  jamais d'ouverture automatique). Une même demande garde la même référence `projet.ref` et la même date à chaque essai, même après
  un rechargement (sessionStorage `lms-envoi-ref`, selon le contenu : une demande modifiée reçoit une nouvelle référence).
- **Doublons** (`POST /demande`) : une demande déjà reçue avec la même `projet.ref`, du même appareil (`ip_hash`), depuis moins de
  30 minutes → `200 { ok, ref, doublon: true, soumission? , etude? }` : même code, même lien, rien de recréé, aucun courriel renvoyé.
  Même référence d'un autre appareil, ou après 30 minutes : traitée normalement, sous une nouvelle référence du serveur si la sienne
  est prise (la référence envoyée par le site reste dans `donnees.ref` : le renvoi suivant est reconnu aussi). Deux envois simultanés :
  une seule demande. La limite anti-abus (5 demandes par 10 minutes et 20 par 24 h par appareil) et le doublon se vérifient
  **en une requête** sur l'index `idx_demandes_ip (ip_hash, recu)` ; un renvoi n'est jamais refusé par la limite.
- **Corps bornés** : `/demande`, `/f/<site>`, `/r/<site>`, `/c/<site>`, le panier de la boutique et les deux webhooks Stripe lisent
  le corps avec `fiLireBorne` (par morceaux, jamais au-delà de la borne, même sans `Content-Length`) : un corps de 100 Mo est
  refusé (413) sans remplir la mémoire (128 Mo) ni le CPU (10 ms) du Worker.
- **Appareil = préfixe /64 en IPv6** (`fiIp`) pour toutes les limites anti-abus (demandes, formulaires, réservations, liens du
  portail, assistant, panier) : un abonné reçoit 2^64 adresses, une adresse neuve par envoi ne contourne plus les limites.
  Les preuves (acceptation d'une soumission, approbation d'un site) gardent l'empreinte de l'adresse complète.
- **Démarrage à froid** : `assurerTables` lit `VERSION_SCHEMA` dans la table `meta` en **une** requête ; à jour, rien d'autre.
  Sinon (table `meta` absente, ancienne version) : toutes les créations de tous les modules (`creerTables` dans `index.js`, les
  colonnes ajoutées après coup comprises, « duplicate column » ignorée), puis la version est notée. Une version plus récente (Worker
  plus neuf pendant un déploiement) n'est jamais remplacée. La tâche aux 5 minutes fait la migration **en premier** après un
  déploiement (et rien d'autre à ce passage : 42 requêtes, sous le plafond de 50) ; une vraie demande ne la paie que si elle arrive
  avant ce passage (repli sûr). Mesure (tests) : `POST /demande` sur un isolat neuf, 54 allers-retours D1 dont 42 pour le schéma →
  13 dont 1. Le Worker crée aussi la table `demandes` et ses index (sans rien écraser) : `schema.sql` reste la référence.

**Monter `VERSION_SCHEMA`** (`worker/src/fiabilite.js`, format `AAAA-MM-JJ-n`) à chaque table, colonne, index ou rangée de
démonstration ajoutée ou changée dans `creerTables` ou un `xxTables` : sinon les bases déjà à jour ne la verraient jamais. Le test
« empreinte du schéma » (`FI_EMPREINTE` dans `worker/test.mjs`) échoue tant que ce n'est pas fait (« monte VERSION_SCHEMA »), puis
donne la ligne exacte à recopier.

## État
Déployé automatiquement par Cloudflare (Workers Builds) à chaque poussée sur `main` : dossier `/worker`, commande `npx wrangler deploy`. Base D1 `lms-demandes` reliée.

## Tester
`node worker/test.mjs` (D1 et Stripe simulés, aucun appel réel). Les assertions comparent le texte visible avec des espaces ordinaires (`r.text()` des pages et courriels capturés : espaces insécables du texte normalisées ; l'original dans `r.brut` et `m.brut`) ; la section « Typographie » vérifie les espaces elles-mêmes, et que `tools/build.py`, le navigateur et le serveur donnent le même résultat. `PAGES_DIR=<dossier>` : une page de chaque sorte, telle qu'envoyée, dans `<dossier>/typo/` (pour la regarder à 390 px).

## Brancher Stripe
1. Stripe › Développeurs › Clés API › **Créer une clé restreinte** « lms-demandes » : écriture sur Products, Prices, Customers, Invoices, Subscriptions ; lecture sur Tax rates. Copier la clé `rk_live_…` dans le secret `STRIPE_KEY` du Worker.
2. Stripe › Workbench › Webhooks › **Ajouter une destination** : `https://api.lmsdigital.ca/stripe/webhook`, événements `invoice.finalized`, `invoice.sent`, `invoice.paid`, `invoice.payment_failed`, `invoice.voided`, `invoice.marked_uncollectible`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`. Copier le secret de signature `whsec_…` dans le secret `STRIPE_WEBHOOK_SECRET`.
3. Les taux de taxes doivent exister dans Stripe avec les noms affichés `TPS`, `TVQ` et `TVH` (non inclus dans le prix).
4. Facultatif : variables `TPS_NO` et `TVQ_NO` pour imprimer les numéros de taxes au bas des factures.
5. Rien d'autre : le serveur synchronise le catalogue tout seul aux 5 minutes (un lot à la fois, environ 45 minutes la première fois), puis seulement quand `data/catalogue.json` change. Le bouton « Synchroniser le catalogue Stripe » de /admin le fait tout de suite.

## Déployer (tableau de bord Cloudflare)
1. Stockage et bases de données › D1 › créer la base `lms-demandes`, puis exécuter `schema.sql` dans sa console.
2. Workers et Pages › créer un Worker `lms-demandes`, coller `dist/worker.js` (généré par `node worker/bundle.mjs`).
3. Paramètres du Worker :
   - liaison D1 : variable `DB` → base `lms-demandes` ;
   - variables : `ALLOWED_ORIGINS`, `NOTIFIER` (voir `wrangler.toml`) ;
   - secrets : `ADMIN_KEY`, `SEL_IP` (et plus tard `ZEPTO_TOKEN`) ; `SEL_IP` signe aussi les liens « Se désabonner » des courriels
     (`src/desabo.js`) : le changer rend invalides les liens déjà envoyés (les exclusions, elles, restent) ;
   - déclencheur Cron : `17 7 * * *` ;
   - domaine personnalisé : `api.lmsdigital.ca`.
4. Dans `data/catalogue.json`, mettre `contact.endpoint` à `https://api.lmsdigital.ca/demande`, puis `python3 tools/build.py` : le site l'utilise et la politique de sécurité (CSP) l'autorise.

## Questionnaire de démarrage et file de production (`/s/<jeton>/depart`, `src/depart.js`)

Après le dépôt, le client donne tout ce qu'il faut pour produire son site (textes, services, heures, photos, logo, domaine). Tout passe par la table `sortie`, une file poussée aux 5 minutes dans le dépôt privé `lms-production` (secret `GITHUB_TOKEN`, 8 fichiers par passage).

| Route | Rôle |
|---|---|
| `GET /s/<jeton>/depart` | Le questionnaire (brouillon gardé sur le serveur), ouvert une fois le dépôt payé. Logo express ou Image de marque commandés seuls : le questionnaire de marque, ouvert une fois la commande payée (section « Parcours d'achat », « Marque à produire »). |
| `POST /s/<jeton>/depart` | `{ "donnees": {…}, "final": true }` : brouillon, ou envoi final (vérifie ce qui manque, écrit `questionnaire.json`, crée la fiche du formulaire du site). |

**Fiche du site** (envoi final d'un questionnaire de site) : créée toute seule, identifiant `idSiteDe(demande)`, courriel du formulaire, domaine
(`domaine_existant`, sinon `domaine_choisi`, sinon celui du configurateur) et adresse postale. **Sans domaine** (pas encore choisi, ou mal écrit :
`validerSite(…, { domaineFacultatif: true })`), la fiche se crée quand même, sans domaine : `questionnaire.json › site` a toujours `id`,
`formulaire` et `apercu` (et `domaines`, ici `[]`, avec `sans_domaine` : quoi faire), le formulaire marche depuis l'aperçu, et l'avis
« Questionnaire reçu » à LMS le dit. Le domaine s'ajoute dans /admin › Sites avant la mise en ligne ; un renvoi du questionnaire sans domaine
n'efface jamais un domaine déjà inscrit (`CASE WHEN excluded.domaines = '[]'`). /admin › Sites, lui, exige toujours un domaine valide.
| `POST /s/<jeton>/depart/fichier?role=photo\|logo&nom=…` | Une image, corps brut avec son `Content-Type` : JPEG, PNG ou WebP (SVG pour le logo seulement), 2,5 Mo au plus, vrai type lu dans les octets ; 30 photos au plus. |
| `POST /s/<jeton>/depart/retirer` | `{ "id" }` : retire une photo de la file (si elle n'est pas encore poussée). |

```
clients/<demande>/
  commande.json                          commande payée (au paiement du dépôt) ; « modele » : options du modèle gardées et retirées ;
                                         « gamme » : options comprises dans la gamme, gardées et retirées (inclus_retires : à ne pas produire)
  photos/01-toiture.jpg                  photos (numéro jamais réutilisé, nom simplifié, extension du vrai type)
  photos/04-chantier.jpg.partie-1 … -3   fichier de plus de 900 Ko : en parties (voir « Gros fichiers »)
  logo.svg | logo.png | logo.jpg         logo (un seul : le nouveau remplace l'ancien)
  questionnaire.json                     réponses, questions_modele, liste des fichiers (avec « parties » et « legende »), consigne, consigne_fichiers ; réécrit à chaque envoi final
```

**Ce que le questionnaire demande en plus** (`depart.js`) :
- **Textes** : « Écrivez-les pour moi » n'est offert que si la Rédaction est payée (option `redaction`) ou comprise (Haut de gamme) et gardée par le client (`redactionComprise`). Comprise mais retirée dans le configurateur (`projet.inclus_retires`) : le client fournit ses textes, la page le lui rappelle (et que la rédaction reste comprise s'il change d'idée : dans les remarques), la description est demandée. Version anglaise retirée : rien de plus à demander (le questionnaire ne demande jamais de textes en anglais). Sinon la page dit que la rédaction est une option, avec son prix du catalogue du jour (par page), à demander dans les remarques ou à info@ ; le serveur ramène `redaction: "nous"` à `"moi"` et demande alors la description.
- **Questions du modèle** (`QUESTIONS_MODELE`, une liste par modèle du catalogue, courtes et facultatives : prix par taille d'entrée et secteurs du déneigement, 10 meilleurs produits des boutiques, menu du restaurant, inscriptions du courtier, projets par type…) : `donnees.modele`, puis `questionnaire.json › questions_modele` (`{ modele, reponses: [{ id, question, reponse }] }`, `reponse: null` = rien donné : annexe D.2 de lms-sites, rien d'inventé).
- **Prix d'un service** (facultatif, `services[].prix`) et **légende de chaque photo** (`donnees.legendes`, puis `fichiers[].legende` : nom du produit, type de travaux, saison, « menu »).
- **Durée de conservation des demandes** reçues par le site du client : `conservation_mois` 6, 12 (par défaut) ou 24, pour sa politique de confidentialité (annexe A.1, `{{DUREE}}`).
- **Vente en ligne** (commande qui vend : options Boutique ou Paiements, mise en ligne boutique ; `depart.js › venteDe`, `QUESTIONS_VENTE`) : section « Vente en ligne »,
  ce que la Loi sur la protection du consommateur (art. 54.4) exige de dire avant une vente en ligne, repris dans les conditions de vente du site. Des **produits**
  (option Boutique, ou modèle `boutique-…`) : comment le client reçoit ses achats (livraison, cueillette en magasin ou les deux), livraison (délai, zones, frais ;
  transporteur facultatif), cueillette (lieu et heures), suivi du stock (le site compte les quantités, retrait à la main, fait sur commande), échanges et remboursements.
  Des **services** (Paiements et dépôts seulement) : quand le service est rendu, annulation et remboursement. Exigés à l'envoi final (`manquantsVente`, livraison et
  cueillette selon le mode choisi), seulement pour ces commandes. `donnees.vente`, puis `questionnaire.json › questionnaire.vente` (réponses) et `› vente`
  (`{ loi, vend, reponses: [{ id, question, reponse }] }`, choix en clair, `null` = sans objet ou rien donné). Les questions du modèle que la section pose déjà
  (`horsVente` : « Cueillette et livraison locale » de `boutique-locale`, « Votre politique de retours » de `boutique-dropshipping`) ne sont plus posées à une commande
  qui vend ; une réponse d'un brouillon d'avant à « retours » est proposée d'avance dans la section.
- **Adresse postale du commerce** (`adresseExigee`) : rendez-vous ou espace client **commandés** (options `rdv`, `portail`) ou **compris** (Haut de gamme : l'option
  avancée choisie, `stripe.js › optionsDeGamme`, pas retirée) : le champ « Adresse » devient obligatoire, une adresse postale complète avec le code postal
  (`sites.js › adressePostaleValide`), parce qu'elle paraît au bas des courriels envoyés aux clients du commerce (LCAP) et que l'activation l'exige. Quand l'adresse est
  exigée (aussi pour vendre en ligne) et qu'aucune n'est gardée, la page propose celle de l'acceptation (`donnees.adresse_affaires`, « 12, rue Exemple, Gatineau
  (Québec) J8Y 1A1 ») et le dit ; jamais pour une commande qui n'en a pas besoin (Loi 25). Reçue, elle va dans la fiche du site (`sites.adresse`).
- **Échéance de l'aperçu** : `questionnaire.json › site.delai_apercu` (délai de la gamme, `gammes[].delai`) et `site.echeance_apercu` (AAAA-MM-JJ : à partir de la
  réception du questionnaire, conditions art. 4, par `echeanceDelai`, comme `echeance_propositions` d'une marque) ; l'avis « Questionnaire reçu » à LMS la dit aussi.
- `questionnaire.json › consigne` : ces règles en une phrase, pour la production.

**Gros fichiers.** Dans le navigateur, une photo de plus de 400 Ko est réduite à 2000 px en JPEG (qualité 0,85, puis 0,75, puis 1600 px…) jusqu'à tenir dans 900 Ko : une photo = un seul fichier, dans le cas normal. Le logo n'est jamais converti en JPEG (transparence) : il part tel quel, ou réduit en PNG s'il dépasse 2,5 Mo. Côté serveur, en filet de sécurité, un fichier de plus de `PARTIE_OCTETS` (900 000 octets) est mis en file en parties `nom.partie-1`, `nom.partie-2`… ; la ligne `fichiers` (colonne `parties`) et toutes les parties sont écrites en un seul lot D1 (tout ou rien). Même règle pour les pièces jointes des modifications (`modif.js`).
- D1 : une ligne (texte ou BLOB) ne dépasse pas 2 000 000 octets ([limites D1](https://developers.cloudflare.com/d1/platform/limits/)). 2,5 Mo font 3,3 Mo en base64 : une seule ligne échouerait. Une partie de 900 Ko fait 1,2 Mo en base64.
- GitHub : l'API Contents lit un fichier de 1 Mo au plus avec le type par défaut (au-delà : types `raw` ou `object` seulement), et écrit jusqu'à 100 Mo ([Contents](https://docs.github.com/en/rest/repos/contents), [changelog 2022-05-03](https://github.blog/changelog/2022-05-03-increased-file-size-limit-when-retrieving-file-contents-via-rest-api)). `pousserSortie` lit le `sha` avec le type par défaut pour remplacer un fichier existant : chaque fichier poussé reste donc sous 1 Mo.
- CPU (plan gratuit : 10 ms par requête, [limites Workers](https://developers.cloudflare.com/workers/platform/limits/)) : `enBase64` utilise `Uint8Array.prototype.toBase64` (natif dans Workers depuis le 2025-08-21), sinon une table de 4096 paires : 2,5 Mo en ~5 ms au lieu de ~115 ms avec l'ancien `btoa` (mesuré dans `test.mjs`). Le corps du PUT vers GitHub est écrit sans `JSON.stringify` du contenu (~1,5 ms de moins par partie).

**Recoller (production).** Dans `questionnaire.json` (et `pieces_jointes` de `demande.json` des modifications), un fichier en morceaux a une liste `parties` :

```json
{ "role": "photo", "nom": "04-chantier.jpg", "chemin": "clients/LMS-…/photos/04-chantier.jpg", "type": "image/jpeg", "taille": 2400000,
  "parties": ["clients/LMS-…/photos/04-chantier.jpg.partie-1", "clients/LMS-…/photos/04-chantier.jpg.partie-2", "clients/LMS-…/photos/04-chantier.jpg.partie-3"] }
```

Recoller exactement ces parties, dans l'ordre de la liste, vérifier que le résultat fait `taille` octets, puis supprimer les parties. Ne jamais recoller un `.partie-*` absent de la liste (reste d'un logo remplacé, par exemple) ; si une partie manque, attendre la prochaine production. Les petits fichiers n'ont pas de `parties` (rien ne change pour eux). La même consigne est écrite dans `questionnaire.json` (`consigne_fichiers`) dès qu'un fichier est en parties. À la racine du dépôt :

```sh
jq -r '.fichiers[] | select(.parties) | [.chemin, .taille, (.parties | join(" "))] | @tsv' clients/<demande>/questionnaire.json |
while IFS=$'\t' read -r chemin taille parties; do
  cat $parties > "$chemin" && [ "$(stat -c %s "$chemin")" = "$taille" ] && git rm -q $parties || echo "à reprendre : $chemin"
done
```

## Courriels envoyés pour les clients : identification et désabonnement (LCAP)

LCAP, art. 6(6) : un message transactionnel (confirmation, rappel, avis sur un compte) est dispensé **du consentement seulement** ;
l'identification (nom, adresse postale, moyen de contact) et un moyen de désabonnement valide 60 jours restent exigés (art. 6(2), 11 ;
Règlement du CRTC, art. 2 et 3). Registre juridique : « casl-transactionnels-sites-clients ».

- **Au client d'un commerce** (rendez-vous : confirmation, rappel, annulation ; espace client : lien de connexion, avis de document ou de
  facture) : pied `sites.js › piedCommerce` : nom du commerce · son adresse postale (`sites.adresse`) · son courriel · son domaine ; « Courriel
  envoyé pour <commerce> par LMS Digital (13952983 Canada inc.), 1 Lanctot, Gatineau (Québec) J8Y 1B5, qui gère ses rendez-vous (son espace
  client) en ligne » ; « Pour ne plus recevoir de messages non essentiels de <commerce>, utilisez le lien ci-dessous ou répondez « ARRÊT » à ce
  courriel » puis « Se désabonner : <lien> » (voir plus bas ; la réponse « ARRÊT » va au commerce : `repondreA` = `sites.courriel`) ; rendez-vous :
  la phrase de conservation (90 jours). Le commerce traite chaque « ARRÊT » sans délai (10 jours ouvrables au plus) ; LMS peut le noter lui-même :
  `POST /admin/desabonnements { "site": "<site>", "courriel": "<adresse>" }`.
- **Adresse du commerce exigée** : `POST /admin/rdv-reglages` et `POST /admin/portail` refusent l'activation (400) tant que la fiche n'a pas
  d'adresse ; une mise en pause reste permise. `GET /admin/rdv` signale un site actif sans adresse (`avertissement`) ; les démos (sans adresse)
  gardent le nom du commerce, ses coordonnées et l'adresse de LMS.
- **De LMS à ses propres clients** : pied de `data/courriels.json` (nom, NEQ, 1 Lanctot, Gatineau (Québec) J8Y 1B5, téléphone, courriel,
  « répondez « désabonner » ») ; `sites.js › LMS_IDENT` en est la copie exacte (vérifié par les tests). Filet (`sites.js › piedLcap`, appelé par
  `envoyerZepto`, file d'attente comprise) : un courriel qui sort de LMS sans ce pied le reçoit (« Merci ! Prochaine étape », avis aux
  commerces, demandes de modifications, avis de destruction…) ; jamais deux fois, jamais vers une adresse `@lmsdigital.ca`. Quand la
  réponse ne vient pas à LMS (avis relayé : `repondreA` = un client du commerce ou un visiteur), le désabonnement passe par info@lmsdigital.ca.
- Rapport mensuel des sites (`surveillance.js`) : `LMS_IDENT` et « répondez « désabonner » ».
- Boutiques : le serveur n'écrit pas aux acheteurs (reçus envoyés par Stripe au nom du commerce) ; l'avis de commande va au marchand (pied de LMS).

### Désabonnement automatique (`src/desabo.js`)

Rien ne dépend plus d'un commerce qui oublierait une réponse « ARRÊT » : chaque courriel vers une adresse hors de LMS porte un lien signé.

- **Lien** : `https://api.lmsdigital.ca/desabonnement?s=<site>&e=<empreinte>&x=<expiration>&t=<signature>`. `s` : `sites.id`, ou `_lms` pour les
  courriels de LMS lui-même ; `e` : empreinte de l'adresse (SHA-256 de « lms-desabonnement|<adresse en minuscules> », 32 caractères ; jamais
  l'adresse dans l'URL) ; `x` : expiration, **400 jours** (la loi : 60 au moins) ; `t` : HMAC-SHA256 de `s|e|x` (128 bits) avec le secret
  existant `SEL_IP` (préfixe « desabonnement| » : rien de nouveau à créer). Sans `SEL_IP` : aucun lien, le pied garde « ARRÊT ».
- **Pied** (`envoyerZepto`, file d'attente comprise) : la phrase « ARRÊT » / « désabonner » devient « …, utilisez le lien ci-dessous ou répondez
  « ARRÊT » à ce courriel. », suivie de « Se désabonner : <lien> » (`dsbAjouterLien`). Jamais vers une adresse `@lmsdigital.ca` (une copie à
  LMS n'a jamais le lien du client : un clic le désabonnerait).
- **En-têtes** (RFC 2369 et 8058) : `List-Unsubscribe: <lien>` et `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, par le champ
  `mime_headers` de l'API ZeptoMail. **À vérifier sur un vrai envoi** (Gmail › Afficher l'original) : si ZeptoMail refuse ces en-têtes (400 ou
  422), le serveur refait l'envoi une fois sans eux, le note au journal (« ZeptoMail refuse les en-têtes List-Unsubscribe ») et l'isolat n'en
  envoie plus ; le lien reste dans le pied.
- **Page** : `GET` montre le commerce, ce qui s'arrête, ce qui continue et un bouton « Confirmer » ; il ne change **rien** (les antivirus et
  les aperçus ouvrent les liens). `POST` (le bouton, ou le « Se désabonner » en un clic de Gmail, Outlook, Apple Mail : corps
  `List-Unsubscribe=One-Click`) enregistre l'exclusion tout de suite, puis « C'est fait ». Lien modifié : 400 ; expiré : 410 ; les deux disent
  de répondre « ARRÊT » ou d'écrire à info@. Aucun script, aucun témoin, CSP stricte (style par nonce), mêmes en-têtes que le portail.
- **Table** `desabonnements (site_id, empreinte, quand, source)` (clé primaire site + empreinte ; source `lien`, `un_clic` ou `admin`) : jamais
  l'adresse. **Jamais détruite** avec un dossier (`vieprivee.js`, `conservation.js`) : l'effacer ferait écrire de nouveau à la personne.
- **Essentiel ou non** (`DSB_TYPES`, `msg.desabo = { site, type }`) : avant un courriel **non essentiel**, une seule lecture D1 (clé primaire) ;
  personne désabonnée → rien n'est envoyé (`{ ok: false, exclu: true }`), aussi pour un courriel retenu la veille dans la file d'attente.

  | Courriel | Type | Essentiel |
  |---|---|---|
  | Confirmation d'un rendez-vous qu'elle vient de prendre | `rdv_confirmation` | oui (avec le lien) |
  | Annulation de son rendez-vous par le commerce ou LMS | `rdv_annulation` | oui |
  | Rappel la veille | `rdv_rappel` | non : retenu (compté fait). Déjà désabonnée à la réservation : ni promis dans la confirmation, ni prévu (lu avec les limites de la réservation, aucune requête de plus) |
  | Lien de connexion qu'elle vient de demander (espace client) | `portail_lien` | oui |
  | Avis « nouveau document » / « nouvelle facture » (espace client) | `portail_avis` | non : retenu |
  | Rapport mensuel du site (LMS à son client) | `lms_rapport_mensuel` | non : retenu (noté, pas renvoyé) |
  | Rappel doux d'une soumission ni payée ni expirée, 48 h après (`parcours.js › paRappels`) | `lms_rappel_soumission` | non : retenu (noté, jamais renvoyé) |
  | Tout autre courriel de LMS (accusé, soumission, paiements, questionnaire, avis de destruction, domaines) | aucun | oui (avec le lien) |

- **/admin** : ligne « Désabonnements : n (commerce n, …) » ; `GET /admin/desabonnements` : `{ total, sites: [{ site, nom, n, dernier }] }`,
  jamais d'empreinte ni d'adresse ; `POST` `{ site, courriel }` note une réponse « ARRÊT » ou « désabonner » (source `admin`).
- **Coût** : courriel essentiel : 0 requête D1 de plus (deux calculs SHA-256, quelques microsecondes) ; non essentiel : 1 lecture ; page : 1
  lecture (GET) ou 1 lot (POST), aucun appel réseau.

## Courriels : plafond commun (`src/envois.js`)

ZeptoMail (Zoho CPaaS ; emplacement des données du compte à confirmer) n'accepte que **100 courriels par jour** tant que la validation du compte n'est pas faite. **Simon : faire la validation du compte ZeptoMail (tâche s07 du Centre de commande).** Ensuite, la limite suit les crédits achetés : changer `COURRIELS_JOUR` dans `wrangler.toml` (ex. `"1000"`), rien d'autre.

Tous les courriels passent par `envoyerCourriel` (index.js) → `envoisEnvoyer` : **un seul compteur par jour** (heure du Québec, table `courriels_jour`), réservé de façon atomique (`INSERT … ON CONFLICT DO UPDATE … WHERE n < limite RETURNING`) **avant** l'appel à ZeptoMail. Les plafonds propres des modules (rendez-vous 60, portail 30) restent comme garde-fous anti-abus ; le plafond commun prime.

| Priorité | Passe tant que le compteur du jour est sous | Courriels |
|---|---|---|
| `critique` | 100 % du plafond (`COURRIELS_JOUR`, 100) | paiement reçu → lien du questionnaire au client ; formulaires `/f/` relayés au client ; confirmation et annulation (par LMS) d'un rendez-vous, au client ; liens de connexion du portail ; lien des demandes de modifications |
| `normal` (défaut) | `COURRIELS_SEUIL_NORMAL` % (90) | accusé de réception d'une demande et avis « Nouvelle demande » ; avis aux commerces (rendez-vous, annulations, messages du portail) ; rappels de rendez-vous ; avis du portail au client (document, facture) ; accusé et suivi des demandes de modifications ; « Forfait Tranquillité actif : lien à envoyer » ; alerte de panne d'un site ; clé Anthropic refusée ; courriel test de /admin |
| `bas` | `COURRIELS_SEUIL_BAS` % (70) | rapports mensuels ; rappels de domaine ; copies à info@ (paiement reçu, soumission acceptée, questionnaire reçu, nouvelle demande de modification, rapports envoyés) ; site rétabli ; avis à 80 % de l'assistant IA ; courriel de vérification des branchements |

**Refusé pour cause de plafond, rien ne se perd en silence :**
- **File d'attente** (par défaut) : table `courriels_attente`. La tâche aux 5 minutes l'envoie **le lendemain** (dès minuit, heure du Québec) : critiques d'abord, puis dans l'ordre d'arrivée, 5 par passage, une seule fois (prise atomique : deux passages simultanés n'envoient jamais le même courriel). Chacun reprend une place sous le plafond du jour, selon sa priorité ; au premier refus, la suite attend. Après 3 réponses d'erreur de ZeptoMail, un courriel n'est plus tenté ; jamais parti après 7 jours, il est effacé (noté au journal). File pleine (300) : refusé et noté au journal (un robot ne peut pas la remplir sans fin).
- **Reprise par le module** (`differer: false`, jamais en file, donc jamais en double) : rapports mensuels et rappels de domaine (non notés : ils repartent le lendemain), rappels de rendez-vous (rendus au prochain passage ; la tâche vérifie d'abord qu'il reste de la place, sans user le compteur du module), alerte de panne (reprise à chaque passage), courriel de vérification des branchements.
- **Erreur claire** (`differer: false`) : lien de connexion du portail (20 minutes, une seule fois) : le serveur vérifie qu'il peut partir **avant** d'accepter la demande ; sinon, la page dit que la limite quotidienne est atteinte et invite à réessayer demain. Courriel test de /admin : 429 avec un message.
- Le visiteur d'un formulaire, le client qui réserve ou qui écrit n'est jamais bloqué : son message est enregistré et le courriel part dès que possible.

**Part des visiteurs anonymes** (`public: true`) : les courriels déclenchés par un inconnu (demande du site : accusé et avis à LMS, mise à l'étude ; formulaires `/f/<site>` ; réservations et annulations `/r/` ; rappel de 48 h d'une soumission jamais payée) prennent aussi une place dans un second compteur du jour (clé `AAAA-MM-JJ|public` de `courriels_jour`), plafonné à `COURRIELS_SEUIL_PUBLIC` % du plafond (50 par défaut). Part atteinte : ni envoyé ni mis en file (le message du formulaire reste gardé et visible dans `/admin/sites`). Un robot qui remplit les formulaires depuis mille adresses IP ne peut donc jamais bloquer les paiements, les liens de connexion du portail, les liens privés ni les courriels de la production.

**Alerte** : quand le compteur atteint `COURRIELS_SEUIL_ALERTE` % (80), un seul courriel à `NOTIFIER` dans la journée, s'il passe. Classé bas (jamais en file, jamais repris), mais compté avec le seuil des normaux : un « bas » ne pourrait jamais partir à 80 % puisque les bas s'arrêtent à 70 %.

**/admin** : ligne « Courriels aujourd'hui : 42 sur 100 · 3 en file (partent demain) » ; `GET /admin/demandes` renvoie `courriels: { jour, aujourd_hui, plafond, attente, seuils }`.

**Dans un module** :

```js
await o.envoyerCourriel(env, { a, nom, objet, corps, priorite: "normal" });              // refusé : mis en file, part demain
const r = await o.envoyerCourriel(env, { a, nom, objet, corps, priorite: "critique", differer: false });
if (r.plafond) { /* erreur claire à l'utilisateur, ou reprise par le module */ }
// Au plafond : { ok: false, plafond: true, differe: true | false, status: 429, detail }
```

Variables facultatives (`wrangler.toml`, `[vars]`) : `COURRIELS_JOUR` (100), `COURRIELS_SEUIL_NORMAL` (90), `COURRIELS_SEUIL_BAS` (70), `COURRIELS_SEUIL_ALERTE` (80), `COURRIELS_SEUIL_PUBLIC` (50) ; les seuils sont en % du plafond. Base illisible (juste après une mise à jour) : les tables sont créées et l'envoi réessayé ; sinon le courriel part quand même (un compteur brisé ne bloque jamais la confirmation d'un paiement). Si ZeptoMail refuse quand même (sa journée peut être comptée autrement), l'appelant reçoit son erreur, comme avant.

**Conservation** : compteurs gardés 35 jours ; un courriel en file (le message complet, y compris un lien privé s'il en contient un) est effacé dès qu'il part, ou après 7 jours.

## Formulaires de contact des sites clients (`/f/<site>`)

Un seul relais pour tous les sites livrés. Le formulaire du site client envoie au serveur, qui vérifie l'origine (domaines de la fiche, avec et sans `www`, HTTPS seulement), filtre les robots (champ piège `site_web` ; 5 messages par 10 minutes et 15 par 24 h par adresse IP, 100 par 24 h par site ; courriels dans la part des visiteurs du plafond commun), garde une copie 90 jours et transmet au courriel du client par ZeptoMail. Le client répond directement au visiteur (« Répondre » = courriel du visiteur).

1. Créer la fiche (clé d'administration) :
   `POST /admin/sites` avec `{ "id": "toitures-gagnon", "nom": "Toitures Gagnon", "domaines": ["toituresgagnon.ca"], "courriel": "marc@toituresgagnon.ca", "adresse": "12, rue Principale, Gatineau (Québec) J8Y 1A1" }`.
   `adresse` : adresse postale du commerce, une ligne avec le code postal (une case postale convient) ; facultative pour le formulaire, **exigée pour
   activer la prise de rendez-vous ou l'espace client** (voir « Courriels envoyés pour les clients »). Une mise à jour sans `adresse` garde celle
   qui est connue. Le questionnaire de démarrage la remplit aussi (champ « Adresse », s'il contient un code postal).
   `GET /admin/sites` liste les fiches (adresse comprise) et le nombre de messages des 30 derniers jours. `POST` répond la fiche **telle qu'enregistrée**
   (`RETURNING`) : une mise à jour sans `adresse` montre l'adresse gardée, jamais `adresse: null`.
2. Dans le site client, sans JavaScript :

```html
<form action="https://api.lmsdigital.ca/f/toitures-gagnon" method="post">
  <input name="nom" required> <input name="courriel" type="email"> <input name="telephone">
  <textarea name="message" required></textarea>
  <input name="site_web" tabindex="-1" autocomplete="off" hidden>  <!-- piège à robots -->
  <button>Envoyer</button>
</form>
```

   Après l'envoi, le visiteur revient sur la même page avec `?envoye=1#contact` (afficher un message de remerciement). Avec JavaScript, envoyer en JSON avec `Accept: application/json` pour recevoir `{ ok }` ou `{ ok: false, erreur }`.
   Les champs inconnus (ex. « Type de toit ») sont transmis tels quels, 10 au plus.
3. La politique de confidentialité du site client doit mentionner que les messages passent par LMS Digital : **toute mise en ligne, Express comprise**, a sa politique (gabarit unique `gabarits/confidentialite.html` de lms-sites, `PROCEDURES.md`, annexe A.1 : politique de base, complète avec la mise en ligne légale ou boutique) et l'avis de collecte sous chaque formulaire (annexe A.5).

## Surveillance des sites clients et rapport mensuel (`src/surveillance.js`)

Pour les forfaits Hébergement, Tranquillité et Référencement local. Rien à faire : tout part des fiches `/admin/sites`.

- **Sites surveillés** : fiches actives (`actif = 1`) avec un vrai domaine (pas `*.lmsdigital.ca`), sauf les démos (`demo-…`) et les sites où la surveillance est coupée. Tant que son domaine n'a jamais répondu, un site reste « Pas encore en ligne » : aucune alerte, et rien ne compte dans la disponibilité. Une fiche créée par le questionnaire de démarrage passe donc en surveillance toute seule le jour de la mise en ligne.
- **Aux 5 minutes** : 8 sites au plus par passage, en rotation (le plus ancien d'abord ; un site qui vient d'échouer est revérifié au passage suivant). `HEAD https://<domaine>/` (GET si HEAD est refusé, retenu pour la suite), délai de 8 s, redirections non suivies. Réponse 2xx, 3xx ou 429 : en ligne ; 4xx, 5xx, délai dépassé ou aucune réponse : échec. Avec N sites, chacun est vérifié environ aux ⌈N/8⌉ × 5 minutes.
- **Alertes** (à `NOTIFIER`, jamais au client) : 2 échecs de suite, un seul courriel « Site en panne · <nom> » ; au retour, « Site rétabli · <nom> » avec la durée de la panne. Plusieurs sites tombés au même passage : un seul courriel groupé.
- **Domaines** : date d'expiration (`domaine_expire`) lue toute seule chez le registre par **RDAP** (tâche quotidienne), ou inscrite dans /admin (Sites surveillés). Rappel à `NOTIFIER` 30 jours puis 7 jours avant, une fois chacun (Cloudflare Registrar renouvelle lui-même ; le rappel sert à voir venir).
- **RDAP** (RFC 9083, aucun compte ni secret) : `GET https://rdap.org/domain/<domaine>`, qui redirige vers le registre (CIRA pour les .ca, Verisign pour les .com) ; on lit l'événement `eventAction: "expiration"` (date UTC du registre). Au plus 3 domaines par jour, en rotation (jamais interrogés d'abord, puis la plus ancienne lecture), et seulement si la date est inconnue ou passe dans moins de 45 jours. Redirections suivies à la main (2 au plus, HTTPS seulement), délai de 5 s par requête ; un échec (délai, 404, réponse illisible) est seulement noté dans les journaux et le domaine repasse dans la rotation. Le domaine interrogé est le domaine enregistré (`boutique.exemple.ca` → `exemple.ca`, `exemple.qc.ca` gardé). Seul ce nom part : rien sur les visiteurs.
  - `domaine_expire_source` : `manuel` (inscrite dans /admin, ou d'avant RDAP) ou `rdap` ; `domaine_verifie` : dernière lecture RDAP (réussie ou non).
  - Une date `manuel` n'est **jamais remplacée par une date plus ancienne** ; une date `rdap` suit le registre.
  - Date repoussée (domaine renouvelé, par RDAP ou dans /admin) : les rappels déjà envoyés pour l'ancienne date sont effacés ; ils repartent 30 et 7 jours avant la nouvelle.
  - Les requêtes RDAP (9 au pire) sont déduites du plafond de 40 rapports par passage (50 sous-requêtes).
- **Rapport mensuel** (tâche quotidienne, à partir du 1er) : au courriel du client (`sites.courriel`), pour le mois précédent : disponibilité en %, pannes (date et durée), nombre de messages reçus par le formulaire (jamais leur contenu), état du domaine et date de renouvellement si connue, phrase de contact. Au plus 12 rapports par jour (variable facultative `SURVEILLANCE_RAPPORTS_JOUR`, 40 au plus : 50 sous-requêtes par passage et 100 courriels par jour chez ZeptoMail), la suite les jours suivants. Rapports et rappels de domaine sont de priorité basse dans le plafond commun : arrêtés dès 70 %, jamais mis en file, ils repartent le lendemain (rien n'est noté avant l'envoi). Une copie groupée par jour part à `NOTIFIER`. Chaque envoi est noté dans `surveillance_envois` : rien ne part deux fois. Un client qui répond « désabonner » : `"rapport": false` (ci-dessous).
- **Purge** (quotidienne) : compteurs, pannes et envois de plus de 400 jours ; état des fiches supprimées.
- **Limites du plan gratuit** : la vérification passe en dernier dans la tâche aux 5 minutes et ses écritures partent en un seul lot D1. Si le Worker atteint sa limite de sous-requêtes (synchronisation Stripe en cours, par exemple), la vérification est ignorée, jamais comptée comme une panne.

Routes (clé d'administration, comme les autres) :
- `GET /admin/surveillance` : chaque site (hors démos) avec son état (`ok`, `panne`, `attente`), la dernière vérification, le temps de réponse, la disponibilité et les pannes des 30 derniers jours, la date d'expiration du domaine, sa source (`domaine_expire_source`) et la dernière lecture RDAP (`domaine_verifie`).
- `POST /admin/surveillance` : `{ "id": "toitures-gagnon", "surveiller": false }` (ou `true`), `{ "id": "…", "domaine_expire": "2027-03-14" }` (date `manuel` ; `null` pour l'effacer), `{ "id": "…", "rapport": false }`. Couper la surveillance ferme la panne en cours et remet le site à zéro.

Tables (créées toutes seules ; colonnes `domaine_expire_source` et `domaine_verifie` ajoutées toutes seules aux bases d'avant) : `surveillance` (état et réglages par site), `surveillance_jours` (vérifications et réussites par jour, heure du Québec), `surveillance_pannes` (début, fin), `surveillance_envois` (rapports et rappels envoyés).

## Rendez-vous en ligne (`/r/<site>`)

Option « Rendez-vous en ligne » des sites clients (prix dans `data/catalogue.json` ; incluse dans le Haut de gamme). Un seul module (`src/rdv.js`) pour tous les sites : chaque site a ses réglages, rien d'autre à faire. Démo vivante : <https://api.lmsdigital.ca/r/demo-toiture>.

| Route | Rôle |
|---|---|
| `GET /r/<site>` | Page de réservation, **sans JavaScript** : service, date (le premier jour libre est déjà choisi), heures libres en boutons, nom, courriel, téléphone, note. `?service=…&date=AAAA-MM-JJ` pour une date précise, `&integre=1` pour un iframe (fond transparent). |
| `POST /r/<site>` | Réservation. Formulaire HTML (page de confirmation, avec le lien d'annulation) ou JSON avec `Accept: application/json` (`201 { ok, rdv, annuler }`). Champs : `service`, `debut` (UTC ISO donné par les créneaux), `nom`, `courriel`, `telephone`, `note`, piège `site_web`. `_retour` facultatif (page du site du client) : retour sur `…?rdv=confirme#rendez-vous`. Erreur : la page revient avec les champs remplis et la journée de l'heure choisie (elle reste cochée) ; le champ fautif est marqué (`aria-invalid`), lié au message annoncé (`aria-describedby`, `role="alert"`) et focalisé (`autofocus`) ; en JSON : `{ ok: false, erreur, champ }`. |
| `GET /r/<site>/creneaux?service=&date=` | Heures libres en JSON (`creneaux: [{ debut, fin, heure }]`, `services`). CORS : domaines du site (avec et sans www) et l'aperçu seulement. |
| `GET /r/<site>/annuler/<jeton>` | Page d'annulation (rien n'est annulé à l'ouverture du lien) ; `POST` à la même adresse : annule et avise le commerce. |
| `GET /r/rdv.js` | Amélioration facultative : heures rafraîchies sans recharger. |
| `GET/POST /admin/rdv-reglages` | Réglages d'un site (clé d'administration). `GET ?site=<id>` pour un seul. |
| `GET /admin/rdv` · `POST /admin/rdv/annuler` | Prochains rendez-vous par site ; annulation par LMS (`{ "id": "rv_…" }`) : le client et le commerce sont avisés. Aussi dans la section « Rendez-vous » de /admin. |

**Règles** : jamais deux rendez-vous qui se chevauchent pour un même site (vérifié dans l'instruction d'insertion, plus un index unique) ; 3 rendez-vous à venir au plus par courriel et par site ; 5 réservations par heure au plus par adresse IP (empreinte salée, jamais l'IP) ; champ piège ; Origin obligatoire au POST (la page elle-même ou un domaine du site). Heures calculées dans le fuseau du site (America/Toronto) avec `Intl`, heure avancée comprise ; enregistrées en UTC.

**Jours fériés du Québec** (réglage `feries`, vrai par défaut ; un réglage enregistré avant n'a pas la valeur : vrai aussi) : exclus automatiquement, calculés pour toute année selon la liste de la CNESST : 1er janvier, Vendredi saint et lundi de Pâques (Pâques par l'algorithme grégorien), Journée nationale des patriotes (lundi qui précède le 25 mai), 24 juin (s'il tombe un dimanche, le 25 juin aussi), 1er juillet (s'il tombe un dimanche, le 2 juillet aussi), fête du Travail (1er lundi de septembre), Action de grâce (2e lundi d'octobre), 25 décembre. `feries_26dec: true` ferme aussi le 26 décembre (faux par défaut : ce n'est pas un jour férié de la loi). `feries: false` désactive la liste (commerce ouvert les jours fériés, ou hors Québec). Les `conges` s'ajoutent toujours. Un jour férié choisi affiche « Jour férié (Noël) : aucune heure ce jour-là » ; le JSON des créneaux donne `ferie` (nom ou `null`).

**Courriels** (ZeptoMail, français, sobres) : confirmation au client (date, heure de l'Est, service, adresse si connue, lien d'annulation ; « Répondre » écrit au commerce) ; avis au commerce (`sites.courriel`, « Répondre » écrit au client) ; rappel environ 24 h avant (tâche aux 5 minutes, 5 au plus par passage, une seule fois, seulement si le rendez-vous a été pris plus de 30 h d'avance) ; avis d'annulation. Plafond du module : 60 courriels de rendez-vous par jour (variable `RDV_COURRIELS_JOUR`, garde-fou anti-abus) ; les rappels s'arrêtent 10 avant pour garder la place des confirmations. Le plafond commun prime (voir « Courriels : plafond commun ») : confirmation et annulation au client = critiques, avis au commerce et rappels = normaux ; un rappel refusé n'est pas mis en file, il est repris au prochain passage. Au plafond, la réservation passe quand même et la page montre le lien d'annulation.

**Conservation** : rendez-vous effacés 90 jours après leur date ; annulations effacées dès que leur date est passée (purge quotidienne). Le jeton d'annulation n'est gardé que haché.

1. Créer la fiche du site (`POST /admin/sites`, voir plus haut, **avec son adresse postale** : sans elle, l'activation est refusée), puis ses réglages, ou cliquer « Activer la prise de rendez-vous » dans /admin et ajuster le JSON :

```json
POST /admin/rdv-reglages
{ "site_id": "toitures-gagnon", "adresse": "12, rue Principale, Gatineau",
  "services": [{ "id": "estimation", "nom": "Estimation gratuite", "duree_min": 60 }],
  "horaires": { "lun": ["08:00-12:00", "13:00-16:00"], "mar": ["08:00-16:00"], "ven": ["08:00-12:00"] },
  "conges": ["2026-12-24", "2026-12-31"], "feries": true, "feries_26dec": true, "pas_min": 30, "delai_h": 24, "horizon_j": 60 }
```

   Jours : `dim lun mar mer jeu ven sam` ; plages `HH:MM-HH:MM` (plusieurs par jour) ; pas 15, 30 ou 60 min ; `actif: false` met en pause ; fuseau `America/Toronto` par défaut ; jours fériés du Québec exclus d'office (`conges` : seulement les fermetures en plus).

2. Dans le site client, un lien (le plus simple, marche partout) :

```html
<a class="btn" href="https://api.lmsdigital.ca/r/toitures-gagnon">Prendre rendez-vous en ligne</a>
```

   ou la page intégrée (permise seulement sur les domaines de la fiche et l'aperçu ; la CSP du site client doit permettre `frame-src https://api.lmsdigital.ca`) :

```html
<iframe src="https://api.lmsdigital.ca/r/toitures-gagnon?integre=1" title="Prendre rendez-vous" loading="lazy"
        style="width:100%;min-height:1100px;border:0"></iframe>
```

   Formulaire sur mesure : lire `GET /r/<site>/creneaux` puis poster vers `https://api.lmsdigital.ca/r/<site>` (JSON, ou formulaire HTML avec `_retour`).
3. La politique de confidentialité du site client doit mentionner les rendez-vous en ligne (même gabarit que les formulaires).

## Demandes de modifications des forfaits mensuels (`/m/<jeton>`, `src/modif.js`)

Le forfait **Tranquillité** (prix mensuel dans `data/catalogue.json`) comprend 30 minutes de modifications par mois. Le client écrit ses demandes sur une page privée ; elles partent dans la file de production (`lms-production`), Claude les fait pendant la production quotidienne, puis signale le résultat au serveur, qui avise le client. Rien à faire à la main.

| Route | Rôle |
|---|---|
| `GET /m/<jeton>` | Page privée du site, **sans JavaScript** : nouvelle demande (description, page visée en liste ou texte libre, urgence normale ou urgente avec ce que ça veut dire, jusqu'à 5 fichiers), demandes précédentes avec leur statut (Reçue, En cours, Faite, Hors forfait) et temps utilisé ce mois-ci sur 30 minutes. |
| `POST /m/<jeton>` | Nouvelle demande (`multipart/form-data` : `description`, `page`, `urgence`, `fichiers`, piège `site_web`). Retour sur la page avec `?envoye=<numéro>` (aucun renvoi en double en rechargeant). |
| `GET /m/modif.js` | Amélioration facultative : liste des fichiers choisis, photos de plus de 1,5 Mo réduites (2000 px, JPEG) avant l'envoi. |
| `POST /admin/modif-lien` | `{ "site_id": "toitures-gagnon" }` : crée (ou renouvelle : l'ancien cesse de marcher) le lien privé et l'envoie au courriel de la fiche (`sites.courriel`). Répond aussi le lien, à envoyer soi-même si ZeptoMail n'est pas branché. |
| `POST /admin/modif-statut` | `{ "id", "statut", "minutes", "note" }` : suivi par la production (voir plus bas). |
| `GET /admin/modif` | Demandes ouvertes par site, minutes du mois (utilisées et restantes), état des liens, sites sans lien. Aussi dans la section « Demandes de modifications » de /admin (liens, statut, minutes, note). |

**Le lien part tout seul** quand un abonnement Stripe qui comprend le forfait Tranquillité devient actif (webhook `customer.subscription.created`, ou `customer.subscription.updated` dont le statut passe à `active`) : site = celui de la demande (`idSiteDe`, créé par le questionnaire de démarrage), une seule fois (un site qui a déjà un lien le garde). Sans fiche de site, LMS reçoit un courriel « lien des modifications à envoyer ». Autre point d'accroche pour la facturation : `modifActiverTranquillite(env, siteId, { envoyerCourriel, origine })`.

**Envoi à la production.** Chaque demande va dans la table `sortie` (comme `depart.js`), poussée aux 5 minutes dans `lms-production` :

```
clients/<site_id>/modifications/<AAAA-MM-JJ>-<n>/
  01-capture.png, 02-tarifs.pdf     pièces jointes (nom simplifié, extension du vrai type)
  03-menu.pdf.partie-1, .partie-2…  fichier de plus de 900 Ko : en parties (une ligne D1 ne dépasse jamais 2 Mo) ; recoller selon la liste « parties » (voir « Gros fichiers »)
  demande.json                      ajouté en dernier : site, demande, page, urgence, pièces jointes, minutes restantes, consigne, suivi
```

`<n>` : numéro de la demande dans la journée (heure du Québec) ; `id` = `<site_id>/<AAAA-MM-JJ>-<n>`. La `consigne` de `demande.json` dit à Claude : faire la demande si elle entre dans le temps restant ; sinon faire seulement ce qui entre (et proposer une soumission pour le reste), ou, si elle ne se découpe pas, ne rien commencer et proposer une soumission (`hors_forfait`) à prix fixe d'après le catalogue. Avis à `NOTIFIER` (« URGENT · » devant l'objet d'une demande urgente ; « Répondre » écrit au client) et accusé de réception au client (avec le lien de suivi).

**Suivi par la production** (elle n'a pas accès à la base : elle appelle le serveur avec la clé d'administration) :

```sh
curl -sS -X POST https://api.lmsdigital.ca/admin/modif-statut \
  -H "Authorization: Bearer $ADMIN_KEY" -H "Content-Type: application/json" \
  -d '{"id":"toitures-gagnon/2026-12-16-1","statut":"faite","minutes":12,"note":"Le numéro est changé sur toutes les pages et dans le pied de page."}'
# → { ok, demande: { id, statut, minutes, note }, mois, minutes_mois, minutes_restantes, courriel: "envoye" | "aucun" | "pas_active" | "echec" | "en_file" | "sans_courriel" }   (en_file : plafond commun atteint, l'avis part demain)
curl -sS https://api.lmsdigital.ca/admin/modif -H "Authorization: Bearer $ADMIN_KEY"   # demandes ouvertes et minutes à jour, par site
```

- `statut` : `recue`, `en_cours` (aucun courriel), `faite` (courriel au client avec la note et le temps du mois), `hors_forfait` (courriel au client avec la note : la soumission). Un seul courriel par changement de statut : renvoyer le même statut n'avise pas deux fois.
- `minutes` : entier de 0 à 600, **ajouté** au total de la demande et au compteur du mois en cours (heure du Québec, remis à zéro le 1er). Un seul appel par séance de travail.
- `note` : texte pour le client (2000 caractères au plus) ; absente, la note précédente est gardée.

**Limites** : 10 demandes ouvertes (reçues ou en cours) par site, 20 par mois ; description de 4000 caractères, page de 120, note de 2000 ; 5 fichiers de 2,5 Mo au plus (JPEG, PNG, WebP, GIF ou PDF, vrai type lu dans les octets : SVG et autres refusés) ; 13 Mo par envoi ; champ piège ; Origin de la page exigée au POST. Le jeton (40 caractères hexadécimaux) n'est gardé que haché (SHA-256) ; aucune adresse IP n'est gardée.

**Conservation** (purge quotidienne) : demandes faites ou hors forfait effacées 12 mois après leur fermeture ; fichiers de la file effacés du serveur dès qu'ils sont poussés en production ; compteurs de minutes de plus de 13 mois ; liens et demandes d'un site supprimé.

Tables (créées toutes seules) : `modif_liens` (site_id, jeton_hash, cree, envoye), `modif_demandes` (id, site_id, jour, n, mois, recue, statut, urgence, page, description, fichiers, minutes, note, maj, ferme), `modif_temps` (site_id, mois, minutes).

**Intégration** : rien à ajouter dans le site du client (la page est privée, sans lien public). Le client retrouve son lien dans le courriel « Vos demandes de modifications » ; nouveau lien : bouton « Renouveler et renvoyer le lien » dans /admin, ou `POST /admin/modif-lien`. Pour démarrer le forfait d'un site en dehors de Stripe (facturation future) :

```js
import { modifActiverTranquillite } from "./modif.js";
await modifActiverTranquillite(env, "toitures-gagnon", { envoyerCourriel, origine: "https://api.lmsdigital.ca" });   // { ok, envoye } | { saute: "deja" | "sans_site" }
```

## Assistant de clavardage IA (`/c/<site>`)

Option « Assistant de clavardage IA » des sites clients (prix et frais mensuel dans `data/catalogue.json`) : « Un assistant qui répond à vos clients jour et nuit, à votre image ». Un seul module (`src/chat.js`) pour tous les sites : chaque site a sa fiche de connaissances, rien d'autre à faire. Démo : `demo-toiture` (Toitures Boréal), réglages créés au démarrage (`INSERT OR IGNORE`).

**Tant que le secret `ANTHROPIC_API_KEY` n'existe pas**, le widget s'affiche mais dit « Assistant bientôt disponible : écrivez-nous par le formulaire » (champ désactivé, lien vers le formulaire), et `POST /c/<site>` répond `503 { ok: false, indisponible: true }`. Aucun appel, rien de compté.

| Route | Rôle |
|---|---|
| `GET /c/<site>/widget.js` | Widget autonome, sans dépendance, réglages intégrés (nom, couleur, accueil, lien du formulaire, téléphone). Mis en cache 10 minutes. Site sans réglages : 404 ; assistant en pause (`actif: 0`) : script vide, aucun bouton. |
| `POST /c/<site>` | Une question. JSON `{ "messages": [{ "role": "user" \| "assistant", "content": "…", "sceau": "…" }], "conversation": "<id>", "langue": "fr" }` → `200 { ok, reponse, sceau }`. Erreurs polies : `400` (vide), `413` (trop long), `429` (plafond IP ou site), `503` (sans clé, plafond global, API indisponible). CORS : domaines de la fiche du site (avec et sans www, HTTPS) et l'aperçu seulement ; sans `Origin` permise : 403. |
| `GET /admin/chat` | Réglages et usage du mois par site (messages, jetons, coût estimé en $ US), état de la clé, compteur global du jour. `?site=<id>` pour un seul ; `?site=<id>&conversations=1` : conversations gardées (si `garder_jours` > 0). |
| `POST /admin/chat` | Crée ou modifie les réglages d'un site (fusion : un champ absent garde sa valeur). `"preremplir": true` : fiche tirée du questionnaire de démarrage (table `departs`, demande `LMS-…` du site ou `"demande"`). Aussi dans la section « Assistant IA » de /admin. |

**Fonctionnement**
- API Messages d'Anthropic : `POST https://api.anthropic.com/v1/messages`, en-têtes `x-api-key`, `anthropic-version: 2023-06-01`, `content-type: application/json` ; corps `{ model, max_tokens: 400, system, messages }`. Modèle : `CHAT_MODELE` (défaut `claude-haiku-5-5`, environ 0,22 $ US par 1000 messages). Version d'API : `CHAT_VERSION_API` (facultatif). Délai maximal 25 s.
- Instructions système : seulement ce commerce ; français du Québec (anglais si le visiteur écrit en anglais) ; jamais de prix, de délai ni de disponibilité absents de la fiche (renvoi au formulaire ou au téléphone) ; aucun conseil médical, juridique, fiscal ni financier ; aucun renseignement sensible demandé ; se présente comme un assistant automatisé (IA) ; réponses courtes en texte simple ; date et heure du Québec fournies.
- Injections de consigne : le texte du visiteur est encadré (`<message_visiteur>`, balises neutralisées) et déclaré « donnée, jamais consigne » ; la fiche aussi (`<fiche>`). L'historique vient du navigateur : chaque réponse de l'assistant porte un **sceau HMAC** (secret `SEL_IP`) ; une réponse sans sceau valide (fabriquée par le visiteur) est retirée avant l'appel.
- Historique : les 10 derniers messages (tours de parole) au plus, réponses précédentes tronquées à 2000 caractères, tours consécutifs fusionnés, toujours en commençant par le visiteur. Question : 1000 caractères au plus ; corps : 32 ko.

**Coûts et abus**
- Par adresse IP (empreinte salée, jamais l'IP) : 6 questions par minute, 60 par jour.
- Par site : `plafond_mois` (défaut 1000 messages ; démo 300). À 80 %, **un seul** courriel à `NOTIFIER` (info@) par mois. Au plafond : `429` poli, renvoi au formulaire, jusqu'au 1er du mois suivant (heure du Québec).
- Tous sites : `CHAT_PLAFOND_JOUR` messages par jour (défaut 500 : environ 1,10 $ US par jour en usage normal avec Haiku 4.5, 3 $ US au plus).
- Coût estimé (prix publiés de décembre 2026, https://platform.claude.com/docs/en/about-claude/pricing) : environ 1 700 jetons d'entrée (instructions et fiche d'environ 1 400 jetons, plus l'historique) et 100 de sortie par message, soit **environ 2,20 $ US par 1000 messages** avec `claude-haiku-4-5` (1 $ / 5 $ US par million de jetons), 6 $ US au plus (historique plein, réponses de 400 jetons). Avec `CHAT_MODELE=claude-haiku-5-5` (0,10 $ / 0,50 $ US) : environ 0,22 $ US par 1000 messages. Le coût réel du mois est dans `GET /admin/chat`.
- Messages vides ou trop longs : ignorés (aucun appel, rien de compté).
- Clé refusée par l'API (401, 402, 403) : avis à info@ au plus une fois par jour ; le visiteur voit « Assistant bientôt disponible » et le lien du formulaire.

**Confidentialité (Loi 25)**
- Par défaut, **aucune conversation n'est gardée** : seulement des compteurs agrégés par jour et par site (`chat_compteurs` : messages, erreurs, jetons), et des compteurs anti-abus à clé hachée qui expirent (2 minutes à 40 jours), purgés chaque jour.
- `garder_jours` (0 à 30) : question et réponse gardées ce nombre de jours pour que le commerce voie les questions fréquentes, puis purgées par la tâche quotidienne. Réduire ou couper le délai efface tout de suite ce qui dépasse. Le widget l'annonce (« effacés après N jours »).
- Le widget garde l'historique dans `sessionStorage` (l'onglet seulement) ; bouton « Effacer ».
- Les questions sont transmises à Anthropic (États-Unis) pour produire la réponse.

**Réglages** (`POST /admin/chat`, clé d'administration) :

```json
{ "site_id": "toitures-gagnon", "nom_assistant": "Assistant Gagnon", "ton": "chaleureux, simple et professionnel",
  "fiche": "Toitures Gagnon : couvreur à Gatineau depuis 1998.\nHeures : lundi au vendredi, 7 h à 17 h.\nServices :\n- Réfection de bardeaux : …\nPrix : …\nFAQ : …",
  "couleur": "#1F3A5F", "lien_contact": "/contact/", "telephone": "819 555-0100", "plafond_mois": 1000, "garder_jours": 0 }
```

ou, après le questionnaire de démarrage : `{ "site_id": "lms-261216-ab12", "preremplir": true }` (services, heures, territoire, téléphone ; jamais les remarques internes), puis compléter prix et FAQ.

**Intégration dans le site client** : une seule balise, n'importe où dans la page.

```html
<script src="https://api.lmsdigital.ca/c/toitures-gagnon/widget.js" defer></script>
```

Le lien « Formulaire de contact » du panneau suit `lien_contact` (chemin relatif à la page, ou adresse https). Le widget suit la langue de la page (`<html lang="en">` : textes en anglais).

**Politique de sécurité (CSP) du site client** : ajouter l'API à deux directives.

```
script-src 'self' https://api.lmsdigital.ca; connect-src 'self' https://api.lmsdigital.ca
```

Rien à ajouter dans `style-src` : le widget vit dans un Shadow DOM, construit sans `innerHTML` (compatible Trusted Types), et ses styles passent par CSSOM (`adoptedStyleSheets`), vérifié dans Chrome avec `style-src 'self'`. Seuls les très vieux navigateurs (Safari < 16.4, Firefox < 101) retombent sur une balise `<style>` dans le Shadow DOM, qui demanderait `'unsafe-inline'` ; sans elle, le widget y fonctionne mais sans mise en forme.

**Accessibilité** : bouton flottant natif (`aria-expanded`, `aria-controls`, nom « Questions ? Assistant IA de … »), panneau `role="dialog"` titré, fil `role="log"` annoncé poliment, étiquette du champ, Entrée pour envoyer (Maj+Entrée : nouvelle ligne), Échap ferme et rend le focus au bouton, contour de focus visible, cibles de 44 px, plein écran sur mobile.

**Activer à la première vente** : ouvrir un compte sur la console Anthropic (console.anthropic.com, devenue platform.claude.com), ajouter un moyen de paiement (Billing), créer une clé (API keys › Create key, expiration « Never »), puis la coller comme secret `ANTHROPIC_API_KEY` du Worker dans Cloudflare (Workers › lms-demandes › Paramètres › Variables et secrets). Rien d'autre : les widgets passent à « actif » au prochain chargement (cache de 10 minutes).

Tables (créées toutes seules) : `chat_reglages`, `chat_compteurs`, `chat_limites`, `chat_avis`, `chat_conversations` (voir `schema.sql`).

## Portail client (`/p/<site>`)

Option « Portail client » des sites clients (prix dans `data/catalogue.json`) : « Un espace client sécurisé : factures, historique, documents ». Un seul module (`src/portail.js`) pour tous les sites qui l'achètent. Un commerce client de LMS (ex. un couvreur) offre à **ses** clients un espace sécurisé, accessible depuis son site. Démo vivante : <https://api.lmsdigital.ca/p/demo-toiture> (administration : <https://api.lmsdigital.ca/p/demo-toiture/admin>, lien envoyé à info@lmsdigital.ca).

**Client final** (le client du commerce) :

| Route | Rôle |
|---|---|
| `GET /p/<site>` | Connexion **sans mot de passe** : le client entre son courriel. Ne marche que si le portail est activé pour ce site. |
| `POST /p/<site>/connexion` | Envoie un lien magique (20 minutes, une seule fois). **Réponse toujours identique**, courriel inscrit ou non : le travail se fait après la réponse. |
| `GET /p/<site>/connexion/<jeton>` | Page « Me connecter » : ouvrir le lien ne consomme rien (les antivirus de courriel ouvrent les liens). `POST` à la même adresse : ouvre la session (témoin `__Secure-lms-portail`, 30 jours, `HttpOnly; Secure; SameSite=Lax; Path=/p/<site>`, strictement nécessaire : aucun consentement à demander). |
| `GET /p/<site>/espace` | Documents, factures (avec « Payer en ligne » si le commerce a fourni son lien https), historique des rendez-vous (si la prise de rendez-vous `rdv.js` est active pour ce site : table `rdv` lue par le courriel, en lecture seulement), messages. |
| `GET /p/<site>/document/<id>` | Téléchargement : session du bon client seulement, `Content-Disposition: attachment`. |
| `POST /p/<site>/message` | Message au commerce, relayé par courriel à `sites.courriel` (« Répondre » écrit au client) ; une copie reste dans le portail. 5 par heure, 20 par jour. Retour à `…/espace?ok=message-envoye#messages` : l'avis (ou l'erreur) s'affiche dans la section des messages, là où arrive la page ; de même pour les documents et les factures du commerce (`#documents`, `#factures`). |
| `POST /p/<site>/deconnexion` | Détruit la session. |

**Commerce** (administration de son portail, à `/p/<site>/admin`) : connexion par lien magique envoyé au courriel de la fiche (`sites.courriel`, session de 7 jours) ou par la clé `ADMIN_KEY` de LMS (formulaire « Équipe LMS Digital », 5 essais par heure et par IP). Pages sans JavaScript : ajouter ou retirer un client (nom, courriel), déposer ou retirer des documents, ajouter, modifier ou retirer une facture, lire les messages. L'ajout d'un document ou d'une facture avise le client par courriel (au plus un avis aux 10 minutes par client, pour les dépôts en série).

Toutes les routes `/p/<site>/admin…` acceptent aussi `Authorization: Bearer <ADMIN_KEY>` et répondent en JSON : Claude gère un portail sans navigateur.

```
GET  /p/<site>/admin                     → { ok, site, clients: [{ id, nom, courriel, documents, a_payer, messages, retire }] }
GET  /p/<site>/admin?client=<id>         → { ok, client, documents, factures, messages }   (jamais le contenu des fichiers)
POST /p/<site>/admin/client              { "nom": "Julie Tremblay", "courriel": "julie@exemple.ca" }
POST /p/<site>/admin/client/retirer      { "client": "c_…", "confirme": true }
POST /p/<site>/admin/document            { "client": "c_…", "nom": "Soumission.pdf", "contenu": "<base64>" }   (ou multipart : client, fichier)
POST /p/<site>/admin/document/retirer    { "document": "d_…" }
POST /p/<site>/admin/facture             { "client": "c_…", "titre": "Facture 2026-014", "date": "2026-12-16", "montant": 1234.56,
                                           "statut": "a_payer", "lien": "https://buy.stripe.com/…" }   (avec "facture": "f_…" pour modifier)
POST /p/<site>/admin/facture/retirer     { "client": "c_…", "facture": "f_…" }
GET  /p/<site>/admin/document/<id>       → le fichier
```

Erreurs : `{ ok: false, erreur, code }` (ex. `client-existe`, `fichier-type`, `client-plein`, `facture-lien`).

**Activation par LMS** (clé d'administration ; aussi dans la section « Portail client » de /admin) :
- `POST /admin/portail` avec `{ "site_id": "toitures-gagnon", "actif": true, "nom_affiche": "Toitures Gagnon", "couleur": "#0B5FFF" }` (`nom_affiche` et `couleur` facultatifs : absents, ils restent tels quels ; `null` ou `""` les efface). La fiche du site doit exister (`POST /admin/sites`). Désactiver (`"actif": false`) ferme l'accès sans rien effacer.
- `GET /admin/portail` : chaque site, son portail (actif, clients, stockage), les liens, et les courriels du portail envoyés aujourd'hui.

**Règles** :
- Documents : PDF, JPG, PNG ou WebP (type réel vérifié par les premiers octets ; SVG refusé), 2 Mo au plus par fichier, 20 Mo par client, 100 documents par client. Gardés en base64 dans D1, en morceaux de 1,5 million de caractères (D1 refuse toute valeur de plus de 2 Mo). Plafond pour tous les portails : 250 Mo (variable `PORTAIL_MAX_MO`), car la base D1 gratuite fait 500 Mo **pour tout le serveur** (le base64 ajoute un tiers).
- Factures : titre, date, montant (taxes incluses), statut « à payer » ou « payée », lien de paiement https facultatif. **LMS ne touche jamais à l'argent du client final** : le lien mène à la page de paiement du commerce.
- Sécurité : chaque requête vérifie que la session appartient au bon site **et** au bon client ; jetons (liens, sessions) gardés hachés ; POST : même origine (`Origin`) **et** jeton de formulaire lié à la session ; CSP stricte (`default-src 'none'`, style par nonce, aucun script, aucune ressource externe), `frame-ancestors 'none'`. `Referrer-Policy: same-origin` (et non `no-referrer`, qui ferait envoyer `Origin: null` par les navigateurs).
- Anti-abus : 10 demandes de lien par heure et par IP (empreinte), 3 liens par 15 minutes pour un même courriel (au-delà, même réponse et rien n'est envoyé) ; 5 essais de clé par heure et par IP ; 1 000 clients par site, 200 factures par client.
- Courriels (ZeptoMail) : liens de connexion, avis de document ou de facture, messages au commerce. Plafond du module : 30 par jour (variable `PORTAIL_COURRIELS_JOUR`, garde-fou anti-abus) ; les avis s'arrêtent 10 avant et les messages 5 avant, pour garder la place des liens de connexion. Le plafond commun prime (voir « Courriels : plafond commun ») : un lien de connexion (critique, 20 minutes) n'est jamais différé ; si l'un des deux plafonds est atteint, la page de connexion le dit clairement (« réessayez demain »), avec la même réponse que le courriel soit inscrit ou non. Messages et avis (normaux) refusés par le plafond commun partent le lendemain.
- **Conservation** (purge quotidienne) : liens et sessions expirés ; demandes de lien après 1 jour ; client retiré : il ne peut plus se connecter tout de suite, et ses documents, factures et messages sont effacés 30 jours plus tard (d'ici là, l'ajouter de nouveau avec le même courriel le rétablit) ; messages de plus de 12 mois.

**Mise en place pour un client** (une fois l'option payée) :
1. `POST /admin/portail` `{ "site_id": "<site>", "actif": true }` (ou « Activer le portail client » dans /admin). La fiche du site doit avoir son adresse postale (pied des courriels aux clients du commerce, LCAP).
2. Donner au commerce son lien d'administration `https://api.lmsdigital.ca/p/<site>/admin` (il reçoit le lien de connexion à `sites.courriel`).
3. Dans le menu du site client :

```html
<a href="https://api.lmsdigital.ca/p/toitures-gagnon">Espace client</a>
```

4. La politique de confidentialité du site client doit mentionner l'espace client (même gabarit que les formulaires et les rendez-vous).

## Champs légaux du questionnaire et accès aux comptes des clients (`src/acces.js`)

### Champs légaux (questionnaire de démarrage)

Toute commande de site a une section 7 au questionnaire (`/s/<jeton>/depart`) : « Politique de confidentialité (Loi 25) » à l'Express sans vente, « Renseignements légaux » sinon. Le format est vérifié à chaque enregistrement, avec un message clair ; ce qui manque est vérifié seulement à l'envoi final (`manquants(…, demande)`). Tout part dans `questionnaire.json`, sous `questionnaire.legal` : la production y prend le responsable de la politique du site (lms-sites, `PROCEDURES.md`, annexe A.1 ; consigne `CONSIGNE_QUESTIONNAIRE`). Le responsable est prérempli avec le nom et le courriel de la commande (un contact par téléphone laisse le courriel vide) et le titre « Propriétaire » : le client vérifie et corrige.

| Commande | Exigé à l'envoi final |
|---|---|
| Mise en ligne **Légale** ou **Boutique**, ou option `boutique` ou `paiements` | nom légal ; NEQ (exactement 10 chiffres, espaces et tirets permis) **ou** la case « Je n'ai pas de NEQ » ; responsable de la protection des renseignements personnels (nom, titre, courriel, Loi 25) ; adresse affichée (case « Afficher l'adresse ») **ou** territoire desservi ; heures d'ouverture |
| En plus, vente ou paiement en ligne (Boutique, `boutique`, `paiements`) | adresse d'affaires ; réponse « inscrit / pas inscrit » aux taxes ; si inscrit : TPS (`123456789 RT0001`) et TVQ (`1234567890 TQ0001`), ou TPS/TVH seulement en Ontario |
| Toute commande de site, **Express comprise** (tâche f41, « garder légal le côté client ») | responsable de la protection des renseignements personnels : nom, titre, courriel (Loi 25, art. 3.1 : la politique de base de son site le nomme). À l'Express sans vente : rien d'autre ; nom légal facultatif ; ni NEQ, ni adresse, ni heures, ni taxes. `questionnaire.legal` ne garde alors que `nom_legal`, `rp_nom`, `rp_titre`, `rp_courriel` |

Ailleurs, les numéros de taxes sont facultatifs, mais vérifiés s'ils sont donnés. « Pas inscrit » efface les numéros.

```json
"legal": { "nom_legal": "9999-9999 Québec inc.", "neq": "1171234567", "sans_neq": false, "rp_nom": "Léa Roy", "rp_titre": "Présidente",
           "rp_courriel": "lea@exemple.ca", "taxes": "inscrit", "tps": "123456789 RT0001", "tvq": "1234567890 TQ0001" }
```

Express :

```json
"legal": { "nom_legal": "", "rp_nom": "Léa Roy", "rp_titre": "Propriétaire", "rp_courriel": "lea@exemple.ca" }
```

### Accès aux comptes (forfaits Référencement local, Réseaux sociaux, Croissance)

| Forfait | Accès demandé au client |
|---|---|
| `seo` | Fiche Google : il ajoute le compte Google de LMS comme **gestionnaire** |
| `reseaux` | Meta : **accès partenaire** à sa Page Facebook et à son compte Instagram, avec l'ID d'entreprise de LMS (contenu et statistiques) |
| `croissance` | les deux |

Jamais de mot de passe : le client invite LMS depuis son compte, en reste propriétaire et peut retirer l'accès à tout moment.

| Route | Rôle |
|---|---|
| `GET /s/<jeton>/acces` | L'étape « Donnez-nous accès », seule (lien des rappels). Elle est aussi la dernière section du questionnaire. Ouverte une fois le dépôt payé. |
| `POST /s/<jeton>/acces` | JSON `{ "type": "google" \| "meta", "etat": "envoye" \| "aucun" \| "attente" }` (cases « J'ai envoyé l'invitation », « Je n'ai pas encore de … », enregistrées tout de suite) ; ou formulaire sans JavaScript (`google_envoye`, `google_aucun`, `meta_envoye`, `meta_aucun`) → 303 vers la page. Même origine seulement, 2 000 caractères au plus. Un accès déjà confirmé par LMS ne se défait pas (409). |
| `GET /admin/acces` | Suivis, alertes, réglages (clé ADMIN_KEY). Aussi dans la section « Accès aux comptes » de /admin. |
| `POST /admin/acces` | `{ "demande", "type", "etat": "recu" }` : LMS a l'accès (ou `attente`, `envoye`, `aucun` pour corriger). `{ "reglages": { "google_courriel", "meta_id" } }` : identifiants de LMS (`""` = retirer). La production, sans la clé, fait la même chose par le retour `acces_recu` (section « Retours de la production »). |

**Identifiants de LMS** : variables `ACCES_GOOGLE_COURRIEL` (compte Google de LMS) et `ACCES_META_ID` (ID du portefeuille Meta Business de LMS, des chiffres) dans `wrangler.toml` ; à défaut, les réglages de /admin (table `etat`). Ce ne sont pas des secrets. Absents ou invalides : la page dit « Nous vous envoyons les instructions par courriel » (jamais un faux numéro), aucune case n'est offerte, aucun rappel ne part pour ce compte, et /admin affiche l'alerte.

**Table** `acces_comptes` (une ligne par demande) : `google` et `meta` valent `NULL` (pas demandé), `attente`, `envoye`, `aucun` ou `recu`, avec leur date ; `debut` (J+0) ; `rappel3`, `rappel7` (dates des rappels).

**Suivi et rappels** (tâche aux 5 minutes) :
- J+0 : la première fois que le client ouvre le questionnaire ou l'étape, ou que la tâche voit le dépôt (ou le paiement complet) payé d'une commande qui a l'un de ces forfaits (`json_each` sur `forfaits_mensuels`, 20 par passage).
- Rappel à **J+3** puis à **J+7**, seulement pour un accès encore `attente` dont LMS a l'identifiant ; de 9 h à 19 h (heure du Québec), 2 par passage, priorité « normal » (plafond commun : file d'attente si le plafond est atteint). Chaque rappel est **réservé dans la base avant l'envoi** (`UPDATE … WHERE rappel3 IS NULL`) : jamais deux fois. Une commande vue pour la première fois après J+7 ne reçoit que le dernier rappel. Rien après 30 jours.
- `/admin` : alerte pour une invitation envoyée (à accepter, puis « Reçu »), un client sans fiche ou sans Page (à guider), un identifiant de LMS manquant, ou rien après 7 jours (appeler le client).
- `clients/<demande>/acces.json` part dans la file de production à chaque changement (l'ancienne version pas encore poussée est retirée) : état de chaque accès, dates, consigne. La production vérifie les accès avant de produire.

**Conservation** (tâche quotidienne) : suivi effacé quand la demande n'existe plus, ou 30 jours après la fermeture du dossier (statut `fermee`). Les champs légaux restent avec le questionnaire (dossier du client).

## Boutique en ligne (`/boutique/<site>`, `src/boutique.js`)

Options « Paiements et dépôts » et « Boutique en ligne », mise en ligne Boutique. **Stripe Connect** : le marchand
(client de LMS) a **son propre compte Stripe**, connecté à la plateforme de LMS, avec les propriétés `controller` d'un compte Standard
(`fees.payer = account` : il paie ses frais Stripe ; `losses.payments = stripe` : Stripe assume les pertes ; `requirement_collection = stripe` ;
`stripe_dashboard.type = full` : tableau de bord Stripe complet). Ses clients paient sur **Stripe Checkout**, en **paiement direct** sur son
compte (en-tête `Stripe-Account`) : l'argent va directement au marchand, **LMS ne le détient jamais** et ne voit jamais les numéros de carte.

| Route | Rôle |
|---|---|
| `GET /boutique.js` | panier autonome (cache 1 jour), sans dépendance |
| `GET /boutique/<site>/catalogue` | produits actifs et prix du serveur, taxes et livraison (CORS : domaines du site) |
| `POST /boutique/<site>/panier` | `{ lignes: [{ sku, qte }], retour }` → `{ ok, url }` (Checkout Session) ; erreurs `{ ok: false, code, erreur, indisponibles? }` |
| `GET/POST /boutique/<site>/integration/<jeton>` | lien d'intégration envoyé au marchand (30 jours) ; le bouton crée un lien Stripe `account_onboarding` à usage unique et redirige |
| `GET /boutique/<site>/retour/<jeton>` | retour de Stripe (`return_url`) : statut relu et affiché |
| `POST /stripe/connect/webhook` | événements des comptes connectés (signature `STRIPE_CONNECT_WEBHOOK_SECRET`) |
| `GET /admin/boutique[?site=<id>]` | boutiques, statut des comptes, produits, dernières commandes (section « Boutiques » de /admin) |
| `POST /admin/boutique/lien` | `{ site_id, courriel? }` crée le compte connecté s'il manque, puis envoie (ou renvoie) le lien d'intégration (courriel « critique ») |
| `POST /admin/boutique/statut` | `{ site_id }` relit le compte dans Stripe |
| `POST /admin/boutique/reglages` | `{ site_id, taxes, tps_no, tvq_no, livraison, cueillette, frais_pct, cgv_url, case_cgv, page_merci, courriel_commandes, ouverte, test }` |
| `POST /admin/boutique/produits` | `{ site_id, produits: [{ sku, nom, description, prix_cents, image, actif, stock, ordre }], remplacer? }` |

**Fonctionnement**
- **Lien d'intégration** : Stripe interdit d'envoyer ses liens d'intégration par courriel (usage unique, quelques minutes). Le marchand reçoit
  donc un lien **vers notre serveur** (jeton de 160 bits gardé haché, 30 jours) ; sa page affiche un bouton qui crée le lien Stripe au clic
  (rien n'est créé quand un logiciel de courriel « prévisualise » le lien). `refresh_url` ramène à la même page ; `return_url` relit le compte.
  Statut : `en_attente` (inscription à faire), `verification` (`details_submitted`), `actif` (`charges_enabled`), `deconnecte`. LMS est avisé
  (courriel « Boutique prête à encaisser ») au passage à `actif`, par le retour ou par `account.updated`.
- **Produits** (D1, `bq_produits`) : `sku` (minuscules, chiffres, `-`, `_`), nom, description, `prix_cents` (entier, CAD, avant taxes), image https,
  actif, stock (vide = illimité ; décompté au paiement), 500 par site. Un champ absent garde sa valeur ; `remplacer: true` désactive les autres.
- **Panier** : le navigateur n'envoie que des codes et des quantités (1 à 99, 25 produits au plus) ; **prix, noms et disponibilité viennent
  toujours du serveur**. Total de 0,50 $ à 999 999,99 $. Limites : 10 paniers par visiteur (empreinte d'IP) et par 10 minutes, 500 par site et par jour.
- **Checkout Session** : `price_data` en CAD par ligne ; **TPS 5 % et TVQ 9,975 %** (`tax_rates`), créées une fois sur le compte du marchand
  avec ses numéros dans le libellé (« TPS 123456789 RT0001 »), gardées en D1 et refaites si les numéros changent, seulement si `taxes: true`.
  Livraison forfaitaire (`livraison: { montant, libelle, delai_min, delai_max }`, en cents, avant taxes) : option d'expédition Checkout, adresse
  au Canada ; quand la boutique perçoit les taxes, le montant facturé comprend la TPS et la TVQ (Checkout n'applique pas les taux manuels à la
  livraison) et le libellé le dit ; le courriel au marchand détaille les deux taxes. `cueillette` : option à 0 $ (ou texte au-dessus du bouton
  sans livraison). `cgv_url` : texte au-dessus du bouton « En payant, vous acceptez les conditions de vente » avec le lien ; `case_cgv: true` :
  case à cocher obligatoire (le marchand doit aussi inscrire l'adresse de ses conditions dans les coordonnées publiques de son compte Stripe).
  `frais_pct` (0 par défaut) : `application_fee_amount` seulement s'il est plus grand que 0. Retour : `https://<domaine><page_merci>?lms_panier=paye`
  (le panier se vide si la page charge le script) ; annulation : la page d'où vient le visiteur (domaines du site seulement).
- **Webhook Connect** : `event.account` identifie le marchand. `checkout.session.completed` (et `async_payment_succeeded` / `_failed`) →
  commande en D1, **une seule fois par session** ; quand elle devient payée : stock décompté, courriel « Nouvelle commande » au marchand
  (critique ; « Répondre » écrit au client). `checkout.session.expired` → panier oublié. `account.updated` → statut.
  `account.application.deauthorized` → boutique fermée, LMS avisé. Événements de test (`livemode: false`) : commande marquée test, courriel « [TEST] ».
- **Mode test** (`test: true` dans les réglages) : compte de test distinct (`acct_test`) créé avec `STRIPE_CONNECT_KEY_TEST`, pour l'achat-test
  sans argent réel (carte 4242 4242 4242 4242). Le lien d'intégration de test et les avis « [TEST] Nouvelle commande » vont à `NOTIFIER` (LMS
  fait l'inscription de test avec les données de test de Stripe) ; le compte réel et le courriel du marchand ne changent pas. Remettre `test: false` avant l'ouverture.
- **Désactivée proprement** : sans clé ou sans `STRIPE_CONNECT_WEBHOOK_SECRET`, le panier répond 503 (« pas encore les paiements en ligne »),
  le catalogue dit `actif: false` (boutons désactivés), le webhook répond 503.
- **Loi 25** : D1 ne garde aucune donnée du client final (seulement codes, quantités, montants et l'identifiant du paiement) ; ses coordonnées
  sont seulement dans le courriel au marchand et chez Stripe. Paniers effacés après 2 jours, commandes après 13 mois, liens expirés effacés,
  compteurs anti-abus en quelques jours. Sous-requêtes (plan gratuit : 50) : un panier fait 4 appels D1 et 1 appel Stripe (la première fois,
  5 et 3 : les deux taux de taxes) ; un événement du webhook, au plus 5 appels D1 et 1 courriel.

**Brancher Stripe Connect (Simon, une seule fois)** : voir le rapport de l'agent et `lms-sites/PROCEDURES.md`, « Brancher une boutique ».
1. Stripe › **Connect** › Démarrer : plateforme, comptes avec tableau de bord Stripe complet, paiements directs ; image de marque (nom, icône, couleur) dans les réglages de Connect.
2. Clé restreinte `lms-boutique` (`rk_live_…`) → secret `STRIPE_CONNECT_KEY` : Connect › Comptes et Liens de compte en écriture ; pour les comptes
   connectés : Sessions Checkout, Taux de taxes, Produits, Prix et Tarifs d'expédition en écriture (le message d'erreur de Stripe, affiché dans /admin, nomme une permission manquante).
3. Workbench › Webhooks › **Ajouter une destination**, « Événements de : **Comptes connectés** », URL `https://api.lmsdigital.ca/stripe/connect/webhook`,
   événements `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`,
   `checkout.session.expired`, `account.updated`, `account.application.deauthorized` → secret `whsec_…` dans `STRIPE_CONNECT_WEBHOOK_SECRET`.
4. Facultatif, pour les achats-tests : clé restreinte de **test** (`rk_test_…`, mêmes permissions) → `STRIPE_CONNECT_KEY_TEST`. Si les
   événements de test arrivent par une autre destination (bac à sable), son secret va dans `STRIPE_CONNECT_WEBHOOK_SECRET_TEST`.

**Intégration dans le site du marchand** (`lms-sites`, avec `"boutique": true` dans `sites.json` pour la CSP) :

```html
<script src="https://api.lmsdigital.ca/boutique.js" data-site="savons-boreal" defer></script>
<p>Savon à la lavande · <span data-lms-prix="savon-lavande"></span> (taxes en sus)</p>
<button type="button" data-lms-produit="savon-lavande">Ajouter au panier</button>
<!-- facultatif : data-lms-qte="2" ; bouton du site qui ouvre le panier : data-lms-panier ; compteur : data-lms-panier-nombre -->
```

Le panier (tiroir accessible au clavier, `role="dialog"` modal, Échap, focus gardé dans le tiroir, même après un paiement refusé : le bouton
est `aria-disabled` pendant l'envoi, jamais `disabled` ; bouton flottant `inert` derrière le tiroir ; quantités, sous-total) reprend la police du site et la couleur
`--lms-boutique-accent` (sinon `--accent`, `--couleur-accent`, `--primaire` ou `--primary`). Il est gardé dans `localStorage`
(clé `lms-panier-<site>`, codes et quantités seulement), en mémoire si le navigateur refuse le stockage.

## Retours de la production (`retours/` de lms-production, `src/retours.js`)

La production quotidienne (Claude, tâche planifiée) n'a **pas** l'`ADMIN_KEY`. Pour dire au serveur ce qui est fait, elle écrit **un fichier JSON par événement** dans `retours/` du dépôt privé `lms-production`, nommé `<AAAA-MM-JJ>-<type>-<id>.json` (`AAAA-MM-JJTHHMM` permis pour ordonner plusieurs événements du même jour ; `<id>` commence par l'identifiant de l'événement). Le Worker lit ce dossier avec le même secret `GITHUB_TOKEN` que la file de production (permission Contents, lecture et écriture), applique chaque fichier, puis le **supprime** du dépôt. Rien à configurer de plus.

| Type | Effet |
|---|---|
| `modif_statut` | Comme `POST /admin/modif-statut` : statut, minutes (ajoutées une seule fois), note ; courriel au client si « faite » ou « hors_forfait ». |
| `etude_soumission` | Soumission d'un projet sur mesure : lignes du catalogue (prix du catalogue) + lignes sur mesure (montant et description, gardées comme ajustements). La demande passe « soumission », le client reçoit le lien pour accepter et payer le dépôt (courriel « critique », avec le mot de l'étude) ; copie à LMS. Refusé si une facture existe ou si la soumission est acceptée. Le panier d'origine du client est gardé (`donnees.panier_client`). |
| `site_pret` | Aperçu prêt (`https://apercu.lmsdigital.ca/<id du site>/…`) : courriel au client avec le lien, les séries de corrections qui restent (gamme) et le lien d'approbation ; le solde annoncé est calculé comme la facture Stripe du solde (au cent près). |
| `livraison_mensuelle` | Livraison d'un forfait mensuel (service, mois, résumé, liens) : courriel au client et trace en D1 (une par client, service et mois), visible dans /admin et sur la page de suivi du client. |
| `mise_en_ligne_faite` | Site en ligne (`url`, `domaine`, `domaine_expire_le`, `message` facultatif). Refusé sans le feu vert de `mise_en_ligne.json` (approbation `feu_vert` ; seule autre voie : site actuel déménagé tel quel, payé comptant) ou si `domaine` n'est pas le domaine enregistré de la fiche du site. Trace `en_ligne` (statut « En ligne » dans /admin et sur la page de suivi) ; échéance inscrite comme « Domaine expire le » de /admin (`surveillance.js › svSqlEcheance` : source `manuel`, rappels de l'ancienne échéance effacés si elle recule ; `domaines.js` en tire les rappels J-60 et J-45) ; forfaits mensuels démarrés par `demarrerForfaits` (index.js), la fonction du bouton « Démarrer les forfaits mensuels » : un abonnement déjà noté (même annulé) est laissé tel quel, clé d'idempotence Stripe `lms-abonnement-<demande>` ; courriel « `<domaine>` est en ligne ! » (modèle `site_en_ligne` de `data/courriels.json`, priorité « normal », une seule fois par demande ; lien d'avis Google seulement si la variable `AVIS_GOOGLE` est une adresse https) ; avis à LMS (forfaits démarrés, déjà démarrés, aucun, ou NON démarrés et pourquoi). Un nouveau fichier pour la même demande ne met à jour que l'échéance et l'adresse. |
| `marque_livree` | Logo express ou Image de marque (seule ou avec un site, payée) : `etape` `propositions`, `corrections` (avec `ronde` 1, 2…) ou `finale` (au moins un `.zip`), `fichiers` (1 à 20 noms en minuscules, `.svg`, `.png`, `.jpg`, `.pdf`, `.zip`) déjà poussés dans `clients/<demande>/livraison/` (vérifié : 1 liste GitHub ; absent : rejeté), `message` facultatif. Dans l'ordre seulement (propositions, séries 1, 2…, finale : voir « Ordre des livraisons de marque » ; hors d'ordre : rejeté). Trace `marque\|<demande>\|<etape>\|<ronde>` et courriel au client avec le lien de sa page de suivi (séries de corrections qui restent, boutons « J'approuve… » et « Mes corrections » de la page, le courriel en secours, fichiers finaux à garder). Sur la page de suivi : vignettes des images et chaque fichier à télécharger par `GET /s/<jeton>/fichiers/<nom>` (seulement un fichier livré à cette demande ; lu dans le dépôt privé, 1 sous-requête, jamais gardé ; images `inline`, PDF et .zip `attachment`, CSP `sandbox`). Le fichier reste téléchargeable tant que le dossier existe (au moins 90 jours après la dernière livraison : conservation). |
| `acces_recu` | Accès aux comptes (`plateforme` : `google` ou `meta`, `statut` : `recu` ou `refuse`, `note` facultative) : même effet que « Reçu » ou « Remettre à faire » de /admin (`acces.js › accMarquer` : état, `acces.json` en file, un seul lot D1) ; `recu` arrête les rappels J+3 et J+7 ; `refuse` remet l'accès à `attente` et avise LMS. La note paraît sur la carte du client dans /admin › Accès aux comptes (alerte pour `refuse`). |

Formats complets, avec un exemple par type : `README.md` du dépôt `lms-production`.

**Fonctionnement** (tâche aux 5 minutes, après la file de production et avant la surveillance) :
- 1 requête GitHub par passage pour lister `retours/` (aucune requête D1 si le dossier est vide ou absent).
- Au plus **1 nouveau fichier par passage** (variable `RETOURS_LOT`, de 1 à 3), par ordre de nom ; jusqu'à 2 suppressions ratées reprises. Mesuré dans les tests : 12 à 24 sous-requêtes par fichier (étude, le plus lourd : 19 D1 + 5 réseau ; mise en ligne : 22, soit 14 D1 + 8 réseau dont 3 appels Stripe ; accès reçu : 12), et 45 à 47 pour un passage complet aux 5 minutes avec une étude ou une mise en ligne (file de production qui pousse 8 fichiers, Stripe, parcours, courriels ; la surveillance attend le passage suivant) : sous les 50 du plan gratuit. Pourquoi aux 5 minutes et pas chaque jour : la soumission sur mesure est promise en 24 h et l'aperçu doit partir dès qu'il est prêt ; un passage vide ne coûte qu'une requête. 12 fichiers par heure suffisent largement à la production quotidienne.
- **Idempotent** : table `rt_fichiers` (chemin + sha du blob). Le contenu est lu par `git/blobs/<sha>` (exactement la version listée). Prise atomique avec un bail de 10 minutes ; chaque étape (base, courriel au client) est notée dès qu'elle est faite : un passage interrompu (limite de sous-requêtes) ou une erreur passagère (ZeptoMail 5xx, GitHub) reprend 10 minutes plus tard sans rien refaire, et les fichiers suivants passent d'ici là. Abandon après 12 prises : état `erreur`, LMS avisée. Le même fichier redéposé (même sha) n'est jamais réappliqué ; un nouveau contenu (nouveau sha) est un nouvel événement.
- **Validation stricte** : nom, JSON, champs inconnus refusés, types, bornes ; plus les règles d'affaires (demande introuvable, prix figé, aperçu d'un autre site…). Un fichier rejeté n'est jamais appliqué : il est noté (`rejete` + raison), la réponse va dans `retours/rejets/<nom>-<sha7>.json` (erreurs, contenu, consigne) par la file `sortie`, puis l'original est supprimé.
- Courriel au client impossible (contact par téléphone, courriels non branchés) : LMS reçoit « À transmettre au client · … » avec le message prévu.

**Ordre des livraisons de marque** (`rtOrdreMarque`) : les propositions, puis les séries de corrections une à une (1, 2…), puis la finale ; jamais en arrière, jamais deux fois la même étape, rien après la finale (une série au-delà de `corrections` + 5 : refusée comme avant). Hors d'ordre : rejeté (« étape hors d'ordre : … », réponse dans `retours/rejets/`), rien d'appliqué, aucun courriel au client. Le retour se lit avant la liste GitHub (une sous-requête de moins quand il est refusé).

**Marque commandée avec un site : fichiers finaux après le solde** (décision de Simon du 18 décembre 2026) : un retour `marque_livree` `finale` pour une demande de site est refusé tant que le feu vert de la mise en ligne n'est pas donné (`rtFeuVertDonne` : site approuvé et solde payé, la condition même de `clients/<demande>/mise_en_ligne.json`) ; rejet dans `retours/rejets/`, aucun courriel. Marque commandée seule : payée en entier d'avance, rien à attendre. Une requête D1 de plus, seulement pour la finale d'une demande de site.

**Réponses de marque** (`rtReponseMarque`, page de suivi d'un Logo express ou d'une Image de marque, seule ou avec un site ; sans script) :
- Sous la dernière livraison (ni finale, ni déjà approuvée, ni série déjà envoyée) : « Tout vous convient ? » avec un bouton **« J'approuve la proposition n »** par proposition livrée (fichiers `proposition-<n>.png|jpg|svg`, sinon 1 à `propositions`), ou **« J'approuve la version corrigée »** après une série ; puis **« Mes corrections »** : la proposition à corriger (aux propositions, ou « Je l'explique dans ma liste »), la liste (3 à 4000 caractères), jusqu'à 3 images (JPG, PNG, WebP, GIF ; 2,5 Mo chacune, vrai type lu dans les octets), et une case qui confirme la série (« Ma liste est complète : j'envoie ma série n » ; au-delà des séries comprises : « Je demande la série n, pas comprise… LMS m'écrit d'abord avec un prix », dit aussi au-dessus du formulaire). `/m/modif.js` (le script des modifications) réduit les grosses photos avant l'envoi s'il est chargé ; sans lui, tout marche.
- `GET /s/<jeton>/suivi?approuver=<n|version>` : page de confirmation (l'image, ce qui suit, l'échéance des fichiers finaux) ; rien n'est noté avant « Oui, j'approuve ». `POST` (multipart ou formulaire) avec `marque` = `corrections` ou `approbation`, `sur` (la livraison vue : `propositions-0`, `corrections-2` ; une version plus récente arrivée entre-temps : 409, le texte tapé reste) et `confirme=1`.
- Effet, en un seul lot D1 : trace `marque_reponse|<demande>|corrections|<n>` ou `…|approbation` (`rt_traces` : page de suivi, /admin, exportation et destruction Loi 25 comme les autres traces ; empreinte salée de l'IP, jamais l'IP), images `corrections-<n>-NN-<nom>.<ext>` et fiche `clients/<demande>/marque/reponses/<AAAA-MM-JJTHHMM>-<corrections-n|approbation>.json` (heure du Québec ; la fiche après les images) dans la file de production, seulement si la trace est nouvelle (`INSERT … WHERE NOT EXISTS`) : un double envoi ne pousse rien deux fois. Fiche : `type`, `serie`, `comprise`, `series_comprises`, `sur`, `proposition`, `texte`, `fichiers` (avec `parties` au besoin), `recu_le` ; approbation : `choix` (`proposition` ou `version`), `proposition` (celle nommée, ou celle de la première série envoyée par la page), `ronde`, `approuve_le`, `echeance_finale` (délai final en jours ouvrables, fériés retirés) ; `consigne` pour la production. Avis à LMS (« Corrections de marque reçues (série n) », « Série hors forfait à chiffrer » en priorité normale, « Marque approuvée ») avec la liste du client, une donnée. Puis 303 vers `?envoye=…#marque` : la page l'annonce (`role="status"`) et ne montre plus que l'attente.
- Anti-abus, comme les autres formulaires publics : lien privé (jeton de 160 bits), Origin vérifiée, champ piège (`site_web` : on fait semblant), tailles bornées (8 Mo par envoi), une seule réponse par série et une seule approbation, `corrections` + 5 séries au plus ; textes et images du client échappés et transmis comme des données. Erreurs : message lié au champ (`aria-invalid`, `aria-describedby`, focalisé), annoncé, ce qui est tapé reste.
- Courriels « Vos propositions de logo sont prêtes » et « Vos corrections sont faites » : « Prochaine étape, sur votre page de suivi » (le bouton « J'approuve… », « Mes corrections »), puis « Vous préférez le courriel ? Répondez simplement à celui-ci ». Sans lien de suivi : l'ancien texte (répondre au courriel).

**Page de suivi du client** `GET/POST /s/<jeton>/suivi` (jeton de la soumission ; ouverte après le dépôt) : aperçu le plus récent, approbation (case à cocher), livraisons mensuelles, marque et ses réponses. Approuver : trace `approbation` (date, empreinte salée de l'IP comme l'acceptation de la soumission), `clients/<demande>/approbation.json` dans la file de production, facture Stripe du solde créée (une seule fois) et redirection vers sa page de paiement ; avis à LMS. Solde payé (webhook) : la tâche aux 5 minutes, à la première minute de chaque heure, pousse `clients/<demande>/mise_en_ligne.json` (feu vert de la mise en ligne), une seule fois. Rien à payer : feu vert tout de suite. CSP stricte (`script-src 'self'` : seulement `/m/modif.js` avec « Mes corrections » ; `img-src 'self' blob:`), Origin vérifiée au POST, tout échappé ; la page marche sans script.

**Routes d'administration** (clé `ADMIN_KEY`) :
- `GET /admin/retours` : 60 derniers fichiers (état `fait`, `rejete`, `erreur`, `en_cours`, détail, essais) et 60 dernières traces (aperçus, approbations, livraisons, mises en ligne, accès ; jamais l'empreinte de l'IP).
- `POST /admin/retours` `{ "traiter": true }` : un passage tout de suite (bouton « Traiter un passage maintenant » de /admin).

**Conservation** (purge quotidienne) : journal des fichiers 90 jours ; traces 400 jours ; réponses de rejet, fiches d'approbation et réponses de marque (`clients/%/marque/reponses/%`) effacées du serveur dès qu'elles sont poussées.

Tables (créées toutes seules par `assurerTables`) : `rt_fichiers` (chemin, sha, type, etat, etapes, essais, pris, recu, maj, detail, supprime), `rt_traces` (id, type, demande, site_id, service, mois, donnees, etat, cree, maj).

Intégration (déjà faite dans `index.js`) :

```js
import { rtTables, rtTraiter, rtRouter, rtPurger } from "./retours.js";
// assurerTables : await rtTables(env);   routeur : rtRouter(req, env, ctx, OUTILS_RT) pour /s/<jeton>/suivi et /admin/retours
// aux 5 minutes : await rtTraiter(env, OUTILS_RT, { maintenant });   chaque jour : await rtPurger(env);
```

## Rappels de renouvellement des domaines (`src/domaines.js`)

Cloudflare Registrar renouvelle les domaines et débite la carte de LMS environ 30 jours avant l'échéance. La date d'échéance vient de la surveillance (lecture RDAP ou saisie dans /admin). Chaque jour, après la surveillance, à **60 puis 45 jours** de l'échéance (jamais à 30 jours ou moins : les alertes de la surveillance prennent le relais) :

- **Abonnement d'hébergement actif** (demande liée à la fiche, forfait Hébergement ou Tranquillité, abonnement Stripe `active`, `trialing` ou `past_due`) : le client apprend que le renouvellement est fait pour lui, « compris dans votre abonnement » pour un .ca, au prix coûtant pour les autres extensions (conditions, art. 6) ; LMS reçoit le montant prévu (prix coûtants indicatifs de Cloudflare : .ca 9,19 $ US, .com 11,17 $ US, variable `DOMAINES_PRIX_USD`, ex. `{"ca":9.5}`), la date du débit et le rappel de vérifier la carte.
  Le client lit aussi l'estimation en $ CA (LPC, art. 54.4 : il paie en dollars canadiens) : `domCad`, au taux fixe prudent de `catalogue.json › domaines`
  (`taux_usd_cad`, `taux_date`), arrondie au dollar supérieur, comme l'article 6 des conditions et le forfait Hébergement (avant le paiement). Prix et taux
  sont aussi dans `catalogue.json › domaines.prix_usd` (test.mjs vérifie qu'ils concordent) ; les changer change les conditions (nouvelle version datée).
- **Abonnement inactif** : le client apprend que le domaine expirera sauf s'il réactive l'hébergement, le fait renouveler au prix coûtant ou le transfère (code gratuit), avec un lien de réponse prêt pour chaque choix et le lien des conditions ; LMS reçoit la date où couper le renouvellement automatique dans Cloudflare.
- **Statut inconnu** (fiche sans demande liée) : le client n'est pas avisé ; LMS est avisée et peut forcer le statut dans /admin › Domaines.

Un seul courriel groupé par jour à LMS. Priorité « normal » du plafond commun (un courriel retenu par le plafond part le lendemain par la file d'attente). Au plus 5 courriels aux clients par jour (la suite le lendemain : les seuils sont des fenêtres). Chaque avis est noté dans `dom_rappels` (fiche, domaine, échéance, seuil ; client et LMS séparément) dès qu'il part : **aucun doublon**, un envoi raté repart le lendemain. Domaine renouvelé (date repoussée) : les seuils repartent pour la nouvelle échéance. Rappels gardés 400 jours.

Routes (clé `ADMIN_KEY` ; aussi la section « Domaines » de /admin) :
- `GET /admin/domaines` : chaque domaine de client, par échéance : jours restants, débit prévu, statut de l'abonnement et sa source (`abonnement`, `force`, `sans_demande`), prix coûtant, rappels envoyés.
- `POST /admin/domaines` `{ "site_id": "toitures-gagnon", "abonnement": "actif" | "inactif" | "auto" }` : forcer le statut (fiche sans demande liée, abonnement payé hors Stripe) ; `auto` revient au calcul.

Tables (créées toutes seules) : `dom_rappels` (cle, site_id, domaine, expire, seuil, statut, client, lms, quand), `dom_reglages` (site_id, abonnement, maj).

## Conservation et destruction des renseignements (Loi 25) (`src/conservation.js`)

Chaque jour (tâche `17 7 * * *`, à la place de l'ancienne ligne qui n'effaçait que la table `demandes`), le module applique les durées promises par la politique de confidentialité (`src/legal/confidentialite.html`, sections 6, 8 et 9), **en lots bornés** : au plus 10 demandes détruites (toutes règles ensemble), 10 dossiers fermés, 10 archives échues et 20 dossiers retirés du dépôt par passage, la suite au passage suivant (`bilan.restant`). Coût : **2 sous-requêtes** un jour ordinaire (une lecture groupée, une écriture groupée par `DB.batch`, tout ou rien) ; au plus **16** les jours de ménage du dépôt GitHub (mesuré : 11 avec 20 dossiers retirés, 15 avec une demande de modification en plus).

### Durées : promis → appliqué

| Donnée | Table ou emplacement | Durée promise (politique) | Avant ce module | Maintenant |
|---|---|---|---|---|
| Demande qui ne devient pas un projet : coordonnées, message, panier, empreinte d'IP | `demandes` | 12 mois après la réception (§ 8) | ligne de `demandes` seulement | détruite avec **toutes** ses tables liées (lignes suivantes) et son dossier GitHub |
| Soumission et preuve d'accord (date, **empreinte d'IP de l'acceptation**) | `soumissions` | « gardées avec votre soumission » (§ 8) | **jamais détruites** | avec la demande ; orphelines de l'ancienne purge : détruites |
| Ajustements de prix | `ajustements` | avec la demande | **jamais** | avec la demande |
| Prix figés de la soumission | `prix_figes` | « détruits avec elle » (§ 8) | avec la demande (`figer.js`) | idem, dans le même lot |
| Rappel de soumission non payée (date) | `soumission_rappels` | 90 jours (§ 8) | 90 jours (`parcours.js`) | idem, et avec la demande |
| Questionnaire de démarrage (textes, adresse, téléphone, renseignements légaux) | `departs` | avec le dossier client (§ 8) | **jamais** | avec le dossier |
| Photos et logo du questionnaire (en parties) | `fichiers` ; contenu en attente dans `sortie` | avec le dossier client | **jamais** (une photo jamais poussée gardait son contenu) | avec le dossier (lignes poussées et en attente) |
| Accès aux comptes (état, dates, rappels) | `acces_comptes` | ≤ 30 jours après la fermeture du dossier (§ 8) | 30 jours après « fermée » (`acces.js`), mais un dossier n'était fermé qu'à la main | idem, et la fermeture est maintenant automatique |
| Aperçu, approbation (empreinte d'IP), livraisons mensuelles, mise en ligne (adresse, domaine, échéance), accès reçus (note de la production) | `rt_traces` | 400 jours (§ 8) | 400 jours (`retours.js`) | idem, et avec le dossier |
| **Dossier client** (tout ce qui précède, statut « client » ou facture payée) | `demandes` et tables liées | « pendant le projet et vos abonnements » (§ 8) | **jamais**, sauf statut « fermée » mis à la main (et alors seule la ligne `demandes`, 12 mois après la réception) | **fermé automatiquement** : livré (approbation avec feu vert, solde payé, ou marque payée au complet), aucun abonnement Stripe actif (`active`, `trialing`, `past_due`, `unpaid`, `incomplete`, `paused`) et 90 jours sans activité ; ou 365 jours sans activité (projet abandonné). **Détruit 30 jours après la fermeture** (automatique ou à la main) |
| **Factures et pièces comptables** : numéro, date, montant, statut, lien Stripe ; date, nom de l'entreprise, province, montants | `factures` ; `cs_archives` | « le temps exigé par les lois fiscales » (§ 8) | `factures` **jamais détruite** ; nom de l'entreprise perdu avec la demande | **gardées 6 ans après la fin de l'exercice** de la dernière facture (voir plus bas), sans coordonnées, questionnaire ni empreinte d'IP ; puis détruites. Brouillons et abonnements (sans numéro) : avec la demande |
| Site du dossier (id = la demande en minuscules) : fiche, courriel du client | `sites` | avec le dossier | **jamais** | avec le dossier (jamais une démo ni une fiche faite à la main) |
| Tables du site : formulaire, surveillance, domaine, modifications, rendez-vous, assistant, portail (documents compris), boutique et produits | `messages`, `surveillance*`, `dom_*`, `modif_*`, `rdv*`, `chat_*`, `portail_*`, `bq_boutiques`, `bq_produits`, `bq_paniers` | leurs durées (§ 8, § 9) | leurs purges ; **réglages jamais** | leurs purges, et tout avec le site détruit ; les commandes de boutique gardent leurs 13 mois (`boutique.js`) |
| Dossier de production : commande, questionnaire, photos, logo, étude, cadrage | GitHub `clients/<demande>/` et `clients/<site>/` (lms-production) | « pendant la production et l'entretien de votre site » (§ 6) | **jamais** | retiré dès que le dossier n'existe plus dans D1 (réconciliation, au moins une fois par semaine) |
| Demande de modification et ses fichiers | `modif_demandes` ; GitHub `clients/<site>/modifications/<n>/` | 12 mois après la fermeture (§ 8) | D1 : 12 mois (`modif.js`) ; **GitHub jamais** | GitHub : retirée 12 mois après la fermeture (file `cs_github`, notée 7 jours d'avance) |
| Messages du formulaire de contact | `messages` | 90 jours (§ 9) | 90 jours | idem, et avec le site |
| Courriel retenu par le plafond | `courriels_attente` | 7 jours (§ 8) | 7 jours (`envois.js`) | inchangé |
| Surveillance (disponibilité, pannes, rapports) | `surveillance*` | 400 jours (§ 8) | 400 jours (`surveillance.js`) | idem, et avec le site |
| Avis d'échéance de domaine | `dom_rappels` | 400 jours (§ 8) | 400 jours (`domaines.js`) | idem, et avec le site |
| Rendez-vous, assistant, portail, boutique (§ 9) | `rdv`, `chat_*`, `portail_*`, `bq_*` | 90 jours après la date ; ≤ 30 jours ; 30 jours après la fin de l'accès, messages 12 mois ; commandes 13 mois | leurs modules | inchangés, et avec le site |

### Exception légale : factures gardées 6 ans

Loi sur l'administration fiscale (art. 35.2), Loi de l'impôt sur le revenu (art. 230) et Loi sur la taxe d'accise : registres et pièces justificatives gardés **6 ans après la fin de l'exercice** auquel ils se rapportent. Quand une demande qui a des factures **numérotées** est détruite, le module garde seulement ses lignes de `factures` (numéro, date, montant, statut, lien de la facture Stripe, client Stripe) et une ligne `cs_archives` (code, date de réception, nom de l'entreprise, province pour les taxes, total, mensuel). Tout le reste part : nom de la personne, courriel, téléphone, message, panier, questionnaire, photos, empreintes d'IP. L'archive et ses factures sont détruites quand la **dernière** facture a passé ses 6 ans : fin d'exercice `CONSERVATION_FIN_EXERCICE` (`MM-JJ`, `12-31` par défaut ; un 29 février est refusé). Ex. exercice au 31 décembre : une facture de mai 2027 est gardée jusqu'au 31 décembre 2033, détruite le 1er janvier 2034. Les factures orphelines (demandes détruites par l'ancienne purge) suivent la même limite ; sans numéro, elles partent tout de suite.

### Fermeture automatique et réouverture

Activité d'un dossier : réception, factures (dont les mensualités), acceptation, questionnaire, aperçus et livraisons, demandes de modifications, messages reçus par le formulaire du site (un site encore utilisé n'est jamais fermé), réouverture. Fermé : statut `fermee` et date dans `cs_dossiers`. Une fermeture faite à la main dans /admin est notée au passage suivant. **Rouvrir** = remettre un autre statut dans /admin avant les 30 jours : rien n'est détruit, et la réouverture compte comme une activité (pas de nouvelle fermeture avant 90 jours).

**Avis 14 jours avant la destruction** (Loi 25, art. 12.1 : décision automatisée ; dossier de conformité, pièce 06, section 3.5). Un dossier fermé **automatiquement** (motif `auto:livre` ou `auto:inactif` ; pas une fermeture faite à la main, qui est une décision humaine) reçoit un courriel au client quand sa destruction est à 14 jours ou moins (fermé depuis 16 jours) : date de fermeture et raison, date de destruction (« à partir du … »), ce qui est détruit et ce qui reste (factures), et le moyen de **demander une copie**, de **rouvrir le dossier** ou de **présenter ses observations** à une personne (répondre au courriel, ou info@lmsdigital.ca). Plafond commun (`envois.js`), priorité `normal`, au plus 3 avis par passage. **Un seul avis par fermeture** : table `cs_avis` (demande, ferme_le, envoye, etat), prise atomique (`INSERT … ON CONFLICT … WHERE ferme_le différente RETURNING`) dans le lot d'écriture, avant l'envoi ; deux passages simultanés n'envoient jamais deux avis ; un dossier rouvert puis refermé (nouvelle date) reçoit un nouvel avis. États (`bilan.avis`, /admin) : `envoye`, `en_file` (plafond du jour : part demain), `echec` (refus de ZeptoMail, noté, pas renvoyé), `sans_courriel` (contact par téléphone : noté, à faire à la main), `pas_active` (sans `ZEPTO_TOKEN` : nouvel essai au passage suivant), `erreur` (passagère : relâché, nouvel essai), `deja_pris`. En **simulation** : `simulation` (« avis qui serait envoyé »), rien n'est envoyé ni écrit. Coût : 2 sous-requêtes par avis (plafond commun, ZeptoMail) et une écriture groupée de plus ; ces jours-là, le ménage GitHub peut attendre le passage suivant (budget de 16). Le bilan et le journal n'ont que le code et les dates, jamais les coordonnées. Limite : la destruction n'est pas reportée si l'avis part en retard (plafond, passages manqués) ou ne peut pas partir (`sans_courriel`).

### Dépôt GitHub de production

Un seul commit par passage, par l'API Git Data, avance rapide seulement (`force: false`) : lecture de la branche (`GET /branches/main`), de la racine et de `clients/` (3 lectures) ; l'arbre `clients/` est **reconstruit sans base** avec la liste des entrées gardées (comportement documenté ; aucune suppression par `sha: null`), puis la racine (`base_tree`, seule l'entrée `clients` change), le commit et la référence (4 écritures). Une demande de modification ajoute 2 lectures et 2 arbres (un site par passage). L'API Contents coûterait une requête par **fichier** (photos en parties comprises) et un commit par fichier. Si la production pousse pendant le ménage, GitHub refuse la référence et le passage suivant recommence (idempotent : tout est recalculé). Au plus 20 dossiers par commit. Jamais touché : `retours/`, `etat/`, les fichiers de `clients/` et les dossiers dont le nom n'est pas `LMS-aammjj-xxxx` ni `lms-aammjj-xxxx` (fiches faites à la main). **Garde-fous** : rien n'est retiré si la table `demandes` est vide, ou si plus de 25 dossiers ET plus de la moitié paraissent orphelins (le bilan l'indique) ; les lignes orphelines de D1 ne sont pas balayées non plus si `demandes` est vide. Pas de ménage le 1er du mois (rapports mensuels de la surveillance dans la même tâche), sauf passage manuel. Branche : `GITHUB_BRANCHE` (défaut `main`). Commit sans aucun code de client dans le message.

**Limite** : retirer un dossier de l'arbre ne l'efface pas de **l'historique Git** du dépôt privé ; les anciennes versions restent lisibles par qui a accès au dépôt. Pour une destruction complète, réécrire l'historique de temps en temps (nouveau dépôt avec l'état courant, ou `git filter-repo` puis demande de purge du cache à GitHub) : à faire par le coordonnateur.

### Mode simulation (premier déploiement)

`CONSERVATION_SIMULATION = "1"` dans `wrangler.toml` (variable absente : simulation aussi ; **seul `"0"`** l'arrête) : la nouvelle conservation **ne détruit rien, ne ferme rien et n'écrit rien dans GitHub** (lectures seulement, au premier passage puis chaque semaine). Elle écrit son bilan (ce qui serait détruit, fermé, archivé, retiré du dépôt) dans `etat.conservation_bilan`, visible dans **/admin › Conservation des renseignements**, et une ligne dans le journal du Worker (codes de demande et nombres, aucun renseignement personnel). Pendant la simulation, l'**ancienne purge** (lignes `demandes` non retenues de plus de 12 mois, sans leurs tables liées) continue telle quelle, pour ne rien garder plus longtemps qu'avant ; seule autre écriture : la file `cs_github` des dossiers de modifications (sinon perdus quand `modif.js` efface les demandes de modifications de 12 mois). **Pour passer en réel** : vérifier le bilan dans /admin (bouton « Faire un passage maintenant »), mettre `CONSERVATION_SIMULATION = "0"`, déployer.

### Routes et tables

- `GET /admin/conservation` (clé `ADMIN_KEY`) : `{ ok, simulation, github, regles, bilan }` (règles appliquées, dernier bilan).
- `POST /admin/conservation` `{ "passer": true }` : un passage tout de suite (ménage GitHub compris, même le 1er du mois) ; rend le bilan. En réel, il détruit pour de vrai (la page demande confirmation) et envoie les avis de 14 jours dus.
- Tables (créées toutes seules, `VERSION_SCHEMA` 2026-12-17-1) : `cs_dossiers` (demande, ferme_le, motif, rouvert_le, maj), `cs_archives` (demande, recu, entreprise, region, total, mensuel, archive_le), `cs_github` (chemin, du, raison, cree), `cs_avis` (demande, ferme_le, envoye, etat). Clés d'`etat` : `conservation_bilan`, `conservation_github`.

```js
import { csTables, csQuotidien, csRouter } from "./conservation.js";
// assurerTables : await csTables(env);   routeur : /admin/conservation → csRouter(req, env, ctx, { autorise, assurerTables, envoyerCourriel })
// tâche 17 7 * * *, avant modifPurger : await csQuotidien(env, { maintenant, envoyer: envoyerCourriel });
```

## Accès, portabilité et destruction sur demande (Loi 25) (`src/vieprivee.js`)

Pour répondre à une demande d'accès, de portabilité ou de destruction (Loi 25, art. 27 à 30 ; dossier de conformité, pièce 05, étapes 4 et 5). Aucune table : le module lit et détruit celles des autres.

- `GET /admin/export?demande=LMS-AAMMJJ-XXXX` (clé `ADMIN_KEY`) : fichier JSON (`export-<demande>.json`, `lms-digital/export-1`) de **tout ce que le serveur garde** sur la demande, en un aller-retour D1 (plus un pour `renseignements.desabonnements` : les désabonnements du contact, par l'empreinte de son courriel ; `site.desabonnements` : leur nombre pour les clients du commerce) : `renseignements` (demande et panier, soumissions, ajustements, prix figés, rappels, questionnaire, fichiers, accès aux comptes, factures, traces de production, fermeture, avis de destruction, archive comptable, file de production) et `site` (fiche, messages du formulaire, modifications, surveillance, domaine, rendez-vous, assistant, portail, boutique), plus `omis`, `ailleurs` (dépôt de production, Stripe, Zoho Mail, logiciel comptable, journaux de Cloudflare) et `tronques` (plus de 1000 lignes). **Jamais copiés** : jetons des liens privés et de session (soumission, questionnaire, modifications, portail, boutique), jetons hachés, empreintes d'IP (leur présence est décrite), liens privés des factures Stripe et du portail, contenu des fichiers (chemins seulement) ; dans les colonnes JSON, les clés `ip_hash`, `jeton…`, `…_hash`, `token`, `secret` sont retirées. Après une destruction, l'exportation montre ce qui reste (factures, archive). Document interne : à relire avant de le remettre (les tables du site contiennent des renseignements des clients du commerce).
- `GET /admin/export?courriel=<adresse>` (clé `ADMIN_KEY`) : demande d'accès d'une personne qui n'est pas cliente de LMS (client d'un commerce) : `export-personne.json` (`lms-digital/export-personne-1`) avec ses désabonnements (commerce, date, comment ; jamais l'empreinte), ses rendez-vous, ses comptes d'espace client et ses messages du formulaire, sur tous les sites, en un aller-retour D1. Même champ dans /admin › Conservation (un courriel au lieu d'un code).
- `POST /admin/detruire` `{ "demande": "LMS-…", "confirmation": "LMS-…" }` (clé `ADMIN_KEY` ; la confirmation doit être le code retapé) : destruction **immédiate**, avec les requêtes de `conservation.js` (`CS_SQL_ARCHIVER`, `CS_SQL_DETRUIRE`, `CS_SQL_SITE`), en **un seul lot D1** (tout ou rien) : la demande, ses tables liées (`soumissions`, `ajustements`, `departs`, `fichiers`, `prix_figes`, `acces_comptes`, `soumission_rappels`, `rt_traces`, `cs_dossiers`, `cs_avis`), sa file de production (`sortie`, rien ne sera poussé) et son site avec toutes ses tables. **Gardé** (lois fiscales, comme `conservation.js`) : factures numérotées et archive `cs_archives`, détruites par la conservation 6 ans après l'exercice ; les commandes de boutique gardent leurs 13 mois. **Refusée** (409) si un abonnement Stripe est encore actif : l'annuler d'abord. Marche aussi pendant la simulation (décision expresse). Dépôt de production : `clients/<demande>/` et `clients/<site>/` retirés tout de suite, en un commit (`csGithub` limité à ces deux dossiers, message « Destruction sur demande (Loi 25) », sans code de client) ; sans GitHub ou en erreur : `clients/<demande>` dans la file `cs_github`, et la réconciliation de la conservation le retire au passage suivant (mode réel). **Jamais détruits** : les désabonnements (`desabonnements`, une empreinte seulement : sinon on écrirait de nouveau à ces personnes). Rend `{ ok, demande, detruit (lignes par table), garde { factures, archive_comptable, desabonnements }, github }`. Coût : 2 allers-retours D1 (+1 pour la file), 7 appels GitHub au plus.
- /admin › Conservation : champ « LMS-AAMMJJ-XXXX », bouton **Exporter (JSON)** (téléchargement) et **Détruire maintenant…** (il faut retaper le code ; un code différent ne détruit rien).

```js
import { vpRouter } from "./vieprivee.js";
// routeur : /admin/export, /admin/detruire → vpRouter(req, env, ctx, { autorise, assurerTables })
```

## Décisions automatisées : textes d'information (Loi 25, art. 12.1)

Dossier de conformité, pièce 06, section 3. Chaque décision prise sans intervention humaine dit comment elle est prise et comment demander qu'une personne la revoie :
- **Soumission** (`soumission.js`, `soTexteCalcul`) : sous les totaux de la page `/s/<jeton>` (lien « Revoir ma soumission » vers info@) et dans le courriel de la soumission (`parcours.js`, pas dans le rappel). Panier standard : « Comment ce prix est calculé » (panier, prix de lancement ou réguliers selon la date de réception, taxes de la province ; une personne peut revoir la soumission). Étude sur mesure chiffrée par la production (`donnees.panier_client`, `retours.js`) : « Comment cette soumission a été préparée » (outil d'intelligence artificielle, sans intervention humaine ; renseignements utilisés et principaux facteurs sur demande, correction, revue par le président ; rien à payer avant l'acceptation).
- **Modifications** (`modif.js`) : courriel « hors forfait » et page `/m/<jeton>` : le temps est estimé par l'outil de production ; en désaccord avec l'estimation ou le classement « hors forfait », répondre au courriel : le président la revoit.
- **Fermeture automatique** : avis 14 jours avant la destruction (plus haut).
- **Limites anti-abus** : chaque refus donne un autre moyen de joindre une personne : `/demande` (info@lmsdigital.ca), formulaire, rendez-vous et portail des sites clients (« communiquez directement avec <commerce> »), assistant (formulaire), boutique (commerce ; lien d'inscription Stripe : info@), modifications (info@).

## Infolettre et fidélisation (`src/infolettre.js`, `src/fidelite.js`, `data/fidelite.json`)

Information juridique, pas un avis : les textes (case de consentement, courriels, politique) sont des gabarits à faire relire par un juriste.

### Deux canaux, jamais mêlés
ZeptoMail est un service de courriels **transactionnels**. Zoho : son service « is not intended for sending bulk marketing or promotional emails » et
recommande Zoho Campaigns pour ça ([FAQ ZeptoMail](https://help.zoho.com/portal/en/kb/zeptomail/faqs/sending-emails/articles/can-i-send-marketing-emails-newsletter-promotional-emails-with-zeptomail)) ;
son article [marketing vs transactional](https://www.zoho.com/zeptomail/articles/marketing-vs-transactional-emails.html) classe dans le marketing les
infolettres, les promotions et les demandes d'avis (« feedback and survey requests »). Donc :

| Message | Classement | Canal | Part aujourd'hui ? |
|---|---|---|---|
| Confirmation de l'inscription à l'infolettre | transactionnel (demandé à l'instant) | ZeptoMail | oui, dès que `ZEPTO_TOKEN` existe |
| « Votre site a 30 jours », bilan annuel | suivi du service acheté (non essentiel : type `lms_suivi_site`) | ZeptoMail | oui |
| Avis de crédit de recommandation | avis sur le compte (essentiel) | ZeptoMail | seulement si le programme est activé |
| Infolettre mensuelle | promotionnel | fournisseur promo | non : attend le fournisseur |
| Demande d'avis, offre de forfait, invitation à recommander | promotionnel | fournisseur promo | non : attend le fournisseur |

Fournisseur promo (`infolettre.js › nlFournisseur`) : variable `INFOLETTRE_FOURNISSEUR` (`brevo` ou `resend`) et secret `INFOLETTRE_CLE`.
Sans les deux : **mode non branché** : aucun appel réseau, le numéro du mois est noté `non_branche` dans `nl_numeros` (guide choisi, nombre de
destinataires), les messages promotionnels aux clients sont comptés `attente_fournisseur`, et le journal le dit une fois par mois. Le jour où le
fournisseur est branché, le numéro du mois en cours part au passage suivant. Les adaptateurs suivent la documentation publique des deux API
([Brevo](https://developers.brevo.com/reference/sendtransacemail), [Resend](https://resend.com/docs/api-reference/emails/send-email)) et sont testés
contre un serveur simulé seulement : **jamais contre le vrai service** (aucun compte). Premier envoi réel : à surveiller.

### Inscription (LCAP et Loi 25)
- `POST /infolettre` (JSON du script du site, ou formulaire HTML sans script) : origine permise seulement, champ piège `site_web`, 5 inscriptions par
  appareil par 10 minutes et 20 par jour, au plus 3 courriels de confirmation par adresse et jamais deux en 10 minutes. Même réponse que l'adresse
  soit nouvelle, en attente ou déjà inscrite.
- Case **jamais cochée d'avance** ; son texte exact et sa version viennent de `data/fidelite.json › consentement` (le site et le serveur lisent le
  même fichier ; une version différente est refusée, 409). Changer le texte = nouvelle `version`.
- Preuve (`nl_preuves`) : date et heure, geste (demande, confirmation, preferences, retrait), source (pied, guide:<clé>, page), version et texte exact
  de la case, empreinte d'IP salée (jamais l'IP).
- Double confirmation : `GET /infolettre/confirmer?…` montre un bouton (le GET ne change rien : les antivirus ouvrent les liens) ; le `POST` confirme.
  Lien signé (HMAC, `SEL_IP`), valide 7 jours.
- Centre de préférences `GET/POST /preferences?e=<empreinte>&x=&t=` : lien signé de 400 jours, sans mot de passe ; conseils mensuels, suivi du site,
  offres et invitations ; « Me retirer de tout » écrit l'exclusion de `desabo.js` (site `_lms`).
- Désabonnement : le lien « Se désabonner » de chaque envoi est celui de `desabo.js` (en un clic, RFC 8058). Effet immédiat : chaque passage commence
  par retirer les inscrits exclus (`NL_SQL_RETIRER`) et la prise du lot relit `desabonnements`. Au retrait, l'adresse est effacée tout de suite.
- Conservation (`conservation.js`) : inscription jamais confirmée 7 jours (`CS_INFOLETTRE_ATTENTE_JOURS`) ; preuve et empreinte 3 ans après le retrait
  (`CS_INFOLETTRE_PREUVE_ANS`) ; trace des envois 400 jours. Purge dans la tâche quotidienne (`nlPurger`, un aller-retour).

### Numéro mensuel (aucun travail manuel)
Tâche horaire `43 * * * *` (ses propres 50 sous-requêtes). Au plus un numéro par mois, à partir du premier mardi, de 9 h à 16 h (heure du Québec),
20 destinataires par passage. Contenu : `data/infolettre.json`, **fait par `tools/build.py` à partir de `src/guides`** (ne pas modifier à la main) :
- le guide du mois : jamais présenté, ou mis à jour (`maj`) depuis ; le plus récent d'abord. Aucun : pas de numéro ce mois-là (`sans_contenu`) ;
- le conseil : celui d'un autre guide, à tour de rôle : sa ligne d'en-tête `conseil: Phrase courte. Explication.`, sinon sa première puce
  « **Phrase complète.** Explication. » ;
- l'offre : un forfait du catalogue (`fidelite.json › infolettre.offres` ; un forfait retiré du catalogue est ignoré), son nom et sa description,
  **jamais de montant** dans le courriel : le prix se lit sur `/forfaits/`, toujours à jour ; retirée pour qui a décoché « Offres ».
Aucune image, aucun pixel, aucun lien de suivi. Chaque destinataire est pris (`nl_envois`) avant l'envoi : jamais deux fois le même numéro ; un refus du
fournisseur n'est pas repris.

### Fidélisation des clients (`fidelite.js`)
Source : `demandes` (statut `client`), `sites`, `surveillance.en_ligne` (date de mise en ligne), `factures`, `surveillance_jours`, `messages`,
`modif_demandes`. FD_LOT = 2 messages par heure, de 9 h à 17 h.

| Type | Déclencheur | Données du message | Fréquence | Arrêt |
|---|---|---|---|---|
| `j30` | 30 à 45 jours après la mise en ligne | disponibilité mesurée (si surveillé), messages du formulaire, renouvellement du domaine | une fois | voir plus bas |
| `bilan` | chaque anniversaire, jusqu'à 30 jours après | 12 mois de disponibilité, messages des 90 jours, modifications faites, forfait actif ou non | une fois par année | idem |
| `avis` | 10 à 30 jours, si `AVIS_GOOGLE` existe | le lien d'avis Google ; rien n'est offert en échange | une fois | idem |
| `recommandation` | 45 à 90 jours, si le programme est actif | le lien personnel `…/soumission/?ref=<code>` | une fois | idem |
| `forfait` | 60 à 120 jours, sans abonnement actif | les forfaits du catalogue (nom et description, sans montant), lien vers `/forfaits/` | une fois | idem |

Arrêt, pour tous : personne désabonnée de LMS ; catégorie décochée au centre de préférences ; dossier qui n'est plus `client` ; site inactif ; contact
par téléphone ; plus d'abonnement actif ni de paiement depuis 730 jours et pas d'inscription à l'infolettre (LCAP, art. 10(10) : relation d'affaires
en cours). Jamais plus d'un message par 14 jours. Une fenêtre passée n'est jamais rattrapée (un site en ligne depuis 200 jours ne reçoit pas « 30 jours »).
Déjà faits ailleurs et non refaits : rapport mensuel des sites hébergés (`surveillance.js`), rappels du domaine à 60 et 45 jours (`domaines.js`),
lien d'avis dans « votre site est en ligne » (`retours.js`). Un forfait mensuel n'a pas d'échéance.

### Programme de recommandation (décision de Simon : `data/fidelite.json › recommandation`)
`actif: true` et `credit_cents` supérieur à 0 l'activent partout (page « Après la mise en ligne », invitation, crédit). Mécanisme : le code du lien est
gardé pour l'onglet (`nav.js`), joint à la demande (`projet.parrain`, `site.js`) ; `fd_recommandations` l'inscrit si la demande vient d'une autre
personne, après la création du code ; quand le projet recommandé a une facture `solde` ou `complet` payée, `POST customers/<id>/balance_transactions`
(montant négatif, clé d'idempotence par projet) porte le crédit au solde Stripe du client : Stripe l'applique à sa prochaine facture. `max_par_an`
crédits par client. À vérifier avant d'activer : la clé restreinte `STRIPE_KEY` doit permettre d'écrire les « customer balance transactions » ; le
traitement comptable et fiscal du crédit, avec le comptable ; un article dans les conditions de vente (nouvelle version datée).

### Compteurs (`GET /admin/fidelite`, `GET /admin/infolettre`, et dans `GET /admin/demandes`)
Inscrits confirmés, en attente, retirés, envois des 30 jours, préférences décochées, numéros (état, guide, destinataires, envoyés, refus), messages de
fidélisation par type et par état, recommandations par état et total des crédits, dernier passage. Aucune adresse, aucune empreinte, aucun nom.

### Comparaison des fournisseurs d'envoi promotionnel (vérifiée le 19 décembre 2026)
| | Brevo | Resend | Zoho Campaigns |
|---|---|---|---|
| Palier gratuit | 300 courriels par jour | 3 000 par mois, 100 par jour | 500 contacts et 2 000 courriels par mois selon la page des prix (une page d'aide de Zoho dit 2 000 contacts : à confirmer) |
| Premier palier payant | 9 $ US par mois (5 000 courriels) | 20 $ US par mois (50 000 courriels) | non affiché dans la page lue |
| API | une clé, un appel par destinataire : adaptateur codé | une clé, un appel par destinataire, clé d'idempotence : adaptateur codé | OAuth 2.0 (jeton d'une heure à renouveler), listes et campagnes : **pas d'adaptateur** |
| Hébergement des données | Union européenne (France et Allemagne) | États-Unis (régions d'envoi : Virginie, Irlande, São Paulo, Tokyo) | centres É.-U., UE, Inde, Australie, Japon, Chine ; le Canada n'est pas dans la liste de l'API |
| Sources | [brevo.com/features/email-api](https://www.brevo.com/features/email-api/) | [resend.com/pricing](https://resend.com/pricing), [régions](https://resend.com/docs/dashboard/domains/regions) | [prix](https://www.zoho.com/campaigns/pricing.html), [API](https://www.zoho.com/campaigns/help/developers/access-token.html), [centres de données](https://www.zoho.com/campaigns/help/developers/data-centers.html) |

Quel que soit le choix : authentifier `lmsdigital.ca` chez le fournisseur (enregistrements DNS SPF et DKIM dans Cloudflare), désactiver son suivi des
ouvertures et des clics, faire l'évaluation des facteurs relatifs à la vie privée (Loi 25, art. 17 : données hors Québec) et inscrire son nom et son
pays dans la politique de confidentialité (section 6) **avant** le premier envoi. Non vérifié : que Brevo accepte l'en-tête `List-Unsubscribe` par son
API (sa page dit que les en-têtes standards ne sont pas pris en charge) ; le lien de désabonnement est de toute façon dans le corps de chaque message.
