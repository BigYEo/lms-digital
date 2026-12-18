/**
 * LMS Digital — Boutique en ligne des sites clients (options « Paiements et dépôts » et « Boutique en ligne », mise en ligne Boutique).
 *
 * Stripe Connect : chaque marchand (le client de LMS) a SON compte Stripe, connecté à la plateforme de LMS Digital, avec les
 * propriétés « controller » d'un compte Standard : le marchand paie ses frais Stripe, Stripe assume les pertes, le marchand a le
 * tableau de bord Stripe complet. Ses clients paient sur Stripe Checkout, en paiement direct sur le compte du marchand
 * (en-tête Stripe-Account) : l'argent va directement au marchand ; LMS ne le détient jamais.
 *
 * Routes publiques
 * GET  /boutique.js                          panier autonome (boutons data-lms-produit, tiroir accessible), cache long.
 * GET  /boutique/<site>/catalogue            produits actifs et prix (toujours ceux du serveur), pour le panier.
 * POST /boutique/<site>/panier               { lignes: [{ sku, qte }], retour } → { ok, url } : Checkout Session sur le compte du marchand.
 * GET  /boutique/<site>/integration/<jeton>  lien d'intégration envoyé au marchand (30 jours). POST : nouveau lien Stripe
 *                                            (account link, type account_onboarding, à usage unique), puis redirection.
 * GET  /boutique/<site>/retour/<jeton>       retour de Stripe après l'inscription : statut relu et affiché.
 * POST /stripe/connect/webhook               événements des comptes connectés (signature STRIPE_CONNECT_WEBHOOK_SECRET) :
 *                                            checkout.session.* → commande (idempotente) et courriel au marchand ; account.* → statut ;
 *                                            chaque événement une seule fois (un double : 200 sans rien refaire, fiabilite.js › fiUneFois).
 * Administration (clé ADMIN_KEY)
 * GET  /admin/boutique[?site=<id>]           boutiques, statut des comptes, produits, dernières commandes.
 * POST /admin/boutique/lien                  { site_id, courriel? } crée le compte connecté s'il manque, puis envoie le lien d'intégration.
 * POST /admin/boutique/statut                { site_id } relit le compte dans Stripe.
 * POST /admin/boutique/reglages              { site_id, ...réglages } (taxes, livraison, frais, conditions de vente, mode test).
 * POST /admin/boutique/produits              { site_id, produits: [...], remplacer? } crée, modifie ou importe le catalogue (JSON).
 * Tâche quotidienne : bqPurger (paniers de plus de 2 jours, compteurs expirés, liens expirés, commandes de plus de 13 mois).
 *
 * Secrets (jamais dans le code) :
 *   STRIPE_CONNECT_KEY             clé restreinte de la boutique (à défaut : STRIPE_KEY, si elle a les permissions Connect) ;
 *   STRIPE_CONNECT_WEBHOOK_SECRET  secret (whsec_…) de la destination Connect https://api.lmsdigital.ca/stripe/connect/webhook ;
 *   STRIPE_CONNECT_KEY_TEST        (facultatif) clé de test, pour l'achat-test d'une boutique en mode test (réglage « test ») ;
 *   STRIPE_CONNECT_WEBHOOK_SECRET_TEST (facultatif) secret d'une destination de bac à sable distincte.
 * Sans clé ou sans secret du webhook : boutique « pas encore activée » (panier et webhook : 503), rien ne plante.
 * Loi 25 : aucune donnée du client final n'est gardée par LMS (le courriel au marchand en contient, la base non) ;
 * jetons d'intégration gardés hachés ; empreinte d'IP tronquée pour les limites, effacée en quelques jours.
 * Tout finit dans un seul fichier (assembler.mjs) : noms de niveau module préfixés bq / BQ_.
 */
import { ID_SITE, APERCU, originesSite } from "./sites.js";
import { formulaire, verifierSignature, STRIPE_VERSION, ErreurStripe } from "./stripe.js";
import { nouveauJeton, jetonValide } from "./soumission.js";
import { TYPO_CLIENT } from "./typo.js";
import { fiLireBorne, fiIp, fiUneFois } from "./fiabilite.js";

export const BQ_API = "https://api.stripe.com/v1/";
export const BQ_MAX_LIGNES = 25;            // produits différents par commande
export const BQ_QTE_MAX = 99;               // quantité par produit
export const BQ_MAX_PRODUITS = 500;         // catalogue d'un site
export const BQ_MAX_IMPORT = 200;           // produits par appel d'administration
export const BQ_MAX_OCTETS = 8000;          // corps du panier
export const BQ_MAX_OCTETS_ADMIN = 300000;  // import JSON
export const BQ_MAX_OCTETS_WEBHOOK = 262144;
export const BQ_JETON_JOURS = 30;           // validité du lien d'intégration
export const BQ_PANIERS_IP = 10;            // paniers par IP et par site, par tranche de 10 minutes
export const BQ_PANIERS_JOUR = 500;         // paniers par site et par jour
export const BQ_LIENS_HEURE = 20;           // liens Stripe et relectures du compte, par site et par heure
export const BQ_TOTAL_MIN = 50;             // minimum de Stripe en CAD (0,50 $)
export const BQ_TOTAL_MAX = 99999999;       // maximum de Stripe en CAD (999 999,99 $)
export const BQ_TAUX = { tps: 5, tvq: 9.975 };
const BQ_PANIER_JOURS = 2, BQ_COMMANDES_JOURS = 395;
const BQ_SKU = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const BQ_TPS = /^\d{9} RT\d{4}$/, BQ_TVQ = /^\d{10} TQ\d{4}$/;
export const BQ_REGLAGES_DEFAUT = { ouverte: true, test: false, taxes: false, tps_no: "", tvq_no: "", livraison: null, cueillette: "", frais_pct: 0,
  cgv_url: "", case_cgv: false, page_merci: "/merci-commande/", courriel_commandes: "" };

/* ------------------------------------------------------------------ SQL */
const BQ_COLS_SITE = "s.id, s.nom, s.domaines, s.courriel, s.actif AS site_actif, b.acct, b.statut, b.taxes, b.acct_test, b.statut_test, b.taxes_test, " +
  "b.courriel AS bq_courriel, b.reglages, b.jeton_hash, b.jeton_expire, b.lien_envoye";
const bqC = (test, nom) => (test ? nom + "_test" : nom);   // colonnes du mode test : acct_test, statut_test, taxes_test
export const BQ_SQL = {
  tables: [
    "CREATE TABLE IF NOT EXISTS bq_boutiques (site_id TEXT PRIMARY KEY, acct TEXT, statut TEXT NOT NULL DEFAULT 'aucun', taxes TEXT, acct_test TEXT, statut_test TEXT NOT NULL DEFAULT 'aucun', taxes_test TEXT, " +
      "courriel TEXT, reglages TEXT NOT NULL DEFAULT '{}', jeton_hash TEXT, jeton_expire TEXT, lien_envoye TEXT, cree TEXT NOT NULL, maj TEXT NOT NULL)",
    "CREATE INDEX IF NOT EXISTS idx_bq_boutiques_acct ON bq_boutiques (acct)",
    "CREATE INDEX IF NOT EXISTS idx_bq_boutiques_acct_test ON bq_boutiques (acct_test)",
    "CREATE TABLE IF NOT EXISTS bq_produits (site_id TEXT NOT NULL, sku TEXT NOT NULL, nom TEXT NOT NULL, description TEXT, prix INTEGER NOT NULL, image TEXT, actif INTEGER NOT NULL DEFAULT 1, stock INTEGER, ordre INTEGER NOT NULL DEFAULT 0, maj TEXT NOT NULL, PRIMARY KEY (site_id, sku))",
    "CREATE TABLE IF NOT EXISTS bq_paniers (id TEXT PRIMARY KEY, site_id TEXT NOT NULL, lignes TEXT NOT NULL, sous_total INTEGER NOT NULL, frais INTEGER NOT NULL DEFAULT 0, test INTEGER NOT NULL DEFAULT 0, cree TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS bq_commandes (session TEXT PRIMARY KEY, site_id TEXT NOT NULL, acct TEXT NOT NULL, statut TEXT NOT NULL, lignes TEXT, sous_total INTEGER, livraison INTEGER, taxes INTEGER, total INTEGER, frais INTEGER, test INTEGER NOT NULL DEFAULT 0, paiement TEXT, cree TEXT NOT NULL, maj TEXT NOT NULL)",
    "CREATE INDEX IF NOT EXISTS idx_bq_commandes_site ON bq_commandes (site_id, cree)",
    "CREATE TABLE IF NOT EXISTS bq_limites (cle TEXT PRIMARY KEY, n INTEGER NOT NULL, expire TEXT NOT NULL)"
  ],
  site: "SELECT " + BQ_COLS_SITE + " FROM sites s LEFT JOIN bq_boutiques b ON b.site_id = s.id WHERE s.id = ?1",
  parCompte: "SELECT " + BQ_COLS_SITE + " FROM bq_boutiques b JOIN sites s ON s.id = b.site_id WHERE b.acct = ?1 OR b.acct_test = ?1 LIMIT 1",
  liste: "SELECT " + BQ_COLS_SITE + " FROM sites s LEFT JOIN bq_boutiques b ON b.site_id = s.id ORDER BY s.nom",
  creer: "INSERT OR IGNORE INTO bq_boutiques (site_id, statut, statut_test, reglages, cree, maj) VALUES (?1, 'aucun', 'aucun', '{}', ?2, ?2)",
  reglages: "UPDATE bq_boutiques SET reglages = ?2, maj = ?3 WHERE site_id = ?1",
  compte: test => `UPDATE bq_boutiques SET ${bqC(test, "acct")} = ?2, ${bqC(test, "statut")} = 'en_attente', ${bqC(test, "taxes")} = NULL, courriel = ?3, maj = ?4 WHERE site_id = ?1`,
  lien: "UPDATE bq_boutiques SET courriel = ?2, jeton_hash = ?3, jeton_expire = ?4, lien_envoye = ?5, maj = ?5 WHERE site_id = ?1",
  statut: test => `UPDATE bq_boutiques SET ${bqC(test, "statut")} = ?3, maj = ?4 WHERE site_id = ?1 AND ${bqC(test, "acct")} = ?2`,
  taxes: test => `UPDATE bq_boutiques SET ${bqC(test, "taxes")} = ?3 WHERE site_id = ?1 AND ${bqC(test, "acct")} = ?2`,
  produits: "SELECT sku, nom, description, prix, image, actif, stock, ordre, maj FROM bq_produits WHERE site_id = ?1 ORDER BY ordre, sku",
  produitsActifs: "SELECT sku, nom, description, prix, image, stock FROM bq_produits WHERE site_id = ?1 AND actif = 1 ORDER BY ordre, sku LIMIT 500",
  produitsPanier: n => "SELECT sku, nom, description, prix, image, actif, stock FROM bq_produits WHERE site_id = ?1 AND sku IN (" + Array.from({ length: n }, (_, i) => "?" + (i + 2)).join(", ") + ")",
  produit: "INSERT INTO bq_produits (site_id, sku, nom, description, prix, image, actif, stock, ordre, maj) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) " +
    "ON CONFLICT(site_id, sku) DO UPDATE SET nom = excluded.nom, description = excluded.description, prix = excluded.prix, image = excluded.image, actif = excluded.actif, stock = excluded.stock, ordre = excluded.ordre, maj = excluded.maj",
  produitRetirer: "UPDATE bq_produits SET actif = 0, maj = ?3 WHERE site_id = ?1 AND sku = ?2",
  stock: "UPDATE bq_produits SET stock = MAX(stock - ?3, 0) WHERE site_id = ?1 AND sku = ?2 AND stock IS NOT NULL",
  limites: "SELECT (SELECT n FROM bq_limites WHERE cle = ?1) AS a, (SELECT n FROM bq_limites WHERE cle = ?2) AS b",
  compter: "INSERT INTO bq_limites (cle, n, expire) VALUES (?1, 1, ?2) ON CONFLICT(cle) DO UPDATE SET n = bq_limites.n + 1",
  panier: "INSERT INTO bq_paniers (id, site_id, lignes, sous_total, frais, test, cree) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
  panierLire: "SELECT lignes, sous_total, frais FROM bq_paniers WHERE id = ?1 AND site_id = ?2",
  panierOublier: "DELETE FROM bq_paniers WHERE id = ?1 AND site_id = ?2",
  // Une seule écriture par événement : nouvelle commande, ou changement d'état (jamais après « payee », jamais deux fois le même).
  commande: "INSERT INTO bq_commandes (session, site_id, acct, statut, lignes, sous_total, livraison, taxes, total, frais, test, paiement, cree, maj) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13) " +
    "ON CONFLICT(session) DO UPDATE SET statut = excluded.statut, paiement = COALESCE(excluded.paiement, bq_commandes.paiement), maj = excluded.maj WHERE bq_commandes.statut != 'payee' AND bq_commandes.statut != excluded.statut",
  commandes: "SELECT session, statut, lignes, sous_total, livraison, taxes, total, frais, test, paiement, cree FROM bq_commandes WHERE site_id = ?1 ORDER BY cree DESC LIMIT 50",
  nbProduits: "SELECT site_id, COUNT(*) AS n, SUM(actif) AS actifs FROM bq_produits GROUP BY site_id",
  ventes: "SELECT site_id, COUNT(*) AS n, SUM(total) AS total FROM bq_commandes WHERE statut = 'payee' AND test = 0 AND cree > ?1 GROUP BY site_id",
  deconnecter: test => `UPDATE bq_boutiques SET ${bqC(test, "statut")} = 'deconnecte', maj = ?2 WHERE ${bqC(test, "acct")} = ?1`,
  purge: [
    "DELETE FROM bq_paniers WHERE cree < ?1",
    "DELETE FROM bq_limites WHERE expire < ?1",
    "DELETE FROM bq_commandes WHERE cree < ?1",
    "UPDATE bq_boutiques SET jeton_hash = NULL, jeton_expire = NULL WHERE jeton_expire < ?1"
  ]
};

/** Plusieurs écritures en un seul aller-retour (DB.batch), ou une à une si la liaison n'a pas de batch. */
async function bqLot(env, q) {
  if (typeof env.DB.batch === "function") return env.DB.batch(q);
  const out = []; for (const x of q) out.push(await x.run()); return out;
}
/** Tables (créées sans rien écraser) : appelé une fois par assurerTables, en un seul lot. */
export async function bqTables(env) {
  await bqLot(env, BQ_SQL.tables.map(q => env.DB.prepare(q)));
}

/* ------------------------------------------------------------------ petits outils */
const bqJson = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra } });
const bqLigne = (v, max) => (typeof v === "string" || typeof v === "number" ? String(v).replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const bqEchap = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const bqCourrielValide = s => typeof s === "string" && /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,255}\.[a-z]{2,24}$/i.test(s);
let BQ_FMT = null;
export const bqArgent = c => (BQ_FMT || (BQ_FMT = new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" }))).format((Number(c) || 0) / 100);
const bqDomaines = s => { try { const d = JSON.parse(s.domaines || "[]"); return Array.isArray(d) ? d : []; } catch { return []; } };
const bqNom = s => String(s.nom || s.id || "").replace(/\s*\(démo\)\s*$/i, "");
function bqHttps(v, max) {
  const t = bqLigne(v, max);
  if (!t) return "";
  try { const u = new URL(t); return u.protocol === "https:" && !u.username && !u.password ? u.href : null; } catch { return null; }
}
async function bqHash(t) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("lms-boutique|" + t));
  return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, "0")).join("");
}
async function bqCorps(req, max) {
  const brut = await fiLireBorne(req, 3 * max);                  // lecture bornée (fiabilite.js)
  if (brut === null || brut.length > max) return { trop: true };
  try { const b = JSON.parse(brut); return b && typeof b === "object" && !Array.isArray(b) ? { b } : {}; } catch { return {}; }
}

/* ------------------------------------------------------------------ Stripe (compte de la plateforme, ou au nom du marchand) */
/** Clé de la boutique : de test pour une boutique en mode test, sinon STRIPE_CONNECT_KEY (à défaut STRIPE_KEY). */
export const bqCle = (env, test = false) => String((test ? env.STRIPE_CONNECT_KEY_TEST : env.STRIPE_CONNECT_KEY || env.STRIPE_KEY) || "").trim();
const bqSecrets = env => [env.STRIPE_CONNECT_WEBHOOK_SECRET, env.STRIPE_CONNECT_WEBHOOK_SECRET_TEST].map(s => String(s || "").trim()).filter(Boolean);
/** La boutique peut encaisser : clé et secret du webhook présents (sans webhook, aucune commande ne serait enregistrée).
 *  En mode test, le secret de la destination du bac à sable (STRIPE_CONNECT_WEBHOOK_SECRET_TEST) suffit. */
export const bqPret = (env, test = false) => !!(bqCle(env, test) && String((test ? env.STRIPE_CONNECT_WEBHOOK_SECRET_TEST || env.STRIPE_CONNECT_WEBHOOK_SECRET : env.STRIPE_CONNECT_WEBHOOK_SECRET) || "").trim());

async function bqAppel(env, test, methode, chemin, params, { compte, idem } = {}) {
  const cle = bqCle(env, test);
  if (!cle) throw new ErreurStripe(test ? "La clé de test de la boutique (STRIPE_CONNECT_KEY_TEST) n'est pas configurée." : "La clé Stripe de la boutique (STRIPE_CONNECT_KEY) n'est pas configurée.", 503, "sans_cle");
  const corps = params ? formulaire(params) : "";
  const h = { Authorization: "Bearer " + cle, "Stripe-Version": STRIPE_VERSION };
  if (compte) h["Stripe-Account"] = compte;                      // paiement direct : l'objet est créé sur le compte du marchand
  if (methode !== "GET") { h["Content-Type"] = "application/x-www-form-urlencoded"; if (idem) h["Idempotency-Key"] = idem; }
  const r = await fetch(BQ_API + chemin + (methode === "GET" && corps ? "?" + corps : ""), { method: methode, headers: h, body: methode === "GET" ? undefined : corps });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ErreurStripe((j.error && j.error.message) || "Erreur Stripe " + r.status, r.status, (j.error && j.error.code) || "");
  return j;
}

/** Version de l'API v2 (JSON), seulement pour créer un compte si Stripe ferme /v1/accounts aux nouvelles plateformes Connect. */
export const BQ_VERSION_V2 = "2026-11-18.endive";
/**
 * Crée le compte connecté du marchand : POST /v1/accounts avec les propriétés controller d'un compte Standard.
 * Une plateforme Connect récente peut avoir la création par l'API v1 fermée (« Accounts v1 support ») : Stripe répond alors
 * en renvoyant vers /v2/core/accounts, et le même compte (tableau de bord complet, frais et pertes chez Stripe) y est créé.
 * Le reste ne change pas : les liens d'intégration, la lecture du compte, Checkout et account.updated acceptent les comptes v2.
 */
async function bqCreerCompte(env, test, { courriel, domaine, site, idem }) {
  try {
    return await bqAppel(env, test, "POST", "accounts", {
      country: "CA", email: courriel,
      // Équivalent d'un compte Standard : le marchand paie ses frais, Stripe assume les pertes, tableau de bord complet.
      controller: { fees: { payer: "account" }, losses: { payments: "stripe" }, requirement_collection: "stripe", stripe_dashboard: { type: "full" } },
      ...(domaine ? { business_profile: { url: "https://" + domaine } } : {}),
      metadata: { site: site.id, plateforme: "lmsdigital" }
    }, { idem });
  } catch (e) {
    if (!(e instanceof ErreurStripe) || e.status !== 400 || !/v2\/core\/accounts|accounts[- ]v2|accounts v1/i.test(e.message || "")) throw e;
    console.log("Boutique " + site.id + " : /v1/accounts fermé pour cette plateforme, compte créé par l'API v2.");
    const r = await fetch("https://api.stripe.com/v2/core/accounts", { method: "POST",
      headers: { Authorization: "Bearer " + bqCle(env, test), "Stripe-Version": BQ_VERSION_V2, "Content-Type": "application/json", "Idempotency-Key": idem + "-v2" },
      body: JSON.stringify({ contact_email: courriel, display_name: bqNom(site).slice(0, 100), dashboard: "full", identity: { country: "ca" },
        configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
        defaults: { responsibilities: { fees_collector: "stripe", losses_collector: "stripe" } }, metadata: { site: site.id, plateforme: "lmsdigital" } }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new ErreurStripe((j.error && j.error.message) || "Erreur Stripe " + r.status, r.status, (j.error && j.error.code) || "");
    return j;
  }
}

/** Statut d'un compte connecté (objet Account de Stripe). */
export function bqStatut(c) {
  if (!c || typeof c !== "object") return "en_attente";
  if (c.charges_enabled) return "actif";
  return c.details_submitted ? "verification" : "en_attente";
}

/* ------------------------------------------------------------------ boutique d'un site (ligne de SQL → vue du mode courant) */
export function bqReglages(json) {
  let r = {}; try { r = JSON.parse(json || "{}") || {}; } catch { r = {}; }
  return { ...BQ_REGLAGES_DEFAUT, ...r };
}
/** Vue d'une ligne (site + boutique) dans le mode courant : réel, ou test (achat-test sans argent réel). */
function bqVue(row) {
  const reg = bqReglages(row.reglages), test = !!reg.test;
  return { ...row, reg, test, acct: test ? row.acct_test : row.acct, statut: (test ? row.statut_test : row.statut) || "aucun", taxesIds: test ? row.taxes_test : row.taxes };
}
/** Origines permises pour le panier : les domaines du site, avec et sans www, et l'aperçu. */
function bqCors(row, origine) {
  return row && originesSite(row).has(origine)
    ? { "Access-Control-Allow-Origin": origine, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", "Vary": "Origin" }
    : { "Vary": "Origin" };
}

/* ------------------------------------------------------------------ validations (fonctions pures) */
function bqNumero(v, lettres, chiffres) {
  const t = String(v == null ? "" : v).replace(/[\s-]+/g, "").toUpperCase();
  const m = t.match(new RegExp("^(\\d{" + chiffres + "})" + lettres + "(\\d{4})$"));
  return m ? m[1] + " " + lettres + m[2] : t.slice(0, 30);
}
const bqVrai = v => v === true || v === 1;
const bqEntier = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : null);

/** Réglages d'une boutique. Un champ absent garde sa valeur (ex : réglages existants). */
export function bqValiderReglages(b, ex = null) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return { erreur: "Réglages invalides." };
  const v = { ...BQ_REGLAGES_DEFAUT, ...(ex || {}) }, a = k => Object.prototype.hasOwnProperty.call(b, k);
  if (a("ouverte")) v.ouverte = b.ouverte !== false && b.ouverte !== 0;
  if (a("test")) v.test = bqVrai(b.test);
  if (a("taxes")) v.taxes = bqVrai(b.taxes);
  if (a("tps_no")) v.tps_no = bqNumero(b.tps_no, "RT", 9);
  if (a("tvq_no")) v.tvq_no = bqNumero(b.tvq_no, "TQ", 10);
  if (v.taxes && (!BQ_TPS.test(v.tps_no) || !BQ_TVQ.test(v.tvq_no)))
    return { erreur: "Taxes : les numéros de TPS (ex. 123456789 RT0001) et de TVQ (ex. 1234567890 TQ0001) sont obligatoires quand la boutique perçoit les taxes." };
  if (a("livraison")) {
    const l = b.livraison;
    if (l === null || l === false) v.livraison = null;
    else {
      if (!l || typeof l !== "object") return { erreur: "Livraison : { montant (en cents), libelle, delai_min, delai_max } ou null." };
      const montant = bqEntier(l.montant, 0, 100000);
      if (montant === null) return { erreur: "Livraison : montant en cents, de 0 à 100 000 (1 000 $)." };
      const dmin = l.delai_min == null ? null : bqEntier(l.delai_min, 1, 60), dmax = l.delai_max == null ? null : bqEntier(l.delai_max, 1, 60);
      if ((l.delai_min != null && dmin === null) || (l.delai_max != null && dmax === null) || (dmin && dmax && dmin > dmax)) return { erreur: "Livraison : délais en jours ouvrables, de 1 à 60 (minimum ≤ maximum)." };
      v.livraison = { montant, libelle: bqLigne(l.libelle, 80) || "Livraison", ...(dmin ? { delai_min: dmin } : {}), ...(dmax ? { delai_max: dmax } : {}) };
    }
  }
  if (a("cueillette")) v.cueillette = bqLigne(b.cueillette, 100);
  if (a("frais_pct")) {
    const f = typeof b.frais_pct === "number" ? Math.round(b.frais_pct * 100) / 100 : NaN;
    if (!(f >= 0 && f <= 20)) return { erreur: "Frais de plateforme : pourcentage de 0 à 20 (0 par défaut)." };
    v.frais_pct = f;
  }
  if (a("cgv_url")) { const u = bqHttps(b.cgv_url, 300); if (u === null) return { erreur: "Conditions de vente : adresse https complète (ex. https://client.ca/conditions-de-vente/)." }; v.cgv_url = u; }
  if (a("case_cgv")) v.case_cgv = bqVrai(b.case_cgv);
  if (v.case_cgv && !v.cgv_url) return { erreur: "La case « J'accepte les conditions de vente » demande l'adresse des conditions de vente (cgv_url)." };
  if (a("page_merci")) {
    const p = bqLigne(b.page_merci, 120) || "/merci-commande/";
    if (!/^\/[A-Za-z0-9\-._~/]*$/.test(p) || p.includes("//") || p.includes("..")) return { erreur: "Page de remerciement : chemin du site, ex. /merci-commande/." };
    v.page_merci = p;
  }
  if (a("courriel_commandes")) { const c = bqLigne(b.courriel_commandes, 254); if (c && !bqCourrielValide(c)) return { erreur: "Courriel des commandes invalide." }; v.courriel_commandes = c; }
  return { reglages: v };
}

/** Un produit du catalogue. Avec ex (produit existant), un champ absent garde sa valeur. */
export function bqValiderProduit(p, ex = null, ordre = 0) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return { erreur: "Produit invalide." };
  const sku = bqLigne(p.sku, 41).toLowerCase();
  if (!BQ_SKU.test(sku)) return { erreur: `Code de produit (sku) invalide : « ${bqLigne(p.sku, 41)} » (lettres minuscules, chiffres, - et _, 40 caractères au plus).` };
  const a = k => Object.prototype.hasOwnProperty.call(p, k), x = ex || {}, o = { sku };
  o.nom = a("nom") ? bqLigne(p.nom, 120) : x.nom || "";
  if (!o.nom) return { erreur: `Produit ${sku} : nom manquant.` };
  o.description = a("description") ? (typeof p.description === "string" ? p.description.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "").trim().slice(0, 500) : "") : x.description || "";
  o.prix = a("prix_cents") ? p.prix_cents : x.prix;
  if (!Number.isInteger(o.prix) || o.prix < 1 || o.prix > BQ_TOTAL_MAX) return { erreur: `Produit ${sku} : prix_cents doit être un nombre entier de cents (ex. 1500 pour 15,00 $).` };
  const img = a("image") ? bqHttps(p.image, 500) : x.image || "";
  if (img === null) return { erreur: `Produit ${sku} : image en https seulement.` };
  o.image = img;
  o.actif = a("actif") ? (p.actif === false || p.actif === 0 ? 0 : 1) : x.actif ?? 1;
  o.stock = a("stock") ? p.stock : x.stock ?? null;
  if (o.stock !== null && bqEntier(o.stock, 0, 1000000) === null) return { erreur: `Produit ${sku} : stock vide (illimité) ou nombre entier de 0 à 1 000 000.` };
  o.ordre = a("ordre") && bqEntier(p.ordre, 0, 100000) !== null ? p.ordre : x.ordre ?? ordre;
  return { produit: o };
}

/** Panier envoyé par le navigateur : seulement des codes et des quantités. Les prix ne sont jamais lus. */
export function bqValiderPanier(b) {
  if (!b || !Array.isArray(b.lignes) || !b.lignes.length) return { erreur: "Votre panier est vide.", code: "invalide" };
  if (b.lignes.length > BQ_MAX_LIGNES) return { erreur: `Une commande compte au plus ${BQ_MAX_LIGNES} produits différents.`, code: "invalide" };
  const m = new Map();
  for (const l of b.lignes) {
    const sku = l && typeof l.sku === "string" ? l.sku.trim().toLowerCase() : "", q = l ? l.qte : null;
    if (!BQ_SKU.test(sku) || !Number.isInteger(q) || q < 1 || q > BQ_QTE_MAX) return { erreur: `Panier invalide : chaque ligne a un produit et une quantité de 1 à ${BQ_QTE_MAX}.`, code: "invalide" };
    m.set(sku, (m.get(sku) || 0) + q);
  }
  for (const q of m.values()) if (q > BQ_QTE_MAX) return { erreur: `Quantité maximale : ${BQ_QTE_MAX} par produit.`, code: "invalide" };
  return { lignes: [...m].map(([sku, qte]) => ({ sku, qte })) };
}

/** Montant de la livraison facturé : quand la boutique perçoit les taxes, la livraison les comprend (Checkout n'applique pas
 *  les taux manuels à la livraison) ; le libellé le dit et le courriel au marchand détaille la TPS et la TVQ. */
export function bqLivraisonFacturee(reg) {
  if (!reg.livraison) return null;
  const m = reg.livraison.montant;
  if (!reg.taxes || !m) return { montant: m, tps: 0, tvq: 0 };
  const tps = Math.round(m * BQ_TAUX.tps / 100), tvq = Math.round(m * BQ_TAUX.tvq / 100);
  return { montant: m + tps + tvq, tps, tvq };
}

/** TPS et TVQ comprises dans un montant taxes incluses (livraison), pour le courriel au marchand. */
export function bqTaxesIncluses(ttc) {
  const base = Math.round(ttc / (1 + (BQ_TAUX.tps + BQ_TAUX.tvq) / 100)), tps = Math.round(base * BQ_TAUX.tps / 100);
  return { base, tps, tvq: ttc - base - tps };
}

/** Paramètres de la Checkout Session (paiement direct sur le compte du marchand). Fonction pure : testée telle quelle. */
export function bqParamsSession({ site, reg, lignes, taxes, succes, annulation, panier, frais }) {
  const p = {
    mode: "payment", locale: "fr-CA", success_url: succes, cancel_url: annulation, client_reference_id: panier,
    // codes promo créés par le marchand dans son tableau de bord Stripe (réglage codes_promo: false pour les retirer)
    ...(reg && reg.codes_promo === false ? {} : { allow_promotion_codes: true }),
    line_items: lignes.map(l => ({
      quantity: l.qte,
      price_data: { currency: "cad", unit_amount: l.prix,
        product_data: { name: l.nom, ...(l.description ? { description: l.description.slice(0, 500) } : {}), ...(l.image ? { images: [l.image] } : {}), metadata: { sku: l.sku } } },
      ...(taxes ? { tax_rates: taxes } : {})
    })),
    metadata: { site: site.id, panier, plateforme: "lmsdigital" },
    payment_intent_data: { description: ("Commande en ligne · " + bqNom(site)).slice(0, 300), metadata: { site: site.id, panier }, ...(frais > 0 ? { application_fee_amount: frais } : {}) }
  };
  const liv = bqLivraisonFacturee(reg);
  if (liv) {
    p.shipping_address_collection = { allowed_countries: ["CA"] };
    const est = reg.livraison.delai_min || reg.livraison.delai_max
      ? { delivery_estimate: { ...(reg.livraison.delai_min ? { minimum: { unit: "business_day", value: reg.livraison.delai_min } } : {}), ...(reg.livraison.delai_max ? { maximum: { unit: "business_day", value: reg.livraison.delai_max } } : {}) } } : {};
    p.shipping_options = [{ shipping_rate_data: { type: "fixed_amount", fixed_amount: { amount: liv.montant, currency: "cad" },
      display_name: (reg.livraison.libelle + (reg.taxes && liv.montant ? " (TPS et TVQ incluses)" : "")).slice(0, 100), metadata: { mode: "livraison" }, ...est } }];
    if (reg.cueillette) p.shipping_options.push({ shipping_rate_data: { type: "fixed_amount", fixed_amount: { amount: 0, currency: "cad" }, display_name: reg.cueillette.slice(0, 100), metadata: { mode: "cueillette" } } });
  }
  const textes = [];
  if (!liv && reg.cueillette) textes.push("Cueillette : " + reg.cueillette + ".");
  if (reg.cgv_url && !reg.case_cgv) textes.push(`En payant, vous acceptez les [conditions de vente](${reg.cgv_url}) de ${bqNom(site)}.`);
  if (textes.length) p.custom_text = { submit: { message: textes.join(" ").slice(0, 1200) } };
  if (reg.cgv_url && reg.case_cgv) {
    // La case exige aussi l'adresse des conditions dans les « Coordonnées publiques » du compte Stripe du marchand.
    p.consent_collection = { terms_of_service: "required" };
    p.custom_text = { ...(p.custom_text || {}), terms_of_service_acceptance: { message: `J'accepte les [conditions de vente](${reg.cgv_url}) de ${bqNom(site)}.` } };
  }
  return p;
}

/* ------------------------------------------------------------------ limites anti-abus */
async function bqLimites(env, cles, plafonds, durees) {
  const r = (await env.DB.prepare(BQ_SQL.limites).bind(cles[0], cles[1] || "-").first()) || {};
  if ((r.a || 0) >= plafonds[0] || (cles[1] && (r.b || 0) >= plafonds[1])) return null;
  const maintenant = Date.now();
  return cles.map((c, i) => env.DB.prepare(BQ_SQL.compter).bind(c, new Date(maintenant + durees[i]).toISOString()));
}

/* ------------------------------------------------------------------ catalogue et panier (public) */
async function bqCatalogue(req, env, o, id) {
  await o.assurerTables(env);
  const row = await env.DB.prepare(BQ_SQL.site).bind(id).first();
  const h = bqCors(row, req.headers.get("Origin") || "");
  if (req.method === "OPTIONS") return new Response(null, { status: h["Access-Control-Allow-Origin"] ? 204 : 403, headers: h });
  if (!row || !Number(row.site_actif)) return bqJson({ ok: false, erreur: "Boutique introuvable." }, 404, h);
  const v = bqVue(row);
  const { results } = await env.DB.prepare(BQ_SQL.produitsActifs).bind(id).all();
  const actif = !!(v.acct && v.statut === "actif" && v.reg.ouverte && bqPret(env, v.test));
  const liv = bqLivraisonFacturee(v.reg);
  return bqJson({ ok: true, actif, test: v.test || undefined, devise: "CAD", taxes: !!v.reg.taxes,
    livraison: liv ? { montant: liv.montant, libelle: v.reg.livraison.libelle } : null, cueillette: v.reg.cueillette || null, conditions: v.reg.cgv_url || null,
    produits: (results || []).map(x => ({ sku: x.sku, nom: x.nom, prix: x.prix, ...(x.image ? { image: x.image } : {}), disponible: x.stock == null || x.stock > 0, ...(x.stock != null ? { max: Math.min(BQ_QTE_MAX, x.stock) } : {}) })) },
    200, { ...h, "Cache-Control": "public, max-age=120" });
}

async function bqPanier(req, env, ctx, o, id) {
  await o.assurerTables(env);
  const row = await env.DB.prepare(BQ_SQL.site).bind(id).first();
  const origine = req.headers.get("Origin") || "", h = bqCors(row, origine);
  if (req.method === "OPTIONS") return new Response(null, { status: h["Access-Control-Allow-Origin"] ? 204 : 403, headers: h });
  if (!row || !Number(row.site_actif)) return bqJson({ ok: false, erreur: "Boutique introuvable." }, 404, h);
  if (!h["Access-Control-Allow-Origin"]) return bqJson({ ok: false, erreur: "Origine non autorisée." }, 403, h);
  const v = bqVue(row);
  if (!bqPret(env, v.test) || !v.acct || v.statut !== "actif" || !v.reg.ouverte)
    return bqJson({ ok: false, indisponible: true, code: "bientot", erreur: "La boutique n'accepte pas encore les paiements en ligne. Réessayez bientôt ou écrivez-nous." }, 503, h);
  if (!(req.headers.get("Content-Type") || "").includes("application/json")) return bqJson({ ok: false, erreur: "JSON attendu." }, 415, h);
  const { b, trop } = await bqCorps(req, BQ_MAX_OCTETS);
  if (trop) return bqJson({ ok: false, code: "invalide", erreur: "Panier trop volumineux." }, 413, h);
  const val = bqValiderPanier(b);
  if (val.erreur) return bqJson({ ok: false, code: val.code, erreur: val.erreur }, 400, h);

  // Les prix, les noms et la disponibilité viennent du catalogue du serveur, jamais du navigateur.
  const { results } = await env.DB.prepare(BQ_SQL.produitsPanier(val.lignes.length)).bind(id, ...val.lignes.map(l => l.sku)).all();
  const parSku = new Map((results || []).map(x => [x.sku, x]));
  const indisponibles = [], lignes = [];
  for (const l of val.lignes) {
    const p = parSku.get(l.sku);
    if (!p || !Number(p.actif) || (p.stock != null && p.stock < l.qte)) { indisponibles.push(l.sku); continue; }
    lignes.push({ sku: l.sku, qte: l.qte, prix: p.prix, nom: p.nom, description: p.description || "", image: p.image || "" });
  }
  if (indisponibles.length) return bqJson({ ok: false, code: "indisponible", indisponibles, erreur: "Certains produits ne sont plus disponibles (ou pas dans la quantité demandée). Votre panier a été mis à jour." }, 409, h);
  const sousTotal = lignes.reduce((t, l) => t + l.prix * l.qte, 0);
  if (sousTotal < BQ_TOTAL_MIN) return bqJson({ ok: false, code: "invalide", erreur: "Le total doit être d'au moins 0,50 $." }, 400, h);
  if (sousTotal > BQ_TOTAL_MAX) return bqJson({ ok: false, code: "invalide", erreur: "Montant trop élevé pour un paiement en ligne : écrivez-nous." }, 400, h);

  // Limites : par visiteur (empreinte d'IP tronquée) et par site, par jour.
  const ip = (await o.hacher("boutique|" + fiIp(req), env.SEL_IP)).slice(0, 32);      // IPv6 : préfixe /64 (fiabilite.js)
  const maintenant = new Date(), jour = maintenant.toISOString().slice(0, 10), tranche = Math.floor(+maintenant / 600e3);
  const ecrire = await bqLimites(env, ["p|" + id + "|" + ip + "|" + tranche, "j|" + id + "|" + jour], [BQ_PANIERS_IP, BQ_PANIERS_JOUR], [1200e3, 2 * 864e5]);
  if (!ecrire) return bqJson({ ok: false, code: "limite", erreur: "Trop de tentatives de paiement. Réessayez dans quelques minutes, ou communiquez directement avec le commerce." }, 429, { ...h, "Retry-After": "600" });

  const panier = nouveauJeton(), frais = Math.round(sousTotal * (v.reg.frais_pct || 0) / 100);
  await bqLot(env, [env.DB.prepare(BQ_SQL.panier).bind(panier, id, JSON.stringify(lignes.map(({ sku, qte, prix, nom }) => ({ sku, qte, prix, nom }))), sousTotal, frais, v.test ? 1 : 0, maintenant.toISOString()), ...ecrire]);

  // Adresses de retour : seulement sur un domaine du site (l'aperçu garde son dossier).
  const base = origine === APERCU ? APERCU + "/" + id : origine;
  let annulation = base + "/";
  try { const u = new URL(String(b.retour || "")); if (originesSite(row).has(u.origin) && (u.origin !== APERCU || u.pathname.startsWith("/" + id + "/"))) { u.hash = ""; annulation = u.href; } } catch { /* retour absent ou invalide */ }
  const succes = base + v.reg.page_merci + "?lms_panier=paye";
  try {
    const taxes = v.reg.taxes ? await bqTaxes(env, v) : null;
    const s = await bqAppel(env, v.test, "POST", "checkout/sessions", bqParamsSession({ site: row, reg: v.reg, lignes, taxes, succes, annulation, panier, frais }), { compte: v.acct, idem: "lms-bq-panier-" + panier });
    if (!s.url) throw new ErreurStripe("Session sans adresse.", 502);
    return bqJson({ ok: true, url: s.url }, 200, h);
  } catch (e) {
    console.log("Boutique " + id + " : Checkout refusé :", e && e.message);
    return bqJson({ ok: false, code: "stripe", erreur: "Le paiement en ligne est momentanément indisponible. Réessayez dans quelques minutes." }, 502, h);
  }
}

/** Taux de TPS et de TVQ du marchand : créés une fois sur SON compte (numéros dans le libellé), gardés en D1, refaits si les numéros changent. */
async function bqTaxes(env, v) {
  const sig = [v.reg.tps_no, v.reg.tvq_no].join("|");
  let t = null; try { t = JSON.parse(v.taxesIds || "null"); } catch { t = null; }
  if (t && t.sig === sig && t.tps && t.tvq) return [t.tps, t.tvq];
  const idem = "lms-bq-taxe-" + v.acct + "-" + sig.replace(/\|/g, "-").replace(/[^0-9A-Z-]/g, "");
  const tps = await bqAppel(env, v.test, "POST", "tax_rates", { display_name: ("TPS " + v.reg.tps_no).slice(0, 50), inclusive: false, percentage: BQ_TAUX.tps,
    country: "CA", jurisdiction: "CA", tax_type: "gst", description: "TPS · boutique LMS Digital" }, { compte: v.acct, idem: idem + "-tps" });
  const tvq = await bqAppel(env, v.test, "POST", "tax_rates", { display_name: ("TVQ " + v.reg.tvq_no).slice(0, 50), inclusive: false, percentage: BQ_TAUX.tvq,
    country: "CA", state: "QC", jurisdiction: "QC", tax_type: "qst", description: "TVQ · boutique LMS Digital" }, { compte: v.acct, idem: idem + "-tvq" });
  t = { tps: tps.id, tvq: tvq.id, sig };
  await env.DB.prepare(BQ_SQL.taxes(v.test)).bind(v.id, v.acct, JSON.stringify(t)).run();
  return [t.tps, t.tvq];
}

/* ------------------------------------------------------------------ intégration du marchand (lien envoyé par courriel) */
const BQ_ENTETES_PAGE = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://*.stripe.com; base-uri 'none'; frame-ancestors 'none'" };
function bqPage(titre, corps, status = 200) {
  return new Response(`<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${bqEchap(titre)} · LMS Digital</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F7F7F5;color:#18181B;font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;padding:20px}main{max-width:540px;background:#fff;border:1px solid #E6E4DF;border-radius:16px;padding:32px}
h1{font-size:24px;line-height:1.25;margin:0 0 12px}ul{padding-left:20px}.mut{color:#52525B;font-size:14px}a{color:#1D4ED8}.btn{display:inline-block;min-height:48px;padding:12px 20px;border:0;border-radius:10px;background:#18181B;color:#fff;font:inherit;font-weight:600;cursor:pointer;text-decoration:none}
.btn:focus-visible{outline:3px solid #1D4ED8;outline-offset:2px}.ok{display:inline-block;padding:2px 10px;border-radius:99px;background:#DCFCE7;color:#166534;font-size:14px;font-weight:600}</style></head>
<body><main>${corps}<p class="mut">LMS Digital · <a href="mailto:info@lmsdigital.ca">info@lmsdigital.ca</a> · 819 921-2085</p></main></body></html>`, { status, headers: BQ_ENTETES_PAGE });
}
const bqPageIntrouvable = () => bqPage("Lien expiré", "<h1>Ce lien n'est plus valide</h1><p>Il a expiré ou un nouveau lien vous a été envoyé. Écrivez-nous et nous vous en enverrons un autre.</p>", 404);

/** Ligne du site si le jeton du lien d'intégration est bon et pas expiré. */
async function bqParJeton(env, id, jeton) {
  if (!jetonValide(jeton)) return null;
  const row = await env.DB.prepare(BQ_SQL.site).bind(id).first();
  if (!row || !row.jeton_hash || !row.jeton_expire || new Date(row.jeton_expire) < new Date()) return null;
  return row.jeton_hash === (await bqHash(jeton)) ? row : null;
}

async function bqIntegration(req, env, ctx, o, id, jeton) {
  await o.assurerTables(env);
  const row = await bqParJeton(env, id, jeton);
  if (!row) return bqPageIntrouvable();
  const v = bqVue(row), nom = bqEchap(bqNom(row));
  if (!v.acct) return bqPageIntrouvable();
  if (req.method === "GET") {
    if (v.statut === "actif") return bqPage("Compte branché", `<h1>Votre compte Stripe est branché</h1><p><span class="ok">Paiements actifs</span></p><p>La boutique de ${nom} peut encaisser : l'argent de vos ventes va directement dans votre compte Stripe, puis dans votre compte bancaire. LMS Digital n'y a jamais accès.</p><p>Vos ventes, vos remboursements et vos virements se gèrent dans votre <a href="https://dashboard.stripe.com/">tableau de bord Stripe</a>.</p>`);
    return bqPage("Brancher votre boutique", `<h1>Brancher la boutique de ${nom} à votre compte Stripe</h1>
<p>Vos clients paieront sur la page sécurisée de Stripe et <b>l'argent de vos ventes ira directement dans votre compte bancaire</b>. LMS Digital n'y a jamais accès et ne voit jamais les numéros de carte.</p>
<p>Stripe vous demandera :</p><ul><li>les renseignements de votre entreprise (nom légal, adresse, site Web) ;</li><li>une pièce d'identité du responsable ;</li><li>le compte bancaire où recevoir vos ventes.</li></ul>
<p>Comptez une dizaine de minutes. Vous pouvez faire une pause et reprendre plus tard avec ce même lien.</p>
<form method="post"><button class="btn" type="submit">Ouvrir le formulaire sécurisé de Stripe</button></form>
<p class="mut">Stripe prélève ses frais de traitement sur chaque vente, selon son tarif. Ce lien est personnel : ne le transférez pas.</p>${v.test ? "<p class=\"mut\"><b>Mode test</b> : inscription avec les données de test de Stripe (aucun argent réel).</p>" : ""}`);
  }
  if (req.method !== "POST") return bqJson({ ok: false, erreur: "Méthode non permise." }, 405);
  const ecrire = await bqLimites(env, ["i|" + id + "|" + Math.floor(Date.now() / 3600e3)], [BQ_LIENS_HEURE], [7200e3]);
  if (!ecrire) return bqPage("Trop d'essais", "<h1>Trop d'essais</h1><p>Attendez une heure, puis rouvrez le lien reçu par courriel. Besoin d'aide ? Écrivez à info@lmsdigital.ca.</p>", 429);
  await bqLot(env, ecrire);
  const origine = new URL(req.url).origin, chemin = origine + "/boutique/" + id;
  try {
    // Lien Stripe à usage unique, valide quelques minutes : créé au clic, jamais envoyé par courriel (recommandation de Stripe).
    const l = await bqAppel(env, v.test, "POST", "account_links", { account: v.acct, type: "account_onboarding", collection_options: { fields: "eventually_due" },
      refresh_url: chemin + "/integration/" + jeton, return_url: chemin + "/retour/" + jeton });
    if (!/^https:\/\//.test(l.url || "")) throw new ErreurStripe("Lien sans adresse.", 502);
    return Response.redirect(l.url, 303);
  } catch (e) {
    console.log("Boutique " + id + " : lien d'intégration refusé :", e && e.message);
    return bqPage("Stripe ne répond pas", "<h1>Stripe ne répond pas pour l'instant</h1><p>Réessayez dans quelques minutes avec le même lien. Si le problème continue, écrivez-nous.</p>", 502);
  }
}

async function bqRetour(req, env, ctx, o, id, jeton) {
  await o.assurerTables(env);
  const row = await bqParJeton(env, id, jeton);
  if (!row) return bqPageIntrouvable();
  const v = bqVue(row), nom = bqEchap(bqNom(row));
  if (!v.acct) return bqPageIntrouvable();
  let statut = v.statut;
  const ecrire = await bqLimites(env, ["i|" + id + "|" + Math.floor(Date.now() / 3600e3)], [BQ_LIENS_HEURE], [7200e3]);
  if (ecrire) {
    await bqLot(env, ecrire);
    try { statut = await bqMajCompte(env, ctx, o, v, await bqAppel(env, v.test, "GET", "accounts/" + v.acct)); } catch (e) { console.log("Boutique " + id + " : compte illisible :", e && e.message); }
  }
  if (statut === "actif") return bqPage("Compte branché", `<h1>Merci, votre compte est branché !</h1><p><span class="ok">Paiements actifs</span></p><p>La boutique de ${nom} peut maintenant encaisser. L'argent de vos ventes va directement dans votre compte Stripe. Nous terminons la mise en ligne et vous écrivons dès que la boutique est ouverte.</p>`);
  const suite = `<form method="post" action="/boutique/${bqEchap(id)}/integration/${bqEchap(jeton)}"><button class="btn" type="submit">Reprendre l'inscription chez Stripe</button></form>`;
  if (statut === "verification") return bqPage("Vérification en cours", `<h1>Merci ! Stripe vérifie vos renseignements</h1><p>C'est souvent immédiat, parfois quelques jours. Si Stripe a besoin d'autre chose, vous recevrez un courriel de sa part, et vous pourrez reprendre ici :</p>${suite}`);
  return bqPage("Inscription à terminer", `<h1>Il manque encore quelques renseignements</h1><p>Votre inscription chez Stripe n'est pas terminée. Reprenez où vous étiez :</p>${suite}`);
}

/** Met à jour le statut du compte (objet Account de Stripe) ; avise LMS quand la boutique devient prête à encaisser. */
async function bqMajCompte(env, ctx, o, v, compte) {
  const statut = bqStatut(compte);
  await env.DB.prepare(BQ_SQL.statut(v.test)).bind(v.id, v.acct, statut, new Date().toISOString()).run();
  if (statut === "actif" && v.statut !== "actif") {
    const corps = [`Le compte Stripe de ${bqNom(v)} (${v.id}) peut maintenant encaisser${v.test ? " (MODE TEST)" : ""}.`, `Compte connecté : ${v.acct}`, "",
      "Suite (PROCEDURES.md, « Brancher une boutique ») : produits importés, script du panier sur le site, achat-test en mode test, puis ouverture.", "", "— Le serveur api.lmsdigital.ca"].join("\n");
    const p = o.envoyerCourriel(env, { priorite: "bas", a: env.NOTIFIER || "info@lmsdigital.ca", nom: "LMS Digital", objet: `Boutique prête à encaisser · ${bqNom(v)}${v.test ? " (test)" : ""}`, corps })
      .catch(e => console.log("Boutique : avis de compte actif :", e && e.message));
    if (ctx && ctx.waitUntil) ctx.waitUntil(p); else await p;
  }
  return statut;
}

/* ------------------------------------------------------------------ webhook Connect */
async function bqWebhook(req, env, ctx, o) {
  const secrets = bqSecrets(env);
  if (!secrets.length) return bqJson({ ok: false, erreur: "Webhook Connect pas encore activé (STRIPE_CONNECT_WEBHOOK_SECRET)." }, 503);
  const corps = await fiLireBorne(req, BQ_MAX_OCTETS_WEBHOOK);
  if (corps === null || corps.length > BQ_MAX_OCTETS_WEBHOOK) return bqJson({ ok: false, erreur: "Événement trop volumineux." }, 413);
  const sig = req.headers.get("Stripe-Signature");
  let ok = false;
  for (const s of secrets) if (!ok && await verifierSignature(s, sig, corps)) ok = true;   // HMAC SHA-256, tolérance de 5 minutes
  if (!ok) return bqJson({ ok: false, erreur: "Signature invalide." }, 400);
  let ev; try { ev = JSON.parse(corps); } catch { return bqJson({ ok: false, erreur: "JSON invalide." }, 400); }
  if (!ev || typeof ev !== "object") return bqJson({ ok: false, erreur: "JSON invalide." }, 400);
  const acct = typeof ev.account === "string" ? ev.account : "";
  if (!acct || !/^acct_[A-Za-z0-9]{1,64}$/.test(acct)) return bqJson({ ok: true, ignore: "sans compte connecté" });
  await o.assurerTables(env);
  const row = await env.DB.prepare(BQ_SQL.parCompte).bind(acct).first();
  if (!row) return bqJson({ ok: true, ignore: "compte inconnu" });
  const test = row.acct_test === acct;
  const v = { ...bqVue(row), test, acct, statut: (test ? row.statut_test : row.statut) || "aucun", taxesIds: test ? row.taxes_test : row.taxes };
  const obj = (ev.data && ev.data.object) || {};
  if (!BQ_EVENEMENTS.test(String(ev.type || ""))) return bqJson({ ok: true });     // événement qui ne nous sert pas : rien à noter
  // Une seule fois par événement (fiabilite.js, fiUneFois) : un double de Stripe ne renvoie ni l'avis de déconnexion ni la commande.
  let x;
  try { x = await fiUneFois(env, "connect", ev, () => bqEvenement(env, ctx, o, v, obj, ev, test, acct)); }
  catch (e) { console.log("Boutique : webhook " + String(ev.id || "").slice(0, 80) + " :", e && e.message); return bqJson({ ok: false, erreur: "Erreur temporaire : Stripe renverra l'événement." }, 500); }
  if (x.etat === "deja") return bqJson({ ok: true, doublon: true });
  if (x.etat === "en_cours") return bqJson({ ok: false, erreur: "Événement en cours de traitement : Stripe le renverra." }, 409, { "Retry-After": "60" });
  return bqJson({ ok: true });
}
const BQ_EVENEMENTS = /^(account\.updated|account\.application\.deauthorized|checkout\.session\.(completed|async_payment_succeeded|async_payment_failed|expired))$/;
/** Effets d'un événement d'un compte connecté (bqWebhook), une seule fois par événement. */
async function bqEvenement(env, ctx, o, v, obj, ev, test, acct) {
  if (ev.type === "account.updated") await bqMajCompte(env, ctx, o, v, obj);
  else if (ev.type === "account.application.deauthorized") {
    await env.DB.prepare(BQ_SQL.deconnecter(test)).bind(acct, new Date().toISOString()).run();
    ctx.waitUntil(o.envoyerCourriel(env, { priorite: "normal", a: env.NOTIFIER || "info@lmsdigital.ca", nom: "LMS Digital", objet: `Boutique déconnectée · ${bqNom(v)}`,
      corps: `Le marchand ${bqNom(v)} (${v.id}) a déconnecté son compte Stripe (${acct}) de LMS Digital${test ? " (mode test)" : ""}. La boutique ne peut plus encaisser.\nPour la rebrancher : /admin › Boutiques › Envoyer le lien d'intégration (un nouveau compte connecté est créé).\n\n— Le serveur api.lmsdigital.ca` })
      .catch(e => console.log("Boutique : avis de déconnexion :", e && e.message)));
  } else if (/^checkout\.session\.(completed|async_payment_succeeded|async_payment_failed)$/.test(ev.type)) await bqCommande(env, ctx, o, v, obj, ev);
  else if (ev.type === "checkout.session.expired") {
    const pa = obj.metadata && obj.metadata.panier;
    if (jetonValide(pa)) await env.DB.prepare(BQ_SQL.panierOublier).bind(pa, v.id).run();
  }
}

/** Commande : enregistrée une seule fois par session (idempotente), courriel au marchand quand elle devient payée. */
async function bqCommande(env, ctx, o, v, s, ev) {
  if (typeof s.id !== "string" || !/^cs_[A-Za-z0-9_]{1,250}$/.test(s.id) || (s.mode && s.mode !== "payment")) return;
  const meta = s.metadata || {};
  if (meta.site && meta.site !== v.id) { console.log("Boutique : session " + s.id + " d'un autre site (" + meta.site + "), ignorée."); return; }
  const statut = ev.type === "checkout.session.async_payment_failed" ? "echec"
    : ev.type === "checkout.session.async_payment_succeeded" || s.payment_status === "paid" || s.payment_status === "no_payment_required" ? "payee" : "en_attente";
  const pa = jetonValide(meta.panier) ? await env.DB.prepare(BQ_SQL.panierLire).bind(meta.panier, v.id).first() : null;
  let lignes = []; try { lignes = pa ? JSON.parse(pa.lignes) : []; } catch { lignes = []; }
  const td = s.total_details || {}, test = s.livemode === false || ev.livemode === false || v.test;
  const pi = typeof s.payment_intent === "string" ? s.payment_intent : (s.payment_intent && s.payment_intent.id) || null;
  const quand = new Date((Number(ev.created) || Date.now() / 1000) * 1000).toISOString();
  const res = await env.DB.prepare(BQ_SQL.commande).bind(s.id, v.id, v.acct, statut, JSON.stringify(lignes), s.amount_subtotal ?? (pa ? pa.sous_total : null),
    td.amount_shipping ?? (s.shipping_cost && s.shipping_cost.amount_total) ?? 0, td.amount_tax ?? 0, s.amount_total ?? null, pa ? pa.frais : 0, test ? 1 : 0, pi, quand).run();
  if (!(res && res.meta && res.meta.changes) || statut !== "payee") return;
  // Payée pour la première fois : stock à jour, puis avis au marchand.
  const st = lignes.filter(l => l && BQ_SKU.test(l.sku) && Number.isInteger(l.qte)).map(l => env.DB.prepare(BQ_SQL.stock).bind(v.id, l.sku, l.qte));
  if (st.length) await bqLot(env, st);
  const c = bqCourrielCommande(v, s, lignes, test, pi);
  // Achat-test (mode test) : l'avis va à LMS, qui vérifie ; en mode réel, au marchand.
  const a = test ? env.NOTIFIER || "info@lmsdigital.ca" : v.reg.courriel_commandes || v.bq_courriel || v.courriel;
  if (!bqCourrielValide(a)) { console.log("Boutique " + v.id + " : aucun courriel valide pour l'avis de commande."); return; }
  const client = s.customer_details || {};
  ctx.waitUntil(o.envoyerCourriel(env, { priorite: "critique", a, nom: bqNom(v), objet: c.objet, corps: c.corps,
    ...(bqCourrielValide(client.email || "") ? { repondreA: client.email, repondreNom: bqLigne(client.name, 120) || client.email } : {}) })
    .catch(e => console.log("Boutique " + v.id + " : avis de commande :", e && e.message)));
}

/** Courriel « Nouvelle commande » au marchand (le client final n'est pas gardé par LMS : seulement dans ce courriel et chez Stripe). */
export function bqCourrielCommande(v, s, lignes, test, pi) {
  const cl = s.customer_details || {}, td = s.total_details || {};
  const ship = (s.collected_information && s.collected_information.shipping_details) || s.shipping_details || null;
  const adr = a => a ? [a.line1, a.line2, [a.city, a.state, a.postal_code].filter(Boolean).join(" "), a.country && a.country !== "CA" ? a.country : ""].map(x => bqLigne(x, 120)).filter(Boolean).join(", ") : "";
  const livraison = td.amount_shipping ?? (s.shipping_cost && s.shipping_cost.amount_total) ?? 0;
  const liv = v.reg.livraison ? bqLivraisonFacturee(v.reg) : null;
  const mode = !v.reg.livraison ? (v.reg.cueillette ? "Cueillette : " + v.reg.cueillette : "")
    : livraison === 0 && liv && liv.montant > 0 && v.reg.cueillette ? "Cueillette : " + v.reg.cueillette
      : "Livraison à : " + (ship ? [bqLigne(ship.name, 120), adr(ship.address)].filter(Boolean).join(", ") : "(voir le tableau de bord Stripe)");
  const qui = bqLigne(cl.name, 120) || bqLigne(cl.email, 160) || "client";
  const total = s.amount_total ?? null;
  const corps = [
    test ? "*** MODE TEST : aucun argent réel n'a été encaissé. ***\n" : "",
    `Nouvelle commande payée sur la boutique de ${bqNom(v)}.`, "",
    "Client :", "  " + [bqLigne(cl.name, 120), bqLigne(cl.email, 160), bqLigne(cl.phone, 40)].filter(Boolean).join(" · "),
    mode ? "  " + mode : "", "",
    "Articles :",
    ...(lignes.length ? lignes.map(l => `  - ${l.qte} × ${bqLigne(l.nom, 120)} (${l.sku}) : ${bqArgent(l.prix)} l'unité = ${bqArgent(l.prix * l.qte)}`) : ["  (détail dans votre tableau de bord Stripe)"]),
    "",
    `Sous-total : ${bqArgent(s.amount_subtotal)}`,
    v.reg.livraison || livraison ? `Livraison : ${bqArgent(livraison)}${v.reg.taxes && livraison ? (t => ` (dont TPS ${bqArgent(t.tps)} et TVQ ${bqArgent(t.tvq)})`)(bqTaxesIncluses(livraison)) : ""}` : "",
    v.reg.taxes ? `Taxes sur les articles (TPS et TVQ) : ${bqArgent(td.amount_tax)}` : "",
    `Total payé : ${bqArgent(total)}`, "",
    pi ? `Paiement dans votre tableau de bord Stripe : https://dashboard.stripe.com/${test ? "test/" : ""}payments/${pi}` : "",
    "Préparez la commande dans le délai annoncé sur votre site. Pour rembourser, passez par votre tableau de bord Stripe.",
    cl.email ? `Répondez à ce courriel pour écrire à ${qui}.` : "", "",
    "Transmis par LMS Digital. Les coordonnées de vos clients ne sont pas conservées par LMS Digital : elles restent dans votre compte Stripe."
  ].filter((x, i, a) => x !== "" || (i > 0 && a[i - 1] !== ""));
  return { objet: `${test ? "[TEST] " : ""}Nouvelle commande · ${bqArgent(total)} · ${qui}`.slice(0, 200), corps: corps.join("\n").replace(/^\n+/, "") };
}

/* ------------------------------------------------------------------ administration */
const bqIntegrationHtml = (origine, id) => `<script src="${origine}/boutique.js" data-site="${id}" defer></script>`;
function bqResume(row, nbs, ventes) {
  const reg = bqReglages(row.reglages);
  return { acct: row.acct || null, statut: row.statut || "aucun", acct_test: row.acct_test || null, statut_test: row.statut_test || "aucun", mode: reg.test ? "test" : "reel",
    courriel: row.bq_courriel || null, reglages: reg, lien_envoye: row.lien_envoye || null, lien_expire: row.jeton_expire || null,
    produits: (nbs && nbs.n) || 0, produits_actifs: (nbs && nbs.actifs) || 0, ventes_30j: { n: (ventes && ventes.n) || 0, total: (ventes && ventes.total) || 0 } };
}
async function bqAdminListe(req, env) {
  const u = new URL(req.url), voulu = u.searchParams.get("site"), origine = u.origin;
  const etat = { ok: true, cle: !!bqCle(env), cle_test: !!bqCle(env, true), webhook: !!String(env.STRIPE_CONNECT_WEBHOOK_SECRET || "").trim(), webhook_test: !!String(env.STRIPE_CONNECT_WEBHOOK_SECRET_TEST || "").trim(), script: origine + "/boutique.js", webhook_url: origine + "/stripe/connect/webhook" };
  if (voulu) {
    if (!ID_SITE.test(voulu)) return bqJson({ ok: false, erreur: "Site invalide." }, 400);
    const row = await env.DB.prepare(BQ_SQL.site).bind(voulu).first();
    if (!row) return bqJson({ ok: false, erreur: "Site introuvable." }, 404);
    const [{ results: ps }, { results: cs }] = await Promise.all([env.DB.prepare(BQ_SQL.produits).bind(voulu).all(), env.DB.prepare(BQ_SQL.commandes).bind(voulu).all()]);
    const produits = (ps || []).map(p => ({ sku: p.sku, nom: p.nom, description: p.description || "", prix_cents: p.prix, image: p.image || "", actif: !!Number(p.actif), stock: p.stock ?? null, ordre: p.ordre }));
    const commandes = (cs || []).map(c => { let l = []; try { l = JSON.parse(c.lignes || "[]"); } catch { l = []; } return { ...c, lignes: l, test: !!Number(c.test) }; });
    return bqJson({ ...etat, site: { id: row.id, nom: row.nom, domaines: bqDomaines(row), courriel: row.courriel }, boutique: row.statut == null ? null : bqResume(row, { n: produits.length, actifs: produits.filter(p => p.actif).length }),
      produits, commandes, integration: bqIntegrationHtml(origine, voulu) });
  }
  const [{ results: rs }, { results: ns }, { results: vs }] = await Promise.all([env.DB.prepare(BQ_SQL.liste).all(), env.DB.prepare(BQ_SQL.nbProduits).all(),
    env.DB.prepare(BQ_SQL.ventes).bind(new Date(Date.now() - 30 * 864e5).toISOString()).all()]);
  const nbDe = Object.fromEntries((ns || []).map(x => [x.site_id, x])), vDe = Object.fromEntries((vs || []).map(x => [x.site_id, x]));
  return bqJson({ ...etat, sites: (rs || []).map(r => ({ id: r.id, nom: r.nom, domaines: bqDomaines(r), courriel: r.courriel, site_actif: !!Number(r.site_actif),
    boutique: r.statut == null ? null : bqResume(r, nbDe[r.id], vDe[r.id]), integration: bqIntegrationHtml(origine, r.id) })) });
}

/** Crée le compte connecté s'il manque (propriétés d'un compte Standard), puis envoie le lien d'intégration (nouveau jeton, 30 jours). */
async function bqAdminLien(req, env, ctx, o, row, b) {
  const v = bqVue(row);
  if (!bqCle(env, v.test)) return bqJson({ ok: false, erreur: v.test ? "Mode test : collez d'abord la clé STRIPE_CONNECT_KEY_TEST dans Cloudflare." : "Collez d'abord la clé STRIPE_CONNECT_KEY (clé restreinte avec les permissions Connect) dans Cloudflare." }, 503);
  const c = b.courriel === undefined ? "" : bqLigne(b.courriel, 254);
  if (c && !bqCourrielValide(c)) return bqJson({ ok: false, erreur: "Courriel du marchand invalide." }, 400);
  // Mode test : le lien (données de test) va à LMS, qui fait l'inscription de test ; le courriel du marchand gardé en D1 ne change pas.
  const courriel = c || (v.test ? env.NOTIFIER || "info@lmsdigital.ca" : row.bq_courriel || row.courriel), garde = v.test ? row.bq_courriel || null : courriel;
  if (!bqCourrielValide(courriel)) return bqJson({ ok: false, erreur: "Courriel du marchand manquant : donnez « courriel »." }, 400);
  const quand = new Date().toISOString(), domaine = bqDomaines(row)[0];
  let acct = v.acct, cree = false;
  try {
    if (!acct || v.statut === "deconnecte") {
      const compte = await bqCreerCompte(env, v.test, { courriel, domaine, site: row, idem: "lms-bq-compte-" + row.id + "-" + (v.test ? "test-" : "") + quand.slice(0, 10) });
      if (!/^acct_/.test(compte.id || "")) throw new ErreurStripe("Compte sans identifiant.", 502);
      acct = compte.id; cree = true;
    }
  } catch (e) { return bqJson({ ok: false, erreur: "Stripe a refusé la création du compte : " + (e && e.message) }, e instanceof ErreurStripe && e.status >= 400 && e.status < 600 ? e.status : 502); }
  const jeton = nouveauJeton(), expire = new Date(Date.now() + BQ_JETON_JOURS * 864e5).toISOString();
  await bqLot(env, [env.DB.prepare(BQ_SQL.creer).bind(row.id, quand),
    ...(cree ? [env.DB.prepare(BQ_SQL.compte(v.test)).bind(row.id, acct, garde, quand)] : []),
    env.DB.prepare(BQ_SQL.lien).bind(row.id, garde, await bqHash(jeton), expire, quand)]);
  const lien = new URL(req.url).origin + "/boutique/" + row.id + "/integration/" + jeton, nom = bqNom(row);
  const corps = [`Bonjour,`, "",
    `La boutique en ligne de ${nom} est presque prête. Pour recevoir les paiements de vos clients, il reste à brancher votre propre compte Stripe : l'argent de vos ventes ira directement dans votre compte bancaire. LMS Digital n'y a jamais accès et ne voit jamais les numéros de carte.`, "",
    `Ouvrez votre lien personnel (valide ${BQ_JETON_JOURS} jours) :`, lien, "",
    "Stripe vous demandera les renseignements de votre entreprise, une pièce d'identité du responsable et le compte bancaire où recevoir vos ventes. Comptez une dizaine de minutes ; vous pouvez faire une pause et reprendre avec le même lien.",
    v.reg.frais_pct > 0 ? `\nLMS Digital prélève des frais de plateforme de ${String(v.reg.frais_pct).replace(".", ",")} % sur chaque vente, en plus des frais de traitement de Stripe.` : "Stripe prélève ses frais de traitement sur chaque vente, selon son tarif.",
    "", "Ce lien est personnel : ne le transférez pas.", "", "L'équipe LMS Digital", "info@lmsdigital.ca · 819 921-2085"].join("\n");
  let r = null;
  try { r = await o.envoyerCourriel(env, { priorite: "critique", a: courriel, nom, objet: `Branchez votre boutique à Stripe · ${nom}${v.test ? " (test)" : ""}`, corps }); } catch (e) { r = { ok: false, detail: e && e.message }; }
  const envoye = !!(r && r.ok);
  return bqJson({ ok: true, acct, cree, mode: v.test ? "test" : "reel", courriel, lien, expire, envoye,
    ...(envoye ? {} : { raison: r && r.saute ? "Courriels pas encore branchés (ZEPTO_TOKEN)" : r && r.plafond ? "Plafond quotidien des courriels atteint (le courriel partira demain)" : "Courriel non envoyé" + (r && r.detail ? " : " + r.detail : "") }) });
}

async function bqAdmin(req, env, ctx, o, action) {
  if (!(await o.autorise(req, env))) return bqJson({ ok: false, erreur: "Clé invalide." }, 401);
  await o.assurerTables(env);
  if (req.method === "GET" && action === "") return bqAdminListe(req, env);
  if (req.method !== "POST" || !["/lien", "/statut", "/reglages", "/produits"].includes(action)) return bqJson({ ok: false, erreur: "Introuvable." }, 404);
  const { b, trop } = await bqCorps(req, BQ_MAX_OCTETS_ADMIN);
  if (trop) return bqJson({ ok: false, erreur: "Envoi trop volumineux (300 Ko au plus) : importez en plusieurs fois." }, 413);
  if (!b) return bqJson({ ok: false, erreur: "JSON invalide." }, 400);
  const id = bqLigne(b.site_id, 41).toLowerCase();
  if (!ID_SITE.test(id)) return bqJson({ ok: false, erreur: "Identifiant de site invalide (ex. toitures-gagnon)." }, 400);
  const row = await env.DB.prepare(BQ_SQL.site).bind(id).first();
  if (!row) return bqJson({ ok: false, erreur: "Site introuvable : créez d'abord sa fiche (POST /admin/sites)." }, 404);
  const quand = new Date().toISOString();
  if (action === "/lien") return bqAdminLien(req, env, ctx, o, row, b);
  if (action === "/statut") {
    const v = bqVue(row);
    if (!v.acct) return bqJson({ ok: false, erreur: "Aucun compte connecté pour ce site : envoyez d'abord le lien d'intégration." }, 409);
    try { return bqJson({ ok: true, acct: v.acct, mode: v.test ? "test" : "reel", statut: await bqMajCompte(env, ctx, o, v, await bqAppel(env, v.test, "GET", "accounts/" + v.acct)) }); }
    catch (e) { return bqJson({ ok: false, erreur: "Stripe : " + (e && e.message) }, 502); }
  }
  if (action === "/reglages") {
    const { reglages, erreur } = bqValiderReglages(b, row.statut == null ? null : bqReglages(row.reglages));
    if (erreur) return bqJson({ ok: false, erreur }, 400);
    await bqLot(env, [env.DB.prepare(BQ_SQL.creer).bind(id, quand), env.DB.prepare(BQ_SQL.reglages).bind(id, JSON.stringify(reglages), quand)]);
    return bqJson({ ok: true, reglages, integration: bqIntegrationHtml(new URL(req.url).origin, id) });
  }
  // Produits : création, modification (un champ absent garde sa valeur) ou import complet (remplacer : les autres sont désactivés).
  if (!Array.isArray(b.produits) || !b.produits.length || b.produits.length > BQ_MAX_IMPORT) return bqJson({ ok: false, erreur: `produits : liste de 1 à ${BQ_MAX_IMPORT} produits.` }, 400);
  const { results } = await env.DB.prepare(BQ_SQL.produits).bind(id).all();
  const ex = new Map((results || []).map(p => [p.sku, p])), vus = new Set(), q = [env.DB.prepare(BQ_SQL.creer).bind(id, quand)];
  for (const [i, p] of b.produits.entries()) {
    const sku = p && typeof p.sku === "string" ? p.sku.trim().toLowerCase() : "";
    const { produit, erreur } = bqValiderProduit(p, ex.get(sku) || null, ex.has(sku) ? 0 : (results || []).length + i);
    if (erreur) return bqJson({ ok: false, erreur, index: i }, 400);
    if (vus.has(produit.sku)) return bqJson({ ok: false, erreur: `Code de produit en double : ${produit.sku}.`, index: i }, 400);
    vus.add(produit.sku);
    q.push(env.DB.prepare(BQ_SQL.produit).bind(id, produit.sku, produit.nom, produit.description || null, produit.prix, produit.image || null, produit.actif, produit.stock, produit.ordre, quand));
  }
  if (new Set([...ex.keys(), ...vus]).size > BQ_MAX_PRODUITS) return bqJson({ ok: false, erreur: `${BQ_MAX_PRODUITS} produits au plus par boutique.` }, 400);
  const retires = b.remplacer === true ? [...ex.values()].filter(p => !vus.has(p.sku) && Number(p.actif)).map(p => p.sku) : [];
  for (const sku of retires) q.push(env.DB.prepare(BQ_SQL.produitRetirer).bind(id, sku, quand));
  await bqLot(env, q);
  return bqJson({ ok: true, enregistres: vus.size, nouveaux: [...vus].filter(s => !ex.has(s)).length, desactives: retires.length });
}

/* ------------------------------------------------------------------ panier côté site (script autonome) */
/**
 * Script servi à GET /boutique.js, ajouté au site par une seule balise :
 *   <script src="https://api.lmsdigital.ca/boutique.js" data-site="<id>" defer></script>
 * Boutons : <button type="button" data-lms-produit="<sku>">Ajouter au panier</button> (data-lms-qte facultatif) ;
 * prix affichés par le serveur : <span data-lms-prix="<sku>"></span> ; bouton du site qui ouvre le panier : data-lms-panier.
 * Tiroir dans un Shadow DOM, construit avec le DOM (aucun innerHTML), styles par CSSOM (rien à permettre dans style-src).
 * Couleur : --lms-boutique-accent, sinon --accent, --couleur-accent, --primaire, --primary du site, sinon presque noir.
 * Panier gardé dans localStorage (codes et quantités seulement), en mémoire si le stockage est refusé.
 */
const BQ_SCRIPT = String.raw`/* Panier · LMS Digital · lmsdigital.ca · paiement sécurisé par Stripe */
(function () {
"use strict";
${TYPO_CLIENT}
if (window.lmsBoutique || !document.documentElement) return;
var moi = document.currentScript, SITE = moi ? moi.getAttribute("data-site") || "" : "";
if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(SITE)) { try { console.warn("Panier LMS Digital : attribut data-site manquant ou invalide."); } catch (e) {} return; }
var API = "https://api.lmsdigital.ca";
try { API = new URL(moi.src, location.href).origin; } catch (e) {}
window.lmsBoutique = { site: SITE };
var EN = /^en/i.test(document.documentElement.lang || "");
var T = EN ? {
  panier: "Cart", ouvrir: "Open the cart", art1: " item", artN: " items", titre: "Your cart", fermer: "Close the cart", vide: "Your cart is empty.",
  sousTotal: "Subtotal", tl: "Taxes and shipping calculated at the next step.", t: "Taxes calculated at the next step.", l: "Shipping calculated at the next step.",
  payer: "Checkout", attente: "Redirecting to payment…", securite: "Secure payment by Stripe: you will be redirected to its payment page.",
  ajoute: " added to the cart.", retire: " removed from the cart.", moins: "Decrease the quantity of ", plus: "Increase the quantity of ", qte: "Quantity of ",
  retirer: "Remove", retirerLong: "Remove from the cart: ", max: "Maximum quantity reached.", indisponible: "This product is no longer available.",
  bientot: "Online ordering opens soon.", reseau: "Connection failed. Please try again in a moment.", limite: "Too many attempts. Please try again in a few minutes, or contact the business directly."
} : {
  panier: "Panier", ouvrir: "Ouvrir le panier", art1: " article", artN: " articles", titre: "Votre panier", fermer: "Fermer le panier", vide: "Votre panier est vide.",
  sousTotal: "Sous-total", tl: "Taxes et livraison calculées à l'étape suivante.", t: "Taxes calculées à l'étape suivante.", l: "Livraison calculée à l'étape suivante.",
  payer: "Passer au paiement", attente: "Redirection vers le paiement…", securite: "Paiement sécurisé par Stripe : vous serez dirigé vers sa page de paiement.",
  ajoute: " ajouté au panier.", retire: " retiré du panier.", moins: "Diminuer la quantité de ", plus: "Augmenter la quantité de ", qte: "Quantité de ",
  retirer: "Retirer", retirerLong: "Retirer du panier : ", max: "Quantité maximale atteinte.", indisponible: "Ce produit n'est plus disponible.",
  bientot: "La boutique en ligne ouvre bientôt.", reseau: "Connexion impossible. Réessayez dans un instant.", limite: "Trop de tentatives. Réessayez dans quelques minutes, ou communiquez directement avec le commerce."
};
// typographie québécoise (espace insécable avant « : », dans « 12,50 $ »…) : libellés et messages en français seulement
var fr = function (t) { return EN || t == null ? t : lmsFr(t); };
if (!EN) for (var k in T) if (typeof T[k] === "string") T[k] = fr(T[k]);
var fmt = null;
try { fmt = new Intl.NumberFormat(EN ? "en-CA" : "fr-CA", { style: "currency", currency: "CAD" }); } catch (e) {}
function argent(c) { return fr(fmt ? fmt.format(c / 100) : (c / 100).toFixed(2) + " $"); }
var SKU = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/* panier : codes et quantités seulement (les prix viennent du serveur) */
var CLE = "lms-panier-" + SITE, lignes = [];
function propre(l) {
  var out = [], vus = {};
  if (!Array.isArray(l)) return out;
  for (var i = 0; i < l.length && out.length < 25; i++) {
    var x = l[i], s = x && typeof x.sku === "string" ? x.sku : "", q = x ? Number(x.qte) : 0;
    if (SKU.test(s) && q >= 1 && q <= 99 && q === Math.floor(q) && !vus[s]) { vus[s] = 1; out.push({ sku: s, qte: q }); }
  }
  return out;
}
function lire() { try { lignes = propre(JSON.parse(localStorage.getItem(CLE) || "[]")); } catch (e) { /* stockage refusé : le panier reste en mémoire */ } }
function garder() { try { localStorage.setItem(CLE, JSON.stringify(lignes)); } catch (e) {} }
lire();
try { if (new URLSearchParams(location.search).get("lms_panier") === "paye") { lignes = []; garder(); } } catch (e) {}

/* catalogue du serveur */
var CAT = null, P = {}, promesse = null;
function catalogue() {
  if (!promesse) promesse = fetch(API + "/boutique/" + encodeURIComponent(SITE) + "/catalogue", { mode: "cors", credentials: "omit" })
    .then(function (r) { return r.json(); })
    .then(function (j) {
      CAT = j && j.ok ? j : { actif: false, produits: [] }; P = {};
      (CAT.produits || []).forEach(function (p) { if (p && SKU.test(p.sku)) P[p.sku] = p; });
      var avant = lignes.length;
      lignes = lignes.filter(function (l) { return P[l.sku] && P[l.sku].disponible !== false; });
      lignes.forEach(function (l) { var m = P[l.sku].max || 99; if (l.qte > m) l.qte = m; });
      if (lignes.length !== avant) garder();
      marquer(); rendre(); return CAT;
    })
    .catch(function () { promesse = null; return null; });
  return promesse;
}
function nb() { var n = 0; lignes.forEach(function (l) { n += l.qte; }); return n; }
function boutons() { return document.querySelectorAll("[data-lms-produit]"); }

/* interface : Shadow DOM, construite avec le DOM */
var CSS = ":host{--ac:var(--lms-boutique-accent,var(--accent,var(--couleur-accent,var(--primaire,var(--primary,#18181B)))));--act:#fff;font-family:var(--lms-boutique-police,inherit)}" +
  "*,*::before,*::after{box-sizing:border-box}" +
  ".lancer,.tiroir{font-size:15px;line-height:1.45;font-family:inherit;letter-spacing:normal;text-transform:none}" +
  ".lancer{position:fixed;right:max(16px,env(safe-area-inset-right));bottom:max(16px,env(safe-area-inset-bottom));z-index:2147482990;display:flex;align-items:center;gap:8px;min-height:52px;padding:0 18px 0 14px;border:2px solid #fff;border-radius:999px;background:var(--ac);color:var(--act);font-weight:600;font-size:16px;cursor:pointer;box-shadow:0 6px 24px rgba(0,0,0,.22)}" +
  ".lancer.haut{bottom:84px}.lancer[hidden]{display:none}.lancer svg{width:22px;height:22px;flex:none}" +
  ".pastille{min-width:24px;height:24px;padding:0 6px;border-radius:99px;background:#fff;color:#18181B;font-size:13px;line-height:24px;text-align:center}" +
  ".voile{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.45)}.voile[hidden],.tiroir[hidden]{display:none}" +
  ".tiroir{position:fixed;top:0;right:0;bottom:0;z-index:2147483001;display:flex;flex-direction:column;width:min(420px,100vw);background:#fff;color:#18181B;box-shadow:-12px 0 40px rgba(0,0,0,.25)}" +
  "header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:14px 10px 14px 18px;border-bottom:1px solid #E4E4E7}" +
  "h2{margin:0;font-size:19px;line-height:1.3;font-weight:700}" +
  ".fermer{width:44px;height:44px;border:0;border-radius:10px;background:transparent;color:#18181B;font-size:28px;line-height:1;cursor:pointer}" +
  ".corps{flex:1;overflow-y:auto;padding:8px 18px;overscroll-behavior:contain}" +
  "ul{list-style:none;margin:0;padding:0}li{display:grid;grid-template-columns:1fr auto;gap:6px 12px;padding:14px 0;border-bottom:1px solid #F0F0F0}" +
  ".nom{font-weight:600;overflow-wrap:anywhere}.pu{color:#52525B;font-size:14px}.montant{font-weight:600;text-align:right;white-space:nowrap}" +
  ".qte{display:flex;align-items:center;gap:4px}.qte button{width:40px;height:40px;border:1px solid #A1A1AA;border-radius:9px;background:#fff;color:#18181B;font-size:20px;line-height:1;cursor:pointer}" +
  ".qte output{min-width:32px;text-align:center;font-weight:600}.qte button:disabled{opacity:.4;cursor:default}" +
  ".retirer{justify-self:end;align-self:center;border:0;background:none;padding:8px 0;color:#52525B;font:inherit;font-size:14px;text-decoration:underline;cursor:pointer}" +
  ".vide{color:#52525B;padding:24px 0;margin:0}" +
  "footer{padding:14px 18px max(16px,env(safe-area-inset-bottom));border-top:1px solid #E4E4E7;background:#FAFAF9}" +
  ".total{display:flex;justify-content:space-between;font-size:17px;font-weight:700;margin:0 0 2px}.note,.secu{margin:4px 0;color:#52525B;font-size:13.5px}" +
  ".erreur{margin:8px 0;padding:8px 10px;border-radius:8px;background:#FEF2F2;color:#991B1B;font-size:14px}.erreur:empty{display:none}" +
  ".payer{width:100%;min-height:50px;margin-top:8px;border:0;border-radius:10px;background:var(--ac);color:var(--act);font:inherit;font-size:16px;font-weight:700;cursor:pointer}" +
  ".payer:disabled,.payer[aria-disabled=true]{opacity:.5;cursor:default}" +
  ":focus-visible{outline:3px solid #1D4ED8;outline-offset:2px}" +
  ".sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}" +
  "@media print{.lancer,.tiroir,.voile{display:none!important}}";
function el(tag, attrs, texte) {
  var e = document.createElement(tag);
  if (attrs) for (var k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
  if (texte != null) e.textContent = texte;
  return e;
}
function icone() {
  var ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); s.setAttribute("focusable", "false");
  p.setAttribute("d", "M3 4h2l2.4 10.2a1 1 0 0 0 1 .8h8.9a1 1 0 0 0 1-.8L20 8H6.2M9 20a1 1 0 1 0 0-.01M17 20a1 1 0 1 0 0-.01");
  p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", "2"); p.setAttribute("stroke-linecap", "round"); p.setAttribute("stroke-linejoin", "round");
  s.appendChild(p); return s;
}
var hote = el("div", { "data-lms-boutique": SITE });
var racine = hote.attachShadow ? hote.attachShadow({ mode: "open" }) : hote;
try {
  if (!("adoptedStyleSheets" in racine) || typeof CSSStyleSheet !== "function") throw 0;
  var feuille = new CSSStyleSheet(); feuille.replaceSync(CSS); racine.adoptedStyleSheets = [feuille];
} catch (e) { racine.appendChild(el("style", null, CSS)); }

var lancer = el("button", { type: "button", "class": "lancer", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-controls": "lms-panier" });
var pastille = el("span", { "class": "pastille", "aria-hidden": "true" }, "0"), lancerSr = el("span", { "class": "sr" });
lancer.appendChild(icone()); lancer.appendChild(el("span", { "aria-hidden": "true" }, T.panier)); lancer.appendChild(pastille); lancer.appendChild(lancerSr);
var voile = el("div", { "class": "voile" }); voile.hidden = true;
var tiroir = el("section", { "class": "tiroir", id: "lms-panier", role: "dialog", "aria-modal": "true", "aria-labelledby": "lms-panier-titre" }); tiroir.hidden = true;
var tete = el("header"), fermer = el("button", { type: "button", "class": "fermer", "aria-label": T.fermer }, "×");
tete.appendChild(el("h2", { id: "lms-panier-titre" }, T.titre)); tete.appendChild(fermer);
var corps = el("div", { "class": "corps" }), liste = el("ul"), vide = el("p", { "class": "vide" }, T.vide);
corps.appendChild(liste); corps.appendChild(vide);
var pied = el("footer"), total = el("p", { "class": "total" }), totalMontant = el("span"), note = el("p", { "class": "note" });
total.appendChild(el("span", null, T.sousTotal)); total.appendChild(totalMontant);
var erreur = el("p", { "class": "erreur", role: "alert" }), payer = el("button", { type: "button", "class": "payer" }, T.payer), secu = el("p", { "class": "secu" }, T.securite);
pied.appendChild(total); pied.appendChild(note); pied.appendChild(erreur); pied.appendChild(payer); pied.appendChild(secu);
tiroir.appendChild(tete); tiroir.appendChild(corps); tiroir.appendChild(pied);
var annonce = el("p", { "class": "sr", role: "status", "aria-live": "polite" });
racine.appendChild(lancer); racine.appendChild(voile); racine.appendChild(tiroir); racine.appendChild(annonce);

/* couleur du texte sur la couleur d'accent : blanc ou presque noir, selon le contraste */
function contraste() {
  try {
    var t = el("span"); t.style.color = "var(--ac)"; racine.appendChild(t);
    var cc = getComputedStyle(t).color, m = /^rgba?\(/.test(cc) ? cc.match(/\d+(\.\d+)?/g) : null; racine.removeChild(t);
    if (!m || m.length < 3) return;
    var c = [0, 1, 2].map(function (i) { var v = Number(m[i]) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    hote.style.setProperty("--act", 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] > 0.4 ? "#18181B" : "#FFFFFF");
  } catch (e) {}
}
function dire(t) { annonce.textContent = ""; setTimeout(function () { annonce.textContent = fr(t); }, 50); }
function montrerErreur(t) { erreur.textContent = fr(t || ""); }

function rendre() {
  var n = nb(), libre = !document.querySelector("[data-lms-panier]");
  pastille.textContent = String(n);
  lancerSr.textContent = T.ouvrir + ", " + n + (n > 1 ? T.artN : T.art1);
  lancer.hidden = !libre || (!n && !boutons().length);
  lancer.classList.toggle("haut", !!document.querySelector("[data-lms-assistant]"));
  var nombres = document.querySelectorAll("[data-lms-panier-nombre]");
  for (var i = 0; i < nombres.length; i++) nombres[i].textContent = String(n);
  liste.textContent = ""; vide.hidden = lignes.length > 0;
  var somme = 0, connu = true;
  lignes.forEach(function (l) {
    var p = P[l.sku], nom = p ? p.nom : l.sku, max = p && p.max ? p.max : 99;
    if (p) somme += p.prix * l.qte; else connu = false;
    var li = el("li"), info = el("div");
    info.appendChild(el("div", { "class": "nom" }, nom));
    if (p) info.appendChild(el("div", { "class": "pu" }, argent(p.prix)));
    var mt = el("div", { "class": "montant" }, p ? argent(p.prix * l.qte) : "");
    var q = el("div", { "class": "qte", role: "group", "aria-label": T.qte + nom });
    var moins = el("button", { type: "button", "aria-label": T.moins + nom }, "−"), out = el("output", { "aria-live": "off" }, String(l.qte)), plus = el("button", { type: "button", "aria-label": T.plus + nom }, "+");
    moins.disabled = l.qte <= 1; plus.disabled = l.qte >= max;
    moins.addEventListener("click", function () { changer(l.sku, -1); });
    plus.addEventListener("click", function () { changer(l.sku, 1); });
    q.appendChild(moins); q.appendChild(out); q.appendChild(plus);
    var ret = el("button", { type: "button", "class": "retirer", "aria-label": T.retirerLong + nom }, T.retirer);
    ret.addEventListener("click", function () { retirer(l.sku); });
    li.appendChild(info); li.appendChild(mt); li.appendChild(q); li.appendChild(ret);
    liste.appendChild(li);
  });
  totalMontant.textContent = lignes.length && connu ? argent(somme) : lignes.length ? "…" : argent(0);
  note.textContent = CAT ? (CAT.taxes && CAT.livraison ? T.tl : CAT.taxes ? T.t : CAT.livraison ? T.l : "") : "";
  var ouvert = !CAT || CAT.actif;
  // pendant l'envoi : aria-disabled, pas disabled (un bouton désactivé perd le focus : le clavier sortirait du dialogue)
  payer.disabled = !lignes.length || !ouvert || !connu;
  if (occupe) payer.setAttribute("aria-disabled", "true"); else payer.removeAttribute("aria-disabled");
  if (CAT && !CAT.actif && lignes.length) montrerErreur(T.bientot);
}
function marquer() {
  var bs = boutons();
  for (var i = 0; i < bs.length; i++) {
    var b = bs[i], p = P[b.getAttribute("data-lms-produit")], ok = CAT && CAT.actif && p && p.disponible !== false;
    b.setAttribute("data-lms-etat", !CAT ? "" : !CAT.actif ? "bientot" : ok ? "disponible" : "indisponible");
    if (CAT && !ok) { b.setAttribute("aria-disabled", "true"); if ("disabled" in b) b.disabled = true; b.title = !CAT.actif ? T.bientot : T.indisponible; }
  }
  var prix = document.querySelectorAll("[data-lms-prix]");
  for (var j = 0; j < prix.length; j++) { var q = P[prix[j].getAttribute("data-lms-prix")]; if (q) prix[j].textContent = argent(q.prix); }
}

/* ouverture et fermeture, focus gardé dans le tiroir */
var avant = null, ouvertFlag = false;
function focusables() { return Array.prototype.filter.call(tiroir.querySelectorAll("button, [href], output[tabindex]"), function (x) { return !x.disabled && !x.hidden; }); }
function ouvrir(depuis) {
  if (!ouvertFlag) { avant = depuis || document.activeElement; ouvertFlag = true; }
  voile.hidden = false; tiroir.hidden = false; lancer.setAttribute("aria-expanded", "true");
  lancer.setAttribute("inert", "");                 // dialogue modal : le bouton flottant, caché derrière, n'est plus atteignable
  try { document.documentElement.style.overflow = "hidden"; } catch (e) {}
  rendre(); fermer.focus();
  if (!CAT) catalogue();
}
function fermerTiroir() {
  if (!ouvertFlag) return;
  ouvertFlag = false; voile.hidden = true; tiroir.hidden = true; lancer.setAttribute("aria-expanded", "false"); lancer.removeAttribute("inert");
  try { document.documentElement.style.overflow = ""; } catch (e) {}
  var a = avant && avant.isConnected ? avant : lancer.hidden ? null : lancer; avant = null;
  if (a && a.focus) a.focus();
}
tiroir.addEventListener("keydown", function (e) {
  if (e.key === "Escape") { e.stopPropagation(); fermerTiroir(); return; }
  if (e.key !== "Tab") return;
  var f = focusables(); if (!f.length) return;
  var actif = racine.activeElement || document.activeElement;
  if (e.shiftKey && actif === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
  else if (!e.shiftKey && actif === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
});
// Échap ferme aussi le tiroir quand le focus n'y est plus (clic sur la page derrière le voile, par exemple)
document.addEventListener("keydown", function (e) { if (ouvertFlag && e.key === "Escape") fermerTiroir(); });
lancer.addEventListener("click", function () { ouvrir(lancer); });
fermer.addEventListener("click", fermerTiroir);
voile.addEventListener("click", fermerTiroir);

/* actions */
function trouver(sku) { for (var i = 0; i < lignes.length; i++) if (lignes[i].sku === sku) return lignes[i]; return null; }
function ajouter(sku, n, depuis) {
  if (!SKU.test(sku)) return;
  var p = P[sku];
  if (CAT && (!CAT.actif || !p || p.disponible === false)) { dire(CAT.actif ? T.indisponible : T.bientot); return; }
  var l = trouver(sku), max = p && p.max ? p.max : 99;
  if (!l) { if (lignes.length >= 25) { dire(T.max); return; } l = { sku: sku, qte: 0 }; lignes.push(l); }
  var avantQ = l.qte; l.qte = Math.min(max, l.qte + n);
  if (l.qte === avantQ) dire(T.max); else dire((p ? p.nom : sku) + T.ajoute);
  garder(); montrerErreur(""); ouvrir(depuis);
}
function changer(sku, d) {
  var l = trouver(sku); if (!l) return;
  var p = P[sku], max = p && p.max ? p.max : 99, i = lignes.indexOf(l);
  l.qte = Math.max(1, Math.min(max, l.qte + d)); garder(); montrerErreur(""); rendre();
  dire(T.qte + (p ? p.nom : sku) + " : " + l.qte);
  var li = liste.children[i], bs = li ? li.querySelectorAll(".qte button") : [], f = bs[d < 0 ? 0 : 1], g = bs[d < 0 ? 1 : 0];
  if (f && !f.disabled) f.focus(); else if (g && !g.disabled) g.focus(); else fermer.focus();
}
function retirer(sku) {
  var p = P[sku]; lignes = lignes.filter(function (l) { return l.sku !== sku; }); garder(); montrerErreur(""); rendre();
  dire((p ? p.nom : sku) + T.retire); var f = focusables(); (f[1] || fermer).focus();
}
var occupe = false;
// Fin d'un envoi refusé : le message est annoncé (role="alert") et le focus reste dans le dialogue (sur « Passer au paiement »).
function finir() {
  occupe = false; payer.textContent = T.payer; rendre();
  var a = racine.activeElement || document.activeElement;
  if (ouvertFlag && !(a && tiroir.contains(a))) (payer.disabled ? fermer : payer).focus();
}
payer.addEventListener("click", function () {
  if (occupe || !lignes.length) return;
  occupe = true; payer.setAttribute("aria-disabled", "true"); payer.textContent = T.attente; montrerErreur("");
  fetch(API + "/boutique/" + encodeURIComponent(SITE) + "/panier", { method: "POST", mode: "cors", credentials: "omit", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lignes: lignes, retour: location.href }) })
    .then(function (r) { return r.json().catch(function () { return {}; }); })
    .then(function (j) {
      if (j && j.ok && typeof j.url === "string" && /^https:\/\//.test(j.url)) { location.assign(j.url); return; }
      if (j && Array.isArray(j.indisponibles) && j.indisponibles.length) { lignes = lignes.filter(function (l) { return j.indisponibles.indexOf(l.sku) < 0; }); garder(); promesse = null; catalogue(); }
      montrerErreur((j && T[j.code] && j.code !== "invalide" && j.code !== "stripe" ? T[j.code] : j && j.erreur) || T.reseau); finir();
    })
    .catch(function () { montrerErreur(T.reseau); finir(); });
});
window.addEventListener("pageshow", function (e) { if (e.persisted) { occupe = false; lire(); payer.textContent = T.payer; rendre(); } });
window.addEventListener("storage", function (e) { if (e.key === CLE) { lire(); rendre(); } });
document.addEventListener("click", function (e) {
  var t = e.target && e.target.closest ? e.target : null; if (!t) return;
  var b = t.closest("[data-lms-produit]");
  if (b) { e.preventDefault(); if (b.getAttribute("aria-disabled") === "true") return; ajouter(b.getAttribute("data-lms-produit"), Math.max(1, Math.min(99, parseInt(b.getAttribute("data-lms-qte"), 10) || 1)), b); return; }
  var o = t.closest("[data-lms-panier]"); if (o) { e.preventDefault(); ouvrir(o); }
});

function monter() {
  if (!hote.isConnected) document.body.appendChild(hote);
  contraste(); rendre();
  if (lignes.length || boutons().length || document.querySelector("[data-lms-prix]")) catalogue();
  try { if (new URLSearchParams(location.search).get("lms_panier") === "annule" && lignes.length) ouvrir(null); } catch (e) {}
}
if (document.body) monter(); else document.addEventListener("DOMContentLoaded", monter);
})();
`;
export const bqScript = () => BQ_SCRIPT;
const bqScriptReponse = () => new Response(BQ_SCRIPT, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
  "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "cross-origin", "Access-Control-Allow-Origin": "*" } });

/* ------------------------------------------------------------------ routeur et purge */
/** Routeur du module : null si la route n'est pas à lui. o : { envoyerCourriel, hacher, autorise, assurerTables } (index.js). */
export async function bqRouter(req, env, ctx, o) {
  const url = new URL(req.url), p = url.pathname, m = req.method;
  if (p === "/boutique.js") return m === "GET" || m === "HEAD" ? bqScriptReponse() : null;
  if (p === "/stripe/connect/webhook") return m === "POST" ? bqWebhook(req, env, ctx, o) : null;
  if (p === "/admin/boutique" || p.startsWith("/admin/boutique/")) return bqAdmin(req, env, ctx, o, p.slice("/admin/boutique".length));
  const r = p.match(/^\/boutique\/([^/]+)\/(catalogue|panier|integration|retour)(?:\/([^/]+))?$/);
  if (!r) return null;
  const [, id, quoi, jeton] = r;
  if (!ID_SITE.test(id)) return bqJson({ ok: false, erreur: "Boutique introuvable." }, 404);
  if (quoi === "catalogue" && !jeton) return m === "GET" || m === "OPTIONS" ? bqCatalogue(req, env, o, id) : null;
  if (quoi === "panier" && !jeton) return m === "POST" || m === "OPTIONS" ? bqPanier(req, env, ctx, o, id) : null;
  if (quoi === "integration" && jeton) return m === "GET" || m === "POST" ? bqIntegration(req, env, ctx, o, id, jeton) : null;
  if (quoi === "retour" && jeton) return m === "GET" ? bqRetour(req, env, ctx, o, id, jeton) : null;
  return null;
}

/** Tâche quotidienne : paniers de plus de 2 jours, compteurs expirés, liens d'intégration expirés, commandes de plus de 13 mois. */
export async function bqPurger(env, maintenant = Date.now()) {
  const [pa, li, co, je] = BQ_SQL.purge;
  await bqLot(env, [env.DB.prepare(pa).bind(new Date(maintenant - BQ_PANIER_JOURS * 864e5).toISOString()), env.DB.prepare(li).bind(new Date(maintenant).toISOString()),
    env.DB.prepare(co).bind(new Date(maintenant - BQ_COMMANDES_JOURS * 864e5).toISOString()), env.DB.prepare(je).bind(new Date(maintenant).toISOString())]);
}
