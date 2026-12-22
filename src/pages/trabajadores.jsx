import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { auth, db } from "../db/db.js";
import { escuchar } from "../db/escucha.js";
import "../assets/style/trabajadores.css";

/*
  Firestore
  ─────────
  trabajadores/{id}   nombre, dni, celular, cargo ("chofer" | "otro"), salario (null en choferes),
                      creado,
                      herramientas: [{ id, nombre, fecha, devuelta, fechaDevolucion }]
  quincenas/{trabajadorId}_{AAAA-MM-Q1|Q2}
                      trabajadorId, anio, mes, q (1|2), clave, viajes, monto, actualizado
*/

const COL_TRABAJADORES = "trabajadores";
const COL_QUINCENAS = "quincenas";

/* ---------- Utilidades ---------- */

const CARGOS = [
  { value: "chofer", label: "Chofer", desc: "Gana por viajes. Se registra cada quincena." },
  { value: "otro", label: "Otro trabajador", desc: "Con sueldo mensual fijo." },
];

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

const inicioDeDia = (fecha) =>
  new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate());

const diasEntre = (desde, hasta) =>
  Math.round((inicioDeDia(hasta) - inicioDeDia(desde)) / 86400000);

// "2026-12-31" -> Date local (evita el desfase de zona horaria)
const leerFecha = (texto) => {
  const [y, m, d] = texto.split("-").map(Number);
  return new Date(y, m - 1, d);
};

const aTexto = (f) => {
  const m = String(f.getMonth() + 1).padStart(2, "0");
  const d = String(f.getDate()).padStart(2, "0");
  return `${f.getFullYear()}-${m}-${d}`;
};

const dinero = (n) =>
  `S/ ${Number(n).toLocaleString("es-PE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const fechaCorta = (texto) =>
  leerFecha(texto).toLocaleDateString("es-PE", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

const iniciales = (nombre) =>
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

/* Quincenas: 1ra = del 1 al 15, 2da = del 16 al fin de mes */
const periodoDe = (f = new Date()) => ({
  anio: f.getFullYear(),
  mes: f.getMonth() + 1,
  q: f.getDate() <= 15 ? 1 : 2,
});
const claveP = (p) => `${p.anio}-${String(p.mes).padStart(2, "0")}-Q${p.q}`;
const ordenP = (p) => p.anio * 1000 + p.mes * 10 + p.q;
const etiquetaP = (p) =>
  `${p.q === 1 ? "1ra" : "2da"} quincena de ${MESES[p.mes - 1]} ${p.anio}`;

const nuevaHerramienta = (nombre) => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  nombre,
  fecha: aTexto(new Date()),
  devuelta: false,
  fechaDevolucion: null,
});

const resumenChofer = (lista) => {
  const hoy = periodoDe();
  const delMes = lista.filter((r) => r.anio === hoy.anio && r.mes === hoy.mes);
  const ultimas = lista.slice(0, 6);
  return {
    viajesMes: delMes.reduce((s, r) => s + r.viajes, 0),
    montoMes: delMes.reduce((s, r) => s + r.monto, 0),
    promedio: ultimas.length ? ultimas.reduce((s, r) => s + r.monto, 0) / ultimas.length : null,
    ultimas: [...ultimas].reverse(),
  };
};

const FORM_VACIO = {
  nombre: "",
  dni: "",
  celular: "",
  cargo: "chofer",
  salario: "",
  herramientas: [],
};

/* ---------- Herramientas del chofer (entregadas / por devolver) ---------- */

function HerramientasChofer({ items, bloqueado, onAdd, onToggle, onRemove }) {
  const [texto, setTexto] = useState("");
  const pendientes = items.filter((h) => !h.devuelta).length;

  const enviar = () => {
    const v = texto.trim();
    if (!v) return;
    onAdd(v);
    setTexto("");
  };

  return (
    <div className="tr-tools">
      <div className="tr-tools-head">
        <strong>Herramientas entregadas</strong>
        {pendientes > 0 ? (
          <span className="tr-tools-badge is-pendiente">
            {pendientes} por devolver
          </span>
        ) : (
          items.length > 0 && <span className="tr-tools-badge is-ok">Todo devuelto</span>
        )}
      </div>

      {items.length === 0 && <p className="tr-tools-empty">No se le entregó nada.</p>}

      <ul className="tr-tools-list">
        {items.map((h) => (
          <li key={h.id} className={h.devuelta ? "is-devuelta" : ""}>
            <span className="tr-tool-name">{h.nombre}</span>
            <small>
              {h.devuelta && h.fechaDevolucion
                ? `Devuelta el ${fechaCorta(h.fechaDevolucion)}`
                : `Entregada el ${fechaCorta(h.fecha)}`}
            </small>
            <button
              type="button"
              className="tr-tool-btn"
              onClick={() => onToggle(h)}
              disabled={bloqueado}
            >
              {h.devuelta ? "Deshacer" : "Marcar devuelta"}
            </button>
            <button
              type="button"
              className="tr-tool-x"
              onClick={() => onRemove(h)}
              disabled={bloqueado}
              aria-label={`Quitar ${h.nombre}`}
              title="Quitar"
            >
              ×
            </button>
          </li>
        ))}
      </ul>

      <div className="tr-tools-add">
        <input
          type="text"
          placeholder="Ej. Gata, desarmador"
          value={texto}
          disabled={bloqueado}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              enviar();
            }
          }}
        />
        <button type="button" onClick={enviar} disabled={bloqueado}>
          Entregar
        </button>
      </div>
    </div>
  );
}

/* ---------- Editar trabajador ---------- */

function ModalEditar({ trabajador, todos, onCerrar, onGuardar }) {
  const chofer = trabajador.cargo === "chofer";
  const [nombre, setNombre] = useState(trabajador.nombre || "");
  const [dni, setDni] = useState(trabajador.dni || "");
  const [celular, setCelular] = useState(trabajador.celular || "");
  const [salario, setSalario] = useState(
    trabajador.salario != null ? String(trabajador.salario) : ""
  );
  const [errores, setErrores] = useState({});

  useEffect(() => {
    const tecla = (e) => e.key === "Escape" && onCerrar();
    document.addEventListener("keydown", tecla);
    const previo = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", tecla);
      document.body.style.overflow = previo;
    };
  }, [onCerrar]);

  const limpiar = (campo) => setErrores((e) => ({ ...e, [campo]: "" }));

  const enviar = (ev) => {
    ev.preventDefault();

    const e = {};
    if (nombre.trim().length < 3) e.nombre = "Escribe el nombre completo";
    if (dni.length !== 8) e.dni = "El DNI tiene 8 dígitos";
    else if (todos.some((t) => t.id !== trabajador.id && t.dni === dni))
      e.dni = "Este DNI ya está registrado";
    if (celular.length !== 9) e.celular = "El celular tiene 9 dígitos";
    if (!chofer && (!salario || Number(salario) <= 0))
      e.salario = "Ingresa un salario válido";

    setErrores(e);
    if (Object.keys(e).length) return;

    onGuardar({
      nombre: nombre.trim(),
      dni,
      celular,
      salario: chofer ? null : Number(salario),
    });
    onCerrar();
  };

  return (
    <div className="tr-overlay" onMouseDown={(e) => e.target === e.currentTarget && onCerrar()}>
      <form className="tr-modal" onSubmit={enviar} noValidate role="dialog" aria-modal="true">
        <header className="tr-modal-head">
          <div>
            <h2>Editar trabajador</h2>
            <p>{chofer ? "Chofer" : "Trabajador con sueldo fijo"}</p>
          </div>
          <button type="button" className="tr-modal-x" onClick={onCerrar} aria-label="Cerrar">
            ×
          </button>
        </header>

        <div className="tr-modal-body">
          <div className={`tr-field ${errores.nombre ? "has-error" : ""}`}>
            <label htmlFor="e-nombre">Nombre completo</label>
            <input
              id="e-nombre"
              type="text"
              value={nombre}
              onChange={(e) => {
                setNombre(e.target.value);
                limpiar("nombre");
              }}
              autoFocus
            />
            {errores.nombre && <span className="tr-error">{errores.nombre}</span>}
          </div>

          <div className="tr-row">
            <div className={`tr-field ${errores.dni ? "has-error" : ""}`}>
              <label htmlFor="e-dni">DNI</label>
              <input
                id="e-dni"
                type="text"
                inputMode="numeric"
                value={dni}
                onChange={(e) => {
                  setDni(e.target.value.replace(/\D/g, "").slice(0, 8));
                  limpiar("dni");
                }}
              />
              {errores.dni && <span className="tr-error">{errores.dni}</span>}
            </div>

            <div className={`tr-field ${errores.celular ? "has-error" : ""}`}>
              <label htmlFor="e-celular">Celular</label>
              <input
                id="e-celular"
                type="text"
                inputMode="numeric"
                value={celular}
                onChange={(e) => {
                  setCelular(e.target.value.replace(/\D/g, "").slice(0, 9));
                  limpiar("celular");
                }}
              />
              {errores.celular && <span className="tr-error">{errores.celular}</span>}
            </div>
          </div>

          {!chofer && (
            <div className={`tr-field ${errores.salario ? "has-error" : ""}`}>
              <label htmlFor="e-salario">Salario mensual</label>
              <div className="tr-money">
                <span>S/</span>
                <input
                  id="e-salario"
                  type="number"
                  min="0"
                  step="0.01"
                  value={salario}
                  onChange={(e) => {
                    setSalario(e.target.value);
                    limpiar("salario");
                  }}
                />
              </div>
              {errores.salario && <span className="tr-error">{errores.salario}</span>}
            </div>
          )}
        </div>

        <footer className="tr-modal-foot">
          <button type="button" className="tr-btn-ghost" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="submit" className="tr-submit tr-submit-inline">
            Guardar cambios
          </button>
        </footer>
      </form>
    </div>
  );
}

/* ---------- Registro de quincena ---------- */

function ModalQuincena({ trabajador, registros, onCerrar, onGuardar, onQuitar }) {
  const hoy = periodoDe();
  const [mes, setMes] = useState(`${hoy.anio}-${String(hoy.mes).padStart(2, "0")}`);
  const [q, setQ] = useState(hoy.q);
  const [viajes, setViajes] = useState("");
  const [monto, setMonto] = useState("");
  const [error, setError] = useState("");

  const [anio, mesNum] = mes ? mes.split("-").map(Number) : [0, 0];
  const clave = mes ? claveP({ anio, mes: mesNum, q }) : "";
  const existente = registros.find((r) => r.clave === clave);

  // Si esa quincena ya está registrada, se cargan sus valores para corregirla
  useEffect(() => {
    setViajes(existente ? String(existente.viajes) : "");
    setMonto(existente ? String(existente.monto) : "");
    setError("");
  }, [clave, existente?.viajes, existente?.monto]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const tecla = (e) => e.key === "Escape" && onCerrar();
    document.addEventListener("keydown", tecla);
    const previo = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", tecla);
      document.body.style.overflow = previo;
    };
  }, [onCerrar]);

  const enviar = (e) => {
    e.preventDefault();
    if (!mes) return setError("Elige el mes");

    const v = viajes === "" ? NaN : Number(viajes);
    const m = monto === "" ? NaN : Number(monto);
    if (!Number.isInteger(v) || v < 0) return setError("Los viajes deben ser 0 o más");
    if (!Number.isFinite(m) || m < 0) return setError("El monto debe ser 0 o más");

    onGuardar({ anio, mes: mesNum, q, clave, viajes: v, monto: m });
    onCerrar();
  };

  const noTrabajo = () => {
    setViajes("0");
    setMonto("0");
    setError("");
  };

  const irA = (r) => {
    setMes(`${r.anio}-${String(r.mes).padStart(2, "0")}`);
    setQ(r.q);
  };

  return (
    <div className="tr-overlay" onMouseDown={(e) => e.target === e.currentTarget && onCerrar()}>
      <form className="tr-modal" onSubmit={enviar} noValidate role="dialog" aria-modal="true">
        <header className="tr-modal-head">
          <div>
            <h2>Registrar quincena</h2>
            <p>{trabajador.nombre}</p>
          </div>
          <button type="button" className="tr-modal-x" onClick={onCerrar} aria-label="Cerrar">
            ×
          </button>
        </header>

        <div className="tr-modal-body">
          <div className="tr-row">
            <div className="tr-field">
              <label htmlFor="q-mes">Mes</label>
              <input id="q-mes" type="month" value={mes} onChange={(e) => setMes(e.target.value)} />
            </div>

            <div className="tr-field">
              <label>Quincena</label>
              <div className="tr-seg" role="group" aria-label="Quincena">
                <button type="button" className={q === 1 ? "is-active" : ""} onClick={() => setQ(1)}>
                  1ra · 1 al 15
                </button>
                <button type="button" className={q === 2 ? "is-active" : ""} onClick={() => setQ(2)}>
                  2da · 16 al fin
                </button>
              </div>
            </div>
          </div>

          {existente && (
            <p className="tr-modal-note">Esta quincena ya estaba registrada. Al guardar se corrige.</p>
          )}

          <div className="tr-row">
            <div className="tr-field">
              <label htmlFor="q-viajes">Viajes hechos</label>
              <input
                id="q-viajes"
                type="text"
                inputMode="numeric"
                placeholder="0"
                value={viajes}
                onChange={(e) => {
                  setViajes(e.target.value.replace(/\D/g, "").slice(0, 3));
                  setError("");
                }}
              />
            </div>

            <div className="tr-field">
              <label htmlFor="q-monto">Total ganado</label>
              <div className="tr-money">
                <span>S/</span>
                <input
                  id="q-monto"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  value={monto}
                  onChange={(e) => {
                    setMonto(e.target.value);
                    setError("");
                  }}
                />
              </div>
            </div>
          </div>

          <button type="button" className="tr-link" onClick={noTrabajo}>
            No trabajó esta quincena (0 viajes, S/ 0.00)
          </button>

          {error && <p className="tr-error">{error}</p>}

          {registros.length > 0 && (
            <div className="tr-hist">
              <strong>Quincenas registradas</strong>
              <ul>
                {registros.map((r) => (
                  <li key={r.id} className={r.clave === clave ? "is-current" : ""}>
                    <button type="button" className="tr-hist-pick" onClick={() => irA(r)}>
                      <span>{etiquetaP(r)}</span>
                      <small>
                        {r.viajes} {r.viajes === 1 ? "viaje" : "viajes"}
                      </small>
                      <b>{dinero(r.monto)}</b>
                    </button>
                    <button
                      type="button"
                      className="tr-tool-x"
                      onClick={() => onQuitar(r)}
                      aria-label={`Quitar ${etiquetaP(r)}`}
                      title="Quitar"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <footer className="tr-modal-foot">
          <button type="button" className="tr-btn-ghost" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="submit" className="tr-submit tr-submit-inline">
            {existente ? "Guardar cambios" : "Guardar quincena"}
          </button>
        </footer>
      </form>
    </div>
  );
}

/* ---------- Pantalla principal ---------- */

function Trabajadores() {
  const navigate = useNavigate();
  const [trabajadores, setTrabajadores] = useState([]);
  const [quincenas, setQuincenas] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [form, setForm] = useState(FORM_VACIO);
  const [errores, setErrores] = useState({});
  const [busqueda, setBusqueda] = useState("");
  const [filtroCargo, setFiltroCargo] = useState("todos");
  const [textoHerr, setTextoHerr] = useState("");
  const [modalId, setModalId] = useState(null);
  const [editId, setEditId] = useState(null);

  const esChofer = form.cargo === "chofer";

  // Trabajadores y quincenas en tiempo real
  useLayoutEffect(() => {
    let stops = [];

    const stopAuth = onAuthStateChanged(auth, (user) => {
      stops.forEach((s) => s());
      stops = [];

      if (!user) {
        setCargando(false);
        return;
      }

      stops.push(
        escuchar(
          query(collection(db, COL_TRABAJADORES), orderBy("creado", "desc")),
          { includeMetadataChanges: true },
          (snap) => {
            setTrabajadores(
              snap.docs.map((d) => ({
                id: d.id,
                ...d.data({ serverTimestamps: "estimate" }),
                pendiente: d.metadata.hasPendingWrites,
              }))
            );
            setCargando(false);
          },
          (err) => {
            console.log(err);
            setCargando(false);
          }
        )
      );

      stops.push(
        escuchar(
          collection(db, COL_QUINCENAS),
          (snap) =>
            setQuincenas(
              snap.docs.map((d) => ({ id: d.id, ...d.data() }))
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

  // Quincenas agrupadas por chofer, de la más reciente a la más antigua
  const porChofer = useMemo(() => {
    const mapa = new Map();
    quincenas.forEach((r) => {
      if (!mapa.has(r.trabajadorId)) mapa.set(r.trabajadorId, []);
      mapa.get(r.trabajadorId).push(r);
    });
    mapa.forEach((lista) => lista.sort((a, b) => ordenP(b) - ordenP(a)));
    return mapa;
  }, [quincenas]);

  const cambiar = (campo, valor) => {
    setForm((f) => ({ ...f, [campo]: valor }));
    setErrores((e) => ({ ...e, [campo]: "" }));
  };

  const soloNumeros = (campo, max) => (e) =>
    cambiar(campo, e.target.value.replace(/\D/g, "").slice(0, max));

  const agregarAlForm = () => {
    const v = textoHerr.trim();
    if (!v) return;
    if (!form.herramientas.some((h) => h.toLowerCase() === v.toLowerCase()))
      cambiar("herramientas", [...form.herramientas, v]);
    setTextoHerr("");
  };

  const validar = () => {
    const e = {};
    if (form.nombre.trim().length < 3) e.nombre = "Escribe el nombre completo";
    if (form.dni.length !== 8) e.dni = "El DNI tiene 8 dígitos";
    else if (trabajadores.some((t) => t.dni === form.dni)) e.dni = "Este DNI ya está registrado";
    if (form.celular.length !== 9) e.celular = "El celular tiene 9 dígitos";

    if (!esChofer && (!form.salario || Number(form.salario) <= 0))
      e.salario = "Ingresa un salario válido";

    setErrores(e);
    return Object.keys(e).length === 0;
  };

  const guardar = (ev) => {
    ev.preventDefault();

    if (!auth.currentUser) {
      alert("Inicia sesión para agregar trabajadores.");
      return;
    }
    if (!validar()) return;

    const formPrevio = form;
    const datos = {
      nombre: form.nombre.trim(),
      dni: form.dni,
      celular: form.celular,
      cargo: form.cargo,
      salario: esChofer ? null : Number(form.salario),
      herramientas: esChofer ? form.herramientas.map(nuevaHerramienta) : [],
      creado: serverTimestamp(),
    };

    setForm({ ...FORM_VACIO, cargo: form.cargo });
    setTextoHerr("");

    addDoc(collection(db, COL_TRABAJADORES), datos).catch((err) => {
      // si falla, se devuelve lo que se había escrito
      setForm(formPrevio);
      alertar(err);
    });
  };

  const editarTrabajador = (t, datos) =>
    updateDoc(doc(db, COL_TRABAJADORES, t.id), datos).catch(alertar);

  const eliminar = (t) => {
    const sinDevolver = (t.herramientas || []).filter((h) => !h.devuelta);
    const aviso = sinDevolver.length
      ? `\n\nOjo: aún no devolvió ${sinDevolver.map((h) => h.nombre).join(", ")}.`
      : "";
    if (!window.confirm(`¿Eliminar a ${t.nombre}? También se borran sus quincenas.${aviso}`)) return;

    const batch = writeBatch(db);
    batch.delete(doc(db, COL_TRABAJADORES, t.id));
    (porChofer.get(t.id) || []).forEach((r) => batch.delete(doc(db, COL_QUINCENAS, r.id)));
    batch.commit().catch(alertar);
  };

  /* Herramientas desde la tarjeta */
  const guardarHerramientas = (t, lista) =>
    updateDoc(doc(db, COL_TRABAJADORES, t.id), { herramientas: lista }).catch(alertar);

  const entregar = (t, nombre) => {
    const actuales = t.herramientas || [];
    if (actuales.some((h) => !h.devuelta && h.nombre.toLowerCase() === nombre.toLowerCase()))
      return;
    guardarHerramientas(t, [...actuales, nuevaHerramienta(nombre)]);
  };

  const alternarDevuelta = (t, h) =>
    guardarHerramientas(
      t,
      (t.herramientas || []).map((x) =>
        x.id === h.id
          ? {
              ...x,
              devuelta: !x.devuelta,
              fechaDevolucion: x.devuelta ? null : aTexto(new Date()),
            }
          : x
      )
    );

  const quitarHerramienta = (t, h) =>
    guardarHerramientas(
      t,
      (t.herramientas || []).filter((x) => x.id !== h.id)
    );

  /* Quincenas */
  const guardarQuincena = (t, r) =>
    setDoc(doc(db, COL_QUINCENAS, `${t.id}_${r.clave}`), {
      trabajadorId: t.id,
      ...r,
      actualizado: serverTimestamp(),
    }).catch(alertar);

  const quitarQuincena = (r) => {
    if (!window.confirm(`¿Quitar la ${etiquetaP(r)}?`)) return;
    deleteDoc(doc(db, COL_QUINCENAS, r.id)).catch(alertar);
  };

  const filtrados = useMemo(() => {
    const b = busqueda.trim().toLowerCase();
    return trabajadores.filter((t) => {
      if (filtroCargo !== "todos" && (t.cargo || "otro") !== filtroCargo) return false;
      if (!b) return true;
      return t.nombre.toLowerCase().includes(b) || t.dni.includes(b);
    });
  }, [trabajadores, busqueda, filtroCargo]);

  const totalChoferes = trabajadores.filter((t) => t.cargo === "chofer").length;

  const hoy = new Date().toLocaleDateString("es-PE", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const trabajadorModal = trabajadores.find((t) => t.id === modalId);
  const trabajadorEditar = trabajadores.find((t) => t.id === editId);

  return (
    <div className="tr-page">
      <header className="tr-header">
        <div>
          <button type="button" className="tr-back" onClick={() => navigate("/dashboard")}>
            ← Volver al panel
          </button>
          <h1>Trabajadores</h1>
          <p>{hoy}</p>
        </div>
        <div className="tr-total">
          <strong>{trabajadores.length}</strong>
          <span>{trabajadores.length === 1 ? "registrado" : "registrados"}</span>
        </div>
      </header>

      <div className="tr-layout">
        {/* ---------- Formulario ---------- */}
        <form className="tr-form" onSubmit={guardar} noValidate>
          <h2>Nuevo trabajador</h2>

          <div className="tr-field">
            <label>Tipo</label>
            <div className="tr-seg tr-seg-block" role="radiogroup" aria-label="Tipo de trabajador">
              {CARGOS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  role="radio"
                  aria-checked={form.cargo === c.value}
                  className={form.cargo === c.value ? "is-active" : ""}
                  onClick={() => cambiar("cargo", c.value)}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <small className="tr-help">{CARGOS.find((c) => c.value === form.cargo).desc}</small>
          </div>

          <div className={`tr-field ${errores.nombre ? "has-error" : ""}`}>
            <label htmlFor="nombre">Nombre completo</label>
            <input
              id="nombre"
              type="text"
              placeholder="Ej. María Quispe Rojas"
              value={form.nombre}
              onChange={(e) => cambiar("nombre", e.target.value)}
            />
            {errores.nombre && <span className="tr-error">{errores.nombre}</span>}
          </div>

          <div className="tr-row">
            <div className={`tr-field ${errores.dni ? "has-error" : ""}`}>
              <label htmlFor="dni">DNI</label>
              <input
                id="dni"
                type="text"
                inputMode="numeric"
                placeholder="8 dígitos"
                value={form.dni}
                onChange={soloNumeros("dni", 8)}
              />
              {errores.dni && <span className="tr-error">{errores.dni}</span>}
            </div>

            <div className={`tr-field ${errores.celular ? "has-error" : ""}`}>
              <label htmlFor="celular">Celular</label>
              <input
                id="celular"
                type="text"
                inputMode="numeric"
                placeholder="9 dígitos"
                value={form.celular}
                onChange={soloNumeros("celular", 9)}
              />
              {errores.celular && <span className="tr-error">{errores.celular}</span>}
            </div>
          </div>

          {!esChofer && (
            <div className={`tr-field ${errores.salario ? "has-error" : ""}`}>
              <label htmlFor="salario">Salario mensual</label>
              <div className="tr-money">
                <span>S/</span>
                <input
                  id="salario"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  value={form.salario}
                  onChange={(e) => cambiar("salario", e.target.value)}
                />
              </div>
              {errores.salario && <span className="tr-error">{errores.salario}</span>}
            </div>
          )}

          {esChofer && (
            <div className="tr-field">
              <label htmlFor="herr">Herramientas que se le entregan</label>
              {form.herramientas.length > 0 && (
                <div className="tr-chips">
                  {form.herramientas.map((h) => (
                    <span className="tr-chip" key={h}>
                      {h}
                      <button
                        type="button"
                        onClick={() =>
                          cambiar(
                            "herramientas",
                            form.herramientas.filter((x) => x !== h)
                          )
                        }
                        aria-label={`Quitar ${h}`}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div className="tr-tools-add">
                <input
                  id="herr"
                  type="text"
                  placeholder="Ej. Gata, desarmador"
                  value={textoHerr}
                  onChange={(e) => setTextoHerr(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      agregarAlForm();
                    }
                  }}
                />
                <button type="button" onClick={agregarAlForm}>
                  Agregar
                </button>
              </div>
            </div>
          )}

          <button className="tr-submit" type="submit">
            Agregar trabajador
          </button>
          <p className="tr-hint">
            {esChofer
              ? "Los choferes no tienen sueldo fijo. Registra sus viajes y lo ganado cada quincena desde su tarjeta."
              : "Los días trabajados se cuentan desde que lo agregas."}
          </p>
        </form>

        {/* ---------- Lista ---------- */}
        <section className="tr-list-wrap">
          <div className="tr-search">
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none">
              <circle cx="9" cy="9" r="5.5" stroke="currentColor" strokeWidth="1.7" />
              <path d="M13.5 13.5L17 17" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
            <input
              type="text"
              placeholder="Buscar por nombre o DNI"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
            />
          </div>

          <div className="tr-filters tr-seg" role="group" aria-label="Filtrar por tipo">
            {[
              { id: "todos", label: `Todos (${trabajadores.length})` },
              { id: "chofer", label: `Choferes (${totalChoferes})` },
              { id: "otro", label: `Otros (${trabajadores.length - totalChoferes})` },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filtroCargo === f.id}
                className={filtroCargo === f.id ? "is-active" : ""}
                onClick={() => setFiltroCargo(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>

          {cargando ? (
            <p className="tr-empty">Cargando trabajadores…</p>
          ) : filtrados.length === 0 ? (
            <p className="tr-empty">
              {trabajadores.length === 0
                ? "Aún no hay trabajadores. Agrega el primero desde el formulario."
                : "No hay resultados para tu búsqueda."}
            </p>
          ) : (
            <ul className="tr-list">
              {filtrados.map((t) => {
                const chofer = t.cargo === "chofer";
                // creado es null un instante mientras el servidor confirma la fecha
                const ingreso = t.creado?.toDate ? t.creado.toDate() : new Date();
                const dias = Math.max(0, diasEntre(ingreso, new Date()));

                const registros = porChofer.get(t.id) || [];
                const r = chofer ? resumenChofer(registros) : null;
                const maxMonto = r ? Math.max(...r.ultimas.map((x) => x.monto), 0) : 0;

                return (
                  <li
                    key={t.id}
                    className={`tr-card ${chofer ? "tr-card--chofer" : ""} ${
                      t.pendiente ? "is-pending" : ""
                    }`}
                  >
                    <div className="tr-avatar">{iniciales(t.nombre)}</div>

                    <div className="tr-info">
                      <div className="tr-name">
                        <h3>{t.nombre}</h3>
                        <span className={`tr-badge ${chofer ? "tr-badge-chofer" : "tr-badge-trabajador"}`}>
                          {chofer ? "Chofer" : "Trabajador"}
                        </span>
                      </div>
                      <p className="tr-meta tr-meta-split">
                        <span>DNI {t.dni}</span>
                        <span>Cel. {t.celular}</span>
                      </p>
                      <p className="tr-meta">
                        {chofer ? "Paga por viajes, cada quincena" : `${dinero(t.salario)} al mes`}
                      </p>
                    </div>

                    {t.pendiente ? (
                      <div className="tr-days tr-days-pending">
                        <span className="tr-spinner" />
                        <span>Agregando…</span>
                      </div>
                    ) : chofer ? (
                      <div className="tr-days">
                        <strong>{r.viajesMes}</strong>
                        <span>{r.viajesMes === 1 ? "viaje este mes" : "viajes este mes"}</span>
                      </div>
                    ) : (
                      <div className="tr-days">
                        <strong>{dias}</strong>
                        <span>{dias === 1 ? "día trabajado" : "días trabajados"}</span>
                      </div>
                    )}

                    <div className="tr-actions">
                      <button
                        type="button"
                        className="tr-edit"
                        onClick={() => setEditId(t.id)}
                        disabled={t.pendiente}
                        aria-label={`Editar a ${t.nombre}`}
                        title="Editar"
                      >
                        <svg width="16" height="16" viewBox="0 0 20 20" fill="none">
                          <path
                            d="M12.5 4.5l3 3M4 16l.7-3.2L13.5 4a1.4 1.4 0 012 0l.5.5a1.4 1.4 0 010 2l-8.8 8.8L4 16z"
                            stroke="currentColor"
                            strokeWidth="1.6"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>

                      <button
                        type="button"
                        className="tr-delete"
                        onClick={() => eliminar(t)}
                        disabled={t.pendiente}
                        aria-label={`Eliminar a ${t.nombre}`}
                        title="Eliminar"
                      >
                        <svg width="16" height="16" viewBox="0 0 20 20" fill="none">
                          <path
                            d="M5 6h10M8 6V4h4v2M6.5 6l.6 10h5.8l.6-10"
                            stroke="currentColor"
                            strokeWidth="1.6"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>
                    </div>

                    {chofer && !t.pendiente && (
                      <div className="tr-extra">
                        <div className="tr-quin">
                          <div className="tr-quin-head">
                            <strong>Quincenas</strong>
                            <button type="button" className="tr-link" onClick={() => setModalId(t.id)}>
                              Registrar quincena
                            </button>
                          </div>

                          {r.ultimas.length === 0 ? (
                            <p className="tr-quin-empty">Aún no hay quincenas registradas.</p>
                          ) : (
                            <>
                              <div className="tr-bars">
                                {r.ultimas.map((x) => (
                                  <div
                                    className="tr-bar"
                                    key={x.id}
                                    title={`${etiquetaP(x)}: ${dinero(x.monto)} en ${x.viajes} viajes`}
                                  >
                                    <b>{x.monto > 0 ? Math.round(x.monto) : "0"}</b>
                                    <span
                                      style={{
                                        height: `${
                                          maxMonto > 0 ? Math.max(6, (x.monto / maxMonto) * 100) : 6
                                        }%`,
                                      }}
                                    />
                                    <small>
                                      {x.q === 1 ? "1ra" : "2da"} {MESES[x.mes - 1]}
                                    </small>
                                  </div>
                                ))}
                              </div>
                              <dl className="tr-quin-stats">
                                <div>
                                  <dt>Este mes</dt>
                                  <dd>{dinero(r.montoMes)}</dd>
                                </div>
                                <div>
                                  <dt>Promedio por quincena</dt>
                                  <dd>{dinero(r.promedio)}</dd>
                                </div>
                              </dl>
                            </>
                          )}
                        </div>

                        <HerramientasChofer
                          items={t.herramientas || []}
                          onAdd={(n) => entregar(t, n)}
                          onToggle={(h) => alternarDevuelta(t, h)}
                          onRemove={(h) => quitarHerramienta(t, h)}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {trabajadorModal && (
        <ModalQuincena
          trabajador={trabajadorModal}
          registros={porChofer.get(trabajadorModal.id) || []}
          onCerrar={() => setModalId(null)}
          onGuardar={(reg) => guardarQuincena(trabajadorModal, reg)}
          onQuitar={quitarQuincena}
        />
      )}

      {trabajadorEditar && (
        <ModalEditar
          trabajador={trabajadorEditar}
          todos={trabajadores}
          onCerrar={() => setEditId(null)}
          onGuardar={(datos) => editarTrabajador(trabajadorEditar, datos)}
        />
      )}
    </div>
  );
}

export default Trabajadores;