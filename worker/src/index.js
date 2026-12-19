/**
 * LMS Digital — réception des demandes du configurateur et paiements (Cloudflare Worker).
 *
 * POST /demande              reçoit la demande du site (JSON), la valide, l'enregistre (D1),
 *                            puis envoie les courriels (ZeptoMail) si ZEPTO_TOKEN est configuré.
 * GET  /admin                page privée (src/admin.js) : demandes, factures, boutons de facturation (clé ADMIN_KEY).
 * GET  /admin/demandes       même liste en JSON, avec les factures (en-tête Authorization: Bearer <ADMIN_KEY>).
 * POST /admin/statut         change le statut d'une demande (nouvelle, maquette, soumission, client, fermee).
 * POST /admin/stripe/sync    synchronise le catalogue (data/catalogue.json) vers Stripe, par lots.
 * POST /admin/facturer       crée et envoie la facture Stripe d'une demande (depot, solde ou complet).
 * POST /admin/abonner        démarre les forfaits mensuels d'une demande (abonnement Stripe) ; la production le fait aussi, sans clé,
 *                            par le retour mise_en_ligne_faite (retours.js), avec la même fonction (demarrerForfaits).
 * POST /admin/soumission     crée (ou retrouve) le lien privé de soumission d'une demande, valide 30 jours ;
 *                            { id, envoyer: true } : l'envoie aussi au client par courriel (demandes sur mesure, après l'étude).
 * POST /admin/ajustements    supplément ou rabais sur une demande (options « dès »), avant l'acceptation.
 * GET  /s/<jeton>            soumission en ligne pour le client, en 4 étapes ; POST : acceptation, facture du dépôt, paiement Stripe.
 * Parcours (src/parcours.js) : panier standard → soumission créée dès la demande ; option « etude » → demande à l'étude.
 * GET  /s/<jeton>/kit        Trousse de marque du client (fichiers fabriqués dans son navigateur), une fois payé.
 * GET  /kit/exemple          exemple public de la Trousse de marque (marque fictive).
 * GET/POST /s/<jeton>/depart questionnaire de démarrage du client (après le dépôt) : textes, services, photos, domaine.
 *                            Logo express ou Image de marque commandés seuls : questionnaire de marque (après le paiement).
 * GET  /s/<jeton>/fichiers/<nom> fichier de marque livré (retour marque_livree), lu dans le dépôt privé (retours.js).
 * GET  /s/<jeton>/remise/<nom>   archive du site remise au client sans forfait annuel (retour fichiers_remis), lue dans le dépôt privé (retours.js).
 * POST /f/<site>             formulaire de contact d'un site client : transmis au courriel du client.
 * GET/POST /admin/sites      fiches des sites clients (domaines permis, courriel du client).
 * GET/POST /admin/surveillance  surveillance des sites clients (src/surveillance.js) : état, disponibilité, réglages.
 * POST /stripe/webhook       événements Stripe (facture payée, échec…) : met à jour les factures et la demande ; chaque événement
 *                            une seule fois (un double de Stripe : 200 sans rien refaire, fiabilite.js › fiUneFois).
 * GET  /sante                vérification simple.
 * GET/POST /desabonnement    lien signé « Se désabonner » des courriels (src/desabo.js) : GET montre « Confirmer », POST exclut
 *                            (aussi le désabonnement en un clic des logiciels de courriel, List-Unsubscribe-Post).
 * GET/POST /admin/desabonnements  nombre d'exclusions par site ; POST { site, courriel } : note une réponse « ARRÊT ».
 * GET  /v?nom=…&modele=…&ville=…  lien de partage d'un aperçu de prospection (src/partage.js) : aperçu du lien (Open Graph), puis lmsdigital.ca.
 * Tâches planifiées          07 h 17 UTC : détruit les demandes non retenues de plus de 12 mois (politique de confidentialité) ;
 *                            surveillance : rappels de renouvellement des domaines et rapport mensuel aux clients (le 1er).
 *                            Aux 5 minutes : synchronise le catalogue vers Stripe, un lot à la fois, seulement s'il a changé
 *                            (un seul prix par article ; les prix périmés sont retirés de la vente) ; vérifie 8 sites clients (rotation).
 *
 * Secrets (jamais dans le code) : ADMIN_KEY, SEL_IP, ZEPTO_TOKEN (optionnel),
 *                                 STRIPE_KEY (clé restreinte), STRIPE_WEBHOOK_SECRET.
 * Variables (non secrètes) : TPS_NO, TVQ_NO (numéros de taxes imprimés sur les factures).
 * Plafond commun des courriels (src/envois.js) : COURRIELS_JOUR (100 par défaut), seuils COURRIELS_SEUIL_BAS / _NORMAL / _ALERTE (%).
 */
import courriels from "../../data/courriels.json";
import catalogue from "../../data/catalogue.json";
import fidelite from "../../data/fidelite.json";
import infolettre from "../../data/infolettre.json";
// typo.js en premier : chat.js, boutique.js, acces.js, depart.js et kitpage.js s'en servent au chargement (TYPO_CLIENT)
import { typoTexte, typoHtml } from "./typo.js";
import { synchroniser, facturer, abonner, verifierSignature, lignesProjet, ErreurStripe, validerAjustements, modeExistant, optionsModele, alertesCommande, inclusGamme, ligneInclusRetires, ligneInclusGardes, forfaitMarque, marqueAProduire, livraisonMarque, remiseDesFichiers, fonctionsServeur } from "./stripe.js";
import { PAGE_ADMIN } from "./admin.js";
import { pageSoumission, pageMessage, chiffrer, nouveauJeton, jetonValide, VALIDITE_JOURS, adrValider, adrRegion, adrDe, adrTexte, ADR_NOMS } from "./soumission.js";
import { pageKit, cspKit, DESIGN_EXEMPLE } from "./kitpage.js";
import { SQL_DEPART, SQL_SORTIE, MAX_PHOTOS, MAX_OCTETS_FICHIER, MAX_OCTETS_SVG, TYPES_IMAGES, CONSIGNE_PARTIES, CONSIGNE_QUESTIONNAIRE, validerDepart, manquants, questionsModeleFiche, cheminClient, nomFichier, typeReel, svgActif, texteBase64, morceauxBase64, cheminsParties, retraitsSortie, departColonnes, pageDepart, pousserSortie, MAX_IMAGES_MARQUE, validerMarque, manquantsMarque, ficheMarque, pageMarque, joursOuvrables, joursDe, echeanceDelai, venteDe, venteFiche } from "./depart.js";
import { SQL_SURVEILLANCE, svVerifier, svQuotidien, svAdmin, svColonnes } from "./surveillance.js";
import { APERCU, idSiteDe, SITES_DEMO, SQL_SITES, SQL_SITES_COLONNES, adressePostaleValide, piedLcap, MESSAGES_JOURS, LIMITE_MESSAGES, LIMITE_MESSAGES_JOUR, LIMITE_MESSAGES_SITE_JOUR, SQL_LIMITES_MESSAGES, MAX_OCTETS_MESSAGE, ID_SITE, validerSite, originesSite, champsMessage, retourSur, courrielClient, pageMerci } from "./sites.js";
import { rvRouter, rvRappels, rvPurger, rvTables } from "./rdv.js";
import { modifTables, modifRouter, modifPurger, modifAbonnement } from "./modif.js";
import { iaRouter, iaTables, iaPurger } from "./chat.js";
import { pcRouter, pcTables, pcPurger } from "./portail.js";
import { PA_SQL, paEtude, paCommandeValide, paCourrielSoumission, paMettreAlEtude, paEnvoyerSoumission, paTache, paSiteActuel, paCourrielPaye, paPied } from "./parcours.js";
import { envoisEnvoyer, envoisFile, envoisTables, envoisPurger, envoisEtat } from "./envois.js";
import { accTables, accRouter, accTache, accPourDepart } from "./acces.js";
import { bqRouter, bqTables, bqPurger } from "./boutique.js";
import { rtTables, rtTraiter, rtRouter, rtPurger, RT_SQL_EN_LIGNE_TOUS, rtEnLigneParDemande, RT_SQL_MARQUE_TOUS, rtEtatMarque } from "./retours.js";
import { domTables, domQuotidien, domRouter } from "./domaines.js";
import { FG_SQL_TOUS, fgTables, fgAttacher, fgSoumission, fgEmettre, fgEngager, fgChoisir, fgParDemande, fgResume, fgPurger, fgRegion } from "./figer.js";
import { fiAssurerSchema, fiVerifier, fiMemeAppareil, FI_LIMITE_JOUR, fiLireBorne, fiIp, fiUneFois, fiPurgerEvenements } from "./fiabilite.js";
import { csTables, csQuotidien, csRouter } from "./conservation.js";
import { vpRouter } from "./vieprivee.js";
import { PT_CHEMINS, ptPartage } from "./partage.js";
import { dsbRouter, dsbTables, dsbExclu, dsbLienPour, dsbAjouterLien, dsbEntetes, dsbParSite } from "./desabo.js";
import { NL_CRON, nlRouter, nlTables, nlPurger, nlEssai } from "./infolettre.js";
import { fdRouter, fdTables, fdTache, fdPurger, fdResume } from "./fidelite.js";

const STATUTS = ["nouvelle", "etude", "maquette", "soumission", "client", "fermee"];
const MAX_OCTETS = 64 * 1024;
const LIMITE_PAR_IP = 5;          // demandes par tranche de 10 minutes
const RETENTION_JOURS = 365;

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra } });

function origines(env) {
  return String(env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
}
function cors(req, env) {
  const o = req.headers.get("Origin") || "";
  if (!origines(env).includes(o)) return null;
  return { "Access-Control-Allow-Origin": o, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", "Vary": "Origin" };
}

const texte = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const estCourriel = s => /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(s);

export function valider(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return { erreur: "Format invalide." };
  const out = {
    entreprise: texte(d.entreprise, 160),
    nom: texte(d.nom, 120),
    contact: texte(d.contact, 160),
    metier: texte(d.metier, 200),
    message: texte(d.message, 2000),
    options: texte(d.options, 1000),
    piege: texte(d.site_web, 200)
  };
  if (!out.entreprise || !out.nom || !out.contact) return { erreur: "Entreprise, nom et coordonnées sont obligatoires." };
  const p = d.projet && typeof d.projet === "object" && !Array.isArray(d.projet) ? d.projet : {};
  const ref = typeof p.ref === "string" && /^LMS-\d{6}-[A-Z0-9]{4}$/.test(p.ref) ? p.ref : null;
  const tot = p.totaux && typeof p.totaux === "object" ? p.totaux : {};
  const n = x => (typeof x === "number" && isFinite(x) && x >= 0 && x < 1e6 ? Math.round(x * 100) / 100 : null);
  out.projet = p;
  out.ref = ref;
  out.region = p.region === "ON" ? "ON" : "QC";
  out.total = n(tot.avant_taxes);
  out.economie = n(tot.economie);
  out.mensuel = n(tot.mensuel);
  return { demande: out };
}

async function hacher(texteBrut, sel) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(sel || "") + "|" + texteBrut));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

function nouvelleRef() {
  const d = new Date().toISOString().slice(2, 10).replace(/-/g, "");
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const r = crypto.getRandomValues(new Uint8Array(4));
  return "LMS-" + d + "-" + [...r].map(x => a[x % a.length]).join("");
}

const argent = v => (v == null ? "—" : new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" }).format(v));
function remplir(modele, vars) {
  return modele.replace(/\{([a-z_]+)\}/g, (m, k) => (k in vars && vars[k] != null && vars[k] !== "" ? String(vars[k]) : m));
}

/**
 * Tous les courriels passent ici : désabonnement (src/desabo.js), plafond commun du jour (src/envois.js, COURRIELS_JOUR), puis ZeptoMail.
 * msg : { a, nom, objet, corps, repondreA, repondreNom, priorite: "critique" | "normal" | "bas", differer: false (jamais mis en file),
 *         desabo: { site, type } (courriel au nom d'un commerce, ou de LMS ; desabo.js › DSB_TYPES dit s'il est essentiel) }.
 * LCAP : un courriel NON essentiel n'est jamais envoyé à une personne désabonnée (une lecture D1) : { ok: false, exclu: true }.
 */
async function envoyerCourriel(env, msg) { return (await dsbExclu(env, msg)) || envoisEnvoyer(env, msg, envoyerZepto); }
/** File d'attente (envois.js) : un courriel non essentiel retenu hier par le plafond est revérifié avant de partir. */
async function envoyerFile(env, msg) { return (await dsbExclu(env, msg)) || envoyerZepto(env, msg); }
/** Objet et noms d'un courriel : une seule ligne, sans caractère de contrôle (nom ou entreprise tapés par un visiteur). */
const uneLigne = (v, max = 200) => String(v ?? "").replace(/[\u0000-\u001F\u007F\u2028\u2029]+/g, " ").trim().slice(0, max);
/** ZeptoMail a refusé une fois les en-têtes List-Unsubscribe (mime_headers) : cet isolat envoie sans eux (le lien reste dans le pied). */
let zeptoSansEntetes = false;
async function envoyerZepto(env, { a, nom, objet, corps, repondreA, repondreNom, desabo }) {
  if (!env.ZEPTO_TOKEN) return { saute: true };
  objet = uneLigne(objet, 300); nom = uneLigne(nom, 120); repondreNom = uneLigne(repondreNom, 120);
  corps = piedLcap(a, corps, repondreA);
  // LCAP : lien de désabonnement signé sous la phrase « ARRÊT » / « désabonner » du pied (desabo.js), pour toute adresse hors de LMS
  const lien = await dsbLienPour(env, a, desabo);
  if (lien) corps = dsbAjouterLien(corps, lien);
  const message = {
    from: { address: courriels.expediteur.adresse, name: courriels.expediteur.nom },
    reply_to: [repondreA ? { address: repondreA, name: repondreNom || repondreA } : { address: courriels.expediteur.repondre_a, name: courriels.expediteur.nom }],
    to: [{ email_address: { address: a, name: nom || a } }],
    subject: typoTexte(objet),           // typographie québécoise (typo.js) : « Total : 129 $ » ne se coupe jamais avant « : » ou « $ »
    textbody: typoTexte(corps)
  };
  // Désabonnement en un clic (RFC 2369 et 8058) : List-Unsubscribe et List-Unsubscribe-Post, par mime_headers de ZeptoMail.
  const essai = entetes => fetch(env.ZEPTO_API || "https://api.zeptomail.com/v1.1/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json", "Authorization": env.ZEPTO_TOKEN },
    body: JSON.stringify(entetes ? { ...message, mime_headers: dsbEntetes(lien) } : message)
  });
  const avecEntetes = !!lien && !zeptoSansEntetes;
  let r = await essai(avecEntetes);
  if (avecEntetes && (r.status === 400 || r.status === 422)) {
    // Requête refusée : peut-être les en-têtes personnalisés. Un seul nouvel essai sans eux ; s'il passe, cet isolat n'en envoie plus.
    const r2 = await essai(false);
    if (r2.ok) { zeptoSansEntetes = true; console.log("ZeptoMail refuse les en-têtes List-Unsubscribe (mime_headers, " + r.status + ") : courriels envoyés sans eux ; le lien reste dans le pied."); }
    r = r2;
  }
  let detail = "";
  if (!r.ok) { try { const x = await r.json(); detail = (x.error && (x.error.details || []).map(d => d.message).join(" ")) || (x.error && x.error.message) || ""; } catch { /* réponse non JSON */ } }
  return { ok: r.ok, status: r.status, detail };
}

async function notifier(env, d, lien = null) {
  const mod = id => courriels.modeles.find(m => m.id === id);
  const vars = {
    prenom: d.nom.split(/\s+/)[0], entreprise: d.entreprise, code: d.ref, depart: d.metier || "—",
    total_avant_taxes: argent(d.total), economie: argent(d.economie)
  };
  const pied = "\n\n" + remplir(courriels.pied, vars);
  const taches = [];
  if (estCourriel(d.contact)) {
    const m = mod("accuse_reception");
    // Panier standard : la soumission (4 étapes, un seul lien) part tout de suite, à la place de l'accusé de réception.
    const x = lien ? paCourrielSoumission(catalogue, lien.d, lien.url, lien.so, lien.c) : { objet: remplir(m.objet, vars), corps: remplir(m.texte, vars) };
    taches.push(envoyerCourriel(env, { a: d.contact, nom: d.nom, objet: x.objet, corps: x.corps + pied, priorite: lien ? "critique" : "normal", public: true }));
  }
  const interne = [
    `Nouvelle demande ${d.ref}`, "",
    `Entreprise : ${d.entreprise}`, `Nom : ${d.nom}`, `Contact : ${d.contact}`, `Région : ${d.region}`,
    `Point de départ : ${d.metier || "—"}`, `Options : ${d.options || "—"}`,
    ...((mo => mo && mo.retirees.length ? [`Options du modèle retirées par le client : ${mo.retirees_noms.join(", ")}`] : [])(optionsModele(catalogue, d.projet))),
    // comprises dans la gamme (Haut de gamme) : à produire, avec l'option avancée choisie ; retirées par le client : rien de moins à payer,
    // rien à produire (commande.json › gamme)
    ...((gi => [ligneInclusGardes(gi), ligneInclusRetires(gi)].filter(Boolean))(inclusGamme(catalogue, d.projet))),
    ...((sa => sa ? [`Site actuel : ${sa.url || "adresse invalide"} · ${sa.plateforme_nom || "plateforme non précisée"} · but : ${sa.but_nom || sa.but || "—"}`] : [])(paSiteActuel(catalogue, d.projet))),
    `Total avant taxes : ${argent(d.total)} · mensuel ${argent(d.mensuel)}`, "",
    // à vérifier (stripe.js › alertesCommande) : correction d'office du serveur, forfait mensuel sans hébergement chez LMS ; aussi dans commande.json
    ...((al => al.length ? ["À vérifier :", ...al.map(x => "- " + x), ""] : [])(alertesCommande(catalogue, d.projet, d.region))),
    `Message : ${d.message || "—"}`, ...(lien ? ["", `Soumission envoyée au client (paiement en ligne) : ${lien.url}`] : [])
  ].join("\n");
  taches.push(envoyerCourriel(env, { a: env.NOTIFIER || courriels.expediteur.adresse, nom: "LMS Digital", objet: `Nouvelle demande ${d.ref} · ${d.entreprise}`, corps: interne, priorite: "normal", public: true }));
  return Promise.allSettled(taches);
}

async function recevoir(req, env, ctx) {
  const h = cors(req, env);
  if (!h) return json({ ok: false, erreur: "Origine non autorisée." }, 403);
  if (!(req.headers.get("Content-Type") || "").includes("application/json")) return json({ ok: false, erreur: "JSON attendu." }, 415, h);
  const brut = await fiLireBorne(req, 3 * MAX_OCTETS);          // lecture bornée (fiabilite.js) : jamais 100 Mo en mémoire
  if (brut === null || brut.length > MAX_OCTETS) return json({ ok: false, erreur: "Demande trop volumineuse." }, 413, h);
  let d; try { d = JSON.parse(brut); } catch { return json({ ok: false, erreur: "JSON invalide." }, 400, h); }
  const { demande, erreur } = valider(d);
  if (erreur) return json({ ok: false, erreur }, 400, h);
  let ref = demande.ref || nouvelleRef();
  if (demande.piege) return json({ ok: true, ref }, 200, h);       // robot : on fait semblant

  const ipHash = await hacher(fiIp(req), env.SEL_IP);      // IPv6 : préfixe /64 (fiabilite.js), sinon chaque adresse contournerait la limite
  // Une seule requête (fiabilite.js) : limite anti-abus et même demande (même référence, même appareil) reçue depuis 30 minutes.
  // Un nouvel essai du site (délai dépassé, réseau coupé) reçoit la même réponse : rien n'est recréé, aucun courriel ne repart.
  const v = await fiVerifier(env, ipHash, demande.ref);
  let doublon = !!v.deja;
  if (doublon) ref = v.deja;
  else if (v.n >= LIMITE_PAR_IP || v.jour >= FI_LIMITE_JOUR) return json({ ok: false, erreur: "Trop de demandes depuis cet appareil. Réessayez dans quelques minutes, ou écrivez à info@lmsdigital.ca : une personne vous répondra." }, 429, h);

  const donnees = JSON.stringify({ ...demande.projet, metier: demande.metier, message: demande.message, options_texte: demande.options });   // $.ref : la référence envoyée par le site
  const inserer = id => env.DB.prepare(
    "INSERT OR IGNORE INTO demandes (id, recu, statut, entreprise, nom, contact, region, total, mensuel, donnees, ip_hash) VALUES (?1, ?2, 'nouvelle', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)"
  ).bind(id, new Date().toISOString(), demande.entreprise, demande.nom, demande.contact, demande.region, demande.total, demande.mensuel, donnees, ipHash).run();
  for (let essai = 0; !doublon; essai++) {
    const res = await inserer(ref);
    if (!(res.meta && res.meta.changes === 0)) break;
    // Référence déjà prise : même appareil depuis moins de 30 minutes (deux envois simultanés) → la même demande ;
    // sinon (autre appareil, ou plus de 30 minutes) → nouvelle demande, sous une nouvelle référence du serveur.
    if (essai === 0 && await fiMemeAppareil(env, ref, ipHash)) doublon = true;
    else if (essai < 3) ref = nouvelleRef();
    else return json({ ok: false, erreur: "Envoi impossible pour le moment. Réessayez dans un instant." }, 503, h);
  }
  // Parcours (parcours.js) : panier standard (Trousse de marque comprise) → soumission tout de suite, le client paie sans attendre ;
  // option « sur étude » → demande à l'étude, soumission envoyée après l'étude. Même appareil seulement : la demande « ref »
  // vient d'être enregistrée pour cet appareil, ou a été retrouvée avec son empreinte d'IP ; une référence devinée ne donne
  // jamais accès à la soumission d'un autre.
  let soumission, dd = null, c = null, so = null, etude = [];
  try {
    dd = await lireDemande(env, ref);
    etude = dd ? paEtude(catalogue, dd.donnees) : [];
    c = dd && !etude.length && env.STRIPE_KEY ? paCommandeValide(catalogue, dd) : null;
    if (c) { so = await assurerSoumission(env, dd); if (so.statut !== "acceptee") soumission = new URL(req.url).origin + "/s/" + so.jeton; }
  } catch (e) { console.log("Parcours de la demande :", e && e.message); }
  const suite = { ...(soumission ? { soumission } : {}), ...(etude.length ? { etude: true } : {}) };
  if (doublon) return json({ ok: true, ref, doublon: true, ...suite }, 200, h);

  if (etude.length) await paMettreAlEtude(env, dd, etude, OUTILS_PA, ctx);
  else ctx.waitUntil(notifier(env, { ...demande, ref }, soumission ? { url: soumission, d: dd, so, c } : null).catch(() => {}));
  return json({ ok: true, ref, ...suite }, 201, h);
}

/* ------------------------------------------------------------------ administration */
async function autorise(req, env) {
  const a = req.headers.get("Authorization") || "";
  const cle = a.startsWith("Bearer ") ? a.slice(7) : "";
  // Empreintes comparées, jamais les clés : le temps de réponse ne dit rien de la clé, ni même de sa longueur.
  if (!env.ADMIN_KEY || !cle || cle.length > 1024) return false;
  const [x, y] = await Promise.all([hacher(cle, "admin"), hacher(env.ADMIN_KEY, "admin")]);
  return x === y;
}
let tablesPretes = false;
/** Garde du schéma (fiabilite.js) : une seule lecture si VERSION_SCHEMA est déjà notée dans la base, sinon creerTables puis la version.
 *  La tâche aux 5 minutes la fait en premier après un déploiement. Rend null (isolat déjà prêt) ou { a_jour } / { migre }. */
async function assurerTables(env, o) {
  if (tablesPretes) return null;
  const r = await fiAssurerSchema(env, creerTables, o);
  tablesPretes = true;
  return r;
}
/** Toutes les créations (tables, index, colonnes, rangées de démonstration) de tous les modules : seulement quand VERSION_SCHEMA change.
 *  Une création ajoutée ou changée ici (ou dans un xxTables) : monte VERSION_SCHEMA (fiabilite.js) ; le test « empreinte du schéma » le rappelle. */
async function creerTables(env) {
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS factures (id TEXT PRIMARY KEY, demande TEXT NOT NULL, type TEXT NOT NULL, statut TEXT NOT NULL, montant REAL, url TEXT, numero TEXT, client TEXT, cree TEXT NOT NULL)").run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_factures_demande ON factures (demande)").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS etat (cle TEXT PRIMARY KEY, valeur TEXT)").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS ajustements (demande TEXT PRIMARY KEY, lignes TEXT NOT NULL, maj TEXT NOT NULL)").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS soumissions (jeton TEXT PRIMARY KEY, demande TEXT NOT NULL, cree TEXT NOT NULL, expire TEXT NOT NULL, statut TEXT NOT NULL, accepte_le TEXT, accepte_ip TEXT)").run();
  for (const q of [...SQL_SITES, ...SQL_DEPART]) await env.DB.prepare(q).run();
  await Promise.allSettled(SQL_SITES_COLONNES.map(q => env.DB.prepare(q).run()));   // sites : adresse postale du commerce (bases créées avant)
  await departColonnes(env);                             // fichiers : colonne « parties » (bases créées avant)
  for (const q of SQL_SURVEILLANCE) await env.DB.prepare(q).run();
  await svColonnes(env);                                 // surveillance : colonnes de la lecture RDAP (bases créées avant)
  for (const [id, nom] of SITES_DEMO) await env.DB.prepare("INSERT OR IGNORE INTO sites (id, nom, domaines, courriel, actif, cree, maj) VALUES (?1, ?2, ?3, ?4, 1, ?5, ?5)")
    .bind(id, nom, JSON.stringify(["lmsdigital.ca"]), env.NOTIFIER || courriels.expediteur.adresse, "2026-12-16T00:00:00.000Z").run();
  await rvTables(env);                                   // rendez-vous en ligne (rdv.js) : tables et réglages de la démo
  await modifTables(env);                                // demandes de modifications des forfaits (modif.js)
  await iaTables(env);                                   // assistant de clavardage IA (chat.js) : tables et réglages de la démo
  await pcTables(env);                                   // portail client (portail.js) : tables, portail de la démo
  for (const q of PA_SQL) await env.DB.prepare(q).run();   // parcours (parcours.js) : rappels des soumissions
  await envoisTables(env);                               // courriels : compteur commun du jour et file d'attente (envois.js)
  await accTables(env);                                  // accès aux comptes des clients : suivi et rappels J+3, J+7 (acces.js)
  await bqTables(env);                                   // boutique en ligne (boutique.js) : comptes Stripe Connect, produits, paniers, commandes
  await rtTables(env); await domTables(env);             // retours de la production (retours.js), rappels de domaines (domaines.js)
  await fgTables(env);                                   // prix figés à l'émission de la soumission (figer.js)
  await csTables(env);                                   // conservation (conservation.js) : dossiers fermés, archives comptables, file GitHub
  await dsbTables(env);                                  // désabonnements (desabo.js) : empreintes des adresses exclues, par site
  await nlTables(env); await fdTables(env);              // infolettre (infolettre.js) et fidélisation (fidelite.js) : un aller-retour chacune
  tablesPretes = true;
}
// Statut définitif (facture payée ou annulée, abonnement terminé) : jamais remplacé, même par un événement Stripe plus vieux arrivé
// en retard (Stripe ne garantit pas l'ordre : invoice.finalized après invoice.paid remettrait sinon la facture « open »).
const SQL_FACTURE = "INSERT INTO factures (id, demande, type, statut, montant, url, numero, client, cree) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) " +
  "ON CONFLICT(id) DO UPDATE SET statut = CASE WHEN factures.statut IN ('paid', 'void', 'canceled', 'incomplete_expired') THEN factures.statut ELSE excluded.statut END, montant = COALESCE(excluded.montant, factures.montant), url = COALESCE(excluded.url, factures.url), numero = COALESCE(excluded.numero, factures.numero)";
/** Adresse d'affaires reçue à l'acceptation (soumission.js › adrValider) : gardée dans donnees, et la province de la demande la suit,
 *  dans la colonne region ET dans le projet (donnees.region, repris tel quel dans commande.json › projet) : jamais deux provinces. */
const SQL_ADRESSE = "UPDATE demandes SET region = ?1, donnees = json_set(COALESCE(donnees, '{}'), '$.adresse_affaires', json(?2), '$.region', ?1) WHERE id = ?3";
const requeteFacture = (env, f) => env.DB.prepare(SQL_FACTURE)
  .bind(f.id, f.demande, f.type, f.statut, f.montant ?? null, f.url || null, f.numero || null, f.client || null, f.cree || new Date().toISOString());
const enregistrerFacture = (env, f) => requeteFacture(env, f).run();
async function lireDemande(env, id) {
  const r = await env.DB.prepare("SELECT id, recu, statut, entreprise, nom, contact, region, total, mensuel, donnees FROM demandes WHERE id = ?1").bind(id).first();
  if (!r) return null;
  await assurerTables(env);
  const a = await env.DB.prepare("SELECT lignes FROM ajustements WHERE demande = ?1").bind(id).first();
  return fgAttacher(env, catalogue, { ...r, donnees: JSON.parse(r.donnees || "{}"), ajustements: a ? JSON.parse(a.lignes || "[]") : [] });   // d.fige : prix figés (figer.js)
}
async function facturesDe(env, id) {
  const { results } = await env.DB.prepare("SELECT id, demande, type, statut, montant, url, numero, client, cree FROM factures WHERE demande = ?1 ORDER BY cree").bind(id).all();
  return results || [];
}
async function corpsJson(req) { try { const b = await req.json(); return b && typeof b === "object" && !Array.isArray(b) ? b : null; } catch { return null; } }
const refuse = () => json({ ok: false, erreur: "Clé invalide." }, 401);
function erreur(e) {
  const st = e instanceof ErreurStripe && e.status >= 400 && e.status < 600 ? e.status : 500;
  return json({ ok: false, erreur: e && e.message ? e.message : "Erreur inattendue." }, st);
}

async function liste(req, env) {
  if (!(await autorise(req, env))) return json({ ok: false, erreur: "Clé invalide." }, 401);
  await assurerTables(env);
  const { results } = await env.DB.prepare("SELECT id, recu, statut, entreprise, nom, contact, region, total, mensuel, donnees FROM demandes ORDER BY recu DESC LIMIT 500").all();
  const { results: fs } = await env.DB.prepare("SELECT id, demande, type, statut, montant, url, numero, cree FROM factures ORDER BY cree").all();
  const parDemande = {};
  for (const f of fs || []) (parDemande[f.demande] = parDemande[f.demande] || []).push(f);
  const { results: et } = await env.DB.prepare("SELECT cle, valeur FROM etat WHERE cle IN ('sync_fait', 'sync_curseur', 'courriel_verif')").all();
  const E = Object.fromEntries((et || []).map(x => [x.cle, x.valeur]));
  const sync = { a_jour: E.sync_fait === signatureCatalogue(), curseur: Number(E.sync_curseur) || 0 };
  const { results: ss } = await env.DB.prepare("SELECT jeton, demande, cree, expire, statut, accepte_le FROM soumissions ORDER BY cree").all();
  const { results: aj } = await env.DB.prepare("SELECT demande, lignes FROM ajustements").all();
  const figesDe = fgParDemande((await env.DB.prepare(FG_SQL_TOUS).all()).results);   // prix figés (figer.js)
  const { results: dps } = await env.DB.prepare("SELECT demande, maj, soumis FROM departs").all();
  const { results: nfs } = await env.DB.prepare("SELECT demande, COUNT(*) AS n FROM fichiers WHERE role = 'photo' GROUP BY demande").all();
  const { results: srt } = await env.DB.prepare("SELECT COUNT(*) AS n, SUM(pousse) AS p FROM sortie").all();
  const enLigneDe = rtEnLigneParDemande((await env.DB.prepare(RT_SQL_EN_LIGNE_TOUS).all()).results);   // sites mis en ligne (retour mise_en_ligne_faite)
  const mqDe = {};                                       // livraisons et réponses de marque (retours.js), pour le résumé de chaque commande de marque
  for (const x of (await env.DB.prepare(RT_SQL_MARQUE_TOUS).all()).results || []) (mqDe[x.demande] = mqDe[x.demande] || []).push(x);
  const depDe = Object.fromEntries((dps || []).map(x => [x.demande, { maj: x.maj, soumis: x.soumis }])), photosDe = Object.fromEntries((nfs || []).map(x => [x.demande, x.n]));
  const ajDe = Object.fromEntries((aj || []).map(x => [x.demande, JSON.parse(x.lignes || "[]")]));
  const origine = new URL(req.url).origin, soumDe = {};
  for (const x of ss || []) soumDe[x.demande] = { url: origine + "/s/" + x.jeton, cree: x.cree, expire: x.expire, statut: x.statut, accepte_le: x.accepte_le, expiree: x.statut !== "acceptee" && new Date(x.expire) < new Date() };
  const s0 = (srt || [])[0] || {};
  const cv = (et || []).find(x => x.cle === "courriel_verif");
  const courrielsJour = await envoisEtat(env);           // plafond commun : { aujourd_hui, plafond, attente } (envois.js)
  const desabonnements = await dsbParSite(env);          // nombre d'exclusions par site (desabo.js), jamais les adresses
  const fideliteResume = await fdResume(env, OUTILS_FD); // infolettre et fidélisation : compteurs seulement (infolettre.js, fidelite.js)
  return json({ ok: true, courriels: courrielsJour, desabonnements, infolettre: fideliteResume.infolettre, fidelite: fideliteResume.fidelite, stripe: !!env.STRIPE_KEY, courriel: !!env.ZEPTO_TOKEN, courriel_verif: cv ? JSON.parse(cv.valeur) : null, production: { branche: !!(env.GITHUB_TOKEN && env.GITHUB_DEPOT), en_attente: (s0.n || 0) - (s0.p || 0) }, sync, demandes: results.map(r => {
    const donnees = JSON.parse(r.donnees || "{}");
    let serveur = null; const fige = fgChoisir(figesDe[r.id] || []);
    try { serveur = lignesProjet(catalogue, donnees, { ajustements: ajDe[r.id] || [], fige }); } catch (e) { serveur = { erreur: e.message }; }
    return { ...r, donnees, prix_figes: fgResume(fige), etude: paEtude(catalogue, donnees).map(o => o.nom), factures: parDemande[r.id] || [], calcul: serveur, soumission: soumDe[r.id] || null, ajustements: ajDe[r.id] || [], depart: depDe[r.id] ? { ...depDe[r.id], photos: photosDe[r.id] || 0 } : null, en_ligne: enLigneDe[r.id] || null, marque: marqueAdmin(donnees, depDe[r.id], mqDe[r.id] || []) };
  }) });
}
/**
 * Résumé de la marque à produire d'une commande (Logo express, Image de marque, seule ou avec un site) pour /admin : questionnaire reçu,
 * échéance des propositions (délai du forfait en jours ouvrables, fériés du Québec retirés, comme questionnaire.json), dernière livraison,
 * réponse du client en attente (série envoyée par la page de suivi, ou approbation et échéance des fichiers finaux). null sans marque à produire.
 */
function marqueAdmin(donnees, dep, traces) {
  const fm = forfaitMarque(catalogue, donnees, true);
  if (!fm) return null;
  const n = joursDe(fm.delai), E = rtEtatMarque(fm, traces), soumis = dep && dep.soumis || null;
  const rep = E.approbation ? { type: "approbation", le: E.approbation.x.approuve_le || E.approbation.t.cree, echeance_finale: E.approbation.x.echeance_finale || null }
    : E.attente ? { type: "corrections", serie: E.attente.x.serie, comprise: E.attente.x.comprise !== false, le: E.attente.x.recu_le || E.attente.t.cree } : null;
  return { nom: fm.nom, questionnaire: soumis, echeance_propositions: soumis && n ? joursOuvrables(soumis, n) : null,
    derniere: E.derniere ? { etape: E.derniere.x.etape, ronde: Number(E.derniere.x.ronde) || 0, le: E.derniere.t.maj } : null, reponse: rep };
}
async function statut(req, env) {
  if (!(await autorise(req, env))) return json({ ok: false, erreur: "Clé invalide." }, 401);
  let b; try { b = await req.json(); } catch { return json({ ok: false, erreur: "JSON invalide." }, 400); }
  if (!b || typeof b.id !== "string" || !STATUTS.includes(b.statut)) return json({ ok: false, erreur: "Statut invalide." }, 400);
  await env.DB.prepare("UPDATE demandes SET statut = ?1 WHERE id = ?2").bind(b.statut, b.id).run();
  return json({ ok: true });
}
async function adminSync(req, env) {
  if (!(await autorise(req, env))) return refuse();
  const b = (await corpsJson(req)) || {};
  const depart = Number.isInteger(b.depart) && b.depart >= 0 ? b.depart : 0;
  try { return json({ ok: true, ...(await synchroniser(env, catalogue, { depart })) }); } catch (e) { return erreur(e); }
}
async function adminFacturer(req, env) {
  if (!(await autorise(req, env))) return refuse();
  const b = await corpsJson(req);
  if (!b || typeof b.id !== "string" || !["depot", "solde", "complet"].includes(b.type)) return json({ ok: false, erreur: "Demande ou type de facture invalide." }, 400);
  await assurerTables(env);
  const d = await lireDemande(env, b.id);
  if (!d) return json({ ok: false, erreur: "Demande introuvable." }, 404);
  const fs = await facturesDe(env, d.id);
  const deja = fs.find(f => f.type === b.type && f.statut !== "void");
  if (deja) return json({ ok: false, erreur: "Cette facture existe déjà.", facture: deja }, 409);
  try {
    await fgEngager(env, catalogue, d);                  // facturée : les prix figés valent jusqu'à la livraison (figés maintenant s'il n'y en a pas)
    const r = await facturer(env, catalogue, d, b.type, { client: (fs.find(f => f.client) || {}).client, note: await lienKit(env, d, new URL(req.url).origin) });
    const f = r.facture;
    await enregistrerFacture(env, { id: f.id, demande: d.id, type: b.type, statut: f.status || "open", montant: (f.total ?? f.amount_due ?? 0) / 100, url: f.hosted_invoice_url, numero: f.number, client: r.client });
    const ajT = (d.ajustements || []).reduce((t, a) => t + a.montant, 0), base = Math.round((r.total_serveur - ajT) * 100) / 100;
    const ecart = d.total != null && Math.abs(d.total - base) > 0.01 ? { site: d.total, serveur: base } : null;
    return json({ ok: true, envoyee: r.envoyee, ecart, facture: { id: f.id, numero: f.number, montant: (f.total ?? 0) / 100, url: f.hosted_invoice_url, statut: f.status } });
  } catch (e) { return erreur(e); }
}
/**
 * Démarre les forfaits mensuels d'une demande : bouton « Démarrer les forfaits mensuels » de /admin (POST /admin/abonner) et
 * retour mise_en_ligne_faite de la production (retours.js). d : lireDemande (prix figés compris) ; fs : facturesDe.
 * Déjà démarrés (abonnement pas annulé) : { deja }, rien n'est créé. Sinon abonnement Stripe (clé d'idempotence
 * lms-abonnement-<demande> : un nouvel essai dans les 24 h rend le même abonnement) noté dans factures.
 * Rend { abonnement: { id, statut, mensuel_avant_taxes, annuel_avant_taxes, ids } } (ids : un abonnement Stripe par périodicité) ; lance une ErreurStripe (vide, sans_cle, sync…) sinon.
 * ensuite(abonnement) : requêtes D1 écrites dans le même lot que la facture (retours.js : l'étape notée, une sous-requête de moins).
 */
async function demarrerForfaits(env, d, fs, { ensuite } = {}) {
  const deja = fs.find(f => f.type === "abonnement" && !["canceled", "incomplete_expired"].includes(f.statut));
  if (deja) return { deja };
  const r = await abonner(env, catalogue, d, { client: (fs.find(f => f.client) || {}).client });
  // un abonnement Stripe par périodicité (forfait annuel, forfaits mensuels) : tous créés avant d'en noter un seul, pour qu'un échec
  // au deuxième se reprenne en entier (clés d'idempotence : le premier n'est pas recréé)
  const somme = s => (s.items && s.items.data || []).reduce((t, i) => t + ((i.price && i.price.unit_amount) || 0) * (i.quantity || 1), 0) / 100;
  const de = per => (r.abonnements || []).filter(x => x.periode === per).reduce((t, x) => t + somme(x.abonnement), 0);
  const s = r.abonnement;
  const abonnement = { id: s.id, statut: s.status, mensuel_avant_taxes: de("mois"), annuel_avant_taxes: de("annee"), ids: (r.abonnements || []).map(x => x.abonnement.id) };
  const fsN = (r.abonnements || [{ abonnement: s }]).map(x => ({ id: x.abonnement.id, demande: d.id, type: "abonnement", statut: x.abonnement.status || "active", montant: somme(x.abonnement), client: r.client }));
  if (ensuite) await env.DB.batch([...fsN.map(f => requeteFacture(env, f)), ...ensuite(abonnement)]); else for (const f of fsN) await enregistrerFacture(env, f);
  return { abonnement };
}
async function adminAbonner(req, env) {
  if (!(await autorise(req, env))) return refuse();
  const b = await corpsJson(req);
  if (!b || typeof b.id !== "string") return json({ ok: false, erreur: "Demande invalide." }, 400);
  await assurerTables(env);
  const d = await lireDemande(env, b.id);
  if (!d) return json({ ok: false, erreur: "Demande introuvable." }, 404);
  const fs = await facturesDe(env, d.id);
  try {
    const r = await demarrerForfaits(env, d, fs);
    if (r.deja) return json({ ok: false, erreur: "Les abonnements (forfait annuel, forfaits mensuels) sont déjà démarrés." }, 409);
    return json({ ok: true, abonnement: r.abonnement });
  } catch (e) { return erreur(e); }
}

/**
 * Synchronisation automatique (tâche planifiée aux 5 minutes) : un lot par passage, seulement si le catalogue
 * a changé (version). Sinon, rien. Après le dernier article, un passage de ménage retire les prix que le catalogue ne connaît plus.
 */
const signatureCatalogue = () => catalogue.version + "|unique";
async function syncAuto(env, maintenant = new Date()) {
  if (!env.STRIPE_KEY) return { saute: "sans_cle" };
  await assurerTables(env);
  const signature = signatureCatalogue(maintenant);
  const lire = async k => { const r = await env.DB.prepare("SELECT valeur FROM etat WHERE cle = ?1").bind(k).first(); return r ? r.valeur : null; };
  const ecrire = (k, v) => env.DB.prepare("INSERT INTO etat (cle, valeur) VALUES (?1, ?2) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur").bind(k, v).run();
  if ((await lire("sync_fait")) === signature) return { a_jour: true, signature };
  const depart = Number(await lire("sync_curseur")) || 0;
  const enCours = await lire("sync_signature");
  const r = await synchroniser(env, catalogue, { depart: enCours === signature ? depart : 0 });
  await ecrire("sync_signature", signature);
  if (r.suivant === null) { await ecrire("sync_fait", signature); await ecrire("sync_curseur", "0"); }
  else await ecrire("sync_curseur", String(r.suivant));
  return { ...r, signature };
}

async function adminAjustements(req, env) {
  if (!(await autorise(req, env))) return refuse();
  const b = await corpsJson(req);
  const lignes = b && validerAjustements(b.lignes);
  if (!b || typeof b.id !== "string" || !lignes) return json({ ok: false, erreur: "Ajustements invalides : une description et un montant non nul (± 100 000 $) par ligne, 10 lignes au plus." }, 400);
  await assurerTables(env);
  const d = await lireDemande(env, b.id);
  if (!d) return json({ ok: false, erreur: "Demande introuvable." }, 404);
  const fs = await facturesDe(env, d.id);
  if (fs.some(f => f.type !== "abonnement" && f.type !== "mensuel" && f.statut !== "void")) return json({ ok: false, erreur: "Une facture existe déjà : le prix ne peut plus changer (annule-la dans Stripe d'abord)." }, 409);
  const so = await env.DB.prepare("SELECT statut FROM soumissions WHERE demande = ?1 AND statut = 'acceptee' LIMIT 1").bind(d.id).first();
  if (so) return json({ ok: false, erreur: "La soumission est déjà acceptée : le prix ne peut plus changer." }, 409);
  let calc; try { calc = lignesProjet(catalogue, d.donnees, { ajustements: lignes, fige: d.fige }); } catch (e) { return erreur(e); }
  if (calc.total <= 0) return json({ ok: false, erreur: "Le total après ajustements doit être positif." }, 400);
  await env.DB.prepare("INSERT INTO ajustements (demande, lignes, maj) VALUES (?1, ?2, ?3) ON CONFLICT(demande) DO UPDATE SET lignes = excluded.lignes, maj = excluded.maj")
    .bind(d.id, JSON.stringify(lignes), new Date().toISOString()).run();
  return json({ ok: true, ajustements: lignes, total: calc.total });
}

/* ------------------------------------------------------------------ soumission en ligne */
/** Soumission en ligne de la demande : la dernière encore valide (ou acceptée), sinon une nouvelle. */
async function assurerSoumission(env, d) {
  const maintenant = new Date();
  const ex = await env.DB.prepare("SELECT jeton, cree, expire, statut, accepte_le FROM soumissions WHERE demande = ?1 ORDER BY cree DESC LIMIT 1").bind(d.id).first();
  let so = ex && (ex.statut === "acceptee" || new Date(ex.expire) > maintenant) ? ex : null;
  if (!so) {
    so = { jeton: nouveauJeton(), cree: maintenant.toISOString(), expire: new Date(+maintenant + VALIDITE_JOURS * 864e5).toISOString(), statut: "envoyee", accepte_le: null };
    await env.DB.prepare("INSERT INTO soumissions (jeton, demande, cree, expire, statut) VALUES (?1, ?2, ?3, ?4, 'envoyee')").bind(so.jeton, d.id, so.cree, so.expire).run();
    await fgEmettre(env, catalogue, d, so);              // ses prix sont figés, garantis jusqu'à son échéance (figer.js)
    if (d.statut === "nouvelle" || d.statut === "maquette" || d.statut === "etude") await env.DB.prepare("UPDATE demandes SET statut = ?1 WHERE id = ?2").bind("soumission", d.id).run();
  }
  return so;
}
/** Projet de site (pas seulement une marque) : il a un questionnaire de démarrage. Un site actuel déménagé tel quel (ou à l'étude) n'en a pas. */
const projetSite = d => !!(d && d.donnees && d.donnees.depart && d.donnees.depart !== "marque" && !["demenager", "etude"].includes(modeExistant(d.donnees)));
/** Logo express ou Image de marque commandés seuls : questionnaire de marque (depart.js › pageMarque), fiches de production, fichiers par lien privé. */
const projetMarque = d => !!(d && marqueAProduire(catalogue, d.donnees));
/** Site actuel déménagé tel quel (« J'ai déjà un site », payé comptant) : fiche de production, pas de questionnaire. */
const projetDemenage = d => !!(d && d.donnees && modeExistant(d.donnees) === "demenager");
/** Note de la facture Stripe : où aller après le paiement (kit à télécharger, questionnaire de démarrage ou de marque). */
async function lienKit(env, d, origine) {
  if (!avecKit(d) && !projetSite(d) && !projetMarque(d)) return "";
  const so = await env.DB.prepare("SELECT jeton FROM soumissions WHERE demande = ?1 ORDER BY cree DESC LIMIT 1").bind(d.id).first();
  if (!so) return "";
  const u = origine + "/s/" + so.jeton;
  return [avecKit(d) ? "téléchargez votre Trousse de marque ici : " + u + "/kit" : "", projetSite(d) ? "remplissez le questionnaire de démarrage de votre site ici : " + u + "/depart" : "",
    projetMarque(d) ? "remplissez le questionnaire de marque ici : " + u + "/depart" : ""].filter(Boolean).join(" ; ");
}

async function adminSoumission(req, env) {
  if (!(await autorise(req, env))) return refuse();
  const b = await corpsJson(req);
  if (!b || typeof b.id !== "string") return json({ ok: false, erreur: "Demande invalide." }, 400);
  await assurerTables(env);
  const d = await lireDemande(env, b.id);
  if (!d) return json({ ok: false, erreur: "Demande introuvable." }, 404);
  try { if (!chiffrer(catalogue, d).lignes.length) return json({ ok: false, erreur: "Aucun article à soumettre pour cette demande." }, 400); } catch (e) { return erreur(e); }
  const so = await assurerSoumission(env, d), url = new URL(req.url).origin + "/s/" + so.jeton;
  const envoi = b.envoyer === true ? await paEnvoyerSoumission(env, d, url, so, OUTILS_PA) : {};   // « Envoyer la soumission » : le lien part au client par courriel
  return json({ ok: true, url, ...envoi, soumission: { cree: so.cree, expire: so.expire, statut: so.statut, accepte_le: so.accepte_le } });
}

/** Le kit est livrable si la demande comprend la Trousse de marque et qu'un premier paiement (dépôt ou complet) est reçu. */
const avecKit = d => !!(d && d.donnees && d.donnees.marque && d.donnees.marque.forfait === "kit" && d.donnees.marque.design && typeof d.donnees.marque.design === "object");
const kitPaye = fs => fs.some(f => (f.type === "depot" || f.type === "complet") && f.statut === "paid");

const ENTETES_PAGE = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" };
/**
 * Page /admin : la clé ADMIN_KEY y est gardée (sessionStorage, ou localStorage avec « Se souvenir »). CSP stricte : seuls les
 * scripts de la page s'exécutent (empreintes SHA-256 calculées une fois par isolat ; aucun script injecté, aucun lien javascript:,
 * aucun envoi ailleurs qu'au serveur lui-même). La page reste une constante (typoHtml ne touche jamais le contenu des <script>).
 */
let CSP_ADMIN = null;
async function pageAdmin() {
  if (!CSP_ADMIN) {
    const sources = [];
    for (const m of PAGE_ADMIN.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(m[1])));
      sources.push("'sha256-" + btoa(String.fromCharCode(...d)) + "'");
    }
    CSP_ADMIN = `default-src 'none'; script-src ${sources.join(" ")}; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; ` +
      "img-src 'self' data:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
  }
  return new Response(PAGE_ADMIN, { headers: { ...ENTETES_PAGE, "Content-Security-Policy": CSP_ADMIN } });
}
/**
 * En-têtes de sécurité par défaut, ajoutés à toute réponse qui ne les a pas déjà (fetch, plus bas) : nosniff, HSTS, aucun référent
 * (les liens privés /s/, /m/, /p/, /r/ portent un jeton), et pas d'intégration dans un cadre pour une page HTML qui ne le règle
 * pas elle-même (la page de réservation /r/ le règle par sa CSP frame-ancestors : elle reste intégrable dans le site du client).
 */
function entetesSurete(h) {
  if (!h.has("X-Content-Type-Options")) h.set("X-Content-Type-Options", "nosniff");
  if (!h.has("Strict-Transport-Security")) h.set("Strict-Transport-Security", "max-age=31536000");
  if (!h.has("Referrer-Policy")) h.set("Referrer-Policy", "no-referrer");
  if (/^text\/html/i.test(h.get("Content-Type") || "") && !h.has("X-Frame-Options") && !/frame-ancestors/i.test(h.get("Content-Security-Policy") || "")) h.set("X-Frame-Options", "DENY");
}
const pageHtml = (html, status = 200) => new Response(html, { status, headers: ENTETES_PAGE });
/** Page de la Trousse (/s/<jeton>/kit, /kit/exemple) : même origine que /admin, donc sa propre CSP stricte (kitpage.js › cspKit). */
const pageKitRep = async html => new Response(html, { headers: { ...ENTETES_PAGE, "Content-Security-Policy": await cspKit() } });

async function kitClient(req, env, jeton) {
  const introuvable = () => pageHtml(pageMessage("Trousse introuvable", "Ce lien n'est pas valide."), 404);
  if (!jetonValide(jeton)) return introuvable();
  await assurerTables(env);
  const so = await env.DB.prepare("SELECT jeton, demande, cree, expire, statut, accepte_le FROM soumissions WHERE jeton = ?1").bind(jeton).first();
  const d = so && await lireDemande(env, so.demande);
  if (!d || !avecKit(d)) return introuvable();
  const fs = await facturesDe(env, d.id);
  return pageKitRep(pageKit(catalogue, d.donnees.marque.design, { attente: !kitPaye(fs), nomClient: d.entreprise }));
}

/* ------------------------------------------------------------------ questionnaire de démarrage */
const enFile = (env, chemin, contenuB64, message) => env.DB.prepare(SQL_SORTIE).bind(chemin, contenuB64, message, new Date().toISOString()).run();
async function fileCommande(env, d, origine) {
  let calcul = null; try { calcul = lignesProjet(catalogue, d.donnees, { ajustements: d.ajustements || [], fige: d.fige }); } catch { /* calcul indisponible */ }
  const so = await env.DB.prepare("SELECT jeton FROM soumissions WHERE demande = ?1 ORDER BY cree DESC LIMIT 1").bind(d.id).first();
  const sa = paSiteActuel(catalogue, d.donnees);
  // L'adresse d'affaires (facture, taxes) ne sert pas à la production : elle reste avec la demande, pas dans le dépôt de production.
  const fiche = { id: d.id, recu: d.recu, entreprise: d.entreprise, nom: d.nom, contact: d.contact, region: d.region, projet: (({ adresse_affaires, ...p }) => p)(d.donnees || {}), calcul, prix_figes: fgResume(d.fige),
    factures: await facturesDe(env, d.id), questionnaire: so && (projetSite(d) || projetMarque(d)) ? origine + "/s/" + so.jeton + "/depart" : null, ecrit: new Date().toISOString(),
    ...((fm => fm ? { marque: { forfait: fm.id, nom: fm.nom, propositions: fm.propositions, corrections: fm.corrections, delai_propositions: fm.delai, delai_final: fm.delai_final,
      formats: fm.formats || [], promis_au_client: livraisonMarque(fm, { site: projetSite(d) }), creation: (d.donnees.marque || {}).design || null,
      livraison: `Fichiers dans clients/${d.id}/livraison/, puis le retour marque_livree (README de lms-production) : le client les télécharge sur sa page de suivi.` } } : null)(forfaitMarque(catalogue, d.donnees, true)) || {}),
    ...(sa ? { site_actuel: sa } : {}),
    ...((mo => mo ? { modele: mo } : {})(optionsModele(catalogue, d.donnees))),     // options du modèle gardées et retirées : produire sans les sections retirées
    ...((gi => gi ? { gamme: gi } : {})(inclusGamme(catalogue, d.donnees))),        // comprises dans la gamme (Haut de gamme) : gardées, ou retirées (à ne pas produire)
    alertes: alertesCommande(catalogue, d.donnees, d.region),                        // à vérifier avant de produire (mise en ligne corrigée, site hébergé ailleurs, client hors Québec…)
    // grille 3 sans forfait annuel : jamais de mise en ligne ; remise des fichiers après l'approbation et le solde (retours.js › rtRemise)
    ...(remiseDesFichiers(catalogue, d.donnees) ? { remise_des_fichiers: { promis_au_client: (catalogue.forfaits.find(f => f.periode === "annee") || {}).sans || "",
      ne_fonctionnera_pas_ailleurs: fonctionsServeur(catalogue, d.donnees),
      consigne: `Sans forfait annuel : rien ne se met en ligne, aucun domaine, aucune statistique. Produire le site et son aperçu comme d'habitude (pages légales complètes). Après l'approbation et le solde, clients/${d.id}/remise.json arrive (jamais mise_en_ligne.json) : archive du site dans clients/${d.id}/remise/ (outils/mise_en_ligne.py --remise), puis le retour fichiers_remis (README de lms-production) : le serveur la met sur la page de suivi du client, lui envoie le courriel de remise et démarre ses forfaits mensuels.` } } : {}),
    ...(projetMarque(d) ? { a_faire: [
      "Attendre clients/" + d.id + "/questionnaire.json : le questionnaire de marque, que le client remplit juste après le paiement (lien dans « questionnaire »). Le délai promis court à partir de sa réception.",
      "Ensuite, suivre sa « consigne » : propositions, corrections et fichiers finaux, livrés par le retour marque_livree (README de lms-production ; jamais de route /admin)."
    ] } : {}),
    ...(sa && sa.mode === "demenager" ? { a_faire: [
      `Écrire au client (${d.contact}) pour l'accès au domaine ${sa.domaine || ""} (code de transfert ou accès au registraire) et aux fichiers du site.`,
      `Vérifier que le site (${sa.url}) est fait de fichiers statiques. Sinon : avant tout travail, proposer de le refaire sur un modèle (Migration) ou rembourser en entier (conditions, art. 14).`,
      "Copier le site tel quel, l'installer sur l'hébergement LMS (HTTPS), puis brancher le domaine.",
      // Pas de questionnaire, donc pas de fiche du site : ni le serveur ni la production ne la créent ; Simon, dans /admin (PROCEDURES de lms-sites, 0.7 et 1.12).
      `Fiche du site : elle n'existe pas encore (pas de questionnaire) et la production ne la crée pas. C'est Simon qui la crée, dans /admin › Sites (PROCEDURES.md de lms-sites, 0.7 et 1.12), avec l'identifiant exact « ${idSiteDe(d.id)} » : ` +
        JSON.stringify({ id: idSiteDe(d.id), nom: d.entreprise, domaines: [sa.domaine || "<domaine du site actuel>"], courriel: /@/.test(d.contact || "") ? d.contact : "<courriel qui reçoit les messages du formulaire>" }) +
        ` (courriel : celui qui reçoit les messages du formulaire, à confirmer avec le client). L'écrire sous « À faire dans /admin / par Simon » : le formulaire rebranché (https://api.lmsdigital.ca/f/${idSiteDe(d.id)}) et la surveillance l'utilisent, et le retour mise_en_ligne_faite est refusé sans elle.`,
      "Loi 25 (toute mise en ligne, Express comprise) : si le site a un formulaire ou recueille des renseignements, demander au client son responsable des renseignements personnels (nom, titre, courriel), puis ajouter la politique de confidentialité de base et l'avis sous chaque formulaire (annexe A.1 de lms-sites). Rien d'autre ne change.",
      "À la mise en ligne : écrire le retour mise_en_ligne_faite (url, domaine, domaine_expire_le) dans lms-production/retours/ : le serveur démarre le forfait annuel et les forfaits mensuels et inscrit l'échéance du domaine (README de lms-production ; jamais de route /admin)."
    ] } : {}) };
  await enFile(env, cheminClient(d.id) + "/commande.json", texteBase64(JSON.stringify(fiche, null, 2)), "Commande payée · " + d.id);
}
async function departClient(req, env, ctx, jeton, action) {
  const introuvable = () => pageHtml(pageMessage("Questionnaire introuvable", "Ce lien n'est pas valide."), 404);
  if (!jetonValide(jeton)) return introuvable();
  await assurerTables(env);
  const so = await env.DB.prepare("SELECT jeton, demande, statut FROM soumissions WHERE jeton = ?1").bind(jeton).first();
  const d = so && await lireDemande(env, so.demande);
  // Site : questionnaire de démarrage. Logo express ou Image de marque commandés seuls : questionnaire de marque (même route, même brouillon,
  // mêmes fichiers, même file de production ; depart.js › pageMarque, validerMarque, ficheMarque).
  const fm = d && projetMarque(d) ? forfaitMarque(catalogue, d.donnees, true) : null;
  if (!d || !(projetSite(d) || fm)) return introuvable();
  const fs = await facturesDe(env, d.id);
  if (!kitPaye(fs)) return req.method === "GET"
    ? pageHtml(fm ? pageMessage("Questionnaire de marque", "Le questionnaire sera disponible ici dès que votre paiement est reçu. Si vous venez de payer, rechargez la page dans une minute.")
      : pageMessage("Questionnaire de démarrage", "Le questionnaire sera disponible ici dès que votre dépôt est payé. Si vous venez de payer, rechargez la page dans une minute."))
    : json({ ok: false, erreur: fm ? "Le questionnaire s'ouvre après le paiement." : "Le questionnaire s'ouvre après le dépôt." }, 403);
  const base = cheminClient(d.id);
  const listeFichiers = async () => (await env.DB.prepare("SELECT id, role, nom, type, taille, chemin, cree, parties FROM fichiers WHERE demande = ?1 ORDER BY cree").bind(d.id).all()).results || [];
  if (req.method === "GET" && !action) {
    const dep = await env.DB.prepare("SELECT donnees, soumis FROM departs WHERE demande = ?1").bind(d.id).first();
    const x = dep ? { donnees: JSON.parse(dep.donnees), soumis: dep.soumis } : null;
    return pageHtml(fm ? pageMarque(catalogue, d, jeton, x, await listeFichiers()) : pageDepart(catalogue, d, jeton, x, await listeFichiers(), await accPourDepart(env, d, catalogue)));
  }
  if (req.method !== "POST") return json({ ok: false, erreur: "Méthode non permise." }, 405);
  if (action === "fichier") {
    const u = new URL(req.url), role = u.searchParams.get("role") === "logo" ? "logo" : "photo", type = (req.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (!TYPES_IMAGES[type] || (type === "image/svg+xml" && role !== "logo")) return json({ ok: false, erreur: "Format accepté : JPG, PNG, WebP (et SVG pour le logo)." }, 415);
    const octets = new Uint8Array(await req.arrayBuffer());
    if (!octets.length || octets.length > MAX_OCTETS_FICHIER) return json({ ok: false, erreur: "Fichier trop lourd (2,5 Mo au plus après réduction)." }, 413);
    if (!typeReel(octets, type)) return json({ ok: false, erreur: "Ce fichier n'est pas une image valide." }, 415);
    if (type === "image/svg+xml" && octets.length > MAX_OCTETS_SVG) return json({ ok: false, erreur: "Logo SVG trop lourd (1 Mo au plus). Envoyez-le en PNG." }, 413);
    if (type === "image/svg+xml" && svgActif(octets)) return json({ ok: false, erreur: "Ce logo SVG contient du code ou des liens externes. Exportez-le de nouveau en SVG simple (sans script), ou envoyez-le en PNG." }, 415);
    const fsx = await listeFichiers(), photos = fsx.filter(f => f.role === "photo"), max = fm ? MAX_IMAGES_MARQUE : MAX_PHOTOS;
    if (role === "photo" && photos.length >= max) return json({ ok: false, erreur: `${max} ${fm ? "images" : "photos"} au plus. Retirez-en une pour en ajouter une autre.` }, 409);
    const nomOrig = (u.searchParams.get("nom") || "photo").slice(0, 80);
    const nom = role === "logo" ? "logo." + TYPES_IMAGES[type] : nomFichier(nomOrig, type, photos.length + 1 + fsx.filter(f => f.role === "retire").length);
    const chemin = base + (role === "logo" ? "/" : "/photos/") + nom;
    // Encodé une seule fois ; au-dessus de PARTIE_OCTETS, en parties « nom.partie-N » : une ligne D1 ne dépasse jamais 2 Mo. Tout ou rien (lot D1).
    const morceaux = morceauxBase64(octets), chemins = cheminsParties(chemin, morceaux.length), etiquette = (role === "logo" ? "Logo" : "Photo") + " · " + d.id;
    const id = nouveauJeton().slice(0, 16), quand = new Date().toISOString(), q = [];
    if (role === "logo") for (const l of fsx.filter(f => f.role === "logo")) q.push(env.DB.prepare("DELETE FROM fichiers WHERE id = ?1").bind(l.id), ...retraitsSortie(env, l));
    q.push(env.DB.prepare("INSERT INTO fichiers (id, demande, role, nom, type, taille, chemin, cree, parties) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)").bind(id, d.id, role, nom, type, octets.length, chemin, quand, morceaux.length));
    morceaux.forEach((b64, k) => q.push(env.DB.prepare(SQL_SORTIE).bind(chemins[k], b64, etiquette + (morceaux.length > 1 ? ` (partie ${k + 1} sur ${morceaux.length})` : ""), quand)));
    await env.DB.batch(q);
    return json({ ok: true, id, nom });
  }
  const b = await corpsJson(req);
  if (action === "retirer") {
    const f = b && typeof b.id === "string" && (await listeFichiers()).find(x => x.id === b.id);
    if (!f) return json({ ok: false, erreur: "Photo introuvable." }, 404);
    await env.DB.batch([env.DB.prepare("UPDATE fichiers SET role = 'retire' WHERE id = ?1").bind(f.id), ...retraitsSortie(env, f)]);
    return json({ ok: true });
  }
  if (!b) return json({ ok: false, erreur: "Questionnaire invalide." }, 400);
  if (JSON.stringify(b).length > 60000) return json({ ok: false, erreur: "Questionnaire trop long." }, 413);
  // la commande dit si « Écrivez-les pour moi » est permis, et les questions du modèle ; marque : les questions du forfait
  const { donnees, erreur: er } = fm ? validerMarque(b.donnees, fm) : validerDepart(b.donnees, d);
  if (er) return json({ ok: false, erreur: er }, 400);
  const fsx = await listeFichiers(), photos = fsx.filter(f => f.role === "photo");
  if (b.final) { const m = fm ? manquantsMarque(donnees, fm) : manquants(donnees, photos.length, d); if (m.length) return json({ ok: false, erreur: "Il manque : " + m.join(", ") + ".", manquants: m }, 400); }
  const quand = new Date().toISOString();
  await env.DB.prepare("INSERT INTO departs (demande, donnees, cree, maj, soumis) VALUES (?1, ?2, ?3, ?3, ?4) ON CONFLICT(demande) DO UPDATE SET donnees = excluded.donnees, maj = excluded.maj, soumis = COALESCE(excluded.soumis, departs.soumis)")
    .bind(d.id, JSON.stringify(donnees), quand, b.final ? quand : null).run();
  if (b.final && fm) {
    // Questionnaire de marque : la fiche part à la production (ce qu'il faut livrer, échéance des propositions) ; LMS est avisée.
    const fiche = ficheMarque(catalogue, d, donnees, fsx, quand);
    if (fiche.fichiers.some(f => f.parties)) fiche.consigne_fichiers = CONSIGNE_PARTIES;
    await enFile(env, base + "/questionnaire.json", texteBase64(JSON.stringify(fiche, null, 2)), "Questionnaire de marque · " + d.id);
    ctx.waitUntil(envoyerCourriel(env, { priorite: "bas", a: env.NOTIFIER || courriels.expediteur.adresse, nom: "LMS Digital", objet: `Questionnaire de marque reçu · ${d.id} · ${d.entreprise}`,
      corps: `${d.nom} (${d.entreprise}) a envoyé son questionnaire de marque (${fm.nom}) : ${photos.length} image(s)${fsx.some(f => f.role === "logo") ? " et son logo actuel" : ""}.\nPropositions promises au client : ${fm.delai}, au plus tard le ${fiche.echeance_propositions || "—"}. Tout est dans la file de production.` }).catch(() => {}));
  } else if (b.final) {
    const leg = donnees.legendes || {}, qm = questionsModeleFiche(d.donnees, donnees.modele), vf = venteFiche(venteDe(d), donnees.vente);
    const fiche = { demande: d.id, entreprise: d.entreprise, soumis: quand, questionnaire: donnees, ...(qm ? { questions_modele: qm } : {}), ...(vf ? { vente: vf } : {}), consigne: CONSIGNE_QUESTIONNAIRE,
      fichiers: fsx.filter(f => f.role !== "retire").map(f => ({ role: f.role, nom: f.nom, chemin: f.chemin, type: f.type, taille: f.taille,
      ...(f.role === "photo" && leg[f.id] ? { legende: leg[f.id] } : {}),
      ...(Number(f.parties) > 1 ? { parties: cheminsParties(f.chemin, Number(f.parties)) } : {}) })) };
    if (fiche.fichiers.some(f => f.parties)) fiche.consigne_fichiers = CONSIGNE_PARTIES;
    // Logo express ou Image de marque avec le site : ce qu'il faut livrer et l'échéance des propositions (délai du forfait après ce questionnaire)
    { const fmS = forfaitMarque(catalogue, d.donnees, true), n = fmS ? joursDe(fmS.delai) : null;
      if (fmS) fiche.marque = { forfait: fmS.id, nom: fmS.nom, propositions: fmS.propositions, corrections: fmS.corrections, formats: fmS.formats || [], promis_au_client: livraisonMarque(fmS, { site: true }),
        echeance_propositions: n ? joursOuvrables(quand, n) : null, creation: (d.donnees.marque || {}).design || null,
        consigne: "Le logo se fait à partir de « creation » et des réponses du questionnaire (slogan, couleurs_logo, aime, logo actuel) ; propositions, corrections et fichiers finaux livrés par le retour marque_livree (fichiers dans clients/" + d.id + "/livraison/), à part de l'aperçu du site." }; }
    // Formulaire de contact du futur site : la fiche se crée toute seule (domaine choisi, courriel qui reçoit les messages).
    // Sans domaine (pas encore choisi, ou mal écrit) : la fiche se crée quand même (identifiant, formulaire, aperçu), sans domaine ; un domaine
    // déjà inscrit (par /admin, ou un questionnaire précédent) n'est jamais effacé par un renvoi sans domaine.
    // Adresse du questionnaire (complète, avec le code postal) : adresse postale du commerce au bas des courriels envoyés à ses clients (LCAP).
    const { site, ecartes } = validerSite({ id: idSiteDe(d.id), nom: donnees.nom_affiche || d.entreprise, domaines: [donnees.domaine_existant || donnees.domaine_choisi || (d.donnees && d.donnees.domaine) || ""].filter(Boolean), courriel: donnees.courriel_formulaire,
      adresse: adressePostaleValide(donnees.adresse) ? donnees.adresse : "" }, { domaineFacultatif: true });
    let doms = site ? site.domaines : [];
    if (site) {
      const x = await env.DB.prepare("INSERT INTO sites (id, nom, domaines, courriel, actif, cree, maj, adresse) VALUES (?1, ?2, ?3, ?4, 1, ?5, ?5, ?6) ON CONFLICT(id) DO UPDATE SET nom = excluded.nom, domaines = CASE WHEN excluded.domaines = '[]' THEN sites.domaines ELSE excluded.domaines END, courriel = excluded.courriel, maj = excluded.maj, adresse = COALESCE(excluded.adresse, sites.adresse) RETURNING domaines")
        .bind(site.id, site.nom, JSON.stringify(site.domaines), site.courriel, quand, site.adresse).first();
      try { const l = JSON.parse((x && x.domaines) || "[]"); if (Array.isArray(l)) doms = l; } catch { /* fiche illisible : les domaines du questionnaire */ }
    }
    // Aperçu promis : délai de la gamme (catalogue) à partir de la réception du questionnaire (conditions, art. 4), comme echeance_propositions
    // d'une marque : jours ouvrables sans les fériés du Québec (depart.js › echeanceDelai, joursOuvrables).
    const gam = (catalogue.gammes || []).find(g => g.id === (d.donnees && d.donnees.gamme)), echA = gam ? echeanceDelai(quand, gam.delai) : null;
    fiche.site = site ? { id: site.id, formulaire: "https://api.lmsdigital.ca/f/" + site.id, apercu: APERCU + "/" + site.id + "/", domaines: doms,
      delai_apercu: gam ? gam.delai : null, echeance_apercu: echA,
      ...(doms.length ? {} : { sans_domaine: "Aucun domaine dans le questionnaire" + (ecartes ? ` (écrit : « ${ecartes.join(" », « ").slice(0, 120)} », invalide)` : "") + " : la fiche du site existe quand même (formulaire de contact et aperçu). Demander le domaine au client ; Simon l'ajoute dans /admin › Sites avant la mise en ligne (0.7)." }) } : null;
    await enFile(env, base + "/questionnaire.json", texteBase64(JSON.stringify(fiche, null, 2)), "Questionnaire de démarrage · " + d.id);
    const mq = fiche.marque;
    ctx.waitUntil(envoyerCourriel(env, { priorite: "bas", a: env.NOTIFIER || courriels.expediteur.adresse, nom: "LMS Digital", objet: `Questionnaire reçu · ${d.id} · ${d.entreprise}`,
      corps: [`${d.nom} (${d.entreprise}) a envoyé son questionnaire de démarrage : ${photos.length} photo(s)${fsx.some(f => f.role === "logo") ? " et un logo" : ""}.`,
        echA ? `Aperçu promis au client : ${gam.nom}, ${gam.delai} après ce questionnaire, au plus tard le ${echA} (jours fériés du Québec retirés).` : "",
        mq ? `Marque : ${mq.nom}. Propositions promises au client : ${(forfaitMarque(catalogue, d.donnees, true) || {}).delai || "—"} après ce questionnaire, au plus tard le ${mq.echeance_propositions || "—"} (jours fériés du Québec retirés).` : "",
        fiche.site && !doms.length ? "Aucun domaine valide dans le questionnaire : la fiche du site est créée sans domaine (formulaire et aperçu prêts) ; à ajouter dans /admin › Sites avant la mise en ligne." : "",
        "La production peut commencer : tout est dans la file de production."].filter(Boolean).join("\n") }).catch(() => {}));
  }
  return json({ ok: true, final: !!b.final });
}

async function soumissionPublique(req, env, ctx, jeton) {
  const introuvable = () => pageHtml(pageMessage("Soumission introuvable", "Ce lien n'est pas valide ou la soumission n'existe plus."), 404);
  if (!jetonValide(jeton)) return introuvable();
  await assurerTables(env);
  const so = await env.DB.prepare("SELECT jeton, demande, cree, expire, statut, accepte_le FROM soumissions WHERE jeton = ?1").bind(jeton).first();
  if (!so) return introuvable();
  const d = await lireDemande(env, so.demande);
  if (!d) return introuvable();
  fgSoumission(d, so);                                   // les prix figés de cette soumission (figer.js)
  let c; try { c = chiffrer(catalogue, d); } catch (e) { return pageHtml(pageMessage("Soumission indisponible", "Nous corrigeons un détail de votre soumission. Écrivez-nous et nous vous la renvoyons."), 500); }
  const fs = await facturesDe(env, d.id);
  let f = fs.find(x => x.type === c.type && x.statut !== "void") || null;
  const kit = avecKit(d) && kitPaye(fs) ? new URL(req.url).origin + "/s/" + jeton + "/kit" : "";
  const depart = (projetSite(d) || projetMarque(d)) && kitPaye(fs) ? new URL(req.url).origin + "/s/" + jeton + "/depart" : "";
  const dep = depart ? await env.DB.prepare("SELECT soumis FROM departs WHERE demande = ?1").bind(d.id).first() : null;
  const etat = { paye: kitPaye(fs), termine: !!(dep && dep.soumis), solde: fs.find(x => x.type === "solde" && x.statut !== "void") || null };
  // Marque : la page de suivi (propositions, puis fichiers à télécharger : retours.js) une fois le questionnaire de marque reçu.
  const suivi = projetMarque(d) && etat.termine ? new URL(req.url).origin + "/s/" + jeton + "/suivi" : "";
  if (req.method !== "POST") return pageHtml(pageSoumission(catalogue, d, so, { f, env, kit, depart, suivi, ...etat }));

  const acceptee = so.statut === "acceptee";
  if (!acceptee && new Date(so.expire) < new Date()) return pageHtml(pageSoumission(catalogue, d, so, { f, env }));
  const form = await req.formData().catch(() => null);
  // Adresse d'affaires (ARC, mémorandum 3-3-6 : lieu de fourniture d'un service) : demandée avec l'acceptation, ou avant la première
  // facture d'une soumission acceptée sans elle. Sa province décide des taxes ; si elles changent, le nouveau montant est montré
  // et le client confirme (champ « taxes ») avant toute acceptation ou facture : jamais de changement silencieux.
  let adr = null, region = d.region, avant = null;
  if (!acceptee || (!f && env.STRIPE_KEY && !adrDe(d))) {
    const v = adrValider(form || {}), coche = !!form && form.get("accepte") === "1";
    const refaire = (o, statut = 400) => pageHtml(pageSoumission(catalogue, o.dx || d, so, { f, env, saisie: v.saisie, coche, haut: true, ...o }), statut);
    if (!acceptee && !coche) return refaire({ erreurs: v.erreurs, erreur: "Cochez la case pour accepter la soumission et les conditions" + (v.erreurs ? ", et vérifiez l'adresse de votre entreprise." : ".") });
    if (v.erreurs) return refaire({ erreurs: v.erreurs, erreur: "Vérifiez l'adresse de votre entreprise : elle paraît sur votre facture." });
    adr = v.adresse; region = adrRegion(adr.province, d.region);
    if (region !== d.region && form.get("taxes") !== region)
      return refaire({ dx: { ...d, region, donnees: { ...d.donnees, adresse_affaires: adr } }, changement: { de: d.region, avant: c } }, 200);
  }
  const quand = new Date().toISOString();
  if (adr) {
    // Gardée avec la demande (même conservation, même exportation, même destruction) ; la province de la demande suit l'adresse.
    const a = { ...adr, recueillie_le: quand, ...(region !== d.region ? { region_choisie: d.region } : {}) };
    await env.DB.prepare(SQL_ADRESSE).bind(region, JSON.stringify(a), d.id).run();
    if (region !== d.region) { avant = d.region; d.region = region; await fgRegion(env, catalogue, d, region); c = chiffrer(catalogue, d); }
    d.donnees = { ...d.donnees, adresse_affaires: a, region };              // projet.region suit la province des taxes (SQL_ADRESSE)
  }
  if (!acceptee) {
    const ipHash = await hacher(req.headers.get("CF-Connecting-IP") || "inconnue", env.SEL_IP);
    await env.DB.prepare("UPDATE soumissions SET statut = 'acceptee', accepte_le = ?1, accepte_ip = ?2 WHERE jeton = ?3 AND statut != 'acceptee'").bind(quand, ipHash, jeton).run();
    await fgEngager(env, catalogue, d, { so, quand });     // acceptée : ses prix valent jusqu'à la livraison (figer.js)
    so.statut = "acceptee"; so.accepte_le = quand;
  }
  if (!acceptee || adr) {
    const a = adrDe(d), ailleurs = a && a.province !== "QC" && a.province !== "ON";
    ctx.waitUntil(envoyerCourriel(env, {
      a: env.NOTIFIER || courriels.expediteur.adresse, nom: "LMS Digital", priorite: "bas",
      objet: `${acceptee ? "Adresse d'affaires reçue" : "Soumission acceptée"} · ${d.id} · ${d.entreprise}`,
      corps: [acceptee ? `${d.nom} (${d.entreprise}) a donné l'adresse de son entreprise avant de payer (demande ${d.id}).` : `${d.nom} (${d.entreprise}) a accepté la soumission de la demande ${d.id}.`,
        a ? `Adresse d'affaires : ${adrTexte(a)}` : "",
        avant ? `Taxes : ${d.region === "ON" ? "TVH (Ontario)" : "TPS et TVQ (Québec)"}, selon l'adresse ; province choisie au départ : ${avant === "ON" ? "Ontario" : "Québec"}. Le client a vu et confirmé le nouveau montant.` : "",
        ailleurs ? `À vérifier : adresse hors Québec et Ontario (${ADR_NOMS[a.province] || a.province}). Taxes de la province choisie au départ (${d.region === "ON" ? "TVH, Ontario" : "TPS et TVQ, Québec"}), comme avant : à valider avec le comptable avant d'encaisser.` : "",
        // les montants des factures (stripe.js › facturesCents) : dépôt + solde = total du contrat, au cent près
        `Total : ${argent(c.total / 100)} taxes incluses.`, `Premier paiement demandé : ${argent(c.premier / 100)}.`, c.type === "depot" ? `Solde, à l'approbation du site : ${argent(c.reste / 100)}.` : ""].filter(Boolean).join("\n")
    }).catch(() => {}));
  }
  if (!f && env.STRIPE_KEY) {
    try {
      const r = await facturer(env, catalogue, d, c.type, { client: (fs.find(x => x.client) || {}).client, note: await lienKit(env, d, new URL(req.url).origin) });
      const fa = r.facture;
      await enregistrerFacture(env, { id: fa.id, demande: d.id, type: c.type, statut: fa.status || "open", montant: (fa.total ?? 0) / 100, url: fa.hosted_invoice_url, numero: fa.number, client: r.client });
      f = { url: fa.hosted_invoice_url, statut: fa.status || "open" };
    } catch (e) { console.log("Facture à l'acceptation de la soumission :", e && e.message); }
  }
  if (f && f.url && f.statut !== "paid") return Response.redirect(f.url, 303);
  return pageHtml(pageSoumission(catalogue, d, so, { f, env }));
}

const STATUT_FACTURE = { "invoice.finalized": "open", "invoice.sent": "open", "invoice.paid": "paid", "invoice.payment_failed": "echec", "invoice.voided": "void", "invoice.marked_uncollectible": "uncollectible" };
const MAX_OCTETS_WEBHOOK = 1024 * 1024;   // événement Stripe : quelques dizaines de ko d'habitude
async function webhook(req, env, ctx) {
  const corps = await fiLireBorne(req, MAX_OCTETS_WEBHOOK);
  if (corps === null) return json({ ok: false, erreur: "Événement trop volumineux." }, 413);
  if (!(await verifierSignature(env.STRIPE_WEBHOOK_SECRET, req.headers.get("Stripe-Signature"), corps))) return json({ ok: false, erreur: "Signature invalide." }, 400);
  let ev; try { ev = JSON.parse(corps); } catch { return json({ ok: false, erreur: "JSON invalide." }, 400); }
  if (!ev || typeof ev !== "object") return json({ ok: false, erreur: "JSON invalide." }, 400);
  const o = (ev.data && ev.data.object) || {};
  const utile = !!STATUT_FACTURE[ev.type] || (typeof ev.type === "string" && ev.type.startsWith("customer.subscription.") && !!(o.metadata && o.metadata.demande));
  if (!utile) return json({ ok: true });                // événement qui ne nous sert pas : rien à faire ni à noter
  await assurerTables(env);
  // Une seule fois par événement (fiabilite.js, fiUneFois) : un double de Stripe ne renvoie ni le « Merci » ni commande.json.
  let x;
  try { x = await fiUneFois(env, "lms", ev, () => traiterEvenement(req, env, ctx, ev, o)); }
  catch (e) { console.log("Webhook Stripe " + String(ev.id || "").slice(0, 80) + " :", e && e.message); return json({ ok: false, erreur: "Erreur temporaire : Stripe renverra l'événement." }, 500); }
  if (x.etat === "deja") return json({ ok: true, doublon: true });
  if (x.etat === "en_cours") return json({ ok: false, erreur: "Événement en cours de traitement : Stripe le renverra." }, 409, { "Retry-After": "60" });
  return json({ ok: true });
}
/** Effets d'un événement Stripe (facture, abonnement), une seule fois par événement (webhook). */
async function traiterEvenement(req, env, ctx, ev, o) {
  if (STATUT_FACTURE[ev.type]) {
    // Versions récentes de l'API : les métadonnées d'abonnement sont dans parent.subscription_details.
    const meta = o.metadata || {};
    const sub = (o.subscription_details && o.subscription_details.metadata) || (o.parent && o.parent.subscription_details && o.parent.subscription_details.metadata) || {};
    const demande = meta.demande || sub.demande;
    const type = meta.type || (sub.demande ? "mensuel" : "autre");
    if (demande) {
      const montant = (o.total ?? o.amount_due ?? 0) / 100;
      await enregistrerFacture(env, { id: o.id, demande, type, statut: STATUT_FACTURE[ev.type], montant, url: o.hosted_invoice_url, numero: o.number, client: o.customer, cree: o.created ? new Date(o.created * 1000).toISOString() : undefined });
      if (ev.type === "invoice.paid") {
        if (type === "depot" || type === "complet") {
          await env.DB.prepare("UPDATE demandes SET statut = ?1 WHERE id = ?2").bind("client", demande).run();
          await assurerTables(env);
          const dp = await lireDemande(env, demande), origine = new URL(req.url).origin;
          // Site (questionnaire), site actuel déménagé tel quel (accès) ou marque à produire (questionnaire de marque) : la fiche part à la production.
          if (dp && (projetDemenage(dp) || projetSite(dp) || projetMarque(dp))) await fileCommande(env, dp, origine);
          // Un seul courriel au client (parcours.js › paCourrielPaye) : merci, la suite (questionnaire, Trousse, accès, début du travail)
          // et l'exemplaire du contrat (LPC, art. 54.7) : soumission acceptée, taxes, annulation, version des conditions acceptée.
          const so = dp && await env.DB.prepare("SELECT jeton, cree, expire, statut, accepte_le FROM soumissions WHERE demande = ?1 ORDER BY cree DESC LIMIT 1").bind(demande).first();
          const m = dp && paCourrielPaye(catalogue, dp, so || null, { montant, numero: o.number || "", origine, site: projetSite(dp), demenage: projetDemenage(dp), kit: avecKit(dp), marque: projetMarque(dp) });
          if (m) ctx.waitUntil(envoyerCourriel(env, { priorite: "critique", a: dp.contact, nom: dp.nom, objet: m.objet, corps: m.corps + paPied(courriels, dp.id) }).catch(() => {}));
        }
        ctx.waitUntil(envoyerCourriel(env, {
          a: env.NOTIFIER || courriels.expediteur.adresse, nom: "LMS Digital", priorite: "bas",
          objet: `Paiement reçu · ${demande} · ${argent(montant)}`,
          corps: [`Paiement reçu pour la demande ${demande}.`, `Type : ${type}`, `Montant : ${argent(montant)} (taxes incluses)`, o.number ? `Facture : ${o.number}` : ""].filter(Boolean).join("\n")
        }).catch(() => {}));
      }
    }
  } else if (ev.type && ev.type.startsWith("customer.subscription.") && o.metadata && o.metadata.demande) {
    await enregistrerFacture(env, { id: o.id, demande: o.metadata.demande, type: "abonnement", statut: o.status || "active", client: o.customer });
    ctx.waitUntil(modifAbonnement(env, ev, { envoyerCourriel, origine: new URL(req.url).origin }).catch(e => console.log("Modifications (abonnement) :", e && e.message)));   // Tranquillité actif : lien des modifications
  }
}

/* ------------------------------------------------------------------ vérification automatique des branchements */
/** Dès qu'un jeton est collé : un courriel de confirmation (une fois, nouvel essai aux 6 h si échec),
 *  et chaque jour un fichier d'état dans le dépôt de production (preuve que la file fonctionne). */
async function verifierBranchements(env, maintenant = new Date()) {
  await assurerTables(env);
  const lire = async k => { const r = await env.DB.prepare("SELECT valeur FROM etat WHERE cle = ?1").bind(k).first(); return r ? r.valeur : null; };
  const ecrire = (k, v) => env.DB.prepare("INSERT INTO etat (cle, valeur) VALUES (?1, ?2) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur").bind(k, v).run();
  if (env.ZEPTO_TOKEN) {
    const v = JSON.parse((await lire("courriel_verif")) || "null");
    if (!v || (!v.ok && maintenant - new Date(v.date) > 6 * 3600e3)) {
      const r = await envoyerCourriel(env, { priorite: "bas", differer: false, a: env.NOTIFIER || courriels.expediteur.adresse, nom: "LMS Digital", objet: "Courriels automatiques activés · LMS Digital",
        corps: "Bonne nouvelle : les courriels automatiques de LMS Digital fonctionnent (ZeptoMail).\n\nÀ partir de maintenant, les clients reçoivent tout seuls leurs confirmations, le lien du questionnaire de démarrage après le dépôt, et les messages des formulaires de leurs sites.\n\n— Le serveur api.lmsdigital.ca" });
      if (r.plafond) console.log("Courriel de vérification : plafond du jour atteint, nouvel essai au prochain passage.");   // pas un échec de ZeptoMail
      else {
        await ecrire("courriel_verif", JSON.stringify({ date: maintenant.toISOString(), ok: !!r.ok, status: r.status || null, detail: r.detail || "" }));
        console.log("Courriel de vérification :", r.ok ? "envoyé" : "échec " + r.status + " " + (r.detail || ""));
      }
    }
  }
  if (env.GITHUB_TOKEN && env.GITHUB_DEPOT) {
    const cv = JSON.parse((await lire("courriel_verif")) || "null");
    const cle = maintenant.toISOString().slice(0, 10) + (cv ? "|" + (cv.ok ? "ok" : "echec") : "");
    if ((await lire("battement_production")) !== cle) {
      const { results } = await env.DB.prepare("SELECT COUNT(*) AS n, SUM(pousse) AS p FROM sortie").all();
      const x = (results || [])[0] || {};
      await enFile(env, "etat/serveur.json", texteBase64(JSON.stringify({ serveur: "api.lmsdigital.ca", verifie: maintenant.toISOString(), fichiers_pousses: x.p || 0, en_attente: (x.n || 0) - (x.p || 0), courriels: !!env.ZEPTO_TOKEN, courriel_verifie: cv, stripe: !!env.STRIPE_KEY }, null, 2)), "État quotidien du serveur");
      await ecrire("battement_production", cle);
    }
  }
}

/* ------------------------------------------------------------------ formulaires des sites clients */
async function contactSite(req, env, ctx, id) {
  if (!ID_SITE.test(id)) return json({ ok: false, erreur: "Formulaire introuvable." }, 404);
  await assurerTables(env);
  const site = await env.DB.prepare("SELECT id, nom, domaines, courriel, actif FROM sites WHERE id = ?1 AND actif = 1").bind(id).first();
  const o = req.headers.get("Origin") || "";
  const permis = site ? originesSite(site) : new Set();
  const h = permis.has(o) ? { "Access-Control-Allow-Origin": o, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Accept", "Access-Control-Max-Age": "86400", "Vary": "Origin" } : null;
  if (req.method === "OPTIONS") return h ? new Response(null, { status: 204, headers: h }) : new Response(null, { status: 403 });
  if (!site) return json({ ok: false, erreur: "Formulaire introuvable." }, 404);
  // Les navigateurs envoient Origin pour tout formulaire POST : sans origine permise, on refuse.
  if (!h) return json({ ok: false, erreur: "Origine non autorisée." }, 403);
  const enJson = (req.headers.get("Accept") || "").includes("application/json") || (req.headers.get("Content-Type") || "").includes("application/json");
  const repondre = (statut, corps) => enJson ? json(corps, statut, h)
    : corps.ok ? Response.redirect(retourSur(site, corps.retour, req.headers.get("Referer") || "") || new URL(req.url).origin + "/f/" + id + "/merci", 303)
      : new Response(pageMerci(site, corps.erreur), { status: statut, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  const brut = await fiLireBorne(req, 3 * MAX_OCTETS_MESSAGE);
  if (brut === null || brut.length > MAX_OCTETS_MESSAGE) return repondre(413, { ok: false, erreur: "Message trop long." });
  let o2;
  try { o2 = (req.headers.get("Content-Type") || "").includes("application/json") ? JSON.parse(brut) : Object.fromEntries(new URLSearchParams(brut)); }
  catch { return repondre(400, { ok: false, erreur: "Formulaire invalide." }); }
  const { donnees, piege, erreur } = champsMessage(o2);
  if (erreur) return repondre(400, { ok: false, erreur });
  if (piege) return repondre(200, { ok: true, retour: o2._retour });     // robot : on fait semblant
  const ipHash = await hacher(fiIp(req), env.SEL_IP);
  // Limites, en une lecture sur l'index (site, recu) : par appareil (10 minutes et 24 h) et par site (24 h). Un robot ne remplit ni
  // la base (quotas D1 du jour) ni la boîte du client ; la part des visiteurs du plafond de courriels (envois.js) fait le reste.
  const maintenant = Date.now(), depuis = new Date(maintenant - 10 * 60 * 1000).toISOString(), hier = new Date(maintenant - 864e5).toISOString();
  const lim = await env.DB.prepare(SQL_LIMITES_MESSAGES).bind(id, ipHash, depuis, hier).first() || {};
  if (lim.n >= LIMITE_MESSAGES || lim.jour >= LIMITE_MESSAGES_JOUR) return repondre(429, { ok: false, erreur: `Trop de messages depuis cet appareil. Réessayez ${lim.n >= LIMITE_MESSAGES ? "dans quelques minutes" : "demain"}, ou communiquez directement avec ${site.nom}.` });
  if (lim.site_jour >= LIMITE_MESSAGES_SITE_JOUR) return repondre(429, { ok: false, erreur: `Le formulaire reçoit trop de messages aujourd'hui. Communiquez directement avec ${site.nom}.` });
  const quand = new Date();
  const res = await env.DB.prepare("INSERT INTO messages (site, recu, donnees, ip_hash) VALUES (?1, ?2, ?3, ?4)").bind(id, quand.toISOString(), JSON.stringify(donnees), ipHash).run();
  const idm = res.meta && res.meta.last_row_id;
  const c = courrielClient(site, donnees, quand);
  ctx.waitUntil(envoyerCourriel(env, { a: site.courriel, nom: site.nom, objet: c.objet, corps: c.corps, repondreA: donnees.courriel || "", repondreNom: donnees.nom, priorite: "critique", public: true })
    .then(r => r && r.ok && idm ? env.DB.prepare("UPDATE messages SET envoye = 1 WHERE id = ?1").bind(idm).run() : null)
    .catch(e => console.log("Formulaire " + id + " :", e && e.message)));
  return repondre(200, { ok: true, retour: o2._retour });
}
async function adminCourrielTest(req, env) {
  if (!(await autorise(req, env))) return refuse();
  if (!env.ZEPTO_TOKEN) return json({ ok: false, erreur: "ZEPTO_TOKEN n'est pas encore dans Cloudflare." }, 400);
  const a = env.NOTIFIER || courriels.expediteur.adresse;
  const r = await envoyerCourriel(env, { a, nom: "LMS Digital", priorite: "normal", differer: false, objet: "Courriel test · LMS Digital",
    corps: "Si tu lis ce courriel, les courriels automatiques de LMS Digital fonctionnent (ZeptoMail).\n\nEnvoyé depuis la page des demandes, " + new Date().toLocaleString("fr-CA", { timeZone: "America/Toronto" }) + "." });
  if (r.plafond) return json({ ok: false, erreur: "Plafond quotidien des courriels atteint (COURRIELS_JOUR) : le courriel test n'est pas parti. Réessaie demain." }, 429);
  return r.ok ? json({ ok: true, a }) : json({ ok: false, erreur: "ZeptoMail a répondu " + r.status + (r.detail ? " : " + r.detail : "") }, 502);
}
async function adminSites(req, env) {
  if (!(await autorise(req, env))) return refuse();
  await assurerTables(env);
  if (req.method === "POST") {
    const { site, erreur: er } = validerSite(await corpsJson(req));
    if (er) return json({ ok: false, erreur: er }, 400);
    const quand = new Date().toISOString();
    // La fiche telle qu'enregistrée (RETURNING) : une mise à jour sans adresse garde celle qui est connue (COALESCE), et la réponse la montre.
    const x = await env.DB.prepare("INSERT INTO sites (id, nom, domaines, courriel, actif, cree, maj, adresse) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7) ON CONFLICT(id) DO UPDATE SET nom = excluded.nom, domaines = excluded.domaines, courriel = excluded.courriel, actif = excluded.actif, maj = excluded.maj, adresse = COALESCE(excluded.adresse, sites.adresse) RETURNING id, nom, domaines, courriel, adresse, actif")
      .bind(site.id, site.nom, JSON.stringify(site.domaines), site.courriel, site.actif, quand, site.adresse).first();
    let enreg = site;
    if (x) { let doms = site.domaines; try { const l = JSON.parse(x.domaines || "[]"); if (Array.isArray(l)) doms = l; } catch { /* illisible : ceux de la requête */ }
      enreg = { id: x.id, nom: x.nom, domaines: doms, courriel: x.courriel, adresse: x.adresse ?? null, actif: Number(x.actif) }; }
    return json({ ok: true, site: enreg, formulaire: new URL(req.url).origin + "/f/" + site.id });
  }
  const { results } = await env.DB.prepare("SELECT id, nom, domaines, courriel, adresse, actif, cree FROM sites ORDER BY cree DESC").all();
  const depuis = new Date(Date.now() - 30 * 864e5).toISOString();
  const { results: cpt } = await env.DB.prepare("SELECT site, COUNT(*) AS n, SUM(envoye) AS envoyes FROM messages WHERE recu > ?1 GROUP BY site").bind(depuis).all();
  const par = Object.fromEntries((cpt || []).map(x => [x.site, x]));
  return json({ ok: true, sites: (results || []).map(x => ({ ...x, domaines: JSON.parse(x.domaines || "[]"), messages_30j: (par[x.id] || {}).n || 0, envoyes_30j: (par[x.id] || {}).envoyes || 0 })) });
}

/** Ce dont le module des rendez-vous (rdv.js) a besoin. */
const OUTILS_RDV = { envoyerCourriel, hacher, autorise, assurerTables };
/** Ce dont le parcours d'achat (parcours.js) a besoin. */
const OUTILS_PA = { envoyerCourriel, assurerTables, catalogue, courriels };
/** Ce dont l'accès aux comptes des clients (acces.js) a besoin. */
const OUTILS_ACC = { envoyerCourriel, autorise, assurerTables, lireDemande, facturesDe, catalogue, courriels };
/** Ce dont les retours de la production (retours.js) et les rappels de domaines (domaines.js) ont besoin. */
const OUTILS_RT = { envoyerCourriel, assurerTables, autorise, hacher, lireDemande, facturesDe, assurerSoumission, enregistrerFacture, demarrerForfaits, catalogue, courriels };

/** Ce dont l'infolettre (infolettre.js) et la fidélisation (fidelite.js) ont besoin. guides : data/infolettre.json, fait par tools/build.py. */
const OUTILS_FD = { envoyerCourriel, hacher, autorise, assurerTables, catalogue, courriels, fidelite, guides: infolettre.guides };

async function router(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS" && url.pathname === "/demande") {
      const h = cors(req, env);
      return h ? new Response(null, { status: 204, headers: h }) : new Response(null, { status: 403 });
    }
    if (req.method === "POST" && url.pathname === "/demande") return recevoir(req, env, ctx);
    if (req.method === "GET" && url.pathname === "/admin") return pageAdmin();
    if (req.method === "GET" && url.pathname === "/admin/demandes") return liste(req, env);
    if (req.method === "POST" && url.pathname === "/admin/statut") return statut(req, env);
    if (req.method === "POST" && url.pathname === "/admin/stripe/sync") return adminSync(req, env);
    if (req.method === "POST" && url.pathname === "/admin/facturer") return adminFacturer(req, env);
    if (req.method === "POST" && url.pathname === "/admin/abonner") return adminAbonner(req, env);
    if (req.method === "POST" && url.pathname === "/admin/soumission") return adminSoumission(req, env);
    if (req.method === "POST" && url.pathname === "/admin/ajustements") return adminAjustements(req, env);
    if ((req.method === "GET" || req.method === "POST") && url.pathname === "/admin/sites") return adminSites(req, env);
    if (req.method === "POST" && url.pathname === "/admin/courriel-test") return adminCourrielTest(req, env);
    if ((req.method === "GET" || req.method === "POST") && url.pathname === "/admin/surveillance") { if (!(await autorise(req, env))) return refuse(); await assurerTables(env); return svAdmin(req, env); }
    const mf = url.pathname.match(/^\/f\/([^/]+)(\/merci)?$/);
    if (mf && mf[2] && req.method === "GET") {
      await assurerTables(env);
      const si = ID_SITE.test(mf[1]) && await env.DB.prepare("SELECT id, nom, domaines FROM sites WHERE id = ?1").bind(mf[1]).first();
      return si ? pageHtml(pageMerci(si)) : json({ ok: false, erreur: "Introuvable." }, 404);
    }
    if (mf && !mf[2] && (req.method === "POST" || req.method === "OPTIONS")) return contactSite(req, env, ctx, mf[1]);
    if (/^\/s\/[^/]+\/(suivi|fichiers\/[^/]{1,100}|remise\/[^/]{1,100})$|^\/admin\/(retours|domaines)$/.test(url.pathname)) { const x = (await rtRouter(req, env, ctx, OUTILS_RT)) || (await domRouter(req, env, ctx, OUTILS_RT)); if (x) return x; }
    const md = url.pathname.match(/^\/s\/([^/]+)\/depart(?:\/(fichier|retirer))?$/);
    if (md && (req.method === "GET" || req.method === "POST")) return departClient(req, env, ctx, md[1], md[2] || "");
    if (url.pathname === "/admin/acces" || /^\/s\/[^/]+\/acces$/.test(url.pathname)) { const ac = await accRouter(req, env, ctx, OUTILS_ACC); if (ac) return ac; }
    const mk = url.pathname.match(/^\/s\/([^/]+)\/kit$/);
    if (req.method === "GET" && mk) return kitClient(req, env, mk[1]);
    if (req.method === "GET" && url.pathname === "/kit/exemple") return pageKitRep(pageKit(catalogue, DESIGN_EXEMPLE, { exemple: true }));
    if ((req.method === "GET" || req.method === "POST") && url.pathname.startsWith("/s/")) return soumissionPublique(req, env, ctx, url.pathname.slice(3));
    if (req.method === "POST" && url.pathname === "/stripe/webhook") return webhook(req, env, ctx);
    if (req.method === "GET" && url.pathname === "/sante") return json({ ok: true });
    if (url.pathname === "/admin/conservation") { const cs = await csRouter(req, env, ctx, { autorise, assurerTables, envoyerCourriel }); if (cs) return cs; }
    if (url.pathname === "/desabonnement" || url.pathname === "/admin/desabonnements") { const ds = await dsbRouter(req, env, ctx, { autorise, assurerTables }); if (ds) return ds; }
    if (url.pathname === "/infolettre" || url.pathname === "/infolettre/confirmer" || url.pathname === "/preferences" || url.pathname === "/admin/infolettre") { const nl = await nlRouter(req, env, ctx, OUTILS_FD); if (nl) return nl; }
    if (url.pathname === "/admin/fidelite") { const fd = await fdRouter(req, env, ctx, OUTILS_FD); if (fd) return fd; }
    if (url.pathname === "/admin/export" || url.pathname === "/admin/detruire") { const vp = await vpRouter(req, env, ctx, { autorise, assurerTables }); if (vp) return vp; }
    if (url.pathname.startsWith("/r/") || url.pathname.startsWith("/admin/rdv")) { const rv = await rvRouter(req, env, ctx, OUTILS_RDV); if (rv) return rv; }
    if (url.pathname.startsWith("/m/") || url.pathname.startsWith("/admin/modif")) { const mo = await modifRouter(req, env, ctx, { envoyerCourriel, autorise, assurerTables }); if (mo) return mo; }
    if (url.pathname.startsWith("/c/") || url.pathname === "/admin/chat") { const ia = await iaRouter(req, env, ctx, { envoyerCourriel, hacher, autorise, assurerTables }); if (ia) return ia; }
    if (url.pathname.startsWith("/p/") || url.pathname === "/admin/portail") { const pc = await pcRouter(req, env, ctx, { envoyerCourriel, hacher, autorise, assurerTables }); if (pc) return pc; }
    if (url.pathname === "/boutique.js" || url.pathname.startsWith("/boutique/") || url.pathname.startsWith("/admin/boutique") || url.pathname === "/stripe/connect/webhook") { const bq = await bqRouter(req, env, ctx, { envoyerCourriel, hacher, autorise, assurerTables }); if (bq) return bq; }
    // Liens de partage des aperçus (partage.js) : balises Open Graph du lien, puis la vraie page de lmsdigital.ca
    if ((req.method === "GET" || req.method === "HEAD") && PT_CHEMINS.includes(url.pathname)) return ptPartage(req, catalogue);
    // Tout est fermé aux robots, sauf /v : Facebook, LinkedIn, X et Slack lisent robots.txt avant de faire l'aperçu d'un lien
    // (la page /v reste hors de Google : X-Robots-Tag noindex, plus bas).
    if (req.method === "GET" && url.pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /v\nDisallow: /\n", { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=86400" } });
    return json({ ok: false, erreur: "Introuvable." }, 404);
}

export default {
  async fetch(req, env, ctx) {
    const r = await router(req, env, ctx);
    const h = new Headers(r.headers);
    h.set("X-Robots-Tag", "noindex, nofollow");          // le serveur ne doit jamais apparaître dans Google
    entetesSurete(h);                                    // nosniff, HSTS, Referrer-Policy, X-Frame-Options (pages)
    // Pages : typographie québécoise (typo.js), comme les pages du site (tools/build.py) : espaces insécables dans le texte
    // seulement (balises, attributs, scripts et styles intacts). Un seul passage, quelques dizaines de microsecondes.
    if (r.body && /^text\/html/i.test(h.get("Content-Type") || "")) { h.delete("Content-Length"); return new Response(typoHtml(await r.text()), { status: r.status, statusText: r.statusText, headers: h }); }
    return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
  },
  async scheduled(evt, env) {
    // Garde du schéma (fiabilite.js) en premier : après un déploiement, c'est la tâche qui fait la migration, pas une vraie demande.
    // Une migration prend une quarantaine de requêtes : aux 5 minutes, le reste attend le passage suivant (plafond de 50 sous-requêtes).
    try { const sch = await assurerTables(env); if (sch && sch.migre) { console.log("Schéma D1 migré :", (sch.avant || "aucune") + " → " + sch.version); if (evt.cron === "*/5 * * * *" || evt.cron === NL_CRON) return; } }
    catch (e) { console.log("Schéma D1 :", e && e.message); }
    // Infolettre et fidélisation (infolettre.js, fidelite.js) : leur propre tâche horaire, donc leurs propres 50 sous-requêtes ;
    // rien d'autre ne tourne dans ce passage (Stripe, la production et la surveillance gardent les leurs).
    if (evt.cron === NL_CRON) {
      try { await assurerTables(env); await nlEssai(env, courriels, new Date(evt.scheduledTime || Date.now())); } catch (e) { console.log("Infolettre (essai) :", e && e.message); }
      try { await assurerTables(env); await fdTache(env, OUTILS_FD, new Date(evt.scheduledTime || Date.now())); } catch (e) { console.log("Infolettre et fidélisation :", e && e.message); }
      return;
    }
    if (evt.cron === "17 7 * * *") {
      await assurerTables(env);
      // Conservation (conservation.js) : chaque durée de la politique, tables liées et dépôt de production compris, en lots bornés.
      // Simulation tant que CONSERVATION_SIMULATION ne vaut pas « 0 » : bilan seulement (/admin), et l'ancienne purge des demandes continue.
      try { await csQuotidien(env, { maintenant: new Date(evt.scheduledTime || Date.now()), envoyer: envoyerCourriel }); } catch (e) { console.log("Conservation :", e && e.message); }
      await env.DB.prepare("DELETE FROM messages WHERE recu < ?1").bind(new Date(Date.now() - MESSAGES_JOURS * 864e5).toISOString()).run();
      await rvPurger(env);                               // rendez-vous : 90 jours après leur date
      try { await modifPurger(env); } catch (e) { console.log("Modifications (purge) :", e && e.message); }   // demandes fermées depuis 12 mois, fichiers poussés
      try { await iaPurger(env); } catch (e) { console.log("Assistant IA (purge) :", e && e.message); }   // assistant IA : compteurs et conversations gardées
      try { await pcPurger(env); } catch (e) { console.log("Portail client (purge) :", e && e.message); }   // liens, sessions, clients retirés depuis 30 jours
      try { await envoisPurger(env); } catch (e) { console.log("Courriels (purge) :", e && e.message); }   // compteurs du plafond commun, file de plus de 7 jours
      try { await bqPurger(env); } catch (e) { console.log("Boutique (purge) :", e && e.message); }   // paniers de 2 jours, liens expirés, commandes de 13 mois
      try { await fiPurgerEvenements(env, Date.now()); } catch (e) { console.log("Événements Stripe (purge) :", e && e.message); }   // ids des événements déjà traités, 35 jours
      try { await nlPurger(env, new Date(evt.scheduledTime || Date.now())); await fdPurger(env); } catch (e) { console.log("Infolettre et fidélisation (purge) :", e && e.message); }   // inscriptions jamais confirmées (7 jours), preuves échues, traces des dossiers détruits
      try { await fgPurger(env); } catch (e) { console.log("Prix figés (purge) :", e && e.message); }   // lignes figées des demandes détruites
      // Surveillance des sites : purge, rappels de domaine, rapports mensuels (avant la synchronisation Stripe : une fois par jour seulement).
      try { await svQuotidien(env, { envoyer: envoyerCourriel, maintenant: new Date(evt.scheduledTime || Date.now()) }); } catch (e) { console.log("Surveillance (quotidien) :", e && e.message); }
      try { await domQuotidien(env, OUTILS_RT, { maintenant: new Date(evt.scheduledTime || Date.now()) }); } catch (e) { console.log("Domaines (rappels) :", e && e.message); } try { await rtPurger(env); } catch (e) { console.log("Retours (purge) :", e && e.message); }
    }
    try { await rvRappels(env, OUTILS_RDV); } catch (e) { console.log("Rappels de rendez-vous :", e && e.message); }
    try { await syncAuto(env); } catch (e) { console.log("Synchronisation Stripe :", e && e.message); }
    try { await verifierBranchements(env); } catch (e) { console.log("Vérification des branchements :", e && e.message); }
    try { if (env.GITHUB_TOKEN) { await assurerTables(env); const r = await pousserSortie(env); if (r.pousses || r.erreur) console.log("Production :", JSON.stringify(r)); } } catch (e) { console.log("File de production :", e && e.message); }
    try { await paTache(env, OUTILS_PA, evt.cron); } catch (e) { console.log("Parcours (rappels des soumissions) :", e && e.message); }
    try { await accTache(env, OUTILS_ACC, evt.cron, new Date(evt.scheduledTime || Date.now())); } catch (e) { console.log("Accès aux comptes (suivi, rappels J+3 et J+7) :", e && e.message); }
    // Courriels refusés la veille par le plafond commun : un petit lot par passage (envois.js).
    if (evt.cron === "*/5 * * * *") try { await assurerTables(env); await envoisFile(env, envoyerFile, new Date(evt.scheduledTime || Date.now())); } catch (e) { console.log("Courriels (file d'attente) :", e && e.message); }
    // Retours de la production (retours.js) : un fichier par passage (RETOURS_LOT), après la file de production et avant la surveillance.
    let rtBilan = null;
    if (evt.cron === "*/5 * * * *") try { await assurerTables(env); rtBilan = await rtTraiter(env, OUTILS_RT, { maintenant: new Date(evt.scheduledTime || Date.now()) }); } catch (e) { console.log("Retours de production :", e && e.message); }
    // Surveillance des sites clients : en dernier, pour ne jamais priver Stripe ni la file de production de sous-requêtes.
    // Un fichier de retour traité (une étude crée une soumission, fige ses prix et envoie des courriels) : la surveillance attend le
    // passage suivant (5 minutes plus tard) pour que le total reste sous les 50 sous-requêtes du plan gratuit.
    if (evt.cron === "*/5 * * * *" && !(rtBilan && rtBilan.traites > 0)) try { await assurerTables(env); await svVerifier(env, { envoyer: envoyerCourriel, maintenant: new Date(evt.scheduledTime || Date.now()) }); } catch (e) { console.log("Surveillance des sites :", e && e.message); }
  }
};
