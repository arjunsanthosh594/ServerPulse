import { loadConfig } from './config/env.js';
import { createApp } from './app.js';

const config = loadConfig();
const app = createApp({ config });

const server = app.listen(config.port, config.host, () => {
  console.log(
    `ServerPulse backend v${config.appVersion} listening on http://${config.host}:${config.port} (${config.nodeEnv})`
  );
});

function shutdown(signal) {
  console.log(`Received ${signal}. Shutting down ServerPulse backend...`);
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
