/**
 * LMS Digital — Courriels : plafond commun du jour (ZeptoMail).
 *
 * ZeptoMail (Zoho CPaaS ; emplacement des données du compte à confirmer) n'accepte que 100 courriels par jour tant que la validation du
 * compte n'est pas faite (tâche s07 du Centre de commande) ; ensuite, la limite suit les crédits achetés.
 * Tous les modules envoient par envoyerCourriel (index.js), qui passe par envoisEnvoyer : UN compteur par jour
 * (heure du Québec) dans D1 (courriels_jour), réservé de façon atomique AVANT l'appel à ZeptoMail.
 *
 * Priorité, passée par l'appelant : { priorite: "critique" | "normal" | "bas" } (« normal » si absente).
 *   critique  passe jusqu'au plafond absolu COURRIELS_JOUR (100 par défaut) ;
 *   normal    s'arrête à COURRIELS_SEUIL_NORMAL % du plafond (90 par défaut) : les dernières places vont aux critiques ;
 *   bas       s'arrête dès COURRIELS_SEUIL_BAS % (70 par défaut).
 * Refusé pour cause de plafond, rien ne se perd en silence :
 *   - par défaut, le courriel va dans la file courriels_attente ; la tâche aux 5 minutes l'envoie le lendemain (heure du
 *     Québec), par priorité puis dans l'ordre d'arrivée, ENVOIS_LOT par passage, une seule fois (prise atomique) ;
 *   - { differer: false } : rien n'est gardé ; l'appelant reçoit { ok: false, plafond: true } et réagit lui-même :
 *     lien magique de 20 minutes (erreur claire au visiteur), ou module qui a déjà sa reprise (rapports mensuels,
 *     rappels de domaine et de rendez-vous, alerte de panne, courriel de vérification).
 * Part des visiteurs anonymes : { public: true } (demande du site, formulaires des sites clients, réservations, rappel d'une
 *   soumission jamais payée) prend aussi une place dans un second compteur du jour, plafonné à COURRIELS_SEUIL_PUBLIC % du
 *   plafond (50 par défaut). Atteint : ni envoyé ni mis en file. Un robot qui remplit les formulaires ne peut donc jamais
 *   bloquer les paiements, les liens de connexion ni les courriels de production des vrais clients.
 * Alerte : quand le compteur atteint COURRIELS_SEUIL_ALERTE % (80 par défaut), un seul courriel à NOTIFIER par jour,
 *   s'il passe. Classé bas (jamais mis en file, jamais repris), mais compté avec le seuil des normaux : un « bas » ne
 *   pourrait jamais partir à 80 % puisque les bas s'arrêtent à 70 %.
 * Échec de ZeptoMail (hors plafond) : comme avant, l'appelant reçoit { ok: false, status, detail } ; la place reste comptée.
 * Base illisible (table absente juste après une mise à jour) : les tables sont créées et l'envoi réessayé ; sinon le
 *   courriel part quand même (un compteur brisé ne doit jamais bloquer la confirmation d'un paiement).
 * Tâche quotidienne : compteurs de plus de 35 jours ; courriels restés en file plus de ENVOIS_ATTENTE_JOURS jours (journal).
 * Tout finit dans un seul fichier (assembler.mjs) : noms de niveau module préfixés envois / ENVOIS_.
 */
export const ENVOIS_PLAFOND = 100;              // COURRIELS_JOUR : limite de ZeptoMail avant la validation du compte
export const ENVOIS_SEUIL_NORMAL = 90;          // % du plafond (COURRIELS_SEUIL_NORMAL)
export const ENVOIS_SEUIL_BAS = 70;             // % du plafond (COURRIELS_SEUIL_BAS)
export const ENVOIS_SEUIL_ALERTE = 80;          // % du plafond (COURRIELS_SEUIL_ALERTE)
export const ENVOIS_SEUIL_PUBLIC = 50;          // % du plafond (COURRIELS_SEUIL_PUBLIC) : courriels déclenchés par un visiteur anonyme
const ENVOIS_SUFFIXE_PUBLIC = "|public";        // compteur de la part des visiteurs : même table, clé « AAAA-MM-JJ|public »
export const ENVOIS_PRIORITES = ["critique", "normal", "bas"];   // l'indice est l'ordre d'envoi de la file
export const ENVOIS_LOT = 5;                    // courriels de la file par passage (5 sous-requêtes vers ZeptoMail au plus)
export const ENVOIS_ATTENTE_MAX = 300;          // file pleine : refusé et noté au journal (un robot ne la remplit pas sans fin)
export const ENVOIS_ATTENTE_JOURS = 7;          // un courriel jamais parti est effacé après 7 jours (Loi 25)
export const ENVOIS_ESSAIS = 3;                 // réponses d'erreur de ZeptoMail avant d'abandonner un courriel de la file
const ENVOIS_COMPTEURS_JOURS = 35;
const ENVOIS_PRIS_MIN = 60;                     // prise d'un passage interrompu : relâchée après une heure
const ENVOIS_MAX_CORPS = 100000;
const ENVOIS_FUSEAU = "America/Toronto";

export const ENVOIS_SQL_TABLES = [
  "CREATE TABLE IF NOT EXISTS courriels_jour (jour TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0, alerte INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS courriels_attente (id INTEGER PRIMARY KEY AUTOINCREMENT, jour TEXT NOT NULL, priorite INTEGER NOT NULL, cree TEXT NOT NULL, message TEXT NOT NULL, essais INTEGER NOT NULL DEFAULT 0, pris TEXT)",
  "CREATE INDEX IF NOT EXISTS idx_courriels_attente_ordre ON courriels_attente (priorite, id)"
];
// Réservation atomique : la ligne revient (n, alerte) seulement si la place est prise ; sinon aucune ligne.
const ENVOIS_SQL_RESERVER = "INSERT INTO courriels_jour (jour, n, alerte) VALUES (?1, 1, 0) ON CONFLICT(jour) DO UPDATE SET n = courriels_jour.n + 1 WHERE courriels_jour.n < ?2 RETURNING n, alerte";
const ENVOIS_SQL_ALERTE = "UPDATE courriels_jour SET alerte = 1 WHERE jour = ?1 AND alerte = 0";
const ENVOIS_SQL_LIRE = "SELECT n FROM courriels_jour WHERE jour = ?1";
const ENVOIS_SQL_ETAT = "SELECT (SELECT n FROM courriels_jour WHERE jour = ?1) AS n, (SELECT COUNT(*) FROM courriels_attente) AS attente";
const ENVOIS_SQL_DIFFERER = "INSERT INTO courriels_attente (jour, priorite, cree, message) SELECT ?1, ?2, ?3, ?4 WHERE (SELECT COUNT(*) FROM courriels_attente) < ?5";
const ENVOIS_SQL_PRENDRE = "UPDATE courriels_attente SET pris = ?1 WHERE id IN (SELECT id FROM courriels_attente WHERE jour < ?2 AND essais < ?3 AND (pris IS NULL OR pris < ?4) ORDER BY priorite, id LIMIT ?5)";
const ENVOIS_SQL_PRIS = "SELECT id, priorite, message FROM courriels_attente WHERE pris = ?1 ORDER BY priorite, id";
const ENVOIS_SQL_ENVOYE = "DELETE FROM courriels_attente WHERE id = ?1";
const ENVOIS_SQL_ECHEC = "UPDATE courriels_attente SET pris = NULL, essais = essais + 1 WHERE id = ?1";
const ENVOIS_SQL_RELACHER = "UPDATE courriels_attente SET pris = NULL WHERE pris = ?1";

/** Plusieurs écritures en un seul aller-retour (DB.batch), ou une à une si la liaison n'a pas de batch. */
async function envoisLot(env, q) {
  if (typeof env.DB.batch === "function") return env.DB.batch(q);
  const out = []; for (const x of q) out.push(await x.run()); return out;
}
export async function envoisTables(env) {
  await envoisLot(env, ENVOIS_SQL_TABLES.map(q => env.DB.prepare(q)));
}

/* ------------------------------------------------------------------ jour et seuils */
let ENVOIS_FMT = null;
/** Jour AAAA-MM-JJ à l'heure du Québec : le compteur repart à minuit, heure de Gatineau. */
export function envoisJour(d = new Date()) {
  const f = ENVOIS_FMT || (ENVOIS_FMT = new Intl.DateTimeFormat("en-CA", { timeZone: ENVOIS_FUSEAU, year: "numeric", month: "2-digit", day: "2-digit" }));
  const p = Object.fromEntries(f.formatToParts(d).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
const envoisEntier = (v, defaut, min, max) => { const x = Number(v); return v != null && v !== "" && Number.isInteger(x) && x >= min && x <= max ? x : defaut; };
/** Places permises par priorité (un courriel passe tant que le compteur du jour est sous sa limite). */
export function envoisLimites(env = {}) {
  const plafond = envoisEntier(env.COURRIELS_JOUR, ENVOIS_PLAFOND, 1, 1000000);
  const pc = (v, d) => envoisEntier(v, d, 0, 100);
  const normal = Math.floor(plafond * pc(env.COURRIELS_SEUIL_NORMAL, ENVOIS_SEUIL_NORMAL) / 100);
  const bas = Math.min(normal, Math.floor(plafond * pc(env.COURRIELS_SEUIL_BAS, ENVOIS_SEUIL_BAS) / 100));
  const alerte = Math.max(1, Math.ceil(plafond * pc(env.COURRIELS_SEUIL_ALERTE, ENVOIS_SEUIL_ALERTE) / 100));
  return { plafond, critique: plafond, normal, bas, alerte };
}
export const envoisPriorite = p => (ENVOIS_PRIORITES.includes(p) ? p : "normal");
/** Places du jour pour les courriels déclenchés par un visiteur anonyme (COURRIELS_SEUIL_PUBLIC % du plafond, 50 par défaut). */
export const envoisLimitePublic = (env = {}) => Math.floor(envoisLimites(env).plafond * envoisEntier(env.COURRIELS_SEUIL_PUBLIC, ENVOIS_SEUIL_PUBLIC, 0, 100) / 100);

/** Prend une place sous la limite : { n, alerte } si c'est fait, null si le plafond de cette priorité est atteint. */
async function envoisReserver(env, limite, jour) {
  if (!(limite > 0)) return null;
  return env.DB.prepare(ENVOIS_SQL_RESERVER).bind(jour, limite).first();
}

/* ------------------------------------------------------------------ envoi */
/**
 * Envoi sous le plafond commun. msg : { a, nom, objet, corps, repondreA, repondreNom, priorite, differer, desabo } ;
 * brut(env, msg) fait l'appel à ZeptoMail. Réponse : celle de brut, ou { saute } (pas de ZEPTO_TOKEN), ou
 * { ok: false, plafond: true, differe, status: 429, detail } quand le plafond refuse.
 */
export async function envoisEnvoyer(env, msg, brut, maintenant = new Date()) {
  if (!env.ZEPTO_TOKEN) return { saute: true };
  const priorite = envoisPriorite(msg.priorite), lim = envoisLimites(env), jour = envoisJour(maintenant);
  // Courriel déclenché par un visiteur anonyme ({ public: true }) : d'abord une place dans la part des visiteurs (compteur
  // « AAAA-MM-JJ|public » de la même table). Part atteinte : ni envoyé ni mis en file (un robot remplirait aussi la file de demain).
  if (msg.public) {
    let p = {};
    try { p = await envoisReserver(env, envoisLimitePublic(env), jour + ENVOIS_SUFFIXE_PUBLIC); } catch { /* table absente : la réservation commune la crée */ }
    if (!p) {
      console.log(`Courriels : part quotidienne des visiteurs anonymes atteinte (${envoisLimitePublic(env)}), courriel ${priorite} non envoyé.`);
      return { ok: false, plafond: true, public: true, differe: false, status: 429, priorite, detail: "part quotidienne des courriels déclenchés par des visiteurs atteinte" };
    }
  }
  let place;
  try { place = await envoisReserver(env, lim[priorite], jour); }
  catch {
    try { await envoisTables(env); place = await envoisReserver(env, lim[priorite], jour); }
    catch (e) { console.log("Courriels : compteur commun illisible, envoi quand même :", e && e.message); return brut(env, msg); }
  }
  if (!place) return envoisRefuser(env, msg, priorite, jour, maintenant);
  const r = await brut(env, msg);
  await envoisApres(env, brut, lim, jour, place);
  return r;
}

/** Après une place prise : au seuil d'alerte, un seul avis par jour à NOTIFIER (compté comme un « normal »). */
async function envoisApres(env, brut, lim, jour, place) {
  const n = Number(place.n) || 0;
  if (n < lim.alerte || Number(place.alerte)) return;
  try {
    const u = await env.DB.prepare(ENVOIS_SQL_ALERTE).bind(jour).run();
    if (!u || !u.meta || !u.meta.changes) return;                     // un autre envoi s'en est chargé
    const p = await envoisReserver(env, lim.normal, jour);
    if (!p) { console.log("Courriels : avis du seuil d'alerte non envoyé (seuil des normaux déjà atteint)."); return; }
    const c = envoisCourrielAlerte(lim, n, jour);
    await brut(env, { a: env.NOTIFIER || "info@lmsdigital.ca", nom: "LMS Digital", objet: c.objet, corps: c.corps });
  } catch (e) { console.log("Courriels : avis du seuil d'alerte :", e && e.message); }
}

async function envoisRefuser(env, msg, priorite, jour, maintenant) {
  const refus = { ok: false, plafond: true, status: 429, priorite };
  if (msg.differer === false) {
    console.log(`Courriels : plafond du jour atteint (${priorite}), non envoyé (l'appelant s'en occupe) :`, msg.objet);
    return { ...refus, differe: false, detail: "plafond quotidien de courriels atteint" };
  }
  const corps = String(msg.corps || "");
  const message = JSON.stringify({ a: msg.a, nom: msg.nom || "", objet: String(msg.objet || "").slice(0, 300),
    corps: corps.length > ENVOIS_MAX_CORPS ? corps.slice(0, ENVOIS_MAX_CORPS) + "\n\n[…] (message tronqué)" : corps, repondreA: msg.repondreA || "", repondreNom: msg.repondreNom || "",
    // désabonnement (desabo.js) : site et type gardés pour le lien du pied et pour revérifier un courriel non essentiel avant son départ
    ...(msg.desabo && typeof msg.desabo === "object" ? { desabo: { site: String(msg.desabo.site || ""), type: String(msg.desabo.type || "") } } : {}) });
  let mis = false;
  try {
    const r = await env.DB.prepare(ENVOIS_SQL_DIFFERER).bind(jour, ENVOIS_PRIORITES.indexOf(priorite), maintenant.toISOString(), message, ENVOIS_ATTENTE_MAX).run();
    mis = !!(r && r.meta && r.meta.changes);
  } catch (e) { console.log("Courriels : file d'attente inaccessible :", e && e.message); }
  if (!mis) {
    console.log(`Courriels : plafond du jour atteint (${priorite}) et file d'attente pleine (${ENVOIS_ATTENTE_MAX}), NON ENVOYÉ :`, msg.objet);
    return { ...refus, differe: false, detail: "plafond quotidien de courriels atteint ; file d'attente pleine" };
  }
  console.log(`Courriels : plafond du jour atteint (${priorite}), mis en file pour demain :`, msg.objet);
  return { ...refus, differe: true, detail: "plafond quotidien de courriels atteint : mis en file, part demain" };
}

/** Lecture seule : un courriel de cette priorité passerait-il maintenant ? (lien magique : erreur claire avant d'essayer) */
export async function envoisPossible(env, priorite = "normal", maintenant = new Date()) {
  if (!env.ZEPTO_TOKEN) return true;
  try {
    const r = await env.DB.prepare(ENVOIS_SQL_LIRE).bind(envoisJour(maintenant)).first();
    return (r ? Number(r.n) || 0 : 0) < envoisLimites(env)[envoisPriorite(priorite)];
  } catch { return true; }
}

/* ------------------------------------------------------------------ file d'attente (tâche aux 5 minutes) */
/**
 * Envoie les courriels refusés les jours précédents : critiques d'abord, puis dans l'ordre d'arrivée, au plus « lot »
 * par passage. Chacun reprend une place sous le plafond du jour, selon sa priorité ; au premier refus, la suite attend.
 * Prise atomique (marque unique) : deux passages simultanés n'envoient jamais le même courriel.
 */
export async function envoisFile(env, brut, maintenant = new Date(), lot = ENVOIS_LOT) {
  if (!env.ZEPTO_TOKEN) return { saute: "sans_courriel" };
  const jour = envoisJour(maintenant), marque = maintenant.toISOString() + "|" + [...crypto.getRandomValues(new Uint8Array(6))].map(x => x.toString(16).padStart(2, "0")).join("");
  const perime = new Date(+maintenant - ENVOIS_PRIS_MIN * 60e3).toISOString();
  const p = await env.DB.prepare(ENVOIS_SQL_PRENDRE).bind(marque, jour, ENVOIS_ESSAIS, perime, lot).run();
  if (!p || !p.meta || !p.meta.changes) return { envoyes: 0 };
  const { results } = await env.DB.prepare(ENVOIS_SQL_PRIS).bind(marque).all();
  const lim = envoisLimites(env), bilan = { envoyes: 0, echecs: 0, retenus: 0 };
  try {
    for (const x of results || []) {
      const priorite = ENVOIS_PRIORITES[x.priorite] || "normal";
      const place = await envoisReserver(env, lim[priorite], jour);
      if (!place) { bilan.retenus = (results || []).length - bilan.envoyes - bilan.echecs; break; }   // plafond d'aujourd'hui : la suite attend
      let msg = null; try { msg = JSON.parse(x.message); } catch { /* illisible : compté comme un échec */ }
      let r;
      try { r = msg && msg.a ? await brut(env, msg) : { ok: false, status: 0, detail: "message illisible" }; }
      catch (e) { console.log("Courriels (file) : envoi interrompu, reprise au prochain passage :", e && e.message); break; }
      if (r && r.exclu) { await env.DB.prepare(ENVOIS_SQL_ENVOYE).bind(x.id).run(); bilan.exclus = (bilan.exclus || 0) + 1; }   // désabonné entre-temps : retiré sans envoi
      else if (r && r.ok) { await env.DB.prepare(ENVOIS_SQL_ENVOYE).bind(x.id).run(); bilan.envoyes++; await envoisApres(env, brut, lim, jour, place); }
      else { await env.DB.prepare(ENVOIS_SQL_ECHEC).bind(x.id).run(); bilan.echecs++; console.log("Courriels (file) : ZeptoMail a répondu", r && r.status, (r && r.detail) || "", ":", msg && msg.objet); }
    }
  } finally { await env.DB.prepare(ENVOIS_SQL_RELACHER).bind(marque).run(); }
  if (bilan.envoyes || bilan.echecs) console.log("Courriels (file) :", JSON.stringify(bilan));
  return bilan;
}

/* ------------------------------------------------------------------ état (/admin) et purge */
/** Ligne d'état de /admin : { jour, aujourd_hui, plafond, attente, seuils }. */
export async function envoisEtat(env, maintenant = new Date()) {
  const lim = envoisLimites(env), jour = envoisJour(maintenant);
  let r = null; try { r = await env.DB.prepare(ENVOIS_SQL_ETAT).bind(jour).first(); } catch { /* tables pas encore créées */ }
  return { jour, aujourd_hui: r ? Number(r.n) || 0 : 0, plafond: lim.plafond, attente: r ? Number(r.attente) || 0 : 0, seuils: { bas: lim.bas, alerte: lim.alerte, normal: lim.normal } };
}

/** Tâche quotidienne : vieux compteurs ; courriels restés en file plus de ENVOIS_ATTENTE_JOURS jours (noté au journal). */
export async function envoisPurger(env, maintenant = new Date()) {
  const r = await envoisLot(env, [
    env.DB.prepare("DELETE FROM courriels_jour WHERE jour < ?1").bind(envoisJour(new Date(+maintenant - ENVOIS_COMPTEURS_JOURS * 864e5))),
    env.DB.prepare("DELETE FROM courriels_attente WHERE cree < ?1").bind(new Date(+maintenant - ENVOIS_ATTENTE_JOURS * 864e5).toISOString())
  ]);
  const effaces = (r && r[1] && r[1].meta && r[1].meta.changes) || 0;
  if (effaces) console.log(`Courriels : ${effaces} courriel(s) restés en file plus de ${ENVOIS_ATTENTE_JOURS} jours, effacés (plafond atteint chaque jour : relever COURRIELS_JOUR après la validation ZeptoMail).`);
  return { effaces };
}

/* ------------------------------------------------------------------ avis */
export function envoisCourrielAlerte(lim, n, jour) {
  return { objet: `Courriels : ${n} sur ${lim.plafond} aujourd'hui (seuil d'alerte) · LMS Digital`, corps: [
    `Le serveur a envoyé ${n} courriels aujourd'hui (${jour}, heure du Québec), sur un plafond de ${lim.plafond} par jour.`, "",
    "D'ici minuit :",
    `- les courriels de faible priorité (rapports mensuels, rappels de domaine, copies à info@, avis de l'assistant IA) sont retenus dès ${lim.bas} ;`,
    `- les courriels normaux (rappels de rendez-vous, avis aux commerces, accusés de réception) s'arrêtent à ${lim.normal} ;`,
    `- les courriels critiques (paiements, liens du questionnaire, liens de connexion, confirmations de rendez-vous, formulaires des sites) passent jusqu'à ${lim.plafond}.`,
    "Ce qui est retenu part demain par la file d'attente, ou est repris par son module (rapports, rappels) : rien n'est perdu.",
    "Les liens de connexion de 20 minutes ne sont jamais différés : le visiteur voit un message clair et réessaie demain.", "",
    "Pour relever la limite : faire la validation du compte ZeptoMail (tâche s07 du Centre de commande), puis changer COURRIELS_JOUR dans wrangler.toml.",
    "Cet avis part au plus une fois par jour.", "", "— Le serveur api.lmsdigital.ca"].join("\n") };
}
