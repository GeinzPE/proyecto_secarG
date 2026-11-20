import { signInWithPopup, signOut } from "firebase/auth";
import { auth, provider, db } from "../db/db.js";
import { useNavigate } from "react-router-dom";
import { doc, getDoc } from "firebase/firestore";
import { useEffect, useRef, useState } from "react";
import "../assets/style/login.css";

/* ───────────── Mensajes por tipo de error ─────────────
   tipo "info"  → aviso suave (el usuario hizo algo a propósito)
   tipo "error" → algo falló de verdad
   null         → no se muestra nada
*/
const ERRORES = {
  // Popup
  "auth/popup-closed-by-user": {
    tipo: "info",
    texto: "Cerraste la ventana antes de terminar. Cuando quieras, vuelve a intentarlo.",
  },
  "auth/cancelled-popup-request": null, // se abrió otro popup encima: no es un error real
  "auth/popup-blocked": {
    tipo: "error",
    texto:
      "Tu navegador bloqueó la ventana de Google. Permite las ventanas emergentes para este sitio e inténtalo de nuevo.",
  },

  // Red
  "auth/network-request-failed": {
    tipo: "error",
    texto: "Sin conexión con el servidor. Revisa tu internet e inténtalo de nuevo.",
  },
  "unavailable": {
    tipo: "error",
    texto: "No pudimos conectar con el servidor. Revisa tu internet e inténtalo de nuevo.",
  },

  // Cuenta
  "auth/user-disabled": {
    tipo: "error",
    texto: "Esta cuenta está deshabilitada. Comunícate con el administrador de Secar G.",
  },
  "auth/account-exists-with-different-credential": {
    tipo: "error",
    texto: "Ya existe una cuenta con este correo usando otro método de acceso.",
  },
  "auth/too-many-requests": {
    tipo: "error",
    texto: "Demasiados intentos. Espera unos minutos antes de volver a intentarlo.",
  },

  // Configuración (solo debería verse en desarrollo)
  "auth/unauthorized-domain": {
    tipo: "error",
    texto: "Este dominio no está autorizado para iniciar sesión. Avisa al administrador.",
  },
  "auth/operation-not-allowed": {
    tipo: "error",
    texto: "El acceso con Google no está habilitado. Avisa al administrador.",
  },

  // Firestore
  "permission-denied": {
    tipo: "error",
    texto: "No tienes permiso para acceder. Comunícate con el administrador de Secar G.",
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

function Login() {
  const navigate = useNavigate();
  const [cargando, setCargando] = useState(false);
  const [aviso, setAviso] = useState(null); // { tipo, texto } | null

  const enCurso = useRef(false); // evita doble clic / doble popup
  const montado = useRef(true);

  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);

  const loginGoogle = async () => {
    if (enCurso.current) return;

    // Sin internet: ni intentamos abrir el popup
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setAviso(ERRORES["auth/network-request-failed"]);
      return;
    }

    enCurso.current = true;
    setCargando(true);
    setAviso(null);

    let autenticado = false;

    try {
      const result = await signInWithPopup(auth, provider);
      const user = result.user;
      autenticado = true;

      const docRef = doc(db, "usuarios", user.uid);
      const docSnap = await getDoc(docRef);

      if (docSnap.exists()) {
        // Ya está registrado
        navigate("/dashboard");
      } else {
        // Es su primer ingreso
        navigate("/formulario", {
          state: {
            uid: user.uid,
            nombre: user.displayName,
            email: user.email,
            foto: user.photoURL,
          },
        });
      }
    } catch (err) {
      console.error("[Login]", err?.code || err);

      // Si Google autenticó pero falló la lectura en Firestore,
      // cerramos la sesión para no dejar al usuario a medias.
      if (autenticado) {
        try {
          await signOut(auth);
        } catch (e) {
          console.error("[Login] signOut", e);
        }
      }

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
          <div className="login-mark" aria-hidden="true">SG</div>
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
            <li><IconCheck /> Acceso seguro con tu cuenta de Google</li>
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
            Inicia sesión con tu cuenta de Google para entrar a tu panel.
          </p>

          <button
            type="button"
            className="login-btn"
            onClick={loginGoogle}
            disabled={cargando}
            aria-busy={cargando}
          >
            {cargando ? (
              <span className="login-spinner" aria-hidden="true" />
            ) : (
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84c-.21 1.13-.84 2.08-1.79 2.72v2.26h2.9c1.7-1.56 2.69-3.87 2.69-6.62z" />
                <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.9-2.26c-.8.54-1.83.86-3.06.86-2.35 0-4.34-1.59-5.05-3.72H.96v2.33C2.44 15.98 5.48 18 9 18z" />
                <path fill="#FBBC05" d="M3.95 10.7c-.18-.54-.28-1.11-.28-1.7s.1-1.16.28-1.7V4.97H.96A8.99 8.99 0 000 9c0 1.45.35 2.83.96 4.03l2.99-2.33z" />
                <path fill="#EA4335" d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0 5.48 0 2.44 2.02.96 4.97l2.99 2.33C4.66 5.17 6.65 3.58 9 3.58z" />
              </svg>
            )}
            {cargando ? "Conectando…" : "Continuar con Google"}
          </button>

          {/* Pista mientras el popup está abierto */}
          {cargando && (
            <p className="login-hint" role="status">
              Completa el acceso en la ventana de Google.
            </p>
          )}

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
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="4" y="9" width="12" height="8" rx="2" />
              <path d="M7 9V6.5a3 3 0 016 0V9" />
            </svg>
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