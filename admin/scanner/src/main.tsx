import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "../../src/styles/app.css";
import "./scanner.css";
import { ScannerPage } from "./ScannerPage";

// Standalone public scanner entry (served at /user). It shares the Coral design
// tokens but none of the admin app's router, auth context or API client.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ScannerPage />
  </StrictMode>
);
