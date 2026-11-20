import { useEffect, useState, useSyncExternalStore } from "react";
import { Navigate } from "react-router-dom";
import { doc, onSnapshot } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { auth, db } from "../db/db.js";

/*
  Firestore
  ─────────
  usuarios/{uid}      rol: "admin" | "trabajador"
  config/permisos     modulos: { vehiculos: true, trabajadores: false, combustible: true }
*/

// Módulos que el administrador puede mostrar u ocultar a los trabajadores.
// "ruta" debe coincidir con las rutas de tu App.jsx.
export const MODULOS = [
  { id: "vehiculos", titulo: "Vehículos", desc: "SOAT, circulación, carretas y choferes.", ruta: "/vehiculos" },
  { id: "trabajadores", titulo: "Trabajadores", desc: "Registro de personal, quincenas y herramientas.", ruta: "/trabajadores" },
  { id: "combustible", titulo: "Combustible", desc: "Control de combustible.", ruta: "/combustible" },
];

/* ---------- "Ver como trabajador" (solo en esta pestaña) ---------- */

let vista = false;
try {
  vista = sessionStorage.getItem("vistaTrabajador") === "1";
} catch {
  /* sin sessionStorage */
}
const oyentes = new Set();

export const setVistaTrabajador = (valor) => {
  vista = valor;
  try {
    sessionStorage.setItem("vistaTrabajador", valor ? "1" : "0");
  } catch {
    /* sin sessionStorage */
  }
  oyentes.forEach((f) => f());
};

const suscribir = (f) => {
  oyentes.add(f);
  return () => oyentes.delete(f);
};

/* ---------- Hook principal ---------- */

export function usePermisos() {
  const [rolReal, setRolReal] = useState(null);
  const [modulos, setModulos] = useState(null);
  const [cargandoRol, setCargandoRol] = useState(true);
  const [cargandoMod, setCargandoMod] = useState(true);
  const viendoComoTrabajador = useSyncExternalStore(suscribir, () => vista);

  useEffect(() => {
    let stops = [];

    const stopAuth = onAuthStateChanged(auth, (user) => {
      stops.forEach((s) => s());
      stops = [];

      if (!user) {
        setRolReal(null);
        setCargandoRol(false);
        setCargandoMod(false);
        return;
      }

      stops.push(
        onSnapshot(
          doc(db, "usuarios", user.uid),
          (snap) => {
            setRolReal(snap.exists() ? snap.data().rol : null);
            setCargandoRol(false);
          },
          () => setCargandoRol(false)
        )
      );

      stops.push(
        onSnapshot(
          doc(db, "config", "permisos"),
          (snap) => {
            setModulos(snap.exists() ? snap.data().modulos || {} : {});
            setCargandoMod(false);
          },
          () => {
            setModulos({});
            setCargandoMod(false);
          }
        )
      );
    });

    return () => {
      stopAuth();
      stops.forEach((s) => s());
    };
  }, []);

  const esAdminReal = rolReal === "admin";
  // Mientras el admin "ve como trabajador", se comporta como uno
  const esAdmin = esAdminReal && !viendoComoTrabajador;

  // Si un módulo nunca se configuró, queda visible (no rompe lo que ya tenías)
  const puede = (id) => esAdmin || modulos?.[id] !== false;

  return {
    cargando: cargandoRol || cargandoMod,
    rolReal,
    esAdminReal,
    esAdmin,
    viendoComoTrabajador: esAdminReal && viendoComoTrabajador,
    modulos: modulos || {},
    puede,
  };
}

/* ---------- Protege una pantalla completa ---------- */

export function ModuloProtegido({ modulo, children }) {
  const { cargando, puede } = usePermisos();
  if (cargando) return null;
  if (!puede(modulo)) return <Navigate to="/dashboard" replace />;
  return children;
}

/* ---------- Franja que avisa que estás en la vista de trabajador ---------- */

export function BannerVista() {
  const { viendoComoTrabajador } = usePermisos();
  if (!viendoComoTrabajador) return null;

  return (
    <div className="pm-banner" role="status">
      <span>Estás viendo la app como la ve un trabajador.</span>
      <button type="button" onClick={() => setVistaTrabajador(false)}>
        Volver a administrador
      </button>
    </div>
  );
}
