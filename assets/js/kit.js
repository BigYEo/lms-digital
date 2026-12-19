/* LMS Digital — générateur de la Trousse de marque (dans le navigateur du client).
   Reprend les règles de mise en page du créateur de marque (assets/js/marque.js et .bl dans site.css)
   et convertit les lettres en contours vectoriels avec les polices statiques de assets/fonts/kit :
   les fichiers s'affichent pareil partout, sans installer de police.
   Dépend de : opentype.js, JSZip, jsPDF + svg2pdf.js, LMSMarque (marque.js) et LMSApercus (apercus.js). */
(function () {
  "use strict";
  const BASE = (document.currentScript && document.currentScript.src.replace(/assets\/js\/kit\.js.*$/, "")) || "https://lmsdigital.ca/";
  const TITRE = { solide: "solide-titre", artisan: "artisan-titre", elegant: "elegant-titre", techno: "techno-titre", frais: "frais-titre", audacieux: "audacieux-titre" };
  const cache = {};
  function police(nom) {
    if (!cache[nom]) cache[nom] = fetch(BASE + "assets/fonts/kit/" + nom + ".woff")
      .then(r => { if (!r.ok) throw new Error("Police introuvable : " + nom); return r.arrayBuffer(); })
      .then(b => opentype.parse(b));
    return cache[nom];
  }
  const em = v => parseFloat(String(v).replace("em", "")) || 0;
  const r2 = n => Math.round(n * 100) / 100;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* Une ligne de texte en contours : largeur (avec l'espacement CSS après chaque lettre) et tracé. */
  function ligne(font, texte, fs, ls) {
    const gl = font.stringToGlyphs(texte), u = fs / font.unitsPerEm, pos = [];
    let x = 0;
    gl.forEach((g, i) => {
      pos.push(x);
      x += g.advanceWidth * u + ls;
      if (i < gl.length - 1) x += font.getKerningValue(g, gl[i + 1]) * u;
    });
    const A = font.tables.os2.sTypoAscender * u, D = -font.tables.os2.sTypoDescender * u;
    return { largeur: x, A, D, trace: (ox, base) => gl.map((g, i) => g.getPath(ox + pos[i], base, fs).toPathData(2)).join("") };
  }
  // ligne de hauteur lh : ligne de base = haut + (lh − (A + D)) / 2 + A (comme le navigateur, métriques typo)
  const base = (haut, lh, l) => haut + (lh - (l.A + l.D)) / 2 + l.A;

  /* Le symbole (SVG 64 × 64 de marque.js), avec le monogramme converti en contours. */
  async function symboleVectoriel(s, v, couleurTexte) {
    const N = LMSMarque.noyau;
    let m = N.symbole(s, v).replace(/currentColor/g, couleurTexte);
    const t = m.match(/<text ([^>]*)>([^<]*)<\/text>/);
    if (t) {
      const at = k => (t[1].match(new RegExp(k + '="([^"]*)"')) || [])[1];
      const f = await police(TITRE[s.perso]);
      const fs = +at("font-size"), ls = +(at("letter-spacing") || 0);
      const txt = t[2].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
      const l = ligne(f, txt, fs, ls);
      const x = +at("x") - (l.largeur - ls) / 2, y = +at("y") + (l.A - l.D) / 2;   // text-anchor middle, dominant-baseline central
      m = m.replace(t[0], `<path d="${l.trace(x, y)}" fill="${at("fill")}"/>`);
    }
    return m;
  }

  /**
   * Construit le logo en SVG vectoriel.
   * v : "clair" (texte foncé, pour fond clair) ou "fonce" (texte clair, pour fond foncé).
   * o : { slogan: true, fond: "" (couleur de fond, sinon transparent), marge: 0.35 (en em) }
   */
  async function logoSVG(s, v = "clair", o = {}) {
    const N = LMSMarque.noyau, k = LMSMarque.couleurs(s), y = N.STY[s.perso], F = 100;
    const fT = await police(TITRE[s.perso]), f6 = await police("texte-600"), f4 = await police("texte-400");
    const { n1, n2, haut } = N.parts(s.nom, s.inv);
    const lay = s.lay === "v" ? "v" : s.lay === "badge" ? "badge" : "h";
    let symV = v, plaque = null, col = v === "fonce" ? k.paper : k.ink;
    if (lay === "badge") {
      plaque = v === "fonce" ? { bg: k.ac, fg: k.surAc } : { bg: k.ink, fg: k.paper };
      if (v === "fonce") symV = "accent";
      col = plaque.fg;
    }
    const casse = t => y.tt === "uppercase" ? t.toLocaleUpperCase("fr-CA") : y.tt === "lowercase" ? t.toLocaleLowerCase("fr-CA") : t;
    const aSym = s.sym !== "mot";
    // éléments de la colonne de texte (.bl-t : colonne, écart 0,22 em)
    const fsN = 1.5 * F, l1 = ligne(fT, casse(n1), fsN, em(y.ls) * fsN);
    const pt = !aSym ? ligne(fT, ".", fsN, em(y.ls) * fsN) : null;
    const items = [{ h: fsN, w: l1.largeur + (pt ? pt.largeur : 0), dessiner: (x, haut) => {
      const b = base(haut, fsN, l1);
      return `<path d="${l1.trace(x, b)}" fill="${col}"/>` + (pt ? `<path d="${pt.trace(x + l1.largeur, b)}" fill="${v === "accent" ? col : k.ac}"/>` : "");
    } }];
    if (n2) {
      const fs2 = .58 * F, l2 = ligne(f6, n2.toLocaleUpperCase("fr-CA"), fs2, .26 * fs2);
      const petit = { h: fs2, w: l2.largeur, dessiner: (x, haut) => `<path d="${l2.trace(x, base(haut, fs2, l2))}" fill="${col}" fill-opacity=".72"/>` };
      // « Toitures Gagnon » : le mot du métier, en petit, passe au-dessus du nom propre (même ordre que marque.js › logo)
      if (haut) items.unshift(petit); else items.push(petit);
    }
    if (o.slogan !== false && s.slogan) {
      const fs3 = .52 * F, l3 = ligne(f4, s.slogan, fs3, 0);
      items.push({ h: 1.2 * fs3, w: l3.largeur, mt: .25 * fs3, dessiner: (x, haut) => `<path d="${l3.trace(x, base(haut, 1.2 * fs3, l3))}" fill="${col}" fill-opacity=".6"/>` });
    }
    const gap = .22 * F;
    let colH = 0; items.forEach((it, i) => { it.y = colH + (i ? gap : 0) + (it.mt || 0); colH = it.y + it.h; });
    const colW = Math.max(...items.map(it => it.w));
    const S = 2.5 * F;
    // disposition (.bl : rangée centrée, écart 0,6 em ; .bl.v : colonne centrée, écart 0,55 em)
    let W, H, sx = 0, sy = 0, tx = 0, ty = 0;
    if (lay === "v") {
      W = Math.max(aSym ? S : 0, colW); H = (aSym ? S + .55 * F : 0) + colH;
      sx = (W - S) / 2; ty = aSym ? S + .55 * F : 0; tx = 0;
    } else {
      W = (aSym ? S + .6 * F : 0) + colW; H = Math.max(aSym ? S : 0, colH);
      sy = (H - S) / 2; tx = aSym ? S + .6 * F : 0; ty = (H - colH) / 2;
    }
    let corps = "";
    if (aSym) corps += `<g transform="translate(${r2(sx)} ${r2(sy)}) scale(${S / 64})">${await symboleVectoriel(s, symV, col)}</g>`;
    items.forEach(it => { corps += it.dessiner(tx + (lay === "v" ? (W - it.w) / 2 : 0), ty + it.y); });
    // plaque (.bl.badge : marge 0,85 em × 1,25 em, coins 0,7 em)
    let ox = 0, oy = 0;
    if (plaque) { ox = 1.25 * F; oy = .85 * F; W += 2 * ox; H += 2 * oy; }
    const m = (o.marge ?? .35) * F;
    const VW = W + 2 * m, VH = H + 2 * m;
    const fond = o.fond ? `<rect width="${r2(VW)}" height="${r2(VH)}" fill="${o.fond}"/>` : "";
    const pl = plaque ? `<rect x="${r2(m)}" y="${r2(m)}" width="${r2(W)}" height="${r2(H)}" rx="${.7 * F}" fill="${plaque.bg}"/>` : "";
    return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${r2(VW)} ${r2(VH)}" width="${r2(VW)}" height="${r2(VH)}">${fond}${pl}<g transform="translate(${r2(m + ox)} ${r2(m + oy)})">${corps}</g></svg>`, largeur: VW, hauteur: VH };
  }

  /* Icône carrée (profil Facebook et Instagram, favicon), comme l'icône d'application du créateur (.appic) :
     fond couleur principale, symbole en version foncée (58/92), ou initiales + point d'accent (34/92) pour « Mot seul ». */
  async function iconeSVG(s, taille = 512) {
    const N = LMSMarque.noyau, k = LMSMarque.couleurs(s), c = taille, fond = `<rect width="${c}" height="${c}" fill="${k.ink}"/>`;
    const ouvre = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${c} ${c}" width="${c}" height="${c}">`;
    if (s.sym !== "mot") {
      const S = c * 58 / 92, o = (c - S) / 2;
      return `${ouvre}${fond}<g transform="translate(${r2(o)} ${r2(o)}) scale(${S / 64})">${await symboleVectoriel(s, "fonce", k.paper)}</g></svg>`;
    }
    const f = await police(TITRE[s.perso]), ini = N.parts(s.nom).init;
    let fs = c * 34 / 92, l = ligne(f, ini, fs, -.02 * fs), p = ligne(f, ".", fs, -.02 * fs);
    const max = c * .8, w = l.largeur + p.largeur;
    if (w > max) { fs *= max / w; l = ligne(f, ini, fs, -.02 * fs); p = ligne(f, ".", fs, -.02 * fs); }
    const x = (c - l.largeur - p.largeur) / 2, y = c / 2 + (l.A - l.D) / 2;
    return `${ouvre}${fond}<path d="${l.trace(x, y)}" fill="${k.paper}"/><path d="${p.trace(x + l.largeur, y)}" fill="${k.ac}"/></svg>`;
  }

  /* SVG → PNG (largeur en pixels), dans un canevas. */
  function png(svg, largeur, hauteur) {
    return new Promise((ok, ko) => {
      const img = new Image(), url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      img.onload = () => {
        const c = document.createElement("canvas"); c.width = Math.round(largeur); c.height = Math.round(hauteur);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        c.toBlob(b => b ? ok(b) : ko(new Error("PNG impossible")), "image/png");
      };
      img.onerror = () => { URL.revokeObjectURL(url); ko(new Error("Image SVG illisible")); };
      img.src = url;
    });
  }

  /* SVG → PDF vectoriel (jsPDF + svg2pdf). */
  async function pdf(svg, largeur, hauteur) {
    const el = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
    const doc = new jspdf.jsPDF({ unit: "pt", format: [largeur * .75, hauteur * .75], orientation: largeur > hauteur ? "l" : "p" });
    await doc.svg(el, { x: 0, y: 0, width: largeur * .75, height: hauteur * .75 });
    return doc.output("blob");
  }

  const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  async function fiche(s) {
    const N = LMSMarque.noyau, k = LMSMarque.couleurs(s), per = N.PERS[s.perso];
    const doc = new jspdf.jsPDF({ unit: "pt", format: "letter" });
    doc.setFont("helvetica", "bold"); doc.setFontSize(22); doc.text(s.nom || "Votre entreprise", 48, 64);
    doc.setFont("helvetica", "normal"); doc.setFontSize(11); doc.setTextColor(110); doc.text("Fiche de marque · couleurs, polices et usages", 48, 84);
    const L = await logoSVG(s, "clair", { marge: .2 });
    const el = new DOMParser().parseFromString(L.svg, "image/svg+xml").documentElement;
    const lw = Math.min(380, L.largeur * .6), lh = lw * L.hauteur / L.largeur;
    await doc.svg(el, { x: 48, y: 110, width: lw, height: lh });
    let y = 130 + lh + 20;
    doc.setTextColor(20); doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.text("Couleurs", 48, y); y += 14;
    [["Principale (texte)", k.ink], ["Accent", k.ac], ["Fond", k.paper], ["Intermédiaire", k.mid]].forEach(([nom, hex], i) => {
      const x = 48 + i * 130, [r, g, b] = hexRgb(hex);
      doc.setFillColor(r, g, b); doc.setDrawColor(210); doc.roundedRect(x, y, 116, 64, 6, 6, "FD");
      doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.text(nom, x, y + 80);
      doc.setFont("helvetica", "normal"); doc.text(hex.toUpperCase(), x, y + 94); doc.text(`RVB ${r}, ${g}, ${b}`, x, y + 107);
    });
    y += 136;
    doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.text("Polices", 48, y); y += 18;
    doc.setFont("helvetica", "normal"); doc.setFontSize(10.5);
    const nomT = N.NOMS_POLICES[per.police] || per.police, nomX = N.NOMS_POLICES[per.texte_police] || per.texte_police;
    [`Titres et nom : ${nomT} (graisse ${N.STY[s.perso].w})`, `Textes : ${nomX}`, "Polices libres (SIL Open Font License), gratuites sur fonts.google.com."].forEach(t => { doc.text(t, 48, y); y += 15; });
    y += 10;
    doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.text("Bons usages", 48, y); y += 18;
    doc.setFont("helvetica", "normal"); doc.setFontSize(10.5);
    ["Logo couleur sur fond clair, logo blanc sur fond foncé ou sur une photo.",
     "Laissez autour du logo un espace libre au moins égal à la hauteur du symbole divisée par trois.",
     "Ne déformez pas le logo, ne changez pas ses couleurs et n'ajoutez pas d'ombre.",
     "Pour le Web : fichiers PNG ou SVG. Pour l'impression et le lettrage : fichiers PDF ou SVG."].forEach(t => { doc.splitTextToSize("• " + t, 510).forEach(l => { doc.text(l, 48, y); y += 14; }); });
    doc.setFontSize(9); doc.setTextColor(130); doc.text("Créé avec le créateur de marque de LMS Digital · lmsdigital.ca", 48, 750);
    return doc.output("blob");
  }

  /**
   * Fabrique tout le kit et retourne { zip (Blob), nom, fichiers: [chemins] }.
   * avance(texte) : rappel facultatif pour afficher la progression.
   */
  async function kit(design, avance = () => {}) {
    const s = LMSMarque.valider(design);
    if (!s) throw new Error("Design de marque illisible.");
    const zip = new JSZip(), k = s.couleurs;
    // noms de fichiers : lettres sans accents, chiffres et traits d'union (« Polaire Déneigement » → polaire-deneigement)
    const slug = (s.nom || "marque").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "marque";
    const L = {};
    for (const [nom, v] of [["couleur", "clair"], ["blanc", "fonce"]]) {
      avance("Logo " + nom + "…");
      const a = await logoSVG(s, v); L[nom] = a;
      zip.file(`logo/${slug}-logo-${nom}.svg`, a.svg);
      zip.file(`logo/${slug}-logo-${nom}.png`, await png(a.svg, 3000, 3000 * a.hauteur / a.largeur));
      zip.file(`logo/${slug}-logo-${nom}.pdf`, await pdf(a.svg, a.largeur, a.hauteur));
      if (s.slogan) { const b = await logoSVG(s, v, { slogan: false }); zip.file(`logo/${slug}-logo-${nom}-sans-slogan.svg`, b.svg); zip.file(`logo/${slug}-logo-${nom}-sans-slogan.png`, await png(b.svg, 3000, 3000 * b.hauteur / b.largeur)); }
    }
    avance("Aperçus sur fond…");
    const fc = await logoSVG(s, "clair", { fond: k.paper, marge: .6 }), ff = await logoSVG(s, "fonce", { fond: k.ink, marge: .6 });
    zip.file(`apercus/${slug}-sur-fond-clair.png`, await png(fc.svg, 2000, 2000 * fc.hauteur / fc.largeur));
    zip.file(`apercus/${slug}-sur-fond-fonce.png`, await png(ff.svg, 2000, 2000 * ff.hauteur / ff.largeur));
    avance("Icônes…");
    const ic = await iconeSVG(s, 512);
    zip.file(`icones/${slug}-favicon.svg`, ic);
    for (const [nom, t] of [["profil-facebook-instagram-1080", 1080], ["icone-512", 512], ["apple-touch-icon-180", 180], ["favicon-48", 48], ["favicon-32", 32], ["favicon-16", 16]]) zip.file(`icones/${slug}-${nom}.png`, await png(ic, t, t));
    avance("Fiche de marque…");
    zip.file(`${slug}-fiche-de-marque.pdf`, await fiche(s));
    zip.file("LISEZMOI.txt", [
      `Trousse de marque · ${s.nom}`, "",
      "logo/      Logo couleur (fond clair) et blanc (fond foncé) en SVG, PNG (3000 px, fond transparent) et PDF vectoriel.",
      "apercus/   Le logo sur ses fonds, pour voir le rendu.",
      "icones/    Photo de profil Facebook et Instagram (1080 px), icône 512 px, icône Apple et favicônes.",
      "fiche-de-marque.pdf : couleurs (HEX et RVB), polices et bons usages.", "",
      "Les lettres sont converties en contours : aucune police à installer.",
      `Polices d'origine : ${LMSMarque.noyau.NOMS_POLICES[LMSMarque.noyau.PERS[s.perso].police] || ""} et Instrument Sans (SIL Open Font License).`, "",
      "Une question ? info@lmsdigital.ca · 819 921-2085 · lmsdigital.ca"
    ].join("\r\n"));
    avance("Compression…");
    const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
    return { zip: blob, nom: `trousse-de-marque-${slug}.zip`, apercu: L.couleur.svg, fichiers: Object.keys(zip.files).filter(f => !zip.files[f].dir) };
  }

  window.LMSKit = { kit, logoSVG, iconeSVG, png, pdf };
})();
