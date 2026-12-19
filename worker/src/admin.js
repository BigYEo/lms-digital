/**
 * Page privée https://api.lmsdigital.ca/admin : demandes du site, factures et paiements Stripe.
 * Même apparence que le Centre de commande. Aucune donnée dans la page : tout arrive par /admin/demandes,
 * avec la clé ADMIN_KEY (gardée sur l'appareil seulement si on coche « Se souvenir »).
 * Écrit en String.raw : ni accent grave ni « dollar-accolade » dans ce texte.
 */
export const URL_CENTRE = "https://claude.ai/artifact/WydCzFEwZm4Qv9ZsxYy79g";

const BRUT = String.raw`<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Demandes du site · LMS Digital</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
:root{color-scheme:light dark;--champ:light-dark(#8A857B,#7A828F);--bg:light-dark(#F7F7F5,#0F0F11);--side:light-dark(#F0EFEC,#151517);--card:light-dark(#FFFFFF,#1B1B1E);--hov:light-dark(#F3F2EF,#232327);--ink:light-dark(#18181B,#EDEDEF);--mut:light-dark(#6B6B73,#9C9CA5);--line:light-dark(#E6E4DF,#2A2A2F);--ac:#FF5B23;--acd:light-dark(#C2410C,#FF7A4D);--acs:light-dark(#FFF1EB,#2A1A14);--p1:#E5484D;--p3:#3E63DD;--ok:light-dark(#18794E,#3DD68C);--oks:light-dark(#E9F6EF,#132A1F);--warn:light-dark(#AD5700,#FFB224);--sh:0 1px 2px rgba(0,0,0,.05),0 6px 24px -10px rgba(0,0,0,.18)}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 Inter,system-ui,sans-serif;overflow-x:clip}
a{color:var(--acd)}button,input,select{font:inherit;color:inherit}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
header{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:14px clamp(16px,4vw,32px);border-bottom:1px solid var(--line);background:var(--side)}
.logo{display:flex;align-items:center;gap:10px;font-weight:700;text-decoration:none;color:var(--ink)}.logo i{width:26px;height:26px;border-radius:7px;background:var(--ac);display:inline-block}
.btn{display:inline-flex;align-items:center;gap:6px;min-height:38px;padding:0 14px;border-radius:9px;border:1px solid var(--line);background:var(--card);color:var(--ink);font-weight:600;font-size:14px;text-decoration:none;cursor:pointer}
.btn:hover{background:var(--hov)}.btn.pri{background:var(--ink);color:var(--bg);border-color:var(--ink)}.btn:disabled{opacity:.45;cursor:default}
.btn:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,a:focus-visible,summary:focus-visible{outline:2px solid var(--acd);outline-offset:2px}
/* accessibilité : limites des champs à 3:1 (--champ, comme le site), texte indicatif à 4,5:1 */
input:not([type=checkbox]):not([type=radio]):not([type=color]),select,textarea{border-color:var(--champ)!important}::placeholder{color:var(--mut);opacity:1}
main{max-width:1180px;margin:0 auto;padding:24px clamp(16px,4vw,32px) 60px}
h1{font-size:30px;line-height:1.1;margin:0 0 4px;letter-spacing:-.01em}.sub{color:var(--mut);margin:0 0 20px}
</style></head><body>
<header><a class="logo" href="__URL_CENTRE__"><i></i>LMS Digital</a><div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn" id="retour" href="#">← Centre de commande</a><button class="btn" id="out" hidden>Se déconnecter</button></div></header>
<main>
<style>
#login{max-width:440px;margin:8vh auto;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:24px;box-shadow:var(--sh)}
#login h1{font-size:24px}#login label{display:block;font-weight:600;margin:14px 0 6px}#login input[type=password]{width:100%;height:44px;padding:0 12px;border:1px solid var(--line);border-radius:9px;background:var(--bg);font-size:16px}
#login .mem{display:flex;align-items:center;gap:8px;font-weight:400;color:var(--mut)}#err{color:var(--p1);min-height:1.4em;margin:8px 0 0}
</style>
<form id="login"><h1>Demandes du site</h1><p class="sub">Entre ta clé d'administration (ADMIN_KEY) pour voir les demandes, facturer et suivre les paiements.</p>
<label for="k">Clé d'administration</label><input id="k" type="password" autocomplete="current-password" required>
<label class="mem"><input id="mem" type="checkbox" checked> Se souvenir sur cet appareil</label>
<p id="err"></p><button class="btn pri" style="width:100%;justify-content:center;height:44px">Ouvrir</button></form>

<div id="app" hidden>
<style>
.kpi{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:18px}
.kpi div{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}.kpi b{display:block;font-size:24px;letter-spacing:-.01em}.kpi span{color:var(--mut);font-size:13px}
.kpi .hl{background:var(--acs);border-color:transparent}.kpi .hl b{color:var(--acd)}
.bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:14px}
.chip{min-height:36px;padding:0 12px;border-radius:99px;border:1px solid var(--line);background:var(--card);cursor:pointer;font-size:14px;font-weight:500}.chip.on{background:var(--ink);color:var(--bg);border-color:var(--ink)}.chip small{opacity:.7;margin-left:4px}
#q{flex:1;min-width:180px;max-width:320px;height:38px;padding:0 12px;border:1px solid var(--line);border-radius:9px;background:var(--card);font-size:16px}
#z{font-size:13px;color:var(--mut);margin:0 0 16px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}#z i{width:8px;height:8px;border-radius:50%;display:inline-block;background:var(--mut)}#z i.ok{background:var(--ok)}#z i.w{background:var(--warn)}
</style>
<h1>Demandes du site</h1><p class="sub" id="maj">Chargement…</p>
<div class="kpi" id="kpi"></div>
<p id="z"></p>
<section id="sv" hidden>
<style>
#sv{margin:0 0 20px}#sv h2{font-size:18px;margin:0 0 2px}#sv .sub{margin:0 0 10px;font-size:13px}
.svr{display:flex;justify-content:space-between;gap:8px 14px;align-items:center;flex-wrap:wrap;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 14px;margin-bottom:8px;font-size:14px}
.svr b{font-size:15px}.svr .mut{font-size:13px}.svr .a{margin:0}.svr input[type=date]{height:34px;border:1px solid var(--line);border-radius:8px;background:var(--bg);padding:0 8px;font-size:14px}.svr .w{margin:2px 0 0}
</style>
<h2>Sites surveillés</h2><p class="sub" id="svm"></p><div id="svl"></div></section>
<div class="bar"><div id="chips" style="display:flex;gap:6px;flex-wrap:wrap"></div><input id="q" type="search" placeholder="Chercher une entreprise, un nom, un code…" aria-label="Chercher"></div>
<style>
.c{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;margin-bottom:12px;box-shadow:var(--sh)}
.top{display:flex;justify-content:space-between;gap:10px;align-items:flex-start;flex-wrap:wrap}.top b{font-size:17px}.amt{font-weight:700;font-size:17px;white-space:nowrap}.amt small{display:block;font-weight:500;font-size:12px;color:var(--mut);text-align:right}
.st{display:inline-block;margin-left:8px;padding:1px 9px;border-radius:99px;font-size:12px;font-weight:600;background:var(--hov);vertical-align:2px}.st.nouvelle,.st.etude{background:var(--acs);color:var(--acd)}.st.client{background:var(--oks);color:var(--ok)}
.m{color:var(--mut);font-size:13px;margin:4px 0 10px;overflow-wrap:anywhere}
.li{list-style:none;margin:0 0 10px;padding:10px 12px;border-radius:10px;background:var(--bg);font-size:14px}.li li{display:flex;justify-content:space-between;gap:10px;padding:2px 0}.li li.t{border-top:1px solid var(--line);margin-top:4px;padding-top:6px;font-weight:600}.li li span:last-child{white-space:nowrap}
.f{font-size:13.5px;margin:4px 0;display:flex;gap:8px;align-items:center;flex-wrap:wrap}.p{display:inline-block;padding:1px 8px;border-radius:99px;font-size:12px;font-weight:600;background:var(--hov)}
.p.paid,.p.active{background:var(--oks);color:var(--ok)}.p.open,.p.draft{background:var(--acs);color:var(--acd)}.p.echec,.p.void,.p.uncollectible,.p.past_due,.p.canceled{background:light-dark(#FDECEC,#2A1517);color:var(--p1)}
.a{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px}.a select{height:38px;border-radius:9px;border:1px solid var(--line);background:var(--card);padding:0 8px;font-size:15px}
.w{color:light-dark(#B4232A,#FF6369);font-size:13.5px;margin:6px 0}details{margin-top:10px;font-size:13.5px}summary{cursor:pointer;color:var(--mut)}pre{white-space:pre-wrap;font-size:12px;background:var(--bg);padding:10px;border-radius:8px;max-height:260px;overflow:auto}
.aj summary{color:var(--ink);font-weight:500}.ajl{display:flex;gap:6px;margin:6px 0;flex-wrap:wrap}.ajl input{height:40px;border:1px solid var(--line);border-radius:8px;background:var(--bg);padding:0 10px;font-size:16px}.ajn{flex:1;min-width:180px}.ajm{width:130px}.small{font-size:12.5px}.mut{color:var(--mut)}
.lien{background:none;border:0;color:var(--acd);text-decoration:underline;cursor:pointer;padding:0;font:inherit}.btn.so{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.vide{text-align:center;color:var(--mut);padding:40px 10px;background:var(--card);border:1px dashed var(--line);border-radius:14px}
#toast{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);background:var(--ink);color:var(--bg);padding:10px 16px;border-radius:10px;font-size:14px;max-width:min(560px,92vw);box-shadow:var(--sh);visibility:hidden}#toast.on{visibility:visible}
</style>
<div id="l"></div>
<!-- Rendez-vous en ligne (rdv.js) -->
<section id="rv" hidden style="margin-top:34px">
<style>#rv h2{font-size:22px;margin:0 0 4px}#rv textarea{width:100%;font:12.5px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;border:1px solid var(--line);border-radius:8px;background:var(--bg);padding:10px;margin-top:8px}#rv .li li{align-items:center}#rv .a select{max-width:100%}</style>
<h2>Rendez-vous</h2><p class="sub" id="rv-maj">Chargement…</p><div id="rv-l"></div>
</section>
<!-- Demandes de modifications (modif.js) -->
<section id="mo" hidden style="margin-top:34px">
<style>#mo h2{font-size:22px;margin:0 0 4px}#mo .mo-d{border-top:1px solid var(--line);padding:10px 0}#mo .mo-t{white-space:pre-wrap;overflow-wrap:anywhere;margin:4px 0;font-size:14px}#mo .mo-s{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:6px}#mo .mo-s select,#mo .mo-s input{height:36px;border:1px solid var(--line);border-radius:8px;background:var(--bg);padding:0 8px;font-size:14px}#mo .mo-s input[type=number]{width:90px}#mo .mo-n{flex:1;min-width:200px}#mo .a select{max-width:100%}</style>
<h2>Demandes de modifications</h2><p class="sub" id="mo-maj">Chargement…</p><div id="mo-l"></div>
</section>
<!-- Assistant de clavardage IA (chat.js) -->
<section id="ia" hidden style="margin-top:34px">
<style>#ia h2{font-size:22px;margin:0 0 4px}#ia textarea{width:100%;font:12.5px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;border:1px solid var(--line);border-radius:8px;background:var(--bg);padding:10px;margin-top:8px}#ia code{font-size:12px;overflow-wrap:anywhere}#ia .a select{max-width:100%}</style>
<h2>Assistant IA</h2><p class="sub" id="ia-maj">Chargement…</p><div id="ia-l"></div>
</section>
<!-- Portail client (portail.js) -->
<section id="pc" hidden style="margin-top:34px">
<style>#pc h2{font-size:22px;margin:0 0 4px}#pc .pcl{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px}#pc .pcl input[type=text]{height:38px;border:1px solid var(--line);border-radius:8px;background:var(--bg);padding:0 10px;font-size:16px;min-width:200px;flex:1;max-width:320px}#pc .pcl input[type=color]{width:46px;height:38px;border:1px solid var(--line);border-radius:8px;background:var(--bg);padding:2px}</style>
<h2>Portail client</h2><p class="sub" id="pc-maj">Chargement…</p><div id="pc-l"></div>
</section>
<!-- Accès aux comptes des clients (acces.js) -->
<section id="acc" hidden style="margin-top:34px">
<style>#acc h2{font-size:22px;margin:0 0 4px}#acc .accr{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:0 0 14px}#acc .accr input{height:38px;border:1px solid var(--line);border-radius:8px;background:var(--bg);padding:0 10px;font-size:16px;min-width:220px;flex:1;max-width:320px}#acc .acct{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:6px 0;font-size:14px}</style>
<h2>Accès aux comptes</h2><p class="sub" id="acc-maj">Chargement…</p>
<div class="accr" data-tiers><input id="acc-g" type="email" autocomplete="off" placeholder="Courriel du compte Google de LMS" aria-label="Courriel du compte Google de LMS (gestionnaire des fiches)"><input id="acc-m" type="text" inputmode="numeric" placeholder="ID du portefeuille Meta Business de LMS" aria-label="ID du portefeuille Meta Business de LMS"><button class="btn" id="acc-sauver">Enregistrer les réglages</button></div>
<div id="acc-l"></div>
</section>
<!-- Boutiques en ligne (boutique.js) -->
<section id="bq" hidden style="margin-top:34px">
<style>#bq h2{font-size:22px;margin:0 0 4px}#bq textarea{width:100%;font:12.5px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;border:1px solid var(--line);border-radius:8px;background:var(--bg);padding:10px;margin-top:8px}#bq code{font-size:12px;overflow-wrap:anywhere}#bq .bq-o{margin:10px 0 4px;font-size:13.5px}#bq .li li{align-items:center}</style>
<h2>Boutiques</h2><p class="sub" id="bq-maj">Chargement…</p><div id="bq-l"></div>
</section>
<!-- Échéances des domaines (domaines.js) et retours de la production (retours.js) -->
<section id="rt" hidden style="margin-top:34px">
<style>#rt h2{font-size:22px;margin:0 0 4px}#rt .tw{overflow-x:auto;margin-bottom:8px}#rt table{width:100%;border-collapse:collapse;font-size:13.5px;background:var(--card);border:1px solid var(--line);border-radius:12px}#rt td,#rt th{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}#rt th{font-weight:600;color:var(--mut);font-size:12.5px}#rt select{height:32px;border:1px solid var(--line);border-radius:8px;background:var(--bg);font-size:13px}#rt .det{overflow-wrap:anywhere;max-width:420px}</style>
<h2>Domaines</h2><p class="sub" id="dm-maj">Chargement…</p><div class="tw" id="dm-l"></div>
<h2 style="margin-top:28px">Retours de la production</h2><p class="sub" id="rt-maj">Chargement…</p><div class="a" style="margin:0 0 10px"><button class="btn" id="rt-go">Traiter un passage maintenant</button></div><div class="tw" id="rt-l"></div><div class="tw" id="rt-t"></div>
</section>
<!-- Conservation et destruction des renseignements (conservation.js, Loi 25) -->
<section id="cs" hidden style="margin-top:34px">
<style>#cs h2{font-size:22px;margin:0 0 4px}#cs .cs-b{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin:0 0 12px}#cs .cs-b h3{font-size:15px;margin:0 0 6px}#cs ul{margin:4px 0 0;padding-left:20px}#cs li{margin:2px 0}#cs code{font-size:12.5px;overflow-wrap:anywhere}</style>
<h2>Conservation des renseignements (Loi 25)</h2><p class="sub" id="cs-maj">Chargement…</p><div class="a" style="margin:0 0 10px"><button class="btn" id="cs-go">Faire un passage maintenant</button></div><div id="cs-l"></div>
<!-- Accès, portabilité et destruction sur demande (vieprivee.js) -->
<div class="cs-b" id="vp"><h3>Demande d'une personne : copie ou destruction</h3><p class="m" style="margin:0 0 6px">Exporter : tout ce que le serveur garde sur une demande, en JSON (accès, portabilité ; à relire avant de le remettre). Détruire maintenant : la demande, son questionnaire, ses photos, son site et son dossier de production, tout de suite ; seules les factures restent (lois fiscales).</p>
<div class="a" style="margin:0"><input id="vp-id" placeholder="LMS-AAMMJJ-XXXX ou courriel" maxlength="160" autocomplete="off" spellcheck="false" aria-label="Code de la demande, ou courriel d'une personne (exportation seulement)" style="height:38px;border:1px solid var(--line);border-radius:8px;background:var(--bg);padding:0 10px;font-size:15px;width:240px"><button class="btn" id="vp-exp">Exporter (JSON)</button><button class="btn" id="vp-det">Détruire maintenant…</button></div></div>
</section>
</div>
<div id="toast" role="status"></div>
</main>
<script>
{
const S=["nouvelle","etude","maquette","soumission","client","fermee"],SN={nouvelle:"Nouvelle",etude:"À l'étude",maquette:"Maquette",soumission:"Soumission",client:"Client",fermee:"Fermée"};
const T={depot:"Dépôt 50 %",solde:"Solde",complet:"Paiement complet",abonnement:"Abonnement",mensuel:"Mensualité",autre:"Facture"};
const FS={open:"À payer",paid:"Payée",echec:"Paiement échoué",void:"Annulée",uncollectible:"Irrécouvrable",active:"Actif",canceled:"Annulé",past_due:"En retard",draft:"Brouillon",incomplete:"Incomplet"};
const e=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const $m=x=>Number(x||0).toLocaleString("fr-CA",{style:"currency",currency:"CAD"});
const el=id=>document.getElementById(id);
let K="",D=[],F="actives",Q="",STRIPE=false,SYNC=null,MAIL=false,PROD=null,MAILV=null,MAILQ=null,DESABO=null,FID=null;
try{K=localStorage.getItem("lms-admin")||sessionStorage.getItem("lms-admin")||""}catch(x){}
el("retour").href="__URL_CENTRE__";
function garder(k,m){try{localStorage.removeItem("lms-admin");sessionStorage.removeItem("lms-admin");(m?localStorage:sessionStorage).setItem("lms-admin",k)}catch(x){}}
function oublier(){try{localStorage.removeItem("lms-admin");sessionStorage.removeItem("lms-admin")}catch(x){}}
let tt=0;function toast(t){const b=el("toast");b.textContent=t;b.classList.add("on");clearTimeout(tt);tt=setTimeout(()=>b.classList.remove("on"),5000)}
async function api(u,b){const r=await fetch(u,{method:b?"POST":"GET",headers:Object.assign({Authorization:"Bearer "+K},b?{"Content-Type":"application/json"}:{}),body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(x){}j.status=r.status;return j}
function montrer(conn){el("login").hidden=conn;el("app").hidden=!conn;el("out").hidden=!conn}
async function charger(){const j=await api("/admin/demandes");if(j.status===401){oublier();K="";montrer(false);el("err").textContent=D.length?"Session expirée : entre ta clé de nouveau.":"Clé invalide.";return false}
if(!j.ok){toast(j.erreur||"Erreur de chargement.");return false}
D=j.demandes||[];STRIPE=!!j.stripe;SYNC=j.sync||null;MAIL=!!j.courriel;MAILV=j.courriel_verif||null;MAILQ=j.courriels||null;DESABO=j.desabonnements||null;FID=j.infolettre?{i:j.infolettre,f:j.fidelite||{}}:null;PROD=j.production||null;montrer(true);rendre();svCharger();return true}
const actif=f=>f.statut!=="void";
function stats(){const fs=D.flatMap(d=>d.factures||[]);const m=new Date();
const paye=fs.filter(f=>f.statut==="paid"&&f.type!=="abonnement").reduce((t,f)=>t+(+f.montant||0),0);
const ouvert=fs.filter(f=>(f.statut==="open"||f.statut==="echec")&&f.type!=="abonnement").reduce((t,f)=>t+(+f.montant||0),0);
const mens=fs.filter(f=>f.type==="abonnement"&&(f.statut==="active"||f.statut==="past_due")).reduce((t,f)=>t+(+f.montant||0),0);
const nv=D.filter(d=>d.statut==="nouvelle"||d.statut==="etude").length,cours=D.filter(d=>d.statut==="maquette"||d.statut==="soumission").length;
return [["hl",nv,"Nouvelles ou à l'étude"],["",cours,"En maquette ou soumission"],["",D.filter(d=>d.statut==="client").length,"Clients"],["",$m(ouvert),"Factures à payer"],["",$m(paye),"Encaissé (taxes incl.)"],["",$m(mens)+" /mois","Forfaits actifs (avant taxes)"]]}
function filtre(d){if(F==="actives"&&d.statut==="fermee")return false;if(F!=="actives"&&F!=="toutes"&&d.statut!==F)return false;if(!Q)return true;const h=(d.entreprise+" "+d.nom+" "+d.contact+" "+d.id).toLowerCase();return h.includes(Q)}
function carte(d){const fs=d.factures||[],a=t=>fs.some(f=>f.type===t&&actif(f)),c=d.calcul||{},site=c.site,ms=[...(c.annuels||[]),...(c.mensuels||[])];
const em=/@/.test(d.contact),ct=em?'<a href="mailto:'+e(d.contact)+'">'+e(d.contact)+'</a>':'<a href="tel:'+e(String(d.contact).replace(/[^\d+]/g,""))+'">'+e(d.contact)+'</a>';
const lignes=(c.lignes||[]).map(l=>'<li><span>'+e(l.nom)+'</span><span>'+e($m(l.montant))+'</span></li>').join("")+(c.lignes&&c.lignes.length?'<li class="t"><span>Total avant taxes</span><span>'+e($m(c.total))+'</span></li>':"")+ms.map(x=>'<li><span>'+e(x.nom)+'</span><span>'+e($m(x.montant))+' /mois</span></li>').join("");
const so=d.soumission,dt=x=>new Date(x).toLocaleDateString("fr-CA",{dateStyle:"long"});
const soTxt=so?'<p class="f"><span class="p '+(so.statut==="acceptee"?"paid":so.expiree?"void":"open")+'">'+(so.statut==="acceptee"?"Acceptée":so.expiree?"Expirée":"Envoyée")+'</span>Soumission en ligne · '+(so.statut==="acceptee"?"acceptée le "+e(dt(so.accepte_le)):"valide jusqu'au "+e(dt(so.expire)))+' · <a href="'+e(so.url)+'" target="_blank" rel="noopener">voir</a> · <button class="lien" data-copie="'+e(so.url)+'">copier le lien</button></p>':"";
const verrou=fs.some(f=>f.type!=="abonnement"&&f.type!=="mensuel"&&f.statut!=="void")||(so&&so.statut==="acceptee"),aj=d.ajustements||[];
const ajHtml=(c.lignes&&c.lignes.length)?'<details class="aj"'+(aj.length?' open':'')+'><summary>Ajuster le prix (option « dès », supplément ou rabais)'+(aj.length?' · '+aj.length+' ajustement'+(aj.length>1?'s':''):'')+'</summary>'+(verrou?'<p class="small mut">Prix verrouillé : la soumission est acceptée ou une facture existe.</p>':'<div data-aj>'+(aj.length?aj:[{nom:"",montant:""}]).map(x=>'<div class="ajl"><input class="ajn" placeholder="Ex. : Modèle 3D, deuxième objet" value="'+e(x.nom)+'" maxlength="120" aria-label="Description"><input class="ajm" type="number" step="0.01" placeholder="+ ou − $" value="'+e(x.montant)+'" aria-label="Montant avant taxes"><button class="lien" data-ajx>retirer</button></div>').join("")+'</div><div class="a"><button class="btn" data-ajplus>+ Ligne</button><button class="btn pri" data-ajok>Enregistrer</button></div><p class="small mut">Montant avant taxes, négatif pour un rabais. Repris dans la soumission en ligne et les factures.</p>')+'</details>':"";
const kitOk=p0=>p0&&p0.marque&&p0.marque.forfait==="kit"&&p0.marque.design,paye=fs.some(f=>(f.type==="depot"||f.type==="complet")&&f.statut==="paid");
const kitTxt=kitOk(d.donnees)&&so?'<p class="f"><span class="p '+(paye?"paid":"open")+'">'+(paye?"Prêt":"Après paiement")+'</span>Trousse de marque · <a href="'+e(so.url)+'/kit" target="_blank" rel="noopener">page de téléchargement</a> · <button class="lien" data-copie="'+e(so.url)+'/kit">copier le lien</button></p>':"";
const dp=d.depart,estSite=d.donnees&&d.donnees.depart&&d.donnees.depart!=="marque";
const depTxt=estSite&&so&&paye?'<p class="f"><span class="p '+(dp&&dp.soumis?"paid":"open")+'">'+(dp&&dp.soumis?"Reçu":dp?"Brouillon":"À remplir")+'</span>Questionnaire de démarrage'+(dp&&dp.soumis?' · '+e(new Date(dp.soumis).toLocaleDateString("fr-CA"))+' · '+(dp.photos||0)+' photo'+((dp.photos||0)>1?"s":""):"")+' · <a href="'+e(so.url)+'/depart" target="_blank" rel="noopener">ouvrir</a> · <button class="lien" data-copie="'+e(so.url)+'/depart">copier le lien</button></p>':"";
const mq=d.marque,jl=x=>new Date(String(x).length===10?x+"T12:00:00":x).toLocaleDateString("fr-CA",{dateStyle:"long"}),mqEt=mq&&mq.derniere?(mq.derniere.etape==="finale"?"Livrée":mq.derniere.etape==="propositions"?"Propositions":"Série "+mq.derniere.ronde):mq&&mq.questionnaire?"À produire":"Questionnaire";
const mqTxt=mq&&paye?'<p class="f"><span class="p '+(mq.derniere&&mq.derniere.etape==="finale"?"paid":"open")+'">'+e(mqEt)+'</span>'+e(mq.nom)+(mq.questionnaire?' · questionnaire reçu le '+e(jl(mq.questionnaire)):' · en attente du questionnaire'+(estSite?"":' · <a href="'+e(so?so.url+"/depart":"#")+'" target="_blank" rel="noopener">ouvrir</a>'))+(mq.echeance_propositions&&!mq.derniere?' · <b>propositions au plus tard le '+e(jl(mq.echeance_propositions))+'</b>':"")+(mq.derniere?' · livré le '+e(jl(mq.derniere.le)):"")+(mq.reponse?(mq.reponse.type==="approbation"?' · <b>approuvée le '+e(jl(mq.reponse.le))+(mq.reponse.echeance_finale?' : fichiers finaux au plus tard le '+e(jl(mq.reponse.echeance_finale)):"")+'</b>':' · <b>corrections reçues (série '+e(mq.reponse.serie)+(mq.reponse.comprise?"":", hors forfait : prix à proposer")+')</b>'):"")+'</p>':"";
const enl=d.en_ligne,enlTxt=enl?'<p class="f"><span class="p paid">En ligne</span>Site en ligne depuis le '+e(dt(enl.en_ligne_le))+(enl.url?' · <a href="'+e(enl.url)+'" target="_blank" rel="noopener">'+e(enl.domaine||enl.url)+'</a>':'')+(enl.domaine_expire_le?' · domaine jusqu\'au '+e(dt(enl.domaine_expire_le+"T12:00:00Z"))+'':'')+' · retour de la production</p>':"";
const b=[],et=d.etude||[];if(c.lignes&&c.lignes.length&&(!so||so.expiree))b.push(et.length&&!so?'<button class="btn so" data-soenv>Envoyer la soumission</button>':'<button class="btn so" data-so>'+(so?"Nouvelle soumission en ligne":"Créer la soumission en ligne")+'</button>');if(site){b.push('<button class="btn" data-f="depot" '+(a("depot")||!STRIPE?"disabled":"")+'>Facturer le dépôt (50 %)</button>');b.push('<button class="btn" data-f="solde" '+(a("solde")||!a("depot")||!STRIPE?"disabled":"")+'>Facturer le solde</button>')}else if(c.lignes&&c.lignes.length){b.push('<button class="btn" data-f="complet" '+(a("complet")||!STRIPE?"disabled":"")+'>Facturer la commande</button>')}
if(ms.length)b.push('<button class="btn" data-ab '+(a("abonnement")||!STRIPE?"disabled":"")+'>Démarrer les abonnements</button>');
const ajT=(c.lignes||[]).filter(l=>l.ajustement).reduce((t,l)=>t+l.montant,0),base=c.total!=null?Math.round((c.total-ajT)*100)/100:null;
const ecart=base!=null&&d.total!=null&&Math.abs(base-d.total)>.01?'<p class="w">Le site a affiché '+e($m(d.total))+', le catalogue donne '+e($m(base))+' avant taxes : la facture utilisera le prix du catalogue.</p>':"";
const p=d.donnees||{};
return '<article class="c" data-id="'+e(d.id)+'"><div class="top"><div><b>'+e(d.entreprise)+'</b><span class="st '+e(d.statut)+'">'+e(SN[d.statut]||d.statut)+'</span></div><div class="amt">'+(c.total!=null?e($m(c.total)):"—")+'<small>avant taxes'+(d.mensuel?" · "+e($m(d.mensuel))+" /mois":"")+'</small></div></div>'+
'<div class="m">'+e(d.nom)+' · '+ct+' · '+e(d.region==="ON"?"Ontario":"Québec")+' · reçue le '+e(new Date(d.recu).toLocaleString("fr-CA",{dateStyle:"long",timeStyle:"short"}))+' · '+e(d.id)+'</div>'+
(c.erreur?'<p class="w">'+e(c.erreur)+'</p>':"")+((d.etude||[]).length?'<p class="f"><span class="p '+(d.soumission?"paid":"open")+'">Sur mesure</span>À étudier : '+e(d.etude.join(", "))+(d.soumission?"":' · ajuste le prix au besoin, puis « Envoyer la soumission » (cadrage : clients/'+e(d.id)+'/etude.json)')+'</p>':"")+ecart+(lignes?'<ul class="li">'+lignes+'</ul>':"")+ajHtml+soTxt+kitTxt+depTxt+mqTxt+enlTxt+
fs.map(f=>'<p class="f"><span class="p '+e(f.statut)+'">'+e(FS[f.statut]||f.statut)+'</span>'+e(T[f.type]||f.type)+' · '+e($m(f.montant))+(f.type==="abonnement"?" /mois avant taxes":" taxes incl.")+(f.numero?' · '+e(f.numero):'')+(f.url?' · <a href="'+e(f.url)+'" target="_blank" rel="noopener">page de paiement</a>':'')+'</p>').join("")+
'<div class="a"><select data-st aria-label="Statut de la demande">'+S.map(s=>'<option value="'+s+'"'+(s===d.statut?' selected':'')+'>'+SN[s]+'</option>').join("")+'</select>'+b.join("")+'</div>'+
'<details><summary>Message et détails</summary>'+(p.metier?'<p><b>Point de départ :</b> '+e(p.metier)+'</p>':"")+(p.domaine?'<p><b>Domaine souhaité :</b> '+e(p.domaine)+'</p>':"")+(p.message?'<p><b>Message :</b> '+e(p.message)+'</p>':"")+'<pre>'+e(JSON.stringify(p,null,2))+'</pre></details></article>'}
function rendre(){const fs=D.flatMap(d=>d.factures||[]);
el("maj").textContent=D.length+" demande"+(D.length>1?"s":"")+" · mis à jour à "+new Date().toLocaleTimeString("fr-CA",{hour:"2-digit",minute:"2-digit"});
el("kpi").innerHTML=stats().map(([c,v,t])=>'<div class="'+c+'"><b>'+e(v)+'</b><span>'+e(t)+'</span></div>').join("");
const sy=!STRIPE?'<i class="w"></i>Stripe n\'est pas branché : ajoute STRIPE_KEY dans Cloudflare pour activer la facturation.':SYNC&&SYNC.a_jour?'<i class="ok"></i>Stripe branché · catalogue synchronisé':'<i class="w"></i>Stripe branché · synchronisation du catalogue en cours (automatique, aux 5 minutes)';
const ml=MAIL&&MAILV&&!MAILV.ok?' · <i class="w"></i>Courriels : échec de l\'envoi ('+e(String(MAILV.status||""))+' '+e(MAILV.detail||"")+'), nouvel essai automatique aux 6 h <button class="btn" id="ct" style="min-height:30px;padding:0 10px;font-size:13px">Réessayer</button>':MAIL?' · <i class="ok"></i>Courriels automatiques branchés <button class="btn" id="ct" style="min-height:30px;padding:0 10px;font-size:13px">Envoyer un courriel test</button>':' · <i class="w"></i>Courriels automatiques pas encore branchés : colle ZEPTO_TOKEN dans Cloudflare';
const pr=PROD?(PROD.branche?' · <i class="ok"></i>File de production branchée'+(PROD.en_attente?" ("+PROD.en_attente+" fichier"+(PROD.en_attente>1?"s":"")+" en attente)":""):(PROD.en_attente?' · <i class="w"></i>'+PROD.en_attente+' fichier'+(PROD.en_attente>1?"s":"")+' en attente : colle GITHUB_TOKEN pour la file de production':'')):"";
const cq=MAIL&&MAILQ?' · <i class="'+(MAILQ.aujourd_hui>=(MAILQ.seuils&&MAILQ.seuils.alerte||MAILQ.plafond)?"w":"ok")+'"></i>Courriels aujourd\'hui : '+e(String(MAILQ.aujourd_hui))+' sur '+e(String(MAILQ.plafond))+(MAILQ.attente?' · '+e(String(MAILQ.attente))+' en file (partent demain)':''):"";
const ds=DESABO&&DESABO.total?' · <i class="ok"></i>Désabonnements : '+e(String(DESABO.total))+' ('+DESABO.sites.map(x=>e(x.nom)+' '+e(String(x.n))).join(", ")+')':"";
const fm=FID?Object.values(FID.f.messages||{}).reduce((t,x)=>t+(x.envoye||0),0):0;
const nl=FID?' · <i class="'+(FID.i.fournisseur.branche?"ok":"w")+'"></i>Infolettre : '+e(String(FID.i.confirmes))+' inscrit'+(FID.i.confirmes>1?"s":"")+', '+e(String(FID.i.attente))+' en attente, '+e(String(FID.i.retires))+' retiré'+(FID.i.retires>1?"s":"")+(FID.i.fournisseur.branche?' · envoi par '+e(FID.i.fournisseur.nom):' · fournisseur d\'envoi non branché : rien ne part')+' · suivi des clients : '+e(String(fm))+' message'+(fm>1?"s":"")+' parti'+(fm>1?"s":""):"";
el("z").innerHTML=pr+sy+(STRIPE?' <button class="btn" id="sy" style="min-height:30px;padding:0 10px;font-size:13px">Synchroniser maintenant</button>':"")+ml+cq+ds+nl;
const n=s=>D.filter(d=>d.statut===s).length;
const CN={nouvelle:"Nouvelles",etude:"À l'étude",maquette:"Maquettes",soumission:"Soumissions",client:"Clients",fermee:"Fermées"};
el("chips").innerHTML=[["actives","En cours",D.filter(d=>d.statut!=="fermee").length]].concat(S.map(s=>[s,CN[s],n(s)])).concat([["toutes","Toutes",D.length]]).map(([k,t,c])=>'<button class="chip'+(F===k?" on":"")+'" data-ch="'+k+'">'+e(t)+'<small>'+c+'</small></button>').join("");
const v=D.filter(filtre);el("l").innerHTML=v.map(carte).join("")||'<div class="vide">'+(D.length?"Aucune demande dans ce filtre.":"Aucune demande pour l'instant. Elles arrivent ici dès qu'un client envoie le configurateur du site.")+'</div>'}
el("login").addEventListener("submit",async ev=>{ev.preventDefault();K=el("k").value.trim();el("err").textContent="";if(await charger()){garder(K,el("mem").checked);el("k").value=""}});
el("out").addEventListener("click",()=>{oublier();K="";D=[];montrer(false);el("err").textContent=""});
el("chips").addEventListener("click",ev=>{const c=ev.target.closest("[data-ch]");if(!c)return;F=c.dataset.ch;rendre()});
el("q").addEventListener("input",ev=>{Q=ev.target.value.trim().toLowerCase();rendre()});
el("l").addEventListener("change",async ev=>{const s=ev.target.closest("[data-st]");if(!s)return;const id=s.closest(".c").dataset.id;const j=await api("/admin/statut",{id,statut:s.value});if(!j.ok){toast(j.erreur||"Statut non enregistré.");return}const d=D.find(x=>x.id===id);if(d)d.statut=s.value;rendre();toast("Statut enregistré : "+SN[s.value]+".")});
let SALE=false;el("l").addEventListener("input",ev=>{if(ev.target.closest("[data-aj]"))SALE=true});
el("l").addEventListener("click",async ev=>{
const ap=ev.target.closest("[data-ajplus]");if(ap){const z=ap.closest(".aj").querySelector("[data-aj]");z.insertAdjacentHTML("beforeend",'<div class="ajl"><input class="ajn" placeholder="Description" maxlength="120" aria-label="Description"><input class="ajm" type="number" step="0.01" placeholder="+ ou − $" aria-label="Montant avant taxes"><button class="lien" data-ajx>retirer</button></div>');SALE=true;return}
const ax=ev.target.closest("[data-ajx]");if(ax){ax.closest(".ajl").remove();SALE=true;return}
const ao=ev.target.closest("[data-ajok]");if(ao){const id=ao.closest(".c").dataset.id;const lignes=[...ao.closest(".aj").querySelectorAll(".ajl")].map(r=>({nom:r.querySelector(".ajn").value.trim(),montant:parseFloat(String(r.querySelector(".ajm").value).replace(",","."))})).filter(x=>x.nom||!isNaN(x.montant));
if(lignes.some(x=>!x.nom||isNaN(x.montant)||!x.montant)){toast("Chaque ligne a besoin d'une description et d'un montant non nul.");return}
ao.disabled=true;const j=await api("/admin/ajustements",{id,lignes});ao.disabled=false;if(!j.ok){toast(j.erreur||"Erreur.");return}SALE=false;toast("Prix ajusté : nouveau total avant taxes "+$m(j.total)+".");charger();return}
const cp=ev.target.closest("[data-copie]");if(cp){try{await navigator.clipboard.writeText(cp.dataset.copie);toast("Lien copié : colle-le dans ton courriel ou ton texto au client.")}catch(x){prompt("Copie ce lien :",cp.dataset.copie)}return}
const se=ev.target.closest("[data-soenv]");if(se){const id=se.closest(".c").dataset.id;if(!confirm("Envoyer la soumission de "+id+" au client par courriel ? Vérifie d'abord le prix (Ajuster le prix)."))return;se.disabled=true;const j=await api("/admin/soumission",{id,envoyer:true});if(!j.ok){toast(j.erreur||"Erreur.");se.disabled=false;return}
if(j.envoye)toast("Soumission envoyée à "+j.a+" : il l'accepte en ligne et paie le dépôt.");else{try{await navigator.clipboard.writeText(j.url)}catch(x){}prompt((j.raison||"Courriel non envoyé")+". Soumission créée : copie ce lien pour le client.",j.url)}charger();return}
const sb=ev.target.closest("[data-so]");if(sb){sb.disabled=true;const id=sb.closest(".c").dataset.id;const j=await api("/admin/soumission",{id});if(!j.ok){toast(j.erreur||"Erreur.");sb.disabled=false;return}
try{await navigator.clipboard.writeText(j.url);toast("Soumission créée et lien copié : envoie-le au client. Il l'accepte en ligne et paie le dépôt.")}catch(x){prompt("Soumission créée. Copie ce lien pour le client :",j.url)}charger();return}
const bt=ev.target.closest("[data-f],[data-ab]");if(!bt)return;const id=bt.closest(".c").dataset.id,ab=bt.dataset.ab!==undefined;
const q=ab?"Démarrer les abonnements de "+id+" (forfait annuel, forfaits mensuels) ? Stripe enverra les factures au client, chaque année ou chaque mois.":"Créer et envoyer la facture « "+bt.textContent+" » pour "+id+" ? Stripe l'enverra au client par courriel.";if(!confirm(q))return;
bt.disabled=true;const j=ab?await api("/admin/abonner",{id}):await api("/admin/facturer",{id,type:bt.dataset.f});
if(!j.ok){toast(j.erreur||"Erreur.");bt.disabled=false;return}
if(j.facture&&!j.envoyee){try{await navigator.clipboard.writeText(j.facture.url)}catch(x){}alert("Facture créée. Le contact n'est pas un courriel : envoie ce lien au client par texto (copié si possible) :\n"+j.facture.url)}else toast(ab?"Forfaits mensuels démarrés.":"Facture envoyée au client par Stripe.");charger()});
document.addEventListener("click",async ev=>{if(ev.target.id!=="ct")return;const b=ev.target;b.disabled=true;b.textContent="Envoi…";try{const j=await api("/admin/courriel-test",{});b.textContent=j.ok?"Envoyé à "+j.a+" : vérifie ta boîte":"Échec : "+(j.erreur||"erreur")}catch(x){b.textContent="Échec : "+x.message}});
document.addEventListener("click",async ev=>{if(ev.target.id!=="sy")return;const b=ev.target;b.disabled=true;let d=0,n=0;try{while(d!==null){b.textContent="Synchronisation… "+n+" articles";const j=await api("/admin/stripe/sync",{depart:d});if(!j.ok)throw new Error(j.erreur);n+=j.traites.length;d=j.suivant}toast("Catalogue synchronisé : "+n+" articles.")}catch(x){toast("Erreur : "+x.message)}charger()});
/* ---- surveillance des sites clients (GET/POST /admin/surveillance) ---- */
let SV=[];const SVE={ok:["paid","En ligne"],panne:["echec","En panne"],attente:["open","Pas encore en ligne"]};
const svDepuis=x=>{if(!x)return"jamais";const m=Math.round((Date.now()-new Date(x))/60000);return m<1?"à l'instant":m<60?"il y a "+m+" min":m<1440?"il y a "+Math.round(m/60)+" h":"le "+new Date(x).toLocaleDateString("fr-CA",{dateStyle:"long"})};
async function svCharger(){const a=document.activeElement;if(a&&el("svl").contains(a)&&a.tagName==="INPUT")return;const j=await api("/admin/surveillance");if(!j.ok){el("sv").hidden=true;return}SV=j.sites||[];svRendre(j)}
function svRendre(j){el("sv").hidden=!SV.length;if(!SV.length)return;const ns=SV.filter(s=>s.surveille).length,np=SV.filter(s=>s.surveille&&s.etat==="panne").length;
el("svm").textContent=ns+" site"+(ns>1?"s":"")+" surveillé"+(ns>1?"s":"")+(ns?" · chacun vérifié environ aux "+j.intervalle_min+" min":"")+(np?" · "+np+" en panne":"")+" · rapport mensuel au client le 1er du mois"+(j.courriel?"":" · courriels pas encore branchés : aucune alerte possible");
el("svl").innerHTML=SV.map(s=>{const st=!s.surveille?["",!s.domaine?"Sans domaine":!s.actif?"Site inactif":"Surveillance coupée"]:(SVE[s.etat]||["open",s.etat]);
const dispo=s.dispo_30j==null?"—":String(s.dispo_30j).replace(".",",")+" %",exp=s.jours_avant_expiration;
const det=s.surveille?(s.etat==="attente"&&!s.en_ligne?"Attend la mise en ligne du domaine · vérifié "+svDepuis(s.derniere_verif):"Disponibilité 30 jours : "+dispo+" · vérifié "+svDepuis(s.derniere_verif)+(s.ms!=null&&s.etat==="ok"?" ("+s.ms+" ms)":"")+(s.etat==="panne"?" · "+(s.detail||"erreur")+" · depuis "+new Date(s.depuis).toLocaleString("fr-CA",{dateStyle:"medium",timeStyle:"short"}):"")+(s.pannes_30j?" · "+s.pannes_30j+" panne"+(s.pannes_30j>1?"s":"")+" en 30 jours":"")+(s.rapport?"":" · rapport mensuel coupé")):"";
return '<div class="svr" data-sv="'+e(s.id)+'"><div><span class="p '+st[0]+'">'+e(st[1])+'</span> <b>'+e(s.nom)+'</b> '+(s.domaine?'<a class="mut" href="'+e(s.url)+'" target="_blank" rel="noopener">'+e(s.domaine)+'</a>':'')+(det?'<div class="mut">'+e(det)+'</div>':'')+(exp!=null&&exp<=30?'<p class="w">Domaine : '+(exp<0?"échu depuis "+(-exp)+" jour"+(exp<-1?"s":""):"renouvellement dans "+exp+" jour"+(exp>1?"s":""))+'</p>':'')+'</div>'+
'<div class="a"><label class="mut">Domaine expire le <input type="date" data-svexp value="'+e(s.domaine_expire||"")+'"></label>'+(s.domaine_expire_source==="rdap"?'<span class="mut small">date lue chez le registre'+(s.domaine_verifie?" le "+e(new Date(s.domaine_verifie).toLocaleDateString("fr-CA",{dateStyle:"medium"})):"")+'</span>':'')+(s.domaine&&s.actif?'<button class="btn" data-svon="'+(s.surveiller?0:1)+'">'+(s.surveiller?"Couper la surveillance":"Activer la surveillance")+'</button>':'')+'</div></div>'}).join("")}
el("svl").addEventListener("change",async ev=>{const i=ev.target.closest("[data-svexp]");if(!i)return;const id=i.closest("[data-sv]").dataset.sv;i.blur();const j=await api("/admin/surveillance",{id,domaine_expire:i.value||null});toast(j.ok?(i.value?"Date d'expiration du domaine enregistrée : rappel 30 jours puis 7 jours avant.":"Date d'expiration retirée."):(j.erreur||"Erreur."));svCharger()});
el("svl").addEventListener("click",async ev=>{const b=ev.target.closest("[data-svon]");if(!b)return;const id=b.closest("[data-sv]").dataset.sv,on=b.dataset.svon==="1";if(!on&&!confirm("Couper la surveillance de ce site ? Plus d'alerte de panne ni de rapport mensuel au client."))return;b.disabled=true;const j=await api("/admin/surveillance",{id,surveiller:on});toast(j.ok?(on?"Surveillance activée.":"Surveillance coupée."):(j.erreur||"Erreur."));svCharger()});
/* ---- fin de la surveillance ---- */
setInterval(()=>{if(K&&!SALE&&!el("app").hidden&&document.visibilityState==="visible"&&!(document.activeElement&&el("l").contains(document.activeElement)&&document.activeElement.tagName==="INPUT"))charger()},60000);
if(K)charger();else montrer(false);
}
</script>
<!-- Rendez-vous en ligne (rdv.js) : section chargée par /admin/rdv avec la même clé -->
<script>
{
const e=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const $=id=>document.getElementById(id);
const cle=()=>{try{return localStorage.getItem("lms-admin")||sessionStorage.getItem("lms-admin")||""}catch(x){return ""}};
let tt=0;const msg=t=>{const b=$("toast");b.textContent=t;b.classList.add("on");clearTimeout(tt);tt=setTimeout(()=>b.classList.remove("on"),5000)};
async function api(u,b){const r=await fetch(u,{method:b?"POST":"GET",headers:Object.assign({Authorization:"Bearer "+cle()},b?{"Content-Type":"application/json"}:{}),body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(x){}j.status=r.status;return j}
const MODELE={services:[{id:"rendez-vous",nom:"Rendez-vous",duree_min:60}],horaires:{lun:["09:00-17:00"],mar:["09:00-17:00"],mer:["09:00-17:00"],jeu:["09:00-17:00"],ven:["09:00-17:00"]},conges:[],pas_min:30,delai_h:12,horizon_j:60,fuseau:"America/Toronto",adresse:""};
let R=null,occupe=false;
async function charger(){if($("app").hidden||!cle()){$("rv").hidden=true;$("rv-l").innerHTML="";R=null;return}if(occupe)return;
const j=await api("/admin/rdv");$("rv").hidden=false;if(!j.ok){$("rv-maj").textContent=j.erreur||"Rendez-vous indisponibles.";return}R=j;rendre()}
function rendre(){const ouverts=[...document.querySelectorAll("#rv-l details[open]")].map(d=>d.closest("[data-rv-site]").dataset.rvSite);
const avec=R.sites.filter(s=>s.reglages),sans=R.sites.filter(s=>!s.reglages),n=avec.reduce((t,s)=>t+s.rdv.length,0),c=R.courriels||{};
$("rv-maj").textContent=n+" rendez-vous à venir · "+avec.length+" site"+(avec.length>1?"s":"")+" avec la prise de rendez-vous"+(c.actifs?" · courriels des rendez-vous aujourd'hui : "+c.n+" / "+c.plafond:" · courriels pas encore branchés");
$("rv-l").innerHTML=avec.map(s=>'<article class="c" data-rv-site="'+e(s.id)+'"><div class="top"><div><b>'+e(s.nom)+'</b><span class="st'+(s.reglages.actif?' client">Actif':'">En pause')+'</span></div><a href="'+e(s.lien)+'" target="_blank" rel="noopener">Page de réservation</a></div>'+
(s.rdv.length?'<ul class="li">'+s.rdv.map(r=>'<li><span><b>'+e(r.quand)+'</b> · '+e(r.service)+'<br>'+e(r.nom)+' · <a href="mailto:'+e(r.courriel)+'">'+e(r.courriel)+'</a>'+(r.telephone?' · <a href="tel:'+e(String(r.telephone).replace(/[^\d+]/g,""))+'">'+e(r.telephone)+'</a>':'')+(r.note?'<br><span class="mut">'+e(r.note)+'</span>':'')+'</span><span><button class="btn" data-rv-annuler="'+e(r.id)+'">Annuler</button></span></li>').join("")+'</ul>':'<p class="m">Aucun rendez-vous à venir.</p>')+
'<details'+(ouverts.includes(s.id)?' open':'')+'><summary>Réglages (services, horaires, congés)</summary><textarea data-rv-json rows="14" spellcheck="false" aria-label="Réglages de '+e(s.nom)+' en JSON">'+e(JSON.stringify(s.reglages,null,2))+'</textarea><div class="a"><button class="btn pri" data-rv-sauver>Enregistrer</button></div><p class="small mut">Jours : dim, lun, mar, mer, jeu, ven, sam. Plages « 09:00-12:00 ». Pas : 15, 30 ou 60 min. Délai en heures, horizon en jours. Congés : dates AAAA-MM-JJ, en plus des jours fériés du Québec, toujours exclus (« feries » : false pour les ouvrir ; « feries_26dec » : true pour fermer aussi le 26 décembre). « actif » à 0 : prise de rendez-vous en pause.</p></details></article>').join("")+
(sans.length?'<div class="a"><select id="rv-nouveau" aria-label="Site sans prise de rendez-vous">'+sans.map(s=>'<option value="'+e(s.id)+'">'+e(s.nom)+' ('+e(s.id)+')</option>').join("")+'</select><button class="btn" data-rv-activer>Activer la prise de rendez-vous</button></div>':"")}
$("rv-l").addEventListener("click",async ev=>{
const a=ev.target.closest("[data-rv-annuler]");if(a){if(!confirm("Annuler ce rendez-vous ? Le client et le commerce recevront un avis par courriel."))return;a.disabled=true;const j=await api("/admin/rdv/annuler",{id:a.dataset.rvAnnuler});if(!j.ok){msg(j.erreur||"Erreur.");a.disabled=false;return}msg("Rendez-vous annulé : le client et le commerce sont avisés.");charger();return}
const sv=ev.target.closest("[data-rv-sauver]");if(sv){const art=sv.closest("[data-rv-site]");let b;try{b=JSON.parse(art.querySelector("[data-rv-json]").value)}catch(x){msg("JSON invalide : "+x.message);return}b.site_id=art.dataset.rvSite;sv.disabled=true;const j=await api("/admin/rdv-reglages",b);sv.disabled=false;if(!j.ok){msg(j.erreur||"Erreur.");return}occupe=false;msg("Réglages enregistrés.");charger();return}
const ac=ev.target.closest("[data-rv-activer]");if(ac){ac.disabled=true;const j=await api("/admin/rdv-reglages",Object.assign({site_id:$("rv-nouveau").value},MODELE));ac.disabled=false;if(!j.ok){msg(j.erreur||"Erreur.");return}msg("Prise de rendez-vous activée : ajuste les services et les horaires dans « Réglages ».");charger()}});
$("rv-l").addEventListener("focusin",ev=>{if(ev.target.matches("textarea"))occupe=true});$("rv-l").addEventListener("focusout",ev=>{if(ev.target.matches("textarea"))occupe=false});
new MutationObserver(()=>setTimeout(charger,50)).observe($("app"),{attributes:true,attributeFilter:["hidden"]});
setInterval(()=>{if(document.visibilityState==="visible")charger()},60000);setTimeout(charger,50);
}
</script>
<!-- Demandes de modifications (modif.js) : section chargée par /admin/modif avec la même clé -->
<script>
{
const e=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const $=id=>document.getElementById(id);
const cle=()=>{try{return localStorage.getItem("lms-admin")||sessionStorage.getItem("lms-admin")||""}catch(x){return ""}};
let tt=0;const msg=t=>{const b=$("toast");b.textContent=t;b.classList.add("on");clearTimeout(tt);tt=setTimeout(()=>b.classList.remove("on"),6000)};
async function api(u,b){const r=await fetch(u,{method:b?"POST":"GET",headers:Object.assign({Authorization:"Bearer "+cle()},b?{"Content-Type":"application/json"}:{}),body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(x){}j.status=r.status;return j}
const SN={recue:"Reçue",en_cours:"En cours",faite:"Faite",hors_forfait:"Hors forfait"};
const dt=x=>x?new Date(x).toLocaleDateString("fr-CA",{dateStyle:"long"}):"";
let M=null,occupe=false;
const sale=()=>[...document.querySelectorAll("#mo-l [data-mo-note],#mo-l [data-mo-min]")].some(i=>i.value);
async function charger(force){if($("app").hidden||!cle()){$("mo").hidden=true;$("mo-l").innerHTML="";M=null;return}if(!force&&(occupe||sale()))return;
const j=await api("/admin/modif");$("mo").hidden=false;if(!j.ok){$("mo-maj").textContent=j.erreur||"Demandes de modifications indisponibles.";return}M=j;rendre()}
function demande(d){return '<div class="mo-d" data-mo-id="'+e(d.id)+'"><div><b>'+e(d.numero)+'</b> <span class="p '+(d.statut==="en_cours"?"open":"draft")+'">'+e(SN[d.statut]||d.statut)+'</span>'+(d.urgence==="urgente"?' <span class="p echec">Urgente</span>':'')+' <span class="mut small">reçue le '+e(dt(d.recue))+(d.page?' · page : '+e(d.page):'')+(d.minutes?' · '+e(d.minutes)+' min':'')+'</span></div>'+
'<p class="mo-t">'+e(d.description)+'</p>'+(d.fichiers.length?'<p class="small mut">Fichiers : '+d.fichiers.map(f=>e(f.nom)).join(", ")+' · '+e(d.dossier)+'/</p>':'')+(d.note?'<p class="small">Note : '+e(d.note)+'</p>':'')+
'<div class="mo-s"><select data-mo-statut aria-label="Statut">'+Object.keys(SN).map(k=>'<option value="'+k+'"'+(k===d.statut?' selected':'')+'>'+SN[k]+'</option>').join("")+'</select><input type="number" min="0" max="600" step="1" placeholder="+ min" data-mo-min aria-label="Minutes à ajouter"><input class="mo-n" type="text" maxlength="2000" placeholder="Note pour le client (envoyée si « Faite » ou « Hors forfait »)" data-mo-note aria-label="Note pour le client"><button class="btn pri" data-mo-sauver>Enregistrer</button></div></div>'}
function rendre(){const n=M.sites.reduce((t,s)=>t+s.ouvertes.length,0),u=M.sites.reduce((t,s)=>t+s.urgentes,0);
$("mo-maj").textContent=n+" demande"+(n>1?"s":"")+" ouverte"+(n>1?"s":"")+(u?" dont "+u+" urgente"+(u>1?"s":""):"")+" · "+M.sites.length+" site"+(M.sites.length>1?"s":"")+" avec un lien · "+M.minutes_par_mois+" min par mois (forfait Tranquillité)"+(M.courriel?"":" · courriels pas encore branchés : le lien s'affiche pour l'envoyer toi-même");
$("mo-l").innerHTML=M.sites.map(s=>'<article class="c" data-mo-site="'+e(s.id)+'"><div class="top"><div><b>'+e(s.nom)+'</b>'+(s.domaine?' <span class="mut small">'+e(s.domaine)+'</span>':'')+'</div><div class="amt">'+e(s.minutes_mois)+' / '+e(M.minutes_par_mois)+' min<small>ce mois-ci · '+e(s.minutes_restantes)+' restantes</small></div></div>'+
'<p class="f">'+(s.lien?(s.lien.envoye?'<span class="p paid">Lien envoyé</span> le '+e(dt(s.lien.envoye)):'<span class="p open">Lien jamais envoyé</span> créé le '+e(dt(s.lien.cree))):'<span class="p void">Aucun lien</span>')+' · '+e(s.courriel)+' <button class="btn" data-mo-lien="'+e(s.id)+'">'+(s.lien?"Renouveler et renvoyer le lien":"Créer et envoyer le lien")+'</button></p>'+
(s.ouvertes.length?s.ouvertes.map(demande).join(""):'<p class="m">Aucune demande ouverte.</p>')+'</article>').join("")+
(M.sans_lien.length?'<div class="a"><select id="mo-nouveau" aria-label="Site sans lien de modifications">'+M.sans_lien.map(s=>'<option value="'+e(s.id)+'">'+e(s.nom)+' ('+e(s.id)+')</option>').join("")+'</select><button class="btn" data-mo-lien="">Créer et envoyer le lien (forfait Tranquillité)</button></div>':"")}
$("mo-l").addEventListener("click",async ev=>{
const l=ev.target.closest("[data-mo-lien]");if(l){const id=l.dataset.moLien||($("mo-nouveau")||{}).value;if(!id)return;if(!confirm("Envoyer un lien privé à ce client ? Un ancien lien cesse de fonctionner."))return;
l.disabled=true;const j=await api("/admin/modif-lien",{site_id:id});l.disabled=false;if(!j.ok){msg(j.erreur||"Erreur.");return}
if(j.envoye)msg("Lien envoyé à "+j.courriel+".");else{try{await navigator.clipboard.writeText(j.lien)}catch(x){}prompt((j.avis||"Courriel non envoyé.")+" Lien (copié si possible) :",j.lien)}charger(true);return}
const sv=ev.target.closest("[data-mo-sauver]");if(!sv)return;const d=sv.closest("[data-mo-id]"),st=d.querySelector("[data-mo-statut]").value,mi=d.querySelector("[data-mo-min]").value,no=d.querySelector("[data-mo-note]").value.trim();
const b={id:d.dataset.moId,statut:st,minutes:mi===""?0:Number(mi)};if(no)b.note=no;
if((st==="faite"||st==="hors_forfait")&&!confirm(st==="faite"?"Marquer « Faite » ? Le client reçoit un courriel avec la note.":"Marquer « Hors forfait » ? Le client reçoit un courriel avec la note (soumission)."))return;
sv.disabled=true;const j=await api("/admin/modif-statut",b);sv.disabled=false;if(!j.ok){msg(j.erreur||"Erreur.");return}occupe=false;
msg("Enregistré · "+j.minutes_mois+" min utilisées ce mois-ci"+(j.courriel==="envoye"?" · client avisé par courriel":j.courriel==="pas_active"?" · courriels pas branchés : client pas avisé":j.courriel==="echec"?" · courriel au client en échec":j.courriel==="en_file"?" · plafond des courriels atteint : l'avis au client part demain":""));charger(true)});
$("mo-l").addEventListener("focusin",ev=>{if(ev.target.matches("input,select"))occupe=true});$("mo-l").addEventListener("focusout",ev=>{if(ev.target.matches("input,select"))occupe=false});
new MutationObserver(()=>setTimeout(charger,50)).observe($("app"),{attributes:true,attributeFilter:["hidden"]});
setInterval(()=>{if(document.visibilityState==="visible")charger()},60000);setTimeout(charger,50);
}
</script>
<!-- Assistant de clavardage IA (chat.js) : section chargée par /admin/chat avec la même clé -->
<script>
{
const e=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const $=id=>document.getElementById(id);
const cle=()=>{try{return localStorage.getItem("lms-admin")||sessionStorage.getItem("lms-admin")||""}catch(x){return ""}};
let tt=0;const msg=t=>{const b=$("toast");b.textContent=t;b.classList.add("on");clearTimeout(tt);tt=setTimeout(()=>b.classList.remove("on"),5000)};
async function api(u,b){const r=await fetch(u,{method:b?"POST":"GET",headers:Object.assign({Authorization:"Bearer "+cle()},b?{"Content-Type":"application/json"}:{}),body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(x){}return j}
let occupe=false;
async function charger(){if($("app").hidden||!cle()){$("ia").hidden=true;$("ia-l").innerHTML="";return}if(occupe)return;
const [j,s]=await Promise.all([api("/admin/chat"),api("/admin/sites")]);$("ia").hidden=false;if(!j.ok){$("ia-maj").textContent=j.erreur||"Assistant IA indisponible.";return}
const avec=new Set(j.sites.map(x=>x.site_id)),sans=(s.sites||[]).filter(x=>!avec.has(x.id)),ouverts=[...document.querySelectorAll("#ia-l details[open]")].map(d=>d.closest("[data-ia-site]").dataset.iaSite);
$("ia-maj").textContent=(j.cle_api?"Clé Anthropic branchée":"Clé Anthropic pas encore branchée (secret ANTHROPIC_API_KEY) : les widgets disent « bientôt disponible »")+" · modèle "+j.modele+" · aujourd'hui "+j.aujourd_hui.messages+" / "+j.aujourd_hui.plafond+" messages (tous sites)";
$("ia-l").innerHTML=j.sites.map(x=>{const r=Object.assign({},x);for(const k of["nom","site_actif","maj","mois","widget","integration"])delete r[k];
return'<article class="c" data-ia-site="'+e(x.site_id)+'"><div class="top"><div><b>'+e(x.nom||x.site_id)+'</b><span class="st'+(x.actif?' client">Actif':'">En pause')+'</span></div><span class="mut small">'+e(x.mois.messages)+" / "+e(x.plafond_mois)+" messages ce mois"+(x.mois.cout_estime_usd!=null?" · environ "+e(x.mois.cout_estime_usd.toLocaleString("fr-CA",{minimumFractionDigits:2,maximumFractionDigits:2}))+" $ US":"")+(x.garder_jours?" · conversations gardées "+e(x.garder_jours)+" j":"")+'</span></div>'+
'<p class="m">Intégration : <code>'+e(x.integration)+'</code></p>'+(x.garder_jours?'<button class="lien" data-ia-conv>Voir les conversations gardées</button><div data-ia-convs></div>':'')+
'<details'+(ouverts.includes(x.site_id)?' open':'')+'><summary>Réglages (fiche, ton, plafond)</summary><textarea data-ia-json rows="16" spellcheck="false" aria-label="Réglages de l\'assistant de '+e(x.nom||x.site_id)+' en JSON">'+e(JSON.stringify(r,null,2))+'</textarea><div class="a"><button class="btn pri" data-ia-sauver>Enregistrer</button></div><p class="small mut">fiche : services, heures, territoire, prix donnés par le client, FAQ (6000 caractères au plus). plafond_mois : messages par mois. garder_jours : 0 (rien gardé) à 30. actif à 0 : assistant en pause.</p></details></article>'}).join("")+
(sans.length?'<div class="a"><select id="ia-nouveau" aria-label="Site sans assistant IA">'+sans.map(x=>'<option value="'+e(x.id)+'">'+e(x.nom)+' ('+e(x.id)+')</option>').join("")+'</select><button class="btn" data-ia-activer>Activer l\'assistant (fiche du questionnaire)</button></div>':"")}
$("ia-l").addEventListener("click",async ev=>{
const sv=ev.target.closest("[data-ia-sauver]");if(sv){const art=sv.closest("[data-ia-site]");let b;try{b=JSON.parse(art.querySelector("[data-ia-json]").value)}catch(x){msg("JSON invalide : "+x.message);return}b.site_id=art.dataset.iaSite;sv.disabled=true;const j=await api("/admin/chat",b);sv.disabled=false;if(!j.ok){msg(j.erreur||"Erreur.");return}occupe=false;msg("Réglages de l'assistant enregistrés.");charger();return}
const ac=ev.target.closest("[data-ia-activer]");if(ac){ac.disabled=true;const j=await api("/admin/chat",{site_id:$("ia-nouveau").value,preremplir:true});ac.disabled=false;if(!j.ok){msg(j.erreur||"Erreur.");return}msg("Assistant activé avec la fiche du questionnaire : complète les prix et la FAQ dans « Réglages ».");charger();return}
const cv=ev.target.closest("[data-ia-conv]");if(cv){const art=cv.closest("[data-ia-site]"),j=await api("/admin/chat?site="+encodeURIComponent(art.dataset.iaSite)+"&conversations=1");art.querySelector("[data-ia-convs]").innerHTML=j.ok&&j.conversations.length?'<ul class="li">'+j.conversations.map(c=>'<li><span><b>'+e(c.question)+'</b><br><span class="mut">'+e(c.reponse)+'</span></span><span class="mut small">'+e(new Date(c.quand).toLocaleString("fr-CA",{timeZone:"America/Toronto",dateStyle:"medium",timeStyle:"short"}))+'</span></li>').join("")+'</ul>':'<p class="m">Aucune conversation gardée.</p>'}});
$("ia-l").addEventListener("focusin",ev=>{if(ev.target.matches("textarea"))occupe=true});$("ia-l").addEventListener("focusout",ev=>{if(ev.target.matches("textarea"))occupe=false});
new MutationObserver(()=>setTimeout(charger,50)).observe($("app"),{attributes:true,attributeFilter:["hidden"]});
setInterval(()=>{if(document.visibilityState==="visible")charger()},60000);setTimeout(charger,50);
}
</script>
<!-- Portail client (portail.js) : section chargée par /admin/portail avec la même clé -->
<script>
{
const e=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const $=id=>document.getElementById(id);
const cle=()=>{try{return localStorage.getItem("lms-admin")||sessionStorage.getItem("lms-admin")||""}catch(x){return ""}};
let tt=0;const msg=t=>{const b=$("toast");b.textContent=t;b.classList.add("on");clearTimeout(tt);tt=setTimeout(()=>b.classList.remove("on"),5000)};
async function api(u,b){const r=await fetch(u,{method:b?"POST":"GET",headers:Object.assign({Authorization:"Bearer "+cle()},b?{"Content-Type":"application/json"}:{}),body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(x){}j.status=r.status;return j}
const taille=n=>n<1048576?Math.max(n?1:0,Math.round(n/1024))+" Ko":(n/1048576).toFixed(1).replace(".",",")+" Mo";
let P=null,occupe=false;
async function charger(){if($("app").hidden||!cle()){$("pc").hidden=true;$("pc-l").innerHTML="";P=null;return}if(occupe)return;
const j=await api("/admin/portail");$("pc").hidden=false;if(!j.ok){$("pc-maj").textContent=j.erreur||"Portail client indisponible.";return}P=j;rendre()}
function rendre(){const avec=P.sites.filter(s=>s.portail),sans=P.sites.filter(s=>!s.portail),c=P.courriels||{},st=P.stockage||{},n=avec.filter(s=>s.portail.actif).length;
$("pc-maj").textContent=n+" portail"+(n>1?"s":"")+" actif"+(n>1?"s":"")+" · stockage "+taille(st.octets||0)+" sur "+taille(st.plafond||0)+(c.actifs?" · courriels du portail aujourd'hui : "+c.n+" / "+c.plafond:" · courriels pas encore branchés");
$("pc-l").innerHTML=avec.map(s=>'<article class="c" data-pc-site="'+e(s.id)+'"><div class="top"><div><b>'+e(s.nom)+'</b><span class="st'+(s.portail.actif?' client">Actif':'">Désactivé')+'</span></div><span class="mut small">'+s.portail.clients+' client'+(s.portail.clients>1?"s":"")+' · '+e(taille(s.portail.octets))+'</span></div>'+
'<p class="m"><a href="'+e(s.portail.lien)+'" target="_blank" rel="noopener">Espace client</a> · <a href="'+e(s.portail.admin)+'" target="_blank" rel="noopener">Administration du commerce</a> (lien magique envoyé à '+e(s.courriel)+')</p>'+
'<div class="pcl"><input type="text" data-pc-nom maxlength="80" placeholder="Nom affiché (facultatif)" value="'+e(s.portail.nom_affiche||"")+'" aria-label="Nom affiché"><input type="color" data-pc-couleur value="'+e(s.portail.couleur||"#18181B")+'" aria-label="Couleur du site">'+
'<button class="btn" data-pc-sauver>Enregistrer</button><button class="btn" data-pc-actif="'+(s.portail.actif?0:1)+'">'+(s.portail.actif?"Désactiver":"Réactiver")+'</button></div></article>').join("")+
(sans.length?'<div class="a"><select id="pc-nouveau" aria-label="Site sans portail client">'+sans.map(s=>'<option value="'+e(s.id)+'">'+e(s.nom)+' ('+e(s.id)+')</option>').join("")+'</select><button class="btn" data-pc-activer>Activer le portail client</button></div>':"")}
$("pc-l").addEventListener("click",async ev=>{const art=ev.target.closest("[data-pc-site]");
const sv=ev.target.closest("[data-pc-sauver]");if(sv&&art){const s=P.sites.find(x=>x.id===art.dataset.pcSite),co=art.querySelector("[data-pc-couleur]").value;sv.disabled=true;
const j=await api("/admin/portail",{site_id:s.id,actif:s.portail.actif,nom_affiche:art.querySelector("[data-pc-nom]").value.trim(),couleur:co&&co.toUpperCase()!=="#18181B"?co:""});sv.disabled=false;occupe=false;msg(j.ok?"Portail enregistré.":(j.erreur||"Erreur."));charger();return}
const ac=ev.target.closest("[data-pc-actif]");if(ac&&art){const on=ac.dataset.pcActif==="1";if(!on&&!confirm("Désactiver le portail client de ce site ? Ses clients ne pourront plus se connecter (leurs données restent)."))return;ac.disabled=true;
const j=await api("/admin/portail",{site_id:art.dataset.pcSite,actif:on});msg(j.ok?(on?"Portail réactivé.":"Portail désactivé."):(j.erreur||"Erreur."));charger();return}
const nv=ev.target.closest("[data-pc-activer]");if(nv){nv.disabled=true;const j=await api("/admin/portail",{site_id:$("pc-nouveau").value,actif:true});nv.disabled=false;msg(j.ok?"Portail client activé : donne au commerce le lien de son administration.":(j.erreur||"Erreur."));charger()}});
$("pc-l").addEventListener("focusin",ev=>{if(ev.target.matches("input"))occupe=true});$("pc-l").addEventListener("focusout",ev=>{if(ev.target.matches("input"))occupe=false});
new MutationObserver(()=>setTimeout(charger,50)).observe($("app"),{attributes:true,attributeFilter:["hidden"]});
setInterval(()=>{if(document.visibilityState==="visible")charger()},60000);setTimeout(charger,50);
}
</script>
<!-- Accès aux comptes des clients (acces.js) : section chargée par /admin/acces avec la même clé -->
<script>
{
const e=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const $=id=>document.getElementById(id);
const cle=()=>{try{return localStorage.getItem("lms-admin")||sessionStorage.getItem("lms-admin")||""}catch(x){return ""}};
let tt=0;const msg=t=>{const b=$("toast");b.textContent=t;b.classList.add("on");clearTimeout(tt);tt=setTimeout(()=>b.classList.remove("on"),5000)};
async function api(u,b){const r=await fetch(u,{method:b?"POST":"GET",headers:Object.assign({Authorization:"Bearer "+cle()},b?{"Content-Type":"application/json"}:{}),body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(x){}j.status=r.status;return j}
const NOM={google:"Fiche Google",meta:"Facebook et Instagram"},ET={attente:["open","À faire par le client"],envoye:["open","Invitation envoyée"],aucun:["open","Pas encore de compte"],recu:["paid","Reçu"]};
const jour=s=>s?new Date(s).toLocaleDateString("fr-CA",{timeZone:"America/Toronto",dateStyle:"medium"}):"";
let occupe=false;
async function charger(){if($("app").hidden||!cle()){$("acc").hidden=true;$("acc-l").innerHTML="";return}if(occupe)return;
const j=await api("/admin/acces");$("acc").hidden=false;if(!j.ok){$("acc-maj").textContent=j.erreur||"Accès aux comptes indisponible.";return}
const R=j.reglages||{};if(document.activeElement!==$("acc-g"))$("acc-g").value=R.google||"";if(document.activeElement!==$("acc-m"))$("acc-m").value=R.meta||"";
$("acc-maj").textContent=(j.a_traiter?j.a_traiter+" client"+(j.a_traiter>1?"s":"")+" à traiter":"Rien à traiter")+" · Google : "+(R.google?R.google+(R.source.google==="variable"?" (variable)":""):"réglage manquant")+" · Meta : "+(R.meta?R.meta+(R.source.meta==="variable"?" (variable)":""):"réglage manquant")+". Rappels automatiques au client à J+3 et J+7.";
$("acc-l").innerHTML=(j.acces||[]).map(x=>'<article class="c" data-acc-dem="'+e(x.demande)+'"><div class="top"><div><b>'+e(x.entreprise)+'</b> <span class="mut small">'+e(x.demande)+' · '+e(x.nom)+' · '+e(x.contact)+'</span></div><span class="mut small">Depuis le '+e(jour(x.debut))+(x.rappel3?" · rappel J+3 le "+e(jour(x.rappel3)):"")+(x.rappel7?" · J+7 le "+e(jour(x.rappel7)):"")+'</span></div>'+
["google","meta"].filter(t=>x[t]).map(t=>{const s=ET[x[t]]||["",x[t]],pr=(x.production||{})[t];return '<div class="acct"><b>'+NOM[t]+'</b> <span class="p '+s[0]+'">'+e(s[1])+'</span> <span class="mut small">'+e(jour(x[t+"_maj"]))+(pr?' · production : '+(pr.statut==="recu"?"reçu":"invitation refusée")+' le '+e(jour(pr.maj))+(pr.note?' ('+e(pr.note)+')':''):'')+'</span>'+(x[t]!=="recu"?'<button class="btn" data-acc-t="'+t+'" data-acc-e="recu">Reçu</button>':'<button class="btn" data-acc-t="'+t+'" data-acc-e="attente">Remettre à faire</button>')+'</div>'}).join("")+
(x.alertes||[]).map(a=>'<p class="w">'+e(a)+'</p>').join("")+(x.page?'<p class="m"><a href="'+e(x.page)+'" target="_blank" rel="noopener">Page « Donnez-nous accès » du client</a></p>':"")+'</article>').join("")}
$("acc-l").addEventListener("click",async ev=>{const b=ev.target.closest("[data-acc-t]");if(!b)return;const dem=b.closest("[data-acc-dem]").dataset.accDem;b.disabled=true;
const j=await api("/admin/acces",{demande:dem,type:b.dataset.accT,etat:b.dataset.accE});b.disabled=false;msg(j.ok?(b.dataset.accE==="recu"?"Accès noté reçu : la production peut publier.":"Accès remis à faire."):(j.erreur||"Erreur."));charger()});
$("acc-sauver").addEventListener("click",async()=>{const j=await api("/admin/acces",{reglages:{google_courriel:$("acc-g").value.trim(),meta_id:$("acc-m").value.trim()}});msg(j.ok?"Réglages enregistrés (une variable de wrangler.toml a priorité).":(j.erreur||"Erreur."));charger()});
["acc-g","acc-m"].forEach(id=>{$(id).addEventListener("focus",()=>{occupe=true});$(id).addEventListener("blur",()=>{occupe=false})});
new MutationObserver(()=>setTimeout(charger,50)).observe($("app"),{attributes:true,attributeFilter:["hidden"]});
setInterval(()=>{if(document.visibilityState==="visible")charger()},60000);setTimeout(charger,50);
}
</script>
<!-- Boutiques en ligne (boutique.js) : section chargée par /admin/boutique avec la même clé -->
<script>
{
const e=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const $=id=>document.getElementById(id);
const cle=()=>{try{return localStorage.getItem("lms-admin")||sessionStorage.getItem("lms-admin")||""}catch(x){return ""}};
let tt=0;const msg=t=>{const b=$("toast");b.textContent=t;b.classList.add("on");clearTimeout(tt);tt=setTimeout(()=>b.classList.remove("on"),5000)};
async function api(u,b){const r=await fetch(u,{method:b?"POST":"GET",headers:Object.assign({Authorization:"Bearer "+cle()},b?{"Content-Type":"application/json"}:{}),body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(x){}j.status=r.status;return j}
const $c=c=>(Number(c||0)/100).toLocaleString("fr-CA",{style:"currency",currency:"CAD"});
const SN={aucun:"Pas de compte",en_attente:"Inscription à faire",verification:"Vérification par Stripe",actif:"Paiements actifs",deconnecte:"Compte déconnecté"};
const CS={payee:"Payée",en_attente:"En attente",echec:"Échec"};
let B=null,occupe=false;
async function charger(){if($("app").hidden||!cle()){$("bq").hidden=true;$("bq-l").innerHTML="";B=null;return}if(occupe)return;
const j=await api("/admin/boutique");$("bq").hidden=false;if(!j.ok){$("bq-maj").textContent=j.erreur||"Boutiques indisponibles.";return}B=j;rendre()}
function rendre(){const avec=B.sites.filter(s=>s.boutique),sans=B.sites.filter(s=>!s.boutique),ouverts=[...document.querySelectorAll("#bq-l details[open]")].map(d=>d.closest("[data-bq-site]").dataset.bqSite);
$("bq-maj").textContent=(B.cle?"Clé Stripe Connect branchée":"Clé Stripe Connect pas encore branchée (STRIPE_CONNECT_KEY)")+" · "+(B.webhook?"webhook Connect branché":"webhook Connect pas encore branché (STRIPE_CONNECT_WEBHOOK_SECRET) : les boutiques restent fermées")+(B.cle_test?" · clé de test branchée":"")+(B.webhook_test?" · webhook de test branché":"");
$("bq-l").innerHTML=avec.map(s=>{const b=s.boutique,t=b.mode==="test",st=t?b.statut_test:b.statut,ac=t?b.acct_test:b.acct;
return'<article class="c" data-bq-site="'+e(s.id)+'"><div class="top"><div><b>'+e(s.nom)+'</b><span class="st'+(st==="actif"?' client':'')+'">'+e(SN[st]||st)+(t?" · mode test":"")+'</span></div><span class="mut small">'+b.produits_actifs+" produit"+(b.produits_actifs>1?"s":"")+" · "+b.ventes_30j.n+" vente"+(b.ventes_30j.n>1?"s":"")+" en 30 jours · "+e($c(b.ventes_30j.total))+'</span></div>'+
'<p class="m">'+(ac?(t?"Compte de test : ":"Compte connecté : ")+e(ac):"Aucun compte connecté")+(b.courriel?" · "+e(b.courriel):"")+(b.lien_envoye?" · lien envoyé le "+e(new Date(b.lien_envoye).toLocaleDateString("fr-CA")):"")+'</p>'+
'<div class="a"><button class="btn'+(st==="actif"?'':' pri')+'" data-bq-lien>'+(!ac||st==="deconnecte"?"Créer le compte Stripe et envoyer le lien d\'intégration":"Renvoyer le lien d\'intégration")+'</button>'+(ac?'<button class="btn" data-bq-statut>Relire le statut</button>':'')+'</div>'+
'<details'+(ouverts.includes(s.id)?' open':'')+' data-bq-det><summary>Réglages, produits et commandes</summary><div data-bq-z>Chargement…</div></details></article>'}).join("")+
(sans.length?'<div class="a"><select id="bq-nouveau" aria-label="Site sans boutique">'+sans.map(s=>'<option value="'+e(s.id)+'">'+e(s.nom)+' ('+e(s.id)+')</option>').join("")+'</select><button class="btn" data-bq-ouvrir>Ouvrir une boutique</button></div>':"");
for(const d of document.querySelectorAll("#bq-l details[open]"))detail(d)}
async function detail(d){const art=d.closest("[data-bq-site]"),z=d.querySelector("[data-bq-z]"),j=await api("/admin/boutique?site="+encodeURIComponent(art.dataset.bqSite));if(!j.ok){z.textContent=j.erreur||"Erreur.";return}
z.innerHTML='<p class="bq-o">Script du site : <code>'+e(j.integration)+'</code><br>Bouton : <code>'+e('<button type="button" data-lms-produit="SKU">Ajouter au panier</button>')+'</code> · prix : <code>'+e('<span data-lms-prix="SKU"></span>')+'</code></p>'+
'<p class="bq-o"><b>Réglages</b> : taxes et numéros, livraison (montant en cents), cueillette, frais_pct, cgv_url, page_merci, test</p><textarea data-bq-reg rows="12" spellcheck="false" aria-label="Réglages de la boutique en JSON">'+e(JSON.stringify(j.boutique?j.boutique.reglages:{},null,2))+'</textarea><div class="a"><button class="btn pri" data-bq-sauver>Enregistrer les réglages</button></div>'+
'<p class="bq-o"><b>Produits</b> ('+j.produits.length+') : prix_cents en cents, stock vide = illimité</p><textarea data-bq-prod rows="12" spellcheck="false" aria-label="Produits de la boutique en JSON">'+e(JSON.stringify(j.produits.map(p=>({sku:p.sku,nom:p.nom,description:p.description,prix_cents:p.prix_cents,image:p.image,actif:p.actif,stock:p.stock})),null,2))+'</textarea>'+
'<div class="a"><button class="btn pri" data-bq-importer>Enregistrer les produits</button><label class="mut small"><input type="checkbox" data-bq-remplacer> Désactiver les produits absents de la liste</label></div>'+
'<p class="bq-o"><b>Dernières commandes</b></p>'+(j.commandes.length?'<ul class="li">'+j.commandes.slice(0,20).map(c=>'<li><span>'+e(new Date(c.cree).toLocaleString("fr-CA"))+(c.test?" · test":"")+" · "+e(c.lignes.map(l=>l.qte+" × "+l.nom).join(", ")||"détail dans Stripe")+'</span><span>'+e($c(c.total))+" · "+e(CS[c.statut]||c.statut)+'</span></li>').join("")+'</ul>':'<p class="mut small">Aucune commande pour l\'instant.</p>')}
$("bq-l").addEventListener("toggle",ev=>{if(ev.target.matches&&ev.target.matches("[data-bq-det]")&&ev.target.open)detail(ev.target)},true);
$("bq-l").addEventListener("click",async ev=>{const art=ev.target.closest("[data-bq-site]"),id=art&&art.dataset.bqSite;
const li=ev.target.closest("[data-bq-lien]");if(li&&id){const c=prompt("Courriel du marchand (vide : le courriel déjà connu) :","");if(c===null)return;li.disabled=true;const j=await api("/admin/boutique/lien",Object.assign({site_id:id},c.trim()?{courriel:c.trim()}:{}));li.disabled=false;
if(!j.ok){msg(j.erreur||"Erreur.");return}if(j.envoye)msg("Lien d'intégration envoyé à "+j.courriel+".");else{try{await navigator.clipboard.writeText(j.lien)}catch(x){}prompt((j.raison||"Courriel non envoyé")+". Lien (copié si possible) :",j.lien)}charger();return}
const stt=ev.target.closest("[data-bq-statut]");if(stt&&id){stt.disabled=true;const j=await api("/admin/boutique/statut",{site_id:id});stt.disabled=false;msg(j.ok?"Statut : "+(SN[j.statut]||j.statut)+".":(j.erreur||"Erreur."));charger();return}
const sv=ev.target.closest("[data-bq-sauver]");if(sv&&id){let b;try{b=JSON.parse(art.querySelector("[data-bq-reg]").value)}catch(x){msg("JSON invalide : "+x.message);return}b.site_id=id;sv.disabled=true;const j=await api("/admin/boutique/reglages",b);sv.disabled=false;occupe=false;msg(j.ok?"Réglages enregistrés.":(j.erreur||"Erreur."));if(j.ok)charger();return}
const im=ev.target.closest("[data-bq-importer]");if(im&&id){let p;try{p=JSON.parse(art.querySelector("[data-bq-prod]").value)}catch(x){msg("JSON invalide : "+x.message);return}im.disabled=true;const j=await api("/admin/boutique/produits",{site_id:id,produits:p,remplacer:!!art.querySelector("[data-bq-remplacer]").checked});im.disabled=false;occupe=false;msg(j.ok?j.enregistres+" produit(s) enregistré(s), "+j.desactives+" désactivé(s).":(j.erreur||"Erreur."));if(j.ok)charger();return}
const ou=ev.target.closest("[data-bq-ouvrir]");if(ou){ou.disabled=true;const j=await api("/admin/boutique/reglages",{site_id:$("bq-nouveau").value});ou.disabled=false;msg(j.ok?"Boutique ouverte : complète les réglages, enregistre les produits, puis envoie le lien d'intégration.":(j.erreur||"Erreur."));charger()}});
$("bq-l").addEventListener("focusin",ev=>{if(ev.target.matches("textarea"))occupe=true});$("bq-l").addEventListener("focusout",ev=>{if(ev.target.matches("textarea"))occupe=false});
new MutationObserver(()=>setTimeout(charger,50)).observe($("app"),{attributes:true,attributeFilter:["hidden"]});
setInterval(()=>{if(document.visibilityState==="visible")charger()},60000);setTimeout(charger,50);
}
</script>
<!-- Échéances des domaines (/admin/domaines) et retours de la production (/admin/retours) : section chargée avec la même clé -->
<script>
{
const e=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const $=id=>document.getElementById(id);
const cle=()=>{try{return localStorage.getItem("lms-admin")||sessionStorage.getItem("lms-admin")||""}catch(x){return ""}};
let tt=0;const msg=t=>{const b=$("toast");b.textContent=t;b.classList.add("on");clearTimeout(tt);tt=setTimeout(()=>b.classList.remove("on"),6000)};
async function api(u,b){const r=await fetch(u,{method:b?"POST":"GET",headers:Object.assign({Authorization:"Bearer "+cle()},b?{"Content-Type":"application/json"}:{}),body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(x){}j.status=r.status;return j}
const SA={actif:"Actif",inactif:"Inactif",inconnu:"Inconnu"},SC={actif:"paid",inactif:"echec",inconnu:"open"},SE={fait:"paid",en_cours:"open",rejete:"echec",erreur:"echec"};
const TY={modif_statut:"Modification",etude_soumission:"Soumission (étude)",site_pret:"Aperçu prêt",livraison_mensuelle:"Livraison mensuelle",mise_en_ligne_faite:"Mise en ligne faite",acces_recu:"Accès aux comptes",apercu:"Aperçu",approbation:"Approbation",livraison:"Livraison",en_ligne:"En ligne",acces:"Accès"};
const jr=x=>x?new Date(x+"T12:00:00Z").toLocaleDateString("fr-CA",{dateStyle:"medium",timeZone:"UTC"}):"";
const dt=x=>x?new Date(x).toLocaleString("fr-CA",{timeZone:"America/Toronto",dateStyle:"medium",timeStyle:"short"}):"";
const usd=x=>x==null?"à vérifier":x.toLocaleString("fr-CA",{minimumFractionDigits:2,maximumFractionDigits:2})+" $ US";
let occupe=false;
async function charger(){if($("app").hidden||!cle()){$("rt").hidden=true;return}if(occupe)return;
const [d,r]=await Promise.all([api("/admin/domaines"),api("/admin/retours")]);$("rt").hidden=false;
if(!d.ok){$("dm-maj").textContent=d.erreur||"Domaines indisponibles."}else{const l=d.domaines||[],p=l.filter(x=>x.jours!=null&&x.jours>=0&&x.jours<=60);
$("dm-maj").textContent=l.length+" domaine"+(l.length>1?"s":"")+" · "+p.length+" dans les 60 prochains jours · rappels au client "+d.seuils.join(" et ")+" jours avant l'échéance · Cloudflare débite environ "+d.debit_jours+" jours avant"+(d.courriel?"":" · courriels pas encore branchés");
$("dm-l").innerHTML=l.length?'<table><tr><th>Domaine</th><th>Échéance</th><th>Abonnement d\'hébergement</th><th>Prix coûtant</th><th>Rappels envoyés</th></tr>'+l.map(x=>'<tr data-dm="'+e(x.site_id)+'"><td><b>'+e(x.domaine)+'</b><br><span class="mut">'+e(x.nom)+(x.demande?' · '+e(x.demande):'')+'</span></td>'+
'<td>'+(x.expire?e(jr(x.expire))+'<br><span class="mut">'+(x.jours<0?"échu":"dans "+e(x.jours)+" j")+" · débit vers le "+e(jr(x.debit_prevu))+'</span>':'<span class="mut">inconnue</span>')+'</td>'+
'<td><span class="p '+SC[x.statut]+'">'+e(SA[x.statut])+'</span> <span class="mut small">'+(x.source==="force"?"forcé":x.source==="sans_demande"?"fiche sans demande":e(x.forfait_nom||"aucun forfait d'hébergement"))+(x.retard?" · paiement en retard":"")+'</span><br><select data-dm-ab aria-label="Abonnement de '+e(x.domaine)+'">'+[["auto","Automatique"],["actif","Forcer : actif"],["inactif","Forcer : inactif"]].map(o=>'<option value="'+o[0]+'"'+((x.force||"auto")===o[0]?" selected":"")+'>'+o[1]+'</option>').join("")+'</select></td>'+
'<td>'+e(usd(x.prix_usd))+(x.compris?'<br><span class="mut small">compris (.ca)</span>':'')+'</td><td class="small">'+(x.rappels.length?x.rappels.map(z=>e(z.seuil)+" j : client "+e(z.client||"—")+", LMS "+e(z.lms||"—")).join("<br>"):'<span class="mut">aucun</span>')+'</td></tr>').join("")+'</table>':'<p class="m">Aucun domaine de client.</p>'}
if(!r.ok){$("rt-maj").textContent=r.erreur||"Retours indisponibles.";return}
const f=r.fichiers||[];$("rt-maj").textContent=(r.github?"Dossier "+r.dossier+" lu aux 5 minutes ("+r.lot+" nouveau fichier par passage)":"GITHUB_TOKEN pas encore branché : les retours ne sont pas lus")+" · "+f.filter(x=>x.etat==="rejete"||x.etat==="erreur").length+" rejeté(s) ou en erreur sur les "+f.length+" derniers";
$("rt-l").innerHTML=f.length?'<table><tr><th>Fichier</th><th>Type</th><th>État</th><th>Mis à jour</th><th>Détail</th></tr>'+f.map(x=>'<tr><td class="det">'+e(x.chemin.replace(/^retours\//,""))+'</td><td>'+e(TY[x.type]||x.type||"—")+'</td><td><span class="p '+(SE[x.etat]||"")+'">'+e(x.etat)+'</span>'+(x.essais>1?' <span class="mut small">'+e(x.essais)+' essais</span>':'')+(x.etat!=="en_cours"&&!x.supprime?' <span class="mut small">pas encore supprimé</span>':'')+'</td><td class="small">'+e(dt(x.maj))+'</td><td class="det small">'+e(x.detail||"")+'</td></tr>').join("")+'</table>':'<p class="m">Aucun retour reçu pour l\'instant.</p>';
const t=r.traces||[];$("rt-t").innerHTML=t.length?'<table><tr><th>Trace</th><th>Client</th><th>Quoi</th><th>Courriel ou état</th><th>Date</th></tr>'+t.map(x=>'<tr><td>'+e(TY[x.type]||x.type)+'</td><td>'+e(x.demande||x.site_id||"")+'</td><td class="det small">'+(x.type==="livraison"?e(x.service+" · "+x.mois)+'<br>'+e(String(x.donnees.resume||"").slice(0,160)):x.donnees.apercu?'<a href="'+e(x.donnees.apercu)+'" target="_blank" rel="noopener">'+e(x.donnees.apercu)+'</a>'+(x.donnees.ronde?' · série '+e(x.donnees.ronde):''):x.type==="en_ligne"?'<a href="'+e(x.donnees.url)+'" target="_blank" rel="noopener">'+e(x.donnees.url)+'</a> · domaine jusqu\'au '+e(x.donnees.domaine_expire_le||"?"):x.type==="acces"?e(x.service+" : "+x.donnees.statut+(x.donnees.note?" · "+x.donnees.note:"")):'')+'</td><td>'+e(x.etat||"—")+'</td><td class="small">'+e(dt(x.maj))+'</td></tr>').join("")+'</table>':''}
$("rt").addEventListener("change",async ev=>{const s=ev.target.closest("[data-dm-ab]");if(!s)return;const id=s.closest("[data-dm]").dataset.dm;s.disabled=true;const j=await api("/admin/domaines",{site_id:id,abonnement:s.value});s.disabled=false;occupe=false;msg(j.ok?"Abonnement enregistré : les rappels suivront ce statut.":(j.erreur||"Erreur."));charger()});
$("rt").addEventListener("click",async ev=>{if(ev.target.id!=="rt-go")return;const b=ev.target;b.disabled=true;const j=await api("/admin/retours",{traiter:true});b.disabled=false;if(!j.ok){msg(j.erreur||"Erreur.");return}const x=j.bilan||{};msg(x.saute?"GITHUB_TOKEN pas branché.":x.erreur?"GitHub : "+x.erreur:(x.fichiers||0)+" fichier(s) dans retours/ · "+(x.traites||0)+" appliqué(s), "+(x.rejetes||0)+" rejeté(s), "+(x.attente||0)+" en attente");charger()});
$("rt").addEventListener("focusin",ev=>{if(ev.target.matches("select"))occupe=true});$("rt").addEventListener("focusout",ev=>{if(ev.target.matches("select"))occupe=false});
new MutationObserver(()=>setTimeout(charger,50)).observe($("app"),{attributes:true,attributeFilter:["hidden"]});
setInterval(()=>{if(document.visibilityState==="visible")charger()},60000);setTimeout(charger,50);
}
</script>
<!-- Conservation et destruction des renseignements (/admin/conservation) : section chargée avec la même clé -->
<script>
{
const e=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const $=id=>document.getElementById(id);
const cle=()=>{try{return localStorage.getItem("lms-admin")||sessionStorage.getItem("lms-admin")||""}catch(x){return ""}};
let tt=0;const msg=t=>{const b=$("toast");b.textContent=t;b.classList.add("on");clearTimeout(tt);tt=setTimeout(()=>b.classList.remove("on"),6000)};
async function api(u,b){const r=await fetch(u,{method:b?"POST":"GET",headers:Object.assign({Authorization:"Bearer "+cle()},b?{"Content-Type":"application/json"}:{}),body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(x){}j.status=r.status;return j}
const dt=x=>x?new Date(x).toLocaleString("fr-CA",{timeZone:"America/Toronto",dateStyle:"medium",timeStyle:"short"}):"";
const jr=x=>x?new Date(x).toLocaleDateString("fr-CA",{timeZone:"America/Toronto",dateStyle:"medium"}):"";
const GH={fait:"retirés du dépôt",simulation:"seraient retirés (simulation)",rien:"rien à retirer",rien_a_faire:"pas de ménage aujourd'hui",pas_branche:"GITHUB_TOKEN pas branché",reporte:"reporté au prochain passage",erreur:"erreur",garde_fou:"garde-fou : rien retiré"};
const RA={non_retenue:"demande non retenue, 12 mois",fermee:"dossier fermé depuis 30 jours"};
const AV={simulation:"avis qui serait envoyé (simulation : rien n'est envoyé)",envoye:"avis envoyé",en_file:"avis en file (plafond du jour) : part demain",echec:"courriel refusé par ZeptoMail",erreur:"erreur : nouvel essai au prochain passage",sans_courriel:"contact sans courriel : aucun avis possible",pas_active:"courriels pas branchés : nouvel essai au prochain passage",deja_pris:"déjà pris par un autre passage"};
const liste=(t,l,f)=>'<div class="cs-b"><h3>'+e(t)+' ('+l.length+')</h3>'+(l.length?'<ul>'+l.map(x=>'<li>'+f(x)+'</li>').join("")+'</ul>':'<p class="m" style="margin:0">Aucun.</p>')+'</div>';
let SIM=true;
function rendre(j){SIM=j.simulation;const r=j.regles||{},b=j.bilan;
$("cs-maj").innerHTML=(j.simulation?'<span class="p open">Simulation</span> rien n\'est détruit ni fermé : le bilan montre ce qui le serait. Pour passer en réel : CONSERVATION_SIMULATION = "0" dans wrangler.toml, puis déployer.':'<span class="p paid">Actif</span> les durées de la politique sont appliquées chaque jour à 07 h 17 UTC.')+(b?' · Dernier passage : '+e(dt(b.quand)):' · Aucun passage encore.');
const regles='<div class="cs-b"><h3>Durées appliquées</h3><ul><li>Demande non retenue : détruite '+e(r.demande_jours)+' jours après sa réception.</li><li>Dossier client livré, sans abonnement actif : fermé après '+e(r.fermeture_jours)+' jours sans activité ('+e(r.abandon_jours)+' jours s\'il n\'est pas livré), puis détruit '+e(r.destruction_jours)+' jours après la fermeture (aussi une fermeture faite à la main).</li><li>Factures et pièces comptables : gardées '+e(r.fiscal_ans)+' ans après la fin de l\'exercice (fin d\'exercice '+e(r.fin_exercice)+') ; pièces antérieures au '+e(jr(r.limite_fiscale))+' : détruites.</li><li>Dépôt de production : dossier d\'un client détruit retiré ; demande de modification retirée '+e(r.modification_jours)+' jours après sa fermeture.</li></ul></div>';
if(!b){$("cs-l").innerHTML=regles;return}
const v=b.simulation?"à détruire":"détruites",o=Object.entries(b.orphelins||{}),g=b.github||{};
$("cs-l").innerHTML=(b.restant?'<p class="m">Il en reste : la suite au prochain passage (lots bornés, plafond de 50 sous-requêtes).</p>':'')+
liste("Demandes "+v,b.detruites||[],x=>'<b>'+e(x.id)+'</b> · '+e(RA[x.raison]||x.raison)+(x.comptable?' · <span class="p paid">factures gardées '+e(r.fiscal_ans)+' ans</span>':''))+
liste(b.simulation?"Dossiers à fermer automatiquement":"Dossiers fermés automatiquement",b.fermetures||[],x=>'<b>'+e(x.id)+'</b> · '+(x.motif==="livre"?"livré":"sans activité")+' · dernière activité '+e(jr(x.derniere))+' · destruction '+e(r.destruction_jours)+' jours après la fermeture, avis au client '+e(r.avis_jours)+' jours avant')+
liste(b.simulation?"Avis de destruction qui seraient envoyés (14 jours avant)":"Avis de destruction au client (14 jours avant)",b.avis||[],x=>'<b>'+e(x.id)+'</b> · fermé le '+e(jr(x.ferme_le))+' · destruction à partir du '+e(jr(x.destruction))+' · '+e(AV[x.etat]||x.etat))+
liste(b.simulation?"Fermetures à la main à noter":"Fermetures à la main notées",b.fermetures_manuelles||[],x=>'<b>'+e(x)+'</b>')+
(b.rouverts&&b.rouverts.length?liste("Dossiers rouverts (rien n'est détruit)",b.rouverts,x=>'<b>'+e(x)+'</b>'):'')+
liste("Sites de dossiers "+v,b.sites||[],x=>'<code>'+e(x)+'</code>')+
liste("Archives comptables échues ("+v+")",b.archives_echues||[],x=>'<b>'+e(x)+'</b>')+
'<div class="cs-b"><h3>Lignes orphelines '+e(v)+'</h3>'+(o.length?'<ul>'+o.map(([t,n])=>'<li><code>'+e(t)+'</code> : '+e(n)+'</li>').join("")+'</ul>':'<p class="m" style="margin:0">Aucune.</p>')+'</div>'+
'<div class="cs-b"><h3>Dépôt de production (GitHub)</h3><p style="margin:0">'+e(GH[g.etat]||g.etat||"—")+(g.erreur?' · '+e(g.erreur):'')+(g.commit?' · commit <code>'+e(g.commit)+'</code>':'')+(g.derniere?' · dernière lecture '+e(dt(g.derniere)):'')+'</p>'+
((g.dossiers||[]).length||(g.modifications||[]).length?'<ul>'+(g.dossiers||[]).map(x=>'<li><code>clients/'+e(x)+'/</code></li>').join("")+(g.modifications||[]).map(x=>'<li><code>'+e(x)+'/</code></li>').join("")+'</ul>':'')+'</div>'+
(b.ancienne_purge?'<p class="m">Pendant la simulation, l\'ancienne purge continue : '+e(b.ancienne_purge)+'.</p>':'')+
'<p class="m">'+e((b.stats||{}).archives||0)+' archive(s) comptable(s) · '+e((b.stats||{}).dossiers_fermes||0)+' dossier(s) fermé(s) en attente de destruction · '+e((b.stats||{}).file_github||0)+' modification(s) en file pour le dépôt · '+e(b.sous_requetes)+' sous-requêtes au dernier passage.</p>'+regles}
async function charger(){if($("app").hidden||!cle()){$("cs").hidden=true;return}const j=await api("/admin/conservation");$("cs").hidden=false;if(!j.ok){$("cs-maj").textContent=j.erreur||"Conservation indisponible.";return}rendre(j)}
const VPID=/^LMS-\d{6}-[A-Z0-9]{4}$/,vpId=()=>($("vp-id").value||"").trim().toUpperCase();
$("vp-exp").addEventListener("click",async()=>{const brut=($("vp-id").value||"").trim(),perso=brut.includes("@"),id=perso?brut:vpId();if(!perso&&!VPID.test(id)){msg("Code de demande invalide (LMS-AAMMJJ-XXXX), ou courriel d'une personne.");return}
const r=await fetch(perso?"/admin/export?courriel="+encodeURIComponent(id):"/admin/export?demande="+encodeURIComponent(id),{headers:{Authorization:"Bearer "+cle()}});
if(!r.ok){let j={};try{j=await r.json()}catch(x){}msg(j.erreur||"Exportation impossible.");return}
const u=URL.createObjectURL(await r.blob()),a=document.createElement("a");a.href=u;a.download=perso?"export-personne.json":"export-"+id+".json";document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),2000);msg("Exportation "+(perso?"de la personne (rendez-vous, espace client, formulaires, désabonnements)":"de "+id)+" téléchargée : à relire avant de la remettre.")});
$("vp-det").addEventListener("click",async()=>{const id=vpId();if(!VPID.test(id)){msg("Code de demande invalide (LMS-AAMMJJ-XXXX).");return}
const t=prompt("Détruire TOUT DE SUITE la demande "+id+" et tout ce qui s'y rattache (soumission, questionnaire, photos, site et ses fonctions, dossier de production) ? Seules les factures restent (lois fiscales). C'est définitif.\n\nPour confirmer, retapez le code de la demande :");
if(t===null)return;if(t.trim().toUpperCase()!==id){msg("Code différent : rien n'est détruit.");return}
const b=$("vp-det");b.disabled=true;const j=await api("/admin/detruire",{demande:id,confirmation:t.trim().toUpperCase()});b.disabled=false;
msg(j.ok?"Demande "+id+" détruite"+(j.garde&&j.garde.factures?" ; "+j.garde.factures+" facture(s) gardée(s) (lois fiscales)":"")+(j.github&&j.github.file?" ; dépôt de production : au prochain passage de la conservation.":"."):(j.erreur||"Erreur."));if(j.ok){$("vp-id").value="";charger()}});
$("cs-go").addEventListener("click",async()=>{if(!SIM&&!confirm("Mode réel : ce passage détruit pour de vrai ce qui est arrivé à échéance. Continuer ?"))return;const b=$("cs-go");b.disabled=true;const j=await api("/admin/conservation",{passer:true});b.disabled=false;msg(j.ok?"Passage fait"+(j.bilan&&j.bilan.simulation?" (simulation : rien n'est détruit).":"."):(j.erreur||"Erreur."));charger()});
new MutationObserver(()=>setTimeout(charger,50)).observe($("app"),{attributes:true,attributeFilter:["hidden"]});
setTimeout(charger,50);
}
</script></body></html>`;

export const PAGE_ADMIN = BRUT.replace(/__URL_CENTRE__/g, URL_CENTRE);
