-- LMS Digital — base D1 des demandes du configurateur
CREATE TABLE IF NOT EXISTS demandes (
  id         TEXT PRIMARY KEY,           -- code de la demande (LMS-AAMMJJ-XXXX)
  recu       TEXT NOT NULL,              -- date ISO de réception
  statut     TEXT NOT NULL DEFAULT 'nouvelle',
  entreprise TEXT,
  nom        TEXT,
  contact    TEXT,
  region     TEXT,
  total      REAL,                       -- avant taxes
  mensuel    REAL,
  donnees    TEXT NOT NULL,              -- projet complet (JSON)
  ip_hash    TEXT                        -- empreinte salée de l'IP, pour limiter les abus (jamais l'IP elle-même)
);
CREATE INDEX IF NOT EXISTS idx_demandes_recu ON demandes (recu);
CREATE INDEX IF NOT EXISTS idx_demandes_ip ON demandes (ip_hash, recu);

-- Garde du schéma (src/fiabilite.js ; créée aussi automatiquement par le Worker) : version notée après la migration (cle = 'schema').
-- idx_demandes_ip sert aussi la reconnaissance des doublons (même référence $.ref de donnees, même appareil, 30 minutes).
CREATE TABLE IF NOT EXISTS meta (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL, maj TEXT NOT NULL);
-- Événements Stripe déjà traités (src/fiabilite.js › fiUneFois ; créée aussi par le Worker) : un double de Stripe ne refait rien.
-- Prise atomique sur la clé primaire avant tout effet ; fini : traitement terminé ; effacés après 35 jours (tâche quotidienne).
CREATE TABLE IF NOT EXISTS stripe_evenements (
  source TEXT NOT NULL,                       -- lms (/stripe/webhook) ou connect (/stripe/connect/webhook)
  id     TEXT NOT NULL,                       -- evt_… de Stripe
  type   TEXT,                                -- invoice.paid, checkout.session.completed…
  recu   TEXT NOT NULL,                       -- date ISO de la prise (reprise permise après 5 minutes sans fin)
  fini   TEXT,                                -- date ISO de la fin du traitement ; NULL : en cours (ou mort en route)
  PRIMARY KEY (source, id)
);

-- Courriels : plafond commun du jour (src/envois.js ; créées aussi automatiquement par le Worker au premier usage)
CREATE TABLE IF NOT EXISTS courriels_jour (    -- un compteur par jour (heure du Québec), réservé avant chaque envoi ; gardé 35 jours
  jour   TEXT PRIMARY KEY,                     -- AAAA-MM-JJ
  n      INTEGER NOT NULL DEFAULT 0,           -- courriels comptés ce jour-là
  alerte INTEGER NOT NULL DEFAULT 0            -- 1 : l'avis du seuil d'alerte (80 %) a été tenté
);
CREATE TABLE IF NOT EXISTS courriels_attente ( -- courriels refusés par le plafond, envoyés le lendemain ; effacés après 7 jours
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  jour     TEXT NOT NULL,                      -- jour du refus (heure du Québec)
  priorite INTEGER NOT NULL,                   -- 0 critique, 1 normal, 2 bas
  cree     TEXT NOT NULL,
  message  TEXT NOT NULL,                      -- JSON { a, nom, objet, corps, repondreA, repondreNom }
  essais   INTEGER NOT NULL DEFAULT 0,         -- réponses d'erreur de ZeptoMail (abandon à 3)
  pris     TEXT                                -- passage en cours (prise atomique)
);
CREATE INDEX IF NOT EXISTS idx_courriels_attente_ordre ON courriels_attente (priorite, id);

-- Factures et abonnements Stripe (créée aussi automatiquement par le Worker au premier usage)
CREATE TABLE IF NOT EXISTS factures (
  id       TEXT PRIMARY KEY,           -- id Stripe (in_… pour une facture, sub_… pour un abonnement)
  demande  TEXT NOT NULL,              -- code de la demande (LMS-AAMMJJ-XXXX)
  type     TEXT NOT NULL,              -- depot, solde, complet, abonnement, mensuel
  statut   TEXT NOT NULL,              -- open, paid, echec, void, uncollectible, active…
  montant  REAL,                       -- total taxes incluses (abonnement : mensuel avant taxes)
  url      TEXT,                       -- page de paiement Stripe
  numero   TEXT,
  client   TEXT,                       -- id client Stripe (cus_…)
  cree     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_factures_demande ON factures (demande);

-- Rendez-vous en ligne (src/rdv.js ; créées aussi automatiquement par le Worker au premier usage)
CREATE TABLE IF NOT EXISTS rdv_reglages (
  site_id    TEXT PRIMARY KEY,         -- fiche de la table sites
  actif      INTEGER NOT NULL DEFAULT 1,
  services   TEXT NOT NULL,            -- JSON [{ id, nom, duree_min }]
  horaires   TEXT NOT NULL,            -- JSON { "lun": ["09:00-12:00", "13:00-17:00"], … } (dim, lun, mar, mer, jeu, ven, sam)
  conges     TEXT NOT NULL DEFAULT '[]', -- JSON ["2026-12-25", …]
  pas_min    INTEGER NOT NULL DEFAULT 30, -- 15, 30 ou 60
  delai_h    INTEGER NOT NULL DEFAULT 12, -- délai minimum avant un rendez-vous
  horizon_j  INTEGER NOT NULL DEFAULT 60, -- jusqu'à combien de jours d'avance
  fuseau     TEXT NOT NULL DEFAULT 'America/Toronto',
  adresse    TEXT,                     -- adresse du commerce (courriels), facultative
  maj        TEXT NOT NULL,
  feries     INTEGER,                  -- jours fériés du Québec exclus : 1 ou NULL (défaut), 0 non (colonne ajoutée toute seule aux bases d'avant)
  feries_26dec INTEGER                 -- 26 décembre fermé aussi : 1 ; 0 ou NULL (défaut) non
);
CREATE TABLE IF NOT EXISTS rdv (
  id            TEXT PRIMARY KEY,
  site_id       TEXT NOT NULL,
  service       TEXT NOT NULL,         -- nom du service au moment de la réservation
  debut         TEXT NOT NULL,         -- UTC ISO
  fin           TEXT NOT NULL,         -- UTC ISO
  nom           TEXT NOT NULL,
  courriel      TEXT NOT NULL,
  telephone     TEXT,
  note          TEXT,
  statut        TEXT NOT NULL DEFAULT 'confirme',  -- confirme, annule
  jeton_hash    TEXT NOT NULL,         -- empreinte du jeton d'annulation (jamais le jeton lui-même)
  rappel_envoye INTEGER NOT NULL DEFAULT 0,        -- 0 à envoyer, 1 envoyé, 2 inutile (pris moins de 30 h d'avance)
  ip_hash       TEXT,
  cree          TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_rdv_creneau ON rdv (site_id, debut) WHERE statut = 'confirme';
CREATE INDEX IF NOT EXISTS idx_rdv_debut ON rdv (debut);
CREATE TABLE IF NOT EXISTS rdv_envois (jour TEXT PRIMARY KEY, n INTEGER NOT NULL);  -- courriels des rendez-vous par jour (plafond ZeptoMail)

-- Demandes de modifications des forfaits mensuels (src/modif.js ; créées aussi automatiquement par le Worker au premier usage)
CREATE TABLE IF NOT EXISTS modif_liens (
  site_id    TEXT PRIMARY KEY,         -- fiche de la table sites
  jeton_hash TEXT NOT NULL,            -- empreinte SHA-256 du jeton de la page /m/<jeton> (jamais le jeton lui-même)
  cree       TEXT NOT NULL,
  envoye     TEXT                      -- date d'envoi du lien au client (NULL : pas envoyé)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_modif_liens_jeton ON modif_liens (jeton_hash);
CREATE TABLE IF NOT EXISTS modif_demandes (
  id          TEXT PRIMARY KEY,        -- <site_id>/<AAAA-MM-JJ>-<n>
  site_id     TEXT NOT NULL,
  jour        TEXT NOT NULL,           -- AAAA-MM-JJ (heure du Québec)
  n           INTEGER NOT NULL,        -- numéro dans la journée
  mois        TEXT NOT NULL,           -- AAAA-MM (limite de 20 demandes par mois)
  recue       TEXT NOT NULL,
  statut      TEXT NOT NULL DEFAULT 'recue',   -- recue, en_cours, faite, hors_forfait
  urgence     TEXT NOT NULL DEFAULT 'normale', -- normale, urgente
  page        TEXT,
  description TEXT NOT NULL,
  fichiers    TEXT NOT NULL DEFAULT '[]',      -- JSON [{ nom, type, taille, chemin }] (les fichiers eux-mêmes passent par la table sortie)
  minutes     INTEGER NOT NULL DEFAULT 0,      -- temps utilisé pour cette demande
  note        TEXT,                            -- réponse au client
  maj         TEXT NOT NULL,
  ferme       TEXT                             -- date de passage à faite ou hors_forfait (purge 12 mois après)
);
CREATE INDEX IF NOT EXISTS idx_modif_demandes_site ON modif_demandes (site_id, recue);
CREATE INDEX IF NOT EXISTS idx_modif_demandes_statut ON modif_demandes (statut);
CREATE TABLE IF NOT EXISTS modif_temps (site_id TEXT NOT NULL, mois TEXT NOT NULL, minutes INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (site_id, mois));  -- minutes utilisées par mois (heure du Québec)

-- Assistant de clavardage IA (src/chat.js ; créées aussi automatiquement par le Worker au premier usage)
CREATE TABLE IF NOT EXISTS chat_reglages (
  site_id       TEXT PRIMARY KEY,         -- fiche de la table sites
  actif         INTEGER NOT NULL DEFAULT 1,
  nom_assistant TEXT NOT NULL,            -- ex. « Assistant Boréal »
  ton           TEXT NOT NULL,            -- ex. « chaleureux, simple et professionnel »
  fiche         TEXT NOT NULL,            -- connaissances : services, heures, territoire, prix donnés par le client, FAQ (6000 caractères au plus)
  accueil       TEXT,                     -- premier message affiché par le widget
  couleur       TEXT,                     -- couleur de marque (#RRGGBB)
  lien_contact  TEXT,                     -- formulaire de contact du site (chemin /… ou https://…)
  telephone     TEXT,
  plafond_mois  INTEGER NOT NULL DEFAULT 1000,  -- messages par mois ; avis à info@ à 80 %
  garder_jours  INTEGER NOT NULL DEFAULT 0,     -- 0 : aucune conversation gardée ; au plus 30
  maj           TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_compteurs (site_id TEXT NOT NULL, jour TEXT NOT NULL, messages INTEGER NOT NULL DEFAULT 0, erreurs INTEGER NOT NULL DEFAULT 0,
  jetons_entree INTEGER NOT NULL DEFAULT 0, jetons_sortie INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (site_id, jour));   -- agrégés par jour (heure du Québec), 400 jours
CREATE TABLE IF NOT EXISTS chat_limites (cle TEXT PRIMARY KEY, n INTEGER NOT NULL, expire TEXT NOT NULL);           -- plafonds : empreinte d'IP par minute et par jour, site par mois, global par jour
CREATE TABLE IF NOT EXISTS chat_avis (cle TEXT PRIMARY KEY, quand TEXT NOT NULL);                                    -- avis déjà envoyés (80 % du plafond, clé refusée)
CREATE TABLE IF NOT EXISTS chat_conversations (id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL, conversation TEXT, quand TEXT NOT NULL,
  question TEXT NOT NULL, reponse TEXT NOT NULL, expire TEXT NOT NULL);                                              -- seulement si garder_jours > 0
CREATE INDEX IF NOT EXISTS idx_chat_conversations_site ON chat_conversations (site_id, quand);

-- Portail client (src/portail.js ; créées aussi automatiquement par le Worker au premier usage)
CREATE TABLE IF NOT EXISTS portail_reglages (
  site_id     TEXT PRIMARY KEY,          -- fiche de la table sites (le courriel du commerce est sites.courriel)
  actif       INTEGER NOT NULL DEFAULT 1,
  nom_affiche TEXT,                      -- facultatif, sinon sites.nom
  couleur     TEXT,                      -- facultative, #RRGGBB
  maj         TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS portail_clients (
  id        TEXT PRIMARY KEY,            -- c_…
  site_id   TEXT NOT NULL,
  nom       TEXT NOT NULL,
  courriel  TEXT NOT NULL,               -- en minuscules
  cree      TEXT NOT NULL,
  retire    TEXT,                        -- date du retrait : données effacées 30 jours plus tard
  avise_le  TEXT                         -- dernier avis (document, facture) : au plus un aux 10 minutes
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_portail_clients_courriel ON portail_clients (site_id, courriel);
CREATE TABLE IF NOT EXISTS portail_liens (    -- liens magiques : 20 minutes, une seule fois
  jeton_hash TEXT PRIMARY KEY,           -- empreinte du jeton (jamais le jeton lui-même)
  site_id    TEXT NOT NULL,
  client_id  TEXT,                       -- NULL pour le lien du commerce
  admin      INTEGER NOT NULL DEFAULT 0,
  expire     TEXT NOT NULL,
  utilise    TEXT
);
CREATE TABLE IF NOT EXISTS portail_sessions (
  id_hash   TEXT PRIMARY KEY,            -- empreinte du témoin de session
  site_id   TEXT NOT NULL,
  client_id TEXT,                        -- NULL pour une session du commerce
  admin     INTEGER NOT NULL DEFAULT 0,
  expire    TEXT NOT NULL,               -- 30 jours (client), 7 jours (commerce)
  cree      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS portail_demandes (  -- limites anti-abus des demandes de lien (effacées après 1 jour)
  site_id TEXT NOT NULL,
  cle     TEXT NOT NULL,                 -- empreinte (site, courriel) ou « admin-cle »
  ip_hash TEXT NOT NULL,
  quand   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_portail_demandes_quand ON portail_demandes (quand);
CREATE TABLE IF NOT EXISTS portail_documents (
  id        TEXT PRIMARY KEY,            -- d_…
  site_id   TEXT NOT NULL,
  client_id TEXT NOT NULL,
  nom       TEXT NOT NULL,
  type      TEXT NOT NULL,               -- application/pdf, image/jpeg, image/png, image/webp (type réel, vérifié)
  taille    INTEGER NOT NULL,            -- octets (2 Mo au plus ; 20 Mo par client)
  morceaux  INTEGER NOT NULL,
  cree      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_portail_documents_client ON portail_documents (site_id, client_id);
CREATE TABLE IF NOT EXISTS portail_morceaux (  -- contenu en base64, 1,5 million de caractères par rangée (D1 : 2 Mo au plus par valeur)
  document_id TEXT NOT NULL,
  n           INTEGER NOT NULL,
  contenu     TEXT NOT NULL,
  PRIMARY KEY (document_id, n)
);
CREATE TABLE IF NOT EXISTS portail_factures (
  id        TEXT PRIMARY KEY,            -- f_…
  site_id   TEXT NOT NULL,
  client_id TEXT NOT NULL,
  titre     TEXT NOT NULL,
  date      TEXT NOT NULL,               -- AAAA-MM-JJ
  montant   INTEGER NOT NULL,            -- cents, taxes incluses
  statut    TEXT NOT NULL,               -- a_payer, payee
  lien      TEXT,                        -- lien de paiement https du commerce (son lien Stripe), facultatif
  cree      TEXT NOT NULL,
  maj       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_portail_factures_client ON portail_factures (site_id, client_id);
CREATE TABLE IF NOT EXISTS portail_messages (  -- copies des messages des clients au commerce (12 mois)
  id        TEXT PRIMARY KEY,
  site_id   TEXT NOT NULL,
  client_id TEXT NOT NULL,
  corps     TEXT NOT NULL,
  cree      TEXT NOT NULL,
  envoye    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_portail_messages_client ON portail_messages (site_id, client_id, cree);
CREATE TABLE IF NOT EXISTS portail_envois (jour TEXT PRIMARY KEY, n INTEGER NOT NULL);  -- courriels du portail par jour (plafond ZeptoMail)

-- Parcours d'achat (src/parcours.js ; créée aussi automatiquement par le Worker) : rappel doux, 48 h après une soumission non payée, une seule fois
CREATE TABLE IF NOT EXISTS soumission_rappels (
  cle      TEXT PRIMARY KEY,           -- demande|date de création de la soumission (jamais le jeton)
  demande  TEXT NOT NULL,
  envoye   TEXT NOT NULL,              -- date ISO de l'envoi (ou de l'essai)
  ok       INTEGER NOT NULL DEFAULT 0  -- 1 : courriel accepté par ZeptoMail ; 0 : échec ou contact par téléphone
);

-- Boutique en ligne des sites clients (src/boutique.js ; créées aussi automatiquement par le Worker au premier usage)
-- Stripe Connect : le compte Stripe du marchand (acct_…), ses réglages ; aucune donnée du client final n'est gardée.
CREATE TABLE IF NOT EXISTS bq_boutiques (
  site_id      TEXT PRIMARY KEY,           -- sites.id
  acct         TEXT,                       -- compte connecté du marchand (mode réel)
  statut       TEXT NOT NULL DEFAULT 'aucun',   -- aucun | en_attente | verification | actif | deconnecte
  taxes        TEXT,                       -- JSON { tps, tvq, sig } : taux créés sur le compte du marchand
  acct_test    TEXT,                       -- compte de test (achat-test sans argent réel)
  statut_test  TEXT NOT NULL DEFAULT 'aucun',
  taxes_test   TEXT,
  courriel     TEXT,                       -- courriel du marchand (compte Stripe, avis de commande)
  reglages     TEXT NOT NULL DEFAULT '{}', -- JSON : taxes et numéros, livraison, cueillette, frais_pct, cgv_url, page_merci, test…
  jeton_hash   TEXT,                       -- empreinte du jeton du lien d'intégration (jamais le jeton)
  jeton_expire TEXT,                       -- 30 jours ; effacé par la purge quotidienne
  lien_envoye  TEXT,
  cree         TEXT NOT NULL,
  maj          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bq_boutiques_acct ON bq_boutiques (acct);
CREATE INDEX IF NOT EXISTS idx_bq_boutiques_acct_test ON bq_boutiques (acct_test);
CREATE TABLE IF NOT EXISTS bq_produits (site_id TEXT NOT NULL, sku TEXT NOT NULL, nom TEXT NOT NULL, description TEXT, prix INTEGER NOT NULL,  -- prix en cents CAD, avant taxes
  image TEXT, actif INTEGER NOT NULL DEFAULT 1, stock INTEGER, ordre INTEGER NOT NULL DEFAULT 0, maj TEXT NOT NULL, PRIMARY KEY (site_id, sku));
CREATE TABLE IF NOT EXISTS bq_paniers (id TEXT PRIMARY KEY, site_id TEXT NOT NULL, lignes TEXT NOT NULL, sous_total INTEGER NOT NULL,  -- effacés après 2 jours
  frais INTEGER NOT NULL DEFAULT 0, test INTEGER NOT NULL DEFAULT 0, cree TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS bq_commandes (session TEXT PRIMARY KEY, site_id TEXT NOT NULL, acct TEXT NOT NULL, statut TEXT NOT NULL,  -- payee | en_attente | echec ; effacées après 13 mois
  lignes TEXT, sous_total INTEGER, livraison INTEGER, taxes INTEGER, total INTEGER, frais INTEGER, test INTEGER NOT NULL DEFAULT 0, paiement TEXT, cree TEXT NOT NULL, maj TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_bq_commandes_site ON bq_commandes (site_id, cree);
CREATE TABLE IF NOT EXISTS bq_limites (cle TEXT PRIMARY KEY, n INTEGER NOT NULL, expire TEXT NOT NULL);  -- compteurs anti-abus (empreinte d'IP tronquée)

-- Désabonnements (src/desabo.js ; créée aussi automatiquement par le Worker) : LCAP, art. 6(2) et 11. Jamais l'adresse elle-même.
-- Lue avant chaque courriel NON essentiel (une lecture, sur la clé primaire) ; jamais détruite avec un dossier (vieprivee.js, conservation.js) :
-- l'effacer ferait écrire de nouveau à la personne.
CREATE TABLE IF NOT EXISTS desabonnements (
  site_id   TEXT NOT NULL,                     -- sites.id du commerce, ou « _lms » pour les courriels de LMS Digital lui-même
  empreinte TEXT NOT NULL,                     -- SHA-256 de « lms-desabonnement|<adresse en minuscules> », 32 caractères hexadécimaux
  quand     TEXT NOT NULL,                     -- date ISO de l'exclusion
  source    TEXT NOT NULL DEFAULT 'lien',      -- lien (bouton « Confirmer »), un_clic (List-Unsubscribe-Post), admin (réponse « ARRÊT » notée)
  PRIMARY KEY (site_id, empreinte)
);
CREATE INDEX IF NOT EXISTS idx_desabonnements_empreinte ON desabonnements (empreinte);   -- exportation d'une personne (vieprivee.js)

-- Infolettre (src/infolettre.js ; créées aussi automatiquement par le Worker) : inscription à double confirmation, preuve du consentement
-- (LCAP : date, heure, source, texte exact et version de la case ; empreinte d'IP), préférences, numéros mensuels.
CREATE TABLE IF NOT EXISTS nl_abonnes (
  id            TEXT PRIMARY KEY,            -- aléatoire (liens de confirmation signés)
  empreinte     TEXT NOT NULL UNIQUE,        -- empreinte de l'adresse (desabo.js › dsbEmpreinte)
  courriel      TEXT,                        -- NULL dès le retrait : l'adresse est effacée tout de suite
  statut        TEXT NOT NULL,               -- attente (effacée après 7 jours), confirme, retire (effacée après 3 ans)
  source        TEXT NOT NULL,               -- pied, guide:<clé>, page
  cree          TEXT NOT NULL,
  confirme_le   TEXT,
  retire_le     TEXT,
  maj           TEXT NOT NULL,
  confirmations INTEGER NOT NULL DEFAULT 0,  -- courriels de confirmation envoyés (3 au plus)
  dernier_envoi TEXT
);
CREATE INDEX IF NOT EXISTS idx_nl_abonnes_statut ON nl_abonnes (statut, cree);
CREATE TABLE IF NOT EXISTS nl_preuves (       -- registre du consentement : demande, confirmation, preferences, retrait ; 3 ans après le retrait
  id INTEGER PRIMARY KEY AUTOINCREMENT, empreinte TEXT NOT NULL, quand TEXT NOT NULL, geste TEXT NOT NULL, source TEXT, version TEXT, texte TEXT, ip_hash TEXT
);
CREATE INDEX IF NOT EXISTS idx_nl_preuves_empreinte ON nl_preuves (empreinte, quand);
CREATE TABLE IF NOT EXISTS nl_prefs (empreinte TEXT PRIMARY KEY, site INTEGER NOT NULL DEFAULT 1, offres INTEGER NOT NULL DEFAULT 1, maj TEXT NOT NULL);   -- centre de préférences : 0 = décoché
CREATE TABLE IF NOT EXISTS nl_limites (cle TEXT PRIMARY KEY, n INTEGER NOT NULL, expire TEXT NOT NULL);   -- anti-abus : inscriptions par appareil (10 minutes, 24 h)
CREATE TABLE IF NOT EXISTS nl_numeros (       -- un numéro par mois au plus
  numero TEXT PRIMARY KEY,                    -- AAAA-MM
  etat TEXT NOT NULL,                         -- non_branche (rien n'est parti), en_cours, termine, sans_contenu (aucun guide à présenter)
  guide TEXT, conseil TEXT, offre TEXT, objet TEXT, fournisseur TEXT, cree TEXT NOT NULL, fini TEXT,
  destinataires INTEGER NOT NULL DEFAULT 0, envoyes INTEGER NOT NULL DEFAULT 0, echecs INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS nl_envois (numero TEXT NOT NULL, abonne TEXT NOT NULL, etat TEXT NOT NULL, quand TEXT NOT NULL, PRIMARY KEY (numero, abonne));   -- pris avant l'envoi : jamais deux fois le même numéro ; 400 jours

-- Fidélisation des clients (src/fidelite.js ; créées aussi automatiquement par le Worker) : messages après la mise en ligne, recommandations.
CREATE TABLE IF NOT EXISTS fd_envois (
  cle     TEXT PRIMARY KEY,                   -- <type>|<demande>|<période> : pris avant l'envoi, jamais deux fois
  demande TEXT NOT NULL,
  type    TEXT NOT NULL,                      -- j30, bilan, avis, recommandation, forfait
  periode TEXT NOT NULL,                      -- « 1 », ou l'année du bilan annuel
  quand   TEXT NOT NULL,
  etat    TEXT NOT NULL                       -- en_cours, envoye, exclu, sans_consentement, sans_courriel, echec
);
CREATE INDEX IF NOT EXISTS idx_fd_envois_demande ON fd_envois (demande, quand);
CREATE TABLE IF NOT EXISTS fd_parrains (code TEXT PRIMARY KEY, demande TEXT NOT NULL UNIQUE, cree TEXT NOT NULL);   -- code de recommandation d'un client
CREATE TABLE IF NOT EXISTS fd_recommandations (
  filleul TEXT PRIMARY KEY,                   -- demande arrivée avec un code
  parrain TEXT NOT NULL, code TEXT NOT NULL, cree TEXT NOT NULL,
  etat TEXT NOT NULL,                         -- inscrite, en_cours, accordee, plafond, a_regler
  credit_cents INTEGER, stripe_id TEXT, essais INTEGER NOT NULL DEFAULT 0, maj TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fd_recommandations_parrain ON fd_recommandations (parrain, etat);
