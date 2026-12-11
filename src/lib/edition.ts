/**
 * Vesper Lite is the same codebase built with VESPER_EDITION=lite. It keeps what you need to
 * play (instances, content, downloads, crash help, Java, accounts, settings) and leaves out the
 * heavier extras, effects and background widgets. Both editions share one data folder.
 */
export const LITE: boolean = __LITE__;
export const APP_NAME = LITE ? "Vesper Lite" : "Vesper";

const LITE_ROUTES: ReadonlySet<string> = new Set([
  "home", "library", "instance", "discover", "project", "downloads", "diagnostics", "java", "accounts", "settings",
]);

/** Whether a page exists in this edition. */
export function routeAvailable(name: string): boolean {
  return !LITE || LITE_ROUTES.has(name);
}
