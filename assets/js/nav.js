/* LMS Digital — navigation entre les pages courtes. Sans bibliothèque, sans routeur : chaque page reste une vraie page.
   - Mémoire de l'onglet (LMSMemo) : nom de l'entreprise, logo créé, domaine vérifié suivent d'une page à l'autre
     (sessionStorage, ou en mémoire si le navigateur le refuse).
   - Menu cellulaire : popover natif (fonctionne sans script) ; repli pour les navigateurs qui ne le connaissent pas.
   - Barre du bas : cachée sur /soumission/ quand le configurateur et sa propre barre sont à l'écran.
   - Accueil : aperçu des modèles qui change tout seul (moteur LMSCore de site.js).
   Chargé en premier (defer) ; le reste attend DOMContentLoaded, quand site.js a déjà tourné. */
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const RM = document.documentElement.classList.contains("rm");

  /* ------------------------------------------------------------ mémoire de l'onglet */
  const MEM = {};
  const LMSMemo = window.LMSMemo = {
    lire(k) {
      try { const v = sessionStorage.getItem(k); if (v !== null) return v; } catch (e) { /* stockage refusé : mémoire de la page */ }
      return Object.prototype.hasOwnProperty.call(MEM, k) ? MEM[k] : null;
    },
    ecrire(k, v) {
      const vide = v == null || v === "";
      if (vide) delete MEM[k]; else MEM[k] = String(v);
      try { if (vide) sessionStorage.removeItem(k); else sessionStorage.setItem(k, String(v)); } catch (e) { /* stockage refusé : gardé en mémoire */ }
    }
  };

  /* ------------------------------------------------------------ menu (feuille qui monte du bas) */
  function menu() {
    const m = $("#pg-menu"), b = $(".pg-dock-menu"); if (!m || !b) return;
    const html = document.documentElement;
    const natif = typeof m.showPopover === "function";
    let clavier = false;                 // ouvert au clavier : le focus va dans le menu
    const ouvert = () => natif ? m.matches(":popover-open") : m.classList.contains("ouvert");
    const fermer = vite => {
      if (!ouvert()) return;
      if (vite) m.classList.add("vite");
      if (natif) m.hidePopover(); else basculer(false);
      if (vite) requestAnimationFrame(() => m.classList.remove("vite"));
    };
    function basculer(v) {               // repli sans popover
      m.classList.toggle("ouvert", v); html.classList.toggle("menu-ouvert", v); b.setAttribute("aria-expanded", String(v));
      if (v) ($(".pg-menu-x", m) || m).focus(); else b.focus();
    }
    if (natif) {
      m.addEventListener("toggle", e => {
        const v = e.newState === "open";
        html.classList.toggle("menu-ouvert", v);
        if (v && clavier) $(".pg-menu-x", m).focus();
      });
    } else {
      b.setAttribute("aria-expanded", "false");
      $$("[popovertarget]").forEach(x => x.addEventListener("click", e => { e.preventDefault(); basculer(x === b ? !ouvert() : false); }));
      addEventListener("keydown", e => { if (e.key === "Escape" && ouvert()) basculer(false); });
    }
    b.addEventListener("click", e => { clavier = e.detail === 0; });
    // un lien vers la même page (ancre) : on referme ; vers une autre page : la transition s'en charge
    m.addEventListener("click", e => { const a = e.target.closest("a[href]"); if (a && a.getAttribute("href").startsWith("#")) fermer(); });
    // avant de quitter la page (transition entre documents) ou au retour par l'historique : menu fermé, sans animation
    addEventListener("pageswap", () => fermer(true));
    addEventListener("pagehide", () => fermer(true));
    addEventListener("pageshow", e => { if (e.persisted) fermer(true); });
  }

  /* ------------------------------------------------------------ en-tête : filet au défilement (bureau) */
  function entete() {
    const h = $(".pg-entete"); if (!h) return;
    let t = 0;
    const f = () => { t = 0; h.classList.toggle("ombre", scrollY > 8); };
    addEventListener("scroll", () => { if (!t) t = requestAnimationFrame(f); }, { passive: true });
    f();
  }

  /* ------------------------------------------------------------ prix de lancement : jours restants */
  function promo() {
    $$(".pg-promo[data-fin]").forEach(p => {
      const j = Math.ceil((new Date(p.dataset.fin + "T23:59:59") - new Date()) / 864e5);
      if (!(j > 0)) { p.hidden = true; return; }
      const b = $(".pg-promo-j", p); if (b) b.textContent = j > 1 ? `${j} jours` : "dernier jour";
    });
  }

  /* ------------------------------------------------------------ /soumission/ : la barre du bas laisse la place à celle du configurateur */
  function dock() {
    const d = $(".pg-dock"), f = $("#cfgForm"); if (!d || !f || !("IntersectionObserver" in window)) return;
    new IntersectionObserver(es => es.forEach(e => d.classList.toggle("cache", e.isIntersecting)), { rootMargin: "0px 0px -30% 0px" }).observe(f);
  }

  /* ------------------------------------------------------------ apparitions (pages sans site.js) */
  function apparitions() {
    if (window.LMSCore) return;                  // site.js s'en occupe
    const els = $$("[data-rv]"); if (!els.length) return;
    if (RM || !("IntersectionObserver" in window)) { els.forEach(el => el.classList.add("in")); return; }
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { threshold: .12, rootMargin: "0px 0px -6% 0px" });
    els.forEach(el => io.observe(el));
  }

  /* ------------------------------------------------------------ cartes : sur écran tactile, l'emblème joue une fois à l'écran */
  function vignettes() {
    if (RM || matchMedia("(hover: hover)").matches || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(es => es.forEach(e => {
      if (!e.isIntersecting) return;
      io.unobserve(e.target);
      setTimeout(() => { e.target.classList.add("joue"); setTimeout(() => e.target.classList.remove("joue"), 1700); }, 250);
    }), { threshold: .7 });
    $$(".pg-carte, .pg-suite-a").forEach(c => io.observe(c));
  }

  /* ------------------------------------------------------------ accueil : un modèle après l'autre dans le cadre du héros */
  function accueil() {
    const D = $("#acD"), P = $("#acP"), C = window.LMSCore, cat = $("#catalogue");
    if (!D || !P || !C || !cat) return;
    let CAT; try { CAT = JSON.parse(cat.textContent); } catch (e) { return; }
    const T = Object.fromEntries(CAT.templates.map(t => [t.id, t]));
    const SEQ = ["toiture-soumission", "resto-reservation", "electricite-local", "boutique-locale", "deneigement-saison", "design-luxe"].filter(id => T[id]);
    if (!SEQ.length) return;
    const url = $("#acUrl"), leg = $("#acLeg");
    const slug = n => window.LMSMarque ? LMSMarque.slug(n) : n.toLowerCase().replace(/[^a-z0-9]+/g, "") + ".ca";
    let nom = LMSMemo.lire("lms-nom") || "";
    const L = {}; let i = 0, ecoule = 0, z = 1, vu = true;
    const idle = f => (window.requestIdleCallback || (cb => setTimeout(cb, 400)))(f);
    const monter = id => L[id] || (L[id] = { d: C.monter(D, T[id], "d"), p: C.monter(P, T[id], "p") });
    const cacher = m => { m.d.layer.style.visibility = m.p.layer.style.visibility = "hidden"; };
    function legende() {
      const t = T[SEQ[i]];
      if (leg) leg.textContent = `Modèle ${t.metier} : ${t.type.charAt(0).toLowerCase() + t.type.slice(1)}`;
      if (url) url.textContent = nom ? slug(nom) : slug(t.apercu.marque);
    }
    function montrer(k, anim) {
      const id = SEQ[k], m = monter(id); z++;
      [m.d, m.p].forEach(x => {
        x.layer.style.zIndex = z; x.layer.style.visibility = "visible";
        x.layer.classList.remove("enter"); if (anim) { void x.layer.offsetWidth; x.layer.classList.add("enter"); }
        C.defiler(x, 0);
      });
      setTimeout(() => Object.keys(L).forEach(o => { if (o !== SEQ[i]) cacher(L[o]); }), 1150);
      i = k; ecoule = 0; legende();
      idle(() => { const n = SEQ[(k + 1) % SEQ.length]; if (!L[n]) cacher(monter(n)); });   // le suivant, prêt d'avance
    }
    montrer(0, false);
    document.addEventListener("lms:nom", e => { nom = e.detail || ""; legende(); });
    if (RM) return;                              // mouvement réduit : un seul modèle, immobile
    if ("IntersectionObserver" in window) new IntersectionObserver(es => { vu = es[0].isIntersecting; }).observe(D);
    // bouton pour arrêter ou relancer le défilement (WCAG 2.2.2 : tout mouvement de plus de 5 s peut être arrêté)
    let arret = false; const pb = $("#acPause");
    if (pb) {
      pb.hidden = false;
      pb.addEventListener("click", () => {
        arret = !arret; pb.classList.toggle("arret", arret);
        $(".sr", pb).textContent = arret ? "Relancer le défilement des modèles" : "Arrêter le défilement des modèles";
      });
    }
    const doux = p => p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    C.ajouter(S => {
      if (!vu || document.hidden || arret) return;
      ecoule += S.dt;
      const m = L[SEQ[i]], p = Math.min(1, ecoule / 4600), y = .34 * doux(Math.min(1, p / .85));
      C.defiler(m.d, y); C.defiler(m.p, y);
      if (p >= 1) montrer((i + 1) % SEQ.length, true);
    });
  }

  menu(); entete(); promo();
  document.addEventListener("DOMContentLoaded", () => { dock(); apparitions(); vignettes(); accueil(); });
})();
