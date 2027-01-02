import { registerPushWorker } from "./lib/webPush";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);

void registerPushWorker().catch(() => {});
