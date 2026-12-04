// Imágenes de productos en Cloudflare R2 (bucket "productos").
// El bucket es privado: se sube y se lee a través del Worker (ver worker/index.js).
// .env:
//   VITE_R2_URL=https://productos-r2.TU-SUBDOMINIO.workers.dev
//   VITE_R2_KEY=la-misma-clave-que-pusiste-en-el-Worker

const BASE = import.meta.env.VITE_R2_URL;
const KEY = import.meta.env.VITE_R2_KEY;

export const urlImagen = (clave) => (clave ? `${BASE}/img/${clave}` : "");

// Reduce la foto a máx. 1100 px y la pasa a WebP (pesa ~10 veces menos)
export async function comprimir(archivo, max = 1100) {
  const bmp = await createImageBitmap(archivo);
  const escala = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * escala);
  canvas.height = Math.round(bmp.height * escala);
  canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, fail) =>
    canvas.toBlob((b) => (b ? ok(b) : fail(new Error("No se pudo procesar la imagen"))), "image/webp", 0.82)
  );
}

export async function subirImagen(archivo) {
  if (!BASE || !KEY) throw new Error("Falta VITE_R2_URL o VITE_R2_KEY en el .env (reinicia npm run dev)");
  const blob = await comprimir(archivo);
  const fd = new FormData();
  fd.append("file", blob, "producto.webp");
  const r = await fetch(`${BASE}/subir`, { method: "POST", headers: { "x-api-key": KEY }, body: fd });
  const tipo = r.headers.get("content-type") || "";
  if (!r.ok || !tipo.includes("application/json")) {
    throw new Error(`El Worker respondió ${r.status} (${tipo || "sin tipo"})`);
  }
  return (await r.json()).key;
}
export async function borrarImagen(clave) {
  if (!clave) return;
  try {
    await fetch(`${BASE}/img/${clave}`, { method: "DELETE", headers: { "x-api-key": KEY } });
  } catch (e) {
    console.log("[r2] borrarImagen", e);
  }
}