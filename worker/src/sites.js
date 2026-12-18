/**
 * Formulaires de contact des sites clients : un seul relais pour tous les sites livrés par LMS Digital.
 * Le formulaire du site client envoie à https://api.lmsdigital.ca/f/<id> ; le serveur vérifie l'origine,
 * filtre les robots, garde une copie 90 jours et transmet le message au courriel du client (ZeptoMail).
 * Fonctionne avec ou sans JavaScript (formulaire HTML classique → redirection vers la page du site).
 */
export const SQL_SITES = [
  "CREATE TABLE IF NOT EXISTS sites (id TEXT PRIMARY KEY, nom TEXT NOT NULL, domaines TEXT NOT NULL, courriel TEXT NOT NULL, actif INTEGER NOT NULL DEFAULT 1, cree TEXT NOT NULL, maj TEXT)",
  "CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, site TEXT NOT NULL, recu TEXT NOT NULL, donnees TEXT NOT NULL, ip_hash TEXT, envoye INTEGER NOT NULL DEFAULT 0)",
  "CREATE INDEX IF NOT EXISTS idx_messages_site ON messages (site, recu)"
];
/** Adresse postale du commerce (LCAP : pied des courriels envoyés à ses clients) ; bases créées avant : colonne ajoutée (« duplicate column » ignorée). */
export const SQL_SITES_COLONNES = ["ALTER TABLE sites ADD COLUMN adresse TEXT"];
export const MESSAGES_JOURS = 90;
/** Sites de démonstration (entreprises fictives) : leurs formulaires marchent vraiment, les messages arrivent à LMS Digital. */
export const SITES_DEMO = [
  ["demo-toiture", "Toitures Boréal (démo)"], ["demo-deneigement", "Déneigement Polaire (démo)"], ["demo-resto", "Bistro du Marché (démo)"]
];
export const LIMITE_MESSAGES = 5;            // par adresse IP et par site, sur 10 minutes
export const LIMITE_MESSAGES_JOUR = 15;      // par adresse IP et par site, sur 24 h
export const LIMITE_MESSAGES_SITE_JOUR = 100; // par site, tous appareils, sur 24 h (un petit commerce en reçoit quelques-uns)
/** Une lecture, sur l'index (site, recu) : messages de cet appareil depuis 10 minutes (n) et 24 h (jour), et du site depuis 24 h. */
export const SQL_LIMITES_MESSAGES = "SELECT (SELECT COUNT(*) FROM messages WHERE site = ?1 AND ip_hash = ?2 AND recu > ?3) AS n, " +
  "(SELECT COUNT(*) FROM messages WHERE site = ?1 AND ip_hash = ?2 AND recu > ?4) AS jour, (SELECT COUNT(*) FROM messages WHERE site = ?1 AND recu > ?4) AS site_jour";
export const MAX_OCTETS_MESSAGE = 20000;

export const ID_SITE = /^[a-z0-9][a-z0-9-]{1,40}$/;
/** Les aperçus de tous les sites clients sont servis ici avant la mise en ligne. */
export const APERCU = "https://apercu.lmsdigital.ca";
/** Identifiant du site d'une demande : stable, connu de la production (ex. LMS-261216-AB12 → lms-261216-ab12). */
export const idSiteDe = demande => String(demande).toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 41);
const DOMAINE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const COURRIEL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,255}\.[a-z]{2,24}$/i;
const t = (v, max) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, max) : "");

/**
 * Valide la fiche d'un site client (route d'administration : au moins un domaine valide).
 * domaineFacultatif (questionnaire de démarrage) : un client qui n'a pas encore de domaine, ou qui en a écrit un mal formé, a quand même
 * sa fiche (identifiant, formulaire de contact, aperçu) ; les domaines invalides sont écartés et rendus dans « ecartes » pour l'avis à LMS.
 * Le formulaire marche alors depuis l'aperçu seulement (originesSite) ; le domaine s'ajoute dans /admin › Sites avant la mise en ligne.
 */
export function validerSite(b, { domaineFacultatif = false } = {}) {
  if (!b || typeof b !== "object") return { erreur: "Fiche invalide." };
  const id = t(b.id, 41).toLowerCase();
  if (!ID_SITE.test(id)) return { erreur: "Identifiant invalide : lettres minuscules, chiffres et traits d'union (ex. toitures-gagnon)." };
  const nom = t(b.nom, 120);
  if (!nom) return { erreur: "Nom de l'entreprise manquant." };
  const brut = Array.isArray(b.domaines) ? b.domaines : String(b.domaines || "").split(/[\s,]+/);
  let domaines = [...new Set(brut.map(d => t(String(d), 253).toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "")).filter(Boolean))];
  const ecartes = domaineFacultatif ? domaines.filter(d => !DOMAINE.test(d)) : [];
  if (domaineFacultatif) domaines = domaines.filter(d => DOMAINE.test(d)).slice(0, 10);
  else if (!domaines.length || domaines.length > 10 || !domaines.every(d => DOMAINE.test(d))) return { erreur: "Domaine invalide (ex. toituresgagnon.ca)." };
  const courriel = t(b.courriel, 254);
  if (!COURRIEL.test(courriel)) return { erreur: "Courriel du client invalide." };
  // Adresse postale du commerce (facultative ici ; exigée pour activer la prise de rendez-vous ou l'espace client) : une ligne, avec un code postal.
  const adresse = t(b.adresse, 200).replace(/\s*\n\s*/g, ", ") || null;
  if (adresse && !adressePostaleValide(adresse)) return { erreur: "Adresse postale invalide : numéro, rue, ville et code postal (une case postale convient)." };
  return { site: { id, nom, domaines, courriel, adresse, actif: b.actif === false || b.actif === 0 ? 0 : 1 }, ...(ecartes.length ? { ecartes } : {}) };
}
/** Adresse postale complète : un numéro, des lettres et un code postal canadien (A1A 1A1). */
export const adressePostaleValide = a => typeof a === "string" && a.length >= 10 && a.length <= 200 && /\d/.test(a) && /[A-Za-z][0-9][A-Za-z] ?[0-9][A-Za-z][0-9]/.test(a);

/* ------------------------------------------------------------------ pied des courriels (Loi canadienne anti-pourriel) */
/**
 * Un message transactionnel (confirmation, rappel, avis sur un compte) est dispensé du consentement seulement (LCAP, art. 6(6)) :
 * il doit quand même identifier l'expéditeur, et la personne pour qui il est envoyé, avec une adresse postale et un moyen de contact,
 * et offrir un moyen de désabonnement valide au moins 60 jours (art. 6(2) et 11 ; Règlement du CRTC, art. 2 et 3).
 * LMS_IDENT : l'identification de LMS Digital, la même que data/courriels.json › pied (les tests le vérifient).
 */
export const LMS_IDENT = "LMS Digital · nom utilisé par 13952983 Canada inc. (NEQ 1177624757)\n1 Lanctot, Gatineau (Québec) J8Y 1B5 · 819 921-2085 · info@lmsdigital.ca";
const LMS_ENVOI = "LMS Digital (13952983 Canada inc.), 1 Lanctot, Gatineau (Québec) J8Y 1B5";
/**
 * Pied d'un courriel envoyé par LMS pour un commerce, à un client de ce commerce (rendez-vous, espace client) : nom du commerce,
 * son adresse postale (sites.adresse) et ses coordonnées, qui envoie pour lui, et « répondez « ARRÊT » » (la réponse va au commerce :
 * repondreA = sites.courriel). site = { nom, adresse, courriel, domaines } ; service : « ses rendez-vous » ; motif et garde : une phrase chacun.
 */
export function piedCommerce(site, service, motif, garde = "") {
  let doms = []; try { doms = Array.isArray(site.domaines) ? site.domaines : JSON.parse(site.domaines || "[]"); } catch { doms = []; }
  const nom = String(site.nom || "").trim();
  return ["—",
    [nom, site.adresse || "", site.courriel || "", doms[0] || ""].filter(Boolean).join(" · "),
    `Courriel envoyé pour ${nom} par ${LMS_ENVOI}, qui gère ${service} en ligne.`,
    `${motif} Pour ne plus recevoir de messages non essentiels de ${nom}, répondez « ARRÊT » à ce courriel.`,
    garde].filter(Boolean).join("\n");
}

/** Origines permises : chaque domaine, avec et sans www, en HTTPS seulement. */
export function originesSite(site) {
  const ds = Array.isArray(site.domaines) ? site.domaines : JSON.parse(site.domaines || "[]");
  return new Set([...ds.flatMap(d => ["https://" + d, "https://www." + d]), APERCU]);
}

/** Champs d'un message. Les champs inconnus sont gardés (10 au plus) pour les formulaires sur mesure. */
export function champsMessage(o) {
  if (!o || typeof o !== "object") return { erreur: "Formulaire invalide." };
  const piege = !!(t(o.site_web, 200) || t(o._piege, 200));
  const d = {
    nom: t(o.nom, 120), courriel: t(o.courriel || o.email, 160), telephone: t(o.telephone || o.tel, 40),
    sujet: t(o.sujet, 160), message: t(o.message, 4000)
  };
  const connus = new Set(["nom", "courriel", "email", "telephone", "tel", "sujet", "message", "site_web", "_piege", "_retour"]);
  const autres = Object.entries(o).filter(([k, v]) => !connus.has(k) && typeof v === "string" && /^[\p{L}\p{N} _-]{1,40}$/u.test(k)).slice(0, 10);
  if (autres.length) d.autres = Object.fromEntries(autres.map(([k, v]) => [k, t(v, 500)]).filter(([, v]) => v));
  if (d.courriel && !COURRIEL.test(d.courriel)) return { erreur: "Le courriel n'est pas valide." };
  if (!d.courriel && d.telephone.replace(/\D/g, "").length < 10) return { erreur: "Laissez un courriel ou un numéro de téléphone pour qu'on puisse vous répondre." };
  if (!d.message && !d.autres) return { erreur: "Le message est vide." };
  return { donnees: d, piege };
}

/** Adresse de retour pour un formulaire sans JavaScript : seulement sur un domaine du site. */
export function retourSur(site, ...candidats) {
  const ok = originesSite(site);
  for (const c of candidats) {
    try {
      const u = new URL(c);
      if (ok.has(u.origin)) { u.searchParams.set("envoye", "1"); u.hash = "contact"; return u.href; }
    } catch { /* adresse invalide : candidat suivant */ }
  }
  return "";
}

/** Le courriel envoyé au client. */
export function courrielClient(site, d, quand) {
  const qui = d.nom || d.courriel || d.telephone;
  const lignes = [
    `Nouveau message reçu par le formulaire de ${JSON.parse(site.domaines || "[]")[0] || site.nom}.`, "",
    d.nom ? `Nom : ${d.nom}` : "", d.courriel ? `Courriel : ${d.courriel}` : "", d.telephone ? `Téléphone : ${d.telephone}` : "",
    d.sujet ? `Sujet : ${d.sujet}` : "",
    ...Object.entries(d.autres || {}).map(([k, v]) => `${k} : ${v}`),
    "", d.message ? "Message :\n" + d.message : "", "",
    d.courriel ? `Répondez directement à ce courriel pour écrire à ${qui}.` : `Pour répondre, appelez ou textez ${qui}.`,
    `Reçu le ${new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeStyle: "short", timeZone: "America/Toronto" }).format(quand)}.`,
    "", "Transmis par LMS Digital · lmsdigital.ca · Une copie est gardée 90 jours, puis effacée."
  ].filter((x, i, a) => x !== "" || (a[i - 1] !== "" && i > 0));
  return { objet: `Nouveau message de votre site${qui ? " · " + qui : ""}`.slice(0, 200), corps: lignes.join("\n") };
}

/** Petite page quand le formulaire est envoyé sans JavaScript et qu'on ne peut pas revenir au site. */
export function pageMerci(site, erreur = "") {
  const e = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const d = JSON.parse(site.domaines || "[]")[0] || "";
  return `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${erreur ? "Message non envoyé" : "Message envoyé"} · ${e(site.nom)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F7F7F5;color:#18181B;font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;padding:20px}main{max-width:460px;background:#fff;border:1px solid #E6E4DF;border-radius:16px;padding:32px}h1{font-size:24px;margin:0 0 8px}a{color:#C2410C}</style></head>
<body><main><h1>${erreur ? "Message non envoyé" : "Merci, votre message est envoyé."}</h1><p>${erreur ? e(erreur) : `${e(site.nom)} vous répondra rapidement.`}</p>${d ? `<p><a href="https://${e(d)}">Retour au site</a></p>` : ""}</main></body></html>`;
}

/**
 * Loi canadienne anti-pourriel (art. 6(2) et 6(6) : un message transactionnel est dispensé du consentement seulement) : tout courriel
 * qui sort de LMS porte l'identification de LMS (nom, adresse postale, coordonnées) et un moyen de se désabonner. Ceux qui l'ont déjà
 * (pied de data/courriels.json, pied d'un commerce : piedCommerce) ne sont pas touchés, ni ceux adressés à LMS. La réponse à
 * un avis relayé (repondreA : un client du commerce, un visiteur) ne vient pas à LMS : le désabonnement passe alors par info@.
 * Appelé par index.js › envoyerZepto, juste avant l'envoi (courriels en file d'attente compris).
 */
export function piedLcap(a, corps, repondreA) {
  const texte = String(corps ?? "");
  if (/@lmsdigital\.ca$/i.test(String(a || "").trim()) || texte.includes(LMS_IDENT.split("\n")[1].split(" · ")[0])) return texte;
  const desabo = repondreA && !/@lmsdigital\.ca$/i.test(String(repondreA).trim())
    ? "Pour ne plus recevoir ces avis de notre part, écrivez « désabonner » à info@lmsdigital.ca."
    : "Pour ne plus recevoir de courriels de notre part, répondez « désabonner ».";
  return texte.replace(/\s+$/, "") + "\n\n" + ["—", LMS_IDENT, desabo, "Politique de confidentialité : https://lmsdigital.ca/confidentialite.html"].join("\n");
}
