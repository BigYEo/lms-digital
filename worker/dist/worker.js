// Fichier généré par worker/bundle.mjs : ne pas modifier à la main.
/**
 * LMS Digital — réception des demandes du configurateur (Cloudflare Worker).
 *
 * POST /demande            reçoit la demande du site (JSON), la valide, l'enregistre (D1),
 *                          puis envoie les courriels (ZeptoMail) si ZEPTO_TOKEN est configuré.
 * GET  /admin              petite page privée pour voir les demandes (clé ADMIN_KEY).
 * GET  /admin/demandes     même liste en JSON (en-tête Authorization: Bearer <ADMIN_KEY>).
 * POST /admin/statut       change le statut d'une demande (nouvelle, maquette, soumission, client, fermee).
 * GET  /sante              vérification simple.
 * Tâche planifiée          détruit les demandes non retenues de plus de 12 mois (politique de confidentialité).
 *
 * Secrets (jamais dans le code) : ADMIN_KEY, SEL_IP, ZEPTO_TOKEN (optionnel).
 */
const courriels = {"version":"2026-12-16","note":"Modèles des courriels automatiques du parcours client. Variables entre accolades, remplies par le serveur d'envoi. Ton : vouvoiement, phrases courtes, une seule action par courriel. Le pied de page est ajouté à chaque courriel (identification et désabonnement exigés par la Loi canadienne anti-pourriel).","expediteur":{"nom":"LMS Digital","adresse":"info@lmsdigital.ca","repondre_a":"info@lmsdigital.ca"},"pied":"—\nLMS Digital · nom utilisé par 13952983 Canada inc. (NEQ 1177624757)\n1 Lanctot, Gatineau (Québec) J8Y 1B5 · 819 921-2085 · info@lmsdigital.ca\nVous recevez ce courriel à cause de votre demande {code}. Pour ne plus recevoir de courriels de notre part, répondez « désabonner ».\nPolitique de confidentialité : https://lmsdigital.ca/confidentialite.html","modeles":[{"id":"accuse_reception","declencheur":"Demande reçue par le configurateur","delai":"Immédiat","objet":"Demande {code} reçue : votre maquette arrive d'ici 48 h","texte":"Bonjour {prenom},\n\nMerci ! Nous avons bien reçu le projet de {entreprise}.\n\nVotre code : {code}\nPoint de départ : {depart}\nTotal estimé : {total_avant_taxes} avant taxes (prix de lancement, vous économisez {economie})\n\nLa suite :\n1. On prépare votre maquette gratuite, à vos couleurs.\n2. Vous la recevez d'ici 48 h avec une soumission écrite.\n3. Si elle vous plaît, vous payez le dépôt de 50 % et la production commence.\n\nUne précision à ajouter ? Répondez simplement à ce courriel.\n\nL'équipe LMS Digital"},{"id":"maquette_prete","declencheur":"Maquette publiée","delai":"48 h maximum après la demande","objet":"Votre maquette {entreprise} est prête","texte":"Bonjour {prenom},\n\nVotre maquette est prête. Regardez-la sur ordinateur et sur cellulaire :\n{lien_maquette}\n\nVotre soumission écrite : {lien_soumission}\nPrix de lancement : {total_avant_taxes} avant taxes, valide jusqu'au {date_validite}.\n\nElle vous plaît ? Payez le dépôt de 50 % ({montant_depot} taxes incluses) et on commence :\n{lien_paiement_depot}\n\nVous voulez changer quelque chose avant ? Répondez à ce courriel avec vos commentaires.\n\nL'équipe LMS Digital"},{"id":"relance_maquette","declencheur":"Maquette sans réponse","delai":"3 jours après « maquette_prete », une seule fois","objet":"Votre maquette vous attend toujours","texte":"Bonjour {prenom},\n\nPetit rappel : la maquette de {entreprise} est prête depuis quelques jours.\n{lien_maquette}\n\nLe prix de lancement de {total_avant_taxes} reste garanti jusqu'au {date_validite}.\n\nSi le projet n'est plus d'actualité, aucun problème : on ne vous relancera plus.\n\nL'équipe LMS Digital"},{"id":"recu_depot","declencheur":"Paiement du dépôt confirmé","delai":"Immédiat","objet":"Reçu : dépôt de {montant_paye} pour {entreprise}","texte":"Bonjour {prenom},\n\nMerci, votre dépôt est reçu. La production de votre site commence aujourd'hui.\n\nReçu n° {numero_recu}\nMontant avant taxes : {montant_avant_taxes}\nTPS (n° {numero_tps}) : {tps}\nTVQ (n° {numero_tvq}) : {tvq}\nTotal payé : {montant_paye}\n\nPour respecter le délai de {delai}, envoyez-nous dès que possible :\n- vos textes (ou dites-nous si on les rédige),\n- vos photos et votre logo,\n- les accès dont on a besoin, s'il y a lieu.\n\nVotre site sera prêt vers le {date_livraison_prevue}.\n\nL'équipe LMS Digital"},{"id":"site_pret","declencheur":"Site terminé, avant mise en ligne","delai":"À la fin de la production","objet":"Votre site est prêt : dernière étape avant la mise en ligne","texte":"Bonjour {prenom},\n\nVotre site est terminé. Faites un dernier tour :\n{lien_apercu}\n\nTout est beau ? Payez le solde ({montant_solde} taxes incluses) et on le met en ligne à {domaine} :\n{lien_paiement_solde}\n\nIl reste une correction ? Répondez à ce courriel avec la liste. Il vous reste {rondes_restantes} ronde(s) de corrections incluse(s).\n\nL'équipe LMS Digital"},{"id":"site_en_ligne","declencheur":"Mise en ligne terminée","delai":"Immédiat","objet":"{domaine} est en ligne !","texte":"Bonjour {prenom},\n\nC'est fait : votre site est en ligne à https://{domaine}\n\nCe qui est en place :\n- Domaine à votre nom et cadenas HTTPS\n- {resume_mise_en_ligne}\n- Abonnements : {abonnements}\n\nGarantie : pendant 30 jours, on corrige sans frais tout défaut (lien brisé, formulaire, affichage).\n\nUn petit service ? Si vous êtes satisfait, un avis Google nous aide beaucoup :\n{lien_avis_google}\n\nMerci de nous avoir fait confiance,\nL'équipe LMS Digital"},{"id":"kit_marque_livre","declencheur":"Achat du Kit de marque payé","delai":"Immédiat (au plus 24 h)","objet":"Vos fichiers de marque {nom_marque} sont prêts","texte":"Bonjour {prenom},\n\nMerci pour votre achat ! Voici votre Kit de marque, sans filigrane :\n{lien_telechargement}\n(Le lien est valide 30 jours. Gardez une copie des fichiers.)\n\nDans le dossier :\n- Logo en SVG, PNG et PDF, versions claire et foncée\n- Icône pour Facebook, Instagram et favicon\n- Fiche couleurs et polices\n\nReçu n° {numero_recu} · Total payé : {montant_paye} (TPS {tps}, TVQ {tvq})\n\nBesoin d'un site assorti ? Vos couleurs et votre logo sont déjà prêts : {lien_configurateur}\n\nL'équipe LMS Digital"},{"id":"rappel_renouvellement","declencheur":"Renouvellement annuel à venir (domaine ou abonnement annuel)","delai":"30 jours avant","objet":"Renouvellement de {element} le {date_renouvellement}","texte":"Bonjour {prenom},\n\n{element} se renouvelle automatiquement le {date_renouvellement}, au montant de {montant} avant taxes.\n\nRien à faire si tout vous convient. Pour modifier ou annuler, répondez à ce courriel avant cette date.\n\nL'équipe LMS Digital"},{"id":"echec_paiement","declencheur":"Paiement d'abonnement refusé","delai":"Immédiat, puis 3 et 7 jours après","objet":"Paiement refusé pour {element}","texte":"Bonjour {prenom},\n\nLe paiement de {montant} pour {element} n'est pas passé. Votre site reste en ligne pour l'instant.\n\nMettez votre carte à jour ici :\n{lien_mise_a_jour_paiement}\n\nUne question ? Répondez à ce courriel ou appelez-nous au 819 921-2085.\n\nL'équipe LMS Digital"}]};

const STATUTS = ["nouvelle", "maquette", "soumission", "client", "fermee"];
const MAX_OCTETS = 64 * 1024;
const LIMITE_PAR_IP = 5;          // demandes par tranche de 10 minutes
const RETENTION_JOURS = 365;

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra } });

function origines(env) {
  return String(env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
}
function cors(req, env) {
  const o = req.headers.get("Origin") || "";
  if (!origines(env).includes(o)) return null;
  return { "Access-Control-Allow-Origin": o, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", "Vary": "Origin" };
}

const texte = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const estCourriel = s => /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(s);

export function valider(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return { erreur: "Format invalide." };
  const out = {
    entreprise: texte(d.entreprise, 160),
    nom: texte(d.nom, 120),
    contact: texte(d.contact, 160),
    metier: texte(d.metier, 200),
    message: texte(d.message, 2000),
    options: texte(d.options, 1000),
    piege: texte(d.site_web, 200)
  };
  if (!out.entreprise || !out.nom || !out.contact) return { erreur: "Entreprise, nom et coordonnées sont obligatoires." };
  const p = d.projet && typeof d.projet === "object" && !Array.isArray(d.projet) ? d.projet : {};
  const ref = typeof p.ref === "string" && /^LMS-\d{6}-[A-Z0-9]{4}$/.test(p.ref) ? p.ref : null;
  const tot = p.totaux && typeof p.totaux === "object" ? p.totaux : {};
  const n = x => (typeof x === "number" && isFinite(x) && x >= 0 && x < 1e6 ? Math.round(x * 100) / 100 : null);
  out.projet = p;
  out.ref = ref;
  out.region = p.region === "ON" ? "ON" : "QC";
  out.total = n(tot.avant_taxes);
  out.economie = n(tot.economie);
  out.mensuel = n(tot.mensuel);
  return { demande: out };
}

async function hacher(texteBrut, sel) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(sel || "") + "|" + texteBrut));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

function nouvelleRef() {
  const d = new Date().toISOString().slice(2, 10).replace(/-/g, "");
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const r = crypto.getRandomValues(new Uint8Array(4));
  return "LMS-" + d + "-" + [...r].map(x => a[x % a.length]).join("");
}

const argent = v => (v == null ? "—" : new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" }).format(v));
function remplir(modele, vars) {
  return modele.replace(/\{([a-z_]+)\}/g, (m, k) => (k in vars && vars[k] != null && vars[k] !== "" ? String(vars[k]) : m));
}

async function envoyerCourriel(env, { a, nom, objet, corps }) {
  if (!env.ZEPTO_TOKEN) return { saute: true };
  const r = await fetch(env.ZEPTO_API || "https://api.zeptomail.com/v1.1/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json", "Authorization": env.ZEPTO_TOKEN },
    body: JSON.stringify({
      from: { address: courriels.expediteur.adresse, name: courriels.expediteur.nom },
      reply_to: [{ address: courriels.expediteur.repondre_a, name: courriels.expediteur.nom }],
      to: [{ email_address: { address: a, name: nom || a } }],
      subject: objet,
      textbody: corps
    })
  });
  return { ok: r.ok, status: r.status };
}

async function notifier(env, d) {
  const mod = id => courriels.modeles.find(m => m.id === id);
  const vars = {
    prenom: d.nom.split(/\s+/)[0], entreprise: d.entreprise, code: d.ref, depart: d.metier || "—",
    total_avant_taxes: argent(d.total), economie: argent(d.economie)
  };
  const pied = "\n\n" + remplir(courriels.pied, vars);
  const taches = [];
  if (estCourriel(d.contact)) {
    const m = mod("accuse_reception");
    taches.push(envoyerCourriel(env, { a: d.contact, nom: d.nom, objet: remplir(m.objet, vars), corps: remplir(m.texte, vars) + pied }));
  }
  const interne = [
    `Nouvelle demande ${d.ref}`, "",
    `Entreprise : ${d.entreprise}`, `Nom : ${d.nom}`, `Contact : ${d.contact}`, `Région : ${d.region}`,
    `Point de départ : ${d.metier || "—"}`, `Options : ${d.options || "—"}`,
    `Total avant taxes : ${argent(d.total)} · mensuel ${argent(d.mensuel)}`, "",
    `Message : ${d.message || "—"}`
  ].join("\n");
  taches.push(envoyerCourriel(env, { a: env.NOTIFIER || courriels.expediteur.adresse, nom: "LMS Digital", objet: `Nouvelle demande ${d.ref} · ${d.entreprise}`, corps: interne }));
  return Promise.allSettled(taches);
}

async function recevoir(req, env, ctx) {
  const h = cors(req, env);
  if (!h) return json({ ok: false, erreur: "Origine non autorisée." }, 403);
  if (!(req.headers.get("Content-Type") || "").includes("application/json")) return json({ ok: false, erreur: "JSON attendu." }, 415, h);
  const brut = await req.text();
  if (brut.length > MAX_OCTETS) return json({ ok: false, erreur: "Demande trop volumineuse." }, 413, h);
  let d; try { d = JSON.parse(brut); } catch { return json({ ok: false, erreur: "JSON invalide." }, 400, h); }
  const { demande, erreur } = valider(d);
  if (erreur) return json({ ok: false, erreur }, 400, h);
  const ref = demande.ref || nouvelleRef();
  if (demande.piege) return json({ ok: true, ref }, 200, h);       // robot : on fait semblant

  const ip = req.headers.get("CF-Connecting-IP") || "inconnue";
  const ipHash = await hacher(ip, env.SEL_IP);
  const depuis = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM demandes WHERE ip_hash = ?1 AND recu > ?2").bind(ipHash, depuis).first();
  if (n >= LIMITE_PAR_IP) return json({ ok: false, erreur: "Trop de demandes. Réessayez dans quelques minutes." }, 429, h);

  const recu = new Date().toISOString();
  const res = await env.DB.prepare(
    "INSERT OR IGNORE INTO demandes (id, recu, statut, entreprise, nom, contact, region, total, mensuel, donnees, ip_hash) VALUES (?1, ?2, 'nouvelle', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)"
  ).bind(ref, recu, demande.entreprise, demande.nom, demande.contact, demande.region, demande.total, demande.mensuel,
    JSON.stringify({ ...demande.projet, metier: demande.metier, message: demande.message, options: demande.options }), ipHash).run();
  if (res.meta && res.meta.changes === 0) return json({ ok: true, ref, doublon: true }, 200, h);

  ctx.waitUntil(notifier(env, { ...demande, ref }).catch(() => {}));
  return json({ ok: true, ref }, 201, h);
}

/* ------------------------------------------------------------------ administration */
async function autorise(req, env) {
  const a = req.headers.get("Authorization") || "";
  const cle = a.startsWith("Bearer ") ? a.slice(7) : "";
  if (!env.ADMIN_KEY || !cle || cle.length !== env.ADMIN_KEY.length) return false;
  const [x, y] = await Promise.all([hacher(cle, "admin"), hacher(env.ADMIN_KEY, "admin")]);
  return x === y;
}
async function liste(req, env) {
  if (!(await autorise(req, env))) return json({ ok: false, erreur: "Clé invalide." }, 401);
  const { results } = await env.DB.prepare("SELECT id, recu, statut, entreprise, nom, contact, region, total, mensuel, donnees FROM demandes ORDER BY recu DESC LIMIT 500").all();
  return json({ ok: true, demandes: results.map(r => ({ ...r, donnees: JSON.parse(r.donnees || "{}") })) });
}
async function statut(req, env) {
  if (!(await autorise(req, env))) return json({ ok: false, erreur: "Clé invalide." }, 401);
  let b; try { b = await req.json(); } catch { return json({ ok: false, erreur: "JSON invalide." }, 400); }
  if (!b || typeof b.id !== "string" || !STATUTS.includes(b.statut)) return json({ ok: false, erreur: "Statut invalide." }, 400);
  await env.DB.prepare("UPDATE demandes SET statut = ?1 WHERE id = ?2").bind(b.statut, b.id).run();
  return json({ ok: true });
}
const PAGE_ADMIN = `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Demandes · LMS Digital</title>
<style>body{margin:0;font:15px/1.5 system-ui,sans-serif;background:#F4F1EA;color:#121417}main{max-width:1100px;margin:0 auto;padding:24px}h1{font-size:26px;margin:0 0 16px}form{display:flex;gap:8px;margin-bottom:16px}input{flex:1;max-width:360px;height:40px;padding:0 10px;border:1px solid #DAD4C8;border-radius:8px;font-size:16px}button{height:40px;padding:0 14px;border:0;border-radius:8px;background:#121417;color:#fff;font-weight:600}.c{background:#fff;border:1px solid #DAD4C8;border-radius:12px;padding:14px;margin-bottom:10px}.c b{font-size:16px}.m{color:#5A5F67;font-size:13px}select{height:34px;border-radius:8px;border:1px solid #DAD4C8}pre{white-space:pre-wrap;font-size:12px;background:#F4F1EA;padding:8px;border-radius:8px;max-height:220px;overflow:auto}</style></head>
<body><main><h1>Demandes reçues</h1><form id="f"><input id="k" type="password" placeholder="Clé d'administration" autocomplete="current-password"><button>Afficher</button></form><div id="l"></div></main>
<script>
const S=["nouvelle","maquette","soumission","client","fermee"],e=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let K=sessionStorage.getItem("k")||"";k.value=K;
async function charger(){const r=await fetch("/admin/demandes",{headers:{Authorization:"Bearer "+K}});const j=await r.json();if(!j.ok){l.textContent=j.erreur;return}
l.innerHTML=j.demandes.map(d=>'<div class="c"><b>'+e(d.entreprise)+'</b> · '+e(d.nom)+' · '+e(d.contact)+'<div class="m">'+e(d.id)+' · '+e(new Date(d.recu).toLocaleString("fr-CA"))+' · '+e(d.region)+' · '+(d.total!=null?e(d.total.toFixed(2))+' $ avant taxes':'')+(d.mensuel?' · '+e(d.mensuel)+' $/mois':'')+'</div><p>Statut : <select data-id="'+e(d.id)+'">'+S.map(s=>'<option'+(s===d.statut?' selected':'')+'>'+s+'</option>').join("")+'</select></p><details><summary>Détails</summary><pre>'+e(JSON.stringify(d.donnees,null,2))+'</pre></details></div>').join("")||"Aucune demande pour l'instant."}
f.onsubmit=ev=>{ev.preventDefault();K=k.value;sessionStorage.setItem("k",K);charger()};
l.onchange=async ev=>{const s=ev.target.closest("select");if(!s)return;await fetch("/admin/statut",{method:"POST",headers:{Authorization:"Bearer "+K,"Content-Type":"application/json"},body:JSON.stringify({id:s.dataset.id,statut:s.value})})};
if(K)charger();
</script></body></html>`;

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS" && url.pathname === "/demande") {
      const h = cors(req, env);
      return h ? new Response(null, { status: 204, headers: h }) : new Response(null, { status: 403 });
    }
    if (req.method === "POST" && url.pathname === "/demande") return recevoir(req, env, ctx);
    if (req.method === "GET" && url.pathname === "/admin") return new Response(PAGE_ADMIN, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" } });
    if (req.method === "GET" && url.pathname === "/admin/demandes") return liste(req, env);
    if (req.method === "POST" && url.pathname === "/admin/statut") return statut(req, env);
    if (req.method === "GET" && url.pathname === "/sante") return json({ ok: true });
    return json({ ok: false, erreur: "Introuvable." }, 404);
  },
  async scheduled(evt, env) {
    const limite = new Date(Date.now() - RETENTION_JOURS * 864e5).toISOString();
    await env.DB.prepare("DELETE FROM demandes WHERE recu < ?1 AND statut IN ('nouvelle', 'maquette', 'soumission', 'fermee')").bind(limite).run();
  }
};
