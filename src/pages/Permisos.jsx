import { useEffect, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import {
  collection,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  doc,
  query,
  where,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "../db/db.js";
import { asegurarFirebase } from "../db/sesion.js";
import {
  MODULOS,
  BannerVista,
  usePermisos,
  setVistaTrabajador,
} from "../hooks/usePermisos.jsx";
import "../assets/style/permisos.css";

const leerSesion = () => {
  try {
    return JSON.parse(localStorage.getItem("sesion"));
  } catch {
    return null;
  }
};

const esRolAdmin = (rol = "") =>
  ["admin", "administrador"].includes(String(rol).trim().toLowerCase());

const todosEn = (valor) =>
  Object.fromEntries(MODULOS.map((m) => [m.id, valor]));

const iniciales = (nombre = "") =>
  nombre
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join("");

const FORM_VACIO = () => ({
  nombre: "",
  usuario: "",
  password: "",
  rol: "trabajador",
  permisos: todosEn(false),
});

function Permisos() {
  const navigate = useNavigate();
  const { cargando, esAdminReal } = usePermisos();
  const miId = leerSesion()?.id;

  const [usuarios, setUsuarios] = useState([]);
  const [cargandoLista, setCargandoLista] = useState(true);
  const [aviso, setAviso] = useState(null); // { tipo: "ok" | "error", texto }
  const [form, setForm] = useState(FORM_VACIO);
  const [guardando, setGuardando] = useState(false);

  // Edición de nombre y contraseña: { id, nombre, password } o null
  const [edicion, setEdicion] = useState(null);
  const [guardandoEdicion, setGuardandoEdicion] = useState(false);

  const avisar = (tipo, texto) => {
    setAviso({ tipo, texto });
    setTimeout(() => setAviso(null), 4500);
  };

  // Lista de usuarios en vivo (solo si es admin)
  useEffect(() => {
    if (cargando || !esAdminReal) return;
    let vivo = true;
    let stop = null;

    (async () => {
      try {
        await asegurarFirebase();
      } catch (e) {
        console.log("[Permisos] asegurarFirebase", e);
      }
      if (!vivo) return;

      stop = onSnapshot(
        collection(db, "usuarios"),
        (snap) => {
          if (!vivo) return;
          const lista = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          lista.sort((a, b) =>
            (a.nombre || a.usuario || "").localeCompare(b.nombre || b.usuario || "", "es")
          );
          setUsuarios(lista);
          setCargandoLista(false);
        },
        (e) => {
          console.log("[Permisos] onSnapshot usuarios", e);
          if (!vivo) return;
          setCargandoLista(false);
          avisar("error", "No se pudo leer la lista de usuarios (revisa las reglas de Firestore).");
        }
      );
    })();

    return () => {
      vivo = false;
      if (stop) stop();
    };
  }, [cargando, esAdminReal]);

  /* ---------- Crear ---------- */

  const campo = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const alternarForm = (id) =>
    setForm((f) => ({ ...f, permisos: { ...f.permisos, [id]: !f.permisos[id] } }));

  const crearUsuario = async (e) => {
    e.preventDefault();
    const nombre = form.nombre.trim();
    const usuario = form.usuario.trim();
    const password = form.password;

    if (!nombre || !usuario || !password) {
      avisar("error", "Completa nombre, usuario y contraseña.");
      return;
    }
    if (password.length < 4) {
      avisar("error", "La contraseña debe tener al menos 4 caracteres.");
      return;
    }

    setGuardando(true);
    try {
      await asegurarFirebase();

      const repetido = await getDocs(
        query(collection(db, "usuarios"), where("usuario", "==", usuario))
      );
      if (!repetido.empty) {
        avisar("error", `El usuario "${usuario}" ya existe.`);
        return;
      }

      await addDoc(collection(db, "usuarios"), {
        nombre,
        usuario,
        password,
        rol: form.rol,
        permisos: esRolAdmin(form.rol) ? todosEn(true) : form.permisos,
        inicio: serverTimestamp(),
      });

      setForm(FORM_VACIO());
      avisar("ok", `Usuario "${usuario}" creado.`);
    } catch (err) {
      console.log("[Permisos] crearUsuario", err);
      avisar("error", "No se pudo crear el usuario.");
    } finally {
      setGuardando(false);
    }
  };

  /* ---------- Editar nombre y contraseña ---------- */

  const empezarEdicion = (u) =>
    setEdicion({ id: u.id, nombre: u.nombre || "", password: u.password || "" });

  const campoEdicion = (k) => (e) =>
    setEdicion((ed) => ({ ...ed, [k]: e.target.value }));

  const guardarEdicion = async (e) => {
    e.preventDefault();
    if (!edicion) return;

    const nombre = edicion.nombre.trim();
    const password = edicion.password;

    if (!nombre) {
      avisar("error", "El nombre no puede estar vacío.");
      return;
    }
    if (password.length < 4) {
      avisar("error", "La contraseña debe tener al menos 4 caracteres.");
      return;
    }

    setGuardandoEdicion(true);
    try {
      await updateDoc(doc(db, "usuarios", edicion.id), { nombre, password });

      // Si el admin se editó a sí mismo, refresca el nombre guardado en la sesión
      if (edicion.id === miId) {
        try {
          const s = leerSesion();
          if (s) localStorage.setItem("sesion", JSON.stringify({ ...s, nombre }));
        } catch {
          /* sin localStorage */
        }
      }

      setEdicion(null);
      avisar("ok", "Datos actualizados.");
    } catch (err) {
      console.log("[Permisos] guardarEdicion", err);
      avisar("error", "No se pudieron guardar los cambios.");
    } finally {
      setGuardandoEdicion(false);
    }
  };

  /* ---------- Permisos / rol / eliminar ---------- */

  const alternarPermiso = async (u, id) => {
    const nuevos = { ...todosEn(false), ...(u.permisos || {}) };
    nuevos[id] = !nuevos[id];
    try {
      await updateDoc(doc(db, "usuarios", u.id), { permisos: nuevos });
    } catch (err) {
      console.log("[Permisos] alternarPermiso", err);
      avisar("error", "No se pudo actualizar el permiso.");
    }
  };

  const cambiarRol = async (u, rol) => {
    try {
      const cambios = { rol };
      if (esRolAdmin(rol)) cambios.permisos = todosEn(true);
      await updateDoc(doc(db, "usuarios", u.id), cambios);
    } catch (err) {
      console.log("[Permisos] cambiarRol", err);
      avisar("error", "No se pudo cambiar el rol.");
    }
  };

  const eliminar = async (u) => {
    if (u.id === miId) {
      avisar("error", "No puedes eliminar tu propio usuario.");
      return;
    }
    if (!window.confirm(`¿Eliminar al usuario "${u.usuario}"?`)) return;
    try {
      await deleteDoc(doc(db, "usuarios", u.id));
      if (edicion?.id === u.id) setEdicion(null);
      avisar("ok", "Usuario eliminado.");
    } catch (err) {
      console.log("[Permisos] eliminar", err);
      avisar("error", "No se pudo eliminar el usuario.");
    }
  };

  const verComoTrabajador = () => {
    setVistaTrabajador(true);
    navigate("/dashboard");
  };

  /* ---------- Render ---------- */

  if (cargando) {
    return (
      <div className="pm-page">
        <p className="pm-empty">Cargando…</p>
      </div>
    );
  }

  // Solo el administrador entra aquí
  if (!esAdminReal) return <Navigate to="/dashboard" replace />;

  return (
    <div className="pm-page">
      <BannerVista />

      <div className="pm-top">
        <div>
          <button type="button" className="pm-back" onClick={() => navigate("/dashboard")}>
            ← Volver al panel
          </button>
          <h1>Usuarios y permisos</h1>
          <p>Crea usuarios, cambia su nombre y contraseña, y elige qué módulos puede usar cada uno.</p>
        </div>
        <button type="button" className="pm-btn" onClick={verComoTrabajador}>
          Ver como trabajador
        </button>
      </div>

      {aviso && (
        <div className={`pm-alert is-${aviso.tipo}`} role="status">
          {aviso.texto}
        </div>
      )}

      <section className="pm-card">
        <h2>Crear usuario</h2>
        <form className="pm-form" onSubmit={crearUsuario}>
          <label className="pm-field">
            <span>Nombre</span>
            <input className="pm-input" value={form.nombre} onChange={campo("nombre")} autoComplete="off" />
          </label>
          <label className="pm-field">
            <span>Usuario</span>
            <input className="pm-input" value={form.usuario} onChange={campo("usuario")} autoComplete="off" />
          </label>
          <label className="pm-field">
            <span>Contraseña</span>
            <input className="pm-input" value={form.password} onChange={campo("password")} autoComplete="off" />
          </label>
          <label className="pm-field">
            <span>Rol</span>
            <select className="pm-input" value={form.rol} onChange={campo("rol")}>
              <option value="trabajador">Trabajador</option>
              <option value="admin">Administrador</option>
            </select>
          </label>

          {!esRolAdmin(form.rol) && (
            <div className="pm-field">
              <span>Módulos permitidos</span>
              <div className="pm-checks">
                {MODULOS.map((m) => (
                  <label key={m.id} className="pm-check">
                    <input
                      type="checkbox"
                      checked={!!form.permisos[m.id]}
                      onChange={() => alternarForm(m.id)}
                    />
                    {m.titulo}
                  </label>
                ))}
              </div>
            </div>
          )}

          <button type="submit" className="pm-btn" disabled={guardando}>
            {guardando ? "Guardando…" : "Crear usuario"}
          </button>
        </form>
      </section>

      <section className="pm-card">
        <h2>
          Equipo <span className="pm-count">{usuarios.length}</span>
        </h2>

        {cargandoLista ? (
          <p className="pm-empty">Cargando usuarios…</p>
        ) : usuarios.length === 0 ? (
          <p className="pm-empty">Aún no hay usuarios.</p>
        ) : (
          <ul className="pm-team pm-team-edit">
            {usuarios.map((u) => {
              const admin = esRolAdmin(u.rol);
              const soyYo = u.id === miId;
              const editando = edicion?.id === u.id;
              return (
                <li key={u.id} className="pm-user">
                  <div className="pm-user-head">
                    <span className="pm-avatar">{iniciales(u.nombre || u.usuario || "?")}</span>
                    <div>
                      <strong>{u.nombre || u.usuario}</strong>
                      <small>@{u.usuario}{soyYo ? " · tú" : ""}</small>
                    </div>
                    <select
                      className="pm-input pm-select-rol"
                      value={admin ? "admin" : "trabajador"}
                      onChange={(e) => cambiarRol(u, e.target.value)}
                      disabled={soyYo}
                      aria-label={`Rol de ${u.usuario}`}
                    >
                      <option value="trabajador">Trabajador</option>
                      <option value="admin">Administrador</option>
                    </select>
                  </div>

                  {editando ? (
                    <form className="pm-edit" onSubmit={guardarEdicion}>
                      <label className="pm-field">
                        <span>Nombre</span>
                        <input
                          className="pm-input"
                          value={edicion.nombre}
                          onChange={campoEdicion("nombre")}
                          autoComplete="off"
                        />
                      </label>
                      <label className="pm-field">
                        <span>Contraseña</span>
                        <input
                          className="pm-input"
                          value={edicion.password}
                          onChange={campoEdicion("password")}
                          autoComplete="off"
                        />
                      </label>
                      <div className="pm-edit-actions">
                        <button type="submit" className="pm-btn" disabled={guardandoEdicion}>
                          {guardandoEdicion ? "Guardando…" : "Guardar cambios"}
                        </button>
                        <button
                          type="button"
                          className="pm-btn pm-btn-ghost"
                          onClick={() => setEdicion(null)}
                        >
                          Cancelar
                        </button>
                      </div>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="pm-btn pm-btn-ghost"
                      onClick={() => empezarEdicion(u)}
                    >
                      Editar nombre y contraseña
                    </button>
                  )}

                  {admin ? (
                    <p className="pm-note">Acceso completo al sistema.</p>
                  ) : (
                    <ul className="pm-mods">
                      {MODULOS.map((m) => {
                        const on = u.permisos?.[m.id] === true;
                        return (
                          <li key={m.id}>
                            <div>
                              <strong>{m.titulo}</strong>
                            </div>
                            <span className={`pm-state ${on ? "is-on" : ""}`}>
                              {on ? "Visible" : "Oculto"}
                            </span>
                            <button
                              type="button"
                              className={`pm-switch ${on ? "is-on" : ""}`}
                              role="switch"
                              aria-checked={on}
                              aria-label={`${m.titulo} para ${u.usuario}`}
                              onClick={() => alternarPermiso(u, m.id)}
                            >
                              <span />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  <button
                    type="button"
                    className="pm-btn pm-btn-danger"
                    onClick={() => eliminar(u)}
                    disabled={soyYo}
                  >
                    Eliminar usuario
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

export default Permisos;