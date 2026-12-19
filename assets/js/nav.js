/* LMS Digital — navigation entre les pages courtes. Sans bibliothèque, sans routeur : chaque page reste une vraie page.
   - Mémoire de l'onglet (LMSMemo) : nom de l'entreprise, logo créé, domaine vérifié suivent d'une page à l'autre
     (sessionStorage, ou en mémoire si le navigateur le refuse).
   - Menu cellulaire : popover natif (fonctionne sans script) ; repli pour les navigateurs qui ne le connaissent pas.
   - Barre du bas : cachée sur /soumission/ quand le configurateur et sa propre barre sont à l'écran.
   - Accueil : aperçu des modèles qui change tout seul (moteur LMSCore de site.js).
   - Rechargement et retour : la page revient où le visiteur était (position gardée dans l'onglet, « lms-defil »).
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

  /* ------------------------------------------------------------ position de défilement : rechargement et historique
     Rechargement (F5, bouton, glisser vers le bas sur cellulaire) ou retour sans cache : la page revient où le visiteur était.
     Nouvelle visite ou lien vers une autre page : en haut, ou à l'ancre du lien, comme d'habitude (le navigateur s'en charge).
     Le navigateur le faisait seul, mais trop tôt et mal : avant que site.js monte le configurateur ou le bandeau d'un lien d'aperçu
     (sur /soumission/ au cellulaire, le visiteur retombait dans les questions, 2 000 px plus bas), avant les polices (15 à 35 px
     de décalage) et en défilant doucement depuis le haut (scroll-behavior: smooth). Ici, mode manuel :
     - chaque entrée de l'historique a un identifiant (history.state.lmsDefil, gardé au rechargement et au retour) ; sa position
       est notée dans l'onglet (sessionStorage « lms-defil », 30 entrées au plus) avec deux repères : l'élément au quart de l'écran
       (titre, paragraphe, carte…) et le bloc à identifiant qui le contient, plus les volets <details> ouverts ;
     - au rechargement, elle est rétablie d'un coup à DOMContentLoaded (site.js a monté son contenu), puis tenue sur le repère
       pendant que la page se stabilise (polices, aperçus, images), jusqu'à ce que le visiteur touche à la page ;
     - repère introuvable et page changée (autre largeur, autre hauteur), autre adresse, position au-delà de la page : en haut ;
     - la page reste invisible (classe « rt » posée par le script de la tête, retirée ici, au plus tard après 1,5 s) jusqu'à ce
       qu'elle soit à sa place : aucun saut visible ; défilement toujours instantané (mouvement réduit respecté d'office) ;
     - retour avec le cache (bfcache) : la page revient telle quelle, rien à faire (aucun « unload » ici, pour ne pas l'empêcher).
     Sans sessionStorage ou sans history.scrollRestoration : le navigateur garde la main. Pages légales (aucun script) : idem. */
  const DEFIL = "lms-defil", ENTREES = 30;
  const HORS = ".layer, dialog";      // aperçus montés à la demande (leur contenu change), boîtes modales
  const BLOCS = "h1,h2,h3,h4,h5,h6,p,li,dt,dd,summary,figure,figcaption,blockquote,pre,table,img,label,button,input,select,textarea,a";
  function defilement() {
    const html = document.documentElement, rt = v => html.classList.toggle("rt", v);
    let SS = null;
    try { SS = window.sessionStorage; SS.setItem(DEFIL, SS.getItem(DEFIL) || "{}"); } catch (e) { SS = null; }
    if (!SS || !("scrollRestoration" in history)) { rt(false); return; }
    const lire = () => { try { const o = JSON.parse(SS.getItem(DEFIL) || "{}"); return o && typeof o === "object" ? o : {}; } catch (e) { return {}; } };
    const ecrire = o => { try { SS.setItem(DEFIL, JSON.stringify(o)); } catch (e) { /* stockage plein : position perdue */ } };
    const oublier = id => { const o = lire(); if (o[id]) { delete o[id]; ecrire(o); } };
    const adresse = () => location.pathname + location.search;
    const etat = () => { const s = history.state; return s && typeof s === "object" ? s : null; };
    // identifiant de l'entrée courante ; une entrée neuve (nouvelle page, lien vers une ancre de la page) en reçoit un
    function entree() {
      const s = etat(); if (s && typeof s.lmsDefil === "string") return s.lmsDefil;
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      try { history.replaceState(Object.assign({}, s, { lmsDefil: id }), ""); } catch (e) { return null; }
      return id;
    }
    const typeNav = () => {
      try { const n = performance.getEntriesByType("navigation")[0]; if (n && n.type) return n.type; } catch (e) { /* ancien navigateur */ }
      const t = performance.navigation && performance.navigation.type; return t === 1 ? "reload" : t === 2 ? "back_forward" : "navigate";
    };
    // positions dans la page, sans les transformations (apparitions) ; ce qui colle à l'écran ne sert pas de repère
    const haut = el => { let y = 0; for (let e = el; e; e = e.offsetParent) y += e.offsetTop; return y; };
    const fige = el => { for (let e = el; e && e !== html; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === "sticky" || p === "fixed") return true; } return false; };
    const max = () => Math.max(0, (document.scrollingElement || html).scrollHeight - innerHeight);
    const hauteur = () => (document.scrollingElement || html).scrollHeight;
    const dehors = el => !el.closest(HORS);
    const empreinte = el => String((el.matches("img") ? el.getAttribute("src") : el.matches("input,select,textarea") ? el.name || el.id : el.textContent) || "").replace(/\s+/g, " ").trim().slice(0, 60);
    const volets = () => $$("details").filter(dehors);
    // repères : sous un point de l'écran (près du quart de la hauteur d'abord), le bloc le plus précis (titre, paragraphe, carte…)
    // et le bloc à identifiant qui le contient ; entre deux paragraphes (marge), on essaie le point suivant
    function reperes() {
      const y0 = scrollY; let sec = null;
      for (const fy of [.25, .3, .2, .4, .12, .5, .6]) for (const fx of [.5, .28, .72]) {
        let b = null, s = null, ok = true;
        for (let e = document.elementFromPoint(innerWidth * fx, innerHeight * fy); e && e !== document.body && e !== html; e = e.parentElement) {
          const p = getComputedStyle(e).position;
          if (p === "fixed") { ok = false; break; }                              // en-tête, barre du bas, menu, boîte modale
          if (p === "sticky" || e.matches(HORS)) { b = s = null; continue; }      // ce qui est dessous colle à l'écran ou se remonte
          if (!(e instanceof HTMLElement)) continue;                              // dessins SVG : pas de position de page
          if (!b && e.matches(BLOCS)) b = e;
          else if (!s && e.id) s = e;
        }
        if (!ok) continue;
        if (!b) { if (s && !sec) sec = { id: s.id, o: haut(s) - y0 }; continue; }
        const t = b.tagName.toLowerCase();
        const L = [b.id ? { id: b.id, o: haut(b) - y0 } : { t, i: $$(t).filter(dehors).indexOf(b), f: empreinte(b), o: haut(b) - y0 }];
        if (s) L.push({ id: s.id, o: haut(s) - y0 });
        return L;
      }
      return sec ? [sec] : [];
    }
    // position voulue d'après les repères (sinon la position brute, si la page n'a pas changé de largeur ni de hauteur) ; null : impossible
    function cible(r, memo) {
      if (!(r.y > 0)) return 0;
      for (const [k, a] of (r.a || []).entries()) {
        let el = memo[k];
        if (!el || !el.isConnected) {
          el = a.id ? document.getElementById(a.id) : $$(a.t).filter(dehors)[a.i];
          if (el && a.f != null && empreinte(el) !== a.f) el = null;
          memo[k] = el;
        }
        if (el && el.getClientRects().length && !fige(el)) return Math.round(haut(el) - a.o);
      }
      return r.w === innerWidth && Math.abs(hauteur() - r.h) <= Math.max(48, r.h * .02) ? r.y : null;
    }
    const aller = y => {
      const st = html.style, sb = st.scrollBehavior;
      st.scrollBehavior = "auto"; scrollTo(scrollX, y); st.scrollBehavior = sb;      // jamais de défilement doux ici
      const C = window.LMSCore; if (C && C.S) C.S.y = C.S.ty = scrollY;              // parallaxe de site.js : à sa place tout de suite
    };
    const signaler = (etat, y) => document.dispatchEvent(new CustomEvent("lms:defil", { detail: { etat, y } }));

    let ID = entree(), tenue = false;
    if (!ID) { rt(false); return; }                                                // historique refusé : le navigateur garde la main
    // noter la position de l'entrée courante (pas pendant qu'on la rétablit : on garderait une position intermédiaire)
    function noter() {
      if (tenue || !ID) return;
      const o = lire();
      o[ID] = scrollY < 1 ? { p: adresse(), y: 0, t: Date.now() }                 // en haut : rien à rétablir au rechargement (retour d'une ancre : le haut)
        : { p: adresse(), y: Math.round(scrollY), w: innerWidth, h: hauteur(), a: reperes(), d: volets().reduce((L, v, i) => (v.open && L.push(i), L), []), t: Date.now() };
      const ids = Object.keys(o);
      if (ids.length > ENTREES) ids.sort((x, z) => (o[x].t || 0) - (o[z].t || 0)).slice(0, ids.length - ENTREES).forEach(k => delete o[k]);
      ecrire(o);
    }

    // rétablir r, puis tenir la page sur son repère jusqu'à ce qu'elle soit stable ou que le visiteur s'en mêle
    function retablir(r) {
      tenue = true;
      const memo = [], t0 = performance.now(), V = volets();
      if (Array.isArray(r.d)) V.forEach((v, i) => { const o = r.d.includes(i); if (v.open !== o) v.open = o; });
      let charge = document.readyState === "complete", polices = !document.fonts, calme = t0, montre = false, raf = 0, ro = null;
      const marge = () => Math.max(40, innerHeight * .25);              // fin de page un peu plus courte (polices) : on va au bas
      const GESTES = ["wheel", "touchstart", "keydown", "mousedown"];   // le visiteur défile ou clique : il a la main
      const geste = () => fin("visiteur", Math.round(scrollY));
      const fin = (etat, y) => {
        if (!tenue) return;
        tenue = false; cancelAnimationFrame(raf); if (ro) ro.disconnect();
        GESTES.forEach(g => removeEventListener(g, geste, true));
        rt(false); signaler(etat, y);
        if (etat === "haut") oublier(ID);
      };
      const pas = () => {
        cancelAnimationFrame(raf);                                                 // appelé aussi par l'observateur : une seule boucle
        if (!tenue) return;
        const y = cible(r, memo), m = max(), stable = charge && polices;
        if (y == null) {                                                           // repère perdu, page changée : en haut
          if (!montre) { aller(0); return fin("haut", 0); }
          return fin("garde", Math.round(scrollY));                                // déjà rétablie : on ne saute plus
        }
        if (y > m + 1 && !(y - m <= marge())) {                                    // au-delà de la page
          if (!stable) { raf = requestAnimationFrame(pas); return; }               // la page grandit peut-être encore
          if (!montre) { aller(0); return fin("haut", 0); }
          return fin("garde", Math.round(scrollY));
        }
        const v = Math.max(0, Math.min(y, m));
        if (Math.abs(scrollY - v) > 1) { aller(v); calme = performance.now(); }
        const t = performance.now();
        if (!montre) {
          // polices encore en route (créateur de marque…) : le texte va bouger, la page reste invisible encore un peu (250 ms au plus)
          if (document.fonts && document.fonts.status === "loading" && t - t0 < 250) { raf = requestAnimationFrame(pas); return; }
          montre = true; rt(false);
        }
        if ((stable && t - calme > 600) || t - t0 > 5000) return fin("retablie", Math.round(scrollY));
        raf = requestAnimationFrame(pas);
      };
      GESTES.forEach(g => addEventListener(g, geste, { capture: true, passive: true }));
      if (!charge) addEventListener("load", () => { charge = true; calme = performance.now(); }, { once: true });
      if (!polices) document.fonts.ready.then(() => { polices = true; calme = performance.now(); });
      // hauteur qui change (polices, aperçus, volets) : rattrapé avant le prochain affichage
      if ("ResizeObserver" in window) { ro = new ResizeObserver(() => { if (tenue) { calme = performance.now(); pas(); } }); ro.observe(document.body); }
      pas();
    }

    history.scrollRestoration = "manual";
    const nav = typeNav();
    const r = (nav === "reload" || nav === "back_forward") && ID ? lire()[ID] : null;
    if (r && r.p === adresse() && r.y > 0) {
      tenue = true;                                                                // rien à noter avant le rétablissement
      document.addEventListener("DOMContentLoaded", () => retablir(r), { once: true });
    } else { if (r && r.p !== adresse()) oublier(ID); rt(false); }

    // fin du défilement, page cachée, autre page : position notée (le retour sans cache et le rechargement la retrouvent)
    let tm = 0;
    addEventListener("scroll", () => { if (!tenue) { clearTimeout(tm); tm = setTimeout(noter, 200); } }, { passive: true });
    addEventListener("pagehide", noter);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") noter(); });
    document.addEventListener("toggle", () => { if (!tenue) { clearTimeout(tm); tm = setTimeout(noter, 200); } }, true);
    // lien vers une ancre de la page : position notée avant le saut (le retour y revient) ; la nouvelle entrée reçoit son identifiant
    document.addEventListener("click", e => {
      const a = e.target.closest && e.target.closest("a[href*='#']");
      if (a && a.pathname === location.pathname && a.search === location.search && a.hash) { clearTimeout(tm); noter(); }
    }, true);
    const changement = () => {
      const s = etat();
      if (s && typeof s.lmsDefil === "string") {
        if (s.lmsDefil === ID) return;
        ID = s.lmsDefil; history.scrollRestoration = "manual";
        // retour ou avance dans la même page (ancres) : la position notée de cette entrée
        const n = lire()[ID];
        if (n && n.p === adresse()) { const y = cible(n, []); if (y != null) { aller(Math.max(0, Math.min(y, max()))); requestAnimationFrame(() => aller(Math.max(0, Math.min(y, max())))); } }
      } else { ID = entree(); history.scrollRestoration = "manual"; }
    };
    addEventListener("popstate", changement);
    addEventListener("hashchange", changement);
  }

  /* ------------------------------------------------------------ infolettre : inscription envoyée sur place */
  // Formulaires « data-nl » (pied de page, fin des guides, /infolettre/ ; tools/build.py › nl_formulaire). Sans ce script, le
  // formulaire part tel quel vers le serveur, qui répond par une page. La case n'est jamais cochée d'avance ; rien n'est gardé ici.
  function infolettre() {
    const MSG = { reseau: "L'inscription n'a pas pu être envoyée. Vérifiez votre connexion, puis réessayez.", courriel: "Écrivez une adresse courriel valide.",
      consentement: "Cochez la case pour recevoir l'infolettre : sans votre accord, nous n'envoyons rien." };
    $$("form[data-nl]").forEach(f => {
      const etat = $(".nl-etat", f), b = $(".nl-b", f);
      const dire = (t, err) => { etat.textContent = t; etat.classList.toggle("err", !!err); };
      f.noValidate = true;
      f.addEventListener("submit", async e => {
        e.preventDefault();
        const c = f.courriel, k = f.consentement;
        if (!/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i.test(c.value.trim())) { dire(MSG.courriel, true); c.setAttribute("aria-invalid", "true"); c.focus(); return; }
        c.removeAttribute("aria-invalid");
        if (!k.checked) { dire(MSG.consentement, true); k.focus(); return; }
        b.disabled = true; dire("Envoi en cours…");
        try {
          const r = await fetch(f.action, { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ courriel: c.value.trim(), consentement: true, version: f.version.value, source: f.source.value, site_web: f.site_web.value }) });
          const j = await r.json().catch(() => ({}));
          if (r.ok && j.ok) { f.classList.add("fait"); dire(j.message || "Vérifiez vos courriels : un lien de confirmation vous attend."); f.reset(); etat.tabIndex = -1; etat.focus(); }
          else dire(j.erreur || MSG.reseau, true);
        } catch (x) { dire(MSG.reseau, true); }
        b.disabled = false;
      });
    });
  }
  /* ------------------------------------------------------------ recommandation : code du lien ?ref=<code> */
  // Gardé pour l'onglet seulement (LMSMemo) et joint à la demande par site.js (projet.parrain). Lu tout de suite : site.js nettoie l'adresse.
  (function () {
    try { const r = new URLSearchParams(location.search).get("ref"); if (r && /^[A-HJ-NP-Z2-9]{8}$/.test(r.toUpperCase())) LMSMemo.ecrire("lms-parrain", r.toUpperCase()); } catch (e) { /* adresse illisible */ }
  })();

  defilement(); menu(); entete(); promo();
  document.addEventListener("DOMContentLoaded", () => { dock(); apparitions(); vignettes(); accueil(); infolettre(); });
})();
