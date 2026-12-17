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
:root{color-scheme:light dark;--bg:light-dark(#F7F7F5,#0F0F11);--side:light-dark(#F0EFEC,#151517);--card:light-dark(#FFFFFF,#1B1B1E);--hov:light-dark(#F3F2EF,#232327);--ink:light-dark(#18181B,#EDEDEF);--mut:light-dark(#6B6B73,#9C9CA5);--line:light-dark(#E6E4DF,#2A2A2F);--ac:#FF5B23;--acd:light-dark(#C2410C,#FF7A4D);--acs:light-dark(#FFF1EB,#2A1A14);--p1:#E5484D;--p3:#3E63DD;--ok:light-dark(#18794E,#3DD68C);--oks:light-dark(#E9F6EF,#132A1F);--warn:light-dark(#AD5700,#FFB224);--sh:0 1px 2px rgba(0,0,0,.05),0 6px 24px -10px rgba(0,0,0,.18)}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 Inter,system-ui,sans-serif;overflow-x:clip}
a{color:var(--acd)}button,input,select{font:inherit;color:inherit}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
header{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:14px clamp(16px,4vw,32px);border-bottom:1px solid var(--line);background:var(--side)}
.logo{display:flex;align-items:center;gap:10px;font-weight:700;text-decoration:none;color:var(--ink)}.logo i{width:26px;height:26px;border-radius:7px;background:var(--ac);display:inline-block}
.btn{display:inline-flex;align-items:center;gap:6px;min-height:38px;padding:0 14px;border-radius:9px;border:1px solid var(--line);background:var(--card);color:var(--ink);font-weight:600;font-size:14px;text-decoration:none;cursor:pointer}
.btn:hover{background:var(--hov)}.btn.pri{background:var(--ink);color:var(--bg);border-color:var(--ink)}.btn:disabled{opacity:.45;cursor:default}
.btn:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--ac);outline-offset:2px}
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
.st{display:inline-block;margin-left:8px;padding:1px 9px;border-radius:99px;font-size:12px;font-weight:600;background:var(--hov);vertical-align:2px}.st.nouvelle{background:var(--acs);color:var(--acd)}.st.client{background:var(--oks);color:var(--ok)}
.m{color:var(--mut);font-size:13px;margin:4px 0 10px;overflow-wrap:anywhere}
.li{list-style:none;margin:0 0 10px;padding:10px 12px;border-radius:10px;background:var(--bg);font-size:14px}.li li{display:flex;justify-content:space-between;gap:10px;padding:2px 0}.li li.t{border-top:1px solid var(--line);margin-top:4px;padding-top:6px;font-weight:600}.li li span:last-child{white-space:nowrap}
.f{font-size:13.5px;margin:4px 0;display:flex;gap:8px;align-items:center;flex-wrap:wrap}.p{display:inline-block;padding:1px 8px;border-radius:99px;font-size:12px;font-weight:600;background:var(--hov)}
.p.paid,.p.active{background:var(--oks);color:var(--ok)}.p.open,.p.draft{background:var(--acs);color:var(--acd)}.p.echec,.p.void,.p.uncollectible,.p.past_due,.p.canceled{background:light-dark(#FDECEC,#2A1517);color:var(--p1)}
.a{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px}.a select{height:38px;border-radius:9px;border:1px solid var(--line);background:var(--card);padding:0 8px;font-size:15px}
.w{color:var(--p1);font-size:13.5px;margin:6px 0}details{margin-top:10px;font-size:13.5px}summary{cursor:pointer;color:var(--mut)}pre{white-space:pre-wrap;font-size:12px;background:var(--bg);padding:10px;border-radius:8px;max-height:260px;overflow:auto}
.aj summary{color:var(--ink);font-weight:500}.ajl{display:flex;gap:6px;margin:6px 0;flex-wrap:wrap}.ajl input{height:40px;border:1px solid var(--line);border-radius:8px;background:var(--bg);padding:0 10px;font-size:16px}.ajn{flex:1;min-width:180px}.ajm{width:130px}.small{font-size:12.5px}.mut{color:var(--mut)}
.lien{background:none;border:0;color:var(--acd);text-decoration:underline;cursor:pointer;padding:0;font:inherit}.btn.so{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.vide{text-align:center;color:var(--mut);padding:40px 10px;background:var(--card);border:1px dashed var(--line);border-radius:14px}
#toast{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);background:var(--ink);color:var(--bg);padding:10px 16px;border-radius:10px;font-size:14px;max-width:min(560px,92vw);box-shadow:var(--sh);visibility:hidden}#toast.on{visibility:visible}
</style>
<div id="l"></div>
</div>
<div id="toast" role="status"></div>
</main>
<script>
{
const S=["nouvelle","maquette","soumission","client","fermee"],SN={nouvelle:"Nouvelle",maquette:"Maquette",soumission:"Soumission",client:"Client",fermee:"Fermée"};
const T={depot:"Dépôt 50 %",solde:"Solde",complet:"Paiement complet",abonnement:"Forfaits mensuels",mensuel:"Mensualité",autre:"Facture"};
const FS={open:"À payer",paid:"Payée",echec:"Paiement échoué",void:"Annulée",uncollectible:"Irrécouvrable",active:"Actif",canceled:"Annulé",past_due:"En retard",draft:"Brouillon",incomplete:"Incomplet"};
const e=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const $m=x=>Number(x||0).toLocaleString("fr-CA",{style:"currency",currency:"CAD"});
const el=id=>document.getElementById(id);
let K="",D=[],F="actives",Q="",STRIPE=false,SYNC=null,MAIL=false,PROD=null,MAILV=null;
try{K=localStorage.getItem("lms-admin")||sessionStorage.getItem("lms-admin")||""}catch(x){}
el("retour").href="__URL_CENTRE__";
function garder(k,m){try{localStorage.removeItem("lms-admin");sessionStorage.removeItem("lms-admin");(m?localStorage:sessionStorage).setItem("lms-admin",k)}catch(x){}}
function oublier(){try{localStorage.removeItem("lms-admin");sessionStorage.removeItem("lms-admin")}catch(x){}}
let tt=0;function toast(t){const b=el("toast");b.textContent=t;b.classList.add("on");clearTimeout(tt);tt=setTimeout(()=>b.classList.remove("on"),5000)}
async function api(u,b){const r=await fetch(u,{method:b?"POST":"GET",headers:Object.assign({Authorization:"Bearer "+K},b?{"Content-Type":"application/json"}:{}),body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(x){}j.status=r.status;return j}
function montrer(conn){el("login").hidden=conn;el("app").hidden=!conn;el("out").hidden=!conn}
async function charger(){const j=await api("/admin/demandes");if(j.status===401){oublier();K="";montrer(false);el("err").textContent=D.length?"Session expirée : entre ta clé de nouveau.":"Clé invalide.";return false}
if(!j.ok){toast(j.erreur||"Erreur de chargement.");return false}
D=j.demandes||[];STRIPE=!!j.stripe;SYNC=j.sync||null;MAIL=!!j.courriel;MAILV=j.courriel_verif||null;PROD=j.production||null;montrer(true);rendre();svCharger();return true}
const actif=f=>f.statut!=="void";
function stats(){const fs=D.flatMap(d=>d.factures||[]);const m=new Date();
const paye=fs.filter(f=>f.statut==="paid"&&f.type!=="abonnement").reduce((t,f)=>t+(+f.montant||0),0);
const ouvert=fs.filter(f=>(f.statut==="open"||f.statut==="echec")&&f.type!=="abonnement").reduce((t,f)=>t+(+f.montant||0),0);
const mens=fs.filter(f=>f.type==="abonnement"&&(f.statut==="active"||f.statut==="past_due")).reduce((t,f)=>t+(+f.montant||0),0);
const nv=D.filter(d=>d.statut==="nouvelle").length,cours=D.filter(d=>d.statut==="maquette"||d.statut==="soumission").length;
return [["hl",nv,"Nouvelles à traiter"],["",cours,"En maquette ou soumission"],["",D.filter(d=>d.statut==="client").length,"Clients"],["",$m(ouvert),"Factures à payer"],["",$m(paye),"Encaissé (taxes incl.)"],["",$m(mens)+" /mois","Forfaits actifs (avant taxes)"]]}
function filtre(d){if(F==="actives"&&d.statut==="fermee")return false;if(F!=="actives"&&F!=="toutes"&&d.statut!==F)return false;if(!Q)return true;const h=(d.entreprise+" "+d.nom+" "+d.contact+" "+d.id).toLowerCase();return h.includes(Q)}
function carte(d){const fs=d.factures||[],a=t=>fs.some(f=>f.type===t&&actif(f)),c=d.calcul||{},site=c.site,ms=c.mensuels||[];
const em=/@/.test(d.contact),ct=em?'<a href="mailto:'+e(d.contact)+'">'+e(d.contact)+'</a>':'<a href="tel:'+e(String(d.contact).replace(/[^\d+]/g,""))+'">'+e(d.contact)+'</a>';
const lignes=(c.lignes||[]).map(l=>'<li><span>'+e(l.nom)+'</span><span>'+e($m(l.montant))+'</span></li>').join("")+(c.lignes&&c.lignes.length?'<li class="t"><span>Total avant taxes</span><span>'+e($m(c.total))+'</span></li>':"")+ms.map(x=>'<li><span>'+e(x.nom)+'</span><span>'+e($m(x.montant))+' /mois</span></li>').join("");
const so=d.soumission,dt=x=>new Date(x).toLocaleDateString("fr-CA",{dateStyle:"long"});
const soTxt=so?'<p class="f"><span class="p '+(so.statut==="acceptee"?"paid":so.expiree?"void":"open")+'">'+(so.statut==="acceptee"?"Acceptée":so.expiree?"Expirée":"Envoyée")+'</span>Soumission en ligne · '+(so.statut==="acceptee"?"acceptée le "+e(dt(so.accepte_le)):"valide jusqu'au "+e(dt(so.expire)))+' · <a href="'+e(so.url)+'" target="_blank" rel="noopener">voir</a> · <button class="lien" data-copie="'+e(so.url)+'">copier le lien</button></p>':"";
const verrou=fs.some(f=>f.type!=="abonnement"&&f.type!=="mensuel"&&f.statut!=="void")||(so&&so.statut==="acceptee"),aj=d.ajustements||[];
const ajHtml=(c.lignes&&c.lignes.length)?'<details class="aj"'+(aj.length?' open':'')+'><summary>Ajuster le prix (option « dès », supplément ou rabais)'+(aj.length?' · '+aj.length+' ajustement'+(aj.length>1?'s':''):'')+'</summary>'+(verrou?'<p class="small mut">Prix verrouillé : la soumission est acceptée ou une facture existe.</p>':'<div data-aj>'+(aj.length?aj:[{nom:"",montant:""}]).map(x=>'<div class="ajl"><input class="ajn" placeholder="Ex. : Modèle 3D, deuxième objet" value="'+e(x.nom)+'" maxlength="120" aria-label="Description"><input class="ajm" type="number" step="0.01" placeholder="+ ou − $" value="'+e(x.montant)+'" aria-label="Montant avant taxes"><button class="lien" data-ajx>retirer</button></div>').join("")+'</div><div class="a"><button class="btn" data-ajplus>+ Ligne</button><button class="btn pri" data-ajok>Enregistrer</button></div><p class="small mut">Montant avant taxes, négatif pour un rabais. Repris dans la soumission en ligne et les factures.</p>')+'</details>':"";
const kitOk=p0=>p0&&p0.marque&&p0.marque.forfait==="kit"&&p0.marque.design,paye=fs.some(f=>(f.type==="depot"||f.type==="complet")&&f.statut==="paid");
const kitTxt=kitOk(d.donnees)&&so?'<p class="f"><span class="p '+(paye?"paid":"open")+'">'+(paye?"Prêt":"Après paiement")+'</span>Kit de marque · <a href="'+e(so.url)+'/kit" target="_blank" rel="noopener">page de téléchargement</a> · <button class="lien" data-copie="'+e(so.url)+'/kit">copier le lien</button></p>':"";
const dp=d.depart,estSite=d.donnees&&d.donnees.depart&&d.donnees.depart!=="marque";
const depTxt=estSite&&so&&paye?'<p class="f"><span class="p '+(dp&&dp.soumis?"paid":"open")+'">'+(dp&&dp.soumis?"Reçu":dp?"Brouillon":"À remplir")+'</span>Questionnaire de démarrage'+(dp&&dp.soumis?' · '+e(new Date(dp.soumis).toLocaleDateString("fr-CA"))+' · '+(dp.photos||0)+' photo'+((dp.photos||0)>1?"s":""):"")+' · <a href="'+e(so.url)+'/depart" target="_blank" rel="noopener">ouvrir</a> · <button class="lien" data-copie="'+e(so.url)+'/depart">copier le lien</button></p>':"";
const b=[];if(c.lignes&&c.lignes.length&&(!so||so.expiree))b.push('<button class="btn so" data-so>'+(so?"Nouvelle soumission en ligne":"Créer la soumission en ligne")+'</button>');if(site){b.push('<button class="btn" data-f="depot" '+(a("depot")||!STRIPE?"disabled":"")+'>Facturer le dépôt (50 %)</button>');b.push('<button class="btn" data-f="solde" '+(a("solde")||!a("depot")||!STRIPE?"disabled":"")+'>Facturer le solde</button>')}else if(c.lignes&&c.lignes.length){b.push('<button class="btn" data-f="complet" '+(a("complet")||!STRIPE?"disabled":"")+'>Facturer la commande</button>')}
if(ms.length)b.push('<button class="btn" data-ab '+(a("abonnement")||!STRIPE?"disabled":"")+'>Démarrer les forfaits mensuels</button>');
const ajT=(c.lignes||[]).filter(l=>l.ajustement).reduce((t,l)=>t+l.montant,0),base=c.total!=null?Math.round((c.total-ajT)*100)/100:null;
const ecart=base!=null&&d.total!=null&&Math.abs(base-d.total)>.01?'<p class="w">Le site a affiché '+e($m(d.total))+', le catalogue donne '+e($m(base))+' avant taxes : la facture utilisera le prix du catalogue.</p>':"";
const p=d.donnees||{};
return '<article class="c" data-id="'+e(d.id)+'"><div class="top"><div><b>'+e(d.entreprise)+'</b><span class="st '+e(d.statut)+'">'+e(SN[d.statut]||d.statut)+'</span></div><div class="amt">'+(c.total!=null?e($m(c.total)):"—")+'<small>avant taxes'+(d.mensuel?" · "+e($m(d.mensuel))+" /mois":"")+'</small></div></div>'+
'<div class="m">'+e(d.nom)+' · '+ct+' · '+e(d.region==="ON"?"Ontario":"Québec")+' · reçue le '+e(new Date(d.recu).toLocaleString("fr-CA",{dateStyle:"long",timeStyle:"short"}))+' · '+e(d.id)+'</div>'+
(c.erreur?'<p class="w">'+e(c.erreur)+'</p>':"")+ecart+(lignes?'<ul class="li">'+lignes+'</ul>':"")+ajHtml+soTxt+kitTxt+depTxt+
fs.map(f=>'<p class="f"><span class="p '+e(f.statut)+'">'+e(FS[f.statut]||f.statut)+'</span>'+e(T[f.type]||f.type)+' · '+e($m(f.montant))+(f.type==="abonnement"?" /mois avant taxes":" taxes incl.")+(f.numero?' · '+e(f.numero):'')+(f.url?' · <a href="'+e(f.url)+'" target="_blank" rel="noopener">page de paiement</a>':'')+'</p>').join("")+
'<div class="a"><select data-st aria-label="Statut de la demande">'+S.map(s=>'<option value="'+s+'"'+(s===d.statut?' selected':'')+'>'+SN[s]+'</option>').join("")+'</select>'+b.join("")+'</div>'+
'<details><summary>Message et détails</summary>'+(p.metier?'<p><b>Point de départ :</b> '+e(p.metier)+'</p>':"")+(p.domaine?'<p><b>Domaine souhaité :</b> '+e(p.domaine)+'</p>':"")+(p.message?'<p><b>Message :</b> '+e(p.message)+'</p>':"")+'<pre>'+e(JSON.stringify(p,null,2))+'</pre></details></article>'}
function rendre(){const fs=D.flatMap(d=>d.factures||[]);
el("maj").textContent=D.length+" demande"+(D.length>1?"s":"")+" · mis à jour à "+new Date().toLocaleTimeString("fr-CA",{hour:"2-digit",minute:"2-digit"});
el("kpi").innerHTML=stats().map(([c,v,t])=>'<div class="'+c+'"><b>'+e(v)+'</b><span>'+e(t)+'</span></div>').join("");
const sy=!STRIPE?'<i class="w"></i>Stripe n\'est pas branché : ajoute STRIPE_KEY dans Cloudflare pour activer la facturation.':SYNC&&SYNC.a_jour?'<i class="ok"></i>Stripe branché · catalogue synchronisé':'<i class="w"></i>Stripe branché · synchronisation du catalogue en cours (automatique, aux 5 minutes)';
const ml=MAIL&&MAILV&&!MAILV.ok?' · <i class="w"></i>Courriels : échec de l\'envoi ('+e(String(MAILV.status||""))+' '+e(MAILV.detail||"")+'), nouvel essai automatique aux 6 h <button class="btn" id="ct" style="min-height:30px;padding:0 10px;font-size:13px">Réessayer</button>':MAIL?' · <i class="ok"></i>Courriels automatiques branchés <button class="btn" id="ct" style="min-height:30px;padding:0 10px;font-size:13px">Envoyer un courriel test</button>':' · <i class="w"></i>Courriels automatiques pas encore branchés : colle ZEPTO_TOKEN dans Cloudflare';
const pr=PROD?(PROD.branche?' · <i class="ok"></i>File de production branchée'+(PROD.en_attente?" ("+PROD.en_attente+" fichier"+(PROD.en_attente>1?"s":"")+" en attente)":""):(PROD.en_attente?' · <i class="w"></i>'+PROD.en_attente+' fichier'+(PROD.en_attente>1?"s":"")+' en attente : colle GITHUB_TOKEN pour la file de production':'')):"";
el("z").innerHTML=pr+sy+(STRIPE?' <button class="btn" id="sy" style="min-height:30px;padding:0 10px;font-size:13px">Synchroniser maintenant</button>':"")+ml;
const n=s=>D.filter(d=>d.statut===s).length;
const CN={nouvelle:"Nouvelles",maquette:"Maquettes",soumission:"Soumissions",client:"Clients",fermee:"Fermées"};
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
const sb=ev.target.closest("[data-so]");if(sb){sb.disabled=true;const id=sb.closest(".c").dataset.id;const j=await api("/admin/soumission",{id});if(!j.ok){toast(j.erreur||"Erreur.");sb.disabled=false;return}
try{await navigator.clipboard.writeText(j.url);toast("Soumission créée et lien copié : envoie-le au client. Il l'accepte en ligne et paie le dépôt.")}catch(x){prompt("Soumission créée. Copie ce lien pour le client :",j.url)}charger();return}
const bt=ev.target.closest("[data-f],[data-ab]");if(!bt)return;const id=bt.closest(".c").dataset.id,ab=bt.dataset.ab!==undefined;
const q=ab?"Démarrer les forfaits mensuels de "+id+" ? Stripe enverra une facture au client chaque mois.":"Créer et envoyer la facture « "+bt.textContent+" » pour "+id+" ? Stripe l'enverra au client par courriel.";if(!confirm(q))return;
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
'<div class="a"><label class="mut">Domaine expire le <input type="date" data-svexp value="'+e(s.domaine_expire||"")+'"></label>'+(s.domaine&&s.actif?'<button class="btn" data-svon="'+(s.surveiller?0:1)+'">'+(s.surveiller?"Couper la surveillance":"Activer la surveillance")+'</button>':'')+'</div></div>'}).join("")}
el("svl").addEventListener("change",async ev=>{const i=ev.target.closest("[data-svexp]");if(!i)return;const id=i.closest("[data-sv]").dataset.sv;i.blur();const j=await api("/admin/surveillance",{id,domaine_expire:i.value||null});toast(j.ok?(i.value?"Date d'expiration du domaine enregistrée : rappel 30 jours puis 7 jours avant.":"Date d'expiration retirée."):(j.erreur||"Erreur."));svCharger()});
el("svl").addEventListener("click",async ev=>{const b=ev.target.closest("[data-svon]");if(!b)return;const id=b.closest("[data-sv]").dataset.sv,on=b.dataset.svon==="1";if(!on&&!confirm("Couper la surveillance de ce site ? Plus d'alerte de panne ni de rapport mensuel au client."))return;b.disabled=true;const j=await api("/admin/surveillance",{id,surveiller:on});toast(j.ok?(on?"Surveillance activée.":"Surveillance coupée."):(j.erreur||"Erreur."));svCharger()});
/* ---- fin de la surveillance ---- */
setInterval(()=>{if(K&&!SALE&&!el("app").hidden&&document.visibilityState==="visible"&&!(document.activeElement&&el("l").contains(document.activeElement)&&document.activeElement.tagName==="INPUT"))charger()},60000);
if(K)charger();else montrer(false);
}
</script></body></html>`;

export const PAGE_ADMIN = BRUT.replace(/__URL_CENTRE__/g, URL_CENTRE);
