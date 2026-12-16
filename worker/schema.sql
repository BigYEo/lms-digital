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
