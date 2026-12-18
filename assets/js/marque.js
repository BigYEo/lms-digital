/* LMS Digital — créateur de marque (logo, palette, typographies, applications).
   Tout est dessiné en code : aucune image générée. L'aperçu porte un filigrane ;
   les fichiers sont livrés seulement après la commande d'un forfait. */
(function () {
  "use strict";
  const CAT = JSON.parse(document.getElementById("catalogue").textContent);
  const P = LMSApercus.POLICES;
  const PERS = Object.fromEntries(CAT.createur_marque.personnalites.map(p => [p.id, p]));
  const NOMS_POLICES = { archivo: "Archivo", fraunces: "Fraunces", instrumentserif: "Instrument Serif", space: "Space Grotesk", bricolage: "Bricolage Grotesque", syne: "Syne", manrope: "Instrument Sans", instrument: "Instrument Sans" };
  const STY = {
    solide: { w: 800, ls: ".01em", tt: "uppercase", st: "72%" },
    artisan: { w: 600, ls: "-.015em", tt: "none", st: "100%" },
    elegant: { w: 400, ls: ".09em", tt: "uppercase", st: "100%" },
    techno: { w: 600, ls: "-.025em", tt: "lowercase", st: "100%" },
    frais: { w: 700, ls: "-.025em", tt: "none", st: "100%" },
    audacieux: { w: 800, ls: "-.035em", tt: "uppercase", st: "100%" }
  };
  const ICONES = {
    maison: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    toit: '<path d="M2 13L12 4l10 9M5 11v9h14v-9M16 7V4h2v5"/>',
    eclair: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    goutte: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    pinceau: '<path d="M4 20c3 0 5-1 5-4l9-9-3-3-9 9c-3 0-4 2-4 7z"/>',
    feuille: '<path d="M5 19c0-8 6-14 15-14 0 9-6 15-14 15M5 19l8-8"/>',
    flocon: '<path d="M12 2v20M3.3 7l17.4 10M20.7 7L3.3 17M9.5 4.3L12 6l2.5-1.7M9.5 19.7L12 18l2.5 1.7"/>',
    marteau: '<path d="M14 4l6 6-3 3-6-6zM11 7L3 15l3 3 8-8"/>',
    tasse: '<path d="M4 8h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10h2a2 2 0 0 1 0 4h-2M8 2.5v2.5M12 2.5v2.5"/>',
    couverts: '<path d="M7 3v18M4.5 3v5a2.5 2.5 0 0 0 5 0V3M17 21V3c-2.5 1.5-3 5-3 8h3"/>',
    sac: '<path d="M5 8h14l-1 13H6zM9 8V6a3 3 0 0 1 6 0v2"/>',
    etincelle: '<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/>'
  };
  const ICO_NOMS = {"maison": "Maison", "toit": "Toit", "eclair": "Éclair", "goutte": "Goutte", "pinceau": "Pinceau", "feuille": "Feuille", "flocon": "Flocon", "marteau": "Marteau", "tasse": "Tasse", "couverts": "Couverts", "sac": "Sac", "etincelle": "Étincelle"};
  const SYMS = [["mono", "Monogramme", "Vos initiales"], ["icone", "Icône métier", "Un symbole clair"], ["forme", "Forme abstraite", "Unique à votre nom"], ["mot", "Mot seul", "Le nom, épuré"]];
  const LAYS = [["h", "Horizontal"], ["v", "Empilé"], ["badge", "Plaque"]];

  const DEFAUT = "Polaire Déneigement";         // nom d'exemple (même valeur que #bcNom dans la page)
  const MEMO = window.LMSMemo || null;          // mémoire de l'onglet (nav.js) : le logo suit d'une page à l'autre
  let restaure = false;
  const st = { nom: DEFAUT, slogan: "", perso: "solide", sym: "icone", ico: "flocon", pal: 1, ac: "", lay: "h" };
  const PALS = [
    ["#1C1A16", "#C4602A", "#F2EEE6"], ["#0B1A2E", "#FF6A1F", "#EEF3F8"], ["#0C1730", "#2F6BFF", "#F4F7FF"],
    ["#0F2E2A", "#1FA889", "#F6FAF9"], ["#1D1A17", "#8A6A4E", "#EFE9E1"], ["#111111", "#FFD23F", "#FFFFFF"]
  ];
  const PERSO_PAL = { solide: 0, artisan: 0, elegant: 4, techno: 2, frais: 3, audacieux: 5 };

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const $ = s => document.querySelector(s);
  function lum(hex) {
    const h = hex.replace("#", "");
    const c = [0, 2, 4].map(i => parseInt(h.substr(i, 2), 16) / 255).map(v => v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4));
    return .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
  }
  const sur = (hex, a = "#111111", b = "#FFFFFF") => lum(hex) > .38 ? a : b;
  // texte lisible sur une couleur (nuancier) : celui des deux qui contraste le plus (WCAG 1.4.3)
  const contraste = (x, y) => { const a = lum(x), b = lum(y); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05); };
  const lisible = c => contraste(c, "#111111") >= contraste(c, "#FFFFFF") ? "#111111" : "#FFFFFF";
  function mix(a, b, t) {
    const pa = [0, 2, 4].map(i => parseInt(a.slice(1).substr(i, 2), 16)), pb = [0, 2, 4].map(i => parseInt(b.slice(1).substr(i, 2), 16));
    return "#" + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, "0")).join("");
  }
  function couleurs(s = st) {
    const p = PALS[s.pal] || PALS[0];
    const ac = s.ac || p[1];
    return { ink: p[0], ac, paper: p[2], mid: mix(p[0], p[2], .52), surAc: sur(ac, p[0], "#FFFFFF") };
  }
  function parts(nom) {
    const n = nom.trim() || "Votre entreprise";
    const w = n.split(/\s+/);
    if (w.length >= 2 && n.length > 12) return { n1: w[0], n2: w.slice(1).join(" "), init: (w[0][0] + w[1][0]).toUpperCase() };
    return { n1: n, n2: "", init: (w.length > 1 ? w[0][0] + w[1][0] : n.slice(0, 2)).toUpperCase() };
  }
  function hash(s) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return Math.abs(h); }

  /* symbole SVG (viewBox 64) ; v = clair | fonce | accent */
  function symbole(s, v) {
    const k = couleurs(s), per = s.perso, line = "currentColor";
    let box = k.ac, fg = k.surAc, acc = k.ac;
    if (v === "accent") { box = line; fg = k.ac; acc = line; }
    const cx = per === "audacieux" ? 29 : 32, cy = cx;
    if (s.sym === "forme") {
      const a = v === "accent" ? line : acc, o = v === "accent" ? ' opacity=".55"' : "";
      const F = [
        `<path d="M6 58V30A24 24 0 0 1 30 6v52z" fill="${line}"/><rect x="35" y="35" width="23" height="23" rx="5" fill="${a}"${o}/>`,
        `<path d="M8 58V32a24 24 0 0 1 48 0v26H44V32a12 12 0 0 0-24 0v26z" fill="${line}"/><circle cx="32" cy="47" r="7" fill="${a}"${o}/>`,
        `<rect x="6" y="9" width="52" height="13" rx="6.5" fill="${a}"${o}/><rect x="6" y="26" width="38" height="13" rx="6.5" fill="${line}"/><rect x="6" y="43" width="24" height="13" rx="6.5" fill="${line}"/>`,
        `<path d="M32 4l28 28H4z" fill="${a}"${o}/><path d="M4 32h56L32 60z" fill="${line}"/>`,
        `<circle cx="32" cy="32" r="27" fill="${line}"/><path d="M32 5a27 27 0 0 1 27 27H32z" fill="${a}"${o}/>`,
        `<circle cx="22" cy="32" r="16" fill="${line}"/><circle cx="43" cy="32" r="15" fill="none" stroke="${a}" stroke-width="6"${o}/>`
      ];
      return F[(hash(s.nom.toLowerCase()) + Object.keys(STY).indexOf(per)) % F.length];
    }
    const C = {
      solide: `<rect x="4" y="4" width="56" height="56" rx="11" fill="${box}"/>`,
      artisan: `<circle cx="32" cy="32" r="29.5" fill="${box}"/><circle cx="32" cy="32" r="24.5" fill="none" stroke="${fg}" stroke-width="1.3" opacity=".65"/>`,
      elegant: `<circle cx="32" cy="32" r="30" fill="none" stroke="${line}" stroke-width="1.5"/>`,
      techno: `<path d="M32 3l25 14.5v29L32 61 7 46.5v-29z" fill="${box}"/>`,
      frais: `<circle cx="32" cy="32" r="30" fill="${box}"/>`,
      audacieux: `<rect x="10" y="10" width="50" height="50" rx="7" fill="${line}"/><rect x="4" y="4" width="50" height="50" rx="7" fill="${box}"/>`
    };
    const col = per === "elegant" ? line : fg;
    let inner;
    if (s.sym === "icone") {
      inner = `<g transform="translate(${cx - 14} ${cy - 14}) scale(1.1667)" fill="none" stroke="${col}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICONES[s.ico] || ICONES.maison}</g>`;
    } else {
      const ini = per === "elegant" ? parts(s.nom).init[0] : parts(s.nom).init;
      const y = STY[per];
      const fs = ini.length === 1 ? 32 : (per === "solide" ? 30 : 24);
      inner = `<text x="${cx}" y="${cy + 1}" text-anchor="middle" dominant-baseline="central" font-family="${P[PERS[per].police].replace(/"/g, "'")}" font-weight="${y.w}" font-size="${fs}" letter-spacing="${per === "elegant" ? 0 : -0.5}" fill="${col}" style="font-stretch:${y.st}">${esc(ini)}</text>`;
    }
    return C[per] + inner;
  }

  function logo(s, v = "clair", o = {}) {
    const k = couleurs(s), y = STY[s.perso], per = PERS[s.perso], { n1, n2 } = parts(s.nom);
    let lay = s.lay === "v" ? "v" : s.lay === "badge" ? "badge" : "";
    let symV = v, badge = "";
    if (lay === "badge") {
      if (v === "fonce") { badge = `--lbg:${k.ac};--lfg:${k.surAc};`; symV = "accent"; }
      else badge = `--lbg:${k.ink};--lfg:${k.paper};`;
    }
    const symb = s.sym === "mot" ? "" : `<span class="bl-s"><svg viewBox="0 0 64 64" aria-hidden="true">${symbole(s, symV)}</svg></span>`;
    const dot = s.sym === "mot" ? `<span class="bl-dot">.</span>` : "";
    const style = `--lf:${P[per.police]};--lf2:${P[per.texte_police]};--lw:${y.w};--ls:${y.ls};--lt:${y.tt};--lst:${y.st};--lac:${v === "accent" ? "currentColor" : k.ac};${badge}`;
    return `<span class="bl ${lay}" style="${style.replace(/"/g, "'")}">${symb}<span class="bl-t"><span class="bl-n">${esc(n1)}${dot}</span>${n2 ? `<span class="bl-2">${esc(n2)}</span>` : ""}${o.slogan !== false && s.slogan ? `<span class="bl-sl">${esc(s.slogan)}</span>` : ""}</span></span>`;
  }

  const slug = n => (n.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "") || "votreentreprise") + ".ca";

  /* ------------------------------------------------------------------ interface */
  let tplId = "deneigement-saison", vpM = null;

  function boutons() {
    $("#bcPerso").innerHTML = CAT.createur_marque.personnalites.map(p => `<button type="button" data-v="${p.id}" aria-pressed="false" style="font-family:${P[p.police].replace(/"/g, "'")}">${esc(p.nom)}<small>${esc(p.texte)}</small></button>`).join("");
    $("#bcSym").innerHTML = SYMS.map(([id, n, d]) => `<button type="button" data-v="${id}" aria-pressed="false">${n}<small>${d}</small></button>`).join("");
    $("#bcIco").innerHTML = Object.keys(ICONES).map(id => `<button type="button" data-v="${id}" aria-pressed="false" aria-label="${ICO_NOMS[id] || id}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONES[id]}</svg></button>`).join("");
    $("#bcPal").innerHTML = PALS.map((p, i) => `<button type="button" data-v="${i}" aria-pressed="false" aria-label="Palette ${i + 1}" style="--a:${p[0]};--b:${p[1]};--c:${p[2]}"></button>`).join("");
    $("#bcLay").innerHTML = LAYS.map(([id, n]) => `<button type="button" data-v="${id}" aria-pressed="false">${n}</button>`).join("");
    $("#bcTpl").innerHTML = CAT.templates.map(t => `<option value="${t.id}">${esc(t.metier)} · ${esc(t.type)}</option>`).join("");
    $("#bcTpl").value = tplId;
  }
  function presser(sel, val) { document.querySelectorAll(sel + " button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === String(val)))); }

  let raf = 0, siteDirty = true;
  function planifier(site) { if (site) siteDirty = true; if (!raf) raf = requestAnimationFrame(() => { raf = 0; rendre(); }); }

  function rendre() {
    const k = couleurs(), per = PERS[st.perso], y = STY[st.perso];
    presser("#bcPerso", st.perso); presser("#bcSym", st.sym); presser("#bcIco", st.ico); presser("#bcPal", st.ac ? -1 : st.pal); presser("#bcLay", st.lay);
    $("#bcIcoF").hidden = st.sym !== "icone";
    $("#bcAc").value = k.ac;
    const t = (id, bg, fg, html, tag) => { const el = $(id); el.style.background = bg; el.style.color = fg; el.innerHTML = (tag ? `<span class="t-tag">${tag}</span>` : "") + html; el.setAttribute("aria-label", `Aperçu, ${(tag || "").toLowerCase()}\u00a0: ${st.nom}`); };
    t("#bcMain", k.paper, k.ink, logo(st, "clair"), "Logo principal");
    t("#bcDark", k.ink, k.paper, logo(st, "fonce", { slogan: false }), "Sur fond foncé");
    const ic = st.sym === "mot"
      ? `<div class="appic" style="background:${k.ink};color:${k.paper}"><span style="font:${y.w} 34px/1 ${P[per.police].replace(/"/g, "'")};font-stretch:${y.st};letter-spacing:-.02em">${esc(parts(st.nom).init)}<span style="color:${k.ac}">.</span></span></div>`
      : `<div class="appic" style="background:${k.ink};color:${k.paper}"><span class="bl-s"><svg viewBox="0 0 64 64">${symbole(st, "fonce")}</svg></span></div>`;
    t("#bcAcc", k.ac, k.surAc, ic, "Icône de profil");
    $("#bcSw").innerHTML = `<div class="sw">${[[k.ink, "Principale"], [k.ac, "Accent"], [k.paper, "Fond"], [k.mid, "Texte secondaire"]].map(([c, n]) => `<div style="background:${c};color:${lisible(c)}"><span>${n}</span><b>${c.toUpperCase()}</b></div>`).join("")}</div>`;
    $("#bcType").innerHTML = `<span class="t-tag">Typographies</span><span class="aa" style="font-family:${P[per.police].replace(/"/g, "'")};font-weight:${y.w};font-stretch:${y.st}">Aa</span><b style="font-family:${P[per.police].replace(/"/g, "'")};font-weight:${y.w};font-stretch:${y.st};font-size:20px">${NOMS_POLICES[per.police]}</b><p style="font-family:${P[per.texte_police].replace(/"/g, "'")}">Texte : ${NOMS_POLICES[per.texte_police]}. Des soumissions claires, des clients rassurés.</p>`;
    const dom = slug(st.nom);
    $("#bcCard").setAttribute("aria-label", `Aperçu, cartes d'affaires de ${st.nom}\u00a0: votre nom, téléphone, courriel et site ${dom}`); $("#bcCard").innerHTML = `<span class="t-tag">Cartes d'affaires</span><div class="cards2"><div class="bcard f" style="background:${k.ink};color:${k.paper}">${logo(st, "fonce", { slogan: false })}</div><div class="bcard b" style="background:${k.paper};color:${k.ink}"><span class="bar2" style="background:${k.ac}"></span><div class="who"><b>Votre nom</b><span>Propriétaire</span></div><div class="info">819 555-0100<br>bonjour@${dom}<br>${dom}</div></div></div>`;
    $("#bcPost").setAttribute("aria-label", `Aperçu, publication pour les réseaux sociaux\u00a0: «\u00a0${st.slogan || "Notre nouveau site est en ligne."}\u00a0», ${dom}`); $("#bcPost").innerHTML = `<span class="t-tag">Publication</span><div class="post" style="background:${k.ac};color:${k.surAc};--lf:${P[per.police].replace(/"/g, "'")};--lw:${y.w}">${logo(st, "accent", { slogan: false })}<p class="post-t" style="font-stretch:${y.st};text-transform:${y.tt === "lowercase" ? "none" : y.tt}">${esc(st.slogan || "Notre nouveau site est en ligne.")}</p><small>${dom}</small></div>`;
    ["#bcMain", "#bcDark", "#bcAcc", "#bcCard", "#bcPost"].forEach(s => { const el = $(s); el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump"); });
    $("#bcUrl").textContent = dom;
    if (siteDirty) { siteDirty = false; site(); }
    if (MEMO) MEMO.ecrire("lms-marque", JSON.stringify({ nom: st.nom, slogan: st.slogan, perso: st.perso, sym: st.sym, ico: st.ico, pal: st.pal, ac: st.ac, lay: st.lay }));
    document.dispatchEvent(new CustomEvent("lms:marque", { detail: etat() }));
  }

  function site() {
    const C = window.LMSCore; if (!C) return;
    const T = CAT.templates.find(x => x.id === tplId), k = couleurs(), per = PERS[st.perso];
    const vp = $("#bcVp");
    if (vpM) C.demonter(vpM);
    vpM = C.monter(vp, T, "d", { marque: { nom: st.nom, pal: [k.paper, k.ink, k.ac, k.mid], polices: [per.police, per.texte_police], logo: logo(st, "clair", { slogan: false }) } });
    vpM.layer.classList.add("fade");
  }

  function valider(d) {
    if (!d || typeof d !== "object") return null;
    const v = {
      nom: String(d.nom || "").slice(0, 30), slogan: String(d.slogan || "").slice(0, 42),
      perso: PERS[d.perso] ? d.perso : "solide", sym: SYMS.some(x => x[0] === d.sym) ? d.sym : "icone",
      ico: ICONES[d.ico] ? d.ico : "maison", pal: Number.isInteger(d.pal) && PALS[d.pal] ? d.pal : 0,
      ac: /^#[0-9a-f]{6}$/i.test(d.ac || "") ? d.ac : "", lay: ["h", "v", "badge"].includes(d.lay) ? d.lay : "h"
    };
    return { ...v, couleurs: couleurs(v), polices: [PERS[v.perso].police, PERS[v.perso].texte_police], domaine: slug(v.nom) };
  }
  function etat() {
    return { ...st, couleurs: couleurs(), polices: [PERS[st.perso].police, PERS[st.perso].texte_police], domaine: slug(st.nom) };
  }

  function hasard() {
    const r = a => a[Math.floor(Math.random() * a.length)];
    st.perso = r(Object.keys(STY)); st.sym = r(SYMS)[0]; st.ico = r(Object.keys(ICONES)); st.pal = Math.floor(Math.random() * PALS.length); st.ac = ""; st.lay = r(LAYS)[0];
    planifier(true);
  }

  function init() {
    if (!$("#bcForm")) return;
    // polices auto-hébergées : on redessine une fois chargées
    document.fonts && document.fonts.ready.then(() => planifier(true));
    const wm = `<svg xmlns='http://www.w3.org/2000/svg' width='250' height='130'><text x='10' y='78' transform='rotate(-20 125 65)' font-family='monospace' font-size='12' letter-spacing='2' fill='rgba(128,128,128,0.30)'>APERÇU · LMS DIGITAL</text></svg>`;
    document.documentElement.style.setProperty("--wm", `url("data:image/svg+xml,${encodeURIComponent(wm)}")`);
    $("#bcForm").addEventListener("submit", e => e.preventDefault());
    boutons();
    const on = (sel, f) => $(sel).addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (b) { f(b.dataset.v); planifier(true); } });
    on("#bcPerso", v => { st.perso = v; st.pal = PERSO_PAL[v]; st.ac = ""; });
    on("#bcSym", v => { st.sym = v; });
    on("#bcIco", v => { st.ico = v; });
    on("#bcPal", v => { st.pal = +v; st.ac = ""; });
    on("#bcLay", v => { st.lay = v; });
    // logo déjà commencé dans cet onglet, ou nom tapé sur une autre page
    let nomTouche = restaure && st.nom !== DEFAUT;
    if (restaure) { $("#bcNom").value = st.nom; $("#bcSlogan").value = st.slogan; }
    const n0 = MEMO && MEMO.lire("lms-nom");
    if (!nomTouche && n0) { st.nom = n0.slice(0, 30); $("#bcNom").value = st.nom; }
    $("#bcNom").addEventListener("input", e => { nomTouche = true; st.nom = e.target.value; planifier(true); });
    document.addEventListener("lms:nom", e => { if (!nomTouche && e.detail) { st.nom = e.detail; $("#bcNom").value = e.detail; planifier(true); } });
    $("#bcSlogan").addEventListener("input", e => { st.slogan = e.target.value; planifier(false); });
    $("#bcAc").addEventListener("input", e => { st.ac = e.target.value.toUpperCase(); planifier(true); });
    $("#bcTpl").addEventListener("change", e => { tplId = e.target.value; planifier(true); });
    $("#bcRandom").addEventListener("click", hasard);
    window.LMSCore && window.LMSCore.ajouter(S => {
      if (!vpM) return;
      const r = $("#bcVp").getBoundingClientRect();
      if (r.bottom < 0 || r.top > S.vh) return;
      const t = (S.t / 9000) % 2, p = t < 1 ? t : 2 - t;
      window.LMSCore.defiler(vpM, .5 - .5 * Math.cos(Math.PI * p));
    });
    planifier(true);
  }

  // logo repris de la mémoire de l'onglet (créé sur /marque/, commandé sur /soumission/)
  try {
    const d = MEMO && valider(JSON.parse(MEMO.lire("lms-marque") || "null"));
    if (d) { ["nom", "slogan", "perso", "sym", "ico", "pal", "ac", "lay"].forEach(k => { st[k] = d[k]; }); restaure = true; }
  } catch (e) { /* illisible : logo d'exemple */ }

  window.LMSMarque = { etat, logo, couleurs, slug, valider, DEFAUT, noyau: { STY, PERS, PALS, ICONES, NOMS_POLICES, symbole, parts } };
  document.addEventListener("DOMContentLoaded", init);
})();
