/**
 * LMS Digital — Stripe : catalogue, factures, abonnements et webhook.
 *
 * Tout part de data/catalogue.json (la même source que le site) :
 *   - synchroniser()  crée ou met à jour les produits et les prix Stripe (un seul prix par article, jamais de solde),
 *                     repérés par des clés stables (« lookup keys ») : lms_<article>_unique (payé une fois),
 *                     lms_<article>_mensuel (chaque mois) ou lms_<article>_annuel (chaque année) ; puis retire de la vente
 *                     les prix que le catalogue ne connaît plus (anciens prix de lancement et réguliers, articles retirés).
 *   - lignesProjet()  recalcule côté serveur les lignes d'une demande (jamais les montants envoyés par le navigateur),
 *                     ou reprend les lignes figées à l'émission de la soumission (option fige, voir figer.js).
 *   - facturer()      crée la facture Stripe (dépôt 50 %, solde ou paiement complet) avec TPS/TVQ ou TVH ;
 *                     Stripe l'envoie par courriel au client avec un lien de paiement.
 *   - abonner()       démarre les abonnements : le forfait annuel (facture envoyée chaque année) et les forfaits mensuels
 *                     (chaque mois), un abonnement Stripe par périodicité.
 *   - verifierSignature() valide les événements reçus de Stripe (webhook).
 *
 * Secrets (jamais dans le code) : STRIPE_KEY (clé restreinte), STRIPE_WEBHOOK_SECRET.
 */
export const STRIPE_VERSION = "2024-06-20";
const API = "https://api.stripe.com/v1/";
const TAXES = { QC: ["TPS", "TVQ"], ON: ["TVH"] };

export class ErreurStripe extends Error {
  constructor(message, status = 0, code = "") { super(message); this.status = status; this.code = code; }
}

/* ------------------------------------------------------------------ appels à l'API */
function aplatir(params, prefixe, out) {
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null) continue;
    const cle = prefixe ? `${prefixe}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((x, i) => (x && typeof x === "object" ? aplatir(x, `${cle}[${i}]`, out) : out.push([`${cle}[${i}]`, String(x)])));
    else if (typeof v === "object") aplatir(v, cle, out);
    else out.push([cle, String(v)]);
  }
  return out;
}
export const formulaire = params => new URLSearchParams(aplatir(params, "", [])).toString();

export async function appel(env, methode, chemin, params, { idem } = {}) {
  if (!env.STRIPE_KEY) throw new ErreurStripe("La clé Stripe (STRIPE_KEY) n'est pas configurée.", 503, "sans_cle");
  const corps = params ? formulaire(params) : "";
  const h = { Authorization: "Bearer " + String(env.STRIPE_KEY).trim(), "Stripe-Version": STRIPE_VERSION };
  if (methode !== "GET") { h["Content-Type"] = "application/x-www-form-urlencoded"; if (idem) h["Idempotency-Key"] = idem; }
  const r = await fetch(API + chemin + (methode === "GET" && corps ? "?" + corps : ""), { method: methode, headers: h, body: methode === "GET" ? undefined : corps });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ErreurStripe((j.error && j.error.message) || "Erreur Stripe " + r.status, r.status, (j.error && j.error.code) || "");
  return j;
}

/* ------------------------------------------------------------------ catalogue */
const cents = x => Math.round(Number(x) * 100);
const nombre = x => typeof x === "number" && isFinite(x) && x >= 0;
export const idProduit = cle => "lms_" + cle.toLowerCase().replace(/[^a-z0-9_-]/g, "-");

/** Périodicité d'un forfait du catalogue (forfaits[].periode) : « annee » (forfait annuel) ou « mois ». Rend l'intervalle Stripe. */
export const intervalle = f => (f && f.periode === "annee" ? "year" : "month");
/** Suffixe de la clé d'un prix récurrent, selon son intervalle Stripe. */
const SUFFIXE = { month: "_mensuel", year: "_annuel" };

/**
 * Tous les articles du catalogue, avec une clé stable (gamme_…, opt_…, mel_…, marque_…, forfait_…), y compris ceux qui sont compris
 * sans frais (prix de 0 $ : mise en ligne, reprise d'un site actuel) : les lignes d'une soumission sur étude les nomment (retours.js).
 */
export function articlesCatalogue(cat) {
  const a = [];
  for (const g of cat.gammes) a.push({ cle: "gamme_" + g.id, nom: "Site " + g.nom, desc: g.pour, prix: g.prix });
  for (const grp of cat.options) for (const o of grp.items) {
    a.push({ cle: "opt_" + o.id, nom: o.nom, desc: o.desc, prix: o.prix, mensuel: o.mensuel });
  }
  for (const m of cat.mise_en_ligne.forfaits) a.push({ cle: "mel_" + m.id, nom: m.nom, desc: m.texte, prix: m.prix });
  for (const f of cat.createur_marque.forfaits) if (!f.option) a.push({ cle: "marque_" + f.id, nom: "Marque : " + f.nom, desc: f.texte, prix: f.prix });
  for (const f of cat.forfaits) a.push({ cle: "forfait_" + f.id, nom: f.periode === "annee" ? f.nom : "Forfait " + f.nom, desc: f.texte, recurrent: intervalle(f), prix: f.prix });
  return a;
}
/** Les articles vendus dans Stripe : un article compris sans frais (0 $) n'y a ni produit ni prix, il n'est jamais facturé. */
export const articles = cat => articlesCatalogue(cat).filter(x => (nombre(x.prix) && x.prix > 0) || (nombre(x.mensuel) && x.mensuel > 0));

/** Clé Stripe d'un forfait (annuel ou mensuel) et des frais mensuels d'une option : les seules qu'un abonnement lit. */
export const cleForfait = f => `lms_forfait_${f.id}${SUFFIXE[intervalle(f)]}`;
export const cleMensuelOption = o => `lms_opt_${o.id}_mensuel`;

/** Les prix voulus pour un article : un seul prix (payé une fois, ou récurrent pour un forfait), plus les frais mensuels d'une option. */
export function prixVoulus(a) {
  const p = [];
  const ajouter = (suffixe, montant, inter, libelle) => {
    if (!nombre(montant) || montant <= 0) return;
    p.push({ cle: `lms_${a.cle}${suffixe}`, montant: cents(montant), intervalle: inter, mensuel: inter === "month", libelle });
  };
  if (a.recurrent) ajouter(SUFFIXE[a.recurrent], a.prix, a.recurrent, a.recurrent === "year" ? "Par année" : "Par mois");
  else ajouter("_unique", a.prix, null, "Prix");
  if (nombre(a.mensuel)) ajouter("_mensuel", a.mensuel, "month", "Par mois");
  return p;
}

/** Date du jour au Québec (AAAA-MM-JJ). */
export const dateQc = d => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

const SYNC_RETRAITS = 30;       // prix retirés de la vente par appel (reste sous la limite de 50 sous-requêtes du plan gratuit)
/**
 * Synchronise un lot d'articles (4 par appel : reste sous la limite de 50 sous-requêtes du plan gratuit).
 * Retourne { suivant } : rappeler avec depart = suivant jusqu'à ce que suivant soit null.
 * Après le dernier article (depart ≥ nombre d'articles) : le ménage. Tout prix actif de LMS (clé « lms_… », métadonnée
 * « catalogue ») que le catalogue ne veut plus est retiré de la vente (active = false), 30 par appel : anciens prix de lancement et
 * réguliers, articles retirés du catalogue. Rien n'est supprimé : les abonnements déjà vendus gardent leur prix, les factures aussi,
 * et les produits restent (une soumission figée peut encore démarrer un abonnement à son prix : abonner, price_data).
 */
export async function synchroniser(env, cat, { depart = 0, taille = 4 } = {}) {
  const tous = articles(cat);
  const lot = tous.slice(depart, depart + taille);
  const bilan = { total: tous.length, traites: lot.map(a => a.cle), produits_crees: 0, produits_maj: 0, prix_crees: 0, prix_retires: 0 };
  if (!lot.length) {
    const voulues = new Set(tous.flatMap(a => prixVoulus(a).map(p => p.cle)));
    const perimes = [];
    for (let apres = null, page = 0; page < 3; page++) {
      const r = await appel(env, "GET", "prices", { active: "true", limit: 100, ...(apres ? { starting_after: apres } : {}) });
      for (const p of r.data || []) if (typeof p.lookup_key === "string" && p.lookup_key.startsWith("lms_") && p.metadata && p.metadata.catalogue && !voulues.has(p.lookup_key)) perimes.push(p);
      if (!r.has_more || !(r.data || []).length) break;
      apres = r.data[r.data.length - 1].id;
    }
    for (const p of perimes.slice(0, SYNC_RETRAITS)) { await appel(env, "POST", "prices/" + p.id, { active: "false" }); bilan.prix_retires++; }
    return { ...bilan, menage: true, suivant: perimes.length > SYNC_RETRAITS ? depart + 1 : null };
  }

  const existants = new Map();
  const l = await appel(env, "GET", "products", { ids: lot.map(a => idProduit(a.cle)), limit: 100 });
  for (const p of l.data || []) existants.set(p.id, p);

  const voulus = lot.flatMap(a => prixVoulus(a));
  const parCle = new Map();
  for (let i = 0; i < voulus.length; i += 10) {
    const r = await appel(env, "GET", "prices", { lookup_keys: voulus.slice(i, i + 10).map(p => p.cle), limit: 100 });
    for (const p of r.data || []) parCle.set(p.lookup_key, p);
  }

  for (const a of lot) {
    const id = idProduit(a.cle);
    const champs = { name: a.nom.slice(0, 250), description: a.desc ? String(a.desc).slice(0, 1000) : undefined };
    let produit = existants.get(id);
    if (!produit) {
      produit = await appel(env, "POST", "products", { id, ...champs, metadata: { catalogue: a.cle, source: "catalogue.json" } }, { idem: "lms-prod-" + id });
      bilan.produits_crees++;
    } else if (produit.name !== champs.name || (champs.description && produit.description !== champs.description) || !produit.active) {
      produit = await appel(env, "POST", "products/" + id, { ...champs, active: "true" });
      bilan.produits_maj++;
    }
    const ids = {}, vs = prixVoulus(a);
    for (const v of vs) {
      const e = parCle.get(v.cle);
      const ok = e && e.active && e.product === id && e.currency === "cad" && e.unit_amount === v.montant &&
        (v.intervalle ? e.recurring && e.recurring.interval === v.intervalle : !e.recurring);
      if (ok) { ids[v.cle] = e.id; continue; }
      const n = await appel(env, "POST", "prices", {
        product: id, currency: "cad", unit_amount: v.montant, lookup_key: v.cle, transfer_lookup_key: "true",
        nickname: v.libelle, tax_behavior: "exclusive", recurring: v.intervalle ? { interval: v.intervalle } : undefined,
        metadata: { catalogue: a.cle }
      }, { idem: `lms-prix-${v.cle}-${v.montant}-${v.intervalle ? v.intervalle[0] : "u"}-${cat.version}` });
      ids[v.cle] = n.id; bilan.prix_crees++;
      if (e && e.active && e.id !== n.id) { await appel(env, "POST", "prices/" + e.id, { active: "false" }); bilan.prix_retires++; }
    }
    const defaut = vs.length ? ids[vs[0].cle] : null;          // le prix de l'article (les frais mensuels d'une option viennent après)
    const actuel = produit.default_price && typeof produit.default_price === "object" ? produit.default_price.id : produit.default_price;
    if (defaut && actuel !== defaut) await appel(env, "POST", "products/" + id, { default_price: defaut });
  }
  return { ...bilan, suivant: depart + taille < tous.length ? depart + taille : tous.length };
}

/* ------------------------------------------------------------------ lignes d'un projet */
/** Ajustements saisis dans /admin (supplément ou rabais) : [{ nom, montant }], montant en dollars, ± 100 000 $. */
export function validerAjustements(liste) {
  if (!Array.isArray(liste) || liste.length > 10) return null;
  const out = [];
  for (const a of liste) {
    const nom = typeof a?.nom === "string" ? a.nom.trim().slice(0, 120) : "";
    const m = typeof a?.montant === "number" ? Math.round(a.montant * 100) / 100 : NaN;
    if (!nom || !isFinite(m) || m === 0 || Math.abs(m) > 100000) return null;
    out.push({ nom, montant: m });
  }
  return out;
}

/* ------------------------------------------------------------------ « J'ai déjà un site » (point de départ « existant ») */
/** Adresse du site actuel : http ou https, un vrai nom de domaine, 300 caractères au plus. Rend l'adresse normalisée, ou null. */
export function urlExistant(v) {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s || s.length > 300 || /\s/.test(s)) return null;
  let u; try { u = new URL(/^https?:\/\//i.test(s) ? s : "https://" + s); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
  return /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(u.hostname) ? u.href : null;
}
/**
 * Comment se chiffre une demande « J'ai déjà un site » (null pour les autres points de départ) :
 *  - « refaire »   : une gamme est choisie : un site comme les autres (dépôt de 50 %), avec la reprise de ses textes et photos (comprise) ;
 *  - « etude »     : tout le reste (le déménager chez nous, le faire trouver sur Google) : on regarde d'abord le site, pas de prix tout de
 *                    suite, soumission en 24 h (parcours.js). Un site WordPress ou Wix ne se déménage jamais tel quel : le Worker de LMS
 *                    ne sert que des fichiers statiques ;
 *  - « demenager » : après l'étude de la production (panier_client) : mise en ligne comprise, forfait annuel, et le prix du déménagement
 *                    en ligne sur mesure, payés comptant.
 * Demande d'avant la grille 3 (sans projet.grille) : un site fait de fichiers HTML se déménageait sans étude, au prix de la mise en
 * ligne d'alors ; ces demandes gardent cette règle (prix figés) jusqu'à leur livraison.
 */
export function modeExistant(p) {
  if (!p || p.depart !== "existant") return null;
  if (p.gamme) return "refaire";
  const e = p.existant && typeof p.existant === "object" ? p.existant : {};
  if (p.panier_client) return p.mise_en_ligne ? "demenager" : "etude";      // après l'étude : les lignes de la production font foi
  if (p.grille === 3) return "etude";
  return e.plateforme === "html" && e.voie !== "etude" && p.mise_en_ligne ? "demenager" : "etude";
}
/** Site actuel valide : adresse, but et plateforme connus du catalogue. Lance une ErreurStripe (400) sinon. */
export function validerExistant(cat, p) {
  const ex = cat.existant || {}, e = p.existant && typeof p.existant === "object" ? p.existant : {};
  const non = quoi => { throw new ErreurStripe("Site actuel : " + quoi, 400, "existant_invalide"); };
  if (!urlExistant(e.url)) non("adresse invalide (ex. https://monsite.ca)");
  if (!(ex.buts || []).some(b => b.id === e.but)) non("but inconnu « " + String(e.but).slice(0, 40) + " »");
  if (e.plateforme != null && !(ex.plateformes || []).some(x => x.id === e.plateforme)) non("plateforme inconnue « " + String(e.plateforme).slice(0, 40) + " »");
  if (e.voie != null && e.voie !== "refaire" && e.voie !== "etude") non("voie inconnue « " + String(e.voie).slice(0, 40) + " »");
}

/**
 * Grille de prix d'une demande. 3 (projet.grille, envoyée par l'assistant du site depuis le 19 déc. 2026) : un seul prix par article,
 * gammes qui comprennent les fonctions du modèle, mise en ligne comprise avec le forfait annuel. Sans ce champ : une demande d'avant
 * (prix de lancement), dont les règles d'alors restent valides jusqu'à sa livraison (options comprises, option avancée, mise en ligne payée).
 */
export const GRILLE = 3;
export const grille3 = p => !!p && p.grille === GRILLE;
/**
 * Options comprises dans une gamme, sans coût, jamais facturées en plus (catalogue : gammes[].comprend ; test.mjs vérifie que les
 * deux disent la même chose ; même règle que le site : site.js › comprisG). Le Minimaliste comprend les fonctions du modèle
 * (rendez-vous en ligne, soumission avec calcul, paiements et dépôts) ; le Haut de gamme y ajoute la rédaction et la version anglaise.
 * Le client garde celles dont il a besoin (projet.inclus_retires : les autres), sans changer le prix.
 */
export const FONCTIONS = Object.freeze(["rdv", "soumission", "paiements"]);
export const OPTIONS_DE_GAMME = Object.freeze({ minimaliste: FONCTIONS, haut: Object.freeze(["redaction", "anglais", ...FONCTIONS]) });
/** Demandes d'avant la grille 3 : Haut de gamme, rédaction et version anglaise comprises, plus 1 option avancée au choix (projet.avancee). */
export const OPTIONS_DE_GAMME_AVANT = Object.freeze({ haut: Object.freeze(["redaction", "anglais"]) });
export const AVANCEE_DE_GAMME = Object.freeze({ haut: Object.freeze(["rdv", "modele3d"]) });
const deTable = (T, g) => (typeof g === "string" && Object.prototype.hasOwnProperty.call(T, g) ? T[g] : null);     // « toString » n'est pas une gamme
export const avanceeDe = p => { const L = grille3(p) ? null : deTable(AVANCEE_DE_GAMME, p && p.gamme); return L ? (L.includes(p.avancee) ? p.avancee : L[0]) : null; };
/** Options comprises dans la gamme g du projet p (grille 3 : celles du catalogue ; avant : celles d'alors, plus l'option avancée choisie). */
export const optionsDeGamme = (g, p) => {
  if (grille3(p)) return [...(deTable(OPTIONS_DE_GAMME, g) || [])];
  const base = deTable(OPTIONS_DE_GAMME_AVANT, g) || [], a = p && p.gamme === g ? avanceeDe(p) : null; return a ? [...base, a] : base;
};
/**
 * Options comprises dans la gamme que le client a retirées dans le configurateur (projet.inclus_retires, ex. ["anglais"] : site en
 * français seulement ; ["redaction"] : le client fournit ses textes). Seules comptent celles que sa gamme comprend vraiment ; tout le
 * reste (autre option, autre gamme, valeur qui n'est pas une liste) est ignoré. Rien ne change au prix : elles ne sont jamais facturées.
 */
export function inclusRetires(p) {
  const inc = optionsDeGamme(p && p.gamme, p), L = p && Array.isArray(p.inclus_retires) ? p.inclus_retires : [];
  return inc.filter(id => L.includes(id));
}

/** Options qui vendent ou encaissent en ligne (même liste que site.js › VENTE et acces.js › ACC_OPTIONS_VENTE). */
export const OPTIONS_VENTE = Object.freeze(["boutique", "paiements"]);
const modeleDe = (cat, p) => (p && typeof p.depart === "string" ? (cat.templates || []).find(x => x.id === p.depart) || null : null);
/** Options sans lesquelles le modèle n'a plus de sens (catalogue : templates[].requises, ex. la Boutique de la boutique en livraison directe). */
const requisesDe = (cat, p) => { const t = modeleDe(cat, p); return t && t.requises && typeof t.requises === "object" ? Object.keys(t.requises) : []; };
/** Projet sur mesure sans gamme (assistant du site, « J'ai un besoin particulier ») : toujours à l'étude, chiffré par des lignes d'ajustement. */
export const PARTICULIER = "particulier";
export const estParticulier = p => !!(p && p.depart === PARTICULIER);
/** Site produit par LMS (gamme, options, mise en ligne) : ni marque seule, ni projet sur mesure sans gamme, ni site actuel déménagé tel quel ou à l'étude. */
const estSite = p => { const ex = modeExistant(p); return !!(p && p.depart && p.depart !== "marque" && !(estParticulier(p) && !p.gamme) && ex !== "demenager" && ex !== "etude"); };
/** Forfaits qui hébergent le site (catalogue : existant.hebergent ; le forfait annuel). */
const hebergent = cat => (cat.existant || {}).hebergent || ["annuel"];
const plansDe = p => (Array.isArray(p && p.forfaits_mensuels) ? p.forfaits_mensuels : []);
/** La demande a un forfait qui héberge le site (le forfait annuel ; avant : Hébergement ou Tranquillité, catalogue : existant.hebergent). */
const avecHebergement = (cat, p) => plansDe(p).some(id => hebergent(cat).includes(id));
/**
 * Grille 3, site produit par LMS sans le forfait annuel : rien n'est mis en ligne. Après l'approbation et le solde, la production
 * reçoit clients/<demande>/remise.json (jamais mise_en_ligne.json), fait l'archive du site, puis écrit le retour fichiers_remis : le
 * client la télécharge sur sa page de suivi (retours.js). Promesse : catalogue, forfaits[annuel].sans ; conditions, art. 6.
 */
export const remiseDesFichiers = (cat, p) => grille3(p) && estSite(p) && typeof p.gamme === "string" && !!p.gamme && !avecHebergement(cat, p);
/** Forfaits mensuels qui travaillent dans le site lui-même (catalogue : forfaits[].exige_annuel, le Référencement local) : jamais sans le forfait annuel. */
export const forfaitsExigeantAnnuel = (cat, p) => [...new Set(plansDe(p))].filter(id => ((cat.forfaits || []).find(f => f.id === id) || {}).exige_annuel === true);
/**
 * Ce qui passe par le serveur de LMS dans le site commandé, et ne fonctionne donc pas ailleurs (remise des fichiers, fin du forfait
 * annuel) : l'envoi des formulaires (tout site en a un : contact, demande de soumission, de rendez-vous…), les rendez-vous en ligne,
 * les paiements et la boutique. Le calcul de soumission est fait en code dans la page (lms-sites, D.3) : il fonctionne partout.
 * Options payées, ou comprises dans la gamme et gardées par le client. Rend des libellés, dans cet ordre.
 */
export function fonctionsServeur(cat, p) {
  if (!estSite(p)) return [];
  const gardees = optionsDeGamme(p.gamme, p).filter(id => !inclusRetires(p).includes(id));
  const L = new Set([...optionsEffectives(cat, p).opts, ...gardees]);
  return ["l'envoi des formulaires (contact, demande de soumission)", ...(L.has("rdv") ? ["les rendez-vous en ligne"] : []),
    ...(L.has("boutique") ? ["la boutique et ses paiements"] : L.has("paiements") ? ["les paiements en ligne"] : [])];
}

/**
 * Options facturées d'une demande : exactement celles que le client a gardées, sans doublon. Celles d'un modèle (inclus) sont des
 * recommandations cochées d'avance sur le site, que le client peut décocher : jamais rajoutées. Exceptions, les mêmes que le site :
 *  - option déjà comprise dans la gamme (OPTIONS_DE_GAMME, ex. Rédaction en Haut de gamme) : jamais facturée deux fois, qu'elle soit
 *    envoyée dans options ou non, gardée ou retirée par le client (inclus_retires, inclusGamme : seulement pour la production) ;
 *  - option requise par le modèle (templates[].requises, ex. Boutique de la boutique en livraison directe) : toujours là (site.js › requises) ;
 *  - site actuel refait : l'option Migration (reprise des textes et des photos) est toujours comprise.
 * Rend { opts, ajoutees } : ajoutees = options requises ou Migration absentes de la demande (ajoutées d'office).
 */
export function optionsEffectives(cat, p) {
  p = p || {};
  const mig = modeExistant(p) === "refaire" ? (((cat.existant || {}).buts || []).find(b => b.id === "refaire") || {}).option || "migration" : null;
  const deGamme = optionsDeGamme(p.gamme, p);
  const opts0 = [...new Set(Array.isArray(p.options) ? p.options : [])].filter(id => !deGamme.includes(id));
  const ajoutees = [...requisesDe(cat, p), ...(mig ? [mig] : [])].filter((id, i, a) => !opts0.includes(id) && a.indexOf(id) === i);
  const req = ajoutees.filter(id => id !== mig);
  return { opts: [...req, ...opts0, ...ajoutees.filter(id => id === mig)], ajoutees };
}

/**
 * Mise en ligne d'un site, selon la même règle que l'assistant du site (site.js › melDe).
 * Grille 3 : elle est comprise avec le forfait annuel (domaine, hébergement), jamais facturée à part :
 *  - sans forfait annuel : aucune mise en ligne par LMS (null) ; le client reçoit les fichiers de son site (catalogue : forfaits[annuel].sans) ;
 *  - vente en ligne (option Boutique ou Paiements, payée ou comprise dans la gamme et gardée) : niveau « boutique » (conditions de
 *    vente, retours, TPS et TVQ sur les reçus, paiement branché, achat-test) ; sinon niveau « legale » (pages légales complètes).
 * Demandes d'avant : la mise en ligne payée suit la vente en ligne (boutique avec Boutique ou Paiements ; sinon pas de boutique).
 * Hors site (marque, site actuel déménagé ou à l'étude) et après l'étude de la production (panier_client) : inchangée.
 * Une mise en ligne inconnue reste telle quelle (lignesProjet la refuse : 400).
 * Rend { mise_en_ligne, demandee, vente } : demandee = celle de la demande ; vente = options qui vendent.
 */
export function miseEnLigneCoherente(cat, p) {
  const m = p && p.mise_en_ligne != null ? p.mise_en_ligne : null, MEL = cat.mise_en_ligne.forfaits.map(f => f.id);
  if (!estSite(p) || p.panier_client || (m !== null && !MEL.includes(m))) return { mise_en_ligne: m, demandee: m, vente: [] };
  if (grille3(p)) {
    const gardees = optionsDeGamme(p.gamme, p).filter(id => !inclusRetires(p).includes(id));
    const vente = [...new Set([...optionsEffectives(cat, p).opts, ...gardees])].filter(id => OPTIONS_VENTE.includes(id));
    const annuel = plansDe(p).some(id => hebergent(cat).includes(id));
    return { mise_en_ligne: !annuel ? null : vente.length && MEL.includes("boutique") ? "boutique" : "legale", demandee: m, vente, sans_forfait: !annuel };
  }
  const vente = optionsEffectives(cat, p).opts.filter(id => OPTIONS_VENTE.includes(id));
  if (vente.length && m !== "boutique" && MEL.includes("boutique")) return { mise_en_ligne: "boutique", demandee: m, vente };
  if (!vente.length && m === "boutique" && MEL.includes("legale")) return { mise_en_ligne: "legale", demandee: m, vente };
  return { mise_en_ligne: m, demandee: m, vente };
}

/** Forfaits qui travaillent sur le site ou les comptes du client chaque mois (accès requis). */
const FORFAITS_ACCES = ["seo", "reseaux", "croissance"];      // « croissance » : forfait d'avant la grille 3, gardé pour ses abonnés
/** Provinces et territoires, pour l'alerte d'un client établi hors du Québec (mêmes noms que soumission.js › ADR_NOMS). */
const ALERTE_PROVINCES = { QC: "Québec", ON: "Ontario", NL: "Terre-Neuve-et-Labrador", NS: "Nouvelle-Écosse", PE: "Île-du-Prince-Édouard", NB: "Nouveau-Brunswick",
  MB: "Manitoba", SK: "Saskatchewan", AB: "Alberta", BC: "Colombie-Britannique", NT: "Territoires du Nord-Ouest", NU: "Nunavut", YT: "Yukon" };
/**
 * Points à vérifier par LMS et la production (avis à NOTIFIER, commande.json et etude.json › alertes) : ce que le serveur a
 * corrigé d'office dans une demande que le configurateur n'aurait pas envoyée, et ce qui n'est pas une erreur mais demande une
 * action (forfait mensuel sans hébergement chez LMS ; client établi hors du Québec avec la mise en ligne légale ou boutique, dont les
 * gabarits légaux sont écrits pour le Québec). region : la province de la demande (demandes.region, qui suit l'adresse d'affaires au
 * Québec et en Ontario ; à défaut, p.region du configurateur) ; p.adresse_affaires.province compte aussi (une adresse hors QC et ON
 * garde la région choisie). Liste vide : rien à signaler.
 */
export function alertesCommande(cat, p, region = null) {
  if (!p || typeof p !== "object") return [];
  const A = [], OPT = Object.create(null); cat.options.forEach(g => g.items.forEach(o => { OPT[o.id] = o; }));
  const MEL = Object.fromEntries(cat.mise_en_ligne.forfaits.map(f => [f.id, f])), PL = Object.fromEntries(cat.forfaits.map(f => [f.id, f]));
  const nomO = id => (OPT[id] ? OPT[id].nom : id), nomM = id => (id && MEL[id] ? MEL[id].nom : "aucune");
  if (estSite(p) && !p.panier_client) {
    const t = modeleDe(cat, p);
    for (const id of optionsEffectives(cat, p).ajoutees.filter(id => requisesDe(cat, p).includes(id)))
      A.push(`${nomO(id)} ajoutée d'office : elle est nécessaire au modèle « ${t.metier} » (${t.requises[id]}), et la demande ne l'avait pas. Le configurateur la verrouille : demande à vérifier avec le client.`);
    const mc = miseEnLigneCoherente(cat, p);
    if (grille3(p)) {
      // comprise avec le forfait annuel : rien n'est facturé, mais la production doit savoir quel niveau produire
      if (mc.mise_en_ligne && mc.demandee && mc.mise_en_ligne !== mc.demandee) A.push(`Mise en ligne à produire : ${nomM(mc.mise_en_ligne)} (demandée : ${nomM(mc.demandee)})${mc.vente.length ? `, à cause de la vente en ligne (${mc.vente.map(nomO).join(", ")})` : " : aucune option ne vend en ligne"}. L'assistant du site envoie toujours le bon niveau : demande à vérifier avec le client.`);
    } else if (mc.mise_en_ligne !== mc.demandee) A.push(mc.mise_en_ligne === "boutique"
      ? `Mise en ligne facturée : ${nomM("boutique")} (demandée : ${nomM(mc.demandee)}). La vente en ligne (${mc.vente.map(nomO).join(", ")}) exige les conditions de vente, les taxes sur les reçus et le paiement branché. Le configurateur ne permet pas cette combinaison : demande à vérifier avec le client.`
      : `Mise en ligne facturée : ${nomM("legale")} (demandée : ${nomM(mc.demandee)}). Aucune option ne vend en ligne (Boutique ou Paiements) : rien à brancher. Le configurateur ne permet pas cette combinaison : demande à vérifier avec le client.`);
  }
  const plans = [...new Set(Array.isArray(p.forfaits_mensuels) ? p.forfaits_mensuels : [])].filter(id => typeof id === "string" && Object.prototype.hasOwnProperty.call(PL, id));
  const heb = hebergent(cat), hebNoms = heb.filter(id => PL[id]).map(id => PL[id].nom).join(" ou ");
  const acces = plans.filter(id => FORFAITS_ACCES.includes(id));
  if (remiseDesFichiers(cat, p)) {
    // grille 3 sans forfait annuel : remise des fichiers (le Référencement local est refusé à la commande : lignesProjet)
    A.push(`Sans le ${(hebNoms || "forfait annuel").toLowerCase()} : le client a choisi de ne pas le prendre. Aucune mise en ligne par LMS, aucun nom de domaine, aucune surveillance, aucune statistique. ` +
      `Après l'approbation et le solde, le serveur écrit clients/<demande>/remise.json (jamais mise_en_ligne.json) : faire l'archive du site dans clients/<demande>/remise/, puis écrire le retour fichiers_remis ; ` +
      `le client la télécharge sur sa page de suivi et reçoit le courriel de remise (ce qui ne fonctionnera pas ailleurs : ${comprisListe(fonctionsServeur(cat, p))}).` +
      (plans.length ? ` Forfaits mensuels (${plans.map(id => PL[id].nom).join(", ")}) : démarrés par le retour fichiers_remis.` : ""));
  } else if (!plans.some(id => heb.includes(id))) {
    if (acces.length) A.push(`Forfait ${acces.map(id => PL[id] ? PL[id].nom : id).join(" et ")} sans forfait qui héberge le site (${hebNoms}) : le site reste chez l'hébergeur du client, ce n'est pas une erreur. Avant le premier mois, demander au client l'accès à son site (publier la page ou l'article du mois, ajouter les liens) et le nom de son hébergeur, ou lui proposer le forfait annuel.`);
    else if (estSite(p) && !grille3(p)) A.push(`Aucun forfait qui héberge le site (${hebNoms}) : personne ne paie l'hébergement ni le renouvellement du domaine après la première année. Demander au client où le site sera hébergé, ou lui proposer l'Hébergement, avant la mise en ligne.`);
  }
  // Client établi hors du Québec, mise en ligne légale ou boutique (celle qui est facturée) : les gabarits légaux (lms-sites, annexe A.1 à A.4)
  // sont écrits pour le Québec (Loi 25, Commission d'accès à l'information, LPC) : décision humaine (PROCEDURES de lms-sites, A.1 « Hors gabarit »).
  const mel = estSite(p) ? miseEnLigneCoherente(cat, p).mise_en_ligne : p.mise_en_ligne;
  const code = x => (typeof x === "string" && Object.prototype.hasOwnProperty.call(ALERTE_PROVINCES, x) ? x : null);     // jamais un texte arbitraire de la requête
  const reg = code(region) || (region == null ? code(p.region) : null);
  const prov = p.adresse_affaires && typeof p.adresse_affaires === "object" ? code(p.adresse_affaires.province) : null;
  const hors = [...new Set([prov, reg].filter(x => x && x !== "QC"))];
  if (hors.length && (mel === "legale" || mel === "boutique"))
    A.push(`Client établi hors du Québec (${hors.map(x => ALERTE_PROVINCES[x]).join(", ")}${prov && prov !== "QC" ? ", selon son adresse d'affaires" : ""}) avec la ${nomM(mel).replace(/^M/, "m")} : les gabarits légaux (politique de confidentialité, mentions légales${mel === "boutique" ? ", conditions de vente" : ""}) sont écrits pour le Québec (Loi 25${mel === "boutique" ? ", Loi sur la protection du consommateur" : ""}). Décision humaine : hors gabarit (annexe A.1 de lms-sites) ; ne rien rédiger de plus, produire l'aperçu avec les gabarits tels quels et le dire à Simon avant le site_pret. Simon décide (gabarits tels quels, ou texte revu par un juriste).`);
  return A;
}

/**
 * Modèle choisi et ses options recommandées (inclus) : celles que le client a gardées, celles qu'il a retirées. null hors modèle.
 * Pour la production (commande.json) et l'avis à LMS : le modèle est produit sans les sections des options retirées ; sans_option
 * donne, pour chaque option retirée, ce que le site fait à la place (texte du configurateur, catalogue templates[].sans_option).
 * Une option requise par le modèle (templates[].requises) n'est jamais retirée.
 */
export function optionsModele(cat, p) {
  const t = modeleDe(cat, p);
  if (!t) return null;
  const OPT = Object.create(null); cat.options.forEach(g => g.items.forEach(o => { OPT[o.id] = o; }));
  const choisies = optionsEffectives(cat, p).opts, deGamme = optionsDeGamme(p.gamme, p);
  const inclus = (t.inclus || []).filter(id => OPT[id]);
  const retirees = inclus.filter(id => !choisies.includes(id) && !deGamme.includes(id));
  const sans = t.sans_option && typeof t.sans_option === "object" ? t.sans_option : {};
  return { id: t.id, nom: `${t.metier} : ${t.type}`, recommandees: inclus, gardees: inclus.filter(id => !retirees.includes(id)), retirees,
    retirees_noms: retirees.map(id => OPT[id].nom), sans_option: Object.fromEntries(retirees.filter(id => typeof sans[id] === "string").map(id => [id, sans[id]])) };
}

/**
 * Gamme d'un site et les options qu'elle comprend sans coût (OPTIONS_DE_GAMME, ex. Rédaction et Version anglaise en Haut de gamme) :
 * gardées ou retirées par le client. null hors site, ou si la gamme n'en comprend aucune. Pour la production (commande.json et
 * etude.json › gamme) et l'avis à LMS : une option retirée ne se fait pas (anglais : site en français seulement ; redaction : le client
 * fournit ses textes, on les met en page) ; sans_inclus = la phrase que le client a lue dans le configurateur (catalogue gammes[].sans_inclus).
 * Le prix ne change jamais : ni gardées ni retirées, elles ne sont facturées (optionsEffectives).
 */
/**
 * Textes d'une gamme sur ses options comprises (gammes[].sans_inclus, desc_inclus). Demande d'avant la grille 3 : plus ceux de l'offre
 * d'alors, gardés à part dans le catalogue (avant_grille3.gammes : le modèle 3D de base, option avancée du Haut de gamme d'alors).
 */
export function textesGamme(cat, g, p, cle) {
  const o = x => (x && typeof x === "object" && !Array.isArray(x) ? x : {});
  const avant = grille3(p) ? {} : o(o(o(o(cat.avant_grille3).gammes)[g && g.id])[cle]);
  return { ...avant, ...o(g && g[cle]) };
}
export function inclusGamme(cat, p) {
  if (!p || typeof p !== "object" || !estSite(p)) return null;
  const OPT = Object.create(null); cat.options.forEach(g => g.items.forEach(o => { OPT[o.id] = o; }));
  const g = (cat.gammes || []).find(x => x.id === p.gamme), inc = optionsDeGamme(p.gamme, p).filter(id => OPT[id]);
  if (!g || !inc.length) return null;
  const ret = inclusRetires(p).filter(id => inc.includes(id)), sans = textesGamme(cat, g, p, "sans_inclus");
  return { id: g.id, nom: g.nom, ...(avanceeDe(p) ? { avancee: avanceeDe(p) } : {}), inclus: inc, inclus_gardes: inc.filter(id => !ret.includes(id)), inclus_retires: ret, inclus_retires_noms: ret.map(id => OPT[id].nom),
    sans_inclus: Object.fromEntries(ret.filter(id => typeof sans[id] === "string").map(id => [id, sans[id]])) };
}

/** Ligne de l'avis à LMS (nouvelle demande, demande à l'étude) quand le client a retiré une option comprise dans sa gamme ; "" sinon. */
export const ligneInclusRetires = gi => (gi && gi.inclus_retires.length
  ? `Compris dans le ${gi.nom}, retiré par le client (prix inchangé, à ne pas produire) : ${gi.inclus_retires.map((id, i) => id === gi.avancee
    ? `${nomCompris(id, true)} (option avancée choisie${gi.sans_inclus[id] ? ` ; « ${gi.sans_inclus[id]} »` : ""})`
    : gi.inclus_retires_noms[i] + (gi.sans_inclus[id] ? ` (« ${gi.sans_inclus[id]} »)` : "")).join(", ")}` : "");
/** Ligne de l'avis à LMS (nouvelle demande, demande à l'étude) : ce que la gamme comprend et qui est à produire, avec l'option avancée choisie ; "" sinon. */
export const ligneInclusGardes = gi => (gi && gi.inclus_gardes.length
  ? `Compris dans le ${gi.nom} (à produire, sans frais) : ${gi.inclus_gardes.map(id => nomCompris(id, true) + (id === gi.avancee ? " (option avancée choisie)" : "")).join(", ")}` : "");

/**
 * Nom court et genre de chaque option comprise dans une gamme (OPTIONS_DE_GAMME, AVANCEE_DE_GAMME), pour dire ce que la ligne de la gamme
 * comprend. Le modèle 3D compris est « de base » (catalogue : gammes[].inclus et desc_inclus), pas l'option payante « Modèle 3D interactif ».
 */
const NOMS_COMPRIS = Object.freeze({ redaction: ["rédaction des textes", "f"], anglais: ["version anglaise", "f"], rdv: ["rendez-vous en ligne", "m"], soumission: ["soumission avec calcul", "f"],
  paiements: ["paiements et dépôts", "m"], modele3d: ["modèle 3D de base", "m"] });
const nomCompris = (id, majuscule = false) => { const n = (NOMS_COMPRIS[id] || [String(id)])[0]; return majuscule ? n.charAt(0).toUpperCase() + n.slice(1) : n; };
const comprisFem = id => (NOMS_COMPRIS[id] || [])[1] === "f";
const comprisListe = (L, et = "et") => (L.length > 1 ? L.slice(0, -1).join(", ") + ` ${et} ` + L.at(-1) : L[0] || "");
/**
 * Libellé de la ligne de la gamme (soumission, exemplaire du contrat, factures Stripe, avis à LMS, commande.json), figé avec elle :
 * ce que la gamme comprend selon les choix du client (option avancée : projet.avancee) et ce qu'il a retiré (inclusGamme).
 *   « Design : gamme Haut de gamme (rédaction des textes, version anglaise et rendez-vous en ligne compris) »
 *   « Design : gamme Haut de gamme (rédaction des textes et modèle 3D de base compris, sans version anglaise) »
 * Gamme qui ne comprend aucune option : « Design : gamme Essentiel », comme avant.
 */
export function nomLigneGamme(cat, g, p) {
  const base = `Design : gamme ${g.nom}`, gi = p && p.gamme === g.id ? inclusGamme(cat, p) : null;
  if (!gi) return base;
  // grille 3 : les fonctions du modèle dont le client n'a pas besoin ne sont pas nommées (il ne les a jamais demandées)
  const G = gi.inclus_gardes, R = grille3(p) ? gi.inclus_retires.filter(id => !FONCTIONS.includes(id)) : gi.inclus_retires;
  if (!G.length && !R.length) return base;
  const compris = G.length ? `${comprisListe(G.map(id => nomCompris(id)))} ${G.every(comprisFem) ? (G.length > 1 ? "comprises" : "comprise") : "compris"}` : "";
  return `${base} (${[compris, R.length ? "sans " + comprisListe(R.map(id => nomCompris(id)), "ni") : ""].filter(Boolean).join(", ")})`;
}

/**
 * Conditions de service et de vente d'une commande (LPC, art. 54.6 et 54.7) : la version notée avec ses prix figés (figer.js),
 * sinon celle en vigueur (catalogue › entreprise.legal_maj), et son adresse permanente (tools/build.py la publie et la fige).
 */
export const CONDITIONS_BASE = "https://lmsdigital.ca/conditions-";
export function conditionsVersion(cat, d) {
  const f = d && d.fige && d.fige.conditions, v = typeof f === "string" && /^\d{4}-\d{2}-\d{2}$/.test(f) ? f : cat.entreprise.legal_maj;
  return { version: v, url: CONDITIONS_BASE + v + ".html" };
}

/**
 * Ce que comprend une ligne (LPC, art. 54.4 d), en une ligne, d'après le catalogue : gamme, option, mise en ligne, forfait de marque
 * (la Trousse avec le nom du logo commandé), forfait mensuel. "" pour un ajustement. p : le projet (d.donnees).
 */
export function descriptionLigne(cat, cle, p) {
  const k = String(cle || ""), m = k.match(/^(gamme|opt|mel|marque)_(.+)$/) || k.match(/^lms_(forfait|opt)_(.+?)_(?:(?:mensuel_)?(?:lancement|regulier)|mensuel|annuel)$/);
  if (!m) return "";
  const [, t, id] = m, un = (L, x) => (L || []).find(o => o && o.id === x);
  if (t === "forfait") return (un(cat.forfaits, id) || {}).texte || "";
  if (k.startsWith("lms_")) return "";                                           // frais mensuels d'une option : décrite avec sa ligne
  if (t === "gamme") {
    // comprises dans la gamme mais retirées par le client (inclusGamme) : la phrase qu'il a lue à la place (« Votre site sera en français seulement. »)
    const gi = p && p.gamme === id ? inclusGamme(cat, p) : null, OPT = Object.create(null); cat.options.forEach(g => g.items.forEach(o => { OPT[o.id] = o; }));
    const g = un(cat.gammes, id) || {}, ret = gi ? gi.inclus_retires.filter(x => OPT[x]) : [];
    // Ce que la gamme comprend toujours (gammes[].base), ce que le client garde de ses options comprises, puis la phrase lue à la place
    // d'une option retirée. Grille 3 : les fonctions du modèle dont il n'a pas besoin ne sont pas nommées (il ne les a jamais demandées).
    const maj = x => x.charAt(0).toUpperCase() + x.slice(1), gardees = gi ? gi.inclus_gardes : [], muettes = grille3(p) ? FONCTIONS : [];
    // demande d'avant la grille 3 : l'option avancée choisie, avec ce qu'elle comprend (gammes[].desc_inclus, le texte lu dans le configurateur)
    const descs = textesGamme(cat, g, p, "desc_inclus");
    const avDesc = x => { const di = typeof descs[x] === "string" ? descs[x].replace(/\.$/, "") : ""; return di ? " : " + di.charAt(0).toLowerCase() + di.slice(1) : ""; };
    return [...(g.base || g.inclus || []), ...gardees.map(x => `${maj(nomCompris(x))} compris${comprisFem(x) ? "e" : ""}${x === (gi && gi.avancee) ? " (option avancée choisie)" + avDesc(x) : ""}`),
      ...ret.filter(x => !muettes.includes(x)).map(r => (gi.sans_inclus[r] || "").replace(/\.$/, "")).filter(Boolean)].join(" · ");
  }
  if (t === "mel") { const f = un(cat.mise_en_ligne.forfaits, id); return f ? `${f.delai} · ${f.texte}${f.comprise ? " Comprise avec le forfait annuel." : ""}` : ""; }
  const fm = (cat.createur_marque.forfaits || []).find(f => (t === "marque" && f.id === id) || (t === "opt" && !k.startsWith("lms_") && f.option === id));
  if (fm) {
    const ds = p && p.marque && p.marque.forfait === fm.id && p.marque.design && typeof p.marque.design.nom === "string" ? p.marque.design.nom.trim().slice(0, 60) : "";
    return [ds ? `Logo « ${ds} »` : "", ...(fm.inclus || [])].filter(Boolean).join(" · ");
  }
  let o = null; for (const g of cat.options || []) o = o || un(g.items, id);
  return o ? o.desc || "" : "";
}

/**
 * Forfait de marque de la commande (createur_marque.forfaits), ou null. aProduire : seulement un forfait fait par la production
 * (Logo express, Image de marque complète : propositions, corrections, fichiers livrés par lien privé), jamais la Trousse
 * (fabriquée dans le navigateur du client). Marque seule ou avec un site.
 */
export function forfaitMarque(cat, p, aProduire = false) {
  const id = p && p.marque && typeof p.marque === "object" ? p.marque.forfait : null;
  const fm = typeof id === "string" ? (cat.createur_marque.forfaits || []).find(f => f.id === id) || null : null;
  return fm && (!aProduire || Number(fm.propositions) > 0) ? fm : null;
}
/** Commande de marque seule (sans site) d'un forfait à produire : questionnaire de marque après le paiement (depart.js), fichiers par lien privé. */
export const marqueAProduire = (cat, p) => !!(p && p.depart === "marque" && forfaitMarque(cat, p, true));
/**
 * Livraison d'un forfait de marque (LPC, art. 54.4 i et j), en une phrase, d'après le catalogue : délais, propositions, séries de
 * corrections, mode de livraison et formats. Page de la soumission (« Avant d'accepter »), exemplaire du contrat, fiche de production.
 * Même contenu que l'article 7 des conditions (tools/build.py › MARQUE_FORFAITS). "" sans forfait de marque.
 * site : marque commandée avec un site, dont le questionnaire de démarrage tient lieu de questionnaire de marque.
 */
export function livraisonMarque(fm, { site = false } = {}) {
  if (!fm || !fm.livraison) return "";
  const formats = (fm.formats || []).join(" ; "), s = n => (n > 1 ? "s" : "");
  if (!(Number(fm.propositions) > 0)) return fm.livraison.charAt(0).toUpperCase() + fm.livraison.slice(1) + (formats ? " : " + formats : "") + ".";
  return `${fm.propositions} proposition${s(fm.propositions)} ${fm.delai} après la réception de votre questionnaire de ${site ? "démarrage" : "marque"}, ${fm.corrections} série${s(fm.corrections)} de corrections, ` +
    `puis les fichiers finaux ${site ? "après votre approbation et le paiement du solde de votre site" : fm.delai_final + " après votre approbation"}, par ${fm.livraison}${formats ? " : " + formats : ""}.`;
}

/**
 * Recalcule les lignes d'une demande à partir du catalogue, comme l'assistant du site : un seul prix par article.
 * Rend { lignes, mensuels, annuels, total, site } : lignes payées une fois (un article compris sans frais reste une ligne à 0 $) ;
 * mensuels : forfaits et frais facturés chaque mois ; annuels : le forfait annuel, facturé chaque année (stripe.js › abonner).
 */
export function lignesProjet(cat, projet, { ajustements = [], fige = null } = {}) {
  if (fige && Array.isArray(fige.lignes)) return lignesFigees(fige, ajustements, cat, projet);
  const p = projet || {};
  // dictionnaires sans prototype : « toString » ou « __proto__ » envoyés comme article sont inconnus (400), pas une ligne sans prix
  const sansProto = o => Object.assign(Object.create(null), o);
  const GAM = sansProto(Object.fromEntries(cat.gammes.map(g => [g.id, g])));
  const OPT = Object.create(null); cat.options.forEach(g => g.items.forEach(o => { OPT[o.id] = o; }));
  const MEL = sansProto(Object.fromEntries(cat.mise_en_ligne.forfaits.map(f => [f.id, f])));
  const FM = sansProto(Object.fromEntries(cat.createur_marque.forfaits.map(f => [f.id, f])));
  const PL = sansProto(Object.fromEntries(cat.forfaits.map(f => [f.id, f])));
  const px = o => o.prix;
  const inconnu = quoi => { throw new ErreurStripe("Article inconnu dans la demande : " + quoi, 400, "article_inconnu"); };
  const lignes = [], mensuels = [], annuels = [];
  const ex = modeExistant(p);
  if (ex) validerExistant(cat, p);
  const site = p.depart && p.depart !== "marque" && ex !== "demenager" && ex !== "etude";
  const particulier = estParticulier(p) && !p.gamme;          // projet sur mesure sans gamme : ses options (prix de départ), puis les ajustements de l'étude
  // Options : exactement celles que le client a gardées, plus les exceptions du site (optionsEffectives : option requise par le
  // modèle, Migration d'un site actuel refait ; jamais une option comprise dans la gamme). Une option envoyée deux fois compte une fois.
  // Mise en ligne d'un site : celle qui suit la vente en ligne (miseEnLigneCoherente, même règle que le configurateur).
  const opts = optionsEffectives(cat, p).opts;
  const mel = site ? miseEnLigneCoherente(cat, p).mise_en_ligne : p.mise_en_ligne;
  const options = () => {
    for (const id of opts) {
      const o = OPT[id] || inconnu("option " + id);
      lignes.push({ cle: "opt_" + o.id, nom: o.nom + (o.des ? " (prix de départ)" : ""), montant: px(o) });
      if (nombre(o.mensuel) && o.mensuel > 0) mensuels.push({ cle: cleMensuelOption(o), nom: o.nom + " (mensuel)", montant: o.mensuel });
    }
  };
  const miseEnLigne = () => { if (mel) { const m = MEL[mel] || inconnu("mise en ligne " + mel); lignes.push({ cle: "mel_" + m.id, nom: m.nom, montant: px(m) }); } };
  const forfaits = () => {
    for (const id of [...new Set(plansDe(p))]) {
      const f = PL[id] || inconnu("forfait " + id);
      (f.periode === "annee" ? annuels : mensuels).push({ cle: cleForfait(f), nom: f.periode === "annee" ? f.nom : "Forfait " + f.nom, montant: px(f) });
    }
  };
  if (particulier) { options(); forfaits(); }
  else if (site) {
    const g = GAM[p.gamme] || inconnu("gamme " + p.gamme);
    // grille 3 : le Référencement local publie chaque mois dans le site ; sans le forfait annuel, le site n'est pas chez LMS (remise des fichiers)
    const exige = grille3(p) && !avecHebergement(cat, p) ? forfaitsExigeantAnnuel(cat, p) : [];
    if (exige.length) throw new ErreurStripe(`${exige.map(id => PL[id].nom).join(", ")} : offert avec le forfait annuel seulement (il publie dans le site, hébergé chez LMS).`, 400, "forfait_sans_annuel");
    lignes.push({ cle: "gamme_" + g.id, nom: nomLigneGamme(cat, g, p), montant: px(g) });      // ce que la gamme comprend, selon les choix du client
    options(); miseEnLigne(); forfaits();
  } else if (ex === "demenager") {
    // Site actuel déménagé tel quel : il reste en ligne chez LMS seulement avec un forfait qui l'héberge.
    const heb = hebergent(cat);
    if (!(Array.isArray(p.forfaits_mensuels) && p.forfaits_mensuels.some(id => heb.includes(id))))
      throw new ErreurStripe("Site actuel déménagé : il faut un forfait qui l'héberge (" + heb.join(" ou ") + ").", 400, "existant_hebergement");
    options(); miseEnLigne(); forfaits();
  }
  if (p.marque && p.marque.forfait) {
    const f = FM[p.marque.forfait] || inconnu("forfait de marque " + p.marque.forfait);
    lignes.push({ cle: f.option ? "opt_" + f.option : "marque_" + f.id, nom: `Marque : ${f.nom}`, montant: px(f) });
  }
  for (const [i, a] of (validerAjustements(ajustements) || []).entries()) lignes.push({ cle: "ajustement_" + (i + 1), nom: a.nom, montant: a.montant, ajustement: true });
  const total = Math.round(lignes.reduce((s, l) => s + l.montant, 0) * 100) / 100;
  return { lignes, mensuels, annuels, total, site: !!site };
}

/** Lignes figées à l'émission de la soumission (figer.js), plus les ajustements de /admin : le catalogue du jour ne compte plus.
 *  Soumission figée avant que le libellé de la gamme dise ce qu'elle comprend (19 déc. 2026) : son libellé nu (« Design : gamme Haut de
 *  gamme ») devient celui d'aujourd'hui (nomLigneGamme : l'option avancée choisie, les retraits), d'après le projet ; le prix ne bouge pas. */
function lignesFigees(fige, ajustements, cat, p) {
  const desc = l => (typeof l.desc === "string" ? { desc: l.desc } : {});        // description figée avec la ligne (figer.js), s'il y en a une
  const nom = l => { const g = cat && p && typeof l.cle === "string" && l.cle.startsWith("gamme_") ? (cat.gammes || []).find(x => "gamme_" + x.id === l.cle) : null;
    return g && l.nom === `Design : gamme ${g.nom}` ? nomLigneGamme(cat, g, p) : l.nom; };
  const lignes = fige.lignes.map(l => ({ cle: l.cle, nom: nom(l), montant: l.montant, ...desc(l) }));
  const rec = m => ({ cle: m.cle, nom: m.nom, montant: m.montant, produit: m.produit, fige: true, ...desc(m) });
  const mensuels = (fige.mensuels || []).map(rec), annuels = (fige.annuels || []).map(rec);
  for (const [i, a] of (validerAjustements(ajustements) || []).entries()) lignes.push({ cle: "ajustement_" + (i + 1), nom: a.nom, montant: a.montant, ajustement: true });
  return { lignes, mensuels, annuels, total: Math.round(lignes.reduce((s, l) => s + l.montant, 0) * 100) / 100, site: !!fige.site, fige: true };
}

/** Part d'une ligne, en cents, selon le type de facture. Dépôt + solde = total exact, au cent près. */
export function part(montant, type) {
  const c = cents(montant), depot = Math.round(c / 2);
  return type === "depot" ? depot : type === "solde" ? c - depot : c;
}

/** Taxes de montants en cents, arrondies ligne par ligne, comme Stripe (chaque ligne d'une facture a ses taxes). taux : [[nom, pct], …]. */
export const taxesLignes = (taux, montantsCents) => taux.map(([nom, pct]) => ({ nom, pct, montant: montantsCents.reduce((t, m) => t + Math.round(m * pct / 100), 0) }));
/**
 * Les factures d'une commande, en cents, exactement comme facturer() les crée : un site paie un dépôt puis un solde (type « depot » :
 * moitié de chaque ligne, part()), une marque ou un site actuel déménagé paie tout d'un coup (« complet »), chaque facture avec ses
 * taxes arrondies ligne par ligne. SEUL calcul des montants promis au client (soumission.js › chiffrer : page, courriels, contrat,
 * avis à LMS ; figer.js : prix figés ; retours.js : solde annoncé). Le total du contrat est la SOMME DES FACTURES et ses taxes, celles
 * des deux factures additionnées : dépôt + solde = total, au cent près. (Taxées une seule fois sur la ligne entière, les taxes
 * différaient de 1 à 5 ¢ de celles des deux moitiés : le client payait plus que le total écrit dans son contrat.)
 * montants : montants des lignes en dollars, rabais négatifs compris. Rend { sous, tx, total, premier, solde } ; premier et solde :
 * { sous, tx, total } de chaque facture (solde à 0 pour un paiement complet).
 */
export function facturesCents(taux, montants, type) {
  const somme = a => a.reduce((t, x) => t + x, 0);
  const facture = t => { const p = montants.map(m => part(m, t)), tx = taxesLignes(taux, p); return { sous: somme(p), tx, total: somme(p) + somme(tx.map(x => x.montant)) }; };
  const premier = facture(type === "depot" ? "depot" : "complet"), solde = type === "depot" ? facture("solde") : { sous: 0, tx: taxesLignes(taux, []), total: 0 };
  return { sous: premier.sous + solde.sous, tx: premier.tx.map((x, i) => ({ ...x, montant: x.montant + solde.tx[i].montant })), total: premier.total + solde.total, premier, solde };
}

/* ------------------------------------------------------------------ factures */
export async function tauxTaxes(env, region) {
  const voulus = TAXES[region] || TAXES.QC;
  const r = await appel(env, "GET", "tax_rates", { active: "true", limit: 100 });
  const ids = voulus.map(n => (r.data || []).find(t => t.display_name === n && !t.inclusive));
  if (ids.some(t => !t)) throw new ErreurStripe("Taux de taxes introuvables dans Stripe : " + voulus.join(", "), 500, "taxes");
  return ids.map(t => t.id);
}

const courrielValide = s => /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(String(s || ""));

/**
 * Client Stripe de la demande. Adresse d'affaires donnée à l'acceptation (donnees.adresse_affaires, soumission.js) : elle va au client
 * Stripe, qui l'imprime sur ses factures ; sinon, comme avant, la province seulement. Aucun appel de plus : elle part avec la création.
 */
export async function creerClient(env, d) {
  const a = adresseClient(d);
  return appel(env, "POST", "customers", {
    name: d.nom || d.entreprise, email: courrielValide(d.contact) ? d.contact : undefined,
    phone: courrielValide(d.contact) ? undefined : d.contact,
    description: d.entreprise, preferred_locales: ["fr-CA"],
    address: a ? { line1: a.rue, city: a.ville, postal_code: a.code_postal, state: a.province, country: "CA" } : { country: "CA", state: d.region === "ON" ? "ON" : "QC" },
    metadata: { demande: d.id, entreprise: d.entreprise }
  }, { idem: "lms-client-" + d.id + (a ? "-" + a.code_postal.replace(" ", "") : "") });
}
/** Adresse d'affaires gardée avec la demande (forme vérifiée à l'acceptation), ou null. */
function adresseClient(d) {
  const a = d && d.donnees && d.donnees.adresse_affaires;
  const ok = v => typeof v === "string" && v.length > 1 && v.length <= 120;
  return a && typeof a === "object" && ok(a.rue) && ok(a.ville) && /^[A-Z]\d[A-Z] \d[A-Z]\d$/.test(a.code_postal || "") && /^[A-Z]{2}$/.test(a.province || "") ? a : null;
}

const TITRES = {
  depot: "Dépôt de 50 % pour démarrer votre projet",
  solde: "Solde de votre projet, payable avant la mise en ligne",
  complet: "Paiement de votre commande"
};

/**
 * Crée et envoie une facture. d = ligne de la table demandes avec donnees (objet) et client (id Stripe, facultatif).
 * Retourne { facture, client, envoyee }.
 */
export async function facturer(env, cat, d, type, { client, note = "" } = {}) {
  if (!TITRES[type]) throw new ErreurStripe("Type de facture inconnu.", 400, "type");
  const calc = lignesProjet(cat, d.donnees, { ajustements: d.ajustements, fige: d.fige });
  if (!calc.lignes.length) throw new ErreurStripe("Aucun article à facturer pour cette demande.", 400, "vide");
  if (calc.total <= 0) throw new ErreurStripe("Le total après ajustements doit être positif.", 400, "total");
  if (type !== "complet" && !calc.site) throw new ErreurStripe("Une commande de marque seule se facture en un seul paiement (complet).", 400, "type");
  const taxes = await tauxTaxes(env, d.region);
  const cl = client || (await creerClient(env, d)).id;
  const e = cat.entreprise;
  const pied = [
    `${e.raison_sociale} (${e.nom_commercial}) · NEQ ${e.neq} · ${e.adresse}, ${e.ville} (${e.province_code}) ${e.code_postal}`,
    env.TPS_NO ? `TPS : ${env.TPS_NO}` : "", env.TVQ_NO ? `TVQ : ${env.TVQ_NO}` : "",
    (cv => `Conditions (version du ${cv.version}) : ${cv.url}`)(conditionsVersion(cat, d))
  ].filter(Boolean).join("\n");
  const f = await appel(env, "POST", "invoices", {
    customer: cl, collection_method: "send_invoice", days_until_due: 7, currency: "cad", auto_advance: "true",
    pending_invoice_items_behavior: "exclude", default_tax_rates: taxes,
    description: `${TITRES[type]} · ${d.entreprise}` + (note ? `\n\nAprès le paiement, ${note}` : ""), footer: pied,
    custom_fields: [{ name: "Projet", value: d.id }],
    metadata: { demande: d.id, type }
  }, { idem: `lms-facture-${d.id}-${type}` });
  for (const l of calc.lignes) {
    const montant = part(l.montant, type);
    if (montant === 0) continue;                                   // un rabais (montant négatif) est une ligne normale
    const suffixe = type === "depot" ? " · dépôt 50 %" : type === "solde" ? " · solde 50 %" : "";
    await appel(env, "POST", "invoiceitems", {
      customer: cl, invoice: f.id, currency: "cad", amount: montant, description: l.nom + suffixe,
      metadata: { demande: d.id, catalogue: l.cle }
    }, { idem: `lms-ligne-${d.id}-${type}-${l.cle}` });
  }
  const envoyee = courrielValide(d.contact);
  const fin = await appel(env, "POST", `invoices/${f.id}/${envoyee ? "send" : "finalize"}`, {}, { idem: `lms-envoi-${f.id}` });
  return { facture: fin, client: cl, envoyee, total_serveur: calc.total };
}

/**
 * Démarre les abonnements de la demande (prix repérés par leurs clés) : le forfait annuel (facture envoyée chaque année) et les
 * forfaits mensuels (chaque mois). Stripe n'accepte qu'une périodicité par abonnement : un abonnement par périodicité, chacun avec
 * sa clé d'idempotence (lms-abonnement-<demande> pour les mensuels, comme avant ; …-annuel pour l'annuel).
 * Prix figés (d.fige) : le prix Stripe de la clé s'il a encore le montant figé, sinon un prix propre à cet abonnement (price_data).
 * Rend { abonnement, abonnements, client } : abonnements = [{ periode: "annee" | "mois", abonnement }] ; abonnement = le premier.
 */
export async function abonner(env, cat, d, { client } = {}) {
  const calc = lignesProjet(cat, d.donnees, { fige: d.fige });
  const rec = [...(calc.annuels || []).map(m => ({ ...m, inter: "year" })), ...calc.mensuels.map(m => ({ ...m, inter: "month" }))];
  if (!rec.length) throw new ErreurStripe("Aucun forfait annuel ni mensuel dans cette demande.", 400, "vide");
  const r = await appel(env, "GET", "prices", { lookup_keys: rec.map(m => m.cle), active: "true", limit: 100 });
  const parCle = new Map((r.data || []).map(p => [p.lookup_key, p]));
  const item = m => {
    const p = parCle.get(m.cle), montant = cents(m.montant);
    if (p && p.recurring && p.recurring.interval === m.inter && (!m.fige || p.unit_amount === montant)) return { price: p.id };
    if (m.fige && m.produit) return { price_data: { currency: "cad", product: m.produit, unit_amount: montant, recurring: { interval: m.inter }, tax_behavior: "exclusive" } };
    return null;
  };
  const items = rec.map(item);
  const manquants = rec.filter((m, i) => !items[i]).map(m => m.cle);
  if (manquants.length) throw new ErreurStripe("Prix introuvables : synchronisez d'abord le catalogue (" + manquants.join(", ") + ").", 409, "sync");
  const taxes = await tauxTaxes(env, d.region);
  const cl = client || (await creerClient(env, d)).id;
  const abonnements = [];
  for (const [inter, periode, titre, suffixe] of [["year", "annee", "Forfait annuel", "-annuel"], ["month", "mois", "Forfaits mensuels", ""]]) {
    const its = items.filter((x, i) => rec[i].inter === inter);
    if (!its.length) continue;
    const s = await appel(env, "POST", "subscriptions", {
      customer: cl, collection_method: "send_invoice", days_until_due: 7,
      items: its,
      default_tax_rates: taxes, description: `${titre} · ${d.entreprise}`,
      metadata: { demande: d.id, type: "abonnement", periode }
    }, { idem: `lms-abonnement-${d.id}${suffixe}` });
    abonnements.push({ periode, abonnement: s });
  }
  return { abonnement: abonnements[0].abonnement, abonnements, client: cl };
}

/* ------------------------------------------------------------------ webhook */
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
function egal(a, b) {
  if (a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
/** Vérifie l'en-tête Stripe-Signature (HMAC SHA-256, tolérance de 5 minutes). */
export async function verifierSignature(secret, entete, corps, maintenant = Date.now()) {
  secret = String(secret || "").trim();          // un espace ou un saut de ligne copié avec le secret ne doit pas tout bloquer
  if (!secret || !entete) return false;
  const morceaux = String(entete).split(",").map(s => s.trim().split("="));
  const t = Number((morceaux.find(([k]) => k === "t") || [])[1]);
  const v1 = morceaux.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!t || !v1.length || Math.abs(maintenant / 1000 - t) > 300) return false;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const attendu = hex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`${t}.${corps}`)));
  return v1.some(v => egal(v, attendu));
}
