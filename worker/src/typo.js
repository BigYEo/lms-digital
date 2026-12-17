/**
 * LMS Digital — typographie québécoise (OQLF) du serveur : mêmes règles que les pages (tools/build.py) et le navigateur
 * (assets/js/typo.js), une seule liste dans data/typo.json. Espace insécable (U+00A0, la seule du site) avant « : ; ? ! »
 * et « » », après « « », entre un nombre et « $ », « % », « h » ou « min », dans les milliers (1 299 $), dans « 9 h 30 » et
 * après « dès » devant un nombre ; l'espace fine U+202F (Intl) devient U+00A0.
 *
 *   typoTexte(texte)  courriels en texte brut (objet et corps) : appliqué à la sortie, dans envoyerZepto (index.js) ;
 *   typoHtml(html)    pages : seulement le texte entre les balises (balises, attributs, <script>, <style>, <textarea> et
 *                     commentaires restent tels quels) ; appliqué à la sortie de fetch (index.js) à toute réponse text/html.
 * Une seule expression compilée au chargement, un seul passage : quelques dizaines de microsecondes pour une page.
 * Le texte écrit par les scripts des pages (dans le navigateur) n'y passe pas : ses espaces insécables sont écrites à la main.
 * Tout finit dans un seul fichier (assembler.mjs) : noms de niveau module préfixés typo / TYPO_.
 */
/* typo:regles (copie de data/typo.json écrite par python3 tools/build.py : ne pas modifier ici) */
const TYPO_REGLES = [{"avant": "", "apres": "[:;?!\u00bb]"}, {"avant": "\u00ab", "apres": ""}, {"avant": "[0-9]", "apres": "[$%]"}, {"avant": "[0-9]", "apres": "[0-9]{3}(?![0-9])"}, {"avant": "[0-9]", "apres": "(?:h|min)(?![0-9A-Za-z\u00c0-\u00ff])"}, {"avant": "[0-9][ \u00a0\u202f]h", "apres": "[0-9]{2}(?![0-9])"}, {"avant": "d\u00e8s", "apres": "[0-9]"}];
/* /typo:regles */
export const TYPO_NB = "\u00a0";
const TYPO_SAUTER = "(<script\\b[\\s\\S]*?</script>|<style\\b[\\s\\S]*?</style>|<textarea\\b[\\s\\S]*?</textarea>|<!--[\\s\\S]*?-->|<[^>]*>)";
const typoMotif = rr => "\u202f" + (rr.length ? "| (?:" + rr.map(r => (r.avant ? "(?<=" + r.avant + " )" : "") + (r.apres ? "(?=" + r.apres + ")" : "")).join("|") + ")" : "");
const TYPO_T = new RegExp(typoMotif(TYPO_REGLES), "g"), TYPO_H = new RegExp(TYPO_SAUTER + "|" + typoMotif(TYPO_REGLES), "g");
const typoBalise = (m, b) => b || TYPO_NB;
export const typoTexte = t => (typeof t === "string" ? t : String(t ?? "")).replace(TYPO_T, TYPO_NB);
export const typoHtml = h => (typeof h === "string" ? h : String(h ?? "")).replace(TYPO_H, typoBalise);
export const TYPO_REGLES_COPIE = TYPO_REGLES;          // pour node worker/test.mjs : la copie doit être celle de data/typo.json
/**
 * Les mêmes règles pour le texte écrit dans le navigateur par les scripts du serveur (widget de clavardage, panier, pages du
 * questionnaire, de l'accès aux comptes, de la Trousse et des rendez-vous) : à insérer au début d'un script (ES5), définit
 * lmsFr(texte). Navigateur sans regard arrière (Safari avant 16.4) : seulement les règles sans « avant », jamais d'erreur.
 */
const typoAscii = s => s.replace(/[\u007f-\uffff]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
export const TYPO_CLIENT = "var lmsFr = (function () { var R = null, M = " + typoAscii(JSON.stringify([typoMotif(TYPO_REGLES), typoMotif(TYPO_REGLES.filter(r => !r.avant))]))
  + '; for (var i = 0; i < M.length && !R; i++) try { R = new RegExp(M[i], "g"); } catch (e) {} return function (t) { t = t == null ? "" : String(t); return R ? t.replace(R, "\\u00a0") : t; }; })();';
