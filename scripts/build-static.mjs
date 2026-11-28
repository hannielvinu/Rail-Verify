// Bundles the six-screen demo into one self-contained HTML file
// (engine runs in the browser, no server needed) for static hosting.
import { readFile, writeFile, mkdir } from "node:fs/promises";

const read = (p) => readFile(new URL("../public/" + p, import.meta.url), "utf8");
const [html, css, engine, ui] = await Promise.all([
  read("demo.html"),
  read("demo.css"),
  read("demo-engine.mjs"),
  read("demo.mjs"),
]);
const body = html.slice(html.indexOf("<body>") + 6, html.indexOf("<script")).trim();
const style = css
  .replace(/@font-face[^}]+}\n?/g, "")
  .replace(/font-family: Grotesk/g, "font-family: 'Space Grotesk', Manrope")
  .replace(/font-family: Manrope, system-ui/g, "font-family: Manrope, system-ui");
const script = [
  "globalThis.RV_STATIC = true;",
  engine.replace(/^export /gm, ""),
  ui.replace(/^import .*$/m, ""),
].join("\n");
const out = `<title>RailVerify Live Demo</title>
<meta name="description" content="RailVerify end-to-end prototype: passengers, WhatsApp bot, inspector auto-alert and instant refund.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;600;700&family=Space+Grotesk:wght@500;700&display=swap">
<style>
${style}
</style>
${body}
<script type="module">
${script}
</script>
`;
await mkdir(new URL("../dist/", import.meta.url), { recursive: true });
await writeFile(new URL("../dist/railverify-live-demo.html", import.meta.url), out);
console.log("Wrote dist/railverify-live-demo.html", (out.length / 1024).toFixed(1) + " KB");
