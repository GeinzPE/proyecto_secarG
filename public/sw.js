// Service worker mínimo: solo existe para que el navegador permita
// "instalar" la app como acceso directo. No guarda nada en caché.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
