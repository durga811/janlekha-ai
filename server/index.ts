import { buildApp } from './app.ts';
import { port } from './config.ts';

const app = await buildApp();
const address = await app.listen({ port, host: process.env.HOST || '127.0.0.1' });
console.log('janLekha is running at ' + address);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app.close(); });
