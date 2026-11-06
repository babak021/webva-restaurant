// Immutable root of trust. Never read verification keys from the DB.
// Filled from the core Setup Wizard output before building the installer.
export const WEBVA_PUBLIC_KEYS: string[] = [];
export const WEBVA_UPDATE_KEYS: string[] = [];
