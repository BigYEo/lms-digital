/**
 * Surveillance des sites clients et rapport mensuel automatique (forfaits Hébergement, Tranquillité et SEO local).
 *
 * Aux 5 minutes (cron « *\/5 ») : au plus SV_LOT sites par passage, en rotation (le plus ancien d'abord ; un site qui
 *   vient d'échouer passe en premier). Requête HEAD vers https://<domaine>/ (GET si HEAD est refusé), délai court,
 *   sans suivre les redirections (une redirection prouve que le serveur répond).
 *   - Seule une réponse de l'hébergeur LMS (en-tête X-LMS-Site) compte comme « en ligne ».
 *   - Un site ne compte qu'une fois vu en ligne (état « attente » avant) : un domaine pas encore branché n'alerte pas.
 *   - SV_ECHECS_ALERTE échecs de suite : un seul courriel « Site en panne » à NOTIFIER ; au retour, « Site rétabli »
 *     avec la durée. Le client n'est jamais avisé d'une panne : LMS Digital s'en occupe.
 *   - Compteur par site et par jour (vérifications / réussites) : la disponibilité du mois et des 30 derniers jours.
 * Chaque jour (cron quotidien) : purge (400 jours), rappels de renouvellement des domaines (30 puis 7 jours avant),
 *   et à partir du 1er, le rapport du mois précédent à chaque client (SV_RAPPORTS_JOUR par jour au plus, la suite
 *   les jours suivants), avec une copie groupée à NOTIFIER. Chaque envoi est noté : rien ne part deux fois.
 *
 * Aucun import : l'envoi de courriel (envoyerCourriel de index.js) est passé en paramètre.
 * Tout le code finit dans un seul fichier (assembler.mjs) : noms de niveau module préfixés sv / SV_.
 */
export const SQL_SURVEILLANCE = [
  "CREATE TABLE IF NOT EXISTS surveillance (site_id TEXT PRIMARY KEY, url TEXT, etat TEXT NOT NULL DEFAULT 'attente', depuis TEXT, echecs INTEGER NOT NULL DEFAULT 0, premier_echec TEXT, derniere_verif TEXT, ms INTEGER, code INTEGER, detail TEXT, methode TEXT, alerte INTEGER NOT NULL DEFAULT 0, en_ligne TEXT, surveiller INTEGER NOT NULL DEFAULT 1, rapport INTEGER NOT NULL DEFAULT 1, domaine_expire TEXT, maj TEXT)",
  "CREATE TABLE IF NOT EXISTS surveillance_jours (site_id TEXT NOT NULL, jour TEXT NOT NULL, verifs INTEGER NOT NULL DEFAULT 0, reussites INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (site_id, jour))",
  "CREATE TABLE IF NOT EXISTS surveillance_pannes (site_id TEXT NOT NULL, debut TEXT NOT NULL, fin TEXT, PRIMARY KEY (site_id, debut))",
  "CREATE TABLE IF NOT EXISTS surveillance_envois (cle TEXT PRIMARY KEY, site_id TEXT NOT NULL, type TEXT NOT NULL, periode TEXT NOT NULL, quand TEXT NOT NULL)"
];
export const SV_LOT = 8;                    // sites vérifiés par passage (limite de 50 sous-requêtes du plan gratuit)
export const SV_DELAI_MS = 8000;
export const SV_ECHECS_ALERTE = 2;
export const SV_RETENTION_JOURS = 400;
export const SV_RAPPELS_DOMAINE = [30, 7];  // jours avant l'expiration du domaine
export const SV_RAPPORTS_JOUR = 12;         // rapports mensuels par jour (variable SURVEILLANCE_RAPPORTS_JOUR pour changer)
const SV_RAPPORTS_MAX = 40;                 // jamais plus par passage : 50 sous-requêtes, 100 courriels par jour chez ZeptoMail
const SV_FUSEAU = "America/Toronto";
const SV_PAGE_ADMIN = "https://api.lmsdigital.ca/admin";
const SV_AGENT = "LMS-Digital-Surveillance/1.0 (+https://lmsdigital.ca)";
const SV_COURRIEL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,255}\.[a-z]{2,24}$/i;
const SV_SQL_SITES = "SELECT s.id, s.nom, s.domaines, s.courriel, s.actif, v.url, v.etat, v.depuis, v.echecs, v.premier_echec, v.derniere_verif, v.ms, v.code, v.detail, v.methode, v.alerte, v.en_ligne, v.surveiller, v.rapport, v.domaine_expire " +
  "FROM sites s LEFT JOIN surveillance v ON v.site_id = s.id WHERE s.id NOT LIKE 'demo-%' ORDER BY s.id";
const SV_SQL_COMPTEURS = "SELECT site_id, SUM(verifs) AS verifs, SUM(reussites) AS reussites FROM surveillance_jours WHERE jour >= ?1 AND jour < ?2 GROUP BY site_id";
const SV_SQL_PANNES = "SELECT site_id, debut, fin FROM surveillance_pannes WHERE debut < ?2 AND (fin IS NULL OR fin >= ?1) ORDER BY debut";

/* ------------------------------------------------------------------ dates (heure du Québec) */
let svF = null;
const svFormats = () => svF || (svF = {
  parties: new Intl.DateTimeFormat("en-CA", { timeZone: SV_FUSEAU, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }),
  dateHeure: new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeStyle: "short", timeZone: SV_FUSEAU }),
  date: new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeZone: "UTC" }),
  mois: new Intl.DateTimeFormat("fr-CA", { month: "long", year: "numeric", timeZone: "UTC" }),
  nombre: new Intl.NumberFormat("fr-CA", { maximumFractionDigits: 2 })
});
const svParties = d => Object.fromEntries(svFormats().parties.formatToParts(d).filter(p => p.type !== "literal").map(p => [p.type, p.value]));
/** Jour local AAAA-MM-JJ. */
export function svJour(d) { const p = svParties(d); return `${p.year}-${p.month}-${p.day}`; }
/** Instant de minuit (heure du Québec) d'un jour AAAA-MM-JJ. */
export function svMinuit(jour) {
  const [y, m, d] = jour.split("-").map(Number);
  const t = Date.UTC(y, m - 1, d, 5);                       // minuit à l'heure normale de l'Est
  return new Date(t - (Number(svParties(new Date(t)).hour) % 24) * 3600e3);   // 1 h de moins à l'heure avancée
}
const svUtc = jour => { const [y, m, d] = jour.split("-").map(Number); return Date.UTC(y, m - 1, d); };
const svEcartJours = (de, a) => Math.round((svUtc(a) - svUtc(de)) / 864e5);
const svMoisDe = jour => jour.slice(0, 7);
const svMoisDecale = (mois, n) => { const [y, m] = mois.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const svNomMois = mois => { const [y, m] = mois.split("-").map(Number); return svFormats().mois.format(Date.UTC(y, m - 1, 15)); };
const svDateHeure = iso => svFormats().dateHeure.format(new Date(iso));
const svDate = jour => svFormats().date.format(svUtc(jour) + 12 * 3600e3);
const svPct = (r, v) => svFormats().nombre.format(Math.floor(r / v * 10000) / 100) + "\u00a0%";
/** Durée lisible : « 45 min », « 2 h 05 », « 1 jour 3 h ». */
export function svDuree(ms) {
  const min = Math.round(ms / 60000);
  if (min < 1) return "moins d'une minute";
  if (min < 60) return min + " min";
  const h = Math.floor(min / 60), m = min % 60;
  if (h < 24) return h + " h" + (m ? " " + String(m).padStart(2, "0") : "");
  const j = Math.floor(h / 24), hh = h % 24;
  return j + (j > 1 ? " jours" : " jour") + (hh ? " " + hh + " h" : "");
}

/* ------------------------------------------------------------------ fiches */
/** Une ligne (site + état) prête à l'emploi. Seuls les sites actifs, sur un vrai domaine, hors démos, sont surveillés. */
function svLigne(x) {
  let ds = []; try { ds = JSON.parse(x.domaines || "[]"); } catch { /* fiche abîmée : aucun domaine */ }
  const domaine = (Array.isArray(ds) ? ds : []).find(d => typeof d === "string" && d && !/(^|\.)lmsdigital\.ca$/.test(d)) || "";
  const url = domaine ? "https://" + domaine + "/" : "";
  const surveiller = x.surveiller == null ? true : Number(x.surveiller) === 1;
  const actif = Number(x.actif) === 1;
  return {
    id: x.id, nom: x.nom, courriel: x.courriel || "", domaine, url, actif, surveiller, rapport: x.rapport == null ? true : Number(x.rapport) === 1,
    surveille: actif && !!domaine && surveiller && !/^demo-/.test(x.id),
    etat: x.etat || "attente", depuis: x.depuis || null, echecs: Number(x.echecs) || 0, premier_echec: x.premier_echec || null,
    derniere_verif: x.derniere_verif || null, ms: x.ms == null ? null : Number(x.ms), code: x.code == null ? null : Number(x.code), detail: x.detail || "",
    methode: x.url === url ? x.methode || null : null, alerte: Number(x.alerte) === 1, en_ligne: x.en_ligne || null, domaine_expire: x.domaine_expire || null
  };
}
async function svSites(env) { return ((await env.DB.prepare(SV_SQL_SITES).all()).results || []).map(svLigne); }
/** Écritures groupées : un lot D1 compte pour une seule requête. */
async function svLot(env, qs) {
  if (!qs.length) return;
  if (typeof env.DB.batch === "function") { await env.DB.batch(qs); return; }
  for (const q of qs) await q.run();
}
const svNotifier = env => env.NOTIFIER || "info@lmsdigital.ca";

/* ------------------------------------------------------------------ vérification */
/** Une vérification. { inconnu: true } si le Worker a atteint sa limite de sous-requêtes : ni réussite ni échec. */
async function svSonder(url, methode) {
  const t0 = Date.now();
  const essai = async m => {
    const ac = new AbortController(), minuterie = setTimeout(() => ac.abort(), SV_DELAI_MS);
    try { return await fetch(url, { method: m, redirect: "manual", signal: ac.signal, headers: { "User-Agent": SV_AGENT, "Accept": "text/html" } }); }
    finally { clearTimeout(minuterie); }
  };
  let m = methode === "GET" ? "GET" : "HEAD";
  try {
    let r = await essai(m);
    if (m === "HEAD" && (r.status === 405 || r.status === 501)) { m = "GET"; r = await essai(m); }
    if (r.body) try { await r.body.cancel(); } catch { /* déjà lu */ }
    const repond = r.status < 400 || r.status === 429;        // 429 : le serveur répond, il nous demande seulement d'attendre
    // Le site doit être servi par l'hébergeur LMS (en-tête X-LMS-Site) : un ancien site encore branché sur le domaine,
    // une page de stationnement ou un domaine expiré ne comptent pas comme « en ligne ».
    const lms = !!(r.headers && r.headers.get("X-LMS-Site"));
    const ok = repond && lms;
    return { ok, code: r.status, ms: Date.now() - t0, methode: m, detail: ok ? "" : repond ? "le domaine répond, mais pas avec le site hébergé par LMS (ancien site, domaine redirigé ou expiré ?)" : "HTTP " + r.status };
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (/subrequest/i.test(msg)) return { inconnu: true };
    const delai = e && (e.name === "AbortError" || e.name === "TimeoutError");
    return { ok: false, code: 0, ms: Date.now() - t0, methode: m, detail: delai ? `délai dépassé (${SV_DELAI_MS / 1000} s)` : "aucune réponse (" + msg.slice(0, 80) + ")" };
  }
}

/** Tâche aux 5 minutes : vérifie un lot de sites, tient l'état et les compteurs, avise LMS d'un changement d'état. */
export async function svVerifier(env, { envoyer, maintenant = new Date(), lot = SV_LOT } = {}) {
  const echeance = s => (s.derniere_verif ? Date.parse(s.derniere_verif) : 0) + (s.en_ligne ? 0 : 3600e3);   // pas encore en ligne : au plus aux heures s'il y a foule
  const cand = (await svSites(env)).filter(s => s.surveille)
    .sort((a, b) => ((b.echecs > 0 && !!b.en_ligne) - (a.echecs > 0 && !!a.en_ligne)) || (echeance(a) - echeance(b)) || a.id.localeCompare(b.id));
  const choix = cand.slice(0, lot);
  if (!choix.length) return { verifies: 0 };
  const res = await Promise.all(choix.map(s => svSonder(s.url, s.methode)));
  const quand = maintenant.toISOString(), jour = svJour(maintenant), ecrits = [], nouvelles = [], retours = [];
  choix.forEach((s, i) => {
    const r = res[i];
    if (r.inconnu) return;
    const n = { ...s, derniere_verif: quand, ms: r.ms, code: r.code, detail: r.detail, methode: r.methode };
    if (r.ok) {
      if (s.etat === "panne") { ecrits.push(env.DB.prepare("UPDATE surveillance_pannes SET fin = ?2 WHERE site_id = ?1 AND fin IS NULL").bind(s.id, quand)); if (s.alerte) retours.push({ s, debut: s.depuis, fin: quand }); }
      if (s.etat !== "ok") { n.etat = "ok"; n.depuis = quand; }
      Object.assign(n, { en_ligne: s.en_ligne || quand, echecs: 0, premier_echec: null, alerte: false });
    } else {
      n.echecs = s.echecs + 1; n.premier_echec = s.premier_echec || quand;
      if (s.etat !== "panne" && s.en_ligne && n.echecs >= SV_ECHECS_ALERTE) {
        Object.assign(n, { etat: "panne", depuis: n.premier_echec });
        ecrits.push(env.DB.prepare("INSERT OR IGNORE INTO surveillance_pannes (site_id, debut) VALUES (?1, ?2)").bind(s.id, n.premier_echec));
        nouvelles.push(n);
      } else if (s.etat === "panne" && !s.alerte) nouvelles.push(n);   // l'avis n'était pas parti (courriel non branché ou en erreur)
    }
    choix[i] = n;
  });
  if (nouvelles.length) {
    const c = svCourrielPanne(nouvelles);
    const r = await envoyer(env, { a: svNotifier(env), nom: "LMS Digital", objet: c.objet, corps: c.corps }).catch(() => ({}));
    if (r && r.ok) for (const n of nouvelles) n.alerte = true;
  }
  if (retours.length) {
    const c = svCourrielRetour(retours);
    await envoyer(env, { a: svNotifier(env), nom: "LMS Digital", objet: c.objet, corps: c.corps }).catch(() => ({}));
  }
  choix.forEach((n, i) => {
    if (res[i].inconnu) return;
    ecrits.push(env.DB.prepare("INSERT INTO surveillance (site_id, url, etat, depuis, echecs, premier_echec, derniere_verif, ms, code, detail, methode, alerte, en_ligne, maj) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?7) " +
      "ON CONFLICT(site_id) DO UPDATE SET url = excluded.url, etat = excluded.etat, depuis = excluded.depuis, echecs = excluded.echecs, premier_echec = excluded.premier_echec, derniere_verif = excluded.derniere_verif, ms = excluded.ms, code = excluded.code, detail = excluded.detail, methode = excluded.methode, alerte = excluded.alerte, en_ligne = excluded.en_ligne, maj = excluded.maj")
      .bind(n.id, n.url, n.etat, n.depuis, n.echecs, n.premier_echec, quand, n.ms, n.code, n.detail, n.methode, n.alerte ? 1 : 0, n.en_ligne));
    // Disponibilité : seulement une fois le site en ligne (un domaine pas encore branché ne fait pas baisser le chiffre).
    if (n.en_ligne) ecrits.push(env.DB.prepare("INSERT INTO surveillance_jours (site_id, jour, verifs, reussites) VALUES (?1, ?2, 1, ?3) ON CONFLICT(site_id, jour) DO UPDATE SET verifs = surveillance_jours.verifs + 1, reussites = surveillance_jours.reussites + excluded.reussites")
      .bind(n.id, jour, res[i].ok ? 1 : 0));
  });
  await svLot(env, ecrits);
  return { verifies: choix.length - res.filter(r => r.inconnu).length, pannes: nouvelles.length, retours: retours.length };
}

function svCourrielPanne(liste) {
  const un = liste.length === 1;
  return {
    objet: un ? `Site en panne · ${liste[0].nom}` : `Sites en panne · ${liste.length} sites`,
    corps: [
      un ? "Ce site ne répond plus :" : "Ces sites ne répondent plus :", "",
      ...liste.flatMap(n => [`${n.nom} · ${n.url}`, `  En panne depuis le ${svDateHeure(n.depuis)} (${n.echecs} vérifications de suite).`, `  Dernier résultat : ${n.detail || "erreur"}.`, ""]),
      "Le client n'a pas été avisé : c'est LMS Digital qui s'en occupe.",
      "Pistes : Cloudflare › Workers › lms-sites (journaux), DNS du domaine, renouvellement du domaine.",
      "Un seul courriel par panne : tu recevras « Site rétabli » dès que le site répondra de nouveau.", "",
      "État de tous les sites : " + SV_PAGE_ADMIN
    ].join("\n")
  };
}
function svCourrielRetour(liste) {
  const un = liste.length === 1;
  return {
    objet: un ? `Site rétabli · ${liste[0].s.nom}` : `Sites rétablis · ${liste.length} sites`,
    corps: [
      un ? "Ce site répond de nouveau :" : "Ces sites répondent de nouveau :", "",
      ...liste.flatMap(({ s, debut, fin }) => [`${s.nom} · ${s.url}`, `  Rétabli le ${svDateHeure(fin)}.`, `  Durée de la panne : ${svDuree(Date.parse(fin) - Date.parse(debut))} (depuis le ${svDateHeure(debut)}).`, ""]),
      "État de tous les sites : " + SV_PAGE_ADMIN
    ].join("\n")
  };
}

/* ------------------------------------------------------------------ tâche quotidienne */
/** Purge, rappels de domaine et rapports mensuels. Chaque envoi est noté dans surveillance_envois (jamais deux fois). */
export async function svQuotidien(env, { envoyer, maintenant = new Date() } = {}) {
  const limite = new Date(+maintenant - SV_RETENTION_JOURS * 864e5);
  await svLot(env, [
    env.DB.prepare("DELETE FROM surveillance_jours WHERE jour < ?1 OR site_id NOT IN (SELECT id FROM sites)").bind(svJour(limite)),
    env.DB.prepare("DELETE FROM surveillance_pannes WHERE debut < ?1 OR site_id NOT IN (SELECT id FROM sites)").bind(limite.toISOString()),
    env.DB.prepare("DELETE FROM surveillance_envois WHERE quand < ?1").bind(limite.toISOString()),
    env.DB.prepare("DELETE FROM surveillance WHERE site_id NOT IN (SELECT id FROM sites)")
  ]);
  const aujourdhui = svJour(maintenant), periode = svMoisDecale(svMoisDe(aujourdhui), -1);
  const sites = await svSites(env);
  const { results: dejaL } = await env.DB.prepare("SELECT cle, type, quand FROM surveillance_envois WHERE (type = 'rapport' AND periode = ?1) OR type = 'domaine'").bind(periode).all();
  const deja = new Set((dejaL || []).map(x => x.cle));
  const noter = (cle, site, type, per) => env.DB.prepare("INSERT OR IGNORE INTO surveillance_envois (cle, site_id, type, periode, quand) VALUES (?1, ?2, ?3, ?4, ?5)").bind(cle, site, type, per, maintenant.toISOString());

  // Rappels de renouvellement des domaines : 30 puis 7 jours avant (un seul courriel groupé par jour).
  const rappels = [];
  for (const s of sites) {
    if (!s.actif || !s.domaine || !s.domaine_expire) continue;
    const jours = svEcartJours(aujourdhui, s.domaine_expire);
    const seuil = SV_RAPPELS_DOMAINE.filter(n => jours <= n).sort((a, b) => a - b)[0];
    const cle = seuil != null && `domaine|${s.id}|${s.domaine_expire}|${seuil}`;
    if (cle && !deja.has(cle)) rappels.push({ s, jours, cle });
  }
  if (rappels.length) {
    const c = svCourrielDomaines(rappels);
    const r = await envoyer(env, { a: svNotifier(env), nom: "LMS Digital", objet: c.objet, corps: c.corps }).catch(() => ({}));
    if (r && r.ok) await svLot(env, rappels.map(x => noter(x.cle, x.s.id, "domaine", x.s.domaine_expire)));
  }

  // Rapports mensuels : à partir du 1er, pour le mois précédent, au plus « limite » par jour.
  const debutJ = periode + "-01", finJ = svMoisDecale(periode, 1) + "-01";
  const debutI = svMinuit(debutJ).toISOString(), finI = svMinuit(finJ).toISOString();
  const attente = sites.filter(s => s.surveille && s.rapport && s.en_ligne && s.en_ligne < finI && SV_COURRIEL.test(s.courriel) && !deja.has(`rapport|${periode}|${s.id}`));
  const bilan = { domaines: rappels.length, rapports: 0, restants: 0 };
  if (!attente.length) return bilan;
  const voulu = Math.floor(Number(env.SURVEILLANCE_RAPPORTS_JOUR));
  const limiteJour = Math.min(voulu > 0 ? voulu : SV_RAPPORTS_JOUR, SV_RAPPORTS_MAX);
  const debutAujourdhui = svMinuit(aujourdhui).toISOString();
  const budget = limiteJour - (dejaL || []).filter(x => x.type === "rapport" && x.quand >= debutAujourdhui).length;
  const cpt = Object.fromEntries(((await env.DB.prepare(SV_SQL_COMPTEURS).bind(debutJ, finJ).all()).results || []).map(x => [x.site_id, x]));
  const prets = attente.filter(s => cpt[s.id] && Number(cpt[s.id].verifs) > 0);
  bilan.restants = prets.length;
  if (budget <= 0 || !prets.length) return bilan;
  const pannes = ((await env.DB.prepare(SV_SQL_PANNES).bind(debutI, finI).all()).results || []);
  const msgs = Object.fromEntries(((await env.DB.prepare("SELECT site, COUNT(*) AS n FROM messages WHERE recu >= ?1 AND recu < ?2 GROUP BY site").bind(debutI, finI).all()).results || []).map(x => [x.site, Number(x.n) || 0]));
  const notes = [], copies = [];
  try {
    for (const s of prets.slice(0, budget)) {
      const c = svRapport(s, periode, { ...cpt[s.id], pannes: pannes.filter(p => p.site_id === s.id), messages: msgs[s.id] || 0, debut: debutI, maintenant });
      const r = await envoyer(env, { a: s.courriel, nom: s.nom, objet: c.objet, corps: c.corps }).catch(() => ({}));
      if (!(r && r.ok)) continue;                              // nouvel essai demain
      notes.push(noter(`rapport|${periode}|${s.id}`, s.id, "rapport", periode));
      copies.push({ s, c });
    }
  } finally { await svLot(env, notes); }
  bilan.rapports = copies.length; bilan.restants = prets.length - copies.length;
  if (copies.length) {
    const n = copies.length, reste = bilan.restants;
    await envoyer(env, { a: svNotifier(env), nom: "LMS Digital", objet: `Rapports mensuels envoyés · ${svNomMois(periode)} · ${n} site${n > 1 ? "s" : ""}`,
      corps: [`Copie des rapports de ${svNomMois(periode)} envoyés aujourd'hui aux clients (${n}).`,
        reste ? `${reste} autre${reste > 1 ? "s partiront" : " partira"} les jours suivants (au plus ${limiteJour} par jour).` : "Tous les rapports du mois sont envoyés.", "",
        ...copies.flatMap(({ s, c }) => [`==== ${s.nom} · envoyé à ${s.courriel} ====`, `Objet : ${c.objet}`, "", c.corps, ""])].join("\n") }).catch(() => {});
  }
  return bilan;
}

function svCourrielDomaines(liste) {
  const quand = j => j > 1 ? `dans ${j} jours` : j === 1 ? "demain" : j === 0 ? "aujourd'hui" : `échu depuis ${-j} jour${j < -1 ? "s" : ""}`;
  const un = liste.length === 1;
  return {
    objet: un ? `Renouvellement du domaine · ${liste[0].s.domaine} · ${quand(liste[0].jours)}` : `Renouvellement de domaines · ${liste.length} domaines`,
    corps: [
      ...liste.map(({ s, jours }) => `${s.domaine} (${s.nom}) : échéance le ${svDate(s.domaine_expire)}, ${quand(jours)}.`), "",
      "Cloudflare Registrar renouvelle tout seul si le renouvellement automatique est activé et que la carte au dossier est valide : vérifie-le dans Cloudflare › Gestion de domaines.",
      "Une fois renouvelé, inscris la nouvelle date d'expiration dans la page d'administration (Sites surveillés) : " + SV_PAGE_ADMIN
    ].join("\n")
  };
}

/** Le rapport du client : clair, sans jargon, sans contenu des messages (seulement le nombre). */
function svRapport(s, periode, { verifs, reussites, pannes, messages, debut, maintenant }) {
  const mois = svNomMois(periode), v = Number(verifs), r = Number(reussites);
  const liste = pannes.map(p => `- le ${svDateHeure(p.debut)} : ${p.fin ? svDuree(Date.parse(p.fin) - Date.parse(p.debut)) : "en cours de résolution"}`);
  const expire = s.domaine_expire && svEcartJours(svJour(maintenant), s.domaine_expire) >= 0 ? s.domaine_expire : null;
  const corps = [
    "Bonjour,", "",
    `Voici le rapport de ${mois} pour votre site ${s.domaine}.`, "",
    `Disponibilité : ${svPct(r, v)}`,
    s.en_ligne > debut ? `Votre site est en ligne depuis le ${svDateHeure(s.en_ligne)}.` : null,
    `Votre site est vérifié automatiquement, jour et nuit (${v.toLocaleString("fr-CA")} vérifications ce mois-ci).`,
    ...(pannes.length ? [`Interruption${pannes.length > 1 ? "s" : ""} (${pannes.length}) :`, ...liste, "Notre équipe est avisée automatiquement de chaque interruption et s'en occupe aussitôt."] : ["Aucune interruption ce mois-ci."]), "",
    `Formulaire de contact : ${messages === 0 ? "aucun message reçu" : messages === 1 ? "1 message reçu" : messages + " messages reçus"} ce mois-ci.`, "",
    `Nom de domaine : ${s.domaine}, ${r > 0 ? "actif" : "en vérification par notre équipe"}.` + (expire ? ` Date de renouvellement : ${svDate(expire)}.` : ""), "",
    "Une question, ou un changement à apporter à votre site ? Répondez simplement à ce courriel ou appelez-nous au 819 921-2085.", "",
    "L'équipe LMS Digital", "",
    "—",
    "LMS Digital · lmsdigital.ca · 819 921-2085 · info@lmsdigital.ca",
    "Vous recevez ce rapport mensuel parce que LMS Digital héberge votre site. Pour ne plus le recevoir, répondez « désabonner »."
  ].filter(x => x !== null);
  return { objet: `Rapport mensuel de votre site · ${mois} · ${s.domaine}`, corps: corps.join("\n") };
}

/* ------------------------------------------------------------------ administration */
const svJson = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const svPublic = (s, c30 = {}, p30 = 0, aujourdhui = "") => ({
  id: s.id, nom: s.nom, domaine: s.domaine, url: s.url, actif: s.actif, surveiller: s.surveiller, rapport: s.rapport, surveille: s.surveille,
  etat: s.etat, depuis: s.depuis, echecs: s.echecs, derniere_verif: s.derniere_verif, ms: s.ms, code: s.code, detail: s.detail, en_ligne: s.en_ligne,
  dispo_30j: Number(c30.verifs) > 0 ? Math.floor(Number(c30.reussites) / Number(c30.verifs) * 10000) / 100 : null, verifs_30j: Number(c30.verifs) || 0, pannes_30j: p30,
  domaine_expire: s.domaine_expire, jours_avant_expiration: s.domaine_expire && aujourdhui ? svEcartJours(aujourdhui, s.domaine_expire) : null
});

/**
 * GET  /admin/surveillance : état de chaque site client (hors démos), disponibilité sur 30 jours.
 * POST /admin/surveillance : { id, surveiller?: bool, rapport?: bool, domaine_expire?: "AAAA-MM-JJ" | null }.
 * La clé d'administration est vérifiée par index.js avant l'appel.
 */
export async function svAdmin(req, env, { maintenant = new Date() } = {}) {
  const sites = await svSites(env), aujourdhui = svJour(maintenant);
  if (req.method === "POST") {
    let b = null; try { b = await req.json(); } catch { /* corps invalide */ }
    if (!b || typeof b !== "object" || typeof b.id !== "string") return svJson({ ok: false, erreur: "Site invalide." }, 400);
    if (/^demo-/.test(b.id)) return svJson({ ok: false, erreur: "Les sites de démonstration ne sont pas surveillés." }, 400);
    const s = sites.find(x => x.id === b.id);
    if (!s) return svJson({ ok: false, erreur: "Site introuvable." }, 404);
    const bool = (v, actuel) => v === undefined ? actuel : v === true || v === 1 ? true : v === false || v === 0 ? false : null;
    const surveiller = bool(b.surveiller, s.surveiller), rapport = bool(b.rapport, s.rapport);
    if (surveiller === null || rapport === null) return svJson({ ok: false, erreur: "surveiller et rapport : true ou false." }, 400);
    let expire = s.domaine_expire;
    if (b.domaine_expire !== undefined) {
      expire = b.domaine_expire === null || b.domaine_expire === "" ? null : String(b.domaine_expire);
      if (expire && !(/^\d{4}-\d{2}-\d{2}$/.test(expire) && new Date(svUtc(expire)).toISOString().slice(0, 10) === expire)) return svJson({ ok: false, erreur: "Date d'expiration du domaine invalide (AAAA-MM-JJ)." }, 400);
    }
    const quand = maintenant.toISOString();
    const qs = [env.DB.prepare("INSERT INTO surveillance (site_id, surveiller, rapport, domaine_expire, maj) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(site_id) DO UPDATE SET surveiller = excluded.surveiller, rapport = excluded.rapport, domaine_expire = excluded.domaine_expire, maj = excluded.maj")
      .bind(s.id, surveiller ? 1 : 0, rapport ? 1 : 0, expire, quand)];
    if (s.surveiller && !surveiller) {
      // Surveillance coupée : on ferme la panne en cours et on repart à zéro (aucun « Site rétabli » à la reprise).
      qs.push(env.DB.prepare("UPDATE surveillance_pannes SET fin = ?2 WHERE site_id = ?1 AND fin IS NULL").bind(s.id, quand));
      qs.push(env.DB.prepare("UPDATE surveillance SET etat = 'attente', depuis = ?2, echecs = 0, premier_echec = NULL, alerte = 0 WHERE site_id = ?1").bind(s.id, quand));
    }
    await svLot(env, qs);
    const n = { ...s, surveiller, rapport, domaine_expire: expire, surveille: s.actif && !!s.domaine && surveiller };
    if (s.surveiller && !surveiller) Object.assign(n, { etat: "attente", depuis: quand, echecs: 0, alerte: false });
    return svJson({ ok: true, site: svPublic(n, {}, 0, aujourdhui) });
  }
  const c30 = Object.fromEntries(((await env.DB.prepare(SV_SQL_COMPTEURS).bind(svJour(new Date(+maintenant - 29 * 864e5)), "9999-12-31").all()).results || []).map(x => [x.site_id, x]));
  const p30 = {};
  for (const p of (await env.DB.prepare(SV_SQL_PANNES).bind(new Date(+maintenant - 30 * 864e5).toISOString(), "9999-12-31").all()).results || []) p30[p.site_id] = (p30[p.site_id] || 0) + 1;
  const n = sites.filter(s => s.surveille).length;
  return svJson({ ok: true, courriel: !!env.ZEPTO_TOKEN, lot: SV_LOT, intervalle_min: Math.max(1, Math.ceil(n / SV_LOT)) * 5, surveilles: n,
    sites: sites.map(s => svPublic(s, c30[s.id], p30[s.id] || 0, aujourdhui)) });
}
