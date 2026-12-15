import { useRef } from "react";
import { isBackendConfigured } from "../lib/supabaseClient";
import { uploadImage } from "../services/mediaService";
import readImageFile from "../utils/readImageFile";

export default function useCatalogImage(folder) {
  const selected = useRef(null);
  function choose(file) { selected.current = { file, prepared: null }; }
  async function prepare(form) {
    const selection = selected.current;
    if (!selection) return form;
    if (!selection.prepared) {
      selection.prepared = isBackendConfigured
        ? await uploadImage(selection.file, folder)
        : { imageUrl: await readImageFile(selection.file), imagePublicId: null };
    }
    return { ...form, image: selection.prepared.imageUrl, imagePublicId: selection.prepared.imagePublicId };
  }
  return { choose, prepare };
}
