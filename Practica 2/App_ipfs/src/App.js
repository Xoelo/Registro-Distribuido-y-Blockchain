import React, { useCallback, useEffect, useState } from "react";
import "./App.css";
import { create } from "kubo-rpc-client";
import { ethers } from "ethers"; // ethers@5.7.0, como en la práctica
import { addresses, abis } from "./contracts";

const ESTADOS = ["Activa", "Exitosa", "Fallida"];
<<<<<<< Updated upstream
const GATEWAY = "http://127.0.0.1:8081/ipfs/"; // gateway del nodo IPFS local
=======
const GATEWAY = "http://127.0.0.1:8080/ipfs/"; // gateway del nodo IPFS local
>>>>>>> Stashed changes

// Nodo IPFS local (el de Docker) y contrato en Ethereum
const ipfs = create("/ip4/127.0.0.1/tcp/5001");
const provider = new ethers.providers.Web3Provider(window.ethereum);
const contrato = new ethers.Contract(addresses.crowdfunding, abis.crowdfunding, provider);

// Lee un JSON guardado en IPFS a partir de su CID


async function leerJson(cid) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(
      `http://127.0.0.1:5001/api/v0/cat?arg=${encodeURIComponent(cid)}`,
      {
        method: "POST",
        signal: controller.signal
      }
    );

    if (!response.ok) {
      throw new Error(`Error HTTP: ${response.status}`);
    }

    const meta = await response.json();

    console.log("Metadatos recuperados:", cid, meta);

    return meta;

  } catch (e) {
    console.error("Error recuperando CID:", cid, e);
    throw e;

  } finally {
    clearTimeout(timeout);
  }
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

  // Lee las campañas de Ethereum y sus metadatos de IPFS



  const cargar = useCallback(async () => {
    try {
      const total = (await contrato.totalCampanas()).toNumber();

      console.log("Total de campañas:", total);

      const ids = Array.from(
        { length: total },
        (_, i) => total - i
      );

      const lista = await Promise.all(
        ids.map(async (id) => {
          const [c, est, cid] = await Promise.all([
            contrato.obtenerCampana(id),
            contrato.estado(id),
            contrato.cidCampana(id),
          ]);

          let meta;

          try {
            meta = await leerJson(cid);
          } catch (e) {
            console.warn("Campaña omitida:", id);
            return null;
          }

          return {
            id,
            c,
            estado: ESTADOS[est],
            cid,
            meta
          };
        })
      );

      const disponibles = lista.filter(
        campana => campana !== null
      );

      setCampanas(disponibles);

      console.log("Total de campañas:", total);
      console.log("Campañas disponibles:", disponibles.length);
      console.log("Campañas omitidas:", total - disponibles.length);

    } catch (e) {
      console.error("Error cargando campañas:", e);
    }
  }, []);




  useEffect(() => {
    window.ethereum.request({ method: "eth_requestAccounts" })
      .then(cargar).catch((e) => setMsg("✖ " + e.message));
  }, [cargar]);

  // Envía una transacción firmada con MetaMask y espera a que se confirme
  async function enviar(descripcion, fn) {
    try {
      setMsg(descripcion + "… confirma en MetaMask");
      const tx = await fn(contrato.connect(provider.getSigner()));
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
        k.crearCampana(ethers.utils.parseEther(form.objetivo), Number(form.duracion), cid));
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
