import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ethers } from "ethers";
import { create } from "kubo-rpc-client";
import { abis } from "./contracts";
import { GATEWAY } from "./ipfs";
import App from "./App";

jest.mock("kubo-rpc-client", () => ({ create: jest.fn(() => ({
  add: jest.fn(), files: { cp: jest.fn(), stat: jest.fn() },
})) }), { virtual: true });
jest.mock("ethers", () => {
  global.window.ethereum = { request: jest.fn().mockResolvedValue([]) };
  const actual = jest.requireActual("ethers");
  const provider = { getSigner: jest.fn() };
  const contract = { provider };
  return { ethers: { ...actual.ethers,
    providers: { ...actual.ethers.providers, Web3Provider: jest.fn(() => provider) },
    Contract: jest.fn(() => contract),
  } };
});
const contrato = ethers.Contract.mock.results[0].value;
const ipfs = create.mock.results[0].value;
const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const C = "0x3333333333333333333333333333333333333333";
const eth = ethers.utils.parseEther, bn = ethers.BigNumber.from;
const originalFetch = global.fetch;
let cuenta, estado, siguiente, hitos, aportes, votos, reembolsado;
const tx = () => ({ hash: "0x123456789abcdef", wait: jest.fn().mockResolvedValue({}) });
beforeEach(() => {
  jest.clearAllMocks();
  cuenta = B; estado = 1; siguiente = 0; reembolsado = false;
  const hito = { nombre: "Primera entrega", porcentaje: 50, retirado: false, cidEvidencia: "cid-evidencia",
    fechaLimiteVotacion: Math.floor(Date.now() / 1000) + 3600,
    votosFavor: bn(0), votosContra: bn(0), votacionFinalizada: false, aprobado: false };
  hitos = [hito, { ...hito, nombre: "Entrega final", cidEvidencia: "" }];
  aportes = { [A]: bn(0), [B]: eth("0.002"), [C]: eth("0.001") }; votos = {};
  window.ethereum = { request: jest.fn().mockResolvedValue([B]), on: jest.fn(), removeListener: jest.fn() };
  contrato.provider.getSigner.mockImplementation(() => ({ getAddress: async () => cuenta }));
  Object.assign(contrato, {
    fechaLimiteHito: jest.fn(async () => bn(Math.floor(Date.now() / 1000) + 30 * 86400)),
    cancelarCampana: jest.fn(async () => tx()),
    totalCampanas: jest.fn(async () => bn(1)),
    obtenerCampana: jest.fn(async () => ({ creador: A, objetivo: eth("0.003"), recaudado: eth("0.003"),
      fechaLimite: Math.floor(Date.now() / 1000) - 60, retirada: false })),
    estado: jest.fn(async () => estado), cidCampana: jest.fn(async () => "cid-meta"),
    totalHitos: jest.fn(async () => bn(hitos.length)), siguienteHito: jest.fn(async () => bn(siguiente)),
    aportaciones: jest.fn(async (id, account) => aportes[account] || bn(0)),
    obtenerHito: jest.fn(async (id, index) => hitos[index]),
    votoRegistrado: jest.fn(async (id, index, account) => Boolean(votos[`${index}:${account}`])),
    reembolsoReclamado: jest.fn(async () => reembolsado), connect: jest.fn(() => contrato),
    crearCampana: jest.fn(async () => tx()), contribuir: jest.fn(async () => tx()),
    publicarEvidencia: jest.fn(async () => tx()), retirarFondos: jest.fn(async () => tx()),
    finalizarVotacion: jest.fn(async () => tx()), reclamarReembolso: jest.fn(async () => tx()),
    votarHito: jest.fn(async (id, index, aprobar) => {
      votos[`${index}:${cuenta}`] = true;
      const campo = aprobar ? "votosFavor" : "votosContra";
      hitos[index][campo] = hitos[index][campo].add(aportes[cuenta]);
      return tx();
    }),
  });
  global.fetch = jest.fn(async url => ({ ok: true, json: async () => url.includes("cid-evidencia")
    ? { archivos: [{ nombre: "prueba.pdf", cid: "cid-pdf" }] }
    : { titulo: "Huerto", descripcion: "Proyecto de prueba" } }));
  ipfs.add.mockResolvedValue({ cid: { toString: () => "cid-subido" } });
  ipfs.files.cp.mockReset().mockResolvedValue(undefined);
  ipfs.files.stat.mockReset();
});
afterEach(() => { delete window.ethereum; global.fetch = originalFetch; });
async function abrir() { render(<App />); await screen.findByRole("heading", { name: "Huerto" }); }

test("muestra financiación, hitos y enlaces a los archivos de evidencia", async () => {
  await abrir();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
  expect(screen.getByRole("link", { name: "prueba.pdf" })).toHaveAttribute("href", GATEWAY + "cid-pdf");
  expect(screen.getByText("Entrega final", { selector: "b" })).toBeInTheDocument();
});
async function rellenarCampana() {
  cuenta = A; await abrir();
  fireEvent.change(screen.getByLabelText("Título de la campaña"), { target: { value: "Nueva" } });
  fireEvent.change(screen.getByLabelText("¿Qué quieres conseguir?"), { target: { value: "Descripción" } });
  fireEvent.change(screen.getByRole("spinbutton", { name: /Objetivo/ }), { target: { value: "0.003" } });
  fireEvent.change(screen.getByLabelText("Nombre del hito 1"), { target: { value: "Entrega" } });
}

test("copia la campaña a Files y la registra usando los cinco argumentos del ABI real", async () => {
  await rellenarCampana();
  fireEvent.click(screen.getByRole("button", { name: /Publicar campaña/ }));
  await waitFor(() => expect(contrato.crearCampana).toHaveBeenCalledWith(eth("0.003"), 120, "cid-subido", ["Entrega"], [100]));
  expect(ipfs.files.cp).toHaveBeenCalledWith("/ipfs/cid-subido", "/cid-subido");
  const interfaz = new ethers.utils.Interface(abis.crowdfunding);
  expect(() => interfaz.encodeFunctionData("crearCampana", contrato.crearCampana.mock.calls[0])).not.toThrow();
  await screen.findByText(/✔ Crear campaña/);
});
test("registra la campaña si el mismo CID ya está en Files", async () => {
  ipfs.files.cp.mockRejectedValueOnce(new Error("El destino ya existe"));
  ipfs.files.stat.mockResolvedValueOnce({ cid: { toString: () => "cid-subido" } });
  await rellenarCampana();
  fireEvent.click(screen.getByRole("button", { name: /Publicar campaña/ }));
  await screen.findByText(/✔ Crear campaña/);
});
test("muestra el CID guardado cuando falla la copia a Files", async () => {
  ipfs.files.cp.mockRejectedValueOnce(new Error("Error de escritura"));
  ipfs.files.stat.mockRejectedValueOnce(new Error("La ruta no existe"));
  await rellenarCampana();
  fireEvent.click(screen.getByRole("button", { name: /Publicar campaña/ }));
  await screen.findByText(/IPFS guardó el CID cid-subido, pero falló la copia/);
  expect(contrato.crearCampana).not.toHaveBeenCalled();
});
test("permite añadir y quitar hitos", async () => {
  await abrir(); fireEvent.click(screen.getByRole("button", { name: /Añadir otro hito/ }));
  expect(screen.getByLabelText("Nombre del hito 2")).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: "Quitar" })[1]);
  expect(screen.queryByLabelText("Nombre del hito 2")).not.toBeInTheDocument();
});
test("envía la aportación en wei para la campaña seleccionada", async () => {
  estado = 0; await abrir();
  fireEvent.change(screen.getByPlaceholderText("ETH a aportar"), { target: { value: "0.001" } });
  fireEvent.click(screen.getByRole("button", { name: "Contribuir" }));
  await waitFor(() => expect(contrato.contribuir).toHaveBeenCalledWith(1, { value: eth("0.001") }));
  await screen.findByText(/✔ Contribuir/);
});
test("el creador sube archivos y registra el CID del manifiesto", async () => {
  cuenta = A; hitos[0].cidEvidencia = ""; await abrir();
  const archivos = [new File(["pdf"], "prueba.pdf"), new File(["imagen"], "foto.png")];
  fireEvent.change(document.querySelector('input[type="file"][multiple]'), { target: { files: archivos } });
  fireEvent.click(screen.getByRole("button", { name: "Subir evidencias" }));
  await waitFor(() => expect(contrato.publicarEvidencia).toHaveBeenCalledWith(1, "cid-subido"));
  expect(ipfs.add).toHaveBeenCalledWith(archivos[0]); expect(ipfs.add).toHaveBeenCalledWith(archivos[1]);
  expect(JSON.parse(ipfs.add.mock.calls[2][0]).archivos.map(a => a.nombre)).toEqual(["prueba.pdf", "foto.png"]);
  await screen.findByText(/✔ Publicar evidencias/);
});
test.each([[true, "Aprobar hito"], [false, "Rechazar hito"]])("registra el voto %s y oculta los botones después", async (aprobar, boton) => {
  await abrir(); fireEvent.click(screen.getByRole("button", { name: boton }));
  await waitFor(() => expect(contrato.votarHito).toHaveBeenCalledWith(1, 0, aprobar));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Aprobar hito" })).not.toBeInTheDocument());
});
test.each(["sin aportación", "ya votó", "sin evidencia", "plazo vencido", "finalizada"])("no ofrece votar: %s", async motivo => {
  if (motivo === "sin aportación") cuenta = A;
  if (motivo === "ya votó") votos[`0:${B}`] = true;
  if (motivo === "sin evidencia") hitos[0].cidEvidencia = "";
  if (motivo === "plazo vencido") hitos[0].fechaLimiteVotacion = Math.floor(Date.now() / 1000) - 60;
  if (motivo === "finalizada") hitos[0].votacionFinalizada = true;
  await abrir();
  expect(screen.queryByRole("button", { name: "Aprobar hito" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Rechazar hito" })).not.toBeInTheDocument();
});
test("finaliza una votación vencida", async () => {
  hitos[0].fechaLimiteVotacion = Math.floor(Date.now() / 1000) - 60; await abrir();
  fireEvent.click(screen.getByRole("button", { name: "Finalizar votación" }));
  await waitFor(() => expect(contrato.finalizarVotacion).toHaveBeenCalledWith(1, 0));
  await screen.findByText(/✔ Finalizar votación/);
});
test("no ofrece finalizar antes del plazo aunque todos hayan votado", async () => {
  hitos[0].votosFavor = eth("0.002"); hitos[0].votosContra = eth("0.001"); await abrir();
  expect(screen.queryByRole("button", { name: "Finalizar votación" })).not.toBeInTheDocument();
});
test("el creador retira fondos del hito aprobado", async () => {
  cuenta = A; hitos[0].aprobado = true; hitos[0].votacionFinalizada = true; await abrir();
  fireEvent.click(screen.getByRole("button", { name: "Retirar fondos del hito" }));
  await waitFor(() => expect(contrato.retirarFondos).toHaveBeenCalledWith(1));
  await screen.findByText(/✔ Retirar fondos del hito/);
});
test.each(["sin aprobación", "otra cuenta", "todos retirados"])("no ofrece retirada: %s", async caso => {
  cuenta = caso === "otra cuenta" ? B : A; hitos[0].aprobado = caso !== "sin aprobación";
  if (caso === "todos retirados") siguiente = 2;
  await abrir(); expect(screen.queryByRole("button", { name: "Retirar fondos del hito" })).not.toBeInTheDocument();
});
test.each([2, 3])("permite reclamar el reembolso en el estado %s", async valor => {
  estado = valor; await abrir(); fireEvent.click(screen.getByRole("button", { name: "Reclamar reembolso" }));
  await waitFor(() => expect(contrato.reclamarReembolso).toHaveBeenCalledWith(1));
  await screen.findByText(/✔ Reclamar reembolso/);
});
test.each(["ya reclamado", "sin aportación"])("no ofrece reembolso: %s", async motivo => {
  estado = 3; if (motivo === "ya reclamado") reembolsado = true; else cuenta = A;
  await abrir(); expect(screen.queryByRole("button", { name: "Reclamar reembolso" })).not.toBeInTheDocument();
});
test("muestra el rechazo de una transacción de MetaMask", async () => {
  contrato.votarHito.mockRejectedValue(new Error("Usuario rechazó la transacción")); await abrir();
  fireEvent.click(screen.getByRole("button", { name: "Aprobar hito" }));
  await screen.findByText(/✖ Usuario rechazó la transacción/);
});
test("informa si MetaMask no está disponible", async () => {
  delete window.ethereum; render(<App />); await screen.findByText(/✖ Instala una wallet/);
});
test("actualiza la cuenta al recibir accountsChanged de MetaMask", async () => {
  votos[`0:${B}`] = true;
  await abrir();
  expect(screen.queryByRole("button", { name: "Aprobar hito" })).not.toBeInTheDocument();
  const handler = window.ethereum.on.mock.calls.find(([evento]) => evento === "accountsChanged")?.[1];
  expect(handler).toEqual(expect.any(Function));
  cuenta = C; await act(async () => handler([C]));
  expect(document.querySelector(".wallet-chip")).toHaveAttribute("title", C);
  expect(contrato.aportaciones).toHaveBeenLastCalledWith(1, C);
  expect(screen.getByRole("button", { name: "Aprobar hito" })).toBeInTheDocument();
});

test("desconectar todas las cuentas limpia los permisos y las campañas", async () => {
  await abrir();
  const handler = window.ethereum.on.mock.calls.find(([evento]) => evento === "accountsChanged")[1];
  await act(async () => handler([]));
  expect(document.querySelector(".wallet-chip")).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Huerto" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Conecta tu wallet para publicar/ })).toBeDisabled();
});

test("descarta datos pendientes de una cuenta anterior al cambiar a otra", async () => {
  let completar;
  contrato.aportaciones.mockImplementationOnce(() => new Promise(resolve => { completar = resolve; }))
    .mockImplementation(async (id, account) => aportes[account] || bn(0));
  render(<App />);
  await waitFor(() => expect(completar).toEqual(expect.any(Function)));
  const handler = window.ethereum.on.mock.calls.find(([evento]) => evento === "accountsChanged")[1];
  cuenta = A;
  await act(async () => handler([A]));
  expect(screen.queryByRole("button", { name: "Aprobar hito" })).not.toBeInTheDocument();
  await act(async () => completar(eth("0.002")));
  expect(document.querySelector(".wallet-chip")).toHaveAttribute("title", A);
  expect(screen.queryByRole("button", { name: "Aprobar hito" })).not.toBeInTheDocument();
});

test("retira el listener de MetaMask al desmontar la aplicación", async () => {
  const { unmount } = render(<App />);
  await screen.findByRole("heading", { name: "Huerto" });
  const ethereum = window.ethereum;
  const handler = ethereum.on.mock.calls.find(([evento]) => evento === "accountsChanged")[1];
  unmount();
  expect(ethereum.removeListener).toHaveBeenCalledWith("accountsChanged", handler);
});

// Regresión pendiente: el fallo de IPFS se conserva fuera del alcance de este cambio.
test("conserva los datos de Ethereum y muestra un error si IPFS no responde", async () => {
  global.fetch.mockRejectedValue(new Error("IPFS no disponible"));
  jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    render(<App />);
    await waitFor(() => expect(contrato.obtenerCampana).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("progressbar")).toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent(/IPFS/);
  } finally { console.warn.mockRestore(); }
});


test("el creador puede cancelar el proyecto", async () => {
  cuenta = A; await abrir();
  fireEvent.click(screen.getByRole("button", { name: "Cancelar proyecto" }));
  await waitFor(() => expect(contrato.cancelarCampana).toHaveBeenCalledWith(1));
});

test("una campana cancelada permite reclamar el saldo", async () => {
  estado = 4; await abrir();
  fireEvent.click(screen.getByRole("button", { name: "Reclamar reembolso" }));
  await waitFor(() => expect(contrato.reclamarReembolso).toHaveBeenCalledWith(1));
  expect(screen.queryByRole("button", { name: "Aprobar hito" })).not.toBeInTheDocument();
});
