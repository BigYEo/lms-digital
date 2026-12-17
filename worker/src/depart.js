/**
 * Questionnaire de démarrage : après le dépôt, le client donne tout ce qu'il faut pour produire son site
 * (textes, services, heures, photos, logo, domaine, courriel du formulaire). Rien à demander par courriel.
 * GET  /s/<jeton>/depart              le questionnaire (brouillon gardé sur le serveur)
 * POST /s/<jeton>/depart              enregistre (brouillon) ou envoie (final: true)
 * POST /s/<jeton>/depart/fichier      une photo ou le logo (image redimensionnée dans le navigateur)
 * POST /s/<jeton>/depart/retirer      retire une photo pas encore envoyée en production
 * Tout ce qui est envoyé passe par la « sortie » : une file poussée vers le dépôt GitHub privé de production
 * dès que GITHUB_TOKEN et GITHUB_DEPOT existent (tâche planifiée aux 5 minutes).
 * Un fichier de plus de PARTIE_OCTETS octets part en parties « nom.partie-1 », « nom.partie-2 »… (morceauxBase64, cheminsParties :
 * partagés avec modif.js) ; la liste « parties » de questionnaire.json dit à la production quoi recoller (CONSIGNE_PARTIES).
 */
import { accLegalValider, accLegalManquants, accLegalBesoin, accLegalSection, accBlocAcces } from "./acces.js";

export const SQL_DEPART = [
  "CREATE TABLE IF NOT EXISTS departs (demande TEXT PRIMARY KEY, donnees TEXT NOT NULL, cree TEXT NOT NULL, maj TEXT NOT NULL, soumis TEXT)",
  "CREATE TABLE IF NOT EXISTS fichiers (id TEXT PRIMARY KEY, demande TEXT NOT NULL, role TEXT NOT NULL, nom TEXT NOT NULL, type TEXT NOT NULL, taille INTEGER NOT NULL, chemin TEXT NOT NULL, cree TEXT NOT NULL, parties INTEGER NOT NULL DEFAULT 1)",
  "CREATE INDEX IF NOT EXISTS idx_fichiers_demande ON fichiers (demande)",
  "CREATE TABLE IF NOT EXISTS sortie (id INTEGER PRIMARY KEY AUTOINCREMENT, chemin TEXT NOT NULL, contenu TEXT, message TEXT NOT NULL, cree TEXT NOT NULL, pousse INTEGER NOT NULL DEFAULT 0, essais INTEGER NOT NULL DEFAULT 0, erreur TEXT)"
];
// Base créée avant les parties : la colonne s'ajoute (les anciens fichiers valent 1 : une seule ligne) ; déjà là, SQLite refuse (« duplicate column ») et on passe.
const SQL_DEPART_COLONNES = ["ALTER TABLE fichiers ADD COLUMN parties INTEGER NOT NULL DEFAULT 1"];
export async function departColonnes(env) {
  await Promise.allSettled(SQL_DEPART_COLONNES.map(async s => env.DB.prepare(s).run()));
}
export const SQL_SORTIE = "INSERT INTO sortie (chemin, contenu, message, cree) VALUES (?1, ?2, ?3, ?4)";
export const MAX_PHOTOS = 30;
export const MAX_OCTETS_FICHIER = 2_500_000;
export const TYPES_IMAGES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/svg+xml": "svg" };
export const LOT_SORTIE = 8;              // fichiers poussés par passage (limite de requêtes du Worker gratuit)
// Octets par ligne de la file « sortie » : 1,2 Mo en base64, loin de la limite de 2 Mo d'une ligne D1 ; et chaque fichier poussé
// reste sous 1 Mo, la taille que l'API Contents de GitHub lit avec le type par défaut (lecture du sha pour remplacer un fichier).
// C'est aussi la cible des photos réduites dans le navigateur : une photo = une seule ligne dans le cas normal.
export const PARTIE_OCTETS = 900_000;

const tD = (v, max) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, max) : "");
const COURRIEL_D = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,255}\.[a-z]{2,24}$/i;
const lienD = v => { const s = tD(v, 300); if (!s) return ""; try { const u = new URL(/^https?:\/\//i.test(s) ? s : "https://" + s); return /\./.test(u.hostname) && /^https?:$/.test(u.protocol) ? u.href : ""; } catch { return ""; } };

/** Champs du questionnaire, nettoyés et bornés. Les champs légaux (acces.js) suivent la commande : format vérifié ici, manquants à l'envoi final. */
export function validerDepart(o) {
  if (!o || typeof o !== "object") return { erreur: "Questionnaire invalide." };
  const services = (Array.isArray(o.services) ? o.services : []).slice(0, 15)
    .map(s => ({ nom: tD(s && s.nom, 100), texte: tD(s && s.texte, 600) })).filter(s => s.nom);
  const d = {
    nom_affiche: tD(o.nom_affiche, 120), slogan: tD(o.slogan, 160), description: tD(o.description, 1500), distingue: tD(o.distingue, 1500),
    fondee: tD(o.fondee, 20), territoire: tD(o.territoire, 400), licences: tD(o.licences, 300),
    telephone: tD(o.telephone, 40), courriel_public: tD(o.courriel_public, 160), adresse: tD(o.adresse, 300), afficher_adresse: o.afficher_adresse === true,
    heures: tD(o.heures, 600), reseaux: (Array.isArray(o.reseaux) ? o.reseaux : String(o.reseaux || "").split(/\s+/)).map(lienD).filter(Boolean).slice(0, 8),
    services, domaine_choisi: tD(o.domaine_choisi, 80).toLowerCase(), domaine_existant: tD(o.domaine_existant, 120).toLowerCase(),
    courriel_formulaire: tD(o.courriel_formulaire, 160), redaction: o.redaction === "nous" ? "nous" : "moi",
    couleurs_logo: tD(o.couleurs_logo, 300), aime: tD(o.aime, 1000), remarques: tD(o.remarques, 2000)
  };
  if (d.courriel_public && !COURRIEL_D.test(d.courriel_public)) return { erreur: "Le courriel public n'est pas valide." };
  if (d.courriel_formulaire && !COURRIEL_D.test(d.courriel_formulaire)) return { erreur: "Le courriel qui recevra les messages du site n'est pas valide." };
  const lg = accLegalValider(o.legal);
  if (lg.erreur) return { erreur: lg.erreur };
  if (lg.legal) d.legal = lg.legal;
  return { donnees: d };
}
/** Ce qu'il faut absolument pour produire : vérifié seulement à l'envoi final. dem = la demande (champs légaux selon la commande). */
/** Migration d'un ancien site (option, ou site actuel refait) : textes et photos viennent de l'ancien site. */
const migrationDe = p => !!(p && ((Array.isArray(p.options) && p.options.includes("migration")) || (p.depart === "existant" && p.gamme)));
export function manquants(d, nbPhotos, dem) {
  const m = [], mig = migrationDe(dem && dem.donnees);
  if (!d.nom_affiche) m.push("le nom de l'entreprise à afficher");
  if (!d.telephone && !d.courriel_public) m.push("un téléphone ou un courriel public");
  if (!d.services.length) m.push("au moins un service");
  if (!d.courriel_formulaire) m.push("le courriel qui recevra les messages du site");
  if (d.redaction === "moi" && !d.description && !mig) m.push("une courte description de l'entreprise (ou choisissez « Écrivez-les pour moi »)");
  if (!nbPhotos && !mig) m.push("au moins une photo (ou écrivez dans les remarques que vous voulez des photos sous licence)");
  m.push(...accLegalManquants(d, accLegalBesoin(dem)));
  return nbPhotos === 0 && /photo/i.test(d.remarques) ? m.filter(x => !x.startsWith("au moins une photo")) : m;
}

export const cheminClient = id => "clients/" + id.replace(/[^A-Za-z0-9-]/g, "");
export function nomFichier(nom, type, n) {
  const base = String(nom || "photo").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\.[a-z0-9]+$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "photo";
  return String(n).padStart(2, "0") + "-" + base + "." + TYPES_IMAGES[type];
}
/** Vérifie la signature des octets : le type annoncé doit être le vrai type. */
export function typeReel(octets, annonce) {
  const b = octets, h = (...x) => x.every((v, i) => b[i] === v);
  if (annonce === "image/jpeg") return h(0xFF, 0xD8, 0xFF);
  if (annonce === "image/png") return h(0x89, 0x50, 0x4E, 0x47);
  if (annonce === "image/webp") return h(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45;
  if (annonce === "image/svg+xml") { const s = new TextDecoder().decode(b.slice(0, 2000)).trimStart(); return /^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(s); }
  return false;
}
/* Base64 rapide, partagé par toute la file de production (depart.js, modif.js, index.js). Plan gratuit : ~10 ms de CPU par requête.
 * Uint8Array.prototype.toBase64 (natif) si le moteur l'a ; sinon une table de 4096 paires de caractères (12 bits → 2 caractères) :
 * environ 20 fois moins de calcul que l'ancien btoa(String.fromCharCode(...)) (2,5 Mo : ~5 ms au lieu de ~115 ms, voir test.mjs). */
const B64_ALPHABET = new TextEncoder().encode("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/");
let b64Paires = null;
export function enBase64(o) {
  if (typeof o.toBase64 === "function") return o.toBase64();
  if (!b64Paires) {                                          // paires écrites en Uint16 : dans l'ordre des octets de la machine
    const petit = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1, A = B64_ALPHABET;
    b64Paires = new Uint16Array(4096);
    for (let i = 0; i < 4096; i++) b64Paires[i] = petit ? A[i >> 6] | (A[i & 63] << 8) : (A[i >> 6] << 8) | A[i & 63];
  }
  const A = B64_ALPHABET, P = b64Paires, n = o.length, r = n % 3, m = n - r, out = new Uint8Array(Math.ceil(n / 3) * 4), v = new Uint16Array(out.buffer, 0, out.length >> 1);
  let j = 0;
  for (let i = 0; i < m; i += 3) { const x = (o[i] << 16) | (o[i + 1] << 8) | o[i + 2]; v[j++] = P[x >> 12]; v[j++] = P[x & 4095]; }
  let k = j * 2;
  if (r === 1) { const x = o[m] << 16; out[k++] = A[x >> 18]; out[k++] = A[(x >> 12) & 63]; out[k++] = 61; out[k++] = 61; }
  else if (r === 2) { const x = (o[m] << 16) | (o[m + 1] << 8); out[k++] = A[x >> 18]; out[k++] = A[(x >> 12) & 63]; out[k++] = A[(x >> 6) & 63]; out[k++] = 61; }
  return new TextDecoder().decode(out);
}
export const texteBase64 = texte => enBase64(new TextEncoder().encode(texte));
/** Un fichier pour la file « sortie » : base64 de chaque partie de PARTIE_OCTETS octets au plus (une seule si le fichier est petit). */
export function morceauxBase64(octets) {
  const m = [];
  for (let k = 0; k < octets.length || k === 0; k += PARTIE_OCTETS) m.push(enBase64(octets.subarray(k, k + PARTIE_OCTETS)));
  return m;
}
/** Chemins dans le dépôt : le fichier lui-même, ou « chemin.partie-1 » … « chemin.partie-n ». */
export const cheminsParties = (chemin, n) => n > 1 ? Array.from({ length: n }, (_, k) => chemin + ".partie-" + (k + 1)) : [chemin];
/** Requêtes (pour un lot D1) qui retirent de la file un fichier pas encore poussé, avec toutes ses parties. */
export const retraitsSortie = (env, f) => cheminsParties(f.chemin, Number(f.parties) || 1)
  .map(c => env.DB.prepare("DELETE FROM sortie WHERE chemin = ?1 AND pousse = 0").bind(c));
/** Consigne pour la production (questionnaire.json, demande.json des modifications) quand un fichier arrive en parties. */
export const CONSIGNE_PARTIES = "Fichiers en parties : un fichier qui a une liste « parties » est arrivé en morceaux (une ligne de la base du serveur ne dépasse pas 2 Mo). " +
  "Recolle exactement ces parties, dans l'ordre de la liste (ex. cat photo.jpg.partie-1 photo.jpg.partie-2 photo.jpg.partie-3 > photo.jpg), " +
  "vérifie que le résultat fait « taille » octets, puis supprime ces .partie-*. N'utilise jamais un .partie-* absent de la liste (reste d'un fichier remplacé). " +
  "Si une partie manque encore, attends la prochaine production.";

const escD = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const jsonPage = o => JSON.stringify(o).replace(/</g, "\\u003c");

/** La page du questionnaire. d = demande, dep = { donnees, soumis } ou null, fs = fichiers déjà reçus,
 * acc = étape « Donnez-nous accès » (acces.js › accPourDepart) ou null. Sections 7 et 8 selon la commande : renseignements légaux, accès. */
export function pageDepart(cat, d, jeton, dep, fs, acc = null) {
  const p = d.donnees || {}, x = (dep && dep.donnees) || {};
  const { legal: leg, vente } = accLegalBesoin(d), secLegal = accLegalSection(d, x, 7), secAcces = accBlocAcces(acc, jeton, secLegal ? 8 : 7);
  const val = (k, def = "") => escD(x[k] ?? def);
  const tpl = (cat.templates || []).find(t => t.id === p.depart);
  const redac = (p.options || []).includes("redaction") || p.gamme === "haut";
  // rédaction commandée (option ou Haut de gamme) : « Écrivez-les pour moi » est coché d'avance, comme la commande ; la réponse gardée l'emporte
  const redacChoix = x.redaction === "nous" || x.redaction === "moi" ? x.redaction : redac ? "nous" : "moi";
  // Site actuel (« J'ai déjà un site ») : son adresse, et la migration de ses textes et photos.
  let actuel = ""; try { const u = p.depart === "existant" && p.existant && typeof p.existant.url === "string" ? p.existant.url.trim() : ""; actuel = u ? new URL(/^https?:\/\//i.test(u) ? u : "https://" + u).hostname.replace(/^www\./, "") : ""; } catch { actuel = ""; }
  if (!/^[a-z0-9.-]+\.[a-z]{2,24}$/.test(actuel)) actuel = "";
  const mig = migrationDe(p);
  const init = { donnees: { ...x, services: x.services && x.services.length ? x.services : [{ nom: "", texte: "" }] }, fichiers: fs.map(f => ({ id: f.id, nom: f.nom, role: f.role, taille: f.taille })), soumis: dep && dep.soumis || null, max: MAX_PHOTOS, cible: PARTIE_OCTETS, limite: MAX_OCTETS_FICHIER };
  return `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>Questionnaire de démarrage · LMS Digital</title>
<style>
:root{color-scheme:light;--bg:#F7F7F5;--card:#fff;--ink:#18181B;--mut:#6B6B73;--line:#E6E4DF;--ac:#FF5B23;--acd:#C2410C;--ok:#18794E;--oks:#E9F6EF;--er:#A11A1F;--ers:#FDECEC}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:15.5px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:820px;margin:0 auto;padding:28px 16px 80px}.doc{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:clamp(18px,4vw,36px)}
.logo{display:flex;align-items:center;gap:10px;font-weight:700;font-size:18px}.logo i{width:28px;height:28px;border-radius:8px;background:var(--ac)}
h1{font-size:28px;line-height:1.15;margin:14px 0 6px}h2{font-size:18px;margin:30px 0 4px;padding-top:18px;border-top:1px solid var(--line)}.mut{color:var(--mut)}.small{font-size:13px}
label{display:block;margin:14px 0 0;font-weight:600;font-size:14.5px}label span{display:block;font-weight:400;color:var(--mut);font-size:13px}
input[type=text],input[type=tel],input[type=email],textarea{width:100%;margin-top:6px;padding:12px 13px;border:1px solid var(--line);border-radius:10px;font:inherit;background:#fff;color:inherit}textarea{min-height:96px;resize:vertical}
input:focus-visible,textarea:focus-visible,button:focus-visible{outline:3px solid var(--ac);outline-offset:2px}
.row2{display:grid;grid-template-columns:1fr 1fr;gap:0 14px}@media(max-width:600px){.row2{grid-template-columns:1fr}}
.svc{border:1px solid var(--line);border-radius:12px;padding:4px 14px 14px;margin-top:12px;position:relative}.svc .x{position:absolute;right:8px;top:8px}
.choix{display:flex;gap:10px;flex-wrap:wrap;margin-top:8px}.choix label{margin:0;font-weight:500;display:flex;gap:8px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:10px 14px;cursor:pointer}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 22px;border-radius:12px;border:0;background:var(--ink);color:#fff;font-weight:600;font-size:16px;line-height:1;font-family:inherit;cursor:pointer}
.btn.sec{background:#fff;color:var(--ink);border:1px solid var(--line)}.btn.mini{min-height:36px;padding:0 12px;font-size:14px}.btn:disabled{opacity:.55;cursor:default}
.drop{border:2px dashed var(--line);border-radius:14px;padding:22px;text-align:center;margin-top:10px;cursor:pointer}.drop.on{border-color:var(--ac);background:#FFF1EB}
.photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:10px;margin-top:12px}.ph{border:1px solid var(--line);border-radius:10px;overflow:hidden;font-size:12px;position:relative;background:var(--bg)}
.ph img{display:block;width:100%;aspect-ratio:4/3;object-fit:cover;background:#eee}.ph div{padding:6px 8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ph button{position:absolute;top:6px;right:6px;border:0;border-radius:8px;background:rgba(0,0,0,.65);color:#fff;width:28px;height:28px;cursor:pointer}
.barre{position:sticky;bottom:0;background:rgba(247,247,245,.95);backdrop-filter:blur(6px);border-top:1px solid var(--line);margin:28px -16px -80px;padding:14px 16px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.etat{border-radius:12px;padding:12px 14px;margin-top:14px;font-weight:600}.etat.ok{background:var(--oks);color:var(--ok)}.etat.err{background:var(--ers);color:var(--er)}
#msg{font-size:14px;color:var(--mut)}a{color:var(--acd)}
</style></head><body><main><div class="doc">
<div class="logo"><i></i>LMS Digital</div>
<h1>Questionnaire de démarrage</h1>
<p class="mut">${escD(d.entreprise)} · projet ${escD(d.id)}${tpl ? " · " + escD(tpl.metier) + " : " + escD(tpl.type) : ""}</p>
<p>Ces informations servent à produire votre site. Écrivez comme vous parlez : ${redac ? "<b>la rédaction est incluse</b>, nous réécrivons tout pour le Web et pour Google." : "nous corrigeons et mettons en forme pour le Web."} Vos réponses sont gardées à mesure : vous pouvez revenir plus tard avec le même lien.</p>
${mig ? `<p><b>Migration${actuel ? ` de ${escD(actuel)}` : " de votre ancien site"} :</b> on en récupère les textes et les photos. Remplissez seulement ce qui manque ou ce qui change : la description et les photos sont alors facultatives.${actuel ? "" : " Indiquez l'adresse de votre ancien site dans les remarques."}</p>` : ""}
${dep && dep.soumis ? `<div class="etat ok">Questionnaire reçu le ${escD(new Date(dep.soumis).toLocaleDateString("fr-CA", { timeZone: "America/Toronto" }))}. Vous pouvez encore le modifier et le renvoyer.</div>` : ""}
<form id="f" novalidate>
<h2>1. Votre entreprise</h2>
<div class="row2"><label>Nom à afficher sur le site *<input type="text" name="nom_affiche" maxlength="120" value="${val("nom_affiche", d.entreprise)}"></label>
<label>Slogan <span>Facultatif</span><input type="text" name="slogan" maxlength="160" value="${val("slogan")}"></label></div>
<label>Décrivez votre entreprise en quelques phrases${redac ? "" : " *"}<span>Ce que vous faites, pour qui, depuis quand.</span><textarea name="description" maxlength="1500">${val("description")}</textarea></label>
<label>Ce qui vous distingue de vos concurrents<span>Garanties, rapidité, expérience, prix, équipement…</span><textarea name="distingue" maxlength="1500">${val("distingue")}</textarea></label>
<div class="row2"><label>Année de fondation<input type="text" name="fondee" maxlength="20" value="${val("fondee")}"></label>
<label>Licences, permis, assurances<span>Ex. : RBQ 1234-5678-90</span><input type="text" name="licences" maxlength="300" value="${val("licences")}"></label></div>
<label>Territoire desservi${leg ? " *" : ""}<span>Villes ou régions${leg ? " : obligatoire si vous n'affichez pas d'adresse" : ""}</span><input type="text" name="territoire" maxlength="400" value="${val("territoire")}"></label>

<h2>2. Vos services</h2><p class="mut small">Un bloc par service. ${redac ? "Quelques mots suffisent." : "Une ou deux phrases par service."}</p>
<div id="svcs"></div><button type="button" class="btn sec mini" id="addSvc" style="margin-top:10px">+ Ajouter un service</button>

<h2>3. Pour vous joindre</h2>
<div class="row2"><label>Téléphone public<input type="tel" name="telephone" maxlength="40" value="${val("telephone")}"></label>
<label>Courriel public<input type="email" name="courriel_public" maxlength="160" value="${val("courriel_public")}"></label></div>
<label>Adresse${vente ? " *" : ""}<span>${vente ? "Adresse d'affaires : obligatoire pour vendre en ligne" : "Facultatif"}</span><input type="text" name="adresse" maxlength="300" value="${val("adresse")}"></label>
<div class="choix"><label><input type="checkbox" name="afficher_adresse"${x.afficher_adresse ? " checked" : ""}> Afficher l'adresse sur le site, la carte et la fiche Google</label></div>
<label>Heures d'ouverture${leg ? " *" : ""}<span>Ex. : lundi au vendredi, 7 h à 17 h · urgences 24/7</span><textarea name="heures" maxlength="600" style="min-height:70px">${val("heures")}</textarea></label>
<label>Vos pages Facebook, Instagram, LinkedIn…<span>Une adresse par ligne</span><textarea name="reseaux" maxlength="2400" style="min-height:70px">${escD((x.reseaux || []).join("\n"))}</textarea></label>
<label>Courriel qui recevra les messages du formulaire du site *<input type="email" name="courriel_formulaire" maxlength="160" value="${val("courriel_formulaire", /@/.test(d.contact || "") ? d.contact : "")}"></label>

<h2>4. Photos et logo</h2>
<p class="mut small">Vos réalisations, votre équipe, vos camions, votre local. Jusqu'à ${MAX_PHOTOS} photos ; elles sont réduites automatiquement. Envoyez seulement des photos qui vous appartiennent ou que vous avez le droit d'utiliser.</p>
<div class="drop" id="drop" role="button" tabindex="0">Glissez vos photos ici ou <b>touchez pour choisir</b><input type="file" id="fic" accept="image/*" multiple hidden></div>
<div class="photos" id="photos"></div>
<label style="margin-top:18px">Votre logo<span>Facultatif : SVG, PNG ou JPG. Si vous avez pris le Kit de marque, on l'a déjà.</span></label>
<div class="choix"><button type="button" class="btn sec mini" id="btnLogo">Choisir le logo</button><input type="file" id="ficLogo" accept="image/svg+xml,image/png,image/jpeg,image/webp" hidden><span id="logoNom" class="mut small"></span></div>
<label>Couleurs ou style souhaités<span>Ex. : celles de mon logo, bleu marine et orange, sobre…</span><input type="text" name="couleurs_logo" maxlength="300" value="${val("couleurs_logo")}"></label>

<h2>5. Votre domaine</h2>
<div class="row2"><label>Domaine souhaité<span>Nous le réservons à votre nom.</span><input type="text" name="domaine_choisi" maxlength="80" value="${val("domaine_choisi", actuel ? "" : p.domaine || "")}"></label>
<label>Vous avez déjà un domaine ?<span>Indiquez-le : on vous guidera pour le brancher.</span><input type="text" name="domaine_existant" maxlength="120" value="${val("domaine_existant", actuel)}"></label></div>

<h2>6. Les textes</h2>
<div class="choix"><label><input type="radio" name="redaction" value="moi"${redacChoix === "moi" ? " checked" : ""}> J'ai écrit mes textes ci-dessus</label><label><input type="radio" name="redaction" value="nous"${redacChoix === "nous" ? " checked" : ""}> Écrivez-les pour moi${redac ? " (inclus)" : ""}</label></div>
<label>Sites que vous aimez, ce qui vous plaît<textarea name="aime" maxlength="1000" style="min-height:70px">${val("aime")}</textarea></label>
<label>Autre chose à nous dire ?<textarea name="remarques" maxlength="2000">${val("remarques")}</textarea></label>
${secLegal}
${secAcces}

<div class="barre"><button type="submit" class="btn" id="envoyer">Envoyer le questionnaire</button><button type="button" class="btn sec" id="garder">Enregistrer et finir plus tard</button><span id="msg" role="status"></span></div>
<div id="etat"></div>
</form></div>
<p class="mut small" style="text-align:center;margin-top:18px">${escD(cat.entreprise.raison_sociale)} · ${escD(cat.entreprise.nom_commercial)} · info@lmsdigital.ca · 819 921-2085</p></main>
<script type="application/json" id="init">${jsonPage(init)}</script>
<script>
(function () {
  var I = JSON.parse(document.getElementById("init").textContent), F = document.getElementById("f"), base = location.pathname.replace(/\\/$/, "");
  var fichiers = I.fichiers, sale = false, msg = document.getElementById("msg");
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function svc(s) { var d = document.createElement("div"); d.className = "svc"; d.innerHTML = '<button type="button" class="btn sec mini x" aria-label="Retirer ce service">×</button><label>Service<input type="text" data-s="nom" maxlength="100" value="' + esc(s.nom) + '"></label><label>Description<textarea data-s="texte" maxlength="600" style="min-height:64px">' + esc(s.texte) + '</textarea></label>'; d.querySelector(".x").onclick = function () { d.remove(); sale = true; }; document.getElementById("svcs").appendChild(d); }
  (I.donnees.services || []).forEach(svc);
  document.getElementById("addSvc").onclick = function () { svc({ nom: "", texte: "" }); };
  function lire() {
    var o = {}; ["nom_affiche", "slogan", "description", "distingue", "fondee", "licences", "territoire", "telephone", "courriel_public", "adresse", "heures", "courriel_formulaire", "couleurs_logo", "domaine_choisi", "domaine_existant", "aime", "remarques"].forEach(function (k) { o[k] = F.elements[k].value; });
    o.afficher_adresse = F.elements.afficher_adresse.checked; o.redaction = (F.querySelector("input[name=redaction]:checked") || {}).value || "moi";
    o.reseaux = F.elements.reseaux.value.split(/\\s+/).filter(Boolean);
    var lg = F.querySelectorAll("[data-legal]"); if (lg.length) { o.legal = {}; Array.prototype.forEach.call(lg, function (e) { var k = e.getAttribute("data-legal"); if (e.type === "checkbox") o.legal[k] = e.checked; else if (e.type === "radio") { if (e.checked) o.legal[k] = e.value; } else o.legal[k] = e.value; }); }
    o.services = Array.prototype.map.call(document.querySelectorAll(".svc"), function (d) { return { nom: d.querySelector("[data-s=nom]").value, texte: d.querySelector("[data-s=texte]").value }; });
    return o;
  }
  function etat(t, ok) { document.getElementById("etat").innerHTML = t ? '<div class="etat ' + (ok ? "ok" : "err") + '">' + t + "</div>" : ""; }
  async function sauver(final) {
    var r = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ donnees: lire(), final: !!final }) });
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok || !j.ok) throw new Error(j.erreur || "Erreur " + r.status);
    sale = false; return j;
  }
  F.addEventListener("input", function () { sale = true; });
  setInterval(function () { if (sale) sauver(false).then(function () { msg.textContent = "Brouillon enregistré à " + new Date().toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" }); }).catch(function () {}); }, 20000);
  document.getElementById("garder").onclick = function () { msg.textContent = "Enregistrement…"; sauver(false).then(function () { msg.textContent = "Enregistré. Revenez avec le même lien pour finir."; }).catch(function (e) { msg.textContent = e.message; }); };
  F.addEventListener("submit", function (ev) {
    ev.preventDefault(); var b = document.getElementById("envoyer"); b.disabled = true; msg.textContent = "Envoi…";
    sauver(true).then(function () { etat("Merci ! Votre questionnaire est reçu. Nous commençons la production de votre site et vous écrivons dès que l'aperçu est prêt.", true); msg.textContent = ""; scrollTo(0, document.body.scrollHeight); })
      .catch(function (e) { etat(e.message, false); msg.textContent = ""; }).finally(function () { b.disabled = false; });
  });
  addEventListener("beforeunload", function (e) { if (sale) { sauver(false).catch(function () {}); } });

  /* photos : réduites dans le navigateur (2000 px, JPEG, qualité baissée au besoin) jusqu'à I.cible octets, envoyées une à une ;
     logo : jamais converti en JPEG (transparence), réduit seulement s'il dépasse la limite du serveur (I.limite) */
  var grille = document.getElementById("photos");
  function dessiner() {
    grille.innerHTML = fichiers.filter(function (f) { return f.role === "photo"; }).map(function (f) { return '<div class="ph">' + (f.url ? '<img src="' + f.url + '" alt="">' : '<img alt="">') + '<div>' + esc(f.nom) + '</div>' + (f.id ? '<button type="button" data-r="' + esc(f.id) + '" aria-label="Retirer la photo">×</button>' : "") + "</div>"; }).join("");
    var l = fichiers.find(function (f) { return f.role === "logo"; }); document.getElementById("logoNom").textContent = l ? "Reçu : " + l.nom : "";
  }
  grille.addEventListener("click", function (ev) { var id = ev.target.getAttribute("data-r"); if (!id) return; fetch(base + "/retirer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: id }) }).then(function (r) { return r.json(); }).then(function (j) { if (j.ok) { fichiers = fichiers.filter(function (f) { return f.id !== id; }); dessiner(); } else msg.textContent = j.erreur; }); });
  function charger(file) { return new Promise(function (ok) { var img = new Image(), u = URL.createObjectURL(file); img.onload = function () { URL.revokeObjectURL(u); ok(img); }; img.onerror = function () { URL.revokeObjectURL(u); ok(null); }; img.src = u; }); }
  function encoder(img, m, type, q) {
    var k = Math.min(1, m / Math.max(img.width, img.height)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); return new Promise(function (ok) { c.toBlob(ok, type, q); });
  }
  async function reduire(file, role) {
    var logo = role === "logo", courant = /^image\\/(jpeg|png|webp)$/.test(file.type);
    if (file.type === "image/svg+xml" || (courant && (logo ? file.size <= I.limite : file.size < 400000))) return file;
    var img = await charger(file); if (!img) return file;
    var type = logo && file.type !== "image/jpeg" ? "image/png" : "image/jpeg", cible = logo ? I.limite : I.cible, meilleur = null;
    var essais = logo ? [[2000, 0.9], [1200, 0.9]] : [[2000, 0.85], [2000, 0.75], [1600, 0.75], [1600, 0.65], [1280, 0.6]];
    for (var i = 0; i < essais.length && !(meilleur && meilleur.size <= cible); i++) {
      var b = await encoder(img, essais[i][0], type, essais[i][1]);
      if (b && (!meilleur || b.size < meilleur.size)) meilleur = b;
    }
    return meilleur ? new File([meilleur], file.name.replace(/\\.[^.]+$/, "") + (type === "image/png" ? ".png" : ".jpg"), { type: type }) : file;
  }
  async function envoyerFichier(file, role) {
    var f = await reduire(file, role);
    var r = await fetch(base + "/fichier?role=" + role + "&nom=" + encodeURIComponent(file.name.slice(0, 80)), { method: "POST", headers: { "Content-Type": f.type || "application/octet-stream" }, body: f });
    var j = await r.json().catch(function () { return {}; }); if (!r.ok || !j.ok) throw new Error(j.erreur || "Envoi impossible");
    if (role === "logo") fichiers = fichiers.filter(function (x) { return x.role !== "logo"; });
    fichiers.push({ id: j.id, nom: j.nom, role: role, url: role === "photo" ? URL.createObjectURL(f) : "" }); dessiner();
  }
  async function plusieurs(liste) {
    var a = Array.prototype.slice.call(liste).filter(function (f) { return /^image\\//.test(f.type); });
    for (var i = 0; i < a.length; i++) { msg.textContent = "Photo " + (i + 1) + " sur " + a.length + "…"; try { await envoyerFichier(a[i], "photo"); } catch (e) { msg.textContent = a[i].name + " : " + e.message; return; } }
    msg.textContent = a.length ? a.length + " photo" + (a.length > 1 ? "s" : "") + " reçue" + (a.length > 1 ? "s" : "") + "." : "";
  }
  var drop = document.getElementById("drop"), fic = document.getElementById("fic");
  drop.onclick = function () { fic.click(); }; drop.onkeydown = function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fic.click(); } };
  fic.onchange = function () { plusieurs(fic.files); fic.value = ""; };
  ["dragover", "dragenter"].forEach(function (n) { drop.addEventListener(n, function (e) { e.preventDefault(); drop.classList.add("on"); }); });
  ["dragleave", "drop"].forEach(function (n) { drop.addEventListener(n, function (e) { e.preventDefault(); drop.classList.remove("on"); }); });
  drop.addEventListener("drop", function (e) { plusieurs(e.dataTransfer.files); });
  var fl = document.getElementById("ficLogo"); document.getElementById("btnLogo").onclick = function () { fl.click(); };
  fl.onchange = function () { if (fl.files[0]) envoyerFichier(fl.files[0], "logo").then(function () { msg.textContent = "Logo reçu."; }).catch(function (e) { msg.textContent = e.message; }); fl.value = ""; };
  dessiner();
})();
</script></body></html>`;
}

/** Pousse la file de sortie vers le dépôt GitHub privé de production. Retourne le nombre de fichiers poussés. */
export async function pousserSortie(env, { lot = LOT_SORTIE } = {}) {
  if (!env.GITHUB_TOKEN || !env.GITHUB_DEPOT) return { pousses: 0, saute: true };
  if (!/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(env.GITHUB_DEPOT)) return { pousses: 0, erreur: "GITHUB_DEPOT invalide" };
  const { results } = await env.DB.prepare("SELECT id, chemin, contenu, message FROM sortie WHERE pousse = 0 AND essais < 10 ORDER BY id LIMIT ?1").bind(lot).all();
  const h = { "Authorization": "Bearer " + String(env.GITHUB_TOKEN).trim(), "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "lms-demandes", "Content-Type": "application/json" };
  // Corps écrit à la main : le base64 n'a rien à échapper, et JSON.stringify d'une partie de 1,2 Mo coûte ~1,5 ms de CPU (8 par passage).
  const corps = (s, sha) => '{"message":' + JSON.stringify(s.message) + (sha ? ',"sha":' + JSON.stringify(sha) : "") + ',"content":"' + String(s.contenu || "") + '"}';
  let pousses = 0;
  for (const s of results || []) {
    const url = `https://api.github.com/repos/${env.GITHUB_DEPOT}/contents/${s.chemin.split("/").map(encodeURIComponent).join("/")}`;
    try {
      let r = await fetch(url, { method: "PUT", headers: h, body: corps(s) });
      if (r.status === 422 || r.status === 409) {             // le fichier existe déjà : on le remplace (sha requis ; lisible : chaque fichier poussé fait moins de 1 Mo)
        const g = await fetch(url, { headers: h }); const sha = g.ok ? (await g.json()).sha : null;
        r = await fetch(url, { method: "PUT", headers: h, body: corps(s, sha) });
      }
      if (!r.ok) throw new Error("GitHub " + r.status);
      await env.DB.prepare("UPDATE sortie SET pousse = 1, contenu = NULL, erreur = NULL WHERE id = ?1").bind(s.id).run();
      pousses++;
    } catch (e) {
      await env.DB.prepare("UPDATE sortie SET essais = essais + 1, erreur = ?1 WHERE id = ?2").bind(String(e && e.message || e).slice(0, 200), s.id).run();
    }
  }
  return { pousses };
}
