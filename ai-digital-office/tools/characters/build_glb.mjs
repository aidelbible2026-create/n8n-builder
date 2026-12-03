// Assemble the final GLB for every character: mesh+skeleton (from FBX2glTF) + prepared textures.
// usage: node build_glb.mjs <raw_glb_dir> <textures_dir> <out_dir>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { prune, dedup } from '@gltf-transform/functions';

const [RAW, TEX, OUT] = process.argv.slice(2);
const here = path.dirname(fileURLToPath(import.meta.url));
const cast = JSON.parse(fs.readFileSync(path.join(here, 'cast.json'), 'utf8'));
const io = new NodeIO();
fs.mkdirSync(OUT, { recursive: true });

for (const [id, cfg] of Object.entries(cast)) {
  if (id.startsWith('_')) continue;
  const name = path.basename(cfg.avatar);
  const doc = await io.read(path.join(RAW, `${name}.glb`));
  const root = doc.getRoot();
  for (const t of root.listTextures()) t.dispose();
  for (const a of root.listAnimations()) a.dispose();
  const tex = (file, mime) => {
    const p = path.join(TEX, id, file);
    if (!fs.existsSync(p)) return null;
    return doc.createTexture(`${id}_${file.replace(/\..*$/, '')}`).setImage(fs.readFileSync(p)).setMimeType(mime);
  };
  const T = {
    bodyC: tex('body_color.jpg', 'image/jpeg'), bodyN: tex('body_normal.jpg', 'image/jpeg'),
    headC: tex('head_color.jpg', 'image/jpeg'), headN: tex('head_normal.jpg', 'image/jpeg'),
    opac: tex('opacity.png', 'image/png'),
  };
  for (const m of root.listMaterials()) {
    const n = m.getName();
    m.setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(0).setEmissiveFactor([0, 0, 0]);
    if (/_body$/.test(n)) m.setBaseColorTexture(T.bodyC).setNormalTexture(T.bodyN).setRoughnessFactor(0.82);
    else if (/_head$/.test(n)) m.setBaseColorTexture(T.headC).setNormalTexture(T.headN).setRoughnessFactor(0.6);
    else if (/_opacity$/.test(n)) m.setBaseColorTexture(T.opac).setRoughnessFactor(0.55).setAlphaMode('MASK').setAlphaCutoff(0.35).setDoubleSided(true);
  }
  root.getAsset().generator = 'AI DIGITAL OFFICE tools/characters (source: Microsoft Rocketbox, MIT)';
  root.getAsset().copyright = 'Avatar (c) 2020 Microsoft — Microsoft Rocketbox Avatar Library, MIT License';
  await doc.transform(dedup(), prune());
  const out = path.join(OUT, `${id}.glb`);
  await io.write(out, doc);
  console.log(id.padEnd(6), '<-', name, (fs.statSync(out).size / 1e6).toFixed(2), 'MB');
}
