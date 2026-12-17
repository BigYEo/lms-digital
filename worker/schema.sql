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
