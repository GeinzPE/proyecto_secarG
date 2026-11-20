import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { collection, doc, onSnapshot, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { auth, db } from "../db/db.js";
import { MODULOS, setVistaTrabajador, usePermisos } from "../hooks/usePermisos.jsx";
import "../assets/style/permisos.css";

const iniciales = (nombre = "") =>
  nombre
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join("");

const fechaCorta = (ts) =>
  ts?.toDate
    ? ts.toDate().toLocaleDateString("es-PE", { day: "2-digit", month: "short", year: "numeric" })
    : "";

function Permisos() {
  const navigate = useNavigate();
  const { cargando, esAdminReal, modulos } = usePermisos();
  const [equipo, setEquipo] = useState([]);

  // Cuentas con rol "trabajador" (las que ya entraron y se registraron)
  useEffect(() => {
    let stop = () => {};
    const stopAuth = onAuthStateChanged(auth, (user) => {
      stop();
      if (!user) return;
      stop = onSnapshot(
        query(collection(db, "usuarios"), where("rol", "==", "trabajador")),
        (snap) =>
          setEquipo(
            snap.docs
              .map((d) => ({ id: d.id, ...d.data() }))
              .sort((a, b) => (a.nombre || "").localeCompare(b.nombre || "", "es"))
          ),
        (err) => console.log(err)
      );
    });
    return () => {
      stopAuth();
      stop();
    };
  }, []);

  const alternar = (id) => {
    const visible = modulos[id] !== false;
    setDoc(
      doc(db, "config", "permisos"),
      { modulos: { [id]: !visible }, actualizado: serverTimestamp() },
      { merge: true }
    ).catch((e) => {
      console.log(e);
      alert(e.message);
    });
  };

  const verComoTrabajador = () => {
    setVistaTrabajador(true);
    navigate("/dashboard");
  };

  if (cargando) return <p className="pm-empty">Cargando…</p>;

  if (!esAdminReal)
    return (
      <div className="pm-page">
        <p className="pm-empty">Esta sección es solo para el administrador.</p>
      </div>
    );

  return (
    <div className="pm-page">
      <header className="pm-top">
        <div>
          <button type="button" className="pm-back" onClick={() => navigate("/dashboard")}>
            ← Volver al panel
          </button>
          <h1>Permisos de trabajadores</h1>
          <p>Elige qué secciones pueden ver los trabajadores. Tú siempre ves todo.</p>
        </div>

        <button type="button" className="pm-btn" onClick={verComoTrabajador}>
          Ver como trabajador
        </button>
      </header>

      <section className="pm-card">
        <h2>Secciones visibles</h2>
        <ul className="pm-mods">
          {MODULOS.map((m) => {
            const visible = modulos[m.id] !== false;
            return (
              <li key={m.id}>
                <div>
                  <strong>{m.titulo}</strong>
                  <small>{m.desc}</small>
                </div>
                <span className={`pm-state ${visible ? "is-on" : ""}`}>{visible ? "Visible" : "Oculto"}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={visible}
                  aria-label={`Mostrar ${m.titulo} a los trabajadores`}
                  className={`pm-switch ${visible ? "is-on" : ""}`}
                  onClick={() => alternar(m.id)}
                >
                  <span />
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="pm-card">
        <h2>
          Mis trabajadores <span className="pm-count">{equipo.length}</span>
        </h2>

        {equipo.length === 0 ? (
          <p className="pm-empty">Aún nadie se registró como trabajador.</p>
        ) : (
          <ul className="pm-team">
            {equipo.map((u) => {
              const nombre = `${u.nombre || ""} ${u.apellido || ""}`.trim();
              return (
                <li key={u.id}>
                  <span className="pm-avatar">{iniciales(nombre)}</span>
                  <div>
                    <strong>{nombre || "Sin nombre"}</strong>
                    <small>{u.correo}</small>
                  </div>
                  {u.fecha_registro && <em>Desde {fechaCorta(u.fecha_registro)}</em>}
                </li>
              );
            })}
          </ul>
        )}
        <p className="pm-note">Los permisos valen para todos los trabajadores por igual.</p>
      </section>
    </div>
  );
}

export default Permisos;
