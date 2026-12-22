import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { auth } from "../db/db.js";
import { asegurarFirebase } from "../db/sesion.js";

function RutaProtegida({ children }) {
  const hayLogin = !!localStorage.getItem("sesion");
  const [estado, setEstado] = useState(
    // Al pasar de una pantalla a otra la sesión ya está lista: no se muestra "Cargando"
    !hayLogin ? "sin-sesion" : auth.currentUser ? "ok" : "cargando"
  );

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