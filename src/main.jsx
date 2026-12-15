import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "./index.css";
import App from "./App.jsx";
import { isBackendConfigured } from "./lib/supabaseClient";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <BrowserRouter>
      {import.meta.env.PROD && !isBackendConfigured ? (
        <main role="alert" className="mx-auto max-w-xl px-6 py-20 text-center text-white">
          <h1 className="text-2xl font-bold">المنصة غير متاحة حاليًا</h1>
          <p className="mt-4">تعذّر تهيئة الاتصال بالخادم. حاول لاحقًا.</p>
        </main>
      ) : <App />}
    </BrowserRouter>
  </StrictMode>,
);
