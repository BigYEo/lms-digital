/**
 * Liens de partage des aperçus de prospection : GET https://api.lmsdigital.ca/v?nom=<entreprise>&modele=<id>&ville=<ville>
 *
 * GitHub Pages sert les mêmes balises Open Graph quelle que soit l'adresse : un lien /sites/?nom=… montre l'aperçu générique
 * de /sites/ dans iMessage, Messenger, WhatsApp… Cette petite page donne à chaque lien son propre aperçu :
 *   og:title « Un exemple de site web pour <nom> », og:description du modèle (catalogue) et de la ville,
 *   og:image = l'image du modèle (assets/img/partage/modeles/<id>.jpg, faite par tools/partage.py, sans nom de prospect),
 * puis envoie tout de suite le visiteur à la vraie page d'aperçu de lmsdigital.ca, avec les mêmes paramètres :
 *   meta refresh 0, location.replace et un lien visible. Aucun suivi : rien n'est enregistré, aucune requête de plus.
 *
 * Sécurité :
 * - modele : seulement un identifiant du catalogue (sinon image et titre génériques, et le paramètre tombe) ;
 * - nom et ville : caractères de contrôle, invisibles et de direction (U+202E…) retirés, 60 caractères au plus (mêmes règles
 *   que site.js › texteLibre), toujours échappés dans le HTML ;
 * - pas de redirection ouverte : la destination est toujours https://lmsdigital.ca/sites/ ou /boutique/, construite avec les
 *   paramètres validés (jamais une adresse reçue).
 * Les robots d'aperçu (iMessage se présente comme facebookexternalhit) reçoivent la même page et les mêmes balises, sans
 * redirection : Apple et Meta lisent les balises de l'adresse envoyée, pas celles de la page d'arrivée.
 * Calcul : quelques remplacements de texte, aucune sous-requête, aucune image produite ici (CPU bien sous 1 ms).
 */
export const PT_CHEMINS = ["/v", "/v/"];
const PT_SITE = "https://lmsdigital.ca/";
const PT_ORIGINE = "https://api.lmsdigital.ca";
const PT_MAX = 60;
// Script de la page, autorisé par son empreinte (CSP) : worker/test.mjs vérifie que l'empreinte correspond.
export const PT_SCRIPT = 'location.replace(document.getElementById("aller").href)';
export const PT_SCRIPT_SHA = "sha256-nrjGBq3AraRM3b4tdo/GocnR/pfZXVSvZ/V1k81PTXU=";
// Robots d'aperçu de liens : même page, sans redirection automatique.
// (noms précis seulement : « bot » tout court attraperait aussi des téléphones, ex. CUBOT)
export const PT_ROBOTS = /facebookexternalhit|facebot|twitterbot|linkedinbot|slackbot|whatsapp|telegrambot|discordbot|skypeuripreview|microsoftpreview|pinterestbot|redditbot|embedly|iframely|vkshare|viber|kakaotalk-scrap|mastodon|bluesky|google-pagerenderer|googlebot|bingbot|applebot|duckduckbot|yandexbot|crawler|spider/i;

/** Texte libre d'un lien (nom, ville) : mêmes règles que site.js › texteLibre. */
export function ptTexte(v, max = PT_MAX) {
  return Array.from(String(v || "").normalize("NFC")
    .replace(/[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB]/g, "")
    .replace(/\s+/g, " ").trim()).slice(0, max).join("").trim();
}
export const ptEchap = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Ce que montre le lien : modèle du catalogue (ou rien), nom, ville, destination et adresse du lien lui-même. */
export function ptLien(catalogue, params) {
  const id = params.get("modele") || "";
  const t = /^[a-z0-9-]{1,40}$/.test(id) ? (catalogue.templates || []).find(x => x.id === id) || null : null;
  const nom = ptTexte(params.get("nom")), ville = ptTexte(params.get("ville"));
  const q = new URLSearchParams();
  if (nom) q.set("nom", nom);
  if (t) q.set("modele", t.id);
  if (ville) q.set("ville", ville);
  const qs = q.toString() ? "?" + q.toString() : "";
  return { t, nom, ville, cible: PT_SITE + (t && t.vedette ? "boutique/" : "sites/") + qs, soi: PT_ORIGINE + "/v" + qs };
}

/** Titre, description, image et texte de remplacement de l'aperçu. */
export function ptApercu(catalogue, l) {
  const v = "?v=" + encodeURIComponent(catalogue.version || "1");
  const gamme = l.t && (catalogue.gammes || []).find(g => g.id === l.t.gamme);
  if (!l.t) return {
    titre: l.nom ? `Des exemples de sites web pour ${l.nom}` : "Le bon site web pour votre métier, à Gatineau",
    desc: "Sites web par métier, boutiques en ligne et logos pour les entreprises de Gatineau et de l'Outaouais. Prix affichés, dépôt payé en ligne.",
    image: PT_SITE + "assets/img/partage/accueil.jpg" + v,
    alt: "LMS Digital, agence web à Gatineau : le bon site web pour votre métier"
  };
  const fin = gamme && gamme.delai ? `prêt en ${gamme.delai}, prix affiché.` : "prix affiché.";
  return {
    titre: l.nom ? `Un exemple de site web pour ${l.nom}` : `Exemple de site web\u00a0: ${l.t.type} (${l.t.metier})`,
    desc: `${l.t.accroche} ${l.t.texte} ` + (l.ville ? `Pour ${l.ville}\u00a0: ${fin}` : fin[0].toUpperCase() + fin.slice(1)),
    image: PT_SITE + "assets/img/partage/modeles/" + l.t.id + ".jpg" + v,
    // même texte que tools/partage.py › alt_modele
    alt: `Maquette du modèle « ${l.t.type} » (${l.t.metier}) aux couleurs du modèle, par LMS Digital`
  };
}

export function ptPage(l, a, robot) {
  const e = ptEchap, c = e(l.cible);
  const renvoi = robot ? "" : `<meta http-equiv="refresh" content="0;url=${c}">\n`;
  const script = robot ? "" : `<script>${PT_SCRIPT}</script>`;
  return `<!doctype html>
<html lang="fr-CA"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${e(a.titre)}</title>
<meta name="description" content="${e(a.desc)}">
<meta name="robots" content="noindex">
${renvoi}<meta property="og:type" content="website">
<meta property="og:site_name" content="LMS Digital">
<meta property="og:locale" content="fr_CA">
<meta property="og:url" content="${e(l.soi)}">
<meta property="og:title" content="${e(a.titre)}">
<meta property="og:description" content="${e(a.desc)}">
<meta property="og:image" content="${e(a.image)}">
<meta property="og:image:secure_url" content="${e(a.image)}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${e(a.alt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${e(a.image)}">
<meta name="twitter:image:alt" content="${e(a.alt)}">
<link rel="icon" href="${PT_SITE}favicon.ico" sizes="48x48">
<link rel="apple-touch-icon" href="${PT_SITE}apple-touch-icon.png">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F4F1EA;color:#121417;font:17px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px;text-align:center}a{display:inline-block;margin-top:8px;padding:14px 22px;border-radius:999px;background:#121417;color:#F4F1EA;font-weight:600;text-decoration:none}h1{font:inherit;margin:1em 0}a:focus-visible{outline:3px solid #B03A0B;outline-offset:3px}</style>
</head><body><main><h1>${l.nom ? `Ouverture de l'exemple de site pour <b>${e(l.nom)}</b>…` : "Ouverture de l'exemple de site…"}</h1>
<a id="aller" href="${c}">Voir l'exemple de site</a></main>${script}</body></html>`;
}

const PT_CSP = `default-src 'none'; script-src '${PT_SCRIPT_SHA}'; style-src 'unsafe-inline'; img-src https://lmsdigital.ca; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

/** GET (ou HEAD) /v : page d'aperçu du lien, puis la vraie page de lmsdigital.ca. */
export function ptPartage(req, catalogue) {
  const url = new URL(req.url);
  const l = ptLien(catalogue, url.searchParams);
  const robot = PT_ROBOTS.test(req.headers.get("User-Agent") || "");
  const corps = ptPage(l, ptApercu(catalogue, l), robot);
  return new Response(req.method === "HEAD" ? null : corps, { status: 200, headers: {
    "Content-Type": "text/html; charset=utf-8",
    // les robots d'aperçu (et le navigateur) peuvent garder la page : elle ne dépend que de l'adresse et du catalogue
    "Cache-Control": "public, max-age=3600", "Vary": "User-Agent",
    "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Content-Security-Policy": PT_CSP
  } });
}
