import React, { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ethers } from "ethers";
import { create } from "kubo-rpc-client";
import { abis } from "./contracts";
import { leerJson } from "./ipfs";
import App from "./App";

jest.mock("kubo-rpc-client", () => ({ create: jest.fn(() => ({
  add: jest.fn(), files: { cp: jest.fn() },
})) }), { virtual: true });
jest.mock("./ipfs", () => ({ GATEWAY: "http://127.0.0.1:8081/ipfs/", leerJson: jest.fn() }));
jest.mock("ethers", () => {
  const actual = jest.requireActual("ethers");
  return { ethers: { ...actual.ethers,
    providers: { ...actual.ethers.providers, Web3Provider: jest.fn() },
    Contract: jest.fn(),
  } };
});

let contrato;
let provider;
const ipfs = create.mock.results[0].value;

beforeEach(() => {
  jest.clearAllMocks();
  provider = {
    getNetwork: jest.fn().mockResolvedValue({ chainId: 11155111 }),
    getCode: jest.fn().mockResolvedValue("0x1234"),
    getSigner: jest.fn(),
  };
  contrato = {
    provider,
    totalCampanas: jest.fn().mockResolvedValue(ethers.BigNumber.from(2)),
    obtenerCampana: jest.fn().mockResolvedValue({
      objetivo: ethers.utils.parseEther("1"), recaudado: ethers.utils.parseEther("0.2"),
      fechaLimite: 1800000000, retirada: false,
    }),
    estado: jest.fn().mockResolvedValue(0),
    cidCampana: jest.fn(id => Promise.resolve(`cid-${id}`)),
    connect: jest.fn(),
    contribuir: jest.fn().mockResolvedValue({ hash: "0x123456789abcdef", wait: jest.fn().mockResolvedValue({}) }),
  };
  contrato.connect.mockReturnValue(contrato);
  ethers.providers.Web3Provider.mockImplementation(() => provider);
  ethers.Contract.mockImplementation(() => contrato);
  window.ethereum = { request: jest.fn().mockResolvedValue([]), on: jest.fn(), removeListener: jest.fn() };
  leerJson.mockReset().mockImplementation(cid => Promise.resolve({ titulo: `Título ${cid}`, descripcion: "Descripción" }));
});

afterEach(() => { delete window.ethereum; });

test("recupera las campañas en orden sin pedir acceso a las cuentas", async () => {
  render(<StrictMode><App /></StrictMode>);
  await screen.findByRole("heading", { name: "#2 · Título cid-2" });
  expect(screen.getAllByRole("heading", { level: 3 }).map(h => h.textContent))
    .toEqual(["#2 · Título cid-2", "#1 · Título cid-1"]);
  expect(window.ethereum.request).not.toHaveBeenCalled();
});

test("muestra los datos de Ethereum mientras IPFS sigue cargando", async () => {
  leerJson.mockImplementation(() => new Promise(() => {}));
  render(<App />);
  expect(await screen.findByRole("heading", { name: "#2 · Campaña #2" })).toBeInTheDocument();
  expect(screen.getAllByText(/0.2 \/ 1.0 ETH/)).toHaveLength(2);
  expect(screen.getAllByText("Cargando metadatos de IPFS…")).toHaveLength(2);
});

test("conserva una campaña con metadatos inaccesibles y permite reintentarlo", async () => {
  leerJson.mockRejectedValue(new Error("CID no disponible"));
  render(<App />);
  await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
  expect(screen.getByRole("heading", { name: "#2 · Campaña #2" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "cid-2" })).toHaveAttribute("href", "http://127.0.0.1:8081/ipfs/cid-2");
  leerJson.mockResolvedValue({ titulo: "Recuperada", descripcion: "Ya disponible" });
  fireEvent.click(screen.getByRole("button", { name: "Recargar campañas" }));
  await screen.findByRole("heading", { name: "#2 · Recuperada" });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("un fallo de lectura de una campaña no impide recuperar las demás", async () => {
  contrato.obtenerCampana.mockRejectedValueOnce(new Error("RPC no disponible"));
  render(<App />);
  expect(await screen.findByRole("heading", { name: "#1 · Título cid-1" })).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("#2: RPC no disponible");
});

test("hace visible un error del RPC al consultar el total", async () => {
  contrato.totalCampanas.mockRejectedValue(new Error("RPC no disponible"));
  render(<App />);
  expect(await screen.findByRole("alert")).toHaveTextContent("No se pudieron cargar las campañas: RPC no disponible");
  expect(screen.queryByText("No hay campañas en este contrato.")).not.toBeInTheDocument();
});

test("informa si MetaMask no está instalado", async () => {
  delete window.ethereum;
  render(<App />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Instala MetaMask");
});

test("recarga las campañas al cambiar de otra red a Sepolia", async () => {
  provider.getNetwork.mockResolvedValue({ chainId: 1 });
  render(<App />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Selecciona la red Sepolia");
  provider.getNetwork.mockResolvedValue({ chainId: 11155111 });
  const onChange = window.ethereum.on.mock.calls.find(([evento]) => evento === "chainChanged")[1];
  await act(async () => { await onChange("0xaa36a7"); });
  expect(screen.getByRole("heading", { name: "#2 · Título cid-2" })).toBeInTheDocument();
});

test("avisa de una dirección sin contrato", async () => {
  provider.getCode.mockResolvedValue("0x");
  render(<App />);
  expect(await screen.findByRole("alert")).toHaveTextContent("No hay un contrato desplegado");
  expect(contrato.totalCampanas).not.toHaveBeenCalled();
});

test("distingue un contrato sin campañas de un fallo al recuperarlas", async () => {
  contrato.totalCampanas.mockResolvedValue(ethers.BigNumber.from(0));
  render(<App />);
  expect(await screen.findByText("No hay campañas en este contrato.")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("una recarga descarta los metadatos pendientes de una carga anterior", async () => {
  let completar;
  leerJson.mockImplementation(() => new Promise(resolve => { completar = resolve; }));
  render(<App />);
  await screen.findByRole("heading", { name: "#1 · Campaña #1" });
  leerJson.mockResolvedValue({ titulo: "Actualizada", descripcion: "Nueva carga" });
  fireEvent.click(screen.getByRole("button", { name: "Recargar campañas" }));
  await screen.findByRole("heading", { name: "#1 · Actualizada" });
  await act(async () => { completar({ titulo: "Antigua", descripcion: "Carga obsoleta" }); });
  expect(screen.getByRole("heading", { name: "#1 · Actualizada" })).toBeInTheDocument();
  expect(screen.queryByText(/Antigua/)).not.toBeInTheDocument();
});

test("pide acceso a MetaMask al contribuir y vuelve a cargar tras confirmar", async () => {
  render(<App />);
  await screen.findByRole("heading", { name: "#2 · Título cid-2" });
  fireEvent.change(screen.getAllByPlaceholderText("ETH a aportar")[0], { target: { value: "0.01" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Contribuir" })[0]);
  await screen.findByText(/✔ Contribuir/);
  expect(window.ethereum.request).toHaveBeenCalledWith({ method: "eth_requestAccounts" });
  expect(contrato.contribuir).toHaveBeenCalledWith(2, { value: ethers.utils.parseEther("0.01") });
  await waitFor(() => expect(contrato.totalCampanas).toHaveBeenCalledTimes(2));
});

test("crea la campaña con el ABI de tres argumentos del despliegue de Sepolia", async () => {
  const cid = "QmZDazZ61cLv5yTjEg6NTHbQFzYuK4TcqvnLivET37B5No";
  ipfs.add.mockResolvedValue({ cid: { toString: () => cid } });
  ipfs.files.cp.mockResolvedValue();
  const confirmar = jest.fn().mockResolvedValue({});
  const interfaz = new ethers.utils.Interface(abis.crowdfunding);
  expect(interfaz.getSighash("crearCampana")).toBe("0x702b5c56");
  let llamada;
  contrato.crearCampana = jest.fn((...args) => {
    // Codificar con el ABI real reproduce el error si vuelven a faltar argumentos.
    llamada = interfaz.encodeFunctionData("crearCampana", args);
    return Promise.resolve({ hash: "0x123456789abcdef", wait: confirmar });
  });
  render(<App />);
  await screen.findByRole("heading", { name: "#2 · Título cid-2" });
  fireEvent.change(screen.getByPlaceholderText("Título"), { target: { value: "Campaña nueva" } });
  fireEvent.change(screen.getByPlaceholderText("Descripción"), { target: { value: "Descripción de prueba" } });
  fireEvent.change(screen.getByPlaceholderText("Objetivo (ETH)"), { target: { value: "0.5" } });
  fireEvent.click(screen.getByRole("button", { name: "Crear campaña" }));

  await screen.findByText(/✔ Crear campaña/);
  const args = interfaz.decodeFunctionData("crearCampana", llamada);
  expect(args._objetivo).toEqual(ethers.utils.parseEther("0.5"));
  expect(Number(args._duracion)).toBe(120);
  expect(args._cid).toBe(cid);
  expect(ipfs.add).toHaveBeenCalledWith(JSON.stringify({ titulo: "Campaña nueva", descripcion: "Descripción de prueba" }));
  expect(confirmar).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(contrato.totalCampanas).toHaveBeenCalledTimes(2));
});
