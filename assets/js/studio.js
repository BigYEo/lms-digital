/* LMS Digital — studio de marque (page /marque/) : l'interface. Le dessin des logos est dans marque.js (LMSMarque).
   Parcours : nom + métier → propositions → ajustements (symbole, police, couleurs, disposition) avec les tests
   (en petit, une seule couleur, contraste) → variations, favoris comparés et mélangés → maquettes et futur site → forfaits.
   Rien ne quitte le navigateur : favoris dans l'onglet, brouillon partagé dans la partie de l'adresse après « # ». */
(function () {
  "use strict";
  const M = window.LMSMarque; if (!M) return;
  const N = M.noyau, CAT = JSON.parse(document.getElementById("catalogue").textContent);
  const MEMO = window.LMSMemo || null, P = LMSApercus.POLICES, NB = "\u00a0";
  const RACINE = document.documentElement.dataset.racine || "";
  const $ = s => document.querySelector(s), $$ = s => Array.from(document.querySelectorAll(s));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const q = s => s.replace(/"/g, "'");
  const fmt = n => Number(n).toLocaleString("fr-CA").replace(/\s/g, NB) + NB + "$";
  const FM = Object.fromEntries(CAT.createur_marque.forfaits.map(f => [f.id, f]));
  const COEUR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.500S3.500 15 3.500 8.800A4.700 4.700 0 0 1 12 6a4.700 4.700 0 0 1 8.500 2.800C20.500 15 12 20.500 12 20.500z"/></svg>';
  const MAX_FAVS = 3;

  const st = () => M.etat();
  const ui = { tirage: 0, fond: "clair", favs: [], tour: 0, icoTous: false, palTous: false, tpl: "", tplChoisi: false, metierChoisi: false, props: [], vars: [], mels: [], mel: false };

  /* ------------------------------------------------------------------ petits outils */
  const dire = t => { const l = $("#stLive"); l.textContent = ""; setTimeout(() => { l.textContent = t; }, 60); };
  function decrire(s) {
    const per = N.PERS[s.perso], bouts = [];
    if (s.sym === "icone") bouts.push("symbole " + (N.MOTIFS[s.ico] ? N.MOTIFS[s.ico][0] : N.ICO_NOMS[s.ico] || "du métier").toLowerCase() + (s.cad === "nu" ? ", sans cadre" : ""));
    else if (s.sym === "mono") bouts.push(s.mo === "duo" ? "initiale et symbole du métier" : "initiales");
    else bouts.push(s.sym === "forme" ? "forme abstraite" : "nom seul");
    bouts.push("police " + per.nom.toLowerCase(), "couleurs " + (s.ac ? "sur mesure" : N.PAL_NOMS[s.pal].toLowerCase()), { h: "côte à côte", v: "empilé", badge: "en plaque" }[s.lay]);
    return bouts.join(", ");
  }
  /* Ajuste la taille d'un logo à sa boîte ([data-fit="taille maximale en px"]) : jamais coupé, jamais minuscule dans une grande boîte. */
  function ajuster(racine = document) {
    racine.querySelectorAll("[data-fit]").forEach(b => {
      const l = b.querySelector(".bl"); if (!l) return;
      const max = parseFloat(b.dataset.fit) || 40;
      l.style.fontSize = "20px";
      const w = l.offsetWidth, h = l.offsetHeight, cs = getComputedStyle(b);
      const bw = b.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), bh = b.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      if (!w || !h || bw <= 0 || bh <= 0) return;
      l.style.fontSize = Math.max(4, Math.min(max, 20 * Math.min(bw / w, bh / h))).toFixed(2) + "px";
    });
  }
  // carré d'icône (favicône, photo de profil) : comme l'icône de la Trousse (fond couleur principale, symbole à 63 %)
  const icone = (s, px, cls = "") => { const k = M.couleurs(s); return `<span class="ic ${cls}" style="width:${px}px;height:${px}px;font-size:${px * .37}px;background:${k.ink};color:${k.paper}">${M.pastille(s, "fonce")}</span>`; };
  const tuile = (s, v = "clair") => { const k = M.couleurs(s); const [bg, fg] = v === "fonce" ? [k.ink, k.paper] : v === "accent" ? [k.ac, k.surAc] : [k.paper, k.ink]; return `style="background:${bg};color:${fg}"`; };

  /* ------------------------------------------------------------------ favoris (gardés dans l'onglet) */
  const estFav = s => ui.favs.some(f => M.cle(f) === M.cle(s) && f.nom === s.nom);
  function basculerFav(s, quoi = "Ce logo") {
    const i = ui.favs.findIndex(f => M.cle(f) === M.cle(s) && f.nom === s.nom);
    if (i >= 0) { ui.favs.splice(i, 1); dire(quoi + " : retiré des favoris."); }
    else {
      if (ui.favs.length >= MAX_FAVS) { const o = ui.favs.shift(); dire(`${quoi} : gardé en favori. Le plus ancien favori a été retiré (${MAX_FAVS} au plus, pour bien comparer).`); void o; }
      else dire(quoi + " : gardé en favori. Vos favoris sont comparés plus bas.");
      ui.favs.push(M.nu(s));
    }
    ui.mel = false;
    if (MEMO) MEMO.ecrire("lms-favoris", JSON.stringify(ui.favs));
    rendre();
  }

  /* ------------------------------------------------------------------ rendu */
  let raf = 0, siteT = 0;
  function planifier(site = true) {
    if (site) { clearTimeout(siteT); siteT = setTimeout(monterSite, 260); }
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; rendre(); });
  }
  function carte(s, i, groupe, quoi) {
    const nom = quoi || `Proposition ${i + 1}`, fav = estFav(s);
    return `<li class="lg${M.cle(s) === M.cle(st()) ? " on" : ""}"><button type="button" class="lg-b" data-g="${groupe}" data-i="${i}" data-d="${esc(quoi ? "" : nom + NB + ": ")}${esc(decrire(s))}. Ajuster ce logo"><span class="lg-c" data-fit="26" aria-hidden="true" ${tuile(s)}>${M.logo(s, "clair", { slogan: false })}</span>${quoi ? `<span class="lg-q" aria-hidden="true">${esc(quoi)}</span>` : ""}</button><button type="button" class="lg-f" data-g="${groupe}" data-i="${i}" aria-pressed="${fav}" aria-label="${fav ? "Retirer des favoris" : "Garder en favori"}${NB}: ${esc(nom.toLowerCase())}">${COEUR}</button></li>`;
  }
  function rendre() {
    const s = st(), k = s.couleurs, per = N.PERS[s.perso], met = N.MET[s.metier] || N.MET.autre;
    // propositions
    ui.props = M.propositions(s.nom, met.id, ui.tirage, s.slogan);
    $("#stPropT").textContent = `${ui.props.length} propositions pour ${s.nom.trim() || "votre entreprise"}`;
    $("#stProps").innerHTML = ui.props.map((p, i) => carte(p, i, "p")).join("");
    // scène
    const sc = $("#stScene"), [bg, fg] = ui.fond === "fonce" ? [k.ink, k.paper] : ui.fond === "accent" ? [k.ac, k.surAc] : [k.paper, k.ink];
    sc.style.background = bg; sc.style.color = fg;
    sc.innerHTML = `<span class="sc-in" data-fit="54">${M.logo(s, ui.fond)}</span>`;
    sc.setAttribute("aria-label", `Aperçu du logo de ${s.nom}${NB}: ${decrire(s)}`);
    if (ui.vu !== M.cle(s) + ui.fond) { ui.vu = M.cle(s) + ui.fond; sc.classList.remove("joue"); void sc.offsetWidth; sc.classList.add("joue"); }
    $$("#stFonds button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === ui.fond)));
    const fav = estFav(s); $("#stFav").setAttribute("aria-pressed", String(fav)); $("#stFav span").textContent = fav ? "Dans vos favoris" : "Garder en favori";
    // tests
    const L = M.lisibilite(s), noir = { ...s, nb: "noir" }, blanc = { ...s, nb: "blanc" };
    $("#stTests").innerHTML = `
      <div class="te te-petit" role="img" aria-label="Test en petit${NB}: le symbole en 16, 24, 32 et 48 pixels, et dans un onglet de navigateur">
        <span class="te-t">En petit</span>
        <div class="te-onglet"><span class="te-tab">${icone(s, 16)}<span>${esc(s.nom)}</span></span><span class="te-tab te-tab2"></span></div>
        <div class="te-tailles">${[16, 24, 32, 48].map(t => `<span>${icone(s, t)}<small>${t}${NB}px</small></span>`).join("")}</div>
      </div>
      <div class="te te-nb" role="img" aria-label="Test en une seule couleur${NB}: le logo en noir sur blanc et en blanc sur noir">
        <span class="te-t">En une seule couleur</span>
        <div class="te-nb2"><span data-fit="15" style="background:#fff;color:#000">${M.logo(noir, "clair", { slogan: false })}</span><span data-fit="15" style="background:#000;color:#fff">${M.logo(blanc, "clair", { slogan: false })}</span></div>
      </div>
      <div class="te te-lis te-${L.niveau}">
        <span class="te-t">Lisibilité des couleurs</span>
        <p><b>${L.niveau === "bon" ? "Lisible" : L.niveau === "attention" ? "Lisible, avec une réserve" : "À corriger"}</b> ${esc(L.message)}</p>
        <small>Nom sur fond clair${NB}: ${String(L.texte).replace(".", ",")} pour 1. Repère d'accessibilité${NB}: 4,5 pour 1.</small>
      </div>`;
    $("#stLis").textContent = (L.niveau === "bon" ? "Lisible. " : L.niveau === "attention" ? "Lisible, avec une réserve. " : "À corriger. ") + L.message;
    $("#stLis").className = "stu-lis te-" + L.niveau;
    // réglages
    const presser = (sel, val) => $$(sel + " button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === String(val))));
    presser("#bcSym", s.sym); presser("#bcPerso", s.perso); presser("#bcLay", s.lay); presser("#stCad", s.cad); presser("#stInv", s.inv ? "1" : "0");
    const icos = ui.icoTous ? Object.keys(N.MOTIFS) : met.motifs.concat(N.MOTIFS[s.ico] && !met.motifs.includes(s.ico) ? [s.ico] : []);
    $("#bcIco").innerHTML = icos.map(id => `<button type="button" data-v="${id}" aria-pressed="${s.ico === id}" aria-label="${esc(N.MOTIFS[id][0])}" title="${esc(N.MOTIFS[id][0])}"><svg viewBox="0 0 64 64" aria-hidden="true">${N.MOTIFS[id][1].replace(/%A/g, "currentColor").replace(/%B/g, "var(--i2)")}</svg></button>`).join("");
    $("#stIcoL").textContent = ui.icoTous ? "Tous les symboles" : "Symboles pour " + met.nom.toLowerCase();
    $("#stIcoF").hidden = !(s.sym === "icone" || (s.sym === "mono" && s.mo === "duo"));
    $("#stCadF").hidden = !(s.sym === "icone" || s.sym === "mono");
    $("#stCad button[data-v=nu]").hidden = s.sym !== "icone";
    $("#stDuoF").hidden = s.sym !== "mono"; $("#stDuo").checked = s.mo === "duo";
    const pals = ui.palTous ? N.PALS.map((_, i) => i) : met.pals.concat(!s.ac && !met.pals.includes(s.pal) ? [s.pal] : []);
    $("#bcPal").innerHTML = pals.map(i => { const p = N.PALS[i]; return `<button type="button" data-v="${i}" aria-pressed="${!s.ac && s.pal === i}" aria-label="Palette ${esc(N.PAL_NOMS[i])}" title="${esc(N.PAL_NOMS[i])}" style="--a:${p[0]};--b:${p[1]};--c:${p[2]}"><i></i><i></i><i></i></button>`; }).join("");
    $("#stPalL").textContent = ui.palTous ? "Toutes les palettes" : "Palettes pour " + met.nom.toLowerCase();
    $("#bcAc").value = k.ac;
    $("#stPolMot").textContent = `${N.NOMS_POLICES[per.police]}. ${N.POLICE_MOT[s.perso]}`;
    const deux = N.parts(s.nom, false).n2 !== "";
    $("#stInvF").hidden = !deux;
    if (deux) { const w = s.nom.trim().split(/\s+/); $("#stInv").innerHTML = [["0", w[0]], ["1", w.slice(1).join(" ")]].map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${String(s.inv ? "1" : "0") === v}">${esc(t)}</button>`).join(""); }
    $("#stResSym").textContent = s.sym === "icone" ? (N.MOTIFS[s.ico] ? N.MOTIFS[s.ico][0] : N.ICO_NOMS[s.ico] || "") : N.SYMS.find(x => x[0] === s.sym)[1];
    $("#stResPol").textContent = per.nom; $("#stResPal").textContent = s.ac ? "Sur mesure" : N.PAL_NOMS[s.pal]; $("#stResLay").textContent = N.LAYS.find(x => x[0] === s.lay)[1];
    // variations, favoris, mélanges
    ui.vars = M.variations(s, ui.tour);
    $("#stVars").innerHTML = ui.vars.map((v, i) => carte(v, i, "v", v.quoi)).join("");
    favoris(s);
    vie(s); recap(s); liens(s);
    ajuster();
    // nom accessible des cartes : le texte qu'on voit sur la carte, puis sa description (WCAG 2.5.3)
    $$(".lg-b").forEach(b => b.setAttribute("aria-label", b.innerText.replace(/\s+/g, " ").trim() + ". " + b.dataset.d));
  }

  function favoris(s) {
    const z = $("#comparer"); z.hidden = !ui.favs.length; if (!ui.favs.length) return;
    $("#stCmpT").textContent = ui.favs.length > 1 ? `Vos ${ui.favs.length} favoris, côte à côte` : "Votre favori. Gardez-en un autre pour comparer";
    $("#stFavs").innerHTML = ui.favs.map((f, i) => {
      const L = M.lisibilite(f), on = M.cle(f) === M.cle(s) && f.nom === s.nom;
      return `<li class="fv${on ? " on" : ""}"><div class="fv-v" role="img" aria-label="Favori ${i + 1}${NB}: ${esc(f.nom)}, ${esc(decrire(f))}">
        <span class="fv-a" data-fit="30" ${tuile(f)}>${M.logo(f, "clair")}</span>
        <span class="fv-b" data-fit="17" ${tuile(f, "fonce")}>${M.logo(f, "fonce", { slogan: false })}</span>
        <span class="fv-c" style="background:#fff;color:#000"><span data-fit="13">${M.logo({ ...f, nb: "noir" }, "clair", { slogan: false })}</span><span class="fv-i">${icone(f, 16)}${icone(f, 32)}</span></span></div>
        <p class="fv-n"><b>Favori ${i + 1}</b> ${esc(decrire(f))}. ${L.niveau === "bon" ? "Couleurs lisibles." : L.niveau === "attention" ? "Couleurs lisibles, accent pâle sur fond clair." : "Couleurs à corriger."}</p>
        <div class="fv-x"><button type="button" class="stu-b stu-b-plein" data-fv="prendre" data-i="${i}"${on ? " disabled" : ""}>${on ? "C'est le logo affiché" : "Continuer avec celui-ci"}</button><button type="button" class="stu-b" data-fv="retirer" data-i="${i}" aria-label="Retirer le favori ${i + 1}">Retirer</button></div></li>`;
    }).join("");
    const mb = $("#stMel"); mb.hidden = ui.favs.length < 2; mb.setAttribute("aria-expanded", String(ui.mel));
    mb.textContent = ui.favs.length > 2 ? "Mélanger les deux premiers" : "Mélanger ces deux favoris";
    ui.mels = ui.mel && ui.favs.length >= 2 ? M.melanger(ui.favs[0], ui.favs[1]) : [];
    $("#stMelZ").hidden = !ui.mels.length;
    $("#stMels").innerHTML = ui.mels.map((v, i) => carte(v, i, "m", v.quoi)).join("");
  }

  /* ------------------------------------------------------------------ maquettes dessinées en code */
  function vie(s) {
    const k = s.couleurs, dom = s.domaine, per = N.PERS[s.perso], y = N.STY[s.perso], fd = q(P[per.police]);
    const mur = N.mix(k.ink, "#8A8F98", .35), sol = N.mix(k.ink, "#000000", .35), ombre = N.mix(k.paper, k.ink, .16);
    const clair = M.logo(s, "clair", { slogan: false }), fonce = M.logo(s, "fonce", { slogan: false });
    const tel = "819" + NB + "555-0100";
    const F = (cls, titre, alt, corps) => `<figure class="maq ${cls}"><div class="maq-in wm" role="img" aria-label="${esc(alt)}">${corps}</div><figcaption>${titre}</figcaption></figure>`;
    $("#stVie").innerHTML = [
      F("maq-ens", "Enseigne et vitrine", `Maquette${NB}: l'enseigne de ${s.nom} au-dessus d'une vitrine`,
        `<svg viewBox="0 0 400 250" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="400" height="250" fill="${mur}"/><g fill="none" stroke="#000" stroke-opacity=".12">${[30, 60, 90, 120].map(y0 => `<path d="M0 ${y0}h400"/>`).join("")}</g>
          <rect x="52" y="34" width="296" height="74" rx="5" fill="#000" opacity=".25" transform="translate(3 5)"/><rect x="52" y="34" width="296" height="74" rx="5" fill="${k.paper}"/>
          <rect x="40" y="126" width="320" height="7" fill="${k.ac}"/><rect x="52" y="140" width="170" height="92" fill="#1C2733"/><path d="M52 140h70l-50 92H52z" fill="#fff" opacity=".07"/>
          <rect x="240" y="140" width="108" height="110" fill="#1C2733"/><rect x="246" y="146" width="96" height="104" fill="none" stroke="${k.paper}" stroke-opacity=".5" stroke-width="2"/><rect x="330" y="196" width="4" height="22" rx="2" fill="${k.paper}"/>
          <rect y="232" width="240" height="18" fill="${sol}"/><rect x="348" y="232" width="52" height="18" fill="${sol}"/></svg>
        <span class="maq-z ens-p" data-fit="30" style="color:${k.ink}">${clair}</span><span class="maq-z ens-v" style="color:${k.paper}">${M.pastille(s, "accent")}</span>`),
      F("maq-cam", "Camionnette", `Maquette${NB}: le lettrage de ${s.nom} sur le côté d'une camionnette, avec le téléphone et ${dom}`,
        `<svg viewBox="0 0 400 250" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="400" height="250" fill="${ombre}"/><rect y="204" width="400" height="46" fill="${N.mix(ombre, k.ink, .25)}"/>
          <ellipse cx="200" cy="208" rx="176" ry="7" fill="#000" opacity=".2"/>
          <path d="M22 196V62a12 12 0 0 1 12-12h212v146z" fill="#fff"/><path d="M246 70h54c10 0 17 4 23 12l27 38c12 4 26 9 26 26v50H246z" fill="#fff"/>
          <path d="M258 82h40c6 0 10 2 14 8l22 30h-76z" fill="#1C2733"/><path d="M22 168h354v28H22z" fill="${k.ac}"/><path d="M246 50v146" stroke="#000" stroke-opacity=".14" stroke-width="2"/>
          <rect x="262" y="132" width="16" height="5" rx="2.500" fill="#000" opacity=".3"/><rect x="368" y="150" width="8" height="14" rx="2" fill="#F5C542"/>
          <g fill="#14171C"><circle cx="92" cy="198" r="27"/><circle cx="312" cy="198" r="27"/></g><g fill="#C9CDD3"><circle cx="92" cy="198" r="12"/><circle cx="312" cy="198" r="12"/></g></svg>
        <span class="maq-z cam-l" data-fit="26" style="color:${k.ink}">${clair}</span><span class="maq-z cam-t" style="color:${k.surAc};font-family:${q(P[per.texte_police])}">${tel} · ${esc(dom)}</span>`),
      F("maq-carte", "Carte d'affaires", `Maquette${NB}: les cartes d'affaires de ${s.nom}, avec votre nom, le téléphone, le courriel et ${dom}`,
        `<div class="ca" style="background:${N.mix(k.paper, k.ink, .1)}"><div class="ca-r" style="background:${k.ink};color:${k.paper}"><span data-fit="17">${fonce}</span></div>
          <div class="ca-v" style="background:#fff;color:${k.ink};font-family:${q(P[per.texte_police])}"><i style="background:${k.ac}"></i><b>Votre nom</b><span>Propriétaire</span><em>${tel}<br>bonjour@${esc(dom)}<br>${esc(dom)}</em></div></div>`),
      F("maq-cas", "Casquette et chandail", `Maquette${NB}: le symbole de ${s.nom} brodé sur une casquette et imprimé sur un chandail`,
        `<svg viewBox="0 0 400 250" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="400" height="250" fill="${N.mix(k.paper, k.ink, .07)}"/>
          <path d="M40 158C40 78 76 46 112 46s72 32 72 112z" fill="${k.ink}"/><path d="M112 46c-22 26-30 70-28 112M112 46c22 26 30 70 28 112" fill="none" stroke="#fff" stroke-opacity=".14" stroke-width="1.500"/>
          <circle cx="112" cy="46" r="5" fill="${k.ac}"/><path d="M34 156c40-14 116-14 156 0 6 18-30 42-78 42s-84-24-78-42z" fill="${k.ac}"/><path d="M40 160c38-11 106-11 144 0" fill="none" stroke="#000" stroke-opacity=".18" stroke-width="2"/>
          <path d="M252 40l34-14c8 12 36 12 44 0l34 14 32 44-28 20-14-18v132H260V86l-14 18-28-20z" fill="${k.paper}" stroke="${N.mix(k.paper, k.ink, .2)}" stroke-width="1.500"/><path d="M286 26c8 12 36 12 44 0" fill="none" stroke="${k.ac}" stroke-width="5"/></svg>
        <span class="maq-z cas-c" style="color:${k.paper}">${M.pastille(s, "fonce")}</span><span class="maq-z cas-t" data-fit="12" style="color:${k.ink}">${clair}</span>`),
      F("maq-pub", "Publication", `Maquette${NB}: une publication de ${s.nom} sur les réseaux sociaux, avec sa photo de profil`,
        `<div class="pu" style="background:${N.mix(k.paper, k.ink, .08)}"><div class="pu-c"><div class="pu-h">${icone(s, 30, "rond")}<span><b>${esc(s.nom)}</b><small>Il y a 2${NB}h</small></span></div>
          <div class="pu-i" style="background:${k.ac};color:${k.surAc}"><span data-fit="15">${M.logo(s, "accent", { slogan: false })}</span><p style="font-family:${fd};font-weight:${y.w};font-stretch:${y.st};text-transform:${y.tt === "lowercase" ? "none" : y.tt}">${esc(s.slogan || "Notre nouveau site est en ligne.")}</p><small>${esc(dom)}</small></div>
          <div class="pu-p"><i></i><i></i><i></i></div></div></div>`),
      F("maq-ong", "Onglet et écran d'accueil", `Maquette${NB}: l'icône de ${s.nom} dans un onglet de navigateur et sur l'écran d'accueil d'un cellulaire`,
        `<div class="og" style="background:${N.mix(k.paper, k.ink, .05)}"><div class="og-n"><div class="og-t"><span class="og-tab on">${icone(s, 16)}<span>${esc(s.nom)}</span><i>×</i></span><span class="og-tab">Nouvel onglet</span></div><div class="og-a"><span>https://${esc(dom)}</span></div>
          <div class="og-p" style="background:${k.paper};color:${k.ink}"><span data-fit="13">${clair}</span></div></div>
          <div class="og-tel" style="background:${k.ink}"><span class="og-app">${icone(s, 44, "app")}<small style="color:${k.paper}">${esc(N.parts(s.nom, s.inv).n1.slice(0, 11))}</small></span><span class="og-app"><span class="ic app" style="width:44px;height:44px;background:${N.mix(k.ink, "#FFFFFF", .16)}"></span><small style="color:${k.paper}">Photos</small></span></div></div>`)
    ].join("");
  }

  /* ------------------------------------------------------------------ futur site (mini-site d'un modèle LMS, à la marque du client) */
  let vpM = null;
  function monterSite() {
    const C = window.LMSCore, vp = $("#bcVp"); if (!C || !vp) return;
    const s = st(), k = s.couleurs, per = N.PERS[s.perso];
    const T = modele(s) || CAT.templates[0];
    $("#bcTpl").value = T.id; $("#bcUrl").textContent = s.domaine;
    if (vpM) C.demonter(vpM);
    vpM = C.monter(vp, T, "d", { marque: { nom: s.nom, pal: [k.paper, k.ink, k.ac, k.mid], polices: [per.police, per.texte_police], logo: M.logo(s, "clair", { slogan: false }) } });
    vpM.layer.classList.add("fade");
    liens(s);
  }
  // modèle du futur site : celui du métier, tant que le visiteur n'en a pas choisi un autre
  function modele(s) {
    if (!ui.tplChoisi) ui.tpl = (N.MET[s.metier] || N.MET.autre).tpl;
    return CAT.templates.find(x => x.id === ui.tpl);
  }
  /* Lien et note sous « Et sur votre futur site » : remplis dès le premier rendu (rendre), pas seulement quand le mini-site est
     monté (monterSite, 260 ms plus tard). Sur ordinateur, la colonne de texte est centrée à côté de l'aperçu : une note ajoutée
     après coup la faisait grandir et remontait le titre au-dessus d'elle pendant que nav.js rétablissait la position. */
  function liens(s) {
    const T = modele(s);
    const a = $("#stSite");
    if (T) {
      a.href = `${RACINE}soumission/?modele=${encodeURIComponent(T.id)}&marque=kit`;
      $("#stSiteN").textContent = `Modèle «${NB}${T.type}${NB}» (${T.metier}). L'assistant affiche le total du site et du logo avant tout paiement${NB}; vous y choisissez aussi votre forfait de marque.`;
    }
  }
  function recap(s) {
    const k = s.couleurs, kit = FM.kit;
    $("#stRecap").innerHTML = `<div class="rc-l" role="img" aria-label="Votre brouillon${NB}: ${esc(s.nom)}, ${esc(decrire(s))}" ${tuile(s)}><span data-fit="22">${M.logo(s, "clair")}</span></div>
      <div class="rc-t"><b>Votre brouillon</b><p>${esc(decrire(s).replace(/^./, c => c.toUpperCase()))}. Avec la Trousse autonome, vous téléchargez ce logo tel quel. Avec les deux autres forfaits, il sert de point de départ à notre travail.</p>
      <span class="rc-c">${[k.ink, k.ac, k.paper].map(c => `<i style="background:${c}"></i><code>${c.toUpperCase()}</code>`).join("")}</span></div>`;
    $("#stSortie").innerHTML = `<p><b>Ce logo vous plaît${NB}?</b> Ses fichiers coûtent ${fmt(kit.prix)}, avant taxes. ${esc(kit.delai)}.</p>
      <a class="btn" href="${RACINE}soumission/?marque=kit">Obtenir les fichiers de ce logo</a>
      <a class="stu-lien" href="#fichiers">Comparer avec le travail d'un designer, dès ${fmt(FM.logo ? FM.logo.prix : kit.prix)}</a>`;
  }
  /* Prix et contenu des forfaits, tirés du catalogue (jamais écrits à la main). */
  function statique() {
    const F = CAT.createur_marque.forfaits;
    $("#stPrix").innerHTML = `<b>Créer, comparer et partager${NB}: gratuit.</b> Les fichiers${NB}: ${F.map(f => `<span>${esc(f.nom)} <b>${fmt(f.prix)}</b></span>`).join(", ")}. <a href="#fichiers">Voir ce que chaque forfait livre</a>`;
    const pl = n => (n > 1 ? "s" : "");
    $("#stDetails").innerHTML = `<details class="sor-d"${matchMedia("(min-width: 860px)").matches ? " open" : ""}><summary>Le détail de chaque forfait${NB}: fichiers, propositions, corrections et délais</summary><div class="sor-dg">${F.map(f => {
      const design = Number(f.propositions) > 0;
      const lignes = [["Qui dessine", design ? "LMS Digital, à partir de votre brouillon et de votre questionnaire de marque (5 minutes, après le paiement)" : "Vous, dans ce studio. Les fichiers sont ceux du logo affiché"],
        ["Propositions", design ? `${f.propositions} proposition${pl(f.propositions)}, ${f.delai} après la réception de votre questionnaire` : "Aucune : vous recevez le logo que vous avez créé"],
        ["Corrections", design ? `${f.corrections} série${pl(f.corrections)} de corrections` : "Vous ajustez vous-même, ici, autant que vous voulez avant de payer"],
        ["Fichiers finaux", design ? `${f.delai_final} après votre approbation` : f.delai],
        ["Livraison", f.livraison.charAt(0).toUpperCase() + f.livraison.slice(1)]];
      return `<div class="sor-f"><h3>${esc(f.nom)} <span>${fmt(f.prix)}</span></h3><dl>${lignes.map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join("")}<dt>Formats</dt><dd><ul>${(f.formats || []).map(x => `<li>${esc(x.charAt(0).toUpperCase() + x.slice(1))}</li>`).join("")}</ul></dd></dl></div>`;
    }).join("")}</div></details>`;
  }

  /* ------------------------------------------------------------------ boutons fixes */
  function boutons() {
    $("#stMetier").innerHTML = N.METIERS.map(m => `<option value="${m.id}">${esc(m.nom)}</option>`).join("");
    $("#stFonds").innerHTML = [["clair", "Clair"], ["fonce", "Foncé"], ["accent", "Accent"]].map(([v, n]) => `<button type="button" data-v="${v}" aria-pressed="false">${n}</button>`).join("");
    $("#bcSym").innerHTML = N.SYMS.map(([id, n, d]) => `<button type="button" data-v="${id}" aria-pressed="false">${n}<small>${d}</small></button>`).join("");
    $("#stCad").innerHTML = N.CADS.map(([id, n]) => `<button type="button" data-v="${id}" aria-pressed="false">${n}</button>`).join("");
    $("#bcPerso").innerHTML = CAT.createur_marque.personnalites.map(p => `<button type="button" data-v="${p.id}" aria-pressed="false"><span style="font-family:${q(P[p.police])};font-weight:${N.STY[p.id].w};font-stretch:${N.STY[p.id].st}">${esc(p.nom)}</span><small>${esc(p.texte)}</small></button>`).join("");
    $("#bcLay").innerHTML = N.LAYS.map(([id, n]) => `<button type="button" data-v="${id}" aria-pressed="false">${n}</button>`).join("");
    $("#bcTpl").innerHTML = CAT.templates.map(t => `<option value="${t.id}">${esc(t.metier)} · ${esc(t.type)}</option>`).join("");
  }

  function prendre(s, quoi) {
    M.definir({ ...M.nu(s), nom: st().nom, slogan: st().slogan });
    ui.tour = 0; planifier(true);
    if (quoi) dire(quoi);
  }
  function init() {
    if (!$("#bcForm") || !$("#stScene")) return;
    const wm = `<svg xmlns='http://www.w3.org/2000/svg' width='250' height='130'><text x='10' y='78' transform='rotate(-20 125 65)' font-family='monospace' font-size='12' letter-spacing='2' fill='rgba(128,128,128,0.30)'>APERÇU · LMS DIGITAL</text></svg>`;
    document.documentElement.style.setProperty("--wm", `url("data:image/svg+xml,${encodeURIComponent(wm)}")`);
    $("#bcForm").addEventListener("submit", e => e.preventDefault());
    boutons(); statique();

    // 1) brouillon reçu par un lien (#b=…) ; 2) logo commencé dans cet onglet ; 3) nom tapé sur une autre page ; 4) exemple
    let nomTouche = M.restaure && st().nom !== M.DEFAUT, partage = false;
    const h = /^#b=([A-Za-z0-9_-]+)$/.exec(location.hash);
    if (h) { const d = M.decoder(h[1]); if (d) { M.definir(d); nomTouche = true; partage = true; ui.metierChoisi = !!d.metier; } history.replaceState(null, "", location.pathname + location.search); }
    if (M.restaure && st().metier) ui.metierChoisi = true;
    const n0 = MEMO && MEMO.lire("lms-nom");
    if (!nomTouche && n0) M.definir({ nom: n0.slice(0, 30) });
    if (!st().metier || (!ui.metierChoisi && !partage)) {
      const g = M.deviner(st().nom) || st().metier || "autre";
      if (!M.restaure && !partage) { const p = M.propositions(st().nom, g, 0)[0]; M.definir({ ...p, nom: st().nom, slogan: st().slogan }); } else M.definir({ metier: g });
    }
    try { const f = JSON.parse((MEMO && MEMO.lire("lms-favoris")) || "[]"); if (Array.isArray(f)) ui.favs = f.map(M.valider).filter(Boolean).map(M.nu).slice(0, MAX_FAVS); } catch (e) { /* favoris illisibles : aucun */ }
    $("#bcNom").value = st().nom; $("#bcSlogan").value = st().slogan; $("#stMetier").value = st().metier || "autre";

    // nom et métier : les propositions suivent à chaque lettre ; le premier logo est choisi pour le visiteur tant qu'il n'a rien ajusté
    let ajuste = M.restaure || partage;
    const depart = () => { if (!ajuste) { const p = M.propositions(st().nom, st().metier || "autre", ui.tirage, st().slogan)[0]; M.definir(p); } };
    $("#bcNom").addEventListener("input", e => {
      nomTouche = true;
      const nom = e.target.value, patch = { nom };
      if (!ui.metierChoisi) { const g = M.deviner(nom); if (g) { patch.metier = g; $("#stMetier").value = g; } }
      patch.inv = M.generique(nom);
      M.definir(patch); depart(); planifier(true);
    });
    $("#bcNom").addEventListener("focus", e => { if (e.target.value === M.DEFAUT) e.target.select(); });
    document.addEventListener("lms:nom", e => { if (!nomTouche && e.detail) { M.definir({ nom: e.detail, inv: M.generique(e.detail) }); $("#bcNom").value = e.detail; depart(); planifier(true); } });
    $("#stMetier").addEventListener("change", e => {
      ui.metierChoisi = true; ui.tirage = 0; ui.icoTous = false; ui.palTous = false;
      M.definir({ metier: e.target.value });
      const p = M.propositions(st().nom, e.target.value, 0, st().slogan)[0]; M.definir(p); ajuste = false;
      planifier(true); dire(`Métier${NB}: ${N.MET[e.target.value].nom}. Nouvelles propositions affichées.`);
    });
    $("#bcSlogan").addEventListener("input", e => { M.definir({ slogan: e.target.value }); planifier(false); });

    // propositions, variations, mélanges : choisir ou garder en favori
    const liste = g => ({ p: ui.props, v: ui.vars, m: ui.mels }[g] || []);
    document.addEventListener("click", e => {
      const b = e.target.closest(".lg-b"), f = e.target.closest(".lg-f");
      if (b) {
        const s = liste(b.dataset.g)[+b.dataset.i]; if (!s) return;
        ajuste = true; const g = b.dataset.g, i = +b.dataset.i;
        prendre(s, "Logo choisi. Ajustez-le dans l'atelier, juste en dessous.");
        if (g === "p") requestAnimationFrame(() => { const at = $("#atelier"); $("#stAtT").focus({ preventScroll: true }); if (at.getBoundingClientRect().top > innerHeight * .6) at.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }); });
        else requestAnimationFrame(() => { const n = document.querySelector(`.lg-b[data-g="${g}"][data-i="${i}"]`) || $("#stAtT"); n.focus({ preventScroll: true }); });
      } else if (f) {
        const s = liste(f.dataset.g)[+f.dataset.i]; if (!s) return;
        const g = f.dataset.g, i = +f.dataset.i;
        basculerFav({ ...s, nom: st().nom, slogan: st().slogan }, f.dataset.g === "p" ? `Proposition ${i + 1}` : "Ce logo");
        requestAnimationFrame(() => { const n = document.querySelector(`.lg-f[data-g="${g}"][data-i="${i}"]`); n && n.focus({ preventScroll: true }); });
      }
    });
    $("#stAutres").addEventListener("click", () => { ui.tirage++; planifier(false); dire("Autres propositions affichées."); });
    $("#stVarPlus").addEventListener("click", () => { ui.tour += 2; planifier(false); dire("Autres variations affichées."); });

    // réglages
    const on = (sel, f) => $(sel).addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (!b) return; ajuste = true; f(b.dataset.v); planifier(true); requestAnimationFrame(() => { const n = $(`${sel} button[data-v="${b.dataset.v}"]`); n && n.focus({ preventScroll: true }); }); });
    on("#bcSym", v => { const met = N.MET[st().metier] || N.MET.autre, p = { sym: v }; if (v === "icone" && !N.MOTIFS[st().ico]) p.ico = met.motifs[0]; if (v !== "icone" && st().cad === "nu") p.cad = ""; M.definir(p); });
    on("#bcIco", v => M.definir({ ico: v }));
    on("#stCad", v => M.definir({ cad: v }));
    on("#bcPerso", v => M.definir({ perso: v }));
    on("#bcPal", v => M.definir({ pal: +v, ac: "" }));
    on("#bcLay", v => M.definir({ lay: v }));
    on("#stInv", v => M.definir({ inv: v === "1" }));
    $("#stFonds").addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (b) { ui.fond = b.dataset.v; planifier(false); requestAnimationFrame(() => $(`#stFonds button[data-v="${ui.fond}"]`).focus({ preventScroll: true })); } });
    $("#stDuo").addEventListener("change", e => { ajuste = true; const met = N.MET[st().metier] || N.MET.autre; M.definir({ mo: e.target.checked ? "duo" : "", ico: N.MOTIFS[st().ico] ? st().ico : met.motifs[0] }); planifier(true); });
    $("#bcAc").addEventListener("input", e => { ajuste = true; M.definir({ ac: e.target.value.toUpperCase() }); planifier(true); });
    $("#stIcoPlus").addEventListener("click", e => { ui.icoTous = !ui.icoTous; e.target.setAttribute("aria-expanded", String(ui.icoTous)); e.target.textContent = ui.icoTous ? "Revenir aux symboles de votre métier" : "Voir les symboles des autres métiers"; planifier(false); });
    $("#stPalPlus").addEventListener("click", e => { ui.palTous = !ui.palTous; e.target.setAttribute("aria-expanded", String(ui.palTous)); e.target.textContent = ui.palTous ? "Revenir aux palettes de votre métier" : "Voir toutes les palettes"; planifier(false); });
    $("#bcTpl").addEventListener("change", e => { ui.tpl = e.target.value; ui.tplChoisi = true; monterSite(); });

    // favoris, hasard guidé, lien de partage
    $("#stFav").addEventListener("click", () => { ajuste = true; basculerFav(M.nu(st())); });
    $("#bcRandom").addEventListener("click", () => { ajuste = true; M.definir(M.hasard(st())); planifier(true); dire("Nouveau logo au hasard, dans le style de votre métier" + NB + ": " + decrire(st()) + "."); });
    $("#stLien").addEventListener("click", async e => {
      const url = location.origin + location.pathname + "#b=" + M.coder(st()), b = e.currentTarget;
      let ok = false;
      try { await navigator.clipboard.writeText(url); ok = true; } catch (err) {
        const t = document.createElement("textarea"); t.value = url; t.setAttribute("readonly", ""); t.className = "sr"; document.body.appendChild(t); t.select();
        try { ok = document.execCommand("copy"); } catch (e2) { ok = false; } t.remove(); b.focus();
      }
      b.textContent = ok ? "Lien copié" : "Copie impossible"; setTimeout(() => { b.textContent = "Copier le lien du brouillon"; }, 2600);
      dire(ok ? "Lien copié. Envoyez-le à un associé : il verra ce brouillon dans son navigateur. Le lien contient le nom de l'entreprise et vos réglages, rien d'autre." : "Le navigateur a refusé la copie. Sélectionnez l'adresse de la page à la place.");
    });
    $("#stMel").addEventListener("click", () => { ui.mel = !ui.mel; planifier(false); if (ui.mel) dire("Mélanges des deux premiers favoris affichés sous la comparaison."); });
    $("#stFavs").addEventListener("click", e => {
      const b = e.target.closest("button[data-fv]"); if (!b) return;
      const i = +b.dataset.i, f = ui.favs[i]; if (!f) return;
      if (b.dataset.fv === "prendre") { ajuste = true; M.definir(f); $("#bcNom").value = f.nom; $("#bcSlogan").value = f.slogan; planifier(true); dire(`Favori ${i + 1} repris dans l'atelier.`); $("#atelier").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }); $("#stAtT").focus({ preventScroll: true }); }
      else { basculerFav(f, `Favori ${i + 1}`); const r = $("#comparer").hidden ? $("#stFav") : $("#stFavs button"); r && r.focus({ preventScroll: true }); }
    });
    // un seul panneau ouvert à la fois sur cellulaire : l'aperçu reste à l'écran
    $$("#stCtrl details").forEach(d => d.addEventListener("toggle", () => { if (d.open && matchMedia("(max-width: 1023px)").matches) $$("#stCtrl details").forEach(o => { if (o !== d) o.open = false; }); }));

    // lien de brouillon ouvert dans un onglet où le studio est déjà affiché
    addEventListener("hashchange", () => {
      const m = /^#b=([A-Za-z0-9_-]+)$/.exec(location.hash), d = m && M.decoder(m[1]); if (!d) return;
      ajuste = true; nomTouche = true; ui.metierChoisi = !!d.metier; M.definir(d);
      $("#bcNom").value = d.nom; $("#bcSlogan").value = d.slogan; $("#stMetier").value = d.metier || "autre";
      history.replaceState(null, "", location.pathname + location.search); planifier(true); dire("Brouillon du lien affiché.");
    });
    document.fonts && document.fonts.ready.then(() => planifier(true));
    let rt = 0; addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => ajuster(), 120); });
    window.LMSCore && window.LMSCore.ajouter(S => {
      if (!vpM) return;
      const r = $("#bcVp").getBoundingClientRect();
      if (r.bottom < 0 || r.top > S.vh) return;
      const t = (S.t / 9000) % 2, p = t < 1 ? t : 2 - t;
      window.LMSCore.defiler(vpM, .5 - .5 * Math.cos(Math.PI * p));
    });
    // premier rendu tout de suite (avant DOMContentLoaded) : le studio a sa hauteur finale quand nav.js rétablit la position
    rendre(); planifier(true);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
