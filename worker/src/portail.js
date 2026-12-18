/**
 * LMS Digital — Portail client (option des sites clients, prix dans data/catalogue.json) : un espace sécurisé où les clients d'un commerce
 * retrouvent leurs factures, leur historique de rendez-vous et leurs documents. Construit une seule fois sur le serveur :
 * chaque site qui achète l'option est activé par LMS (POST /admin/portail), rien d'autre à faire par site.
 *
 * Client final (le client du commerce) :
 *   GET  /p/<site>                       connexion sans mot de passe (le portail doit être activé pour ce site).
 *   POST /p/<site>/connexion             reçoit le courriel ; réponse toujours identique (aucune énumération des comptes).
 *   GET  /p/<site>/connexion/<jeton>     page « Se connecter » (rien n'est consommé à l'ouverture : les antivirus de courriel
 *                                        ouvrent les liens) ; POST à la même adresse : ouvre la session (témoin 30 jours).
 *   GET  /p/<site>/espace                documents, factures, historique (rendez-vous, si rdv.js est actif), messages.
 *   GET  /p/<site>/document/<id>         téléchargement (session du bon client seulement, Content-Disposition: attachment).
 *   POST /p/<site>/message               message au commerce (relayé par courriel, « Répondre » = le client ; copie gardée).
 *   POST /p/<site>/deconnexion           détruit la session.
 * Commerce (administration du portail de SON site) :
 *   GET  /p/<site>/admin                 connexion par lien magique (sites.courriel) ou par la clé ADMIN_KEY ; tableau des clients.
 *   POST /p/<site>/admin/connexion, GET/POST /p/<site>/admin/connexion/<jeton>, POST /p/<site>/admin/cle
 *   POST /p/<site>/admin/client | client/retirer | document | document/retirer | facture | facture/retirer | deconnexion
 *   GET  /p/<site>/admin/document/<id>   téléchargement par le commerce.
 *   Toutes ces routes acceptent aussi « Authorization: Bearer <ADMIN_KEY> » (JSON) : Claude peut tout faire sans navigateur.
 * LMS :
 *   GET/POST /admin/portail              activation par site { site_id, actif, nom_affiche?, couleur? } (clé ADMIN_KEY).
 * Tâche quotidienne : purge des liens et sessions expirés, des données des clients retirés depuis plus de 30 jours
 * et des messages de plus de 12 mois.
 *
 * Sécurité : jetons gardés hachés (liens, sessions) ; chaque requête vérifie le site ET le client de la session ;
 * POST : même origine (Origin) + jeton de formulaire lié à la session ; CSP stricte (aucun script, style à nonce).
 * Fichiers en base64 dans D1, en morceaux de 1,5 million de caractères (D1 refuse toute valeur de plus de 2 Mo).
 * Dépendances reçues de index.js (o) : envoyerCourriel, hacher, autorise, assurerTables.
 */
import { ID_SITE, piedCommerce } from "./sites.js";
import { enBase64 } from "./depart.js";
import { envoisPossible } from "./envois.js";
import { fiIp } from "./fiabilite.js";

export const PC_DEMO = "demo-toiture";                 // démo vivante : https://api.lmsdigital.ca/p/demo-toiture
export const PC_LIEN_MIN = 20;                         // lien magique : 20 minutes, une seule fois
export const PC_SESSION_JOURS = 30;                    // session du client final
export const PC_SESSION_ADMIN_JOURS = 7;               // session du commerce (plus puissante : plus courte)
export const PC_RETRAIT_JOURS = 30;                    // données d'un client retiré : effacées 30 jours plus tard
export const PC_MESSAGES_JOURS = 365;                  // copies des messages : 12 mois
export const PC_MAX_FICHIER = 2 * 1024 * 1024;         // 2 Mo par fichier
export const PC_MAX_CLIENT = 20 * 1024 * 1024;         // 20 Mo par client
export const PC_MAX_TOTAL_MO = 250;                    // tous portails confondus (D1 gratuit : 500 Mo pour toute la base ; variable PORTAIL_MAX_MO)
export const PC_MAX_DOCUMENTS = 100;                   // par client
export const PC_MAX_FACTURES = 200;                    // par client
export const PC_MAX_CLIENTS = 1000;                    // par site
export const PC_MORCEAU = 1_500_000;                   // caractères base64 par rangée de portail_morceaux
export const PC_COURRIELS_JOUR = 30;                   // garde-fou du portail (variable PORTAIL_COURRIELS_JOUR) ; le plafond commun COURRIELS_JOUR (envois.js) prime
const PC_RESERVE_MESSAGES = 5, PC_RESERVE_AVIS = 10;   // les liens de connexion passent en premier
export const PC_LIENS_IP_HEURE = 10;                   // demandes de lien par adresse IP (empreinte) et par heure, tous sites
export const PC_LIENS_COURRIEL = 3;                    // liens envoyés par courriel et par site sur 15 minutes
export const PC_ESSAIS_CLE = 5;                        // essais de clé ADMIN_KEY par IP et par heure
export const PC_MESSAGES_HEURE = 5, PC_MESSAGES_JOUR = 20;
const PC_AVIS_MIN = 10;                                // au plus un avis (document, facture) par client aux 10 minutes
const PC_TYPES = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const PC_NOM_TYPE = { "application/pdf": "PDF", "image/jpeg": "Image JPG", "image/png": "Image PNG", "image/webp": "Image WebP" };
const PC_COURRIEL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,255}\.[a-z]{2,24}$/i;
const PC_ID = /^[a-z]_[0-9a-f]{20}$/;
const PC_JETON = /^[0-9a-f]{64}$/;
const PC_TEMOIN = "__Secure-lms-portail", PC_TEMOIN_ADMIN = "__Secure-lms-portail-admin";

export const PC_SQL_TABLES = [
  "CREATE TABLE IF NOT EXISTS portail_reglages (site_id TEXT PRIMARY KEY, actif INTEGER NOT NULL DEFAULT 1, nom_affiche TEXT, couleur TEXT, maj TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS portail_clients (id TEXT PRIMARY KEY, site_id TEXT NOT NULL, nom TEXT NOT NULL, courriel TEXT NOT NULL, cree TEXT NOT NULL, retire TEXT, avise_le TEXT)",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_portail_clients_courriel ON portail_clients (site_id, courriel)",
  "CREATE TABLE IF NOT EXISTS portail_liens (jeton_hash TEXT PRIMARY KEY, site_id TEXT NOT NULL, client_id TEXT, admin INTEGER NOT NULL DEFAULT 0, expire TEXT NOT NULL, utilise TEXT)",
  "CREATE TABLE IF NOT EXISTS portail_sessions (id_hash TEXT PRIMARY KEY, site_id TEXT NOT NULL, client_id TEXT, admin INTEGER NOT NULL DEFAULT 0, expire TEXT NOT NULL, cree TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS portail_demandes (site_id TEXT NOT NULL, cle TEXT NOT NULL, ip_hash TEXT NOT NULL, quand TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_portail_demandes_quand ON portail_demandes (quand)",
  "CREATE TABLE IF NOT EXISTS portail_documents (id TEXT PRIMARY KEY, site_id TEXT NOT NULL, client_id TEXT NOT NULL, nom TEXT NOT NULL, type TEXT NOT NULL, taille INTEGER NOT NULL, morceaux INTEGER NOT NULL, cree TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_portail_documents_client ON portail_documents (site_id, client_id)",
  "CREATE TABLE IF NOT EXISTS portail_morceaux (document_id TEXT NOT NULL, n INTEGER NOT NULL, contenu TEXT NOT NULL, PRIMARY KEY (document_id, n))",
  "CREATE TABLE IF NOT EXISTS portail_factures (id TEXT PRIMARY KEY, site_id TEXT NOT NULL, client_id TEXT NOT NULL, titre TEXT NOT NULL, date TEXT NOT NULL, montant INTEGER NOT NULL, statut TEXT NOT NULL, lien TEXT, cree TEXT NOT NULL, maj TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_portail_factures_client ON portail_factures (site_id, client_id)",
  "CREATE TABLE IF NOT EXISTS portail_messages (id TEXT PRIMARY KEY, site_id TEXT NOT NULL, client_id TEXT NOT NULL, corps TEXT NOT NULL, cree TEXT NOT NULL, envoye INTEGER NOT NULL DEFAULT 0)",
  "CREATE INDEX IF NOT EXISTS idx_portail_messages_client ON portail_messages (site_id, client_id, cree)",
  "CREATE TABLE IF NOT EXISTS portail_envois (jour TEXT PRIMARY KEY, n INTEGER NOT NULL)"
];
const PC_SQL_DEMO = "INSERT OR IGNORE INTO portail_reglages (site_id, actif, nom_affiche, couleur, maj) VALUES (?1, 1, NULL, NULL, ?2)";
const PC_SQL_REGLER = "INSERT INTO portail_reglages (site_id, actif, nom_affiche, couleur, maj) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(site_id) DO UPDATE SET actif = excluded.actif, " +
  "nom_affiche = CASE WHEN ?6 = 1 THEN excluded.nom_affiche ELSE portail_reglages.nom_affiche END, couleur = CASE WHEN ?7 = 1 THEN excluded.couleur ELSE portail_reglages.couleur END, maj = excluded.maj";
const PC_SQL_LISTE_LMS = "SELECT s.id, s.nom, s.courriel, s.actif AS site_actif, g.actif, g.nom_affiche, g.couleur, g.maj, " +
  "(SELECT COUNT(*) FROM portail_clients c WHERE c.site_id = s.id AND c.retire IS NULL) AS clients, (SELECT COALESCE(SUM(d.taille), 0) FROM portail_documents d WHERE d.site_id = s.id) AS octets " +
  "FROM sites s LEFT JOIN portail_reglages g ON g.site_id = s.id ORDER BY s.nom";
const PC_SQL_SITE = "SELECT s.id, s.nom, s.courriel, s.domaines, s.adresse, s.actif AS site_actif, g.actif AS pc_actif, g.nom_affiche, g.couleur FROM sites s JOIN portail_reglages g ON g.site_id = s.id WHERE s.id = ?1";
const PC_SQL_LIMITES = "SELECT (SELECT COUNT(*) FROM portail_demandes WHERE ip_hash = ?1 AND quand > ?2) AS par_ip, (SELECT COUNT(*) FROM portail_demandes WHERE cle = ?3 AND quand > ?4) AS par_cle";
const PC_SQL_ESSAIS_CLE = "SELECT COUNT(*) AS n FROM portail_demandes WHERE cle = 'admin-cle' AND ip_hash = ?1 AND quand > ?2";
const PC_SQL_NOTER = "INSERT INTO portail_demandes (site_id, cle, ip_hash, quand) VALUES (?1, ?2, ?3, ?4)";
const PC_SQL_LIEN_CREER = "INSERT INTO portail_liens (jeton_hash, site_id, client_id, admin, expire, utilise) VALUES (?1, ?2, ?3, ?4, ?5, NULL)";
const PC_SQL_LIEN = "SELECT client_id, expire, utilise FROM portail_liens WHERE jeton_hash = ?1 AND site_id = ?2 AND admin = ?3";
const PC_SQL_LIEN_PRIS = "UPDATE portail_liens SET utilise = ?1 WHERE jeton_hash = ?2 AND site_id = ?3 AND admin = ?4 AND utilise IS NULL AND expire > ?1";
const PC_SQL_SESSION_CREER = "INSERT INTO portail_sessions (id_hash, site_id, client_id, admin, expire, cree) VALUES (?1, ?2, ?3, ?4, ?5, ?6)";
const PC_SQL_SESSION = "SELECT c.id AS client_id, c.nom, c.courriel FROM portail_sessions s JOIN portail_clients c ON c.id = s.client_id AND c.site_id = s.site_id " +
  "WHERE s.id_hash = ?1 AND s.site_id = ?2 AND s.admin = 0 AND s.expire > ?3 AND c.retire IS NULL";
const PC_SQL_SESSION_ADMIN = "SELECT site_id FROM portail_sessions WHERE id_hash = ?1 AND site_id = ?2 AND admin = 1 AND expire > ?3";
const PC_SQL_SESSION_FIN = "DELETE FROM portail_sessions WHERE id_hash = ?1 AND site_id = ?2";
const PC_SQL_CLIENT_COURRIEL = "SELECT id, nom, courriel, retire FROM portail_clients WHERE site_id = ?1 AND courriel = ?2";
const PC_SQL_CLIENT = "SELECT id, nom, courriel, cree, retire FROM portail_clients WHERE id = ?1 AND site_id = ?2";
const PC_SQL_CLIENTS = "SELECT c.id, c.nom, c.courriel, c.cree, c.retire, (SELECT COUNT(*) FROM portail_documents d WHERE d.site_id = c.site_id AND d.client_id = c.id) AS documents, " +
  "(SELECT COUNT(*) FROM portail_factures f WHERE f.site_id = c.site_id AND f.client_id = c.id AND f.statut = 'a_payer') AS a_payer, " +
  "(SELECT COUNT(*) FROM portail_messages m WHERE m.site_id = c.site_id AND m.client_id = c.id) AS messages FROM portail_clients c WHERE c.site_id = ?1 ORDER BY c.nom LIMIT 1000";
const PC_SQL_NB_CLIENTS = "SELECT COUNT(*) AS n FROM portail_clients WHERE site_id = ?1";
const PC_SQL_CLIENT_CREER = "INSERT INTO portail_clients (id, site_id, nom, courriel, cree, retire, avise_le) VALUES (?1, ?2, ?3, ?4, ?5, NULL, NULL)";
const PC_SQL_CLIENT_RETABLIR = "UPDATE portail_clients SET nom = ?1, retire = NULL WHERE id = ?2 AND site_id = ?3";
const PC_SQL_CLIENT_RETIRER = "UPDATE portail_clients SET retire = ?1 WHERE id = ?2 AND site_id = ?3 AND retire IS NULL";
const PC_SQL_SESSIONS_CLIENT_FIN = "DELETE FROM portail_sessions WHERE client_id = ?1 AND site_id = ?2";
const PC_SQL_LIENS_CLIENT_FIN = "DELETE FROM portail_liens WHERE client_id = ?1 AND site_id = ?2";
const PC_SQL_AVIS = "UPDATE portail_clients SET avise_le = ?1 WHERE id = ?2 AND site_id = ?3 AND retire IS NULL AND (avise_le IS NULL OR avise_le < ?4)";
const PC_SQL_DOCS = "SELECT id, nom, type, taille, cree FROM portail_documents WHERE site_id = ?1 AND client_id = ?2 ORDER BY cree DESC";
const PC_SQL_DOC_CLIENT = "SELECT id, nom, type, taille FROM portail_documents WHERE id = ?1 AND site_id = ?2 AND client_id = ?3";
const PC_SQL_DOC_SITE = "SELECT id, nom, type, taille, client_id FROM portail_documents WHERE id = ?1 AND site_id = ?2";
const PC_SQL_MORCEAUX = "SELECT contenu FROM portail_morceaux WHERE document_id = ?1 ORDER BY n";
const PC_SQL_USAGE = "SELECT (SELECT COUNT(*) FROM portail_documents WHERE site_id = ?1 AND client_id = ?2) AS n, (SELECT COALESCE(SUM(taille), 0) FROM portail_documents WHERE site_id = ?1 AND client_id = ?2) AS client, " +
  "(SELECT COALESCE(SUM(taille), 0) FROM portail_documents) AS total";
const PC_SQL_DOC_CREER = "INSERT INTO portail_documents (id, site_id, client_id, nom, type, taille, morceaux, cree) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)";
const PC_SQL_MORCEAU_CREER = "INSERT INTO portail_morceaux (document_id, n, contenu) VALUES (?1, ?2, ?3)";
const PC_SQL_MORCEAUX_FIN = "DELETE FROM portail_morceaux WHERE document_id = ?1";
const PC_SQL_DOC_FIN = "DELETE FROM portail_documents WHERE id = ?1 AND site_id = ?2";
const PC_SQL_FACTURES = "SELECT id, titre, date, montant, statut, lien, cree FROM portail_factures WHERE site_id = ?1 AND client_id = ?2 ORDER BY date DESC, cree DESC";
const PC_SQL_NB_FACTURES = "SELECT COUNT(*) AS n FROM portail_factures WHERE site_id = ?1 AND client_id = ?2";
const PC_SQL_FACTURE_CREER = "INSERT INTO portail_factures (id, site_id, client_id, titre, date, montant, statut, lien, cree, maj) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)";
const PC_SQL_FACTURE_MAJ = "UPDATE portail_factures SET titre = ?1, date = ?2, montant = ?3, statut = ?4, lien = ?5, maj = ?6 WHERE id = ?7 AND site_id = ?8 AND client_id = ?9";
const PC_SQL_FACTURE_FIN = "DELETE FROM portail_factures WHERE id = ?1 AND site_id = ?2 AND client_id = ?3";
const PC_SQL_MESSAGES = "SELECT id, corps, cree FROM portail_messages WHERE site_id = ?1 AND client_id = ?2 ORDER BY cree DESC LIMIT 100";
const PC_SQL_MESSAGE_LIMITES = "SELECT (SELECT COUNT(*) FROM portail_messages WHERE site_id = ?1 AND client_id = ?2 AND cree > ?3) AS heure, (SELECT COUNT(*) FROM portail_messages WHERE site_id = ?1 AND client_id = ?2 AND cree > ?4) AS jour";
const PC_SQL_MESSAGE_CREER = "INSERT INTO portail_messages (id, site_id, client_id, corps, cree, envoye) VALUES (?1, ?2, ?3, ?4, ?5, 0)";
const PC_SQL_MESSAGE_ENVOYE = "UPDATE portail_messages SET envoye = 1 WHERE id = ?1";
// Rendez-vous du client (table de rdv.js, lecture seulement) : rapprochés par le courriel, seulement si la prise de rendez-vous du site existe.
const PC_SQL_HISTORIQUE = "SELECT g.actif, g.fuseau, r.service, r.debut, r.fin, r.statut FROM rdv_reglages g LEFT JOIN rdv r ON r.site_id = g.site_id AND r.courriel = ?2 WHERE g.site_id = ?1 ORDER BY r.debut DESC LIMIT 60";
const PC_SQL_QUOTA = "INSERT INTO portail_envois (jour, n) VALUES (?1, 1) ON CONFLICT(jour) DO UPDATE SET n = portail_envois.n + 1 WHERE portail_envois.n < ?2";
const PC_SQL_QUOTA_LIRE = "SELECT n FROM portail_envois WHERE jour = ?1";
const PC_VIEUX = "SELECT id FROM portail_clients WHERE retire IS NOT NULL AND retire < ?1";
const PC_SQL_PURGE = [
  ["DELETE FROM portail_liens WHERE expire < ?1", "maintenant"],
  ["DELETE FROM portail_sessions WHERE expire < ?1", "maintenant"],
  ["DELETE FROM portail_demandes WHERE quand < ?1", "hier"],
  ["DELETE FROM portail_morceaux WHERE document_id IN (SELECT id FROM portail_documents WHERE client_id IN (" + PC_VIEUX + "))", "retrait"],
  ["DELETE FROM portail_documents WHERE client_id IN (" + PC_VIEUX + ")", "retrait"],
  ["DELETE FROM portail_factures WHERE client_id IN (" + PC_VIEUX + ")", "retrait"],
  ["DELETE FROM portail_messages WHERE client_id IN (" + PC_VIEUX + ") OR cree < ?2", "retrait", "messages"],
  ["DELETE FROM portail_clients WHERE retire IS NOT NULL AND retire < ?1", "retrait"],
  ["DELETE FROM portail_envois WHERE jour < ?1", "semaine"]
];

/** Tables et démo (portail actif pour demo-toiture, sans aucun client) : un seul aller-retour avec batch. */
export async function pcTables(env) {
  const q = [...PC_SQL_TABLES.map(s => env.DB.prepare(s)), env.DB.prepare(PC_SQL_DEMO).bind(PC_DEMO, "2026-12-16T00:00:00.000Z")];
  await pcEcrire(env, q);
}
async function pcEcrire(env, q) {
  if (typeof env.DB.batch === "function") return env.DB.batch(q);
  const out = []; for (const s of q) out.push(await s.run()); return out;
}
/** Plusieurs lectures en un seul aller-retour (D1 batch) : tableau des rangées de chaque requête. */
async function pcLire(env, q) {
  if (typeof env.DB.batch === "function") return (await env.DB.batch(q)).map(r => (r && r.results) || []);
  const out = []; for (const s of q) out.push(((await s.all()) || {}).results || []); return out;
}

/* ------------------------------------------------------------------ petits outils */
const pcHex = n => [...crypto.getRandomValues(new Uint8Array(n))].map(x => x.toString(16).padStart(2, "0")).join("");
const pcId = p => p + "_" + pcHex(10);
const pcIso = ms => new Date(ms).toISOString();
/** Texte d'un formulaire : sans caractères de contrôle, retours de ligne normalisés, tronqué. */
const pcT = (v, max) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, "").trim().slice(0, max) : "");
/** Texte sur une seule ligne (noms, titres : objets de courriel). */
const pcLigne = (v, max) => pcT(v, max * 2).replace(/\s+/g, " ").slice(0, max).trim();
const pcEsc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pcNom = site => site.nom_affiche || site.nom || "";
const pcPrenom = nom => String(nom || "").trim().split(/\s+/)[0] || "";
const pcFormats = new Map();
const pcFormat = (cle, cree) => { let f = pcFormats.get(cle); if (!f) { f = cree(); pcFormats.set(cle, f); } return f; };
export const pcArgent = cents => pcFormat("$", () => new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" })).format((Number(cents) || 0) / 100);
const pcJour = iso => pcFormat("j", () => new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeZone: "America/Toronto" })).format(Date.parse(iso));
const pcJourDate = d => pcFormat("d", () => new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeZone: "UTC" })).format(Date.parse(d + "T12:00:00Z"));
const pcTaille = n => (n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + " Ko" : (n / 1048576).toFixed(1).replace(".", ",") + " Mo");
function pcQuand(iso, fuseau) {
  const ms = Date.parse(iso), f = fuseau || "America/Toronto";
  const p = {}; for (const x of pcFormat("h|" + f, () => new Intl.DateTimeFormat("en-CA", { timeZone: f, hourCycle: "h23", hour: "2-digit", minute: "2-digit" })).formatToParts(ms)) p[x.type] = x.value;
  const h = Number(p.hour) % 24, m = Number(p.minute);
  return pcFormat("l|" + f, () => new Intl.DateTimeFormat("fr-CA", { timeZone: f, weekday: "long", day: "numeric", month: "long", year: "numeric" })).format(ms) + ", " + h + " h" + (m ? " " + String(m).padStart(2, "0") : "");
}

/** Base64 rapide : la fonction commune de depart.js (native si offerte, sinon table). */
export const pcVersBase64 = o => enBase64(o);
/** Décode du base64 ; null s'il est invalide. */
export function pcDeBase64(s) {
  try {
    if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(s);
    const b = atob(s), n = b.length, u = new Uint8Array(n);
    for (let i = 0; i < n; i++) u[i] = b.charCodeAt(i);
    return u;
  } catch { return null; }
}
/** Type réel d'un fichier d'après ses premiers octets (le type annoncé par le navigateur ne compte pas). */
export function pcTypeReel(o) {
  const debut = (...b) => o.length >= b.length && b.every((x, i) => o[i] === x);
  if (debut(0x25, 0x50, 0x44, 0x46, 0x2D)) return "application/pdf";
  if (debut(0xFF, 0xD8, 0xFF)) return "image/jpeg";
  if (debut(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)) return "image/png";
  if (debut(0x52, 0x49, 0x46, 0x46) && o[8] === 0x57 && o[9] === 0x45 && o[10] === 0x42 && o[11] === 0x50) return "image/webp";
  return null;
}
/** Nom de fichier propre, avec la bonne extension. */
export function pcNomFichier(nom, type) {
  const n = pcLigne(String(nom || ""), 200).replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+/, "");
  const base = n.replace(/\.[A-Za-z0-9]{1,5}$/, "").slice(0, 100).trim() || "document";
  return base + "." + PC_TYPES[type];
}
const pcDisposition = nom => {
  const ascii = nom.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7E]/g, "_").replace(/["\\;]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nom).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`;
};
/** Montant en cents : « 1 234,56 », « 1234.56 » ou un nombre ; null s'il est invalide (0 à 1 000 000 $). */
export function pcMontant(v) {
  let n;
  if (typeof v === "number") n = v;
  else {
    const s = String(v ?? "").replace(/[\s\u00A0\u202F$]/g, "").replace(",", ".");
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) return null;
    n = Number(s);
  }
  return isFinite(n) && n >= 0 && n <= 1e6 ? Math.round(n * 100) : null;
}
const pcDateValide = d => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d + "T00:00:00Z")) && new Date(d + "T00:00:00Z").toISOString().slice(0, 10) === d;
/** Lien de paiement fourni par le commerce (son lien Stripe) : https seulement. LMS ne touche jamais à l'argent du client final. */
export function pcLienPaiement(v) {
  const s = pcT(typeof v === "string" ? v : "", 500);
  if (!s) return { lien: null };
  let u; try { u = new URL(s); } catch { return { erreur: true }; }
  if (u.protocol !== "https:" || u.username || u.password || !u.hostname.includes(".")) return { erreur: true };
  return { lien: u.href };
}
/** Couleurs de la page : couleur du site (facultative) et contrastes lisibles (WCAG AA) pour les boutons et les liens. */
const pcLum = hex => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const pcContraste = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
export function pcTeintes(couleur) {
  const ac = /^#[0-9a-f]{6}$/i.test(couleur || "") ? couleur : "#18181B";
  const l = pcLum(ac), blanc = pcContraste(l, 1), encre = pcContraste(l, pcLum("#18181B"));
  return { ac, sur: blanc >= encre ? "#FFFFFF" : "#18181B", lien: blanc >= 4.5 ? ac : "#18181B" };
}

/** Réglages envoyés par LMS (POST /admin/portail). */
export function pcValiderReglages(b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return { erreur: "Réglages invalides." };
  const site_id = pcT(b.site_id, 41).toLowerCase();
  if (!ID_SITE.test(site_id)) return { erreur: "Identifiant de site invalide (ex. toitures-gagnon)." };
  if (![true, false, 0, 1].includes(b.actif)) return { erreur: "« actif » doit valoir true ou false." };
  const r = { site_id, actif: b.actif === true || b.actif === 1 ? 1 : 0, nom_change: "nom_affiche" in b ? 1 : 0, couleur_change: "couleur" in b ? 1 : 0, nom_affiche: null, couleur: null };
  if (b.nom_affiche != null) { if (typeof b.nom_affiche !== "string") return { erreur: "Nom affiché invalide." }; r.nom_affiche = pcLigne(b.nom_affiche, 80) || null; }
  if (b.couleur != null && b.couleur !== "") {
    if (typeof b.couleur !== "string" || !/^#[0-9a-f]{6}$/i.test(b.couleur)) return { erreur: "Couleur invalide : #RRGGBB (ex. #0B5FFF)." };
    r.couleur = b.couleur.toUpperCase();
  }
  return { reglages: r };
}

/* ------------------------------------------------------------------ messages affichés (codes : aucun texte reçu n'est réaffiché) */
const PC_AVIS = {
  "client-ajoute": "Client ajouté. Il se connecte avec son courriel au lien de l'espace client.",
  "client-retabli": "Client rétabli avec ses documents, factures et messages.",
  "client-retire": "Client retiré : il ne peut plus se connecter. Ses données seront effacées dans 30 jours.",
  "document-ajoute": "Document déposé. Le client est avisé par courriel.",
  "document-retire": "Document retiré.",
  "facture-ajoutee": "Facture ajoutée. Le client est avisé par courriel.",
  "facture-modifiee": "Facture enregistrée.",
  "facture-retiree": "Facture retirée.",
  "message-envoye": "Message envoyé. La réponse arrivera par courriel."
};
const PC_ERREURS = {
  "formulaire": "Formulaire invalide.",
  "client-nom": "Indiquez le nom du client.",
  "client-courriel": "Le courriel du client n'est pas valide.",
  "client-existe": "Ce courriel est déjà inscrit.",
  "clients-plein": `${PC_MAX_CLIENTS} clients au plus par site.`,
  "client-introuvable": "Client introuvable.",
  "fichier-vide": "Choisissez un fichier.",
  "fichier-taille": "Fichier trop lourd : 2 Mo au plus.",
  "fichier-type": "Formats acceptés : PDF, JPG, PNG ou WebP.",
  "documents-plein": `${PC_MAX_DOCUMENTS} documents au plus par client : retirez-en un d'abord.`,
  "client-plein": "Espace plein pour ce client : 20 Mo au plus. Retirez un document d'abord.",
  "stockage-plein": "L'espace de stockage des portails est plein. Écrivez à info@lmsdigital.ca.",
  "document-introuvable": "Document introuvable.",
  "facture-titre": "Indiquez le titre de la facture.",
  "facture-date": "Date invalide (AAAA-MM-JJ).",
  "facture-montant": "Montant invalide (ex. 1 234,56).",
  "facture-statut": "Statut invalide : « à payer » ou « payée ».",
  "facture-lien": "Le lien de paiement doit être une adresse https:// (ex. votre lien de paiement Stripe).",
  "factures-plein": `${PC_MAX_FACTURES} factures au plus par client.`,
  "facture-introuvable": "Facture introuvable.",
  "confirmer": "Cochez la case pour confirmer.",
  "message-vide": "Écrivez votre message.",
  "messages-trop": "Trop de messages pour l'instant. Réessayez plus tard ou appelez directement l'entreprise."
};

/* ------------------------------------------------------------------ pages (aucun script ; style à nonce ; fonctionne au cellulaire) */
const PC_STYLE = `:root{color-scheme:light;--bg:#F6F6F4;--card:#fff;--ink:#18181B;--mut:#56565F;--line:#E4E2DD;--bord:#8A857B;--ok:#18794E;--oks:#E9F6EF;--warn:#8A4B00;--warns:#FFF4E5;--err:#A11A1F;--errs:#FDECEC}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.bande{height:6px;background:var(--ac)}header{background:var(--card);border-bottom:1px solid var(--line)}.tete{max-width:780px;margin:0 auto;padding:12px 16px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.marque{margin:0;font-weight:700;font-size:17px}main{max-width:780px;margin:0 auto;padding:20px 16px 40px}
.carte{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:clamp(16px,4vw,26px);margin:0 0 16px}
h1{font-size:clamp(22px,5vw,28px);line-height:1.2;margin:0 0 6px}h2{font-size:19px;line-height:1.3;margin:0 0 10px}h3{font-size:16px;margin:18px 0 6px}p{margin:8px 0}.mut{color:var(--mut)}.small{font-size:14px}
a{color:var(--lien)}label{display:block;font-weight:600;margin:14px 0 6px}
input,select,textarea{width:100%;min-height:46px;padding:10px 12px;border:1px solid var(--bord);border-radius:10px;font:inherit;background:#fff;color:inherit}textarea{min-height:110px;resize:vertical}
input[type=file]{padding:9px}input[type=checkbox]{width:22px;min-height:22px;height:22px;margin:0}.case{display:flex;gap:10px;align-items:center;font-weight:500}
.btn{display:inline-flex;align-items:center;justify-content:center;text-align:center;min-height:46px;padding:8px 18px;border-radius:10px;border:1px solid var(--ac);background:var(--ac);color:var(--sur);font:inherit;font-weight:600;cursor:pointer;text-decoration:none;margin-top:14px}
.btn.sec{background:#fff;color:var(--ink);border-color:var(--bord)}.btn.danger{background:var(--err);border-color:var(--err);color:#fff}.btn.mini{min-height:40px;padding:6px 14px;margin:0}
:focus-visible{outline:3px solid var(--ink);outline-offset:2px}.btn:focus-visible{outline-color:var(--ink);box-shadow:0 0 0 5px #fff}
.liste{list-style:none;margin:0;padding:0}.liste>li{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px 14px;padding:12px 0;border-top:1px solid var(--line)}.liste>li:first-child{border-top:0;padding-top:4px}
.liste>li>div:first-child{flex:1 1 260px}.actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.actions form{margin:0}
.pastille{display:inline-block;padding:1px 10px;border-radius:99px;font-size:13px;font-weight:600;vertical-align:1px;margin-left:6px}.payee{background:var(--oks);color:var(--ok)}.apayer{background:var(--warns);color:var(--warn)}.annule{background:var(--errs);color:var(--err)}
.etat{background:var(--oks);color:var(--ok);border-radius:12px;padding:12px 14px;margin:0 0 16px;font-weight:600}.err{background:var(--errs);color:var(--err);border-radius:12px;padding:12px 14px;margin:0 0 16px;font-weight:600}
.barre{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin:0 0 16px}.barre form{margin:0}.barre .btn{margin-top:0}
nav ul{display:flex;gap:8px;flex-wrap:wrap;list-style:none;padding:0;margin:0 0 16px}nav a{display:inline-block;padding:6px 14px;border:1px solid var(--bord);border-radius:99px;background:#fff;color:var(--ink);text-decoration:none;font-size:15px}
.deux{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:0 14px}details>summary{cursor:pointer;color:var(--lien);font-weight:600;padding:6px 0}details[open]>summary{margin-bottom:4px}
.msg{white-space:pre-wrap;overflow-wrap:anywhere;margin:4px 0 0}.total{font-size:18px;font-weight:700}
footer{max-width:780px;margin:0 auto;padding:0 16px 28px;text-align:center;font-size:13px;color:var(--mut)}footer a{color:inherit}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}`;

/** Réponse HTML : en-têtes de sécurité et CSP stricte (aucun script, aucune ressource externe ; style autorisé par nonce). */
function pcVue(site, titre, corps, status = 200, extra = {}) {
  const nonce = pcHex(16), t = pcTeintes(site && site.couleur), nom = site ? pcNom(site) : "";
  const html = `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">` +
    `<title>${pcEsc(titre)}${nom ? " · " + pcEsc(nom) : ""}</title><style nonce="${nonce}">${PC_STYLE}\n:root{--ac:${t.ac};--sur:${t.sur};--lien:${t.lien}}</style></head>` +
    `<body><div class="bande"></div><header><div class="tete"><p class="marque">${pcEsc(nom || "Espace client")}</p></div></header><main>${corps}</main>` +
    `<footer>Espace client sécurisé par <a href="https://lmsdigital.ca">LMS Digital</a></footer></body></html>`;
  const h = new Headers({ "Content-Type": "text/html; charset=utf-8", ...PC_ENTETES,
    "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'` });
  for (const [k, v] of Object.entries(extra)) for (const x of [].concat(v)) h.append(k, x);
  return new Response(html, { status, headers: h });
}
// Referrer-Policy « same-origin » et non « no-referrer » : avec no-referrer, les navigateurs envoient « Origin: null » pour les formulaires
// de la page elle-même (norme Fetch), ce qui ferait échouer la vérification d'origine. Aucun Referer (ni jeton) ne sort vers un autre site.
const PC_ENTETES = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "X-Frame-Options": "DENY", "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Resource-Policy": "same-origin" };
const pcJson = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
function pcRedir(lieu, temoins = []) {
  const h = new Headers({ Location: lieu, "Cache-Control": "no-store", "Referrer-Policy": "same-origin" });
  for (const t of temoins) h.append("Set-Cookie", t);
  return new Response(null, { status: 303, headers: h });
}
const pcCarte = (titre, texte, lien = "") => `<div class="carte"><h1>${pcEsc(titre)}</h1><p>${pcEsc(texte)}</p>${lien}</div>`;
const pcMessage = (site, titre, texte, status, lien = "") => pcVue(site, titre, pcCarte(titre, texte, lien), status);
const pcCsrf = s => `<input type="hidden" name="_csrf" value="${pcEsc(s.csrf)}">`;
/** Section où mène l'adresse après une action (#messages, #documents, #factures) : son avis s'y affiche, là où arrive la personne
 *  (en haut de la page, il serait hors de l'écran, et le lecteur d'écran partirait de la section). */
const pcSectionDe = code => /^messages?-/.test(code) ? "messages" : /^(documents?|fichier)-|^(client|stockage)-plein$/.test(code) ? "documents" : /^factures?-/.test(code) ? "factures" : "";
/** Avis (?ok=) et erreur (?erreur=) : section absente = tous ; "" = ceux sans section ; sinon ceux de cette section. */
const pcFlash = (u, section) => {
  const garde = c => section === undefined || pcSectionDe(c) === section, o = u.searchParams.get("ok") || "", e = u.searchParams.get("erreur") || "";
  const ok = garde(o) && PC_AVIS[o], er = garde(e) && PC_ERREURS[e];
  return (ok ? `<p class="etat" role="status">${pcEsc(ok)}</p>` : "") + (er ? `<p class="err" role="alert">${pcEsc(er)}</p>` : "");
};
const pcTemoin = (nom, valeur, chemin, secondes) => `${nom}=${valeur}; Path=${chemin}; Max-Age=${secondes}; HttpOnly; Secure; SameSite=Lax`;

/** Page de connexion (client ou commerce). etat : "" | envoye | deconnecte | expire */
function pcPageConnexion(site, admin, { etat = "", erreur = "", valeur = "" } = {}, status = 200) {
  const base = "/p/" + site.id + (admin ? "/admin" : ""), nom = pcNom(site);
  if (etat === "envoye") return pcVue(site, "Vérifiez vos courriels", `<div class="carte"><p class="etat" role="status">Demande reçue</p><h1>Vérifiez vos courriels</h1>` +
    `<p>Si cette adresse est inscrite${admin ? " comme courriel de l'entreprise" : ` à l'espace client de ${pcEsc(nom)}`}, un lien de connexion vient d'y être envoyé. Il est valide ${PC_LIEN_MIN} minutes et ne sert qu'une fois.</p>` +
    `<p class="small mut">Rien reçu d'ici quelques minutes ? Regardez dans les courriels indésirables, puis vérifiez l'adresse${admin ? "" : ` auprès de ${pcEsc(nom)}`}.</p><a class="btn sec" href="${base}">Recommencer</a></div>`, status);
  const avis = etat === "deconnecte" ? `<p class="etat" role="status">Vous êtes déconnecté.</p>` : etat === "expire" ? `<p class="err" role="alert">Votre session est terminée : reconnectez-vous.</p>` : "";
  const champ = `<label for="pc-courriel">${admin ? "Courriel de l'entreprise" : "Votre courriel"}</label><input id="pc-courriel" type="email" name="courriel" autocomplete="email" required maxlength="160" value="${pcEsc(valeur)}"${erreur ? ' aria-invalid="true" aria-describedby="pc-erreur"' : ""}>`;
  const cle = admin ? `<details class="carte"><summary>Équipe LMS Digital</summary><form method="post" action="${base}/cle"><label for="pc-cle">Clé d'administration LMS</label>` +
    `<input id="pc-cle" type="password" name="cle" autocomplete="current-password" required maxlength="200"><button class="btn sec">Ouvrir</button></form></details>` : "";
  return pcVue(site, admin ? "Administration de l'espace client" : "Espace client", `${avis}<div class="carte"><p class="mut small">${admin ? "Administration" : "Espace client sécurisé"}</p>` +
    `<h1>${admin ? "Gérer l'espace client" : "Connexion à votre espace client"}</h1>` +
    `<p>${admin ? `Entrez le courriel de ${pcEsc(nom)} : un lien de connexion y sera envoyé.` : `Factures, documents et historique avec ${pcEsc(nom)}. Pas de mot de passe : entrez votre courriel et nous vous envoyons un lien de connexion.`}</p>` +
    (erreur ? `<p class="err" role="alert" id="pc-erreur">${pcEsc(erreur)}</p>` : "") +
    `<form method="post" action="${base}/connexion">${champ}<button class="btn">Recevoir mon lien de connexion</button></form>` +
    `<p class="small mut">Le lien est valide ${PC_LIEN_MIN} minutes. Un témoin (cookie) strictement nécessaire garde ensuite votre session ouverte ${admin ? PC_SESSION_ADMIN_JOURS : PC_SESSION_JOURS} jours sur cet appareil.</p></div>${cle}`, status);
}
const pcLienInvalide = (site, admin) => pcMessage(site, "Lien expiré", `Ce lien de connexion n'est plus valide : il a déjà servi ou il a dépassé ${PC_LIEN_MIN} minutes. Demandez-en un nouveau.`, 400,
  `<a class="btn" href="/p/${pcEsc(site.id)}${admin ? "/admin" : ""}">Recevoir un nouveau lien</a>`);

function pcFacturesHtml(factures, s, admin, site, client) {
  if (!factures.length) return `<p class="mut">Aucune facture${admin ? "" : " pour l'instant"}.</p>`;
  return `<ul class="liste">${factures.map(f => {
    const payee = f.statut === "payee";
    const tete = `<div><b>${pcEsc(f.titre)}</b><span class="pastille ${payee ? "payee" : "apayer"}">${payee ? "Payée" : "À payer"}</span><br><span class="mut small">${pcEsc(pcJourDate(f.date))} · ${pcEsc(pcArgent(f.montant))}</span></div>`;
    if (!admin) return `<li>${tete}${!payee && f.lien ? `<div class="actions"><a class="btn mini" href="${pcEsc(f.lien)}" rel="noopener noreferrer">Payer en ligne</a></div>` : ""}</li>`;
    return `<li>${tete}<details><summary>Modifier</summary>${pcFormFacture(site, s, client, f)}<form method="post" action="/p/${pcEsc(site.id)}/admin/facture/retirer">${pcCsrf(s)}` +
      `<input type="hidden" name="client" value="${pcEsc(client.id)}"><input type="hidden" name="facture" value="${pcEsc(f.id)}"><button class="btn sec">Retirer cette facture</button></form></details></li>`;
  }).join("")}</ul>`;
}
function pcFormFacture(site, s, client, f = null) {
  const k = f ? f.id : "nouvelle", id = n => `pc-${n}-${pcEsc(k)}`;
  return `<form method="post" action="/p/${pcEsc(site.id)}/admin/facture">${pcCsrf(s)}<input type="hidden" name="client" value="${pcEsc(client.id)}">${f ? `<input type="hidden" name="facture" value="${pcEsc(f.id)}">` : ""}` +
    `<label for="${id("titre")}">Titre</label><input id="${id("titre")}" name="titre" required maxlength="120" value="${pcEsc(f ? f.titre : "")}" placeholder="Ex. : Facture 2026-014 · Réfection de toiture">` +
    `<div class="deux"><div><label for="${id("date")}">Date</label><input id="${id("date")}" type="date" name="date" required value="${pcEsc(f ? f.date : new Date().toISOString().slice(0, 10))}"></div>` +
    `<div><label for="${id("montant")}">Montant (taxes incluses)</label><input id="${id("montant")}" name="montant" inputmode="decimal" required maxlength="14" value="${f ? pcEsc((f.montant / 100).toFixed(2).replace(".", ",")) : ""}" placeholder="1 234,56"></div></div>` +
    `<label for="${id("statut")}">Statut</label><select id="${id("statut")}" name="statut"><option value="a_payer"${f && f.statut === "payee" ? "" : " selected"}>À payer</option><option value="payee"${f && f.statut === "payee" ? " selected" : ""}>Payée</option></select>` +
    `<label for="${id("lien")}">Lien de paiement <span class="mut">(facultatif, https://, ex. votre lien Stripe)</span></label><input id="${id("lien")}" type="url" name="lien" maxlength="500" value="${pcEsc(f && f.lien ? f.lien : "")}" placeholder="https://buy.stripe.com/…">` +
    `<button class="btn">${f ? "Enregistrer" : "Ajouter et aviser le client"}</button></form>`;
}
function pcDocumentsHtml(docs, base, admin, site, s, client) {
  if (!docs.length) return `<p class="mut">Aucun document${admin ? "" : " pour l'instant"}.</p>`;
  return `<ul class="liste">${docs.map(d => `<li><div><b>${pcEsc(d.nom)}</b><br><span class="mut small">${PC_NOM_TYPE[d.type] || "Fichier"} · ${pcTaille(d.taille)} · déposé le ${pcEsc(pcJour(d.cree))}</span></div>` +
    `<div class="actions"><a class="btn mini sec" href="${base}/document/${pcEsc(d.id)}" download>Télécharger</a>` +
    (admin ? `<form method="post" action="/p/${pcEsc(site.id)}/admin/document/retirer">${pcCsrf(s)}<input type="hidden" name="client" value="${pcEsc(client.id)}"><input type="hidden" name="document" value="${pcEsc(d.id)}"><button class="btn mini sec">Retirer</button></form>` : "") +
    `</div></li>`).join("")}</ul>`;
}
function pcMessagesHtml(msgs, admin) {
  if (!msgs.length) return `<p class="mut">Aucun message${admin ? " du client" : " envoyé"}.</p>`;
  return `<ul class="liste">${msgs.map(m => `<li><div><span class="mut small">${pcEsc(pcJour(m.cree))}</span><p class="msg">${pcEsc(m.corps)}</p></div></li>`).join("")}</ul>`;
}
function pcHistoriqueHtml(rangs, site) {
  const maintenant = Date.now(), rdv = rangs.filter(r => r.debut), f = (rangs[0] || {}).fuseau || "America/Toronto";
  const venir = rdv.filter(r => Date.parse(r.fin || r.debut) > maintenant).reverse(), passes = rdv.filter(r => !venir.includes(r));   // annulé à venir : sous « À venir », avec la mention
  const ligne = r => `<li><div><b>${pcEsc(pcQuand(r.debut, f))}</b>${r.statut === "annule" ? '<span class="pastille annule">Annulé</span>' : ""}<br><span class="mut small">${pcEsc(r.service)}</span></div></li>`;
  return `<h3>À venir</h3>${venir.length ? `<ul class="liste">${venir.map(ligne).join("")}</ul>` : '<p class="mut">Aucun rendez-vous à venir.</p>'}` +
    `<p><a href="/r/${pcEsc(site.id)}">Prendre un rendez-vous</a></p><h3>Passés</h3>${passes.length ? `<ul class="liste">${passes.map(ligne).join("")}</ul>` : '<p class="mut">Aucun rendez-vous passé.</p>'}`;
}

/* ------------------------------------------------------------------ courriels */
const PC_PIED = "Espace client sécurisé par LMS Digital (lmsdigital.ca).";
/** Pied des courriels aux clients du commerce (LCAP : nom, adresse postale et coordonnées du commerce, LMS qui envoie pour lui, « ARRÊT »). */
const pcPiedClient = site => piedCommerce({ ...site, nom: pcNom(site) }, "son espace client", `Vous recevez ce courriel parce que vous avez un espace client chez ${pcNom(site)}.`);
const pcLignes = l => l.filter(x => x !== null && x !== undefined).join("\n");
export function pcCourrielLien(site, nom, url, origine, admin) {
  const n = pcNom(site);
  if (admin) return { objet: "Lien de connexion · Administration de l'espace client", corps: pcLignes(["Bonjour,", "",
    `Voici votre lien pour gérer l'espace client de ${n} (clients, documents, factures) :`, url, "",
    `Il est valide ${PC_LIEN_MIN} minutes et ne sert qu'une fois. Vous n'avez rien demandé ? Ignorez ce courriel.`, "", "—", PC_PIED]) };
  return { objet: `Votre lien de connexion · Espace client de ${n}`, corps: pcLignes([`Bonjour ${pcPrenom(nom)},`, "",
    `Voici votre lien pour ouvrir votre espace client de ${n} :`, url, "",
    `Il est valide ${PC_LIEN_MIN} minutes et ne sert qu'une fois. Pas de mot de passe à retenir : demandez un nouveau lien quand vous voulez à ${origine}/p/${site.id}`, "",
    "Vous n'avez rien demandé ? Ignorez ce courriel : personne ne peut entrer sans ce lien.", "", pcPiedClient(site)]) };
}
export function pcCourrielAvis(site, client, quoi, detail, origine) {
  const n = pcNom(site), doc = quoi === "document";
  return { objet: `${doc ? "Nouveau document" : "Nouvelle facture"} dans votre espace client · ${n}`, corps: pcLignes([`Bonjour ${pcPrenom(client.nom)},`, "",
    `${n} a ${doc ? "déposé un document" : "ajouté une facture"} dans votre espace client : « ${detail} ».`, "",
    `Pour ${doc ? "le" : "la"} consulter, ouvrez votre espace client : ${origine}/p/${site.id}`, "Vous recevrez un lien de connexion par courriel (aucun mot de passe).", "",
    `Une question ? Répondez à ce courriel : il ira directement à ${n}.`, "", pcPiedClient(site)]) };
}
export function pcCourrielMessage(site, client, corps, origine) {
  return { objet: `Message de ${client.nom} · Espace client`.slice(0, 200), corps: pcLignes([`${client.nom} (${client.courriel}) vous a écrit depuis l'espace client de ${pcNom(site)} :`, "",
    corps, "", `Répondez directement à ce courriel pour écrire à ${client.nom}.`, `Une copie est gardée dans l'espace client : ${origine}/p/${site.id}/admin?client=${client.id}`, "", "—", PC_PIED]) };
}
/** Réserve une place dans le plafond quotidien des courriels du portail (compteur atomique). reserve : places gardées pour les liens de connexion. */
async function pcQuota(env, reserve = 0) {
  const plafond = Math.max(1, (Number(env.PORTAIL_COURRIELS_JOUR) || PC_COURRIELS_JOUR) - reserve);
  const r = await env.DB.prepare(PC_SQL_QUOTA).bind(new Date().toISOString().slice(0, 10), plafond).run();
  return !!(r && r.meta && r.meta.changes);
}
/** Lien de connexion (20 minutes) : jamais différé. Avant d'accepter la demande, on vérifie qu'il peut partir (portail et plafond commun). */
async function pcLienPossible(env) {
  if (!env.ZEPTO_TOKEN) return true;
  const q = await env.DB.prepare(PC_SQL_QUOTA_LIRE).bind(new Date().toISOString().slice(0, 10)).first();
  return (q ? Number(q.n) || 0 : 0) < Math.max(1, Number(env.PORTAIL_COURRIELS_JOUR) || PC_COURRIELS_JOUR) && await envoisPossible(env, "critique");
}
async function pcEnvoyer(env, o, msg, reserve = 0) {
  if (!env.ZEPTO_TOKEN) return { saute: true };
  if (!(await pcQuota(env, reserve))) { console.log("Portail client : plafond quotidien de courriels atteint, envoi sauté :", msg.objet); return { plafond: true }; }
  return o.envoyerCourriel(env, msg);
}

/* ------------------------------------------------------------------ requêtes */
function pcTemoinDe(req, nom) {
  for (const p of (req.headers.get("Cookie") || "").split(/;\s*/)) { const i = p.indexOf("="); if (i > 0 && p.slice(0, i) === nom) return p.slice(i + 1); }
  return "";
}
const pcMemeOrigine = req => (req.headers.get("Origin") || "") === new URL(req.url).origin;
/** Lit le corps sans jamais dépasser max octets (même sans Content-Length) ; null si c'est trop. */
async function pcLireBorne(req, max) {
  if (!req.body) return new Uint8Array(0);
  const lecteur = req.body.getReader(), parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    n += value.length;
    if (n > max) { lecteur.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let i = 0; for (const x of parts) { out.set(x, i); i += x.length; }
  return out;
}
/** Corps d'un POST : JSON, formulaire classique ou multipart (fichiers). { o } (null si illisible) ou { trop: true }. */
async function pcCorps(req, max) {
  if (Number(req.headers.get("Content-Length") || 0) > max) return { trop: true };
  const buf = await pcLireBorne(req, max);
  if (!buf) return { trop: true };
  const ct = req.headers.get("Content-Type") || "";
  try {
    if (/^application\/json/i.test(ct)) { const o = JSON.parse(new TextDecoder().decode(buf)); return { o: o && typeof o === "object" && !Array.isArray(o) ? o : null }; }
    if (/^multipart\/form-data/i.test(ct)) { const fd = await new Response(buf, { headers: { "Content-Type": ct } }).formData(), o = {}; for (const [k, v] of fd) if (!(k in o)) o[k] = v; return { o }; }
    return { o: Object.fromEntries(new URLSearchParams(new TextDecoder().decode(buf))) };
  } catch { return { o: null }; }
}
/** Session du client final (admin = false) ou du commerce (admin = true) : vérifie le site ET le client, à chaque requête. */
async function pcSession(req, env, o, site, admin) {
  const jeton = pcTemoinDe(req, admin ? PC_TEMOIN_ADMIN : PC_TEMOIN);
  if (!PC_JETON.test(jeton)) return null;
  const h = await o.hacher(jeton, "portail-session");
  const r = await env.DB.prepare(admin ? PC_SQL_SESSION_ADMIN : PC_SQL_SESSION).bind(h, site.id, pcIso(Date.now())).first();
  return r ? { ...r, h, csrf: await o.hacher(jeton, "portail-csrf") } : null;
}
async function pcClientDuSite(env, site, id, actif = true) {
  if (typeof id !== "string" || !PC_ID.test(id)) return null;
  const c = await env.DB.prepare(PC_SQL_CLIENT).bind(id, site.id).first();
  return c && (!actif || !c.retire) ? c : null;
}

/** Demande de lien magique : réponse identique que le courriel soit inscrit ou non ; le travail se fait après la réponse. */
async function pcDemanderLien(req, env, ctx, o, site, admin) {
  if (!pcMemeOrigine(req)) return pcMessage(site, "Demande refusée", "Cette page n'est pas autorisée à envoyer ce formulaire.", 403);
  const { o: b } = await pcCorps(req, 4096);
  const courriel = pcT(b && typeof b.courriel === "string" ? b.courriel : "", 160).toLowerCase();
  if (!PC_COURRIEL.test(courriel)) return pcPageConnexion(site, admin, { erreur: "Ce courriel n'est pas valide.", valeur: courriel }, 400);
  const maintenant = Date.now(), ipHash = await o.hacher(fiIp(req), env.SEL_IP);
  const cle = await o.hacher(site.id + "|" + (admin ? "admin|" : "client|") + courriel, "portail-demande");
  const lim = await env.DB.prepare(PC_SQL_LIMITES).bind(ipHash, pcIso(maintenant - 3600e3), cle, pcIso(maintenant - 15 * 60e3)).first() || {};
  if (lim.par_ip >= PC_LIENS_IP_HEURE) return pcMessage(site, "Trop de demandes", `Trop de demandes de lien depuis cet appareil. Réessayez dans une heure, ou communiquez directement avec ${pcNom(site)}.`, 429);
  // Plafond de courriels du jour atteint : erreur claire (même réponse que le courriel soit inscrit ou non), jamais de lien différé.
  if (!(await pcLienPossible(env))) return pcPageConnexion(site, admin, { erreur: `Nous ne pouvons pas envoyer de lien de connexion pour le moment : la limite quotidienne de courriels est atteinte. Réessayez demain${admin ? "" : `, ou communiquez directement avec ${pcNom(site)}`}.`, valeur: courriel }, 503);
  await env.DB.prepare(PC_SQL_NOTER).bind(site.id, cle, ipHash, pcIso(maintenant)).run();
  // Au-delà de 3 liens en 15 minutes pour ce courriel : même réponse, rien n'est envoyé (les liens précédents sont déjà partis).
  if ((lim.par_cle || 0) < PC_LIENS_COURRIEL) ctx.waitUntil(pcEnvoyerLien(env, o, site, courriel, admin, new URL(req.url).origin).catch(e => console.log("Portail " + site.id + " : lien :", e && e.message)));
  return pcPageConnexion(site, admin, { etat: "envoye" });
}
async function pcEnvoyerLien(env, o, site, courriel, admin, origine) {
  let client = null;
  if (admin) { if (courriel !== String(site.courriel || "").toLowerCase()) return { inconnu: true }; }
  else { client = await env.DB.prepare(PC_SQL_CLIENT_COURRIEL).bind(site.id, courriel).first(); if (!client || client.retire) return { inconnu: true }; }
  const jeton = pcHex(32);
  await env.DB.prepare(PC_SQL_LIEN_CREER).bind(await o.hacher(jeton, "portail-lien"), site.id, client ? client.id : null, admin ? 1 : 0, pcIso(Date.now() + PC_LIEN_MIN * 60e3)).run();
  const url = origine + "/p/" + site.id + (admin ? "/admin" : "") + "/connexion/" + jeton;
  const c = pcCourrielLien(site, client ? client.nom : "", url, origine, admin);
  // Lien du client : essentiel (desabo.js › DSB_TYPES), il vient de le demander ; il part toujours, avec le lien « Se désabonner » du commerce.
  // Lien du commerce (admin) : courriel de LMS à son client, pied et désabonnement de LMS.
  return pcEnvoyer(env, o, { a: courriel, nom: client ? client.nom : pcNom(site), objet: c.objet, corps: c.corps, priorite: "critique", differer: false,
    ...(admin ? {} : { repondreA: site.courriel, repondreNom: pcNom(site), desabo: { site: site.id, type: "portail_lien" } }) });
}
/** Lien magique : GET montre un bouton (les antivirus ouvrent les liens), POST consomme le lien et ouvre la session. */
async function pcConsommerLien(req, env, o, site, jeton, admin) {
  if (!PC_JETON.test(jeton)) return pcLienInvalide(site, admin);
  const h = await o.hacher(jeton, "portail-lien"), maintenant = Date.now();
  const l = await env.DB.prepare(PC_SQL_LIEN).bind(h, site.id, admin ? 1 : 0).first();
  if (!l || l.utilise || Date.parse(l.expire) <= maintenant) return pcLienInvalide(site, admin);
  const chemin = "/p/" + site.id + (admin ? "/admin" : "");
  if (req.method !== "POST") return pcVue(site, "Connexion", `<div class="carte"><h1>${admin ? "Gérer l'espace client" : "Votre espace client"}</h1><p>Appuyez sur le bouton pour vous connecter sur cet appareil.</p>` +
    `<form method="post" action="${pcEsc(chemin)}/connexion/${jeton}"><button class="btn">Me connecter</button></form></div>`);
  if (!pcMemeOrigine(req)) return pcMessage(site, "Connexion refusée", "Ouvrez le lien reçu par courriel et appuyez sur « Me connecter ».", 403);
  const u = await env.DB.prepare(PC_SQL_LIEN_PRIS).bind(pcIso(maintenant), h, site.id, admin ? 1 : 0).run();
  if (!u || !u.meta || !u.meta.changes) return pcLienInvalide(site, admin);
  if (!admin && !(await pcClientDuSite(env, site, l.client_id))) return pcLienInvalide(site, admin);
  const s = pcHex(32), jours = admin ? PC_SESSION_ADMIN_JOURS : PC_SESSION_JOURS;
  await env.DB.prepare(PC_SQL_SESSION_CREER).bind(await o.hacher(s, "portail-session"), site.id, admin ? null : l.client_id, admin ? 1 : 0, pcIso(maintenant + jours * 864e5), pcIso(maintenant)).run();
  return pcRedir(admin ? chemin : chemin + "/espace", [pcTemoin(admin ? PC_TEMOIN_ADMIN : PC_TEMOIN, s, chemin, jours * 86400)]);
}
async function pcOuvrirSessionAdmin(env, o, site) {
  const s = pcHex(32), maintenant = Date.now(), chemin = "/p/" + site.id + "/admin";
  await env.DB.prepare(PC_SQL_SESSION_CREER).bind(await o.hacher(s, "portail-session"), site.id, null, 1, pcIso(maintenant + PC_SESSION_ADMIN_JOURS * 864e5), pcIso(maintenant)).run();
  return pcRedir(chemin, [pcTemoin(PC_TEMOIN_ADMIN, s, chemin, PC_SESSION_ADMIN_JOURS * 86400)]);
}
/** Clé ADMIN_KEY entrée dans la page (équipe LMS) : 5 essais par heure et par IP. */
async function pcCleAdmin(req, env, o, site) {
  if (!pcMemeOrigine(req)) return pcMessage(site, "Demande refusée", "Cette page n'est pas autorisée à envoyer ce formulaire.", 403);
  const maintenant = Date.now(), ipHash = await o.hacher(fiIp(req), env.SEL_IP);
  const { n } = (await env.DB.prepare(PC_SQL_ESSAIS_CLE).bind(ipHash, pcIso(maintenant - 3600e3)).first()) || { n: 0 };
  if (n >= PC_ESSAIS_CLE) return pcMessage(site, "Trop d'essais", "Trop d'essais depuis cet appareil. Réessayez dans une heure.", 429);
  const { o: b } = await pcCorps(req, 4096);
  const cle = b && typeof b.cle === "string" ? b.cle.trim().slice(0, 200) : "";
  if (cle && await o.autorise(new Request(req.url, { headers: { Authorization: "Bearer " + cle } }), env)) return pcOuvrirSessionAdmin(env, o, site);
  await env.DB.prepare(PC_SQL_NOTER).bind(site.id, "admin-cle", ipHash, pcIso(maintenant)).run();
  return pcPageConnexion(site, true, { erreur: "Clé invalide." }, 401);
}
async function pcDeconnexion(req, env, o, site, admin) {
  const s = await pcSession(req, env, o, site, admin), chemin = "/p/" + site.id + (admin ? "/admin" : "");
  if (s) {
    if (!pcMemeOrigine(req)) return pcMessage(site, "Demande refusée", "Formulaire refusé : rechargez la page et réessayez.", 403);
    const { o: b } = await pcCorps(req, 4096);
    if (!b || b._csrf !== s.csrf) return pcMessage(site, "Formulaire expiré", "Rechargez la page et réessayez.", 403);
    await env.DB.prepare(PC_SQL_SESSION_FIN).bind(s.h, site.id).run();
  }
  return pcRedir(chemin + "?deconnecte=1", [pcTemoin(admin ? PC_TEMOIN_ADMIN : PC_TEMOIN, "", chemin, 0)]);
}

/** Téléchargement : clientId pour le client final (seulement ses documents), null pour le commerce (documents de son site). */
async function pcTelecharger(env, site, docId, clientId) {
  const d = PC_ID.test(docId) ? await env.DB.prepare(clientId ? PC_SQL_DOC_CLIENT : PC_SQL_DOC_SITE).bind(...(clientId ? [docId, site.id, clientId] : [docId, site.id])).first() : null;
  if (!d) return pcMessage(site, "Document introuvable", "Ce document n'existe pas ou n'est plus disponible.", 404);
  const { results } = await env.DB.prepare(PC_SQL_MORCEAUX).bind(d.id).all();
  const octets = pcDeBase64((results || []).map(x => x.contenu).join(""));
  if (!octets || octets.length !== d.taille) return pcMessage(site, "Document illisible", "Ce document ne peut pas être lu. Écrivez à l'entreprise.", 500);
  return new Response(octets, { headers: { ...PC_ENTETES, "Cache-Control": "private, no-store", "Content-Type": d.type, "Content-Length": String(octets.length),
    "Content-Disposition": pcDisposition(d.nom), "Content-Security-Policy": "default-src 'none'; sandbox" } });
}

/* ------------------------------------------------------------------ espace du client final */
async function pcEspace(req, env, o, site, s) {
  const [docs, factures, msgs, hist] = await pcLire(env, [
    env.DB.prepare(PC_SQL_DOCS).bind(site.id, s.client_id), env.DB.prepare(PC_SQL_FACTURES).bind(site.id, s.client_id),
    env.DB.prepare(PC_SQL_MESSAGES).bind(site.id, s.client_id), env.DB.prepare(PC_SQL_HISTORIQUE).bind(site.id, s.courriel)]);
  const base = "/p/" + site.id, avecRdv = hist.length > 0 && Number(hist[0].actif) === 1, nom = pcNom(site), u = new URL(req.url);
  const aPayer = factures.filter(f => f.statut !== "payee").reduce((t, f) => t + f.montant, 0);
  const nav = [["documents", "Documents"], ["factures", "Factures"], ...(avecRdv ? [["historique", "Historique"]] : []), ["messages", "Messages"]];
  return pcVue(site, "Votre espace client", `<div class="barre"><div><p class="mut small">Espace client</p><h1>Bonjour ${pcEsc(pcPrenom(s.nom))}</h1><p class="mut small">Connecté : ${pcEsc(s.courriel)}</p></div>` +
    `<form method="post" action="${base}/deconnexion">${pcCsrf(s)}<button class="btn sec">Déconnexion</button></form></div>${pcFlash(u, "")}` +
    `<nav aria-label="Sections de l'espace client"><ul>${nav.map(([a, t]) => `<li><a href="#${a}">${t}</a></li>`).join("")}</ul></nav>` +
    `<section class="carte" id="documents" aria-labelledby="pc-h-docs"><h2 id="pc-h-docs">Documents</h2>${pcDocumentsHtml(docs, base, false)}</section>` +
    `<section class="carte" id="factures" aria-labelledby="pc-h-fact"><h2 id="pc-h-fact">Factures</h2>${aPayer ? `<p class="total">À payer : ${pcEsc(pcArgent(aPayer))}</p>` : ""}${pcFacturesHtml(factures, s, false)}` +
    `${factures.some(f => f.lien && f.statut !== "payee") ? `<p class="small mut">Le paiement en ligne se fait sur la page de paiement de ${pcEsc(nom)}.</p>` : ""}</section>` +
    (avecRdv ? `<section class="carte" id="historique" aria-labelledby="pc-h-hist"><h2 id="pc-h-hist">Historique des rendez-vous</h2>${pcHistoriqueHtml(hist, site)}</section>` : "") +
    `<section class="carte" id="messages" aria-labelledby="pc-h-msg"><h2 id="pc-h-msg">Écrire à ${pcEsc(nom)}</h2>${pcFlash(u, "messages")}<form method="post" action="${base}/message">${pcCsrf(s)}` +
    `<label for="pc-message">Votre message</label><textarea id="pc-message" name="message" required maxlength="4000"></textarea><button class="btn">Envoyer</button></form>` +
    `<p class="small mut">La réponse arrivera à ${pcEsc(s.courriel)}.</p><h3>Messages envoyés</h3>${pcMessagesHtml(msgs, false)}</section>` +
    `<p class="small mut">Vos renseignements servent seulement à votre relation avec ${pcEsc(nom)}. Ils sont conservés par LMS Digital, son fournisseur, et effacés 30 jours après la fin de votre accès à l'espace client.</p>`);
}
async function pcEcrireMessage(req, env, ctx, o, site, s) {
  const base = "/p/" + site.id + "/espace";
  const { o: b } = await pcCorps(req, 16384);
  if (!b || b._csrf !== s.csrf) return pcMessage(site, "Formulaire expiré", "Rechargez la page et réessayez.", 403);
  const corps = pcT(b.message, 4000);
  if (!corps) return pcRedir(base + "?erreur=message-vide#messages");
  const maintenant = Date.now();
  const lim = (await env.DB.prepare(PC_SQL_MESSAGE_LIMITES).bind(site.id, s.client_id, pcIso(maintenant - 3600e3), pcIso(maintenant - 864e5)).first()) || {};
  if (lim.heure >= PC_MESSAGES_HEURE || lim.jour >= PC_MESSAGES_JOUR) return pcRedir(base + "?erreur=messages-trop#messages");
  const id = pcId("m");
  await env.DB.prepare(PC_SQL_MESSAGE_CREER).bind(id, site.id, s.client_id, corps, pcIso(maintenant)).run();
  const c = pcCourrielMessage(site, { id: s.client_id, nom: s.nom, courriel: s.courriel }, corps, new URL(req.url).origin);
  ctx.waitUntil(pcEnvoyer(env, o, { a: site.courriel, nom: pcNom(site), objet: c.objet, corps: c.corps, repondreA: s.courriel, repondreNom: s.nom, priorite: "normal" }, PC_RESERVE_MESSAGES)
    .then(r => (r && r.ok ? env.DB.prepare(PC_SQL_MESSAGE_ENVOYE).bind(id).run() : null))
    .catch(e => console.log("Portail " + site.id + " : message :", e && e.message)));
  return pcRedir(base + "?ok=message-envoye#messages");
}

/* ------------------------------------------------------------------ administration par le commerce */
/** Avis au client (document ou facture ajouté) : au plus un aux 10 minutes par client, sous le plafond quotidien. */
async function pcAviser(env, o, site, client, quoi, detail, origine) {
  const maintenant = Date.now();
  const u = await env.DB.prepare(PC_SQL_AVIS).bind(pcIso(maintenant), client.id, site.id, pcIso(maintenant - PC_AVIS_MIN * 60e3)).run();
  if (!u || !u.meta || !u.meta.changes) return { groupe: true };
  const c = pcCourrielAvis(site, client, quoi, detail, origine);
  // Non essentiel (desabo.js › DSB_TYPES) : jamais envoyé à une personne désabonnée de ce commerce (une lecture D1, dans envoyerCourriel).
  return pcEnvoyer(env, o, { a: client.courriel, nom: client.nom, objet: c.objet, corps: c.corps, repondreA: site.courriel, repondreNom: pcNom(site), priorite: "normal",
    desabo: { site: site.id, type: "portail_avis" } }, PC_RESERVE_AVIS);
}
const pcNon = (code, status = 400) => ({ ok: false, code, status });

async function pcAjouterClient(env, site, b) {
  const nom = pcLigne(typeof b.nom === "string" ? b.nom : "", 120), courriel = pcT(typeof b.courriel === "string" ? b.courriel : "", 160).toLowerCase();
  if (!nom) return pcNon("client-nom");
  if (!PC_COURRIEL.test(courriel)) return pcNon("client-courriel");
  const ex = await env.DB.prepare(PC_SQL_CLIENT_COURRIEL).bind(site.id, courriel).first();
  if (ex && !ex.retire) return pcNon("client-existe", 409);
  if (ex) {
    await env.DB.prepare(PC_SQL_CLIENT_RETABLIR).bind(nom, ex.id, site.id).run();
    return { ok: true, code: "client-retabli", client: { id: ex.id, nom, courriel } };
  }
  const { n } = (await env.DB.prepare(PC_SQL_NB_CLIENTS).bind(site.id).first()) || { n: 0 };
  if (n >= PC_MAX_CLIENTS) return pcNon("clients-plein", 409);
  const id = pcId("c");
  try { await env.DB.prepare(PC_SQL_CLIENT_CREER).bind(id, site.id, nom, courriel, pcIso(Date.now())).run(); }
  catch (e) { if (/UNIQUE/i.test(String(e && e.message))) return pcNon("client-existe", 409); throw e; }
  return { ok: true, code: "client-ajoute", client: { id, nom, courriel } };
}
async function pcRetirerClient(env, site, b) {
  const c = await pcClientDuSite(env, site, b.client);
  if (!c) return pcNon("client-introuvable", 404);
  if (!b.confirme || b.confirme === "0" || b.confirme === "false") return { ...pcNon("confirmer"), client: c };
  await pcEcrire(env, [env.DB.prepare(PC_SQL_CLIENT_RETIRER).bind(pcIso(Date.now()), c.id, site.id),
    env.DB.prepare(PC_SQL_SESSIONS_CLIENT_FIN).bind(c.id, site.id), env.DB.prepare(PC_SQL_LIENS_CLIENT_FIN).bind(c.id, site.id)]);
  return { ok: true, code: "client-retire" };
}
async function pcAjouterDocument(env, ctx, o, site, b, origine) {
  const c = await pcClientDuSite(env, site, b.client);
  if (!c) return pcNon("client-introuvable", 404);
  let octets = null, nom = "", b64 = "";
  if (b.fichier && typeof b.fichier === "object" && typeof b.fichier.arrayBuffer === "function") { octets = new Uint8Array(await b.fichier.arrayBuffer()); nom = typeof b.nom === "string" && b.nom.trim() ? b.nom : b.fichier.name; }
  else if (typeof b.contenu === "string") { b64 = b.contenu.replace(/\s+/g, ""); octets = b64 ? pcDeBase64(b64) : null; nom = typeof b.nom === "string" ? b.nom : ""; if (b64 && !octets) return { ...pcNon("fichier-type", 415), client: c }; }
  if (!octets || !octets.length) return { ...pcNon("fichier-vide"), client: c };
  if (octets.length > PC_MAX_FICHIER) return { ...pcNon("fichier-taille", 413), client: c };
  const type = pcTypeReel(octets);
  if (!type) return { ...pcNon("fichier-type", 415), client: c };
  const u = (await env.DB.prepare(PC_SQL_USAGE).bind(site.id, c.id).first()) || { n: 0, client: 0, total: 0 };
  if (u.n >= PC_MAX_DOCUMENTS) return { ...pcNon("documents-plein", 409), client: c };
  if (u.client + octets.length > PC_MAX_CLIENT) return { ...pcNon("client-plein", 413), client: c };
  if (u.total + octets.length > (Number(env.PORTAIL_MAX_MO) || PC_MAX_TOTAL_MO) * 1024 * 1024) return { ...pcNon("stockage-plein", 507), client: c };
  const contenu = b64 || pcVersBase64(octets), id = pcId("d"), n = Math.max(1, Math.ceil(contenu.length / PC_MORCEAU)), propre = pcNomFichier(nom, type);
  const q = [env.DB.prepare(PC_SQL_DOC_CREER).bind(id, site.id, c.id, propre, type, octets.length, n, pcIso(Date.now()))];
  for (let i = 0; i < n; i++) q.push(env.DB.prepare(PC_SQL_MORCEAU_CREER).bind(id, i, contenu.slice(i * PC_MORCEAU, (i + 1) * PC_MORCEAU)));
  await pcEcrire(env, q);                                    // un seul lot : le document et ses morceaux ensemble
  ctx.waitUntil(pcAviser(env, o, site, c, "document", propre, origine).catch(e => console.log("Portail " + site.id + " : avis :", e && e.message)));
  return { ok: true, code: "document-ajoute", client: c, document: { id, nom: propre, type, taille: octets.length } };
}
async function pcRetirerDocument(env, site, b) {
  const d = typeof b.document === "string" && PC_ID.test(b.document) ? await env.DB.prepare(PC_SQL_DOC_SITE).bind(b.document, site.id).first() : null;
  if (!d) return pcNon("document-introuvable", 404);
  await pcEcrire(env, [env.DB.prepare(PC_SQL_MORCEAUX_FIN).bind(d.id), env.DB.prepare(PC_SQL_DOC_FIN).bind(d.id, site.id)]);
  return { ok: true, code: "document-retire", client: { id: d.client_id } };
}
/** Champs d'une facture (ajout ou modification). */
export function pcChampsFacture(b) {
  const titre = pcLigne(typeof b.titre === "string" ? b.titre : "", 120);
  if (!titre) return { code: "facture-titre" };
  const date = b.date == null || b.date === "" ? new Date().toISOString().slice(0, 10) : String(b.date);
  if (!pcDateValide(date)) return { code: "facture-date" };
  const montant = pcMontant(b.montant);
  if (montant === null) return { code: "facture-montant" };
  const statut = b.statut == null || b.statut === "" ? "a_payer" : b.statut;
  if (statut !== "a_payer" && statut !== "payee") return { code: "facture-statut" };
  const { lien, erreur } = pcLienPaiement(b.lien);
  if (erreur) return { code: "facture-lien" };
  return { facture: { titre, date, montant, statut, lien } };
}
async function pcEnregistrerFacture(env, ctx, o, site, b, origine) {
  const c = await pcClientDuSite(env, site, b.client);
  if (!c) return pcNon("client-introuvable", 404);
  const { facture: f, code } = pcChampsFacture(b);
  if (code) return { ...pcNon(code), client: c };
  const maintenant = pcIso(Date.now());
  if (b.facture != null && b.facture !== "") {
    const id = String(b.facture);
    const u = PC_ID.test(id) ? await env.DB.prepare(PC_SQL_FACTURE_MAJ).bind(f.titre, f.date, f.montant, f.statut, f.lien, maintenant, id, site.id, c.id).run() : null;
    if (!u || !u.meta || !u.meta.changes) return { ...pcNon("facture-introuvable", 404), client: c };
    return { ok: true, code: "facture-modifiee", client: c, facture: { id, ...f } };
  }
  const { n } = (await env.DB.prepare(PC_SQL_NB_FACTURES).bind(site.id, c.id).first()) || { n: 0 };
  if (n >= PC_MAX_FACTURES) return { ...pcNon("factures-plein", 409), client: c };
  const id = pcId("f");
  await env.DB.prepare(PC_SQL_FACTURE_CREER).bind(id, site.id, c.id, f.titre, f.date, f.montant, f.statut, f.lien, maintenant).run();
  ctx.waitUntil(pcAviser(env, o, site, c, "facture", f.titre + " · " + pcArgent(f.montant) + (f.statut === "payee" ? " · payée" : " · à payer"), origine)
    .catch(e => console.log("Portail " + site.id + " : avis :", e && e.message)));
  return { ok: true, code: "facture-ajoutee", client: c, facture: { id, ...f } };
}
async function pcRetirerFacture(env, site, b) {
  const c = await pcClientDuSite(env, site, b.client);
  if (!c) return pcNon("client-introuvable", 404);
  const id = typeof b.facture === "string" ? b.facture : "";
  const u = PC_ID.test(id) ? await env.DB.prepare(PC_SQL_FACTURE_FIN).bind(id, site.id, c.id).run() : null;
  if (!u || !u.meta || !u.meta.changes) return { ...pcNon("facture-introuvable", 404), client: c };
  return { ok: true, code: "facture-retiree", client: c };
}

async function pcAdminPage(req, env, o, site, s, bearer) {
  const u = new URL(req.url), voulu = u.searchParams.get("client"), base = "/p/" + site.id, origine = u.origin;
  if (voulu) {
    const c = await pcClientDuSite(env, site, voulu, false);
    if (!c) return bearer ? pcJson({ ok: false, erreur: PC_ERREURS["client-introuvable"] }, 404) : pcRedir(base + "/admin?erreur=client-introuvable");
    const [docs, factures, msgs] = await pcLire(env, [env.DB.prepare(PC_SQL_DOCS).bind(site.id, c.id), env.DB.prepare(PC_SQL_FACTURES).bind(site.id, c.id), env.DB.prepare(PC_SQL_MESSAGES).bind(site.id, c.id)]);
    if (bearer) return pcJson({ ok: true, client: c, documents: docs, factures, messages: msgs });
    const utilise = docs.reduce((t, d) => t + d.taille, 0);
    if (c.retire) return pcVue(site, c.nom, `<p><a href="${base}/admin">← Tous les clients</a></p>` + pcCarte(c.nom + " (retiré)",
      `Ce client ne peut plus se connecter. Ses données seront effacées le ${pcJour(pcIso(Date.parse(c.retire) + PC_RETRAIT_JOURS * 864e5))}. Pour le rétablir, ajoutez-le de nouveau avec le même courriel.`));
    return pcVue(site, c.nom, `<p><a href="${base}/admin">← Tous les clients</a></p><div class="barre"><div><h1>${pcEsc(c.nom)}</h1><p class="mut">${pcEsc(c.courriel)} · inscrit le ${pcEsc(pcJour(c.cree))}</p></div></div>${pcFlash(u, "")}` +
      `<section class="carte" id="documents"><h2>Documents</h2>${pcFlash(u, "documents")}${pcDocumentsHtml(docs, base + "/admin", true, site, s, c)}` +
      `<form method="post" action="${base}/admin/document" enctype="multipart/form-data">${pcCsrf(s)}<input type="hidden" name="client" value="${pcEsc(c.id)}">` +
      `<label for="pc-fichier">Déposer un document (PDF, JPG, PNG ou WebP, 2 Mo au plus)</label><input id="pc-fichier" type="file" name="fichier" required accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp">` +
      `<button class="btn">Déposer et aviser le client</button></form><p class="small mut">${pcTaille(utilise)} utilisés sur 20 Mo.</p></section>` +
      `<section class="carte" id="factures"><h2>Factures</h2>${pcFlash(u, "factures")}${pcFacturesHtml(factures, s, true, site, c)}<details><summary>Ajouter une facture</summary>${pcFormFacture(site, s, c)}</details>` +
      `<p class="small mut">Le paiement se fait par votre propre lien (Stripe ou autre) : LMS Digital ne touche jamais à l'argent de vos clients.</p></section>` +
      `<section class="carte" id="messages"><h2>Messages du client</h2>${pcMessagesHtml(msgs, true)}<p class="small mut">Chaque message vous arrive aussi par courriel : répondez directement au courriel.</p></section>` +
      `<section class="carte"><h2>Retirer ce client</h2><p>Il ne pourra plus se connecter. Ses documents, factures et messages sont effacés ${PC_RETRAIT_JOURS} jours plus tard ; d'ici là, l'ajouter de nouveau avec le même courriel les rétablit.</p>` +
      `<form method="post" action="${base}/admin/client/retirer">${pcCsrf(s)}<input type="hidden" name="client" value="${pcEsc(c.id)}"><label class="case"><input type="checkbox" name="confirme" value="1" required> Je confirme le retrait de ${pcEsc(c.nom)}</label>` +
      `<button class="btn danger">Retirer ce client</button></form></section>`);
  }
  const clients = (await env.DB.prepare(PC_SQL_CLIENTS).bind(site.id).all()).results || [];
  const actifs = clients.filter(c => !c.retire), retires = clients.filter(c => c.retire);
  if (bearer) return pcJson({ ok: true, site: { id: site.id, nom: pcNom(site), lien: origine + base, admin: origine + base + "/admin" }, clients });
  const pl = (n, m) => n + " " + m + (n > 1 ? "s" : "");
  return pcVue(site, "Administration de l'espace client", `<div class="barre"><div><p class="mut small">Administration</p><h1>Espace client de ${pcEsc(pcNom(site))}</h1></div>` +
    `<form method="post" action="${base}/admin/deconnexion">${pcCsrf(s)}<button class="btn sec">Déconnexion</button></form></div>${pcFlash(u)}` +
    `<section class="carte"><h2>Ajouter un client</h2><form method="post" action="${base}/admin/client" data-tiers>${pcCsrf(s)}<div class="deux"><div><label for="pc-nom">Nom</label><input id="pc-nom" name="nom" required maxlength="120" autocomplete="off"></div>` +
    `<div><label for="pc-cour">Courriel</label><input id="pc-cour" type="email" name="courriel" required maxlength="160" autocomplete="off"></div></div><button class="btn">Ajouter</button></form></section>` +
    `<section class="carte"><h2>Clients (${actifs.length})</h2>${actifs.length ? `<ul class="liste">${actifs.map(c => `<li><div><b>${pcEsc(c.nom)}</b><br><span class="mut small">${pcEsc(c.courriel)} · ${pl(c.documents, "document")}` +
    `${c.a_payer ? " · " + pl(c.a_payer, "facture") + " à payer" : ""}${c.messages ? " · " + pl(c.messages, "message") : ""}</span></div><a class="btn mini sec" href="${base}/admin?client=${pcEsc(c.id)}">Gérer</a></li>`).join("")}</ul>` : '<p class="mut">Aucun client pour l\'instant. Ajoutez-en un ci-dessus.</p>'}</section>` +
    `<section class="carte"><h2>Lien à donner à vos clients</h2><p><a href="${base}">${pcEsc(origine + base)}</a></p><p class="small mut">À mettre dans le menu de votre site (« Espace client »). Vos clients s'y connectent avec leur courriel, sans mot de passe.</p></section>` +
    (retires.length ? `<section class="carte"><h2>Clients retirés</h2><ul class="liste">${retires.map(c => `<li><div><b>${pcEsc(c.nom)}</b><br><span class="mut small">${pcEsc(c.courriel)} · données effacées le ${pcEsc(pcJour(pcIso(Date.parse(c.retire) + PC_RETRAIT_JOURS * 864e5)))}</span></div></li>`).join("")}</ul></section>` : ""));
}
const PC_ACTIONS = { "client": pcAjouterClient, "client/retirer": pcRetirerClient, "document/retirer": pcRetirerDocument, "facture/retirer": pcRetirerFacture };
async function pcAdminAction(req, env, ctx, o, site, action, auth) {
  const origine = new URL(req.url).origin, base = "/p/" + site.id + "/admin";
  if (!auth.bearer && !pcMemeOrigine(req)) return pcMessage(site, "Demande refusée", "Formulaire refusé : rechargez la page et réessayez.", 403);
  const { o: b, trop } = await pcCorps(req, action === "document" ? 3 * 1024 * 1024 + 65536 : 32768);
  let r;
  if (trop) r = pcNon("fichier-taille", 413);
  else if (!b) r = pcNon("formulaire");
  else if (!auth.bearer && b._csrf !== auth.csrf) return pcMessage(site, "Formulaire expiré", "Rechargez la page et réessayez.", 403);
  else if (action === "document") r = await pcAjouterDocument(env, ctx, o, site, b, origine);
  else if (action === "facture") r = await pcEnregistrerFacture(env, ctx, o, site, b, origine);
  else r = await PC_ACTIONS[action](env, site, b);
  if (auth.bearer) { const { code, status, ...reste } = r; return pcJson(r.ok ? { ...reste, message: PC_AVIS[code] } : { ok: false, erreur: PC_ERREURS[code] || "Erreur.", code }, r.ok ? 200 : status || 400); }
  const ici = r.client && r.client.id && r.code !== "client-retire" ? "?client=" + encodeURIComponent(r.client.id) + "&" : "?";
  const ancre = action.startsWith("document") ? "#documents" : action.startsWith("facture") ? "#factures" : "";
  return pcRedir(base + ici + (r.ok ? "ok=" : "erreur=") + r.code + ancre);
}

/* ------------------------------------------------------------------ activation par LMS (/admin/portail) */
async function pcAdminLms(req, env, o) {
  if (!(await o.autorise(req, env))) return pcJson({ ok: false, erreur: "Clé invalide." }, 401);
  await o.assurerTables(env);
  const origine = new URL(req.url).origin;
  if (req.method === "POST") {
    let b; try { b = await req.json(); } catch { b = null; }
    const { reglages: g, erreur } = pcValiderReglages(b);
    if (erreur) return pcJson({ ok: false, erreur }, 400);
    const s = await env.DB.prepare("SELECT id, nom, adresse FROM sites WHERE id = ?1").bind(g.site_id).first();
    if (!s) return pcJson({ ok: false, erreur: "Site introuvable : créez d'abord sa fiche (POST /admin/sites)." }, 404);
    // LCAP : les courriels aux clients du commerce donnent son adresse postale ; pas d'activation sans elle.
    if (g.actif && !s.adresse) return pcJson({ ok: false, erreur: "Adresse postale du commerce manquante : ajoutez-la à la fiche du site (POST /admin/sites, champ adresse, avec le code postal). Elle paraît au bas des courriels envoyés à ses clients (Loi canadienne anti-pourriel)." }, 400);
    await env.DB.prepare(PC_SQL_REGLER).bind(g.site_id, g.actif, g.nom_affiche, g.couleur, pcIso(Date.now()), g.nom_change, g.couleur_change).run();
    return pcJson({ ok: true, site_id: g.site_id, actif: !!g.actif, lien: origine + "/p/" + g.site_id, admin: origine + "/p/" + g.site_id + "/admin" });
  }
  const { results } = await env.DB.prepare(PC_SQL_LISTE_LMS).all();
  const q = await env.DB.prepare(PC_SQL_QUOTA_LIRE).bind(new Date().toISOString().slice(0, 10)).first();
  const sites = (results || []).map(x => ({ id: x.id, nom: x.nom, courriel: x.courriel, site_actif: !!Number(x.site_actif), portail: x.actif == null ? null : {
    actif: !!Number(x.actif), nom_affiche: x.nom_affiche || null, couleur: x.couleur || null, maj: x.maj, clients: Number(x.clients) || 0, octets: Number(x.octets) || 0,
    lien: origine + "/p/" + x.id, admin: origine + "/p/" + x.id + "/admin" } }));
  return pcJson({ ok: true, courriels: { jour: new Date().toISOString().slice(0, 10), n: q ? q.n : 0, plafond: Number(env.PORTAIL_COURRIELS_JOUR) || PC_COURRIELS_JOUR, actifs: !!env.ZEPTO_TOKEN },
    stockage: { octets: sites.reduce((t, s) => t + (s.portail ? s.portail.octets : 0), 0), plafond: (Number(env.PORTAIL_MAX_MO) || PC_MAX_TOTAL_MO) * 1024 * 1024 }, sites });
}

/* ------------------------------------------------------------------ routeur */
/** Routeur du module : null si la route n'est pas à lui. */
export async function pcRouter(req, env, ctx, o) {
  const url = new URL(req.url), p = url.pathname, m = req.method;
  if (p === "/admin/portail") return m === "GET" || m === "POST" ? pcAdminLms(req, env, o) : null;
  const r = p.match(/^\/p\/([^/]+)(\/.*)?$/);
  if (!r) return null;
  const id = r[1], reste = (r[2] || "").replace(/\/$/, "");
  if (!ID_SITE.test(id)) return pcMessage(null, "Espace client introuvable", "Ce lien n'est pas valide.", 404);
  if (m !== "GET" && m !== "POST") return pcJson({ ok: false, erreur: "Méthode non permise." }, 405);
  await o.assurerTables(env);
  const row = await env.DB.prepare(PC_SQL_SITE).bind(id).first();
  const site = row && Number(row.site_actif) && Number(row.pc_actif) ? row : null;
  const bearer = /^\/admin(\/|$)/.test(reste) && (req.headers.get("Authorization") || "").startsWith("Bearer ");
  if (bearer && !(await o.autorise(req, env))) return pcJson({ ok: false, erreur: "Clé invalide." }, 401);
  if (!site) return bearer ? pcJson({ ok: false, erreur: "Espace client non activé pour ce site." }, 404)
    : pcMessage(row && row.site_actif ? row : null, "Espace client non activé", "L'espace client de cette entreprise n'est pas activé. Communiquez directement avec elle.", 404);
  const ml = reste.match(/^(\/admin)?\/connexion\/([^/]+)$/);
  if (ml) return pcConsommerLien(req, env, o, site, ml[2], !!ml[1]);
  const base = "/p/" + site.id;

  if (reste === "/admin" || reste.startsWith("/admin/")) {
    const action = reste.slice(7);
    if (m === "POST" && action === "connexion") return pcDemanderLien(req, env, ctx, o, site, true);
    if (m === "POST" && action === "cle") return pcCleAdmin(req, env, o, site);
    if (m === "POST" && action === "deconnexion") return pcDeconnexion(req, env, o, site, true);
    const s = bearer ? null : await pcSession(req, env, o, site, true), auth = bearer ? { bearer: true } : s;
    if (!auth) return m === "GET" && !action ? pcPageConnexion(site, true) : m === "GET" ? pcRedir(base + "/admin?expire=1")
      : pcMessage(site, "Session terminée", "Votre session est terminée : reconnectez-vous.", 401, `<a class="btn" href="${base}/admin">Se reconnecter</a>`);
    if (m === "GET" && !action) return pcAdminPage(req, env, o, site, s, bearer);
    const md = action.match(/^document\/([^/]+)$/);
    if (m === "GET" && md && md[1] !== "retirer") return pcTelecharger(env, site, md[1], null);
    if (m === "POST" && (action in PC_ACTIONS || action === "document" || action === "facture")) return pcAdminAction(req, env, ctx, o, site, action, auth);
    return pcMessage(site, "Page introuvable", "Cette page n'existe pas.", 404);
  }

  if (m === "POST" && reste === "/connexion") return pcDemanderLien(req, env, ctx, o, site, false);
  if (m === "POST" && reste === "/deconnexion") return pcDeconnexion(req, env, o, site, false);
  const s = await pcSession(req, env, o, site, false);
  if (m === "GET" && reste === "") {
    if (s) return pcRedir(base + "/espace");
    const q = url.searchParams;
    return pcPageConnexion(site, false, { etat: q.get("deconnecte") ? "deconnecte" : q.get("expire") ? "expire" : "" });
  }
  if (!s) return m === "GET" ? pcRedir(base + "?expire=1") : pcMessage(site, "Session terminée", "Votre session est terminée : reconnectez-vous.", 401, `<a class="btn" href="${base}">Se reconnecter</a>`);
  if (m === "GET" && reste === "/espace") return pcEspace(req, env, o, site, s);
  const md = reste.match(/^\/document\/([^/]+)$/);
  if (m === "GET" && md) return pcTelecharger(env, site, md[1], s.client_id);
  if (m === "POST" && reste === "/message") {
    if (!pcMemeOrigine(req)) return pcMessage(site, "Demande refusée", "Formulaire refusé : rechargez la page et réessayez.", 403);
    return pcEcrireMessage(req, env, ctx, o, site, s);
  }
  return pcMessage(site, "Page introuvable", "Cette page n'existe pas.", 404);
}

/* ------------------------------------------------------------------ purge quotidienne */
/** Liens et sessions expirés, demandes de lien de plus d'un jour, clients retirés depuis plus de 30 jours (et toutes leurs données),
 *  messages de plus de 12 mois, compteurs de courriels de plus de 7 jours. Un seul lot D1. */
export async function pcPurger(env, maintenant = Date.now()) {
  const v = { maintenant: pcIso(maintenant), hier: pcIso(maintenant - 864e5), retrait: pcIso(maintenant - PC_RETRAIT_JOURS * 864e5),
    messages: pcIso(maintenant - PC_MESSAGES_JOURS * 864e5), semaine: pcIso(maintenant - 7 * 864e5).slice(0, 10) };
  await pcEcrire(env, PC_SQL_PURGE.map(([sql, ...a]) => env.DB.prepare(sql).bind(...a.map(k => v[k]))));
}
