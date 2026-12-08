declare const __VERSION__: string;

/** Set from package.json when the CLI is bundled (see build.mjs). */
export const VERSION: string = typeof __VERSION__ === 'string' ? __VERSION__ : 'dev';
