// Enforces the module boundaries of docs/architecture.md. Keys are packages; values are the only
// packages they may import. Everything else is forbidden.
const allowed = {
  binary: [],
  emulator: ["binary"],
  trace: ["emulator", "binary"],
  debuginfo: ["binary"],
  toolchain: ["binary"],
  "datapath-model": ["trace"],
  viz: ["trace", "datapath-model", "debuginfo"],
  "ui-kit": [],
};
const all = Object.keys(allowed);

module.exports = {
  forbidden: [
    ...all.map((pkg) => ({
      name: `boundary-${pkg}`,
      comment: `packages/${pkg} may only depend on: ${allowed[pkg].join(", ") || "nothing inside this repo"}`,
      severity: "error",
      from: { path: `^packages/${pkg}/` },
      to: { path: `^packages/(${all.filter((p) => p !== pkg && !allowed[pkg].includes(p)).join("|")})/` },
    })),
    {
      name: "no-app-imports-from-packages",
      severity: "error",
      from: { path: "^packages/" },
      to: { path: "^apps/" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsConfig: { fileName: "tsconfig.base.json" },
    tsPreCompilationDeps: true,
  },
};
