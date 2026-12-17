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
Sur /admin, « Créer la soumission en ligne » donne un lien privé (valide 30 jours) à envoyer au client.
La page montre les lignes recalculées, les taxes, le dépôt, les forfaits mensuels et les conditions.
Le client coche « J'accepte » : l'acceptation est enregistrée (date, empreinte d'IP), la facture du dépôt
(ou du paiement complet pour une marque seule) est créée dans Stripe et il arrive sur la page de paiement.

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

## Portail client (`/p/<site>`)

Option à 399 $ des sites clients : « Un espace client sécurisé : factures, historique, documents ». Un seul module (`src/portail.js`) pour tous les sites qui l'achètent. Un commerce client de LMS (ex. un couvreur) offre à **ses** clients un espace sécurisé, accessible depuis son site. Démo vivante : <https://api.lmsdigital.ca/p/demo-toiture> (administration : <https://api.lmsdigital.ca/p/demo-toiture/admin>, lien envoyé à info@lmsdigital.ca).

**Client final** (le client du commerce) :

| Route | Rôle |
|---|---|
| `GET /p/<site>` | Connexion **sans mot de passe** : le client entre son courriel. Ne marche que si le portail est activé pour ce site. |
| `POST /p/<site>/connexion` | Envoie un lien magique (20 minutes, une seule fois). **Réponse toujours identique**, courriel inscrit ou non : le travail se fait après la réponse. |
| `GET /p/<site>/connexion/<jeton>` | Page « Me connecter » : ouvrir le lien ne consomme rien (les antivirus de courriel ouvrent les liens). `POST` à la même adresse : ouvre la session (témoin `__Secure-lms-portail`, 30 jours, `HttpOnly; Secure; SameSite=Lax; Path=/p/<site>`, strictement nécessaire : aucun consentement à demander). |
| `GET /p/<site>/espace` | Documents, factures (avec « Payer en ligne » si le commerce a fourni son lien https), historique des rendez-vous (si la prise de rendez-vous `rdv.js` est active pour ce site : table `rdv` lue par le courriel, en lecture seulement), messages. |
| `GET /p/<site>/document/<id>` | Téléchargement : session du bon client seulement, `Content-Disposition: attachment`. |
| `POST /p/<site>/message` | Message au commerce, relayé par courriel à `sites.courriel` (« Répondre » écrit au client) ; une copie reste dans le portail. 5 par heure, 20 par jour. |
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
- Courriels (ZeptoMail) : liens de connexion, avis de document ou de facture, messages au commerce. Plafond : 30 par jour pour le portail (variable `PORTAIL_COURRIELS_JOUR`) ; les avis s'arrêtent 10 avant et les messages 5 avant, pour garder la place des liens de connexion.
- **Conservation** (purge quotidienne) : liens et sessions expirés ; demandes de lien après 1 jour ; client retiré : il ne peut plus se connecter tout de suite, et ses documents, factures et messages sont effacés 30 jours plus tard (d'ici là, l'ajouter de nouveau avec le même courriel le rétablit) ; messages de plus de 12 mois.

**Mise en place pour un client** (une fois l'option payée) :
1. `POST /admin/portail` `{ "site_id": "<site>", "actif": true }` (ou « Activer le portail client » dans /admin).
2. Donner au commerce son lien d'administration `https://api.lmsdigital.ca/p/<site>/admin` (il reçoit le lien de connexion à `sites.courriel`).
3. Dans le menu du site client :

```html
<a href="https://api.lmsdigital.ca/p/toitures-gagnon">Espace client</a>
```

4. La politique de confidentialité du site client doit mentionner l'espace client (même gabarit que les formulaires et les rendez-vous).
