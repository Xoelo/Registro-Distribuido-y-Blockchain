export const GATEWAY = process.env.REACT_APP_IPFS_GATEWAY || "http://127.0.0.1:8080/ipfs/";
const API = "http://127.0.0.1:5001/api/v0/";

// El gateway permite leer sin depender de los permisos CORS de la API de Kubo.
export async function leerContenidoJson(cid, validar) {
  if (!cid) throw new Error("Falta el CID para leer el contenido de IPFS.");

  const rutas = [
    [GATEWAY + encodeURIComponent(cid), "GET"],
    [API + "cat?arg=" + encodeURIComponent(cid), "POST"],
  ];
  let ultimoError;

  for (const [url, method] of rutas) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, { method, signal: controller.signal });
      if (!response.ok) throw new Error(`Error HTTP: ${response.status}`);
      const datos = await response.json();
      validar?.(datos);
      return datos;
    } catch (e) {
      ultimoError = e.name === "AbortError"
        ? new Error("El nodo IPFS ha tardado demasiado en responder.") : e;
    } finally {
      clearTimeout(timeout);
    }
  }

  throw ultimoError;
}

export function leerJson(cid) {
  return leerContenidoJson(cid, (meta) => {
    if (!meta || typeof meta.titulo !== "string" ||
        typeof meta.descripcion !== "string" ||
        (meta.imagen !== undefined && typeof meta.imagen !== "string")) {
      throw new Error("El CID no contiene metadatos válidos de una campaña.");
    }
  });
}
