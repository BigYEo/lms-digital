/* LMS Digital — page vitrine : défilement, parallaxe, vitrine des templates, boutiques,
   configurateur. Sans bibliothèque. Les transformations suivent un défilement lissé
   (constante de temps ~90 ms) pour un mouvement naturel, sans détourner le défilement natif. */
(function () {
  "use strict";

  const CONFIG = {
    endpoint: "",                 // URL qui recevra les demandes (POST JSON). Vide = envoi par courriel.
    courriel: ""                  // rempli depuis data/catalogue.json (contact.courriel)
  };

  const CAT = JSON.parse(document.getElementById("catalogue").textContent);
  CONFIG.courriel = CAT.contact.courriel;
  CONFIG.endpoint = /^https:\/\//.test(CAT.contact.endpoint || "") ? CAT.contact.endpoint : "";
  const T = Object.fromEntries(CAT.templates.map(t => [t.id, t]));
  const estModele = id => typeof id === "string" && Object.prototype.hasOwnProperty.call(T, id);   // « toString » n'est pas un modèle
  const OPT = {}; CAT.options.forEach(g => g.items.forEach(o => { OPT[o.id] = { ...o, groupe: g.groupe }; }));
  const GAM = Object.fromEntries(CAT.gammes.map(g => [g.id, g]));
  const PL = Object.fromEntries(CAT.forfaits.map(p => [p.id, p]));
  const FM = Object.fromEntries(CAT.createur_marque.forfaits.map(f => [f.id, f]));
  const MEL = Object.fromEntries(CAT.mise_en_ligne.forfaits.map(f => [f.id, f]));
  const RANG = { essentiel: 0, minimaliste: 1, haut: 2 };
  const RM = document.documentElement.classList.contains("rm");
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const E = { out: t => 1 - Math.pow(1 - t, 3), inout: t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2, smooth: t => t * t * (3 - 2 * t), expo: t => t >= 1 ? 1 : 1 - Math.pow(2, -10 * t) };
  // Typographie québécoise (assets/js/typo.js, data/typo.json) : le texte que ce script ajoute à la page y est mis en forme à son
  // arrivée (espace insécable avant « : », dans « 1 299 $ », « 24 h »…). Prix : espaces insécables écrites ici (U+00A0, comme build.py).
  const TY = window.LMSTypo || { fr: String, NB: "\u00a0" };
  const NB = "\u00a0";
  const fmt = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NB) + NB + "$";
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const mqDesk = matchMedia("(min-width:980px)");
  const desk = () => mqDesk.matches;
  const idle = f => (window.requestIdleCallback || (cb => setTimeout(cb, 60)))(f);
  const docTop = el => el.getBoundingClientRect().top + scrollY;
  // prix du modèle tel que présenté : sa gamme, plus ses options que la gamme ne comprend pas (comme tools/build.py › tpl_prix)
  const prixTpl = t => GAM[t.gamme].prix + t.inclus.reduce((a, o) => a + ((GAM[t.gamme].comprend || []).includes(o) ? 0 : OPT[o].prix), 0);
  const U = LMSApercus.U;
  // Plusieurs pages : racine relative de la page (« ../ » dans un dossier) et mémoire de l'onglet partagée (nav.js)
  const RACINE = document.documentElement.dataset.racine || "";
  const MEMO = window.LMSMemo || { lire: () => null, ecrire: () => {} };

  /* ------------------------------------------------------------ lien de prospection
     /sites/?nom=<entreprise>&modele=<id du modèle>&ville=<ville> : comme si le visiteur avait tapé son nom et choisi le modèle
     (aperçus à son nom, fiche du modèle ouverte, bandeau « Obtenir mon prix pour … »), puis gardé dans l'onglet (lms-nom,
     lms-modele, lms-ville) pour la suite du parcours. Texte seulement, jamais inséré comme HTML : textContent, ou esc() dans
     les aperçus. Lu dès le chargement : /soumission/ nettoie ensuite l'adresse. */
  const NOM_MAX = 60;
  // caractères de contrôle, invisibles et de direction (U+202E retournerait le texte) retirés, espaces regroupés, 60 caractères au plus
  const texteLibre = (v, max = NOM_MAX) => Array.from(String(v || "").normalize("NFC")
    .replace(/[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB]/g, "")
    .replace(/\s+/g, " ").trim()).slice(0, max).join("").trim();
  const PROSPECT = (() => {
    let q; try { q = new URLSearchParams(location.search); } catch (e) { q = new URLSearchParams(""); }
    const md = q.get("modele") || "";
    return { nom: texteLibre(q.get("nom")), modele: estModele(md) ? md : "", ville: texteLibre(q.get("ville")) };
  })();
  let VILLE = "";
  // Dernier lien d'aperçu ouvert dans l'onglet (lms-lien : modèle, nom, heure). L'assistant compare cette heure à celle du
  // dernier choix du visiteur (st.choixLe) : le plus récent gagne. Rouvrir le même lien ne compte pas comme un nouveau choix.
  const LIEN = {
    lire() { try { const x = JSON.parse(MEMO.lire("lms-lien") || "null"); return x && estModele(x.m) && Number.isFinite(x.le) ? { m: x.m, n: texteLibre(x.n), le: x.le } : null; } catch (e) { return null; } },
    noter(m, n, le = Date.now()) { const x = this.lire(); if (!x || x.m !== m || x.n !== n) MEMO.ecrire("lms-lien", JSON.stringify({ m, n, le })); }
  };

  /* ------------------------------------------------------------ boucle de défilement */
  const S = { y: scrollY, ty: scrollY, vh: innerHeight, vw: innerWidth, t: performance.now(), dt: 16 };
  const UPD = [];
  addEventListener("scroll", () => { S.ty = scrollY; }, { passive: true });
  let last = performance.now();
  function loop(now) {
    S.dt = Math.min(64, now - last); last = now; S.t = now;
    const k = RM ? 1 : 1 - Math.exp(-S.dt / 90);
    S.y += (S.ty - S.y) * k;
    if (Math.abs(S.ty - S.y) < .25) S.y = S.ty;
    for (const f of UPD) f(S);
    requestAnimationFrame(loop);
  }

  /* ------------------------------------------------------------ mini-sites montés */
  const TOUS = [];
  let NOM = "";
  const perso = () => (NOM || VILLE ? { marque: { nom: NOM, ville: VILLE } } : {});     // aperçus au nom (et à la ville) du visiteur
  function peindre(m) {
    const o = m.opts.marque ? { ...m.opts } : perso();
    o.q = m.q;
    m.layer.innerHTML = LMSApercus.rendre(m.t, o);
    m.ms = m.layer.firstElementChild;
    m.ms.style.width = (m.dev === "p" ? 390 : 1280) + "px";
    m.ms.querySelectorAll("img").forEach(i => { if (!i.complete) i.addEventListener("load", () => refit(m), { once: true }); });
  }
  function monter(vp, t, dev, opts = {}) {
    const layer = document.createElement("div");
    layer.className = "layer";
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const q = clamp((vp.clientWidth || 300) * dpr / (dev === "p" ? 390 : 1280), .3, 1.25);
    const m = { vp, t, dev, layer, ms: null, s: 1, max: 0, vh: 1, p: 0, y: -1, opts, q };
    peindre(m);
    vp.appendChild(layer);
    ajuster(m);
    TOUS.push(m);
    return m;
  }
  function ajuster(m) {
    const W = m.vp.clientWidth || 1, H = m.vp.clientHeight || 1;
    m.s = W / (m.dev === "p" ? 390 : 1280);
    m.vh = H / m.s;
    m.max = Math.max(0, m.ms.offsetHeight - m.vh);
    m.y = -1;
    defiler(m, m.p);
  }
  function refit(m) { if (m.rf) return; m.rf = requestAnimationFrame(() => { m.rf = 0; ajuster(m); }); }
  function defiler(m, p) {
    m.p = p;
    const y = Math.round(clamp(p) * m.max * 2) / 2;
    if (y === m.y && m.ls === m.s) return;
    m.y = y; m.ls = m.s;
    m.ms.style.transform = `scale(${m.s}) translate3d(0,${-y}px,0)`;
  }
  function demonter(m) { const i = TOUS.indexOf(m); if (i >= 0) TOUS.splice(i, 1); m.layer.remove(); }
  window.LMSCore = { monter, demonter, defiler, ajouter: f => UPD.push(f), S };

  /* ------------------------------------------------------------ personnalisation au nom du visiteur */
  function personnaliser(nom) {
    NOM = texteLibre(nom);
    MEMO.ecrire("lms-nom", NOM);
    TOUS.forEach(m => { if (!m.opts.marque) { peindre(m); ajuster(m); } });
    const dom = NOM ? LMSMarque.slug(NOM) : "";
    $$(".show-stage .url, .hero-frame .url, .shop-stage .url, .chap-mob .url").forEach(u => { u.dataset.def = u.dataset.def || u.textContent; u.textContent = dom || u.dataset.def; });
    $(".perso") && $(".perso").classList.toggle("live", !!NOM);
    const pn = $(".perso-n"); if (pn) pn.textContent = NOM ? `Aperçus personnalisés pour ${NOM}.` : "Tous les aperçus s'affichent à votre nom.";
    const fe = $('#cfgForm [name="entreprise"]');
    if (fe && (!fe.value || fe.dataset.auto === "1")) { fe.value = NOM; fe.dataset.auto = "1"; }
    const di = $("#domIn"); if (di && (!di.value || di.dataset.auto === "1")) { di.value = NOM ? (DOMS.candidats(NOM)[0] || "").replace(/\.ca$/, "") : ""; di.dataset.auto = "1"; }
    document.dispatchEvent(new CustomEvent("lms:nom", { detail: NOM }));
  }

  /* ------------------------------------------------------------ apparitions */
  function couperMots(el) {
    let i = 0;
    const mot = (node) => { const w = document.createElement("span"); w.className = "wd"; const s = document.createElement("span"); s.style.setProperty("--i", i++); w.appendChild(s); s.appendChild(node); return w; };
    [...el.childNodes].forEach(n => {
      if (n.nodeType === 3) {
        const f = document.createDocumentFragment();
        // coupé aux espaces ordinaires seulement : une espace insécable (« Prix : 129 $ ») reste dans son mot, rien ne commence une ligne
        n.textContent.split(/([ \t\r\n]+)/).forEach(p => { if (!p) return; f.appendChild(/^[ \t\r\n]+$/.test(p) ? document.createTextNode(" ") : mot(document.createTextNode(p))); });
        n.replaceWith(f);
      } else if (n.nodeType === 1) { const ph = document.createComment(""); n.replaceWith(ph); ph.replaceWith(mot(n)); }
    });
  }
  function apparitions() {
    $$('[data-rv="words"]').forEach(couperMots);
    const groupes = new Map();
    $$("[data-rv]").forEach(el => { const p = el.parentElement; const n = groupes.get(p) || 0; groupes.set(p, n + 1); if (n) el.style.setProperty("--d", (n * .08).toFixed(2) + "s"); });
    if (RM || !("IntersectionObserver" in window)) { $$("[data-rv]").forEach(el => el.classList.add("in")); return; }
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { threshold: .12, rootMargin: "0px 0px -6% 0px" });
    $$("[data-rv]").forEach(el => io.observe(el));
  }

  /* ------------------------------------------------------------ en-tête, menu */
  function entete() {
    const hd = $("#hd"), bg = $(".burger"), mn = $("#mnav");
    if (!hd || !bg || !mn) return;
    let lastY = scrollY, ouvert = false;
    addEventListener("scroll", () => {
      const y = scrollY;
      hd.classList.toggle("solid", y > 24);
      if (!ouvert) { if (y > 560 && y > lastY + 6) hd.classList.add("hide"); else if (y < lastY - 6 || y < 560) hd.classList.remove("hide"); }
      lastY = y;
    }, { passive: true });
    const fermer = () => { ouvert = false; bg.setAttribute("aria-expanded", "false"); mn.classList.remove("open"); hd.classList.remove("menu"); document.documentElement.style.overflow = ""; setTimeout(() => { if (!ouvert) mn.hidden = true; }, 800); };
    bg.addEventListener("click", () => {
      if (ouvert) return fermer();
      ouvert = true; mn.hidden = false; bg.setAttribute("aria-expanded", "true"); hd.classList.add("menu"); hd.classList.remove("hide");
      document.documentElement.style.overflow = "hidden";
      requestAnimationFrame(() => requestAnimationFrame(() => mn.classList.add("open")));
    });
    mn.addEventListener("click", e => { if (e.target.closest("a")) fermer(); });
    addEventListener("keydown", e => { if (e.key === "Escape" && ouvert) fermer(); });
    const liens = $$(".hd-nav a");
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) liens.forEach(a => a.classList.toggle("on", a.getAttribute("href") === "#" + e.target.id)); }), { rootMargin: "-45% 0px -50% 0px" });
    ["templates", "boutiques", "marque", "prix", "faq"].forEach(id => { const s = document.getElementById(id); s && io.observe(s); });
  }

  /* ------------------------------------------------------------ héros */
  const H = { seq: ["charpente-portfolio", "electricite-local", "design-luxe", "resto-reservation", "boutique-dropshipping", "paysagement-reservation"], L: {}, i: 0, since: 0, z: 1 };
  function heroInit() {
    H.el = $(".hero"); if (!H.el) return;
    H.pin = $(".hero-pin"); H.fr = $(".hero-frame"); H.D = $("#heroD");
    H.lines = $$(".hero-t .ln"); H.t = $(".hero-t"); H.foot = $(".hero-foot"); H.badge = $(".hero-badge"); H.lbl = $("#heroLbl");
    H.url = $(".hero-frame .url"); H.pa = $(".ph-a"); H.pb = $(".ph-b"); H.hint = $(".scroll-hint"); H.meta = $(".hero-meta");
    H.L[H.seq[0]] = monter(H.D, T[H.seq[0]], "d");
    H.mpa = monter($("#heroPa"), T["boutique-dropshipping"], "p");
    H.mpb = monter($("#heroPb"), T["resto-reservation"], "p");
    H.since = performance.now();
    setTimeout(() => H.foot.style.transition = "none", 2200);
  }
  // un seul aperçu d'avance : les photos des autres templates ne se chargent qu'au moment voulu
  function heroPrep(k) {
    const id = H.seq[k % H.seq.length];
    if (!H.L[id]) idle(() => { if (!H.L[id]) { const m = monter(H.D, T[id], "d"); m.layer.style.visibility = "hidden"; H.L[id] = m; } });
  }
  function heroMonterSuivants() { if (H.el) heroPrep(1); }
  function heroLayout() {
    if (!H.el) return;
    H.desk = desk() && !RM;
    H.top = docTop(H.el); H.h = H.el.offsetHeight;
    const st = (el, v) => { el.style.transform = v; };
    if (!H.desk) {
      [H.fr, H.pa, H.pb, H.badge, H.foot, ...H.lines].forEach(el => { el.style.transform = ""; el.style.opacity = ""; });
      H.fr.style.width = H.fr.style.height = ""; H.fr.style.removeProperty("--fs");
      [H.pa, H.pb].forEach(p => p.style.removeProperty("--pw"));
      return;
    }
    const vw = innerWidth, vh = innerHeight, g = clamp(vw * .044, 20, 64);
    const hb = H.t.getBoundingClientRect().bottom - H.pin.getBoundingClientRect().top;
    const W1 = Math.min(vw - 2 * g, (vh - 150) * 1.6), H1 = W1 / 1.6;
    const x1 = (vw - W1) / 2, y1 = Math.max(88, (vh - H1) / 2 + 22);
    const etroit = vw < 1280;
    let H0 = Math.max(170, Math.min(vh - hb - 28 - 70, (etroit ? vw * .42 : vw * .36) / 1.6));
    const W0 = H0 * 1.6;
    const x0 = etroit ? vw - g - W0 : (vw - W0) / 2, y0 = hb + 28;
    H.geo = { W1, H1, x1, y1, W0, H0, x0, y0, s0: W0 / W1 };
    H.fr.style.width = W1 + "px"; H.fr.style.height = H1 + "px";
    H.pin.style.setProperty("--footw", Math.max(250, x0 - g - 36) + "px");
    H.pin.style.setProperty("--kpiw", Math.max(140, vw - (x0 + W0) - g - 36) + "px");
    H.pin.classList.toggle("no-kpi", etroit);
    H.bw = H.badge.offsetWidth;
    const pw = clamp(W1 * .15, 150, 250); H.pw = pw; H.phh = pw * 19.5 / 9;
    [H.pa, H.pb].forEach(p => p.style.setProperty("--pw", pw + "px"));
    st(H.fr, `translate3d(${x0}px,${y0}px,0) scale(${H.geo.s0})`);
  }
  function heroBascule() {
    const n = (H.i + 1) % H.seq.length, id = H.seq[n], m = H.L[id];
    if (!m) return;
    H.i = n; H.since = performance.now();
    m.p = 0; defiler(m, 0);
    m.layer.style.zIndex = ++H.z; m.layer.style.visibility = "visible";
    m.layer.classList.remove("enter"); void m.layer.offsetWidth; m.layer.classList.add("enter");
    const t = T[id];
    H.lbl.textContent = t.type; H.bw = H.badge.offsetWidth; if (!NOM) H.url.textContent = H.url.dataset.def = $(`.chap[data-id="${id}"]`)?.dataset.url || LMSMarque.slug(t.apercu.marque);
    heroPrep(n + 1);
    setTimeout(() => { Object.values(H.L).forEach(o => { if (o !== m) o.layer.style.visibility = "hidden"; }); }, 1100);
  }
  function heroUpdate(S) {
    if (!H.el) return;
    const visible = S.y < H.top + H.h;
    if (!visible) return;
    // vitrine automatique
    const cur = H.L[H.seq[H.i]];
    const dur = 3800, tt = clamp((S.t - H.since) / dur);
    if (cur) defiler(cur, .04 + .2 * E.inout(tt));
    if (!RM && tt >= 1 && !document.hidden) heroBascule();
    const pp = ((S.t / 16000) % 2), pg = pp < 1 ? pp : 2 - pp;
    defiler(H.mpa, E.inout(pg) * .5); defiler(H.mpb, .1 + E.inout(1 - pg) * .4);
    if (!H.desk) return;
    const G = H.geo, p = clamp((S.y - H.top) / Math.max(1, H.h - S.vh));
    const e = E.inout(clamp(p / .8));
    const s = lerp(G.s0, 1, e), x = lerp(G.x0, G.x1, e), y = lerp(G.y0, G.y1, e);
    H.fr.style.transform = `translate3d(${x}px,${y}px,0) scale(${s})`;
    H.fr.style.setProperty("--fs", s.toFixed(4));
    const q = E.smooth(clamp(p / .42));
    const dx = [-22, 17, -12];
    H.lines.forEach((l, i) => { l.style.transform = `translate3d(${dx[i] * q}vw,0,0)`; l.style.opacity = (1 - q * 1.15).toFixed(3); });
    const f = clamp(p / .2);
    H.foot.style.opacity = (1 - f).toFixed(3); H.foot.style.transform = `translate3d(0,${f * 40}px,0)`;
    H.foot.style.visibility = f >= 1 ? "hidden" : "";
    H.meta.style.opacity = (1 - f).toFixed(3);
    H.hint.style.opacity = (1 - clamp(p / .06)).toFixed(3);
    H.badge.style.transform = `translate3d(${x + G.W1 * s + 18}px,${y + 8}px,0)`; H.badge.style.opacity = (1 - clamp(p / .16)).toFixed(3);
    const pe = E.out(clamp((p - .34) / .56));
    const ax = G.x1 - H.pw * .28, ay = G.y1 + G.H1 - H.phh * .8, bx = G.x1 + G.W1 - H.pw * .72, by = G.y1 + G.H1 * .16;
    H.pa.style.transform = `translate3d(${ax}px,${ay + (1 - pe) * S.vh * .55}px,0) rotate(${(1 - pe) * -9}deg)`; H.pa.style.opacity = pe.toFixed(3);
    H.pb.style.transform = `translate3d(${bx}px,${by + (1 - pe) * S.vh * .7}px,0) rotate(${(1 - pe) * 9}deg)`; H.pb.style.opacity = pe.toFixed(3);
  }

  /* ------------------------------------------------------------ bandeau et manifeste */
  const MQ = { t: [] };
  function mqLayout() { MQ.el = $(".marquee"); if (!MQ.el) return; MQ.t = $$(".mq-t").map(el => ({ el, half: el.scrollWidth / 2 })); MQ.top = docTop(MQ.el); MQ.h = MQ.el.offsetHeight; }
  function mqUpdate(S) {
    if (!MQ.el || RM) return;
    if (S.y + S.vh < MQ.top - 50 || S.y > MQ.top + MQ.h + 50) return;
    const b = S.t * .035 + S.y * .45;
    MQ.t.forEach((o, i) => { const x = i ? -o.half + ((b * .8) % o.half) : -(b % o.half); o.el.style.transform = `translate3d(${x.toFixed(1)}px,0,0)`; });
  }
  const MF = {};
  function mfInit() {
    MF.el = $(".manif-t"); if (!MF.el) return;
    const cles = new Set(["appels", "soumissions", "réservations", "ventes"]);
    MF.el.innerHTML = MF.el.textContent.trim().split(/[ \t\r\n]+/).map(w => `<span class="w${cles.has(w.replace(/[^\p{L}]/gu, "").toLowerCase()) ? " k" : ""}">${esc(w)}</span>`).join(" ");
    MF.w = $$(".w", MF.el); MF.n = -1;
  }
  function mfUpdate(S) {
    if (!MF.el || RM) return;
    const r = MF.el.getBoundingClientRect();
    if (r.bottom < -100 || r.top > S.vh + 100) return;
    const p = clamp((S.vh * .82 - r.top) / (r.height + S.vh * .28));
    const n = Math.round(p * MF.w.length);
    if (n === MF.n) return;
    MF.w.forEach((w, i) => w.classList.toggle("on", i < n)); MF.n = n;
  }

  /* ------------------------------------------------------------ vitrine des templates */
  const SH = { m: {}, act: -1, z: 1, mob: [] };
  function shInit() {
    SH.el = $(".show"); if (!SH.el) return;
    SH.onglets = SH.el.classList.contains("onglets");
    SH.chaps = $$(".chap"); SH.rail = $$(".show-rail a");
    SH.D = $("#stageD"); SH.P = $("#stageP"); SH.url = $("#stageUrl"); SH.n = $("#stageN"); SH.prog = $(".stage-prog");
    $$(".filters button").forEach(b => b.addEventListener("click", () => {
      $$(".filters button").forEach(x => x.classList.toggle("on", x === b));
      const f = b.dataset.f;
      if (SH.onglets) {   // une fiche à la fois : on garde les métiers de la catégorie et on ouvre le premier
        SH.rail.forEach(a => { a.parentElement.hidden = f !== "tous" && a.dataset.cat !== f; });
        const i = SH.chaps.findIndex(x => f === "tous" || x.dataset.cat === f);
        if (i >= 0) { shChoisir(i); shNoter(); }
        return;
      }
      SH.rail.forEach(a => a.classList.toggle("dim", f !== "tous" && a.dataset.cat !== f));
      const c = SH.chaps.find(x => f === "tous" || x.dataset.cat === f);
      if (c) scrollTo({ top: docTop(c) - (desk() ? 0 : 70), behavior: RM ? "auto" : "smooth" });
    }));
    // cellulaire : cadres intégrés à chaque chapitre.
    // Montés deux écrans et demi d'avance (avec 600 px, un coup de pouce sur iPhone arrivait avant les photos :
    // l'aperçu passait gris ou vide), un à la fois, quand le navigateur a un moment.
    // Retirés quand ils sont à plus de cinq écrans : Safari iOS gardait sinon les 22 aperçus de la page (calques
    // composés et photos décodées, plus de 100 Mo), assez pour qu'il vide des zones et redécode des photos en plein défilement.
    const bientot = f => window.requestIdleCallback ? requestIdleCallback(f, { timeout: 250 }) : setTimeout(f, 30);
    const mobMonter = c => {
      const mob = $(".chap-mob", c);
      if (desk() || mob.dataset.ok) return;
      mob.dataset.ok = "attente";
      bientot(() => {
        if (mob.dataset.ok !== "attente") return;            // retiré entre-temps
        mob.dataset.ok = "1";
        const url = NOM ? LMSMarque.slug(NOM) : c.dataset.url;
        if (!mob.firstElementChild) mob.innerHTML = `<div class="frame frame-d"><div class="bar"><i></i><i></i><i></i><span class="url" data-def="${esc(c.dataset.url)}">${esc(url)}</span></div><div class="vp"></div></div><div class="frame frame-p"><div class="vp"></div></div>`;
        else $(".url", mob).textContent = url;
        const t = T[c.dataset.id];
        SH.mob.push({ el: mob, d: monter($(".frame-d .vp", mob), t, "d"), p: monter($(".frame-p .vp", mob), t, "p") });
      });
    };
    const mobRetirer = c => {
      const mob = $(".chap-mob", c);
      if (!mob.dataset.ok) return;
      delete mob.dataset.ok;                                  // annule aussi un montage en attente
      const i = SH.mob.findIndex(o => o.el === mob);
      if (i >= 0) { demonter(SH.mob[i].d); demonter(SH.mob[i].p); SH.mob.splice(i, 1); }
    };
    const proche = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) mobMonter(e.target); }), { rootMargin: "250% 0px" });
    const loin = new IntersectionObserver(es => es.forEach(e => { if (!e.isIntersecting) mobRetirer(e.target); }), { rootMargin: "500% 0px" });
    SH.chaps.forEach(c => { proche.observe(c); loin.observe(c); });
    // iPad qu'on tourne (bureau → cellulaire) : l'observateur ne se redéclenche pas tout seul pour les chapitres déjà proches
    mqDesk.addEventListener("change", () => { if (!desk()) SH.chaps.forEach(c => { proche.unobserve(c); proche.observe(c); }); });
    if (SH.onglets) {
      SH.sel = 0;
      SH.rail.forEach((a, i) => a.addEventListener("click", e => { e.preventDefault(); shChoisir(i); shNoter(); }));
      // fiche choisie dans cet onglet de l'historique (rechargement, retour : la même fiche, à la même place),
      // sinon lien de prospection (?modele=), sinon ancien lien #t-<modèle>, sinon le modèle gardé dans l'onglet
      const fiche = id => SH.chaps.findIndex(c => c.dataset.id === id);
      const hs = history.state && history.state.lmsFiche;
      let i = typeof hs === "string" ? fiche(hs) : -1;
      if (i < 0 && PROSPECT.modele) i = fiche(PROSPECT.modele);
      if (i < 0) i = SH.chaps.findIndex(c => "#" + c.id === location.hash);
      if (i < 0) { const mm = MEMO.lire("lms-modele"); if (mm) i = fiche(mm); }
      if (i > 0) {
        shChoisir(i);
        // cellulaire : la bande des métiers défile jusqu'au modèle choisi (sans faire défiler la page)
        const ol = $(".show-rail"), li = SH.rail[i].parentElement;
        if (ol && ol.scrollWidth > ol.clientWidth) ol.scrollLeft += li.getBoundingClientRect().left - ol.getBoundingClientRect().left - (parseFloat(getComputedStyle(ol).paddingLeft) || 0);
      }
    }
  }
  // fiche choisie par le visiteur : notée dans l'entrée de l'historique (pas dans l'adresse ni dans l'onglet), pour que le
  // rechargement et le retour rouvrent la même fiche (nav.js › defilement remet ensuite la page à la même place)
  function shNoter() {
    try { const s = history.state && typeof history.state === "object" ? history.state : {}; history.replaceState({ ...s, lmsFiche: SH.chaps[SH.sel].dataset.id }, ""); } catch (e) { /* historique refusé */ }
  }
  function shChoisir(i) {
    SH.sel = i; SH.t0 = performance.now();
    SH.chaps.forEach((c, j) => c.classList.toggle("on", j === i));
    SH.rail.forEach((a, j) => { a.classList.toggle("on", j === i); if (j === i) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current"); });
    if (desk()) shActiver(i);
  }
  function shMonter(i) {
    const id = SH.chaps[i].dataset.id;
    if (!SH.m[id]) {
      const d = monter(SH.D, T[id], "d"), p = monter(SH.P, T[id], "p");
      d.layer.style.visibility = p.layer.style.visibility = "hidden";
      SH.m[id] = { d, p };
    }
    return SH.m[id];
  }
  function shActiver(i) {
    if (i === SH.act) return;
    const prev = SH.act, dir = i > prev ? 1 : -1;
    SH.act = i;
    const c = SH.chaps[i], m = shMonter(i), z = ++SH.z;
    [m.d, m.p].forEach(L => {
      L.layer.style.zIndex = z; L.layer.style.visibility = "visible";
      L.layer.classList.remove("enter", "up"); void L.layer.offsetWidth;
      if (prev >= 0) { L.layer.classList.add("enter"); if (dir < 0) L.layer.classList.add("up"); }
    });
    clearTimeout(SH.tm);
    SH.tm = setTimeout(() => { for (const k in SH.m) if (k !== SH.chaps[SH.act].dataset.id) { SH.m[k].d.layer.style.visibility = SH.m[k].p.layer.style.visibility = "hidden"; } }, 1150);
    SH.chaps.forEach((x, j) => x.classList.toggle("on", j === i));
    SH.rail.forEach(a => { const on = a.dataset.id === c.dataset.id; a.classList.toggle("on", on); if (SH.onglets) { if (on) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current"); } });
    SH.url.dataset.def = c.dataset.url; SH.url.textContent = NOM ? LMSMarque.slug(NOM) : c.dataset.url;
    SH.n.textContent = String(i + 1).padStart(2, "0");
    SH.prog.style.setProperty("--sp", ((i + 1) / SH.chaps.length).toFixed(3));
    idle(() => { if (i + 1 < SH.chaps.length) shMonter(i + 1); if (i > 0) shMonter(i - 1); });
  }
  function shLayout() {
    if (!SH.el) return;
    SH.top = docTop(SH.el); SH.h = SH.el.offsetHeight;
    SH.tops = SH.chaps.map(docTop); SH.hs = SH.chaps.map(c => c.offsetHeight);
  }
  function shUpdate(S) {
    if (!SH.el) return;
    if (desk() && SH.onglets) {     // une fiche à la fois : l'aperçu défile tout seul, lentement (immobile si mouvement réduit)
      const r = SH.el.getBoundingClientRect(); if (r.bottom < 0 || r.top > S.vh) return;
      if (SH.act !== SH.sel) shActiver(SH.sel);
      const m = SH.m[SH.chaps[SH.act].dataset.id], t = RM ? 0 : ((S.t - (SH.t0 || 0)) / 9000) % 2, lp = t < 1 ? t : 2 - t;
      defiler(m.d, E.smooth(lp)); defiler(m.p, E.smooth(lp));
    } else if (desk()) {
      if (S.y + S.vh < SH.top - S.vh || S.y > SH.top + SH.h) return;
      if (SH.act < 0) shActiver(0);
      const ry = scrollY, mid = S.vh * .5;
      let a = 0;
      for (let i = 0; i < SH.tops.length; i++) if (SH.tops[i] - ry <= mid) a = i;
      shActiver(a);
      const lp = clamp((S.y + mid - SH.tops[a]) / SH.hs[a]);
      const m = SH.m[SH.chaps[a].dataset.id];
      defiler(m.d, E.smooth(lp)); defiler(m.p, E.smooth(lp));
    } else {
      SH.mob.forEach(o => {
        const r = o.el.getBoundingClientRect();
        if (r.bottom < 0 || r.top > S.vh) return;
        const lp = E.smooth(clamp((S.vh - r.top) / (S.vh + r.height)));
        defiler(o.d, lp); defiler(o.p, lp);
      });
    }
  }

  /* ------------------------------------------------------------ boutiques */
  const SP = { m: [] };
  function spInit() {
    SP.el = $(".shops"); SP.tr = $(".shops-track"); if (!SP.el) return;
    // lien de prospection (/boutique/?modele=boutique-locale…) : la boutique du lien passe en premier, juste après l'intro, au lieu
    // d'arriver après l'autre boutique et ses trois cellulaires (sur cellulaire : plus de 3 000 px plus bas). Le bouton de la fin
    // (« Lancer ma boutique ») mène alors à ce modèle. Sans paramètre : ordre et liens d'origine.
    const shops = $$(".shops .p-shop"), moi = PROSPECT.modele ? shops.find(x => x.dataset.id === PROSPECT.modele) : null;
    if (moi && moi !== shops[0]) {
      shops[0].before(moi);
      const fin = $(".shops .p-end [data-pick]");
      if (fin) { fin.dataset.pick = PROSPECT.modele; fin.href = `${RACINE}soumission/?modele=${encodeURIComponent(PROSPECT.modele)}`; }
    }
    const io = new IntersectionObserver(es => {
      if (!es[0].isIntersecting) return; io.disconnect();
      $$(".shops [data-tpl]").forEach(vp => { const m = monter(vp, T[vp.dataset.tpl], vp.dataset.dev); m.cible = vp.dataset.cible || ""; viser(m); SP.m.push(m); });
    }, { rootMargin: "1200px 0px" });
    io.observe(SP.el);
  }
  function viser(m) {
    if (!m.cible) { m.off = 0; return; }
    const el = m.ms.querySelector(m.cible);
    m.off = el && m.max ? clamp((el.offsetTop - 70) / m.max) : 0;
    defiler(m, m.off);
  }
  function spLayout() {
    if (!SP.el) return;
    SP.m.forEach(viser);
    SP.desk = desk() && !RM;
    if (SP.desk) { SP.tw = SP.tr.scrollWidth; SP.el.style.height = Math.round(SP.tw - innerWidth + innerHeight * 1.15) + "px"; }
    else { SP.el.style.height = ""; SP.tr.style.transform = ""; }
    SP.top = docTop(SP.el); SP.h = SP.el.offsetHeight;
  }
  function spUpdate(S) {
    if (!SP.el) return;
    if (S.y + S.vh < SP.top - 40 || S.y > SP.top + SP.h) return;
    const m = RM ? 0 : clamp((SP.top - S.y) / S.vh);
    // m = 0 : la découpe arrondie n'a plus d'effet, on la retire (« plein ») ; sinon Safari iOS garde un masque
    // sur toute la section (plusieurs milliers de pixels de haut) par-dessus les aperçus composés qu'elle contient.
    if (m !== SP.lm) { SP.el.style.setProperty("--m", m.toFixed(3)); SP.el.classList.toggle("plein", !m); SP.lm = m; }
    if (SP.desk) {
      const p = clamp((S.y - SP.top) / Math.max(1, SP.h - S.vh * 1.15));
      SP.tr.style.transform = `translate3d(${(-p * (SP.tw - S.vw)).toFixed(1)}px,0,0)`;
    }
    SP.m.forEach(o => {
      const r = o.vp.getBoundingClientRect();
      if (r.right < 0 || r.left > S.vw || r.bottom < 0 || r.top > S.vh) return;
      const lp = SP.desk ? clamp((S.vw - r.left) / (S.vw + r.width)) : clamp((S.vh - r.top) / (S.vh + r.height));
      defiler(o, o.cible ? clamp(o.off + (lp - .5) * .06) : E.smooth(lp) * (o.dev === "p" ? .3 : .85));
    });
  }

  /* ------------------------------------------------------------ échéancier */
  let TL = null;
  function tlUpdate(S) {
    const el = TL || (TL = $(".tl")); if (!el || RM) return;
    const r = el.getBoundingClientRect(); if (r.bottom < 0 || r.top > S.vh) return;
    el.style.setProperty("--tl", clamp((S.vh * .92 - r.top) / (S.vh * .5)).toFixed(3));
  }

  /* ------------------------------------------------------------ aperçu plein écran */
  const MD = {};
  function mdInit() {
    MD.d = $("#modal"); MD.b = $("#mBody"); if (!MD.d) return;
    $$(".modal-tg button").forEach(b => b.addEventListener("click", () => mdDev(b.dataset.dev)));
    $("#mClose").addEventListener("click", () => MD.d.close());
    MD.d.addEventListener("click", e => { if (e.target === MD.d) MD.d.close(); });
    MD.d.addEventListener("close", () => { MD.b.innerHTML = ""; document.documentElement.style.overflow = ""; });
    $("#mPick").addEventListener("click", () => { MD.d.close(); });
  }
  function mdOuvrir(id) {
    const t = T[id]; MD.id = id;
    $("#mPick").href = `${RACINE}soumission/?modele=${encodeURIComponent(id)}`;
    $("#mTitle").textContent = t.metier;
    $("#mType").textContent = `${t.type} · ${fmt(prixTpl(t))}`;
    mdDev("d");
    document.documentElement.style.overflow = "hidden";
    MD.d.showModal();
  }
  function mdDev(v) {
    $$(".modal-tg button").forEach(b => b.classList.toggle("on", b.dataset.dev === v));
    MD.b.classList.toggle("p", v === "p");
    MD.b.innerHTML = `<div class="mwrap">${LMSApercus.rendre(T[MD.id], perso())}</div>`;
    $(".ms", MD.b).style.width = "100%";
    MD.b.scrollTop = 0;
  }

  /* ------------------------------------------------------------ vérification de domaine (RDAP, registres officiels) */
  const DOMS = {
    norm(v) { return (v || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, ""); },
    candidats(v) {
      const n = this.norm(v); if (!n) return [];
      if (/\.[a-z]{2,}$/.test(n)) { const d = n.replace(/[^a-z0-9.-]/g, ""); return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.[a-z]{2,}$/.test(d) ? [d] : []; }
      const mots = n.replace(/[^a-z0-9\s-]/g, " ").split(/[\s-]+/).filter(Boolean);
      if (!mots.length) return [];
      const colle = mots.join(""), tiret = mots.join("-");
      const l = [colle + ".ca", colle + ".com"];
      if (mots.length > 1) l.push(tiret + ".ca");
      if (!colle.includes("gatineau")) l.push(colle + "gatineau.ca");
      return [...new Set(l)].filter(d => d.split(".")[0].length >= 2 && d.split(".")[0].length <= 63);
    },
    url(d) {
      const tld = d.split(".").pop();
      if (tld === "ca") return `https://rdap.ca.fury.ca/rdap/domain/${d}`;
      if (tld === "com" || tld === "net") return `https://rdap.verisign.com/${tld}/v1/domain/${d}`;
      return null;
    },
    cache: {},
    async etat(d) {
      if (this.cache[d]) return this.cache[d];
      let e = "inconnu";
      if (!this.url(d)) return e;
      try {
        const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 7000);
        const r = await fetch(this.url(d), { headers: { Accept: "application/rdap+json" }, signal: ctl.signal });
        clearTimeout(to);
        e = r.status === 404 ? "libre" : r.ok ? "pris" : "inconnu";
      } catch (err) { e = "inconnu"; }
      if (e !== "inconnu") this.cache[d] = e;
      return e;
    },
    async verifier(v, liste, choisi) {
      const ds = this.candidats(v);
      if (!ds.length) { liste.innerHTML = `<li class="dom-vide">Tapez le nom de votre entreprise ou le domaine voulu.</li>`; return; }
      liste.innerHTML = ds.map(d => `<li data-d="${esc(d)}"><span class="dn">${esc(d)}</span><span class="st wait">Vérification…</span></li>`).join("");
      await Promise.all(ds.map(async d => {
        const e = await this.etat(d), li = liste.querySelector(`li[data-d="${CSS.escape(d)}"]`); if (!li) return;
        const txt = { libre: "Disponible", pris: "Déjà pris", inconnu: "À vérifier" }[e];
        li.className = e;
        li.innerHTML = `<span class="dn">${esc(d)}</span><span class="st ${e}">${txt}</span>${e === "libre" ? `<button type="button" class="dom-ok" data-dom="${esc(d)}">${(MEMO.lire("lms-domaine") || "") === d ? "Choisi ✓" : "Choisir"}</button>` : ""}`;
      }));
      liste.onclick = ev => { const b = ev.target.closest("[data-dom]"); if (b) { choisi(b.dataset.dom); $$("[data-dom]").forEach(x => x.textContent = x.dataset.dom === b.dataset.dom ? "Choisi ✓" : "Choisir"); } };
    },
    brancher(form, input, bouton, liste, choisi) {
      if (!input) return;
      const go = () => this.verifier(input.value, liste, choisi);
      (form || bouton).addEventListener(form ? "submit" : "click", e => { e.preventDefault(); go(); });
      input.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); go(); } });
    }
  };

  /* ------------------------------------------------------------ assistant (/soumission/) */
  // Parcours guidé, sans IA : une question à la fois, à gros boutons, dans un panneau qui se lit comme une conversation. Les réponses
  // (métier, ce que le site doit faire, logo, nom de domaine, budget) mènent à UNE offre du catalogue, avec son prix (aujourd'hui, puis
  // par année), une seule offre plus simple et une seule plus complète, puis la soumission à payer en ligne. « J'ai un besoin
  // particulier » et « J'ai déjà un site » recueillent une demande structurée, envoyée à l'étude (prix ferme en 24 h, aucun prix inventé).
  // Brancher l'IA plus tard : chaque question est une entrée de QUESTIONS (id, texte, choix) et tout passe par AS.repondre(id, valeur) ;
  // un modèle de langage n'a qu'à lire QUESTIONS, poser la question en ses mots et appeler AS.repondre avec une valeur de la liste.
  // L'offre, les prix et l'envoi ne changent pas : le serveur recalcule tout (worker/src/stripe.js), jamais les montants du navigateur.
  const CLE = "lms-projet", SCHEMA = 3;           // 3 : assistant guidé, grille 3 (les états du configurateur d'avant sont ignorés)
  const CLE_ENVOI = "lms-envoi";                  // dernier envoi de l'onglet (sessionStorage) : retrouver sa soumission après un retour arrière
  const CLE_REF = "lms-envoi-ref";                // référence de la demande en cours (sessionStorage) : chaque essai renvoie la même, le serveur reconnaît le doublon
  const DELAI_ENVOI = 45000, ATTENTE = [3000, 15000];   // délai d'envoi (serveur qui démarre, réseau cellulaire) ; messages d'attente
  // Empreinte courte du contenu d'une demande (FNV-1a) : même contenu, même référence ; contenu modifié, nouvelle référence.
  const empreinte = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36); };
  const EXI = CAT.existant || { buts: [], plateformes: [] }, EXB = Object.fromEntries(EXI.buts.map(b => [b.id, b]));
  const SM = CAT.sur_mesure || { besoins: [], budgets: [] };
  // Adresse du site actuel : même règle que le serveur (stripe.js › urlExistant). Rend l'adresse normalisée, ou null.
  const exUrl = v => {
    v = String(v || "").trim(); if (!v || v.length > 300 || /\s/.test(v)) return null;
    let u; try { u = new URL(/^https?:\/\//i.test(v) ? v : "https://" + v); } catch (e) { return null; }
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
    return /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(u.hostname) ? u.href : null;
  };
  const exHote = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return ""; } };
  // Fonctions d'un modèle (rendez-vous en ligne, soumission avec calcul, paiements et dépôts) : comprises dans les gammes qui le disent
  // (catalogue : gammes[].comprend ; même règle que le serveur, stripe.js › OPTIONS_DE_GAMME). Jamais de liste recopiée ici.
  const FONCTIONS = ["rdv", "soumission", "paiements"];
  const comprisG = id => { const g = GAM[id]; return g && Array.isArray(g.comprend) ? g.comprend.filter(o => OPT[o]) : []; };
  const OPT_VIS = CAT.options.filter(g => !g.technique).flatMap(g => g.items.map(o => o.id));     // les 6 options montrées au client
  const BOUT = CAT.boutique || { option: "boutique", gamme: "minimaliste" };
  const GAMMES = CAT.gammes.map(g => g.id);
  const RE_SOUM = /^https:\/\/api\.lmsdigital\.ca\/s\/[a-f0-9]{40}$/;
  const RE_REF = /^LMS-\d{6}-[A-Z0-9]{4}$/;
  const RE_COURRIEL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;     // même règle que le serveur
  const RE_DOM = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(ca|com|net)$/;
  const fmtC = c => { const [e, d] = (Math.round(c) / 100).toFixed(2).split("."); return e.replace(/\B(?=(\d{3})+(?!\d))/g, NB) + "," + d + NB + "$"; };
  const pluriel = (n, mot) => `${n}${NB}${mot}${n > 1 ? "s" : ""}`;
  const AR = '<svg class="ar" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
  const CK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const STRIPE = "Paiement sécurisé par Stripe : carte de crédit, Apple Pay ou Google Pay.";
  const CHAMPS = {
    nom: v => v ? "" : "Entrez votre nom.",
    courriel: v => !v ? "Entrez votre courriel : on y envoie votre soumission et vos reçus." : RE_COURRIEL.test(v) ? "" : "Ce courriel semble incomplet. Exemple : julie@entreprise.ca",
    entreprise: v => v ? "" : "Entrez le nom de votre entreprise (ou votre nom, si vous êtes travailleur autonome).",
    telephone: v => { if (!v) return ""; const d = v.replace(/\D/g, ""); return d.length === 10 || (d.length === 11 && d[0] === "1") ? "" : "Ce numéro semble incomplet. Exemple : 819 555-0123"; }
  };
  // Les questions à boutons. choix : [valeur, libellé, précision]. La question « metier » tire ses choix du catalogue (modèles).
  const QUESTIONS = {
    metier: { q: "Quel est votre métier ?", aide: "Chaque métier a son modèle de site, bâti autour de ce qui fait sonner votre téléphone." },
    besoin: { q: "Que doit faire votre site en premier ?", aide: "Une seule réponse : celle qui compte le plus. Vous pourrez ajuster ensuite.",
      choix: [["appels", "Faire sonner le téléphone", "Un bouton d'appel partout, vos services, vos coordonnées."], ["soumissions", "Recevoir des demandes de soumission", "Le client entre ses mesures et voit une fourchette de prix."],
        ["rdv", "Prendre des rendez-vous", "Le client réserve un créneau et reçoit un rappel."], ["vente", "Vendre en ligne", "Catalogue, panier et paiement par carte."]] },
    logo: { q: "Avez-vous déjà un logo ?",
      choix: [["oui", "Oui, j'ai mon logo", "Vous nous l'envoyez avec vos photos."], ["express", "Non : faites-le pour moi", ""], ["plus-tard", "Pas encore, on verra", "Le site peut commencer avec votre nom bien écrit."]] },
    domaine: { q: "Avez-vous déjà un nom de domaine ?", aide: "C'est l'adresse de votre site, comme monentreprise.ca.",
      choix: [["oui", "Oui, j'en ai un", "Il reste à votre nom : on y branche votre site."], ["non", "Non, pas encore", "Un .ca à votre nom est compris dans le forfait annuel."]] },
    budget: { q: "Quel budget pour votre site ?", aide: "Payé une fois. Dites un ordre de grandeur : je vous montre l'offre qui s'en approche le plus." },
    exBut: { q: "Que voulez-vous faire de votre site actuel ?" },
    smBesoins: { q: "De quoi avez-vous besoin ?", aide: "Choisissez tout ce qui s'applique, puis continuez." },
    smDesc: { q: "Décrivez votre besoin en quelques phrases.", aide: "Qui s'en servira, combien de personnes, ce que ça doit faire. Pas besoin de mots techniques." },
    smBudget: { q: "Avez-vous un budget en tête ?", aide: "Ça nous aide à vous proposer la bonne solution. Aucun prix n'est fixé ici." }
  };
  const ST0 = { etape: "metier", branche: "site", metier: null, besoin: null, logo: null, marque: null, domaineA: null, domaine: "", budget: null, gamme: null,
    opts: [], annuel: true, plans: [], region: "QC", existant: { url: "", but: null }, sm: { besoins: [], description: "", budget: null, echeance: "", site: "" }, choixLe: 0 };
  const AS = {
    st: JSON.parse(JSON.stringify(ST0)),
    init() {
      this.el = $("#asQ"); if (!this.el) return;
      this.fil = $("#asFil"); this.finEl = $("#asFin"); this.live = $("#asLive"); this.re = $("#asRe");
      try { const s = JSON.parse(localStorage.getItem(CLE) || "null"); if (s && s.v === CAT.version && s.p === SCHEMA && s.st) this.st = this.valider({ ...JSON.parse(JSON.stringify(ST0)), ...s.st }); } catch (e) { /* stockage indisponible ou illisible */ }
      this.el.addEventListener("click", e => this.clic(e));
      this.el.addEventListener("change", e => this.change(e));
      this.el.addEventListener("submit", e => { e.preventDefault(); this.suite(); });
      this.fil.addEventListener("click", e => { const b = e.target.closest("[data-mod]"); if (b) this.aller(b.dataset.mod, true); });
      this.re.addEventListener("click", () => { this.st = JSON.parse(JSON.stringify(ST0)); this.contact = {}; try { sessionStorage.removeItem(CLE_ENVOI); } catch (e) { /* stockage indisponible */ } this.rouvrir(); this.aller("metier", true); });
      this.contact = {};
      this.entree();
      this.reprendre();
      window.LMSAssistant = { questions: QUESTIONS, etat: () => JSON.parse(JSON.stringify(this.st)), repondre: (id, v) => this.repondre(id, v) };     // prise pour l'IA à venir
    },
    // état relu du stockage : tout ce qui n'est pas connu du catalogue est remis à zéro
    valider(s) {
      const un = (v, L) => (L.includes(v) ? v : null);
      s.branche = un(s.branche, ["site", "marque", "existant", "particulier"]) || "site";
      s.metier = estModele(s.metier) || s.metier === "sur-mesure" ? s.metier : null;
      s.besoin = un(s.besoin, QUESTIONS.besoin.choix.map(c => c[0])); s.logo = un(s.logo, ["oui", "express", "plus-tard", "studio"]);
      s.domaineA = un(s.domaineA, ["oui", "non"]); s.domaine = typeof s.domaine === "string" && RE_DOM.test(s.domaine) ? s.domaine : "";
      s.budget = un(s.budget, [...GAMMES, "conseil"]); s.gamme = un(s.gamme, GAMMES);
      s.opts = [...new Set(Array.isArray(s.opts) ? s.opts : [])].filter(o => OPT_VIS.includes(o));
      s.plans = [...new Set(Array.isArray(s.plans) ? s.plans : [])].filter(p => PL[p] && PL[p].periode !== "annee");
      s.annuel = s.annuel !== false; s.region = s.region === "ON" ? "ON" : "QC";
      if (s.marque) { const d = window.LMSMarque ? LMSMarque.valider(s.marque.design) : null; s.marque = FM[s.marque.forfait] ? { forfait: s.marque.forfait, design: d } : null; }
      const e = s.existant && typeof s.existant === "object" ? s.existant : {}; s.existant = { url: typeof e.url === "string" ? e.url.slice(0, 300) : "", but: EXB[e.but] ? e.but : null };
      const m = s.sm && typeof s.sm === "object" ? s.sm : {}, txt = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
      s.sm = { besoins: [...new Set(Array.isArray(m.besoins) ? m.besoins : [])].filter(b => SM.besoins.some(x => x.id === b)), description: txt(m.description, 1500), budget: SM.budgets.some(b => b.id === m.budget) ? m.budget : null, echeance: txt(m.echeance, 80), site: txt(m.site, 300) };
      s.choixLe = Number.isFinite(s.choixLe) ? s.choixLe : 0;
      if (!this.chemin(s).includes(s.etape)) s.etape = this.chemin(s)[0];
      return s;
    },
    // Arrivée depuis une autre page : ?modele=, ?gamme=, ?marque=, ?forfait=, ?domaine=, ?existant=, ?besoin=particulier, ?nom= (l'adresse est
    // ensuite nettoyée), plus ce que l'onglet a gardé (domaine vérifié sur /mise-en-ligne/, logo du studio de marque). Les réponses que le
    // lien donne sont déjà remplies : l'assistant s'ouvre à la première question qui reste.
    entree() {
      const s = this.st; let q, touche = false;
      try { q = new URLSearchParams(location.search); } catch (e) { q = new URLSearchParams(""); }
      const md = q.get("modele"), nomQ = texteLibre(q.get("nom")); let lienPris = false;
      let autre = false;      // le lien ouvre un autre projet que celui gardé
      const partir = id => { if (s.metier !== id || s.branche !== "site") { autre = !!s.metier; Object.assign(s, { branche: "site", metier: id, besoin: null, budget: null, gamme: null, opts: [] }); } s.choixLe = Date.now(); touche = true; };
      if (md && (estModele(md) || md === "sur-mesure")) { partir(md); if (nomQ && estModele(md)) LIEN.noter(md, nomQ, s.choixLe); else autre = false; }
      else if (md === "marque") { s.branche = "marque"; touche = true; }
      else if (q.get("existant") === null && !q.get("marque") && !q.get("besoin")) {
        // Arrivée par un autre bouton (« Obtenir mon prix » du menu…) : le lien d'aperçu ouvert dans cet onglet gagne s'il est plus
        // récent que le dernier choix du visiteur (un ancien projet gardé ne l'emporte plus).
        const L = LIEN.lire();
        if (L && (!s.metier || L.le > (s.choixLe || 0))) { partir(L.m); s.choixLe = L.le; lienPris = true; }
        else if (!s.metier && s.branche === "site" && !q.toString()) { const mm = MEMO.lire("lms-modele"); if (estModele(mm)) { partir(mm); touche = false; } }
      }
      { const n = nomQ || texteLibre(MEMO.lire("lms-nom")); if (n) this.contact.entreprise = n; }     // nom tapé sur /sites/ ou /marque/, ou venu du lien : repris aux coordonnées
      // lien d'aperçu d'une autre entreprise : le nom de domaine choisi pour la précédente ne suit pas
      if (autre && (nomQ || lienPris)) { s.domaine = ""; s.domaineA = null; if (!q.get("domaine")) MEMO.ecrire("lms-domaine", ""); }
      const ex = q.get("existant"); if (ex !== null && CAT.existant) { s.branche = "existant"; if (EXB[ex]) s.existant.but = ex; touche = true; }
      if (q.get("besoin") === "particulier") { s.branche = "particulier"; touche = true; }
      const g = q.get("gamme"); if (g && GAM[g]) { s.budget = g; s.gamme = null; touche = true; }
      const f = q.get("marque");
      if (f && FM[f]) { s.marque = { forfait: f, design: window.LMSMarque ? LMSMarque.etat() : null }; s.logo = "studio"; if (!s.metier && s.branche === "site" && !md) s.branche = "marque"; touche = true; }
      const pl = q.get("forfait"); if (pl && PL[pl]) { if (PL[pl].periode === "annee") s.annuel = true; else if (!s.plans.includes(pl)) s.plans.push(pl); touche = true; }
      const dm = DOMS.candidats(q.get("domaine") || MEMO.lire("lms-domaine") || "")[0] || "";
      if (RE_DOM.test(dm) && dm !== s.domaine) { s.domaine = dm; s.domaineA = "non"; }
      const mq = MEMO.lire("lms-marque");
      if (mq && s.marque && window.LMSMarque) { try { const d = LMSMarque.valider(JSON.parse(mq)); if (d) s.marque.design = d; } catch (e) { /* illisible : on garde l'ancien */ } }
      // arrivée avec un choix (paramètre ou lien d'aperçu plus récent) : nouveau projet, l'écran de fin d'un envoi précédent ne revient pas
      this.neuf = !!q.toString() || lienPris;
      if (location.search) { try { history.replaceState(history.state, "", location.pathname + location.hash); } catch (e) { /* adresse gardée */ } }
      if (touche) s.etape = this.premiere();
      this.rendre(false);
    },
    /* ---- le parcours */
    chemin(s = this.st) {
      if (s.branche === "particulier") return ["smBesoins", "smDesc", "smBudget", "coords"];
      if (s.branche === "marque") return ["marque", "coords"];
      if (s.branche === "existant") return s.existant.but && s.existant.but !== "refaire" ? ["exBut", "coords"] : ["exBut", "besoin", "logo", "budget", "offre", "coords"];
      return ["metier", "besoin", "logo", "domaine", "budget", "offre", "coords"];
    },
    repondu(e, s = this.st) {
      return { metier: !!s.metier, besoin: !!s.besoin, logo: !!s.logo, domaine: !!s.domaineA, budget: !!s.budget, offre: false, coords: false, marque: false,
        exBut: !!(s.existant.but && exUrl(s.existant.url)), smBesoins: s.sm.besoins.length > 0, smDesc: s.sm.description.trim().length >= 10, smBudget: !!s.sm.budget }[e];
    },
    premiere() { const ch = this.chemin(); return ch.find(e => !this.repondu(e)) || ch[ch.length - 1]; },
    aller(e, focus) { const ch = this.chemin(); this.st.etape = ch.includes(e) ? e : ch[0]; this.rendre(focus !== false); },
    // L'étape suivante : la première qui reste à répondre (une réponse modifiée ramène donc droit à l'offre, sans tout reconfirmer).
    suivante() { const ch = this.chemin(), i = ch.indexOf(this.st.etape); let j = Math.min(ch.length - 1, i + 1); while (j < ch.length - 1 && this.repondu(ch[j])) j++; this.aller(ch[j]); },
    // Une réponse à une question à boutons (aussi la prise pour l'IA à venir : window.LMSAssistant.repondre).
    repondre(id, v) {
      const s = this.st;
      if (id === "metier") {
        if (v === "existant" || v === "particulier" || v === "marque") { s.branche = v; if (v === "marque" && !s.marque) s.marque = { forfait: "kit", design: window.LMSMarque ? LMSMarque.etat() : null }; this.aller(this.chemin()[0]); return; }
        if (!(estModele(v) || v === "sur-mesure")) return;
        if (s.metier !== v) { s.besoin = null; s.budget = null; s.gamme = null; }
        s.branche = "site"; s.metier = v; s.choixLe = Date.now();
      } else if (id === "besoin") { if (!QUESTIONS.besoin.choix.some(c => c[0] === v)) return; s.besoin = v; s.gamme = null; }
      else if (id === "logo") {
        if (!["oui", "express", "plus-tard", "studio"].includes(v)) return; s.logo = v;
        if (v === "express") s.marque = { forfait: "logo", design: s.marque ? s.marque.design : null };
        else if (v !== "studio") s.marque = null;
      } else if (id === "domaine") { if (!["oui", "non"].includes(v)) return; s.domaineA = v; }
      else if (id === "budget") { if (![...GAMMES, "conseil"].includes(v)) return; s.budget = v; s.gamme = null; }
      else if (id === "smBudget") { if (!SM.budgets.some(b => b.id === v)) return; s.sm.budget = v; }
      else return;
      this.suivante();
    },
    /* ---- l'offre : mêmes règles que le serveur (stripe.js) */
    modele(s = this.st) { return estModele(s.metier) ? T[s.metier] : null; },
    vente(s = this.st) { const t = this.modele(s); return s.besoin === "vente" || !!(t && t.inclus.includes(BOUT.option)); },
    // Les fonctions voulues : celles du modèle, celle du besoin, celles ajoutées à la main. « Faire sonner le téléphone » dit que le site
    // n'a rien d'autre à faire : les fonctions du modèle ne sont alors plus demandées (le client peut les rajouter dans « Ajuster mon offre »).
    demandees(s = this.st) {
      const t = this.modele(s), W = new Set(t && s.besoin !== "appels" ? t.inclus.filter(o => FONCTIONS.includes(o)) : []);
      if (s.besoin === "soumissions") W.add("soumission"); if (s.besoin === "rdv") W.add("rdv");
      return W;
    },
    voulues(s = this.st) {
      const W = this.demandees(s);
      s.opts.filter(o => FONCTIONS.includes(o)).forEach(o => W.add(o));
      return W;
    },
    gammeMin(s = this.st) { return this.vente(s) ? BOUT.gamme : "essentiel"; },
    // Les gammes à proposer : jamais une gamme qui, avec les fonctions demandées payées à part, coûte autant ou plus qu'une gamme
    // au-dessus qui les comprend (le client paierait plus pour moins).
    gammesUtiles(s = this.st) {
      const m = this.gammeMin(s), L = CAT.gammes.filter(g => RANG[g.id] >= RANG[m]), b = L.map(g => this.panier(g.id, s).base);
      return L.filter((g, i) => !b.slice(i + 1).some(x => x <= b[i])).map(g => g.id);
    },
    utile(g, s = this.st) { const U = this.gammesUtiles(s); return U.includes(g) ? g : U.find(u => RANG[u] >= RANG[g]) || U[U.length - 1]; },
    // une fonction voulue demande au moins le Minimaliste, jamais moins que la gamme du modèle (Haut de gamme : design-luxe)
    gammeConseil(s = this.st) { const t = this.modele(s), m = this.gammeMin(s), b = t ? t.gamme : s.metier === "sur-mesure" ? "minimaliste" : "essentiel";
      const c = this.voulues(s).size && RANG[b] < RANG.minimaliste ? "minimaliste" : b; return RANG[c] < RANG[m] ? m : c; },
    gamme(s = this.st) {
      if (s.gamme && RANG[s.gamme] >= RANG[this.gammeMin(s)]) return this.utile(s.gamme, s);
      const b = s.budget && s.budget !== "conseil" ? s.budget : this.gammeConseil(s), m = this.gammeMin(s);
      return this.utile(RANG[b] < RANG[m] ? m : b, s);
    },
    // Le panier d'une gamme : options payées, options comprises gardées ou non, niveau de mise en ligne, lignes et montants (en cents, comme
    // la soumission du serveur : dépôt = moitié de chaque ligne, solde = l'autre moitié, chaque facture avec ses taxes ligne par ligne).
    panier(gid = this.gamme(), s = this.st) {
      const g = GAM[gid], comp = comprisG(gid), W = this.voulues(s), vente = this.vente(s), refaire = s.branche === "existant";
      const payees = [...(vente ? [BOUT.option] : []), ...[...W].filter(o => !comp.includes(o)), ...s.opts.filter(o => !comp.includes(o) && !W.has(o))];
      const gardees = comp.filter(o => !FONCTIONS.includes(o) || W.has(o)), retirees = comp.filter(o => !gardees.includes(o));
      const vend = vente || W.has("paiements"), mel = s.annuel ? (vend && MEL.boutique ? "boutique" : "legale") : null;
      const lignes = [[`Site ${g.nom}`, g.prix], ...payees.map(o => [OPT[o].nom, OPT[o].prix])];
      if (s.marque && FM[s.marque.forfait]) lignes.push([`Marque : ${FM[s.marque.forfait].nom}`, FM[s.marque.forfait].prix]);
      return { g, payees, gardees, retirees, mel, refaire, ...this.montants(lignes, true, s), plans: s.plans.filter(p => PL[p] && (s.annuel || !PL[p].exige_annuel)), annuel: s.annuel ? PL.annuel.prix : 0 };
    },
    montants(lignes, site, s = this.st) {
      const taux = (CAT.taxes && CAT.taxes[s.region]) || CAT.taxes.QC, taxer = cs => taux.reduce((t, [, p]) => t + cs.reduce((a, c) => a + Math.round(c * p / 100), 0), 0);
      const cs = lignes.map(l => Math.round(l[1] * 100)), parts = site ? cs.map(c => Math.round(c / 2)) : cs, soldes = site ? cs.map((c, i) => c - parts[i]) : [];
      const premierC = parts.reduce((a, b) => a + b, 0) + taxer(parts), resteC = soldes.reduce((a, b) => a + b, 0) + taxer(soldes), base = lignes.reduce((a, l) => a + l[1], 0);
      return { lignes, base, premierC, resteC, totalC: premierC + resteC, txC: premierC + resteC - Math.round(base * 100) };
    },
    /* ---- rendu */
    annoncer(m) { this.live.textContent = ""; setTimeout(() => { this.live.textContent = m; }, 60); },
    sauver() { try { localStorage.setItem(CLE, JSON.stringify({ v: CAT.version, p: SCHEMA, st: this.st })); } catch (e) { /* stockage indisponible */ } },
    resume(e) {
      const s = this.st, c = (id, v) => (QUESTIONS[id].choix.find(x => x[0] === v) || [])[1];
      if (e === "metier") return estModele(s.metier) ? T[s.metier].metier : "Autre métier";
      if (e === "besoin") return c("besoin", s.besoin);
      if (e === "logo") return s.logo === "studio" && s.marque ? `Mon logo du studio (${FM[s.marque.forfait].nom})` : s.logo === "express" ? "Logo express" : c("logo", s.logo);
      if (e === "domaine") return s.domaineA === "oui" ? (s.domaine || "J'ai mon nom de domaine") : (s.domaine ? `Je veux ${s.domaine}` : "Pas encore de nom de domaine");
      if (e === "budget") return s.budget === "conseil" ? "Conseillez-moi" : `Autour de ${fmt(GAM[s.budget].prix)}`;
      if (e === "exBut") return `${exHote(exUrl(s.existant.url) || "") || "Mon site"} : ${EXB[s.existant.but].nom.toLowerCase()}`;
      if (e === "smBesoins") return s.sm.besoins.map(b => SM.besoins.find(x => x.id === b).nom).join(", ");
      if (e === "smDesc") return s.sm.description.trim().slice(0, 90) + (s.sm.description.trim().length > 90 ? "…" : "");
      if (e === "smBudget") return SM.budgets.find(b => b.id === s.sm.budget).nom;
      if (e === "offre") { const p = this.panier(); return `${this.vente() ? "Boutique en ligne" : "Site " + p.g.nom} · ${fmt(p.base)}`; }
      if (e === "marque") return s.marque ? FM[s.marque.forfait].nom : "";
      return "";
    },
    rendre(focus) {
      const s = this.st, ch = this.chemin(), i = Math.max(0, ch.indexOf(s.etape));
      s.etape = ch[i];
      // le fil : la question posée et la réponse donnée, pour chaque étape déjà passée ; « Modifier » y ramène
      this.fil.innerHTML = ch.slice(0, i).filter(e => this.repondu(e) || e === "offre" || e === "marque").map(e => `<li><p class="as-b as-b-l">${esc((QUESTIONS[e] || {}).q || (e === "offre" ? "Voici ce que je vous propose." : "Votre logo."))}</p>`
        + `<p class="as-b as-b-v"><span>${esc(this.resume(e))}</span><button type="button" data-mod="${e}">Modifier<span class="sr"> : ${esc((QUESTIONS[e] || {}).q || "l'offre")}</span></button></p></li>`).join("");
      this.re.hidden = i === 0 && s.branche === "site" && !s.metier;
      this.el.innerHTML = this["v_" + s.etape]();
      this.sauver();
      const h = $("h2", this.el);
      if (focus && h) { h.focus({ preventScroll: true }); const r = this.el.getBoundingClientRect(), off = desk() ? 96 : 16; if (r.top < off || r.top > innerHeight * .6) scrollTo({ top: Math.max(0, scrollY + r.top - off), behavior: "auto" }); this.annoncer(h.textContent); }
    },
    tete(e, intro) { const Q = QUESTIONS[e] || {}; return `${intro ? `<p class="as-b as-b-l">${intro}</p>` : ""}<h2 tabindex="-1">${esc(Q.q || "")}</h2>${Q.aide ? `<p class="as-aide">${esc(Q.aide)}</p>` : ""}`; },
    bouton(id, v, nom, txt, on, rec) { return `<button type="button" class="as-c${rec ? " as-c-rec" : ""}" data-q="${id}" data-v="${esc(v)}" aria-pressed="${!!on}">${esc(nom)}${txt ? `<small>${esc(txt)}</small>` : ""}</button>`; },
    v_metier() {
      const s = this.st, vus = new Set(), L = [];
      CAT.templates.forEach(t => { const k = t.vedette ? "Boutique en ligne" : t.metier; if (vus.has(k)) return; vus.add(k); L.push([t.id, k]); });
      return this.tete("metier", this.fil.children.length ? "" : "Bonjour ! Quelques questions, et je vous propose une seule offre, avec son prix.")
        + `<div class="as-ch as-ch-3">${L.map(([id, n]) => this.bouton("metier", id, n, "", s.metier === id || (T[s.metier] && T[s.metier].vedette && T[id].vedette))).join("")}${this.bouton("metier", "sur-mesure", "Autre métier", "", s.metier === "sur-mesure")}</div>`
        + `<p class="as-autres"><button type="button" data-q="metier" data-v="existant">${esc(EXI.titre || "J'ai déjà un site")}</button><button type="button" data-q="metier" data-v="particulier">${esc(SM.titre || "J'ai un besoin particulier")}</button><button type="button" data-q="metier" data-v="marque">Je veux seulement un logo</button></p>`;
    },
    v_besoin() {
      const s = this.st, t = this.modele(), rec = t ? (t.inclus.includes(BOUT.option) ? "vente" : t.inclus.includes("rdv") ? "rdv" : t.inclus.includes("soumission") ? "soumissions" : "appels") : null;
      return this.tete("besoin") + `<div class="as-ch as-ch-2">${QUESTIONS.besoin.choix.map(([v, n, x]) => this.bouton("besoin", v, n, x, s.besoin === v, rec === v && !s.besoin)).join("")}</div>`;
    },
    v_logo() {
      const s = this.st, d = s.marque && s.marque.design && window.LMSMarque ? s.marque.design : null;
      const studio = d ? `<div class="as-logo">${LMSMarque.logo(d, "clair", { slogan: false })}<p>Le logo que vous avez créé dans le studio de marque.</p></div>` : "";
      const choix = QUESTIONS.logo.choix.map(([v, n, x]) => this.bouton("logo", v, n, v === "express" ? `Logo express : 3 propositions, 2 séries de corrections. ${fmt(FM.logo.prix)}.` : x, s.logo === v)).join("");
      return this.tete("logo") + studio + `<div class="as-ch as-ch-3">${d ? this.bouton("logo", "studio", "Oui : celui du studio", `${FM[s.marque.forfait].nom}. ${fmt(FM[s.marque.forfait].prix)}.`, s.logo === "studio") : ""}${choix}</div>`
        + `<p class="as-autres"><a href="${RACINE}marque/">Créer mon logo gratuitement dans le studio de marque</a></p>`;
    },
    v_domaine() {
      const s = this.st;
      return this.tete("domaine") + `<label class="as-champ"><span>Nom de domaine <i>(facultatif)</i></span><input name="domaine" value="${esc(s.domaine)}" placeholder="Ex. : toituresgagnon.ca" autocomplete="off" spellcheck="false" autocapitalize="off" maxlength="70" inputmode="url"></label>`
        + `<div class="as-ch as-ch-2">${QUESTIONS.domaine.choix.map(([v, n, x]) => this.bouton("domaine", v, n, x, s.domaineA === v)).join("")}</div>`;
    },
    v_budget() {
      const s = this.st, U = this.gammesUtiles(), c = this.utile(this.gammeConseil());
      const L = CAT.gammes.filter(g => U.includes(g.id)).map(g => this.bouton("budget", g.id, `Autour de ${fmt(this.panier(g.id).base)}`, g.pour, s.budget === g.id, g.id === c && !s.budget));
      return this.tete("budget") + `<div class="as-ch as-ch-3">${L.join("")}</div><p class="as-autres"><button type="button" data-q="budget" data-v="conseil">Je ne sais pas : conseillez-moi</button></p>`;
    },
    v_offre() {
      const s = this.st, gid = this.gamme(), p = this.panier(gid), t = this.modele(), vente = this.vente(), i = GAMMES.indexOf(gid);
      const titre = vente ? `Boutique en ligne${gid !== BOUT.gamme ? " · " + p.g.nom : ""}` : `Site ${p.g.nom}`;
      const pts = [...(p.g.base || p.g.inclus).slice(0, 3), ...p.gardees.map(o => `${OPT[o].nom} : compris`), ...(vente ? [OPT[BOUT.option].desc] : []),
        ...p.payees.filter(o => o !== BOUT.option).map(o => `${OPT[o].nom} (${fmt(OPT[o].prix)})`), ...(p.refaire ? ["Reprise des textes et des photos de votre site actuel : comprise"] : []),
        ...(s.marque ? [`${FM[s.marque.forfait].nom} (${fmt(FM[s.marque.forfait].prix)})`] : []), `${p.g.delai} · ${pluriel(p.g.corrections, "série")} de corrections`];
      const alt = (g, sens) => { const q = this.panier(g.id); return `<button type="button" data-g="${g.id}"><span><b>${sens < 0 ? "Plus simple" : "Plus complet"} : ${esc(vente ? "Boutique · " + g.nom : "Site " + g.nom)}</b>${esc(g.inclus[0])}</span><em>${fmt(q.base)}</em></button>`; };
      const U = this.gammesUtiles(), bas = CAT.gammes[i - 1] && U.includes(CAT.gammes[i - 1].id) ? alt(CAT.gammes[i - 1], -1) : "", haut = CAT.gammes[i + 1] ? alt(CAT.gammes[i + 1], 1) : "";
      const comp = comprisG(gid), W = this.voulues(), D = this.demandees();
      // verrouillée : comprise d'office dans la gamme (rédaction, version anglaise), ou demandée par une réponse plus haut (elle s'enlève en changeant la réponse)
      const opt = o => { const c = comp.includes(o), on = c ? (!FONCTIONS.includes(o) || W.has(o)) : (s.opts.includes(o) || W.has(o)), verrou = (c && !FONCTIONS.includes(o)) || D.has(o);
        return `<label class="as-opt"><input type="checkbox" data-o="${o}"${on ? " checked" : ""}${verrou ? " disabled" : ""}><span>${esc(OPT[o].nom)}<small>${esc(D.has(o) ? "Demandé dans vos réponses : pour l'enlever, changez « Que doit faire votre site en premier ? »." : OPT[o].desc)}</small></span><b>${c ? "Compris" : fmt(OPT[o].prix)}</b></label>`; };
      // Référencement local (exige_annuel) : il publie dans le site ; sans forfait annuel, le site n'est pas chez nous (fichiers remis) : pas offert
      const plan = id => { const non = !s.annuel && PL[id].exige_annuel;
        return `<label class="as-opt"><input type="checkbox" data-p="${id}"${s.plans.includes(id) && !non ? " checked" : ""}${non ? " disabled" : ""}><span>${esc(PL[id].nom)}<small>${esc(non ? PL[id].sans_annuel || "Offert avec le forfait annuel seulement." : PL[id].texte + " Sans engagement.")}</small></span><b>${fmt(PL[id].prix)}/mois</b></label>`; };
      const mens = p.plans.reduce((a, id) => a + PL[id].prix, 0);
      return `<p class="as-b as-b-l">Voici ce que je vous propose${t ? ` pour ${esc(t.metier.toLowerCase())}` : ""}.</p><h2 tabindex="-1">Votre offre</h2>
<div class="as-offre" id="asOffre"><h3>${esc(titre)}</h3><p class="as-offre-p">${esc(p.g.pour)}</p>
  <ul>${pts.map(x => `<li>${CK}<span>${esc(x)}</span></li>`).join("")}</ul>
  <div class="as-prix">
    <div class="as-auj"><span>Aujourd'hui : dépôt de 50${NB}%<small>taxes incluses</small></span><b id="asDepot">${fmtC(p.premierC)}</b></div>
    <div><span>Solde, quand le site vous plaît<small>taxes incluses, avant la mise en ligne</small></span><b>${fmtC(p.resteC)}</b></div>
    <div><span>Prix du site, payé une fois<small>avant taxes</small></span><b id="asTotal">${fmt(p.base)}</b></div>
    ${p.annuel ? `<div><span>Ensuite, chaque année<small>forfait annuel, à partir de la mise en ligne, avant taxes</small></span><b id="asAn">${fmt(p.annuel)}/an</b></div>` : ""}
    ${mens ? `<div><span>Et chaque mois<small>${esc(p.plans.map(id => PL[id].nom).join(", "))}, avant taxes</small></span><b>${fmt(mens)}/mois</b></div>` : ""}
  </div></div>
<label class="as-annuel"><input type="checkbox" id="asAnnuel"${s.annuel ? " checked" : ""}><span><b>${esc(PL.annuel.nom)} · ${fmt(PL.annuel.prix)} par année</b><span>${esc(PL.annuel.inclus.join(" · "))}. La facture arrive une fois par année par courriel.</span></span></label>
${s.annuel ? "" : `<p class="as-sans" role="status">${esc(PL.annuel.sans)}</p>`}
<div class="as-suite"><button type="submit" class="btn btn-big">Continuer avec cette offre${AR}</button></div>
${bas || haut ? `<div class="as-alt" aria-label="Autres offres">${bas}${haut}</div>` : ""}
<details class="as-plus"${s.opts.length || s.plans.length ? " open" : ""}><summary>Ajuster mon offre<small>Options et forfaits mensuels, facultatifs</small></summary><div class="as-plus-c">${OPT_VIS.map(opt).join("")}${Object.keys(PL).filter(id => PL[id].periode !== "annee").map(plan).join("")}</div></details>
<label class="as-champ"><span>Province de l'entreprise <i>(pour les taxes)</i></span><select name="region"><option value="QC"${s.region === "QC" ? " selected" : ""}>Québec</option><option value="ON"${s.region === "ON" ? " selected" : ""}>Ontario</option></select></label>`;
    },
    v_marque() {
      const s = this.st, d = s.marque && s.marque.design && window.LMSMarque ? s.marque.design : null;
      if (!d) return `<p class="as-b as-b-l">Votre logo se crée d'abord à l'écran, gratuitement.</p><h2 tabindex="-1">Créez votre logo dans le studio</h2><p class="as-aide">Tapez le nom de votre entreprise : douze propositions s'affichent. Quand l'une vous plaît, choisissez un forfait : il vous ramène ici, avec votre logo.</p><div class="as-suite"><a class="btn btn-big" href="${RACINE}marque/">Ouvrir le studio de marque${AR}</a></div>`;
      const f = FM[s.marque.forfait];
      return `<p class="as-b as-b-l">Votre logo du studio de marque.</p><h2 tabindex="-1">Votre marque</h2><div class="as-logo">${LMSMarque.logo(d, "clair", { slogan: false })}<p><b>${esc(d.nom)}</b><br><a href="${RACINE}marque/">Le modifier dans le studio</a></p></div>
<div class="as-ch as-ch-3">${CAT.createur_marque.forfaits.map(x => `<button type="button" class="as-c" data-fm="${x.id}" aria-pressed="${x.id === f.id}">${esc(x.nom)} · ${fmt(x.prix)}<small>${esc(x.texte)} ${esc(x.delai)}.</small></button>`).join("")}</div>
<div class="as-suite"><button type="submit" class="btn btn-big">Continuer avec ${esc(f.nom)} · ${fmt(f.prix)}${AR}</button></div>`;
    },
    v_exBut() {
      const s = this.st;
      return `<p class="as-b as-b-l">On peut le refaire, plus moderne, ou regarder ce qu'on peut reprendre tel quel.</p><h2 tabindex="-1">${esc(QUESTIONS.exBut.q)}</h2>
<label class="as-champ"><span>Adresse de votre site *</span><input type="url" name="ex_url" value="${esc(s.existant.url)}" inputmode="url" autocomplete="url" spellcheck="false" autocapitalize="off" maxlength="300" placeholder="monentreprise.ca" aria-describedby="asErr"></label>
<div class="as-ch as-ch-3">${EXI.buts.map(b => `<button type="button" class="as-c" data-exb="${b.id}" aria-pressed="${s.existant.but === b.id}">${esc(b.nom)}<small>${esc(b.texte)}</small></button>`).join("")}</div><p class="as-err" id="asErr" role="alert"></p>`;
    },
    v_smBesoins() {
      const s = this.st;
      return this.tete("smBesoins", esc(SM.texte || "")) + `<div class="as-ch as-ch-2">${SM.besoins.map(b => `<button type="button" class="as-c" data-smb="${b.id}" aria-pressed="${s.sm.besoins.includes(b.id)}">${esc(b.nom)}<small>${esc(b.texte)}</small></button>`).join("")}</div>
<p class="as-err" id="asErr" role="alert"></p><div class="as-suite"><button type="submit" class="btn btn-big">Continuer${AR}</button></div>`;
    },
    v_smDesc() {
      const s = this.st;
      return this.tete("smDesc") + `<label class="as-champ"><span>Votre besoin *</span><textarea name="sm_description" maxlength="1500" rows="5" aria-describedby="asErr" placeholder="Ex. : mes 40 clients doivent voir leurs factures et leurs contrats, et mes 3 employés notent leurs passages.">${esc(s.sm.description)}</textarea></label>
<div class="as-champs"><label class="as-champ"><span>Pour quand ? <i>(facultatif)</i></span><input name="sm_echeance" maxlength="80" value="${esc(s.sm.echeance)}" placeholder="Ex. : avant le printemps"></label>
<label class="as-champ"><span>Votre site actuel <i>(facultatif)</i></span><input name="sm_site" maxlength="300" value="${esc(s.sm.site)}" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="monentreprise.ca"></label></div>
<p class="as-err" id="asErr" role="alert"></p><div class="as-suite"><button type="submit" class="btn btn-big">Continuer${AR}</button></div>`;
    },
    v_smBudget() { const s = this.st; return this.tete("smBudget") + `<div class="as-ch as-ch-2">${SM.budgets.map(b => this.bouton("smBudget", b.id, b.nom, "", s.sm.budget === b.id)).join("")}</div>`; },
    v_coords() {
      const s = this.st, c = this.contact || {}, etude = this.etude();
      const champ = (n, lib, attrs, fac) => `<label class="as-champ"><span>${lib}${fac ? " <i>(facultatif)</i>" : " *"}</span><input name="${n}" value="${esc(c[n] || "")}" ${attrs} aria-describedby="asE-${n}"><small class="cfg-fe" id="asE-${n}"></small></label>`;
      let bouton, rass;
      if (etude) { bouton = "Envoyer ma demande"; rass = [`Vous recevez un prix ferme d'ici ${esc(SM.delai || "24 h")}, par courriel.`, "Rien à payer avant d'avoir lu et accepté votre soumission."]; }
      else if (s.branche === "marque") { const m = this.montants([[FM[s.marque.forfait].nom, FM[s.marque.forfait].prix]], false); bouton = `Voir ma soumission · ${fmtC(m.totalC)}`; rass = ["Votre soumission s'affiche tout de suite ; vous payez en ligne.", STRIPE]; }
      else { const p = this.panier(); bouton = `Voir ma soumission · dépôt de ${fmtC(p.premierC)}`; rass = ["Votre soumission s'affiche tout de suite, valide 30 jours. Rien n'est payé avant que vous l'acceptiez.", `Le solde (${fmtC(p.resteC)}) seulement quand votre site vous plaît.${p.annuel ? ` Le forfait annuel (${fmt(p.annuel)} par année) commence à la mise en ligne.` : ""}`, STRIPE]; }
      return `<p class="as-b as-b-l">${etude ? "C'est noté. Il me reste à savoir à qui répondre." : "Dernière étape : où envoyer votre soumission ?"}</p><h2 tabindex="-1">Vos coordonnées</h2>
<div class="as-champs">${champ("nom", "Votre nom", 'required maxlength="120" autocomplete="name"')}${champ("courriel", "Courriel", 'type="email" required maxlength="160" autocomplete="email" inputmode="email" spellcheck="false" autocapitalize="off"')}
${champ("entreprise", "Nom de l'entreprise", 'required maxlength="160" autocomplete="organization"')}${champ("telephone", "Téléphone", 'type="tel" maxlength="40" autocomplete="tel" inputmode="tel"', true)}</div>
<label class="as-champ"><span>Un mot à ajouter ? <i>(facultatif)</i></span><textarea name="message" maxlength="2000" rows="3">${esc(c.message || "")}</textarea></label>
<label class="hp" aria-hidden="true">Ne pas remplir<input name="site_web" tabindex="-1" autocomplete="off"></label>
<p class="as-err" id="asErr" role="alert"></p>
<div class="as-suite"><button type="submit" class="btn btn-big" id="asEnvoyer">${bouton}${AR}</button></div>
<ul class="as-rass">${rass.map(x => `<li>${x}</li>`).join("")}</ul>
<p class="as-aide">Vos renseignements servent à préparer votre soumission et à vous répondre. Voir la <a href="${RACINE}confidentialite.html">politique de confidentialité</a>.</p>`;
    },
    etude(s = this.st) { return s.branche === "particulier" || (s.branche === "existant" && s.existant.but !== "refaire"); },
    /* ---- gestes */
    lireChamps() {
      const f = this.el, s = this.st, v = n => (f.elements[n] ? f.elements[n].value : null);
      if (v("domaine") !== null) { const d = DOMS.candidats(v("domaine"))[0] || ""; s.domaine = RE_DOM.test(d) ? d : ""; MEMO.ecrire("lms-domaine", s.domaine); }     // effacé ici : il ne revient pas d'une autre page
      if (v("region") !== null) s.region = v("region") === "ON" ? "ON" : "QC";
      if (v("ex_url") !== null) s.existant.url = v("ex_url").trim();
      if (v("sm_description") !== null) { s.sm.description = v("sm_description"); s.sm.echeance = v("sm_echeance") || ""; s.sm.site = v("sm_site") || ""; }
      for (const n of ["nom", "courriel", "entreprise", "telephone", "message"]) if (v(n) !== null) this.contact[n] = v(n).trim();
    },
    erreur(m, champ) { const e = $("#asErr", this.el); if (e) e.textContent = m || ""; if (champ) { champ.classList.add("bad"); champ.setAttribute("aria-invalid", "true"); champ.focus(); } },
    clic(e) {
      const s = this.st, x = e.target;
      const b = x.closest("[data-q]"); if (b) { this.lireChamps(); this.repondre(b.dataset.q, b.dataset.v); return; }
      const g = x.closest("[data-g]"); if (g && GAM[g.dataset.g]) { this.lireChamps(); s.gamme = g.dataset.g; this.rendre(true); this.annoncer(`Offre changée : ${this.resume("offre")}.`); return; }
      const fm = x.closest("[data-fm]"); if (fm && FM[fm.dataset.fm]) { s.marque = { forfait: fm.dataset.fm, design: s.marque ? s.marque.design : null }; this.rendre(false); const n = $(`[data-fm="${fm.dataset.fm}"]`, this.el); if (n) n.focus(); return; }
      const xb = x.closest("[data-exb]");
      if (xb && EXB[xb.dataset.exb]) {
        this.lireChamps(); const i = this.el.elements.ex_url;
        if (!exUrl(s.existant.url)) { this.erreur(s.existant.url ? "Cette adresse semble incomplète. Exemple : monentreprise.ca" : "Entrez l'adresse de votre site actuel. Exemple : monentreprise.ca", i); return; }
        s.existant.but = xb.dataset.exb; this.suivante(); return;
      }
      const sb = x.closest("[data-smb]");
      if (sb) { const id = sb.dataset.smb, L = s.sm.besoins, k = L.indexOf(id); k < 0 ? L.push(id) : L.splice(k, 1); sb.setAttribute("aria-pressed", String(k < 0)); this.erreur(""); this.sauver(); }
    },
    change(e) {
      const s = this.st, x = e.target;
      if (x.id === "asAnnuel") { s.annuel = x.checked; this.rendre(false); const n = $("#asAnnuel"); if (n) n.focus(); this.annoncer(s.annuel ? `Forfait annuel ajouté : ${fmt(PL.annuel.prix)} par année.` : PL.annuel.sans); return; }
      if (x.dataset.o || x.dataset.p || x.name === "region") {
        this.lireChamps();
        if (x.dataset.o) { const o = x.dataset.o, k = s.opts.indexOf(o); if (x.checked && k < 0) s.opts.push(o); if (!x.checked && k >= 0) s.opts.splice(k, 1); }
        if (x.dataset.p) { const p = x.dataset.p, k = s.plans.indexOf(p); if (x.checked && k < 0) s.plans.push(p); if (!x.checked && k >= 0) s.plans.splice(k, 1); }
        const cle = x.dataset.o ? `[data-o="${x.dataset.o}"]` : x.dataset.p ? `[data-p="${x.dataset.p}"]` : '[name="region"]';
        this.rendre(false); const d = $(".as-plus", this.el); if (d && cle !== '[name="region"]') d.open = true; const n = $(cle, this.el); if (n) n.focus();
        const p = this.panier(); this.annoncer(`Prix du site : ${fmt(p.base)}. Dépôt aujourd'hui : ${fmtC(p.premierC)}.`);
      }
    },
    // bouton principal de l'écran (ou touche Entrée)
    suite() {
      const s = this.st, e = s.etape; this.lireChamps();
      if (e === "smBesoins") { if (!s.sm.besoins.length) { this.erreur("Choisissez au moins un besoin, ou « Autre chose »."); return; } return this.suivante(); }
      if (e === "smDesc") { if (s.sm.description.trim().length < 10) { this.erreur("Décrivez votre besoin en une phrase ou deux : c'est ce qui nous permet de vous donner un prix.", this.el.elements.sm_description); return; } return this.suivante(); }
      if (e === "offre" || e === "marque") return this.suivante();
      if (e === "coords") return this.valide() && this.envoyer();
    },
    valide() {
      let premier = null;
      for (const n of Object.keys(CHAMPS)) {
        const i = this.el.elements[n], m = CHAMPS[n]((this.contact[n] || "").trim()), z = $("#asE-" + n, this.el);
        i.classList.toggle("bad", !!m); if (m) i.setAttribute("aria-invalid", "true"); else i.removeAttribute("aria-invalid"); if (z) z.textContent = m;
        if (m && !premier) premier = i;
      }
      if (premier) { $("#asErr", this.el).textContent = "Vérifiez les champs marqués en rouge."; premier.focus(); return false; }
      $("#asErr", this.el).textContent = ""; return true;
    },
    // Référence de la demande : créée au premier essai, gardée pour tous les essais du même contenu (et après un rechargement,
    // en sessionStorage) : le serveur reconnaît alors le doublon (même référence, même appareil, 30 minutes) et renvoie la même réponse.
    refEnvoi(donnees) {
      const sig = empreinte(JSON.stringify(donnees));
      let x = this.refCourante;
      if (!x) try { x = JSON.parse(sessionStorage.getItem(CLE_REF) || "null"); } catch (e) { x = null; }
      if (!x || x.sig !== sig || !RE_REF.test(x.ref || "") || typeof x.date !== "string" || !(Date.now() - x.t < 864e5)) {
        const ici = new Date();
        x = { sig, t: Date.now(), date: ici.toISOString(), ref: "LMS-" + ici.toISOString().slice(2, 10).replace(/-/g, "") + "-" + Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, "X") };
      }
      this.refCourante = x;
      try { sessionStorage.setItem(CLE_REF, JSON.stringify(x)); } catch (e) { /* stockage indisponible : gardée en mémoire pour l'onglet */ }
      return x;
    },
    // La demande telle que le serveur l'attend (worker/src/index.js › valider, stripe.js › lignesProjet). grille : 3.
    demande() {
      const s = this.st, c = this.contact, t = this.modele(), tel = c.telephone || "";
      const rep = { branche: s.branche, metier: s.metier, besoin: s.besoin, logo: s.logo, domaine: s.domaineA, budget: s.budget };      // les réponses, telles quelles (pour LMS, et l'IA à venir)
      let projet, depart, k = null, kind;
      if (s.branche === "particulier") {
        const noms = s.sm.besoins.map(b => SM.besoins.find(x => x.id === b).nom);
        depart = `Besoin particulier : ${noms.join(", ")}`; kind = "particulier";
        projet = { depart: "particulier", gamme: null, options: s.sm.besoins.filter(b => OPT[b]), mise_en_ligne: null, forfaits_mensuels: [], marque: null,
          sur_mesure: { besoins: s.sm.besoins, description: s.sm.description.trim(), budget: s.sm.budget, echeance: s.sm.echeance.trim() || null, site_actuel: exUrl(s.sm.site) } };
      } else if (s.branche === "marque") {
        const f = FM[s.marque.forfait]; k = this.montants([[`Marque : ${f.nom}`, f.prix]], false); depart = "Seulement ma marque"; kind = f.id === "kit" ? "kit" : "marque";
        projet = { depart: "marque", gamme: null, options: [], mise_en_ligne: null, forfaits_mensuels: [], marque: s.marque };
      } else if (this.etude()) {
        const b = EXB[s.existant.but]; depart = `${EXI.titre} : ${b.nom} · étude`; kind = "existant";
        projet = { depart: "existant", existant: { url: exUrl(s.existant.url), but: s.existant.but, plateforme: null, voie: null }, gamme: null, options: [], mise_en_ligne: null, forfaits_mensuels: [], marque: null };
      } else {
        const p = this.panier(); k = p; kind = "site";
        depart = s.branche === "existant" ? `${EXI.titre} : ${EXB.refaire ? EXB.refaire.nom : "le refaire"}` : t ? `${t.metier} : ${t.type}` : "Autre métier";
        projet = { depart: s.branche === "existant" ? "existant" : s.metier, ...(s.branche === "existant" ? { existant: { url: exUrl(s.existant.url), but: "refaire", plateforme: null, voie: null } } : {}),
          gamme: p.g.id, options: p.payees, inclus_retires: p.retirees, mise_en_ligne: p.mel, domaine: s.domaine || null, domaine_existant: s.domaineA === "oui",
          forfaits_mensuels: [...(s.annuel ? ["annuel"] : []), ...p.plans], marque: s.marque };
      }
      const exu = projet.existant ? projet.existant.url : null;
      const message = [c.message || "", exu ? `Site actuel : ${exu}` : "", tel ? `Téléphone : ${tel}` : ""].filter(Boolean).join("\n\n");
      const mens = k && k.plans ? k.plans.reduce((a, id) => a + PL[id].prix, 0) : 0;
      const donnees = { entreprise: c.entreprise || "", nom: c.nom || "", contact: c.courriel || "", telephone: tel, site_web: (this.el.elements.site_web || {}).value || "", metier: depart, message,
        options: (projet.options || []).map(o => (OPT[o] ? OPT[o].nom : o)).join(", "),
        projet: { ref: "", grille: 3, version: CAT.version, date: "", ...projet, assistant: rep, region: s.region, ...(/^[A-HJ-NP-Z2-9]{8}$/.test((window.LMSMemo && window.LMSMemo.lire("lms-parrain")) || "") ? { parrain: window.LMSMemo.lire("lms-parrain") } : {}), telephone: tel || null,
          totaux: k ? { avant_taxes: k.base, taxes: k.txC / 100, total: k.totalC / 100, mensuel: mens, annuel: k.annuel || 0 } : { avant_taxes: 0, mensuel: 0 } } };
      return { donnees, depart, k, kind, exu };
    },
    attente(m) { const e = $("#asErr", this.el); if (!e) return; e.classList.toggle("info", !!m); e.setAttribute("role", m ? "status" : "alert"); e.textContent = m || ""; },
    async envoyer() {
      if (this.envoi) return;                     // jamais deux envois à la fois (double clic, bouton « Réessayer »)
      const s = this.st, c = this.contact, { donnees, depart, k, kind, exu } = this.demande();
      const re = this.refEnvoi(donnees), code = re.ref;
      donnees.projet.ref = code; donnees.projet.date = re.date;
      const p = donnees.projet, g = p.gamme ? GAM[p.gamme] : null, fm = s.marque ? FM[s.marque.forfait] : null;
      const texte = [`Demande ${code}`, "", `Entreprise : ${c.entreprise}`, `Nom : ${c.nom}`, `Courriel : ${c.courriel}`, c.telephone ? `Téléphone : ${c.telephone}` : "", `Province de l'entreprise : ${s.region === "ON" ? "Ontario" : "Québec"}`, "",
        `Point de départ : ${depart}`, exu ? `Site actuel : ${exu}` : "", g ? `Gamme : ${g.nom} (${fmt(g.prix)})` : "", g ? `Options : ${p.options.map(o => OPT[o].nom).join(", ") || "aucune"}` : "",
        g && k.gardees.length ? `Compris dans la gamme : ${k.gardees.map(o => OPT[o].nom).join(", ")}` : "", g ? `Forfait annuel : ${s.annuel ? fmt(PL.annuel.prix) + " par année" : "non (fichiers remis, pas de mise en ligne)"}` : "",
        g && k.plans.length ? `Forfaits mensuels : ${k.plans.map(id => PL[id].nom).join(", ")}` : "", g ? `Nom de domaine : ${s.domaine || (s.domaineA === "oui" ? "déjà à moi" : "à choisir")}` : "",
        fm ? `Marque : ${fm.nom} (${fmt(fm.prix)})` : "", p.sur_mesure ? `Besoin : ${p.sur_mesure.description}` : "", `Message : ${c.message || "-"}`, "", k ? `Total avant taxes : ${fmt(k.base)}` : "Prix : sur étude, en 24 h"].filter(x => x !== "").join("\n");
      const r = { envoye: false, lien: "", etude: false, erreur: "", ref: code, kind, premierC: k ? k.premierC : 0, resteC: k ? k.resteC : 0, delai: g ? g.delai : fm ? fm.delai : "", corr: g ? g.corrections : 0,
        hote: exu ? exHote(exu) : "", prop: fm && fm.propositions ? fm.propositions : 0, annuel: k && k.annuel ? k.annuel : 0 };
      if (CONFIG.endpoint) {
        const btn = $("#asEnvoyer", this.el), lib = btn ? btn.innerHTML : "";
        this.envoi = true; if (btn) { btn.disabled = true; btn.setAttribute("aria-busy", "true"); btn.textContent = "Envoi en cours…"; }
        // Un serveur qui démarre peut prendre plusieurs secondes : on rassure, on attend jusqu'à 45 s.
        const minuteries = [setTimeout(() => this.attente("Envoi en cours… votre soumission arrive."), ATTENTE[0]),
          setTimeout(() => this.attente("Envoi en cours… votre soumission arrive. C'est un peu plus long que d'habitude : gardez cette page ouverte."), ATTENTE[1])];
        const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), DELAI_ENVOI);
        try {
          const rep = await fetch(CONFIG.endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(donnees), signal: ctl.signal });
          const j = await rep.json().catch(() => ({}));
          if (rep.ok && j && j.ok !== false) {
            r.envoye = true;
            if (typeof j.ref === "string" && RE_REF.test(j.ref)) r.ref = j.ref;
            r.etude = j.etude === true;
            // seul un lien de soumission de notre serveur est suivi (même règle que pour le kit)
            if (!r.etude && typeof j.soumission === "string" && RE_SOUM.test(j.soumission)) r.lien = j.soumission;
          } else if (j && typeof j.erreur === "string") r.erreur = j.erreur.slice(0, 160);
        } catch (e) { r.envoye = false; }
        finally { clearTimeout(to); minuteries.forEach(clearTimeout); }
        this.attente(""); this.envoi = false; if (btn) { btn.disabled = false; btn.removeAttribute("aria-busy"); btn.innerHTML = lib; }
      }
      // Échec : jamais d'ouverture automatique du courriel ; l'écran de fin offre « Réessayer l'envoi » (même référence) et un lien courriel.
      const mailto = `mailto:${CONFIG.courriel}?subject=${encodeURIComponent(`Demande ${code} · ${c.entreprise}`)}&body=${encodeURIComponent(texte)}`;
      if (r.envoye) { try { sessionStorage.setItem(CLE_ENVOI, JSON.stringify({ ...r, t: Date.now() })); } catch (e) { /* stockage indisponible */ } }
      this.fin(r, { prenom: (c.nom || "").split(/\s+/)[0], courriel: c.courriel, texte, mailto });
    },
    // retour arrière depuis la soumission (même onglet) : on retrouve l'écran de fin et son lien
    reprendre() {
      if (this.neuf) { try { sessionStorage.removeItem(CLE_ENVOI); } catch (e) { /* stockage indisponible */ } return; }
      try {
        const r = JSON.parse(sessionStorage.getItem(CLE_ENVOI) || "null");
        if (r && r.envoye && Date.now() - r.t < 864e5 && RE_REF.test(r.ref || "") && (!r.lien || RE_SOUM.test(r.lien)) && ["site", "kit", "marque", "existant", "particulier"].includes(r.kind)) this.fin(r, {}, true);
      } catch (e) { /* stockage indisponible ou illisible */ }
    },
    fin(r, c = {}, repris = false) {
      const done = this.finEl;
      const merci = c.prenom ? `Merci, ${esc(c.prenom)} !` : "Merci !";
      const a = c.courriel ? ` à <b>${esc(c.courriel)}</b>` : "";
      const P = n => Number.isFinite(n) ? fmtC(n) : "";
      const corr = r.corr ? `, avec ${pluriel(r.corr, "série")} de corrections` : "";
      const etapes = L => `<h4 class="done-h">La suite</h4><ol class="done-steps">${L.map(([b, x], i) => `<li${i === 0 ? ' class="on"' : ""}><span class="ds-n" aria-hidden="true">${i + 1}</span><div><b>${b}</b><span>${x}</span></div></li>`).join("")}</ol>`;
      let kicker, titre, intro, cta = "", note = "", suite = "";
      if (!r.envoye) {
        kicker = `Envoi à terminer · <span class="nw">${esc(r.ref)}</span>`; titre = `Presque fini${c.prenom ? ", " + esc(c.prenom) : ""}.`;
        intro = `L'envoi n'a pas pu se terminer${r.erreur ? ` : ${esc(r.erreur)}` : " (connexion lente ou interrompue)"}. Vos réponses sont gardées : réessayez l'envoi. Votre demande garde le même numéro, elle ne sera pas reçue en double. Vous pouvez aussi nous l'envoyer par courriel ; on vous répond en moins de 24 h.`;
        cta = `<button type="button" class="btn btn-big" id="asRetry">Réessayer l'envoi${AR}</button>${c.mailto ? `<a class="btn btn-o" href="${esc(c.mailto)}">Envoyer par courriel</a>` : ""}`;
      } else if (r.etude && r.kind === "existant") {
        kicker = `Demande reçue · <span class="nw">${esc(r.ref)}</span>`; titre = `${merci} On regarde votre site.`;
        intro = `On examine ${r.hote ? `<b>${esc(r.hote)}</b>` : "votre site actuel"} : comment il est fait, ce qu'on peut reprendre et la meilleure façon d'avancer. Votre soumission arrive d'ici 24 h${a}, avec le prix exact. Aucun paiement avant que vous l'ayez acceptée.`;
        suite = etapes([["On regarde votre site", "D'ici 24 h, on vous dit ce qui est possible et à quel prix."], ["Vous recevez votre soumission", "Par courriel, avec un seul lien. Si elle vous convient, vous payez en ligne."], ["On s'occupe du reste", "Votre site actuel reste en ligne jusqu'au changement."]]);
      } else if (r.etude) {
        kicker = `Demande reçue · <span class="nw">${esc(r.ref)}</span>`; titre = `${merci} On étudie votre besoin.`;
        intro = `On regarde ce qu'il faut bâtir pour vous. Votre soumission arrive d'ici 24 h${a}, avec un prix ferme. Aucun paiement avant que vous l'ayez acceptée.`;
        suite = etapes([["On étudie votre besoin", "D'ici 24 h, on confirme ce qu'il faut et le prix exact."], ["Vous recevez votre soumission", "Par courriel. Si elle vous convient, vous payez le dépôt de 50 % en ligne."], ["On bâtit, vous approuvez", "On vous écrit à chaque étape ; le solde se paie quand le résultat vous plaît."]]);
      } else if (r.lien && r.kind === "kit") {
        kicker = `Trousse prête · <span class="nw">${esc(r.ref)}</span>`; titre = `${merci} Votre Trousse de marque est prête.`;
        intro = `Acceptez la soumission, payez en ligne (${P(r.premierC)} taxes incluses) et téléchargez vos fichiers tout de suite.`;
        cta = `<a class="btn btn-big" href="${esc(r.lien)}">Payer et télécharger ma trousse${AR}</a>`; note = `${STRIPE} Vous recevez aussi votre soumission par courriel.`;
        suite = etapes([["Vérifier", "Relisez votre soumission : la trousse, les taxes et le total."], ["Accepter", "L'adresse de votre entreprise (pour la facture), puis « J'accepte » : nos conditions de service s'appliquent."], ["Payer", `${P(r.premierC)} taxes incluses, sur la page sécurisée de Stripe.`], ["Télécharger", esc(FM.kit.inclus.join(" · ")) + "."]]);
      } else if (r.lien && r.kind === "marque") {
        kicker = `Soumission prête · <span class="nw">${esc(r.ref)}</span>`; titre = `${merci} Votre soumission est prête.`;
        intro = `Elle reprend exactement votre commande : ${P(r.premierC)} taxes incluses, payable en ligne.`;
        cta = `<a class="btn btn-big" href="${esc(r.lien)}">Voir ma soumission et payer${AR}</a>`; note = `${STRIPE} Vous recevez aussi votre soumission par courriel ; elle reste valide 30 jours.`;
        suite = etapes([["Vérifier", "Relisez votre soumission : chaque ligne, les taxes et le total."], ["Accepter", "L'adresse de votre entreprise (pour la facture), puis « J'accepte » : nos conditions de service s'appliquent."], ["Payer", `${P(r.premierC)} taxes incluses, sur la page sécurisée de Stripe.`], ["Questionnaire de marque", `5 minutes, juste après le paiement. Puis ${r.prop ? r.prop + " propositions" : "vos propositions"} en ${esc(r.delai)}, à partir de votre création, et vos corrections. Vous approuvez : vos fichiers arrivent par un lien de téléchargement privé.`]]);
      } else if (r.lien) {
        kicker = `Soumission prête · <span class="nw">${esc(r.ref)}</span>`; titre = `${merci} Votre soumission est prête.`;
        intro = `Elle reprend exactement votre offre. Pour commencer, payez le dépôt de 50 % : <b>${P(r.premierC)}</b> taxes incluses. Le solde, seulement quand votre site vous plaît.`;
        cta = `<a class="btn btn-big" href="${esc(r.lien)}">Voir ma soumission et payer le dépôt${AR}</a>`; note = `${STRIPE} Vous recevez aussi votre soumission par courriel ; elle reste valide 30 jours.`;
        suite = etapes([["Vérifier", "Relisez votre soumission : chaque ligne, les taxes et le dépôt."], ["Accepter", "L'adresse de votre entreprise (pour la facture), puis « J'accepte » : nos conditions de service s'appliquent."], ["Payer le dépôt", `${P(r.premierC)} taxes incluses, sur la page sécurisée de Stripe.`], ["Questionnaire", `Vos textes, vos services et vos photos. Puis l'aperçu de votre site en ${esc(r.delai)}${corr}.`]])
          + `<p class="done-apres">Ensuite, vous payez le solde (${P(r.resteC)}) seulement quand vous approuvez votre site${r.annuel ? `, et on le met en ligne à votre nom : le forfait annuel (${fmt(r.annuel)} par année, avant taxes) commence ce jour-là.` : " ; sans forfait annuel, on vous remet ses fichiers."}</p>`;
      } else {
        kicker = `Demande reçue · <span class="nw">${esc(r.ref)}</span>`; titre = merci;
        intro = `Votre demande est bien reçue. On vous envoie votre soumission${a}, en général en moins de 48 h. Vous pourrez alors la payer en ligne.`;
        suite = r.kind === "site"
          ? etapes([["Recevez votre soumission", "Par courriel, avec le prix exact."], ["Payez le dépôt de 50 %", STRIPE], ["Envoyez vos textes et photos", `Puis recevez l'aperçu de votre site${r.delai ? `, prêt en ${esc(r.delai)}` : ""}.`], ["Approuvez et mettez en ligne", "Vous payez le solde seulement quand le site vous plaît."]])
          : etapes([["Recevez votre soumission", "Par courriel, avec le prix exact."], ["Payez votre commande", STRIPE], ["Recevez vos fichiers", r.kind === "kit" ? "À télécharger tout de suite après le paiement." : `${esc(r.delai)}, à partir de votre création.`]]);
      }
      const sec = [r.lien ? '<button type="button" class="btn btn-o" id="asCopyLien">Copier le lien</button>' : "", c.texte ? '<button type="button" class="btn btn-o" id="asCopy">Copier le résumé</button>' : "", '<button type="button" class="btn btn-o" id="asEdit">Modifier ma demande</button>'].join("");
      this.el.hidden = true; this.fil.hidden = true; this.re.hidden = true;
      done.hidden = false;
      done.innerHTML = `<span class="kicker">${kicker}</span><h3>${titre}</h3><p class="done-intro">${intro}</p>
        ${cta ? `<div class="ctas done-cta">${cta}</div>` : ""}${note ? `<p class="done-note">${note}</p>` : ""}
        ${suite}<div class="ctas ctas-2">${sec}</div>`;
      const copier = (id, val, ok) => { const b = $("#" + id); b && b.addEventListener("click", () => { navigator.clipboard && navigator.clipboard.writeText(val).then(() => { b.textContent = ok; }, () => {}); }); };
      copier("asCopyLien", r.lien, "Lien copié"); copier("asCopy", c.texte || "", "Résumé copié");
      const ret = $("#asRetry"); if (ret) ret.addEventListener("click", () => { if (this.envoi || ret.disabled) return; ret.disabled = true; this.rouvrir(); this.envoyer(); });
      $("#asEdit").addEventListener("click", () => { try { sessionStorage.removeItem(CLE_ENVOI); } catch (e) { /* stockage indisponible */ } this.rouvrir(); this.aller("coords", true); });
      if (!repris) {
        const rt = done.getBoundingClientRect(), off = desk() ? 96 : 16;
        if (rt.top < off || rt.top > innerHeight * .5) scrollTo({ top: Math.max(0, scrollY + rt.top - off), behavior: "auto" });
        done.focus({ preventScroll: true });
      }
    },
    rouvrir() { this.finEl.hidden = true; this.el.hidden = false; this.fil.hidden = false; }
  };

  /* ------------------------------------------------------------ liens d'action */
  function actions() {
    document.addEventListener("click", e => {
      const v = e.target.closest("[data-voir]"); if (v) { e.preventDefault(); mdOuvrir(v.dataset.voir); return; }
      // un forfait choisi ailleurs mène à l'assistant, avec le domaine vérifié sur cette page
      const ml = e.target.closest('a[href*="soumission/"]'), d = MEMO.lire("lms-domaine");
      if (ml && d && !/[?&]domaine=/.test(ml.href) && $("#domForm")) ml.href += (ml.href.includes("?") ? "&" : "?") + "domaine=" + encodeURIComponent(d);
    });
    DOMS.brancher($("#domForm"), $("#domIn"), $("#domBtn"), $("#domR"), d => { MEMO.ecrire("lms-domaine", d); });
    const pi = $("#persoNom");
    if (pi) { let to; pi.addEventListener("input", () => { clearTimeout(to); to = setTimeout(() => personnaliser(pi.value), 280); }); }
    // lien de prospection : gardé dans l'onglet comme un nom tapé (et la ville, le modèle) pour la suite du parcours.
    // Autre entreprise que la dernière de l'onglet : le domaine vérifié pour l'autre (s'il ne va pas avec ce nom) est oublié.
    if (PROSPECT.nom && PROSPECT.nom !== texteLibre(MEMO.lire("lms-nom"))) { const dm = MEMO.lire("lms-domaine"); if (dm && !DOMS.candidats(PROSPECT.nom).includes(dm)) MEMO.ecrire("lms-domaine", ""); }
    // nouveau lien d'aperçu (ailleurs que sur /soumission/, qui note le sien) : son modèle l'emporte sur un projet plus ancien
    if (PROSPECT.modele && !AS.el) LIEN.noter(PROSPECT.modele, PROSPECT.nom);
    if (PROSPECT.nom) MEMO.ecrire("lms-nom", PROSPECT.nom);
    if (PROSPECT.ville) MEMO.ecrire("lms-ville", PROSPECT.ville);
    if (PROSPECT.modele) MEMO.ecrire("lms-modele", PROSPECT.modele);
    VILLE = texteLibre(MEMO.lire("lms-ville"));
    const n0 = texteLibre(MEMO.lire("lms-nom"));                        // nom tapé sur une autre page
    if (n0 || VILLE) { if (pi && n0) pi.value = n0; personnaliser(n0); }
    bandeau();
  }

  /* ------------------------------------------------------------ /sites/ (ou /boutique/ pour une boutique) ouvert par un lien de prospection */
  // Bandeau en haut de la page : « Voici à quoi pourrait ressembler le site de <Nom> », « Obtenir mon prix pour <Nom> » (/soumission/
  // avec ce modèle et ce nom) et, si le modèle est connu, l'aperçu en grand. Le nom n'entre que par des nœuds de texte : aucune balise possible.
  function bandeau() {
    const pg = document.documentElement.classList;
    if (!PROSPECT.nom || !(pg.contains("pg-sites") || pg.contains("pg-boutique"))) return;
    const main = $("#main"); if (!main) return;
    const el = (tag, cls, txt) => { const x = document.createElement(tag); if (cls) x.className = cls; if (txt) x.textContent = txt; return x; };
    const q = new URLSearchParams();
    if (PROSPECT.modele) q.set("modele", PROSPECT.modele);
    q.set("nom", PROSPECT.nom);
    if (PROSPECT.ville) q.set("ville", PROSPECT.ville);
    const b = el("aside", "pr-band"); b.id = "apercuPour"; b.setAttribute("aria-label", "Aperçu personnalisé");
    const w = el("div", "wrap pr-in"), t = el("p", "pr-t");
    t.append(el("span", "pr-eb", "Aperçu préparé pour vous"), "Voici à quoi pourrait ressembler le site de ", el("b", "pr-nom", PROSPECT.nom));
    const ctas = el("div", "pr-ctas"), a = el("a", "btn pr-cta");
    a.href = `${RACINE}soumission/?${q}`;
    a.append(el("span", "", `Obtenir mon prix pour ${PROSPECT.nom}`));
    a.insertAdjacentHTML("beforeend", AR);                               // flèche : balisage fixe, sans le nom
    ctas.append(a);
    if (PROSPECT.modele) { const v = el("button", "btn btn-o pr-voir", "Voir le site en grand"); v.type = "button"; v.dataset.voir = PROSPECT.modele; ctas.append(v); }
    w.append(t, ctas); b.append(w); main.prepend(b);
  }

  /* ------------------------------------------------------------ mise en page */
  let lt, LW = innerWidth;
  // Hauteur de référence sur cellulaire : la grande hauteur (barre d'adresse repliée, 100lvh), constante pendant le défilement.
  const sonde = document.createElement("div");
  sonde.setAttribute("aria-hidden", "true");
  sonde.style.cssText = "position:absolute;left:0;top:0;width:1px;height:100vh;height:100lvh;visibility:hidden;pointer-events:none";
  const hautCell = () => Math.max(innerHeight, sonde.offsetHeight || 0);
  function layout() {
    S.vh = desk() ? innerHeight : hautCell(); S.vw = LW = innerWidth;
    heroLayout(); mqLayout(); shLayout(); spLayout();
    TOUS.forEach(ajuster);
    shLayout(); heroLayout();
  }
  const relayout = () => { clearTimeout(lt); lt = setTimeout(layout, 140); };
  // Safari iOS (et Chrome Android) replie et déplie sa barre d'adresse pendant le défilement : « resize » arrive avec
  // seulement la hauteur changée, et aussi à l'ouverture du clavier. Sur cellulaire, rien dans la mise en page n'en dépend :
  // on ne recalcule pas toute la page en plein défilement (une trentaine d'aperçus mesurés) et la hauteur de référence
  // ne bouge pas (sinon le contenu des aperçus visibles sautait à chaque repli de la barre).
  function auResize() {
    if (innerWidth === LW && !desk()) { S.vh = Math.max(S.vh, innerHeight); return; }
    relayout();
  }

  function rideau() {
    // plus de rideau : le texte s'affiche tout de suite (LCP) ; les animations d'entrée sont gardées
    requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.add("ready")));
    heroMonterSuivants();
  }

  function init() {
    mfInit(); apparitions(); entete(); heroInit(); shInit(); spInit(); mdInit(); AS.init(); actions();
    document.body.appendChild(sonde);
    layout();
    UPD.push(heroUpdate, mqUpdate, mfUpdate, shUpdate, spUpdate, tlUpdate);
    requestAnimationFrame(loop);
    addEventListener("resize", auResize);
    mqDesk.addEventListener("change", relayout);
    if (document.fonts) document.fonts.ready.then(relayout);
    if ("ResizeObserver" in window) { let h = 0; new ResizeObserver(() => { const nh = document.body.offsetHeight; if (Math.abs(nh - h) > 40) { h = nh; relayout(); } }).observe(document.body); }
    addEventListener("load", relayout);
    rideau();
  }
  init();
})();
