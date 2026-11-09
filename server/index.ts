import { createApp } from './app';
import { config } from './config';

const app = createApp();

app.listen(config.port, '127.0.0.1', () => {
  console.log(`release-readiness API listening on http://localhost:${config.port} (${config.nodeEnv})`);
});
