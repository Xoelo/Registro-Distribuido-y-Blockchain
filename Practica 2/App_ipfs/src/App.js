import React, { useCallback, useEffect, useRef, useState } from "react";
import "./App.css";
import { create } from "kubo-rpc-client";
import { ethers } from "ethers"; // ethers@5.7.0, como en la práctica
import { addresses, abis } from "./contracts";
import { GATEWAY, leerJson } from "./ipfs";

const ESTADOS = ["Activa", "Exitosa", "Fallida"];

// Nodo IPFS local (el de Docker) y contrato en Ethereum
const ipfs = create("/ip4/127.0.0.1/tcp/5001");
async function conectarContrato() {
  if (!window.ethereum) throw new Error("Instala MetaMask para consultar las campañas en Sepolia.");
  const provider = new ethers.providers.Web3Provider(window.ethereum, "any");
  const red = await provider.getNetwork();
  if (red.chainId !== 11155111) throw new Error("Selecciona la red Sepolia en MetaMask.");
  if (await provider.getCode(addresses.crowdfunding) === "0x") {
    throw new Error("No hay un contrato desplegado en la dirección configurada para Sepolia.");
  }
  return new ethers.Contract(addresses.crowdfunding, abis.crowdfunding, provider);
}

// Sube contenido al nodo IPFS, lo copia a Files (como en la práctica, para verlo en el panel) y devuelve el CID
async function subir(contenido) {
  const { cid } = await ipfs.add(contenido);
  try { await ipfs.files.cp(`/ipfs/${cid}`, `/${cid}`); } catch (e) { /* ya estaba en Files */ }
  return cid.toString();
}

// Comprueba que el nodo IPFS local tiene un CID y devuelve su tamaño en bytes
async function comprobar(cid) {
  let bytes = 0;
  for await (const parte of ipfs.cat(cid)) bytes += parte.length;
  return bytes;
}

function App() {
  const [campanas, setCampanas] = useState([]);
  const [form, setForm] = useState({ titulo: "", descripcion: "", objetivo: "", duracion: "120" });
  const [imagen, setImagen] = useState(null);
  const [importes, setImportes] = useState({});
  const [msg, setMsg] = useState("");
  const [cargando, setCargando] = useState(false);
  const [errorCarga, setErrorCarga] = useState("");
  const cargaActual = useRef(0);

  // Muestra primero los datos de Ethereum; IPFS no debe ocultar campañas.
  const cargar = useCallback(async () => {
    const carga = ++cargaActual.current;
    setCargando(true);
    setErrorCarga("");
    setCampanas([]);
    try {
      const contrato = await conectarContrato();
      const total = (await contrato.totalCampanas()).toNumber();
      const lista = [];
      const fallidas = [];
      // Limita las peticiones simultáneas al RPC de MetaMask.
      for (let ultimo = total; ultimo > 0; ultimo -= 4) {
        if (carga !== cargaActual.current) return;
        const ids = Array.from({ length: Math.min(4, ultimo) }, (_, i) => ultimo - i);
        const resultados = await Promise.allSettled(ids.map(async (id) => {
          const [c, est, cid] = await Promise.all([
            contrato.obtenerCampana(id), contrato.estado(id), contrato.cidCampana(id),
          ]);
          return { id, c, estado: ESTADOS[est], cid,
            meta: { titulo: `Campaña #${id}`, descripcion: "" }, cargandoMeta: true };
        }));
        resultados.forEach((resultado, i) => {
          if (resultado.status === "fulfilled") lista.push(resultado.value);
          else fallidas.push(`#${ids[i]}: ${resultado.reason.reason || resultado.reason.message}`);
        });
      }
      if (carga !== cargaActual.current) return;
      setCampanas(lista);
      if (fallidas.length) setErrorCarga("No se pudieron leer algunas campañas de Ethereum: " + fallidas.join("; "));

      await Promise.all(lista.map(async ({ id, cid }) => {
        let cambios;
        try {
          cambios = { meta: await leerJson(cid), cargandoMeta: false, errorMeta: "" };
        } catch (e) {
          cambios = { cargandoMeta: false, errorMeta: "No se pudieron recuperar los metadatos de IPFS: " + e.message };
        }
        if (carga === cargaActual.current) {
          setCampanas(actuales => actuales.map(c => c.id === id ? { ...c, ...cambios } : c));
        }
      }));
    } catch (e) {
      if (carga === cargaActual.current) setErrorCarga("No se pudieron cargar las campañas: " + (e.reason || e.message));
    } finally {
      if (carga === cargaActual.current) setCargando(false);
    }
  }, []);

  useEffect(() => {
    // Las lecturas no necesitan autorización de cuentas ni una firma.
    const controlCarga = cargaActual;
    cargar();
    const ethereum = window.ethereum;
    ethereum?.on?.("chainChanged", cargar);
    return () => {
      ++controlCarga.current;
      ethereum?.removeListener?.("chainChanged", cargar);
    };
  }, [cargar]);

  // Envía una transacción firmada con MetaMask y espera a que se confirme
  async function enviar(descripcion, fn) {
    try {
      setMsg(descripcion + "… confirma en MetaMask");
      const contrato = await conectarContrato();
      await window.ethereum.request({ method: "eth_requestAccounts" });
      const tx = await fn(contrato.connect(contrato.provider.getSigner()));
      await tx.wait();
      setMsg("✔ " + descripcion + " (tx " + tx.hash.slice(0, 12) + "…)");
      await cargar();
    } catch (e) { setMsg("✖ " + (e.reason || e.message)); }
  }

  // 1) sube imagen y metadatos a IPFS  2) guarda solo el CID en Ethereum
  async function crear(e) {
    e.preventDefault();
    try {
      setMsg("Subiendo a IPFS…");
      const meta = { titulo: form.titulo, descripcion: form.descripcion };
      if (imagen) meta.imagen = await subir(imagen);
      const cid = await subir(JSON.stringify(meta));
      console.log("CID subido a IPFS:", cid);
      await enviar("Crear campaña (CID " + cid.slice(0, 10) + "…)", (k) =>
        k.crearCampana(
          ethers.utils.parseEther(form.objetivo),
          Number(form.duracion),
          cid
        ));
    } catch (err) { setMsg("✖ " + err.message); }
  }

  async function verificar(cid) {
    try {
      setMsg("Comprobando " + cid + "…");
      const n = await comprobar(cid);
      setMsg("✔ Tu nodo IPFS tiene este CID (" + n + " bytes)");
    } catch (e) { setMsg("✖ El nodo IPFS no puede leer ese CID: " + e.message); }
  }

  return (
    <div className="App">
      <h1>Crowdfunding + IPFS</h1>
      <p className="msg">{msg}</p>
      {errorCarga && <p role="alert">{errorCarga}</p>}
      {cargando && <p role="status">Cargando campañas…</p>}
      {!cargando && !errorCarga && campanas.length === 0 && <p>No hay campañas en este contrato.</p>}
      <button type="button" onClick={cargar}>Recargar campañas</button>

      <form className="card" onSubmit={crear}>
        <h2>Nueva campaña</h2>
        <input placeholder="Título" required value={form.titulo}
          onChange={(e) => setForm({ ...form, titulo: e.target.value })} />
        <textarea placeholder="Descripción" required value={form.descripcion}
          onChange={(e) => setForm({ ...form, descripcion: e.target.value })} />
        <input placeholder="Objetivo (ETH)" required value={form.objetivo}
          onChange={(e) => setForm({ ...form, objetivo: e.target.value })} />
        <input placeholder="Duración (segundos, mín. 60)" required value={form.duracion}
          onChange={(e) => setForm({ ...form, duracion: e.target.value })} />
        <input type="file" accept="image/*" onChange={(e) => setImagen(e.target.files[0])} />
        <button type="submit">Crear campaña</button>
      </form>

      {campanas.map((x) => (
        <div className="card" key={x.id}>
          {x.meta.imagen && <img src={GATEWAY + x.meta.imagen} alt="" />}
          <h3>#{x.id} · {x.meta.titulo}</h3>
          {x.cargandoMeta && <p>Cargando metadatos de IPFS…</p>}
          {x.errorMeta && <p role="alert">{x.errorMeta}</p>}
          <p>{x.meta.descripcion}</p>
          <p>
            {ethers.utils.formatEther(x.c.recaudado)} / {ethers.utils.formatEther(x.c.objetivo)} ETH
            · <b>{x.estado}</b> · fin: {new Date(x.c.fechaLimite * 1000).toLocaleString()}
          </p>
          <p className="cid">CID: <a href={GATEWAY + x.cid} target="_blank" rel="noreferrer">{x.cid}</a></p>
          <button onClick={() => verificar(x.cid)}>Comprobar en IPFS</button>

          {x.estado === "Activa" && (
            <div className="fila">
              <input placeholder="ETH a aportar" value={importes[x.id] || ""}
                onChange={(e) => setImportes({ ...importes, [x.id]: e.target.value })} />
              <button onClick={() => enviar("Contribuir", (k) =>
                k.contribuir(x.id, { value: ethers.utils.parseEther(importes[x.id] || "0") }))}>Contribuir</button>
            </div>
          )}
          {x.estado === "Exitosa" && !x.c.retirada && (
            <button onClick={() => enviar("Retirar fondos", (k) => k.retirarFondos(x.id))}>Retirar fondos (creador)</button>
          )}
          {x.estado === "Fallida" && (
            <button onClick={() => enviar("Reclamar reembolso", (k) => k.reclamarReembolso(x.id))}>Reclamar reembolso</button>
          )}
        </div>
      ))}
    </div>
  );
}

export default App;
