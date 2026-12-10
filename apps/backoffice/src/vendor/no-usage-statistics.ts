/**
 * Stands in for @vaadin/vaadin-usage-statistics (vite.config.ts). The real
 * module sends the names of the Vaadin components in use to tools.vaadin.com
 * when the page runs on localhost, unless an install script has switched it
 * off. Petvold sends nothing to third parties, so it is replaced at build time.
 */
export const usageStatistics = (): void => {};
