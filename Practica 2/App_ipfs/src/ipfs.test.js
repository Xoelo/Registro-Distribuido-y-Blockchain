import { GATEWAY, leerJson } from "./ipfs";

const meta = { titulo: "Campaña de prueba", descripcion: "Financiación", imagen: "cid-imagen" };
const originalFetch = global.fetch;

beforeEach(() => { global.fetch = jest.fn(); });
afterEach(() => { global.fetch = originalFetch; jest.useRealTimers(); });

test("lee el JSON del gateway local", async () => {
  fetch.mockResolvedValue({ ok: true, json: async () => meta });
  await expect(leerJson("cid-prueba")).resolves.toEqual(meta);
  expect(fetch).toHaveBeenCalledWith(GATEWAY + "cid-prueba", expect.objectContaining({ method: "GET" }));
});

test("recurre a cat por POST si falla el gateway", async () => {
  fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce({ ok: true, json: async () => meta });
  await expect(leerJson("cid-prueba")).resolves.toEqual(meta);
  expect(fetch).toHaveBeenLastCalledWith("http://127.0.0.1:5001/api/v0/cat?arg=cid-prueba",
    expect.objectContaining({ method: "POST" }));
});

test("rechaza un JSON que no contiene metadatos de campaña", async () => {
  fetch.mockResolvedValue({ ok: true, json: async () => ({ titulo: { texto: "Inválido" } }) });
  await expect(leerJson("cid-prueba")).rejects.toThrow("metadatos válidos");
});

test("propaga el fallo cuando ninguna ruta responde correctamente", async () => {
  fetch.mockResolvedValue({ ok: false, status: 504 });
  await expect(leerJson("cid-prueba")).rejects.toThrow("Error HTTP: 504");
});

test("no descarta metadatos que tardan más de cinco segundos", async () => {
  jest.useFakeTimers();
  fetch.mockImplementation((url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    setTimeout(() => resolve({ ok: true, json: async () => meta }), 6000);
  }));
  const resultado = leerJson("cid-lento");
  jest.advanceTimersByTime(6000);
  await expect(resultado).resolves.toEqual(meta);
});

test("limita el tiempo de espera en ambas rutas", async () => {
  jest.useFakeTimers();
  fetch.mockImplementation((url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  }));
  const resultado = leerJson("cid-inaccesible");
  jest.advanceTimersByTime(15000);
  await Promise.resolve();
  jest.advanceTimersByTime(15000);
  await expect(resultado).rejects.toThrow("tardado demasiado");
  expect(fetch).toHaveBeenCalledTimes(2);
});
