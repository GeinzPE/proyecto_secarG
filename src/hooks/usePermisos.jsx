import { useEffect, useState, useSyncExternalStore } from "react";
import { Navigate } from "react-router-dom";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../db/db.js";
import { asegurarFirebase } from "../db/sesion.js";

/*
  Firestore
  ─────────
  usuarios/{id}   nombre, usuario, password, rol: "admin" | "trabajador",
                  permisos: { combustible: true, vehiculos: false, ... }

  {id} es el id del documento. Login.jsx lo guarda en localStorage("sesion").id.
  (NO es el uid de Firebase Auth: esa sesión anónima solo sirve para que
  Firestore deje leer y escribir.)
*/

// Debe coincidir con "permiso" en SECCIONES (Dashboard) y MODULOS (Permisos.jsx).
export const MODULOS = [
  { id: "combustible", titulo: "Combustible", desc: "Control de combustible.", ruta: "/combustible" },
  { id: "vehiculos", titulo: "Vehículos", desc: "SOAT, circulación, carretas y choferes.", ruta: "/vehiculos" },
  { id: "trabajadores", titulo: "Trabajadores", desc: "Registro de personal, quincenas y herramientas.", ruta: "/trabajadores" },
  { id: "productos", titulo: "Productos", desc: "Catálogo e inventario.", ruta: "/productos" },
];

const leerSesion = () => {
  try {
    return JSON.parse(localStorage.getItem("sesion"));
  } catch {
    return null;
  }
};

const rolEsAdmin = (rol = "") =>
  ["admin", "administrador"].includes(String(rol).trim().toLowerCase());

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
  const [permisos, setPermisos] = useState({});
  const [cargando, setCargando] = useState(true);
  const viendoComoTrabajador = useSyncExternalStore(suscribir, () => vista);

  useEffect(() => {
    let vivo = true;
    let stop = null;

    const sesion = leerSesion();
    if (!sesion?.id) {
      setCargando(false);
      return;
    }

    (async () => {
      try {
        await asegurarFirebase(); // Firestore exige sesión de Firebase
      } catch (e) {
        console.log("[usePermisos] asegurarFirebase", e);
      }
      if (!vivo) return;

      // Escucha en vivo el documento del usuario: si el admin le cambia
      // los permisos, se actualiza sin recargar.
      stop = onSnapshot(
        doc(db, "usuarios", sesion.id),
        (snap) => {
          if (!vivo) return;
          if (snap.exists()) {
            const d = snap.data();
            setRolReal(d.rol ?? null);
            setPermisos(d.permisos || {});
          } else {
            setRolReal(null);
            setPermisos({});
          }
          setCargando(false);
        },
        (e) => {
          console.log("[usePermisos] onSnapshot", e);
          if (vivo) setCargando(false);
        }
      );
    })();

    return () => {
      vivo = false;
      if (stop) stop();
    };
  }, []);

  const esAdminReal = rolEsAdmin(rolReal);
  // Mientras el admin "ve como trabajador", se comporta como uno
  const esAdmin = esAdminReal && !viendoComoTrabajador;

  // Admin: todo. Trabajador: solo los módulos que tiene en true.
  const puede = (id) => esAdmin || permisos?.[id] === true;

  return {
    cargando,
    rolReal,
    esAdminReal,
    esAdmin,
    viendoComoTrabajador: esAdminReal && viendoComoTrabajador,
    permisos,
    modulos: permisos, // alias por compatibilidad con pantallas antiguas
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