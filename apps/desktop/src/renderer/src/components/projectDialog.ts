import { inject, ref, watchPostEffect, type Ref } from "vue";

// Native modal dialogs escape an inert ancestor and prevent focus in the login window.
export function useProjectDialog(visible: () => boolean = () => true) {
  const locked = inject<Readonly<Ref<boolean>>>("projectSessionLocked", ref(false));
  const dialog = ref<HTMLDialogElement>();
  watchPostEffect(() => {
    const panel = dialog.value;
    if (!panel) return;
    const open = !locked.value && visible();
    if (open === panel.open) return;
    if (open && panel.showModal && panel.isConnected) panel.showModal();
    else if (!open && panel.close) panel.close();
    else panel.open = open;
  });
  return dialog;
}
