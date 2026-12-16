/**
 * LMS Digital — soumission en ligne (lien privé envoyé au client).
 *
 * GET  /s/<jeton>   page de soumission : lignes recalculées, taxes, dépôt, forfaits mensuels, conditions.
 * POST /s/<jeton>   acceptation (case « J'accepte » obligatoire) : enregistre l'acceptation, crée la facture
 *                   de dépôt (ou de paiement complet) dans Stripe et renvoie le client vers la page de paiement.
 * Les montants affichés suivent le même calcul que la facture (taxes arrondies ligne par ligne, comme Stripe).
 */
import { lignesProjet, part, enSolde } from "./stripe.js";

export const VALIDITE_JOURS = 30;
const escS = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const enDollars = c => new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" }).format(c / 100);
const dateLongue = iso => new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeZone: "America/Toronto" }).format(new Date(iso));

export function nouveauJeton() {
  return [...crypto.getRandomValues(new Uint8Array(20))].map(b => b.toString(16).padStart(2, "0")).join("");
}
export const jetonValide = j => typeof j === "string" && /^[0-9a-f]{40}$/.test(j);

/** Taxes d'une liste de montants en cents, arrondies ligne par ligne. */
export function taxes(cat, region, montantsCents) {
  const taux = (cat.taxes && cat.taxes[region]) || cat.taxes.QC;
  return taux.map(([nom, pct]) => ({ nom, pct, montant: montantsCents.reduce((t, m) => t + Math.round(m * pct / 100), 0) }));
}

/** Tout ce qu'affiche la soumission, en cents. */
export function chiffrer(cat, d) {
  const calc = lignesProjet(cat, d.donnees, { prixRegulier: !enSolde(cat, d.recu), ajustements: d.ajustements });
  const type = calc.site ? "depot" : "complet";
  const lignes = calc.lignes.map(l => ({ ...l, cents: Math.round(l.montant * 100) }));
  const sous = lignes.reduce((t, l) => t + l.cents, 0);
  const tx = taxes(cat, d.region, lignes.map(l => l.cents));
  const total = sous + tx.reduce((t, x) => t + x.montant, 0);
  const premiers = lignes.map(l => part(l.montant, type));
  const txP = taxes(cat, d.region, premiers);
  const premier = premiers.reduce((a, b) => a + b, 0) + txP.reduce((t, x) => t + x.montant, 0);
  const mensuels = calc.mensuels.map(m => ({ ...m, cents: Math.round(m.montant * 100) }));
  const sousM = mensuels.reduce((t, m) => t + m.cents, 0);
  const txM = taxes(cat, d.region, mensuels.map(m => m.cents));
  return { calc, type, lignes, sous, tx, total, premier, reste: total - premier, mensuels, sousM, txM, totalM: sousM + txM.reduce((t, x) => t + x.montant, 0) };
}

const STYLE = `<style>
:root{color-scheme:light;--bg:#F7F7F5;--card:#fff;--ink:#18181B;--mut:#6B6B73;--line:#E6E4DF;--ac:#FF5B23;--acd:#C2410C;--ok:#18794E;--oks:#E9F6EF}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:15.5px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:860px;margin:0 auto;padding:28px 18px 60px}.doc{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:clamp(18px,4vw,40px)}
.hd{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:flex-start;border-bottom:2px solid var(--ink);padding-bottom:18px}
.logo{display:flex;align-items:center;gap:10px;font-weight:700;font-size:18px}.logo i{width:28px;height:28px;border-radius:8px;background:var(--ac);display:inline-block}
h1{font-size:28px;line-height:1.1;margin:14px 0 4px}.mut{color:var(--mut)}.small{font-size:13px}
.parties{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:18px;margin:22px 0}.parties h2{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--mut);margin:0 0 6px}.parties p{margin:0}
table{width:100%;border-collapse:collapse;margin:8px 0 4px}td{padding:9px 0;border-bottom:1px solid var(--line);vertical-align:top}td:last-child{text-align:right;white-space:nowrap;padding-left:16px}
tr.st td{border-bottom:0;padding:4px 0;color:var(--mut)}tr.tot td{border-top:2px solid var(--ink);border-bottom:0;font-weight:700;font-size:18px;padding-top:12px}
h3{font-size:17px;margin:26px 0 6px}.box{background:var(--bg);border-radius:12px;padding:14px 16px;margin:10px 0}.box b{font-size:17px}
ul{padding-left:20px;margin:6px 0}li{margin:3px 0}
form{margin-top:26px;border-top:1px solid var(--line);padding-top:20px}label.ok{display:flex;gap:10px;align-items:flex-start;font-size:15px;cursor:pointer}label.ok input{width:22px;height:22px;margin-top:1px;flex:none;accent-color:var(--ink)}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 22px;border-radius:12px;border:0;background:var(--ink);color:#fff;font-family:inherit;font-weight:600;font-size:16px;line-height:1;text-decoration:none;cursor:pointer;margin-top:14px}
.btn.sec{background:var(--card);color:var(--ink);border:1px solid var(--line)}.btn:focus-visible,input:focus-visible{outline:3px solid var(--ac);outline-offset:2px}
.etat{border-radius:12px;padding:14px 16px;margin:18px 0 0;background:var(--oks);color:var(--ok);font-weight:600}.err{background:#FDECEC;color:#A11A1F}
a{color:var(--acd)}footer{margin-top:22px;text-align:center;font-size:12.5px;color:var(--mut)}
@media print{body{background:#fff}main{padding:0}.doc{border:0;padding:0}form,.np{display:none!important}}
</style>`;

function page(titre, corps) {
  return `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${escS(titre)} · LMS Digital</title>${STYLE}</head><body><main>${corps}</main></body></html>`;
}

export function pageMessage(titre, texte) {
  return page(titre, `<div class="doc"><div class="logo"><i></i>LMS Digital</div><h1>${escS(titre)}</h1><p>${texte}</p><p class="mut small">Une question ? Écrivez à <a href="mailto:info@lmsdigital.ca">info@lmsdigital.ca</a> ou appelez au 819 921-2085.</p></div>`);
}

/**
 * s = { jeton, cree, expire, statut, accepte_le }, f = facture du premier paiement (facultatif), env pour TPS_NO/TVQ_NO.
 */
export function pageSoumission(cat, d, s, { f = null, env = {}, erreur = "", kit = "", depart = "" } = {}) {
  const c = chiffrer(cat, d), e = cat.entreprise, p = d.donnees || {};
  const g = cat.gammes.find(x => x.id === p.gamme);
  const no = "S-" + d.id.replace(/^LMS-/, "");
  const expiree = new Date(s.expire) < new Date() && s.statut !== "acceptee";
  const acceptee = s.statut === "acceptee";
  const premierTxt = c.type === "depot" ? "Dépôt de 50 % à l'acceptation" : "Paiement à l'acceptation";
  const lignes = c.lignes.map(l => `<tr><td>${escS(l.nom)}</td><td>${enDollars(l.cents)}</td></tr>`).join("");
  const tx = c.tx.map(t => `<tr class="st"><td>${escS(t.nom)} (${String(t.pct).replace(".", ",")} %)</td><td>${enDollars(t.montant)}</td></tr>`).join("");
  const mens = c.mensuels.length ? `<h3>Forfaits mensuels</h3><p class="mut small">Facturés chaque mois à partir de la mise en ligne, sans engagement : annulables en tout temps, pour la fin du mois payé.</p>
    <table>${c.mensuels.map(m => `<tr><td>${escS(m.nom)}</td><td>${enDollars(m.cents)} /mois</td></tr>`).join("")}
    ${c.txM.map(t => `<tr class="st"><td>${escS(t.nom)}</td><td>${enDollars(t.montant)} /mois</td></tr>`).join("")}
    <tr class="tot"><td>Total mensuel, taxes incluses</td><td>${enDollars(c.totalM)} /mois</td></tr></table>` : "";
  const des = c.lignes.some(l => / \(prix de départ\)$/.test(l.nom)) ? `<li>Les options marquées « prix de départ » sont au prix minimum ; si votre projet demande plus, nous vous écrivons avant tout travail supplémentaire.</li>` : "";
  let action;
  if (acceptee) {
    action = `<div class="etat">Soumission acceptée le ${escS(dateLongue(s.accepte_le))}. Merci !</div>` +
      (f && f.url && f.statut !== "paid" ? `<a class="btn np" href="${escS(f.url)}">Payer ${c.type === "depot" ? "le dépôt" : "la commande"} (${enDollars(c.premier)})</a>` : "") +
      (f && f.statut === "paid" ? `<p class="small mut">Paiement reçu. Nous commençons votre projet.</p>` : "") +
      (kit ? `<a class="btn np" href="${escS(kit)}">Télécharger votre Kit de marque</a>` : "") +
      (depart ? `<p class="small mut">Prochaine étape : le questionnaire de démarrage (textes, services, photos, domaine).</p><a class="btn np" href="${escS(depart)}">Remplir le questionnaire de démarrage</a>` : "") +
      (!f ? `<p class="small mut">Votre facture vous sera envoyée sous peu par courriel.</p>` : "");
  } else if (expiree) {
    action = `<div class="etat err">Cette soumission a expiré le ${escS(dateLongue(s.expire))}. Écrivez-nous pour en recevoir une nouvelle.</div>`;
  } else {
    action = `<form method="post">${erreur ? `<div class="etat err" style="margin:0 0 14px">${escS(erreur)}</div>` : ""}
      <label class="ok"><input type="checkbox" name="accepte" value="1" required> <span>J'ai lu cette soumission et j'accepte les <a href="https://lmsdigital.ca/conditions.html" target="_blank" rel="noopener">conditions de service et de vente</a> de ${escS(e.raison_sociale)} (${escS(e.nom_commercial)}).</span></label>
      <button class="btn">Accepter et payer ${c.type === "depot" ? "le dépôt" : ""} (${enDollars(c.premier)})</button>
      <p class="small mut">Le paiement se fait sur la page sécurisée de Stripe. Vous recevez aussi la facture par courriel.</p></form>`;
  }
  return page(`Soumission ${no}`, `<div class="doc">
  <div class="hd"><div><div class="logo"><i></i>${escS(e.nom_commercial)}</div><h1>Soumission ${escS(no)}</h1>
  <div class="mut">Émise le ${escS(dateLongue(s.cree))} · valide jusqu'au ${escS(dateLongue(s.expire))}</div></div>
  <button class="btn sec np" type="button" onclick="print()" style="margin-top:0">Imprimer ou PDF</button></div>
  <div class="parties">
    <div><h2>De</h2><p><b>${escS(e.raison_sociale)}</b> (${escS(e.nom_commercial)})<br>${escS(e.adresse)}, ${escS(e.ville)} (${escS(e.province_code)}) ${escS(e.code_postal)}<br>NEQ ${escS(e.neq)}${env.TPS_NO ? `<br>TPS ${escS(env.TPS_NO)}` : ""}${env.TVQ_NO ? ` · TVQ ${escS(env.TVQ_NO)}` : ""}<br>${escS(cat.contact.courriel)} · ${escS(cat.contact.telephone)}</p></div>
    <div><h2>Pour</h2><p><b>${escS(d.entreprise)}</b><br>${escS(d.nom)}<br>${escS(d.contact)}<br>${d.region === "ON" ? "Ontario" : "Québec"}</p></div>
  </div>
  ${p.metier ? `<p><b>Projet :</b> ${escS(p.metier)}${g ? ` · gamme ${escS(g.nom)}, ${escS(g.delai)} après la maquette, ${g.corrections} ronde${g.corrections > 1 ? "s" : ""} de corrections` : ""}${p.domaine ? ` · domaine ${escS(p.domaine)}` : ""}</p>` : ""}
  <table>${lignes}<tr class="st"><td>Sous-total</td><td>${enDollars(c.sous)}</td></tr>${tx}<tr class="tot"><td>Total</td><td>${enDollars(c.total)}</td></tr></table>
  <div class="box">${premierTxt} : <b>${enDollars(c.premier)}</b> taxes incluses${c.type === "depot" ? `<br><span class="small mut">Solde de ${enDollars(c.reste)} payable quand le site est prêt, avant la mise en ligne.</span>` : ""}</div>
  ${mens}
  <h3>Bon à savoir</h3><ul class="small">
    <li>Prix en dollars canadiens ; taxes arrondies ligne par ligne, la facture fait foi au cent près. ${enSolde(cat, d.recu) ? `Prix de lancement garantis pour ce projet, même si le travail se termine après le ${escS(cat.solde.fin_texte)}.` : "Prix réguliers affichés sur le site."}</li>
    ${des}
    <li>Le site et son contenu vous appartiennent une fois le solde payé ; votre domaine est enregistré à votre nom.</li>
    <li>Annulation et remboursement : voir les <a href="https://lmsdigital.ca/conditions.html" target="_blank" rel="noopener">conditions</a>. Vos renseignements : voir la <a href="https://lmsdigital.ca/confidentialite.html" target="_blank" rel="noopener">politique de confidentialité</a>.</li>
  </ul>
  ${action}
  </div><footer>${escS(e.raison_sociale)} · ${escS(e.nom_commercial)} · NEQ ${escS(e.neq)} · Référence ${escS(d.id)}</footer>`);
}
