## Architecture map

- Before working on the project, read `__DIR__/README.md` and the map files for the area you're changing.
- After a change that adds, removes or rewires a service, connection, endpoint, job, table, column, enum, role or flow, run `__CLI__ brief --base __BASE__`, follow it, and run `check` until it passes.
- When asked to "set up the map", run `__CLI__ brief --task setup` and follow it: it starts with questions to ask the person (which branch the map describes, whether pull requests are checked).
- When asked to "update the map" or "review the map", run `brief` with that task.
- When asked to show, open or start the map, run `__START__` in the background and give the person the address it prints (http://127.0.0.1:4321/ by default); it reloads as map files change, so leave it running while you edit the map.
- When archmap says a newer release is available, run the upgrade command it prints, then tell the person it was upgraded and that the changed files need committing.
- If an archmap command, or `__START__`, fails because of the setup (the Node version, the package manager, a missing script), run `__CLI__ doctor`: it names each problem and the command that fixes it. Fix what you can and tell the person the rest, with the fix. If the package manager itself refuses to run scripts, take the command from the `archmap` script in `package.json` and run it directly with `doctor` after it.
