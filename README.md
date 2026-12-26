# Pipeliner Python

Adds the `python` step to [Pipeliner](https://github.com/matrixlord/pi-pipeliner), the pi extension that runs multi-step LLM workflows. It runs a Python script, and later steps can use the output.

## Install

Install [Pipeliner](https://github.com/matrixlord/pi-pipeliner) first, then this extension:

```bash
pi install npm:pi-pipeliner-python
```

Or from GitHub:

```bash
git clone https://github.com/matrixlord/pi-pipeliner-python ~/.pi/agent/extensions/pipeliner-python
```

To install it for one project only, run `pi install -l npm:pi-pipeliner-python` in the project, or clone it to `.pi/extensions/pipeliner-python` there.

You also need Python.

## Quick start

Count the words of a model's answer. Create `.pi/scripts/count.py` in your project:

```python
import sys

print(len(sys.argv[1].split()), "words")
```

Save this as `.pi/pipelines/count.json`, write `.pi/prompts/write.md`, and run `/pipe count`:

```json
[
    { "id": "write", "type": "prompt", "path": "write.md" },
    { "id": "count", "type": "python", "command": "python3", "file": "count.py", "args": ["{write:output}"] }
]
```

Later steps read the result with `{count:output}`.

## Reference

| Field | Required | Description |
|-------|----------|-------------|
| `command` | yes | Python program to use, for example `"python3"` or the path of a virtual environment's `python` |
| `file` | yes | Script file in `.pi/scripts/` of the project or in `~/.pi/scripts/`, or an absolute path |
| `args` | no | Array of texts passed to the script. Write numbers as texts too: `["5"]` |
| `timeout` | no | Whole seconds before the script is stopped. Default `120`. Values above `2147483`, about 25 days, count as `2147483` |

Every step also accepts the [fields for every step](https://github.com/matrixlord/pi-pipeliner#fields-for-every-step): `async`, `persistOnFailure`, `input` and `inputEscapeCondition`.

- The script runs in the project folder
- `args` can contain [variables](https://github.com/matrixlord/pi-pipeliner#variables). Each argument is passed as it is, also with spaces, quotes or line breaks. `command` and `file` cannot contain variables
- Any `{...}` with a `:` inside is read as a variable, so an argument cannot be a JSON object such as `{"mode": "fast"}`. Pass its values as separate arguments
- The script gets text only through `args`. `input` is not passed to it, and a script that reads stdin waits until the timeout
- `{stepId:output}` is what the script printed: first stdout, then stderr. Only the first 50 million characters of both together are kept and logged, and the script keeps running
- A script that fails or reaches the timeout does not stop the pipeline. If `command` cannot be started, for example because it is not found, the pipeline also continues and the output is the error message
- Very long arguments stop the pipeline with the error `spawn E2BIG`. The limit depends on your system, about 1 MB for all arguments together on macOS. Let the steps exchange large texts through a file
- After a timeout, the output is only what Python had already sent. Use `print(..., flush=True)` to keep messages printed before the timeout
- A program that the script starts and leaves running keeps the step waiting until it ends or the timeout. After a timeout, such programs can keep running
- When you [stop the pipeline](https://github.com/matrixlord/pi-pipeliner#stop-a-pipeline) (Pipeliner 0.1.5 or later), the script and the programs it started end. A program whose parent has already ended keeps running, unless it still prints to the step
- When you quit pi, a running script is stopped. Programs that it started can keep running
- For a step outside a loop, the final report shows the script, its arguments as written in the pipeline, the exit code and the length of the output. A script ended by a signal, for example a crash, is shown with exit code `0`. `/pipe --debug` logs the filled-in arguments and the full output of every step

## Run the tests

The tests run in a git clone, not from the npm install, and need Pipeliner cloned next to it in a folder named `pipeliner`:

```bash
git clone https://github.com/matrixlord/pi-pipeliner pipeliner
git clone https://github.com/matrixlord/pi-pipeliner-python pipeliner-python
bash pipeliner-python/run-tests.sh
```
