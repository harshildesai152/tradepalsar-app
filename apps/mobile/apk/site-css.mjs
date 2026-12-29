// Makes the styles of the website's pages: Tailwind with the website's globals.css, then its public/style.css.
//   node site-css.mjs out.css
// They hold for everything inside .tp-site and for nothing else in the app. ":where" adds no strength, so among
// themselves the rules win and lose as they do on the website.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

const dir = resolve("web/site");
const ROOT = /^(?:html|body|:root|:host)(?![\w-])/;
const inside = {
  postcssPlugin: "only-inside-the-website-pages",
  Once(css) {
    css.walkAtRules("import", (r) => { r.remove(); }); // typefaces from Google: the app has its own
    css.walkRules((rule) => {
      if (/keyframes$/.test(rule.parent.name || "")) return;
      rule.selectors = rule.selectors.map((s) => (ROOT.test(s) ? s.replace(ROOT, ".tp-site") : `:where(.tp-site) ${s}`));
    });
  },
};
const make = async (file, plugins) => {
  const from = `${dir}/styles/${file}`;
  return (await postcss(plugins).process(readFileSync(from, "utf8"), { from })).css;
};
const tw = await make("globals.css", [tailwind({ base: dir, optimize: { minify: true } })]);
const own = (await postcss([inside]).process(tw, { from: undefined })).css;
writeFileSync(process.argv[2], `${own}\n${await make("style.css", [inside])}`);
