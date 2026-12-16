# Réception des demandes et paiements — Cloudflare Worker

Remplace l'envoi par courriel (mailto) de l'étape 6 du configurateur. Le site envoie la demande en JSON à `https://api.lmsdigital.ca/demande`.

- **Enregistre** chaque demande dans une base D1 (gratuite) ;
- **Limite les abus** : 5 demandes par 10 minutes par visiteur, champ piège pour les robots, origines autorisées seulement ;
- **Ne garde jamais l'adresse IP** : seulement une empreinte salée ;
- **Envoie les courriels** (accusé de réception au client et avis à info@) avec ZeptoMail, dès que le secret `ZEPTO_TOKEN` existe ;
- **Page privée** `https://api.lmsdigital.ca/admin` (clé `ADMIN_KEY`) pour voir les demandes et changer leur statut ;
- **Détruit** chaque jour les demandes non retenues de plus de 12 mois (politique de confidentialité).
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
