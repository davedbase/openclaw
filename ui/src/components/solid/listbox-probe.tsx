import { useListboxContext, type ListboxContextValue } from "@kobalte/core/listbox";
import { onSettled } from "solid-js";

/** Hands a Kobalte Listbox context to the picker controls that live outside the list. */
export function ListboxProbe(props: { onReady: (context: ListboxContextValue) => void }) {
  const context = useListboxContext();
  onSettled(() => {
    props.onReady(context);
  });
  return undefined;
}
