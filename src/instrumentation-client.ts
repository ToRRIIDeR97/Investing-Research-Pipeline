// The page policy in next.config.ts forbids eval. Zod probes for it before its first parse and works the same without it,
// but the browser would report the probe as a violation. This runs before any page code; the name is Zod's own.
const scope = globalThis as { __zod_globalConfig?: { jitless?: boolean } };
scope.__zod_globalConfig = { ...scope.__zod_globalConfig, jitless: true };

export {};
