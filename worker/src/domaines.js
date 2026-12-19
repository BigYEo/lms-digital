/**
 * LMS Digital — Rappels de renouvellement des noms de domaine des clients (60 et 45 jours avant l'échéance).
 *
 * Cloudflare Registrar renouvelle les domaines et débite la carte de LMS environ 30 jours avant l'échéance. La date
 * d'échéance vient de la surveillance (surveillance.js : lecture RDAP chez le registre, ou saisie dans /admin).
 * Tâche quotidienne (domQuotidien, après la surveillance), pour chaque fiche de site (hors démos) dont le domaine arrive
 * à 60 jours, puis à 45 jours de l'échéance (jamais à 30 jours ou moins : le renouvellement est fait, ou les alertes
 * de la surveillance à 30 et 7 jours prennent le relais) :
 *   - abonnement d'hébergement actif (forfait Hébergement ou Tranquillité de la demande liée, abonnement Stripe actif,
 *     en essai ou en retard) : le client est avisé que le renouvellement est fait pour lui (compris pour un .ca, au prix
 *     coûtant pour les autres extensions, comme le disent les conditions, art. 6) ; LMS reçoit le montant prévu ;
 *   - abonnement inactif : le client est avisé que le domaine expirera sauf s'il réactive l'hébergement, le fait renouveler
 *     au prix coûtant ou le transfère (liens de réponse) ; LMS reçoit la date où couper le renouvellement automatique ;
 *   - statut inconnu (fiche sans demande liée) : le client n'est pas avisé ; LMS reçoit de quoi le préciser dans /admin.
 * Un seul courriel groupé par jour à LMS ; chaque envoi est noté dans dom_rappels (site, domaine, échéance, seuil) :
 * rien ne part deux fois ; un envoi raté repart le lendemain. Priorité « normal » du plafond commun (envois.js) : un
 * courriel retenu par le plafond part le lendemain par la file d'attente.
 * Admin : GET /admin/domaines (échéances, statut, rappels envoyés), POST /admin/domaines { site_id, abonnement:
 * "actif" | "inactif" | "auto" } (forcer le statut d'une fiche sans demande liée, ou d'un abonnement payé hors Stripe).
 * Dépendances reçues de index.js (o) : envoyerCourriel, autorise, assurerTables, catalogue, courriels.
 * Tout finit dans un seul fichier (assembler.mjs) : noms de niveau module préfixés dom / DOM_.
 */
import { svJour, svDomaineRacine } from "./surveillance.js";
import { ID_SITE } from "./sites.js";
import { paPied } from "./parcours.js";

export const DOM_SEUILS = [60, 45];              // jours avant l'échéance
export const DOM_PLANCHER = 30;                  // à 30 jours ou moins : Cloudflare a renouvelé (ou va le faire) ; plus de rappel au client
export const DOM_DEBIT_JOURS = 30;               // Cloudflare Registrar débite environ 30 jours avant l'échéance
export const DOM_LOT = 5;                        // courriels aux clients par jour au plus (3 sous-requêtes chacun ; 50 par passage), la suite le lendemain
/** Prix coûtant indicatifs de Cloudflare Registrar, en $ US par année (relevés en décembre 2026) ; variable DOMAINES_PRIX_USD (JSON) pour les changer.
 *  Les mêmes que data/catalogue.json › domaines.prix_usd (test.mjs le vérifie), d'où vient aussi le taux de l'estimation en $ CA (domCad). */
export const DOM_PRIX_USD = { ca: 9.19, com: 11.17 };
export const DOM_FORFAITS = ["annuel", "tranquillite", "hebergement"];   // forfaits qui comprennent l'hébergement : le forfait annuel ; Tranquillité et Hébergement (mensuels, d'avant le 19 déc. 2026) pour leurs abonnés
export const DOM_ACTIFS = ["active", "trialing", "past_due"];  // statuts Stripe d'un abonnement encore en vigueur
const DOM_RETENTION_JOURS = 400;
const DOM_COURRIEL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,255}\.[a-z]{2,24}$/i;
const DOM_CONDITIONS = "https://lmsdigital.ca/conditions.html#mise-en-ligne";
const DOM_ADMIN = "https://api.lmsdigital.ca/admin";

export const DOM_SQL_TABLES = [
  "CREATE TABLE IF NOT EXISTS dom_rappels (cle TEXT PRIMARY KEY, site_id TEXT NOT NULL, domaine TEXT NOT NULL, expire TEXT NOT NULL, seuil INTEGER NOT NULL, statut TEXT NOT NULL, client TEXT, lms TEXT, quand TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS dom_reglages (site_id TEXT PRIMARY KEY, abonnement TEXT NOT NULL, maj TEXT NOT NULL)"
];
// Une seule requête : fiche, date d'échéance (surveillance), demande liée (id du site = code de la demande en minuscules),
// statuts des abonnements Stripe de cette demande, statut forcé dans /admin.
const DOM_SQL_SITES = "SELECT s.id, s.nom, s.domaines, s.courriel, s.actif, v.domaine_expire, v.domaine_expire_source, d.id AS demande, d.nom AS client_nom, d.entreprise, d.contact, d.donnees, " +
  "(SELECT group_concat(f.statut) FROM factures f WHERE f.demande = d.id AND f.type = 'abonnement') AS abonnements, g.abonnement AS force " +
  "FROM sites s LEFT JOIN surveillance v ON v.site_id = s.id LEFT JOIN demandes d ON lower(d.id) = s.id LEFT JOIN dom_reglages g ON g.site_id = s.id " +
  "WHERE s.id NOT LIKE 'demo-%' ORDER BY s.id";
const DOM_SQL_RAPPELS = "SELECT cle, site_id, domaine, expire, seuil, statut, client, lms, quand FROM dom_rappels ORDER BY quand DESC LIMIT 500";
// client et lms : notés séparément ; une valeur déjà notée n'est jamais effacée.
const DOM_SQL_NOTER = "INSERT INTO dom_rappels (cle, site_id, domaine, expire, seuil, statut, client, lms, quand) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) " +
  "ON CONFLICT(cle) DO UPDATE SET client = COALESCE(dom_rappels.client, excluded.client), lms = COALESCE(dom_rappels.lms, excluded.lms)";

async function domLot(env, q) {
  if (!q.length) return [];
  if (typeof env.DB.batch === "function") return env.DB.batch(q);
  const out = []; for (const x of q) out.push(await x.run()); return out;
}
export async function domTables(env) { await domLot(env, DOM_SQL_TABLES.map(s => env.DB.prepare(s))); }

/* ------------------------------------------------------------------ outils */
const domUtc = jour => { const [y, m, d] = jour.split("-").map(Number); return Date.UTC(y, m - 1, d); };
export const domEcart = (de, a) => Math.round((domUtc(a) - domUtc(de)) / 864e5);
const domDecale = (jour, n) => new Date(domUtc(jour) + n * 864e5).toISOString().slice(0, 10);
let domF = null;
const domDate = jour => (domF || (domF = new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeZone: "UTC" }))).format(domUtc(jour) + 12 * 3600e3);
const domUsd = x => new Intl.NumberFormat("fr-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(x) + "\u00a0$\u00a0US";
/**
 * Estimation en $ CA d'un prix du registraire en $ US (LPC, art. 54.4 : le client paie en dollars canadiens) : taux fixe prudent de
 * catalogue.json › domaines (taux_usd_cad, taux_date), arrondie au dollar supérieur ; même calcul que tools/build.py › dom_cad
 * (conditions, art. 6). null sans prix ou sans taux.
 */
export function domCad(catalogue, usd) {
  const taux = catalogue && catalogue.domaines && Number(catalogue.domaines.taux_usd_cad);
  return typeof usd === "number" && usd > 0 && taux > 0 ? Math.ceil(Math.round(usd * taux * 1e6) / 1e6) : null;
}
const domLire = s => { try { return JSON.parse(s || "null"); } catch { return null; } };
const domPrenom = nom => String(nom || "").trim().split(/\s+/)[0] || "";
/** Prix coûtant indicatif d'une extension (DOMAINES_PRIX_USD peut le changer), ou null. */
export function domPrix(env, tld) {
  const x = domLire(env && env.DOMAINES_PRIX_USD), p = x && typeof x === "object" && typeof x[tld] === "number" && x[tld] > 0 ? x[tld] : DOM_PRIX_USD[tld];
  return typeof p === "number" ? p : null;
}

/**
 * Une fiche prête à l'emploi : domaine enregistré, échéance, jours restants, statut de l'abonnement d'hébergement.
 * statut : "actif" | "inactif" | "inconnu" ; source : "force" (dans /admin), "abonnement" (Stripe), "sans_demande".
 */
export function domLigne(env, x, aujourdhui, catalogue) {
  let ds = []; try { ds = JSON.parse(x.domaines || "[]"); } catch { /* fiche abîmée */ }
  const brut = (Array.isArray(ds) ? ds : []).find(d => typeof d === "string" && d && !/(^|\.)lmsdigital\.ca$/.test(d)) || "";
  const domaine = svDomaineRacine(brut), tld = domaine ? domaine.split(".").pop() : "";
  const p = domLire(x.donnees) || {};
  const forfaits = Array.isArray(p.forfaits_mensuels) ? p.forfaits_mensuels : [];
  const forfait = DOM_FORFAITS.find(f => forfaits.includes(f)) || null;
  const abonnements = String(x.abonnements || "").split(",").filter(Boolean);
  let statut, source;
  if (x.force === "actif" || x.force === "inactif") { statut = x.force; source = "force"; }
  else if (!x.demande) { statut = "inconnu"; source = "sans_demande"; }
  else { statut = forfait && abonnements.some(s => DOM_ACTIFS.includes(s)) ? "actif" : "inactif"; source = "abonnement"; }
  // forfaits mensuels d'avant le 19 déc. 2026, retirés du catalogue : leurs abonnés gardent leur nom dans les courriels
  const nomForfait = forfait ? ((catalogue && catalogue.forfaits || []).find(f => f.id === forfait) || {}).nom || { tranquillite: "Tranquillité", hebergement: "Hébergement" }[forfait] || forfait : null;
  const a = x.demande && DOM_COURRIEL.test(x.contact || "") ? x.contact : DOM_COURRIEL.test(x.courriel || "") ? x.courriel : "";
  return {
    site_id: x.id, nom: x.nom, entreprise: x.entreprise || x.nom, actif: Number(x.actif) === 1, domaine, tld,
    expire: x.domaine_expire || null, source_date: x.domaine_expire ? (x.domaine_expire_source === "rdap" ? "rdap" : "manuel") : null,
    jours: x.domaine_expire ? domEcart(aujourdhui, x.domaine_expire) : null, debit_prevu: x.domaine_expire ? domDecale(x.domaine_expire, -DOM_DEBIT_JOURS) : null,
    demande: x.demande || null, client_nom: x.client_nom || "", courriel: a, statut, source, force: x.force || null, forfait, forfait_nom: nomForfait,
    retard: abonnements.includes("past_due"), compris: statut === "actif" && tld === "ca", prix_usd: tld ? domPrix(env, tld) : null,
    prix_cad: tld ? domCad(catalogue, domPrix(env, tld)) : null
  };
}
/** Seuil du jour (60 ou 45), ou null : seulement entre 30 jours (exclus) et 60 jours (inclus). */
export function domSeuil(jours) {
  if (jours == null || jours <= DOM_PLANCHER) return null;
  const s = DOM_SEUILS.filter(n => jours <= n).sort((a, b) => a - b)[0];
  return s == null ? null : s;
}

/* ------------------------------------------------------------------ courriels */
const domMailto = (sujet) => "mailto:info@lmsdigital.ca?subject=" + encodeURIComponent(sujet);
export function domCourrielClient(l) {
  const prix = l.prix_usd != null ? `environ ${domUsd(l.prix_usd)} par année${l.prix_cad ? `, soit environ ${l.prix_cad}\u00a0$\u00a0CA, facturés en dollars canadiens au taux du jour` : ""}` : "au prix du registraire";
  const pied = ["", "Une question ? Répondez simplement à ce courriel ou appelez-nous au 819 921-2085.", "", "L'équipe LMS Digital", "info@lmsdigital.ca · 819 921-2085"];
  if (l.statut === "actif") return {
    objet: l.compris && l.forfait === "annuel" ? `Votre domaine ${l.domaine} et votre forfait annuel se renouvellent bientôt` : `Votre domaine ${l.domaine} sera renouvelé · rien à faire`,
    corps: [`Bonjour${l.client_nom ? " " + domPrenom(l.client_nom) : ""},`, "",
      `Votre nom de domaine ${l.domaine} arrive à échéance le ${domDate(l.expire)}. Nous le renouvelons pour vous, pour un an, quelques semaines avant cette date : votre site et vos adresses courriel continuent de fonctionner sans interruption.`, "",
      l.compris ? (l.forfait === "annuel"
        ? `Ce renouvellement est compris dans votre forfait annuel, qui se renouvelle lui aussi vers cette date : vous recevrez sa facture par courriel, payable en ligne. Rien n'est prélevé sans vous. Pour ne pas renouveler, répondez simplement à ce courriel avant le ${domDate(domDecale(l.expire, -(DOM_DEBIT_JOURS + 1)))} : votre domaine reste à votre nom et on vous aide à le transférer.`
        : `Ce renouvellement est compris dans votre abonnement ${l.forfait_nom || "d'hébergement"} : rien à faire, rien à payer de plus.`)
        : `Rien à faire de votre côté. Comme le prévoient nos conditions (article 6), le renouvellement d'un domaine autre que .ca est facturé au prix coûtant du registraire, sans frais ajoutés (${prix}).`, "",
      "Le domaine reste enregistré à votre nom.", ...pied].join("\n")
  };
  const limite = domDate(domDecale(l.expire, -(DOM_DEBIT_JOURS + 1)));
  return {
    objet: `Votre domaine ${l.domaine} expire le ${domDate(l.expire)} · action requise`,
    corps: [`Bonjour${l.client_nom ? " " + domPrenom(l.client_nom) : ""},`, "",
      `Votre nom de domaine ${l.domaine} arrive à échéance le ${domDate(l.expire)}. Comme votre abonnement d'hébergement chez LMS Digital n'est plus actif, il ne sera pas renouvelé automatiquement : sans réponse de votre part d'ici le ${limite}, il expirera, et le site et les adresses courriel qui l'utilisent cesseront de fonctionner.`, "",
      "Pour le garder, choisissez l'une de ces options (un clic ouvre un courriel déjà prêt) :",
      `1. Réactiver l'hébergement${l.tld === "ca" ? " : le renouvellement du .ca est alors compris" : ""}.`, "   " + domMailto(`Domaine ${l.domaine} : réactiver l'hébergement`),
      `2. Le faire renouveler sans hébergement, au prix coûtant du registraire (${prix}).`, "   " + domMailto(`Domaine ${l.domaine} : renouveler au prix coûtant`),
      "3. Le transférer chez le registraire de votre choix : nous vous envoyons gratuitement le code de transfert.", "   " + domMailto(`Domaine ${l.domaine} : code de transfert`), "",
      "Si vous avez déjà transféré ce domaine, ou si vous ne souhaitez pas le garder, vous n'avez rien à faire.",
      `Nos conditions (article 6, nom de domaine) : ${DOM_CONDITIONS}`, ...pied].join("\n")
  };
}
export function domCourrielLms(items, aujourdhui) {
  const quand = j => `dans ${j} jours`;
  const act = items.filter(x => x.l.statut === "actif"), ina = items.filter(x => x.l.statut === "inactif"), inc = items.filter(x => x.l.statut === "inconnu");
  const total = act.reduce((t, x) => t + (x.l.prix_usd || 0), 0), sansPrix = act.filter(x => x.l.prix_usd == null).length;
  const client = x => x.client === "envoye" ? "client avisé" : x.client === "en_file" ? "avis au client en file (plafond), part demain" : x.client === "sans_courriel" ? "client PAS avisé : aucun courriel au dossier" : x.client === "pas_active" ? "client PAS avisé : courriels pas branchés" : "client PAS avisé";
  const debits = items.map(x => x.l.debit_prevu).filter(Boolean).sort();
  return {
    objet: `Domaines : ${items.length} renouvellement${items.length > 1 ? "s" : ""} à venir${act.length ? " · environ " + domUsd(total) : ""}`,
    corps: [
      `Cloudflare Registrar renouvelle les domaines et débite la carte au dossier environ ${DOM_DEBIT_JOURS} jours avant l'échéance.`, "",
      ...(act.length ? ["Abonnement actif : renouvellement fait pour le client", ...act.map(x => `- ${x.l.domaine} (${x.l.entreprise}) : échéance le ${domDate(x.l.expire)} (${quand(x.l.jours)}), débit prévu vers le ${domDate(x.l.debit_prevu)} : ${x.l.prix_usd != null ? "environ " + domUsd(x.l.prix_usd) : "montant à vérifier dans Cloudflare"}${x.l.compris ? " (compris dans l'abonnement)" : " (à refacturer au client au prix coûtant, conditions art. 6)"}${x.l.retard ? " · ATTENTION : abonnement en retard de paiement" : ""} · ${client(x)}.`),
        `Montant prévu : environ ${domUsd(total)}${sansPrix ? ` (+ ${sansPrix} extension${sansPrix > 1 ? "s" : ""} au prix à vérifier)` : ""}.`, ""] : []),
      ...(ina.length ? ["Abonnement inactif : le client est avisé que le domaine expirera s'il ne réactive pas, ne demande pas le renouvellement au prix coûtant ou ne le transfère pas", ...ina.map(x => `- ${x.l.domaine} (${x.l.entreprise}) : échéance le ${domDate(x.l.expire)} (${quand(x.l.jours)}) · ${client(x)}. Sans réponse d'ici le ${domDate(domDecale(x.l.expire, -(DOM_DEBIT_JOURS + 1)))}, désactive le renouvellement automatique (Cloudflare › Domaines › ${x.l.domaine} › Configuration) ; sinon ta carte sera débitée vers le ${domDate(x.l.debit_prevu)}${x.l.prix_usd != null ? " (environ " + domUsd(x.l.prix_usd) + ")" : ""}.`), ""] : []),
      ...(inc.length ? ["Statut inconnu (fiche sans demande liée) : client PAS avisé", ...inc.map(x => `- ${x.l.domaine} (${x.l.nom}, fiche ${x.l.site_id}) : échéance le ${domDate(x.l.expire)} (${quand(x.l.jours)}). Indique son abonnement (actif ou inactif) dans /admin › Domaines : le client sera avisé au prochain seuil.`), ""] : []),
      `Carte à jour : vérifie que la carte au dossier Cloudflare est valide${debits.length ? " au moins jusqu'au " + domDate(debits[debits.length - 1]) : ""} (Cloudflare › Gérer le compte › Facturation › Moyens de paiement).`,
      `Échéances de tous les domaines : ${DOM_ADMIN} (section Domaines).`, "", `— Le serveur api.lmsdigital.ca (${aujourdhui})`
    ].join("\n")
  };
}

/* ------------------------------------------------------------------ tâche quotidienne */
async function domEnvoyer(env, o, msg) {
  const r = await o.envoyerCourriel(env, msg);
  return r && r.ok ? "envoye" : r && r.differe ? "en_file" : r && r.saute ? "pas_active" : null;   // null : nouvel essai demain
}

/** Rappels du jour (après la surveillance, qui tient les dates d'échéance à jour). Rend un bilan. */
export async function domQuotidien(env, o, { maintenant = new Date() } = {}) {
  const aujourdhui = svJour(maintenant), quand = maintenant.toISOString();
  await env.DB.prepare("DELETE FROM dom_rappels WHERE quand < ?1").bind(new Date(+maintenant - DOM_RETENTION_JOURS * 864e5).toISOString()).run();
  const lignes = ((await env.DB.prepare(DOM_SQL_SITES).all()).results || []).map(x => domLigne(env, x, aujourdhui, o.catalogue));
  const cand = lignes.filter(l => l.domaine && domSeuil(l.jours) != null);
  const bilan = { candidats: cand.length, clients: 0, lms: 0, restants: 0 };
  if (!cand.length) return bilan;
  const deja = new Map(((await env.DB.prepare(DOM_SQL_RAPPELS).all()).results || []).map(x => [x.cle, x]));
  const items = [];
  for (const l of cand) {
    const seuil = domSeuil(l.jours), cle = `${l.site_id}|${l.domaine}|${l.expire}|${seuil}`, k = deja.get(cle) || {};
    if (k.client && k.lms) continue;
    items.push({ l, seuil, cle, client: k.client || null, lms: k.lms || null });
  }
  if (!items.length) return bilan;
  const noter = (x, client, lms) => env.DB.prepare(DOM_SQL_NOTER).bind(x.cle, x.l.site_id, x.l.domaine, x.l.expire, x.seuil, x.l.statut, client, lms, quand);
  let n = 0;
  for (const x of items) {
    if (x.client) continue;
    if (x.l.statut === "inconnu") { x.client = "non_avise"; continue; }        // noté avec l'avis à LMS
    if (!x.l.courriel) { x.client = "sans_courriel"; continue; }
    if (n >= DOM_LOT) { bilan.restants++; continue; }
    n++;
    const c = domCourrielClient(x.l), pied = o.courriels ? paPied(o.courriels, x.l.demande || x.l.site_id) : "";
    const etat = await domEnvoyer(env, o, { a: x.l.courriel, nom: x.l.client_nom || x.l.nom, objet: c.objet, corps: c.corps + pied, priorite: "normal" });
    if (!etat) continue;                                                         // raté : demain
    x.client = etat; bilan.clients++;
    if (etat === "envoye" || etat === "en_file") await noter(x, etat, null).run();
  }
  // Un seul courriel groupé à LMS : les éléments dont l'avis au client est réglé (envoyé, en file, ou impossible).
  const pourLms = items.filter(x => !x.lms && x.client);
  if (pourLms.length) {
    const c = domCourrielLms(pourLms, aujourdhui);
    const etat = await domEnvoyer(env, o, { a: env.NOTIFIER || "info@lmsdigital.ca", nom: "LMS Digital", objet: c.objet, corps: c.corps, priorite: "normal" });
    if (etat === "envoye" || etat === "en_file") { await domLot(env, pourLms.map(x => noter(x, x.client, etat))); bilan.lms = pourLms.length; }
  }
  return bilan;
}

/* ------------------------------------------------------------------ administration */
const domJson = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
/** GET /admin/domaines : échéances de toutes les fiches ; POST { site_id, abonnement: "actif" | "inactif" | "auto" }. */
export async function domRouter(req, env, ctx, o) {
  const p = new URL(req.url).pathname;
  if (p !== "/admin/domaines" || (req.method !== "GET" && req.method !== "POST")) return null;
  if (!(await o.autorise(req, env))) return domJson({ ok: false, erreur: "Clé invalide." }, 401);
  await o.assurerTables(env);
  if (req.method === "POST") {
    let b = null; try { b = await req.json(); } catch { /* corps invalide */ }
    const id = b && typeof b.site_id === "string" ? b.site_id.trim().toLowerCase() : "";
    if (!ID_SITE.test(id) || /^demo-/.test(id)) return domJson({ ok: false, erreur: "Fiche de site invalide." }, 400);
    if (!b || !["actif", "inactif", "auto"].includes(b.abonnement)) return domJson({ ok: false, erreur: "abonnement : actif, inactif ou auto." }, 400);
    const s = await env.DB.prepare("SELECT id FROM sites WHERE id = ?1").bind(id).first();
    if (!s) return domJson({ ok: false, erreur: "Fiche de site introuvable." }, 404);
    await (b.abonnement === "auto" ? env.DB.prepare("DELETE FROM dom_reglages WHERE site_id = ?1").bind(id)
      : env.DB.prepare("INSERT INTO dom_reglages (site_id, abonnement, maj) VALUES (?1, ?2, ?3) ON CONFLICT(site_id) DO UPDATE SET abonnement = excluded.abonnement, maj = excluded.maj").bind(id, b.abonnement, new Date().toISOString())).run();
    return domJson({ ok: true, site_id: id, abonnement: b.abonnement });
  }
  const aujourdhui = svJour(new Date());
  const lignes = ((await env.DB.prepare(DOM_SQL_SITES).all()).results || []).map(x => domLigne(env, x, aujourdhui, o.catalogue)).filter(l => l.domaine);
  const rappels = (await env.DB.prepare(DOM_SQL_RAPPELS).all()).results || [];
  lignes.sort((a, b) => (a.expire ? 0 : 1) - (b.expire ? 0 : 1) || String(a.expire).localeCompare(String(b.expire)) || a.site_id.localeCompare(b.site_id));
  return domJson({ ok: true, aujourdhui, seuils: DOM_SEUILS, debit_jours: DOM_DEBIT_JOURS, courriel: !!env.ZEPTO_TOKEN,
    domaines: lignes.map(l => ({ ...l, courriel: l.courriel ? "oui" : "", rappels: rappels.filter(r => r.site_id === l.site_id && r.expire === l.expire).map(r => ({ seuil: r.seuil, client: r.client, lms: r.lms, quand: r.quand })) })) });
}
