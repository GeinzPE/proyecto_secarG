import { useEffect, useRef, useState } from "react";
import { waitForPendingWrites } from "firebase/firestore";
import { db } from "../db/db";
import "../assets/style/conexion.css";

/*
 * Aviso de conexión para toda la app.
 * - Si se corta el internet baja un aviso: lo que se registre se guarda en este
 *   equipo (memoria local de Firestore) y se subirá solo.
 * - Cuando vuelve el internet muestra "Subiendo cambios…" hasta que Firestore
 *   confirma que todo llegó a la nube, y luego "Todo guardado en la nube".
 */

// Hook para saber en cualquier pantalla si hay internet
export function useEnLinea() {
  const [enLinea, setEnLinea] = useState(() => navigator.onLine);
  useEffect(() => {
    const si = () => setEnLinea(true);
    const no = () => setEnLinea(false);
    window.addEventListener("online", si);
    window.addEventListener("offline", no);
    return () => {
      window.removeEventListener("online", si);
      window.removeEventListener("offline", no);
    };
  }, []);
  return enLinea;
}

const IconSinRed = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 3l18 18" />
    <path d="M8.5 16.5a5 5 0 017 0" />
    <path d="M5 13a10 10 0 015.17-2.8M19 13a10 10 0 00-2.1-1.6" />
    <path d="M2 9.5a15 15 0 014.2-2.6M22 9.5A15 15 0 0011 5.05" />
    <circle cx="12" cy="20" r="0.6" fill="currentColor" />
  </svg>
);

const IconNube = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 18a5 5 0 01-.6-9.96A6 6 0 0118 9a4.5 4.5 0 01-.5 9H7z" />
    <path d="M9.5 13.5l2 2 3.5-4" />
  </svg>
);

export default function EstadoConexion() {
  const enLinea = useEnLinea();
  // oculto | sinred | subiendo | listo
  const [fase, setFase] = useState(() => (navigator.onLine ? "oculto" : "sinred"));
  const huboCorte = useRef(!navigator.onLine);

  useEffect(() => {
    document.documentElement.classList.toggle("sin-red", !enLinea);

    if (!enLinea) {
      huboCorte.current = true;
      setFase("sinred");
      return;
    }
    if (!huboCorte.current) return;
    huboCorte.current = false;

    let vivo = true;
    let reloj;
    setFase("subiendo");
    // Si Firestore tarda demasiado, no dejamos el aviso pegado
    const tope = new Promise((r) => setTimeout(r, 20000));
    Promise.race([waitForPendingWrites(db).catch(() => {}), tope]).then(() => {
      if (!vivo) return;
      setFase("listo");
      reloj = setTimeout(() => vivo && setFase("oculto"), 3500);
    });
    return () => {
      vivo = false;
      clearTimeout(reloj);
    };
  }, [enLinea]);

  const visible = fase !== "oculto";

  return (
    <div
      className={`conx conx-${fase} ${visible ? "is-visible" : ""}`}
      role="status"
      aria-live="polite"
    >
      <span className="conx-icono">
        {fase === "sinred" ? <IconSinRed /> : fase === "subiendo" ? <span className="conx-spin" /> : <IconNube />}
      </span>
      <span className="conx-texto">
        {fase === "sinred" && (
          <>
            <strong>Sin internet · trabajando sin conexión</strong>
            <small>Lo que registres se guarda en este equipo y se subirá solo.</small>
          </>
        )}
        {fase === "subiendo" && (
          <>
            <strong>Conexión restablecida</strong>
            <small>Subiendo los cambios guardados en este equipo…</small>
          </>
        )}
        {(fase === "listo" || fase === "oculto") && (
          <>
            <strong>Todo guardado en la nube</strong>
            <small>Los registros ya están sincronizados.</small>
          </>
        )}
      </span>
    </div>
  );
}
