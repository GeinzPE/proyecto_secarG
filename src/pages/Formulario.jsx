import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from "firebase/firestore";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { auth, db } from "../db/db.js";
import "../assets/style/formuser.css";

/* ───────────── Validación ───────────── */
const REGEX_NOMBRE = /^[\p{L}][\p{L}\s'’-]{1,59}$/u;

const validar = (valor, etiqueta) => {
  const v = valor.trim();
  if (!v) return `Ingresa tu ${etiqueta}.`;
  if (!REGEX_NOMBRE.test(v)) return `Usa solo letras (mínimo 2 caracteres).`;
  return "";
};

const ROLES = [
  {
    valor: "trabajador",
    titulo: "Trabajador",
    desc: "Acceso a las funciones de trabajo del día a día.",
  },
  {
    valor: "admin",
    titulo: "Administrador",
    desc: "Acceso completo a la plataforma. Solo puede haber uno.",
  },
];

/* ───────────── Mensajes de error al guardar ───────────── */
const mensajeError = (err) => {
  const code = err?.code || "";
  if (code === "permission-denied")
    return "No tienes permiso para completar el registro. Es posible que ya exista un administrador. Recarga la página e inténtalo de nuevo.";
  if (code === "unavailable" || code === "auth/network-request-failed")
    return "No pudimos conectar con el servidor. Revisa tu internet e inténtalo de nuevo.";
  return "No pudimos guardar tu información. Inténtalo nuevamente.";
};

/* ───────────── Íconos ───────────── */
const IconLock = () => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="4" y="9" width="12" height="8" rx="2" />
    <path d="M7 9V6.5a3 3 0 016 0V9" />
  </svg>
);
const IconUser = () => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="10" cy="7" r="3.2" />
    <path d="M3.8 16.5c.8-3 3.2-4.5 6.2-4.5s5.4 1.5 6.2 4.5" />
  </svg>
);
const IconShield = () => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 2.8l6 2.2v4.6c0 3.6-2.5 6.1-6 7.6-3.5-1.5-6-4-6-7.6V5z" />
    <path d="M7.4 10l1.9 1.9 3.4-3.6" />
  </svg>
);
const IconAlert = () => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="10" cy="10" r="7.5" />
    <path d="M10 6v4.5M10 13.5h.01" />
  </svg>
);
const IconInfo = () => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="10" cy="10" r="7.5" />
    <path d="M10 9v4.5M10 6.5h.01" />
  </svg>
);
const IconClose = () => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M6 6l8 8M14 6l-8 8" />
  </svg>
);

/* ───────────── Componente ───────────── */
function FormUser() {
  const navigate = useNavigate();
  const location = useLocation();

  const [user, setUser] = useState(null);
  const [iniciando, setIniciando] = useState(true);

  const [nombre, setNombre] = useState("");
  const [apellido, setApellido] = useState("");
  const [rol, setRol] = useState("trabajador");

  const [hayAdmin, setHayAdmin] = useState(true); // por seguridad, asumimos que sí hasta comprobar
  const [rolesVerificados, setRolesVerificados] = useState(false);

  const [tocado, setTocado] = useState({ nombre: false, apellido: false });
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState(null); // { tipo: "error" | "info", texto }

  const enCurso = useRef(false);
  const montado = useRef(true);
  const refNombre = useRef(null);
  const refApellido = useRef(null);

  const errNombre = validar(nombre, "nombre");
  const errApellido = validar(apellido, "apellido");

  /* ¿Ya existe un administrador?
     Colección: usuarios  ·  Campo: rol  ·  Valor: "admin"
     También se considera admin si existe el documento centinela config/admin. */
  const existeAdmin = async () => {
    const q = query(collection(db, "usuarios"), where("rol", "==", "admin"), limit(1));
    const snap = await getDocs(q);
    if (!snap.empty) return true;

    const centinela = await getDoc(doc(db, "config", "admin"));
    return centinela.exists();
  };

  useEffect(() => {
    montado.current = true;

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      // Sin sesión → al login
      if (!currentUser) {
        navigate("/", { replace: true });
        return;
      }

      // Si ya está registrado, no tiene nada que hacer aquí
      try {
        const snap = await getDoc(doc(db, "usuarios", currentUser.uid));
        if (snap.exists()) {
          navigate("/dashboard", { replace: true });
          return;
        }
      } catch (e) {
        console.error("[FormUser] getDoc", e);
      }

      if (!montado.current) return;

      // Pre-rellenar con el nombre de Google (se puede editar)
      const base = (location.state?.nombre || currentUser.displayName || "").trim();
      if (base) {
        const partes = base.split(/\s+/);
        const corte = partes.length >= 4 ? 2 : 1;
        setNombre(partes.slice(0, corte).join(" "));
        setApellido(partes.slice(corte).join(" "));
      }

      setUser(currentUser);

      // Verificar si ya hay administrador
      try {
        const hay = await existeAdmin();
        if (montado.current) {
          setHayAdmin(hay);
          setRolesVerificados(true);
          if (hay) setRol("trabajador");
        }
      } catch (e) {
        console.error("[FormUser] existeAdmin", e);
        if (montado.current) {
          setHayAdmin(true); // ante la duda, solo Trabajador
          setRolesVerificados(false);
          setRol("trabajador");
        }
      }

      if (montado.current) setIniciando(false);
    });

    return () => {
      montado.current = false;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate]);

  const guardarUsuario = async (e) => {
    e.preventDefault();
    if (enCurso.current) return;

    setTocado({ nombre: true, apellido: true });
    if (errNombre) {
      refNombre.current?.focus();
      return;
    }
    if (errApellido) {
      refApellido.current?.focus();
      return;
    }

    enCurso.current = true;
    setGuardando(true);
    setAviso(null);

    try {
      // Si eligió admin, volvemos a comprobar justo antes de guardar
      if (rol === "admin") {
        const ya = await existeAdmin();
        if (ya) {
          setHayAdmin(true);
          setRol("trabajador");
          setAviso({
            tipo: "info",
            texto:
              "Mientras completabas el formulario ya se asignó un administrador. Continúa como Trabajador.",
          });
          return;
        }
      }

      // Guardado atómico: usuario + (si es admin) documento centinela
      const batch = writeBatch(db);

      batch.set(doc(db, "usuarios", user.uid), {
        uid: user.uid,
        nombre: nombre.trim(),
        apellido: apellido.trim(),
        correo: user.email,
        rol,
        fecha_registro: serverTimestamp(),
      });

      if (rol === "admin") {
        batch.set(doc(db, "config", "admin"), {
          uid: user.uid,
          fecha: serverTimestamp(),
        });
      }

      await batch.commit();

      navigate("/dashboard", { replace: true });
    } catch (err) {
      console.error("[FormUser]", err?.code || err);

      // Si falló siendo admin, probablemente otro tomó el rol: re-verificamos
      if (rol === "admin" && err?.code === "permission-denied") {
        try {
          const ya = await existeAdmin();
          if (ya && montado.current) {
            setHayAdmin(true);
            setRol("trabajador");
            setAviso({
              tipo: "info",
              texto:
                "Mientras completabas el formulario ya se asignó un administrador. Continúa como Trabajador.",
            });
            return;
          }
        } catch (e2) {
          console.error("[FormUser] re-verificación", e2);
        }
      }

      if (montado.current) setAviso({ tipo: "error", texto: mensajeError(err) });
    } finally {
      enCurso.current = false;
      if (montado.current) setGuardando(false);
    }
  };

  const usarOtraCuenta = async () => {
    try {
      await signOut(auth);
    } catch (e) {
      console.error("[FormUser] signOut", e);
    }
    navigate("/", { replace: true });
  };

  /* ───── Cargando ───── */
  if (iniciando) {
    return (
      <div className="fu-page fu-center">
        <div className="fu-loader" role="status" aria-label="Cargando">
          <span className="fu-spinner" />
          <p>Preparando tu registro…</p>
        </div>
      </div>
    );
  }

  const inicial = (nombre || user?.displayName || user?.email || "?").trim().charAt(0).toUpperCase();

  // Si ya existe un admin, el rol "admin" ni se muestra
  const rolesVisibles = ROLES.filter((r) => !(r.valor === "admin" && hayAdmin));

  return (
    <div className="fu-page">
      {/* Barra superior con marca */}
      <header className="fu-top">
        <div className="fu-logo">
          <img className="fu-mark" src="/acceso-directo/logo-redondo.png" alt="" />
          <div className="fu-company">
            <strong>Secar G</strong>
            <span>S.A.C.</span>
          </div>
        </div>
      </header>

      <main className="fu-main">
        <form className="fu-card" onSubmit={guardarUsuario} noValidate>
          {/* Cabecera */}
          <div className="fu-head">
            <div className="fu-avatar" aria-hidden="true">
              {user?.photoURL ? (
                <img src={user.photoURL} alt="" referrerPolicy="no-referrer" />
              ) : (
                <span>{inicial}</span>
              )}
            </div>
            <div>
              <p className="fu-eyebrow">Último paso</p>
              <h1 className="fu-title">Completa tu información</h1>
            </div>
          </div>
          <p className="fu-sub">
            Es tu primer ingreso. Confirma tus datos y elige tu rol para entrar al panel.
          </p>

          {/* Correo (solo lectura) */}
          <div className="fu-field">
            <label htmlFor="fu-correo">Correo</label>
            <div className="fu-readonly">
              <input id="fu-correo" type="email" value={user?.email || ""} readOnly tabIndex={-1} />
              <span className="fu-readonly-icon"><IconLock /></span>
            </div>
          </div>

          {/* Nombre y apellido */}
          <div className="fu-row">
            <div className="fu-field">
              <label htmlFor="fu-nombre">Nombre</label>
              <input
                id="fu-nombre"
                ref={refNombre}
                type="text"
                autoComplete="given-name"
                placeholder="Ej. Carlos"
                maxLength={60}
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                onBlur={() => setTocado((t) => ({ ...t, nombre: true }))}
                aria-invalid={tocado.nombre && !!errNombre}
                aria-describedby={tocado.nombre && errNombre ? "fu-err-nombre" : undefined}
                className={tocado.nombre && errNombre ? "fu-input fu-invalid" : "fu-input"}
                disabled={guardando}
              />
              {tocado.nombre && errNombre && (
                <p className="fu-error" id="fu-err-nombre">{errNombre}</p>
              )}
            </div>

            <div className="fu-field">
              <label htmlFor="fu-apellido">Apellido</label>
              <input
                id="fu-apellido"
                ref={refApellido}
                type="text"
                autoComplete="family-name"
                placeholder="Ej. Ramírez"
                maxLength={60}
                value={apellido}
                onChange={(e) => setApellido(e.target.value)}
                onBlur={() => setTocado((t) => ({ ...t, apellido: true }))}
                aria-invalid={tocado.apellido && !!errApellido}
                aria-describedby={tocado.apellido && errApellido ? "fu-err-apellido" : undefined}
                className={tocado.apellido && errApellido ? "fu-input fu-invalid" : "fu-input"}
                disabled={guardando}
              />
              {tocado.apellido && errApellido && (
                <p className="fu-error" id="fu-err-apellido">{errApellido}</p>
              )}
            </div>
          </div>

          {/* Rol */}
          <fieldset className="fu-roles" disabled={guardando}>
            <legend>Tu rol</legend>

            <div className="fu-roles-grid" role="radiogroup" aria-label="Rol">
              {rolesVisibles.map((r) => {
                const activo = rol === r.valor;
                return (
                  <label
                    key={r.valor}
                    className={`fu-role${activo ? " is-active" : ""}`}
                  >
                    <input
                      type="radio"
                      name="rol"
                      value={r.valor}
                      checked={activo}
                      onChange={() => setRol(r.valor)}
                    />
                    <span className="fu-role-icon">
                      {r.valor === "admin" ? <IconShield /> : <IconUser />}
                    </span>
                    <span className="fu-role-body">
                      <span className="fu-role-title">{r.titulo}</span>
                      <span className="fu-role-desc">{r.desc}</span>
                    </span>
                    <span className="fu-radio" aria-hidden="true" />
                  </label>
                );
              })}
            </div>

            {!rolesVerificados && (
              <p className="fu-hint">
                No pudimos verificar los roles disponibles, por eso solo se muestra Trabajador.
              </p>
            )}
          </fieldset>

          {/* Avisos */}
          {aviso && (
            <div
              className={`fu-notice fu-notice--${aviso.tipo}`}
              role={aviso.tipo === "error" ? "alert" : "status"}
            >
              <span className="fu-notice-icon">
                {aviso.tipo === "error" ? <IconAlert /> : <IconInfo />}
              </span>
              <span className="fu-notice-text">{aviso.texto}</span>
              <button type="button" className="fu-notice-close" onClick={() => setAviso(null)} aria-label="Cerrar aviso">
                <IconClose />
              </button>
            </div>
          )}

          {/* Acciones */}
          <button type="submit" className="fu-btn" disabled={guardando} aria-busy={guardando}>
            {guardando && <span className="fu-spinner fu-spinner--light" aria-hidden="true" />}
            {guardando ? "Guardando…" : "Guardar y continuar"}
          </button>

          <button type="button" className="fu-link" onClick={usarOtraCuenta} disabled={guardando}>
            Usar otra cuenta
          </button>
        </form>

        <p className="fu-copy">© {new Date().getFullYear()} Secar G S.A.C.</p>
      </main>
    </div>
  );
}

export default FormUser;