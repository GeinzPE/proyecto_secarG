import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { asegurarFirebase } from "../db/sesion.js";

function RutaProtegida({ children }) {
  const hayLogin = !!localStorage.getItem("sesion");
  const [estado, setEstado] = useState(hayLogin ? "cargando" : "sin-sesion");

  useEffect(() => {
    if (!hayLogin) return;
    let vivo = true;

    asegurarFirebase()
      .then(() => vivo && setEstado("ok"))
      .catch((e) => {
        console.log("[RutaProtegida]", e);
        vivo && setEstado("error");
      });

    return () => {
      vivo = false;
    };
  }, [hayLogin]);

  if (estado === "sin-sesion") return <Navigate to="/" replace />;
  if (estado === "cargando") return <p style={{ padding: 24 }}>Cargando…</p>;
  if (estado === "error")
    return (
      <p style={{ padding: 24 }}>
        No pudimos conectar con el servidor. Revisa tu internet y recarga la página.
      </p>
    );

  return children;
}

export default RutaProtegida;