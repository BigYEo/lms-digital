/**
 * LMS Digital — Rendez-vous en ligne avec rappels (option des sites clients, incluse dans le Haut de gamme).
 * Construit une seule fois sur le serveur : chaque site client a ses réglages (services, horaires, congés), rien à refaire par site.
 *
 * GET  /r/<site>                          page de réservation, fonctionne sans JavaScript (lien direct ou intégrée dans un iframe).
 * POST /r/<site>                          réservation (formulaire HTML ou JSON) : confirmation au client, avis au commerce.
 * GET  /r/<site>/creneaux?service=&date=  heures libres en JSON (CORS : domaines du site seulement).
 * GET  /r/<site>/annuler/<jeton>          page d'annulation ; POST à la même adresse : annule et avise le commerce.
 * GET  /r/rdv.js                          amélioration facultative de la page (heures mises à jour sans recharger).
 * GET/POST /admin/rdv-reglages            réglages des sites (clé ADMIN_KEY).
 * GET  /admin/rdv                         prochains rendez-vous par site ; POST /admin/rdv/annuler : annulation par LMS.
 * Tâches planifiées : rappel environ 24 h avant (aux 5 minutes, quelques-uns à la fois) ; purge 90 jours après la date.
 *
 * Heures : calculées dans le fuseau du site (America/Toronto) avec Intl, heure avancée comprise ; enregistrées en UTC (ISO).
 * Jours fériés du Québec (Loi sur les normes du travail, liste de la CNESST) exclus automatiquement, calculés pour toute
 *   année (réglage « feries », vrai par défaut ; « feries_26dec » ajoute le 26 décembre). Les « conges » s'y ajoutent.
 * Désabonnement (desabo.js) : le rappel de la veille n'est pas essentiel ; une personne désabonnée de ce commerce ne le reçoit pas.
 *   La réservation le sait dans la même lecture que ses limites (RV_SQL_LIMITES) : la confirmation ne promet alors aucun rappel.
 * Dépendances reçues de index.js (o) : envoyerCourriel, hacher, autorise, assurerTables.
 */
import { ID_SITE, originesSite, piedCommerce } from "./sites.js";
import { envoisPossible } from "./envois.js";
import { fiLireBorne, fiIp } from "./fiabilite.js";
import { dsbEmpreinte } from "./desabo.js";

export const RV_JOURS = ["dim", "lun", "mar", "mer", "jeu", "ven", "sam"];
/** Fuseaux permis et leur nom dans les courriels. */
export const RV_FUSEAUX = {
  "America/Toronto": "heure de l'Est", "America/Halifax": "heure de l'Atlantique", "America/St_Johns": "heure de Terre-Neuve",
  "America/Winnipeg": "heure du Centre", "America/Regina": "heure du Centre", "America/Edmonton": "heure des Rocheuses", "America/Vancouver": "heure du Pacifique"
};
export const RV_PAS = [15, 30, 60];
export const RV_RETENTION_JOURS = 90;          // rendez-vous effacés 90 jours après leur date
/** Activation refusée sans adresse postale du commerce (sites.adresse) : elle paraît au bas des courriels envoyés à ses clients. */
export const RV_SANS_ADRESSE = "Adresse postale du commerce manquante : ajoutez-la à la fiche du site (POST /admin/sites, champ adresse, avec le code postal). Elle paraît au bas des courriels envoyés à ses clients (Loi canadienne anti-pourriel).";
export const RV_MAX_PAR_COURRIEL = 3;          // rendez-vous à venir par courriel et par site
export const RV_MAX_PAR_IP_HEURE = 5;          // réservations par adresse IP (empreinte) et par heure, tous sites
export const RV_RAPPELS_LOT = 5;               // rappels envoyés au plus par passage (aux 5 minutes)
export const RV_COURRIELS_JOUR = 60;           // garde-fou du module (variable RDV_COURRIELS_JOUR) ; le plafond commun COURRIELS_JOUR (envois.js) prime
const RV_RESERVE_CONFIRMATIONS = 10;           // les rappels s'arrêtent avant le plafond pour garder la place des confirmations
const RV_RAPPEL_MIN_H = 30;                    // pris moins de 30 h d'avance : pas de rappel (la confirmation suffit)
const RV_MAX_OCTETS = 8000;
const RV_COURRIEL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,255}\.[a-z]{2,24}$/i;
const RV_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Démo vivante : https://api.lmsdigital.ca/r/demo-toiture (créée au démarrage, jamais écrasée). */
export const RV_DEMO = {
  site_id: "demo-toiture",
  services: [{ id: "inspection", nom: "Inspection de toiture gratuite", duree_min: 60 }],
  horaires: { lun: ["08:00-16:00"], mar: ["08:00-16:00"], mer: ["08:00-16:00"], jeu: ["08:00-16:00"], ven: ["08:00-16:00"] },
  pas_min: 60, delai_h: 24, horizon_j: 60
};

export const RV_SQL_TABLES = [
  "CREATE TABLE IF NOT EXISTS rdv_reglages (site_id TEXT PRIMARY KEY, actif INTEGER NOT NULL DEFAULT 1, services TEXT NOT NULL, horaires TEXT NOT NULL, conges TEXT NOT NULL DEFAULT '[]', pas_min INTEGER NOT NULL DEFAULT 30, delai_h INTEGER NOT NULL DEFAULT 12, horizon_j INTEGER NOT NULL DEFAULT 60, fuseau TEXT NOT NULL DEFAULT 'America/Toronto', adresse TEXT, maj TEXT NOT NULL, feries INTEGER, feries_26dec INTEGER)",
  "CREATE TABLE IF NOT EXISTS rdv (id TEXT PRIMARY KEY, site_id TEXT NOT NULL, service TEXT NOT NULL, debut TEXT NOT NULL, fin TEXT NOT NULL, nom TEXT NOT NULL, courriel TEXT NOT NULL, telephone TEXT, note TEXT, statut TEXT NOT NULL DEFAULT 'confirme', jeton_hash TEXT NOT NULL, rappel_envoye INTEGER NOT NULL DEFAULT 0, ip_hash TEXT, cree TEXT NOT NULL)",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_rdv_creneau ON rdv (site_id, debut) WHERE statut = 'confirme'",
  "CREATE INDEX IF NOT EXISTS idx_rdv_debut ON rdv (debut)",
  "CREATE TABLE IF NOT EXISTS rdv_envois (jour TEXT PRIMARY KEY, n INTEGER NOT NULL)"
];
/** Colonnes ajoutées après coup (jours fériés) : NULL dans les réglages déjà en base, lu comme « fériés exclus, 26 décembre ouvert ». */
const RV_SQL_COLONNES = ["ALTER TABLE rdv_reglages ADD COLUMN feries INTEGER", "ALTER TABLE rdv_reglages ADD COLUMN feries_26dec INTEGER"];
const RV_SQL_DEMO = "INSERT OR IGNORE INTO rdv_reglages (site_id, actif, services, horaires, conges, pas_min, delai_h, horizon_j, fuseau, adresse, maj) VALUES (?1, 1, ?2, ?3, '[]', ?4, ?5, ?6, 'America/Toronto', NULL, ?7)";
const RV_SQL_REGLER = "INSERT INTO rdv_reglages (site_id, actif, services, horaires, conges, pas_min, delai_h, horizon_j, fuseau, adresse, maj, feries, feries_26dec) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13) " +
  "ON CONFLICT(site_id) DO UPDATE SET actif = excluded.actif, services = excluded.services, horaires = excluded.horaires, conges = excluded.conges, pas_min = excluded.pas_min, delai_h = excluded.delai_h, horizon_j = excluded.horizon_j, fuseau = excluded.fuseau, adresse = excluded.adresse, maj = excluded.maj, feries = excluded.feries, feries_26dec = excluded.feries_26dec";
const RV_SQL_REGLAGES = "SELECT site_id, actif, services, horaires, conges, pas_min, delai_h, horizon_j, fuseau, adresse, maj, feries, feries_26dec FROM rdv_reglages ORDER BY site_id";
const RV_SQL_SITE = "SELECT s.id, s.nom, s.domaines, s.courriel, s.adresse AS site_adresse, s.actif AS site_actif, g.actif AS rv_actif, g.services, g.horaires, g.conges, g.pas_min, g.delai_h, g.horizon_j, g.fuseau, g.adresse, g.feries, g.feries_26dec FROM sites s JOIN rdv_reglages g ON g.site_id = s.id WHERE s.id = ?1";
const RV_SQL_OCCUPES = "SELECT debut, fin FROM rdv WHERE site_id = ?1 AND statut = 'confirme' AND fin > ?2 AND debut < ?3";
// Limites et désabonnement dans la même lecture (aucune requête de plus) : désabonnée de ce commerce, la personne n'aura pas de rappel.
export const RV_SQL_LIMITES = "SELECT (SELECT COUNT(*) FROM rdv WHERE site_id = ?1 AND courriel = ?2 AND statut = 'confirme' AND debut > ?3) AS par_courriel, (SELECT COUNT(*) FROM rdv WHERE ip_hash = ?4 AND cree > ?5) AS par_ip, " +
  "(SELECT 1 FROM desabonnements WHERE site_id = ?1 AND empreinte = ?6) AS desabonne";
// Vérifie le chevauchement dans la même instruction que l'insertion (atomique) ; l'index unique (site_id, debut) est le filet de sécurité.
const RV_SQL_INSERER = "INSERT INTO rdv (id, site_id, service, debut, fin, nom, courriel, telephone, note, statut, jeton_hash, rappel_envoye, ip_hash, cree) " +
  "SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'confirme', ?10, ?11, ?12, ?13 WHERE NOT EXISTS (SELECT 1 FROM rdv WHERE site_id = ?2 AND statut = 'confirme' AND debut < ?5 AND fin > ?4)";
const RV_COLS = "r.id, r.site_id, r.service, r.debut, r.fin, r.nom, r.courriel, r.telephone, r.note, r.statut, r.rappel_envoye, r.cree, s.nom AS site_nom, s.courriel AS site_courriel, s.domaines AS site_domaines, s.adresse AS site_adresse, g.adresse, g.fuseau " +
  "FROM rdv r JOIN sites s ON s.id = r.site_id LEFT JOIN rdv_reglages g ON g.site_id = r.site_id";
const RV_SQL_PAR_JETON = "SELECT " + RV_COLS + " WHERE r.site_id = ?1 AND r.jeton_hash = ?2";
const RV_SQL_PAR_ID = "SELECT " + RV_COLS + " WHERE r.id = ?1";
const RV_SQL_RAPPELS = "SELECT " + RV_COLS + " WHERE r.statut = 'confirme' AND r.rappel_envoye = 0 AND r.debut > ?1 AND r.debut <= ?2 ORDER BY r.debut LIMIT ?3";
const RV_SQL_A_VENIR = "SELECT id, site_id, service, debut, fin, nom, courriel, telephone, note, rappel_envoye, cree FROM rdv WHERE statut = 'confirme' AND fin > ?1 ORDER BY debut LIMIT 500";
const RV_SQL_ANNULER = "UPDATE rdv SET statut = 'annule' WHERE id = ?1 AND statut = 'confirme'";
const RV_SQL_RAPPEL_PRIS = "UPDATE rdv SET rappel_envoye = 1 WHERE id = ?1 AND rappel_envoye = 0";
const RV_SQL_RAPPEL_RENDRE = "UPDATE rdv SET rappel_envoye = 0 WHERE id = ?1 AND rappel_envoye = 1";   // plafond commun atteint : repris au prochain passage
const RV_SQL_QUOTA = "INSERT INTO rdv_envois (jour, n) VALUES (?1, 1) ON CONFLICT(jour) DO UPDATE SET n = rdv_envois.n + 1 WHERE rdv_envois.n < ?2";
const RV_SQL_QUOTA_LIRE = "SELECT n FROM rdv_envois WHERE jour = ?1";

/** Tables et réglages de la démo : appelé une fois par assurerTables (un seul aller-retour avec batch). */
export async function rvTables(env) {
  const q = [...RV_SQL_TABLES.map(s => env.DB.prepare(s)),
    env.DB.prepare(RV_SQL_DEMO).bind(RV_DEMO.site_id, JSON.stringify(RV_DEMO.services), JSON.stringify(RV_DEMO.horaires), RV_DEMO.pas_min, RV_DEMO.delai_h, RV_DEMO.horizon_j, "2026-12-16T00:00:00.000Z")];
  if (typeof env.DB.batch === "function") await env.DB.batch(q);
  else for (const s of q) await s.run();
  // Base créée avant les jours fériés : ajoute les colonnes (en parallèle, hors du lot) ; déjà là, SQLite refuse (« duplicate column ») et on passe.
  await Promise.allSettled(RV_SQL_COLONNES.map(async s => env.DB.prepare(s).run()));
}

/* ------------------------------------------------------------------ jours fériés du Québec */
const rvIso = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const rvJourSem = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();          // 0 dimanche … 6 samedi
/** Dimanche de Pâques (calendrier grégorien, algorithme anonyme de Meeus, Jones et Butcher) : AAAA-MM-JJ. */
export function rvPaques(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return rvIso(y, Math.floor(n / 31), (n % 31) + 1);
}
/** n-ième lundi d'un mois. */
const rvLundi = (y, mois, n) => rvIso(y, mois, 1 + ((8 - rvJourSem(y, mois, 1)) % 7) + 7 * (n - 1));
const rvFeriesCache = new Map();
/**
 * Jours fériés du Québec d'une année : Map AAAA-MM-JJ → nom. Liste de la CNESST (Loi sur les normes du travail, art. 60,
 * et Loi sur la fête nationale) : 1er janvier, Vendredi saint et lundi de Pâques (les deux : l'employeur choisit l'un ou
 * l'autre, la plupart des commerces ferment les deux), Journée nationale des patriotes (lundi qui précède le 25 mai),
 * 24 juin (s'il tombe un dimanche, congé le 25 juin), 1er juillet (s'il tombe un dimanche, férié le 2 juillet ; dans
 * ces deux cas, le dimanche reste fermé aussi), fête du Travail (1er lundi de septembre), Action de grâce (2e lundi
 * d'octobre), 25 décembre ; 26 décembre en option (pas un jour férié de la loi).
 */
export function rvFeriesQuebec(y, avec26 = false) {
  const cle = y + (avec26 ? "+" : "");
  let f = rvFeriesCache.get(cle);
  if (f) return f;
  const paques = Date.parse(rvPaques(y) + "T00:00:00Z"), decale = n => new Date(paques + n * 864e5).toISOString().slice(0, 10);
  const recul = (rvJourSem(y, 5, 25) + 6) % 7 || 7;                                    // jours entre le lundi précédent et le 25 mai
  f = new Map([
    [rvIso(y, 1, 1), "Jour de l'An"], [decale(-2), "Vendredi saint"], [decale(1), "Lundi de Pâques"],
    [rvIso(y, 5, 25 - recul), "Journée nationale des patriotes"], [rvIso(y, 6, 24), "Fête nationale du Québec"], [rvIso(y, 7, 1), "Fête du Canada"],
    [rvLundi(y, 9, 1), "Fête du Travail"], [rvLundi(y, 10, 2), "Action de grâce"], [rvIso(y, 12, 25), "Noël"]
  ]);
  if (rvJourSem(y, 6, 24) === 0) f.set(rvIso(y, 6, 25), "Fête nationale du Québec (congé reporté)");
  if (rvJourSem(y, 7, 1) === 0) f.set(rvIso(y, 7, 2), "Fête du Canada (congé reporté)");
  if (avec26) f.set(rvIso(y, 12, 26), "Lendemain de Noël");
  if (rvFeriesCache.size > 50) rvFeriesCache.clear();
  rvFeriesCache.set(cle, f);
  return f;
}
/** Nom du jour férié qui ferme cette date selon les réglages du site, sinon "". Réglage absent (ancien) : fériés exclus. */
export function rvFerie(reg, date) {
  if (!reg || reg.feries === false || !rvDateValide(date)) return "";
  return rvFeriesQuebec(Number(date.slice(0, 4)), reg.feries_26dec === true).get(date) || "";
}

/* ------------------------------------------------------------------ heures locales (Intl, heure avancée comprise) */
const rvFormats = new Map();
function rvFormat(cle, cree) { let f = rvFormats.get(cle); if (!f) { f = cree(); rvFormats.set(cle, f); } return f; }
/** Date (AAAA-MM-JJ) et minutes depuis minuit, à l'heure locale du fuseau, pour un instant (ms). */
export function rvLocal(ms, fuseau) {
  const f = rvFormat("p|" + fuseau, () => new Intl.DateTimeFormat("en-CA", { timeZone: fuseau, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }));
  const p = {};
  for (const x of f.formatToParts(ms)) p[x.type] = x.value;
  return { date: p.year + "-" + p.month + "-" + p.day, minutes: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}
const rvNaif = (date, minutes) => { const [y, m, d] = date.split("-").map(Number); return Date.UTC(y, m - 1, d, 0, minutes); };
/** Écart (ms) entre l'heure locale et l'UTC à un instant donné (ex. −4 h en heure avancée de l'Est, −5 h en hiver). */
function rvDecalage(ms, fuseau) {
  const t = ms - (((ms % 60000) + 60000) % 60000);
  const l = rvLocal(t, fuseau);
  return rvNaif(l.date, l.minutes) - t;
}
/** Instant UTC (ms) d'une heure locale ; null si elle n'existe pas (heure sautée au printemps). Heure en double à l'automne : la première. */
export function rvVersUtc(date, minutes, fuseau) {
  const naif = rvNaif(date, minutes), o1 = rvDecalage(naif, fuseau);
  let t = naif - o1;
  const o2 = rvDecalage(t, fuseau);
  if (o2 !== o1) t = naif - o2;
  const l = rvLocal(t, fuseau);
  return l.date === date && l.minutes === minutes ? t : null;
}
/** Écart unique d'une journée, ou null si l'heure change ce jour-là (on calcule alors chaque heure séparément). */
const rvJoursConnus = new Map();
function rvDecalageJour(date, fuseau) {
  const k = fuseau + "|" + date;
  if (rvJoursConnus.has(k)) return rvJoursConnus.get(k);
  const o = rvDecalage(rvNaif(date, 720), fuseau);
  const stable = rvDecalage(rvNaif(date, 0) - o, fuseau) === o && rvDecalage(rvNaif(date, 1439) - o, fuseau) === o ? o : null;
  if (rvJoursConnus.size > 2000) rvJoursConnus.clear();
  rvJoursConnus.set(k, stable);
  return stable;
}
const rvVersUtcJour = (date, minutes, fuseau) => { const o = rvDecalageJour(date, fuseau); return o === null ? rvVersUtc(date, minutes, fuseau) : rvNaif(date, minutes) - o; };

export const rvDateValide = d => typeof d === "string" && RV_DATE.test(d) && !isNaN(Date.parse(d + "T00:00:00Z")) && new Date(d + "T00:00:00Z").toISOString().slice(0, 10) === d;
export const rvPlusJours = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const rvMinutes = hhmm => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
/** « 8 h », « 13 h 30 » (usage québécois), avec des espaces insécables (typographie, data/typo.json) : aussi dans le JSON des créneaux. */
export const rvHeure = m => Math.floor(m / 60) + "\u00a0h" + (m % 60 ? "\u00a0" + String(m % 60).padStart(2, "0") : "");
const rvHeureDe = (ms, f) => rvHeure(rvLocal(ms, f).minutes);
const rvDateLongue = (ms, f) => rvFormat("l|" + f, () => new Intl.DateTimeFormat("fr-CA", { timeZone: f, weekday: "long", day: "numeric", month: "long", year: "numeric" })).format(ms);
const rvDateCourte = (ms, f) => rvFormat("c|" + f, () => new Intl.DateTimeFormat("fr-CA", { timeZone: f, weekday: "short", day: "numeric", month: "short" })).format(ms);
const rvJourLong = d => rvDateLongue(Date.parse(d + "T12:00:00Z"), "UTC");
const rvJourCourt = d => rvDateCourte(Date.parse(d + "T12:00:00Z"), "UTC");
const rvDuree = m => (m >= 60 ? Math.floor(m / 60) + " h" + (m % 60 ? " " + String(m % 60).padStart(2, "0") : "") : m + " min");
const rvFuseau = f => (RV_FUSEAUX[f] ? f : "America/Toronto");

/**
 * Heures libres d'une journée locale pour un service : [{ debut, fin, heure, minutes }] (debut et fin en UTC ISO).
 * Respecte les plages du jour de semaine, les jours fériés, les congés, le pas, le délai minimum, l'horizon et les rendez-vous occupés [{ debut, fin }].
 */
export function rvCreneaux(reg, service, date, maintenant = Date.now(), occupes = [], limite = Infinity) {
  if (!service || !rvDateValide(date)) return [];
  const f = rvFuseau(reg.fuseau), auj = rvAujourdhui(maintenant, f);
  if (date < auj || date > rvPlusJours(auj, reg.horizon_j) || (reg.conges || []).includes(date) || rvFerie(reg, date)) return [];
  const plages = (reg.horaires || {})[RV_JOURS[new Date(date + "T00:00:00Z").getUTCDay()]] || [];
  if (!plages.length) return [];
  const duree = service.duree_min, min = maintenant + reg.delai_h * 3600e3, lo = rvNaif(date, 0) - 864e5, hi = lo + 3 * 864e5;
  const occ = rvOccupesMs(occupes).filter(([d, e]) => e > lo && d < hi);
  const vus = new Set(), out = [];
  for (const p of plages) {
    const [a, b] = p.split("-").map(rvMinutes);
    for (let m = a; m + duree <= b && out.length < limite; m += reg.pas_min) {
      if (vus.has(m)) continue;
      vus.add(m);
      const t = rvVersUtcJour(date, m, f);
      if (t === null || t < min) continue;
      const fin = t + duree * 60000;
      if (occ.some(([d, e]) => t < e && fin > d)) continue;
      out.push({ debut: new Date(t).toISOString(), fin: new Date(fin).toISOString(), heure: rvHeure(m), minutes: m });
    }
  }
  return out.sort((x, y) => (x.debut < y.debut ? -1 : 1));
}
/* Petits caches pour rester sous ~10 ms de calcul par requête (plan gratuit) : rendez-vous lus une fois, « aujourd'hui » calculé une fois. */
const rvOccLus = new WeakMap();
function rvOccupesMs(occupes) { let o = rvOccLus.get(occupes); if (!o) { o = occupes.map(x => [Date.parse(x.debut), Date.parse(x.fin)]); rvOccLus.set(occupes, o); } return o; }
let rvAuj = { ms: NaN, f: "", date: "" };
function rvAujourdhui(ms, f) { if (rvAuj.ms !== ms || rvAuj.f !== f) rvAuj = { ms, f, date: rvLocal(ms, f).date }; return rvAuj.date; }

/* ------------------------------------------------------------------ réglages */
const rvT = (v, max) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, max) : "");
const rvSlug = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);
const rvEntier = (v, defaut, min, max) => { const n = v == null || v === "" ? defaut : Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : null; };

/** Valide les réglages d'un site (route d'administration). Les valeurs absentes prennent les défauts. */
export function rvValiderReglages(b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return { erreur: "Réglages invalides." };
  const site_id = rvT(b.site_id, 41).toLowerCase();
  if (!ID_SITE.test(site_id)) return { erreur: "Identifiant de site invalide (ex. toitures-gagnon)." };
  const sv = Array.isArray(b.services) ? b.services : [];
  if (!sv.length || sv.length > 12) return { erreur: "Ajoutez de 1 à 12 services." };
  const services = [], ids = new Set();
  for (const s of sv) {
    const nom = rvT(s && s.nom, 80), id = (rvT(s && s.id, 30) || rvSlug(nom)).toLowerCase(), duree = Number(s && s.duree_min);
    if (!nom) return { erreur: "Chaque service a besoin d'un nom." };
    if (!/^[a-z0-9][a-z0-9-]{0,29}$/.test(id) || ids.has(id)) return { erreur: `Identifiant de service invalide ou en double : « ${id || nom} ».` };
    if (!Number.isInteger(duree) || duree < 5 || duree > 480 || duree % 5) return { erreur: `Durée invalide pour « ${nom} » : de 5 à 480 minutes, par tranches de 5.` };
    ids.add(id); services.push({ id, nom, duree_min: duree });
  }
  const h = b.horaires && typeof b.horaires === "object" && !Array.isArray(b.horaires) ? b.horaires : null;
  if (!h) return { erreur: "Horaires manquants (ex. { \"lun\": [\"09:00-12:00\", \"13:00-17:00\"] })." };
  const inconnu = Object.keys(h).find(k => !RV_JOURS.includes(k));
  if (inconnu) return { erreur: `Jour inconnu : « ${inconnu} » (dim, lun, mar, mer, jeu, ven, sam).` };
  const horaires = {};
  for (const j of RV_JOURS) {
    const l = h[j] == null ? [] : Array.isArray(h[j]) ? h[j] : [h[j]];
    if (l.length > 6) return { erreur: `Six plages au plus le ${j}.` };
    const ps = [];
    for (const p of l) {
      const m = typeof p === "string" && p.replace(/\s+/g, "").match(/^((?:[01]\d|2[0-3]):[0-5]\d)-((?:[01]\d|2[0-3]):[0-5]\d|24:00)$/);
      if (!m || rvMinutes(m[1]) % 5 || rvMinutes(m[2]) % 5 || rvMinutes(m[1]) >= rvMinutes(m[2])) return { erreur: `Plage invalide le ${j} : « ${String(p)} » (ex. 09:00-12:00).` };
      ps.push(m[1] + "-" + m[2]);
    }
    if (ps.length) horaires[j] = [...new Set(ps)].sort();
  }
  if (!Object.keys(horaires).length) return { erreur: "Ajoutez au moins une plage horaire." };
  const cg = b.conges == null ? [] : Array.isArray(b.conges) ? b.conges : null;
  if (!cg || cg.length > 200 || !cg.every(rvDateValide)) return { erreur: "Congés invalides : une liste de dates AAAA-MM-JJ (200 au plus)." };
  const pas_min = rvEntier(b.pas_min, 30, 15, 60);
  if (!RV_PAS.includes(pas_min)) return { erreur: "Pas des créneaux : 15, 30 ou 60 minutes." };
  const delai_h = rvEntier(b.delai_h, 12, 0, 336);
  if (delai_h === null) return { erreur: "Délai minimum : un nombre d'heures entier, de 0 à 336." };
  const horizon_j = rvEntier(b.horizon_j, 60, 1, 365);
  if (horizon_j === null) return { erreur: "Horizon : un nombre de jours entier, de 1 à 365." };
  const fuseau = b.fuseau == null || b.fuseau === "" ? "America/Toronto" : String(b.fuseau);
  if (!RV_FUSEAUX[fuseau]) return { erreur: "Fuseau non pris en charge (ex. America/Toronto)." };
  const oui = (v, defaut) => v == null || v === "" ? defaut : v === true || v === 1 || v === "1" ? true : v === false || v === 0 || v === "0" ? false : null;
  const feries = oui(b.feries, true), feries_26dec = oui(b.feries_26dec, false);
  if (feries === null || feries_26dec === null) return { erreur: "feries et feries_26dec : true ou false." };
  return { reglages: { site_id, actif: b.actif === false || b.actif === 0 ? 0 : 1, services, horaires, conges: [...new Set(cg)].sort(), pas_min, delai_h, horizon_j, fuseau, adresse: rvT(b.adresse, 200) || null, feries, feries_26dec } };
}
/** Ligne de la base → réglages utilisables (null si illisibles). feries absent (réglages d'avant) : vrai ; feries_26dec absent : faux. */
function rvDepuisLigne(r) {
  try {
    return { site_id: r.site_id || r.id, actif: Number(r.actif) ? 1 : 0, services: JSON.parse(r.services), horaires: JSON.parse(r.horaires), conges: JSON.parse(r.conges || "[]"),
      pas_min: Number(r.pas_min), delai_h: Number(r.delai_h), horizon_j: Number(r.horizon_j), fuseau: rvFuseau(r.fuseau), adresse: r.adresse || null,
      feries: r.feries == null ? true : Number(r.feries) === 1, feries_26dec: Number(r.feries_26dec) === 1 };
  } catch { return null; }
}
const rvService = (reg, id) => reg.services.find(s => s.id === id) || null;

/** Champs d'une réservation. */
export function rvChamps(o) {
  if (!o || typeof o !== "object") return { erreur: "Formulaire invalide." };
  const d = { service: rvT(o.service, 30), debut: rvT(o.debut, 40), nom: rvT(o.nom, 120), courriel: rvT(o.courriel || o.email, 160).toLowerCase(),
    telephone: rvT(o.telephone || o.tel, 40), note: rvT(o.note || o.message, 1000) };
  if (rvT(o.site_web, 200) || rvT(o._piege, 200)) return { d, piege: true };
  if (!d.service) return { d, erreur: "Choisissez un service.", champ: "service" };
  if (!d.debut) return { d, erreur: "Choisissez une heure.", champ: "debut" };
  if (!d.nom) return { d, erreur: "Indiquez votre nom.", champ: "nom" };
  if (!RV_COURRIEL.test(d.courriel)) return { d, erreur: "Le courriel n'est pas valide : la confirmation y sera envoyée.", champ: "courriel" };
  if (d.telephone.replace(/\D/g, "").length < 10) return { d, erreur: "Indiquez un numéro de téléphone à 10 chiffres.", champ: "telephone" };
  return { d };
}

/** Adresse de retour d'un formulaire hébergé sur le site du client (champ _retour) : seulement sur ses domaines. */
export function rvRetourSur(site, retour) {
  try {
    const u = new URL(retour);
    if (!originesSite(site).has(u.origin)) return "";
    u.searchParams.set("rdv", "confirme"); u.hash = "rendez-vous";
    return u.href;
  } catch { return ""; }
}

/* ------------------------------------------------------------------ pages */
const rvEsc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const RV_STYLE = `<style>
:root{color-scheme:light;--bg:#F7F7F5;--card:#fff;--ink:#18181B;--mut:#5C5C66;--line:#E6E4DF;--bord:#8A857B;--ac:#FF5B23;--acd:#C2410C;--ok:#18794E;--oks:#E9F6EF;--err:#A11A1F;--errs:#FDECEC}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}body.integre{background:transparent}
main{max-width:640px;margin:0 auto;padding:24px 16px 40px}.integre main{padding:8px 4px 16px}
.carte{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:clamp(18px,4vw,32px)}
h1{font-size:26px;line-height:1.15;margin:2px 0 6px}h2{font-size:18px;margin:22px 0 4px}.mut{color:var(--mut)}.small{font-size:14px}p{margin:8px 0}
label{display:block;font-weight:600;margin:14px 0 6px}
input[type=text],input[type=email],input[type=tel],input[type=date],select,textarea{width:100%;min-height:46px;padding:10px 12px;border:1px solid var(--bord);border-radius:10px;background:#fff;font:inherit;color:inherit}
textarea{min-height:92px;resize:vertical}
fieldset{border:0;padding:0;margin:24px 0 0}legend{font-weight:700;font-size:18px;padding:0;margin-bottom:8px}
.heures{display:grid;grid-template-columns:repeat(auto-fill,minmax(98px,1fr));gap:8px}.heures label{margin:0;position:relative}
.heures input{position:absolute;opacity:0;width:1px;height:1px}
.heures span{display:flex;align-items:center;justify-content:center;min-height:46px;border:1px solid var(--bord);border-radius:10px;background:#fff;cursor:pointer;font-weight:600}
.heures input:checked+span{background:var(--ink);color:#fff;border-color:var(--ink)}.heures input:focus-visible+span{outline:3px solid var(--acd);outline-offset:2px}
.btn{display:inline-flex;align-items:center;justify-content:center;text-align:center;min-height:48px;padding:8px 22px;border-radius:12px;border:0;background:var(--ink);color:#fff;font:inherit;font-weight:600;cursor:pointer;margin-top:18px;text-decoration:none}
.btn.sec{background:#fff;color:var(--ink);border:1px solid var(--bord)}:focus-visible{outline:3px solid var(--acd);outline-offset:2px}
.jours{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 0;padding:0;list-style:none}.jours a{display:inline-block;padding:6px 12px;border:1px solid var(--bord);border-radius:99px;color:var(--ink);text-decoration:none;font-size:14px}.jours a[aria-current]{background:var(--ink);color:#fff;border-color:var(--ink)}
.err{background:var(--errs);color:var(--err);border-radius:12px;padding:12px 14px;margin:14px 0;font-weight:600}.etat{background:var(--oks);color:var(--ok);border-radius:12px;padding:12px 14px;margin:0 0 14px;font-weight:700}
.piege{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;margin:16px 0}dt{color:var(--mut)}dd{margin:0;font-weight:600}
a{color:var(--acd)}footer{margin-top:16px;text-align:center;font-size:13px;color:var(--mut)}footer a{color:inherit}
</style>`;
function rvPage(titre, corps, { integre = false, script = false } = {}) {
  return `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${rvEsc(titre)}</title>${RV_STYLE}</head>` +
    `<body${integre ? ' class="integre"' : ""}><main>${corps}<footer>Rendez-vous en ligne par <a href="https://lmsdigital.ca" target="_blank" rel="noopener">LMS Digital</a></footer></main>${script ? '<script src="/r/rdv.js" defer></script>' : ""}</body></html>`;
}
export function rvPageMessage(titre, texte, site = null, lien = "") {
  return rvPage(titre + (site ? " · " + site.nom : ""), `<div class="carte">${site ? `<p class="mut small">${rvEsc(site.nom)}</p>` : ""}<h1>${rvEsc(titre)}</h1><p>${rvEsc(texte)}</p>${lien}</div>`);
}
const rvDomaine = site => { try { return (Array.isArray(site.domaines) ? site.domaines : JSON.parse(site.domaines || "[]"))[0] || ""; } catch { return ""; } };

/**
 * Page de réservation. v = { service, date, creneaux, jours, maintenant, erreur, champ, valeurs, integre }
 * Erreur d'un champ (v.champ : service, debut, nom, courriel, telephone) : le message (annoncé, role="alert") est sous le champ, qui est
 * marqué (aria-invalid), lié au message (aria-describedby) et focalisé au chargement (autofocus) ; une autre erreur reste en haut.
 * WCAG 3.3.1, 4.1.3 ; au cellulaire, le message est à l'écran avec le champ focalisé.
 */
export function rvPageReservation(site, reg, v) {
  const base = "/r/" + site.id, f = reg.fuseau, val = v.valeurs || {}, auj = rvLocal(v.maintenant, f).date;
  const message = v.erreur ? `<p class="err" role="alert" id="rv-erreur">${rvEsc(v.erreur)}</p>` : "";
  // champ des coordonnées : seulement si elles sont affichées (une journée sans heure libre les cache)
  const sous = k => v.erreur && v.champ === k && (["service", "debut"].includes(k) || v.creneaux.length) ? k : "", champErreur = sous(v.champ);
  const enErreur = k => champErreur === k ? ' aria-invalid="true" aria-describedby="rv-erreur" autofocus' : "", ici = k => (champErreur === k ? message : "");
  const cache = v.integre ? '<input type="hidden" name="integre" value="1">' : "";
  const lien = d => base + "?service=" + encodeURIComponent(v.service.id) + "&amp;date=" + d + (v.integre ? "&amp;integre=1" : "");
  const jours = v.jours.length
    ? `<p class="small mut" id="rv-jours-t">Prochaines journées avec des heures libres :</p><ul class="jours" aria-labelledby="rv-jours-t">${v.jours.map(d => `<li><a href="${lien(d)}"${d === v.date ? ' aria-current="date"' : ""}>${rvEsc(rvJourCourt(d))}</a></li>`).join("")}</ul>`
    : `<p class="small mut">Aucune heure libre dans les prochaines semaines en ligne. Communiquez directement avec ${rvEsc(site.nom)}.</p>`;
  const choix = `<form id="rv-choix" method="get" action="${base}">${cache}<h2>1. Service et date</h2>
<label for="rv-service">Service</label><select id="rv-service" name="service"${enErreur("service")}>${reg.services.map(s => `<option value="${rvEsc(s.id)}"${s.id === v.service.id ? " selected" : ""}>${rvEsc(s.nom)} (${rvDuree(s.duree_min)})</option>`).join("")}</select>${ici("service")}
<label for="rv-date">Date</label><input id="rv-date" type="date" name="date" value="${rvEsc(v.date)}" min="${auj}" max="${rvPlusJours(auj, reg.horizon_j)}" required>
<button class="btn sec">Voir les heures libres</button>${jours}</form>`;
  const ferie = v.date ? rvFerie(reg, v.date) : "";
  const heures = v.creneaux.length
    ? v.creneaux.map((c, i) => `<label><input type="radio" name="debut" value="${c.debut}"${i ? "" : " required"}${c.debut === val.debut ? " checked" : ""}><span>${c.heure}</span></label>`).join("")
    : `<p class="mut">${ferie ? `Jour férié (${rvEsc(ferie)}) : aucune heure ce jour-là.` : "Aucune heure libre ce jour-là."} Choisissez une autre date.</p>`;
  const resa = v.date ? `<form id="rv-reserver" method="post" action="${base}">${cache}<input type="hidden" name="service" value="${rvEsc(v.service.id)}">
<fieldset${champErreur === "debut" ? ' aria-describedby="rv-erreur"' : ""}><legend id="rv-legende">2. Heure · ${rvEsc(rvJourLong(v.date))}</legend>${ici("debut")}<div class="heures" id="rv-heures">${heures}</div><p class="small mut">Heures en ${RV_FUSEAUX[f]}.</p></fieldset>
<div id="rv-coord"${v.creneaux.length ? "" : " hidden"}><fieldset><legend>3. Vos coordonnées</legend>
<label for="rv-nom">Nom</label><input id="rv-nom" type="text" name="nom" autocomplete="name" required maxlength="120" value="${rvEsc(val.nom)}"${enErreur("nom")}>${ici("nom")}
<label for="rv-courriel">Courriel</label><input id="rv-courriel" type="email" name="courriel" autocomplete="email" required maxlength="160" value="${rvEsc(val.courriel)}"${enErreur("courriel")}>${ici("courriel")}
<label for="rv-tel">Téléphone</label><input id="rv-tel" type="tel" name="telephone" autocomplete="tel" required maxlength="40" value="${rvEsc(val.telephone)}"${enErreur("telephone")}>${ici("telephone")}
<label for="rv-note">Note <span class="mut">(facultatif)</span></label><textarea id="rv-note" name="note" maxlength="1000" placeholder="Adresse, précisions utiles…">${rvEsc(val.note)}</textarea>
<div class="piege" aria-hidden="true"><label for="rv-site-web">Ne pas remplir ce champ</label><input id="rv-site-web" type="text" name="site_web" tabindex="-1" autocomplete="off"></div></fieldset>
<button class="btn">Réserver</button>
<p class="small mut">Vous recevrez une confirmation par courriel, avec un lien pour annuler. Vos coordonnées servent seulement à ce rendez-vous : elles sont transmises à ${rvEsc(site.nom)} et effacées 90 jours après la date du rendez-vous.</p></div></form>` : "";
  const tete = `<p class="mut small">Prendre rendez-vous</p><h1>${rvEsc(site.nom)}</h1>${reg.adresse ? `<p class="mut">${rvEsc(reg.adresse)}</p>` : ""}`;
  return rvPage("Prendre rendez-vous · " + site.nom, `<div class="carte">${tete}${champErreur ? "" : message}${choix}${resa}</div>`, { integre: v.integre, script: true });
}
function rvRecap(rdv, f, adresse) {
  const d = Date.parse(rdv.debut);
  return `<dl><dt>Service</dt><dd>${rvEsc(rdv.service)}</dd><dt>Date</dt><dd>${rvEsc(rvDateLongue(d, f))}</dd><dt>Heure</dt><dd>${rvHeureDe(d, f)} à ${rvHeureDe(Date.parse(rdv.fin), f)} (${RV_FUSEAUX[f]})</dd>${adresse ? `<dt>Adresse</dt><dd>${rvEsc(adresse)}</dd>` : ""}</dl>`;
}
export function rvPageConfirmee(site, reg, rdv, lienAnnuler, integre = false) {
  const dom = rvDomaine(site);
  return rvPage("Rendez-vous confirmé · " + site.nom, `<div class="carte"><p class="etat" role="status">Rendez-vous confirmé</p><h1>${rvEsc(site.nom)}</h1>${rvRecap(rdv, reg.fuseau, reg.adresse)}
<p>Une confirmation part à <b>${rvEsc(rdv.courriel)}</b>. Rien reçu d'ici quelques minutes ? Regardez dans les courriels indésirables.</p>
<p>Un empêchement ? <a href="${rvEsc(lienAnnuler)}">Annuler ce rendez-vous</a></p>${!integre && dom ? `<a class="btn sec" href="https://${rvEsc(dom)}">Retour au site</a>` : ""}</div>`, { integre });
}
/** etat : confirmer (GET), annule (après POST), deja, passe. */
export function rvPageAnnulation(site, f, rdv, etat, action = "") {
  const autre = `<a class="btn sec" href="/r/${rvEsc(site.id)}">Prendre un autre rendez-vous</a>`;
  const t = {
    confirmer: ["Annuler votre rendez-vous ?", `<p>Le créneau sera libéré et ${rvEsc(site.nom)} sera avisé.</p><form method="post" action="${rvEsc(action)}"><button class="btn">Oui, annuler mon rendez-vous</button></form>`],
    annule: ["Votre rendez-vous est annulé", `<p>${rvEsc(site.nom)} est avisé. Merci de nous avoir prévenus.</p>${autre}`],
    deja: ["Ce rendez-vous est déjà annulé", `<p>Rien d'autre à faire.</p>${autre}`],
    passe: ["Ce rendez-vous est passé", `<p>Il ne peut plus être annulé en ligne. Pour toute question, communiquez avec ${rvEsc(site.nom)}.</p>`]
  }[etat];
  return rvPage(t[0] + " · " + site.nom, `<div class="carte">${etat === "annule" ? '<p class="etat" role="status">Annulation faite</p>' : ""}<p class="mut small">${rvEsc(site.nom)}</p><h1>${t[0]}</h1>${rvRecap(rdv, f, rdv.adresse)}${t[1]}</div>`);
}

/** Amélioration légère (facultative) : heures libres rafraîchies sans recharger quand le service ou la date change. */
export const RV_SCRIPT = `(function(){"use strict";
var g=document.getElementById("rv-choix"),f=document.getElementById("rv-reserver");if(!g||!f||!window.fetch)return;
var z=document.getElementById("rv-heures"),l=document.getElementById("rv-legende"),k=document.getElementById("rv-coord"),n=0;
function esc(s){return String(s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
g.addEventListener("change",function(){var s=g.elements.service.value,d=g.elements.date.value,m=++n;if(!s||!/^\\d{4}-\\d{2}-\\d{2}$/.test(d))return;z.setAttribute("aria-busy","true");
fetch(g.getAttribute("action")+"/creneaux?service="+encodeURIComponent(s)+"&date="+d,{headers:{Accept:"application/json"}}).then(function(r){return r.json()}).then(function(j){if(m!==n)return;if(!j.ok){g.submit();return}
f.elements.service.value=s;l.textContent="2. Heure · "+j.date_longue;
z.innerHTML=j.creneaux.length?j.creneaux.map(function(c,i){return'<label><input type="radio" name="debut" value="'+esc(c.debut)+'"'+(i?"":" required")+"><span>"+esc(c.heure)+"</span></label>"}).join(""):'<p class="mut">'+(j.ferie?"Jour férié ("+esc(j.ferie)+")\\u00a0: aucune heure ce jour-là.":"Aucune heure libre ce jour-là.")+' Choisissez une autre date.</p>';
if(k)k.hidden=!j.creneaux.length;z.removeAttribute("aria-busy");try{var u=new URL(location.href);u.searchParams.set("service",s);u.searchParams.set("date",d);history.replaceState(null,"",u)}catch(e){}}).catch(function(){g.submit()})})})();`;

/* ------------------------------------------------------------------ courriels */
function rvQuand(rdv, f) {
  const d = Date.parse(rdv.debut);
  return { date: rvDateLongue(d, f), court: rvDateCourte(d, f), heure: rvHeureDe(d, f), fin: rvHeureDe(Date.parse(rdv.fin), f), fuseau: RV_FUSEAUX[f] };
}
/** Pied des courriels au client du commerce (LCAP : nom, adresse postale et coordonnées du commerce, LMS qui envoie pour lui, « ARRÊT »). */
const rvPied = site => piedCommerce(site, "ses rendez-vous", "Vous recevez ce courriel parce que vous avez pris rendez-vous en ligne.",
  "Vos coordonnées servent seulement à ce rendez-vous et sont effacées 90 jours après sa date.");
const rvPrenom = nom => String(nom || "").split(/\s+/)[0];
const rvLignes = l => l.filter(x => x !== null && x !== undefined).join("\n");
export function rvCourrielClient(site, reg, rdv, lienAnnuler) {
  const q = rvQuand(rdv, reg.fuseau);
  return { objet: `Rendez-vous confirmé · ${site.nom} · ${q.court} à ${q.heure}`, corps: rvLignes([
    `Bonjour ${rvPrenom(rdv.nom)},`, "", `Votre rendez-vous avec ${site.nom} est confirmé.`, "",
    `Service : ${rdv.service}`, `Date : ${q.date}`, `Heure : ${q.heure} à ${q.fin} (${q.fuseau})`, reg.adresse ? `Adresse : ${reg.adresse}` : null, "",
    `Un empêchement ? Annulez en un clic : ${lienAnnuler}`, `Une question ? Répondez à ce courriel : il ira directement à ${site.nom}.`, "", rdv.rappel ? "Vous recevrez un rappel la veille." : null, rdv.rappel ? "" : null, rvPied(site)]) };
}
export function rvCourrielCommerce(site, reg, rdv) {
  const q = rvQuand(rdv, reg.fuseau);
  return { objet: `Nouveau rendez-vous · ${q.court} à ${q.heure} · ${rdv.nom}`, corps: rvLignes([
    "Nouveau rendez-vous pris en ligne.", "", `Service : ${rdv.service}`, `Date : ${q.date}`, `Heure : ${q.heure} à ${q.fin} (${q.fuseau})`, "",
    `Nom : ${rdv.nom}`, `Courriel : ${rdv.courriel}`, `Téléphone : ${rdv.telephone || "—"}`, rdv.note ? `Note : ${rdv.note}` : null, "",
    `Répondez directement à ce courriel pour écrire à ${rdv.nom}.`, "Pour annuler à sa place, écrivez à info@lmsdigital.ca : le client sera avisé.", "", "—", "Rendez-vous en ligne par LMS Digital · lmsdigital.ca"]) };
}
function rvCourrielRappel(site, f, rdv, adresse, maintenant) {
  const q = rvQuand(rdv, f), quand = rvLocal(Date.parse(rdv.debut), f).date === rvLocal(maintenant, f).date ? "aujourd'hui" : "demain";
  return { objet: `Rappel : rendez-vous ${quand} à ${q.heure} · ${site.nom}`, corps: rvLignes([
    `Bonjour ${rvPrenom(rdv.nom)},`, "", `Petit rappel : votre rendez-vous avec ${site.nom} est ${quand}.`, "",
    `Service : ${rdv.service}`, `Date : ${q.date}`, `Heure : ${q.heure} à ${q.fin} (${q.fuseau})`, adresse ? `Adresse : ${adresse}` : null, "",
    "Un empêchement ? Utilisez le lien d'annulation de votre courriel de confirmation, ou répondez à ce courriel pour prévenir " + site.nom + ".", "", rvPied(site)]) };
}
function rvCourrielAnnulation(site, f, rdv, parLms) {
  const q = rvQuand(rdv, f);
  return { objet: `Rendez-vous annulé · ${q.court} à ${q.heure} · ${rdv.nom}`, corps: rvLignes([
    parLms ? `LMS Digital a annulé ce rendez-vous à votre demande. ${rdv.nom} est avisé par courriel.` : `${rdv.nom} a annulé son rendez-vous.`, "",
    `Service : ${rdv.service}`, `Date : ${q.date}`, `Heure : ${q.heure} à ${q.fin} (${q.fuseau})`, `Téléphone : ${rdv.telephone || "—"}`, "",
    "Le créneau est de nouveau offert en ligne.", "", "—", "Rendez-vous en ligne par LMS Digital · lmsdigital.ca"]) };
}
function rvCourrielAnnulationClient(site, f, rdv, origine) {
  const q = rvQuand(rdv, f);
  return { objet: `Rendez-vous annulé · ${site.nom} · ${q.court} à ${q.heure}`, corps: rvLignes([
    `Bonjour ${rvPrenom(rdv.nom)},`, "", `Votre rendez-vous avec ${site.nom} du ${q.date} à ${q.heure} est annulé.`, "",
    `Pour en prendre un autre : ${origine}/r/${site.id}`, `Une question ? Répondez à ce courriel : il ira directement à ${site.nom}.`, "", rvPied(site)]) };
}

/** Réserve une place dans le plafond quotidien de courriels (compteur atomique). reserve : places gardées pour les confirmations. */
async function rvQuota(env, reserve = 0) {
  const plafond = Math.max(1, (Number(env.RDV_COURRIELS_JOUR) || RV_COURRIELS_JOUR) - reserve);
  const r = await env.DB.prepare(RV_SQL_QUOTA).bind(new Date().toISOString().slice(0, 10), plafond).run();
  return !!(r && r.meta && r.meta.changes);
}
async function rvEnvoyer(env, o, msg, reserve = 0) {
  if (!env.ZEPTO_TOKEN) return { saute: true };
  if (!(await rvQuota(env, reserve))) { console.log("Rendez-vous : plafond quotidien de courriels atteint, envoi sauté :", msg.objet); return { plafond: true }; }
  return o.envoyerCourriel(env, msg);
}

/* ------------------------------------------------------------------ réponses */
const rvJson = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra } });
function rvHtml(html, status = 200, site = null) {
  const o = site ? " " + [...originesSite(site)].join(" ") : "";
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
    // Intégrable seulement dans les pages du site du client (et l'aperçu) ; aucune ressource externe.
    "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'${o}; frame-ancestors 'self'${o}` } });
}
const rvIntrouvable = () => rvHtml(rvPageMessage("Prise de rendez-vous introuvable", "Ce lien n'est pas valide."), 404);
function rvCors(site, origine) {
  return site && originesSite(site).has(origine)
    ? { "Access-Control-Allow-Origin": origine, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Accept", "Access-Control-Max-Age": "86400", "Vary": "Origin" }
    : { "Vary": "Origin" };
}

/* ------------------------------------------------------------------ routes publiques */
/** Rendez-vous confirmés autour d'une période (pour retirer les heures prises). */
async function rvOccupes(env, siteId, de, a) {
  const { results } = await env.DB.prepare(RV_SQL_OCCUPES).bind(siteId, new Date(de).toISOString(), new Date(a).toISOString()).all();
  return results || [];
}
/** Prochaines journées avec au moins une heure libre (6 au plus, sur 31 jours) et rendez-vous occupés de la période. */
async function rvPeriode(env, site, reg, service, maintenant, dateVoulue) {
  const auj = rvLocal(maintenant, reg.fuseau).date, dernier = rvPlusJours(auj, Math.min(reg.horizon_j, 31));
  const fin = Math.max(Date.parse(dernier + "T00:00:00Z"), dateVoulue ? Date.parse(dateVoulue + "T00:00:00Z") : 0) + 2 * 864e5;
  const occupes = await rvOccupes(env, site.id, maintenant, fin);
  const jours = [];
  for (let d = auj; d <= dernier && jours.length < 6; d = rvPlusJours(d, 1)) if (rvCreneaux(reg, service, d, maintenant, occupes, 1).length) jours.push(d);
  return { jours, occupes };
}
async function rvRendre(env, site, reg, { service, date, erreur = "", champ = "", valeurs = null, integre = false }, status = 200) {
  const maintenant = Date.now(), svc = service || reg.services[0];
  const { jours, occupes } = await rvPeriode(env, site, reg, svc, maintenant, date);
  const d = date || jours[0] || "";
  const creneaux = d ? rvCreneaux(reg, svc, d, maintenant, occupes) : [];
  return rvHtml(rvPageReservation(site, reg, { service: svc, date: d, creneaux, jours, maintenant, erreur, champ, valeurs, integre }), status, site);
}

async function rvCreneauxJson(req, env, site, reg, h) {
  const u = new URL(req.url), svc = rvService(reg, u.searchParams.get("service") || (reg.services.length === 1 ? reg.services[0].id : ""));
  const services = reg.services;
  if (!svc) return rvJson({ ok: false, erreur: "Service inconnu.", services }, 400, h);
  const date = u.searchParams.get("date") || "";
  if (!rvDateValide(date)) return rvJson({ ok: false, erreur: "Date invalide (AAAA-MM-JJ).", services }, 400, h);
  const maintenant = Date.now(), jour0 = Date.parse(date + "T00:00:00Z");
  const creneaux = rvCreneaux(reg, svc, date, maintenant, await rvOccupes(env, site.id, Math.max(maintenant, jour0 - 864e5), jour0 + 2 * 864e5));
  return rvJson({ ok: true, site: site.id, service: svc, date, date_longue: rvJourLong(date), fuseau: reg.fuseau,
    creneaux: creneaux.map(c => ({ debut: c.debut, fin: c.fin, heure: c.heure })), ferie: rvFerie(reg, date) || null, services }, 200, h);
}

async function rvReserver(req, env, ctx, o, site, reg, h) {
  const enJson = (req.headers.get("Accept") || "").includes("application/json") || (req.headers.get("Content-Type") || "").includes("application/json");
  const origine = req.headers.get("Origin") || "", soi = new URL(req.url).origin;
  // Les navigateurs envoient Origin pour tout formulaire POST : notre page, ou un domaine du site du client.
  if (origine !== soi && !originesSite(site).has(origine)) return enJson ? rvJson({ ok: false, erreur: "Origine non autorisée." }, 403, h) : rvHtml(rvPageMessage("Réservation refusée", "Cette page n'est pas autorisée à réserver pour ce commerce.", site), 403, site);
  const brut = await fiLireBorne(req, 3 * RV_MAX_OCTETS);       // lecture bornée (fiabilite.js)
  if (brut === null || brut.length > RV_MAX_OCTETS) return enJson ? rvJson({ ok: false, erreur: "Formulaire trop long." }, 413, h) : rvHtml(rvPageMessage("Réservation refusée", "Formulaire trop long.", site), 413, site);
  let b;
  try { b = (req.headers.get("Content-Type") || "").includes("application/json") ? JSON.parse(brut) : Object.fromEntries(new URLSearchParams(brut)); }
  catch { b = null; }
  const { d, piege, erreur, champ } = rvChamps(b);
  const integre = !!(b && (b.integre === "1" || b.integre === true)), retour = rvRetourSur(site, b && b._retour);
  const echec = (status, message, date, ch = "") => enJson ? rvJson({ ok: false, erreur: message, ...(ch ? { champ: ch } : {}) }, status, h)
    : rvRendre(env, site, reg, { service: rvService(reg, d && d.service), date, erreur: message, champ: ch, valeurs: d, integre }, status);
  if (piege) return enJson ? rvJson({ ok: true }, 200, h) : retour ? Response.redirect(retour, 303)      // robot : on fait semblant
    : rvHtml(rvPageMessage("Merci", "Votre demande est reçue.", site), 200, site);
  const t = Date.parse(d && d.debut), dateChoisie = isFinite(t) ? rvLocal(t, reg.fuseau).date : "";
  if (erreur) return echec(400, erreur, dateChoisie, champ);           // la journée de l'heure choisie : l'heure reste cochée
  const svc = rvService(reg, d.service);
  if (!svc) return echec(400, "Service inconnu : choisissez-en un dans la liste.", "", "service");
  const maintenant = Date.now();
  if (!isFinite(t)) return echec(400, "Heure invalide : choisissez-en une dans la liste.", "", "debut");
  const date = dateChoisie, debut = new Date(t).toISOString();
  const c = rvCreneaux(reg, svc, date, maintenant).find(x => x.debut === debut);
  if (!c) return echec(409, "Cette heure n'est pas offerte. Choisissez-en une autre.", date, "debut");
  const [ipHash, empreinte] = await Promise.all([o.hacher(fiIp(req), env.SEL_IP), dsbEmpreinte(d.courriel)]);      // IPv6 : préfixe /64 (fiabilite.js)
  const lim = await env.DB.prepare(RV_SQL_LIMITES).bind(site.id, d.courriel, new Date(maintenant).toISOString(), ipHash, new Date(maintenant - 3600e3).toISOString(), empreinte).first();
  if (lim && lim.par_courriel >= RV_MAX_PAR_COURRIEL) return echec(429, `Vous avez déjà ${RV_MAX_PAR_COURRIEL} rendez-vous à venir avec ${site.nom}. Annulez-en un ou communiquez directement avec le commerce.`, date);
  if (lim && lim.par_ip >= RV_MAX_PAR_IP_HEURE) return echec(429, `Trop de réservations depuis cet appareil. Réessayez dans une heure, ou communiquez directement avec ${site.nom}.`, date);
  const jeton = [...crypto.getRandomValues(new Uint8Array(20))].map(x => x.toString(16).padStart(2, "0")).join("");
  const id = "rv_" + [...crypto.getRandomValues(new Uint8Array(8))].map(x => x.toString(16).padStart(2, "0")).join("");
  // Rappel la veille : pas pour un rendez-vous pris moins de 30 h d'avance (la confirmation suffit), ni pour une personne désabonnée
  // de ce commerce (non essentiel, desabo.js) ; la confirmation ne le promet alors pas, et le rendez-vous est noté sans rappel.
  const rappel = t - maintenant >= RV_RAPPEL_MIN_H * 3600e3 && !(lim && lim.desabonne);
  const rdv = { id, service: svc.nom, debut, fin: c.fin, nom: d.nom, courriel: d.courriel, telephone: d.telephone, note: d.note, rappel };
  let res;
  try {
    res = await env.DB.prepare(RV_SQL_INSERER).bind(id, site.id, svc.nom, debut, c.fin, d.nom, d.courriel, d.telephone || null, d.note || null,
      await o.hacher(jeton, "rdv"), rappel ? 0 : 2, ipHash, new Date(maintenant).toISOString()).run();
  } catch (e) {
    if (!/UNIQUE/i.test(String(e && e.message))) throw e;
    res = { meta: { changes: 0 } };
  }
  if (!res.meta || !res.meta.changes) return echec(409, "Cette heure vient d'être réservée par quelqu'un d'autre. Choisissez-en une autre.", date, "debut");
  const lienAnnuler = new URL(req.url).origin + "/r/" + site.id + "/annuler/" + jeton;
  const cc = rvCourrielClient(site, reg, rdv, lienAnnuler), cm = rvCourrielCommerce(site, reg, rdv);
  ctx.waitUntil((async () => {
    // public : réservation d'un visiteur anonyme, dans la part des visiteurs du plafond commun (envois.js)
    await rvEnvoyer(env, o, { a: rdv.courriel, nom: rdv.nom, objet: cc.objet, corps: cc.corps, repondreA: site.courriel, repondreNom: site.nom, priorite: "critique", public: true,
      desabo: { site: site.id, type: "rdv_confirmation" } });          // essentiel (desabo.js › DSB_TYPES) : part toujours, avec le lien « Se désabonner »
    await rvEnvoyer(env, o, { a: site.courriel, nom: site.nom, objet: cm.objet, corps: cm.corps, repondreA: rdv.courriel, repondreNom: rdv.nom, priorite: "normal", public: true });
  })().catch(e => console.log("Rendez-vous " + site.id + " : courriels :", e && e.message)));
  if (enJson) return rvJson({ ok: true, rdv: { id, service: svc.nom, debut, fin: c.fin, date: rvDateLongue(t, reg.fuseau), heure: c.heure }, annuler: lienAnnuler }, 201, h);
  if (retour) return Response.redirect(retour, 303);
  return rvHtml(rvPageConfirmee(site, reg, rdv, lienAnnuler, integre), 200, site);
}

async function rvAnnulation(req, env, ctx, o, id, jeton) {
  const invalide = () => rvHtml(rvPageMessage("Lien d'annulation invalide", "Ce lien n'est pas valide. Pour annuler, répondez au courriel de confirmation."), 404);
  if (!/^[0-9a-f]{40}$/.test(jeton)) return invalide();
  await o.assurerTables(env);
  const r = await env.DB.prepare(RV_SQL_PAR_JETON).bind(id, await o.hacher(jeton, "rdv")).first();
  if (!r) return invalide();
  const site = { id: r.site_id, nom: r.site_nom, courriel: r.site_courriel, domaines: r.site_domaines, adresse: r.site_adresse || null }, f = rvFuseau(r.fuseau);
  const page = (etat, status = 200) => rvHtml(rvPageAnnulation(site, f, r, etat, "/r/" + id + "/annuler/" + jeton), status, site);
  if (r.statut !== "confirme") return page("deja");
  if (Date.parse(r.debut) <= Date.now()) return page("passe");
  if (req.method !== "POST") return page("confirmer");
  const u = await env.DB.prepare(RV_SQL_ANNULER).bind(r.id).run();
  if (!u.meta || !u.meta.changes) return page("deja");
  const c = rvCourrielAnnulation(site, f, r, false);
  ctx.waitUntil(rvEnvoyer(env, o, { a: site.courriel, nom: site.nom, objet: c.objet, corps: c.corps, repondreA: r.courriel, repondreNom: r.nom, priorite: "normal", public: true })
    .catch(e => console.log("Annulation " + r.id + " :", e && e.message)));
  return page("annule");
}

/* ------------------------------------------------------------------ administration */
async function rvAdminReglages(req, env, o) {
  if (!(await o.autorise(req, env))) return rvJson({ ok: false, erreur: "Clé invalide." }, 401);
  await o.assurerTables(env);
  if (req.method === "POST") {
    let b; try { b = await req.json(); } catch { b = null; }
    const { reglages: g, erreur } = rvValiderReglages(b);
    if (erreur) return rvJson({ ok: false, erreur }, 400);
    const s = await env.DB.prepare("SELECT id, nom, adresse FROM sites WHERE id = ?1").bind(g.site_id).first();
    if (!s) return rvJson({ ok: false, erreur: "Site introuvable : créez d'abord sa fiche (POST /admin/sites)." }, 404);
    // LCAP : les courriels aux clients du commerce donnent son adresse postale ; pas d'activation sans elle.
    if (g.actif && !s.adresse) return rvJson({ ok: false, erreur: RV_SANS_ADRESSE }, 400);
    await env.DB.prepare(RV_SQL_REGLER).bind(g.site_id, g.actif, JSON.stringify(g.services), JSON.stringify(g.horaires), JSON.stringify(g.conges),
      g.pas_min, g.delai_h, g.horizon_j, g.fuseau, g.adresse, new Date().toISOString(), g.feries ? 1 : 0, g.feries_26dec ? 1 : 0).run();
    return rvJson({ ok: true, reglages: g, lien: new URL(req.url).origin + "/r/" + g.site_id });
  }
  const voulu = new URL(req.url).searchParams.get("site");
  const { results } = await env.DB.prepare(RV_SQL_REGLAGES).all();
  const liste = (results || []).filter(x => !voulu || x.site_id === voulu).map(x => ({ ...rvDepuisLigne(x), maj: x.maj }));
  return rvJson({ ok: true, reglages: liste });
}
async function rvAdminListe(req, env, o) {
  if (!(await o.autorise(req, env))) return rvJson({ ok: false, erreur: "Clé invalide." }, 401);
  await o.assurerTables(env);
  const maintenant = new Date(), origine = new URL(req.url).origin;
  const { results: ss } = await env.DB.prepare("SELECT id, nom, domaines, actif, adresse FROM sites ORDER BY nom").all();
  const { results: gs } = await env.DB.prepare(RV_SQL_REGLAGES).all();
  const { results: rs } = await env.DB.prepare(RV_SQL_A_VENIR).bind(maintenant.toISOString()).all();
  const q = await env.DB.prepare(RV_SQL_QUOTA_LIRE).bind(maintenant.toISOString().slice(0, 10)).first();
  const regDe = Object.fromEntries((gs || []).map(x => [x.site_id, rvDepuisLigne(x)]));
  const sites = (ss || []).map(s => {
    const reg = regDe[s.id] || null, f = reg ? reg.fuseau : "America/Toronto";
    const rdv = (rs || []).filter(r => r.site_id === s.id).map(r => ({ ...r, quand: rvDateCourte(Date.parse(r.debut), f) + ", " + rvHeureDe(Date.parse(r.debut), f) + " à " + rvHeureDe(Date.parse(r.fin), f) }));
    return { id: s.id, nom: s.nom, actif: s.actif, adresse: s.adresse || null, ...(reg && reg.actif && !s.adresse ? { avertissement: RV_SANS_ADRESSE } : {}), lien: origine + "/r/" + s.id, reglages: reg, rdv };
  });
  return rvJson({ ok: true, courriels: { jour: maintenant.toISOString().slice(0, 10), n: q ? q.n : 0, plafond: Number(env.RDV_COURRIELS_JOUR) || RV_COURRIELS_JOUR, actifs: !!env.ZEPTO_TOKEN }, sites });
}
async function rvAdminAnnuler(req, env, ctx, o) {
  if (!(await o.autorise(req, env))) return rvJson({ ok: false, erreur: "Clé invalide." }, 401);
  let b; try { b = await req.json(); } catch { b = null; }
  if (!b || typeof b.id !== "string" || b.id.length > 40) return rvJson({ ok: false, erreur: "Rendez-vous invalide." }, 400);
  await o.assurerTables(env);
  const r = await env.DB.prepare(RV_SQL_PAR_ID).bind(b.id).first();
  if (!r) return rvJson({ ok: false, erreur: "Rendez-vous introuvable." }, 404);
  const u = r.statut === "confirme" ? await env.DB.prepare(RV_SQL_ANNULER).bind(r.id).run() : null;
  if (!u || !u.meta || !u.meta.changes) return rvJson({ ok: false, erreur: "Ce rendez-vous est déjà annulé." }, 409);
  const site = { id: r.site_id, nom: r.site_nom, courriel: r.site_courriel, domaines: r.site_domaines, adresse: r.site_adresse || null }, f = rvFuseau(r.fuseau);
  const cc = rvCourrielAnnulationClient(site, f, r, new URL(req.url).origin), cm = rvCourrielAnnulation(site, f, r, true);
  ctx.waitUntil((async () => {
    await rvEnvoyer(env, o, { a: r.courriel, nom: r.nom, objet: cc.objet, corps: cc.corps, repondreA: site.courriel, repondreNom: site.nom, priorite: "critique",
      desabo: { site: site.id, type: "rdv_annulation" } });            // essentiel : sans cet avis, le client se déplacerait pour rien
    await rvEnvoyer(env, o, { a: site.courriel, nom: site.nom, objet: cm.objet, corps: cm.corps, repondreA: r.courriel, repondreNom: r.nom, priorite: "normal" });
  })().catch(e => console.log("Annulation " + r.id + " :", e && e.message)));
  return rvJson({ ok: true });
}

/** Routeur du module : null si la route n'est pas à lui. */
export async function rvRouter(req, env, ctx, o) {
  const url = new URL(req.url), p = url.pathname, m = req.method;
  if (p === "/admin/rdv" && m === "GET") return rvAdminListe(req, env, o);
  if (p === "/admin/rdv/annuler" && m === "POST") return rvAdminAnnuler(req, env, ctx, o);
  if (p === "/admin/rdv-reglages" && (m === "GET" || m === "POST")) return rvAdminReglages(req, env, o);
  if (p === "/r/rdv.js" && m === "GET") return new Response(RV_SCRIPT, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
  const r = p.match(/^\/r\/([^/]+)(?:\/(creneaux)|\/annuler\/([^/]+))?\/?$/);
  if (!r || !["GET", "POST", "OPTIONS"].includes(m)) return null;
  const id = r[1];
  if (!ID_SITE.test(id)) return rvIntrouvable();
  if (r[3] !== undefined) return m === "OPTIONS" ? new Response(null, { status: 403 }) : rvAnnulation(req, env, ctx, o, id, r[3]);
  await o.assurerTables(env);
  const row = await env.DB.prepare(RV_SQL_SITE).bind(id).first();
  const site = row && Number(row.site_actif) ? { id: row.id, nom: row.nom, domaines: row.domaines, courriel: row.courriel, adresse: row.site_adresse || null } : null;
  const reg = site ? rvDepuisLigne({ ...row, actif: row.rv_actif }) : null;
  const h = rvCors(site, req.headers.get("Origin") || "");
  if (m === "OPTIONS") return reg && h["Access-Control-Allow-Origin"] ? new Response(null, { status: 204, headers: h }) : new Response(null, { status: 403 });
  const enJson = r[2] || (req.headers.get("Accept") || "").includes("application/json");
  if (!reg) return enJson ? rvJson({ ok: false, erreur: "Prise de rendez-vous introuvable." }, 404, h) : rvIntrouvable();
  if (!reg.actif) return enJson ? rvJson({ ok: false, erreur: "La prise de rendez-vous en ligne est en pause." }, 403, h)
    : rvHtml(rvPageMessage("Prise de rendez-vous en pause", `La prise de rendez-vous en ligne est en pause. Communiquez directement avec ${site.nom}.`, site), 200, site);
  if (r[2]) return m === "GET" ? rvCreneauxJson(req, env, site, reg, h) : rvJson({ ok: false, erreur: "Méthode non permise." }, 405, h);
  if (m === "POST") return rvReserver(req, env, ctx, o, site, reg, h);
  const u = url.searchParams, date = u.get("date") || "";
  return rvRendre(env, site, reg, { service: rvService(reg, u.get("service")), date: rvDateValide(date) ? date : "", integre: u.get("integre") === "1" });
}

/* ------------------------------------------------------------------ tâches planifiées */
/** Rappels environ 24 h avant (aux 5 minutes) : quelques-uns par passage, une seule fois chacun. */
export async function rvRappels(env, o, maintenant = Date.now()) {
  if (!env.ZEPTO_TOKEN) return { saute: "sans_courriel" };
  await o.assurerTables(env);
  const { results } = await env.DB.prepare(RV_SQL_RAPPELS).bind(new Date(maintenant + 2 * 3600e3).toISOString(), new Date(maintenant + 24 * 3600e3).toISOString(), RV_RAPPELS_LOT).all();
  let envoyes = 0, exclus = 0;
  // Plafond commun (envois.js) : un rappel est « normal » ; au plafond, il attend le prochain passage (pas la file d'attente).
  if ((results || []).length && !(await envoisPossible(env, "normal"))) { console.log("Rappels de rendez-vous : plafond commun des courriels atteint, reprise au prochain passage."); return { envoyes, plafond: true }; }
  for (const r of results || []) {
    if (!(await rvQuota(env, RV_RESERVE_CONFIRMATIONS))) { console.log("Rappels de rendez-vous : plafond quotidien atteint, reprise demain."); break; }
    const pris = await env.DB.prepare(RV_SQL_RAPPEL_PRIS).bind(r.id).run();
    if (!pris.meta || !pris.meta.changes) continue;                 // déjà pris par un autre passage
    const site = { id: r.site_id, nom: r.site_nom, courriel: r.site_courriel, domaines: r.site_domaines, adresse: r.site_adresse || null }, c = rvCourrielRappel(site, rvFuseau(r.fuseau), r, r.adresse, maintenant);
    // Non essentiel (desabo.js › DSB_TYPES) : jamais envoyé à une personne désabonnée de ce commerce (une lecture D1, dans envoyerCourriel).
    const res = await o.envoyerCourriel(env, { a: r.courriel, nom: r.nom, objet: c.objet, corps: c.corps, repondreA: site.courriel, repondreNom: site.nom, priorite: "normal", differer: false,
      desabo: { site: site.id, type: "rdv_rappel" } });
    if (res && res.plafond) { await env.DB.prepare(RV_SQL_RAPPEL_RENDRE).bind(r.id).run(); console.log("Rappels de rendez-vous : plafond commun atteint, reprise au prochain passage."); break; }
    if (res && res.exclu) exclus++;                                 // désabonné : rappel retenu, compté fait (jamais renvoyé)
    else if (res && res.ok) envoyes++; else console.log("Rappel " + r.id + " :", res && (res.status + " " + (res.detail || "")));
  }
  return exclus ? { envoyes, exclus } : { envoyes };
}
/** Purge quotidienne : rendez-vous 90 jours après leur date, annulations dès que la date est passée, compteurs de plus de 7 jours. */
export async function rvPurger(env, maintenant = Date.now()) {
  await env.DB.prepare("DELETE FROM rdv WHERE debut < ?1 OR (statut = 'annule' AND debut < ?2)").bind(new Date(maintenant - RV_RETENTION_JOURS * 864e5).toISOString(), new Date(maintenant).toISOString()).run();
  await env.DB.prepare("DELETE FROM rdv_envois WHERE jour < ?1").bind(new Date(maintenant - 7 * 864e5).toISOString().slice(0, 10)).run();
}
