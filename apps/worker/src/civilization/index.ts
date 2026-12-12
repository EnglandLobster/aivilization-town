/**
 * The civilization coordinator's public surface (W5 Wave 0, RFC W5 §6 S12). The kernel files are
 * block Ⅰ's, the observatory block Ⅱ's; each adds exports in its own files, which this barrel
 * already re-exports. No town module may import this directory (CV5c, `eslint.config.js`).
 */
export * from './civManifest';
export * from './civLedger';
export * from './envelopeRouter';
export * from './epochLoop';
export * from './conservation/index';
export * from './observatory/index';
export * from './townHandle';
export * from './founding';
