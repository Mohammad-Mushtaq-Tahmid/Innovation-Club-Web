// Start the web server:   node server.js     (or: npm start)
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`This project needs Node.js 22.13 or newer (you have ${process.versions.node}).\nInstall the current LTS from https://nodejs.org and try again.`);
  process.exit(1);
}

let createApp;
try { ({ createApp } = await import('./src/app.js')); }
catch (err) {
  if (err?.name !== 'ConfigError') throw err;
  console.error(`\n${err.message}`);                                  // a mistake in club.config.js: say exactly what to fix
  process.exit(1);
}
const app = createApp();
const production = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT ?? 3000);
// Local development listens on this computer only. Set HOST (or NODE_ENV=production) to accept outside connections.
const host = process.env.HOST ?? (production ? '0.0.0.0' : '127.0.0.1');

if (!app.locals.db.get('SELECT 1 AS x FROM admins')) {
  console.log('\n  No admin account yet. In a second terminal run:\n      npm run create-admin\n');
}
app.listen(port, host, () => console.log(`Innovation Club is running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`));
