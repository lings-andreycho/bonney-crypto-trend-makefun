// Sandbox entrypoint: hand the bind receipt to the grader, nothing else.
import { copyFileSync, mkdirSync } from "node:fs";

mkdirSync("/output", { recursive: true });
copyFileSync("/bot/PREDICTED.json", "/output/PREDICTED.json");
console.log("PREDICTED.json copied to /output");
