# Electron over Tauri for the desktop shell

Neuron runs in Electron, not Tauri. Electron pins its own browser engine, so the editor behaves the same on every macOS version, the whole app stays in TypeScript with direct file access, and PDF output is built in. Tauri is smaller and uses less memory, but it needs Rust, sends every file read across a serialised bridge, and runs the editor on whatever WebKit the Mac ships.

Tauri's launch time and memory were researched from published sources but never measured on our hardware.

## Consequences

An empty packaged Electron shell launches in about 550 ms warm on the reference Mac, of which 225 ms passes before any app code runs. The launch budget was therefore loosened from 500 ms to 800 ms, measured as a warm start. If the real app cannot meet 800 ms, measure Tauri before spending effort on tuning.
