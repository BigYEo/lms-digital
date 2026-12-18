/**
 * LMS Digital — Demandes de modifications des forfaits mensuels (forfait Tranquillité : 30 minutes de modifications par mois).
 * Le client écrit sa demande sur sa page privée ; elle part dans la file de production (table sortie → dépôt lms-production),
 * Claude la fait pendant la production quotidienne, puis signale le résultat au serveur, qui avise le client.
 *
 * GET  /m/<jeton>            page privée du site, sans JavaScript : nouvelle demande, demandes précédentes, minutes du mois.
 * POST /m/<jeton>            nouvelle demande (multipart/form-data) : description, page visée, urgence, jusqu'à 5 fichiers.
 * GET  /m/modif.js           amélioration facultative : grosses photos réduites avant l'envoi, liste des fichiers choisis.
 * POST /admin/modif-lien     { site_id } : crée ou renouvelle le lien privé et l'envoie au courriel du client (sites.courriel).
 * POST /admin/modif-statut   { id, statut, minutes, note } : suivi par la production (recue, en_cours, faite, hors_forfait).
 * GET  /admin/modif          demandes ouvertes par site, minutes du mois, liens (section « Demandes de modifications » de /admin).
 * Webhook Stripe             modifAbonnement() : un abonnement qui comprend le forfait Tranquillité devient actif → le lien part tout seul.
 * Tâche quotidienne          modifPurger() : demandes fermées depuis plus de 12 mois, fichiers déjà poussés, vieux compteurs.
 *
 * Fichiers : le vrai type est lu dans les octets (JPEG, PNG, WebP, GIF, PDF). Un fichier de plus de PARTIE_OCTETS octets (depart.js) part
 * en morceaux (« nom.partie-1 », « nom.partie-2 »…) : une ligne de D1 ne dépasse jamais 2 Mo. demande.json arrive en dernier.
 * Le jeton n'est gardé que haché (SHA-256). Aucune adresse IP n'est gardée.
 * Dépendances reçues de index.js (o) : envoyerCourriel, autorise, assurerTables.
 * Tout finit dans un seul fichier (assembler.mjs) : noms de niveau module préfixés modif / MODIF_.
 */
import { typeReel, texteBase64, morceauxBase64, cheminsParties, CONSIGNE_PARTIES } from "./depart.js";
import { ID_SITE, APERCU, idSiteDe } from "./sites.js";
import { nouveauJeton, jetonValide } from "./soumission.js";

export const MODIF_MINUTES_MOIS = 30;               // forfait Tranquillité
export const MODIF_MAX_FICHIERS = 5;
export const MODIF_MAX_OCTETS_FICHIER = 2_500_000;
export const MODIF_MAX_OUVERTES = 10;               // demandes reçues ou en cours, par site
export const MODIF_MAX_MOIS = 20;                   // demandes par mois (heure du Québec), par site
export const MODIF_MAX_DESCRIPTION = 4000;
export const MODIF_MAX_NOTE = 2000;
export const MODIF_MAX_MINUTES_APPEL = 600;
export const MODIF_RETENTION_JOURS = 365;           // demandes faites (ou hors forfait) : effacées 12 mois après leur fermeture
const MODIF_MAX_OCTETS_REQUETE = 13_000_000;        // 5 × 2,5 Mo, plus les textes
const MODIF_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "application/pdf": "pdf" };
export const MODIF_STATUTS = { recue: "Reçue", en_cours: "En cours", faite: "Faite", hors_forfait: "Hors forfait" };
const MODIF_FERMES = ["faite", "hors_forfait"];
export const MODIF_URGENCES = {
  normale: { nom: "Normale", texte: "Traitée dans l'ordre d'arrivée, habituellement en 1 à 2 jours ouvrables." },
  urgente: { nom: "Urgente", texte: "Passe en tête de la file : traitée à la prochaine production, habituellement en 1 jour ouvrable. À réserver à ce qui nuit à votre entreprise : information erronée (téléphone, prix, heures), page brisée, fermeture imprévue. Le temps compte comme d'habitude dans vos 30 minutes." }
};
const MODIF_PAGES = ["Accueil", "Services", "À propos", "Réalisations", "Contact", "Toutes les pages", "Je ne sais pas"];
const MODIF_FUSEAU = "America/Toronto";
const MODIF_COURRIEL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,255}\.[a-z]{2,24}$/i;
export const MODIF_NUMERO = /^\d{4}-\d{2}-\d{2}-\d{1,3}$/;
const MODIF_ID = /^[a-z0-9][a-z0-9-]{1,40}\/\d{4}-\d{2}-\d{2}-\d{1,3}$/;
const MODIF_SIGNATURE = ["L'équipe LMS Digital", "info@lmsdigital.ca · 819 921-2085"];

export const MODIF_SQL_TABLES = [
  "CREATE TABLE IF NOT EXISTS modif_liens (site_id TEXT PRIMARY KEY, jeton_hash TEXT NOT NULL, cree TEXT NOT NULL, envoye TEXT)",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_modif_liens_jeton ON modif_liens (jeton_hash)",
  "CREATE TABLE IF NOT EXISTS modif_demandes (id TEXT PRIMARY KEY, site_id TEXT NOT NULL, jour TEXT NOT NULL, n INTEGER NOT NULL, mois TEXT NOT NULL, recue TEXT NOT NULL, statut TEXT NOT NULL DEFAULT 'recue', urgence TEXT NOT NULL DEFAULT 'normale', page TEXT, description TEXT NOT NULL, fichiers TEXT NOT NULL DEFAULT '[]', minutes INTEGER NOT NULL DEFAULT 0, note TEXT, maj TEXT NOT NULL, ferme TEXT)",
  "CREATE INDEX IF NOT EXISTS idx_modif_demandes_site ON modif_demandes (site_id, recue)",
  "CREATE INDEX IF NOT EXISTS idx_modif_demandes_statut ON modif_demandes (statut)",
  "CREATE TABLE IF NOT EXISTS modif_temps (site_id TEXT NOT NULL, mois TEXT NOT NULL, minutes INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (site_id, mois))"
];
const MODIF_SQL_PAR_JETON = "SELECT l.site_id, l.cree, s.nom, s.domaines, s.courriel, s.actif FROM modif_liens l JOIN sites s ON s.id = l.site_id WHERE l.jeton_hash = ?1";
const MODIF_SQL_SITE = "SELECT id, nom, domaines, courriel, actif FROM sites WHERE id = ?1";
const MODIF_SQL_LIEN_REMPLACER = "INSERT INTO modif_liens (site_id, jeton_hash, cree, envoye) VALUES (?1, ?2, ?3, NULL) ON CONFLICT(site_id) DO UPDATE SET jeton_hash = excluded.jeton_hash, cree = excluded.cree, envoye = NULL";
const MODIF_SQL_LIEN_SI_ABSENT = "INSERT INTO modif_liens (site_id, jeton_hash, cree, envoye) VALUES (?1, ?2, ?3, NULL) ON CONFLICT(site_id) DO NOTHING";
const MODIF_SQL_LIEN_ENVOYE = "UPDATE modif_liens SET envoye = ?1 WHERE site_id = ?2 AND jeton_hash = ?3";
const MODIF_SQL_HISTORIQUE = "SELECT id, jour, n, recue, statut, urgence, page, description, fichiers, minutes, note, ferme FROM modif_demandes WHERE site_id = ?1 ORDER BY recue DESC LIMIT 30";
const MODIF_SQL_MINUTES = "SELECT minutes FROM modif_temps WHERE site_id = ?1 AND mois = ?2";
const MODIF_SQL_LIMITES = "SELECT (SELECT COUNT(*) FROM modif_demandes WHERE site_id = ?1 AND statut IN ('recue', 'en_cours')) AS ouvertes, " +
  "(SELECT COUNT(*) FROM modif_demandes WHERE site_id = ?1 AND mois = ?2) AS ce_mois, (SELECT COUNT(*) FROM modif_demandes WHERE site_id = ?1 AND jour = ?3) AS ce_jour, " +
  "(SELECT minutes FROM modif_temps WHERE site_id = ?1 AND mois = ?2) AS minutes";
const MODIF_SQL_INSERER = "INSERT INTO modif_demandes (id, site_id, jour, n, mois, recue, statut, urgence, page, description, fichiers, minutes, note, maj, ferme) " +
  "VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'recue', ?7, ?8, ?9, ?10, 0, NULL, ?6, NULL)";
const MODIF_SQL_SORTIE = "INSERT INTO sortie (chemin, contenu, message, cree) VALUES (?1, ?2, ?3, ?4)";       // la même file que depart.js
const MODIF_SQL_DEMANDE = "SELECT d.id, d.site_id, d.jour, d.n, d.recue, d.statut, d.urgence, d.page, d.description, d.minutes, d.note, d.ferme, s.nom, s.courriel, s.domaines " +
  "FROM modif_demandes d LEFT JOIN sites s ON s.id = d.site_id WHERE d.id = ?1";
const MODIF_SQL_STATUT = "UPDATE modif_demandes SET statut = ?1, minutes = minutes + ?2, note = ?3, maj = ?4, ferme = ?5 WHERE id = ?6";
const MODIF_SQL_AJOUTER_TEMPS = "INSERT INTO modif_temps (site_id, mois, minutes) VALUES (?1, ?2, ?3) ON CONFLICT(site_id, mois) DO UPDATE SET minutes = modif_temps.minutes + excluded.minutes";
const MODIF_SQL_SITES = "SELECT id, nom, domaines, courriel, actif FROM sites ORDER BY nom";
const MODIF_SQL_LIENS = "SELECT site_id, cree, envoye FROM modif_liens";
const MODIF_SQL_OUVERTES = "SELECT id, site_id, jour, n, recue, statut, urgence, page, description, fichiers, minutes, note FROM modif_demandes WHERE statut IN ('recue', 'en_cours') ORDER BY recue LIMIT 500";
const MODIF_SQL_TEMPS_MOIS = "SELECT site_id, minutes FROM modif_temps WHERE mois = ?1";
const MODIF_SQL_PURGE = [
  "DELETE FROM modif_demandes WHERE (ferme IS NOT NULL AND ferme < ?1) OR site_id NOT IN (SELECT id FROM sites)",
  "DELETE FROM modif_liens WHERE site_id NOT IN (SELECT id FROM sites)",
  "DELETE FROM modif_temps WHERE mois < ?1",
  "DELETE FROM sortie WHERE chemin LIKE 'clients/%/modifications/%' AND (pousse = 1 OR cree < ?1)"
];

/** Plusieurs écritures en un seul aller-retour (D1 batch : tout ou rien). */
async function modifLot(env, requetes) {
  if (typeof env.DB.batch === "function") return env.DB.batch(requetes);
  const out = [];
  for (const q of requetes) out.push(await q.run());
  return out;
}
/** Tables (appelé une fois par assurerTables de index.js). */
export async function modifTables(env) {
  await modifLot(env, MODIF_SQL_TABLES.map(s => env.DB.prepare(s)));
}

/* ------------------------------------------------------------------ outils */
const modifEsc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const modifT = (v, max) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, max) : "");
let modifFormats = null;
const modifF = () => modifFormats || (modifFormats = {
  jour: new Intl.DateTimeFormat("en-CA", { timeZone: MODIF_FUSEAU, year: "numeric", month: "2-digit", day: "2-digit" }),
  long: new Intl.DateTimeFormat("fr-CA", { timeZone: MODIF_FUSEAU, dateStyle: "long" }),
  mois: new Intl.DateTimeFormat("fr-CA", { timeZone: MODIF_FUSEAU, month: "long", year: "numeric" })
});
/** Jour (AAAA-MM-JJ) et mois (AAAA-MM) à l'heure du Québec : le compteur de minutes repart le 1er à minuit. */
export const modifJour = d => modifF().jour.format(d);
export const modifMois = d => modifJour(d).slice(0, 7);
const modifDateLongue = iso => modifF().long.format(new Date(iso));
const modifNomMois = d => modifF().mois.format(d);
const modifDomaine = site => { try { return (Array.isArray(site.domaines) ? site.domaines : JSON.parse(site.domaines || "[]"))[0] || ""; } catch { return ""; } };
const modifRestantes = utilisees => Math.max(0, MODIF_MINUTES_MOIS - (Number(utilisees) || 0));
const modifActif = s => !!s && Number(s.actif) !== 0;            // sites.actif : 1 actif, 0 inactif
const modifFichiers = s => { try { const l = JSON.parse(s || "[]"); return Array.isArray(l) ? l : []; } catch { return []; } };

async function modifHacher(jeton) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("modif|" + jeton));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

/** Vrai type d'un fichier, lu dans ses premiers octets (jamais le type annoncé par le navigateur) ; "" si refusé. */
export function modifTypeReel(o) {
  for (const t of ["image/jpeg", "image/png", "image/webp"]) if (typeReel(o, t)) return t;
  const a = (...x) => x.every((v, i) => o[i] === v);
  if (a(0x47, 0x49, 0x46, 0x38) && (o[4] === 0x37 || o[4] === 0x39) && o[5] === 0x61) return "image/gif";
  if (a(0x25, 0x50, 0x44, 0x46, 0x2D)) return "application/pdf";
  return "";
}
/** « 01-plan-du-toit.pdf » : numéro, nom simplifié, extension du vrai type. */
export function modifNomFichier(nom, type, n) {
  const base = String(nom || "fichier").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\.[a-z0-9]+$/, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "fichier";
  return String(n).padStart(2, "0") + "-" + base + "." + MODIF_TYPES[type];
}

/** Champs du formulaire (FormData) : { d, fichiers, piege, erreur }. Les fichiers ne sont pas encore lus. */
export function modifChamps(form) {
  const champ = k => { const v = form && form.get(k); return typeof v === "string" ? v : ""; };
  const d = { description: modifT(champ("description"), MODIF_MAX_DESCRIPTION + 1), page: modifT(champ("page"), 120), urgence: champ("urgence") === "urgente" ? "urgente" : "normale" };
  if (modifT(champ("site_web"), 200)) return { d, fichiers: [], piege: true };
  const fichiers = (form ? form.getAll("fichiers") : []).filter(f => f && typeof f === "object" && typeof f.arrayBuffer === "function" && f.size > 0);
  if (d.description.length < 3) return { d, fichiers, erreur: "Décrivez le changement voulu.", champ: "description" };
  if (d.description.length > MODIF_MAX_DESCRIPTION) return { d, fichiers, erreur: `Description trop longue : ${MODIF_MAX_DESCRIPTION} caractères au plus. Découpez-la en deux demandes.`, champ: "description" };
  if (fichiers.length > MODIF_MAX_FICHIERS) return { d, fichiers, erreur: `${MODIF_MAX_FICHIERS} fichiers au plus par demande.`, champ: "fichiers" };
  const gros = fichiers.find(f => f.size > MODIF_MAX_OCTETS_FICHIER);
  if (gros) return { d, fichiers, erreur: `« ${String(gros.name || "fichier").slice(0, 80)} » est trop lourd : 2,5 Mo au plus par fichier.`, statut: 413, champ: "fichiers" };
  return { d, fichiers };
}

/* ------------------------------------------------------------------ pages */
const MODIF_STYLE = `<style>
:root{color-scheme:light;--bg:#F7F7F5;--card:#fff;--ink:#18181B;--mut:#5C5C66;--line:#E6E4DF;--bord:#8A857B;--ac:#FF5B23;--acd:#C2410C;--ok:#18794E;--oks:#E9F6EF;--err:#A11A1F;--errs:#FDECEC;--jau:#8A5A00;--jaus:#FFF4DC}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:720px;margin:0 auto;padding:24px 16px 40px}.carte{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:clamp(18px,4vw,32px)}
h1{font-size:26px;line-height:1.15;margin:2px 0 6px}h2{font-size:19px;margin:28px 0 6px;padding-top:18px;border-top:1px solid var(--line)}.mut{color:var(--mut)}.small{font-size:14px}p{margin:8px 0}
label{display:block;font-weight:600;margin:16px 0 6px}fieldset{border:0;padding:0;margin:16px 0 0}legend{font-weight:600;padding:0;margin-bottom:6px}
input[type=text],textarea{width:100%;min-height:46px;padding:10px 12px;border:1px solid var(--bord);border-radius:10px;background:#fff;font:inherit;color:inherit}textarea{min-height:150px;resize:vertical}
input[type=file]{display:block;width:100%;padding:10px;border:1px dashed var(--bord);border-radius:10px;background:var(--bg);font:inherit}
.choix{display:flex;gap:10px;align-items:flex-start;font-weight:400;border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin:8px 0 0;cursor:pointer}.choix input{margin-top:5px;width:18px;height:18px;flex:none;accent-color:var(--ink)}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:8px 22px;border-radius:12px;border:0;background:var(--ink);color:#fff;font:inherit;font-weight:600;cursor:pointer;margin-top:18px}.btn:disabled{opacity:.6;cursor:default}
:focus-visible{outline:3px solid var(--acd);outline-offset:2px}
.jauge{height:12px;border-radius:99px;background:var(--line);overflow:hidden;margin:10px 0 6px}.jauge i{display:block;height:100%;background:var(--ink)}.jauge.plein i{background:var(--acd)}
.err{background:var(--errs);color:var(--err);border-radius:12px;padding:12px 14px;margin:14px 0;font-weight:600}.etat{background:var(--oks);color:var(--ok);border-radius:12px;padding:12px 14px;margin:14px 0;font-weight:600}
.piege{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
ul.dem{list-style:none;margin:10px 0 0;padding:0}ul.dem li{border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin:0 0 10px}
.tete{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center}.desc{white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0 0}
.st{display:inline-block;padding:2px 10px;border-radius:99px;font-size:13px;font-weight:700;background:var(--line)}.st.recue{background:var(--jaus);color:var(--jau)}.st.en_cours{background:#E8EEFF;color:#2443A6}.st.faite{background:var(--oks);color:var(--ok)}.st.hors_forfait{background:var(--errs);color:var(--err)}
.note{background:var(--bg);border-radius:10px;padding:8px 12px;margin:8px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}
#mo-liste div{margin:4px 0}.rouge{color:var(--err)}a{color:var(--acd)}footer{margin-top:16px;text-align:center;font-size:13px;color:var(--mut)}
</style>`;
function modifHtmlPage(titre, corps, script = false) {
  return `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${modifEsc(titre)}</title>${MODIF_STYLE}</head>` +
    `<body><main>${corps}<footer>LMS Digital · <a href="mailto:info@lmsdigital.ca">info@lmsdigital.ca</a> · 819 921-2085</footer></main>${script ? '<script src="/m/modif.js" defer></script>' : ""}</body></html>`;
}
export function modifPageMessage(titre, texte) {
  return modifHtmlPage(titre + " · LMS Digital", `<div class="carte"><p class="mut small">LMS Digital</p><h1>${modifEsc(titre)}</h1><p>${modifEsc(texte)}</p><p class="small mut">Une question ? Écrivez à <a href="mailto:info@lmsdigital.ca">info@lmsdigital.ca</a> ou appelez au 819 921-2085.</p></div>`);
}

/**
 * Page privée du client. v = { demandes, utilisees, maintenant, erreur, champ, valeurs, envoye }
 * Erreur d'un champ (v.champ : description, fichiers) : le message (annoncé, role="alert") est sous le champ, qui est marqué
 * (aria-invalid), lié au message (aria-describedby, avec son aide) et focalisé au chargement (autofocus) ; une autre erreur reste en
 * haut. WCAG 3.3.1, 4.1.3.
 */
export function modifPage(site, jeton, v) {
  const utilisees = Math.max(0, Number(v.utilisees) || 0), restantes = modifRestantes(utilisees), pct = Math.min(100, Math.round(utilisees / MODIF_MINUTES_MOIS * 100));
  const val = v.valeurs || {}, dom = modifDomaine(site), urg = val.urgence === "urgente" ? "urgente" : "normale";
  const bandeau = v.envoye ? `<p class="etat" role="status">Demande ${modifEsc(v.envoye)} reçue. Un accusé de réception part par courriel ; vous recevrez un autre courriel quand ce sera fait.</p>` : "";
  const enErreur = k => v.erreur && v.champ === k ? ' aria-invalid="true" autofocus' : "", decrit = (k, aide) => `aria-describedby="${v.erreur && v.champ === k ? "mo-erreur " : ""}${aide}"`;
  const message = v.erreur ? `<p class="err" role="alert" id="mo-erreur">${modifEsc(v.erreur)}${v.avecFichiers ? " Choisissez de nouveau vos fichiers avant d'envoyer." : ""}</p>` : "";
  const champ = v.erreur && ["description", "fichiers"].includes(v.champ) ? v.champ : "", ici = k => (champ === k ? message : ""), erreur = champ ? "" : message;
  const temps = `<h2>Temps de modification · ${modifEsc(modifNomMois(v.maintenant))}</h2>
<div class="jauge${restantes ? "" : " plein"}" role="img" aria-label="${utilisees} minutes utilisées sur ${MODIF_MINUTES_MOIS}"><i style="width:${pct}%"></i></div>
<p><b>${utilisees} min</b> utilisée${utilisees > 1 ? "s" : ""} sur ${MODIF_MINUTES_MOIS} ce mois-ci · <b>${restantes} min</b> restante${restantes > 1 ? "s" : ""}.</p>
<p class="small mut">Votre forfait Tranquillité comprend ${MODIF_MINUTES_MOIS} minutes de modifications par mois ; le compteur repart à zéro le 1er. Si une demande dépasse le temps restant, nous faisons ce qui entre, ou nous vous proposons une soumission pour le reste. Rien n'est facturé sans votre accord. Le temps de chaque demande est estimé par notre outil de production : si vous n'êtes pas d'accord avec une estimation ou avec le classement « hors forfait », écrivez à <a href="mailto:info@lmsdigital.ca">info@lmsdigital.ca</a> et le président de LMS Digital la revoit.</p>`;
  const urgences = Object.entries(MODIF_URGENCES).map(([k, u]) => `<label class="choix"><input type="radio" name="urgence" value="${k}"${k === urg ? " checked" : ""}><span><b>${u.nom}</b><br><span class="small mut">${modifEsc(u.texte)}</span></span></label>`).join("");
  const form = `<form id="mo-form" method="post" action="/m/${modifEsc(jeton)}" enctype="multipart/form-data"><h2>Nouvelle demande</h2>
<label for="mo-desc">Que voulez-vous changer ?</label><p class="small mut" id="mo-desc-aide">Soyez précis : le texte à remplacer et le nouveau texte, la photo à changer, le prix, les heures… Une demande par sujet, c'est plus simple à suivre.</p>
<textarea id="mo-desc" name="description" required minlength="3" maxlength="${MODIF_MAX_DESCRIPTION}" ${decrit("description", "mo-desc-aide")}${enErreur("description")}>${modifEsc(val.description)}</textarea>${ici("description")}
<label for="mo-page">Page visée <span class="mut">(choisissez ou écrivez)</span></label><input id="mo-page" type="text" name="page" list="mo-pages" maxlength="120" placeholder="Ex. : Accueil, Services, Contact…" value="${modifEsc(val.page)}">
<datalist id="mo-pages">${MODIF_PAGES.map(p => `<option value="${modifEsc(p)}">`).join("")}</datalist>
<fieldset><legend>Urgence</legend>${urgences}</fieldset>
<label for="mo-fic">Fichiers joints <span class="mut">(facultatif)</span></label><p class="small mut" id="mo-fic-aide">Jusqu'à ${MODIF_MAX_FICHIERS} fichiers : photos (JPG, PNG, WebP, GIF) ou PDF, 2,5 Mo chacun au plus. Envoyez seulement des fichiers que vous avez le droit d'utiliser.</p>
<input id="mo-fic" type="file" name="fichiers" multiple accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" ${decrit("fichiers", "mo-fic-aide")}${enErreur("fichiers")}>${ici("fichiers")}<div id="mo-liste" class="small" aria-live="polite"></div>
<div class="piege" aria-hidden="true"><label for="mo-site-web">Ne pas remplir ce champ</label><input id="mo-site-web" type="text" name="site_web" tabindex="-1" autocomplete="off"></div>
<button class="btn" type="submit">Envoyer la demande</button><p class="small mut">Vous recevez un accusé de réception par courriel, puis un avis quand c'est fait.</p></form>`;
  const liste = (v.demandes || []).map(d => {
    const fs = modifFichiers(d.fichiers), num = d.jour + "-" + d.n;
    const det = [`Reçue le ${modifEsc(modifDateLongue(d.recue))}`, d.page ? "page : " + modifEsc(d.page) : "", d.urgence === "urgente" ? "urgente" : "", fs.length ? fs.length + " fichier" + (fs.length > 1 ? "s" : "") : "", d.minutes ? d.minutes + " min" : ""].filter(Boolean).join(" · ");
    const desc = d.description.length > 600 ? d.description.slice(0, 600) + "…" : d.description;
    return `<li><div class="tete"><b>Demande ${modifEsc(num)}</b><span class="st ${modifEsc(d.statut)}">${modifEsc(MODIF_STATUTS[d.statut] || d.statut)}</span></div><p class="small mut">${det}</p><p class="desc">${modifEsc(desc)}</p>${d.note ? `<p class="note small"><b>Réponse :</b> ${modifEsc(d.note)}</p>` : ""}</li>`;
  }).join("");
  const hist = `<h2>Vos demandes</h2>${liste ? `<p class="small mut">Reçue : dans la file · En cours : on y travaille · Faite : en ligne · Hors forfait : dépasse le forfait, une soumission vous est proposée.</p><ul class="dem">${liste}</ul>` : '<p class="mut">Aucune demande pour l\'instant.</p>'}`;
  const confid = `<p class="small mut" style="margin-top:22px">Ce lien est personnel : ne le partagez pas. Vos demandes et vos fichiers servent seulement à faire ces modifications ; les fichiers sont transmis à notre production, puis retirés de ce serveur, et les demandes terminées sont effacées 12 mois après leur fermeture.</p>`;
  return modifHtmlPage("Demandes de modifications · " + site.nom, `<div class="carte"><p class="mut small">LMS Digital · forfait Tranquillité</p><h1>Demandes de modifications</h1><p class="mut">${modifEsc(site.nom)}${dom ? " · " + modifEsc(dom) : ""}</p>${bandeau}${erreur}${temps}${form}${hist}${confid}</div>`, true);
}

/** Amélioration facultative : liste des fichiers choisis, photos de plus de 1,5 Mo réduites (2000 px, JPEG) avant l'envoi. Aussi chargé par la page
 *  de suivi (retours.js, « Mes corrections » de la marque : mêmes identifiants mo-form, mo-fic, mo-liste ; data-max du champ : le nombre de fichiers). */
export const MODIF_SCRIPT = String.raw`(function(){"use strict";
var f=document.getElementById("mo-form"),inp=document.getElementById("mo-fic"),z=document.getElementById("mo-liste");if(!f||!inp||!z)return;
var b=f.querySelector("button[type=submit]"),MAX=+inp.getAttribute("data-max")||${MODIF_MAX_FICHIERS},LIM=${MODIF_MAX_OCTETS_FICHIER},RED=/^image\/(jpeg|png|webp)$/;
function mo(n){return(n/1e6).toFixed(1).replace(".",",")+"\u00a0Mo"}
function esc(s){return String(s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function lister(){var l=[].slice.call(inp.files||[]),t=l.length>MAX?'<div class="rouge"><b>'+MAX+" fichiers au plus\u00a0: retirez-en "+(l.length-MAX)+".</b></div>":"";
t+=l.map(function(x){return"<div>"+esc(x.name)+" · "+mo(x.size)+(x.size>LIM&&!RED.test(x.type)?' <b class="rouge">trop lourd (2,5\u00a0Mo au plus)</b>':x.size>1500000&&RED.test(x.type)?" (sera réduite)":"")+"</div>"}).join("");z.innerHTML=t}
function reduire(x){if(!RED.test(x.type)||x.size<=1500000||!window.URL||!URL.createObjectURL)return Promise.resolve(x);
return new Promise(function(ok){var u=URL.createObjectURL(x),i=new Image();
i.onload=function(){try{var k=Math.min(1,2000/Math.max(i.naturalWidth,i.naturalHeight)),c=document.createElement("canvas");c.width=Math.round(i.naturalWidth*k);c.height=Math.round(i.naturalHeight*k);c.getContext("2d").drawImage(i,0,0,c.width,c.height);URL.revokeObjectURL(u);
c.toBlob(function(bl){ok(bl&&bl.size<x.size?new File([bl],x.name.replace(/\.[^.]+$/,"")+".jpg",{type:"image/jpeg"}):x)},"image/jpeg",0.88)}catch(e){ok(x)}};
i.onerror=function(){URL.revokeObjectURL(u);ok(x)};i.src=u})}
inp.addEventListener("change",lister);
f.addEventListener("submit",function(ev){var l=[].slice.call(inp.files||[]);
if(l.length>MAX){ev.preventDefault();lister();inp.focus();return}
if(f.getAttribute("data-pret")||!l.some(function(x){return RED.test(x.type)&&x.size>1500000})||!window.DataTransfer||!window.File){b.disabled=true;b.textContent="Envoi…";return}
ev.preventDefault();b.disabled=true;b.textContent="Préparation des photos…";
Promise.all(l.map(reduire)).then(function(n){try{var dt=new DataTransfer();n.forEach(function(x){dt.items.add(x)});inp.files=dt.files}catch(e){}
f.setAttribute("data-pret","1");b.textContent="Envoi…";f.submit()})["catch"](function(){f.submit()})});
})();`;

/* ------------------------------------------------------------------ réponses */
const modifJson = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const modifHtml = (html, status = 200) => new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
  "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; img-src 'self' data: blob:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" } });
const modifIntrouvable = () => modifHtml(modifPageMessage("Lien introuvable", "Ce lien n'est pas valide, ou il a été remplacé par un plus récent. Écrivez-nous pour en recevoir un nouveau."), 404);
const modifRefus = () => modifJson({ ok: false, erreur: "Clé invalide." }, 401);

/* ------------------------------------------------------------------ courriels */
const modifLignes = l => l.filter(x => x !== null && x !== undefined).join("\n");
function modifCourrielLien(site, lien) {
  const dom = modifDomaine(site);
  return { objet: `Vos demandes de modifications · ${site.nom}`, corps: modifLignes([
    "Bonjour,", "", `Votre forfait Tranquillité comprend ${MODIF_MINUTES_MOIS} minutes de modifications par mois sur votre site${dom ? " " + dom : ""}.`,
    "Pour demander un changement (texte, photo, prix, heures, ajout d'une section…), utilisez votre page privée :", lien, "",
    "Décrivez le changement, joignez au besoin des photos ou un PDF, et choisissez l'urgence. Vous recevez un accusé de réception, puis un courriel quand c'est fait. La page montre aussi vos demandes et le temps utilisé ce mois-ci.", "",
    "Ce lien est personnel : ne le partagez pas, et gardez ce courriel pour le retrouver. Il peut être remplacé sur demande.", "", ...MODIF_SIGNATURE]) };
}
function modifCourrielRecu(site, dem, utilisees, lien) {
  const r = modifRestantes(utilisees);
  return { objet: `Demande de modification reçue · ${site.nom} · ${dem.numero}`, corps: modifLignes([
    "Bonjour,", "", `Nous avons bien reçu votre demande de modification ${dem.numero}${modifDomaine(site) ? " pour " + modifDomaine(site) : ""}.`, "",
    `Page : ${dem.page || "—"}`, `Urgence : ${MODIF_URGENCES[dem.urgence].nom}. ${MODIF_URGENCES[dem.urgence].texte}`, dem.fichiers.length ? `Fichiers joints : ${dem.fichiers.length}` : null, "",
    "Votre demande :", dem.description, "",
    `Temps de modification ce mois-ci : ${utilisees} min utilisée${utilisees > 1 ? "s" : ""} sur ${MODIF_MINUTES_MOIS} (${r} min restante${r > 1 ? "s" : ""}). Si la demande dépasse le temps restant, nous faisons ce qui entre, ou nous vous proposons une soumission pour le reste : rien n'est facturé sans votre accord.`, "",
    "Vous recevrez un courriel quand ce sera fait.", `Suivre vos demandes : ${lien}`, "", ...MODIF_SIGNATURE]) };
}
function modifCourrielAvis(site, dem, utilisees) {
  const urgente = dem.urgence === "urgente";
  return { objet: `${urgente ? "URGENT · " : ""}Modification demandée · ${site.nom} · ${dem.numero}`, corps: modifLignes([
    `Nouvelle demande de modification (forfait Tranquillité)${urgente ? " : URGENTE" : ""}.`, "",
    `Site : ${site.nom} (${site.id})${modifDomaine(site) ? " · " + modifDomaine(site) : ""}`, `Demande : ${dem.id}`, `Urgence : ${MODIF_URGENCES[dem.urgence].nom}`, `Page : ${dem.page || "—"}`,
    `Fichiers : ${dem.fichiers.length ? dem.fichiers.map(f => f.nom).join(", ") : "aucun"}`, `Minutes restantes ce mois-ci : ${modifRestantes(utilisees)} sur ${MODIF_MINUTES_MOIS}`, "",
    dem.description, "",
    `Elle est dans la file de production : ${dem.dossier}/demande.json (poussée aux 5 minutes).`,
    "Suivi : section « Demandes de modifications » de https://api.lmsdigital.ca/admin, ou POST /admin/modif-statut.", "Répondre à ce courriel écrit directement au client."]) };
}
export function modifCourrielSuivi(d, statut, note, minutesDemande, utilisees) {
  const r = modifRestantes(utilisees), quand = modifDateLongue(d.recue), num = d.jour + "-" + d.n;
  const temps = `Temps utilisé pour cette demande : ${minutesDemande} min. Ce mois-ci : ${utilisees} min sur ${MODIF_MINUTES_MOIS} (${r} min restante${r > 1 ? "s" : ""}).`;
  if (statut === "faite") return { objet: `Modification faite · ${d.nom} · ${num}`, corps: modifLignes([
    "Bonjour,", "", `Votre demande de modification du ${quand} (${num}) est faite${modifDomaine(d) ? " : les changements sont en ligne sur " + modifDomaine(d) : ""}.`, "",
    note ? "Précisions :\n" + note : null, note ? "" : null, temps, "",
    "Un détail à corriger ou une question ? Répondez simplement à ce courriel.", "Pour une autre demande, utilisez votre page privée (lien reçu dans le courriel « Vos demandes de modifications »).", "", ...MODIF_SIGNATURE]) };
  return { objet: `Votre demande de modification · hors forfait · ${d.nom} · ${num}`, corps: modifLignes([
    "Bonjour,", "", `Votre demande de modification du ${quand} (${num}) dépasse ce qui est inclus dans votre forfait Tranquillité (${MODIF_MINUTES_MOIS} minutes de modifications par mois).`, "",
    note ? "Précisions et soumission :\n" + note : "Nous vous proposons une soumission pour ce travail.", "", minutesDemande ? temps : null, minutesDemande ? "" : null,
    "Le temps de chaque demande est estimé par notre outil de production. Si vous n'êtes pas d'accord avec cette estimation ou avec le classement « hors forfait », répondez à ce courriel : le président de LMS Digital la revoit.",
    "Rien n'est facturé sans votre accord. Répondez à ce courriel pour accepter la soumission, la modifier ou en discuter.", "", ...MODIF_SIGNATURE]) };
}

/* ------------------------------------------------------------------ lien privé */
/**
 * Crée le lien privé d'un site et l'envoie au courriel du client. remplacer : l'ancien lien cesse de fonctionner ;
 * sinon (facturation automatique), rien ne se passe si le site a déjà un lien. Retourne { lien, envoye, deja, statut, detail }.
 */
async function modifCreerLien(env, o, site, { remplacer = true, origine = "https://api.lmsdigital.ca" } = {}) {
  const jeton = nouveauJeton(), hash = await modifHacher(jeton), quand = new Date().toISOString();
  const r = await env.DB.prepare(remplacer ? MODIF_SQL_LIEN_REMPLACER : MODIF_SQL_LIEN_SI_ABSENT).bind(site.id, hash, quand).run();
  if (!remplacer && !(r && r.meta && r.meta.changes)) return { deja: true };
  const lien = origine + "/m/" + jeton, c = modifCourrielLien(site, lien);
  // Connexion par lien : critique. Lien durable (pas un code de 20 minutes) : au plafond commun, il part demain par la file d'attente.
  const res = await o.envoyerCourriel(env, { a: site.courriel, nom: site.nom, objet: c.objet, corps: c.corps, priorite: "critique" });
  if (res && (res.ok || res.differe)) await env.DB.prepare(MODIF_SQL_LIEN_ENVOYE).bind(new Date().toISOString(), site.id, hash).run();
  return { lien, envoye: !!(res && res.ok), differe: !!(res && res.differe), statut: res && res.status, detail: res && res.detail, saute: !!(res && res.saute) };
}

/**
 * Point d'accroche de la facturation : le forfait Tranquillité d'un site devient actif → le lien part tout seul,
 * une seule fois (un site qui a déjà un lien le garde). Sans fiche de site : LMS est avisée par courriel.
 * o = { envoyerCourriel, origine }.
 */
export async function modifActiverTranquillite(env, siteId, o, { demande = "" } = {}) {
  const id = String(siteId || "").toLowerCase();
  const site = ID_SITE.test(id) ? await env.DB.prepare(MODIF_SQL_SITE).bind(id).first() : null;
  if (!modifActif(site) || !MODIF_COURRIEL.test(site.courriel || "")) {
    await o.envoyerCourriel(env, { priorite: "normal", a: env.NOTIFIER || "info@lmsdigital.ca", nom: "LMS Digital", objet: `Forfait Tranquillité actif : lien des modifications à envoyer · ${demande || id}`,
      corps: modifLignes([`Le forfait Tranquillité ${demande ? "de la demande " + demande + " " : ""}vient de devenir actif, mais ${!site ? `aucune fiche de site « ${id} » n'existe` : !modifActif(site) ? `la fiche du site « ${id} » est inactive` : `la fiche du site « ${id} » n'a pas de courriel valide`}.`, "",
        "Le lien de la page des demandes de modifications n'est donc pas parti.", "Crée ou corrige la fiche (POST /admin/sites), puis envoie le lien : POST /admin/modif-lien { \"site_id\": \"…\" } ou la section « Demandes de modifications » de /admin."]) });
    return { saute: "sans_site", site: id };
  }
  const r = await modifCreerLien(env, o, site, { remplacer: false, origine: o.origine });
  return r.deja ? { saute: "deja", site: id } : { ok: true, site: id, envoye: r.envoye };
}

/**
 * Appelé par le webhook Stripe (customer.subscription.*) : agit seulement quand l'abonnement DEVIENT actif
 * (création active, ou statut qui passe à « active ») et qu'il comprend le forfait Tranquillité.
 * Site : celui de la demande (idSiteDe), créé par le questionnaire de démarrage.
 */
export async function modifAbonnement(env, ev, o) {
  const s = (ev && ev.data && ev.data.object) || {}, avant = (ev && ev.data && ev.data.previous_attributes) || null;
  const devenu = s.status === "active" && (ev.type === "customer.subscription.created" || (ev.type === "customer.subscription.updated" && !!avant && Object.prototype.hasOwnProperty.call(avant, "status") && avant.status !== "active"));
  const demande = s.metadata && typeof s.metadata.demande === "string" ? s.metadata.demande : "";
  if (!devenu || !demande) return { saute: "pas_nouveau" };
  const cles = ((s.items && s.items.data) || []).map(i => (i && i.price && i.price.lookup_key) || "").filter(Boolean);
  let tranquillite = cles.some(k => k.startsWith("lms_forfait_tranquillite_"));
  if (!cles.length) {                                        // prix sans clé dans l'événement : la demande fait foi
    const d = await env.DB.prepare("SELECT id, donnees FROM demandes WHERE id = ?1").bind(demande).first();
    try { tranquillite = (JSON.parse((d && d.donnees) || "{}").forfaits_mensuels || []).includes("tranquillite"); } catch { tranquillite = false; }
  }
  if (!tranquillite) return { saute: "sans_tranquillite" };
  return modifActiverTranquillite(env, idSiteDe(demande), o, { demande });
}

/* ------------------------------------------------------------------ page du client */
async function modifRendre(env, site, jeton, v, status = 200) {
  const maintenant = new Date();
  const { results } = await env.DB.prepare(MODIF_SQL_HISTORIQUE).bind(site.id).all();
  const t = await env.DB.prepare(MODIF_SQL_MINUTES).bind(site.id, modifMois(maintenant)).first();
  return modifHtml(modifPage(site, jeton, { ...v, demandes: results || [], utilisees: t ? t.minutes : 0, maintenant }), status);
}

async function modifRecevoir(req, env, ctx, o, site, jeton) {
  const soi = new URL(req.url).origin, origine = req.headers.get("Origin");
  if (origine && origine !== soi) return modifHtml(modifPageMessage("Envoi refusé", "Cette demande ne vient pas de votre page privée."), 403);
  const echec = (status, erreur, valeurs, avecFichiers = false, champ = "") => modifRendre(env, site, jeton, { erreur, champ, valeurs, avecFichiers }, status);
  if (Number(req.headers.get("Content-Length") || 0) > MODIF_MAX_OCTETS_REQUETE) return echec(413, "Envoi trop lourd : 5 fichiers de 2,5 Mo au plus.");
  let form = null;
  try { form = await req.formData(); } catch { form = null; }
  if (!form) return echec(400, "Formulaire invalide. Réessayez.");
  const { d, fichiers, piege, erreur, statut, champ } = modifChamps(form);
  if (piege) return Response.redirect(soi + "/m/" + jeton, 303);              // robot : on fait semblant
  if (erreur) return echec(statut || 400, erreur, d, fichiers.length > 0, champ);

  const maintenant = new Date(), jour = modifJour(maintenant), mois = jour.slice(0, 7);
  const lim = (await env.DB.prepare(MODIF_SQL_LIMITES).bind(site.id, mois, jour).first()) || {};
  if ((lim.ouvertes || 0) >= MODIF_MAX_OUVERTES) return echec(429, `Vous avez déjà ${MODIF_MAX_OUVERTES} demandes en attente. Attendez qu'elles soient faites, ou regroupez vos changements dans une demande existante en nous écrivant à info@lmsdigital.ca.`, d, fichiers.length > 0);
  if ((lim.ce_mois || 0) >= MODIF_MAX_MOIS) return echec(429, `Limite de ${MODIF_MAX_MOIS} demandes par mois atteinte. Écrivez-nous à info@lmsdigital.ca pour la suite.`, d, fichiers.length > 0);

  // Fichiers : vrai type lu dans les octets, nom simplifié, encodés une seule fois (morceaux de PARTIE_OCTETS octets au plus, depart.js).
  const lus = [];
  for (const [i, f] of fichiers.entries()) {
    const octets = new Uint8Array(await f.arrayBuffer());
    const type = modifTypeReel(octets);
    if (!type) return echec(415, `« ${String(f.name || "fichier").slice(0, 80)} » n'est pas une image (JPG, PNG, WebP, GIF) ni un PDF valide.`, d, true, "fichiers");
    const morceaux = morceauxBase64(octets);
    lus.push({ nom: modifNomFichier(f.name, type, i + 1), type, taille: octets.length, morceaux });
  }
  const utilisees = Number(lim.minutes) || 0, restantes = modifRestantes(utilisees), quand = maintenant.toISOString();
  for (let essai = 0; essai < 3; essai++) {
    const n = (Number(lim.ce_jour) || 0) + 1 + essai, numero = jour + "-" + n, id = site.id + "/" + numero, dossier = "clients/" + site.id + "/modifications/" + numero;
    const pieces = lus.map(f => ({ nom: f.nom, type: f.type, taille: f.taille, chemin: dossier + "/" + f.nom,
      ...(f.morceaux.length > 1 ? { parties: cheminsParties(dossier + "/" + f.nom, f.morceaux.length) } : {}) }));
    const dem = { id, numero, dossier, urgence: d.urgence, page: d.page, description: d.description, fichiers: pieces };
    const fiche = modifFiche(site, dem, { quand, mois, utilisees, restantes });
    const q = [env.DB.prepare(MODIF_SQL_INSERER).bind(id, site.id, jour, n, mois, quand, d.urgence, d.page || null, d.description, JSON.stringify(pieces.map(p => ({ nom: p.nom, type: p.type, taille: p.taille, chemin: p.chemin }))))];
    lus.forEach((f, k) => f.morceaux.forEach((b64, m) => q.push(env.DB.prepare(MODIF_SQL_SORTIE).bind(pieces[k].parties ? pieces[k].parties[m] : pieces[k].chemin, b64, `Modification ${id} · ${f.nom}${f.morceaux.length > 1 ? " (" + (m + 1) + "/" + f.morceaux.length + ")" : ""}`, quand))));
    q.push(env.DB.prepare(MODIF_SQL_SORTIE).bind(dossier + "/demande.json", texteBase64(JSON.stringify(fiche, null, 2)), `Modification ${id}${d.urgence === "urgente" ? " (urgente)" : ""}`, quand));
    try { await modifLot(env, q); }
    catch (e) {
      if (/UNIQUE|PRIMARY|constraint/i.test(String(e && e.message)) && essai < 2) continue;      // numéro pris entre-temps : le suivant
      console.log("Modifications " + site.id + " : enregistrement impossible :", e && e.message);
      return echec(503, "Votre demande n'a pas pu être enregistrée. Réessayez dans quelques minutes ; si le problème continue, écrivez à info@lmsdigital.ca.", d, fichiers.length > 0);
    }
    const lien = soi + "/m/" + jeton, cr = modifCourrielRecu(site, dem, utilisees, lien), ca = modifCourrielAvis(site, dem, utilisees);
    ctx.waitUntil((async () => {
      await o.envoyerCourriel(env, { a: env.NOTIFIER || "info@lmsdigital.ca", nom: "LMS Digital", objet: ca.objet, corps: ca.corps, repondreA: site.courriel, repondreNom: site.nom, priorite: "bas" });   // copie : la demande est déjà dans la file de production
      if (MODIF_COURRIEL.test(site.courriel || "")) await o.envoyerCourriel(env, { a: site.courriel, nom: site.nom, objet: cr.objet, corps: cr.corps, priorite: "normal" });
    })().catch(e => console.log("Modifications " + id + " : courriels :", e && e.message)));
    return Response.redirect(lien + "?envoye=" + numero, 303);
  }
  return echec(409, "Envoi simultané : réessayez dans un instant.", d, fichiers.length > 0);
}

/** demande.json : tout ce qu'il faut à la production pour faire la modification sans rien demander. */
export function modifFiche(site, dem, { quand, mois, utilisees, restantes }) {
  const domaines = (() => { try { return Array.isArray(site.domaines) ? site.domaines : JSON.parse(site.domaines || "[]"); } catch { return []; } })();
  const morceaux = dem.fichiers.some(f => f.parties);
  const consigne = [
    `Demande de modification du forfait Tranquillité (${MODIF_MINUTES_MOIS} minutes par mois). ${dem.urgence === "urgente" ? "URGENTE : traite-la avant les autres. " : ""}`,
    restantes > 0
      ? `Il reste ${restantes} minute${restantes > 1 ? "s" : ""} ce mois-ci (au moment de la demande). Si la demande entre dans ce temps, fais-la au complet. Si elle le dépasse, fais seulement la partie qui entre dans le temps restant (la plus utile d'abord) et décris le reste dans la note en proposant une soumission ; ou, si elle ne se découpe pas (nouvelle page, refonte, nouvelle fonction), ne commence rien et propose une soumission (statut hors_forfait). `
      : "Il ne reste aucune minute ce mois-ci (au moment de la demande) : ne fais pas la modification, propose une soumission (statut hors_forfait), sauf si le mois a changé depuis. ",
    "Ne dépasse jamais le temps restant sans l'accord du client. Le temps compte dans le mois où tu fais le travail ; si tu as déjà travaillé pour ce site aujourd'hui ou si le mois a changé, compte aussi les minutes des retours modif_statut déjà envoyés pour ce site ce mois-ci ; dans le doute, ne fais que ce qui entre sûrement dans le temps restant. ",
    "Soumission : prix fixe d'après data/catalogue.json (ex. une page de plus = l'option « Page »), avec le travail prévu, dans la note. ",
    "Quand c'est commencé, fini ou hors forfait, signale-le par un fichier retours/<AAAA-MM-JJ>-modif_statut-<id>.json dans le dépôt lms-production (voir « suivi » et le README de lms-production, section Retours ; jamais de route /admin) : statut, minutes réellement utilisées, et une note en français pour le client ; elle lui est envoyée par courriel.",
    morceaux ? " " + CONSIGNE_PARTIES : ""
  ].join("");
  return {
    type: "modification", id: dem.id, numero: dem.numero, recue: quand,
    site: { id: site.id, nom: site.nom, domaines, apercu: APERCU + "/" + site.id + "/" },
    urgence: dem.urgence, urgence_texte: MODIF_URGENCES[dem.urgence].texte, page: dem.page || null, demande: dem.description,
    pieces_jointes: dem.fichiers,
    forfait: { nom: "Tranquillité", minutes_par_mois: MODIF_MINUTES_MOIS, mois, minutes_utilisees: utilisees, minutes_restantes: restantes },
    consigne,
    suivi: {
      fichier: "retours/<AAAA-MM-JJ>-modif_statut-<id>.json (dépôt lms-production, un fichier par changement de statut, poussé par la production)",
      corps: { id: dem.id, statut: "faite", minutes: 0, note: "Ce qui a été fait, en français, pour le client." },
      statuts: { en_cours: "commencée (aucun courriel)", faite: "terminée : courriel au client avec la note", hors_forfait: "dépasse le forfait : courriel au client avec la note (soumission)" },
      minutes: "minutes ajoutées à la demande et au mois en cours, de 0 à 600 par appel ; un seul appel par séance de travail"
    }
  };
}

async function modifPageClient(req, env, ctx, o, jeton) {
  if (!jetonValide(jeton)) return modifIntrouvable();
  await o.assurerTables(env);
  const l = await env.DB.prepare(MODIF_SQL_PAR_JETON).bind(await modifHacher(jeton)).first();
  if (!l) return modifIntrouvable();
  if (!modifActif(l)) return modifHtml(modifPageMessage("Lien inactif", "Ce site n'est plus hébergé par LMS Digital : les demandes de modifications sont fermées."), 403);
  const site = { id: l.site_id, nom: l.nom, domaines: l.domaines, courriel: l.courriel };
  if (req.method === "POST") return modifRecevoir(req, env, ctx, o, site, jeton);
  const envoye = new URL(req.url).searchParams.get("envoye") || "";
  return modifRendre(env, site, jeton, { envoye: MODIF_NUMERO.test(envoye) ? envoye : "" });
}

/* ------------------------------------------------------------------ administration */
async function modifCorps(req) { try { const b = await req.json(); return b && typeof b === "object" && !Array.isArray(b) ? b : null; } catch { return null; } }

async function modifAdminLien(req, env, o) {
  if (!(await o.autorise(req, env))) return modifRefus();
  const b = await modifCorps(req), id = b && typeof b.site_id === "string" ? b.site_id.trim().toLowerCase() : "";
  if (!ID_SITE.test(id)) return modifJson({ ok: false, erreur: "Identifiant de site invalide (ex. toitures-gagnon)." }, 400);
  await o.assurerTables(env);
  const site = await env.DB.prepare(MODIF_SQL_SITE).bind(id).first();
  if (!site) return modifJson({ ok: false, erreur: "Site introuvable : créez d'abord sa fiche (POST /admin/sites)." }, 404);
  if (!modifActif(site)) return modifJson({ ok: false, erreur: "Ce site est inactif." }, 409);
  if (!MODIF_COURRIEL.test(site.courriel || "")) return modifJson({ ok: false, erreur: "La fiche du site n'a pas de courriel valide." }, 400);
  const r = await modifCreerLien(env, o, site, { remplacer: true, origine: new URL(req.url).origin });
  return modifJson({ ok: true, site: id, courriel: site.courriel, lien: r.lien, envoye: r.envoye,
    ...(r.envoye ? {} : { avis: r.saute ? "Courriels pas encore branchés (ZEPTO_TOKEN) : envoie ce lien au client toi-même." : r.differe ? "Plafond quotidien des courriels atteint : le lien partira demain (file d'attente). Pour qu'il arrive aujourd'hui, envoie-le au client toi-même." : `Courriel non parti (${r.statut || "?"} ${r.detail || ""}) : envoie ce lien au client toi-même.` }) });
}

async function modifAdminStatut(req, env, o) {
  if (!(await o.autorise(req, env))) return modifRefus();
  const b = await modifCorps(req);
  if (!b || typeof b.id !== "string" || !MODIF_ID.test(b.id)) return modifJson({ ok: false, erreur: "Demande invalide : id de la forme « site/AAAA-MM-JJ-n »." }, 400);
  if (!MODIF_STATUTS[b.statut]) return modifJson({ ok: false, erreur: "Statut invalide : recue, en_cours, faite ou hors_forfait." }, 400);
  const minutes = b.minutes == null || b.minutes === "" ? 0 : Number(b.minutes);
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > MODIF_MAX_MINUTES_APPEL) return modifJson({ ok: false, erreur: `Minutes invalides : un nombre entier de 0 à ${MODIF_MAX_MINUTES_APPEL}.` }, 400);
  if (b.note != null && typeof b.note !== "string") return modifJson({ ok: false, erreur: "Note invalide : du texte." }, 400);
  if (typeof b.note === "string" && b.note.length > MODIF_MAX_NOTE) return modifJson({ ok: false, erreur: `Note trop longue : ${MODIF_MAX_NOTE} caractères au plus.` }, 400);
  await o.assurerTables(env);
  const d = await env.DB.prepare(MODIF_SQL_DEMANDE).bind(b.id).first();
  if (!d) return modifJson({ ok: false, erreur: "Demande introuvable." }, 404);
  const maintenant = new Date(), quand = maintenant.toISOString(), mois = modifMois(maintenant);
  const note = typeof b.note === "string" ? modifT(b.note, MODIF_MAX_NOTE) || null : d.note;
  const ferme = MODIF_FERMES.includes(b.statut) ? d.ferme || quand : null;
  const q = [env.DB.prepare(MODIF_SQL_STATUT).bind(b.statut, minutes, note, quand, ferme, d.id)];
  if (minutes) q.push(env.DB.prepare(MODIF_SQL_AJOUTER_TEMPS).bind(d.site_id, mois, minutes));
  await modifLot(env, q);
  const t = await env.DB.prepare(MODIF_SQL_MINUTES).bind(d.site_id, mois).first(), utilisees = t ? Number(t.minutes) || 0 : 0;
  const total = (Number(d.minutes) || 0) + minutes;
  let courriel = "aucun";
  if (MODIF_FERMES.includes(b.statut) && d.statut !== b.statut) {           // un seul avis par changement de statut
    if (!d.nom || !MODIF_COURRIEL.test(d.courriel || "")) courriel = "sans_courriel";
    else {
      const c = modifCourrielSuivi(d, b.statut, note, total, utilisees);
      const r = await o.envoyerCourriel(env, { a: d.courriel, nom: d.nom, objet: c.objet, corps: c.corps, priorite: "normal" });
      courriel = r && r.ok ? "envoye" : r && r.saute ? "pas_active" : r && r.differe ? "en_file" : "echec";
    }
  }
  return modifJson({ ok: true, demande: { id: d.id, statut: b.statut, minutes: total, note, ferme }, mois, minutes_mois: utilisees, minutes_restantes: modifRestantes(utilisees), courriel });
}

async function modifAdminListe(req, env, o) {
  if (!(await o.autorise(req, env))) return modifRefus();
  await o.assurerTables(env);
  const mois = modifMois(new Date());
  const { results: ss } = await env.DB.prepare(MODIF_SQL_SITES).all();
  const { results: ls } = await env.DB.prepare(MODIF_SQL_LIENS).all();
  const { results: ds } = await env.DB.prepare(MODIF_SQL_OUVERTES).all();
  const { results: ts } = await env.DB.prepare(MODIF_SQL_TEMPS_MOIS).bind(mois).all();
  const lienDe = Object.fromEntries((ls || []).map(x => [x.site_id, { cree: x.cree, envoye: x.envoye }]));
  const tempsDe = Object.fromEntries((ts || []).map(x => [x.site_id, Number(x.minutes) || 0]));
  const ouvertes = {};
  for (const d of ds || []) (ouvertes[d.site_id] = ouvertes[d.site_id] || []).push({ ...d, numero: d.jour + "-" + d.n, fichiers: modifFichiers(d.fichiers), dossier: "clients/" + d.site_id + "/modifications/" + d.jour + "-" + d.n });
  const sites = (ss || []).filter(s => lienDe[s.id] || ouvertes[s.id]).map(s => {
    const l = ouvertes[s.id] || [];
    return { id: s.id, nom: s.nom, domaine: modifDomaine(s), courriel: s.courriel, actif: modifActif(s) ? 1 : 0, lien: lienDe[s.id] || null,
      minutes_mois: tempsDe[s.id] || 0, minutes_restantes: modifRestantes(tempsDe[s.id]), urgentes: l.filter(d => d.urgence === "urgente").length, ouvertes: l };
  }).sort((a, b) => (b.urgentes - a.urgentes) || (b.ouvertes.length - a.ouvertes.length) || String(a.nom).localeCompare(String(b.nom), "fr"));
  return modifJson({ ok: true, courriel: !!env.ZEPTO_TOKEN, mois, minutes_par_mois: MODIF_MINUTES_MOIS, sites,
    sans_lien: (ss || []).filter(s => !lienDe[s.id] && modifActif(s)).map(s => ({ id: s.id, nom: s.nom })) });
}

/** Routeur du module : null si la route n'est pas à lui. */
export async function modifRouter(req, env, ctx, o) {
  const p = new URL(req.url).pathname, m = req.method;
  if (p === "/admin/modif" && m === "GET") return modifAdminListe(req, env, o);
  if (p === "/admin/modif-lien" && m === "POST") return modifAdminLien(req, env, o);
  if (p === "/admin/modif-statut" && m === "POST") return modifAdminStatut(req, env, o);
  if (p === "/m/modif.js" && m === "GET") return new Response(MODIF_SCRIPT, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" } });
  const r = p.match(/^\/m\/([^/]+)\/?$/);
  if (!r || (m !== "GET" && m !== "POST")) return null;
  return modifPageClient(req, env, ctx, o, r[1]);
}

/* ------------------------------------------------------------------ tâche quotidienne */
/** Purge : demandes fermées depuis plus de 12 mois (et celles des sites supprimés), fichiers déjà poussés en production, compteurs de plus de 13 mois. */
export async function modifPurger(env, maintenant = new Date()) {
  const limite = new Date(maintenant - MODIF_RETENTION_JOURS * 864e5).toISOString(), moisMin = modifMois(new Date(maintenant - 400 * 864e5));
  const [demandes, liens, temps, sortie] = MODIF_SQL_PURGE;
  await modifLot(env, [env.DB.prepare(demandes).bind(limite), env.DB.prepare(liens), env.DB.prepare(temps).bind(moisMin), env.DB.prepare(sortie).bind(limite)]);
}
