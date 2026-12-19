/**
 * LMS Digital — désabonnement des courriels (Loi canadienne anti-pourriel, LCAP, art. 6(2) et 11 ; Règlement du CRTC, art. 3).
 * Information juridique, pas un avis : registre juridique « casl-transactionnels-sites-clients ».
 *
 * Tout courriel qui sort de LMS vers une adresse externe (au nom d'un commerce client ou de LMS lui-même) offre, en plus de la
 * réponse « ARRÊT » (ou « désabonner »), un lien signé qui marche tout seul, sans frais, au moins 60 jours après l'envoi
 * (DSB_JOURS : 400), et qui prend effet tout de suite (la loi donne 10 jours ouvrables au plus).
 *
 *   GET  /desabonnement?s=<site>&e=<empreinte>&x=<expiration>&t=<signature>
 *        page « Se désabonner » : nom du commerce, ce qui s'arrête, ce qui continue, bouton « Confirmer ». Le GET ne change RIEN :
 *        les antivirus et les aperçus de courriel ouvrent les liens tout seuls (ils désabonneraient tout le monde).
 *   POST même adresse
 *        enregistre l'exclusion, puis « C'est fait ». Le corps « List-Unsubscribe=One-Click » (RFC 8058 : bouton « Se désabonner »
 *        de Gmail, Outlook, Apple Mail…) fait la même chose. Pas de vérification d'origine : la signature est l'autorisation, et le
 *        pire qu'un tiers puisse faire avec le lien de quelqu'un est de le désabonner.
 *   GET  /admin/desabonnements            (clé ADMIN_KEY) nombre d'exclusions par site, jamais les empreintes ni les adresses.
 *   POST /admin/desabonnements { site, courriel }   (clé ADMIN_KEY) note une réponse « ARRÊT » ou « désabonner » reçue par courriel.
 *
 * Lien : s = id du site (sites.id) ou « _lms » (DSB_LMS : courriels de LMS lui-même) ; e = empreinte de l'adresse (jamais l'adresse
 * en clair dans l'URL) ; x = expiration (secondes Unix) ; t = HMAC-SHA256 de « s|e|x », 128 bits, avec le secret SEL_IP (déjà là :
 * empreintes d'IP, sceau de l'assistant) dérivé par le préfixe « desabonnement| ». Sans SEL_IP, aucun lien (le pied garde
 * « ARRÊT »). Changer SEL_IP rend invalides les liens déjà envoyés (la page dit alors de répondre « ARRÊT ») ; les exclusions, elles,
 * restent : leur empreinte ne dépend d'aucun secret.
 *
 * Empreinte : SHA-256 de « lms-desabonnement|<adresse en minuscules> », 32 premiers caractères hexadécimaux. Seule chose gardée
 * (table desabonnements : site, empreinte, date, source) : jamais l'adresse. La destruction d'un dossier (vieprivee.js,
 * conservation.js) ne l'efface PAS : sinon on écrirait de nouveau à la personne. Politique de confidentialité, section 8.
 *
 * Avant chaque envoi NON essentiel (DSB_TYPES), une seule lecture D1 (dsbExclu, appelée par index.js › envoyerCourriel et par la file
 * d'attente) : personne désabonnée → rien n'est envoyé. Les courriels essentiels partent quand même, avec le lien.
 * Pied et en-têtes (index.js › envoyerZepto) : dsbAjouterLien met « Se désabonner : <lien> » sous la phrase « ARRÊT » / « désabonner »,
 * et List-Unsubscribe + List-Unsubscribe-Post (RFC 2369 et 8058) partent dans mime_headers de ZeptoMail.
 *
 * Tous les noms de ce module commencent par « dsb » ou « DSB_ » (le Worker est assemblé en un seul fichier).
 */
import { fiLireBorne } from "./fiabilite.js";

export const DSB_ORIGINE = "https://api.lmsdigital.ca";
export const DSB_CHEMIN = "/desabonnement";
export const DSB_JOURS = 400;                    // validité du lien (LCAP : au moins 60 jours après l'envoi)
export const DSB_LMS = "_lms";                   // « site » des courriels de LMS Digital lui-même (un id de sites commence par une lettre ou un chiffre)
const DSB_SITE = /^(?:_lms|[a-z0-9][a-z0-9-]{1,40})$/;
const DSB_HEX = /^[0-9a-f]{32}$/;
const DSB_COURRIEL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,255}\.[a-z]{2,24}$/i;

/**
 * Courriels envoyés pour un commerce (ou pour LMS) : ESSENTIELS (true) ou NON (false). msg.desabo = { site, type } (index.js › envoyerCourriel).
 * Essentiel : nécessaire à un service que la personne vient de demander, ou à ce qu'elle a déjà réservé ; il part même si elle s'est
 *   désabonnée, toujours avec le lien (le moyen de se désabonner reste offert sur tout message : art. 6(2) et 11).
 * Non essentiel : rappel ou avis dont elle peut se passer ; jamais envoyé à une personne désabonnée (une lecture D1 avant l'envoi).
 * Type inconnu : traité comme NON essentiel (mieux vaut retenir un courriel que d'écrire à une personne désabonnée).
 */
export const DSB_TYPES = {
  // Rendez-vous en ligne (rdv.js), au client du commerce
  rdv_confirmation: true,        // confirmation du rendez-vous qu'elle vient de prendre (avec son lien d'annulation)
  rdv_annulation: true,          // son rendez-vous est annulé par le commerce (ou LMS) : sans cet avis, elle se déplacerait pour rien
  rdv_rappel: false,             // rappel la veille : la confirmation suffit
  // Espace client (portail.js), au client du commerce
  portail_lien: true,            // lien de connexion qu'elle vient de demander (20 minutes)
  portail_avis: false,           // « nouveau document » ou « nouvelle facture » : tout est dans son espace client
  // Courriels de LMS Digital à ses propres clients (site « _lms »). Sans msg.desabo, un courriel de LMS est essentiel (accusé de
  // réception, soumission, factures, paiements, questionnaire, liens privés, avis de destruction, rappels de domaine) : il garde le lien.
  lms_rapport_mensuel: false,    // rapport mensuel du site (surveillance.js)
  lms_rappel_soumission: false,  // rappel doux d'une soumission ni payée ni expirée, 48 h après (parcours.js › paRappels)
  lms_infolettre_confirmation: true,   // courriel de confirmation de l'inscription à l'infolettre, demandé à l'instant (infolettre.js)
  lms_suivi_site: false          // « votre site a 30 jours », bilan annuel du site livré (fidelite.js)
};
export const dsbEssentiel = type => DSB_TYPES[type] === true;

export const DSB_SQL_TABLES = [
  "CREATE TABLE IF NOT EXISTS desabonnements (site_id TEXT NOT NULL, empreinte TEXT NOT NULL, quand TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'lien', PRIMARY KEY (site_id, empreinte))",
  "CREATE INDEX IF NOT EXISTS idx_desabonnements_empreinte ON desabonnements (empreinte)"     // exportation d'une personne (vieprivee.js)
];
export const DSB_SQL_EXCLU = "SELECT 1 AS x FROM desabonnements WHERE site_id = ?1 AND empreinte = ?2";
export const DSB_SQL_NOTER = "INSERT INTO desabonnements (site_id, empreinte, quand, source) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(site_id, empreinte) DO NOTHING";
const DSB_SQL_PAGE = "SELECT (SELECT nom FROM sites WHERE id = ?1) AS nom, (SELECT quand FROM desabonnements WHERE site_id = ?1 AND empreinte = ?2) AS deja";
export const DSB_SQL_PAR_SITE = "SELECT d.site_id, s.nom, COUNT(*) AS n, MAX(d.quand) AS dernier FROM desabonnements d LEFT JOIN sites s ON s.id = d.site_id GROUP BY d.site_id ORDER BY n DESC, d.site_id";

/** Table et index : appelé une fois par assurerTables (index.js › creerTables), en un seul aller-retour. */
export async function dsbTables(env) {
  const q = DSB_SQL_TABLES.map(s => env.DB.prepare(s));
  if (typeof env.DB.batch === "function") await env.DB.batch(q);
  else for (const s of q) await s.run();
}

/* ------------------------------------------------------------------ empreinte, signature, lien */
const dsbHex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
export const dsbNormaliser = c => String(c ?? "").trim().toLowerCase();
/** Empreinte d'une adresse : SHA-256, sans secret (une exclusion ne doit jamais se perdre si un secret change), 128 bits. */
export async function dsbEmpreinte(courriel) {
  return dsbHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("lms-desabonnement|" + dsbNormaliser(courriel)))).slice(0, 32);
}
const dsbCles = new Map();
async function dsbSigner(env, texte) {
  const secret = String((env && env.SEL_IP) || "");
  if (!secret) return "";
  let k = dsbCles.get(secret);
  if (!k) {
    k = await crypto.subtle.importKey("raw", new TextEncoder().encode("desabonnement|" + secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    if (dsbCles.size > 4) dsbCles.clear();
    dsbCles.set(secret, k);
  }
  return dsbHex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(texte))).slice(0, 32);
}
/** Comparaison en temps constant (la durée ne dit rien de la signature attendue). */
const dsbEgal = (a, b) => { if (a.length !== b.length || !a.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

/** Lien signé, valide DSB_JOURS jours ; "" sans secret SEL_IP, site invalide ou adresse vide. */
export async function dsbLien(env, site, courriel, maintenant = Date.now()) {
  if (!env || !env.SEL_IP || !DSB_SITE.test(String(site || "")) || !dsbNormaliser(courriel)) return "";
  const e = await dsbEmpreinte(courriel), x = Math.floor(maintenant / 1000) + DSB_JOURS * 86400;
  return `${DSB_ORIGINE}${DSB_CHEMIN}?s=${site}&e=${e}&x=${x}&t=${await dsbSigner(env, `${site}|${e}|${x}`)}`;
}
/** Lien d'un courriel (index.js › envoyerZepto) : site du commerce (msg.desabo.site) ou LMS ; jamais vers une adresse de LMS. */
export async function dsbLienPour(env, a, desabo, maintenant = Date.now()) {
  if (/@lmsdigital\.ca$/i.test(dsbNormaliser(a))) return "";
  return dsbLien(env, desabo && desabo.site ? desabo.site : DSB_LMS, a, maintenant);
}
/** Paramètres d'un lien → { site, empreinte, expire } ; { erreur: "invalide" } (incomplet ou modifié) ; { erreur: "expire", site }. */
export async function dsbVerifier(env, p, maintenant = Date.now()) {
  const s = p.get("s") || "", e = p.get("e") || "", x = p.get("x") || "", t = p.get("t") || "";
  if (!DSB_SITE.test(s) || !DSB_HEX.test(e) || !/^\d{9,11}$/.test(x) || !DSB_HEX.test(t)) return { erreur: "invalide" };
  if (!dsbEgal(await dsbSigner(env, `${s}|${e}|${x}`), t)) return { erreur: "invalide" };
  if (Number(x) * 1000 < maintenant) return { erreur: "expire", site: s };
  return { site: s, empreinte: e, expire: Number(x) };
}

/* ------------------------------------------------------------------ pied et en-têtes */
// La phrase de désabonnement des pieds : sites.js › piedCommerce (« répondez « ARRÊT » à ce courriel »), data/courriels.json › pied et
// sites.js › piedLcap (« répondez « désabonner » », « écrivez « désabonner » à info@lmsdigital.ca »), rapport mensuel (surveillance.js).
const DSB_PHRASE = /, (répondez|écrivez) «[ \u00a0](ARRÊT|désabonner)[ \u00a0]»/;
/**
 * Ajoute le lien au pied : la dernière ligne qui offre « ARRÊT » ou « désabonner » devient « …, utilisez le lien ci-dessous ou
 * répondez « ARRÊT » à ce courriel. », suivie de « Se désabonner : <lien> ». Sans cette phrase : le lien à la fin du courriel.
 */
export function dsbAjouterLien(corps, lien) {
  const texte = String(corps ?? "");
  if (!lien) return texte;
  const l = texte.split("\n");
  for (let i = l.length - 1; i >= 0; i--) {
    if (!DSB_PHRASE.test(l[i])) continue;
    l[i] = l[i].replace(DSB_PHRASE, (m, verbe, mot) => `, utilisez le lien ci-dessous ou ${verbe} « ${mot} »`);
    l.splice(i + 1, 0, "Se désabonner : " + lien);
    return l.join("\n");
  }
  return texte.replace(/\s+$/, "") + "\n\nSe désabonner : " + lien;
}
/** En-têtes du désabonnement en un clic (RFC 2369 et 8058), pour mime_headers de ZeptoMail. */
export const dsbEntetes = lien => ({ "List-Unsubscribe": "<" + lien + ">", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });

/* ------------------------------------------------------------------ vérification avant l'envoi */
const DSB_RETENU = { ok: false, exclu: true, status: 0, detail: "personne désabonnée : courriel non essentiel retenu" };
/**
 * Avant l'envoi : null si le courriel peut partir ; sinon { ok: false, exclu: true, … } (rien n'est envoyé). Une lecture D1, seulement
 * pour un courriel non essentiel (msg.desabo.type) et seulement si les courriels sont branchés. Base illisible (table absente juste
 * après une mise à jour) : la table est créée et la lecture refaite ; sinon le courriel non essentiel est retenu (jamais d'envoi à
 * l'aveugle à une personne peut-être désabonnée).
 */
export async function dsbExclu(env, msg) {
  const d = msg && msg.desabo;
  if (!d || dsbEssentiel(d.type) || !env.ZEPTO_TOKEN) return null;
  if (!(d.type in DSB_TYPES)) console.log("Désabonnement : type de courriel inconnu (" + String(d.type).slice(0, 40) + "), traité comme non essentiel.");
  if (!DSB_SITE.test(String(d.site || "")) || !dsbNormaliser(msg.a)) { console.log("Désabonnement : site ou adresse manquant, courriel non essentiel retenu :", msg.objet); return { ...DSB_RETENU, inconnu: true }; }
  const e = await dsbEmpreinte(msg.a), lire = () => env.DB.prepare(DSB_SQL_EXCLU).bind(d.site, e).first();
  let x;
  try { x = await lire(); }
  catch {
    try { await dsbTables(env); x = await lire(); }
    catch (err) { console.log("Désabonnement : base illisible, courriel non essentiel retenu :", err && err.message); return { ...DSB_RETENU, inconnu: true }; }
  }
  if (!x) return null;
  console.log(`Désabonnement : courriel non essentiel (${d.type}) retenu pour ${d.site === DSB_LMS ? "LMS" : d.site}.`);   // jamais l'adresse au journal
  return { ...DSB_RETENU };
}

/* ------------------------------------------------------------------ page publique */
const dsbEsc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DSB_STYLE = `:root{color-scheme:light;--bg:#F7F7F5;--card:#fff;--ink:#18181B;--mut:#5C5C66;--line:#E6E4DF;--ac:#FF5B23;--acd:#C2410C;--ok:#18794E;--oks:#E9F6EF;--err:#A11A1F;--errs:#FDECEC}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:560px;margin:0 auto;padding:clamp(20px,6vh,64px) 16px 40px}.carte{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:clamp(20px,5vw,32px)}
h1{font-size:clamp(22px,5vw,27px);line-height:1.2;margin:2px 0 10px}p{margin:10px 0}.mut{color:var(--mut)}.small{font-size:14px}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:8px 26px;border-radius:12px;border:0;background:var(--ink);color:#fff;font:inherit;font-weight:600;cursor:pointer;margin-top:10px}
:focus-visible{outline:3px solid var(--acd);outline-offset:2px}.etat{background:var(--oks);color:var(--ok);border-radius:12px;padding:10px 14px;margin:0 0 14px;font-weight:700}
.err{background:var(--errs);color:var(--err);border-radius:12px;padding:10px 14px;margin:0 0 14px;font-weight:700}a{color:var(--acd)}footer{margin-top:16px;text-align:center;font-size:13px;color:var(--mut)}footer a{color:inherit}`;
const DSB_POLITIQUE = "https://lmsdigital.ca/confidentialite.html#conservation";
/**
 * Page HTML : aucun script, aucun témoin, aucune ressource externe ; CSP stricte (style permis par nonce), formulaire vers soi seulement.
 * Mêmes en-têtes que les pages du portail (portail.js › PC_ENTETES) ; index.js ajoute HSTS, X-Robots-Tag et la typographie.
 */
function dsbPage(titre, corps, status = 200) {
  const nonce = dsbHex(crypto.getRandomValues(new Uint8Array(16)));
  const html = `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">` +
    `<title>${dsbEsc(titre)}</title><style nonce="${nonce}">${DSB_STYLE}</style></head><body><main><div class="carte">${corps}</div>` +
    `<footer>Désabonnement géré par <a href="https://lmsdigital.ca">LMS Digital</a> · <a href="${DSB_POLITIQUE}">Politique de confidentialité</a></footer></main></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'` } });
}
/** Ce qui s'arrête et ce qui continue, selon qui envoie. */
function dsbQui(site, nom) {
  if (site === DSB_LMS) return { nom: "LMS Digital",
    arret: "les courriels non essentiels de LMS Digital : l'infolettre, le suivi et le bilan annuel de votre site, les offres, le rappel d'une soumission et le rapport mensuel de votre site",
    continue: "Les messages nécessaires à un service en cours continuent : factures, paiements, liens que vous demandez et avis exigés par la loi." };
  const n = nom || "ce commerce";
  return { nom: n,
    arret: `les rappels et les avis non essentiels que ${n} vous envoie par LMS Digital (rappels de rendez-vous, avis de votre espace client)`,
    continue: "Les messages nécessaires à un service que vous demandez continuent : confirmation d'un rendez-vous que vous prenez, lien de connexion que vous demandez." };
}
const dsbDate = iso => { try { return new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeZone: "America/Toronto" }).format(new Date(iso)); } catch { return ""; } };
const DSB_AUTRE_MOYEN = "Pour vous désabonner, répondez « ARRÊT » au courriel reçu, ou écrivez à info@lmsdigital.ca : votre demande sera traitée dans les 10 jours ouvrables.";

async function dsbPublic(req, env, o) {
  if (!["GET", "HEAD", "POST"].includes(req.method)) return dsbPage("Méthode non permise", `<h1>Méthode non permise</h1><p>${dsbEsc(DSB_AUTRE_MOYEN)}</p>`, 405);
  const url = new URL(req.url), v = await dsbVerifier(env, url.searchParams);
  if (v.erreur === "invalide") return dsbPage("Lien de désabonnement invalide", `<p class="err" role="alert">Lien invalide</p><h1>Ce lien de désabonnement n'est pas valide</h1>` +
    `<p>Il est incomplet ou a été modifié (un logiciel de courriel coupe parfois les longues adresses).</p><p>${dsbEsc(DSB_AUTRE_MOYEN)}</p>`, 400);
  if (v.erreur === "expire") return dsbPage("Lien de désabonnement expiré", `<p class="err" role="alert">Lien expiré</p><h1>Ce lien de désabonnement a expiré</h1>` +
    `<p>Il était valide ${DSB_JOURS} jours après l'envoi du courriel. Le lien du courriel le plus récent marche toujours.</p><p>${dsbEsc(DSB_AUTRE_MOYEN)}</p>`, 410);
  await o.assurerTables(env);
  const action = DSB_CHEMIN + url.search, P = s => env.DB.prepare(s);
  if (req.method === "POST") {
    // Bouton « Confirmer » de la page, ou désabonnement en un clic du logiciel de courriel (RFC 8058 : corps « List-Unsubscribe=One-Click »).
    const corps = await fiLireBorne(req, 2048), unClic = /^\s*List-Unsubscribe=One-Click\s*$/i.test(corps || "");
    const lot = [P(DSB_SQL_NOTER).bind(v.site, v.empreinte, new Date().toISOString(), unClic ? "un_clic" : "lien"), P(DSB_SQL_PAGE).bind(v.site, v.empreinte)];
    const r = typeof env.DB.batch === "function" ? await env.DB.batch(lot) : [await lot[0].run(), await lot[1].all()];
    const x = ((r[1] && r[1].results) || [])[0] || {}, q = dsbQui(v.site, x.nom);
    console.log(`Désabonnement : ${v.site === DSB_LMS ? "LMS" : v.site} (${unClic ? "un clic" : "lien"})${r[0] && r[0].meta && r[0].meta.changes ? "" : ", déjà fait"}.`);
    return dsbPage("C'est fait", `<p class="etat" role="status">C'est fait</p><h1>Vous êtes désabonné</h1>` +
      `<p>Vous ne recevrez plus ${dsbEsc(q.arret)}. C'est en vigueur tout de suite.</p><p class="mut small">${dsbEsc(q.continue)}</p>` +
      `<p class="mut small">Nous gardons seulement une empreinte de votre adresse courriel (pas l'adresse elle-même) : c'est ce qui nous empêche de vous écrire de nouveau.</p>`);
  }
  const x = (await P(DSB_SQL_PAGE).bind(v.site, v.empreinte).first()) || {}, q = dsbQui(v.site, x.nom);
  if (x.deja) return dsbPage("Déjà désabonné", `<p class="etat" role="status">Déjà fait</p><h1>Vous êtes déjà désabonné</h1>` +
    `<p>Depuis le ${dsbEsc(dsbDate(x.deja))}, vous ne recevez plus ${dsbEsc(q.arret)}.</p><p class="mut small">${dsbEsc(q.continue)}</p>`);
  return dsbPage("Se désabonner · " + q.nom, `<p class="mut small">${dsbEsc(q.nom)}</p><h1>Se désabonner</h1>` +
    `<p>Confirmez pour ne plus recevoir ${dsbEsc(q.arret)}.</p><p class="mut small">${dsbEsc(q.continue)}</p>` +
    `<form method="post" action="${dsbEsc(action)}"><button class="btn">Confirmer</button></form>` +
    `<p class="mut small">Aucun témoin. Nous gardons seulement une empreinte de votre adresse courriel, pas l'adresse elle-même.</p>`);
}

/* ------------------------------------------------------------------ administration */
const dsbJson = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
/** Nombre d'exclusions par site (/admin et /admin/desabonnements) : { total, sites: [{ site, nom, n, dernier }] }. Jamais les empreintes. */
export async function dsbParSite(env) {
  let rs = [];
  try { rs = (await env.DB.prepare(DSB_SQL_PAR_SITE).all()).results || []; } catch { /* table pas encore créée */ }
  const sites = rs.map(x => ({ site: x.site_id, nom: x.site_id === DSB_LMS ? "LMS Digital" : x.nom || x.site_id, n: Number(x.n) || 0, dernier: x.dernier || null }));
  return { total: sites.reduce((t, x) => t + x.n, 0), sites };
}
async function dsbAdmin(req, env, o) {
  if (!["GET", "POST"].includes(req.method)) return dsbJson({ ok: false, erreur: "Méthode non permise." }, 405);
  if (!(await o.autorise(req, env))) return dsbJson({ ok: false, erreur: "Clé invalide." }, 401);
  await o.assurerTables(env);
  if (req.method === "GET") return dsbJson({ ok: true, ...(await dsbParSite(env)) });
  // Une réponse « ARRÊT » (au commerce) ou « désabonner » (à LMS) reçue par courriel : notée ici, l'adresse n'est pas gardée.
  let b = null; try { b = await req.json(); } catch { /* corps invalide */ }
  const site = b && typeof b.site === "string" ? b.site.trim().toLowerCase() : "", courriel = b && typeof b.courriel === "string" ? b.courriel.trim() : "";
  if (!DSB_SITE.test(site)) return dsbJson({ ok: false, erreur: "Site invalide : l'id du site (ex. toitures-gagnon), ou « _lms » pour les courriels de LMS Digital." }, 400);
  if (!DSB_COURRIEL.test(courriel)) return dsbJson({ ok: false, erreur: "Courriel invalide." }, 400);
  if (site !== DSB_LMS && !(await env.DB.prepare("SELECT id FROM sites WHERE id = ?1").bind(site).first())) return dsbJson({ ok: false, erreur: "Site introuvable." }, 404);
  const r = await env.DB.prepare(DSB_SQL_NOTER).bind(site, await dsbEmpreinte(courriel), new Date().toISOString(), "admin").run();
  return dsbJson({ ok: true, site, deja: !(r && r.meta && r.meta.changes) });
}

/** Routeur du module : null si la route n'est pas à lui. o : { autorise, assurerTables } (index.js). */
export async function dsbRouter(req, env, ctx, o) {
  const p = new URL(req.url).pathname;
  if (p === DSB_CHEMIN) return dsbPublic(req, env, o);
  if (p === "/admin/desabonnements") return dsbAdmin(req, env, o);
  return null;
}
