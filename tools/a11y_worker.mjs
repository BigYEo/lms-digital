// Accessibilité (tools/a11y.py) : le vrai Worker servi en local, sur une vraie base SQLite (node:sqlite, comme les sections « Loi 25 »
// et « désabonnement » de worker/test.mjs), avec des données fictives. Courriels et Stripe simulés : aucun appel réel.
// Pages des clients de nos clients : prise de rendez-vous (/r/), espace client (/p/ : connexion, documents, factures, administration
// par le commerce), panier des boutiques (/boutique.js sur une page d'exemple, pages d'intégration du marchand), désabonnement
// (/desabonnement), demandes de modifications (/m/<jeton>), /admin (usage interne), et la page de suivi d'une marque (/s/<jeton>/suivi :
// propositions avec « J'approuve » et « Mes corrections », confirmation, erreur, série reçue, hors forfait, approuvée, finale, site avec marque).
//
// Utilisation : node tools/a11y_worker.mjs → une ligne JSON sur la sortie : { port, pages: { nom: { url, temoins?, init?, hote? } }, parcours }
// puis le serveur répond jusqu'à la fermeture de l'entrée standard. Les réponses à un POST (confirmation, erreurs) sont gardées et
// servies à /a11y-v/<nom> ; tout le reste passe par le Worker, à chaque requête (formulaires et parcours au clavier pour vrai).
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { deflateSync, crc32 } from "node:zlib";
import { assembler } from "../worker/assembler.mjs";

const RACINE = new URL("..", import.meta.url).pathname;
const W = (await import("data:text/javascript;base64," + Buffer.from(assembler()).toString("base64"))).default;
const DS = await import(RACINE + "worker/src/desabo.js");
const API = "https://api.lmsdigital.ca";

/* ------------------------------------------------------------------ D1 sur SQLite */
const db = new DatabaseSync(":memory:");
const exec = (s, a) => s.columns().length ? { results: s.all(...a).map(x => ({ ...x })), success: true, meta: { changes: 0 } }
  : (x => ({ results: [], success: true, meta: { changes: Number(x.changes), last_row_id: Number(x.lastInsertRowid) } }))(s.run(...a));
const DB = {
  prepare(sql) {
    let s = null;
    const w = { _a: [], bind(...a) { w._a = a.map(v => (v === undefined ? null : typeof v === "boolean" ? Number(v) : v)); return w; },
      _x() { s = s || db.prepare(sql); return exec(s, w._a); }, async first() { return w._x().results[0] || null; }, async all() { return w._x(); }, async run() { return w._x(); } };
    return w;
  },
  async batch(ws) { db.exec("SAVEPOINT lot"); try { const out = ws.map(w => w._x()); db.exec("RELEASE lot"); return out; } catch (x) { db.exec("ROLLBACK TO lot"); db.exec("RELEASE lot"); throw x; } }
};

/* ------------------------------------------------------------------ courriels et Stripe simulés */
const courriels = [];
globalThis.fetch = async (u, o = {}) => {
  const url = String(u);
  if (url.startsWith("https://api.stripe.com/")) {
    if (/\/v1\/accounts\//.test(url)) return Response.json({ id: "acct_a11y", charges_enabled: false, details_submitted: true });
    if (/\/v1\/account_links/.test(url)) return Response.json({ url: "https://connect.stripe.com/setup/a11y" });
    return Response.json({ error: { message: "non simulé" } }, { status: 400 });
  }
  if (o.body && String(o.body).includes('"textbody"')) { courriels.push(JSON.parse(o.body)); return new Response("{}", { status: 201 }); }
  if (/^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\/contents\/clients\/[^/]+\/livraison\/[^/]+\.png$/.test(url)) return new Response(LOGO_PNG);   // fichiers de marque livrés
  return new Response("{}", { status: 404 });
};
/** Une vraie image PNG (vignettes des propositions) : fond clair, un « logo » foncé et une bande orange, dessinés pixel par pixel. */
function pngReel(w, h) {
  const px = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * (w * 3 + 1) + 1 + x * 3, logo = Math.abs(x - w / 2) < w / 6 && Math.abs(y - h / 2) < h / 4, bande = logo && y > h / 2 + h / 8;
    px.set(bande ? [0xFF, 0x6A, 0x1F] : logo ? [0x0B, 0x1A, 0x2E] : [0xF4, 0xF6, 0xF8], i);
  }
  const bloc = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]), c = Buffer.alloc(4); c.writeUInt32BE(crc32(td) >>> 0); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), bloc("IHDR", ihdr), bloc("IDAT", deflateSync(px)), bloc("IEND", Buffer.alloc(0))]);
}
const LOGO_PNG = pngReel(320, 240);
const env = { DB, ADMIN_KEY: "cle-a11y-123456", SEL_IP: "sel-a11y", ZEPTO_TOKEN: "Zoho-enczapikey a11y", NOTIFIER: "info@lmsdigital.ca", COURRIELS_JOUR: "100000", GITHUB_TOKEN: "gh_a11y", GITHUB_DEPOT: "lms/lms-production",
  STRIPE_CONNECT_KEY: "sk_test_a11y", STRIPE_CONNECT_WEBHOOK_SECRET: "whsec_a11y", ALLOWED_ORIGINS: "https://lmsdigital.ca" };
const attentes = [], ctx = { waitUntil: p => attentes.push(Promise.resolve(p).catch(() => {})), passThroughOnException() {} };
const vider = async () => { while (attentes.length) await Promise.all(attentes.splice(0)); };
const muet = async f => { const l = console.log; console.log = () => {}; try { return await f(); } finally { console.log = l; } };

const appel = async (chemin, o = {}) => muet(async () => {
  const r = await W.fetch(new Request(API + chemin, { redirect: "manual", ...o }), env, ctx); await vider(); return r;
});
const admin = async (chemin, corps) => {
  const r = await appel(chemin, { method: corps ? "POST" : "GET", headers: { Authorization: "Bearer " + env.ADMIN_KEY, "Content-Type": "application/json" }, body: corps ? JSON.stringify(corps) : undefined });
  const j = await r.json();
  if (!j.ok) throw new Error(chemin + " : " + JSON.stringify(j));
  return j;
};
const formulaire = (chemin, champs, ip = "10.9.0.1", extra = {}) => appel(chemin, { method: "POST", body: new URLSearchParams(champs).toString(),
  headers: { Origin: API, "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": ip, ...extra } });
const dernierLien = (a, motif) => { for (let i = courriels.length - 1; i >= 0; i--) { const m = courriels[i]; if (m.to[0].email_address.address === a) { const x = m.textbody.match(motif); if (x) return x[0]; } } throw new Error("aucun lien pour " + a); };
const temoinDe = r => { const c = (r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get("Set-Cookie")]).filter(Boolean)[0] || ""; const m = c.match(/^([^=]+)=([^;]+);.*Path=([^;]+)/); if (!m) throw new Error("aucun témoin : " + r.status); return { name: m[1], value: m[2], path: m[3] }; };
const sha = async t => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map(x => x.toString(16).padStart(2, "0")).join("");
const jeton = () => [...crypto.getRandomValues(new Uint8Array(20))].map(x => x.toString(16).padStart(2, "0")).join("");
const jourQc = (plus = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(Date.now() + plus * 864e5);

const instantanes = {};                              // réponses à un POST, gardées : /a11y-v/<nom>
const garder = async (nom, r) => { instantanes[nom] = { status: r.status, entetes: [...r.headers].filter(([k]) => k !== "set-cookie" && k !== "content-length"), corps: await r.text() }; return "/a11y-v/" + nom; };
const pages = {}, parcours = {};

/* ------------------------------------------------------------------ données fictives */
await appel("/sante");                               // migration : toutes les tables
const SITE = "a11y-exemple", NOM = "Toitures Exemple", COMMERCE = "bonjour@toituresexemple.ca", ADRESSE = "12, rue Exemple, Gatineau (Québec) J8Y 1A1";
await admin("/admin/sites", { id: SITE, nom: NOM, domaines: ["toituresexemple.ca"], courriel: COMMERCE, adresse: ADRESSE });

// Rendez-vous : tous les jours de 8 h à 17 h, deux services
const jours = Object.fromEntries(["dim", "lun", "mar", "mer", "jeu", "ven", "sam"].map(j => [j, ["08:00-17:00"]]));
await admin("/admin/rdv-reglages", { site_id: SITE, services: [{ nom: "Inspection de toiture", duree_min: 60 }, { nom: "Estimation sur place", duree_min: 30 }], horaires: jours,
  pas_min: 60, delai_h: 0, horizon_j: 60, feries: false, adresse: "12, rue Exemple, Gatineau" });
const D = jourQc(3);
const libres = (await (await appel(`/r/${SITE}/creneaux?service=inspection-de-toiture&date=${D}`)).json()).creneaux;
const CLIENT = "camille@exemple.ca";
const reserver = (i, courriel, tel = "819 555-0101", ip = "10.9.1." + i) => formulaire("/r/" + SITE, { service: "inspection-de-toiture", debut: libres[i].debut, nom: "Camille Exemple", courriel, telephone: tel, note: "Porte de côté." }, ip);
pages["rdv"] = { url: `/r/${SITE}?service=inspection-de-toiture&date=${D}` };
pages["rdv-integre"] = { url: `/r/${SITE}?service=estimation-sur-place&date=${D}&integre=1` };
pages["rdv-sans-heure"] = { url: `/r/${SITE}?service=inspection-de-toiture&date=${jourQc(70)}` };
pages["rdv-erreur"] = { url: await garder("rdv-erreur", await reserver(1, CLIENT, "123")) };
const conf = await reserver(0, CLIENT);
pages["rdv-confirme"] = { url: await garder("rdv-confirme", conf) };
const annuler = dernierLien(CLIENT, /https:\/\/api\.lmsdigital\.ca\/r\/[^\s]+\/annuler\/[0-9a-f]{40}/).replace(API, "");
await reserver(2, "dominique@exemple.ca");
const annuler2 = dernierLien("dominique@exemple.ca", /https:\/\/api\.lmsdigital\.ca\/r\/[^\s]+\/annuler\/[0-9a-f]{40}/).replace(API, "");
pages["rdv-annuler"] = { url: annuler };
pages["rdv-annule"] = { url: await garder("rdv-annule", await formulaire(annuler2, {})) };
pages["rdv-introuvable"] = { url: "/r/introuvable-xyz" };
parcours.rdv = { url: `/r/${SITE}?service=inspection-de-toiture&date=${D}` };
parcours.rdvAnnuler = { url: (await (async () => { await reserver(4, "sacha@exemple.ca"); return dernierLien("sacha@exemple.ca", /https:\/\/api\.lmsdigital\.ca\/r\/[^\s]+\/annuler\/[0-9a-f]{40}/).replace(API, ""); })()) };

// Espace client : client avec documents, factures (à payer avec lien, payée), messages et historique de rendez-vous
await admin("/admin/portail", { site_id: SITE, actif: true });
const cli = (await admin(`/p/${SITE}/admin/client`, { nom: "Camille Exemple", courriel: CLIENT })).client;
await admin(`/p/${SITE}/admin/client`, { nom: "Dominique Exemple", courriel: "dominique@exemple.ca" });
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n").toString("base64");
await admin(`/p/${SITE}/admin/document`, { client: cli.id, nom: "Soumission toiture 2026.pdf", contenu: PDF });
await admin(`/p/${SITE}/admin/document`, { client: cli.id, nom: "Garantie des travaux.pdf", contenu: PDF });
await admin(`/p/${SITE}/admin/facture`, { client: cli.id, titre: "Facture 2026-014 · Réfection de toiture", montant: "1234,56", lien: "https://buy.stripe.com/test_a11y" });
await admin(`/p/${SITE}/admin/facture`, { client: cli.id, titre: "Facture 2026-009 · Inspection", montant: "120,00", statut: "payee" });
const connexion = async (courriel, ip, adm = false) => {
  await formulaire(`/p/${SITE}${adm ? "/admin" : ""}/connexion`, { courriel }, ip);
  return dernierLien(courriel, new RegExp("https://api\\.lmsdigital\\.ca/p/" + SITE + (adm ? "/admin" : "") + "/connexion/[0-9a-f]{64}")).replace(API, "");
};
const ouvrirSession = async (lien) => temoinDe(await formulaire(lien, {}));
const sCli = await ouvrirSession(await connexion(CLIENT, "10.9.2.1"));
// un message envoyé (copie gardée), pour la liste
const espace = await (await appel(`/p/${SITE}/espace`, { headers: { Cookie: sCli.name + "=" + sCli.value } })).text();
const csrf = espace.match(/name="_csrf" value="([^"]+)"/)[1];
await appel(`/p/${SITE}/message`, { method: "POST", headers: { Origin: API, Cookie: sCli.name + "=" + sCli.value, "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ _csrf: csrf, message: "Bonjour, pouvez-vous m'envoyer la garantie signée ?" }).toString() });
pages["portail-connexion"] = { url: `/p/${SITE}` };
pages["portail-envoye"] = { url: await garder("portail-envoye", await formulaire(`/p/${SITE}/connexion`, { courriel: "personne@exemple.ca" }, "10.9.2.2")) };
pages["portail-erreur"] = { url: await garder("portail-erreur", await formulaire(`/p/${SITE}/connexion`, { courriel: "pas-un-courriel" }, "10.9.2.3")) };
pages["portail-lien"] = { url: await connexion("dominique@exemple.ca", "10.9.2.4") };
pages["portail-lien-expire"] = { url: `/p/${SITE}/connexion/${"ab".repeat(32)}` };
pages["portail-espace"] = { url: `/p/${SITE}/espace?ok=message-envoye`, temoins: [sCli] };
pages["portail-espace-erreur"] = { url: `/p/${SITE}/espace?erreur=message-vide`, temoins: [sCli] };
pages["portail-deconnecte"] = { url: `/p/${SITE}?deconnecte=1` };
pages["portail-admin-connexion"] = { url: `/p/${SITE}/admin` };
const sAdm = await ouvrirSession(await connexion(COMMERCE, "10.9.2.5", true));
pages["portail-admin"] = { url: `/p/${SITE}/admin?ok=client-ajoute`, temoins: [sAdm] };
pages["portail-admin-client"] = { url: `/p/${SITE}/admin?client=${cli.id}`, temoins: [sAdm] };
parcours.portailConnexion = { url: `/p/${SITE}` };
parcours.portailLien = { url: await connexion("sacha@exemple.ca", "10.9.2.6").catch(async () => { await admin(`/p/${SITE}/admin/client`, { nom: "Sacha Exemple", courriel: "sacha@exemple.ca" }); return connexion("sacha@exemple.ca", "10.9.2.7"); }) };
parcours.portailEspace = { url: `/p/${SITE}/espace`, temoins: [sCli] };
parcours.portailAdmin = { url: `/p/${SITE}/admin?client=${cli.id}`, temoins: [sAdm] };

// Désabonnement : lien du commerce (confirmer, fait, déjà fait), lien de LMS, lien falsifié
const lienDsb = (await DS.dsbLien(env, SITE, "alex@exemple.ca")).replace(API, "");
pages["desabo"] = { url: lienDsb };
pages["desabo-lms"] = { url: (await DS.dsbLien(env, DS.DSB_LMS, "alex@exemple.ca")).replace(API, "") };
const lienDsb2 = (await DS.dsbLien(env, SITE, "jo@exemple.ca")).replace(API, "");
pages["desabo-fait"] = { url: await garder("desabo-fait", await appel(lienDsb2, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "" })) };
pages["desabo-deja"] = { url: lienDsb2 };
pages["desabo-invalide"] = { url: lienDsb.replace(/t=([0-9a-f])/, (m, c) => "t=" + (c === "a" ? "b" : "a")) };
parcours.desabo = { url: (await DS.dsbLien(env, SITE, "robin@exemple.ca")).replace(API, "") };

// Infolettre (worker/src/infolettre.js) : réponse au formulaire sans script, confirmation (avant, après), centre de préférences (inscrit, retiré de tout)
{
  const NLM = await import(RACINE + "worker/src/infolettre.js"), { readFileSync } = await import("node:fs");
  const vCase = JSON.parse(readFileSync(RACINE + "data/fidelite.json", "utf8")).consentement.version, site = { Origin: "https://lmsdigital.ca" };
  const inscrireNl = (courriel, ip, extra = {}) => formulaire("/infolettre", { courriel, consentement: "1", version: vCase, source: "pied", site_web: "", ...extra }, ip, site);
  pages["infolettre-envoyee"] = { url: await garder("infolettre-envoyee", await inscrireNl("noa@exemple.ca", "10.9.3.1")) };
  pages["infolettre-erreur"] = { url: await garder("infolettre-erreur", await inscrireNl("pas-un-courriel", "10.9.3.2")) };
  const lienNl = dernierLien("noa@exemple.ca", /https:\/\/api\.lmsdigital\.ca\/infolettre\/confirmer\?\S+/).replace(API, "");
  pages["infolettre-confirmer"] = { url: lienNl };
  await inscrireNl("lou@exemple.ca", "10.9.3.3");
  const lienNl2 = dernierLien("lou@exemple.ca", /https:\/\/api\.lmsdigital\.ca\/infolettre\/confirmer\?\S+/).replace(API, "");
  pages["infolettre-confirmee"] = { url: await garder("infolettre-confirmee", await appel(lienNl2, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "" })) };
  pages["preferences"] = { url: (await NLM.nlLienPreferences(env, "lou@exemple.ca")).replace(API, "") };
  const lienTout = (await NLM.nlLienPreferences(env, "max@exemple.ca")).replace(API, "");
  pages["preferences-retire"] = { url: await garder("preferences-retire", await appel(lienTout, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "geste=tout" })) };
  pages["preferences-invalide"] = { url: lienTout.replace(/t=([0-9a-f])/, (m, c) => "t=" + (c === "a" ? "b" : "a")) };
}

// Demandes de modifications (forfait Tranquillité) : une page avec des demandes à chaque statut et des minutes utilisées
const jM = jeton();
db.prepare("INSERT INTO modif_liens (site_id, jeton_hash, cree, envoye) VALUES (?, ?, ?, ?)").run(SITE, await sha("modif|" + jM), new Date().toISOString(), new Date().toISOString());
const multipart = (chemin, champs) => { const f = new FormData(); for (const [k, v] of Object.entries(champs)) f.append(k, v); return appel(chemin, { method: "POST", headers: { Origin: API }, body: f }); };
for (const [desc, page, urgence] of [["Remplacer le numéro de téléphone du pied de page par le 819 555-0199.", "Toutes les pages", "urgente"], ["Ajouter la photo du dernier chantier à la galerie.", "Réalisations", "normale"], ["Changer les heures d'ouverture du samedi : 9 h à 12 h.", "Contact", "normale"]])
  await multipart("/m/" + jM, { description: desc, page, urgence });
const dems = db.prepare("SELECT id FROM modif_demandes ORDER BY recue").all().map(x => x.id);
await admin("/admin/modif-statut", { id: dems[0], statut: "faite", minutes: 12, note: "Le numéro est changé sur toutes les pages." });
await admin("/admin/modif-statut", { id: dems[1], statut: "en_cours", minutes: 0 });
pages["modif"] = { url: "/m/" + jM };
pages["modif-envoye"] = { url: "/m/" + jM + "?envoye=" + dems[2].split("/")[1] };
pages["modif-erreur"] = { url: await garder("modif-erreur", await multipart("/m/" + jM, { description: "ab", page: "Accueil", urgence: "normale" })) };
pages["modif-introuvable"] = { url: "/m/" + "cd".repeat(20) };
parcours.modif = { url: "/m/" + jM };

// Boutique : compte branché, deux produits, page d'un site client avec le panier (boutique.js)
const BQ = "a11y-boutique", jB = jeton(), jB2 = jeton();
await admin("/admin/sites", { id: BQ, nom: "Poterie Exemple", domaines: ["poterieexemple.ca"], courriel: "atelier@poterieexemple.ca", adresse: "8, rue Exemple, Chelsea (Québec) J9B 1A1" });
const maint = new Date().toISOString(), plus30 = new Date(Date.now() + 30 * 864e5).toISOString();
db.prepare("INSERT INTO bq_boutiques (site_id, acct, statut, courriel, reglages, jeton_hash, jeton_expire, lien_envoye, cree, maj) VALUES (?, 'acct_a11y', 'actif', ?, ?, ?, ?, ?, ?, ?)")
  .run(BQ, "atelier@poterieexemple.ca", JSON.stringify({ taxes: true, livraison: { montant: 1500, libelle: "Livraison au Québec" } }), await sha("lms-boutique|" + jB), plus30, maint, maint, maint);
await admin("/admin/boutique/produits", { site_id: BQ, produits: [{ sku: "tasse-bleue", nom: "Tasse bleue", prix_cents: 2800 }, { sku: "bol-a-soupe", nom: "Bol à soupe", prix_cents: 3500, stock: 3 }, { sku: "vase-blanc", nom: "Vase blanc", prix_cents: 6400 }] });
db.prepare("INSERT INTO sites (id, nom, domaines, courriel, actif, cree, maj, adresse) VALUES (?, 'Céramique Exemple', '[\"ceramiqueexemple.ca\"]', 'info@ceramiqueexemple.ca', 1, ?, ?, '9, rue Exemple, Gatineau (Québec) J8Y 1A1')").run("a11y-boutique2", maint, maint);
db.prepare("INSERT INTO bq_boutiques (site_id, acct, statut, courriel, reglages, jeton_hash, jeton_expire, lien_envoye, cree, maj) VALUES (?, 'acct_a11y2', 'en_attente', ?, '{}', ?, ?, ?, ?, ?)")
  .run("a11y-boutique2", "info@ceramiqueexemple.ca", await sha("lms-boutique|" + jB2), plus30, maint, maint, maint);
const HOTE = "https://poterieexemple.ca/";
pages["boutique"] = { url: HOTE, hote: true, attendre: '[data-lms-etat="disponible"]' };
pages["boutique-panier"] = { url: HOTE + "?lms_panier=annule", hote: true, attendre: ".tiroir:not([hidden]) li .montant", init: `try{localStorage.setItem("lms-panier-${BQ}",JSON.stringify([{sku:"tasse-bleue",qte:2},{sku:"bol-a-soupe",qte:1}]))}catch(e){}` };
pages["boutique-integration"] = { url: `/boutique/a11y-boutique2/integration/${jB2}` };
pages["boutique-integration-actif"] = { url: `/boutique/${BQ}/integration/${jB}` };
pages["boutique-retour"] = { url: `/boutique/a11y-boutique2/retour/${jB2}` };
pages["boutique-lien-expire"] = { url: `/boutique/${BQ}/integration/${"ef".repeat(20)}` };
parcours.boutique = { url: HOTE, hote: true };

// /admin (usage interne) : connexion, puis l'application avec la clé gardée dans l'onglet
pages["admin"] = { url: "/admin" };
pages["admin-app"] = { url: "/admin", attendre: "#app:not([hidden])", init: `try{sessionStorage.setItem("lms-admin",${JSON.stringify(env.ADMIN_KEY)})}catch(e){}` };
parcours.admin = { url: "/admin", cle: env.ADMIN_KEY };

// Page de suivi d'une marque (Logo express) : une commande payée par état, livraisons notées comme le retour marque_livree ; réponses envoyées pour vrai.
const maintQ = new Date().toISOString(), design = { nom: "Toitures Exemple", slogan: "Toitures depuis 2009", perso: "solide", sym: "icone", ico: "toit", pal: 1, ac: "", lay: "h" };
let nMq = 0;
const commandeMarque = (livraisons = [], { site = false } = {}) => {
  const id = "LMS-261218-MA" + String(++nMq).padStart(2, "0"), jt = jeton(), siteDonnees = { depart: "paysagement-reservation", gamme: "essentiel", mise_en_ligne: "express", forfaits_mensuels: ["hebergement"], marque: { forfait: "logo", design } };
  db.prepare("INSERT INTO demandes (id, recu, statut, entreprise, nom, contact, region, total, mensuel, donnees) VALUES (?, ?, 'client', 'Toitures Exemple', 'Alex Exemple', 'alex@exemple.ca', 'QC', NULL, 0, ?)")
    .run(id, maintQ, JSON.stringify(site ? siteDonnees : { depart: "marque", marque: { forfait: "logo", design } }));
  db.prepare("INSERT INTO soumissions (jeton, demande, cree, expire, statut, accepte_le) VALUES (?, ?, ?, ?, 'acceptee', ?)").run(jt, id, maintQ, new Date(Date.now() + 30 * 864e5).toISOString(), maintQ);
  db.prepare("INSERT INTO factures (id, demande, type, statut, montant, url, numero, client, cree) VALUES (?, ?, ?, 'paid', 148.32, NULL, ?, 'cus_a11y', ?)").run("in_" + id, id, site ? "depot" : "complet", "LMS-" + nMq, maintQ);
  db.prepare("INSERT INTO departs (demande, donnees, cree, maj, soumis) VALUES (?, '{}', ?, ?, ?)").run(id, maintQ, maintQ, maintQ);
  livraisons.forEach(([etape, ronde, fichiers], k) => {
    const quand = new Date(Date.now() - (livraisons.length - k) * 864e5).toISOString();
    db.prepare("INSERT INTO rt_traces (id, type, demande, site_id, service, mois, donnees, etat, cree, maj) VALUES (?, 'marque', ?, ?, ?, NULL, ?, 'envoye', ?, ?)")
      .run(`marque|${id}|${etape}|${ronde}`, id, id.toLowerCase(), etape, JSON.stringify({ etape, ronde, fichiers: fichiers.map(nom => ({ nom, taille: nom.endsWith(".png") ? LOGO_PNG.length : 48000 })), message: k ? null : "La 1 garde votre toit ; la 2 le met dans un écusson ; la 3 est un mot seul." }), quand, quand);
  });
  return jt;
};
const PROPS = ["propositions", 0, ["proposition-1.png", "proposition-2.png", "proposition-3.png", "propositions.pdf"]];
const multipartS = (chemin, champs) => { const f = new FormData(); for (const [k, v] of Object.entries(champs)) f.append(k, v); return appel(chemin, { method: "POST", headers: { Origin: API, "CF-Connecting-IP": "10.9.7.1" }, body: f }); };
const jP = commandeMarque([PROPS]);
pages["marque-propositions"] = { url: `/s/${jP}/suivi` };
pages["marque-confirmer"] = { url: `/s/${jP}/suivi?approuver=2` };
pages["marque-erreur"] = { url: await garder("marque-erreur", await multipartS(`/s/${jP}/suivi`, { marque: "corrections", sur: "propositions-0", proposition: "2", texte: "", confirme: "1" })) };
const jR = commandeMarque([PROPS]);
await multipartS(`/s/${jR}/suivi`, { marque: "corrections", sur: "propositions-0", proposition: "2", texte: "La 2, avec le toit plus épais et le bleu plus foncé.\nSans le slogan.", confirme: "1" });
pages["marque-corrections-recues"] = { url: `/s/${jR}/suivi?envoye=corrections` };
pages["marque-hors-forfait"] = { url: `/s/${commandeMarque([PROPS, ["corrections", 1, ["corrections-1-logo.png", "corrections-1.pdf"]], ["corrections", 2, ["corrections-2-logo.png", "corrections-2.pdf"]]])}/suivi` };
const jA = commandeMarque([PROPS, ["corrections", 1, ["corrections-1-logo.png", "corrections-1-logo-fonce.png", "corrections-1.pdf"]]]);
await multipartS(`/s/${jA}/suivi`, { marque: "approbation", choix: "version", sur: "corrections-1", confirme: "1" });
pages["marque-approuvee"] = { url: `/s/${jA}/suivi?envoye=approbation` };
pages["marque-finale"] = { url: `/s/${commandeMarque([PROPS, ["corrections", 1, ["corrections-1-logo.png"]], ["finale", 0, ["logo-final.png", "marque-finale.zip"]]])}/suivi` };
pages["site-marque"] = { url: `/s/${commandeMarque([PROPS], { site: true })}/suivi` };
parcours.marqueApprouver = { url: `/s/${commandeMarque([PROPS])}/suivi` };
parcours.marqueCorriger = { url: `/s/${commandeMarque([PROPS])}/suivi` };

/** Page d'un site client avec le panier : en-tête, produits avec « Ajouter au panier », prix du serveur. */
const PAGE_HOTE = `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Boutique · Poterie Exemple</title>
<style>:root{--accent:#7C2D12}body{margin:0;font:17px/1.55 system-ui,sans-serif;color:#1C1917;background:#FAFAF9}header,main{max-width:900px;margin:0 auto;padding:16px}
.grille{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;list-style:none;padding:0}.grille li{background:#fff;border:1px solid #D6D3D1;border-radius:12px;padding:16px}
h3{margin:0 0 4px}button{min-height:44px;padding:8px 16px;border-radius:10px;border:0;background:var(--accent);color:#fff;font:inherit;font-weight:600;cursor:pointer}
button:focus-visible,a:focus-visible{outline:3px solid #1D4ED8;outline-offset:2px}a{color:#7C2D12}</style></head>
<body><header><p><a href="/">Poterie Exemple</a></p></header><main><h1>Boutique</h1><p>Pièces faites à la main à Chelsea.</p>
<ul class="grille"><li><h2>Tasse bleue</h2><p data-lms-prix="tasse-bleue">28,00 $</p><button type="button" data-lms-produit="tasse-bleue">Ajouter au panier</button></li>
<li><h2>Bol à soupe</h2><p data-lms-prix="bol-a-soupe">35,00 $</p><button type="button" data-lms-produit="bol-a-soupe">Ajouter au panier</button></li>
<li><h2>Vase blanc</h2><p data-lms-prix="vase-blanc">64,00 $</p><button type="button" data-lms-produit="vase-blanc">Ajouter au panier</button></li></ul>
<p><a href="/contact/">Nous joindre</a></p></main>
<script src="https://api.lmsdigital.ca/boutique.js" data-site="${BQ}" defer></script></body></html>`;

/* ------------------------------------------------------------------ serveur */
const srv = createServer(async (q, rep) => {
  try {
    const morceaux = []; for await (const m of q) morceaux.push(m);
    const corps = Buffer.concat(morceaux);
    if (q.url === "/a11y-hote/boutique" || q.url.startsWith("/a11y-hote/boutique?")) { rep.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); rep.end(PAGE_HOTE); return; }
    const nom = q.url.startsWith("/a11y-v/") ? decodeURIComponent(q.url.slice(8).split(/[?#]/)[0]) : null;
    if (nom !== null) {
      const x = instantanes[nom];
      if (!x) { rep.writeHead(404); rep.end("introuvable"); return; }
      rep.writeHead(x.status, Object.fromEntries(x.entetes)); rep.end(x.corps); return;
    }
    const h = new Headers();
    for (const [k, v] of Object.entries(q.headers)) if (!["host", "connection", "content-length", "transfer-encoding"].includes(k)) h.set(k, Array.isArray(v) ? v.join(", ") : v);
    const r = await muet(() => W.fetch(new Request(API + q.url, { method: q.method, headers: h, body: ["GET", "HEAD"].includes(q.method) ? undefined : corps, redirect: "manual" }), env, ctx));
    const entetes = {};
    for (const [k, v] of r.headers) if (k !== "set-cookie" && k !== "content-length") entetes[k] = v;
    const temoins = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
    if (temoins.length) entetes["set-cookie"] = temoins;
    rep.writeHead(r.status, entetes);
    rep.end(Buffer.from(await r.arrayBuffer()));
    vider();
  } catch (e) { rep.writeHead(500, { "Content-Type": "text/plain" }); rep.end(String(e && e.stack || e)); }
});
srv.listen(0, "127.0.0.1", () => {
  process.stdout.write(JSON.stringify({ port: srv.address().port, pages, parcours }) + "\n");
});
process.stdin.on("end", () => { srv.close(); process.exit(0); });
process.stdin.resume();
