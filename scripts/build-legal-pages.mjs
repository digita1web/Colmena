// Builds site/privacidad.html and site/terminos.html from docs/privacidad.md and docs/terminos.md, so
// the website says exactly what the documentation says. Run it after editing either document:
//   node scripts/build-legal-pages.mjs
// It reads the small Markdown those pages use: headings, paragraphs, lists, links and inline code.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const PAGES = [
  {
    slug: "privacidad",
    source: "docs/privacidad.md",
    title: "Privacidad de Colmena",
    description:
      "Qué pasa con tus datos cuando usas Colmena: no tiene servidores, ni cuentas, ni telemetría, y su modo privado cambia tus datos personales por marcas antes de que salgan de tu equipo.",
    other: ["terminos", "Términos"],
  },
  {
    slug: "guia-modo-privado",
    source: "docs/guia-modo-privado.md",
    title: "Guía del modo privado de Colmena",
    description:
      "Paso a paso, con clics: encender el modo privado de Colmena para que tus datos personales no salgan de tu equipo, y esconder tu IP con Tor.",
    other: ["privacidad", "Privacidad"],
  },
  {
    slug: "terminos",
    source: "docs/terminos.md",
    title: "Términos de uso de Colmena",
    description: "Términos de uso de Colmena, el agente de programación gratis y de código abierto con licencia Apache 2.0.",
    other: ["privacidad", "Privacidad"],
  },
];

const LINKS = {
  "terminos.md": "terminos.html",
  "privacidad.md": "privacidad.html",
  "guia-modo-privado.md": "guia-modo-privado.html",
  "../LICENSE": "https://github.com/digita1web/Colmena/blob/main/LICENSE",
  "../NOTICE": "https://github.com/digita1web/Colmena/blob/main/NOTICE",
};

const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const slugify = (text) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function inline(text) {
  return text
    .split(/(`[^`]+`)/)
    .map((part) => {
      if (part.startsWith("`") && part.endsWith("`")) return `<code>${escape(part.slice(1, -1))}</code>`;
      let html = escape(part).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
        const [file, anchor] = href.split("#");
        const target = LINKS[file] ?? file;
        return `<a href="${target}${anchor ? `#${anchor}` : ""}">${label}</a>`;
      });
      html = html.replace(
        /(^|[\s(])(https:\/\/[^\s)<]+[^\s)<.,])/g,
        (_, before, url) => `${before}<a href="${url}">${url.replace(/^https:\/\//, "")}</a>`
      );
      return html;
    })
    .join("");
}

function render(markdown) {
  let heading = "";
  let date = "";
  const body = [];
  let list = null;
  let paragraph = [];
  const flushParagraph = () => {
    if (paragraph.length) body.push(`<p>${inline(paragraph.join(" "))}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list) body.push(`<ul>\n${list.map((item) => `  <li>${inline(item)}</li>`).join("\n")}\n</ul>`);
    list = null;
  };
  let fence = null;
  for (const line of markdown.trim().split("\n")) {
    if (line.startsWith("```")) {
      if (fence === null) {
        flushParagraph();
        flushList();
        fence = [];
      } else {
        body.push(`<pre><code>${escape(fence.join("\n"))}</code></pre>`);
        fence = null;
      }
      continue;
    }
    if (fence !== null) {
      fence.push(line);
      continue;
    }
    if (line.startsWith("# ")) {
      heading = line.slice(2);
      continue;
    }
    if (!date && /^(Vigente|Available since)/.test(line)) {
      date = line;
      continue;
    }
    if (line.startsWith("## ")) {
      flushParagraph();
      flushList();
      const title = line.slice(3);
      body.push(`<h2 id="${slugify(title)}">${inline(title)}</h2>`);
      continue;
    }
    if (line.startsWith("- ")) {
      flushParagraph();
      (list ??= []).push(line.slice(2));
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }
    if (list) {
      list[list.length - 1] += ` ${line}`;
      continue;
    }
    paragraph.push(line);
  }
  flushParagraph();
  flushList();
  // The first paragraph after the date is the highlighted summary.
  if (body[0]?.startsWith("<p>")) body[0] = body[0].replace("<p>", '<p class="lede">');
  return { heading, date, body };
}

for (const page of PAGES) {
  const { heading, date, body } = render(fs.readFileSync(path.join(root, page.source), "utf8"));
  const current = (slug) => (page.slug === slug ? ' aria-current="page"' : "");
  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escape(page.title)}</title>
<meta name="description" content="${escape(page.description)}">
<link rel="canonical" href="https://digita1web.github.io/Colmena/${page.slug}.html">
<meta name="robots" content="index, follow">
<meta name="theme-color" content="#F5A30B">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="icon" href="favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,800&family=Instrument+Sans:wght@400;500;600&family=JetBrains+Mono:wght@400;600&display=swap">
<link rel="stylesheet" href="legal.css">
</head>
<body>

<header class="bar">
  <div class="wrap">
    <a class="brand" href="./"><img src="favicon.svg" alt="" width="34" height="34">Colmena</a>
    <nav aria-label="Legal">
      <a href="privacidad.html"${current("privacidad")}>Privacidad</a>
      <a href="terminos.html"${current("terminos")}>Términos</a>
      <a href="guia-modo-privado.html"${current("guia-modo-privado")}>Guía</a>
    </nav>
  </div>
</header>

<main class="wrap">
<h1>${inline(heading)}</h1>
<p class="date">${inline(date)}</p>
${body.join("\n")}
</main>

<footer>
  <div class="wrap">
    <p>Colmena · Licencia Apache 2.0</p>
    <ul>
      <li><a href="./">Inicio</a></li>
      <li><a href="${page.other[0]}.html">${page.other[1]}</a></li>
      <li><a href="https://github.com/digita1web/Colmena">Código en GitHub</a></li>
      <li><a href="https://github.com/digita1web/Colmena/issues">Reportar un problema</a></li>
    </ul>
  </div>
</footer>
</body>
</html>
`;
  fs.writeFileSync(path.join(root, "site", `${page.slug}.html`), html);
}
