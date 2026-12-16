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
  const BARRE = (p, r) => (r > p ? ` <s>${fmt(r)}</s>` : "");
  CONFIG.courriel = CAT.contact.courriel;
  CONFIG.endpoint = /^https:\/\//.test(CAT.contact.endpoint || "") ? CAT.contact.endpoint : "";
  const T = Object.fromEntries(CAT.templates.map(t => [t.id, t]));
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
  const NB = "\u00a0";
  const fmt = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NB) + "\u00a0$";
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const mqDesk = matchMedia("(min-width:980px)");
  const desk = () => mqDesk.matches;
  const idle = f => (window.requestIdleCallback || (cb => setTimeout(cb, 60)))(f);
  const docTop = el => el.getBoundingClientRect().top + scrollY;
  const prixTpl = t => GAM[t.gamme].prix + t.inclus.reduce((a, o) => a + OPT[o].prix, 0);
  const regTpl = t => GAM[t.gamme].regulier + t.inclus.reduce((a, o) => a + OPT[o].regulier, 0);
  const pct = (p, r) => r ? Math.round((1 - p / r) * 100) : 0;
  const U = LMSApercus.U;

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
  function peindre(m) {
    const o = m.opts.marque ? { ...m.opts } : (NOM ? { marque: { nom: NOM } } : {});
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
    NOM = nom.trim().slice(0, 30);
    TOUS.forEach(m => { if (!m.opts.marque) { peindre(m); ajuster(m); } });
    const dom = NOM ? LMSMarque.slug(NOM) : "";
    $$(".show-stage .url, .hero-frame .url, .shop-stage .url").forEach(u => { u.dataset.def = u.dataset.def || u.textContent; u.textContent = dom || u.dataset.def; });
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
        n.textContent.split(/(\s+)/).forEach(p => { if (!p) return; f.appendChild(/^\s+$/.test(p) ? document.createTextNode(" ") : mot(document.createTextNode(p))); });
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
    H.el = $(".hero"); H.pin = $(".hero-pin"); H.fr = $(".hero-frame"); H.D = $("#heroD");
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
  function heroMonterSuivants() { heroPrep(1); }
  function heroLayout() {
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
  function mqLayout() { MQ.el = $(".marquee"); MQ.t = $$(".mq-t").map(el => ({ el, half: el.scrollWidth / 2 })); MQ.top = docTop(MQ.el); MQ.h = MQ.el.offsetHeight; }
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
    MF.el.innerHTML = MF.el.textContent.trim().split(/\s+/).map(w => `<span class="w${cles.has(w.replace(/[^\p{L}]/gu, "").toLowerCase()) ? " k" : ""}">${esc(w)}</span>`).join(" ");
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
    SH.el = $("#templates"); SH.chaps = $$(".chap"); SH.rail = $$(".show-rail a");
    SH.D = $("#stageD"); SH.P = $("#stageP"); SH.url = $("#stageUrl"); SH.n = $("#stageN"); SH.prog = $(".stage-prog");
    $$(".filters button").forEach(b => b.addEventListener("click", () => {
      $$(".filters button").forEach(x => x.classList.toggle("on", x === b));
      const f = b.dataset.f;
      SH.rail.forEach(a => a.classList.toggle("dim", f !== "tous" && a.dataset.cat !== f));
      const c = SH.chaps.find(x => f === "tous" || x.dataset.cat === f);
      if (c) scrollTo({ top: docTop(c) - (desk() ? 0 : 70), behavior: RM ? "auto" : "smooth" });
    }));
    // cellulaire : cadres intégrés à chaque chapitre
    const io = new IntersectionObserver(es => es.forEach(e => {
      const c = e.target, mob = $(".chap-mob", c);
      if (e.isIntersecting && !desk() && !mob.dataset.ok) {
        mob.dataset.ok = "1";
        mob.innerHTML = `<div class="frame frame-d"><div class="bar"><i></i><i></i><i></i><span class="url">${esc(NOM ? LMSMarque.slug(NOM) : c.dataset.url)}</span></div><div class="vp"></div></div><div class="frame frame-p"><div class="vp"></div></div>`;
        const t = T[c.dataset.id];
        SH.mob.push({ el: mob, d: monter($(".frame-d .vp", mob), t, "d"), p: monter($(".frame-p .vp", mob), t, "p") });
      }
    }), { rootMargin: "600px 0px" });
    SH.chaps.forEach(c => io.observe(c));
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
    SH.rail.forEach(a => a.classList.toggle("on", a.dataset.id === c.dataset.id));
    SH.url.dataset.def = c.dataset.url; SH.url.textContent = NOM ? LMSMarque.slug(NOM) : c.dataset.url;
    SH.n.textContent = String(i + 1).padStart(2, "0");
    SH.prog.style.setProperty("--sp", ((i + 1) / SH.chaps.length).toFixed(3));
    idle(() => { if (i + 1 < SH.chaps.length) shMonter(i + 1); if (i > 0) shMonter(i - 1); });
  }
  function shLayout() {
    SH.top = docTop(SH.el); SH.h = SH.el.offsetHeight;
    SH.tops = SH.chaps.map(docTop); SH.hs = SH.chaps.map(c => c.offsetHeight);
  }
  function shUpdate(S) {
    if (!SH.el) return;
    if (desk()) {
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
    SP.el = $(".shops"); SP.tr = $(".shops-track");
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
    if (m !== SP.lm) { SP.el.style.setProperty("--m", m.toFixed(3)); SP.lm = m; }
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
    MD.d = $("#modal"); MD.b = $("#mBody");
    $$(".modal-tg button").forEach(b => b.addEventListener("click", () => mdDev(b.dataset.dev)));
    $("#mClose").addEventListener("click", () => MD.d.close());
    MD.d.addEventListener("click", e => { if (e.target === MD.d) MD.d.close(); });
    MD.d.addEventListener("close", () => { MD.b.innerHTML = ""; document.documentElement.style.overflow = ""; });
    $("#mPick").addEventListener("click", () => { CF.choisir(MD.id, 1); MD.d.close(); });
  }
  function mdOuvrir(id) {
    const t = T[id]; MD.id = id;
    $("#mTitle").textContent = t.metier;
    $("#mType").textContent = `${t.type} · dès ${fmt(prixTpl(t))} au lieu de ${fmt(regTpl(t))}`;
    mdDev("d");
    document.documentElement.style.overflow = "hidden";
    MD.d.showModal();
  }
  function mdDev(v) {
    $$(".modal-tg button").forEach(b => b.classList.toggle("on", b.dataset.dev === v));
    MD.b.classList.toggle("p", v === "p");
    MD.b.innerHTML = `<div class="mwrap">${LMSApercus.rendre(T[MD.id], NOM ? { marque: { nom: NOM } } : {})}</div>`;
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
  const LIKES = ["Couleurs", "Mise en page", "Animations", "Photos", "Textes", "Simplicité", "Boutique", "Réservation"];
  const DERNIER = 4;
  const CF = {
    st: { step: 0, depart: null, gamme: "essentiel", opts: [], plans: ["hebergement"], likes: [], marque: null, mel: "legale", domaine: "", region: "QC", fil: "tous" },
    init() {
      this.form = $("#cfgForm"); if (!this.form) return;
      this.sum = $("#cfgSum"); this.err = $("#cfgErr"); this.next = $("#cfgNext"); this.prev = $("#cfgPrev");
      try { const s = JSON.parse(localStorage.getItem("lms-projet") || "null"); if (s && s.v === CAT.version && s.st) this.st = this.valider({ ...this.st, ...s.st, step: 0 }); } catch (e) { /* stockage indisponible ou illisible */ }
      this.mini = document.createElement("span"); this.mini.className = "cfg-mini"; this.next.before(this.mini);
      const tag = (p, r) => `<em>dès ${fmt(p)}${BARRE(p, r)}</em>`;
      $("#cfgFilters").innerHTML = [["tous", "Tous"], ...CAT.categories.map(c => [c.id, c.nom])].map(([id, n]) => `<button type="button" data-f="${id}" class="${id === "tous" ? "on" : ""}">${esc(n)}</button>`).join("");
      $("#cfgTpls").innerHTML = CAT.templates.map(t => `<button type="button" class="tc" data-id="${t.id}" data-cat="${t.categorie}" aria-pressed="false"><img src="${U(t.apercu.photos[0], 480)}" alt="" loading="lazy" decoding="async">${regTpl(t) > prixTpl(t) ? `<span class="tc-off">−${pct(prixTpl(t), regTpl(t))} %</span>` : ""}<span class="tc-i"><b>${esc(t.metier)}</b><span>${esc(t.type)}</span><small>${esc(t.accroche)}</small>${tag(prixTpl(t), regTpl(t))}</span></button>`).join("")
        + `<button type="button" class="tc" data-id="sur-mesure" data-cat="tous" aria-pressed="false"><span class="tc-v">Sur mesure</span><span class="tc-i"><b>Sur mesure</b><span>À partir de vos références</span><small>Collez jusqu'à 3 sites que vous aimez, on dessine le vôtre.</small>${tag(GAM.minimaliste.prix, GAM.minimaliste.regulier)}</span></button>`
        + `<button type="button" class="tc" data-id="marque" data-cat="tous" aria-pressed="false"><span class="tc-v acc">Ma marque</span><span class="tc-i"><b>Seulement ma marque</b><span>Logo et image de marque</span><small>Le logo créé dans le créateur de marque, en fichiers prêts à utiliser.</small>${tag(FM.kit.prix, FM.kit.regulier)}</span></button>`;
      $("#cfgLikes").innerHTML = LIKES.map(l => `<button type="button" data-l="${l}" aria-pressed="false">${l}</button>`).join("");
      $("#cfgFilters").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; this.st.fil = b.dataset.f; $$("#cfgFilters button").forEach(x => x.classList.toggle("on", x === b)); $$("#cfgTpls .tc").forEach(c => c.hidden = !(b.dataset.f === "tous" || c.dataset.cat === b.dataset.f || c.dataset.cat === "tous")); });
      $("#cfgTpls").addEventListener("click", e => { const b = e.target.closest(".tc"); if (b) this.choisir(b.dataset.id); });
      $("#cfgLikes").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; const l = b.dataset.l, L = this.st.likes; const i = L.indexOf(l); i < 0 ? L.push(l) : L.splice(i, 1); this.maj(); });
      this.form.addEventListener("click", e => {
        const g = e.target.closest(".gc[data-g]"); if (g) { this.st.gamme = g.dataset.g; this.maj(); }
        const mg = e.target.closest(".gc[data-m]"); if (mg) { this.st.mel = mg.dataset.m; this.maj(); }
        const fmq = e.target.closest(".gc[data-fm]"); if (fmq) { this.marque(fmq.dataset.fm, false); }
        const o = e.target.closest(".oc[data-o]");
        if (o && !o.classList.contains("lock")) {
          const L = this.st.opts, i = L.indexOf(o.dataset.o); i < 0 ? L.push(o.dataset.o) : L.splice(i, 1);
          if (o.dataset.o === "boutique") this.st.mel = i < 0 ? "boutique" : (this.st.mel === "boutique" ? "legale" : this.st.mel);
          this.maj();
        }
        const om = e.target.closest(".oc[data-fm]"); if (om) { this.st.marque && this.st.marque.forfait === om.dataset.fm ? (this.st.marque = null) : this.marque(om.dataset.fm, false); this.maj(); }
        const pl = e.target.closest(".oc[data-p]"); if (pl) { const L = this.st.plans, i = L.indexOf(pl.dataset.p); i < 0 ? L.push(pl.dataset.p) : L.splice(i, 1); this.maj(); }
        if (e.target.closest("[data-retirer]")) { this.st.marque = null; this.maj(); }
      });
      $$("#cfgSteps li").forEach((li, i) => li.addEventListener("click", () => { if (i < this.st.step) this.aller(i); }));
      this.next.addEventListener("click", () => this.suivant());
      this.prev.addEventListener("click", () => this.aller(this.st.step - (this.st.step === 3 && this.st.depart === "marque" ? 2 : 1)));
      this.form.addEventListener("input", e => { if (e.target.name === "entreprise") e.target.dataset.auto = "0"; e.target.classList.remove("bad"); this.err.textContent = ""; if (e.target.name === "region") { this.st.region = e.target.value; this.resume(); } });
      this.form.addEventListener("change", e => { if (e.target.name === "region") { this.st.region = e.target.value; this.resume(); } });
      document.addEventListener("lms:marque", e => { if (this.st.marque) { this.st.marque.design = e.detail; this.marqueBoite(); } });
      DOMS.brancher(null, $("#cfgDomIn"), $("#cfgDomBtn"), $("#cfgDomR"), d => this.domaine(d));
      if (this.st.domaine) $("#cfgDomIn").value = this.st.domaine;
      this.maj(); this.aller(0, true);
    },
    valider(st) {
      if (st.depart && !(T[st.depart] || st.depart === "sur-mesure" || st.depart === "marque")) st.depart = null;
      if (!GAM[st.gamme]) st.gamme = "essentiel";
      if (!MEL[st.mel]) st.mel = "legale";
      st.opts = Array.isArray(st.opts) ? [...new Set(st.opts.filter(o => OPT[o]))] : [];
      st.plans = Array.isArray(st.plans) ? [...new Set(st.plans.filter(p => PL[p]))] : ["hebergement"];
      st.likes = Array.isArray(st.likes) ? st.likes.filter(l => LIKES.includes(l)) : [];
      if (st.marque) { const d = window.LMSMarque ? LMSMarque.valider(st.marque.design) : null; st.marque = FM[st.marque.forfait] ? { forfait: st.marque.forfait, design: d } : null; }
      st.domaine = typeof st.domaine === "string" && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(ca|com|net)$/.test(st.domaine) ? st.domaine : "";
      st.region = st.region === "ON" ? "ON" : "QC";
      st.gammeFixe = !!st.gammeFixe;
      return st;
    },
    choisir(id, aller) {
      const s = this.st; s.depart = id;
      if (T[id]) { const t = T[id]; if (RANG[t.gamme] > RANG[s.gamme] || !s.gammeFixe) s.gamme = t.gamme; s.opts = [...t.inclus]; s.mel = t.inclus.includes("boutique") ? "boutique" : (s.mel === "boutique" ? "legale" : s.mel); }
      else if (id === "sur-mesure") { if (RANG[s.gamme] < 1) s.gamme = "minimaliste"; s.opts = []; }
      else if (id === "marque") { s.opts = []; if (!s.marque) this.marque("kit", false); }
      this.maj();
      if (aller) this.aller(Math.max(this.st.step, aller));
    },
    gamme(id) { this.st.gamme = id; this.st.gammeFixe = true; this.maj(); },
    melChoisir(id) {
      this.st.mel = id; this.maj();
      if (this.st.depart && this.st.depart !== "marque") this.aller(Math.max(this.st.step, 2));
    },
    domaine(d) {
      this.st.domaine = d; const i = $("#cfgDomIn"); if (i) i.value = d;
      const n = $(".mel .dom-n"); if (n) n.textContent = `${d} est ajouté à votre projet. On le réserve à votre nom à la mise en ligne.`;
      this.resume(); this.sauver();
    },
    marque(f, defil = true) {
      this.st.marque = { forfait: f, design: window.LMSMarque ? LMSMarque.etat() : null };
      if (!this.st.depart) this.st.depart = "marque";
      this.maj();
      if (defil) { this.aller(Math.max(this.st.step, 1)); document.getElementById("demarrer").scrollIntoView({ behavior: RM ? "auto" : "smooth" }); }
    },
    aller(i, init) {
      if (i < 0 || i > DERNIER) return;
      if (i === 2 && this.st.depart === "marque") i = this.st.step > 2 ? 1 : 3;
      this.st.step = i;
      $$(".cfg-pane").forEach(p => p.classList.toggle("on", +p.dataset.step === i));
      $$("#cfgSteps li").forEach((li, j) => { li.classList.toggle("on", j === i); li.classList.toggle("done", j < i); li.classList.toggle("saut", j === 2 && this.st.depart === "marque"); });
      this.prev.disabled = i === 0;
      this.next.textContent = i === DERNIER ? "Envoyer ma demande" : "Continuer";
      this.err.textContent = "";
      $("#refHint").textContent = this.st.depart === "sur-mesure" ? "Requis pour le sur mesure : au moins un site que vous aimez." : "Optionnel pour un template. Collez l'adresse de sites dont vous aimez le style.";
      if (i === 2) { const di = $("#cfgDomIn"); if (di && !di.value && NOM) di.value = DOMS.candidats(NOM)[0] || ""; }
      if (!init && desk()) { const r = this.form.getBoundingClientRect(); if (r.top < 0) scrollTo({ top: scrollY + r.top - 90, behavior: RM ? "auto" : "smooth" }); }
      this.sauver();
    },
    url(v) { v = (v || "").trim(); if (!v) return ""; if (!/^https?:\/\//i.test(v)) v = "https://" + v; try { const u = new URL(v); return /\./.test(u.hostname) ? u.href : null; } catch (e) { return null; } },
    suivant() {
      const s = this.st, f = this.form, err = m => { this.err.textContent = m; return false; };
      if (s.step === 0 && !s.depart) return err("Choisissez un point de départ.");
      if (s.step === 1 && s.depart === "marque" && !s.marque) return err("Choisissez un forfait de marque.");
      if (s.step === 2 && !s.domaine) { const v = DOMS.norm($("#cfgDomIn").value); if (v) s.domaine = DOMS.candidats(v)[0] || ""; }
      if (s.step === 3) {
        let ok = 0, bad = false;
        [1, 2, 3].forEach(i => { const el = f["ref" + i], u = this.url(el.value); if (u === null) { el.classList.add("bad"); bad = true; } else if (u) ok++; });
        if (bad) return err("Vérifiez l'adresse des sites (ex. : monsite.ca).");
        if (s.depart === "sur-mesure" && !ok) return err("Ajoutez au moins un site que vous aimez.");
      }
      if (s.step === DERNIER) {
        let bad = false;
        ["entreprise", "nom", "contact"].forEach(n => { const el = f[n]; if (!el.value.trim()) { el.classList.add("bad"); bad = true; } });
        const c = f.contact.value.trim();
        if (c && !(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c) || c.replace(/\D/g, "").length >= 10)) { f.contact.classList.add("bad"); return err("Entrez un courriel ou un numéro de téléphone valide."); }
        if (bad) return err("Remplissez les champs marqués d'un astérisque.");
        return this.envoyer();
      }
      this.aller(s.step + 1);
    },
    totaux() {
      const s = this.st, site = s.depart && s.depart !== "marque", g = site ? GAM[s.gamme] : null;
      const lignes = [];
      if (g) {
        lignes.push([`Design : gamme ${g.nom}`, g.prix, g.regulier]);
        s.opts.forEach(o => lignes.push([OPT[o].nom + (OPT[o].des ? " (dès)" : ""), OPT[o].prix, OPT[o].regulier]));
        const m = MEL[s.mel]; if (m) lignes.push([m.nom, m.prix, m.regulier]);
      }
      if (s.marque) { const f = FM[s.marque.forfait]; lignes.push([`Marque : ${f.nom}`, f.prix, f.regulier]); }
      const base = lignes.reduce((a, l) => a + l[1], 0), reg = lignes.reduce((a, l) => a + l[2], 0);
      const taux = s.region === "ON" ? .13 : .14975, tx = base * taux;
      const mens = site ? s.plans.reduce((a, p) => a + PL[p].prix, 0) + s.opts.reduce((a, o) => a + (OPT[o].mensuel || 0), 0) : 0;
      return { lignes, base, reg, eco: reg - base, tx, total: base + tx, mens, taux };
    },
    maj() {
      const s = this.st, t = T[s.depart];
      $$("#cfgTpls .tc").forEach(c => c.setAttribute("aria-pressed", String(c.dataset.id === s.depart)));
      const CK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
      const carte = (attr, id, on, o) => `<button type="button" class="gc gc-r" ${attr}="${id}" aria-pressed="${on}">
        <span class="gc-h"><b>${esc(o.nom)}</b>${o.regulier > o.prix ? `<span class="gc-off">−${pct(o.prix, o.regulier)} %</span>` : ""}</span>
        <strong>${o.plus ? "<small>dès</small> " : ""}${fmt(o.prix)}${o.plus ? "+" : ""}${o.regulier > o.prix ? ` <s>${fmt(o.regulier)}${o.plus ? "+" : ""}</s>` : ""}</strong>
        <small class="gc-d">${esc(o.delai || "")}</small>
        ${o.texte || o.pour ? `<span class="gc-t">${esc(o.texte || o.pour)}</span>` : ""}
        ${o.inclus ? `<span class="gc-l">${o.inclus.map(x => `<span>${CK}${esc(x)}</span>`).join("")}</span>` : ""}
        <span class="gc-sel">${on ? "Choisi" : "Choisir"}</span></button>`;
      const ligne = (attr, id, on, nom, desc, px, reg, extra = "", cls = "") => `<button type="button" class="oc orow${cls}" ${attr}="${id}" aria-pressed="${on}"><span class="ck" aria-hidden="true"></span><span class="ot"><b>${esc(nom)}${extra}</b><small>${esc(desc)}</small></span><span class="op">${px}${reg ? `<s>${reg}</s>` : ""}</span></button>`;
      const aMarque = f => !!(s.marque && s.marque.forfait === f);
      if (s.depart === "marque") {
        $("#cfgGammes").innerHTML = CAT.createur_marque.forfaits.map(f => carte("data-fm", f.id, aMarque(f.id), f)).join("");
        $("#cfgGammes").previousElementSibling.textContent = "Forfait de marque";
        $("#cfgOpts").innerHTML = ""; $("#cfgPlans").innerHTML = "";
        $("#cfgOpts").previousElementSibling.hidden = $("#cfgPlans").previousElementSibling.hidden = true;
      } else {
        $("#cfgGammes").previousElementSibling.textContent = "Design du site";
        $("#cfgOpts").previousElementSibling.hidden = $("#cfgPlans").previousElementSibling.hidden = false;
        $("#cfgGammes").innerHTML = CAT.gammes.map(g => carte("data-g", g.id, s.gamme === g.id, g)).join("");
        const inc = t ? t.inclus : [], rec = t ? t.recommandees : [];
        $("#cfgOpts").innerHTML = CAT.options.filter(g => g.groupe !== "Marque").map(g => `<div class="og"><h4>${esc(g.groupe)}</h4><div class="orows">${g.items.map(o => {
            const lock = inc.includes(o.id);
            const px = lock ? "inclus" : `${o.des ? "dès " : ""}${fmt(o.prix)}${o.mensuel ? `<em> + ${o.mensuel}${NB}$/mois</em>` : ""}`;
            return ligne("data-o", o.id, s.opts.includes(o.id), o.nom, o.desc, px, lock || !(o.regulier > o.prix) ? "" : fmt(o.regulier), rec.includes(o.id) && !lock ? '<span class="rec">recommandé</span>' : "", lock ? " lock" : "");
          }).join("")}</div></div>`).join("")
          + `<div class="og"><h4>Marque (créateur de marque)</h4><div class="orows">${CAT.createur_marque.forfaits.map(f => ligne("data-fm", f.id, aMarque(f.id), f.nom, f.texte + " " + f.inclus[0] + ".", fmt(f.prix), f.regulier > f.prix ? fmt(f.regulier) : "")).join("")}</div></div>`;
        $("#cfgPlans").innerHTML = `<div class="orows">${CAT.forfaits.map(p => ligne("data-p", p.id, s.plans.includes(p.id), p.nom, p.texte, `${p.prix}${NB}$<em>/mois</em>`, p.regulier > p.prix ? `${p.regulier}${NB}$` : "")).join("")}</div>`;
      }
      $("#cfgMel").innerHTML = CAT.mise_en_ligne.forfaits.map(m => carte("data-m", m.id, s.mel === m.id, m)).join("");
      $$("#cfgLikes button").forEach(b => b.setAttribute("aria-pressed", String(s.likes.includes(b.dataset.l))));
      this.marqueBoite();
      this.resume();
      this.sauver();
    },
    marqueBoite() {
      const s = this.st, el = $("#cfgBrand");
      if (s.marque && s.marque.design && window.LMSMarque) {
        const f = FM[s.marque.forfait];
        el.innerHTML = `${LMSMarque.logo(s.marque.design, "clair", { slogan: false })}<p>Votre logo du créateur de marque · <b>${esc(f.nom)}</b> (${fmt(f.prix)})</p><a href="#marque">Modifier</a><button type="button" data-retirer>Retirer</button>`;
      } else {
        el.innerHTML = `<p>Pas encore de logo ? Créez-le à l'écran dans le créateur de marque. Les fichiers sont offerts dès ${fmt(FM.kit.prix)}.</p><a href="#marque">Ouvrir le créateur</a>`;
      }
    },
    resume() {
      const s = this.st, k = this.totaux(), t = T[s.depart];
      if (!s.depart) { this.sum.innerHTML = `<span class="kicker">Votre projet</span><p class="sum-n" style="font-size:15px">Choisissez un template, le sur mesure ou seulement votre marque : le prix de lancement s'affiche ici, en direct.</p>`; this.mini.textContent = ""; return; }
      const d0 = s.marque && s.marque.design && window.LMSMarque;
      const vig = t ? `<img src="${U(t.apercu.photos[0], 200)}" alt="">` : d0 ? `<span class="ph0 ph-logo">${LMSMarque.logo(s.marque.design, "fonce", { slogan: false })}</span>` : `<span class="ph0"></span>`;
      const titre = t ? t.metier : s.depart === "sur-mesure" ? "Site sur mesure" : "Image de marque";
      const sous = t ? t.type : s.depart === "sur-mesure" ? "À partir de vos références" : "Créateur de marque";
      this.sum.innerHTML = `<span class="kicker">Votre projet</span>
        <div class="sum-t">${vig}<div><b>${esc(titre)}</b><span>${esc(sous)}</span></div></div>
        <ul class="sum-l">${k.lignes.map(([n, p, r]) => `<li><span>${esc(n)}</span><span>${r > p ? `<s>${fmt(r)}</s> ` : ""}${fmt(p)}</span></li>`).join("")}${s.domaine && s.depart !== "marque" ? `<li><span>Domaine : ${esc(s.domaine)}</span><span>inclus</span></li>` : ""}</ul>
        <div class="sum-sep"></div>
        ${k.eco ? `<div class="sum-eco"><span>Vous économisez</span><b>${fmt(k.eco)}</b><em>−${pct(k.base, k.reg)} %</em></div>` : ""}
        <div class="sum-tot"><span>Total avant taxes${k.reg > k.base ? `<s>${fmt(k.reg)}</s>` : ""}</span><b id="sumTot">${fmt(this.affiche ?? k.base)}</b></div>
        <p class="sum-n">${s.region === "ON" ? "TVH" : "TPS + TVQ"} estimées : ${fmt(k.tx)} · Total avec taxes : ${fmt(k.total)}</p>
        ${k.mens ? `<div class="sum-m"><span>Ensuite, par mois</span><b>${fmt(k.mens)}</b></div>` : ""}
        <p class="sum-n">${CAT.solde.termine ? "" : `Prix de lancement en vigueur jusqu'au ${esc(CAT.solde.fin_texte)}. `}Les options « dès » sont confirmées dans la soumission. Aucun paiement maintenant.</p>`;
      this.compter(k.base);
      this.mini.textContent = `Total : ${fmt(k.base)}`;
    },
    compter(v) {
      const from = this.affiche ?? v, t0 = performance.now(), el = () => $("#sumTot");
      this.affiche = from; cancelAnimationFrame(this.raf);
      if (RM || from === v) { this.affiche = v; el() && (el().textContent = fmt(v)); return; }
      const pas = now => { const p = clamp((now - t0) / 650), x = lerp(from, v, E.expo(p)); this.affiche = x; el() && (el().textContent = fmt(x)); if (p < 1) this.raf = requestAnimationFrame(pas); else this.affiche = v; };
      this.raf = requestAnimationFrame(pas);
    },
    sauver() { try { const { step, ...st } = this.st; localStorage.setItem("lms-projet", JSON.stringify({ v: CAT.version, st })); } catch (e) { /* stockage indisponible */ } },
    async envoyer() {
      const s = this.st, f = this.form, k = this.totaux(), t = T[s.depart], site = s.depart !== "marque";
      const v = n => (f[n] ? f[n].value.trim() : "");
      const code = "LMS-" + new Date().toISOString().slice(2, 10).replace(/-/g, "") + "-" + Math.random().toString(36).slice(2, 6).toUpperCase();
      const refs = [1, 2, 3].map(i => this.url(v("ref" + i))).filter(Boolean);
      const depart = t ? `${t.metier} : ${t.type}` : s.depart === "sur-mesure" ? "Sur mesure" : "Seulement ma marque";
      const d = s.marque && s.marque.design;
      const marqueTxt = s.marque ? `${FM[s.marque.forfait].nom} (${fmt(FM[s.marque.forfait].prix)})` + (d ? ` · logo « ${d.nom} », style ${d.perso}, symbole ${d.sym}${d.sym === "icone" ? " " + d.ico : ""}, disposition ${d.lay}, couleurs ${d.couleurs.ink} / ${d.couleurs.ac} / ${d.couleurs.paper}` : "") : "Aucune";
      const lignes = [
        `Demande ${code}`, "",
        `Entreprise : ${v("entreprise")}`, `Nom : ${v("nom")}`, `Contact : ${v("contact")}`, `Région : ${s.region === "ON" ? "Ontario" : "Québec"}`, "",
        `Point de départ : ${depart}`,
        site ? `Design : gamme ${GAM[s.gamme].nom} (${fmt(GAM[s.gamme].prix)})` : "",
        site ? `Options : ${s.opts.map(o => OPT[o].nom).join(", ") || "aucune"}` : "",
        site ? `Mise en ligne : ${MEL[s.mel].nom} (${fmt(MEL[s.mel].prix)})` : "",
        site ? `Domaine souhaité : ${s.domaine || "à choisir"}` : "",
        site ? `Forfaits mensuels : ${s.plans.map(p => PL[p].nom).join(", ") || "aucun"}` : "",
        `Marque : ${marqueTxt}`,
        `Références : ${refs.join("  ") || "aucune"}`,
        `Ce que j'aime : ${[...s.likes, v("aime")].filter(Boolean).join(" · ") || "-"}`,
        `Message : ${v("message") || "-"}`, "",
        `Total avant taxes : ${fmt(k.base)} (prix régulier ${fmt(k.reg)}, économie ${fmt(k.eco)})`,
        k.mens ? `Ensuite : ${fmt(k.mens)} par mois` : ""
      ].filter(x => x !== "");
      const texte = lignes.join("\n");
      const donnees = {
        entreprise: v("entreprise"), nom: v("nom"), contact: v("contact"), site_web: v("site_web"), metier: depart, message: v("message"), options: s.opts.map(o => OPT[o].nom).join(", "),
        projet: { ref: code, version: CAT.version, date: new Date().toISOString(), depart: s.depart, gamme: site ? s.gamme : null, options: s.opts, mise_en_ligne: site ? s.mel : null, domaine: site ? s.domaine : null, forfaits_mensuels: site ? s.plans : [], marque: s.marque, references: refs, aime: { choix: s.likes, texte: v("aime") }, region: s.region, totaux: { avant_taxes: k.base, regulier: k.reg, economie: k.eco, taxes: Math.round(k.tx * 100) / 100, total: Math.round(k.total * 100) / 100, mensuel: k.mens } }
      };
      let envoye = false, kitUrl = "";
      if (CONFIG.endpoint) {
        this.next.disabled = true; this.next.textContent = "Envoi…";
        try {
          const r = await fetch(CONFIG.endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(donnees) }); envoye = r.ok;
          const j = r.ok ? await r.json().catch(() => ({})) : {};
          // Kit de marque seul : la soumission est prête, le client paie et télécharge tout de suite
          if (typeof j.soumission === "string" && /^https:\/\/api\.lmsdigital\.ca\/s\/[a-f0-9]{40}$/.test(j.soumission)) kitUrl = j.soumission;
        } catch (e) { envoye = false; }
        this.next.disabled = false; this.next.textContent = "Envoyer ma demande";
      }
      const mailto = `mailto:${CONFIG.courriel}?subject=${encodeURIComponent(`Demande ${code} · ${v("entreprise")}`)}&body=${encodeURIComponent(texte)}`;
      if (!envoye) { const a = document.createElement("a"); a.href = mailto; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove(); }
      $$(".cfg-pane, .cfg-nav, #cfgSteps").forEach(x => x.hidden = true);
      const done = $("#cfgDone"); done.hidden = false;
      done.innerHTML = `<span class="kicker">${envoye ? "Demande envoyée" : "Demande prête"}</span><h3>Merci, ${esc(v("nom").split(" ")[0])} !</h3>
        <p>${kitUrl ? "Votre Kit de marque est prêt. Acceptez la soumission, payez en ligne par carte et téléchargez vos fichiers tout de suite." : (envoye ? "Nous avons bien reçu votre projet." : "Votre logiciel de courriel s'est ouvert avec le résumé de votre projet. Envoyez-le, c'est tout.") + ` Vous recevez votre maquette et votre soumission écrite en moins de 48 h${CAT.solde.termine ? "" : ", au prix de lancement"}.`}</p>
        <span class="code">${code}</span>
        <div class="ctas">${kitUrl ? `<a class="btn" href="${esc(kitUrl)}">Payer et télécharger mon kit</a>` : ""}${envoye ? "" : `<a class="btn" href="${mailto}">Ouvrir le courriel à nouveau</a>`}<button type="button" class="btn btn-o" id="cfgCopy">Copier le résumé</button><button type="button" class="btn btn-o" id="cfgEdit">Modifier ma demande</button></div>`;
      $("#cfgCopy").addEventListener("click", e => { navigator.clipboard && navigator.clipboard.writeText(texte).then(() => { e.target.textContent = "Résumé copié"; }); });
      $("#cfgEdit").addEventListener("click", () => { done.hidden = true; $$(".cfg-nav, #cfgSteps").forEach(x => x.hidden = false); $$(".cfg-pane").forEach(x => x.hidden = false); this.aller(DERNIER); });
    }
  };

  /* ------------------------------------------------------------ liens d'action */
  function actions() {
    document.addEventListener("click", e => {
      const v = e.target.closest("[data-voir]"); if (v) { e.preventDefault(); mdOuvrir(v.dataset.voir); return; }
      const p = e.target.closest("[data-pick]"); if (p) { CF.choisir(p.dataset.pick, 1); return; }
      const g = e.target.closest("[data-gamme]"); if (g) { CF.gamme(g.dataset.gamme); return; }
      const m = e.target.closest("[data-marque]"); if (m) { CF.marque(m.dataset.marque); return; }
      const ml = e.target.closest("[data-mel]"); if (ml) { CF.melChoisir(ml.dataset.mel); document.getElementById("demarrer").scrollIntoView({ behavior: RM ? "auto" : "smooth" }); }
    });
    DOMS.brancher($("#domForm"), $("#domIn"), $("#domBtn"), $("#domR"), d => CF.domaine(d));
    const pj = $("#promoJ");
    if (pj) { const j = Math.ceil((new Date(CAT.solde.fin + "T23:59:59") - new Date()) / 864e5); pj.textContent = j > 0 ? `${j} jours` : ""; if (j <= 0) $(".promo").hidden = true; }
    const pi = $("#persoNom");
    if (pi) { let to; pi.addEventListener("input", () => { clearTimeout(to); to = setTimeout(() => personnaliser(pi.value), 280); }); }
  }

  /* ------------------------------------------------------------ mise en page */
  let lt;
  function layout() {
    S.vh = innerHeight; S.vw = innerWidth;
    heroLayout(); mqLayout(); shLayout(); spLayout();
    TOUS.forEach(ajuster);
    shLayout(); heroLayout();
  }
  const relayout = () => { clearTimeout(lt); lt = setTimeout(layout, 140); };

  function rideau() {
    const c = $(".curtain"), go = () => { document.documentElement.classList.add("ready"); if (c) { c.classList.add("done"); setTimeout(() => c.remove(), 1300); } heroMonterSuivants(); };
    if (RM || !c) return go();
    Promise.race([document.fonts ? document.fonts.ready : Promise.resolve(), new Promise(r => setTimeout(r, 1300))]).then(() => setTimeout(go, 200));
  }

  function init() {
    mfInit(); apparitions(); entete(); heroInit(); shInit(); spInit(); mdInit(); CF.init(); actions();
    layout();
    UPD.push(heroUpdate, mqUpdate, mfUpdate, shUpdate, spUpdate, tlUpdate);
    requestAnimationFrame(loop);
    addEventListener("resize", relayout);
    mqDesk.addEventListener("change", relayout);
    if (document.fonts) document.fonts.ready.then(relayout);
    if ("ResizeObserver" in window) { let h = 0; new ResizeObserver(() => { const nh = document.body.offsetHeight; if (Math.abs(nh - h) > 40) { h = nh; relayout(); } }).observe(document.body); }
    addEventListener("load", relayout);
    rideau();
  }
  init();
})();
