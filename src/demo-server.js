// `npm run demo`: Oberfläche mit ausgedachten Bahndaten (Flixbus ist echt).
process.env.REISE_DEMO = '1';
await import('./server.js');
