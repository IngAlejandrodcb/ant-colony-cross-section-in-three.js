// node build.mjs [out] — bundles three (minified, only what is used) + readable app code into one index.html
import esbuild from 'esbuild'; import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
const dir = path.dirname(fileURLToPath(import.meta.url)), out = process.argv[2] || dir + '/index.html';
const files = ['core', 'world', 'harness', 'ants', 'surface', 'interior', 'post', 'glass', 'ui', 'audio', 'nav', 'sim', 'main'];
const used = new Set(); for (const f of files) for (const m of fs.readFileSync(`${dir}/src/${f}.js`, 'utf8').matchAll(/\bTHREE\.([A-Za-z_]\w*)/g)) used.add(m[1]);
const three = await import('three'); const names = [...used].filter(n => n in three).sort(); const miss = [...used].filter(n => !(n in three)); if (miss.length) console.log('not in three:', miss.join());
const v = await esbuild.build({ stdin: { contents: `export {${names.join(',')},REVISION} from 'three';`, resolveDir: dir }, bundle: true, minify: true, format: 'iife', globalName: 'THREE', write: false, legalComments: 'none' });
const glob = { name: 'glob', setup(b) { b.onResolve({ filter: /^three$/ }, () => ({ path: 'three', namespace: 'g' })); b.onLoad({ filter: /.*/, namespace: 'g' }, () => ({ contents: 'module.exports=window.THREE', loader: 'js' })); } };
const a = await esbuild.build({ entryPoints: [`${dir}/src/main.js`], bundle: true, format: 'iife', plugins: [glob], write: false, charset: 'utf8', legalComments: 'none' });
const safe = s => s.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Leafcutters: under the forest floor</title>
<meta name="claude:search" content="An interactive 3D nature documentary of a living leafcutter ant colony, with the ground cut open behind glass. Watch the narrated film, explore the tunnels, fungus gardens, nursery and queen's chamber freely, or ride along in an ant's view and steer her yourself. Realistic macro look. Also known as an ant farm, formicarium or ant nest simulation.">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#120c08">
<style>
html,body{margin:0;height:100%;background:#120c08;color:#f3ece0;overflow:hidden;overscroll-behavior:none}
#app{position:fixed;inset:0;padding:env(safe-area-inset-top,0) env(safe-area-inset-right,0) env(safe-area-inset-bottom,0) env(safe-area-inset-left,0);pointer-events:none}
#view{position:fixed;inset:0;width:100%;height:100%;display:block;touch-action:none;outline:none}
</style>
</head>
<body>
<canvas id="view" aria-label="Living leafcutter ant colony in cross-section"></canvas>
<div id="app"></div>
<!-- three.js r${three.REVISION} (MIT licence), bundled so the page works offline -->
<script>${safe(v.outputFiles[0].text)}</script>
<!-- the film: soil, ants, colony behaviour, cameras. Everything is generated in code; there are no image or sound files. -->
<script>
${safe(a.outputFiles[0].text)}
</script>
</body>
</html>
`;
fs.writeFileSync(out, html); console.log(out, (html.length / 1024 | 0) + ' KB', 'three', (v.outputFiles[0].text.length / 1024 | 0) + ' KB');
