/**
 * LMS Digital — soumission en ligne (lien privé envoyé au client).
 *
 * GET  /s/<jeton>   la soumission, menée en 4 étapes : 1 Vérifier · 2 Accepter · 3 Payer le dépôt · 4 Questionnaire
 *                   (marque seule : 3 Payer · 4 Télécharger pour la Trousse de marque, 4 Questionnaire pour le Logo express et
 *                   l'Image de marque complète : questionnaire de marque, depart.js).
 *                   Un seul gros bouton par état : « Accepter et payer le dépôt », « Payer le dépôt maintenant »,
 *                   « Remplir le questionnaire de démarrage » (ou « Télécharger votre Trousse de marque »).
 * POST /s/<jeton>   acceptation (case « J'accepte » obligatoire) : enregistre l'acceptation, crée la facture
 *                   de dépôt (ou de paiement complet) dans Stripe et renvoie le client vers la page de paiement.
 *                   Soumission déjà acceptée : renvoie vers la page de paiement (la facture est créée au besoin).
 * Les montants affichés suivent le même calcul que les factures (stripe.js › facturesCents : taxes arrondies ligne par ligne sur
 * chaque facture, comme Stripe ; total = dépôt + solde, au cent près).
 */
import { lignesProjet, modeExistant, urlExistant, conditionsVersion, descriptionLigne, forfaitMarque, marqueAProduire, livraisonMarque, taxesLignes, facturesCents } from "./stripe.js";

export const VALIDITE_JOURS = 30;
const escS = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const enDollars = c => new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" }).format(c / 100);
export const dateLongue = iso => new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeZone: "America/Toronto" }).format(new Date(iso));

export function nouveauJeton() {
  return [...crypto.getRandomValues(new Uint8Array(20))].map(b => b.toString(16).padStart(2, "0")).join("");
}
export const jetonValide = j => typeof j === "string" && /^[0-9a-f]{40}$/.test(j);

/** Taux de taxes d'une province : [[nom, pct], …] (Québec par défaut). */
export const tauxDe = (cat, region) => (cat.taxes && cat.taxes[region]) || cat.taxes.QC;
/** Taxes d'une liste de montants en cents, arrondies ligne par ligne (stripe.js › taxesLignes). */
export const taxes = (cat, region, montantsCents) => taxesLignes(tauxDe(cat, region), montantsCents);

/* ------------------------------------------------------------------ adresse d'affaires : elle décide des taxes */
/**
 * ARC, mémorandum TPS/TVH 3-3-6 (lieu de fourniture d'un service) : le service est fourni dans la province de l'adresse d'affaires
 * (ou du domicile) du client obtenue dans le cours normal des affaires ; un courriel ou une adresse IP ne compte pas. On la demande donc
 * à l'acceptation de la soumission, avant toute facture (POST /s/<jeton>, index.js). La province vient de la première lettre du code
 * postal (Postes Canada) et les taxes la suivent : Québec (G, H, J) → TPS + TVQ ; Ontario (K, L, M, N, P) → TVH.
 * Ailleurs au Canada : comportement d'avant gardé (taxes de la province choisie au configurateur, Québec ou Ontario) ; l'adresse est
 * notée telle quelle et LMS est avisé (à valider avec le comptable). Gardée dans demandes.donnees.adresse_affaires, détruite avec la demande.
 */
export const ADR_PROVINCES = { A: "NL", B: "NS", C: "PE", E: "NB", G: "QC", H: "QC", J: "QC", K: "ON", L: "ON", M: "ON", N: "ON", P: "ON", R: "MB", S: "SK", T: "AB", V: "BC", X: "NT", Y: "YT" };
export const ADR_NOMS = { QC: "Québec", ON: "Ontario", NL: "Terre-Neuve-et-Labrador", NS: "Nouvelle-Écosse", PE: "Île-du-Prince-Édouard", NB: "Nouveau-Brunswick",
  MB: "Manitoba", SK: "Saskatchewan", AB: "Alberta", BC: "Colombie-Britannique", NT: "Territoires du Nord-Ouest", NU: "Nunavut", YT: "Yukon" };
/** Code postal canadien → « A1A 1A1 », ou null (lettres D, F, I, O, Q, U jamais utilisées ; W et Z jamais en premier). */
export function adrCodePostal(v) {
  const s = String(v ?? "").toUpperCase().replace(/[\s-]/g, "");
  return /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]\d[ABCEGHJ-NPRSTV-Z]\d$/.test(s) ? s.slice(0, 3) + " " + s.slice(3) : null;
}
/** Province (code) d'un code postal ; X0A, X0B et X0C : Nunavut. */
export function adrProvince(cp) {
  const c = adrCodePostal(cp);
  return c ? (/^X0[ABC]/.test(c) ? "NU" : ADR_PROVINCES[c[0]]) : null;
}
/** Taxes de la soumission : celles de la province de l'adresse au Québec et en Ontario ; ailleurs, la province choisie au départ (comme avant). */
export const adrRegion = (province, regionChoisie) => (province === "QC" || province === "ON" ? province : regionChoisie === "ON" ? "ON" : "QC");
const adrT = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001F\u007F\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
/**
 * Champs « rue », « ville » et « code_postal » d'un formulaire (FormData ou objet) → { adresse, saisie } ou { erreurs, saisie }.
 * saisie : ce que le client a tapé, pour le lui réafficher ; erreurs : un message par champ.
 */
export function adrValider(f) {
  const lire = k => (f && typeof f.get === "function" ? f.get(k) : f ? f[k] : null);
  const saisie = { rue: adrT(lire("rue"), 120), ville: adrT(lire("ville"), 80), code_postal: adrT(lire("code_postal"), 12) };
  const cp = adrCodePostal(saisie.code_postal), erreurs = {};
  if (saisie.rue.length < 4 || !/\d/.test(saisie.rue) || (saisie.rue.match(/\p{L}/gu) || []).length < 2) erreurs.rue = "Indiquez le numéro et la rue (par exemple : 123, rue Principale).";
  if (!/\p{L}{2}/u.test(saisie.ville)) erreurs.ville = "Indiquez la ville.";
  if (!cp) erreurs.code_postal = "À vérifier (ex. : J8Y 1B5).";
  if (Object.keys(erreurs).length) return { erreurs, saisie };
  return { adresse: { rue: saisie.rue, ville: saisie.ville, code_postal: cp, province: adrProvince(cp) }, saisie: { ...saisie, code_postal: cp } };
}
/** Adresse d'affaires gardée avec la demande (donnees.adresse_affaires), revalidée, ou null. */
export function adrDe(d) {
  const a = d && d.donnees && d.donnees.adresse_affaires;
  if (!a || typeof a !== "object") return null;
  const v = adrValider(a);
  return v.adresse ? { ...a, ...v.adresse } : null;
}
/** « 123, rue Principale, Gatineau (QC) J8Y 1B5 » */
export const adrTexte = a => (a ? `${a.rue}, ${a.ville} (${a.province}) ${a.code_postal}` : "");
/** Noms des taxes d'une province, avec leurs taux : « la TPS (5 %) et la TVQ (9,975 %) », « la TVH (13 %) ». */
export function adrNomsTaxes(cat, region) {
  const t = ((cat.taxes && cat.taxes[region]) || cat.taxes.QC).map(([nom, pct]) => `la ${nom} (${String(pct).replace(".", ",")} %)`);
  return t.length > 1 ? t.slice(0, -1).join(", ") + " et " + t.at(-1) : t[0];
}

/** Tout ce qu'affiche la soumission, en cents. Prix figés (d.fige, figer.js) : leurs lignes et leurs taux, plus les ajustements.
 *  Les taux figés valent pour la province où ils ont été figés ; si l'adresse d'affaires mène à une autre province, ceux de cette province.
 *  Montants des factures (stripe.js › facturesCents) : premier = dépôt (ou paiement complet), reste = solde, chacun tel que Stripe le
 *  facture ; total = premier + reste, et tx = taxes des deux factures additionnées (sous + tx = total), au cent près. */
export function chiffrer(cat, d) {
  const f = d.fige && Array.isArray(d.fige.lignes) ? d.fige : null;
  const calc = lignesProjet(cat, d.donnees, { ajustements: d.ajustements, fige: f });
  const taux = f && Array.isArray(f.taux) && (f.region === "ON" ? "ON" : "QC") === (d.region === "ON" ? "ON" : "QC") ? f.taux : tauxDe(cat, d.region);
  const type = calc.site ? "depot" : "complet";
  const lignes = calc.lignes.map(l => ({ ...l, cents: Math.round(l.montant * 100) }));
  const fc = facturesCents(taux, calc.lignes.map(l => l.montant), type);
  const mensuels = calc.mensuels.map(m => ({ ...m, cents: Math.round(m.montant * 100) }));
  const sousM = mensuels.reduce((t, m) => t + m.cents, 0);
  const txM = taxesLignes(taux, mensuels.map(m => m.cents));
  // forfait annuel (facturé chaque année à partir de la mise en ligne) : à part des mensualités, mêmes taxes ligne par ligne
  const annuels = (calc.annuels || []).map(m => ({ ...m, cents: Math.round(m.montant * 100) }));
  const sousA = annuels.reduce((t, m) => t + m.cents, 0);
  const txA = taxesLignes(taux, annuels.map(m => m.cents));
  return { calc, type, lignes, sous: fc.sous, tx: fc.tx, total: fc.total, premier: fc.premier.total, reste: fc.solde.total, mensuels, sousM, txM, totalM: sousM + txM.reduce((t, x) => t + x.montant, 0),
    annuels, sousA, txA, totalA: sousA + txA.reduce((t, x) => t + x.montant, 0) };
}

/**
 * Loi 25, art. 12.1 (dossier de conformité, pièce 06, section 3) : comment le prix est établi, et qui peut revoir la soumission.
 * Étude sur mesure chiffrée par l'outil de production (retours.js : donnees.panier_client) ou soumission calculée par le catalogue.
 * Texte brut (courriels de parcours.js) ; la page l'échappe. acceptee : sans « Rien n'est à payer avant votre acceptation ».
 */
export function soTexteCalcul(cat, d, acceptee = false) {
  const p = (d && d.donnees) || {}, courriel = (cat.contact && cat.contact.courriel) || "info@lmsdigital.ca", nom = (cat.entreprise && cat.entreprise.nom_commercial) || "LMS Digital";
  const revoir = `écrivez à ${courriel} (objet : « Revoir ma soumission »)`;
  if (p.panier_client && typeof p.panier_client === "object") return { titre: "Comment cette soumission a été préparée.",
    texte: `Votre projet sur mesure a été étudié et chiffré par notre outil d'intelligence artificielle, à partir de votre message et de votre panier${p.depart === "existant" && p.existant ? " et de votre site actuel" : ""}, sans intervention humaine. Sur demande, on vous dit quels renseignements ont servi et les principaux facteurs du prix, vous pouvez faire corriger ces renseignements, et le président de ${nom} revoit votre soumission : ${revoir}.${acceptee ? "" : " Rien n'est à payer avant votre acceptation."}` };
  // soumission figée pendant les prix de lancement (avant le 19 déc. 2026) : elle le dit encore ; depuis, un seul prix par article
  const lancement = !!(d.fige && d.fige.periode === "lancement");
  return { titre: "Comment ce prix est calculé.",
    texte: `Ce prix est calculé automatiquement à partir des choix de votre panier${(d.ajustements || []).length ? " et des ajustements indiqués" : ""}, aux ${lancement ? "prix de lancement de notre catalogue (selon la date de réception de votre demande)" : "prix de notre catalogue"}, plus les taxes ${d.region === "ON" ? "de l'Ontario" : "du Québec"}. Sur demande, on vous explique le calcul ligne par ligne, et une personne de notre équipe peut revoir votre soumission : ${revoir}.` };
}

/** Trousse de marque fabriquée dans le navigateur (design enregistré avec la commande). */
const soAvecKit = d => !!(d && d.donnees && d.donnees.marque && d.donnees.marque.forfait === "kit" && d.donnees.marque.design && typeof d.donnees.marque.design === "object");
/** Logo express ou Image de marque complète commandés seuls : questionnaire de marque après le paiement (stripe.js › marqueAProduire). */
const soMarque = d => !!(d && d.donnees && d.donnees.depart === "marque" && d.donnees.marque && d.donnees.marque.forfait && d.donnees.marque.forfait !== "kit");
/** Les 4 étapes du parcours, selon la commande (aussi reprises dans les courriels de parcours.js). */
export function soEtapes(c, d) {
  const site = c.type === "depot";
  return ["Vérifier", "Accepter", site ? "Payer le dépôt" : "Payer", site || soMarque(d) ? "Questionnaire" : soAvecKit(d) ? "Télécharger" : "Démarrage"];
}

/** Conditions de la commande (stripe.js › conditionsVersion) : version, adresse permanente et date en toutes lettres. */
export function soConditions(cat, d) {
  const cv = conditionsVersion(cat, d);
  return { ...cv, date: dateLongue(cv.version + "T12:00:00Z") };
}
/** Description d'une ligne : figée avec elle (figer.js), sinon tirée du catalogue (stripe.js › descriptionLigne). */
export const soDescription = (cat, d, l) => (typeof l.desc === "string" ? l.desc : descriptionLigne(cat, l.cle, (d && d.donnees) || {}));
/** Les phrases de soAnnulation en un texte : la première après « Annulation et remboursement : », les autres en phrases. */
export const soAnnulationTexte = L => L.map((x, i) => (i ? x.charAt(0).toUpperCase() + x.slice(1) : x)).join(". ") + ".";
/**
 * Annulation et remboursement de la commande, en phrases courtes (conditions, art. 8 et 14 ; LPC, art. 54.4 k) : sur la page avant
 * l'acceptation et dans l'exemplaire du contrat envoyé après le paiement (parcours.js). Texte brut.
 */
export function soAnnulation(cat, d, c) {
  const p = (d && d.donnees) || {}, L = [];
  if (c.type === "depot") L.push("avant la réception de votre questionnaire de démarrage, vous pouvez annuler et le dépôt est remboursé en entier ; ensuite, vous pouvez annuler en tout temps : on garde seulement le prix du travail fait et on vous rembourse le reste");
  else if (p.marque && p.marque.forfait && p.marque.forfait !== "kit") L.push("remboursement complet avant le début du travail, qui commence à la réception de votre questionnaire de marque ; ensuite, on garde seulement le prix du travail fait");
  else if (!soAvecKit(d)) L.push("avant le début du travail, vous pouvez annuler et être remboursé en entier ; ensuite, on garde seulement le prix du travail fait");
  if (soAvecKit(d)) L.push("la Trousse de marque est livrée tout de suite après le paiement, à votre demande : une fois ses fichiers téléchargés, elle n'est ni reprise ni remboursée, sauf si elle est défectueuse ou ne correspond pas à la description");
  if (c.lignes.some(l => /^mel_/.test(l.cle))) L.push("les frais payés à des tiers en votre nom, comme l'enregistrement du nom de domaine, ne sont pas remboursables");
  if (c.annuels && c.annuels.length) L.push("le forfait annuel se résilie en tout temps : on vous rembourse les mois entiers qui restent de l'année payée, moins les frais déjà payés à des tiers en votre nom (nom de domaine)");
  if (c.mensuels.length) L.push("les mensualités se résilient en tout temps, sans frais, pour la fin du mois payé");
  return L;
}

const STYLE = `<style>
:root{color-scheme:light;--bg:#F7F7F5;--card:#fff;--ink:#18181B;--ink2:#3F3F46;--mut:#6B6B73;--line:#E6E4DF;--ac:#FF5B23;--acd:#C2410C;--acs:#FFF4EE;--ok:#18794E;--oks:#E9F6EF}
*{box-sizing:border-box;min-width:0}html{-webkit-text-size-adjust:100%}body{margin:0;background:var(--bg);color:var(--ink);font:15.5px/1.55 Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:820px;margin:0 auto;padding:14px 10px 44px}.doc{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px 16px}
@media (min-width:640px){main{padding:32px 20px 64px}.doc{padding:36px 40px}}
.hd{display:flex;justify-content:space-between;align-items:center;gap:12px}
.logo{display:flex;align-items:center;gap:10px;font-weight:700;font-size:17px}.logo i{width:26px;height:26px;border-radius:7px;background:var(--ac);display:inline-block;flex:none}
h1{font-size:clamp(23px,6vw,30px);line-height:1.15;letter-spacing:-.015em;margin:22px 0 6px}.mut{color:var(--mut)}.small{font-size:13.5px}
.meta{margin:0;color:var(--mut);font-size:14.5px}.meta b{color:var(--ink2);font-weight:600}
h2{font-size:17px;line-height:1.3;margin:30px 0 4px}h2+p{margin-top:0}
a{color:var(--acd)}
/* étapes */
.etapes{list-style:none;display:grid;grid-template-columns:repeat(4,1fr);margin:24px -4px 4px;padding:0}
.etapes li{position:relative;text-align:center;font-size:12.5px;line-height:1.3;color:var(--mut);padding:0 3px}
.etapes li::before{content:"";position:absolute;top:15px;left:-50%;width:100%;height:2px;background:var(--line)}.etapes li:first-child::before{display:none}
.etapes li.fait::before,.etapes li.ici::before{background:var(--ok)}
.etapes .n{position:relative;z-index:1;display:flex;align-items:center;justify-content:center;width:32px;height:32px;margin:0 auto 7px;border-radius:50%;background:var(--card);border:2px solid var(--line);font-weight:700;font-size:14px;color:var(--mut)}
.etapes .n svg{width:16px;height:16px}
.etapes .fait{color:var(--ok)}.etapes .fait .n{background:var(--ok);border-color:var(--ok);color:#fff}
.etapes .ici{color:var(--ink);font-weight:650}.etapes .ici .n{background:var(--ink);border-color:var(--ink);color:#fff;box-shadow:0 0 0 4px rgba(24,24,27,.12)}
@media (min-width:640px){.etapes li{font-size:13.5px}}
/* détail */
.projet{margin:22px 0 0;padding:12px 14px;border-radius:12px;background:var(--bg);font-size:14.5px;color:var(--ink2)}
table{width:100%;border-collapse:collapse;margin:6px 0 0;font-variant-numeric:tabular-nums}td{padding:10px 0;border-bottom:1px solid var(--line);vertical-align:top}td:last-child{text-align:right;white-space:nowrap;padding-left:14px}
tr.st td{border-bottom:0;padding:3px 0;color:var(--mut);font-size:14.5px}tr.st1 td{padding-top:11px}
td small.desc{display:block;margin-top:2px;font-size:13px;line-height:1.45;color:var(--mut)}
.nw{white-space:nowrap}.avant{margin:20px 0 0;padding:4px 0 0}.avant h2{margin-top:0}.avant ul.bon li{margin:6px 0}.action .avant{margin:4px 0 14px;padding:0}
tr.tot td{border-top:2px solid var(--ink);border-bottom:0;font-weight:700;font-size:18px;padding-top:12px}
.paie{margin:16px 0 0;border:1px solid var(--line);border-radius:12px;overflow:hidden}
.paie div{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:0 14px;padding:12px 14px}.paie div+div{border-top:1px solid var(--line)}
.paie span:last-child{white-space:nowrap;font-variant-numeric:tabular-nums}.paie .auj{background:var(--acs)}.paie .auj span:first-child{font-weight:600}.paie .auj b{font-size:19px}
.paie small{display:block;font-size:12.5px;color:var(--mut);font-weight:400}
/* action */
.action{margin:24px 0 0;padding:18px 14px;border-radius:14px;background:var(--bg);border:1px solid var(--line)}
.action.haut{margin-top:20px}
@media (min-width:640px){.action{padding:22px 24px}}
.action h2{margin:0 0 4px;font-size:19px}.action p{margin:4px 0 0}
label.ok{display:flex;gap:12px;align-items:flex-start;font-size:15px;cursor:pointer}label.ok input{width:22px;height:22px;margin:1px 0 0;flex:none;accent-color:var(--ink)}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:54px;padding:12px 20px;border-radius:12px;border:0;background:var(--ink);color:#fff;font-family:inherit;font-weight:600;font-size:17px;line-height:1.25;text-align:center;text-decoration:none;cursor:pointer;margin-top:16px}
.btn:hover{background:#000}.btn svg{width:18px;height:18px;flex:none}
.btn .m{display:block;font-size:14.5px;font-weight:500;opacity:.82}.btn .pt{display:none}
@media (min-width:640px){.btn{display:inline-flex;width:auto;min-width:340px}.btn .m{display:inline;font-size:inherit;font-weight:inherit;opacity:1}.btn .pt{display:inline}}
.imp{position:relative;display:inline-flex;align-items:center;min-height:38px;padding:0 12px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--ink);font:inherit;font-size:13.5px;font-weight:600;cursor:pointer}
.imp::after{content:"";position:absolute;left:0;right:0;top:-4px;bottom:-4px}
.btn:focus-visible,.imp:focus-visible,input:focus-visible,a:focus-visible{outline:3px solid var(--acd);outline-offset:2px}
.rassure{list-style:none;margin:16px 0 0;padding:0;display:grid;gap:9px;font-size:14px;color:var(--ink2)}
.rassure li{display:flex;gap:10px;align-items:flex-start}.rassure svg{flex:none;width:18px;height:18px;margin-top:1px;color:var(--ok)}
.valide{margin:14px 0 0;font-size:13.5px;color:var(--mut)}
.etat{border-radius:12px;padding:12px 14px;margin:0 0 4px;background:var(--oks);color:var(--ok);font-weight:600}.err{background:#FDECEC;color:#A11A1F}
/* adresse d'affaires (taxes et facture) */
fieldset.adr{border:0;margin:14px 0 16px;padding:0}.adr legend{padding:0;font-weight:650;font-size:16px}.adr .aide{margin:2px 0 10px;font-size:14px;color:var(--ink2)}
.adr label{display:block;font-size:14px;font-weight:600;margin:10px 0 4px}.adr input{display:block;width:100%;min-height:48px;padding:10px 12px;border:1px solid #8A857B;border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:16px}
.adr input[aria-invalid="true"]{border-color:#A11A1F;box-shadow:0 0 0 1px #A11A1F}.adr .fe{display:block;margin:4px 0 0;font-size:13.5px;color:#A11A1F}
.adr2{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:0 10px}.adr .cp{text-transform:uppercase}
.adr .note{margin:10px 0 0;font-size:12.5px;line-height:1.45;color:var(--mut)}
.avis{border-radius:12px;padding:12px 14px;margin:0 0 14px;background:var(--acs);border:1px solid #F7C3AC;color:var(--ink)}.avis .t{display:block;font-size:16px;margin-bottom:4px}
.avis p{margin:4px 0 0;font-size:14.5px}.avis ul{margin:6px 0 0;padding-left:20px;font-size:14.5px;font-variant-numeric:tabular-nums}.avis li{margin:2px 0}
.lien2{display:inline-block;margin-top:12px;font-size:14.5px}
.suite{margin:6px 0 0;padding-left:22px;color:var(--ink2)}.suite li{margin:5px 0;padding-left:2px}
ul.bon{padding-left:20px;margin:6px 0;font-size:14px;color:var(--ink2)}ul.bon li{margin:4px 0}
.calcul{margin:16px 0 0;font-size:13.5px;color:var(--ink2)}
.parties{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:16px;margin:30px 0 0;padding-top:20px;border-top:1px solid var(--line);font-size:14px}
.parties h2{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--mut);margin:0 0 6px}.parties p{margin:0}
footer{margin-top:20px;text-align:center;font-size:12.5px;color:var(--mut)}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media print{body{background:#fff}main{padding:0}.doc{border:0;padding:0}.np,.action,.etapes{display:none!important}}
</style>`;

function page(titre, corps) {
  return `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><meta name="format-detection" content="telephone=no"><title>${escS(titre)} · LMS Digital</title>${STYLE}</head><body><main>${corps}</main></body></html>`;
}

export function pageMessage(titre, texte) {
  return page(titre, `<div class="doc"><div class="logo"><i></i>LMS Digital</div><h1>${escS(titre)}</h1><p>${texte}</p><p class="mut small">Une question ? Écrivez à <a href="mailto:info@lmsdigital.ca">info@lmsdigital.ca</a> ou appelez au 819 921-2085.</p></div>`);
}

const SVG = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const libelle = (texte, cents) => `<span>${texte}${cents == null ? "" : `<span class="m"><span class="pt"> · </span>${enDollars(cents)}</span>`}</span>`;
const ICO = {
  coche: SVG('<path d="M20 6 9 17l-5-5"/>'),
  cadenas: SVG('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  horloge: SVG('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  crayon: SVG('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  doc: SVG('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>'),
  fleche: SVG('<path d="M5 12h14M13 6l6 6-6 6"/>')
};

/**
 * Champs de l'adresse d'affaires (formulaire d'acceptation). Préremplis avec ce que le client a tapé (saisie), sinon l'adresse déjà
 * gardée avec la demande ; le navigateur les remplit aussi (autocomplete). Trois champs : la province vient du code postal.
 * Avis (Loi 25, art. 8) : à quoi sert l'adresse et combien de temps on la garde.
 */
function champsAdresse(cat, d, saisie, erreurs, changement) {
  const a = saisie || adrDe(d) || {}, er = erreurs || {};
  const champ = (id, nom, etiquette, auto, max, extra = "") => {
    const msg = er[nom];
    return `<label for="adr-${id}">${etiquette}</label><input id="adr-${id}" name="${nom}" autocomplete="${auto}" required maxlength="${max}" value="${escS(a[nom] || "")}"${extra}${msg ? ` aria-invalid="true" aria-describedby="adr-${id}-e"` : ""}>${msg ? `<span class="fe" id="adr-${id}-e">${escS(msg)}</span>` : ""}`;
  };
  return `<fieldset class="adr"><legend>Adresse de facturation (celle de votre entreprise)</legend>
      <p class="aide">Elle paraît sur votre facture, et les taxes suivent sa province.</p>
      ${champ("rue", "rue", "Numéro et rue", "street-address", 120, ' enterkeyhint="next"')}
      <div class="adr2"><div>${champ("ville", "ville", "Ville", "address-level2", 80, ' enterkeyhint="next"')}</div>
      <div>${champ("cp", "code_postal", "Code postal", "postal-code", 7, ' class="cp" autocapitalize="characters" spellcheck="false" enterkeyhint="done"')}</div></div>
      ${changement ? `<input type="hidden" name="taxes" value="${d.region === "ON" ? "ON" : "QC"}">` : ""}
      <p class="note">Votre adresse sert seulement à calculer les taxes et à préparer votre facture. Elle est gardée avec votre demande, et sur la facture le temps qu'exigent les lois fiscales. Voir la <a href="https://lmsdigital.ca/confidentialite.html#recueillis" target="_blank" rel="noopener">politique de confidentialité</a>.</p>
    </fieldset>`;
}
/**
 * Les taxes changent avec la province de l'adresse (changement = { de: région choisie au départ, avant: chiffrage d'avant }) :
 * le nouveau montant est dit clairement avant le paiement ; le client confirme d'un geste (rien n'est accepté ni facturé avant).
 */
function blocChangement(cat, d, c, changement) {
  if (!changement) return "";
  const vers = d.region === "ON" ? "ON" : "QC", de = changement.de === "ON" ? "ON" : "QC", av = changement.avant, site = c.type === "depot";
  const nv = adrNomsTaxes(cat, vers), an = adrNomsTaxes(cat, de), plusieurs = (cat.taxes[vers] || []).length > 1;
  return `<div class="avis" role="alert"><b class="t">Votre adresse est ${vers === "ON" ? "en Ontario" : "au Québec"} : les taxes changent.</b>
      <p>${escS(nv.charAt(0).toUpperCase() + nv.slice(1))} ${plusieurs ? "remplacent" : "remplace"} ${escS(an)} : pour un service, c'est la province de l'adresse de l'entreprise qui compte (Agence du revenu du Canada).</p>
      <ul><li>Total : <b>${enDollars(c.total)}</b> taxes incluses (au lieu de ${enDollars(av.total)})</li>
      <li>${site ? "Dépôt aujourd'hui" : "À payer aujourd'hui"} : <b>${enDollars(c.premier)}</b> (au lieu de ${enDollars(av.premier)})</li>
      ${c.annuels && c.annuels.length ? `<li>Par année : ${enDollars(c.totalA)} taxes incluses (au lieu de ${enDollars(av.totalA)})</li>` : ""}
      ${c.mensuels.length ? `<li>Par mois : ${enDollars(c.totalM)} taxes incluses (au lieu de ${enDollars(av.totalM)})</li>` : ""}</ul>
      <p>Vérifiez votre adresse ci-dessous, puis confirmez.</p></div>`;
}

/**
 * s = { jeton, cree, expire, statut, accepte_le } ; f = facture du premier paiement (facultatif) ; env pour TPS_NO, TVQ_NO, STRIPE_KEY.
 * paye : dépôt (ou paiement complet) reçu ; termine : questionnaire de démarrage envoyé ; solde : facture du solde (facultatif).
 * kit, depart : liens de la Trousse de marque et du questionnaire (de démarrage, ou de marque), donnés seulement une fois payé ;
 * suivi : page de suivi (propositions et fichiers d'une marque), une fois le questionnaire de marque reçu.
 */
export function pageSoumission(cat, d, s, { f = null, env = {}, erreur = "", kit = "", depart = "", suivi = "", paye = false, termine = false, solde = null,
  saisie = null, erreurs = null, coche = false, changement = null, haut = false } = {}) {
  const c = chiffrer(cat, d), e = cat.entreprise, p = d.donnees || {};
  const site = c.type === "depot";
  const g = site ? cat.gammes.find(x => x.id === p.gamme) : null;
  const fm = !site && p.marque ? cat.createur_marque.forfaits.find(x => x.id === p.marque.forfait) : null;
  const no = "S-" + d.id.replace(/^LMS-/, "");
  const acceptee = s.statut === "acceptee";
  const expiree = !acceptee && new Date(s.expire) < new Date();
  // Prix figés (figer.js) : garantis jusqu'à l'échéance de la soumission, puis jusqu'à la livraison une fois acceptée ou facturée.
  const fg = d.fige || null, engage = acceptee || !!(fg && fg.engage_le), garanti = (fg && fg.garanti_jusqu) || s.expire;
  const lancement = !!(fg && fg.periode === "lancement");          // soumission figée pendant les prix de lancement (avant le 19 déc. 2026)
  const remplace = fg && fg.remplace && fg.remplace.emise && fg.remplace.expiree && !expiree && !acceptee
    ? `<p class="projet">Cette soumission remplace celle du ${escS(dateLongue(fg.remplace.emise))}, expirée le ${escS(dateLongue(fg.remplace.expiree))} sans avoir été acceptée : elle est calculée aux prix en vigueur le ${escS(dateLongue(fg.emise || s.cree))}.</p>` : "";
  paye = paye || !!(f && f.statut === "paid");
  // « J'ai déjà un site » : l'adresse du site actuel ; déménagé tel quel (payé comptant), la mise en ligne et ses étapes.
  const exU = p.depart === "existant" && p.existant ? urlExistant(p.existant.url) : null, exH = exU ? new URL(exU).hostname.replace(/^www\./, "") : "";
  const dem = !site && modeExistant(p) === "demenager", melD = dem ? cat.mise_en_ligne.forfaits.find(x => x.id === p.mise_en_ligne) : null;
  const rondes = g ? `${g.corrections} série${g.corrections > 1 ? "s" : ""} de corrections incluse${g.corrections > 1 ? "s" : ""}` : "";
  // Marque (seule, ou avec le site) : comment ses fichiers sont livrés (LPC, art. 54.4 i et j), d'après le catalogue (stripe.js › livraisonMarque).
  // Logo express et Image de marque commandés seuls : questionnaire de marque après le paiement (depart.js), comme le questionnaire d'un site.
  const fmL = forfaitMarque(cat, p), mq = !site && marqueAProduire(cat, p);
  const livr = fmL && !dem ? livraisonMarque(fmL, { site }) : "";
  const sP = n => (n > 1 ? "s" : "");

  // Où en est le client : 0 vérifier et accepter, 2 payer, 3 étape 4 (questionnaire, kit), 4 tout est fait ; -1 expirée.
  const ici = expiree ? -1 : !acceptee ? 0 : !paye ? 2 : (site && !termine) || (!site && kit) || (mq && !termine) ? 3 : 4;
  const etapes = ici < 0 ? "" : `<ol class="etapes" aria-label="Étapes">${soEtapes(c, d).map((t, i) =>
    `<li class="${i < ici ? "fait" : i === ici ? "ici" : ""}"${i === ici ? ' aria-current="step"' : ""}><span class="n" aria-hidden="true">${i < ici ? ICO.coche : i + 1}</span>${i < ici ? '<span class="vh">Fait : </span>' : ""}${escS(t)}</li>`).join("")}</ol>`;

  // un article compris sans frais (mise en ligne avec le forfait annuel, reprise du site actuel) : « Compris », jamais « 0,00 $ »
  const lignes = c.lignes.map(l => (x => `<tr><td>${escS(l.nom)}${x ? `<small class="desc">${escS(x)}</small>` : ""}</td><td>${l.cents === 0 && !l.ajustement ? "Compris" : enDollars(l.cents)}</td></tr>`)(soDescription(cat, d, l))).join("");
  const tx = c.tx.map((t, i) => `<tr class="st${i ? "" : " st1"}"><td>${escS(t.nom)} (${String(t.pct).replace(".", ",")}&nbsp;%)</td><td>${enDollars(t.montant)}</td></tr>`).join("");
  const paie = `<div class="paie"><div class="auj"><span>${site ? "Aujourd'hui : dépôt de 50&nbsp;%" : "À payer aujourd'hui"}<small>taxes incluses</small></span><b>${enDollars(c.premier)}</b></div>${site ? `<div><span>Solde, à l'approbation du site<small>avant la mise en ligne, taxes incluses</small></span><span>${enDollars(c.reste)}</span></div>` : ""}</div>`;
  const ann = c.annuels && c.annuels.length ? `<h2>Chaque année, à part</h2><p class="mut small">Facturé une fois par année à partir de la mise en ligne : la facture arrive par courriel, rien n'est prélevé sans vous. Résiliable en tout temps ; on vous rembourse les mois entiers qui restent, moins les frais payés à des tiers en votre nom (nom de domaine).</p>
    <table>${c.annuels.map(m => (x => `<tr><td>${escS(m.nom)}${x ? `<small class="desc">${escS(x)}</small>` : ""}</td><td>${enDollars(m.cents)} /an</td></tr>`)(soDescription(cat, d, m))).join("")}
    ${c.txA.map((t, i) => `<tr class="st${i ? "" : " st1"}"><td>${escS(t.nom)} (${String(t.pct).replace(".", ",")}&nbsp;%)</td><td>${enDollars(t.montant)} /an</td></tr>`).join("")}
    <tr class="tot"><td>Total par année, taxes incluses</td><td>${enDollars(c.totalA)} /an</td></tr></table>` : "";
  const mens = c.mensuels.length ? `<h2>Mensualités, à part</h2><p class="mut small">Facturées chaque mois à partir de la mise en ligne, sans engagement : annulables en tout temps, pour la fin du mois payé.</p>
    <table>${c.mensuels.map(m => (x => `<tr><td>${escS(m.nom)}${x ? `<small class="desc">${escS(x)}</small>` : ""}</td><td>${enDollars(m.cents)} /mois</td></tr>`)(soDescription(cat, d, m))).join("")}
    ${c.txM.map((t, i) => `<tr class="st${i ? "" : " st1"}"><td>${escS(t.nom)} (${String(t.pct).replace(".", ",")}&nbsp;%)</td><td>${enDollars(t.montant)} /mois</td></tr>`).join("")}
    <tr class="tot"><td>Total mensuel, taxes incluses</td><td>${enDollars(c.totalM)} /mois</td></tr></table>` : "";
  const des = c.lignes.some(l => / \(prix de départ\)$/.test(l.nom)) ? `<li>Les options marquées « prix de départ » sont au prix minimum ; si votre projet demande plus, nous vous écrivons avant tout travail supplémentaire.</li>` : "";
  const numeros = [env.TPS_NO ? `TPS ${escS(env.TPS_NO)}` : "", env.TVQ_NO ? `TVQ ${escS(env.TVQ_NO)}` : ""].filter(Boolean).join(" · ");
  const tc = soTexteCalcul(cat, d, acceptee), courrielC = escS(cat.contact.courriel);
  // LPC, art. 54.4 et 54.5 : annulation et remboursement, vendeur, conditions (version permanente) et correction, juste avant d'accepter.
  const cv = soConditions(cat, d), annul = soAnnulationTexte(soAnnulation(cat, d, c));
  const lienCond = `<a href="${escS(cv.url)}" target="_blank" rel="noopener">version du ${escS(cv.date)}</a>`;
  const vendeur = `${escS(e.raison_sociale)} (${escS(e.nom_commercial)}), ${escS(e.adresse)}, ${escS(e.ville)} (${escS(e.province_code)}) ${escS(e.code_postal)} · <span class="nw">${escS(cat.contact.telephone)}</span> · ${courrielC}`;
  const avant = !acceptee && !expiree ? `<section class="avant" aria-labelledby="avant-t"><h2 id="avant-t">Avant d'accepter</h2><ul class="bon">
    <li><b>Annulation et remboursement :</b> ${escS(annul)}</li>
    ${livr ? `<li><b>Livraison${site ? " de votre marque" : ""} :</b> ${escS(livr)}</li>` : ""}
    <li><b>Vendeur :</b> ${vendeur}.</li>
    <li><b>Conditions de service et de vente :</b> ${lienCond}, à conserver. Une erreur dans cette soumission ? <a href="mailto:${courrielC}?subject=${encodeURIComponent("Corriger ma soumission " + no)}">Écrivez-nous</a> avant d'accepter : on la corrige.</li></ul></section>` : "";
  const calcul = `<p class="calcul"><b>${escS(tc.titre)}</b> ${escS(tc.texte).replace(courrielC, `<a href="mailto:${courrielC}?subject=${encodeURIComponent("Revoir ma soumission " + no)}">${courrielC}</a>`)}</p>`;

  const rassure = `<ul class="rassure">
    <li>${ICO.cadenas}<span>Paiement sécurisé par Stripe : carte de crédit ou de débit, ou Apple Pay et Google Pay si votre appareil les offre. Nous ne voyons jamais votre numéro de carte.</span></li>
    ${site ? `<li>${ICO.coche}<span>Le solde (${enDollars(c.reste)}) seulement quand vous approuvez le site.</span></li>` : ""}
    ${g ? `<li>${ICO.horloge}<span>Production en ${escS(g.delai)} après votre questionnaire de démarrage, ${rondes}.</span></li>` : ""}
    ${!site && soAvecKit(d) ? `<li>${ICO.horloge}<span>Trousse de marque téléchargeable ici tout de suite après le paiement.</span></li>` : ""}
    ${mq ? `<li>${ICO.horloge}<span>Juste après le paiement, un questionnaire de marque de 5 minutes. Puis ${escS(fm.propositions)} propositions en ${escS(fm.delai)}, ${escS(fm.corrections)} série${sP(fm.corrections)} de corrections, et vos fichiers par lien de téléchargement privé.</span></li>`
      : fm && !soAvecKit(d) && fm.delai ? `<li>${ICO.horloge}<span>Délai : ${escS(fm.delai)} après le paiement.</span></li>` : ""}
    ${melD ? `<li>${ICO.horloge}<span>${escS(melD.delai)} après la réception de vos accès (domaine et fichiers du site). Le forfait annuel et les mensualités commencent à la mise en ligne.</span></li>` : ""}
    <li>${ICO.doc}<span>Facture officielle envoyée par courriel${numeros ? ` (${numeros})` : ""}.</span></li>
  </ul>`;
  const valide = `<p class="valide">${engage ? "Prix garantis jusqu'à la livraison." : `Prix garantis jusqu'au ${escS(dateLongue(garanti))}.`}</p>`;
  const recharger = `<p class="valide">Vous venez de payer ? La confirmation arrive en moins d'une minute : rechargez cette page.</p>`;

  // Un seul gros bouton par état.
  let action = "", enHaut = false;
  if (expiree) {
    enHaut = true;
    action = `<div class="etat err">Cette soumission a expiré le ${escS(dateLongue(s.expire))}.</div><p>Ses prix étaient garantis jusqu'à cette date. Demandez-en une nouvelle : elle sera calculée aux prix en vigueur le jour où nous l'émettons, et nous vous l'envoyons par courriel. Vous pouvez aussi appeler au ${escS(cat.contact.telephone)}.</p>
      <a class="btn" href="mailto:${escS(cat.contact.courriel)}?subject=${encodeURIComponent("Nouvelle soumission " + no + " · " + d.entreprise)}">${libelle("Demander une nouvelle soumission")}</a>`;
  } else if (!acceptee) {
    enHaut = haut;
    const bouton = env.STRIPE_KEY ? libelle(changement ? (site ? "Confirmer et payer le dépôt" : "Confirmer et payer") : site ? "Accepter et payer le dépôt" : "Accepter et payer", c.premier)
      : libelle(changement ? "Confirmer et accepter" : "Accepter la soumission");
    action = `<form method="post">${erreur ? `<div class="etat err" role="alert" style="margin:0 0 14px">${escS(erreur)}</div>` : ""}
      <h2>${env.STRIPE_KEY ? "2. Accepter et payer" : "2. Accepter"}</h2>
      ${blocChangement(cat, d, c, changement)}${champsAdresse(cat, d, saisie, erreurs, changement)}
      ${avant}
      <label class="ok"><input type="checkbox" name="accepte" value="1" required${coche ? " checked" : ""}> <span>J'ai lu cette soumission et j'accepte les <a href="${escS(cv.url)}" target="_blank" rel="noopener">conditions de service et de vente</a> de ${escS(e.raison_sociale)} (${escS(e.nom_commercial)}).</span></label>
      <button class="btn">${ICO.cadenas}${bouton}</button></form>
      ${env.STRIPE_KEY ? rassure : `<p class="valide">Votre facture vous est envoyée par courriel après l'acceptation.</p>`}${valide}`;
  } else if (!paye) {
    enHaut = true;
    // Acceptée avant que l'adresse soit demandée, et sans facture encore : l'adresse d'abord (elle décide des taxes de la facture).
    const sansAdr = !(f && f.url) && env.STRIPE_KEY && (changement || erreurs || !adrDe(d));
    const libP = libelle(changement ? (site ? "Confirmer et payer le dépôt" : "Confirmer et payer") : site ? "Payer le dépôt maintenant" : "Payer maintenant", c.premier);
    const payer = f && f.url ? `<a class="btn" href="${escS(f.url)}">${ICO.cadenas}${libP}</a>`
      : env.STRIPE_KEY ? `<form method="post">${erreur ? `<div class="etat err" role="alert" style="margin:0 0 14px">${escS(erreur)}</div>` : ""}${sansAdr ? blocChangement(cat, d, c, changement) + champsAdresse(cat, d, saisie, erreurs, changement) : ""}<button class="btn">${ICO.cadenas}${libP}</button></form>` : "";
    action = `<div class="etat">Soumission acceptée le ${escS(dateLongue(s.accepte_le))}. Merci !</div>
      ${payer ? `<p>Dernière étape avant le démarrage : ${site ? "le dépôt de 50&nbsp;%" : "le paiement"}.</p>${payer}${rassure}${recharger}` : `<p class="small mut">Votre facture vous sera envoyée sous peu par courriel.</p>`}`;
  } else if (ici === 3) {
    enHaut = true;
    action = site
      ? `<div class="etat">Dépôt reçu. Merci !</div><p>Prochaine étape : le questionnaire de démarrage (textes, services, photos, domaine). Comptez une quinzaine de minutes ; vos réponses sont gardées à mesure. Dès qu'il est envoyé, nous produisons votre site.</p>
        ${depart ? `<a class="btn" href="${escS(depart)}">Remplir le questionnaire de démarrage${ICO.fleche}</a>` : ""}${kit ? `<br><a class="lien2" href="${escS(kit)}">Télécharger votre Trousse de marque</a>` : ""}`
      : mq ? `<div class="etat">Paiement reçu. Merci !</div><p>Prochaine étape : le questionnaire de marque (le nom à mettre dans le logo, vos goûts, vos exemples). Comptez 5 minutes ; vos réponses sont gardées à mesure. Dès qu'il est envoyé, nous préparons vos ${escS(fm.propositions)} propositions (${escS(fm.delai)}).</p>
        ${depart ? `<a class="btn" href="${escS(depart)}">Remplir le questionnaire de marque${ICO.fleche}</a>` : ""}`
      : `<div class="etat">Paiement reçu. Merci !</div><p>Vos fichiers sont prêts : logo, icônes et fiche de marque.</p><a class="btn" href="${escS(kit)}">Télécharger votre Trousse de marque${ICO.fleche}</a>`;
  } else {
    enHaut = true;
    const soldeOuvert = solde && solde.url && solde.statut !== "paid" && solde.statut !== "void";
    action = site
      ? `<div class="etat">Questionnaire reçu. Merci !</div><p>${soldeOuvert ? "Votre site est prêt. Dernière étape : le solde, puis nous le mettons en ligne." : `Nous produisons votre site : vous recevez un courriel dès que l'aperçu est prêt. Ensuite, vos corrections (${escS(rondes)}), puis le solde, seulement quand vous approuvez le site.`}</p>
        ${soldeOuvert ? `<a class="btn" href="${escS(solde.url)}">${ICO.cadenas}${libelle("Payer le solde", Math.round((solde.montant || 0) * 100))}</a>` : ""}${depart ? `<br><a class="lien2" href="${escS(depart)}">Revoir ou compléter le questionnaire</a>` : ""}${kit ? `<br><a class="lien2" href="${escS(kit)}">Télécharger votre Trousse de marque</a>` : ""}`
      : mq && termine ? `<div class="etat">Questionnaire reçu. Merci !</div><p>Nous préparons vos ${escS(fm.propositions)} propositions : vous les recevez par courriel d'ici ${escS(fm.delai)}, avec le lien de votre page de suivi. Ensuite, vos corrections (${escS(fm.corrections)} série${sP(fm.corrections)} incluse${sP(fm.corrections)}), puis vos fichiers par lien de téléchargement privé.</p>
        ${suivi ? `<a class="btn" href="${escS(suivi)}">Votre page de suivi${ICO.fleche}</a>` : ""}${depart ? `<br><a class="lien2" href="${escS(depart)}">Revoir ou compléter le questionnaire</a>` : ""}`
      : `<div class="etat">Paiement reçu. Merci !</div><p>Nous commençons votre projet${fm && fm.delai ? ` (${escS(fm.delai)})` : ""} et vous écrivons pour la suite.</p>${kit ? `<a class="btn" href="${escS(kit)}">Télécharger votre Trousse de marque${ICO.fleche}</a>` : ""}`;
  }
  const bloc = `<section class="action np${enHaut ? " haut" : ""}" id="action">${action}</section>`;

  const apres = !acceptee && !expiree ? (site ? `<h2>Après le dépôt</h2><ol class="suite small">
      <li>Questionnaire de démarrage : textes, services, photos et domaine, environ 15 minutes.</li>
      <li>Production${g ? ` en ${escS(g.delai)}` : ""}, puis l'aperçu de votre site.</li>
      <li>Vos corrections${g ? ` : ${escS(rondes)}` : ""}.</li>
      <li>Vous approuvez le site, payez le solde, et nous le mettons en ligne.</li></ol>`
    : mq ? `<h2>Après le paiement</h2><ol class="suite small">
      <li>Questionnaire de marque : le nom à mettre dans le logo, votre secteur, vos goûts et vos exemples, environ 5 minutes.</li>
      <li>${escS(fm.propositions)} propositions par courriel, ${escS(fm.delai)} après le questionnaire.</li>
      <li>Vos corrections : ${escS(fm.corrections)} série${sP(fm.corrections)} incluse${sP(fm.corrections)}, en réponse au courriel.</li>
      <li>Vous approuvez, et vos fichiers vous arrivent ${escS(fm.delai_final)} plus tard, par un lien de téléchargement privé.</li></ol>`
    : dem ? `<h2>Après le paiement</h2><ol class="suite small">
      <li>Nous vous écrivons pour l'accès à votre domaine${exH ? ` (${escS(exH)})` : ""} et aux fichiers de votre site.</li>
      <li>Nous vérifions que votre site est fait de fichiers HTML, puis l'installons chez nous, avec le cadenas HTTPS. S'il a un formulaire, nous y ajoutons la politique de confidentialité et l'avis sous le formulaire (Loi 25).</li>
      <li>Nous branchons votre domaine : votre site actuel reste en ligne jusque-là.</li>
      <li>Le forfait annuel et les mensualités commencent à la mise en ligne.</li></ol>`
    : "") : "";

  return page(`Soumission ${no}`, `<div class="doc">
  <div class="hd"><div class="logo"><i></i>${escS(e.nom_commercial)}</div><button class="imp np" type="button" onclick="print()">Imprimer ou PDF</button></div>
  <h1>Soumission ${escS(no)}</h1>
  <p class="meta">Pour <b>${escS(d.entreprise)}</b> · émise le ${escS(dateLongue(s.cree))} · ${acceptee ? `acceptée le ${escS(dateLongue(s.accepte_le))}` : `valide jusqu'au ${escS(dateLongue(s.expire))}`}</p>
  ${remplace}
  ${etapes}
  ${enHaut ? bloc : ""}
  ${p.metier || g || fm || exU ? `<p class="projet">${[p.metier ? `<b>Projet :</b> ${escS(p.metier)}` : "", g ? `gamme ${escS(g.nom)}` : fm ? escS(fm.nom) : "", exU ? `site actuel ${escS(exU)}` : p.domaine ? `domaine ${escS(p.domaine)}` : ""].filter(Boolean).join(" · ")}</p>` : ""}
  <h2>${enHaut ? "Détail de la soumission" : "1. Vérifier"}</h2>
  <table>${lignes}<tr class="st st1"><td>Sous-total</td><td>${enDollars(c.sous)}</td></tr>${tx}<tr class="tot"><td>Total</td><td>${enDollars(c.total)}</td></tr></table>
  ${paie}
  ${ann}
  ${mens}
  ${calcul}
  ${enHaut ? "" : bloc}
  ${apres}
  <h2>Bon à savoir</h2><ul class="bon">
    <li>Prix en dollars canadiens ; taxes arrondies ligne par ligne, la facture fait foi au cent près${site ? " : le dépôt et le solde, chacun avec ses taxes, font exactement le total" : ""}. ${lancement ? "Prix de lancement" : "Prix"} ${engage ? `garantis jusqu'à la livraison : le solde, le forfait annuel et les mensualités de démarrage suivent cette soumission, même si nos prix changent.`
      : expiree ? `garantis jusqu'au ${escS(dateLongue(garanti))}, échéance de cette soumission.`
      : `garantis jusqu'au ${escS(dateLongue(garanti))}. Une fois la soumission acceptée, ils ne changent plus jusqu'à la livraison.`}</li>
    ${des}
    ${dem && cat.existant && cat.existant.verification ? `<li>${escS(cat.existant.verification)}</li>` : ""}
    ${site ? "<li>Le site et son contenu vous appartiennent une fois le solde payé ; votre nom de domaine est enregistré à votre nom et reste le vôtre.</li>" : ""}
    ${site && !(c.annuels && c.annuels.length) && p.grille === 3 && (cat.forfaits.find(x => x.id === "annuel") || {}).sans ? `<li>${escS(cat.forfaits.find(x => x.id === "annuel").sans)}</li>` : ""}
    ${avant ? "" : `${livr ? `<li>Livraison${site ? " de votre marque" : ""} : ${escS(livr)}</li>` : ""}<li>Annulation et remboursement : ${escS(annul)}</li>`}
    <li>Conditions de service et de vente${acceptee ? " acceptées" : ""} : ${lienCond}. Vos renseignements : voir la <a href="https://lmsdigital.ca/confidentialite.html" target="_blank" rel="noopener">politique de confidentialité</a>.</li>
  </ul>
  <div class="parties">
    <div><h2>De</h2><p><b>${escS(e.raison_sociale)}</b> (${escS(e.nom_commercial)})<br>${escS(e.adresse)}, ${escS(e.ville)} (${escS(e.province_code)}) ${escS(e.code_postal)}<br>NEQ ${escS(e.neq)}${numeros ? `<br>${numeros}` : ""}<br>${escS(cat.contact.courriel)} · ${escS(cat.contact.telephone)}</p></div>
    <div><h2>Pour</h2><p><b>${escS(d.entreprise)}</b><br>${escS(d.nom)}<br>${escS(d.contact)}<br>${(a => a ? `${escS(a.rue)}<br>${escS(a.ville)} (${escS(a.province)}) ${escS(a.code_postal)}` : d.region === "ON" ? "Ontario" : "Québec")(adrDe(d))}</p></div>
  </div>
  </div><footer>${escS(e.raison_sociale)} · ${escS(e.nom_commercial)} · NEQ ${escS(e.neq)} · Référence ${escS(d.id)}</footer>`);
}
