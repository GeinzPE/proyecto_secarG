// Escuchas de Firestore compartidas entre pantallas.
// Al salir de una pantalla la escucha sigue viva unos minutos: al volver, los
// datos aparecen al instante (sin "cargando") y siguen actualizándose en vivo.
import { onSnapshot, queryEqual, refEqual } from "firebase/firestore";

const ESPERA = 5 * 60 * 1000; // cuánto sigue viva una escucha que nadie usa
const activas = [];

const mismaFuente = (a, b) => {
  if ((a.type === "document") !== (b.type === "document")) return false;
  return a.type === "document" ? refEqual(a, b) : queryEqual(a, b);
};

const quitar = (e) => {
  clearTimeout(e.reloj);
  e.parar?.();
  const i = activas.indexOf(e);
  if (i >= 0) activas.splice(i, 1);
};

// Quien llega tarde recibe la lista completa, no solo el último cambio
const completa = (snap) =>
  snap.docs
    ? {
        docs: snap.docs,
        size: snap.size,
        empty: snap.empty,
        metadata: snap.metadata,
        forEach: (f) => snap.docs.forEach(f),
        docChanges: () =>
          snap.docs.map((doc, i) => ({ type: "added", doc, oldIndex: -1, newIndex: i })),
      }
    : snap;

// Se usa igual que onSnapshot: escuchar(fuente, [opciones], alCambiar, alFallar)
export function escuchar(fuente, ...resto) {
  const opciones = typeof resto[0] === "function" ? {} : resto.shift();
  const [alCambiar, alFallar] = resto;
  const meta = !!opciones.includeMetadataChanges;
  const oyente = { alCambiar, alFallar };

  let e = activas.find((x) => x.meta === meta && mismaFuente(x.fuente, fuente));
  if (e) {
    clearTimeout(e.reloj);
    e.oyentes.add(oyente);
    if (e.snap) alCambiar(completa(e.snap));
  } else {
    e = { fuente, meta, oyentes: new Set([oyente]), snap: null, reloj: null, parar: null };
    activas.push(e);
    const esta = e;
    e.parar = onSnapshot(
      fuente,
      { includeMetadataChanges: meta },
      (snap) => {
        esta.snap = snap;
        [...esta.oyentes].forEach((o) => o.alCambiar(snap));
      },
      (err) => {
        // Una escucha con error ya no sirve: la próxima pantalla abre otra
        const avisar = [...esta.oyentes];
        quitar(esta);
        avisar.forEach((o) => o.alFallar?.(err));
      }
    );
  }

  const mia = e;
  return () => {
    if (!mia.oyentes.delete(oyente) || mia.oyentes.size) return;
    mia.reloj = setTimeout(() => quitar(mia), ESPERA);
  };
}

// Al cerrar sesión no debe quedar nada del usuario anterior
const limpiezas = new Set();
export const alCerrarSesion = (f) => limpiezas.add(f);
export function olvidarTodo() {
  [...activas].forEach(quitar);
  limpiezas.forEach((f) => f());
}
