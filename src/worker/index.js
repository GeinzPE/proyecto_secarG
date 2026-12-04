const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "x-api-key, content-type",
  "Access-Control-Max-Age": "86400",
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "content-type": "application/json" },
  });

const EXT = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/avif": "avif" };
const MAX = 10 * 1024 * 1024;

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    // Ver foto: pública (las etiquetas <img> no pueden enviar la clave)
    if (request.method === "GET" && pathname.startsWith("/img/")) {
      const key = decodeURIComponent(pathname.slice(5));
      const obj = await env.BUCKET.get(key);
      if (!obj) return new Response("No encontrada", { status: 404, headers: CORS });
      const headers = new Headers(CORS);
      obj.writeHttpMetadata(headers);
      headers.set("etag", obj.httpEtag);
      headers.set("cache-control", "public, max-age=31536000, immutable");
      return new Response(obj.body, { headers });
    }

    // Subir y borrar exigen la clave
    if (!env.API_KEY || request.headers.get("x-api-key") !== env.API_KEY) {
      return json({ error: "No autorizado" }, 401);
    }

    if (request.method === "POST" && pathname === "/subir") {
      let form;
      try {
        form = await request.formData();
      } catch {
        return json({ error: "Formulario inválido" }, 400);
      }
      const file = form.get("file");
      if (!file || typeof file === "string") return json({ error: "Falta el archivo" }, 400);
      const ext = EXT[file.type];
      if (!ext) return json({ error: "Tipo de imagen no permitido" }, 415);
      if (file.size > MAX) return json({ error: "La imagen es muy pesada" }, 413);
      const key = `productos/${crypto.randomUUID()}.${ext}`;
      await env.BUCKET.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } });
      return json({ key });
    }

    if (request.method === "DELETE" && pathname.startsWith("/img/")) {
      const key = decodeURIComponent(pathname.slice(5));
      if (!key.startsWith("productos/")) return json({ error: "Clave inválida" }, 400);
      await env.BUCKET.delete(key);
      return json({ ok: true });
    }

    return json({ error: "No encontrado" }, 404);
  },
};