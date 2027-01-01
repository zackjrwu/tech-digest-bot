import './src/loadEnv.js';
import {
    prepare,
    startServer,
    handleManualDigest,
    startServices,
    notifyDeploy,
    registerShutdown,
} from './src/startup.js';

await prepare();
startServer();
await handleManualDigest();
startServices();
notifyDeploy();
registerShutdown();
