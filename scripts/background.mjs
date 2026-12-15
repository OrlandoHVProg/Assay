import { homedir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, writeFile, unlink, access, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const label = 'local.assay';
// Earlier labels: the service was local.ideasgenerator.barriovivo while the tool was called Barrio Vivo, and
// local.ideasgenerator.assay until the folder was renamed (2026-11-16). Installing or uninstalling clears both.
const oldLabels = ['local.ideasgenerator.assay', 'local.ideasgenerator.barriovivo'];
const agents = join(homedir(), 'Library', 'LaunchAgents');
const destination = join(agents, `${label}.plist`);
const retireOld = async () => {
  for (const old of oldLabels) {
    run(['bootout', `${target}/${old}`]);
    await unlink(join(agents, `${old}.plist`)).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
};
const target = `gui/${process.getuid()}`;
const action = process.argv[2];
const xml = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[character]));
const run = args => spawnSync('launchctl', args, { encoding: 'utf8' });

if (process.platform !== 'darwin') {
  console.error('Este ayudante es para macOS. En tu servidor puedes ejecutar npm start con su gestor de procesos.');
  process.exitCode = 1;
} else if (action === 'install') {
  await mkdir(dirname(destination), { recursive: true });
  await mkdir(join(root, 'data'), { recursive: true, mode: 0o700 });
  // Origins besides 127.0.0.1 that may use the panel, such as the tailnet address of `tailscale serve`: the ones in
  // ASSAY_ALLOWED_ORIGINS when it is set (empty clears them), otherwise the ones the installed service already had,
  // so installing again never drops them without saying so.
  const unxml = value => value.replace(/&(amp|lt|gt|quot|apos);/g, (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name]));
  const installed = await readFile(destination, 'utf8').then(text => text.match(/<key>ASSAY_ALLOWED_ORIGINS<\/key><string>([^<]*)<\/string>/)?.[1], () => undefined);
  const origins = (process.env.ASSAY_ALLOWED_ORIGINS ?? (installed === undefined ? '' : unxml(installed))).trim();
  const environment = origins ? `<key>EnvironmentVariables</key><dict><key>ASSAY_ALLOWED_ORIGINS</key><string>${xml(origins)}</string></dict>` : '';
  const content = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>${label}</string><key>ProgramArguments</key><array><string>${xml(process.execPath)}</string><string>${xml(join(root, 'scripts/background-process.mjs'))}</string></array><key>WorkingDirectory</key><string>${xml(root)}</string>${environment}<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>15</integer><key>StandardErrorPath</key><string>${xml(join(root, 'data/background-launcher.log'))}</string></dict></plist>\n`;
  await writeFile(destination, content, { mode: 0o600 });
  await retireOld();
  run(['bootout', `${target}/${label}`]);
  // macOS finishes unloading the previous service after `bootout` returns: loading the new one at once fails with
  // «Bootstrap failed: 5: Input/output error» and would leave Assay stopped. Try again for a few seconds.
  let result = run(['bootstrap', target, destination]);
  for (let attempt = 0; result.status !== 0 && attempt < 20; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    result = run(['bootstrap', target, destination]);
  }
  if (result.status !== 0) { console.error(result.stderr || 'macOS no pudo activar el servicio.'); process.exitCode = 1; }
  else console.log(`Assay se ejecuta en segundo plano y se iniciará al abrir tu sesión. Panel: http://127.0.0.1:4317${origins ? `. También desde: ${origins}` : ''}`);
} else if (action === 'uninstall') {
  await retireOld();
  run(['bootout', `${target}/${label}`]);
  await unlink(destination).catch(error => { if (error.code !== 'ENOENT') throw error; });
  console.log('Inicio automático desactivado. Tus datos y configuración se conservan.');
} else if (action === 'status') {
  const result = run(['print', `${target}/${label}`]);
  if (result.status === 0) console.log(result.stdout);
  else { try { await access(destination); console.log('El servicio está configurado, pero no está activo.'); } catch { console.log('El inicio automático no está instalado.'); } }
} else {
  console.log('Uso: npm run background:install | background:status | background:uninstall');
}
