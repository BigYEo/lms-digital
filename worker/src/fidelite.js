/**
 * LMS Digital — fidélisation des clients : messages automatiques après la mise en ligne, à partir des données déjà en base.
 * Information juridique, pas un avis (gabarits à faire relire) : Loi canadienne anti-pourriel (LCAP) et Loi 25.
 *
 * Chaque message : déclencheur, source des données, classement, canal, fréquence, arrêt (FD_MESSAGES et worker/README.md).
 *
 *   type            déclencheur (jours depuis surveillance.en_ligne)      classement              canal                  fréquence
 *   j30             30 à 45 jours                                         suivi (non essentiel)   ZeptoMail              une fois
 *   bilan           chaque anniversaire, jusqu'à 30 jours après           suivi (non essentiel)   ZeptoMail              une fois par année
 *   avis            10 à 30 jours, si AVIS_GOOGLE existe                  promotionnel            fournisseur promo      une fois
 *   recommandation  45 à 90 jours, si le programme est actif              promotionnel            fournisseur promo      une fois
 *   forfait         60 à 120 jours, sans abonnement actif                 promotionnel            fournisseur promo      une fois
 *
 * Déjà faits ailleurs, jamais refaits ici : rapport mensuel des sites hébergés (surveillance.js), rappels avant l'échéance du nom de
 * domaine (domaines.js : 60 et 45 jours), « votre site est en ligne » avec le lien d'avis (retours.js), échec de paiement d'un
 * forfait (Stripe et data/courriels.json › echec_paiement). Un forfait mensuel n'a pas d'échéance : il se renouvelle chaque mois.
 *
 * Classement. « Suivi » : renseignements factuels sur le site que la personne a acheté ; envoyé par ZeptoMail comme le rapport
 * mensuel, type « lms_suivi_site » (desabo.js : non essentiel, jamais envoyé à une personne désabonnée). « Promotionnel » : avis,
 * recommandation, forfait ; ZeptoMail ne les accepte pas : ils partent par le fournisseur d'envoi promotionnel (infolettre.js ›
 * nlFournisseur) et, tant qu'il n'est pas branché, ils ne partent pas du tout (comptés « attente_fournisseur » dans le bilan).
 *
 * Consentement (LCAP, art. 10(9) a) et 10(10) : relation d'affaires en cours). Un message part seulement si le client a un abonnement
 * actif, ou un paiement depuis moins de CS_FIDELITE_RELATION_JOURS (730) jours, ou s'il est inscrit à l'infolettre (consentement exprès).
 * Arrêt, pour tous : désabonné de LMS (desabonnements, site « _lms ») ; catégorie décochée au centre de préférences (nl_prefs) ;
 * dossier qui n'est plus « client » ; site inactif ; contact par téléphone. Jamais plus d'un message par FD_ECART_JOURS (14) jours.
 * Chaque message est pris une seule fois (fd_envois, clé primaire) AVANT l'envoi : jamais deux fois le même.
 *
 * Recommandation (data/fidelite.json › recommandation ; décision de Simon : « actif » et « credit_cents »). Le client reçoit un lien
 * lmsdigital.ca/soumission/?ref=<code> ; le configurateur joint le code à la demande (projet.parrain). Quand le projet recommandé est
 * payé au complet (facture « solde » ou « complet » payée), un crédit est porté au solde du client Stripe de celui qui recommande
 * (customers/<id>/balance_transactions, montant négatif) : Stripe l'applique tout seul à sa prochaine facture. Clé d'idempotence par
 * projet recommandé : jamais deux crédits. Programme inactif : aucun code, aucune invitation, aucun crédit.
 *
 * Tâche horaire (NL_CRON, index.js) : fdTache = numéro de l'infolettre, puis FD_LOT messages, puis une recommandation. De 9 h à 17 h.
 * Tous les noms de ce module commencent par « fd » ou « FD_ » (le Worker est assemblé en un seul fichier).
 */
import { appel, enSolde } from "./stripe.js";
import { LMS_IDENT } from "./sites.js";
import { CS_FIDELITE_RELATION_JOURS } from "./conservation.js";
import { DSB_LMS, dsbEmpreinte, dsbLien, dsbEntetes } from "./desabo.js";
import { NL_SITE, nlFournisseur, nlLienPreferences, nlQuand, nlMensuel, nlCompteurs } from "./infolettre.js";

export const FD_LOT = 2;                         // messages par passage (4 sous-requêtes chacun par ZeptoMail)
export const FD_EXAMINES = 8;                    // clients dont un message est dû, examinés par passage (préférences et exclusions lues en un lot)
export const FD_ECART_JOURS = 14;                // jamais deux messages de fidélisation au même client en moins de 14 jours
export const FD_HEURES = [9, 17];                // fenêtre d'envoi, heure du Québec
export const FD_ESSAIS_CREDIT = 5;               // essais du crédit Stripe avant « a_regler »
export const FD_ACTIFS = ["active", "trialing", "past_due"];
export const FD_MESSAGES = {
  j30: { categorie: "site", canal: "zepto", de: 30, a: 45 },
  bilan: { categorie: "site", canal: "zepto", annuel: 30 },
  avis: { categorie: "offres", canal: "promo", de: 10, a: 30 },
  recommandation: { categorie: "offres", canal: "promo", de: 45, a: 90 },
  forfait: { categorie: "offres", canal: "promo", de: 60, a: 120 }
};
export const FD_ORDRE = ["j30", "bilan", "avis", "recommandation", "forfait"];
const FD_COURRIEL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,190}\.[a-z]{2,24}$/i;
const FD_FUSEAU = "America/Toronto";
const FD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";       // sans 0, O, 1, I : un code se dicte au téléphone
export const FD_CODE = /^[A-HJ-NP-Z2-9]{8}$/;

export const FD_SQL_TABLES = [
  "CREATE TABLE IF NOT EXISTS fd_envois (cle TEXT PRIMARY KEY, demande TEXT NOT NULL, type TEXT NOT NULL, periode TEXT NOT NULL, quand TEXT NOT NULL, etat TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_fd_envois_demande ON fd_envois (demande, quand)",
  "CREATE TABLE IF NOT EXISTS fd_parrains (code TEXT PRIMARY KEY, demande TEXT NOT NULL UNIQUE, cree TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS fd_recommandations (filleul TEXT PRIMARY KEY, parrain TEXT NOT NULL, code TEXT NOT NULL, cree TEXT NOT NULL, etat TEXT NOT NULL, credit_cents INTEGER, stripe_id TEXT, essais INTEGER NOT NULL DEFAULT 0, maj TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_fd_recommandations_parrain ON fd_recommandations (parrain, etat)"
];
/**
 * Clients dont le site est en ligne, avec tout ce qu'un message peut dire, en une requête. ?1 : mise en ligne au plus tard (10 jours),
 * ?2 : il y a 365 jours (jour), ?3 : il y a 90 jours (ISO), ?4 : il y a 365 jours (ISO), ?5 : limite.
 */
export const FD_SQL_CLIENTS = "SELECT d.id, d.nom, d.entreprise, d.contact, s.id AS site, s.domaines, v.en_ligne, v.domaine_expire, " +
  "(SELECT group_concat(f.statut) FROM factures f WHERE f.demande = d.id AND f.type = 'abonnement') AS abonnements, " +
  "(SELECT MAX(f.cree) FROM factures f WHERE f.demande = d.id AND f.statut = 'paid') AS dernier_paiement, " +
  "(SELECT group_concat(e.cle, ' ') FROM fd_envois e WHERE e.demande = d.id) AS deja, " +
  "(SELECT MAX(e.quand) FROM fd_envois e WHERE e.demande = d.id AND e.etat IN ('envoye', 'en_cours')) AS dernier_envoi, " +
  "(SELECT SUM(j.verifs) FROM surveillance_jours j WHERE j.site_id = s.id AND j.jour >= substr(v.en_ligne, 1, 10)) AS verifs, " +
  "(SELECT SUM(j.reussites) FROM surveillance_jours j WHERE j.site_id = s.id AND j.jour >= substr(v.en_ligne, 1, 10)) AS reussites, " +
  "(SELECT SUM(j.verifs) FROM surveillance_jours j WHERE j.site_id = s.id AND j.jour >= ?2) AS verifs_an, " +
  "(SELECT SUM(j.reussites) FROM surveillance_jours j WHERE j.site_id = s.id AND j.jour >= ?2) AS reussites_an, " +
  "(SELECT COUNT(*) FROM messages m WHERE m.site = s.id AND m.recu >= v.en_ligne) AS messages, " +
  "(SELECT COUNT(*) FROM messages m WHERE m.site = s.id AND m.recu >= ?3) AS messages_90j, " +
  "(SELECT COUNT(*) FROM modif_demandes q WHERE q.site_id = s.id AND q.statut = 'faite' AND q.recue >= ?4) AS modifs_an " +
  "FROM demandes d JOIN sites s ON s.id = lower(d.id) JOIN surveillance v ON v.site_id = s.id " +
  "WHERE d.statut = 'client' AND s.actif = 1 AND v.en_ligne IS NOT NULL AND v.en_ligne <= ?1 ORDER BY COALESCE((SELECT MAX(e.quand) FROM fd_envois e WHERE e.demande = d.id), ''), v.en_ligne LIMIT ?5";
// Exclusion, préférences et inscription d'une adresse (par son empreinte), en une ligne.
export const FD_SQL_PERSONNE = "SELECT (SELECT quand FROM desabonnements WHERE site_id = '" + DSB_LMS + "' AND empreinte = ?1) AS exclu, (SELECT site FROM nl_prefs WHERE empreinte = ?1) AS site, " +
  "(SELECT offres FROM nl_prefs WHERE empreinte = ?1) AS offres, (SELECT statut FROM nl_abonnes WHERE empreinte = ?1) AS abonne";
const FD_SQL_PRENDRE = "INSERT OR IGNORE INTO fd_envois (cle, demande, type, periode, quand, etat) VALUES (?1, ?2, ?3, ?4, ?5, ?6)";
const FD_SQL_NOTER = "UPDATE fd_envois SET etat = ?2, quand = ?3 WHERE cle = ?1";
const FD_SQL_RELACHER = "DELETE FROM fd_envois WHERE cle = ?1 AND etat = 'en_cours'";
const FD_SQL_CODE_CREER = "INSERT OR IGNORE INTO fd_parrains (code, demande, cree) VALUES (?1, ?2, ?3)";
const FD_SQL_CODE = "SELECT code FROM fd_parrains WHERE demande = ?1";
const FD_SQL_BILAN = "INSERT INTO etat (cle, valeur) VALUES ('fidelite_bilan', ?1) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur";
// Recommandations : une demande reçue APRÈS la création du code, d'une autre personne que celle qui recommande.
export const FD_SQL_RECO_INSCRIRE = "INSERT OR IGNORE INTO fd_recommandations (filleul, parrain, code, cree, etat, maj) SELECT d.id, p.demande, p.code, ?1, 'inscrite', ?1 FROM demandes d " +
  "JOIN fd_parrains p ON p.code = upper(CASE WHEN json_valid(d.donnees) THEN json_extract(d.donnees, '$.parrain') END) JOIN demandes pd ON pd.id = p.demande " +
  "WHERE d.id <> p.demande AND d.recu > p.cree AND lower(trim(d.contact)) <> lower(trim(pd.contact))";
export const FD_SQL_RECO_DUES = "SELECT r.filleul, r.parrain, r.code, r.essais, pd.nom, pd.contact, pd.statut, " +
  "(SELECT f.client FROM factures f WHERE f.demande = r.parrain AND f.client IS NOT NULL ORDER BY f.cree DESC LIMIT 1) AS client, " +
  "(SELECT COUNT(*) FROM fd_recommandations y WHERE y.parrain = r.parrain AND y.etat = 'accordee' AND y.maj > ?1) AS cette_annee " +
  "FROM fd_recommandations r JOIN demandes pd ON pd.id = r.parrain WHERE r.etat = 'inscrite' " +
  "AND EXISTS (SELECT 1 FROM factures f WHERE f.demande = r.filleul AND f.type IN ('solde', 'complet') AND f.statut = 'paid') ORDER BY r.cree LIMIT ?2";
const FD_SQL_RECO_PRENDRE = "UPDATE fd_recommandations SET etat = 'en_cours', essais = essais + 1, maj = ?2 WHERE filleul = ?1 AND etat = 'inscrite'";
const FD_SQL_RECO_ETAT = "UPDATE fd_recommandations SET etat = ?2, credit_cents = ?3, stripe_id = ?4, maj = ?5 WHERE filleul = ?1";
export const FD_SQL_COMPTEURS = [
  "SELECT type, etat, COUNT(*) AS n FROM fd_envois GROUP BY type, etat ORDER BY type, etat",
  "SELECT etat, COUNT(*) AS n, COALESCE(SUM(credit_cents), 0) AS cents FROM fd_recommandations GROUP BY etat ORDER BY etat",
  "SELECT (SELECT COUNT(*) FROM fd_parrains) AS codes, (SELECT valeur FROM etat WHERE cle = 'fidelite_bilan') AS bilan"
];
/** Purge quotidienne : traces des dossiers détruits (conservation.js, vieprivee.js), en un aller-retour. */
export const FD_SQL_PURGE = [
  "DELETE FROM fd_envois WHERE demande NOT IN (SELECT id FROM demandes)",
  "DELETE FROM fd_parrains WHERE demande NOT IN (SELECT id FROM demandes)",
  "DELETE FROM fd_recommandations WHERE parrain NOT IN (SELECT id FROM demandes)"
];

async function fdLot(env, q) {
  if (typeof env.DB.batch === "function") return env.DB.batch(q);
  const out = []; for (const x of q) out.push(await x.all()); return out;
}
const fdLignes = r => (r && r.results) || [];
const fdChanges = r => (r && r.meta && r.meta.changes) || 0;
export async function fdTables(env) { await fdLot(env, FD_SQL_TABLES.map(s => env.DB.prepare(s))); }
export async function fdPurger(env) { await fdLot(env, FD_SQL_PURGE.map(s => env.DB.prepare(s))); }

/* ------------------------------------------------------------------ ce qui est dû */
const fdJours = (de, a) => Math.floor((+a - Date.parse(de)) / 864e5);
/** Programme de recommandation : actif seulement avec un crédit positif (data/fidelite.json › recommandation). */
export const fdProgramme = cfg => { const r = (cfg && cfg.recommandation) || {}; return r.actif === true && Number.isInteger(r.credit_cents) && r.credit_cents > 0 ? { credit: r.credit_cents, max: Number(r.max_par_an) || 0 } : null; };
const fdAbonne = x => String(x.abonnements || "").split(",").some(s => FD_ACTIFS.includes(s));
/** Anniversaires passés depuis la mise en ligne, et jours écoulés depuis le dernier (date du Québec, 29 février compris). */
export function fdAnniversaire(enLigne, maintenant) {
  const d = new Date(enLigne), m = new Date(maintenant);
  let ans = m.getUTCFullYear() - d.getUTCFullYear();
  const anniv = a => Date.UTC(d.getUTCFullYear() + a, d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes());
  if (anniv(ans) > +m) ans--;
  return ans < 1 ? { ans: 0, depuis: -1 } : { ans, depuis: Math.floor((+m - anniv(ans)) / 864e5) };
}
/**
 * Messages dus à un client (ligne de FD_SQL_CLIENTS), dans l'ordre FD_ORDRE : [{ type, periode, cle }]. promo : le fournisseur
 * promotionnel est branché ; sinon les messages promotionnels ne sont pas dus (rendus dans « attente » : ils attendent le fournisseur).
 */
export function fdDus(x, env, cfg, maintenant, promo) {
  const j = fdJours(x.en_ligne, maintenant), deja = new Set(String(x.deja || "").split(" ").filter(Boolean)), dus = [], attente = [];
  if (x.dernier_envoi && fdJours(x.dernier_envoi, maintenant) < FD_ECART_JOURS) return { dus, attente };
  const voir = (type, periode, ok) => {
    const cle = `${type}|${x.id}|${periode}`;
    if (!ok || deja.has(cle)) return;
    (FD_MESSAGES[type].canal === "promo" && !promo ? attente : dus).push({ type, periode, cle });
  };
  const dans = t => j >= FD_MESSAGES[t].de && j <= FD_MESSAGES[t].a, an = fdAnniversaire(x.en_ligne, maintenant);
  voir("j30", "1", dans("j30"));
  voir("bilan", String(an.ans), an.ans >= 1 && an.depuis <= FD_MESSAGES.bilan.annuel);
  voir("avis", "1", dans("avis") && /^https:\/\/\S+$/.test(String(env.AVIS_GOOGLE || "")));
  voir("recommandation", "1", dans("recommandation") && !!fdProgramme(cfg));
  voir("forfait", "1", dans("forfait") && !fdAbonne(x));
  return { dus, attente };
}

/* ------------------------------------------------------------------ textes */
const fdPrenom = x => String(x.nom || "").trim().split(/\s+/)[0] || "";
const fdBonjour = x => (fdPrenom(x) ? `Bonjour ${fdPrenom(x)},` : "Bonjour,");
const fdDate = iso => new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeZone: FD_FUSEAU }).format(new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso + "T12:00:00Z" : iso));
const fdDomaine = x => { try { return (JSON.parse(x.domaines || "[]")[0] || "").replace(/^www\./, ""); } catch { return ""; } };
const fdPct = (r, v) => new Intl.NumberFormat("fr-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.floor((r / v) * 10000) / 100) + " %";   // arrondi vers le bas : jamais à notre avantage
const fdNb = n => new Intl.NumberFormat("fr-CA").format(n);
const fdDollars = c => new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD", minimumFractionDigits: c % 100 ? 2 : 0 }).format(c / 100);
const fdMsg = n => (n === 0 ? "aucun message reçu" : n === 1 ? "1 message vous a été transmis" : `${fdNb(n)} messages vous ont été transmis`);
const fdSite = x => fdDomaine(x) || "votre site";
/** Lignes factuelles communes : seulement ce que les systèmes mesurent (une ligne absente = une donnée que nous n'avons pas). */
function fdFaits(x, { verifs, reussites, messages, periodeMessages, maintenant }) {
  const v = Number(verifs) || 0, r = Number(reussites) || 0, exp = x.domaine_expire && Date.parse(x.domaine_expire + "T23:59:59Z") > +maintenant ? x.domaine_expire : null;
  return [
    v > 0 ? `Disponibilité : ${fdPct(r, v)} (${fdNb(v)} vérifications automatiques, jour et nuit).` : null,
    `Formulaire de contact : ${fdMsg(Number(messages) || 0)} ${periodeMessages}.`,
    exp ? `Nom de domaine : prochain renouvellement le ${fdDate(exp)}.` : null
  ].filter(Boolean);
}
const fdRaison = (x, prefs) => [`Vous recevez ce suivi parce que LMS Digital a livré votre site (dossier ${x.id}).`, prefs ? `Choisir ce que vous recevez : ${prefs}` : null].filter(Boolean).join("\n");
/** « Votre site a 30 jours » (suivi, ZeptoMail). Le pied légal (identification, désabonnement) est ajouté à l'envoi (sites.js › piedLcap). */
export function fdCourrielJ30(x, maintenant, prefs = "") {
  const s = fdSite(x);
  return { objet: `Votre site a 30 jours · ${s}`, corps: [
    fdBonjour(x), "",
    `${fdDomaine(x) ? "Votre site " + s : "Votre site"} est en ligne depuis le ${fdDate(x.en_ligne)}. Voici ce que nos systèmes ont mesuré depuis.`, "",
    ...fdFaits(x, { verifs: x.verifs, reussites: x.reussites, messages: x.messages, periodeMessages: "depuis la mise en ligne", maintenant }), "",
    "Ce bilan ne compte pas vos visiteurs : il contient seulement ce que nos systèmes vérifient eux-mêmes.", "",
    "La suite : un bilan vous sera envoyé chaque année, à la date anniversaire de la mise en ligne. Un changement à faire sur votre site ? Répondez à ce courriel.", "",
    "L'équipe LMS Digital", "", fdRaison(x, prefs)].join("\n") };
}
/** Bilan annuel (suivi, ZeptoMail). */
export function fdCourrielBilan(x, ans, maintenant, prefs = "") {
  const s = fdSite(x), modifs = Number(x.modifs_an) || 0;
  return { objet: `Bilan annuel de votre site · ${s} · ${ans} an${ans > 1 ? "s" : ""}`, corps: [
    fdBonjour(x), "",
    `${fdDomaine(x) ? "Votre site " + s : "Votre site"} est en ligne depuis ${ans} an${ans > 1 ? "s" : ""} (mise en ligne le ${fdDate(x.en_ligne)}). Voici son bilan des 12 derniers mois.`, "",
    ...fdFaits(x, { verifs: x.verifs_an, reussites: x.reussites_an, messages: x.messages_90j, periodeMessages: "au cours des 90 derniers jours (nous n'en gardons pas de copie plus longtemps)", maintenant }),
    modifs ? `Demandes de modifications traitées : ${fdNb(modifs)}.` : null,
    `Forfait mensuel : ${fdAbonne(x) ? "actif" : "aucun"}.`, "",
    "À vérifier une fois par année, en cinq minutes :",
    "- vos heures d'ouverture, votre téléphone et votre adresse ;",
    "- vos services et vos prix ;",
    "- vos photos : montrent-elles encore votre travail d'aujourd'hui ?",
    "- votre fiche Google : mêmes heures et même téléphone que sur le site.", "",
    "Un changement à faire ? Répondez à ce courriel en nous disant quoi changer.", "",
    "L'équipe LMS Digital", "", fdRaison(x, prefs)].filter(l => l !== null).join("\n") };
}
/** Messages promotionnels : { objet, lignes } ; le pied et le HTML sont faits par fdPromo. */
export function fdTextePromo(type, x, env, cat, cfg, code = "", maintenant = new Date()) {
  const s = fdSite(x), depuis = `${fdDomaine(x) ? "Votre site " + s : "Votre site"} est en ligne depuis le ${fdDate(x.en_ligne)}.`;
  if (type === "avis") return { objet: "Votre avis sur LMS Digital, en une minute", lignes: [fdBonjour(x), "",
    `${depuis} Votre avis aide d'autres entreprises d'ici à choisir, et il nous dit quoi améliorer.`, "",
    `Laisser un avis sur Google : ${env.AVIS_GOOGLE}`, "",
    "Bon ou moins bon, écrivez ce que vous pensez vraiment. Nous ne le demandons qu'une fois, et rien n'est offert en échange.", "", "L'équipe LMS Digital"] };
  if (type === "recommandation") {
    const p = fdProgramme(cfg), credit = fdDollars(p.credit);
    return { objet: `Recommandez LMS Digital : ${credit} de crédit pour vous`, lignes: [fdBonjour(x), "",
      "Vous connaissez une entreprise qui a besoin d'un site web ? Envoyez-lui votre lien :", `${NL_SITE}/soumission/?ref=${code}`, "",
      `Quand son projet est payé au complet, un crédit de ${credit} est porté à votre compte chez LMS Digital. Il s'applique tout seul à votre prochaine facture, par exemple celle de votre forfait mensuel.`,
      p.max ? `Au plus ${p.max} crédits par année. Le crédit n'est pas remboursable en argent.` : "Le crédit n'est pas remboursable en argent.", "", "L'équipe LMS Digital"] };
  }
  const lancement = enSolde(cat, maintenant.toISOString());
  const fs = ["hebergement", "tranquillite"].map(id => (cat.forfaits || []).find(f => f.id === id)).filter(Boolean);
  return { objet: "Garder votre site en ligne et à jour : les forfaits mensuels", lignes: [fdBonjour(x), "",
    `${depuis} Vous n'avez pas de forfait mensuel. Si vous préférez nous confier la suite, voici les deux forfaits qui gardent un site en ligne et à jour :`, "",
    ...fs.map(f => `- ${f.nom} : ${fdDollars(Math.round((lancement ? f.prix : f.regulier) * 100))} par mois. ${f.texte}`), "",
    (lancement ? `Prix de lancement jusqu'au ${cat.solde.fin_texte}. ` : "") + "Sans engagement : vous annulez quand vous voulez.",
    `Tous les forfaits : ${NL_SITE}/forfaits/`, "", "L'équipe LMS Digital"] };
}
const fdEsc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fdLiens = t => fdEsc(t).replace(/https:\/\/[^\s<]+/g, u => `<a href="${u}" style="color:#C2410C">${u}</a>`);
/**
 * Message promotionnel complet : { objet, texte, html, entetes }. Pied : identification de l'expéditeur, raison de l'envoi,
 * centre de préférences et désabonnement (lien signé de desabo.js, en un clic). Aucune image, aucun suivi.
 */
export async function fdPromo(env, x, m, maintenant = new Date()) {
  const desabo = await dsbLien(env, DSB_LMS, x.contact, +maintenant), prefs = await nlLienPreferences(env, x.contact, +maintenant);
  const pied = ["—", LMS_IDENT, `Vous recevez ce courriel parce que vous êtes client de LMS Digital (dossier ${x.id}).`,
    prefs ? `Choisir ce que vous recevez : ${prefs}` : null, desabo ? `Se désabonner : ${desabo}` : "Pour ne plus recevoir de courriels de notre part, répondez « désabonner ».",
    `Politique de confidentialité : ${NL_SITE}/confidentialite.html`].filter(Boolean);
  const par = l => l.map(t => (t === "" ? "" : `<p style="margin:0 0 10px">${fdLiens(t)}</p>`)).join("");
  const html = `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${fdEsc(m.objet)}</title></head>` +
    `<body style="margin:0;padding:24px 12px;background:#F4F1EA;color:#14161A;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.55">` +
    `<div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;padding:28px">${par(m.lignes)}` +
    `<div style="margin-top:22px;padding-top:16px;border-top:1px solid #E3DFD5;font-size:13px;color:#5C5C66">${par(pied.slice(1).flatMap(l => l.split("\n")))}</div></div></body></html>`;
  return { objet: m.objet, texte: [...m.lignes, "", ...pied].join("\n"), html, entetes: desabo ? dsbEntetes(desabo) : {} };
}

/* ------------------------------------------------------------------ passage : messages aux clients */
const fdCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => FD_ALPHABET[b % 32]).join("");
/**
 * Un passage. o : { envoyerCourriel, catalogue, courriels, fidelite }. Rend { examines, envoyes: { type: n }, exclus, attente_fournisseur… }.
 * Sous-requêtes : 1 (clients) + 1 (personnes) + par message 1 (prise) + 3 (ZeptoMail : exclusion, plafond, envoi) ou 1 (fournisseur) + 1 (notes).
 */
export async function fdSuivi(env, o, maintenant = new Date()) {
  const iso = maintenant.toISOString(), il = j => new Date(+maintenant - j * 864e5), P = s => env.DB.prepare(s);
  const four = nlFournisseur(env, o.courriels);
  const clients = fdLignes(await P(FD_SQL_CLIENTS).bind(il(10).toISOString(), il(365).toISOString().slice(0, 10), il(90).toISOString(), il(365).toISOString(), 300).all());
  const bilan = { clients: clients.length, envoyes: {}, exclus: 0, sans_consentement: 0, echecs: 0, attente_fournisseur: 0 };
  const file = [];
  for (const x of clients) {
    const { dus, attente } = fdDus(x, env, o.fidelite, maintenant, four.branche);
    bilan.attente_fournisseur += attente.length;
    if (dus.length && file.length < FD_EXAMINES) file.push({ x, du: dus[0] });
  }
  if (!file.length) return bilan;
  const notes = [], noter = (du, x, etat) => notes.push(P(FD_SQL_PRENDRE).bind(du.cle, x.id, du.type, du.periode, iso, etat));
  // Contact par téléphone : rien à envoyer, noté pour ne pas y revenir à chaque passage.
  const joignables = file.filter(({ x, du }) => (FD_COURRIEL.test(String(x.contact || "").trim()) ? true : (noter(du, x, "sans_courriel"), false)));
  const empreintes = await Promise.all(joignables.map(({ x }) => dsbEmpreinte(x.contact)));
  const personnes = joignables.length ? await fdLot(env, empreintes.map(e => P(FD_SQL_PERSONNE).bind(e))) : [];
  let n = 0;
  for (let i = 0; i < joignables.length && n < FD_LOT; i++) {
    const { x, du } = joignables[i], p = fdLignes(personnes[i])[0] || {}, def = FD_MESSAGES[du.type];
    if (p.exclu || (p[def.categorie] != null && Number(p[def.categorie]) === 0)) { noter(du, x, "exclu"); bilan.exclus++; continue; }
    // Relation d'affaires en cours (abonnement actif ou paiement depuis moins de 2 ans), ou consentement exprès (infolettre confirmée).
    const relation = fdAbonne(x) || (x.dernier_paiement && fdJours(x.dernier_paiement, maintenant) <= CS_FIDELITE_RELATION_JOURS) || p.abonne === "confirme";
    if (!relation) { noter(du, x, "sans_consentement"); bilan.sans_consentement++; continue; }
    const code = fdCode();
    const pris = await fdLot(env, [P(FD_SQL_PRENDRE).bind(du.cle, x.id, du.type, du.periode, iso, "en_cours"),
      ...(du.type === "recommandation" ? [P(FD_SQL_CODE_CREER).bind(code, x.id, iso), P(FD_SQL_CODE).bind(x.id)] : [])]);
    if (!fdChanges(pris[0])) continue;                                                        // déjà pris par un autre passage
    n++;
    let r;
    try {
      if (def.canal === "zepto") {
        const prefs = await nlLienPreferences(env, x.contact, +maintenant);
        const m = du.type === "j30" ? fdCourrielJ30(x, maintenant, prefs) : fdCourrielBilan(x, Number(du.periode), maintenant, prefs);
        // « bas », jamais mis en file : un message retenu par le plafond du jour est relâché et repart au passage suivant.
        r = await o.envoyerCourriel(env, { a: String(x.contact).trim(), nom: x.nom, objet: m.objet, corps: m.corps, priorite: "bas", differer: false, desabo: { site: DSB_LMS, type: "lms_suivi_site" } });
      } else {
        const m = await fdPromo(env, x, fdTextePromo(du.type, x, env, o.catalogue, o.fidelite, du.type === "recommandation" ? (fdLignes(pris[2])[0] || {}).code || code : "", maintenant), maintenant);
        r = await four.envoyer({ a: String(x.contact).trim(), objet: m.objet, texte: m.texte, html: m.html, entetes: m.entetes, etiquette: "fidelite-" + du.type, idem: "lms-fidelite-" + du.cle.replace(/[^A-Za-z0-9-]/g, "-") });
      }
    } catch (e) { r = { ok: false, detail: String((e && e.message) || e) }; }
    if (r && r.ok) { notes.push(P(FD_SQL_NOTER).bind(du.cle, "envoye", iso)); bilan.envoyes[du.type] = (bilan.envoyes[du.type] || 0) + 1; }
    else if (r && r.exclu) { notes.push(P(FD_SQL_NOTER).bind(du.cle, "exclu", iso)); bilan.exclus++; }
    else if (r && (r.plafond || r.saute || r.non_branche)) { notes.push(P(FD_SQL_RELACHER).bind(du.cle)); bilan.reportes = (bilan.reportes || 0) + 1; n = FD_LOT; }   // plafond du jour ou courriels pas branchés : plus tard
    else { notes.push(P(FD_SQL_NOTER).bind(du.cle, "echec", iso)); bilan.echecs++; console.log(`Fidélisation : ${du.type} refusé pour ${x.id} (${(r && (r.status || r.detail)) || "erreur"}), non repris.`); }
  }
  if (notes.length) await fdLot(env, notes);
  return bilan;
}

/* ------------------------------------------------------------------ passage : recommandations */
export function fdCourrielCredit(x, cents, filleul) {
  return { objet: `Merci : ${fdDollars(cents)} de crédit à votre compte`, corps: [fdBonjour(x), "",
    `Le projet que vous avez recommandé (${filleul}) est payé au complet. Merci !`, "",
    `Un crédit de ${fdDollars(cents)} est porté à votre compte chez LMS Digital. Il s'applique tout seul à votre prochaine facture : rien à faire de votre côté.`, "",
    "L'équipe LMS Digital", "", `Vous recevez cet avis parce qu'un crédit a été porté à votre compte (dossier ${x.id}).`].join("\n") };
}
/**
 * Inscrit les demandes arrivées avec un code, puis accorde UN crédit par passage (projet recommandé payé au complet).
 * Sous-requêtes : 1 (inscription et lecture) + 1 (prise) + 1 (Stripe) + 1 (état) + 3 (avis au client).
 */
export async function fdRecommandations(env, o, maintenant = new Date()) {
  const p = fdProgramme(o.fidelite);
  if (!p) return { saute: "programme_inactif" };
  const iso = maintenant.toISOString(), P = s => env.DB.prepare(s);
  const r0 = await fdLot(env, [P(FD_SQL_RECO_INSCRIRE).bind(iso), P(FD_SQL_RECO_DUES).bind(new Date(+maintenant - 365 * 864e5).toISOString(), 1)]);
  const bilan = { inscrites: fdChanges(r0[0]), accordees: 0 }, x = fdLignes(r0[1])[0];
  if (!x) return bilan;
  if (!fdChanges(await P(FD_SQL_RECO_PRENDRE).bind(x.filleul, iso).run())) return bilan;
  const etat = (e, cents = null, id = null) => P(FD_SQL_RECO_ETAT).bind(x.filleul, e, cents, id, iso).run();
  if (p.max && Number(x.cette_annee) >= p.max) { await etat("plafond"); bilan.plafond = 1; return bilan; }
  if (!x.client || !env.STRIPE_KEY) { await etat("a_regler"); bilan.a_regler = 1; console.log(`Recommandation ${x.filleul} : aucun client Stripe pour ${x.parrain} (ou STRIPE_KEY absente) : crédit à régler à la main.`); return bilan; }
  let t;
  try {
    t = await appel(env, "POST", `customers/${encodeURIComponent(x.client)}/balance_transactions`, { amount: -p.credit, currency: "cad", description: `Recommandation ${x.filleul} : merci` }, { idem: "lms-recommandation-" + x.filleul });
  } catch (e) {
    const fini = Number(x.essais) + 1 >= FD_ESSAIS_CREDIT;
    await etat(fini ? "a_regler" : "inscrite");
    console.log(`Recommandation ${x.filleul} : crédit Stripe refusé (${String((e && e.message) || e).slice(0, 160)})${fini ? " : à régler à la main." : ", nouvel essai au prochain passage."}`);
    bilan.echec = 1; return bilan;
  }
  await etat("accordee", p.credit, (t && t.id) || null);
  bilan.accordees = 1;
  if (FD_COURRIEL.test(String(x.contact || "").trim())) {
    const m = fdCourrielCredit({ id: x.parrain, nom: x.nom }, p.credit, x.filleul);
    await o.envoyerCourriel(env, { a: String(x.contact).trim(), nom: x.nom, objet: m.objet, corps: m.corps, priorite: "normal" }).catch(() => null);   // avis sur son compte : essentiel
  }
  return bilan;
}

/* ------------------------------------------------------------------ tâche horaire et compteurs */
/** Tâche horaire (NL_CRON) : infolettre du mois, suivi des clients, recommandations. Chaque partie est isolée des erreurs des autres. */
export async function fdTache(env, o, maintenant = new Date()) {
  const bilan = { quand: maintenant.toISOString() }, h = nlQuand(maintenant).h;
  const essai = async (cle, f) => { try { bilan[cle] = await f(); } catch (e) { bilan[cle] = { erreur: String((e && e.message) || e).slice(0, 200) }; console.log(`Fidélisation (${cle}) :`, e && e.message); } };
  await essai("infolettre", () => nlMensuel(env, o, maintenant));
  if (h >= FD_HEURES[0] && h < FD_HEURES[1]) {
    await essai("suivi", () => fdSuivi(env, o, maintenant));
    await essai("recommandations", () => fdRecommandations(env, o, maintenant));
  }
  try { await env.DB.prepare(FD_SQL_BILAN).bind(JSON.stringify(bilan)).run(); } catch { /* le bilan n'est qu'un témoin */ }
  return bilan;
}
/** Compteurs pour /admin : par type et par état, jamais un nom ni une adresse. Tables pas encore créées : vides. */
export async function fdCompteurs(env, o) {
  let r = [];
  try { r = await fdLot(env, FD_SQL_COMPTEURS.map(s => env.DB.prepare(s))); } catch { /* tables pas encore créées */ }
  const messages = {};
  for (const x of fdLignes(r[0])) (messages[x.type] = messages[x.type] || {})[x.etat] = Number(x.n) || 0;
  const reco = Object.fromEntries(fdLignes(r[1]).map(x => [x.etat, { n: Number(x.n) || 0, cents: Number(x.cents) || 0 }])), d = fdLignes(r[2])[0] || {};
  let dernier = null; try { dernier = d.bilan ? JSON.parse(d.bilan) : null; } catch { dernier = null; }
  const p = fdProgramme(o.fidelite);
  return { messages, avis_google: /^https:\/\/\S+$/.test(String(env.AVIS_GOOGLE || "")),
    recommandation: { actif: !!p, credit_cents: p ? p.credit : 0, codes: Number(d.codes) || 0, etats: reco }, dernier_passage: dernier };
}
/** Résumé pour /admin/demandes et GET /admin/fidelite : { infolettre, fidelite }. */
export async function fdResume(env, o) { return { infolettre: await nlCompteurs(env, o.courriels), fidelite: await fdCompteurs(env, o) }; }
export async function fdRouter(req, env, ctx, o) {
  if (new URL(req.url).pathname !== "/admin/fidelite") return null;
  const j = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
  if (req.method !== "GET") return j({ ok: false, erreur: "Méthode non permise." }, 405);
  if (!(await o.autorise(req, env))) return j({ ok: false, erreur: "Clé invalide." }, 401);
  await o.assurerTables(env);
  return j({ ok: true, ...(await fdResume(env, o)) });
}
