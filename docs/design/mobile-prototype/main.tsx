import { createRoot } from "react-dom/client";
import { ThemeRoot } from "./canvas-shim";
import MobilePrototype from "./prototype.canvas";

createRoot(document.getElementById("root")!).render(
  <ThemeRoot>
    <MobilePrototype />
  </ThemeRoot>,
);
