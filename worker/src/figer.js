/**
 * LMS Digital — prix figés : une soumission émise garde ses prix, même si le catalogue change.
 *
 * Au moment où la soumission est émise au client (index.js, assurerSoumission), on fige ses lignes chiffrées :
 * articles, quantités, montants unitaires, sous-total, taxes (taux et montants), dépôt et solde, mensualités,
 * forfait annuel, version du catalogue et période (« unique » : un seul prix par article ; « lancement » pour les soumissions
 * figées avant le 19 déc. 2026, pendant les prix de lancement), description de chaque ligne et version des conditions de service
 * (conditions : entreprise.legal_maj, AAAA-MM-JJ ; adresse permanente publiée par tools/build.py), notée à l'émission et gardée à
 * l'acceptation : c'est la version que le client accepte (LPC, art. 54.6 ; conditions, art. 17).
 * Table prix_figes, une ligne par soumission (clé « <demande>|<émise le> »,
 * comme soumission_rappels : jamais le jeton du lien), ou « d:<demande> » quand une facture est créée sans soumission
 * (facturation directe dans /admin). Aucun renseignement personnel : des articles, des montants et des dates.
 *
 * Règle de validité (conditions de service, art. 2 : « Elle est valide 30 jours ») :
 *   - une soumission garde ses prix jusqu'à son échéance (soumissions.expire, VALIDITE_JOURS = 30 jours) ;
 *   - acceptée, ou facturée (dépôt, paiement complet ou solde), elle les garde jusqu'à la livraison (engage_le) ;
 *   - échue sans acceptation ni facture : ses prix ne valent plus ; la nouvelle soumission est chiffrée au catalogue
 *     du jour et dit au client qu'elle remplace l'ancienne (champ remplace).
 * La période notée ne change jamais après coup : une soumission figée aux prix de lancement les garde.
 *
 * Le dépôt, le solde, les factures Stripe et les mensualités de démarrage lisent d.fige (lignesProjet, option fige) ;
 * les ajustements de /admin/ajustements s'ajoutent toujours par-dessus, au moment du calcul.
 *
 * Migration douce : une demande qui a une soumission ou une facture mais aucune ligne figée est figée au prochain accès
 * (lireDemande), avec le catalogue qui était en vigueur quand on peut le retrouver (montant de la première facture,
 * sinon total affiché par le site à la demande, comparés à la grille du jour et aux grilles d'avant, FG_HISTORIQUE),
 * sinon avec le catalogue du jour : source « migration_jour », écrite dans le journal du Worker.
 *
 * Tous les noms de ce module commencent par « fg » ou « FG_ » (le Worker est assemblé en un seul fichier).
 */
import { lignesProjet, validerAjustements, descriptionLigne, taxesLignes, facturesCents } from "./stripe.js";

const FG_COLS = "cle, demande, emise, fige_le, garanti_jusqu, engage_le, version, periode, source, prix";
export const FG_SQL = [
  "CREATE TABLE IF NOT EXISTS prix_figes (cle TEXT PRIMARY KEY, demande TEXT NOT NULL, emise TEXT, fige_le TEXT NOT NULL, garanti_jusqu TEXT, engage_le TEXT, version TEXT NOT NULL, periode TEXT NOT NULL, source TEXT NOT NULL, prix TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_prix_figes_demande ON prix_figes (demande)"
];
const FG_SQL_LIRE = `SELECT ${FG_COLS} FROM prix_figes WHERE demande = ?1 ORDER BY fige_le DESC LIMIT 20`;
export const FG_SQL_TOUS = `SELECT ${FG_COLS} FROM prix_figes ORDER BY fige_le DESC LIMIT 2000`;
const FG_SQL_INSERER = `INSERT INTO prix_figes (${FG_COLS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) ON CONFLICT(cle) DO NOTHING`;
const FG_SQL_ENGAGER = "UPDATE prix_figes SET engage_le = ?1 WHERE cle = ?2 AND engage_le IS NULL";
/** Acceptation d'une soumission figée avant la version des conditions : la version acceptée est ajoutée à ses prix. */
const FG_SQL_ENGAGER_CONDITIONS = "UPDATE prix_figes SET engage_le = ?1, prix = ?3 WHERE cle = ?2 AND engage_le IS NULL";
/** Étude revue avant l'acceptation : seule une ligne pas encore engagée peut être refigée. */
const FG_SQL_REFIGER = "UPDATE prix_figes SET fige_le = ?1, version = ?2, periode = ?3, source = ?4, prix = ?5 WHERE cle = ?6 AND engage_le IS NULL";
const FG_SQL_PURGER = "DELETE FROM prix_figes WHERE demande NOT IN (SELECT id FROM demandes)";
/** Province de l'adresse d'affaires différente de celle du départ : mêmes lignes, taxes de la province de l'adresse (fgRegion). */
const FG_SQL_TAXES = "UPDATE prix_figes SET prix = ?1 WHERE cle = ?2";
/** Indices pour la migration : la dernière soumission (ou des NULL), les factures du projet et la première facturée. */
const FG_FACT = "FROM factures f WHERE f.demande = ?1 AND f.statut != 'void' AND f.type IN ";
const FG_SQL_INDICES = "SELECT s.cree, s.expire, s.statut, s.accepte_le, " +
  `(SELECT COUNT(*) ${FG_FACT}('depot', 'complet', 'solde')) AS fg_nf, ` +
  `(SELECT MIN(f.cree) ${FG_FACT}('depot', 'complet', 'solde')) AS fg_premiere, ` +
  `(SELECT f.type ${FG_FACT}('depot', 'complet') ORDER BY f.cree LIMIT 1) AS fg_type, ` +
  `(SELECT f.montant ${FG_FACT}('depot', 'complet') ORDER BY f.cree LIMIT 1) AS fg_montant ` +
  "FROM (SELECT 1) AS un LEFT JOIN soumissions s ON s.demande = ?1 ORDER BY s.cree DESC LIMIT 1";

/**
 * Grilles de prix des catalogues d'avant (pour la migration seulement) : [prix de lancement, prix régulier] ou
 * [lancement, régulier, mensuel de lancement, mensuel régulier]. Toutes ces demandes datent des prix de lancement (avant le
 * 19 déc. 2026) : c'est le premier montant qui compte. Un article retiré du catalogue depuis (ex. forfait Hébergement mensuel) ne se
 * rechiffre plus : la demande est figée au catalogue du jour, et le journal le dit (migration_jour).
 * 2026-12-16d à 2026-12-16g : même grille (en ligne avant la grille 2026-12-16h) ; 2026-12-16h : en ligne jusqu'à la grille 2026-12-19a.
 */
export const FG_HISTORIQUE = [{
  version: "2026-12-16h", versions: ["2026-12-16h"],
  grille: {
    gamme_essentiel: [129, 259], gamme_minimaliste: [349, 699], gamme_haut: [999, 1999],
    opt_page: [59, 119], opt_anglais: [119, 239], opt_redaction: [29, 59], opt_migration: [119, 239],
    opt_rdv: [89, 179], opt_evenements: [109, 219], opt_soumission: [149, 299], opt_paiements: [129, 259], opt_boutique: [399, 799],
    opt_import: [79, 159], opt_fournisseur: [149, 299], opt_anim2d: [149, 299], opt_modele3d: [399, 799], opt_config3d: [799, 1599],
    opt_chat: [149, 299, 19, 39], opt_app: [99, 199], opt_portail: [599, 1199, 19, 39], opt_gestion: [1299, 2599, 49, 99],
    opt_logo: [129, 259], opt_marque: [349, 699], mel_express: [149, 299], mel_legale: [199, 399], mel_boutique: [349, 699],
    marque_kit: [35, 79], marque_logo: [129, 259], marque_marque: [349, 699],
    forfait_seo: [149, 299], forfait_reseaux: [149, 299]
  }
}, {
  version: "2026-12-16g", versions: ["2026-12-16d", "2026-12-16e", "2026-12-16f", "2026-12-16g"],
  grille: {
    gamme_essentiel: [79, 199], gamme_minimaliste: [199, 499], gamme_haut: [499, 1299],
    opt_page: [39, 79], opt_anglais: [69, 149], opt_redaction: [19, 39], opt_galerie: [49, 99], opt_migration: [79, 159],
    opt_rdv: [59, 129], opt_evenements: [69, 149], opt_soumission: [89, 179], opt_paiements: [79, 159], opt_boutique: [249, 499],
    opt_import: [49, 99], opt_fournisseur: [79, 159], opt_anim2d: [99, 199], opt_modele3d: [249, 499], opt_config3d: [499, 999],
    opt_chat: [99, 199, 15, 25], opt_app: [59, 119], opt_portail: [399, 799, 15, 20], opt_gestion: [799, 1599, 29, 49],
    opt_logo: [79, 199], opt_marque: [199, 449], mel_express: [99, 249], mel_legale: [149, 349], mel_boutique: [249, 549],
    marque_kit: [35, 79], marque_logo: [79, 199], marque_marque: [199, 449],
    forfait_hebergement: [15, 25], forfait_courriel: [5, 8], forfait_tranquillite: [29, 59], forfait_seo: [99, 199],
    forfait_reseaux: [149, 299], forfait_croissance: [279, 549]
  }
}];

const FG_CHAMPS = ["v", "site", "type", "region", "taux", "lignes", "mensuels", "annuels", "base", "remplace", "conditions"];
/** Version des conditions en vigueur (catalogue › entreprise.legal_maj). */
export const fgConditions = cat => (cat.entreprise && cat.entreprise.legal_maj) || null;
const FG_PRODUIT = /_(?:(?:mensuel_)?(?:lancement|regulier)|mensuel|annuel)$/;     // lms_opt_chat_mensuel → lms_opt_chat ; lms_forfait_annuel_annuel → lms_forfait_annuel
const fgSomme = a => a.reduce((t, x) => t + x, 0);
/** Période de prix notée avec les lignes figées : « unique » (un seul prix par article depuis le 19 déc. 2026). */
export const fgPeriode = () => "unique";
/** Clé des prix d'une soumission : la demande et la date d'émission (jamais le jeton du lien). */
export const fgCle = (demande, emise) => demande + "|" + emise;

export async function fgTables(env) { for (const q of FG_SQL) await env.DB.prepare(q).run(); }

/**
 * Les lignes chiffrées d'une demande au catalogue donné, sans les ajustements (ils s'ajoutent au calcul).
 * Montants des lignes en dollars (comme lignesProjet) ; base : sous-total, taxes, total, premier paiement et solde, en cents.
 */
export function fgCalculer(cat, d, periode) {
  const calc = lignesProjet(cat, d.donnees);
  const type = calc.site ? "depot" : "complet";
  const desc = cle => descriptionLigne(cat, cle, d.donnees);                         // ce que le client achète, tel qu'il l'a lu (LPC, art. 54.4 d)
  const lignes = calc.lignes.map(l => ({ cle: l.cle, nom: l.nom, quantite: 1, unitaire: l.montant, montant: l.montant, desc: desc(l.cle) }));
  const rec = m => ({ cle: m.cle, produit: m.cle.replace(FG_PRODUIT, ""), nom: m.nom, quantite: 1, unitaire: m.montant, montant: m.montant, desc: desc(m.cle) });
  const mensuels = calc.mensuels.map(rec), annuels = (calc.annuels || []).map(rec);
  return fgAvecTaxes(cat, { v: 1, site: calc.site, type, lignes, mensuels, ...(annuels.length ? { annuels } : {}) }, d.region);
}
/** Taux et montants de taxes de la province (QC ou ON) sur des lignes figées : sous-total, taxes, total, premier paiement et solde, en cents.
 *  Même calcul que les factures et la soumission (stripe.js › facturesCents) : total = premier + solde, au cent près. */
function fgAvecTaxes(cat, prix, region) {
  const r = region === "ON" ? "ON" : "QC", taux = ((cat.taxes && cat.taxes[r]) || cat.taxes.QC).map(([nom, pct]) => [nom, pct]), type = prix.type;
  const fc = facturesCents(taux, prix.lignes.map(l => l.montant), type), cm = (prix.mensuels || []).map(m => Math.round(m.montant * 100)), txM = taxesLignes(taux, cm);
  const ca = (prix.annuels || []).map(m => Math.round(m.montant * 100)), txA = taxesLignes(taux, ca);
  return { ...prix, region: r, taux,
    base: { sous_total: fc.sous, taxes: fc.tx, total: fc.total, premier: fc.premier.total, solde: fc.solde.total, mensuel_sous_total: fgSomme(cm), mensuel_taxes: txM, mensuel_total: fgSomme(cm) + fgSomme(txM.map(t => t.montant)),
      ...(ca.length ? { annuel_sous_total: fgSomme(ca), annuel_taxes: txA, annuel_total: fgSomme(ca) + fgSomme(txA.map(t => t.montant)) } : {}) } };
}

/** Premier paiement (dépôt ou complet), taxes incluses, ajustements compris : comme soumission.js › chiffrer. */
function fgPremier(prix, ajustements, type) {
  const m = [...prix.lignes.map(l => l.montant), ...(validerAjustements(ajustements) || []).map(a => a.montant)];
  return facturesCents(prix.taux, m, type).premier.total;
}

/** Catalogue d'avant : le catalogue du jour avec les prix d'une grille de FG_HISTORIQUE. */
function fgGrille(cat, h) {
  const g = h.grille;
  const px = (o, k) => { const v = g[k]; if (!v) return o; const n = { ...o, prix: v[0] }; if (v.length > 2) n.mensuel = v[2]; return n; };
  return {
    ...cat, version: h.version,
    gammes: cat.gammes.map(x => px(x, "gamme_" + x.id)),
    options: cat.options.map(gr => ({ ...gr, items: gr.items.map(o => px(o, "opt_" + o.id)) })),
    mise_en_ligne: { ...cat.mise_en_ligne, forfaits: cat.mise_en_ligne.forfaits.map(m => px(m, "mel_" + m.id)) },
    createur_marque: { ...cat.createur_marque, forfaits: cat.createur_marque.forfaits.map(f => px(f, "marque_" + f.id)) },
    forfaits: cat.forfaits.map(f => px(f, "forfait_" + f.id))
  };
}

/**
 * Le catalogue qui était en vigueur pour une demande sans lignes figées : celui dont la première facture (dépôt ou complet,
 * taxes et ajustements compris) a le même montant, sinon celui qui redonne le total avant taxes affiché par le site.
 * Le catalogue du jour d'abord : à montants égaux, c'est lui. Aucun indice concluant : catalogue du jour (source migration_jour).
 */
export function fgEnVigueur(cat, d, periode, x = {}) {
  const cands = [];
  for (const c of [cat, ...FG_HISTORIQUE.map(h => fgGrille(cat, h))]) { try { cands.push({ version: c.version, prix: fgCalculer(c, d, periode) }); } catch { /* article absent de cette grille */ } }
  if (!cands.length || cands[0].version !== cat.version) throw new Error("lignes impossibles à chiffrer au catalogue du jour");
  if (x.fg_montant != null && (x.fg_type === "depot" || x.fg_type === "complet")) {
    const voulu = Math.round(Number(x.fg_montant) * 100);
    const t = cands.find(k => Math.abs(fgPremier(k.prix, d.ajustements, x.fg_type) - voulu) <= 1);
    if (t) return { ...t, source: "migration", indice: "facture" };
  }
  if (typeof d.total === "number" && isFinite(d.total)) {
    const t = cands.find(k => k.prix.base.sous_total === Math.round(d.total * 100));
    if (t) return { ...t, source: "migration", indice: "total du site" };
  }
  return { ...cands[0], source: "migration_jour", indice: x.fg_montant != null ? "montant de la facture sans correspondance" : typeof d.total === "number" ? "total du site sans correspondance" : "aucun montant d'origine" };
}

/* ------------------------------------------------------------------ lecture et écriture */
function fgDecoder(r) {
  let p; try { p = JSON.parse(r.prix || "{}"); } catch { return null; }
  if (!p || !Array.isArray(p.lignes)) return null;
  return { cle: r.cle, demande: r.demande, emise: r.emise || null, fige_le: r.fige_le, garanti_jusqu: r.garanti_jusqu || null,
    engage_le: r.engage_le || null, version: r.version, periode: r.periode, source: r.source, ...p };
}
async function fgInserer(env, f) {
  const prix = {}; for (const k of FG_CHAMPS) if (f[k] !== undefined) prix[k] = f[k];
  await env.DB.prepare(FG_SQL_INSERER).bind(f.cle, f.demande, f.emise || null, f.fige_le, f.garanti_jusqu || null, f.engage_le || null,
    f.version, f.periode, f.source, JSON.stringify(prix)).run();
}
/** Une soumission échue n'est pas une garantie ; « d:<demande> » est toujours engagée. */
export function fgChoisir(rows, maintenant = new Date()) {
  const eng = rows.filter(r => r.engage_le).sort((a, b) => String(a.engage_le).localeCompare(String(b.engage_le)))[0];
  if (eng) return eng;
  return rows.filter(r => r.garanti_jusqu && new Date(r.garanti_jusqu) > maintenant).sort((a, b) => String(b.fige_le).localeCompare(String(a.fige_le)))[0] || null;
}
/** Toutes les lignes figées (FG_SQL_TOUS), par demande : pour la liste de /admin. */
export function fgParDemande(results) {
  const out = {};
  for (const r of results || []) { const f = fgDecoder(r); if (f) (out[f.demande] = out[f.demande] || []).push(f); }
  return out;
}
/** Résumé lisible (liste /admin, fiche de commande de la production). */
export const fgResume = f => (f ? { version: f.version, periode: f.periode, source: f.source, emise: f.emise, fige_le: f.fige_le, garanti_jusqu: f.garanti_jusqu,
  engage_le: f.engage_le, sous_total: f.base ? f.base.sous_total / 100 : null, total_taxes_incluses: f.base ? f.base.total / 100 : null,
  conditions: f.conditions || null } : null);       // version des conditions de service notée avec la soumission (acceptée avec elle)

/**
 * Lit les lignes figées d'une demande : d.figes (toutes), d.fige (celles qui comptent : engagées, sinon encore garanties, sinon null).
 * Sans aucune ligne figée mais avec une soumission ou une facture : migration douce (fgMigrer).
 */
export async function fgAttacher(env, cat, d, maintenant = new Date()) {
  if (!d) return d;
  const { results } = await env.DB.prepare(FG_SQL_LIRE).bind(d.id).all();
  let rows = (results || []).map(fgDecoder).filter(Boolean);
  if (!rows.length) { const m = await fgMigrer(env, cat, d, maintenant); if (m) rows = [m]; }
  d.figes = rows; d.fige = fgChoisir(rows, maintenant);
  return d;
}

async function fgMigrer(env, cat, d, maintenant) {
  const x = await env.DB.prepare(FG_SQL_INDICES).bind(d.id).first();
  if (!x || (!x.cree && !Number(x.fg_nf))) return null;                 // ni soumission ni facture : rien n'a encore été promis
  let choix; try { choix = fgEnVigueur(cat, d, fgPeriode(cat, d), x); } catch (e) { console.log(`Prix figés : migration impossible pour ${d.id} (${e && e.message}).`); return null; }
  // une grille d'avant (FG_HISTORIQUE) date des prix de lancement : la soumission le dit encore (« Prix de lancement garantis… »)
  const periode = choix.version !== cat.version ? "lancement" : fgPeriode(cat, d);
  const engage = x.cree && x.statut === "acceptee" ? x.accepte_le || x.cree : Number(x.fg_nf) ? x.fg_premiere || maintenant.toISOString() : null;
  const f = { cle: x.cree ? fgCle(d.id, x.cree) : "d:" + d.id, demande: d.id, emise: x.cree || null, fige_le: maintenant.toISOString(),
    garanti_jusqu: x.cree ? x.expire : null, engage_le: engage, version: choix.version, periode, source: choix.source, ...choix.prix };
  await fgInserer(env, f);
  console.log(choix.source === "migration_jour"
    ? `Prix figés (migration) : ${d.id} figée au catalogue du jour ${cat.version} (${choix.indice}).`
    : `Prix figés (migration) : ${d.id} figée au catalogue ${choix.version} en vigueur (indice : ${choix.indice}).`);
  return f;
}

/** Page /s/<jeton> : les prix engagés de la demande, sinon ceux de cette soumission (même échue : ce qu'elle disait). */
export function fgSoumission(d, so) {
  const rows = d.figes || [];
  d.fige = fgChoisir(rows.filter(r => r.engage_le)) || rows.find(r => r.cle === fgCle(d.id, so.cree)) || d.fige || null;
  return d.fige;
}

/**
 * Nouvelle soumission émise (index.js, assurerSoumission) : on fige ses lignes au catalogue du jour, garanties jusqu'à son échéance.
 * Des prix déjà engagés (acceptés ou facturés) restent ceux du projet. Une soumission échue remplacée est notée (remplace).
 */
export async function fgEmettre(env, cat, d, so) {
  if (d.fige && d.fige.engage_le) return d.fige;
  const periode = fgPeriode(cat, d);
  let prix; try { prix = fgCalculer(cat, d, periode); } catch (e) { console.log(`Prix figés : soumission de ${d.id} impossible à chiffrer (${e && e.message}).`); return null; }
  const cle = fgCle(d.id, so.cree);
  const prec = (d.figes || []).filter(r => r.emise && r.cle !== cle).sort((a, b) => String(b.emise).localeCompare(String(a.emise)))[0];
  if (prec) prix.remplace = { emise: prec.emise, expiree: prec.garanti_jusqu, version: prec.version, total: prec.base ? prec.base.total : null };
  const f = { cle, demande: d.id, emise: so.cree, fige_le: so.cree, garanti_jusqu: so.expire, engage_le: null,
    version: cat.version, periode, source: "emission", ...prix, conditions: fgConditions(cat) };
  await fgInserer(env, f);
  d.figes = [f, ...(d.figes || [])]; d.fige = f;
  return f;
}

/**
 * Nouvelle étude reçue de la production avant l'acceptation (retours.js, etude_soumission) : la même soumission
 * reprend les lignes revues. Ses prix sont refigés au catalogue du jour ; une ligne déjà engagée ne bouge jamais.
 */
export async function fgRefiger(env, cat, d, so, quand = new Date().toISOString()) {
  const cle = fgCle(d.id, so.cree), ex = (d.figes || []).find(r => r.cle === cle);
  if (ex && ex.engage_le) return ex;
  if (!ex) return fgEmettre(env, cat, d, so);
  const periode = fgPeriode(cat, d);
  let prix; try { prix = fgCalculer(cat, d, periode); } catch (e) { console.log(`Prix figés : étude de ${d.id} impossible à chiffrer (${e && e.message}).`); return ex; }
  const f = { ...ex, fige_le: quand, version: cat.version, periode, source: "etude", ...prix, conditions: ex.conditions || fgConditions(cat) }, p = {};
  for (const k of FG_CHAMPS) if (f[k] !== undefined) p[k] = f[k];
  await env.DB.prepare(FG_SQL_REFIGER).bind(quand, f.version, periode, "etude", JSON.stringify(p), cle).run();
  d.figes = [f, ...(d.figes || []).filter(r => r.cle !== cle)]; d.fige = f;
  return f;
}

/**
 * Acceptation de la soumission, ou première facture (dépôt, complet, solde) : les prix comptent jusqu'à la livraison.
 * Rien de figé (facture directe dans /admin, soumission échue) : figés maintenant, au catalogue du jour.
 */
export async function fgEngager(env, cat, d, { so = null, quand = new Date().toISOString() } = {}) {
  const f = d.fige;
  if (f && f.engage_le) return f;
  if (f && f.conditions) { await env.DB.prepare(FG_SQL_ENGAGER).bind(quand, f.cle).run(); f.engage_le = quand; return f; }
  if (f) {                                               // figée avant la version des conditions : celle en vigueur, notée maintenant
    f.conditions = fgConditions(cat); const p = {}; for (const k of FG_CHAMPS) if (f[k] !== undefined) p[k] = f[k];
    await env.DB.prepare(FG_SQL_ENGAGER_CONDITIONS).bind(quand, f.cle, JSON.stringify(p)).run(); f.engage_le = quand; return f;
  }
  const periode = fgPeriode(cat, d);
  const n = { cle: so ? fgCle(d.id, so.cree) : "d:" + d.id, demande: d.id, emise: so ? so.cree : null, fige_le: quand, garanti_jusqu: null, engage_le: quand,
    version: cat.version, periode, source: so ? "acceptation" : "facture", ...fgCalculer(cat, d, periode), conditions: fgConditions(cat) };
  await fgInserer(env, n);
  d.figes = [n, ...(d.figes || [])]; d.fige = n;
  return n;
}

/**
 * Adresse d'affaires dans une autre province que celle choisie au départ (soumission.js › adrRegion, à l'acceptation) : les lignes
 * figées ne bougent pas (prix garantis), seules les taxes suivent la province de l'adresse. Une écriture, seulement si la province change.
 */
export async function fgRegion(env, cat, d, region) {
  const f = d.fige, r = region === "ON" ? "ON" : "QC";
  if (!f || !Array.isArray(f.lignes) || (f.region === "ON" ? "ON" : "QC") === r) return f;
  const n = fgAvecTaxes(cat, { ...f, type: f.type || (f.site ? "depot" : "complet") }, r), p = {};
  for (const k of FG_CHAMPS) if (n[k] !== undefined) p[k] = n[k];
  await env.DB.prepare(FG_SQL_TAXES).bind(JSON.stringify(p), f.cle).run();
  d.figes = [n, ...(d.figes || []).filter(x => x.cle !== f.cle)]; d.fige = n;
  return n;
}

/** Tâche quotidienne : les lignes figées partent avec leur demande (purge de 12 mois, index.js). */
export async function fgPurger(env) { await env.DB.prepare(FG_SQL_PURGER).run(); }
