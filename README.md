# pipeliner-python

Executor plugin for the [pipeliner](https://github.com/matrixlord/pi-pipeliner) extension. Adds the `python` step type, which runs a Python script. The step reference (fields, defaults, validation) is documented in the pipeliner README, section "Python Step (plugin)"; the plugin mechanism itself in its section "Executor Plugins".

## Install

```bash
pi install npm:pi-pipeliner
pi install npm:pi-pipeliner-python
```

Or put it in `~/.pi/extensions/pipeliner-python/`. Pipeliner autoloads every `pi-pipeliner-*` package installed with `pi install` and every `pipeliner-*` directory from `~/.pi/extensions` and `{project-root}/.pi/extensions` on each `/pipe` run; no registration needed.

Requirements: the Python executable named in the step's `command`.

## Tests

```bash
bash ~/.pi/extensions/pipeliner-python/run-tests.sh
```
