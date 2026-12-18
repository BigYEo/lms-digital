/**
 * LMS Digital — Retours de la production vers le serveur (canal sans clé d'administration).
 *
 * La production (Claude, tâche planifiée quotidienne) n'a pas l'ADMIN_KEY : elle écrit un fichier JSON par événement
 * dans retours/ du dépôt privé lms-production, nommé <date>-<type>-<id>.json. Le Worker lit ce dossier par l'API GitHub
 * (secret GITHUB_TOKEN, comme la file de production), valide chaque fichier strictement, l'applique, puis le supprime
 * du dépôt. Types : modif_statut, etude_soumission, site_pret, livraison_mensuelle, mise_en_ligne_faite, acces_recu, marque_livree
 * (formats : README de lms-production). Les deux derniers font ce que seul /admin faisait : site en ligne (forfaits mensuels
 * démarrés comme le bouton de /admin, échéance du domaine inscrite comme « Domaine expire le ») et accès aux comptes reçu.
 *
 * Tâche aux 5 minutes (rtTraiter) : 1 requête GitHub (liste du dossier) ; s'il y a des fichiers, au plus RT_LOT nouveaux
 * fichiers par passage (variable RETOURS_LOT, 3 au plus) : le Worker gratuit n'a que 50 sous-requêtes par passage, D1 comprise,
 * et la file de production, Stripe et la surveillance passent dans le même passage.
 * Idempotent : table rt_fichiers (chemin + sha). Un fichier est pris de façon atomique (bail de 10 minutes), ses étapes
 * (base mise à jour, courriel au client) sont notées une à une : un passage interrompu (limite de sous-requêtes) ou une erreur
 * passagère (ZeptoMail, GitHub) reprend où il était 10 minutes plus tard, sans rien refaire ; les fichiers suivants passent
 * d'ici là. Abandon après RT_ESSAIS prises (LMS avisée). Rejeté (nom, JSON, schéma ou règle d'affaires) : jamais appliqué, noté avec la raison,
 * réponse écrite dans retours/rejets/<nom> (par la file « sortie ») pour que la production corrige, puis supprimé.
 *
 * Client : GET/POST /s/<jeton>/suivi : aperçu du site, approbation (puis facture du solde et paiement Stripe), livraisons mensuelles.
 * Marque (Logo express, Image de marque complète, seule ou avec le site) : retour marque_livree (propositions, corrections, fichiers
 * finaux déposés dans clients/<demande>/livraison/), section « Votre marque » de la page de suivi, et GET /s/<jeton>/fichiers/<nom> :
 * le fichier, lu dans le dépôt privé par l'API GitHub (une sous-requête), seulement s'il a été livré à cette demande. Lien privé :
 * le jeton de la soumission (160 bits) ; aucun fichier n'est public.
 * Approbation : clients/<demande>/approbation.json dans la file de production ; solde payé (vérifié aux heures) :
 * clients/<demande>/mise_en_ligne.json, le feu vert de la mise en ligne.
 * Admin : GET /admin/retours (fichiers traités ou rejetés, traces), POST /admin/retours { "traiter": true } (un passage tout de suite).
 * Tâche quotidienne (rtPurger) : fichiers traités après 90 jours, traces après 400 jours, réponses déjà poussées.
 *
 * Dépendances reçues de index.js (o) : envoyerCourriel, assurerTables, autorise, hacher, lireDemande, facturesDe,
 * assurerSoumission, enregistrerFacture, demarrerForfaits, catalogue, courriels.
 * Tout finit dans un seul fichier (assembler.mjs) : noms de niveau module préfixés rt / RT_.
 */
import { lignesProjet, enSolde, articles, facturer, part, modeExistant, forfaitMarque } from "./stripe.js";
import { chiffrer, taxes, enDollars, jetonValide } from "./soumission.js";
import { paCourrielSoumission, paPied } from "./parcours.js";
import { MODIF_STATUTS, MODIF_MAX_NOTE, MODIF_MAX_MINUTES_APPEL, modifMois, modifCourrielSuivi } from "./modif.js";
import { APERCU, idSiteDe, ID_SITE } from "./sites.js";
import { texteBase64, cheminClient } from "./depart.js";
import { fgRefiger, fgCle } from "./figer.js";
import { ACC_TYPES, accMarquer } from "./acces.js";
import { svSqlEcheance, svDomaineRacine, svJour } from "./surveillance.js";

export const RT_DOSSIER = "retours";
export const RT_TYPES = ["modif_statut", "etude_soumission", "site_pret", "livraison_mensuelle", "mise_en_ligne_faite", "acces_recu", "marque_livree"];
/** <date>-<type>-<id>.json ; date AAAA-MM-JJ, ou AAAA-MM-JJTHHMM pour ordonner plusieurs événements du même jour. */
export const RT_NOM = new RegExp("^(\\d{4}-\\d{2}-\\d{2})(?:T\\d{4})?-(" + RT_TYPES.join("|") + ")-([A-Za-z0-9][\\w.-]{0,79})\\.json$");
export const RT_LOT = 1;                    // nouveaux fichiers par passage (variable RETOURS_LOT, de 1 à 3)
const RT_LOT_MAX = 3;
export const RT_SUPPRESSIONS = 2;           // fichiers déjà traités dont la suppression a échoué : nouvel essai, par passage
export const RT_MAX_OCTETS = 65536;         // 64 Ko par fichier
export const RT_ESSAIS = 12;                // prises d'un même fichier avant l'abandon (erreur, LMS avisée)
const RT_BAIL_MIN = 10;                     // bail d'un passage interrompu
export const RT_FICHIERS_JOURS = 90;        // journal des fichiers traités
export const RT_TRACES_JOURS = 400;         // aperçus, approbations, livraisons
export const RT_MAX_TEXTE = 2000;
export const RT_MAX_LIGNES = 40;
const RT_ORIGINE = "https://api.lmsdigital.ca";
const RT_DEPOT = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const RT_SHA = /^[0-9a-f]{40,64}$/;
const RT_DEMANDE = /^LMS-\d{6}-[A-Z0-9]{4}$/;
const RT_MODIF_ID = /^[a-z0-9][a-z0-9-]{1,40}\/\d{4}-\d{2}-\d{2}-\d{1,3}$/;
const RT_MOIS = /^(\d{4})-(0[1-9]|1[0-2])$/;
const RT_COURRIEL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,255}\.[a-z]{2,24}$/i;
const RT_FERMES = ["faite", "hors_forfait"];
const RT_DOMAINE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;   // comme sites.js
const RT_JOUR = /^(\d{4})-(\d{2})-(\d{2})$/;
export const RT_ECHEANCE_ANS = 10;          // un registraire enregistre un domaine pour 10 ans au plus
/** acces_recu.statut → état de l'accès, comme les boutons de /admin : « Reçu », « Remettre à faire ». */
export const RT_ACCES_ETATS = { recu: "recu", refuse: "attente" };
const RT_SIGNATURE = ["L'équipe LMS Digital", "info@lmsdigital.ca · 819 921-2085"];
/** marque_livree : étapes, fichiers (dans clients/<demande>/livraison/ du dépôt de production) et leur type servi au client. */
export const RT_MARQUE_ETAPES = ["propositions", "corrections", "finale"];
export const RT_MARQUE_MAX_FICHIERS = 20;
export const RT_MARQUE_FICHIER = /^[a-z0-9][a-z0-9._-]{0,79}\.(svg|png|jpg|pdf|zip)$/;
const RT_MARQUE_TYPES = { svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", pdf: "application/pdf", zip: "application/zip" };
export const RT_MARQUE_DOSSIER = "livraison";

export const RT_SQL_TABLES = [
  "CREATE TABLE IF NOT EXISTS rt_fichiers (chemin TEXT NOT NULL, sha TEXT NOT NULL, type TEXT, etat TEXT NOT NULL DEFAULT 'en_cours', etapes TEXT NOT NULL DEFAULT '{}', essais INTEGER NOT NULL DEFAULT 0, pris TEXT, recu TEXT NOT NULL, maj TEXT NOT NULL, detail TEXT, supprime INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (chemin, sha))",
  "CREATE INDEX IF NOT EXISTS idx_rt_fichiers_maj ON rt_fichiers (maj)",
  "CREATE TABLE IF NOT EXISTS rt_traces (id TEXT PRIMARY KEY, type TEXT NOT NULL, demande TEXT, site_id TEXT, service TEXT, mois TEXT, donnees TEXT NOT NULL, etat TEXT, cree TEXT NOT NULL, maj TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_rt_traces_demande ON rt_traces (demande, maj)"
];
const RT_SQL_CONNUS = "SELECT chemin, sha, etat, essais, pris, supprime FROM rt_fichiers WHERE chemin IN (SELECT value FROM json_each(?1))";
// Prise atomique : nouveau fichier, ou fichier en cours dont le bail est échu. Aucune ligne rendue : déjà pris ou terminé.
const RT_SQL_PRENDRE = "INSERT INTO rt_fichiers (chemin, sha, type, etat, etapes, essais, pris, recu, maj) VALUES (?1, ?2, ?3, 'en_cours', '{}', 1, ?4, ?4, ?4) " +
  "ON CONFLICT(chemin, sha) DO UPDATE SET essais = rt_fichiers.essais + 1, pris = excluded.pris, maj = excluded.maj " +
  "WHERE rt_fichiers.etat = 'en_cours' AND (rt_fichiers.pris IS NULL OR rt_fichiers.pris < ?5) RETURNING etapes, essais";
const RT_SQL_ETAPES = "UPDATE rt_fichiers SET etapes = ?3, maj = ?4 WHERE chemin = ?1 AND sha = ?2";
const RT_SQL_FIN = "UPDATE rt_fichiers SET etat = ?3, detail = ?4, pris = NULL, maj = ?5 WHERE chemin = ?1 AND sha = ?2";
// Erreur passagère : le bail est gardé (nouvel essai dans RT_BAIL_MIN minutes) ; les fichiers suivants passent d'ici là.
const RT_SQL_ECHEC = "UPDATE rt_fichiers SET detail = ?3, maj = ?4 WHERE chemin = ?1 AND sha = ?2 AND etat = 'en_cours'";
const RT_SQL_SUPPRIME = "UPDATE rt_fichiers SET supprime = 1, maj = ?3 WHERE chemin = ?1 AND sha = ?2";
const RT_SQL_TRACE = "INSERT INTO rt_traces (id, type, demande, site_id, service, mois, donnees, etat, cree, maj) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9) " +
  "ON CONFLICT(id) DO UPDATE SET donnees = excluded.donnees, etat = excluded.etat, maj = excluded.maj";
const RT_SQL_TRACE_NOUVELLE = "INSERT INTO rt_traces (id, type, demande, site_id, service, mois, donnees, etat, cree, maj) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9) ON CONFLICT(id) DO NOTHING";
const RT_SQL_TRACE_ETAT = "UPDATE rt_traces SET etat = ?2, maj = ?3 WHERE id = ?1";
const RT_SQL_TRACES_DEMANDE = "SELECT id, type, service, mois, donnees, etat, cree, maj FROM rt_traces WHERE demande = ?1 ORDER BY maj DESC LIMIT 40";
const RT_SQL_SORTIE = "INSERT INTO sortie (chemin, contenu, message, cree) VALUES (?1, ?2, ?3, ?4)";       // la même file que depart.js
// Feu vert de la mise en ligne : site approuvé et solde payé. L'insertion et le changement d'état partent dans le même lot.
const RT_SQL_FEU_VERT = "SELECT t.id, t.demande, t.donnees FROM rt_traces t WHERE t.type = 'approbation' AND t.etat = 'attente_solde' " +
  "AND EXISTS (SELECT 1 FROM factures f WHERE f.demande = t.demande AND f.type = 'solde' AND f.statut = 'paid') ORDER BY t.cree LIMIT 5";
const RT_SQL_SORTIE_SI = "INSERT INTO sortie (chemin, contenu, message, cree) SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM rt_traces WHERE id = ?5 AND etat = 'attente_solde')";
const RT_SQL_FEU_VERT_FAIT = "UPDATE rt_traces SET etat = 'feu_vert', maj = ?2 WHERE id = ?1 AND etat = 'attente_solde'";
// Mise en ligne faite : feu vert (approbation), trace « en_ligne » déjà là, fiche du site et échéance connue, en une requête.
// Factures (comme facturesDe d'index.js : ordre de création) dans la même requête : une sous-requête de moins.
const RT_SQL_EN_LIGNE_ETAT = "SELECT (SELECT etat FROM rt_traces WHERE id = 'approbation|' || ?1) AS approbation, (SELECT donnees FROM rt_traces WHERE id = 'en_ligne|' || ?1) AS en_ligne, " +
  "(SELECT domaines FROM sites WHERE id = ?2) AS domaines, (SELECT domaine_expire FROM surveillance WHERE site_id = ?2) AS domaine_expire, " +
  "(SELECT json_group_array(json_object('id', id, 'type', type, 'statut', statut, 'montant', montant, 'client', client)) FROM (SELECT id, type, statut, montant, client FROM factures WHERE demande = ?1 ORDER BY cree)) AS factures";
// Trace « en_ligne » : données remplacées par un nouveau retour ; l'état (courriel au client, une seule fois) et la date de création restent.
const RT_SQL_TRACE_DONNEES = "INSERT INTO rt_traces (id, type, demande, site_id, service, mois, donnees, etat, cree, maj) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9) " +
  "ON CONFLICT(id) DO UPDATE SET donnees = excluded.donnees, maj = excluded.maj";
/** Sites mis en ligne (liste de /admin, index.js) : rtEnLigneParDemande(results). */
export const RT_SQL_EN_LIGNE_TOUS = "SELECT demande, donnees, etat, cree, maj FROM rt_traces WHERE type = 'en_ligne'";
const RT_SQL_DEMANDE_COURTE = "SELECT id, entreprise, nom, contact, statut FROM demandes WHERE id = ?1";
// Mêmes requêtes que modif.js (demandes de modifications du forfait Tranquillité).
const RT_SQL_MODIF = "SELECT d.id, d.site_id, d.jour, d.n, d.recue, d.statut, d.urgence, d.page, d.description, d.minutes, d.note, d.ferme, s.nom, s.courriel, s.domaines " +
  "FROM modif_demandes d LEFT JOIN sites s ON s.id = d.site_id WHERE d.id = ?1";
const RT_SQL_MODIF_STATUT = "UPDATE modif_demandes SET statut = ?1, minutes = minutes + ?2, note = ?3, maj = ?4, ferme = ?5 WHERE id = ?6";
const RT_SQL_MODIF_TEMPS = "INSERT INTO modif_temps (site_id, mois, minutes) VALUES (?1, ?2, ?3) ON CONFLICT(site_id, mois) DO UPDATE SET minutes = modif_temps.minutes + excluded.minutes";
const RT_SQL_MODIF_MINUTES = "SELECT minutes FROM modif_temps WHERE site_id = ?1 AND mois = ?2";
const RT_SQL_AJUSTEMENTS = "INSERT INTO ajustements (demande, lignes, maj) VALUES (?1, ?2, ?3) ON CONFLICT(demande) DO UPDATE SET lignes = excluded.lignes, maj = excluded.maj";
const RT_SQL_PURGE = [
  "DELETE FROM rt_fichiers WHERE maj < ?1",
  "DELETE FROM rt_traces WHERE maj < ?1",
  "DELETE FROM sortie WHERE (chemin LIKE 'retours/rejets/%' OR chemin LIKE 'clients/%/approbation.json' OR chemin LIKE 'clients/%/mise_en_ligne.json') AND (pousse = 1 OR cree < ?1)"
];

/* ------------------------------------------------------------------ outils */
/** Plusieurs écritures en un seul aller-retour (D1 batch : tout ou rien). */
async function rtLot(env, q) {
  q = q.filter(Boolean);
  if (!q.length) return [];
  if (typeof env.DB.batch === "function") return env.DB.batch(q);
  const out = []; for (const x of q) out.push(await x.run()); return out;
}
export async function rtTables(env) { await rtLot(env, RT_SQL_TABLES.map(s => env.DB.prepare(s))); }
const rtEsc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const rtJson = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const rtEntier = (v, defaut, min, max) => { const x = Number(v); return v != null && v !== "" && Number.isInteger(x) && x >= min && x <= max ? x : defaut; };
const rtLire = s => { try { const x = JSON.parse(s || "{}"); return x && typeof x === "object" ? x : {}; } catch { return {}; } };
const rtPrenom = nom => String(nom || "").trim().split(/\s+/)[0] || "";
const rtNotifier = env => env.NOTIFIER || "info@lmsdigital.ca";
const rtPaye = fs => fs.some(f => (f.type === "depot" || f.type === "complet") && f.statut === "paid");
const rtProjetSite = d => !!(d && d.donnees && d.donnees.depart && d.donnees.depart !== "marque");
let rtF = null;
const rtFormats = () => rtF || (rtF = {
  mois: new Intl.DateTimeFormat("fr-CA", { month: "long", year: "numeric", timeZone: "UTC" }),
  date: new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeZone: "America/Toronto" })
});
const rtNomMois = mois => { const [y, m] = mois.split("-").map(Number); return rtFormats().mois.format(Date.UTC(y, m - 1, 15)); };
const rtDate = iso => rtFormats().date.format(new Date(iso));

/** Texte propre : fins de ligne normalisées, caractères de contrôle retirés (sauf saut de ligne et tabulation), espaces aux bouts. */
const rtTexte = v => String(v).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
/** Adresse https, sans identifiants, 500 caractères au plus ; "" sinon. */
function rtUrl(v) {
  if (typeof v !== "string" || !v || v.length > 500) return "";
  try { const u = new URL(v); return u.protocol === "https:" && !u.username && !u.password && /\./.test(u.hostname) ? u.href : ""; } catch { return ""; }
}

/* ------------------------------------------------------------------ validation stricte */
/** Clés permises et obligatoires ; ajoute les erreurs. */
function rtCles(o, permises, requises, erreurs, ou = "") {
  for (const k of Object.keys(o)) if (!permises.includes(k)) erreurs.push(`${ou}champ inconnu « ${k} »`);
  for (const k of requises) if (o[k] === undefined || o[k] === null) erreurs.push(`${ou}champ obligatoire « ${k} » manquant`);
}
function rtChaine(v, nom, min, max, erreurs) {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") { erreurs.push(`« ${nom} » doit être du texte`); return null; }
  const t = rtTexte(v);
  if (t.length < min) erreurs.push(`« ${nom} » trop court (${min} caractères au moins)`);
  else if (t.length > max) erreurs.push(`« ${nom} » trop long (${max} caractères au plus)`);
  return t;
}

/** Échéance d'un domaine : AAAA-MM-JJ, une vraie date, après aujourd'hui (heure du Québec) et dans 10 ans au plus. */
function rtEcheance(x, maintenant, erreurs) {
  const m = typeof x === "string" ? RT_JOUR.exec(x) : null;
  if (!m || new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toISOString().slice(0, 10) !== x) { erreurs.push("« domaine_expire_le » : date AAAA-MM-JJ (expiration lue chez le registraire : Cloudflare ou RDAP)"); return; }
  const auj = svJour(maintenant), max = String(+auj.slice(0, 4) + RT_ECHEANCE_ANS) + auj.slice(4);
  if (x <= auj) erreurs.push(`« domaine_expire_le » : ${x} n'est pas dans le futur ; relis la date chez le registraire`);
  else if (x > max) erreurs.push(`« domaine_expire_le » : plus de ${RT_ECHEANCE_ANS} ans d'avance ; relis la date chez le registraire`);
}

/**
 * Valide un retour déjà lu (objet JSON) d'après son type. cat : catalogue ; nom : nom du fichier (le type et l'identifiant
 * qu'il annonce doivent concorder). Rend { v } (valeurs propres) ou { erreurs: [...] }.
 */
export function rtValider(o, cat, nom = "", maintenant = new Date()) {
  const erreurs = [];
  if (!o || typeof o !== "object" || Array.isArray(o)) return { erreurs: ["le fichier doit contenir un objet JSON"] };
  const m = RT_NOM.exec(nom);
  if (!m) erreurs.push("nom de fichier invalide : <AAAA-MM-JJ>-<type>-<id>.json (type : " + RT_TYPES.join(", ") + ")");
  if (!RT_TYPES.includes(o.type)) return { erreurs: [...erreurs, "« type » doit valoir " + RT_TYPES.join(", ")] };
  if (m && m[2] !== o.type) erreurs.push(`le nom annonce « ${m[2]} » mais le fichier est de type « ${o.type} »`);
  const v = { type: o.type };
  let ident = "";
  if (o.type === "modif_statut") {
    rtCles(o, ["type", "id", "statut", "minutes", "note"], ["id", "statut"], erreurs);
    if (typeof o.id !== "string" || !RT_MODIF_ID.test(o.id)) erreurs.push("« id » : demande de modification de la forme « site/AAAA-MM-JJ-n »");
    if (!Object.prototype.hasOwnProperty.call(MODIF_STATUTS, o.statut)) erreurs.push("« statut » : " + Object.keys(MODIF_STATUTS).join(", "));
    const min = o.minutes === undefined ? 0 : o.minutes;
    if (!Number.isInteger(min) || min < 0 || min > MODIF_MAX_MINUTES_APPEL) erreurs.push(`« minutes » : nombre entier de 0 à ${MODIF_MAX_MINUTES_APPEL}`);
    Object.assign(v, { id: o.id, statut: o.statut, minutes: min, note: rtChaine(o.note, "note", 1, MODIF_MAX_NOTE, erreurs) });
    ident = String(o.id || "").replace("/", "_");
  } else if (o.type === "etude_soumission") {
    rtCles(o, ["type", "demande", "lignes", "message"], ["demande", "lignes"], erreurs);
    if (typeof o.demande !== "string" || !RT_DEMANDE.test(o.demande)) erreurs.push("« demande » : code LMS-AAMMJJ-XXXX");
    const connus = new Set(articles(cat).map(a => a.cle));
    const r = { gamme: [], options: [], mise_en_ligne: [], forfaits: [], sur_mesure: [] }, vus = new Set();
    if (!Array.isArray(o.lignes) || !o.lignes.length || o.lignes.length > RT_MAX_LIGNES) erreurs.push(`« lignes » : liste de 1 à ${RT_MAX_LIGNES} lignes`);
    else o.lignes.forEach((l, i) => {
      const ou = `ligne ${i + 1} : `;
      if (!l || typeof l !== "object" || Array.isArray(l)) { erreurs.push(ou + "objet attendu"); return; }
      if (l.article !== undefined) {
        rtCles(l, ["article"], ["article"], erreurs, ou);
        const a = typeof l.article === "string" ? l.article : "";
        if (/^marque_/.test(a)) erreurs.push(ou + "la marque de la demande est reprise telle quelle : ne la mets pas dans les lignes");
        else if (!connus.has(a)) erreurs.push(ou + `article inconnu du catalogue « ${String(l.article).slice(0, 60)} » (ex. gamme_essentiel, opt_page, mel_legale, forfait_hebergement)`);
        else if (vus.has(a)) erreurs.push(ou + `article en double « ${a} » (une ligne sur mesure pour une quantité)`);
        else { vus.add(a); const [, pre, id] = a.match(/^(gamme|opt|mel|forfait)_(.+)$/); r[{ gamme: "gamme", opt: "options", mel: "mise_en_ligne", forfait: "forfaits" }[pre]].push(id); }
        return;
      }
      rtCles(l, ["description", "montant"], ["description", "montant"], erreurs, ou);
      const desc = rtChaine(l.description, "description", 3, 120, erreurs);
      const mt = l.montant;
      if (typeof mt !== "number" || !isFinite(mt) || mt === 0 || Math.abs(mt) > 100000 || Math.abs(mt * 100 - Math.round(mt * 100)) > 1e-6) erreurs.push(ou + "« montant » : nombre en dollars avant taxes, non nul, 2 décimales au plus, ± 100 000 $");
      else if (desc) r.sur_mesure.push({ nom: desc, montant: Math.round(mt * 100) / 100 });
    });
    if (Array.isArray(o.lignes) && o.lignes.length) {
      // Sans gamme : seulement un site actuel déménagé tel quel (« J'ai déjà un site ») : une mise en ligne, vérifiée avec la demande.
      if (r.gamme.length > 1 || (!r.gamme.length && !r.mise_en_ligne.length)) erreurs.push("il faut exactement une gamme (article gamme_…) ; sans gamme, seulement pour un site actuel déménagé tel quel : une mise en ligne (mel_…) et un forfait qui l'héberge");
      if (r.mise_en_ligne.length > 1) erreurs.push("une seule mise en ligne (article mel_…)");
      if (r.sur_mesure.length > 10) erreurs.push("10 lignes sur mesure au plus");
    }
    Object.assign(v, { demande: o.demande, gamme: r.gamme[0], options: r.options, mise_en_ligne: r.mise_en_ligne[0] || null, forfaits: r.forfaits, sur_mesure: r.sur_mesure,
      message: rtChaine(o.message, "message", 1, RT_MAX_TEXTE, erreurs) });
    ident = String(o.demande || "");
  } else if (o.type === "site_pret") {
    rtCles(o, ["type", "demande", "apercu", "ronde", "message"], ["demande", "apercu"], erreurs);
    if (typeof o.demande !== "string" || !RT_DEMANDE.test(o.demande)) erreurs.push("« demande » : code LMS-AAMMJJ-XXXX");
    const u = rtUrl(o.apercu), pre = APERCU + "/" + idSiteDe(o.demande || "") + "/";
    if (!u || !u.startsWith(pre)) erreurs.push(`« apercu » : adresse https qui commence par ${APERCU}/<id du site>/ (ici ${pre})`);
    const ronde = o.ronde === undefined ? 0 : o.ronde;
    if (!Number.isInteger(ronde) || ronde < 0 || ronde > 10) erreurs.push("« ronde » : 0 pour le premier aperçu, sinon le numéro de la série de corrections faite (1 à 10)");
    Object.assign(v, { demande: o.demande, apercu: u, ronde, message: rtChaine(o.message, "message", 1, RT_MAX_TEXTE, erreurs) });
    ident = String(o.demande || "");
  } else if (o.type === "mise_en_ligne_faite") {
    rtCles(o, ["type", "demande", "url", "domaine", "domaine_expire_le", "message"], ["demande", "url", "domaine", "domaine_expire_le"], erreurs);
    if (typeof o.demande !== "string" || !RT_DEMANDE.test(o.demande)) erreurs.push("« demande » : code LMS-AAMMJJ-XXXX");
    const dom = typeof o.domaine === "string" ? o.domaine : "", domOk = RT_DOMAINE.test(dom) && !/(^|\.)lmsdigital\.ca$/.test(dom) && svDomaineRacine(dom) === dom;
    if (!domOk) erreurs.push("« domaine » : le nom de domaine enregistré du client, en minuscules, sans https://, sans www. ni sous-domaine (ex. toituresgagnon.ca)" + (dom && svDomaineRacine(dom) && svDomaineRacine(dom) !== dom ? ` (ici : ${svDomaineRacine(dom)})` : ""));
    const u = rtUrl(o.url), hote = u ? new URL(u).hostname : "";
    if (!u) erreurs.push("« url » : adresse https complète du site en ligne (ex. https://toituresgagnon.ca/)");
    else if (domOk && hote !== dom && !hote.endsWith("." + dom)) erreurs.push(`« url » : le site en ligne doit être sur le domaine ${dom} (ici ${hote})`);
    rtEcheance(o.domaine_expire_le, maintenant, erreurs);
    Object.assign(v, { demande: o.demande, url: u, domaine: dom, domaine_expire_le: o.domaine_expire_le, message: rtChaine(o.message, "message", 1, RT_MAX_TEXTE, erreurs) });
    ident = String(o.demande || "");
  } else if (o.type === "marque_livree") {
    rtCles(o, ["type", "demande", "etape", "ronde", "fichiers", "message"], ["demande", "etape", "fichiers"], erreurs);
    if (typeof o.demande !== "string" || !RT_DEMANDE.test(o.demande)) erreurs.push("« demande » : code LMS-AAMMJJ-XXXX");
    if (!RT_MARQUE_ETAPES.includes(o.etape)) erreurs.push("« etape » : propositions (premier envoi), corrections (après une série du client) ou finale (fichiers finaux, après son approbation)");
    const ronde = o.ronde === undefined ? (o.etape === "corrections" ? null : 0) : o.ronde;
    if (o.etape === "corrections" ? !(Number.isInteger(ronde) && ronde >= 1 && ronde <= 10) : ronde !== 0) erreurs.push("« ronde » : le numéro de la série de corrections faite (1 à 10) pour corrections ; absente (ou 0) pour propositions et finale");
    const fichiers = [];
    if (!Array.isArray(o.fichiers) || !o.fichiers.length || o.fichiers.length > RT_MARQUE_MAX_FICHIERS) erreurs.push(`« fichiers » : liste de 1 à ${RT_MARQUE_MAX_FICHIERS} noms de fichiers déposés dans clients/<demande>/${RT_MARQUE_DOSSIER}/`);
    else o.fichiers.forEach((x, i) => {
      if (typeof x !== "string" || !RT_MARQUE_FICHIER.test(x)) erreurs.push(`fichier ${i + 1} : nom en minuscules, chiffres, « . », « _ » ou « - », extension svg, png, jpg, pdf ou zip (ex. proposition-1.png, marque-finale.zip)`);
      else if (fichiers.includes(x)) erreurs.push(`fichier ${i + 1} : « ${x} » en double`);
      else fichiers.push(x);
    });
    if (o.etape === "finale" && Array.isArray(o.fichiers) && !o.fichiers.some(x => typeof x === "string" && /\.zip$/.test(x))) erreurs.push("« fichiers » : la livraison finale réunit les fichiers dans un .zip (conditions, art. 7)");
    Object.assign(v, { demande: o.demande, etape: o.etape, ronde, fichiers, message: rtChaine(o.message, "message", 1, RT_MAX_TEXTE, erreurs) });
    ident = String(o.demande || "");
  } else if (o.type === "acces_recu") {
    rtCles(o, ["type", "demande", "plateforme", "statut", "note"], ["demande", "plateforme", "statut"], erreurs);
    if (typeof o.demande !== "string" || !RT_DEMANDE.test(o.demande)) erreurs.push("« demande » : code LMS-AAMMJJ-XXXX");
    if (!ACC_TYPES.includes(o.plateforme)) erreurs.push("« plateforme » : " + ACC_TYPES.join(" ou ") + " (comme /admin › Accès aux comptes)");
    if (!Object.prototype.hasOwnProperty.call(RT_ACCES_ETATS, o.statut)) erreurs.push("« statut » : recu (invitation acceptée avec le compte de LMS) ou refuse (invitation introuvable ou refusée : le client la refait)");
    Object.assign(v, { demande: o.demande, plateforme: o.plateforme, statut: o.statut, note: rtChaine(o.note, "note", 1, RT_MAX_TEXTE, erreurs) });
    ident = String(o.demande || "");
  } else {
    rtCles(o, ["type", "demande", "site", "service", "mois", "resume", "liens"], ["service", "mois", "resume"], erreurs);
    if ((o.demande === undefined) === (o.site === undefined)) erreurs.push("indique « demande » (code LMS-…) ou « site » (id de la fiche), un seul des deux");
    if (o.demande !== undefined && (typeof o.demande !== "string" || !RT_DEMANDE.test(o.demande))) erreurs.push("« demande » : code LMS-AAMMJJ-XXXX");
    if (o.site !== undefined && (typeof o.site !== "string" || !ID_SITE.test(o.site))) erreurs.push("« site » : id de la fiche du site (minuscules, chiffres, traits d'union)");
    if (!cat.forfaits.some(f => f.id === o.service)) erreurs.push("« service » : forfait mensuel du catalogue (" + cat.forfaits.map(f => f.id).join(", ") + ")");
    const mm = typeof o.mois === "string" ? RT_MOIS.exec(o.mois) : null;
    const courant = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit" }).format(maintenant).slice(0, 7);
    if (!mm) erreurs.push("« mois » : AAAA-MM");
    else if (o.mois > courant) erreurs.push("« mois » : un mois futur n'est pas encore livré");
    const liens = [];
    if (o.liens !== undefined) {
      if (!Array.isArray(o.liens) || o.liens.length > 10) erreurs.push("« liens » : liste de 10 liens au plus");
      else o.liens.forEach((l, i) => {
        const ou = `lien ${i + 1} : `;
        if (!l || typeof l !== "object" || Array.isArray(l)) { erreurs.push(ou + "objet { titre, url } attendu"); return; }
        rtCles(l, ["titre", "url"], ["titre", "url"], erreurs, ou);
        const titre = rtChaine(l.titre, "titre", 1, 120, erreurs), url = rtUrl(l.url);
        if (!url) erreurs.push(ou + "« url » : adresse https complète");
        else if (titre) liens.push({ titre, url });
      });
    }
    Object.assign(v, { demande: o.demande || null, site: o.site || null, service: o.service, mois: o.mois, liens, resume: rtChaine(o.resume, "resume", 10, RT_MAX_TEXTE, erreurs) });
    ident = String(o.demande || o.site || "");
  }
  if (m && ident && m[3] !== ident && !m[3].startsWith(ident + "-") && !m[3].startsWith(ident + "_")) erreurs.push(`l'identifiant du nom (« ${m[3]} ») doit commencer par « ${ident} »`);
  return erreurs.length ? { erreurs } : { v };
}

/* ------------------------------------------------------------------ GitHub */
function rtGh(env, methode, chemin, { corps, brut } = {}) {
  const h = { "Authorization": "Bearer " + String(env.GITHUB_TOKEN).trim(), "Accept": brut ? "application/vnd.github.raw+json" : "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "lms-demandes" };
  if (corps) h["Content-Type"] = "application/json";
  return fetch(`https://api.github.com/repos/${env.GITHUB_DEPOT}/${chemin}`, { method: methode, headers: h, body: corps ? JSON.stringify(corps) : undefined });
}
const rtCheminGh = nom => "contents/" + RT_DOSSIER + "/" + encodeURIComponent(nom);
/** Supprime un fichier traité du dépôt. Déjà parti (404) ou remplacé depuis (409, 422 : nouvelle version, traitée à part) : rien à faire. */
async function rtSupprimer(env, nom, sha) {
  const r = await rtGh(env, "DELETE", rtCheminGh(nom), { corps: { message: "Retour traité · " + nom, sha } });
  if (r.body) try { await r.body.cancel(); } catch { /* déjà lu */ }
  return r.ok || r.status === 404 || r.status === 409 || r.status === 422;
}

/* ------------------------------------------------------------------ courriels */
/** Envoi par le plafond commun (envois.js). « envoye », « en_file » (plafond : part demain), « pas_active » (sans ZEPTO_TOKEN),
 *  « echec » (refus définitif) ; une erreur passagère lève une exception : le fichier sera repris au prochain passage. */
async function rtCourriel(env, o, msg) {
  const r = await o.envoyerCourriel(env, msg);
  if (r && r.ok) return "envoye";
  if (r && r.differe) return "en_file";
  if (r && r.saute) return "pas_active";
  if (r && !r.plafond && r.status >= 400 && r.status < 500) return "echec";
  throw new Error("courriel non parti (" + ((r && r.status) || "?") + (r && r.detail ? " " + r.detail : "") + ")");
}
const rtParti = c => c === "envoye" || c === "en_file";
/** Le client n'a pas reçu le courriel (contact par téléphone, courriels non branchés, refus) : LMS reçoit de quoi le joindre. */
function rtAvisNonParti(env, o, d, courriel, objet, corps) {
  return o.envoyerCourriel(env, { priorite: "bas", a: rtNotifier(env), nom: "LMS Digital", objet: `À transmettre au client · ${objet}`,
    corps: [`Le courriel au client n'est pas parti (${courriel === "sans_courriel" ? "son contact n'est pas un courriel" : courriel === "pas_active" ? "courriels pas encore branchés" : "refusé par ZeptoMail"}).`,
      d ? `Client : ${d.nom || "—"} (${d.entreprise || "—"}) · ${d.contact || "—"}` : "", "", "---- Message prévu ----", corps].join("\n") }).catch(() => {});
}

/* ------------------------------------------------------------------ application des retours */
/** modif_statut : comme POST /admin/modif-statut ; minutes ajoutées une seule fois, un seul courriel par changement de statut. */
async function rtModif(env, o, v, f) {
  const d = await env.DB.prepare(RT_SQL_MODIF).bind(v.id).first();
  if (!d) return { rejet: [`demande de modification introuvable : ${v.id}`] };
  if (!f.etapes.maj) {
    const maintenant = new Date(), quand = maintenant.toISOString(), mois = modifMois(maintenant);
    const note = v.note != null ? v.note : d.note, ferme = RT_FERMES.includes(v.statut) ? d.ferme || quand : null;
    await rtLot(env, [env.DB.prepare(RT_SQL_MODIF_STATUT).bind(v.statut, v.minutes, note, quand, ferme, d.id),
      v.minutes ? env.DB.prepare(RT_SQL_MODIF_TEMPS).bind(d.site_id, mois, v.minutes) : null,
      f.noter({ maj: { avant: d.statut, total: (Number(d.minutes) || 0) + v.minutes, note, mois } })]);
  }
  const m = f.etapes.maj;
  if (f.etapes.courriel === undefined) {
    let courriel = "aucun";
    if (RT_FERMES.includes(v.statut) && m.avant !== v.statut) {
      if (!d.nom || !RT_COURRIEL.test(d.courriel || "")) courriel = "sans_courriel";
      else {
        const t = await env.DB.prepare(RT_SQL_MODIF_MINUTES).bind(d.site_id, m.mois).first();
        const c = modifCourrielSuivi(d, v.statut, m.note, m.total, t ? Number(t.minutes) || 0 : 0);
        courriel = await rtCourriel(env, o, { a: d.courriel, nom: d.nom, objet: c.objet, corps: c.corps, priorite: "normal" });
      }
    }
    await f.noter({ courriel }).run();
  }
  return { resume: `${v.id} : ${v.statut}, ${v.minutes} min ajoutées, courriel ${f.etapes.courriel}` };
}

/** Insère le mot de l'étude avant la liste des étapes du courriel de soumission (à la fin si le texte change un jour). */
function rtAvecMessage(corps, message) {
  if (!message) return corps;
  const bloc = "\n\nNotre étude :\n" + message, i = corps.indexOf("\n\nLes étapes");
  return i > 0 ? corps.slice(0, i) + bloc + corps.slice(i) : corps + bloc;
}

/** etude_soumission : lignes du catalogue (prix du catalogue) + lignes sur mesure (ajustements), soumission créée et envoyée. */
async function rtEtude(env, o, v, f) {
  const cat = o.catalogue;
  let d = await o.lireDemande(env, v.demande);
  if (!d) return { rejet: [`demande introuvable : ${v.demande}`] };
  if (!rtProjetSite(d)) return { rejet: ["cette demande n'est pas un projet de site : pas de soumission sur étude"] };
  if (!v.gamme && d.donnees.depart !== "existant") return { rejet: ["il faut exactement une gamme (article gamme_…) : sans gamme, seulement pour un site actuel (« J'ai déjà un site ») déménagé tel quel"] };
  if (!f.etapes.maj) {
    if (d.statut === "client" || d.statut === "fermee") return { rejet: [`la demande est « ${d.statut} » : sa soumission ne peut plus changer`] };
    const fs = await o.facturesDe(env, d.id);
    if (fs.some(x => x.type !== "abonnement" && x.type !== "mensuel" && x.statut !== "void")) return { rejet: ["une facture existe déjà pour cette demande : le prix ne peut plus changer"] };
    if (await env.DB.prepare("SELECT statut FROM soumissions WHERE demande = ?1 AND statut = 'acceptee' LIMIT 1").bind(d.id).first()) return { rejet: ["la soumission est déjà acceptée par le client : le prix ne peut plus changer"] };
    const p = d.donnees, donnees = { ...p, gamme: v.gamme, options: v.options, forfaits_mensuels: v.forfaits,
      panier_client: p.panier_client || { gamme: p.gamme ?? null, options: p.options || [], mise_en_ligne: p.mise_en_ligne ?? null, forfaits_mensuels: p.forfaits_mensuels || [] } };
    if (v.mise_en_ligne) donnees.mise_en_ligne = v.mise_en_ligne; else delete donnees.mise_en_ligne;
    let calc;
    try { calc = lignesProjet(cat, donnees, { prixRegulier: !enSolde(cat, d.recu), ajustements: v.sur_mesure }); } catch (e) { return { rejet: [String(e && e.message || e)] }; }
    const cles = calc.lignes.map(l => l.cle), double = cles.find((c, i) => cles.indexOf(c) !== i);
    if (double) return { rejet: [`ligne en double dans la soumission : ${double} (déjà dans la demande comme forfait de marque)`] };
    if (!(calc.total > 0)) return { rejet: ["le total avant taxes doit être positif"] };
    const quand = new Date().toISOString();
    await rtLot(env, [env.DB.prepare("UPDATE demandes SET donnees = ?1 WHERE id = ?2").bind(JSON.stringify(donnees), d.id),
      v.sur_mesure.length ? env.DB.prepare(RT_SQL_AJUSTEMENTS).bind(d.id, JSON.stringify(v.sur_mesure), quand) : env.DB.prepare("DELETE FROM ajustements WHERE demande = ?1").bind(d.id),
      f.noter({ maj: { total: calc.total } })]);
    d = { ...d, donnees, ajustements: v.sur_mesure };
  }
  const avant = new Set((d.figes || []).map(r => r.cle));             // soumission déjà émise (et figée) avant cette étude ?
  const so = await o.assurerSoumission(env, d), url = RT_ORIGINE + "/s/" + so.jeton;
  if (so.statut !== "acceptee" && avant.has(fgCle(d.id, so.cree))) await fgRefiger(env, cat, d, so);   // étude revue avant l'acceptation : prix refigés (figer.js)
  const c = chiffrer(cat, d);
  if (f.etapes.courriel === undefined) {
    const m = paCourrielSoumission(cat, d, url, so, c, "etude"), corps = rtAvecMessage(m.corps, v.message) + paPied(o.courriels, d.id);
    const courriel = RT_COURRIEL.test(d.contact || "") ? await rtCourriel(env, o, { a: d.contact, nom: d.nom, objet: m.objet, corps, priorite: "critique" }) : "sans_courriel";
    await f.noter({ courriel }).run();
  }
  if (!f.etapes.copie) {                                                           // copie à LMS : jamais bloquante, notée avec la fin du fichier
    const courriel = f.etapes.courriel;
    await o.envoyerCourriel(env, { priorite: "bas", a: rtNotifier(env), nom: "LMS Digital", objet: `Soumission après étude · ${d.id} · ${d.entreprise}`, corps: [
      `La production a terminé l'étude de la demande ${d.id} : la soumission est prête.`,
      rtParti(courriel) ? `Envoyée au client (${d.contact})${courriel === "en_file" ? " : plafond des courriels atteint, elle part demain" : ""}.` : `NON envoyée au client (${courriel}) : transmets-lui ce lien toi-même (${d.contact || "contact inconnu"}).`, "",
      ...c.lignes.map(l => `- ${l.nom} : ${enDollars(l.cents)}`), `Total : ${enDollars(c.total)} taxes incluses · dépôt : ${enDollars(c.premier)}`, "",
      `Soumission : ${url}`, v.message ? "\nMot au client :\n" + v.message : ""].join("\n") }).catch(() => {});
  }
  return { resume: `soumission ${url} · ${enDollars(c.total)} taxes incluses · courriel ${f.etapes.courriel}` };
}

/** Rondes de corrections et solde à payer, en cents (0 si payé ou sans solde ; null si incalculable). Calculé comme la facture
 *  Stripe du solde (part « solde » de chaque ligne, taxes arrondies ligne par ligne) : le montant annoncé est celui facturé, au cent près. */
function rtSuite(cat, d, fs, ronde) {
  const g = cat.gammes.find(x => x.id === (d.donnees || {}).gamme);
  const reste = g ? Math.max(0, Number(g.corrections) - ronde) : null;
  const sf = fs.find(x => x.type === "solde" && x.statut !== "void");
  let solde = 0;
  if (!(sf && sf.statut === "paid")) {
    try {
      const c = chiffrer(cat, d), parts = c.type === "depot" ? c.lignes.map(l => part(l.montant, "solde")) : [];
      solde = parts.reduce((a, b) => a + b, 0) + taxes(cat, d.region, parts).reduce((t, x) => t + x.montant, 0);
    } catch { solde = null; }
  }
  return { reste, solde, soldeF: sf || null };
}
export function rtCourrielApercu(cat, d, v, fs, lien) {
  const { reste, solde } = rtSuite(cat, d, fs, v.ronde);
  const corr = reste == null ? "- Des changements ? Répondez simplement à ce courriel avec votre liste, en une seule fois."
    : reste > 0 ? `- Des changements ? Répondez simplement à ce courriel avec votre liste, en une seule fois : c'est une série de corrections (il vous en reste ${reste} incluse${reste > 1 ? "s" : ""}).`
      : "- Des changements ? Répondez à ce courriel avec votre liste : vos séries de corrections incluses sont utilisées, nous vous proposons un prix avant tout travail (rien sans votre accord).";
  return {
    objet: v.ronde ? `Vos corrections sont faites : votre site à jour · ${d.entreprise}` : `L'aperçu de votre site est prêt · ${d.entreprise}`,
    corps: [
      `Bonjour ${rtPrenom(d.nom)},`, "",
      v.ronde ? `Vos corrections (série ${v.ronde}) sont faites : voici le site de ${d.entreprise} à jour.` : `Bonne nouvelle : l'aperçu du site de ${d.entreprise} est prêt.`,
      v.apercu, "",
      ...(v.message ? ["Un mot de notre équipe :", v.message, ""] : []),
      "Prochaine étape :", corr,
      lien ? `- Tout vous convient ? Approuvez votre site ici : ${lien}` : "- Tout vous convient ? Répondez « J'approuve » à ce courriel.",
      solde > 0 ? `  Ensuite, vous payez le solde (${enDollars(solde)} taxes incluses) par carte, sur la page sécurisée de Stripe, et nous mettons votre site en ligne.` : "  Ensuite, nous mettons votre site en ligne.", "",
      "L'aperçu n'est pas encore public : il sert seulement à vérifier votre site avant sa mise en ligne.", "",
      "Une question ? Répondez à ce courriel ou appelez-nous au 819 921-2085.", "", ...RT_SIGNATURE
    ].join("\n")
  };
}

/** site_pret : trace de l'aperçu (page de suivi), courriel au client avec le lien d'approbation et le solde à venir. */
async function rtSitePret(env, o, v, f) {
  const cat = o.catalogue, d = await o.lireDemande(env, v.demande);
  if (!d) return { rejet: [`demande introuvable : ${v.demande}`] };
  if (!rtProjetSite(d)) return { rejet: ["cette demande n'est pas un projet de site"] };
  if (d.statut === "fermee") return { rejet: ["la demande est fermée"] };
  const idt = "apercu|" + d.id + "|" + v.ronde, quand = new Date().toISOString();
  if (!f.etapes.maj) await rtLot(env, [env.DB.prepare(RT_SQL_TRACE).bind(idt, "apercu", d.id, idSiteDe(d.id), null, null, JSON.stringify({ apercu: v.apercu, ronde: v.ronde, message: v.message || null }), null, quand), f.noter({ maj: true })]);
  if (f.etapes.courriel === undefined) {
    const fs = await o.facturesDe(env, d.id);
    const so = await env.DB.prepare("SELECT jeton FROM soumissions WHERE demande = ?1 ORDER BY cree DESC LIMIT 1").bind(d.id).first();
    const m = rtCourrielApercu(cat, d, v, fs, so ? RT_ORIGINE + "/s/" + so.jeton + "/suivi" : "");
    const courriel = RT_COURRIEL.test(d.contact || "") ? await rtCourriel(env, o, { a: d.contact, nom: d.nom, objet: m.objet, corps: m.corps + paPied(o.courriels, d.id), priorite: "normal" }) : "sans_courriel";
    await rtLot(env, [env.DB.prepare(RT_SQL_TRACE_ETAT).bind(idt, courriel, quand), f.noter({ courriel })]);
    if (!rtParti(courriel)) await rtAvisNonParti(env, o, d, courriel, m.objet, m.corps);
  }
  return { resume: `aperçu ${v.ronde ? "après la série " + v.ronde : "initial"} · courriel ${f.etapes.courriel}` };
}

/** livraison_mensuelle : trace (une par client, service et mois ; une nouvelle livraison du même mois la remplace) et courriel. */
async function rtLivraison(env, o, v, f) {
  const cat = o.catalogue, forfait = cat.forfaits.find(x => x.id === v.service);
  let dest;
  if (v.demande) {
    const d = await o.lireDemande(env, v.demande);
    if (!d) return { rejet: [`demande introuvable : ${v.demande}`] };
    let a = RT_COURRIEL.test(d.contact || "") ? d.contact : "";
    if (!a) { const s = await env.DB.prepare("SELECT id, nom, courriel FROM sites WHERE id = ?1").bind(idSiteDe(d.id)).first(); a = s && RT_COURRIEL.test(s.courriel || "") ? s.courriel : ""; }
    const so = await env.DB.prepare("SELECT jeton FROM soumissions WHERE demande = ?1 ORDER BY cree DESC LIMIT 1").bind(d.id).first();
    dest = { a, nom: d.nom, prenom: rtPrenom(d.nom), entreprise: d.entreprise, demande: d.id, site: idSiteDe(d.id), code: d.id, lien: so && rtProjetSite(d) ? RT_ORIGINE + "/s/" + so.jeton + "/suivi" : "", contact: d.contact };
  } else {
    const s = await env.DB.prepare("SELECT id, nom, courriel FROM sites WHERE id = ?1").bind(v.site).first();
    if (!s) return { rejet: [`fiche de site introuvable : ${v.site}`] };
    dest = { a: RT_COURRIEL.test(s.courriel || "") ? s.courriel : "", nom: s.nom, prenom: "", entreprise: s.nom, demande: null, site: s.id, code: s.id, lien: "", contact: s.courriel };
  }
  const idt = `livraison|${dest.demande || dest.site}|${v.service}|${v.mois}`, quand = new Date().toISOString();
  if (!f.etapes.maj) await rtLot(env, [env.DB.prepare(RT_SQL_TRACE).bind(idt, "livraison", dest.demande, dest.site, v.service, v.mois, JSON.stringify({ resume: v.resume, liens: v.liens }), null, quand), f.noter({ maj: true })]);
  if (f.etapes.courriel === undefined) {
    const objet = `Votre forfait ${forfait.nom} · ${rtNomMois(v.mois)} · ${dest.entreprise}`;
    const corps = [`Bonjour${dest.prenom ? " " + dest.prenom : ""},`, "", `Voici ce que nous avons fait en ${rtNomMois(v.mois)} dans votre forfait ${forfait.nom} :`, "", v.resume, "",
      ...(v.liens.length ? ["Liens :", ...v.liens.map(l => `- ${l.titre} : ${l.url}`), ""] : []),
      ...(dest.lien ? ["Toutes vos livraisons sont aussi sur votre page de suivi :", dest.lien, ""] : []),
      "Une question, ou une idée pour le mois prochain ? Répondez simplement à ce courriel.", "", ...RT_SIGNATURE].join("\n");
    const courriel = dest.a ? await rtCourriel(env, o, { a: dest.a, nom: dest.nom, objet, corps: corps + paPied(o.courriels, dest.code), priorite: "normal" }) : "sans_courriel";
    await rtLot(env, [env.DB.prepare(RT_SQL_TRACE_ETAT).bind(idt, courriel, quand), f.noter({ courriel })]);
    if (!rtParti(courriel)) await rtAvisNonParti(env, o, { nom: dest.nom, entreprise: dest.entreprise, contact: dest.contact }, courriel, objet, corps);
  }
  return { resume: `${forfait.nom} ${v.mois} · ${dest.demande || dest.site} · courriel ${f.etapes.courriel}` };
}

/**
 * Feu vert de la mise en ligne, la condition même qui a produit clients/<demande>/mise_en_ligne.json : site approuvé et solde
 * payé (approbation « feu_vert »), ou rien à payer à l'approbation. Seule autre voie : site actuel déménagé tel quel
 * (« J'ai déjà un site »), payé comptant à la commande, sans aperçu ni approbation (commande.json › a_faire). Jamais avec
 * une facture du solde émise et pas payée.
 */
export function rtFeuVertDonne(d, approbation, fs) {
  if (fs.some(f => f.type === "solde" && f.statut !== "paid" && f.statut !== "void")) return false;
  if (approbation === "feu_vert") return true;
  return modeExistant(d && d.donnees) === "demenager" && fs.some(f => f.type === "complet" && f.statut === "paid");
}

/** Sites mis en ligne par demande, pour /admin : { url, domaine, domaine_expire_le, en_ligne_le, courriel }. */
export function rtEnLigneParDemande(results) {
  const o = {};
  for (const t of results || []) { const x = rtLire(t.donnees); o[t.demande] = { url: x.url || null, domaine: x.domaine || null, domaine_expire_le: x.domaine_expire_le || null, en_ligne_le: x.en_ligne_le || t.cree, courriel: t.etat || null }; }
  return o;
}

/** Remplit un modèle de data/courriels.json. Variable sans valeur : sa ligne « - … » est retirée, ou son paragraphe entier. */
function rtModele(m, vars) {
  const plein = k => vars[k] != null && vars[k] !== "";
  const remplir = t => t.replace(/\{([a-z_]+)\}/g, (x, k) => (plein(k) ? String(vars[k]) : x));
  const reste = t => /\{[a-z_]+\}/.test(t);
  const paras = remplir(m.texte).split("\n\n").map(p => p.split("\n").filter(l => !(reste(l) && /^- /.test(l))).join("\n")).filter(p => p && !reste(p));
  return { objet: remplir(m.objet), paras };
}
/** Courriel « site en ligne » au client : modèle site_en_ligne de data/courriels.json, mot de la production après « Ce qui est en place ». */
export function rtCourrielEnLigne(cat, courriels, d, v, forfaits, lienAvis) {
  const m = ((courriels && courriels.modeles) || []).find(x => x.id === "site_en_ligne");
  if (!m) return null;
  let mens = [];
  try { mens = chiffrer(cat, d).mensuels; } catch { /* commande illisible : pas de liste des abonnements */ }
  const f = forfaits && forfaits.etat, demarres = f === "demarres" || f === "deja";
  const abonnements = mens.length ? mens.map(x => `${x.nom} (${enDollars(x.cents)} par mois avant taxes)`).join(", ") + (demarres ? " : la facture arrive chaque mois par courriel" : "") : "";
  const avis = typeof lienAvis === "string" && /^https:\/\/[^\s]+$/.test(lienAvis) ? lienAvis : "";
  const echeance = new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeZone: "UTC" }).format(new Date(v.domaine_expire_le + "T12:00:00Z"));
  const r = rtModele(m, { prenom: rtPrenom(d.nom), domaine: v.domaine, entreprise: d.entreprise, abonnements, lien_avis_google: avis,
    resume_mise_en_ligne: `Nom de domaine ${v.domaine} enregistré jusqu'au ${echeance} : nous vous écrivons avant son renouvellement` });
  if (v.message) { const i = r.paras.findIndex(p => /^Ce qui est en place/.test(p)); r.paras.splice(i >= 0 ? i + 1 : Math.max(0, r.paras.length - 1), 0, "Un mot de notre équipe :\n" + v.message); }
  return { objet: r.objet, corps: r.paras.join("\n\n") };
}

const rtTexteForfaits = (fo, d) => !fo ? "" :
  fo.etat === "demarres" ? `Forfaits mensuels démarrés (abonnement Stripe ${fo.id}, ${enDollars(Math.round((fo.mensuel || 0) * 100))} par mois avant taxes) : rien à faire dans /admin.`
  : fo.etat === "deja" ? `Forfaits mensuels déjà démarrés (${fo.statut}) : rien de changé.`
  : fo.etat === "aucun" ? "Aucun forfait mensuel dans la commande."
  : fo.etat === "stripe_absent" ? `Forfaits mensuels NON démarrés : Stripe n'est pas branché (STRIPE_KEY). Démarre-les dans /admin (« Démarrer les forfaits mensuels » de ${d.id}) dès qu'il l'est.`
  : `Forfaits mensuels NON démarrés : ${fo.detail || "erreur Stripe"}. Corrige, puis /admin › « Démarrer les forfaits mensuels » de ${d.id}.`;

/**
 * mise_en_ligne_faite : site marqué en ligne (trace « en_ligne » : /admin et page de suivi), échéance du domaine inscrite
 * comme dans /admin (surveillance.js : rappels de domaines.js), forfaits mensuels démarrés par la fonction du bouton de /admin
 * (index.js › demarrerForfaits ; jamais deux abonnements), courriel « site en ligne » au client (une seule fois par demande),
 * avis à LMS. Refusé sans feu vert de la mise en ligne, ou si le domaine n'est pas celui de la fiche du site.
 */
async function rtEnLigne(env, o, v, f) {
  const cat = o.catalogue, d = await o.lireDemande(env, v.demande);
  if (!d) return { rejet: [`demande introuvable : ${v.demande}`] };
  if (!rtProjetSite(d)) return { rejet: ["cette demande n'est pas un projet de site"] };
  const site = idSiteDe(d.id), idt = "en_ligne|" + d.id, quand = new Date().toISOString();
  const x = (await env.DB.prepare(RT_SQL_EN_LIGNE_ETAT).bind(d.id, site).first()) || {};
  let fs = []; try { fs = JSON.parse(x.factures || "[]"); } catch { /* illisible : aucune */ }
  if (!Array.isArray(fs)) fs = [];
  if (!f.etapes.maj) {
    if (d.statut === "fermee") return { rejet: ["la demande est fermée : rien n'est mis à jour"] };
    if (!rtFeuVertDonne(d, x.approbation, fs)) return { rejet: [`pas de feu vert de mise en ligne pour ${d.id} : le site doit être approuvé et le solde payé (clients/${d.id}/mise_en_ligne.json). Un site ne se met jamais en ligne sans ce fichier.`] };
    let ds = []; try { ds = JSON.parse(x.domaines || "[]"); } catch { /* fiche abîmée */ }
    const principal = (Array.isArray(ds) ? ds : []).find(z => typeof z === "string" && z && !/(^|\.)lmsdigital\.ca$/.test(z)) || "";
    if (!principal) return { rejet: [`fiche du site ${site} introuvable ou sans domaine : Simon la corrige dans /admin › Sites (PROCEDURES.md de lms-sites, 0.7), puis écris un nouveau retour`] };
    if (svDomaineRacine(principal) !== v.domaine) return { rejet: [`« domaine » ${v.domaine} : la fiche du site ${site} a ${principal} (formulaire, surveillance, rappels de renouvellement). Domaine changé : Simon corrige la fiche dans /admin › Sites (0.7), puis écris un nouveau retour`] };
    const avant = rtLire(x.en_ligne);
    const donnees = { url: v.url, domaine: v.domaine, domaine_expire_le: v.domaine_expire_le, en_ligne_le: avant.en_ligne_le || quand, ...(v.message ? { message: v.message } : {}) };
    await rtLot(env, [env.DB.prepare(RT_SQL_TRACE_DONNEES).bind(idt, "en_ligne", d.id, site, null, null, JSON.stringify(donnees), null, quand),
      ...svSqlEcheance(env, site, v.domaine_expire_le, x.domaine_expire || null, quand),
      f.noter({ maj: { premier: !x.en_ligne, echeance_avant: x.domaine_expire || null } })]);
  }
  if (f.etapes.forfaits === undefined) {
    // Démarrés une seule fois : un abonnement déjà noté (même annulé depuis) est laissé tel quel ; la création passe par le bouton de /admin.
    const ab = fs.find(z => z.type === "abonnement");
    let forfaits;
    if (ab) forfaits = { etat: "deja", statut: ab.statut };
    else {
      try {
        const demarres = a => ({ etat: "demarres", id: a.id, statut: a.statut, mensuel: a.mensuel_avant_taxes });
        const r = await o.demarrerForfaits(env, d, fs, { ensuite: a => [f.noter({ forfaits: demarres(a) })] });   // facture et étape dans le même lot
        if (r.abonnement) { forfaits = null; f.etapes.forfaits = demarres(r.abonnement); } else forfaits = { etat: "deja", statut: r.deja.statut };
      } catch (e) {
        const code = e && e.code, st = Number(e && e.status) || 0;
        if (code === "vide") forfaits = { etat: "aucun" };
        else if (code === "sans_cle") forfaits = { etat: "stripe_absent" };
        else if (st >= 400 && st < 500 && st !== 409 && st !== 429) forfaits = { etat: "erreur", detail: String(e && e.message || e).slice(0, 300) };
        else throw e;          // passagère (Stripe 5xx, catalogue pas encore synchronisé) : nouvel essai dans 10 minutes, même clé d'idempotence
      }
    }
    if (forfaits) await f.noter({ forfaits }).run();
  }
  const premier = !!(f.etapes.maj && f.etapes.maj.premier);
  if (f.etapes.courriel === undefined) {
    let courriel = "deja", m = null;                  // un seul courriel « site en ligne » par demande : au premier retour
    if (premier) {
      m = rtCourrielEnLigne(cat, o.courriels, d, v, f.etapes.forfaits, env.AVIS_GOOGLE);
      courriel = !m ? "sans_modele" : RT_COURRIEL.test(d.contact || "") ? await rtCourriel(env, o, { a: d.contact, nom: d.nom, objet: m.objet, corps: m.corps + paPied(o.courriels, d.id), priorite: "normal" }) : "sans_courriel";
    }
    await rtLot(env, [premier ? env.DB.prepare(RT_SQL_TRACE_ETAT).bind(idt, courriel, quand) : null, f.noter({ courriel })]);
    if (m && !rtParti(courriel)) await rtAvisNonParti(env, o, d, courriel, m.objet, m.corps);
  }
  const c = f.etapes.courriel, fo = f.etapes.forfaits, ex = f.etapes.maj || {};
  await o.envoyerCourriel(env, { priorite: "bas", a: rtNotifier(env), nom: "LMS Digital", objet: `${premier ? "Site en ligne" : "Mise en ligne mise à jour"} · ${d.id} · ${d.entreprise}`, corps: [
    `La production a ${premier ? "mis en ligne" : "mis à jour la mise en ligne de"} ${d.entreprise} (${d.id}) : ${v.url}`, "",
    `Domaine ${v.domaine} : échéance du ${v.domaine_expire_le} inscrite (surveillance ; rappels au client 60 et 45 jours avant)${ex.echeance_avant && ex.echeance_avant !== v.domaine_expire_le ? ` ; avant : ${ex.echeance_avant}` : ""}.`,
    rtTexteForfaits(fo, d),
    c === "envoye" ? `Courriel « ${v.domaine} est en ligne ! » envoyé au client (${d.contact}).` : c === "en_file" ? "Courriel au client en file (plafond du jour) : il part demain."
      : c === "deja" ? "Le client avait déjà reçu le courriel de mise en ligne : pas de nouveau courriel." : `Courriel au client NON envoyé (${c}) : voir « À transmettre au client ».`,
    v.message ? "\nMot de la production au client :\n" + v.message : ""].join("\n") }).catch(() => {});
  return { resume: `en ligne ${v.url} · échéance ${v.domaine_expire_le} · forfaits ${fo && fo.etat} · courriel ${c}` };
}

/**
 * acces_recu : même effet que /admin › Accès aux comptes (acces.js › accMarquer) : « recu » arrête les rappels J+3 et J+7 ;
 * « refuse » remet l'accès à faire par le client (« Remettre à faire »), avec la note de la production et un avis à LMS.
 * Tout part dans un seul lot D1 (accès, acces.json pour la production, trace, étape).
 */
async function rtAcces(env, o, v, f) {
  const etat = RT_ACCES_ETATS[v.statut];
  if (!f.etapes.maj) {
    const d = await env.DB.prepare(RT_SQL_DEMANDE_COURTE).bind(v.demande).first();
    if (!d) return { rejet: [`demande introuvable : ${v.demande}`] };
    const quand = new Date().toISOString(), idt = `acces|${d.id}|${v.plateforme}`;
    const r = await accMarquer(env, d, d.id, v.plateforme, etat, quand, avant => [
      env.DB.prepare(RT_SQL_TRACE).bind(idt, "acces", d.id, idSiteDe(d.id), v.plateforme, null, JSON.stringify({ plateforme: v.plateforme, statut: v.statut, note: v.note || null, avant }), v.statut, quand),
      f.noter({ maj: { avant, etat } })]);
    if (r.erreur) return { rejet: [`aucun suivi de l'accès ${v.plateforme} pour ${d.id} : le forfait n'en demande pas (Référencement local : google ; Réseaux sociaux : meta ; Croissance : les deux) ou la commande n'est pas encore payée (pas d'acces.json)`] };
    if (v.statut === "refuse") await o.envoyerCourriel(env, { priorite: "bas", a: rtNotifier(env), nom: "LMS Digital", objet: `Accès ${v.plateforme === "google" ? "Google" : "Meta"} à refaire · ${d.id} · ${d.entreprise}`, corps: [
      `La production n'a pas pu accepter l'invitation ${v.plateforme === "google" ? "à la fiche Google" : "Meta (Page Facebook, Instagram)"} de ${d.entreprise} (${d.id}).`,
      v.note ? "Note : " + v.note : "", "",
      `L'accès est remis « à faire par le client » (comme « Remettre à faire » dans /admin) ; la production lui écrit (modèle B.3). Contact : ${d.contact || "—"}.`].join("\n") }).catch(() => {});
  }
  const m = f.etapes.maj;
  return { resume: `${v.plateforme} : ${v.statut} (${m.avant} → ${m.etat})` };
}

/* ------------------------------------------------------------------ marque : propositions, corrections, fichiers finaux */
/** Le courriel au client d'une livraison de marque (marque_livree). fm : forfait de marque ; lien : page de suivi. */
export function rtCourrielMarque(d, fm, v, lien) {
  const s = n => (n > 1 ? "s" : ""), reste = Math.max(0, Number(fm.corrections) - (v.etape === "corrections" ? v.ronde : 0));
  const corr = reste > 0 ? `- Des changements ? Répondez simplement à ce courriel avec votre liste, en une seule fois${v.etape === "propositions" ? ", en nommant la proposition choisie" : ""} : c'est une série de corrections (il vous en reste ${reste} incluse${s(reste)}).`
    : "- Des changements ? Répondez à ce courriel avec votre liste : vos séries de corrections incluses sont utilisées, nous vous proposons un prix avant tout travail (rien sans votre accord).";
  const mot = v.message ? ["Un mot de notre équipe :", v.message, ""] : [];
  if (v.etape === "finale") return {
    objet: `Vos fichiers de marque sont prêts · ${d.entreprise}`,
    corps: [`Bonjour ${rtPrenom(d.nom)},`, "", `Votre ${fm.nom} est terminé : vos fichiers finaux sont prêts à télécharger sur votre page de suivi.`, lien, "", ...mot,
      "Téléchargez-les et gardez-en une copie : ce lien reste actif au moins 90 jours. Il est personnel : ne le partagez pas.", "",
      "Merci de votre confiance ! Une question ? Répondez à ce courriel ou appelez-nous au 819 921-2085.", "", ...RT_SIGNATURE].join("\n") };
  return {
    objet: v.etape === "propositions" ? `Vos propositions de logo sont prêtes · ${d.entreprise}` : `Vos corrections sont faites : votre logo à jour · ${d.entreprise}`,
    corps: [`Bonjour ${rtPrenom(d.nom)},`, "",
      v.etape === "propositions" ? `Vos ${fm.propositions} propositions pour le logo de ${d.entreprise} sont prêtes. Voyez-les sur votre page de suivi :` : `Vos corrections (série ${v.ronde}) sont faites : voici le logo de ${d.entreprise} à jour, sur votre page de suivi :`,
      lien, "", ...mot, "Prochaine étape :", corr,
      `- Tout vous convient ? Répondez « J'approuve »${v.etape === "propositions" ? " avec le numéro de la proposition choisie" : ""} : vos fichiers finaux vous arrivent ${fm.delai_final} plus tard, par un lien de téléchargement privé.`, "",
      "Ce lien est personnel : ne le partagez pas.", "Une question ? Répondez à ce courriel ou appelez-nous au 819 921-2085.", "", ...RT_SIGNATURE].join("\n") };
}
/**
 * marque_livree : la production a déposé des fichiers dans clients/<demande>/livraison/ (propositions, version corrigée, fichiers finaux).
 * Vérifie la commande (forfait de marque à produire, payée) et que chaque fichier est bien dans le dépôt (une liste GitHub), garde la
 * trace (page de suivi, et la liste des fichiers que le client peut télécharger), puis envoie le lien de la page de suivi au client.
 */
async function rtMarque(env, o, v, f) {
  const cat = o.catalogue, d = await o.lireDemande(env, v.demande);
  if (!d) return { rejet: [`demande introuvable : ${v.demande}`] };
  const fm = forfaitMarque(cat, d.donnees, true);
  if (!fm) return { rejet: ["cette demande n'a pas de Logo express ni d'Image de marque à livrer"] };
  if (d.statut === "fermee") return { rejet: ["la demande est fermée"] };
  if (v.etape === "corrections" && v.ronde > Number(fm.corrections) + 5) return { rejet: [`« ronde » ${v.ronde} : ${fm.nom} comprend ${fm.corrections} séries de corrections ; au-delà, un prix avant tout travail (Simon)`] };
  const idt = `marque|${d.id}|${v.etape}|${v.ronde}`, quand = new Date().toISOString();
  if (!f.etapes.maj) {
    const fs = await o.facturesDe(env, d.id);
    if (!rtPaye(fs)) return { rejet: ["la commande n'est pas encore payée : rien ne se livre avant le paiement"] };
    const r = await rtGh(env, "GET", "contents/" + cheminClient(d.id) + "/" + RT_MARQUE_DOSSIER);
    if (r.status === 404) return { rejet: [`dossier ${cheminClient(d.id)}/${RT_MARQUE_DOSSIER}/ introuvable dans le dépôt : y déposer les fichiers (et pousser) avant le retour`] };
    if (!r.ok) throw new Error("liste GitHub " + r.status);
    const l = await r.json().catch(() => null), vus = new Map((Array.isArray(l) ? l : []).filter(x => x && x.type === "file").map(x => [x.name, x]));
    const absents = v.fichiers.filter(n => !vus.has(n));
    if (absents.length) return { rejet: absents.map(n => `fichier absent du dépôt : ${cheminClient(d.id)}/${RT_MARQUE_DOSSIER}/${n} (dépose-le et pousse-le avant le retour)`) };
    const donnees = { etape: v.etape, ronde: v.ronde, fichiers: v.fichiers.map(n => ({ nom: n, taille: Number(vus.get(n).size) || null })), message: v.message || null };
    await rtLot(env, [env.DB.prepare(RT_SQL_TRACE).bind(idt, "marque", d.id, idSiteDe(d.id), v.etape, null, JSON.stringify(donnees), null, quand), f.noter({ maj: true })]);
  }
  if (f.etapes.courriel === undefined) {
    const so = await env.DB.prepare("SELECT jeton FROM soumissions WHERE demande = ?1 ORDER BY cree DESC LIMIT 1").bind(d.id).first();
    const m = rtCourrielMarque(d, fm, v, so ? RT_ORIGINE + "/s/" + so.jeton + "/suivi" : "(lien de votre page de suivi : écrivez-nous)");
    const courriel = so && RT_COURRIEL.test(d.contact || "") ? await rtCourriel(env, o, { a: d.contact, nom: d.nom, objet: m.objet, corps: m.corps + paPied(o.courriels, d.id), priorite: "normal" }) : "sans_courriel";
    await rtLot(env, [env.DB.prepare(RT_SQL_TRACE_ETAT).bind(idt, courriel, quand), f.noter({ courriel })]);
    if (!rtParti(courriel)) await rtAvisNonParti(env, o, d, courriel, m.objet, m.corps);
  }
  return { resume: `${fm.nom} : ${v.etape}${v.etape === "corrections" ? " " + v.ronde : ""} · ${v.fichiers.length} fichier(s) · courriel ${f.etapes.courriel}` };
}

const RT_APPLIQUER = { modif_statut: rtModif, etude_soumission: rtEtude, site_pret: rtSitePret, livraison_mensuelle: rtLivraison, mise_en_ligne_faite: rtEnLigne, acces_recu: rtAcces, marque_livree: rtMarque };

/* ------------------------------------------------------------------ passage (tâche aux 5 minutes) */
/** Réponse à la production pour un fichier rejeté : retours/rejets/<nom>, poussé par la file « sortie ». */
function rtRejetSortie(env, nom, sha, erreurs, texte, quand) {
  const sur = String(nom).replace(/[^\w.-]/g, "_").slice(0, 100).replace(/\.json$/i, "") || "fichier";
  const fiche = { fichier: RT_DOSSIER + "/" + nom, sha, rejete_le: quand, erreurs,
    consigne: "Fichier rejeté : rien n'a été appliqué. Corrige-le d'après « erreurs » et écris-le de nouveau dans retours/ (même nom permis), puis supprime cette réponse.",
    contenu: typeof texte === "string" ? texte.slice(0, RT_MAX_OCTETS) : null };
  return env.DB.prepare(RT_SQL_SORTIE).bind(`${RT_DOSSIER}/rejets/${sur}-${sha.slice(0, 7)}.json`, texteBase64(JSON.stringify(fiche, null, 2)), "Retour rejeté · " + nom, quand);
}

/** Un fichier : prise, lecture du blob (contenu exact de ce sha), validation, application, fin, suppression. */
async function rtFichier(env, o, x, maintenant, bilan) {
  const chemin = RT_DOSSIER + "/" + x.name, sha = x.sha, quand = maintenant.toISOString();
  const pris = await env.DB.prepare(RT_SQL_PRENDRE).bind(chemin, sha, (RT_NOM.exec(x.name) || [])[2] || null, quand, new Date(+maintenant - RT_BAIL_MIN * 60e3).toISOString()).first();
  if (!pris) return;                                                           // pris par un autre passage, ou déjà terminé
  const f = { etapes: rtLire(pris.etapes), noter(e) { Object.assign(this.etapes, e); return env.DB.prepare(RT_SQL_ETAPES).bind(chemin, sha, JSON.stringify(this.etapes), new Date().toISOString()); } };
  const finir = async (etat, detail, rejet) => {
    await rtLot(env, [rejet ? rtRejetSortie(env, x.name, sha, rejet.erreurs, rejet.texte, quand) : null, env.DB.prepare(RT_SQL_FIN).bind(chemin, sha, etat, String(detail).slice(0, 1000), new Date().toISOString())]);
    if (await rtSupprimer(env, x.name, sha).catch(() => false)) await env.DB.prepare(RT_SQL_SUPPRIME).bind(chemin, sha, new Date().toISOString()).run();
  };
  const rejeter = async (erreurs, texte) => {
    bilan.rejetes++;
    console.log(`Retours : ${x.name} rejeté : ${erreurs.join(" ; ")}`);
    await finir("rejete", erreurs.join(" ; "), { erreurs, texte });
  };
  try {
    if (Number(pris.essais) > RT_ESSAIS) {
      bilan.erreurs++;
      const msg = `abandonné après ${RT_ESSAIS} essais (étapes faites : ${Object.keys(f.etapes).join(", ") || "aucune"})`;
      await o.envoyerCourriel(env, { priorite: "bas", a: rtNotifier(env), nom: "LMS Digital", objet: `Retour de production abandonné · ${x.name}`,
        corps: `Le fichier ${chemin} n'a pas pu être appliqué après ${RT_ESSAIS} essais.\nÉtapes déjà faites : ${JSON.stringify(f.etapes)}\nLa production reçoit une réponse dans retours/rejets/ ; détail dans /admin › Retours de production.` }).catch(() => {});
      await finir("erreur", msg, { erreurs: [msg + " : vérifie l'état (GET /admin/retours) avant de le renvoyer"], texte: null });
      return;
    }
    if (!RT_NOM.test(x.name)) return await rejeter(["nom de fichier invalide : <AAAA-MM-JJ>-<type>-<id>.json (type : " + RT_TYPES.join(", ") + ")"], null);
    if (Number(x.size) > RT_MAX_OCTETS) return await rejeter([`fichier trop gros : ${RT_MAX_OCTETS / 1024} Ko au plus`], null);
    const r = await rtGh(env, "GET", "git/blobs/" + sha, { brut: true });
    if (!r.ok) throw new Error("lecture GitHub " + r.status);
    const texte = (await r.text()).replace(/^\uFEFF/, "");
    if (texte.length > RT_MAX_OCTETS) return await rejeter([`fichier trop gros : ${RT_MAX_OCTETS / 1024} Ko au plus`], null);
    let obj;
    try { obj = JSON.parse(texte); } catch (e) { return await rejeter(["JSON invalide : " + String(e && e.message || e).slice(0, 200)], texte); }
    const { v, erreurs } = rtValider(obj, o.catalogue, x.name, maintenant);
    if (erreurs) return await rejeter(erreurs, texte);
    const res = await RT_APPLIQUER[v.type](env, o, v, f);
    if (res.rejet) return await rejeter(res.rejet, texte);
    bilan.traites++;
    await finir("fait", res.resume);
  } catch (e) {
    bilan.reprises++;
    console.log(`Retours : ${x.name} : ${e && e.message} (nouvel essai dans ${RT_BAIL_MIN} minutes)`);
    await env.DB.prepare(RT_SQL_ECHEC).bind(chemin, sha, String(e && e.message || e).slice(0, 300), new Date().toISOString()).run().catch(() => {});
  }
}

/**
 * Tâche aux 5 minutes : feu vert de la mise en ligne (aux heures), puis les fichiers de retours/ par ordre de nom.
 * lot : nouveaux fichiers au plus (RETOURS_LOT). Rend un bilan.
 */
export async function rtTraiter(env, o, { maintenant = new Date(), lot, feuVert } = {}) {
  const bilan = { fichiers: 0, traites: 0, rejetes: 0, erreurs: 0, reprises: 0, supprimes: 0, attente: 0 };
  if (feuVert ?? maintenant.getUTCMinutes() < 5) bilan.feu_vert = (await rtFeuVert(env, maintenant).catch(e => { console.log("Retours (feu vert) :", e && e.message); return { n: 0 }; })).n;
  if (!env.GITHUB_TOKEN || !env.GITHUB_DEPOT) return { ...bilan, saute: "sans_github" };
  if (!RT_DEPOT.test(env.GITHUB_DEPOT)) return { ...bilan, erreur: "GITHUB_DEPOT invalide" };
  const n = rtEntier(lot ?? env.RETOURS_LOT, RT_LOT, 1, RT_LOT_MAX);
  const r = await rtGh(env, "GET", "contents/" + RT_DOSSIER);
  if (r.status === 404) return bilan;                                            // dossier pas encore créé
  if (!r.ok) return { ...bilan, erreur: "GitHub " + r.status };
  const l = await r.json().catch(() => null);
  if (!Array.isArray(l)) return { ...bilan, erreur: "liste illisible" };
  const fichiers = l.filter(x => x && x.type === "file" && typeof x.name === "string" && /\.json$/i.test(x.name) && typeof x.sha === "string" && RT_SHA.test(x.sha))
    .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  bilan.fichiers = fichiers.length;
  if (!fichiers.length) return bilan;
  const { results } = await env.DB.prepare(RT_SQL_CONNUS).bind(JSON.stringify(fichiers.map(x => RT_DOSSIER + "/" + x.name))).all();
  const connus = new Map((results || []).map(k => [k.chemin + "|" + k.sha, k]));
  const bail = new Date(+maintenant - RT_BAIL_MIN * 60e3).toISOString();
  let pris = 0, suppr = 0;
  for (const x of fichiers) {
    const k = connus.get(RT_DOSSIER + "/" + x.name + "|" + x.sha);
    if (k && k.etat !== "en_cours") {                                             // déjà traité (suppression ratée, ou même fichier redéposé) : seulement le supprimer
      if (suppr < RT_SUPPRESSIONS) {
        suppr++;
        try { if (await rtSupprimer(env, x.name, x.sha)) { await env.DB.prepare(RT_SQL_SUPPRIME).bind(k.chemin, k.sha, maintenant.toISOString()).run(); bilan.supprimes++; } }
        catch (e) { console.log("Retours : suppression de " + x.name + " :", e && e.message); }
      }
      continue;
    }
    if (k && k.pris && k.pris >= bail) continue;                                  // un autre passage s'en occupe
    if (pris >= n) { bilan.attente++; continue; }
    pris++;
    await rtFichier(env, o, x, maintenant, bilan);
  }
  if (bilan.traites || bilan.rejetes || bilan.erreurs || bilan.reprises) console.log("Retours :", JSON.stringify(bilan));
  return bilan;
}

/** Site approuvé et solde payé : clients/<demande>/mise_en_ligne.json, une seule fois (5 par passage). */
export async function rtFeuVert(env, maintenant = new Date()) {
  const { results } = await env.DB.prepare(RT_SQL_FEU_VERT).all();
  if (!results || !results.length) return { n: 0 };
  const quand = maintenant.toISOString(), q = [];
  for (const t of results) {
    const fiche = rtFicheMiseEnLigne(t.demande, rtLire(t.donnees), "paye");
    q.push(env.DB.prepare(RT_SQL_SORTIE_SI).bind(cheminClient(t.demande) + "/mise_en_ligne.json", texteBase64(JSON.stringify(fiche, null, 2)), "Feu vert : mise en ligne · " + t.demande, quand, t.id));
    q.push(env.DB.prepare(RT_SQL_FEU_VERT_FAIT).bind(t.id, quand));
  }
  await rtLot(env, q);
  return { n: results.length };
}
function rtFicheMiseEnLigne(demande, a, solde) {
  return { type: "mise_en_ligne", demande, approuve_le: a.approuve_le || null, apercu: a.apercu || null, ronde: a.ronde ?? null, solde,
    consigne: "Le client a approuvé son site" + (solde === "paye" ? " et payé le solde" : "") + " : mets-le en ligne (procédure du dépôt lms-sites), puis écris production.json avec « statut »: « en_ligne »" +
      " et le retour mise_en_ligne_faite (url, domaine, domaine_expire_le) : le serveur démarre les forfaits mensuels, inscrit l'échéance du domaine et avise le client (README de lms-production ; jamais de route /admin)." };
}

/** Tâche quotidienne : journal des fichiers (90 jours), traces (400 jours), réponses et fiches déjà poussées. */
export async function rtPurger(env, maintenant = new Date()) {
  const f = new Date(+maintenant - RT_FICHIERS_JOURS * 864e5).toISOString(), t = new Date(+maintenant - RT_TRACES_JOURS * 864e5).toISOString();
  const [a, b, c] = RT_SQL_PURGE;
  await rtLot(env, [env.DB.prepare(a).bind(f), env.DB.prepare(b).bind(t), env.DB.prepare(c).bind(f)]);
}

/* ------------------------------------------------------------------ page de suivi du client : aperçu, approbation, livraisons */
const RT_STYLE = `<style>
:root{color-scheme:light;--bg:#F7F7F5;--card:#fff;--ink:#18181B;--mut:#5C5C66;--line:#E6E4DF;--ac:#FF5B23;--acd:#C2410C;--ok:#18794E;--oks:#E9F6EF;--err:#A11A1F;--errs:#FDECEC}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:720px;margin:0 auto;padding:24px 16px 40px}.carte{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:clamp(18px,4vw,32px)}
h1{font-size:26px;line-height:1.15;margin:2px 0 6px}h2{font-size:19px;margin:28px 0 6px;padding-top:18px;border-top:1px solid var(--line)}.mut{color:var(--mut)}.small{font-size:14px}p{margin:8px 0}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:50px;padding:10px 22px;border-radius:12px;border:0;background:var(--ink);color:#fff;font:inherit;font-weight:600;cursor:pointer;text-decoration:none;margin-top:12px}
.btn2{display:inline-flex;align-items:center;min-height:44px;padding:8px 18px;border-radius:12px;border:1px solid var(--ink);color:var(--ink);font-weight:600;text-decoration:none}
label.ok{display:flex;gap:12px;align-items:flex-start;margin-top:12px;cursor:pointer}label.ok input{width:22px;height:22px;margin:2px 0 0;flex:none;accent-color:var(--ink)}
:focus-visible{outline:3px solid var(--ac);outline-offset:2px}a{color:var(--acd)}
.etat{background:var(--oks);color:var(--ok);border-radius:12px;padding:12px 14px;margin:12px 0;font-weight:600}.err{background:var(--errs);color:var(--err);border-radius:12px;padding:12px 14px;margin:12px 0;font-weight:600}
.note{background:var(--bg);border-radius:10px;padding:10px 12px;white-space:pre-wrap;overflow-wrap:anywhere}
ul.liv{list-style:none;margin:8px 0 0;padding:0}ul.liv li{border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin:0 0 10px}ul.liv p{white-space:pre-wrap;overflow-wrap:anywhere}
.mq{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px;margin:12px 0 0;padding:0;list-style:none}.mq li{border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--bg)}
.mq img{display:block;width:100%;aspect-ratio:4/3;object-fit:contain;background:#fff}.mq p{margin:0;padding:8px 10px;font-size:14px;overflow-wrap:anywhere}
details.av{margin-top:14px}details.av summary{cursor:pointer;font-weight:600}
footer{margin-top:16px;text-align:center;font-size:13px;color:var(--mut)}
</style>`;
function rtPage(titre, corps) {
  return `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${rtEsc(titre)} · LMS Digital</title>${RT_STYLE}</head>` +
    `<body><main>${corps}<footer>LMS Digital · <a href="mailto:info@lmsdigital.ca">info@lmsdigital.ca</a> · 819 921-2085</footer></main></body></html>`;
}
const rtHtml = (html, status = 200) => new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" } });
const rtMessage = (titre, texte, status = 200) => rtHtml(rtPage(titre, `<div class="carte"><p class="mut small">LMS Digital</p><h1>${rtEsc(titre)}</h1><p>${rtEsc(texte)}</p></div>`), status);

/**
 * Marque (Logo express, Image de marque complète) sur la page de suivi : la dernière livraison (images en vignettes, chaque fichier à
 * télécharger), la suite (corrections, approbation), puis les livraisons d'avant. Liens relatifs : /s/<jeton>/fichiers/<nom>.
 * "" sans forfait de marque à produire.
 */
export function rtBlocMarque(cat, d, traces) {
  const fm = forfaitMarque(cat, d.donnees, true);
  if (!fm) return "";
  const seule = d.donnees.depart === "marque", s = n => (n > 1 ? "s" : "");
  const L = traces.filter(t => t.type === "marque").sort((a, b) => b.maj.localeCompare(a.maj));
  const h = `<h2>${seule ? "Votre " + rtEsc(fm.nom) : "Votre marque · " + rtEsc(fm.nom)}</h2>`;
  if (!L.length) return h + `<p>Nous préparons vos ${rtEsc(fm.propositions)} propositions : vous recevez un courriel dès qu'elles sont prêtes, et elles s'afficheront ici.</p>`;
  const titre = x => x.etape === "finale" ? "Vos fichiers finaux" : x.etape === "propositions" ? "Vos propositions" : `Après la série ${rtEsc(x.ronde)} de corrections`;
  const fichiers = x => `<ul class="mq">${(x.fichiers || []).filter(f => RT_MARQUE_FICHIER.test(f.nom || "")).map(f => {
    const img = /\.(png|jpg|svg)$/.test(f.nom), u = "fichiers/" + encodeURIComponent(f.nom);
    return `<li>${img ? `<img src="${rtEsc(u)}" alt="${rtEsc(f.nom)}" loading="lazy">` : ""}<p><a href="${rtEsc(u)}${img ? "?telecharger=1" : ""}" download>${rtEsc(f.nom)}</a>${f.taille ? ` <span class="mut">(${rtEsc(Math.max(1, Math.round(f.taille / 1024)))} Ko)</span>` : ""}</p></li>`; }).join("")}</ul>`;
  const [a, ...avant] = L, x = rtLire(a.donnees), reste = Math.max(0, Number(fm.corrections) - (x.etape === "corrections" ? Number(x.ronde) || 0 : 0));
  const suite = x.etape === "finale" ? `<div class="etat">Livré le ${rtEsc(rtDate(a.maj))}. Merci !</div><p>Téléchargez vos fichiers et gardez-en une copie : ce lien reste actif au moins 90 jours.</p>`
    : `<p>${reste > 0 ? `Des changements ? Répondez au courriel avec votre liste, en une seule fois (il vous reste ${rtEsc(reste)} série${s(reste)} de corrections incluse${s(reste)}).` : "Des changements ? Répondez au courriel : vos séries de corrections incluses sont utilisées, nous vous proposons un prix avant tout travail."} Tout vous convient ? Répondez « J'approuve »${x.etape === "propositions" ? " avec le numéro de la proposition choisie" : ""} : vos fichiers finaux arrivent ${rtEsc(fm.delai_final)} plus tard.</p>`;
  return h + `<h3 style="margin:14px 0 0;font-size:16px">${titre(x)} <span class="mut small" style="font-weight:400">· ${rtEsc(rtDate(a.maj))}</span></h3>` +
    (x.message ? `<p class="note small">${rtEsc(x.message)}</p>` : "") + fichiers(x) + suite +
    (avant.length ? `<details class="av"><summary>Livraisons précédentes</summary>${avant.map(t => { const y = rtLire(t.donnees); return `<h3 style="margin:14px 0 0;font-size:15px">${titre(y)} <span class="mut small" style="font-weight:400">· ${rtEsc(rtDate(t.maj))}</span></h3>${fichiers(y)}`; }).join("")}</details>` : "");
}

/** Page de suivi. e = { d, fs, traces, erreur } */
export function rtPageSuivi(cat, d, e) {
  if (d.donnees && d.donnees.depart === "marque") return rtPage("Suivi de votre marque", `<div class="carte"><p class="mut small">LMS Digital · suivi de votre marque</p><h1>${rtEsc(d.entreprise)}</h1>${rtBlocMarque(cat, d, e.traces)}
<p class="small mut" style="margin-top:22px">Ce lien est personnel : ne le partagez pas. Une question ? Répondez à nos courriels ou appelez au 819 921-2085.</p></div>`);
  const ap = e.traces.filter(t => t.type === "apercu").sort((a, b) => b.maj.localeCompare(a.maj))[0] || null;
  const a = ap ? rtLire(ap.donnees) : null, appr = e.traces.find(t => t.type === "approbation"), el = e.traces.find(t => t.type === "en_ligne");
  const { reste, solde, soldeF } = rtSuite(cat, d, e.fs, a ? a.ronde : 0);
  let bloc;
  if (el) {                                                                    // retour mise_en_ligne_faite de la production
    const x = rtLire(el.donnees), url = rtUrl(x.url);
    bloc = `<h2>Votre site est en ligne</h2><div class="etat">En ligne depuis le ${rtEsc(rtDate(x.en_ligne_le || el.cree))}.</div>` +
      (url ? `<p><a class="btn2" href="${rtEsc(url)}" target="_blank" rel="noopener">Voir votre site · ${rtEsc(x.domaine || new URL(url).hostname)}</a></p>` : "") +
      (x.domaine && RT_JOUR.test(x.domaine_expire_le || "") ? `<p class="mut small">Nom de domaine ${rtEsc(x.domaine)} enregistré jusqu'au ${rtEsc(new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeZone: "UTC" }).format(new Date(x.domaine_expire_le + "T12:00:00Z")))} : nous vous écrivons avant son renouvellement.</p>` : "");
  } else if (!a) bloc = `<p>Nous produisons votre site. Vous recevez un courriel dès que l'aperçu est prêt ; il s'affichera aussi ici.</p>`;
  else {
    bloc = `<h2>Aperçu de votre site</h2><p><a class="btn2" href="${rtEsc(a.apercu)}" target="_blank" rel="noopener">Voir l'aperçu de votre site</a></p>
<p class="mut small">Mis à jour le ${rtEsc(rtDate(ap.maj))}${a.ronde ? ` · après la série ${rtEsc(a.ronde)} de corrections` : ""}.</p>${a.message ? `<p class="note small">${rtEsc(a.message)}</p>` : ""}`;
    if (appr) {
      const ad = rtLire(appr.donnees), ouvert = soldeF && soldeF.url && soldeF.statut !== "paid";
      bloc += `<div class="etat">Site approuvé le ${rtEsc(rtDate(ad.approuve_le || appr.cree))}. Merci !</div>` +
        (ouvert ? `<p>Dernière étape : le solde, puis nous mettons votre site en ligne.</p><a class="btn" href="${rtEsc(soldeF.url)}">Payer le solde · ${rtEsc(enDollars(Math.round((soldeF.montant || 0) * 100)))}</a>`
          : solde > 0 ? `<p>Votre facture du solde vous est envoyée par courriel sous peu ; nous mettons ensuite votre site en ligne.</p>` : `<p>Nous mettons votre site en ligne et vous écrivons dès que c'est fait.</p>`);
    } else {
      bloc += `<h2>Approuver votre site</h2>
<p>${reste == null || reste > 0 ? `Des changements ? Répondez au courriel de l'aperçu avec votre liste, en une seule fois${reste ? ` (il vous reste ${rtEsc(reste)} série${reste > 1 ? "s" : ""} de corrections incluse${reste > 1 ? "s" : ""})` : ""}.` : "Des changements ? Répondez au courriel de l'aperçu : vos séries de corrections incluses sont utilisées, nous vous proposons un prix avant tout travail."}</p>
<form method="post">${e.erreur ? `<div class="err" role="alert">${rtEsc(e.erreur)}</div>` : ""}<label class="ok"><input type="checkbox" name="approuve" value="1" required> <span>J'ai vérifié l'aperçu et j'approuve mon site pour la mise en ligne.</span></label>
<button class="btn">${solde > 0 ? `Approuver et payer le solde · ${rtEsc(enDollars(solde))}` : "Approuver mon site"}</button></form>
<p class="small mut">${solde > 0 ? `Après l'approbation, vous payez le solde (${rtEsc(enDollars(solde))} taxes incluses) par carte, sur la page sécurisée de Stripe ; nous mettons ensuite votre site en ligne.` : "Après l'approbation, nous mettons votre site en ligne."}</p>`;
    }
  }
  const liv = e.traces.filter(t => t.type === "livraison").sort((x, y) => (y.mois || "").localeCompare(x.mois || ""));
  const livs = liv.length ? `<h2>Livraisons mensuelles</h2><ul class="liv">${liv.map(t => { const x = rtLire(t.donnees), fo = cat.forfaits.find(z => z.id === t.service);
    return `<li><b>${rtEsc(fo ? fo.nom : t.service)} · ${rtEsc(RT_MOIS.test(t.mois || "") ? rtNomMois(t.mois) : t.mois)}</b><p class="small">${rtEsc(x.resume)}</p>${(x.liens || []).map(l => `<p class="small"><a href="${rtEsc(l.url)}" target="_blank" rel="noopener">${rtEsc(l.titre)}</a></p>`).join("")}</li>`; }).join("")}</ul>` : "";
  return rtPage("Suivi de votre site", `<div class="carte"><p class="mut small">LMS Digital · suivi de votre site</p><h1>${rtEsc(d.entreprise)}</h1>${bloc}${rtBlocMarque(cat, d, e.traces)}${livs}
<p class="small mut" style="margin-top:22px">Ce lien est personnel : ne le partagez pas. Une question ? Répondez à nos courriels ou appelez au 819 921-2085.</p></div>`);
}

async function rtSuivi(req, env, ctx, o, jeton) {
  const introuvable = () => rtMessage("Page introuvable", "Ce lien n'est pas valide.", 404);
  if (!jetonValide(jeton)) return introuvable();
  await o.assurerTables(env);
  const so = await env.DB.prepare("SELECT jeton, demande, statut FROM soumissions WHERE jeton = ?1").bind(jeton).first();
  const d = so && await o.lireDemande(env, so.demande), cat = o.catalogue;
  const seule = !!(d && d.donnees && d.donnees.depart === "marque" && forfaitMarque(cat, d.donnees, true));     // Logo express, Image de marque
  if (!d || !(rtProjetSite(d) || seule)) return introuvable();
  const fs = await o.facturesDe(env, d.id);
  if (!rtPaye(fs)) return rtMessage(seule ? "Suivi de votre marque" : "Suivi de votre site", `Cette page s'ouvre après ${seule ? "le paiement" : "le dépôt"}. Si vous venez de payer, rechargez-la dans une minute.`);
  const traces = (await env.DB.prepare(RT_SQL_TRACES_DEMANDE).bind(d.id).all()).results || [];
  if (req.method !== "POST") return rtHtml(rtPageSuivi(cat, d, { fs, traces }));
  if (seule) return rtMessage("Suivi de votre marque", "Pour approuver votre logo, répondez « J'approuve » au courriel de vos propositions.", 405);
  const soi = new URL(req.url).origin, origine = req.headers.get("Origin");
  if (origine && origine !== "null" && origine !== soi) return rtMessage("Envoi refusé", "Cette approbation ne vient pas de votre page de suivi.", 403);
  const ap = traces.filter(t => t.type === "apercu").sort((a, b) => b.maj.localeCompare(a.maj))[0];
  if (!ap) return rtMessage("Aperçu pas encore prêt", "Vous pourrez approuver votre site dès que son aperçu sera prêt : nous vous écrirons.", 409);
  const form = await req.formData().catch(() => null);
  if (!form || form.get("approuve") !== "1") return rtHtml(rtPageSuivi(cat, d, { fs, traces, erreur: "Cochez la case pour approuver votre site." }), 400);
  const a = rtLire(ap.donnees), { solde } = rtSuite(cat, d, fs, a.ronde || 0);
  let soldeF = fs.find(x => x.type === "solde" && x.statut !== "void") || null;
  if (!traces.some(t => t.type === "approbation")) {
    const quand = new Date().toISOString(), etat = solde > 0 ? "attente_solde" : "feu_vert";
    const ipHash = o.hacher ? await o.hacher(req.headers.get("CF-Connecting-IP") || "inconnue", env.SEL_IP) : null;
    const donnees = { apercu: a.apercu, ronde: a.ronde || 0, approuve_le: quand, ip_hash: ipHash, solde: solde > 0 ? "a_payer" : soldeF ? "paye" : "sans_solde" };
    const fiche = { type: "approbation", demande: d.id, approuve_le: quand, apercu: a.apercu, ronde: a.ronde || 0, solde: donnees.solde,
      consigne: solde > 0 ? "Le client a approuvé son site. Attends clients/" + d.id + "/mise_en_ligne.json (solde payé) avant de le mettre en ligne." : "Le client a approuvé son site : voir mise_en_ligne.json." };
    const r = await rtLot(env, [env.DB.prepare(RT_SQL_TRACE_NOUVELLE).bind("approbation|" + d.id, "approbation", d.id, idSiteDe(d.id), null, null, JSON.stringify(donnees), etat, quand),
      env.DB.prepare(RT_SQL_SORTIE).bind(cheminClient(d.id) + "/approbation.json", texteBase64(JSON.stringify(fiche, null, 2)), "Site approuvé · " + d.id, quand),
      etat === "feu_vert" ? env.DB.prepare(RT_SQL_SORTIE).bind(cheminClient(d.id) + "/mise_en_ligne.json", texteBase64(JSON.stringify(rtFicheMiseEnLigne(d.id, donnees, donnees.solde), null, 2)), "Feu vert : mise en ligne · " + d.id, quand) : null]);
    if (r && r[0] && r[0].meta && r[0].meta.changes === 0) console.log("Approbation déjà notée (envoi simultané) : " + d.id);
    traces.push({ type: "approbation", donnees: JSON.stringify(donnees), cree: quand, maj: quand });
    let note = "";
    if (solde > 0 && !soldeF && env.STRIPE_KEY) {
      try {
        const x = await facturer(env, cat, d, "solde", { client: (fs.find(y => y.client) || {}).client });
        const fa = x.facture;
        await o.enregistrerFacture(env, { id: fa.id, demande: d.id, type: "solde", statut: fa.status || "open", montant: (fa.total ?? 0) / 100, url: fa.hosted_invoice_url, numero: fa.number, client: x.client });
        soldeF = { url: fa.hosted_invoice_url, statut: fa.status || "open", montant: (fa.total ?? 0) / 100 };
        fs.push({ type: "solde", ...soldeF });
        note = `Facture du solde créée et envoyée : ${fa.hosted_invoice_url}`;
      } catch (e) { note = `Facture du solde NON créée (${e && e.message}) : /admin › Facturer le solde.`; console.log("Approbation " + d.id + " : facture du solde :", e && e.message); }
    } else if (solde > 0 && !soldeF) note = "Stripe n'est pas branché : crée la facture du solde dans /admin.";
    ctx.waitUntil(o.envoyerCourriel(env, { priorite: "bas", a: rtNotifier(env), nom: "LMS Digital", objet: `Site approuvé · ${d.id} · ${d.entreprise}`,
      corps: [`${d.nom} (${d.entreprise}) a approuvé son site (aperçu : ${a.apercu}).`, solde > 0 ? `Solde : ${enDollars(solde)} taxes incluses. ${note}` : "Aucun solde à payer : feu vert de la mise en ligne envoyé à la production.",
        `La production reçoit clients/${d.id}/approbation.json${solde > 0 ? " ; mise_en_ligne.json suivra dès que le solde est payé." : " et mise_en_ligne.json."}`].join("\n") }).catch(() => {}));
  }
  if (soldeF && soldeF.url && soldeF.statut !== "paid") return Response.redirect(soldeF.url, 303);
  return rtHtml(rtPageSuivi(cat, d, { fs, traces }));
}

/**
 * GET /s/<jeton>/fichiers/<nom> : un fichier de marque livré à cette demande (trace marque_livree), lu dans le dépôt privé de production
 * (contents/clients/<demande>/livraison/<nom>, contenu brut, une sous-requête) et transmis tel quel, sans être gardé. Images affichées
 * dans la page de suivi (« ?telecharger=1 » : enregistrées) ; PDF et .zip toujours enregistrés. SVG et le reste : CSP « sandbox »,
 * aucun script possible dans l'origine de /admin. Lien privé : le jeton de la soumission.
 */
async function rtFichierMarque(req, env, o, jeton, nom) {
  const introuvable = () => rtMessage("Fichier introuvable", "Ce lien n'est pas valide, ou le fichier n'est plus disponible. Écrivez-nous : on vous le renvoie.", 404);
  if (!jetonValide(jeton) || !RT_MARQUE_FICHIER.test(nom)) return introuvable();
  await o.assurerTables(env);
  const so = await env.DB.prepare("SELECT jeton, demande, statut FROM soumissions WHERE jeton = ?1").bind(jeton).first();
  const d = so && await o.lireDemande(env, so.demande);
  if (!d || !forfaitMarque(o.catalogue, d.donnees, true)) return introuvable();
  if (!rtPaye(await o.facturesDe(env, d.id))) return introuvable();
  const traces = (await env.DB.prepare(RT_SQL_TRACES_DEMANDE).bind(d.id).all()).results || [];
  if (!traces.some(t => t.type === "marque" && (rtLire(t.donnees).fichiers || []).some(f => f && f.nom === nom))) return introuvable();
  if (!env.GITHUB_TOKEN || !RT_DEPOT.test(env.GITHUB_DEPOT || "")) return introuvable();
  const r = await rtGh(env, "GET", "contents/" + cheminClient(d.id) + "/" + RT_MARQUE_DOSSIER + "/" + encodeURIComponent(nom), { brut: true });
  if (!r.ok) { if (r.body) try { await r.body.cancel(); } catch { /* déjà lu */ } return introuvable(); }
  const ext = nom.split(".").pop(), image = ["png", "jpg", "svg"].includes(ext) && new URL(req.url).searchParams.get("telecharger") !== "1";
  return new Response(r.body, { headers: { "Content-Type": RT_MARQUE_TYPES[ext], "Content-Disposition": `${image ? "inline" : "attachment"}; filename="${nom}"`,
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" } });
}

/* ------------------------------------------------------------------ administration */
async function rtAdmin(req, env, o) {
  if (!(await o.autorise(req, env))) return rtJson({ ok: false, erreur: "Clé invalide." }, 401);
  await o.assurerTables(env);
  if (req.method === "POST") {
    let b = null; try { b = await req.json(); } catch { /* corps invalide */ }
    if (!b || b.traiter !== true) return rtJson({ ok: false, erreur: "Corps attendu : { \"traiter\": true }." }, 400);
    return rtJson({ ok: true, bilan: await rtTraiter(env, o, { feuVert: true }) });
  }
  const { results: fichiers } = await env.DB.prepare("SELECT chemin, sha, type, etat, essais, recu, maj, detail, supprime FROM rt_fichiers ORDER BY maj DESC LIMIT 60").all();
  const { results: traces } = await env.DB.prepare("SELECT id, type, demande, site_id, service, mois, etat, donnees, cree, maj FROM rt_traces ORDER BY maj DESC LIMIT 60").all();
  return rtJson({ ok: true, github: !!(env.GITHUB_TOKEN && env.GITHUB_DEPOT), dossier: (env.GITHUB_DEPOT || "?") + "/" + RT_DOSSIER, lot: rtEntier(env.RETOURS_LOT, RT_LOT, 1, RT_LOT_MAX), types: RT_TYPES,
    fichiers: fichiers || [], traces: (traces || []).map(t => { const x = rtLire(t.donnees); delete x.ip_hash; return { ...t, donnees: x }; }) });
}

/** Routeur du module : null si la route n'est pas à lui. */
export async function rtRouter(req, env, ctx, o) {
  const p = new URL(req.url).pathname, m = req.method;
  if (p === "/admin/retours" && (m === "GET" || m === "POST")) return rtAdmin(req, env, o);
  const s = p.match(/^\/s\/([^/]+)\/suivi$/);
  if (s && (m === "GET" || m === "POST")) return rtSuivi(req, env, ctx, o, s[1]);
  const fi = p.match(/^\/s\/([^/]+)\/fichiers\/([^/]{1,100})$/);
  if (fi && m === "GET") return rtFichierMarque(req, env, o, fi[1], fi[2]);
  return null;
}
