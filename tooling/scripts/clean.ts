import { rmSync } from "node:fs";
import { Glob } from "bun";

const glob = new Glob(
	"{apps/*,packages/*/*,plugins/*/*}/lib",
);
for (const dir of glob.scanSync({ onlyFiles: false })) {
	rmSync(dir, { recursive: true, force: true });
}
