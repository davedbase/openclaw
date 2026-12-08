# Overlays, focus, and the platform floor

## Platform floor

macOS 26.2, iOS 26.2, Safari/WKWebView 26.2, and Chrome/Edge and Firefox from the last ~6 months. This floor is enforced by deployment targets, appcast minimum, and the boot capability screen with its "Open in browser" path for older browsers. It is what makes the native-first overlay stack possible. Don't add polyfills or fallbacks below it.

## The native-first stack

Use the shared [Menu](../../../../ui/src/components/solid/menu.tsx),
[Popover](../../../../ui/src/components/solid/popover.tsx),
[Tooltip](../../../../ui/src/components/solid/tooltip.tsx),
[ModalDialog](../../../../ui/src/components/modal-dialog.tsx), and
[Tabs](../../../../ui/src/components/solid/tabs.tsx). Their owners preserve
positioning, keyboard navigation, focus, dismissal, and cleanup.

- **Positioning:** CSS anchor positioning (`anchor-name`, `position-area`, `position-try-fallbacks`) owns all placement, flips, and the 420 px / available-height budgets with no JS positioning writes. Kobalte's Popper is inert: menu content renders inside an inert `PopperContext`, so Floating UI never runs, and its positioner is `display: contents`. Never read `--kb-popper-*` or `data-popper-*`, and never add a Floating UI use. Caret popups anchor to an invisible element placed at the measured caret (`textarea-token-anchor.ts`). Rectangle reads serve pointer intent only.
- **Top layer:** popovers for nonmodal surfaces, so they stay usable above `<dialog>.showModal()`.
  - `popover="auto"` supplies native light dismiss, which **cannot honor a close veto**.
  - Vetoable surfaces (anything that can refuse to close: unsaved input, pending confirmation) use `popover="manual"`, with light dismiss owned by the overlay lifecycle owner.
  - Use `auto` only where nothing can veto. Never run competing native and library dismissal owners.
- **Dialogs:** native `<dialog>` under the existing modal policy (`modal-dialog.tsx`: focus entry and return, cancellation, native occlusion leases). Restore focus **synchronously** when the target isn't inside an inert subtree; defer only while inertness is still pending, and drop the deferred restore if the owner disconnects, the target is removed, or newer focus took over. Restoring into an inert subtree drops focus to `body` (Chromium, caught by the Workboard E2E); deferring unconditionally broke synchronous callers (markdown table dialogs).
  The `openclaw-modal-dialog` host publishes `overlay-show`, `overlay-after-show`, `overlay-hide`, and `overlay-after-hide`. Before-transition events preserve cancellation; user dismissal also publishes `modal-cancel`. Its light-DOM adapter owns lifecycle dispatch so capture listeners see one host event per phase, with focus settled before completion notifications. Consumers should filter for their modal as the event target so nested overlays cannot complete a parent transition.
- **Menus:** the shared Solid `<Menu>` is OpenClaw's facade over `@kobalte/core/dropdown-menu` (exact pin 2.0.0). Kobalte owns the row collection, **roving real focus**, Arrow/Home/End/PageUp/PageDown, typeahead, submenu hover intent and pointer grace. Everything else stays with the overlay owner. Never hand-roll a keyboard model.
  - Each menu has a persistent `popover="manual"` surface (`.oc-overlay.oc-menu`). Kobalte's content (`.oc-menu__list`, a plain block box the grace polygon measures) mounts inside it with no Portal; `.oc-menu__body` (`display: contents`) holds the rows. Select rows through the surface's `role="menu"`, `.oc-menu__body`, or `data-value`, never Kobalte internal attributes.
  - Root: `forceMount`, `modal={false}`, `preventScroll={false}`, no Kobalte `Trigger`. Content existence follows `lazy`; submenus inherit their parent's `lazy`.
  - Kobalte renders the menu shell when its children are inserted, which can be after `Menu`'s owner settles (a menu created as JSX and inserted later). Setup that needs the surface or trigger settles inside the shell.
  - Kobalte's `open` is controlled and mirrors `overlay.subscribe`. `onOpenChange` is a proposal. Root proposals are ignored. Submenu open, hover-away (focus-outside) and ArrowLeft/ArrowRight collapse proposals are admitted through `overlay.request`, so phases and veto still apply. Proposals during Escape are ignored.
  - Kobalte's DismissableLayer is inert: `onPointerDownOutside`, `onFocusOutside` and `onInteractOutside` call `preventDefault()`, and the list passes no `onDismiss`. Every mounted list, open or closed, keeps a window Escape shortcut; with a dismiss handler it would prevent every page Escape, native `<dialog>` cancel included. The `.oc-menu__body` delegated `keydown` sends Escape to `routeOverlayKeydown`, the registry's only Escape path, and owns Tab, search, form-control keys and editable targets before Kobalte sees them. Its delegated `focusin` lets only committed rows reach Kobalte's list, so embedded inputs and newly focused rows keep focus. Nested menus, popovers and fields render inside Kobalte's list box, so the list's `focusout` treats focus moving anywhere but its own rows as leaving; otherwise Kobalte refocuses its row on the next row update. Rows whose custom `render` produced no element stay out of Kobalte navigation.
  - Activation is native `click`, followed by the cancelable `menu-select`. Never use Kobalte `onSelect` or `closeOnSelect`.
  - Direction comes from Kobalte's `I18nProvider` locale; Kobalte ignores `dir`.
  - Never use Kobalte modal components (Dialog, modal menus): the global `layerStack` would set `pointer-events` on menu layers. Never use Kobalte `Portal`.
  - Any Kobalte upgrade must rerun `menu-frozen-contract`, `menu-native-contract`, `menu-navigation`, `menu-focus-visibility`, `menu-shadow` and `menu-kobalte-bridge` on Chromium and WebKit.
  - Build `kind: "content"` entries (separators, titles) once in the component body, not inside the memo that rebuilds the entries. When both neighbors of a submenu are fresh nodes, Solid's keyed reconciler detaches and re-inserts the submenu, and re-insertion silently hides its open popover: the identity menu's Gateway and Help submenus flickered closed this way.
- **Pickers:** `select-picker-view` and `multi-select` use `@kobalte/core/listbox` (exact pin 2.0.0) with `shouldUseVirtualFocus` and `selectionMode="none"`. Kobalte owns only the focused key and Arrow/Home/End navigation over the visible rows. The picker owns selection, commit, search, windowing, sections (per-group `role="listbox"`), reveal, the sheet and, in `select-picker-view`, typeahead (Backspace edits it). Focus stays on the search field or list: the picker forwards navigation keys to Kobalte's list element and reads the focused key for `aria-activedescendant`, `data-active` and Enter. When that key leaves the rows, the picker shows the selection or first enabled row and adopts it before forwarding the next key. `select-picker-view` keeps Kobalte's list an empty hidden element so real keys and focus never pass through its Tab, Escape and focus-in handlers. Do not use Kobalte `Combobox` or `Select`: they bring a second dismissal and positioning owner.
- **Native occlusion** (`ui/src/lib/native-overlay-occlusion.ts`) still owns overlap with native views: the top layer doesn't cover native views in the macOS app.

## One lifecycle owner per surface

Historical Web Awesome patches exposed the same root cause: several asynchronous paths each acted as the visibility/focus owner. The overlay lifecycle owner is one accepted-open authority:

- Phases: opening → open → closing → hidden.
- Cancellation is decided **before** listeners, inertness, occlusion, or focus change.
- Completion is never published for a superseded transition.

Preserve:

- prompt usable-state focus, and focus the user moved since
- native Tab exit, and deepest-only nested Escape
- vetoed transitions, and synchronous rollback of rejected controlled values
- sibling-submenu switching that keeps parent navigation

## Proving overlay changes

Settled screenshots can't prove these races. Exercise:

- input during opening
- close/reopen mid-animation
- late veto
- inside-to-outside drag
- disconnect/remount
- nested Escape
- native overlap while closing

Run every overlay change on **WebKit** as well as Chromium. The frozen overlay contract suites cover the primitives; consumer E2E covers the call sites. Computed-style parity matters across themes, RTL, enlarged text, forced colors, and reduced motion.
