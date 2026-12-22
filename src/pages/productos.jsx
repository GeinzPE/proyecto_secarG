import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect, useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import { db } from "../db/db.js";
import { asegurarFirebase } from "../db/sesion.js";
import { escuchar } from "../db/escucha.js";
import { subirImagen, borrarImagen, urlImagen } from "../db/r2.js";
import { BannerVista } from "../hooks/usePermisos.jsx";
import "../assets/style/productos.css";

/* ---------- Constantes ---------- */

const BASICAS = ["Llantas", "Aros", "Aceites y lubricantes", "Repuestos", "Semitrailer", "Otros"];
const UNIDADES = ["unidad", "juego", "galón", "litro", "kg", "cilindro", "balde"];

// Cuántas tarjetas se dibujan por tanda (scroll infinito)
const PASO = 24;
const ESQUELETOS = 8;

const VACIO = {
  nombre: "",
  categoriaId: "",
  marca: "",
  medida: "",
  descripcion: "",
  unidad: "unidad",
  stock: "0",
  stockMin: "0",
  precio: "",
  imagen: "",
};

const KPIS = [
  { id: "todos", label: "Total" },
  { id: "ok", label: "En stock" },
  { id: "low", label: "Stock bajo" },
  { id: "out", label: "Agotados" },
];

const TIPOS = [
  { id: "entrada", label: "Entrada" },
  { id: "salida", label: "Salida" },
  { id: "ajuste", label: "Ajustar" },
];

const ETIQUETA = {
  inicial: "Stock inicial",
  entrada: "Entrada",
  salida: "Salida",
  ajuste: "Ajuste",
};

/* ---------- Utilidades ---------- */

const norm = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const soles = new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" });
const numero = new Intl.NumberFormat("es-PE", { maximumFractionDigits: 3 });
const colador = new Intl.Collator("es", { sensitivity: "base", numeric: true });
const fechaFmt = new Intl.DateTimeFormat("es-PE", { dateStyle: "medium", timeStyle: "short" });

// Lee un número escrito por la persona (acepta coma o punto) con 3 decimales máximo
const leer = (s) => {
  const n = Number(String(s ?? "").trim().replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : NaN;
};

const estado = (p) => {
  const s = Number(p.stock) || 0;
  if (s <= 0) return { clave: "out", texto: "Agotado" };
  if (s <= (Number(p.stockMin) || 0)) return { clave: "low", texto: "Stock bajo" };
  return { clave: "ok", texto: "En stock" };
};

// Texto de búsqueda de cada producto: se calcula una sola vez y se guarda
// mientras el objeto no cambie (con 10 000 productos esto marca la diferencia)
const cachePajar = new WeakMap();
const pajar = (p) => {
  let h = cachePajar.get(p);
  if (h === undefined) {
    h = norm([p.nombre, p.marca, p.medida, p.descripcion].join(" "));
    cachePajar.set(p, h);
  }
  return h;
};

// Reduce la foto antes de subirla: las fotos del celular pesan 5–12 MB y fallan
// con conexiones lentas. Queda en JPG de máx. 1400 px (unos 150–300 KB).
async function optimizar(file) {
  try {
    if (file.type === "image/gif" || file.type === "image/svg+xml") return file;
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k));
    const h = Math.max(1, Math.round(bmp.height * k));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.82));
    if (!blob || (k === 1 && blob.size >= file.size)) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "") || "foto"}.jpg`, { type: "image/jpeg" });
  } catch {
    return file;
  }
}

// Borra todos los movimientos de un producto (al eliminarlo)
async function borrarMovimientos(id) {
  const s = await getDocs(collection(db, "productos", id, "movimientos"));
  for (let i = 0; i < s.docs.length; i += 450) {
    const lote = writeBatch(db);
    s.docs.slice(i, i + 450).forEach((d) => lote.delete(d.ref));
    await lote.commit();
  }
}

/* ---------- Iconos ---------- */

const Ico = ({ children, size = 20, ...rest }) => (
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
const IBack = (p) => <Ico {...p}><path d="M15 5l-7 7 7 7" /></Ico>;
const IBuscar = (p) => <Ico {...p}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></Ico>;
const IMas = (p) => <Ico {...p}><path d="M12 5v14M5 12h14" /></Ico>;
const IMenos = (p) => <Ico {...p}><path d="M5 12h14" /></Ico>;
const IX = (p) => <Ico {...p}><path d="M6 6l12 12M18 6L6 18" /></Ico>;
const ITacho = (p) => <Ico {...p}><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7" /></Ico>;
const IReloj = (p) => <Ico {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></Ico>;
const ICamara = (p) => (
  <Ico {...p}>
    <path d="M4 8.5A1.5 1.5 0 015.5 7H8l1.2-2h5.6L16 7h2.5A1.5 1.5 0 0120 8.5v9a1.5 1.5 0 01-1.5 1.5h-13A1.5 1.5 0 014 17.5z" />
    <circle cx="12" cy="12.5" r="3.3" />
  </Ico>
);
const ICaja = (p) => (
  <Ico {...p}>
    <path d="M3.5 7.5L12 3l8.5 4.5v9L12 21l-8.5-4.5v-9z" />
    <path d="M3.5 7.5L12 12l8.5-4.5M12 12v9" />
  </Ico>
);

/* ---------- Medidor de stock (la muesca marca el mínimo) ---------- */

const Medidor = memo(function Medidor({ stock, min }) {
  const tope = Math.max(stock, min * 2, 1);
  return (
    <div className="pd-gauge" role="img" aria-label={`Stock ${stock}, mínimo ${min}`}>
      <span className="pd-gauge-fill" style={{ width: `${Math.min(100, (stock / tope) * 100)}%` }} />
      {min > 0 && <span className="pd-gauge-min" style={{ left: `${(min / tope) * 100}%` }} />}
    </div>
  );
});

/* ---------- Foto con carga diferida y brillo mientras llega ---------- */

// Se usa con key={src}: al cambiar la foto el componente nace de nuevo
// y no arrastra un "fallo" o "listo" de la foto anterior.
function Foto({ src, alt }) {
  const [listo, setListo] = useState(false);
  const [fallo, setFallo] = useState(false);
  const imgRef = useRef(null);
  const url = src ? urlImagen(src) : "";

  // Si la imagen ya estaba en caché, onLoad puede haberse disparado antes
  useEffect(() => {
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) setListo(true);
  }, [url]);

  if (!url || fallo) {
    return (
      <span className="pd-ph">
        <ICaja size={34} />
      </span>
    );
  }

  return (
    <span className={`pd-img ${listo ? "is-ready" : "pd-sk"}`}>
      <img
        ref={imgRef}
        src={url}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={() => setListo(true)}
        onError={() => setFallo(true)}
      />
    </span>
  );
}

/* ---------- Tarjeta de producto (memoizada: solo se redibuja si cambia) ---------- */

const Tarjeta = memo(function Tarjeta({ p, cat, onEditar, onMover, onHistorial }) {
  const e = estado(p);
  const stock = Number(p.stock) || 0;
  const min = Number(p.stockMin) || 0;

  return (
    <li className={`pd-card is-${e.clave}`}>
      <button type="button" className="pd-main" onClick={() => onEditar(p)} aria-label={`Editar ${p.nombre}`}>
        <span className="pd-photo">
          <Foto key={p.imagen || "sin"} src={p.imagen} alt={p.nombre} />
          <span className={`pd-estado is-${e.clave}`}>{e.texto}</span>
          <span className="pd-cat-tag">{cat || "Sin categoría"}</span>
        </span>

        <span className="pd-info">
          <span className="pd-name">{p.nombre}</span>
          {p.marca && <span className="pd-meta">{p.marca}</span>}
          {p.medida && <span className="pd-meta">{p.medida}</span>}
        </span>
      </button>

      <div className="pd-stock">
        <div className="pd-stock-top">
          <div className="pd-qty">
            <strong>{numero.format(stock)}</strong>
            <span>
              {p.unidad || "unidad"}
              {min > 0 && <small>Mínimo {numero.format(min)}</small>}
            </span>
          </div>
          {p.precio > 0 && <span className="pd-price">{soles.format(p.precio)}</span>}
        </div>

        <Medidor stock={stock} min={min} />

        <div className="pd-stepper">
          <button type="button" className="is-out" onClick={() => onMover(p, "salida")} disabled={stock <= 0} aria-label={`Registrar salida de ${p.nombre}`}>
            <IMenos size={16} />
            Salida
          </button>
          <button type="button" className="is-in" onClick={() => onMover(p, "entrada")} aria-label={`Registrar entrada de ${p.nombre}`}>
            <IMas size={16} />
            Entrada
          </button>
          <button type="button" className="pd-hist-btn" onClick={() => onHistorial(p)} aria-label={`Ver historial de ${p.nombre}`}>
            <IReloj size={16} />
            Historial
          </button>
        </div>
      </div>
    </li>
  );
});

/* ---------- Tarjeta esqueleto ---------- */

function Esqueleto() {
  return (
    <li className="pd-card pd-card-sk" aria-hidden="true">
      <div className="pd-sk pd-sk-photo" />
      <div className="pd-sk-body">
        <div className="pd-sk pd-sk-line w70" />
        <div className="pd-sk pd-sk-line w40" />
        <div className="pd-sk pd-sk-pill" />
        <div className="pd-sk pd-sk-num" />
        <div className="pd-sk pd-sk-bar" />
        <div className="pd-sk pd-sk-btns" />
      </div>
    </li>
  );
}

/* ---------- Bloqueo de scroll + Escape (solo cierra lo que está encima) ---------- */

const pila = [];

function useBloqueo(onCerrar) {
  const marca = useRef({});
  useEffect(() => {
    const id = marca.current;
    pila.push(id);
    const tecla = (e) => e.key === "Escape" && pila[pila.length - 1] === id && onCerrar();
    document.addEventListener("keydown", tecla);
    const previo = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", tecla);
      const i = pila.indexOf(id);
      if (i >= 0) pila.splice(i, 1);
      document.body.style.overflow = previo;
    };
  }, [onCerrar]);
}

/* ---------- Panel lateral con el formulario ---------- */

function FormProducto({ inicial, cats, onClose, onSave, onDelete }) {
  useBloqueo(onClose);

  const [f, setF] = useState({
    ...VACIO,
    ...inicial,
    stock: String(inicial.stock ?? 0),
    stockMin: String(inicial.stockMin ?? 0),
    precio: inicial.precio ? String(inicial.precio) : "",
  });
  const [archivo, setArchivo] = useState(null);
  const [preview, setPreview] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [procesando, setProcesando] = useState(false);
  const [err, setErr] = useState("");
  const inputRef = useRef(null);

  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  const elegir = async (file) => {
    if (!file) return;
    const esImagen = file.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|heic|heif|avif)$/i.test(file.name);
    if (!esImagen) return setErr("El archivo debe ser una imagen.");
    if (file.size > 25 * 1024 * 1024) return setErr("La imagen pesa más de 25 MB.");
    setErr("");
    setProcesando(true);
    const lista = await optimizar(file);
    setArchivo(lista);
    setPreview(URL.createObjectURL(lista));
    setProcesando(false);
  };

  const foto = preview || (f.imagen ? urlImagen(f.imagen) : "");
  const nuevo = !f.id;

  const enviar = async (e) => {
    e.preventDefault();
    if (procesando) return;
    if (!f.nombre.trim()) return setErr("Escribe el nombre del producto.");
    if (!f.categoriaId) return setErr("Elige una categoría.");
    setGuardando(true);
    setErr("");
    try {
      await onSave(f, archivo);
    } catch (ex) {
      console.log("[Productos] guardar", ex);
      setErr(ex.message || "No se pudo guardar. Intenta de nuevo.");
      setGuardando(false);
    }
  };

  return (
    <div className="pd-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="pd-panel" role="dialog" aria-modal="true" aria-label={nuevo ? "Nuevo producto" : "Editar producto"}>
        <form className="pd-form" onSubmit={enviar} noValidate>
          <header className="pd-panel-head">
            <h2>{nuevo ? "Nuevo producto" : "Editar producto"}</h2>
            <button type="button" className="pd-x" onClick={onClose} aria-label="Cerrar">
              <IX size={20} />
            </button>
          </header>

          <div className="pd-panel-body">
            <div
              className={`pd-drop ${foto ? "has-img" : ""}`}
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                elegir(e.dataTransfer.files?.[0]);
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
            >
              {foto ? (
                <>
                  <img src={foto} alt="Foto del producto" />
                  <span className="pd-drop-change">
                    <ICamara size={16} /> Cambiar foto
                  </span>
                </>
              ) : (
                <span className="pd-drop-empty">
                  <ICamara size={28} />
                  <strong>Sube o toma una foto</strong>
                  <small>Arrastra aquí o toca para elegir. Se optimiza sola.</small>
                </span>
              )}
              {procesando && (
                <span className="pd-drop-busy">
                  <span className="pd-spinner" /> Preparando foto…
                </span>
              )}
              <input
                ref={inputRef}
                type="file"
                accept="image/*"
                hidden
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = ""; // permite volver a elegir la misma foto
                  elegir(file);
                }}
              />
            </div>

            <div className="pd-fields">
              <div className="pd-field pd-span2">
                <label htmlFor="pd-nombre">Nombre *</label>
                <input id="pd-nombre" type="text" value={f.nombre} onChange={set("nombre")} placeholder="Ej. Llanta 295/80 R22.5 tracción" autoFocus={nuevo} />
              </div>

              <div className="pd-field">
                <label htmlFor="pd-cat">Categoría *</label>
                <select id="pd-cat" value={f.categoriaId} onChange={set("categoriaId")}>
                  <option value="">Elegir…</option>
                  {cats.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre}
                    </option>
                  ))}
                </select>
              </div>

              <div className="pd-field">
                <label htmlFor="pd-marca">Marca del producto</label>
                <input id="pd-marca" type="text" value={f.marca} onChange={set("marca")} placeholder="Ej. Michelin" />
              </div>

              <div className="pd-field pd-span2">
                <label htmlFor="pd-medida">Medida o especificación</label>
                <input id="pd-medida" type="text" value={f.medida} onChange={set("medida")} placeholder="Ej. 295/80 R22.5 · 15W-40" />
              </div>

              <div className="pd-field pd-span2">
                <label htmlFor="pd-desc">Descripción</label>
                <textarea id="pd-desc" rows={3} value={f.descripcion} onChange={set("descripcion")} placeholder="Aplicación, compatibilidad, observaciones…" />
              </div>

              {nuevo ? (
                <div className="pd-field">
                  <label htmlFor="pd-stock">Stock inicial</label>
                  <input id="pd-stock" type="number" min="0" step="any" inputMode="decimal" value={f.stock} onChange={set("stock")} />
                </div>
              ) : (
                <div className="pd-field">
                  <label>Stock actual</label>
                  <p className="pd-readonly">
                    <strong>{numero.format(Number(inicial.stock) || 0)}</strong> {inicial.unidad || "unidad"}
                  </p>
                </div>
              )}

              <div className="pd-field">
                <label htmlFor="pd-min">Avisar cuando baje de</label>
                <input id="pd-min" type="number" min="0" step="any" inputMode="decimal" value={f.stockMin} onChange={set("stockMin")} />
              </div>

              {!nuevo && (
                <p className="pd-hint pd-span2">
                  El stock cambia solo con Entrada, Salida o Ajustar, para que quede en el historial.
                </p>
              )}

              <div className="pd-field">
                <label htmlFor="pd-unidad">Unidad</label>
                <select id="pd-unidad" value={f.unidad} onChange={set("unidad")}>
                  {UNIDADES.map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                </select>
              </div>

              <div className="pd-field">
                <label htmlFor="pd-precio">Precio de referencia (S/)</label>
                <input id="pd-precio" type="number" min="0" step="0.01" inputMode="decimal" value={f.precio} onChange={set("precio")} placeholder="0.00" />
              </div>
            </div>

            {err && (
              <p className="pd-form-error" role="alert">
                {err}
              </p>
            )}
          </div>

          <footer className="pd-panel-foot">
            {!nuevo && (
              <button type="button" className="pd-btn pd-btn-danger" onClick={() => onDelete(f)} disabled={guardando} aria-label="Eliminar producto">
                <ITacho size={18} />
              </button>
            )}
            <button type="button" className="pd-btn pd-btn-ghost" onClick={onClose} disabled={guardando}>
              Cancelar
            </button>
            <button type="submit" className="pd-btn pd-btn-primary" disabled={guardando || procesando}>
              {guardando ? (archivo ? "Subiendo foto…" : "Guardando…") : nuevo ? "Guardar producto" : "Guardar cambios"}
            </button>
          </footer>
        </form>
      </aside>
    </div>
  );
}

/* ---------- Diálogo para registrar entrada, salida o ajuste ---------- */

function Movimiento({ p, tipoInicial, onClose, onConfirm }) {
  useBloqueo(onClose);

  const stock = Number(p.stock) || 0;
  const [tipo, setTipo] = useState(tipoInicial);
  const [cant, setCant] = useState(tipoInicial === "ajuste" ? String(stock) : "1");
  const [nota, setNota] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [err, setErr] = useState("");

  const cambiarTipo = (t) => {
    setTipo(t);
    setErr("");
    setCant(t === "ajuste" ? String(stock) : "1");
  };

  const n = leer(cant);
  const valido = Number.isFinite(n) && (tipo === "ajuste" ? n >= 0 : n > 0);
  const despues = !valido ? null : tipo === "entrada" ? stock + n : tipo === "salida" ? stock - n : n;

  const paso = (d) => {
    const base = Number.isFinite(n) ? n : 0;
    setCant(String(Math.max(0, Math.round((base + d) * 1000) / 1000)));
  };

  const enviar = async (e) => {
    e.preventDefault();
    if (!valido) return setErr(tipo === "ajuste" ? "Escribe el stock real." : "Escribe una cantidad mayor a 0.");
    if (tipo === "salida" && n > stock) return setErr(`Solo hay ${numero.format(stock)} en stock.`);
    if (tipo === "ajuste" && n === stock) return setErr("El stock ya es ese número.");
    setOcupado(true);
    setErr("");
    try {
      await onConfirm(p, tipo, n, nota.trim());
      onClose();
    } catch (ex) {
      console.log("[Productos] movimiento", ex);
      setErr(ex.message || "No se pudo guardar el movimiento.");
      setOcupado(false);
    }
  };

  return (
    <div className="pd-overlay pd-overlay-center" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="pd-dialog" role="dialog" aria-modal="true" aria-label="Movimiento de stock" onSubmit={enviar} noValidate>
        <header className="pd-dialog-head">
          <div>
            <h2>{p.nombre}</h2>
            <p>
              Stock actual: {numero.format(stock)} {p.unidad || "unidad"}
            </p>
          </div>
          <button type="button" className="pd-x" onClick={onClose} aria-label="Cerrar">
            <IX size={20} />
          </button>
        </header>

        <div className="pd-dialog-body">
          <div className="pd-seg pd-seg-full" role="group" aria-label="Tipo de movimiento">
            {TIPOS.map((t) => (
              <button key={t.id} type="button" aria-pressed={tipo === t.id} className={tipo === t.id ? "is-active" : ""} onClick={() => cambiarTipo(t.id)}>
                {t.label}
              </button>
            ))}
          </div>

          <div className="pd-field pd-field-flat">
            <label htmlFor="pd-cant">{tipo === "ajuste" ? "Stock real contado" : "Cantidad"}</label>
            <div className="pd-numstep">
              <button type="button" onClick={() => paso(-1)} aria-label="Restar uno">
                <IMenos size={18} />
              </button>
              <input id="pd-cant" type="number" min="0" step="any" inputMode="decimal" value={cant} onChange={(e) => setCant(e.target.value)} autoFocus onFocus={(e) => e.target.select()} />
              <button type="button" onClick={() => paso(1)} aria-label="Sumar uno">
                <IMas size={18} />
              </button>
            </div>
          </div>

          <div className="pd-field pd-field-flat">
            <label htmlFor="pd-nota">Nota (opcional)</label>
            <input id="pd-nota" type="text" value={nota} onChange={(e) => setNota(e.target.value)} placeholder={tipo === "entrada" ? "Ej. Compra a proveedor" : tipo === "salida" ? "Ej. Venta, cliente o placa" : "Ej. Conteo del almacén"} maxLength={140} />
          </div>

          <p className={`pd-preview ${despues !== null && despues <= 0 ? "is-out" : ""}`}>
            {despues === null ? (
              "Escribe una cantidad"
            ) : (
              <>
                Quedará en <b>{numero.format(despues)}</b> {p.unidad || "unidad"}
              </>
            )}
          </p>

          {err && (
            <p className="pd-form-error" role="alert">
              {err}
            </p>
          )}

          <button type="submit" className="pd-btn pd-btn-primary pd-btn-block" disabled={ocupado}>
            {ocupado ? "Guardando…" : tipo === "entrada" ? "Registrar entrada" : tipo === "salida" ? "Registrar salida" : "Guardar ajuste"}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ---------- Panel con el historial del producto ---------- */

function Historial({ p, onClose, onMover }) {
  useBloqueo(onClose);

  const [movs, setMovs] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [err, setErr] = useState("");
  const [limite, setLimite] = useState(30);

  useEffect(() => {
    const off = escuchar(
      query(collection(db, "productos", p.id, "movimientos"), orderBy("fecha", "desc")),
      (s) => {
        setMovs(s.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })));
        setCargando(false);
      },
      (e) => {
        console.log("[Productos] historial", e);
        setErr("No se pudo cargar el historial.");
        setCargando(false);
      }
    );
    return off;
  }, [p.id]);

  const stock = Number(p.stock) || 0;

  const tot = useMemo(() => {
    let entradas = 0;
    let salidas = 0;
    for (const m of movs) {
      const d = Number(m.delta) || 0;
      if (d >= 0) entradas += d;
      else salidas += -d;
    }
    const previo = Math.round((stock - (entradas - salidas)) * 1000) / 1000;
    return { entradas, salidas, previo };
  }, [movs, stock]);

  return (
    <div className="pd-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="pd-panel" role="dialog" aria-modal="true" aria-label={`Historial de ${p.nombre}`}>
        <div className="pd-form">
          <header className="pd-panel-head">
            <div className="pd-head-text">
              <h2>Historial</h2>
              <p>{p.nombre}</p>
            </div>
            <button type="button" className="pd-x" onClick={onClose} aria-label="Cerrar">
              <IX size={20} />
            </button>
          </header>

          <div className="pd-panel-body">
            <div className="pd-totals">
              <div className="pd-total">
                <span>Stock actual</span>
                <strong>{numero.format(stock)}</strong>
                <small>{p.unidad || "unidad"}</small>
              </div>
              <div className="pd-total is-in">
                <span>Entradas</span>
                <strong>+{numero.format(tot.entradas)}</strong>
              </div>
              <div className="pd-total is-out">
                <span>Salidas</span>
                <strong>−{numero.format(tot.salidas)}</strong>
              </div>
            </div>

            {!cargando && Math.abs(tot.previo) > 0.0005 && (
              <p className="pd-hint">Había {numero.format(tot.previo)} en stock antes de que existiera el historial.</p>
            )}

            {err && (
              <p className="pd-form-error" role="alert">
                {err}
              </p>
            )}

            {cargando ? (
              <ul className="pd-movs" aria-busy="true">
                {[0, 1, 2, 3].map((i) => (
                  <li key={i} className="pd-mov">
                    <span className="pd-sk pd-sk-dot" />
                    <div className="pd-mov-body">
                      <span className="pd-sk pd-sk-line w70" />
                      <span className="pd-sk pd-sk-line w40" />
                    </div>
                  </li>
                ))}
              </ul>
            ) : movs.length === 0 ? (
              <div className="pd-empty pd-empty-sm">
                <span className="pd-empty-icon">
                  <IReloj size={26} />
                </span>
                <h3>Aún no hay movimientos</h3>
                <p>Cada entrada, salida o ajuste quedará registrado aquí con su fecha.</p>
              </div>
            ) : (
              <>
                <ul className="pd-movs">
                  {movs.slice(0, limite).map((m) => {
                    const d = Number(m.delta) || 0;
                    const fecha = m.fecha?.toDate?.();
                    return (
                      <li key={m.id} className={`pd-mov ${d >= 0 ? "is-in" : "is-out"}`}>
                        <span className="pd-mov-badge">{d >= 0 ? <IMas size={16} /> : <IMenos size={16} />}</span>
                        <div className="pd-mov-body">
                          <strong>{ETIQUETA[m.tipo] || "Movimiento"}</strong>
                          {m.nota && <span className="pd-mov-note">{m.nota}</span>}
                          <small>{fecha ? fechaFmt.format(fecha) : "Guardando…"}</small>
                        </div>
                        <div className="pd-mov-nums">
                          <b>
                            {d >= 0 ? "+" : "−"}
                            {numero.format(Math.abs(d))}
                          </b>
                          <small>
                            {numero.format(Number(m.stockAntes) || 0)} → {numero.format(Number(m.stockDespues) || 0)}
                          </small>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {limite < movs.length && (
                  <button type="button" className="pd-btn pd-btn-ghost pd-btn-block" onClick={() => setLimite((l) => l + 30)}>
                    Ver más ({numero.format(movs.length - limite)})
                  </button>
                )}
              </>
            )}
          </div>

          <footer className="pd-panel-foot">
            <button type="button" className="pd-btn pd-btn-ghost" onClick={() => onMover(p, "salida")} disabled={stock <= 0}>
              <IMenos size={18} />
              Salida
            </button>
            <button type="button" className="pd-btn pd-btn-primary" onClick={() => onMover(p, "entrada")}>
              <IMas size={18} />
              Entrada
            </button>
          </footer>
        </div>
      </aside>
    </div>
  );
}

/* ---------- Diálogo de categorías ---------- */

function GestionCategorias({ cats, porCat, onClose, onError }) {
  useBloqueo(onClose);

  const [nombre, setNombre] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const usos = (id) => porCat[id] || 0;

  const agregar = async (e) => {
    e.preventDefault();
    const n = nombre.trim();
    if (!n) return;
    if (cats.some((c) => norm(c.nombre) === norm(n))) return onError("Esa categoría ya existe.");
    setOcupado(true);
    try {
      await addDoc(collection(db, "categorias"), { nombre: n, creado: serverTimestamp() });
      setNombre("");
    } catch (ex) {
      console.log("[Productos] categoría", ex);
      onError("No se pudo crear la categoría.");
    }
    setOcupado(false);
  };

  const crearBasicas = async () => {
    setOcupado(true);
    try {
      const lote = writeBatch(db);
      BASICAS.filter((n) => !cats.some((c) => norm(c.nombre) === norm(n))).forEach((n) =>
        lote.set(doc(collection(db, "categorias")), { nombre: n, creado: serverTimestamp() })
      );
      await lote.commit();
    } catch (ex) {
      console.log("[Productos] básicas", ex);
      onError("No se pudieron crear las categorías.");
    }
    setOcupado(false);
  };

  const quitar = async (c) => {
    if (usos(c.id) > 0) return onError(`"${c.nombre}" tiene productos. Muévelos a otra categoría primero.`);
    if (!window.confirm(`¿Eliminar la categoría "${c.nombre}"?`)) return;
    try {
      await deleteDoc(doc(db, "categorias", c.id));
    } catch {
      onError("No se pudo eliminar la categoría.");
    }
  };

  return (
    <div className="pd-overlay pd-overlay-center" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pd-dialog" role="dialog" aria-modal="true" aria-label="Categorías">
        <header className="pd-dialog-head">
          <div>
            <h2>Categorías</h2>
            <p>Agrupa tus productos para encontrarlos más rápido.</p>
          </div>
          <button type="button" className="pd-x" onClick={onClose} aria-label="Cerrar">
            <IX size={20} />
          </button>
        </header>

        <div className="pd-dialog-body">
          <form className="pd-cat-add" onSubmit={agregar}>
            <input type="text" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nueva categoría, ej. Frenos" aria-label="Nombre de la categoría" />
            <button type="submit" className="pd-btn pd-btn-primary" disabled={ocupado || !nombre.trim()}>
              Agregar
            </button>
          </form>

          {cats.length === 0 ? (
            <div className="pd-cat-empty">
              <p>Aún no tienes categorías. Empieza con las básicas y luego agrega las tuyas.</p>
              <button type="button" className="pd-btn pd-btn-ghost" onClick={crearBasicas} disabled={ocupado}>
                Crear las básicas
              </button>
            </div>
          ) : (
            <ul className="pd-cat-list">
              {cats.map((c) => (
                <li key={c.id}>
                  <span>{c.nombre}</span>
                  <small>
                    {numero.format(usos(c.id))} {usos(c.id) === 1 ? "producto" : "productos"}
                  </small>
                  <button type="button" className="pd-icon-btn is-danger" onClick={() => quitar(c)} aria-label={`Eliminar ${c.nombre}`}>
                    <ITacho size={17} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------- Pantalla ---------- */

export default function Productos() {
  const navigate = useNavigate();
  const [cats, setCats] = useState([]);
  const [prods, setProds] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");

  const [q, setQ] = useState("");
  const [catSel, setCatSel] = useState("todas");
  const [estSel, setEstSel] = useState("todos");
  const [orden, setOrden] = useState("nombre");
  const [limite, setLimite] = useState(PASO);

  const [editando, setEditando] = useState(null); // null | producto (con o sin id)
  const [verCats, setVerCats] = useState(false);
  const [movi, setMovi] = useState(null); // null | { id, tipo }
  const [histId, setHistId] = useState(null); // null | id del producto

  const centinela = useRef(null);

  // La búsqueda se calcula "al margen" para que escribir nunca se trabe
  const qDif = useDeferredValue(q);

  // Datos en vivo desde Firestore. Los productos se mantienen en un Map y solo
  // cambian los documentos modificados, así las tarjetas sin cambios no se redibujan.
  useLayoutEffect(() => {
    let vivo = true;
    const apagar = [];
    const mapa = new Map();
    let primera = true;

    (async () => {
      try {
        await asegurarFirebase();
        if (!vivo) return;

        apagar.push(
          escuchar(
            query(collection(db, "categorias"), orderBy("nombre")),
            (s) => setCats(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
            () => setError("No se pudieron cargar las categorías.")
          ),
          escuchar(
            query(collection(db, "productos"), orderBy("nombre")),
            (s) => {
              let reordenar = false;
              s.docChanges().forEach((ch) => {
                if (ch.type === "removed") {
                  mapa.delete(ch.doc.id);
                } else {
                  mapa.set(ch.doc.id, { id: ch.doc.id, ...ch.doc.data({ serverTimestamps: "estimate" }) });
                  if (!primera && (ch.type === "added" || ch.oldIndex !== ch.newIndex)) reordenar = true;
                }
              });
              let lista = Array.from(mapa.values());
              if (reordenar) {
                lista = lista.sort((a, b) => colador.compare(a.nombre || "", b.nombre || ""));
                mapa.clear();
                lista.forEach((p) => mapa.set(p.id, p));
              }
              primera = false;
              setProds(lista);
              setCargando(false);
            },
            () => {
              setError("No se pudieron cargar los productos.");
              setCargando(false);
            }
          )
        );
      } catch (e) {
        console.log("[Productos] carga", e);
        setError("No se pudo conectar con la base de datos.");
        setCargando(false);
      }
    })();

    return () => {
      vivo = false;
      apagar.forEach((f) => f());
    };
  }, []);

  const nombreCat = useMemo(() => Object.fromEntries(cats.map((c) => [c.id, c.nombre])), [cats]);
  const normCat = useMemo(() => Object.fromEntries(cats.map((c) => [c.id, norm(c.nombre)])), [cats]);
  const porId = useMemo(() => new Map(prods.map((p) => [p.id, p])), [prods]);

  // Todos los conteos en una sola pasada
  const stats = useMemo(() => {
    const s = { todos: prods.length, ok: 0, low: 0, out: 0, unidades: 0, porCat: {} };
    for (const p of prods) {
      s[estado(p).clave] += 1;
      s.unidades += Number(p.stock) || 0;
      s.porCat[p.categoriaId] = (s.porCat[p.categoriaId] || 0) + 1;
    }
    return s;
  }, [prods]);

  const alertas = stats.low + stats.out;

  const lista = useMemo(() => {
    const palabras = norm(qDif).trim().split(/\s+/).filter(Boolean);
    let r = prods.filter((p) => {
      if (catSel !== "todas" && p.categoriaId !== catSel) return false;
      if (estSel !== "todos" && estado(p).clave !== estSel) return false;
      if (!palabras.length) return true;
      const h = pajar(p);
      const c = normCat[p.categoriaId] || "";
      return palabras.every((w) => h.includes(w) || c.includes(w));
    });
    if (orden === "stock") r = [...r].sort((a, b) => (Number(a.stock) || 0) - (Number(b.stock) || 0));
    return r;
  }, [prods, qDif, catSel, estSel, orden, normCat]);

  // Al cambiar filtros se vuelve a la primera tanda
  useEffect(() => {
    setLimite(PASO);
  }, [qDif, catSel, estSel, orden]);

  const visibles = useMemo(() => lista.slice(0, limite), [lista, limite]);
  const hayMas = limite < lista.length;

  // Scroll infinito: al acercarse al final se dibuja otra tanda
  useEffect(() => {
    const el = centinela.current;
    if (!el || !hayMas) return;
    const io = new IntersectionObserver(
      ([e]) => e.isIntersecting && setLimite((l) => l + PASO),
      { rootMargin: "900px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hayMas, limite]);

  const hayFiltros = q.trim() !== "" || catSel !== "todas" || estSel !== "todos";
  const limpiarFiltros = () => {
    setQ("");
    setCatSel("todas");
    setEstSel("todos");
  };

  /* ----- Acciones ----- */

  const cerrarForm = useCallback(() => setEditando(null), []);
  const cerrarCats = useCallback(() => setVerCats(false), []);
  const cerrarMovi = useCallback(() => setMovi(null), []);
  const cerrarHist = useCallback(() => setHistId(null), []);

  const abrirMovi = useCallback((p, tipo) => setMovi({ id: p.id, tipo }), []);
  const abrirHist = useCallback((p) => setHistId(p.id), []);

  // Entrada, salida o ajuste: dentro de una transacción se lee el stock real,
  // se calcula el nuevo y se guarda junto con su línea de historial.
  // Si dos personas mueven el mismo producto a la vez, ninguna pisa a la otra.
  const moverStock = useCallback(async (p, tipo, cantidad, nota) => {
    const ref = doc(db, "productos", p.id);
    const movRef = doc(collection(ref, "movimientos"));
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error("El producto ya no existe.");
      const antes = Number(snap.data().stock) || 0;
      let despues;
      if (tipo === "entrada") despues = antes + cantidad;
      else if (tipo === "salida") {
        if (cantidad > antes) throw new Error(`Solo hay ${numero.format(antes)} en stock.`);
        despues = antes - cantidad;
      } else despues = cantidad;
      despues = Math.round(despues * 1000) / 1000;
      const delta = Math.round((despues - antes) * 1000) / 1000;
      tx.update(ref, { stock: despues, actualizado: serverTimestamp() });
      tx.set(movRef, {
        tipo,
        cantidad: Math.abs(delta),
        delta,
        stockAntes: antes,
        stockDespues: despues,
        nota,
        fecha: serverTimestamp(),
      });
    });
  }, []);

  const guardar = async (f, archivo) => {
    let imagen = f.imagen || "";
    let subida = "";
    if (archivo) {
      try {
        subida = await subirImagen(archivo);
      } catch (ex) {
        console.log("[Productos] subir imagen", ex);
        throw new Error(`No se pudo subir la foto${ex?.message ? ` (${ex.message})` : ""}. Revisa la conexión con el almacenamiento.`);
      }
      if (!subida) throw new Error("La foto no se subió. Intenta de nuevo.");
      imagen = subida;
    }
    const datos = {
      nombre: f.nombre.trim(),
      categoriaId: f.categoriaId,
      marca: f.marca.trim(),
      medida: f.medida.trim(),
      descripcion: f.descripcion.trim(),
      unidad: f.unidad,
      stockMin: Math.max(0, leer(f.stockMin) || 0),
      precio: Math.max(0, Number(f.precio) || 0),
      imagen,
      actualizado: serverTimestamp(),
    };
    try {
      if (f.id) {
        // El stock no se toca aquí: solo cambia con movimientos
        await updateDoc(doc(db, "productos", f.id), datos);
      } else {
        const stock = Math.max(0, leer(f.stock) || 0);
        const ref = doc(collection(db, "productos"));
        const lote = writeBatch(db);
        lote.set(ref, { ...datos, stock, creado: serverTimestamp() });
        if (stock > 0) {
          lote.set(doc(collection(ref, "movimientos")), {
            tipo: "inicial",
            cantidad: stock,
            delta: stock,
            stockAntes: 0,
            stockDespues: stock,
            nota: "Stock inicial",
            fecha: serverTimestamp(),
          });
        }
        await lote.commit();
      }
    } catch (ex) {
      // Si falló el guardado, no dejamos la foto nueva huérfana en el almacenamiento
      if (subida) borrarImagen(subida);
      throw ex;
    }
    if (subida && f.imagen) borrarImagen(f.imagen);
    setEditando(null);
  };

  const eliminar = useCallback(async (f) => {
    if (!window.confirm(`¿Eliminar "${f.nombre}" y todo su historial? Esta acción no se puede deshacer.`)) return;
    try {
      await borrarMovimientos(f.id);
      await deleteDoc(doc(db, "productos", f.id));
      if (f.imagen) borrarImagen(f.imagen);
      setEditando(null);
    } catch (e) {
      console.log("[Productos] eliminar", e);
      setError("No se pudo eliminar el producto.");
    }
  }, []);

  const nuevo = () => setEditando({ ...VACIO, categoriaId: catSel !== "todas" ? catSel : "" });

  const moviProd = movi ? porId.get(movi.id) : null;
  const histProd = histId ? porId.get(histId) : null;

  /* ----- Vista ----- */

  return (
    <div className="pd-page">
      <BannerVista />

      <div className="pd-wrap">
        {/* ---------- Encabezado ---------- */}
        <header className="pd-top">
          <div>
            <button type="button" className="pd-back" onClick={() => navigate("/dashboard")}>
              <IBack size={16} />
              Volver al panel
            </button>
            <h1>Productos</h1>
            <p>Controla el stock de repuestos, llantas, aros y aceites.</p>
          </div>

          <button type="button" className="pd-btn pd-btn-primary" onClick={nuevo}>
            <IMas size={18} />
            Nuevo producto
          </button>
        </header>

        {error && (
          <div className="pd-alert" role="alert">
            <span>{error}</span>
            <button type="button" className="pd-icon-btn" onClick={() => setError("")} aria-label="Cerrar aviso">
              <IX size={16} />
            </button>
          </div>
        )}

        {/* ---------- Resumen que también filtra ---------- */}
        <div className="pd-kpis" role="group" aria-label="Filtrar por estado de stock">
          {KPIS.map((k) => (
            <button
              key={k.id}
              type="button"
              aria-pressed={estSel === k.id}
              className={`pd-kpi pd-kpi-${k.id} ${estSel === k.id ? "is-active" : ""}`}
              onClick={() => setEstSel(k.id)}
            >
              <span className="pd-kpi-label">
                <i />
                {k.label}
              </span>
              {cargando ? <span className="pd-sk pd-sk-kpi" /> : <strong>{numero.format(stats[k.id])}</strong>}
            </button>
          ))}
        </div>

        {/* ---------- Búsqueda y orden ---------- */}
        <div className="pd-toolbar">
          <label className="pd-search">
            <IBuscar size={18} />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar por nombre, marca o medida"
              aria-label="Buscar productos"
            />
            {q && (
              <button type="button" className="pd-search-clear" onClick={() => setQ("")} aria-label="Borrar búsqueda">
                <IX size={14} />
              </button>
            )}
          </label>

          <div className="pd-window">
            <span className="pd-window-label">Ordenar</span>
            <div className="pd-seg" role="group" aria-label="Ordenar productos">
              <button type="button" aria-pressed={orden === "nombre"} className={orden === "nombre" ? "is-active" : ""} onClick={() => setOrden("nombre")}>
                A–Z
              </button>
              <button type="button" aria-pressed={orden === "stock"} className={orden === "stock" ? "is-active" : ""} onClick={() => setOrden("stock")}>
                Menor stock
              </button>
            </div>
          </div>
        </div>

        {/* ---------- Categorías ---------- */}
        <section className="pd-cats" aria-label="Filtrar por categoría">
          <div className="pd-cats-row">
            <button type="button" aria-pressed={catSel === "todas"} className={`pd-chip ${catSel === "todas" ? "is-active" : ""}`} onClick={() => setCatSel("todas")}>
              Todas
              <span className="pd-chip-count">{cargando ? "–" : numero.format(stats.todos)}</span>
            </button>
            {cats.map((c) => (
              <button key={c.id} type="button" aria-pressed={catSel === c.id} className={`pd-chip ${catSel === c.id ? "is-active" : ""}`} onClick={() => setCatSel(c.id)}>
                {c.nombre}
                <span className="pd-chip-count">{numero.format(stats.porCat[c.id] || 0)}</span>
              </button>
            ))}
            <button type="button" className="pd-chip pd-chip-add" onClick={() => setVerCats(true)}>
              <IMas size={14} />
              Categorías
            </button>
          </div>
        </section>

        {!cargando && prods.length > 0 && (
          <p className="pd-summary">
            {numero.format(lista.length)} {lista.length === 1 ? "producto" : "productos"}
            {hayFiltros && ` de ${numero.format(prods.length)}`} · {numero.format(stats.unidades)} unidades en total
            {alertas > 0 && <b> · {numero.format(alertas)} por reponer</b>}
          </p>
        )}

        {/* ---------- Lista ---------- */}
        {cargando ? (
          <ul className="pd-list" aria-busy="true" aria-label="Cargando productos">
            {Array.from({ length: ESQUELETOS }, (_, i) => (
              <Esqueleto key={i} />
            ))}
          </ul>
        ) : lista.length === 0 ? (
          <div className="pd-empty">
            <span className="pd-empty-icon">
              <ICaja size={30} />
            </span>
            {prods.length === 0 ? (
              <>
                <h3>Registra tu primer producto</h3>
                <p>
                  {cats.length === 0
                    ? "Primero crea las categorías y luego agrega llantas, aros, aceites o repuestos con su foto."
                    : "Agrega llantas, aros, aceites o repuestos con su foto."}
                </p>
                <div className="pd-empty-actions">
                  {cats.length === 0 && (
                    <button type="button" className="pd-btn pd-btn-ghost" onClick={() => setVerCats(true)}>
                      Crear categorías
                    </button>
                  )}
                  <button type="button" className="pd-btn pd-btn-primary" onClick={nuevo}>
                    <IMas size={18} />
                    Nuevo producto
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3>Sin resultados</h3>
                <p>Prueba con otra palabra o quita los filtros.</p>
                {hayFiltros && (
                  <button type="button" className="pd-btn pd-btn-ghost" onClick={limpiarFiltros}>
                    Quitar filtros
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
          <>
            <ul className="pd-list">
              {visibles.map((p) => (
                <Tarjeta key={p.id} p={p} cat={nombreCat[p.categoriaId]} onEditar={setEditando} onMover={abrirMovi} onHistorial={abrirHist} />
              ))}
            </ul>

            {hayMas && (
              <div ref={centinela} className="pd-more">
                <span className="pd-spinner" />
                <span>
                  Mostrando {numero.format(visibles.length)} de {numero.format(lista.length)}
                </span>
                <button type="button" className="pd-link" onClick={() => setLimite((l) => l + PASO * 2)}>
                  Ver más
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {editando && (
        <FormProducto
          key={editando.id || "nuevo"}
          inicial={editando}
          cats={cats}
          onClose={cerrarForm}
          onSave={guardar}
          onDelete={eliminar}
        />
      )}
      {histProd && <Historial key={histProd.id} p={histProd} onClose={cerrarHist} onMover={abrirMovi} />}
      {moviProd && <Movimiento key={`${moviProd.id}-${movi.tipo}`} p={moviProd} tipoInicial={movi.tipo} onClose={cerrarMovi} onConfirm={moverStock} />}
      {verCats && <GestionCategorias cats={cats} porCat={stats.porCat} onClose={cerrarCats} onError={setError} />}
    </div>
  );
}