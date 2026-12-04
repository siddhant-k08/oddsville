import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "@fontsource/fredoka/500.css";
import "@fontsource/fredoka/600.css";
import "@fontsource/fredoka/700.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Admin } from "./Admin";
import { App } from "./App";
import "./styles.css";

function webglWorks() {
  try {
    return Boolean(document.createElement("canvas").getContext("webgl2"));
  } catch {
    return false;
  }
}

const root = document.getElementById("root");
if (root) {
  if (/^\/admin\/?$/.test(window.location.pathname)) {
    createRoot(root).render(
      <StrictMode>
        <Admin />
      </StrictMode>,
    );
  } else if (webglWorks()) {
    createRoot(root).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  } else {
    root.innerHTML =
      '<p class="no-webgl">Oddsville draws its town in 3D, and this browser has WebGL turned off. The town keeps running; its log is on Hedera.</p>';
  }
}
