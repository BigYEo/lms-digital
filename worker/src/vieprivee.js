/**
 * LMS Digital — accès, portabilité et destruction sur demande (Loi 25, art. 27 à 30 ; dossier de conformité, pièce 05, étape 4).
 *
 * GET  /admin/export?demande=LMS-AAMMJJ-XXXX   (clé ADMIN_KEY)
 *      Tout ce que le serveur garde sur une demande, en JSON structuré (fichier à télécharger) : la demande et ses tables liées,
 *      ce qui reste après une destruction (factures, archive comptable), et son site (id = la demande en minuscules) avec les tables
 *      de ses fonctions (formulaire, modifications, surveillance, domaine, rendez-vous, assistant, portail, boutique).
 *      Jamais copiés : jetons des liens privés (soumission, questionnaire, modifications, portail, boutique), jetons et sessions
 *      hachés, empreintes d'adresse IP (leur présence est décrite), liens privés des factures Stripe et du portail, contenu des
 *      fichiers (dans le dépôt de production : la liste des chemins seulement). Un seul aller-retour D1 (lot de lectures).
 *      Document interne : à relire avant de le remettre (les tables du site contiennent des renseignements des clients du commerce).
 *
 * POST /admin/detruire { demande, confirmation: "<demande>" }   (clé ADMIN_KEY)
 *      Destruction immédiate, comme conservation.js à l'échéance (mêmes requêtes : CS_SQL_ARCHIVER, CS_SQL_DETRUIRE, CS_SQL_SITE),
 *      en un seul lot D1 (tout ou rien) : la demande, ses tables liées, sa file de production et son site avec toutes ses tables.
 *      Seule exception, les lois fiscales : factures numérotées et archive comptable (cs_archives : date, entreprise, province,
 *      montants), gardées 6 ans après la fin de l'exercice puis détruites par conservation.js ; les commandes de boutique gardent
 *      leurs 13 mois (boutique.js). Refusée si un abonnement Stripe est encore actif (l'annuler d'abord : le service s'arrête).
 *      Fonctionne aussi pendant la simulation de conservation.js : c'est une décision expresse, confirmée en retapant le code.
 *      Dépôt de production : clients/<demande>/ et clients/<site>/ retirés tout de suite (un commit, csGithub limité à ces deux
 *      dossiers) ; GitHub pas branché ou en erreur : le dossier va dans la file cs_github, et la réconciliation de conservation.js
 *      le retire au passage suivant (mode réel).
 *
 * Dépendances reçues de index.js (o) : autorise, assurerTables.
 * Tous les noms de ce module commencent par « vp » ou « VP_ » (le Worker est assemblé en un seul fichier).
 */
import { CS_SQL_ARCHIVER, CS_SQL_DETRUIRE, CS_SQL_SITE, CS_ABONNEMENTS_ACTIFS, csGithub } from "./conservation.js";

const VP_ID = /^LMS-\d{6}-[A-Z0-9]{4}$/;
export const VP_MAX = 1000;                              // lignes par table dans l'exportation (au-delà : « tronques »)
const VP_L = " LIMIT " + VP_MAX;
const VP_EMPREINTE = "présente : empreinte non réversible de l'adresse IP, calculée avec une clé secrète (non communiquée)";

/** Lectures de l'exportation : [clé, SQL, paramètres] ; d = demande, s = site, ds = les deux, c = dossiers du dépôt. Colonnes choisies : jamais de jeton. */
export const VP_SQL_EXPORT = [
  ["demande", "SELECT id, recu, statut, entreprise, nom, contact, region, total, mensuel, donnees, ip_hash IS NOT NULL AS empreinte_ip FROM demandes WHERE id = ?1", "d"],
  ["soumissions", "SELECT cree, expire, statut, accepte_le, accepte_ip IS NOT NULL AS empreinte_ip FROM soumissions WHERE demande = ?1 ORDER BY cree" + VP_L, "d"],
  ["ajustements", "SELECT lignes, maj FROM ajustements WHERE demande = ?1", "d"],
  ["prix_figes", "SELECT emise, fige_le, garanti_jusqu, engage_le, version, periode, source, prix FROM prix_figes WHERE demande = ?1 ORDER BY fige_le" + VP_L, "d"],
  ["rappels_soumission", "SELECT envoye, ok FROM soumission_rappels WHERE demande = ?1 ORDER BY envoye" + VP_L, "d"],
  ["questionnaire", "SELECT donnees, cree, maj, soumis FROM departs WHERE demande = ?1", "d"],
  ["fichiers", "SELECT role, nom, type, taille, chemin, cree, parties FROM fichiers WHERE demande = ?1 ORDER BY cree" + VP_L, "d"],
  ["acces_comptes", "SELECT google, google_maj, meta, meta_maj, debut, rappel3, rappel7, maj FROM acces_comptes WHERE demande = ?1", "d"],
  ["factures", "SELECT id, type, statut, montant, numero, client, cree, url IS NOT NULL AS lien_stripe FROM factures WHERE demande = ?1 ORDER BY cree" + VP_L, "d"],
  ["traces_production", "SELECT id, type, service, mois, donnees, etat, cree, maj FROM rt_traces WHERE demande = ?1 OR site_id = ?2 ORDER BY cree" + VP_L, "ds"],
  ["dossier_conservation", "SELECT ferme_le, motif, rouvert_le, maj FROM cs_dossiers WHERE demande = ?1", "d"],
  ["avis_destruction", "SELECT ferme_le, envoye, etat FROM cs_avis WHERE demande = ?1", "d"],
  ["archive_comptable", "SELECT recu, entreprise, region, total, mensuel, archive_le FROM cs_archives WHERE demande = ?1", "d"],
  ["file_production", "SELECT chemin, message, cree, pousse, length(contenu) AS octets_en_attente FROM sortie WHERE substr(chemin, 1, 24) IN (?1, ?2) ORDER BY id" + VP_L, "c"],
  ["site", "SELECT id, nom, domaines, courriel, adresse, actif, cree, maj FROM sites WHERE id = ?1", "s"],
  ["formulaire_messages", "SELECT recu, donnees, envoye FROM messages WHERE site = ?1 ORDER BY recu" + VP_L, "s"],
  ["modifications", "SELECT id, jour, n, mois, recue, statut, urgence, page, description, fichiers, minutes, note, maj, ferme FROM modif_demandes WHERE site_id = ?1 ORDER BY recue" + VP_L, "s"],
  ["modifications_temps", "SELECT mois, minutes FROM modif_temps WHERE site_id = ?1 ORDER BY mois" + VP_L, "s"],
  ["modifications_lien", "SELECT cree, envoye FROM modif_liens WHERE site_id = ?1", "s"],
  ["surveillance", "SELECT url, etat, depuis, en_ligne, derniere_verif, surveiller, rapport, domaine_expire, domaine_expire_source, domaine_verifie, maj FROM surveillance WHERE site_id = ?1", "s"],
  ["surveillance_pannes", "SELECT debut, fin FROM surveillance_pannes WHERE site_id = ?1 ORDER BY debut" + VP_L, "s"],
  ["surveillance_envois", "SELECT type, periode, quand FROM surveillance_envois WHERE site_id = ?1 ORDER BY quand" + VP_L, "s"],
  ["surveillance_jours", "SELECT jour, verifs, reussites FROM surveillance_jours WHERE site_id = ?1 ORDER BY jour" + VP_L, "s"],
  ["domaine_reglages", "SELECT abonnement, maj FROM dom_reglages WHERE site_id = ?1", "s"],
  ["domaine_rappels", "SELECT domaine, expire, seuil, statut, client, lms, quand FROM dom_rappels WHERE site_id = ?1 ORDER BY quand" + VP_L, "s"],
  ["rendez_vous_reglages", "SELECT actif, services, horaires, conges, pas_min, delai_h, horizon_j, fuseau, adresse, feries, feries_26dec, maj FROM rdv_reglages WHERE site_id = ?1", "s"],
  ["rendez_vous", "SELECT service, debut, fin, nom, courriel, telephone, note, statut, rappel_envoye, cree FROM rdv WHERE site_id = ?1 ORDER BY debut" + VP_L, "s"],
  ["assistant_reglages", "SELECT actif, nom_assistant, ton, fiche, accueil, couleur, lien_contact, telephone, plafond_mois, garder_jours, maj FROM chat_reglages WHERE site_id = ?1", "s"],
  ["assistant_compteurs", "SELECT jour, messages, erreurs FROM chat_compteurs WHERE site_id = ?1 ORDER BY jour" + VP_L, "s"],
  ["assistant_conversations", "SELECT quand, question, reponse, expire FROM chat_conversations WHERE site_id = ?1 ORDER BY quand" + VP_L, "s"],
  ["portail_reglages", "SELECT actif, nom_affiche, couleur, maj FROM portail_reglages WHERE site_id = ?1", "s"],
  ["portail_clients", "SELECT id, nom, courriel, cree, retire, avise_le FROM portail_clients WHERE site_id = ?1 ORDER BY cree" + VP_L, "s"],
  ["portail_documents", "SELECT id, client_id, nom, type, taille, cree FROM portail_documents WHERE site_id = ?1 ORDER BY cree" + VP_L, "s"],
  ["portail_factures", "SELECT id, client_id, titre, date, montant, statut, cree, maj, lien IS NOT NULL AS lien_paiement FROM portail_factures WHERE site_id = ?1 ORDER BY date" + VP_L, "s"],
  ["portail_messages", "SELECT id, client_id, corps, cree, envoye FROM portail_messages WHERE site_id = ?1 ORDER BY cree" + VP_L, "s"],
  ["boutique", "SELECT acct, statut, taxes, statut_test, courriel, reglages, lien_envoye, cree, maj FROM bq_boutiques WHERE site_id = ?1", "s"],
  ["boutique_produits", "SELECT sku, nom, description, prix, image, actif, stock, ordre, maj FROM bq_produits WHERE site_id = ?1 ORDER BY ordre, sku" + VP_L, "s"],
  ["boutique_commandes", "SELECT statut, lignes, sous_total, livraison, taxes, total, frais, test, cree, maj FROM bq_commandes WHERE site_id = ?1 ORDER BY cree" + VP_L, "s"]
];
/** Tables à une seule ligne (objet ou null) ; les autres sont des listes. Les clés de VP_SITE vont sous « site ». */
const VP_UN = new Set(["demande", "ajustements", "questionnaire", "acces_comptes", "dossier_conservation", "avis_destruction", "archive_comptable", "site",
  "modifications_lien", "surveillance", "domaine_reglages", "rendez_vous_reglages", "assistant_reglages", "portail_reglages", "boutique"]);
const VP_SITE = new Set(VP_SQL_EXPORT.filter(([, , p]) => p === "s").map(([k]) => k));
/** Dans les colonnes JSON (donnees, panier, questionnaire…), ces clés ne sont jamais copiées. */
const VP_CLE_SECRETE = /^(ip_hash|ip|jeton|jeton_hash|id_hash|hash|token|secret)$|_hash$/i;
const VP_OMIS = [
  "Jetons des liens privés (soumission, questionnaire, modifications, portail, boutique) et jetons de session : jamais copiés.",
  "Empreintes d'adresse IP (demande, acceptation de la soumission, approbation du site, formulaire, rendez-vous) : leur présence est indiquée, la valeur n'est pas copiée.",
  "Liens privés des factures Stripe et des factures du portail : indiqués (vrai ou faux), pas copiés.",
  "Contenu des fichiers (photos, logo, pièces jointes, documents du portail) : la liste et les chemins seulement ; les fichiers sont dans le dépôt privé de production."
];
const VP_AILLEURS = [
  "Dépôt privé de production (GitHub, BigYEo/lms-production) : clients/<demande>/ et clients/<site>/ (commande, questionnaire, photos, logo, étude, cadrage, demandes de modifications).",
  "Stripe : client (nom, courriel ou téléphone, adresse d'affaires donnée à l'acceptation), factures et abonnements (tableau de bord Stripe, exportation CSV).",
  "Boîte info@lmsdigital.ca (Zoho Mail) : correspondance et copies des avis.",
  "Logiciel comptable : factures.",
  "Journaux techniques du serveur (Cloudflare Workers Logs) : 7 jours au plus, adresse IP et adresse demandée.",
  "Navigateur de la personne : stockage local « lms-projet » (LMS n'y a pas accès)."
];

const vpJson = (data, status = 200, extra = {}) => new Response(JSON.stringify(data, null, status === 200 && extra["Content-Disposition"] ? 2 : 0), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra } });
const vpLignes = r => (r && Array.isArray(r.results) ? r.results : []);
async function vpLot(env, qs) {
  if (typeof env.DB.batch === "function") return env.DB.batch(qs);
  const out = []; for (const q of qs) out.push(await q.all()); return out;
}

/** Valeur exportée : colonne JSON lue, clés secrètes retirées (récursif) ; indicateurs 0/1 rendus lisibles. */
function vpNettoyer(v) {
  if (Array.isArray(v)) return v.map(vpNettoyer);
  if (v && typeof v === "object") { const o = {}; for (const [k, x] of Object.entries(v)) if (!VP_CLE_SECRETE.test(k)) o[k] = vpNettoyer(x); return o; }
  if (typeof v === "string" && /^\s*[[{]/.test(v)) { try { return vpNettoyer(JSON.parse(v)); } catch { return v; } }
  return v;
}
function vpLigne(r) {
  const o = vpNettoyer({ ...r });
  if ("empreinte_ip" in o) o.empreinte_ip = Number(o.empreinte_ip) ? VP_EMPREINTE : null;
  for (const k of ["lien_stripe", "lien_paiement"]) if (k in o) o[k] = !!Number(o[k]);
  return o;
}

/**
 * Tout ce que le serveur garde sur une demande. Rend null si rien n'est gardé (demande inconnue ou déjà détruite sans factures).
 * Un seul aller-retour D1.
 */
export async function vpExporter(env, id, maintenant = new Date()) {
  const site = id.toLowerCase(), args = { d: [id], s: [site], ds: [id, site], c: ["clients/" + id + "/", "clients/" + site + "/"] };
  const res = await vpLot(env, VP_SQL_EXPORT.map(([, sql, p]) => env.DB.prepare(sql).bind(...args[p])));
  const renseignements = {}, duSite = {}, tronques = [];
  let rien = true;
  VP_SQL_EXPORT.forEach(([k], i) => {
    const l = vpLignes(res[i]).map(vpLigne);
    if (l.length) rien = false;
    if (l.length >= VP_MAX) tronques.push(k);
    (VP_SITE.has(k) ? duSite : renseignements)[k] = VP_UN.has(k) ? l[0] || null : l;
  });
  if (rien) return null;
  return {
    format: "lms-digital/export-1", genere_le: maintenant.toISOString(), demande: id, id_site: site,
    avertissement: "Document interne : à relire avant de le remettre. Les tables du site (« site ») contiennent aussi des renseignements des clients du commerce (messages, rendez-vous, portail, assistant) : à masquer dans une réponse à une demande d'accès personnelle.",
    portabilite: "Portabilité (art. 27) : remettre les renseignements fournis par la personne (demande : coordonnées, message et panier ; questionnaire ; fichiers ; demandes de modifications), dans ce format JSON ou en CSV.",
    renseignements, site: duSite, tronques, omis: VP_OMIS, ailleurs: VP_AILLEURS
  };
}

/* ------------------------------------------------------------------ destruction sur demande */
const VP_SQL_DEMANDE = "SELECT id, statut FROM demandes WHERE id = ?1";
const VP_SQL_ABONNEMENT = "SELECT COUNT(*) AS n FROM factures WHERE demande = ?1 AND type = 'abonnement' AND statut IN " + CS_ABONNEMENTS_ACTIFS;
const VP_SQL_GARDE = "SELECT (SELECT COUNT(*) FROM factures WHERE demande = ?1) AS factures, (SELECT COUNT(*) FROM cs_archives WHERE demande = ?1) AS archive";
/** Tables liées à la demande (conservation.js les détruit comme orphelines ; ici, seulement celles de cette demande). ?1 demande */
export const VP_LIEES = ["soumissions", "ajustements", "departs", "fichiers", "prix_figes", "acces_comptes", "soumission_rappels", "rt_traces", "cs_dossiers", "cs_avis"];
const VP_SQL_SORTIE = "DELETE FROM sortie WHERE substr(chemin, 1, 24) IN (?1, ?2)";          // file de production pas encore poussée, et déjà poussée
const VP_SQL_FILE_GITHUB = "INSERT OR IGNORE INTO cs_github (chemin, du, raison, cree) VALUES (?1, ?2, 'destruction', ?2)";

/**
 * Détruit tout de suite une demande et ce qui s'y rattache, sauf les pièces comptables. Rend { erreur, status } ou le bilan
 * { demande, detruit (lignes par table), garde { factures, archive_comptable }, github, quand }. Aucune coordonnée dans le journal.
 */
export async function vpDetruire(env, id, maintenant = new Date()) {
  const site = id.toLowerCase(), quand = maintenant.toISOString(), J = JSON.stringify([id]), S = JSON.stringify([site]), P = s => env.DB.prepare(s);
  const [d, ab] = await vpLot(env, [P(VP_SQL_DEMANDE).bind(id), P(VP_SQL_ABONNEMENT).bind(id)]);
  if (!vpLignes(d).length) return { status: 404, erreur: "Demande introuvable (déjà détruite ?). Rien n'a été détruit." };
  if (Number((vpLignes(ab)[0] || {}).n) > 0) return { status: 409, erreur: "Un abonnement Stripe est encore actif pour cette demande : annulez-le d'abord dans Stripe (le service s'arrête), puis recommencez. Rien n'a été détruit." };
  // Un seul lot (tout ou rien), dans l'ordre de conservation.js : archive comptable, factures sans numéro, demande, tables liées, site.
  const q = [
    ["archive_comptable", P(CS_SQL_ARCHIVER).bind(J, quand)],
    ["factures_sans_numero", P(CS_SQL_DETRUIRE[0]).bind(J)],
    ["demandes", P(CS_SQL_DETRUIRE[1]).bind(J)],
    ...VP_LIEES.map(t => [t, P(`DELETE FROM ${t} WHERE demande = ?1`).bind(id)]),
    ["file_production", P(VP_SQL_SORTIE).bind("clients/" + id + "/", "clients/" + site + "/")],
    ...CS_SQL_SITE.map(s => [/DELETE FROM (\w+)/.exec(s)[1], P(s).bind(S)]),
    ["garde", P(VP_SQL_GARDE).bind(id)]
  ];
  const r = await vpLot(env, q.map(x => x[1]));
  const detruit = {};
  q.forEach(([t], i) => { if (t === "garde" || t === "archive_comptable") return; const n = Number(r[i] && r[i].meta && r[i].meta.changes) || 0; if (n) detruit[t] = (detruit[t] || 0) + n; });
  const g = vpLignes(r[q.length - 1])[0] || {};
  const garde = { factures: Number(g.factures) || 0, archive_comptable: Number(g.archive) > 0 };

  // Dépôt de production : ces deux dossiers seulement, tout de suite ; sinon la file de conservation.js.
  let github = { etat: "pas_branche" };
  if (env.GITHUB_TOKEN && env.GITHUB_DEPOT) {
    const cibles = new Set([id, site]);
    github = await csGithub(env, { simulation: false, file: [], budget: { n: 0 }, motif: "Destruction sur demande (Loi 25)",
      verifier: async noms => ({ vivants: new Set(noms.filter(n => !cibles.has(n))), total: 1 }) });
    delete github.file_faite; delete github.modifications; delete github.restant;
  }
  if (github.etat !== "fait" && github.etat !== "rien") {
    await P(VP_SQL_FILE_GITHUB).bind("clients/" + id, quand).run();
    github.file = true;
  }
  console.log(`Destruction sur demande : ${id} · ${Object.values(detruit).reduce((a, n) => a + n, 0)} ligne(s) · factures gardées : ${garde.factures} · dépôt : ${github.etat}`);
  return { demande: id, detruit, garde, github, quand };
}

/* ------------------------------------------------------------------ routes */
export async function vpRouter(req, env, ctx, o) {
  const url = new URL(req.url);
  if (url.pathname === "/admin/export") {
    if (req.method !== "GET") return vpJson({ ok: false, erreur: "Méthode non permise." }, 405);
    if (!(await o.autorise(req, env))) return vpJson({ ok: false, erreur: "Clé invalide." }, 401);
    const id = String(url.searchParams.get("demande") || "").trim().toUpperCase();
    if (!VP_ID.test(id)) return vpJson({ ok: false, erreur: "Code de demande invalide (LMS-AAMMJJ-XXXX)." }, 400);
    await o.assurerTables(env);
    const x = await vpExporter(env, id);
    if (!x) return vpJson({ ok: false, erreur: "Aucun renseignement gardé pour cette demande." }, 404);
    return vpJson({ ok: true, ...x }, 200, { "Content-Disposition": `attachment; filename="export-${id}.json"` });
  }
  if (url.pathname === "/admin/detruire") {
    if (req.method !== "POST") return vpJson({ ok: false, erreur: "Méthode non permise." }, 405);
    if (!(await o.autorise(req, env))) return vpJson({ ok: false, erreur: "Clé invalide." }, 401);
    let b = null; try { b = await req.json(); } catch { /* corps invalide */ }
    const id = b && typeof b.demande === "string" ? b.demande.trim() : "";
    if (!VP_ID.test(id)) return vpJson({ ok: false, erreur: "Code de demande invalide (LMS-AAMMJJ-XXXX)." }, 400);
    if (typeof b.confirmation !== "string" || b.confirmation.trim() !== id) return vpJson({ ok: false, erreur: "Confirmation exigée : retapez le code de la demande (« confirmation »). Rien n'a été détruit." }, 400);
    await o.assurerTables(env);
    try {
      const r = await vpDetruire(env, id);
      return r.erreur ? vpJson({ ok: false, erreur: r.erreur }, r.status) : vpJson({ ok: true, ...r });
    } catch (e) { return vpJson({ ok: false, erreur: "Destruction impossible (rien n'a été détruit si l'erreur vient de la base) : " + String(e && e.message || e).slice(0, 200) }, 500); }
  }
  return null;
}
