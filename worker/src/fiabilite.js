/**
 * LMS Digital — fiabilité de la commande : garde du schéma D1 (démarrage à froid) et demandes reçues en double.
 *
 * 1. Garde VERSION_SCHEMA. Avant, chaque nouvel isolat du Worker refaisait toutes les créations de tables, d'index et de
 *    colonnes (une quarantaine d'allers-retours D1, avant même de répondre au client). Maintenant, assurerTables (index.js)
 *    lit la version notée dans la petite table « meta » en UNE requête : à jour, rien d'autre ; sinon (table meta absente,
 *    ancienne version) il fait toutes les créations de tous les modules, puis note la version. La tâche aux 5 minutes la fait
 *    en premier après chaque déploiement : une vraie demande ne la paie presque jamais (seulement si elle arrive entre le
 *    déploiement et le passage suivant de la tâche, et alors tout se crée quand même : repli sûr).
 *    Une version plus récente déjà notée (Worker plus neuf pendant un déploiement) n'est jamais remplacée par une plus vieille.
 *    Les colonnes ajoutées après coup (ALTER TABLE … ADD COLUMN) restent essayées à chaque migration ; l'erreur
 *    « duplicate column » est ignorée par chaque module, comme avant.
 *
 *    RÈGLE : toute nouvelle table, colonne, index ou rangée de démonstration créée par assurerTables demande de monter
 *    VERSION_SCHEMA (sinon les bases déjà à jour ne la verraient jamais). Le test « empreinte du schéma » (worker/test.mjs,
 *    FI_EMPREINTE) échoue tant que ce n'est pas fait et donne les deux valeurs à recopier.
 *
 * 2. Demandes en double. Le site renvoie la même référence (projet.ref) à chaque essai d'une même demande. Une demande
 *    déjà reçue avec cette référence, du même appareil (empreinte d'IP salée, ip_hash), depuis moins de FI_DOUBLON_MIN
 *    minutes : rien n'est recréé, aucun courriel ne repart, la réponse est la même (même code, même lien de soumission).
 *    La vérification et la limite anti-abus se font dans la même requête, sur l'index idx_demandes_ip (ip_hash, recu) :
 *    la référence envoyée par le site est lue dans donnees ($.ref, gardée telle quelle), ce qui couvre aussi une demande
 *    qui a reçu une nouvelle référence du serveur (référence déjà prise par un autre appareil, ou reçue il y a plus de 30 minutes).
 *
 * 3. Corps des requêtes publiques lus avec une borne (fiLireBorne) : /demande, /f/<site>, /r/<site>, /c/<site>, panier de la
 *    boutique et webhooks Stripe. Un corps énorme est refusé (413) sans être chargé en mémoire.
 * 4. Appareil des limites anti-abus (fiIp) : IPv4, ou préfixe /64 en IPv6.
 *
 * Tous les noms de ce module commencent par « fi » ou « FI_ » (le Worker est assemblé en un seul fichier), sauf VERSION_SCHEMA.
 */

/** Version du schéma D1. À monter (AAAA-MM-JJ-n) à chaque création ajoutée ou changée dans assurerTables (index.js et modules). */
export const VERSION_SCHEMA = "2026-12-17-1";

export const FI_DOUBLON_MIN = 30;                 // même référence, même appareil : doublon pendant 30 minutes
export const FI_LIMITE_MIN = 10;                  // fenêtre de la limite anti-abus par appareil (LIMITE_PAR_IP, index.js)
export const FI_LIMITE_JOUR = 20;                 // demandes par appareil sur 24 h (robot : quotas D1 et courriels du jour protégés)

export const FI_SQL_META = "CREATE TABLE IF NOT EXISTS meta (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL, maj TEXT NOT NULL)";
export const FI_SQL_LIRE = "SELECT valeur FROM meta WHERE cle = 'schema'";
export const FI_SQL_NOTER = "INSERT INTO meta (cle, valeur, maj) VALUES ('schema', ?1, ?2) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur, maj = excluded.maj";
// La table des demandes vient de schema.sql ; le Worker la crée aussi (sans rien écraser) avec ses index : il se suffit à lui-même.
export const FI_SQL_DEMANDES = [
  "CREATE TABLE IF NOT EXISTS demandes (id TEXT PRIMARY KEY, recu TEXT NOT NULL, statut TEXT NOT NULL DEFAULT 'nouvelle', entreprise TEXT, nom TEXT, contact TEXT, region TEXT, total REAL, mensuel REAL, donnees TEXT NOT NULL, ip_hash TEXT)",
  "CREATE INDEX IF NOT EXISTS idx_demandes_recu ON demandes (recu)",
  "CREATE INDEX IF NOT EXISTS idx_demandes_ip ON demandes (ip_hash, recu)"
];
// Une seule requête, sur idx_demandes_ip : demandes de cet appareil depuis 10 minutes et depuis 24 h (limites) et la même demande
// depuis 30 minutes (doublon).
export const FI_SQL_VERIFIER = "SELECT (SELECT COUNT(*) FROM demandes WHERE ip_hash = ?1 AND recu > ?2) AS n, " +
  "(SELECT id FROM demandes WHERE ip_hash = ?1 AND recu > ?3 AND (CASE WHEN json_valid(donnees) THEN json_extract(donnees, '$.ref') END) = ?4 ORDER BY recu DESC LIMIT 1) AS deja, " +
  "(SELECT COUNT(*) FROM demandes WHERE ip_hash = ?1 AND recu > ?5) AS jour";
export const FI_SQL_PROPRIO = "SELECT ip_hash, recu FROM demandes WHERE id = ?1";

/** Compare deux versions « AAAA-MM-JJ-n » (n numérique : 2026-12-16-10 vient après 2026-12-16-9). */
export const fiComparer = (a, b) => String(a).localeCompare(String(b), "en", { numeric: true });

/** Version notée dans la base, ou null (table meta absente : base d'avant la garde, ou première fois). Une seule requête. */
export async function fiLireVersion(env) {
  try { const r = await env.DB.prepare(FI_SQL_LIRE).first(); return r && typeof r.valeur === "string" ? r.valeur : null; }
  catch { return null; }                          // « no such table: meta » : repli sûr, on migre
}

/**
 * Garde du schéma. creer(env) : toutes les créations des modules (index.js, creerTables). o.forcer : migrer même si à jour.
 * Rend { a_jour: true, version } (une lecture) ou { migre: true, avant, version }.
 */
export async function fiAssurerSchema(env, creer, o = {}) {
  const avant = await fiLireVersion(env);
  if (!o.forcer && avant && fiComparer(avant, VERSION_SCHEMA) >= 0) return { a_jour: true, version: avant };
  await env.DB.prepare(FI_SQL_META).run();
  for (const q of FI_SQL_DEMANDES) await env.DB.prepare(q).run();
  await creer(env);
  // Notée seulement après toutes les créations : une migration interrompue recommence au prochain isolat.
  if (!avant || fiComparer(avant, VERSION_SCHEMA) <= 0) await env.DB.prepare(FI_SQL_NOTER).bind(VERSION_SCHEMA, new Date().toISOString()).run();
  return { migre: true, avant, version: VERSION_SCHEMA };
}

/**
 * Limite anti-abus et doublon, en une requête. ref : référence envoyée par le site (déjà validée) ou null.
 * Rend { n, jour, deja } : n demandes de cet appareil depuis 10 minutes, jour depuis 24 h ; deja = code de la même demande reçue
 * depuis 30 minutes, ou null.
 */
export async function fiVerifier(env, ipHash, ref, maintenant = Date.now()) {
  const x = await env.DB.prepare(FI_SQL_VERIFIER).bind(ipHash, new Date(maintenant - FI_LIMITE_MIN * 60e3).toISOString(),
    new Date(maintenant - FI_DOUBLON_MIN * 60e3).toISOString(), ref || null, new Date(maintenant - 864e5).toISOString()).first();
  return { n: Number(x && x.n) || 0, jour: Number(x && x.jour) || 0, deja: ref && x && typeof x.deja === "string" ? x.deja : null };
}

/** La référence déjà prise l'a été par ce même appareil, il y a moins de 30 minutes (deux envois simultanés de la même demande). */
export async function fiMemeAppareil(env, ref, ipHash, maintenant = Date.now()) {
  const p = await env.DB.prepare(FI_SQL_PROPRIO).bind(ref).first();
  return !!(p && p.ip_hash === ipHash && typeof p.recu === "string" && p.recu > new Date(maintenant - FI_DOUBLON_MIN * 60e3).toISOString());
}

/**
 * Corps d'une requête publique, lu sans jamais dépasser max octets (même sans Content-Length : lecture par morceaux).
 * Rend le texte (UTF-8, comme req.text()), ou null si le corps est trop gros. Avant, req.text() lisait tout avant de vérifier
 * la taille : un corps de 100 Mo (limite de Cloudflare) dépassait la mémoire (128 Mo) et le CPU (10 ms) du Worker.
 * Les routes gardent leur propre limite en caractères ; max est la borne de lecture, en octets.
 */
export async function fiLireBorne(req, max) {
  if (Number(req.headers.get("Content-Length") || 0) > max) return null;
  if (!req.body) return "";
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
  return new TextDecoder().decode(out);
}

/**
 * Adresse du visiteur pour les limites anti-abus (empreinte salée ensuite) : IPv4 telle quelle ; IPv6 réduite à son préfixe /64.
 * Un abonné ou un serveur reçoit tout un /64 (2^64 adresses) : sans ça, changer d'adresse à chaque requête contournerait toutes
 * les limites par appareil (demandes, formulaires, réservations, liens du portail, assistant, panier). « ::ffff:1.2.3.4 » → 1.2.3.4.
 * Les preuves (acceptation d'une soumission, approbation d'un site) gardent l'adresse complète.
 */
export function fiIp(req) {
  const ip = String(req.headers.get("CF-Connecting-IP") || "").trim().toLowerCase();
  if (!ip) return "inconnue";
  if (!ip.includes(":")) return ip;
  const v4 = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) return v4[1];
  const [tete, queue, trop] = ip.split("::");
  if (trop !== undefined || /[^0-9a-f:]/.test(ip)) return ip;
  const a = tete ? tete.split(":") : [], b = queue !== undefined ? (queue ? queue.split(":") : []) : [];
  const groupes = queue !== undefined ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b] : a;
  if (groupes.length !== 8 || groupes.some(g => !/^[0-9a-f]{1,4}$/.test(g))) return ip;
  return groupes.slice(0, 4).map(g => parseInt(g, 16).toString(16)).join(":") + "::/64";
}
