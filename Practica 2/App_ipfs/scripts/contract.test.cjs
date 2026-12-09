// Run: node --test scripts/contract.test.cjs
// Requires solc@0.8.30 and ganache@7.9.2 in CROWDFUNDING_TEST_TOOLS/node_modules
// or in the temporary crowdfunding-verification-tools directory. No Sepolia transactions.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const toolsPath = process.env.CROWDFUNDING_TEST_TOOLS || path.join(process.env.TEMP || '/tmp', 'crowdfunding-verification-tools');
const solc = require(path.join(toolsPath, 'node_modules/solc'));
const ganache = require(path.join(toolsPath, 'node_modules/ganache'));
const { ethers } = require('ethers');
const source = fs.readFileSync(path.join(__dirname, '../src/Contrato.sol'), 'utf8');
const output = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'Contrato.sol': { content: source } },
  settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'shanghai', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } })));
const errors = (output.errors || []).filter(e => e.severity === 'error');
assert.equal(errors.length, 0, errors.map(e => e.formattedMessage).join('\n'));
const artifact = output.contracts['Contrato.sol'].CrowdfundingIPFS;
const chain = ganache.provider({ logging: { quiet: true }, chain: { hardfork: 'shanghai' }, wallet: { totalAccounts: 5 } });
const provider = new ethers.providers.Web3Provider(chain);
provider.pollingInterval = 10;
const eth = ethers.utils.parseEther;
let accounts;
async function fixture() {
  accounts ||= await provider.listAccounts();
  const [a, b, c, d] = accounts.map(x => provider.getSigner(x));
  const k = await new ethers.ContractFactory(artifact.abi, artifact.evm.bytecode.object, a).deploy();
  await k.deployed();
  return { k, a, b, c, d };
}
async function send(promise) { return (await promise).wait(); }
async function advance(seconds) { await chain.request({ method: 'evm_increaseTime', params: [seconds] }); await chain.request({ method: 'evm_mine', params: [] }); }
async function reject(promise, name) {
  await assert.rejects(promise, e => JSON.stringify(e).includes(ethers.utils.id(name + '()').slice(0, 10)), name);
}
async function funded() {
  const f = await fixture();
  await send(f.k.crearCampana(eth('0.003'), 120, 'cid-meta', ['Uno', 'Dos'], [50, 50]));
  await send(f.k.connect(f.b).contribuir(1, { value: eth('0.002') }));
  await send(f.k.connect(f.c).contribuir(1, { value: eth('0.001') }));
  return f;
}
async function evidence(f) { await advance(121); await send(f.k.publicarEvidencia(1, 'cid-evidencia')); }
async function close(f, index = 0) { await advance(7 * 86400 + 1); await send(f.k.finalizarVotacion(1, index)); }
function amount(receipt, event) { return receipt.events.find(e => e.event === event).args.monto; }
async function refund(k, signer, expected, event) {
  const address = await signer.getAddress();
  const balance = async () => ethers.BigNumber.from(await provider.send('eth_getBalance', [address, 'latest']));
  const before = await balance();
  const receipt = await send(k.connect(signer).reclamarReembolso(1));
  const gas = receipt.gasUsed.mul(receipt.effectiveGasPrice);
  assert((await balance()).add(gas).sub(before).eq(expected), 'recipient balance must include the refund minus gas');
  assert(amount(receipt, event).eq(expected));
  return receipt;
}
after(async () => { await chain.disconnect(); });

test('Solidity compiles and the configured ABI matches every function and event', () => {
  const configured = require('../src/contracts/src/abis/CrowdfundingIPFS.json');
  const expected = new ethers.utils.Interface(artifact.abi), actual = new ethers.utils.Interface(configured);
  assert.deepEqual(Object.keys(actual.functions).sort(), Object.keys(expected.functions).sort());
  assert.deepEqual(Object.keys(actual.events).sort(), Object.keys(expected.events).sort());
  for (const key of Object.keys(expected.functions)) {
    assert.deepEqual(actual.functions[key].outputs.map(x => x.format('full')), expected.functions[key].outputs.map(x => x.format('full')));
  }
});
test('creation validates goal, duration, CID, names, count and sum of percentages', async () => {
  const { k } = await fixture();
  for (const [args, error] of [
    [[0, 120, 'cid', ['Uno'], [100]], 'ObjetivoInvalido'],
    [[1, 59, 'cid', ['Uno'], [100]], 'DuracionInvalida'],
    [[1, 31536001, 'cid', ['Uno'], [100]], 'DuracionInvalida'],
    [[1, 120, '', ['Uno'], [100]], 'CidInvalido'],
    [[1, 120, 'x'.repeat(101), ['Uno'], [100]], 'CidInvalido'],
    [[1, 120, 'cid', [], []], 'HitosInvalidos'],
    [[1, 120, 'cid', [''], [100]], 'HitosInvalidos'],
    [[1, 120, 'cid', ['Uno'], [50]], 'HitosInvalidos'],
    [[1, 120, 'cid', ['Uno', 'Dos'], [100]], 'HitosInvalidos'],
    [[1, 120, 'cid', Array(21).fill('Uno'), Array(21).fill(1)], 'HitosInvalidos'],
  ]) await reject(k.callStatic.crearCampana(...args), error);
  await send(k.crearCampana(1, 60, 'cid', ['Uno'], [100]));
  assert.equal((await k.totalCampanas()).toNumber(), 1);
  assert.equal((await k.totalHitos(1)).toNumber(), 1);
});
test('reaching the goal stays active until the deadline, then becomes successful', async () => {
  const f = await funded();
  assert.equal(await f.k.estado(1), 0);
  await reject(f.k.connect(f.b).callStatic.contribuir(1, { value: 0 }), 'AportacionInvalida');
  await reject(f.k.callStatic.publicarEvidencia(1, 'cid'), 'CampanaActiva');
  await advance(121);
  assert.equal(await f.k.estado(1), 1);
  await reject(f.k.connect(f.b).callStatic.contribuir(1, { value: 1 }), 'CampanaCerrada');
});
test('evidence requires the creator and is immutable for the current milestone', async () => {
  const f = await funded(); await advance(121);
  await reject(f.k.connect(f.b).callStatic.publicarEvidencia(1, 'cid'), 'NoEsCreador');
  await reject(f.k.callStatic.publicarEvidencia(1, ''), 'EvidenciaInvalida');
  await send(f.k.publicarEvidencia(1, 'cid'));
  assert.equal((await f.k.obtenerHito(1, 0)).cidEvidencia, 'cid');
  await reject(f.k.callStatic.publicarEvidencia(1, 'replacement'), 'EvidenciaInvalida');
});
test('votes carry contributed ETH, reject non-donors and prevent double voting', async () => {
  const f = await funded(); await evidence(f);
  await reject(f.k.connect(f.d).callStatic.votarHito(1, 0, true), 'NoEsFinanciador');
  await send(f.k.connect(f.b).votarHito(1, 0, true));
  await send(f.k.connect(f.c).votarHito(1, 0, false));
  const h = await f.k.obtenerHito(1, 0);
  assert(h.votosFavor.eq(eth('0.002'))); assert(h.votosContra.eq(eth('0.001')));
  assert.equal(await f.k.votoRegistrado(1, 0, accounts[1]), true);
  await reject(f.k.connect(f.b).callStatic.votarHito(1, 0, false), 'YaVoto');
  await reject(f.k.callStatic.finalizarVotacion(1, 0), 'VotacionActiva');
  await close(f);
  assert.equal((await f.k.obtenerHito(1, 0)).aprobado, true);
  await reject(f.k.connect(f.c).callStatic.votarHito(1, 0, true), 'VotacionCerrada');
  await reject(f.k.callStatic.finalizarVotacion(1, 0), 'VotacionCerrada');
});
test('withdrawal requires approval and creator; approved milestones release funds sequentially', async () => {
  const f = await funded(); await evidence(f);
  await reject(f.k.callStatic.retirarFondos(1), 'HitoNoAprobado');
  await send(f.k.connect(f.b).votarHito(1, 0, true)); await close(f);
  await reject(f.k.connect(f.b).callStatic.retirarFondos(1), 'NoEsCreador');
  const receipt = await send(f.k.retirarFondos(1));
  assert(amount(receipt, 'HitoRetirado').eq(eth('0.0015')));
  assert.equal((await f.k.siguienteHito(1)).toNumber(), 1);
  assert.equal((await f.k.obtenerHito(1, 0)).retirado, true);
  await reject(f.k.callStatic.retirarFondos(1), 'HitoNoAprobado');
  await send(f.k.publicarEvidencia(1, 'cid-dos'));
  await send(f.k.connect(f.b).votarHito(1, 1, true)); await close(f, 1);
  await send(f.k.retirarFondos(1));
  assert.equal((await f.k.obtenerCampana(1)).retirada, true);
  assert((await f.k.saldoContrato()).isZero());
  await reject(f.k.callStatic.retirarFondos(1), 'HitosCompletados');
});
test('rejected milestone returns the entire remaining pool and prevents repeat refunds', async () => {
  const f = await funded(); await evidence(f);
  await send(f.k.connect(f.b).votarHito(1, 0, false)); await close(f);
  assert.equal(await f.k.estado(1), 3);
  await refund(f.k, f.b, eth('0.002'), 'ReembolsoHitoRechazado');
  await refund(f.k, f.c, eth('0.001'), 'ReembolsoHitoRechazado');
  assert((await f.k.saldoContrato()).isZero());
  await reject(f.k.connect(f.b).callStatic.reclamarReembolso(1), 'ReembolsoNoDisponible');
  await reject(f.k.callStatic.retirarFondos(1), 'ReembolsoNoDisponible');
});
test('rejection after a withdrawal refunds only the unspent pool, in either claim order', async () => {
  for (const reverse of [false, true]) {
    const f = await funded(); await evidence(f);
    await send(f.k.connect(f.b).votarHito(1, 0, true)); await close(f); await send(f.k.retirarFondos(1));
    await send(f.k.publicarEvidencia(1, 'cid-dos'));
    await send(f.k.connect(f.b).votarHito(1, 1, false)); await close(f, 1);
    const claims = [[f.b, '0.001'], [f.c, '0.0005']];
    if (reverse) claims.reverse();
    for (const [signer, value] of claims) await refund(f.k, signer, eth(value), 'ReembolsoHitoRechazado');
    assert((await f.k.saldoContrato()).isZero());
  }
});
test('ties and no votes reject the milestone', async () => {
  for (const tie of [false, true]) {
    const f = await fixture();
    await send(f.k.crearCampana(2, 60, 'cid', ['Uno'], [100]));
    await send(f.k.connect(f.b).contribuir(1, { value: 1 })); await send(f.k.connect(f.c).contribuir(1, { value: 1 }));
    await advance(61); await send(f.k.publicarEvidencia(1, 'cid'));
    if (tie) { await send(f.k.connect(f.b).votarHito(1, 0, true)); await send(f.k.connect(f.c).votarHito(1, 0, false)); }
    await close(f); assert.equal(await f.k.estado(1), 3);
  }
});
test('a failed campaign refunds donations exactly and only once', async () => {
  const f = await fixture();
  await send(f.k.crearCampana(eth('1'), 60, 'cid', ['Uno'], [100]));
  await send(f.k.connect(f.b).contribuir(1, { value: eth('0.1') }));
  await reject(f.k.connect(f.b).callStatic.reclamarReembolso(1), 'CampanaActiva');
  await advance(61); assert.equal(await f.k.estado(1), 2);
  await refund(f.k, f.b, eth('0.1'), 'ReembolsoRealizado');
  await reject(f.k.connect(f.b).callStatic.reclamarReembolso(1), 'SinAportacion');
  assert((await f.k.saldoContrato()).isZero());
});
test('rounding and excess funding leave no trapped wei after the last withdrawal', async () => {
  const f = await fixture();
  await send(f.k.crearCampana(3, 60, 'cid', ['Uno', 'Dos'], [50, 50]));
  await send(f.k.connect(f.b).contribuir(1, { value: 7 })); await advance(61);
  await send(f.k.publicarEvidencia(1, 'cid'));
  await send(f.k.connect(f.b).votarHito(1, 0, true)); await close(f);
  assert(amount(await send(f.k.retirarFondos(1)), 'HitoRetirado').eq(1));
  await send(f.k.publicarEvidencia(1, 'cid-dos'));
  await send(f.k.connect(f.b).votarHito(1, 1, true)); await close(f, 1);
  assert(amount(await send(f.k.retirarFondos(1)), 'HitoRetirado').eq(6));
  assert((await f.k.saldoContrato()).isZero());
});
test('nonexistent campaign and invalid milestone queries revert', async () => {
  const f = await funded();
  await reject(f.k.obtenerCampana(99), 'CampanaInexistente');
  await reject(f.k.obtenerHito(1, 2), 'HitosInvalidos');
});


test('creator cancellation during funding stops contributions and refunds once', async () => {
  const f = await funded();
  await send(f.k.cancelarCampana(1));
  assert.equal(await f.k.estado(1), 4);
  await reject(f.k.connect(f.b).callStatic.contribuir(1, { value: 1 }), 'CampanaCerrada');
  await reject(f.k.callStatic.cancelarCampana(1), 'ReembolsoNoDisponible');
  await refund(f.k, f.b, eth('0.002'), 'ReembolsoRealizado');
  await reject(f.k.connect(f.b).callStatic.reclamarReembolso(1), 'ReembolsoNoDisponible');
  await refund(f.k, f.c, eth('0.001'), 'ReembolsoRealizado');
  assert((await f.k.saldoContrato()).isZero());
});

test('cancellation after approval returns only the remaining pool and freezes voting', async () => {
  const f = await funded(); await evidence(f);
  await send(f.k.connect(f.b).votarHito(1, 0, true)); await close(f); await send(f.k.retirarFondos(1));
  await send(f.k.publicarEvidencia(1, 'cid-dos'));
  await send(f.k.cancelarCampana(1));
  await reject(f.k.callStatic.retirarFondos(1), 'ReembolsoNoDisponible');
  await reject(f.k.callStatic.publicarEvidencia(1, 'cid'), 'ReembolsoNoDisponible');
  await reject(f.k.connect(f.b).callStatic.votarHito(1, 1, true), 'EvidenciaNoDisponible');
  await reject(f.k.callStatic.finalizarVotacion(1, 1), 'EvidenciaNoDisponible');
  await refund(f.k, f.c, eth('0.0005'), 'ReembolsoRealizado');
  await refund(f.k, f.b, eth('0.001'), 'ReembolsoRealizado');
  assert((await f.k.saldoContrato()).isZero());
});

test('donors can recover abandoned funds after the milestone deadline', async () => {
  const f = await funded();
  await reject(f.k.connect(f.d).callStatic.cancelarCampana(1), 'NoEsFinanciador');
  await reject(f.k.connect(f.b).callStatic.cancelarCampana(1), 'AbandonoNoDisponible');
  await advance(120 + 30 * 86400);
  await reject(f.k.callStatic.publicarEvidencia(1, 'late'), 'AbandonoNoDisponible');
  await send(f.k.connect(f.b).cancelarCampana(1));
  await refund(f.k, f.b, eth('0.002'), 'ReembolsoRealizado');
  await refund(f.k, f.c, eth('0.001'), 'ReembolsoRealizado');
});

test('cancellation cannot reset the refund pool of a failed campaign', async () => {
  const f = await fixture();
  await send(f.k.crearCampana(10, 60, 'cid', ['Uno'], [100]));
  await send(f.k.connect(f.b).contribuir(1, { value: 1 })); await advance(61);
  await refund(f.k, f.b, 1, 'ReembolsoRealizado');
  await reject(f.k.callStatic.cancelarCampana(1), 'ObjetivoNoAlcanzado');
});
