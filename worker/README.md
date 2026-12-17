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

## Assistant de clavardage IA (`/c/<site>`)

Option à 99 $ (plus un frais mensuel) des sites clients : « Un assistant qui répond à vos clients jour et nuit, à votre image ». Un seul module (`src/chat.js`) pour tous les sites : chaque site a sa fiche de connaissances, rien d'autre à faire. Démo : `demo-toiture` (Toitures Boréal), réglages créés au démarrage (`INSERT OR IGNORE`).

**Tant que le secret `ANTHROPIC_API_KEY` n'existe pas**, le widget s'affiche mais dit « Assistant bientôt disponible : écrivez-nous par le formulaire » (champ désactivé, lien vers le formulaire), et `POST /c/<site>` répond `503 { ok: false, indisponible: true }`. Aucun appel, rien de compté.

| Route | Rôle |
|---|---|
| `GET /c/<site>/widget.js` | Widget autonome, sans dépendance, réglages intégrés (nom, couleur, accueil, lien du formulaire, téléphone). Mis en cache 10 minutes. Site sans réglages : 404 ; assistant en pause (`actif: 0`) : script vide, aucun bouton. |
| `POST /c/<site>` | Une question. JSON `{ "messages": [{ "role": "user" \| "assistant", "content": "…", "sceau": "…" }], "conversation": "<id>", "langue": "fr" }` → `200 { ok, reponse, sceau }`. Erreurs polies : `400` (vide), `413` (trop long), `429` (plafond IP ou site), `503` (sans clé, plafond global, API indisponible). CORS : domaines de la fiche du site (avec et sans www, HTTPS) et l'aperçu seulement ; sans `Origin` permise : 403. |
| `GET /admin/chat` | Réglages et usage du mois par site (messages, jetons, coût estimé en $ US), état de la clé, compteur global du jour. `?site=<id>` pour un seul ; `?site=<id>&conversations=1` : conversations gardées (si `garder_jours` > 0). |
| `POST /admin/chat` | Crée ou modifie les réglages d'un site (fusion : un champ absent garde sa valeur). `"preremplir": true` : fiche tirée du questionnaire de démarrage (table `departs`, demande `LMS-…` du site ou `"demande"`). Aussi dans la section « Assistant IA » de /admin. |

**Fonctionnement**
- API Messages d'Anthropic : `POST https://api.anthropic.com/v1/messages`, en-têtes `x-api-key`, `anthropic-version: 2023-06-01`, `content-type: application/json` ; corps `{ model, max_tokens: 400, system, messages }`. Modèle : `CHAT_MODELE` (défaut `claude-haiku-4-5`). Version d'API : `CHAT_VERSION_API` (facultatif). Délai maximal 25 s.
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
