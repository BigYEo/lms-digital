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
