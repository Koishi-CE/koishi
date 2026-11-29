import { existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { Glob } from "bun";

const ROOTS = ["apps", "packages", "plugins"];
const TARGET_DIRS = ["lib"]; // 如果有 tsdown 包输出到 dist，可补充 'dist'

const toDelete: string[] = [];
const glob = new Glob("**/package.json");

for (const root of ROOTS) {
	if (!existsSync(root)) continue;
	for (const pkgPath of glob.scanSync({ cwd: root })) {
		if (pkgPath.includes("node_modules")) continue;
		const pkgDir = join(root, dirname(pkgPath));
		for (const target of TARGET_DIRS) {
			const targetPath = join(pkgDir, target);
			if (existsSync(targetPath)) {
				toDelete.push(targetPath);
			}
		}
	}
}

for (const dir of toDelete) {
	rmSync(dir, { recursive: true, force: true });
}

console.log(`Cleaned ${toDelete.length} directories.`);
