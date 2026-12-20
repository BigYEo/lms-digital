/**
 * LMS Digital — promesses du questionnaire et des forfaits mensuels.
 *
 * 1. Champs légaux du questionnaire de démarrage (depart.js les affiche et les valide avec ces fonctions).
 *    Toute commande de site, Express comprise (tâche f41, « garder légal le côté client ») : son site a une politique de
 *    confidentialité (lms-sites, annexe A.1), donc un responsable de la protection des renseignements personnels (Loi 25,
 *    art. 3.1 : nom, titre, courriel), prérempli avec le nom et le courriel de la commande et le titre « Propriétaire ».
 *    Express sans vente : section « Politique de confidentialité (Loi 25) », ce responsable et le nom légal (facultatif) seulement.
 *    Commande avec la mise en ligne Légale ou Boutique, ou les options boutique / paiements :
 *    nom légal, NEQ (10 chiffres, ou « pas de NEQ »), responsable de la protection des renseignements personnels (Loi 25 :
 *    nom, titre, courriel), adresse publique ou territoire desservi, heures d'ouverture.
 *    Vente ou paiement en ligne (Boutique, options boutique / paiements) : adresse d'affaires, inscription aux taxes, et les
 *    numéros de TPS et de TVQ si le marchand est inscrit (TPS/TVH seulement en Ontario). Ailleurs, les numéros sont facultatifs.
 *    Le format est vérifié à chaque enregistrement ; ce qui manque, seulement à l'envoi final. Tout part dans questionnaire.json.
 *
 * 2. Accès aux comptes des clients (forfaits Référencement local, Réseaux sociaux, Croissance) : étape guidée « Donnez-nous accès ».
 *    Référencement local → fiche Google (le client ajoute le compte Google de LMS comme administrateur) ;
 *    Réseaux sociaux → Meta (accès partenaire à sa Page Facebook et à son compte Instagram, avec l'ID d'entreprise de LMS) ;
 *    Croissance → les deux. Jamais de mot de passe : le client invite LMS depuis son compte et peut retirer l'accès à tout moment.
 *    GET  /s/<jeton>/acces   l'étape seule (lien des rappels) ; elle est aussi dans le questionnaire (section « Donnez-nous accès »).
 *    POST /s/<jeton>/acces   JSON { type: "google" | "meta", etat: "envoye" | "aucun" | "attente" } (cases cochées, enregistrées tout de suite),
 *                            ou formulaire sans JavaScript (google_envoye, google_aucun, meta_envoye, meta_aucun) : retour 303 sur la page.
 *    GET  /admin/acces       état des accès, alertes, réglages (clé ADMIN_KEY).
 *    POST /admin/acces       { demande, type, etat: "recu" | "attente" | "envoye" | "aucun" } : LMS confirme l'accès reçu (ou corrige) ;
 *                            { reglages: { google_courriel, meta_id } } : identifiants de LMS (vide = retirer).
 *    Retour acces_recu de la production (retours.js, sans clé d'administration) : même effet que « Reçu » (statut recu) ou
 *    « Remettre à faire » (statut refuse) de /admin, par accMarquer ; sa note paraît sur la carte du client dans /admin.
 *    Tâche aux 5 minutes : suivi créé pour chaque commande payée (dépôt ou paiement complet) qui a l'un de ces forfaits ;
 *    rappel au client à J+3 puis à J+7 si rien n'est fait (ni invitation envoyée, ni « je n'en ai pas »), de 9 h à 19 h (heure du
 *    Québec), priorité « normal », 2 par passage. Chaque rappel est réservé dans la base AVANT l'envoi : jamais deux fois le même.
 *    Une commande vue pour la première fois après J+7 ne reçoit qu'un rappel. Rien après 30 jours : l'alerte de /admin prend le relais.
 *    Tâche quotidienne : suivi effacé quand la demande n'existe plus, ou 30 jours après la fermeture du dossier (statut « fermee »).
 *    clients/<demande>/acces.json part dans la file de production à chaque changement (la production vérifie les accès avant de produire).
 * Identifiants de LMS : variables ACCES_GOOGLE_COURRIEL et ACCES_META_ID (wrangler.toml), sinon les réglages de /admin (table etat).
 * Absents ou invalides : la page dit « on vous envoie les instructions par courriel » (jamais un faux numéro) et aucun rappel ne part.
 * Noms de niveau module préfixés acc / ACC_ (le Worker est assemblé en un seul fichier).
 */
import { SQL_SORTIE, cheminClient, texteBase64 } from "./depart.js";
import { jetonValide } from "./soumission.js";
import { TYPO_CLIENT } from "./typo.js";

/* ------------------------------------------------------------------ 1. champs légaux */
const ACC_MEL_LEGAL = ["legale", "boutique"];          // mises en ligne avec pages légales
const ACC_OPTIONS_VENTE = ["boutique", "paiements"];   // options qui vendent ou encaissent en ligne
export const ACC_COURRIEL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,255}\.[a-z]{2,24}$/i;
const accTexte = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const accEsc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/**
 * Ce que la commande exige. d = la demande ({ donnees, region }). legal : pages légales (Légale, Boutique, vente ; grille 3 : tout site
 * produit, avec ou sans forfait annuel) ;
 * vente : vente ou paiement en ligne ; responsable : la politique de confidentialité du site nomme son responsable (toute
 * commande de site, Express comprise ; pas une marque seule, ni un appel sans la demande).
 */
export function accLegalBesoin(d) {
  const p = (d && d.donnees) || {}, opt = Array.isArray(p.options) ? p.options : [];
  const vente = p.mise_en_ligne === "boutique" || opt.some(o => ACC_OPTIONS_VENTE.includes(o));
  // Grille 3 : tout site produit (une gamme) a ses pages légales complètes, forfait annuel ou non (sans lui, elles vont dans les
  // fichiers remis : lms-sites, 1.13) ; nom légal, NEQ et le reste sont donc demandés ici, jamais après coup.
  const g3 = p.grille === 3 && typeof p.gamme === "string" && !!p.gamme && typeof p.depart === "string" && p.depart !== "marque";
  const legal = vente || g3 || ACC_MEL_LEGAL.includes(p.mise_en_ligne);
  return { legal, vente, on: !!d && d.region === "ON", responsable: legal || (typeof p.depart === "string" && !!p.depart && p.depart !== "marque") };
}
/** Valeurs proposées pour le responsable : le nom et le courriel de la commande, titre « Propriétaire ». Le client les corrige. */
export function accResponsableDefaut(d) {
  const c = String((d && d.contact) || "").trim();
  return { rp_nom: accTexte(d && d.nom, 120), rp_titre: "Propriétaire", rp_courriel: ACC_COURRIEL.test(c) ? c.slice(0, 160) : "" };
}
/** NEQ : exactement 10 chiffres (espaces et tirets permis à la saisie). Retourne les 10 chiffres, ou null. */
export const accNeq = v => { const s = String(v ?? "").replace(/[\s-]/g, ""); return /^\d{10}$/.test(s) ? s : null; };
/** Numéro de TPS (TVH en Ontario) : 9 chiffres, RT, 4 chiffres → « 123456789 RT0001 », ou null. */
export const accTps = v => { const m = String(v ?? "").toUpperCase().replace(/[\s-]/g, "").match(/^(\d{9})RT(\d{4})$/); return m ? m[1] + " RT" + m[2] : null; };
/** Numéro de TVQ : 10 chiffres, TQ, 4 chiffres → « 1234567890 TQ0001 », ou null. */
export const accTvq = v => { const m = String(v ?? "").toUpperCase().replace(/[\s-]/g, "").match(/^(\d{10})TQ(\d{4})$/); return m ? m[1] + " TQ" + m[2] : null; };

const ACC_CHAMPS_BASE = ["nom_legal", "rp_nom", "rp_titre", "rp_courriel"];   // ce que demande la section de l'Express
/** Champs légaux nettoyés : { legal } (null si tout est vide) ou { erreur } (format seulement ; accLegalManquants dit ce qui manque).
 *  b = accLegalBesoin(demande), facultatif : sans pages légales (Express), seulement nom_legal et le responsable (la production
 *  reçoit ce qu'il faut pour la politique de base, rien d'autre). */
export function accLegalValider(o, b = null) {
  const r = accLegalNettoyer(o);
  if (r.erreur || !r.legal || !b || b.legal) return r;
  const L = Object.fromEntries(ACC_CHAMPS_BASE.map(k => [k, r.legal[k]]));
  return { legal: Object.values(L).some(Boolean) ? L : null };
}
function accLegalNettoyer(o) {
  if (o == null) return { legal: null };
  if (typeof o !== "object" || Array.isArray(o)) return { erreur: "Renseignements légaux invalides." };
  const L = {
    nom_legal: accTexte(o.nom_legal, 160), neq: accTexte(o.neq, 20), sans_neq: o.sans_neq === true,
    rp_nom: accTexte(o.rp_nom, 120), rp_titre: accTexte(o.rp_titre, 120), rp_courriel: accTexte(o.rp_courriel, 160),
    taxes: ["inscrit", "non_inscrit"].includes(o.taxes) ? o.taxes : "", tps: accTexte(o.tps, 30), tvq: accTexte(o.tvq, 30)
  };
  if (L.neq) {
    const n = accNeq(L.neq);
    if (!n) return { erreur: "Le NEQ doit avoir exactement 10 chiffres (ex. 1171234567). Vous le trouvez au Registraire des entreprises du Québec. Pas de NEQ ? Videz la case et cochez « Je n'ai pas de NEQ »." };
    L.neq = n; L.sans_neq = false;
  }
  if (L.rp_courriel && !ACC_COURRIEL.test(L.rp_courriel)) return { erreur: "Le courriel de la personne responsable des renseignements personnels n'est pas valide." };
  if (L.taxes === "non_inscrit") { L.tps = ""; L.tvq = ""; }
  if (L.tps) { const n = accTps(L.tps); if (!n) return { erreur: "Le numéro de TPS (ou de TVH) a la forme 123456789 RT0001 : 9 chiffres, RT, puis 4 chiffres." }; L.tps = n; }
  if (L.tvq) { const n = accTvq(L.tvq); if (!n) return { erreur: "Le numéro de TVQ a la forme 1234567890 TQ0001 : 10 chiffres, TQ, puis 4 chiffres." }; L.tvq = n; }
  return { legal: Object.values(L).some(Boolean) ? L : null };
}

/** Ce qui manque pour la commande, vérifié à l'envoi final. q = données du questionnaire (validerDepart), b = accLegalBesoin(demande). */
export function accLegalManquants(q, b) {
  if (!b || !(b.legal || b.responsable)) return [];
  const L = (q && q.legal) || {}, m = [];
  if (b.legal && !L.nom_legal) m.push("le nom légal de l'entreprise");
  if (b.legal && !L.neq && !L.sans_neq) m.push("votre NEQ (ou cochez « Je n'ai pas de NEQ »)");
  if (!L.rp_nom || !L.rp_titre || !L.rp_courriel) m.push("le nom, le titre et le courriel de la personne responsable des renseignements personnels (Loi 25)");
  if (!b.legal) return m;                                // Express : ni nom légal, ni NEQ, ni adresse, ni heures, ni taxes
  if (!(q.adresse && q.afficher_adresse) && !q.territoire) m.push("votre adresse publique (cochez « Afficher l'adresse ») ou, sans adresse publique, votre territoire desservi");
  if (!q.heures) m.push("vos heures d'ouverture");
  if (b.vente) {
    if (!q.adresse) m.push("l'adresse d'affaires (obligatoire pour vendre en ligne : elle paraît dans vos conditions de vente)");
    if (!L.taxes) m.push(`votre réponse : inscrit ou non aux fichiers de la ${b.on ? "TPS/TVH" : "TPS et de la TVQ"}`);
    else if (L.taxes === "inscrit") {
      if (!L.tps) m.push(b.on ? "votre numéro de TPS/TVH" : "votre numéro de TPS");
      if (!b.on && !L.tvq) m.push("votre numéro de TVQ");
    }
  }
  return m;
}

/** Responsable de la protection des renseignements personnels : trois champs, préremplis (accResponsableDefaut) tant qu'aucun
 *  des trois n'est gardé (ils sont exigés à l'envoi final : les vider tous ne mène nulle part). */
function accChampsResponsable(L, defaut) {
  const R = L.rp_nom || L.rp_titre || L.rp_courriel ? L : defaut, v = k => accEsc(R[k] ?? "");
  return `<div class="row2"><label>Nom *<input type="text" data-legal="rp_nom" maxlength="120" autocomplete="name" value="${v("rp_nom")}"></label>
<label>Titre *<span>Ex. : Propriétaire, Présidente</span><input type="text" data-legal="rp_titre" maxlength="120" autocomplete="organization-title" value="${v("rp_titre")}"></label></div>
<label>Courriel où la joindre *<span>Il paraît dans votre politique : vos clients l'utilisent pour leurs demandes.</span><input type="email" data-legal="rp_courriel" maxlength="160" autocomplete="email" value="${v("rp_courriel")}"></label>`;
}

/** Section du questionnaire sur la Loi 25 (vide sans commande de site). Express : « Politique de confidentialité (Loi 25) », le
 *  responsable et le nom légal facultatif ; Légale, Boutique, vente : « Renseignements légaux ». x = réponses déjà gardées. */
export function accLegalSection(d, x, n) {
  const b = accLegalBesoin(d);
  if (!b.legal && !b.responsable) return "";
  const L = (x && x.legal) || {}, v = k => accEsc(L[k] ?? ""), tps = b.on ? "TPS/TVH" : "TPS";
  const coche = (k, val) => (L[k] === val ? " checked" : "");
  const rp = accChampsResponsable(L, accResponsableDefaut(d));
  if (!b.legal) return `<h2>${n}. Politique de confidentialité (Loi\u00a025)</h2>
<p class="mut small">Votre site aura sa politique de confidentialité, comprise dans votre mise en ligne. La Loi\u00a025 demande d'y nommer la personne responsable des renseignements personnels : en général, le propriétaire. Vérifiez ce qu'on a rempli pour vous.</p>
${rp}
<label>Nom légal de l'entreprise<span>Facultatif. Ex. : 9999-9999 Québec inc. Laissez vide s'il est le même que le nom affiché.</span><input type="text" data-legal="nom_legal" maxlength="160" autocomplete="organization" value="${v("nom_legal")}"></label>`;
  return `<h2>${n}. Renseignements légaux</h2>
<p class="mut small">Votre ${b.vente ? "commande comprend la vente ou le paiement en ligne" : "site comprend ses pages légales"}. Ces renseignements y paraissent (politique de confidentialité, mentions légales${b.vente ? ", conditions de vente" : ""}), ainsi que sur votre fiche Google${b.vente ? " et vos reçus" : ""}. Écrivez-les exactement comme au Registraire des entreprises. Un doute ? Dites-le dans les remarques : nous ne devinons rien.</p>
<div class="row2"><label>Nom légal de l'entreprise *<span>Ex. : 9999-9999 Québec inc., ou votre nom si vous êtes travailleur autonome</span><input type="text" data-legal="nom_legal" maxlength="160" value="${v("nom_legal")}"></label>
<label>NEQ *<span>Numéro d'entreprise du Québec : 10 chiffres</span><input type="text" data-legal="neq" inputmode="numeric" maxlength="20" autocomplete="off" value="${v("neq")}"></label></div>
<div class="choix"><label><input type="checkbox" data-legal="sans_neq"${L.sans_neq ? " checked" : ""}> Je n'ai pas de NEQ (travailleur autonome sous mon propre nom)</label></div>
<p style="margin:20px 0 0;font-weight:600">Responsable de la protection des renseignements personnels</p>
<p class="mut small" style="margin:2px 0 0">La Loi 25 exige que son titre et ses coordonnées paraissent sur votre site. C'est en général le propriétaire : vérifiez ce qu'on a rempli pour vous.</p>
${rp}
<p class="mut small">Remplissez aussi, plus haut : vos <b>heures d'ouverture</b> (section 3), et votre <b>adresse</b> avec la case « Afficher l'adresse » ou, si vous n'avez pas d'adresse publique, votre <b>territoire desservi</b> (section 1).${b.vente ? " Pour vendre en ligne, l'adresse d'affaires est obligatoire : elle paraît dans vos conditions de vente." : ""}</p>
<p style="margin:20px 0 0;font-weight:600" id="qt_taxes">Taxes${b.vente ? " *" : " <span class=\"mut small\" style=\"font-weight:400\">(facultatif)</span>"}</p>
<div class="choix" role="radiogroup" aria-labelledby="qt_taxes"><label><input type="radio" name="legal_taxes" data-legal="taxes" value="inscrit"${coche("taxes", "inscrit")}> Je suis inscrit aux fichiers de la ${b.on ? "TPS/TVH" : "TPS et de la TVQ"}</label>
<label><input type="radio" name="legal_taxes" data-legal="taxes" value="non_inscrit"${coche("taxes", "non_inscrit")}> Je ne suis pas inscrit (petit fournisseur)</label></div>
<div class="row2"><label>Numéro de ${tps}<span>Ex. : 123456789 RT0001</span><input type="text" data-legal="tps" maxlength="30" autocomplete="off" value="${v("tps")}"></label>
${b.on ? "" : `<label>Numéro de TVQ<span>Ex. : 1234567890 TQ0001</span><input type="text" data-legal="tvq" maxlength="30" autocomplete="off" value="${v("tvq")}"></label>`}</div>
${b.vente ? `<p class="mut small">Inscrit : vos numéros paraissent sur vos reçus. Pas inscrit : vos prix sont sans taxes. En cas de doute, vérifiez avec votre comptable.</p>` : ""}`;
}

/* ------------------------------------------------------------------ 2. accès aux comptes */
export const ACC_FORFAITS = { seo: ["google"], reseaux: ["meta"], croissance: ["google", "meta"] };
export const ACC_TYPES = ["google", "meta"];
const ACC_ETATS_CLIENT = ["envoye", "aucun", "attente"];
const ACC_ETATS = ["attente", "envoye", "aucun", "recu"];
export const ACC_LOT = 2;                              // rappels par passage (plan gratuit : peu de sous-requêtes)
export const ACC_RAPPELS_J = [3, 7];
const ACC_HEURES = [9, 19];                            // fenêtre des rappels, heure du Québec
const ACC_MAX_JOURS = 30;                              // plus de rappel au-delà : l'alerte de /admin suffit
const ACC_PURGE_JOURS = 30;                            // suivi effacé 30 jours après la fermeture du dossier
const ACC_META_ID = /^\d{8,20}$/;
const ACC_NOMS = {
  google: { court: "Fiche Google", titre: "Votre fiche Google", sans: "Je n'ai pas encore de fiche Google" },
  meta: { court: "Facebook et Instagram", titre: "Votre Page Facebook et votre compte Instagram", sans: "Je n'ai pas encore de Page Facebook ou de compte Instagram" }
};

export const ACC_SQL = [
  "CREATE TABLE IF NOT EXISTS acces_comptes (demande TEXT PRIMARY KEY, google TEXT, google_maj TEXT, meta TEXT, meta_maj TEXT, debut TEXT NOT NULL, rappel3 TEXT, rappel7 TEXT, maj TEXT NOT NULL)"
];
const ACC_SQL_CREER = "INSERT OR IGNORE INTO acces_comptes (demande, google, google_maj, meta, meta_maj, debut, rappel3, rappel7, maj) VALUES (?1, ?2, NULL, ?3, NULL, ?4, NULL, NULL, ?4)";
const ACC_SQL_LIRE = "SELECT demande, google, google_maj, meta, meta_maj, debut, rappel3, rappel7, maj FROM acces_comptes WHERE demande = ?1";
// Commandes payées (dépôt ou complet) qui ont un forfait à accès, sans suivi encore. JSON de la demande lu par SQLite (json_each).
const ACC_SQL_A_SUIVRE = "SELECT d.id, d.recu, d.statut, d.entreprise, d.nom, d.contact, d.region, d.donnees FROM demandes d " +
  "WHERE d.statut <> 'fermee' AND NOT EXISTS (SELECT 1 FROM acces_comptes a WHERE a.demande = d.id) " +
  "AND COALESCE(json_extract(d.donnees, '$.depart'), 'marque') <> 'marque' " +
  "AND EXISTS (SELECT 1 FROM json_each(d.donnees, '$.forfaits_mensuels') j WHERE j.value IN ('seo', 'reseaux', 'croissance')) " +
  "AND EXISTS (SELECT 1 FROM factures f WHERE f.demande = d.id AND f.type IN ('depot', 'complet') AND f.statut = 'paid') " +
  "ORDER BY d.recu LIMIT 20";
const ACC_SQL_RAPPELS = "SELECT a.demande, a.google, a.meta, a.debut, a.rappel3, a.rappel7, d.entreprise, d.nom, d.contact, d.donnees, " +
  "(SELECT s.jeton FROM soumissions s WHERE s.demande = a.demande ORDER BY s.cree DESC LIMIT 1) AS jeton " +
  "FROM acces_comptes a JOIN demandes d ON d.id = a.demande " +
  "WHERE d.statut <> 'fermee' AND ((a.google = 'attente' AND ?4 = 1) OR (a.meta = 'attente' AND ?5 = 1)) " +
  "AND ((a.rappel3 IS NULL AND a.debut <= ?1) OR (a.rappel7 IS NULL AND a.debut <= ?2)) AND a.debut > ?3 " +
  "ORDER BY a.debut LIMIT ?6";
// Réservation atomique d'un rappel : une seule ligne change, une seule fois.
const ACC_SQL_PRENDRE3 = "UPDATE acces_comptes SET rappel3 = ?1 WHERE demande = ?2 AND rappel3 IS NULL";
const ACC_SQL_PRENDRE7 = "UPDATE acces_comptes SET rappel7 = ?1, rappel3 = COALESCE(rappel3, ?1) WHERE demande = ?2 AND rappel7 IS NULL";
const ACC_SQL_ADMIN = "SELECT a.demande, a.google, a.google_maj, a.meta, a.meta_maj, a.debut, a.rappel3, a.rappel7, a.maj, d.entreprise, d.nom, d.contact, d.statut, " +
  "(SELECT s.jeton FROM soumissions s WHERE s.demande = a.demande ORDER BY s.cree DESC LIMIT 1) AS jeton " +
  "FROM acces_comptes a JOIN demandes d ON d.id = a.demande ORDER BY a.debut DESC LIMIT 300";
const ACC_SQL_PURGE = "DELETE FROM acces_comptes WHERE NOT EXISTS (SELECT 1 FROM demandes d WHERE d.id = acces_comptes.demande) " +
  "OR (maj < ?1 AND EXISTS (SELECT 1 FROM demandes d WHERE d.id = acces_comptes.demande AND d.statut = 'fermee'))";
const ACC_SQL_REGLAGES = "SELECT cle, valeur FROM etat WHERE cle IN ('acces_google_courriel', 'acces_meta_id')";
// Dernier retour acces_recu de la production par demande et plateforme (trace de retours.js : id « acces|<demande>|<plateforme> »).
const ACC_SQL_PRODUCTION = "SELECT demande, service, donnees, maj FROM rt_traces WHERE type = 'acces' ORDER BY maj DESC LIMIT 600";
const ACC_SQL_REGLER = "INSERT INTO etat (cle, valeur) VALUES (?1, ?2) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur";
/** Changement d'un type (colonne choisie dans une liste fermée). Le client ne touche jamais à un accès déjà confirmé par LMS. */
const accSqlEtat = (t, client) => `UPDATE acces_comptes SET ${t} = ?1, ${t}_maj = ?2, maj = ?2 WHERE demande = ?3 AND ${t} IS NOT NULL` + (client ? ` AND ${t} <> 'recu'` : "");

export async function accTables(env) { for (const q of ACC_SQL) await env.DB.prepare(q).run(); }

/** Types d'accès qu'exigent les forfaits mensuels d'un projet de site ([], « google », « meta »). */
export function accBesoins(p) {
  if (!p || !p.depart || p.depart === "marque") return [];
  const s = new Set();
  for (const id of Array.isArray(p.forfaits_mensuels) ? p.forfaits_mensuels : []) for (const t of ACC_FORFAITS[id] || []) s.add(t);
  return ACC_TYPES.filter(t => s.has(t));
}
const accForfaits = (cat, p) => (Array.isArray(p && p.forfaits_mensuels) ? p.forfaits_mensuels : []).filter(id => ACC_FORFAITS[id])
  .map(id => ((cat && cat.forfaits) || []).find(f => f.id === id)?.nom || id);
const accListe = a => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " et " + a.at(-1));

/** Identifiants de LMS que le client doit inscrire. Variables d'environnement d'abord, puis réglages de /admin. Invalides = absents. */
export async function accReglages(env) {
  let g = String(env.ACCES_GOOGLE_COURRIEL || "").trim(), m = String(env.ACCES_META_ID || "").replace(/\s/g, ""), sg = "variable", sm = "variable";
  if (!g || !m) {
    let R = {};
    try { R = Object.fromEntries(((await env.DB.prepare(ACC_SQL_REGLAGES).all()).results || []).map(x => [x.cle, x.valeur])); } catch { /* table etat pas encore là */ }
    if (!g) { g = String(R.acces_google_courriel || "").trim(); sg = g ? "reglage" : ""; }
    if (!m) { m = String(R.acces_meta_id || "").replace(/\s/g, ""); sm = m ? "reglage" : ""; }
  }
  const google = ACC_COURRIEL.test(g) ? g : "", meta = ACC_META_ID.test(m) ? m : "";
  return { google, meta, source: { google: google ? sg : "", meta: meta ? sm : "" }, invalide: { google: !!g && !google, meta: !!m && !meta } };
}

async function accLire(env, id) { return env.DB.prepare(ACC_SQL_LIRE).bind(id).first(); }

/** Fiche clients/<demande>/acces.json pour la production : état de chaque accès et consigne. */
export function accFiche(d, ligne, R, quand) {
  const t = {};
  for (const k of ACC_TYPES) if (ligne[k]) t[k] = { etat: ligne[k], depuis: ligne[k + "_maj"] || ligne.debut, compte_lms: R[k] || null };
  return { demande: d.id, entreprise: d.entreprise, debut: ligne.debut, rappels: { j3: ligne.rappel3 || null, j7: ligne.rappel7 || null }, ...t, ecrit: quand,
    consigne: "Vérifier les accès avant de produire. Ne rien publier pour un compte dont l'état n'est pas « recu ». " +
      "« envoye » : accepter l'invitation avec le compte de LMS (Google : courriel d'invitation ou business.google.com ; Meta : la Page et le compte Instagram du client paraissent dans le portefeuille de LMS), " +
      "puis écrire le retour acces_recu dans lms-production/retours/<AAAA-MM-JJ>-acces_recu-<demande>-<plateforme>.json : " +
      "{ \"type\": \"acces_recu\", \"demande\", \"plateforme\": \"google\" | \"meta\", \"statut\": \"recu\" } ; invitation introuvable ou refusée : " +
      "\"statut\": \"refuse\" avec une \"note\" (l'accès redevient « attente » : le client la refait), puis écrire au client (B.3). " +
      "README de lms-production, section Retours ; jamais de route /admin. " +
      "« aucun » : guider le client (PROCEDURES.md 1.7 pour la fiche Google, 4.5 pour Meta). « attente » : rappels automatiques à J+3 et J+7, puis relance (modèle B.3). " +
      "Jamais de mot de passe." };
}
/** Requêtes (lot D1) qui remplacent acces.json dans la file de production : l'ancienne version pas encore poussée est retirée. */
function accEnFile(env, d, ligne, R, quand) {
  const chemin = cheminClient(d.id) + "/acces.json";
  return [env.DB.prepare("DELETE FROM sortie WHERE chemin = ?1 AND pousse = 0").bind(chemin),
    env.DB.prepare(SQL_SORTIE).bind(chemin, texteBase64(JSON.stringify(accFiche(d, ligne, R, quand), null, 2)), "Accès aux comptes · " + d.id, quand)];
}

/**
 * Marque un accès, exactement comme les boutons de /admin (« Reçu », « Remettre à faire ») : état et date, puis acces.json
 * remplacé dans la file de production (d : la demande, { id, entreprise } ; null : file inchangée). Un état « recu » arrête
 * les rappels J+3 et J+7 et le client ne peut plus le défaire ; « attente » remet l'étape à faire par le client.
 * extra(avant) : requêtes ajoutées au même lot D1 (tout ou rien), par exemple la trace et l'étape d'un retour de production.
 * Rend { avant, apres } ou { erreur } (aucun suivi de cet accès pour cette demande).
 */
export async function accMarquer(env, d, demande, type, etat, quand, extra = () => []) {
  const ligne = await accLire(env, demande);
  if (!ligne || !ligne[type]) return { erreur: "Aucun suivi de cet accès pour cette demande." };
  const apres = { ...ligne, [type]: etat, [type + "_maj"]: quand, maj: quand };
  await env.DB.batch([env.DB.prepare(accSqlEtat(type, false)).bind(etat, quand, demande), ...(d ? accEnFile(env, d, apres, await accReglages(env), quand) : []), ...extra(ligne[type])]);
  return { avant: ligne[type], apres };
}

/** Crée le suivi d'une commande s'il manque (et ajoute un type devenu nécessaire). Retourne la ligne, ou null si rien n'est requis. */
export async function accAssurer(env, d, maintenant = new Date()) {
  const besoins = accBesoins(d && d.donnees);
  if (!besoins.length) return null;
  const quand = maintenant.toISOString();
  const r = await env.DB.prepare(ACC_SQL_CREER).bind(d.id, besoins.includes("google") ? "attente" : null, besoins.includes("meta") ? "attente" : null, quand).run();
  let ligne = await accLire(env, d.id);
  if (!ligne) return null;
  const ajouts = besoins.filter(t => !ligne[t]);
  if (ajouts.length) {
    await env.DB.batch(ajouts.map(t => env.DB.prepare(`UPDATE acces_comptes SET ${t} = 'attente', ${t}_maj = ?1, maj = ?1 WHERE demande = ?2 AND ${t} IS NULL`).bind(quand, d.id)));
    ligne = await accLire(env, d.id);
  }
  if ((r && r.meta && r.meta.changes) || ajouts.length) await env.DB.batch(accEnFile(env, d, ligne, await accReglages(env), quand));
  return ligne;
}

/** Pour le questionnaire (index.js › departClient, après le dépôt) : { besoins, ligne, reglages, forfaits } ou null. Ne lance jamais. */
export async function accPourDepart(env, d, cat) {
  try {
    const ligne = await accAssurer(env, d);
    if (!ligne) return null;
    return { besoins: ACC_TYPES.filter(t => ligne[t]), ligne, reglages: await accReglages(env), forfaits: accForfaits(cat, d.donnees) };
  } catch (e) { console.log("Accès aux comptes (questionnaire) :", e && e.message); return null; }
}

/* ------------------------------------------------------------------ pages */
const accDate = iso => { try { return new Date(iso).toLocaleDateString("fr-CA", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Toronto" }); } catch { return ""; } };
/** Étapes à suivre dans le compte du client, avec l'identifiant de LMS ; null si l'identifiant manque (jamais de faux numéro). */
function accEtapes(t, R) {
  if (t === "google") return R.google ? [
    "Ouvrez <b>business.google.com</b>, connecté avec le compte Google de votre fiche, et choisissez votre fiche.",
    "Allez dans <b>Paramètres de la fiche › Personnes et accès › Ajouter</b>.",
    `Entrez <b>${accEsc(R.google)}</b>, choisissez le rôle <b>Administrateur</b>, puis <b>Inviter</b>.`
  ] : null;
  return R.meta ? [
    "Ouvrez <b>business.facebook.com</b> › <b>Paramètres</b> (votre portefeuille d'entreprise). Pas encore de portefeuille ? Créez-le gratuitement à la même adresse, puis ajoutez-y votre Page Facebook et votre compte Instagram.",
    "Allez dans <b>Utilisateurs › Partenaires › Ajouter › Donner à un partenaire l'accès à vos ressources</b>.",
    `Entrez l'ID d'entreprise de LMS Digital : <b>${accEsc(R.meta)}</b>.`,
    "Choisissez votre Page Facebook et votre compte Instagram, avec l'accès au <b>contenu</b> et aux <b>statistiques</b> (le contrôle total n'est pas nécessaire), puis confirmez."
  ] : null;
}
function accEtatTexte(t, etat, quand) {
  if (etat === "envoye") return `Invitation envoyée le ${accDate(quand)}. Merci ! Nous l'acceptons et vous écrivons seulement si quelque chose bloque.`;
  if (etat === "aucun") return "Noté : nous vous écrivons pour vous guider pas à pas.";
  if (etat === "recu") return `Accès confirmé par LMS Digital le ${accDate(quand)}. Merci !`;
  return "";
}

/** Bloc « Donnez-nous accès » : questionnaire (section n) ou page seule (n = 0 : sans titre, la page a le sien). acc = accPourDepart(). Sans JavaScript : formulaire de la page seule. */
export function accBlocAcces(acc, jeton, n) {
  if (!acc || !acc.besoins.length) return "";
  const R = acc.reglages, L = acc.ligne, url = "/s/" + jeton + "/acces", hn = n ? 3 : 2;     // page seule : les cartes suivent le h1
  const cartes = acc.besoins.map(t => {
    const etapes = accEtapes(t, R), e = L[t], fini = e === "recu";
    const cases = fini || !etapes ? "" : `<div class="choix"><label><input type="checkbox" name="${t}_envoye" value="1" data-acces="${t}" data-v="envoye"${e === "envoye" ? " checked" : ""}> J'ai envoyé l'invitation</label>` +
      `<label><input type="checkbox" name="${t}_aucun" value="1" data-acces="${t}" data-v="aucun"${e === "aucun" ? " checked" : ""}> ${ACC_NOMS[t].sans}</label></div>`;
    return `<div class="acc-carte" data-acc-type="${t}"><h${hn}>${ACC_NOMS[t].titre}</h${hn}>` +
      (fini ? "" : etapes ? `<ol>${etapes.map(x => `<li>${x}</li>`).join("")}</ol>` :
        `<p class="acc-info">Nous vous envoyons les instructions par courriel d'ici un jour ouvrable : il n'y a rien à faire pour l'instant.</p>`) +
      cases + `<p class="acc-etat" role="status" data-acc-etat="${t}">${accEsc(accEtatTexte(t, e, L[t + "_maj"]))}</p></div>`;
  }).join("");
  return `<style>.acc-carte{border:1px solid var(--line);border-radius:12px;padding:6px 16px 14px;margin-top:12px}.acc-carte :is(h2,h3){font-size:16px;margin:12px 0 4px}.acc-carte ol{margin:6px 0 0;padding-left:22px}.acc-carte li{margin:4px 0}.acc-etat{font-weight:600;color:var(--ok);margin:10px 0 0}.acc-etat:empty{display:none}.acc-info{background:var(--bg);border-radius:10px;padding:10px 12px}</style>
${n ? `<h2>${n}. Donnez-nous accès à vos comptes</h2>` : ""}
<p>Pour votre forfait ${accEsc(accListe(acc.forfaits))}, nous publions en votre nom. <b>Vous ne nous donnez jamais votre mot de passe</b> : vous invitez LMS Digital depuis votre propre compte. Vous en restez propriétaire et vous pouvez retirer notre accès à tout moment.</p>
<p class="mut small">Chaque mois, nous vous envoyons le calendrier des publications. Sans réponse de votre part dans les 48 heures, nous publions.</p>
${cartes}
<script>
(function () {
  ${TYPO_CLIENT}
  var cs = document.querySelectorAll("[data-acces]");
  Array.prototype.forEach.call(cs, function (c) {
    c.addEventListener("change", function () {
      var t = c.getAttribute("data-acces"), v = c.checked ? c.getAttribute("data-v") : "attente", e = document.querySelector('[data-acc-etat="' + t + '"]');
      Array.prototype.forEach.call(document.querySelectorAll('[data-acces="' + t + '"]'), function (x) { if (x !== c) x.checked = false; });
      e.textContent = "Enregistrement…";
      fetch(${JSON.stringify(url)}, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: t, etat: v }) })
        .then(function (r) { return r.json(); }).then(function (j) { e.textContent = lmsFr(j.ok ? (j.texte || "Enregistré.") : (j.erreur || "Erreur : réessayez.")); })
        .catch(function () { e.textContent = lmsFr("Erreur de connexion : réessayez."); });
    });
  });
})();
</script>`;
}

/** Page seule /s/<jeton>/acces (lien des rappels). Fonctionne aussi sans JavaScript (bouton « Enregistrer »). */
export function accPage(cat, d, jeton, acc, enregistre) {
  return `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>Donnez-nous accès · LMS Digital</title>
<style>
:root{color-scheme:light;--bg:#F7F7F5;--card:#fff;--ink:#18181B;--mut:#6B6B73;--line:#E6E4DF;--ac:#FF5B23;--acd:#C2410C;--ok:#18794E;--oks:#E9F6EF}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:15.5px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:28px 16px 60px}.doc{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:clamp(18px,4vw,36px)}
.logo{display:flex;align-items:center;gap:10px;font-weight:700;font-size:18px}.logo i{width:28px;height:28px;border-radius:8px;background:var(--ac)}
h1{font-size:28px;line-height:1.15;margin:14px 0 6px}h2{font-size:18px;margin:26px 0 4px}.mut{color:var(--mut)}.small{font-size:13px}
.choix{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px}.choix label{font-weight:500;display:flex;gap:8px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:10px 14px;cursor:pointer}.choix input{flex:none}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 22px;border-radius:12px;border:0;background:var(--ink);color:#fff;font-weight:600;font-size:16px;font-family:inherit;cursor:pointer;margin-top:20px}
input:focus-visible,button:focus-visible{outline:3px solid var(--acd);outline-offset:2px}.etat{border-radius:12px;padding:12px 14px;margin-top:14px;font-weight:600;background:var(--oks);color:var(--ok)}a{color:var(--acd)}
</style></head><body><main><div class="doc">
<div class="logo"><i></i>LMS Digital</div>
<h1>Donnez-nous accès à vos comptes</h1>
<p class="mut">${accEsc(d.entreprise)} · projet ${accEsc(d.id)}</p>
${enregistre ? `<div class="etat" role="status">C'est enregistré. Merci !</div>` : ""}
<form method="post" action="/s/${accEsc(jeton)}/acces">
${accBlocAcces(acc, jeton, 0)}
<button class="btn" type="submit">Enregistrer</button>
</form>
<p class="mut small" style="margin-top:22px">Une question ? Répondez à notre courriel ou appelez-nous au 819 921-2085.</p></div>
<p class="mut small" style="text-align:center;margin-top:18px">${accEsc(cat.entreprise.raison_sociale)} · ${accEsc(cat.entreprise.nom_commercial)} · info@lmsdigital.ca · 819 921-2085</p></main></body></html>`;
}

/* ------------------------------------------------------------------ courriels de rappel */
const accPrenom = nom => String(nom || "").trim().split(/\s+/)[0] || "";
const accPied = (courriels, code) => "\n\n" + String((courriels && courriels.pied) || "").replace(/\{code\}/g, code);
/** Rappel J+3 ou J+7 : seulement les accès encore à faire dont LMS a l'identifiant. */
export function accCourrielRappel(x, types, R, forfaits, lien, jour) {
  const quoi = accListe([...(types.includes("google") ? ["votre fiche Google"] : []), ...(types.includes("meta") ? ["votre Page Facebook", "votre compte Instagram"] : [])].map(x => "à " + x)).replace(/^à /, "");
  const etapes = types.map(t => [ACC_NOMS[t].court + " :", ...accEtapes(t, R).map((s, i) => `${i + 1}. ${s.replace(/<[^>]+>/g, "")}`)].join("\n"));
  const dernier = jour === 7;
  return {
    objet: dernier ? `Dernier rappel : l'accès à vos comptes · ${x.entreprise}` : `Rappel : donnez-nous accès à vos comptes · ${x.entreprise}`,
    corps: [
      `Bonjour ${accPrenom(x.nom)},`, "",
      `Pour démarrer votre forfait ${accListe(forfaits)}, il nous faut l'accès à ${quoi}. Ça prend quelques minutes.`,
      "Vous ne nous donnez jamais votre mot de passe : vous nous invitez depuis votre propre compte, et vous pouvez retirer notre accès à tout moment.", "",
      ...etapes.flatMap(e => [e, ""]),
      `Ensuite, cochez « J'ai envoyé l'invitation » sur cette page : ${lien}`,
      "Vous n'avez pas encore de fiche Google ou de Page Facebook ? Dites-le-nous sur la même page : nous vous guidons.", "",
      dernier ? "C'est notre dernier rappel automatique. Sans accès, nous ne pouvons pas commencer vos publications." : "",
      "Une question ? Répondez simplement à ce courriel ou appelez-nous au 819 921-2085.", "",
      "L'équipe LMS Digital"
    ].join("\n").replace(/\n{3,}/g, "\n\n")
  };
}

/* ------------------------------------------------------------------ tâches planifiées */
const accHeureQc = m => Number(new Intl.DateTimeFormat("en-CA", { hour: "numeric", hourCycle: "h23", timeZone: "America/Toronto" }).format(m));

/** Commandes payées sans suivi : le suivi commence (J+0) et acces.json part en production. */
export async function accDemarrer(env, maintenant = new Date()) {
  const { results } = await env.DB.prepare(ACC_SQL_A_SUIVRE).all();
  let n = 0;
  for (const x of results || []) {
    let d; try { d = { ...x, donnees: JSON.parse(x.donnees || "{}") }; } catch { continue; }
    if (await accAssurer(env, d, maintenant)) n++;
  }
  return { suivis: n };
}

/** Rappels J+3 et J+7 : réservés dans la base avant l'envoi (jamais deux fois), de jour seulement. o = { envoyerCourriel, courriels, catalogue }. */
export async function accRappels(env, o, maintenant = new Date()) {
  if (!env.ZEPTO_TOKEN) return { saute: "sans_courriel" };
  const h = accHeureQc(maintenant);
  if (h < ACC_HEURES[0] || h >= ACC_HEURES[1]) return { saute: "hors_heures" };
  const R = await accReglages(env);
  if (!R.google && !R.meta) return { saute: "sans_reglages" };
  const t = +maintenant, iso = ms => new Date(ms).toISOString(), j3 = iso(t - ACC_RAPPELS_J[0] * 864e5), j7 = iso(t - ACC_RAPPELS_J[1] * 864e5);
  const { results } = await env.DB.prepare(ACC_SQL_RAPPELS).bind(j3, j7, iso(t - ACC_MAX_JOURS * 864e5), R.google ? 1 : 0, R.meta ? 1 : 0, ACC_LOT).all();
  let envoyes = 0;
  for (const x of results || []) {
    const jour = !x.rappel7 && x.debut <= j7 ? 7 : 3;
    const prise = await env.DB.prepare(jour === 7 ? ACC_SQL_PRENDRE7 : ACC_SQL_PRENDRE3).bind(maintenant.toISOString(), x.demande).run();
    if (!prise || !prise.meta || !prise.meta.changes) continue;              // déjà pris par un autre passage
    const types = ACC_TYPES.filter(k => x[k] === "attente" && R[k]);
    if (!types.length || !x.jeton || !ACC_COURRIEL.test(String(x.contact || ""))) continue;   // contact par téléphone : l'alerte de /admin suffit
    let p = {}; try { p = JSON.parse(x.donnees || "{}"); } catch { /* illisible */ }
    const m = accCourrielRappel(x, types, R, accForfaits(o.catalogue, p), "https://api.lmsdigital.ca/s/" + x.jeton + "/acces", jour);
    const r = await o.envoyerCourriel(env, { a: x.contact, nom: x.nom, objet: m.objet, corps: m.corps + accPied(o.courriels, x.demande), priorite: "normal" });
    if (r && (r.ok || r.differe)) envoyes++;
  }
  return { envoyes, examines: (results || []).length };
}

export async function accPurger(env, maintenant = new Date()) {
  await env.DB.prepare(ACC_SQL_PURGE).bind(new Date(+maintenant - ACC_PURGE_JOURS * 864e5).toISOString()).run();
}

/** Tâches planifiées : chaque jour, la purge ; aux 5 minutes, les nouveaux suivis et les rappels. o = { assurerTables, envoyerCourriel, courriels, catalogue }. */
export async function accTache(env, o, cron, maintenant = new Date()) {
  await o.assurerTables(env);
  if (cron === "17 7 * * *") { await accPurger(env, maintenant); return { purge: true }; }
  const demarres = await accDemarrer(env, maintenant);
  return { ...demarres, ...(await accRappels(env, o, maintenant)) };
}

/* ------------------------------------------------------------------ routes */
const accJson = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const ACC_ENTETES_PAGE = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" };
const accHtml = (html, status = 200) => new Response(html, { status, headers: ACC_ENTETES_PAGE });
const accMessage = (titre, texte) => `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${accEsc(titre)} · LMS Digital</title></head>` +
  `<body style="font:16px/1.55 system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 16px;color:#18181B"><h1 style="font-size:24px">${accEsc(titre)}</h1><p>${accEsc(texte)}</p><p style="color:#6B6B73;font-size:14px">LMS Digital · info@lmsdigital.ca · 819 921-2085</p></body></html>`;

/** Alertes de /admin pour un suivi. x.production : derniers retours acces_recu par plateforme ({ statut, note, maj }). */
function accAlertes(x, R, maintenant) {
  const a = [], t = +maintenant, age = (Date.parse(x.debut) || t) <= t - 7 * 864e5 ? 7 : (Date.parse(x.debut) || t) <= t - 3 * 864e5 ? 3 : 0;
  for (const k of ACC_TYPES) {
    const e = x[k], nom = ACC_NOMS[k].court, pr = x.production && x.production[k];
    if (e === "attente" && pr && pr.statut === "refuse" && (!x[k + "_maj"] || pr.maj >= x[k + "_maj"])) a.push(`${nom} : la production n'a pas pu accepter l'invitation le ${accDate(pr.maj)}${pr.note ? " (" + pr.note + ")" : ""} : remise à faire par le client.`);
    else if (e === "envoye") a.push(`${nom} : invitation envoyée par le client le ${accDate(x[k + "_maj"])} : l'accepter avec le compte de LMS, puis « Reçu ».`);
    else if (e === "aucun") a.push(`${nom} : le client n'en a pas encore : le guider (PROCEDURES.md ${k === "google" ? "1.7" : "4.5"}).`);
    else if (e === "attente" && !R[k]) a.push(`${nom} : identifiant de LMS manquant : envoyer les instructions par courriel au client, ou remplir le réglage ci-dessus.`);
    else if (e === "attente" && age === 7) a.push(`${nom} : rien après 7 jours et 2 rappels : appeler le client.`);
  }
  return a;
}

/** Routes de l'étape et de /admin/acces. o = { envoyerCourriel, autorise, assurerTables, lireDemande, facturesDe, catalogue, courriels }. null : pas pour ce module. */
export async function accRouter(req, env, ctx, o) {
  const url = new URL(req.url);
  if (url.pathname === "/admin/acces") return accAdmin(req, env, o);
  const m = url.pathname.match(/^\/s\/([^/]+)\/acces$/);
  if (!m || (req.method !== "GET" && req.method !== "POST")) return null;
  const introuvable = () => accHtml(accMessage("Page introuvable", "Ce lien n'est pas valide."), 404);
  const jeton = m[1];
  if (!jetonValide(jeton)) return req.method === "GET" ? introuvable() : accJson({ ok: false, erreur: "Lien invalide." }, 404);
  await o.assurerTables(env);
  const so = await env.DB.prepare("SELECT jeton, demande FROM soumissions WHERE jeton = ?1").bind(jeton).first();
  const d = so && await o.lireDemande(env, so.demande);
  if (!d || !accBesoins(d.donnees).length) return req.method === "GET" ? introuvable() : accJson({ ok: false, erreur: "Rien à faire pour ce projet." }, 404);
  const fs = await o.facturesDe(env, d.id);
  if (!fs.some(f => (f.type === "depot" || f.type === "complet") && f.statut === "paid")) return req.method === "GET"
    ? accHtml(accMessage("Donnez-nous accès", "Cette étape s'ouvre dès que votre dépôt est payé. Si vous venez de payer, rechargez la page dans une minute."))
    : accJson({ ok: false, erreur: "Cette étape s'ouvre après le dépôt." }, 403);
  if (req.method === "GET") {
    const acc = await accPourDepart(env, d, o.catalogue);
    return acc ? accHtml(accPage(o.catalogue, d, jeton, acc, url.searchParams.get("ok") === "1")) : introuvable();
  }
  // POST : même origine seulement, petit corps
  // « null » : formulaire sans JavaScript d'une page en Referrer-Policy no-referrer (norme Fetch), comme la page de suivi (retours.js)
  const origine = req.headers.get("Origin");
  if (origine && origine !== "null" && origine !== url.origin) return accJson({ ok: false, erreur: "Origine refusée." }, 403);
  const brut = await req.text();
  if (brut.length > 2000) return accJson({ ok: false, erreur: "Requête trop longue." }, 413);
  const ligne = await accAssurer(env, d);
  if (!ligne) return accJson({ ok: false, erreur: "Rien à faire pour ce projet." }, 404);
  const ct = (req.headers.get("Content-Type") || "").toLowerCase(), formulaire = ct.includes("application/x-www-form-urlencoded");
  let changes = [], b = null;
  if (formulaire) {
    const f = new URLSearchParams(brut);
    changes = ACC_TYPES.filter(t => ligne[t] && ligne[t] !== "recu").map(t => [t, f.get(t + "_envoye") ? "envoye" : f.get(t + "_aucun") ? "aucun" : "attente"]);
  } else {
    try { b = JSON.parse(brut); } catch { /* invalide */ }
    if (!b || !ACC_TYPES.includes(b.type) || !ACC_ETATS_CLIENT.includes(b.etat)) return accJson({ ok: false, erreur: "Choix invalide." }, 400);
    if (!ligne[b.type]) return accJson({ ok: false, erreur: "Cet accès n'est pas demandé pour votre forfait." }, 400);
    if (ligne[b.type] === "recu") return accJson({ ok: false, erreur: "Accès déjà confirmé par LMS Digital : rien à changer.", texte: accEtatTexte(b.type, "recu", ligne[b.type + "_maj"]) }, 409);
    changes = [[b.type, b.etat]];
  }
  changes = changes.filter(([t, e]) => ligne[t] !== e);
  const quand = new Date().toISOString(), apres = { ...ligne };
  for (const [t, e] of changes) Object.assign(apres, { [t]: e, [t + "_maj"]: quand, maj: quand });
  if (changes.length) await env.DB.batch([...changes.map(([t, e]) => env.DB.prepare(accSqlEtat(t, true)).bind(e, quand, d.id)), ...accEnFile(env, d, apres, await accReglages(env), quand)]);
  if (formulaire) return new Response(null, { status: 303, headers: { Location: url.pathname + "?ok=1", "Cache-Control": "no-store" } });
  return accJson({ ok: true, etat: apres[b.type], texte: accEtatTexte(b.type, apres[b.type], apres[b.type + "_maj"]) || "Enregistré." });
}

async function accAdmin(req, env, o) {
  if (req.method !== "GET" && req.method !== "POST") return accJson({ ok: false, erreur: "Méthode non permise." }, 405);
  if (!(await o.autorise(req, env))) return accJson({ ok: false, erreur: "Clé invalide." }, 401);
  await o.assurerTables(env);
  const maintenant = new Date();
  if (req.method === "POST") {
    let b = null; try { b = await req.json(); } catch { /* invalide */ }
    if (!b || typeof b !== "object") return accJson({ ok: false, erreur: "JSON invalide." }, 400);
    if (b.reglages && typeof b.reglages === "object") {
      const g = typeof b.reglages.google_courriel === "string" ? b.reglages.google_courriel.trim() : null;
      const m = typeof b.reglages.meta_id === "string" ? b.reglages.meta_id.replace(/\s/g, "") : null;
      if (g && !ACC_COURRIEL.test(g)) return accJson({ ok: false, erreur: "Courriel Google invalide." }, 400);
      if (m && !ACC_META_ID.test(m)) return accJson({ ok: false, erreur: "L'ID du portefeuille Meta Business est fait de chiffres seulement (en général 15 ou 16)." }, 400);
      const q = [];
      if (g !== null) q.push(env.DB.prepare(ACC_SQL_REGLER).bind("acces_google_courriel", g));
      if (m !== null) q.push(env.DB.prepare(ACC_SQL_REGLER).bind("acces_meta_id", m));
      if (q.length) await env.DB.batch(q);
      return accJson({ ok: true, reglages: await accReglages(env) });
    }
    if (typeof b.demande !== "string" || !ACC_TYPES.includes(b.type) || !ACC_ETATS.includes(b.etat)) return accJson({ ok: false, erreur: "Demande, type (google ou meta) ou état (recu, attente, envoye, aucun) invalide." }, 400);
    const d = await o.lireDemande(env, b.demande);
    const r = await accMarquer(env, d, b.demande, b.type, b.etat, maintenant.toISOString());
    if (r.erreur) return accJson({ ok: false, erreur: r.erreur }, 404);
    return accJson({ ok: true, acces: r.apres });
  }
  const R = await accReglages(env);
  const { results } = await env.DB.prepare(ACC_SQL_ADMIN).all();
  const prod = {};
  try {
    for (const p of (await env.DB.prepare(ACC_SQL_PRODUCTION).all()).results || []) {
      let x = {}; try { x = JSON.parse(p.donnees || "{}"); } catch { /* trace illisible */ }
      const q = prod[p.demande] = prod[p.demande] || {};
      if (ACC_TYPES.includes(p.service) && !q[p.service]) q[p.service] = { statut: x.statut || null, note: x.note || null, maj: p.maj };
    }
  } catch (e) { console.log("Accès aux comptes (retours de la production) :", e && e.message); }
  const acces = (results || []).map(x => { const y = { ...x, production: prod[x.demande] || {} }, alertes = accAlertes(y, R, maintenant); return { ...y, page: x.jeton ? "https://api.lmsdigital.ca/s/" + x.jeton + "/acces" : null, jeton: undefined, alertes }; });
  return accJson({ ok: true, reglages: R, a_traiter: acces.filter(x => x.alertes.length && x.statut !== "fermee").length, acces });
}
