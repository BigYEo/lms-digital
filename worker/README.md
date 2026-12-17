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
