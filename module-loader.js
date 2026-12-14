// Tiny module registry for the sandboxed renderer (no Node `require` there).
// Files register with omniDefine('name', (module, require) => { ... module.exports = ... }),
// and omniRequire('./views/shared') resolves by base name ("shared").
(function () {
  const registry = Object.create(null);

  const baseName = name => String(name).replace(/\\/g, '/').split('/').pop().replace(/\.js$/, '');

  function omniRequire(name) {
    const key = baseName(name);
    if (!(key in registry)) throw new Error(`Module not loaded: ${name}`);
    return registry[key];
  }

  function omniDefine(name, factory) {
    const module = { exports: {} };
    factory(module, omniRequire);
    registry[baseName(name)] = module.exports;
  }

  registry.lucide = window.lucide;
  registry.electron = { ipcRenderer: window.omniIpc };

  window.omniRequire = omniRequire;
  window.omniDefine = omniDefine;
})();
