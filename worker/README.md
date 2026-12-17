# Réception des demandes et paiements — Cloudflare Worker

Remplace l'envoi par courriel (mailto) de l'étape 6 du configurateur. Le site envoie la demande en JSON à `https://api.lmsdigital.ca/demande`.

- **Enregistre** chaque demande dans une base D1 (gratuite) ;
- **Limite les abus** : 5 demandes par 10 minutes par visiteur, champ piège pour les robots, origines autorisées seulement ;
- **Ne garde jamais l'adresse IP** : seulement une empreinte salée ;
- **Envoie les courriels** (accusé de réception au client et avis à info@) avec ZeptoMail, dès que le secret `ZEPTO_TOKEN` existe ;
- **Page privée** `https://api.lmsdigital.ca/admin` (clé `ADMIN_KEY`) pour voir les demandes et changer leur statut ;
- **Détruit** chaque jour les demandes non retenues de plus de 12 mois (politique de confidentialité).
- **Surveille les sites clients** en ligne (aux 5 minutes), avise LMS d'une panne et envoie chaque mois un rapport au client (voir plus bas).
- **Stripe** (dès que le secret `STRIPE_KEY` existe) :
  - bouton « Synchroniser le catalogue Stripe » : crée les produits et les prix depuis `data/catalogue.json` (prix de lancement et prix régulier, clés `lms_<article>_lancement` / `_regulier`) ;
  - boutons « Facturer le dépôt (50 %) », « Facturer le solde », « Facturer la commande » (marque seule) : le serveur recalcule les lignes à partir du catalogue, ajoute TPS + TVQ (QC) ou TVH (ON), et Stripe envoie la facture au client avec un lien de paiement ;
  - bouton « Démarrer les forfaits mensuels » : abonnement Stripe, facture envoyée chaque mois ;
  - `/stripe/webhook` : une facture payée met à jour la page /admin, la demande passe à « client » après le dépôt, et un avis part vers info@ (si ZeptoMail est configuré).

## Soumission en ligne
Un panier standard reçoit sa soumission dès la demande (voir « Parcours d'achat » plus bas). Sur /admin, « Créer la soumission en ligne »
donne aussi un lien privé (valide 30 jours), par exemple après une soumission expirée.
La page montre les lignes recalculées, les taxes, le dépôt, les forfaits mensuels et les conditions.
Le client coche « J'accepte » : l'acceptation est enregistrée (date, empreinte d'IP), la facture du dépôt
(ou du paiement complet pour une marque seule) est créée dans Stripe et il arrive sur la page de paiement.

## Parcours d'achat : de la demande au paiement (`src/parcours.js`)

Décision : **paiement immédiat, sauf le sur mesure.** Est « sur mesure » un panier de site qui contient au moins une option marquée
`"etude": true` dans `data/catalogue.json` (aujourd'hui : `gestion`, `config3d`, `fournisseur`). Le Worker lit le catalogue intégré
au déploiement : changer un drapeau `etude` demande un nouveau déploiement (automatique à la poussée sur `main`).

**Panier standard** (Kit de marque compris), avec `STRIPE_KEY` et une commande valide (articles connus, total positif) :
- `POST /demande` crée la soumission tout de suite et répond `201 { ok, ref, soumission: "https://api.lmsdigital.ca/s/<jeton>" }` ;
- même protection que pour le kit : le lien n'est renvoyé qu'au même appareil (empreinte d'IP salée de la demande). Un renvoi du même
  appareil donne `{ ok, ref, doublon: true, soumission }` ; d'un autre appareil, `{ ok, ref, doublon: true }` seulement ;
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
     -d '{"id":"LMS-261216-AB12","lignes":[{"nom":"App de gestion : routes et suivi des passages","montant":400}]}'
   ```
3. Envoyer la soumission : /admin › « Envoyer la soumission » (bouton des demandes sur mesure), ou
   ```
   curl -X POST https://api.lmsdigital.ca/admin/soumission -H "Authorization: Bearer $ADMIN_KEY" -H "Content-Type: application/json" \
     -d '{"id":"LMS-261216-AB12","envoyer":true}'
   ```
   Réponse `{ ok, url, envoye: true, a }` ; sinon `{ ok, url, envoye: false, raison }` (courriels pas branchés, contact par téléphone,
   soumission déjà acceptée) : envoyer alors le lien soi-même. La demande passe à « soumission » ; le courriel reprend les 4 étapes.

**Page de soumission** `/s/<jeton>` : indicateur « 1 Vérifier · 2 Accepter · 3 Payer le dépôt · 4 Questionnaire » (marque seule :
« 3 Payer · 4 Télécharger » pour le Kit, « 4 Démarrage » sinon) et un seul gros bouton par état :

| État | Étape mise en évidence | Bouton |
|---|---|---|
| Pas acceptée | 1 Vérifier | « Accepter et payer le dépôt » (case des conditions, puis Stripe en un geste) |
| Acceptée, pas payée | 3 Payer le dépôt | « Payer le dépôt maintenant » (page de la facture Stripe ; créée au besoin) |
| Dépôt payé | 4 Questionnaire (ou Télécharger) | « Remplir le questionnaire de démarrage » (ou « Télécharger votre Kit de marque ») |
| Questionnaire reçu | tout est fait | aucun, sauf « Payer le solde » quand la facture du solde est ouverte |
| Expirée | aucune | « Demander une nouvelle soumission » (courriel) |

Près du bouton : paiement par Stripe (carte ; Apple Pay et Google Pay si l'appareil les offre), solde seulement à l'approbation,
délai et rondes de corrections de la gamme, numéros de TPS et TVQ, date de validité. Aucun script ; lisible au cellulaire ; imprimable.
Le paiement reste la facture Stripe (`hosted_invoice_url`) : Stripe n'y renvoie pas le client, d'où la phrase « rechargez cette page »
et le courriel du questionnaire envoyé par le webhook.

**Rappel doux** (tâche aux 5 minutes, de 9 h à 19 h, heure du Québec, 3 par passage) : un seul courriel, 48 h après la création d'une
soumission ni payée ni expirée (acceptée sans paiement : « Dernière étape : le dépôt »), si la demande n'est ni « client » ni « fermée ».
Une soumission de plus de 7 jours n'est jamais relancée (pas de rafale au déploiement). Chaque rappel est noté dans `soumission_rappels`
(`cle` = demande|date de la soumission, jamais le jeton), même en échec : jamais deux rappels. Notes effacées après 90 jours.

**Site (configurateur, `assets/js/site.js`)** : la réponse peut contenir `soumission` pour tout panier standard (plus seulement le kit)
et `etude: true` pour le sur mesure ; le message de fin et le bouton doivent suivre (« Voir ma soumission et payer le dépôt » ;
« Votre soumission arrive d'ici 24 h »).

**Stripe** : les moyens de paiement offerts sur la page de la facture sont ceux des réglages de facturation
(Paramètres › Facturation › Factures › Moyens de paiement par défaut). Vérifier que Cartes, Apple Pay et Google Pay y sont activés.

## État
Déployé automatiquement par Cloudflare (Workers Builds) à chaque poussée sur `main` : dossier `/worker`, commande `npx wrangler deploy`. Base D1 `lms-demandes` reliée.

## Tester
`node worker/test.mjs` (D1 et Stripe simulés, aucun appel réel).

## Brancher Stripe
1. Stripe › Développeurs › Clés API › **Créer une clé restreinte** « lms-demandes » : écriture sur Products, Prices, Customers, Invoices, Subscriptions ; lecture sur Tax rates. Copier la clé `rk_live_…` dans le secret `STRIPE_KEY` du Worker.
2. Stripe › Workbench › Webhooks › **Ajouter une destination** : `https://api.lmsdigital.ca/stripe/webhook`, événements `invoice.finalized`, `invoice.sent`, `invoice.paid`, `invoice.payment_failed`, `invoice.voided`, `invoice.marked_uncollectible`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`. Copier le secret de signature `whsec_…` dans le secret `STRIPE_WEBHOOK_SECRET`.
3. Les taux de taxes doivent exister dans Stripe avec les noms affichés `TPS`, `TVQ` et `TVH` (non inclus dans le prix).
4. Facultatif : variables `TPS_NO` et `TVQ_NO` pour imprimer les numéros de taxes au bas des factures.
5. Rien d'autre : le serveur synchronise le catalogue tout seul aux 5 minutes (un lot à la fois, environ 45 minutes la première fois), puis seulement quand `data/catalogue.json` change ou à la fin des prix de lancement. Le bouton « Synchroniser le catalogue Stripe » de /admin le fait tout de suite.

## Déployer (tableau de bord Cloudflare)
1. Stockage et bases de données › D1 › créer la base `lms-demandes`, puis exécuter `schema.sql` dans sa console.
2. Workers et Pages › créer un Worker `lms-demandes`, coller `dist/worker.js` (généré par `node worker/bundle.mjs`).
3. Paramètres du Worker :
   - liaison D1 : variable `DB` → base `lms-demandes` ;
   - variables : `ALLOWED_ORIGINS`, `NOTIFIER` (voir `wrangler.toml`) ;
   - secrets : `ADMIN_KEY`, `SEL_IP` (et plus tard `ZEPTO_TOKEN`) ;
   - déclencheur Cron : `17 7 * * *` ;
   - domaine personnalisé : `api.lmsdigital.ca`.
4. Dans `data/catalogue.json`, mettre `contact.endpoint` à `https://api.lmsdigital.ca/demande`, puis `python3 tools/build.py` : le site l'utilise et la politique de sécurité (CSP) l'autorise.

## Formulaires de contact des sites clients (`/f/<site>`)

Un seul relais pour tous les sites livrés. Le formulaire du site client envoie au serveur, qui vérifie l'origine (domaines de la fiche, avec et sans `www`, HTTPS seulement), filtre les robots (champ piège `site_web`, 5 messages par 10 minutes et par adresse IP), garde une copie 90 jours et transmet au courriel du client par ZeptoMail. Le client répond directement au visiteur (« Répondre » = courriel du visiteur).

1. Créer la fiche (clé d'administration) :
   `POST /admin/sites` avec `{ "id": "toitures-gagnon", "nom": "Toitures Gagnon", "domaines": ["toituresgagnon.ca"], "courriel": "marc@toituresgagnon.ca" }`.
   `GET /admin/sites` liste les fiches et le nombre de messages des 30 derniers jours.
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
3. La politique de confidentialité du site client doit mentionner que les messages passent par LMS Digital (gabarit de la Mise en ligne légale).

## Surveillance des sites clients et rapport mensuel (`src/surveillance.js`)

Pour les forfaits Hébergement, Tranquillité et SEO local. Rien à faire : tout part des fiches `/admin/sites`.

- **Sites surveillés** : fiches actives (`actif = 1`) avec un vrai domaine (pas `*.lmsdigital.ca`), sauf les démos (`demo-…`) et les sites où la surveillance est coupée. Tant que son domaine n'a jamais répondu, un site reste « Pas encore en ligne » : aucune alerte, et rien ne compte dans la disponibilité. Une fiche créée par le questionnaire de démarrage passe donc en surveillance toute seule le jour de la mise en ligne.
- **Aux 5 minutes** : 8 sites au plus par passage, en rotation (le plus ancien d'abord ; un site qui vient d'échouer est revérifié au passage suivant). `HEAD https://<domaine>/` (GET si HEAD est refusé, retenu pour la suite), délai de 8 s, redirections non suivies. Réponse 2xx, 3xx ou 429 : en ligne ; 4xx, 5xx, délai dépassé ou aucune réponse : échec. Avec N sites, chacun est vérifié environ aux ⌈N/8⌉ × 5 minutes.
- **Alertes** (à `NOTIFIER`, jamais au client) : 2 échecs de suite, un seul courriel « Site en panne · <nom> » ; au retour, « Site rétabli · <nom> » avec la durée de la panne. Plusieurs sites tombés au même passage : un seul courriel groupé.
- **Domaines** : date d'expiration facultative (`domaine_expire`), à inscrire dans /admin (Sites surveillés). Rappel à `NOTIFIER` 30 jours puis 7 jours avant, une fois chacun (Cloudflare Registrar renouvelle lui-même ; le rappel sert à voir venir).
- **Rapport mensuel** (tâche quotidienne, à partir du 1er) : au courriel du client (`sites.courriel`), pour le mois précédent : disponibilité en %, pannes (date et durée), nombre de messages reçus par le formulaire (jamais leur contenu), état du domaine et date de renouvellement si connue, phrase de contact. Au plus 12 rapports par jour (variable facultative `SURVEILLANCE_RAPPORTS_JOUR`, 40 au plus : 50 sous-requêtes par passage et 100 courriels par jour chez ZeptoMail), la suite les jours suivants. Une copie groupée par jour part à `NOTIFIER`. Chaque envoi est noté dans `surveillance_envois` : rien ne part deux fois. Un client qui répond « désabonner » : `"rapport": false` (ci-dessous).
- **Purge** (quotidienne) : compteurs, pannes et envois de plus de 400 jours ; état des fiches supprimées.
- **Limites du plan gratuit** : la vérification passe en dernier dans la tâche aux 5 minutes et ses écritures partent en un seul lot D1. Si le Worker atteint sa limite de sous-requêtes (synchronisation Stripe en cours, par exemple), la vérification est ignorée, jamais comptée comme une panne.

Routes (clé d'administration, comme les autres) :
- `GET /admin/surveillance` : chaque site (hors démos) avec son état (`ok`, `panne`, `attente`), la dernière vérification, le temps de réponse, la disponibilité et les pannes des 30 derniers jours, la date d'expiration du domaine.
- `POST /admin/surveillance` : `{ "id": "toitures-gagnon", "surveiller": false }` (ou `true`), `{ "id": "…", "domaine_expire": "2027-03-14" }` (ou `null` pour l'effacer), `{ "id": "…", "rapport": false }`. Couper la surveillance ferme la panne en cours et remet le site à zéro.

Tables (créées toutes seules) : `surveillance` (état et réglages par site), `surveillance_jours` (vérifications et réussites par jour, heure du Québec), `surveillance_pannes` (début, fin), `surveillance_envois` (rapports et rappels envoyés).

## Rendez-vous en ligne (`/r/<site>`)

Option à 59 $ des sites clients (incluse dans le Haut de gamme). Un seul module (`src/rdv.js`) pour tous les sites : chaque site a ses réglages, rien d'autre à faire. Démo vivante : <https://api.lmsdigital.ca/r/demo-toiture>.

| Route | Rôle |
|---|---|
| `GET /r/<site>` | Page de réservation, **sans JavaScript** : service, date (le premier jour libre est déjà choisi), heures libres en boutons, nom, courriel, téléphone, note. `?service=…&date=AAAA-MM-JJ` pour une date précise, `&integre=1` pour un iframe (fond transparent). |
| `POST /r/<site>` | Réservation. Formulaire HTML (page de confirmation, avec le lien d'annulation) ou JSON avec `Accept: application/json` (`201 { ok, rdv, annuler }`). Champs : `service`, `debut` (UTC ISO donné par les créneaux), `nom`, `courriel`, `telephone`, `note`, piège `site_web`. `_retour` facultatif (page du site du client) : retour sur `…?rdv=confirme#rendez-vous`. |
| `GET /r/<site>/creneaux?service=&date=` | Heures libres en JSON (`creneaux: [{ debut, fin, heure }]`, `services`). CORS : domaines du site (avec et sans www) et l'aperçu seulement. |
| `GET /r/<site>/annuler/<jeton>` | Page d'annulation (rien n'est annulé à l'ouverture du lien) ; `POST` à la même adresse : annule et avise le commerce. |
| `GET /r/rdv.js` | Amélioration facultative : heures rafraîchies sans recharger. |
| `GET/POST /admin/rdv-reglages` | Réglages d'un site (clé d'administration). `GET ?site=<id>` pour un seul. |
| `GET /admin/rdv` · `POST /admin/rdv/annuler` | Prochains rendez-vous par site ; annulation par LMS (`{ "id": "rv_…" }`) : le client et le commerce sont avisés. Aussi dans la section « Rendez-vous » de /admin. |

**Règles** : jamais deux rendez-vous qui se chevauchent pour un même site (vérifié dans l'instruction d'insertion, plus un index unique) ; 3 rendez-vous à venir au plus par courriel et par site ; 5 réservations par heure au plus par adresse IP (empreinte salée, jamais l'IP) ; champ piège ; Origin obligatoire au POST (la page elle-même ou un domaine du site). Heures calculées dans le fuseau du site (America/Toronto) avec `Intl`, heure avancée comprise ; enregistrées en UTC.

**Courriels** (ZeptoMail, français, sobres) : confirmation au client (date, heure de l'Est, service, adresse si connue, lien d'annulation ; « Répondre » écrit au commerce) ; avis au commerce (`sites.courriel`, « Répondre » écrit au client) ; rappel environ 24 h avant (tâche aux 5 minutes, 5 au plus par passage, une seule fois, seulement si le rendez-vous a été pris plus de 30 h d'avance) ; avis d'annulation. Plafond : 60 courriels de rendez-vous par jour (variable `RDV_COURRIELS_JOUR`, pour garder de la place dans les 100 par jour de ZeptoMail) ; les rappels s'arrêtent 10 avant pour garder la place des confirmations. Au plafond, la réservation passe quand même et la page montre le lien d'annulation.

**Conservation** : rendez-vous effacés 90 jours après leur date ; annulations effacées dès que leur date est passée (purge quotidienne). Le jeton d'annulation n'est gardé que haché.

1. Créer la fiche du site (`POST /admin/sites`, voir plus haut), puis ses réglages, ou cliquer « Activer la prise de rendez-vous » dans /admin et ajuster le JSON :

```json
POST /admin/rdv-reglages
{ "site_id": "toitures-gagnon", "adresse": "12, rue Principale, Gatineau",
  "services": [{ "id": "estimation", "nom": "Estimation gratuite", "duree_min": 60 }],
  "horaires": { "lun": ["08:00-12:00", "13:00-16:00"], "mar": ["08:00-16:00"], "ven": ["08:00-12:00"] },
  "conges": ["2026-12-25", "2027-01-01"], "pas_min": 30, "delai_h": 24, "horizon_j": 60 }
```

   Jours : `dim lun mar mer jeu ven sam` ; plages `HH:MM-HH:MM` (plusieurs par jour) ; pas 15, 30 ou 60 min ; `actif: false` met en pause ; fuseau `America/Toronto` par défaut.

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
