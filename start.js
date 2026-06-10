const { spawn } = require('child_process');

function launch(name, file, color) {
  const p = spawn('node', [file], { cwd: __dirname });
  p.stdout.on('data', d => d.toString().trim().split('\n').forEach(l => console.log(`${color}[${name}]\x1b[0m ${l}`)));
  p.stderr.on('data', d => d.toString().trim().split('\n').forEach(l => console.error(`${color}[${name}]\x1b[0m \x1b[31m${l}\x1b[0m`)));
}

console.log('\n\x1b[1m\x1b[36m  🔧 QuickMechanic — Starting both apps...\x1b[0m\n');
console.log('  \x1b[36mCustomer\x1b[0m → http://localhost:3000');
console.log('  \x1b[35mAdmin   \x1b[0m → http://localhost:3001\n');

launch('CUSTOMER', 'customer/server.js', '\x1b[36m');
launch('ADMIN',    'admin/server.js',    '\x1b[35m');
