// Throwaway bench. Prints one JSON line of timings, then quits.
const { app, BrowserWindow, ipcMain } = require('electron')
const fs = require('fs')
const path = require('path')

const vault = process.env.BENCH_VAULT
const t0 = process.getCreationTime() // ms since epoch, process start
const out = { electron: process.versions.electron, mainStartMs: Date.now() - t0 }

const memMB = () =>
  Math.round(app.getAppMetrics().reduce((kb, p) => kb + p.memory.workingSetSize, 0) / 1024)
const visible = (name) => !name.startsWith('.')

ipcMain.handle('list', () =>
  fs.readdirSync(vault, { withFileTypes: true })
    .filter((e) => visible(e.name))
    .map((e) => e.name),
)

ipcMain.on('ready', async () => {
  out.launchMs = Date.now() - t0 // cold start to a painted, focused Explorer
  await new Promise((r) => setTimeout(r, 5000))
  out.idleMemMB = memMB()
  out.processes = app.getAppMetrics().map((p) => `${p.type}:${Math.round(p.memory.workingSetSize / 1024)}`)

  let t = performance.now()
  const entries = fs.readdirSync(vault, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.md') && !e.parentPath.split(path.sep).some((s) => s.startsWith('.')))
  out.listMs = Math.round(performance.now() - t)
  t = performance.now()
  const notes = entries.map((e) => {
    const p = path.join(e.parentPath, e.name)
    return [p, fs.statSync(p).mtimeMs]
  })
  out.statMs = Math.round(performance.now() - t)
  out.notes = notes.length

  t = performance.now()
  const probe = path.join(vault, 'bench-probe.md')
  const seen = new Promise((r) => {
    const w = fs.watch(vault, { recursive: true }, (_ev, file) => {
      if (file === 'bench-probe.md') { w.close(); r() }
    })
  })
  out.watchStartMs = +(performance.now() - t).toFixed(2)
  await new Promise((r) => setTimeout(r, 200)) // let the watch settle before probing
  t = performance.now()
  fs.writeFileSync(probe, 'x')
  await seen
  out.watchEventMs = Math.round(performance.now() - t)
  fs.rmSync(probe)

  out.memAfterScanMB = memMB()
  console.log('BENCH ' + JSON.stringify(out))
  app.quit()
})

app.whenReady().then(() => {
  out.appReadyMs = Date.now() - t0
  const win = new BrowserWindow({
    width: 1100,
    height: 800,
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  })
  win.loadFile('index.html')
})
