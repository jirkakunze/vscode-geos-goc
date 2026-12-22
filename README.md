# GEOS GOC Language Support

Language support for the PC/GEOS / FreeGEOS SDK in Visual Studio Code:
**GOC** source files (`.goc`, `.goh`) and GEOS **parameter files** (`.gp`).

## Features

- **Syntax highlighting** for `.goc`/`.goh`: complete C highlighting plus all
  54 Goc directives (`@class`, `@object`, `@method`, `@message`, ...), GEOS
  message constants and common GEOS types – at every nesting level. `.gp`
  files highlight all 20 parameter fields including their allowed values and
  flags; comments start with `#`.
- **Folding** of `@start`/`@end` resource blocks, `@class`/`@endc`,
  `@deflib`/`@endlib` and `@if`/`@ifdef`/`@ifndef`/`@endif`.
- **Hover tooltips**: hover over a Goc directive (e.g. `@vardataAlias`) or a
  `.gp` field (e.g. `resource`) to see its syntax, description and related
  entries.
- **Outline and breadcrumbs**: classes, class declarations, objects, methods
  and resource blocks appear in the Outline view and in `Ctrl+Shift+O`.
- **Include navigation**: `Ctrl+click` on the file name of an `#include` or
  `@include` jumps to the file – in the SDK or in your own project.
- **Code completion** based on an index of your SDK headers and your own project:
  - class names after `@object`, `@class …,` and `@method`,
  - messages after `@method Class,` and `@send`/`@call Object::` (only those of
    the object's class and its superclasses; inserted with parameter names),
  - instance fields and `ATTR_`/`HINT_` vardata inside `@object` blocks,
  - Goc directives after `@`,
  - types, constants, macros and functions from `geos.h` and all other headers.
- **Go to Definition** and **hover** for SDK and project symbols (classes,
  messages, vardata, types, functions, macros).
- **Status bar** shows the size of the symbol index, or a warning if the SDK
  was not found; click it to rebuild the index.
- **Diagnostics**
  - Unbalanced or wrongly nested block pairs (`@start`/`@end`,
    `@class`/`@endc`, `@deflib`/`@endlib`, `@if…`/`@endif`).
  - Error when a `.goh` file is included with `#include` – `.goh` files
    must be included with `@include`.
  - Warning when an included file cannot be found.

## SDK setup

Include navigation for SDK headers uses the environment variable `ROOT_DIR`
that the PC/GEOS SDK installation sets. Headers are searched in
`$ROOT_DIR/CInclude`. All other features work without an SDK.

## Symbol index

The index is built in the background from
- the SDK include directories (`$ROOT_DIR/CInclude`, searched recursively),
- the directories in `geos-goc.includePaths`,
- all `.goh`, `.h` and `.goc` files of the open workspace, and
- every file that the current file includes (also transitively), as long as it
  belongs to your project (the parent directories of the file up to
  `LOCAL_ROOT`/`ROOT_DIR`) or to the SDK include directory. Files found only
  through the `INCLUDE` environment variable are not indexed.

Folders listed in `geos-goc.index.excludeFolders` (by default `SDK_C`) are
skipped.

Changes are picked up while you type; run **GEOS: Rebuild symbol index** after
changing files outside the workspace.

Project-local includes are found automatically: the parent directories of the
current file are searched, up to and including `LOCAL_ROOT` (optional) or `ROOT_DIR`.
If `LOCAL_ROOT` is not set, or the file is under neither, the search stops at the
workspace root.

## Settings

| Setting | Default | Description |
|---|---|---|
| `geos-goc.sdkEnvVar` | `"ROOT_DIR"` | Environment variable that points to the SDK root directory. |
| `geos-goc.sdkIncludeSubdirs` | `["CInclude"]` | Subdirectories of the SDK root searched for includes. |
| `geos-goc.includePaths` | `[]` | Additional include directories (supports `${workspaceFolder}`). |
| `geos-goc.index.workspace` | `true` | Index the `.goh`/`.h`/`.goc` files of the open workspace. |
| `geos-goc.index.excludeFolders` | `["node_modules", ".git", "out", "SDK_C"]` | Folder names skipped while indexing and when following includes. |
| `geos-goc.localRootEnvVar` | `"LOCAL_ROOT"` | Optional environment variable that points to your local project root. Ignored if not set. |

## License and attribution

Licensed under the Apache License 2.0 (see [LICENSE](LICENSE)). The keyword
descriptions are derived from the official documentation of the
[FreeGEOS project](https://github.com/bluewaysw/pcgeos), also licensed under
the Apache License 2.0 (see [NOTICE](NOTICE)).

Author: Jirka Kunze
