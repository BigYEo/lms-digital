/* LMS Digital — moteur du studio de marque (logo, symboles par métier, palettes, propositions).
   Tout est dessiné en code : aucune image générée. Ce fichier ne touche pas à la page : l'interface du studio est dans
   assets/js/studio.js (page /marque/). Il sert aussi au configurateur (/soumission/) et à la page de la Trousse (kit.js).
   Un logo = un petit objet { nom, slogan, perso, sym, ico, pal, ac, lay, metier, cad, mo, inv } : il se garde dans l'onglet,
   se partage dans une adresse et se redessine pareil partout. Les logos créés avant le studio (sans metier, cad, mo, inv)
   se dessinent exactement comme avant. */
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
  // la police de chaque personnalité, expliquée en une phrase
  const POLICE_MOT = {
    solide: "Sérieuse : des capitales larges et grasses, comme une enseigne de chantier. Elle dit « on est là pour rester ».",
    artisan: "Chaleureuse : des lettres à empattements, un peu rondes. Elle dit « fait avec soin, par quelqu'un d'ici ».",
    elegant: "Raffinée : des capitales fines et espacées. Elle dit « haut de gamme » sans hausser le ton.",
    techno: "Précise : des minuscules nettes et géométriques. Elle dit « moderne, organisé, à l'heure ».",
    frais: "Accueillante : des formes rondes et franches. Elle dit « propre, simple, sympathique ».",
    audacieux: "Énergique : des capitales très larges qu'on remarque de loin, sur un camion comme sur un chandail."
  };
  /* Icônes au trait des logos créés avant le studio (gardées pour les redessiner à l'identique). */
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
  const ICO_NOMS = { maison: "Maison", toit: "Toit", eclair: "Éclair", goutte: "Goutte", pinceau: "Pinceau", feuille: "Feuille", flocon: "Flocon", marteau: "Marteau", tasse: "Tasse", couverts: "Couverts", sac: "Sac", etincelle: "Étincelle" };

  /* Symboles du studio : formes pleines en deux tons, dessinées sur une grille de 64. %A : ton principal, %B : second ton.
     Identifiants préfixés « m- » : ils ne se confondent pas avec les icônes au trait d'avant. */
  const MOTIFS = {
    // toiture
    "m-pignon": ["Pignon et cheminée", '<path fill="%B" d="M14 41l18-15.5L50 41v15H14z"/><path fill="%A" d="M32 8 4 32l6 7 22-19 22 19 6-7zM43 9h8v13l-8-7z"/>'],
    "m-chevrons": ["Deux versants", '<path fill="%A" d="M32 8 5 33l6 7 21-19 21 19 6-7z"/><path fill="%B" d="M32 29 11 48l6 7 15-13.500 15 13.500 6-7z"/>'],
    "m-bardeaux": ["Bardeaux", '<rect fill="%A" x="23" y="8" width="18" height="14" rx="3.500"/><rect fill="%B" x="13" y="25" width="18" height="14" rx="3.500"/><rect fill="%A" x="33" y="25" width="18" height="14" rx="3.500"/><rect fill="%A" x="3" y="42" width="18" height="14" rx="3.500"/><rect fill="%A" x="23" y="42" width="18" height="14" rx="3.500"/><rect fill="%B" x="43" y="42" width="18" height="14" rx="3.500"/>'],
    "m-toitsoleil": ["Toit au soleil", '<circle fill="%B" cx="45" cy="19" r="12"/><path fill="%A" d="M4 57V38l21-18 21 18v19z"/>'],
    // construction
    "m-ferme": ["Ferme de toit", '<path fill="none" stroke="%B" stroke-width="5" stroke-linecap="round" d="M32 16v36M32 33 19 52M32 33l13 19"/><path fill="none" stroke="%A" stroke-width="6.500" stroke-linejoin="round" d="M6 53h52L32 13z"/>'],
    "m-equerre": ["Équerre", '<rect fill="%B" x="28" y="8" width="28" height="28" rx="5"/><path fill="%A" d="M8 8h13v35h35v13H8z"/>'],
    "m-marteau": ["Marteau", '<g transform="rotate(-45 32 32)"><rect fill="%B" x="27" y="24" width="10" height="36" rx="4"/><rect fill="%A" x="10" y="8" width="44" height="18" rx="4"/></g>'],
    "m-ossature": ["Ossature", '<path fill="none" stroke="%B" stroke-width="6" stroke-linecap="round" d="M10 56h44"/><path fill="none" stroke="%A" stroke-width="6.500" stroke-linejoin="round" stroke-linecap="round" d="M10 56V30l22-19 22 19v26"/>'],
    // électricité
    "m-eclair": ["Éclair", '<path fill="%A" d="M38 4 10 36h16l-6 24 30-34H33z"/>'],
    "m-prise": ["Prise", '<path fill="%A" fill-rule="evenodd" d="M32 5a27 27 0 1 0 0 54 27 27 0 0 0 0-54zM20 21h8v15h-8zM36 21h8v15h-8zM27 43h10v6H27z"/>'],
    "m-ampoule": ["Ampoule", '<path fill="%A" d="M32 5a19.500 19.500 0 0 0-11 35.600V45h22v-4.400A19.500 19.500 0 0 0 32 5z"/><path fill="%B" d="M22 49h20v5a5 5 0 0 1-5 5H27a5 5 0 0 1-5-5z"/>'],
    "m-courant": ["Éclair en médaillon", '<path fill="%A" fill-rule="evenodd" d="M32 4a28 28 0 1 0 0 56 28 28 0 0 0 0-56zM37 11 17 36h12l-4 17 22-26H35z"/>'],
    // plomberie
    "m-goutte": ["Goutte", '<path fill="%A" d="M32 4S12 26 12 40a20 20 0 0 0 40 0C52 26 32 4 32 4z"/><path fill="%B" d="M22 41a10 10 0 0 0 10 10v-5a5 5 0 0 1-5-5z"/>'],
    "m-gouttes": ["Deux gouttes", '<path fill="%A" d="M26 10S8 29 8 41a18 18 0 0 0 36 0C44 29 26 10 26 10z"/><path fill="%B" d="M48 5s-9 10-9 16a9 9 0 0 0 18 0c0-6-9-16-9-16z"/>'],
    "m-tuyau": ["Tuyau coudé", '<path fill="none" stroke="%A" stroke-width="14" d="M10 21h20a13 13 0 0 1 13 13v20"/><rect fill="%B" x="4" y="10" width="9" height="22" rx="3"/><rect fill="%B" x="32" y="51" width="22" height="9" rx="3"/>'],
    "m-cle": ["Clé à molette", '<g transform="rotate(45 32 32)"><path fill="%A" d="M25 1.800A15 15 0 0 0 25.500 29V56a6.500 6.500 0 0 0 13 0V29A15 15 0 0 0 39 1.800V14l-7 4-7-4z"/></g>'],
    // finition
    "m-rouleau": ["Rouleau", '<path fill="none" stroke="%B" stroke-width="5" stroke-linejoin="round" d="M46 16h10v15H32v10"/><rect fill="%A" x="6" y="7" width="42" height="18" rx="5"/><rect fill="%A" x="26.500" y="39" width="11" height="20" rx="4"/>'],
    "m-pinceau": ["Pinceau", '<path fill="%A" d="M27 4h10v20H27z"/><path fill="%B" d="M19 24h26v9H19z"/><path fill="%A" d="M19 36h26v10c0 8-6 14-13 14s-13-6-13-14z"/>'],
    "m-nuancier": ["Nuancier", '<rect fill="%B" x="24" y="6" width="16" height="46" rx="5" transform="rotate(-34 32 54)"/><rect fill="%B" x="24" y="6" width="16" height="46" rx="5" transform="rotate(34 32 54)"/><rect fill="%A" x="23" y="4" width="18" height="54" rx="5"/>'],
    "m-spatule": ["Couteau à enduire", '<path fill="%A" d="M10 6h44l-7 28H17z"/><path fill="%B" d="M26.500 37h11v18a5.500 5.500 0 0 1-11 0z"/>'],
    // design intérieur
    "m-arche": ["Arches", '<path fill="%A" d="M9 58V31a23 23 0 0 1 46 0v27H43V31a11 11 0 0 0-22 0v27z"/><path fill="%B" d="M26.500 58V33a5.500 5.500 0 0 1 11 0v25z"/>'],
    "m-lampe": ["Suspension", '<path fill="none" stroke="%B" stroke-width="4" d="M32 3v16"/><path fill="%A" d="M32 17a21 21 0 0 1 21 21H11a21 21 0 0 1 21-21z"/><circle fill="%B" cx="32" cy="48" r="7"/>'],
    "m-fauteuil": ["Fauteuil", '<path fill="%A" d="M19 9h26a7 7 0 0 1 7 7v15H12V16a7 7 0 0 1 7-7z"/><path fill="%B" d="M5 29a6.500 6.500 0 0 1 13 0v7h28v-7a6.500 6.500 0 0 1 13 0v20H5z"/><path fill="%A" d="M11 49h9v8h-9zM44 49h9v8h-9z"/>'],
    "m-plan": ["Plan", '<path fill="none" stroke="%B" stroke-width="6" d="M9 37h20M42 9v24M42 46v9"/><path fill="none" stroke="%A" stroke-width="6.500" stroke-linejoin="round" d="M9 9h46v46H9z"/>'],
    // paysagement
    "m-feuille": ["Feuille", '<path fill="%A" d="M56 7C27 6 9 20 9 41c0 4 .700 7 2 10C16 36 26 26 40 20 27 28 18 40 15 56c2.500 1 5 1.300 8 1.300C44 57.300 57 40 56 7z"/>'],
    "m-arbre": ["Arbre", '<path fill="%B" d="M27.500 38h9v21h-9z"/><circle fill="%A" cx="32" cy="24" r="20"/>'],
    "m-pousse": ["Pousse", '<path fill="%A" d="M29 31h6v28h-6z"/><path fill="%A" d="M30 35C30 20 20 11 5 11c0 15 10 24 25 24z"/><path fill="%B" d="M34 42c0-13 9-21 25-21 0 14-10 21-25 21z"/>'],
    "m-sapin": ["Conifère", '<path fill="%A" d="M32 3 16 25h8L11 42h15v17h12V42h15L40 25h8z"/>'],
    // immobilier
    "m-maison": ["Maison", '<path fill="%A" fill-rule="evenodd" d="M32 5 5 28v31h54V28zM26 38h12v21H26z"/>'],
    "m-porte": ["Porte", '<path fill="%A" d="M15 59V24a17 17 0 0 1 34 0v35z"/><circle fill="%B" cx="40.500" cy="38" r="4"/>'],
    "m-repere": ["Repère", '<path fill="%A" fill-rule="evenodd" d="M32 3a23 23 0 0 0-23 23c0 16 23 35 23 35s23-19 23-35A23 23 0 0 0 32 3zm0 10 12 10v13H20V23z"/>'],
    "m-toits": ["Deux toits", '<path fill="%B" d="M5 59V31l13-11 13 11v28z"/><path fill="%A" d="M26 59V22L42 8l17 14v37z"/>'],
    // déneigement
    "m-flocon": ["Flocon", '<path fill="none" stroke="%B" stroke-width="4.500" stroke-linecap="round" stroke-linejoin="round" d="M25 8l7 6 7-6M25 56l7-6 7 6"/><path fill="none" stroke="%A" stroke-width="6.500" stroke-linecap="round" d="M32 6v52M9.500 19l45 26M54.500 19l-45 26"/>'],
    "m-sommet": ["Sommet enneigé", '<path fill="%A" d="M32 7 3 57h58z"/><path fill="%B" d="M32 7 20.500 27l6 4.500 5.500-5.500 5.500 5.500 6-4.500z"/>'],
    "m-chasse": ["Passage dégagé", '<path fill="%A" d="M6 10h15l21 22-21 22H6l21-22z"/><path fill="%B" d="M30 10h11l18 22-18 22H30l18-22z"/>'],
    "m-cristal": ["Cristal", '<path fill="%A" fill-rule="evenodd" d="M32 3l25 14.500v29L32 61 7 46.500v-29zM29.500 15v12.700l-11-6.400-2.500 4.400L27 32l-11 6.300 2.500 4.400 11-6.400V49h5V36.300l11 6.400 2.500-4.400L37 32l11-6.300-2.500-4.400-11 6.400V15z"/>'],
    // restaurant et café
    "m-tasse": ["Tasse fumante", '<path fill="none" stroke="%B" stroke-width="4.500" stroke-linecap="round" d="M20 5c-4 5 4 8 0 13M32 5c-4 5 4 8 0 13"/><path fill="none" stroke="%A" stroke-width="5.500" d="M44 31h5a7 7 0 0 1 0 14h-6"/><path fill="%A" d="M6 25h40v15a18 18 0 0 1-18 18h-4A18 18 0 0 1 6 40z"/>'],
    "m-couverts": ["Couverts", '<path fill="%A" d="M11 5h4.500v15h3.500V5h4.500v15h3.500V5H32v19a9 9 0 0 1-7 8.800V59h-7V32.800A9 9 0 0 1 11 24z"/><path fill="%B" d="M52 5v54h-7V39h-6V21c0-9 5-16 13-16z"/>'],
    "m-cloche": ["Cloche", '<circle fill="%B" cx="32" cy="14" r="5.500"/><path fill="%A" d="M6 46a26 26 0 0 1 52 0z"/><rect fill="%B" x="3" y="50" width="58" height="7" rx="3.500"/>'],
    "m-grain": ["Grain de café", '<g transform="rotate(35 32 32)"><path fill="%A" d="M29 5.300C19 7.500 13 18 13 32s6 24.500 16 26.700c-3.500-8-2-13 1.500-18.700 4-6.500-5-13 .500-21.500z"/><path fill="%B" d="M35 5.300c-5.500 9 3.500 15 0 21.700-3.500 6.700-6 11-1.500 20.500l1.500 11.200C45 56.500 51 46 51 32S45 7.500 35 5.300z"/></g>'],
    // services à domicile
    "m-eclat": ["Éclats de propreté", '<path fill="%A" d="M25 6c2.200 13.500 6.500 17.800 20 20-13.500 2.200-17.800 6.500-20 20-2.200-13.500-6.500-17.800-20-20 13.500-2.200 17.800-6.500 20-20z"/><path fill="%B" d="M48 34c1.200 7 3.800 9.800 11 11-7.200 1.200-9.800 3.800-11 11-1.200-7.200-3.800-9.800-11-11 7.200-1.200 9.800-4 11-11z"/>'],
    "m-foyer": ["Maison et cœur", '<path fill="%A" fill-rule="evenodd" d="M32 5 5 28v31h54V28zM32 52S19 43.500 19 34.500a7 7 0 0 1 13-3.500 7 7 0 0 1 13 3.500C45 43.500 32 52 32 52z"/>'],
    "m-crochet": ["Travail fait", '<path fill="%A" fill-rule="evenodd" d="M32 4a28 28 0 1 0 0 56 28 28 0 0 0 0-56zM27.500 45.500 14.500 32.500l5.500-5.500 7.500 7.500L44 18l5.500 5.500z"/>'],
    "m-bulles": ["Bulles", '<circle fill="%A" cx="24" cy="38" r="19"/><circle fill="%B" cx="48" cy="17" r="11"/><circle fill="%A" cx="52" cy="49" r="6"/>'],
    // boutique
    "m-sac": ["Sac", '<path fill="%A" d="M9 22h46l-4 37H13z"/><path fill="none" stroke="%B" stroke-width="5" stroke-linecap="round" d="M22 30V17a10 10 0 0 1 20 0v13"/>'],
    "m-etiquette": ["Étiquette", '<path fill="%A" fill-rule="evenodd" d="M31 5h24a4 4 0 0 1 4 4v24L35 57.500a5 5 0 0 1-7 0L6.500 36a5 5 0 0 1 0-7zM44 13a7 7 0 1 0 0 14 7 7 0 0 0 0-14z"/>'],
    "m-auvent": ["Vitrine", '<path fill="%B" fill-rule="evenodd" d="M10 37h44v22H10zM35 43h11v16H35z"/><path fill="%A" d="M9 6h46l5 17a8.500 8.500 0 0 1-14.500 5 9 9 0 0 1-13.500 0 9 9 0 0 1-13.500 0A8.500 8.500 0 0 1 4 23z"/>'],
    "m-boite": ["Colis", '<path fill="%A" d="M32 4 57 16.500 32 29 7 16.500z"/><path fill="%B" d="M7 23l22 11v26L7 49z"/><path fill="%A" d="M57 23 35 34v26l22-11z"/>'],
    // tous métiers
    "m-etoile": ["Étoile", '<path fill="%A" d="M32 4l8.200 18.300 19.800 2.200-14.800 13.400 4.200 19.600L32 47.500 14.600 57.500l4.200-19.600L4 24.500l19.800-2.200z"/>'],
    "m-cap": ["Cap", '<path fill="%A" d="M32 4 56 58 32 46z"/><path fill="%B" d="M32 4 8 58l24-12z"/>']
  };
  /* Les métiers du studio : mots qui les trahissent dans un nom, symboles, personnalités et palettes qui leur vont, modèle de site. */
  const METIERS = [
    { id: "toiture", nom: "Toiture", tpl: "toiture-soumission", mots: ["toit", "couvreur", "bardeau", "toles", "tole"], motifs: ["m-pignon", "m-chevrons", "m-bardeaux", "m-toitsoleil"], persos: ["solide", "audacieux", "techno", "artisan"], pals: [6, 7, 1, 0] },
    { id: "construction", nom: "Construction et rénovation", tpl: "charpente-portfolio", mots: ["construction", "renov", "charpent", "menuis", "entrepreneur", "batiment", "batisseur"], motifs: ["m-ferme", "m-equerre", "m-ossature", "m-marteau"], persos: ["solide", "audacieux", "artisan", "techno"], pals: [8, 9, 0, 7] },
    { id: "electricite", nom: "Électricité", tpl: "electricite-local", mots: ["electri", "volt", "courant", "ampere"], motifs: ["m-eclair", "m-prise", "m-courant", "m-ampoule"], persos: ["techno", "solide", "audacieux", "frais"], pals: [10, 11, 2, 5] },
    { id: "plomberie", nom: "Plomberie", tpl: "plomberie-urgence", mots: ["plomb", "drain", "chauffage", "tuyau"], motifs: ["m-goutte", "m-tuyau", "m-cle", "m-gouttes"], persos: ["solide", "techno", "frais", "audacieux"], pals: [12, 13, 2, 3] },
    { id: "finition", nom: "Peinture et finition", tpl: "finition-vente", mots: ["peint", "peinture", "gypse", "platr", "plancher", "finition", "ceramique", "tirage de joints"], motifs: ["m-rouleau", "m-nuancier", "m-pinceau", "m-spatule"], persos: ["frais", "artisan", "solide", "audacieux"], pals: [15, 14, 3, 0] },
    { id: "design", nom: "Design intérieur", tpl: "design-luxe", mots: ["design", "interieur", "decor", "amenagement", "cuisines", "ebenist"], motifs: ["m-arche", "m-lampe", "m-plan", "m-fauteuil"], persos: ["elegant", "artisan", "techno", "frais"], pals: [16, 17, 4, 21] },
    { id: "paysagement", nom: "Paysagement", tpl: "paysagement-reservation", mots: ["paysag", "jardin", "pelouse", "gazon", "arbre", "horticul", "emondage", "tonte", "terrassement"], motifs: ["m-feuille", "m-pousse", "m-sapin", "m-arbre"], persos: ["artisan", "frais", "solide", "elegant"], pals: [18, 19, 3, 9] },
    { id: "immobilier", nom: "Immobilier", tpl: "immobilier-propriete", mots: ["immobili", "courtier", "courtage", "propriete", "habitation"], motifs: ["m-toits", "m-repere", "m-porte", "m-maison"], persos: ["elegant", "techno", "solide", "frais"], pals: [20, 21, 2, 16] },
    { id: "deneigement", nom: "Déneigement", tpl: "deneigement-saison", mots: ["deneig", "neige", "polaire", "hiver", "glace", "nordique", "souffl"], motifs: ["m-flocon", "m-chasse", "m-sommet", "m-cristal"], persos: ["solide", "audacieux", "techno", "frais"], pals: [1, 22, 2, 10] },
    { id: "resto", nom: "Restaurant et café", tpl: "resto-reservation", mots: ["cafe", "resto", "restaurant", "bistro", "cuisine", "traiteur", "boulang", "patisser", "pizz", "cantine", "casse-croute", "microbrasserie", "brulerie"], motifs: ["m-tasse", "m-grain", "m-cloche", "m-couverts"], persos: ["artisan", "elegant", "frais", "audacieux"], pals: [23, 24, 4, 15] },
    { id: "services", nom: "Entretien et services à domicile", tpl: "services-portail", mots: ["menage", "entretien", "nettoy", "lavage", "domicile", "services", "conciergerie", "proprete", "vitres"], motifs: ["m-eclat", "m-foyer", "m-bulles", "m-crochet"], persos: ["frais", "techno", "artisan", "solide"], pals: [25, 26, 3, 12] },
    { id: "boutique", nom: "Boutique et commerce", tpl: "boutique-locale", mots: ["boutique", "magasin", "atelier", "commerce", "fleuriste", "friperie", "marche", "epicerie", "savonnerie"], motifs: ["m-auvent", "m-sac", "m-etiquette", "m-boite"], persos: ["artisan", "frais", "audacieux", "elegant"], pals: [27, 28, 4, 23] },
    { id: "autre", nom: "Autre métier", tpl: "services-portail", mots: [], motifs: ["m-cap", "m-etoile", "m-crochet", "m-repere"], persos: ["frais", "solide", "techno", "artisan", "elegant", "audacieux"], pals: [2, 0, 3, 5] }
  ];
  const MET = Object.fromEntries(METIERS.map(m => [m.id, m]));
  // premiers mots qui disent le métier, pas le nom propre : « Toitures Gagnon » met « Gagnon » en valeur
  const GENERIQUES = /^(les|le|la|l|groupe|entreprises?|services?|toitures?|couvreurs?|constructions?|renovations?|charpentes?|menuiserie|electricite|electriciens?|plomberie|plombiers?|chauffage|peintures?|peintres?|finition|design|decoration|paysagement|paysagiste|paysagistes|jardins?|pelouses?|immobilier|courtier|deneigement|cafe|resto|restaurant|bistro|boulangerie|patisserie|traiteur|pizzeria|menage|entretien|nettoyage|lavage|boutique|atelier|magasin|epicerie|fleuriste|clinique|salon|garage|studio|centre|maison|excavation|transport|toilettage)$/;
  const sansAccent = s => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  function deviner(nom) {
    const n = sansAccent(nom);
    for (const m of METIERS) if (m.mots.some(w => n.includes(w))) return m.id;
    return "";
  }

  const SYMS = [["icone", "Symbole du métier", "Une forme qui dit ce que vous faites"], ["mono", "Initiales", "Vos lettres, dans une forme"], ["forme", "Forme abstraite", "Géométrique, tirée de votre nom"], ["mot", "Nom seul", "Le nom, épuré"]];
  const LAYS = [["h", "Côte à côte"], ["v", "Empilé"], ["badge", "Plaque"]];
  const CADS = [["", "Selon le style"], ["nu", "Sans cadre"], ["carre", "Carré"], ["rond", "Rond"], ["hexa", "Hexagone"], ["ecu", "Écusson"], ["arche", "Arche"]];

  const DEFAUT = "Polaire Déneigement";         // nom d'exemple (même valeur que #bcNom dans la page)
  const MEMO = window.LMSMemo || null;          // mémoire de l'onglet (nav.js) : le logo suit d'une page à l'autre
  let restaure = false;
  const st = { nom: DEFAUT, slogan: "", perso: "solide", sym: "icone", ico: "m-flocon", pal: 1, ac: "", lay: "h", metier: "deneigement", cad: "", mo: "", inv: false };
  /* Palettes [principale, accent, fond]. Les 6 premières ne changent jamais de place (logos déjà créés) ; les suivantes
     sont pensées par métier (voir METIERS › pals). */
  const PALS = [
    ["#1C1A16", "#C4602A", "#F2EEE6"], ["#0B1A2E", "#FF6A1F", "#EEF3F8"], ["#0C1730", "#2F6BFF", "#F4F7FF"],
    ["#0F2E2A", "#1FA889", "#F6FAF9"], ["#1D1A17", "#8A6A4E", "#EFE9E1"], ["#111111", "#FFD23F", "#FFFFFF"],
    ["#1F2328", "#C8371E", "#F3F1EC"], ["#14213D", "#D97B29", "#F5F2EA"], ["#1A1A1A", "#F2B705", "#F7F5EF"],
    ["#1F2A22", "#B0703C", "#F4EFE6"], ["#0D1B3D", "#FFC21A", "#F5F7FB"], ["#101418", "#00A870", "#F3F6F5"],
    ["#0B2545", "#1E7FD6", "#F2F7FC"], ["#12303A", "#E5472D", "#F3F6F6"], ["#2B2A33", "#7357E8", "#F6F4FB"],
    ["#30241E", "#D4623A", "#F7F0E8"], ["#1B1B1B", "#A8854B", "#F4F0E9"], ["#26302B", "#6F9079", "#F3F1EA"],
    ["#17301F", "#3E9B4F", "#F3F7EF"], ["#2E2A1F", "#8DA33B", "#F6F3E7"], ["#0F2238", "#B58A3C", "#F5F3EE"],
    ["#2A1A1F", "#9E2B3F", "#F6F1EF"], ["#0B1A2E", "#2BA8E0", "#EFF6FB"], ["#2B1D14", "#B5562B", "#F6EEE2"],
    ["#23291C", "#D9A21B", "#F7F3E6"], ["#10302E", "#18B5A0", "#F2FAF8"], ["#1D2440", "#FF8A3D", "#FFF8F0"],
    ["#2A1830", "#E0457B", "#FBF3F6"], ["#1E1B4B", "#F2A541", "#F7F5FF"]
  ];
  const PAL_NOMS = ["Chantier", "Nuit et orange", "Bleu franc", "Vert menthe", "Sable", "Noir et jaune", "Ardoise et brique", "Marine et cuivre", "Jaune chantier",
    "Forêt et bois", "Nuit et jaune", "Charbon et vert", "Bleu d'eau", "Sarcelle et rouge", "Lilas", "Terre cuite", "Noir et laiton", "Sauge",
    "Vert jardin", "Terre et pousse", "Marine et or", "Bordeaux", "Glace", "Café", "Olive et moutarde", "Menthe fraîche", "Soleil", "Framboise", "Indigo et miel"];
  const PERSO_PAL = { solide: 0, artisan: 0, elegant: 4, techno: 2, frais: 3, audacieux: 5 };

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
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
  /* s.nb : « noir » ou « blanc », pour le test en une seule couleur (jamais gardé avec le logo). */
  function couleurs(s = st) {
    if (s.nb) { const n = s.nb === "blanc"; return { ink: n ? "#FFFFFF" : "#000000", ac: n ? "#FFFFFF" : "#000000", paper: n ? "#000000" : "#FFFFFF", mid: "#777777", surAc: n ? "#000000" : "#FFFFFF" }; }
    const p = PALS[s.pal] || PALS[0];
    const ac = s.ac || p[1];
    // sur l'accent : blanc ou couleur principale. Logos du studio (métier connu) : jamais le blanc s'il se lit mal (moins de 3 pour 1).
    let surAc = sur(ac, p[0], "#FFFFFF");
    if (s.metier && surAc === "#FFFFFF" && contraste("#FFFFFF", ac) < 3 && contraste(p[0], ac) > contraste("#FFFFFF", ac)) surAc = p[0];
    return { ink: p[0], ac, paper: p[2], mid: mix(p[0], p[2], .52), surAc };
  }
  /* Ce que les couleurs permettent, en mots simples (rapports de contraste WCAG 2.1). */
  function lisibilite(s = st) {
    const k = couleurs(s), r = x => Math.round(x * 10) / 10;
    const texte = contraste(k.ink, k.paper), accent = contraste(k.ac, k.paper), surAccent = contraste(k.surAc, k.ac), accentNuit = contraste(k.ac, k.ink);
    const out = { texte: r(texte), accent: r(accent), surAccent: r(surAccent), accentNuit: r(accentNuit), ok: true, niveau: "bon", message: "" };
    if (texte < 4.5) { out.ok = false; out.niveau = "faible"; out.message = "Le nom se lit mal sur le fond clair. Choisissez une couleur principale plus foncée."; }
    else if (surAccent < 3) { out.ok = false; out.niveau = "faible"; out.message = "Le symbole se perd dans la couleur d'accent. Essayez un accent plus foncé ou plus vif."; }
    else if (accent < 3 && accentNuit < 3) { out.ok = false; out.niveau = "faible"; out.message = "La couleur d'accent ressort mal, sur fond clair comme sur fond foncé. Choisissez-la plus franche."; }
    else if (accent < 3) { out.niveau = "attention"; out.message = "Accent pâle sur fond clair : parfait en aplat ou sur fond foncé, à éviter pour du texte fin sur fond clair."; }
    else if (accent < 4.5) { out.message = "Bon contraste. L'accent convient aux titres et aux boutons ; pour du petit texte, gardez la couleur principale."; }
    else out.message = "Très bon contraste : le nom, le symbole et l'accent restent lisibles partout, même en petit.";
    return out;
  }
  function mots(nom) { return (String(nom).trim() || "Votre entreprise").split(/\s+/); }
  function parts(nom, inv) {
    const n = String(nom).trim() || "Votre entreprise";
    const w = n.split(/\s+/);
    if (w.length >= 2 && n.length > 12) {
      const init = (w[0][0] + w[1][0]).toUpperCase();
      // inv : le premier mot dit le métier (« Toitures »), le nom propre qui suit est mis en valeur
      return inv ? { n1: w.slice(1).join(" "), n2: w[0], init, haut: true } : { n1: w[0], n2: w.slice(1).join(" "), init, haut: false };
    }
    return { n1: n, n2: "", init: (w.length > 1 ? w[0][0] + w[1][0] : n.slice(0, 2)).toUpperCase(), haut: false };
  }
  const generique = nom => { const w = mots(nom); return w.length >= 2 && String(nom).trim().length > 12 && GENERIQUES.test(sansAccent(w[0]).replace(/[^a-z]/g, "")); };
  function hash(s) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return Math.abs(h); }

  const FORMES = (line, a, o) => [
    `<path d="M6 58V30A24 24 0 0 1 30 6v52z" fill="${line}"/><rect x="35" y="35" width="23" height="23" rx="5" fill="${a}"${o}/>`,
    `<path d="M8 58V32a24 24 0 0 1 48 0v26H44V32a12 12 0 0 0-24 0v26z" fill="${line}"/><circle cx="32" cy="47" r="7" fill="${a}"${o}/>`,
    `<rect x="6" y="9" width="52" height="13" rx="6.5" fill="${a}"${o}/><rect x="6" y="26" width="38" height="13" rx="6.5" fill="${line}"/><rect x="6" y="43" width="24" height="13" rx="6.5" fill="${line}"/>`,
    `<path d="M32 4l28 28H4z" fill="${a}"${o}/><path d="M4 32h56L32 60z" fill="${line}"/>`,
    `<circle cx="32" cy="32" r="27" fill="${line}"/><path d="M32 5a27 27 0 0 1 27 27H32z" fill="${a}"${o}/>`,
    `<circle cx="22" cy="32" r="16" fill="${line}"/><circle cx="43" cy="32" r="15" fill="none" stroke="${a}" stroke-width="6"${o}/>`
  ];
  const motif = (id, a, b) => MOTIFS[id][1].replace(/%A/g, a).replace(/%B/g, b);
  // cadres du studio : [forme, centre x, centre y, échelle du symbole]
  const CADRES = {
    carre: [c => `<rect x="4" y="4" width="56" height="56" rx="11" fill="${c}"/>`, 32, 32, .56],
    rond: [c => `<circle cx="32" cy="32" r="30" fill="${c}"/>`, 32, 32, .54],
    hexa: [c => `<path d="M32 3l25 14.500v29L32 61 7 46.500v-29z" fill="${c}"/>`, 32, 32, .52],
    ecu: [c => `<path d="M7 5h50v27c0 14-10 23-25 29C17 55 7 46 7 32z" fill="${c}"/>`, 32, 29, .5],
    arche: [c => `<path d="M7 60V29a25 25 0 0 1 50 0v31z" fill="${c}"/>`, 32, 34, .52]
  };

  /* symbole SVG (viewBox 64) ; v = clair | fonce | accent */
  function symbole(s, v) {
    const k = couleurs(s), per = s.perso, line = "currentColor";
    let box = k.ac, fg = k.surAc, acc = k.ac;
    if (v === "accent") { box = line; fg = k.ac; acc = line; }
    if (s.sym === "forme") {
      const a = v === "accent" ? line : acc, o = v === "accent" ? ' opacity=".55"' : "";
      const F = FORMES(line, a, o);
      return F[(hash(s.nom.toLowerCase()) + Object.keys(STY).indexOf(per)) % F.length];
    }
    const neuf = !!MOTIFS[s.ico], cad = s.cad || "";
    // sans cadre : le symbole tient seul, en deux tons (couleur du texte et accent)
    if (cad === "nu" && s.sym === "icone") {
      if (neuf) return motif(s.ico, line, v === "accent" ? mix(k.ac, k.surAc, .5) : acc);
      return `<g transform="translate(2 2) scale(2.5)" fill="none" stroke="${line}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICONES[s.ico] || ICONES.maison}</g>`;
    }
    let cx = per === "audacieux" ? 29 : 32, cy = cx, ech = .56, forme, col = per === "elegant" ? line : fg, fond = box;
    if (CADRES[cad]) { const c = CADRES[cad]; forme = c[0](box); cx = c[1]; cy = c[2]; ech = c[3]; col = fg; }
    else {
      forme = {
        solide: `<rect x="4" y="4" width="56" height="56" rx="11" fill="${box}"/>`,
        artisan: `<circle cx="32" cy="32" r="29.5" fill="${box}"/><circle cx="32" cy="32" r="24.5" fill="none" stroke="${fg}" stroke-width="1.3" opacity=".65"/>`,
        elegant: `<circle cx="32" cy="32" r="30" fill="none" stroke="${line}" stroke-width="1.5"/>`,
        techno: `<path d="M32 3l25 14.5v29L32 61 7 46.5v-29z" fill="${box}"/>`,
        frais: `<circle cx="32" cy="32" r="30" fill="${box}"/>`,
        audacieux: `<rect x="10" y="10" width="50" height="50" rx="7" fill="${line}"/><rect x="4" y="4" width="50" height="50" rx="7" fill="${box}"/>`
      }[per];
      if (per === "artisan") ech = .46; else if (per === "elegant") { ech = .5; fond = ""; } else if (per === "techno") ech = .5; else if (per === "audacieux") ech = .5;
    }
    // second ton, dans un cadre : entre la couleur du symbole et celle du cadre (toujours une vraie couleur, jamais une opacité)
    const fgHex = v === "accent" ? k.ac : k.surAc, boxHex = v === "accent" ? k.surAc : k.ac;
    const second = fond ? mix(fgHex, boxHex, .5) : acc;
    const place = (id, x, y, e) => `<g transform="translate(${x} ${y}) scale(${e}) translate(-32 -32)">${motif(id, col, second)}</g>`;
    let inner;
    if (s.sym === "icone") {
      inner = neuf ? place(s.ico, cx, cy, ech)
        : `<g transform="translate(${cx - 14} ${cy - 14}) scale(1.1667)" fill="none" stroke="${col}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICONES[s.ico] || ICONES.maison}</g>`;
    } else {
      const duo = s.mo === "duo" && neuf;
      const ini = per === "elegant" || duo ? parts(s.nom).init[0] : parts(s.nom).init;
      const y = STY[per];
      // Syne est très large : deux initiales du studio y sont plus petites, pour tenir dans le cadre (logos d'avant : inchangés)
      const fs = duo ? 25 : ini.length === 1 ? 32 : per === "solide" ? 30 : per === "audacieux" && s.metier ? 18 : 24;
      inner = (duo ? place(s.ico, cx, cy - 13, .33) : "")
        + `<text x="${cx}" y="${duo ? cy + 10 : cy + 1}" text-anchor="middle" dominant-baseline="central" font-family="${P[PERS[per].police].replace(/"/g, "'")}" font-weight="${y.w}" font-size="${fs}" letter-spacing="${per === "elegant" ? 0 : -0.5}" fill="${col}" style="font-stretch:${y.st}">${esc(ini)}</text>`;
    }
    return forme + inner;
  }

  function logo(s, v = "clair", o = {}) {
    const k = couleurs(s), y = STY[s.perso], per = PERS[s.perso], { n1, n2, haut } = parts(s.nom, s.inv);
    let lay = s.lay === "v" ? "v" : s.lay === "badge" ? "badge" : "";
    let symV = v, badge = "";
    if (lay === "badge") {
      if (v === "fonce") { badge = `--lbg:${k.ac};--lfg:${k.surAc};`; symV = "accent"; }
      else badge = `--lbg:${k.ink};--lfg:${k.paper};`;
    }
    const symb = s.sym === "mot" ? "" : `<span class="bl-s"><svg viewBox="0 0 64 64" aria-hidden="true">${symbole(s, symV)}</svg></span>`;
    const dot = s.sym === "mot" ? `<span class="bl-dot">.</span>` : "";
    const style = `--lf:${P[per.police]};--lf2:${P[per.texte_police]};--lw:${y.w};--ls:${y.ls};--lt:${y.tt};--lst:${y.st};--lac:${v === "accent" ? "currentColor" : k.ac};${badge}`;
    const grand = `<span class="bl-n">${esc(n1)}${dot}</span>`, petit = n2 ? `<span class="bl-2">${esc(n2)}</span>` : "";
    return `<span class="bl ${lay}" style="${style.replace(/"/g, "'")}">${symb}<span class="bl-t">${haut ? petit + grand : grand + petit}${o.slogan !== false && s.slogan ? `<span class="bl-sl">${esc(s.slogan)}</span>` : ""}</span></span>`;
  }
  /* Le symbole seul (favicône, casquette, photo de profil) : initiales et point d'accent quand le logo est un nom seul. */
  function pastille(s, v = "fonce") {
    const k = couleurs(s), y = STY[s.perso], per = PERS[s.perso];
    if (s.sym === "mot") return `<span class="bl-ini" style="font:${y.w} 1em/1 ${P[per.police].replace(/"/g, "'")};font-stretch:${y.st};letter-spacing:-.02em">${esc(parts(s.nom).init)}<span style="color:${v === "accent" ? "currentColor" : k.ac}">.</span></span>`;
    return `<span class="bl-s"><svg viewBox="0 0 64 64" aria-hidden="true">${symbole(s, v)}</svg></span>`;
  }

  const slug = n => (n.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "") || "votreentreprise") + ".ca";

  const CLES = ["nom", "slogan", "perso", "sym", "ico", "pal", "ac", "lay", "metier", "cad", "mo", "inv"];
  function valider(d) {
    if (!d || typeof d !== "object") return null;
    const v = {
      nom: String(d.nom || "").slice(0, 30), slogan: String(d.slogan || "").slice(0, 42),
      perso: PERS[d.perso] ? d.perso : "solide", sym: SYMS.some(x => x[0] === d.sym) ? d.sym : "icone",
      ico: ICONES[d.ico] || MOTIFS[d.ico] ? d.ico : "maison", pal: Number.isInteger(d.pal) && PALS[d.pal] ? d.pal : 0,
      ac: /^#[0-9a-f]{6}$/i.test(d.ac || "") ? d.ac.toUpperCase() : "", lay: ["h", "v", "badge"].includes(d.lay) ? d.lay : "h",
      metier: MET[d.metier] ? d.metier : "", cad: d.cad === "nu" || CADRES[d.cad] ? d.cad : "", mo: d.mo === "duo" ? "duo" : "", inv: d.inv === true
    };
    return { ...v, couleurs: couleurs(v), polices: [PERS[v.perso].police, PERS[v.perso].texte_police], domaine: slug(v.nom) };
  }
  const nu = s => Object.fromEntries(CLES.map(k => [k, s[k]]));
  function etat() {
    return { ...nu(st), couleurs: couleurs(), polices: [PERS[st.perso].police, PERS[st.perso].texte_police], domaine: slug(st.nom) };
  }
  /* Change le logo courant (valeurs vérifiées), le garde dans l'onglet et prévient la page. */
  function definir(patch) {
    const v = valider({ ...st, ...patch });
    CLES.forEach(k => { st[k] = v[k]; });
    if (MEMO) MEMO.ecrire("lms-marque", JSON.stringify(nu(st)));
    document.dispatchEvent(new CustomEvent("lms:marque", { detail: etat() }));
    return st;
  }

  /* ------------------------------------------------------------------ propositions, variations, mélanges */
  const cle = s => [s.perso, s.sym, s.ico, s.pal, s.ac, s.lay, s.cad, s.mo, s.inv ? 1 : 0].join("|");
  const sansDoublon = (liste, exclus = []) => { const vus = new Set(exclus.map(cle)); return liste.filter(s => { const c = cle(s); if (vus.has(c)) return false; vus.add(c); return true; }); };
  /* 12 logos de départ, propres au métier : mêmes nom et métier, même tirage → mêmes propositions (rien d'aléatoire caché). */
  function propositions(nom, metier, tirage = 0, slogan = "") {
    const m = MET[metier] || MET.autre, h = hash(sansAccent(nom)) + tirage * 7;
    const at = (a, i) => a[((i % a.length) + a.length) % a.length];
    const mo = i => at(m.motifs, h + i), pe = i => at(m.persos, tirage + i), pa = i => at(m.pals, tirage + i);
    const inv = generique(nom);
    const R = [
      { sym: "icone", ico: mo(0), cad: "", lay: "h", perso: pe(0), pal: pa(0) },
      { sym: "icone", ico: mo(1), cad: "nu", lay: "h", perso: pe(1), pal: pa(1) },
      { sym: "mono", ico: mo(0), cad: "", lay: "h", perso: pe(2), pal: pa(0) },
      { sym: "icone", ico: mo(2), cad: "ecu", lay: "v", perso: pe(0), pal: pa(1) },
      { sym: "mot", ico: mo(0), cad: "", lay: "h", perso: pe(1), pal: pa(2) },
      { sym: "icone", ico: mo(3), cad: "nu", lay: "v", perso: pe(2), pal: pa(0) },
      { sym: "mono", mo: "duo", ico: mo(0), cad: "arche", lay: "h", perso: pe(1), pal: pa(1) },
      { sym: "icone", ico: mo(1), cad: "rond", lay: "badge", perso: pe(0), pal: pa(2) },
      { sym: "icone", ico: mo(2), cad: "nu", lay: "h", perso: pe(3), pal: pa(3) },
      { sym: "forme", ico: mo(0), cad: "", lay: "h", perso: pe(2), pal: pa(1) },
      { sym: "icone", ico: mo(0), cad: "hexa", lay: "v", perso: pe(1), pal: pa(0) },
      { sym: "mono", mo: "duo", ico: mo(1), cad: "ecu", lay: "v", perso: pe(0), pal: pa(3) }
    ];
    return sansDoublon(R.map(r => valider({ nom, slogan, metier: m.id, ac: "", mo: "", inv, ...r })).map(nu));
  }
  /* Autour d'un logo : chaque variation ne change qu'une chose (symbole, cadre, style, couleurs ou disposition). */
  function variations(s, tour = 0) {
    const m = MET[s.metier] || MET[deviner(s.nom)] || MET.autre, out = [], at = (a, i) => a[((i % a.length) + a.length) % a.length];
    const autres = (liste, courant) => { const l = liste.filter(x => x !== courant); return [at(l, tour), at(l, tour + 1)]; };
    const V = (p, quoi) => out.push({ ...nu(s), ...p, quoi });
    if (s.sym === "icone" || s.mo === "duo") autres(m.motifs, s.ico).forEach(i => V({ ico: i }, "Autre symbole"));
    else V({ sym: "icone", ico: at(m.motifs, tour), cad: "" }, "Avec un symbole");
    if (s.sym === "icone" || s.sym === "mono") autres(s.sym === "icone" ? ["nu", "carre", "rond", "ecu", "hexa", "arche"] : ["carre", "rond", "ecu", "hexa", "arche"], s.cad).forEach(c => V({ cad: c }, "Autre cadre"));
    autres(m.persos.concat(Object.keys(STY).filter(p => !m.persos.includes(p))), s.perso).forEach(p => V({ perso: p }, "Autre police"));
    autres(m.pals, s.ac ? -1 : s.pal).forEach(p => V({ pal: p, ac: "" }, "Autres couleurs"));
    V({ lay: at(["h", "v", "badge"].filter(l => l !== s.lay), tour) }, "Autre disposition");
    if (s.sym !== "mono") V({ sym: "mono", mo: MOTIFS[s.ico] ? "duo" : "", cad: s.cad === "nu" ? "" : s.cad }, "Avec vos initiales");
    else if (s.sym !== "mot") V({ sym: "mot" }, "Le nom seul");
    return sansDoublon(out.map(x => ({ ...nu(valider(x)), quoi: x.quoi })), [s]).slice(0, 8);
  }
  /* Deux favoris mélangés : le symbole de l'un avec la police et les couleurs de l'autre, dans les deux sens. */
  function melanger(a, b) {
    const symDe = x => ({ sym: x.sym, ico: x.ico, cad: x.cad, mo: x.mo }), coulDe = x => ({ pal: x.pal, ac: x.ac });
    return sansDoublon([
      { ...nu(b), ...symDe(a), quoi: "Symbole du 1, style du 2" },
      { ...nu(a), ...symDe(b), quoi: "Symbole du 2, style du 1" },
      { ...nu(a), ...coulDe(b), quoi: "Le 1, couleurs du 2" },
      { ...nu(b), ...coulDe(a), quoi: "Le 2, couleurs du 1" }
    ].map(x => ({ ...nu(valider(x)), quoi: x.quoi })), [a, b]);
  }
  /* Hasard guidé : au hasard, mais dans ce qui va au métier. */
  function hasard(s = st) {
    const m = MET[s.metier] || MET.autre, r = a => a[Math.floor(Math.random() * a.length)];
    const sym = r(["icone", "icone", "icone", "mono", "mono", "forme", "mot"]);
    return nu(valider({ ...nu(s), sym, ico: r(m.motifs), cad: sym === "icone" ? r(["", "nu", "nu", "carre", "rond", "ecu", "hexa", "arche"]) : r(["", "carre", "rond", "ecu", "arche"]), mo: sym === "mono" && Math.random() < .5 ? "duo" : "",
      perso: r(m.persos), pal: r(m.pals), ac: "", lay: r(["h", "h", "v", "badge"]) }));
  }
  /* Brouillon dans une adresse (partie après #, jamais envoyée à un serveur) : lettres et chiffres seulement. */
  function coder(s) { const j = JSON.stringify(nu(s)); return btoa(unescape(encodeURIComponent(j))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
  function decoder(t) {
    try {
      if (typeof t !== "string" || t.length > 900 || !/^[A-Za-z0-9_-]+$/.test(t)) return null;
      const v = valider(JSON.parse(decodeURIComponent(escape(atob(t.replace(/-/g, "+").replace(/_/g, "/"))))));
      return v && v.nom.trim() ? nu(v) : null;
    } catch (e) { return null; }
  }

  // logo repris de la mémoire de l'onglet (créé sur /marque/, commandé sur /soumission/)
  try {
    const d = MEMO && valider(JSON.parse(MEMO.lire("lms-marque") || "null"));
    if (d) { CLES.forEach(k => { st[k] = d[k]; }); restaure = true; }
  } catch (e) { /* illisible : logo d'exemple */ }

  window.LMSMarque = {
    etat, logo, pastille, couleurs, slug, valider, DEFAUT, definir, lisibilite, propositions, variations, melanger, hasard, coder, decoder, deviner, generique, nu, cle, contraste,
    get restaure() { return restaure; },
    noyau: { STY, PERS, PALS, PAL_NOMS, PERSO_PAL, ICONES, ICO_NOMS, MOTIFS, METIERS, MET, SYMS, LAYS, CADS, POLICE_MOT, NOMS_POLICES, symbole, parts, lisible, mix }
  };
})();
