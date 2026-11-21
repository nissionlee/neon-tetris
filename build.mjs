import * as esbuild from 'esbuild';

const production = process.argv.includes('--minify');

await esbuild.build({
  entryPoints: ['src/main.js'],
  bundle: true,
  outfile: 'app.js',
  format: 'iife',
  target: ['chrome110', 'firefox110', 'safari16'],
  minify: production,
  sourcemap: false,
  legalComments: 'none',
  banner: {
    js: '/* NEON TETRIS 3D — handcrafted with three.js. Open index.html or run npm run serve. */',
  },
});

console.log(`✓ app.js built${production ? ' (minified)' : ''}`);
