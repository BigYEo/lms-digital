// Audit d'accessibilité exécuté dans la page (Chromium, Playwright) par tools/a11y.py : WCAG 2.1 niveau AA (et 2.5.8 de WCAG 2.2).
// Aucune dépendance (pas d'axe-core). Chaque fonction rend une liste de constats { r: règle, c: critère WCAG, s: sélecteur, d: détail, g: gravité }.
// g = "e" (erreur : fait échouer les tests) ou "a" (avertissement : à vérifier à l'œil, ne bloque pas).
// Utilisé aussi pour les sites des clients (lms-sites : outils/verifier_site.py --navigateur).
(() => {
  "use strict";
  const A = {};
  const C = (r, c, el, d, g = "e") => ({ r, c, s: el ? sel(el) : "", d: d || "", g });

  // ------------------------------------------------------------------ outils
  function sel(el) {
    if (!el || el.nodeType !== 1) return "";
    const morceaux = [];
    for (let e = el, n = 0; e && e.nodeType === 1 && n < 4; e = e.parentElement, n++) {
      let s = e.tagName.toLowerCase();
      if (e.id) { morceaux.unshift(s + "#" + e.id); break; }
      const cl = [...e.classList].filter(c => !/^(on|is-|vu|in|ok|bad)$/.test(c)).slice(0, 2);
      if (cl.length) s += "." + cl.join(".");
      for (const a of ["data-o", "data-id", "data-g", "data-m", "data-p", "name", "href", "type"]) if (e.hasAttribute(a)) { s += `[${a}="${e.getAttribute(a).slice(0, 40)}"]`; break; }
      morceaux.unshift(s);
    }
    return morceaux.join(" > ");
  }
  const cache = new Map();
  const cv = document.createElement("canvas"); cv.width = cv.height = 1;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  // Couleur calculée (toute syntaxe : rgb, color(srgb …), oklch…) en [r, g, b, a] (0-255, a 0-1), par le canevas.
  function couleur(s) {
    if (!s || s === "transparent" || s === "none") return [0, 0, 0, 0];
    if (cache.has(s)) return cache.get(s);
    let v = [0, 0, 0, 0];
    const m = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
    if (m) v = [+m[1], +m[2], +m[3], m[4] == null ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : +m[4]];
    else { cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = s; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; v = [d[0], d[1], d[2], d[3] / 255]; }
    cache.set(s, v); return v;
  }
  const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const lum = c => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const sur = (h, b) => { const a = h[3]; return [h[0] * a + b[0] * (1 - a), h[1] * a + b[1] * (1 - a), h[2] * a + b[2] * (1 - a), 1]; };   // h par-dessus b (opaque)
  const couleursDe = s => (s.match(/(rgba?\([^)]*\)|color\([^)]*\)|oklch\([^)]*\)|oklab\([^)]*\)|lab\([^)]*\)|lch\([^)]*\)|#[0-9a-f]{3,8}\b)/gi) || []).map(couleur);
  const BLANC = [255, 255, 255, 1], NOIR = [0, 0, 0, 1];
  const opaciteDe = el => { let o = 1; for (let e = el; e && e.nodeType === 1; e = parent(e)) o *= parseFloat(getComputedStyle(e).opacity); return o; };
  const cache2 = new WeakMap();
  const cs = el => { let s = cache2.get(el); if (!s) { s = getComputedStyle(el); cache2.set(el, s); } return s; };
  // Shadow DOM ouverts (panier de boutique.js, tiroir construit dans un Shadow DOM) : chaque règle les parcourt aussi.
  // parent() remonte d'un Shadow DOM à son hôte ; tous() cherche dans le document et dans chaque Shadow DOM ouvert ;
  // parId() cherche un identifiant dans l'arbre de l'élément (un Shadow DOM a ses propres identifiants).
  const parent = e => e.parentElement || (e.parentNode && e.parentNode.host) || null;
  function racines() { const L = [document]; for (let i = 0; i < L.length; i++) for (const e of L[i].querySelectorAll("*")) if (e.shadowRoot) L.push(e.shadowRoot); return L; }
  const tous = s => racines().flatMap(r => [...r.querySelectorAll(s)]);
  const racineDe = el => (el && el.getRootNode ? el.getRootNode() : document);
  const parId = (el, id) => { const r = racineDe(el); return (r.getElementById ? r.getElementById(id) : null) || document.getElementById(id); };
  A.actif = () => { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; return a; };

  function cache_vis(el) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
    const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0;
  }
  const visible = cache_vis;
  // Masqué pour les lecteurs d'écran (hors de l'arbre d'accessibilité)
  const cache_ah = new WeakMap();
  function horsArbre(el) {
    for (let e = el; e; e = parent(e)) {
      if (cache_ah.has(e)) return cache_ah.get(e);
      if (e.getAttribute("aria-hidden") === "true" || e.hasAttribute("inert") || e.tagName === "TEMPLATE") { cache_ah.set(el, true); return true; }
      const s = cs(e); if (s.display === "none" || s.visibility === "hidden") { cache_ah.set(el, true); return true; }
    }
    cache_ah.set(el, false); return false;
  }
  const decoratif = el => { for (let e = el; e; e = racineDe(e).host) if (e.closest('[aria-hidden="true"], [role="presentation"], [role="none"], [role="img"]')) return true; return false; };
  const cacheVisuellement = el => {   // classe « sr » / « vh » : lue par les lecteurs d'écran, invisible à l'écran
    for (let e = el; e && e !== document.body; e = parent(e)) {
      const s = cs(e), r = e.getBoundingClientRect();
      if ((s.position === "absolute" || s.position === "fixed") && r.width <= 2 && r.height <= 2 && (s.overflow === "hidden" || s.clipPath !== "none" || s.clip !== "auto")) return true;
    }
    return false;
  };

  // Nom accessible (calcul simplifié d'accname 1.2 : aria-labelledby, aria-label, étiquette, contenu, alt, title)
  function texteDe(n, profondeur = 0) {
    if (n.nodeType === 3) return n.nodeValue;
    if (n.nodeType !== 1) return "";
    const e = n;
    if (e.getAttribute("aria-hidden") === "true") return "";
    const s = cs(e); if (s.display === "none" || s.visibility === "hidden") return "";
    if (profondeur && e.hasAttribute("aria-label") && e.getAttribute("aria-label").trim()) return " " + e.getAttribute("aria-label") + " ";
    if (e.tagName === "IMG" || (e.tagName === "INPUT" && e.type === "image")) return " " + (e.getAttribute("alt") || "") + " ";
    if (e.tagName === "svg" || e.tagName === "SVG") { const t = e.querySelector("title"); return t ? " " + t.textContent + " " : ""; }
    if (["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT"].includes(e.tagName)) return "";
    if (e.tagName === "INPUT" || e.tagName === "TEXTAREA") return " " + (e.value || "") + " ";
    if (e.tagName === "SELECT") return " " + (e.selectedOptions[0] ? e.selectedOptions[0].textContent : "") + " ";
    let t = "";
    const av = getComputedStyle(e, "::before").content, ap = getComputedStyle(e, "::after").content;
    const pseudo = c => (c && c !== "none" && c !== "normal" && /^".*"$/.test(c) ? c.slice(1, -1) : "");
    t += pseudo(av);
    for (const c of e.childNodes) t += texteDe(c, profondeur + 1);
    t += pseudo(ap);
    return /^(inline|contents)/.test(s.display) ? t : " " + t + " ";
  }
  const norm = t => (t || "").replace(/[\s\u00a0\u202f]+/g, " ").trim();
  function nom(el) {
    const lb = el.getAttribute("aria-labelledby");
    if (lb) { const t = norm(lb.split(/\s+/).map(id => { const x = parId(el, id); return x ? texteDe(x, 1) || x.textContent : ""; }).join(" ")); if (t) return t; }
    const al = el.getAttribute("aria-label"); if (al && al.trim()) return norm(al);
    const tag = el.tagName;
    if (["INPUT", "SELECT", "TEXTAREA", "METER", "PROGRESS", "OUTPUT"].includes(tag)) {
      if (tag === "INPUT" && ["submit", "button", "reset"].includes(el.type)) return norm(el.value) || (el.type === "submit" ? "Envoyer" : "");
      if (tag === "INPUT" && el.type === "image") return norm(el.alt);
      const ls = el.labels ? [...el.labels] : [];
      const t = norm(ls.map(l => { let s = ""; for (const c of l.childNodes) if (c !== el && !(c.nodeType === 1 && c.contains(el) && false)) s += c === el ? "" : texteDe(c, 1); return s; }).join(" "));
      if (t) return t;
      if (el.title && el.title.trim()) return norm(el.title);
      return "";
    }
    if (tag === "IMG") return norm(el.getAttribute("alt") || el.title || "");
    if (tag === "svg" || tag === "SVG") { const t = el.querySelector("title"); return norm(t ? t.textContent : ""); }
    const t = norm(texteDe(el)); if (t) return t;
    if (tag === "FIELDSET") { const lg = el.querySelector("legend"); return lg ? norm(lg.textContent) : ""; }
    return norm(el.title || "");
  }
  A.nom = nom;

  const FOCUSABLES = 'a[href], area[href], button, input:not([type="hidden"]), select, textarea, summary, iframe, [tabindex], [contenteditable="true"], audio[controls], video[controls]';
  const focusable = el => el.matches(FOCUSABLES) && !el.disabled && !el.closest("[inert]") && el.tabIndex >= 0 && !(el.tagName === "SUMMARY" && el.parentElement.tagName !== "DETAILS") && !(el.tagName !== "SUMMARY" && el.closest("details:not([open])") && !el.closest("details:not([open]) > summary"));
  const interactifs = () => [...tous(FOCUSABLES + ', [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="tab"], [role="switch"], [role="menuitem"], [role="option"]')];

  // ------------------------------------------------------------------ règles sans mesure (structure, noms, étiquettes)
  A.structure = function () {
    const out = [];
    const lang = (document.documentElement.getAttribute("lang") || "").trim();
    if (!/^(fr|en)(-[A-Za-z]{2})?$/.test(lang)) out.push(C("lang", "3.1.1", document.documentElement, `lang="${lang}"`));
    if (!norm(document.title)) out.push(C("titre-page", "2.4.2", document.documentElement, "<title> vide"));
    const vp = document.querySelector('meta[name="viewport"]');
    if (vp && (/user-scalable\s*=\s*(no|0)/i.test(vp.content) || /maximum-scale\s*=\s*(0?\.\d+|1(\.0*)?)(?!\d)/i.test(vp.content))) out.push(C("zoom-bloque", "1.4.4", vp, vp.content));
    // images
    for (const im of tous("img")) {
      if (!im.hasAttribute("alt") && !["presentation", "none"].includes(im.getAttribute("role")) && !horsArbre(im)) out.push(C("img-alt", "1.1.1", im, (im.getAttribute("src") || "").slice(0, 80)));
    }
    for (const s of tous('svg[role="img"], [role="img"]')) if (!horsArbre(s) && !nom(s)) out.push(C("img-nom", "1.1.1", s, "role=img sans nom"));
    for (const a of tous("area[href]")) if (!a.hasAttribute("alt")) out.push(C("img-alt", "1.1.1", a, "area"));
    // champs
    for (const f of tous('input:not([type="hidden"]), select, textarea')) {
      if (horsArbre(f)) continue;                                 // caché (hidden) ou champ piège (pot de miel) : caché à tous
      if (["submit", "button", "reset", "image"].includes(f.type)) continue;
      const n = nom(f);
      if (!n) out.push(C("champ-etiquette", "1.3.1 / 4.1.2", f, f.placeholder ? `seulement un texte indicatif : « ${f.placeholder} »` : "aucune étiquette"));
      else if (!f.labels.length && !f.getAttribute("aria-labelledby") && !f.getAttribute("aria-label") && f.title) out.push(C("champ-etiquette", "3.3.2", f, "étiquette seulement dans title (infobulle)", "a"));
      // 1.3.5 : but des champs de renseignements personnels
      const nm = (f.name || f.id || "").toLowerCase(), ac = (f.getAttribute("autocomplete") || "").toLowerCase();
      const perso = f.type === "email" || f.type === "tel" || /^(nom|prenom|courriel|email|telephone|tel|entreprise|organisation|rue|adresse|ville|code_?postal|cp)$/.test(nm.replace(/^(adr-|rp_|cfg)/, ""));
      // renseignements d'une autre personne (data-tiers : le client qu'un commerce inscrit, un compte de LMS) : 1.3.5 ne vise que la
      // personne qui remplit le formulaire ; autocomplete="off" y est le bon choix (le navigateur proposerait ses propres coordonnées)
      const tiers = ac === "off" && f.closest("[data-tiers]");
      if (perso && !tiers && (!ac || ac === "off" || ac === "on") && !f.readOnly && f.tabIndex >= 0) out.push(C("autocomplete", "1.3.5", f, `champ « ${nm} » sans autocomplete`));
    }
    // groupes de boutons radio et cases : nom du groupe
    const radios = {};
    for (const r of tous('input[type="radio"][name]')) (radios[r.form ? r.form.id + "/" + r.name : r.name] ||= []).push(r);
    for (const [k, L] of Object.entries(radios)) {
      if (L.length < 2 || horsArbre(L[0])) continue;
      const g = L[0].closest('fieldset, [role="radiogroup"], [role="group"]');
      if (!g || !(nom(g) || (g.tagName === "FIELDSET" && g.querySelector("legend")))) out.push(C("groupe-nom", "1.3.1", L[0], `boutons radio « ${k} » sans fieldset/legend ni role="radiogroup" nommé`, "a"));
    }
    // boutons, liens et autres commandes : nom accessible ; 2.5.3 : le nom contient le texte visible
    for (const el of interactifs()) {
      if (horsArbre(el) || ["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)) continue;
      if (el.tabIndex < 0 && !el.matches('a[href], button, summary, [role]')) continue;     // cible de focus par script (titre, résumé) : pas une commande
      if (el.tagName === "A" && !el.hasAttribute("href") && !el.getAttribute("role")) continue;
      const n = nom(el);
      if (!n) { out.push(C(el.tagName === "A" ? "lien-nom" : "bouton-nom", "4.1.2 / 2.4.4", el, el.outerHTML.slice(0, 120))); continue; }
      const al = el.getAttribute("aria-label");
      if (al && al.trim()) {
        const vis = norm(el.innerText || "").toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").replace(/ +/g, " ").trim();
        const lab = norm(al).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").replace(/ +/g, " ");
        if (vis && vis.length > 1 && !lab.includes(vis)) {
          const mots = vis.split(" ").filter(m => m.length > 2), manque = mots.filter(m => !lab.includes(m));
          if (!mots.length || manque.length) out.push(C("nom-visible", "2.5.3", el, `texte visible « ${vis.slice(0, 60)} » absent du nom « ${al.slice(0, 80)} »`));
        }
      }
    }
    // rôles interactifs sans clavier ; tabindex positif ; éléments focalisables cachés aux lecteurs d'écran
    for (const el of tous('[role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="tab"]'))
      if (!horsArbre(el) && !el.matches(FOCUSABLES) && !el.closest("button, a[href]")) out.push(C("role-clavier", "2.1.1", el, `role="${el.getAttribute("role")}" sans tabindex`));
    for (const el of tous("[tabindex]")) if (el.tabIndex > 0) out.push(C("tabindex-positif", "2.4.3", el, `tabindex="${el.getAttribute("tabindex")}"`));
    for (const el of tous('[aria-hidden="true"]')) {
      for (const f of el.querySelectorAll(FOCUSABLES)) if (focusable(f) && visible(f) && !f.closest("[inert]")) { out.push(C("aria-hidden-focus", "4.1.2", f, "élément focalisable dans aria-hidden=\"true\"")); break; }
    }
    // références ARIA et identifiants
    const ids = new Map(), idsDe = r => { let m = ids.get(r); if (!m) { m = {}; for (const e of r.querySelectorAll("[id]")) (m[e.id] ||= []).push(e); ids.set(r, m); } return m; };
    for (const e of tous("[aria-labelledby], [aria-describedby], [aria-controls], [aria-errormessage], label[for]")) {
      const idsR = idsDe(racineDe(e));
      for (const at of ["aria-labelledby", "aria-describedby", "aria-controls", "aria-errormessage", "for"]) {
        if (!e.hasAttribute(at) || (at === "for" && e.tagName !== "LABEL")) continue;
        for (const id of e.getAttribute(at).split(/\s+/).filter(Boolean)) {
          if (!idsR[id]) out.push(C("ref-aria", "1.3.1 / 4.1.2", e, `${at}="${id}" : identifiant absent`, at === "aria-controls" ? "a" : "e"));
          else if (idsR[id].length > 1) out.push(C("id-double", "4.1.1 / 4.1.2", e, `${at}="${id}" : identifiant en double`));
        }
      }
    }
    // titres : un seul h1, aucun saut de niveau, aucun titre vide
    const T = tous('h1, h2, h3, h4, h5, h6, [role="heading"]').filter(h => !horsArbre(h));
    const niv = h => h.getAttribute("role") === "heading" ? +(h.getAttribute("aria-level") || 2) : +h.tagName[1];
    const h1 = T.filter(h => niv(h) === 1);
    if (h1.length !== 1) out.push(C("h1", "1.3.1 / 2.4.6", h1[1] || document.body, `${h1.length} h1 (un seul attendu)`));
    let avant = 0;
    for (const h of T) {
      const n = niv(h);
      if (!norm(texteDe(h)) && !nom(h)) out.push(C("titre-vide", "2.4.6", h, "titre vide"));
      if (avant && n > avant + 1) out.push(C("titres-ordre", "1.3.1", h, `h${avant} → h${n} (niveau sauté) : « ${norm(h.textContent).slice(0, 60)} »`));
      avant = n;
    }
    // listes : enfants directs (ul/ol → li)
    for (const l of tous("ul, ol")) {
      if (horsArbre(l) || l.getAttribute("role")) continue;
      const mauvais = [...l.children].filter(c => !["LI", "SCRIPT", "TEMPLATE"].includes(c.tagName));
      if (mauvais.length) out.push(C("liste", "1.3.1", l, `<${mauvais[0].tagName.toLowerCase()}> directement dans une liste`));
    }
    // erreurs de formulaire : champ invalide lié à son message ; message annoncé
    for (const f of tous('[aria-invalid="true"]')) {
      if (horsArbre(f)) continue;
      const ref = (f.getAttribute("aria-describedby") || "") + " " + (f.getAttribute("aria-errormessage") || "");
      const msgs = ref.split(/\s+/).filter(Boolean).map(id => parId(f, id)).filter(Boolean);
      if (!msgs.some(m => norm(m.textContent))) out.push(C("erreur-liee", "3.3.1 / 1.3.1", f, "champ invalide sans message lié (aria-describedby vide ou absent)", ref.trim() ? "a" : "e"));
    }
    for (const m of tous('.err, .fe, .cfg-fe, .cfg-err, .erreur, .error, [class*="erreur"], [data-erreur]')) {
      if (horsArbre(m) || !norm(m.textContent)) continue;
      const lie = m.id && racineDe(m).querySelector(`[aria-describedby~="${CSS.escape(m.id)}"], [aria-errormessage="${CSS.escape(m.id)}"]`);
      const annonce = m.closest('[role="alert"], [aria-live="polite"], [aria-live="assertive"], [role="status"]');
      if (!lie && !annonce && m.closest("form")) out.push(C("erreur-annonce", "3.3.1 / 4.1.3", m, `message « ${norm(m.textContent).slice(0, 60)} » ni lié à un champ ni annoncé`, "a"));
    }
    return out;
  };

  // ------------------------------------------------------------------ contrastes (1.4.3 texte, 1.4.11 composants)
  // Fond réel derrière un point : pile d'éléments (elementsFromPoint), du texte vers le bas. Dégradé : chaque couleur ; image : blanc et noir (pire cas).
  function fondsAuPoint(el, x, y) {
    const R = racineDe(el), pile = (R.elementsFromPoint ? R : document).elementsFromPoint(x, y);
    let i = pile.findIndex(e => e === el || el.contains(e) || e.contains(el));
    if (i < 0) return null;                                     // couvert par autre chose (en-tête fixe) : à mesurer plus tard
    if (pile.slice(0, i).some(e => !e.contains(el) && !el.contains(e) && cs(e).pointerEvents !== "none" && opaciteDe(e) > 0.05 && couleur(cs(e).backgroundColor)[3] > 0.05)) return null;
    let couches = [[0, 0, 0, 0]].map(() => ({ c: [0, 0, 0], a: 0 })), image = false;
    const ajoute = (L, col) => L.map(k => { const a = col[3] * (1 - k.a); return { c: [k.c[0] + col[0] * a, k.c[1] + col[1] * a, k.c[2] + col[2] * a], a: k.a + a }; });
    for (const e of pile.slice(i)) {
      if (couches.every(k => k.a > 0.995)) break;
      const s = cs(e), op = opaciteDe(e);
      if (op < 0.02) continue;
      if (["IMG", "VIDEO", "CANVAS", "IFRAME", "PICTURE", "OBJECT", "EMBED"].includes(e.tagName) || (e instanceof SVGElement && e !== el && !el.contains(e) && e.tagName.toLowerCase() === "svg")) {
        image = true; couches = [...ajoute(couches, BLANC), ...ajoute(couches, NOIR)]; continue;
      }
      if (s.backgroundImage && s.backgroundImage !== "none") {
        if (/url\(/.test(s.backgroundImage)) { image = true; couches = [...ajoute(couches, BLANC), ...ajoute(couches, NOIR)]; }
        else { const cols = couleursDe(s.backgroundImage).map(c => [c[0], c[1], c[2], c[3] * op]); if (cols.length) couches = cols.slice(0, 6).flatMap(col => ajoute(couches, col)).slice(0, 48); }
      }
      const bg = couleur(s.backgroundColor);
      if (bg[3] > 0) couches = ajoute(couches, [bg[0], bg[1], bg[2], bg[3] * op]);
    }
    return { fonds: couches.map(k => sur([k.c[0] / Math.max(k.a, 1e-6), k.c[1] / Math.max(k.a, 1e-6), k.c[2] / Math.max(k.a, 1e-6), k.a], BLANC)), image };
  }
  // Fond derrière un élément par ses ancêtres (sans chevauchement) : composants d'interface
  function fondAncetres(el) {
    let couches = [];
    for (let e = el; e; e = parent(e)) {
      const s = cs(e);
      if (s.backgroundImage && s.backgroundImage !== "none" && !/url\(/.test(s.backgroundImage)) { const cols = couleursDe(s.backgroundImage); if (cols.length) couches.push(cols[0]); }
      else if (/url\(/.test(s.backgroundImage || "")) return null;
      const bg = couleur(s.backgroundColor); if (bg[3] > 0) couches.push(bg);
      if (bg[3] >= 0.995) break;
    }
    let f = BLANC; for (let k = couches.length - 1; k >= 0; k--) f = sur(couches[k], f); return f;
  }
  A.fondAncetres = fondAncetres;
  const gros = s => { const t = parseFloat(s.fontSize), w = parseInt(s.fontWeight, 10) || 400; return t >= 24 || (t >= 18.66 && w >= 700); };

  // Parcourt la page par écrans (le texte doit être à l'écran pour elementsFromPoint) ; rend les constats.
  A.contrastes = async function (attente = 60) {
    const out = [], fait = new Set(), vus = new Map();
    for (const d of document.querySelectorAll("details:not([open])")) { d.dataset.a11yOuvert = "1"; d.open = true; }
    const textes = [];
    for (const r of racines()) {
      const tw = document.createTreeWalker(r === document ? document.body : r, NodeFilter.SHOW_TEXT, { acceptNode: n => /\S/.test(n.nodeValue) && n.parentElement && !["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TITLE", "OPTION"].includes(n.parentElement.tagName) ? 1 : 2 });
      for (let n; (n = tw.nextNode());) textes.push(n);
    }
    const H = () => Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
    const pas = Math.max(200, innerHeight - 140);
    for (let y = 0, tour = 0; tour < 80; y += pas, tour++) {
      scrollTo(0, Math.min(y, H())); await new Promise(r => setTimeout(r, attente));
      for (const t of textes) {
        if (fait.has(t)) continue;
        const el = t.parentElement;
        if (!el || !t.isConnected) { fait.add(t); continue; }     // texte remplacé entre-temps (page qui se redessine)
        const rg = document.createRange(); rg.selectNodeContents(t);
        const rects = [...rg.getClientRects()].filter(r => r.width > 1 && r.height > 1);
        if (!rects.length) { if (!visible(el)) fait.add(t); continue; }
        const r = rects.find(r => r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth);
        if (!r) continue;
        if (!visible(el) || cacheVisuellement(el)) { fait.add(t); continue; }
        const s = cs(el);
        if (el.closest(":disabled, [aria-disabled='true']")) { fait.add(t); continue; }
        const fg0 = couleur(s.webkitTextFillColor && s.webkitTextFillColor !== s.color ? s.webkitTextFillColor : s.color);
        if (fg0[3] === 0) { fait.add(t); continue; }       // texte transparent (dégradé sur le texte) : à l'œil
        const res = fondsAuPoint(el, r.left + Math.min(r.width / 2, 6), r.top + r.height / 2);
        if (!res) continue;
        fait.add(t);
        const op = opaciteDe(el);
        const fg = [fg0[0], fg0[1], fg0[2], fg0[3] * op];
        let pire = Infinity, fond = null;
        for (const b of res.fonds) { const q = ratio(sur(fg, b), b); if (q < pire) { pire = q; fond = b; } }
        const seuil = gros(s) ? 3 : 4.5;
        if (pire + 0.005 < seuil) {
          const cle = sel(el) + "|" + s.color;
          if (vus.has(cle)) continue; vus.set(cle, 1);
          const hex = c => "#" + c.slice(0, 3).map(v => Math.round(v).toString(16).padStart(2, "0")).join("");
          const deco = decoratif(el);
          if (deco) { A.decoratifs = (A.decoratifs || 0) + 1; continue; }   // texte d'une illustration (maquette, aria-hidden) : exception « accessoire »
          out.push(C(res.image ? "contraste-image" : "contraste", "1.4.3", el,
            `${pire.toFixed(2)}:1 < ${seuil}:1 (${hex(sur(fg, fond))} sur ${hex(fond)}, ${s.fontSize} ${s.fontWeight}) : « ${norm(t.nodeValue).slice(0, 50)} »${deco ? " (décoratif / illustration)" : ""}`,
            res.image || deco ? "a" : "e"));
        }
      }
      if (y >= H() - innerHeight) break;
    }
    // composants d'interface : limites des champs (bordure ou fond) à 3:1 du fond voisin
    for (const f of tous('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]):not([type="image"]):not([type="color"]):not([type="range"]):not([type="file"]), select, textarea')) {
      if (!visible(f) || horsArbre(f) || f.disabled) continue;
      const s = cs(f), fond = parent(f) ? fondAncetres(parent(f)) : BLANC; if (!fond) continue;
      const bords = ["Top", "Right", "Bottom", "Left"].filter(k => parseFloat(s["border" + k + "Width"]) >= 1).map(k => couleur(s["border" + k + "Color"]));
      // bordure dessinée par une ombre intérieure (inset 0 0 0 1.5px couleur)
      for (const m of (s.boxShadow || "").split(/,(?![^(]*\))/)) {
        if (!/inset/.test(m)) continue;
        const col = (m.match(/(rgba?\([^)]*\)|color\([^)]*\)|#[0-9a-f]{3,8})/i) || [])[0], L = (m.replace(/(rgba?\([^)]*\)|color\([^)]*\))/g, "").match(/-?[\d.]+px/g) || []).map(parseFloat);
        if (col && L.length >= 4 && !L[0] && !L[1] && !L[2] && L[3] >= 1) bords.push(couleur(col));
      }
      const bg = couleur(s.backgroundColor), fondChamp = bg[3] ? sur(bg, fond) : fond;
      // limite : bordure contre le fond voisin, ou contre le fond du champ (bordure dessinée à l'intérieur), ou fond du champ contre le fond voisin
      const q = Math.max(0, ...bords.map(b => Math.max(ratio(sur(b, fond), fond), ratio(sur(b, fondChamp), fondChamp))), bg[3] ? ratio(fondChamp, fond) : 0);
      if (q < 3) out.push(C("contraste-champ", "1.4.11", f, `limite du champ ${q.toFixed(2)}:1 < 3:1 (bordure ou fond contre le fond voisin)`));
      // texte indicatif (placeholder) : 4,5:1 sur le fond du champ
      if (f.placeholder && !f.value) {
        const ph = couleur(getComputedStyle(f, "::placeholder").color), qp = ratio(sur(ph, fondChamp), fondChamp);
        if (qp < 4.5) out.push(C("contraste", "1.4.3", f, `texte indicatif ${qp.toFixed(2)}:1 < 4.5:1 : « ${f.placeholder.slice(0, 40)} »`));
      }
    }
    for (const d of document.querySelectorAll("details[data-a11y-ouvert]")) { d.open = false; delete d.dataset.a11yOuvert; }
    scrollTo(0, 0);
    return out;
  };

  // ------------------------------------------------------------------ focus visible (2.4.7, 1.4.11) et non masqué (2.4.11, WCAG 2.2)
  // À appeler après une vraie touche Tab (modalité clavier) : chaque élément focalisable reçoit le focus par script.
  A.focus = function (racine) {
    const R = racine ? document.querySelector(racine) : null;
    const out = [], els = (R ? [...R.querySelectorAll(FOCUSABLES)] : tous(FOCUSABLES)).filter(e => focusable(e) && visible(e) && !horsArbre(e));
    const etat = e => { const s = getComputedStyle(e); return { o: s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0 && couleur(s.outlineColor)[3] > 0 ? s.outlineColor + " " + s.outlineWidth : "", oc: s.outlineColor, ow: parseFloat(s.outlineWidth), bs: s.boxShadow, bc: s.borderColor, bw: s.borderWidth, bg: s.backgroundColor, td: s.textDecorationLine, c: s.color, f: s.filter, tr: s.transform }; };
    const etatAp = e => { const s = getComputedStyle(e, "::after"), b = getComputedStyle(e, "::before"); return s.outlineStyle + s.boxShadow + s.borderColor + s.backgroundColor + s.opacity + b.outlineStyle + b.boxShadow + b.borderColor + b.backgroundColor + b.opacity; };
    const repos = new Map();
    const ancetres = e => { const L = []; for (let p = parent(e), k = 0; p && p !== document.body && k < 4; p = parent(p), k++) L.push(p); return L; };
    // transitions (même de 0,01 ms en mouvement réduit) terminées tout de suite : on lit l'état final
    const finir = () => { for (const a of document.getAnimations()) if (a instanceof CSSTransition) a.finish(); };   // aussi le lien d'évitement qui remonte
    document.activeElement && document.activeElement !== document.body && document.activeElement.blur();
    for (const e of els) repos.set(e, [etat(e), etatAp(e), ancetres(e).map(etat)]);
    let n = 0;
    for (const e of els) {
      e.focus({ preventScroll: false });
      if (racineDe(e).activeElement !== e) continue;
      finir(); n++;
      const [r, rap, rp] = repos.get(e), f = etat(e), fap = etatAp(e), fp = ancetres(e).map(etat);
      const change = f.o || f.bs !== r.bs || f.bc !== r.bc || f.bg !== r.bg || f.td !== r.td || f.c !== r.c || fap !== rap
        || fp.some((x, i) => rp[i] && (x.o !== rp[i].o || x.bs !== rp[i].bs || x.bc !== rp[i].bc || x.bg !== rp[i].bg));
      if (!change) out.push(C("focus-invisible", "2.4.7", e, e.matches(":focus-visible") ? "aucun indicateur de focus (outline retiré sans remplacement)" : "pas de :focus-visible au clavier"));
      else if (f.o && f.ow >= 1) {
        const dedans = parseFloat(getComputedStyle(e).outlineOffset) < -f.ow / 2;          // contour dessiné à l'intérieur : contre le fond de l'élément
        const fond = fondAncetres(dedans ? e : (parent(e) || e)); const oc = couleur(f.oc);
        if (fond && ratio(sur(oc, fond), fond) < 3) {
          const fondEl = fondAncetres(e);   // contour collé à l'élément : contraste avec l'élément lui-même acceptable s'il est grand
          const q = ratio(sur(oc, fond), fond);
          out.push(C("focus-contraste", "1.4.11 / 2.4.7", e, `contour de focus ${q.toFixed(2)}:1 < 3:1 contre le fond (${f.oc})`));
        }
      }
      // 2.4.11 (WCAG 2.2) : l'élément focalisé ne doit pas être entièrement caché par un élément fixe (en-tête, barre du bas)
      const rc = e.getBoundingClientRect(), pts = [[0.5, 0.5], [0.15, 0.2], [0.85, 0.2], [0.15, 0.8], [0.85, 0.8]];
      if (rc.width > 0 && rc.bottom > 0 && rc.top < innerHeight) {
        const vu = pts.some(([px, py]) => { const x = rc.left + rc.width * px, y = rc.top + rc.height * py; if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false; const h = (racineDe(e).elementFromPoint ? racineDe(e) : document).elementFromPoint(x, y); return h && (h === e || e.contains(h) || h.contains(e) || (e.labels && [...e.labels].some(l => l.contains(h)))); });
        const x = Math.min(innerWidth - 1, Math.max(0, rc.left + rc.width / 2)), y = Math.min(innerHeight - 1, Math.max(0, rc.top + rc.height / 2));
        const h = vu ? null : (racineDe(e).elementFromPoint ? racineDe(e) : document).elementFromPoint(x, y);
        const fixe = h && (() => { for (let q = h; q && q !== document.body; q = parent(q)) if (/^(fixed|sticky)$/.test(cs(q).position)) return q; return null; })();
        if (fixe && !fixe.contains(e)) out.push(C("focus-masque", "2.4.11", e, "élément focalisé caché par " + sel(fixe), "a"));
      }
    }
    { const a = A.actif(); a && a.blur && a.blur(); } scrollTo(0, 0);
    return { constats: out, n };
  };

  // ------------------------------------------------------------------ cibles (2.5.8, WCAG 2.2 AA : 24 × 24 px, ou espacement)
  A.cibles = function () {
    const out = [], els = interactifs().filter(e => visible(e) && !horsArbre(e) && !e.disabled && !(e.tabIndex < 0 && !e.matches('a[href], button, summary, input, select, textarea, [role]')));
    const zone = e => {
      let r = e.getBoundingClientRect(), x1 = r.left, y1 = r.top, x2 = r.right, y2 = r.bottom;
      for (const p of ["::before", "::after"]) {     // zone de toucher agrandie par un pseudo-élément en position absolue
        const s = getComputedStyle(e, p);
        if (s.content === "none" || s.position !== "absolute" || cs(e).position === "static") continue;
        const v = k => (s[k] === "auto" ? null : parseFloat(s[k]));
        const t = v("top"), b = v("bottom"), l = v("left"), rr = v("right");
        x1 = Math.min(x1, l !== null ? r.left + l : r.left); x2 = Math.max(x2, rr !== null ? r.right - rr : r.right);
        y1 = Math.min(y1, t !== null ? r.top + t : r.top); y2 = Math.max(y2, b !== null ? r.bottom - b : r.bottom);
      }
      if (e.labels) for (const lb of e.labels) { if (!visible(lb)) continue; const q = lb.getBoundingClientRect(); x1 = Math.min(x1, q.left); y1 = Math.min(y1, q.top); x2 = Math.max(x2, q.right); y2 = Math.max(y2, q.bottom); }
      return { x1, y1, x2, y2, w: x2 - x1, h: y2 - y1, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2 };
    };
    const enLigne = e => {   // exception « en ligne » : lien dans une phrase
      if (e.tagName !== "A") return false;
      const s = cs(e); if (!/^inline/.test(s.display) || s.display === "inline-block" || s.display === "inline-flex") return false;
      const p = e.parentElement; if (!p) return false;
      const autour = [...p.childNodes].filter(n => n !== e).map(n => n.nodeType === 3 ? n.nodeValue : n.nodeType === 1 && !n.matches("a, button") ? n.textContent : "").join("");
      return norm(autour).length > 3;
    };
    const Z = els.map(e => ({ e, z: zone(e) }));
    const petits = Z.filter(({ e, z }) => (z.w < 24 - 0.5 || z.h < 24 - 0.5) && !enLigne(e) && !(e.tagName === "INPUT" && ["checkbox", "radio"].includes(e.type) && false));
    const dist = (x, y, z) => Math.hypot(Math.max(z.x1 - x, 0, x - z.x2), Math.max(z.y1 - y, 0, y - z.y2));
    for (const P of petits) {
      const gene = Z.find(Q => Q !== P && !Q.e.contains(P.e) && !P.e.contains(Q.e) && (petits.includes(Q) ? Math.hypot(P.z.cx - Q.z.cx, P.z.cy - Q.z.cy) < 24 : dist(P.z.cx, P.z.cy, Q.z) < 12));
      if (gene) out.push(C("cible", "2.5.8", P.e, `${Math.round(P.z.w)} × ${Math.round(P.z.h)} px, trop près de ${sel(gene.e)}`));
    }
    return out;
  };

  // ------------------------------------------------------------------ redimensionnement (1.4.10 : 320 px sans défilement horizontal)
  A.reflow = function () {
    const out = [], W = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > W + 1) out.push(C("reflow", "1.4.10", document.documentElement, `défilement horizontal : ${document.documentElement.scrollWidth} px pour ${W} px`));
    const defile = e => { for (let p = parent(e); p && p !== document.body; p = parent(p)) { const s = cs(p); if (/(auto|scroll)/.test(s.overflowX)) return true; } return false; };
    const coupe = e => { for (let p = parent(e); p && p !== document.documentElement; p = parent(p)) { const s = cs(p); if (/(hidden|clip)/.test(s.overflowX) && p !== document.body) return p; } return null; };
    const vus = new Set();
    for (const e of [...document.body.querySelectorAll("*"), ...racines().slice(1).flatMap(r => [...r.querySelectorAll("*")])]) {
      if (!visible(e) || horsArbre(e) && !e.matches("img, svg") || cacheVisuellement(e)) continue;
      if (!e.childElementCount && !norm(e.textContent) && !e.matches("img, svg, input, select, textarea, button, video, canvas")) continue;
      const r = e.getBoundingClientRect();
      if (r.right <= W + 1 && r.left >= -1) continue;
      if (cs(e).position === "fixed" && (r.right <= 0 || r.left >= W)) continue;          // panneau hors de l'écran (menu fermé)
      if (r.right <= 0 && /^(absolute|fixed)$/.test(cs(e).position)) continue;            // lien d'évitement rangé à gauche (left:-9999px) : jamais de défilement
      if (defile(e)) continue;                                                             // dans une zone défilante (carrousel, tableau)
      const p = coupe(e);
      if (p) {
        // coupé par un parent qui tient dans l'écran : un élément tout entier hors de la boîte (carrousel, bandeau qui défile) est voulu ;
        // un texte à moitié dedans, coupé au bord, est perdu
        const q = p.getBoundingClientRect();
        if (q.right <= W + 1 && q.left >= -1) {
          const bord = Math.min(q.right, W);
          const perdu = [...e.childNodes].some(n => { if (n.nodeType !== 3 || !/\S/.test(n.nodeValue)) return false; const rg = document.createRange(); rg.selectNodeContents(n); return [...rg.getClientRects()].some(x => x.width > 1 && x.left < bord - 1 && x.right > bord + 1); });
          if (!perdu) continue;
          vus.add(e); out.push(C("reflow", "1.4.10", e, `texte coupé au bord de ${sel(p)} : ${Math.round(r.left)} → ${Math.round(r.right)} px (écran ${W} px)`)); continue;
        }
      }
      if ([...vus].some(v => v.contains(e))) continue;
      vus.add(e);
      out.push(C("reflow", "1.4.10", e, `déborde : ${Math.round(r.left)} → ${Math.round(r.right)} px (écran ${W} px)`));
    }
    return out.slice(0, 12);
  };

  // ------------------------------------------------------------------ mouvement réduit (prefers-reduced-motion : reduce)
  A.mouvement = function () {
    const out = [], vus = new Set();
    for (const an of document.getAnimations()) {
      const t = an.effect && an.effect.getComputedTiming ? an.effect.getComputedTiming() : null;
      if (!t || an.playState === "idle" || an.playState === "paused") continue;
      const el = an.effect.target; if (!el || !el.isConnected) continue;
      const kf = an.effect.getKeyframes ? an.effect.getKeyframes() : [];
      const props = new Set(kf.flatMap(k => Object.keys(k).filter(x => !["offset", "easing", "composite", "computedOffset"].includes(x))));
      if (an.transitionProperty) props.add(an.transitionProperty);
      const bouge = [...props].some(p => /transform|translate|rotate|scale|left|top|right|bottom|margin|inset|offset|background-position|width|height/i.test(p));
      const infini = t.iterations === Infinity || t.activeDuration === Infinity;
      if ((bouge && (t.duration > 250 || infini)) || (infini && !el.closest("[aria-busy='true']"))) {
        const k = sel(el) + (an.animationName || an.transitionProperty || "");
        if (vus.has(k)) continue; vus.add(k);
        out.push(C("mouvement", "2.3.3 / 2.2.2", el, `${an.animationName ? "animation « " + an.animationName + " »" : "transition " + (an.transitionProperty || "")} (${infini ? "infinie" : Math.round(t.duration) + " ms"}, ${[...props].join(", ")}) malgré prefers-reduced-motion`));
      }
    }
    if (getComputedStyle(document.documentElement).scrollBehavior === "smooth") out.push(C("mouvement", "2.3.3", document.documentElement, "défilement doux (scroll-behavior: smooth) malgré prefers-reduced-motion", "a"));
    return out;
  };

  // ------------------------------------------------------------------ parcours au Tab (tools/a11y.py › tab_complet) : jamais atteint (2.1.1)
  // Chaque élément atteint est marqué data-a11y-tab au passage. Un groupe de boutons radio est un seul arrêt (les flèches pour les autres).
  A.jamaisAtteints = function () {
    const out = [], groupe = e => (e.form ? e.form.id || "f" : "") + "|" + e.name, radios = new Set();
    const els = tous(FOCUSABLES);
    for (const e of els) if (e.hasAttribute("data-a11y-tab") && e.type === "radio") radios.add(groupe(e));
    for (const e of els) {
      if (e.hasAttribute("data-a11y-tab") || !focusable(e) || !visible(e) || horsArbre(e) || e.tagName === "IFRAME") continue;
      if (e.type === "radio" && radios.has(groupe(e))) continue;
      out.push(C("clavier-atteint", "2.1.1", e, "jamais atteint au Tab (parcours complet de la page)"));
    }
    return out.slice(0, 10);
  };

  // ------------------------------------------------------------------ cliquable à la souris mais pas au clavier (2.1.1)
  A.souris = function () {
    const out = [];
    for (const e of document.body.querySelectorAll("*")) {
      if (!visible(e) || horsArbre(e) || cs(e).cursor !== "pointer") continue;
      if (e.matches(FOCUSABLES + ", label, option") || e.closest('a[href], button, label, summary, [tabindex], select, [role="button"], [role="link"]')) continue;
      if (e.parentElement && cs(e.parentElement).cursor === "pointer" && !e.parentElement.matches("body, html")) continue;
      if (e.querySelector(FOCUSABLES)) continue;
      out.push(C("souris-seulement", "2.1.1", e, "curseur « main » sans élément focalisable", "a"));
    }
    return out.slice(0, 10);
  };

  // ------------------------------------------------------------------ espacement du texte (1.4.12)
  A.espacement = async function () {
    const st = document.createElement("style");
    st.textContent = "*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}";
    const coupe = el => { for (let p = el; p && p !== document.body && p !== document.documentElement; p = p.parentElement) { const s = cs(p); if (/(hidden|clip)/.test(s.overflowX + s.overflowY) && s.textOverflow !== "ellipsis") return p; } return null; };
    const T = [];
    const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: n => /\S/.test(n.nodeValue) && n.parentElement && !["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "OPTION"].includes(n.parentElement.tagName) ? 1 : 2 });
    for (let n; (n = tw.nextNode());) { const el = n.parentElement; if (!visible(el) || horsArbre(el) || decoratif(el) || cacheVisuellement(el)) continue; const b = coupe(el); if (b) T.push({ n, el, b }); }
    const deborde = ({ n, b }) => { const rg = document.createRange(); rg.selectNodeContents(n); const r = rg.getBoundingClientRect(), q = b.getBoundingClientRect(); return Math.max(0, r.bottom - q.bottom, r.right - q.right, q.left - r.left, q.top - r.top); };
    const avant = T.map(deborde);
    document.head.appendChild(st); await new Promise(r => requestAnimationFrame(() => setTimeout(r, 50)));
    const out = [], vus = new Set();
    T.forEach((x, i) => {
      const d = deborde(x);
      if (d > avant[i] + 2 && d > 2 && !vus.has(x.b)) { vus.add(x.b); out.push(C("espacement", "1.4.12", x.el, `texte coupé (${Math.round(d)} px) avec l'espacement agrandi, par ${sel(x.b)} : « ${norm(x.n.nodeValue).slice(0, 40)} »`, "a")); }
    });
    st.remove();
    return out.slice(0, 10);
  };

  window.__a11y = A;
})();
