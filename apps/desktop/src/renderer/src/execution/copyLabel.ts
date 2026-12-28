/** Only the user-visible copy name and its provenance travel with a free request. */
export function copyLabel(name:string, fromDraft:boolean, locale:string) {
  const safe=Array.from(name.replace(/[\u0000-\u001f\u007f]/g," ").trim()).slice(0,120).join("");
  const zh=locale.startsWith("zh");
  return [safe, fromDraft ? (zh?"草稿副本":"Draft copy") : (zh?"已保存版本的副本":"Saved version copy")].filter(Boolean).join(" · ");
}
