<!-- Source: https://nordvikmanager.xyz/ai/AGENTS.md. Refresh this file from there when the platform changes. -->

# Building NordvikManager addons: guide for AI assistants

You are helping someone build an addon for **NordvikManager**, a web app for tabletop RPGs (a GM's server, players in the browser). Addons add **cards** (sheets, notes, tools), **actions** (server-side automation) and **themes**. Follow this file; when it doesn't answer something, read the linked page. **Never guess an API name, step, hook or field. If it isn't here or in the docs, it doesn't exist.**

Full docs: https://nordvikmanager.xyz/addon-guide/
Starter template (copy it): https://github.com/haffff/NordvikManager-Addons/tree/main/template

## 1. What an addon is

An addon is a zip of the `addon_files/` folder:

```
addon_files/
  info.json      key, name, version            schema: addon.json
  Templates/     one JSON per card template    schema: card.json
  Views/         one JSON per view             schema: card.json
  Actions/       one JSON per action           schema: action.json
  ActionTemplates/  one JSON per action template (optional)   schema: action-template.json
  Resources/     pages, built JS/CSS, token files, data; installed as "<key>_<file name>"
```

Source code lives outside `addon_files/` (e.g. `card_sources/<card>/`, a Vite project per card). `pnpm run pack` builds the cards, copies each bundle into `Resources/` and zips everything into `packed.zip`.

Kinds of addons: **cards** (templates/views + actions), **actions only** (automation), **themes** (one stylesheet, turned on by an install action).

## 2. Fixed rules

- **`key`** in `info.json`: lowercase letters and digits only (`^[a-z0-9]+$`). It prefixes every resource (`myaddon_index.html`) and action (`myaddon/roll_check`). **Never change it after a release.**
- **Template and view `key`s** start with the addon key: `myaddon_character`, `myaddon_settings`. Card keys are unique in a game, whichever addon brought them. **Never change a template's key after a release**: an update removes and re-creates the templates, and the cards made from them find their template again by its key.
- **Resource names:** a file `Resources/x.js` is the resource `<key>_x.js`. Templates, views and actions refer to it by that name.
- **Action names:** called as `<key>/<name>`. An action file's `prefix` is replaced with the key on install.
- **`version`** in `info.json`: `MAJOR.MINOR.PATCH`. **Raise it with every release**, or games won't see the update.
- **`$schema` first in every JSON file**, so editors and you can check it:
  - `info.json`: `https://raw.githubusercontent.com/haffff/NordvikManager-Addons/refs/heads/main/schemas/addon.json`
  - Templates and views: `.../schemas/card.json`
  - Actions: `.../schemas/action.json`
  - Action templates: `.../schemas/action-template.json`
  - Token files: `.../schemas/token.json`
  The schemas reject unknown fields. Fix the field; don't remove `$schema`.
- **`minAppVersion`** in `info.json` (optional): the lowest NordvikManager version the addon works on, e.g. `"0.0.5"`. Set it when the addon uses something new in that version; an older server refuses to install it (servers before 0.0.5 ignore it).
- **`network`** in `info.json`: where the addon's code connects outside NordvikManager. `{}` = nowhere; `"hosts": ["https://api.example.com"]` = fixed origins (scheme, host, optional port; no path, no wildcard); `"userHosts": "Your Trilium server's address"` = it also connects to an address the user enters. The GM sees it before installing; a card can only reach declared hosts the GM allows, and an action's Send Request / Download Resource only declared hosts (any public host with `userHosts`). The release workflow fails when it's missing or an action's literal address isn't listed.
- **Property values are strings.** In JSON write `"value": "10"`, never `10`. A number fails the install.
- Enums are numbers: permissions are flags (`None=0, Read=1, Execute=2, Control=4, Edit=8, Remove=16, All=31`), hooks are numbers (section 5).

## 3. Cards

Docs: https://nordvikmanager.xyz/addon-guide/cards/overview, https://nordvikmanager.xyz/addon-guide/cards/building-a-card

- A **template** is the blueprint (page + scripts + default `properties`); each **card** made from it copies the properties and keeps its own values. A **view** is a single page (settings, wizard), opened by the **ShowView** step.
- The page runs in a **sandboxed iframe** with a null origin. It reaches the app only through `window.CardAPI`. It can't load frames (`<iframe>`) and its window has no `RTCPeerConnection`; it may only fetch or load from the hosts in `network` that the GM allows (blocked attempts are shown to the GM).
- How the page is put together: `mainResource` (HTML) → every `.css` from `additionalResources` into `<head>` → the Card API script → every `.js` from `additionalResources` at the end of `<body>` → `cardapi:ready` fires.
- **Scripts are added as classic `<script>` tags, not modules.** Build each card to **one self-contained file**: Vite with `build.rollupOptions.output.format: 'iife'`, `build.modulePreload: false`, `build.cssCodeSplit: false`. No code splitting, no dynamic `import()` and no top-level `await` in production code.
- Only `.css` and `.js` resources are added to the page. Read images, fonts, JSON with `CardAPI.Resources.Global.Read('<key>_<file>')` (a `blob:` URL for images, `JSON.parse` for JSON), or embed small ones as `data:` URLs.
- Big files (PDFs, books, music, big data): `const file = await CardAPI.Resources.Open('<key>')`, then `file.read(start, end)` for the bytes you need (e.g. a pdf.js range transport), `file.text()` / `file.json()` / `file.blob()` for all of it. Store files with `CardAPI.Resources.Upload(file, { key })`; never split, encode or chunk files yourself. pdf.js in a card: its worker must be a classic script (Vite `pdfjs-dist/build/pdf.worker.mjs?worker&inline` with `worker: { format: 'iife' }`, then one `new pdfjs.PDFWorker({ port: new PdfWorker() })` passed to every `getDocument({ ..., worker })`, not `GlobalWorkerOptions.workerPort`, which destroying any document ends); a module worker never starts in the card's null-origin frame and the PDF silently never opens.
- **Start from `cardapi:ready`.** `CardAPI.cardId` is `null` until then:
  ```js
  if (window.CardAPI?.cardId) start(window.CardAPI);
  else window.addEventListener('cardapi:ready', (e) => start(e.detail), { once: true });
  ```
- **All state lives in properties.** The page can reload at any time (moving a panel does it) and `cardapi:ready` fires again. Anything only in memory is lost.
- **Your own `Set` comes back** through `Subscribe`. Render from the property; ignore the echo while the user is typing.
- `Set` with an unchanged value does nothing. Create defaults with `Init` (only creates missing properties).
- The app's look: template property `app_styles` = `"true"` gives `--nordvik-*` colour variables (`--nordvik-surface`, `--nordvik-text-color`, `--nordvik-font`, ...) and the GM's theme. Always use a fallback: `var(--nordvik-surface, #1e1e1e)`. Don't remove the `nm-app-base` / `nm-app-theme` elements in `<head>`.
- Special properties: `token` (token file for the map, e.g. `"myaddon_token_character.json"`), `app_styles`, `additionalArguments` (value handed to the page; a view opened with ShowView `Data` gets that instead).
- Pages are small and resizable; make them work at narrow widths.

## 4. Card API cheat sheet

Docs: https://nordvikmanager.xyz/addon-guide/cards/card-api. Every call that returns something returns a **Promise**.

| Group | Members |
|---|---|
| Identity | `cardId`, `additionalArguments` |
| `Properties` (this card) | `Get(name)` → `{ id, name, value, parentId }` or null, `GetMany(names)`, `GetProperties()`, `Set(name, value)`, `SetMany([{name, value}])`, `Init(name, value)`, `InitMany(...)`, `Remove(name)`, `Subscribe(name, cb)`, `Unsubscribe(name, cb)`; `cb(property)` or `cb(null)` on removal |
| `Properties.List` | Rows `{ id, fields }` in one property's JSON value: `Add(name, fields, itemId?)`, `Update(name, itemId, fields)`, `Remove(name, itemId)`, `Reorder(name, ids)`. `Init(name, "[]")` first. |
| `Properties.Global` | Same methods with `parentId` first (game, map, element, other card). The server checks Read/Edit. |
| `Resources` / `Resources.Global` | `Create(key, data, name?, mimeType?)` → id (rejects an existing key), `Read(key)` → string (text/JSON), Blob or null, `Update`, `Delete`, `Upsert`. Card keys are scoped to the card; Global keys aren't. |
| Files (`Resources`) | `Open(ref)` → a file handle `{ size, mimeType, version, read(start, end), blob(), text(), json(), mediaUrl() }`, or null; ref: a game-wide key, `{ key }` or `{ id }`. Only the bytes you read are downloaded (in pieces the app caches), so a big PDF, book or track opens at once: read what you show. `Upload(data, { key?, name?, mimeType?, global?, storage?: 'file' }, onProgress?)` → `{ id, key }`: the key is scoped to the card unless `global` (made up when missing); big files go up in parts and carry on after a short drop; `storage: 'file'` keeps the file in the server's file storage (needs Edit on the game for the player using the card; files over 32 MB go there anyway). `Global.Create(key, data, name?, mimeType?, options?)` takes the same `storage`. A handle's `version` is the file's when opened: if the file changes, `read` rejects, so open it again. `List({ mimeType? })` → `[{ id, name, mimeType, key }]` (the game's files the player can see, e.g. Materials PDFs), `ReadById(id)`. `ReadRange` is the primitive under `Open`: use `Open`. |
| `ClientMediator.sendCommandAsync(panel, command, data)` | **Only:** `Game.GetGameId`, `Game.GetIsGM` (owner or co-GM with Edit on the game; `Game.GetCanEditGame` is the same), `Game.GetPlayers`, `Game.GetCurrentPlayer`, `BattleMap.GetSelectedMap`, `TurnOrder.GetState`, `Chat.SendMessage`, and `addon_*` panels. Anything else rejects. |
| `ClientMediator.register(name, handlers)` | Name must start with `addon_`; resolves to `addon_<cardId>_<rest>`. Callable by actions (RunClientCommand) and other cards. `unregister(name)`. |
| Chat and actions | `SendChatMessage(text)` (a leading `/` runs a chat command, e.g. `/r 1d20+5`), `FireAction('<key>/<name>', args)` (the action also gets `cardId`), `SendCustomCommandToServer` (only `chat_push`, `execute_action`; prefer the two above) |
| `Rolls` | `Start([{ key, formula }])` → `{ rollId, results: [{ key, roll: { result, dices } }] }` (server rolls, posts nothing); `Finish({ rollId, html, title?, cssResourceKey? })` posts one chat message; elements with `data-roll-key="<key>"` show that roll. Up to 50 formulas, html ≤ 64 KB. |
| Events | `SubscribeWebSocket(cb)` / `UnsubscribeWebSocket(cb)`: `cb({ command, data })` for `chat_`, `turnorder_`, `action_`, `property_`, `custom_` events |
| `BattleMap` | `SubscribeSelection(cb)` / `UnsubscribeSelection(cb)`: `cb({ battleMapId, mapId, selected: [{ id, name, isToken, cardId }] })` whenever this player's selection on a map changes |
| `Host` | Which GM host the game runs on: `GetInfo()` → `{ kind: "server" \| "browser", version, protocol, unavailable: [{ path, reason }], limitations: [{ id, title, detail }] }` or null (an older server: treat it as a server with everything); `IsBrowser()`, `HasLimitation(id)` (e.g. `"outside-connections"`: the browser version can't reach other services), `IsAvailable(path)` (e.g. `"api/Backup"`) |
| `Close()` | Closes the card's panel |

Errors: refused calls reject with an `Error` that says why. Calls time out after 30 s (Resources: 5 min).

**Develop without the app** with the template's `ApiMock.js` (`createApiMock({ properties, globals, isGM, host, actions })`): same members and rules as `CardAPI`. When the card starts using a new API member, check that the mock has it.

## 5. Actions

Docs: https://nordvikmanager.xyz/addon-guide/actions/overview, step reference: https://nordvikmanager.xyz/addon-guide/actions/steps
Every step with every argument: section 5 of https://nordvikmanager.xyz/ai/ACTIONS.md (the guide for writing single actions).

Actions run on the GM's server, so they're the place for anything authoritative: rolls, changing other entities, creating cards, calling web APIs.

```json
{
  "$schema": "https://raw.githubusercontent.com/haffff/NordvikManager-Addons/refs/heads/main/schemas/action.json",
  "name": "roll_check",
  "hook": 0,
  "genericPermission": 2,
  "content": [
    { "Type": "GetPropertyValue", "Data": { "ParentId": "%cardId%", "PropertyName": "name", "Output": "cardName", "DefaultValue": "Someone" } },
    { "Type": "RollDice", "Data": { "DiceString": "1d20", "PrintToChat": true, "ChatTitle": "%cardName%: check" } }
  ]
}
```

- Who can run it: GMs can run any action. A player can start one (from a card, a menu item, a map tool) only with `"genericPermission": 2` (Execute); without it they're refused. Give it only to actions players need, and check in the action what they may touch (**RequirePermission** on `%cardId%`). Hooks and **ExecuteAction** steps aren't checked, so a public action can call a GM-only one. `gmPermission` does nothing on actions.
- Steps: `{ "Type": "<step>", "Data": { ... } }`, exact casing. Existing step types: AddMapTool, AddMenuItem, AddPropertyListItem, AddToolbarButton, BattleMapView, Card, Delay, DeleteProperty, DownloadResource, Element, ExecuteAction, Exit, Find, FireClientMediator, Folder, ForEach, GetConnectedPlayers, GetPropertyValue, If, Layout, Log, Map, Material, Playlist, PlaySound, RemovePropertyListItem, RequestPoint, RequestTargets, RequestUserInput, RequirePermission, RollDice, RunClientCommand, RunScript, SendChat, SendRequest, SetPermission, SetProperties, SetProperty, SetVariable, ShowMarker, ShowView, SpawnToken, StopSound, Template, TurnOrder, UpdatePropertyListItem. Element, Card, TurnOrder, Playlist, Material, Map, BattleMapView, Folder, Template and Layout take an `Operation` (e.g. `{ "Type": "Element", "Data": { "Operation": "Move", ... } }`). Look up each step's `Data` fields in the step reference; don't invent them. GetData, GetDetail, SetDetail, Calculate, FilterCollection, QueryData, QueryProperties and SendCommand no longer exist. Older step types still run as the step they were folded into (ChangeMap as Map `Show`, AddElement as Element `Add`, CreateCard as Card `Create`, NextTurn as TurnOrder `Next`, PlayPlaylist as Playlist `Play`, SetResource as Material `Save`, ...: the table at https://nordvikmanager.xyz/addon-guide/actions/steps#replaced-steps); write the new form instead.
- Blocks: **If** `{ Condition, Then: [steps], Else: [steps] }` and **ForEach** `{ Collection, ItemName, Do: [steps] }` hold their steps inline. Blocks share the action's variables (what they set is there after them); **Exit** in a block stops the action. **ExecuteAction** runs another action on a *copy* of the variables: use it only for actions several others share.
- Finding things: **Find** `{ What: tokens|elements|cards|maps|battleMaps|players|actions|layouts, Id, Name, Property, MapId, AllMaps, WithCard, Near, Radius, IncludeTemplates, First, Output }`. Tokens are `[{ id, name, x, y (centre, px), w, h, cardId, mapId }]`; cards `[{ id, name, key, isTemplate, isHidden }]`. `Near` is a point (`%position%`, `%point%`) or a token (id, `%target%`, or a list of one), `Radius` in squares. Areas: `Shape` circle (default)|rect|line|cone with `Width`, `Height`, `Angle` (cone, default 53) and `Toward` (line/cone direction, point or token); a token counts when it touches the area. An empty `MapId` means the map the player is looking at.
- Properties: GetPropertyValue/SetProperty/SetProperties/DeleteProperty and the list-item steps take `Of`: empty (the entity in `ParentId`), `tokenCard` (the card of the token in `ParentId`, where a token's stats live), `map`, `game`.
- Asking players: **RequestTargets** `{ Player, Message, Target, Min, Max, Candidates, Timeout, StopIfCancelled, Output }` lets a player click tokens on the map (`Target: "element"`: any element; output like Find tokens). **RequestPoint** `{ Player, Message, Shape, Radius, Width, Height, Angle, Color, Text, SnapToGrid, From, MaxDistance, HighlightTokens, ShowToOthers, MapId, Timeout, StopIfCancelled, Output }` lets a player aim an area that follows the cursor (seen by everyone, covered tokens glow) and click a place; `Output` is `{ x, y, mapId, from }`, e.g. `Find` with `Near: "%point%"` next. A line/cone starts at `From` (e.g. `%caster%`), is `Radius` long and is only aimed: then `Find` with `Near: "%caster%", Toward: "%point%"`. **RequestUserInput** takes `Options` (one per line, shown as buttons). All three stop the action when cancelled unless `StopIfCancelled` is false.
- Map from the server (no browser needed): **SpawnToken** `{ CardId | Token + Image, X, Y (top-left), MapId, Output }`, **Element** `Operation: Add` (saved shape) and **ShowMarker** (temporary, `Duration` s or `UntilActionEnds`): `{ Shape: circle|rect|line|cone|text, At (point or token: centre, or where a line/cone starts), Toward, Radius/Width/Height (squares), Angle (a cone's spread), Color (empty: the player's colour), Text, MapId, Output }`; **Element** `Update` `{ ElementId, X, Y, Rotation, Scale, Color, Text, Visible, IsPublic, Layer }` (only those given change), `Move` `{ ElementId, X, Y }`, `Delete` `{ ElementId }`. **Map** `{ Operation: Create|Update|Delete|Show, MapId, Name, ImageId (Create: an image material as background; the map takes its size), Width, Height, GridSize, GridVisible, GridColor, Folder, BattleMapId (Show), Output }` and **BattleMapView** `{ Operation: Create|Rename|Delete, BattleMapId, Name, MapId, Output }`. Steps run as the game itself: put RequirePermission before a Delete players can start.
- Menus and tools (AddMenuItem, AddToolbarButton, AddMapTool): `OnlyTriggeringPlayer` (just the player who triggered the action, e.g. from Player Load) and `GmOnly`. GmOnly only hides the entry: guard GM actions with **RequirePermission** (Edit on `%gameId%`).
- Variables: a step's `Output` stores a result; later steps read it with tokens. Built-ins: `gameId`, `gmId`, `actionId`, `actionName`, `actionPrefix`, `playerId`, `playerName`, `playerColor`, `playerIsOwner`, `playerIsGm`, `battleMapId`/`mapId` (the player's current battle map, when run from their screen), plus hook variables and the caller's arguments (built-ins always win). Right-click and map-tool actions get `position` (`{x, y}`), `elementId`, `elementIds`.
- Tokens, two forms only: `%name%` / `%name.path[0].x%` (a variable or a value inside it; lists and objects come out as JSON; text holding JSON is read as JSON), and `%q:type[name].prop%` (a property of the entity with that name; type: card, map, player, game, action, resource; e.g. `%q:card[Goblin].hp%`, `%q:resource[myaddon_x.css].id%`), `%q:{var}.prop%` / `%q:{var.field}.prop%` / `%q:<guid>.prop%` (by id). `.id` / `.name` give the entity's own; only cards, maps, elements and the game have other properties. Write names exactly; a miss gives empty text. All tokens are filled in in one pass: a value is never read as tokens again. There is no `%v:` or `%dto:`.
- For calculations, use one **RunScript** step (JavaScript, `vars` in, return an object out; 5 s, 200 `game` calls, 16 MB, no network or files, no `eval`), not long chains of steps. Scripts can act through `game`: `find(what, options)`, `getProperty(id, name, fallback)`, `setProperty(id, name, value)`, `roll(formula)`, `chat(text, { title, to })`, `log`, `moveElement`, `updateElement`, `deleteElement`, `spawnToken`, `showMarker`, `addElement`, `createCard`, `step(type, data)`; they run as the system and can't ask players. `Include` puts shared JS resources (keys) before the script.
- Secrets (API tokens): a settings view fires a GM-only action that stores the value with **SetProperty** `Protected: true`. Nothing can read it back; only **SendRequest** / **DownloadResource** use it (`BearerTokenPropertyName`). Private hosts (localhost, the LAN) work only after the server's admin allows them in Application Settings → Server.
- Sharing with players: **SetPermission** gives Read (or Control on a token) on a card, token or map, or takes it back. It never gives Edit. Only GMs can change a card's code (`mainResource`, `additionalResources`).
- **Settings** (`"settings"`, a list next to `content`): values the GM changes in the editor without touching the steps, each a variable with its `key`: `{ "key": "damage", "label": "Damage", "type": "dice", "default": "8d6" }`, used as `%damage%`. Types: text, longText, number (`min`, `max`), dice, yesNo (holds `true`/`false`), choice (`options`), color, sound, material, playlist, map, layout (these five hold an id). They win over what a caller passes. An update of the addon puts an addon action's settings back to the file's.
- **Action templates** (`ActionTemplates/*.json`): actions a GM makes their **own copy** of in the template browser, which updates don't touch. Prefer one over an action when GMs will want several, or their own values. Same steps and settings plus `key`, `category` (combat|dice|maps|characters|sound|session|other), `start` (mapMenu|tokenMenu|cardMenu|toolbar|chatCommand|event|manual), `command`, `hook`, `forPlayers`. The app makes the menu item or button: don't add AddMenuItem for it. They may call the addon's actions by full name (`myaddon/roll_check`). Docs: https://nordvikmanager.xyz/addon-guide/actions/templates
- Errors stop the action and go to the game's event log with the step. Use **Log** to inspect values.
- In addon files, `isEnabled` is ignored (addon actions are always enabled) and `prefix` is replaced by the key.
- `hookFilter` says which occurrences of the hook run the action. Chat Command (19) needs it: the commands without `/`, e.g. `"poll, vote"`; only those reach the action and other unknown commands still get "Wrong command". Other hooks take none.

Hooks (`hook` number): 0 none (called by name), 1 Install, 2 Uninstall, 3 Player Join, 4 Player Leave, 5 Player Load, 6 Element Added, 7 Element Updated, 8 Element Moved, 9 Element Removed, 10 Property Added, 11 Property Updated, 12 Property Removed, 13 Map Added, 14 Map Updated, 15 Map Removed, 16 Map Changed, 17 Game Updated, 18 Chat Message, 19 Chat Command (needs `"hookFilter"`: the commands it handles, e.g. `"poll, vote"`), 20 Card Added, 21 Card Updated, 22 Card Deleted, 23 Turn Changed. Docs: https://nordvikmanager.xyz/addon-guide/actions/hooks

## 6. Themes

One stylesheet resource plus an install action (hook 1) that adds its id to the game's `customStylesheets` (find it with `%q:resource[<key>_theme.css].id%`, keep existing entries). Embed fonts and textures as `data:` URIs: the app strips `url()` pointing outside the game. Cards are sandboxed and keep their own look. Example: https://github.com/haffff/NordvikManager-Themes

## 7. Development loop

1. Copy the template; set `key`, `name`, `author`, `repositoryUrl` in `info.json`, and rename `myaddon` everywhere (resource names, action names, the card folder).
2. `pnpm install` in the root; then `pnpm install` and `pnpm dev` in `card_sources/<card>/`: the card runs with `ApiMock.js` in a normal browser tab.
3. `pnpm test` in the root (the mock's tests; add your own for logic).
4. `pnpm run pack` → `packed.zip`.
5. In the game: *Addons → Addons → Install*, pick `packed.zip`. A new build replaces the installed one (before 0.0.5: uninstall first, *Installed* tab).
6. Check the browser console: a blocked request names the host or the rule (Content-Security-Policy).
7. Release: raise `version`, merge, run the repository's **Release** workflow. The first release is added to the registry by a pull request to https://github.com/haffff/NordvikManager-Addons (`addons.json`); later releases are picked up automatically. Docs: https://nordvikmanager.xyz/addon-guide/cards/packaging

## 8. Don't

| Don't | Do instead |
|---|---|
| Use `localStorage`, `sessionStorage`, IndexedDB or cookies in a card | Properties (small values) or Resources (files) |
| Download a whole big file to show part of it, or upload it in pieces yourself | `Resources.Open(ref).read(start, end)`; `Resources.Upload` |
| Use `alert`, `confirm`, `prompt`, `window.open`, `target="_blank"`, form posts, downloads | Your own dialog in the page; show links or text for copying; store a resource |
| Load scripts from a CDN (`<script src="https://...">`) | Bundle them into the card's single JS file |
| `fetch` arbitrary hosts from a card | Only the GM's server and the hosts the GM allowed (by default GitHub raw/API and Google Fonts). Otherwise a **SendRequest** step in an action |
| Touch `window.parent`, `window.top` or `postMessage` the app | `CardAPI` only |
| Call mediator panels that aren't in the list, or `Properties`/`Resources`/`Rolls` through the mediator | The `CardAPI` groups; actions for everything else |
| Send `custom_*` or other server commands | `SendChatMessage`, `FireAction` |
| Roll dice or decide results in card code (`Math.random()` for game results) | `Rolls.Start`/`Finish`, or an action with **RollDice** |
| Trust the card for permissions or hide data in it | The server checks every call; GM-only data goes in protected properties or GM-only entities |
| Put API keys, tokens or secrets in addon files or properties | Nothing in an addon is secret; players can read what they can open |
| Store numbers or objects as property values | Strings; `JSON.stringify` / `JSON.parse` |
| Use ES modules, code splitting or top-level `await` in the built card | One IIFE bundle (see section 3) |
| Rename `key` or a template's key, or release without raising `version` | Keep the keys forever; raise the version every release |
| Commit `packed/`, `packed.zip`, `dist/`, `node_modules/` | `.gitignore` them; the Release workflow builds the zip |
| Use a GitHub "Source code" zip as `releaseUrl` | The release asset: `https://github.com/<you>/<repo>/releases/download/<tag>/<file>.zip` |
| Invent CardAPI methods, step types, step fields, hooks or JSON fields | This file, the docs and the schemas; ask the user if something is missing |
| Change the platform (app or server) to make an addon work | Solve it inside the addon: actions, views, cards, RunScript. Suggest a platform change to the user only when there's no addon-level way |
