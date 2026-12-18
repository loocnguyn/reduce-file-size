// The worker's libraries are listed so the dev server prepares them at start and does not reload the page later.
export default { optimizeDeps: { include: ["jszip", "pdf-lib", "upng-js"] }, server: { watch: { ignored: ["**/samples/**"] } } };
