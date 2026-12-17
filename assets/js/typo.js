/* LMS Digital — typographie québécoise (OQLF) du texte écrit par les scripts, comme celle des pages (tools/build.py) et du
   serveur (worker/src/typo.js) : espace insécable avant « : ; ? ! » et « » », après « « », entre un nombre et « $ », « % »,
   « h » ou « min », dans les milliers (1 299 $), dans « 9 h 30 » et après « dès » devant un nombre. Règles : data/typo.json.
   - Tout texte que les scripts de la page ajoutent (configurateur, aperçus, créateur de marque, navigation) est mis en forme
     à son arrivée dans la page (MutationObserver) : nœuds texte seulement. Jamais les attributs, les valeurs des champs, les
     <textarea>, <script>, <style>, les dessins <svg> (logos), ce qui est modifiable (contenteditable) ni [data-sans-typo].
   - API : LMSTypo.fr(texte) ; LMSTypo.html(html) (texte entre les balises seulement) ; LMSTypo.dom(nœud) ; LMSTypo.prix(n) →
     « 1 299 $ » ; LMSTypo.NB (U+00A0, la seule espace insécable du site).
   Chargé (defer) juste après nav.js, avant apercus.js, marque.js et site.js. Navigateur sans regard arrière (Safari avant
   16.4) : seulement les règles sans « avant » (deux-points, ponctuation, guillemet fermant), jamais d'erreur. */
(function () {
  "use strict";
  /* typo:regles (copie de data/typo.json écrite par python3 tools/build.py : ne pas modifier ici) */
  const TYPO_REGLES = [{"avant": "", "apres": "[:;?!\u00bb]"}, {"avant": "\u00ab", "apres": ""}, {"avant": "[0-9]", "apres": "[$%]"}, {"avant": "[0-9]", "apres": "[0-9]{3}(?![0-9])"}, {"avant": "[0-9]", "apres": "(?:h|min)(?![0-9A-Za-z\u00c0-\u00ff])"}, {"avant": "[0-9][ \u00a0\u202f]h", "apres": "[0-9]{2}(?![0-9])"}, {"avant": "d\u00e8s", "apres": "[0-9]"}];
  /* /typo:regles */
  const NB = "\u00a0";
  const SAUTER = "(<script\\b[\\s\\S]*?</script>|<style\\b[\\s\\S]*?</style>|<textarea\\b[\\s\\S]*?</textarea>|<!--[\\s\\S]*?-->|<[^>]*>)";
  const motif = rr => "\u202f" + (rr.length ? "| (?:" + rr.map(r => (r.avant ? "(?<=" + r.avant + " )" : "") + (r.apres ? "(?=" + r.apres + ")" : "")).join("|") + ")" : "");
  let T, H;
  try { T = new RegExp(motif(TYPO_REGLES), "g"); H = new RegExp(SAUTER + "|" + motif(TYPO_REGLES), "g"); }
  catch (e) { const rr = TYPO_REGLES.filter(r => !r.avant); T = new RegExp(motif(rr), "g"); H = new RegExp(SAUTER + "|" + motif(rr), "g"); }
  const fr = t => String(t == null ? "" : t).replace(T, NB);
  const html = h => String(h == null ? "" : h).replace(H, (m, b) => b || NB);
  const prix = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NB) + NB + "$";

  /* ------------------------------------------------------------ texte ajouté à la page par les scripts */
  const HORS = "script,style,textarea,svg,[contenteditable],[data-sans-typo]";
  const ESPACE = /[ \u202f]/;
  const texte = n => { const d = n.data; if (!ESPACE.test(d)) return; const x = fr(d); if (x !== d) n.data = x; };
  function dom(n) {
    if (!n || typeof document === "undefined") return;
    if (n.nodeType === 3) { const p = n.parentElement; if (p && !p.closest(HORS)) texte(n); return; }
    if (n.nodeType !== 1 && n.nodeType !== 11) return;
    if (n.nodeType === 1 && n.closest(HORS)) return;
    const w = document.createTreeWalker(n, 5, { acceptNode: x => x.nodeType === 3 ? 1 : x.matches(HORS) ? 2 : 3 });   // éléments | texte ; ACCEPT, REJECT, SKIP
    for (let x = w.nextNode(); x; x = w.nextNode()) texte(x);
  }
  if (typeof MutationObserver === "function" && typeof document !== "undefined" && document.documentElement) {
    new MutationObserver(l => { for (const m of l) { if (m.type === "characterData") dom(m.target); else m.addedNodes.forEach(dom); } })
      .observe(document.documentElement, { childList: true, characterData: true, subtree: true });
  }
  window.LMSTypo = { NB, fr, html, dom, prix };
})();
