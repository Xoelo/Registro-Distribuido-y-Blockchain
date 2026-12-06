// El despliegue configurado en Sepolia (0x6ff8...88ff) usa crearCampana
// con tres argumentos. CrowdfundingIPFS.json corresponde a la versión con hitos.
import crowdfunding from "./abis/IpfsStorage.json";

const abis = {
  crowdfunding: crowdfunding,
};

export default abis;
