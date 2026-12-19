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
  // Fin des prix de lancement (heure du Québec) : prix réguliers partout, même si la page en cache date d'avant.
  try {
    const qc = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    if (!CAT.solde.termine && qc > CAT.solde.fin) {
      const r = o => { if (typeof o.regulier === "number") o.prix = o.regulier; if (typeof o.mensuel_regulier === "number") o.mensuel = o.mensuel_regulier; };
      CAT.gammes.forEach(r); CAT.options.forEach(g => g.items.forEach(r)); CAT.forfaits.forEach(r);
      CAT.createur_marque.forfaits.forEach(r); CAT.mise_en_ligne.forfaits.forEach(r); CAT.solde.termine = true;
    }
  } catch (e) { /* Intl indisponible : on garde le catalogue tel quel */ }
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
  const prixTpl = t => GAM[t.gamme].prix + t.inclus.reduce((a, o) => a + OPT[o].prix, 0);
  const regTpl = t => GAM[t.gamme].regulier + t.inclus.reduce((a, o) => a + OPT[o].regulier, 0);
  // rabais arrondi vers le bas (comme tools/build.py › pct) : la pastille ne promet jamais plus que le vrai rabais (55,7 % → 55 %)
  const pct = (p, r) => r ? Math.floor((1 - p / r) * 100 + 1e-9) : 0;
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
  // Dernier lien d'aperçu ouvert dans l'onglet (lms-lien : modèle, nom, heure). Le configurateur compare cette heure à celle du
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
    $("#mPick").addEventListener("click", e => { if (!CF.form) { MD.d.close(); return; } e.preventDefault(); MD.d.close(); CF.choisir(MD.id, true); });
  }
  function mdOuvrir(id) {
    const t = T[id]; MD.id = id;
    $("#mPick").href = `${RACINE}soumission/?modele=${encodeURIComponent(id)}`;
    $("#mTitle").textContent = t.metier;
    $("#mType").textContent = `${t.type} · dès ${fmt(prixTpl(t))} au lieu de ${fmt(regTpl(t))}`;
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
        li.innerHTML = `<span class="dn">${esc(d)}</span><span class="st ${e}">${txt}</span>${e === "libre" ? `<button type="button" class="dom-ok" data-dom="${esc(d)}">${CF.st.domaine === d ? "Choisi ✓" : "Choisir"}</button>` : ""}`;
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

  /* ------------------------------------------------------------ configurateur */
  // Parcours guidé : étapes numérotées selon le point de départ, un choix recommandé à chaque étape,
  // total toujours visible (barre collante sur cellulaire), puis la soumission à payer en ligne.
  const LIKES = ["Couleurs", "Mise en page", "Animations", "Photos", "Textes", "Simplicité", "Boutique", "Réservation"];
  const CLE = "lms-projet", SCHEMA = 2;           // 2 : aucun forfait mensuel coché d'avance (les anciens états sont ignorés)
  const CLE_ENVOI = "lms-envoi";                  // dernier envoi de l'onglet (sessionStorage) : retrouver sa soumission après un retour arrière
  const CLE_REF = "lms-envoi-ref";                // référence de la demande en cours (sessionStorage) : chaque essai renvoie la même, le serveur reconnaît le doublon
  const DELAI_ENVOI = 45000, ATTENTE = [3000, 15000];   // délai d'envoi (serveur qui démarre, réseau cellulaire) ; messages d'attente
  // Empreinte courte du contenu d'une demande (FNV-1a) : même contenu, même référence ; contenu modifié, nouvelle référence.
  const empreinte = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36); };
  const ORDRE = ["depart", "existant", "reco", "refs", "design", "mel", "coords"];
  const NOMS = { depart: "Point de départ", existant: "Votre site actuel", reco: "Notre recommandation", refs: "Vos références", design: "Design et options", mel: "Mise en ligne", coords: "Coordonnées" };
  // « J'ai déjà un site » : buts et plateformes du catalogue ; les prix viennent des articles existants (Migration, mise en ligne, forfaits).
  const EXI = CAT.existant || { buts: [], plateformes: [] };
  const EXB = Object.fromEntries(EXI.buts.map(b => [b.id, b])), EXP = Object.fromEntries(EXI.plateformes.map(x => [x.id, x]));
  const EX0 = { url: "", but: null, plateforme: null, voie: null, plansFaits: false, vu: false };   // vu : recommandation affichée
  // Adresse du site actuel : même règle que le serveur (stripe.js › urlExistant). Rend l'adresse normalisée, ou null.
  const exUrl = v => {
    v = String(v || "").trim(); if (!v || v.length > 300 || /\s/.test(v)) return null;
    let u; try { u = new URL(/^https?:\/\//i.test(v) ? v : "https://" + v); } catch (e) { return null; }
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
    return /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(u.hostname) ? u.href : null;
  };
  const exHote = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return ""; } };
  // Compris dans la gamme Haut de gamme : jamais facturés (même règle que le serveur : stripe.js › OPTIONS_DE_GAMME). Cochés d'avance,
  // le client peut les retirer (site en français seulement, textes fournis par lui) : le total ne change pas, la production le sait
  // (projet.inclus_retires). Note affichée quand il en retire un : catalogue gammes[].sans_inclus.
  const INCL_GAMME = { haut: ["redaction", "anglais"] };
  // Option avancée comprise au choix (décision de Simon du 18 déc. 2026) : rendez-vous en ligne ou modèle 3D de base ; le portail
  // reste en option. La première est choisie d'avance (st.avancee, envoyée au serveur : projet.avancee). Même liste que
  // stripe.js › AVANCEE_DE_GAMME. Elle se comporte comme les autres comprises : 0 $, retirable.
  const AVANCEE_GAMME = { haut: ["rdv", "modele3d"] };
  const INCL_TOUS = [...new Set([...Object.values(INCL_GAMME).flat(), ...Object.values(AVANCEE_GAMME).flat()])];
  const avanceesG = st => (AVANCEE_GAMME[st.gamme] || []).filter(o => OPT[o]);
  const avanceeG = st => { const L = avanceesG(st); return L.length ? (L.includes(st.avancee) ? st.avancee : L[0]) : null; };
  const inclG = st => [...(INCL_GAMME[st.gamme] || []).filter(o => OPT[o]), ...(avanceeG(st) ? [avanceeG(st)] : [])];
  const sansInclus = (g, o) => (GAM[g] && GAM[g].sans_inclus && GAM[g].sans_inclus[o]) || "On ne fera pas cette partie : le total ne change pas.";
  // Description d'une option comprise dans la gamme (catalogue gammes[].desc_inclus, ex. la Rédaction couvre toutes les pages) ; sinon celle de l'option.
  const descInclus = (g, o) => (GAM[g] && GAM[g].desc_inclus && GAM[g].desc_inclus[o.id]) || o.desc;
  // Options sans lesquelles un modèle n'a plus de sens (catalogue : templates[].requises, ex. la Boutique de la boutique de dropshipping) :
  // toujours dans le projet, verrouillées, raison affichée, facturées. Même règle que le serveur (stripe.js › optionsEffectives).
  const requises = t => (t && t.requises ? Object.keys(t.requises).filter(o => OPT[o]) : []);
  // Vente en ligne (Boutique ou Paiements) : la mise en ligne boutique est nécessaire (conditions de vente, retours, taxes, paiement branché) ;
  // sans vente en ligne, elle n'a rien à brancher : la légale. Même règle que le serveur (stripe.js › miseEnLigneCoherente).
  const VENTE = ["boutique", "paiements"];
  const vend = st => st.opts.some(o => VENTE.includes(o));
  const RE_SOUM = /^https:\/\/api\.lmsdigital\.ca\/s\/[a-f0-9]{40}$/;
  const RE_REF = /^LMS-\d{6}-[A-Z0-9]{4}$/;
  const RE_COURRIEL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;     // même règle que le serveur
  const fmtC = c => { const [e, d] = (Math.round(c) / 100).toFixed(2).split("."); return e.replace(/\B(?=(\d{3})+(?!\d))/g, NB) + "," + d + NB + "$"; };
  const pluriel = (n, mot) => `${n}${NB}${mot}${n > 1 ? "s" : ""}`;
  const prom = o => !CAT.solde.termine && o.regulier > o.prix;     // prix régulier à venir seulement pendant le lancement
  // Prix régulier : un prix FUTUR (l'entreprise est nouvelle : aucun prix régulier encore pratiqué), en vigueur le lendemain de
  // solde.fin. Jamais barré ; toujours annoncé avec sa date, et seulement là où la phrase entière tient (cartes du configurateur,
  // résumé). Listes d'options et de forfaits : prix de lancement seul. Même texte que tools/build.py › reg_ligne.
  // Loi sur la concurrence, art. 74.01(2) à (4) ; LPC, art. 225.
  const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
  const REG_DEBUT = (() => { const d = new Date(CAT.solde.fin + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 1); const j = d.getUTCDate(); return `${j === 1 ? "1er" : j}${NB}${MOIS[d.getUTCMonth()]}${NB}${d.getUTCFullYear()}`; })();   // ne se coupe pas
  const REG_LIBELLE = `Prix régulier à partir du ${REG_DEBUT}`;
  const regLigne = (r, suf = "") => `<small class="px-r">${REG_LIBELLE}${NB}:${NB}${fmt(r)}${suf}</small>`;
  const AR = '<svg class="ar" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
  const STRIPE = "Paiement sécurisé par Stripe : carte de crédit, Apple Pay ou Google Pay.";
  const CHAMPS = {
    nom: v => v ? "" : "Entrez votre nom.",
    courriel: v => !v ? "Entrez votre courriel : on y envoie votre soumission et vos reçus." : RE_COURRIEL.test(v) ? "" : "Ce courriel semble incomplet. Exemple : julie@entreprise.ca",
    entreprise: v => v ? "" : "Entrez le nom de votre entreprise (ou votre nom, si vous êtes travailleur autonome).",
    telephone: v => { if (!v) return ""; const d = v.replace(/\D/g, ""); return d.length === 10 || (d.length === 11 && d[0] === "1") ? "" : "Ce numéro semble incomplet. Exemple : 819 555-0123"; },
    ex_url: v => !v ? "Entrez l'adresse de votre site actuel. Exemple : monentreprise.ca" : exUrl(v) ? "" : "Cette adresse semble incomplète. Exemple : monentreprise.ca"
  };
  const CF = {
    // inclRetires : options comprises dans la gamme (INCL_GAMME) que le client a retirées pendant qu'il était à cette gamme ;
    // gardé quand il change de gamme (de retour au Haut de gamme, elles restent retirées), jusqu'à ce qu'il les recoche.
    st: { step: "depart", depart: null, gamme: "essentiel", opts: [], inclRetires: [], avancee: null, plans: [], likes: [], marque: null, mel: "legale", domaine: "", region: "QC", fil: "tous", existant: { ...EX0 } },
    plus: null,             // « Voir toutes les options » : ouvert ou fermé par le visiteur (null = selon les choix)
    init() {
      this.form = $("#cfgForm"); if (!this.form) return;
      this.sum = $("#cfgSum"); this.err = $("#cfgErr"); this.next = $("#cfgNext"); this.prev = $("#cfgPrev"); this.mini = $("#cfgMini"); this.live = $("#cfgLive");
      try { const s = JSON.parse(localStorage.getItem(CLE) || "null"); if (s && s.v === CAT.version && s.p === SCHEMA && s.st) this.st = this.valider({ ...this.st, ...s.st }); } catch (e) { /* stockage indisponible ou illisible */ }
      const tag = (p, r) => `<em>dès ${fmt(p)}</em>${prom({ prix: p, regulier: r }) ? regLigne(r) : ""}`;
      $("#cfgFilters").innerHTML = [["tous", "Tous"], ...CAT.categories.map(c => [c.id, c.nom])].map(([id, n]) => `<button type="button" data-f="${id}" aria-pressed="${id === "tous"}" class="${id === "tous" ? "on" : ""}">${esc(n)}</button>`).join("");
      $("#cfgTpls").innerHTML = CAT.templates.map(t => `<button type="button" class="tc" data-id="${t.id}" data-cat="${t.categorie}" aria-pressed="false"><img src="${U(t.apercu.photos[0], 480)}" alt="" loading="lazy" decoding="async">${prom({ prix: prixTpl(t), regulier: regTpl(t) }) ? `<span class="tc-off">−${pct(prixTpl(t), regTpl(t))} %</span>` : ""}<span class="tc-i"><b>${esc(t.metier)}</b><span>${esc(t.type)}</span><small>${esc(t.accroche)}</small>${tag(prixTpl(t), regTpl(t))}</span></button>`).join("")
        + `<button type="button" class="tc" data-id="sur-mesure" data-cat="tous" aria-pressed="false"><span class="tc-v">Sur mesure</span><span class="tc-i"><b>Sur mesure</b><span>À partir de vos références</span><small>Collez jusqu'à 3 sites que vous aimez, on dessine le vôtre.</small>${tag(GAM.minimaliste.prix, GAM.minimaliste.regulier)}</span></button>`
        + `<button type="button" class="tc" data-id="marque" data-cat="tous" aria-pressed="false"><span class="tc-v acc">Ma marque</span><span class="tc-i"><b>Seulement ma marque</b><span>Logo et image de marque</span><small>Le logo créé dans le créateur de marque, en fichiers prêts à utiliser.</small>${tag(FM.kit.prix, FM.kit.regulier)}</span></button>`;
      $("#cfgLikes").innerHTML = LIKES.map(l => `<button type="button" data-l="${l}" aria-pressed="false">${l}</button>`).join("");
      if (CAT.existant) $("#cfgExBloc").innerHTML = `<button type="button" class="cfg-ex" id="cfgEx" aria-pressed="false"><span class="cfg-ex-i" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="14" rx="2.5"/><path d="M3 8.5h18M8 21h8"/></svg></span><span class="cfg-ex-t"><b>${esc(EXI.titre)}</b><small>${esc(EXI.texte)}</small></span>${AR}</button>`;
      const exu = this.form.ex_url; if (exu) exu.value = this.st.existant.url;
      $("#cfgFilters").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; this.st.fil = b.dataset.f; $$("#cfgFilters button").forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", String(x === b)); }); $$("#cfgTpls .tc").forEach(c => c.hidden = !(b.dataset.f === "tous" || c.dataset.cat === b.dataset.f || c.dataset.cat === "tous")); });
      $("#cfgTpls").addEventListener("click", e => { const b = e.target.closest(".tc"); if (b) this.choisir(b.dataset.id); });
      $("#cfgLikes").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; const l = b.dataset.l, L = this.st.likes; const i = L.indexOf(l); i < 0 ? L.push(l) : L.splice(i, 1); b.setAttribute("aria-pressed", String(i < 0)); this.sauver(); });
      this.form.addEventListener("click", e => {
        const x = e.target;
        if (x.closest("#cfgEx")) { this.choisir("existant", true); return; }
        // but ou plateforme déjà choisi, cliqué de nouveau : rien ne change (la voie choisie et les options restent)
        const xb = x.closest(".gc[data-exb]"); if (xb) { const e = this.st.existant; if (e.but === xb.dataset.exb) return; e.but = xb.dataset.exb; e.voie = null; e.vu = false; this.err.textContent = ""; this.borner(); this.maj(); return; }
        const xp = x.closest("[data-exp]"); if (xp) { const e = this.st.existant; if (e.plateforme === xp.dataset.exp) return; e.plateforme = xp.dataset.exp; e.voie = null; e.vu = false; this.err.textContent = ""; this.borner(); this.maj(); return; }
        const xv = x.closest(".gc[data-voie]"); if (xv) { this.st.existant.voie = xv.dataset.voie; this.borner(); this.maj(); return; }
        const g = x.closest(".gc[data-g]"); if (g) { this.st.gamme = g.dataset.g; this.borner(); this.maj(); return; }
        const mg = x.closest(".gc[data-m]"); if (mg) { this.st.mel = mg.dataset.m; this.maj(); return; }     // maj() : melCoherente()
        const fmq = x.closest(".gc[data-fm]"); if (fmq) { this.marque(fmq.dataset.fm, false); return; }
        const o = x.closest(".oc[data-o]");
        if (o) {
          if (o.classList.contains("lock")) return;
          if (inclG(this.st).includes(o.dataset.o)) { this.inclus(o.dataset.o); return; }     // comprise dans la gamme : retirée ou gardée, total inchangé
          const L = this.st.opts, i = L.indexOf(o.dataset.o); i < 0 ? L.push(o.dataset.o) : L.splice(i, 1);
          // cochée et payée à une autre gamme : le client la veut de nouveau, elle ne reste plus retirée s'il revient au Haut de gamme
          if (i < 0) this.st.inclRetires = this.st.inclRetires.filter(x => x !== o.dataset.o);
          this.melCoherente(); this.maj(); return;      // Boutique ou Paiements cochée : mise en ligne boutique ; plus aucune : la légale
        }
        const om = x.closest(".oc[data-fm]"); if (om) { this.st.marque && this.st.marque.forfait === om.dataset.fm ? (this.st.marque = null) : this.marque(om.dataset.fm, false); this.maj(); return; }
        const pl = x.closest(".oc[data-p]"); if (pl) { const L = this.st.plans, i = L.indexOf(pl.dataset.p); i < 0 ? L.push(pl.dataset.p) : L.splice(i, 1); this.maj(); return; }
        if (x.closest("[data-retirer]")) { this.st.marque = null; this.maj(); return; }
        const al = x.closest("[data-aller]"); if (al) this.aller(al.dataset.aller, { defil: true });
      });
      this.form.addEventListener("toggle", e => { if (e.target.classList && e.target.classList.contains("cfg-more")) this.plus = e.target.open; }, true);
      this.next.addEventListener("click", () => this.suivant());
      this.prev.addEventListener("click", () => { const ch = this.chemin(), i = ch.indexOf(this.st.step); if (i > 0) this.aller(ch[i - 1], { defil: true }); });
      this.form.addEventListener("input", e => {
        const el = e.target;
        if (el.name === "entreprise") el.dataset.auto = "0";
        if (el.name === "ex_url") this.exAdresse(el.value);
        if (el.id === "cfgDomIn") this.domTape(el.value);
        if (CHAMPS[el.name]) { if (el.dataset.vu) this.verifier(el, true); } else el.classList.remove("bad");
        this.err.textContent = "";
      });
      this.form.addEventListener("focusout", e => { const el = e.target; if (CHAMPS[el.name] && el.value.trim()) { el.dataset.vu = "1"; this.verifier(el, true); } });
      this.form.addEventListener("change", e => { if (e.target.name === "region") { this.st.region = e.target.value === "ON" ? "ON" : "QC"; this.resume(); this.sauver(); }
        if (e.target.name === "cfgAv") this.avancee(e.target.value); });     // option avancée comprise, au choix (clic ou flèches)
      this.form.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.matches('.cfg-pane[data-k="coords"] input, .cfg-pane[data-k="existant"] input')) { e.preventDefault(); this.suivant(); } });
      document.addEventListener("lms:marque", e => { if (this.st.marque) { this.st.marque.design = e.detail; this.marqueBoite(); this.resume(); this.sauver(); } });
      DOMS.brancher(null, $("#cfgDomIn"), $("#cfgDomBtn"), $("#cfgDomR"), d => this.domaine(d));
      if (this.st.domaine) $("#cfgDomIn").value = this.st.domaine;
      this.form.region.value = this.st.region;
      this.maj(); this.aller(this.st.step, { init: true });
      this.entree();
      this.pret = true;
      this.reprendre();
    },
    // Arrivée depuis une autre page : ?modele=, ?existant=, ?gamme=, ?marque=, ?mel=, ?forfait=, ?domaine= (l'adresse est ensuite nettoyée),
    // plus ce que l'onglet a gardé (domaine vérifié sur /mise-en-ligne/, logo du créateur de marque). Aucun défilement : la page s'ouvre en haut.
    entree() {
      const s = this.st; let k = null, q;
      try { q = new URLSearchParams(location.search); } catch (e) { q = new URLSearchParams(""); }
      const md = q.get("modele"), nomQ = texteLibre(q.get("nom")); let nomL = "", lienPris = false;
      if (md && (estModele(md) || md === "sur-mesure" || md === "marque")) {
        this.choisir(md, false); k = this.chemin()[1];
        if (nomQ && estModele(md)) { nomL = nomQ; LIEN.noter(md, nomQ, s.choixLe); }     // « Obtenir mon prix pour … » : ce lien est maintenant le choix en cours
      } else if (q.get("existant") === null && !q.get("marque")) {
        // Arrivée par un autre bouton (« Obtenir mon prix » du menu, /mise-en-ligne/…) : le lien d'aperçu ouvert dans cet onglet gagne
        // s'il est plus récent que le dernier choix du visiteur dans le configurateur (un ancien projet gardé ne l'emporte plus).
        const L = LIEN.lire();
        if (L && (!s.depart || L.le > (s.choixLe || 0))) { if (s.depart !== L.m) s.step = "depart"; this.choisir(L.m, false); nomL = L.n; lienPris = true; }
        // sans lien noté (onglet d'avant cette règle) : le modèle gardé est choisi à l'étape 1, seulement s'il n'y a aucun projet
        else if (!s.depart && !q.toString()) { const mm = MEMO.lire("lms-modele"); if (estModele(mm)) this.choisir(mm, false); }
      }
      // Lien d'aperçu d'une entreprise : un domaine choisi pour une autre (ancien projet, autre lien) ne la suit pas.
      if (nomL) {
        const cands = DOMS.candidats(nomL), memo = MEMO.lire("lms-domaine") || "";
        if (memo && nomL !== texteLibre(MEMO.lire("lms-nom")) && !cands.includes(memo)) MEMO.ecrire("lms-domaine", "");
        if (s.domaine && !cands.includes(s.domaine) && s.domaine !== (MEMO.lire("lms-domaine") || "")) { s.domaine = ""; const i = $("#cfgDomIn"); if (i) i.value = ""; }
      }
      // « Vous avez déjà un site ? » (/mise-en-ligne/, /forfaits/) : ?existant=1, ou ?existant=<but> pour le préchoisir
      const ex = q.get("existant"); if (ex !== null && CAT.existant) { this.choisir("existant", false); if (EXB[ex]) { s.existant.but = ex; s.existant.voie = null; s.existant.vu = false; this.borner(); } k = "existant"; }
      const g = q.get("gamme"); if (g && GAM[g]) { this.gamme(g); k = s.depart ? "design" : "depart"; }
      const f = q.get("marque"); if (f && FM[f]) { this.marque(f, false); k = "design"; }
      const ml = q.get("mel"); if (ml && MEL[ml]) { s.mel = ml; k = this.site() ? "mel" : (k || s.step); }
      const pl = q.get("forfait"); if (pl && PL[pl]) { if (!s.plans.includes(pl)) s.plans.push(pl); if (this.site() && !k) k = "mel"; }
      const dm = DOMS.candidats(q.get("domaine") || MEMO.lire("lms-domaine") || "")[0] || "";
      if (s.depart !== "existant" && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(ca|com|net)$/.test(dm) && dm !== s.domaine) { s.domaine = dm; const i = $("#cfgDomIn"); if (i) i.value = dm; }
      const mq = MEMO.lire("lms-marque");
      if (mq && s.marque && window.LMSMarque) { try { const d = LMSMarque.valider(JSON.parse(mq)); if (d) s.marque.design = d; } catch (e) { /* illisible : on garde l'ancien */ } }
      // arrivée avec un choix (paramètre ou lien d'aperçu plus récent) : le visiteur compose un projet, l'écran de fin d'un envoi précédent ne revient pas
      this.neuf = !!q.toString() || lienPris;
      if (location.search) { try { history.replaceState(history.state, "", location.pathname + location.hash); } catch (e) { /* adresse gardée */ } }
      this.maj(); if (k) this.aller(k);
      // arrivée avec une gamme, une mise en ligne ou un forfait, mais sans point de départ : on confirme le choix gardé à l'étape 1
      if (!s.depart) {
        const L = [g && GAM[g] ? `Gamme ${esc(GAM[g].nom)}` : "", ml && MEL[ml] ? esc(MEL[ml].nom) : "", pl && PL[pl] ? `Forfait ${esc(PL[pl].nom)}` : ""].filter(Boolean);
        const r = $('.cfg-pane[data-k="depart"] .cfg-reco');
        if (L.length && r) r.innerHTML = `<b>${L.join(" et ")}${NB}: c'est noté.</b> Choisissez maintenant le point de départ de votre site. Recommandé${NB}: le modèle de votre métier, le plus rapide et le moins cher.`;
      }
    },
    valider(st) {
      if (st.depart && !(T[st.depart] || st.depart === "sur-mesure" || st.depart === "marque" || (st.depart === "existant" && CAT.existant))) st.depart = null;
      const e = st.existant && typeof st.existant === "object" ? st.existant : {};
      st.existant = { url: typeof e.url === "string" ? e.url.slice(0, 300) : "", but: EXB[e.but] ? e.but : null, plateforme: EXP[e.plateforme] ? e.plateforme : null,
        voie: ["refaire", "etude", "demenager"].includes(e.voie) ? e.voie : null, plansFaits: !!e.plansFaits, vu: !!e.vu };
      if (!GAM[st.gamme]) st.gamme = "essentiel";
      if (!MEL[st.mel]) st.mel = "legale";
      st.opts = Array.isArray(st.opts) ? [...new Set(st.opts.filter(o => OPT[o]))] : [];
      st.inclRetires = Array.isArray(st.inclRetires) ? [...new Set(st.inclRetires.filter(o => INCL_TOUS.includes(o) && OPT[o]))] : [];
      st.avancee = Object.values(AVANCEE_GAMME).flat().includes(st.avancee) && OPT[st.avancee] ? st.avancee : null;
      st.plans = Array.isArray(st.plans) ? [...new Set(st.plans.filter(p => PL[p]))] : [];
      st.likes = Array.isArray(st.likes) ? st.likes.filter(l => LIKES.includes(l)) : [];
      if (st.marque) { const d = window.LMSMarque ? LMSMarque.valider(st.marque.design) : null; st.marque = FM[st.marque.forfait] ? { forfait: st.marque.forfait, design: d } : null; }
      st.domaine = typeof st.domaine === "string" && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(ca|com|net)$/.test(st.domaine) ? st.domaine : "";
      st.region = st.region === "ON" ? "ON" : "QC";
      st.gammeFixe = !!st.gammeFixe;
      st.choixLe = Number.isFinite(st.choixLe) && st.choixLe > 0 ? st.choixLe : 0;     // heure du dernier point de départ choisi (comparée au lien d'aperçu)
      this.borner(st);
      if (!st.depart || !this.chemin(st).includes(st.step)) st.step = "depart";
      return st;
    },
    site(st = this.st) { return !!st.depart && st.depart !== "marque" && (st.depart !== "existant" || this.exMode(st) === "refaire"); },
    // « J'ai déjà un site » : refaire (gamme + Migration, un site comme les autres), demenager (fichiers HTML : mise en ligne + forfait),
    // etude (WordPress, Wix…, plateforme inconnue : soumission en 24 h). Même règle que le serveur (stripe.js › modeExistant).
    exBut(st = this.st) { return EXB[st.existant.but] || null; },
    exRec(st = this.st) { const e = st.existant; return e.plateforme === "html" ? "demenager" : e.plateforme === "inconnu" || e.but === "google" ? "etude" : "refaire"; },
    exVoie(st = this.st) { const e = st.existant, ok = e.plateforme === "html" ? ["demenager", "refaire"] : ["refaire", "etude"]; return ok.includes(e.voie) ? e.voie : this.exRec(st); },
    exMode(st = this.st) {
      if (st.depart !== "existant") return null;
      const e = st.existant;
      if (e.but === "refaire") return "refaire";
      if (!e.but || !e.plateforme || !e.vu) return null;     // pas de prix avant d'avoir vu la recommandation (et ce qu'on ne peut pas faire)
      return this.exVoie(st);
    },
    exAdresse(v) {
      const e = this.st.existant; e.url = String(v || "").slice(0, 300);
      const u = exUrl(e.url), h = u ? exHote(u) : "";
      this.st.domaine = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(ca|com|net)$/.test(h) ? h : "";
      this.resume(); this.sauver();
    },
    chemin(st = this.st) {
      if (st.depart === "marque") return ["depart", "design", "coords"];
      if (st.depart === "existant") {
        const m = this.exMode(st);
        if (m === "refaire") return st.existant.but === "refaire" ? ["depart", "existant", "design", "mel", "coords"] : ["depart", "existant", "reco", "design", "mel", "coords"];
        return ["depart", "existant", "reco", "coords"];
      }
      if (st.depart === "sur-mesure") return ["depart", "refs", "design", "mel", "coords"];
      return ["depart", "design", "mel", "coords"];
    },
    etudeOpts() { return this.site() ? this.optsFact().filter(o => OPT[o] && OPT[o].etude) : []; },
    // gamme minimale : celle du template (son prix « dès » en dépend), Minimaliste pour le sur mesure
    gMin(st = this.st) { const t = T[st.depart]; return t ? t.gamme : st.depart === "sur-mesure" ? "minimaliste" : "essentiel"; },
    // gamme recommandée : la minimale, sauf pour un site actuel refait (Minimaliste : jusqu'à 5 pages, comme la plupart des sites à reprendre)
    gRec(st = this.st) { return st.depart === "existant" ? "minimaliste" : this.gMin(st); },
    borner(st = this.st) {
      if (st.depart === "existant") {             // site actuel refait : la Migration est comprise ; sinon, aucune option de design
        const mig = (EXB.refaire && EXB.refaire.option) || "migration";
        if (this.exMode(st) === "refaire") { if (OPT[mig] && !st.opts.includes(mig)) st.opts = [mig, ...st.opts]; } else st.opts = [];
      }
      const m = this.gMin(st); if (RANG[st.gamme] < RANG[m]) st.gamme = m;
      // options comprises dans la gamme : gardées dans st.opts si le client les avait choisies (payées) à une autre gamme, pour les
      // retrouver cochées s'il y revient ; jamais facturées à cette gamme-ci (optsFact)
      requises(T[st.depart]).forEach(o => { if (!st.opts.includes(o)) st.opts.unshift(o); });
      return this.melCoherente(st);
    },
    // Mise en ligne qui suit la vente en ligne (voir VENTE) : boutique avec une option qui vend, jamais sans. Point de départ pas encore
    // choisi (?mel= d'une autre page) : rien ne change avant le choix.
    melCoherente(st = this.st) {
      if (!this.site(st)) return st;
      if (vend(st)) st.mel = MEL.boutique ? "boutique" : st.mel;
      else if (st.mel === "boutique") st.mel = "legale";
      return st;
    },
    // Point de départ choisi. Le même qu'avant (carte cliquée de nouveau, retour arrière, même lien rouvert) : rien n'est remis à zéro,
    // les options décochées ou ajoutées par le visiteur restent comme il les a laissées. Un autre : ses options recommandées, cochées d'avance.
    choisir(id, aller) {
      const s = this.st, meme = s.depart === id; s.depart = id; s.choixLe = Date.now();
      if (T[id]) MEMO.ecrire("lms-modele", id);              // /sites/ rouvre la fiche du dernier modèle choisi
      if (meme) { /* rien à remettre à zéro */ }
      else if (T[id]) { const t = T[id]; this.plus = null; if (RANG[t.gamme] > RANG[s.gamme] || !s.gammeFixe) s.gamme = t.gamme; s.opts = [...t.inclus]; }     // mise en ligne : borner() (boutique avec une option qui vend)
      else if (id === "sur-mesure") { this.plus = null; if (RANG[s.gamme] < 1) s.gamme = "minimaliste"; s.opts = []; }
      else if (id === "marque") { this.plus = null; s.opts = []; if (!s.marque) s.marque = { forfait: "kit", design: window.LMSMarque ? LMSMarque.etat() : null }; }
      else if (id === "existant") { this.plus = null; s.opts = []; if (!s.gammeFixe && RANG[s.gamme] < 1) s.gamme = "minimaliste"; const u = exUrl(s.existant.url), h = u ? exHote(u) : ""; s.domaine = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(ca|com|net)$/.test(h) ? h : ""; }
      this.borner(); this.maj();
      if (aller) this.aller(this.chemin()[1], { defil: true }); else this.aller(s.step);
    },
    gamme(id) { this.st.gamme = id; this.st.gammeFixe = true; this.borner(); this.maj(); },
    // Options facturées : celles du client, sauf celles que sa gamme comprend déjà (même règle que stripe.js › optionsEffectives).
    optsFact(st = this.st) { const inc = inclG(st); return st.opts.filter(o => !inc.includes(o)); },
    // Options comprises dans la gamme que le client a retirées (envoyées au serveur : projet.inclus_retires).
    inclRet(st = this.st) { const inc = inclG(st); return inc.filter(o => st.inclRetires.includes(o)); },
    // Option comprise dans la gamme, décochée ou recochée : rien ne change au total. Retirée, elle n'est plus choisie non plus
    // (de retour à une autre gamme, elle n'est pas cochée) ; la note du catalogue est affichée sous elle et annoncée.
    inclus(id) {
      const s = this.st, i = s.inclRetires.indexOf(id), g = GAM[s.gamme], o = OPT[id];
      if (i < 0) { s.inclRetires.push(id); s.opts = s.opts.filter(x => x !== id); } else s.inclRetires.splice(i, 1);
      this.maj();
      const tot = `Total inchangé : ${fmt(this.totaux().base)}.`;
      this.annoncer(i < 0 ? `${o.nom} retirée. ${sansInclus(s.gamme, id)} ${tot}` : `${o.nom} gardée : comprise dans le ${g.nom}, sans frais. ${tot}`);
    },
    // Option avancée comprise au choix (Haut de gamme) : la nouvelle est comprise et gardée ; l'autre redevient une option payante,
    // non cochée (sauf si le client l'avait déjà cochée : elle reste dans st.opts, facturée). Le focus revient au bouton choisi.
    avancee(id) {
      const s = this.st, avant = avanceeG(s);
      if (!avanceesG(s).includes(id) || id === avant) return;
      s.avancee = id; s.inclRetires = s.inclRetires.filter(x => x !== id);
      this.maj();
      const r = $(`#cfgOpts input[name="cfgAv"][value="${id}"]`); if (r) r.focus();
      const a = avant && OPT[avant], fa = a ? (s.opts.includes(avant) ? ` ${a.nom} reste cochée, au prix de l'option.` : ` ${a.nom} redevient une option, non cochée.`) : "";
      this.annoncer(`${OPT[id].nom} : comprise dans le ${GAM[s.gamme].nom}, sans frais.${fa} Total : ${fmt(this.totaux().base)}.`);
    },
    // Message lu par les lecteurs d'écran (zone polie #cfgLive), à la place de l'annonce du total.
    annoncer(m) { if (!this.pret) return; clearTimeout(this.tl); this.tl = setTimeout(() => { this.live.textContent = TY.fr(m); }, 700); },
    melChoisir(id) { this.st.mel = id; this.maj(); this.aller(this.site() ? "mel" : this.st.step, { defil: true, force: true }); },
    domaine(d) {
      this.st.domaine = d; MEMO.ecrire("lms-domaine", d); const i = $("#cfgDomIn"); if (i) i.value = d;
      const n = $(".mel .dom-n"); if (n) n.textContent = `${d} est ajouté à votre projet. On le réserve à votre nom à la mise en ligne.`;
      if (!this.form) return;
      this.resume(); this.sauver();
    },
    // Champ du domaine modifié ou vidé : le domaine retenu ne reste que s'il correspond encore à ce qui est tapé. Vidé, il est retiré
    // du projet et de la mémoire de l'onglet (il ne revient pas au rechargement) ; un autre nom est repris au « Continuer ».
    domTape(v) {
      const s = this.st; if (!s.domaine) return;
      const n = DOMS.norm(v);
      if (n && (n === s.domaine || DOMS.candidats(n)[0] === s.domaine)) return;
      if (MEMO.lire("lms-domaine") === s.domaine) MEMO.ecrire("lms-domaine", "");
      s.domaine = ""; this.resume(); this.sauver();
    },
    marque(f, defil = true) {
      this.st.marque = { forfait: f, design: window.LMSMarque ? LMSMarque.etat() : null };
      if (!this.st.depart) { this.st.depart = "marque"; this.st.choixLe = Date.now(); }
      this.maj();
      if (defil) this.aller(this.st.depart === "marque" || this.st.step === "depart" ? "design" : this.st.step, { defil: true, force: true });
    },
    exemple() { const d = this.st.marque && this.st.marque.design, i = $("#bcNom"), def = i ? i.defaultValue : (window.LMSMarque && LMSMarque.DEFAUT); return !!(d && def && d.nom === def); },
    aller(k, o = {}) {
      const ch = this.chemin();
      if (!ch.includes(k)) k = ch.find(c => ORDRE.indexOf(c) >= ORDRE.indexOf(k)) || ch[ch.length - 1];
      if (!this.st.depart) k = "depart";
      this.st.step = k;
      if (k === "reco" && this.st.depart === "existant" && !this.st.existant.vu) { this.st.existant.vu = true; this.borner(); this.maj(); }
      // références : une étape à part pour le sur mesure, sinon dans « Ajouter un message » (facultatif)
      const dansEtape = ch.includes("refs"), bloc = $("#cfgRefsBloc"), cible = dansEtape ? $('.cfg-pane[data-k="refs"]') : $("#cfgRefsSlot");
      if (bloc.parentElement !== cible) cible.appendChild(bloc);
      const sansRefs = this.st.depart === "marque" || (this.st.depart === "existant" && this.exMode() !== "refaire");
      $("#cfgRefsSlot").hidden = sansRefs;
      $("#cfgPlusRefs").hidden = dansEtape || sansRefs;
      // « ini » : l'étape 1 écrite dans la page s'affiche sans fondu ; quittée une fois, elle revient avec le fondu, comme les autres
      $$(".cfg-pane").forEach(p => { const on = p.dataset.k === k; p.classList.toggle("on", on); if (!on) p.classList.remove("ini"); });
      this.etapes();
      this.err.textContent = "";
      if (o.defil) this.montrer(o);
      this.sauver();
    },
    nomEtape(c) { return c === "design" && this.st.depart === "marque" ? "Forfait de marque" : NOMS[c]; },
    etapes() {
      const ch = this.chemin(), i = Math.max(0, ch.indexOf(this.st.step)), n = ch.length;
      $("#cfgProg").textContent = `Étape ${i + 1} sur ${n} · ${this.nomEtape(ch[i])}`;
      $("#cfgBar").style.transform = `scaleX(${((i + 1) / n).toFixed(3)})`;
      const L = $("#cfgSteps"); L.style.setProperty("--n", n);
      L.innerHTML = ch.map((c, j) => `<li class="${j < i ? "done" : j === i ? "on" : ""}"${j === i ? ' aria-current="step"' : ""}>${j < i ? `<button type="button" data-aller="${c}">` : "<span>"}<em>${j + 1}</em>${esc(this.nomEtape(c))}${j < i ? "</button>" : "</span>"}</li>`).join("");
      this.prev.hidden = i === 0;
      if (!this.envoi) { const [l, c] = this.libelle(); this.next.innerHTML = `<span class="l-l">${l}</span><span class="l-c">${c}</span>${AR}`; }
    },
    libelle() {
      const ch = this.chemin(), suiv = ch[ch.indexOf(this.st.step) + 1];
      if (!suiv) {
        if (this.exMode() === "etude") return ["Demander l'étude de mon site", "Demander l'étude"];
        if (this.etudeOpts().length) return ["Envoyer mon projet pour étude", "Envoyer pour étude"];
        if (this.st.depart === "marque") return ["Envoyer et voir ma commande", "Voir ma commande"];
        return ["Envoyer et voir ma soumission", "Voir ma soumission"];
      }
      const vers = { existant: "votre site actuel", reco: "notre recommandation", refs: "vos références", design: this.st.depart === "marque" ? "le forfait de marque" : "le design", mel: "la mise en ligne", coords: "vos coordonnées" }[suiv];
      return [`Continuer vers ${vers}`, "Continuer"];
    },
    // ramène le haut du formulaire à l'écran (le bouton Continuer est souvent loin en bas) et y place le focus
    montrer(o = {}) {
      const r = $("#cfgTop").getBoundingClientRect(), off = desk() ? 96 : 80;
      if (o.force || r.top < off - 4 || r.top > innerHeight * .45) scrollTo({ top: Math.max(0, scrollY + r.top - off), behavior: RM ? "auto" : "smooth" });
      if (o.focus !== false) { const h = $(".cfg-pane.on .cfg-q"); h && h.focus({ preventScroll: true }); }
    },
    url(v) { v = (v || "").trim(); if (!v) return ""; if (!/^https?:\/\//i.test(v)) v = "https://" + v; try { const u = new URL(v); return /\./.test(u.hostname) ? u.href : null; } catch (e) { return null; } },
    refsOk(requis) {
      let ok = 0, bad = null;
      [1, 2, 3].forEach(i => { const el = this.form["ref" + i], u = this.url(el.value); el.classList.toggle("bad", u === null); el.setAttribute("aria-invalid", String(u === null)); if (u === null) bad = bad || el; else if (u) ok++; });
      if (bad) { if (!requis) $("#cfgPlus").open = true; this.err.textContent = "Vérifiez l'adresse du site en rouge. Exemple : monsite.ca"; bad.focus(); return false; }
      if (requis && !ok) { this.err.textContent = "Ajoutez au moins un site que vous aimez : c'est le point de départ du sur mesure."; this.form.ref1.focus(); return false; }
      return true;
    },
    verifier(el, montrer) {
      const m = CHAMPS[el.name](el.value.trim()), fe = document.getElementById("cfE-" + el.name);
      if (montrer) { el.classList.toggle("bad", !!m); el.classList.toggle("ok", !m && !!el.value.trim()); el.setAttribute("aria-invalid", String(!!m)); if (fe) fe.textContent = m; }
      return !m;
    },
    suivant() {
      if (this.envoi) return;
      const s = this.st, k = s.step, ch = this.chemin();
      const err = (m, el) => { this.err.textContent = m; if (el) el.focus(); return false; };
      if (k === "depart" && !s.depart) return err("Choisissez d'abord un point de départ : un modèle, le sur mesure, votre site actuel ou seulement votre marque.");
      if (k === "existant") {
        const el = this.form.ex_url; el.dataset.vu = "1";
        if (!this.verifier(el, true)) return err(CHAMPS.ex_url(el.value.trim()), el);
        if (!s.existant.but) return err("Choisissez ce que vous voulez faire avec votre site.");
        if (s.existant.but !== "refaire" && !s.existant.plateforme) return err("Dites-nous avec quoi votre site est fait, ou choisissez « Je ne sais pas ».");
      }
      // site actuel à refaire alors qu'on voulait l'héberger, l'entretenir ou le référencer : le forfait voulu est coché une fois (on peut le retirer)
      if (k === "reco" && this.exMode() === "refaire" && !s.existant.plansFaits) {
        const b = this.exBut(); s.existant.plansFaits = true;
        ((b && b.forfaits) || []).forEach(f => { if (PL[f] && !s.plans.includes(f)) s.plans.push(f); });
        this.maj();
      }
      if (k === "design" && s.depart === "marque") {
        if (!s.marque) return err("Choisissez un forfait de marque.");
        if (this.exemple()) return err("Votre logo porte encore le nom d'exemple. Personnalisez-le dans le créateur de marque (c'est gratuit), puis revenez ici.");
      }
      if (k === "mel" && !s.domaine) { const v = DOMS.norm($("#cfgDomIn").value); if (v) { s.domaine = DOMS.candidats(v)[0] || ""; this.resume(); } }
      if (k === "refs" && !this.refsOk(true)) return false;
      if (k === "coords") {
        if (s.depart === "existant" && !this.exMode()) { this.aller("existant", { defil: true }); return err("Remplissez d'abord la section sur votre site actuel : son adresse, ce que vous voulez en faire et avec quoi il est fait."); }
        if (!ch.includes("refs") && s.depart !== "marque" && !this.refsOk(false)) return false;
        const bads = ["nom", "courriel", "entreprise", "telephone"].map(n => this.form[n]).filter(el => { el.dataset.vu = "1"; return !this.verifier(el, true); });
        if (bads.length) return err(bads.length > 1 ? `Vérifiez les ${bads.length} champs en rouge.` : CHAMPS[bads[0].name](bads[0].value.trim()), bads[0]);
        return this.envoyer();
      }
      this.aller(ch[ch.indexOf(k) + 1], { defil: true });
    },
    // Montants en cents, comme la soumission du serveur (stripe.js › facturesCents) : dépôt = moitié de chaque ligne, solde = l'autre
    // moitié, chaque facture avec ses taxes arrondies ligne par ligne ; total = dépôt + solde, au cent près.
    totaux() {
      const s = this.st, site = this.site(), g = site ? GAM[s.gamme] : null, lignes = [];
      const dem = this.exMode() === "demenager" ? this.exBut() : null;     // site actuel déménagé tel quel : payé comptant
      if (g) {
        lignes.push([`Design : gamme ${g.nom}`, g.prix, g.regulier]);
        this.optsFact().forEach(o => lignes.push([OPT[o].nom + (OPT[o].des ? " (dès)" : ""), OPT[o].prix, OPT[o].regulier]));
        const m = MEL[s.mel]; if (m) lignes.push([m.nom, m.prix, m.regulier]);
      } else if (dem && MEL[dem.mise_en_ligne]) { const m = MEL[dem.mise_en_ligne]; lignes.push([m.nom, m.prix, m.regulier]); }
      if (s.marque && !(s.depart === "existant" && this.exMode() !== "refaire")) { const f = FM[s.marque.forfait]; lignes.push([`Marque : ${f.nom}`, f.prix, f.regulier]); }
      const base = lignes.reduce((a, l) => a + l[1], 0), reg = lignes.reduce((a, l) => a + (typeof l[2] === "number" ? l[2] : l[1]), 0);
      const taux = (CAT.taxes && CAT.taxes[s.region]) || CAT.taxes.QC;
      const taxer = cs => taux.reduce((t, [, p]) => t + cs.reduce((a, c) => a + Math.round(c * p / 100), 0), 0);
      const cs = lignes.map(l => Math.round(l[1] * 100)), sous = cs.reduce((a, b) => a + b, 0);
      const parts = site ? cs.map(c => Math.round(c / 2)) : cs, soldes = site ? cs.map((c, i) => c - parts[i]) : [];
      const premierC = parts.reduce((a, b) => a + b, 0) + taxer(parts), resteC = soldes.reduce((a, b) => a + b, 0) + taxer(soldes), txC = premierC + resteC - sous;
      const mens = site ? s.plans.reduce((a, p) => a + PL[p].prix, 0) + this.optsFact().reduce((a, o) => a + (OPT[o].mensuel || 0), 0)
        : dem ? (dem.forfaits || []).filter(p => PL[p]).reduce((a, p) => a + PL[p].prix, 0) : 0;
      return { lignes, base, reg, eco: CAT.solde.termine ? 0 : reg - base, txC, totalC: premierC + resteC, premierC, resteC, mens, site, des: site && this.optsFact().some(o => OPT[o].des) };
    },
    cleFocus() {
      const a = document.activeElement; if (!a || !this.form.contains(a)) return null;
      for (const k of ["data-o", "data-g", "data-m", "data-p", "data-fm", "data-exb", "data-exp", "data-voie"]) if (a.hasAttribute(k)) return `[${k}="${a.getAttribute(k)}"]`;
      return null;
    },
    maj() {
      this.melCoherente();                 // tout changement (option, ?mel=, état gardé) : la mise en ligne suit la vente en ligne
      const s = this.st, t = T[s.depart], foc = this.cleFocus();
      $$("#cfgTpls .tc").forEach(c => c.setAttribute("aria-pressed", String(c.dataset.id === s.depart)));
      const bx = $("#cfgEx"); if (bx) bx.setAttribute("aria-pressed", String(s.depart === "existant"));
      const CK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
      const carte = (attr, id, on, o, rec) => `<button type="button" class="gc gc-r${rec ? " is-rec" : ""}" ${attr}="${id}" aria-pressed="${on}">
        ${rec ? '<span class="gc-rec">Recommandé</span>' : ""}
        <span class="gc-h"><b>${esc(o.nom)}</b>${prom(o) ? `<span class="gc-off">−${pct(o.prix, o.regulier)} %</span>` : ""}</span>
        <strong>${o.plus ? "<small>dès</small> " : ""}${fmt(o.prix)}</strong>${prom(o) ? regLigne(o.regulier) : ""}
        <small class="gc-d">${esc(o.delai || "")}${o.corrections ? ` · ${pluriel(o.corrections, "série")} de corrections` : ""}</small>
        ${o.texte || o.pour ? `<span class="gc-t">${esc(o.texte || o.pour)}</span>` : ""}
        ${o.inclus ? `<span class="gc-l">${o.inclus.map(x => `<span>${CK}${esc(x)}</span>`).join("")}</span>` : ""}
        <span class="gc-sel">${on ? "Choisi" : "Choisir"}</span></button>`;
      // cls « lock » : vraiment obligatoire (coché, non modifiable, raison affichée à la place du prix) ; « mod » : recommandé avec le
      // modèle, coché d'avance mais modifiable. apres : note sous la description (HTML fixe, sans donnée du visiteur).
      // rangées (options, marque, forfaits) : prix de lancement seul, jamais de prix régulier barré (voir regLigne)
      const ligne = (attr, id, on, nom, desc, px, extra = "", cls = "", apres = "") => `<button type="button" class="oc orow${cls}" ${attr}="${id}" aria-pressed="${on}"${/\block\b/.test(cls) ? ' aria-disabled="true"' : ""}><span class="ck" aria-hidden="true"></span><span class="ot"><b>${esc(nom)}${extra}</b><small>${esc(desc)}</small>${apres}</span><span class="op">${px}</span></button>`;
      const aMarque = f => !!(s.marque && s.marque.forfait === f);
      const zone = $("#cfgOptsZone");
      if (s.depart === "marque") {
        $("#cfgGamH").textContent = "Choisissez votre forfait de marque";
        const lg = FM.logo;
        $("#cfgGamReco").innerHTML = lg ? `<b>Recommandé : ${esc(lg.nom)}.</b> On peaufine votre création (${esc(lg.delai.toLowerCase())}) : ${esc(lg.inclus[0].toLowerCase())} et ${esc(lg.inclus[1] || "")}. La ${esc(FM.kit.nom)} suffit si votre logo vous plaît déjà tel quel : les fichiers se téléchargent tout de suite.` : "";
        $("#cfgGammes").innerHTML = CAT.createur_marque.forfaits.map(f => carte("data-fm", f.id, aMarque(f.id), f, f.id === "logo")).join("");
        zone.hidden = true; $("#cfgOpts").innerHTML = "";
      } else {
        const gm = this.gMin(), gr = GAM[gm], grec = this.gRec(), ex = s.depart === "existant";
        const mig = ex && this.exMode() === "refaire" ? ((EXB.refaire && EXB.refaire.option) || "migration") : null;
        $("#cfgGamH").textContent = ex ? "Votre site refait : choisissez la gamme" : "Choisissez la gamme de votre site";
        // gamme minimale d'un modèle (ex. plusieurs pages) : les gammes plus simples ne sont pas offertes, la raison est dite
        $("#cfgGamReco").innerHTML = t ? (RANG[gm] > 0 ? `<b>Gamme ${esc(gr.nom)}, au minimum, pour ${esc(t.metier)}.</b> Ce modèle est conçu pour cette gamme (${esc(gr.inclus[0].toLowerCase())}) : une gamme plus simple ne suffit pas à le réaliser. ${esc(gr.pour)}`
            : `<b>Recommandé pour ${esc(t.metier)} : ${esc(gr.nom)}.</b> Ce modèle est conçu pour cette gamme. ${esc(gr.pour)}`)
          : s.depart === "sur-mesure" ? `<b>Recommandé : ${esc(gr.nom)}.</b> Le sur mesure commence à cette gamme : ${esc(gr.inclus[0].toLowerCase())}, ${esc(gr.inclus[1].toLowerCase())}.`
          : ex ? `<b>Recommandé : ${esc(GAM[grec].nom)}.</b> ${esc(GAM[grec].inclus[0])} : de quoi reprendre les pages de votre site actuel sur un modèle pensé pour votre métier. Une seule page vous suffit ? ${esc(gr.nom)}.${mig && OPT[mig] ? ` La ${esc(OPT[mig].nom.toLowerCase())} (${fmt(OPT[mig].prix)}) fait partie du projet : on récupère vos textes et vos photos.` : ""}` : "";
        $("#cfgGammes").innerHTML = CAT.gammes.filter(g => RANG[g.id] >= RANG[gm]).map(g => carte("data-g", g.id, s.gamme === g.id, g, g.id === grec)).join("");
        zone.hidden = false;
        // Quatre sortes d'options cochées d'avance :
        //  - celles du modèle (t.inclus) : recommandées, cochées au choix du modèle, que le visiteur peut décocher et recocher ;
        //    décochée, une note dit ce que le site fait à la place (catalogue : templates[].sans_option, sinon une phrase générale) ;
        //  - celles sans lesquelles le modèle n'a plus de sens (t.requises, ex. la Boutique du dropshipping) : verrouillées, raison affichée ;
        //  - la Migration d'un site actuel refait : nécessaire (on reprend ses textes et ses photos), verrouillée, raison affichée ;
        //  - celles comprises dans la gamme (INCL_GAMME, Haut de gamme) : cochées d'avance et décochables, à 0 $, jamais facturées ; dans
        //    leur propre groupe. Décochée, la note du catalogue (gammes[].sans_inclus) dit ce que le site fait à la place ; le total ne bouge pas.
        const incR = requises(t), incM = mig && OPT[mig] ? [mig] : [], incG = inclG(s).filter(o => !incR.includes(o) && !incM.includes(o));
        const incT = t ? t.inclus.filter(o => OPT[o] && !incR.includes(o) && !incG.includes(o)) : [];
        const inc = [...incR, ...incT, ...incM];
        const rec = t ? t.recommandees.filter(o => OPT[o] && !inc.includes(o) && !incG.includes(o)) : [];
        const rangee = o => {
          const lockR = incR.includes(o.id), lockM = incM.includes(o.id), lock = lockR || lockM, modG = !lock && incG.includes(o.id), modT = !lock && !modG && incT.includes(o.id);
          const on = modG ? !s.inclRetires.includes(o.id) : lock || s.opts.includes(o.id);
          const px = modG ? `Comprise dans le ${esc(GAM[s.gamme].nom)}${NB}·${NB}${fmt(0)}` : lockR ? `Nécessaire : ${esc(t.requises[o.id])} · ${fmt(o.prix)}`
            : lockM ? `Nécessaire pour reprendre votre site actuel · ${fmt(o.prix)}`
            : modT ? `Recommandé avec ce modèle · ${fmt(o.prix)}` : `${o.des ? "dès " : ""}${fmt(o.prix)}${o.mensuel ? `<em> + ${o.mensuel}${NB}$/mois</em>` : ""}`;
          const tag = o.etude && !lock && !modG ? '<span class="rec rec-e">sur étude</span>' : "";
          const sans = on ? "" : modG ? `<small class="o-sans">${esc(sansInclus(s.gamme, o.id))}</small>`
            : modT ? `<small class="o-sans">${esc((t.sans_option && t.sans_option[o.id]) || "Le modèle montrera cette section sans cette fonction.")}</small>` : "";
          return ligne("data-o", o.id, on, o.nom, (modG ? descInclus(s.gamme, o) : o.desc) + (o.etude && !lock && !modG ? " Soumission personnalisée en 24 h, avant tout paiement." : ""), px, tag, lock ? " lock" : modG ? " mod incg" : modT ? " mod" : "", sans);
        };
        const autres = CAT.options.filter(g => g.groupe !== "Marque").map(g => ({ groupe: g.groupe, items: g.items.filter(o => !rec.includes(o.id) && !inc.includes(o.id) && !incG.includes(o.id)) })).filter(g => g.items.length);
        // Option avancée comprise au choix : boutons radio natifs (flèches au clavier), hors du formulaire envoyé (form = aucun).
        const AV = avanceesG(s), avC = avanceeG(s);
        const choixAv = AV.length > 1 ? `<fieldset class="av-choix"><legend>Votre option avancée comprise, au choix</legend>${AV.map(o => `<label class="av-l"><input type="radio" name="cfgAv" form="cfgAvHors" value="${o}"${o === avC ? " checked" : ""}><span>${esc(OPT[o].nom)}</span></label>`).join("")}</fieldset>` : "";
        const n = autres.reduce((a, g) => a + g.items.length, 0) + CAT.createur_marque.forfaits.length;
        const cache = autres.some(g => g.items.some(o => s.opts.includes(o.id))) || !!s.marque;
        const ouvert = this.plus === null ? cache : this.plus;
        $("#cfgOptHint").textContent = incT.length
          ? "Les options recommandées avec ce modèle sont cochées d'avance : décochez celles dont vous n'avez pas besoin, le total suit. Vous pourrez aussi en ajouter plus tard, au prix du catalogue."
          : incR.length ? `${incR.map(o => OPT[o].nom).join(" et ")} fait partie de ce modèle. Les autres options sont facultatives : vous pourrez aussi en ajouter plus tard, au prix du catalogue.`
          : "Facultatif : votre site fonctionne très bien sans. Vous pourrez aussi en ajouter plus tard, au prix du catalogue.";
        $("#cfgOpts").innerHTML = (inc.length || rec.length ? `<div class="og og-rec"><h4>${t ? `Recommandé pour ${esc(t.metier)}` : "Compris pour votre site actuel"}</h4><div class="orows">${[...inc, ...rec].map(id => rangee(OPT[id])).join("")}</div></div>` : "")
          + (incG.length ? `<div class="og og-inc"><h4>Compris dans le ${esc(GAM[s.gamme].nom)}</h4>${choixAv}<div class="orows">${incG.map(id => rangee(OPT[id])).join("")}</div></div>` : "")
          + `<details class="cfg-more"${ouvert ? " open" : ""}><summary>${inc.length || rec.length || incG.length ? "Voir toutes les autres options" : "Voir toutes les options"} <span>(${n})</span></summary>`
          + autres.map(g => `<div class="og"><h4>${esc(g.groupe)}</h4><div class="orows">${g.items.map(rangee).join("")}</div></div>`).join("")
          + `<div class="og"><h4>Marque (créateur de marque)</h4><div class="orows">${CAT.createur_marque.forfaits.map(f => ligne("data-fm", f.id, aMarque(f.id), f.nom, f.texte + " " + f.inclus[0] + ".", fmt(f.prix))).join("")}</div></div></details>`;
      }
      // Mises en ligne offertes : avec une option qui vend (Boutique, Paiements), seulement la boutique (nécessaire, raison dite) ;
      // sans, toutes sauf la boutique (rien à brancher). Comme les gammes trop simples d'un modèle : pas offertes, la raison est dite.
      const venteS = this.site() && vend(s) && MEL.boutique, optV = s.opts.filter(o => VENTE.includes(o)), nomsV = optV.map(o => OPT[o].nom).join(" et ");
      const retirable = optV.some(o => !requises(T[s.depart]).includes(o));     // dropshipping : la Boutique ne se retire pas, rien à dire de « sans vente »
      const mrec = venteS ? "boutique" : ((CAT.mise_en_ligne.forfaits.find(f => f.pop) || {}).id || "legale");
      $("#cfgMel").innerHTML = CAT.mise_en_ligne.forfaits.filter(m => !this.site() || (venteS ? m.id === "boutique" : m.id !== "boutique"))
        .map(m => carte("data-m", m.id, s.mel === m.id, m, m.id === mrec && !venteS)).join("");     // seule offerte : nécessaire, pas « recommandée »
      $("#cfgMelReco").innerHTML = (venteS
        ? `<b>Nécessaire pour vendre en ligne : ${esc(MEL.boutique.nom)}.</b> Votre projet comprend ${esc(nomsV)}. En plus de la Loi 25, cette mise en ligne met en règle ce que la vente en ligne demande au Québec : conditions de vente, retours, TPS et TVQ sur les reçus, paiement branché et achat-test.${retirable ? " Sans vente en ligne, l'Express ou la légale suffit." : ""}`
        : `<b>Recommandé : ${esc(MEL[mrec].nom)}.</b> Au Québec, la Loi 25 demande à tout site qui recueille des renseignements personnels, même par un simple formulaire de contact, d'afficher une politique de confidentialité et de nommer un responsable : toute mise en ligne s'en charge, Express comprise (politique de base). Ce forfait va plus loin : politique de confidentialité complète, mentions légales avec votre nom légal et votre NEQ, conditions d'utilisation et formulaires conformes à la Loi anti-pourriel.`
          + (MEL.boutique && this.site() ? ` La ${esc(MEL.boutique.nom.toLowerCase())} vient avec l'option ${esc(VENTE.filter(o => OPT[o]).map(o => OPT[o].nom).join(" ou "))}.` : ""))
        + ` Une mise en ligne est nécessaire : c'est elle qui publie votre site à votre nom, sur votre domaine, avec le cadenas HTTPS.${venteS ? "" : " Choisissez celle qui vous convient."}`;
      // site actuel refait : on garde son domaine (rien à vérifier), et le forfait voulu au départ est coché une fois
      const exD = s.depart === "existant", hote = exD ? exHote(exUrl(s.existant.url) || "") : "";
      $("#cfgDomZone").hidden = exD; $("#cfgDomEx").hidden = !exD;
      if (exD) $("#cfgDomExT").textContent = hote ? `On garde votre domaine actuel, ${hote} : on le branche sur votre nouveau site et il reste à votre nom.` : "On garde votre domaine actuel : il reste à votre nom.";
      const ph = $("#cfgPlansHint"); if (ph) { ph.dataset.def = ph.dataset.def || ph.textContent; const b = exD && s.existant.plansFaits ? this.exBut() : null;
        ph.textContent = b && (b.forfaits || []).length ? `On a coché ${(b.forfaits || []).filter(f => PL[f]).map(f => PL[f].nom).join(" et ")} : c'est ce que vous vouliez pour votre site. Vous pouvez le retirer. Tous les forfaits sont sans engagement : annulables en tout temps, sans frais.` : ph.dataset.def; }
      if (exD) this.exPanes(carte, CK);
      $("#cfgPlans").innerHTML = `<div class="orows">${CAT.forfaits.map(p => ligne("data-p", p.id, s.plans.includes(p.id), p.nom, p.texte, `${p.prix}${NB}$<em>/mois</em>`, p.id === "hebergement" ? '<span class="rec">recommandé</span>' : "")).join("")}</div>`;
      $$("#cfgLikes button").forEach(b => b.setAttribute("aria-pressed", String(s.likes.includes(b.dataset.l))));
      this.marqueBoite();
      this.resume();
      this.etapes();
      this.sauver();
      if (foc) { const el = this.form.querySelector(foc); el && el.focus({ preventScroll: true }); }
    },
    // Écrans « Votre site actuel » (adresse, but, plateforme) et « Notre recommandation » (chiffrée avec les articles du catalogue, ou étude).
    exPanes(carte, CK) {
      const s = this.st, e = s.existant, b = this.exBut(), P = EXP[e.plateforme];
      const mig = OPT[(EXB.refaire && EXB.refaire.option) || "migration"], exDes = GAM.essentiel.prix + (mig ? mig.prix : 0);
      const principal = x => PL[(x.forfaits || []).slice(-1)[0]];
      const btn = (attr, id, on, rec, titre, prix, sous, texte, L = []) => `<button type="button" class="gc gc-r gc-ex${rec ? " is-rec" : ""}" ${attr}="${id}" aria-pressed="${on}">
        ${rec ? '<span class="gc-rec">Recommandé</span>' : ""}<span class="gc-h"><b>${esc(titre)}</b></span>${prix ? `<strong>${prix}</strong>` : ""}
        ${sous ? `<small class="gc-d">${esc(sous)}</small>` : ""}${texte ? `<span class="gc-t">${esc(texte)}</span>` : ""}
        ${L.length ? `<span class="gc-l">${L.map(x => `<span>${CK}${x}</span>`).join("")}</span>` : ""}<span class="gc-sel">${on ? "Choisi" : "Choisir"}</span></button>`;
      $("#cfgExButs").innerHTML = EXI.buts.map(x => {
        const f = principal(x);
        return btn("data-exb", x.id, e.but === x.id, false, x.nom,
          x.id === "refaire" ? `<small>dès</small> ${fmt(exDes)}` : f ? `${fmt(f.prix)}<small>/mois</small>` : "",
          x.id === "refaire" ? "Design et migration · mise en ligne en sus" : f ? `Forfait ${f.nom} · sans engagement` : "", x.texte);
      }).join("");
      const zp = $("#cfgExPlatZone"); zp.hidden = !b || b.id === "refaire";
      $("#cfgExPlats").innerHTML = EXI.plateformes.map(x => `<button type="button" class="gc gc-p" data-exp="${x.id}" aria-pressed="${e.plateforme === x.id}"><b>${esc(x.nom)}</b>${x.texte ? `<small>${esc(x.texte)}</small>` : ""}</button>`).join("");
      // recommandation
      const R = $("#cfgReco");
      if (!b || b.id === "refaire" || !P) { R.innerHTML = ""; return; }
      const v = this.exVoie(), rec = this.exRec(), html = e.plateforme === "html";
      const m = MEL[b.mise_en_ligne], fs = (b.forfaits || []).filter(f => PL[f]).map(f => PL[f]), mens = fs.reduce((a, f) => a + f.prix, 0), f0 = principal(b);
      const cartes = {
        demenager: () => btn("data-voie", "demenager", v === "demenager", rec === "demenager", b.id === "heberger" ? "Le déménager tel quel" : `${f0.nom}, votre site chez nous`,
          `${fmt(m.prix)} <small>+ ${fmt(mens)}/mois</small>`, `Une fois, puis par mois dès la mise en ligne`, b.note || "Votre site copié tel quel, à votre nom, avec le cadenas HTTPS, plus la politique de confidentialité s'il a un formulaire (Loi 25).",
          [`${esc(m.nom)} : ${fmt(m.prix)}, une fois`, ...fs.map(f => `Forfait ${esc(f.nom)} : ${fmt(f.prix)}/mois${(EXI.hebergent || []).includes(f.id) ? ", nécessaire : il héberge votre site" : ""}`)]),
        refaire: () => btn("data-voie", "refaire", v === "refaire", rec === "refaire", "Le refaire sur un modèle", `<small>dès</small> ${fmt(exDes)}`, "Design et migration · mise en ligne en sus",
          `Un modèle pensé pour votre métier, hébergé chez nous. On récupère vos textes et vos photos.${fs.length ? ` Ensuite, ${fs.length > 1 ? "les forfaits" : "le forfait"} ${fs.map(f => f.nom).join(" et ")} : ${fmt(mens)}/mois.` : ""}`),
        etude: () => btn("data-voie", "etude", v === "etude", rec === "etude", "Une étude de votre site", "Soumission en 24 h", "Rien à payer d'ici là", EXI.etude)
      };
      const choix = (html ? ["demenager", "refaire"] : ["refaire", "etude"]).sort((a, c) => (c === rec) - (a === rec));   // la recommandée d'abord (cellulaire)
      const honnete = html ? "" : b.id === "google" ? b.ailleurs : P.pourquoi;
      R.innerHTML = (honnete ? `<p class="ex-hon"><b>À savoir.</b> ${esc(honnete)}</p>` : `<p class="cfg-reco"><b>Bonne nouvelle : un site en fichiers HTML se déménage tel quel.</b> On le copie chez nous, à votre nom, sans toucher à ses textes ni à son design. S'il a un formulaire, on ajoute la politique de confidentialité et l'avis sous le formulaire, comme le demande la Loi 25.</p>`)
        + `<h3>${html ? "Votre choix" : "Deux façons d'avancer"}</h3><div class="cfg-gammes cfg-ex-voies">${choix.map(c => cartes[c]()).join("")}</div>`
        + (v === "demenager" ? `<div class="ex-incl"><h4>Compris dans le déménagement</h4><ul>${EXI.demenagement.map(x => `<li>${CK}${esc(x)}</li>`).join("")}</ul><p>${esc(EXI.verification)}</p></div>` : "")
        + (v === "refaire" ? `<p class="hint ex-suite">Prochaine étape : la gamme de votre nouveau site, puis la mise en ligne.</p>` : "")
        + (v === "etude" ? `<p class="hint ex-suite">Prochaine étape : vos coordonnées. On vous écrit d'ici 24 h, avec le prix exact.</p>` : "");
    },
    marqueBoite() {
      const s = this.st, el = $("#cfgBrand");
      if (s.marque && s.marque.design && window.LMSMarque) {
        const f = FM[s.marque.forfait];
        el.innerHTML = `${LMSMarque.logo(s.marque.design, "clair", { slogan: false })}<p>${this.exemple() ? "<b>Ce logo porte encore le nom d'exemple.</b> Personnalisez-le dans le créateur de marque : c'est gratuit et vos choix restent ici." : `Votre logo du créateur de marque · <b>${esc(f.nom)}</b> (${fmt(f.prix)})`}</p><a href="${RACINE}marque/">${this.exemple() ? "Personnaliser mon logo" : "Modifier"}</a>${s.depart === "marque" ? "" : "<button type=\"button\" data-retirer>Retirer</button>"}`;
        el.classList.toggle("warn", this.exemple());
      } else {
        el.classList.remove("warn");
        el.innerHTML = `<p>Pas encore de logo ? Créez-le à l'écran dans le créateur de marque. Les fichiers sont offerts dès ${fmt(FM.kit.prix)}.</p><a href="${RACINE}marque/">Ouvrir le créateur</a>`;
      }
    },
    resume() {
      const s = this.st, k = this.totaux(), t = T[s.depart], etu = this.etudeOpts();
      this.rass(k);
      const exm = this.exMode(), exH = s.depart === "existant" ? exHote(exUrl(s.existant.url) || "") : "";
      if (!s.depart || (s.depart === "existant" && !exm)) {
        this.sum.innerHTML = `<span class="kicker">Votre projet</span><p class="sum-vide">${s.depart === "existant" ? `Votre site actuel${exH ? ` (${esc(exH)})` : ""} : dites-nous ce que vous voulez en faire, ${CAT.solde.termine ? "le prix" : "le prix de lancement"} s'affiche ici, en direct.` : `Choisissez un modèle, le sur mesure, votre site actuel ou seulement votre marque : ${CAT.solde.termine ? "le prix" : "le prix de lancement"} s'affiche ici, en direct.`}</p>`;
        this.mini.innerHTML = `<small>Votre total s'affiche ici</small>`; this.mini.removeAttribute("aria-label"); return;
      }
      if (exm === "etude") {
        this.sum.innerHTML = `<span class="kicker">Votre projet</span><div class="sum-t"><span class="ph0"></span><div><b>Étude de votre site</b><span>${esc(exH || "Site actuel")}</span></div></div>
          <div class="sum-pay is-etude"><span>Soumission en 24 h</span><small>${esc(EXI.etude)}</small></div>
          <p class="sum-n">On vous propose la meilleure option pour votre site, avec le prix exact. Rien à payer avant d'avoir lu votre soumission.</p>`;
        this.mini.innerHTML = `<b>Sur étude</b><small>soumission en 24 h</small>`; this.mini.setAttribute("aria-label", "Sur étude : soumission en 24 h. Voir le détail.");
        if (this.pret) { clearTimeout(this.tl); this.tl = setTimeout(() => { this.live.textContent = "Sur étude : soumission en 24 h, rien à payer d'ici là."; }, 700); }
        return;
      }
      const d0 = s.marque && s.marque.design && window.LMSMarque;
      const vig = t ? `<img src="${U(t.apercu.photos[0], 200)}" alt="">` : d0 ? `<span class="ph0 ph-logo">${LMSMarque.logo(s.marque.design, "fonce", { slogan: false })}</span>` : `<span class="ph0"></span>`;
      const titre = t ? t.metier : s.depart === "sur-mesure" ? "Site sur mesure" : exm === "refaire" ? "Votre site, refait" : exm ? "Votre site chez nous" : "Image de marque";
      const sous = t ? t.type : s.depart === "sur-mesure" ? "À partir de vos références" : exm ? (exH || "Site actuel") : "Créateur de marque";
      const pay = !k.site
        ? `<div class="sum-pay"><span>À payer à la commande</span><b>${fmtC(k.premierC)}</b><small>taxes incluses${s.marque && s.marque.forfait === "kit" ? " · fichiers à télécharger tout de suite" : exm ? " · remboursé si votre site ne peut pas déménager tel quel" : ""}</small></div>`
        : etu.length
          ? `<div class="sum-pay is-etude"><span>Option sur étude</span><small>${esc(etu.map(o => OPT[o].nom).join(", "))} : on confirme le prix et on vous envoie la soumission en 24 h, avant tout paiement.</small></div>`
          : `<div class="sum-pay"><span>Aujourd'hui : dépôt de 50 %</span><b>${fmtC(k.premierC)}</b><small>taxes incluses · le solde (${fmtC(k.resteC)}) seulement quand vous approuvez votre site</small></div>`;
      this.sum.innerHTML = `<span class="kicker">Votre projet</span>
        <div class="sum-t">${vig}<div><b>${esc(titre)}</b><span>${esc(sous)}</span></div></div>
        <ul class="sum-l">${k.lignes.map(([n, p, r]) => `<li><span>${esc(n)}</span><span>${fmt(p)}</span></li>`).join("")}${exm && exH ? `<li><span>Domaine actuel : ${esc(exH)}</span><span>gardé</span></li>` : s.domaine && k.site ? `<li><span>Domaine : ${esc(s.domaine)}</span><span>inclus</span></li>` : ""}</ul>
        <div class="sum-sep"></div>
        ${k.eco > 0 ? `<div class="sum-eco"><span>Vous économisez${regLigne(k.reg)}</span><b>${fmt(k.eco)}</b><em>−${pct(k.base, k.reg)} %</em></div>` : ""}
        <div class="sum-tot"><span>Total avant taxes</span><b id="sumTot">${fmt(this.affiche ?? k.base)}</b></div>
        <p class="sum-n">${s.region === "ON" ? "TVH" : "TPS + TVQ"} : ${fmtC(k.txC)} · Total avec taxes : ${fmtC(k.totalC)}</p>
        ${pay}
        ${k.mens ? `<div class="sum-m"><span>Ensuite, par mois<small>dès la mise en ligne · sans engagement</small></span><b>${fmt(k.mens)}<small> + taxes</small></b></div>` : ""}
        <p class="sum-n">${CAT.solde.termine ? "" : `Prix de lancement en vigueur jusqu'au ${esc(CAT.solde.fin_texte)}. `}${k.des ? "Les options « dès » sont confirmées dans la soumission. " : ""}Rien à payer avant d'avoir lu votre soumission.</p>`;
      this.compter(k.base);
      const depot = k.site && !etu.length ? ` · dépôt ${fmtC(k.premierC)}` : k.site ? " · sur étude" : "";
      this.mini.innerHTML = `<b>${fmt(k.base)}</b><small>avant taxes<span class="mini-d">${depot}</span></small>`;
      this.mini.setAttribute("aria-label", `Total ${fmt(k.base)} avant taxes${depot}. Voir le détail.`);
      if (this.pret) {
        const msg = TY.fr(`Total avant taxes : ${fmt(k.base)}.` + (k.site && !etu.length ? ` Dépôt aujourd'hui : ${fmtC(k.premierC)}, taxes incluses.` : ""));   // tel qu'affiché : même texte, pas d'annonce en double
        clearTimeout(this.tl); this.tl = setTimeout(() => { if (this.live.textContent !== msg) this.live.textContent = msg; }, 700);
      }
    },
    // réassurance près du bouton final : seulement ce qui est vrai pour ce panier
    rass(k = this.totaux()) {
      const s = this.st, el = $("#cfgRass"); if (!el) return;
      const exm = this.exMode();
      if (!s.depart || (s.depart === "existant" && !exm)) { el.innerHTML = ""; return; }
      const etu = this.etudeOpts(), g = GAM[s.gamme], f = s.marque && FM[s.marque.forfait], L = [];
      if (exm === "etude") {
        L.push(["Aucun paiement aujourd'hui", EXI.etude], ["Votre site actuel ne bouge pas", "Rien ne change tant que vous n'avez pas accepté la soumission."]);
        el.innerHTML = `<h4>Avant d'envoyer</h4><ul>${L.map(([b, x]) => `<li><b>${esc(b)}</b><span>${esc(x)}</span></li>`).join("")}</ul>`; return;
      }
      if (exm === "demenager") {
        const m = MEL[(this.exBut() || {}).mise_en_ligne];
        L.push([`Paiement à la commande : ${fmtC(k.premierC)}`, "Taxes incluses, payé sur votre soumission. Remboursé en entier si votre site ne peut pas déménager tel quel."]);
        if (m) L.push([m.delai, "Après la réception de vos accès (domaine et fichiers). Votre site actuel reste en ligne jusque-là."]);
      } else if (k.site && etu.length) L.push(["Aucun paiement aujourd'hui", `Votre projet comprend une option sur étude (${etu.map(o => OPT[o].nom).join(", ")}) : vous recevez votre soumission en 24 h, avec le prix confirmé.`]);
      else if (k.site) L.push([`Dépôt de 50 % : ${fmtC(k.premierC)}`, "Taxes incluses, payé sur votre soumission. Le solde, seulement quand vous approuvez votre site, avant sa mise en ligne."]);
      else L.push([`Paiement à la commande : ${fmtC(k.premierC)}`, "Taxes incluses, payé sur votre soumission." + (f && f.id === "kit" ? " Vos fichiers se téléchargent tout de suite après." : "")]);
      if (exm === "demenager") { /* délai déjà dit */ } else if (k.site) L.push([`Prêt en ${g.delai}`, `Après le dépôt et la réception de vos textes et photos, avec ${pluriel(g.corrections, "série")} de corrections incluse${g.corrections > 1 ? "s" : ""}.`]);
      else if (f && f.id !== "kit") L.push([f.delai, f.inclus.join(" · ") + "."]);
      L.push(["Paiement sécurisé par Stripe", "Carte de crédit, Apple Pay ou Google Pay. Nous ne voyons jamais votre numéro de carte."]);
      L.push(["Taxes affichées", `${s.region === "ON" ? "TVH" : "TPS et TVQ"} : ${fmtC(k.txC)}, pour un total de ${fmtC(k.totalC)}.`]);
      if (k.mens) L.push(["Forfaits mensuels sans engagement", `${fmt(k.mens)} par mois avant taxes, à partir de la mise en ligne. Annulables en tout temps, sans frais.`]);
      el.innerHTML = `<h4>Avant d'envoyer</h4><ul>${L.map(([b, x]) => `<li><b>${esc(b)}</b><span>${esc(x)}</span></li>`).join("")}</ul>`;
    },
    compter(v) {
      const from = this.affiche ?? v, t0 = performance.now(), el = () => $("#sumTot");
      this.affiche = from; cancelAnimationFrame(this.raf);
      if (RM || from === v) { this.affiche = v; el() && (el().textContent = fmt(v)); return; }
      const pas = now => { const p = clamp((now - t0) / 650), x = lerp(from, v, E.expo(p)); this.affiche = x; el() && (el().textContent = fmt(x)); if (p < 1) this.raf = requestAnimationFrame(pas); else this.affiche = v; };
      this.raf = requestAnimationFrame(pas);
    },
    sauver() { try { localStorage.setItem(CLE, JSON.stringify({ v: CAT.version, p: SCHEMA, st: this.st })); } catch (e) { /* stockage indisponible */ } },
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
    // Message d'attente rassurant (pas une erreur) dans la barre du bas.
    attente(m) { this.err.classList.toggle("info", !!m); this.err.setAttribute("role", m ? "status" : "alert"); this.err.textContent = m || ""; },
    async envoyer() {
      if (this.envoi) return;                     // jamais deux envois à la fois (double clic, bouton « Réessayer »)
      const s = this.st, f = this.form, k = this.totaux(), t = T[s.depart], site = k.site, etu = this.etudeOpts();
      // options facturées (sans celles que la gamme comprend) ; comprises dans la gamme mais retirées par le client (production : sans elles)
      const fact = site ? this.optsFact() : [], incG = site ? inclG(s) : [], incRet = site ? this.inclRet() : [];
      const v = n => (f[n] ? f[n].value.trim() : "");
      const refs = [1, 2, 3].map(i => this.url(v("ref" + i))).filter(Boolean);
      // « J'ai déjà un site » : adresse, but, plateforme et voie ; le serveur chiffre avec les mêmes règles (stripe.js › modeExistant)
      const exm = this.exMode(), exb = this.exBut(), exu = s.depart === "existant" ? exUrl(s.existant.url) : null, exh = exu ? exHote(exu) : "";
      const dem = exm === "demenager" ? exb : null;
      const depart = t ? `${t.metier} : ${t.type}` : s.depart === "sur-mesure" ? "Sur mesure"
        : s.depart === "existant" ? `${EXI.titre} : ${exb ? exb.nom : "?"}${exm === "etude" ? " · étude" : exm === "refaire" && s.existant.but !== "refaire" ? " · refait sur un modèle" : ""}` : "Seulement ma marque";
      const d = s.marque && s.marque.design, tel = v("telephone");
      const marqueTxt = s.marque ? `${FM[s.marque.forfait].nom} (${fmt(FM[s.marque.forfait].prix)})` + (d ? ` · logo « ${d.nom} », style ${d.perso}, symbole ${d.sym}${d.sym === "icone" ? " " + d.ico : ""}, disposition ${d.lay}, couleurs ${d.couleurs.ink} / ${d.couleurs.ac} / ${d.couleurs.paper}` : "") : "Aucune";
      const message = [v("message"), exu ? `Site actuel : ${exu}` : "", tel ? `Téléphone : ${tel}` : ""].filter(Boolean).join("\n\n");
      const donnees = {
        entreprise: v("entreprise"), nom: v("nom"), contact: v("courriel"), telephone: tel, site_web: v("site_web"), metier: depart, message, options: fact.map(o => OPT[o].nom).join(", "),
        projet: { ref: "", version: CAT.version, date: "", depart: s.depart,
          ...(s.depart === "existant" ? { existant: { url: exu, but: s.existant.but, plateforme: s.existant.plateforme,
            voie: s.existant.but !== "refaire" && ["refaire", "etude"].includes(exm) ? exm : null } } : {}),
          gamme: site ? s.gamme : null, options: fact, ...(incG.length ? { inclus_retires: incRet } : {}), ...(site && avanceeG(s) ? { avancee: avanceeG(s) } : {}), mise_en_ligne: site ? s.mel : dem ? dem.mise_en_ligne : null, domaine: site || dem ? s.domaine || null : null,
          forfaits_mensuels: site ? s.plans : dem ? (dem.forfaits || []) : [], marque: exm && exm !== "refaire" ? null : s.marque, references: refs, aime: { choix: s.likes, texte: v("aime") }, region: s.region, ...(/^[A-HJ-NP-Z2-9]{8}$/.test((window.LMSMemo && window.LMSMemo.lire("lms-parrain")) || "") ? { parrain: window.LMSMemo.lire("lms-parrain") } : {}), telephone: tel || null, totaux: { avant_taxes: k.base, regulier: k.reg, economie: k.eco, taxes: k.txC / 100, total: k.totalC / 100, mensuel: k.mens } }
      };
      const re = this.refEnvoi(donnees), code = re.ref;
      donnees.projet.ref = code; donnees.projet.date = re.date;
      const lignes = [
        `Demande ${code}`, "",
        `Entreprise : ${v("entreprise")}`, `Nom : ${v("nom")}`, `Courriel : ${v("courriel")}`, tel ? `Téléphone : ${tel}` : "", `Province de l'entreprise : ${s.region === "ON" ? "Ontario" : "Québec"}`, "",
        `Point de départ : ${depart}`,
        exu ? `Site actuel : ${exu} (${EXP[s.existant.plateforme] ? EXP[s.existant.plateforme].nom : "plateforme non précisée"})` : "",
        site ? `Design : gamme ${GAM[s.gamme].nom} (${fmt(GAM[s.gamme].prix)})` : "",
        site ? `Options : ${fact.map(o => OPT[o].nom).join(", ") || "aucune"}` : "",
        incG.length ? `Compris dans le ${GAM[s.gamme].nom} : ${incG.map(o => OPT[o].nom + (incRet.includes(o) ? " (retirée : " + sansInclus(s.gamme, o).replace(/\.$/, "").toLowerCase() + ")" : "")).join(", ")}` : "",
        site && t && t.inclus.some(o => OPT[o] && !fact.includes(o) && !incG.includes(o)) ? `Options du modèle retirées : ${t.inclus.filter(o => OPT[o] && !fact.includes(o) && !incG.includes(o)).map(o => OPT[o].nom).join(", ")}` : "",
        site ? `Mise en ligne : ${MEL[s.mel].nom} (${fmt(MEL[s.mel].prix)})` : dem && MEL[dem.mise_en_ligne] ? `Mise en ligne : ${MEL[dem.mise_en_ligne].nom} (${fmt(MEL[dem.mise_en_ligne].prix)})` : "",
        site && !exu ? `Domaine souhaité : ${s.domaine || "à choisir"}` : "",
        site ? `Forfaits mensuels : ${s.plans.map(p => PL[p].nom).join(", ") || "aucun"}` : dem ? `Forfaits mensuels : ${(dem.forfaits || []).map(p => PL[p].nom).join(", ")}` : "",
        `Marque : ${marqueTxt}`,
        `Références : ${refs.join("  ") || "aucune"}`,
        `Ce que j'aime : ${[...s.likes, v("aime")].filter(Boolean).join(" · ") || "-"}`,
        `Message : ${v("message") || "-"}`, "",
        `Total avant taxes : ${fmt(k.base)}${k.eco > 0 ? ` (prix de lancement jusqu'au ${CAT.solde.fin_texte} ; ${REG_LIBELLE.toLowerCase()} : ${fmt(k.reg)}, économie de ${fmt(k.eco)})` : ""}`,
        k.mens ? `Ensuite : ${fmt(k.mens)} par mois` : ""
      ].filter(x => x !== "");
      const texte = lignes.join("\n");
      const g = site ? GAM[s.gamme] : null, fm = s.marque ? FM[s.marque.forfait] : null;
      const kitSeul = s.depart === "marque" && !!s.marque && s.marque.forfait === "kit";
      const r = { envoye: false, lien: "", etude: false, erreur: "", ref: code, kind: site ? "site" : s.depart === "existant" ? "existant" : kitSeul ? "kit" : "marque",
        premierC: k.premierC, resteC: k.resteC, delai: g ? g.delai : fm ? fm.delai : dem && MEL[dem.mise_en_ligne] ? MEL[dem.mise_en_ligne].delai : "", corr: g ? g.corrections : 0, etu: etu.map(o => OPT[o].nom), hote: exh, prop: fm && fm.propositions ? fm.propositions : 0 };
      if (CONFIG.endpoint) {
        this.envoi = true; this.next.disabled = true; this.next.setAttribute("aria-busy", "true");
        this.next.innerHTML = '<span class="l-l">Envoi en cours…</span><span class="l-c">Envoi…</span>';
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
        this.attente(""); this.envoi = false; this.next.disabled = false; this.next.removeAttribute("aria-busy"); this.etapes();
      }
      // Échec : jamais d'ouverture automatique du courriel ; l'écran de fin offre « Réessayer l'envoi » (même référence) et un lien courriel.
      const mailto = `mailto:${CONFIG.courriel}?subject=${encodeURIComponent(`Demande ${code} · ${v("entreprise")}`)}&body=${encodeURIComponent(texte)}`;
      if (r.envoye) { try { sessionStorage.setItem(CLE_ENVOI, JSON.stringify({ ...r, t: Date.now() })); } catch (e) { /* stockage indisponible */ } }
      this.fin(r, { prenom: v("nom").split(/\s+/)[0], courriel: v("courriel"), texte, mailto });
    },
    // retour arrière depuis la soumission (même onglet) : on retrouve l'écran de fin et son lien
    reprendre() {
      if (this.neuf) { try { sessionStorage.removeItem(CLE_ENVOI); } catch (e) { /* stockage indisponible */ } return; }
      try {
        const r = JSON.parse(sessionStorage.getItem(CLE_ENVOI) || "null");
        if (r && r.envoye && Date.now() - r.t < 864e5 && RE_REF.test(r.ref || "") && (!r.lien || RE_SOUM.test(r.lien)) && ["site", "kit", "marque", "existant"].includes(r.kind)) this.fin(r, {}, true);
      } catch (e) { /* stockage indisponible ou illisible */ }
    },
    fin(r, c = {}, repris = false) {
      const done = $("#cfgDone");
      const merci = c.prenom ? `Merci, ${esc(c.prenom)} !` : "Merci !";
      const a = c.courriel ? ` à <b>${esc(c.courriel)}</b>` : "";
      const P = n => Number.isFinite(n) ? fmtC(n) : "";
      const corr = r.corr ? `, avec ${pluriel(r.corr, "série")} de corrections` : "";
      const etapes = L => `<h4 class="done-h">La suite</h4><ol class="done-steps">${L.map(([b, x], i) => `<li${i === 0 ? ' class="on"' : ""}><span class="ds-n" aria-hidden="true">${i + 1}</span><div><b>${b}</b><span>${x}</span></div></li>`).join("")}</ol>`;
      let kicker, titre, intro, cta = "", note = "", suite = "";
      if (!r.envoye) {
        kicker = `Envoi à terminer · <span class="nw">${esc(r.ref)}</span>`; titre = `Presque fini${c.prenom ? ", " + esc(c.prenom) : ""}.`;
        intro = `L'envoi n'a pas pu se terminer${r.erreur ? ` : ${esc(r.erreur)}` : " (connexion lente ou interrompue)"}. Vos choix sont gardés : réessayez l'envoi. Votre demande garde le même numéro, elle ne sera pas reçue en double. Vous pouvez aussi nous l'envoyer par courriel ; on vous répond en moins de 24 h.`;
        cta = `<button type="button" class="btn btn-big" id="cfgRetry">Réessayer l'envoi${AR}</button>${c.mailto ? `<a class="btn btn-o" href="${esc(c.mailto)}">Envoyer par courriel</a>` : ""}`;
      } else if (r.etude && r.kind === "existant") {
        kicker = `Demande reçue · <span class="nw">${esc(r.ref)}</span>`; titre = `${merci} On regarde votre site.`;
        intro = `On examine ${r.hote ? `<b>${esc(r.hote)}</b>` : "votre site actuel"} : comment il est fait, ce qu'on peut reprendre et la meilleure façon d'avancer. Votre soumission arrive d'ici 24 h${a}, avec le prix exact. Aucun paiement avant que vous l'ayez acceptée.`;
        suite = etapes([["On regarde votre site", "D'ici 24 h, on vous dit ce qui est possible et à quel prix."], ["Vous recevez votre soumission", "Par courriel, avec un seul lien. Si elle vous convient, vous payez en ligne."], ["On s'occupe du reste", "Votre site actuel reste en ligne jusqu'au changement."]]);
      } else if (r.etude) {
        kicker = `Projet reçu · <span class="nw">${esc(r.ref)}</span>`; titre = `${merci} On étudie votre projet.`;
        intro = `${r.etu && r.etu.length ? `Votre projet comprend ${esc(r.etu.join(", "))}, qui demande une étude.` : "Votre projet demande une courte étude."} On vous envoie votre soumission d'ici 24 h${a}, avec le prix confirmé. Aucun paiement avant que vous l'ayez acceptée.`;
        suite = etapes([["On étudie votre projet", "D'ici 24 h, on confirme ce qu'il faut et le prix exact."], ["Vous recevez votre soumission", "Par courriel. Si elle vous convient, vous payez le dépôt de 50 % en ligne."], ["Questionnaire, aperçu, mise en ligne", "Vos textes et photos, l'aperçu de votre site, puis la mise en ligne à votre approbation."]]);
      } else if (r.lien && r.kind === "kit") {
        kicker = `Trousse prête · <span class="nw">${esc(r.ref)}</span>`; titre = `${merci} Votre Trousse de marque est prête.`;
        intro = `Acceptez la soumission, payez en ligne (${P(r.premierC)} taxes incluses) et téléchargez vos fichiers tout de suite.`;
        cta = `<a class="btn btn-big" href="${esc(r.lien)}">Payer et télécharger ma trousse${AR}</a>`; note = `${STRIPE} Vous recevez aussi votre soumission par courriel.`;
        suite = etapes([["Vérifier", "Relisez votre soumission : la trousse, les taxes et le total."], ["Accepter", "L'adresse de votre entreprise (pour la facture), puis « J'accepte » : nos conditions de service s'appliquent."], ["Payer", `${P(r.premierC)} taxes incluses, sur la page sécurisée de Stripe.`], ["Télécharger", esc(FM.kit.inclus.join(" · ")) + "."]]);
      } else if (r.lien && r.kind === "existant") {
        kicker = `Soumission prête · <span class="nw">${esc(r.ref)}</span>`; titre = `${merci} Votre soumission est prête.`;
        intro = `Elle reprend exactement votre commande : <b>${P(r.premierC)}</b> taxes incluses, payable en ligne. Les mensualités commencent seulement à la mise en ligne.`;
        cta = `<a class="btn btn-big" href="${esc(r.lien)}">Voir ma soumission et payer${AR}</a>`; note = `${STRIPE} Vous recevez aussi votre soumission par courriel ; elle reste valide 30 jours.`;
        suite = etapes([["Vérifier", "Relisez votre soumission : chaque ligne, les taxes et les mensualités."], ["Accepter", "L'adresse de votre entreprise (pour la facture), puis « J'accepte » : nos conditions de service s'appliquent."], ["Payer", `${P(r.premierC)} taxes incluses, sur la page sécurisée de Stripe.`],
          ["On déménage votre site", `On vous écrit pour l'accès à votre domaine${r.hote ? ` (${esc(r.hote)})` : ""}. ${r.delai ? esc(r.delai) + " après vos accès" : "En ligne rapidement"} ; votre site actuel reste en ligne jusque-là.`]]);
      } else if (r.lien && r.kind === "marque") {
        kicker = `Soumission prête · <span class="nw">${esc(r.ref)}</span>`; titre = `${merci} Votre soumission est prête.`;
        intro = `Elle reprend exactement votre commande : ${P(r.premierC)} taxes incluses, payable en ligne.`;
        cta = `<a class="btn btn-big" href="${esc(r.lien)}">Voir ma soumission et payer${AR}</a>`; note = `${STRIPE} Vous recevez aussi votre soumission par courriel ; elle reste valide 30 jours.`;
        suite = etapes([["Vérifier", "Relisez votre soumission : chaque ligne, les taxes et le total."], ["Accepter", "L'adresse de votre entreprise (pour la facture), puis « J'accepte » : nos conditions de service s'appliquent."], ["Payer", `${P(r.premierC)} taxes incluses, sur la page sécurisée de Stripe.`], ["Questionnaire de marque", `5 minutes, juste après le paiement. Puis ${r.prop ? r.prop + " propositions" : "vos propositions"} en ${esc(r.delai)}, à partir de votre création, et vos corrections. Vous approuvez : vos fichiers arrivent par un lien de téléchargement privé.`]]);
      } else if (r.lien) {
        kicker = `Soumission prête · <span class="nw">${esc(r.ref)}</span>`; titre = `${merci} Votre soumission est prête.`;
        intro = `Elle reprend exactement votre projet. Pour commencer, payez le dépôt de 50 % : <b>${P(r.premierC)}</b> taxes incluses. Le solde, seulement quand votre site vous plaît.`;
        cta = `<a class="btn btn-big" href="${esc(r.lien)}">Voir ma soumission et payer le dépôt${AR}</a>`; note = `${STRIPE} Vous recevez aussi votre soumission par courriel ; elle reste valide 30 jours.`;
        suite = etapes([["Vérifier", "Relisez votre soumission : chaque ligne, les taxes et le dépôt."], ["Accepter", "L'adresse de votre entreprise (pour la facture), puis « J'accepte » : nos conditions de service s'appliquent."], ["Payer le dépôt", `${P(r.premierC)} taxes incluses, sur la page sécurisée de Stripe.`], ["Questionnaire", `Vos textes, vos services et vos photos. Puis l'aperçu de votre site en ${esc(r.delai)}${corr}.`]])
          + `<p class="done-apres">Ensuite, vous payez le solde (${P(r.resteC)}) seulement quand vous approuvez votre site, et on le met en ligne à votre nom.</p>`;
      } else {
        kicker = `Demande reçue · <span class="nw">${esc(r.ref)}</span>`; titre = merci;
        intro = `Votre demande est bien reçue. On vous envoie votre soumission${a}, en général en moins de 48 h. Vous pourrez alors la payer en ligne.`;
        suite = r.kind === "existant"
          ? etapes([["Recevez votre soumission", "Par courriel, avec le prix exact."], ["Payez en ligne", STRIPE], ["On s'occupe de votre site", "Votre site actuel reste en ligne jusqu'au changement."]])
          : r.kind === "site"
          ? etapes([["Recevez votre soumission", "Par courriel, avec le prix exact."], ["Payez le dépôt de 50 %", STRIPE], ["Envoyez vos textes et photos", `Puis recevez l'aperçu de votre site${r.delai ? `, prêt en ${esc(r.delai)}` : ""}.`], ["Approuvez et mettez en ligne", "Vous payez le solde seulement quand le site vous plaît."]])
          : etapes([["Recevez votre soumission", "Par courriel, avec le prix exact."], ["Payez votre commande", STRIPE], ["Recevez vos fichiers", r.kind === "kit" ? "À télécharger tout de suite après le paiement." : `${esc(r.delai)}, à partir de votre création.`]]);
      }
      const sec = [r.lien ? '<button type="button" class="btn btn-o" id="cfgCopyLien">Copier le lien</button>' : "", c.texte ? '<button type="button" class="btn btn-o" id="cfgCopy">Copier le résumé</button>' : "", '<button type="button" class="btn btn-o" id="cfgEdit">Modifier ma demande</button>'].join("");
      $$(".cfg-pane, .cfg-nav, .cfg-top").forEach(x => x.hidden = true);
      done.hidden = false;
      done.innerHTML = `<span class="kicker">${kicker}</span><h3>${titre}</h3><p class="done-intro">${intro}</p>
        ${cta ? `<div class="ctas done-cta">${cta}</div>` : ""}${note ? `<p class="done-note">${note}</p>` : ""}
        ${suite}<div class="ctas ctas-2">${sec}</div>`;
      const copier = (id, val, ok) => { const b = $("#" + id); b && b.addEventListener("click", () => { navigator.clipboard && navigator.clipboard.writeText(val).then(() => { b.textContent = ok; }, () => {}); }); };
      copier("cfgCopyLien", r.lien, "Lien copié"); copier("cfgCopy", c.texte || "", "Résumé copié");
      const ret = $("#cfgRetry"); if (ret) ret.addEventListener("click", () => { if (this.envoi || ret.disabled) return; ret.disabled = true; this.rouvrir(); this.envoyer(); });
      $("#cfgEdit").addEventListener("click", () => { try { sessionStorage.removeItem(CLE_ENVOI); } catch (e) { /* stockage indisponible */ } this.rouvrir(); this.aller("coords", { defil: true }); });
      if (!repris) {
        const rt = done.getBoundingClientRect(), off = desk() ? 96 : 80;
        if (rt.top < off || rt.top > innerHeight * .5) scrollTo({ top: Math.max(0, scrollY + rt.top - off), behavior: RM ? "auto" : "smooth" });
        done.focus({ preventScroll: true });
      }
    },
    rouvrir() { $("#cfgDone").hidden = true; $$(".cfg-nav, .cfg-top, .cfg-pane").forEach(x => x.hidden = false); }
  };

  /* ------------------------------------------------------------ liens d'action */
  function actions() {
    document.addEventListener("click", e => {
      const v = e.target.closest("[data-voir]"); if (v) { e.preventDefault(); mdOuvrir(v.dataset.voir); return; }
      if (!CF.form) {     // configurateur sur /soumission/ : le lien y mène, avec le domaine vérifié sur cette page
        const ml = e.target.closest("a[data-mel]"), d = MEMO.lire("lms-domaine");
        if (ml && d && !/[?&]domaine=/.test(ml.href)) ml.href += (ml.href.includes("?") ? "&" : "?") + "domaine=" + encodeURIComponent(d);
        return;
      }
      // chaque appel à l'action mène directement à la bonne étape du configurateur
      const p = e.target.closest("[data-pick]"); if (p) { e.preventDefault(); CF.choisir(p.dataset.pick, true); return; }
      const g = e.target.closest("[data-gamme]"); if (g) { e.preventDefault(); CF.gamme(g.dataset.gamme); CF.aller(CF.st.depart ? "design" : "depart", { defil: true, force: true }); return; }
      const m = e.target.closest("[data-marque]"); if (m) { CF.marque(m.dataset.marque); return; }
      const ml = e.target.closest("[data-mel]"); if (ml) { CF.melChoisir(ml.dataset.mel); }
    });
    DOMS.brancher($("#domForm"), $("#domIn"), $("#domBtn"), $("#domR"), d => CF.domaine(d));
    const pj = $("#promoJ");
    if (pj) { const j = Math.ceil((new Date(CAT.solde.fin + "T23:59:59") - new Date()) / 864e5); pj.textContent = j > 0 ? `${j} jours` : ""; if (j <= 0) $(".promo").hidden = true; }
    const pi = $("#persoNom");
    if (pi) { let to; pi.addEventListener("input", () => { clearTimeout(to); to = setTimeout(() => personnaliser(pi.value), 280); }); }
    // lien de prospection : gardé dans l'onglet comme un nom tapé (et la ville, le modèle) pour la suite du parcours.
    // Autre entreprise que la dernière de l'onglet : le domaine vérifié pour l'autre (s'il ne va pas avec ce nom) est oublié.
    if (PROSPECT.nom && PROSPECT.nom !== texteLibre(MEMO.lire("lms-nom"))) { const dm = MEMO.lire("lms-domaine"); if (dm && !DOMS.candidats(PROSPECT.nom).includes(dm)) MEMO.ecrire("lms-domaine", ""); }
    // nouveau lien d'aperçu (ailleurs que sur /soumission/, qui note le sien) : son modèle l'emporte sur un projet plus ancien
    if (PROSPECT.modele && !CF.form) LIEN.noter(PROSPECT.modele, PROSPECT.nom);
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
    mfInit(); apparitions(); entete(); heroInit(); shInit(); spInit(); mdInit(); CF.init(); actions();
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
