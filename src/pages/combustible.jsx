import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { useEnLinea } from "../components/EstadoConexion.jsx";
import { exportarPDF, exportarWord } from "../db/exportar.js";
import { onAuthStateChanged } from "firebase/auth";
import { auth, db } from "../db/db.js";
import { escuchar } from "../db/escucha.js";
import "../assets/style/conbustible.css";

// Colecciones (cámbialas aquí si hace falta)
const COL_CONTROL = "control_conbustible"; // registros de viaje
const COL_CONSUMO = "consumo_combustible"; // consumos de combustible
const COL_VEHICULOS = "veiculo";

// Función de Python en Firebase (la URL te la muestra `firebase deploy` al terminar)
const URL_ANALISIS = "https://analisis-aydkgkhp4a-uc.a.run.app";

// Tipos de flete (lo que se guarda en `flete` es el id)
const FLETES = [
  { id: "quemada", label: "Caña de azúcar quemada", corto: "Quemada", color: "#d9480f" },
  { id: "sinquemar", label: "Caña de azúcar sin quemar", corto: "Sin quemar", color: "#0f9d76" },
  { id: "paja", label: "Paja", corto: "Paja", color: "#e0a100" },
];
const tipoFlete = (id) => FLETES.find((f) => f.id === id) || null;

/* ---------- Utilidades ---------- */

const p2 = (n) => String(n).padStart(2, "0");
const hoyISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
};
const ahoraHM = () => {
  const d = new Date();
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
};
// "2026-09-09" -> "9/9/2026" (mismo formato que ya guardas)
const aTexto = (iso) => {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${Number(d)}/${Number(m)}/${y}`;
};
// "9/9/2026" -> Date
function parseFecha(t) {
  if (!t || typeof t !== "string") return null;
  const [d, m, y] = t.split("/").map(Number);
  return d && m && y ? new Date(y, m - 1, d, 12) : null;
}
// "9/9/2026" -> "2026-09-09"
const aInput = (t) => {
  const f = parseFecha(t);
  return f ? `${f.getFullYear()}-${p2(f.getMonth() + 1)}-${p2(f.getDate())}` : "";
};
// "2026-09-09" -> Date local
const deInput = (texto) => {
  const [y, m, d] = texto.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
};
// Date -> "2026-09-09"
const dateAInput = (f) => `${f.getFullYear()}-${p2(f.getMonth() + 1)}-${p2(f.getDate())}`;
// "2026-09-09" -> "9/9"
const dm = (iso) => {
  const [, m, d] = iso.split("-");
  return `${Number(d)}/${Number(m)}`;
};

const inicioDeDia = (f) => new Date(f.getFullYear(), f.getMonth(), f.getDate());
const lunesDe = (f) => {
  const d = inicioDeDia(f);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
};

const fechaCorta = (f) =>
  f
    ? f.toLocaleDateString("es-PE", { day: "2-digit", month: "short", year: "numeric" })
    : "";

const num = (v) => (v === "" || v == null ? 0 : Number(v) || 0);
const redondear = (n) => Math.round(n * 100) / 100;
const fmt = (n) => Number(n || 0).toLocaleString("es-PE", { maximumFractionDigits: 2 });
const fmtSoles = (n) =>
  `S/ ${Number(n || 0).toLocaleString("es-PE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
const fmtGal = (n) => `${fmt(n)} gal`;
const fmtPct = (n) => `${n > 0 ? "+" : ""}${fmt(n)}%`;

const iniciales = (nombre = "") =>
  nombre
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join("");

const alertar = (error) => {
  console.log(error);
  alert(error.message);
};

// Fecha de ordenamiento: creado, o fecha + hora si el documento es antiguo
const orden = (r) => {
  if (r.creado?.toDate) return r.creado.toDate().getTime();
  const f = parseFecha(r.fecha);
  if (!f) return 0;
  const [h, m] = (r.hora || "0:0").split(":").map(Number);
  return f.getTime() + (h || 0) * 3600000 + (m || 0) * 60000;
};

// ¿El registro de viaje tiene dos pesos (camión + carreta)?
const tieneDosPesos = (r) =>
  typeof r.con_carreta === "boolean" ? r.con_carreta : num(r.peso?.peso2) > 0;

const formViajeVacio = () => ({
  vehiculoId: "",
  nguia: "",
  flete: "",
  fecha: hoyISO(),
  hora: ahoraHM(),
  cod_campo: "",
  lugar: "",
  nombre: "",
  peso1: "",
  peso2: "",
});

const formConsumoVacio = () => ({
  vehiculoId: "",
  fecha: hoyISO(),
  hora: ahoraHM(),
  precio: "",
  galones: "",
});

/* ---------- Utilidades de gráficos ---------- */

// Techo "bonito" para el eje (1, 2, 5, 10 × potencia de 10)
const techo = (m) => {
  if (m <= 0) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(m)));
  const n = m / e;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * e;
};
const abreviar = (n) =>
  n >= 1000 ? `${fmt(Math.round(n / 100) / 10)}k` : fmt(Math.round(n * 10) / 10);

// Agrupa por día (≤31 días de datos), semana (≤180) o mes
function construirSerie(items, valor) {
  const con = items
    .map((r) => ({ f: parseFecha(r.fecha), v: valor(r) }))
    .filter((x) => x.f);
  if (!con.length) return { modo: "dia", puntos: [] };

  const ts = con.map((x) => x.f.getTime());
  const min = inicioDeDia(new Date(Math.min(...ts)));
  const max = inicioDeDia(new Date(Math.max(...ts)));
  const dias = Math.round((max - min) / 86400000) + 1;
  const modo = dias <= 31 ? "dia" : dias <= 180 ? "semana" : "mes";

  const clave = (f) =>
    modo === "dia"
      ? dateAInput(f)
      : modo === "semana"
      ? dateAInput(lunesDe(f))
      : `${f.getFullYear()}-${p2(f.getMonth() + 1)}`;

  const acum = new Map();
  con.forEach(({ f, v }) => acum.set(clave(f), (acum.get(clave(f)) || 0) + v));

  const puntos = [];
  const cur =
    modo === "dia"
      ? new Date(min)
      : modo === "semana"
      ? lunesDe(min)
      : new Date(min.getFullYear(), min.getMonth(), 1);

  while (cur <= max) {
    const d = new Date(cur);
    const corto = `${d.getDate()}/${d.getMonth() + 1}`;
    puntos.push({
      label:
        modo === "mes"
          ? d.toLocaleDateString("es-PE", { month: "short" })
          : corto,
      largo:
        modo === "dia"
          ? d.toLocaleDateString("es-PE", { weekday: "short", day: "numeric", month: "short" })
          : modo === "semana"
          ? `Semana del ${corto}`
          : d.toLocaleDateString("es-PE", { month: "long", year: "numeric" }),
      valor: redondear(acum.get(clave(d)) || 0),
    });
    if (modo === "dia") cur.setDate(cur.getDate() + 1);
    else if (modo === "semana") cur.setDate(cur.getDate() + 7);
    else cur.setMonth(cur.getMonth() + 1);
  }
  return { modo, puntos };
}

const METRICAS_VEH = [
  { id: "gasto", label: "Gasto", valor: (v) => v.gasto, fmt: fmtSoles },
  { id: "galones", label: "Galones", valor: (v) => v.galones, fmt: fmtGal },
  { id: "peso", label: "Peso (tn)", valor: (v) => v.peso, fmt: (n) => `${fmt(n)} tn` },
  {
    id: "gal_tn",
    label: "Gal por tn",
    valor: (v) => v.gal_tn,
    fmt: (n) => `${fmt(n)} gal/tn`,
    menor: true,
    py: true,
  },
  {
    id: "sol_tn",
    label: "S/ por tn",
    valor: (v) => v.sol_tn,
    fmt: fmtSoles,
    menor: true,
    py: true,
  },
  { id: "precio_prom", label: "Precio galón", valor: (v) => v.precio_prom, fmt: fmtSoles, py: true },
];

/* ---------- Iconos ---------- */

const Icono = ({ children, size = 18, ...rest }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 20 20"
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
const IconMas = (p) => (
  <Icono {...p}>
    <path d="M10 4v12M4 10h12" />
  </Icono>
);
const IconCerrar = (p) => (
  <Icono {...p}>
    <path d="M5 5l10 10M15 5L5 15" />
  </Icono>
);
const IconEditar = (p) => (
  <Icono {...p}>
    <path d="M13.5 3.5l3 3L7 16H4v-3l9.5-9.5z" />
  </Icono>
);
const IconBasura = (p) => (
  <Icono {...p}>
    <path d="M4.5 6h11M8 6V4h4v2M6 6l.7 10h6.6L14 6" />
  </Icono>
);
const IconAtras = (p) => (
  <Icono {...p}>
    <path d="M12 5l-5 5 5 5" />
  </Icono>
);
const IconBuscar = (p) => (
  <Icono {...p}>
    <circle cx="9" cy="9" r="5.5" />
    <path d="M13.5 13.5L17 17" />
  </Icono>
);
const IconFlecha = (p) => (
  <Icono {...p}>
    <path d="M5 8l5 5 5-5" />
  </Icono>
);
const IconGota = (p) => (
  <Icono {...p}>
    <path d="M10 3s5 5.2 5 8.6A5 5 0 015 11.6C5 8.2 10 3 10 3z" />
  </Icono>
);
const IconRefrescar = (p) => (
  <Icono {...p}>
    <path d="M16 10a6 6 0 11-1.8-4.3M16 4v3.5h-3.5" />
  </Icono>
);

/* ---------- Skeletons (pantallas de carga) ---------- */

const Skel = ({ w = "100%", h = 14, r = 8, style }) => (
  <span className="cb-skel" style={{ width: w, height: h, borderRadius: r, ...style }} />
);

function SkeletonKpis({ n }) {
  return (
    <div className={`cb-kpis ${n === 4 ? "cb-kpis-4" : ""}`} aria-hidden="true">
      {Array.from({ length: n }).map((_, i) => (
        <div className="cb-kpi" key={i}>
          <Skel w="55%" h={14} />
          <Skel w="38%" h={34} r={10} />
        </div>
      ))}
    </div>
  );
}

function SkeletonTarjetas() {
  return (
    <ul className="cb-list" aria-busy="true" aria-label="Cargando registros">
      {Array.from({ length: 6 }).map((_, i) => (
        <li className="cb-card" key={i}>
          <div className="cb-card-head">
            <Skel w={150} h={56} r={11} />
            <Skel w={110} h={30} r={999} />
          </div>
          <div className="cb-card-body">
            <div className="cb-chofer">
              <Skel w={42} h={42} r={999} style={{ flex: "none" }} />
              <div style={{ flex: 1, display: "grid", gap: 8 }}>
                <Skel w="60%" h={14} />
                <Skel w="40%" h={11} />
              </div>
            </div>
            <Skel h={62} r={16} />
            <div className="cb-peso cb-peso-3">
              <Skel h={64} r={14} />
              <Skel h={64} r={14} />
              <Skel h={64} r={14} />
            </div>
          </div>
          <div className="cb-card-foot">
            <Skel w={80} h={12} />
            <Skel w={76} h={34} r={11} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function SkeletonGrafico({ alto = 220 }) {
  return (
    <div aria-hidden="true" className="cb-skel-chart">
      <Skel w="35%" h={16} />
      <Skel h={alto} r={16} />
    </div>
  );
}

/* ---------- Gráficos (SVG, sin librerías) ---------- */

// Curva suave que pasa por todos los puntos sin inventar picos (monótona en X)
function curva(pts) {
  const n = pts.length;
  if (!n) return "";
  const f = (v) => v.toFixed(1);
  let d = `M${f(pts[0].x)} ${f(pts[0].y)}`;
  if (n === 1) return d;

  const m = []; // pendiente de cada tramo
  for (let i = 0; i < n - 1; i++)
    m.push((pts[i + 1].y - pts[i].y) / (pts[i + 1].x - pts[i].x));
  const t = pts.map((_, i) => {
    if (i === 0) return m[0];
    if (i === n - 1) return m[n - 2];
    if (m[i - 1] * m[i] <= 0) return 0;
    return (2 * m[i - 1] * m[i]) / (m[i - 1] + m[i]);
  });

  for (let i = 0; i < n - 1; i++) {
    const h = (pts[i + 1].x - pts[i].x) / 3;
    d += ` C${f(pts[i].x + h)} ${f(pts[i].y + t[i] * h)} ${f(pts[i + 1].x - h)} ${f(
      pts[i + 1].y - t[i + 1] * h
    )} ${f(pts[i + 1].x)} ${f(pts[i + 1].y)}`;
  }
  return d;
}

// Franja de estado de una tarjeta: guardando, guardado sin internet o recién sincronizado
function EstadoTarjeta({ pendiente, sincronizado, enLinea }) {
  if (pendiente && !enLinea)
    return (
      <div className="cb-saving is-local">
        <span className="cb-local-dot" />
        Guardado en este equipo · se subirá al volver el internet
      </div>
    );
  if (pendiente)
    return (
      <div className="cb-saving">
        <span className="cb-spinner" />
        Guardando…
      </div>
    );
  if (sincronizado)
    return (
      <div className="cb-saving is-synced">
        <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4.5 10.5l3.5 3.5 7.5-8" />
        </svg>
        Sincronizado con la nube
      </div>
    );
  return null;
}

function GraficoLinea({ puntos, formato, base }) {
  const [hover, setHover] = useState(null);
  const [W, setW] = useState(640);
  const caja = useRef(null);
  const idColor = useId();

  // El dibujo usa el ancho real: letras y líneas miden igual en celular y PC
  useEffect(() => {
    const el = caja.current;
    if (!el) return;
    const obs = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const H = W < 480 ? 220 : 270;
  const ML = 46;
  const MR = 14;
  const MT = 22;
  const MB = 30;
  const iw = W - ML - MR;
  const ih = H - MT - MB;
  const n = puntos.length;
  const max = techo(Math.max(0, ...puntos.map((p) => p.valor)));

  const x = (i) => ML + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = (v) => MT + ih - (v / max) * ih;

  const conI = puntos.map((p, i) => ({ ...p, i }));
  const reales = conI.filter((p) => !p.pred);
  const preds = conI.filter((p) => p.pred);
  const ruta = (arr) => curva(arr.map((p) => ({ x: x(p.i), y: y(p.valor) })));
  const rutaPred = preds.length ? ruta([...reales.slice(-1), ...preds]) : "";
  const area =
    reales.length > 1
      ? `${ruta(reales)} L${x(reales[reales.length - 1].i).toFixed(1)} ${y(0)} L${x(
          reales[0].i
        ).toFixed(1)} ${y(0)} Z`
      : "";

  const paso = Math.max(1, Math.ceil(n / (W < 480 ? 5 : 8)));
  // Al cambiar de datos puede quedar un índice que ya no existe
  const sel = hover != null && hover < n ? hover : null;
  const act = sel != null ? puntos[sel] : null;
  const inicioPred = preds.length ? x(reales.length ? reales[reales.length - 1].i : preds[0].i) : 0;

  const alMover = (e) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    const i = n === 1 ? 0 : Math.round(((px - ML) / iw) * (n - 1));
    setHover(Math.min(n - 1, Math.max(0, i)));
  };

  const alTeclear = (e) => {
    if (e.key === "Escape") setHover(null);
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const d = e.key === "ArrowRight" ? 1 : -1;
    setHover(sel == null ? (d > 0 ? 0 : n - 1) : Math.min(n - 1, Math.max(0, sel + d)));
  };

  return (
    <div className="cb-chart">
      <div className="cb-readout" aria-live="polite">
        <span>{act ? act.largo : base.texto}</span>
        <strong>{formato(act ? act.valor : base.valor)}</strong>
      </div>

      <div
        ref={caja}
        className="cb-plot"
        tabIndex={0}
        role="group"
        aria-label="Gráfico de líneas. Usa las flechas para recorrer los valores."
        onPointerDown={alMover}
        onPointerMove={alMover}
        onPointerLeave={() => setHover(null)}
        onKeyDown={alTeclear}
        onBlur={() => setHover(null)}
      >
        <svg viewBox={`0 0 ${W} ${H}`} height={H} aria-hidden="true">
          <defs>
            <linearGradient id={idColor} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="currentColor" stopOpacity="0.32" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>

          {preds.length > 0 && (
            <>
              <rect
                className="cb-zona-pred"
                x={inicioPred}
                y={MT}
                width={W - MR - inicioPred}
                height={ih}
                rx="6"
              />
              <text className="cb-axis" x={W - MR} y={MT - 8} textAnchor="end">
                Estimado
              </text>
            </>
          )}

          {[0, 1, 2, 3, 4].map((k) => {
            const v = (max * k) / 4;
            return (
              <g key={k}>
                <line className="cb-grid-line" x1={ML} x2={W - MR} y1={y(v)} y2={y(v)} />
                <text className="cb-axis" x={ML - 10} y={y(v) + 4} textAnchor="end">
                  {abreviar(v)}
                </text>
              </g>
            );
          })}

          {area && <path className="cb-area" d={area} style={{ fill: `url(#${idColor})` }} />}
          {reales.length > 0 && <path className="cb-line" d={ruta(reales)} fill="none" />}
          {rutaPred && <path className="cb-line cb-line-pred" d={rutaPred} fill="none" />}

          {sel != null && (
            <line className="cb-guide" x1={x(sel)} x2={x(sel)} y1={MT} y2={MT + ih} />
          )}

          {/* Puntos: solo el elegido, los estimados y el último dato real */}
          {conI
            .filter((p) => p.pred || p.i === sel || p.i === reales.length - 1)
            .map((p) => (
              <circle
                key={p.i}
                className={`cb-dot ${p.pred ? "is-pred" : ""} ${sel === p.i ? "is-on" : ""}`}
                cx={x(p.i)}
                cy={y(p.valor)}
                r={sel === p.i ? 6 : 4.5}
              />
            ))}

          {conI.map(
            (p) =>
              p.i % paso === 0 && (
                <text
                  key={`x${p.i}`}
                  className="cb-axis"
                  x={x(p.i)}
                  y={H - 8}
                  textAnchor={p.i === n - 1 && n > 1 ? "end" : "middle"}
                >
                  {p.label}
                </text>
              )
          )}
        </svg>
      </div>
    </div>
  );
}

function Barras({ items, formato }) {
  const max = Math.max(0, ...items.map((i) => i.valor)) || 1;
  return (
    <ul className="cb-bars">
      {items.map((it, k) => (
        <li key={it.label} title={`${it.label}: ${formato(it.valor)}`}>
          <span className="cb-plate cb-plate-mini">{it.label}</span>
          <div className="cb-bar-track">
            <span
              className={`cb-bar-fill ${it.mejor ? "is-best" : ""}`}
              style={{ width: `${Math.max(3, (it.valor / max) * 100)}%`, animationDelay: `${k * 40}ms` }}
            />
          </div>
          <strong>
            {formato(it.valor)}
            {it.mejor && <em className="cb-mejor">El mejor</em>}
          </strong>
        </li>
      ))}
    </ul>
  );
}

function Dona({ items, formato }) {
  const [foco, setFoco] = useState(null); // parte señalada (dona o leyenda)
  const total = items.reduce((a, i) => a + i.valor, 0);
  const elegido = items.find((i) => i.label === foco) || null;
  const separacion = items.length > 1 ? 1 : 0;
  let acum = 0;
  return (
    <div className="cb-donut-wrap" onPointerLeave={() => setFoco(null)}>
      <svg viewBox="0 0 42 42" className="cb-donut" role="img" aria-label="Gráfico circular">
        <circle cx="21" cy="21" r="15.9155" fill="none" stroke="#f2f2f5" strokeWidth="4.6" />
        {items.map((it) => {
          const pct = total ? (it.valor / total) * 100 : 0;
          const el = (
            <circle
              key={it.label}
              data-parte=""
              className={elegido && elegido !== it ? "is-off" : ""}
              onPointerEnter={() => setFoco(it.label)}
              onPointerDown={() => setFoco(it.label)}
              cx="21"
              cy="21"
              r="15.9155"
              fill="none"
              stroke={it.color}
              strokeWidth="4.6"
              strokeDasharray={`${Math.max(0.4, pct - separacion)} ${
                100 - Math.max(0.4, pct - separacion)
              }`}
              strokeDashoffset={25 - acum}
            />
          );
          acum += pct;
          return el;
        })}
        <text x="21" y="20" textAnchor="middle" className="cb-donut-num">
          {fmt(elegido ? elegido.valor : total)}
        </text>
        <text x="21" y="26" textAnchor="middle" className="cb-donut-sub">
          {elegido ? elegido.label : "toneladas"}
        </text>
      </svg>

      <ul className="cb-legend">
        {items.map((it) => (
          <li
            key={it.label}
            className={elegido === it ? "is-on" : ""}
            onPointerEnter={() => setFoco(it.label)}
          >
            <i style={{ background: it.color }} />
            <span>{it.label}</span>
            <strong>{formato(it.valor)}</strong>
            <em>{total ? Math.round((it.valor / total) * 100) : 0}%</em>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Alternar({ opciones, valor, onChange, label }) {
  return (
    <div className="cb-seg" role="group" aria-label={label}>
      {opciones.map((o) => (
        <button
          key={o.id}
          type="button"
          disabled={o.off}
          title={o.off ? "Requiere el análisis de Python" : undefined}
          aria-pressed={valor === o.id}
          className={valor === o.id ? "is-active" : ""}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function SinServidor({ onReintentar }) {
  return (
    <div className="cb-offline">
      <strong>No se pudo conectar con el análisis de Python</strong>
      <p>
        Revisa que la función <code>analisis</code> esté desplegada y que{" "}
        <code>URL_ANALISIS</code> al inicio del archivo tenga su URL.
      </p>
      <button type="button" className="cb-btn cb-btn-ghost" onClick={onReintentar}>
        <IconRefrescar size={16} />
        Reintentar
      </button>
    </div>
  );
}

/* ---------- Panel lateral (en celular sube desde abajo) ---------- */

function Panel({ abierto, onCerrar, titulo, children }) {
  useEffect(() => {
    if (!abierto) return;
    const tecla = (e) => e.key === "Escape" && onCerrar();
    document.addEventListener("keydown", tecla);
    return () => document.removeEventListener("keydown", tecla);
  }, [abierto, onCerrar]);

  if (!abierto) return null;

  return (
    <div
      className="cb-overlay"
      onMouseDown={(e) => e.target === e.currentTarget && onCerrar()}
    >
      <aside className="cb-panel" role="dialog" aria-modal="true" aria-label={titulo}>
        {children}
      </aside>
    </div>
  );
}

/* ---------- Selector de vehículo (placa + chofer) ---------- */

function SelectorVehiculo({ value, opciones, onChange }) {
  const [abierto, setAbierto] = useState(false);
  const [filtro, setFiltro] = useState("");
  const caja = useRef(null);

  useEffect(() => {
    const cerrarFuera = (e) => {
      if (caja.current && !caja.current.contains(e.target)) setAbierto(false);
    };
    document.addEventListener("mousedown", cerrarFuera);
    return () => document.removeEventListener("mousedown", cerrarFuera);
  }, []);

  const sel = opciones.find((v) => v.id === value);
  const lista = useMemo(() => {
    const t = filtro.trim().toLowerCase();
    if (!t) return opciones;
    return opciones.filter(
      (v) => v.placa.toLowerCase().includes(t) || v.chofer.toLowerCase().includes(t)
    );
  }, [opciones, filtro]);

  return (
    <div
      className="cb-select"
      ref={caja}
      onKeyDown={(e) => {
        if (e.key === "Escape" && abierto) {
          e.stopPropagation();
          setAbierto(false);
        }
      }}
    >
      <button
        type="button"
        className={`cb-select-btn ${abierto ? "is-open" : ""}`}
        onClick={() => setAbierto(!abierto)}
        aria-haspopup="listbox"
        aria-expanded={abierto}
      >
        {sel ? (
          <>
            <span className="cb-plate cb-plate-mini">{sel.placa}</span>
            <span className="cb-select-text">{sel.chofer || "Sin chofer"}</span>
            {sel.lleva && <span className="cb-tag-carreta">+ carreta</span>}
          </>
        ) : (
          <span className="cb-select-text cb-placeholder">Elige un vehículo</span>
        )}
        <IconFlecha className="cb-chevron" size={16} />
      </button>

      {abierto && (
        <div className="cb-select-pop">
          <input
            type="text"
            className="cb-select-search"
            placeholder="Buscar placa o chofer"
            value={filtro}
            onChange={(e) => setFiltro(e.target.value)}
          />
          <ul className="cb-select-list" role="listbox">
            {lista.length === 0 ? (
              <li className="cb-select-empty">No hay vehículos que coincidan.</li>
            ) : (
              lista.map((v) => (
                <li key={v.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={v.id === value}
                    className={v.id === value ? "is-selected" : ""}
                    onClick={() => {
                      onChange(v.id);
                      setAbierto(false);
                      setFiltro("");
                    }}
                  >
                    <span className="cb-plate cb-plate-mini">{v.placa || "S/P"}</span>
                    <span className="cb-select-text">{v.chofer || "Sin chofer"}</span>
                    {v.lleva && <span className="cb-tag-carreta">+ carreta</span>}
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

/* ---------- Pantalla principal ---------- */

function ControlCombustible() {
  const navigate = useNavigate();

  const [viajes, setViajes] = useState([]);
  const [consumos, setConsumos] = useState([]);
  const [vehiculos, setVehiculos] = useState([]);
  const [listo, setListo] = useState({ viaje: false, consumo: false });
  const [errorCarga, setErrorCarga] = useState("");

  // Pestaña activa: "viaje", "consumo" o "graficos"
  const [tab, setTab] = useState("viaje");

  // Panel de registro de viaje
  const [panelViaje, setPanelViaje] = useState(false);
  const [form, setForm] = useState(formViajeVacio);
  const [errores, setErrores] = useState({});
  const [editando, setEditando] = useState(null);

  // Panel de consumo
  const [panelConsumo, setPanelConsumo] = useState(false);
  const [formC, setFormC] = useState(formConsumoVacio);
  const [erroresC, setErroresC] = useState({});
  const [editandoC, setEditandoC] = useState(null);

  // Filtros
  const [busqueda, setBusqueda] = useState("");
  const [filtro, setFiltro] = useState("todos");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [placasSel, setPlacasSel] = useState([]);

  // Gráficos
  const [metricaTiempo, setMetricaTiempo] = useState("gasto");
  const [metricaVeh, setMetricaVeh] = useState("gasto");
  const [metricaPred, setMetricaPred] = useState("gasto");

  // Análisis de Python
  const [analisis, setAnalisis] = useState(null);
  const [estadoAn, setEstadoAn] = useState("idle"); // idle | cargando | ok | error
  const [refrescar, setRefrescar] = useState(0);

  // Modo sin conexión: qué registros acaban de subirse a la nube (para el destello verde)
  const enLinea = useEnLinea();
  const [sincronizados, setSincronizados] = useState(() => new Set());
  const pendPrev = useRef(new Set());
  useEffect(() => {
    const todos = [...viajes, ...consumos];
    const ahora = new Set(todos.filter((r) => r.pendiente).map((r) => r.id));
    const existe = new Set(todos.map((r) => r.id));
    const subidos = [...pendPrev.current].filter((id) => !ahora.has(id) && existe.has(id));
    pendPrev.current = ahora;
    if (!subidos.length) return;
    setSincronizados((s) => new Set([...s, ...subidos]));
    setTimeout(() => {
      setSincronizados((s) => {
        const n = new Set(s);
        subidos.forEach((id) => n.delete(id));
        return n;
      });
    }, 2800);
  }, [viajes, consumos]);

  // Todo en tiempo real (espera a que Firebase restaure la sesión)
  useLayoutEffect(() => {
    let stops = [];

    const stopAuth = onAuthStateChanged(auth, (user) => {
      stops.forEach((s) => s());
      stops = [];

      if (!user) {
        setListo({ viaje: true, consumo: true });
        return;
      }

      const leer = (nombre, coleccion, clave, guardar) =>
        escuchar(
          collection(db, coleccion),
          { includeMetadataChanges: true },
          (snap) => {
            const lista = snap.docs
              .map((d) => ({
                ...d.data({ serverTimestamps: "estimate" }),
                id: d.id,
                pendiente: d.metadata.hasPendingWrites,
              }))
              .sort((a, b) => orden(b) - orden(a));
            guardar(lista);
            setErrorCarga("");
            setListo((l) => (l[clave] ? l : { ...l, [clave]: true }));
          },
          (err) => {
            console.log(err);
            setErrorCarga(
              err.code === "permission-denied"
                ? `No tienes permisos para ver ${nombre}. Revisa las reglas de Firestore.`
                : err.message
            );
            setListo((l) => ({ ...l, [clave]: true }));
          }
        );

      stops.push(leer("los registros de viaje", COL_CONTROL, "viaje", setViajes));
      stops.push(leer("los consumos de combustible", COL_CONSUMO, "consumo", setConsumos));

      stops.push(
        escuchar(
          collection(db, COL_VEHICULOS),
          (snap) =>
            setVehiculos(
              snap.docs
                .map((d) => {
                  const x = d.data();
                  return {
                    id: d.id,
                    placa: x.placa || "",
                    chofer: x.chofer || "",
                    lleva: !!x.carreta?.activo, // camión + carreta = 2 pesos
                  };
                })
                .sort((a, b) => a.placa.localeCompare(b.placa))
            ),
          (err) => console.log(err)
        )
      );
    });

    return () => {
      stopAuth();
      stops.forEach((s) => s());
    };
  }, []);

  const cargando =
    tab === "viaje" ? !listo.viaje : tab === "consumo" ? !listo.consumo : !(listo.viaje && listo.consumo);

  // Registros de la pestaña activa (viaje / consumo)
  const base = tab === "viaje" ? viajes : consumos;

  // Placas que tienen registros, en orden alfabético
  const placasLista = useMemo(() => {
    const fuente = tab === "viaje" ? viajes : tab === "consumo" ? consumos : [...viajes, ...consumos];
    const mapa = new Map();
    fuente.forEach((r) => {
      if (!r.n_carro) return;
      const act = mapa.get(r.n_carro) || { placa: r.n_carro, total: 0 };
      act.total += 1;
      mapa.set(r.n_carro, act);
    });
    return [...mapa.values()].sort((a, b) => a.placa.localeCompare(b.placa));
  }, [tab, viajes, consumos]);

  // Si una placa ya no tiene registros, deja de estar seleccionada
  useEffect(() => {
    if (!listo.viaje || !listo.consumo) return;
    setPlacasSel((sel) => {
      const todas = new Set([...viajes, ...consumos].map((r) => r.n_carro));
      const validas = sel.filter((p) => todas.has(p));
      return validas.length === sel.length ? sel : validas;
    });
  }, [viajes, consumos, listo]);

  const cambiarTab = (id) => {
    if (id === tab) return;
    setTab(id);
    setFiltro("todos");
    setBusqueda("");
  };

  /* ---------- Registro de viaje ---------- */

  const cambiar = (campo, valor) => {
    setForm((f) => ({ ...f, [campo]: valor }));
    setErrores((e) => ({ ...e, [campo]: "" }));
  };

  const cerrarPanelViaje = useCallback(() => {
    setPanelViaje(false);
    setForm(formViajeVacio());
    setErrores({});
    setEditando(null);
  }, []);

  const abrirNuevoViaje = () => {
    setForm(formViajeVacio());
    setErrores({});
    setEditando(null);
    cambiarTab("viaje");
    setPanelViaje(true);
  };

  const iniciarEdicionViaje = (r) => {
    const veh =
      vehiculos.find((v) => v.id === r.vehiculo_id) ||
      vehiculos.find((v) => v.placa === r.n_carro);
    setForm({
      vehiculoId: veh?.id || "",
      nguia: r.nguia || "",
      flete: tipoFlete(r.flete) ? r.flete : "", // los fletes antiguos (número) hay que volver a elegirlos
      fecha: aInput(r.fecha) || hoyISO(),
      hora: r.hora || ahoraHM(),
      cod_campo: r.campo?.cod_campo || "",
      lugar: r.campo?.lugar || "",
      nombre: r.campo?.nombre || "",
      peso1: r.peso?.peso1 ?? "",
      peso2: r.peso?.peso2 ?? "",
    });
    setErrores({});
    setEditando(r.id);
    setPanelViaje(true);
  };

  // Vehículo elegido en el formulario y cuántos pesos lleva
  const vehForm = vehiculos.find((v) => v.id === form.vehiculoId);
  const lleva = !!vehForm?.lleva;
  const total = redondear(num(form.peso1) + (lleva ? num(form.peso2) : 0));

  // Campos usados antes, para rellenar con un toque
  const camposRecientes = useMemo(() => {
    const vistos = new Map();
    viajes.forEach((r) => {
      const c = r.campo;
      if (c?.cod_campo && !vistos.has(c.cod_campo)) vistos.set(c.cod_campo, c);
    });
    return [...vistos.values()].slice(0, 6);
  }, [viajes]);

  const validarViaje = () => {
    const e = {};
    if (!form.vehiculoId) e.vehiculoId = "Elige un vehículo";
    if (!form.nguia.trim()) e.nguia = "Escribe el número de guía";
    if (!form.flete) e.flete = "Elige el tipo de flete";
    if (!form.fecha) e.fecha = "Elige la fecha";
    if (!form.hora) e.hora = "Elige la hora";
    if (!form.cod_campo.trim()) e.cod_campo = "Escribe el código del campo";
    setErrores(e);
    return Object.keys(e).length === 0;
  };

  const guardarViaje = (ev) => {
    ev.preventDefault();
    if (!validarViaje()) return;

    const veh = vehiculos.find((v) => v.id === form.vehiculoId);
    if (!veh) return;

    const peso1 = num(form.peso1);
    const peso2 = veh.lleva ? num(form.peso2) : 0;

    const datos = {
      n_carro: veh.placa,
      chofer: veh.chofer,
      vehiculo_id: veh.id,
      con_carreta: veh.lleva,
      nguia: form.nguia.trim(),
      flete: form.flete,
      fecha: aTexto(form.fecha),
      hora: form.hora,
      campo: {
        cod_campo: form.cod_campo.trim(),
        lugar: form.lugar.trim(),
        nombre: form.nombre.trim(),
      },
      peso: { peso1, peso2, total: redondear(peso1 + peso2) },
    };

    // No esperamos al servidor: la tarjeta aparece al instante como "Guardando…"
    let promesa;
    if (editando) {
      promesa = updateDoc(doc(db, COL_CONTROL, editando), datos);
    } else {
      const ref = doc(collection(db, COL_CONTROL)); // el id del campo = id del documento
      promesa = setDoc(ref, {
        ...datos,
        id: ref.id,
        uid: auth.currentUser?.uid || null,
        creado: serverTimestamp(),
      });
    }

    promesa.catch(alertar);
    cerrarPanelViaje();
  };

  const eliminarViaje = (r) => {
    if (!window.confirm(`¿Eliminar la guía ${r.nguia}?`)) return;
    if (editando === r.id) cerrarPanelViaje();
    deleteDoc(doc(db, COL_CONTROL, r.id)).catch(alertar);
  };

  /* ---------- Consumo de combustible ---------- */

  const cambiarC = (campo, valor) => {
    setFormC((f) => ({ ...f, [campo]: valor }));
    setErroresC((e) => ({ ...e, [campo]: "" }));
  };

  const cerrarPanelConsumo = useCallback(() => {
    setPanelConsumo(false);
    setFormC(formConsumoVacio());
    setErroresC({});
    setEditandoC(null);
  }, []);

  const abrirNuevoConsumo = () => {
    setFormC(formConsumoVacio());
    setErroresC({});
    setEditandoC(null);
    cambiarTab("consumo");
    setPanelConsumo(true);
  };

  const iniciarEdicionConsumo = (r) => {
    const veh =
      vehiculos.find((v) => v.id === r.vehiculo_id) ||
      vehiculos.find((v) => v.placa === r.n_carro);
    setFormC({
      vehiculoId: veh?.id || "",
      fecha: aInput(r.fecha) || hoyISO(),
      hora: r.hora || ahoraHM(),
      precio: r.precio_galon ?? "",
      galones: r.galones ?? "",
    });
    setErroresC({});
    setEditandoC(r.id);
    setPanelConsumo(true);
  };

  // Total pagado = precio del galón × galones echados
  const totalPagado = redondear(num(formC.precio) * num(formC.galones));

  const validarConsumo = () => {
    const e = {};
    if (!formC.vehiculoId) e.vehiculoId = "Elige un vehículo";
    if (!formC.fecha) e.fecha = "Elige la fecha";
    if (!formC.hora) e.hora = "Elige la hora";
    if (num(formC.precio) <= 0) e.precio = "Escribe el precio del galón";
    if (num(formC.galones) <= 0) e.galones = "Escribe los galones echados";
    setErroresC(e);
    return Object.keys(e).length === 0;
  };

  const guardarConsumo = (ev) => {
    ev.preventDefault();
    if (!validarConsumo()) return;

    const veh = vehiculos.find((v) => v.id === formC.vehiculoId);
    if (!veh) return;

    const precio = num(formC.precio);
    const galones = num(formC.galones);

    const datos = {
      n_carro: veh.placa,
      chofer: veh.chofer,
      vehiculo_id: veh.id,
      fecha: aTexto(formC.fecha),
      hora: formC.hora,
      precio_galon: precio,
      galones,
      total: redondear(precio * galones),
    };

    let promesa;
    if (editandoC) {
      promesa = updateDoc(doc(db, COL_CONSUMO, editandoC), datos);
    } else {
      const ref = doc(collection(db, COL_CONSUMO));
      promesa = setDoc(ref, {
        ...datos,
        id: ref.id,
        uid: auth.currentUser?.uid || null,
        creado: serverTimestamp(),
      });
    }

    promesa.catch(alertar);
    cerrarPanelConsumo();
  };

  const eliminarConsumo = (r) => {
    if (!window.confirm(`¿Eliminar el consumo de ${r.n_carro} del ${r.fecha}?`)) return;
    if (editandoC === r.id) cerrarPanelConsumo();
    deleteDoc(doc(db, COL_CONSUMO, r.id)).catch(alertar);
  };

  /* ---------- Filtros ---------- */

  const hoyTexto = aTexto(hoyISO());

  const conteo = useMemo(
    () => ({
      todos: viajes.length,
      hoy: viajes.filter((r) => r.fecha === hoyTexto).length,
      quemada: viajes.filter((r) => r.flete === "quemada").length,
      sinquemar: viajes.filter((r) => r.flete === "sinquemar").length,
      paja: viajes.filter((r) => r.flete === "paja").length,
    }),
    [viajes, hoyTexto]
  );

  const conteoC = useMemo(
    () => ({
      todos: consumos.length,
      hoy: consumos.filter((r) => r.fecha === hoyTexto).length,
    }),
    [consumos, hoyTexto]
  );

  const rangoActivo = Boolean(desde || hasta);
  const ini = desde ? inicioDeDia(deInput(desde)).getTime() : -Infinity;
  const fin = hasta ? inicioDeDia(deInput(hasta)).getTime() : Infinity;

  // Placas + rango de fechas (se usa en listas y gráficos)
  const pasaBase = useCallback(
    (r) => {
      if (placasSel.length && !placasSel.includes(r.n_carro)) return false;
      if (ini !== -Infinity || fin !== Infinity) {
        const f = parseFecha(r.fecha);
        if (!f) return false;
        const t = inicioDeDia(f).getTime();
        if (t < ini || t > fin) return false;
      }
      return true;
    },
    [placasSel, ini, fin]
  );

  const filtrados = useMemo(() => {
    if (tab === "graficos") return [];
    const b = busqueda.trim().toLowerCase();
    return base.filter((r) => {
      if (!pasaBase(r)) return false;
      if (filtro === "hoy" && r.fecha !== hoyTexto) return false;
      if (["quemada", "sinquemar", "paja"].includes(filtro) && r.flete !== filtro) return false;

      if (!b) return true;
      const textos =
        tab === "viaje"
          ? [
              r.n_carro,
              r.chofer,
              r.nguia,
              r.campo?.cod_campo,
              r.campo?.nombre,
              r.campo?.lugar,
              tipoFlete(r.flete)?.label,
            ]
          : [r.n_carro, r.chofer];
      return textos.filter(Boolean).some((t) => String(t).toLowerCase().includes(b));
    });
  }, [base, tab, busqueda, filtro, hoyTexto, pasaBase]);

  /* ---------- Exportar a PDF / Word (lo que se ve en la lista) ---------- */
  const [exportando, setExportando] = useState("");
  const armarReporte = () => {
    const partes = [];
    if (desde || hasta) partes.push(`Del ${desde ? aTexto(desde) : "inicio"} al ${hasta ? aTexto(hasta) : "hoy"}`);
    else partes.push("Todas las fechas");
    if (placasSel.length) partes.push(`Placas: ${placasSel.join(", ")}`);
    if (filtro !== "todos") partes.push(`Filtro: ${filtro === "hoy" ? "Hoy" : tipoFlete(filtro)?.label || filtro}`);
    if (busqueda.trim()) partes.push(`Búsqueda: "${busqueda.trim()}"`);
    const fechaArchivo = hoyISO();

    if (tab === "viaje") {
      const peso = filtrados.reduce((a, r) => a + num(r.peso?.total), 0);
      return {
        titulo: "Registros de viaje",
        subtitulo: `${filtrados.length} registros · ${partes.join(" · ")}`,
        archivo: `registros-de-viaje_${fechaArchivo}`,
        columnas: ["Fecha", "Hora", "Placa", "Chofer", "Guía", "Flete", "Campo", "Peso (tn)"],
        filas: filtrados.map((r) => [
          r.fecha || "",
          r.hora || "",
          r.n_carro || "",
          r.chofer || "",
          r.nguia || "",
          tipoFlete(r.flete)?.label || "—",
          [r.campo?.cod_campo, r.campo?.nombre].filter(Boolean).join(" · "),
          fmt(r.peso?.total),
        ]),
        totales: ["", "", "", "", "", "", `${filtrados.length} viajes`, fmt(peso)],
        alinearDerecha: [7],
      };
    }
    const gal = filtrados.reduce((a, r) => a + num(r.galones), 0);
    const tot = filtrados.reduce((a, r) => a + num(r.total), 0);
    return {
      titulo: "Consumos de combustible",
      subtitulo: `${filtrados.length} registros · ${partes.join(" · ")}`,
      archivo: `consumos-de-combustible_${fechaArchivo}`,
      columnas: ["Fecha", "Hora", "Placa", "Chofer", "Precio galón", "Galones", "Total pagado"],
      filas: filtrados.map((r) => [
        r.fecha || "",
        r.hora || "",
        r.n_carro || "",
        r.chofer || "",
        fmtSoles(r.precio_galon),
        fmt(r.galones),
        fmtSoles(r.total),
      ]),
      totales: ["", "", "", "", "Total", fmt(gal), fmtSoles(tot)],
      alinearDerecha: [4, 5, 6],
    };
  };
  const exportar = async (tipo) => {
    if (!filtrados.length || exportando) return;
    setExportando(tipo);
    try {
      const rep = armarReporte();
      await (tipo === "pdf" ? exportarPDF(rep) : exportarWord(rep));
    } catch (e) {
      alertar(e);
    } finally {
      setExportando("");
    }
  };

  // Sumas de los consumos que se están viendo
  const sumas = useMemo(() => {
    if (tab !== "consumo") return { galones: 0, pagado: 0 };
    return filtrados.reduce(
      (a, r) => ({ galones: a.galones + num(r.galones), pagado: a.pagado + num(r.total) }),
      { galones: 0, pagado: 0 }
    );
  }, [filtrados, tab]);

  const KPIS_VIAJE = [
    { id: "todos", label: "Total" },
    { id: "hoy", label: "Hoy" },
    { id: "quemada", label: "Quemada" },
    { id: "sinquemar", label: "Sin quemar" },
    { id: "paja", label: "Paja" },
  ];

  const hayFiltros = filtro !== "todos" || rangoActivo || placasSel.length > 0 || busqueda.trim() !== "";

  const limpiarFiltros = () => {
    setFiltro("todos");
    setDesde("");
    setHasta("");
    setPlacasSel([]);
    setBusqueda("");
  };

  // Desde nunca pasa de Hasta
  const cambiarDesde = (v) => {
    setDesde(v);
    if (v && hasta && v > hasta) setHasta(v);
  };
  const cambiarHasta = (v) => {
    setHasta(v);
    if (v && desde && v < desde) setDesde(v);
  };

  const alternarPlaca = (placa) =>
    setPlacasSel((sel) => (sel.includes(placa) ? sel.filter((p) => p !== placa) : [...sel, placa]));

  const totalTab = tab === "viaje" ? viajes.length : consumos.length;

  /* ---------- Datos de los gráficos ---------- */

  const viajesF = useMemo(() => (tab === "graficos" ? viajes.filter(pasaBase) : []), [tab, viajes, pasaBase]);
  const consumosF = useMemo(
    () => (tab === "graficos" ? consumos.filter(pasaBase) : []),
    [tab, consumos, pasaBase]
  );

  const resumenG = useMemo(() => {
    const galones = consumosF.reduce((a, r) => a + num(r.galones), 0);
    const gasto = consumosF.reduce((a, r) => a + num(r.total), 0);
    const peso = viajesF.reduce((a, r) => a + num(r.peso?.total), 0);
    return { galones, gasto, peso, precio: galones ? gasto / galones : 0 };
  }, [consumosF, viajesF]);

  const serieTiempo = useMemo(
    () =>
      construirSerie(consumosF, (r) => (metricaTiempo === "gasto" ? num(r.total) : num(r.galones))),
    [consumosF, metricaTiempo]
  );

  const formatoTiempo = metricaTiempo === "gasto" ? fmtSoles : fmtGal;

  // Peso por tipo de flete
  const porFlete = useMemo(() => {
    const m = new Map();
    viajesF.forEach((r) => {
      const t = tipoFlete(r.flete);
      const k = t ? t.id : "none";
      const a = m.get(k) || {
        label: t ? t.corto : "Sin tipo",
        color: t ? t.color : "#98a2b3",
        valor: 0,
      };
      a.valor += num(r.peso?.total);
      m.set(k, a);
    });
    return [...m.values()].filter((x) => x.valor > 0).sort((a, b) => b.valor - a.valor);
  }, [viajesF]);

  // Comparación básica por vehículo (sin Python)
  const vehLocal = useMemo(() => {
    const m = new Map();
    const get = (r) => {
      if (!r.n_carro) return null;
      if (!m.has(r.n_carro))
        m.set(r.n_carro, {
          placa: r.n_carro,
          chofer: r.chofer || "",
          viajes: 0,
          cargas: 0,
          peso: 0,
          galones: 0,
          gasto: 0,
        });
      return m.get(r.n_carro);
    };
    viajesF.forEach((r) => {
      const v = get(r);
      if (v) {
        v.viajes += 1;
        v.peso += num(r.peso?.total);
      }
    });
    consumosF.forEach((r) => {
      const v = get(r);
      if (v) {
        v.cargas += 1;
        v.galones += num(r.galones);
        v.gasto += num(r.total);
      }
    });
    return [...m.values()]
      .map((v) => ({
        ...v,
        peso: redondear(v.peso),
        galones: redondear(v.galones),
        gasto: redondear(v.gasto),
      }))
      .sort((a, b) => b.gasto - a.gasto);
  }, [viajesF, consumosF]);

  const vehiculosGraf = analisis?.vehiculos || vehLocal;
  const metrica =
    METRICAS_VEH.find((m) => m.id === metricaVeh && (!m.py || analisis)) || METRICAS_VEH[0];

  const itemsVeh = useMemo(() => {
    const lista = vehiculosGraf
      .map((v) => ({ label: v.placa, valor: metrica.valor(v) }))
      .filter((x) => x.valor != null && x.valor > 0);
    lista.sort((a, b) => (metrica.menor ? a.valor - b.valor : b.valor - a.valor));
    if (metrica.menor && lista.length > 1) lista[0].mejor = true;
    return lista;
  }, [vehiculosGraf, metrica]);

  // Predicción (Python)
  const pred = analisis?.prediccion;
  const puntosPred = useMemo(() => {
    if (!pred?.suficiente) return [];
    const campo = metricaPred === "gasto" ? "gasto" : "galones";
    const mapear = (b, esPred) => ({
      label: dm(b.desde),
      largo: `Semana del ${dm(b.desde)} al ${dm(b.hasta)}${esPred ? " · estimado" : ""}`,
      valor: b[campo],
      pred: esPred,
    });
    return [...pred.historial.map((b) => mapear(b, false)), ...pred.proximas.map((b) => mapear(b, true))];
  }, [pred, metricaPred]);

  const hayDatosG = viajesF.length > 0 || consumosF.length > 0;

  /* ---------- Conexión con Python ---------- */

  const firma = useMemo(
    () =>
      `${viajes.length}|${consumos.length}|${consumos.reduce((a, r) => a + num(r.total), 0)}|${viajes.reduce(
        (a, r) => a + num(r.peso?.total),
        0
      )}`,
    [viajes, consumos]
  );

  const placasClave = placasSel.join(",");

  useEffect(() => {
    if (tab !== "graficos" || !listo.viaje || !listo.consumo) return;

    const ctrl = new AbortController();
    setEstadoAn("cargando");

    const t = setTimeout(async () => {
      try {
        const qs = new URLSearchParams();
        if (desde) qs.set("desde", desde);
        if (hasta) qs.set("hasta", hasta);
        if (placasClave) qs.set("placas", placasClave);
        const idToken = await auth.currentUser?.getIdToken();
        const res = await fetch(`${URL_ANALISIS}?${qs}`, {
          signal: ctrl.signal,
          headers: idToken ? { Authorization: `Bearer ${idToken}` } : {},
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setAnalisis(await res.json());
        setEstadoAn("ok");
      } catch (e) {
        if (e.name === "AbortError") return;
        console.log(e);
        setAnalisis(null);
        setEstadoAn("error");
      }
    }, 500);

    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [tab, listo, desde, hasta, placasClave, firma, refrescar]);

  const cargandoAn = estadoAn === "cargando";

  /* ---------- Pantalla ---------- */

  return (
    <div className="cb-page">
      <div className="cb-wrap">
        {/* ---------- Encabezado ---------- */}
        <header className="cb-top">
          <div className="cb-top-text">
            <button type="button" className="cb-back" onClick={() => navigate("/dashboard")}>
              <IconAtras size={16} />
              Volver al panel
            </button>
            <h1 className="cb-title">Control de combustible</h1>
            <p className="cb-sub">Registros de viaje, consumos y gráficos por vehículo.</p>
          </div>

          <div className="cb-actions">
            <button type="button" className="cb-btn cb-btn-soft" onClick={abrirNuevoConsumo}>
              <IconGota size={18} />
              Agregar consumo
            </button>
            <button type="button" className="cb-btn cb-btn-primary" onClick={abrirNuevoViaje}>
              <IconMas size={18} />
              Registro de viaje
            </button>
          </div>
        </header>

        {/* ---------- Pestañas ---------- */}
        <div className="cb-tabs" role="tablist" aria-label="Sección">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "viaje"}
            className={`cb-tab ${tab === "viaje" ? "is-active" : ""}`}
            onClick={() => cambiarTab("viaje")}
          >
            <span className="cb-tab-long">Registros de viaje</span>
            <span className="cb-tab-short">Viajes</span>
            <em>{viajes.length}</em>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "consumo"}
            className={`cb-tab cb-tab-consumo ${tab === "consumo" ? "is-active" : ""}`}
            onClick={() => cambiarTab("consumo")}
          >
            <span className="cb-tab-long">Consumos de combustible</span>
            <span className="cb-tab-short">Consumos</span>
            <em>{consumos.length}</em>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "graficos"}
            className={`cb-tab cb-tab-graficos ${tab === "graficos" ? "is-active" : ""}`}
            onClick={() => cambiarTab("graficos")}
          >
            Gráficos
          </button>
        </div>

        {/* ---------- Resumen ---------- */}
        {cargando ? (
          <SkeletonKpis n={tab === "viaje" ? 5 : 4} />
        ) : tab === "viaje" ? (
          <div className="cb-kpis" role="group" aria-label="Filtrar registros de viaje">
            {KPIS_VIAJE.map((k) => (
              <button
                key={k.id}
                type="button"
                aria-pressed={filtro === k.id}
                className={`cb-kpi cb-kpi-${k.id} ${filtro === k.id ? "is-active" : ""}`}
                onClick={() => setFiltro(k.id)}
              >
                <span className="cb-kpi-label">
                  <i />
                  {k.label}
                </span>
                <strong>{conteo[k.id]}</strong>
              </button>
            ))}
          </div>
        ) : tab === "consumo" ? (
          <div className="cb-kpis cb-kpis-4" role="group" aria-label="Resumen de consumos">
            <button
              type="button"
              aria-pressed={filtro === "todos"}
              className={`cb-kpi cb-kpi-todos ${filtro === "todos" ? "is-active" : ""}`}
              onClick={() => setFiltro("todos")}
            >
              <span className="cb-kpi-label">
                <i />
                Total
              </span>
              <strong>{conteoC.todos}</strong>
            </button>
            <button
              type="button"
              aria-pressed={filtro === "hoy"}
              className={`cb-kpi cb-kpi-hoy ${filtro === "hoy" ? "is-active" : ""}`}
              onClick={() => setFiltro("hoy")}
            >
              <span className="cb-kpi-label">
                <i />
                Hoy
              </span>
              <strong>{conteoC.hoy}</strong>
            </button>
            <div className="cb-kpi cb-kpi-stat cb-kpi-galones">
              <span className="cb-kpi-label">
                <i />
                Galones
              </span>
              <strong>{fmt(sumas.galones)}</strong>
            </div>
            <div className="cb-kpi cb-kpi-stat cb-kpi-pagado">
              <span className="cb-kpi-label">
                <i />
                Total pagado
              </span>
              <strong>{fmtSoles(sumas.pagado)}</strong>
            </div>
          </div>
        ) : (
          <div className="cb-kpis cb-kpis-4" aria-label="Resumen del periodo">
            <div className="cb-kpi cb-kpi-stat cb-kpi-galones">
              <span className="cb-kpi-label">
                <i />
                Galones
              </span>
              <strong>{fmt(resumenG.galones)}</strong>
            </div>
            <div className="cb-kpi cb-kpi-stat cb-kpi-pagado">
              <span className="cb-kpi-label">
                <i />
                Total pagado
              </span>
              <strong>{fmtSoles(resumenG.gasto)}</strong>
            </div>
            <div className="cb-kpi cb-kpi-stat cb-kpi-hoy">
              <span className="cb-kpi-label">
                <i />
                Precio prom. galón
              </span>
              <strong>{fmtSoles(resumenG.precio)}</strong>
            </div>
            <div className="cb-kpi cb-kpi-stat cb-kpi-todos">
              <span className="cb-kpi-label">
                <i />
                Peso transportado
              </span>
              <strong>{fmt(resumenG.peso)} tn</strong>
            </div>
          </div>
        )}

        {/* ---------- Búsqueda y fechas ---------- */}
        <div className="cb-toolbar">
          {tab !== "graficos" && (
            <label className="cb-search">
              <IconBuscar size={18} />
              <input
                type="text"
                placeholder={
                  tab === "viaje"
                    ? "Buscar por placa, chofer, guía o campo"
                    : "Buscar por placa o chofer"
                }
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
              />
            </label>
          )}

          <div className="cb-dates">
            <label className="cb-datefield">
              <span>Desde</span>
              <input
                type="date"
                value={desde}
                max={hasta || undefined}
                onChange={(e) => cambiarDesde(e.target.value)}
              />
            </label>
            <label className="cb-datefield">
              <span>Hasta</span>
              <input
                type="date"
                value={hasta}
                min={desde || undefined}
                onChange={(e) => cambiarHasta(e.target.value)}
              />
            </label>
            {rangoActivo && (
              <button
                type="button"
                className="cb-link"
                onClick={() => {
                  setDesde("");
                  setHasta("");
                }}
              >
                Quitar fechas
              </button>
            )}
          </div>

          {tab !== "graficos" && (
            <div className="cb-export" role="group" aria-label="Exportar lo que se ve">
              <button
                type="button"
                className="cb-btn cb-btn-ghost cb-export-btn is-pdf"
                onClick={() => exportar("pdf")}
                disabled={!filtrados.length || !!exportando}
                title="Descargar en PDF lo que se ve en la lista"
              >
                {exportando === "pdf" ? <span className="cb-spinner" /> : <span className="cb-export-tag">PDF</span>}
                Exportar PDF
              </button>
              <button
                type="button"
                className="cb-btn cb-btn-ghost cb-export-btn is-word"
                onClick={() => exportar("word")}
                disabled={!filtrados.length || !!exportando}
                title="Descargar en Word lo que se ve en la lista"
              >
                {exportando === "word" ? <span className="cb-spinner" /> : <span className="cb-export-tag">W</span>}
                Exportar Word
              </button>
            </div>
          )}
        </div>

        {/* ---------- Placas como botones ---------- */}
        {placasLista.length > 0 && (
          <section className="cb-plates" aria-label="Filtrar por placa">
            <div className="cb-plates-head">
              <span>Placas</span>
              {placasSel.length > 0 && (
                <button type="button" className="cb-link" onClick={() => setPlacasSel([])}>
                  Quitar ({placasSel.length})
                </button>
              )}
            </div>

            <div className="cb-plates-row">
              {placasLista.map((p) => (
                <button
                  key={p.placa}
                  type="button"
                  aria-pressed={placasSel.includes(p.placa)}
                  className={`cb-chip-plate ${placasSel.includes(p.placa) ? "is-active" : ""}`}
                  onClick={() => alternarPlaca(p.placa)}
                >
                  {p.placa}
                  <em>{p.total}</em>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* ---------- Contenido ---------- */}
        {errorCarga ? (
          <p className="cb-empty cb-empty-error">{errorCarga}</p>
        ) : cargando ? (
          tab === "graficos" ? (
            <div className="cb-chart-stack">
              <section className="cb-chart-card cb-wide">
                <SkeletonGrafico alto={250} />
              </section>
              <div className="cb-chart-grid">
                <section className="cb-chart-card">
                  <SkeletonGrafico alto={180} />
                </section>
                <section className="cb-chart-card">
                  <SkeletonGrafico alto={180} />
                </section>
              </div>
            </div>
          ) : (
            <SkeletonTarjetas />
          )
        ) : tab === "graficos" ? (
          !hayDatosG ? (
            <div className="cb-empty">
              {viajes.length + consumos.length === 0 ? (
                <p>Aún no hay datos para graficar.</p>
              ) : (
                <>
                  <p>Ningún dato coincide con estos filtros.</p>
                  {hayFiltros && (
                    <button type="button" className="cb-btn cb-btn-ghost" onClick={limpiarFiltros}>
                      Quitar filtros
                    </button>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="cb-chart-stack">
              {/* Estado de Python */}
              <div className="cb-pybar">
                <span
                  className={`cb-status ${
                    estadoAn === "ok" ? "is-ok" : estadoAn === "error" ? "is-err" : "is-load"
                  }`}
                >
                  <i />
                  {estadoAn === "ok"
                    ? "Python conectado"
                    : estadoAn === "error"
                    ? "Python sin conexión"
                    : "Conectando con Python…"}
                </span>
                {analisis?.generado && (
                  <small>
                    Actualizado{" "}
                    {new Date(analisis.generado).toLocaleTimeString("es-PE", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </small>
                )}
                <button
                  type="button"
                  className="cb-link cb-link-icon"
                  onClick={() => setRefrescar((n) => n + 1)}
                  disabled={cargandoAn}
                >
                  <IconRefrescar size={14} />
                  Actualizar
                </button>
              </div>

              {/* Consumo en el tiempo */}
              <section className="cb-chart-card cb-wide cb-oscura">
                <header className="cb-chart-head">
                  <div>
                    <h3>Consumo en el tiempo</h3>
                    <p>
                      {serieTiempo.modo === "dia"
                        ? "Por día"
                        : serieTiempo.modo === "semana"
                        ? "Por semana"
                        : "Por mes"}
                    </p>
                  </div>
                  <Alternar
                    label="Métrica del gráfico"
                    valor={metricaTiempo}
                    onChange={setMetricaTiempo}
                    opciones={[
                      { id: "gasto", label: "Gasto" },
                      { id: "galones", label: "Galones" },
                    ]}
                  />
                </header>

                {serieTiempo.puntos.length === 0 ? (
                  <p className="cb-chart-empty">Aún no hay consumos en este periodo.</p>
                ) : (
                  <GraficoLinea
                    puntos={serieTiempo.puntos}
                    formato={formatoTiempo}
                    base={{
                      texto: "Total del periodo",
                      valor: metricaTiempo === "gasto" ? resumenG.gasto : resumenG.galones,
                    }}
                  />
                )}
              </section>

              {/* Peso por flete + comparación por vehículo */}
              <div className="cb-chart-grid">
                <section className="cb-chart-card">
                  <header className="cb-chart-head">
                    <div>
                      <h3>Peso por tipo de flete</h3>
                      <p>Toneladas transportadas</p>
                    </div>
                  </header>
                  {porFlete.length === 0 ? (
                    <p className="cb-chart-empty">Aún no hay registros de viaje con peso.</p>
                  ) : (
                    <Dona items={porFlete} formato={(n) => `${fmt(n)} tn`} />
                  )}
                </section>

                <section className={`cb-chart-card ${cargandoAn && analisis ? "is-stale" : ""}`}>
                  <header className="cb-chart-head">
                    <div>
                      <h3>Comparación por vehículo</h3>
                      <p>
                        {metrica.menor
                          ? "Menor es mejor"
                          : analisis
                          ? "Calculado con Python"
                          : "Modo básico"}
                      </p>
                    </div>
                  </header>

                  <div className="cb-seg-scroll">
                    <Alternar
                      label="Métrica por vehículo"
                      valor={metrica.id}
                      onChange={setMetricaVeh}
                      opciones={METRICAS_VEH.map((m) => ({
                        id: m.id,
                        label: m.label,
                        off: m.py && !analisis,
                      }))}
                    />
                  </div>

                  {itemsVeh.length === 0 ? (
                    <p className="cb-chart-empty">Sin datos suficientes para esta métrica.</p>
                  ) : (
                    <Barras items={itemsVeh} formato={metrica.fmt} />
                  )}
                </section>
              </div>

              {/* Tabla comparativa */}
              <section className={`cb-chart-card cb-wide ${cargandoAn && analisis ? "is-stale" : ""}`}>
                <header className="cb-chart-head">
                  <div>
                    <h3>Vehículos frente a frente</h3>
                    <p>
                      {analisis
                        ? "Eficiencia y comparación con el promedio de la flota"
                        : "Conecta el análisis de Python para ver eficiencia y comparación con la flota"}
                    </p>
                  </div>
                </header>

                {vehiculosGraf.length === 0 ? (
                  <p className="cb-chart-empty">Sin vehículos con datos en este periodo.</p>
                ) : (
                  <div className="cb-tablewrap">
                    <table className="cb-table">
                      <thead>
                        <tr>
                          <th>Placa</th>
                          <th>Viajes</th>
                          <th>Peso (tn)</th>
                          <th>Galones</th>
                          <th>Gasto</th>
                          {analisis && (
                            <>
                              <th>Gal / tn</th>
                              <th>S/ / tn</th>
                              <th>vs flota</th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {vehiculosGraf.map((v) => (
                          <tr key={v.placa}>
                            <td>
                              <span className="cb-plate cb-plate-mini">{v.placa}</span>
                            </td>
                            <td>{fmt(v.viajes)}</td>
                            <td>{fmt(v.peso)}</td>
                            <td>{fmt(v.galones)}</td>
                            <td>{fmtSoles(v.gasto)}</td>
                            {analisis && (
                              <>
                                <td>{v.gal_tn != null ? fmt(v.gal_tn) : "—"}</td>
                                <td>{v.sol_tn != null ? fmtSoles(v.sol_tn) : "—"}</td>
                                <td
                                  className={
                                    v.dif_flota_pct == null
                                      ? ""
                                      : v.dif_flota_pct > 0
                                      ? "is-bad"
                                      : "is-good"
                                  }
                                >
                                  {v.dif_flota_pct != null ? fmtPct(v.dif_flota_pct) : "—"}
                                </td>
                              </>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Predicción */}
              <section className={`cb-chart-card cb-wide ${cargandoAn && analisis ? "is-stale" : ""}`}>
                <header className="cb-chart-head">
                  <div>
                    <h3>Predicción de consumo</h3>
                    <p>Próximas 4 semanas, calculado con Python</p>
                  </div>
                  {pred?.suficiente && (
                    <Alternar
                      label="Métrica de la predicción"
                      valor={metricaPred}
                      onChange={setMetricaPred}
                      opciones={[
                        { id: "gasto", label: "Gasto" },
                        { id: "galones", label: "Galones" },
                      ]}
                    />
                  )}
                </header>

                {cargandoAn && !analisis ? (
                  <SkeletonGrafico alto={230} />
                ) : estadoAn === "error" ? (
                  <SinServidor onReintentar={() => setRefrescar((n) => n + 1)} />
                ) : pred && !pred.suficiente ? (
                  <p className="cb-chart-empty">{pred.motivo}</p>
                ) : pred ? (
                  <>
                    <div className="cb-mini-stats">
                      <div>
                        <small>Galones estimados</small>
                        <strong>{fmtGal(pred.total_galones)}</strong>
                      </div>
                      <div>
                        <small>Gasto estimado</small>
                        <strong>{fmtSoles(pred.total_gasto)}</strong>
                      </div>
                      <div>
                        <small>Tendencia</small>
                        <strong
                          className={
                            pred.tendencia === "sube"
                              ? "is-bad"
                              : pred.tendencia === "baja"
                              ? "is-good"
                              : ""
                          }
                        >
                          {pred.tendencia === "sube"
                            ? `↑ Sube ${fmt(Math.abs(pred.pendiente_pct))}% por semana`
                            : pred.tendencia === "baja"
                            ? `↓ Baja ${fmt(Math.abs(pred.pendiente_pct))}% por semana`
                            : pred.tendencia === "estable"
                            ? "→ Estable"
                            : "Pocos datos"}
                        </strong>
                      </div>
                    </div>

                    <GraficoLinea
                      puntos={puntosPred}
                      formato={metricaPred === "gasto" ? fmtSoles : fmtGal}
                      base={{
                        texto: "Estimado 4 semanas",
                        valor: metricaPred === "gasto" ? pred.total_gasto : pred.total_galones,
                      }}
                    />
                    <p className="cb-note">
                      Línea punteada = estimado. Método: {pred.metodo}.
                    </p>

                    {pred.vehiculos.length > 0 && (
                      <div className="cb-tablewrap">
                        <table className="cb-table">
                          <thead>
                            <tr>
                              <th>Placa</th>
                              <th>Gal / día</th>
                              <th>Galones (4 sem)</th>
                              <th>Gasto (4 sem)</th>
                              <th>Próxima carga</th>
                            </tr>
                          </thead>
                          <tbody>
                            {pred.vehiculos.map((v) => (
                              <tr key={v.placa}>
                                <td>
                                  <span className="cb-plate cb-plate-mini">{v.placa}</span>
                                </td>
                                <td>{fmt(v.galones_dia)}</td>
                                <td>{fmt(v.galones_28)}</td>
                                <td>{fmtSoles(v.gasto_28)}</td>
                                <td>
                                  {v.proxima_carga ? (
                                    v.atrasada ? (
                                      <span className="cb-pill is-bad">Ya toca cargar</span>
                                    ) : (
                                      fechaCorta(deInput(v.proxima_carga))
                                    )
                                  ) : (
                                    "—"
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                ) : null}
              </section>
            </div>
          )
        ) : filtrados.length === 0 ? (
          <div className="cb-empty">
            {totalTab === 0 ? (
              <>
                <p>
                  {tab === "viaje"
                    ? "Aún no hay registros de viaje."
                    : "Aún no hay consumos de combustible."}
                </p>
                {tab === "viaje" ? (
                  <button type="button" className="cb-btn cb-btn-primary" onClick={abrirNuevoViaje}>
                    <IconMas size={18} />
                    Agregar el primero
                  </button>
                ) : (
                  <button type="button" className="cb-btn cb-btn-soft" onClick={abrirNuevoConsumo}>
                    <IconGota size={18} />
                    Agregar el primero
                  </button>
                )}
              </>
            ) : (
              <>
                <p>Ningún registro coincide con estos filtros.</p>
                {hayFiltros && (
                  <button type="button" className="cb-btn cb-btn-ghost" onClick={limpiarFiltros}>
                    Quitar filtros
                  </button>
                )}
              </>
            )}
          </div>
        ) : tab === "viaje" ? (
          <ul className="cb-list">
            {filtrados.map((r) => {
              const tipo = tipoFlete(r.flete);
              const dos = tieneDosPesos(r);
              return (
                <li
                  key={r.id}
                  className={`cb-card is-${tipo ? tipo.id : "none"} ${
                    r.pendiente ? "is-pending" : ""
                  } ${r.pendiente && !enLinea ? "is-local" : ""} ${
                    sincronizados.has(r.id) ? "is-synced" : ""
                  }`}
                >
                  <EstadoTarjeta
                    pendiente={r.pendiente}
                    sincronizado={sincronizados.has(r.id)}
                    enLinea={enLinea}
                  />

                  <div className="cb-card-head">
                    <span className="cb-plate">
                      <i />
                      {r.n_carro}
                      <i />
                    </span>
                    <span className={`cb-estado is-${tipo ? tipo.id : "none"}`}>
                      {tipo ? tipo.label : "Sin tipo de flete"}
                    </span>
                  </div>

                  <div className="cb-card-body">
                    <div className="cb-chofer">
                      <span className="cb-avatar">{iniciales(r.chofer)}</span>
                      <div>
                        <strong>{r.chofer || "Sin chofer"}</strong>
                        <small>
                          {r.fecha} · {r.hora}
                        </small>
                      </div>
                    </div>

                    <div className="cb-box">
                      <div className="cb-box-row">
                        <span className="cb-box-name">
                          Campo
                          {r.campo?.cod_campo && (
                            <span className="cb-plate cb-plate-mini">{r.campo.cod_campo}</span>
                          )}
                        </span>
                        <strong>{r.campo?.nombre || "Sin nombre"}</strong>
                      </div>
                      {r.campo?.lugar && <span className="cb-box-note">{r.campo.lugar}</span>}
                    </div>

                    {dos ? (
                      <div className="cb-peso cb-peso-3">
                        <div>
                          <small>Camión</small>
                          <strong>{fmt(r.peso?.peso1)}</strong>
                        </div>
                        <div>
                          <small>Carreta</small>
                          <strong>{fmt(r.peso?.peso2)}</strong>
                        </div>
                        <div className="is-total">
                          <small>Total</small>
                          <strong>{fmt(r.peso?.total)}</strong>
                        </div>
                      </div>
                    ) : (
                      <div className="cb-peso cb-peso-2">
                        <div>
                          <small>Peso</small>
                          <strong>{fmt(r.peso?.peso1)}</strong>
                        </div>
                        <div className="is-total">
                          <small>Total</small>
                          <strong>{fmt(r.peso?.total)}</strong>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="cb-card-foot">
                    <small>Guía {r.nguia}</small>
                    <div className="cb-icons">
                      <button
                        type="button"
                        onClick={() => iniciarEdicionViaje(r)}
                        disabled={r.pendiente}
                        aria-label={`Editar guía ${r.nguia}`}
                        title="Editar"
                      >
                        <IconEditar />
                      </button>
                      <button
                        type="button"
                        className="is-danger"
                        onClick={() => eliminarViaje(r)}
                        disabled={r.pendiente}
                        aria-label={`Eliminar guía ${r.nguia}`}
                        title="Eliminar"
                      >
                        <IconBasura />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <ul className="cb-list">
            {filtrados.map((r) => (
              <li
                key={r.id}
                className={`cb-card is-consumo ${r.pendiente ? "is-pending" : ""} ${
                  r.pendiente && !enLinea ? "is-local" : ""
                } ${sincronizados.has(r.id) ? "is-synced" : ""}`}
              >
                <EstadoTarjeta
                  pendiente={r.pendiente}
                  sincronizado={sincronizados.has(r.id)}
                  enLinea={enLinea}
                />

                <div className="cb-card-head">
                  <span className="cb-plate">
                    <i />
                    {r.n_carro}
                    <i />
                  </span>
                  <span className="cb-estado is-consumo">
                    <IconGota size={14} />
                    Consumo
                  </span>
                </div>

                <div className="cb-card-body">
                  <div className="cb-chofer">
                    <span className="cb-avatar">{iniciales(r.chofer)}</span>
                    <div>
                      <strong>{r.chofer || "Sin chofer"}</strong>
                      <small>
                        {r.fecha} · {r.hora}
                      </small>
                    </div>
                  </div>

                  <div className="cb-peso cb-peso-2">
                    <div>
                      <small>Precio del galón</small>
                      <strong>{fmtSoles(r.precio_galon)}</strong>
                    </div>
                    <div>
                      <small>Galones</small>
                      <strong>{fmt(r.galones)}</strong>
                    </div>
                  </div>

                  <div className="cb-total cb-total-card">
                    <span>Total pagado</span>
                    <strong>{fmtSoles(r.total)}</strong>
                  </div>
                </div>

                <div className="cb-card-foot">
                  <small>Consumo de combustible</small>
                  <div className="cb-icons">
                    <button
                      type="button"
                      onClick={() => iniciarEdicionConsumo(r)}
                      disabled={r.pendiente}
                      aria-label={`Editar consumo de ${r.n_carro}`}
                      title="Editar"
                    >
                      <IconEditar />
                    </button>
                    <button
                      type="button"
                      className="is-danger"
                      onClick={() => eliminarConsumo(r)}
                      disabled={r.pendiente}
                      aria-label={`Eliminar consumo de ${r.n_carro}`}
                      title="Eliminar"
                    >
                      <IconBasura />
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* ---------- Panel: registro de viaje ---------- */}
      <Panel
        abierto={panelViaje}
        onCerrar={cerrarPanelViaje}
        titulo={editando ? "Editar registro de viaje" : "Registro de viaje"}
      >
        <form className="cb-form" onSubmit={guardarViaje} noValidate>
          <header className="cb-panel-head">
            <h2>{editando ? "Editar registro de viaje" : "Registro de viaje"}</h2>
            <button type="button" className="cb-x" onClick={cerrarPanelViaje} aria-label="Cerrar">
              <IconCerrar size={20} />
            </button>
          </header>

          <div className="cb-panel-body">
            <div className={`cb-field ${errores.vehiculoId ? "has-error" : ""}`}>
              <label>Vehículo</label>
              <SelectorVehiculo
                value={form.vehiculoId}
                opciones={vehiculos}
                onChange={(v) => cambiar("vehiculoId", v)}
              />
              {errores.vehiculoId && <span className="cb-error">{errores.vehiculoId}</span>}
            </div>

            <div className={`cb-field ${errores.nguia ? "has-error" : ""}`}>
              <label htmlFor="nguia">Número de guía</label>
              <input
                id="nguia"
                type="text"
                inputMode="numeric"
                value={form.nguia}
                onChange={(e) => cambiar("nguia", e.target.value)}
              />
              {errores.nguia && <span className="cb-error">{errores.nguia}</span>}
            </div>

            <div className={`cb-field ${errores.flete ? "has-error" : ""}`}>
              <label htmlFor="flete">Flete</label>
              <div className="cb-nativeselect">
                <select
                  id="flete"
                  value={form.flete}
                  onChange={(e) => cambiar("flete", e.target.value)}
                >
                  <option value="">Elige el tipo de flete</option>
                  {FLETES.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
                <IconFlecha className="cb-chevron" size={16} />
              </div>
              {errores.flete && <span className="cb-error">{errores.flete}</span>}
            </div>

            <div className="cb-row2">
              <div className={`cb-field ${errores.fecha ? "has-error" : ""}`}>
                <label htmlFor="fecha">Fecha</label>
                <input
                  id="fecha"
                  type="date"
                  value={form.fecha}
                  onChange={(e) => cambiar("fecha", e.target.value)}
                />
                {errores.fecha && <span className="cb-error">{errores.fecha}</span>}
              </div>
              <div className={`cb-field ${errores.hora ? "has-error" : ""}`}>
                <label htmlFor="hora">Hora</label>
                <input
                  id="hora"
                  type="time"
                  value={form.hora}
                  onChange={(e) => cambiar("hora", e.target.value)}
                />
                {errores.hora && <span className="cb-error">{errores.hora}</span>}
              </div>
            </div>

            {/* Campo */}
            <div className="cb-group">
              <h3>Campo</h3>

              {camposRecientes.length > 0 && (
                <div className="cb-quick">
                  {camposRecientes.map((c) => (
                    <button
                      type="button"
                      key={c.cod_campo}
                      className={form.cod_campo === c.cod_campo ? "is-active" : ""}
                      onClick={() => {
                        setForm((f) => ({
                          ...f,
                          cod_campo: c.cod_campo,
                          lugar: c.lugar || "",
                          nombre: c.nombre || "",
                        }));
                        setErrores((e) => ({ ...e, cod_campo: "" }));
                      }}
                    >
                      {c.nombre || c.cod_campo}
                    </button>
                  ))}
                </div>
              )}

              <div className="cb-row2">
                <div className={`cb-field ${errores.cod_campo ? "has-error" : ""}`}>
                  <label htmlFor="cod_campo">Código</label>
                  <input
                    id="cod_campo"
                    type="text"
                    value={form.cod_campo}
                    onChange={(e) => cambiar("cod_campo", e.target.value)}
                  />
                  {errores.cod_campo && <span className="cb-error">{errores.cod_campo}</span>}
                </div>
                <div className="cb-field">
                  <label htmlFor="lugar">Lugar</label>
                  <input
                    id="lugar"
                    type="text"
                    value={form.lugar}
                    onChange={(e) => cambiar("lugar", e.target.value)}
                  />
                </div>
              </div>

              <div className="cb-field">
                <label htmlFor="nombre">Nombre</label>
                <input
                  id="nombre"
                  type="text"
                  value={form.nombre}
                  onChange={(e) => cambiar("nombre", e.target.value)}
                />
              </div>
            </div>

            {/* Peso: uno si va solo el camión, dos si lleva carreta */}
            <div className="cb-group">
              <h3>{lleva ? "Peso (camión + carreta)" : "Peso"}</h3>

              {lleva ? (
                <div className="cb-row2">
                  <div className="cb-field">
                    <label htmlFor="peso1">Peso camión</label>
                    <input
                      id="peso1"
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="any"
                      value={form.peso1}
                      onChange={(e) => cambiar("peso1", e.target.value)}
                    />
                  </div>
                  <div className="cb-field">
                    <label htmlFor="peso2">Peso carreta</label>
                    <input
                      id="peso2"
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="any"
                      value={form.peso2}
                      onChange={(e) => cambiar("peso2", e.target.value)}
                    />
                  </div>
                </div>
              ) : (
                <div className="cb-field">
                  <label htmlFor="peso1">Peso</label>
                  <input
                    id="peso1"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="any"
                    value={form.peso1}
                    onChange={(e) => cambiar("peso1", e.target.value)}
                  />
                </div>
              )}

              <div className="cb-total">
                <span>Total</span>
                <strong>{fmt(total)}</strong>
              </div>
            </div>
          </div>

          <footer className="cb-panel-foot">
            <button type="button" className="cb-btn cb-btn-ghost" onClick={cerrarPanelViaje}>
              Cancelar
            </button>
            <button type="submit" className="cb-btn cb-btn-primary">
              {editando ? "Guardar cambios" : "Guardar registro"}
            </button>
          </footer>
        </form>
      </Panel>

      {/* ---------- Panel: agregar consumo ---------- */}
      <Panel
        abierto={panelConsumo}
        onCerrar={cerrarPanelConsumo}
        titulo={editandoC ? "Editar consumo" : "Agregar consumo"}
      >
        <form className="cb-form" onSubmit={guardarConsumo} noValidate>
          <header className="cb-panel-head">
            <h2>{editandoC ? "Editar consumo" : "Agregar consumo"}</h2>
            <button type="button" className="cb-x" onClick={cerrarPanelConsumo} aria-label="Cerrar">
              <IconCerrar size={20} />
            </button>
          </header>

          <div className="cb-panel-body">
            <div className={`cb-field ${erroresC.vehiculoId ? "has-error" : ""}`}>
              <label>Placa del vehículo</label>
              <SelectorVehiculo
                value={formC.vehiculoId}
                opciones={vehiculos}
                onChange={(v) => cambiarC("vehiculoId", v)}
              />
              {erroresC.vehiculoId && <span className="cb-error">{erroresC.vehiculoId}</span>}
            </div>

            <div className="cb-row2">
              <div className={`cb-field ${erroresC.fecha ? "has-error" : ""}`}>
                <label htmlFor="c-fecha">Fecha</label>
                <input
                  id="c-fecha"
                  type="date"
                  value={formC.fecha}
                  onChange={(e) => cambiarC("fecha", e.target.value)}
                />
                {erroresC.fecha && <span className="cb-error">{erroresC.fecha}</span>}
              </div>
              <div className={`cb-field ${erroresC.hora ? "has-error" : ""}`}>
                <label htmlFor="c-hora">Hora</label>
                <input
                  id="c-hora"
                  type="time"
                  value={formC.hora}
                  onChange={(e) => cambiarC("hora", e.target.value)}
                />
                {erroresC.hora && <span className="cb-error">{erroresC.hora}</span>}
              </div>
            </div>

            <div className="cb-row2">
              <div className={`cb-field ${erroresC.precio ? "has-error" : ""}`}>
                <label htmlFor="c-precio">Precio del galón (S/)</label>
                <input
                  id="c-precio"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={formC.precio}
                  onChange={(e) => cambiarC("precio", e.target.value)}
                />
                {erroresC.precio && <span className="cb-error">{erroresC.precio}</span>}
              </div>
              <div className={`cb-field ${erroresC.galones ? "has-error" : ""}`}>
                <label htmlFor="c-galones">Galones echados</label>
                <input
                  id="c-galones"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={formC.galones}
                  onChange={(e) => cambiarC("galones", e.target.value)}
                />
                {erroresC.galones && <span className="cb-error">{erroresC.galones}</span>}
              </div>
            </div>

            <div className="cb-total">
              <span>Total pagado</span>
              <strong>{fmtSoles(totalPagado)}</strong>
            </div>
            <p className="cb-help">Se calcula solo: precio del galón × galones echados.</p>
          </div>

          <footer className="cb-panel-foot">
            <button type="button" className="cb-btn cb-btn-ghost" onClick={cerrarPanelConsumo}>
              Cancelar
            </button>
            <button type="submit" className="cb-btn cb-btn-primary">
              {editandoC ? "Guardar cambios" : "Guardar consumo"}
            </button>
          </footer>
        </form>
      </Panel>
    </div>
  );
}

export default ControlCombustible;