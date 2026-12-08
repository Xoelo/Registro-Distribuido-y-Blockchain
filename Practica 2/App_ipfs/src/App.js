import React, { useCallback, useEffect, useRef, useState } from "react";
import "./App.css";
import { create } from "kubo-rpc-client";
import { ethers } from "ethers";
import { addresses, abis } from "./contracts";
import { GATEWAY, leerJson } from "./ipfs";

<<<<<<< Updated upstream
const ESTADOS = ["Activa", "Exitosa", "Fallida"];
=======
const ESTADOS = ["Activa", "Exitosa", "Fallida", "Rechazada"];
const GATEWAY = "http://127.0.0.1:8080/ipfs/";
>>>>>>> Stashed changes

const ipfs = create("/ip4/127.0.0.1/tcp/5001");
<<<<<<< Updated upstream
async function conectarContrato() {
  if (!window.ethereum) throw new Error("Instala MetaMask para consultar las campañas en Sepolia.");
  const provider = new ethers.providers.Web3Provider(window.ethereum, "any");
  const red = await provider.getNetwork();
  if (red.chainId !== 11155111) throw new Error("Selecciona la red Sepolia en MetaMask.");
  if (await provider.getCode(addresses.crowdfunding) === "0x") {
    throw new Error("No hay un contrato desplegado en la dirección configurada para Sepolia.");
=======
const provider = window.ethereum ? new ethers.providers.Web3Provider(window.ethereum) : null;
const contrato = provider
  ? new ethers.Contract(addresses.crowdfunding, abis.crowdfunding, provider)
  : null;

async function leerJson(cid) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(
      `http://127.0.0.1:5001/api/v0/cat?arg=${encodeURIComponent(cid)}`,
      { method: "POST", signal: controller.signal }
    );
    if (!response.ok) throw new Error(`Error HTTP: ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
>>>>>>> Stashed changes
  }
  return new ethers.Contract(addresses.crowdfunding, abis.crowdfunding, provider);
}

<<<<<<< Updated upstream
// Sube contenido al nodo IPFS, lo copia a Files (como en la práctica, para verlo en el panel) y devuelve el CID
=======
>>>>>>> Stashed changes
async function subir(contenido) {
  const { cid } = await ipfs.add(contenido);
  return cid.toString();
}

function aNumero(valor) {
  return valor && typeof valor.toNumber === "function" ? valor.toNumber() : Number(valor);
}

function App() {
  const [campanas, setCampanas] = useState([]);
  const [form, setForm] = useState({ titulo: "", descripcion: "", objetivo: "", duracion: "120" });
  const [hitosForm, setHitosForm] = useState([{ nombre: "", porcentaje: "100" }]);
  const [imagen, setImagen] = useState(null);
  const [importes, setImportes] = useState({});
  const [evidencias, setEvidencias] = useState({});
  const [cuenta, setCuenta] = useState("");
  const [msg, setMsg] = useState("");
  const [cargando, setCargando] = useState(false);
  const [errorCarga, setErrorCarga] = useState("");
  const cargaActual = useRef(0);

<<<<<<< Updated upstream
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
=======
  const cargar = useCallback(async () => {
    if (!provider || !contrato) {
      setMsg("✖ Instala una wallet compatible con Ethereum para participar.");
      return;
    }
    try {
      const signerAccount = await provider.getSigner().getAddress();
      setCuenta(signerAccount.toLowerCase());
      const total = (await contrato.totalCampanas()).toNumber();
      const ids = Array.from({ length: total }, (_, i) => total - i);

      const lista = await Promise.all(ids.map(async (id) => {
        try {
          const [c, estado, cid, numeroHitos, siguiente] = await Promise.all([
            contrato.obtenerCampana(id),
            contrato.estado(id),
            contrato.cidCampana(id),
            contrato.totalHitos(id),
            contrato.siguienteHito(id),
          ]);
          const [meta, aporteUsuario, hitos] = await Promise.all([
            leerJson(cid),
            contrato.aportaciones(id, signerAccount),
            Promise.all(Array.from({ length: numeroHitos.toNumber() }, async (_, indice) => {
              const hito = await contrato.obtenerHito(id, indice);
              const [haVotado, evidencia] = await Promise.all([
                contrato.votoRegistrado(id, indice, signerAccount),
                hito.cidEvidencia ? leerJson(hito.cidEvidencia).catch(() => null) : null,
              ]);
              return { ...hito, haVotado, evidencia };
            })),
          ]);
          const reembolsoReclamado = estado === 3
            ? await contrato.reembolsoReclamado(id, signerAccount)
            : false;
          return {
            id,
            c,
            estado: ESTADOS[estado],
            cid,
            meta,
            aporteUsuario,
            hitos,
            siguiente: siguiente.toNumber(),
            reembolsoReclamado,
          };
        } catch (e) {
          console.warn("Campaña omitida:", id, e);
          return null;
        }
      }));
      setCampanas(lista.filter(Boolean));
    } catch (e) {
      console.error("Error cargando campañas:", e);
      setMsg("✖ " + (e.reason || e.message));
>>>>>>> Stashed changes
    }
  }, []);

  useEffect(() => {
<<<<<<< Updated upstream
    // Las lecturas no necesitan autorización de cuentas ni una firma.
    const controlCarga = cargaActual;
    cargar();
    const ethereum = window.ethereum;
    ethereum?.on?.("chainChanged", cargar);
    return () => {
      ++controlCarga.current;
      ethereum?.removeListener?.("chainChanged", cargar);
    };
=======
    if (!window.ethereum) {
      setMsg("✖ Instala una wallet compatible con Ethereum para participar.");
      return;
    }
    window.ethereum.request({ method: "eth_requestAccounts" })
      .then(cargar)
      .catch((e) => setMsg("✖ " + e.message));
>>>>>>> Stashed changes
  }, [cargar]);

  async function enviar(descripcion, fn) {
    if (!provider || !contrato) {
      setMsg("✖ Instala una wallet compatible con Ethereum para participar.");
      return false;
    }
    try {
      setMsg(descripcion + "… confirma en MetaMask");
      const contrato = await conectarContrato();
      await window.ethereum.request({ method: "eth_requestAccounts" });
      const tx = await fn(contrato.connect(contrato.provider.getSigner()));
      await tx.wait();
      setMsg("✔ " + descripcion + " (tx " + tx.hash.slice(0, 12) + "…)");
      await cargar();
<<<<<<< Updated upstream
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
=======
      return true;
    } catch (e) {
      setMsg("✖ " + (e.reason || e.message));
      return false;
    }
>>>>>>> Stashed changes
  }

  async function verificar(cid) {
    try {
      setMsg("Comprobando " + cid + "…");
      let bytes = 0;
      for await (const parte of ipfs.cat(cid)) bytes += parte.length;
      setMsg("✔ Tu nodo IPFS tiene este CID (" + bytes + " bytes)");
    } catch (e) {
      setMsg("✖ El nodo IPFS no puede leer ese CID: " + e.message);
    }
  }

  async function crear(e) {
    e.preventDefault();
    if (!provider || !contrato) {
      setMsg("✖ Instala una wallet compatible con Ethereum para participar.");
      return;
    }
    try {
      setMsg("Subiendo metadatos a IPFS…");
      const meta = { titulo: form.titulo, descripcion: form.descripcion };
      if (imagen) meta.imagen = await subir(imagen);
      const cid = await subir(JSON.stringify(meta));
      const nombres = hitosForm.map((hito) => hito.nombre.trim());
      const porcentajes = hitosForm.map((hito) => Number(hito.porcentaje));
      const creada = await enviar("Crear campaña", (k) => k.crearCampana(
        ethers.utils.parseEther(form.objetivo),
        Number(form.duracion),
        cid,
        nombres,
        porcentajes
      ));
      if (creada) {
        setForm({ titulo: "", descripcion: "", objetivo: "", duracion: "120" });
        setHitosForm([{ nombre: "", porcentaje: "100" }]);
        setImagen(null);
      }
    } catch (e) {
      setMsg("✖ " + (e.reason || e.message));
    }
  }

  async function publicarEvidencia(id, indice) {
    const archivos = Array.from(evidencias[id] || []);
    if (!archivos.length) {
      setMsg("✖ Selecciona al menos un archivo de evidencia.");
      return;
    }
    try {
      setMsg("Subiendo evidencias a IPFS…");
      const manifest = await Promise.all(archivos.map(async (archivo) => ({
        nombre: archivo.name,
        tipo: archivo.type || "application/octet-stream",
        cid: await subir(archivo),
      })));
      const cid = await subir(JSON.stringify({ archivos: manifest }));
      const publicada = await enviar("Publicar evidencias", (k) => k.publicarEvidencia(id, cid));
      if (publicada) setEvidencias({ ...evidencias, [id]: [] });
    } catch (e) {
      setMsg("✖ " + (e.reason || e.message));
    }
  }

  function agregarHito() {
    if (hitosForm.length >= 20) return;
    setHitosForm([...hitosForm, { nombre: "", porcentaje: "1" }]);
  }

  function actualizarHito(indice, campo, valor) {
    setHitosForm(hitosForm.map((hito, i) => (
      i === indice ? { ...hito, [campo]: valor } : hito
    )));
  }

  function mostrarEvidencias(hito) {
    if (!hito.evidencia || !hito.evidencia.archivos) return null;
    return (
      <ul className="evidencias-lista">
        {hito.evidencia.archivos.map((archivo) => (
          <li key={archivo.cid}>
            <a href={GATEWAY + archivo.cid} target="_blank" rel="noreferrer">{archivo.nombre}</a>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="App">
<<<<<<< Updated upstream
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
=======
      <header className="site-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">C</span>
          <span>Colectivo</span>
>>>>>>> Stashed changes
        </div>
        {cuenta && (
          <div className="wallet-chip" title={cuenta}>
            <span className="wallet-indicator" />
            {cuenta.slice(0, 6)}…{cuenta.slice(-4)}
          </div>
        )}
      </header>

      <main>
        <section className="intro">
          <p className="eyebrow">FINANCIACIÓN TRANSPARENTE · IMPULSADA POR IPFS</p>
          <h1>Las buenas ideas<br /><span>merecen llegar más lejos.</span></h1>
          <p className="intro-copy">
            Crea campañas, acompaña su progreso y consulta las evidencias de cada hito en la cadena.
          </p>
        </section>

        <p className={`msg${msg.startsWith("✖") ? " msg-error" : msg.startsWith("✔") ? " msg-success" : ""}`}
          role="status" aria-live="polite">
          {msg || "Conecta tu wallet para crear una campaña o explorar las existentes."}
        </p>

        <section className="create-section">
          <div className="section-heading">
            <div>
              <p className="eyebrow">PON EN MARCHA TU IDEA</p>
              <h2>Nueva campaña</h2>
            </div>
            <span className="section-number">01</span>
          </div>

          <form className="card campaign-form" onSubmit={crear}>
            <div className="form-grid">
              <label className="form-field form-field-wide">
                <span>Título de la campaña</span>
                <input placeholder="Ej. Un huerto para el barrio" required value={form.titulo}
                  onChange={(e) => setForm({ ...form, titulo: e.target.value })} />
              </label>
              <label className="form-field form-field-wide">
                <span>¿Qué quieres conseguir?</span>
                <textarea placeholder="Cuéntale a la comunidad por qué importa esta idea…" required value={form.descripcion}
                  onChange={(e) => setForm({ ...form, descripcion: e.target.value })} />
              </label>
              <label className="form-field">
                <span>Objetivo <small>ETH</small></span>
                <input type="number" min="0.000000000000000001" step="any"
                  placeholder="0.00" required value={form.objetivo}
                  onChange={(e) => setForm({ ...form, objetivo: e.target.value })} />
              </label>
              <label className="form-field">
                <span>Duración <small>segundos · mín. 60</small></span>
                <input type="number" min="60" max="31536000"
                  placeholder="120" required value={form.duracion}
                  onChange={(e) => setForm({ ...form, duracion: e.target.value })} />
              </label>
              <label className="form-field form-field-wide file-field">
                <span>Imagen de portada <small>opcional · JPG, PNG o GIF</small></span>
                <input type="file" accept="image/*" onChange={(e) => setImagen(e.target.files[0] || null)} />
                {imagen && <small className="selected-file">{imagen.name}</small>}
              </label>
            </div>

            <div className="milestones-section">
              <div className="milestones-heading">
                <div>
                  <h3>Hitos de la campaña</h3>
                  <p>Define entregas claras y cómo se distribuye el objetivo.</p>
                </div>
                <span className="milestone-count">{hitosForm.length} / 20</span>
              </div>
              {hitosForm.map((hito, indice) => (
                <div className="hito-form" key={indice}>
                  <span className="milestone-index">{String(indice + 1).padStart(2, "0")}</span>
                  <input aria-label={`Nombre del hito ${indice + 1}`} required placeholder="Nombre del hito" value={hito.nombre}
                    onChange={(e) => actualizarHito(indice, "nombre", e.target.value)} />
                  <input required type="number" min="1" max="100" aria-label={`Porcentaje hito ${indice + 1}`}
                    value={hito.porcentaje}
                    onChange={(e) => actualizarHito(indice, "porcentaje", e.target.value)} />
                  <span>%</span>
                  {hitosForm.length > 1 && (
                    <button className="button-text" type="button" onClick={() =>
                      setHitosForm(hitosForm.filter((_, i) => i !== indice))}>Quitar</button>
                  )}
                </div>
              ))}
              <button className="button-secondary add-milestone" type="button" onClick={agregarHito} disabled={hitosForm.length >= 20}>
                <span aria-hidden="true">+</span> Añadir otro hito
              </button>
            </div>
            <div className="form-footer">
              <p>Los metadatos y archivos se almacenan en IPFS.</p>
              <button className="button-primary" type="submit" disabled={!cuenta}>
                {cuenta ? "Publicar campaña" : "Conecta tu wallet para publicar"}
                <span aria-hidden="true">↗</span>
              </button>
            </div>
          </form>
        </section>

        <section className="campaigns-section">
          <div className="section-heading">
            <div>
              <p className="eyebrow">DESCUBRE Y PARTICIPA</p>
              <h2>Campañas de la comunidad <span className="campaign-count">{campanas.length}</span></h2>
            </div>
            <span className="section-number">02</span>
          </div>
          {campanas.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon" aria-hidden="true">↗</span>
              <h3>Aquí empiezan las grandes ideas</h3>
              <p>Aún no hay campañas para mostrar. ¡Sé la primera persona en lanzar una!</p>
            </div>
          ) : null}

          {campanas.map((x) => {
            const indice = x.siguiente;
            const hitoActual = x.hitos[indice];
            const progreso = x.c.objetivo.isZero()
              ? 0
              : Math.min(100, Number(x.c.recaudado.mul(100).div(x.c.objetivo).toString()));
            const esCreador = x.c.creador.toLowerCase() === cuenta;
            const usuarioEsFinanciador = !x.aporteUsuario.isZero();
            const puedeVotar = hitoActual
              && x.estado === "Exitosa"
              && hitoActual.cidEvidencia
              && !hitoActual.votacionFinalizada
              && !hitoActual.haVotado
              && usuarioEsFinanciador;
            const fechaVotacion = hitoActual && aNumero(hitoActual.fechaLimiteVotacion);
            const votacionAbierta = hitoActual
              && hitoActual.cidEvidencia
              && !hitoActual.votacionFinalizada
              && Date.now() < fechaVotacion * 1000;

            return (
              <article className={`card campaign-card${x.meta.imagen ? " has-image" : ""}`} key={x.id}>
                {x.meta.imagen && <img className="campaign-image" src={GATEWAY + x.meta.imagen} alt={`Portada de ${x.meta.titulo}`} />}
                <div className="campaign-card-content">
                  <div className="campaign-title-row">
                    <div>
                      <p className="campaign-id">CAMPAÑA #{x.id}</p>
                      <h3>{x.meta.titulo}</h3>
                    </div>
                    <span className={`status-badge status-${x.estado.toLowerCase()}`}>{x.estado}</span>
                  </div>
                  <p className="campaign-description">{x.meta.descripcion}</p>
                  <div className="funding-summary">
                    <div>
                      <strong>{ethers.utils.formatEther(x.c.recaudado)} <small>ETH</small></strong>
                      <span>de {ethers.utils.formatEther(x.c.objetivo)} ETH recaudados</span>
                    </div>
                    <strong className="funding-percent">{progreso}%</strong>
                  </div>
                  <div className="progress-track" role="progressbar" aria-label={`Progreso de financiación de ${x.meta.titulo}`}
                    aria-valuenow={progreso} aria-valuemin="0" aria-valuemax="100">
                    <span style={{ width: `${progreso}%` }} />
                  </div>
                  <div className="campaign-meta">
                    <span>Finaliza {new Date(aNumero(x.c.fechaLimite) * 1000).toLocaleDateString()}</span>
                    {hitoActual && <span>Siguiente hito: {hitoActual.nombre}</span>}
                  </div>
                  <p className="cid">CID: <a href={GATEWAY + x.cid} target="_blank" rel="noreferrer">{x.cid}</a></p>
                  <button className="button-secondary" onClick={() => verificar(x.cid)}>Comprobar en IPFS</button>

                  <h4>Hitos</h4>
                  <ol className="hitos-lista">
                    {x.hitos.map((hito, i) => (
                      <li key={i}>
                        <div>
                          <b>{hito.nombre}</b> · {hito.porcentaje}% del objetivo
                          {hito.aprobado && <span> · Aprobado</span>}
                          {hito.votacionFinalizada && !hito.aprobado && <span> · Rechazado</span>}
                          {hito.cidEvidencia && (
                            <>
                              <p className="cid">Evidencia IPFS: <a href={GATEWAY + hito.cidEvidencia}
                                target="_blank" rel="noreferrer">{hito.cidEvidencia}</a></p>
                              {mostrarEvidencias(hito)}
                              <p>
                                A favor: {ethers.utils.formatEther(hito.votosFavor)} ETH ·
                                En contra: {ethers.utils.formatEther(hito.votosContra)} ETH
                              </p>
                            </>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>

                  {x.estado === "Activa" && (
                    <div className="fila">
                      <input placeholder="ETH a aportar" value={importes[x.id] || ""}
                        onChange={(e) => setImportes({ ...importes, [x.id]: e.target.value })} />
                      <button onClick={() => enviar("Contribuir", (k) =>
                        k.contribuir(x.id, { value: ethers.utils.parseEther(importes[x.id] || "0") }))}>
                        Contribuir
                      </button>
                    </div>
                  )}

                  {x.estado === "Exitosa" && hitoActual && esCreador && !hitoActual.cidEvidencia && (
                    <div className="evidence-panel">
                      <h4>Publicar evidencias de «{hitoActual.nombre}»</h4>
                      <p>Adjunta documentos, imágenes u otras pruebas. Se guardarán en IPFS.</p>
                      <input type="file" multiple
                        onChange={(e) => setEvidencias({ ...evidencias, [x.id]: e.target.files })} />
                      <button onClick={() => publicarEvidencia(x.id, indice)}>Subir evidencias</button>
                    </div>
                  )}

                  {puedeVotar && votacionAbierta && (
                    <div className="fila">
                      <button onClick={() => enviar("Votar a favor", (k) => k.votarHito(x.id, indice, true))}>
                        Aprobar hito
                      </button>
                      <button onClick={() => enviar("Votar en contra", (k) => k.votarHito(x.id, indice, false))}>
                        Rechazar hito
                      </button>
                    </div>
                  )}

                  {hitoActual && votacionAbierta && (
                    <p>Votación abierta hasta {new Date(fechaVotacion * 1000).toLocaleString()}.</p>
                  )}
                  {hitoActual && hitoActual.cidEvidencia && !hitoActual.votacionFinalizada && !votacionAbierta && (
                    <button onClick={() => enviar("Finalizar votación", (k) =>
                      k.finalizarVotacion(x.id, indice))}>Finalizar votación</button>
                  )}
                  {x.estado === "Exitosa" && hitoActual && hitoActual.aprobado && esCreador && (
                    <button onClick={() => enviar("Retirar fondos del hito", (k) =>
                      k.retirarFondos(x.id))}>Retirar fondos del hito</button>
                  )}

                  {(x.estado === "Fallida" || x.estado === "Rechazada")
                    && usuarioEsFinanciador && !x.reembolsoReclamado && (
                    <button onClick={() => enviar("Reclamar reembolso", (k) =>
                      k.reclamarReembolso(x.id))}>Reclamar reembolso</button>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      </main>
    </div>
  );
}

export default App;
