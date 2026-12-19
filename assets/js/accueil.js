/* LMS Digital — accueil à défilement : le modèle du héros qui défile avec la page, et la séquence épinglée où l'écran et le
   cellulaire passent d'un métier à l'autre. S'appuie sur LMSCore (site.js : mini-sites montés, boucle de défilement lissé) et
   LMSApercus. Aucun mouvement automatique : tout suit le défilement du visiteur. « Réduire les animations » : rien d'épinglé,
   les boutons des métiers changent l'écran d'un coup. Les animations d'entrée et de parallaxe sont en CSS (accueil.css). */
(function () {
  "use strict";
  const C = window.LMSCore, bloc = document.getElementById("catalogue");
  if (!C || !bloc) return;
  let CAT; try { CAT = JSON.parse(bloc.textContent); } catch (e) { return; }
  const T = Object.fromEntries(CAT.templates.map(t => [t.id, t]));
  const RM = document.documentElement.classList.contains("rm");
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const doux = t => t * t * (3 - 2 * t);
  const idle = f => (window.requestIdleCallback || (cb => setTimeout(cb, 200)))(f);
  const haut = el => el.getBoundingClientRect().top + scrollY;
  const slug = n => window.LMSMarque ? LMSMarque.slug(n) : "";
  let nom = (window.LMSMemo && LMSMemo.lire("lms-nom")) || "";

  /* ------------------------------------------------------------ héros : un modèle, qui défile avec la page */
  const hD = $("#avHD"), hP = $("#avHP"), hU = $("#avHU");
  let H = null;
  if (hD && hP && T[hD.dataset.modele]) {
    const t = T[hD.dataset.modele];
    H = { d: C.monter(hD, t, "d"), p: C.monter(hP, t, "p"), def: hU ? hU.textContent : "" };
  }

  /* ------------------------------------------------------------ métiers : séquence épinglée */
  const sec = $(".av-metiers"), mD = $("#avMD"), mP = $("#avMP");
  const items = sec ? $$(".av-m-i", sec).filter(li => T[li.dataset.id]) : [];
  const M = { i: -1, L: {}, z: 1, pret: false, top: 0, h: 1 };
  const mU = $("#avMU"), mN = $("#avMN");
  function monter(k) {
    const id = items[k].dataset.id;
    if (!M.L[id]) {
      const m = { d: C.monter(mD, T[id], "d"), p: C.monter(mP, T[id], "p") };
      m.d.layer.style.visibility = m.p.layer.style.visibility = "hidden";
      M.L[id] = m;
    }
    return M.L[id];
  }
  function adresses() {
    if (hU && H) hU.textContent = (nom && slug(nom)) || H.def;
    if (mU && M.i >= 0) mU.textContent = (nom && slug(nom)) || items[M.i].dataset.url;
  }
  function montrer(k, anim) {
    if (k === M.i) return;
    const m = monter(k), avant = M.i; M.i = k; M.z++;
    [m.d, m.p].forEach(x => {
      x.layer.style.zIndex = M.z; x.layer.style.visibility = "visible";
      x.layer.classList.remove("av-in");
      if (anim && !RM) { void x.layer.offsetWidth; x.layer.classList.add("av-in"); }
    });
    clearTimeout(M.to);
    M.to = setTimeout(() => items.forEach((li, j) => { const o = M.L[li.dataset.id]; if (o && j !== M.i) o.d.layer.style.visibility = o.p.layer.style.visibility = "hidden"; }), anim && !RM ? 800 : 0);
    items.forEach((li, j) => { li.classList.toggle("on", j === k); const b = $("button", li); if (b) b.setAttribute("aria-pressed", j === k ? "true" : "false"); });
    sec.style.setProperty("--ac", items[k].dataset.ac);
    if (mN) mN.textContent = String(k + 1);
    adresses();
    if (avant >= 0) idle(() => { const n = k + (k >= avant ? 1 : -1); if (items[n]) monter(n); });
  }
  function mesurer() { if (sec) { M.top = haut(sec); M.h = Math.max(1, sec.offsetHeight - innerHeight); } }
  if (sec && mD && mP && items.length) {
    // les mini-sites de la séquence ne sont montés qu'à l'approche de la section (page légère au premier écran)
    const preparer = () => { if (M.pret) return; M.pret = true; mesurer(); montrer(0, false); idle(() => items[1] && monter(1)); };
    if ("IntersectionObserver" in window) {
      const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); preparer(); } }, { rootMargin: "60% 0px" });
      io.observe(sec);
    } else preparer();
    items.forEach((li, k) => {
      const b = $("button", li);
      if (b) b.addEventListener("click", () => {
        if (!M.pret) preparer();
        if (RM) { montrer(k, false); return; }
        mesurer();
        scrollTo({ top: Math.round(M.top + M.h * (k + .5) / items.length), behavior: "smooth" });
      });
    });
    addEventListener("resize", mesurer);
    addEventListener("load", mesurer);
  }
  document.addEventListener("lms:nom", e => { nom = e.detail || ""; adresses(); });
  adresses();

  /* ------------------------------------------------------------ à chaque image : le défilement mène */
  let dernier = -1;
  C.ajouter(S => {
    if (H && S.y < S.vh * 1.3) {
      const p = RM ? 0 : doux(clamp(S.y / (S.vh * .95))) * .3;
      C.defiler(H.d, p); C.defiler(H.p, p * 1.25);
    }
    if (!M.pret || RM) return;
    if (dernier !== S.vh) { dernier = S.vh; mesurer(); }
    const g = (S.y - M.top) / M.h;
    if (g < -.25 || g > 1.25) return;
    const f = clamp(g) * items.length, k = Math.min(items.length - 1, Math.floor(f));
    montrer(k, M.i >= 0);
    const m = M.L[items[k].dataset.id], lp = doux(clamp((f - k) * 1.08));
    C.defiler(m.d, lp * .42); C.defiler(m.p, lp * .5);
  });
})();
