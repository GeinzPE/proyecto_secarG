/* global __APP_VERSION__ */
import { useEffect, useState } from "react";

/*
 * Botón "Actualizar".
 * Al hacer clic borra todo lo que el navegador tenga guardado de la app
 * (caché y service worker) y recarga, así se ve al instante lo último que
 * se subió con `firebase deploy`.
 * Si detecta que hay un deploy nuevo, el botón se resalta solo.
 */

const VERSION_ACTUAL = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "dev";

async function hayVersionNueva() {
  if (import.meta.env.DEV) return false;
  try {
    const r = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) return false;
    const { version } = await r.json();
    return version && version !== VERSION_ACTUAL;
  } catch {
    return false;
  }
}

async function forzarActualizacion() {
  try {
    if ("caches" in window) {
      const nombres = await caches.keys();
      await Promise.all(nombres.map((n) => caches.delete(n)));
    }
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.update().catch(() => {})));
    }
    // Pide al servidor la página nueva, saltándose la caché del navegador
    await fetch(window.location.pathname, { cache: "reload" }).catch(() => {});
  } finally {
    window.location.reload();
  }
}

const IconRecargar = ({ girando }) => (
  <svg
    viewBox="0 0 20 20"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    style={girando ? { animation: "girar-actualizar 0.8s linear infinite" } : undefined}
  >
    <path d="M16 10a6 6 0 11-1.76-4.24M16 3.5v3.5h-3.5" />
  </svg>
);

const estiloNuevo = {
  background: "#16a34a",
  borderColor: "#16a34a",
  color: "#fff",
};

export default function BotonActualizar({ className = "dash-logout" }) {
  const [nueva, setNueva] = useState(false);
  const [cargando, setCargando] = useState(false);

  useEffect(() => {
    let vivo = true;
    const revisar = () =>
      hayVersionNueva().then((n) => vivo && n && setNueva(true));

    revisar();
    const intervalo = setInterval(revisar, 5 * 60 * 1000); // cada 5 minutos
    const alVolver = () => document.visibilityState === "visible" && revisar();
    document.addEventListener("visibilitychange", alVolver);

    return () => {
      vivo = false;
      clearInterval(intervalo);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, []);

  const alHacerClic = () => {
    setCargando(true);
    forzarActualizacion();
  };

  return (
    <>
      <style>{"@keyframes girar-actualizar{to{transform:rotate(360deg)}}"}</style>
      <button
        type="button"
        className={className}
        onClick={alHacerClic}
        disabled={cargando}
        title={nueva ? "Hay una versión nueva: haz clic para cargarla" : "Recargar la app con lo último"}
        style={nueva ? estiloNuevo : undefined}
      >
        <IconRecargar girando={cargando} />
        <span>{nueva ? "Nueva versión · Actualizar" : "Actualizar"}</span>
      </button>
    </>
  );
}
