/**
 * LMS Digital — infolettre : inscription à double confirmation, preuve du consentement, centre de préférences, numéro mensuel.
 * Information juridique, pas un avis (gabarits à faire relire) : Loi canadienne anti-pourriel (LCAP, art. 6, 10 et 11 ; Règlement du
 * CRTC) et Loi 25 du Québec (finalité annoncée, consentement manifeste, case jamais cochée d'avance, conservation limitée, retrait).
 *
 *   POST /infolettre            { courriel, consentement: true, version, source, site_web (champ piège) } en JSON (script du site) ou
 *                               en formulaire HTML (sans script : redirection 303 vers lmsdigital.ca/infolettre/?etat=…).
 *                               Enregistre « en attente », garde la preuve (date, heure, source, texte exact et version de la case,
 *                               empreinte d'IP) et envoie le courriel de confirmation (transactionnel : ZeptoMail).
 *                               Même réponse que l'adresse soit nouvelle, en attente ou déjà inscrite (rien ne se devine).
 *   GET  /infolettre/confirmer?i=<id>&x=<expiration>&t=<signature>   page « Confirmer » ; le GET ne change rien (les antivirus et
 *                               les aperçus ouvrent les liens tout seuls). POST : inscription confirmée, preuve notée.
 *   GET/POST /preferences?e=<empreinte>&x=…&t=…   centre de préférences, par lien signé, sans mot de passe : conseils mensuels,
 *                               suivi du site, offres ; ou « Me retirer de tout » (exclusion de desabo.js, site « _lms »).
 *   GET  /admin/infolettre      (clé ADMIN_KEY) compteurs seulement : inscrits confirmés, en attente, retirés, numéros, envois.
 *
 * Deux canaux, jamais mêlés :
 *   a) transactionnel (ZeptoMail, index.js › envoyerCourriel) : le courriel de confirmation, demandé à l'instant par la personne ;
 *   b) promotionnel (l'infolettre elle-même, et les offres de fidelite.js) : ZeptoMail ne l'accepte pas (voir worker/README.md,
 *      « Infolettre et fidélisation »). Il part par nlFournisseur : INFOLETTRE_FOURNISSEUR (« brevo » ou « resend ») et le secret
 *      INFOLETTRE_CLE. Sans les deux : mode « non branché » : rien ne part, le numéro du mois est noté « non_branche » avec son
 *      contenu et le nombre de destinataires, et le journal le dit une fois par mois.
 *
 * Numéro mensuel (nlMensuel, tâche horaire NL_CRON) : au plus un par mois, à partir du premier mardi, de 9 h à 16 h (heure du Québec),
 * NL_LOT destinataires par passage. Contenu assemblé tout seul à partir de data/infolettre.json (fait par tools/build.py depuis
 * src/guides) et du catalogue : le guide du mois (jamais présenté, ou mis à jour depuis), un conseil tiré d'un autre guide, une offre
 * réelle du catalogue (nom et description ; jamais de montant dans le courriel : le prix se lit sur le site). Aucun guide à présenter : pas de numéro ce mois-là (« sans_contenu »). Aucun pixel de suivi,
 * aucun lien de suivi. Chaque destinataire est pris une seule fois (nl_envois, clé primaire) AVANT l'envoi : jamais deux fois le même numéro.
 *
 * Désabonnement : le lien « Se désabonner » de l'infolettre est celui de desabo.js (site « _lms », en un clic : RFC 8058). L'exclusion
 * prend effet tout de suite : chaque envoi relit desabonnements (NL_SQL_RETIRER en tête de chaque passage, et la jointure de la prise).
 * Une nouvelle inscription confirmée APRÈS une exclusion vaut un nouveau consentement exprès, pour l'infolettre seulement.
 * Retrait : l'adresse est effacée tout de suite (courriel NULL) ; restent l'empreinte et la preuve, CS_INFOLETTRE_PREUVE_ANS ans.
 *
 * Tous les noms de ce module commencent par « nl » ou « NL_ » (le Worker est assemblé en un seul fichier).
 */
import { typoTexte, typoHtml } from "./typo.js";
import { LMS_IDENT } from "./sites.js";
import { fiLireBorne, fiIp } from "./fiabilite.js";
import { CS_INFOLETTRE_ATTENTE_JOURS, CS_INFOLETTRE_PREUVE_ANS, CS_INFOLETTRE_ENVOIS_JOURS } from "./conservation.js";
import { DSB_LMS, DSB_JOURS, DSB_SQL_NOTER, dsbEmpreinte, dsbLien, dsbEntetes } from "./desabo.js";

export const NL_ORIGINE = "https://api.lmsdigital.ca";
export const NL_SITE = "https://lmsdigital.ca";
export const NL_CRON = "43 * * * *";                // tâche horaire de l'infolettre et de la fidélisation (ses propres 50 sous-requêtes)
export const NL_LOT = 20;                           // destinataires par passage (un appel au fournisseur chacun)
export const NL_HEURES = [9, 16];                   // fenêtre d'envoi, heure du Québec
export const NL_LIMITE_10MIN = 5;                   // inscriptions par appareil sur 10 minutes
export const NL_LIMITE_JOUR = 20;                   // inscriptions par appareil sur 24 h
export const NL_RENVOI_MIN = 10;                    // même adresse : pas de nouveau courriel de confirmation avant 10 minutes
export const NL_CONFIRMATIONS_MAX = 3;              // courriels de confirmation par adresse tant qu'elle est en attente
export const NL_CATEGORIES = ["conseils", "site", "offres"];
export const NL_FOURNISSEURS = ["brevo", "resend"];
const NL_FUSEAU = "America/Toronto";
const NL_COURRIEL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,190}\.[a-z]{2,24}$/i;
const NL_HEX = /^[0-9a-f]{32}$/;
const NL_SOURCE = /^[a-z0-9][a-z0-9:\/._-]{0,79}$/;
const NL_MAX_OCTETS = 4096;

export const NL_SQL_TABLES = [
  "CREATE TABLE IF NOT EXISTS nl_abonnes (id TEXT PRIMARY KEY, empreinte TEXT NOT NULL UNIQUE, courriel TEXT, statut TEXT NOT NULL, source TEXT NOT NULL, cree TEXT NOT NULL, confirme_le TEXT, retire_le TEXT, maj TEXT NOT NULL, confirmations INTEGER NOT NULL DEFAULT 0, dernier_envoi TEXT)",
  "CREATE INDEX IF NOT EXISTS idx_nl_abonnes_statut ON nl_abonnes (statut, cree)",
  "CREATE TABLE IF NOT EXISTS nl_preuves (id INTEGER PRIMARY KEY AUTOINCREMENT, empreinte TEXT NOT NULL, quand TEXT NOT NULL, geste TEXT NOT NULL, source TEXT, version TEXT, texte TEXT, ip_hash TEXT)",
  "CREATE INDEX IF NOT EXISTS idx_nl_preuves_empreinte ON nl_preuves (empreinte, quand)",
  "CREATE TABLE IF NOT EXISTS nl_prefs (empreinte TEXT PRIMARY KEY, site INTEGER NOT NULL DEFAULT 1, offres INTEGER NOT NULL DEFAULT 1, maj TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS nl_limites (cle TEXT PRIMARY KEY, n INTEGER NOT NULL, expire TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS nl_numeros (numero TEXT PRIMARY KEY, etat TEXT NOT NULL, guide TEXT, conseil TEXT, offre TEXT, objet TEXT, fournisseur TEXT, cree TEXT NOT NULL, fini TEXT, destinataires INTEGER NOT NULL DEFAULT 0, envoyes INTEGER NOT NULL DEFAULT 0, echecs INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS nl_envois (numero TEXT NOT NULL, abonne TEXT NOT NULL, etat TEXT NOT NULL, quand TEXT NOT NULL, PRIMARY KEY (numero, abonne))"
];
// Limite par appareil : un compteur par fenêtre, pris de façon atomique (la ligne revient seulement si la place est prise).
const NL_SQL_LIMITE = "INSERT INTO nl_limites (cle, n, expire) VALUES (?1, 1, ?2) ON CONFLICT(cle) DO UPDATE SET n = CASE WHEN nl_limites.expire < ?3 THEN 1 ELSE nl_limites.n + 1 END, " +
  "expire = CASE WHEN nl_limites.expire < ?3 THEN excluded.expire ELSE nl_limites.expire END RETURNING n";
const NL_SQL_ABONNE = "SELECT id, empreinte, courriel, statut, cree, confirme_le, retire_le, confirmations, dernier_envoi FROM nl_abonnes WHERE empreinte = ?1";
const NL_SQL_ABONNE_ID = "SELECT id, empreinte, courriel, statut, cree, confirme_le, retire_le FROM nl_abonnes WHERE id = ?1";
// Inscription : nouvelle ligne, ou retour « en attente » d'une adresse retirée ou jamais confirmée. Une adresse confirmée n'est pas touchée.
const NL_SQL_INSCRIRE = "INSERT INTO nl_abonnes (id, empreinte, courriel, statut, source, cree, maj, confirmations, dernier_envoi) VALUES (?1, ?2, ?3, 'attente', ?4, ?5, ?5, 1, ?5) " +
  "ON CONFLICT(empreinte) DO UPDATE SET courriel = excluded.courriel, statut = 'attente', source = excluded.source, maj = excluded.maj, retire_le = NULL, " +
  "cree = CASE WHEN nl_abonnes.statut = 'retire' THEN excluded.cree ELSE nl_abonnes.cree END, " +
  "confirmations = CASE WHEN nl_abonnes.statut = 'retire' THEN 1 ELSE nl_abonnes.confirmations + 1 END, dernier_envoi = excluded.dernier_envoi WHERE nl_abonnes.statut <> 'confirme'";
const NL_SQL_PREUVE = "INSERT INTO nl_preuves (empreinte, quand, geste, source, version, texte, ip_hash) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)";
const NL_SQL_CONFIRMER = "UPDATE nl_abonnes SET statut = 'confirme', confirme_le = ?2, maj = ?2 WHERE id = ?1 AND statut = 'attente' AND courriel IS NOT NULL";
const NL_SQL_RETIRER_UN = "UPDATE nl_abonnes SET statut = 'retire', courriel = NULL, retire_le = ?2, maj = ?2 WHERE empreinte = ?1 AND statut <> 'retire'";
// Exclusion de desabo.js (lien « Se désabonner », un clic, « Me retirer de tout », réponse « désabonner » notée) plus récente que la confirmation : retrait.
export const NL_SQL_RETIRER = "UPDATE nl_abonnes SET statut = 'retire', courriel = NULL, retire_le = ?1, maj = ?1 WHERE statut <> 'retire' AND EXISTS " +
  "(SELECT 1 FROM desabonnements d WHERE d.site_id = '" + DSB_LMS + "' AND d.empreinte = nl_abonnes.empreinte AND d.quand >= COALESCE(nl_abonnes.confirme_le, nl_abonnes.cree))";
const NL_SQL_PREFS = "SELECT (SELECT quand FROM desabonnements WHERE site_id = '" + DSB_LMS + "' AND empreinte = ?1) AS exclu, (SELECT site FROM nl_prefs WHERE empreinte = ?1) AS site, " +
  "(SELECT offres FROM nl_prefs WHERE empreinte = ?1) AS offres, (SELECT statut FROM nl_abonnes WHERE empreinte = ?1) AS statut, (SELECT confirme_le FROM nl_abonnes WHERE empreinte = ?1) AS confirme_le";
const NL_SQL_PREFS_ECRIRE = "INSERT INTO nl_prefs (empreinte, site, offres, maj) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(empreinte) DO UPDATE SET site = excluded.site, offres = excluded.offres, maj = excluded.maj";
const NL_SQL_NUMERO = "SELECT numero, etat, guide, conseil, offre, objet, fournisseur, cree, destinataires, envoyes, echecs FROM nl_numeros WHERE numero = ?1";
const NL_SQL_PRESENTES = "SELECT guide, MAX(cree) AS quand FROM nl_numeros WHERE etat IN ('en_cours', 'termine') AND guide IS NOT NULL GROUP BY guide";
const NL_SQL_NB_CONFIRMES = "SELECT COUNT(*) AS n FROM nl_abonnes WHERE statut = 'confirme' AND courriel IS NOT NULL";
const NL_SQL_NUMERO_CREER = "INSERT OR IGNORE INTO nl_numeros (numero, etat, guide, conseil, offre, objet, fournisseur, cree, destinataires) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)";
const NL_SQL_NUMERO_ETAT = "UPDATE nl_numeros SET etat = ?2, fournisseur = ?3, destinataires = ?4 WHERE numero = ?1";
const NL_SQL_NUMERO_FINI = "UPDATE nl_numeros SET etat = 'termine', fini = ?2 WHERE numero = ?1 AND etat = 'en_cours'";
const NL_SQL_NUMERO_COMPTER = "UPDATE nl_numeros SET envoyes = envoyes + ?2, echecs = echecs + ?3 WHERE numero = ?1";
// Destinataires : confirmés avant la création du numéro, pas encore pris pour ce numéro, sans exclusion plus récente que leur confirmation.
const NL_SQL_A_ENVOYER = "SELECT a.id, a.courriel, a.empreinte, a.confirme_le, (SELECT offres FROM nl_prefs p WHERE p.empreinte = a.empreinte) AS offres FROM nl_abonnes a " +
  "WHERE a.statut = 'confirme' AND a.courriel IS NOT NULL AND NOT EXISTS (SELECT 1 FROM nl_envois e WHERE e.numero = ?1 AND e.abonne = a.id) " +
  "AND NOT EXISTS (SELECT 1 FROM desabonnements d WHERE d.site_id = '" + DSB_LMS + "' AND d.empreinte = a.empreinte AND d.quand >= a.confirme_le) ORDER BY a.confirme_le, a.id LIMIT ?2";
const NL_SQL_PRENDRE = "INSERT OR IGNORE INTO nl_envois (numero, abonne, etat, quand) VALUES (?1, ?2, 'en_cours', ?3)";
const NL_SQL_NOTER = "UPDATE nl_envois SET etat = ?3, quand = ?4 WHERE numero = ?1 AND abonne = ?2";
export const NL_SQL_COMPTEURS = "SELECT (SELECT COUNT(*) FROM nl_abonnes WHERE statut = 'confirme') AS confirmes, (SELECT COUNT(*) FROM nl_abonnes WHERE statut = 'attente') AS attente, " +
  "(SELECT COUNT(*) FROM nl_abonnes WHERE statut = 'retire') AS retires, (SELECT COUNT(*) FROM nl_envois WHERE etat = 'envoye' AND quand > ?1) AS envois_30j, " +
  "(SELECT COUNT(*) FROM nl_prefs WHERE site = 0) AS sans_suivi, (SELECT COUNT(*) FROM nl_prefs WHERE offres = 0) AS sans_offres, (SELECT COUNT(*) FROM nl_preuves) AS preuves";
export const NL_SQL_NUMEROS = "SELECT numero, etat, guide, offre, fournisseur, cree, fini, destinataires, envoyes, echecs FROM nl_numeros ORDER BY numero DESC LIMIT 12";
/** Purge quotidienne (nlPurger) : [SQL, paramètres] ; a = inscriptions jamais confirmées, p = preuves et retraits, m = maintenant, e = envois. */
export const NL_SQL_PURGE = [
  ["DELETE FROM nl_abonnes WHERE statut = 'attente' AND cree < ?1", "a"],
  ["DELETE FROM nl_abonnes WHERE statut = 'retire' AND retire_le < ?1", "p"],
  ["DELETE FROM nl_preuves WHERE quand < ?1 AND empreinte NOT IN (SELECT empreinte FROM nl_abonnes WHERE statut = 'confirme')", "p"],
  ["DELETE FROM nl_preuves WHERE geste = 'demande' AND quand < ?1 AND empreinte NOT IN (SELECT empreinte FROM nl_abonnes)", "a"],
  ["DELETE FROM nl_limites WHERE expire < ?1", "m"],
  ["DELETE FROM nl_envois WHERE quand < ?1", "e"]
];

async function nlLot(env, q) {
  if (typeof env.DB.batch === "function") return env.DB.batch(q);
  const out = []; for (const x of q) out.push(await x.all()); return out;
}
const nlLignes = r => (r && r.results) || [];
/** Tables et index : appelé par assurerTables (index.js › creerTables), en un seul aller-retour. */
export async function nlTables(env) { await nlLot(env, NL_SQL_TABLES.map(s => env.DB.prepare(s))); }

/* ------------------------------------------------------------------ signatures et liens */
const nlHex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const nlCles = new Map();
async function nlSigner(env, texte) {
  const secret = String((env && env.SEL_IP) || "");
  if (!secret) return "";
  let k = nlCles.get(secret);
  if (!k) {
    k = await crypto.subtle.importKey("raw", new TextEncoder().encode("infolettre|" + secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    if (nlCles.size > 4) nlCles.clear();
    nlCles.set(secret, k);
  }
  return nlHex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(texte))).slice(0, 32);
}
const nlEgal = (a, b) => { if (a.length !== b.length || !a.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const nlSec = (maintenant, jours) => Math.floor(+maintenant / 1000) + jours * 86400;
/** Lien de confirmation (valide CS_INFOLETTRE_ATTENTE_JOURS jours). "" sans secret SEL_IP. */
export async function nlLienConfirmer(env, id, maintenant = Date.now()) {
  if (!env.SEL_IP || !NL_HEX.test(String(id))) return "";
  const x = nlSec(maintenant, CS_INFOLETTRE_ATTENTE_JOURS);
  return `${NL_ORIGINE}/infolettre/confirmer?i=${id}&x=${x}&t=${await nlSigner(env, `confirmer|${id}|${x}`)}`;
}
/** Lien du centre de préférences d'une adresse (valide DSB_JOURS jours, comme le lien de désabonnement). "" sans secret ou sans adresse. */
export async function nlLienPreferences(env, courriel, maintenant = Date.now()) {
  if (!env || !env.SEL_IP || !String(courriel || "").trim()) return "";
  const e = await dsbEmpreinte(courriel), x = nlSec(maintenant, DSB_JOURS);
  return `${NL_ORIGINE}/preferences?e=${e}&x=${x}&t=${await nlSigner(env, `preferences|${e}|${x}`)}`;
}
async function nlVerifier(env, p, quoi, cle) {
  const v = p.get(cle) || "", x = p.get("x") || "", t = p.get("t") || "";
  if (!NL_HEX.test(v) || !/^\d{9,11}$/.test(x) || !NL_HEX.test(t)) return { erreur: "invalide" };
  if (!nlEgal(await nlSigner(env, `${quoi}|${v}|${x}`), t)) return { erreur: "invalide" };
  if (Number(x) * 1000 < Date.now()) return { erreur: "expire" };
  return { v };
}

/* ------------------------------------------------------------------ pages publiques (aucun script, aucun témoin) */
const nlEsc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const NL_STYLE = `:root{color-scheme:light;--bg:#F4F1EA;--card:#fff;--ink:#14161A;--mut:#5C5C66;--line:#E3DFD5;--ac:#FF5B23;--acd:#C2410C;--ok:#18794E;--oks:#E9F6EF;--err:#A11A1F;--errs:#FDECEC}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:580px;margin:0 auto;padding:clamp(20px,6vh,64px) 16px 40px}.carte{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:clamp(20px,5vw,34px)}
h1{font-size:clamp(24px,6vw,32px);line-height:1.12;letter-spacing:-.02em;margin:2px 0 12px}p{margin:10px 0}.mut{color:var(--mut)}.small{font-size:14px}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:50px;padding:8px 28px;border-radius:999px;border:0;background:var(--ac);color:#14161A;font:inherit;font-weight:700;cursor:pointer;margin-top:10px}
.btn.sec{background:transparent;color:var(--ink);border:1.5px solid var(--ink)}:focus-visible{outline:3px solid var(--acd);outline-offset:2px}
.etat{background:var(--oks);color:var(--ok);border-radius:12px;padding:10px 14px;margin:0 0 14px;font-weight:700}.err{background:var(--errs);color:var(--err);border-radius:12px;padding:10px 14px;margin:0 0 14px;font-weight:700}
fieldset{border:0;padding:0;margin:16px 0 6px}legend{font-weight:700;padding:0;margin-bottom:6px}label.ch{display:grid;grid-template-columns:28px 1fr;gap:4px 10px;padding:12px 0;border-top:1px solid var(--line);cursor:pointer}
label.ch input{width:22px;height:22px;margin:2px 0 0;accent-color:var(--acd)}label.ch b{display:block}label.ch span{grid-column:2;color:var(--mut);font-size:14px}
hr{border:0;border-top:1px solid var(--line);margin:22px 0 8px}a{color:var(--acd)}footer{margin-top:16px;text-align:center;font-size:13px;color:var(--mut)}footer a{color:inherit}`;
const NL_POLITIQUE = NL_SITE + "/confidentialite.html#infolettre";
function nlPage(titre, corps, status = 200) {
  const nonce = nlHex(crypto.getRandomValues(new Uint8Array(16)));
  const html = `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">` +
    `<title>${nlEsc(titre)}</title><style nonce="${nonce}">${NL_STYLE}</style></head><body><main><div class="carte">${corps}</div>` +
    `<footer><a href="${NL_SITE}">LMS Digital</a> · 13952983 Canada inc., 1 Lanctot, Gatineau (Québec) J8Y 1B5 · <a href="${NL_POLITIQUE}">Politique de confidentialité</a></footer></main></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'` } });
}
const nlJson = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra } });
const nlDate = iso => { try { return new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeZone: NL_FUSEAU }).format(new Date(iso)); } catch { return ""; } };
const NL_AUTRE_MOYEN = "Vous pouvez aussi écrire à info@lmsdigital.ca : votre demande sera traitée dans les 10 jours ouvrables.";
const nlLienMort = (v, quoi) => v.erreur === "expire"
  ? nlPage("Lien expiré", `<p class="err" role="alert">Lien expiré</p><h1>Ce lien a expiré</h1><p>${nlEsc(quoi)}</p><p class="mut small">${nlEsc(NL_AUTRE_MOYEN)}</p>`, 410)
  : nlPage("Lien invalide", `<p class="err" role="alert">Lien invalide</p><h1>Ce lien n'est pas valide</h1><p>Il est incomplet ou a été modifié (un logiciel de courriel coupe parfois les longues adresses).</p><p class="mut small">${nlEsc(NL_AUTRE_MOYEN)}</p>`, 400);

/* ------------------------------------------------------------------ inscription */
function nlOrigines(env) { return String(env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean); }
function nlCors(req, env) {
  const o = req.headers.get("Origin") || "";
  if (!nlOrigines(env).includes(o)) return null;
  return { "Access-Control-Allow-Origin": o, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", "Vary": "Origin" };
}
export const NL_MESSAGES = {
  envoye: "Vérifiez vos courriels : un lien de confirmation vous attend. Il est valide 7 jours ; sans confirmation, votre adresse est effacée.",
  courriel: "Écrivez une adresse courriel valide.",
  consentement: "Cochez la case pour recevoir l'infolettre : sans votre accord, nous n'envoyons rien.",
  version: "Le texte de la case a changé : rechargez la page, puis recommencez.",
  limite: "Trop de demandes pour le moment. Réessayez dans quelques minutes.",
  indisponible: "L'inscription n'est pas disponible pour le moment. Réessayez plus tard."
};
/** Courriel de confirmation (transactionnel : demandé à l'instant). */
export function nlCourrielConfirmation(cfg, lien) {
  return { objet: "Confirmez votre inscription à l'infolettre de LMS Digital", corps: [
    "Bonjour,", "",
    "Vous avez demandé à recevoir l'infolettre de LMS Digital : au plus un courriel par mois, avec un guide, un conseil pratique et une offre de LMS Digital.", "",
    "Pour confirmer, ouvrez ce lien, puis appuyez sur « Confirmer mon inscription » :", lien, "",
    `Ce lien est valide ${CS_INFOLETTRE_ATTENTE_JOURS} jours. Vous n'avez rien demandé ? Ignorez ce courriel : sans confirmation, votre adresse est effacée après ${CS_INFOLETTRE_ATTENTE_JOURS} jours et vous ne recevrez rien d'autre.`, "",
    "L'équipe LMS Digital"].join("\n") };
}
async function nlInscrire(req, env, ctx, o) {
  const formulaire = !/application\/json/i.test(req.headers.get("Content-Type") || "");
  const cors = nlCors(req, env);
  // Réponse : JSON au script du site ; formulaire sans script : une page (aucun script, aucun témoin), avec le retour au site.
  const rep = (etat, status) => formulaire
    ? nlPage(etat === "envoye" ? "Vérifiez vos courriels" : "Inscription à l'infolettre", (etat === "envoye"
      ? `<p class="etat" role="status">Presque fini</p><h1>Vérifiez vos courriels</h1><p>${nlEsc(NL_MESSAGES.envoye)}</p>`
      : `<p class="err" role="alert">Inscription non faite</p><h1>L'inscription n'est pas faite</h1><p>${nlEsc(NL_MESSAGES[etat])}</p>`) +
      `<p><a href="${NL_SITE}/infolettre/">Revenir à lmsdigital.ca</a></p>`, status)
    : nlJson(etat === "envoye" ? { ok: true, message: NL_MESSAGES.envoye } : { ok: false, etat, erreur: NL_MESSAGES[etat] }, status, cors || {});
  if (!cors) return nlJson({ ok: false, erreur: "Origine non permise." }, 403);
  const brut = await fiLireBorne(req, NL_MAX_OCTETS);
  if (brut == null) return rep("courriel", 413);
  let b = {};
  try { b = formulaire ? Object.fromEntries(new URLSearchParams(brut)) : JSON.parse(brut); } catch { b = {}; }
  if (!b || typeof b !== "object" || Array.isArray(b)) b = {};
  const cfg = o.fidelite.consentement;
  if (typeof b.site_web === "string" && b.site_web.trim()) return rep("envoye", 200);          // champ piège rempli : un robot ; rien n'est gardé
  const courriel = typeof b.courriel === "string" ? b.courriel.trim().toLowerCase() : "";
  if (!NL_COURRIEL.test(courriel) || /@lmsdigital\.ca$/.test(courriel)) return rep("courriel", 400);
  if (!(b.consentement === true || b.consentement === "1" || b.consentement === "on")) return rep("consentement", 400);
  if (String(b.version || "") !== cfg.version) return rep("version", 409);                     // la preuve garde le texte que la personne a vu
  if (!env.ZEPTO_TOKEN || !env.SEL_IP) return rep("indisponible", 503);                        // sans courriel de confirmation, pas d'inscription
  const source = typeof b.source === "string" && NL_SOURCE.test(b.source.trim().toLowerCase()) ? b.source.trim().toLowerCase() : "site";
  await o.assurerTables(env);
  const maintenant = new Date(), iso = maintenant.toISOString(), P = s => env.DB.prepare(s);
  const ip = await o.hacher(fiIp(req), env.SEL_IP), e = await dsbEmpreinte(courriel);
  const dans = min => new Date(+maintenant + min * 6e4).toISOString();
  const r1 = await nlLot(env, [P(NL_SQL_LIMITE).bind("10|" + ip, dans(10), iso), P(NL_SQL_LIMITE).bind("j|" + ip, dans(1440), iso), P(NL_SQL_ABONNE).bind(e)]);
  const n10 = (nlLignes(r1[0])[0] || {}).n || 0, nj = (nlLignes(r1[1])[0] || {}).n || 0, a = nlLignes(r1[2])[0] || null;
  if (n10 > NL_LIMITE_10MIN || nj > NL_LIMITE_JOUR) return rep("limite", 429);
  // Déjà inscrite : rien à faire. En attente : pas plus de NL_CONFIRMATIONS_MAX courriels, ni deux en NL_RENVOI_MIN minutes
  // (personne ne peut se servir du formulaire pour inonder la boîte de quelqu'un d'autre). Même réponse dans tous les cas.
  if (a && a.statut === "confirme") return rep("envoye", 200);
  if (a && a.statut === "attente" && (a.confirmations >= NL_CONFIRMATIONS_MAX || (a.dernier_envoi && Date.parse(a.dernier_envoi) > +maintenant - NL_RENVOI_MIN * 6e4))) return rep("envoye", 200);
  const id = a ? a.id : nlHex(crypto.getRandomValues(new Uint8Array(16)));
  await nlLot(env, [P(NL_SQL_INSCRIRE).bind(id, e, courriel, source, iso), P(NL_SQL_PREUVE).bind(e, iso, "demande", source, cfg.version, cfg.texte, ip)]);
  const m = nlCourrielConfirmation(cfg, await nlLienConfirmer(env, id, +maintenant));
  const r = await o.envoyerCourriel(env, { a: courriel, objet: m.objet, corps: m.corps, priorite: "normal", public: true, differer: false, desabo: { site: DSB_LMS, type: "lms_infolettre_confirmation" } }).catch(() => null);
  if (!r || !r.ok) { console.log("Infolettre : courriel de confirmation non parti (" + ((r && (r.plafond ? "plafond du jour" : r.status)) || "erreur") + ")."); return rep("indisponible", 503); }
  return rep("envoye", 200);
}

/* ------------------------------------------------------------------ confirmation */
async function nlConfirmer(req, env, o) {
  if (!["GET", "HEAD", "POST"].includes(req.method)) return nlPage("Méthode non permise", "<h1>Méthode non permise</h1>", 405);
  const url = new URL(req.url), v = await nlVerifier(env, url.searchParams, "confirmer", "i");
  if (v.erreur) return nlLienMort(v, `Le lien de confirmation est valide ${CS_INFOLETTRE_ATTENTE_JOURS} jours. Recommencez l'inscription sur lmsdigital.ca : un nouveau lien vous sera envoyé.`);
  await o.assurerTables(env);
  const P = s => env.DB.prepare(s), iso = new Date().toISOString();
  let a = await P(NL_SQL_ABONNE_ID).bind(v.v).first();
  const absent = () => nlPage("Inscription introuvable", `<p class="err" role="alert">Inscription introuvable</p><h1>Cette inscription n'existe plus</h1>` +
    `<p>Elle a été effacée (jamais confirmée après ${CS_INFOLETTRE_ATTENTE_JOURS} jours) ou retirée. Pour vous inscrire de nouveau : <a href="${NL_SITE}/infolettre/">lmsdigital.ca/infolettre</a>.</p>`, 404);
  if (!a || a.statut === "retire" || !a.courriel) return absent();
  const prefs = await nlLienPreferences(env, a.courriel);
  const fait = () => nlPage("Inscription confirmée", `<p class="etat" role="status">C'est confirmé</p><h1>Vous êtes inscrit à l'infolettre</h1>` +
    `<p>Vous recevrez au plus un courriel par mois : un guide, un conseil pratique et une offre de LMS Digital.</p>` +
    `<p><a href="${nlEsc(prefs)}">Choisir ce que vous recevez</a></p><p><a href="${NL_SITE}/guides/">Lire les guides déjà parus</a></p>` +
    `<p class="mut small">Chaque envoi contient un lien pour vous désabonner en un clic.</p>`);
  if (a.statut === "confirme") return fait();
  if (req.method !== "POST") return nlPage("Confirmer mon inscription", `<p class="mut small">L'infolettre de LMS Digital</p><h1>Confirmer mon inscription</h1>` +
    `<p>${nlEsc(o.fidelite.consentement.texte)}</p><form method="post" action="${nlEsc("/infolettre/confirmer" + url.search)}"><button class="btn">Confirmer mon inscription</button></form>` +
    `<p class="mut small">Vous n'avez rien demandé ? Fermez cette page : sans confirmation, votre adresse est effacée après ${CS_INFOLETTRE_ATTENTE_JOURS} jours.</p>`);
  await fiLireBorne(req, 2048);
  const ip = env.SEL_IP ? await o.hacher(fiIp(req), env.SEL_IP) : null, cfg = o.fidelite.consentement;
  const r = await nlLot(env, [P(NL_SQL_CONFIRMER).bind(a.id, iso), P(NL_SQL_PREUVE).bind(a.empreinte, iso, "confirmation", "lien du courriel", cfg.version, cfg.texte, ip)]);
  if (!(r[0] && r[0].meta && r[0].meta.changes)) { a = await P(NL_SQL_ABONNE_ID).bind(v.v).first(); if (!a || a.statut !== "confirme") return absent(); }
  console.log("Infolettre : inscription confirmée.");                                          // jamais l'adresse au journal
  return fait();
}

/* ------------------------------------------------------------------ centre de préférences */
async function nlPreferences(req, env, o) {
  if (!["GET", "HEAD", "POST"].includes(req.method)) return nlPage("Méthode non permise", "<h1>Méthode non permise</h1>", 405);
  const url = new URL(req.url), v = await nlVerifier(env, url.searchParams, "preferences", "e");
  if (v.erreur) return nlLienMort(v, "Le lien du courriel le plus récent marche toujours.");
  await o.assurerTables(env);
  const P = s => env.DB.prepare(s), e = v.v, action = "/preferences" + url.search, cats = Object.fromEntries(o.fidelite.categories.map(c => [c.id, c]));
  let message = "";
  if (req.method === "POST") {
    const f = new URLSearchParams((await fiLireBorne(req, 2048)) || ""), iso = new Date().toISOString();
    const ip = env.SEL_IP ? await o.hacher(fiIp(req), env.SEL_IP) : null;
    if (f.get("geste") === "tout") {
      // Retrait de tout : l'exclusion de desabo.js (lue avant chaque courriel non essentiel de LMS) et le retrait de l'infolettre, tout de suite.
      await nlLot(env, [P(DSB_SQL_NOTER).bind(DSB_LMS, e, iso, "preferences"), P(NL_SQL_RETIRER_UN).bind(e, iso), P(NL_SQL_PREFS_ECRIRE).bind(e, 0, 0, iso),
        P(NL_SQL_PREUVE).bind(e, iso, "retrait", "centre de préférences : tout", null, null, ip)]);
      console.log("Préférences : retrait de tout.");
    } else {
      const x = (await P(NL_SQL_PREFS).bind(e).first()) || {};
      if (!x.exclu) {
        const lot = [P(NL_SQL_PREFS_ECRIRE).bind(e, f.get("site") ? 1 : 0, f.get("offres") ? 1 : 0, iso)];
        if (x.statut === "confirme" && !f.get("conseils")) lot.push(P(NL_SQL_RETIRER_UN).bind(e, iso), P(NL_SQL_PREUVE).bind(e, iso, "retrait", "centre de préférences : conseils", null, null, ip));
        else lot.push(P(NL_SQL_PREUVE).bind(e, iso, "preferences", `site=${f.get("site") ? 1 : 0} offres=${f.get("offres") ? 1 : 0}`, null, null, ip));
        await nlLot(env, lot);
        message = `<p class="etat" role="status">C'est enregistré</p>`;
      }
    }
  }
  const x = (await P(NL_SQL_PREFS).bind(e).first()) || {};
  if (x.exclu) return nlPage("Vous êtes retiré de tout", `<p class="etat" role="status">C'est fait</p><h1>Vous ne recevez plus rien de non essentiel</h1>` +
    `<p>Depuis le ${nlEsc(nlDate(x.exclu))}, LMS Digital ne vous envoie plus ni infolettre, ni suivi, ni offre, ni rappel. C'est en vigueur tout de suite.</p>` +
    `<p class="mut small">Les messages nécessaires à un service en cours continuent : factures, paiements, liens que vous demandez et avis exigés par la loi.</p>` +
    `<p class="mut small">Nous gardons seulement une empreinte de votre adresse courriel (pas l'adresse elle-même) : c'est ce qui nous empêche de vous écrire de nouveau. Pour revenir : <a href="${NL_SITE}/infolettre/">lmsdigital.ca/infolettre</a>.</p>`);
  const inscrit = x.statut === "confirme";
  const ligne = (id, coche, extra = "") => `<label class="ch"><input type="checkbox" name="${id}" value="1"${coche ? " checked" : ""}${extra}><b>${nlEsc(cats[id].nom)}</b><span>${nlEsc(cats[id].texte)}</span></label>`;
  return nlPage("Vos préférences · LMS Digital", `${message}<p class="mut small">LMS Digital</p><h1>Ce que vous recevez</h1>` +
    `<form method="post" action="${nlEsc(action)}"><fieldset><legend>Cochez ce que vous voulez recevoir</legend>` +
    (inscrit ? ligne("conseils", true) : `<p class="mut small">Conseils mensuels : vous n'êtes pas inscrit à l'infolettre. <a href="${NL_SITE}/infolettre/">S'inscrire</a></p>`) +
    ligne("site", x.site == null ? true : Number(x.site) === 1) + ligne("offres", x.offres == null ? true : Number(x.offres) === 1) +
    `</fieldset><button class="btn">Enregistrer mes choix</button></form>` +
    `<p class="mut small">Le rapport mensuel d'un site hébergé et le rappel d'une soumission s'arrêtent avec « Me retirer de tout ».</p><hr>` +
    `<form method="post" action="${nlEsc(action)}"><input type="hidden" name="geste" value="tout"><button class="btn sec">Me retirer de tout</button></form>` +
    `<p class="mut small">Les messages nécessaires à un service en cours continuent : factures, paiements, liens que vous demandez et avis exigés par la loi. Aucun témoin sur cette page.</p>`);
}

/* ------------------------------------------------------------------ fournisseur d'envoi promotionnel (interface unique) */
const nlTexteErreur = async r => { try { const j = await r.json(); return String(j.message || j.error || j.name || "").slice(0, 200); } catch { return ""; } };
const NL_ADAPTATEURS = {
  // Brevo : POST https://api.brevo.com/v3/smtp/email, en-tête « api-key » ; 201 { messageId }.
  brevo: async (env, m) => {
    const r = await fetch(env.INFOLETTRE_API || "https://api.brevo.com/v3/smtp/email", { method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", "api-key": String(env.INFOLETTRE_CLE).trim() },
      body: JSON.stringify({ sender: { email: m.de, name: m.deNom }, to: [{ email: m.a }], replyTo: { email: m.repondreA, name: m.deNom }, subject: m.objet, htmlContent: m.html, textContent: m.texte,
        headers: m.entetes || {}, tags: [m.etiquette] }) });
    return { ok: r.ok, status: r.status, detail: r.ok ? "" : await nlTexteErreur(r) };
  },
  // Resend : POST https://api.resend.com/emails, « Authorization: Bearer » ; Idempotency-Key : jamais deux fois le même envoi.
  resend: async (env, m) => {
    const r = await fetch(env.INFOLETTRE_API || "https://api.resend.com/emails", { method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + String(env.INFOLETTRE_CLE).trim(), ...(m.idem ? { "Idempotency-Key": m.idem } : {}) },
      body: JSON.stringify({ from: `${m.deNom} <${m.de}>`, to: [m.a], reply_to: m.repondreA, subject: m.objet, html: m.html, text: m.texte, headers: m.entetes || {}, tags: [{ name: "type", value: m.etiquette }] }) });
    return { ok: r.ok, status: r.status, detail: r.ok ? "" : await nlTexteErreur(r) };
  }
};
/**
 * Essai unique du fournisseur (variable INFOLETTRE_ESSAI = un jeton, ex. « 2026-12-19a ») : UN courriel à NOTIFIER par l'adaptateur Brevo,
 * même si INFOLETTRE_FOURNISSEUR n'est pas encore posé (rien d'autre ne part). Une seule fois par jeton (nl_envois). Résultat : journal du Worker.
 */
export async function nlEssai(env, courriels, maintenant = new Date()) {
  const jeton = String(env.INFOLETTRE_ESSAI || "").trim(), a = String(env.NOTIFIER || "").trim();
  if (!jeton || !a || !env.INFOLETTRE_CLE) return null;
  const pris = await env.DB.prepare(NL_SQL_PRENDRE).bind("essai:" + jeton, "_essai", maintenant.toISOString()).run();
  if (!pris.meta || !pris.meta.changes) return null;
  const exp = (courriels && courriels.expediteur) || {}, de = exp.adresse || "info@lmsdigital.ca";
  const texte = "Ceci est un essai technique de l'envoi de l'infolettre de LMS Digital par Brevo. Aucune action n'est requise.\n\nLMS Digital (13952983 Canada inc.), 1 Lanctot, Gatineau (Québec) J8Y 1B5 · info@lmsdigital.ca";
  let r;
  try {
    r = await NL_ADAPTATEURS.brevo(env, { a, de, deNom: exp.nom || "LMS Digital", repondreA: exp.repondre_a || de, objet: "Essai de l'infolettre LMS Digital (" + jeton + ")", texte,
      html: "<p>" + texte.replace(/\n\n/g, "</p><p>") + "</p>", entetes: { "List-Unsubscribe": "<mailto:" + de + "?subject=desabonnement>" }, etiquette: "essai" });
  } catch (e) { r = { ok: false, status: 0, detail: String((e && e.message) || e).slice(0, 200) }; }
  console.log("Infolettre, essai du fournisseur " + jeton + " :", JSON.stringify(r));
  await env.DB.prepare("UPDATE nl_envois SET etat = ?1 WHERE numero = ?2 AND abonne = '_essai'").bind(r.ok ? "envoye" : ("echec " + r.status + " " + (r.detail || "")).slice(0, 120), "essai:" + jeton).run();
  return r;
}
/**
 * Le fournisseur des envois promotionnels : { nom, branche, envoyer(m) }. m : { a, objet, texte, html, entetes, etiquette, idem }.
 * Non branché (INFOLETTRE_FOURNISSEUR absent ou inconnu, ou secret INFOLETTRE_CLE absent) : envoyer ne fait AUCUN appel réseau et rend
 * { ok: false, non_branche: true }. Typographie québécoise appliquée ici, comme pour ZeptoMail (index.js › envoyerZepto).
 */
export function nlFournisseur(env, courriels) {
  const nom = String(env.INFOLETTRE_FOURNISSEUR || "").trim().toLowerCase(), f = NL_ADAPTATEURS[nom];
  const branche = !!(f && env.INFOLETTRE_CLE);
  return { nom: f ? nom : "", branche, async envoyer(m) {
    if (!branche) return { ok: false, non_branche: true };
    const exp = (courriels && courriels.expediteur) || {};
    try {
      return await f(env, { ...m, objet: typoTexte(m.objet), texte: typoTexte(m.texte), html: typoHtml(m.html), de: exp.adresse || "info@lmsdigital.ca", deNom: exp.nom || "LMS Digital", repondreA: exp.repondre_a || exp.adresse || "info@lmsdigital.ca" });
    } catch (e) { return { ok: false, status: 0, detail: String((e && e.message) || e).slice(0, 200) }; }
  } };
}

/* ------------------------------------------------------------------ contenu du numéro */
const NL_MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
let NL_FMT = null;
/** Date et heure du Québec : { jour: "AAAA-MM-JJ", mois: "AAAA-MM", h, jsem (0 = dimanche), j }. */
export function nlQuand(d = new Date()) {
  const f = NL_FMT || (NL_FMT = new Intl.DateTimeFormat("en-CA", { timeZone: NL_FUSEAU, year: "numeric", month: "2-digit", day: "2-digit", hour: "numeric", hourCycle: "h23", weekday: "short" }));
  const p = Object.fromEntries(f.formatToParts(d).map(x => [x.type, x.value]));
  return { jour: `${p.year}-${p.month}-${p.day}`, mois: `${p.year}-${p.month}`, h: Number(p.hour), j: Number(p.day), jsem: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday) };
}
/** Le premier mardi du mois est-il arrivé ? (j : jour du mois, jsem : jour de la semaine d'aujourd'hui) */
export const nlApresPremierMardi = q => q.j >= 1 + ((2 - ((q.jsem - (q.j - 1)) % 7 + 7) % 7 + 7) % 7);
export const nlNomMois = mois => { const [a, m] = String(mois).split("-"); return `${NL_MOIS[Number(m) - 1]} ${a}`; };
/**
 * Choix du contenu d'un mois. guides : data/infolettre.json › guides ; presentes : { cle du guide: date ISO de son dernier numéro }.
 * Guide : jamais présenté, ou mis à jour (maj) depuis ; le plus récent d'abord (publie, puis ordre). Aucun : null (pas de numéro).
 * Conseil : celui d'un AUTRE guide, à tour de rôle. Offre : un forfait du catalogue, à tour de rôle (liste de data/fidelite.json).
 */
export function nlChoisir(guides, presentes, cat, cfg, mois, maintenant = new Date()) {
  const dus = (guides || []).filter(g => !presentes[g.cle] || String(g.maj || "") > String(presentes[g.cle]).slice(0, 10))
    .sort((a, b) => String(b.publie).localeCompare(String(a.publie)) || (a.ordre || 99) - (b.ordre || 99));
  const guide = dus[0];
  if (!guide) return null;
  const [an, m] = mois.split("-").map(Number), tour = an * 12 + (m - 1);
  const avecConseil = guides.filter(g => g.cle !== guide.cle && g.conseil && g.conseil.texte);
  const conseil = avecConseil.length ? avecConseil[tour % avecConseil.length] : null;
  // Forfaits de la liste de data/fidelite.json encore au catalogue ; aucun (catalogue refait) : tous les forfaits du catalogue.
  const voulus = ((cfg.infolettre && cfg.infolettre.offres) || []).map(id => (cat.forfaits || []).find(f => f.id === id)).filter(Boolean);
  const forfaits = voulus.length ? voulus : (cat.forfaits || []);
  const f = forfaits.length ? forfaits[tour % forfaits.length] : null;
  const offre = f ? { id: f.id, nom: f.nom, texte: f.texte } : null;       // jamais de montant ici : le prix se lit sur le site, toujours à jour
  return { guide, conseil, offre };
}
const NL_HTML_STYLE = "margin:0;padding:0;background:#F4F1EA;color:#14161A;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.55";
/**
 * Le numéro : { objet, texte, html }. c : nlChoisir ; liens : { prefs, desabo } ; avecOffre : faux si la personne a décoché « Offres ».
 * Sobre : une colonne, aucune image, aucun suivi. Identification de l'expéditeur, raison de l'envoi, préférences et désabonnement
 * dans le pied (LCAP, art. 6(2) et 11).
 */
export function nlNumero(c, mois, liens, { avecOffre = true, inscrit = "" } = {}) {
  const g = c.guide, k = c.conseil, f = avecOffre ? c.offre : null, url = p => NL_SITE + "/" + p;
  const titreMois = nlNomMois(mois), noteF = "Son prix du jour est affiché sur le site.";
  const raison = `Vous recevez ce courriel parce que vous vous êtes inscrit à l'infolettre de LMS Digital${inscrit ? " le " + nlDate(inscrit) : ""}.`;
  const texte = [
    `L'infolettre de LMS Digital · ${titreMois}`, "",
    "LE GUIDE DU MOIS", g.titre, g.resume, `${g.lecture} min de lecture : ${url(g.chemin)}`, "",
    ...(k ? ["LE CONSEIL DU MOIS", k.conseil.titre ? `${k.conseil.titre} ${k.conseil.texte}` : k.conseil.texte, `Tiré du guide « ${k.titre} » : ${url(k.chemin)}`, ""] : []),
    ...(f ? ["L'OFFRE DU MOIS", `Forfait ${f.nom}`, f.texte, `${noteF} Les forfaits et leurs prix : ${url("forfaits/")}`, ""] : []),
    "—", LMS_IDENT, raison,
    liens.prefs ? `Choisir ce que vous recevez : ${liens.prefs}` : null,
    liens.desabo ? `Se désabonner : ${liens.desabo}` : "Pour vous désabonner, répondez « désabonner » à ce courriel.",
    `Politique de confidentialité : ${NL_SITE}/confidentialite.html`
  ].filter(x => x !== null).join("\n");
  const e = nlEsc, bloc = (sur, titre, corps, lien, libelle) => `<tr><td style="padding:26px 28px 6px;border-top:1px solid #E3DFD5">` +
    `<p style="margin:0 0 8px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#5C5C66">${e(sur)}</p>` +
    `<h2 style="margin:0 0 8px;font-size:22px;line-height:1.2;letter-spacing:-.01em">${titre}</h2>${corps}` +
    `<p style="margin:14px 0 22px"><a href="${e(lien)}" style="color:#C2410C;font-weight:700">${e(libelle)}</a></p></td></tr>`;
  const p = t => `<p style="margin:0 0 8px">${e(t)}</p>`;
  const html = `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e("L'infolettre de LMS Digital · " + titreMois)}</title></head>` +
    `<body style="${NL_HTML_STYLE}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F1EA"><tr><td align="center" style="padding:24px 12px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:16px;text-align:left">` +
    `<tr><td style="padding:28px 28px 22px"><p style="margin:0;font-size:14px;color:#5C5C66">LMS Digital · ${e(titreMois)}</p>` +
    `<h1 style="margin:6px 0 0;font-size:30px;line-height:1.08;letter-spacing:-.02em">L'infolettre</h1></td></tr>` +
    bloc("Le guide du mois", e(g.titre), p(g.resume) + `<p style="margin:0;color:#5C5C66;font-size:14px">${e(g.lecture + " min de lecture")}</p>`, url(g.chemin), "Lire le guide") +
    (k ? bloc("Le conseil du mois", e(k.conseil.titre || "À retenir"), p(k.conseil.texte), url(k.chemin), "Tiré du guide « " + k.titre + " »") : "") +
    (f ? bloc("L'offre du mois", e(`Forfait ${f.nom}`), p(f.texte) + `<p style="margin:0;color:#5C5C66;font-size:14px">${e(noteF)}</p>`, url("forfaits/"), "Voir les forfaits et leurs prix") : "") +
    `<tr><td style="padding:22px 28px 28px;border-top:1px solid #E3DFD5;font-size:13px;line-height:1.5;color:#5C5C66">` +
    LMS_IDENT.split("\n").map(l => `<p style="margin:0">${e(l)}</p>`).join("") + `<p style="margin:10px 0 0">${e(raison)}</p><p style="margin:10px 0 0">` +
    (liens.prefs ? `<a href="${e(liens.prefs)}" style="color:#5C5C66">Choisir ce que vous recevez</a> · ` : "") +
    (liens.desabo ? `<a href="${e(liens.desabo)}" style="color:#5C5C66">Se désabonner</a> · ` : "") +
    `<a href="${NL_SITE}/confidentialite.html" style="color:#5C5C66">Politique de confidentialité</a></p></td></tr></table></td></tr></table></body></html>`;
  return { objet: `${g.titre} · L'infolettre de LMS Digital, ${titreMois}`, texte, html };
}

/* ------------------------------------------------------------------ numéro mensuel (tâche horaire) */
/**
 * Un passage. o : { catalogue, courriels, fidelite, guides (data/infolettre.json › guides) }. Rend un bilan sans donnée nominative.
 * Sous-requêtes : 1 (retraits, numéro, guides déjà présentés, nombre d'inscrits) + 1 (création ou état) + 1 (prise du lot) + NL_LOT + 1 (notes).
 */
export async function nlMensuel(env, o, maintenant = new Date()) {
  const q = nlQuand(maintenant), iso = maintenant.toISOString(), P = s => env.DB.prepare(s);
  const r0 = await nlLot(env, [P(NL_SQL_RETIRER).bind(iso), P(NL_SQL_NUMERO).bind(q.mois), P(NL_SQL_PRESENTES), P(NL_SQL_NB_CONFIRMES)]);
  const retires = (r0[0] && r0[0].meta && r0[0].meta.changes) || 0;
  let num = nlLignes(r0[1])[0] || null;
  const nb = (nlLignes(r0[3])[0] || {}).n || 0, base = retires ? { retires } : {};
  if (num && ["termine", "sans_contenu"].includes(num.etat)) return { ...base, numero: q.mois, etat: num.etat };
  if (!nlApresPremierMardi(q)) return { ...base, saute: "avant_premier_mardi" };
  if (q.h < NL_HEURES[0] || q.h >= NL_HEURES[1]) return { ...base, saute: "hors_heures" };
  const presentes = Object.fromEntries(nlLignes(r0[2]).map(x => [x.guide, x.quand]));
  const four = nlFournisseur(env, o.courriels);
  let c;
  if (!num) {
    c = nlChoisir(o.guides, presentes, o.catalogue, o.fidelite, q.mois, maintenant);
    if (!c) { await P(NL_SQL_NUMERO_CREER).bind(q.mois, "sans_contenu", null, null, null, null, four.nom || null, iso, nb).run(); console.log(`Infolettre ${q.mois} : aucun guide nouveau ou mis à jour, pas de numéro ce mois-ci.`); return { ...base, numero: q.mois, etat: "sans_contenu" }; }
    const etat = !four.branche ? "non_branche" : nb ? "en_cours" : "termine";
    const objet = nlNumero(c, q.mois, {}).objet;
    await P(NL_SQL_NUMERO_CREER).bind(q.mois, etat, c.guide.cle, c.conseil ? c.conseil.cle : null, c.offre ? c.offre.id : null, objet, four.nom || null, iso, nb).run();
    if (etat === "non_branche") console.log(`Infolettre ${q.mois} : fournisseur d'envoi non branché (INFOLETTRE_FOURNISSEUR, INFOLETTRE_CLE). Rien n'est parti : ${nb} destinataire(s), guide « ${c.guide.cle} ».`);
    if (etat !== "en_cours") return { ...base, numero: q.mois, etat, destinataires: nb, guide: c.guide.cle };
    num = { numero: q.mois, etat, guide: c.guide.cle, conseil: c.conseil ? c.conseil.cle : null, offre: c.offre ? c.offre.id : null, cree: iso };
  } else {
    if (!four.branche) return { ...base, numero: q.mois, etat: "non_branche", destinataires: nb };
    if (num.etat === "non_branche") await P(NL_SQL_NUMERO_ETAT).bind(q.mois, "en_cours", four.nom, nb).run();      // branché depuis : le numéro du mois part
    // Le contenu noté à la création du numéro : tous les destinataires reçoivent le même, même si un guide est publié entre deux passages.
    const par = Object.fromEntries((o.guides || []).map(g => [g.cle, g])), guide = par[num.guide];
    if (!guide) { await P(NL_SQL_NUMERO_FINI).bind(q.mois, iso).run(); console.log(`Infolettre ${q.mois} : guide « ${num.guide} » retiré du site, numéro arrêté.`); return { ...base, numero: q.mois, etat: "termine" }; }
    const fo = (o.catalogue.forfaits || []).find(f => f.id === num.offre);
    c = { guide, conseil: par[num.conseil] && par[num.conseil].conseil ? par[num.conseil] : null, offre: fo ? { id: fo.id, nom: fo.nom, texte: fo.texte } : null };
  }
  // Prise du lot AVANT l'envoi (clé primaire numéro + abonné) : un passage interrompu n'envoie jamais deux fois le même numéro.
  const lot = nlLignes(await P(NL_SQL_A_ENVOYER).bind(q.mois, NL_LOT).all());
  if (!lot.length) { await P(NL_SQL_NUMERO_FINI).bind(q.mois, iso).run(); return { ...base, numero: q.mois, etat: "termine" }; }
  const pris = await nlLot(env, lot.map(a => P(NL_SQL_PRENDRE).bind(q.mois, a.id, iso)));
  let envoyes = 0, echecs = 0; const notes = [];
  for (let i = 0; i < lot.length; i++) {
    if (!(pris[i] && pris[i].meta && pris[i].meta.changes)) continue;                          // déjà pris par un autre passage
    const a = lot[i], desabo = await dsbLien(env, DSB_LMS, a.courriel, +maintenant), prefs = await nlLienPreferences(env, a.courriel, +maintenant);
    const n = nlNumero(c, q.mois, { prefs, desabo }, { avecOffre: a.offres == null || Number(a.offres) === 1, inscrit: a.confirme_le });
    const r = await four.envoyer({ a: a.courriel, objet: n.objet, texte: n.texte, html: n.html, entetes: desabo ? dsbEntetes(desabo) : {}, etiquette: "infolettre", idem: `lms-infolettre-${q.mois}-${a.id}` });
    if (r.ok) envoyes++; else echecs++;
    notes.push(P(NL_SQL_NOTER).bind(q.mois, a.id, r.ok ? "envoye" : "echec", iso));
  }
  notes.push(P(NL_SQL_NUMERO_COMPTER).bind(q.mois, envoyes, echecs));
  await nlLot(env, notes);
  if (echecs) console.log(`Infolettre ${q.mois} : ${echecs} envoi(s) refusé(s) par ${four.nom} (non repris : jamais deux fois le même numéro).`);
  return { ...base, numero: q.mois, etat: "en_cours", envoyes, echecs };
}

/** Purge quotidienne, un aller-retour : inscriptions jamais confirmées, retraits et preuves échus, compteurs anti-abus, envois. */
export async function nlPurger(env, maintenant = new Date()) {
  const il = j => new Date(+maintenant - j * 864e5).toISOString(), iso = maintenant.toISOString();
  const p = { a: il(CS_INFOLETTRE_ATTENTE_JOURS), p: il(CS_INFOLETTRE_PREUVE_ANS * 365.25), m: iso, e: il(CS_INFOLETTRE_ENVOIS_JOURS) };
  const r = await nlLot(env, [env.DB.prepare(NL_SQL_RETIRER).bind(iso), ...NL_SQL_PURGE.map(([s, k]) => env.DB.prepare(s).bind(p[k]))]);
  const n = i => (r[i] && r[i].meta && r[i].meta.changes) || 0;
  const bilan = { retires: n(0), jamais_confirmees: n(1), retraits_echus: n(2), preuves: n(3) + n(4) };
  if (bilan.retires || bilan.jamais_confirmees || bilan.retraits_echus || bilan.preuves) console.log("Infolettre (purge) :", JSON.stringify(bilan));
  return bilan;
}

/** Compteurs pour /admin : aucun courriel, aucune empreinte. Tables pas encore créées : zéros. */
export async function nlCompteurs(env, courriels, maintenant = new Date()) {
  const four = nlFournisseur(env, courriels);
  let c = {}, numeros = [];
  try {
    const r = await nlLot(env, [env.DB.prepare(NL_SQL_COMPTEURS).bind(new Date(+maintenant - 30 * 864e5).toISOString()), env.DB.prepare(NL_SQL_NUMEROS)]);
    c = nlLignes(r[0])[0] || {}; numeros = nlLignes(r[1]);
  } catch { /* tables pas encore créées */ }
  const z = k => Number(c[k]) || 0;
  return { confirmes: z("confirmes"), attente: z("attente"), retires: z("retires"), envois_30j: z("envois_30j"), preuves: z("preuves"),
    preferences: { sans_suivi: z("sans_suivi"), sans_offres: z("sans_offres") },
    fournisseur: { nom: four.nom || null, branche: four.branche, courriel_confirmation: !!env.ZEPTO_TOKEN },
    numeros: numeros.map(x => ({ numero: x.numero, etat: x.etat, guide: x.guide, offre: x.offre, fournisseur: x.fournisseur, cree: x.cree, fini: x.fini, destinataires: Number(x.destinataires) || 0, envoyes: Number(x.envoyes) || 0, echecs: Number(x.echecs) || 0 })) };
}

/** Routeur du module : null si la route n'est pas à lui. o : { autorise, assurerTables, envoyerCourriel, hacher, fidelite, courriels }. */
export async function nlRouter(req, env, ctx, o) {
  const p = new URL(req.url).pathname;
  if (p === "/infolettre") {
    if (req.method === "OPTIONS") { const h = nlCors(req, env); return h ? new Response(null, { status: 204, headers: h }) : new Response(null, { status: 403 }); }
    if (req.method !== "POST") return nlJson({ ok: false, erreur: "Méthode non permise." }, 405);
    return nlInscrire(req, env, ctx, o);
  }
  if (p === "/infolettre/confirmer") return nlConfirmer(req, env, o);
  if (p === "/preferences") return nlPreferences(req, env, o);
  if (p === "/admin/infolettre") {
    if (req.method !== "GET") return nlJson({ ok: false, erreur: "Méthode non permise." }, 405);
    if (!(await o.autorise(req, env))) return nlJson({ ok: false, erreur: "Clé invalide." }, 401);
    await o.assurerTables(env);
    return nlJson({ ok: true, infolettre: await nlCompteurs(env, o.courriels) });
  }
  return null;
}
