import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");

/** autoUpdater.ts 顶层仅允许纯懒加载依赖缓存的 let，进度与并发状态必须走 updateReminder.ts 唯一状态机。 */
const ALLOWED_AUTO_UPDATER_TOP_LEVEL_LETS = new Set([
  "loadedUpdater",
  "updateSources",
  "reminderStore",
  "autoUpdaterPromise",
]);

function readSource(relPath: string): ts.SourceFile {
  const fullPath = path.join(ROOT, relPath);
  return ts.createSourceFile(fullPath, fs.readFileSync(fullPath, "utf8"), ts.ScriptTarget.Latest, true);
}

function collectUiFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectUiFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
      results.push(path.relative(ROOT, full));
    }
  }
  return results;
}

function conditionMentionsErrorStage(node: ts.Node): boolean {
  let found = false;
  const visit = (current: ts.Node): void => {
    if (found) return;
    if (ts.isIdentifier(current) && current.text === "errorStage") {
      found = true;
      return;
    }
    ts.forEachChild(current, visit);
  };
  visit(node);
  return found;
}

function branchCallsUpdaterAction(node: ts.Node): boolean {
  const ACTIONS = new Set(["check", "download", "openDownload", "install"]);
  let found = false;
  const visit = (current: ts.Node): void => {
    if (found) return;
    if (ts.isCallExpression(current) && ts.isIdentifier(current.expression) && ACTIONS.has(current.expression.text)) {
      found = true;
      return;
    }
    ts.forEachChild(current, visit);
  };
  visit(node);
  return found;
}

describe("更新状态与重试决策唯一主人守卫", () => {
  it("autoUpdater.ts 顶层不散落进度/开关 let 变量", () => {
    const source = readSource("electron/update/autoUpdater.ts");
    const illegal: string[] = [];
    for (const stmt of source.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      if ((stmt.declarationList.flags & ts.NodeFlags.Let) === 0) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && !ALLOWED_AUTO_UPDATER_TOP_LEVEL_LETS.has(decl.name.text)) {
          illegal.push(decl.name.text);
        }
      }
    }
    expect(illegal).toEqual([]);
  });

  it("src/ui/** 不允许在 if(errorStage) 分支里手写猜测重试动作", () => {
    const offenders: string[] = [];
    for (const relPath of collectUiFiles(path.join(ROOT, "src/ui"))) {
      const source = readSource(relPath);
      const visit = (node: ts.Node): void => {
        if (ts.isIfStatement(node) && conditionMentionsErrorStage(node.expression)) {
          if (branchCallsUpdaterAction(node.thenStatement) || (node.elseStatement && branchCallsUpdaterAction(node.elseStatement))) {
            const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
            offenders.push(`${relPath}:${line + 1}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(offenders).toEqual([]);
  });
});
