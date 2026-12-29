import { mountLayout } from "../layout/layout.js";

mountLayout().catch((error) => console.error("Layout failed to load:", error));
