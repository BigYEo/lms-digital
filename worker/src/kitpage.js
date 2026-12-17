/**
 * Page de téléchargement de la Trousse de marque.
 * Les fichiers sont fabriqués dans le navigateur du client (assets/js/kit.js sur lmsdigital.ca) :
 * rien d'autre n'est envoyé ; le serveur fournit seulement le design et le catalogue.
 * GET /s/<jeton>/kit   kit du client, une fois le paiement reçu.
 * GET /kit/exemple     exemple public avec une marque fictive.
 */
import { enSolde } from "./stripe.js";
import { TYPO_CLIENT } from "./typo.js";

export const DESIGN_EXEMPLE = { nom: "Polaire Déneigement", slogan: "Entrées dégagées avant 7 h", perso: "solide", sym: "icone", ico: "flocon", pal: 1, ac: "", lay: "h" };

const escK = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/** Prix de la Trousse autonome affiché : prix de lancement jusqu'à solde.fin, prix régulier ensuite (comme le site et Stripe). */
export const kitPrix = (cat, quand) => { const k = cat.createur_marque.forfaits.find(f => f.id === "kit") || {}; return enSolde(cat, quand) ? k.prix : (k.regulier ?? k.prix); };
const enJson = o => JSON.stringify(o).replace(/</g, "\\u003c");

export function pageKit(cat, design, { exemple = false, attente = false, nomClient = "" } = {}) {
  const v = encodeURIComponent(cat.version);
  const titre = exemple ? "Exemple de Trousse de marque" : "Votre Trousse de marque";
  const corps = attente
    ? `<p class="mut">Votre trousse sera disponible ici dès que nous aurons reçu votre paiement. Si vous venez de payer, rechargez la page dans une minute.</p>`
    : `<div id="ap" class="ap" aria-live="polite"><p class="mut">Préparation de l'aperçu…</p></div>
  <button id="go" class="btn" disabled>Télécharger la trousse (.zip)</button><p id="et" class="mut small" role="status"></p>
  <h2>Ce que contient la trousse</h2>
  <ul><li>Logo couleur et logo blanc en SVG, PNG (3000 px, fond transparent) et PDF vectoriel</li>
  <li>Le logo sur ses fonds, pour voir le rendu</li><li>Photo de profil Facebook et Instagram, icône 512 px, icône Apple et favicônes</li>
  <li>Fiche de marque : couleurs (HEX et RVB), polices et bons usages</li></ul>
  <p class="mut small">Les fichiers sont fabriqués dans votre navigateur : vos données ne sont envoyées nulle part. Les lettres sont converties en contours, aucune police à installer.</p>
  ${exemple ? `<p class="note">Exemple avec une marque fictive. Créez la vôtre dans le <a href="https://lmsdigital.ca/marque/">créateur de marque</a> : la trousse complète coûte ${escK(String(kitPrix(cat)))} $.</p>` : ""}`;
  return `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${titre} · LMS Digital</title>
<style>
:root{color-scheme:light;--bg:#F7F7F5;--card:#fff;--ink:#18181B;--mut:#6B6B73;--line:#E6E4DF;--ac:#FF5B23;--acd:#C2410C}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:15.5px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:860px;margin:0 auto;padding:28px 18px 60px}.doc{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:clamp(18px,4vw,40px)}
.logo{display:flex;align-items:center;gap:10px;font-weight:700;font-size:18px}.logo i{width:28px;height:28px;border-radius:8px;background:var(--ac);display:inline-block}
h1{font-size:30px;line-height:1.1;margin:16px 0 6px}h2{font-size:17px;margin:26px 0 6px}.mut{color:var(--mut)}.small{font-size:13px}a{color:var(--acd)}
.ap{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin:18px 0}.ap figure{margin:0;border-radius:12px;border:1px solid var(--line);padding:22px;display:grid;place-items:center;min-height:170px}
.ap svg{width:100%;height:auto;max-height:150px}.ap figcaption{font-size:12.5px;color:var(--mut);margin-top:8px}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:50px;padding:0 24px;border-radius:12px;border:0;background:var(--ink);color:#fff;font-family:inherit;font-weight:600;font-size:16px;cursor:pointer}
.btn:disabled{opacity:.5;cursor:default}.btn:focus-visible{outline:3px solid var(--ac);outline-offset:2px}
.note{background:#FFF1EB;border-radius:12px;padding:12px 14px}footer{margin-top:22px;text-align:center;font-size:12.5px;color:var(--mut)}
</style></head><body><main><div class="doc"><div class="logo"><i></i>LMS Digital</div>
<h1>${titre}</h1><p class="mut">${escK(design.nom || "")}${nomClient ? " · " + escK(nomClient) : ""}</p>
${corps}
</div><footer>${escK(cat.entreprise.raison_sociale)} · ${escK(cat.entreprise.nom_commercial)} · info@lmsdigital.ca · 819 921-2085</footer></main>
${attente ? "" : `<script type="application/json" id="catalogue">${enJson(cat)}</script>
<script type="application/json" id="design">${enJson(design)}</script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/opentype.js/1.3.4/opentype.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/svg2pdf.js@2.2.3/dist/svg2pdf.umd.min.js"></script>
<script src="https://lmsdigital.ca/assets/js/typo.js?v=${v}"></script>
<script src="https://lmsdigital.ca/assets/js/apercus.js?v=${v}"></script>
<script src="https://lmsdigital.ca/assets/js/marque.js?v=${v}"></script>
<script src="https://lmsdigital.ca/assets/js/kit.js?v=${v}"></script>
<script>
(function () {
  ${TYPO_CLIENT}
  var D = JSON.parse(document.getElementById("design").textContent), go = document.getElementById("go"), et = document.getElementById("et"), ap = document.getElementById("ap");
  function erreur(e) { et.textContent = lmsFr("Un problème est survenu : " + (e && e.message ? e.message : e) + ". Écrivez-nous à info@lmsdigital.ca, nous vous enverrons la trousse."); }
  if (!window.LMSKit || !window.LMSMarque || !window.opentype || !window.JSZip || !window.jspdf) { erreur("composants non chargés"); return; }
  var s = LMSMarque.valider(D), k = s.couleurs;
  Promise.all([LMSKit.logoSVG(s, "clair"), LMSKit.logoSVG(s, "fonce"), LMSKit.iconeSVG(s, 256)]).then(function (r) {
    ap.innerHTML = '<figure style="background:' + k.paper + '">' + r[0].svg + '<figcaption>Logo couleur</figcaption></figure>' +
      '<figure style="background:' + k.ink + '">' + r[1].svg + '<figcaption style="color:#ccc">Logo blanc</figcaption></figure>' +
      '<figure style="background:#fff">' + r[2].replace("<svg ", '<svg style="max-width:120px;border-radius:24px" ') + '<figcaption>Icône</figcaption></figure>';
    go.disabled = false;
  }).catch(erreur);
  go.addEventListener("click", function () {
    go.disabled = true;
    LMSKit.kit(D, function (t) { et.textContent = lmsFr(t); }).then(function (r) {
      var a = document.createElement("a"); a.href = URL.createObjectURL(r.zip); a.download = r.nom; document.body.appendChild(a); a.click(); a.remove();
      et.textContent = lmsFr("Trousse téléchargée : " + r.fichiers.length + " fichiers. Vous pouvez la télécharger de nouveau en tout temps avec ce lien.");
      go.disabled = false;
    }).catch(function (e) { erreur(e); go.disabled = false; });
  });
})();
</script>`}
</body></html>`;
}
