// Assemble le Worker en un seul fichier (stripe.js et les JSON intégrés).
// Sert aux tests (node test.mjs) et à bundle.mjs ; Cloudflare, lui, assemble tout seul au déploiement.
import { readFileSync } from "node:fs";

const lire = f => readFileSync(new URL(f, import.meta.url), "utf8");

export function assembler() {
  let src = lire("./src/index.js");
  const imp = /^import \{[^}]+\} from "\.\/stripe\.js";\n/m;
  if (!imp.test(src)) throw new Error("import de stripe.js introuvable dans index.js");
  const stripe = lire("./src/stripe.js").replace(/^export (?=(async )?function |const |class )/gm, "");
  src = src.replace(imp, () => "/* ---- stripe.js (intégré) ---- */\n" + stripe + "\n/* ---- fin de stripe.js ---- */\n");
  for (const nom of ["courriels", "catalogue"]) {
    const ligne = `import ${nom} from "../../data/${nom}.json";`;
    if (!src.includes(ligne)) throw new Error(`import de ${nom}.json introuvable dans index.js`);
    src = src.replace(ligne, () => `const ${nom} = ${JSON.stringify(JSON.parse(lire(`../data/${nom}.json`)))};`);
  }
  return src;
}
