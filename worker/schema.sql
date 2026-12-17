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

-- Parcours d'achat (src/parcours.js ; créée aussi automatiquement par le Worker) : rappel doux, 48 h après une soumission non payée, une seule fois
CREATE TABLE IF NOT EXISTS soumission_rappels (
  cle      TEXT PRIMARY KEY,           -- demande|date de création de la soumission (jamais le jeton)
  demande  TEXT NOT NULL,
  envoye   TEXT NOT NULL,              -- date ISO de l'envoi (ou de l'essai)
  ok       INTEGER NOT NULL DEFAULT 0  -- 1 : courriel accepté par ZeptoMail ; 0 : échec ou contact par téléphone
);
