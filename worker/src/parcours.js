/**
 * LMS Digital — parcours d'achat : de la demande au paiement, sans attendre personne.
 *
 * - Panier standard (aucune option « etude » du catalogue) : la soumission est créée dès la demande (index.js, recevoir) ;
 *   le navigateur reçoit { soumission: <lien> } et le client reçoit le même lien par courriel, en 4 étapes.
 * - Panier sur mesure (au moins une option « etude » : application de gestion, configurateur 3D, livraison directe…) : pas de soumission
 *   tout de suite ; la demande passe « à l'étude », le client reçoit un accusé (soumission d'ici 24 h), LMS un avis,
 *   et clients/<demande>/etude.json part dans la file de production (table sortie, comme depart.js).
 *   Après l'étude : /admin › Ajuster le prix, puis « Envoyer la soumission » (POST /admin/soumission { id, envoyer: true }).
 * - Rappel doux : un seul courriel, 48 h après la création d'une soumission ni payée ni expirée (tâche aux 5 minutes,
 *   3 par passage, de 9 h à 19 h, heure du Québec). Noté dans soumission_rappels, purgé après 90 jours. Non essentiel (desabo.js ›
 *   DSB_TYPES, « lms_rappel_soumission ») : jamais envoyé à une personne désabonnée des courriels de LMS (une lecture D1, dans envoyerCourriel).
 * Tous les noms de ce module commencent par « pa » (le Worker est assemblé en un seul fichier).
 */
import { chiffrer, soEtapes, enDollars, dateLongue, soTexteCalcul, soConditions, soDescription, soAnnulation, soAnnulationTexte, adrDe, adrTexte } from "./soumission.js";
import { lignesProjet, modeExistant, estParticulier, urlExistant, alertesCommande, inclusGamme, ligneInclusRetires, ligneInclusGardes, forfaitMarque, livraisonMarque } from "./stripe.js";
import { cheminClient, texteBase64 } from "./depart.js";
import { fgAttacher, fgSoumission } from "./figer.js";
import { DSB_LMS } from "./desabo.js";

export const PA_SQL = [
  "CREATE TABLE IF NOT EXISTS soumission_rappels (cle TEXT PRIMARY KEY, demande TEXT NOT NULL, envoye TEXT NOT NULL, ok INTEGER NOT NULL DEFAULT 0)"
];
export const PA_ORIGINE = "https://api.lmsdigital.ca";
export const PA_LOT_RAPPELS = 3;
const PA_HEURES = [9, 19];                       // fenêtre d'envoi des rappels, heure du Québec
const PA_ETUDE_H = 24;                           // délai promis au client pour une soumission sur mesure

const paCourriel = s => /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(String(s || ""));
const paPrenom = d => String(d.nom || "").trim().split(/\s+/)[0] || "";
const paNo = d => "S-" + String(d.id).replace(/^LMS-/, "");
const paRemplir = (modele, vars) => String(modele || "").replace(/\{([a-z_]+)\}/g, (m, k) => (vars[k] != null && vars[k] !== "" ? String(vars[k]) : m));
/** Pied obligatoire (identification et désabonnement, Loi canadienne anti-pourriel). */
export const paPied = (courriels, code) => "\n\n" + paRemplir(courriels.pied, { code });

/** Options « sur étude » du panier (sites seulement : les options d'une marque seule ne sont pas facturées).
 *  « J'ai déjà un site » qu'on ne peut pas chiffrer tout de suite (WordPress, Wix, plateforme inconnue) : l'étude du site actuel. */
export const PA_EXISTANT = "existant";
export const PA_PARTICULIER = "particulier";
export function paEtude(cat, p) {
  if (!p || !p.depart || p.depart === "marque") return [];
  const opt = {}; for (const g of cat.options) for (const o of g.items) opt[o.id] = o;
  const L = [...new Set(Array.isArray(p.options) ? p.options : [])].map(id => opt[id]).filter(o => o && o.etude);
  // « J'ai un besoin particulier » (assistant du site) : toujours à l'étude, même sans option du catalogue (besoin « autre »)
  if (estParticulier(p) && !L.length) L.push({ id: PA_PARTICULIER, nom: "Projet sur mesure", prix: null, mensuel: null, desc: (cat.sur_mesure || {}).texte || "" });
  if (modeExistant(p) === "etude") L.unshift({ id: PA_EXISTANT, nom: "Étude de votre site actuel", prix: null, mensuel: null, desc: (cat.existant || {}).etude || "" });
  return L;
}
/**
 * Le besoin structuré d'un projet sur mesure (assistant du site, « J'ai un besoin particulier » : projet.sur_mesure), validé et mis en
 * clair avec les textes du catalogue (sur_mesure.besoins, sur_mesure.budgets), ou null. Rien de ce que le navigateur envoie n'est repris
 * tel quel sauf la description (texte, 1 500 caractères), l'échéance (80) et l'adresse du site actuel (validée).
 */
export function paSurMesure(cat, p) {
  const x = p && estParticulier(p) && p.sur_mesure && typeof p.sur_mesure === "object" && !Array.isArray(p.sur_mesure) ? p.sur_mesure : null;
  if (!x) return null;
  const sm = cat.sur_mesure || {}, txt = (v, n) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").trim().slice(0, n) : "");
  const besoins = [...new Set(Array.isArray(x.besoins) ? x.besoins : [])].map(id => (sm.besoins || []).find(b => b.id === id)).filter(Boolean).slice(0, 10);
  const budget = (sm.budgets || []).find(b => b.id === x.budget) || null;
  return { besoins: besoins.map(b => b.id), besoins_noms: besoins.map(b => b.nom), description: txt(x.description, 1500), budget: budget ? budget.id : null, budget_nom: budget ? budget.nom : null,
    echeance: txt(x.echeance, 80) || null, site_actuel: urlExistant(x.site_actuel) };
}
/** Le besoin sur mesure en lignes de texte (avis à LMS). */
const paSurMesureTexte = sm => (sm ? [`Besoin : ${sm.besoins_noms.join(", ") || "—"}`, `Description : ${sm.description || "—"}`, `Budget : ${sm.budget_nom || "—"} · Échéance souhaitée : ${sm.echeance || "—"} · Site actuel : ${sm.site_actuel || "—"}`] : []);
/** Le site actuel d'une demande « J'ai déjà un site » (adresse, but, plateforme, en clair), ou null. */
export function paSiteActuel(cat, p) {
  if (!p || p.depart !== "existant" || !p.existant) return null;
  const e = p.existant, ex = cat.existant || {}, nom = (L, id) => ((L || []).find(x => x.id === id) || {}).nom || null;
  const url = urlExistant(e.url);
  return { url, domaine: url ? new URL(url).hostname.replace(/^www\./, "") : null, but: e.but || null, but_nom: nom(ex.buts, e.but), plateforme: e.plateforme || null, plateforme_nom: nom(ex.plateformes, e.plateforme), mode: modeExistant(p) };
}
/** Commande valide pour une soumission immédiate : des lignes connues du catalogue et un total positif. */
export function paCommandeValide(cat, d) {
  try { const c = chiffrer(cat, d); return c.lignes.length && c.total > 0 ? c : null; } catch { return null; }
}

/* ------------------------------------------------------------------ courriels */
/**
 * La soumission par courriel, en 4 étapes et un seul lien. Sert à l'envoi immédiat, à l'envoi après étude et au rappel.
 * so = { cree, expire, statut } ; quand : "nouvelle" (défaut), "etude" (après étude) ou "rappel".
 */
export function paCourrielSoumission(cat, d, url, so, c, quand = "nouvelle") {
  const site = c.type === "depot", acceptee = so.statut === "acceptee";
  const et = soEtapes(c, d), fait = i => (acceptee && i < 2 ? " (fait)" : "");
  const g = site ? cat.gammes.find(x => x.id === (d.donnees || {}).gamme) : null;
  const total = enDollars(c.total), premier = enDollars(c.premier);
  const intro = quand === "rappel"
    ? (acceptee ? `Vous avez accepté la soumission de ${d.entreprise} : merci ! Il ne reste que ${site ? "le dépôt" : "le paiement"} (${premier}) pour démarrer.`
      : `Petit rappel : la soumission de ${d.entreprise} vous attend toujours (${total} taxes incluses).`)
    : quand === "etude" ? `Merci de votre patience : nous avons étudié votre projet. La soumission de ${d.entreprise} est prête : ${total} taxes incluses.`
      : `Merci pour votre demande ! La soumission de ${d.entreprise} est prête : ${total} taxes incluses.`;
  const sa = site ? null : paSiteActuel(cat, d.donnees);
  const quatre = site ? "4. Remplir le questionnaire de démarrage : textes, services, photos et domaine (environ 15 minutes)."
    : et[3] === "Télécharger" ? "4. Télécharger votre Trousse de marque, sur la même page, tout de suite après le paiement."
      : et[3] === "Questionnaire" ? (fm => `4. Remplir le questionnaire de marque (environ 5 minutes), juste après le paiement. Puis ${fm.propositions} propositions en ${fm.delai}, vos corrections, et vos fichiers par lien de téléchargement privé.`)(forfaitMarque(cat, d.donnees || {}, true) || { propositions: 3, delai: "quelques jours" })
      : sa ? `4. Démarrage : nous vous écrivons pour l'accès à votre domaine et aux fichiers de votre site (${sa.domaine || "site actuel"}), puis nous le mettons en ligne chez nous. Le forfait annuel et les mensualités commencent à la mise en ligne.`
        : "4. Démarrage : nous commençons votre projet et vous écrivons pour la suite.";
  const corps = [
    `Bonjour ${paPrenom(d)},`, "",
    intro, "",
    "Les étapes, toutes au même lien :",
    `1. Vérifier la soumission : les lignes, les taxes et les conditions.${fait(0)}`,
    `2. L'accepter en ligne : l'adresse de votre entreprise (pour la facture et les taxes) et une case à cocher.${fait(1)}`,
    `3. ${site ? "Payer le dépôt de 50 %" : "Payer la commande"} (${premier}) par carte, sur la page sécurisée de Stripe.`,
    quatre, "",
    "Votre soumission :", url, "",
    [site ? `Le solde (${enDollars(c.reste)}) est payable seulement quand vous approuvez le site, avant la mise en ligne.` : "",
      g ? `Production : ${g.delai} après le questionnaire, ${g.corrections} série${g.corrections > 1 ? "s" : ""} de corrections incluse${g.corrections > 1 ? "s" : ""}.` : "",
      acceptee ? "" : `Soumission valide jusqu'au ${dateLongue(so.expire)} : ses prix sont garantis jusqu'à cette date.`,
      // prix figés (figer.js) : une soumission qui en remplace une échue le dit
      quand !== "rappel" && d.fige && d.fige.remplace && d.fige.remplace.emise && d.fige.remplace.expiree ? `Elle remplace la soumission du ${dateLongue(d.fige.remplace.emise)}, expirée le ${dateLongue(d.fige.remplace.expiree)} : elle est calculée aux prix en vigueur aujourd'hui.` : ""].filter(Boolean).join("\n"), "",
    // Loi 25, art. 12.1 : comment le prix est établi et qui peut le revoir (pas dans le rappel : déjà dit à l'envoi).
    quand === "rappel" ? "" : (t => t.titre + " " + t.texte + "\n")(soTexteCalcul(cat, d, acceptee)),
    quand === "rappel" ? "Si le projet n'est plus d'actualité, aucun problème : c'est le seul rappel que vous recevrez.\n" : "",
    "Une question ? Répondez simplement à ce courriel ou appelez-nous au 819 921-2085.", "",
    "L'équipe LMS Digital"
  ].join("\n").replace(/\n{3,}/g, "\n\n");
  const objet = quand === "rappel"
    ? (acceptee ? `Dernière étape : ${site ? "le dépôt" : "le paiement"} pour ${d.entreprise}` : `Rappel : votre soumission ${paNo(d)} vous attend`)
    : `Votre soumission ${paNo(d)} est prête · ${d.entreprise}`;
  return { objet, corps };
}

/** Accusé de réception d'un panier sur mesure : délai de 24 h, ce qui se passe ensuite. */
export function paCourrielEtude(cat, d, etude) {
  const sa = etude.some(o => o.id === PA_EXISTANT) ? paSiteActuel(cat, d.donnees) : null;
  const noms = etude.filter(o => o.id !== PA_EXISTANT && o.id !== PA_PARTICULIER).map(o => o.nom);
  const part = paSurMesure(cat, d.donnees);          // « J'ai un besoin particulier » : ni panier, ni questionnaire de site
  const pourquoi = sa ? [`Votre demande : ${sa.but_nom || "votre site actuel"} (${sa.url || "adresse à confirmer"}). Avant de vous donner un prix ferme, nous examinons votre site : comment il est fait, ce qu'on peut reprendre et la meilleure façon d'avancer. Rien à payer d'ici là.`] : [];
  return {
    objet: `Demande ${d.id} reçue : votre soumission d'ici ${PA_ETUDE_H} h`,
    corps: [
      `Bonjour ${paPrenom(d)},`, "",
      `Merci ! Nous avons bien reçu le projet de ${d.entreprise} (code ${d.id}).`, "",
      ...(sa ? [...pourquoi, ""] : []),
      ...(part ? [`Votre besoin : ${part.besoins_noms.join(", ") || "un projet sur mesure"}. Pour vous donner un prix ferme, nous étudions d'abord ce qu'il faut bâtir pour vous. Rien à payer d'ici là.`, ""]
        : noms.length ? [`Votre panier comprend du sur mesure : ${noms.join(", ")}. Pour vous donner un prix ferme, nous étudions d'abord ce qu'il faut bâtir pour vous. Rien à payer d'ici là.`, ""] : []),
      "La suite :",
      `1. D'ici ${PA_ETUDE_H} h, vous recevez votre soumission par courriel, avec le prix exact et un seul lien.`,
      "2. Vous la vérifiez et l'acceptez en ligne.",
      sa ? "3. Vous payez en ligne par carte, sur la page sécurisée de Stripe (le dépôt de 50 % si on refait votre site)." : "3. Vous payez le dépôt de 50 % par carte, sur la page sécurisée de Stripe.",
      sa || part ? "4. On s'occupe du reste et on vous écrit à chaque étape." : "4. Vous remplissez le questionnaire de démarrage (textes, photos, domaine), et la production commence.", "",
      "Un détail utile pour l'étude (logiciels que vous utilisez, nombre d'utilisateurs, exemples que vous aimez) ? Répondez simplement à ce courriel.", "",
      "L'équipe LMS Digital"
    ].join("\n")
  };
}

/**
 * Exemplaire du contrat (LPC, art. 54.6 et 54.7), en texte, à la fin du courriel envoyé après le premier paiement : la soumission
 * acceptée (parties, lignes et ce qu'elles comprennent, taxes, total, paiements, mensualités, délai, annulation et remboursement)
 * et l'adresse permanente de la version des conditions acceptée (figer.js, tools/build.py). Lignes de texte brut.
 * so : la soumission (null : facture faite dans /admin) ; c : chiffrer(cat, d) ; paye : montant payé, en cents.
 */
export function paContrat(cat, d, so, c, { paye = null, numero = "" } = {}) {
  const e = cat.entreprise, cv = soConditions(cat, d), p = d.donnees || {}, site = c.type === "depot";
  const g = site ? cat.gammes.find(x => x.id === p.gamme) : null;
  const fm = !site && p.marque ? cat.createur_marque.forfaits.find(x => x.id === p.marque.forfait) : null;
  const melD = !site && modeExistant(p) === "demenager" ? cat.mise_en_ligne.forfaits.find(x => x.id === p.mise_en_ligne) : null;
  const taxes = L => L.map(t => `${t.nom} (${String(t.pct).replace(".", ",")} %) : ${enDollars(t.montant)}`);
  const s = n => (n > 1 ? "s" : "");
  // Logo express et Image de marque : délais, propositions, corrections, mode de livraison et formats (LPC, art. 54.4 i et j ; stripe.js › livraisonMarque)
  const fmP = forfaitMarque(cat, p, true), livr = fmP ? livraisonMarque(fmP) : "";
  const delai = g ? `production en ${g.delai} après votre questionnaire de démarrage, ${g.corrections} série${s(g.corrections)} de corrections incluse${s(g.corrections)} ; mise en ligne après votre approbation et le solde`
    : fm && fm.id === "kit" ? "fichiers à télécharger tout de suite après le paiement, sur la page de votre commande"
      : fm && fm.delai && !livr ? `${fm.delai} après le paiement`
        : melD ? `${melD.delai.replace(/^En ligne/, "en ligne")} après la réception de vos accès (domaine et fichiers du site)` : "";
  const paiement = `${enDollars(paye ?? c.premier)}${numero ? ` (facture ${numero})` : ""}`;
  return [
    "Votre contrat (exemplaire à conserver)",
    so ? `Soumission ${paNo(d)}, émise le ${dateLongue(so.cree)}${so.accepte_le ? `, acceptée le ${dateLongue(so.accepte_le)}` : ""}` : `Commande ${d.id}`,
    `Vendeur : ${e.raison_sociale} (${e.nom_commercial}), NEQ ${e.neq}, ${e.adresse}, ${e.ville} (${e.province_code}) ${e.code_postal} · ${cat.contact.telephone} · ${cat.contact.courriel}`,
    `Client : ${d.entreprise} · ${d.nom} · ${d.contact}`,
    ...(adrDe(d) ? [`Adresse d'affaires : ${adrTexte(adrDe(d))}`] : []), "",
    ...c.lignes.flatMap(l => { const x = soDescription(cat, d, l); return [`- ${l.nom} · ${enDollars(l.cents)}`, ...(x ? [`  ${x}`] : [])]; }),
    `Sous-total : ${enDollars(c.sous)}`, ...taxes(c.tx), `Total : ${enDollars(c.total)}, taxes incluses`,
    site ? `Dépôt de 50 % payé : ${paiement} · Solde, payable à l'approbation du site : ${enDollars(c.reste)}` : `Payé : ${paiement}`,
    ...(c.annuels && c.annuels.length ? ["", `Chaque année, à partir de la mise en ligne : ${enDollars(c.totalA)} par année, taxes incluses (facture envoyée par courriel, rien n'est prélevé sans vous)`,
      ...c.annuels.flatMap(m => { const x = soDescription(cat, d, m); return [`- ${m.nom} · ${enDollars(m.cents)} par année`, ...(x ? [`  ${x}`] : [])]; })] : []),
    ...(c.mensuels.length ? ["", `Mensualités, à partir de la mise en ligne, sans engagement : ${enDollars(c.totalM)} par mois, taxes incluses`,
      ...c.mensuels.flatMap(m => { const x = soDescription(cat, d, m); return [`- ${m.nom} · ${enDollars(m.cents)} par mois`, ...(x ? [`  ${x}`] : [])]; })] : []), "",
    `Paiement : par carte, sur la page sécurisée de Stripe ; facture officielle par courriel. Prix en dollars canadiens${site || c.mensuels.length || (c.annuels && c.annuels.length) ? ", garantis jusqu'à la livraison (solde, forfait annuel et mensualités de démarrage compris)" : ""}.`,
    ...(delai ? [`Délai : ${delai}.`] : []),
    ...(livr ? [`${site ? "Livraison de votre marque" : "Délai et livraison"} : ${site ? livraisonMarque(fmP, { site }) : livr}`] : []),
    `Annulation et remboursement : ${soAnnulationTexte(soAnnulation(cat, d, c))}`,
    `Conditions de service et de vente acceptées, version du ${cv.date} (texte permanent) : ${cv.url}`,
    ...(so ? [`Votre soumission, à imprimer ou à enregistrer en PDF : ${PA_ORIGINE}/s/${so.jeton}`] : [])
  ];
}

/**
 * Le courriel au client après le premier paiement (dépôt ou paiement complet ; index.js, webhook) : merci, la suite (questionnaire,
 * Trousse à télécharger, accès au site actuel, ou début du travail), puis l'exemplaire du contrat (paContrat). Un seul courriel
 * par paiement : la suite et le contrat voyagent ensemble (plafond commun des courriels, envois.js).
 * o = { montant (dollars), numero (facture Stripe), origine, site, demenage, kit, marque }. null : rien à envoyer.
 * marque : Logo express ou Image de marque commandés seuls (stripe.js › marqueAProduire) : le lien du questionnaire de marque (depart.js).
 */
export function paCourrielPaye(cat, d, so, { montant = 0, numero = "", origine = PA_ORIGINE, site = false, demenage = false, kit = false, marque = false } = {}) {
  if (!d || !paCourriel(d.contact) || (site && !so)) return null;
  let c = null; try { c = chiffrer(cat, d); } catch { /* commande illisible : le merci part quand même, sans le détail */ }
  const p = d.donnees || {}, fm = p.marque ? cat.createur_marque.forfaits.find(x => x.id === p.marque.forfait) : null, u = so ? `${origine}/s/${so.jeton}` : "";
  let objet = `Merci ! Prochaine étape pour le site de ${d.entreprise}`, suite;
  if (demenage) {
    const sa = paSiteActuel(cat, p) || {};
    suite = [`Prochaine étape : d'ici un jour ouvrable, nous vous écrivons pour l'accès à votre domaine${sa.domaine ? ` (${sa.domaine})` : ""} et aux fichiers de votre site. Votre site actuel reste en ligne jusqu'au branchement.`, "",
      "Avant tout travail, nous vérifions que votre site est fait de fichiers HTML. S'il a besoin d'un serveur (PHP, base de données), nous vous le disons : vous choisissez alors de le refaire sur un modèle ou d'être remboursé en entier.", "",
      "Votre site est copié tel quel. S'il a un formulaire, nous y ajoutons la politique de confidentialité et l'avis sous le formulaire (Loi 25) : nous vous demanderons alors le nom, le titre et le courriel de la personne responsable des renseignements personnels de votre entreprise.", "",
      "Le forfait annuel et les mensualités commencent seulement à la mise en ligne."];
  } else if (site) {
    suite = ["Prochaine étape : remplissez le questionnaire de démarrage (textes, services, photos, domaine). Comptez une quinzaine de minutes ; vos réponses sont gardées à mesure.",
      u + "/depart", "", "Dès qu'il est envoyé, nous produisons votre site et vous écrivons quand l'aperçu est prêt."];
  } else if (marque && so && fm) {
    objet = `Merci ! Prochaine étape pour votre ${fm.nom} · ${d.entreprise}`;
    suite = ["Prochaine étape : remplissez le questionnaire de marque (le nom à mettre dans le logo, votre secteur, vos goûts et vos exemples). Comptez 5 minutes ; vos réponses sont gardées à mesure.",
      u + "/depart", "", `Dès qu'il est envoyé, nous préparons vos ${fm.propositions} propositions (${fm.delai}) et vous les envoyons par courriel. Vos fichiers finaux vous arrivent ensuite par un lien de téléchargement privé.`];
  } else if (kit && so) {
    objet = `Votre Trousse de marque est prête · ${d.entreprise}`;
    suite = ["Vos fichiers sans filigrane se téléchargent tout de suite, sur la page de votre commande :", u + "/kit", "Gardez-en une copie sur votre ordinateur."];
  } else {
    objet = `Merci ! ${fm ? fm.nom : "Votre commande"} pour ${d.entreprise}`;
    suite = [`Nous commençons votre projet${fm && fm.delai ? ` (${fm.delai})` : ""} et vous écrivons pour la suite.`];
  }
  const corps = [`Bonjour ${paPrenom(d)},`, "", `Votre paiement de ${enDollars(Math.round(Number(montant || 0) * 100))} est reçu. Merci de votre confiance !`, "", ...suite, "",
    ...(c ? paContrat(cat, d, so, c, { paye: Math.round(Number(montant || 0) * 100), numero }) : u ? [`Votre soumission : ${u}`] : []), "",
    "Une question ? Répondez simplement à ce courriel ou appelez-nous au 819 921-2085.", "", "L'équipe LMS Digital"].join("\n").replace(/\n{3,}/g, "\n\n");
  return { objet, corps };
}

/** Fiche de l'étude pour la production quotidienne de Claude (clients/<demande>/etude.json). */
export function paFicheEtude(cat, d, etude, maintenant = new Date()) {
  let calcul = null; try { calcul = lignesProjet(cat, d.donnees, { ajustements: d.ajustements || [] }); } catch { /* calcul indisponible */ }
  const { message, ...panier } = d.donnees || {};
  return {
    type: "etude", demande: d.id, recu: d.recu, echeance: new Date(+maintenant + PA_ETUDE_H * 3600e3).toISOString(),
    client: { entreprise: d.entreprise, nom: d.nom, contact: d.contact, region: d.region },
    message: message || "",
    options_etude: etude.map(o => ({ id: o.id, nom: o.nom, prix_depart: o.prix, mensuel_depart: o.mensuel ?? null, description: o.desc })),
    panier, calcul, alertes: alertesCommande(cat, d.donnees, d.region),        // à vérifier (stripe.js), comme dans commande.json
    ...(paSiteActuel(cat, d.donnees) ? { site_actuel: paSiteActuel(cat, d.donnees) } : {}),
    ...(paSurMesure(cat, d.donnees) ? { sur_mesure: paSurMesure(cat, d.donnees) } : {}),      // besoin structuré de l'assistant (validé)
    ...((gi => gi ? { gamme: gi } : {})(inclusGamme(cat, d.donnees))),   // comprises dans la gamme, gardées ou retirées (comme dans commande.json)
    a_faire: [
      ...(etude.some(o => o.id === PA_EXISTANT) ? [`Examiner le site actuel (${(paSiteActuel(cat, d.donnees) || {}).url || "adresse dans panier.existant"}) : plateforme, hébergeur, nombre de pages. Fichiers statiques (HTML) : le déménager tel quel, lignes mel_express (comprise) et forfait_annuel (forfait_seo en plus pour le but « google »), plus une ligne sur mesure pour le déménagement, sans gamme. Sinon : le refaire, lignes gamme_…, opt_migration, mel_… et les forfaits voulus. Une conversion sur mesure (ex. WordPress exporté en fichiers statiques) : une ligne sur mesure, avec la mise en ligne et un forfait qui l'héberge.`] : []),
      ...(estParticulier(d.donnees) ? [`Projet sur mesure (« J'ai un besoin particulier ») : le besoin structuré est dans panier.sur_mesure (besoins, description, budget, échéance, site actuel). Les options du panier sont au prix de départ : chiffrer le vrai prix avec des lignes sur mesure { "description", "montant" }. Aucun prix n'a été montré au client.`] : []),
      `Rédiger le cadrage dans clients/${d.id}/cadrage.md : besoins, livrables, hypothèses, exclusions, prix proposé et pourquoi.`,
      `Envoyer la soumission par un fichier retours/<AAAA-MM-JJ>-etude_soumission-${d.id}.json dans le dépôt lms-production (README de lms-production, section Retours ; jamais de route /admin) : { "demande": "${d.id}", "lignes": [articles du catalogue SANS prix, et lignes sur mesure { "description", "montant" } avant taxes], "message" }. Le serveur crée la soumission et envoie le lien au client.`,
      `Échéance promise au client : ${PA_ETUDE_H} h après la demande.`
    ]
  };
}

/**
 * Panier sur mesure : statut « etude », fiche dans la file de production, courriels (client et LMS).
 * o = { envoyerCourriel, catalogue, courriels } ; ctx.waitUntil pour les courriels.
 */
export async function paMettreAlEtude(env, d, etude, o, ctx) {
  const quand = new Date(), fiche = paFicheEtude(o.catalogue, d, etude, quand);
  try {
    await env.DB.batch([
      env.DB.prepare("UPDATE demandes SET statut = ?1 WHERE id = ?2").bind("etude", d.id),
      env.DB.prepare("INSERT INTO sortie (chemin, contenu, message, cree) VALUES (?1, ?2, ?3, ?4)").bind(cheminClient(d.id) + "/etude.json", texteBase64(JSON.stringify(fiche, null, 2)), "Demande à l'étude · " + d.id, quand.toISOString())
    ]);
  } catch (e) { console.log("Demande à l'étude :", e && e.message); }
  const pied = paPied(o.courriels, d.id), p = d.donnees || {}, taches = [];
  // public : déclenchés par un visiteur anonyme (POST /demande), dans la part des visiteurs du plafond commun (envois.js)
  if (paCourriel(d.contact)) { const m = paCourrielEtude(o.catalogue, d, etude); taches.push(o.envoyerCourriel(env, { a: d.contact, nom: d.nom, objet: m.objet, corps: m.corps + pied, priorite: "normal", public: true })); }
  const echeance = new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeStyle: "short", timeZone: "America/Toronto" }).format(new Date(fiche.echeance));
  taches.push(o.envoyerCourriel(env, { a: env.NOTIFIER || o.courriels.expediteur.adresse, nom: "LMS Digital", priorite: "normal", public: true, objet: `À l'étude · ${d.id} · ${d.entreprise}`, corps: [
    `Demande sur mesure ${d.id} : à l'étude. Soumission promise au client d'ici ${PA_ETUDE_H} h, soit avant le ${echeance}.`, "",
    `À étudier : ${etude.map(x => x.prix == null ? x.nom : `${x.nom} (dès ${x.prix} $${x.mensuel ? ` + ${x.mensuel} $/mois` : ""})`).join(", ")}`, "",
    // comprises dans la gamme : à produire (option avancée choisie comprise), ou retirées (etude.json › gamme)
    ...((L => (L.length ? [...L, ""] : []))([ligneInclusGardes(fiche.gamme), ligneInclusRetires(fiche.gamme)].filter(Boolean))),
    ...(paSiteActuel(o.catalogue, p) ? (sa => [`Site actuel : ${sa.url || "—"} · ${sa.plateforme_nom || "plateforme non précisée"} · but : ${sa.but_nom || sa.but || "—"}`, ""])(paSiteActuel(o.catalogue, p)) : []),
    `Entreprise : ${d.entreprise}`, `Nom : ${d.nom}`, `Contact : ${d.contact}`, `Région : ${d.region}`,
    ...paSurMesureTexte(paSurMesure(o.catalogue, p)),
    `Point de départ : ${p.metier || "—"}`, `Total estimé (prix de départ) : ${fiche.calcul ? fiche.calcul.total + " $ avant taxes" : "—"}`, "",
    `Message : ${p.message || "—"}`, "",
    `Le panier et le message sont dans la file de production : ${cheminClient(d.id)}/etude.json.`,
    "Pour envoyer : /admin › Ajuster le prix (au besoin), puis « Envoyer la soumission »."
  ].join("\n") }));
  ctx.waitUntil(Promise.allSettled(taches));
}

/** « Envoyer la soumission » (/admin) : le lien part au client par courriel. Retourne { envoye, a } ou { envoye: false, raison }. */
export async function paEnvoyerSoumission(env, d, url, so, o) {
  if (so.statut === "acceptee") return { envoye: false, raison: "La soumission est déjà acceptée" };
  if (!env.ZEPTO_TOKEN) return { envoye: false, raison: "Courriels pas encore branchés (ZEPTO_TOKEN)" };
  if (!paCourriel(d.contact)) return { envoye: false, raison: "Le contact du client n'est pas un courriel" };
  const c = paCommandeValide(o.catalogue, d);
  if (!c) return { envoye: false, raison: "Soumission impossible à chiffrer" };
  const m = paCourrielSoumission(o.catalogue, d, url, so, c, d.statut === "etude" ? "etude" : "nouvelle");
  const r = await o.envoyerCourriel(env, { a: d.contact, nom: d.nom, objet: m.objet, corps: m.corps + paPied(o.courriels, d.id), priorite: "critique" });
  return r && r.ok ? { envoye: true, a: d.contact } : { envoye: false, raison: "ZeptoMail a répondu " + ((r && r.status) || "?") + (r && r.detail ? " : " + r.detail : "") };
}

/* ------------------------------------------------------------------ rappel doux, 48 h après la soumission */
const PA_SQL_RAPPELS = "SELECT s.jeton, s.demande, s.cree, s.expire, s.statut, d.recu, d.statut AS statut_demande, d.entreprise, d.nom, d.contact, d.region, d.donnees, d.total, a.lignes AS ajustements " +
  "FROM soumissions s JOIN demandes d ON d.id = s.demande LEFT JOIN ajustements a ON a.demande = s.demande " +
  "LEFT JOIN soumission_rappels r ON r.cle = s.demande || '|' || s.cree " +
  "WHERE r.cle IS NULL AND s.cree <= ?1 AND s.cree > ?2 AND (s.statut = 'acceptee' OR s.expire > ?3) AND d.statut NOT IN ('client', 'fermee') " +
  "AND NOT EXISTS (SELECT 1 FROM soumissions s2 WHERE s2.demande = s.demande AND s2.cree > s.cree) " +
  "AND NOT EXISTS (SELECT 1 FROM factures f WHERE f.demande = s.demande AND f.type IN ('depot', 'complet') AND f.statut = 'paid') " +
  "ORDER BY s.cree LIMIT ?4";
const paHeureQc = m => Number(new Intl.DateTimeFormat("en-CA", { hour: "numeric", hourCycle: "h23", timeZone: "America/Toronto" }).format(m));

/** Un seul rappel par soumission ; seulement de jour ; une soumission vieille de plus de 7 jours n'est jamais relancée. */
export async function paRappels(env, o, maintenant = new Date()) {
  if (!env.ZEPTO_TOKEN) return { saute: "sans_courriel" };
  const h = paHeureQc(maintenant);
  if (h < PA_HEURES[0] || h >= PA_HEURES[1]) return { saute: "hors_heures" };
  await o.assurerTables(env);
  const iso = ms => new Date(ms).toISOString();
  const { results } = await env.DB.prepare(PA_SQL_RAPPELS).bind(iso(+maintenant - 48 * 3600e3), iso(+maintenant - 7 * 864e5), maintenant.toISOString(), PA_LOT_RAPPELS).all();
  let envoyes = 0, exclus = 0;
  for (const x of results || []) {
    const noter = ok => env.DB.prepare("INSERT OR IGNORE INTO soumission_rappels (cle, demande, envoye, ok) VALUES (?1, ?2, ?3, ?4)").bind(x.demande + "|" + x.cree, x.demande, maintenant.toISOString(), ok).run();
    let d, c;
    try {
      d = { id: x.demande, recu: x.recu, statut: x.statut_demande, entreprise: x.entreprise, nom: x.nom, contact: x.contact, region: x.region, total: x.total ?? null, donnees: JSON.parse(x.donnees || "{}"), ajustements: JSON.parse(x.ajustements || "[]") };
      await fgAttacher(env, o.catalogue, d); fgSoumission(d, x);                // les prix figés de cette soumission (figer.js)
      c = paCommandeValide(o.catalogue, d);
    } catch { c = null; }
    if (!c || !paCourriel(d.contact)) { await noter(0); continue; }        // contact par téléphone ou soumission illisible : rien à envoyer
    const m = paCourrielSoumission(o.catalogue, d, PA_ORIGINE + "/s/" + x.jeton, x, c, "rappel");
    // public : adresse jamais vérifiée (soumission ni acceptée ni payée, créée par un visiteur anonyme) : part des visiteurs.
    // Non essentiel (desabo.js › DSB_TYPES) : retenu pour une personne désabonnée des courriels de LMS.
    const r = await o.envoyerCourriel(env, { a: d.contact, nom: d.nom, objet: m.objet, corps: m.corps + paPied(o.courriels, d.id), priorite: "normal", public: true,
      desabo: { site: DSB_LMS, type: "lms_rappel_soumission" } });
    await noter(r && r.ok ? 1 : 0);                                          // noté même en échec ou retenu : jamais deux rappels
    if (r && r.ok) envoyes++; else if (r && r.exclu) exclus++;
  }
  return { envoyes, examines: (results || []).length, ...(exclus ? { exclus } : {}) };
}

/** Tâches planifiées du parcours : rappels aux 5 minutes, purge chaque jour. */
export async function paTache(env, o, cron, maintenant = new Date()) {
  if (cron === "17 7 * * *") { await o.assurerTables(env); await env.DB.prepare("DELETE FROM soumission_rappels WHERE envoye < ?1").bind(new Date(+maintenant - 90 * 864e5).toISOString()).run(); return { purge: true }; }
  return paRappels(env, o, maintenant);
}
