import { useEffect, useState } from "react";

// Fetches safely on dep changes. `loading` is initial load; `isFetching` also
// covers background refresh while keeping previous data. Errors are explicit.
export default function useAsyncData(loader, deps = []) {
  const [state, setState] = useState({ data: null, error: "", loading: true, isFetching: true });

  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => {
        if (cancelled) return;
        setState((previous) => ({
          ...previous,
          loading: previous.data === null,
          isFetching: true,
          error: "",
        }));
        return loader();
      })
      .then((data) => {
        if (!cancelled) setState({ data, error: "", loading: false, isFetching: false });
      })
      .catch((error) => {
        if (!cancelled) {
          setState((previous) => ({
            data: previous.data,
            error: error?.message || "تعذر تحميل البيانات.",
            loading: false,
            isFetching: false,
          }));
        }
      });

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return state;
}
