import { db, auth } from "../db/db.js";
import { useNavigate } from "react-router-dom";
import { collection, query, where, limit, getDocs } from "firebase/firestore";
import { signInAnonymously, signOut } from "firebase/auth";
import { useEffect, useRef, useState } from "react";
import "../assets/style/login.css";

/* ───────────── Mensajes de error ───────────── */
const ERRORES = {
  vacio: {
    tipo: "info",
    texto: "Escribe tu usuario y tu contraseña para continuar.",
  },
  credenciales: {
    tipo: "error",
    texto: "Usuario o contraseña incorrectos. Revísalos e inténtalo de nuevo.",
  },
  incompleto: {
    tipo: "error",
    texto: "Tu usuario no tiene la contraseña configurada. Comunícate con el administrador de Secar G.",
  },
  red: {
    tipo: "error",
    texto: "Sin conexión con el servidor. Revisa tu internet e inténtalo de nuevo.",
  },
  "permission-denied": {
    tipo: "error",
    texto: "No tienes permiso para acceder. Comunícate con el administrador de Secar G.",
  },
  unavailable: {
    tipo: "error",
    texto: "No pudimos conectar con el servidor. Revisa tu internet e inténtalo de nuevo.",
  },
  "auth/operation-not-allowed": {
    tipo: "error",
    texto: "El acceso anónimo no está activado en Firebase. Avisa al administrador.",
  },
  "auth/network-request-failed": {
    tipo: "error",
    texto: "No pudimos conectar con el servidor. Revisa tu internet e inténtalo de nuevo.",
  },
};

const ERROR_GENERICO = {
  tipo: "error",
  texto: "No pudimos iniciar sesión. Inténtalo nuevamente en unos segundos.",
};

const IconCheck = () => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 10.5l3.2 3.2L15 6.8" />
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

const IconUser = () => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="10" cy="6.5" r="3.2" />
    <path d="M3.5 17c.8-3.2 3.3-5 6.5-5s5.7 1.8 6.5 5" />
  </svg>
);

const IconLock = () => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="4" y="9" width="12" height="8" rx="2" />
    <path d="M7 9V6.5a3 3 0 016 0V9" />
  </svg>
);

function Login() {
  const navigate = useNavigate();
  const [usuario, setUsuario] = useState("");
  const [password, setPassword] = useState("");
  const [verPass, setVerPass] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [aviso, setAviso] = useState(null); // { tipo, texto } | null

  const enCurso = useRef(false); // evita doble envío
  const montado = useRef(true);

  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);

  // Si el login falla, no dejamos abierta la sesión anónima
  const cerrarAnonima = () => signOut(auth).catch(() => {});

  const iniciarSesion = async (e) => {
    e.preventDefault();
    console.log("[Login] 1. Click en Ingresar");

    if (enCurso.current) {
      console.warn("[Login] Ya hay un intento en curso, se ignora");
      return;
    }

    const user = usuario.trim();
    const pass = password;

    if (!user || !pass) {
      console.warn("[Login] 2. Campos vacíos");
      setAviso(ERRORES.vacio);
      return;
    }

    // Sin internet: ni intentamos consultar
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      console.warn("[Login] 2. Sin internet");
      setAviso(ERRORES.red);
      return;
    }

    enCurso.current = true;
    setCargando(true);
    setAviso(null);

    try {
      // Sesión anónima de Firebase: es lo que permite leer/escribir en Firestore
      if (!auth.currentUser) {
        console.log("[Login] 3. Iniciando sesión anónima en Firebase ...");
        await signInAnonymously(auth);
      }

      console.log("[Login] 4. Consultando Firestore → usuarios donde usuario ==", user);
      const q = query(
        collection(db, "usuarios"),
        where("usuario", "==", user),
        limit(1)
      );
      const snap = await getDocs(q);
      console.log("[Login] 5. Firestore respondió. Documentos encontrados:", snap.size);

      if (snap.empty) {
        console.warn("[Login] ❌ No existe ningún documento con ese usuario");
        await cerrarAnonima();
        if (montado.current) setAviso(ERRORES.credenciales);
        return;
      }

      const docUser = snap.docs[0];
      const data = docUser.data();
      console.log("[Login] 6. Documento:", {
        id: docUser.id,
        campos: Object.keys(data),
        usuario: data.usuario,
        rol: data.rol,
        tienePassword: !!data.password,
      });

      if (!data.password) {
        console.warn("[Login] ❌ El documento no tiene campo 'password'");
        await cerrarAnonima();
        if (montado.current) setAviso(ERRORES.incompleto);
        return;
      }

      if (data.password !== pass) {
        console.warn("[Login] ❌ La contraseña no coincide");
        await cerrarAnonima();
        if (montado.current) setAviso(ERRORES.credenciales);
        return;
      }

      // ✅ Credenciales correctas → guardamos la sesión (sin la contraseña)
      const sesion = {
        id: docUser.id,
        usuario: data.usuario,
        nombre: data.nombre || data.usuario,
        rol: data.rol || "user",
      };
      localStorage.setItem("sesion", JSON.stringify(sesion));
      console.log("[Login] 7. ✅ Credenciales correctas. Sesión guardada:", localStorage.getItem("sesion"));

      console.log("[Login] 8. Navegando a /dashboard ...");
      navigate("/dashboard", { replace: true });
    } catch (err) {
      console.error("[Login] ❌ Error:", err?.code, err?.message, err);
      await cerrarAnonima();

      if (montado.current) {
        const def = Object.prototype.hasOwnProperty.call(ERRORES, err?.code)
          ? ERRORES[err.code]
          : ERROR_GENERICO;
        setAviso(def);
      }
    } finally {
      enCurso.current = false;
      if (montado.current) setCargando(false);
    }
  };

  return (
    <div className="login-page">
      {/* ───── Panel de marca ───── */}
      <aside className="login-brand">
        <div className="login-logo">
          <img className="login-mark" src="/acceso-directo/logo-redondo.png" alt="" />
          <div className="login-company">
            <strong>Secar G</strong>
            <span>S.A.C.</span>
          </div>
        </div>

        <div className="login-hero">
          <h1>
            Tu operación, <em>organizada</em> en un solo lugar.
          </h1>
          <p>
            Plataforma de gestión de Secar G S.A.C. Accede de forma segura y
            continúa donde lo dejaste.
          </p>

          <ul className="login-points">
            <li><IconCheck /> Acceso con tu usuario y contraseña</li>
            <li><IconCheck /> Información centralizada y siempre disponible</li>
            <li><IconCheck /> Disponible desde cualquier dispositivo</li>
          </ul>
        </div>

        <div className="login-copy">
          © {new Date().getFullYear()} Secar G S.A.C. Todos los derechos reservados.
        </div>
      </aside>

      {/* ───── Panel de acceso ───── */}
      <main className="login-panel">
        <div className="login-card">
          <p className="login-eyebrow">Portal de acceso</p>
          <h1 className="login-title">Bienvenido de vuelta</h1>
          <p className="login-sub">
            Ingresa tu usuario y contraseña para entrar a tu panel.
          </p>

          <form className="login-form" onSubmit={iniciarSesion} noValidate>
            <label className="login-field">
              <span className="login-label">Usuario</span>
              <span className="login-input-wrap">
                <IconUser />
                <input
                  type="text"
                  className="login-input"
                  value={usuario}
                  onChange={(e) => setUsuario(e.target.value)}
                  placeholder="Tu usuario"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  disabled={cargando}
                  autoFocus
                />
              </span>
            </label>

            <label className="login-field">
              <span className="login-label">Contraseña</span>
              <span className="login-input-wrap">
                <IconLock />
                <input
                  type={verPass ? "text" : "password"}
                  className="login-input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Tu contraseña"
                  autoComplete="current-password"
                  disabled={cargando}
                />
                <button
                  type="button"
                  className="login-toggle-pass"
                  onClick={() => setVerPass((v) => !v)}
                  aria-label={verPass ? "Ocultar contraseña" : "Mostrar contraseña"}
                  tabIndex={-1}
                >
                  {verPass ? "Ocultar" : "Ver"}
                </button>
              </span>
            </label>

            <button
              type="submit"
              className="login-btn"
              disabled={cargando}
              aria-busy={cargando}
            >
              {cargando && <span className="login-spinner" aria-hidden="true" />}
              {cargando ? "Ingresando…" : "Ingresar"}
            </button>
          </form>

          {/* Avisos: error real o info suave */}
          {aviso && (
            <div
              className={`login-notice login-notice--${aviso.tipo}`}
              role={aviso.tipo === "error" ? "alert" : "status"}
            >
              <span className="login-notice-icon">
                {aviso.tipo === "error" ? <IconAlert /> : <IconInfo />}
              </span>
              <span className="login-notice-text">{aviso.texto}</span>
              <button
                type="button"
                className="login-notice-close"
                onClick={() => setAviso(null)}
                aria-label="Cerrar aviso"
              >
                <IconClose />
              </button>
            </div>
          )}

          <div className="login-divider" />

          <p className="login-secure">
            <IconLock />
            Conexión protegida
          </p>

          <p className="login-foot">
            Al continuar aceptas nuestros Términos y Política de Privacidad.
          </p>
        </div>
      </main>
    </div>
  );
}

export default Login;