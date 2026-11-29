// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

// version 子命令：消费 .changeset/ 条目 + bun install 刷新 lockfile + 可选
// 提交推送。CI 里「构建」与「发布」必须拆成权限不同的两个 job（发布 job 才
// 拿 id-token: write），一条 pipeline 串不完，故把提交与推送开放为旗标。
// 带 --commit / --push 时强制在 main 上：版本提交直推 main 是全仓唯一的既定
// 例外（见 AGENTS.md 的 git 提交流程节），但绝不允许从别的分支 --push 把该
// 分支的提交推到 main。
import { randomUUID } from "node:crypto";
import {
	existsSync,
	mkdtempDisposableSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { capture, run } from "../../shared/exec.ts";
import type { Options } from "../core/options.ts";
import { ROOT } from "../core/options.ts";
import {
	countPendingChangesets,
	discoverPackages,
} from "../core/workspace.ts";

const CONSOLE_HOST = "@koishi-ce/plugin-console";
// 这些包是宿主 dist 的总装输入，发布联动与 npm 运行时依赖无关。
const CONSOLE_INPUTS = new Set([
	"@koishi-ce/components",
	"@koishi-ce/client",
	"@koishi-ce/console-app",
	"@koishi-ce/console-builder",
]);

interface PlannedRelease {
	name: string;
	oldVersion: string;
	newVersion: string;
}

/** version 环的实际执行；bumpedDirs 供 pipeline 提交版本变化用。 */
export async function runVersion(
	options: Options,
	root = ROOT,
): Promise<{
	code: number;
	consumed: boolean;
	bumpedDirs: string[];
}> {
	const pending = countPendingChangesets(root);
	const stop = (code: number, consumed: boolean) => ({
		code,
		consumed,
		bumpedDirs: [] as string[],
	});
	if (pending.count === 0) {
		console.log("[version] 无 pending changeset，跳过");
		return stop(0, false);
	}
	const bin = join(
		ROOT,
		"node_modules",
		"@changesets",
		"cli",
		"bin.js",
	);
	if (!existsSync(bin)) {
		process.stderr.write(
			"[version] ❌ 未找到 @changesets/cli（先 bun install）\n",
		);
		return stop(1, false);
	}

	// 读取 Changesets 的完整计划，覆盖由依赖传播而间接升版的总装输入。
	using temp = mkdtempDisposableSync(
		join(tmpdir(), "koishi-release-"),
	);
	const planFile = join(temp.path, "plan.json");
	let code = await run(
		process.execPath,
		[bin, "status", "--output", planFile],
		root,
	);
	if (code !== 0) {
		console.log(
			`[version] ❌ 读取 changeset 发布计划失败（退出码 ${code}）`,
		);
		return stop(code, false);
	}
	const { releases } = JSON.parse(
		readFileSync(planFile, "utf8"),
	) as {
		releases: PlannedRelease[];
	};
	const plannedBumps = releases.filter(
		({ oldVersion, newVersion }) =>
			oldVersion !== newVersion,
	);
	const consoleInputs = plannedBumps
		.filter(({ name }) => CONSOLE_INPUTS.has(name))
		.map(({ name }) => `\`${name}\``);
	const consoleNote =
		consoleInputs.length > 0 &&
		!plannedBumps.some(({ name }) => name === CONSOLE_HOST)
			? `重新总装控制台前端，包含 ${consoleInputs.join("、")} 的更新。`
			: undefined;
	const consumptionCount =
		pending.count + Number(consoleNote !== undefined);
	if (consoleNote !== undefined) {
		console.log(
			`[version] ${options.dryRun ? "[dry-run] " : ""}${CONSOLE_HOST} 联动升 patch：${consoleNote}`,
		);
	}
	if (options.dryRun) {
		const listed = plannedBumps.map(
			({ name, oldVersion, newVersion }) =>
				`  ${name}: ${oldVersion} → ${newVersion}`,
		);
		console.log(
			`[version] [dry-run] 将执行 changeset version 消费 ${consumptionCount} 个条目，随后 bun install 刷新 lockfile`,
		);
		for (const line of listed) console.log(line);
		return stop(0, false);
	}

	const before = new Map(
		discoverPackages(root).map((pkg) => [
			pkg.name,
			pkg.version,
		]),
	);
	const generated =
		consoleNote === undefined
			? undefined
			: join(
					root,
					".changeset",
					`console-rebuild-${randomUUID()}.md`,
				);
	if (generated !== undefined) {
		writeFileSync(
			generated,
			`---\n"${CONSOLE_HOST}": patch\n---\n\n${consoleNote}\n`,
			{ flag: "wx" },
		);
	}
	console.log(
		`[version] 📦 消费 ${consumptionCount} 个条目：changeset version`,
	);
	try {
		code = await run(
			process.execPath,
			[bin, "version"],
			root,
		);
	} finally {
		// 常规发版会消费此文件，预发布会移动它。失败时清理尚在原处的条目。
		if (generated !== undefined)
			rmSync(generated, { force: true });
	}
	if (code !== 0) {
		console.log(
			`[version] ❌ changeset version 失败（退出码 ${code}）`,
		);
		return stop(code, false);
	}
	console.log(
		"[version] 🔒 bun install 刷新 bun.lock（workspace 版本已变）",
	);
	code = await run(process.execPath, ["install"], root);
	if (code !== 0) {
		console.log(
			`[version] ❌ bun install 失败（退出码 ${code}）`,
		);
		return stop(code, true);
	}
	const after = discoverPackages(root);
	const bumpedDirs: string[] = [];
	for (const pkg of after) {
		if (before.get(pkg.name) !== pkg.version) {
			bumpedDirs.push(relative(root, pkg.dir));
		}
	}
	if (bumpedDirs.length === 0) {
		console.log(
			"[version] ⚠️ 条目已消费但无版本变化（可能全部命中 ignore）",
		);
		return stop(0, true);
	}
	const bumped = after
		.filter((pkg) => before.get(pkg.name) !== pkg.version)
		.map((pkg) => {
			const old = before.get(pkg.name);
			return `  ${pkg.name}: ${old} → ${pkg.version}`;
		})
		.join("\n");
	console.log(
		`[version] ✅ ${bumpedDirs.length} 个包升版本：\n${bumped}`,
	);
	return { code: 0, consumed: true, bumpedDirs };
}

/** 把版本相关变化提交（只 add 版本相关路径，绝不 git add -A——防 --allow-dirty 卷入无关改动）。 */
export async function commitVersionBumps(
	bumpedDirs: readonly string[],
): Promise<number> {
	const candidates = [
		".changeset",
		"bun.lock",
		"package.json",
	];
	for (const dir of bumpedDirs) {
		candidates.push(
			join(dir, "package.json"),
			join(dir, "CHANGELOG.md"),
		);
	}
	const addPaths = candidates.filter((p) =>
		existsSync(join(ROOT, p)),
	);
	await run("git", ["add", ...addPaths], ROOT);
	const staged = (
		capture(
			"git",
			["diff", "--cached", "--name-only"],
			ROOT,
		) ?? ""
	).trim();
	if (staged === "") {
		console.log("[version] 版本相关文件无变化，跳过提交");
		return 0;
	}
	const code = await run(
		"git",
		[
			"commit",
			"-m",
			"chore(release): 消费 changeset，升版本并更新 CHANGELOG",
		],
		ROOT,
	);
	if (code === 0) {
		console.log("[version] ✅ 版本变化已提交");
	}
	return code;
}

/** version 子命令：消费 changeset，可选提交与推送。 */
export async function cmdVersion(
	options: Options,
): Promise<number> {
	// 护栏前置：若放在 runVersion 之后，非 main 分支上执行 `version --commit`
	// 会先把 changeset 白白消费掉、把工作区改脏，然后才拒绝——那不是「拒绝」，
	// 是「半途改完再报错」。
	if (!options.dryRun && (options.commit || options.push)) {
		const branch = capture(
			"git",
			["rev-parse", "--abbrev-ref", "HEAD"],
			ROOT,
		)?.trim();
		if (branch !== "main") {
			process.stderr.write(
				`[version] ❌ --commit / --push 只能在 main 上执行（当前分支 ${branch ?? "未知"}）\n`,
			);
			return 1;
		}
	}
	const version = await runVersion(options);
	if (version.code !== 0) return version.code;
	if (
		options.dryRun ||
		(!options.commit && !options.push)
	) {
		return 0;
	}
	if (options.commit && version.consumed) {
		const commitCode = await commitVersionBumps(
			version.bumpedDirs,
		);
		if (commitCode !== 0) return commitCode;
	}
	if (options.push) {
		const code = await run(
			"git",
			["push", "origin", "main"],
			ROOT,
		);
		if (code !== 0) {
			console.log("[version] ❌ push main 失败");
			return code;
		}
		console.log("[version] 📤 已推送 main");
	}
	return 0;
}
