//SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.30;

/*
 * Crowdfunding "todo o nada" + IPFS (Práctica 2, Ejercicio 2)
 *
 * Cada campaña guarda el CID de IPFS de sus metadatos (título, descripción, imagen).
 * Los datos pesados viven en IPFS; en Ethereum solo se almacena el hash (CID).
 *
 *  - Cualquiera crea una campaña con un objetivo (en wei) y una duración.
 *  - Los donantes aportan ETH mientras la campaña esté activa.
 *  - Si al vencer el plazo se alcanzó el objetivo, el creador publica evidencias de cada hito.
 *  - Los financiadores votan cada evidencia con peso proporcional a lo aportado.
 *  - El creador retira los fondos de hitos aprobados; los hitos rechazados habilitan
 *    el reembolso proporcional del saldo aún custodiado.
 *  - Si no se alcanzó, cada donante recupera exactamente lo que aportó.
 *
 * Nadie (ni el creador ni el desplegador) puede tocar los fondos fuera de estas reglas.
 */
contract CrowdfundingIPFS {

    // ───────────── Errores personalizados (más baratos que cadenas de texto) ─────────────
    error CampanaInexistente();
    error ObjetivoInvalido();
    error DuracionInvalida();
    error AportacionInvalida();
    error CampanaCerrada();
    error CampanaActiva();
    error NoEsCreador();
    error ObjetivoNoAlcanzado();
    error ObjetivoAlcanzado();
    error YaRetirada();
    error SinAportacion();
    error TransferenciaFallida();
    error CidInvalido();
    error HitosInvalidos();
    error HitosCompletados();
    error EvidenciaInvalida();
    error EvidenciaNoDisponible();
    error VotacionCerrada();
    error VotacionActiva();
    error YaVoto();
    error NoEsFinanciador();
    error HitoNoAprobado();
    error ReembolsoNoDisponible();
    error AbandonoNoDisponible();

    // ───────────────────────────── Tipos de datos ─────────────────────────────
    // Enum: estados posibles de una campaña (0, 1, 2, 3)
    enum Estado {
        Activa,   // 0: plazo en curso
        Exitosa,  // 1: plazo vencido y objetivo alcanzado
        Fallida,  // 2: plazo vencido y objetivo no alcanzado
        Rechazada, // 3: un hito fue rechazado por los financiadores
        Cancelada // 4: cancelacion o abandono
    }

    // Struct empaquetada en 2 slots de almacenamiento (en vez de 5):
    //   slot 1: creador (20 B) + objetivo (12 B)                   = 32 B
    //   slot 2: recaudado (12 B) + fechaLimite (5 B) + retirada (1 B) = 18 B
    struct Campana {
        address creador;
        uint96 objetivo;
        uint96 recaudado;
        uint40 fechaLimite;
        bool retirada;
    }

    struct Hito {
        string nombre;
        uint8 porcentaje;
        bool retirado;
        string cidEvidencia;
        uint40 fechaLimiteVotacion;
        uint256 votosFavor;
        uint256 votosContra;
        bool votacionFinalizada;
        bool aprobado;
    }

    // ───────────────────────────── Constantes y variables de estado ─────────────────────────────
    // Las constantes ahorran gas y se escriben en mayúsculas
    uint40 public constant DURACION_MINIMA = 1 minutes;
    uint40 public constant DURACION_MAXIMA = 365 days;
    uint40 public constant DURACION_VOTACION = 7 days;
    uint40 public constant PLAZO_HITO = 30 days;

    uint256 public constant CID_MAX_LONGITUD = 100;
    uint256 public constant HITOS_MAX = 20;
    uint256 public constant HITO_NOMBRE_MAX_LONGITUD = 100;

    uint256 public totalCampanas;

    // id de campaña => datos de la campaña
    mapping(uint256 => Campana) private campanas;

    // id de campaña => CID de IPFS con los metadatos (inmutable una vez creada)
    mapping(uint256 => string) public cidCampana;
    mapping(uint256 => Hito[]) private hitosCampana;
    mapping(uint256 => uint256) public siguienteHito;
    mapping(uint256 => uint256) private fondosRetirados;
    mapping(uint256 => mapping(uint256 => mapping(address => bool))) public votoRegistrado;
    mapping(uint256 => bool) public campanaRechazada;
    mapping(uint256 => bool) public campanaCancelada;
    mapping(uint256 => uint40) public fechaLimiteHito;
    mapping(uint256 => uint256) public saldoReembolsable;
    mapping(uint256 => uint256) public pesoReembolsable;
    mapping(uint256 => mapping(address => bool)) public reembolsoReclamado;

    // id de campaña => (donante => wei aportado)
    mapping(uint256 => mapping(address => uint256)) public aportaciones;

    // ──────────────────────────────── Eventos ─────────────────────────────────
    event CampanaCreada(uint256 indexed id, address indexed creador, uint96 objetivo, uint40 fechaLimite);
    event AportacionRealizada(uint256 indexed id, address indexed donante, uint256 monto);
    event FondosRetirados(uint256 indexed id, address indexed creador, uint256 monto);
    event HitoRetirado(uint256 indexed id, uint256 indexed indice, string nombre, uint8 porcentaje, uint256 monto);
    event EvidenciaPublicada(uint256 indexed id, uint256 indexed indice, string cid, uint40 fechaLimiteVotacion);
    event VotoEmitido(uint256 indexed id, uint256 indexed indice, address indexed financiador, bool aprobar, uint256 peso);
    event VotacionFinalizada(uint256 indexed id, uint256 indexed indice, bool aprobado, uint256 votosFavor, uint256 votosContra);
    event ReembolsoHitoRechazado(uint256 indexed id, address indexed financiador, uint256 monto);
    event CampanaCancelada(uint256 indexed id, address indexed solicitante, uint256 saldo);
    event ReembolsoRealizado(uint256 indexed id, address indexed donante, uint256 monto);

    // ──────────────────────────── Funciones que modifican el estado ────────────────────────────

    /// @param _objetivo Meta de recaudación en wei.
    /// @param _duracion Duración en segundos (entre 1 minuto y 365 días).
    /// @param _cid CID de IPFS de los metadatos de la campaña (no vacío, máx. 100 bytes).
    /// @param _nombresHitos Nombres de las fases del proyecto.
    /// @param _porcentajesHitos Porcentaje del objetivo asignado a cada fase; deben sumar 100.
    function crearCampana(
        uint96 _objetivo,
        uint40 _duracion,
        string calldata _cid,
        string[] calldata _nombresHitos,
        uint8[] calldata _porcentajesHitos
    ) external returns (uint256 id) {
        if (_objetivo == 0) revert ObjetivoInvalido();
        if (_duracion < DURACION_MINIMA || _duracion > DURACION_MAXIMA) revert DuracionInvalida();

        uint256 longitud = bytes(_cid).length;
        if (longitud == 0 || longitud > CID_MAX_LONGITUD) revert CidInvalido();
        uint256 numeroHitos = _nombresHitos.length;
        if (numeroHitos == 0 || numeroHitos > HITOS_MAX || numeroHitos != _porcentajesHitos.length) {
            revert HitosInvalidos();
        }

        uint256 sumaPorcentajes;
        for (uint256 i = 0; i < numeroHitos; i++) {
            uint256 longitudNombre = bytes(_nombresHitos[i]).length;
            if (longitudNombre == 0 || longitudNombre > HITO_NOMBRE_MAX_LONGITUD || _porcentajesHitos[i] == 0) {
                revert HitosInvalidos();
            }
            sumaPorcentajes += _porcentajesHitos[i];
        }
        if (sumaPorcentajes != 100) revert HitosInvalidos();

        // Conversión explícita (typecasting) del timestamp a uint40
        uint40 limite = uint40(block.timestamp) + _duracion;

        // totalCampanas no puede desbordar en la práctica
        unchecked {
            id = ++totalCampanas;
        }

        campanas[id] = Campana(msg.sender, _objetivo, 0, limite, false);
        cidCampana[id] = _cid;
        fechaLimiteHito[id] = limite + PLAZO_HITO;
        for (uint256 i = 0; i < numeroHitos; i++) {
            hitosCampana[id].push(Hito(_nombresHitos[i], _porcentajesHitos[i], false, "", 0, 0, 0, false, false));
        }

        emit CampanaCreada(id, msg.sender, _objetivo, limite);
    }

    /// @notice Aporta ETH a una campaña activa.
    function contribuir(uint256 _id) external payable {
        Campana memory c = _cargarCampana(_id);
        if (campanaCancelada[_id] || block.timestamp >= c.fechaLimite) revert CampanaCerrada();
        if (msg.value == 0 || msg.value > type(uint96).max) revert AportacionInvalida();

        // El cast a uint96 es seguro por el control anterior; la suma sigue
        // protegida por el chequeo de overflow de Solidity 0.8.
        campanas[_id].recaudado = c.recaudado + uint96(msg.value);

        // No puede desbordar: aportaciones[_id][x] <= recaudado <= uint96.max
        unchecked {
            aportaciones[_id][msg.sender] += msg.value;
        }

        emit AportacionRealizada(_id, msg.sender, msg.value);
    }

    /// @notice El creador retira secuencialmente los fondos asignados a cada hito.
    function retirarFondos(uint256 _id) external {
        Campana memory c = _cargarCampana(_id);
        if (msg.sender != c.creador) revert NoEsCreador();
        if (campanaRechazada[_id] || campanaCancelada[_id]) revert ReembolsoNoDisponible();
        if (block.timestamp < c.fechaLimite) revert CampanaActiva();
        if (!_objetivoAlcanzado(c)) revert ObjetivoNoAlcanzado();
        uint256 indice = siguienteHito[_id];
        if (indice >= hitosCampana[_id].length) revert HitosCompletados();
        Hito storage hito = hitosCampana[_id][indice];
        if (!hito.aprobado) revert HitoNoAprobado();

        uint256 monto;
        if (indice + 1 == hitosCampana[_id].length) {
            // El último hito absorbe el redondeo y cualquier exceso sobre el objetivo.
            monto = uint256(c.recaudado) - fondosRetirados[_id];
        } else {
            monto = uint256(c.objetivo) * hito.porcentaje / 100;
        }

        hito.retirado = true;
        fondosRetirados[_id] += monto;
        siguienteHito[_id] = indice + 1;
        fechaLimiteHito[_id] = uint40(block.timestamp) + PLAZO_HITO;
        if (indice + 1 == hitosCampana[_id].length) campanas[_id].retirada = true;

        emit FondosRetirados(_id, msg.sender, monto);
        emit HitoRetirado(_id, indice, hito.nombre, hito.porcentaje, monto);

        (bool ok, ) = msg.sender.call{value: monto}("");
        if (!ok) revert TransferenciaFallida();
    }

    /// @notice El creador publica evidencias IPFS para el siguiente hito de una campaña exitosa.
    function publicarEvidencia(uint256 _id, string calldata _cid) external {
        Campana memory c = _cargarCampana(_id);
        if (msg.sender != c.creador) revert NoEsCreador();
        if (campanaRechazada[_id] || campanaCancelada[_id]) revert ReembolsoNoDisponible();
        if (block.timestamp < c.fechaLimite) revert CampanaActiva();
        if (!_objetivoAlcanzado(c)) revert ObjetivoNoAlcanzado();

        uint256 indice = siguienteHito[_id];
        if (indice >= hitosCampana[_id].length) revert HitosCompletados();
        Hito storage hito = hitosCampana[_id][indice];
        if (bytes(_cid).length == 0 || bytes(_cid).length > CID_MAX_LONGITUD) revert EvidenciaInvalida();
        if (bytes(hito.cidEvidencia).length != 0 || hito.votacionFinalizada) revert EvidenciaInvalida();

        if (block.timestamp >= fechaLimiteHito[_id]) revert AbandonoNoDisponible();
        uint40 limiteVotacion = uint40(block.timestamp) + DURACION_VOTACION;
        hito.cidEvidencia = _cid;
        hito.fechaLimiteVotacion = limiteVotacion;
        emit EvidenciaPublicada(_id, indice, _cid, limiteVotacion);
    }

    /// @notice Los financiadores votan con peso proporcional a su aportación total.
    function votarHito(uint256 _id, uint256 _indice, bool _aprobar) external {
        _cargarCampana(_id);
        if (campanaCancelada[_id] || campanaRechazada[_id] || _indice != siguienteHito[_id]) revert EvidenciaNoDisponible();
        Hito storage hito = hitosCampana[_id][_indice];
        if (bytes(hito.cidEvidencia).length == 0) revert EvidenciaNoDisponible();
        if (hito.votacionFinalizada || block.timestamp >= hito.fechaLimiteVotacion) revert VotacionCerrada();
        if (votoRegistrado[_id][_indice][msg.sender]) revert YaVoto();

        uint256 peso = aportaciones[_id][msg.sender];
        if (peso == 0) revert NoEsFinanciador();
        votoRegistrado[_id][_indice][msg.sender] = true;
        if (_aprobar) {
            hito.votosFavor += peso;
        } else {
            hito.votosContra += peso;
        }
        emit VotoEmitido(_id, _indice, msg.sender, _aprobar, peso);
    }

    /// @notice Cierra la votación después de siete días; un rechazo habilita el reembolso proporcional.
    function finalizarVotacion(uint256 _id, uint256 _indice) external {
        Campana memory c = _cargarCampana(_id);
        if (campanaCancelada[_id] || _indice != siguienteHito[_id]) revert EvidenciaNoDisponible();
        Hito storage hito = hitosCampana[_id][_indice];
        if (bytes(hito.cidEvidencia).length == 0) revert EvidenciaNoDisponible();
        if (hito.votacionFinalizada) revert VotacionCerrada();
        if (block.timestamp < hito.fechaLimiteVotacion) revert VotacionActiva();

        hito.votacionFinalizada = true;
        hito.aprobado = hito.votosFavor > hito.votosContra;
        if (!hito.aprobado) {
            campanaRechazada[_id] = true;
            saldoReembolsable[_id] = uint256(c.recaudado) - fondosRetirados[_id];
            pesoReembolsable[_id] = c.recaudado;
        }
        emit VotacionFinalizada(_id, _indice, hito.aprobado, hito.votosFavor, hito.votosContra);
    }

    /// @notice El creador cancela; un financiador puede cancelar por abandono.
    /// @dev El plazo se renueva tras cada retirada. Una votacion abierta debe terminar.
    function cancelarCampana(uint256 _id) external {
        Campana memory c = _cargarCampana(_id);
        if (campanaCancelada[_id] || campanaRechazada[_id]) revert ReembolsoNoDisponible();
        if (c.retirada) revert HitosCompletados();
        // No reiniciar el saldo de campanas fallidas que ya permiten reembolsos.
        if (block.timestamp >= c.fechaLimite && !_objetivoAlcanzado(c)) revert ObjetivoNoAlcanzado();
        if (msg.sender != c.creador) {
            if (aportaciones[_id][msg.sender] == 0) revert NoEsFinanciador();
            if (block.timestamp < fechaLimiteHito[_id]) revert AbandonoNoDisponible();
            Hito storage h = hitosCampana[_id][siguienteHito[_id]];
            if (bytes(h.cidEvidencia).length != 0 && !h.votacionFinalizada
                && block.timestamp < h.fechaLimiteVotacion) revert VotacionActiva();
        }
        campanaCancelada[_id] = true;
        saldoReembolsable[_id] = uint256(c.recaudado) - fondosRetirados[_id];
        pesoReembolsable[_id] = c.recaudado;
        emit CampanaCancelada(_id, msg.sender, saldoReembolsable[_id]);
    }

    /// @notice Reclama el reembolso tras un hito rechazado o una campaña fallida.
    function reclamarReembolso(uint256 _id) external {
        Campana memory c = _cargarCampana(_id);
        uint256 monto = aportaciones[_id][msg.sender];
        if (monto == 0) revert SinAportacion();

        if (campanaRechazada[_id] || campanaCancelada[_id]) {
            if (reembolsoReclamado[_id][msg.sender] || pesoReembolsable[_id] == 0) {
                revert ReembolsoNoDisponible();
            }
            reembolsoReclamado[_id][msg.sender] = true;
            uint256 pesoPendiente = pesoReembolsable[_id];
            monto = monto == pesoPendiente
                ? saldoReembolsable[_id]
                : saldoReembolsable[_id] * monto / pesoPendiente;
            pesoReembolsable[_id] = pesoPendiente - aportaciones[_id][msg.sender];
            saldoReembolsable[_id] -= monto;
            if (campanaRechazada[_id]) emit ReembolsoHitoRechazado(_id, msg.sender, monto);
            else emit ReembolsoRealizado(_id, msg.sender, monto);
        } else {
            if (block.timestamp < c.fechaLimite) revert CampanaActiva();
            if (_objetivoAlcanzado(c)) revert ObjetivoAlcanzado();
            // Efectos antes de interacción → protege contra reentrancia
            aportaciones[_id][msg.sender] = 0;
            emit ReembolsoRealizado(_id, msg.sender, monto);
        }

        (bool ok, ) = msg.sender.call{value: monto}("");
        if (!ok) revert TransferenciaFallida();
    }

    // ───────────────────────────── Funciones de solo lectura (view) ─────────────────────────────

    function obtenerCampana(uint256 _id) external view returns (Campana memory) {
        return _cargarCampana(_id);
    }

    function totalHitos(uint256 _id) external view returns (uint256) {
        _cargarCampana(_id);
        return hitosCampana[_id].length;
    }

    function obtenerHito(uint256 _id, uint256 _indice) external view returns (Hito memory) {
        _cargarCampana(_id);
        if (_indice >= hitosCampana[_id].length) revert HitosInvalidos();
        return hitosCampana[_id][_indice];
    }

    function estado(uint256 _id) external view returns (Estado) {
        Campana memory c = _cargarCampana(_id);
        if (campanaCancelada[_id]) return Estado.Cancelada;
        if (campanaRechazada[_id]) return Estado.Rechazada;
        if (block.timestamp < c.fechaLimite) return Estado.Activa;
        return _objetivoAlcanzado(c) ? Estado.Exitosa : Estado.Fallida;
    }

    /// @notice Cantidad total de wei custodiada por el contrato.
    function saldoContrato() external view returns (uint256) {
        return address(this).balance;
    }

    // ───────────────────────────── Funciones privadas (prefijo _) ─────────────────────────────

    // Lee la campaña (2 SLOAD) y comprueba que existe
    function _cargarCampana(uint256 _id) private view returns (Campana memory c) {
        c = campanas[_id];
        if (c.creador == address(0)) revert CampanaInexistente();
    }

    // pure: solo depende de sus parámetros, no lee el estado del contrato
    function _objetivoAlcanzado(Campana memory _c) private pure returns (bool) {
        return _c.recaudado >= _c.objetivo;
    }
}