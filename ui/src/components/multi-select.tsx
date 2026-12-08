import { Listbox, useListboxContext, type ListboxContextValue } from "@kobalte/core/listbox";
import { normalizeCsvOrLooseStringList } from "@openclaw/normalization-core/string-normalization";
import { For, Show, createMemo, createSignal, merge, onSettled } from "solid-js";
import { acquireNativeOverlaySurface } from "../lib/native-overlay-occlusion.ts";
import { t } from "../lib/reactive/i18n.ts";
import { ModelProviderIcon } from "../lib/reactive/provider-presentation.tsx";
import type { ModelPickerOption } from "./model-picker-options.ts";
import { createOverlayAnchor } from "./overlay-anchor.ts";
import { createOverlay, findOverlayParent } from "./overlay-lifecycle.ts";
import { revealInScrollRegion } from "./scroll-state.ts";
import { Icon } from "./solid/icon.tsx";
import { useOverlayControl } from "./solid/overlay-control.ts";
import "./solid/overlay.css";
import "../styles/select-picker.css";
import "../styles/multi-select.css";

type MultiSelectProps = {
  options: readonly ModelPickerOption[];
  /** Current values in display order. Controlled: the host owns them. */
  value: readonly string[];
  isExcluded: (value: string) => boolean;
  /** The caller owns value identity; search remains case-insensitive. */
  getValueKey: (value: string) => string;
  placeholder: string;
  accessibleLabel: string;
  allowCustom: boolean;
  disabled: boolean;
  onChange: (value: string[]) => void;
  onOpen: () => void;
};

type MultiSelectRow = ModelPickerOption & { custom?: boolean };
let instanceCounter = 0;
// Keys the input forwards to the listbox; Home/End stay with the text caret.
const NAVIGATION_KEYS = new Set(["ArrowDown", "ArrowUp", "PageDown", "PageUp"]);

/** Hands the Listbox context to the input, which lives outside the list. */
function ListboxProbe(props: { onReady: (context: ListboxContextValue) => void }) {
  const context = useListboxContext();
  onSettled(() => {
    props.onReady(context);
  });
  return undefined;
}

function providerFromValue(value: string): string | undefined {
  const separator = value.indexOf("/");
  return separator > 0 ? value.slice(0, separator) : undefined;
}

export function MultiSelect(initial: Partial<MultiSelectProps> & { class?: string }) {
  const defaults: MultiSelectProps = {
    options: [],
    value: [],
    isExcluded: () => false,
    getValueKey: (value: string) => value,
    placeholder: "",
    accessibleLabel: "",
    allowCustom: false,
    disabled: false,
    onChange: (_value: string[]) => {},
    onOpen: () => {},
  };
  const props = merge(defaults, initial);
  const id = `openclaw-multi-select-${++instanceCounter}`;
  let field!: HTMLDivElement;
  let input!: HTMLInputElement;
  let surface!: HTMLElement;
  const [open, setOpen] = createSignal(false);
  const [listbox, setListbox] = createSignal<ListboxContextValue>();
  // Kobalte owns the focused key; the input keeps DOM focus (virtual focus).
  const manager = () => listbox()?.listState().selectionManager();
  // A pointer highlight is already under the cursor; revealing a clipped edge
  // row would fight an in-progress wheel or trackpad scroll.
  let pointerHighlight = false;
  const [query, setQuery] = createSignal("");
  const label = () => props.accessibleLabel || props.placeholder;
  const optionFor = (value: string) =>
    props.options.find((option) => props.getValueKey(option.value) === props.getValueKey(value));
  const rows = createMemo<MultiSelectRow[]>(() => {
    if (!open()) {
      return [];
    }
    const taken = new Set(props.value.map((value) => props.getValueKey(value)));
    const custom = query().trim();
    const customKey = props.getValueKey(custom);
    const search = custom.toLowerCase().normalize("NFC");
    const result: MultiSelectRow[] = [];
    let exact: MultiSelectRow | undefined;
    for (const option of props.options) {
      const key = props.getValueKey(option.value);
      if (taken.has(key) || props.isExcluded(option.value)) {
        continue;
      }
      if (key === customKey) {
        exact = option;
      } else if (
        !search ||
        [option.label, option.value, option.provider, option.description].some((text) =>
          text?.toLowerCase().normalize("NFC").includes(search),
        )
      ) {
        result.push(option);
      }
    }
    if (exact) {
      result.unshift(exact);
    } else if (props.allowCustom && custom && !taken.has(customKey) && !props.isExcluded(custom)) {
      result.push({
        value: custom,
        label: custom,
        provider: providerFromValue(custom),
        custom: true,
      });
    }
    return result;
  });
  // Kobalte clears its key when that row leaves the list (open, typing, catalog
  // refresh); the first enabled row then stays highlighted for Enter.
  const highlight = createMemo(() => {
    const key = manager()?.focusedKey();
    const enabled = rows().filter((row) => !row.disabled);
    return enabled.find((row) => row.value === key)?.value ?? enabled[0]?.value;
  });
  const resetHighlight = () => {
    manager()?.setFocusedKey(undefined);
    // The first row leads the list, so this reveals the reset highlight.
    surface.scrollTop = 0;
  };
  const overlay = createOverlay(id, undefined, {
    acquireOcclusion: acquireNativeOverlaySurface,
    isValid: () => !props.disabled,
    interactionElements: () => [field],
  });
  const commit = (values: readonly string[]) => {
    if (props.disabled) {
      return;
    }
    const taken = new Set(props.value.map((value) => props.getValueKey(value)));
    const additions: string[] = [];
    for (const value of values) {
      const next = value.trim();
      const key = props.getValueKey(next);
      if (next && !taken.has(key) && !props.isExcluded(next) && !optionFor(next)?.disabled) {
        taken.add(key);
        additions.push(next);
      }
    }
    if (additions.length) {
      props.onChange([...props.value, ...additions]);
    }
    setQuery("");
    resetHighlight();
  };
  const select = (value: string) => {
    const row = rows().find((item) => item.value === value);
    if (row && !row.disabled) {
      commit(row.custom ? normalizeCsvOrLooseStringList(query()) : [row.value]);
    }
  };
  const itemId = (value: string) => `${id}:${value}`;
  const activeId = () => {
    const key = highlight();
    return key ? itemId(key) : undefined;
  };
  const openMenu = () => {
    if (!props.disabled && !overlay.open) {
      overlay.request(true);
    }
  };
  const removeAt = (index: number) => {
    if (!props.disabled) {
      props.onChange(props.value.filter((_, i) => i !== index));
      input.focus();
    }
  };
  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    pointerHighlight = false;
    if (next) {
      props.onOpen();
    } else {
      setQuery("");
    }
  };
  const control = useOverlayControl(overlay, undefined, {
    get disabled() {
      return props.disabled;
    },
    onOpenChange: handleOpenChange,
  });
  onSettled(() => {
    overlay.bindSurface(surface);
    overlay.bindTrigger(input);
    overlay.setParent(findOverlayParent(field));
    const anchor = createOverlayAnchor(surface);
    anchor.update(field);
    const disconnectControl = control.connect(() => {});
    return () => {
      disconnectControl();
      anchor.dispose();
    };
  });
  const handleKeydown = (event: KeyboardEvent) => {
    if (props.disabled || event.isComposing) {
      return;
    }
    if (event.key === "," && props.allowCustom) {
      event.preventDefault();
      commit(normalizeCsvOrLooseStringList(query()));
    } else if (event.key === "Backspace" && !query() && props.value.length) {
      event.preventDefault();
      removeAt(props.value.length - 1);
    } else if (!overlay.open && ["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      openMenu();
    } else if (overlay.open && !event.defaultPrevented && event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      const key = highlight();
      if (key) {
        select(key);
      }
    } else if (overlay.open && !event.defaultPrevented && NAVIGATION_KEYS.has(event.key)) {
      // Kobalte navigates keys that reach its list element; the input stays focused.
      event.preventDefault();
      event.stopPropagation();
      pointerHighlight = false;
      const forward = () => {
        surface.dispatchEvent(
          new KeyboardEvent("keydown", { key: event.key, bubbles: true, composed: true }),
        );
      };
      const selection = manager();
      const current = highlight();
      if (selection && current !== undefined && selection.focusedKey() !== current) {
        // Kobalte navigates from its own key: adopt the shown fallback first.
        selection.setFocusedKey(current);
        onSettled(forward);
      } else {
        forward();
      }
    }
  };
  return (
    <openclaw-multi-select class={props.class}>
      <div
        ref={(node) => (field = node)}
        class={["multi-select", { "multi-select--open": open() }]}
        data-disabled={props.disabled ? "" : undefined}
        onClick={(event) => {
          if (
            !props.disabled &&
            !(event.target instanceof Element && event.target.closest("button"))
          ) {
            input.focus();
            openMenu();
          }
        }}
      >
        <For each={props.value}>
          {(value, index) => {
            const option = () => optionFor(value);
            const provider = () => option()?.provider ?? providerFromValue(value);
            const chipLabel = () => option()?.label ?? value;
            return (
              <span class="chip multi-select__chip" data-value={value} title={value}>
                <Show when={provider()}>
                  {(name) => (
                    <ModelProviderIcon provider={name()} class="multi-select__chip-icon" />
                  )}
                </Show>
                <span class="multi-select__chip-label">{chipLabel()}</span>
                <button
                  type="button"
                  class="chip-remove"
                  aria-label={t("common.multiSelect.remove", { value: chipLabel() })}
                  disabled={props.disabled}
                  onPointerDown={(event) => {
                    if (event.button === 0) {
                      event.preventDefault();
                    }
                  }}
                  onClick={() => removeAt(index())}
                >
                  <Icon name="x" />
                </button>
              </span>
            );
          }}
        </For>
        <input
          role="combobox"
          ref={(node) => (input = node)}
          id={`${id}-trigger`}
          data-menu-trigger={id}
          class="multi-select__input"
          type="text"
          autocomplete="off"
          spellcheck="false"
          aria-label={label()}
          aria-expanded={open() ? "true" : "false"}
          aria-controls={`${id}-content`}
          aria-autocomplete="list"
          aria-activedescendant={activeId()}
          placeholder={props.value.length === 0 ? props.placeholder : ""}
          value={query()}
          disabled={props.disabled}
          onInput={(event) => {
            resetHighlight();
            setQuery(event.currentTarget.value);
            openMenu();
          }}
          onKeyDown={handleKeydown}
        />
        <span class="multi-select__chevron" aria-hidden="true">
          <Icon name="chevronDown" />
        </span>
      </div>
      <Listbox<MultiSelectRow, never, "div">
        as="div"
        ref={(node: HTMLElement) => (surface = node)}
        class="multi-select__popup multi-select__menu oc-overlay"
        popover="manual"
        role="listbox"
        id={`${id}-content`}
        aria-label={label()}
        options={rows()}
        optionValue="value"
        optionTextValue="label"
        optionDisabled="disabled"
        selectionMode="none"
        shouldUseVirtualFocus
        shouldFocusOnHover
        shouldFocusWrap
        disallowTypeAhead
        virtualized
        scrollToItem={(key) => {
          // Rows are the surface's direct children, keyed by id.
          const row = surface.children.namedItem(itemId(key));
          if (row && !pointerHighlight) {
            revealInScrollRegion(surface, row);
          }
        }}
      >
        {(collection) => (
          <>
            <ListboxProbe onReady={setListbox} />
            <For each={rows()}>
              {(row) => (
                <Listbox.Item<"div">
                  as="div"
                  // SAFETY: the collection is built from rows(), so every rendered row has a node.
                  item={collection().getItem(row.value)!}
                  id={itemId(row.value)}
                  class="multi-select__option"
                  aria-selected={highlight() === row.value ? "true" : "false"}
                  data-highlighted={highlight() === row.value ? "" : undefined}
                  data-value={row.value}
                  data-custom={row.custom ? "" : undefined}
                  onPointerMove={(event: PointerEvent) => {
                    if (event.pointerType === "mouse") {
                      pointerHighlight = true;
                    }
                  }}
                  onMouseDown={(event: MouseEvent) => event.preventDefault()}
                  onClick={() => select(row.value)}
                >
                  <Show when={row.provider}>
                    {(provider) => (
                      <ModelProviderIcon provider={provider()} class="multi-select__option-icon" />
                    )}
                  </Show>
                  <span class="picker-select__copy">
                    <span class="picker-select__label">
                      {row.custom
                        ? t("common.multiSelect.addCustom", { value: row.value })
                        : row.label}
                    </span>
                    <Show when={row.description}>
                      <span class="picker-select__description">{row.description}</span>
                    </Show>
                  </span>
                </Listbox.Item>
              )}
            </For>
            <Show when={rows().length === 0}>
              <div class="multi-select__empty">{t("common.multiSelect.noMatches")}</div>
            </Show>
          </>
        )}
      </Listbox>
    </openclaw-multi-select>
  );
}

declare module "@solidjs/web" {
  namespace JSX {
    interface IntrinsicElements {
      "openclaw-multi-select": HTMLAttributes<HTMLElement>;
    }
  }
}
