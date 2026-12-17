/* LMS Digital — moteur d'aperçus de templates.
   Chaque template du catalogue (data/catalogue.json) est rendu en mini-site HTML.
   Le même rendu sert au bureau (1280 px) et au cellulaire (390 px) grâce aux container queries.
   API : LMSApercus.rendre(template, { marque })  →  chaîne HTML  */
(function () {
  "use strict";

  const POLICES = {
    archivo: "'Archivo','Arial Narrow',system-ui,sans-serif",
    manrope: "'Instrument Sans',system-ui,sans-serif",
    bricolage: "'Bricolage Grotesque',system-ui,sans-serif",
    fraunces: "'Fraunces',Georgia,serif",
    instrument: "'Instrument Sans',system-ui,sans-serif",
    instrumentserif: "'Instrument Serif',Georgia,serif",
    space: "'Space Grotesk',system-ui,sans-serif",
    syne: "'Syne',system-ui,sans-serif"
  };

  const U = (id, w) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=${w}&q=70`;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const I = {
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    pin: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
    bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    cart: '<path d="M3 4h2l2.5 11h11L21 7H6"/><circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    leaf: '<path d="M5 19c0-8 6-14 15-14 0 9-6 15-14 15"/><path d="M5 19l8-8"/>',
    snow: '<path d="M12 2v20M3.5 7l17 10M20.5 7l-17 10"/>',
    spark: '<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
    bag: '<path d="M5 8h14l-1 13H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
    truck: '<path d="M3 6h11v10H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/>',
    cube: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/>',
    wave: '<path d="M3 12h2M7 8v8M11 5v14M15 8v8M19 11v2"/>',
    gift: '<rect x="3" y="8" width="18" height="13" rx="1"/><path d="M3 12h18M12 8v13M12 8c-2-4-6-4-6-1s6 1 6 1zm0 0c2-4 6-4 6-1s-6 1-6 1z"/>',
    hammer: '<path d="M14 4l6 6-3 3-6-6zM11 7L3 15l3 3 8-8"/>',
    brush: '<path d="M4 20c3 0 5-1 5-4l9-9-3-3-9 9c-3 0-4 2-4 7z"/>',
    file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 13h6M9 17h6"/>'
  };
  const ico = (n, s = 20) => `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n] || ""}</svg>`;

  // Couleur de texte lisible sur l'accent
  function surAccent(hex) {
    const h = hex.replace("#", "");
    const [r, g, b] = [0, 2, 4].map(i => parseInt(h.substr(i, 2), 16) / 255).map(c => c <= .03928 ? c / 12.92 : Math.pow((c + .055) / 1.055, 2.4));
    const L = .2126 * r + .7152 * g + .0722 * b;
    return L > .4 ? "#111111" : "#FFFFFF";
  }

  let Q = 1;
  const taille = w => Math.min(1600, Math.max(200, Math.round(w * Q / 100) * 100));
  const img = (id, w, cls = "", eager = false) =>
    `<div class="ph ${cls}"><img src="${U(id, taille(w))}" alt="" decoding="async"${eager ? ' fetchpriority="high"' : ""}></div>`;
  const stars = (n = 5) => `<span class="stars" aria-hidden="true">${"★".repeat(n)}</span>`;
  const btn = (txt, o = "", icon = "") => `<span class="mbtn ${o}">${icon ? ico(icon, 18) : ""}${txt}</span>`;
  const chips = (arr, on = 0) => `<div class="chips">${arr.map((c, i) => `<span class="chip${i === on ? " on" : ""}">${c}</span>`).join("")}</div>`;

  function logo(c) {
    if (c.logo) return `<span class="logo logo-svg">${c.logo}</span>`;
    // nom long (lien de prospection : jusqu'à 60 caractères) : logo sur deux lignes, le menu reste dans le cadre
    return `<span class="logo${Array.from(c.nom).length > 24 ? " long" : ""}"><i></i>${esc(c.nom)}</span>`;
  }
  function nav(c, liens, cta, extra = "") {
    return `<header class="nav w">${logo(c)}<nav class="links">${liens.map(l => `<span>${l}</span>`).join("")}</nav>
      <div class="nav-r">${extra}${cta ? btn(cta, "sm") : ""}<span class="mburger">${ico("menu", 22)}</span></div></header>`;
  }
  function avis(nom, txt, meta = "Avis Google") {
    return `<figure class="card avis">${stars()}<blockquote>« ${txt} »</blockquote><figcaption><b>${nom}</b><span>${meta}</span></figcaption></figure>`;
  }
  function pied(c, lignes) {
    return `<footer class="pied"><div class="w pied-in">${logo(c)}<div class="pied-col">${lignes.map(l => `<span>${l}</span>`).join("")}</div>
      <small>© 2026 ${esc(c.nom)} · Site par LMS Digital</small></div></footer>`;
  }
  const villes = ["Hull", "Aylmer", "Gatineau", "Buckingham", "Masson-Angers", "Chelsea", "Ottawa"];
  // Ville du visiteur (lien de prospection) : remplace la ville d'exemple ; échappée, comme le nom. Sans ville : textes d'origine.
  const ici = (c, defaut = "Gatineau") => c.ville ? esc(c.ville) : defaut;
  const zone = (c, liste = villes) => c.ville ? [esc(c.ville), ...liste.filter(v => v.toLowerCase() !== c.ville.toLowerCase())].slice(0, liste.length) : liste;

  /* ------------------------------------------------------------------ mises en page */
  const MISES = {

    portfolio(t, c, p) {
      return `${nav(c, ["Projets", "Services", "Processus", "Contact"], "Soumission gratuite")}
      <section class="hero-full">${img(p[0], 1600, "bg", true)}<div class="w hero-full-in">
        <span class="eb light">Charpente · Agrandissements · Outaouais</span>
        <h1>Des charpentes qui durent des générations.</h1>
        <div class="row">${btn("Voir nos projets", "", "arrow")}${btn("Demander une soumission", "o light")}</div>
        <div class="stats"><div><b>320+</b><span>projets livrés</span></div><div><b>18 ans</b><span>d'expérience</span></div><div><b>RBQ</b><span>licence 0000-0000-00</span></div><div><b>4,9 ★</b><span>142 avis Google</span></div></div>
      </div></section>
      <section class="w"><div class="sec-h"><div><span class="eb">Réalisations</span><h2>Nos derniers chantiers</h2></div>${chips(["Tous", "Maisons neuves", "Agrandissements", "Terrasses", "Toitures"])}</div>
        <div class="mason">
          <figure>${img(p[1], 800)}<figcaption><b>Maison neuve à Chelsea</b><span>Charpente complète · 2025</span></figcaption></figure>
          <figure>${img(p[3], 800)}<figcaption><b>Projet résidentiel, Aylmer</b><span>12 unités · 2025</span></figcaption></figure>
          <figure>${img(p[2], 800)}<figcaption><b>Agrandissement, Hull</b><span>Ossature et mezzanine</span></figcaption></figure>
          <figure>${img(p[4], 800)}<figcaption><b>Terrasse en cèdre</b><span>Gatineau · 2024</span></figcaption></figure>
        </div></section>
      <section class="soft"><div class="w split">
        <div class="ba">${img(p[5], 900)}<div class="ba-after">${img(p[0], 900)}</div><span class="ba-h"><i></i></span><span class="tag l">Avant</span><span class="tag r">Après</span></div>
        <div><span class="eb">Fiche projet</span><h2>Avant / après : agrandissement à Hull</h2><p class="lead">Ajout de 640 pi² et d'une mezzanine, en 7 semaines. Toutes les étapes en photos.</p>
          <ul class="ticks"><li>${ico("check")}Plans et permis inclus</li><li>${ico("check")}Équipe certifiée CCQ</li><li>${ico("check")}Garantie 5 ans</li></ul></div>
      </div></section>
      <section class="w"><span class="eb">Processus</span><h2>Quatre étapes, aucune surprise.</h2>
        <div class="steps">${["Visite gratuite", "Soumission détaillée", "Construction", "Inspection finale"].map((s, i) => `<div class="step"><b>0${i + 1}</b><h4>${s}</h4><p>${["On mesure, on écoute, on conseille.", "Prix ferme, échéancier écrit.", "Photos du chantier chaque semaine.", "On vérifie tout avec vous."][i]}</p></div>`).join("")}</div></section>
      <section class="w grid2">${avis("Marc-André L.", "Équipe ponctuelle, travail impeccable. La charpente était prête deux jours avant la date prévue.")}${avis("Sophie T.", `On a choisi ${esc(c.nom)} en voyant leurs projets sur le site. Aucun regret.`)}</section>
      <section class="cta-band"><div class="w split"><h2>Parlez-nous de votre projet.</h2><div class="form">${["Nom", "Téléphone", "Type de travaux"].map(f => `<span class="field">${f}</span>`).join("")}${btn("Recevoir ma soumission", "", "arrow")}</div></div></section>
      ${pied(c, ["819 555-0110", ici(c, "Gatineau, QC"), "Licence RBQ 0000-0000-00"])}`;
    },

    devis(t, c, p) {
      return `${nav(c, ["Toitures", "Réalisations", "Garanties", "Contact"], "819 555-0126")}
      <section class="hero-calc">${img(p[0], 1600, "bg", true)}<div class="w split">
        <div><span class="eb">Bardeaux · Tôle · Toits plats</span><h1>Votre prix de toiture en 30 secondes.</h1>
          <ul class="ticks light"><li>${ico("check")}Garantie 10 ans main-d'œuvre</li><li>${ico("check")}Entièrement assurés</li><li>${ico("check")}4,9/5 sur 210 avis</li></ul></div>
        <div class="calc card"><h4>Calculez votre soumission</h4>
          <label>Type de toit</label>${chips(["Bardeaux", "Tôle", "Toit plat"])}
          <label>Superficie <em>1 400 pi²</em></label><div class="range"><i style="width:46%"></i><b style="left:46%"></b></div>
          <label>Pente</label>${chips(["Faible", "Moyenne", "Forte"], 1)}
          <div class="result"><span>Estimation</span><b>9 800 $ – 12 400 $</b></div>
          ${btn("Recevoir ma soumission détaillée", "full", "arrow")}<small>Réponse en moins de 24 h · Sans engagement</small></div>
      </div></section>
      <section class="w trust">${["Assurance responsabilité 5 M$", "Membre APCHQ", "Garantie écrite", "Paiement à la fin des travaux"].map(x => `<span>${ico("shield")}${x}</span>`).join("")}</section>
      <section class="w"><div class="sec-h"><div><span class="eb">Réalisations</span><h2>Des toits faits pour l'hiver québécois.</h2></div></div>
        <div class="grid3">${[p[1], p[2], p[3]].map((x, i) => `<figure class="mtile">${img(x, 700)}<figcaption>${["Bardeaux architecturaux, Aylmer", "Tôle à joints debout, Chelsea", "Réfection complète, Hull"][i]}</figcaption></figure>`).join("")}</div></section>
      <section class="w grid3">${avis("Louise P.", "J'ai eu mon prix en ligne un dimanche soir. L'équipe est venue le mardi.")}${avis("Karim B.", "Prix respecté au dollar près. Chantier propre.")}${avis("Chantal R.", "Très professionnels, je recommande.")}</section>
      <section class="w zone"><h3>Secteurs desservis</h3>${chips(zone(c), -1)}</section>
      ${pied(c, ["819 555-0126", "Lundi au samedi, 7 h à 19 h", "Licence RBQ 0000-0000-00"])}`;
    },

    local(t, c, p) {
      return `<div class="topbar">${ico("bolt", 16)} Urgence 24 h/24, 7 j/7 · Sur place en 2 h · <b>819 555-0142</b></div>
      ${nav(c, ["Services", "Secteurs", "Avis", "Contact"], "", btn("Appeler", "sm", "phone"))}
      <section class="w split hero-split">
        <div><span class="badge-g">${stars()} 4,9 · 318 avis Google</span><h1>Électricien à ${ici(c)}, sur place en 2 heures.</h1>
          <p class="lead">Panneaux, bornes de recharge, rénovations et urgences. Maîtres électriciens, travail garanti.</p>
          <div class="row">${btn("819 555-0142", "", "phone")}${btn("Soumission en ligne", "o")}</div></div>
        <div class="hero-img">${img(p[0], 900, "", true)}<div class="float card"><b>Maître électricien</b><span>${ico("shield", 16)} Licence CMEQ · Assuré</span></div></div>
      </section>
      <section class="soft"><div class="w"><span class="eb">Services</span><h2>Tout ce qui est électrique, au même endroit.</h2>
        <div class="grid3 svc">${[["bolt", "Panneau 200 A", "Remplacement et mise aux normes."], ["spark", "Borne de recharge", "Installation et subvention."], ["home", "Rénovation", "Câblage complet, cuisine, sous-sol."], ["clock", "Urgence 24 h/24, 7 j/7", "Panne, odeur de brûlé, disjoncteur."], ["search", "Inspection", "Rapport pour assureur ou achat."], ["spark", "Éclairage", "Encastrés, extérieur, paysager."]].map(([i, h, d]) => `<div class="card"><span class="ic-b">${ico(i)}</span><h4>${h}</h4><p>${d}</p></div>`).join("")}</div></div></section>
      <section class="w split zone-map"><div class="map"><svg viewBox="0 0 400 260" aria-hidden="true"><path d="M20 150C60 90 120 70 180 90s110-10 150-40 60 40 50 90-80 90-160 80S40 220 20 150z" fill="var(--soft2)"/><path d="M0 170C90 150 160 190 240 160s120-40 160-30" stroke="var(--ac)" stroke-opacity=".35" stroke-width="10" fill="none"/>${[[120, 120], [200, 100], [260, 150], [170, 180], [320, 110]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="7" fill="var(--ac)"/><circle cx="${x}" cy="${y}" r="16" fill="var(--ac)" opacity=".18"/>`).join("")}</svg></div>
        <div><span class="eb">Secteurs desservis</span><h2>Une page pour chaque secteur.</h2><p class="lead">Vos clients de Hull, d'Aylmer ou d'Ottawa tombent sur une page faite pour eux.</p>${chips(zone(c), -1)}</div></section>
      <section class="w grid3">${avis("Nathalie G.", "Panne un vendredi soir, il était chez nous en 1 h 30. Merci !")}${avis("Pierre-Luc M.", "Borne installée en une journée, subvention réglée.")}${avis("Amira K.", "Clair, propre, prix juste.")}</section>
      <div class="callbar">${btn("Appeler maintenant", "full", "phone")}</div>
      ${pied(c, ["819 555-0142", "Licence CMEQ 0000", "Gatineau et Ottawa"])}`;
    },

    urgence(t, c, p) {
      return `<div class="topbar alert">${ico("drop", 16)} Fuite ? Refoulement ? On répond 24 h/24, 7 j/7, même les jours fériés.</div>
      ${nav(c, ["Services", "Prix", "Secteurs"], "", btn("819 555-0177", "sm", "phone"))}
      <section class="w split hero-split">
        <div><span class="live"><i></i>Plombier disponible dans votre secteur : <b>42 min</b></span>
          <h1>Plombier d'urgence, chez vous en 60 minutes.</h1>
          <p class="lead">Un vrai plombier répond, jour et nuit. Prix du déplacement affiché d'avance.</p>
          <span class="mbtn big">${ico("phone", 22)}Appeler le 819 555-0177</span>
          <div class="row mini">${btn("Texto", "o sm", "chat")}<span class="muted">${stars()} 4,8 · 520 avis</span></div></div>
        <div class="hero-img">${img(p[0], 900, "", true)}</div></section>
      <section class="w price-strip"><span>${ico("truck")}Déplacement <b>89 $</b></span><span>${ico("shield")}Garantie <b>1 an</b></span><span>${ico("clock")}Moyenne d'arrivée <b>47 min</b></span><span>${ico("check")}Aucun frais caché</span></section>
      <section class="w"><h2>On règle ça ce soir.</h2><div class="grid3">${[["drop", "Fuite d'eau", p[1]], ["bolt", "Chauffe-eau", p[2]], ["home", "Drain bouché", p[0]]].map(([i, h, x]) => `<div class="card prob">${img(x, 600)}<div><h4>${ico(i)}${h}</h4><p>Intervention le jour même, pièces dans le camion.</p></div></div>`).join("")}</div></section>
      <section class="soft"><div class="w split"><div><span class="eb">Zone desservie</span><h2>${c.ville ? `${esc(c.ville)} et les environs.` : "Gatineau, Ottawa et les environs."}</h2>${chips(zone(c), -1)}</div>
        <div class="card bot"><div class="bot-h"><b>${esc(c.nom)}</b><span>Assistant · répond en 5 s</span></div><p class="msg in">Bonjour ! Décrivez votre problème, je vous trouve un plombier.</p><p class="msg out">Il y a de l'eau sous mon évier.</p><p class="msg in">Fermez la valve sous l'évier. Un plombier peut être chez vous à 22 h 40. Je confirme ?</p></div></div></section>
      <div class="callbar">${btn("Appeler maintenant", "full", "phone")}</div>
      ${pied(c, ["819 555-0177", "Licence RBQ · CMMTQ", "24 h sur 24"])}`;
    },

    vente(t, c, p) {
      return `${nav(c, ["Forfaits", "Étapes", "Garantie", "FAQ"], "Réserver ma visite")}
      <section class="w split hero-split">
        <div><span class="eb">Gypse · Peinture · Plancher</span><h1>Votre sous-sol fini en 3 semaines. <em>Prix fixe.</em></h1>
          <p class="lead">Choisissez votre forfait, réservez avec un dépôt en ligne. On s'occupe du reste.</p>
          <div class="row">${btn("Voir les forfaits", "", "arrow")}${btn("Visite gratuite", "o")}</div></div>
        <div class="hero-img tall">${img(p[0], 900, "", true)}</div></section>
      <section class="soft"><div class="w"><span class="eb">Forfaits</span><h2>Le prix est écrit d'avance.</h2>
        <div class="grid3 prices">${[["Peinture d'une pièce", "450 $", ["Murs et plafond", "2 couches", "Protection des planchers"]], ["Gypse et tirage de joints", "2,40 $/pi²", ["Pose et tirage", "Coins métalliques", "Prêt à peindre"], 1], ["Sous-sol clé en main", "29 900 $", ["Plans et permis", "Gypse, peinture, plancher", "Garantie 5 ans"]]].map(([h, pr, li, pop]) => `<div class="card price${pop ? " pop" : ""}">${pop ? '<span class="pill">Le plus choisi</span>' : ""}<h4>${h}</h4><b class="pp">${pr}</b><ul class="ticks">${li.map(x => `<li>${ico("check")}${x}</li>`).join("")}</ul>${btn("Réserver avec un dépôt", pop ? "full" : "o full")}</div>`).join("")}</div></div></section>
      <section class="w split"><div class="ba">${img(p[2], 900)}<div class="ba-after">${img(p[3], 900)}</div><span class="ba-h"><i></i></span><span class="tag l">Avant</span><span class="tag r">Après</span></div>
        <div><span class="eb">Étapes</span><h2>Comment se passe votre chantier</h2><ol class="timeline">${["Visite et mesures", "Dépôt de 500 $ en ligne", "Chantier en 3 semaines", "Inspection et garantie"].map(s => `<li>${s}</li>`).join("")}</ol></div></section>
      <section class="w"><div class="card pay"><div><b>Dépôt de réservation</b><span>Sous-sol clé en main · Début : 12 janvier</span></div><b class="pp">500 $</b><div class="cards-pay"><i></i><i></i><i></i></div>${btn("Payer le dépôt", "", "shield")}</div></section>
      ${pied(c, ["819 555-0153", "Garantie écrite 5 ans", ici(c, "Gatineau, QC")])}`;
    },

    luxe(t, c, p) {
      return `<header class="nav w center">${logo(c)}<nav class="links"><span>Projets</span><span>Approche</span><span>Visite 3D</span><span>Contact</span></nav><div class="nav-r">${btn("Consultation", "o sm")}<span class="mburger">${ico("menu", 22)}</span></div></header>
      <section class="w ed-hero"><span class="eb">Studio de design intérieur · ${ici(c, "Outaouais")}</span><h1>Des intérieurs qui vous <em>ressemblent</em>.</h1></section>
      <section class="w">${img(p[0], 1600, "wide", true)}<div class="caption"><span>Résidence du lac, Chelsea</span><span>Salon et salle à manger · 2025</span></div></section>
      <section class="w ed-grid"><div>${img(p[1], 900, "tall")}<p class="caption"><span>Condo, Vieux-Hull</span></p></div><div class="ed-txt"><span class="eb">Approche</span><h2>Chaque projet commence par une conversation.</h2><p class="lead">Matières naturelles, lumière, rangement intelligent. Nous dessinons, nous coordonnons, vous emménagez.</p>${btn("Réserver une consultation", "o")}</div></section>
      <section class="soft"><div class="w split"><div><span class="eb">Planche d'ambiance</span><h2>Chêne, lin et argile.</h2><div class="swatches">${["#E7DED2", "#C9B79F", "#8A6A4E", "#4B4038", "#1D1A17"].map(x => `<i style="background:${x}"></i>`).join("")}</div></div><div class="mood">${img(p[2], 600)}${img(p[3], 600)}${img(p[4], 600)}</div></div></section>
      <section class="w"><div class="v3d">${img(p[3], 1400)}<div class="v3d-in"><span class="pill dark">${ico("cube", 16)} Visite 3D</span><h2>Promenez-vous dans la pièce.</h2>${btn("Explorer en 3D", "", "arrow")}</div></div></section>
      <section class="w split book"><div><span class="eb">Consultation</span><h2>Réservez 60 minutes avec une designer.</h2></div><div class="card mini-cal"><b>Janvier 2027</b><div class="cal">${Array.from({ length: 21 }, (_, i) => `<i class="${[3, 7, 9, 14, 16].includes(i) ? "ok" : ""}${i === 9 ? " sel" : ""}">${i + 4}</i>`).join("")}</div>${btn("Confirmer le 13 janvier, 10 h", "full")}</div></section>
      ${pied(c, ["Sur rendez-vous", ici(c, "Chelsea et Gatineau"), "bonjour@studioalma.ca"])}`;
    },

    reservation(t, c, p) {
      const jours = Array.from({ length: 28 }, (_, i) => i + 1);
      return `${nav(c, ["Réalisations", "Entretien", "Avis"], "Réserver une visite")}
      <section class="hero-book">${img(p[0], 1600, "bg", true)}<div class="w split">
        <div><span class="eb light">Aménagement · Entretien · Pavé${c.ville ? ` · ${esc(c.ville)}` : ""}</span><h1>Un terrain qui donne envie de rester dehors.</h1></div>
        <div class="card booking"><h4>${ico("cal")} Réservez votre visite</h4><div class="cal-h"><b>Avril 2027</b><span>‹ ›</span></div>
          <div class="cal">${jours.map(d => `<i class="${[3, 4, 8, 10, 11, 15, 17, 22, 24].includes(d) ? "ok" : ""}${d === 10 ? " sel" : ""}">${d}</i>`).join("")}</div>
          ${chips(["8 h 00", "10 h 30", "13 h 00", "15 h 30"], 1)}
          <div class="result"><span>Dépôt à la réservation</span><b>100 $</b></div>${btn("Réserver le 10 avril, 10 h 30", "full")}</div>
      </div></section>
      <section class="w"><div class="sec-h"><div><span class="eb">Réalisations</span><h2>Saison par saison.</h2></div>${chips(["Printemps", "Été", "Automne"])}</div>
        <div class="grid3">${[p[1], p[2], p[3]].map((x, i) => `<figure class="mtile">${img(x, 700)}<figcaption>${["Cour arrière, Aylmer", "Haies et allée, Chelsea", "Plates-bandes, Hull"][i]}</figcaption></figure>`).join("")}</div></section>
      <section class="soft"><div class="w"><span class="eb">Entretien</span><h2>Forfaits de saison</h2><div class="grid3 prices">${[["Tonte", "39 $", "par visite"], ["Entretien complet", "189 $", "par mois", 1], ["Ouverture et fermeture", "249 $", "2 visites"]].map(([h, pr, s, pop]) => `<div class="card price${pop ? " pop" : ""}"><h4>${h}</h4><b class="pp">${pr}</b><span class="muted">${s}</span>${btn("Choisir", pop ? "full" : "o full")}</div>`).join("")}</div></div></section>
      <section class="w grid3">${avis("Isabelle V.", "Réservé en ligne en février, notre cour était prête pour la Saint-Jean.")}${avis("David O.", "Super équipe, très bon goût.")}${avis("Rachel N.", "Ponctuels et soigneux.")}</section>
      ${pied(c, ["819 555-0188", "Avril à novembre", ici(c, "Outaouais")])}`;
    },

    propriete(t, c, p) {
      return `${nav(c, ["Propriétés", "Vendre", "À propos"], "Évaluation gratuite")}
      <section class="w prop-top"><div class="prop-gal">${img(p[0], 1400, "main", true)}<div class="thumbs">${[p[1], p[2], p[3], p[4]].map((x, i) => `<div class="th">${img(x, 500)}${i === 3 ? '<span>+ 24 photos</span>' : ""}</div>`).join("")}</div></div></section>
      <section class="w split prop-info">
        <div><span class="pill">À vendre · ${ici(c, "Chelsea")}</span><h1>Contemporaine avec vue sur la vallée</h1><b class="pp">849 000 $</b>
          <div class="specs">${[["home", "4 chambres"], ["drop", "3 salles de bain"], ["cube", "2 850 pi²"], ["leaf", "Terrain 1,2 acre"]].map(([i, s]) => `<span>${ico(i)}${s}</span>`).join("")}</div>
          <p class="lead">Fenestration généreuse, cuisine ouverte et sous-sol aménagé, à 12 minutes du centre-ville.</p>
          <div class="row">${btn("Réserver une visite", "", "cal")}${btn("Visite 3D", "o", "cube")}</div></div>
        <div class="card calc mort"><h4>Calculatrice hypothécaire</h4>${[["Prix", "849 000 $"], ["Mise de fonds (20 %)", "169 800 $"], ["Taux", "4,89 %"], ["Amortissement", "25 ans"]].map(([a, b]) => `<div class="kv"><span>${a}</span><b>${b}</b></div>`).join("")}<div class="result"><span>Paiement mensuel estimé</span><b>3 910 $</b></div></div>
      </section>
      <section class="soft"><div class="w split"><div class="map"><svg viewBox="0 0 400 260" aria-hidden="true"><rect width="400" height="260" fill="var(--soft2)"/><path d="M0 80h400M0 190h400M90 0v260M260 0v260" stroke="var(--bg)" stroke-width="12"/><path d="M0 130C120 110 220 170 400 120" stroke="var(--ac)" stroke-opacity=".3" stroke-width="18" fill="none"/>${[[90, 80, "École"], [260, 190, "Parc"], [170, 120, ""], [320, 80, "Épicerie"]].map(([x, y, l]) => `<circle cx="${x}" cy="${y}" r="${l ? 7 : 11}" fill="${l ? "var(--ink)" : "var(--ac)"}"/>${l ? `<text x="${x + 12}" y="${y + 4}" font-size="13" fill="var(--ink)">${l}</text>` : ""}`).join("")}</svg></div>
        <div><span class="eb">Le quartier</span><h2>École, parc et épicerie à pied.</h2><p class="lead">Carte interactive des services, temps de trajet et évaluation municipale.</p></div></div></section>
      <section class="cta-band"><div class="w split"><h2>Combien vaut votre maison ?</h2><div class="form">${["Adresse de la propriété", "Courriel"].map(f => `<span class="field">${f}</span>`).join("")}${btn("Évaluation gratuite en 24 h", "", "arrow")}</div></div></section>
      ${pied(c, ["Courtier immobilier résidentiel", "Agence immobilière", "819 555-0199"])}`;
    },

    saison(t, c, p) {
      return `<div class="topbar alert">${ico("snow", 16)} Saison 2026-2027 · <b>38 places restantes à ${ici(c, "Aylmer")}</b></div>
      ${nav(c, ["Prix", "Secteurs", "Suivi", "FAQ"], "Signer mon contrat")}
      <section class="hero-calc">${img(p[0], 1600, "bg", true)}<div class="w split">
        <div><span class="eb light">Résidentiel et commercial</span><h1>Votre entrée déneigée tout l'hiver. Prix fixe.</h1><p class="lead light">Contrat signé en ligne en 2 minutes. Payez en 1, 2 ou 3 versements.</p></div>
        <div class="calc card"><h4>Prix de votre saison</h4><label>Taille de l'entrée</label>${chips(["1 auto", "2 autos", "3-4 autos", "Commercial"], 1)}
          <label>Ajouts</label>${chips(["Trottoir", "Marches et galerie", "Abrasif"], -1)}
          <div class="result"><span>Saison complète</span><b>449 $</b><small>ou 3 versements de 149,67 $</small></div>${btn("Signer et payer en ligne", "full", "arrow")}</div>
      </div></section>
      <section class="w"><span class="eb">Comment ça marche</span><div class="steps">${["Choisissez votre entrée", "Signez en ligne", "Dormez tranquille"].map((s, i) => `<div class="step"><b>0${i + 1}</b><h4>${s}</h4><p>${["Prix affiché selon la taille.", "Contrat et paiement en 2 minutes.", "On passe dès 5 cm, jour et nuit."][i]}</p></div>`).join("")}</div></section>
      <section class="soft"><div class="w split"><div><span class="eb">Suivi en temps réel</span><h2>Sachez quand on est passé.</h2><p class="lead">Nos opérateurs suivent leur route sur l'application. Vous recevez un avis à chaque passage.</p></div>
        <div class="card track"><div class="track-map"><svg viewBox="0 0 300 160" aria-hidden="true"><path d="M10 140C60 120 70 60 130 70s90 50 160-50" stroke="var(--ac)" stroke-width="4" fill="none" stroke-dasharray="7 7"/>${[[10, 140], [130, 70], [210, 90], [290, 20]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="6" fill="var(--ink)"/>`).join("")}</svg></div><div class="kv"><span>${ico("check", 16)} Passé chez vous</span><b>5 h 42</b></div><div class="kv"><span>Accumulation</span><b>12 cm</b></div></div></div></section>
      <section class="w"><h3>Places par secteur</h3><div class="bars">${zone(c, ["Aylmer", "Hull", "Gatineau", "Chelsea"]).map((v, i) => [v, [62, 81, 47, 90][i]]).map(([v, n]) => `<div class="mbar"><span>${v}</span><i><b style="width:${n}%"></b></i><em>${n} %</em></div>`).join("")}</div></section>
      ${pied(c, ["819 555-0164", "Novembre à avril", "Opérateurs suivis par GPS"])}`;
    },

    resto(t, c, p) {
      return `<header class="nav w center">${logo(c)}<nav class="links"><span>Menu</span><span>Réserver</span><span>Cartes-cadeaux</span><span>Événements</span></nav><div class="nav-r">${btn("Réserver", "sm")}<span class="mburger">${ico("menu", 22)}</span></div></header>
      <section class="hero-full resto-h">${img(p[0], 1600, "bg", true)}<div class="w hero-full-in"><span class="eb light">Bistro · ${ici(c, "Vieux-Hull")}</span><h1>Cuisine de saison, braise et vin nature.</h1>
        <div class="resa">${[["cal", "Samedi 18 janv."], ["clock", "19 h 30"], ["user", "2 personnes"]].map(([i, v]) => `<span>${ico(i, 18)}${v}</span>`).join("")}${btn("Trouver une table")}</div></div></section>
      <section class="w menu"><div class="sec-h"><div><span class="eb">Menu</span><h2>Ce soir</h2></div>${chips(["Souper", "Brunch", "Vins"])}</div>
        <div class="grid2">${[["Entrées", [["Tartare de bœuf, jaune confit", "19"], ["Burrata, betteraves rôties", "17"], ["Pétoncles poêlés, beurre noisette", "22"]]], ["Plats", [["Côte de porc à la braise", "34"], ["Omble chevalier, poireaux", "36"], ["Risotto aux champignons sauvages", "29"]]]].map(([h, li]) => `<div><h4>${h}</h4>${li.map(([n, pr]) => `<div class="mi"><span>${n}</span><i></i><b>${pr}</b></div>`).join("")}</div>`).join("")}</div></section>
      <section class="w grid3 gal3">${[p[1], p[2], p[3]].map(x => img(x, 700)).join("")}</section>
      <section class="w split"><div class="card gift"><span class="eb">${ico("gift", 16)} Cartes-cadeaux</span><h2>Offrez une soirée.</h2>${chips(["50 $", "100 $", "150 $", "Autre"], 1)}${btn("Acheter en ligne", "full")}</div>
        <div><span class="eb">Horaires</span><div class="kv"><span>Mercredi à dimanche</span><b>17 h – 23 h</b></div><div class="kv"><span>Brunch samedi et dimanche</span><b>9 h – 14 h</b></div><div class="kv"><span>Adresse</span><b>${ici(c, "Vieux-Hull, Gatineau")}</b></div><div class="insta">${[p[3], p[1], p[2], p[0]].map(x => img(x, 300)).join("")}</div></div></section>
      ${pied(c, ["Réservations en ligne", ici(c, "Vieux-Hull, Gatineau"), "@seletbraise"])}`;
    },

    portail(t, c, p) {
      return `${nav(c, ["Services", "Prix", "Avis"], "Réserver", `<span class="muted">${ico("user", 18)} Mon compte</span>`)}
      <section class="w split hero-split">
        <div><span class="eb">Ménage résidentiel · ${ici(c)}</span><h1>Une maison propre, sans y penser.</h1><p class="lead">Réservez en 60 secondes, payez en ligne, retrouvez vos factures dans votre portail.</p>
          <div class="card booking slim"><label>Service</label>${chips(["Ménage régulier", "Grand ménage", "Après déménagement"])}<label>Fréquence</label>${chips(["Chaque semaine −15 %", "Aux 2 semaines −10 %", "Une fois"], 1)}<div class="result"><span>Par visite</span><b>134 $</b></div>${btn("Réserver et payer", "full", "arrow")}</div></div>
        <div class="hero-img tall">${img(p[0], 900, "", true)}</div></section>
      <section class="soft"><div class="w split"><div><span class="eb">Portail client</span><h2>Tout est dans votre compte.</h2><p class="lead">Prochaine visite, factures, historique et préférences, au même endroit.</p></div>
        <div class="card dash"><div class="dash-h"><b>Bonjour Julie</b><span class="pill">Prochaine visite : jeudi 9 h</span></div>
          <table><tbody>${[["#1042", "Ménage régulier", "134 $", "Payée"], ["#1031", "Ménage régulier", "134 $", "Payée"], ["#1019", "Grand ménage", "289 $", "Payée"]].map(r => `<tr>${r.map((x, i) => `<td${i === 3 ? ' class="ok"' : ""}>${x}</td>`).join("")}</tr>`).join("")}</tbody></table></div></div></section>
      <section class="w"><div class="grid3 prices">${[["Régulier", "134 $", "aux 2 semaines"], ["Grand ménage", "289 $", "une fois", 1], ["Déménagement", "349 $", "logement vide"]].map(([h, pr, s, pop]) => `<div class="card price${pop ? " pop" : ""}"><h4>${h}</h4><b class="pp">${pr}</b><span class="muted">${s}</span>${btn("Réserver", pop ? "full" : "o full")}</div>`).join("")}</div></section>
      <section class="w grid3">${avis("Julie R.", "Je réserve et je paie sur mon téléphone. Les factures sont toujours là.", "Cliente vérifiée")}${avis("Marc D.", "Équipe fiable, maison impeccable.", "Client vérifié")}${avis("Élodie S.", "Le portail est super pratique.", "Cliente vérifiée")}</section>
      ${pied(c, ["819 555-0135", "Assurés et cautionnés", "Gatineau et Ottawa"])}`;
    },

    dropship(t, c, p) {
      return `<div class="topbar">${ico("truck", 16)} Livraison gratuite au Canada · Retours 30 jours</div>
      ${nav(c, ["Produit", "Avis", "FAQ", "Suivi de commande"], "", `<span class="cart">${ico("cart", 22)}<b>1</b></span>`)}
      <section class="w split pdp">
        <div class="pdp-gal">${img(p[0], 1000, "main", true)}<div class="thumbs">${[p[0], p[1], p[2]].map(x => img(x, 300)).join("")}</div></div>
        <div class="pdp-info"><span class="rating">${stars()} 4,8 · 2 314 avis</span><h1>${esc(c.nom)} Pro, casque sans fil à réduction de bruit</h1>
          <div class="prix"><b>129 $</b><s>189 $</s><span class="pill hot">−32 %</span></div>
          <div class="bundles">${[["1 casque", "129 $", ""], ["2 casques", "229 $", "Le plus populaire"], ["3 casques", "309 $", "Meilleure valeur"]].map(([q, pr, tag], i) => `<div class="bundle${i === 1 ? " on" : ""}"><i></i><span>${q}</span>${tag ? `<em>${tag}</em>` : ""}<b>${pr}</b></div>`).join("")}</div>
          <div class="colors"><span>Couleur : Noir mat</span><i style="background:#111"></i><i style="background:#E9E4DA"></i><i style="background:#3C4A5C"></i></div>
          ${btn("Ajouter au panier", "full big")}<div class="express"><span>Apple Pay</span><span>Google Pay</span></div>
          <div class="stock"><span>Plus que <b>12</b> en stock</span><i><b></b></i></div>
          <div class="trust">${[["truck", "Livré en 3 à 5 jours"], ["shield", "Garantie 1 an"], ["check", "Paiement sécurisé"]].map(([i, s]) => `<span>${ico(i, 18)}${s}</span>`).join("")}</div></div></section>
      <section class="w feats">${[["clock", "40 h d'autonomie", "Une semaine d'écoute avec une charge."], ["wave", "Réduction de bruit active", "Le métro, l'avion, le bureau : silence."], ["bolt", "Recharge rapide", "10 minutes pour 5 heures."]].map(([i, h, d]) => `<div><span class="ic-b">${ico(i)}</span><h4>${h}</h4><p>${d}</p></div>`).join("")}</section>
      <section class="w">${img(p[1], 1600, "wide")}</section>
      <section class="w"><div class="sec-h"><div><span class="eb">Avis clients</span><h2>${stars()} 4,8 sur 5</h2></div></div><div class="grid3 ugc">${[["Émilie", p[2]], ["Jonathan", p[0]], ["Sarah", p[1]]].map(([n, x]) => `<figure class="card">${img(x, 500)}${stars()}<blockquote>« Son incroyable pour le prix. Livré en 4 jours. »</blockquote><figcaption><b>${n}</b><span>Achat vérifié</span></figcaption></figure>`).join("")}</div></section>
      <div class="callbar">${btn("Ajouter au panier · 129 $", "full")}</div>
      ${pied(c, ["Suivi de commande", "Retours 30 jours", "Service client 7 jours sur 7"])}`;
    },

    boutique(t, c, p) {
      const prods = [[p[1], "Tasses Grès, duo", "48 $"], [p[2], "Tasse émaillée rose", "32 $"], [p[3], "Service vert sauge", "86 $"], [p[4], "Bols de la côte", "28 $"], [p[5], "Bougie Argile", "26 $"], [p[0], "Vase lin", "64 $"]];
      return `<div class="topbar">${ico("bag", 16)} Cueillette gratuite en boutique · Livraison locale 7 $</div>
      <header class="nav w center">${logo(c)}<nav class="links"><span>Boutique</span><span>Ateliers</span><span>Cartes-cadeaux</span><span>Notre histoire</span></nav><div class="nav-r"><span class="muted">${ico("search", 20)}</span><span class="cart">${ico("bag", 22)}<b>2</b></span><span class="mburger">${ico("menu", 22)}</span></div></header>
      <section class="w split shop-hero"><div class="hero-img tall">${img(p[0], 1000, "", true)}</div><div><span class="eb">Boutique et atelier · ${ici(c)}</span><h1>Céramique faite à la main, à deux pas de chez vous.</h1><p class="lead">Commandez en ligne, passez la chercher en boutique dès aujourd'hui.</p><div class="row">${btn("Magasiner", "", "arrow")}${btn("Nos ateliers", "o")}</div></div></section>
      <section class="w"><div class="sec-h"><div><span class="eb">Boutique</span><h2>Nouveautés de la semaine</h2></div>${chips(["Tout", "Tasses", "Bols", "Vases", "Bougies"])}</div>
        <div class="prods">${prods.map(([x, n, pr], i) => `<div class="prod">${img(x, 600)}${i < 3 ? '<span class="pill">Cueillette aujourd\'hui</span>' : ""}<div class="prod-i"><span>${n}</span><b>${pr}</b></div><span class="add">${ico("bag", 16)} Ajouter</span></div>`).join("")}</div></section>
      <section class="soft"><div class="w split"><div class="hero-img">${img(p[6], 900)}</div><div><span class="eb">Ateliers</span><h2>Apprenez le tournage, un jeudi soir.</h2><p class="lead">6 places par atelier. Réservez et payez en ligne.</p>${btn("Réserver ma place", "", "cal")}</div></div></section>
      <section class="w split"><div class="card gift"><span class="eb">${ico("gift", 16)} Carte-cadeau</span><h2>Le cadeau qui plaît toujours.</h2>${chips(["25 $", "50 $", "100 $"], 1)}${btn("Offrir", "full")}</div>
        <div><span class="eb">Infolettre</span><h3>10 % sur votre première commande.</h3><div class="form">${'<span class="field">Votre courriel</span>'}${btn("Je m'inscris")}</div><div class="kv"><span>Mardi au samedi</span><b>10 h – 18 h</b></div><div class="kv"><span>Boutique</span><b>${ici(c, "Gatineau, QC")}</b></div></div></section>
      ${pied(c, ["Boutique et atelier", "Cueillette et livraison locale", "@maisongres"])}`;
    }
  };

  function rendre(t, opts = {}) {
    const a = t.apercu;
    const m = opts.marque || {};
    const pal = m.pal || a.pal;
    const fd = POLICES[(m.polices && m.polices[0]) || a.polices[0]];
    const fb = POLICES[(m.polices && m.polices[1]) || a.polices[1]];
    const c = { nom: m.nom || a.marque, logo: m.logo || "", ville: typeof m.ville === "string" ? m.ville : "" };
    Q = opts.q || 1;
    // Titres des mini-sites en <div class="hN"> : ce sont des maquettes, pas des titres de LMS Digital (un seul h1 par page).
    const corps = MISES[a.mise](t, c, a.photos).replace(/<h([1-6])>/g, '<div class="h$1">').replace(/<\/h[1-6]>/g, "</div>");
    const style = `--bg:${pal[0]};--ink:${pal[1]};--ac:${pal[2]};--mu:${pal[3]};--aci:${surAccent(pal[2])};--fd:${fd};--fb:${fb}`;
    return `<div class="ms ms-${a.mise}" data-fd="${(m.polices && m.polices[0]) || a.polices[0]}" style="${style}">${corps}</div>`;
  }

  window.LMSApercus = { rendre, POLICES, U, ico };
})();
