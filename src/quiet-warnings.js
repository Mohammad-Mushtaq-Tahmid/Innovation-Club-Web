// Node 22 prints a one-time "SQLite is an experimental feature" notice. It is noise for this project
// (the API we use is stable), so hide that single message and leave every other warning alone.
process.removeAllListeners('warning');
process.on('warning', (w) => { if (!/SQLite/i.test(w.message)) console.warn(`${w.name}: ${w.message}`); });
