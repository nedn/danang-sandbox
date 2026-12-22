import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..');
const raw = path.resolve(process.env.VEG_RAW ?? 'raw');
const sharp = createRequire(path.join(process.env.GLTF_TOOLS_DIR ?? path.join(repo, 'node_modules'), '_.js'))('sharp');
const OUT = { leaves: 86, imp: 84, impn: 80 };

export default defineConfig({
  root: here,
  server: { fs: { allow: [repo] } },
  plugins: [{
    name: 'veg-bake',
    configureServer(s) {
      s.middlewares.use('/raw/', (q, r) => fs.createReadStream(path.join(raw, path.basename(q.url))).pipe(r));
      s.middlewares.use('/save/', (q, r) => {
        const [name, w, h] = q.url.replace(/^\//, '').split('/');
        if (!(name in OUT)) return r.end('unknown');
        const parts = [];
        q.on('data', (c) => parts.push(c)).on('end', async () => {
          const src = sharp(Buffer.concat(parts), { raw: { width: +w, height: +h, channels: 4 } });
          const img = name === 'impn' ? src.removeAlpha().resize(+w / 2, +h / 2) : src;
          await img.webp({ quality: OUT[name], alphaQuality: 90, effort: 6, exact: true }).toFile(path.join(repo, `public/textures/veg_${name}.webp`));
          if (name === 'leaves') await sharp(path.join(raw, 'jac_trunk.png')).resize(512, 512).webp({ quality: 78 }).toFile(path.join(repo, 'public/textures/veg_bark.webp'));
          r.end('ok');
        });
      });
    },
  }],
});
