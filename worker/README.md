# Réception des demandes — Cloudflare Worker

Remplace l'envoi par courriel (mailto) de l'étape 6 du configurateur. Le site envoie la demande en JSON à `https://api.lmsdigital.ca/demande`.

- **Enregistre** chaque demande dans une base D1 (gratuite) ;
- **Limite les abus** : 5 demandes par 10 minutes par visiteur, champ piège pour les robots, origines autorisées seulement ;
- **Ne garde jamais l'adresse IP** : seulement une empreinte salée ;
- **Envoie les courriels** (accusé de réception au client et avis à info@) avec ZeptoMail, dès que le secret `ZEPTO_TOKEN` existe ;
- **Page privée** `https://api.lmsdigital.ca/admin` (clé `ADMIN_KEY`) pour voir les demandes et changer leur statut ;
- **Détruit** chaque jour les demandes non retenues de plus de 12 mois (politique de confidentialité).

## État
Déployé automatiquement par Cloudflare (Workers Builds) à chaque poussée sur `main` : dossier `/worker`, commande `npx wrangler deploy`. Base D1 `lms-demandes` reliée.

## Tester
`node worker/test.mjs`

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
