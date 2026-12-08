// Bundles the diagnostics CLI, together with the app's own protocol code from ../lib and ../drivers
// and their npm dependencies, into one JavaScript file that only needs Node.js to run.
// Plain Node script (no shell commands), so it works the same on Windows, macOS and Linux.
import {readdirSync, readFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {build} from 'esbuild';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const tests = process.argv.includes('--tests');

const common = {
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    legalComments: 'none',
    logLevel: 'warning',
    define: {__VERSION__: JSON.stringify(pkg.version)},
    // The app's tsconfig uses verbatimModuleSyntax; type-only imports such as 'homey/lib/Device' must be dropped.
    tsconfigRaw: {compilerOptions: {verbatimModuleSyntax: false}},
    // Optional native speedups for 'ws'; it works without them.
    external: ['bufferutil', 'utf-8-validate'],
};

if (tests) {
    rmSync('build-test', {recursive: true, force: true});
    await build({
        ...common,
        entryPoints: readdirSync('test')
            .filter(f => f.endsWith('.test.ts'))
            .map(f => join('test', f)),
        outdir: 'build-test',
        outExtension: {'.js': '.cjs'},
    });
} else {
    rmSync('dist', {recursive: true, force: true});
    await build({
        ...common,
        entryPoints: ['src/cli.ts'],
        outfile: 'dist/samsung-tv-diagnostics.cjs',
        banner: {js: '#!/usr/bin/env node'},
    });
    console.log(`Built dist/samsung-tv-diagnostics.cjs (version ${pkg.version})`);
}
