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
  maj        TEXT NOT NULL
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
