import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { collection, doc, getDoc } from "firebase/firestore";
import { db } from "../db/db.js";
import { asegurarFirebase, cerrarTodo } from "../db/sesion.js";
import { alCerrarSesion, escuchar } from "../db/escucha.js";
import { BannerVista, usePermisos } from "../hooks/usePermisos.jsx";
import "../assets/style/dashboard.css";
import "../assets/style/dashboard-vista.css";
import "../assets/style/permisos.css";
import BotonAccesoDirecto from "../components/BotonAccesoDirecto.jsx";
import BotonActualizar from "../components/BotonActualizar.jsx";

/* ---------- Sesión: viene de localStorage (la guarda Login.jsx) ---------- */

const leerSesion = () => {
  try {
    return JSON.parse(localStorage.getItem("sesion"));
  } catch {
    return null;
  }
};

// Trae el perfil actualizado desde Firestore; si falla, usa lo guardado en la sesión
async function buscarPerfil(sesion) {
  try {
    await asegurarFirebase(); // Firestore exige sesión de Firebase
    const snap = await getDoc(doc(db, "usuarios", sesion.id));
    if (snap.exists()) return snap.data();
  } catch (e) {
    console.log("[Dashboard] buscarPerfil", e);
  }
  return sesion;
}

const ROLES = {
  admin: "Administrador",
  administrador: "Administrador",
  trabajador: "Trabajador",
};

const nombreDeRol = (rol = "") => {
  const r = String(rol).trim().toLowerCase();
  if (!r) return "";
  return ROLES[r] || r.charAt(0).toUpperCase() + r.slice(1);
};

const esAdmin = (rol = "") =>
  ["admin", "administrador"].includes(String(rol).trim().toLowerCase());

const iniciales = (nombre = "") =>
  nombre
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join("");

const saludo = () => {
  const h = new Date().getHours();
  if (h < 12) return "Buenos días";
  if (h < 19) return "Buenas tardes";
  return "Buenas noches";
};

const hoyLargo = () => {
  const t = new Date().toLocaleDateString("es-PE", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/* ---------- Utilidades para las vistas previas ---------- */

const num = (v) => (v === "" || v == null ? 0 : Number(v) || 0);
const entero = (n) => Number(n || 0).toLocaleString("es-PE", { maximumFractionDigits: 0 });
const decimal = (n) => Number(n || 0).toLocaleString("es-PE", { maximumFractionDigits: 1 });
const soles = (n) => `S/ ${entero(n)}`;
const plural = (n, uno, varios) => `${entero(n)} ${n === 1 ? uno : varios}`;

const inicioDeDia = (f) => new Date(f.getFullYear(), f.getMonth(), f.getDate());
const diasEntre = (desde, hasta) =>
  Math.round((inicioDeDia(hasta) - inicioDeDia(desde)) / 86400000);

// Los registros de combustible guardan la fecha como "9/9/2026"
const textoFecha = (f) => `${f.getDate()}/${f.getMonth() + 1}/${f.getFullYear()}`;
const mesDeTexto = (t) => {
  if (typeof t !== "string") return null;
  const [d, m, y] = t.split("/").map(Number);
  return d && m && y ? { m, y } : null;
};

// Timestamp de Firestore -> Date
const aFecha = (ts) => (ts && ts.toDate ? ts.toDate() : null);

const AVISO_DEFECTO = 15;
const avisoDe = (v) => (Number.isFinite(v.avisar_dias) ? v.avisar_dias : AVISO_DEFECTO);
const PESO = { vigente: 0, pronto: 1, vencido: 2 };

// Igual que en la pantalla de Vehículos
const estadoFecha = (fecha, aviso) => {
  if (!fecha) return { tipo: "vencido", dias: null };
  const restan = diasEntre(new Date(), fecha);
  if (restan < 0) return { tipo: "vencido", dias: restan };
  if (restan <= aviso) return { tipo: "pronto", dias: restan };
  return { tipo: "vigente", dias: restan };
};

const estadoStock = (p) => {
  const s = num(p.stock);
  if (s <= 0) return "out";
  if (s <= num(p.stockMin)) return "low";
  return "ok";
};

/* ---------- Iconos ---------- */

const Icono = ({ children, size = 24, ...rest }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    {...rest}
  >
    {children}
  </svg>
);

const IconGota = (p) => (
  <Icono {...p}>
    <path d="M12 3.5s6 6.3 6 10.4a6 6 0 01-12 0C6 9.8 12 3.5 12 3.5z" />
  </Icono>
);
const IconPersonas = (p) => (
  <Icono {...p}>
    <circle cx="9" cy="8.5" r="3.2" />
    <path d="M3.5 19c.4-3 2.6-4.8 5.5-4.8s5.1 1.8 5.5 4.8" />
    <path d="M15.5 5.7a3.2 3.2 0 010 5.6M17.5 14.5c1.8.6 2.8 2.1 3 4.5" />
  </Icono>
);
const IconCaja = (p) => (
  <Icono {...p}>
    <path d="M3.5 7.5L12 3l8.5 4.5v9L12 21l-8.5-4.5v-9z" />
    <path d="M3.5 7.5L12 12l8.5-4.5M12 12v9" />
  </Icono>
);
const IconCamion = (p) => (
  <Icono {...p}>
    <path d="M2.5 6.5h11v9h-11zM13.5 9.5h4l3 3v3h-7" />
    <circle cx="7" cy="17.5" r="1.8" />
    <circle cx="17" cy="17.5" r="1.8" />
  </Icono>
);
const IconFlecha = (p) => (
  <Icono {...p}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </Icono>
);
const IconEscudo = (p) => (
  <Icono {...p}>
    <path d="M12 3l7 3v5.5c0 4.2-2.9 7.6-7 9.5-4.1-1.9-7-5.3-7-9.5V6l7-3z" />
    <path d="M9 12l2.2 2.2L15.5 10" />
  </Icono>
);
const IconUsuario = (p) => (
  <Icono {...p}>
    <circle cx="12" cy="8.5" r="3.5" />
    <path d="M5 20c.5-3.6 3.2-5.5 7-5.5s6.5 1.9 7 5.5" />
  </Icono>
);
const IconSalir = (p) => (
  <Icono {...p}>
    <path d="M14 4h4.5A1.5 1.5 0 0120 5.5v13a1.5 1.5 0 01-1.5 1.5H14M10 8l-4 4 4 4M6 12h9" />
  </Icono>
);

/* ---------- Secciones ---------- */
// "permiso" es la clave que se consulta con puede(...) del hook usePermisos.
// "etiquetas" son los 3 datos de la vista previa: se muestran desde el inicio
// (aunque los números estén cargando) para que la tarjeta no cambie de tamaño.

const SECCIONES = [
  {
    id: "combustible",
    title: "Combustible",
    sub: "Guías, campos, pesos y cargas por vehículo",
    ruta: "/combustible",
    tono: "fuel",
    Icono: IconGota,
    permiso: "combustible",
    etiquetas: ["Viajes hoy", "Galones del mes", "Gasto del mes"],
  },
  {
    id: "vehiculos",
    title: "Vehículos",
    sub: "Flota, SOAT y revisión técnica",
    ruta: "/vehiculos", // sin tilde, igual que en App.jsx
    tono: "car",
    Icono: IconCamion,
    permiso: "vehiculos",
    etiquetas: ["Vigentes", "Por vencer", "Vencidos"],
  },
  {
    id: "trabajadores",
    title: "Trabajadores",
    sub: "Equipo, roles y choferes",
    ruta: "/trabajadores",
    tono: "people",
    Icono: IconPersonas,
    permiso: "trabajadores",
    etiquetas: ["Total", "Choferes", "Otros"],
  },
  {
    id: "productos",
    title: "Productos",
    sub: "Stock de llantas, aros, aceites y repuestos",
    ruta: "/productos",
    tono: "box",
    Icono: IconCaja,
    permiso: "productos",
    etiquetas: ["Productos", "Stock bajo", "Agotados"],
  },
];

// Qué colecciones de Firestore necesita la vista previa de cada sección
const FUENTES = {
  combustible: [
    ["viajes", "control_conbustible"],
    ["consumos", "consumo_combustible"],
  ],
  vehiculos: [["vehiculos", "veiculo"]],
  trabajadores: [["trabajadores", "trabajadores"]],
  productos: [["productos", "productos"]],
};

/* ---------- Cálculo de cada vista previa ---------- */
// Cada función recibe los datos ya cargados y devuelve:
//   { valores: [v1, v2, v3], tonos: [..], nota: { texto, tono } }

function vistaCombustible({ viajes, consumos }) {
  const hoy = new Date();
  const hoyTxt = textoFecha(hoy);

  const deHoy = viajes.filter((r) => r.fecha === hoyTxt);
  const tnHoy = deHoy.reduce((a, r) => a + num(r.peso?.total), 0);

  let galones = 0;
  let gasto = 0;
  consumos.forEach((r) => {
    const f = mesDeTexto(r.fecha);
    if (f && f.m === hoy.getMonth() + 1 && f.y === hoy.getFullYear()) {
      galones += num(r.galones);
      gasto += num(r.total);
    }
  });

  return {
    valores: [entero(deHoy.length), entero(galones), soles(gasto)],
    tonos: ["", "", ""],
    nota:
      deHoy.length > 0
        ? { texto: `${decimal(tnHoy)} tn transportadas hoy`, tono: "ok" }
        : { texto: "Aún no hay viajes registrados hoy", tono: "" },
  };
}

function vistaVehiculos({ vehiculos }) {
  let vigente = 0;
  let pronto = 0;
  let vencido = 0;
  let proximo = null; // { dias, placa, doc }

  vehiculos.forEach((v) => {
    const aviso = avisoDe(v);
    const docs = [
      { nombre: "SOAT", fecha: aFecha(v.soat_vencimiento) },
      // En Firestore la revisión técnica sigue en el campo "circulacion_vencimiento"
      { nombre: "Revisión técnica", fecha: aFecha(v.circulacion_vencimiento) },
    ];
    if (v.carreta?.activo)
      docs.push({ nombre: "Revisión técnica (carreta)", fecha: aFecha(v.carreta.vencimiento) });

    let general = "vigente";
    docs.forEach((d) => {
      const e = estadoFecha(d.fecha, aviso);
      if (PESO[e.tipo] > PESO[general]) general = e.tipo;
      if (e.dias !== null && e.dias >= 0 && (!proximo || e.dias < proximo.dias))
        proximo = { dias: e.dias, placa: v.placa, doc: d.nombre };
    });

    if (general === "vigente") vigente += 1;
    else if (general === "pronto") pronto += 1;
    else vencido += 1;
  });

  let nota;
  if (!vehiculos.length) nota = { texto: "Aún no hay vehículos registrados", tono: "" };
  else if (vencido > 0)
    nota = {
      texto: `${plural(vencido, "vehículo", "vehículos")} con documentos vencidos`,
      tono: "bad",
    };
  else if (proximo)
    nota = {
      texto: `${proximo.placa} · ${proximo.doc} ${
        proximo.dias === 0 ? "vence hoy" : `en ${plural(proximo.dias, "día", "días")}`
      }`,
      tono: proximo.dias <= 15 ? "warn" : "ok",
    };
  else nota = { texto: "Sin vencimientos próximos", tono: "ok" };

  return {
    valores: [entero(vigente), entero(pronto), entero(vencido)],
    tonos: ["", pronto > 0 ? "warn" : "", vencido > 0 ? "bad" : ""],
    nota,
  };
}

function vistaTrabajadores({ trabajadores }) {
  const choferes = trabajadores.filter((t) => t.cargo === "chofer").length;

  const porDevolver = trabajadores.reduce(
    (a, t) => a + (t.herramientas || []).filter((h) => !h.devuelta).length,
    0
  );

  return {
    valores: [entero(trabajadores.length), entero(choferes), entero(trabajadores.length - choferes)],
    tonos: ["", "", ""],
    nota:
      porDevolver > 0
        ? {
            texto: `${plural(porDevolver, "herramienta", "herramientas")} por devolver`,
            tono: "warn",
          }
        : { texto: "Todas las herramientas devueltas", tono: "ok" },
  };
}

function vistaProductos({ productos }) {
  let bajo = 0;
  let agotado = 0;
  productos.forEach((p) => {
    const e = estadoStock(p);
    if (e === "low") bajo += 1;
    else if (e === "out") agotado += 1;
  });
  const reponer = bajo + agotado;

  return {
    valores: [entero(productos.length), entero(bajo), entero(agotado)],
    tonos: ["", bajo > 0 ? "warn" : "", agotado > 0 ? "bad" : ""],
    nota: !productos.length
      ? { texto: "Aún no hay productos registrados", tono: "" }
      : reponer > 0
      ? { texto: `${plural(reponer, "producto", "productos")} por reponer`, tono: "warn" }
      : { texto: "Todo el stock en orden", tono: "ok" },
  };
}

const CALCULAR = {
  combustible: vistaCombustible,
  vehiculos: vistaVehiculos,
  trabajadores: vistaTrabajadores,
  productos: vistaProductos,
};

/* ---------- Memoria del panel ---------- */
// Al volver de otra pantalla el panel se muestra tal como estaba, sin recargar

let recuerdo = { id: null, perfil: null, datos: {} };
alCerrarSesion(() => {
  recuerdo = { id: null, perfil: null, datos: {} };
});

/* ---------- Pantalla ---------- */

function Dashboard() {
  const navigate = useNavigate();
  const [user] = useState(leerSesion);
  const [previo] = useState(() => (user && recuerdo.id === user.id ? recuerdo : null));
  // El nombre y el rol ya vienen en la sesión; Firestore solo los pone al día
  const [perfil, setPerfil] = useState(previo?.perfil || user);

  // datos[clave]: undefined = cargando · null = error · array = listo
  const [datos, setDatos] = useState(previo?.datos || {});

  // esAdmin del hook se renombra para no chocar con la función esAdmin de arriba
  const { puede, esAdmin: soyAdmin } = usePermisos();

  useEffect(() => {
    let vivo = true;

    if (!user) {
      navigate("/", { replace: true }); // sin sesión, vuelve al login
      return;
    }

    buscarPerfil(user).then((p) => vivo && setPerfil(p));

    return () => {
      vivo = false;
    };
  }, [navigate, user]);

  useEffect(() => {
    if (user) recuerdo = { id: user.id, perfil, datos };
  }, [user, perfil, datos]);

  const cerrarSesion = async () => {
    await cerrarTodo(); // borra "sesion" y cierra la sesión anónima de Firebase
    navigate("/", { replace: true });
  };

  const nombre = perfil?.nombre || user?.nombre || user?.usuario || "";
  const primerNombre = nombre.split(" ")[0];
  const rol = nombreDeRol(perfil?.rol);
  const admin = esAdmin(perfil?.rol);

  // Solo se muestran las tarjetas permitidas
  const visibles = SECCIONES.filter((s) => puede(s.permiso));
  const claveVisibles = visibles.map((s) => s.id).join(",");

  // Escucha en vivo solo las colecciones de las tarjetas visibles
  useEffect(() => {
    const ids = claveVisibles ? claveVisibles.split(",") : [];
    if (!ids.length) return;

    let vivo = true;
    const apagar = [];

    // Cada colección se escucha una sola vez, aunque la usen dos tarjetas
    const fuentes = new Map();
    ids.forEach((id) => (FUENTES[id] || []).forEach(([clave, col]) => fuentes.set(clave, col)));

    (async () => {
      try {
        await asegurarFirebase();
      } catch (e) {
        console.log("[Dashboard] sesión de Firebase", e);
        if (vivo) {
          const todo = {};
          fuentes.forEach((_, clave) => (todo[clave] = null));
          setDatos((d) => ({ ...d, ...todo }));
        }
        return;
      }
      if (!vivo) return;

      fuentes.forEach((col, clave) => {
        apagar.push(
          escuchar(
            collection(db, col),
            (snap) => {
              if (!vivo) return;
              setDatos((d) => ({ ...d, [clave]: snap.docs.map((x) => x.data()) }));
            },
            (err) => {
              console.log(`[Dashboard] vista previa de ${col}`, err);
              if (vivo) setDatos((d) => ({ ...d, [clave]: null }));
            }
          )
        );
      });
    })();

    return () => {
      vivo = false;
      apagar.forEach((f) => f());
    };
  }, [claveVisibles]);

  // Vista previa lista de cada sección: cargando, con error o con datos
  const vistas = useMemo(() => {
    const r = {};
    SECCIONES.forEach((s) => {
      const claves = (FUENTES[s.id] || []).map(([c]) => c);
      const valores = claves.map((c) => datos[c]);

      if (valores.some((v) => v === null)) r[s.id] = { estado: "error" };
      else if (valores.some((v) => v === undefined)) r[s.id] = { estado: "cargando" };
      else {
        const entrada = {};
        claves.forEach((c, i) => (entrada[c] = valores[i]));
        r[s.id] = { estado: "ok", ...CALCULAR[s.id](entrada) };
      }
    });
    return r;
  }, [datos]);

  return (
    <div className="dash-page">
      <BannerVista />

      <header className="dash-topbar">
        <div className="dash-brand">
          <span className="dash-mark">
            <IconCaja size={18} />
          </span>
          <span className="dash-brand-text">Panel de control</span>
        </div>

        <div className="dash-user">
          {nombre && (
            <span className="dash-user-chip" title={nombre}>
              <span className="dash-user-avatar">{iniciales(nombre)}</span>
              <span className="dash-user-name">{nombre}</span>
            </span>
          )}

          <BotonActualizar className="dash-logout" />
          <BotonAccesoDirecto className="dash-logout" />

          {soyAdmin && (
            <button
              type="button"
              className="dash-logout"
              onClick={() => navigate("/permisos")}
              aria-label="Permisos"
              title="Permisos"
            >
              <IconEscudo size={16} />
              <span>Permisos</span>
            </button>
          )}

          <button
            type="button"
            className="dash-logout"
            onClick={cerrarSesion}
            aria-label="Cerrar sesión"
            title="Cerrar sesión"
          >
            <IconSalir size={16} />
            <span>Cerrar sesión</span>
          </button>
        </div>
      </header>

      <main className="dash-content">
        <section className="dash-hero">
          <p className="dash-eyebrow">{hoyLargo()}</p>
          <h1 className="dash-title">
            {saludo()}
            {primerNombre ? `, ${primerNombre}` : ""}
          </h1>

          <div className="dash-role-row">
            {rol ? (
              <span className={`dash-role ${admin ? "is-admin" : "is-worker"}`}>
                {admin ? <IconEscudo size={16} /> : <IconUsuario size={16} />}
                {rol}
              </span>
            ) : null}
            <span className="dash-role-note">
              {admin
                ? "Tienes acceso completo al sistema."
                : rol
                ? "Accede a tus herramientas de trabajo."
                : ""}
            </span>
          </div>
        </section>

        <p className="dash-section-label">Accesos rápidos</p>

        <div className="dash-grid">
          {visibles.map((s) => {
            const v = vistas[s.id];
            const cargando = v.estado === "cargando";
            const error = v.estado === "error";

            return (
              <button
                type="button"
                key={s.id}
                className={`dash-card dash-card-vista tone-${s.tono}`}
                onClick={() => navigate(s.ruta)}
              >
                <span className="dash-card-main">
                  <span className="dash-card-icon">
                    <s.Icono size={26} />
                  </span>

                  <span className="dash-card-text">
                    <span className="dash-card-title">{s.title}</span>
                    <span className="dash-card-sub">{s.sub}</span>
                  </span>

                  <span className="dash-card-go" aria-hidden="true">
                    <IconFlecha size={18} />
                  </span>
                </span>

                {/* Vista previa: las etiquetas siempre están; solo cambian los números */}
                <span className="dash-preview">
                  <span className="dash-stats">
                    {s.etiquetas.map((etiqueta, i) => (
                      <span className={`dash-stat ${v.tonos?.[i] ? `is-${v.tonos[i]}` : ""}`} key={etiqueta}>
                        <span className="dash-stat-num">
                          {cargando ? (
                            <span className="dash-sk dash-sk-num" aria-hidden="true" />
                          ) : error ? (
                            <strong className="dash-fade">—</strong>
                          ) : (
                            <strong className="dash-fade">{v.valores[i]}</strong>
                          )}
                        </span>
                        <small>{etiqueta}</small>
                      </span>
                    ))}
                  </span>

                  <span className={`dash-note ${!cargando && !error && v.nota.tono ? `is-${v.nota.tono}` : ""}`}>
                    {cargando ? (
                      <span className="dash-sk dash-sk-note" aria-hidden="true" />
                    ) : error ? (
                      <span className="dash-fade">No se pudo cargar la vista previa</span>
                    ) : (
                      <>
                        <i aria-hidden="true" />
                        <span className="dash-fade">{v.nota.texto}</span>
                      </>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </main>
    </div>
  );
}

export default Dashboard;