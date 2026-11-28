module.exports = {
  forbidden: [
    {
      name: "extension-cannot-import-backend",
      severity: "error",
      from: { path: "^apps/extension/" },
      to: { path: "^apps/backend/" },
    },
    {
      name: "contracts-cannot-import-apps",
      severity: "error",
      from: { path: "^packages/contracts/" },
      to: { path: "^apps/" },
    },
    {
      name: "backend-cannot-import-extension",
      severity: "error",
      from: { path: "^apps/backend/" },
      to: { path: "^apps/extension/" },
    },
  ],
  options: {
    exclude: { path: "(^|/)(\\.wxt|\\.output|dist)/" },
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.base.json" },
  },
};
