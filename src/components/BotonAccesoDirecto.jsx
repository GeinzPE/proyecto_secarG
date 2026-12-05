import { useEffect, useState } from "react";

/*
 * Botón "Descargar acceso directo".
 * - En Chrome / Edge (PC y Android) abre la ventana de "Instalar app":
 *   crea un acceso directo en el escritorio / menú inicio / pantalla del celular
 *   con el ícono de public/acceso-directo/icono.png.
 * - Si el navegador no lo permite, descarga un archivo "Secar G.url"
 *   (acceso directo de Windows) que abre la página.
 * - En iPhone muestra cómo hacerlo desde Safari.
 */

// El navegador avisa una sola vez (a veces antes de que cargue el Login),
// así que lo capturamos apenas se carga el archivo.
let promptGuardado = null;
const oyentes = new Set();

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    promptGuardado = e;
    oyentes.forEach((fn) => fn());
  });
  window.addEventListener("appinstalled", () => {
    promptGuardado = null;
    oyentes.forEach((fn) => fn());
  });
}

const yaInstalada = () =>
  window.matchMedia?.("(display-mode: standalone)").matches ||
  window.navigator.standalone === true;

const esIOS = () => /iphone|ipad|ipod/i.test(window.navigator.userAgent);

function descargarArchivoUrl() {
  const origen = window.location.origin;
  const contenido =
    `[InternetShortcut]\r\nURL=${origen}/dashboard\r\n` +
    `IconFile=${origen}/favicon.ico\r\nIconIndex=0\r\n`;
  const blob = new Blob([contenido], { type: "application/octet-stream" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "Secar G.url";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const estiloAviso = {
  position: "fixed",
  right: 20,
  bottom: 20,
  zIndex: 1000,
  maxWidth: 340,
  padding: "12px 16px",
  background: "#14161d",
  color: "#fff",
  borderRadius: 12,
  fontSize: 14,
  lineHeight: 1.4,
  boxShadow: "0 12px 28px -12px rgba(0,0,0,.45)",
  cursor: "pointer",
};

const IconDescarga = () => (
  <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 3v9.5M6 9l4 4 4-4M4 16.5h12" />
  </svg>
);

export default function BotonAccesoDirecto({ className = "dash-logout" }) {
  const [, refrescar] = useState(0);
  const [mensaje, setMensaje] = useState("");

  useEffect(() => {
    const fn = () => refrescar((n) => n + 1);
    oyentes.add(fn);
    return () => oyentes.delete(fn);
  }, []);

  // Si ya se abrió desde el acceso directo, no mostramos el botón
  if (yaInstalada()) return null;

  const alHacerClic = async () => {
    setMensaje("");

    if (promptGuardado) {
      const evento = promptGuardado;
      promptGuardado = null;
      evento.prompt();
      const { outcome } = await evento.userChoice;
      if (outcome === "accepted") {
        setMensaje("¡Listo! Ya tienes el acceso directo de Secar G.");
        setTimeout(() => setMensaje(""), 6000);
      }
      return;
    }

    if (esIOS()) {
      setMensaje(
        'En iPhone: toca el botón Compartir de Safari y elige "Agregar a pantalla de inicio".'
      );
      return;
    }

    descargarArchivoUrl();
    setMensaje(
      'Se descargó "Secar G.url". Muévelo a tu escritorio y ábrelo para entrar directo.'
    );
  };

  return (
    <>
      <button type="button" className={className} onClick={alHacerClic}>
        <IconDescarga />
        <span>Descargar acceso directo</span>
      </button>
      {mensaje && (
        <div role="status" onClick={() => setMensaje("")} style={estiloAviso}>
          {mensaje}
        </div>
      )}
    </>
  );
}
