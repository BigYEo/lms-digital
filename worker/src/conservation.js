/**
 * LMS Digital — Conservation et destruction des renseignements personnels (Loi 25).
 *
 * Applique chaque jour (tâche 17 7 * * *, index.js) les durées promises par la politique de confidentialité
 * (src/legal/confidentialite.html, sections 8 et 9), en lots bornés : le plan gratuit de Cloudflare ne permet que 50 sous-requêtes
 * par passage, D1 comprise, et la même tâche fait aussi les autres purges, la surveillance, Stripe et la file de production.
 * Coût d'un passage : 2 allers-retours D1 (une lecture groupée, une écriture groupée) les jours sans ménage GitHub ; au plus
 * CS_BUDGET avec le ménage du dépôt de production. Le reste attend le passage suivant (bilan.restant).
 *
 * Règles (durées en jours, constantes CS_*) :
 *  1. Demande qui ne devient pas un projet (aucune facture payée, statut autre que « client ») : détruite 365 jours après sa réception.
 *  2. Dossier client (statut « client » ou facture payée) : fermé automatiquement (statut « fermee ») quand aucun abonnement Stripe
 *     n'est actif et qu'il est livré (approbation avec feu vert, solde payé, ou marque payée au complet) sans activité depuis 90 jours,
 *     ou qu'il est sans activité depuis 365 jours (projet abandonné). Activité : réception, factures (mensualités comprises),
 *     acceptation, questionnaire, aperçus et livraisons, demandes de modifications, messages du formulaire du site, réouverture.
 *  3. Dossier fermé (automatiquement, ou à la main dans /admin : la date est notée au passage suivant) : détruit 30 jours après
 *     sa fermeture. Rouvert entre-temps (statut changé dans /admin) : rien n'est détruit, et la réouverture compte comme une activité.
 *  4. Exception légale : une demande détruite qui a des factures numérotées garde seulement ce qu'exigent les lois fiscales
 *     (Loi sur l'administration fiscale, art. 35.2 ; Loi de l'impôt sur le revenu, art. 230) : ses factures (table factures : numéro,
 *     date, montant, statut, lien Stripe) et, dans cs_archives, la date, le nom de l'entreprise, la province (taxes) et les montants ;
 *     ni coordonnées, ni questionnaire, ni empreinte d'IP. Gardés 6 ans après la fin de l'exercice financier de la dernière facture
 *     (CONSERVATION_FIN_EXERCICE, « MM-JJ », « 12-31 » par défaut), puis détruits.
 *  5. Tables liées : soumissions (avec l'empreinte d'IP de l'acceptation), ajustements, questionnaire, photos, prix figés, accès aux
 *     comptes, rappels, traces de production et file de production partent avec la demande, de même que toute ligne déjà orpheline
 *     (demandes détruites par l'ancienne purge). Le site du dossier (id = la demande en minuscules) et ses tables (formulaire,
 *     surveillance, domaine, modifications, rendez-vous, assistant, portail, boutique) partent avec lui ; les commandes de boutique
 *     gardent leurs 13 mois (boutique.js).
 *  6. Dépôt GitHub de production (GITHUB_DEPOT, branche GITHUB_BRANCHE ou « main ») : clients/<demande>/ et clients/<site>/ sans
 *     dossier vivant dans D1 sont retirés (réconciliation : couvre aussi les dossiers laissés par l'ancienne purge) ;
 *     clients/<site>/modifications/<n>/ 365 jours après la fermeture de la demande de modification (même durée que modif.js),
 *     par la file cs_github remplie avant que modif.js n'efface la demande. Un seul commit par passage (API Git Data : l'arbre
 *     clients/ est reconstruit sans ces dossiers), au plus CS_GH_LOT dossiers. Garde-fou : rien n'est retiré si D1 n'a aucune
 *     demande, ou si plus de CS_GH_GARDE dossiers ET plus de la moitié paraissent orphelins.
 *     Limite : l'historique Git garde les anciennes versions (voir worker/README.md).
 *
 *  7. Avis au client (Loi 25, art. 12.1) : un dossier fermé AUTOMATIQUEMENT reçoit un courriel CS_AVIS_JOURS (14) jours avant sa
 *     destruction (fermé depuis 16 jours), avec le moyen de demander une copie, de rouvrir le dossier ou de présenter ses
 *     observations. Plafond commun des courriels (envois.js), priorité « normal », au plus CS_AVIS_LOT par passage ; un seul avis
 *     par fermeture (table cs_avis, prise atomique avant l'envoi : deux passages simultanés n'envoient jamais deux avis).
 *     Contact sans courriel : noté « sans_courriel » (bilan). Courriels pas branchés, ou erreur passagère : nouvel essai au passage
 *     suivant. Le bilan (avis) donne le code et les dates, jamais les coordonnées.
 *
 * Simulation (CONSERVATION_SIMULATION, « 1 » dans wrangler.toml ; seul « 0 » l'arrête) : la nouvelle conservation ne détruit rien,
 * ne ferme rien, n'envoie aucun avis et n'écrit rien dans GitHub ; elle écrit son bilan (ce qui serait détruit, les avis qui seraient
 * envoyés) dans etat.conservation_bilan (/admin) et dans le journal du Worker. L'ancienne purge (lignes de demandes non retenues de
 * plus de 12 mois) continue telle quelle, pour ne rien garder plus longtemps qu'avant. Seule autre écriture : la file cs_github des
 * dossiers de modifications (sinon perdus quand modif.js efface les demandes de modifications de 12 mois).
 *
 * Routes : GET /admin/conservation (règles, dernier bilan) ; POST /admin/conservation { "passer": true } (un passage tout de suite).
 * Dépendances reçues de index.js (o) : autorise, assurerTables, envoyerCourriel (avis de 14 jours).
 * Tout finit dans un seul fichier (assembler.mjs) : noms de niveau module préfixés cs / CS_.
 */
import { MODIF_RETENTION_JOURS } from "./modif.js";

export const CS_DEMANDE_JOURS = 365;         // demande qui ne devient pas un projet : après sa réception
export const CS_FERMETURE_JOURS = 90;        // dossier livré, sans abonnement actif ni activité : fermé
export const CS_ABANDON_JOURS = 365;         // dossier sans abonnement actif ni activité (projet abandonné) : fermé
export const CS_DESTRUCTION_JOURS = 30;      // dossier fermé : détruit
export const CS_AVIS_JOURS = 14;             // dossier fermé automatiquement : avis au client 14 jours avant la destruction
export const CS_AVIS_LOT = 3;                // avis par passage (2 sous-requêtes chacun : plafond commun et ZeptoMail)
export const CS_MODIF_JOURS = MODIF_RETENTION_JOURS;   // dossier GitHub d'une demande de modification, après sa fermeture
const CS_MODIF_AVANCE_JOURS = 7;             // notée dans cs_github 7 jours avant que modif.js n'efface la demande (passages manqués)
export const CS_FISCAL_ANS = 6;              // factures et pièces comptables, après la fin de l'exercice
export const CS_FIN_EXERCICE = "12-31";
export const CS_INFOLETTRE_ATTENTE_JOURS = 7;   // infolettre (infolettre.js) : inscription jamais confirmée, effacée
export const CS_INFOLETTRE_PREUVE_ANS = 3;     // infolettre : preuve du consentement (et empreinte de l'adresse) gardée après le retrait
export const CS_INFOLETTRE_ENVOIS_JOURS = 400; // infolettre : trace « numéro envoyé à tel inscrit » (jamais deux fois le même numéro)
export const CS_FIDELITE_RELATION_JOURS = 730; // fidélisation (fidelite.js) : relation d'affaires en cours, 2 ans après le dernier paiement (LCAP, art. 10(10))
export const CS_LOT = 10;                    // demandes détruites, fermées ou archives échues, par passage et par règle
export const CS_GH_LOT = 20;                 // dossiers retirés du dépôt par commit
export const CS_GH_GARDE = 25;               // garde-fou du dépôt (voir plus haut)
const CS_GH_JOURS = 7;                       // réconciliation du dépôt au moins une fois par semaine
const CS_GH_APPELS = 12;                     // pire cas du ménage GitHub (3 lectures, 1 D1, un site de modifications : 4, écriture : 4)
export const CS_BUDGET = 16;                 // sous-requêtes de ce module par passage, au plus
export const CS_ABONNEMENTS_ACTIFS = "('active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused')";
const CS_ID = /^LMS-\d{6}-[A-Z0-9]{4}$/;
const CS_ID_SITE = /^lms-\d{6}-[a-z0-9]{4}$/;
const CS_SHA = /^[0-9a-f]{40,64}$/;
const CS_DEPOT = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const CS_BRANCHE = /^[A-Za-z0-9._-]{1,100}(\/[A-Za-z0-9._-]{1,100}){0,4}$/;
const CS_CHEMIN_MODIF = /^clients\/([a-z0-9][a-z0-9-]{1,40})\/modifications\/(\d{4}-\d{2}-\d{2}-\d{1,3})$/;

export const CS_SQL_TABLES = [
  "CREATE TABLE IF NOT EXISTS cs_dossiers (demande TEXT PRIMARY KEY, ferme_le TEXT, motif TEXT, rouvert_le TEXT, maj TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS cs_archives (demande TEXT PRIMARY KEY, recu TEXT, entreprise TEXT, region TEXT, total REAL, mensuel REAL, archive_le TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS cs_github (chemin TEXT PRIMARY KEY, du TEXT NOT NULL, raison TEXT NOT NULL, cree TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS cs_avis (demande TEXT PRIMARY KEY, ferme_le TEXT NOT NULL, envoye TEXT NOT NULL, etat TEXT NOT NULL)"
];
const CS_COURRIEL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;

/* ------------------------------------------------------------------ lecture groupée (un seul aller-retour) */
const CS_IDS = "(SELECT value FROM json_each(?1))";
const CS_NB_FACTURES = "(SELECT COUNT(*) FROM factures f WHERE f.demande = d.id AND f.numero IS NOT NULL) AS factures";
// ?1 reçue avant, ?2 lot
export const CS_SQL_NON_PROJETS = "SELECT d.id, d.statut, " + CS_NB_FACTURES + " FROM demandes d WHERE d.recu < ?1 AND d.statut <> 'client' " +
  "AND NOT EXISTS (SELECT 1 FROM factures f WHERE f.demande = d.id AND f.statut = 'paid') ORDER BY d.recu, d.id LIMIT ?2";
// ?1 fermé avant, ?2 lot
export const CS_SQL_FERMES_DUS = "SELECT d.id, c.ferme_le, c.motif, " + CS_NB_FACTURES + " FROM cs_dossiers c JOIN demandes d ON d.id = c.demande " +
  "WHERE d.statut = 'fermee' AND c.ferme_le IS NOT NULL AND c.ferme_le < ?1 ORDER BY c.ferme_le, d.id LIMIT ?2";
// Dossiers clients à fermer. ?1 dernière activité avant (livré), ?2 dernière activité avant (abandon), ?3 lot.
// max() de SQLite rend NULL dès qu'un argument est NULL : chaque date absente vaut '' (plus petite que toute date ISO).
// Un dossier rouvert dans /admin (statut changé, fermeture encore notée) compte comme actif depuis sa fermeture, puis depuis sa réouverture.
export const CS_SQL_A_FERMER = "SELECT id, motif, derniere FROM (SELECT d.id, " +
  "CASE WHEN EXISTS (SELECT 1 FROM rt_traces t WHERE t.demande = d.id AND t.type = 'approbation' AND t.etat = 'feu_vert') " +
  "OR EXISTS (SELECT 1 FROM factures f WHERE f.demande = d.id AND f.type IN ('solde', 'complet') AND f.statut = 'paid') THEN 'livre' ELSE 'inactif' END AS motif, " +
  "max(d.recu, COALESCE((SELECT MAX(f.cree) FROM factures f WHERE f.demande = d.id), ''), " +
  "COALESCE((SELECT MAX(s.accepte_le) FROM soumissions s WHERE s.demande = d.id), ''), " +
  "COALESCE((SELECT p.maj FROM departs p WHERE p.demande = d.id), ''), " +
  "COALESCE((SELECT MAX(t.maj) FROM rt_traces t WHERE t.demande = d.id OR t.site_id = lower(d.id)), ''), " +
  "COALESCE((SELECT MAX(m.maj) FROM modif_demandes m WHERE m.site_id = lower(d.id)), ''), " +
  "COALESCE((SELECT MAX(g.recu) FROM messages g WHERE g.site = lower(d.id)), ''), " +
  "COALESCE((SELECT max(COALESCE(c.rouvert_le, ''), COALESCE(c.ferme_le, '')) FROM cs_dossiers c WHERE c.demande = d.id), '')) AS derniere " +
  "FROM demandes d WHERE d.statut <> 'fermee' AND d.recu < ?1 " +
  "AND (d.statut = 'client' OR EXISTS (SELECT 1 FROM factures f WHERE f.demande = d.id AND f.statut = 'paid')) " +
  "AND NOT EXISTS (SELECT 1 FROM factures f WHERE f.demande = d.id AND f.type = 'abonnement' AND f.statut IN " + CS_ABONNEMENTS_ACTIFS + ")) " +
  "WHERE derniere < ?1 AND (motif = 'livre' OR derniere < ?2) ORDER BY derniere, id LIMIT ?3";
// Fermés automatiquement, destruction dans CS_AVIS_JOURS jours au plus, avis pas encore envoyé pour CETTE fermeture.
// ?1 fermé avant (maintenant - (30 - 14) jours), ?2 fermé depuis (maintenant - 30 jours : pas encore dû), ?3 lot
export const CS_SQL_AVIS_DUS = "SELECT d.id, d.nom, d.contact, d.entreprise, c.ferme_le, c.motif FROM cs_dossiers c JOIN demandes d ON d.id = c.demande " +
  "WHERE d.statut = 'fermee' AND c.motif LIKE 'auto:%' AND c.ferme_le IS NOT NULL AND c.ferme_le < ?1 AND c.ferme_le >= ?2 " +
  "AND NOT EXISTS (SELECT 1 FROM cs_avis a WHERE a.demande = c.demande AND a.ferme_le = c.ferme_le) ORDER BY c.ferme_le, d.id LIMIT ?3";
// Fermées à la main (/admin) dont la date n'est pas encore notée ; rouvertes depuis leur fermeture. ?1 lot
export const CS_SQL_MANUELLES = "SELECT d.id FROM demandes d WHERE d.statut = 'fermee' AND NOT EXISTS (SELECT 1 FROM cs_dossiers c WHERE c.demande = d.id AND c.ferme_le IS NOT NULL) ORDER BY d.recu LIMIT ?1";
export const CS_SQL_ROUVERTS = "SELECT c.demande AS id FROM cs_dossiers c JOIN demandes d ON d.id = c.demande WHERE c.ferme_le IS NOT NULL AND d.statut <> 'fermee' LIMIT ?1";
// Archives comptables dont la dernière facture a passé la limite fiscale. ?1 limite fiscale, ?2 lot
export const CS_SQL_ARCHIVES_ECHUES = "SELECT a.demande AS id FROM cs_archives a WHERE COALESCE((SELECT MAX(f.cree) FROM factures f WHERE f.demande = a.demande AND f.numero IS NOT NULL), '') < ?1 ORDER BY a.archive_le LIMIT ?2";
// Sites d'un dossier déjà détruit (id lms-aammjj-xxxx sans demande). ?1 lot
const CS_GLOB_SITE = "lms-[0-9][0-9][0-9][0-9][0-9][0-9]-[a-z0-9][a-z0-9][a-z0-9][a-z0-9]";
const CS_GLOB_DEMANDE = "LMS-[0-9][0-9][0-9][0-9][0-9][0-9]-[A-Z0-9][A-Z0-9][A-Z0-9][A-Z0-9]";
export const CS_SQL_SITES_ORPHELINS = "SELECT id FROM sites WHERE id GLOB '" + CS_GLOB_SITE + "' AND upper(id) NOT IN (SELECT id FROM demandes) ORDER BY id LIMIT ?1";
/** Lignes liées à une demande (ou à un site) qui n'existe plus : détruites à chaque passage. factures : voir la règle 4 (?1 limite fiscale). */
const CS_VIVANTES = "(SELECT id FROM demandes WHERE id IS NOT NULL)";      // NOT IN sûr même avec une valeur NULL
export const CS_ORPHELINS = [
  ...["soumissions", "ajustements", "departs", "fichiers", "prix_figes", "acces_comptes", "soumission_rappels", "cs_dossiers", "cs_avis"].map(t => [t, "demande NOT IN " + CS_VIVANTES]),
  ["rt_traces", "demande IS NOT NULL AND demande NOT IN " + CS_VIVANTES],
  ["sortie", "(chemin GLOB 'clients/" + CS_GLOB_DEMANDE + "/*' AND substr(chemin, 9, 15) NOT IN " + CS_VIVANTES + ") " +
    "OR (chemin GLOB 'clients/" + CS_GLOB_SITE + "/*' AND substr(chemin, 9, 15) NOT IN (SELECT id FROM sites WHERE id IS NOT NULL) AND upper(substr(chemin, 9, 15)) NOT IN " + CS_VIVANTES + ")"],
  ["factures", "demande NOT IN " + CS_VIVANTES + " AND (numero IS NULL OR (cree < ?1 AND demande NOT IN (SELECT demande FROM cs_archives WHERE demande IS NOT NULL)))"]
];
export const CS_SQL_ORPHELINS_COMPTE = "SELECT " + CS_ORPHELINS.map(([t, w]) => `(SELECT COUNT(*) FROM ${t} WHERE ${w}) AS ${t}`).join(", ");
// Demandes de modifications dont le dossier GitHub arrive à échéance (notées d'avance). ?1 fermées avant, ?2 maintenant
const CS_SQL_MODIF_CHEMIN = "'clients/' || m.site_id || '/modifications/' || m.jour || '-' || m.n";
export const CS_SQL_MODIFS_A_NOTER = "SELECT COUNT(*) AS n FROM modif_demandes m WHERE m.ferme IS NOT NULL AND m.ferme < ?1 AND " + CS_SQL_MODIF_CHEMIN + " NOT IN (SELECT chemin FROM cs_github)";
export const CS_SQL_FILE_DUE = "SELECT chemin FROM cs_github WHERE du <= ?1 ORDER BY chemin LIMIT ?2";
export const CS_SQL_ETAT = "SELECT cle, valeur FROM etat WHERE cle = 'conservation_github'";
export const CS_SQL_STATS = "SELECT (SELECT COUNT(*) FROM demandes) AS demandes, (SELECT COUNT(*) FROM cs_archives) AS archives, (SELECT COUNT(*) FROM cs_dossiers WHERE ferme_le IS NOT NULL) AS fermes, " +
  "(SELECT MIN(ferme_le) FROM cs_dossiers WHERE ferme_le IS NOT NULL) AS plus_ancienne_fermeture, (SELECT COUNT(*) FROM cs_github) AS file_github";
export const CS_SQL_BILAN = "SELECT valeur FROM etat WHERE cle = 'conservation_bilan'";

/* ------------------------------------------------------------------ écritures (un seul lot, tout ou rien) */
// ?1 maintenant
export const CS_SQL_ROUVRIR = "UPDATE cs_dossiers SET ferme_le = NULL, rouvert_le = ?1, maj = ?1 WHERE ferme_le IS NOT NULL " +
  "AND EXISTS (SELECT 1 FROM demandes d WHERE d.id = cs_dossiers.demande AND d.statut <> 'fermee')";
export const CS_SQL_NOTER_MANUELLES = "INSERT INTO cs_dossiers (demande, ferme_le, motif, rouvert_le, maj) SELECT d.id, ?1, 'manuelle', NULL, ?1 FROM demandes d " +
  "WHERE d.statut = 'fermee' AND NOT EXISTS (SELECT 1 FROM cs_dossiers c WHERE c.demande = d.id AND c.ferme_le IS NOT NULL) " +
  "ON CONFLICT(demande) DO UPDATE SET ferme_le = excluded.ferme_le, motif = excluded.motif, maj = excluded.maj";
// ?1 JSON [{ id, motif }], ?2 maintenant
export const CS_SQL_FERMER = "UPDATE demandes SET statut = 'fermee' WHERE id IN (SELECT json_extract(value, '$.id') FROM json_each(?1)) AND statut <> 'fermee'";
export const CS_SQL_NOTER_FERMETURES = "INSERT INTO cs_dossiers (demande, ferme_le, motif, rouvert_le, maj) SELECT json_extract(value, '$.id'), ?2, 'auto:' || json_extract(value, '$.motif'), NULL, ?2 " +
  "FROM json_each(?1) WHERE true ON CONFLICT(demande) DO UPDATE SET ferme_le = excluded.ferme_le, motif = excluded.motif, maj = excluded.maj";
// Destruction. ?1 JSON des demandes, ?2 maintenant. Les tables liées partent ensuite par CS_ORPHELINS (même lot).
export const CS_SQL_ARCHIVER = "INSERT INTO cs_archives (demande, recu, entreprise, region, total, mensuel, archive_le) " +
  "SELECT d.id, d.recu, d.entreprise, d.region, d.total, d.mensuel, ?2 FROM demandes d WHERE d.id IN " + CS_IDS + " " +
  "AND EXISTS (SELECT 1 FROM factures f WHERE f.demande = d.id AND f.numero IS NOT NULL) ON CONFLICT(demande) DO NOTHING";
export const CS_SQL_DETRUIRE = [
  "DELETE FROM factures WHERE demande IN " + CS_IDS + " AND numero IS NULL",     // brouillons et abonnements : pas des pièces comptables
  "DELETE FROM demandes WHERE id IN " + CS_IDS
];
// Site d'un dossier détruit et toutes ses tables. ?1 JSON des sites (jamais une démo). Commandes de boutique : 13 mois (boutique.js).
// Jamais la table desabonnements (desabo.js) : une empreinte de l'adresse seulement ; l'effacer ferait écrire de nouveau à la personne (LCAP).
const CS_S = "(SELECT value FROM json_each(?1))";
export const CS_SQL_SITE = [
  ["messages", "site"], ["modif_demandes"], ["modif_liens"], ["modif_temps"],
  ["surveillance"], ["surveillance_jours"], ["surveillance_pannes"], ["surveillance_envois"], ["dom_rappels"], ["dom_reglages"],
  ["rdv"], ["rdv_reglages"], ["chat_conversations"], ["chat_compteurs"], ["chat_reglages"]
].map(([t, c = "site_id"]) => `DELETE FROM ${t} WHERE ${c} IN ${CS_S}`).concat([
  "DELETE FROM portail_morceaux WHERE document_id IN (SELECT id FROM portail_documents WHERE site_id IN " + CS_S + ")",
  ...["portail_documents", "portail_factures", "portail_messages", "portail_liens", "portail_sessions", "portail_demandes", "portail_clients", "portail_reglages",
    "bq_paniers", "bq_produits", "bq_boutiques", "rt_traces"].map(t => `DELETE FROM ${t} WHERE site_id IN ${CS_S}`),
  "DELETE FROM sites WHERE id IN " + CS_S + " AND id NOT LIKE 'demo-%'"
]);
// Archives échues : factures et archive. ?1 JSON des demandes
export const CS_SQL_ARCHIVES_FIN = ["DELETE FROM factures WHERE demande IN " + CS_IDS, "DELETE FROM cs_archives WHERE demande IN " + CS_IDS];
// ?1 fermées avant (échéance moins CS_MODIF_AVANCE_JOURS), ?2 maintenant
export const CS_SQL_NOTER_MODIFS = "INSERT OR IGNORE INTO cs_github (chemin, du, raison, cree) SELECT " + CS_SQL_MODIF_CHEMIN + ", " +
  "strftime('%Y-%m-%dT%H:%M:%fZ', m.ferme, '+" + CS_MODIF_JOURS + " days'), 'modification', ?2 FROM modif_demandes m WHERE m.ferme IS NOT NULL AND m.ferme < ?1";
export const CS_SQL_FILE_FAITE = "DELETE FROM cs_github WHERE chemin IN " + CS_IDS;
// Avis de 14 jours. Prise atomique : une ligne revient seulement si cet avis n'était pas déjà pris pour cette fermeture.
// ?1 demande, ?2 fermée le, ?3 maintenant, ?4 état (en_cours, sans_courriel)
export const CS_SQL_AVIS_PRENDRE = "INSERT INTO cs_avis (demande, ferme_le, envoye, etat) VALUES (?1, ?2, ?3, ?4) " +
  "ON CONFLICT(demande) DO UPDATE SET ferme_le = excluded.ferme_le, envoye = excluded.envoye, etat = excluded.etat WHERE cs_avis.ferme_le <> excluded.ferme_le RETURNING demande";
export const CS_SQL_AVIS_ETAT = "UPDATE cs_avis SET etat = ?2 WHERE demande = ?1";                    // ?1 demande, ?2 envoye, en_file, echec
export const CS_SQL_AVIS_RELACHER = "DELETE FROM cs_avis WHERE demande = ?1 AND ferme_le = ?2 AND etat = 'en_cours'";   // erreur passagère : nouvel essai
export const CS_SQL_ECRIRE_BILAN = "INSERT INTO etat (cle, valeur) VALUES ('conservation_bilan', ?1) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur";
export const CS_SQL_ECRIRE_GITHUB = "INSERT INTO etat (cle, valeur) VALUES ('conservation_github', ?1) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur";
// Ancienne purge (index.js d'avant ce module), gardée telle quelle pendant la simulation. ?1 reçue avant
export const CS_SQL_ANCIENNE_PURGE = "DELETE FROM demandes WHERE recu < ?1 AND statut IN ('nouvelle', 'etude', 'maquette', 'soumission', 'fermee')";
// Réconciliation du dépôt : noms de dossiers qui ont encore un dossier vivant. ?1 JSON des noms
export const CS_SQL_VIVANTS = "SELECT j.value AS nom FROM json_each(?1) j WHERE EXISTS (SELECT 1 FROM demandes d WHERE d.id = j.value OR d.id = upper(j.value)) " +
  "OR EXISTS (SELECT 1 FROM sites s WHERE s.id = j.value)";
export const CS_SQL_NB_DEMANDES = "SELECT COUNT(*) AS n FROM demandes";

/** Toutes les requêtes du module (les tests reconnaissent ainsi le SQL de ce module dans la base simulée). */
export const CS_SQL_TOUTES = new Set([CS_SQL_NON_PROJETS, CS_SQL_FERMES_DUS, CS_SQL_A_FERMER, CS_SQL_MANUELLES, CS_SQL_ROUVERTS, CS_SQL_ARCHIVES_ECHUES,
  CS_SQL_SITES_ORPHELINS, CS_SQL_ORPHELINS_COMPTE, CS_SQL_MODIFS_A_NOTER, CS_SQL_FILE_DUE, CS_SQL_ETAT, CS_SQL_STATS, CS_SQL_BILAN, CS_SQL_ROUVRIR,
  CS_SQL_NOTER_MANUELLES, CS_SQL_FERMER, CS_SQL_NOTER_FERMETURES, CS_SQL_ARCHIVER, ...CS_SQL_DETRUIRE, ...CS_SQL_SITE, ...CS_SQL_ARCHIVES_FIN,
  ...CS_ORPHELINS.map(([t, w]) => `DELETE FROM ${t} WHERE ${w}`), CS_SQL_NOTER_MODIFS, CS_SQL_FILE_FAITE, CS_SQL_ECRIRE_BILAN, CS_SQL_ECRIRE_GITHUB,
  CS_SQL_VIVANTS, CS_SQL_NB_DEMANDES, CS_SQL_AVIS_DUS, CS_SQL_AVIS_PRENDRE, CS_SQL_AVIS_ETAT, CS_SQL_AVIS_RELACHER]);

/* ------------------------------------------------------------------ outils */
/** Plusieurs requêtes en un seul aller-retour (D1 batch : tout ou rien) ; compte les sous-requêtes. */
async function csLot(env, qs, budget) {
  qs = qs.filter(Boolean);
  if (!qs.length) return [];
  if (typeof env.DB.batch === "function") { budget.n++; return env.DB.batch(qs); }
  const out = [];
  for (const q of qs) { budget.n++; out.push(await q.run()); }
  return out;
}
export async function csTables(env) { await csLot(env, CS_SQL_TABLES.map(s => env.DB.prepare(s)), { n: 0 }); }
const csIso = t => new Date(t).toISOString();
const csAvant = (maintenant, jours) => new Date(+maintenant - jours * 864e5).toISOString();
const csLire = s => { try { const x = JSON.parse(s || "null"); return x && typeof x === "object" ? x : null; } catch { return null; } };
const csLignes = r => (r && Array.isArray(r.results) ? r.results : []);

/** Simulation, sauf si CONSERVATION_SIMULATION vaut « 0 » (ou false, non, off). Absente : simulation (rien n'est détruit sans un choix exprès). */
export const csSimulation = env => !/^(0|false|non|off)$/i.test(String(env.CONSERVATION_SIMULATION ?? "1").trim());

/** Fin de l'exercice financier (« MM-JJ ») : CONSERVATION_FIN_EXERCICE, sinon le 31 décembre. Un 29 février est refusé. */
export function csFinExercice(env) {
  const s = String((env && env.CONSERVATION_FIN_EXERCICE) || "").trim(), m = s.match(/^(\d{2})-(\d{2})$/);
  if (m) { const mm = Number(m[1]), jj = Number(m[2]), d = new Date(Date.UTC(2001, mm - 1, jj)); if (mm >= 1 && mm <= 12 && d.getUTCMonth() === mm - 1 && d.getUTCDate() === jj) return s; }
  return CS_FIN_EXERCICE;
}
/**
 * Limite fiscale : une pièce datée avant cette date (ISO) a passé ses 6 ans après la fin de son exercice ; à partir de cette date, gardée.
 * Ex. exercice au 31 décembre, le 5 janvier 2033 : limite 2027-01-01 (les pièces de 2026 sont gardées jusqu'au 31 décembre 2032 inclus).
 */
export function csLimiteFiscale(maintenant, fin = CS_FIN_EXERCICE) {
  const [mm, jj] = fin.split("-").map(Number), L = new Date(maintenant);
  L.setUTCFullYear(L.getUTCFullYear() - CS_FISCAL_ANS);
  let f = Date.UTC(L.getUTCFullYear(), mm - 1, jj, 23, 59, 59, 999);
  if (f >= +L) f = Date.UTC(L.getUTCFullYear() - 1, mm - 1, jj, 23, 59, 59, 999);
  return csIso(f + 1);
}
/** Durées appliquées (affichées dans /admin et dans le bilan). */
export function csRegles(env, maintenant = new Date()) {
  const fin = csFinExercice(env);
  return { demande_jours: CS_DEMANDE_JOURS, fermeture_jours: CS_FERMETURE_JOURS, abandon_jours: CS_ABANDON_JOURS, destruction_jours: CS_DESTRUCTION_JOURS, avis_jours: CS_AVIS_JOURS,
    modification_jours: CS_MODIF_JOURS, infolettre_attente_jours: CS_INFOLETTRE_ATTENTE_JOURS, infolettre_preuve_ans: CS_INFOLETTRE_PREUVE_ANS,
    infolettre_envois_jours: CS_INFOLETTRE_ENVOIS_JOURS, fidelite_relation_jours: CS_FIDELITE_RELATION_JOURS, fiscal_ans: CS_FISCAL_ANS, fin_exercice: fin, limite_fiscale: csLimiteFiscale(maintenant, fin), lot: CS_LOT, lot_github: CS_GH_LOT };
}

/* ------------------------------------------------------------------ passage quotidien */
/**
 * Un passage. o.maintenant : l'heure du passage ; o.manuel : passage demandé dans /admin (le ménage GitHub se fait toujours) ;
 * o.envoyer : envoyerCourriel (index.js), pour les avis de 14 jours (sans lui, ou sans ZEPTO_TOKEN : avis « pas_active », retentés).
 * Rend le bilan (aussi écrit dans etat.conservation_bilan) : ce qui a été détruit, ou ce qui le serait en simulation.
 */
export async function csQuotidien(env, { maintenant = new Date(), manuel = false, envoyer = null } = {}) {
  const simulation = csSimulation(env), budget = { n: 0 }, quand = csIso(maintenant), regles = csRegles(env, maintenant);
  const P = s => env.DB.prepare(s), lot = CS_LOT + 1;   // un de plus : savoir s'il en reste pour le passage suivant
  const avance = csAvant(maintenant, CS_MODIF_JOURS - CS_MODIF_AVANCE_JOURS);
  const lu = await csLot(env, [
    P(CS_SQL_NON_PROJETS).bind(csAvant(maintenant, CS_DEMANDE_JOURS), lot),
    P(CS_SQL_FERMES_DUS).bind(csAvant(maintenant, CS_DESTRUCTION_JOURS), lot),
    P(CS_SQL_A_FERMER).bind(csAvant(maintenant, CS_FERMETURE_JOURS), csAvant(maintenant, CS_ABANDON_JOURS), lot),
    P(CS_SQL_MANUELLES).bind(lot),
    P(CS_SQL_ROUVERTS).bind(lot),
    P(CS_SQL_ARCHIVES_ECHUES).bind(regles.limite_fiscale, lot),
    P(CS_SQL_SITES_ORPHELINS).bind(lot),
    P(CS_SQL_ORPHELINS_COMPTE).bind(regles.limite_fiscale),
    P(CS_SQL_MODIFS_A_NOTER).bind(avance),
    P(CS_SQL_FILE_DUE).bind(quand, 50),
    P(CS_SQL_ETAT),
    P(CS_SQL_STATS),
    P(CS_SQL_AVIS_DUS).bind(csAvant(maintenant, CS_DESTRUCTION_JOURS - CS_AVIS_JOURS), csAvant(maintenant, CS_DESTRUCTION_JOURS), CS_AVIS_LOT + 1)
  ], budget);
  const [nonProjets, fermesDus, aFermer, manuelles, rouverts, archivesEchues, sitesOrphelins, orph, modifs, fileDue, et, stats, avisDus] = lu.map(csLignes);
  let restant = [nonProjets, fermesDus, aFermer, archivesEchues, sitesOrphelins].some(l => l.length > CS_LOT) || avisDus.length > CS_AVIS_LOT;

  // Demandes à détruire : non retenues (12 mois) et dossiers fermés depuis 30 jours ; au plus CS_LOT par passage.
  const vus = new Set(), detruites = [];
  for (const [l, raison] of [[nonProjets, "non_retenue"], [fermesDus, "fermee"]]) for (const x of l.slice(0, CS_LOT)) {
    if (vus.has(x.id) || !CS_ID.test(String(x.id))) continue;
    if (detruites.length >= CS_LOT) { restant = true; break; }
    vus.add(x.id); detruites.push({ id: x.id, raison, comptable: Number(x.factures) > 0 });
  }
  const ids = detruites.map(x => x.id);
  const sites = [...new Set([...ids.map(id => id.toLowerCase()), ...sitesOrphelins.slice(0, CS_LOT).map(x => x.id).filter(s => CS_ID_SITE.test(s))])];
  const fermetures = aFermer.slice(0, CS_LOT).map(x => ({ id: x.id, motif: x.motif === "livre" ? "livre" : "inactif", derniere: x.derniere }));
  const archives = archivesEchues.slice(0, CS_LOT).map(x => x.id);
  const s0 = stats[0] || {}, o0 = Number(s0.demandes) > 0 ? orph[0] || {} : {};
  const orphelins = Object.fromEntries(CS_ORPHELINS.map(([t]) => [t, Number(o0[t]) || 0]).filter(([, n]) => n > 0));
  const gh0 = csLire((et.find(x => x.cle === "conservation_github") || {}).valeur) || {};
  // Avis de 14 jours : dans le bilan, le code et les dates seulement ; les coordonnées restent dans contacts (jamais écrites).
  const contacts = new Map(), avis = [];
  for (const x of avisDus.slice(0, CS_AVIS_LOT)) {
    if (!CS_ID.test(String(x.id)) || !x.ferme_le) continue;
    contacts.set(x.id, { nom: x.nom, contact: x.contact, entreprise: x.entreprise });
    avis.push({ id: x.id, motif: String(x.motif || "").replace(/^auto:/, ""), ferme_le: x.ferme_le,
      destruction: csIso(Date.parse(x.ferme_le) + CS_DESTRUCTION_JOURS * 864e5), etat: simulation ? "simulation" : null });
  }
  const bilan = {
    quand, simulation, regles, detruites, sites, fermetures, avis,
    fermetures_manuelles: manuelles.slice(0, CS_LOT).map(x => x.id), rouverts: rouverts.slice(0, CS_LOT).map(x => x.id),
    archives_echues: archives, orphelins, modifications_notees: Number((modifs[0] || {}).n) || 0,
    stats: { archives: Number(s0.archives) || 0, dossiers_fermes: Number(s0.fermes) || 0, plus_ancienne_fermeture: s0.plus_ancienne_fermeture || null, file_github: Number(s0.file_github) || 0 },
    github: null, restant, sous_requetes: 0,
    ...(simulation ? { ancienne_purge: "lignes de demandes non retenues de plus de 12 mois effacées comme avant (sans leurs tables liées)" } : {})
  };

  const ecrire = [];
  if (simulation) {
    ecrire.push(P(CS_SQL_ANCIENNE_PURGE).bind(csAvant(maintenant, CS_DEMANDE_JOURS)));
  } else {
    ecrire.push(P(CS_SQL_ROUVRIR).bind(quand), P(CS_SQL_NOTER_MANUELLES).bind(quand));
    if (fermetures.length) { const j = JSON.stringify(fermetures.map(({ id, motif }) => ({ id, motif }))); ecrire.push(P(CS_SQL_FERMER).bind(j), P(CS_SQL_NOTER_FERMETURES).bind(j, quand)); }
    if (ids.length) { const j = JSON.stringify(ids); ecrire.push(P(CS_SQL_ARCHIVER).bind(j, quand), ...CS_SQL_DETRUIRE.map(s => P(s).bind(j))); }
    if (sites.length) { const j = JSON.stringify(sites); ecrire.push(...CS_SQL_SITE.map(s => P(s).bind(j))); }
    if (archives.length) { const j = JSON.stringify(archives); ecrire.push(...CS_SQL_ARCHIVES_FIN.map(s => P(s).bind(j))); }
    // Garde-fou : table des demandes vide (base perdue ou remplacée) → toutes les lignes liées paraîtraient orphelines : on n'y touche pas.
    if (Number(s0.demandes) > 0) for (const [t, w] of CS_ORPHELINS) { const q = P(`DELETE FROM ${t} WHERE ${w}`); ecrire.push(w.includes("?1") ? q.bind(regles.limite_fiscale) : q); }
  }
  ecrire.push(P(CS_SQL_NOTER_MODIFS).bind(avance, quand));
  // Avis de 14 jours (mode réel) : pris dans ce lot (une ligne revient si c'est à nous de l'envoyer), envoyés après le lot.
  const prises = [], peutEnvoyer = typeof envoyer === "function" && !!env.ZEPTO_TOKEN;
  if (!simulation) for (const a of avis) {
    const c = contacts.get(a.id);
    if (!CS_COURRIEL.test(String(c.contact || "").trim())) { a.etat = "sans_courriel"; ecrire.push(P(CS_SQL_AVIS_PRENDRE).bind(a.id, a.ferme_le, quand, "sans_courriel")); }
    else if (!peutEnvoyer) a.etat = "pas_active";
    else { prises.push([ecrire.length, a]); ecrire.push(P(CS_SQL_AVIS_PRENDRE).bind(a.id, a.ferme_le, quand, "en_cours")); }
  }

  // Ménage du dépôt de production : s'il y a du travail, ou une fois par semaine (réconciliation) ; pas le 1er du mois
  // (les rapports mensuels de la surveillance passent dans la même tâche), sauf passage manuel.
  const jeton = !!(env.GITHUB_TOKEN && env.GITHUB_DEPOT);
  // En simulation : lecture seule, au premier passage puis une fois par semaine (et au passage en mode réel).
  const due = manuel || !gh0.quand || gh0.quand < csAvant(maintenant, CS_GH_JOURS) || gh0.simulation !== simulation ||
    (!simulation && (ids.length > 0 || sites.length > 0 || fileDue.length > 0));
  const premier = new Date(maintenant).getUTCDate() === 1 && !manuel;
  const github = jeton && due && !premier;
  if (!github) {
    bilan.github = { etat: !jeton ? "pas_branche" : premier && due ? "reporte" : "rien_a_faire", derniere: gh0.quand || null };
    bilan.sous_requetes = budget.n + 1;
    if (!prises.length) ecrire.push(P(CS_SQL_ECRIRE_BILAN).bind(JSON.stringify(bilan)));
  }
  const ecrit = await csLot(env, ecrire, budget);

  // Avis de 14 jours pris dans ce lot : envoyés un à un (plafond commun), état noté avec le bilan.
  const finAvis = [];
  for (const [i, a] of prises) {
    if (!csLignes(ecrit[i]).length) { a.etat = "deja_pris"; continue; }                      // un autre passage simultané s'en occupe
    const c = contacts.get(a.id), m = csCourrielAvis(c, a);
    let r = null;
    budget.n += 2;                                                                            // compteur du plafond commun, ZeptoMail
    try { r = await envoyer(env, { a: String(c.contact).trim(), nom: c.nom || "", objet: m.objet, corps: m.corps, priorite: "normal" }); }
    catch (e) { console.log("Conservation : avis " + a.id + " :", e && e.message); }
    a.etat = r && r.ok ? "envoye" : r && r.differe ? "en_file" : r && !r.plafond && r.status >= 400 && r.status < 500 ? "echec" : "erreur";
    finAvis.push(a.etat === "erreur" ? P(CS_SQL_AVIS_RELACHER).bind(a.id, a.ferme_le) : P(CS_SQL_AVIS_ETAT).bind(a.id, a.etat));
  }
  if (!github && prises.length) {
    bilan.sous_requetes = budget.n + 1;
    await csLot(env, [...finAvis, P(CS_SQL_ECRIRE_BILAN).bind(JSON.stringify(bilan))], budget);
  }

  if (github) {
    let r;
    if (budget.n + CS_GH_APPELS + 1 > CS_BUDGET) r = { etat: "reporte", erreur: "budget de sous-requêtes" };
    else r = await csGithub(env, { simulation, file: fileDue.map(x => x.chemin), budget, verifier: async noms => {
      const [v, n] = await csLot(env, [P(CS_SQL_VIVANTS).bind(JSON.stringify(noms)), P(CS_SQL_NB_DEMANDES)], budget);
      return { vivants: new Set(csLignes(v).map(x => x.nom)), total: Number((csLignes(n)[0] || {}).n) || 0 };
    } });
    const faite = simulation || r.etat === "erreur" ? [] : r.file_faite || [];
    delete r.file_faite;
    bilan.github = { ...r, derniere: quand };
    if (r.restant) bilan.restant = true;
    bilan.sous_requetes = budget.n + 1;
    await csLot(env, [...finAvis, faite.length ? P(CS_SQL_FILE_FAITE).bind(JSON.stringify(faite)) : null,
      r.etat === "erreur" || r.etat === "reporte" ? null : P(CS_SQL_ECRIRE_GITHUB).bind(JSON.stringify({ quand, etat: r.etat, simulation })),
      P(CS_SQL_ECRIRE_BILAN).bind(JSON.stringify(bilan))], budget);
  }
  bilan.sous_requetes = budget.n;
  console.log("Conservation" + (simulation ? " (simulation, rien n'est détruit)" : "") + " : " + csResume(bilan));
  return bilan;
}

/** Une ligne pour le journal du Worker (aucun renseignement personnel : des codes de demande et des nombres). */
export function csResume(b) {
  const n = Object.values(b.orphelins || {}).reduce((a, x) => a + x, 0), g = b.github || {};
  const verbe = b.simulation ? "à détruire" : "détruites";
  return [`${b.detruites.length} demande(s) ${verbe}${b.detruites.length ? " (" + b.detruites.map(x => x.id + (x.comptable ? " : factures gardées" : "")).join(", ") + ")" : ""}`,
    `${b.fermetures.length} dossier(s) ${b.simulation ? "à fermer" : "fermé(s)"}`,
    ...((b.avis || []).length ? [`${b.avis.length} avis de destruction ${b.simulation ? "qui seraient envoyés" : "(" + b.avis.map(x => x.id + " : " + x.etat).join(", ") + ")"}`] : []),
    `${b.archives_echues.length} archive(s) comptable(s) échue(s)`,
    `${n} ligne(s) orpheline(s)`, `GitHub : ${g.etat || "—"}${g.dossiers && g.dossiers.length ? " (" + g.dossiers.length + " dossier(s))" : ""}${g.modifications && g.modifications.length ? " (" + g.modifications.length + " modification(s))" : ""}${g.erreur ? " · " + g.erreur : ""}`,
    `${b.sous_requetes} sous-requêtes${b.restant ? ", la suite au prochain passage" : ""}`].join(" · ");
}

/** Date longue, heure du Québec (« 15 juin 2028 »). */
const csDate = iso => new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeZone: "America/Toronto" }).format(new Date(iso));
/**
 * Avis au client, 14 jours avant la destruction d'un dossier fermé automatiquement (Loi 25, art. 12.1 : décision automatisée,
 * occasion de présenter ses observations à une personne). c = { nom, entreprise } ; a = { id, motif, ferme_le, destruction }.
 */
export function csCourrielAvis(c, a) {
  const prenom = String((c && c.nom) || "").trim().split(/\s+/)[0] || "";
  const raison = a.motif === "livre" ? "votre projet est livré, aucun abonnement n'est actif et le dossier était sans activité depuis 90 jours"
    : "aucun abonnement n'est actif et le dossier était sans activité depuis 12 mois";
  return {
    objet: `Votre dossier ${a.id} sera détruit à partir du ${csDate(a.destruction)} · LMS Digital`,
    corps: [
      `Bonjour${prenom ? " " + prenom : ""},`, "",
      `Votre dossier chez LMS Digital (${c && c.entreprise ? c.entreprise + ", " : ""}référence ${a.id}) a été fermé automatiquement le ${csDate(a.ferme_le)} : ${raison}.`, "",
      `Comme le prévoit notre politique de confidentialité, il sera détruit à partir du ${csDate(a.destruction)} : votre demande, votre soumission, votre questionnaire, vos photos, votre logo et les autres documents de production. Seules vos factures sont gardées, comme l'exigent les lois fiscales.`, "",
      "Avant cette date, vous pouvez :",
      "- demander une copie de vos renseignements, dans un format structuré ;",
      "- rouvrir votre dossier, si votre projet continue ;",
      "- nous faire part de vos observations : une personne de notre équipe revoit la fermeture.", "",
      "Pour cela, répondez simplement à ce courriel, ou écrivez à info@lmsdigital.ca (819 921-2085). Sinon, vous n'avez rien à faire.", "",
      "L'équipe LMS Digital"
    ].join("\n")
  };
}

/* ------------------------------------------------------------------ dépôt GitHub de production */
const csEntree = e => ({ path: e.path, mode: e.mode, type: e.type, sha: e.sha });

/**
 * Ménage du dépôt : un seul commit, par l'API Git Data. On lit la branche, la racine et clients/ (3 lectures), on reconstruit
 * l'arbre clients/ SANS base (liste complète des entrées gardées : comportement documenté, aucune suppression par « sha: null »),
 * puis la racine (base_tree : seule l'entrée clients change), le commit et la référence (avance rapide seulement : si la production
 * a poussé entre-temps, GitHub refuse et le passage suivant recommence). Coût : 3 lectures + 1 D1 + 4 écritures, plus 2 lectures
 * et 2 écritures pour un site dont on retire des demandes de modifications (un site par passage). L'API Contents coûterait une
 * requête par FICHIER (photos en parties comprises), sans commit unique.
 * o : { simulation, file (chemins clients/<site>/modifications/<n> échus), budget, verifier(noms) → { vivants: Set, total },
 *       motif (facultatif : début du message du commit, ex. destruction sur demande, vieprivee.js) }.
 */
export async function csGithub(env, o) {
  const depot = String(env.GITHUB_DEPOT || "").trim(), branche = String(env.GITHUB_BRANCHE || "main").trim();
  const res = { etat: "rien", dossiers: [], modifications: [], file_faite: [], appels: 0, restant: false };
  if (!CS_DEPOT.test(depot) || !CS_BRANCHE.test(branche)) return { ...res, etat: "erreur", erreur: "GITHUB_DEPOT ou GITHUB_BRANCHE invalide" };
  const h = { "Authorization": "Bearer " + String(env.GITHUB_TOKEN).trim(), "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "lms-demandes", "Content-Type": "application/json" };
  const base = "https://api.github.com/repos/" + depot, br = branche.split("/").map(encodeURIComponent).join("/");
  const appel = async (methode, chemin, corps) => {
    o.budget.n++; res.appels++;
    const r = await fetch(base + chemin, { method: methode, headers: h, body: corps ? JSON.stringify(corps) : undefined });
    if (!r.ok) throw new Error("GitHub " + r.status + " (" + methode + " " + chemin.replace(/[0-9a-f]{40,64}/g, "…") + ")");
    return r.json();
  };
  const arbre = async sha => {
    if (!CS_SHA.test(String(sha))) throw new Error("arbre illisible");
    const t = await appel("GET", "/git/trees/" + sha);
    if (!t || !Array.isArray(t.tree) || t.truncated) throw new Error("arbre tronqué ou illisible");
    return t.tree;
  };
  try {
    const b = await appel("GET", "/branches/" + br);
    const tete = b && b.commit && b.commit.sha, racine = b && b.commit && b.commit.commit && b.commit.commit.tree && b.commit.commit.tree.sha;
    if (!CS_SHA.test(String(tete)) || !CS_SHA.test(String(racine))) throw new Error("branche illisible");
    const R = await arbre(racine), cl = R.find(e => e.path === "clients" && e.type === "tree");
    if (!cl) return { ...res, file_faite: o.file.slice() };                 // pas de dossier clients/ : rien à retirer
    const C = await arbre(cl.sha);
    const candidats = C.filter(e => e.type === "tree" && (CS_ID.test(e.path) || CS_ID_SITE.test(e.path))).map(e => e.path);
    const v = candidats.length ? await o.verifier(candidats) : { vivants: new Set(), total: 0 };
    const orphelins = candidats.filter(n => !v.vivants.has(n));
    if (orphelins.length && (v.total === 0 || (orphelins.length > CS_GH_GARDE && orphelins.length * 2 > candidats.length)))
      return { ...res, etat: "garde_fou", erreur: `${orphelins.length} dossier(s) sur ${candidats.length} sans dossier dans D1 (demandes : ${v.total}) : rien retiré, à vérifier` };
    const retirer = new Set(orphelins.slice(0, CS_GH_LOT));
    res.dossiers = [...retirer]; res.restant = orphelins.length > CS_GH_LOT;

    // Demandes de modifications échues, un site par passage.
    const parSite = new Map();
    for (const chemin of o.file) { const m = chemin.match(CS_CHEMIN_MODIF); if (!m) { res.file_faite.push(chemin); continue; } (parSite.get(m[1]) || parSite.set(m[1], []).get(m[1])).push({ chemin, n: m[2] }); }
    const remplacer = new Map();       // site → nouveau sha de son dossier (null : dossier retiré, il ne contenait que ses modifications)
    let traite = false;
    for (const [site, l] of [...parSite].sort((x, y) => x[0].localeCompare(y[0]))) {
      const e = C.find(x => x.path === site && x.type === "tree");
      if (!e || retirer.has(site)) { res.file_faite.push(...l.map(x => x.chemin)); continue; }   // déjà absent, ou retiré en entier
      if (traite || o.budget.n + 2 + 2 + 4 + 1 > CS_BUDGET) { res.restant = true; continue; }
      traite = true;
      const S = await arbre(e.sha), m = S.find(x => x.path === "modifications" && x.type === "tree");
      res.file_faite.push(...l.map(x => x.chemin));
      if (!m) continue;
      const M = await arbre(m.sha), viser = new Set(l.map(x => x.n));
      const enleves = M.filter(x => x.type === "tree" && viser.has(x.path)), garder = M.filter(x => !enleves.includes(x));
      if (!enleves.length) continue;
      res.modifications.push(...enleves.map(x => "clients/" + site + "/modifications/" + x.path));
      if (o.simulation) continue;
      let sNouveau;
      if (garder.length) { const mt = await appel("POST", "/git/trees", { tree: garder.map(csEntree) }); sNouveau = S.map(x => x === m ? { ...csEntree(x), sha: mt.sha } : csEntree(x)); }
      else sNouveau = S.filter(x => x !== m).map(csEntree);
      remplacer.set(site, sNouveau.length ? (await appel("POST", "/git/trees", { tree: sNouveau })).sha : null);
    }
    if (!retirer.size && !res.modifications.length) return res;
    if (o.simulation) return { ...res, etat: "simulation" };

    const nouveau = C.filter(e => !retirer.has(e.path) && remplacer.get(e.path) !== null)
      .map(e => remplacer.has(e.path) ? { ...csEntree(e), sha: remplacer.get(e.path) } : csEntree(e));
    if (!nouveau.length) return { ...res, etat: "garde_fou", erreur: "clients/ deviendrait vide : rien retiré", file_faite: [] };
    const nc = await appel("POST", "/git/trees", { tree: nouveau });
    const nr = await appel("POST", "/git/trees", { base_tree: racine, tree: [{ path: "clients", mode: cl.mode || "040000", type: "tree", sha: nc.sha }] });
    const quoi = [retirer.size ? retirer.size + " dossier(s) de client" : "", res.modifications.length ? res.modifications.length + " demande(s) de modifications" : ""].filter(Boolean).join(" et ");
    const co = await appel("POST", "/git/commits", { message: (o.motif || "Conservation (Loi 25)") + " : " + quoi + " retiré(s)" + (o.motif ? "" : " à l'échéance de la politique de confidentialité"), tree: nr.sha, parents: [tete] });
    await appel("PATCH", "/git/refs/heads/" + br, { sha: co.sha, force: false });
    return { ...res, etat: "fait", commit: String(co.sha).slice(0, 7) };
  } catch (e) {
    return { ...res, etat: "erreur", erreur: String(e && e.message || e).slice(0, 200), file_faite: [] };
  }
}

/* ------------------------------------------------------------------ administration */
const csJson = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

/** GET /admin/conservation : règles et dernier bilan. POST { passer: true } : un passage tout de suite (ménage GitHub compris). */
export async function csRouter(req, env, ctx, o) {
  const url = new URL(req.url);
  if (url.pathname !== "/admin/conservation") return null;
  if (req.method !== "GET" && req.method !== "POST") return csJson({ ok: false, erreur: "Méthode non permise." }, 405);
  if (!(await o.autorise(req, env))) return csJson({ ok: false, erreur: "Clé invalide." }, 401);
  await o.assurerTables(env);
  if (req.method === "POST") {
    let b = null; try { b = await req.json(); } catch { /* corps invalide */ }
    if (!b || b.passer !== true) return csJson({ ok: false, erreur: "Envoie { \"passer\": true } pour faire un passage." }, 400);
    try { return csJson({ ok: true, bilan: await csQuotidien(env, { manuel: true, envoyer: o.envoyerCourriel || null }) }); }
    catch (e) { return csJson({ ok: false, erreur: "Passage impossible : " + String(e && e.message || e).slice(0, 200) }, 500); }
  }
  const x = await env.DB.prepare(CS_SQL_BILAN).first();
  return csJson({ ok: true, simulation: csSimulation(env), github: !!(env.GITHUB_TOKEN && env.GITHUB_DEPOT), regles: csRegles(env), bilan: csLire(x && x.valeur) });
}
