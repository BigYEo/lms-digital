/* LMS Digital — effets d'interface (toutes les pages avec script ; chargé en dernier, defer, après nav.js et site.js).
   Styles : assets/css/effets.css. Ce qui existait déjà n'est pas refait ici : apparitions [data-rv] (nav.js, site.js), animations
   liées au défilement de l'accueil (accueil.css), en-tête collant et barre du bas (pages.css, nav.js), position de défilement
   rétablie au rechargement et au retour (nav.js › defilement : toujours instantanée, rien ici n'y touche).
   - inclinaison() : cartes qui se choisissent ou se regardent, inclinées au survol (souris seulement, 6° au plus) ;
   - apparitions() : blocs qui arrivaient « à plat », une fois, en cascade dans les grilles ; jamais rien d'invisible pour de bon ;
   - sommaire() : « Sur cette page » collant en grand écran (guides, FAQ), section à l'écran marquée ;
   - doux() : défilement doux au clic sur un lien d'ancre de la page (jamais en mouvement réduit) ;
   - haut() : bouton « Retour en haut ». */
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const html = document.documentElement;
  const RMQ = matchMedia("(prefers-reduced-motion: reduce)");
  const reduit = () => RMQ.matches || html.classList.contains("rm");
  const page = (html.className.match(/\bpg-([a-z0-9-]+)/) || [])[1] || "";
  const SOUMISSION = page === "soumission";

  /* ------------------------------------------------------------ cartes inclinées au survol */
  // Seulement ce qu'on choisit (gammes, forfaits de marque, logos) ou qu'on regarde (maquettes, captures des réalisations).
  // Rien sur /soumission/ (l'assistant et le paiement d'abord), ni dans un formulaire, ni sur du texte long.
  // Cartes larges : angle réduit (6° pour une carte de 420 px, moins au-delà). transform seulement, une image à la fois.
  const CARTES = [
    ".pg-gammes .gamme",            // /sites/ : les 3 gammes
    ".bc-buy > .tier",              // /marque/ : les 3 forfaits de marque
    ".stu-props > .lg",             // /marque/ : propositions et variations de logos (redessinées : délégation)
    ".vie-g .maq-in",               // /marque/ : maquettes (enseigne, camionnette…)
    ".proj-stage .proj-frame",      // /realisations/ : captures des sites livrés (le cadre, pas la scène : elle a son apparition)
    ".av-r-i"                       // accueil : captures des réalisations
  ].join(",");
  function inclinaison() {
    if (SOUMISSION) return;
    const FIN = matchMedia("(hover: hover) and (pointer: fine)");
    let el = null, r = null, raf = 0, px = .5, py = .5, max = 6;
    const lacher = () => {
      if (!el) return;
      const e = el; el = null; cancelAnimationFrame(raf); raf = 0;
      e.classList.add("ef-r"); e.classList.remove("ef-t");
      ["--ef-rx", "--ef-ry", "--ef-gx", "--ef-gy"].forEach(p => e.style.removeProperty(p));
      setTimeout(() => { if (e !== el) e.classList.remove("ef-r"); }, 700);
    };
    const peindre = () => {
      raf = 0; if (!el) return;
      el.style.setProperty("--ef-rx", ((.5 - py) * 2 * max).toFixed(2) + "deg");
      el.style.setProperty("--ef-ry", ((px - .5) * 2 * max).toFixed(2) + "deg");
      el.style.setProperty("--ef-gx", (px * 100).toFixed(1) + "%");
      el.style.setProperty("--ef-gy", (py * 100).toFixed(1) + "%");
    };
    const prendre = c => {
      lacher(); el = c; r = c.getBoundingClientRect();
      max = Math.max(2, Math.min(6, 6 * 420 / Math.max(r.width, r.height, 1)));
      // reflet : seulement sur une carte déjà positionnée (pas de nouveau repère pour ses enfants) et sans ::after à elle
      if (!c.classList.contains("ef-g") && !c.dataset.efG) {
        const ok = getComputedStyle(c).position !== "static" && getComputedStyle(c, "::after").content === "none";
        c.dataset.efG = ok ? "1" : "0"; if (ok) c.classList.add("ef-g");
      }
      c.classList.remove("ef-r"); c.classList.add("ef-t");
    };
    document.addEventListener("pointermove", e => {
      if (e.pointerType !== "mouse" || !FIN.matches || reduit()) { lacher(); return; }
      const c = e.target.closest && e.target.closest(CARTES);
      if (!c || c.closest("form, .as, [data-rv]:not(.in)")) { lacher(); return; }
      if (c !== el) prendre(c);
      // la carte ne bouge pas dans la page pendant le survol (transform seulement) : sa boîte du début sert de repère
      px = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      py = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      if (!raf) raf = requestAnimationFrame(peindre);
    }, { passive: true });
    addEventListener("scroll", lacher, { passive: true });       // la page défile sous la souris : la carte revient à plat
    document.addEventListener("pointerleave", lacher);
    addEventListener("blur", lacher);
    document.addEventListener("pointerdown", e => { if (e.pointerType !== "mouse") lacher(); }, { passive: true });
  }

  /* ------------------------------------------------------------ apparitions au défilement */
  // Pages où des sections arrivaient « à plat ». Pas sur l'accueil (ses propres animations), ni /marque/ (studio : tout doit
  // répondre tout de suite), ni /soumission/ (assistant, paiement), ni les pages légales (aucun script).
  // Jamais de texte long : dans un guide, seulement ce qui suit l'article (sources, infolettre, « Étape suivante »).
  const PAGES_RV = /^(sites|boutique|forfaits|mise-en-ligne|apres|infolettre|guides|guide-.*|faq|realisations)$/;
  const BLOCS = [".pg-sh", ".sec-head", ".ex-lien", ".taxes", ".fm-note", ".mel-note", ".ap-n", ".ap-a", ".nl-page", ".gd-nl-in",
    ".gd-sources", ".dom", ".fm-g > .pg-h2", ".fm-g > .fm-sous", ".pg-perso .perso", ".ccm"];
  // grilles et listes : chaque élément apparaît, en cascade avec ceux qui arrivent en même temps
  const GRILLES = [".gammes", ".mel-tiers", ".fm-l", ".ap-g", ".ap-l", ".gd-liste", ".mel-check", ".faq-l", ".pg-suite-g", ".tl-steps", ".paths-grid"];
  function apparitions() {
    if (!PAGES_RV.test(page) || reduit() || !("IntersectionObserver" in window)) return;
    // position rétablie (rechargement, retour) ou arrivée à une ancre : rien n'est caché, la page est déjà où le visiteur la veut
    if (html.classList.contains("rt") || (location.hash && location.hash.length > 1)) return;
    const main = $("main"); if (!main) return;
    const libre = el => !el.closest("[data-rv], .layer, dialog, .as") && !el.querySelector("[data-rv]") && !el.closest(".ef-rv");
    const cibles = [];
    const ajouter = el => { if (libre(el) && !cibles.includes(el)) cibles.push(el); };
    $$(BLOCS.join(","), main).forEach(ajouter);
    $$(GRILLES.map(g => g + " > *").join(","), main).forEach(ajouter);
    // seulement sous la ligne de flottaison : rien de ce qui est déjà à l'écran (ou au-dessus) ne disparaît
    const bas = innerHeight;
    const caches = cibles.filter(el => { const b = el.getBoundingClientRect(); return b.height > 0 && b.top >= bas; });
    if (!caches.length) return;
    caches.forEach(el => el.classList.add("ef-rv"));
    const reste = new Set(caches);
    const montrer = (L) => {
      L = L.filter(el => reste.has(el));
      // cascade : dans l'ordre de lecture, 70 ms de plus par élément, 5 au plus
      L.sort((a, b) => { const x = a.getBoundingClientRect(), y = b.getBoundingClientRect(); return (x.top - y.top) || (x.left - y.left); });
      L.forEach((el, i) => {
        reste.delete(el); io.unobserve(el);
        if (i) el.style.setProperty("--ef-d", (Math.min(i, 5) * .07).toFixed(2) + "s");
        el.classList.add("ef-in");
        // fini : on retire nos classes (les transitions propres à l'élément reprennent)
        setTimeout(() => { el.classList.remove("ef-rv", "ef-in"); el.style.removeProperty("--ef-d"); }, 1400 + Math.min(i, 5) * 70);
      });
    };
    const io = new IntersectionObserver(es => {
      const L = [];
      es.forEach(e => {
        if (!e.isIntersecting) return;
        L.push(e.target);
        // grille qui défile de côté (cellulaire) : toute la rangée avec la première carte, sinon les autres resteraient cachées
        const p = e.target.parentElement;
        if (p && p.scrollWidth > p.clientWidth + 4) [...p.children].forEach(c => { if (reste.has(c) && !L.includes(c)) L.push(c); });
      });
      if (L.length) montrer(L);
    }, { threshold: 0, rootMargin: "0px 0px -8% 0px" });
    caches.forEach(el => io.observe(el));
    // filet de sécurité : tout ce qui est à l'écran ou au-dessus se montre, même si l'observateur ne s'est pas déclenché
    const filet = () => { if (!reste.size) return; montrer([...reste].filter(el => el.getBoundingClientRect().top < innerHeight)); };
    setTimeout(filet, 1500);
    let t = 0;
    addEventListener("scroll", () => { clearTimeout(t); t = setTimeout(filet, 250); }, { passive: true });
    // clavier (focus dans un bloc caché), impression, recherche dans la page : tout de suite
    document.addEventListener("focusin", e => { const c = e.target.closest && e.target.closest(".ef-rv"); if (c) montrer([c]); });
    addEventListener("beforeprint", () => montrer([...reste]));
    RMQ.addEventListener && RMQ.addEventListener("change", () => { if (RMQ.matches) montrer([...reste]); });
  }

  /* ------------------------------------------------------------ sommaire collant (grand écran) */
  // Pages longues qui ont déjà un sommaire (.pg-sujets de la tête de page) : guides et FAQ. La copie va dans une colonne collante
  // (affichée par effets.css en grand écran seulement ; l'original, caché à ces largeurs, reste au cellulaire).
  function sommaire() {
    const src = $(".gd-tp .pg-sujets") || (page === "faq" ? $(".pg-tp .pg-sujets") : null);
    const hote = $(".gd-cote") || (page === "faq" ? $(".pg-faq-tout") : null);
    if (!src || !hote) return;
    const liens = $$("a[href^='#']", src).filter(a => document.getElementById(decodeURIComponent(a.hash.slice(1))));
    if (liens.length < 3) return;
    const nav = document.createElement("nav");
    nav.className = "ef-som";
    nav.setAttribute("aria-label", src.getAttribute("aria-label") || "Sur cette page");
    const titre = document.createElement("p"); titre.className = "ef-som-t";
    titre.textContent = ($("p", src) || {}).textContent || "Sur cette page";
    const ol = document.createElement("ol");
    liens.forEach(a => { const li = document.createElement("li"), b = document.createElement("a"); b.href = a.getAttribute("href"); b.textContent = a.textContent; li.append(b); ol.append(li); });
    nav.append(titre, ol);
    hote.prepend(nav);
    html.classList.add("ef-som-on");
    // section à l'écran : la dernière dont le titre a passé le haut de la fenêtre (sous l'en-tête)
    const L = $$("a", ol).map(a => [a, document.getElementById(decodeURIComponent(a.hash.slice(1)))]);
    let raf = 0, actif = null;
    const suivre = () => {
      raf = 0;
      if (getComputedStyle(nav).display === "none") return;
      let c = null;
      for (const [a, cible] of L) if (cible.getBoundingClientRect().top <= innerHeight * .4) c = a;
      if (innerHeight + scrollY >= (document.scrollingElement || html).scrollHeight - 2) c = L[L.length - 1][0];   // bas de la page
      if (c === actif) return;
      if (actif) actif.removeAttribute("aria-current");
      if (c) c.setAttribute("aria-current", "location");
      actif = c;
    };
    addEventListener("scroll", () => { if (!raf) raf = requestAnimationFrame(suivre); }, { passive: true });
    addEventListener("resize", () => { if (!raf) raf = requestAnimationFrame(suivre); }, { passive: true });
    suivre();
  }

  /* ------------------------------------------------------------ défilement doux : clic sur un lien d'ancre de la page */
  // Le navigateur fait le saut lui-même (historique et nav.js inchangés) ; on rend seulement ce saut-là doux, le temps qu'il dure.
  // Chromium le faisait déjà (html:focus-within dans site.css), pas Safari ni Firefox, qui ne donnent pas le focus au lien cliqué.
  function doux() {
    let t = 0;
    const fin = () => { clearTimeout(t); html.classList.remove("ef-doux"); };
    document.addEventListener("click", e => {
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || reduit()) return;
      const a = e.target.closest && e.target.closest("a[href*='#']");
      if (!a || a.target || a.hash.length < 2 || a.pathname !== location.pathname || a.search !== location.search) return;
      html.classList.add("ef-doux"); clearTimeout(t); t = setTimeout(fin, 1500);
      addEventListener("scrollend", fin, { once: true });
    }, true);
    // un geste du visiteur reprend la main tout de suite (roulette, doigt, clavier)
    ["wheel", "touchstart", "keydown"].forEach(g => addEventListener(g, () => { if (html.classList.contains("ef-doux")) fin(); }, { passive: true, capture: true }));
  }

  /* ------------------------------------------------------------ « Retour en haut » */
  function haut() {
    const b = document.createElement("button");
    b.type = "button"; b.className = "ef-haut"; b.setAttribute("aria-label", "Retour en haut");
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 19V5.5M5.5 12 12 5.5l6.5 6.5"/></svg>';
    document.body.append(b);
    const dock = $(".pg-dock"), assistant = SOUMISSION ? $("#assistant") || $("#asPanneau") : null;
    let dansAssistant = false, clavier = false, raf = 0, vu = null;
    const maj = () => {
      raf = 0;
      const v = scrollY > innerHeight * 1.5 && !dansAssistant && !clavier && !(dock && dock.classList.contains("cache")) && !html.classList.contains("menu-ouvert");
      if (v === vu) return;
      vu = v; b.classList.toggle("ef-vu", v);
      if (!v && document.activeElement === b) { const l = $(".pg-logo"); if (l) l.focus({ preventScroll: true }); }
    };
    const demander = () => { if (!raf) raf = requestAnimationFrame(maj); };
    addEventListener("scroll", demander, { passive: true });
    addEventListener("resize", demander, { passive: true });
    // /soumission/ : caché tant que l'assistant est à l'écran (rien ne doit distraire de l'offre et du paiement)
    if (assistant && "IntersectionObserver" in window) new IntersectionObserver(es => { dansAssistant = es[es.length - 1].isIntersecting; demander(); }).observe(assistant);
    // clavier de l'écran ouvert : la fenêtre visible rétrécit, ou un champ texte a le focus sur un écran tactile
    const TACTILE = matchMedia("(pointer: coarse)");
    const champ = el => el && el.matches && el.matches("input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable='true']");
    const vv = window.visualViewport;
    const clav = () => { clavier = (vv && innerHeight - vv.height > 150) || (TACTILE.matches && champ(document.activeElement)); demander(); };
    if (vv) vv.addEventListener("resize", clav);
    document.addEventListener("focusin", clav); document.addEventListener("focusout", () => setTimeout(clav, 50));
    new MutationObserver(demander).observe(html, { attributes: true, attributeFilter: ["class"] });
    if (dock) new MutationObserver(demander).observe(dock, { attributes: true, attributeFilter: ["class"] });
    b.addEventListener("click", () => {
      // le focus revient au début de la page (le logo, premier lien après « Aller au contenu ») ; Tab reprend de là
      const debut = $(".pg-logo") || $("main");
      if (debut) debut.focus({ preventScroll: true });
      const st = html.style, sb = st.scrollBehavior;
      if (reduit()) { st.scrollBehavior = "auto"; scrollTo(scrollX, 0); st.scrollBehavior = sb; }
      else scrollTo({ top: 0, behavior: "smooth" });
    });
    maj();
  }

  sommaire(); apparitions(); inclinaison(); doux(); haut();
})();
